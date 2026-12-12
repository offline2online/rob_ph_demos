// Promote › Conversion Funnel › Search & AI visibility (ticket iPMrZNcvSd43glBLa1e1;
// public/js/visibility-core.js, functions/visibility.js): the seed, the summary's
// shares and changes, the MCP tools' validation and idempotency, and the page's
// industry filter. No network, no Firebase: the tools run on an in-memory store.
import assert from "node:assert";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../public/js/visibility-core.js";
import { INDUSTRY_NAMES } from "../public/js/funnel-core.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Module = require("module");
let stubDb = null;
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "firebase-admin/firestore") return { FieldValue: { serverTimestamp: () => "SERVER_TS" }, getFirestore: () => stubDb };
  return origLoad.call(this, request, ...rest);
};
const { visibilityTools, ensureVisibilitySeed } = require("../functions/visibility.js");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

function fakeDb() {
  const state = {};
  const col = (c) => (state[c] = state[c] || {});
  const ref = (c, id) => ({
    id,
    get: async () => ({ id, exists: Boolean(col(c)[id]), data: () => col(c)[id] }),
    set: async (d) => { col(c)[id] = JSON.parse(JSON.stringify(d)); },
  });
  return {
    state,
    collection: (c) => ({
      get: async () => { const docs = Object.keys(col(c)).map((id) => ({ id, data: () => col(c)[id] })); return { docs, forEach: (f) => docs.forEach(f) }; },
      doc: (id) => ref(c, id),
    }),
    batch: () => { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), commit: async () => { for (const o of ops) await o(); } }; },
  };
}
const audits = [];
const tools = Object.fromEntries(visibilityTools({
  textResult: (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] }),
  toolError: (m) => ({ isError: true, content: [{ type: "text", text: m }] }),
  audit: async (s, name, d) => { audits.push([name, d]); },
}).map((t) => [t.name, t]));
const editor = { email: "sam@ph.example", role: "editor", scopes: ["board.read", "board.write"] };
const body = (r) => JSON.parse(r.content[0].text);
const summaryOf = async (industry) => body(await tools.get_visibility_summary.run(industry ? { industry } : {}, editor)).industries;
const fromStore = (db) => ({
  questions: Object.entries(db.state.visibilityQuestions || {}).map(([id, d]) => core.normaliseQuestion(id, d)),
  checks: Object.entries(db.state.visibilityChecks || {}).map(([id, d]) => core.normaliseCheck(id, d)),
});

await test("functions/visibility-core.js is the generated copy of public/js/visibility-core.js", () => {
  execFileSync(process.execPath, [path.join(here, "visibility-core-copy.mjs")], { stdio: "pipe" });
});

await test("the nine industries are the funnel's industries, by slug and name", () => {
  assert.deepStrictEqual(core.VIS_INDUSTRY_NAMES, INDUSTRY_NAMES);
  assert.strictEqual(core.industrySlugOf("Grocery"), "grocery");
  assert.strictEqual(core.industrySlugOf("retail-media"), "retail-media");
  assert.strictEqual(core.industrySlugOf("Retail media"), "retail-media");
  assert.strictEqual(core.industrySlugOf("Groceries"), "");
});

await test("the tools are list_visibility_questions and get_visibility_summary (read) and record_visibility_check (write)", () => {
  assert.deepStrictEqual(Object.values(tools).map((t) => [t.name, t.scope]).sort(), [["get_visibility_summary", "board.read"], ["list_visibility_questions", "board.read"], ["record_visibility_check", "board.write"]]);
});

