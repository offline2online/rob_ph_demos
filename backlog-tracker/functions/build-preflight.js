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
//   fableDecision(item)      is this ticket Fable's work? The one answer that
//                            the plan, the re-route, the held starts and the
//                            guard on a finished patch all read
//   preflightPlan(item)      which model this build fires on, and why
//                            (Fable for video and animation work; a person's
//                            choice kept; else cost versus quality:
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

const { createHash } = require("crypto");
const { suggestModel, explicitModel } = require("./model-suggest");
const { MODEL_HOLD_SETTER, isModelHold } = require("./card-state");

const MODEL_IDS = { standard: "the standard build model", advanced: "Claude Opus", fable: "Claude Fable 5.2 (claude-fable-5-2)" };
const MODEL_NAMES = { standard: "Standard", advanced: "Advanced (Opus)", fable: "Fable 5.2" };

// Video and animation work (Rob, 21 Dec 2026): animation videos, LinkedIn
// videos, website videos and promotional campaign videos are always built on
// Fable 5.2 and never fall back, because the other models don't do them
// justice. Detected from the title and Outcome even when no model is set.
// Strong phrases count on their own; the bare words count only next to a
// verb of making one, so "the video upload field" or "a CSS transition" in a
// console ticket is not video work.
//
// The bare words are a guess, so they decide only while the model is on Auto
// (YD2gilWYDJ3PZyUeayA6, 30 Dec 2026): app code that mentions motion effects was
// fired on Fable four times although a person had set it to Advanced.
const VIDEO_PHRASE_RE = /\b(?:animation|animated|explainer|linkedin|website|promo(?:tional)?|campaign|product|marketing|social|launch|demo|brand|teaser|short-form|hero)\s+(?:videos?|clips?|reels?)\b|\banimation\s+(?:videos?|clips?)\b|\bvideo\s+(?:ads?|campaigns?|storyboards?|scripts?|edits?)\b|\bmotion\s+graphics\b|\banimated\s+(?:explainer|sequence|short|logo|intro)s?\b/i;
const VIDEO_WORD_RE = /\b(?:videos?|animations?|reels?)\b/i;
const MAKING_RE = /\b(?:make|makes|making|create|creates|creating|produce|produces|producing|render|renders|rendering|generate|generates|generating|edit|editing|cut|storyboard|storyboarding|animate|animating|film|filming|shoot|shooting|script|scripting|record|recording)\b/i;
// The part of a description a person wrote: everything before "## Test steps".
function outcomeText(desc) {
  const text = String(desc || "");
  const m = text.match(/^\s{0,3}#{1,6}\s*test steps?\b/im);
  return m ? text.slice(0, m.index) : text;
}
const ownText = (item) => `${(item && item.title) || ""}\n${outcomeText(item && item.desc)}`;
// A bare "video"/"animation" within a sentence that also makes one.
const makesVideo = (text) => text.split(/(?<=[.!?\n])\s+/).some((s) => VIDEO_WORD_RE.test(s) && MAKING_RE.test(s));

// "Do not use Fable" in the title or Outcome, read sentence by sentence.
//   order     "never build this on Fable", "Fable must not be used", "use Opus
//             instead of Fable": counts wherever it stands
//   short     "no Fable", "Opus, never Fable", "not a Fable ticket": the same words
//             turn up in sentences about Fable work itself ("if no Fable is free,
//             wait"), so they count only with nothing conditional in front of them
// Quoted words, "a build that cannot use Fable", "if you do not use Fable" and
// "Fable's default captions" are about something else.
const FABLE = String.raw`(?:the\s+)?(?:claude[\s-]+)?fable\b(?:[\s-]*5[.-]\d\b)?(?:\s+model\b)?(?!['’]s\b|-[a-z]|\s+(?:default|captions?|subtitles?|voices?|voiceovers?|templates?|presets?|styles?|music|fonts?|watermarks?|footage|clips?|badges?|labels?|chips?|buttons?)\b)`;
const NOT = String.raw`(?:do\s+not|don['’]?t|never|must\s+not|mustn['’]?t|should\s+not|shouldn['’]?t|may\s+not|cannot|can['’]?t)`;
const NO_FABLE_ORDERS = [
  String.raw`(?:\b${NOT}|(?<!\bsay(?:s|ing)? )\bnot to)\s+(?:ever\s+)?(?:be\s+)?(?:use|used|using|build|built|run|fire|fired|send|sent|start|started|put|pick|choose)\s+(?:(?:it|this|them|this ticket|the ticket|the build|this build)\s+)?(?:(?:on|with|by|to|in)\s+)?(?:(?:sonnet|haiku|opus)\s*(?:,|or|and|nor)\s*)*${FABLE}`,
  String.raw`\b${FABLE}\s+(?:(?:must|should|shall|may|can|will|is)\s*(?:not|never)|(?:must|should|ca|wo|is)n['’]?t)\s+(?:(?:to\s+)?(?:ever\s+)?be\s+(?:used|built|run|picked|chosen|fired|started)|(?:build|touch)\s+(?:this|it|the\s+ticket)|allowed|permitted|wanted)\b`,
  String.raw`(?<=^|[\n•,;:()[\]|–—-]\s*|\b(?:please|must|should|shall|and|then|always|to|so|but)\s+)(?:use|build|run|pick|choose|fire)\b(?:(?!\b(?:nothing|none|no)\b)[^.])*?\b(?:instead of|rather than|in place of|other than|anything but|except)\s+${FABLE}`,
  String.raw`\bkeep\s+(?:(?:it|this|this ticket|the ticket|the build|this build)\s+(?:off|away from)\s+${FABLE}|${FABLE}\s+(?:off|away from|out of)\b)`,
].map((s) => new RegExp(s, "gi"));
const NO_FABLE_SHORT_RE = new RegExp(String.raw`\b(?:no|not|isn['’]t|never|avoid|without)\s+(?:(?:on|with|using|for|an?)\s+)?${FABLE}(?!\s+(?:5\.\d\s+)?(?:runs?|sessions?|models?|fallbacks?|quota|limits?|credits?|access|capacity|reviews?|advice|advis[eo]rs?|is|was|are|left|free|available)\b|,?\s+no\s+(?:builds?|tickets?|videos?|starts?|runs?|work|posts?|releases?)\b)`, "gi");
// clauseBefore and clauseAfter cut the text around the words to their own clause: a
// new line, a bullet, a bracket or a dash ends it, so "… when it opens\nDo not use
// Fable" is still an order. The guards inside FABLE and NO_FABLE_SHORT_RE, and
// ADVICE_ONLY_RE, are not cut: saysNoFable ends the clause for them where a line ends
// in "Fable", and an order that ends its line is never only about the review.
const CLAUSE_END_RE = /[\n•()[\]|—]|\s[-–]+\s/;
const clauseBefore = (text) => text.split(CLAUSE_END_RE).pop();
const clauseAfter = (text) => text.split(CLAUSE_END_RE)[0];
// In front of the words: they suppose ("if you do not use Fable") or describe ("a
// build that cannot use Fable"), not order. "App code that must not use Fable" is
// an order.
const SUPPOSED_RE = /\b(?:if|when|whenever|while|unless|until|where)\b[^,;:]*$/i;
const DESCRIBED_RE = /\b(?:that|which|who)\s*$/i;
const CANNOT_RE = /^\s*(?:cannot|can['’]?t)\b/i;
const NEGATION = String.raw`\bcannot\b|\bnever\b|\b(?:do|can|must|should) not\b|n['’]t\b`;
const SHORT_BEFORE_RE = new RegExp(String.raw`\b(?:if|when|whenever|while|unless|until|where|because|there (?:is|was|are|were|be))\b|\b(?:that|which|who) (?:is|are|was|were)\s*$|${NEGATION}`, "i");
const SHORT_AFTER_RE = new RegExp(NEGATION, "i");
// "Do not use Fable for the review" leaves the build alone, but only when review or
// advice is all it covers: "for this ticket or its review" is about the ticket. So
// everything after "Fable" is read, to the end of the sentence (unless the order ends
// its line).
const REVIEW = String.raw`(?:(?:the|its|this|an?|any|your|for|as|code|plan|final|pre-flight)\s+)*(?:review(?:s|er|ers|ing)?|advice|advis[eo]rs?|advising)(?:\s+(?:step|stage|phase|pass))?`;
const ADVICE_ONLY_RE = new RegExp(String.raw`^\s*(?:(?:for|as)\s+${REVIEW}(?:\s*(?:,\s*(?:and|or|nor)?|and/or|and|or|nor|&)\s*${REVIEW})*|to\s+(?:review|advise))`
  + String.raw`(?:\s+(?:(?:of|on|for|in)\s+)?(?:it|(?:this|the|that)(?:\s+(?:ticket|build|work|patch|change|plan|code|time))?))?`
  + String.raw`\s*(?:[.!?;)]*\s*$|(?:[,:(–—-]\s*)?(?:but|so|just|only|please|use|ask|let|keep|because|since|here|today|again|either|build (?:it|this|on|with))\b)`, "i");
function saysNoFable(item) {
  const text = ownText(item).replace(/[*_`]/g, "").replace(/"[^"\n]{0,200}"|“[^”\n]{0,200}”/g, " ");
  // A line that ends in "Fable" ends its clause there, marked with "|": no guard then
  // reads on into "Buttons keep their colour" or "Run the tests" on the next line. The
  // text is read as written too, for an order that runs on ("Fable\nmust not be used").
  const ended = text.replace(/(\bfable\b(?:[^\S\n-]*-?5[.-]\d)?(?:[^\S\n]+model)?)[^\S\n]*\n/gi, "$1 |\n");
  return [ended, text].some((t) => t.split(/(?<=[.!?;])\s+|\n{2,}|\n(?=\s*(?:[-#]|\d+[.)]))/).some((s) => {
    const found = (re, ok) => [...s.matchAll(re)].some((m) => {
      const after = s.slice(m.index + m[0].length);
      // An order at the end of its line is not only about the review.
      return ok(s.slice(0, m.index), after, m[0]) && !ADVICE_ONLY_RE.test(/^[^\S\n]*\n/.test(after) ? "" : after);
    });
    return NO_FABLE_ORDERS.some((re) => found(re, (before, after, words) => !SUPPOSED_RE.test(clauseBefore(before)) && !(DESCRIBED_RE.test(before) && CANNOT_RE.test(words))))
      || found(NO_FABLE_SHORT_RE, (before, after) => !SHORT_BEFORE_RE.test(clauseBefore(before)) && !SHORT_AFTER_RE.test(clauseAfter(after)));
  }));
}

// Is this ticket Fable's work? The one decision every caller follows. Pure.
//   fable   it is built on Fable and never on another model
//   barred  it is not Fable's, whatever an earlier build was fired on: the
//           ticket says not to use it, or a person set Standard or Advanced
//   hold    the ticket contradicts itself (it asks for a video, or is set to
//           Fable, and says not to use Fable): not fired until it changes
//   why     "phrase" | "word" | "set" | null: what makes it Fable's
function fableDecision(item) {
  const it = item || {};
  const text = ownText(it);
  const set = it.model === "fable";
  const phrase = VIDEO_PHRASE_RE.test(text);
  if (saysNoFable(it)) return { fable: false, barred: true, hold: phrase || set, why: phrase ? "phrase" : set ? "set" : null };
  if (phrase || set) return { fable: true, barred: false, hold: false, why: phrase ? "phrase" : "set" };
  if (explicitModel(it)) return { fable: false, barred: true, hold: false, why: null };
  const word = makesVideo(text);
  return { fable: word, barred: false, hold: false, why: word ? "word" : null };
}
// Video or animation work, by that decision (a ticket only set to Fable is not
// video work by its words, but is built on Fable all the same).
const isVideoWork = (item) => { const d = fableDecision(item); return d.fable && d.why !== "set"; };
// Does a build of this ticket stay on Fable? Its work is Fable's, or this build
// was fired on Fable and nothing since says it should not have been.
function staysOnFable(item, fired = item && item.lastFire && item.lastFire.model) {
  const d = fableDecision(item);
  return d.fable || (fired === "fable" && !d.barred);
}

// ── A ticket that contradicts itself ───────────────────────────────────────
// It asks for a video and says not to use Fable, so no model is right. It is
// flagged for a person with one comment and not fired. The flag goes when an
// edit ends the contradiction (index.js → onBacklogItemModelSuggest). `modelHold.key`
// is the text and model it was held for: a flag cleared with nothing changed
// comes back at the next click without a second comment.
function modelHoldPlan(item, now = Date.now()) {
  const d = fableDecision(item);
  if (!d.hold) return null;
  const key = createHash("sha1").update(JSON.stringify([ownText(item), explicitModel(item) ? item.model : "auto"])).digest("hex").slice(0, 16);
  const said = !!(item.modelHold && item.modelHold.key === key);
  const other = d.why === "phrase" ? "the video wording" : "the Fable setting";
  const at = new Date(now);
  return {
    fields: {
      blocked: { reason: "needs-decision", setBy: MODEL_HOLD_SETTER, setAt: at,
        note: `This ticket ${d.why === "phrase" ? "asks for a video" : "is set to Fable"}, which is built on Fable only, and says not to use Fable. Edit it: take out the line about Fable, or ${other}. Then send it to build.` },
      modelHold: { key, at },
    },
    note: said ? null : `Not started: this ${d.why === "phrase" ? "is video work" : "is set to Fable"}, but it says not to use Fable. Which is right?\nNext: take out that line or ${other}, then send it to build.`,
  };
}
// The flag to take off a ticket whose contradiction is gone, or null. Pure.
const modelHoldCleared = (item) => (item && (item.status || "backlog") === "backlog" && isModelHold(item.blocked) && !fableDecision(item).hold ? { blocked: null } : null);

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
  const decision = fableDecision(it);
  if (decision.fable) {
    const named = decision.why === "set";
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
  if (explicitModel(it) && it.model !== "fable") {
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
  if (staysOnFable(it, fired)) {
    const notice = fableNotice(it, now);
    const wait = noStartWait(it, next, now);
    return {
      action: "requeue", model: "fable",
      fields: { ...wait.fields, ...(notice ? { startNotice: notice } : {}) },
      note: `The ${MODEL_NAMES.fable} build session ${why}. Video and animation work stays on Fable. ${wait.text} No other ticket waits on this one.`,
      notice, retryAt: wait.retryAt,
    };
  }
  if (fired === "fable") {
    // Fired on Fable before the ticket was set to another model, or said not to
    // use Fable: it goes to its own pick, which has not been tried yet.
    const own = preflightPlan({ ...it, modelFallback: null }, { now }).model;
    return {
      action: "reroute", model: own, fields: { modelFallback: null },
      note: `Re-routed to ${MODEL_NAMES[own]}: the ${MODEL_NAMES.fable} build session ${why}, and this ticket is not built on Fable any more. Starting it now.`,
      notice: null,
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
  // Its flag was cleared with nothing changed: the next click holds it again, so
  // there is nothing to start (modelHoldPlan).
  if (fableDecision(it).hold) return null;
  if (now - reported < FABLE_RETRY_MS) return { due: false };
  if (!staysOnFable(it)) {
    return { due: true, fields: {}, notice: null, note: "No Fable run was free, and this ticket is not built on Fable any more.\nNext: it starts again now, on its own model." };
  }
  const notice = fableNotice(it, now);
  return {
    due: true, fields: notice ? { startNotice: notice } : {}, notice,
    note: "No Fable 5.2 run was available to the last build session, so nothing was built on another model. Queued for Fable again now.",
  };
}

module.exports = {
  MODEL_NAMES, MODEL_IDS, FALLBACK_TTL_MS, NEXT_MODEL, NO_START_GAPS_MS, FABLE_UNAVAILABLE, FABLE_RETRY_MS,
  fableDecision, staysOnFable, saysNoFable, isVideoWork, MODEL_HOLD_SETTER, isModelHold, modelHoldPlan, modelHoldCleared, activeFallback, preflightPlan, preflightRecord, preflightNote, preflightBlock,
  silenceReroute, noticeActive, fableNotice, noStartNotice, fableWaitPlan,
};
