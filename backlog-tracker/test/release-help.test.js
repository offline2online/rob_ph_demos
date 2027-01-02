// A release's help articles and FAQs (ticket utUAn04ZSJHo6R21wLWn; functions/release-help.js),
// through the real console endpoints and the real Answer Engine, with the Firebase SDKs stubbed.
//   node release-help.test.js
"use strict";
const assert = require("assert");
const { install, makeReq, makeRes } = require("./mcp-stubs");
const env = install();
require("../functions/mcp-server.js");
const handler = env.captured.requestHandler;
const core = require("../functions/go-live-core");
const goLive = require("../functions/go-live");
const help = require("../functions/release-help");
const feed = require("../functions/faq-feed");
const bank = require("../functions/site-questions");
const { createHelpApi } = require("../functions/help-search");

const ROB = "owner@example.com", KIT = "kit@ph.example", SAM = "sam@ph.example";
const col = (n) => env.store.col(n);
const db = env.db;
let passed = 0;
const failures = [], fires = [];
const COLS = ["projects", "releases", "backlogItems", "kanbanTasks", "kanbanCards", "kanbanCounters", "docCategories", "docArticles", "goLiveRuns", "releaseAudits", "faqArticles", "faqCategories", "siteQuestions", "siteQuestionHistory", "siteQuestionPages", "consoleConfig", "consoleUsers", "leads", "prospects", "systemStatus"];
const site = { articles: [] };
const h = {
  fire: async (text, email) => { fires.push({ text, email }); return { sessionUrl: "https://claude.ai/code/s1" }; },
  searchGaps: async () => [{ query: "how to pair a screen", count: 3 }],
  fetch: async () => ({ ok: true, json: async () => ({ articles: site.articles }) }),
};
const BODY = `<p>${"Use this to set up a display for a store. ".repeat(8)}</p><ol><li>Open Displays.</li><li>Select Add display.</li></ol>`;
const SEO = { seoTitle: "Add a display", metaDescription: "How to add a display.", directAnswer: "Open Displays, then select Add display.", questionVariants: ["How do I add a screen?"], articleType: "guide", docType: "how-to", keywords: ["display"] };
const ISO = "2026-12-28T01:00:00Z";
const rev = (title, more = {}) => ({ title, summary: `${title}, step by step.`, bodyMd: BODY, ...SEO, reason: "Shipped in this release.", sourceReleaseId: "r5", proposedBy: "claude", proposedAt: ISO, reviewStatus: "awaiting-review", ...more });
const live = (title, more = {}) => ({ title, slug: title.toLowerCase().replace(/ /g, "-"), summary: "s", bodyMd: `<p>Old ${title}</p>`, ...SEO, categoryId: "cat", status: "published", order: 1, ...more });

