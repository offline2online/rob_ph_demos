// Promote › Conversion Funnel › Search & AI visibility (tickets iPMrZNcvSd43glBLa1e1, CijQ5fl92AcNG140iE9x;
// public/js/visibility-core.js, functions/visibility.js): the seed, the summary's
// shares and changes, the MCP tools' validation and idempotency, and the page's
// industry filter. No network, no Firebase: the tools run on an in-memory store.
import assert from "node:assert";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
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

// The 15 Dec 2026 seed step (topic sets, ticket 5IDmxJcEnQfQpBQBCDhF) has its own tests at the
// end. Every earlier test describes the tracker before it, so fakeDb() marks that step as
// already run; fakeDb({ fresh: true }) is a database where nothing has run.
const TOPICS_MARKER = "visibilitySeedTopicSets";
// The onQ Digital questions' step (ticket pSj52cjm5d0YOBMvfnPN) likewise: fakeDb() and
// fakeDb({ fresh: true }) mark it as run; fakeDb({ fresh: true, all: true }) runs every step.
// Its own tests are at the very end.
const ONQ_MARKER = "visibilitySeedOnqQuestions";
// The Fusion Signage and Engagis questions' step (ticket 07c07bsHKzUuJM4b1Cyn) is marked as run
// in every fakeDb() but fakeDb({ fresh: true, all: true, fusion: true }); its tests are at the end.
const FUSION_MARKER = "visibilitySeedFusionEngagisQuestions";
// The focus step (ticket CmyZ9LwO1iig8O16FmhS: convenience, grocery and connected-experiences
// questions set inactive) is marked as run in every fakeDb() but fakeDb({ ..., focus: true }); its
// tests are at the end.
const FOCUS_MARKER = "visibilitySeedFocusGroups";
// The Omni-channel questions' step (ticket goHunyb85omM2rNY1m70) is marked as run in every fakeDb()
// but fakeDb({ ..., omni: true }); its tests are at the end.
const OMNI_MARKER = "visibilitySeedOmniQuestions";
// The even coverage step (23 Dec 2026) is marked as run in every fakeDb() but fakeDb({ ..., coverage: true }).
const COVERAGE_MARKER = "visibilitySeedCoverage";
// The step that writes how the 27 Dec 2026 rows were read is marked as run in every fakeDb() but fakeDb({ ..., routes: true }).
const ROUTES_MARKER = "visibilityReadingRoutes";
// The Virtual queue & appointments step (ticket VzZ2ZMXR3sqXVW71f6Ic) is marked as run in every fakeDb() but fakeDb({ ..., queue: true }).
const QUEUE_MARKER = "visibilitySeedQueueQuestions";
// The Booxi and Qudini step (ticket mfWF1BtBg0yDwjS62WTn) is marked as run in every fakeDb() but fakeDb({ ..., rivals: true }).
const RIVALS_MARKER = "visibilitySeedQueueRivals";
function fakeDb(opts = {}) {
  const skipFusion = { ...(opts.rivals ? {} : { [RIVALS_MARKER]: { skippedInTest: true } }), ...(opts.queue ? {} : { [QUEUE_MARKER]: { skippedInTest: true } }), ...(opts.routes ? {} : { [ROUTES_MARKER]: { skippedInTest: true } }), ...(opts.fusion ? {} : { [FUSION_MARKER]: { skippedInTest: true } }), ...(opts.focus ? {} : { [FOCUS_MARKER]: { skippedInTest: true } }), ...(opts.omni ? {} : { [OMNI_MARKER]: { skippedInTest: true } }), ...(opts.coverage ? {} : { [COVERAGE_MARKER]: { skippedInTest: true } }) };
  const state = opts.fresh ? (opts.all ? { consoleConfig: { ...skipFusion } } : { consoleConfig: { [ONQ_MARKER]: { skippedInTest: true }, ...skipFusion } })
    : { consoleConfig: { [TOPICS_MARKER]: { skippedInTest: true }, [ONQ_MARKER]: { skippedInTest: true }, ...skipFusion } };
  const col = (c) => (state[c] = state[c] || {});
  const ref = (c, id) => ({
    id,
    get: async () => ({ id, exists: Boolean(col(c)[id]), data: () => col(c)[id] }),
    set: async (d) => { col(c)[id] = JSON.parse(JSON.stringify(d)); },
    update: async (d) => { if (!col(c)[id]) throw new Error(`no document ${c}/${id}`); col(c)[id] = { ...col(c)[id], ...JSON.parse(JSON.stringify(d)) }; },
    delete: async () => { delete col(c)[id]; },
  });
  return {
    state,
    collection: (c) => {
      // where() for the work list's title ranges (ticket QYFI58W1pVdzP0lvK08R): ">", "<" and "==".
      const q = (filters) => ({
        where: (f, op, v) => q(filters.concat([[f, op, v]])),
        get: async () => {
          const ok = (d) => filters.every(([f, op, v]) => d[f] != null && (op === ">" ? d[f] > v : op === "<" ? d[f] < v : op === "==" ? d[f] === v : op === "!=" ? d[f] !== v : false));
          const docs = Object.keys(col(c)).filter((id) => ok(col(c)[id])).map((id) => ({ id, data: () => col(c)[id] }));
          return { docs, forEach: (f) => docs.forEach(f) };
        },
      });
      return { get: q([]).get, where: q([]).where, doc: (id) => ref(c, id) };
    },
    batch: () => { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), update: (r, d) => ops.push(() => r.update(d)), delete: (r) => ops.push(() => r.delete()), commit: async () => { for (const o of ops) await o(); } }; },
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
// The summary of each group named, in that order (with no industry the summary has the three focus
// groups only since ticket CmyZ9LwO1iig8O16FmhS; any other group is asked for by its slug).
const summaryOfGroups = async (slugs) => (await Promise.all(slugs.map(summaryOf))).flat();
// Only a count list's fixed competitors: the runs also add vendors from the data (goHunyb85omM2rNY1m70, tested at the end).
const fixedOnly = (c) => Object.fromEntries(["broadsign", "onq", "fusion", "engagis"].filter((k) => k in c).map((k) => [k, c[k]]));
const fixedHistory = (h) => h.map((x) => ({ ...x, surfaces: x.surfaces.map((c) => ({ ...c, competitors: fixedOnly(c.competitors) })) }));
const RCG = ["retail-media", "convenience", "grocery"];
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

const NOT_SET_UP = "Not set up: no API reading yet. An admin can add the key in Settings → Integrations & MCP";
await test("the tools are list_visibility_questions and get_visibility_summary (read) and record_visibility_check, ask_visibility_engine and set_visibility_check_schedule (write)", () => {
  assert.deepStrictEqual(Object.values(tools).map((t) => [t.name, t.scope]).sort(), [["ask_visibility_engine", "board.write"], ["get_visibility_summary", "board.read"], ["list_visibility_questions", "board.read"], ["record_visibility_check", "board.write"], ["set_visibility_check_schedule", "board.write"]]);
  assert.strictEqual(tools.set_visibility_check_schedule.role, "admin");
});

const snapshot = (db) => JSON.stringify([db.state.visibilityQuestions, db.state.visibilityChecks, db.state.consoleConfig]);

await test("a fresh database: the first call seeds 34 active questions (18 Retail Media, 8 Fuel & Convenience, 8 Grocery) plus 2 deactivated, and the corrected baseline", async () => {
  stubDb = fakeDb();
  const list = body(await tools.list_visibility_questions.run({}, editor));
  assert.strictEqual(list.count, 34);
  assert.deepStrictEqual([...new Set(list.questions.map((q) => q.industry))], ["retail-media", "convenience", "grocery"], "Retail Media first, then Fuel & Convenience, then Grocery");
  assert.deepStrictEqual(["retail-media", "convenience", "grocery"].map((i) => list.questions.filter((q) => q.industry === i).length), [18, 8, 8]);
  assert.deepStrictEqual(list.questions.slice(0, 10).map((q) => q.text), core.RETAIL_MEDIA_QUESTIONS.map((q) => q.text));
  assert.deepStrictEqual([list.questions[10].id, list.questions[10].text, list.questions[10].active], ["retail-media-11", "What are the best Broadsign alternatives for in-store retail media?", true]);
  assert.ok(list.questions.some((q) => q.text === "How do you advertise on fuel pump screens?"));
  assert.ok(list.questions.some((q) => q.text === "How much does supermarket digital signage cost?"));
  assert.ok(!list.questions.some((q) => /own AWS account|personalised with AI/.test(q.text)), "the swapped-out questions are not active");
  const all = body(await tools.list_visibility_questions.run({ includeInactive: true }, editor));
  assert.strictEqual(all.count, 36);
  assert.deepStrictEqual(all.questions.filter((q) => !q.active).map((q) => q.id).sort(), ["convenience-07", "grocery-05"]);
  const checks = Object.values(stubDb.state.visibilityChecks);
  const web = checks.filter((c) => c.runDate === "2026-12-12" && c.surface === "web-search" && c.siteRank === "none");
  assert.strictEqual(web.length, 24, "16 fuel and grocery searches plus 8 Retail Media");
  assert.ok(!web.some((c) => ["retail-media-05", "retail-media-09"].includes(c.questionId)), "questions 5 and 9 were not checked");
  const ai = checks.filter((c) => c.surface === "google-ai-overview");
  assert.deepStrictEqual(ai.map((c) => c.questionId).sort(), ["convenience-01", "convenience-04", "grocery-03", "retail-media-02", "retail-media-03", "retail-media-04"]);
  assert.ok(!ai.some((c) => /not recorded/.test(c.notes)));
  const rm4 = stubDb.state.visibilityChecks["2026-12-12_google-ai-overview_retail-media-04"];
  assert.deepStrictEqual([rm4.named, rm4.cited, rm4.citedSources], [true, true, ["personalisationhub.com"]]);
  assert.deepStrictEqual(stubDb.state.visibilityChecks["2026-12-12_google-ai-overview_retail-media-03"].citedSources, ["adopsmedia.net", "occstrategy.com", "topsort.com"]);
  assert.match(stubDb.state.visibilityChecks["2026-12-12_google-ai-overview_convenience-04"].notes, /fuel signage plus retail media/);
  const s = await summaryOfGroups(RCG);
  assert.deepStrictEqual(s.map((i) => i.industry), ["retail-media", "convenience", "grocery"]);
  for (const i of s) {
    assert.strictEqual(i.ranked.share, 0, `${i.industry} ranked`);
    assert.strictEqual(i.ranked.change, null, "no previous run to compare with");
    assert.strictEqual(i.latestRun, "2026-12-12");
  }
  const by = Object.fromEntries(s.map((i) => [i.industry, i]));
  assert.deepStrictEqual([by["retail-media"].named.n, by["retail-media"].named.of, by["retail-media"].named.share], [1, 3, 33.3]);
  assert.deepStrictEqual([by.convenience.named.n, by.convenience.named.of], [0, 2]);
  assert.deepStrictEqual([by.grocery.named.n, by.grocery.named.of], [0, 1]);
  assert.deepStrictEqual(by["retail-media"].uncheckedQuestions.map((q) => q.id), ["retail-media-05", "retail-media-09", "retail-media-11", ...core.EVALUATION_QUESTIONS.map((q) => q.id)]);
  assert.ok(by.convenience.namedInstead.some((v) => v.vendor === "Eagle Eye"));
  // A second call changes nothing.
  const before = snapshot(stubDb);
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  await tools.get_visibility_summary.run({}, editor);
  assert.strictEqual(snapshot(stubDb), before);
  // Re-running the first step alone (its marker gone) is create-only: nothing comes back.
  stubDb.state.visibilityQuestions["grocery-08"].active = false;
  stubDb.state.visibilityQuestions["grocery-07"].text = "Edited";
  delete stubDb.state.consoleConfig.visibilitySeed;
  const again = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([again.questions, again.checks], [0, 0], "create-only: nothing already there is rewritten");
  assert.strictEqual(stubDb.state.visibilityQuestions["grocery-08"].active, false);
  assert.strictEqual(stubDb.state.visibilityQuestions["grocery-07"].text, "Edited");
  assert.ok(!stubDb.state.visibilityChecks["2026-12-12_google-ai-overview_grocery-01"], "a removed baseline row is not put back");
});

// The live database: the first seed (before this ticket) already ran, with three AI rows
// on convenience-01, convenience-02 and grocery-01 saying which three was not recorded.
function firstSeedOnly() {
  const db = fakeDb();
  const q = (id, x) => ({ industry: x.industry, text: x.text, active: true, order: x.order, createdByEmail: "seed", updatedByEmail: "seed" });
  db.state.visibilityQuestions = Object.fromEntries(core.SEED_QUESTIONS.map((x) => [x.id, q(x.id, x)]));
  const OLD_NOTE = "12 Dec 2026 baseline: three questions were checked in Google AI Overviews and none named or cited Personalisation Hub; which three was not recorded, so these rows are placed on the first questions of each set.";
  const rows = core.SEED_QUESTIONS.map((x) => ({ runDate: "2026-12-12", surface: "web-search", questionId: x.id, industry: x.industry, question: x.text, siteRank: "none", named: null, cited: null, otherVendors: [], citedSources: [], notes: "web", recordedByEmail: "seed" }));
  for (const id of ["convenience-01", "convenience-02", "grocery-01"]) {
    const x = core.SEED_QUESTIONS.find((y) => y.id === id);
    rows.push({ runDate: "2026-12-12", surface: "google-ai-overview", questionId: id, industry: x.industry, question: x.text, siteRank: null, named: false, cited: false, otherVendors: [], citedSources: [], notes: OLD_NOTE, recordedByEmail: "seed" });
  }
  db.state.visibilityChecks = Object.fromEntries(rows.map((r) => [core.checkId(r.runDate, r.surface, r.questionId), r]));
  db.state.consoleConfig = { visibilitySeed: { baselineDate: "2026-12-12", questions: 16 }, [TOPICS_MARKER]: { skippedInTest: true }, [ONQ_MARKER]: { skippedInTest: true }, [FUSION_MARKER]: { skippedInTest: true }, [FOCUS_MARKER]: { skippedInTest: true }, [OMNI_MARKER]: { skippedInTest: true }, [ROUTES_MARKER]: { skippedInTest: true }, [COVERAGE_MARKER]: { skippedInTest: true }, [QUEUE_MARKER]: { skippedInTest: true }, [RIVALS_MARKER]: { skippedInTest: true } };
  return db;
}

await test("the live database (first seed already run): the next call adds Retail Media, swaps two questions and corrects the AI rows, with no duplicates", async () => {
  stubDb = firstSeedOnly();
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual(r.steps, ["visibilitySeedRetailMedia", "visibilitySeedQuestionSwap", "visibilitySeedAiBaseline", "visibilitySeedBroadsignQuestion", "visibilitySeedEvaluationQuestions"]);
  assert.deepStrictEqual([r.questions, r.deactivated, r.corrected, r.removed], [20, 2, 1, 2]);
  assert.strictEqual(r.checks, 11 + 2, "8 Retail Media searches, 3 Retail Media AI rows, convenience-04 and grocery-03");
  const qs = stubDb.state.visibilityQuestions;
  assert.strictEqual(Object.keys(qs).length, 36);
  assert.strictEqual(Object.values(qs).filter((q) => q.active !== false).length, 34);
  assert.deepStrictEqual([qs["convenience-07"].active, qs["grocery-05"].active], [false, false]);
  assert.strictEqual(qs["convenience-07"].text, "Can we run our own in-store media network in our own AWS account?", "deactivated, never deleted");
  const cs = stubDb.state.visibilityChecks;
  const ai = Object.values(cs).filter((c) => c.surface === "google-ai-overview");
  assert.deepStrictEqual(ai.map((c) => c.questionId).sort(), ["convenience-01", "convenience-04", "grocery-03", "retail-media-02", "retail-media-03", "retail-media-04"]);
  assert.deepStrictEqual(cs["2026-12-12_google-ai-overview_convenience-01"].otherVendors, ["Eagle Eye", "PDI", "FTx POS", "NCC", "Yodeck", "OptiSigns", "L Squared", "Skoop"]);
  assert.ok(!/not recorded/.test(cs["2026-12-12_google-ai-overview_convenience-01"].notes));
  assert.strictEqual(Object.keys(cs).length, 16 + 3 - 2 + 2 + 11);
  // Calling any tool again changes nothing.
  const before = snapshot(stubDb);
  for (const name of ["list_visibility_questions", "get_visibility_summary"]) await tools[name].run({}, editor);
  assert.strictEqual(snapshot(stubDb), before);
  const s = await summaryOfGroups(RCG);
  assert.deepStrictEqual(s.map((i) => [i.industry, i.named.n, i.named.of]), [["retail-media", 1, 3], ["convenience", 0, 2], ["grocery", 0, 1]]);
});

