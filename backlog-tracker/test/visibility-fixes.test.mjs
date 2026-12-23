// Did the fixes work, and the gap to the leader week on week (ticket VKGPBGfTuJgegLosCpiE):
// public/js/visibility-fixes.js, an AI answer that did not show, a ticket's target questions, and
// what Needs attention lists. Run with:  node test/visibility-fixes.test.mjs
import assert from "node:assert";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../public/js/visibility-core.js";
import * as fx from "../public/js/visibility-fixes.js";
import { gridRows } from "../public/js/visibility-view-core.js";
import { gapAttention } from "../public/js/card-state.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let n = 0;
function test(name, fn) { fn(); n++; console.log(`  ok  ${name}`); }

const q = (id, over = {}) => core.normaliseQuestion(id, { industry: core.VIS_GROUPS.find((g) => id.startsWith(`${g}-`)), text: `About ${id}`, active: true, order: Number(id.slice(-2)), ...over });
const row = (runDate, surface, id, over = {}) => core.normaliseCheck(core.checkId(runDate, surface, id), { runDate, surface, questionId: id, industry: q(id).industry, question: id, ...over });
const ai = (d, id, vendors, named = false, cited = false) => row(d, "google-ai-overview", id, { named, cited, otherVendors: vendors });
const web = (d, id, siteRank) => row(d, "web-search", id, { siteRank });
const hidden = (d, id) => row(d, "google-ai-overview", id, { state: "not-shown" });
const Q = "retail-media-11";
const fix = (over = {}) => core.workFromItems([{ id: "f1", title: "Alternatives pages", projectId: "web", status: "published-live", mergedAt: "2026-12-28T01:00:00Z", targetQuestionIds: [Q], ...over }]);
const one = (checks, work = fix()) => fx.fixResults([q(Q)], checks, work)[0];

