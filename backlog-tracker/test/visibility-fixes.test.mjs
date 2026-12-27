// Did the fixes work, and the gap to the leader week on week (ticket VKGPBGfTuJgegLosCpiE):
// public/js/visibility-fixes.js, an AI answer that did not show, a ticket's target questions, and
// what Needs attention lists. Run with:  node test/visibility-fixes.test.mjs
import assert from "node:assert";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../public/js/visibility-core.js";
import * as fx from "../public/js/visibility-fixes.js";
import { checkStatus, gridRows } from "../public/js/visibility-view-core.js";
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
// Judged the day after the last check, unless a day is given.
const dayAfter = (checks) => core.addDays(checks.map((r) => r.runDate).sort().pop(), 1);
const one = (checks, work = fix(), today = dayAfter(checks)) => fx.fixResults([q(Q)], checks, work, today)[0];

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
  const [c] = core.workFromItems([{ id: "c", title: "Alternatives pages", desc: "Text\n- **Aimed at:** Broadsign · retail-media-11, retail-media-12" }]);
  assert.deepStrictEqual([c.aimedAt, c.groups], [[{ competitors: ["Broadsign"], questions: ["retail-media-11", "retail-media-12"] }], ["retail-media"]], "only the line, any title");
  for (const desc of ["Aimed at: Broadsign", "Aimed at: <competitor> · <question id>", "Aimed at: Broadsign · some-other-id", "This is aimed at: Broadsign · retail-media-11"]) assert.strictEqual(core.workFromItems([{ id: "e", title: "Alternatives pages", desc }]).length, 0, desc);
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
test("not moved: waiting for 14 days, then another approach; anything that moved, or an answer naming us, does not", () => {
  const B = ["Broadsign"], base = [ai("2026-12-23", Q, B), web("2026-12-23", Q, "none")];
  const wk1 = [ai("2027-01-04", Q, B), web("2027-01-04", Q, "none")], wk2 = [ai("2027-01-11", Q, B), web("2027-01-11", Q, "none")];
  assert.deepStrictEqual([one([...base, ...wk1]).verdict, one([...base, ...wk1]).daysLeft], ["waiting", 6]);
  assert.strictEqual(one([...base, ...wk1], fix(), "2027-01-11").verdict, "waiting", "14 days with one check only");
  assert.strictEqual(one([...base, ...wk1, ...wk2]).verdict, "another-approach");
  assert.strictEqual(one([...base, ...wk1, hidden("2027-01-11", Q)]).verdict, "waiting", "an answer that did not show is not a check of it");
  assert.strictEqual(one([...base, ...wk1, ai("2027-01-11", Q, B), web("2027-01-11", Q, 9)]).verdict, "better", "the rank moved");
  assert.strictEqual(one([...base, ...wk1, ai("2027-01-11", Q, ["Kevel"])]).verdict, "changed", "the leader changed");
  assert.strictEqual(one([...base, ai("2027-01-04", Q, B, true), ...wk2]).verdict, "same", "it had moved in between");
  assert.strictEqual(one([ai("2026-12-23", Q, B, true, true), ai("2027-01-04", Q, B, true, true), ai("2027-01-11", Q, B, true, true)]).verdict, "same", "still named is not a failed fix");
  assert.strictEqual(one([ai("2026-12-23", Q, B, true), ai("2027-01-04", Q, B), ai("2027-01-11", Q, B)]).verdict, "worse");
  // Never checked before the fix: the first week since stands in, and the 14 days start after it.
  assert.strictEqual(one([...wk1, ...wk2, ai("2027-01-18", Q, B)]).verdict, "waiting");
  assert.strictEqual(one([...wk1, ...wk2, ai("2027-01-18", Q, B), ai("2027-01-25", Q, B)]).verdict, "another-approach");
});
const B = ["Broadsign"];
const item = (id, live, over = {}) => ({ id, title: `Fix ${id}`, projectId: "web", status: "published-live", mergedAt: `${live}T01:00:00Z`, targetQuestionIds: [Q], ...over });
const weekly = (id, live) => item(id, live, { title: "Answer Engine fixes: week of 28 Dec 2026", scheduleSeriesId: core.FIXES_SERIES_ID });
const judged = (checks, ...items) => { const r = one(checks, core.workFromItems(items)); return [r.fix.id, r.liveOn, r.again.map((x) => x.id), r.before && r.before.date, r.checks, r.daysLeft, r.verdict]; };
const MON = ["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"];
test("fixes with no movement between them are one chain, counted from the first: another one never starts the count again", () => {
  const flat = (n) => MON.slice(0, n).map((d) => ai(d, Q, B));
  assert.deepStrictEqual(judged(flat(2), weekly("w1", "2026-12-22")), ["w1", "2026-12-22", [], "2026-12-21", 1, 7, "waiting"]);
  assert.deepStrictEqual(judged(flat(2), weekly("w1", "2026-12-22"), weekly("w2", "2026-12-29")), ["w1", "2026-12-22", ["w2"], "2026-12-21", 1, 7, "waiting"]);
  assert.deepStrictEqual(judged(flat(3), weekly("w2", "2026-12-29"), weekly("w1", "2026-12-22")), ["w1", "2026-12-22", ["w2"], "2026-12-21", 2, 0, "another-approach"], "whatever their order in the list");
  assert.deepStrictEqual(judged(flat(3), item("a", "2026-12-22"), item("b", "2026-12-29")), ["a", "2026-12-22", ["b"], "2026-12-21", 2, 0, "another-approach"], "nor does a person's fix before it was marked");
  assert.deepStrictEqual(judged(flat(6), ...MON.slice(0, 5).map((d, i) => weekly(`w${i}`, d.replace(/\d\d$/, (x) => String(Number(x) + 1).padStart(2, "0"))))).slice(-1), ["another-approach"], "a weekly ticket every week");
});
test("a check that moved ends the chain: the next fix is judged from the last check before it", () => {
  const rows = [ai(MON[0], Q, B), ai(MON[1], Q, B, false, true), ai(MON[2], Q, B, false, true)];
  assert.deepStrictEqual(judged(rows, weekly("w1", "2026-12-22")), ["w1", "2026-12-22", [], MON[0], 2, 0, "better"]);
  assert.deepStrictEqual(judged(rows, weekly("w1", "2026-12-22"), weekly("w2", "2026-12-29")), ["w2", "2026-12-29", [], MON[1], 1, 7, "waiting"]);
});
test("needs another approach ends when a check moves, or when a fix that is not a weekly ticket goes live after it was marked", () => {
  const flat = MON.slice(0, 3).map((d) => ai(d, Q, B)), first = weekly("w1", "2026-12-22");
  assert.deepStrictEqual(judged(flat, first, item("p", "2027-01-05", { status: "ready-to-publish", mergedAt: null })).slice(-1), ["another-approach"], "not live yet");
  assert.deepStrictEqual(judged(flat, first, weekly("w2", "2027-01-05")), ["w1", "2026-12-22", ["w2"], MON[0], 2, 0, "another-approach"], "another weekly ticket is no way out");
  assert.deepStrictEqual(judged(flat, first, item("p", "2027-01-05")), ["p", "2027-01-05", [], MON[2], 0, 14, "waiting"], "a new count from that fix");
  const more = [...flat, ai(MON[3], Q, B), ai(MON[4], Q, B)];
  assert.deepStrictEqual(judged(more.slice(0, 4), first, item("p", "2027-01-05")).slice(-2), [7, "waiting"]);
  assert.deepStrictEqual(judged(more, first, item("p", "2027-01-05")).slice(-2), [0, "another-approach"], "and it is marked again");
  assert.deepStrictEqual(judged([...flat, ai(MON[3], Q, ["Kevel"])], first).slice(-1), ["changed"]);
  assert.deepStrictEqual(judged([...flat, ai(MON[3], Q, B, true)], first).slice(-1), ["better"]);
  assert.deepStrictEqual(judged([...flat, ai(MON[3], Q, ["Kevel"]), ai(MON[4], Q, ["Kevel"])], first, weekly("w2", "2027-01-12")), ["w2", "2027-01-12", [], MON[3], 1, 7, "waiting"], "after it moved, a weekly fix is judged on its own");
});
test("Google only, top 10 only: a move to page 2 and another engine's answers change no result; a question with no AI answer is counted by its rank", () => {
  const base = [ai(MON[0], Q, B), web(MON[0], Q, "none"), ai(MON[1], Q, B), web(MON[1], Q, 14), ai(MON[2], Q, B), web(MON[2], Q, 11)];
  assert.strictEqual(judged(base, item("a", "2026-12-22")).pop(), "another-approach");
  assert.strictEqual(judged([...base.slice(0, 5), web(MON[2], Q, 10)], item("a", "2026-12-22")).pop(), "better");
  assert.strictEqual(judged([ai(MON[0], Q, B), web(MON[0], Q, 13), ai(MON[1], Q, B), web(MON[1], Q, "none"), ai(MON[2], Q, B, true), web(MON[2], Q, 12), ai(MON[3], Q, B), web(MON[3], Q, "none")], item("a", "2026-12-22")).pop(), "same", "it had moved in between");
  const gpt = (d) => row(d, "chatgpt", Q, { named: true, cited: true, otherVendors: ["Kevel"] });
  assert.deepStrictEqual(judged([...base, ...MON.slice(0, 5).map(gpt)], item("a", "2026-12-22")), judged(base, item("a", "2026-12-22")));
  assert.deepStrictEqual(fx.gapReport([q(Q)], [...base, gpt(MON[3])]), fx.gapReport([q(Q)], base));
  assert.strictEqual(core.answerNotShown([gpt(MON[2]), hidden(MON[1], Q)]), true, "another engine's answer is not Google's");
  assert.strictEqual(core.answerNotShown([hidden(MON[2], Q), ai(MON[1], Q, B)]), true);
  const ranks = (n) => MON.slice(0, n).map((d) => web(d, Q, 6)).concat(MON.slice(0, n).map((d) => hidden(d, Q)));
  assert.deepStrictEqual([judged(ranks(2), item("a", "2026-12-22")).slice(-2), judged(ranks(3), item("a", "2026-12-22")).slice(-2)], [[7, "waiting"], [0, "another-approach"]]);
});
test("a fix not live, an inactive question and one no ticket targets are left out", () => {
  const checks = [ai("2026-12-23", Q, B), ai("2027-01-04", Q, B)];
  assert.deepStrictEqual(fx.fixResults([q(Q)], checks, fix({ status: "ready-to-publish" })), []);
  assert.deepStrictEqual(fx.fixResults([q(Q, { active: false }), q("retail-media-12")], checks, fix()), []);
});

