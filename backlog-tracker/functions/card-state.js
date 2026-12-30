"use strict";
// GENERATED from public/js/card-state.js by scripts/gen-card-state-cjs.sh — edit that file, then run this script.
// One status line per card and per train (ticket RC6wVNJJcPjNTR5hov9W,
// "Flow 7/9", 14 Nov 2026 board flow review).
//
// The board held most of what a person needs about a stuck ticket, but as
// separate chips, in notes, or not at all: how long a card had been in its
// column, a fire being retried, a rebuild waiting for the release, why Deploy
// to Main was missing. Agents then explained it after the fact ("Stuck on a
// stale flag, not a code problem"). This module answers it once, in one
// place, for the board (public/js/app.js), the MCP server
// (functions/mcp-server.js → get_pipeline_health, list_backlog_items) and the
// automation (train stuck clock):
//
//   cardState(item, project, now, ctx)  → {state, line, waitingOn, since, warn, ageMs, action}
//   trainState(project, items, now)     → the same shape for the project's train
//   trainStuckReason(project, items)    → why the train is stuck, or null
//   needsAttention(items, projects, now, {dependencies}) → everything waiting on a
//                                          person or past its threshold, oldest first
//
// waitingOn is one of WAITING_ON. Every status × flag combination maps to
// exactly one line (test/card-state.test.mjs enumerates them). A field a
// newer ticket adds and an older card lacks is simply absent: every rule
// here reads defensively, so a card from before statusEnteredAt, testRound or
// buildSession still gets a line.
//
// Plain ESM with no imports, no DOM and no Firebase. functions/card-state.js
// is its generated CommonJS copy (strip `export `, keep the module.exports
// line); test/card-state.test.mjs fails if the two drift.

// How the automation settles a waiting-on-input flag by itself
// (scripts/run-backlog-automation.js → autoAnswerPlan reads this): the first
// `answers` straight away, then the senior model (Advanced, Claude Opus) until
// it builds the ticket or writes one specific question for a person. A
// technical failure is never a question (Rob, 22 Dec 2026).
const AUTO_ANSWER_LIMITS = { answers: 2 };
// Flags that skip the two answers and go to the senior model at once.
const SENIOR_FIRST_KINDS = ["rebuilds-used", "sent-back", "ceiling"];
// A question a person can settle with one click: a sentence and two or three
// distinct answers, the recommended one first. null when the flag holds none.
function personQuestion(it) {
  const b = (it && it.blocked) || {};
  const clean = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
  const labels = [];
  let recommended = "";
  for (const o of Array.isArray(b.options) ? b.options : []) {
    const label = clean(o && typeof o === "object" ? o.label : o, 120);
    if (!label) continue;
    if (o && typeof o === "object" && o.recommended && !recommended) recommended = label;
    if (!labels.includes(label)) labels.push(label);
  }
  const question = clean(b.question, 240);
  if (!question || labels.length < 2) return null;
  const first = recommended || labels[0];
  return { question, options: [first, ...labels.filter((l) => l !== first)].slice(0, 3).map((label, i) => ({ label, recommended: i === 0 })) };
}
// The flag of a ticket that asks for a video and says not to use Fable
// (functions/build-preflight.js → modelHoldPlan). Only an edit settles it: a
// comment does not lift it, and it has no Answer.
const MODEL_HOLD_SETTER = "model-pick";
function isModelHold(blocked) {
  return !!(blocked && blocked.reason && blocked.setBy === MODEL_HOLD_SETTER);
}
// An old-style dependency wait, kept in waiting-on-input: not a question, and
// it clears when the ticket it waits for lands. A flag the pipeline raised, or
// one that asks something, is not one even when the ticket has dependencies.
function isDependencyFlag(it) {
  const b = (it && it.blocked) || {};
  return b.reason === "waiting-on-input" && Array.isArray(it.dependsOnItemIds) && it.dependsOnItemIds.length > 0
    && !b.kind && !["self-heal", "build-report", "test-rounds"].includes(b.setBy) && !personQuestion(it);
}
// "retrying": the automation acts on this flag itself. "asking": the senior
// model has tried and wrote a question for a person. null: a person's own flag
// (set by an email address) or a dependency wait.
function selfAnswering(it) {
  const b = it && it.blocked;
  if (!b || b.reason !== "waiting-on-input") return null;
  if (typeof b.setBy === "string" && b.setBy.includes("@")) return null;
  if (b.setBy === "dependency-cycle") return null;
  if (isDependencyFlag(it)) return null;
  return (Number(it.autoRetries) || 0) > 0 && personQuestion(it) ? "asking" : "retrying";
}

