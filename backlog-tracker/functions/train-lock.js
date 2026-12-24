// Shared, pure "is this project's deployment train actually empty" logic —
// required by BOTH functions/index.js (a Cloud Function trigger reacting
// to backlogItems writes) and scripts/run-backlog-automation.js (a
// periodic sweep that can also do the git work a Cloud Function can't).
// No Firebase SDK, no git, no network — plain data in, plain answers out —
// specifically so it can be unit-tested with nothing but `node` (see
// test/train-lock.test.js).
//
// Background — the bug this exists to fix ("Ready for Dev CTA stays
// hidden after all train tickets are deleted (stuck trainLocked)"):
// projects/{id}.trainLocked latches true on the first approval
// (public/js/app.js's deployToFeature()) and, before this file existed,
// only ever cleared on a successful merge
// (scripts/run-backlog-automation.js's finishTrain()/reconcileMergedTrains()).
// Deleting every ticket that had been approved for deployment — or
// rejecting them all via "Failed testing", which reverts their commits off
// the branch — empties the train without ever merging anything, so the
// lock (and the "Ready for Dev"/"Groom Backlog" CTAs it hides, per
// isTrainLocked() in app.js) got stuck forever, with no ticket left in
// Ready for Testing or Approved for Deployment for Deploy to Main to act
// on either. See backlog-tracker/README.md and REQUIREMENTS.md → "The
// deployment train" for the full lifecycle this plugs a gap in.
"use strict";

// Statuses that put a card ON its project's integration branch, per
// public/js/app.js's own trainItemsForProject(): it has a real commit
// there AND is either still being tested or already approved to ship.
const ON_TRAIN_STATUSES = new Set(["ready-for-testing", "ready-to-publish"]);

// True if this backlogItems doc (plain data — before/after a write, or a
// doc read straight off a query) currently occupies its project's train,
// in the sense that matters for the lock: merging the branch right now
// would ship it, OR it's still waiting to come off the branch.
//
// Mirrors app.js's trainItemsForProject() (the first branch) and
// pendingTrainRevertsForProject() (the second): a card sent back with
// "Failed testing" writes revertRequested, but its commit does not
// actually leave the branch until run-backlog-automation.js's
// processRevertFromTrain finishes — successfully (both fields clear
// together) or blocked by a later ticket built on top of it
// (revertRequested stays true). Either way the branch still carries
// unapproved work until that resolves, so the train is not empty yet.
function isTrainRelevantItem(item) {
  if (!item) return false;
  if (item.deployCommit && ON_TRAIN_STATUSES.has(item.status)) return true;
  if (item.revertRequested && item.deployCommit) return true;
  return false;
}

// Train states that mean a deploy/merge is genuinely in flight for this
// project right now (processDeployTrain's own "deploying" while it merges
// main in, opens/updates the PR and waits on CI; "awaiting-human-merge"
// while a workflow-file-touching PR sits open for a person — see
// reconcileMergedTrains). Never race either of those by unlocking
// underneath them; they resolve through their own paths.
const IN_FLIGHT_TRAIN_STATUSES = new Set(["deploying", "awaiting-human-merge"]);

// The actual decision: given a project doc (plain data) and every
// backlogItems doc carrying that project's id (plain data, any order),
// should projects/{id}.trainLocked be cleared right now?
//
// This is the single source of truth both call sites use — the Cloud
// Function trigger (an immediate, targeted reaction to one item's write)
// and the periodic sweep (a safety net, and the only place that can also
// reset/archive the branch) — so there is exactly one place that says
// what "the train is empty" means, not two copies that can drift apart.
function trainLockShouldClear(project, items) {
  if (!project || !project.trainLocked) return false;
  if (IN_FLIGHT_TRAIN_STATUSES.has(project.trainStatus)) return false;
  return !(Array.isArray(items) ? items : []).some(isTrainRelevantItem);
}

