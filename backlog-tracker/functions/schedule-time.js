"use strict";
// GENERATED from public/js/schedule-time.js by scripts/gen-schedule-time-cjs.sh — edit that file, then run this script.
// Scheduled builds in Sydney time (ticket k7mrKaRaW5T22u1jhZoG, 21 Dec 2026).
//
// A Backlog ticket can carry a start time, `scheduledBuildAt`: an absolute
// instant (a Firestore timestamp). Everyone — the board, the MCP server and
// so every agent, the automation's notes — reads and writes it in ONE time
// zone, Australia/Sydney (AEST/AEDT), so a person and an agent saying
// "9:00 am" mean the same moment. The backlog automation
// (scripts/run-backlog-automation.js → sweepScheduledBuilds) starts the build
// at or shortly after that instant, on the same path as its own automatic
// rebuilds, so an agent ticket fires on its owner's own Routine.
//
// This module answers, in one place:
//   parseScheduleInput(text)         → {ms} | {error}   (ISO with an offset, or a Sydney wall time)
//   sydneyWallToInstant("YYYY-MM-DDTHH:MM") → {ms} | {error}  (DST gap / repeat refused)
//   toSydneyInputValue(ms)           → "YYYY-MM-DDTHH:MM" for <input type=datetime-local>
//   formatSydney(ms)                 → "Mon 22 Dec 2026, 9:00 am AEDT"
//   sydneyIso(ms)                    → "2026-12-22T09:00:00+11:00"
//   scheduleOwnerOk(item, byEmail)   → who may schedule (owner only for an agent ticket)
//   autoBuildOn(item)                → the build starts by itself at that time (the default)
//   scheduleDuePlan(item, project, now, ctx) → what the sweep does with a ticket
//   scheduleChipText(item, now)      → the card's line, or ""
//   nextStart(frequency, after, last) → a recurring task's next start
//   seriesTicketDue(at, now)         → a recurring run's ticket may exist (24 hours before its start)
//   scheduleWaiting(item)            → off the board, in the Scheduled panel
//   awaitsReadyForDev(item)          → came due with auto-build off; only a person starts it
//   scheduleRows(project, items, series, now) → the panel's rows (also over MCP)
//
// A recurring task is a series: one scheduleSeries/{id} document (frequency,
// enabled, paused, its runs) that the panel, the next-run step and the
// missed-week check all read (ticket 36KDXzYu1f8PehhD51rM, 22 Dec 2026).
// The search and AI visibility check may run every day; then it runs overnight
// (OVERNIGHT) and a run that has not ended by the morning is not started again
// in working hours (ticket JxluuzDsK8nwNt897Cnh). "Answer Engine fixes" has its
// own weekday, and waits for a check with results when none is new on that day.
//
// Plain ESM with no imports, no DOM and no Firebase. functions/schedule-time.js
// is its generated CommonJS copy (scripts/gen-schedule-time-cjs.sh);
// test/schedule-time.test.mjs fails if the two drift.

const SCHEDULE_TZ = "Australia/Sydney";
const SCHEDULE_TZ_LABEL = "Sydney time";
// A schedule found more than this long after it fell due (the ticket was
// blocked, or the release was closing, all that time) is dropped with a note
// rather than starting a build days later than anyone expects.
const SCHEDULE_STALE_MS = 24 * 60 * 60 * 1000;
// How far ahead a start time may be set.
const SCHEDULE_MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
// A recurring task's run gets its ticket only this long before its start (ticket
// s6Z6U1Z7eiLydXhyDKK0, 23 Dec 2026: "only added to the backlog 24 hours before").
// Until then the run is a time on its series record (nextRunAt) and a row in the
// Scheduled panel, with no ticket anywhere.
const SERIES_TICKET_LEAD_MS = 24 * 60 * 60 * 1000;
// True once a run starting at `at` may have its ticket.
const seriesTicketDue = (at, now = Date.now()) => Number.isFinite(toMs(at)) && toMs(at) - now <= SERIES_TICKET_LEAD_MS;

function toMs(v) {
  if (v == null || v === "") return NaN;
  if (typeof v === "number") return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  return Date.parse(v);
}

