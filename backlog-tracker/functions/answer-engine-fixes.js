"use strict";
// "Answer Engine fixes: week of <date>", the one ticket a week that works from the search and AI
// visibility checks (tickets VKGPBGfTuJgegLosCpiE, 23 Dec 2026, and JxluuzDsK8nwNt897Cnh, 27 Dec 2026), and
// what a check's closing comment says about earlier fixes and about answers and fixes that are waiting.
//
// The check may run every day; the fixes stay weekly, on their own weekday and time (Mondays, 9:00 am
// Sydney time unless changed). The automation (scripts/run-backlog-automation.js →
// sweepAnswerEngineFixes) creates one ordinary build ticket in PH Website for that time as soon as that
// day's check has closed with results, or at the time itself from the checks there are. With no check since the
// last ticket it waits for the next one (waitsForCheck). Never two scheduled tickets in one week.
// Its brief is written here from the stored rows of every check since the last ticket. The series is
// scheduleSeries/answer-engine-fixes, in PH Website's Scheduled panel. The
// tickets carry scheduleSeriesId and targetQuestionIds, never weeklyCheck: they build, are tested
// and ship like any other.
//
// The record beside what every series has: plannedAt (the start of the next ticket, or of the one waiting),
// plannedFor (the day and time it was worked out from), lastPlanDay (the Sydney day of the last scheduled start taken up),
// lastCheckItemId and lastRunDate (the last check taken up, and its date), waitsForCheck.
//
// Pure: no Firebase, no clock of its own. Tests: test/answer-engine-fixes.test.js.
const st = require("./schedule-time");
const core = require("./visibility-core");
const fixes = require("./visibility-fixes");
const bank = require("./site-questions-core");
const cardState = require("./card-state");

const SERIES_ID = core.FIXES_SERIES_ID; // scheduleSeries/{this}
const KIND = "answer-engine-fixes";
const PROJECT_ID = core.PH_WEBSITE_PROJECT_ID;
const SERIES_NAME = "Answer Engine fixes";
const SERIES_DESCRIPTION = "Once a week, one ticket to fix the questions furthest behind the leading vendor, from every search and AI visibility check since the last one.";
const DEFAULT_TIME = "09:00";
const PER_GROUP = 3;
const DESC_MAX = 9800; // the board's own limit is 10,000
const TITLE_START = "Answer Engine fixes: week of";
const DAY_MS = 24 * 60 * 60 * 1000;
const WAIT_MS = 7 * DAY_MS;
const LOOK_BACK_DAYS = 28; // the most a brief looks back, when the last ticket is longer ago
// The four fixes of 24 Dec 2026 named their target questions in their descriptions only: the
// automation puts them in the field once, when it makes the series.
const FIRST_FIXES = {
  HcHIMgZgTx5jDSk62EVT: ids("retail-media", [11, 20, 23, 24, 29, 30, 31]),
  LfaRMA7R22tpixAwyTDK: ids("retail-media", [17, 8, 7, 9, 15, 12, 16]),
  "3P41p97Ib8sk3PFBzyfH": ids("omnichannel-personalisation", [5, 6, 7, 8, 9, 10, 11, 12]),
  T39NSNVCakiai4z6cL8I: ids("retail-digital-signage", [1, 2, 3, 4, 5]),
};
function ids(slug, list) { return list.map((n) => `${slug}-${String(n).padStart(2, "0")}`); }