async function test(name, fn) {
  for (const c of COLS) col(c).clear();
  fires.length = 0; site.articles = [];
  for (const m of [bank.MARKER, bank.GATE_MARKER, bank.RIVALS_MARKER]) col("consoleConfig").set(m, { done: true });
  for (const [e, role] of [[ROB, "admin"], [KIT, "admin"], [SAM, "editor"]]) {
    const claims = e === ROB ? { owner: true } : {};
    col("consoleUsers").set(e, { email: e, role });
    env.authState.users.set(e, { uid: `uid-${e}`, email: e, customClaims: claims });
    env.authState.idTokens.set(`t-${e}`, { uid: `uid-${e}`, email: e, email_verified: true, ...claims });
  }
  col("releases").set("r4", { name: "Earlier", version: "8.0", status: "live", order: 1 });
  col("releases").set("r5", { name: "Test release", version: "9.0", status: "draft", order: 2 });
  col("projects").set("pA", { name: "Displays", type: "Platform", releaseId: "r5", repoFolder: "displays" });
  col("projects").set("pInt", { name: "Team Rota Tool", type: "Internal operations", releaseId: "r5" });
  col("faqCategories").set("cat", { name: "Displays", order: 1 });
  col("faqArticles").set("aEdit", live("Edit a display"));
  col("faqArticles").set("aOld", live("Use the old player"));
  col("faqArticles").set("aSame", live("Remove a display"));
  col("faqArticles").set("aDraft", { ...live("Pair a screen"), status: "draft", bodyMd: "<p>Somebody's draft.</p>", hiddenFromWebsite: true });
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack}`); }
}
async function call(action, body, who = KIT) {
  const res = makeRes();
  await handler(makeReq({ method: "POST", path: `/mcp/go-live/${action}`, body, headers: { "x-firebase-id-token": `t-${who}` } }), res);
  return { status: res.statusCode, body: res.body };
}
const audit = () => col("releaseAudits").get("r5");
const run = () => col("goLiveRuns").get("release-r5");
// What the triggers do after a write: the record as it was, the change, the trigger.
async function trigger(before) { await help.onAuditWritten(db, "r5", before, audit(), h); }
const PAGES = ["whats-new", "capability-displays", "capability-pairing", "how-it-connects", "api", "deployment", "security", "known-limits"];
async function goLiveAndWriteDocs() {
  assert.strictEqual((await call("start", { releaseId: "r5" })).status, 200);
  await goLive.onRunWritten(db, "release-r5", null, run(), h);
  for (const key of PAGES) col("docArticles").set(core.pageIdFor("release-r5", key), { title: `T ${key}`, summary: "", bodyMd: `<p>${"What it does and who uses it. ".repeat(12)}</p>`, slug: key, categoryId: run().sectionId, status: "draft", order: 0 });
  const before = run(), after = { ...before, status: "written", pages: PAGES.map((key) => ({ key })), gaps: [], factCheck: { result: "passed", checkedBy: "claude-opus-5-6" } };
  col("goLiveRuns").set("release-r5", after);
  await goLive.onRunWritten(db, "release-r5", before, after, h);
  assert.strictEqual(run().status, "awaiting-approval", run().errorMessage);
}
async function approveDocs() {
  const before = run();
  assert.strictEqual((await call("approve", { runId: "release-r5", attempt: before.attempt }, ROB)).status, 200);
  fires.length = 0;
  await help.onDocsApproved(db, before, run());
  if (audit()) await trigger(null);
}
const PAGE = { ownerPath: "/digital-signage/", ownerPageId: 12 };
const question = (q, more = {}) => ({
  question: q, answer: "Yes. Open Displays and select Pair.", ...PAGE, sources: [{ kind: "product-doc", url: "https://backlog-tracker-e4ed2.web.app/#doc/golive-release-r5-api", title: "API" }], model: "claude-opus-5-6",
  check: { result: "pass", reason: "The page says so.", model: "claude-opus-5-6", runId: "check-1", sourceChecks: [{ url: "https://backlog-tracker-e4ed2.web.app/#doc/golive-release-r5-api", supports: true }] }, ...more,
});
const COVERAGE = [
  { capability: "Adding a display", pages: ["capability-displays"], outcome: "new", articleIds: ["aNew"] },
  { capability: "Editing a display", pages: ["capability-displays"], outcome: "update", articleIds: ["aEdit"] },
  { capability: "Pairing", pages: ["capability-pairing"], outcome: "new", articleIds: ["aDraft"] },
  { capability: "Removing a display", pages: [], outcome: "existing", articleIds: ["aSame"] },
  { capability: "Bulk import", pages: [], outcome: "not-covered", reason: "Set up by our team, not by customers." },
];
function propose() {
  col("faqArticles").set("aNew", { ...live("Add a display"), status: "draft", needsReview: true, pendingRevision: rev("Add a display", { isNew: true }) });
  const put = (id, more) => col("faqArticles").set(id, { ...col("faqArticles").get(id), needsReview: true, ...more });
  put("aEdit", { pendingRevision: rev("Edit a display") });
  put("aDraft", { pendingRevision: rev("Pair a screen", { isNew: true, reused: true }) });
  put("aOld", { retireProposal: { reason: "The old player is gone.", sourceReleaseId: "r5", proposedAt: ISO, reviewStatus: "awaiting-review" } });
}
async function written(patch = {}) {
  const before = audit();
  col("releaseAudits").set("r5", { ...before, status: "written", coverage: COVERAGE, questions: [question("Can I pair a screen with a code?")], check: { result: "passed", checkedBy: "claude-opus-5-6" }, checkedArticleCount: 4, summary: "Displays shipped.", ...patch });
  await trigger(before);
}
const seenNow = () => Object.fromEntries(audit().articles.map((i) => { const a = col("faqArticles").get(i.id) || {}, p = (i.kind === "retire" ? a.retireProposal : a.pendingRevision) || {}; return [i.id, p.editedAt || p.proposedAt || ""]; }));
async function toApproval(patch) { await goLiveAndWriteDocs(); await approveDocs(); propose(); await written(patch); assert.strictEqual(audit().status, "awaiting-approval", audit().errorMessage); }
async function approveAll(who = ROB, more = {}) {
  const before = audit(), out = await call("help-approve", { releaseId: "r5", attempt: before.attempt, seen: seenNow(), ...more }, who);
  if (out.status === 200) await trigger(before);
  return out;
}
const publicSet = async () => JSON.stringify([...col("faqArticles")].filter(([, a]) => a.status === "published" && !a.hiddenFromWebsite).map(([id, a]) => feed.articleRecord(id, a, "x")));
const ticket = () => [...col("kanbanTasks").values()].find((t) => /help articles/.test(t.title));

(async () => {
  await test("Go live proposes nothing; approving the documentation starts the audit by itself, once", async () => {
    await goLiveAndWriteDocs();
    assert.strictEqual(col("releaseAudits").size, 0);
    await help.sweep(db, h);
    assert.strictEqual(col("releaseAudits").size, 0, "waiting for the approval");
    assert.match((await call("help-start", { releaseId: "r5" })).body.error, /waits for approval/);
    await approveDocs();
    assert.strictEqual(audit().status, "running");
    assert.strictEqual(fires.length, 1);
    assert.strictEqual(col("releases").get("r5").helpArticles.status, "writing");
    const { text } = fires[0];
    assert.ok(text.startsWith('=== RELEASE AUDIT REQUEST for "Test release (9.0)" (releaseId: r5)'));
    assert.ok(text.includes(`Attempt: ${audit().attempt}`) && text.includes("- capability-pairing: golive-release-r5-capability-pairing: T capability-pairing"));
    assert.ok(text.includes("how to pair a screen") && text.includes("Displays (projectId: pA") && !text.includes("Rota"), "Platform projects only");
    await help.onDocsApproved(db, { status: "awaiting-approval" }, run());
    await help.sweep(db, h);
    assert.strictEqual(fires.length, 1, "not twice");
    assert.strictEqual((await call("approve", { runId: "release-r5", attempt: run().attempt }, ROB)).status, 409, "nor approved twice");
  });

  await test("a missed trigger is picked up by the sweep", async () => {
    await goLiveAndWriteDocs();
    await call("approve", { runId: "release-r5", attempt: run().attempt }, ROB);
    await help.sweep(db, h);
    assert.strictEqual(audit().status, "requested");
  });

  await test("by hand: an admin; never before the documentation is approved, nor for a draft; a live release without a set may", async () => {
    assert.match((await call("help-start", { releaseId: "r5" })).body.error, /not live yet/);
    assert.strictEqual((await call("help-start", { releaseId: "r5" }, SAM)).status, 403);
    await call("start", { releaseId: "r5" });
    assert.match((await call("help-start", { releaseId: "r5" })).body.error, /being written/);
    assert.match((await call("help-start", { releaseId: "r4" })).body.error, /No Platform project/);
    col("projects").set("pOld", { name: "Older", type: "Platform", releaseId: "r4" });
    assert.strictEqual((await call("help-start", { releaseId: "r4" })).status, 200);
    const a = col("releaseAudits").get("r4");
    assert.deepStrictEqual([a.docsAttempt, a.projectIds, a.requestedByEmail], ["", ["pOld"], KIT]);
    await help.onAuditWritten(db, "r4", null, a, h);
    assert.match(fires.at(-1).text, /no internal documentation set/);
    assert.match((await call("help-start", { releaseId: "r4" })).body.error, /being written now/);
  });

  await test("the set is checked, then one ticket for the account owner with a deadline and a link to each article; nothing public changed", async () => {
    await goLiveAndWriteDocs(); await approveDocs();
    const before = await publicSet();
    propose(); await written();
    const a = audit();
    assert.strictEqual(a.status, "awaiting-approval", a.errorMessage);
    assert.deepStrictEqual(a.articles.map((i) => [i.kind, i.id]), [["update", "aEdit"], ["new", "aNew"], ["new", "aDraft"], ["retire", "aOld"]]);
    const t = ticket();
    assert.deepStrictEqual([t.assignee, t.status, !!t.due, t.release], [ROB, "backlog", true, "r5"]);
    for (const s of ["/#releases/r5/audit", "/#faq-review/aEdit", "/#faq-review/aNew", "/#faq-review/aDraft", "article.html?id=aOld", "Bulk import: Set up by our team", "Can I pair a screen with a code?"]) assert.ok(t.description.includes(s), s);
    assert.strictEqual(await publicSet(), before);
    assert.strictEqual(col("siteQuestions").size, 0, "questions wait in the record");
    assert.strictEqual(col("releases").get("r5").helpArticles.kanbanKey, t.key);
  });

  await test("one Approve: articles, retirement and question go live together; the owner only; the ticket closes; then the website is confirmed", async () => {
    await toApproval();
    assert.strictEqual((await approveAll(KIT)).status, 403);
    const out = await approveAll();
    assert.deepStrictEqual([out.status, out.body.articles, out.body.questions], [200, 4, 1]);
    assert.strictEqual(audit().status, "published", audit().errorMessage);
    const art = (id) => col("faqArticles").get(id);
    for (const id of ["aNew", "aDraft"]) assert.deepStrictEqual([art(id).status, art(id).introducedInReleaseId, art(id).pendingRevision, !!art(id).hiddenFromWebsite], ["published", "r5", null, false], id);
    assert.deepStrictEqual([art("aEdit").bodyMd, art("aEdit").introducedInReleaseId, art("aEdit").previousRevision.bodyMd], [BODY, undefined, "<p>Old Edit a display</p>"]);
    assert.deepStrictEqual([art("aOld").status, !!art("aOld").retiredAt], ["draft", true]);
    const [q] = [...col("siteQuestions").values()];
    assert.deepStrictEqual([col("siteQuestions").size, q.status, q.ownerPath, q.source, q.approval.kind, q.review.runId], [1, "approved", "/digital-signage/", { kind: "release", ref: "r5" }, "review", "check-1"]);
    assert.strictEqual(audit().questions[0].state, "added");
    assert.deepStrictEqual([ticket().status, ticket().resolution], ["done", "completed"]);
    // An earlier release's help does not show what is new.
    const api = createHelpApi({ db, fetchImpl: async () => { throw new Error("offline"); } });
    const search = async (release) => { const res = makeRes(); await api.handle(makeReq({ path: "/help-api/search", query: { q: "display", ...(release ? { release } : {}) } }), res); return (typeof res.body === "string" ? JSON.parse(res.body) : res.body).results.map((r) => r.id).sort(); };
    assert.deepStrictEqual(await search("8.0"), ["aEdit", "aSame"]);
    assert.deepStrictEqual(await search(), ["aDraft", "aEdit", "aNew", "aSame"]);
    // The website has an old copy and still lists the retired one.
    const hash = feed.hash(BODY);
    site.articles = [{ id: "aNew", hash }, { id: "aEdit", hash: "old" }, { id: "aDraft", hash }, { id: "aOld", hash: "x" }];
    await help.sweep(db, h);
    assert.deepStrictEqual([audit().websiteAt, audit().websiteWaiting], [null, ["Edit a display", "Use the old player"]]);
    site.articles = [{ id: "aNew", hash }, { id: "aEdit", hash }, { id: "aDraft", hash }];
    await help.sweep(db, h);
    assert.ok(audit().websiteAt);
    assert.strictEqual(col("releases").get("r5").helpArticles.status, "on-website");
    assert.strictEqual(fires.length, 1, "nothing starts again");
  });

  await test("an article rejected before the approval stays out; one edited since it was shown, or a newer set, is not approved unseen", async () => {
    await toApproval();
    const seen = seenNow(), a = col("faqArticles").get("aEdit");
    col("faqArticles").set("aEdit", { ...a, pendingRevision: { ...a.pendingRevision, title: "Edit any display", editedAt: "2026-12-28T02:00:00Z" } });
    assert.match((await approveAll(ROB, { seen })).body.error, /Changed since it was shown: Edit a display/);
    assert.match((await approveAll(ROB, { attempt: "older" })).body.error, /written again/);
    col("faqArticles").set("aEdit", { ...a, pendingRevision: { ...a.pendingRevision, bodyMd: `${BODY} Key AKIAABCDEFGHIJKLMNOP`, editedAt: "2026-12-28T03:00:00Z" } });
    assert.match((await approveAll()).body.error, /AWS access key/);
    col("faqArticles").set("aEdit", live("Edit a display")); // rejected
    assert.strictEqual((await approveAll()).body.articles, 3);
    assert.strictEqual(col("faqArticles").get("aEdit").bodyMd, "<p>Old Edit a display</p>");
    assert.strictEqual(audit().articles.find((i) => i.id === "aEdit").state, "rejected");
  });

  await test("a publish that stops goes on where it was, with nothing twice", async () => {
    await toApproval({ questions: [question("Can I pair a screen with a code?"), question("Which players are supported now?", { ownerPath: "/players/", ownerPageId: 13 })] });
    const save = bank.saveQuestion; let calls = 0;
    const before = audit();
    await call("help-approve", { releaseId: "r5", attempt: before.attempt, seen: seenNow() }, ROB);
    // The third save (the second question) breaks after the first question is in.
    bank.saveQuestion = async (...args) => { if (++calls === 3) throw new Error("network"); return save(...args); };
    await assert.rejects(trigger(before));
    bank.saveQuestion = save;
    assert.deepStrictEqual([audit().status, audit().questions.map((q) => q.state)], ["publishing", ["added", ""]]);
    const nudged = audit();
    await help.sweep(db, h);
    await trigger(nudged);
    assert.strictEqual(audit().status, "published");
    assert.deepStrictEqual([...col("siteQuestions").values()].map((q) => q.status), ["approved", "approved"]);
    assert.strictEqual(audit().log.filter((l) => l.type === "went-live").length, 4);
  });

  await test("questions: duplicates, no owner page, no or failed fact check and internal sources are left out with the reason; a held one is decided by the same Approve", async () => {
    col("siteQuestions").clear();
    await goLiveAndWriteDocs(); await approveDocs(); propose();
    const old = await bank.saveQuestion({ question: "How many displays can one store have?", answer: "Up to 10.", ...PAGE, source: { kind: "search-query", ref: "x" }, sources: question("x").sources, why: "w", runId: "r0" }, SAM);
    await bank.reviewQuestion({ ...question("x").check, id: old.id, hash: old.outcome.hash }, SAM);
    await bank.saveQuestion({ id: old.id, status: "approved" }, SAM);
    await written({ questions: [
      question("How many displays can one store have?"),
      question("How many displays can one store have?", { id: old.id, answer: "Up to 50." }),
      question("Can I pair a screen by hand?", { ownerPageId: null }),
      question("Does pairing need the internet?", { check: undefined }),
      question("Is the remote included?", { check: { ...question("x").check, result: "fail", reason: "Not on the page." } }),
      question("Who rebuilds the rota?", { sourceProjectId: "pInt" }),
      question("Is there a pairing limit?", { check: { ...question("x").check, runId: `release-audit-${audit().attempt}` } }),
      question("Does it work with my tablet?", { check: { ...question("x").check, result: "needs-rob", reason: "Check the wording." } }),
      question("Does it work with my tablet?"),
    ] });
    const a = audit();
    assert.strictEqual(a.status, "awaiting-approval", a.errorMessage);
    assert.deepStrictEqual(a.questions.map((q) => [q.kind, q.question, q.holds]), [["change", "How many displays can one store have?", []], ["new", "Does it work with my tablet?", ["Referred by the fact check"]]]);
    const why = a.questionsLeftOut.map((q) => q.reason);
    [/same question as/, /no owner page/, /fact check is not valid/, /failed its fact check: Not on the page/, /Internal operations content never goes/, /wrote this text/, /twice/].forEach((re, i) => assert.match(why[i], re));
    await approveAll();
    const all = [...col("siteQuestions").values()];
    assert.deepStrictEqual(all.map((q) => [q.answer.slice(0, 8), q.status, q.pending]), [["Up to 50", "approved", null], ["Yes. Ope", "approved", null]]);
    assert.strictEqual(all[1].approval.kind, "owner");
  });

  await test("a set that is not complete or shows something internal fails with the reason; an admin starts it again", async () => {
    const cases = [
      [{ coverage: COVERAGE.slice(0, 2).concat(COVERAGE.slice(3)) }, {}, /not in the list of capabilities: Pair a screen[\s\S]*leaves out: capability-pairing/],
      [{ coverage: COVERAGE.map((c) => ({ ...c, reason: "" })) }, {}, /"Bulk import" is not covered and has no reason/],
      [{ coverage: [...COVERAGE, { capability: "X", outcome: "existing", articleIds: ["gone"] }] }, {}, /names an article that is not published/],
      [{ check: null }, {}, /check of the articles has not passed/],
      [{}, { seoTitle: "" }, /has no seoTitle/],
      [{}, { bodyMd: BODY.replace(/<\/?ol>/g, "") }, /how-to with no numbered steps/],
      [{}, { bodyMd: `${BODY}<p>See https://github.com/offline2online/rob_ph_demos/blob/main/displays/x.js</p>` }, /link to the console or the repository/],
      [{}, { bodyMd: `${BODY}<p>Made with the Team Rota Tool.</p>` }, /names "Team Rota Tool"/],
      [{}, { sourceProjectId: "pInt" }, /Internal operations project/],
      [{}, { bodyMd: `${BODY}<p>Write to jo@client-shop.test</p>` }, /email address/],
    ];
    await goLiveAndWriteDocs(); await approveDocs();
    for (const [patch, more, re] of cases) {
      propose();
      const a = col("faqArticles").get("aNew");
      col("faqArticles").set("aNew", { ...a, pendingRevision: { ...a.pendingRevision, ...more } });
      await written(patch);
      assert.strictEqual(audit().status, "failed", String(re));
      assert.match(audit().errorMessage, re);
      assert.ok(!ticket(), "no ticket");
      assert.strictEqual((await call("help-start", { releaseId: "r5" })).status, 200, "start again");
      await trigger(null);
    }
    propose();
    const a = col("faqArticles").get("aNew");
    col("faqArticles").set("aNew", { ...a, pendingRevision: { ...a.pendingRevision, bodyMd: `${BODY}<p>Write to support@personalisationhub.com</p>` } });
    await written();
    assert.strictEqual(audit().status, "awaiting-approval", "our public address is fine");
  });

  await test("nothing to change ends it with no approval and no ticket", async () => {
    await goLiveAndWriteDocs(); await approveDocs();
    await written({ questions: [], coverage: [{ capability: "Displays", pages: ["capability-displays", "capability-pairing"], outcome: "existing", articleIds: ["aSame"] }] });
    assert.deepStrictEqual([audit().status, !!audit().websiteAt, ticket()], ["published", true, undefined]);
  });

  await test("a session that stops, cannot start or says it failed; a ticket closed too early comes back", async () => {
    await goLiveAndWriteDocs(); await approveDocs();
    await help.sweep(db, h, Date.now() + goLive.SILENT_MS + 60000);
    assert.match(audit().errorMessage, /stopped before it finished/);
    await call("help-start", { releaseId: "r5" });
    await help.onAuditWritten(db, "r5", null, audit(), { fire: async () => ({ fireError: "status 500" }) });
    assert.match(audit().errorMessage, /could not start: status 500/);
    await call("help-start", { releaseId: "r5" }); await trigger(null);
    const before = audit();
    col("releaseAudits").set("r5", { ...before, status: "failed", errorMessage: "The standard could not be read." });
    await trigger(before);
    assert.strictEqual(col("releases").get("r5").helpArticles.error, "The standard could not be read.");
    await call("help-start", { releaseId: "r5" }); await trigger(null);
    propose(); await written();
    const first = audit().kanbanKey;
    col("kanbanTasks").set(first, { ...col("kanbanTasks").get(first), status: "done" });
    await help.sweep(db, h);
    assert.notStrictEqual(audit().kanbanKey, first);
  });

  await test("completing an Internal operations project starts nothing", async () => {
    await help.onDocsApproved(db, { status: "awaiting-approval" }, { kind: "project", targetId: "pInt", status: "approved", attempt: "x" });
    col("goLiveRuns").set("project-pInt", { kind: "project", targetId: "pInt", status: "approved", attempt: "x" });
    await help.sweep(db, h);
    assert.deepStrictEqual([col("releaseAudits").size, fires.length], [0, 0]);
    // A project that turned internal since the documentation was approved is no source either.
    await goLiveAndWriteDocs();
    col("projects").set("pA", { ...col("projects").get("pA"), type: "Internal operations" });
    await approveDocs();
    assert.strictEqual(col("releaseAudits").size, 0);
  });

  console.log(`release-help: ${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