await test("seeding creates the 16 questions and the 12 Dec baseline run, once; the summary reads 0% ranked and 0% named for both industries", async () => {
  stubDb = fakeDb();
  const list = body(await tools.list_visibility_questions.run({}, editor));
  assert.strictEqual(list.count, 16);
  assert.deepStrictEqual([...new Set(list.questions.map((q) => q.industry))], ["convenience", "grocery"]);
  assert.strictEqual(list.questions.filter((q) => q.industry === "grocery").length, 8);
  assert.ok(list.questions.some((q) => q.text === "How do virtual queues work at deli and service counters?"));
  const checks = Object.values(stubDb.state.visibilityChecks);
  assert.strictEqual(checks.filter((c) => c.runDate === "2026-12-12" && c.surface === "web-search" && c.siteRank === "none").length, 16);
  const ai = checks.filter((c) => c.surface === "google-ai-overview");
  assert.strictEqual(ai.length, 3);
  assert.ok(ai.every((c) => c.named === false && c.cited === false && c.siteRank === null && /not recorded/.test(c.notes)));
  const s = await summaryOf();
  assert.deepStrictEqual(s.map((i) => i.industry), ["convenience", "grocery"]);
  for (const i of s) {
    assert.strictEqual(i.ranked.share, 0, `${i.industry} ranked`);
    assert.strictEqual(i.ranked.of, 8);
    assert.strictEqual(i.named.share, 0, `${i.industry} named`);
    assert.strictEqual(i.cited.share, 0, `${i.industry} cited`);
    assert.strictEqual(i.ranked.change, null, "no previous run to compare with");
    assert.strictEqual(i.latestRun, "2026-12-12");
    assert.strictEqual(i.absentQuestions.length, 8, "every question is a content gap");
  }
  // A second call seeds nothing, and an edited or deactivated question stays as it is.
  stubDb.state.visibilityQuestions["grocery-08"].active = false;
  stubDb.state.visibilityQuestions["grocery-07"].text = "Edited";
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  delete stubDb.state.consoleConfig;
  const again = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([again.questions, again.checks], [0, 0], "create-only: nothing already there is rewritten");
  assert.strictEqual(stubDb.state.visibilityQuestions["grocery-08"].active, false);
  assert.strictEqual(stubDb.state.visibilityQuestions["grocery-07"].text, "Edited");
});

const run2 = () => ({
  runDate: "2026-12-19",
  rows: core.SEED_QUESTIONS.map((q) => ({ questionId: q.id, surface: "web-search", siteRank: q.id === "grocery-03" ? 7 : "none" }))
    .concat([{ questionId: "grocery-01", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["VendorA", "VendorB"], citedSources: ["https://www.trade.example/article"] },
      { questionId: "grocery-02", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["vendora"] }]),
});

await test("a second run with one grocery question at #7: grocery ranked 1 of 8 (12.5%), +12.5 pts; re-sending it adds no rows", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  const before = Object.keys(stubDb.state.visibilityChecks).length;
  const r = body(await tools.record_visibility_check.run(run2(), editor));
  assert.deepStrictEqual([r.rows, r.created, r.replaced], [18, 18, 0]);
  const after = Object.keys(stubDb.state.visibilityChecks).length;
  assert.strictEqual(after, before + 18);
  let [g] = await summaryOf("grocery");
  assert.deepStrictEqual([g.ranked.n, g.ranked.of, g.ranked.share, g.ranked.change], [1, 8, 12.5, 12.5]);
  assert.strictEqual(g.named.share, 0);
  assert.strictEqual(g.named.of, 2, "the latest run that checked AI answers");
  assert.strictEqual(g.named.change, 0);
  assert.deepStrictEqual(g.namedInstead.map((v) => [v.vendor, v.count]), [["VendorA", 2], ["VendorB", 1]]);
  assert.strictEqual(g.absentQuestions.length, 7, "the question at #7 is no longer a gap");
  assert.deepStrictEqual(g.trend.map((t) => [t.week, t.ranked]), [["2026-12-07", 0], ["2026-12-14", 12.5]]);
  const [c] = await summaryOf("convenience");
  assert.deepStrictEqual([c.ranked.share, c.ranked.change], [0, 0]);
  assert.strictEqual(stubDb.state.visibilityChecks["2026-12-19_google-ai-overview_grocery-01"].citedSources[0], "trade.example");
  // Re-sending the same run replaces its rows.
  const again = body(await tools.record_visibility_check.run(run2(), editor));
  assert.deepStrictEqual([again.created, again.replaced], [0, 18]);
  assert.strictEqual(Object.keys(stubDb.state.visibilityChecks).length, after);
  [g] = await summaryOf("grocery");
  assert.deepStrictEqual([g.ranked.n, g.ranked.of, g.ranked.share, g.ranked.change], [1, 8, 12.5, 12.5]);
  assert.deepStrictEqual(audits.filter((a) => a[0] === "record_visibility_check").length, 2);
});