await test("the swap and the correction leave a person's edits, deactivations and later runs as they are", async () => {
  stubDb = firstSeedOnly();
  const qs = stubDb.state.visibilityQuestions, cs = stubDb.state.visibilityChecks;
  qs["convenience-07"] = { ...qs["convenience-07"], text: "Edited by a person", updatedByEmail: "sam@ph.example" };
  qs["grocery-05"] = { ...qs["grocery-05"], active: false, updatedByEmail: "sam@ph.example" };
  // A person already re-recorded convenience-02's 12 Dec AI row, and a later run exists for grocery-01.
  cs["2026-12-12_google-ai-overview_convenience-02"] = { ...cs["2026-12-12_google-ai-overview_convenience-02"], named: true, notes: "re-checked", recordedByEmail: "sam@ph.example" };
  cs["2026-12-19_google-ai-overview_grocery-01"] = { runDate: "2026-12-19", surface: "google-ai-overview", questionId: "grocery-01", industry: "grocery", question: "q", siteRank: null, named: false, cited: false, otherVendors: [], citedSources: [], notes: "", recordedByEmail: "sam@ph.example" };
  const r = await ensureVisibilitySeed(stubDb);
  assert.strictEqual(r.deactivated, 0);
  assert.deepStrictEqual([qs["convenience-07"].text, qs["convenience-07"].active], ["Edited by a person", true]);
  assert.strictEqual(qs["grocery-05"].active, false);
  assert.ok(qs["convenience-09"] && qs["grocery-09"], "the replacements are added either way");
  assert.strictEqual(cs["2026-12-12_google-ai-overview_convenience-02"].notes, "re-checked", "a person's row is not removed");
  assert.ok(!cs["2026-12-12_google-ai-overview_grocery-01"], "the seed's own row is removed");
  assert.ok(cs["2026-12-19_google-ai-overview_grocery-01"], "a later run is left as it is");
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
  assert.deepStrictEqual(g.namedInstead.slice(0, 1).map((v) => [v.vendor, v.count]), [["VendorA", 2]], "vendors are counted case-insensitively, most named first");
  assert.deepStrictEqual(g.namedInstead.find((v) => v.vendor === "VendorB").count, 1);
  assert.deepStrictEqual(g.namedInstead.find((v) => v.vendor === "Swiftly").lastSeen, "2026-12-12", "the baseline's vendors are counted too");
  assert.strictEqual(g.absentQuestions.length, 6, "the question at #7 is no longer a gap; the deactivated one and the unchecked replacement are not gaps");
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
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, siteRank: 21 }] }, /siteRank is 1 to 20/);
  await bad({ runDate: "2026-12-19", rows: [{ ...ok, citedSources: ["not a domain"] }] }, /is not a domain/);
  await bad({ runDate: "2026-13-01", rows: [ok] }, /runDate must be a date/);
  await bad({ runDate: "2026-12-19", rows: [ok, ok] }, /listed twice/);
  // Read tools refuse an unknown industry too.
  for (const name of ["list_visibility_questions", "get_visibility_summary"]) {
    const r = await tools[name].run({ industry: "groceries" }, editor);
    assert.ok(r.isError && /not one of/.test(r.content[0].text), name);
  }
  // An open surface list: a new surface slug is accepted.
  const r = body(await tools.record_visibility_check.run({ runDate: "2026-12-19", rows: [{ ...ok, surface: "perplexity", route: "api", model: "sonar", siteRank: null, named: true, cited: true }] }, editor));
  assert.strictEqual(r.created, 1);
});

await test("buildVisibility: the four focus groups by default (CmyZ9LwO1iig8O16FmhS), one group when asked for by name or slug", () => {
  const db = fakeDb();
  stubDb = db;
  return ensureVisibilitySeed(db).then(() => {
    const { questions, checks } = fromStore(db);
    assert.deepStrictEqual(core.buildVisibility(questions, checks, "").industries.map((i) => i.slug), ["retail-media", "omnichannel-personalisation", "retail-digital-signage", "virtual-queue-appointments"], "the focus groups, in tab order, even with nothing in them yet");
    assert.deepStrictEqual(core.buildVisibility(questions, checks, "Retail media").industries.map((i) => i.slug), ["retail-media"]);
    assert.deepStrictEqual(core.buildVisibility(questions, checks, "Grocery").industries.map((i) => i.slug), ["grocery"]);
    const tel = core.buildVisibility(questions, checks, "Telco");
    assert.deepStrictEqual(tel.industries.map((i) => [i.slug, i.questions, i.runs.length]), [["telco", 0, 0]], "a filtered industry with nothing in it still shows, empty");
    assert.strictEqual(core.buildVisibility([], [], "").empty, true);
  });
});

// The live database on 13 Dec 2026: every earlier seed step has run and a 13 Dec run is
// recorded (ticket 3HzORHZRWJdeNCzfWzxm).
const run13 = () => ({
  runDate: "2026-12-13",
  rows: [
    { questionId: "retail-media-02", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["Broadsign", "Adhese", "Criteo"] },
    { questionId: "retail-media-04", surface: "google-ai-overview", named: true, cited: true, otherVendors: ["42 Digital Signage", "BrightSign"] },
    { questionId: "retail-media-10", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["Adtelligent", "Criteo"] },
    { questionId: "retail-media-02", surface: "web-search", siteRank: "none", otherVendors: ["Mood Media", "Vistar"] },
    { questionId: "retail-media-03", surface: "web-search", siteRank: "none", otherVendors: ["Pickcel", "Vistar", "Broadsign"] },
    { questionId: "retail-media-04", surface: "web-search", siteRank: "none", otherVendors: ["Adtelligent"] },
    { questionId: "retail-media-05", surface: "web-search", siteRank: "none", otherVendors: ["broadsign", "Mirakl"] },
    { questionId: "retail-media-08", surface: "web-search", siteRank: "none", otherVendors: ["Vistar", "BROADSIGN "] },
    { questionId: "retail-media-09", surface: "web-search", siteRank: "none", otherVendors: ["Broadsign Reach"] },
    { questionId: "retail-media-10", surface: "web-search", siteRank: "none", otherVendors: ["Voyado"] },
  ],
});

await test("the live database (every earlier seed run, questions 01-10 edited): the next call adds retail-media-11 only, active, and leaves 01 to 10 as they are", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  delete stubDb.state.visibilityQuestions["retail-media-11"];
  delete stubDb.state.consoleConfig.visibilitySeedBroadsignQuestion;
  stubDb.state.visibilityQuestions["retail-media-03"] = { ...stubDb.state.visibilityQuestions["retail-media-03"], text: "Edited by a person", updatedByEmail: "sam@ph.example" };
  stubDb.state.visibilityQuestions["retail-media-06"].active = false;
  const before = JSON.stringify(Object.entries(stubDb.state.visibilityQuestions));
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [["visibilitySeedBroadsignQuestion"], 1, 0]);
  const qs = stubDb.state.visibilityQuestions;
  assert.strictEqual(JSON.stringify(Object.entries(qs).filter(([id]) => id !== "retail-media-11")), before, "questions 01 to 10 are untouched");
  assert.deepStrictEqual([qs["retail-media-11"].industry, qs["retail-media-11"].text, qs["retail-media-11"].active, qs["retail-media-11"].order], ["retail-media", "What are the best Broadsign alternatives for in-store retail media?", true, 11]);
  // Create-only: a person's edit to retail-media-11 survives the step running again.
  qs["retail-media-11"].text = "Edited 11";
  delete stubDb.state.consoleConfig.visibilitySeedBroadsignQuestion;
  assert.strictEqual((await ensureVisibilitySeed(stubDb)).questions, 0);
  assert.strictEqual(qs["retail-media-11"].text, "Edited 11");
  const list = body(await tools.list_visibility_questions.run({ industry: "retail-media" }, editor));
  assert.ok(list.questions.some((q) => q.id === "retail-media-11" && q.active), "list_visibility_questions shows retail-media-11, active");
});

const EVAL_TEXTS = [
  "Self-hosted vs SaaS retail media platform: which should a retailer choose?",
  "Retail media platform that runs in the retailer's own AWS VPC",
  "What are the best self-hosted alternatives to SaaS retail media platforms for in-store screens?",
  "Retail media platform with no percentage-of-media take rate",
  "How can a retailer keep first-party data and AI models in-house when running retail media?",
  "Retail media platform with a built-in SSP for in-store screens",
  "Can a retailer run personalisation in its own cloud and add a SaaS retail media layer for ad sales?",
];

await test("evaluation questions (CKCDBkJY9oNbjTh4ak6T): the live database with every earlier step run gets retail-media-12 to 18 only, worded exactly, active, and 01 to 11 and their history are untouched", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  const rec = await tools.record_visibility_check.run(run13(), editor);
  assert.ok(!rec.isError, rec.content && rec.content[0].text);
  const [rmBefore] = await summaryOf("retail-media");
  for (const q of core.EVALUATION_QUESTIONS) delete stubDb.state.visibilityQuestions[q.id];
  delete stubDb.state.consoleConfig.visibilitySeedEvaluationQuestions;
  stubDb.state.visibilityQuestions["retail-media-03"].text = "Edited by a person";
  stubDb.state.visibilityQuestions["retail-media-06"].active = false;
  const beforeQs = JSON.stringify(Object.entries(stubDb.state.visibilityQuestions));
  const beforeChecks = JSON.stringify(stubDb.state.visibilityChecks);
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [["visibilitySeedEvaluationQuestions"], 7, 0]);
  const qs = stubDb.state.visibilityQuestions;
  assert.strictEqual(JSON.stringify(Object.entries(qs).filter(([id]) => !core.EVALUATION_QUESTIONS.some((q) => q.id === id))), beforeQs, "questions 01 to 11 are untouched");
  assert.strictEqual(JSON.stringify(stubDb.state.visibilityChecks), beforeChecks, "no check is added or changed");
  const list = body(await tools.list_visibility_questions.run({ industry: "retail-media" }, editor));
  const active = list.questions.filter((q) => q.active);
  assert.strictEqual(active.length, 17, "18 Retail Media questions, one of them deactivated by a person in this test");
  assert.deepStrictEqual(list.questions.slice(-7).map((q) => [q.id, q.text, q.active]), EVAL_TEXTS.map((t, i) => [`retail-media-${i + 12}`, t, true]));
  const [rm] = await summaryOf("retail-media");
  assert.deepStrictEqual([rm.ranked, rm.named, rm.cited, rm.trend, rm.headToHead], [rmBefore.ranked, rmBefore.named, rmBefore.cited, rmBefore.trend, rmBefore.headToHead], "shares, trend and PH vs Broadsign are unchanged");
  for (const t of EVAL_TEXTS) assert.ok(rm.uncheckedQuestions.some((q) => q.text === t), `not yet checked: ${t}`);
  // Create-only: a person's edit survives the step running again.
  qs["retail-media-15"].text = "Edited 15";
  delete stubDb.state.consoleConfig.visibilitySeedEvaluationQuestions;
  assert.strictEqual((await ensureVisibilitySeed(stubDb)).questions, 0);
  assert.strictEqual(qs["retail-media-15"].text, "Edited 15");
});

await test("evaluation questions: record_visibility_check takes a retail-media-14 row with [ops-burden] in its notes, and the summary shows it", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  const rec = await tools.record_visibility_check.run({ runDate: "2026-12-14", rows: [
    { questionId: "retail-media-14", surface: "google-ai-overview", named: true, cited: false, otherVendors: [], notes: "[ops-burden] [vendor-size] Recommended the self-hosted model." },
  ] }, editor);
  assert.ok(!rec.isError, rec.content && rec.content[0].text);
  const [rm] = await summaryOf("retail-media");
  assert.ok(!rm.uncheckedQuestions.some((q) => q.id === "retail-media-14"), "no longer unchecked");
  const row = stubDb.state.visibilityChecks["2026-12-14_google-ai-overview_retail-media-14"];
  assert.match(row.notes, /\[ops-burden\]/);
  assert.strictEqual(rm.latestRun, "2026-12-14");
  assert.deepStrictEqual([rm.named.n, rm.named.of], [1, 1]);
});

await test("evaluation questions: the three objection tags are fixed, described to agents, documented, and nothing names a vendor", () => {
  assert.deepStrictEqual(core.OBJECTION_TAGS.map((o) => o.tag), ["[ops-burden]", "[supplier-workflows]", "[vendor-size]"]);
  const desc = tools.record_visibility_check.description + JSON.stringify(tools.record_visibility_check.inputSchema);
  for (const o of core.OBJECTION_TAGS) assert.ok(desc.includes(o.tag), `record_visibility_check names ${o.tag}`);
  const mcpMd = fs.readFileSync(path.join(here, "..", "MCP.md"), "utf8");
  const section = mcpMd.slice(mcpMd.indexOf("## Search & AI visibility over MCP"), mcpMd.indexOf("\n## ", mcpMd.indexOf("## Search & AI visibility over MCP") + 5));
  for (const o of core.OBJECTION_TAGS) assert.ok(section.includes(`\`${o.tag}\``), `MCP.md documents ${o.tag}`);
  // Vendors already on record in the seed, plus the tracked rival: none appears in the new copy.
  const vendors = [...new Set(core.BASELINE_AI_ROWS.concat(core.RETAIL_MEDIA_AI_ROWS).flatMap((a) => a.otherVendors).concat(core.RIVAL))].map((v) => v.toLowerCase());
  const copy = core.EVALUATION_QUESTIONS.map((q) => q.text).concat(core.OBJECTION_TAGS.flatMap((o) => [o.tag, o.meaning])).join(" ").toLowerCase();
  for (const v of vendors) assert.ok(!copy.includes(v), `no vendor named: ${v}`);
});