// ── The series ─────────────────────────────────────────────────────────────
function seriesFrom(now) {
  const stamp = new Date(now);
  return {
    projectId: PROJECT_ID, kind: KIND, name: SERIES_NAME, description: SERIES_DESCRIPTION,
    frequency: { ...st.DEFAULT_FREQUENCY, time: DEFAULT_TIME }, enabled: true, paused: false, pausedAt: null, resumedAt: null,
    runNowRequestedAt: null, runNowHandledAt: null, nextItemId: null, nextRunAt: null, plannedAt: null, plannedFor: null, lastPlanDay: null, waitsForCheck: false, lastCheckItemId: null, lastRunDate: null, runs: [],
    createdAt: stamp, updatedAt: stamp, updatedByEmail: null, syncedAt: null,
  };
}
function settingsFrom(series) {
  const d = series || {}, f = st.normaliseFrequency(d.frequency);
  return { enabled: d.enabled !== false, paused: d.paused === true, resumedAt: d.resumedAt || null, every: 1, weekday: f.weekday, time: st.timeProblem(d.frequency && d.frequency.time) ? DEFAULT_TIME : f.time };
}
// What an earlier release's record needs to be one of this one's: {} when nothing. It followed the check then; its
// weekday has been Monday all along.
const recordText = (series) => (series.follows || series.name !== SERIES_NAME || series.description !== SERIES_DESCRIPTION ? { follows: null, name: SERIES_NAME, description: SERIES_DESCRIPTION } : {});
// The start on the Sydney day of `dayMs`: at `time`, or now when that has passed.
const startFor = (time, dayMs, now) => Math.max(now, st.sydneyWallToInstant(`${st.sydneyDay(dayMs)}T${time}`).ms);
const longDate = (day) => { const [y, m, d] = String(day).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); };
const titleFor = (runDate) => `${TITLE_START} ${longDate(runDate)}`;
const idFor = (runDate) => `answer-engine-fixes-${runDate}`;

// The date of the last check a ticket of the series was made from: the record's, or the latest ticket's own.
const lastRunDateOf = (tickets, series) => [series.lastRunDate, ...(tickets || []).map((t) => (/^answer-engine-fixes-(\d{4}-\d{2}-\d{2})$/.exec(t.id) || [])[1])].filter(Boolean).sort().pop() || null;
// The next scheduled start: the one planned, until it is taken up, however late; worked out afresh when the
// day or time was changed, or when it passed while the series was paused. Never in the week of the last one.
function nextPlan(series, now) {
  const s = settingsFrom(series), key = `${s.weekday} ${s.time}`, planned = st.toMs(series.plannedAt);
  const lastWeek = series.lastPlanDay ? core.weekOf(series.lastPlanDay) : "";
  const free = (at) => core.weekOf(st.sydneyDay(at)) > lastWeek;
  if (series.plannedFor === key && Number.isFinite(planned) && free(planned) && !(st.toMs(s.resumedAt) > planned)) return { at: planned, key };
  let at = st.nextStart(s, now);
  while (!free(at)) at = st.nextStart(s, at);
  return { at, key };
}
// The check a ticket would be made from now: the last one closed with results since the last ticket, or null.
function newCheck(checkCards, series) {
  const closed = (checkCards || []).filter((c) => c.weeklyCheck.state === "completed" && st.toMs(c.weeklyCheck.settledAt) >= (st.toMs(series.createdAt) || 0) - 1)
    .sort((a, b) => st.toMs(b.weeklyCheck.settledAt) - st.toMs(a.weeklyCheck.settledAt))[0] || null;
  return closed && closed.id !== series.lastCheckItemId ? closed : null;
}
// What one pass does with the tickets it has (every ticket of the series) and the checks:
//   upcoming: the ticket waiting for its time, or null
//   cancel: true when the series was switched off; move: its new start, when the time was changed or
//   it passed while the series was paused. A time a person gave the ticket itself is left alone.
//   make: {check, at, extra} to create a ticket from that check: at the scheduled start, or now for "Run now".
//   plan: {at, key} the next scheduled start; waits: it has come and there is no new check with results yet.
//   runNow: the "Run now" request being answered, or null.
function sweepPlan(tickets, series, now, checkCards = []) {
  const s = settingsFrom(series);
  const upcoming = (tickets || []).filter(st.scheduleWaiting).sort((a, b) => st.toMs(a.scheduledBuildAt) - st.toMs(b.scheduledBuildAt))[0] || null;
  const out = { settings: s, upcoming, cancel: false, move: null, resumed: false, make: null, plan: null, waits: false, runNow: null };
  if (!s.enabled) { out.cancel = Boolean(upcoming); return out; }
  const asked = st.toMs(series.runNowRequestedAt);
  if (asked > (st.toMs(series.runNowHandledAt) || 0)) out.runNow = asked;
  const check = newCheck(checkCards, series);
  if (upcoming) {
    const at = st.toMs(upcoming.scheduledBuildAt), planned = st.toMs(series.plannedAt);
    if (out.runNow) { out.move = now; return out; }
    if (s.paused) return out;
    if (at <= now) { if (st.toMs(s.resumedAt) > at) Object.assign(out, { move: now, resumed: true }); return out; }
    if (at === planned && series.plannedFor && series.plannedFor !== `${s.weekday} ${s.time}`) out.move = startFor(s.time, planned, now);
    return out;
  }
  if (out.runNow) { if (check) out.make = { check, at: now, extra: true }; return out; }
  if (s.paused) return out;
  out.plan = nextPlan(series, now);
  const { at } = out.plan, today = st.sydneyDay(now) === st.sydneyDay(at);
  // Before its time: only from that day's own check. At its time or later: from the last one, once none is going.
  const going = (checkCards || []).some((c) => !["completed", "missed", "cancelled"].includes(c.weeklyCheck.state) && c.weeklyCheck.startedAt && (c.status || "backlog") === "backlog");
  if (check && (now >= at ? !going : today && st.sydneyDay(st.toMs(check.weeklyCheck.settledAt)) === st.sydneyDay(at))) out.make = { check, at: Math.max(at, now), extra: false };
  else out.waits = now >= at;
  return out;
}

