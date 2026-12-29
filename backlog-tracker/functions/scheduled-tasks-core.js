"use strict";
// Recurring scheduled tasks made over MCP (ticket 6BjqQaeN0XKqfcRPYq4w, 23 Dec 2026).
//
// A task is one scheduleSeries/{id} document with kind "task": a name, the instructions each
// run follows, how often it runs (every day, every 1, 2 or 4 weeks on a weekday, or monthly on a
// day of the month, at a Sydney time), a model and, optionally, an owner. create_scheduled_task
// (functions/scheduled-tasks.js) writes it; nothing has to be built first. The automation
// (scripts/run-backlog-automation.js → sweepScheduledTasks) plans each next run as a time on the
// record (nextRunAt) and, from 24 hours before that start (st.seriesTicketDue, the one rule for
// every recurring task, ticket s6Z6U1Z7eiLydXhyDKK0), gives it its ticket, never more than one:
// an ordinary Backlog ticket whose Outcome is the instructions, carrying scheduleSeriesId and
// scheduledBuildAt, so the existing scheduler starts it and it builds, is tested and ships like
// any other ticket. How each run went is read back from its ticket into the series' `runs`,
// which the Scheduled panel and list_backlog_items.scheduledTasks already show.
//
// A task with an owner makes agent tickets of that owner: they run on the owner's own Routine,
// so only the owner may set one up or change it (any admin may still switch it off).
//
// Pure: no Firebase, no clock of its own. Tests: test/scheduled-tasks.test.js.
const st = require("./schedule-time");
const { applyIntake } = require("./intake");
const { MODEL_REQUIREMENTS } = require("./model-requirement");

const KIND = "task";
const ID_PREFIX = "task-";
const NAME_MAX = 120;
const INSTRUCTIONS_MAX = 8000; // a ticket's description holds 10,000
const MAX_ACTIVE_PER_PROJECT = 20;
const RUNS_KEPT = 60;
const MODELS = [...MODEL_REQUIREMENTS, "auto"];
const RECURRENCE_KEYS = { day: ["unit", "time"], week: ["unit", "time", "weekday", "everyWeeks"], month: ["unit", "time", "dayOfMonth"] };

const lc = (s) => String(s || "").trim().toLowerCase();
const isTask = (series) => !!series && series.kind === KIND;

// The recurrence argument of create/update_scheduled_task → {frequency} | {error}. `current` is
// the task's frequency on an update: what is not given keeps its value, unless the unit changes.
function recurrenceFrom(input, current = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "recurrence is an object, e.g. {unit: \"week\", weekday: \"tuesday\", time: \"07:00\"}." };
  const was = current ? st.normaliseFrequency(current) : null;
  const unit = input.unit != null ? input.unit : was ? was.unit || "week" : null;
  if (!st.FREQUENCY_UNITS.includes(unit)) return { error: `recurrence.unit is one of ${st.FREQUENCY_UNITS.join(", ")}.` };
  const extra = Object.keys(input).filter((k) => !RECURRENCE_KEYS[unit].includes(k));
  if (extra.length) return { error: `recurrence.${extra[0]} does not apply to a task that runs every ${unit}. Use ${RECURRENCE_KEYS[unit].join(", ")}.` };
  const same = was && (was.unit || "week") === unit ? was : null;
  const time = input.time != null ? input.time : same ? same.time : null;
  if (time == null) return { error: "recurrence.time is needed: HH:MM, 24-hour, Sydney time (e.g. 07:00)." };
  const bad = st.timeProblem(time);
  if (bad) return { error: `recurrence.time: ${bad.replace(/^time is /, "")}` };
  if (unit === "day") return { frequency: st.normaliseFrequency({ unit, time }) };
  if (unit === "month") {
    const day = input.dayOfMonth != null ? input.dayOfMonth : same ? same.dayOfMonth : null;
    if (!Number.isInteger(day) || day < 1 || day > st.MONTH_DAY_MAX) return { error: `recurrence.dayOfMonth is a whole number from 1 to ${st.MONTH_DAY_MAX}, so every month has that day.` };
    return { frequency: st.normaliseFrequency({ unit, time, dayOfMonth: day }) };
  }
  const weekday = input.weekday != null ? input.weekday : same ? same.weekday : null;
  if (!st.WEEKDAYS.includes(weekday)) return { error: `recurrence.weekday is one of ${st.WEEKDAYS.join(", ")}.` };
  const every = input.everyWeeks != null ? input.everyWeeks : same ? same.every : 1;
  if (!st.FREQUENCY_WEEKS.includes(every)) return { error: `recurrence.everyWeeks is ${st.FREQUENCY_WEEKS.join(", ")}.` };
  return { frequency: st.normaliseFrequency({ unit, time, weekday, every }) };
}
// A stored frequency in the words of the recurrence argument.
function recurrenceOut(frequency) {
  const f = st.normaliseFrequency(frequency);
  const unit = f.unit || "week";
  return { unit, time: f.time, ...(unit === "week" ? { weekday: f.weekday, everyWeeks: f.every } : {}), ...(unit === "month" ? { dayOfMonth: f.dayOfMonth } : {}), timeZone: st.SCHEDULE_TZ, text: st.frequencyText(f) };
}