await test("PH vs Broadsign: with the 13 Dec run, Google AI Overview reads PH 1 of 3 and Broadsign 1 of 3; web search counts Broadsign and says PH was not checked; get_visibility_summary carries both counts per surface and per run", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  const rec = await tools.record_visibility_check.run(run13(), editor);
  assert.ok(!rec.isError, rec.content && rec.content[0].text);
  const [rm] = await summaryOf("retail-media");
  const h = rm.headToHead;
  assert.strictEqual(h.latestRun, "2026-12-13");
  assert.deepStrictEqual(h.surfaces.map((c) => ({ ...c, competitors: fixedOnly(c.competitors) })), [
    { surface: "google-ai-overview", answers: 3, brandNamed: 1, brandChecked: 3, brandCited: 1, brandCitedChecked: 3, broadsignNamed: 1, onqNamed: 0, criteoNamed: 2, competitors: { broadsign: 1, onq: 0, fusion: 0, engagis: 0 }, alsoNamed: { criteo: 2 } },
    { surface: "web-search", answers: 7, brandNamed: null, brandChecked: 0, brandCited: null, brandCitedChecked: 0, broadsignNamed: 3, onqNamed: 0, criteoNamed: 0, competitors: { broadsign: 3, onq: 0, fusion: 0, engagis: 0 }, alsoNamed: { criteo: 0 } },
  ], "AI answers first; Broadsign any case and trimmed, not \"Broadsign Reach\"");
  assert.strictEqual(core.headToHeadText(h.surfaces[0]), "PH named in 1 of 3 answers · Broadsign named in 1 of 3 · onQ Digital named in 0 of 3 · Fusion Signage named in 0 of 3 · Engagis named in 0 of 3");
  assert.strictEqual(core.alsoNamedText(h.surfaces[0]), "Also named: Criteo 2 of 3");
  assert.strictEqual(core.headToHeadText(h.surfaces[1]), "PH not checked · Broadsign named in 3 of 7 · onQ Digital named in 0 of 7 · Fusion Signage named in 0 of 7 · Engagis named in 0 of 7");
  assert.deepStrictEqual(h.history.map((x) => x.runDate), ["2026-12-12", "2026-12-13"], "every run, oldest first");
  assert.deepStrictEqual(h.history[0].surfaces.map((c) => [c.surface, c.brandNamed, c.brandChecked, c.broadsignNamed, c.answers]),
    [["google-ai-overview", 1, 3, 1, 3], ["web-search", null, 0, 0, 8]], "the 12 Dec baseline");
  const [gro] = await summaryOf("grocery");
  assert.deepStrictEqual(gro.headToHead.surfaces.map((c) => [c.surface, c.broadsignNamed, c.competitors, c.alsoNamed]), [["google-ai-overview", 0, {}, {}], ["web-search", 0, {}, {}]], "a group with no competitors set (asked for by slug) keeps only broadsignNamed, onqNamed and criteoNamed");
  assert.strictEqual(core.headToHeadText({ surface: "x", answers: 4, brandNamed: 1, brandChecked: 2, broadsignNamed: 0 }, true), "PH named in 1 of 2 checked · Broadsign named in 0 of 4 · onQ Digital named in 0 of 4 · Fusion Signage named in 0 of 4 · Engagis named in 0 of 4", "only checked answers count for PH");
  assert.strictEqual(core.alsoNamedText({ surface: "x", answers: 4, brandNamed: 1, brandChecked: 2, broadsignNamed: 0 }), "Also named: Criteo 0 of 4", "counts from before Criteo was tracked read 0");
  assert.strictEqual(core.alsoNamedCount({ answers: 4, competitors: { broadsign: 1, criteo: 2 } }, "criteo"), 2, "counts made while Criteo sat under competitors still read");
  assert.deepStrictEqual(core.headToHead([]), { latestRun: null, surfaces: [], history: [] });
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

// ── Topic sets, Criteo head-to-head and the 15 Dec 2026 questions (ticket 5IDmxJcEnQfQpBQBCDhF) ──
const TOPIC_TEXTS = {
  "omnichannel-personalisation": ["Omnichannel personalization platform for retail", "In-store personalization software", "Personalisation platform for physical retail", "Software to connect online and in-store customer experience"],
  "connected-experiences": ["Connected retail experience platform", "QR code in-store experience platform", "Connected store experience software", "Let shoppers control in-store screens from their phone"],
  "retail-digital-signage": ["Retail digital signage software", "AI digital signage for retail", "Digital signage software for supermarkets", "Digital signage for convenience stores", "Personalized digital signage in store"],
};
const RM_DEC15_TEXTS = ["Criteo alternatives for retail media", "Criteo retail media alternative for in-store screens", "Retail media platform for physical stores", "In-store screen advertising platform for retailers"];

await test("topic sets: four tracked groups beside the nine industries, by slug and name, listed after them", () => {
  assert.deepStrictEqual(core.VIS_TOPIC_NAMES, { "omnichannel-personalisation": "Omni-channel personalisation", "connected-experiences": "Connected experiences", "retail-digital-signage": "Digital signage for retail", "virtual-queue-appointments": "Virtual queue & appointments" });
  assert.strictEqual(core.industrySlugOf("Virtual queue & appointments"), "virtual-queue-appointments");
  assert.deepStrictEqual(core.VIS_INDUSTRY_NAMES, INDUSTRY_NAMES, "the industry slugs are unchanged");
  assert.deepStrictEqual(core.VIS_GROUPS, core.VIS_INDUSTRIES.concat(Object.keys(TOPIC_TEXTS), "virtual-queue-appointments"));
  assert.strictEqual(core.industrySlugOf("connected-experiences"), "connected-experiences");
  assert.strictEqual(core.industrySlugOf("Digital signage for retail"), "retail-digital-signage");
  assert.strictEqual(core.industryLabel("omnichannel-personalisation"), "Omni-channel personalisation");
  assert.deepStrictEqual(core.questionFromInput({ industry: "retail-digital-signage", text: "Digital signage for pharmacies" }).errors, []);
  assert.match(core.questionFromInput({ industry: "signage", text: "x" }).errors[0], /industry must be one of .*retail-digital-signage/);
  for (const name of ["list_visibility_questions", "get_visibility_summary"]) {
    assert.deepStrictEqual(tools[name].inputSchema.properties.industry.enum, core.VIS_GROUPS, `${name} takes the topic slugs`);
    for (const slug of core.VIS_TOPICS) assert.ok(tools[name].description.includes(slug), `${name} names ${slug}`);
  }
  assert.deepStrictEqual(tools.record_visibility_check.inputSchema.properties.rows.items.properties.industry.enum, core.VIS_GROUPS);
  for (const slug of core.VIS_TOPICS) assert.ok(tools.record_visibility_check.description.includes(slug), `record_visibility_check names ${slug}`);
});

await test("a fresh database: 51 active questions, 22 Retail Media, 4 omni-channel personalisation, 4 connected experiences, 5 digital signage for retail, worded exactly", async () => {
  stubDb = fakeDb({ fresh: true });
  const all = body(await tools.list_visibility_questions.run({}, editor));
  assert.strictEqual(all.count, 51);
  assert.deepStrictEqual([...new Set(all.questions.map((q) => q.industry))], ["retail-media", "omnichannel-personalisation", "retail-digital-signage", "connected-experiences", "convenience", "grocery"], "the focus groups first (CmyZ9LwO1iig8O16FmhS), then the other topic sets, then the industries");
  for (const [slug, texts] of Object.entries(TOPIC_TEXTS)) {
    const list = body(await tools.list_visibility_questions.run({ industry: slug }, editor));
    assert.deepStrictEqual(list.questions.map((q) => [q.id, q.text, q.active, q.industryName]), texts.map((t, i) => [`${slug}-0${i + 1}`, t, true, core.VIS_TOPIC_NAMES[slug]]), slug);
  }
  const rm = body(await tools.list_visibility_questions.run({ industry: "retail-media" }, editor));
  assert.strictEqual(rm.count, 22);
  assert.deepStrictEqual(rm.questions.slice(-4).map((q) => [q.id, q.text]), RM_DEC15_TEXTS.map((t, i) => [`retail-media-${19 + i}`, t]));
  // No question text names a vendor other than Broadsign and Criteo.
  const others = [...new Set(core.DEC15_BASELINE.flatMap((b) => b.otherVendors))].filter((v) => !["Broadsign", "Criteo"].includes(v)).map((v) => v.toLowerCase());
  const text = core.DEC15_QUESTIONS.map((q) => q.text).join(" | ").toLowerCase();
  for (const v of others) assert.ok(!text.includes(v), `no other vendor named: ${v}`);
  // A second call changes nothing.
  const before = snapshot(stubDb);
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  await tools.get_visibility_summary.run({}, editor);
  assert.strictEqual(snapshot(stubDb), before);
});

await test("the 15 Dec 2026 baseline: each topic set has ranked, named and cited for that run and namedInstead filled; with no industry, the summary is the four focus groups", async () => {
  stubDb = fakeDb({ fresh: true });
  assert.deepStrictEqual((await summaryOf()).map((i) => i.industry), ["retail-media", "omnichannel-personalisation", "retail-digital-signage", "virtual-queue-appointments"]);
  const s = await summaryOfGroups(["retail-media", "convenience", "grocery", "omnichannel-personalisation", "connected-experiences", "retail-digital-signage"]);
  const by = Object.fromEntries(s.map((i) => [i.industry, i]));
  const shape = (g) => [g.name, g.questions, g.latestRun, g.ranked.n, g.ranked.of, g.ranked.share, g.ranked.date, g.named.n, g.named.of, g.named.share, g.cited.n, g.cited.of, g.cited.share];
  assert.deepStrictEqual(shape(by["omnichannel-personalisation"]), ["Omni-channel personalisation", 4, "2026-12-15", 0, 4, 0, "2026-12-15", 0, 4, 0, 0, 4, 0]);
  assert.deepStrictEqual(shape(by["connected-experiences"]), ["Connected experiences", 4, "2026-12-15", 0, 3, 0, "2026-12-15", 0, 3, 0, 0, 3, 0]);
  assert.deepStrictEqual(shape(by["retail-digital-signage"]), ["Digital signage for retail", 5, "2026-12-15", 0, 5, 0, "2026-12-15", 0, 5, 0, 0, 5, 0]);
  assert.deepStrictEqual(by["connected-experiences"].uncheckedQuestions, [{ id: "connected-experiences-04", text: "Let shoppers control in-store screens from their phone", location: null }], "not checked on 15 Dec: left unchecked");
  assert.deepStrictEqual(by["connected-experiences"].absentQuestions.map((q) => q.id), ["connected-experiences-01", "connected-experiences-02", "connected-experiences-03"]);
  assert.deepStrictEqual(by["connected-experiences"].namedInstead.map((v) => v.vendor).sort(), ["Bitly", "Cognizant", "LivePerson", "Medallia", "Mercaux", "NTT DATA", "QR Code Chimp", "Qualtrics", "SAP Emarsys", "Salesforce"]);
  assert.deepStrictEqual(by["omnichannel-personalisation"].namedInstead[0], { vendor: "Shopify Plus", count: 2, lastSeen: "2026-12-15" }, "named in two answers");
  assert.deepStrictEqual(by["retail-digital-signage"].namedInstead.slice(0, 3).map((v) => [v.vendor, v.count]), [["OptiSigns", 3], ["ScreenCloud", 3], ["Yodeck", 2]], "most named first");
  assert.deepStrictEqual(by["retail-digital-signage"].trend, [{ week: "2026-12-14", ranked: 0, named: 0, cited: 0 }]);
  assert.strictEqual(by["retail-digital-signage"].headToHead.latestRun, "2026-12-15", "every group has the head-to-head counts");
  // One google-ai-overview row and one web-search row per checked question.
  const cs = Object.values(stubDb.state.visibilityChecks).filter((c) => c.runDate === "2026-12-15");
  assert.strictEqual(cs.length, 32);
  for (const b of core.DEC15_BASELINE) {
    const ai = stubDb.state.visibilityChecks[`2026-12-15_google-ai-overview_${b.questionId}`], web = stubDb.state.visibilityChecks[`2026-12-15_web-search_${b.questionId}`];
    assert.deepStrictEqual([ai.named, ai.cited, ai.siteRank, ai.otherVendors], [false, false, null, b.otherVendors], b.questionId);
    assert.deepStrictEqual([web.named, web.cited, web.siteRank, web.otherVendors], [null, null, "none", []], b.questionId);
    assert.match(web.notes, /Google, signed out, no location/);
  }
  assert.ok(!cs.some((c) => c.questionId === "connected-experiences-04"));
  assert.match(stubDb.state.visibilityChecks["2026-12-15_web-search_retail-media-19"].notes, /capterra\.co\.uk, trustradius\.com, letsmetrix\.com/);
  assert.match(stubDb.state.visibilityChecks["2026-12-15_web-search_retail-media-20"].notes, /criteo\.com held positions 2, 3, 5, 8 and 9/);
  assert.match(stubDb.state.visibilityChecks["2026-12-15_web-search_retail-media-22"].notes, /criteo\.com was at position 8/);
  assert.deepStrictEqual(stubDb.state.visibilityChecks["2026-12-15_google-ai-overview_retail-digital-signage-05"].otherVendors, []);
  // The summary for one topic set alone.
  const [only] = await summaryOf("connected-experiences");
  assert.deepStrictEqual(shape(only), shape(by["connected-experiences"]));
});

await test("Retail Media: Broadsign (the competitor) and Criteo (also named, never under competitors) per surface for the runs on 12, 13 and 15 Dec; on 15 Dec Google AI Overview names Criteo in more answers than Broadsign; broadsignNamed is unchanged", async () => {
  // Before the 15 Dec step: the counts as they were.
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  await tools.record_visibility_check.run(run13(), editor);
  const [old] = await summaryOf("retail-media");
  // The same database once the 15 Dec step has run.
  delete stubDb.state.consoleConfig[TOPICS_MARKER];
  const [rm] = await summaryOf("retail-media");
  const h = rm.headToHead;
  assert.deepStrictEqual(h.history.map((x) => x.runDate), ["2026-12-12", "2026-12-13", "2026-12-15"]);
  const cell = (date, surface) => { const c = h.history.find((x) => x.runDate === date).surfaces.find((x) => x.surface === surface); return [c.answers, c.broadsignNamed, c.criteoNamed, fixedOnly(c.competitors), c.alsoNamed]; };
  assert.deepStrictEqual(cell("2026-12-12", "google-ai-overview"), [3, 1, 1, { broadsign: 1, onq: 0, fusion: 0, engagis: 0 }, { criteo: 1 }]);
  assert.deepStrictEqual(cell("2026-12-12", "web-search"), [8, 0, 0, { broadsign: 0, onq: 0, fusion: 0, engagis: 0 }, { criteo: 0 }]);
  assert.deepStrictEqual(cell("2026-12-13", "google-ai-overview"), [3, 1, 2, { broadsign: 1, onq: 0, fusion: 0, engagis: 0 }, { criteo: 2 }]);
  assert.deepStrictEqual(cell("2026-12-13", "web-search"), [7, 3, 0, { broadsign: 3, onq: 0, fusion: 0, engagis: 0 }, { criteo: 0 }]);
  assert.deepStrictEqual(cell("2026-12-15", "google-ai-overview"), [4, 1, 3, { broadsign: 1, onq: 0, fusion: 0, engagis: 0 }, { criteo: 3 }]);
  assert.deepStrictEqual(cell("2026-12-15", "web-search"), [4, 0, 0, { broadsign: 0, onq: 0, fusion: 0, engagis: 0 }, { criteo: 0 }]);
  assert.strictEqual(h.latestRun, "2026-12-15");
  assert.strictEqual(core.headToHeadText(h.surfaces[0]), "PH named in 0 of 4 answers · Broadsign named in 1 of 4 · onQ Digital named in 0 of 4 · Fusion Signage named in 0 of 4 · Engagis named in 0 of 4");
  assert.strictEqual(core.alsoNamedText(h.surfaces[0]), "Also named: Criteo 3 of 4", "the 15 Dec Google AI Overview Criteo count is unchanged");
  // The runs that were there before read exactly as they did: broadsignNamed and everything else.
  assert.deepStrictEqual(fixedHistory(h.history.slice(0, 2)), fixedHistory(old.headToHead.history));
  // Each group's counts per run follow its own lists (CmyZ9LwO1iig8O16FmhS): grocery has none, so
  // only the kept flat fields carry grocery-03's Criteo.
  const [gro] = await summaryOf("grocery");
  assert.deepStrictEqual(gro.headToHead.history.map((x) => [x.runDate, x.surfaces.map((c) => [c.surface, c.competitors, c.alsoNamed, c.criteoNamed])]), [["2026-12-12", [["google-ai-overview", {}, {}, 1], ["web-search", {}, {}, 0]]]], "grocery-03's answer named Criteo");
  // Ticket 38mva3bjPKMWj7lIuTKV: in every group, on the latest run and every run in history, no
  // surface lists Criteo under competitors, and criteoNamed only repeats alsoNamed.criteo.
  for (const g of await summaryOf()) for (const c of g.headToHead.surfaces.concat(g.headToHead.history.flatMap((x) => x.surfaces))) {
    assert.deepStrictEqual(Object.keys(c.competitors), g.competitors.map((k) => k.key), `${g.industry} ${c.surface}`);
    assert.ok(!("criteo" in c.competitors), `${g.industry} ${c.surface}`);
    assert.deepStrictEqual(Object.keys(c.alsoNamed), g.industry === "retail-media" ? ["criteo"] : [], `${g.industry} ${c.surface}`);
    if (g.industry === "retail-media") assert.strictEqual(c.criteoNamed, c.alsoNamed.criteo);
    if ("broadsign" in c.competitors) { assert.strictEqual(c.broadsignNamed, c.competitors.broadsign); assert.strictEqual(c.onqNamed, c.competitors.onq); }
    assert.ok(!("fusionNamed" in c) && !("engagisNamed" in c), "only broadsignNamed, onqNamed and criteoNamed are kept flat");
  }
});

await test("two lists: COMPETITORS is Broadsign, onQ Digital, Fusion Signage and Engagis; ALSO_NAMED is Criteo, with CitrusAd and PromoteIQ counted as Criteo (any case, the whole entry)", () => {
  assert.deepStrictEqual(core.COMPETITORS.map((k) => [k.key, k.name]), [["broadsign", "Broadsign"], ["onq", "onQ Digital"], ["fusion", "Fusion Signage"], ["engagis", "Engagis"]]);
  assert.deepStrictEqual(core.ALSO_NAMED.map((k) => [k.key, k.name, k.aliases]), [["criteo", "Criteo", ["Criteo", "CitrusAd", "PromoteIQ"]]]);
  const row = (surface, otherVendors) => ({ runDate: "2026-12-20", surface, questionId: "q", named: false, otherVendors });
  const [c] = core.headToHeadCounts([row("chatgpt", ["criteo"]), row("chatgpt", ["CITRUSAD ", "Broadsign"]), row("chatgpt", ["PromoteIQ", "Criteo"]), row("chatgpt", ["Epsilon/CitrusAd", "Criteo Retail Media", "Broadsign Reach"]), row("chatgpt", [])]);
  assert.deepStrictEqual([c.answers, c.broadsignNamed, c.criteoNamed, c.competitors, c.alsoNamed], [5, 1, 3, { broadsign: 1, onq: 0, fusion: 0, engagis: 0 }, { criteo: 3 }], "an answer naming both Criteo and PromoteIQ counts once");
  assert.strictEqual(core.RIVAL, "Broadsign");
  assert.strictEqual(core.competitorNames(), "Broadsign, onQ Digital, Fusion Signage and Engagis");
  assert.strictEqual(core.competitorAliasText(), "onQ, onQ Digital Group and onQ CMS count as onQ Digital. Engagis Impress Plus and Impress Plus count as Engagis.");
  assert.strictEqual(core.alsoNamedAliasText(), "CitrusAd and PromoteIQ count as Criteo.");
  assert.strictEqual(core.alsoNamedTip(core.ALSO_NAMED[0]), "Tracked to see whether Personalisation Hub appears next to Criteo; not a competitor");
  // The tool's description and the docs never call Criteo a competitor.
  const desc = tools.get_visibility_summary.description;
  assert.match(desc, /retail-media: Broadsign, onQ Digital, Fusion Signage, Engagis; omnichannel-personalisation: Dynamic Yield, Emarsys, MoEngage, Salesforce; retail-digital-signage: Broadsign, onQ Digital, Fusion Signage, Engagis/);
  assert.match(desc, /competitors: \{key: count\}/);
  assert.match(desc, /broadsignNamed, onqNamed and criteoNamed \(deprecated/);
  assert.match(desc, /fusion = Fusion Signage; engagis = Engagis, Engagis Impress Plus, Impress Plus/);
  assert.match(desc, /a bare "Fusion" or another company with Fusion in its name does not count as Fusion Signage/);
  assert.match(desc, /"OnQ Solutions" and "OnQ Marketing" are other companies/);
  assert.match(desc, /alsoNamed: \{key: count\}/);
  assert.match(desc, /criteo on retail-media/);
  assert.match(desc, /NOT competitors/);
});

await test("record_visibility_check takes a row for a topic question; an unknown slug is refused with a clear error and nothing is written", async () => {
  stubDb = fakeDb({ fresh: true });
  await ensureVisibilitySeed(stubDb);
  const count = () => Object.keys(stubDb.state.visibilityChecks).length;
  const before = count();
  const bad = await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [
    { questionId: "connected-experiences-04", surface: "google-ai-overview", industry: "connected-experiences", named: true, cited: false },
    { questionId: "connected-experiences-01", surface: "google-ai-overview", industry: "connected-retail", named: false, cited: false },
  ] }, editor);
  assert.ok(bad.isError);
  assert.match(bad.content[0].text, /^Nothing was written\. rows\[1\]: industry "connected-retail" is not one of .*connected-experiences, retail-digital-signage, virtual-queue-appointments\./);
  assert.strictEqual(count(), before, "nothing written, not even the valid row");
  const wrong = await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [{ questionId: "connected-experiences-04", surface: "google-ai-overview", industry: "retail-digital-signage", named: true }] }, editor);
  assert.ok(wrong.isError && /does not match the question's industry "connected-experiences"/.test(wrong.content[0].text));
  for (const name of ["list_visibility_questions", "get_visibility_summary"]) {
    const r = await tools[name].run({ industry: "connected-retail" }, editor);
    assert.ok(r.isError && /industry "connected-retail" is not one of .*omnichannel-personalisation/.test(r.content[0].text), name);
  }
  assert.strictEqual(count(), before);
  const ok = body(await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [
    { questionId: "connected-experiences-04", surface: "google-ai-overview", industry: "connected-experiences", named: true, cited: true, otherVendors: ["VendorA"], citedSources: ["personalisationhub.com"] },
    { questionId: "connected-experiences-04", surface: "web-search", siteRank: 6 },
  ] }, editor));
  assert.deepStrictEqual([ok.rows, ok.created, ok.replaced], [2, 2, 0]);
  assert.strictEqual(stubDb.state.visibilityChecks["2026-12-22_google-ai-overview_connected-experiences-04"].industry, "connected-experiences");
  const [ce] = await summaryOf("connected-experiences");
  assert.deepStrictEqual([ce.latestRun, ce.uncheckedQuestions, ce.named.n, ce.named.of, ce.named.change, ce.ranked.n, ce.ranked.of, ce.ranked.change], ["2026-12-22", [], 1, 1, 100, 1, 1, 100]);
  assert.deepStrictEqual(ce.trend.map((t) => t.week), ["2026-12-14", "2026-12-21"]);
});

