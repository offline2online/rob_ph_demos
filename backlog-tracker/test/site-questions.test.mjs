// Support › Question bank (ticket T0b8wsoUHxdQnsJwr4Hm; public/js/site-questions-core.js,
// functions/site-questions.js): the normalised question, the one-owner-page rule, near-duplicates, the
// variant rule, the import of what the site prints today, and the five MCP tools. No network, no
// Firebase: the tools run on an in-memory store.
import assert from "node:assert";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../public/js/site-questions-core.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Module = require("module");
let stubDb = null;
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "firebase-admin/firestore") return { FieldValue: { serverTimestamp: () => "SERVER_TS" }, getFirestore: () => stubDb };
  if (request === "./site-questions-review") return { keepQuietly: async () => {} }; // the owner's ticket: site-questions-review.test.js
  return origLoad.call(this, request, ...rest);
};
const { siteQuestionTools, ensureSiteQuestionsImport, ensureReady, decideQuestion, consoleManage, historyOf, ensureQueueRivals, RIVALS_MARKER } = require("../functions/site-questions.js");
const IMPORT = require("../functions/site-questions-import.json");
const FACT = require("../functions/site-questions-factcheck.json");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

// The step that adds the Booxi and Qudini questions is marked as run, but for the test of that step.
function fakeDb() {
  const state = { consoleConfig: { [RIVALS_MARKER]: { skippedInTest: true } } };
  const col = (c) => (state[c] = state[c] || {});
  const ref = (c, id) => ({
    id,
    get: async () => ({ id, exists: Boolean(col(c)[id]), data: () => col(c)[id] }),
    set: async (d) => { col(c)[id] = JSON.parse(JSON.stringify(d)); },
    update: async (d) => { if (!col(c)[id]) throw new Error(`no document ${c}/${id}`); col(c)[id] = { ...col(c)[id], ...JSON.parse(JSON.stringify(d)) }; },
    create: async (d) => { if (col(c)[id]) throw Object.assign(new Error(`6 ALREADY_EXISTS: Document already exists: ${c}/${id}`), { code: 6 }); col(c)[id] = JSON.parse(JSON.stringify(d)); },
  });
  let writes = 0, txChain = Promise.resolve();
  const read = (c, keep = () => true) => { const docs = Object.keys(col(c)).filter((id) => keep(col(c)[id])).map((id) => ({ id, data: () => col(c)[id] })); return { docs, forEach: (f) => docs.forEach(f) }; };
  return {
    state,
    runTransaction: (fn) => { // one at a time; the writes land together, once fn returns
      const run = txChain.then(async () => { const ops = []; const out = await fn({ get: (r) => r.get(), set: (r, d) => ops.push(() => r.set(d)), update: (r, d) => ops.push(() => r.update(d)) }); for (const o of ops) await o(); return out; });
      txChain = run.catch(() => {});
      return run;
    },
    get writes() { return writes; },
    collection: (c) => ({
      get: async () => read(c),
      where: (f, _op, v) => ({ get: async () => read(c, (d) => d[f] === v) }),
      doc: (id) => { const r = ref(c, id); return { ...r, set: async (d) => { writes++; return r.set(d); }, update: async (d) => { writes++; return r.update(d); }, create: async (d) => { writes++; return r.create(d); } }; },
    }),
    batch: () => { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), commit: async () => { for (const o of ops) await o(); } }; },
  };
}
const audits = [];
const tools = Object.fromEntries(siteQuestionTools({
  textResult: (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] }),
  toolError: (m) => ({ isError: true, content: [{ type: "text", text: m }] }),
  audit: async (s, name, d) => { audits.push([name, d]); },
}).map((t) => [t.name, t]));
const editor = { email: "sam@ph.example", role: "editor", scopes: ["board.read", "board.write"] };
const body = (r) => JSON.parse(r.content[0].text);
const errText = (r) => (r.isError ? r.content[0].text : "");
const call = async (name, args) => tools[name].run(args, editor);
// A writer's run, and the fact check of what an entry holds now by another run.
const BY = { why: "Win the visibility question", runId: "write-1", model: "claude-sonnet-5-6" };
const HELP = "https://personalisationhub.com/support-centre/getting-started/about-personalisation-hub/";
const SRC = { sources: [{ kind: "help-article", url: HELP }] };
const review = async (id, over = {}) => {
  const q = body(await call("get_site_question", { id }));
  const urls = ((q.waiting || q).sources || []).map((s) => ({ url: s.url, supports: true }));
  return call("record_site_question_review", { id, hash: q.hash, result: "pass", reason: "Each claim is in the source.", model: "claude-opus-5-6", runId: "check-1", sourceChecks: urls, ...over });
};

await test("functions/site-questions-core.js is the generated copy of public/js/site-questions-core.js", () => {
  execFileSync(process.execPath, [path.join(here, "site-questions-core-copy.mjs")], { stdio: "pipe" });
});

await test("the normalised question ignores case, punctuation, s/z spelling, stop words and plurals", () => {
  const k = core.questionKey("What is omnichannel personalisation?");
  assert.strictEqual(core.questionKey("WHAT IS OMNICHANNEL PERSONALIZATION"), k);
  assert.strictEqual(core.questionKey("what's omni-channel personalisation"), core.questionKey("whats omni channel personalisation"));
  assert.strictEqual(core.questionKey("How do supermarkets personalize their screens?"), core.questionKey("How does a supermarket personalise the screen"));
  assert.notStrictEqual(core.questionKey("What is in-store personalisation?"), k);
  assert.strictEqual(core.nearDuplicate("Who is Personalisation Hub for?", "Where does Personalisation Hub run?").near, false, "a question naming only the product is too broad to compare");
  assert.strictEqual(core.nearDuplicate("Pricing?", "What is the pricing for grocery?").near, false, "a one-word question is too broad to compare");
  assert.ok(core.similarity("What is an in-store retail media platform?", "What is an in-store retail media platform for grocery retailers?") >= core.NEAR_DUPLICATE_THRESHOLD);
});

await test("answer links: [text](/path/) and personalisationhub.com URLs read as site paths", () => {
  assert.deepStrictEqual(core.answerLinks("See [omnichannel](/personalisation/) and [docs](https://example.com/x)."), [{ text: "omnichannel", href: "/personalisation/" }, { text: "docs", href: "https://example.com/x" }]);
  assert.strictEqual(core.sitePath("https://personalisationhub.com/personalisation?x=1"), "/personalisation/");
  assert.strictEqual(core.sitePath("https://example.com/personalisation/"), "");
  assert.ok(core.linksTo("Read [more](https://www.personalisationhub.com/personalisation/).", "/personalisation/"));
});

await test("the import file holds what the site prints: every page with its WordPress page id, in order", () => {
  const pages = new Map();
  for (const e of IMPORT.entries) { if (!pages.has(e.ownerPath)) pages.set(e.ownerPath, []); pages.get(e.ownerPath).push(e); }
  for (const p of ["/", "/personalisation/", "/ai-agents/", "/industries/grocery/", "/run-your-own-rmn/", "/white-label-retail-media-platform/"]) assert.ok(pages.has(p), `${p} imported`);
  for (const [p, list] of pages) {
    assert.ok(Number.isInteger(list[0].ownerPageId) && list[0].ownerPageId > 0, `${p} has its page id`);
    assert.deepStrictEqual(list.map((e) => e.order), list.map((_, i) => i + 1), `${p} keeps its order`);
  }
  assert.strictEqual(pages.get("/personalisation/")[0].question, "What is omnichannel personalisation?");
  assert.strictEqual(new Set(IMPORT.entries.map((e) => e.id)).size, IMPORT.entries.length, "ids are unique");
  for (const e of IMPORT.entries) assert.ok(!/<[a-z]/i.test(e.answer), `${e.id}: plain text`);
});