// The usage-limit tag (backlogItems.usageLimit, functions/usage-limits.js):
// {title, detail, resetsAt} while a Claude usage limit has stopped this ticket,
// else null. It is gone once a build for the ticket sends a heartbeat.
const SYDNEY = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
function sydneyTime(ms) {
  const p = Object.fromEntries(SYDNEY.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute} ${String(p.dayPeriod || "").toLowerCase().replace(/[^a-z]/g, "")}`;
}
function usageLimitTag(it, now = Date.now()) {
  const u = it && it.usageLimit;
  if (!u || (it.status || "backlog") !== "backlog" || it.patchReady) return null;
  const hb = heartbeat(it, now);
  if (hb && hb.at > toMillis(u.since)) return null;
  const at = toMillis(u.resetsAt);
  if (at && at <= now) return { title: "Usage limit lifted", detail: "Restarts in turn, a few at a time", resetsAt: at };
  return { title: "Usage limit reached", detail: at ? `Restarts ${sydneyTime(at)} Sydney time` : "Restarts by itself when the limit lifts", resetsAt: at || 0 };
}

const WAITING_ON = ["nobody", "tester", "approver", "decision", "automation", "another ticket", "another project"];

const HOUR = 60 * 60 * 1000;
// When a quiet age turns into a warning. One table, read by the card chip,
// the Needs attention strip and the MCP tool alike.
const AGE_THRESHOLDS = {
  "backlog-blocked": 24 * HOUR,   // a person has been asked something
  "building": 2 * HOUR,           // a build session has been running
  "ready-for-testing": 24 * HOUR, // nobody has tested it
  "ready-to-publish": 12 * HOUR,  // approved, nobody has deployed it
  "not-sent": 24 * HOUR,          // in Backlog, and nobody has sent it to build
};
// How long a train may sit in a stuck state before it is escalated once.
const TRAIN_STUCK_THRESHOLDS = {
  "conflict": 2 * HOUR,
  "awaiting-human-merge": 2 * HOUR,
  "tests-red-no-culprit": 2 * HOUR,
  "revert-blocked": 2 * HOUR,
  "locked-unapproved": 12 * HOUR,
  "deploy-refused": 1 * HOUR,
};
const TRAIN_STUCK_LABELS = {
  "conflict": "Deploy stopped on a merge conflict",
  "awaiting-human-merge": "Train PR waits for a person to merge it on GitHub",
  "tests-red-no-culprit": "Train tests failing and no ticket is pinned as the cause",
  "revert-blocked": "A revert off the branch is blocked by a later ticket",
  "locked-unapproved": "Release locked with a ticket still not approved",
  "deploy-refused": "Deploy refused · nothing is fixing it",
};

// ── A fix for the release that is closing (PglMzjEGriViQfHEnC4k, 25 Dec 2026) ─
// backlogItems.releaseFix {itemIds, setBy, setAt} names the tickets on the train a
// Backlog ticket corrects. A closing release holds every other build and patch, so
// without it a correction waits for the release and the release for the correction.
// The mark counts only while a ticket it names is on that train right now, so it is
// checked wherever it is used and an old one lets nothing through.
const FIX_ROUTE = "file a fix for this release";
const REFUSED_ROUTE = `${FIX_ROUTE}, or send the refused ticket back`;
const STACKED_ROUTE = `${FIX_ROUTE}, or send the other ticket back too`;
// The train tickets `item` corrects. `trainItems`: the train's tickets, every member
// project's in a release group (others among them are ignored).
function releaseFixTargets(item, trainItems) {
  const ids = item && item.releaseFix && Array.isArray(item.releaseFix.itemIds) ? item.releaseFix.itemIds : [];
  if (!ids.length || (item.status || "backlog") !== "backlog") return [];
  return (trainItems || []).filter((i) => i && i.id !== item.id && ids.includes(i.id) && onTrain(i));
}
function isReleaseFix(item, trainItems) {
  return releaseFixTargets(item, trainItems).length > 0;
}
// Every ticket this release still waits for: a fix for a ticket on `train` that is not
// on it. One nobody has built yet, one being built, and one that landed, cleared the
// refusal it names and was sent back since (its correction came off with it). This, not
// the refusal, is what holds the release for its fixes: the board, the MCP server and
// the merge itself all ask here. `train`: the train's tickets, every member project's.
function outstandingReleaseFixes(all, train = all) {
  return (all || []).filter((i) => i && !onTrain(i) && isReleaseFix(sentBackFix(i), train));
}
// A fix that is still coming off the train carries only the mark of its landing.
function sentBackFix(i) {
  return !i.releaseFix && i.releaseFixLanded ? { ...i, releaseFix: i.releaseFixLanded } : i;
}
// May this ticket be built while its release is closing? Never while the merge runs.
function passesTrainLock(item, project, trainItems) {
  return !trainInFlight(project) && isReleaseFix(item, trainItems);
}
// Sent to build, being built, or built and waiting to land. A fix nobody has sent
// to build is fixing nothing yet; one with a flag is listed for that flag. One queued
// behind a patch that is held for the next release is going nowhere: that patch waits
// for this release, and this release for the fix. Nor is one intake marked behind another
// project's ticket and nobody has sent (crossProject, not requested).
// `all`: releaseTickets(items, ctx).
function fixUnderWay(i, all) {
  const q = i.queuedAfter && i.queuedAfter.itemId ? i.queuedAfter : null;
  const ahead = q ? all.find((x) => x && x.id === q.itemId) : null;
  const queued = !!q && !(q.crossProject && !q.requested) && !(ahead && ahead.patchReady && ahead.buildAfterTrain);
  return !!(i.patchReady || i.buildAfterTrain || i.scheduledBuildAt || i.rebuildRequestedAt || i.usageLimit || i.revertRequested || queued
    || (i.blocked && i.blocked.reason) || (i.lastFire && i.lastFire.status === "retrying") || building(i));
}
// ctx.releaseItems is every ticket of the release's projects; without it, `items` is
// (with ctx.trainItems, the whole train's, when only those are known).
function releaseTickets(items, ctx) {
  if (ctx && ctx.releaseItems) return ctx.releaseItems;
  return ctx && ctx.trainItems ? [...ctx.trainItems, ...(items || []).filter((i) => i && !onTrain(i))] : items || [];
}
// Every fix for this release, those under way first.
function releaseFixes(items, ctx) {
  const all = releaseTickets(items, ctx);
  return outstandingReleaseFixes(all).sort((a, b) => Number(fixUnderWay(b, all)) - Number(fixUnderWay(a, all)));
}
// The fix that is being made for this release, or undefined.
function fixInHand(items, ctx) {
  const all = releaseTickets(items, ctx);
  return releaseFixes(items, ctx).find((f) => fixUnderWay(f, all));
}
// Every ticket of a project's release: its own, and its release group's.
function releaseItemsOf(project, items, projectsById = {}) {
  const group = project && project.releaseGroupId;
  return (items || []).filter((i) => i && (i.projectId === (project && project.id) || (!!group && (projectsById[i.projectId] || {}).releaseGroupId === group)));
}

// Why the last Deploy to Main of this train was refused, or null (17 Dec
// 2026). Two marks say so: an Approved ticket on the train flagged blocked
// (the Deploy session flags every ticket it could not apply), or the
// project's deployRoutine reported "error" after the train's last approval.
// Before this the card and the train kept saying "Approved · ready for
// Deploy to Main" while the session's refusal sat only in a card note, so
// the PH Website train looked stuck with no reason twice on 16 Dec.
function deployRefusal(project, items) {
  const p = project || {};
  const train = (items || []).filter((i) => i && onTrain(i) && i.status === "ready-to-publish");
  if (!train.length) return null;
  const own = train.find(refusedForItself);
  if (own) return { note: refusedNote(own), since: toMillis(own.deployRefusal.at) || toMillis(p.deployNotifyRequestedAt) || 0 };
  const flagged = train.find((i) => i.blocked && i.blocked.reason);
  if (flagged) return { note: String(flagged.blocked.note || ""), since: toMillis(flagged.blocked.setAt) || toMillis(p.deployNotifyRequestedAt) || 0 };
  const r = p.deployRoutine || {};
  if (r.status !== "error") return null;
  const finished = toMillis(r.finishedAt) || toMillis(r.firedAt);
  const lastApproval = Math.max(0, ...train.map((i) => toMillis(i.approvedAt) || toMillis(i.statusEnteredAt)));
  if (!finished || finished < lastApproval) return null;
  // Its fix has landed since: the release waits for that to be approved. (A fix whose
  // correction was on main already has no commit on the train, so its status says it.)
  if ((items || []).some((i) => i && !["backlog", "archived"].includes(i.status || "backlog") && i.releaseFixLanded && toMillis(i.releaseFixLanded.at) >= finished)) return null;
  return { note: String(r.errorMessage || ""), since: finished };
}

// A ticket refused at deploy for its own content (a1url1yfUzDeQ2TIRPyZ, 23 Dec
// 2026): deployRefusal {status: "open", reason, cause, at, stopped}. The
// automation takes it off the train and the rest deploys; `stopped` says why it
// could not (another ticket is built on it, or its revert conflicts).
function refusedForItself(item) {
  return !!(item && item.deployRefusal && item.deployRefusal.status === "open");
}
function refusedNote(item) {
  const r = item.deployRefusal;
  return String(r.stopped || r.reason || "");
}

// What was on the train, as one text: a new, rebuilt, approved again, taken off
// or unflagged ticket changes it, and so does a fix it waits for (when `items` holds
// the release's other tickets too).
function deployTrainKey(items) {
  return [
    ...(items || []).filter((i) => i && onTrain(i))
      .map((i) => [i.id, String(i.deployCommit).slice(0, 12), i.status, toMillis(i.approvedAt), i.blocked && i.blocked.reason ? "flagged" : ""].join(":")),
    ...outstandingReleaseFixes(items).map((i) => `${i.id}:fix`),
  ].sort().join("|");
}
// Deploy to Main is not offered again while the train is exactly what was
// refused: a second click ran the same refusal twice on 23 Dec 2026.
// projects/{id}.deployRefused = {key, reason, action, retry, at}, written with
// each refusal. `retry` marks one that said nothing about the train (no Deploy
// session ran, or it stopped reporting): clicking again is what clears it.
// Nor while a fix for this release is still to land, refused or not: the release would
// ship the ticket it corrects without it (PglMzjEGriViQfHEnC4k).
// `items` is every ticket of the release's projects, a release group's included; the
// key of a refusal is of the tickets on the train alone.
// → {reason, action, since, refused, fixes} or null. `refused`: the refusal, or null;
// `fixes`: what it waits for.
function deployWithheld(project, items) {
  const r = project && project.deployRefused;
  const same = r && r.retry !== true && r.key && r.key === deployTrainKey((items || []).filter(onTrain));
  const refused = same ? { reason: String(r.reason || "Deploy to Main was refused.").trim(), action: String(r.action || DEPLOY_REFUSED_ACTION).trim(), since: toMillis(r.at) } : null;
  const fixes = outstandingReleaseFixes(items);
  if (!fixes.length) return refused && { ...refused, refused, fixes };
  return {
    reason: `${refused ? `${refused.reason.replace(/\.?$/, ".")} ` : ""}This release waits for ${titledList(fixes)} to be built and approved.`,
    action: landedAction(fixes), since: refused ? refused.since : 0, refused, fixes,
  };
}
function titledList(items) {
  return items.map(titled).join(", ");
}
// What to do once the fixes a release waits for are there.
function landedAction(fixes) {
  return `When ${titledList(fixes)} ${fixes.length === 1 ? "has landed, approve it" : "have landed, approve them"} and click Deploy to Main.`;
}
const DEPLOY_REFUSED_ACTION = "Send the ticket it names back, or file a fix for this release. Deploy to Main then returns.";
// What clears a refusal nobody named an action for.
function deployRefusedAction(items) {
  const flagged = (items || []).filter((i) => i && onTrain(i) && i.blocked && i.blocked.reason);
  if (!flagged.length) return DEPLOY_REFUSED_ACTION;
  return `Put right what it says, then clear the flag on ${flagged[0].title || "the flagged ticket"}. Deploy to Main then returns.`;
}

// A Deploy session working on this train right now (deployRoutine
// "in-progress", fired after the train's last approval), or null. Until 17
// Dec 2026 the cards said "Approved · ready for Deploy to Main" for the whole
// 10 to 30 minutes a PH Website Deploy session applies the site, which reads
// as stuck and invites a second click.
function deployRunning(project, items) {
  const p = project || {};
  const r = p.deployRoutine || {};
  if (r.status !== "in-progress") return null;
  const train = (items || []).filter((i) => i && onTrain(i) && i.status === "ready-to-publish");
  if (!train.length) return null;
  const fired = toMillis(r.firedAt);
  const lastApproval = Math.max(0, ...train.map((i) => toMillis(i.approvedAt) || toMillis(i.statusEnteredAt)));
  if (!fired || fired < lastApproval) return null;
  return { since: fired, heartbeat: toMillis(r.heartbeatAt) || 0 };
}

// ── A release already on its way takes no second Deploy to Main click ─────
// 23 Dec 2026: Deploy to Main was clicked four seconds after the pipeline had
// resumed the same release by itself, and the release then waited for ever
// (functions/train-lock.js → consumedClickStamp has the timeline). Shared by
// the board (app.js requestDeployNotify), the MCP server
// (approve_deploy_to_main) and the pipeline, so all three agree on it.
const DEPLOY_ROUTINE_ABANDONED_MS = 25 * 60 * 1000; // no report, or no heartbeat, for this long
const DEPLOY_FIRE_GRACE_MS = 5 * 60 * 1000; // a click with no Deploy session yet
const DEPLOY_ROUTINE_HARD_CAP_MS = 2 * 60 * 60 * 1000; // whatever the heartbeats say
const DEPLOY_HANDOVER_WAIT_MS = 30 * 60 * 1000; // a "done" report the pipeline has not picked up
const ALREADY_DEPLOYING = "Already deploying, no need to click.";

// This click's own Deploy session: fired after it, or reported after it (a
// report can drop firedAt). An earlier click's session does not count.
function sessionForClick(routine, requestedAt) {
  if (!routine) return false;
  if (toMillis(routine.firedAt) >= requestedAt) return true;
  return (routine.status === "done" || routine.status === "error") && toMillis(routine.finishedAt) >= requestedAt;
}

// The latest Deploy to Main click when no run has used it up yet, in ms, or 0.
function openDeployClickMs(project) {
  const p = project || {};
  const requestedAt = toMillis(p.deployNotifyRequestedAt);
  return requestedAt && toMillis(p.deployRequestHandledAt) < requestedAt ? requestedAt : 0;
}

// True while the latest click's own Deploy session has still to report: it is
// running, or is about to be fired. The limits are trainHandover's
// (functions/train-lock.js), so a click is pending exactly until that decides
// it, and never for ever: test/train-lock.test.js checks the two agree.
function deployClickPending(project, now = Date.now()) {
  const requestedAt = openDeployClickMs(project);
  if (!requestedAt) return false;
  const r = project.deployRoutine;
  if (!sessionForClick(r, requestedAt)) return now - requestedAt < DEPLOY_FIRE_GRACE_MS;
  if (r.status !== "in-progress") return false;
  const fired = toMillis(r.firedAt);
  const beat = toMillis(r.heartbeatAt);
  if (!beat || beat < fired) return now - fired < DEPLOY_ROUTINE_ABANDONED_MS;
  return now - fired < DEPLOY_ROUTINE_HARD_CAP_MS && now - beat < DEPLOY_ROUTINE_ABANDONED_MS;
}

// True when the latest click will be handed over with nobody clicking again:
// its session is still to report, or has just reported "done".
function deployClickWillHandOver(project, now = Date.now()) {
  if (deployClickPending(project, now)) return true;
  const requestedAt = openDeployClickMs(project);
  const r = requestedAt ? project.deployRoutine : null;
  if (!r || r.status !== "done" || !sessionForClick(r, requestedAt)) return false;
  return now - Math.max(requestedAt, toMillis(r.finishedAt)) < DEPLOY_HANDOVER_WAIT_MS;
}

// The pipeline has this train now: resuming, queued, waiting for its tests or
// for a person to merge its PR, or merging.
function trainInFlight(project) {
  const p = project || {};
  return p.trainReady === true || p.trainStatus === "deploying" || p.trainStatus === "awaiting-human-merge";
}

// Would a Deploy to Main click now be a second one? A refused, conflicted or
// merged release is not in flight, so a new click there still works.
function deployInFlight(project, now = Date.now()) {
  return trainInFlight(project) || deployClickWillHandOver(project, now);
}

// The first sentence of a refusal, short enough for one status line.
function refusalLine(note) {
  const text = String(note || "").replace(/\s+/g, " ").trim().replace(/^(Deploy refused|WordPress side (?:NOT|not) applied)[:.]?\s*/i, "");
  const clean = (text.split(/(?<=\.)\s(?=[A-Z])/)[0] || "").replace(/\.$/, "");
  return clean.length > 140 ? clean.slice(0, 137) + "…" : clean;
}

function toMillis(v) {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
  if (typeof v === "object" && typeof v._seconds === "number") return v._seconds * 1000;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : 0;
}

// "just now", "12 min", "2 h", "3 d".
function ageLabel(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

// When the card entered its column: statusEnteredAt, else updatedAt (cards
// from before the stamp; the backfill copies the same value), else createdAt.
function statusEnteredMs(item) {
  return toMillis(item && item.statusEnteredAt) || toMillis(item && item.updatedAt) || toMillis(item && item.createdAt);
}

function titled(item) {
  const t = String(item.title || "another ticket").replace(/\s+/g, " ").trim();
  return `"${t.length > 60 ? `${t.slice(0, 59)}…` : t}"`;
}
function titleOf(ctx, id, fallback) {
  if (!id) return fallback || "another ticket";
  const it = ctx && ctx.itemsById ? ctx.itemsById[id] : null;
  return (it && it.title) || fallback || "another ticket";
}

const ON_TRAIN = new Set(["ready-for-testing", "ready-to-publish"]);
function onTrain(item) {
  return !!item && !!item.deployCommit && ON_TRAIN.has(item.status);
}

// Heartbeat of the attempt being waited for (buildSession.attemptId must
// match the card's buildAttemptId), or null.
function heartbeat(item, now) {
  const bs = item.buildSession;
  const attempt = item.buildAttemptId || (item.lastFire && item.lastFire.buildAttemptId);
  if (!bs || !attempt || bs.attemptId !== attempt) return null;
  const at = Math.min(toMillis(bs.heartbeatAt), now);
  if (!at) return null;
  const phase = typeof bs.phase === "string" && bs.phase.trim() ? bs.phase.trim().slice(0, 40) : "";
  return { at, phase };
}

// Has a build been started for this card and not reported back?
function building(item) {
  const fire = item.lastFire;
  if (!fire || fire.status !== "started") return false;
  const fired = toMillis(fire.at);
  const bs = item.buildSession;
  if (bs && (bs.status === "done" || bs.status === "error") && (toMillis(bs.reportedAt) || toMillis(bs.finishedAt)) >= fired) return false;
  return true;
}

function result(state, line, waitingOn, since, now, opts = {}) {
  const sinceMs = since || 0;
  const ageMs = sinceMs ? Math.max(0, now - sinceMs) : 0;
  const threshold = opts.threshold ? AGE_THRESHOLDS[opts.threshold] : 0;
  return {
    state, line, waitingOn,
    since: sinceMs ? new Date(sinceMs).toISOString() : null,
    ageMs,
    warn: !!(threshold && sinceMs && ageMs >= threshold),
    action: opts.action || "open",
  };
}

// The card's single status line. ctx: { itemsById, projectsById } for titles
// and siblings (optional; a missing title reads "another ticket"). dependencies:
// {id: {status, title} | null} for tickets waited for that itemsById lacks (another
// project's, a Staff Kanban one, one this reader may not see); null: gone, so not waited for.
function cardState(item, project, now = Date.now(), ctx = {}) {
  const it = item || {};
  const p = project || {};
  const status = it.status || "backlog";
  const entered = statusEnteredMs(it);
  const age = (ms) => (ms ? ` · ${ageLabel(now - ms)}` : "");

  if (status === "archived") return result("archived", "Archived", "nobody", toMillis(it.archivedAt) || entered, now);

  if (status === "published-live") {
    if (it.revertReady) return result("reverting", "Reverting · revert PR being opened", "automation", entered, now);
    const c = it.deployConclusion;
    if (it.mergeCommit && (c === "pending" || (!c && it.deployRunUrl))) return result("live-deploying", "Live · deploy running", "automation", entered, now);
    if (c === "success") return result("live", "Live · deploy checked", "nobody", entered, now);
    // Merged, and none of its files needed a deploy: finished, like "Live".
    if (c === "not-applicable") return result("live", "Live · nothing to deploy", "nobody", entered, now);
    if (c && c !== "pending") return result("live-deploy-failed", `Live · deploy ${c}`, "decision", entered, now, { action: "open" });
    return result("live", "Live", "nobody", entered, now);
  }

  if (status === "ready-to-publish") {
    if (it.mergeReady) return result("deploying", "Deploying · merge in progress", "automation", entered, now);
    const ts = p.trainStatus;
    const held = ts === "deploying" || ts === "awaiting-human-merge" || p.trainReady === true;
    if (held) {
      const heldSince = toMillis(p.trainStuckSince) || toMillis(p.trainHoldSince) || toMillis(p.deployNotifyRequestedAt) || entered;
      if (ts === "awaiting-human-merge") return result("awaiting-human-merge", `Deploying · waits for a person to merge the PR${age(heldSince)}`, "decision", heldSince, now);
      if (p.trainHold === "queued") return result("deploy-queued", `Queued behind ${queuedBehindName(p)}`, "another project", heldSince, now);
      if (p.trainHold === "tests-red") return result("deploy-tests-red", `Deploying · tests failing${age(heldSince)}`, "decision", heldSince, now);
      if (p.trainHold === "tests-running") return result("deploy-tests-running", `Deploying · tests running ${ageLabel(now - heldSince)}`, "automation", heldSince, now);
      return result("deploying", `Deploying${age(heldSince)}`, "automation", heldSince, now);
    }
    if (ts === "conflict") return result("deploy-conflict", "Deploy blocked · merge conflict", "decision", toMillis(p.trainStuckSince) || entered, now, { action: "deploy" });
    const projectItems = ctx.projectItems || projectItemsFrom(ctx, p.id);
    const fixes = releaseFixes(projectItems, ctx), inHand = fixInHand(projectItems, ctx);
    const flagged = refusedForItself(it) || !!(it.blocked && it.blocked.reason);
    const fix = flagged ? fixes.find((f) => sentBackFix(f).releaseFix.itemIds.includes(it.id)) : null;
    if (fix) {
      const since = toMillis(refusedForItself(it) ? it.deployRefusal.at : it.blocked.setAt) || entered;
      return fixUnderWay(fix, releaseTickets(projectItems, ctx))
        ? result("deploy-refused", `Refused at deploy · ${titled(fix)} is being built to fix it`, "automation", since, now)
        : result("deploy-refused", `Refused at deploy · ${titled(fix)} fixes it. Next: send that to build${age(since)}`, "decision", since, now, { threshold: "backlog-blocked" });
    }
    if (refusedForItself(it) && !it.deployRefusal.stopped) return result("deploy-taken-off", `Refused at deploy · being taken off the release · ${refusalLine(refusedNote(it))}`, "automation", toMillis(it.deployRefusal.at) || entered, now);
    const refused = refusedForItself(it) ? { note: refusedNote(it), since: toMillis(it.deployRefusal.at) || entered } : it.blocked && it.blocked.reason ? { note: String(it.blocked.note || ""), since: toMillis(it.blocked.setAt) || entered } : deployRefusal(p, projectItems);
    if (refused) {
      if (!flagged && inHand) return result("approved-waiting", `Approved · waits for ${titled(inHand)}, which fixes this release`, "another ticket", entered, now, { threshold: "ready-to-publish" });
      const why = refusalLine(refused.note);
      const route = refusedForItself(it) && it.deployRefusal.stopped ? ` · Next: ${STACKED_ROUTE}` : "";
      return result("deploy-refused", `Deploy refused${why ? ` · ${why}` : ""}${route}${age(refused.since)}`, "decision", refused.since || entered, now, { threshold: "backlog-blocked", action: "open" });
    }
    const running = deployRunning(p, projectItems);
    if (running) return result("deploying", `Deploying · Deploy session applying the site${age(running.since)}`, "automation", running.since, now);
    const gate = deployGate(p, projectItems, ctx);
    if (gate && gate.kind === "testing") return result("approved-waiting", `Approved · waits for ${gate.title} to be approved`, "another ticket", entered, now, { threshold: "ready-to-publish" });
    if (gate && gate.kind === "revert") return result("approved-waiting", `Approved · waits for the revert of ${gate.title}`, "another ticket", entered, now, { threshold: "ready-to-publish" });
    if (gate && gate.kind === "tests-red") return result("approved-tests-red", `Approved · train tests failing${age(entered)}`, "decision", entered, now, { threshold: "ready-to-publish" });
    if (gate && gate.kind === "fix") return result("approved-waiting", `Approved · waits for ${gate.title}, which fixes this release`, "another ticket", entered, now, { threshold: "ready-to-publish" });
    if (gate && gate.kind === "refused" && inHand) return result("approved-waiting", `Approved · waits for ${titled(inHand)}, which fixes this release`, "another ticket", entered, now, { threshold: "ready-to-publish" });
    if (gate && gate.kind === "refused") return result("deploy-refused", `Approved · Deploy to Main was refused${age(gate.since)}`, "decision", gate.since || entered, now, { threshold: "backlog-blocked" });
    return result("approved", `Approved · ready for Deploy to Main${age(entered)}`, "approver", entered, now, { threshold: "ready-to-publish", action: "deploy" });
  }

  if (status === "ready-for-testing") {
    // Nothing here for a person (17 Nov 2026): a ticket that changes only
    // test files approves itself once its tests pass (the automation stamps
    // testOnly when it lands), and a flaky-test ticket with nothing to deploy
    // closes itself. Neither is listed under Needs attention. A red or unrun
    // test result is a person's again.
    if (!it.revertRequested) {
      if (!it.deployCommit && it.noDeploymentRequired && it.autoRaised === true && it.flakyCaseId) {
        return result("auto-closing", "Already fixed · closes by itself", "automation", entered, now);
      }
      const tt = it.trainTest && it.trainTest.sha === it.deployCommit ? it.trainTest.state : null;
      if (it.testOnly === true && it.deployCommit && tt !== "failed" && tt !== "not-run") {
        return result("auto-approving", tt === "passed" ? "Tests only · tests passed · approving by itself" : "Tests only · approves itself when its tests pass", "automation", entered, now);
      }
    }
    const round = Number(it.testRound) || 0;
    const r = round >= 2 ? ` · round ${round}` : "";
    return result("testing", `Ready to test${r}${age(entered)}`, "tester", entered, now, { threshold: "ready-for-testing", action: "test" });
  }

  // Backlog.
  // Sent back, and held while the advisor picks the quickest safe fix
  // (functions/triage.js). It is asked once and answers within 10 minutes.
  if (it.triage && it.triage.status === "requested" && !it.patchReady) {
    return result("triage", "Sent back · the advisor is choosing the fix", "automation", toMillis(it.triage.requestedAt) || entered, now);
  }
  if (it.revertRequested) {
    const by = Array.isArray(it.revertBlockedBy) ? it.revertBlockedBy : [];
    if (by.length) {
      const first = titleOf(ctx, revertBlockerId(by[0], ctx), revertBlockerTitle(by[0]));
      return result("revert-blocked", `Being taken off the release · blocked by ${first}${by.length > 1 ? ` +${by.length - 1}` : ""}`, "another ticket", entered, now, { threshold: "backlog-blocked" });
    }
    return result("reverting", "Being taken off the release", "automation", entered, now);
  }
  const blocked = it.blocked && it.blocked.reason ? it.blocked : null;
  if (blocked) {
    const since = toMillis(blocked.setAt) || entered;
    if (blocked.reason === "waiting-on-dependency") {
      const ids = Array.isArray(it.dependsOnItemIds) ? it.dependsOnItemIds : [];
      const pending = ids.filter((id) => { const d = ctx.itemsById && ctx.itemsById[id]; return !d || (d.status || "backlog") === "backlog"; });
      const first = pending[0] || ids[0];
      const name = first ? titleOf(ctx, first) : String(blocked.note || "other tickets").replace(/^Waiting for:\s*/i, "").split(". ")[0];
      const stuck = blocked.stuckOn && blocked.stuckOn.itemId;
      if (stuck) return result("dependency-stuck", `Waiting for ${name}, which is blocked${age(since)}`, "another ticket", since, now, { threshold: "backlog-blocked" });
      return result("waiting-dependency", `Waiting for ${name} to land`, "another ticket", since, now);
    }
    // At odds with itself about Fable (build-preflight.js → modelHoldPlan): only an
    // edit settles it, so there is no Answer.
    if (isModelHold(blocked)) return result("needs-decision", `Needs an edit before it can build${age(since)}`, "decision", since, now, { threshold: "backlog-blocked" });
    if (blocked.reason === "needs-decision") return result("needs-decision", `Needs your decision${age(since)}`, "decision", since, now, { threshold: "backlog-blocked", action: "answer" });
    // A Fable ticket (YLtR6cSO9U9fwLHf3uXY) needs Claude Fable 5.2, not Opus.
    if (blocked.reason === "model-unavailable") return result("model-unavailable", `Not built: needs ${it.model === "fable" ? "Fable" : "Opus"}${age(since)}`, "decision", since, now, { threshold: "backlog-blocked" });
    // Required tools (Flow 8/9): the session lacked a connector the project
    // needs. A person adds it (or a project Routine) and clears the flag.
    if (blocked.reason === "tools-unavailable") {
      const missing = Array.isArray(blocked.missing) && blocked.missing.length ? blocked.missing.join(", ") : "";
      return result("tools-unavailable", `${missing ? `Not built: this session has no ${missing}` : "Not built: a tool this project needs is missing"}${age(since)}`, "decision", since, now, { threshold: "backlog-blocked" });
    }
    // A flag the pipeline raised and answers itself is not a question for a
    // person (16 Nov 2026: "Waiting for your answer" on a card whose note
    // said "Nothing to answer"). It waits on the automation, with no Answer
    // prompt, until the senior model writes a question of its own.
    const self = selfAnswering(it);
    if (self === "retrying") {
      const senior = (Number(it.autoAnswers) || 0) >= AUTO_ANSWER_LIMITS.answers || SENIOR_FIRST_KINDS.includes(blocked.kind);
      return result("auto-retry", senior ? "With the senior model to make the call · nothing to answer" : "Being rebuilt by itself · nothing to answer", "automation", since, now);
    }
    if (self === "asking") return result("asking", `Needs your pick: one question, options to click${age(since)}`, "decision", since, now, { threshold: "backlog-blocked", action: "answer" });
    return result("waiting-input", `Waiting for your answer${age(since)}`, "decision", since, now, { threshold: "backlog-blocked", action: "answer" });
  }
  // Stopped by a Claude usage limit (Faw9GxbibepaXQxZoidk): waits on nobody.
  const limit = usageLimitTag(it, now);
  if (limit) return result("usage-limit", `${limit.title} · ${limit.detail.charAt(0).toLowerCase()}${limit.detail.slice(1)}`, "automation", toMillis(it.usageLimit.since) || entered, now);
  // Its Routine is known not to start (jUQnp7cYd87YmNPZBYnM): one ticket is tried at a time, this one or
  // another, until a session starts. Its own current session's heartbeat ends it at once.
  const fired = toMillis(it.lastFire && it.lastFire.at);
  if (it.startHold && !it.patchReady && !it.buildAfterTrain) {
    const hb = heartbeat(it, now), bs = it.buildSession || {};
    const ran = !!fired && ((hb && hb.at >= fired) || toMillis(bs.reportedAt) >= fired);
    if (!ran) return result("start-hold", "Held · build sessions do not start · tried again by itself", "automation", toMillis(it.startHold.since) || entered, now);
  }
  // One plain-language notice (n32FIBVwZb5OyPXxHDdp, 21 Dec 2026): a video
  // ticket waiting for a Fable run, or a build that has not started on any
  // model. Not a flag and nothing to answer: it is retried by itself and waits
  // on nobody. A video ticket that has waited a day is listed under Needs
  // attention (22 Dec 2026). A build that does not start is listed there within
  // the hour, once for its Routine rather than per ticket (startAttention).
  const notice = it.startNotice && it.startNotice.text ? it.startNotice : null;
  if (notice && !it.patchReady) {
    const at = toMillis(notice.at);
    const bs = it.buildSession || {};
    if (at && !(toMillis(bs.heartbeatAt) > at) && !(toMillis(bs.reportedAt) > at)) {
      if (notice.kind === "weekly-missed") return result("start-notice", "Last scheduled run was missed · reason in the comments", "decision", at, now);
      const line = notice.kind === "fable-wait" ? "Waiting for a Fable 5.2 run · tried again by itself" : "Build not started · tried again by itself";
      return result("start-notice", line, "automation", at, now, notice.kind === "fable-wait" ? { threshold: "backlog-blocked" } : {});
    }
  }
  // Its statements about other companies are being checked by another run (functions/fact-check.js).
  if (it.patchReady && it.factCheck && it.factCheck.status === "requested") return result("fact-check", "Built · its facts are being checked", "automation", toMillis(it.factCheck.requestedAt) || entered, now);
  if (it.buildAfterTrain && passesTrainLock(it, p, ctx.releaseItems || Object.values(ctx.itemsById || {}))) return result("release-fix", it.patchReady ? "Built · lands on this release, which it fixes" : "Fixes this release · its build starts by itself", "automation", entered, now);
  if (it.patchReady && it.buildAfterTrain) return result("held-patch", "Built · joins the next release", "automation", entered, now);
  if (it.patchReady) return result("landing", "Built · landing on the train", "automation", toMillis(it.updatedAt) || entered, now);
  const deps = Array.isArray(it.dependsOnItemIds) ? it.dependsOnItemIds : [];
  const known = { ...(ctx.dependencies || {}), ...(ctx.itemsById || {}) };
  const unmet = deps.filter((id) => known[id] && (known[id].status || "backlog") === "backlog");
  // Not read is not landed: such a ticket may still be waiting. (A caller that gives no
  // tickets at all, flow-metrics.js, asks for the ticket's own state only.)
  const unread = deps.filter((id) => known[id] === undefined);
  const unknown = ctx.itemsById ? unread : [];
  // Filed by the Deploy session, and not started yet (functions/pipeline-filed.js). A ticket
  // it depends on holds it as well, and is what the line below names.
  const firstStart = it.buildAfterTrain && it.pipelineFiled && !it.lastFire && !it.buildAttemptId;
  if (firstStart && !unmet.length && !unknown.length) return result("rebuild-after-train", "Starts by itself when the release it came from has merged", "automation", entered, now);
  if (it.buildAfterTrain && !firstStart) return result("rebuild-after-train", "Rebuild waits for this release to merge", "automation", entered, now);
  // Marked at intake behind another project's ticket, and nobody has sent it: the mark alone
  // never starts it, so after a day it reads as what it is.
  const unsent = unsentSince(it, p, entered);
  const notSent = unsent > 0 && !unmet.length && !unread.length && now - unsent >= AGE_THRESHOLDS["not-sent"];
  const notSentLine = () => result("not-sent", `Not sent to build${age(unsent)} · Next: Ready for Dev`, "decision", unsent, now, { threshold: "not-sent", action: "build" });
  if (notSent && !it.buildAfterTrain && it.queuedAfter && it.queuedAfter.crossProject && !it.queuedAfter.requested) return notSentLine();
  if (it.queuedAfter && it.queuedAfter.itemId) return result("queued", `Queued: builds after ${titleOf(ctx, it.queuedAfter.itemId, it.queuedAfter.title)}`, "another ticket", entered, now);
  if (building(it)) {
    const hb = heartbeat(it, now);
    if (hb) return result("building", `Building · ${hb.phase || "working"} · heard from ${ageLabel(now - hb.at) === "just now" ? "just now" : `${ageLabel(now - hb.at)} ago`}`, "automation", fired || hb.at, now, { threshold: "building" });
    return result("building", `Building · starting${age(fired)}`, "automation", fired, now, { threshold: "building" });
  }
  const fire = it.lastFire;
  if (fire && fire.status === "retrying") {
    const tries = Number(fire.attempts) || 1;
    return result("fire-retrying", `Build start retrying · try ${tries + 1}`, "automation", toMillis(fire.at) || entered, now);
  }
  if (fire && fire.status === "failed" && toMillis(fire.at) >= entered) return result("fire-failed", "Build could not start · Ready for Dev to try again", "decision", toMillis(fire.at), now);
  if (unmet.length) return result("after-dependency", `Builds after ${titleOf({ itemsById: known }, unmet[0])}`, "another ticket", entered, now);
  if (it.buildSession && it.buildSession.status === "error" && toMillis(it.buildSession.reportedAt || it.buildSession.finishedAt) >= entered) {
    return result("build-errored", "Last build stopped · Ready for Dev to try again", "nobody", entered, now);
  }
  if (unknown.length) return result("after-dependency", "Builds after another ticket", "another ticket", entered, now);
  if (notSent) return notSentLine();
  return result("backlog", "In Backlog · not started", "nobody", entered, now);
}

// Since when this Backlog ticket has waited for a person to send it to build, or 0 when it
// does not: it has a time, a build was asked for since it entered Backlog, or its project
// takes no builds. Everything else that holds a ticket has a line of its own above. It is
// only ever listed, never started: a person may have parked it.
function unsentSince(it, p, entered) {
  if (p.finalised || p.archived === true || it.scheduledBuildAt || it.rebuildRequestedAt || it.startRetryAt || it.weeklyCheck) return 0;
  const fire = it.lastFire || {};
  if (fire.status !== "refused" && toMillis(fire.at) >= entered && toMillis(fire.at)) return 0;
  // It came due with auto-build off: it has waited since then.
  const run = it.scheduledRun;
  return Math.max(entered, (run && run.state === "ready" && toMillis(run.settledAt)) || 0);
}

function queuedBehindName(p) {
  const m = /^Queued behind (.+?)'s deploy/.exec(String(p.trainNote || ""));
  return m ? `${m[1]}'s deploy` : "another project's deploy";
}