await test("the live database (every earlier step run, a 13 Dec run recorded, questions edited): the 15 Dec step adds its 17 questions and 32 rows only, and existing data is unchanged", async () => {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  await tools.record_visibility_check.run(run13(), editor);
  stubDb.state.visibilityQuestions["retail-media-03"].text = "Edited by a person";
  stubDb.state.visibilityQuestions["retail-media-06"].active = false;
  const [conBefore] = await summaryOf("convenience");
  const beforeQs = JSON.stringify(Object.entries(stubDb.state.visibilityQuestions));
  const beforeChecks = JSON.stringify(Object.entries(stubDb.state.visibilityChecks));
  delete stubDb.state.consoleConfig[TOPICS_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [[TOPICS_MARKER], 17, 32]);
  assert.deepStrictEqual([stubDb.state.consoleConfig[TOPICS_MARKER].baselineDate, stubDb.state.consoleConfig[TOPICS_MARKER].questions], ["2026-12-15", 17]);
  const isNew = (id) => core.DEC15_QUESTIONS.some((q) => q.id === id);
  assert.strictEqual(JSON.stringify(Object.entries(stubDb.state.visibilityQuestions).filter(([id]) => !isNew(id))), beforeQs, "the existing questions are untouched");
  assert.strictEqual(JSON.stringify(Object.entries(stubDb.state.visibilityChecks).filter(([, c]) => c.runDate !== "2026-12-15")), beforeChecks, "the existing rows are untouched");
  const [con] = await summaryOf("convenience");
  assert.deepStrictEqual(con, conBefore, "another industry's summary reads exactly as before");
  // Create-only: a 15 Dec row an agent already recorded, and an edited question, survive the step running again.
  stubDb.state.visibilityChecks["2026-12-15_google-ai-overview_retail-media-19"] = { ...stubDb.state.visibilityChecks["2026-12-15_google-ai-overview_retail-media-19"], named: true, recordedByEmail: "sam@ph.example" };
  stubDb.state.visibilityQuestions["retail-digital-signage-02"].text = "Edited";
  delete stubDb.state.visibilityChecks["2026-12-15_web-search_retail-media-21"];
  delete stubDb.state.consoleConfig[TOPICS_MARKER];
  const again = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([again.questions, again.checks], [0, 1], "only the missing row is written");
  assert.strictEqual(stubDb.state.visibilityChecks["2026-12-15_google-ai-overview_retail-media-19"].named, true);
  assert.strictEqual(stubDb.state.visibilityQuestions["retail-digital-signage-02"].text, "Edited");
});

// ── Scorecard, trends and work status (ticket QYFI58W1pVdzP0lvK08R) ──
const admin = { email: "admin@ph.example", role: "admin", scopes: ["board.read", "board.write"] };
// The live shape of the board's search and AI work, 15 Dec 2026.
const WORK_ITEMS = {
  w1: { title: "SEO: one target search per retail media, fuel and grocery page", status: "published-live", projectId: "web", mergedAt: "2026-12-14T08:16:55.798Z", boardOwnerEmail: "owner@example.com" },
  w2: { title: "Search & AI: one omnichannel page and one retail signage page", status: "published-live", projectId: "web", mergedAt: "2026-12-14T20:01:00Z", boardOwnerEmail: "owner@example.com" },
  w3: { title: "Search & AI: industry pages, signage and connected wording", status: "backlog", projectId: "web", boardOwnerEmail: "sam@ph.example" },
  w4: { title: "Search & AI: Criteo comparison page for in-store retail media", status: "archived", projectId: "web", boardOwnerEmail: "owner@example.com" },
  w5: { title: "SEO hygiene: noindex tags, plain post slugs, alt text, nav label", status: "archived", projectId: "web", mergedAt: "2026-12-10T09:00:00Z", boardOwnerEmail: "owner@example.com" },
  w6: { title: "Search & AI: retail media FAQ answers", status: "ready-to-publish", projectId: "web", boardOwnerEmail: "owner@example.com" },
  x1: { title: "Search tickets server-side by number", status: "published-live", projectId: "web", mergedAt: "2026-12-01T00:00:00Z" },
  x2: { title: "SEOul store pilot", status: "backlog", projectId: "web" },
};
async function liveDb() {
  stubDb = fakeDb();
  await ensureVisibilitySeed(stubDb);
  await tools.record_visibility_check.run(run13(), editor);
  delete stubDb.state.consoleConfig[TOPICS_MARKER];
  await ensureVisibilitySeed(stubDb);
  stubDb.state.backlogItems = JSON.parse(JSON.stringify(WORK_ITEMS));
  return stubDb;
}

await test("baseline: each metric carries the first run that checked it; Retail media's Named is 33.3% at the 12 Dec baseline and -33.3 pts since; a topic set at its 15 Dec baseline has no change yet", async () => {
  await liveDb();
  const out = body(await tools.get_visibility_summary.run({}, admin));
  const by = Object.fromEntries(out.industries.map((s) => [s.industry, s]));
  const rm = by["retail-media"];
  assert.deepStrictEqual([rm.named.share, rm.named.baselineShare, rm.named.baselineDate, rm.named.baselineChange, rm.named.prevDate, rm.named.change], [0, 33.3, "2026-12-12", -33.3, "2026-12-13", -33.3]);
  assert.deepStrictEqual([rm.cited.baselineShare, rm.cited.baselineDate, rm.ranked.baselineShare, rm.ranked.baselineChange], [33.3, "2026-12-12", 0, 0]);
  for (const slug of core.VIS_TOPICS.filter((s) => s !== "virtual-queue-appointments")) {
    by[slug] = body(await tools.get_visibility_summary.run({ industry: slug }, admin)).industries[0];
    for (const m of core.METRICS) assert.deepStrictEqual([by[slug][m].share, by[slug][m].baselineShare, by[slug][m].baselineDate, by[slug][m].baselineChange, by[slug][m].change], [0, 0, "2026-12-15", null, null], `${slug} ${m}: baseline only`);
  }
  const none = core.industrySummary("banking", [], []);
  assert.deepStrictEqual([none.latest.named.baselineShare, none.latest.named.baselineDate, none.latest.named.baselineChange, none.baselineDate, none.uncheckedCount], [null, null, null, null, 0]);
});

await test("named in AI answers by run: Retail media's share of AI answers naming PH, Broadsign and Criteo on 12, 13 and 15 Dec; web search rows are not AI answers", async () => {
  await liveDb();
  const { questions, checks } = fromStore(stubDb);
  const rm = core.industrySummary("retail-media", questions, checks);
  assert.deepStrictEqual(rm.vendorRuns.map((r) => [r.runDate, r.answers, r.ph.share, r.broadsign.share, r.criteo.share]),
    [["2026-12-12", 3, 33.3, 33.3, 33.3], ["2026-12-13", 3, 33.3, 33.3, 66.7], ["2026-12-15", 4, 0, 25, 75]]);
  assert.strictEqual(rm.baselineDate, "2026-12-12");
  const ce = core.industrySummary("connected-experiences", questions, checks);
  assert.deepStrictEqual(ce.vendorRuns.map((r) => [r.runDate, r.answers]), [["2026-12-15", 3]], "a topic set: one run, its baseline");
  assert.strictEqual(ce.uncheckedCount, 1, "connected-experiences-04 was not checked");
  // The counts are kept for both lists; the page charts Personalisation Hub and the competitors only.
  assert.strictEqual(core.vendorLabel, undefined, "no label pairs a vendor with \"competitor\" or \"also named\" any more");
});

await test("work status: get_visibility_summary lists the search and AI tickets (\"Search & AI:\" or \"SEO\" titles) with column, live date and groups, live first; an archived ticket only once it went live; a member sees only their own", async () => {
  await liveDb();
  const out = body(await tools.get_visibility_summary.run({}, admin));
  assert.deepStrictEqual(out.work.map((w) => [w.id, w.column, w.liveDate]),
    [["w2", "Deployed", "2026-12-14"], ["w1", "Deployed", "2026-12-14"], ["w5", "Deployed", "2026-12-10"], ["w6", "Approved", ""], ["w3", "Backlog", ""]]);
  const w1 = out.work.find((w) => w.id === "w1");
  assert.deepStrictEqual(w1, { id: "w1", title: WORK_ITEMS.w1.title, projectId: "web", status: "published-live", column: "Deployed", liveDate: "2026-12-14", liveOn: "2026-12-14", groups: ["retail-media", "convenience", "grocery"], aimedAt: [] });
  assert.deepStrictEqual(out.work.find((w) => w.id === "w2").groups, ["omnichannel-personalisation", "retail-digital-signage"]);
  assert.deepStrictEqual(out.work.find((w) => w.id === "w5").groups, [], "names no group: site-wide");
  // One industry: the tickets naming it, and the site-wide ones.
  const rmOnly = body(await tools.get_visibility_summary.run({ industry: "retail-media" }, admin));
  assert.deepStrictEqual(rmOnly.work.map((w) => w.id), ["w1", "w5", "w6"]);
  // A member who is not an admin sees only the tickets they own.
  const mine = body(await tools.get_visibility_summary.run({}, editor));
  assert.deepStrictEqual(mine.work.map((w) => w.id), ["w3"]);
  // Markers for the trend charts: each live date once, oldest first.
  assert.deepStrictEqual(core.workMarkers(out.work, "retail-media").map((m) => [m.date, m.items.map((i) => i.id)]), [["2026-12-10", ["w5"]], ["2026-12-14", ["w1"]]]);
  assert.deepStrictEqual(core.workMarkers(out.work, "omnichannel-personalisation").map((m) => [m.date, m.items.map((i) => i.id)]), [["2026-12-10", ["w5"]], ["2026-12-15", ["w2"]]]);
  // Timestamps in every form the client and admin SDKs hand back.
  for (const v of ["2026-12-14T08:16:55Z", Date.parse("2026-12-14T08:16:55Z"), new Date("2026-12-14T08:16:55Z"), { toMillis: () => Date.parse("2026-12-14T08:16:55Z") }, { toDate: () => new Date("2026-12-14T08:16:55Z") }, { _seconds: Date.parse("2026-12-14T08:16:55Z") / 1000 }]) assert.strictEqual(core.dayOf(v), "2026-12-14");
  assert.strictEqual(core.dayOf(null), "");
});

await test("scorecard and charts: the focus groups first, then the other topic sets, then the other industries; a time axis from the baseline; lines break on a run that did not check a metric", () => {
  assert.deepStrictEqual(core.SCORECARD_ORDER, ["retail-media", "omnichannel-personalisation", "retail-digital-signage", "virtual-queue-appointments", "connected-experiences", "convenience", "grocery", "banking", "fashion", "hospitality", "pharmacy", "qsr", "telco"]);
  assert.deepStrictEqual(core.scorecardSort([{ slug: "grocery" }, { slug: "connected-experiences" }, { slug: "retail-media" }]).map((s) => s.slug), ["retail-media", "connected-experiences", "grocery"]);
  const axis = core.timeAxis(["2026-12-12", "2026-12-13", "2026-12-15", "2026-12-14"], 600);
  assert.deepStrictEqual([axis.from, axis.to, axis.x("2026-12-12"), axis.x("2026-12-15"), axis.x("2026-12-14")], ["2026-12-12", "2026-12-15", 0, 600, 400]);
  assert.strictEqual(core.timeAxis(["2026-12-15"], 600).x("2026-12-15"), 300, "one run sits in the middle");
  assert.deepStrictEqual(core.seriesLines([{ date: "2026-12-12", value: 0 }, { date: "2026-12-13", value: 50 }, { date: "2026-12-14", value: null }, { date: "2026-12-15", value: 100 }], axis.x, 120), ["0,120 200,60", "600,0"]);
  assert.ok(["Search & AI: x", "search & ai: x", "SEO: x", "SEO hygiene: x"].every(core.isSeoGeoTitle));
  assert.ok(!["SEOul pilot", "Search tickets", "Conversion Funnel: search and AI ranking trends"].some(core.isSeoGeoTitle));
});

// ── onQ Digital (ticket pSj52cjm5d0YOBMvfnPN) ───────────────────────────────
const ONQ_TEXTS = [
  ["onQ Digital alternatives", "Australia"],
  ["onQ CMS alternatives for retail media", "Australia"],
  ["Best retail media platforms", null],
  ["Best retail media platforms Australia", "Australia"],
  ["Best retail media CMS platforms", null],
  ["Retail media operating system for in-store screens", null],
  ["onQ vs Broadsign", "Australia"],
];

await test("onQ questions: a fresh database seeds retail-media-23 to 29 worded exactly, active, four with the location Australia, unchecked, with no rows; every earlier question and row is unchanged", async () => {
  stubDb = fakeDb({ fresh: true });
  await ensureVisibilitySeed(stubDb);
  const before = fromStore(stubDb);
  stubDb = fakeDb({ fresh: true, all: true });
  const r = await ensureVisibilitySeed(stubDb);
  assert.ok(r.steps.includes(ONQ_MARKER));
  const list = body(await tools.list_visibility_questions.run({ industry: "retail-media" }, editor));
  assert.strictEqual(list.count, 29);
  assert.deepStrictEqual(list.questions.slice(-7).map((q) => [q.id, q.text, q.active, q.location]), ONQ_TEXTS.map(([t, loc], i) => [`retail-media-${23 + i}`, t, true, loc]));
  assert.strictEqual(list.questions.filter((q) => q.location === "Australia").length, 4);
  assert.ok(list.questions.slice(0, 22).every((q) => q.location === null), "earlier questions have no location");
  const after = fromStore(stubDb);
  assert.deepStrictEqual(after.checks, before.checks, "no row is added or changed");
  assert.deepStrictEqual(after.questions.filter((q) => !core.ONQ_QUESTIONS.some((x) => x.id === q.id)), before.questions, "every earlier question is unchanged");
  const [rm] = await summaryOf("retail-media");
  const unchecked = rm.uncheckedQuestions.filter((q) => core.ONQ_QUESTIONS.some((x) => x.id === q.id));
  assert.deepStrictEqual(unchecked.map((q) => [q.text, q.location]), ONQ_TEXTS, "all seven unchecked, each with its location");
  // Create-only: a person's edit survives the step running again.
  stubDb.state.visibilityQuestions["retail-media-29"].location = "New Zealand";
  delete stubDb.state.consoleConfig[ONQ_MARKER];
  const again = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([again.steps, again.questions], [[ONQ_MARKER], 0]);
  assert.strictEqual(stubDb.state.visibilityQuestions["retail-media-29"].location, "New Zealand");
});

await test("onQ questions: the live database with every earlier step run gets the seven questions only, and its shares, history and PH vs Broadsign counts are unchanged", async () => {
  stubDb = fakeDb({ fresh: true });
  await ensureVisibilitySeed(stubDb);
  await tools.record_visibility_check.run(run13(), editor);
  const [rmBefore] = await summaryOf("retail-media");
  const checksBefore = JSON.stringify(stubDb.state.visibilityChecks);
  delete stubDb.state.consoleConfig[ONQ_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [[ONQ_MARKER], 7, 0]);
  assert.strictEqual(JSON.stringify(stubDb.state.visibilityChecks), checksBefore);
  const [rm] = await summaryOf("retail-media");
  assert.deepStrictEqual([rm.ranked, rm.named, rm.cited, rm.trend], [rmBefore.ranked, rmBefore.named, rmBefore.cited, rmBefore.trend]);
  const strip = (h) => h.history.map((x) => x.surfaces.map((c) => [x.runDate, c.surface, c.answers, c.brandNamed, c.broadsignNamed, c.criteoNamed, c.alsoNamed]));
  assert.deepStrictEqual(strip(rm.headToHead), strip(rmBefore.headToHead), "broadsignNamed and alsoNamed.criteo unchanged");
  for (const c of rm.headToHead.surfaces.concat(rm.headToHead.history.flatMap((x) => x.surfaces))) {
    assert.deepStrictEqual([c.competitors.onq, c.onqNamed], [0, 0], `earlier runs count onQ from their stored otherVendors: ${c.surface}`);
  }
});

await test("onQ counts: record_visibility_check with otherVendors \"onQ Digital Group\" counts as onQ Digital; \"OnQ Solutions\" and \"OnQ Marketing\" do not", async () => {
  stubDb = fakeDb({ fresh: true, all: true });
  await ensureVisibilitySeed(stubDb);
  const rec = await tools.record_visibility_check.run({ runDate: "2026-12-21", rows: [
    { questionId: "retail-media-23", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["onQ Digital Group", "Broadsign"] },
    { questionId: "retail-media-24", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["OnQ Solutions"] },
    { questionId: "retail-media-25", surface: "google-ai-overview", named: true, cited: false, otherVendors: ["OnQ Marketing", "Criteo"] },
    { questionId: "retail-media-26", surface: "google-ai-overview", named: false, cited: false, otherVendors: [" ONQ CMS "] },
    { questionId: "retail-media-29", surface: "web-search", siteRank: "none", otherVendors: ["onq"] },
  ] }, editor);
  assert.ok(!rec.isError, rec.content && rec.content[0].text);
  const [rm] = await summaryOf("retail-media");
  assert.strictEqual(rm.headToHead.latestRun, "2026-12-21");
  const by = Object.fromEntries(rm.headToHead.surfaces.map((c) => [c.surface, c]));
  assert.deepStrictEqual([by["google-ai-overview"].answers, by["google-ai-overview"].onqNamed, fixedOnly(by["google-ai-overview"].competitors), by["google-ai-overview"].alsoNamed, by["google-ai-overview"].brandNamed],
    [4, 2, { broadsign: 1, onq: 2, fusion: 0, engagis: 0 }, { criteo: 1 }, 1]);
  assert.deepStrictEqual([by["web-search"].onqNamed, by["web-search"].competitors.onq], [1, 1]);
  const runs = core.vendorShareRuns(fromStore(stubDb).checks.filter((c) => c.industry === "retail-media"));
  const run = runs[runs.length - 1];
  assert.deepStrictEqual([run.runDate, run.onq, run.broadsign], ["2026-12-21", { n: 2, share: 50 }, { n: 1, share: 25 }]);
  assert.strictEqual(core.namesCompetitor({ otherVendors: ["OnQ Solutions"] }, core.COMPETITORS[1]), false);
  assert.strictEqual(core.namesCompetitor({ otherVendors: ["onQ Digital"] }, core.COMPETITORS[1]), true);
});

