"use strict";
// Sessions that cannot start (ticket GLSHHTwOUCcuz7VshLUF, 24 Dec 2026).
//
// On 24 Dec every build fire was ACCEPTED and a session id came back, but no
// session ever sent a heartbeat: over 13 hours, two tickets, about 20 notes
// each and nothing under Needs attention. So a failed start is one of:
//   - a fire the endpoint did not turn into a session (an error, or no id);
//   - an accepted fire with no first heartbeat within 6 minutes.
// A session id alone never counts as a start; a heartbeat (or a report) does.
// A wait is not a failed start: a usage-limit stop, a scheduled time, a closing
// release and a flagged card fire nothing, so there is nothing to count.
//
// State: systemStatus/routineStarts { routines: { <id>: record } }, one record
// per Routine and kind of session (build or deploy), written only by
// scripts/run-backlog-automation.js (sweepRoutineStarts) and shown as ONE Needs
// attention entry per record (card-state.js, startAttention). The console's
// shared Routine and its Advanced (Opus) Routine are one record with two models:
// the pre-flight moves a ticket between them, so its failures belong together.
//
// Pure: no Firebase, no network. test/routine-starts.test.js.

const { MODEL_NAMES } = require("./build-preflight");
const { FIRST_HEARTBEAT_MS, heartbeatMs, reportTimeMs, silentBuildSession, millis: ms } = require("./notify-routine");
const { accountKeyOf, capLifted } = require("./usage-limits");
const { sydneyTime } = require("./card-state");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const IN_A_ROW = 3;             // failed starts in a row on one ticket
const PAIR_WINDOW_MS = HOUR;    // or on two tickets of one Routine within this
const FORGET_MS = 24 * HOUR;    // no failed try for this long: nothing is being tried
const LOOK_BACK_MS = 3 * HOUR;  // fires read by each sweep (the longest wait between tries is an hour)
const MAX_FAILS = 40;
const CONSOLE = "console";