const partsFmt = new Intl.DateTimeFormat("en-AU", {
  timeZone: SCHEDULE_TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
function sydneyParts(ms) {
  const out = {};
  for (const p of partsFmt.formatToParts(new Date(ms))) if (p.type !== "literal") out[p.type] = Number(p.value);
  if (out.hour === 24) out.hour = 0;
  return out;
}
// Minutes Sydney is ahead of UTC at this instant (600 for AEST, 660 for AEDT).
function sydneyOffsetMinutes(ms) {
  const p = sydneyParts(ms);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}
const pad = (n) => String(n).padStart(2, "0");

// "YYYY-MM-DDTHH:MM[:SS]" read as a Sydney wall-clock time.
function sydneyWallToInstant(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text || "").trim());
  if (!m) return { error: "Use a date and time like 2026-12-22T09:00 (Sydney time)." };
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x || 0));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return { error: `${text} is not a real date and time.` };
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const hits = [600, 660].map((off) => wall - off * 60000).filter((ms) => {
    const p = sydneyParts(ms);
    return p.year === y && p.month === mo && p.day === d && p.hour === h && p.minute === mi && p.second === s;
  });
  if (!hits.length) return { error: `${text} does not exist in Sydney (the clocks go forward then). Pick a time an hour later.` };
  if (hits.length > 1) return { error: `${text} happens twice in Sydney (the clocks go back then). Give it with an offset, e.g. ${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}+11:00 or +10:00.` };
  return { ms: hits[0] };
}

// An ISO 8601 time with "Z" or an offset is taken as that instant; one with
// no offset is a Sydney wall time. Never the server's or browser's own zone.
function parseScheduleInput(text) {
  const t = String(text == null ? "" : text).trim();
  if (!t) return { error: "No time given." };
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(t) && /^\d{4}-\d{2}-\d{2}T/.test(t)) {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? { ms } : { error: `${t} is not a valid ISO 8601 time.` };
  }
  return sydneyWallToInstant(t);
}

// A start time someone is setting now: parsed, in the future, within a year.
function validateNewSchedule(text, now = Date.now()) {
  const r = parseScheduleInput(text);
  if (r.error) return r;
  if (r.ms <= now) return { error: `${formatSydney(r.ms)} is in the past. Pick a later time (Sydney time).` };
  if (r.ms - now > SCHEDULE_MAX_AHEAD_MS) return { error: "Pick a time within the next year." };
  return r;
}