// One ticket of the series as a run in the panel, or null when it was archived before it ever started.
const RUN_SUMMARY = { "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved" };
function runRow(t) {
  const run = st.onceRun(t);
  if (!run && (t.status || "backlog") !== "published-live") return null;
  const live = t.status === "published-live" || (t.status === "archived" && t.mergedAt);
  const r = run || { at: st.toMs(t.createdAt), state: "completed", reason: "" };
  return {
    itemId: t.id, title: t.title || "", state: live ? "completed" : r.state, at: new Date(r.at),
    reason: live ? "" : r.reason || "", summary: live ? "Live on the website" : RUN_SUMMARY[t.status] || "",
  };
}
// The automation's half of the record: the next ticket and the ones before it, newest first.
function seriesState(tickets, series, now, plan = null) {
  const { settings, upcoming } = sweepPlan(tickets, series, now);
  const next = plan && !plan.waits ? plan.plan && plan.plan.at : NaN;
  const runs = (tickets || []).filter((t) => t !== upcoming).map(runRow).filter(Boolean);
  const have = new Set((tickets || []).map((t) => t.id));
  const kept = (Array.isArray(series.runs) ? series.runs : []).filter((r) => r && r.itemId && r.state !== "running" && !have.has(r.itemId)).map((r) => ({ ...r, at: new Date(st.toMs(r.at)) }));
  return {
    nextItemId: upcoming ? upcoming.id : null,
    nextRunAt: !settings.enabled || settings.paused ? null : upcoming ? new Date(st.toMs(upcoming.scheduledBuildAt)) : Number.isFinite(next) ? new Date(next) : null,
    runs: [...runs, ...kept].sort((a, b) => b.at - a.at).slice(0, 60),
  };
}

// ── The brief ──────────────────────────────────────────────────────────────
// Which page answers a visibility question, from the Answer Engine's entries: the one written for
// it, else the one asking the same thing. A published answer before an approved or proposed one.
const STANDING = ["published", "approved", "proposed"];
function ownerPages(entries) {
  const byRef = new Map(), byKey = new Map();
  const live = (entries || []).filter((e) => STANDING.includes(e.status) && e.ownerPath).sort((a, b) => STANDING.indexOf(a.status) - STANDING.indexOf(b.status) || a.order - b.order);
  for (const e of live) {
    if (e.source.kind === "visibility" && e.source.ref && !byRef.has(e.source.ref)) byRef.set(e.source.ref, e);
    const k = bank.questionKey(e.question);
    if (k && !byKey.has(k)) byKey.set(k, e);
  }
  return (q) => { const e = byRef.get(q.id) || byKey.get(bank.questionKey(q.text)); return e ? { path: e.ownerPath, status: e.status } : null; };
}

// A question that names one competitor belongs on that competitor's comparison page, whatever page answers it
// now (ticket q7L6Cy5Gm5tngSw6Ri1B): that page, marked `rival`, when none does or a feature or industry page does.
function pageFor(page, q) {
  const path = bank.rivalPageFor(q.text);
  return path && !(page && bank.isComparisonPage(page.path)) ? { path, status: "", rival: true } : page;
}

