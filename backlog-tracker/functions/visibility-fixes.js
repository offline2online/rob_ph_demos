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
// Everything here is Google's: its AI answer rows and the web search ranks, never another AI engine's.
// An answer that did not show is in no share and no gap, and is not a check of its question.
const { VIS_FOCUS_GROUPS, WEB_SURFACES, industryLabel, isAiRow, isExcludedVendor, isFocusGroup, isGoogleRow, isNotShown, isTop10, namesCompetitor, rankText, targetToBeat, vendorNames, vendorOf, workTargets, gapText, fmtShare } = require("./visibility-core");

const CHECKS_BEFORE_ANOTHER_APPROACH = 2;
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
// One check of one question as it is compared: where the site ranked, whether the answer named and
// cited Personalisation Hub, and who it named first. null when neither was checked.
function snapshot(ai, rank) {
  if (!ai && !rank) return null;
  const lead = ai ? firstNamed(ai) : null;
  return { date: [ai, rank].filter(Boolean).map((r) => r.runDate).sort().pop(), rank: rank ? rank.siteRank : null, named: ai ? ai.named : null, cited: ai ? ai.cited : null, leader: lead ? lead.name : null, leaderKey: lead ? lead.key : null, answered: Boolean(ai) };
}
// Top 10 positions only: page 2 (11 to 20) and "none" are the same place, so a move between them is none.
const place = (r) => (isTop10(r) ? r : typeof r === "number" || r === "none" ? 11 : null);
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

const LAST_DAY = "9999-12-31";
const upTo = (rows, day) => rows.filter((r) => r.runDate <= day).pop() || null;
// One question's checks since `from` (the Sydney day a fix went live), up to and including `to`; ai, ranks:
// its rows, oldest first. A check on the day itself counts as before the fix.
//   before, after, latest: the last check on or before `from`, the first since, the last since.
//   base: what the ones since are compared with: before, with the first since standing in for what was
//   never checked before.
//   counted: how many of the two checks a fix waits for have been made. A check counts when its AI
//   answer showed. A question that has never had an AI answer is counted by its rank.
//   moved: a check since differs from base. stuck: Personalisation Hub is not named, and the latest and
//   the last two counted checks are all the same as base.
function standing(ai, ranks, from, to = LAST_DAY) {
  const since = (rows) => rows.filter((r) => r.runDate > from && r.runDate <= to);
  const aiBefore = upTo(ai, from), rankBefore = upTo(ranks, from), aiSince = since(ai), rankSince = since(ranks);
  const at = (day) => snapshot(upTo(aiSince, day), upTo(rankSince, day));
  const before = snapshot(aiBefore, rankBefore), after = snapshot(aiSince[0] || null, rankSince[0] || null), latest = at(to);
  const base = snapshot(aiBefore || aiSince[0] || null, rankBefore || rankSince[0] || null);
  const days = (rows) => [...new Set(rows.map((r) => r.runDate))];
  const checked = days(aiBefore || aiSince.length ? aiSince : rankSince), counted = before ? checked : checked.slice(1);
  const last = counted.slice(-CHECKS_BEFORE_ANOTHER_APPROACH);
  const same = (day) => sameResult(base, at(day));
  return {
    before, after, latest, base, checks: checked.length, counted: counted.length,
    moved: days([...aiSince, ...rankSince]).some((d) => !same(d)),
    stuck: last.length === CHECKS_BEFORE_ANOTHER_APPROACH && latest.named !== true && sameResult(base, latest) && last.every(same),
  };
}
// The live fixes a question is judged by, oldest first: the last chain of fixes with no movement between
// them. A later fix joins the chain, so it never starts the count again, unless a check moved since the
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
// checksLeft, verdict}].
//   again: the chain's later fixes, [{id, title, liveOn}]. before, after, latest: standing, from the day the
//   first fix went live. checks: how many checks since. checksLeft: how many of the two checks a live fix
//   waits for are still to come; the question is in no brief until they are made.
//   verdict: a key of VERDICTS, from before (the first check since, when there was none before) against
//   latest. "another-approach": standing's stuck. It ends when a check moves, or when a fix that is not a
//   weekly "Answer Engine fixes" ticket goes live.
// questions, checks: normalised; work: workFromItems's list.
function fixResults(questions, checks, work) {
  const live = (work || []).filter((w) => w.liveOn).map((w, i) => ({ w, i })).sort((a, b) => cmp(a.w.liveOn, b.w.liveOn) || a.i - b.i).map((x) => x.w);
  const out = [];
  for (const q of questions) {
    if (!q.active || !isFocusGroup(q.industry)) continue;
    const mine = live.filter((w) => workTargets(w).includes(q.id));
    if (!mine.length) continue;
    const rows = checks.filter((r) => r.questionId === q.id).sort((a, b) => cmp(a.runDate, b.runDate));
    const ai = rows.filter(isAnswerRow), ranks = rows.filter(isRankRow);
    const [first, ...later] = chainOf(mine, ai, ranks);
    const { before, after, latest, base, counted, checks: n, stuck } = standing(ai, ranks, first.liveOn);
    let verdict = "waiting";
    if (stuck) verdict = "another-approach";
    else if (after && sameResult(base, latest)) verdict = "same";
    else if (after) { const way = direction(base, latest); verdict = way > 0 ? "better" : way < 0 ? "worse" : "changed"; }
    out.push({
      id: q.id, text: q.text, industry: q.industry, fix: { id: first.id, title: first.title }, liveOn: first.liveOn, again: later.map((w) => ({ id: w.id, title: w.title, liveOn: w.liveOn })),
      before, after, latest, checks: n, checksLeft: Math.max(0, CHECKS_BEFORE_ANOTHER_APPROACH - counted), verdict,
    });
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
    const hidden = new Set(checks.filter((r) => r.industry === slug && isGoogleRow(r) && r.runDate === runDate && isNotShown(r)).map((r) => r.questionId));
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
// What the board's Needs attention lists: one short entry per group whose gap widened in the latest check.
// A group with no answer in it (none showed, or none was checked) has no entry: an older one is over. The
// latest check is the last day any focus group was checked on Google, an answer that did not show included.
function gapAlerts(questions, checks) {
  const day = checks.filter((r) => isFocusGroup(r.industry) && r.runDate && (isAnswerRow(r) || isRankRow(r) || isNotShown(r))).reduce((d, r) => (r.runDate > d ? r.runDate : d), "");
  const ids = (list) => list.map((q) => q.id).join(", ");
  return gapReport(questions, checks).filter((g) => g.widened && g.runDate === day).map((g) => ({
    slug: g.slug, title: `${g.name}: the gap to ${g.leaders.length ? vendorNames(g.leaders) : "the leader"} widened`, runDate: g.runDate, lost: g.lost.map((q) => q.id),
    line: `${gapText(g.gap)}, was ${gapText(g.previousGap)}. ${g.lost.length ? `Questions lost: ${ids(g.lost)}` : g.first.length ? `No question lost; first checked and behind: ${ids(g.first)}` : "No single question was lost"}`.slice(0, 900),
  }));
}

module.exports = { CHECKS_BEFORE_ANOTHER_APPROACH, isAnswerRow, firstNamed, sameResult, VERDICTS, fixResults, snapshotText, sameSnapshot, gapReport, gapLine, gapAlerts };
