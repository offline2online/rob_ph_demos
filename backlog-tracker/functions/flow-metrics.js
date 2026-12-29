"use strict";
// GENERATED from public/js/flow-metrics.js by scripts/gen-flow-metrics-cjs.sh — edit that file, then run this script.
// Where a ticket's time goes (ticket ZLGjnoYj8TVAQkIzn6Qz, 27 Dec 2026).
//
// Rob: a ticket, even a complex one, is built in under 1 hour, and every delay
// has a known cause. So each ticket records when it enters each stage:
//
//   backlogItems.stages  [{stage, at, model?, cause?, estimated?}], oldest first, at most
//                        STAGES_KEPT. Written by one trigger only
//                        (functions/index.js → stampFlowStage), which sees every
//                        writer's change. A pipeline field: nobody can write it
//                        from a browser.
//
// A new ticket's first entry is its creation, exact like every one after it. A ticket
// from before this has no `stages`: they are read from the times it does hold
// (stagesFromHistory) and marked estimated. Nothing is made up for a stage that left
// no time.
//
//   flowStage(item)     the stage a ticket is in now (from cardState)
//   nextStages(item)    what the trigger writes, or null
//   flowOf(item)        one ticket: its spans, what each waited on, its totals
//   sliceFlow(members)  the slices of one ticket, measured as one
//   flowReport(items)   a project's or the board's: the flow page, get_flow_metrics,
//                       get_pipeline_health and scripts/flow-report.js
//
// The measures are the usual flow metrics:
//   build time          Ready for Dev → Ready for Testing, the last time it got
//                       there: its rework counts, the time a person had it for
//                       testing in between does not. The 1 hour target is on this.
//   lead time           filed → deployed
//   cycle time          Ready for Dev → deployed
//   queue time          waiting to be built: queued, held, waiting for a session
//   first-pass yield    share of the tickets built that were never sent back
//   rework rate         share of the build time that was rework
//
// Plain ESM, no DOM and no Firebase. functions/flow-metrics.js is its generated
// CommonJS copy (scripts/gen-flow-metrics-cjs.sh); test/flow-metrics.test.mjs fails
// if the two drift.
const { cardState, toMillis } = require("./card-state");
const { weeklyRework, causeLabel, causeKey } = require("./rework-log");
const { reviewedForCommit } = require("./model-suggest");
const { scheduleWaiting, sydneyIso } = require("./schedule-time");

const TARGET_MINUTES = 60;
// Right first time, in percent: every ticket, and the complex ones (AgNn0g84LnDjT35oudKF).
const FIRST_PASS_TARGETS = { all: 90, complex: 80 };
const STAGES_KEPT = 60;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TREND_WEEKS = 6;
const MIN = 60 * 1000;
// First seen this soon after it was filed, a ticket is new: a trigger can be late, or see
// the second change before the first.
const NEW_MS = 10 * MIN;