const latestOf = (rows, ok) => rows.filter(ok).sort((a, b) => (a.runDate < b.runDate ? 1 : -1))[0] || null;
const isWebRow = (r) => core.WEB_SURFACES.includes(r.surface) && r.siteRank != null;
// A question's AI answers over the checks a brief covers, together: {runDate (the last), from, of (answers), named
// and cited (whether half of them or more do, how many in namedIn and citedIn), vendors: [{name, n}] and
// sources: [{name, n}], the most frequent first, equal ones in the order the latest answer gives them}. One
// check: that answer as it is.
function answersOf(rows) {
  if (!rows.length) return null;
  const list = rows.slice().sort((a, b) => (a.runDate < b.runDate ? 1 : -1)), of = list.length;
  const tally = (k) => {
    const by = new Map();
    for (const r of list) for (const name of new Set(r[k])) { const id = k === "otherVendors" ? (core.vendorOf(name) || { key: name }).key : name; const cur = by.get(id) || { name, n: 0 }; cur.n++; by.set(id, cur); }
    return [...by.values()].map((x, i) => ({ x, i })).sort((a, b) => b.x.n - a.x.n || a.i - b.i).map((y) => y.x);
  };
  const cites = list.filter((r) => r.cited != null), namedIn = list.filter((r) => r.named).length, citedIn = cites.filter((r) => r.cited).length;
  return { rows: list, runDate: list[0].runDate, from: list[of - 1].runDate, of, namedIn, named: namedIn * 2 >= of, citedIn, citedOf: cites.length, cited: cites.length ? citedIn * 2 >= cites.length : null, vendors: tally("otherVendors"), sources: tally("citedSources") };
}
// Why a question is in the brief, furthest behind first. The first three are the ticket's order;
// the last two only fill a group up to three.
const REASONS = [
  ["leader", (x) => x.behind && x.leaders.length > 0, (x) => `${x.ai.of > 1 ? "The AI answers name" : "The AI answer names"} ${core.vendorNames(x.leaders)}, the leader${x.leaders.length > 1 ? "s" : ""}, ${x.ai.of > 1 && x.ai.namedIn ? "more often than" : "and not"} Personalisation Hub.`],
  ["cited", (x) => x.ai && x.ai.cited && x.ai.named === false, () => "personalisationhub.com is cited but Personalisation Hub is not named."],
  ["ranked", (x) => core.isTop10(x.rank) && x.rank >= 4 && !(x.ai && x.ai.named), (x) => `personalisationhub.com ranks ${x.rank} on Google: close to the top, not there yet.`],
  ["others", (x) => x.behind && x.others.length > 0, (x) => `${x.ai.of > 1 ? "The AI answers name" : "The AI answer names"} ${core.vendorNames(x.others.slice(0, 3))} ${x.ai.of > 1 && x.ai.namedIn ? "more often than" : "and not"} Personalisation Hub.`],
  ["absent", (x) => !(x.ai && x.ai.named), (x) => (core.isTop10(x.rank) ? `personalisationhub.com ranks ${x.rank} on Google, but no AI answer names Personalisation Hub.` : "Personalisation Hub is not in the top 10, nor in an AI answer.")],
];
// One question as the brief sees it, from its group's rows, or null when it was never checked or no REASONS
// tier fits: {id, text, location, ai, web, rank, behind, others, leaders, notShown, i, tier, reason, why}.
// ai: its answers since `since` (a run date, not included), or its last one when it has none since.
// competitors: the group's; leaders: those of its target to beat; i: its place in the list.
function describeQuestion(q, i, rows, competitors, leaders, since) {
  const mine = rows.filter((r) => r.questionId === q.id), answers = mine.filter(fixes.isAnswerRow);
  const newest = latestOf(answers, () => true), fresh = answers.filter((r) => r.runDate > since);
  const ai = answersOf(fresh.length ? fresh : newest ? [newest] : []), web = latestOf(mine, isWebRow);
  if (!ai && !web) return null;
  // A competitor these answers name more often than Personalisation Hub.
  const named = (list) => (ai ? list.filter((k) => ai.rows.filter((r) => core.namesCompetitor(r, k)).length > (ai.of > 1 ? ai.namedIn : 0)) : []);
  const x = {
    id: q.id, text: q.text, location: q.location, ai, web, rank: web ? web.siteRank : null, i,
    behind: Boolean(ai) && ai.named === false, others: named(competitors), leaders: named(leaders),
    notShown: Boolean(latestOf(mine, (r) => core.isNotShown(r) && (!ai || r.runDate > ai.runDate))),
  };
  const tier = REASONS.findIndex(([, ok]) => ok(x));
  return tier < 0 ? null : { ...x, tier, reason: REASONS[tier][0], why: REASONS[tier][2](x) };
}
// Furthest behind first: no open fix, the REASONS order, the most leaders and competitors named, the better
// rank, then the list's own order.
function byGap(a, b) {
  return Number(Boolean(a.underWay)) - Number(Boolean(b.underWay)) || a.tier - b.tier || b.leaders.length - a.leaders.length || b.others.length - a.others.length
    || (core.isTop10(a.rank) && core.isTop10(b.rank) ? a.rank - b.rank : 0) || a.i - b.i;
}
// The open fixes: question id -> the first ticket in the work list that targets it and is not live.
function openFixes(work) {
  const out = new Map();
  for (const w of work || []) if (!w.liveOn) for (const id of core.workTargets(w)) if (!out.has(id)) out.set(id, { id: w.id, title: w.title, column: w.column });
  return out;
}
// The questions for each focus group's part of the brief: {groups: [{slug, name, gap, questions: [{id, text,
// ai, rank, why, page, underWay}]}], leftOut, held}. Left out of the groups, the next questions by gap taking their
// places: leftOut, the questions that need another approach (fixResults), and held, those whose live fix
// still waits for its 14 days of checks. since: the run date of the last ticket's check. A question an open fix already targets comes after the others, whatever
// its gap, and names that fix.
function briefQuestions({ questions, checks, entries, work, results, since = "" }) {
  const pageOf = ownerPages(entries), underWay = openFixes(work);
  const fixed = results || fixes.fixResults(questions, checks, work);
  const stuck = new Set(fixed.filter((r) => r.verdict === "another-approach").map((r) => r.id));
  const waiting = new Set(fixed.filter((r) => r.verdict === "waiting").map((r) => r.id));
  const report = new Map(fixes.gapReport(questions, checks).map((g) => [g.slug, g]));
  const leftOut = [], held = [];
  const groups = core.VIS_FOCUS_GROUPS.map((slug) => {
    const rows = checks.filter((r) => r.industry === slug), gap = report.get(slug) || null;
    const competitors = core.trackedVendors(slug, rows.filter(fixes.isAnswerRow)).competitors;
    const found = [];
    questions.filter((q) => q.active && q.industry === slug).sort((a, b) => a.order - b.order).forEach((q, i) => {
      const x = describeQuestion(q, i, rows, competitors, gap ? gap.leaders : [], since);
      if (!x) return;
      if (stuck.has(q.id)) leftOut.push(q.id);
      else if (waiting.has(q.id)) held.push(q.id);
      else found.push({ ...x, page: pageFor(pageOf(q), q), underWay: underWay.get(q.id) || null });
    });
    return { slug, name: core.industryLabel(slug), gap, questions: found.sort(byGap).slice(0, PER_GROUP) };
  });
  return { groups, leftOut, held };
}
// textMax: a longer question is cut there; its id, and the ticket's target questions, still name it in full.
function questionLines(x, n, max, textMax) {
  const a = x.ai, many = a && a.of > 1;
  const names = a ? a.vendors.slice(0, max).map((v) => (many ? `${v.name} (${v.n})` : v.name)) : [];
  const more = a && a.vendors.length > names.length ? ` and ${a.vendors.length - names.length} more` : "";
  const ph = !a ? "" : many ? `named in ${a.namedIn} of ${a.of}${a.citedOf ? `, cited in ${a.citedIn} of ${a.citedOf}` : ""}` : `${a.named ? "named" : "not named"}${a.cited == null ? "" : a.cited ? ", cited" : ", not cited"}`;
  const answer = !a ? (x.notShown ? "did not show in the last check." : "not checked yet.")
    : `(${many ? `${a.of} answers, ${a.from} to ${a.runDate}` : a.runDate}) ${names.length ? `${many ? "name, with how many of them do" : "names, in this order"}: ${names.join(", ")}${more}` : many ? "name no vendor" : "names no vendor"}. Personalisation Hub: ${ph}.${x.notShown ? " It did not show in the check since." : ""}`;
  return [
    `${n}. ${x.text.length > textMax ? `${x.text.slice(0, textMax - 1).trim()}…` : x.text} (${x.id})${x.location ? `, searched from ${x.location}` : ""}`,
    `   - Why: ${x.why}`,
    `   - AI answer${many ? "s" : ""}: ${answer}`,
    `   - Sources it used: ${a && a.sources.length ? a.sources.slice(0, max).map((s) => s.name).join(", ") : "none recorded"}`,
    `   - Personalisation Hub's rank on Google: ${core.rankText({ siteRank: x.rank }).replace(/^–?$/, "not checked").replace(/^N/, "n")}`,
    `   - Owner page: ${x.page ? `${x.page.path}${x.page.rival ? " (the comparison page of the competitor it names)" : x.page.status === "published" ? "" : ` (${x.page.status})`}` : "no page answers this"}`,
    ...(x.underWay ? [`   - A fix for it is already on its way: "${x.underWay.title.slice(0, 120)}" (${x.underWay.column}). Read it first and add only what it does not do.`] : []),
  ];
}
// max: how many vendors and sources to name for each question.
function briefText({ runDate, brief, max, runs, textMax = Infinity }) {
  const asked = brief.groups.filter((g) => g.questions.length);
  const body = asked.flatMap((g) => ["", `### ${g.name}`, ...(g.gap ? [`Share of Google's AI answers: ${fixes.gapLine(g.gap)}. ${fixes.weekLine(g.gap)}.`] : []), ...g.questions.flatMap((x, i) => questionLines(x, i + 1, max, textMax))]);
  const text = [
    "## Outcome",
    `Answer Engine fixes from ${runs.length > 1 ? `the ${runs.length} checks of ${longDate(runs[0])} to ${longDate(runDate)}` : `the check of ${longDate(runDate)}`}. Goal: Personalisation Hub is named in Google's AI answer to each question below, and closes on the leading vendor in each group.`,
    ...body, "",
    ...(brief.leftOut.length ? [`Left out: ${brief.leftOut.length} question${brief.leftOut.length === 1 ? "" : "s"} whose fixes changed nothing in 14 days. The check's comment lists what needs another approach.`, ""] : []),
    ...(brief.held.length ? [`Not asked for yet: ${brief.held.length} question${brief.held.length === 1 ? "" : "s"} whose fix is live and waits for its 14 days of checks.`, ""] : []),
    "Build, for each question:",
    "1. On its owner page, an answer-first section: the question as the heading, a direct answer of 40 to 60 words, then steps or a short table. Where no page answers it, put the section on the page that fits best, or on a new page in the same pattern. A question, table or section that names a competitor goes on that competitor's comparison page (/<competitor>-alternative/), never on a feature or industry page: the Answer Engine refuses it there.",
    "2. Sourced statements only. Every statement about another vendor has a source and passes the fact check before it is published. No invented prices, customers or features.",
    "3. Each question goes through the Answer Engine with one owner page, proposed for approval, so it has FAQ schema; llms.txt and the page's markdown twin follow.",
    "4. This ticket's target questions are already set. If a question is dropped or added, change them on the ticket, so the next checks report on the right ones.",
    "",
    "## Test steps",
    "1. Open the preview of each page changed: every question above has a section with the question as its heading, a direct answer of 40 to 60 words, then steps or a table.",
    "2. Every statement about another vendor shows its source, and no price, customer or feature appears without one.",
    "3. In Support › Answer Engine each question has one owner page.",
    "4. After this ticket is live, the comment of each check that closes and Search & AI visibility show each question before and after; the result is given after 14 days.",
    "",
    "## Dependencies",
    "None",
    "",
    "## Spec reference",
    'PH Website README, the "Answer-first sections" of ticket LfaRMA7R22tpixAwyTDK. Console MCP guide, "Answer Engine over MCP" and "The fact check gate".',
  ].join("\n");
  return text;
}
// The whole new ticket, or null when no question needs a fix. runDate: the last check's; since: the run date of
// the check the last ticket was made from; at: its start (else today at `time`, or now when that has passed).
function ticketFor({ runDate, since = null, time, at: start = null, questions, checks, entries, work, now }) {
  const oldest = core.addDays(runDate, -LOOK_BACK_DAYS), from = since && since > oldest ? since : since ? oldest : core.addDays(runDate, -core.PERIOD_DAYS);
  const runs = [...new Set(checks.filter((r) => r.runDate > from && r.runDate <= runDate && core.isGoogleRow(r)).map((r) => r.runDate))].sort();
  const brief = briefQuestions({ questions, checks, entries, work, since: from, results: fixes.fixResults(questions, checks, work, st.sydneyDay(now)) });
  const targets = brief.groups.flatMap((g) => g.questions.map((q) => q.id));
  if (!targets.length) return null;
  // Long answers: fewer names and sources each, then shorter question texts, never fewer questions.
  const texts = [[20], [8], [4], [2], [1], [1, 120]].map(([max, textMax]) => briefText({ runDate, brief, max, runs, textMax }));
  const desc = texts.find((t) => t.length <= DESC_MAX) || texts[texts.length - 1];
  const at = start || startFor(time, now, now), stamp = new Date(now);
  return {
    id: idFor(runDate), at, targets,
    fields: {
      projectId: PROJECT_ID, title: titleFor(runDate), desc, type: "feature", status: "backlog", category: "PH Website",
      targetQuestionIds: targets, scheduledBuildAt: new Date(at), scheduledBuildBy: null, scheduleSeriesId: SERIES_ID,
      createdByEmail: "backlog-automation", createdVia: "automation", createdAt: stamp, updatedAt: stamp,
    },
  };
}