// ── Handing the train over when the Deploy Routine can't ──────────────────
// A Deploy to Main click fires the Routine, which verifies the train, does
// the FAQ impact review, and finally PATCHes projects/{id}.trainReady so the
// pipeline merges. On 25 Sep 2026 the Routine did all of that except the
// last write: its own session permission layer refused the PATCH
// ("Modify Shared Resources"), it reported deployRoutine.status "error"
// honestly, and the approved ticket sat in Approved for Deployment with
// nothing left to move it — a person had to run dsp-board.yml's train_ready
// by hand. The flag is the pipeline's to set whenever the Routine can't:
// processDeployTrain re-checks everything the Routine's steps 1–2 check
// (every ticket's commit is on the branch, nothing still in testing)
// before it merges, and the FAQ review never gated the merge anyway.
//
// Plain data in, a reason string (or null) out. Used by functions/index.js's
// onDeployRoutineSettled (the moment the Routine reports) and by
// run-backlog-automation.js's reconcileDeployRequests (the safety net for a
// Routine that never reports, or was never fired). `deployRequestHandledAt`
// is stamped by processDeployTrain the moment it consumes a request, so a
// click that was already merged or refused is never handed over again. It
// holds the time of the click that was consumed, never the clock
// (consumedClickStamp below), so a later click stays open.
// The limits live in card-state.js, which the board reads too (it treats the
// Routine as stale after 20 minutes, unless the click is still pending).
const { DEPLOY_ROUTINE_ABANDONED_MS, DEPLOY_FIRE_GRACE_MS, DEPLOY_ROUTINE_HARD_CAP_MS, deployClickPending, deployClickWillHandOver } = require("./card-state");

function toMillis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; }
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
  return 0;
}

// ── The PH Website WordPress step (Deploy flow step 3d, 14 Dec 2026) ──────
// A PH Website Deploy session applies each ticket's WordPress side
// (snippets, Elementor edits, posts) through ph-wordpress before it reports
// "done" (ROUTINE_INSTRUCTIONS.md, Deploy flow step 3d). That can take longer
// than DEPLOY_ROUTINE_ABANDONED_MS, and a train handed over 25 minutes after
// the fire was merged while the site was still being changed. So the Deploy
// session now writes deployRoutine.heartbeatAt when it starts step 3d and
// after each ticket it applies (with deployRoutine.lastAppliedItemId, the
// ticket it just finished), and the hand-over waits on that:
//   - a run with a heartbeat is abandoned 25 minutes after its LATEST
//     heartbeat, not after firedAt;
//   - whatever the heartbeats say, 2 hours after firedAt the run is over
//     (DEPLOY_ROUTINE_HARD_CAP_MS);
//   - a PH Website click with no Deploy session at all is decided after 5
//     minutes.
// Since 14 Dec 2026 (JGOn4JkrP6FRwx8L93Q5) none of those PH Website outcomes
// hands the train over: a Deploy session with no WordPress MCP reported
// "done", the train merged and the WordPress side never went live. Each one
// is now a REFUSAL (`refuse: true`): the tickets with a WordPress side are
// flagged waiting-on-input with the reason, stay Approved for Deployment,
// and nothing merges until a Deploy session records each ticket's WordPress
// step (wordpressStepGate below, re-checked by processDeployTrain before any
// merge). There is no desktop-prompt fallback any more.
// Other projects' trains behave exactly as before: they never write a
// heartbeat, and their hand-overs carry no card note.
const PH_WEBSITE_FOLDER = "ph-website";
const WORDPRESS_NOT_APPLIED_NO_FIRE = "WordPress side NOT applied: no Deploy session ran for this Deploy to Main click, so the train was not merged. Click Deploy to Main again to apply it.";
const WORDPRESS_NOT_APPLIED_NO_REPORT = "WordPress side NOT applied: the Deploy session stopped reporting before it started the WordPress step, so the train was not merged. Click Deploy to Main again to apply it.";