await test("the import runs once: every question published, source existing page, a person's change kept", async () => {
  stubDb = fakeDb();
  const r = await ensureSiteQuestionsImport();
  assert.strictEqual(r.created, IMPORT.entries.length);
  const docs = Object.values(stubDb.state.siteQuestions);
  assert.ok(docs.every((d) => d.status === "published" && d.source.kind === "existing-page" && d.createdByEmail === "seed"));
  stubDb.state.siteQuestions["home-01"].answer = "Changed by a person.";
  delete stubDb.state.siteQuestions["home-02"];
  assert.deepStrictEqual(await ensureSiteQuestionsImport(), { imported: false });
  assert.strictEqual(stubDb.state.siteQuestions["home-01"].answer, "Changed by a person.");
  assert.strictEqual(stubDb.state.siteQuestions["home-02"], undefined, "a removed entry is not put back");
});

await test("list_site_questions with a page path returns that page's questions in order (test step 5)", async () => {
  stubDb = fakeDb();
  const r = body(await call("list_site_questions", { page: "/personalisation/" }));
  const want = IMPORT.entries.filter((e) => e.ownerPath === "/personalisation/");
  assert.strictEqual(r.count, want.length);
  assert.deepStrictEqual(r.questions.map((q) => q.question), want.map((e) => e.question));
  assert.ok(r.questions.every((q) => q.status === "published" && q.source.kind === "existing-page" && q.ownerPageId === 3566));
  const full = body(await call("list_site_questions", { page: "https://personalisationhub.com/personalisation" }));
  assert.strictEqual(full.count, want.length, "a full URL reads as its path");
  const grocery = body(await call("list_site_questions", { slug: "grocery" }));
  assert.ok(grocery.count > 0 && grocery.questions.every((q) => q.slugs.includes("grocery")));
  assert.strictEqual(body(await call("list_site_questions", { status: "proposed" })).count, 0);
});

await test("the duplicate report on the import shows the overlap across home, /personalisation/ and /ai-agents/ (test step 2)", async () => {
  stubDb = fakeDb();
  const r = body(await call("get_duplicate_report", {}));
  const g = r.sameQuestion.find((x) => x.question === "What data does Personalisation Hub use?");
  assert.ok(g, "the shared question is reported");
  const paths = g.pages.map((p) => p.path);
  for (const p of ["/", "/personalisation/", "/ai-agents/"]) assert.ok(paths.includes(p), `${p} answers it`);
  assert.ok(r.sameQuestion.some((x) => x.pages.length === 2), "a page pair answering the same question");
  assert.ok(r.nearDuplicates.length > 0 && r.nearDuplicates.every((x) => x.similarity >= core.NEAR_DUPLICATE_THRESHOLD || x.contained));
  assert.ok(r.nearDuplicates.some((x) => x.contained && [x.a.question, x.b.question].includes("What is omnichannel personalisation?")), "a short owner question is compared too");
  assert.deepStrictEqual(r.noPage, []);
  assert.strictEqual(r.counts.questions, IMPORT.entries.length);
});