// revertBlockedBy entries are titles or "id: title" strings depending on the
// writer; take whichever is there.
function revertBlockerId(entry, ctx) {
  const s = String(entry || "");
  return ctx.itemsById && ctx.itemsById[s] ? s : null;
}
function revertBlockerTitle(entry) {
  const s = String(entry || "").trim();
  return s || "a later ticket";
}

function projectItemsFrom(ctx, projectId) {
  if (!ctx || !ctx.itemsById) return [];
  return Object.values(ctx.itemsById).filter((i) => i && i.projectId === projectId);
}

// Why Deploy to Main is not offered for an otherwise approvable train, or
// null. {kind: "testing"|"revert"|"tests-red"|"queued"|"conflict"|"deploying"|"empty"|"refused"|"fix", title, line}
function deployGate(project, items, ctx = {}) {
  const p = project || {};
  const list = (items || []).filter((i) => i && (!p.id || !i.projectId || i.projectId === p.id));
  const reverting = list.filter((i) => (i.status || "backlog") === "backlog" && i.revertRequested);
  const train = list.filter(onTrain);
  const testing = train.filter((i) => i.status === "ready-for-testing");
  const approved = train.filter((i) => i.status === "ready-to-publish");
  if (p.trainHold === "queued") return { kind: "queued", title: queuedBehindName(p), line: `Queued behind ${queuedBehindName(p)}` };
  const red = Object.keys(p.trainTestsRed || {});
  const redGate = () => {
    const fixer = redCulprit(p, list);
    return { kind: "tests-red", title: red.join(", "), line: `Tests failing: ${red.join(" and ")} — ${fixer ? `${fixer.title} is being sent back` : "nobody is pinned as the cause yet"}` };
  };
  if (p.trainHold === "tests-red" && red.length) return redGate();
  if (p.trainStatus === "deploying" || p.trainStatus === "awaiting-human-merge") return { kind: "deploying", title: "", line: "" };
  if (reverting.length) {
    const t = reverting[0].title || "a ticket";
    const deciding = reverting[0].triage && reverting[0].triage.status === "requested";
    return { kind: "revert", title: t, line: deciding ? `Deploy to Main waits while the advisor decides about ${t}` : `Deploy to Main appears when the revert of ${t} finishes` };
  }
  if (!approved.length) return testing.length ? { kind: "empty", title: "", line: "" } : null;
  if (testing.length) {
    const t = testing[0].title || "a ticket";
    return { kind: "testing", title: t, line: `Deploy to Main appears when ${t} is approved or sent back${testing.length > 1 ? ` (and ${testing.length - 1} more)` : ""}` };
  }
  if (red.length) return redGate();
  const held = deployWithheld(p, releaseTickets(list, ctx));
  if (held) {
    const fix = releaseFixes(list, ctx)[0];
    const inHand = !!fix && fix === fixInHand(list, ctx);
    const send = fix ? `Next: send ${titled(fix)} to build. It fixes this release.` : "";
    if (!held.refused) return { kind: "fix", title: titled(fix), inHand, line: `Deploy to Main waits for ${titledList(held.fixes)} to be built and approved. ${inHand ? `${held.fixes.length === 1 ? "It fixes" : "They fix"} this release.` : send}` };
    return { kind: "refused", title: "", since: held.since, line: `Deploy to Main was refused: ${refusedText(held.refused.reason)}. ${inHand ? `${titled(fix)} is being built to fix it.` : send || `Next: ${held.action}`}` };
  }
  return null;
}
// A refusal's own words, for a line that may wrap: without "Not merged:" and the like.
function refusedText(note) {
  const t = String(note || "").replace(/\s+/g, " ").trim().replace(/^(?:Not merged|Not deployed|Deploy refused)[:.]?\s*/i, "");
  return (t.length > 320 ? `${t.slice(0, 317)}…` : t).replace(/\.$/, "");
}