await test("an invalid industry, surface, question id, rank or date is refused and nothing is written", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  const count = () => Object.keys(stubDb.state.visibilityChecks).length;
  const before = count();
  const bad = async (args, re) => {
    const r = await tools.record_visibility_check.run(args, editor);
    assert.ok(r.isError, `refused: ${JSON.stringify(args)}`);
    assert.match(r.content[0].text, re);
    assert.strictEqual(count(), before);
  };
  const ok = { questionId: "grocery-01", surface: "google-web", siteRank: 3 };
  await bad({ runDate: "2026-12-19", rows: [ok, { questionId: "grocery-02", surface: "Google Web" }] }, /surface "Google Web" is not a surface/);
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, industry: "groceries" }] }, /industry "groceries" is not one of/);
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, industry: "banking" }] }, /does not match the question's industry/);
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, questionId: "nope" }] }, /questionId "nope" is not a question/);
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, siteRank: 11 }] }, /siteRank is 1 to 10/);
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, citedSources: ["not a domain"] }] }, /is not a domain/);
  await bad({ runDate: "2026-13-01", rows: [ok] }, /runDate must be a date/);
  await bad({ runDate: "2026-12-19", rows: [ok, ok] }, /listed twice/);
  // Read tools refuse an unknown industry too.
  for (const name of ["list_visibility_questions", "get_visibility_summary"]) {
    const r = await tools[name].run({ industry: "groceries" }, editor);
    assert.ok(r.isError && /not one of/.test(r.content[0].text), name);
  }
  // An open surface list: a new surface slug is accepted.
  const r = body(await tools.record_visibility_check.run({ runDate: "2026-12-19", rows: [{ ...ok, surface: "perplexity", siteRank: null, named: true, cited: true }] }, editor));
  assert.strictEqual(r.created, 1);
});

await test("the page's industry filter narrows the section to that industry", () => {
  const db = fakeDb();
  stubDb = db;
  return ensureVisibilitySeed(db).then(() => {
    const { questions, checks } = fromStore(db);
    assert.deepStrictEqual(core.buildVisibility(questions, checks, "").industries.map((i) => i.slug), ["convenience", "grocery"]);
    assert.deepStrictEqual(core.buildVisibility(questions, checks, "Grocery").industries.map((i) => i.slug), ["grocery"]);
    const tel = core.buildVisibility(questions, checks, "Telco");
    assert.deepStrictEqual(tel.industries.map((i) => [i.slug, i.questions, i.runs.length]), [["telco", 0, 0]], "a filtered industry with nothing in it still shows, empty");
    assert.strictEqual(core.buildVisibility([], [], "").empty, true);
  });
});

await test("display helpers: shares, changes and results read plainly", () => {
  assert.strictEqual(core.fmtShare(12.5), "12.5%");
  assert.strictEqual(core.fmtShare(0), "0%");
  assert.strictEqual(core.fmtShare(null), "–");
  assert.strictEqual(core.fmtPoints(12.5), "+12.5 pts");
  assert.strictEqual(core.fmtPoints(-3), "−3.0 pts");
  assert.strictEqual(core.fmtPoints(null), "");
  assert.strictEqual(core.resultText({ siteRank: 7, named: null, cited: null }), "#7");
  assert.strictEqual(core.resultText({ siteRank: "none", named: null, cited: null }), "Not in top 10");
  assert.strictEqual(core.resultText({ siteRank: null, named: false, cited: false }), "Not named, not cited");
  assert.strictEqual(core.weekOf("2026-12-12"), "2026-12-07");
  const lines = core.trendLines([{ ranked: 0, named: 0, cited: null }, { ranked: 50, named: null, cited: null }], 100, 40);
  assert.deepStrictEqual(lines.ranked, ["0,40 100,20"]);
  assert.deepStrictEqual(lines.named, ["0,40"]);
  assert.deepStrictEqual(lines.cited, []);
});

console.log(`visibility: ${n} passed`);