await test("an equal question is refused and writes nothing; a near-duplicate is saved as proposed and flagged (test step 3)", async () => {
  stubDb = fakeDb();
  await ensureReady();
  const before = stubDb.writes;
  const same = await call("upsert_site_question", { ...BY, question: "WHAT IS OMNICHANNEL PERSONALIZATION", answer: "A copy.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "omnichannel personalization" } });
  assert.ok(same.isError);
  assert.match(errText(same), /Nothing was written/);
  assert.match(errText(same), /personalisation-01/);
  assert.strictEqual(stubDb.writes, before, "nothing written");
  const near = body(await call("upsert_site_question", { ...BY, question: "What is an in-store retail media platform for pharmacies?", answer: "A short answer.", ownerPath: "/industries/pharmacy/", source: { kind: "search-query", ref: "in-store retail media platform pharmacy" } }));
  assert.strictEqual(near.status, "proposed");
  assert.strictEqual(near.flagged, true);
  assert.ok(near.nearDuplicates.some((x) => x.question === "What is an in-store retail media platform?"));
  const d = stubDb.state.siteQuestions[near.id];
  assert.strictEqual(d.status, "proposed");
  assert.ok(d.flag.nearDuplicates.length > 0);
  assert.strictEqual(d.updatedByEmail, editor.email);
  const r = body(await call("get_duplicate_report", {}));
  assert.ok(r.flagged.some((x) => x.id === near.id));
});

await test("a new question is always proposed; status only moves forward; approval needs an owner page", async () => {
  stubDb = fakeDb();
  const pub = await call("upsert_site_question", { ...BY, question: "Can screens show bus times?", answer: "Yes.", status: "published", source: { kind: "visibility", ref: "grocery-03" } });
  assert.match(errText(pub), /always starts as proposed/);
  const noSrc = await call("upsert_site_question", { ...BY, question: "Can screens show bus times?", answer: "Yes." });
  assert.match(errText(noSrc), /source is required/);
  const made = body(await call("upsert_site_question", { ...BY, question: "Can screens show bus times?", answer: "Yes.", source: { kind: "visibility", ref: "grocery-03" } }));
  assert.strictEqual(made.status, "proposed");
  assert.match(errText(await call("upsert_site_question", { id: made.id, status: "approved" })), /needs an owner page/);
  const ok = body(await call("upsert_site_question", { id: made.id, status: "approved", ownerPath: "/industries/grocery/", ownerPageId: 9986, ...SRC, ...BY }));
  assert.deepStrictEqual([ok.status, ok.live, ok.check], ["proposed", false, "needs-review"], "asked for, not given before the fact check");
  const passed = body(await review(made.id));
  assert.deepStrictEqual([passed.status, passed.live, passed.published], ["approved", true, true]);
  assert.ok(ok.order > IMPORT.entries.filter((e) => e.ownerPath === "/industries/grocery/").length, "after the page's last question");
  assert.match(errText(await call("upsert_site_question", { id: made.id, status: "proposed" })), /forward only/);
  assert.match(errText(await call("upsert_site_question", { id: made.id, source: { kind: "search-query", ref: "x" } })), /cannot be changed/);
  assert.match(errText(await call("upsert_site_question", { ...BY, question: "Bad <b>html</b>?", answer: "<p>x</p>", source: { kind: "existing-page" } })), /plain text/);
  assert.match(errText(await call("upsert_site_question", { ...BY, id: "nope", answer: "x" })), /No question "nope"/);
});

await test("a variant must link to its parent's owner page, have its own page and not repeat the question (test step 4)", async () => {
  stubDb = fakeDb();
  const parentId = "personalisation-01"; // What is omnichannel personalisation? on /personalisation/
  const base = { question: "What is omnichannel personalisation for grocery?", ownerPath: "/industries/grocery/", ownerPageId: 9986, parentId, source: { kind: "search-query", ref: "omnichannel personalisation grocery" } };
  await ensureReady();
  const before = stubDb.writes;
  const noLink = await call("upsert_site_question", { ...BY, ...base, answer: "It joins the grocer's app, website and store screens." });
  assert.match(errText(noLink), /must link to its parent's owner page, \/personalisation\//);
  const samePage = await call("upsert_site_question", { ...BY, ...base, ownerPath: "/personalisation/", answer: "See [omnichannel personalisation](/personalisation/)." });
  assert.match(errText(samePage), /its own owner page/);
  const repeat = await call("upsert_site_question", { ...BY, ...base, question: "What is Omnichannel Personalization", answer: "See [omnichannel personalisation](/personalisation/)." });
  assert.match(errText(repeat), /must not repeat its parent's question/);
  assert.strictEqual(stubDb.writes, before, "nothing written");
  const ok = body(await call("upsert_site_question", { ...BY, ...base, answer: "It joins a grocer's app, website and store screens. See [omnichannel personalisation](/personalisation/)." }));
  assert.strictEqual(ok.created, true);
  const got = body(await call("get_site_question", { id: parentId }));
  assert.deepStrictEqual(got.variants.map((v) => v.id), [ok.id]);
  assert.match(errText(await call("retire_site_question", { id: parentId })), /live variants/);
});

await test("retire_site_question retires once, frees the question, and keeps the entry", async () => {
  stubDb = fakeDb();
  await ensureReady();
  assert.match(errText(await call("retire_site_question", { id: "personalisation-01" })), /reason and runId/);
  const bare = body(await call("retire_site_question", { id: "personalisation-01", reason: "moving to a variant", runId: "write-1" }));
  assert.deepStrictEqual([bare.check, bare.live], ["held", true], "with no source on record it waits for Rob");
  await call("upsert_site_question", { id: "personalisation-01", withdraw: true });
  stubDb.state.siteQuestions["personalisation-01"].sources = SRC.sources;
  const asked = body(await call("retire_site_question", { id: "personalisation-01", reason: "moving to a variant", runId: "write-1" }));
  assert.deepStrictEqual([asked.status, asked.live, asked.changed, asked.was, asked.check], ["published", true, true, "published", "needs-review"], "still on the website until its fact check");
  const r = body(await review("personalisation-01"));
  assert.deepStrictEqual([r.status, r.published], ["retired", true]);
  assert.strictEqual(stubDb.state.siteQuestions["personalisation-01"].status, "retired");
  assert.strictEqual(body(await call("retire_site_question", { id: "personalisation-01" })).changed, false);
  assert.ok(!body(await call("list_site_questions", { page: "/personalisation/" })).questions.some((q) => q.id === "personalisation-01"));
  assert.ok(body(await call("list_site_questions", { page: "/personalisation/", includeRetired: true })).questions.some((q) => q.id === "personalisation-01"));
  const again = body(await call("upsert_site_question", { ...BY, question: "What is omnichannel personalisation?", answer: "Again.", ownerPath: "/", source: { kind: "existing-page" } }));
  assert.strictEqual(again.created, true, "a retired question no longer owns its words");
  assert.match(errText(await call("upsert_site_question", { ...BY, id: "personalisation-01", answer: "x" })), /retired/);
  assert.ok(audits.some(([name]) => name === "retire_site_question"));
});

await test("contractions read as their full words; a possessive keeps its noun; a hyphenated word is one word", () => {
  const k = core.questionKey("What is omnichannel personalisation?");
  for (const q of ["What's omnichannel personalisation?", "What’s omnichannel personalisation?", "Whats omnichannel personalisation", "What is omni-channel personalisation?", "What is omni channel personalisation?"]) assert.strictEqual(core.questionKey(q), k, q);
  assert.strictEqual(core.questionKey("Who's it for?"), core.questionKey("Who is it for?"));
  assert.strictEqual(core.questionKey("How's it installed?"), core.questionKey("How is it installed?"));
  assert.strictEqual(core.questionKey("Where's the data kept?"), core.questionKey("Where is the data kept?"));
  assert.strictEqual(core.questionKey("That's the price?"), core.questionKey("That is the price?"));
  assert.strictEqual(core.questionKey("There's a free trial?"), core.questionKey("There is a free trial?"));
  assert.strictEqual(core.questionKey("It's self-hosted?"), core.questionKey("It is self hosted?"));
  assert.strictEqual(core.questionKey("Why doesn't it need an app?"), core.questionKey("Why does it not need an app?"));
  assert.strictEqual(core.questionKey("Can't I use my own screens?"), core.questionKey("Can I not use my own screens?"));
  assert.strictEqual(core.questionKey("What's the difference between a retail media platform and digital signage software?"), core.questionKey("What is the difference between a retail media platform and digital signage software?"));
  assert.deepStrictEqual(core.questionTokens("How is a visitor's position used?"), ["visitor", "position", "used"], "a possessive keeps its noun");
  assert.deepStrictEqual(core.questionTokens("Can we use shoppers' loyalty data?"), ["use", "shopper", "loyalty", "data"]);
  assert.strictEqual(core.questionKey("Does it support click-and-collect?"), core.questionKey("Does it support click and collect?"));
  assert.notStrictEqual(core.questionKey("What is in-store personalisation?"), k);
});

await test("a contraction of a published question is refused and writes nothing (test step 3)", async () => {
  stubDb = fakeDb();
  await ensureReady();
  const before = stubDb.writes;
  for (const question of ["What's omnichannel personalisation?", "What’s omni-channel personalization"]) {
    const r = await call("upsert_site_question", { ...BY, question, answer: "A copy.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: question } });
    assert.ok(r.isError, `${question} refused`);
    assert.match(errText(r), /personalisation-01/);
  }
  assert.strictEqual(stubDb.writes, before, "nothing written");
});

await test("a longer question holding every word of a short owner question is saved as proposed and flagged", async () => {
  stubDb = fakeDb();
  await ensureReady();
  const near = body(await call("upsert_site_question", { ...BY, question: "What does omnichannel personalisation mean for retailers?", answer: "A short answer.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "omnichannel personalisation meaning" } }));
  assert.strictEqual(near.status, "proposed");
  assert.strictEqual(near.flagged, true);
  const hit = near.nearDuplicates.find((x) => x.id === "personalisation-01");
  assert.ok(hit && hit.contained === true, "flagged as a near-duplicate of personalisation-01");
  assert.ok(stubDb.state.siteQuestions[near.id].flag.nearDuplicates.some((x) => x.id === "personalisation-01"));
  const far = body(await call("upsert_site_question", { ...BY, question: "Who is Personalisation Hub for in petrol stations?", answer: "A short answer.", ownerPath: "/industries/convenience/", source: { kind: "search-query", ref: "petrol station screens" } }));
  assert.ok(!(far.nearDuplicates || []).some((x) => x.question === "Who is Personalisation Hub for?"), "a question naming only the product is not a near-duplicate of everything");
});

await test("the import creates, never overwrites: an entry written before the marker is kept", async () => {
  stubDb = fakeDb();
  await stubDb.collection("siteQuestions").doc("home-01").set({ question: "Changed by an upsert first.", answer: "x", status: "proposed" });
  const [a, b] = await Promise.all([ensureSiteQuestionsImport(), ensureSiteQuestionsImport()]);
  assert.strictEqual(stubDb.state.siteQuestions["home-01"].question, "Changed by an upsert first.");
  assert.ok(a.created + b.created <= IMPORT.entries.length - 1, "no entry created twice");
  assert.strictEqual(Object.keys(stubDb.state.siteQuestions).length, IMPORT.entries.length);
});

await test("the report lists an approved question with no page id, and the page lists pages in order", () => {
  const list = [
    core.normaliseEntry("a", { question: "Who is it for?", answer: "x", ownerPath: "/x/", ownerPageId: null, status: "approved", order: 2 }),
    core.normaliseEntry("b", { question: "What is it?", answer: "x", ownerPath: "/x/", ownerPageId: 5, status: "published", order: 1 }),
    core.normaliseEntry("c", { question: "Where is it?", answer: "x", ownerPath: "/", ownerPageId: 1, status: "proposed", order: 1 }),
  ];
  assert.deepStrictEqual(core.duplicateReport(list).noPage.map((e) => e.id), ["a"]);
  assert.deepStrictEqual(core.pagesOf(list).map((p) => [p.path, p.entries.map((e) => e.id).join()]), [["/", "c"], ["/x/", "b,a"]]);
});

// ── The fact check gate (ticket 5ZkQWpBtUpTQusW0MyrT) ──
const LIVE_ID = "personalisation-01";
const VS_ID = "broadsign-alternative-03"; // on a comparison page, the only kind that may name a competitor
const stored = (id) => stubDb.state.siteQuestions[id];
const fresh = async () => { stubDb = fakeDb(); await ensureReady(); };

await test("the backfill keeps every live question live, tags industries, and records the first fact check of the text it checked (test step 7)", async () => {
  stubDb = fakeDb();
  await ensureSiteQuestionsImport();
  const before = JSON.parse(JSON.stringify(stubDb.state.siteQuestions));
  await Promise.all([ensureReady(), ensureReady()]);
  const after = stubDb.state.siteQuestions;
  assert.deepStrictEqual(Object.keys(after), Object.keys(before));
  for (const id of Object.keys(before)) {
    for (const k of ["question", "answer", "status", "ownerPath", "order"]) assert.deepStrictEqual(after[id][k], before[id][k], `${id} ${k}`);
    const e = core.normaliseEntry(id, after[id]);
    assert.strictEqual(core.approvalRefusal(e), "", `${id} may still be pushed`);
    assert.ok(core.isQuestionIndustry(after[id].industry), id);
  }
  assert.strictEqual(after["industries-grocery-01"].industry, "grocery");
  assert.strictEqual(after["home-01"].industry, "all-industries");
  const marker = stubDb.state.consoleConfig.siteQuestionsFactCheck;
  assert.strictEqual(marker.legacy, IMPORT.entries.length);
  assert.ok(marker.checked > 0, "some imported texts are the ones that were checked");
  assert.strictEqual(Object.keys(stubDb.state.siteQuestionHistory).length, marker.checked, "one history record each, though two ran at once");
  // Text the first fact check did not see is not given its result.
  stubDb = fakeDb();
  await ensureSiteQuestionsImport();
  const [id] = Object.entries(FACT.entries).find(([k, s]) => (before[k] || {}).question === s.question && s.answerHash === core.textHash({ answer: before[k].answer }));
  stored(id).answer = "Different.";
  await ensureReady();
  assert.deepStrictEqual([stored(id).review, core.marksOf(core.normaliseEntry(id, stored(id))).slice(0, 2)], [undefined, ["unchecked", "no-source"]]);
});

await test("the first fact check follows the gate's own rules for every question it covers", () => {
  for (const [id, s] of Object.entries(FACT.entries)) {
    assert.ok(core.REVIEW_RESULTS.includes(s.result) && s.reason, id);
    assert.deepStrictEqual(core.cleanSources(s.sources), { errors: [], sources: s.sources }, id);
    const good = new Set(s.sourceChecks.filter((c) => c.supports).map((c) => c.url));
    assert.ok(s.sources.every((x) => good.has(x.url)), id);
    if (s.result === "pass") assert.ok(s.sources.length, id);
  }
});

await test("a reworded answer keeps the live one until the top model passes it in another run (test step 1)", async () => {
  await fresh();
  const was = stored(LIVE_ID).answer;
  assert.match(errText(await call("upsert_site_question", { id: LIVE_ID, answer: "New." })), /why .* and runId/);
  const up = body(await call("upsert_site_question", { id: LIVE_ID, answer: "One experience on every channel.", ...SRC, ...BY }));
  assert.deepStrictEqual([up.live, up.waiting, up.check], [true, true, "needs-review"]);
  assert.strictEqual(stored(LIVE_ID).answer, was);
  assert.ok(body(await call("list_site_questions", { check: "needs-review" })).questions.some((q) => q.id === LIVE_ID), "in the reviewer's queue");
  assert.match(errText(await review(LIVE_ID, { runId: "write-1" })), /separate run/);
  assert.match(errText(await review(LIVE_ID, { model: "claude-sonnet-5-6" })), /not the top Claude model/);
  assert.match(errText(await review(LIVE_ID, { sourceChecks: [] })), /every source opened/);
  assert.match(errText(await review(LIVE_ID, { hash: "0" })), /text has changed/);
  assert.strictEqual(stored(LIVE_ID).answer, was, "no refused review publishes");
  const ok = body(await review(LIVE_ID));
  assert.deepStrictEqual([ok.published, ok.waiting, ok.marks], [true, false, []]);
  assert.strictEqual(stored(LIVE_ID).answer, "One experience on every channel.");
  assert.deepStrictEqual([stored(LIVE_ID).approval.kind, stored(LIVE_ID).approval.model, stored(LIVE_ID).pending], ["review", "claude-opus-5-6", null]);
});

await test("an edit after the pass needs a new review; only the exact text reviewed counts (test step 2)", async () => {
  await fresh();
  const id = body(await call("upsert_site_question", { question: "Can screens show bus times?", answer: "Yes.", ownerPath: "/industries/grocery/", source: { kind: "visibility", ref: "grocery-03" }, ...SRC, ...BY })).id;
  assert.strictEqual(body(await review(id)).check, "clear");
  assert.strictEqual(stored(id).status, "proposed", "a pass alone does not publish what nobody asked to publish");
  await call("upsert_site_question", { id, answer: "Yes, from any feed.", ...BY });
  const asked = body(await call("upsert_site_question", { id, status: "published" }));
  assert.deepStrictEqual([asked.status, asked.check], ["proposed", "needs-review"], "the pass was for the old text");
  assert.strictEqual(body(await review(id)).status, "published");
  // Changing only a source is a change too: the check was of the text against its sources.
  const src = body(await call("upsert_site_question", { id, sources: [], ...BY }));
  assert.deepStrictEqual([src.check, stored(id).sources.length], ["held", 1]);
  // Order and tags are not facts: they apply at once.
  const moved = body(await call("upsert_site_question", { id, slugs: ["grocery"], industry: "grocery" }));
  assert.strictEqual(moved.waiting, true);
  assert.strictEqual(stored(id).industry, "grocery");
  assert.strictEqual(body(await call("upsert_site_question", { id, withdraw: true })).waiting, false);
  assert.strictEqual(body(await call("upsert_site_question", { id, order: 7 })).waiting, false);
  assert.strictEqual(stored(id).order, 7);
});

await test("no source, or a competitor's name, is held whatever the review says; the owner decides on the exact text (test steps 3 to 5)", async () => {
  await fresh();
  const base = { ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "x" }, ...BY };
  const bare = body(await call("upsert_site_question", { ...base, question: "Can screens show tide times?", answer: "Yes." })).id;
  assert.strictEqual(body(await call("upsert_site_question", { id: bare, status: "published" })).check, "held");
  assert.match(errText(await review(bare)), /at least one source/);
  const ref = body(await review(bare, { result: "needs-rob" }));
  assert.deepStrictEqual([ref.published, ref.check, stored(bare).status], [false, "held", "proposed"]);
  // A Help Centre link in the answer counts only when the reviewer confirms it.
  const link = body(await call("upsert_site_question", { ...base, question: "Can screens show moon phases?", answer: `Yes. See [the guide](${HELP}).` })).id;
  assert.ok(core.matchesCheck(core.normaliseEntry(link, stored(link)), "no-source"));
  assert.strictEqual(body(await review(link, { sourceChecks: [{ url: HELP, supports: true }] })).check, "clear");
  // A competitor's name, in the text or a link, and one only the reviewer spotted.
  const was = stored(VS_ID).answer;
  body(await call("upsert_site_question", { id: VS_ID, answer: "Unlike BroadSign, it is one experience.", ...SRC, ...BY }));
  const held = body(await review(VS_ID));
  assert.deepStrictEqual([held.published, held.check, held.holds], [false, "held", [{ kind: "competitor", names: ["Broadsign"] }]]);
  assert.strictEqual(stored(VS_ID).answer, was, "the live answer is unchanged");
  assert.deepStrictEqual(["Fusion", "OnQ Solutions", "Broadsigns"].map((t) => core.competitorsIn(t)), [[], [], []]);
  assert.deepStrictEqual(core.competitorsIn("[x](/onq-digital-alternative/) and impress plus"), ["onQ Digital", "Engagis"]);
  const hash = stored(VS_ID).pending.hash;
  assert.match((await decideQuestion({ id: VS_ID, hash: "0", decision: "approved" }, "rob@ph.example")).error, /changed since/);
  assert.match((await decideQuestion({ id: VS_ID, hash, decision: "rejected" }, "rob@ph.example")).error, /needs a comment/);
  const yes = await decideQuestion({ id: VS_ID, hash, decision: "approved", comment: "Fine." }, "rob@ph.example");
  assert.strictEqual(yes.published, true);
  assert.strictEqual(stored(VS_ID).answer, "Unlike BroadSign, it is one experience.");
  assert.strictEqual(stored(VS_ID).approval.kind, "owner");
  // Changed afterwards: held again. Sent back: with the comment. A fail: never approvable.
  body(await call("upsert_site_question", { id: VS_ID, answer: "Unlike Broadsign, it is one.", ...BY }));
  const second = body(await review(VS_ID));
  assert.strictEqual(second.check, "held");
  assert.strictEqual((await decideQuestion({ id: VS_ID, hash: second.hash, decision: "rejected", comment: "Leave them out." }, "rob@ph.example")).outcome.check, "rejected");
  body(await call("upsert_site_question", { id: VS_ID, answer: "Broadsign is worse.", ...BY }));
  const bad = body(await review(VS_ID, { result: "fail", reason: "Not in the source." }));
  assert.strictEqual(bad.check, "failed");
  assert.match((await decideQuestion({ id: VS_ID, hash: bad.hash, decision: "approved" }, "rob@ph.example")).error, /nothing held/);
  assert.ok(!Object.keys(tools).some((t) => /decide|approve/.test(t)), "no MCP tool approves a held question");
});

await test("a question's history shows before, after, who, why, the review and the decision (test step 6)", async () => {
  await fresh();
  const was = stored(VS_ID).answer;
  await call("upsert_site_question", { id: VS_ID, answer: "Broadsign aside, one experience.", ...SRC, ...BY });
  const r = body(await review(VS_ID));
  await decideQuestion({ id: VS_ID, hash: r.hash, decision: "approved", comment: "OK" }, "rob@ph.example");
  const h = (await historyOf(VS_ID)).filter((x) => x.by !== "seed");
  assert.deepStrictEqual(h.map((x) => x.event), ["published", "decided", "reviewed", "change-proposed"], "newest first");
  const [pub, dec, rev, ask] = h;
  assert.deepStrictEqual([ask.before.answer, ask.after.answer, ask.why, ask.by, ask.agent], [was, "Broadsign aside, one experience.", BY.why, editor.email, { runId: "write-1", model: "claude-sonnet-5-6" }]);
  assert.deepStrictEqual([rev.review.result, rev.review.model, rev.agent.runId], ["pass", "claude-opus-5-6", "check-1"]);
  assert.deepStrictEqual([dec.decision.decision, dec.by], ["approved", "rob@ph.example"]);
  assert.deepStrictEqual([pub.before.answer, pub.after.answer, pub.review.result], [was, "Broadsign aside, one experience.", "pass"]);
  assert.strictEqual(body(await call("get_site_question", { id: VS_ID })).history[0].event, "published");
});

await test("history keeps the order events were saved in when the clock stands still or steps back, and older events stay in time order", async () => {
  await fresh();
  const RealDate = Date;
  let clock = RealDate.parse("2026-12-23T00:00:00.000Z");
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock); } static now() { return clock; } };
  let id;
  try {
    id = body(await call("upsert_site_question", { question: "Can screens show tide times?", answer: "Yes.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "x" }, ...SRC, ...BY })).id;
    await call("upsert_site_question", { id, status: "published" });
    assert.strictEqual(body(await review(id)).published, true); // two events in one write
    clock -= 5;
    await call("upsert_site_question", { id, answer: "Yes, all day.", ...BY });
  } finally { globalThis.Date = RealDate; }
  const order = async () => (await historyOf(id)).map((x) => x.event);
  const saved = await order();
  assert.deepStrictEqual(saved.slice(0, 3), ["change-proposed", "published", "reviewed"]);
  assert.strictEqual(saved.at(-1), "created");
  const seqs = Object.values(stubDb.state.siteQuestionHistory).filter((h) => h.entryId === id).map((h) => h.seq).sort((a, b) => a - b);
  assert.deepStrictEqual([seqs, stored(id).historySeq], [saved.map((_, i) => i + 1), saved.length], "one number each, none used twice");
  // Events saved before the numbers: after the numbered ones, newest first by time.
  for (const [k, at] of [["old-1", "2026-12-22T01:00:00.000Z"], ["old-3", "2026-12-22T03:00:00.000Z"], ["old-2", "2026-12-22T02:00:00.000Z"]]) stubDb.state.siteQuestionHistory[k] = { entryId: id, at, event: k };
  assert.deepStrictEqual(await order(), [...saved, "old-3", "old-2", "old-1"]);
  assert.ok((await historyOf(id)).every((x) => !("seq" in x) && !("entryId" in x)));
});

await test("a waiting change cannot publish a question another entry took meanwhile", async () => {
  await fresh();
  const mk = async (ownerPath) => body(await call("upsert_site_question", { question: `Can screens show tram times on ${ownerPath}?`, answer: "Yes.", ownerPath, source: { kind: "search-query", ref: "x" }, ...SRC, ...BY })).id;
  const a = await mk("/industries/grocery/"), b = await mk("/industries/qsr/");
  for (const id of [a, b]) await call("upsert_site_question", { id, status: "published" });
  assert.match(errText(await call("upsert_site_question", { id: b, question: "Can screens show tram times on /industries/grocery/?", ...BY })), /same question/, "another entry's waiting question counts");
  stored(b).question = stored(a).question; // as if both had been written at once
  assert.strictEqual(body(await review(a)).published, true);
  const late = body(await review(b));
  assert.strictEqual(late.published, false);
  assert.match(late.next, /already asks the same question/);
});

// ── What stands against a text follows the text (the review findings of 22 Dec 2026) ──
const ROB = "rob@ph.example";
const reword = async (answer, over = {}) => body(await call("upsert_site_question", { id: LIVE_ID, answer, ...SRC, ...BY, ...over }));

// ── A competitor's question sits on its comparison page (ticket q7L6Cy5Gm5tngSw6Ri1B) ──
await test("a question naming a competitor is refused on a feature or industry page and proposed on that competitor's page", async () => {
  await fresh();
  const base = { answer: "It depends on the job.", ownerPageId: 1, source: { kind: "visibility", ref: "retail-media-30" }, ...SRC, ...BY };
  const count = () => Object.keys(stubDb.state.siteQuestions).length, n = count();
  const refused = async (over) => errText(await call("upsert_site_question", { ...base, ...over }));
  const q = "Is Fusion Signage enough for a moon shop?";
  const features = ["/", "/digital-signage/", "/retail-queue-management/", "/retail-appointment-bookings/", "/white-label-retail-media-platform/", "/ai-agents/", "/store-sites/", "/personalisation/", "/localisation-geo-targeting/", "/connected-retail-experiences/", "/industries/grocery/", "/a-new-feature-page/"];
  for (const ownerPath of features) assert.match(await refused({ question: q, ownerPath }), /never on .*set ownerPath to \/fusion-signage-alternative\/ \(Fusion Signage\)/, ownerPath);
  for (const [name, page] of [["Broadsign", "/broadsign-alternative/"], ["onQ", "/onq-digital-alternative/"], ["Impress Plus", "/engagis-alternative/"], ["OptiSigns", "/optisigns-alternatives/"], ["Yodeck", "/yodeck-alternatives/"], ["Screen Cloud", "/screencloud-alternatives/"]]) assert.ok((await refused({ question: `Is ${name} enough for a moon shop?`, ownerPath: "/digital-signage/" })).includes(page), name);
  assert.match(await refused({ question: "Which signage suits a moon shop?", answer: "Not Fusion Signage.", ownerPath: "/digital-signage/" }), /Refused/, "in the answer too");
  assert.match(await refused({ question: "Is Salesforce enough for a moon shop?", ownerPath: "/personalisation/" }), /salesforce-marketing-cloud-alternatives/);
  assert.strictEqual(core.rivalPageProblem({ question: "Which systems does it connect to?", answer: "Salesforce and others.", ownerPath: "/personalisation/" }), "", "an integration named in an answer");
  assert.match(await refused({ question: q, ownerPath: "/engagis-alternative/" }), /asks about Fusion Signage/, "another competitor's page");
  assert.strictEqual(count(), n, "nothing was written");
  // No page given: its comparison page is proposed. A guide may compare several.
  const made = body(await call("upsert_site_question", { ...base, question: q }));
  assert.deepStrictEqual([made.ownerPath, stored(made.id).status], ["/fusion-signage-alternative/", "proposed"]);
  assert.ok(body(await call("upsert_site_question", { ...base, question: "Which signage suits a moon shop?", answer: "Broadsign or Yodeck.", ownerPath: "/best-moon-signage/" })).id);
  // An entry cannot be moved onto a feature page, or be given a competitor's name there.
  assert.match(errText(await call("upsert_site_question", { id: made.id, ownerPath: "/digital-signage/", ...BY })), /Refused/);
  assert.match(errText(await call("upsert_site_question", { id: LIVE_ID, answer: "Unlike Broadsign, it is one.", ...SRC, ...BY })), /Refused/);
  // One stored there before the rule: not published, but it can be moved, reworded or retired.
  const old = { ...stored(made.id), ownerPath: "/digital-signage/" };
  stubDb.state.siteQuestions[made.id] = old;
  assert.match(core.publishBlockers(core.normaliseEntry(made.id, old), []).join(), /comparison page/);
  assert.match(errText(await call("upsert_site_question", { id: made.id, status: "approved" })), /Refused/);
  assert.ok(!errText(await call("upsert_site_question", { id: made.id, order: 4 })).includes("Refused"), "a change that does not touch it");
  assert.strictEqual(body(await call("upsert_site_question", { id: made.id, ownerPath: "/fusion-signage-alternative/", ...BY })).ownerPath, "/fusion-signage-alternative/");
  stubDb.state.siteQuestions[made.id] = { ...old };
  body(await call("retire_site_question", { id: made.id, reason: "x", runId: "w" }));
  assert.strictEqual(stored(made.id).status, "retired");
});

await test("Qminder, Qmatic and Waitwhile follow the competitor rule: only on their own comparison page, held for the owner", async () => {
  await fresh();
  const base = { answer: "It depends on the job.", ownerPageId: 1, source: { kind: "visibility", ref: "virtual-queue-appointments-11" }, ...SRC, ...BY };
  const count = () => Object.keys(stubDb.state.siteQuestions).length, n = count();
  const q = (name) => `Is ${name} enough for a moon shop?`;
  for (const [name, page] of [["Qminder", "/qminder-alternatives/"], ["qminder", "/qminder-alternatives/"], ["QMatic", "/qmatic-alternatives/"], ["Qmatic Orchestra", "/qmatic-alternatives/"], ["WAITWHILE", "/waitwhile-alternatives/"], ["Booxi", "/booxi-alternatives/"], ["Qudini", "/qudini-alternatives/"], ["Verint Queue Management", "/qudini-alternatives/"]]) {
    for (const ownerPath of ["/retail-queue-management/", "/retail-appointment-bookings/", "/industries/telco/"]) assert.ok(errText(await call("upsert_site_question", { ...base, question: q(name), ownerPath })).includes(`set ownerPath to ${page}`), `${name} on ${ownerPath}`);
  }
  assert.match(errText(await call("upsert_site_question", { ...base, question: "Which queue tool suits a moon shop?", answer: "Not Waitwhile.", ownerPath: "/retail-queue-management/" })), /Refused/, "in the answer too");
  assert.match(errText(await call("upsert_site_question", { ...base, question: q("Qminder"), ownerPath: "/qmatic-alternatives/" })), /asks about Qminder/, "another competitor's page");
  assert.strictEqual(count(), n, "nothing was written");
  assert.deepStrictEqual(["qminder", "QMatic", "Waitwhile", "Qminder or Waitwhile"].map((t) => core.rivalPageFor(q(t))), ["/qminder-alternatives/", "/qmatic-alternatives/", "/waitwhile-alternatives/", ""], "no page given");
  for (const [name, page] of [["Qminder", "/qminder-alternatives/"], ["Qmatic", "/qmatic-alternatives/"], ["Waitwhile", "/waitwhile-alternatives/"], ["Booxi", "/booxi-alternatives/"], ["Verint (Qudini)", "/qudini-alternatives/"]]) {
    const made = body(await call("upsert_site_question", { ...base, question: q(name), ownerPath: page }));
    const e = core.normaliseEntry(made.id, stored(made.id));
    assert.deepStrictEqual([e.ownerPath, e.status, made.check, made.holds], [page, "proposed", "held", [{ kind: "competitor", names: [name] }]]);
    assert.ok(core.matchesCheck(e, "competitor"));
    const before = count();
    const again = await call("upsert_site_question", { ...base, question: q(name), ownerPath: page });
    assert.match(errText(again), new RegExp(`already proposed on ${page} as ${made.id}`));
    assert.strictEqual(count(), before, "the same question again adds no second entry");
  }
});

await test("the Booxi and Qudini questions: added once, proposed, each on its own page, held for the owner and not fact checked; a bare Verint is no competitor", async () => {
  await fresh();
  delete stubDb.state.consoleConfig[RIVALS_MARKER];
  const before = Object.keys(stubDb.state.siteQuestions).length;
  await Promise.all([ensureReady(), ensureReady()]);
  assert.strictEqual(Object.keys(stubDb.state.siteQuestions).length, before + 2);
  for (const [id, page, name] of [["booxi-alternatives-01", "/booxi-alternatives/", "Booxi"], ["qudini-alternatives-01", "/qudini-alternatives/", "Verint (Qudini)"]]) {
    const e = core.normaliseEntry(id, stored(id)), g = core.gateOf(e);
    assert.deepStrictEqual([e.status, e.ownerPath, e.order, g.state, g.holds, g.review, e.sources.length], ["proposed", page, 1, "held", [{ kind: "competitor", names: [name] }], null, 4]);
    assert.deepStrictEqual(core.competitorsIn(e.answer), [], "the answer names no competitor");
    assert.strictEqual((await historyOf(id)).length, 1);
    assert.match(errText(await call("upsert_site_question", { question: e.question, answer: "x", ownerPath: page, source: { kind: "visibility", ref: "x" }, ...SRC, ...BY })), /already proposed/);
  }
  assert.deepStrictEqual(await ensureQueueRivals(), { added: 0 });
  assert.deepStrictEqual(core.competitorsIn("Verint makes contact-centre software."), []);
});

await test("no question the website was imported with breaks the competitor rule, and every competitor's page is a comparison page", () => {
  assert.deepStrictEqual(IMPORT.entries.map((e) => core.rivalPageProblem(e)).filter(Boolean), []);
  for (const v of core.RIVAL_PAGES) assert.ok(core.isComparisonPage(v.page), v.page);
  for (const p of ["/", "/digital-signage/", "/industries/retail-media/", "/run-your-own-rmn/"]) assert.ok(!core.isComparisonPage(p), p);
  assert.deepStrictEqual([core.rivalPageFor("OnQ Solutions or Fusion?"), core.rivalPageFor("onQ vs Broadsign?")], ["", ""]);
});

await test("a second check of the same text never lifts a fail, a needs-rob or a competitor a reviewer flagged (test step 8)", async () => {
  await fresh();
  const was = stored(LIVE_ID).answer;
  for (const [answer, first, want] of [
    ["One experience, everywhere.", { result: "fail", reason: "Not in the source." }, "failed"],
    ["One experience, on all of them.", { result: "needs-rob", reason: "Cannot tell." }, "held"],
    ["Better than Acme Signs.", { competitors: ["Acme Signs"] }, "held"],
  ]) {
    await reword(answer);
    assert.strictEqual(body(await review(LIVE_ID, first)).check, want);
    const again = body(await review(LIVE_ID, { runId: "check-2" }));
    assert.deepStrictEqual([again.published, again.check], [false, want], answer);
    assert.strictEqual(stored(LIVE_ID).answer, was, "the live answer stays");
  }
  // Both checks are in the history as they were given; the name still counts after a small edit.
  assert.deepStrictEqual((await historyOf(LIVE_ID)).filter((x) => x.event === "reviewed" && x.by !== "seed").map((x) => x.review.result), ["pass", "pass", "pass", "needs-rob", "pass", "fail"]);
  await reword("Better than ACME Signs, always.");
  const edited = body(await review(LIVE_ID));
  assert.deepStrictEqual([edited.check, edited.holds], ["held", [{ kind: "competitor", names: ["Acme Signs"] }]]);
  assert.strictEqual((await decideQuestion({ id: LIVE_ID, hash: edited.hash, decision: "approved" }, ROB)).published, true);
  // A stricter later check counts; an approval never publishes over a fail.
  await reword("One more experience.");
  const h = body(await review(LIVE_ID, { result: "needs-rob" })).hash;
  assert.strictEqual(body(await review(LIVE_ID, { runId: "check-2", result: "fail", reason: "Wrong." })).check, "failed");
  assert.match((await decideQuestion({ id: LIVE_ID, hash: h, decision: "approved" }, ROB)).error, /nothing held/);
  // Two reviewers at once, in either order: the stricter result stands.
  await reword("Yet another experience.");
  await Promise.all([review(LIVE_ID, { result: "fail", reason: "Wrong." }), review(LIVE_ID, { runId: "check-2" })]);
  assert.strictEqual(core.gateOf(core.normaliseEntry(LIVE_ID, stored(LIVE_ID))).state, "failed");
});

await test("a mark on live text stays through a later pass", async () => {
  await fresh();
  const id = Object.keys(FACT.entries).find((k) => FACT.entries[k].result === "fail" && stored(k) && stored(k).review);
  const r = body(await review(id));
  assert.ok(r.marks.includes("failed"));
  assert.strictEqual(stored(id).status, "published");
  // Reworded, then typed back: the live text did not pass, so it does not publish again by itself.
  const old = { answer: stored(id).answer, sources: stored(id).sources };
  await call("upsert_site_question", { id, answer: "One plain answer.", ...SRC, ...BY });
  assert.strictEqual(body(await review(id)).published, true);
  assert.strictEqual(body(await call("upsert_site_question", { id, ...old, ...BY })).check, "failed");
});

await test("text that failed or that Rob sent back stays refused when it comes back: edited to and fro, withdrawn, or added as a new question (test step 9)", async () => {
  await fresh();
  const was = stored(VS_ID).answer;
  await reword("Unlike Broadsign, it is one.", { id: VS_ID });
  const held = body(await review(VS_ID));
  await decideQuestion({ id: VS_ID, hash: held.hash, decision: "rejected", comment: "Leave them out." }, ROB);
  await reword("Something else.", { id: VS_ID });
  assert.strictEqual((await reword("Unlike Broadsign, it is one.", { id: VS_ID })).check, "rejected");
  assert.strictEqual(body(await review(VS_ID, { runId: "check-2" })).published, false);
  await call("upsert_site_question", { id: VS_ID, withdraw: true });
  const back = await reword("Unlike Broadsign, it is one.", { id: VS_ID });
  assert.deepStrictEqual([back.check, stored(VS_ID).answer], ["rejected", was]);
  assert.match(back.next, /Leave them out/);
  assert.strictEqual(body(await review(VS_ID, { runId: "check-3" })).published, false);
  // Rob may change his mind on that exact text; later it comes back on his approval.
  assert.strictEqual((await decideQuestion({ id: VS_ID, hash: back.hash, decision: "approved" }, ROB)).published, true);
  await reword("One plain answer.", { id: VS_ID });
  assert.strictEqual(body(await review(VS_ID)).published, true);
  assert.deepStrictEqual([(await reword("Unlike Broadsign, it is one.", { id: VS_ID })).waiting, stored(VS_ID).approval.kind], [false, "owner"]);
  // A fail, the same way; text that only passed is checked again.
  await reword("It is free.", { id: VS_ID });
  await review(VS_ID, { result: "fail", reason: "It is not." });
  assert.strictEqual((await reword("One plain answer.", { id: VS_ID })).check, "needs-review");
  assert.strictEqual((await reword("It is free.", { id: VS_ID })).check, "failed");
  assert.strictEqual(body(await review(VS_ID, { runId: "check-2" })).published, false);
  // The same words as a new question.
  const add = { question: "Can screens show tide times?", answer: "Always.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "x" }, ...SRC, ...BY };
  const a = body(await call("upsert_site_question", add)).id;
  await review(a, { result: "fail", reason: "Not always." });
  await call("retire_site_question", { id: a });
  const b = body(await call("upsert_site_question", add));
  assert.strictEqual(b.check, "failed");
  await call("upsert_site_question", { id: b.id, status: "published" });
  assert.strictEqual(body(await review(b.id, { runId: "check-2" })).published, false);
});

await test("a page change that takes a live question off the website waits like a retirement (test step 10)", async () => {
  await fresh();
  const id = Object.keys(stubDb.state.siteQuestions).find((k) => stored(k).ownerPageId && !core.marksOf(core.normaliseEntry(k, stored(k))).length);
  const page = stored(id).ownerPageId, was = JSON.parse(JSON.stringify(stored(id)));
  stubDb.state.siteQuestionPages = { [page]: { synced: true }, 9001: { synced: true }, 9002: { synced: false } };
  const SYNCED = new Set([page, 9001]);
  const entry = () => core.normaliseEntry(id, stored(id));
  const plan = (e = entry()) => core.planSync([e], [{ id: 77, bank_id: id, owner_page_id: page, order: e.order, question: e.question, answer_html: core.wpAnswerHtml(e.answer), status: "publish" }], { synced: SYNCED })[0];
  assert.match(errText(await call("upsert_site_question", { id, ownerPageId: null })), /off its page needs why .* and runId/);
  assert.match(errText(await call("upsert_site_question", { id, ownerPageId: null, answer: "New.", ...BY })), /separate call/);
  for (const [to, ownerPath] of [[null, was.ownerPath], [9002, "/not-synced/"]]) {
    const ask = body(await call("upsert_site_question", { id, ownerPageId: to, ownerPath, ...BY }));
    assert.deepStrictEqual([ask.live, ask.waiting, stored(id).ownerPageId, stored(id).ownerPath, plan().kind], [true, true, page, was.ownerPath, "skip"], "still on the website");
  }
  assert.match(errText(await review(id, { runId: "write-1" })), /separate run/);
  assert.match(errText(await call("upsert_site_question", { id, answer: "New.", ownerPageId: null, ownerPath: was.ownerPath, ...BY })), /separate call/);
  const done = body(await review(id, { sourceChecks: [] }));
  assert.deepStrictEqual([done.published, stored(id).ownerPageId, stored(id).answer, plan().kind], [true, 9002, was.answer, "unpublish"]);
  assert.deepStrictEqual((await historyOf(id)).filter((x) => x.by !== "seed").map((x) => x.event), ["taken-off", "reviewed", "take-off-requested", "take-off-requested"]);
  // Its text is still approved, so it goes back on a synced page at once; between synced pages too (test step 11).
  for (const to of [9001, page]) assert.strictEqual(body(await call("upsert_site_question", { id, ownerPageId: to, ownerPath: was.ownerPath })).waiting, false);
  assert.strictEqual(core.approvalRefusal(entry()), "");
  // A failed one stays refused, and withdrawing keeps the question where it is.
  await call("upsert_site_question", { id, ownerPageId: null, ...BY });
  assert.match(body(await review(id, { result: "fail", reason: "Still wanted." })).next, /withdraw: true/);
  assert.strictEqual(body(await review(id, { runId: "check-2" })).published, false);
  assert.strictEqual(body(await call("upsert_site_question", { id, withdraw: true })).waiting, false);
  assert.strictEqual(body(await call("upsert_site_question", { id, ownerPageId: null, ...BY })).check, "failed");
  await call("upsert_site_question", { id, withdraw: true });
  // The sync itself refuses an unchecked move; a page that stops syncing still clears its entries (test step 12).
  const moved = { ...entry(), ownerPageId: 9002, removal: null };
  assert.deepStrictEqual([plan(moved).kind, /no fact check/.test(plan(moved).reason)], ["refuse", true]);
  SYNCED.delete(page);
  assert.strictEqual(plan().kind, "unpublish");
  // Held when the question names a competitor or has no source.
  await fresh();
  const bare = Object.keys(stubDb.state.siteQuestions).find((k) => stored(k).ownerPageId && core.marksOf(core.normaliseEntry(k, stored(k))).includes("no-source"));
  await call("upsert_site_question", { id: bare, ownerPageId: null, ...BY });
  assert.deepStrictEqual([body(await review(bare)).check, Boolean(stored(bare).ownerPageId)], ["held", true]);
});

// YXo5CdmxpcsFtLGyk5gn: a person manages a question on the page through the same functions as an agent.
await test("a person's edit, retirement and approval go through the same rules and fact check", async () => {
  await fresh();
  const me = "editor@ph.example", src = SRC.sources, was = stored(LIVE_ID).answer;
  const hashOf = (id) => core.textHash(core.candidateOf(core.normaliseEntry(id, stored(id))));
  const h0 = hashOf(LIVE_ID);
  assert.match((await consoleManage("save", { id: LIVE_ID, hash: h0, answer: "New." }, me)).error, /why/);
  assert.match((await consoleManage("save", { id: LIVE_ID, answer: "New.", why: "x" }, me)).error, /hash is required/);
  assert.match((await consoleManage("save", { id: LIVE_ID, hash: h0, status: "proposed", why: "x" }, me)).error, /Nothing to save/, "status is not an edit");
  // Test step 7: the edit waits for its fact check; the website keeps the live answer.
  const saved = await consoleManage("save", { id: LIVE_ID, hash: h0, answer: "One experience in every store.", sources: src, why: "Clearer" }, me);
  assert.deepStrictEqual([saved.outcome.waiting, saved.outcome.check, saved.outcome.live], [true, "needs-review", true]);
  assert.strictEqual(stored(LIVE_ID).answer, was);
  assert.deepStrictEqual([stored(LIVE_ID).pending.author.by, stored(LIVE_ID).pending.author.why], [me, "Clearer"]);
  assert.match(stored(LIVE_ID).pending.author.runId, /^console-/);
  assert.match((await consoleManage("save", { id: LIVE_ID, hash: h0, answer: "Over it.", why: "x" }, me)).error, /changed since/, "a save over a change made meanwhile");
  assert.match((await consoleManage("approve", { id: LIVE_ID, hash: hashOf(LIVE_ID) }, me, { owner: true })).error, /not been fact checked/, "nobody approves past the check");
  assert.strictEqual(body(await review(LIVE_ID)).published, true);
  assert.strictEqual(stored(LIVE_ID).answer, "One experience in every store.");
  // The bank's own rules still refuse.
  assert.match((await consoleManage("save", { id: LIVE_ID, hash: hashOf(LIVE_ID), answer: "<b>Hi</b>", why: "x" }, me)).error, /no HTML/);
  // Retiring a live question waits for its check.
  assert.match((await consoleManage("retire", { id: LIVE_ID }, me)).error, /why/);
  const gone = await consoleManage("retire", { id: LIVE_ID, why: "Out of date" }, me);
  assert.deepStrictEqual([gone.outcome.waiting, stored(LIVE_ID).status, stored(LIVE_ID).pending.retire], [true, "published", true]);
  // A proposed one retires at once.
  const mk = async (question, more = {}) => body(await call("upsert_site_question", { question, answer: "Yes.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "x" }, ...BY, ...more })).id;
  const p1 = await mk("Can screens show tram times?", SRC);
  assert.strictEqual((await consoleManage("retire", { id: p1, why: "No" }, me)).outcome.waiting, false);
  assert.strictEqual(stored(p1).status, "retired");
  // Approving a proposed question: not before its text has passed, then it goes live.
  const p2 = await mk("Can screens show ferry times?", SRC);
  assert.match((await consoleManage("approve", { id: p2, hash: hashOf(p2) }, me, { owner: true })).error, /not been fact checked/);
  await review(p2);
  assert.strictEqual(stored(p2).status, "proposed");
  assert.match((await consoleManage("approve", { id: p2, hash: "0" }, me)).error, /changed since/);
  await consoleManage("approve", { id: p2, hash: hashOf(p2) }, me);
  assert.strictEqual(stored(p2).status, "approved");
  // Held: not before its check, and then only by the owner.
  const p3 = await mk("Can screens show bus times?");
  assert.match((await consoleManage("approve", { id: p3, hash: hashOf(p3) }, me, { owner: true })).error, /not been fact checked/);
  await review(p3, { result: "needs-rob" });
  assert.match((await consoleManage("approve", { id: p3, hash: hashOf(p3) }, me)).error, /held for the account owner/);
  const ok = await consoleManage("approve", { id: p3, hash: hashOf(p3) }, "rob@ph.example", { owner: true });
  assert.deepStrictEqual([ok.outcome.waiting, stored(p3).status, stored(p3).approval.kind], [false, "approved", "owner"]);
  // A failed text is nobody's to approve; one the owner sent back is still the owner's.
  const p4 = await mk("Can screens show taxi times?", SRC);
  await review(p4, { result: "fail" });
  assert.match((await consoleManage("approve", { id: p4, hash: hashOf(p4) }, me, { owner: true })).error, /failed its fact check/);
  const p5 = await mk("Can screens show train times?");
  await review(p5, { result: "needs-rob" });
  await decideQuestion({ id: p5, hash: hashOf(p5), decision: "rejected", comment: "Not yet" }, "rob@ph.example");
  assert.match((await consoleManage("approve", { id: p5, hash: hashOf(p5) }, me)).error, /sent back/);
  await consoleManage("approve", { id: p5, hash: hashOf(p5) }, "rob@ph.example", { owner: true });
  assert.strictEqual(stored(p5).status, "approved");
  // Taking a live question off its page waits, and is not saved together with new text.
  const live = Object.keys(IMPORT.entries).map((k) => IMPORT.entries[k].id).find((k) => k !== LIVE_ID && stored(k) && stored(k).ownerPageId && stored(k).status === "published" && !stored(k).pending);
  assert.match((await consoleManage("save", { id: live, hash: hashOf(live), ownerPageId: null, answer: "New.", why: "x" }, me)).error, /checked by itself/);
  const off = await consoleManage("save", { id: live, hash: hashOf(live), ownerPageId: null, why: "Answered elsewhere" }, me);
  assert.deepStrictEqual([off.outcome.waiting, stored(live).pending.offPage, Boolean(stored(live).ownerPageId)], [true, true, true]);
  assert.match((await consoleManage("approve", { id: "nope", hash: "x" }, me)).error, /No question/);
});

console.log(`site-questions: ${n} tests passed`);