// The ticket a red train names as its cause: a train card whose own test
// record failed on the commit it is on. null when none can be pinned.
function redCulprit(p, items) {
  return (items || []).find((i) => onTrain(i) && i.trainTest && i.trainTest.state === "failed" && i.trainTest.sha === i.deployCommit) || null;
}

// Why this project's train is stuck — one of TRAIN_STUCK_THRESHOLDS' keys —
// or null. The five states the 14 Nov review found had no clock and no alert.
function trainStuckReason(project, items, ctx = {}) {
  const p = project || {};
  const list = (items || []).filter((i) => i && (!p.id || !i.projectId || i.projectId === p.id));
  if (p.trainStatus === "conflict") return "conflict";
  if (p.trainStatus === "awaiting-human-merge") return "awaiting-human-merge";
  const red = p.trainHold === "tests-red" || Object.keys(p.trainTestsRed || {}).length > 0;
  if (red && !redCulprit(p, list)) return "tests-red-no-culprit";
  if (list.some((i) => (i.status || "backlog") === "backlog" && i.revertRequested && Array.isArray(i.revertBlockedBy) && i.revertBlockedBy.length)) return "revert-blocked";
  if ((deployRefusal(p, list) || heldFromDeploy(p, list, ctx)) && !refusalInHand(p, list, ctx)) return "deploy-refused";
  if (p.trainLocked) {
    const train = list.filter(onTrain);
    if (train.some((i) => i.status === "ready-to-publish") && train.some((i) => i.status === "ready-for-testing")) return "locked-unapproved";
  }
  return null;
}