function nameProblem(name) {
  const t = String(name == null ? "" : name).trim();
  if (!t) return "title is needed: a short name for the task.";
  return t.length > NAME_MAX ? `title is at most ${NAME_MAX} characters.` : "";
}
// The instructions become each run ticket's Outcome, so they must be one.
function instructionsProblem(text) {
  const t = String(text == null ? "" : text).trim();
  if (!t) return "instructions are needed: what each run does.";
  if (t.length > INSTRUCTIONS_MAX) return `instructions are at most ${INSTRUCTIONS_MAX} characters.`;
  return applyIntake(t).blocked ? "instructions are too thin to build from: say what each run does and what should be different when it is done." : "";
}
const modelProblem = (model) => (model != null && !MODELS.includes(model) ? `model must be one of: ${MODELS.join(", ")}.` : "");
const autoBuildProblem = (v) => (v != null && typeof v !== "boolean" ? "autoBuild is true (the build starts by itself at the set time) or false (the ticket waits for Ready for Dev)." : "");
const storedModel = (model) => (model == null || model === "auto" ? null : model);

// The whole new record. `nextRunAt` is set here so the task shows its next run at once, before
// the automation has made the first ticket.
function seriesFrom({ projectId, name, instructions, frequency, model = null, ownerEmail = null, category = null, autoBuild = true, byEmail, now }) {
  const stamp = new Date(now);
  const text = String(instructions).trim();
  return {
    projectId, kind: KIND, name: String(name).trim(), description: st.outcomeLine(text), instructions: text,
    model: storedModel(model), ownerEmail: lc(ownerEmail) || null, category: category || null, autoBuild: autoBuild !== false,
    frequency: st.normaliseFrequency(frequency), enabled: true, paused: false, pausedAt: null, resumedAt: null,
    runNowRequestedAt: null, runNowHandledAt: null, nextItemId: null, nextRunAt: new Date(st.nextStart(frequency, now)), plannedAt: null, runs: [],
    createdAt: stamp, createdByEmail: lc(byEmail) || null, createdVia: "mcp", updatedAt: stamp, updatedByEmail: lc(byEmail) || null, syncedAt: null,
  };
}
function settingsFrom(series) {
  const d = series || {};
  return { enabled: d.enabled !== false, paused: d.paused === true, resumedAt: d.resumedAt || null, frequency: st.normaliseFrequency(d.frequency), autoBuild: st.seriesAutoBuild(d) };
}

// Who may change a task. Every write tool is admin-only already (as in the Scheduled panel);
// this is the owner rule on top. `action`: "change" (edit, pause, resume, switch on) or "remove".
function changeRefusal(series, email, action = "change") {
  const owner = lc(series && series.ownerEmail);
  if (!owner || owner === lc(email) || action === "remove") return "";
  return `This is ${owner}'s task: its runs use their own Routine, so only they can change it. Any admin can still switch it off with delete_scheduled_task.`;
}

// ── Its tickets ────────────────────────────────────────────────────────────
const isExtra = (t) => /-now-\d+$/.test(String(t && t.id));
const stamp12 = (ms) => st.toSydneyInputValue(ms).replace(/[-:]/g, "").replace("T", "-");
// One id per planned start, so writing the same run twice is refused by Firestore.
const ticketIdFor = (seriesId, at) => `${seriesId}-${stamp12(at)}`;
const longDate = (ms) => st.formatSydney(ms).replace(/^\w+ /, "").replace(/,.*$/, "");
const titleFor = (series, at, extra = false) => `${series.name}: ${extra ? "extra run, " : ""}${longDate(at)}`;
// `extraFor`: the "Run now" request this ticket answers; its id is the request, so one click makes one ticket.
function ticketFor({ series, at, extraFor = null, now }) {
  const stamp = new Date(now);
  const owner = lc(series.ownerEmail) || null;
  const intake = applyIntake(series.instructions);
  return {
    id: extraFor ? `${series.id}-now-${extraFor}` : ticketIdFor(series.id, at), at,
    fields: {
      projectId: series.projectId, title: titleFor(series, at, !!extraFor), desc: intake.desc, type: intake.type, status: "backlog",
      category: series.category || "Uncategorised",
      ...(series.model ? { model: series.model, modelAuto: false } : {}),
      ...(owner ? { ownerEmail: owner } : {}),
      scheduledBuildAt: new Date(at), scheduledBuildBy: owner, scheduleSeriesId: series.id,
      // Run now starts the build whatever the task says. autoBuildFromTask is the setting the task
      // gave: while the ticket still has it, a change on the task reaches the ticket too.
      autoBuild: extraFor ? true : st.seriesAutoBuild(series), autoBuildFromTask: extraFor ? true : st.seriesAutoBuild(series),
      createdByEmail: "backlog-automation", createdVia: "automation", createdAt: stamp, updatedAt: stamp,
    },
  };
}

