"use strict";
// Advisor pre-flight at the build trigger (ticket n32FIBVwZb5OyPXxHDdp,
// 21 Dec 2026). Rob: "The requested model should never, ever block a ticket
// from progressing."
//
// What went wrong: PH Website ticket uTHt578cqPVqGVHvaLL0 (an urgent blog
// rewrite, marked Advanced) was fired at 20:23 UTC on 20 Dec; that session and
// its one restart never sent a heartbeat, so the silent-session sweep marked
// it errored and parked it waiting-on-input ("never-ran", "nothing to
// answer"), and the rebuild sweep parked it again 30 minutes later. Nothing
// was flagged model-unavailable: the cause was a session that never started
// working, made worse by a self-heal that parks a ticket instead of trying
// another model. It moved only when a person switched it to Standard.
//
// A Routine's model is fixed when it is created, so a session cannot change
// its own model. The choice and the fallback therefore live here, in the board
// code that fires the Routines, before a session starts:
//
//   preflightPlan(item)      which model this build fires on, and why
//                            (Fable for video and animation work, always; a
//                            person's choice kept; else cost versus quality:
//                            Standard for copy, content and small fixes,
//                            Advanced (Opus) for complex or multi-file code;
//                            a live fallback overrides the last two)
//   silenceReroute(item)     a session that never heartbeated: re-route to the
//                            next best model (Advanced ↔ Standard), never park
//                            it; a Fable ticket stays queued for Fable
//   fableWaitPlan(item)      a Fable build that found no Fable: queue it again
//                            for Fable promptly, one notice
//
// The review-and-refine half of the pre-flight runs as the session's first
// step, with the Fable advisor (preflightBlock in the fire text): it reads the
// ticket against the Requirements, README, the board and the world, tightens
// Test steps / Dependencies / Spec reference, never the Outcome, and posts one
// "[pre-flight]" note. See ROUTINE_INSTRUCTIONS.md → "Advisor pre-flight".
//
// Pure: no Firebase, no network. Shared by functions/index.js (the fire) and
// scripts/run-backlog-automation.js (the sweeps). test/build-preflight.test.js.

const { suggestModel, explicitModel } = require("./model-suggest");

const MODEL_IDS = { standard: "the standard build model", advanced: "Claude Opus", fable: "Claude Fable 5.2 (claude-fable-5-2)" };
const MODEL_NAMES = { standard: "Standard", advanced: "Advanced (Opus)", fable: "Fable 5.2" };