// ── What the fire call answered, safe to keep ──────────────────────────────
// A Routine token or fire URL never reaches a note, a log or a card, even when
// the endpoint (or a network error) repeats it back.
function safeFireText(text, { fireUrl = "", token = "" } = {}) {
  let out = String(text == null ? "" : text);
  for (const secret of [token, fireUrl]) if (secret && String(secret).length > 3) out = out.split(String(secret)).join("[removed]");
  return out
    .replace(/\bBearer\s+[^\s"',;]+/gi, "Bearer [removed]")
    .replace(/\bsk-ant-[\w-]+/gi, "[removed]")
    .replace(/https?:\/\/[^\s"'<>]*\/(?:routines|triggers|fire)\b[^\s"'<>]*/gi, "[removed]")
    .replace(/\btrig_[\w-]+/gi, "[removed]");
}

// ── One start, as an event ─────────────────────────────────────────────────
const groupOf = (account) => (!account || account === "shared" || account === "advanced" ? CONSOLE : String(account));
const recordId = (kind, group) => `${kind}_${group.replace(/[^A-Za-z0-9]/g, "_")}`;

// A Backlog card's latest fire → { outcome: "started" | "failed", … } or null
// (still inside its 6 minutes, waiting on something else, or never fired).
function buildStartEvent(item, now = Date.now()) {
  const f = item && item.lastFire;
  const at = ms(f && f.at);
  if (!at) return null;
  const event = {
    kind: "build", itemId: item.id, projectId: item.projectId || null, at,
    model: f.model || (item.preflight && item.preflight.model) || "standard",
    account: f.account || accountKeyOf({ via: f.firedVia, email: item.ownerEmail || f.requestedByEmail, projectId: item.projectId }),
  };
  if (f.sessionId) {
    if (heartbeatMs(item, now) > 0 || reportTimeMs(item.buildSession) >= at) return { ...event, outcome: "started" };
    const silent = silentBuildSession(item, now);
    return silent && silent.kind === "no-first-heartbeat" ? { ...event, outcome: "failed", status: null, message: "" } : null;
  }
  // Not attempted (an earlier fire of the same click was refused), or refused
  // because the ticket is another member's: neither says anything about a Routine.
  if (!["retrying", "failed"].includes(f.status) || f.deferred) return null;
  if ((item.status || "backlog") !== "backlog" || item.patchReady || item.usageLimit || (item.blocked && item.blocked.reason)) return null;
  return { ...event, outcome: "failed", status: Number(f.httpStatus) || null, message: String(f.detail || f.error || "") };
}

// A project's latest Deploy fire. Every Deploy session sends a heartbeat as its
// first action, so the same 6 minutes decide it. (Handing a silent release over
// still waits 25 minutes: train-lock.js, trainHandover.)
function deployStartEvent(project, now = Date.now()) {
  const r = project && project.deployRoutine;
  if (!r || r.firedVia === "refused") return null;
  const finished = ms(r.finishedAt);
  const at = ms(r.firedAt) || (r.status === "done" ? finished : 0);
  if (!at) return null;
  const event = {
    kind: "deploy", itemId: project.id, projectId: project.id, at, model: "deploy",
    account: r.account || accountKeyOf({ via: r.firedVia, email: project.deployNotifyRequestedByEmail, projectId: project.id }),
  };
  // The "error" the pipeline writes itself when a session went silent is not a report.
  const silence = project.deploySilence;
  const ours = !!silence && !!silence.message && silence.message === r.errorMessage;
  const reported = finished >= at && (r.status === "done" || (r.status === "error" && !!r.sessionId && !ours));
  if (ms(r.heartbeatAt) >= at || reported) return { ...event, outcome: "started" };
  if (r.status === "error" && !r.sessionId) return { ...event, outcome: "failed", status: Number(r.httpStatus) || null, message: String(r.errorMessage || "") };
  if (now - at < FIRST_HEARTBEAT_MS) return null;
  return { ...event, outcome: "failed", status: null, message: "" };
}

// ── The records ────────────────────────────────────────────────────────────
// Stored times may be Dates, ISO strings or Timestamps; in memory they are ms.
function load(stored) {
  const out = {};
  for (const [id, r] of Object.entries((stored && stored.routines) || {})) {
    if (!r) continue;
    out[id] = {
      ...r, openedAt: ms(r.openedAt), since: ms(r.since), lastTryAt: ms(r.lastTryAt),
      fails: (Array.isArray(r.fails) ? r.fails : []).map((f) => ({ ...f, firstAt: ms(f.firstAt), lastAt: ms(f.lastAt) })),
      starts: Object.fromEntries(Object.entries(r.starts || {}).map(([m, t]) => [m, ms(t)])),
    };
  }
  return out;
}
function store(records) {
  const d = (t) => (t ? new Date(t) : null);
  return Object.fromEntries(Object.entries(records).map(([id, r]) => [id, {
    ...r, openedAt: d(r.openedAt), since: d(r.since), lastTryAt: d(r.lastTryAt),
    fails: r.fails.map((f) => ({ ...f, firstAt: d(f.firstAt), lastAt: d(f.lastAt) })),
    starts: Object.fromEntries(Object.entries(r.starts).map(([m, t]) => [m, d(t)])),
  }]));
}

// Is this Routine failing to start sessions? Three in a row on one ticket, or
// two tickets within an hour. The endpoint's own limit on how often a Routine is
// started (a plain 429) hits a whole click at once and clears in minutes, so it
// only counts towards the three in a row.
function failing(fails) {
  const perItem = {};
  for (const f of fails) perItem[f.itemId] = (perItem[f.itemId] || 0) + f.n;
  if (Object.values(perItem).some((n) => n >= IN_A_ROW)) return true;
  const real = fails.filter((f) => f.status !== 429);
  return real.some((a) => real.some((b) => a.itemId !== b.itemId && Math.abs(a.lastAt - b.lastAt) <= PAIR_WINDOW_MS));
}

// Adds a sweep's events. Each fire counts once however often it is seen, and a
// failure older than a start on the same model is not "in a row" any more.
// A start clears its own model's failures. The entry closes unless another
// model's failures alone still make one: that model is then named.
function applyEvents(records, events, now = Date.now()) {
  const out = Object.fromEntries(Object.entries(records).map(([id, r]) => [id, { ...r, fails: r.fails.map((f) => ({ ...f })), starts: { ...r.starts } }]));
  for (const e of events.filter(Boolean).sort((a, b) => a.at - b.at)) {
    const group = groupOf(e.account);
    const id = recordId(e.kind, group);
    const r = (out[id] = out[id] || { kind: e.kind, account: group, openedAt: 0, fails: [], starts: {} });
    const started = r.starts[e.model] || 0;
    if (e.outcome === "started") {
      r.starts[e.model] = Math.max(started, e.at);
      const left = r.fails.filter((f) => !(f.model === e.model && f.lastAt <= e.at));
      if (left.length !== r.fails.length) { r.fails = left; if (!failing(left)) r.openedAt = 0; }
      continue;
    }
    if (e.at <= started) continue;
    const f = r.fails.find((x) => x.itemId === e.itemId && x.model === e.model);
    if (f && e.at <= f.lastAt) continue;
    const answer = { status: e.status || null, message: clip(safeFireText(e.message).replace(/^.*?responded with status \d+(?: \(request \d+ bytes\))?:?\s*/, "")) };
    if (f) Object.assign(f, { n: f.n + 1, lastAt: e.at }, answer);
    else r.fails.push({ itemId: e.itemId, projectId: e.projectId || null, model: e.model, n: 1, firstAt: e.at, lastAt: e.at, ...answer });
    r.fails = r.fails.slice(-MAX_FAILS);
    if (!r.openedAt && failing(r.fails)) r.openedAt = now;
  }
  return forget(out, () => false, now);
}
const clip = (s, n = 200) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

// Drops the failures of tickets nobody is trying any more (`gone(itemId)`), and
// anything older than a day, so an entry can never outlive its reason.
function forget(records, gone, now = Date.now()) {
  const out = {};
  for (const [id, r] of Object.entries(records)) {
    const fails = r.fails.filter((f) => now - f.lastAt < FORGET_MS && !(r.kind === "build" && gone(f.itemId)));
    const starts = Object.fromEntries(Object.entries(r.starts).filter(([, t]) => now - t < FORGET_MS));
    if (!fails.length && !Object.keys(starts).length) continue;
    out[id] = { ...r, fails, starts, openedAt: fails.length ? r.openedAt : 0 };
  }
  return out;
}

// ── What the entry says ────────────────────────────────────────────────────
const nameOf = (model) => MODEL_NAMES[model] || model;
const list = (names) => names.join(" and ");

// The likely cause and the one thing that clears it. `caps` are the usage limits
// in force (systemStatus/usageLimits): one on the same Claude account explains a
// silent session even when it is another model's, because the board does not
// know which model a Routine is set to (24 Dec 2026: Routines set to Fable, whose
// limit was used up for four days).
function causeOf(r, { caps = {}, now = Date.now() } = {}) {
  const failingModels = [...new Set(r.fails.map((f) => f.model))].filter((m) => MODEL_NAMES[m]);
  const firstFail = Math.min(...r.fails.map((f) => f.firstAt));
  const working = Object.entries(r.starts).filter(([m, t]) => MODEL_NAMES[m] && !failingModels.includes(m) && t >= firstFail).map(([m]) => m);
  const model = working.length && failingModels.length ? `${list(failingModels.map(nameOf))} ${failingModels.length > 1 ? "do" : "does"} not start; ${list(working.map(nameOf))} ${working.length > 1 ? "do" : "does"}. ` : "";
  const last = r.fails.reduce((a, b) => (b.lastAt >= a.lastAt ? b : a));
  const limits = Object.values(caps || {}).filter((c) => c && groupOf(c.account) === r.account && !capLifted(c, now))
    .sort((a, b) => (failingModels.includes(b.model) - failingModels.includes(a.model)) || (ms(a.resetsAt) - ms(b.resetsAt)));
  const code = last.status;
  if (code === 401 || code === 403) return { cause: `${model}Cause: Claude refused the Routine's token (${code}).`, action: "Next: give this Routine a new token." };
  if (code === 404) return { cause: `${model}Cause: Claude did not find this Routine (404).`, action: "Next: check that the Routine still exists, then save its fire address and token again." };
  if (limits.length) {
    const c = limits[0];
    const lifts = ms(c.resetsAt) ? ` until ${sydneyTime(ms(c.resetsAt))} Sydney time` : "";
    const sure = c.model === "all" || failingModels.includes(c.model);
    const which = c.model === "all" ? "this Claude account" : nameOf(c.model);
    return { cause: `${model}${sure ? "Likely" : "Possible"} cause: Usage limit reached for ${which}${lifts}.`, action: c.model === "all" ? "Next: wait for the limit to lift, or use a Routine on another Claude account." : `Next: if the Routine is set to ${which}, set it to another model.` };
  }
  if (code === 429) return { cause: `${model}Cause: Claude's own limit on how often a Routine can be started (429).`, action: "Next: wait. It is tried again by itself." };
  if (code) return { cause: `${model}Cause: Claude answered ${code} when the session was asked for${last.message ? ` ("${clip(last.message, 120)}")` : ""}.`, action: CHECKS };
  if (last.message) return { cause: `${model}Cause: the session could not be asked for ("${clip(last.message, 120)}").`, action: CHECKS };
  if (model) return { cause: model.trim(), action: `Next: check the model set on the Routine that builds ${list(failingModels.map(nameOf))}, and that model's usage limit.` };
  return { cause: "The board cannot read why.", action: CHECKS };
}
const CHECKS = "Next: check the Routine's model and its usage limit, the Routine's token, and its environment.";

function labelOf(r, projectNames = {}) {
  if (r.account === CONSOLE) return "The console's Routine";
  const [, type, who] = /^(member|project):(.+)$/.exec(r.account) || [];
  if (type === "member") return `The personal Routine of ${who}`;
  if (type === "project") return `${projectNames[who] || "A project"}'s own Routine`;
  return "A Routine";
}
// The fields startAttention shows, worked out here so the board and the MCP
// server say the same words.
function describe(records, { caps = {}, projectNames = {}, now = Date.now() } = {}) {
  return Object.fromEntries(Object.entries(records).map(([id, r]) => {
    const base = {
      ...r, tries: r.fails.reduce((n, f) => n + f.n, 0), since: r.fails.length ? Math.min(...r.fails.map((f) => f.firstAt)) : 0,
      lastTryAt: r.fails.length ? Math.max(...r.fails.map((f) => f.lastAt)) : 0, label: labelOf(r, projectNames), cause: "", action: "",
    };
    return [id, r.openedAt ? { ...base, ...causeOf(r, { caps, now }) } : base];
  }));
}
// Firestore gives map keys back in its own order, so records are compared sorted.
function sameRecords(a, b) {
  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v ?? null);
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
const isOpen = (r) => !!(r && r.openedAt);

module.exports = {
  IN_A_ROW, PAIR_WINDOW_MS, FORGET_MS, LOOK_BACK_MS, safeFireText, buildStartEvent, deployStartEvent,
  groupOf, recordId, load, store, failing, applyEvents, forget, describe, sameRecords, isOpen,
};
