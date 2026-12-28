"use strict";
// Testing rounds (ticket hm84opFjizq3vekk0fC1, 14 Nov 2026 board flow review,
// "Flow 4/9").
//
// A ticket that bounced between Backlog and Ready for Testing looked like any
// other ticket: how many times it had been sent back was only ever worked out
// from note text (public/js/rejection-summary.js) and shown inside two
// modals, the automatic rebuild budget (autoRebuilds) was never shown, and a
// person's Failed testing rebuilt with no cap at all. Measured: 7 of 100
// sampled tickets failed more than once; one took 4 builds and 3 human fails.
//
// So the loop is stored on the card, as pipeline fields only the automation
// and the Cloud Functions (MCP) write (firestore.rules → itemPipelineFields):
//
//   testRound         1 on first arrival in Ready for Testing, +1 on each
//                     later arrival that follows a counted send-back.
//   sendBacks         [{at, by: "person"|"tests"|"review"|"automation", who,
//                     category, line, counted, cause, action, endedAt,
//                     minutes, route, triageMinutes}], newest last, the last
//                     30 kept. From `cause` on it is the rework log: why, what
//                     was done, how long, the advisor's route (rework-log.js).
//   sendBackCount     every send-back ever (not capped).
//   countedSendBacks  the send-backs that count towards the advisor taking over.
//   buildCount        every build: each landing, and each refused before landing.
//   reworkMinutes     all the rework ever, from send-back to landing again.
//
// A send-back that is not the ticket's fault is recorded with counted: false
// and adds no round: "Blocking a release, not a rebuild", a ticket held
// because main was broken, a red that passed when re-run (flaky), and any whose
// cause is "unrelated test" or "conflict with another ticket". A build the
// automation refuses before it lands (by "automation") is recorded uncounted
// too: autoRebuilds already limits those.
//
// The advisor takes over (ugWwh1Mvgc0QqSA56lRn, 23 Dec 2026): from the 2nd
// counted send-back on, the advisor owns the ticket (takesOver). It writes the
// fix plan and directs the build until the ticket passes; no person is asked.
// Every send-back goes to the advisor first anyway (functions/triage.js), which
// records its route and minutes on the entry (recordRoute). A send-back does not
// spend autoRebuilds, which is left to the other automatic rebuilds (a migration
// number clash, a section left unfilled).
//
// Shared by scripts/run-backlog-automation.js, functions/mcp-server.js and
// scripts/backfill-test-rounds.js. public/js/test-rounds-view.js is the
// browser's read side (a browser module can't require this file).

const rework = require("./rework-log");

const SEND_BACKS_KEPT = 30;
const NO_REBUILD_CATEGORY = "Blocking a release, not a rebuild";
// The advisor owns the ticket from this many counted send-backs on.
const TAKE_OVER_AT = 2;
// From this round a ticket is "in a testing loop" (the board's own copy is in
// public/js/test-rounds-view.js).
const LOOP_ROUND = 3;
// Who flagged a ticket at the old cap (until 23 Dec 2026): such cards still get
// going by themselves (run-backlog-automation.js → oldFlagPlan, autoAnswerPlan).
const LOOP_FLAG_SET_BY = "test-rounds";
const LINE_MAX = 280;
const ON_BOARD = ["ready-for-testing", "ready-to-publish", "published-live", "archived"];

