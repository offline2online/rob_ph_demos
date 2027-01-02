// Release go-live, Complete project and the block on internal content (ticket
// EW55WT89EMmXn8Bzf0Az; functions/go-live.js, go-live-core.js, source-guard.js), through the
// real MCP server and its console endpoints with the Firebase SDKs stubbed (mcp-stubs.js).
//   node go-live.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { install, makeReq, makeRes } = require("./mcp-stubs");
const env = install();
require("../functions/mcp-server.js");
const handler = env.captured.requestHandler;
const core = require("../functions/go-live-core");
const goLive = require("../functions/go-live");
const guard = require("../functions/source-guard");
const bank = require("../functions/site-questions");
const kanbanCore = require("../functions/kanban-core");

const ROB = "owner@example.com", KIT = "kit@ph.example", SAM = "sam@ph.example";
const col = (n) => env.store.col(n);
const db = env.db;
let passed = 0;
const failures = [];
const COLS = ["projects", "releases", "backlogItems", "kanbanTasks", "kanbanCards", "kanbanCounters", "docCategories", "docArticles", "goLiveRuns", "faqArticles", "siteQuestions", "siteQuestionHistory", "consoleConfig", "consoleUsers", "leads", "prospects", "systemStatus"];
async function test(name, fn) {
  for (const c of COLS) col(c).clear();
  for (const m of [bank.MARKER, bank.GATE_MARKER, bank.RIVALS_MARKER]) col("consoleConfig").set(m, { done: true });
  for (const [e, role] of [[ROB, "admin"], [KIT, "admin"], [SAM, "editor"]]) {
    col("consoleUsers").set(e, { email: e, role });
    const claims = e === ROB ? { owner: true } : {};
    env.authState.users.set(e, { uid: `uid-${e}`, email: e, customClaims: claims });
    env.authState.idTokens.set(`t-${e}`, { uid: `uid-${e}`, email: e, email_verified: true, ...claims });
  }
  col("releases").set("r5", { name: "Test release", version: "9.0", status: "draft", order: 2 });
  col("projects").set("pA", { name: "Displays", type: "Platform", releaseId: "r5", repoFolder: "displays" });
  col("projects").set("pB", { name: "Insights", type: "Platform", releaseId: "r5" });
  col("projects").set("pFree", { name: "Promo template", type: "Platform" });
  col("projects").set("pInt", { name: "Team Rota Tool", type: "Internal operations", repoFolder: "rota" });
  col("backlogItems").set("t1", { projectId: "pA", status: "backlog", title: "Rename a label" });
  col("backlogItems").set("t2", { projectId: "pA", status: "published-live", title: "Shipped" });
  col("kanbanTasks").set("PH-7", { key: "PH-7", project: "pB", open: true, title: "Brief the team" });
  col("kanbanTasks").set("PH-8", { key: "PH-8", project: "pB", open: false, title: "Done thing" });
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack}`); }
}
async function call(action, body, who = KIT) {
  const res = makeRes();
  await handler(makeReq({ method: "POST", path: `/mcp/go-live/${action}`, body, headers: { "x-firebase-id-token": `t-${who}` } }), res);
  return { status: res.statusCode, body: res.body };
}
// The writing session, as the Routine would do it.
const fires = [];
const h = { fire: async (text, email) => { fires.push({ text, email }); return { sessionUrl: "https://claude.ai/code/s1" }; } };
const run = (id) => col("goLiveRuns").get(id);
const TEXT = "This page explains what the capability does, who uses it and how it is set up. ".repeat(5);
const RELEASE_KEYS = ["whats-new", "capability-displays", "how-it-connects", "api", "deployment", "security", "known-limits"];
const PROJECT_KEYS = ["what-it-is", "how-it-works", "running-it", "integrations", "security", "known-limits"];
async function write(runId, keys, { body = TEXT, patch = {}, pages = {} } = {}) {
  await goLive.onRunWritten(db, runId, null, run(runId), h);
  const r = run(runId);
  for (const key of keys) {
    const id = core.pageIdFor(runId, key), had = col("docArticles").get(id), text = { title: `T ${key}`, summary: "", bodyMd: `<p>${pages[key] || body}</p>` };
    if (had && had.status === "published") col("docArticles").set(id, { ...had, pendingRevision: text });
    else col("docArticles").set(id, { ...text, slug: key, categoryId: r.sectionId, status: "draft", order: 0 });
  }
  const after = { ...r, status: "written", pages: keys.map((key) => ({ key })), gaps: ["No upgrade path is recorded."], factCheck: { result: "passed", checkedBy: "claude-opus-5-6" }, ...patch };
  col("goLiveRuns").set(runId, after);
  return goLive.onRunWritten(db, runId, r, after, h);
}
const state = (id) => core.projectState(col("projects").get(id));

(async () => {
  await test("the CommonJS copy is the ES module minus `export` (run scripts/gen-go-live-core-cjs.sh)", () => {
    const esm = fs.readFileSync(path.join(__dirname, "../public/js/go-live-core.js"), "utf8").replace(/^export /gm, "");
    assert.ok(fs.readFileSync(path.join(__dirname, "../functions/go-live-core.js"), "utf8").includes(esm));
  });

  await test("preview: both projects with their open tickets and tasks, the one with no release pointed out; nothing changes", async () => {
    const before = JSON.stringify([...col("projects"), ...col("releases")]);
    const { status, body } = await call("preview", { releaseId: "r5" });
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(body.projects.map((p) => [p.name, p.tickets.map((t) => t.title), p.tasks.map((t) => t.key)]), [["Displays", ["Rename a label"], []], ["Insights", [], ["PH-7"]]]);
    const text = core.confirmText(body);
    for (const re of [/• Displays\n• Insights/, /1 open ticket, 1 open Staff Kanban task/, /Displays: Rename a label \(Backlog\)/, /PH-7 Brief the team/, /not included: Promo template/, /cannot go back to draft/]) assert.match(text, re);
    assert.doesNotMatch(text, /archiv/i);
    assert.strictEqual(JSON.stringify([...col("projects"), ...col("releases")]), before);
    assert.strictEqual(col("goLiveRuns").size, 0);
  });

  await test("only an admin; one of release or project", async () => {
    assert.strictEqual((await call("preview", { releaseId: "r5" }, SAM)).status, 403);
    assert.strictEqual((await call("start", { releaseId: "r5", projectId: "pInt" })).status, 409);
    assert.strictEqual((await call("nope", {})).status, 404);
  });

  await test("Go live: the release is live, one set is written, both projects become Released only once it is saved, one ticket", async () => {
    assert.strictEqual((await call("start", { releaseId: "r5" })).body.runId, "release-r5");
    assert.strictEqual(col("releases").get("r5").status, "live");
    assert.deepStrictEqual([state("pA"), core.projectWriting(col("projects").get("pA")).state], ["active", "writing"]);
    assert.strictEqual((await call("start", { releaseId: "r5" })).status, 409, "not twice at once");
    fires.length = 0;
    await write("release-r5", RELEASE_KEYS);
    assert.strictEqual(fires.length, 1);
    assert.match(fires[0].text, /^=== DOCUMENTATION REQUEST for "Release 9\.0"/);
    assert.match(fires[0].text, /Displays \(projectId: pA, repo folder: displays\/\)\n- Insights/);
    assert.strictEqual(fires[0].email, KIT);
    const section = col("docCategories").get("golive-release-r5");
    assert.deepStrictEqual([section.name, section.area, col("docCategories").get(section.parentId).name], ["Release 9.0", "Platform", "Platform"]);
    for (const id of ["pA", "pB"]) assert.strictEqual(core.projectStateLabel(col("projects").get(id)), "Released · 9.0");
    assert.strictEqual(state("pFree"), "active");
    assert.strictEqual(col("backlogItems").get("t1").status, "backlog", "every ticket is kept as it was");
    const pages = [...col("docArticles").values()];
    assert.ok(pages.length === 7 && pages.every((p) => p.status === "draft" && p.area === "Platform" && p.needsReview));
    const mine = [...col("kanbanTasks").values()].filter((t) => t.goLiveReview);
    assert.strictEqual(mine.length, 1);
    assert.deepStrictEqual([mine[0].assignee, mine[0].status, mine[0].release, !!mine[0].due], [ROB, "backlog", "r5", true]);
    for (const k of RELEASE_KEYS) assert.ok(mine[0].description.includes(`/#doc/golive-release-r5-${k}"`), k);
    assert.ok(mine[0].description.includes('/#doc-approval/release-r5"'), "and to the one Approve");
    assert.ok(mine[0].description.includes("No upgrade path is recorded."), "gaps are listed");
    const card = col("kanbanCards").get(mine[0].key), want = kanbanCore.cardOf(mine[0]);
    for (const k of kanbanCore.CARD_FIELDS) assert.deepStrictEqual(card[k], want[k], `card ${k}`);
    assert.strictEqual(col("releases").get("r5").goLive.kanbanKey, mine[0].key);
  });

  await test("one Approve publishes every page; only the account owner, and only the set on screen", async () => {
    await call("start", { releaseId: "r5" });
    await write("release-r5", RELEASE_KEYS);
    const { attempt, kanbanKey } = run("release-r5");
    assert.strictEqual((await call("approve", { runId: "release-r5", attempt })).status, 403);
    assert.strictEqual((await call("approve", { runId: "release-r5", attempt: "older" }, ROB)).status, 409);
    const out = await call("approve", { runId: "release-r5", attempt }, ROB);
    assert.deepStrictEqual([out.status, out.body.pages], [200, 7]);
    assert.ok([...col("docArticles").values()].every((p) => p.status === "published" && !p.needsReview));
    assert.deepStrictEqual([col("kanbanTasks").get(kanbanKey).status, col("kanbanTasks").get(kanbanKey).resolution], ["done", "completed"]);
    assert.strictEqual(col("releases").get("r5").goLive.status, "approved");
    assert.strictEqual(col("faqArticles").size, 0, "nothing goes to the Help Centre");
  });

  await test("reopen and finish again: the same pages, the approved text stays until the new one is approved", async () => {
    await call("start", { releaseId: "r5" });
    await write("release-r5", RELEASE_KEYS);
    await call("approve", { runId: "release-r5", attempt: run("release-r5").attempt }, ROB);
    assert.strictEqual((await call("reopen", { projectId: "pA" })).status, 200);
    assert.deepStrictEqual([state("pA"), state("pB"), col("docArticles").size], ["active", "released", 7]);
    const again = await call("preview", { releaseId: "r5" });
    assert.deepStrictEqual([again.body.live, again.body.projects.map((p) => p.name)], [true, ["Displays"]]);
    await call("start", { releaseId: "r5" });
    assert.deepStrictEqual(run("release-r5").projectIds.sort(), ["pA", "pB"], "the set still covers the whole release");
    assert.strictEqual(state("pB"), "released");
    await write("release-r5", RELEASE_KEYS, { body: `New. ${TEXT}` });
    assert.strictEqual(col("docArticles").size, 7, "no duplicates");
    const page = () => col("docArticles").get("golive-release-r5-api");
    assert.ok(!page().bodyMd.includes("New.") && page().status === "published", "the approved text is still the one shown");
    await call("approve", { runId: "release-r5", attempt: run("release-r5").attempt }, ROB);
    assert.ok(page().bodyMd.includes("New.") && page().previousRevision.bodyMd && !page().pendingRevision);
  });

  await test("a write that fails leaves the project active with the reason, and Retry works", async () => {
    await call("start", { projectId: "pInt" });
    await write("project-pInt", PROJECT_KEYS.slice(0, 3));
    const p = col("projects").get("pInt");
    assert.strictEqual(state("pInt"), "active");
    assert.match(core.projectWriting(p).error, /Pages are missing: Integrations, Security, Known limits/);
    assert.strictEqual(run("project-pInt").status, "failed");
    assert.strictEqual([...col("kanbanTasks").values()].filter((t) => t.goLiveReview).length, 0);
    assert.strictEqual((await call("start", { projectId: "pInt" })).status, 200);
    await write("project-pInt", PROJECT_KEYS);
    assert.strictEqual(core.projectStateLabel(col("projects").get("pInt")), "Completed");
    assert.deepStrictEqual([...new Set([...col("docArticles").values()].map((d) => d.area))], ["Internal operations"]);
    assert.strictEqual(col("docCategories").get("golive-project-pInt").parentId, "golive-internal");
  });

  await test("a session that cannot start, stops reporting or says it failed", async () => {
    await call("start", { projectId: "pInt" });
    await goLive.onRunWritten(db, "project-pInt", null, run("project-pInt"), { fire: async () => ({ fireError: "status 500" }) });
    assert.match(core.projectWriting(col("projects").get("pInt")).error, /could not start: status 500/);
    await call("start", { projectId: "pInt" });
    await goLive.onRunWritten(db, "project-pInt", null, run("project-pInt"), h);
    await goLive.sweep(db, h, Date.now() + goLive.SILENT_MS - 60000);
    assert.strictEqual(run("project-pInt").status, "writing");
    await goLive.sweep(db, h, Date.now() + goLive.SILENT_MS + 60000);
    assert.match(core.projectWriting(col("projects").get("pInt")).error, /stopped before it finished/);
    await call("start", { projectId: "pInt" });
    const r = { ...run("project-pInt"), status: "failed", errorMessage: "The Requirements could not be read." };
    col("goLiveRuns").set("project-pInt", r);
    await goLive.onRunWritten(db, "project-pInt", { ...r, status: "writing" }, r, h);
    assert.match(core.projectWriting(col("projects").get("pInt")).error, /Requirements could not be read/);
  });

  await test("a set with a secret, an account id, an address or no fact check is not accepted", async () => {
    for (const [bad, re] of [["key AKIAABCDEFGHIJKLMNOP", /AWS access key/], ["account 123456789012", /account id/], ["write to jo@client-shop.test", /email address/], ["password: hunter2hunter22", /password/], ["call +61 400 123 456", /phone/]]) {
      await call("start", { projectId: "pInt" });
      await write("project-pInt", PROJECT_KEYS, { pages: { "what-it-is": `${TEXT} ${bad}` } });
      assert.match(run("project-pInt").errorMessage || "", re, bad);
      assert.strictEqual(state("pInt"), "active");
    }
    await call("start", { projectId: "pInt" });
    await write("project-pInt", PROJECT_KEYS, { patch: { factCheck: null } });
    assert.match(run("project-pInt").errorMessage, /fact check has not passed/);
    assert.strictEqual(goLive.contentProblem(["Send it to name@example.com at 10:30 on port 8443, version 5.0.1, 2026-12-28"]), "");
  });

  await test("company names are shown to the approver, never a refusal", async () => {
    col("leads").set("l1", { company: { name: "Acme Stores" } });
    await call("start", { projectId: "pInt" });
    await write("project-pInt", PROJECT_KEYS, { pages: { "what-it-is": `${TEXT} Built for Acme Stores first.` } });
    assert.deepStrictEqual(run("project-pInt").nameWarnings, ["Acme Stores"]);
    assert.strictEqual(state("pInt"), "completed");
  });

  await test("a project with no type cannot be finished; internal ones are never in a release's set", async () => {
    col("projects").set("pOld", { name: "Old thing", releaseId: "r5" });
    assert.match((await call("start", { releaseId: "r5" })).body.error, /Choose a type for "Old thing" first/);
    assert.match((await call("start", { projectId: "pOld" })).body.error, /Choose a type/);
    assert.strictEqual(col("releases").get("r5").status, "draft", "refused before anything changed");
    col("projects").set("pOld", { name: "Old thing", releaseId: "r5", type: "Internal operations" });
    assert.deepStrictEqual((await call("preview", { releaseId: "r5" })).body.internal, ["Old thing"]);
    await call("start", { releaseId: "r5" });
    assert.ok(!run("release-r5").projectIds.includes("pOld"));
    assert.match((await call("start", { projectId: "pA" })).body.error, /finished by its release/);
  });

  await test("a later release's page is linked from the earlier one when approved", async () => {
    col("docArticles").set("golive-release-r4-api", { title: "API and integration", status: "published", categoryId: "x", area: "Platform", bodyMd: "old" });
    await call("start", { releaseId: "r5" });
    await write("release-r5", RELEASE_KEYS, { patch: { pages: RELEASE_KEYS.map((key) => ({ key, ...(key === "api" ? { supersedes: ["golive-release-r4-api", "someone-elses-doc"] } : {}) })) } });
    await call("approve", { runId: "release-r5", attempt: run("release-r5").attempt }, ROB);
    const old = col("docArticles").get("golive-release-r4-api");
    assert.deepStrictEqual([old.bodyMd, old.laterPages], ["old", [{ id: "golive-release-r5-api", title: "T api", label: "Release 9.0" }]]);
  });

  await test("a ticket closed by hand while the set waits is raised again", async () => {
    await call("start", { projectId: "pInt" });
    await write("project-pInt", PROJECT_KEYS);
    const first = run("project-pInt").kanbanKey;
    col("kanbanTasks").set(first, { ...col("kanbanTasks").get(first), status: "done" });
    await goLive.sweep(db, h);
    assert.notStrictEqual(run("project-pInt").kanbanKey, first);
  });

  // ── The block ─────────────────────────────────────────────────────────
  const SECRET_RUNBOOK = "To rebuild the rota open the tool pick the week choose the store and press rebuild then wait for the green tick before you tell the team";
  const ctxNow = () => guard.loadContext(db);
  await test("a help article with an internal source is refused; a Platform one or none is fine", async () => {
    col("docArticles").set("golive-project-pInt-overview", { title: "Rota overview", area: "Internal operations", bodyMd: `<p>${SECRET_RUNBOOK}</p>` });
    const ctx = await ctxNow();
    assert.strictEqual(guard.articleReason(ctx, { projectId: "pA", bodyMd: "<p>Open Displays.</p>" }), "");
    assert.strictEqual(guard.articleReason(ctx, { bodyMd: "<p>Open Displays.</p>" }), "");
    assert.match(guard.articleReason(ctx, { projectId: "pInt" }), /Internal operations project/);
    assert.match(guard.articleReason(ctx, { projectId: "gone" }), /does not exist/);
    assert.match(guard.articleReason(ctx, { bodyMd: `<p>Tip: ${SECRET_RUNBOOK}.</p>` }), /copied from the internal document "Rota overview"/);
    assert.match(guard.articleReason(ctx, { bodyMd: '<a href="https://backlog-tracker-e4ed2.web.app/#doc/golive-project-pInt-overview">x</a>' }), /internal document/);
    assert.match(guard.articleReason(ctx, { bodyMd: "https://github.com/offline2online/rob_ph_demos/blob/main/rota/README.md" }), /a file of "Team Rota Tool"/);
    assert.strictEqual(guard.articleReason(ctx, { bodyMd: "https://github.com/offline2online/rob_ph_demos/blob/main/displays/README.md" }), "");
    assert.match(guard.articleReason(ctx, { pendingRevision: { sourceProjectId: "pInt" } }, { pending: true }), /Internal operations/);
  });

  await test("the Answer Engine refuses it when saved and again before it is published", async () => {
    const q = { question: "How do I rebuild a rota?", answer: "Press rebuild.", ownerPath: "/", ownerPageId: 1, source: { kind: "search-query", ref: "x" }, why: "w", runId: "r1" };
    assert.match((await bank.saveQuestion({ ...q, sourceProjectId: "pInt" }, SAM)).error, /Internal operations content never goes/);
    assert.match((await bank.saveQuestion({ ...q, sources: [{ kind: "product-doc", url: "https://github.com/offline2online/rob_ph_demos/blob/main/rota/README.md" }] }, SAM)).error, /is refused/);
    assert.strictEqual(col("siteQuestions").size, 0);
    const ok = await bank.saveQuestion({ ...q, sourceProjectId: "pA" }, SAM);
    assert.ok(!ok.error, ok.error);
    col("projects").set("pA", { ...col("projects").get("pA"), type: "Internal operations" });
    assert.match((await bank.reviewQuestion({ id: ok.id, hash: ok.outcome.hash, result: "pass", reason: "ok", model: "claude-opus-5-6", runId: "r2" }, KIT)).error, /is refused/);
  });

  await test("the check reports internal content that is already published, and changes nothing", async () => {
    col("faqArticles").set("a1", { title: "Add a display", status: "published", bodyMd: "<p>Open Displays.</p>" });
    col("faqArticles").set("a2", { title: "Rota", status: "published", bodyMd: "<p>Use the Team Rota Tool.</p>" });
    col("faqArticles").set("a3", { title: "Draft", status: "draft", projectId: "pInt", bodyMd: "x" });
    const out = await call("internal-check", {});
    assert.deepStrictEqual([out.body.checked, out.body.found.map((f) => [f.id, f.reason])], [2, [["a2", 'it names "Team Rota Tool"']]]);
    assert.strictEqual(col("faqArticles").get("a2").status, "published");
    assert.ok(col("systemStatus").get("helpInternalScan"));
    assert.ok((await guard.runScanIfDue(db)).skipped, "once a day");
  });

  await test("areas: a section's area reaches everything under it", () => {
    const cats = [{ id: "a", area: "Platform" }, { id: "b", parentId: "a" }, { id: "c" }];
    assert.deepStrictEqual([core.areaOf({ categoryId: "b" }, cats), core.areaOf({ categoryId: "c" }, cats), core.areaOf({ categoryId: "c", projectId: "p" }, cats, [{ id: "p", type: "Internal operations" }]), core.areaOf(cats[1], cats)], ["Platform", "", "Internal operations", "Platform"]);
  });

  console.log(`go-live: ${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