// Video and animation work (Rob, 21 Dec 2026): animation videos, LinkedIn
// videos, website videos and promotional campaign videos are always built on
// Fable 5.2 and never fall back, because the other models don't do them
// justice. Detected from the title and Outcome even when no model is set.
// Strong phrases count on their own; the bare words count only next to a
// verb of making one, so "the video upload field" or "a CSS transition" in a
// console ticket is not video work.
const VIDEO_PHRASE_RE = /\b(?:animation|animated|explainer|linkedin|website|promo(?:tional)?|campaign|product|marketing|social|launch|demo|brand|teaser|short-form|hero)\s+(?:videos?|clips?|reels?)\b|\banimation\s+(?:videos?|clips?)\b|\bvideo\s+(?:ads?|campaigns?|storyboards?|scripts?|edits?)\b|\bmotion\s+graphics\b|\banimated\s+(?:explainer|sequence|short|logo|intro)s?\b/i;
const VIDEO_WORD_RE = /\b(?:videos?|animations?|reels?)\b/i;
const MAKING_RE = /\b(?:make|makes|making|create|creates|creating|produce|produces|producing|render|renders|rendering|generate|generates|generating|edit|editing|cut|storyboard|storyboarding|animate|animating|film|filming|shoot|shooting|script|scripting|record|recording)\b/i;
// The part of a description a person wrote: everything before "## Test steps".
function outcomeText(desc) {
  const text = String(desc || "");
  const m = text.match(/^\s{0,3}#{1,6}\s*test steps?\b/im);
  return m ? text.slice(0, m.index) : text;
}
function isVideoWork(item) {
  if (!item) return false;
  const text = `${item.title || ""}\n${outcomeText(item.desc)}`;
  if (VIDEO_PHRASE_RE.test(text)) return true;
  // A bare "video"/"animation" within a sentence that also makes one.
  for (const sentence of text.split(/(?<=[.!?\n])\s+/)) {
    if (VIDEO_WORD_RE.test(sentence) && MAKING_RE.test(sentence)) return true;
  }
  return false;
}

// A fallback the silent-session sweep set stays in force for this long, so the
// rebuild it requested (and that rebuild's restart) fires on the new model, and
// a later send-back is planned afresh.
const FALLBACK_TTL_MS = 6 * 60 * 60 * 1000;
// The next best model when one cannot start. Fable has none.
const NEXT_MODEL = { advanced: "standard", standard: "advanced" };

function millis(v) {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  if (typeof v._seconds === "number") return v._seconds * 1000;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : 0;
}

function activeFallback(item, now = Date.now()) {
  const f = item && item.modelFallback;
  if (!f || (f.to !== "standard" && f.to !== "advanced")) return null;
  const at = millis(f.at);
  return at && now - at < FALLBACK_TTL_MS ? f : null;
}

function reasonsText(suggestion) {
  const r = suggestion && Array.isArray(suggestion.reasons) ? suggestion.reasons.map((x) => x && x.text).filter(Boolean) : [];
  return r.join(", ");
}

// Which model this build fires on, and why. → {model, source, reason, video,
// fallbackFrom}. source: "video-rule" | "fallback" | "person" | "pre-flight".
function preflightPlan(item, { suggestion = null, projects = [], now = Date.now() } = {}) {
  const it = item || {};
  if (isVideoWork(it) || it.model === "fable") {
    const named = it.model === "fable" && !isVideoWork(it);
    return {
      model: "fable", source: named ? "person" : "video-rule", video: true, fallbackFrom: null,
      reason: named
        ? "set to Fable 5.2 on the ticket; Fable work never falls back to another model"
        : "video or animation work: always Fable 5.2, never another model (Rob's rule)",
    };
  }
  const fb = activeFallback(it, now);
  if (fb) {
    return { model: fb.to, source: "fallback", video: false, fallbackFrom: fb.from || null,
      reason: `${MODEL_NAMES[fb.from] || "the chosen model"} did not start, so this build was re-routed to ${MODEL_NAMES[fb.to]}${fb.reason ? ` (${fb.reason})` : ""}` };
  }
  if (explicitModel(it)) {
    const m = it.model === "advanced" ? "advanced" : "standard";
    return { model: m, source: "person", video: false, fallbackFrom: null,
      reason: it.modelEscalatedAt && m === "advanced" ? "raised to Advanced after 2 failed rounds; kept unless it cannot start" : `set to ${MODEL_NAMES[m]} on the ticket; kept unless it cannot start` };
  }
  const s = suggestion || it.modelSuggested || suggestModel(it, { projects });
  if (s && s.model === "advanced") {
    return { model: "advanced", source: "pre-flight", video: false, fallbackFrom: null,
      reason: `complex or multi-file code (${reasonsText(s) || "the classifier's call"}): worth Claude Opus` };
  }
  return { model: "standard", source: "pre-flight", video: false, fallbackFrom: null,
    reason: "copy, content or a contained change: the standard model does it well at lower cost" };
}

// The record kept on the card (backlogItems.preflight), shown as
// "Model: … · why" and read back by the sweeps.
function preflightRecord(plan, { buildAttemptId = null, now = Date.now() } = {}) {
  return {
    model: plan.model, source: plan.source, reason: plan.reason, video: !!plan.video,
    fallbackFrom: plan.fallbackFrom || null, buildAttemptId: buildAttemptId || null, at: new Date(now),
  };
}

// One line on the card per fire.
function preflightNote(plan) {
  return `[pre-flight] Model for this build: ${MODEL_NAMES[plan.model]}. Why: ${plan.reason}. ` +
    (plan.model === "fable"
      ? "If no Fable run starts, the ticket stays queued for Fable and is tried again within minutes; it never moves to another model, and nothing else waits on it."
      : "If the session does not send a heartbeat within a few minutes, it is re-routed to the next best model and this card says so; it is never parked for a missing model.");
}

// The review-and-refine instructions every build fire carries. Pure.
function preflightBlock(item, plan) {
  return "\n\n=== ADVISOR PRE-FLIGHT (do this first, after your first heartbeat) ===\n" +
    `The board picked the model for this build before it started: ${MODEL_NAMES[plan.model]} (${plan.reason}). Before you build, review and refine the ticket (ROUTINE_INSTRUCTIONS.md → "Advisor pre-flight"):\n` +
    "- Ask the advisor (the Agent tool, model \"fable\") for a short review of this ticket against the project's Requirements and README, the board (open and recent tickets, conflicts, dependencies, what has shipped) and anything current in the world that bears on it (news for a content ticket, a new model or API release). If the advisor is unavailable, do the review yourself and say so.\n" +
    "- Refine only Test steps, Dependencies and Spec reference (fill gaps, tighten them); they go in the description with your patch. Never change the Outcome or the scope. If the Outcome should change, append ONE note to the ticket's reporter stating the change you suggest (a statement, not a flag; never set blocked for it) and build on the Outcome as written.\n" +
    `- Append one note whose text starts "[pre-flight]": the review summary, what you refined (or "no changes"), and "Model: ${MODEL_NAMES[plan.model]} — ${plan.reason}".\n` +
    "=== END ADVISOR PRE-FLIGHT ===";
}

// A session that never heartbeated (or went quiet and its restart did too):
// what the sweep does instead of parking the card. `next` is
// silentBuildSession's answer. → {action, model, fields, note, notice}
//   action "reroute"  fire again on `model` (the next best), log it
//          "requeue"  fire again on the same model (Fable, or every model
//                     already tried), with one notice for a person
function silenceReroute(item, next, now = Date.now()) {
  const it = item || {};
  const fired = (it.lastFire && it.lastFire.model) || (it.preflight && it.preflight.model) || (it.model === "advanced" ? "advanced" : it.model === "fable" ? "fable" : "standard");
  const why = next && next.kind === "quiet" ? "went quiet" : next && next.kind === "legacy" ? "never reported back" : "sent no heartbeat";
  if (fired === "fable" || isVideoWork(it)) {
    const notice = fableNotice(it, now);
    const wait = noStartWait(it, next, now);
    return {
      action: "requeue", model: "fable",
      fields: { ...wait.fields, ...(notice ? { startNotice: notice } : {}) },
      note: `The ${MODEL_NAMES.fable} build session ${why}. Video and animation work stays on Fable. ${wait.text} No other ticket waits on this one.`,
      notice, retryAt: wait.retryAt,
    };
  }
  const prior = activeFallback(it, now);
  const tried = new Set([...(prior && Array.isArray(prior.tried) ? prior.tried : []), fired]);
  const to = NEXT_MODEL[fired] || "standard";
  if (!tried.has(to)) {
    const fallback = { from: fired, to, at: new Date(now), reason: `the ${MODEL_NAMES[fired]} session ${why}`, tried: [...tried] };
    return {
      action: "reroute", model: to, fields: { modelFallback: fallback },
      note: `Re-routed to ${MODEL_NAMES[to]}: the ${MODEL_NAMES[fired]} build session ${why}, so the advisor pre-flight moved this build to the next best model instead of waiting. Starting it now.`,
      notice: null,
    };
  }
  // Every model has been tried this round: keep trying, every few minutes,
  // starting again from the ticket's own choice, and say so once.
  const notice = noStartNotice(it, now);
  const first = preflightPlan({ ...it, modelFallback: null }, { now }).model;
  const wait = noStartWait(it, next, now);
  return {
    action: "requeue", model: first,
    fields: { modelFallback: { from: fired, to: first, at: new Date(now), reason: "no model started; trying again", tried: [] }, ...wait.fields, ...(notice ? { startNotice: notice } : {}) },
    note: `Build not started on any model (${[...tried].map((m) => MODEL_NAMES[m]).join(", ")} tried), and the board cannot read why. ${wait.text} Nothing to answer.`,
    notice, retryAt: wait.retryAt,
  };
}

// A build that keeps not starting is tried less and less often: at once, then
// after 10, 20, 40 and at most 60 minutes (22 Dec 2026: every few minutes for
// ever used up the very limit it was waiting for). A session that did beat
// first (kind "quiet") starts the count again.
const NO_START_GAPS_MS = [0, 10, 20, 40, 60].map((m) => m * 60 * 1000);
function noStartWait(item, next, now) {
  if (next && next.atOnce) return { retryAt: null, fields: {}, text: "Trying again now." };
  const rounds = next && next.kind === "quiet" ? 0 : Number(item.noStartRounds) || 0;
  const gap = NO_START_GAPS_MS[Math.min(rounds, NO_START_GAPS_MS.length - 1)];
  const retryAt = gap ? new Date(now + gap) : null;
  return { retryAt, fields: { noStartRounds: rounds + 1, startRetryAt: retryAt }, text: gap ? `Tried again by itself in ${gap / 60000} minutes.` : "Trying again now." };
}

// One plain-language notice per waiting spell (startNotice on the card), shown
// on the card until a session for the ticket beats. It waits on nobody.
function noticeActive(item, now = Date.now()) {
  const n = item && item.startNotice;
  if (!n || !n.text) return false;
  const at = millis(n.at);
  const bs = (item && item.buildSession) || {};
  return !(millis(bs.heartbeatAt) > at) && !(millis(bs.reportedAt) > at);
}
function fableNotice(item, now = Date.now()) {
  if (noticeActive(item, now)) return null;
  return { kind: "fable-wait", at: new Date(now),
    text: "Waiting for a Fable 5.2 run: video and animation work is only built on Fable, and none has started yet. It is tried again by itself; nothing to answer, and no other ticket waits on it." };
}
function noStartNotice(item, now = Date.now()) {
  if (noticeActive(item, now)) return null;
  return { kind: "no-model", at: new Date(now),
    text: "Build not started: no session has started on either model (Standard and Advanced were tried). It is tried again by itself; nothing to answer." };
}

// The build session found no Fable (it reports buildSession.status "error"
// with errorMessage starting FABLE_UNAVAILABLE). → null or {due, fields,
// note, notice}: queued for Fable again after FABLE_RETRY_MS.
const FABLE_UNAVAILABLE = "fable-unavailable";
const FABLE_RETRY_MS = 3 * 60 * 1000;
function fableWaitPlan(item, now = Date.now()) {
  const it = item || {};
  if (it.status !== "backlog" || it.patchReady || it.usageLimit || (it.blocked && it.blocked.reason)) return null;
  const bs = it.buildSession || {};
  if (bs.status !== "error" || !String(bs.errorMessage || "").startsWith(FABLE_UNAVAILABLE)) return null;
  const reported = millis(bs.reportedAt) || millis(bs.finishedAt);
  const fired = millis(it.lastFire && it.lastFire.at);
  if (!reported || reported < fired) return null;
  if (now - reported < FABLE_RETRY_MS) return { due: false };
  const notice = fableNotice(it, now);
  return {
    due: true, fields: notice ? { startNotice: notice } : {}, notice,
    note: "No Fable 5.2 run was available to the last build session, so nothing was built on another model. Queued for Fable again now.",
  };
}

module.exports = {
  MODEL_NAMES, MODEL_IDS, FALLBACK_TTL_MS, NEXT_MODEL, NO_START_GAPS_MS, FABLE_UNAVAILABLE, FABLE_RETRY_MS,
  isVideoWork, activeFallback, preflightPlan, preflightRecord, preflightNote, preflightBlock,
  silenceReroute, noticeActive, fableNotice, noStartNotice, fableWaitPlan,
};