function toSydneyInputValue(ms) {
  if (!Number.isFinite(ms)) return "";
  const p = sydneyParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

function sydneyIso(ms) {
  if (!Number.isFinite(ms)) return null;
  const p = sydneyParts(ms);
  const off = sydneyOffsetMinutes(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}+${pad(Math.floor(off / 60))}:${pad(off % 60)}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatSydney(ms) {
  if (!Number.isFinite(ms)) return "";
  const p = sydneyParts(ms);
  const dow = DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()];
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const zone = sydneyOffsetMinutes(ms) === 660 ? "AEDT" : "AEST";
  return `${dow} ${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${h12}:${pad(p.minute)} ${p.hour < 12 ? "am" : "pm"} ${zone}`;
}

const lc = (s) => String(s || "").trim().toLowerCase();

// An agent ticket (ownerEmail) fires on its owner's own Routine, so only the
// owner may schedule it — the same rule as Ready for Dev. Anyone who may edit
// an ordinary ticket may schedule it.
function scheduleOwnerOk(item, byEmail) {
  const owner = lc(item && item.ownerEmail);
  return !owner || owner === lc(byEmail);
}

// "Auto-build when the time comes" (ticket FpAd4zxDPrnhHclHrkre, 29 Dec 2026). `autoBuild` on a
// ticket or a recurring task: false means that at the time the ticket goes back to the Backlog
// column and waits for a person's Ready for Dev. No stored value is on. On a ticket it belongs
// to the schedule: clearing or meeting the schedule clears it, so a new one starts with it on.
// The board's own series always start by themselves (their ids: weekly-visibility.js,
// answer-engine-fixes.js, weekly-blog.js). The weekly flow review is an ordinary task, so it has the setting.
const BUILT_IN_SERIES = ["weekly-visibility", "answer-engine-fixes", "weekly-blog"];
// Every series that is not a task made with create_scheduled_task (as firestore.rules seriesAutoBuildOk).
const builtInSeries = (series) => !!series && series.kind !== "task";
// A ticket that is a run of one of them.
const builtInRun = (item) => !!item && (!!item.weeklyCheck || BUILT_IN_SERIES.includes(item.scheduleSeriesId));
const autoBuildOn = (item) => builtInRun(item) || !item || item.autoBuild !== false;
const seriesAutoBuild = (series) => builtInSeries(series) || !series || series.autoBuild !== false;
const AUTO_BUILD_LABEL = "Auto-build when the time comes";
const autoBuildText = (on) => (on ? "Builds automatically" : "Waits for Ready for Dev");

// What sweepScheduledBuilds does with one ticket:
//   null                      — nothing scheduled, or not due yet
//   {action:"fire"}           — start the build now and clear the schedule
//   {action:"ready", reason}  — due with auto-build off: clear the schedule, start nothing; it is
//                               back in the Backlog column for a person's Ready for Dev
//   {action:"wait", reason}   — due, but held (blocked, release closing); keep it
//   {action:"drop", reason}   — clear the schedule without starting anything
// ctx.building: the ticket's build is already running.
// ctx.releaseFix: it corrects a ticket on the closing release (card-state.js →
// passesTrainLock), so that release does not hold it.
function scheduleDuePlan(item, project, now = Date.now(), ctx = {}) {
  const at = toMs(item && item.scheduledBuildAt);
  if (!Number.isFinite(at)) return null;
  const when = formatSydney(at);
  if ((item.status || "backlog") !== "backlog") return { action: "drop", reason: `It left Backlog before its scheduled start (${when}), so the schedule was cleared.` };
  const auto = autoBuildOn(item);
  if (auto && !scheduleOwnerOk(item, item.scheduledBuildBy)) return { action: "drop", missed: true, reason: `The scheduled start (${when}) was cleared without starting a build: only this agent ticket's owner can schedule it.` };
  // Paused: the time is kept and nothing starts. A series resumed after this
  // time passed is moved to its next start by the series sweep, never fired late.
  if (item.schedulePaused === true) return null;
  const series = ctx.series;
  if (series && !(item.weeklyCheck && item.weeklyCheck.extra) && (series.paused === true || toMs(series.resumedAt) > at)) return null;
  if (now < at) return null;
  // An overnight run whose night is over: never started in working hours. Its own sweep records it as missed.
  const over = item.weeklyCheck ? toMs(item.weeklyCheck.deadlineAt) : NaN;
  if (Number.isFinite(over) && at < over && now > over) return { action: "drop", missed: true, reason: `Its scheduled start (${when}) was not reached by ${formatSydney(over)}, so this overnight run was not started.` };
  if (item.patchReady) return { action: "drop", reason: `Its scheduled start (${when}) came after it was already built, so nothing was started.` };
  if (ctx.building) return { action: "drop", reason: `Its scheduled start (${when}) came while it was already being built, so nothing more was started.` };
  // Nothing starts, so neither a flag, a closing release nor a day's delay holds it back.
  if (!auto) return { action: "ready", reason: `Due now: it was scheduled for ${when}.\nNext: click Ready for Dev to start the build.` };
  if (now - at > SCHEDULE_STALE_MS) return { action: "drop", missed: true, reason: `The scheduled start (${when}) expired: it was held for over 24 hours, so it was not started. Set a new time or click Ready for Dev.` };
  if (item.blocked && item.blocked.reason) return { action: "wait", reason: `Its scheduled start (${when}) is due, but the ticket is flagged (${item.blocked.reason}); it starts once that is cleared.` };
  // (A weekly check run changes data, not code, so a closing release does not hold it.)
  if (project && project.trainLocked && !item.weeklyCheck && ctx.releaseFix !== true) return { action: "wait", reason: `Its scheduled start (${when}) is due, but the project's release is closing; it starts once the release merges.` };
  if (project && project.finalised) return { action: "drop", missed: true, reason: `The scheduled start (${when}) was cleared: the project is finalised.` };
  return { action: "fire", reason: `Started on schedule: set for ${when}${item.scheduledBuildBy ? ` by ${item.scheduledBuildBy}` : ""}.` };
}

// The card's line for a scheduled Backlog ticket.
function scheduleChipText(item, now = Date.now()) {
  const at = toMs(item && item.scheduledBuildAt);
  if (!Number.isFinite(at) || (item.status || "backlog") !== "backlog") return "";
  if (item.schedulePaused === true) return `Paused, was to start ${formatSydney(at)}`;
  if (!autoBuildOn(item)) return at > now ? `Due ${formatSydney(at)}, then waits for Ready for Dev` : `Due ${formatSydney(at)}`;
  return at > now ? `Starts ${formatSydney(at)}` : `Due ${formatSydney(at)}, starting shortly`;
}

// ── Recurring tasks ────────────────────────────────────────────────────────
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const FREQUENCY_WEEKS = [1, 2, 4];
// A task made over MCP may also run every day, or monthly on one day of the month
// (1 to 28, so every month has it). `unit` absent means weeks, as the first series were stored.
const FREQUENCY_UNITS = ["day", "week", "month"];
const MONTH_DAY_MAX = 28;
const DEFAULT_FREQUENCY = { every: 1, weekday: "monday", time: "06:40" };
const DAY_MS = 24 * 60 * 60 * 1000;
const capital = (s) => s[0].toUpperCase() + s.slice(1);

// 2:00 to 2:59 am does not exist, or happens twice, when Sydney's clocks change.
function timeProblem(t) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ""))) return "time is HH:MM, 24-hour, Sydney time (e.g. 06:40).";
  return String(t).startsWith("02:") ? "Pick a time outside 2:00 to 2:59 am: Sydney's clocks change then." : "";
}
// The nights a daily visibility check runs in, in Sydney time: it starts from `from` to `until` and is over
// by `end`, before the working day, so it never competes with ticket builds for usage limits.
const OVERNIGHT = { from: "00:00", until: "04:59", end: "06:00", time: "00:30" };
const overnightProblem = (t) => timeProblem(t) || (t >= OVERNIGHT.from && t <= OVERNIGHT.until ? "" : "A daily check runs overnight: pick a time from 12:00 am to 4:59 am, Sydney time.");
// When the night a run started in is over: OVERNIGHT.end on its Sydney day.
const nightEnd = (at) => sydneyWallToInstant(`${sydneyDay(at)}T${OVERNIGHT.end}`).ms;
function normaliseFrequency(f) {
  const d = f || {};
  const weekly = {
    every: FREQUENCY_WEEKS.includes(Number(d.every)) ? Number(d.every) : DEFAULT_FREQUENCY.every,
    weekday: WEEKDAYS.includes(d.weekday) ? d.weekday : DEFAULT_FREQUENCY.weekday,
    time: timeProblem(d.time) ? DEFAULT_FREQUENCY.time : d.time,
  };
  if (d.unit === "day") return { ...weekly, every: 1, unit: "day" };
  if (d.unit === "month") {
    const day = Number(d.dayOfMonth);
    return { ...weekly, every: 1, unit: "month", dayOfMonth: Number.isInteger(day) && day >= 1 && day <= MONTH_DAY_MAX ? day : 1 };
  }
  return d.unit === "week" ? { ...weekly, unit: "week" } : weekly;
}
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const clock12 = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? "am" : "pm"}`; };
// "Mondays, 6:40 am", "Every 2 weeks on Monday, 6:40 am", "Every day, 7:00 am" or "Monthly on the 1st, 7:00 am".
function frequencyText(f) {
  const n = normaliseFrequency(f);
  if (n.unit === "day") return `Every day, ${clock12(n.time)}`;
  if (n.unit === "month") return `Monthly on the ${ordinal(n.dayOfMonth)}, ${clock12(n.time)}`;
  return n.every === 1 ? `${capital(n.weekday)}s, ${clock12(n.time)}` : `Every ${n.every} weeks on ${capital(n.weekday)}, ${clock12(n.time)}`;
}
// How often a series runs, in words.
const seriesOften = (s) => frequencyText(s.frequency);
const sydneyDay = (ms) => toSydneyInputValue(ms).slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

// The first start strictly after `after`; with `every` above 1, also at least
// that many weeks on from `last`, the previous planned start, even when the day
// was changed since (Monday to Tuesday, every 2 weeks: 15 days on). Counted in Sydney
// calendar days, so it stays at the same wall-clock time through daylight saving.
function nextStart(frequency, after, last = 0) {
  const f = normaliseFrequency(frequency);
  let from = sydneyDay(after);
  if (f.unit === "day") {
    for (let i = 0; i <= 2; i++) {
      const ms = sydneyWallToInstant(`${addDays(from, i)}T${f.time}`).ms;
      if (ms > after) return ms;
    }
  }
  if (f.unit === "month") {
    let [y, m] = from.split("-").map(Number);
    for (let i = 0; i <= 2; i++) {
      const ms = sydneyWallToInstant(`${y}-${pad(m)}-${pad(f.dayOfMonth)}T${f.time}`).ms;
      if (ms > after) return ms;
      if (++m > 12) { m = 1; y++; }
    }
  }
  if (f.every > 1 && last > 0) {
    const earliest = addDays(sydneyDay(last), f.every * 7);
    if (earliest > from) from = earliest;
  }
  for (let i = 0; i <= 7; i++) {
    const day = addDays(from, i);
    if (WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] !== f.weekday) continue;
    const ms = sydneyWallToInstant(`${day}T${f.time}`).ms;
    if (ms > after) return ms;
  }
  throw new Error(`schedule-time: no start found for ${JSON.stringify(f)}`);
}

// ── The Scheduled panel ────────────────────────────────────────────────────
const reportedMs = (bs) => toMs(bs.reportedAt) || toMs(bs.finishedAt) || 0;
function buildRunning(item) {
  const fire = item.lastFire;
  if (!fire || fire.status !== "started") return false;
  const bs = item.buildSession || {};
  return !((bs.status === "done" || bs.status === "error") && reportedMs(bs) >= (toMs(fire.at) || 0));
}

// A ticket waiting for its time: it shows in its project's Scheduled panel and
// not in the Backlog column. Every other ticket is on the board, so a ticket
// whose schedule is cleared or dropped is back in Backlog by itself.
function scheduleWaiting(item) {
  return !!item && (item.status || "backlog") === "backlog" && Number.isFinite(toMs(item.scheduledBuildAt))
    && !item.patchReady && !buildRunning(item);
}

// It came due with auto-build off and nobody has started it since: no step of the automation may
// start its build, only a person. One given a new time follows that schedule instead. A click that
// was refused (another member's agent ticket) started nothing.
function awaitsReadyForDev(item) {
  const run = item && item.scheduledRun;
  return !!run && run.state === "ready" && (item.status || "backlog") === "backlog" && !Number.isFinite(toMs(item.scheduledBuildAt))
    && ((item.lastFire || {}).status === "refused" || toMs(run.settledAt) >= (toMs((item.lastFire || {}).at) || 0));
}
// The two rules every step of the automation that could start a build asks first
// (REQUIREMENTS.md → "Only its schedule starts it").
// Not theirs to start: it has a scheduled time, or it came due and waits for a person.
const notForAutomation = (item) => !!item && (item.status || "backlog") === "backlog" && (Number.isFinite(toMs(item.scheduledBuildAt)) || awaitsReadyForDev(item));
// Of those, one with auto-build off, before its time or after: its flag is left for a person too.
// (With it on, a flag the automation can answer is still taken off, or it would hold the start.)
const waitsForPerson = (item) => notForAutomation(item) && (awaitsReadyForDev(item) || !autoBuildOn(item));

// A person's Answer while the release is closing: their send is held until it has merged
// (buildAfterTrain). → {why, writes: [{id, fields}]}, the marks to write with the answer.
//   "held":  built after the merge. On a ticket that waits for a person it also ends the wait, as the
//            trigger does for a click, with the slices nobody has sent (build-order.js → withUnsentSlices).
//   "timed": it has a time still to come, so its schedule stays in charge.
//   "owner": it waits, and this person may not start it (an agent ticket): it still waits.
// ownerBlocked(item): may this person not start it?
function heldAnswer(item, all = [], ownerBlocked = () => false) {
  if (Number.isFinite(toMs(item.scheduledBuildAt))) return { why: "timed", writes: [] };
  if (!awaitsReadyForDev(item)) return { why: "held", writes: [{ id: item.id, fields: { buildAfterTrain: true } }] };
  if (ownerBlocked(item)) return { why: "owner", writes: [] };
  const mates = item.sliceGroup && !item.lastFire && !item.buildAttemptId ? item.sliceGroup.itemIds || [] : [];
  const sent = [item, ...all.filter((i) => i.id !== item.id && mates.includes(i.id) && awaitsReadyForDev(i)
    && !(i.blocked && i.blocked.reason) && !i.lastFire && !i.buildAttemptId && !i.patchReady && !ownerBlocked(i))];
  return { why: "held", writes: sent.map((i) => ({ id: i.id, fields: { buildAfterTrain: true, "scheduledRun.state": "started" } })) };
}
// What the Answer dialog says then. `paused`: the ticket or its task is paused. `ownerWhy`: why this
// person may not start it (owner-fire.js → ownerFireBlock's message).
function heldAnswerText(item, why, { paused = false, ownerWhy = "" } = {}) {
  if (why === "held") return "Saved and unblocked. This release is already closing, so the ticket is built automatically as soon as the train merges.";
  if (why === "owner") return `Saved and unblocked. The build does not start; the ticket still waits for Ready for Dev. ${ownerWhy}`.trim();
  if (paused) return "Saved and unblocked. Its schedule is paused, so nothing starts until it is resumed in the Scheduled panel.";
  const when = formatSydney(toMs(item.scheduledBuildAt));
  return autoBuildOn(item) ? `Saved and unblocked. It stays scheduled for ${when} and builds by itself then, or once this release has merged if that is later.`
    : `Saved and unblocked. It stays scheduled for ${when}, and then waits for Ready for Dev.`;
}

// "What it does": the start of the ticket's Outcome, as plain text.
function outcomeLine(desc, max = 160) {
  const body = (/##\s*Outcome\s*\n([\s\S]*?)(?=\n##\s|$)/i.exec(String(desc || "")) || [])[1] || String(desc || "");
  const text = body.replace(/^#+\s.*$/gm, " ").replace(/[*_`>#]/g, "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 30)).replace(/[\s,;:.]+$/, "")}…`;
}