// ── The check's comment ────────────────────────────────────────────────────
// "Target to beat": each group's leader, its share and ours over the last 28 days; then the gap in the last 7 days
// and in the 7 before, over the questions answered in both, and what widened it.
function gapText(g) {
  const same = g.week && core.vendorNames(g.week.leaders) === core.vendorNames(g.leaders);
  const widened = g.widened ? ` The gap${same || !g.week.leaders.length ? "" : ` to ${core.vendorNames(g.week.leaders)}`} widened. ${fixes.lostLine(g)}.` : "";
  return `${fixes.gapLine(g)}. ${fixes.weekLine(g)}.${widened}`;
}
function gapLines(questions, checks, runDate) {
  const list = fixes.gapReport(questions, checks).filter((g) => g.runDate === runDate);
  return list.length ? ["Target to beat (share of Google's AI answers):", ...list.map((g) => `- ${g.name}: ${gapText(g)}`)] : [];
}
function resultLines(results) {
  if (!results.length) return ["Did the fixes work: no fix with target questions has gone live yet."];
  const line = (r) => {
    const base = `- ${r.id} (${r.text}), live ${longDate(r.liveOn)}${r.again.length ? ` (fixed again ${r.again.map((x) => longDate(x.liveOn)).join(", ")})` : ""}: ${fixes.VERDICTS[r.verdict]}. Before: ${fixes.snapshotText(r.before)}.`;
    if (!r.after) return base;
    return `${base} After (${longDate(r.after.date)}): ${fixes.snapshotText(r.after)}.${fixes.sameSnapshot(r.after, r.latest) ? "" : ` Latest (${longDate(r.latest.date)}): ${fixes.snapshotText(r.latest)}.`}`;
  };
  return ["Did the fixes work:", ...results.map(line)];
}

