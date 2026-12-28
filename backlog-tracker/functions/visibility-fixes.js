// GENERATED from public/js/visibility-fixes.js by test/visibility-fixes-copy.mjs.
// Do not edit: change the source and run  node test/visibility-fixes-copy.mjs --write
"use strict";
// Did the fixes work (ticket VKGPBGfTuJgegLosCpiE, 23 Dec 2026): for each visibility question a
// website fix targeted and that has gone live, the checks before and after it; and each focus
// group's gap to its leader, week against week over the questions answered in both, with the questions lost.
// Everything compares days, never a number of checks (ticket JxluuzDsK8nwNt897Cnh): a week is the 7 days up to a
// date, all its checks together, so a check a day and a check a week give the same kind of answer.
// Pure functions only (no DOM, no Firestore): the page (visibility-section.js) and, as a generated
// CommonJS copy (functions/visibility-fixes.js, made by test/visibility-fixes-copy.mjs), the MCP
// tools and the weekly check's comment use the same rules. test/visibility-fixes.test.mjs.
//
// Everything here is Google's: its AI answer rows and the web search ranks, never another AI engine's.
// An answer that did not show is in no share and no gap, and is not a check of its question.
const { VIS_FOCUS_GROUPS, PERIOD_DAYS, TOP_RULE, addDays, WEB_SURFACES, industryLabel, isAiRow, isExcludedVendor, isFocusGroup, isGoogleRow, isNotShown, isTop10, namesCompetitor, rankText, targetToBeat, trackedVendors, vendorNames, vendorOf, workTargets, gapText, fmtShare } = require("./visibility-core");

// A live fix is judged once this many days have passed since it went live, with at least this many
// checks in them whose answer showed.
const VERDICT_DAYS = 14;
const VERDICT_CHECKS = 2;
// A share of the week's answers that changed by less than this is not a change: one answer of a daily week.
const SHARE_MOVED = 0.25;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isAnswerRow = isAiRow;
const isRankRow = (r) => WEB_SURFACES.includes(r.surface) && r.siteRank != null && Boolean(r.runDate);

// The first vendor an answer names that may be a leader (a retailer or a partner may not): {key, name} or null.
function firstNamed(r) {
  for (const entry of (r && r.otherVendors) || []) {
    const v = vendorOf(entry);
    if (v && !isExcludedVendor(entry) && !isExcludedVendor(v.name)) return { key: v.key, name: v.name };
  }
  return null;
}
const countOf = (rows, k) => { const on = rows.filter((r) => r[k] != null); return on.length ? { n: on.filter((r) => r[k]).length, of: on.length } : null; };
const mostly = (c) => (c ? c.n * 2 >= c.of : null);
// The checks of one question in one week as they are compared (one check a week: that check): the middle
// place the site ranked, whether half its answers or more named and cited Personalisation Hub (and how many did),
// and who they named first most often. null when nothing was checked. date: the last check in it.
function snapshot(ai, ranks) {
  if (!ai.length && !ranks.length) return null;
  const firsts = new Map();
  for (const r of ai) { const v = firstNamed(r), k = v ? v.key : ""; const cur = firsts.get(k) || { v, n: 0, last: "" }; firsts.set(k, { v: v || null, n: cur.n + 1, last: r.runDate }); }
  const lead = ([...firsts.values()].sort((a, b) => b.n - a.n || cmp(b.last, a.last))[0] || { v: null }).v;
  const places = ranks.map((r) => r.siteRank).sort((a, b) => (a === "none" ? 99 : a) - (b === "none" ? 99 : b));
  const namedIn = countOf(ai, "named"), citedIn = countOf(ai, "cited"), days = [...ai, ...ranks].map((r) => r.runDate).sort();
  return { date: days[days.length - 1], from: days[0], rank: places.length ? places[Math.floor((places.length - 1) / 2)] : null, named: mostly(namedIn), cited: mostly(citedIn), namedIn, citedIn,
    leader: lead ? lead.name : null, leaderKey: lead ? lead.key : null, answered: ai.length > 0 };
}
// Top 10 positions only: page 2 (11 to 20) and "none" are the same place, so a move between them is none.
const place = (r) => (isTop10(r) ? r : typeof r === "number" || r === "none" ? 11 : null);
const differs = (a, b) => a != null && b != null && a !== b;
// The change in a share between two weeks, 0 when it is too small to be one or was not checked in both.
const shift = (a, b) => { if (!a || !b) return 0; const d = b.n / b.of - a.n / a.of; return Math.abs(d) >= SHARE_MOVED ? Math.sign(d) : 0; };
// Same rank, named, cited and leader. Something one of the two did not check is no difference.
const sameResult = (a, b) => !differs(place(a.rank), place(b.rank)) && !shift(a.namedIn, b.namedIn) && !shift(a.citedIn, b.citedIn) && !(a.answered && b.answered && a.leaderKey !== b.leaderKey);
// 1 better, -1 worse, 0 neither: named first, then cited, then the rank.
const direction = (a, b) => shift(a.namedIn, b.namedIn) || shift(a.citedIn, b.citedIn) || (differs(place(a.rank), place(b.rank)) ? Math.sign(place(a.rank) - place(b.rank)) : 0);
const VERDICTS = {
  waiting: "Waiting for 14 days of checks", better: "Better", worse: "Worse", changed: "Leader changed", same: "Not moved yet", "another-approach": "Needs another approach",
};