// The last run of a one-off ticket: {state: "ready" (due, waiting for Ready for Dev) | "running" | "completed" | "failed" | "missed", at, reason} or null.
// scheduledRun is the automation's record of what became of its schedule.
function onceRun(item) {
  const fire = item.lastFire || {};
  const firedAt = toMs(fire.at) || 0;
  const run = item.scheduledRun || null;
  if (run && run.state === "missed" && toMs(run.settledAt) >= firedAt) return { state: "missed", at: toMs(run.at), reason: run.reason || "", itemId: item.id };
  // Due with auto-build off, and not started since.
  if (run && run.state === "ready" && (fire.status === "refused" || toMs(run.settledAt) >= firedAt)) return { state: "ready", at: toMs(run.at), reason: "", itemId: item.id };
  if (!firedAt) return run ? { state: "running", at: toMs(run.at), reason: "", itemId: item.id } : null;
  const out = (state, reason = "") => ({ state, at: firedAt, reason, itemId: item.id });
  if (item.usageLimit) return out("running"); // stopped by a usage limit: its card says so and it restarts by itself
  if (fire.status === "failed") return out("failed", fire.error ? String(fire.error).slice(0, 300) : "The build could not start.");
  if (fire.status !== "started" || buildRunning(item)) return out("running");
  const bs = item.buildSession || {};
  return bs.status === "error" ? out("failed", bs.errorMessage ? String(bs.errorMessage).slice(0, 300) : "The build stopped with an error.") : out("completed");
}
// A run to look at: it failed, was missed, or finished with something missing (`look` says what).
const badRun = (run) => !!run && (run.state === "failed" || run.state === "missed" || !!run.look);