// A run whose build session is going right now.
function building(t) {
  if ((t.status || "backlog") !== "backlog" || t.patchReady || !st.toMs(t.lastFire && t.lastFire.at)) return false;
  const run = st.onceRun(t);
  return !!run && run.state === "running";
}
// A run that came due with auto-build off and that nobody has started: still in Backlog.
function waitingForPerson(t) {
  if ((t.status || "backlog") !== "backlog" || t.patchReady || st.scheduleWaiting(t)) return false;
  const run = st.onceRun(t);
  return !!run && run.state === "ready";
}
// The planned start of the latest regular run that is not `upcoming`.
const lastPlanned = (tickets, upcoming) => Math.max(0, ...tickets.filter((t) => t !== upcoming && !isExtra(t)).map((t) => st.toMs(t.scheduledRun && t.scheduledRun.at) || 0));

// What one pass does with one task and every ticket of it:
//   upcoming: the regular ticket waiting for its time, or null
//   cancel:  [ticket] waiting tickets to archive, the task having been switched off
//   skip:    the upcoming ticket, due while the run before it is still being built, or, with
//            auto-build off, still waiting for a person: not stacked (skipReason says which)
//   autoBuild: the task's setting, when the upcoming ticket is to take it over (null: nothing to change).
//            A setting a person gave the ticket itself is left alone. Also while the task is paused.
//   move:    the upcoming ticket's new start (the frequency changed, or its time passed while
//            paused: `resumed`). A time a person gave the ticket itself is left alone.
//   withdraw: {ticket, at} the upcoming ticket's new start is over 24 hours away, so it is
//            archived and made again a day before (a flagged one stays: a person may be answering)
//   planned: the start of the next run that has no ticket
//   create:  that start, once it is 24 hours away or less: the ticket to make now
//   runNow:  {asked, at} for a new "Run now" request; at null when a run is already going
// Paused: nothing starts (scheduleDuePlan), nothing is made or moved, and no run is missed.
function sweepPlan(tickets, series, now) {
  const s = settingsFrom(series);
  const all = tickets || [];
  const waiting = all.filter(st.scheduleWaiting).sort((a, b) => st.toMs(a.scheduledBuildAt) - st.toMs(b.scheduledBuildAt));
  const upcoming = waiting.find((t) => !isExtra(t)) || null;
  const out = { settings: s, upcoming, cancel: [], skip: null, skipReason: null, autoBuild: null, move: null, resumed: false, withdraw: null, planned: null, create: null, runNow: null };
  if (!s.enabled) { out.cancel = waiting; return out; }
  if (upcoming && !st.ownAutoBuild(upcoming) && st.autoBuildOn(upcoming) !== s.autoBuild) out.autoBuild = s.autoBuild;
  if (s.paused) return out;
  const last = lastPlanned(all, upcoming);
  const next = () => st.nextStart(s.frequency, Math.max(now, last), last);
  const busy = all.some(building);
  const upcomingOff = !!upcoming && (out.autoBuild != null ? !out.autoBuild : !st.autoBuildOn(upcoming));
  const flagged = !!(upcoming && upcoming.blocked && upcoming.blocked.reason);
  // To `want`: moved when that is a day away or less, else withdrawn.
  const moveOrWithdraw = (want, resumed) => (st.seriesTicketDue(want, now) || flagged ? Object.assign(out, { move: want, resumed }) : Object.assign(out, { withdraw: { ticket: upcoming, at: want }, planned: want }));
  if (upcoming) {
    const at = st.toMs(upcoming.scheduledBuildAt);
    if (at <= now) {
      if (st.toMs(s.resumedAt) > at) moveOrWithdraw(next(), true);
      else if (upcomingOff && all.some((t) => t !== upcoming && waitingForPerson(t))) Object.assign(out, { skip: upcoming, skipReason: SKIP_WAITING_REASON, planned: st.nextStart(s.frequency, Math.max(now, at), at) });
      else if (busy && !flagged) Object.assign(out, { skip: upcoming, skipReason: SKIP_REASON, planned: st.nextStart(s.frequency, Math.max(now, at), at) });
    } else if (at === st.toMs(series.plannedAt)) {
      const want = next();
      if (want !== at || !st.seriesTicketDue(want, now)) moveOrWithdraw(want, false);
    }
  } else out.planned = nextPlanned(series, s, last, now);
  if (out.planned != null && !out.withdraw && st.seriesTicketDue(out.planned, now)) out.create = out.planned;
  const asked = st.toMs(series.runNowRequestedAt);
  if (Number.isFinite(asked) && asked > (st.toMs(series.runNowHandledAt) || 0)) {
    out.runNow = { asked, at: busy || waiting.some(isExtra) ? null : now };
  }
  return out;
}
// The start of the next run that has no ticket. If the time the record holds for it has
// passed (the automation was away for the day before it), that run's ticket is still made,
// late, and the usual rules start it or record it as missed: a run is never skipped without
// a trace. Not after a pause: a run is never started late on resume.
function nextPlanned(series, s, last, now) {
  const stored = series && !series.nextItemId ? st.toMs(series.nextRunAt) : NaN;
  if (stored > last && stored <= now && !(st.toMs(s.resumedAt) > stored)) return stored;
  return st.nextStart(s.frequency, Math.max(now, last), last);
}
const SKIP_REASON = "The run before it was still being built when this one fell due, so it was skipped. The next run is not affected.";
const SKIP_WAITING_REASON = "The run before it was still waiting for Ready for Dev when this one fell due, so it was skipped. Start that one, or archive it.";