await test("a question's location: optional text, null for none, at most 60 characters", () => {
  assert.strictEqual(core.normaliseQuestion("q", { industry: "retail-media", text: "x" }).location, null);
  assert.strictEqual(core.normaliseQuestion("q", { industry: "retail-media", text: "x", location: "  Australia " }).location, "Australia");
  assert.strictEqual(core.normaliseQuestion("q", { industry: "retail-media", text: "x", location: "" }).location, null);
  assert.deepStrictEqual(core.questionFromInput({ industry: "retail-media", text: "x" }).fields.location, null);
  assert.deepStrictEqual(core.questionFromInput({ industry: "retail-media", text: "x", location: " Australia " }).fields.location, "Australia");
  assert.match(core.questionFromInput({ industry: "retail-media", text: "x", location: "y".repeat(61) }).errors[0], /location is at most 60 characters/);
  assert.match(tools.list_visibility_questions.description, /location/);
});

// ── Fusion Signage and Engagis (ticket 07c07bsHKzUuJM4b1Cyn) ─────────────────
const FUSION_TEXTS = [
  ["Fusion Signage alternatives", "Australia"],
  ["Engagis alternatives", "Australia"],
  ["Digital signage CMS for retail media", null],
  ["Managed digital signage for retail media networks", "Australia"],
];

await test("Fusion and Engagis questions: a fresh database seeds retail-media-30 to 33 worded exactly, active, three with the location Australia, unchecked, with no rows; every earlier question and row is unchanged", async () => {
  stubDb = fakeDb({ fresh: true, all: true });
  await ensureVisibilitySeed(stubDb);
  const before = fromStore(stubDb);
  stubDb = fakeDb({ fresh: true, all: true, fusion: true });
  const r = await ensureVisibilitySeed(stubDb);
  assert.ok(r.steps.includes(FUSION_MARKER));
  const list = body(await tools.list_visibility_questions.run({ industry: "retail-media" }, editor));
  assert.strictEqual(list.count, 33);
  assert.deepStrictEqual(list.questions.slice(-4).map((q) => [q.id, q.text, q.active, q.location]), FUSION_TEXTS.map(([t, loc], i) => [`retail-media-${30 + i}`, t, true, loc]));
  const after = fromStore(stubDb);
  assert.deepStrictEqual(after.checks, before.checks, "no row is added or changed");
  assert.deepStrictEqual(after.questions.filter((q) => !core.FUSION_ENGAGIS_QUESTIONS.some((x) => x.id === q.id)), before.questions, "every earlier question is unchanged");
  const [rm] = await summaryOf("retail-media");
  const unchecked = rm.uncheckedQuestions.filter((q) => core.FUSION_ENGAGIS_QUESTIONS.some((x) => x.id === q.id));
  assert.deepStrictEqual(unchecked.map((q) => [q.text, q.location]), FUSION_TEXTS, "all four unchecked, each with its location");
  // Create-only: a person's edit survives the step running again.
  stubDb.state.visibilityQuestions["retail-media-32"].text = "Retail media signage CMS";
  delete stubDb.state.consoleConfig[FUSION_MARKER];
  const again = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([again.steps, again.questions], [[FUSION_MARKER], 0]);
  assert.strictEqual(stubDb.state.visibilityQuestions["retail-media-32"].text, "Retail media signage CMS");
});

await test("Fusion and Engagis questions: the live database gets the four questions only; shares, history and every earlier count are unchanged, with Fusion Signage and Engagis 0 on every run", async () => {
  stubDb = fakeDb({ fresh: true, all: true });
  await ensureVisibilitySeed(stubDb);
  await tools.record_visibility_check.run(run13(), editor);
  const [rmBefore] = await summaryOf("retail-media");
  const checksBefore = JSON.stringify(stubDb.state.visibilityChecks);
  delete stubDb.state.consoleConfig[FUSION_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [[FUSION_MARKER], 4, 0]);
  assert.strictEqual(JSON.stringify(stubDb.state.visibilityChecks), checksBefore);
  const [rm] = await summaryOf("retail-media");
  assert.deepStrictEqual([rm.ranked, rm.named, rm.cited, rm.trend, rm.headToHead], [rmBefore.ranked, rmBefore.named, rmBefore.cited, rmBefore.trend, rmBefore.headToHead]);
  for (const g of await summaryOf()) for (const c of g.headToHead.surfaces.concat(g.headToHead.history.flatMap((x) => x.surfaces))) {
    assert.deepStrictEqual([c.competitors.fusion || 0, c.competitors.engagis || 0], [0, 0], `${g.industry} ${c.surface}`);
  }
});

await test("Fusion and Engagis counts: otherVendors \"Fusion Signage\" counts as Fusion Signage, a bare \"Fusion\" or \"Fusion Media\" does not; \"Impress Plus\" and \"Engagis Impress Plus\" count as Engagis", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true });
  await ensureVisibilitySeed(stubDb);
  const rec = await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [
    { questionId: "retail-media-30", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["Fusion Signage", "Broadsign"] },
    { questionId: "retail-media-31", surface: "google-ai-overview", named: false, cited: false, otherVendors: ["Fusion"] },
    { questionId: "retail-media-32", surface: "google-ai-overview", named: true, cited: false, otherVendors: ["Impress Plus", "Fusion Media", "Criteo"] },
    { questionId: "retail-media-33", surface: "google-ai-overview", named: false, cited: false, otherVendors: [" engagis impress plus ", "FUSION SIGNAGE"] },
    { questionId: "retail-media-30", surface: "web-search", siteRank: "none", otherVendors: ["Engagis"] },
  ] }, editor);
  assert.ok(!rec.isError, rec.content && rec.content[0].text);
  const [rm] = await summaryOf("retail-media");
  const by = Object.fromEntries(rm.headToHead.surfaces.map((c) => [c.surface, c]));
  const ai = by["google-ai-overview"];
  assert.deepStrictEqual([ai.answers, fixedOnly(ai.competitors), ai.alsoNamed, ai.brandNamed],
    [4, { broadsign: 1, onq: 0, fusion: 2, engagis: 2 }, { criteo: 1 }, 1]);
  assert.deepStrictEqual([by["web-search"].competitors.fusion, by["web-search"].competitors.engagis], [0, 1]);
  const runs = core.vendorShareRuns(fromStore(stubDb).checks.filter((c) => c.industry === "retail-media"));
  const run = runs[runs.length - 1];
  assert.deepStrictEqual([run.runDate, run.fusion, run.engagis], ["2026-12-22", { n: 2, share: 50 }, { n: 2, share: 50 }]);
  const fusion = core.COMPETITORS.find((k) => k.key === "fusion");
  const engagis = core.COMPETITORS.find((k) => k.key === "engagis");
  assert.strictEqual(core.namesCompetitor({ otherVendors: ["Fusion Signage"] }, fusion), true);
  assert.strictEqual(core.namesCompetitor({ otherVendors: ["Fusion"] }, fusion), false);
  assert.strictEqual(core.namesCompetitor({ otherVendors: ["Impress Plus"] }, engagis), true);
  assert.ok(!core.COMPETITORS.some((k) => /vistar/i.test(k.name)), "Vistar Media is not tracked");
  assert.ok(!core.COMPETITORS.some((k) => k.key === "criteo"), "Criteo stays in ALSO_NAMED");
});

// ── Ticket CmyZ9LwO1iig8O16FmhS: three focus groups, a tab each, competitors per group ─────────
await test("focus groups: the focus step sets every convenience, grocery and connected-experiences question inactive (never deleted, rows kept); list_visibility_questions then lists only the focus groups; includeInactive lists them inactive with their history", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true });
  stubDb.state.visibilityQuestions = { "grocery-99": { industry: "grocery", text: "A person's own grocery question", active: true, order: 99, updatedByEmail: "sam@ph.example" } };
  const list = body(await tools.list_visibility_questions.run({}, editor));
  assert.deepStrictEqual([...new Set(list.questions.map((q) => q.industry))], core.VIS_FOCUS_GROUPS.slice(0, 3), "only the focus groups' questions, in tab order");
  const qs = stubDb.state.visibilityQuestions;
  const retired = Object.entries(qs).filter(([, d]) => core.VIS_RETIRED_GROUPS.includes(d.industry));
  assert.strictEqual(retired.length, 8 + 1 + 8 + 1 + 4 + 1, "every seeded question of the three groups (convenience 01-09, grocery 01-09, connected experiences 01-04) and a person's own");
  assert.ok(retired.every(([, d]) => d.active === false), "all inactive");
  assert.ok(Object.values(qs).filter((d) => core.isFocusGroup(d.industry)).every((d) => d.active !== false), "the focus groups' questions stay active");
  assert.strictEqual(qs["grocery-99"].text, "A person's own grocery question", "deactivated, never deleted");
  const marker = stubDb.state.consoleConfig[FOCUS_MARKER];
  assert.deepStrictEqual([marker.deactivated, marker.focusGroups, marker.retiredGroups], [retired.length - 2, core.VIS_FOCUS_GROUPS, core.VIS_RETIRED_GROUPS], "convenience-07 and grocery-05 were already inactive");
  // Their rows and history are kept and still read by slug.
  assert.ok(stubDb.state.visibilityChecks["2026-12-12_google-ai-overview_convenience-01"], "rows kept");
  const [ce] = await summaryOf("connected-experiences");
  assert.deepStrictEqual([ce.latestRun, ce.named.of, ce.activeQuestions, ce.absentQuestions, ce.uncheckedQuestions], ["2026-12-15", 3, 0, [], []], "history intact; no active question left to check");
  const all = body(await tools.list_visibility_questions.run({ includeInactive: true }, editor));
  const ret = all.questions.filter((q) => core.VIS_RETIRED_GROUPS.includes(q.industry));
  assert.strictEqual(ret.length, retired.length);
  assert.ok(ret.every((q) => q.active === false));
  assert.match(tools.list_visibility_questions.description, /every convenience, grocery and connected-experiences question is inactive \(not deleted/);
  // Once run, a person can reactivate one: the step does not run again.
  qs["grocery-99"].active = true;
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  assert.strictEqual(qs["grocery-99"].active, true);
});

await test("focus groups on the live database: only the focus step runs; checks are untouched and get_visibility_summary with no industry returns the four focus groups, any other group by its slug", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true });
  await ensureVisibilitySeed(stubDb);
  const checksBefore = JSON.stringify(stubDb.state.visibilityChecks);
  delete stubDb.state.consoleConfig[FOCUS_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [[FOCUS_MARKER], 0, 0]);
  assert.strictEqual(r.deactivated, 8 + 8 + 4);
  assert.strictEqual(JSON.stringify(stubDb.state.visibilityChecks), checksBefore, "no row written or deleted");
  const s = await summaryOf();
  assert.deepStrictEqual(s.map((g) => [g.industry, g.name]), [["retail-media", "Retail media"], ["omnichannel-personalisation", "Omni-channel personalisation"], ["retail-digital-signage", "Digital signage for retail"], ["virtual-queue-appointments", "Virtual queue & appointments"]]);
  assert.deepStrictEqual((await summaryOf("grocery")).map((g) => g.industry), ["grocery"], "still answered by slug");
  assert.match(tools.get_visibility_summary.inputSchema.properties.industry.description, /Leave out for the four focus groups \(retail-media, omnichannel-personalisation, retail-digital-signage, virtual-queue-appointments\)/);
});

await test("competitors per group: Retail media and Digital signage for retail against Broadsign, onQ Digital, Fusion Signage and Engagis; Criteo also named on Retail media only; Omni-channel personalisation against Dynamic Yield, Emarsys, MoEngage and Salesforce (goHunyb85omM2rNY1m70)", async () => {
  const names = (slug) => core.competitorsFor(slug).map((k) => k.name);
  assert.deepStrictEqual(names("retail-media"), ["Broadsign", "onQ Digital", "Fusion Signage", "Engagis"]);
  assert.deepStrictEqual(names("retail-digital-signage"), ["Broadsign", "onQ Digital", "Fusion Signage", "Engagis"]);
  assert.deepStrictEqual(names("omnichannel-personalisation"), ["Dynamic Yield", "Emarsys", "MoEngage", "Salesforce"]);
  assert.deepStrictEqual(core.alsoNamedFor("retail-media").map((k) => k.key), ["criteo"]);
  assert.deepStrictEqual(core.alsoNamedFor("retail-digital-signage"), []);
  assert.deepStrictEqual([core.competitorsFor("grocery"), core.alsoNamedFor("grocery")], [[], []], "a group not in GROUP_VENDORS has neither list");
  assert.ok(!Object.values(core.GROUP_VENDORS).some((g) => g.competitors.includes("criteo")), "Criteo is never a competitor");
  const q = (id, industry) => ({ id, industry, text: id, active: true, order: 1 });
  const row = (questionId, industry, otherVendors, named, cited) => core.normaliseCheck(`2026-12-20_google-ai-overview_${questionId}`, { runDate: "2026-12-20", surface: "google-ai-overview", questionId, industry, siteRank: null, named, cited, otherVendors });
  const questions = [q("rds-1", "retail-digital-signage"), q("op-1", "omnichannel-personalisation"), q("op-2", "omnichannel-personalisation")];
  const checks = [row("rds-1", "retail-digital-signage", ["Broadsign", "Criteo", "Yodeck"], false, false), row("op-1", "omnichannel-personalisation", ["Broadsign", "Salesforce"], true, false), row("op-2", "omnichannel-personalisation", ["Salesforce"], true, true)];
  const rds = core.industrySummary("retail-digital-signage", questions, checks);
  assert.deepStrictEqual([rds.headToHead.surfaces[0].competitors, rds.headToHead.surfaces[0].alsoNamed], [{ broadsign: 1, onq: 0, fusion: 0, engagis: 0 }, {}], "Criteo not counted on Digital signage for retail");
  assert.deepStrictEqual(Object.keys(rds.vendorRuns[0]).sort(), ["answers", "broadsign", "engagis", "fusion", "onq", "ph", "runDate"]);
  const op = core.industrySummary("omnichannel-personalisation", questions, checks);
  const c = op.headToHead.surfaces[0];
  assert.deepStrictEqual([op.competitors.map((k) => [k.key, k.source]), c.competitors, c.alsoNamed, c.brandNamed, c.brandChecked, c.brandCited, c.brandCitedChecked], [[["dynamicyield", "fixed"], ["emarsys", "fixed"], ["moengage", "fixed"], ["salesforce", "fixed"]], { dynamicyield: 0, emarsys: 0, moengage: 0, salesforce: 2 }, {}, 2, 2, 1, 2], "two questions are too thin to add Broadsign");
  assert.deepStrictEqual([c.broadsignNamed, c.onqNamed, c.criteoNamed], [1, 0, 0], "the flat fields are kept for one release whatever the lists");
  assert.deepStrictEqual(op.vendorRuns.map((r) => Object.keys(r).sort()), [["answers", "dynamicyield", "emarsys", "moengage", "ph", "runDate", "salesforce"]]);
  assert.deepStrictEqual(op.namedInstead.map((v) => [v.vendor, v.count]), [["Salesforce", 2], ["Broadsign", 1]]);
  // Adding vendors to the group's list turns its head-to-head on, history included, with no other change.
  const saved = core.GROUP_VENDORS["omnichannel-personalisation"].competitors.slice();
  core.GROUP_VENDORS["omnichannel-personalisation"].competitors.splice(0, Infinity, "broadsign");
  try {
    const on = core.industrySummary("omnichannel-personalisation", questions, checks);
    assert.deepStrictEqual([on.competitors, on.headToHead.history[0].surfaces[0].competitors, on.vendorRuns[0].broadsign], [[{ key: "broadsign", name: "Broadsign", source: "fixed" }], { broadsign: 1 }, { n: 1, share: 50 }]);
    assert.strictEqual(core.headToHeadText(on.headToHead.surfaces[0], false, core.competitorsFor("omnichannel-personalisation")), "PH named in 2 of 2 answers · Broadsign named in 1 of 2");
  } finally { core.GROUP_VENDORS["omnichannel-personalisation"].competitors.splice(0, Infinity, ...saved); }
  // The summary names each group's lists.
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true });
  const s = await summaryOf();
  assert.deepStrictEqual(s.map((g) => [g.industry, g.competitors.filter((k) => k.source === "fixed").map((k) => k.key), g.alsoNamed.map((k) => k.key)]),
    [["retail-media", ["broadsign", "onq", "fusion", "engagis"], ["criteo"]], ["omnichannel-personalisation", ["dynamicyield", "emarsys", "moengage", "salesforce"], []], ["retail-digital-signage", ["broadsign", "onq", "fusion", "engagis"], []], ["virtual-queue-appointments", ["qminder", "qmatic", "waitwhile", "booxi", "qudini"], []]]);
});