function seriesOf(item, series) {
  if (!item) return null;
  return (series || []).find((s) => s.id === item.scheduleSeriesId || (item.weeklyCheck && s.kind && item.weeklyCheck.kind === s.kind)) || null;
}

// A recurring run's ticket whose setting a person changed: no longer the one its task gave it
// (autoBuildFromTask, written with it by the automation).
const ownAutoBuild = (ticket) => (ticket.autoBuild !== false) !== (ticket.autoBuildFromTask !== false);

// One row per scheduled task of one project, soonest first: each recurring
// series that is on, each ticket waiting for its time, and a ticket whose
// scheduled run failed or was missed while it is still in Backlog. The waiting
// ticket of a series just switched off keeps a row (`removed`) until the
// automation archives it, so it is never hidden from both the column and the panel.
function scheduleRows(projectId, items, series, now = Date.now()) {
  const mine = (items || []).filter((i) => i && i.projectId === projectId);
  const all = (series || []).filter((s) => s && s.projectId === projectId);
  const on = all.filter((s) => s.enabled !== false);
  const rows = [];
  for (const s of on) {
    const cards = mine.filter((i) => seriesOf(i, on) === s && (i.status || "backlog") === "backlog");
    const waiting = cards.filter(scheduleWaiting).sort((a, b) => toMs(a.scheduledBuildAt) - toMs(b.scheduledBuildAt));
    const upcoming = waiting.find((i) => !(i.weeklyCheck && i.weeklyCheck.extra)) || null;
    const extra = waiting.some((i) => i.weeklyCheck && i.weeklyCheck.extra);
    const runs = (Array.isArray(s.runs) ? s.runs : []).map((r) => ({ itemId: r.itemId, title: r.title || "", state: r.state, at: toMs(r.at), reason: r.reason || "", summary: r.summary || "", ...(r.look ? { look: r.look } : {}) }));
    const paused = s.paused === true;
    const nextAt = paused ? NaN : upcoming ? toMs(upcoming.scheduledBuildAt) : toMs(s.nextRunAt);
    const lastRun = runs.find((r) => r.state !== "running") || null;
    rows.push({
      id: s.id, kind: "recurring", seriesId: s.id, itemId: upcoming ? upcoming.id : s.nextItemId || null, title: s.name || "", what: s.description || "",
      often: seriesOften(s), seriesKind: s.kind || null, waitsForCheck: s.waitsForCheck === true, frequency: normaliseFrequency(s.frequency), paused, nextAt: Number.isFinite(nextAt) ? nextAt : null,
      // autoBuild: the task's setting. nextAutoBuild: the next run's, which its own ticket may have changed.
      autoBuild: seriesAutoBuild(s), nextAutoBuild: upcoming && ownAutoBuild(upcoming) ? autoBuildOn(upcoming) : seriesAutoBuild(s), autoBuildFixed: builtInSeries(s),
      flagged: !!(upcoming && upcoming.blocked && upcoming.blocked.reason),
      running: runs.some((r) => r.state === "running") || cards.some(buildRunning),
      starting: extra || toMs(s.runNowRequestedAt) > (toMs(s.runNowHandledAt) || 0),
      syncing: toMs(s.updatedAt) > (toMs(s.syncedAt) || 0),
      lastRun, runs, warn: badRun(lastRun), ownerEmail: s.ownerEmail || null, setBy: s.updatedByEmail || null,
    });
  }
  for (const i of mine) {
    if (seriesOf(i, on)) continue;
    const waiting = scheduleWaiting(i);
    const removed = seriesOf(i, all);
    if (removed) {
      if (waiting) {
        rows.push({
          id: i.id, kind: "recurring", removed: true, seriesId: removed.id, itemId: i.id, title: i.title || "", what: removed.description || "",
          often: seriesOften(removed), frequency: normaliseFrequency(removed.frequency), paused: false, nextAt: null,
          autoBuild: null, nextAutoBuild: null, autoBuildFixed: true, flagged: false, running: false, starting: false, syncing: true, lastRun: null, runs: [], warn: false, ownerEmail: null, setBy: removed.updatedByEmail || null,
        });
      }
      continue;
    }
    const lastRun = onceRun(i);
    if (!waiting && !(i.scheduledRun && (i.status || "backlog") === "backlog" && !i.patchReady && badRun(lastRun))) continue;
    const at = toMs(i.scheduledBuildAt);
    const paused = waiting && i.schedulePaused === true;
    rows.push({
      id: i.id, kind: "once", seriesId: null, itemId: i.id, title: i.title || "", what: outcomeLine(i.desc),
      often: "Once", frequency: null, paused, nextAt: waiting && !paused ? at : null, heldAt: paused ? at : null,
      autoBuild: waiting ? autoBuildOn(i) : null, nextAutoBuild: waiting ? autoBuildOn(i) : null, autoBuildFixed: builtInRun(i),
      flagged: !!(i.blocked && i.blocked.reason), running: false, starting: false, syncing: false,
      lastRun, runs: lastRun ? [lastRun] : [], warn: badRun(lastRun), ownerEmail: i.ownerEmail || null, setBy: i.scheduledBuildBy || null,
    });
  }
  const order = (r) => (r.nextAt == null ? Infinity : r.nextAt);
  return rows.sort((a, b) => (order(a) === order(b) ? 0 : order(a) - order(b)) || a.title.localeCompare(b.title));
}