// Refused as it is, or approved with only a fix still to come. (A release that is still
// being tested waits for that first.)
function heldFromDeploy(p, list, ctx) {
  const all = releaseTickets(list, ctx), held = deployWithheld(p, all);
  return !!held && (!!held.refused || all.filter(onTrain).every((i) => i.status === "ready-to-publish"));
}

// Is something putting the refusal right already? A fix for this release under way,
// or a ticket sent back: coming off, or off since a refusal no ticket is flagged for.
// Not one the closing release itself holds, when the refusal is about another ticket:
// its rebuild waits for this release, and this release for something else.
function refusalInHand(p, list, ctx) {
  const all = releaseTickets(list, ctx);
  if (fixInHand(list, ctx)) return true;
  const back = all.filter((i) => i && (i.status || "backlog") === "backlog");
  if (back.some((i) => i.revertRequested && i.deployCommit)) return true;
  if (list.some((i) => onTrain(i) && i.status === "ready-to-publish" && (refusedForItself(i) || (i.blocked && i.blocked.reason)))) return false;
  if (releaseFixes(list, ctx).length) return false; // it waits for a fix nobody is building
  const said = deployRefusal(p, list) || {};
  const since = said.since || toMillis((p.deployRefused || {}).at);
  return !!since && back.some((i) => (!i.buildAfterTrain || refusalIsAbout(i, p, said.note, all)) && i.lastFailureReason && Array.isArray(i.revertedCommits) && i.revertedCommits.length > 0 && toMillis(i.lastFailureReason.at) >= since);
}