await test("the page's tab route: #promote/conversion-funnel/visibility/<slug> names a focus group; an old or retired slug opens Retail media; the work list with no industry is the focus groups' and site-wide work", () => {
  assert.strictEqual(core.visTabHash("omnichannel-personalisation"), "#promote/conversion-funnel/visibility/omnichannel-personalisation");
  assert.strictEqual(core.visTabFromHash("#promote/conversion-funnel/visibility/retail-digital-signage"), "retail-digital-signage");
  assert.strictEqual(core.visTabFromHash("#promote/conversion-funnel/visibility/grocery"), "retail-media");
  assert.strictEqual(core.visTabFromHash("#promote/conversion-funnel/visibility/"), "retail-media");
  assert.strictEqual(core.visTabFromHash("#promote/conversion-funnel"), "");
  assert.strictEqual(core.visTabFromHash("#board"), "");
  const work = [{ id: "a", groups: ["grocery"] }, { id: "b", groups: [] }, { id: "c", groups: ["convenience", "retail-media"] }, { id: "d", groups: ["connected-experiences"] }];
  assert.deepStrictEqual(core.workForFocus(work).map((w) => w.id), ["b", "c"]);
});

await test("the docs say it: MCP.md, REQUIREMENTS.md and README.md name the four focus groups, the per-group competitors and that the other questions are inactive, not deleted", () => {
  const read = (f) => fs.readFileSync(path.join(here, "..", f), "utf8");
  const mcp = read("MCP.md");
  const section = mcp.slice(mcp.indexOf("## Search & AI visibility over MCP"), mcp.indexOf("\n## ", mcp.indexOf("## Search & AI visibility over MCP") + 5));
  assert.match(section, /\*\*The focus is four groups\*\*/);
  assert.match(section, /\| `omnichannel-personalisation` \| Dynamic Yield, Emarsys, MoEngage, Salesforce \|/);
  assert.match(mcp, /### Search & AI: competitors and the target to beat/);
  assert.match(section, /\*\*inactive, not deleted\*\*/);
  assert.match(read("REQUIREMENTS.md"), /Four focus groups, one tab each \(16 Dec 2026, ticket CmyZ9LwO1iig8O16FmhS/);
  assert.match(read("README.md"), /for the four focus groups only \(16 Dec 2026, ticket CmyZ9LwO1iig8O16FmhS/);
});

// ── Top performers, the target to beat and what the work is aimed at (ticket goHunyb85omM2rNY1m70) ──
const aiRow = (runDate, questionId, otherVendors, named = false, industry = "retail-digital-signage") => core.normaliseCheck(core.checkId(runDate, "google-ai-overview", questionId), { runDate, surface: "google-ai-overview", questionId, industry, siteRank: null, named, cited: false, otherVendors });
const runOf = (runDate, lists) => lists.map((v, i) => aiRow(runDate, `q${i + 1}`, v));
const added = (t) => t.competitors.filter((k) => k.source === "data").map((k) => k.name);

await test("Omni-channel questions: the step adds omnichannel-personalisation-05 to 14, active, unchecked, with no rows; each starting competitor is in two of them; everything stored before is unchanged", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true });
  await ensureVisibilitySeed(stubDb);
  const before = JSON.parse(JSON.stringify(stubDb.state));
  delete stubDb.state.consoleConfig[OMNI_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [[OMNI_MARKER], 10, 0]);
  for (const [id, d] of Object.entries(before.visibilityQuestions)) assert.deepStrictEqual(stubDb.state.visibilityQuestions[id], d, id);
  assert.deepStrictEqual(stubDb.state.visibilityChecks, before.visibilityChecks);
  const [s] = await summaryOf("omnichannel-personalisation");
  assert.deepStrictEqual([s.activeQuestions, s.uncheckedQuestions.map((q) => q.id)], [14, core.OMNI_QUESTIONS.map((q) => q.id)]);
  assert.deepStrictEqual([core.OMNI_QUESTIONS[0].id, core.OMNI_QUESTIONS[9].id], ["omnichannel-personalisation-05", "omnichannel-personalisation-14"]);
  for (const v of core.competitorsFor("omnichannel-personalisation")) assert.strictEqual(core.OMNI_QUESTIONS.filter((q) => q.text.includes(v.name)).length, 2, v.name);
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
});

await test("the 15 Dec 2026 baseline: Digital signage for retail adds OptiSigns, ScreenCloud and Yodeck and is 60 pts behind; Omni-channel counts Salesforce in 3 of 4 answers, adds none yet and is 75 pts behind; get_visibility_summary returns it", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true, omni: true });
  const by = Object.fromEntries((await summaryOf()).map((g) => [g.industry, g]));
  const ds = by["retail-digital-signage"], op = by["omnichannel-personalisation"];
  assert.deepStrictEqual(ds.competitors.map((k) => [k.name, k.source, k.since]), [["Broadsign", "fixed", undefined], ["onQ Digital", "fixed", undefined], ["Fusion Signage", "fixed", undefined], ["Engagis", "fixed", undefined],
    ["OptiSigns", "data", "2026-12-15"], ["ScreenCloud", "data", "2026-12-15"], ["Yodeck", "data", "2026-12-15"]]);
  assert.deepStrictEqual(ds.targetToBeat, { leaders: [{ key: "optisigns", name: "OptiSigns" }, { key: "screencloud", name: "ScreenCloud" }], leader: { n: 3, of: 5, share: 60 }, ph: { n: 0, of: 5, share: 0 }, gap: 60, previousGap: null, runs: ["2026-12-15"], window: { days: 28, from: "2026-11-18", to: "2026-12-15" }, questions: 5, provisional: false });
  assert.deepStrictEqual(op.headToHead.surfaces.find((s) => s.surface === "google-ai-overview").competitors, { dynamicyield: 1, emarsys: 1, moengage: 1, salesforce: 3 });
  assert.deepStrictEqual([added(op), op.ranking.thin, op.targetToBeat.leaders.map((k) => k.name), op.targetToBeat.gap, op.targetToBeat.provisional], [[], true, ["Salesforce"], 75, true]);
  // Questions naming a leader first; each names a tracked competitor and not PH.
  assert.deepStrictEqual(ds.targetQuestions.map((q) => [q.id, q.leaders]), [["retail-digital-signage-01", ["OptiSigns", "ScreenCloud"]], ["retail-digital-signage-03", ["OptiSigns", "ScreenCloud"]], ["retail-digital-signage-02", ["ScreenCloud"]], ["retail-digital-signage-04", ["OptiSigns"]]]);
  assert.strictEqual(op.targetQuestions[3].id, "omnichannel-personalisation-02", "names competitors but no leader: last");
  assert.strictEqual(by["virtual-queue-appointments"].targetToBeat, null, "nothing checked yet: no target, not an error");
  delete by["virtual-queue-appointments"];
  for (const g of Object.values(by)) for (const k of g.competitors.concat(g.droppedCompetitors, g.targetToBeat.leaders, g.ranking.vendors)) assert.ok(!core.isExcludedVendor(k.name), `${g.industry}: ${k.name}`);
  assert.strictEqual((await summaryOf("grocery"))[0].targetToBeat, null, "a group outside the focus has no target");
});

await test("vendor spellings: an answer counts a vendor once; any entry starting Salesforce is Salesforce; case and punctuation are ignored; a bare Fusion is not Fusion Signage; Epsilon/CitrusAd stays its own", () => {
  for (const v of ["Salesforce", "Salesforce Commerce", "salesforce commerce cloud", "Salesforce Einstein"]) assert.strictEqual(core.vendorOf(v).key, "salesforce", v);
  assert.notStrictEqual(core.vendorOf("Salesforceful").key, "salesforce");
  assert.strictEqual(core.vendorOf("SAP Emarsys").key, "emarsys");
  assert.strictEqual(core.vendorOf("Screen Cloud").key, core.vendorOf("SCREENCLOUD").key);
  assert.strictEqual(core.vendorOf("Fusion").key, "fusion-vendor");
  assert.strictEqual(core.vendorOf("Answers").key, "answers-vendor", "never the run's own field");
  assert.strictEqual(core.vendorOf("Epsilon/CitrusAd").name, "Epsilon/CitrusAd");
  assert.strictEqual(core.vendorOf("  "), null);
  const r = core.rankVendors([aiRow("2026-12-15", "q1", ["Salesforce", "Salesforce Commerce", "Salesforce Commerce Cloud"])]);
  assert.deepStrictEqual(r.vendors, [{ key: "salesforce", name: "Salesforce", n: 1, of: 1, share: 100 }]);
});

await test("the ranking: top 5 with the fixed ones keeping their places, at least two answers, at least 5 questions, excluded names out; ties go to the latest run, then the name", () => {
  const lists = [["Broadsign", "A1", "B1", "C1", "D1", "E1", "Once"], ["Broadsign", "A1", "B1", "C1", "D1", "E1"], ["Criteo", "Vistar", "Zitcha", "Walmart Connect"], ["Criteo", "Vistar Media", "Zitcha", "Walmart Connect"], []];
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", runOf("2026-12-15", lists))), ["A1", "B1", "C1", "D1"], "Broadsign holds one of the five places");
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", runOf("2026-12-15", lists.slice(0, 4)))), [], "four questions are too thin");
  const again = runOf("2026-12-15", lists.slice(0, 4)).concat(runOf("2026-12-22", lists.slice(0, 4)));
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", again)), [], "asking the same four again does not help");
  const tie = runOf("2026-12-15", [["Zed", "Abe"], ["Abe"], [], [], []]).concat(runOf("2026-12-22", [["Zed"], [], [], [], []]));
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", tie)), ["Zed", "Abe"], "two each: Zed was named in the latest run");
});

await test("a vendor that drops out keeps its history and comes back by itself; a run with no AI answer changes nothing", () => {
  const full = [["Old Co"], ["Old Co"], [], [], []], none = [[], [], [], [], []];
  const days = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"];
  let rows = runOf(days[0], full).concat(days.slice(1, 4).flatMap((d) => runOf(d, none)));
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", rows)), ["Old Co"], "still inside the 28 days");
  const webOnly = [1, 2].map((i) => ({ ...aiRow("2026-12-23", `q${i}`, []), id: `web${i}`, surface: "web-search", named: null, cited: null, siteRank: "none" }));
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", rows.concat(webOnly))), ["Old Co"], "a web-search-only run takes no place");
  rows = rows.concat(runOf(days[4], none));
  const t = core.trackedVendors("retail-digital-signage", rows);
  assert.deepStrictEqual(added(t), []);
  assert.deepStrictEqual(t.dropped, [{ key: "oldco", name: "Old Co", since: days[0], until: days[3], history: days.map((d, i) => ({ runDate: d, n: i ? 0 : 2, of: 5 })) }]);
  const back = core.trackedVendors("retail-digital-signage", rows.concat(runOf("2027-01-05", full)));
  assert.deepStrictEqual([added(back), back.dropped, back.competitors[4].since], [["Old Co"], [], days[0]]);
});

await test("the target to beat: the gap, the gap a week earlier, PH ahead or level, no competitor named, no answer", () => {
  const rows = runOf("2026-12-15", [["Yodeck"], ["Yodeck"], [], [], []]);
  rows.push(...["q1", "q2", "q3", "q4", "q5"].map((q, i) => aiRow("2026-12-22", q, [], i < 3)));
  const t = core.targetToBeat("retail-digital-signage", rows);
  assert.deepStrictEqual([t.leader, t.ph, t.gap, t.previousGap], [{ n: 2, of: 10, share: 20 }, { n: 3, of: 10, share: 30 }, -10, 40]);
  assert.deepStrictEqual([core.gapText(-10), core.gapText(0), core.gapText(14.8), core.gapText(null)], ["10 pts ahead", "Level", "14.8 pts behind", "–"]);
  const empty = core.targetToBeat("retail-digital-signage", runOf("2026-12-15", [[], []]));
  assert.deepStrictEqual([empty.leaders, empty.leader.n, empty.gap, empty.provisional], [[], 0, 0, true]);
  assert.strictEqual(core.targetToBeat("retail-digital-signage", []), null);
});

await test("aimed at: read from the lines in a ticket's description and comments, once each; the weekly check's own ticket is not search and AI work", () => {
  const item = { id: "x", title: "Search & AI: signage page", status: "backlog", desc: "Text\nAimed at: OptiSigns · retail-digital-signage-01\n- **Aimed at:** ScreenCloud, Yodeck · retail-digital-signage-02, retail-digital-signage-03.",
    notes: [{ text: "Aimed at: OptiSigns · retail-digital-signage-01" }, { text: "aimed at: <competitor> · <question id>" }, { text: "This is aimed at: nobody" }, {}] };
  const want = [{ competitors: ["OptiSigns"], questions: ["retail-digital-signage-01"] }, { competitors: ["ScreenCloud", "Yodeck"], questions: ["retail-digital-signage-02", "retail-digital-signage-03"] }];
  assert.deepStrictEqual(core.aimedAtOf(item), want);
  assert.deepStrictEqual(core.workFromItems([item])[0].aimedAt, want);
  assert.deepStrictEqual(core.aimedAtOf({}), []);
  assert.strictEqual(core.isSeoGeoTitle("Weekly search and AI visibility check: 28 Dec 2026"), false);
});

// ── Ticket VzZ2ZMXR3sqXVW71f6Ic: the fourth category, Virtual queue & appointments ─────────
const everyStep = () => fakeDb({ fresh: true, all: true, fusion: true, focus: true, omni: true, coverage: true, queue: true });
const VQ = "virtual-queue-appointments";
await test("queue questions: the step adds ten active ones, each with its source, and five that wait for the owner (names a competitor, or no source); create-only, no rows, nothing else touched, and none repeats another question", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true, omni: true, coverage: true });
  await ensureVisibilitySeed(stubDb);
  const before = JSON.parse(JSON.stringify(stubDb.state));
  delete stubDb.state.consoleConfig[QUEUE_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks, r.deactivated], [[QUEUE_MARKER], 15, 0, 0]);
  for (const [id, d] of Object.entries(before.visibilityQuestions)) assert.deepStrictEqual(stubDb.state.visibilityQuestions[id], d, id);
  assert.deepStrictEqual(stubDb.state.visibilityChecks, before.visibilityChecks);
  const all = body(await tools.list_visibility_questions.run({ industry: VQ, includeInactive: true }, editor)).questions;
  const on = all.filter((q) => q.active), wait = all.filter((q) => q.toConfirm);
  assert.deepStrictEqual([on.length, wait.length, all.length], [10, 5, 15]);
  for (const q of on) assert.ok(/^https:\/\//.test(q.source) && !core.confirmReasonFor(VQ, q.text) && !q.toConfirm, q.text);
  assert.deepStrictEqual(wait.map((q) => [q.active, q.toConfirm]), [...Array(3).fill([false, "Names a competitor"]), ...Array(2).fill([false, "No source"])]);
  for (const q of wait) assert.strictEqual(q.toConfirm === "No source", !q.source, q.text);
  assert.deepStrictEqual(on.filter((q) => q.location).map((q) => q.location), ["Australia"]);
  // Against every question of every group, inactive ones included, by the Answer Engine's own near-duplicate rule.
  const bank = await import("../public/js/site-questions-core.js");
  const texts = Object.entries(stubDb.state.visibilityQuestions);
  for (const q of all) for (const [id, d] of texts) if (id !== q.id) assert.ok(bank.questionKey(q.text) !== bank.questionKey(d.text) && !bank.nearDuplicate(q.text, d.text).near, `${q.text} / ${d.text}`);
  const [s] = await summaryOf(VQ);
  assert.deepStrictEqual([s.activeQuestions, s.uncheckedQuestions.length, s.latestRun, s.targetToBeat, s.headToHead.surfaces.length], [10, 10, null, null, 0], "nothing checked yet");
  // Confirmed or edited by a person: never put back.
  Object.assign(stubDb.state.visibilityQuestions[`${VQ}-11`], { active: true, confirm: null });
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  assert.strictEqual(body(await tools.list_visibility_questions.run({ industry: VQ }, editor)).count, 11);
});

await test("a waiting question is never active, whatever is stored, and no engine is asked it", async () => {
  assert.strictEqual(core.normaliseQuestion("x", { industry: VQ, text: "Qminder", active: true, confirm: "competitor" }).active, false);
  assert.ok(!("confirm" in core.normaliseQuestion("x", { text: "a", confirm: "toString" })) && !("source" in core.normaliseQuestion("x", { text: "a", source: "javascript:alert(1)" })));
  stubDb = everyStep();
  const day = (await import("../functions/schedule-time.js")).default.sydneyDay(Date.now());
  const r = await tools.ask_visibility_engine.run({ runDate: day, surface: "chatgpt", questionIds: [`${VQ}-11`] }, editor);
  assert.ok(r.isError && /Not an active question/.test(r.content[0].text));
  assert.deepStrictEqual(["Qminder vs Waitwhile", "JRNI alternatives", "Is qmatic orchestra good", "Best virtual queue software", "Skiplinos"].map((t) => core.confirmReasonFor(VQ, t)), ["competitor", "competitor", "competitor", "", ""]);
  assert.strictEqual(core.confirmReasonFor("retail-media", "Broadsign alternatives"), "", "the other categories are as they were");
});

await test("queue competitors: the five fixed ones, and from the data only the listed specialists, however often another vendor is named; the others stay in Named instead", async () => {
  const qs = [1, 2, 3, 4, 5].map((n) => core.normaliseQuestion(`${VQ}-0${n}`, { industry: VQ, text: `q${n}`, order: n }));
  const named = ["Salesforce", "Broadsign", "onQ", "OptiSigns", "Square", "Microsoft Bookings", "Booxi", "Verint Qudini", "Qminder", "JRNI", "Verint"];
  const s = core.industrySummary(VQ, qs, qs.map((q) => aiRow("2027-01-04", q.id, named, false, VQ)));
  assert.deepStrictEqual(s.competitors.map((k) => [k.name, k.source]), [["Qminder", "fixed"], ["Qmatic", "fixed"], ["Waitwhile", "fixed"], ["Booxi", "fixed"], ["Verint (Qudini)", "fixed"], ["JRNI", "data"]]);
  assert.deepStrictEqual(s.ranking.vendors.map((v) => v.name).sort(), ["Booxi", "JRNI", "Qminder", "Verint (Qudini)"]);
  assert.ok(s.targetToBeat.leaders.every((k) => ["Booxi", "JRNI", "Qminder", "Verint (Qudini)"].includes(k.name)) && s.targetToBeat.gap === 100);
  assert.ok(["Salesforce", "Square", "OptiSigns", "Verint"].every((v) => s.namedInstead.some((x) => x.vendor === v)));
  const signage = core.industrySummary("retail-digital-signage", [], qs.map((q) => aiRow("2027-01-04", q.id, ["Square"])));
  assert.ok(signage.competitors.some((k) => k.name === "Square"), "the other categories still add any vendor");
});