// `on`: person, automation, build (being built) or null (finished).
const STAGES = [
  { key: "backlog", label: "Backlog", on: "person", who: "Someone to send it to build" },
  { key: "scheduled", label: "Scheduled", on: "person", who: "The start time someone set" },
  { key: "answer", label: "Waiting for an answer", on: "person", who: "Someone to answer or clear the flag" },
  { key: "queued", label: "Queued", on: "automation", who: "Another ticket's build" },
  { key: "held", label: "Held", on: "automation", who: "Another ticket, a closing release, a usage limit or sessions that do not start" },
  { key: "starting", label: "Session start", on: "automation", who: "A build session to start" },
  { key: "building", label: "Building", on: "build", who: "The build itself" },
  { key: "landing", label: "Landing", on: "automation", who: "The automation to put it on the release" },
  { key: "checking", label: "Tests and review", on: "automation", who: "The release's tests and the review" },
  { key: "testing", label: "Ready for Testing", on: "person", who: "The tester" },
  { key: "sent-back", label: "Sent back", on: "automation", who: "The advisor and the revert" },
  { key: "approved", label: "Approved for Deployment", on: "person", who: "The rest of the release and Deploy to Main" },
  { key: "deployed", label: "Deployed", on: null, who: "" },
  { key: "closed", label: "Closed", on: null, who: "" },
];
const STAGE = Object.fromEntries(STAGES.map((s) => [s.key, s]));
const WAIT_LABELS = { person: "A person", automation: "Automation", build: "Being built" };
// Sent to build and not in Ready for Testing yet.
const COMMITTED = new Set(["queued", "held", "starting", "building", "landing"]);
const ARRIVED = new Set(["checking", "testing"]);
const QUEUE = new Set(["queued", "held", "starting"]);
// The columns a ticket is still on its way in. Whoever reads the board for flowReport takes
// these whatever their age: a ticket can be held for days without changing column.
const OPEN_STATUSES = ["backlog", "ready-for-testing", "ready-to-publish"];
const DONE = new Set(["deployed", "closed"]);
// A person has it, or nobody has sent it to build: not build time.
const NOT_BUILD = new Set(["testing", "approved", "backlog", "scheduled", "deployed", "closed"]);

// ── The stage a ticket is in ──────────────────────────────────────────────
// cardState is the one place that says what a card is doing; a state it has and
// this lacks fails test/flow-metrics.test.mjs.
const STATE_STAGE = {
  triage: "sent-back", "revert-blocked": "sent-back", reverting: "sent-back",
  "waiting-dependency": "held", "dependency-stuck": "held", "after-dependency": "held", "usage-limit": "held", "start-hold": "held",
  "held-patch": "held", "rebuild-after-train": "held", queued: "queued",
  "needs-decision": "answer", "model-unavailable": "answer", "tools-unavailable": "answer", asking: "answer", "waiting-input": "answer",
  "fire-failed": "answer", "build-errored": "answer",
  "auto-retry": "starting", "start-notice": "starting", "fire-retrying": "starting",
  "fact-check": "landing", landing: "landing", "release-fix": "landing",
  building: "building", backlog: "backlog", "not-sent": "backlog",
};
const heartbeatAt = (it) => {
  const bs = it.buildSession || {};
  const attempt = it.buildAttemptId || (it.lastFire && it.lastFire.buildAttemptId);
  return attempt && bs.attemptId === attempt ? toMillis(bs.heartbeatAt) : 0;
};
const reviewPending = (it) => !!(it.deployCommit && it.autoReview && it.autoReview.commit === it.deployCommit && !reviewedForCommit(it));
const testsRunning = (it) => !!(it.deployCommit && it.trainTest && it.trainTest.sha === it.deployCommit && it.trainTest.state === "running");

function flowStage(item, now = Date.now()) {
  const it = item || {};
  const status = it.status || "backlog";
  if (status === "archived") return it.mergedAt ? "deployed" : "closed";
  if (status === "published-live") return "deployed";
  if (status === "ready-to-publish") return "approved";
  if (status === "ready-for-testing") return testsRunning(it) || reviewPending(it) ? "checking" : "testing";
  if (scheduleWaiting(it)) return "scheduled";
  const state = cardState(it, null, now).state;
  // Queued by the ownership check at intake: nobody has sent it to build yet.
  if (state === "queued" && it.queuedAfter.crossProject && !it.queuedAfter.requested) return "backlog";
  if (state === "building") return heartbeatAt(it) ? "building" : "starting";
  if (state === "backlog" && (it.rebuildRequestedAt || it.startRetryAt)) return "starting";
  return STATE_STAGE[state] || "backlog";
}

// Why a ticket held because no build session starts is waiting (functions/routine-starts.js),
// or "" when it is held for another reason, or not held.
const startCause = (it, now = Date.now()) => (it.startHold && cardState(it, null, now).state === "start-hold" ? String(it.startHold.cause || "Build sessions do not start.") : "");