// The Answer Engine's entries proposed or held for more than seven days, oldest first: [{id, question, page,
// since, reason}]. docs: the stored entries with their ids. A proposed one counts from when it was
// first proposed, a waiting change to a live one from when it was made.
function waitingAnswers(docs, now) {
  const all = (docs || []).map((d) => ({ e: bank.normaliseEntry(d.id, d), createdAt: st.toMs(d.createdAt) }));
  const entries = all.map((x) => x.e);
  return all.filter(({ e }) => e.status !== "retired" && bank.isWaiting(e)).map(({ e, createdAt }) => {
    const author = bank.authorOf(e);
    const since = e.pending ? st.toMs(author && author.at) || st.toMs(e.updatedAt) : createdAt || st.toMs(author && author.at) || st.toMs(e.updatedAt);
    return { id: e.id, question: e.question, page: e.ownerPath || "no page", since, reason: waitReason(e, entries) };
  }).filter((x) => Number.isFinite(x.since) && now - x.since > WAIT_MS).sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
}
function waitReason(e, all) {
  const g = bank.gateOf(e);
  const holds = g.holds.map((h) => (h.kind === "competitor" ? `names a competitor (${h.names.join(", ")})` : h.kind === "no-source" ? "no source" : "referred by the fact check")).join(" and ");
  if (g.state === "failed") return `failed its fact check${g.review && g.review.reason ? `: ${g.review.reason.slice(0, 160)}` : ""}`;
  if (g.state === "rejected") return "sent back, not reworded yet";
  if (g.state === "held") return `held: ${holds}. ${g.readyForDecision ? "Waits for the account owner's decision" : "Not fact checked yet"}`;
  if (g.state === "needs-review") return "waits for its fact check";
  const stop = bank.publishBlockers(e, all);
  return stop.length ? `passed, but cannot be published: ${String(stop[0].message || stop[0]).slice(0, 160)}` : "passed, not published yet";
}
// Website fixes built but not on the website: [{id, title, column, reason}]. items: every ticket of the
// work list (raw), projects: id -> project, for the release's own state.
function waitingFixes(items, projects, now) {
  const mine = (items || []).filter((i) => i.projectId === PROJECT_ID);
  const project = (projects && projects.get(PROJECT_ID)) || { id: PROJECT_ID };
  const itemsById = Object.fromEntries(mine.map((i) => [i.id, i]));
  const built = mine.filter((i) => ["ready-for-testing", "ready-to-publish"].includes(i.status) || ((i.status || "backlog") === "backlog" && i.patchReady));
  if (!built.length) return [];
  const train = cardState.trainState(project, mine, now, { itemsById });
  return built.map((i) => {
    const s = cardState.cardState(i, project, now, { itemsById, projectItems: mine });
    const release = train.stuckReason ? `. The PH Website release is stuck: ${train.line}` : "";
    return { id: i.id, title: i.title || "", column: core.WORK_COLUMNS[i.status || "backlog"], reason: `${s.line}${release}` };
  });
}
function waitingLines(answers, built, now) {
  const out = [];
  if (answers.length) out.push(`Answer Engine, waiting more than seven days (${answers.length}):`, ...answers.map((a) => `- ${a.question} (${a.id}, ${a.page}): ${Math.floor((now - a.since) / DAY_MS)} days, ${a.reason}.`));
  else out.push("Answer Engine: nothing has waited more than seven days.");
  if (built.length) out.push(`Website fixes built but not live (${built.length}):`, ...built.map((b) => `- ${b.title} (${b.id}): ${b.column}. ${b.reason}.`.replace(/\.\.$/, ".")));
  else out.push("Website fixes built but not live: none.");
  return out;
}
// Everything a check's closing comment adds. withResults: false for a check that ended with nothing checked.
function commentLines({ questions, checks, work, entryDocs, items, projects, runDate, now, withResults = true }) {
  return [
    ...(withResults ? [...gapLines(questions, checks, runDate), ...resultLines(fixes.fixResults(questions, checks, work, st.sydneyDay(now)))] : []),
    ...waitingLines(waitingAnswers(entryDocs, now), waitingFixes(items, projects, now), now),
  ];
}

module.exports = {
  SERIES_ID, KIND, PROJECT_ID, SERIES_NAME, DEFAULT_TIME, TITLE_START, FIRST_FIXES,
  seriesFrom, settingsFrom, recordText, startFor, titleFor, idFor, lastRunDateOf, nextPlan, sweepPlan, seriesState,
  ownerPages, briefQuestions, ticketFor, gapLines, resultLines, waitingAnswers, waitingFixes, waitingLines, commentLines,
};