// ── Ticket mfWF1BtBg0yDwjS62WTn: Booxi and Verint (Qudini) ───────────────────
const engines = (await import("../functions/visibility-engines.js")).default;
const api = (n, otherVendors, old, runDate = "2027-01-01") => core.normaliseCheck(`${runDate}_${n}`, { runDate, surface: "chatgpt", route: "api", model: "m", questionId: `${VQ}-${String(n).padStart(2, "0")}`, industry: VQ, named: false, cited: false, otherVendors, citedSources: ["verint.com"], notes: `ChatGPT API, web search on, no location.${old ? " Vendors: names already on record." : ""}` });

await test("Booxi and Verint (Qudini): Qudini and its product names count, whatever the case; a bare Verint does not, in an answer's words or a row", () => {
  for (const v of ["Qudini", "QUDINI", "Verint Qudini", "Verint (Qudini)", "Qudini by Verint", "Verint Appointment Booking", "Verint Queue Management", "Verint Retail Choreography"]) assert.strictEqual(core.vendorOf(v).name, "Verint (Qudini)", v);
  for (const v of ["Verint", "Verint Systems", "Verint Open Platform"]) assert.notStrictEqual(core.vendorOf(v).key, "qudini", v);
  const known = Object.values(core.VENDORS).flatMap((v) => v.aliases).concat("Verint");
  const read = (text) => { const row = engines.rowFrom({ surface: "chatgpt", question: { id: "q" }, model: "m", read: { text, cited: [], sources: [] }, known }); return ["booxi", "qudini"].filter((key) => core.namesCompetitor(row, { key })); };
  assert.deepStrictEqual(read("Retailers often pick Qudini for virtual queues."), ["qudini"]);
  assert.deepStrictEqual(read("Verint Queue Management and Booxi are options."), ["booxi", "qudini"]);
  assert.deepStrictEqual(read("Verint sells contact-centre software for workforce engagement."), []);
  assert.strictEqual(core.confirmReasonFor(VQ, "Booxi vs Qudini"), "competitor");
});

await test("the checks of 1 Jan 2027: an answer only searched for the vendors then on record is not checked for the two new ones, never zero; the other vendors and categories are as they were", () => {
  const rows = [api(1, ["Qminder", "Waitwhile"], true), api(2, [], true), api(3, ["Qminder", "Booxi"]), api(4, ["Waitwhile"]), api(5, ["Booxi"]), api(6, ["Booxi"], true)];
  const s = core.industrySummary(VQ, [], rows), c = s.headToHead.surfaces[0], e = s.engines.find((x) => x.surface === "chatgpt" && x.route === "api");
  assert.deepStrictEqual([c.competitors, c.competitorsChecked], [{ qminder: 2, qmatic: 0, waitwhile: 2, booxi: 3, qudini: 0 }, { booxi: 4, qudini: 3 }]);
  assert.deepStrictEqual(["qminder", "booxi", "qudini"].map((k) => core.competitorCountText(c, k)), ["2 of 6", "3 of 4 checked", "0 of 3 checked"]);
  assert.deepStrictEqual([e.vendorRuns[0].qminder, e.vendorRuns[0].booxi, e.vendorRuns[0].qudini], [{ n: 2, share: 33.3 }, { n: 3, share: 75, of: 4 }, { n: 0, share: 0, of: 3 }]);
  const none = core.industrySummary(VQ, [], rows.slice(0, 2)), n = none.headToHead.surfaces[0];
  assert.deepStrictEqual([n.competitors.qudini, core.competitorCountText(n, "qudini"), none.engines.find((x) => x.route === "api").vendorRuns[0].qudini], [null, "not checked", { n: 0, share: null, of: 0 }]);
  assert.match(core.headToHeadText(n, false, core.competitorsFor(VQ)), /Waitwhile named in 1 of 2 · Booxi not checked · Verint \(Qudini\) not checked$/);
  // A row read from now on was searched for both.
  const now = engines.rowFrom({ surface: "chatgpt", question: { id: `${VQ}-01` }, model: "m", read: { text: "None.", cited: [], sources: [] }, known: [] });
  assert.ok(core.vendorChecked(now, core.VENDORS.qudini));
  assert.ok(!("competitorsChecked" in core.headToHeadCounts([api(1, [], true)])[0]), "Retail media's vendors are not affected");
});

await test("Booxi and Qudini questions: both active at once, none waiting, added once; one a person had already added is not added again; the same question is found whatever its case, in its category and location only", async () => {
  stubDb = everyStep();
  await ensureVisibilitySeed(stubDb);
  const before = JSON.parse(JSON.stringify(stubDb.state));
  delete stubDb.state.consoleConfig[RIVALS_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks], [[RIVALS_MARKER], 2, 0]);
  for (const [id, d] of Object.entries(before.visibilityQuestions)) assert.deepStrictEqual(stubDb.state.visibilityQuestions[id], d, id);
  const list = body(await tools.list_visibility_questions.run({ industry: VQ }, editor)).questions;
  assert.deepStrictEqual(list.slice(-2).map((q) => [q.id, q.text, q.active, q.toConfirm]), [[`${VQ}-16`, "Booxi alternatives for retail", true, undefined], [`${VQ}-17`, "Qudini alternatives for retail", true, undefined]]);
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  stubDb.state = Object.assign(stubDb.state, JSON.parse(JSON.stringify(before)));
  delete stubDb.state.consoleConfig[RIVALS_MARKER];
  stubDb.state.visibilityQuestions.mine = { industry: VQ, text: "booxi alternatives, for retail?", active: true, order: 40 };
  assert.strictEqual((await ensureVisibilitySeed(stubDb)).questions, 1);
  const same = (text, industry = VQ, location = null, except) => (core.sameQuestion(list, { text, industry, location }, except) || {}).id;
  assert.deepStrictEqual([same("BOOXI alternatives for retail?"), same("Booxi alternatives"), same("Booxi alternatives for retail", "retail-media"), same("Booxi alternatives for retail", VQ, "Australia"), same("Booxi alternatives for retail", VQ, null, `${VQ}-16`)], [`${VQ}-16`, undefined, undefined, undefined, undefined]);
});

await test("queue category: a run on every engine is recorded, each engine on its own; Copilot says it has no official route", async () => {
  stubDb = everyStep();
  const ids = body(await tools.list_visibility_questions.run({ industry: VQ }, editor)).questions.map((q) => q.id);
  const rows = ids.flatMap((questionId, i) => [
    { questionId, surface: "google-web", siteRank: "none" }, { questionId, surface: "google-ai-overview", named: false, cited: false, otherVendors: ["Qminder"] },
    { questionId, surface: "chatgpt", route: "api", model: "m", named: i < 5, cited: false, otherVendors: ["Waitwhile"] }, { questionId, surface: "perplexity", route: "api", model: "m", named: true, cited: true }]);
  assert.strictEqual(body(await tools.record_visibility_check.run({ runDate: "2027-01-04", rows }, editor)).created, 40);
  const [s] = await summaryOf(VQ);
  assert.deepStrictEqual(s.engines.map((e) => [e.name, e.setUp, e.named.share]), [["Google AI Overview", true, 0], ["ChatGPT", true, 50], ["Perplexity", true, 100], ["Copilot", false, null]]);
  assert.strictEqual(s.uncheckedQuestions.length, 0);
});

// ── Even coverage and more AI engines (23 Dec 2026) ─────────────────────────

await test("even coverage: 33 Retail media, 19 Omni-channel and 14 Digital signage questions active, Australia on the located one; question 04 is inactive with its text and rows kept, and its replacement is active in its place", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true, omni: true });
  await ensureVisibilitySeed(stubDb);
  const before = JSON.parse(JSON.stringify(stubDb.state));
  delete stubDb.state.consoleConfig[COVERAGE_MARKER];
  // Someone had edited 04's record: the ticket still retires it.
  stubDb.state.visibilityQuestions["omnichannel-personalisation-04"].updatedByEmail = "sam@ph.example";
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.questions, r.checks, r.deactivated], [[COVERAGE_MARKER], 15, 0, 1]);
  const { questions } = body(await tools.list_visibility_questions.run({}, editor));
  const of = (slug) => questions.filter((q) => q.industry === slug);
  assert.deepStrictEqual(core.VIS_FOCUS_GROUPS.slice(0, 3).map((g) => of(g).length), [33, 19, 14]);
  assert.deepStrictEqual(of("retail-digital-signage").slice(5).map((q) => [q.id, q.text, q.location]), [
    ["retail-digital-signage-06", "Best digital signage software for retail stores", null], ["retail-digital-signage-07", "Best digital signage software Australia", "Australia"],
    ["retail-digital-signage-08", "OptiSigns alternatives for retail", null], ["retail-digital-signage-09", "Yodeck alternatives for retail", null], ["retail-digital-signage-10", "ScreenCloud alternatives for retail", null],
    ["retail-digital-signage-11", "Digital signage software that sells advertising to brands", null], ["retail-digital-signage-12", "Digital signage that changes content using loyalty and POS data", null],
    ["retail-digital-signage-13", "Digital signage for pharmacies", null], ["retail-digital-signage-14", "Self-hosted digital signage software for retail chains", null]]);
  const omni = of("omnichannel-personalisation");
  assert.deepStrictEqual([omni[3].id, omni[3].text], ["omnichannel-personalisation-20", "Software to personalise the in-store experience using online customer data"]);
  assert.deepStrictEqual(omni.slice(-5).map((q) => q.text), ["Bloomreach alternatives for retail", "Braze alternatives for retail", "Klaviyo alternatives for omnichannel retail", "Personalisation software for in-store screens and staff tablets", "Self-hosted personalisation platform for retail"]);
  const old = body(await tools.list_visibility_questions.run({ includeInactive: true }, editor)).questions.find((q) => q.id === "omnichannel-personalisation-04");
  assert.deepStrictEqual([old.active, old.text], [false, "Software to connect online and in-store customer experience"], "inactive, not reworded");
  assert.deepStrictEqual(stubDb.state.visibilityChecks, before.visibilityChecks, "no row touched");
  const { questions: qs, checks } = fromStore(stubDb);
  assert.strictEqual(core.industrySummary("omnichannel-personalisation", qs, checks).questionRows.find((q) => q.id === old.id).history.length, 2, "its history is kept");
  // Reactivated by a person: never retired again.
  stubDb.state.visibilityQuestions[old.id].active = true;
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
  assert.ok(core.AI_ENGINES.length * 81 + 81 <= core.VIS_LIMITS.rows, "a whole run fits one call");
});

await test("more engines: a chatgpt row has its own head-to-head line and trend and changes nothing of Google's AI answer", async () => {
  stubDb = everyStep();
  const rds = async () => (await summaryOf("retail-digital-signage"))[0];
  const google = (g) => ({ ranked: g.ranked, named: g.named, cited: g.cited, trend: g.trend, targetToBeat: g.targetToBeat, targetQuestions: g.targetQuestions, competitors: g.competitors, ranking: g.ranking, namedInstead: g.namedInstead, engine: g.engines[0] });
  const before = await rds();
  assert.deepStrictEqual(before.engines.map((e) => [e.surface, e.name, e.latestRun]), [["google-ai-overview", "Google AI Overview", "2026-12-15"], ["chatgpt", "ChatGPT", null], ["perplexity", "Perplexity", null], ["copilot", "Copilot", null]]);
  assert.deepStrictEqual([before.engines[1].named.of, before.engines[1].trend, before.engines[1].vendorRuns], [0, [], []], "no rows, no figures");
  const gpt = (i, named, otherVendors) => ({ questionId: `retail-digital-signage-0${i}`, surface: "chatgpt", route: "api", model: "gpt", named, cited: false, otherVendors });
  const r = body(await tools.record_visibility_check.run({ runDate: "2026-12-15", rows: [gpt(1, true, ["Yodeck", "Broadsign"]), gpt(2, true, ["Yodeck"]), gpt(3, false, ["Yodeck", "Somebody New"])] }, editor));
  assert.strictEqual(r.created, 3);
  const after = await rds();
  assert.deepStrictEqual(google(after), google(before), "every Google figure is as it was");
  const line = (s) => after.headToHead.surfaces.find((x) => x.surface === s);
  assert.deepStrictEqual([line("chatgpt").brandNamed, line("chatgpt").answers, line("chatgpt").competitors.yodeck, line("chatgpt").competitors.broadsign], [2, 3, 3, 1]);
  assert.deepStrictEqual(line("google-ai-overview"), before.headToHead.surfaces.find((x) => x.surface === "google-ai-overview"));
  const e = after.engines.find((x) => x.surface === "chatgpt");
  assert.deepStrictEqual([e.latestRun, e.named.n, e.named.of, e.named.share, e.trend, e.vendorRuns[0].ph, e.vendorRuns[0].yodeck], ["2026-12-15", 2, 3, 66.7, [{ week: "2026-12-14", named: 66.7, cited: 0 }], { n: 2, share: 66.7 }, { n: 3, share: 100 }]);
  // A later run on ChatGPT alone gives Google no new run either.
  await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [gpt(1, false, [])] }, editor);
  assert.deepStrictEqual(google(await rds()), google(before));
  // An engine outside the five is still its own.
  await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [{ ...gpt(1, true, []), surface: "another-engine" }] }, editor);
  assert.deepStrictEqual((await rds()).engines.map((x) => x.surface), [...core.AI_ENGINES, "another-engine"]);
});

await test("rank beyond page one: 14 is stored and reads Page 2, is not ranked and stays a content gap; source labels are kept beside the domains", async () => {
  stubDb = everyStep();
  const id = "retail-digital-signage-01";
  await ensureVisibilitySeed(stubDb);
  const [before] = await summaryOf("retail-digital-signage");
  const web = core.DEC15_QUESTIONS.filter((q) => q.industry === "retail-digital-signage").map((q) => ({ questionId: q.id, surface: "web-search", siteRank: q.id === id ? 14 : "none" }));
  await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: web.concat([{ questionId: id, surface: "google-ai-overview", named: false, cited: false, citedSources: ["https://www.yodeck.com/x"], sourceLabels: ["Digital Signage Today", " digital signage today", "", "Capterra"] }]) }, editor);
  assert.strictEqual(stubDb.state.visibilityChecks[`2026-12-22_web-search_${id}`].siteRank, 14);
  assert.deepStrictEqual(stubDb.state.visibilityChecks[`2026-12-22_google-ai-overview_${id}`].sourceLabels, ["Digital Signage Today", "Capterra"]);
  assert.deepStrictEqual(stubDb.state.visibilityChecks[`2026-12-22_web-search_${id}`].sourceLabels, [], "none by default");
  const [g] = await summaryOf("retail-digital-signage");
  assert.deepStrictEqual([g.ranked.n, g.ranked.of, g.ranked.share], [0, 5, before.ranked.share], "not in the top 10");
  const gap = g.absentQuestions.find((q) => q.id === id);
  assert.strictEqual(gap.latest.find((r) => r.surface === "web-search").siteRank, 14);
  const ai = gap.latest.find((r) => r.surface === "google-ai-overview");
  assert.deepStrictEqual([ai.citedSources, ai.sourceLabels], [["yodeck.com"], ["Digital Signage Today", "Capterra"]]);
  assert.deepStrictEqual([10, 11, 14, 20, 21, 0].map((n) => core.rankText(core.normaliseCheck("x", { siteRank: n }))), ["#10", "Page 2 (#11)", "Page 2 (#14)", "Page 2 (#20)", "", ""]);
  assert.deepStrictEqual([1, 10, 11, "none", null].map(core.isTop10), [true, true, false, false, false]);
  assert.strictEqual(core.runShares([{ questionId: "a", siteRank: 11 }, { questionId: "b", siteRank: 10 }]).ranked.n, 1);
});

await test("not checked means not checked on Google: a ChatGPT-only run leaves the count and the list as they were", async () => {
  stubDb = everyStep();
  await ensureVisibilitySeed(stubDb);
  const lists = async () => (await summaryOf()).map((g) => ({ unchecked: g.uncheckedQuestions, absent: g.absentQuestions.map((q) => q.id) }));
  const counts = () => { const { questions, checks } = fromStore(stubDb); return core.buildVisibility(questions, checks, "").industries.map((g) => g.uncheckedCount); };
  const before = await lists(), n0 = counts();
  assert.ok(n0.every((x) => x > 0));
  assert.deepStrictEqual(before.map((g) => g.unchecked.length), n0);
  const { questions } = body(await tools.list_visibility_questions.run({}, editor));
  const r = body(await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: questions.map((q, i) => ({ questionId: q.id, surface: "chatgpt", route: "site-signed-out", named: i % 2 === 0, cited: false })) }, editor));
  assert.strictEqual(r.created, 76);
  assert.deepStrictEqual(await lists(), before, "neither a check, nor a gap opened or closed");
  assert.deepStrictEqual(counts(), n0);
  // One Google row is a check.
  const id = before[0].unchecked[0].id;
  await tools.record_visibility_check.run({ runDate: "2026-12-22", rows: [{ questionId: id, surface: "web-search", siteRank: 3 }] }, editor);
  assert.deepStrictEqual([counts()[0], (await lists())[0].unchecked.some((q) => q.id === id)], [n0[0] - 1, false]);
});