function timeMs(v) {
  if (v == null) return NaN;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  return Date.parse(v);
}
function toIso(v) {
  const ms = timeMs(v);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
const clip = (s) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX - 1)}…` : s);
function firstSentence(s) {
  const t = String(s || "").trim().split("\n")[0];
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  return clip((m ? m[1] : t).replace(/[.]$/, ""));
}

function isCountedCategory(category) {
  return category !== NO_REBUILD_CATEGORY;
}

// A short key for what was said, so the same words sent back twice are known to
// be the same feedback whatever their case, spacing or punctuation. The advisor
// is told when a person had to say the same thing again (functions/triage.js).
function feedbackKeyOf(text) {
  const t = String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return `${t.length.toString(36)}-${h.toString(36)}`;
}

// One send-back as stored. `line` is the one line a tester reads ("Sent back
// last time: <line>"): the failing test for an automatic send-back
// (summary), the first sentence of what a person wrote otherwise.
// `cause: undefined` (a card read from its old notes) leaves the field out: the
// entry is from before causes, and "Not recorded" is never filled in later.
// `action` closes the entry at once: the ticket carried on where it was.
function sendBackEntry({ at, by, who, category, text, summary, line, counted, feedbackKey, cause, action } = {}) {
  const cat = String(category || "Other");
  const key = rework.causeKey(cause);
  return {
    at: toIso(at) || new Date().toISOString(),
    by: ["tests", "review", "automation"].includes(by) ? by : "person",
    who: String(who || (by === "tests" || by === "automation" ? "automation" : by === "review" ? "ph-reviewer" : "a tester")).slice(0, 200),
    category: cat.slice(0, 120),
    line: clip(String(line || summary || firstSentence(text) || cat)),
    counted: (counted === undefined ? isCountedCategory(cat) : !!counted) && rework.causeCounts(key),
    feedbackKey: feedbackKey || feedbackKeyOf(text || line || summary || cat),
    ...(cause === undefined ? {} : { cause: key }),
    ...(rework.ACTIONS[action] ? { action, endedAt: toIso(at) || new Date().toISOString(), minutes: 0 } : {}),
  };
}

// The send-back a card's lastFailureReason describes, or null when it holds
// none. action "review-kickback" is the Review Batch's; a card ejected by the
// automation carries category "tests".
function sendBackFromFailureReason(item, who) {
  const r = item && item.lastFailureReason;
  if (!r || typeof r !== "object" || Number.isNaN(timeMs(r.at))) return null;
  const by = r.action === "review-kickback" ? "review" : (r.category === "tests" ? "tests" : "person");
  const cause = reasonCause(r, by);
  // A review's finding is known by its cause, not by a tester's category.
  const category = by === "review" && cause ? rework.causeLabel(cause) : r.category;
  return sendBackEntry({ at: r.at, by, who: who || r.who || undefined, category, text: r.text, summary: r.summary, cause });
}
// The cause a lastFailureReason names: its own (`cause`, and a review's
// `causes`, one per finding: the most serious wins), else the one a person's
// category maps to (likelyCause).
function reasonCause(r, by) {
  return rework.worstCause([r.cause, ...(Array.isArray(r.causes) ? r.causes : [])]) || likelyCause({ by, category: r.category, summary: r.summary || r.text });
}
// Every send-back has a cause. The board, the rules, boardApi and MCP refuse one that
// names none; if one still gets here (an old tab, a session on old instructions), this
// is the best reading of what it does say, and "code wrong" when it says nothing.
function likelyCause({ by, category, summary, line, text } = {}) {
  if (category === "main is broken" || category === "flaky") return "unrelated-test";
  if (by === "tests") return testCause(summary || line || text);
  return rework.causeKey(category) || rework.CATEGORY_CAUSES[category] || "code-wrong";
}
// What a failed train test was about, from its one-line summary: a test that
// names a document, or a generated copy left out of the patch, says so itself.
// Anything else that fails with the ticket and passes without it is its code.
function testCause(summary) {
  const t = String(summary || "");
  if (/\bgen-[\w-]+\.sh\b|\bversion\.js\b/i.test(t)) return "packaging-wrong";
  if (/\b[\w-]+\.md\b|\bboard-docs\.json\b|\bdocs?-(?:impact|sync)\b/i.test(t)) return "docs-wrong";
  return "code-wrong";
}

// ── Reading the loop off a card, stored fields first, notes for old cards ──
// The same rules as rejectionsOf (public/js/rejection-summary.js) — kept in
// step by test/test-rounds.test.js, which runs both on the same notes.
const NOTE_RULES = [
  { re: /^Sent back automatically \(Failed testing \[([^\]]+)\]\):\s*/, by: "tests",
    line: (rest) => (/^Why: /.test(rest) ? clip(rest.slice(5).split("\n")[0].replace(/[.]$/, "")) : firstSentence(rest)) },
  { re: /^Failed testing \[([^\]]+)\](?: \(via MCP\))?:\s*/, by: "person", line: (rest, cat) => `${cat}: ${firstSentence(rest)}` },
  { re: /^Ejected from train \[([^\]]+)\]:\s*/, by: "person", line: (rest, cat) => `${cat}: ${firstSentence(rest)}` },
  { re: /^Not sent back: main is broken, not this ticket\.\s*/, by: "tests", held: true,
    line: (rest) => { const m = rest.match(/\)\s*:\s*(.+?)\. It stays where it is/); return clip(m ? `main is broken: ${m[1]}` : "main is broken, not this ticket"); } },
];
// Oldest first, like sendBacks. A comment names no cause: `reason`, the ticket's
// lastFailureReason, gives it for the send-back of the same time.
function sendBacksFromNotes(notes, reason) {
  const out = [];
  for (const n of Array.isArray(notes) ? notes : []) {
    const text = String((n && n.text) || "");
    for (const r of NOTE_RULES) {
      const m = text.match(r.re);
      if (!m) continue;
      const category = r.held ? "main is broken" : m[1];
      const who = r.by === "tests" ? "automation" : (n.author && n.author !== "viewer" ? n.author : "a tester");
      out.push(sendBackEntry({ at: n.at, by: r.by, who, category, line: r.line(text.slice(m[0].length), m[1]), counted: r.held ? false : isCountedCategory(category), cause: rework.causeAt(reason, n.at) }));
      break;
    }
  }
  return out.sort((a, b) => (timeMs(a.at) || 0) - (timeMs(b.at) || 0));
}

function hasStoredLoop(item) {
  return !!item && (item.sendBackCount != null || Array.isArray(item.sendBacks));
}

// { testRound, sendBacks (oldest first), sendBackCount, countedSendBacks }.
// A card written before this existed is read from its notes.
function loopState(item) {
  if (hasStoredLoop(item)) {
    const sendBacks = Array.isArray(item.sendBacks) ? item.sendBacks.slice() : [];
    return {
      testRound: Number(item.testRound) || 0,
      sendBacks,
      sendBackCount: Number(item.sendBackCount) || sendBacks.length,
      countedSendBacks: item.countedSendBacks != null ? Number(item.countedSendBacks) || 0 : sendBacks.filter((s) => s.counted !== false).length,
    };
  }
  return backfillFields(item || {});
}

// The once-only backfill (scripts/backfill-test-rounds.js) and the read of
// any card it has not reached. testRound: a card on the board now is in
// round 1 + its counted send-backs; one in Backlog last ran in round
// `counted` (0 if it never reached testing).
function backfillFields(item) {
  const all = sendBacksFromNotes(item && item.notes, item && item.lastFailureReason);
  const counted = all.filter((s) => s.counted).length;
  const onBoard = ON_BOARD.includes(item && item.status);
  return {
    testRound: onBoard ? counted + 1 : counted,
    sendBacks: all.slice(-SEND_BACKS_KEPT),
    sendBackCount: all.length,
    countedSendBacks: counted,
  };
}

// The fields to write for one more send-back, or null when this exact one
// (same `at`) is already recorded — the MCP tool and ejectRedCulprits write
// theirs at once, processRevertFromTrain records the browser's later.
function recordSendBack(item, entry) {
  if (!entry) return null;
  // The comments alone: this entry says more than lastFailureReason's cause.
  const s = loopState({ ...item, lastFailureReason: null });
  // Already there. On a card with no stored fields that means its notes hold
  // it (the board's Failed testing writes the note with the same `at`): store
  // what the notes say, so the card is not read from notes again.
  // A note holds no cause, so the entry read from it takes this one's.
  const e = sendBackEntry({ ...entry, cause: rework.causeKey(entry.cause) || likelyCause(entry) });
  const i = s.sendBacks.findIndex((x) => timeMs(x.at) === timeMs(entry.at));
  if (i >= 0) {
    const had = s.sendBacks[i];
    if ("cause" in had || !e.cause) return hasStoredLoop(item) ? null : { ...s };
    const { cause, action, endedAt, minutes } = e;
    const counted = had.counted !== false && e.counted;
    const full = { ...had, counted, cause, ...(action ? { action, endedAt, minutes } : {}), ...(e.by === "review" ? { by: e.by, category: e.category } : {}) };
    return {
      ...s, sendBacks: s.sendBacks.map((x, n) => (n === i ? full : x)),
      countedSendBacks: s.countedSendBacks - (had.counted !== false && !counted ? 1 : 0),
    };
  }
  return {
    sendBacks: s.sendBacks.concat(e).slice(-SEND_BACKS_KEPT),
    sendBackCount: s.sendBackCount + 1,
    countedSendBacks: s.countedSendBacks + (e.counted ? 1 : 0),
    // Stored once, so a card that had none is not read from notes again.
    testRound: s.testRound,
  };
}

// A build the automation would not land (it clashed with another ticket, or was
// handed over wrong): a send-back like any other, and one more build. {} when
// this exact one is already recorded.
function refusedBuild(item, { at = new Date(), cause, line } = {}) {
  const fields = recordSendBack(item, { at, by: "automation", category: "Not landed", line, cause, counted: false });
  return fields ? { ...fields, buildCount: rework.buildsOf(item, fields.testRound) + 1 } : {};
}

// Ends the rework of the send-backs still open when the ticket lands. Entries
// from before causes were recorded (no `cause` field) may have landed long ago
// without anyone noting it, so of those only the newest can still be open, and
// only while the card is off the board.
function closeSendBacks(sendBacks, { at, action, onBoard }) {
  let minutes = 0;
  const closed = sendBacks.map((s, i) => {
    const last = i === sendBacks.length - 1;
    if (s.action || !((last && !onBoard) || "cause" in s) || Number.isNaN(timeMs(s.at))) return s;
    const endedAt = last ? at : sendBacks[i + 1].at;
    const took = Math.max(0, Math.round((timeMs(endedAt) - timeMs(s.at)) / 60000));
    minutes += took;
    return { ...s, action: last && rework.ACTIONS[action] ? action : "rebuilt", endedAt: toIso(endedAt), minutes: took };
  });
  return { closed, minutes, changed: closed.some((s, i) => s !== sendBacks[i]) };
}

// Arriving in Ready for Testing: round 1 the first time, and one more after
// each counted send-back. An uncounted one (taken off a release, held for a
// red main, a flaky red) adds no round.
// It also counts the build and ends the rework of the send-back it answers:
// `action` is what was done about it, `at` when it landed. `built: false` when
// nothing was built: the ticket stayed on the train, or the very same change went
// back on it (functions/triage.js).
function arrivalFields(item, { at = new Date(), action = "rebuilt", built = true } = {}) {
  const s = loopState(item);
  const fields = { testRound: Math.max(s.testRound, s.countedSendBacks + 1, 1), buildCount: rework.buildsOf(item, s.testRound) + (built ? 1 : 0) };
  const { closed, minutes, changed } = closeSendBacks(s.sendBacks, { at, action, onBoard: ON_BOARD.includes(item && item.status) });
  if (!changed) return fields;
  return {
    ...fields, sendBacks: closed, sendBackCount: s.sendBackCount, countedSendBacks: s.countedSendBacks,
    reworkMinutes: rework.reworkMinutesOf(item, s.sendBacks) + minutes,
  };
}

// Does the advisor own this ticket now?
function takesOver(item) {
  return loopState(item).countedSendBacks >= TAKE_OVER_AT;
}

// Writes the advisor's route on the send-back it decided about: { route,
// triageMinutes }, and the cause it found, when it names another one than was
// recorded. `at` is the send-back's own time. A cause that does not count takes
// the round back, but never for a person's send-back: their feedback counts
// whatever the advisor calls it. null when there is no such entry.
function recordRoute(item, { at, route, triageMinutes = 0, cause } = {}) {
  const s = loopState(item);
  const i = s.sendBacks.findIndex((x) => timeMs(x.at) === timeMs(at));
  if (i < 0 || !rework.ROUTES[route]) return null;
  const had = s.sendBacks[i];
  const key = rework.causeKey(cause) || rework.causeKey(had.cause);
  const wasCounted = had.counted !== false;
  const counted = wasCounted && (had.by === "person" || rework.causeCounts(key));
  const entry = { ...had, cause: key, counted, route, triageMinutes: Math.max(0, Math.round(Number(triageMinutes) || 0)) };
  return {
    sendBacks: s.sendBacks.map((x, n) => (n === i ? entry : x)),
    sendBackCount: s.sendBackCount,
    countedSendBacks: s.countedSendBacks - (wasCounted && !counted ? 1 : 0),
    testRound: s.testRound,
  };
}

// What processRevertFromTrain and the triage request write for a sent-back
// card: the send-back its lastFailureReason describes, unless recorded already.
//   { fields: loop fields to write (or {}), state, latest: that entry or null }
function revertLoopPlan(item, { who } = {}) {
  const entry = sendBackFromFailureReason(item, who);
  const recorded = entry ? recordSendBack(item, entry) : null;
  const state = { ...loopState(item), ...(recorded || {}) };
  return { fields: recorded || {}, state, latest: entry ? state.sendBacks.find((s) => timeMs(s.at) === timeMs(entry.at)) || null : null };
}

module.exports = {
  SEND_BACKS_KEPT, NO_REBUILD_CATEGORY, TAKE_OVER_AT, LOOP_ROUND, LOOP_FLAG_SET_BY,
  isCountedCategory, sendBackEntry, sendBackFromFailureReason, sendBacksFromNotes,
  hasStoredLoop, loopState, backfillFields, recordSendBack, refusedBuild, testCause, arrivalFields,
  takesOver, recordRoute, revertLoopPlan,
};