// Was the refusal for this ticket, which has left the train since? It names it; or it
// names no ticket still on the train, and this one was on what was refused.
function refusalIsAbout(item, p, note, all) {
  const r = p.deployRefused || {};
  const text = `${note || ""} ${r.reason || ""}`.replace(/\s+/g, " ");
  const named = (i) => {
    const title = String(i.title || "").replace(/\s+/g, " ").trim().slice(0, 45);
    return (String(i.id).length > 8 && text.includes(i.id)) || (!!title && text.includes(title));
  };
  if (named(item)) return true;
  return !all.some((i) => onTrain(i) && named(i)) && String(r.key || "").split("|").some((part) => part.startsWith(`${item.id}:`));
}

// What projects/{id} should gain so trainStuckSince tracks the stuck state:
// a patch of {trainStuckSince, trainStuckReason, trainStuckEscalatedAt}, or
// null for "no change". Escalated once per spell, after the reason's
// threshold; cleared when the state ends. Pure: the automation writes it.
function trainStuckPatch(project, items, now = Date.now(), ctx = {}) {
  const p = project || {};
  const reason = trainStuckReason(p, items, ctx);
  const since = toMillis(p.trainStuckSince);
  if (!reason) {
    if (!since && !p.trainStuckReason && !p.trainStuckEscalatedAt) return null;
    return { trainStuckSince: null, trainStuckReason: null, trainStuckEscalatedAt: null };
  }
  if (!since || p.trainStuckReason !== reason) {
    return { trainStuckSince: new Date(now).toISOString(), trainStuckReason: reason, trainStuckEscalatedAt: null };
  }
  if (!p.trainStuckEscalatedAt && now - since >= TRAIN_STUCK_THRESHOLDS[reason]) {
    return { trainStuckEscalatedAt: new Date(now).toISOString() };
  }
  return null;
}