// True when this project's train deploys personalisationhub.com (its repo
// folder is ph-website/), the one train with a WordPress step.
function isPhWebsiteTrain(project) {
  if (!project) return false;
  const folder = String(project.repoFolder || "").trim().replace(/^\/+|\/+$/g, "");
  return folder === PH_WEBSITE_FOLDER;
}

// The run's latest heartbeat in ms, or 0. A heartbeat from before this
// run's firedAt belongs to an earlier run and does not count.
function deployHeartbeatMs(routine) {
  if (!routine) return 0;
  const beat = toMillis(routine.heartbeatAt);
  if (!beat) return 0;
  const fired = toMillis(routine.firedAt);
  return fired && beat < fired ? 0 : beat;
}

// A ticket id as the board writes them; anything else from the session is
// not trusted onto a card.
const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// Is this Deploy session record this click's own? Fired after it, or finished
// after it (a report can drop firedAt, see trainHandover).
function routineIsForClick(routine, requestedAt) {
  if (!routine) return false;
  const finished = routine.status === "done" || routine.status === "error";
  return toMillis(routine.firedAt) >= requestedAt || (finished && toMillis(routine.finishedAt) >= requestedAt);
}

// The full decision, plain data in: null, or
// { reason, kind, wordpressNote, lastAppliedItemId, refuse }.
//   reason            — the trainNote clause (never the session's free text)
//   kind              — "done" | "no-fire" | "abandoned" | "heartbeat-stale" | "hard-cap"
//   wordpressNote     — PH Website only: what each train ticket with a
//                       WordPress side is told before the hand-over
//                       ("not-applied-no-fire", "not-applied-no-report",
//                       "may-be-incomplete"), else null
//   lastAppliedItemId — the last ticket the session reported applied, or null
//   refuse            — true on a PH Website train whenever wordpressNote is
//                       set: the train is NOT handed over (no trainReady);
//                       the tickets with a WordPress side are flagged
//                       instead. This function sees only the project, so
//                       run-backlog-automation.js's refuseWordPressHandover
//                       still hands over a train where no ticket has a
//                       WordPress side (a code-only PH Website train)
// functions/index.js's onDeployRoutineSettled leaves any decision with a
// wordpressNote to run-backlog-automation.js's reconcileDeployRequests,
// which flags the tickets and records the refusal on the project.
function trainHandover(project, nowMs) {
  if (!project) return null;
  if (project.trainReady === true) return null;
  if (IN_FLIGHT_TRAIN_STATUSES.has(project.trainStatus)) return null;
  const requestedAt = toMillis(project.deployNotifyRequestedAt);
  if (!requestedAt) return null;
  if (toMillis(project.deployRequestHandledAt) >= requestedAt) return null;
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  const routine = project.deployRoutine || null;
  const phWebsite = isPhWebsiteTrain(project);
  // A finished report whose finishedAt is after this click belongs to this
  // click even when firedAt is missing: the Routine reports with a PATCH on
  // the whole deployRoutine map ({status, finishedAt}), which drops the
  // firedAt the fire wrote. That made every report read as "nothing fired
  // yet" — no hand-over at the report, then a five-minute grace, then a wait
  // for the next scheduled sweep — while the board, seeing "done", offered
  // Deploy to Main again; a second click restarted the clock (4 Oct 2026,
  // Display Types, twice in one night).
  if (!routineIsForClick(routine, requestedAt)) {
    // Nothing was fired for this click yet (no credentials, or the fire is
    // still being set up): give it a few minutes, then deploy anyway. On a
    // PH Website train nobody applied the WordPress side, so its tickets are
    // told so first.
    if (now - requestedAt < DEPLOY_FIRE_GRACE_MS) return null;
    return {
      reason: "no Deploy Routine run was recorded for this Deploy to Main click",
      kind: "no-fire",
      wordpressNote: phWebsite ? "not-applied-no-fire" : null,
      lastAppliedItemId: null,
      refuse: phWebsite,
    };
  }
  // "done" is the hand-over (the Routine no longer attempts the trainReady
  // write itself — see ROUTINE_INSTRUCTIONS.md step 4). "error" is the
  // Routine refusing the deploy for a reason (a commit missing, a ticket
  // still in testing, a blocking review finding, a failed WordPress apply),
  // so it is NOT handed over: the board shows the error and a person decides.
  if (routine.status === "done") {
    return { reason: `the Deploy Routine reported "done" (its checks passed)`, kind: "done", wordpressNote: null, lastAppliedItemId: null, refuse: false };
  }
  if (routine.status !== "in-progress") return null;
  const firedAt = toMillis(routine.firedAt);
  const beat = deployHeartbeatMs(routine);
  const lastAppliedItemId = typeof routine.lastAppliedItemId === "string" && ITEM_ID_RE.test(routine.lastAppliedItemId)
    ? routine.lastAppliedItemId : null;
  if (beat) {
    // The session is (or was) in the WordPress step: hand over only when it
    // has gone quiet, or at the hard cap whatever it says.
    if (firedAt && now - firedAt >= DEPLOY_ROUTINE_HARD_CAP_MS) {
      return {
        reason: phWebsite
          ? "the Deploy Routine was still running 2 hours after it fired (the hard cap), so the WordPress step may be incomplete"
          : "the Deploy Routine was still running 2 hours after it fired (the hard cap)",
        kind: "hard-cap",
        wordpressNote: phWebsite ? "may-be-incomplete" : null,
        lastAppliedItemId,
        refuse: phWebsite,
      };
    }
    if (now - beat >= DEPLOY_ROUTINE_ABANDONED_MS) {
      return {
        reason: phWebsite
          ? "the Deploy Routine stopped sending heartbeats for 25 minutes, so the WordPress step may be incomplete"
          : "the Deploy Routine stopped sending heartbeats for 25 minutes",
        kind: "heartbeat-stale",
        wordpressNote: phWebsite ? "may-be-incomplete" : null,
        lastAppliedItemId,
        refuse: phWebsite,
      };
    }
    return null;
  }
  if (now - firedAt >= DEPLOY_ROUTINE_ABANDONED_MS) {
    return {
      reason: "the Deploy Routine never reported back",
      kind: "abandoned",
      // No heartbeat: the session never started step 3d on a PH Website train.
      wordpressNote: phWebsite ? "not-applied-no-report" : null,
      lastAppliedItemId: null,
      refuse: phWebsite,
    };
  }
  return null;
}

