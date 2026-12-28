"use strict";
// GENERATED from public/js/rework-log.js by scripts/gen-rework-log-cjs.sh — edit that file, then run this script.
// Why a ticket was sent back, and what the rework cost (ticket
// 9ClIN7yjQo8UPfizcstf, 23 Dec 2026).
//
// Every send-back (a sendBacks entry, functions/test-rounds.js) names one
// cause from the short list below. When the ticket next lands, the same entry
// gets what was done about it and how long it took:
//
//   cause     one of CAUSES' keys. Every new send-back has one (ZLGjnoYj8TVAQkIzn6Qz):
//             the board, the rules, boardApi and MCP refuse one without, and
//             recordSendBack fills it in from what it is about if all else fails.
//             Missing on one from before causes: "Not recorded", never guessed.
//   action    one of ACTIONS' keys, or missing while the ticket is still out.
//   endedAt   ISO time its rework ended: the next landing, or the next
//             send-back when the rebuild was refused before it could land, so
//             the entries of one ticket never count the same minutes twice.
//   minutes   from `at` to `endedAt`.
//   route     how the advisor chose to get the ticket moving (ugWwh1Mvgc0QqSA56lRn):
//             one of ROUTES' keys, or missing on a send-back it never looked at.
//   triageMinutes  from asking the advisor to acting on its decision.
//
// Plain ESM with no imports, no DOM and no Firebase. functions/rework-log.js
// is its generated CommonJS copy (scripts/gen-rework-log-cjs.sh);
// test/rework-log.test.mjs fails if the two drift.

// Most serious first: a review with several findings takes the first that applies.
const CAUSES = [
  { key: "code-wrong", label: "Code wrong", counts: true },
  { key: "docs-wrong", label: "Docs wrong", counts: true },
  { key: "packaging-wrong", label: "Packaging wrong", counts: true },
  // Asked for after the build started, or the ticket could be read two ways.
  { key: "ticket-unclear", label: "Ticket unclear or changed", counts: true },
  { key: "ticket-conflict", label: "Conflict with another ticket", counts: false },
  { key: "unrelated-test", label: "Unrelated test", counts: false },
  // A dead preview link, a deploy or board fault: not the ticket's.
  { key: "pipeline-fault", label: "Pipeline or preview fault", counts: false },
];
const CAUSE_KEYS = CAUSES.map((c) => c.key);
const NOT_RECORDED = "Not recorded";
// What the board says about each route. "fallback" is the usual revert and rebuild
// when the advisor gave no decision in time, or one that failed its check.
const ROUTES = {
  "docs-fix": "document corrected, code kept",
  repackage: "same change put back from the right files",
  "rerun-test": "logged as a flaky test and run again",
  reapply: "same change put back on the latest release",
  rebuild: "rebuilt once with a fix note",
  fallback: "taken off and rebuilt as usual",
};
const ACTIONS = { rebuilt: "rebuilt", patched: "patched", resubmitted: "resubmitted", "carried-on": "carried on" };

// The board's Failed testing categories, each mapped to the cause its dialog fills
// in, which the person may change ("Other" fills in none, so they choose one). Same names as FAILURE_REASON_CATEGORIES in app.js.
const CATEGORY_CAUSES = {
  "Doesn't work as described": "code-wrong",
  "Wrong / unexpected behavior": "code-wrong",
  "Visual or layout issue": "code-wrong",
  "Missing a case the ticket asked for": "code-wrong",
  "Broke something else (regression)": "code-wrong",
  // Nothing is wrong with the ticket: it only cannot ship beside the others.
  "Blocking a release, not a rebuild": "ticket-conflict",
  Other: "code-wrong",
};

// A cause as written by a person or an agent ("docs-wrong", "Docs wrong") → its key, or null.
function causeKey(value) {
  const v = String(value == null ? "" : value).trim().toLowerCase().replace(/[\s_]+/g, "-");
  const hit = CAUSES.find((c) => c.key === v || c.label.toLowerCase().replace(/\s+/g, "-") === v);
  return hit ? hit.key : null;
}
function causeLabel(value) {
  const key = causeKey(value);
  return key ? CAUSES.find((c) => c.key === key).label : NOT_RECORDED;
}
function causeCounts(value) {
  const key = causeKey(value);
  return key ? CAUSES.find((c) => c.key === key).counts : true;
}
// Several findings → the most serious cause, or null when none is valid.
function worstCause(values) {
  const keys = (Array.isArray(values) ? values : [values]).map(causeKey).filter(Boolean);
  return CAUSE_KEYS.find((k) => keys.includes(k)) || null;
}

