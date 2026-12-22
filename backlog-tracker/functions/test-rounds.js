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
//                     minutes}], newest last, the last 30 kept. The last four
//                     are the rework log: why, what was done, how long
//                     (rework-log.js).
//   sendBackCount     every send-back ever (not capped).
//   countedSendBacks  the send-backs that count towards the loop cap.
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
// The cap (22 Dec 2026): on the 3rd send-back by tests or review, or a person
// repeating the same feedback, the next build goes to the senior model, then
// again at 5, then 7. New or changed feedback from a person does not count
// (capCount). Until then the 3rd counted send-back asked a person.
// That replaces autoRebuilds for send-backs, so there is one number: a test
// send-back no longer spends autoRebuilds, which is left to the other
// automatic rebuilds (a patch that conflicted, a migration number clash).
//
// Shared by scripts/run-backlog-automation.js, functions/mcp-server.js and
// scripts/backfill-test-rounds.js. public/js/test-rounds-view.js is the
// browser's read side (a browser module can't require this file).

const rework = require("./rework-log");

const SEND_BACKS_KEPT = 30;
const NO_REBUILD_CATEGORY = "Blocking a release, not a rebuild";
const FIRST_CAP = 3;
const CAP_STEP = 2;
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
// be the same feedback whatever their case, spacing or punctuation.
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
// category maps to. null when it names none: shown as "Not recorded".
function reasonCause(r, by) {
  const named = rework.worstCause([r.cause, ...(Array.isArray(r.causes) ? r.causes : [])]);
  return named || (by === "person" ? rework.CATEGORY_CAUSES[r.category] || null : null);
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
// Oldest first, like sendBacks.
function sendBacksFromNotes(notes) {
  const out = [];
  for (const n of Array.isArray(notes) ? notes : []) {
    const text = String((n && n.text) || "");
    for (const r of NOTE_RULES) {
      const m = text.match(r.re);
      if (!m) continue;
      const category = r.held ? "main is broken" : m[1];
      const who = r.by === "tests" ? "automation" : (n.author && n.author !== "viewer" ? n.author : "a tester");
      out.push(sendBackEntry({ at: n.at, by: r.by, who, category, line: r.line(text.slice(m[0].length), m[1]), counted: r.held ? false : isCountedCategory(category) }));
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
  const all = sendBacksFromNotes(item && item.notes);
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
  const s = loopState(item);
  // Already there. On a card with no stored fields that means its notes hold
  // it (the board's Failed testing writes the note with the same `at`): store
  // what the notes say, so the card is not read from notes again.
  // A note holds no cause, so the entry read from it takes this one's.
  const e = sendBackEntry(entry);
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
// `action` is what was done about it, `at` when it landed.
function arrivalFields(item, { at = new Date(), action = "rebuilt" } = {}) {
  const s = loopState(item);
  const fields = { testRound: Math.max(s.testRound, s.countedSendBacks + 1, 1), buildCount: rework.buildsOf(item, s.testRound) + 1 };
  const { closed, minutes, changed } = closeSendBacks(s.sendBacks, { at, action, onBoard: ON_BOARD.includes(item && item.status) });
  if (!changed) return fields;
  return {
    ...fields, sendBacks: closed, sendBackCount: s.sendBackCount, countedSendBacks: s.countedSendBacks,
    reworkMinutes: rework.reworkMinutesOf(item, s.sendBacks) + minutes,
  };
}

// The send-backs that count towards the cap (22 Dec 2026). A person sending a
// ticket back with new or changed feedback is asking for more work, not
// showing that the build is stuck, so it adds a round but never brings the cap
// nearer; the same feedback again does, and the same words a third time are
// three send-backs, the first telling included. Tests and reviews count as before.
function capCount(sendBacks) {
  const said = new Map(); // feedback key → times sent back with it
  let n = 0;
  for (const s of sendBacks || []) {
    if (!s || s.counted === false) continue;
    if (s.by === "person") {
      const key = s.feedbackKey || feedbackKeyOf(s.line);
      const times = (said.get(key) || 0) + 1;
      said.set(key, times);
      if (times === 1) continue;
      if (times === FIRST_CAP) n += 1; // the first telling, not counted until now
    }
    n += 1;
  }
  return n;
}

// 3, then 5, 7, … — the capCount at which the ticket goes to the senior model.
function capReached(count) {
  const c = Number(count) || 0;
  return c >= FIRST_CAP && (c - FIRST_CAP) % CAP_STEP === 0;
}
function nextCap(countedSendBacks) {
  const c = Number(countedSendBacks) || 0;
  if (c < FIRST_CAP) return FIRST_CAP;
  return c + (CAP_STEP - ((c - FIRST_CAP) % CAP_STEP));
}

function loopCapReasons(sendBacks, n = FIRST_CAP) {
  return (sendBacks || []).filter((s) => s.counted !== false).slice(-n);
}
// Did this send-back bring the ticket to the cap? Only one that itself counts
// can: new feedback arriving after two failed tests rebuilds as usual.
function capAt(state, latest) {
  if (!latest) return false;
  const before = state.sendBacks.slice(0, state.sendBacks.indexOf(latest));
  // The count can rise by two at once, so ask whether a cap was passed, not hit.
  return capCount([...before, latest]) >= nextCap(capCount(before));
}
// Not a question and not a person's (22 Dec 2026): the senior model reads the
// reasons and makes the call. The automation takes this flag on its next run
// (autoAnswerPlan, kind "sent-back").
function loopCapBlock(state, nowIso = new Date().toISOString()) {
  return {
    reason: "waiting-on-input", kind: "sent-back",
    note: `Sent back ${capCount(state.sendBacks)} times without getting through. It goes to the senior model, which reads every reason, decides what to change and builds it. Nothing to answer.`,
    setBy: LOOP_FLAG_SET_BY,
    setAt: nowIso,
  };
}
function loopCapNote(state) {
  const reasons = loopCapReasons(state.sendBacks);
  return `Sent back ${capCount(state.sendBacks)} times (tests, reviews and repeated feedback; new feedback from a person does not count), so the next build is the senior model's, told to work out why it keeps coming back. Nothing to answer.\n` +
    reasons.map((s, i) => `${i + 1}. ${toIso(s.at) ? `${toIso(s.at).slice(0, 16).replace("T", " ")} ` : ""}${s.by === "tests" ? "tests" : s.by === "review" ? "review" : s.who}: [${rework.causeKey(s.cause) && s.by !== "person" ? rework.causeLabel(s.cause) : s.category}] ${s.line}`).join("\n");
}

// What processRevertFromTrain does once a sent-back card is off its train:
// record the send-back its lastFailureReason describes (unless recorded
// already), then either rebuild or stop at the cap.
//   { fields: loop fields to write (or {}), cap: bool, block, note }
function revertLoopPlan(item, { nowIso, who } = {}) {
  const entry = sendBackFromFailureReason(item, who);
  const recorded = entry ? recordSendBack(item, entry) : null;
  const state = { ...loopState(item), ...(recorded || {}) };
  const latest = entry ? state.sendBacks.find((s) => timeMs(s.at) === timeMs(entry.at)) : null;
  const cap = !!(item && item.rebuildAfterRevert && latest && capAt(state, latest));
  return {
    fields: recorded || {},
    cap,
    block: cap ? loopCapBlock(state, nowIso) : null,
    note: cap ? loopCapNote(state) : null,
    state,
  };
}

module.exports = {
  SEND_BACKS_KEPT, NO_REBUILD_CATEGORY, FIRST_CAP, CAP_STEP, LOOP_FLAG_SET_BY,
  isCountedCategory, sendBackEntry, sendBackFromFailureReason, sendBacksFromNotes,
  hasStoredLoop, loopState, backfillFields, recordSendBack, refusedBuild, testCause, arrivalFields,
  capCount, capAt, capReached, nextCap, loopCapBlock, loopCapNote, revertLoopPlan,
};