// What a run of processDeployTrain writes to deployRequestHandledAt: the time
// of the click it consumes (ISO), or null when it consumes none.
//
// 23 Dec 2026, PH Website: the pipeline resumed a release at 21:02:48, Deploy
// to Main was clicked at 21:02:52, and the resumed run started at 21:02:56
// and stamped the current time. The new click counted as handled, so when its
// own Deploy session had applied the site and reported "done", nothing handed
// the release over and it waited for another click. So:
//   - the stamp is the click's own time, so a click made after the run read
//     the project stays open;
//   - a click whose own Deploy session has still to report is not consumed at
//     all: something older armed this run, and that session's report hands
//     the release over (trainHandover) if this run does not merge it;
//   - `merged`: the release has shipped, or there is nothing on the train to
//     ship, so the latest click has nothing left to do and is consumed even
//     then. Left open, its session's report would re-arm the next release and
//     could merge a ticket nobody clicked for.
function consumedClickStamp(project, nowMs, { merged = false } = {}) {
  const requestedAt = toMillis(project && project.deployNotifyRequestedAt);
  if (!requestedAt || toMillis(project.deployRequestHandledAt) >= requestedAt) return null;
  if (!merged && deployClickPending(project, typeof nowMs === "number" ? nowMs : Date.now())) return null;
  return new Date(requestedAt).toISOString();
}