function nextRunText(row, now = Date.now()) {
  if (row.removed) return "None, its schedule was removed";
  if (row.paused) return row.heldAt ? `Paused, was ${formatSydney(row.heldAt)}` : "Paused";
  if (row.nextAt == null) return row.kind === "once" ? "Not scheduled" : row.waitsForCheck ? "After the next check with results" : "Being set";
  if (row.nextAt > now) return formatSydney(row.nextAt);
  if (row.nextAutoBuild === false) return `Due ${formatSydney(row.nextAt)}, moving to Backlog shortly`;
  return row.flagged ? `Was due ${formatSydney(row.nextAt)}, waiting for its flag to be cleared` : `Due ${formatSydney(row.nextAt)}, starting shortly`;
}
const RUN_STATE_TEXT = { ready: "Waiting for Ready for Dev", running: "Running now", completed: "Finished", failed: "Failed", missed: "Missed", look: "Needs a look" };
// The state a run is shown in: one that finished with something missing needs a look.
const runShown = (run) => (run.state === "completed" && run.look ? "look" : run.state);

module.exports = { SCHEDULE_TZ, SCHEDULE_TZ_LABEL, SCHEDULE_STALE_MS, SCHEDULE_MAX_AHEAD_MS, SERIES_TICKET_LEAD_MS, seriesTicketDue, toMs, sydneyOffsetMinutes, sydneyWallToInstant, parseScheduleInput, validateNewSchedule, toSydneyInputValue, sydneyIso, formatSydney, scheduleOwnerOk, BUILT_IN_SERIES, builtInSeries, builtInRun, autoBuildOn, seriesAutoBuild, ownAutoBuild, AUTO_BUILD_LABEL, autoBuildText, scheduleDuePlan, scheduleChipText, WEEKDAYS, FREQUENCY_WEEKS, FREQUENCY_UNITS, MONTH_DAY_MAX, DEFAULT_FREQUENCY, timeProblem, normaliseFrequency, frequencyText, seriesOften, sydneyDay, nextStart, scheduleWaiting, awaitsReadyForDev, notForAutomation, waitsForPerson, heldAnswer, heldAnswerText, outcomeLine, onceRun, seriesOf, scheduleRows, nextRunText, RUN_STATE_TEXT, runShown, badRun, OVERNIGHT, overnightProblem, nightEnd };
