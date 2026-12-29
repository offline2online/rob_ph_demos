"use strict";
// Tickets the pipeline files for itself (wSpsblVYLWNhu3sriEiS, 30 Dec 2026).
//
// On 29 Dec 2026 the Deploy session filed three docs drift tickets (step 3c of the
// Deploy flow). No step starts such a ticket and nothing said it was waiting, so
// they sat in Backlog for up to 11 hours until a person clicked Ready for Dev.
// Now it carries
//   pipelineFiled {step: "docs-drift", projectId, itemIds, at}
//     projectId: the project whose Deploy session filed it; itemIds: the tickets
//     whose change caused the drift
// with buildAfterTrain, and sweepDeferredBuilds (scripts/run-backlog-automation.js)
// starts it once that release has merged. Intake gives both to every slice and part
// it cuts from the ticket (functions/ownership.js). A pipeline field: a browser never
// writes it (firestore.rules).
//
// Pure functions only, so test/pipeline-filed.test.js drives them directly.
const scheduleTime = require("./schedule-time");
const { ticketOwner } = require("./owner-firing");

const DOCS_DRIFT = "docs-drift";
// (A correction for a release that is closing starts at once instead: releaseFix.)
const isMarked = (item) => !!(item && item.pipelineFiled && item.pipelineFiled.step === DOCS_DRIFT && !item.releaseFix);

// A drift ticket a Deploy session forgot to mark: the title step 3c asks for, or the
// sentence saying where it was found. A ticket that only mentions the subject is not
// one, nor is any a person or an agent filed (createdByEmail), nor a run or a Kanban
// ticket's.
const DRIFT_TITLE = /^\s*docs drift:/i;
const DRIFT_FOUND = /\bdocs drift found by the deploy session\b|\bfound by the docs check of the deploy\b/i;
const readsAsDrift = (item) => !!item && !item.createdByEmail && item.type === "bug" && !item.kanbanKey && !item.scheduleSeriesId && !item.weeklyCheck
  && (DRIFT_TITLE.test(item.title || "") || DRIFT_FOUND.test(item.desc || ""));
const isDrift = (item) => isMarked(item) || readsAsDrift(item);

// Another rule decides when it starts: a time, auto-build off, or an agent ticket,
// which is its owner's to start.
function hasOwnRule(item) {
  return scheduleTime.notForAutomation(item) || item.autoBuild === false || !!ticketOwner(item);
}

// Nobody has sent it to build, and nothing is about to.
function neverSent(item) {
  return (item.status || "backlog") === "backlog" && !item.lastFire && !item.buildAttemptId && !item.buildSession && !item.patchReady && !item.rebuildRequestedAt
    && !item.usageLimit && !item.startHold && !item.startRetryAt && !item.deployCommit && !(item.queuedAfter && item.queuedAfter.requested);
}

// A docs drift ticket still to be started for the first time. Once it has been sent it is
// a ticket like any other: a rebuild that waits for a release follows the ordinary rule.
const awaitsFirstStart = (item) => isMarked(item) && neverSent(item);

// The marks to put on an unsent drift ticket that has none, or null. A person's
// comment on it (they may have parked it), a flag or a rule of its own leaves it alone:
// after a day it is under Needs attention instead (card-state.js, "not-sent").
function adoptFields(item, now = new Date()) {
  if (!item || item.pipelineFiled || item.releaseFix || !readsAsDrift(item) || !neverSent(item)) return null;
  if ((item.blocked && item.blocked.reason) || hasOwnRule(item)) return null;
  if ((item.notes || []).some((n) => n && String(n.author || "").includes("@"))) return null;
  return { pipelineFiled: { step: DOCS_DRIFT, projectId: (item.splitFrom && item.splitFrom.projectId) || item.projectId || null, itemIds: [], at: now }, buildAfterTrain: true };
}

// What a slice or a part cut from `item` carries, so that it starts the same way.
function carried(item) {
  if (!isMarked(item)) return adoptFields(item) || {};
  const held = !hasOwnRule(item) && !(item.blocked && item.blocked.reason);
  return { pipelineFiled: item.pipelineFiled, ...(held ? { buildAfterTrain: true } : {}) };
}
const startsByItself = (item) => carried(item).buildAfterTrain === true;

// The tickets whose change made the documents drift: the mark's list, else the ids the
// Outcome names (never the ticket's own slices, parts or dependencies).
function causeIds(item) {
  const listed = (item.pipelineFiled && item.pipelineFiled.itemIds) || [];
  if (Array.isArray(listed) && listed.length) return listed.map(String);
  const outcome = String(item.desc || "").split(/^#{1,6}[ \t]*(?:Test steps|Dependencies|Spec reference)\b/im)[0];
  const family = new Set([item.id, ...((item.sliceGroup && item.sliceGroup.itemIds) || []), ...(item.dependsOnItemIds || []), ...(item.requiredByItemIds || []), item.splitFrom && item.splitFrom.itemId]);
  return [...new Set((outcome.match(/\b[A-Za-z0-9]{20}\b/g) || []).filter((id) => /\d/.test(id) && !family.has(id)))];
}
// The loop guard: a release of nothing but docs corrections matches its documents, so it
// files nothing. Should one be filed all the same, it is not started: a person decides.
// `causes`: the tickets causeIds names, null for one that is gone.
function causedByDriftOnly(causes) {
  const known = (causes || []).filter(Boolean);
  return known.length > 0 && known.every(isDrift);
}

const STARTED_NOTE = "The release this ticket came from is no longer closing.\nNext: its build starts now, by itself.";
const LOOP_NOTE = "Not started by itself: it comes from a release of document corrections only.\nNext: click Ready for Dev if it is still needed.";

module.exports = { DOCS_DRIFT, isMarked, isDrift, readsAsDrift, hasOwnRule, neverSent, awaitsFirstStart, adoptFields, carried, startsByItself, causeIds, causedByDriftOnly, STARTED_NOTE, LOOP_NOTE };