// The trainNote while a refused merge waits for the latest click's own Deploy
// session (wordpressGateAllowsMerge). It is true only until that session ends:
// its "done" report hands the release over, but after an error, or a session
// that went silent, a new click IS needed and the note has to say so.
const WAITING_FOR_SESSION_NOTE = "Not merged yet: the Deploy session for the latest Deploy to Main click is still applying the WordPress side. The release goes ahead by itself when that session reports it is done. No need to click.";
const SESSION_FAILED_NOTE = "Not merged: the Deploy session for the latest Deploy to Main click stopped with an error, so the WordPress side may not be applied. Click Deploy to Main again.";

// Only that waiting note may be replaced: any other trainNote (a merge
// conflict, failing tests, the queue) has its own writer.
function isWaitingForSessionNote(note) {
  return note === WAITING_FOR_SESSION_NOTE;
}

// True when the latest click's own Deploy session ended in an error and no
// run has the train, so nothing happens until somebody clicks again.
function deployClickFailed(project) {
  if (!project || project.trainReady === true || IN_FLIGHT_TRAIN_STATUSES.has(project.trainStatus)) return false;
  const requestedAt = toMillis(project.deployNotifyRequestedAt);
  const routine = project.deployRoutine;
  return !!requestedAt && !!routine && routine.status === "error" && routineIsForClick(routine, requestedAt);
}

function trainHandoverReason(project, nowMs) {
  const handover = trainHandover(project, nowMs);
  return handover ? handover.reason : null;
}

// The note (and blocked.note) a train ticket with a WordPress side gets when
// a PH Website deploy is refused (see trainHandover's wordpressNote). `items` are the train's
// cards (plain data), used only to name the last ticket applied by its title.
function wordpressHandoverNoteText(handover, items) {
  if (!handover || !handover.wordpressNote) return null;
  if (handover.wordpressNote === "not-applied-no-fire") return WORDPRESS_NOT_APPLIED_NO_FIRE;
  if (handover.wordpressNote === "not-applied-no-report") return WORDPRESS_NOT_APPLIED_NO_REPORT;
  const why = handover.kind === "hard-cap"
    ? "the Deploy session was still applying it 2 hours after it fired (the hard cap)"
    : "the Deploy session stopped sending heartbeats for 25 minutes";
  let last = "No ticket was recorded as applied.";
  if (handover.lastAppliedItemId) {
    const item = (Array.isArray(items) ? items : []).find((i) => i && i.id === handover.lastAppliedItemId);
    const title = item && typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    last = `Last ticket applied: ${title ? `"${title}" (${handover.lastAppliedItemId})` : handover.lastAppliedItemId}.`;
  }
  return `WordPress step may be incomplete: ${why}. ${last} The train was not merged. Click Deploy to Main again: the Deploy session compares the live site with the train head and applies what is missing.`;
}

// Words that say a ticket has WordPress-side work its diff may not show
// (Elementor edits and posts live in its notes and deploy recipe only).
// (Defined in ticket-context.js, which keeps such a word on a shortened comment.)
const { WORDPRESS_SIDE_RE, noteText } = require("./ticket-context");

// Does this train ticket have a WordPress side? `changedPaths` is every
// path its own commit(s) change, or null when that could not be read.
// Fails open: an unknown diff counts as yes, because a missed note means a
// WordPress change silently never goes live while an extra one is harmless
// (advisor recommendation, 14 Dec 2026).
function hasWordPressSide(item, changedPaths) {
  if (!item) return false;
  if (!Array.isArray(changedPaths)) return true;
  if (changedPaths.some((p) => String(p).startsWith(`${PH_WEBSITE_FOLDER}/snippets/`))) return true;
  const text = [item.title, item.desc, item.testSummary,
    ...(Array.isArray(item.notes) ? item.notes.map(noteText) : [])]
    .filter((t) => typeof t === "string").join("\n");
  return WORDPRESS_SIDE_RE.test(text);
}

