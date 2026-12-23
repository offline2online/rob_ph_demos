// GENERATED from public/js/visibility-fixes.js by test/visibility-fixes-copy.mjs.
// Do not edit: change the source and run  node test/visibility-fixes-copy.mjs --write
"use strict";
// Did the fixes work (ticket VKGPBGfTuJgegLosCpiE, 23 Dec 2026): for each visibility question a
// website fix targeted and that has gone live, the checks before and after it; and each focus
// group's gap to its leader, this check against the last, with the questions lost.
// Pure functions only (no DOM, no Firestore): the page (visibility-section.js) and, as a generated
// CommonJS copy (functions/visibility-fixes.js, made by test/visibility-fixes-copy.mjs), the MCP
// tools and the weekly check's comment use the same rules. test/visibility-fixes.test.mjs.
//
// Shares and gaps here are of Google's AI answer rows only. An answer that did not show is in none.
const { AI_ANSWER_SURFACE, VIS_FOCUS_GROUPS, WEB_SURFACES, industryLabel, isExcludedVendor, isFocusGroup, isNotShown, namesCompetitor, rankText, targetToBeat, vendorNames, vendorOf, workTargets, gapText, fmtShare } = require("./visibility-core");

const CHECKS_BEFORE_ANOTHER_APPROACH = 2;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isAnswerRow = (r) => r.surface === AI_ANSWER_SURFACE && r.named != null && Boolean(r.runDate);
const isRankRow = (r) => WEB_SURFACES.includes(r.surface) && r.siteRank != null && Boolean(r.runDate);

// The first vendor an answer names that may be a leader (a retailer or a partner may not): {key, name} or null.
function firstNamed(r) {
  for (const entry of (r && r.otherVendors) || []) {
    const v = vendorOf(entry);
    if (v && !isExcludedVendor(entry) && !isExcludedVendor(v.name)) return { key: v.key, name: v.name };
  }
  return null;
}
// One check of one question as it is compared: where the site ranked, whether the answer named and
// cited Personalisation Hub, and who it named first. null when neither was checked.
function snapshot(ai, rank) {
  if (!ai && !rank) return null;
  const lead = ai ? firstNamed(ai) : null;
  return { date: [ai, rank].filter(Boolean).map((r) => r.runDate).sort().pop(), rank: rank ? rank.siteRank : null, named: ai ? ai.named : null, cited: ai ? ai.cited : null, leader: lead ? lead.name : null, leaderKey: lead ? lead.key : null, answered: Boolean(ai) };
}
const place = (r) => (typeof r === "number" ? r : r === "none" ? 11 : null);
const differs = (a, b) => a != null && b != null && a !== b;
// Same rank, named, cited and leader. Something one of the two did not check is no difference.
const sameResult = (a, b) => !differs(place(a.rank), place(b.rank)) && !differs(a.named, b.named) && !differs(a.cited, b.cited) && !(a.answered && b.answered && a.leaderKey !== b.leaderKey);
// 1 better, -1 worse, 0 neither: named first, then cited, then the rank.
function direction(a, b) {
  if (differs(a.named, b.named)) return b.named ? 1 : -1;
  if (differs(a.cited, b.cited)) return b.cited ? 1 : -1;
  return differs(place(a.rank), place(b.rank)) ? Math.sign(place(a.rank) - place(b.rank)) : 0;
}
const VERDICTS = {
  waiting: "Waiting for the next check", better: "Better", worse: "Worse", changed: "Leader changed", same: "Not moved yet", "another-approach": "Needs another approach",
};

// Every active question of a focus group that a live fix targets, once, under its latest live fix:
// [{id, text, industry, fix: {id, title}, liveOn, before, after, latest, checks, verdict}].
//   before: the last check on or before the Sydney day the fix went live; after: the first one
//   after it; latest: the last one so far. checks: how many AI answers were checked since.
//   verdict: a key of VERDICTS, from before (the first check since, when there was none before)
//   against latest. "another-approach": Personalisation Hub is still not named, and the last two AI
//   checks since are both the same as before.
// questions, checks: normalised; work: workFromItems's list.
function fixResults(questions, checks, work) {
  const fixes = new Map();
  for (const w of work || []) {
    if (!w.liveOn) continue;
    for (const id of workTargets(w)) { const had = fixes.get(id); if (!had || w.liveOn > had.liveOn) fixes.set(id, w); }
  }
  const out = [];
  for (const q of questions) {
    const w = fixes.get(q.id);
    if (!w || !q.active || !isFocusGroup(q.industry)) continue;
    const mine = checks.filter((r) => r.questionId === q.id).sort((a, b) => cmp(a.runDate, b.runDate));
    const ai = mine.filter(isAnswerRow), ranks = mine.filter(isRankRow);
    const upTo = (rows, d) => rows.filter((r) => r.runDate <= d).pop() || null;
    const before = snapshot(upTo(ai, w.liveOn), upTo(ranks, w.liveOn));
    const aiSince = ai.filter((r) => r.runDate > w.liveOn), rankSince = ranks.filter((r) => r.runDate > w.liveOn);
    const after = snapshot(aiSince[0] || null, rankSince[0] || null);
    const latest = snapshot(aiSince[aiSince.length - 1] || null, rankSince[rankSince.length - 1] || null);
    // With no check before the fix, the first one since stands in for it.
    const base = before || after, since = before ? aiSince : aiSince.slice(1);
    let verdict = "waiting";
    if (after && (before || since.length)) {
      const way = direction(base, latest);
      if (!sameResult(base, latest)) verdict = way > 0 ? "better" : way < 0 ? "worse" : "changed";
      else {
        const last = since.slice(-CHECKS_BEFORE_ANOTHER_APPROACH);
        const still = last.length === CHECKS_BEFORE_ANOTHER_APPROACH && last.every((r) => sameResult(base, snapshot(r, upTo(rankSince, r.runDate))));
        verdict = still && latest.named !== true ? "another-approach" : "same";
      }
    } else if (after) verdict = "same";
    out.push({ id: q.id, text: q.text, industry: q.industry, fix: { id: w.id, title: w.title }, liveOn: w.liveOn, before, after, latest, checks: aiSince.length, verdict });
  }
  const order = ["another-approach", "worse", "same", "changed", "better", "waiting"];
  return out.map((x, i) => ({ x, i })).sort((a, b) => VIS_FOCUS_GROUPS.indexOf(a.x.industry) - VIS_FOCUS_GROUPS.indexOf(b.x.industry) || order.indexOf(a.x.verdict) - order.indexOf(b.x.verdict) || a.i - b.i).map((y) => y.x);
}
// "Not in top 10, not named, not cited, leader Broadsign": one check, in words.
function snapshotText(s) {
  if (!s) return "not checked";
  return [rankText({ siteRank: s.rank }).replace(/^–$/, "") || "rank not checked", ...(s.answered ? [s.named ? "named" : "not named", ...(s.cited == null ? [] : [s.cited ? "cited" : "not cited"]), s.leader ? `leader ${s.leader}` : "no leader"] : ["AI answer not checked"])].join(", ");
}
const sameSnapshot = (a, b) => Boolean(a && b) && a.date === b.date;