// ── A check a day (JxluuzDsK8nwNt897Cnh): weeks are compared, never two single days ──
const daysFrom = (from, n) => Array.from({ length: n }, (_, i) => core.addDays(from, i));
test("daily checks: a fix waits for 14 days, then its last 7 days are set against the 7 before it went live", () => {
  // Before: named in 1 of 7 answers. Live 28 Dec. After: named in 4 of the last 7.
  const before = daysFrom("2026-12-22", 7).map((d, i) => ai(d, Q, B, i === 3)), since = (n, named) => daysFrom("2026-12-29", n).map((d, i) => ai(d, Q, B, named(i)));
  const at = (n, named = () => false) => one([...before, ...since(n, named)], fix(), core.addDays("2026-12-28", n));
  assert.deepStrictEqual([at(2, () => true).verdict, at(2).daysLeft, at(13).verdict, at(13).daysLeft], ["waiting", 12, "waiting", 1], "two daily checks are two days, not a result");
  const r = at(14, (i) => i >= 10);
  assert.deepStrictEqual([r.verdict, r.checks, r.before.namedIn, r.after.namedIn, r.latest.namedIn, r.latest.named], ["better", 14, { n: 1, of: 7 }, { n: 0, of: 7 }, { n: 4, of: 7 }, true]);
  assert.strictEqual(fx.snapshotText(r.latest), "rank not checked, named in 4 of 7 answers, cited in 0 of 7, leader Broadsign");
  // One stray answer in a week is not a movement: 1 of 7 before, none or one since.
  assert.deepStrictEqual([at(14).verdict, at(14, (i) => i === 2).verdict], ["another-approach", "another-approach"]);
  assert.strictEqual(at(14, (i) => i < 4).verdict, "same", "the first week had moved");
  // The same 14 days with a check a week: three checks give the same answer.
  const weekly = [before[0], ai("2027-01-04", Q, B), ai("2027-01-11", Q, B)];
  assert.strictEqual(one(weekly, fix(), "2027-01-11").verdict, "another-approach");
});
test("daily checks: the gap is the last 7 days against the 7 before; one stray answer lists nothing, a real loss names its questions", () => {
  const qs = [1, 2, 3, 4, 5].map((i) => q(`retail-media-0${i}`));
  // Question 1 names the leader every day; the others name Personalisation Hub, but for the answers `lose` picks.
  const checks = (lose) => daysFrom("2027-01-01", 14).flatMap((d, n) => qs.map((x, i) => ai(d, x.id, i === 0 || lose(i, n) ? B : [], i > 0 && !lose(i, n))));
  const alert = (lose) => fx.gapAlerts(qs, checks(lose)).map((a) => a.line);
  assert.deepStrictEqual(alert(() => false), []);
  assert.deepStrictEqual(alert((i, n) => i === 2 && n === 13), [], "one answer of the last 35");
  assert.deepStrictEqual(alert((i, n) => i === 2 && n >= 7), ["20 pts ahead in the last 7 days, 60 pts ahead in the 7 days before (5 questions answered in both). Questions lost: retail-media-03"]);
  const [g] = fx.gapReport(qs, checks((i, n) => i === 2 && n >= 7));
  assert.deepStrictEqual([g.week.from, g.week.previousDate, g.runs.length], ["2027-01-08", "2027-01-07", 14]);
  assert.match(fx.gapLine(g), /over the last 28 days \(14 checks\)/);
  // The same loss spread thin over every question: said as that.
  const thin = fx.gapReport(qs, checks((i, n) => i > 0 && n === 7 + i));
  assert.deepStrictEqual([thin[0].widened, thin[0].lost], [true, []]);
  assert.strictEqual(fx.lostLine(thin[0]), "No question lost: a small change on many questions");
});
const five = [1, 2, 3, 4, 5].map((i) => q(`retail-media-0${i}`));
const run = (d, leaders, named = 0) => five.map((x, i) => ai(d, x.id, i < leaders ? ["Broadsign"] : [], i >= 5 - named));
test("the gap week on week: widened names the questions lost, and Needs attention lists the group", () => {
  const checks = [...run("2026-12-21", 1, 1), ...run("2026-12-28", 3, 0)];
  const [g] = fx.gapReport(five, checks);
  assert.deepStrictEqual([g.leaders.map((k) => k.name), g.gap, g.week.gap, g.week.previousGap, g.week.of, g.widened], [["Broadsign"], 30, 60, 0, 5, true]);
  assert.deepStrictEqual(g.lost.map((x) => x.id), ["retail-media-02", "retail-media-03", "retail-media-05"], "newly named without us, or no longer named");
  assert.strictEqual(fx.gapLine(g), "Broadsign 40%, Personalisation Hub 10% over the last 28 days (2 checks): 30 pts behind", "the target to beat, over the checks together");
  const alerts = fx.gapAlerts(five, checks);
  assert.deepStrictEqual(alerts.map((a) => [a.slug, a.title, a.line]), [["retail-media", "Retail media: the gap to Broadsign widened", "60 pts behind in the last 7 days, Level in the 7 days before (5 questions answered in both). Questions lost: retail-media-02, retail-media-03, retail-media-05"]]);
  const at = Date.parse("2026-12-28T00:00:00Z");
  const [e] = gapAttention({ gapAlerts: { at: new Date(at), groups: alerts } }, at + 3600e3);
  assert.deepStrictEqual([e.kind, e.id, e.line, e.ageMs, e.action], ["visibility", "retail-media", alerts[0].line, 3600e3, "open"]);
  assert.deepStrictEqual([gapAttention(null), gapAttention({}), gapAttention({ gapAlerts: { groups: [] } })], [[], [], []]);
});
// One group's weekly checks, one letter per question: L names the leader and not Personalisation Hub, P names
// Personalisation Hub, B names both, - names neither, H is not shown, . is not checked.
const LETTERS = { L: [["Broadsign"], false], P: [[], true], B: [["Broadsign"], true], "-": [[], false] };
const DAYS = [...MON, "2027-02-01"];
const checksOf = (weeks) => weeks.flatMap((w, n) => [...w].flatMap((x, i) => (x === "." ? [] : [x === "H" ? hidden(DAYS[n], `retail-media-0${i + 1}`) : ai(DAYS[n], `retail-media-0${i + 1}`, ...LETTERS[x])])));
// What Needs attention holds after each check in turn: its line, or "" for no entry.
const alertsAfter = (weeks) => {
  const qs = [...weeks[0]].map((_, i) => q(`retail-media-0${i + 1}`));
  return weeks.map((_, n) => { const a = fx.gapAlerts(qs, checksOf(weeks.slice(0, n + 1))); assert.ok(a.length < 2); return a.length ? a[0].line : ""; });
};
test("widened is this check against the one before: one loss is one entry, in its own week, and unchanged weeks list nothing", () => {
  assert.deepStrictEqual(alertsAfter(["LLPPPP", ...Array(5).fill("LLLPPP")]), ["", "Level in the last 7 days, 33.3 pts ahead in the 7 days before (6 questions answered in both). Questions lost: retail-media-03", "", "", "", ""]);
  const [first, , again] = alertsAfter(["LLPPPP", "LLLPPP", "LLLLPP"]);
  assert.deepStrictEqual([first, again], ["", "33.3 pts behind in the last 7 days, Level in the 7 days before (6 questions answered in both). Questions lost: retail-media-04"], "a second loss is an entry again");
});
test("widened: an answer hidden and back again, a gain after a loss, and the oldest check leaving the 28 days list nothing", () => {
  assert.deepStrictEqual(alertsAfter(["LLLLP", "LLLHP", "LLLLP"]), ["", "", ""], "hidden, then back unchanged");
  assert.deepStrictEqual(alertsAfter(["PPPPL", "LLLLP", "LLLPP"]).map(Boolean), [false, true, false], "week 3 is a gain");
  const weeks = ["PPPPPP", "LLLLPP", "LLLPPP", "LLLPPP", "LLPPPP"];
  assert.deepStrictEqual(alertsAfter(weeks).map(Boolean), [false, true, false, false, false], "week 5 is a gain");
  // The target to beat did move the other way in week 5, and is still reported, over its 28 days.
  const [g] = fx.gapReport([1, 2, 3, 4, 5, 6].map((i) => q(`retail-media-0${i}`)), checksOf(weeks));
  assert.deepStrictEqual([g.widened, g.week.gap, g.week.previousGap, g.runs.length], [false, -33.3, 0, 4]);
  assert.match(fx.gapLine(g), / over the last 28 days \(4 checks\): Level$/);
});
test("the week's figures compare the same questions: one not shown or not checked in either check is in neither", () => {
  const week = (...weeks) => { const [g] = fx.gapReport([...weeks[0]].map((_, i) => q(`retail-media-0${i + 1}`)), checksOf(weeks)); return g.week && [g.week.of, g.week.previousGap, g.week.gap, g.widened, g.lost.length]; };
  assert.deepStrictEqual(week("LPPPH", "LPPHL"), [3, -33.3, -33.3, false, 0]);
  assert.deepStrictEqual(week("LPPP.", "LPP.L"), [3, -33.3, -33.3, false, 0], "a question's first answer is no loss");
  assert.deepStrictEqual(week("LPPPH", "LLPHL"), [3, -33.3, 33.3, true, 1]);
  assert.strictEqual(week("PPPPP", "HHHHH", "LLLLL"), null, "nothing answered in both");
  assert.deepStrictEqual(alertsAfter(["PPPPP", "HHHHH", "LLLLL"]), ["", "", ""]);
  assert.match(fx.weekLine(fx.gapReport(five, checksOf(["LLLLL"]))[0]), /^No question answered in both the last 7 days/);
  assert.match(fx.gapLine(fx.gapReport(five, checksOf(["LLLLL"]))[0]), /over one check: 100 pts behind$/);
  // Equal differences are equal gaps, whatever the two shares round to (4 and 2 of 7, then 3 and 1).
  assert.deepStrictEqual(week("LLLLPP-", "LLLP---"), [7, 28.6, 28.6, false, 2]);
});
test("widened with no question lost says what did change; a vendor that joins the tracked ones widens nothing", () => {
  assert.deepStrictEqual(alertsAfter(["LPPPP", "LBBPP"]), ["", "20 pts ahead in the last 7 days, 60 pts ahead in the 7 days before (5 questions answered in both). No question lost: Broadsign now named beside Personalisation Hub on retail-media-02, retail-media-03"]);
  // Two leaders before, one after: a question the other one held is lost to it.
  const mixed = [[["Broadsign"], ["onQ Digital"], [], [], []], [["Broadsign"], ["Broadsign"], [], [], []]].flatMap((w, n) => w.map((v, i) => ai(DAYS[n], five[i].id, v)));
  const [m] = fx.gapReport(five, mixed);
  assert.deepStrictEqual([m.widened, m.lost.map((x) => x.id)], [true, ["retail-media-02"]]);
  // Kevel, no fixed competitor, is tracked from its second answer on: the same answers twice stay the same gap.
  const same = [0, 1].flatMap((n) => five.map((x, i) => ai(DAYS[n], x.id, i === 0 ? ["Newcomer Media"] : [])));
  assert.deepStrictEqual(core.trackedVendors("retail-media", same).competitors.filter((k) => k.source === "data").map((k) => k.name), ["Newcomer Media"]);
  const [g] = fx.gapReport(five, same);
  assert.deepStrictEqual([g.week.gap, g.week.previousGap, g.widened], [20, 20, false]);
});
test("a gap that closes or stays, and a first check, list nothing", () => {
  assert.deepStrictEqual(fx.gapAlerts(five, [...run("2026-12-21", 3), ...run("2026-12-28", 1, 1)]), []);
  assert.deepStrictEqual(fx.gapAlerts(five, [...run("2026-12-21", 3), ...run("2026-12-28", 3)]), []);
  assert.deepStrictEqual(fx.gapAlerts(five, run("2026-12-21", 3)), []);
  assert.deepStrictEqual(fx.gapReport(five, []), []);
});
test("a widened gap leaves Needs attention with the next check, also one in which no answer of the group showed", () => {
  const widened = [...run("2026-12-21", 1, 1), ...run("2026-12-28", 3, 0)];
  assert.strictEqual(fx.gapAlerts(five, widened).length, 1);
  assert.deepStrictEqual(fx.gapAlerts(five, [...widened, ...five.map((x) => hidden("2027-01-04", x.id))]), [], "every answer not shown");
  assert.deepStrictEqual(fx.gapAlerts(five, [...widened, web("2027-01-04", five[0].id, "none")]), [], "only the ranks were checked");
  const other = q("retail-digital-signage-01");
  assert.deepStrictEqual(fx.gapAlerts([...five, other], [...widened, ai("2027-01-04", other.id, ["Engagis"])]), [], "only another group was answered");
  assert.strictEqual(fx.gapAlerts(five, [...widened, row("2027-01-04", "chatgpt", five[0].id, { named: false })]).length, 1, "another engine is not a check on Google");
});
test("not shown: in no share and no gap, not absent, not unchecked, and shown as its own state", () => {
  const before = run("2026-12-21", 3), rows = [...before, ...five.map((x) => hidden("2026-12-28", x.id))];
  assert.deepStrictEqual(fx.gapReport(five, rows)[0], fx.gapReport(five, before)[0], "the target, and the last comparison, stay");
  // One of five not shown, the rest unchanged: the target's share moves, the week's gap does not.
  const four = [...before, ...run("2026-12-28", 3).filter((r) => r.questionId !== "retail-media-05"), hidden("2026-12-28", "retail-media-05")];
  const [g] = fx.gapReport(five, four);
  assert.ok(g.gap > core.targetToBeat("retail-media", before).gap, "fewer answers");
  assert.deepStrictEqual([g.week.of, g.week.gap, g.week.previousGap], [4, 75, 75]);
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
  assert.match(send({ state: "not-shown", surface: "web-search" }).errors[0], /is for Google's AI answer/);
  assert.match(send({ state: "not-shown", surface: "chatgpt" }).errors[0], /is for Google's AI answer/);
  assert.match(send({ state: "not-shown", sourceLabels: ["Capterra"] }).errors[0], /or sourceLabels/);
  assert.match(send({ state: "hidden" }).errors[0], /state is/);
});
test("the last check on the page: an answer of Google's that did not show counts, a run on other engines only does not", () => {
  const on = (rows) => checkStatus(core.buildVisibility([q(Q)], [ai("2026-12-15", Q, ["Broadsign"]), ...rows], "retail-media").industries, "2026-12-29");
  assert.deepStrictEqual([on([hidden("2026-12-28", Q)]).date, on([hidden("2026-12-28", Q)]).stale], ["2026-12-28", false]);
  assert.deepStrictEqual([on([row("2026-12-28", "chatgpt", Q, { named: true })]).date, on([row("2026-12-28", "chatgpt", Q, { named: true })]).stale], ["2026-12-15", true]);
});
test("the work list is read with one set of queries: the page, the MCP tools and the automation", () => {
  assert.deepStrictEqual(core.WORK_QUERIES.map((filters) => filters.map(([field, op]) => `${field} ${op}`).join(", ")), [...core.WORK_TITLE_PREFIXES.map(() => "title >, title <"), "targetQuestionIds !=", "projectId =="]);
  for (const file of ["public/js/visibility-section.js", "functions/visibility.js", "scripts/run-backlog-automation.js"]) {
    const src = fs.readFileSync(path.join(here, "..", file), "utf8");
    assert.match(src, /WORK_QUERIES/, file);
    assert.doesNotMatch(src, /WORK_TITLE_PREFIXES|where\("targetQuestionIds"|fieldPath: "targetQuestionIds"/, `${file} has no query of its own`);
  }
});
console.log(`visibility fixes: ${n} passed`);