// The cause of a send-back read from its comment, which names none: the ticket's
// lastFailureReason says it when it is of the same moment. undefined: not known.
function causeAt(reason, at) {
  if (!reason || !(ms(reason.at) === ms(at))) return undefined;
  return worstCause([reason.cause, ...(Array.isArray(reason.causes) ? reason.causes : [])]) || undefined;
}

function ms(v) {
  if (v == null) return NaN;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  return Date.parse(v);
}

// How many times the ticket was built: each landing, and each build refused
// before it could land. A card from before this was stored is read from what
// it does hold: its rounds, or its commits if there are more of those.
function buildsOf(item, round = Number(item && item.testRound) || 0) {
  if (!item) return 0;
  if (item.buildCount != null) return Number(item.buildCount) || 0;
  const len = (a) => (Array.isArray(a) ? a.filter(Boolean).length : 0);
  return Math.max(round, len(item.deployCommits) + len(item.revertedCommits));
}
// All the rework ever, in minutes. Kept apart from the entries because only the last ones are kept.
function reworkMinutesOf(item, sendBacks) {
  if (item && item.reworkMinutes != null) return Number(item.reworkMinutes) || 0;
  return (sendBacks || []).reduce((n, s) => n + (Number(s.minutes) || 0), 0);
}

function formatMinutes(n) {
  const m = Math.max(0, Math.round(Number(n) || 0));
  const h = Math.floor(m / 60);
  return !h ? `${m} min` : m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
const buildsText = (n) => `Built ${n === 1 ? "once" : `${n} times`}`;
// "rebuilt, 43 min"; "" for a send-back from before outcomes were recorded.
function outcomeText(s) {
  if (!s) return "";
  if (!ACTIONS[s.action]) return s.cause === undefined ? "" : "not landed again yet";
  return s.minutes ? `${ACTIONS[s.action]}, ${formatMinutes(s.minutes)}` : ACTIONS[s.action];
}

// "Advisor: document corrected, code kept, decided in 3 min"; "" when the advisor was never asked.
function routeText(s) {
  if (!s || !ROUTES[s.route]) return "";
  const took = formatMinutes(s.triageMinutes);
  return s.route === "fallback" ? `No usable advisor decision after ${took}: ${ROUTES.fallback}` : `Advisor: ${ROUTES[s.route]}, decided in ${took}`;
}

const WEEK_DAYS = 7;
// The weekly roll-up. `logs` is one sendBacks array per ticket. A send-back
// and its minutes belong to the day it was sent back, so the roll-up is
// exactly the sum of the tickets' own logs. `open`: not landed again yet, so no
// minutes (one from before causes may have landed long ago, so it is not called open).
function weeklyRework(logs, now = Date.now(), days = WEEK_DAYS) {
  const since = now - days * 24 * 60 * 60 * 1000;
  const blank = (cause, label) => ({ cause, label, sendBacks: 0, minutes: 0, open: 0 });
  const rows = [...CAUSES.map((c) => blank(c.key, c.label)), blank(null, NOT_RECORDED)];
  const total = blank(null, "Total");
  for (const log of logs || []) {
    for (const s of log || []) {
      const at = ms(s && s.at);
      if (!(at >= since && at <= now)) continue;
      const row = rows.find((r) => r.cause === causeKey(s.cause));
      for (const r of [row, total]) {
        r.sendBacks += 1;
        r.minutes += Number(s.minutes) || 0;
        if (!s.action && s.cause !== undefined) r.open += 1;
      }
    }
  }
  const hours = (r) => ({ ...r, hours: Math.round((r.minutes / 60) * 10) / 10 });
  return {
    days, since: new Date(since).toISOString(),
    // "Not recorded" only while there is one to show.
    byCause: rows.filter((r) => r.cause || r.sendBacks).map(hours),
    total: hours(total),
  };
}

module.exports = { CAUSES, CAUSE_KEYS, NOT_RECORDED, ROUTES, ACTIONS, CATEGORY_CAUSES, causeKey, causeLabel, causeCounts, worstCause, causeAt, buildsOf, reworkMinutesOf, formatMinutes, buildsText, outcomeText, routeText, WEEK_DAYS, weeklyRework };