// The time the ticket itself gives for entering `stage`, or 0.
function enteredAt(it, stage) {
  const b = it.blocked || {}, fire = it.lastFire || {};
  switch (stage) {
    case "queued": return toMillis(it.queuedAfter && it.queuedAfter.at);
    case "held": return (startCause(it) && toMillis(it.startHold.since)) || toMillis(b.setAt) || toMillis(it.usageLimit && it.usageLimit.since);
    case "answer": return toMillis(b.setAt);
    case "starting": return toMillis(it.rebuildRequestedAt) || toMillis(fire.requestedAt) || toMillis(fire.at);
    case "building": return heartbeatAt(it);
    case "sent-back": return toMillis(it.lastFailureReason && it.lastFailureReason.at);
    case "approved": return toMillis(it.approvedAt);
    case "deployed": return toMillis(it.mergedAt);
    default: return 0;
  }
}
const modelNow = (it) => (it.preflight && it.preflight.model) || it.model || "standard";
const entry = (stage, ms, more = {}) => ({ stage, at: new Date(ms).toISOString(), ...more });
const storedStages = (it) => (Array.isArray(it && it.stages) ? it.stages : []).filter((s) => s && STAGE[s.stage] && toMillis(s.at));

// What to write when a ticket changed: its stages with the one it is in now added,
// or null when that is already the last. The first write on an older ticket stores
// what its history says too.
function nextStages(item, now = Date.now()) {
  if (!item) return null;
  const stored = storedStages(item);
  const list = stored.length ? stored : stagesFromHistory(item, now);
  const stage = flowStage(item, now);
  const last = list[list.length - 1];
  const cause = startCause(item, now), before = list.slice(0, -1);
  if (last && last.stage === stage && (last.cause || "") === cause) return stored.length ? null : cap(list);
  if (cause && last && last.stage === "held" && last.cause) return cap([...before, { ...last, cause }]); // the cause is known better now
  // The wait for a session that never started was not a session starting: that last
  // entry becomes Held, from when it began. The only entry ever rewritten.
  if (cause && last && last.stage === "starting") {
    const prev = before[before.length - 1];
    return cap(prev && prev.stage === "held" && prev.cause ? [...before.slice(0, -1), { ...prev, cause }] : [...before, { ...last, stage: "held", cause }]);
  }
  const said = enteredAt(item, stage), from = last ? toMillis(last.at) : 0;
  const at = said > from && said <= now ? said : Math.max(now, from);
  return cap([...list, entry(stage, at, stage === "starting" ? { model: modelNow(item) } : cause ? { cause } : {})]);
}
// Too many: the shortest stay in the middle goes first, so the totals barely move.
function cap(list) {
  const out = list.slice();
  while (out.length > STAGES_KEPT) {
    let drop = 1, least = Infinity;
    for (let i = 1; i < out.length - 1; i++) {
      const stay = toMillis(out[i + 1].at) - toMillis(out[i].at);
      if (stay < least && !out[i].model) { least = stay; drop = i; }
    }
    out.splice(drop, 1);
    if (out[drop] && out[drop].stage === out[drop - 1].stage) out.splice(drop, 1);
  }
  return out;
}