// The rows of the 7 days up to the last one on or before `day`, and those of the 7 days from the first one.
const weekTo = (rows, day) => { const on = rows.filter((r) => r.runDate <= day), end = on.length ? on[on.length - 1].runDate : ""; return on.filter((r) => r.runDate > addDays(end, -PERIOD_DAYS)); };
const weekFrom = (rows) => (rows.length ? rows.filter((r) => r.runDate < addDays(rows[0].runDate, PERIOD_DAYS)) : []);
// One question's checks since `from` (the Sydney day a fix went live), up to and including `to` (today);
// ai, ranks: its rows, oldest first. A check on the day itself counts as before the fix.
//   before, after, latest: the last week of checks up to `from`, the first week since, the last week since.
//   base: what the ones since are compared with: before, with the first week since standing in for what was
//   never checked before (its 14 days then start after that week).
//   daysLeft: how many of the VERDICT_DAYS are to come. judged: they have passed, with VERDICT_CHECKS checks
//   whose AI answer showed. A question that has never had an AI answer is counted by its rank.
//   moved: a whole week since differs from base. stuck: judged, Personalisation Hub is not named, and the
//   latest week and the last two whole ones are all the same as base.
function standing(ai, ranks, from, to) {
  const since = (rows) => rows.filter((r) => r.runDate > from && r.runDate <= to);
  const aiBefore = weekTo(ai, from), rankBefore = weekTo(ranks, from), aiSince = since(ai), rankSince = since(ranks);
  const before = snapshot(aiBefore, rankBefore), after = snapshot(weekFrom(aiSince), weekFrom(rankSince)), latest = snapshot(weekTo(aiSince, to), weekTo(rankSince, to));
  const base = snapshot(aiBefore.length ? aiBefore : weekFrom(aiSince), rankBefore.length ? rankBefore : weekFrom(rankSince));
  const days = (rows) => [...new Set(rows.map((r) => r.runDate))];
  const counts = aiBefore.length || aiSince.length ? aiSince : rankSince;
  const start = before || !after ? from : addDays(after.from, PERIOD_DAYS - 1);
  const weeks = [];
  for (let end = addDays(start, PERIOD_DAYS); end <= to; end = addDays(end, PERIOD_DAYS)) {
    const inWeek = (r) => r.runDate > addDays(end, -PERIOD_DAYS) && r.runDate <= end;
    const s = snapshot(aiSince.filter(inWeek), rankSince.filter(inWeek));
    if (s) weeks.push(s);
  }
  const daysLeft = Math.max(0, Math.round((Date.parse(addDays(start, VERDICT_DAYS)) - Date.parse(to)) / 86400000));
  const judged = Boolean(base) && Boolean(latest) && daysLeft === 0 && days(counts).filter((d) => d > start).length >= VERDICT_CHECKS;
  const last = weeks.slice(-VERDICT_DAYS / PERIOD_DAYS);
  return {
    before, after, latest, base, checks: days(counts).length, daysLeft, judged,
    moved: weeks.some((w) => !sameResult(base, w)),
    stuck: judged && last.length > 0 && latest.named !== true && sameResult(base, latest) && last.every((w) => sameResult(base, w)),
  };
}
// The live fixes a question is judged by, oldest first: the last chain of fixes with no movement between
// them. A later fix joins the chain, so it never starts the count again, unless a whole week moved since the
// chain's first fix. Once the question needs another approach, a ticket of the weekly "Answer Engine fixes"
// series still joins; any other fix is another approach and starts a new chain.
function chainOf(fixes, ai, ranks) {
  let chain = [];
  for (const w of fixes) {
    if (chain.length) {
      const s = standing(ai, ranks, chain[0].liveOn, w.liveOn);
      if (s.stuck ? !w.weekly : s.moved) chain = [];
    }
    chain.push(w);
  }
  return chain;
}

