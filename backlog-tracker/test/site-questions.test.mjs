// Promote › Conversion Funnel › Question bank (ticket T0b8wsoUHxdQnsJwr4Hm; public/js/site-questions-core.js,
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
  return origLoad.call(this, request, ...rest);
};
const { siteQuestionTools, ensureSiteQuestionsImport } = require("../functions/site-questions.js");
const IMPORT = require("../functions/site-questions-import.json");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

function fakeDb() {
  const state = {};
  const col = (c) => (state[c] = state[c] || {});
  const ref = (c, id) => ({
    id,
    get: async () => ({ id, exists: Boolean(col(c)[id]), data: () => col(c)[id] }),
    set: async (d) => { col(c)[id] = JSON.parse(JSON.stringify(d)); },
    update: async (d) => { if (!col(c)[id]) throw new Error(`no document ${c}/${id}`); col(c)[id] = { ...col(c)[id], ...JSON.parse(JSON.stringify(d)) }; },
  });
  let writes = 0;
  return {
    state,
    get writes() { return writes; },
    collection: (c) => ({
      get: async () => { const docs = Object.keys(col(c)).map((id) => ({ id, data: () => col(c)[id] })); return { docs, forEach: (f) => docs.forEach(f) }; },
      doc: (id) => { const r = ref(c, id); return { ...r, set: async (d) => { writes++; return r.set(d); }, update: async (d) => { writes++; return r.update(d); } }; },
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

await test("functions/site-questions-core.js is the generated copy of public/js/site-questions-core.js", () => {
  execFileSync(process.execPath, [path.join(here, "site-questions-core-copy.mjs")], { stdio: "pipe" });
});

await test("the normalised question ignores case, punctuation, s/z spelling, stop words and plurals", () => {
  const k = core.questionKey("What is omnichannel personalisation?");
  assert.strictEqual(core.questionKey("WHAT IS OMNICHANNEL PERSONALIZATION"), k);
  assert.strictEqual(core.questionKey("what's omni-channel personalisation"), core.questionKey("whats omni channel personalisation"));
  assert.strictEqual(core.questionKey("How do supermarkets personalize their screens?"), core.questionKey("How does a supermarket personalise the screen"));
  assert.notStrictEqual(core.questionKey("What is in-store personalisation?"), k);
  assert.strictEqual(core.similarity("What data does it use?", "What data does Personalisation Hub use?"), 0, "too few words to compare");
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
  assert.ok(r.nearDuplicates.length > 0 && r.nearDuplicates.every((x) => x.similarity >= core.NEAR_DUPLICATE_THRESHOLD));
  assert.deepStrictEqual(r.noPage, []);
  assert.strictEqual(r.counts.questions, IMPORT.entries.length);
});

await test("an equal question is refused and writes nothing; a near-duplicate is saved as proposed and flagged (test step 3)", async () => {
  stubDb = fakeDb();
  await ensureSiteQuestionsImport();
  const before = stubDb.writes;
  const same = await call("upsert_site_question", { question: "WHAT IS OMNICHANNEL PERSONALIZATION", answer: "A copy.", ownerPath: "/industries/grocery/", source: { kind: "search-query", ref: "omnichannel personalization" } });
  assert.ok(same.isError);
  assert.match(errText(same), /Nothing was written/);
  assert.match(errText(same), /personalisation-01/);
  assert.strictEqual(stubDb.writes, before, "nothing written");
  const near = body(await call("upsert_site_question", { question: "What is an in-store retail media platform for pharmacies?", answer: "A short answer.", ownerPath: "/industries/pharmacy/", source: { kind: "search-query", ref: "in-store retail media platform pharmacy" } }));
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
  const pub = await call("upsert_site_question", { question: "Can screens show bus times?", answer: "Yes.", status: "published", source: { kind: "visibility", ref: "grocery-03" } });
  assert.match(errText(pub), /always starts as proposed/);
  const noSrc = await call("upsert_site_question", { question: "Can screens show bus times?", answer: "Yes." });
  assert.match(errText(noSrc), /source is required/);
  const made = body(await call("upsert_site_question", { question: "Can screens show bus times?", answer: "Yes.", source: { kind: "visibility", ref: "grocery-03" } }));
  assert.strictEqual(made.status, "proposed");
  assert.match(errText(await call("upsert_site_question", { id: made.id, status: "approved" })), /needs an owner page/);
  const ok = body(await call("upsert_site_question", { id: made.id, status: "approved", ownerPath: "/industries/grocery/", ownerPageId: 9986 }));
  assert.strictEqual(ok.status, "approved");
  assert.ok(ok.order > IMPORT.entries.filter((e) => e.ownerPath === "/industries/grocery/").length, "after the page's last question");
  assert.match(errText(await call("upsert_site_question", { id: made.id, status: "proposed" })), /forward only/);
  assert.match(errText(await call("upsert_site_question", { id: made.id, source: { kind: "search-query", ref: "x" } })), /cannot be changed/);
  assert.match(errText(await call("upsert_site_question", { question: "Bad <b>html</b>?", answer: "<p>x</p>", source: { kind: "existing-page" } })), /plain text/);
  assert.match(errText(await call("upsert_site_question", { id: "nope", answer: "x" })), /No question "nope"/);
});

await test("a variant must link to its parent's owner page, have its own page and not repeat the question (test step 4)", async () => {
  stubDb = fakeDb();
  const parentId = "personalisation-01"; // What is omnichannel personalisation? on /personalisation/
  const base = { question: "What is omnichannel personalisation for grocery?", ownerPath: "/industries/grocery/", ownerPageId: 9986, parentId, source: { kind: "search-query", ref: "omnichannel personalisation grocery" } };
  await ensureSiteQuestionsImport();
  const before = stubDb.writes;
  const noLink = await call("upsert_site_question", { ...base, answer: "It joins the grocer's app, website and store screens." });
  assert.match(errText(noLink), /must link to its parent's owner page, \/personalisation\//);
  const samePage = await call("upsert_site_question", { ...base, ownerPath: "/personalisation/", answer: "See [omnichannel personalisation](/personalisation/)." });
  assert.match(errText(samePage), /its own owner page/);
  const repeat = await call("upsert_site_question", { ...base, question: "What is Omnichannel Personalization", answer: "See [omnichannel personalisation](/personalisation/)." });
  assert.match(errText(repeat), /must not repeat its parent's question/);
  assert.strictEqual(stubDb.writes, before, "nothing written");
  const ok = body(await call("upsert_site_question", { ...base, answer: "It joins a grocer's app, website and store screens. See [omnichannel personalisation](/personalisation/)." }));
  assert.strictEqual(ok.created, true);
  const got = body(await call("get_site_question", { id: parentId }));
  assert.deepStrictEqual(got.variants.map((v) => v.id), [ok.id]);
  assert.match(errText(await call("retire_site_question", { id: parentId })), /live variants/);
});

await test("retire_site_question retires once, frees the question, and keeps the entry", async () => {
  stubDb = fakeDb();
  await ensureSiteQuestionsImport();
  const r = body(await call("retire_site_question", { id: "personalisation-01", reason: "moving to a variant" }));
  assert.deepStrictEqual([r.status, r.changed, r.was], ["retired", true, "published"]);
  assert.strictEqual(stubDb.state.siteQuestions["personalisation-01"].status, "retired");
  assert.strictEqual(body(await call("retire_site_question", { id: "personalisation-01" })).changed, false);
  assert.ok(!body(await call("list_site_questions", { page: "/personalisation/" })).questions.some((q) => q.id === "personalisation-01"));
  assert.ok(body(await call("list_site_questions", { page: "/personalisation/", includeRetired: true })).questions.some((q) => q.id === "personalisation-01"));
  const again = body(await call("upsert_site_question", { question: "What is omnichannel personalisation?", answer: "Again.", ownerPath: "/", source: { kind: "existing-page" } }));
  assert.strictEqual(again.created, true, "a retired question no longer owns its words");
  assert.match(errText(await call("upsert_site_question", { id: "personalisation-01", answer: "x" })), /retired/);
  assert.ok(audits.some(([name]) => name === "retire_site_question"));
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

console.log(`site-questions: ${n} tests passed`);