// The project's train in one line, the same shape as cardState.
function trainState(project, items, now = Date.now(), ctx = {}) {
  const p = project || {};
  const list = (items || []).filter((i) => i && (!p.id || !i.projectId || i.projectId === p.id));
  const train = list.filter(onTrain);
  const reason = trainStuckReason(p, items, ctx);
  const stuckSince = toMillis(p.trainStuckSince);
  const since = (reason && p.trainStuckReason === reason && stuckSince) || 0;
  const threshold = reason ? TRAIN_STUCK_THRESHOLDS[reason] : 0;
  const out = (state, line, waitingOn, s, action = "open") => {
    const ageMs = s ? Math.max(0, now - s) : 0;
    return { state, line, waitingOn, since: s ? new Date(s).toISOString() : null, ageMs, warn: !!(threshold && s && ageMs >= threshold), action, stuckReason: reason, escalated: !!p.trainStuckEscalatedAt };
  };
  const age = (s) => (s ? ` · ${ageLabel(now - s)}` : "");
  if (reason === "conflict") return out("conflict", `Deploy blocked · merge conflict${age(since)}`, "decision", since, "deploy");
  if (reason === "awaiting-human-merge") return out("awaiting-human-merge", `Train PR waits for a person to merge it${age(since)}`, "decision", since);
  if (p.trainHold === "queued") return out("queued", `Queued behind ${queuedBehindName(p)}`, "another project", toMillis(p.updatedAt));
  if (p.trainStatus === "deploying" || p.trainReady === true) {
    if (p.trainHold === "tests-running") return out("deploying", "Deploying · tests running", "automation", 0);
    if (reason === "tests-red-no-culprit") return out("tests-red", `Deploying · tests failing, no ticket pinned${age(since)}`, "decision", since);
    if (p.trainHold === "tests-red") return out("tests-red", "Deploying · tests failing · the failing ticket is being sent back", "automation", 0);
    return out("deploying", "Deploying", "automation", 0);
  }
  if (reason === "tests-red-no-culprit") return out("tests-red", `Train tests failing · no ticket pinned${age(since)}`, "decision", since);
  if (reason === "revert-blocked") {
    const t = list.find((i) => (i.status || "backlog") === "backlog" && i.revertRequested && (i.revertBlockedBy || []).length);
    return out("revert-blocked", `Revert of ${(t && t.title) || "a ticket"} blocked by a later ticket${age(since)}`, "decision", since);
  }
  if (!train.length) return out("idle", "No release on the train", "nobody", 0);
  const gate = deployGate(p, list, ctx);
  if (reason === "locked-unapproved") return out("locked-unapproved", `Release locked · ${gate && gate.title ? `${gate.title} not approved yet` : "a ticket not approved yet"}${age(since)}`, "tester", since, "test");
  if (reason === "deploy-refused" && threshold && ((since && now - since >= threshold) || p.trainStuckEscalatedAt)) {
    const all = releaseTickets(list, ctx), said = deployWithheld(p, all), why = refusalLine((deployRefusal(p, list) || {}).note || (said && said.reason));
    const fix = releaseFixes(list, ctx)[0], r = p.deployRefused || {};
    const next = fix ? `send ${titled(fix)} to build, it fixes this release` : r.retry === true && r.key === deployTrainKey(all.filter(onTrain)) ? "click Deploy to Main again" : REFUSED_ROUTE;
    return out("deploy-refused", `${TRAIN_STUCK_LABELS[reason]}${why ? ` · ${why}` : ""} · Next: ${next}${age(since)}`, "decision", since);
  }
  if (gate && gate.kind === "refused") return out("deploy-refused", `${gate.line}${age(since || gate.since)}`, "decision", since || gate.since);
  const running = deployRunning(p, list);
  const fixing = deployRefusal(p, list) && fixInHand(list, ctx);
  if (gate && gate.kind === "fix") {
    if (running && reason !== "deploy-refused") return out("deploying", `Deploying · Deploy session applying the site${age(running.since)}`, "automation", running.since);
    if (fixing) return out("deploy-refused", `Deploy refused · ${titled(fixing)} is being built to fix it`, "automation", 0);
    return out("waiting", `${gate.line}${age(since)}`, gate.inHand ? "automation" : "decision", since);
  }
  if (gate && gate.line) return out("waiting", gate.line, gate.kind === "tests-red" ? "decision" : (gate.kind === "queued" ? "another project" : "tester"), 0, gate.kind === "testing" ? "test" : "open");
  if (running && reason !== "deploy-refused") return out("deploying", `Deploying · Deploy session applying the site${age(running.since)}`, "automation", running.since);
  if (reason === "deploy-refused") {
    const why = refusalLine((deployRefusal(p, list) || {}).note);
    return out("deploy-refused", `Deploy refused${why ? ` · ${why}` : ""}${age(since)}`, "decision", since, "open");
  }
  if (fixing) return out("deploy-refused", `Deploy refused · ${titled(fixing)} is being built to fix it`, "automation", 0);
  if (train.every((i) => i.status === "ready-to-publish")) return out("approved", `Approved · ${train.length} ticket${train.length === 1 ? "" : "s"} ready for Deploy to Main`, "approver", 0, "deploy");
  return out("testing", `${train.length} ticket${train.length === 1 ? "" : "s"} on the train · testing`, "tester", 0, "test");
}

const PERSON = new Set(["tester", "approver", "decision"]);

// What the functions above need to know about a release from its projects' tickets.
function releaseContext(project, items, projectsById = {}) {
  const releaseItems = releaseItemsOf(project, items, projectsById);
  return { releaseItems, trainItems: releaseItems.filter(onTrain) };
}

// Everything waiting on a person or stuck past its threshold, across
// projects, oldest first. Entries:
// {kind: "ticket"|"train", id, projectId, projectName, title, line, waitingOn,
//  since, ageMs, warn, action, createdByEmail}
function needsAttention(items, projects, now = Date.now(), { dependencies } = {}) {
  const list = (items || []).filter(Boolean);
  const itemsById = Object.fromEntries(list.map((i) => [i.id, i]));
  const byProject = {};
  for (const i of list) (byProject[i.projectId] = byProject[i.projectId] || []).push(i);
  const projById = Object.fromEntries((projects || []).filter(Boolean).map((p) => [p.id, p]));
  // A release group's tickets are one release: a fix in one project may correct another's.
  const releases = {};
  const release = (p) => (releases[p.id] = releases[p.id] || (p.releaseGroupId ? releaseContext(p, list, projById) : {}));
  const out = [];
  for (const i of list) {
    if (!i.status || i.status === "archived") continue;
    const p = projById[i.projectId] || { id: i.projectId };
    const s = cardState(i, p, now, { itemsById, dependencies, projectItems: byProject[i.projectId] || [], ...release(p) });
    if (!(PERSON.has(s.waitingOn) || s.warn)) continue;
    if (s.state === "live" || s.state === "backlog") continue;
    out.push({ kind: "ticket", id: i.id, projectId: i.projectId || null, projectName: p.name || "", title: i.title || "", line: s.line, waitingOn: s.waitingOn, since: s.since, ageMs: s.ageMs, warn: s.warn, action: s.action, createdByEmail: i.createdByEmail || null, state: s.state,
      // Approval routing (5IrenAlxufZqgRYWz2Dn): who it is routed to.
      routedApproverEmail: i.routedApproverEmail || null, routedDeployOwnerEmail: i.routedDeployOwnerEmail || null });
  }
  for (const p of projects || []) {
    if (!p) continue;
    const t = trainState(p, byProject[p.id] || [], now, { itemsById, ...release(p) });
    if (!t.stuckReason) continue;
    if (!(t.warn || t.escalated)) continue;
    out.push({ kind: "train", id: p.id, projectId: p.id, projectName: p.name || "", title: `${p.name || "Project"} train`, line: t.line.startsWith(TRAIN_STUCK_LABELS[t.stuckReason]) ? t.line : `${TRAIN_STUCK_LABELS[t.stuckReason]} · ${t.line}`, waitingOn: t.waitingOn, since: t.since, ageMs: t.ageMs, warn: true, action: t.action, createdByEmail: null, state: t.state, escalated: t.escalated,
      routedApproverEmail: null, routedDeployOwnerEmail: p.deploymentOwnerEmail ? String(p.deploymentOwnerEmail).toLowerCase() : null });
  }
  out.sort((a, b) => (b.ageMs - a.ageMs) || String(a.id).localeCompare(String(b.id)));
  return out;
}