// Each focus group's target to beat after its latest check against the one before, from Google's AI
// answers: [{slug, name, runDate, leaders, leader, ph, gap, previousGap, widened, lost, first}], a
// group with no answer left out. widened: Personalisation Hub is further from the leader than it was,
// also without the questions whose answer did not show in this check: fewer answers alone widen nothing.
//   lost: the questions that went the wrong way since their own last answer: it named Personalisation
//   Hub and no longer does, or it now names a leader where it did not. first: the questions answered
//   for the first time in this check that name a leader and not Personalisation Hub.
function gapReport(questions, checks) {
  const out = [];
  for (const slug of VIS_FOCUS_GROUPS) {
    const rows = checks.filter((r) => r.industry === slug && isAnswerRow(r));
    const t = rows.length ? targetToBeat(slug, rows) : null;
    if (!t) continue;
    const runDate = rows.map((r) => r.runDate).sort().pop();
    const leads = (r) => !r.named && t.leaders.some((k) => namesCompetitor(r, k));
    const lost = [], first = [];
    for (const q of questions) {
      if (!q.active || q.industry !== slug) continue;
      const mine = rows.filter((r) => r.questionId === q.id).sort((a, b) => cmp(b.runDate, a.runDate));
      if (!mine.length || mine[0].runDate !== runDate) continue;
      if (!mine[1]) { if (leads(mine[0])) first.push({ id: q.id, text: q.text }); } else if ((mine[1].named && !mine[0].named) || (leads(mine[0]) && !leads(mine[1]))) lost.push({ id: q.id, text: q.text });
    }
    const hidden = new Set(checks.filter((r) => r.industry === slug && r.surface === AI_ANSWER_SURFACE && r.runDate === runDate && isNotShown(r)).map((r) => r.questionId));
    const like = hidden.size ? targetToBeat(slug, rows.filter((r) => !hidden.has(r.questionId))) : t;
    const wider = (x) => Boolean(x) && x.previousGap != null && x.gap > x.previousGap;
    out.push({ slug, name: industryLabel(slug), runDate, leaders: t.leaders, leader: t.leader, ph: t.ph, gap: t.gap, previousGap: t.previousGap, widened: wider(t) && wider(like), lost, first });
  }
  return out;
}
// "Broadsign 40%, Personalisation Hub 14%: 26 pts behind (20 pts behind at the last check)".
function gapLine(g) {
  return `${g.leaders.length ? vendorNames(g.leaders) : "No competitor"} ${fmtShare(g.leader.share)}, Personalisation Hub ${fmtShare(g.ph.share)}: ${gapText(g.gap)}${g.previousGap == null ? "" : ` (${gapText(g.previousGap)} at the last check)`}`;
}
// What the board's Needs attention lists: one short entry per group whose gap widened.
function gapAlerts(questions, checks) {
  const ids = (list) => list.map((q) => q.id).join(", ");
  return gapReport(questions, checks).filter((g) => g.widened).map((g) => ({
    slug: g.slug, title: `${g.name}: the gap to ${g.leaders.length ? vendorNames(g.leaders) : "the leader"} widened`, runDate: g.runDate, lost: g.lost.map((q) => q.id),
    line: `${gapText(g.gap)}, was ${gapText(g.previousGap)}. ${g.lost.length ? `Questions lost: ${ids(g.lost)}` : g.first.length ? `No question lost; first checked and behind: ${ids(g.first)}` : "No single question was lost"}`.slice(0, 900),
  }));
}

module.exports = { CHECKS_BEFORE_ANOTHER_APPROACH, isAnswerRow, firstNamed, sameResult, VERDICTS, fixResults, snapshotText, sameSnapshot, gapReport, gapLine, gapAlerts };