// Every active question of a focus group that a live fix targets, once, under the first fix of its chain
// (chainOf): [{id, text, industry, fix: {id, title}, liveOn, again, before, after, latest, checks,
// daysLeft, verdict}].
//   again: the chain's later fixes, [{id, title, liveOn}]. before, after, latest: standing, from the day the
//   first fix went live. checks: how many checks since. daysLeft: how many of the 14 days a live fix waits
//   are still to come.
//   verdict: a key of VERDICTS. "waiting" until standing's judged: the question is in no brief until then. Then
//   before (the first week since, when there was none before) against the latest week. "another-approach":
//   standing's stuck. It ends when a week moves, or when a fix that is not a weekly "Answer Engine fixes"
//   ticket goes live.
// questions, checks: normalised; work: workFromItems's list; today: a Sydney day; the last check's when it is later, or none is given.
function fixResults(questions, checks, work, today = "") {
  const until = checks.reduce((d, r) => (r.runDate > d ? r.runDate : d), today || "");
  const live = (work || []).filter((w) => w.liveOn).map((w, i) => ({ w, i })).sort((a, b) => cmp(a.w.liveOn, b.w.liveOn) || a.i - b.i).map((x) => x.w);
  const out = [];
  for (const q of questions) {
    if (!q.active || !isFocusGroup(q.industry)) continue;
    const mine = live.filter((w) => workTargets(w).includes(q.id));
    if (!mine.length) continue;
    const rows = checks.filter((r) => r.questionId === q.id).sort((a, b) => cmp(a.runDate, b.runDate));
    const ai = rows.filter(isAnswerRow), ranks = rows.filter(isRankRow);
    const [first, ...later] = chainOf(mine, ai, ranks);
    const { before, after, latest, base, daysLeft, checks: n, judged, stuck } = standing(ai, ranks, first.liveOn, until);
    let verdict = "waiting";
    if (stuck) verdict = "another-approach";
    else if (judged && sameResult(base, latest)) verdict = "same";
    else if (judged) { const way = direction(base, latest); verdict = way > 0 ? "better" : way < 0 ? "worse" : "changed"; }
    out.push({
      id: q.id, text: q.text, industry: q.industry, fix: { id: first.id, title: first.title }, liveOn: first.liveOn, again: later.map((w) => ({ id: w.id, title: w.title, liveOn: w.liveOn })),
      before, after, latest, checks: n, daysLeft, verdict,
    });
  }
  const order = ["another-approach", "worse", "same", "changed", "better", "waiting"];
  return out.map((x, i) => ({ x, i })).sort((a, b) => VIS_FOCUS_GROUPS.indexOf(a.x.industry) - VIS_FOCUS_GROUPS.indexOf(b.x.industry) || order.indexOf(a.x.verdict) - order.indexOf(b.x.verdict) || a.i - b.i).map((y) => y.x);
}
// "Not in top 10, not named, not cited, leader Broadsign": one check, in words. A week of several:
// "Not in top 10, named in 2 of 7 answers, cited in 0 of 7, leader Broadsign".
function snapshotText(s) {
  if (!s) return "not checked";
  const said = (word, c, more) => (!c ? [] : c.of === 1 ? [c.n ? word : `not ${word}`] : [`${word} in ${c.n} of ${c.of}${more}`]);
  return [rankText({ siteRank: s.rank }).replace(/^–$/, "") || "rank not checked", ...(s.answered ? [...said("named", s.namedIn, " answers"), ...said("cited", s.citedIn, ""), s.leader ? `leader ${s.leader}` : "no leader"] : ["AI answer not checked"])].join(", ");
}
const sameSnapshot = (a, b) => Boolean(a && b) && a.date === b.date;

