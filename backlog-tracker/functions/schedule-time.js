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
//   scheduleDuePlan(item, project, now, ctx) → what the sweep does with a ticket
//   scheduleChipText(item, now)      → the card's line, or ""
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

// What sweepScheduledBuilds does with one ticket:
//   null                      — nothing scheduled, or not due yet
//   {action:"fire"}           — start the build now and clear the schedule
//   {action:"wait", reason}   — due, but held (blocked, release closing); keep it
//   {action:"drop", reason}   — clear the schedule without starting anything
// ctx.building: the ticket's build is already running.
function scheduleDuePlan(item, project, now = Date.now(), ctx = {}) {
  const at = toMs(item && item.scheduledBuildAt);
  if (!Number.isFinite(at)) return null;
  const when = formatSydney(at);
  if ((item.status || "backlog") !== "backlog") return { action: "drop", reason: `It left Backlog before its scheduled start (${when}), so the schedule was cleared.` };
  if (!scheduleOwnerOk(item, item.scheduledBuildBy)) return { action: "drop", reason: `The scheduled start (${when}) was cleared without starting a build: only this agent ticket's owner can schedule it.` };
  if (now < at) return null;
  if (item.patchReady) return { action: "drop", reason: `Its scheduled start (${when}) came after it was already built, so nothing was started.` };
  if (ctx.building) return { action: "drop", reason: `Its scheduled start (${when}) came while it was already being built, so nothing more was started.` };
  if (now - at > SCHEDULE_STALE_MS) return { action: "drop", reason: `The scheduled start (${when}) expired: it was held for over 24 hours, so it was not started. Set a new time or click Ready for Dev.` };
  if (item.blocked && item.blocked.reason) return { action: "wait", reason: `Its scheduled start (${when}) is due, but the ticket is flagged (${item.blocked.reason}); it starts once that is cleared.` };
  // (A weekly check run changes data, not code, so a closing release does not hold it.)
  if (project && project.trainLocked && !item.weeklyCheck) return { action: "wait", reason: `Its scheduled start (${when}) is due, but the project's release is closing; it starts once the release merges.` };
  if (project && project.finalised) return { action: "drop", reason: `The scheduled start (${when}) was cleared: the project is finalised.` };
  return { action: "fire", reason: `Started on schedule: set for ${when}${item.scheduledBuildBy ? ` by ${item.scheduledBuildBy}` : ""}.` };
}

// The card's line for a scheduled Backlog ticket.
function scheduleChipText(item, now = Date.now()) {
  const at = toMs(item && item.scheduledBuildAt);
  if (!Number.isFinite(at) || (item.status || "backlog") !== "backlog") return "";
  return at > now ? `Starts ${formatSydney(at)}` : `Due ${formatSydney(at)}, starting shortly`;
}

module.exports = { SCHEDULE_TZ, SCHEDULE_TZ_LABEL, SCHEDULE_STALE_MS, SCHEDULE_MAX_AHEAD_MS, toMs, sydneyOffsetMinutes, sydneyWallToInstant, parseScheduleInput, validateNewSchedule, toSydneyInputValue, sydneyIso, formatSydney, scheduleOwnerOk, scheduleDuePlan, scheduleChipText };