// ── The WordPress step record (JGOn4JkrP6FRwx8L93Q5, 14 Dec 2026) ─────────
// A PH Website ticket is marked Deployed (Live) only after its WordPress
// step reports applied and its live checks pass. The Deploy session records
// that on each train ticket as `wordpressStep` (a pipeline field: only the
// automation user writes it, firestore.rules):
//   { status: "applied", liveCheck: "passed", deployClickAt, at, summary }
//   { status: "not-needed", reason, deployClickAt, at }
//   { status: "unavailable" | "failed", error, deployClickAt, at }
// deployClickAt is the project's deployNotifyRequestedAt for the click the
// session was fired for, copied exactly, which binds the record to that one
// deploy: a record from an earlier click never lets a later one merge.
// processDeployTrain refuses to merge a PH Website train while any ticket
// with a WordPress side lacks a good record for the current click (fail
// closed: no record, a malformed one or another click's is a refusal).
function wordpressStepProblem(item, deployClickAt) {
  const ws = item && item.wordpressStep;
  if (!ws || typeof ws !== "object") return "no WordPress step was recorded for this deploy";
  const click = toMillis(deployClickAt);
  if (!click || toMillis(ws.deployClickAt) !== click) return "its WordPress step record belongs to an earlier Deploy to Main click";
  const text = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300) : "");
  if (ws.status === "applied") {
    return ws.liveCheck === "passed" ? null : "its WordPress side was applied but its live check did not pass";
  }
  if (ws.status === "not-needed") {
    return text(ws.reason) ? null : "its WordPress step says not needed without a reason";
  }
  if (ws.status === "unavailable" || ws.status === "failed") {
    return `its WordPress step ${ws.status === "unavailable" ? "could not run" : "failed"}: ${text(ws.error) || "no error was recorded"}`;
  }
  return "its WordPress step record is not valid";
}

// Plain data in: the train's project, its on-train tickets and a
// changedPathsOf(item) → paths | null. Returns [{ id, title, problem }] for
// every ticket that would block the merge; [] for any other project's train.
function wordpressStepGate(project, items, changedPathsOf) {
  if (!isPhWebsiteTrain(project)) return [];
  const out = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    let paths = null;
    try { paths = typeof changedPathsOf === "function" ? changedPathsOf(item, project) : null; } catch { paths = null; }
    if (!hasWordPressSide(item, paths)) continue;
    const problem = wordpressStepProblem(item, project.deployNotifyRequestedAt);
    if (problem) out.push({ id: item.id, title: typeof item.title === "string" ? item.title : "", problem });
  }
  return out;
}

// The blocked.note a ticket gets when the gate refuses the merge: a plain
// statement of what is needed, no ticket ids.
function wordpressGateNoteText(problem) {
  return `Not deployed: ${problem}, so the PH Website train was not merged and this ticket stays Approved for Deployment. ` +
    "A Deploy session must apply its WordPress side through the personalisationhub.com WordPress MCP and pass its live checks; then click Deploy to Main again.";
}

module.exports = {
  ON_TRAIN_STATUSES,
  IN_FLIGHT_TRAIN_STATUSES,
  DEPLOY_ROUTINE_ABANDONED_MS,
  DEPLOY_FIRE_GRACE_MS,
  DEPLOY_ROUTINE_HARD_CAP_MS,
  WORDPRESS_NOT_APPLIED_NO_FIRE,
  WORDPRESS_NOT_APPLIED_NO_REPORT,
  isPhWebsiteTrain,
  deployHeartbeatMs,
  trainHandover,
  consumedClickStamp,
  WAITING_FOR_SESSION_NOTE,
  SESSION_FAILED_NOTE,
  isWaitingForSessionNote,
  deployClickFailed,
  deployClickPending,
  deployClickWillHandOver,
  wordpressHandoverNoteText,
  hasWordPressSide,
  wordpressStepProblem,
  wordpressStepGate,
  wordpressGateNoteText,
  isTrainRelevantItem,
  trainLockShouldClear,
  trainHandoverReason,
  toMillis,
};