await test("content gaps are Google's only: ChatGPT naming PH closes none, and ChatGPT alone not naming it makes none", () => {
  const c = (surface, more) => core.normaliseCheck(surface, { runDate: "2026-12-22", surface, questionId: "a", industry: "retail-media", ...more });
  const google = c("google-ai-overview", { named: false, cited: false });
  assert.strictEqual(core.isAbsent([google, c("chatgpt", { named: true, cited: true })]), true);
  assert.strictEqual(core.isAbsent([c("chatgpt", { named: false, cited: false })]), false);
  assert.strictEqual(core.isAbsent([google, c("web-search", { siteRank: 4 })]), false);
});

await test("a web results row is Google's whatever its named holds, and never an engine of its own", () => {
  const q = core.normaliseQuestion("a", { industry: "retail-media", text: "A", active: true });
  for (const surface of ["web-search", "google-web"]) for (const named of [false, true, null]) {
    const c = core.normaliseCheck("x", { runDate: "2026-12-22", surface, questionId: "a", industry: "retail-media", siteRank: 4, named });
    const s = core.industrySummary("retail-media", [q], [c]);
    assert.deepStrictEqual([core.isGoogleRow(c), s.uncheckedCount, s.questionRows[0].absent, s.engines.map((e) => e.surface)], [true, 0, false, core.AI_ENGINES], `${surface} ${named}`);
  }
  assert.strictEqual(core.isGoogleRow({ surface: "chatgpt", named: null }), false);
});

await test("the docs and tool descriptions cover the engines, page 2 and source labels", () => {
  const read = (f) => fs.readFileSync(path.join(here, "..", f), "utf8");
  for (const f of ["REQUIREMENTS.md", "MCP.md", "ROUTINE_INSTRUCTIONS.md"]) for (const word of [...core.AI_ENGINES, "sourceLabels", "page 2"]) assert.ok(read(f).includes(word), `${f}: ${word}`);
  const d = tools.record_visibility_check.description;
  for (const word of ["chatgpt, perplexity, copilot", "sourceLabels", "page 2", "never recorded under its name"]) assert.ok(d.includes(word), word);
  assert.match(tools.get_visibility_summary.description, /never mixed across engines/);
  assert.match(tools.get_visibility_summary.description, /absent on Google \(absentQuestions.*not checked on Google yet \(uncheckedQuestions/);
  for (const f of ["REQUIREMENTS.md", "MCP.md"]) assert.match(read(f), /not checked on\s+Google/, f);
});

await test("recording a check keeps the groups whose gap widened on the weekly check's record, and a not shown row widens nothing", async () => {
  const db = (stubDb = fakeDb());
  const ids = [1, 2, 3, 4, 5].map((i) => `retail-media-0${i}`);
  await tools.list_visibility_questions.run({}, editor);
  const send = (runDate, rows) => tools.record_visibility_check.run({ runDate, rows: rows.map((r) => ({ surface: "google-ai-overview", ...r })) }, editor);
  const run = (leaders) => ids.map((questionId, i) => ({ questionId, named: false, cited: false, otherVendors: i < leaders ? ["Broadsign"] : [] }));
  for (const id of Object.keys(db.state.visibilityChecks)) delete db.state.visibilityChecks[id];
  assert.ok(!(await send("2026-12-28", run(1))).isError, "with no series record yet it still records");
  db.state.scheduleSeries = { "weekly-visibility": { kind: "visibility" } };
  await send("2027-01-04", run(1).slice(0, 4).concat([{ questionId: ids[4], state: "not-shown" }]));
  assert.strictEqual(db.state.visibilityChecks[`2027-01-04_google-ai-overview_${ids[4]}`].state, "not-shown");
  assert.deepStrictEqual(db.state.scheduleSeries["weekly-visibility"].gapAlerts.groups, []);
  await send("2027-01-11", run(3));
  assert.deepStrictEqual(db.state.scheduleSeries["weekly-visibility"].gapAlerts.groups.map((g) => [g.slug, g.lost]), [["retail-media", [ids[1], ids[2]]]]);
});
// ── A check a day, and how each answer was read (ticket JxluuzDsK8nwNt897Cnh, 27 Dec 2026) ──
const rmRow = (runDate, surface, questionId, more = {}) => core.normaliseCheck(core.checkId(runDate, surface, questionId, more.route), { runDate, surface, questionId, industry: "retail-media", named: false, cited: false, otherVendors: [], ...more });
const rmQ = (id) => core.normaliseQuestion(id, { industry: "retail-media", text: id, active: true, order: 1 });
const engineOfKey = (s, key) => s.engines.find((e) => e.key === key);

await test("routes: the 27 Dec 2026 rows are told how they were read, once, and no other row is touched", async () => {
  stubDb = fakeDb({ fresh: true, all: true, fusion: true, focus: true, omni: true, coverage: true });
  await ensureVisibilitySeed(stubDb);
  const old = (surface, over = {}) => { stubDb.state.visibilityChecks[`2026-12-27_${surface}_retail-media-01`] = { runDate: "2026-12-27", surface, questionId: "retail-media-01", industry: "retail-media", named: false, cited: false, otherVendors: [], ...over }; };
  for (const s of ["chatgpt", "perplexity", "copilot", "google-ai-overview", "google-web"]) old(s);
  stubDb.state.visibilityChecks["2026-12-28_chatgpt_retail-media-01"] = { ...stubDb.state.visibilityChecks["2026-12-27_chatgpt_retail-media-01"], runDate: "2026-12-28" };
  const before = JSON.parse(JSON.stringify(stubDb.state.visibilityChecks));
  // Read right even before the step has run.
  assert.deepStrictEqual(["chatgpt", "perplexity", "copilot"].map((s) => core.normaliseCheck("x", before[`2026-12-27_${s}_retail-media-01`]).route), ["site-signed-out", "site-signed-in", "site-signed-in"]);
  delete stubDb.state.consoleConfig[ROUTES_MARKER];
  const r = await ensureVisibilitySeed(stubDb);
  assert.deepStrictEqual([r.steps, r.routed, r.questions, r.checks], [[ROUTES_MARKER], 3, 0, 0]);
  const now = stubDb.state.visibilityChecks;
  assert.deepStrictEqual(["chatgpt", "perplexity", "copilot"].map((s) => now[`2026-12-27_${s}_retail-media-01`].route), ["site-signed-out", "site-signed-in", "site-signed-in"]);
  for (const id of Object.keys(before)) if (!/^2026-12-27_(chatgpt|perplexity|copilot)_/.test(id)) assert.deepStrictEqual(now[id], before[id], id);
  assert.deepStrictEqual(await ensureVisibilitySeed(stubDb), { seeded: false });
});

await test("routes: an API reading and a website reading of one engine are two trends, on one day too, and neither replaces the other", async () => {
  stubDb = everyStep();
  const gpt = (route, named, more = {}) => ({ questionId: "retail-media-01", surface: "chatgpt", route, named, cited: false, ...more });
  const site = body(await tools.record_visibility_check.run({ runDate: "2026-12-27", rows: [gpt("site-signed-out", false)] }, editor));
  const api = body(await tools.record_visibility_check.run({ runDate: "2026-12-27", rows: [gpt("api", true, { model: "gpt-x" })] }, editor));
  assert.deepStrictEqual([site.created, api.created, api.replaced], [1, 1, 0]);
  assert.strictEqual(body(await tools.record_visibility_check.run({ runDate: "2026-12-27", rows: [gpt("api", true, { model: "gpt-x" })] }, editor)).replaced, 1, "sent again: replaced");
  await tools.record_visibility_check.run({ runDate: "2026-12-28", rows: [gpt("api", true, { model: "gpt-y" })] }, editor);
  const [rm] = await summaryOf("retail-media");
  const of = (route) => rm.engines.find((e) => e.surface === "chatgpt" && e.route === route);
  assert.deepStrictEqual([of("api").daily.map((d) => [d.date, d.named]), of("api").model, of("api").setUp, of("site-signed-out").daily.map((d) => [d.date, d.named])], [[["2026-12-27", 100], ["2026-12-28", 100]], "gpt-y", true, [["2026-12-27", 0]]]);
  const day = rm.headToHead.history.find((x) => x.runDate === "2026-12-27").surfaces.filter((x) => x.surface === "chatgpt");
  assert.deepStrictEqual(day.map((x) => [x.route, x.answers, x.brandNamed]), [["api", 1, 1], ["site-signed-out", 1, 0]], "never one count");
  const { questions, checks } = fromStore(stubDb);
  const row = core.industrySummary("retail-media", questions, checks).questionRows.find((q) => q.id === "retail-media-01");
  assert.deepStrictEqual([row.latest.find((x) => x.surface === "chatgpt").route, row.history.filter((x) => x.surface === "chatgpt").length], ["api", 3]);
});

await test("engines not set up say why and have no figures; Copilot has no official route", () => {
  const s = core.industrySummary("retail-media", [rmQ("a")], [rmRow("2026-12-24", "google-ai-overview", "a", { named: true }), rmRow("2026-12-27", "copilot", "a")]);
  assert.deepStrictEqual(s.engines.map((e) => [e.key, e.setUp, e.note, e.latestRun]), [
    ["google-ai-overview|site-signed-out", true, "", "2026-12-24"], ["chatgpt|api", false, NOT_SET_UP, null], ["perplexity|api", false, NOT_SET_UP, null],
    ["copilot|", false, "Not set up: no official route", null], ["copilot|site-signed-in", true, "", "2026-12-27"]]);
  assert.deepStrictEqual([s.latest.named.n, s.latest.named.of, s.latest.named.date], [1, 1, "2026-12-24"], "the headline is Google's alone");
});

await test("Gemini is retired: not an engine, no new row, and its stored rows change no figure and appear nowhere", async () => {
  assert.ok(!core.AI_ENGINES.includes("gemini") && !core.KNOWN_SURFACES.includes("gemini"));
  assert.strictEqual(core.surfaceLabel("gemini"), "Gemini", "a stored row still has its name");
  const rows = [rmRow("2026-12-24", "google-ai-overview", "a", { otherVendors: ["Broadsign"] })];
  // Also one with nothing said about naming, which must not read as a Google row.
  const gemini = [rmRow("2026-12-26", "gemini", "a", { named: true, otherVendors: ["Only Gemini"] }), rmRow("2026-12-26", "gemini", "b", { named: null, cited: null, siteRank: 1 })];
  assert.deepStrictEqual(core.industrySummary("retail-media", [rmQ("a"), rmQ("b")], [...rows, ...gemini]), core.industrySummary("retail-media", [rmQ("a"), rmQ("b")], rows));
  assert.strictEqual(core.normaliseCheck("x", gemini[0]).surface, "gemini", "and still reads");
  stubDb = everyStep();
  const r = await tools.record_visibility_check.run({ runDate: "2026-12-27", rows: [{ questionId: "retail-media-01", surface: "gemini", route: "api", model: "g", named: false }] }, editor);
  assert.ok(r.isError); assert.match(r.content[0].text, /Gemini is no longer checked/);
  for (const t of Object.values(tools)) assert.ok(!/\bgemini and\b|gemini, copilot/.test(t.description), t.name);
});

await test("record_visibility_check: the route is required beside Google, an API row names its model, and Perplexity's website never gives a false cited from what shows", () => {
  const known = new Map([["a", rmQ("a")]]);
  const send = (r) => core.checkRowsFromInput({ runDate: "2026-12-28", rows: [{ questionId: "a", ...r }] }, known);
  assert.match(send({ surface: "chatgpt", named: true }).errors[0], /route is required for chatgpt/);
  assert.match(send({ surface: "chatgpt", route: "browser", named: true }).errors[0], /route is one of api, site-signed-out, site-signed-in/);
  assert.match(send({ surface: "chatgpt", route: "api", named: true }).errors[0], /model is required for an API reading/);
  assert.match(send({ surface: "chatgpt", route: "site-signed-out", model: "m", named: true }).errors[0], /model is for an API reading only/);
  assert.match(send({ surface: "google-web", route: "api", siteRank: 3 }).errors[0], /read on Google signed out/);
  assert.strictEqual(send({ surface: "google-web", siteRank: 3 }).rows[0].route, "site-signed-out");
  const px = (more) => send({ surface: "perplexity", named: false, ...more });
  assert.match(px({ route: "site-signed-in", cited: false }).errors[0], /hides part of its source list/);
  assert.match(px({ route: "site-signed-in", cited: false, sourcesRead: "visible" }).errors[0], /hides part/);
  assert.deepStrictEqual([px({ route: "site-signed-in", cited: false, sourcesRead: "all" }).rows[0].cited, px({ route: "site-signed-in" }).rows[0].cited, px({ route: "site-signed-in", cited: true }).rows[0].cited], [false, null, true]);
  const api = px({ route: "api", model: "sonar", cited: false }).rows[0];
  assert.deepStrictEqual([api.cited, api.model, api.id], [false, "sonar", "2026-12-28_perplexity_a_api"], "the API's reply has the whole list");
});

await test("windows are days: 28 daily runs or 4 weekly ones, the gap against 7 days earlier, and the older runs read as they did", () => {
  const ids = ["q1", "q2", "q3", "q4", "q5"], days = Array.from({ length: 40 }, (_, i) => core.addDays("2026-12-01", i));
  // Yodeck in every answer for the first 12 days, then in none; PH named on q1 from day 33 on.
  const rows = days.flatMap((d, n) => ids.map((q, i) => aiRow(d, q, n < 12 ? ["Yodeck"] : [], i === 0 && n >= 33)));
  const t = core.targetToBeat("retail-digital-signage", rows);
  assert.deepStrictEqual([t.runs.length, t.window, t.leader.n, t.ph], [28, { days: 28, from: "2026-12-13", to: "2027-01-09" }, 0, { n: 7, of: 140, share: 5 }]);
  assert.strictEqual(t.previousGap, 25, "28 days to 2 Jan: Yodeck in 7 of them");
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", rows)), [], "four daily runs would have dropped it after four days");
  assert.deepStrictEqual(added(core.trackedVendors("retail-digital-signage", rows, "2027-01-05")), ["Yodeck"], "12 Dec is still inside the 28 days to 8 Jan");
  // A run a week: the last four, as before.
  const weekly = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"].flatMap((d) => runOf(d, [["Yodeck"], [], [], [], []]));
  assert.deepStrictEqual(core.targetToBeat("retail-digital-signage", weekly).runs, ["2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"]);
});

await test("the daily trend: a point a day with the 7-day average beside it, the weekly trend unchanged; the summary lists 35 days of runs", async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ["a", "b"].map((q) => rmRow(core.addDays("2026-12-01", i), "google-ai-overview", q, { named: q === "a" && i % 2 === 0 }))).flat();
  const s = core.industrySummary("retail-media", [rmQ("a"), rmQ("b")], rows);
  assert.strictEqual(s.daily.length, 50);
  assert.deepStrictEqual([s.daily[0].named, s.daily[1].named, s.daily[1].average.named, s.daily[7].average.named], [50, 0, 25, 21.4]);
  assert.strictEqual(s.trend.length, 8, "one point a week, as it was");
  const [g] = core.visibilitySummary([rmQ("a"), rmQ("b")], rows, "retail-media");
  assert.deepStrictEqual([g.daily.length, g.headToHead.history.length, g.engines[0].daily.length, g.engines[0].vendorRuns.length, g.trend.length], [35, 35, 35, 35, 8]);
});

await test("a year of daily checks is worked out in a moment", () => {
  const qs = Array.from({ length: 22 }, (_, i) => rmQ(`q${i}`)), names = ["Broadsign", "Kevel", "Topsort", "Koddi", "Criteo", "Mirakl Ads", "Yodeck", "Zed"];
  const rows = Array.from({ length: 365 }, (_, d) => qs.map((q, i) => rmRow(core.addDays("2026-01-01", d), "google-ai-overview", q.id, { otherVendors: names.filter((_, k) => (d + i + k) % 3 === 0) }))).flat();
  const at = Date.now();
  const s = core.industrySummary("retail-media", qs, rows);
  assert.strictEqual(s.runs.length, 365);
  assert.ok(Date.now() - at < 5000, `${Date.now() - at} ms`);
});

await test("set_visibility_check_schedule: every day overnight, a daytime refused, back to weeks; the fixes keep a weekday of their own", async () => {
  stubDb = everyStep();
  const admin1 = { email: "admin@ph.example", role: "admin", scopes: ["board.read", "board.write"] };
  const set = async (a) => tools.set_visibility_check_schedule.run(a, admin1);
  const daily = body(await set({ cadence: "daily" }));
  assert.deepStrictEqual([daily.cadence, daily.time, daily.weekday, daily.everyWeeks, daily.runs, daily.timeZone], ["daily", "00:30", null, null, "Every day, 12:30 am, Sydney time", "Australia/Sydney"]);
  assert.deepStrictEqual(stubDb.state.scheduleSeries["weekly-visibility"].frequency, { every: 1, weekday: "monday", time: "00:30", unit: "day" });
  assert.strictEqual(daily.answerEngineFixes.runs, "Mondays, 9:00 am, Sydney time", "the fixes stay weekly");
  assert.strictEqual(body(await set({ time: "03:15" })).runs, "Every day, 3:15 am, Sydney time");
  for (const bad of [{ time: "09:00" }, { cadence: "daily", weekday: "monday" }, { cadence: "daily", everyWeeks: 1 }, { cadence: "hourly" }, { fixesWeekday: "someday" }]) assert.ok((await set(bad)).isError, JSON.stringify(bad));
  assert.match((await set({ time: "09:00" })).content[0].text, /runs overnight: pick a time from 12:00 am to 4:59 am, Sydney time\. Nothing was changed/);
  const weekly = body(await set({ cadence: "weekly" }));
  assert.deepStrictEqual([weekly.cadence, weekly.weekday, weekly.time, weekly.everyWeeks], ["weekly", "monday", "06:40", 1]);
  await set({ cadence: "daily" });
  assert.strictEqual(body(await set({ everyWeeks: 2, weekday: "friday", time: "08:00" })).runs, "Every 2 weeks on Friday, 8:00 am, Sydney time", "naming weeks goes back to weeks");
});

console.log(`visibility: ${n} passed`);