// Each focus group's target to beat after its latest check, and its gap in the last 7 days against the 7
// before, from Google's AI answers: [{slug, name, runDate, leaders, leader, ph, gap, runs, week, widened,
// lost, joined}], a group with no answer left out.
//   leaders, leader, ph, gap, runs: the target to beat (targetToBeat), over its 28 days together. It
//   never decides widened: each new check moves it, also one with the same answers.
//   week: weekAgainstLast, the gap in the last 7 days and in the 7 before, over the questions answered in both;
//   null with none to compare. widened: the first is the larger by at least one question's worth: with a check
//   a week any wider gap is, and with a check a day one stray answer is not.
//   lost, joined: what made it so (weekAgainstLast).
function gapReport(questions, checks) {
  const out = [];
  for (const slug of VIS_FOCUS_GROUPS) {
    const mine = checks.filter((r) => r.industry === slug), rows = mine.filter(isAnswerRow);
    const t = rows.length ? targetToBeat(slug, rows) : null;
    if (!t) continue;
    const runDate = rows.map((r) => r.runDate).sort().pop();
    const { week, lost, joined } = weekAgainstLast(slug, questions.filter((q) => q.active && q.industry === slug), mine, runDate);
    out.push({ slug, name: industryLabel(slug), runDate, leaders: t.leaders, leader: t.leader, ph: t.ph, gap: t.gap, runs: t.runs, week, widened: Boolean(week) && week.gap - week.previousGap >= 99 / week.of, lost, joined });
  }
  return out;
}
// One group's 7 days up to `runDate` against the 7 up to its last check a week or more earlier, question by
// question: {week, lost, joined}. That earlier check is the last day at least 7 days before `runDate` on which
// Google's AI answer was checked for the group, one that did not show included. Only the questions answered in
// both count, each with the share of its answers in that week: one not shown or not checked in either is in
// neither figure.
//   week: {from, previousDate, of (how many questions), leaders (named most in these 7 days), gap, previousGap}:
//   points between the competitor named most in those days and Personalisation Hub, negative when ahead. The
//   same competitors both times, so a vendor that joins the tracked ones moves neither.
//   lost: the questions whose answers named Personalisation Hub and no longer do, or now name a leader, and
//   not Personalisation Hub, where they did not. joined: those that now name a leader beside Personalisation Hub,
//   where they named only Personalisation Hub. With several checks a week a wider gap may be spread over many
//   questions and have neither.
function weekAgainstLast(slug, questions, rows, runDate) {
  const none = { week: null, lost: [], joined: [] };
  const previousDate = rows.filter((r) => r.runDate <= addDays(runDate, -PERIOD_DAYS) && (isAnswerRow(r) || (isGoogleRow(r) && isNotShown(r)))).map((r) => r.runDate).sort().pop();
  if (!previousDate) return none;
  const answers = rows.filter(isAnswerRow);
  const byQuestion = new Map();
  for (const r of answers) { if (!byQuestion.has(r.questionId)) byQuestion.set(r.questionId, []); byQuestion.get(r.questionId).push(r); }
  const during = (q, day) => (byQuestion.get(q.id) || []).filter((r) => r.runDate <= day && r.runDate > addDays(day, -PERIOD_DAYS));
  const pairs = questions.map((q) => ({ q, now: during(q, runDate), was: during(q, previousDate) })).filter((p) => p.now.length && p.was.length);
  if (!pairs.length) return none;
  const vendors = trackedVendors(slug, answers).competitors.filter((k) => !isExcludedVendor(k.name));
  const share = (list, ok) => list.filter(ok).length / list.length;
  const phIn = (list) => share(list, (r) => r.named), names = (list, k) => share(list, (r) => namesCompetitor(r, k));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const measure = (when) => {
    const counts = vendors.map((k) => ({ k, n: pairs.reduce((n, p) => n + names(p[when], k), 0) })), best = Math.max(0, ...counts.map((c) => c.n));
    // From the difference in answers, not of two rounded shares, so equal differences are equal gaps.
    const gap = Math.round(((best - pairs.reduce((n, p) => n + phIn(p[when]), 0)) / pairs.length) * 1000) / 10;
    return { gap, leaders: best > 0 ? counts.filter((c) => near(c.n, best)).map((c) => c.k) : [] };
  };
  const now = measure("now"), was = measure("was");
  // How much a question adds to a wider gap: Personalisation Hub named less, or a leader named more.
  const fell = (p) => phIn(p.was) - phIn(p.now) >= SHARE_MOVED;
  const behind = (p) => now.leaders.some((k) => { const more = names(p.now, k) - names(p.was, k); return more >= SHARE_MOVED && more - (phIn(p.now) - phIn(p.was)) >= SHARE_MOVED; });
  const isLost = (p) => fell(p) || (behind(p) && phIn(p.now) < 0.5);
  const pick = (ok) => pairs.filter(ok).map(({ q }) => ({ id: q.id, text: q.text }));
  return {
    week: { from: addDays(runDate, 1 - PERIOD_DAYS), previousDate, of: pairs.length, leaders: now.leaders.map(({ key, name }) => ({ key, name })), gap: now.gap, previousGap: was.gap },
    lost: pick(isLost), joined: pick((p) => !isLost(p) && behind(p)),
  };
}
// "Broadsign 40%, Personalisation Hub 14% over the last 28 days (4 checks): 26 pts behind": the target to beat.
function gapLine(g) {
  const n = g.runs.length;
  return `${g.leaders.length ? vendorNames(g.leaders) : "No competitor"} ${fmtShare(g.leader.share)}, Personalisation Hub ${fmtShare(g.ph.share)} over ${n === 1 ? "one check" : `the last ${TOP_RULE.days} days (${n} checks)`}: ${gapText(g.gap)}`;
}
// "40 pts behind in the last 7 days, 20 pts behind in the 7 days before (5 questions answered in both)".
function weekLine(g) {
  if (!g.week) return "No question answered in both the last 7 days and the 7 days before, so nothing to compare";
  return `${gapText(g.week.gap)} in the last 7 days, ${gapText(g.week.previousGap)} in the 7 days before (${g.week.of} question${g.week.of === 1 ? "" : "s"} answered in both)`;
}
// What widened a gap: the questions lost, or, when none was, where a leader is now named as well.
function lostLine(g) {
  const ids = (list) => list.map((q) => q.id).join(", ");
  if (g.lost.length) return `Questions lost: ${ids(g.lost)}`;
  return g.joined.length ? `No question lost: ${vendorNames(g.week.leaders)} now named beside Personalisation Hub on ${ids(g.joined)}` : "No question lost: a small change on many questions";
}
// What the board's Needs attention lists: one short entry per group whose gap widened in the last 7 days
// against the 7 before (gapReport), so an entry goes once the two are level again.
// A group with no answer in it (none showed, or none was checked) has no entry: an older one is over. The
// latest check is the last day any focus group was checked on Google, an answer that did not show included.
function gapAlerts(questions, checks) {
  const day = checks.filter((r) => isFocusGroup(r.industry) && r.runDate && (isAnswerRow(r) || isRankRow(r) || isNotShown(r))).reduce((d, r) => (r.runDate > d ? r.runDate : d), "");
  return gapReport(questions, checks).filter((g) => g.widened && g.runDate === day).map((g) => ({
    slug: g.slug, title: `${g.name}: the gap to ${g.week.leaders.length ? vendorNames(g.week.leaders) : "the leader"} widened`, runDate: g.runDate, lost: g.lost.map((q) => q.id),
    line: `${weekLine(g)}. ${lostLine(g)}`.slice(0, 900),
  }));
}

module.exports = { VERDICT_DAYS, VERDICT_CHECKS, isAnswerRow, firstNamed, sameResult, VERDICTS, fixResults, snapshotText, sameSnapshot, gapReport, gapLine, weekLine, lostLine, gapAlerts };