test("functions/visibility-fixes.js is the generated copy of public/js/visibility-fixes.js", () => {
  execFileSync(process.execPath, [path.join(here, "visibility-fixes-copy.mjs")], { stdio: "pipe" });
  assert.deepStrictEqual(Object.keys(require("../functions/visibility-fixes.js")).sort(), Object.keys(fx).sort());
});
test("target questions: a ticket with only the field, only an \"Aimed at:\" line, or both; any title; once each", () => {
  const [w] = core.workFromItems([{ id: "a", title: "Alternatives pages", status: "backlog", desc: "Aimed at: Broadsign · retail-media-11", targetQuestionIds: ["retail-media-11", " retail-media-20 ", "bad id!", "retail-media-20"] }]);
  assert.deepStrictEqual(w.aimedAt, [{ competitors: ["Broadsign"], questions: ["retail-media-11"] }, { competitors: [], questions: ["retail-media-20"] }]);
  assert.deepStrictEqual(core.workTargets(w), ["retail-media-11", "retail-media-20"]);
  assert.deepStrictEqual(w.groups, ["retail-media"], "the group its targets are in");
  assert.deepStrictEqual(core.workTargets(core.workFromItems([{ id: "b", title: "SEO: a page", desc: "Aimed at: Broadsign · retail-media-11" }])[0]), ["retail-media-11"]);
  assert.strictEqual(core.workFromItems([{ id: "c", title: "Alternatives pages", desc: "Aimed at: Broadsign · retail-media-11" }]).length, 0, "without the field its title still decides");
  assert.strictEqual(core.workFromItems([{ id: "d", title: "Answer Engine fixes: week of 28 Dec 2026" }]).length, 1);
  assert.deepStrictEqual(core.targetIdsOf("retail-media-1, retail-media-2\nretail-media-1"), ["retail-media-1", "retail-media-2"]);
  assert.deepStrictEqual([core.targetIdsOf(null), core.targetIdsOf([1, {}])], [[], []]);
});
test("the day a fix went live is its Sydney day, so that morning's check is before it", () => {
  // 6:40 am and 10:30 am on 28 Dec in Sydney are both 27 Dec in UTC.
  const [w] = fix({ mergedAt: "2026-12-27T23:30:00Z" });
  assert.deepStrictEqual([w.liveDate, w.liveOn], ["2026-12-27", "2026-12-28"]);
  const r = one([ai("2026-12-28", Q, ["Broadsign"])], [w]);
  assert.deepStrictEqual([r.before.date, r.after, r.verdict], ["2026-12-28", null, "waiting"]);
});
test("before and after: the last check before, the first after and the latest, with rank, named, cited and the leader", () => {
  const r = one([ai("2026-12-15", Q, ["Kevel"]), ai("2026-12-23", Q, ["Criteo", "Broadsign", "Kevel"]), web("2026-12-23", Q, "none"), ai("2027-01-04", Q, ["Broadsign"], true, true), web("2027-01-04", Q, 6), ai("2027-01-11", Q, ["Broadsign"], true, true), web("2027-01-11", Q, 3)]);
  assert.deepStrictEqual([r.before.date, r.before.rank, r.before.named, r.before.cited, r.before.leader], ["2026-12-23", "none", false, false, "Broadsign"], "Criteo is never a leader");
  assert.deepStrictEqual([r.after.date, r.after.rank, r.after.named, r.latest.date, r.latest.rank, r.checks], ["2027-01-04", 6, true, "2027-01-11", 3, 2]);
  assert.strictEqual(r.verdict, "better");
  assert.strictEqual(fx.snapshotText(r.before), "Not in top 10, not named, not cited, leader Broadsign");
  assert.deepStrictEqual(r.fix, { id: "f1", title: "Alternatives pages" });
});
test("not moved: once is not yet, twice needs another approach; anything that moved, or an answer naming us, does not", () => {
  const B = ["Broadsign"], base = [ai("2026-12-23", Q, B), web("2026-12-23", Q, "none")];
  const wk1 = [ai("2027-01-04", Q, B), web("2027-01-04", Q, "none")], wk2 = [ai("2027-01-11", Q, B), web("2027-01-11", Q, "none")];
  assert.strictEqual(one([...base, ...wk1]).verdict, "same");
  assert.strictEqual(one([...base, ...wk1, ...wk2]).verdict, "another-approach");
  assert.strictEqual(one([...base, ...wk1, hidden("2027-01-11", Q)]).verdict, "same", "an answer that did not show is not a check of it");
  assert.strictEqual(one([...base, ...wk1, ai("2027-01-11", Q, B), web("2027-01-11", Q, 9)]).verdict, "better", "the rank moved");
  assert.strictEqual(one([...base, ...wk1, ai("2027-01-11", Q, ["Kevel"])]).verdict, "changed", "the leader changed");
  assert.strictEqual(one([...base, ai("2027-01-04", Q, B, true), ...wk2]).verdict, "same", "it had moved in between");
  assert.strictEqual(one([ai("2026-12-23", Q, B, true, true), ai("2027-01-04", Q, B, true, true), ai("2027-01-11", Q, B, true, true)]).verdict, "same", "still named is not a failed fix");
  assert.strictEqual(one([ai("2026-12-23", Q, B, true), ai("2027-01-04", Q, B)]).verdict, "worse");
  // Never checked before the fix: the first check since stands in, and two more must be the same.
  assert.strictEqual(one([...wk1, ...wk2]).verdict, "same");
  assert.strictEqual(one([...wk1, ...wk2, ai("2027-01-18", Q, B)]).verdict, "another-approach");
});
test("a second fix starts the count again; a fix not live, an inactive question and one no ticket targets are left out", () => {
  const checks = [ai("2026-12-23", Q, ["Broadsign"]), ai("2027-01-04", Q, ["Broadsign"]), ai("2027-01-11", Q, ["Broadsign"]), ai("2027-01-18", Q, ["Broadsign"])];
  const again = core.workFromItems([{ id: "f2", title: "SEO: again", status: "archived", mergedAt: "2027-01-12T00:00:00Z", targetQuestionIds: [Q] }]);
  const r = one(checks, [...fix(), ...again]);
  assert.deepStrictEqual([r.fix.id, r.before.date, r.verdict], ["f2", "2027-01-11", "same"]);
  assert.deepStrictEqual(fx.fixResults([q(Q)], checks, fix({ status: "ready-to-publish" })), []);
  assert.deepStrictEqual(fx.fixResults([q(Q, { active: false }), q("retail-media-12")], checks, fix()), []);
});