// ── A ticket from before stages were recorded ─────────────────────────────
// What the pipeline's own comments say happened, by their first words.
const NOTE_STAGES = [
  [/^Committed to the project's integration branch|^No change was needed: this work is already on main|^No commit made: [\s\S]*Ready for Test/, "testing"],
  [/^\[pre-flight\] Model for this build/, "starting"],
  [/^The build did not start|^The build stopped answering|^The last build stopped|^The build session never|^Build session went quiet|^Queue: |^It is this ticket's turn|^No longer blocked|^Released: |^Not built/, "starting"],
  [/^Built, and held for the next release/, "held"],
  [/^Sent back automatically|^Failed testing \[|^Ejected from train/, "sent-back"],
  [/^Merged to main with this release|^Shipped in the deployment train/, "deployed"],
];
// The session's own comments mean it is running.
const SESSION_NOTE = /^\[(?:pre-flight|advisor|build)\b/;
// The stages each one can follow; without a rule, any but itself.
const FOLLOWS = {
  starting: (s) => !ARRIVED.has(s) && s !== "approved",
  building: (s) => ["backlog", "starting", "sent-back", "queued", "held", "scheduled"].includes(s),
  landing: (s) => s === "building" || s === "starting",
  held: (s) => !ARRIVED.has(s) && s !== "approved",
  "sent-back": (s) => ARRIVED.has(s) || s === "approved",
  testing: (s) => s !== "approved" && s !== "checking",
  approved: (s) => s !== "backlog",
};
function stagesFromHistory(item, now = Date.now()) {
  const it = item || {};
  const events = [];
  const add = (stage, at) => { const t = toMillis(at); if (t && t <= now) events.push({ stage, t }); };
  for (const n of Array.isArray(it.notes) ? it.notes : []) {
    const text = String((n && n.text) || "");
    if (n && n.author === "claude") { if (SESSION_NOTE.test(text)) add("building", n.at); continue; }
    const hit = NOTE_STAGES.find(([re]) => re.test(text));
    if (hit) add(hit[1], n.at);
  }
  for (const s of Array.isArray(it.sendBacks) ? it.sendBacks : []) {
    if (!s || s.action === "carried-on" || /^(main is broken|flaky)$/.test(s.category)) continue;
    add(s.by === "automation" ? "starting" : "sent-back", s.at);
  }
  add("starting", it.lastFire && it.lastFire.status !== "failed" && (it.lastFire.requestedAt || it.lastFire.at));
  if (it.buildSession && it.buildSession.status === "done") add("landing", it.buildSession.finishedAt);
  add("approved", it.approvedAt);
  add("deployed", it.mergedAt);
  if (it.status === "archived" && !it.mergedAt) add("closed", it.archivedAt);
  events.sort((a, b) => a.t - b.t);
  const created = toMillis(it.createdAt) || (events[0] && events[0].t);
  if (!created) return [];
  // New, or only ever in Backlog: when it was filed is known, so nothing is estimated.
  const stage = flowStage(it, now);
  if (now - created < NEW_MS || (!events.length && stage === "backlog")) return [entry("backlog", created)];
  const out = [entry("backlog", created, { estimated: true })];
  for (const e of events) {
    const last = out[out.length - 1];
    if (e.t < created || last.stage === e.stage || DONE.has(last.stage)) continue;
    if (FOLLOWS[e.stage] && !FOLLOWS[e.stage](last.stage)) continue;
    out.push(entry(e.stage, e.t, { estimated: true }));
  }
  // Where it is now, when no comment said so (moved by hand, nothing to deploy).
  const last = out[out.length - 1];
  const status = it.status || "backlog";
  const at = enteredAt(it, stage) || (status === "backlog" ? 0 : toMillis(it.archivedAt) || toMillis(it.statusEnteredAt) || toMillis(it.updatedAt));
  if (stage !== last.stage && at && at <= now) out.push(entry(stage, Math.max(at, toMillis(last.at)), { estimated: true }));
  return out;
}

// ── One ticket ────────────────────────────────────────────────────────────
const isComplex = (item, stages) => {
  if (item && item.slices) return true; // only a complex ticket is cut into slices
  const first = (stages || []).find((s) => s.model);
  const model = first ? first.model : item && item.modelEscalatedAt ? "standard" : modelNow(item || {});
  return model === "advanced" || model === "fable";
};
const sum = (spans, pick) => spans.reduce((n, s) => n + (pick(s) ? s.ms : 0), 0);

// { spans, readyForDev, built, deployed, …Ms, estimated }. Times are ms; null when
// the ticket has not got that far or left no time for it. A span:
// { stage, label, on, who, from, to (null: still in it), ms, rework, estimated }.
function flowOf(item, now = Date.now()) {
  const stored = storedStages(item);
  const list = stored.length ? stored : stagesFromHistory(item, now);
  const landed = list.findIndex((s) => ARRIVED.has(s.stage));
  const spans = list.map((s, i) => {
    const def = STAGE[s.stage], from = toMillis(s.at);
    const to = i + 1 < list.length ? toMillis(list[i + 1].at) : null;
    const ms = DONE.has(s.stage) ? 0 : Math.max(0, (to == null ? now : to) - from);
    return { stage: s.stage, label: def.label, on: def.on, who: s.cause || def.who, cause: s.cause || null, from, to: DONE.has(s.stage) ? null : to, ms, rework: landed >= 0 && i > landed && !NOT_BUILD.has(s.stage) && s.stage !== "checking", estimated: !!s.estimated };
  });
  const start = spans.findIndex((s) => COMMITTED.has(s.stage));
  // The last arrival in Ready for Testing. Out again and not back: not built.
  let built = -1;
  spans.forEach((s, i) => { if (ARRIVED.has(s.stage) && (i === 0 || !["checking", "testing", "approved"].includes(spans[i - 1].stage))) built = i; });
  const out = spans.some((s, i) => i > built && s.stage === "sent-back");
  const done = built >= 0 && start >= 0 && start < built && !out;
  // Tests and review before a send-back are part of what it took; those after the last arrival are not.
  const making = done ? spans.slice(start, built).filter((s) => !NOT_BUILD.has(s.stage)) : [];
  const deployed = spans.find((s) => s.stage === "deployed");
  const readyForDev = start >= 0 ? spans[start].from : null;
  const created = toMillis(item && item.createdAt) || null;
  return {
    spans, complex: isComplex(item, list), estimated: spans.some((s) => s.estimated),
    created, readyForDev, built: done ? spans[built].from : null, deployed: deployed ? deployed.from : null,
    buildMs: done ? sum(making, () => true) : null,
    soFarMs: start >= 0 && !done ? sum(spans.slice(start), (s) => !NOT_BUILD.has(s.stage)) : null,
    reworkMs: done ? sum(making, (s) => s.rework || s.stage === "checking") : null,
    queueMs: done ? sum(making, (s) => QUEUE.has(s.stage) && !s.rework) : null,
    leadMs: deployed && created ? Math.max(0, deployed.from - created) : null,
    cycleMs: deployed && readyForDev ? Math.max(0, deployed.from - readyForDev) : null,
    waitPersonMs: sum(spans, (s) => s.on === "person"), waitAutomationMs: sum(spans, (s) => s.on === "automation"), workMs: sum(spans, (s) => s.on === "build"),
    longest: done ? longestPart(item, making) : null,
  };
}

// ── The slices of one ticket ──────────────────────────────────────────────
// A complex ticket is cut into slices that build at the same time (functions/ownership.js
// → planSlices; backlogItems.sliceGroup). They are measured as the one ticket they were:
// from the first one's Ready for Dev to the last one's Ready for Testing. At any moment the
// group is in the stage of the slice furthest from done, one being worked on first.
const FURTHEST_FIRST = ["building", "landing", "starting", "queued", "held", "answer", "sent-back", "scheduled", "backlog", "checking", "testing", "approved", "deployed", "closed"];
// → one item with the merged stages, for flowOf. A slice that was closed without
// shipping no longer counts, unless they all were.
function mergeSlices(members, now = Date.now()) {
  const each = members.map((item) => ({ item, list: storedStages(item).length ? storedStages(item) : stagesFromHistory(item, now) })).filter((m) => m.list.length);
  const open = each.filter((m) => m.list[m.list.length - 1].stage !== "closed");
  const live = open.length ? open : each;
  const stages = [];
  for (const t of [...new Set(live.flatMap((m) => m.list.map((s) => toMillis(s.at))))].sort((a, b) => a - b)) {
    const at_ = live.map((m) => m.list.filter((s) => toMillis(s.at) <= t).pop()).filter(Boolean);
    const lead = at_.sort((a, b) => FURTHEST_FIRST.indexOf(a.stage) - FURTHEST_FIRST.indexOf(b.stage))[0];
    const last = stages[stages.length - 1];
    if (!last || last.stage !== lead.stage || (last.cause || "") !== (lead.cause || "")) stages.push({ ...lead, at: new Date(t).toISOString() });
  }
  const first = members.find((i) => i.id === i.sliceGroup.id) || members[0];
  const all = (field) => members.flatMap((i) => (Array.isArray(i[field]) ? i[field] : []));
  const counted = members.some((i) => i.sendBacks != null || i.countedSendBacks != null);
  return {
    id: first.id, projectId: first.projectId, title: first.sliceGroup.title || first.title || "", slices: members.length, stages, notes: all("notes"),
    createdAt: new Date(Math.min(...members.map((i) => toMillis(i.createdAt) || now))).toISOString(),
    ...(counted ? { sendBacks: all("sendBacks"), countedSendBacks: members.reduce((n, i) => n + (Number(i.countedSendBacks) || 0), 0) } : {}),
  };
}
const sliceFlow = (members, now = Date.now()) => flowOf(mergeSlices(members, now), now);
// Every ticket once: the slices of one ticket become the ticket they were.
function wholeTickets(items, now) {
  const groups = new Map();
  for (const i of items) if (i.sliceGroup && i.sliceGroup.id) groups.set(i.sliceGroup.id, [...(groups.get(i.sliceGroup.id) || []), i]);
  return [...items.filter((i) => !(i.sliceGroup && i.sliceGroup.id)), ...[...groups.values()].map((members) => mergeSlices(members, now))];
}

const PART_LABELS = { building: "Long build", starting: "Waiting for a session to start", queued: "Queued behind another ticket", held: "Held", "not-started": "Held: build sessions did not start", landing: "Landing on the release", checking: "Tests and review" };
// What took the most of a build: a stage, or the rework as a whole with its cause.
function longestPart(item, making) {
  const parts = new Map();
  for (const s of making) {
    const key = s.rework || s.stage === "checking" ? "rework" : s.cause ? "not-started" : s.stage;
    parts.set(key, (parts.get(key) || 0) + s.ms);
  }
  const [key, ms] = [...parts].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  if (!key) return null;
  if (key !== "rework") return { key, label: PART_LABELS[key] || STAGE[key].label, ms };
  const byCause = new Map();
  for (const s of Array.isArray(item.sendBacks) ? item.sendBacks : []) if (s && s.action !== "carried-on") { const c = causeKey(s.cause); byCause.set(c, (byCause.get(c) || 0) + (Number(s.minutes) || 1)); }
  const [cause] = [...byCause].sort((a, b) => b[1] - a[1])[0] || [null];
  return { key, cause, label: `Rework: ${causeLabel(cause).toLowerCase()}`, ms };
}

// ── A project, or the board ───────────────────────────────────────────────
function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  if (p === 50 && v.length % 2 === 0) return (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  return v[Math.max(0, Math.ceil((p / 100) * v.length) - 1)];
}
const mins = (ms) => (ms == null ? null : Math.round(ms / MIN));
const pct = (n, of) => (of ? Math.round((n / of) * 100) : null);
const spread = (rows, key) => { const v = rows.map((r) => r.flow[key]); return { median: mins(percentile(v, 50)), p90: mins(percentile(v, 90)) }; };
const sentBack = (item) => (item.sendBacks != null || item.countedSendBacks != null
  ? (Number(item.countedSendBacks) || 0) > 0 || (item.sendBacks || []).some((s) => s && s.counted !== false)
  : (item.notes || []).some((n) => /^Sent back automatically|^Failed testing \[(?!Blocking)/.test(String((n && n.text) || ""))));

// One group's measures. `built`: rows whose build ended in the window; `shipped`: deployed in it.
function measures(built, shipped) {
  const within = built.filter((r) => r.flow.buildMs <= TARGET_MINUTES * MIN).length;
  const total = built.reduce((n, r) => n + r.flow.buildMs, 0);
  return {
    built: built.length, withinTarget: within, missed: built.length - within, withinTargetPercent: pct(within, built.length),
    buildMinutes: spread(built, "buildMs"), queueMinutes: spread(built, "queueMs"),
    deployed: shipped.length, leadMinutes: spread(shipped, "leadMs"), cycleMinutes: spread(shipped, "cycleMs"),
    firstPassYieldPercent: pct(built.filter((r) => !r.sentBack).length, built.length),
    reworkRatePercent: total ? pct(built.reduce((n, r) => n + r.flow.reworkMs, 0), total) : null,
  };
}

// The tickets built, and those deployed, in the 7 days up to `to`, and their measures.
function weekOf(rows, to) {
  const inWeek = (t) => t != null && t > to - WEEK_MS && t <= to;
  const built = rows.filter((r) => inWeek(r.flow.built)), shipped = rows.filter((r) => inWeek(r.flow.deployed));
  const only = (complex) => measures(built.filter((r) => r.flow.complex === complex), shipped.filter((r) => r.flow.complex === complex));
  return { built, all: measures(built, shipped), only };
}

// Time spent in each stage from `since` to `now`, by every ticket sent to build. What is
// left in Backlog, or has a start time someone set, is not in the flow yet.
function stageHours(rows, since, now) {
  const within = (span) => Math.max(0, Math.min(span.to == null ? now : span.to, now) - Math.max(span.from, since));
  const inFlow = STAGES.filter((s) => s.on && !["backlog", "scheduled"].includes(s.key));
  return inFlow.map((s) => {
    const each = rows.map((r) => r.flow.spans.filter((x) => x.stage === s.key).reduce((n, x) => n + within(x), 0)).filter((ms) => ms > 0);
    const total = each.reduce((n, x) => n + x, 0);
    const noStart = rows.flatMap((r) => r.flow.spans).filter((x) => x.stage === s.key && x.cause && within(x) > 0).sort((a, b) => b.from - a.from);
    return {
      stage: s.key, label: s.label, waitsOn: s.on, who: s.who, tickets: each.length,
      hours: Math.round((total / MIN / 60) * 10) / 10, medianMinutes: mins(percentile(each, 50)),
      ...(noStart.length ? { notStarted: { hours: Math.round((noStart.reduce((n, x) => n + within(x), 0) / MIN / 60) * 10) / 10, cause: noStart[0].cause } } : {}),
    };
  }).filter((s) => s.tickets);
}

// The tickets built over the target, longest first, each with what took the most of it.
function missedTarget(built) {
  const over = built.filter((r) => r.flow.buildMs > TARGET_MINUTES * MIN).sort((a, b) => b.flow.buildMs - a.flow.buildMs);
  return over.map(({ item, flow }) => {
    const why = flow.longest || { key: null, label: "Not known", ms: null };
    return {
      id: item.id, title: item.title || "", projectId: item.projectId || "", complex: flow.complex, ...(item.slices ? { slices: item.slices } : {}),
      minutes: mins(flow.buildMs), builtAt: flow.built,
      why: why.label, whyKey: why.key, whyMinutes: mins(why.ms), estimated: flow.estimated,
    };
  });
}
function missedBecause(missed) {
  const causes = new Map();
  for (const m of missed) {
    const c = causes.get(m.why) || { why: m.why, tickets: 0, minutes: 0 };
    c.tickets += 1;
    c.minutes += m.whyMinutes || 0;
    causes.set(m.why, c);
  }
  return [...causes.values()].sort((a, b) => b.minutes - a.minutes);
}

// The last `weeks` side by side, oldest first.
function trendOf(rows, logs, now, weeks) {
  const trend = [];
  for (let i = Math.max(1, weeks) - 1; i >= 0; i--) {
    const to = now - i * WEEK_MS, { all } = weekOf(rows, to), back = weeklyRework(logs, to).total;
    trend.push({
      from: to - WEEK_MS, to, built: all.built, median: all.buildMinutes.median, p90: all.buildMinutes.p90,
      withinTargetPercent: all.withinTargetPercent, firstPassYieldPercent: all.firstPassYieldPercent,
      reworkHours: back.sendBacks && !back.minutes ? null : back.hours, // null: sent back, but no time was recorded then
    });
  }
  return trend;
}

// The report. Windows are whole weeks back from `now`, so "this week" is the last 7
// days, the same window as the rework by cause. `items`: every ticket that changed
// stage in the last `weeks`, archived ones included, and every one in OPEN_STATUSES.
function flowReport(items, { now = Date.now(), weeks = TREND_WEEKS } = {}) {
  const tickets = (items || []).filter(Boolean);
  const rows = wholeTickets(tickets, now).map((item) => ({ item, flow: flowOf(item, now), sentBack: sentBack(item) }));
  const logs = tickets.map((item) => (Array.isArray(item.sendBacks) ? item.sendBacks : []));
  const since = now - WEEK_MS;
  const week = weekOf(rows, now);
  const stages = stageHours(rows, since, now);
  const byHours = stages.slice().sort((a, b) => b.hours - a.hours || b.medianMinutes - a.medianMinutes);
  const missed = missedTarget(week.built);
  return {
    targetMinutes: TARGET_MINUTES, firstPassTargets: FIRST_PASS_TARGETS, from: since, to: now,
    all: week.all, standard: week.only(false), complex: week.only(true),
    stages, slowest: byHours[0] || null, slowestBuild: byHours.find((s) => !["testing", "approved"].includes(s.stage)) || null,
    missed, missedBecause: missedBecause(missed),
    rework: weeklyRework(logs, now), trend: trendOf(rows, logs, now, weeks),
  };
}
// The few figures get_pipeline_health carries.
function flowSummary(report) {
  const { all, slowest } = report;
  return { targetMinutes: report.targetMinutes, medianMinutes: all.buildMinutes.median, p90Minutes: all.buildMinutes.p90, missedTarget: all.missed, slowestStage: slowest ? slowest.label : null };
}
// For an agent: every time in Sydney time, with its offset.
function reportOut(report) {
  const at = (ms) => (ms == null ? null : sydneyIso(ms));
  return {
    ...report, timeZone: "Australia/Sydney", from: at(report.from), to: at(report.to),
    missed: report.missed.map((m) => ({ ...m, builtAt: at(m.builtAt) })),
    rework: { ...report.rework, since: at(Date.parse(report.rework.since)) },
    trend: report.trend.map((w) => ({ ...w, from: at(w.from), to: at(w.to) })),
  };
}
function flowOut(item, now = Date.now()) {
  const f = flowOf(item, now);
  const at = (ms) => (ms == null ? null : sydneyIso(ms));
  return {
    timeZone: "Australia/Sydney", estimated: f.estimated, complex: f.complex, targetMinutes: TARGET_MINUTES,
    buildMinutes: mins(f.buildMs), queueMinutes: mins(f.queueMs), reworkMinutes: mins(f.reworkMs), leadMinutes: mins(f.leadMs), cycleMinutes: mins(f.cycleMs),
    waitedOnPersonMinutes: mins(f.waitPersonMs), waitedOnAutomationMinutes: mins(f.waitAutomationMs), buildingMinutes: mins(f.workMs),
    stages: f.spans.map((s) => ({ stage: s.label, entered: at(s.from), left: at(s.to), minutes: mins(s.ms), waitedOn: s.on === "build" ? "building" : s.on, who: s.who || null, rework: s.rework })),
  };
}

module.exports = { TARGET_MINUTES, FIRST_PASS_TARGETS, STAGES_KEPT, WEEK_MS, TREND_WEEKS, STAGES, STATE_STAGE, WAIT_LABELS, OPEN_STATUSES, flowStage, nextStages, stagesFromHistory, isComplex, flowOf, mergeSlices, sliceFlow, percentile, flowReport, flowSummary, reportOut, flowOut };