// One ticket of the task as a run in the panel, or null when it never started.
const RUN_SUMMARY = { "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment" };
function runRow(t) {
  const run = st.onceRun(t);
  // Due with auto-build off and archived without being started: it never ran.
  if (run && run.state === "ready" && t.status === "archived" && !t.mergedAt) return null;
  const live = t.status === "published-live" || (t.status === "archived" && !!t.mergedAt);
  if (!run && !live) return null;
  const r = run || { at: st.toMs(t.createdAt), state: "completed", reason: "" };
  return {
    itemId: t.id, title: t.title || "", state: live ? "completed" : r.state, at: new Date(r.at),
    reason: live ? "" : r.reason || "", summary: live ? "Live" : r.state === "completed" ? RUN_SUMMARY[t.status] || (t.patchReady ? "Built" : "") : "",
  };
}
// The automation's half of the record: the next run and the runs so far, newest first. A run
// whose ticket was deleted keeps its line.
function seriesState(tickets, series, now) {
  const s = settingsFrom(series);
  const all = tickets || [];
  const waiting = all.filter(st.scheduleWaiting).sort((a, b) => st.toMs(a.scheduledBuildAt) - st.toMs(b.scheduledBuildAt));
  const upcoming = waiting.find((t) => !isExtra(t)) || null;
  const runs = all.filter((t) => !waiting.includes(t)).map(runRow).filter(Boolean);
  const have = new Set(all.map((t) => t.id));
  const kept = (Array.isArray(series.runs) ? series.runs : []).filter((r) => r && r.itemId && r.state !== "running" && r.state !== "ready" && !have.has(r.itemId)).map((r) => ({ ...r, at: new Date(st.toMs(r.at)) }));
  const on = s.enabled && !s.paused;
  const last = lastPlanned(all, upcoming);
  const nextAt = !on ? null : upcoming ? st.toMs(upcoming.scheduledBuildAt) : nextPlanned(series, s, last, now);
  return { nextItemId: upcoming ? upcoming.id : null, nextRunAt: nextAt == null ? null : new Date(nextAt), runs: [...runs, ...kept].sort((a, b) => b.at - a.at).slice(0, RUNS_KEPT) };
}

module.exports = {
  KIND, ID_PREFIX, NAME_MAX, INSTRUCTIONS_MAX, MAX_ACTIVE_PER_PROJECT, MODELS, SKIP_REASON, SKIP_WAITING_REASON,
  isTask, recurrenceFrom, recurrenceOut, nameProblem, instructionsProblem, modelProblem, autoBuildProblem, storedModel, seriesFrom, settingsFrom, changeRefusal,
  isExtra, ticketIdFor, titleFor, ticketFor, building, waitingForPerson, sweepPlan, runRow, seriesState,
};