const five = [1, 2, 3, 4, 5].map((i) => q(`retail-media-0${i}`));
const run = (d, leaders, named = 0) => five.map((x, i) => ai(d, x.id, i < leaders ? ["Broadsign"] : [], i >= 5 - named));
test("the gap week on week: widened names the questions lost, and Needs attention lists the group", () => {
  const checks = [...run("2026-12-21", 1, 1), ...run("2026-12-28", 3, 0)];
  const [g] = fx.gapReport(five, checks);
  assert.deepStrictEqual([g.leaders.map((k) => k.name), g.gap, g.previousGap, g.widened], [["Broadsign"], 30, 0, true]);
  assert.deepStrictEqual(g.lost.map((x) => x.id), ["retail-media-02", "retail-media-03", "retail-media-05"], "newly named without us, or no longer named");
  assert.strictEqual(fx.gapLine(g), "Broadsign 40%, Personalisation Hub 10%: 30 pts behind (Level at the last check)");
  const alerts = fx.gapAlerts(five, checks);
  assert.deepStrictEqual(alerts.map((a) => [a.slug, a.title, a.line]), [["retail-media", "Retail media: the gap to Broadsign widened", "30 pts behind, was Level. Questions lost: retail-media-02, retail-media-03, retail-media-05"]]);
  const at = Date.parse("2026-12-28T00:00:00Z");
  const [e] = gapAttention({ gapAlerts: { at: new Date(at), groups: alerts } }, at + 3600e3);
  assert.deepStrictEqual([e.kind, e.id, e.line, e.ageMs, e.action], ["visibility", "retail-media", alerts[0].line, 3600e3, "open"]);
  assert.deepStrictEqual([gapAttention(null), gapAttention({}), gapAttention({ gapAlerts: { groups: [] } })], [[], [], []]);
});
test("a gap that closes or stays, and a first check, list nothing", () => {
  assert.deepStrictEqual(fx.gapAlerts(five, [...run("2026-12-21", 3), ...run("2026-12-28", 1, 1)]), []);
  assert.deepStrictEqual(fx.gapAlerts(five, [...run("2026-12-21", 3), ...run("2026-12-28", 3)]), []);
  assert.deepStrictEqual(fx.gapAlerts(five, run("2026-12-21", 3)), []);
  assert.deepStrictEqual(fx.gapReport(five, []), []);
});
test("not shown: in no share and no gap, not absent, not unchecked, and shown as its own state", () => {
  const before = run("2026-12-21", 3), rows = [...before, ...five.map((x) => hidden("2026-12-28", x.id))];
  assert.deepStrictEqual(fx.gapReport(five, rows)[0], fx.gapReport(five, before)[0], "nothing moved");
  // One of five not shown, the rest unchanged: the share moves, the gap does not count as wider.
  const four = [...before, ...run("2026-12-28", 3).filter((r) => r.questionId !== "retail-media-05"), hidden("2026-12-28", "retail-media-05")];
  const [g] = fx.gapReport(five, four);
  assert.ok(g.gap > g.previousGap, "fewer answers");
  assert.deepStrictEqual([g.widened, fx.gapAlerts(five, four)], [false, []]);
  const s = core.visibilitySummary(five, rows, "retail-media")[0], was = core.visibilitySummary(five, before, "retail-media")[0];
  assert.deepStrictEqual([s.named, s.cited, s.targetToBeat], [was.named, was.cited, was.targetToBeat]);
  assert.strictEqual(s.headToHead.surfaces.reduce((a, c) => a + c.answers, 0), 0, "no answer counted in the last run");
  assert.deepStrictEqual([s.notShownQuestions.length, s.uncheckedQuestions.length], [5, 0]);
  const only = core.buildVisibility([q(Q)], [hidden("2026-12-28", Q)], "retail-media").industries;
  assert.strictEqual(only[0].questionRows[0].absent, false);
  const [r] = gridRows(only);
  assert.deepStrictEqual([r.ph, r.winner, r.phState, r.lastChecked, r.losing], ["Not shown", "Not shown", "not-shown", "2026-12-28", false]);
  const [old] = gridRows(core.buildVisibility([q(Q)], [ai("2026-12-21", Q, ["Broadsign"]), hidden("2026-12-28", Q)], "retail-media").industries);
  assert.deepStrictEqual([old.ph, old.winner, old.answerDate], ["Not shown", "Broadsign", "2026-12-21"], "the last answer that showed still scores");
  const [none] = gridRows(core.buildVisibility([q(Q)], [], "retail-media").industries);
  assert.strictEqual(none.ph, "Not checked");
  assert.strictEqual(core.resultText(hidden("2026-12-28", Q)), "Not shown");
});
test("record_visibility_check takes a not shown row, and only for an AI answer with no result", () => {
  const known = new Map([[Q, q(Q)]]);
  const send = (r) => core.checkRowsFromInput({ runDate: "2026-12-28", rows: [{ questionId: Q, surface: "google-ai-overview", ...r }] }, known);
  const ok = send({ state: "not-shown", notes: "Two loads." });
  assert.deepStrictEqual([ok.errors, ok.rows[0].state, ok.rows[0].named, ok.rows[0].cited], [[], "not-shown", null, null]);
  assert.strictEqual("state" in send({ named: false }).rows[0], false);
  assert.match(send({ state: "not-shown", named: false }).errors[0], /has no siteRank, named/);
  assert.match(send({ state: "not-shown", surface: "web-search" }).errors[0], /is for AI answers/);
  assert.match(send({ state: "hidden" }).errors[0], /state is/);
});
console.log(`visibility fixes: ${n} passed`);