// The focus groups whose gap to the leading vendor widened in the last 7 days of the search and AI
// visibility check (ticket VKGPBGfTuJgegLosCpiE), as entries for the same list. series:
// scheduleSeries/weekly-visibility, whose gapAlerts are written when a check is recorded or closes; a
// check after which the gap is no longer wider than the week before empties them.
function gapAttention(series, now = Date.now()) {
  const alerts = series && series.gapAlerts;
  if (!alerts || !Array.isArray(alerts.groups)) return [];
  const since = toMillis(alerts.at) || 0;
  return alerts.groups.filter((g) => g && g.slug).map((g) => ({
    kind: "visibility", id: String(g.slug), projectId: null, projectName: "", title: String(g.title || ""), line: String(g.line || ""), waitingOn: "automation",
    since: since ? new Date(since).toISOString() : null, ageMs: since ? Math.max(0, now - since) : 0, warn: true, action: "open", createdByEmail: null, state: "gap-widened",
    routedApproverEmail: null, routedDeployOwnerEmail: null,
  }));
}

// Answers held for the account owner while no account is marked as the owner (24 Dec 2026), as an entry
// for the same list. marker: consoleConfig/siteQuestionsReview, whose noOwner {since, count} the server writes
// and drops (functions/site-questions-review.js). It waits on an approver: an admin sets the owner.
function ownerAttention(marker, now = Date.now()) {
  const gap = marker && marker.noOwner, n = gap ? Number(gap.count) || 0 : 0;
  if (n < 1) return [];
  const since = toMillis(gap.since) || 0;
  return [{
    kind: "answer-engine", id: "no-owner", projectId: null, projectName: "", title: "Answer Engine: no account owner to approve answers",
    line: `${n} answer${n === 1 ? " is" : "s are"} waiting for a decision, and no account is marked as the account owner, so nobody can approve ${n === 1 ? "it" : "them"}. To fix it, set the CONSOLE_OWNER_EMAIL repository secret and run the Deploy backlog-tracker workflow with force ticked, or run scripts/set-owner-claim.js.`,
    waitingOn: "approver", since: since ? new Date(since).toISOString() : null, ageMs: since ? Math.max(0, now - since) : 0, warn: true, action: "open", createdByEmail: null, state: "no-owner",
    routedApproverEmail: null, routedDeployOwnerEmail: null,
  }];
}

// Sessions that cannot start (GLSHHTwOUCcuz7VshLUF, 24 Dec 2026), as entries for the same list: one per
// Routine, never one per ticket. status: systemStatus/routineStarts, whose records the automation writes
// (functions/routine-starts.js). `seeAll` is an admin; anyone else sees their own Routine's entry only.
// `projectId` keeps the Routines that failed for that project.
function startAttention(status, now = Date.now(), { seeAll = true, email = "", projectId = null } = {}) {
  const me = `member:${String(email || "").toLowerCase()}`;
  return Object.entries((status && status.routines) || {}).filter(([, r]) => r && toMillis(r.openedAt) && Array.isArray(r.fails) && r.fails.length
    && (seeAll || (!!email && r.account === me)) && (!projectId || r.fails.some((f) => f && f.projectId === projectId))).map(([id, r]) => {
    const since = toMillis(r.since) || toMillis(r.openedAt);
    const pid = projectId || (r.fails.find((f) => f && f.projectId) || {}).projectId || null;
    const owner = /^member:(.+)$/.exec(String(r.account || ""));
    return {
      kind: "routine", id, projectId: pid, projectName: "", title: String(r.label || "A Routine"),
      line: `${r.kind === "deploy" ? "Deploy sessions" : "Builds"} are not starting · since ${sydneyTime(since)} Sydney time · ${Number(r.tries) || r.fails.length} tries. ${[r.cause, r.action].filter(Boolean).join(" ")}`.trim(),
      waitingOn: "decision", since: new Date(since).toISOString(), ageMs: Math.max(0, now - since), warn: true, action: "open",
      createdByEmail: owner ? owner[1] : null, state: "not-starting", escalated: true, routedApproverEmail: null, routedDeployOwnerEmail: null,
    };
  });
}

// "Waiting on me": the signed-in member created the card, was asked about it
// (it waits on a decision and they filed it), or can approve (tester and
// approver waits, for a member who may approve). Approval routing
// (5IrenAlxufZqgRYWz2Dn): a ticket routed to them for sign-off, or a train
// they are the deployment owner of, is theirs whatever their role.
function waitingOnMe(entry, viewer) {
  if (!entry || !viewer) return false;
  const email = String(viewer.email || "").toLowerCase();
  const mine = !!email && String(entry.createdByEmail || "").toLowerCase() === email;
  if (mine && PERSON.has(entry.waitingOn)) return true;
  if (email && entry.waitingOn === "tester" && String(entry.routedApproverEmail || "").toLowerCase() === email) return true;
  if (email && entry.waitingOn === "approver" && String(entry.routedDeployOwnerEmail || "").toLowerCase() === email) return true;
  if (viewer.canApprove && (entry.waitingOn === "tester" || entry.waitingOn === "approver")) return true;
  if (viewer.canApprove && entry.kind === "train" && PERSON.has(entry.waitingOn)) return true;
  if (viewer.canApprove && entry.kind === "routine") return true; // an admin can put the Routine right
  if (viewer.canApprove && entry.state === "not-sent") return true; // one the pipeline filed has nobody else
  return false;
}

// The patch a status change should carry: statusEnteredAt when status moved,
// nothing otherwise. Used by the Cloud Function that stamps every writer.
function statusEnteredPatch(before, after, nowIso) {
  const b = before && before.status;
  const a = after && after.status;
  if (!a || a === b) return null;
  const stamped = after.statusEnteredAt;
  // A writer that stamped it itself in the same write needs nothing more.
  if (stamped && (!before || String(toMillis(stamped)) !== String(toMillis(before.statusEnteredAt)))) return null;
  return { statusEnteredAt: nowIso };
}

module.exports = { AUTO_ANSWER_LIMITS, SENIOR_FIRST_KINDS, selfAnswering, MODEL_HOLD_SETTER, isModelHold, isDependencyFlag, personQuestion, usageLimitTag, sydneyTime, WAITING_ON, AGE_THRESHOLDS, TRAIN_STUCK_THRESHOLDS, TRAIN_STUCK_LABELS, toMillis, ageLabel, statusEnteredMs, onTrain, cardState, deployGate, trainStuckReason, trainStuckPatch, trainState, needsAttention, gapAttention, ownerAttention, startAttention, waitingOnMe, statusEnteredPatch, deployRefusal, deployRunning, refusalLine, deployTrainKey, deployWithheld, deployRefusedAction, DEPLOY_ROUTINE_ABANDONED_MS, DEPLOY_FIRE_GRACE_MS, DEPLOY_ROUTINE_HARD_CAP_MS, ALREADY_DEPLOYING, deployClickPending, deployClickWillHandOver, trainInFlight, deployInFlight, FIX_ROUTE, releaseFixTargets, isReleaseFix, outstandingReleaseFixes, landedAction, passesTrainLock, releaseItemsOf, releaseContext };
