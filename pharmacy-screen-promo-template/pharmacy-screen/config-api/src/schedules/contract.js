"use strict";

// The schedule contract in code (docs/SCHEDULE-CONTRACT.md, docs/schedules.openapi.json): the schedule object, its
// validation and which templates can have schedules. Both providers (providers.js) and the API use only this shape;
// anything Personalisation Hub Core calls by another name is mapped in ph-core-adapter.js and nowhere else.

const { ApiError, bad } = require("../validate");
const { BUILTIN_BY_ID, OCCASION_KIND } = require("../builtins");

const CONTRACT_VERSION = "1.0";
const MODES = Object.freeze(["all-day", "time-range", "opening-hours"]);
const REPEATS = Object.freeze(["none", "daily", "weekdays", "weekends", "weekly"]);
// Who manages a template's schedules.
const APP = "app";
const PH_CORE = "ph-core";
const LIMITS = Object.freeze({ perTemplate: 20, name: 80, playlists: 20 });

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const REF_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function isDate(v) {
  const m = DATE_RE.exec(typeof v === "string" ? v : "");
  if (!m || +m[1] < 2000) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const isTime = (v) => TIME_RE.test(typeof v === "string" ? v : "");
const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const endMinutes = (t) => (t === "23:59" ? 1440 : minutes(t));
const dayNumber = (d) => Date.parse(`${d}T00:00:00Z`) / 86400000;

// A schedule whose times never fall between its start and end ("Weekends", Monday to Friday). Clock times only, so the
// same on every server. Opening hours are the store's and can change, so that mode is never refused.
function neverPlays(s) {
  if (s.mode === "opening-hours") return false;
  const first = dayNumber(s.start.date), last = dayNumber(s.end.date);
  const open = first * 1440 + minutes(s.start.time), close = last * 1440 + endMinutes(s.end.time);
  for (let d = first; d <= last && d < first + 9; d++) {
    const dow = new Date(d * 86400000).getUTCDay(), weekend = dow === 0 || dow === 6;
    if (s.repeat === "weekdays" && weekend) continue;
    if (s.repeat === "weekends" && !weekend) continue;
    if (s.repeat === "weekly" && (d - first) % 7) continue;
    if (s.repeat === "none" && s.mode === "time-range" && d !== first) continue;
    let from = 0, to = 1440;
    if (s.mode === "time-range") {
      from = minutes(s.timeRange.from);
      to = endMinutes(s.timeRange.to);
      if (to <= from) to += 1440;
    }
    if (Math.max(open, d * 1440 + from) < Math.min(close, d * 1440 + to)) return false;
  }
  return true;
}

/**
 * A clean schedule from a request body: only the contract's own fields, or 400 `invalid-schedule` whose message says
 * what to fix and whose details list every problem as {field, message}.
 */
function normaliseSchedule(input) {
  if (!isObject(input)) throw bad("Request body must be a JSON object");
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  if (!name) fail("name", "Enter a name for the schedule.");
  else if (name.length > LIMITS.name) fail("name", `Use a name of at most ${LIMITS.name} characters.`);

  let touchPoint = null;
  if (input.touchPoint !== undefined && input.touchPoint !== null && input.touchPoint !== "") {
    if (typeof input.touchPoint === "string" && REF_RE.test(input.touchPoint)) touchPoint = input.touchPoint;
    else fail("touchPoint", "The touch-point must be a reference of at most 64 letters, digits, dots, colons, underscores or hyphens.");
  }
  let playlists = [];
  if (input.playlists !== undefined && input.playlists !== null) {
    if (Array.isArray(input.playlists) && input.playlists.length <= LIMITS.playlists && input.playlists.every((p) => typeof p === "string" && REF_RE.test(p))) playlists = [...new Set(input.playlists)];
    else fail("playlists", `Playlists must be a list of at most ${LIMITS.playlists} references.`);
  }

  if (!MODES.includes(input.mode)) fail("mode", "Choose a mode: all day, a specific time range or the store's opening hours.");
  let timeRange = null;
  if (input.mode === "time-range") {
    const r = isObject(input.timeRange) ? input.timeRange : {};
    if (!isTime(r.from)) fail("timeRange.from", "Enter the time the range starts.");
    if (!isTime(r.to)) fail("timeRange.to", "Enter the time the range ends.");
    if (isTime(r.from) && isTime(r.to)) {
      if (r.from === r.to) fail("timeRange.to", "The range must end at a different time from its start. For the whole day, choose All day.");
      timeRange = { from: r.from, to: r.to };
    }
  }

  const point = (field, label) => {
    const v = isObject(input[field]) ? input[field] : {};
    if (!isDate(v.date)) fail(`${field}.date`, `Enter the ${label} date.`);
    if (!isTime(v.time)) fail(`${field}.time`, `Enter the ${label} time.`);
    return isDate(v.date) && isTime(v.time) ? { date: v.date, time: v.time } : null;
  };
  const start = point("start", "start");
  const end = point("end", "end");
  if (start && end && `${end.date}T${end.time}` <= `${start.date}T${start.time}`) fail("end.date", "The end must be after the start.");

  if (!REPEATS.includes(input.repeat)) fail("repeat", "Choose how the schedule repeats.");

  const out = { name, touchPoint, playlists, mode: input.mode, timeRange, start, end, repeat: input.repeat };
  if (!errors.length && neverPlays(out)) fail("repeat", "This schedule would never play: its days and times never fall between its start and its end.");
  if (errors.length) throw new ApiError(400, "invalid-schedule", errors.map((e) => e.message).join(" "), errors);
  return out;
}

// What a screen gets (publish.js): no name, no references, no who or when.
const publicSchedule = (s) => ({
  id: s.id,
  mode: s.mode,
  timeRange: s.timeRange ? { from: s.timeRange.from, to: s.timeRange.to } : null,
  start: { date: s.start.date, time: s.start.time },
  end: { date: s.end.date, time: s.end.time },
  repeat: s.repeat,
});

// Sales Promos, Morning, Afternoon, Closed and the six day templates (Christmas, New Year's, …) are scheduled by
// Personalisation Hub Core: they never have schedules here.
const STANDARD_PROMO_IDS = Object.freeze(["sale", "morning", "afternoon", "closed"]);
function canHaveSchedules(promotion) {
  if (!promotion || STANDARD_PROMO_IDS.includes(promotion.promoId)) return false;
  const t = BUILTIN_BY_ID.get(promotion.templateId);
  return !(t && t.kind === OCCASION_KIND);
}

const setIdOf = (pharmacyId, templateId) => `${pharmacyId}__${templateId}`;

module.exports = { CONTRACT_VERSION, MODES, REPEATS, APP, PH_CORE, LIMITS, STANDARD_PROMO_IDS, normaliseSchedule, publicSchedule, canHaveSchedules, setIdOf };
