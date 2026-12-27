// The one schedule evaluator, shared by the editor and the screen (docs/SCHEDULE-CONTRACT.md → "Evaluation").
// Pure functions, no DOM: runs in the browser and under `node --test`.
//
//   evaluateSchedules(schedules, store, at, { activated }) -> { state, nextChange, nextState, reason? }
//
// `schedules` are schedule objects as the contract has them (config-api/src/schedules/contract.js), whoever manages
// them. `store` is {tz, sessions, special}, what storeModel() (render.js) returns. Everything is worked out in the
// store's time zone, from real instants, so daylight saving is right:
//   - a clock time that is skipped when the clocks go forward counts as the moment they change;
//   - a clock time that happens twice when they go back starts at the first and ends at the second, so a schedule is
//     never cut short.
// A session belongs to the day it opens on: a Friday 22:00 to 02:00 session runs into Saturday whether or not the
// schedule repeats on Saturdays. 23:59 as an end means the end of that day.

import { tzOf, toMin, addDays, weekdayOf, cleanDate, cleanHm, sessionsOn, storeDate, ymdOf } from './hours.js';

export const SCHEDULE_MODES = [
  { id: 'all-day', name: 'All day' },
  { id: 'time-range', name: 'Specific time range' },
  { id: 'opening-hours', name: "Store's opening hours" },
];
export const SCHEDULE_REPEATS = [
  { id: 'none', name: 'Does not repeat' },
  { id: 'daily', name: 'Daily' },
  { id: 'weekdays', name: 'Weekdays (Mon to Fri)' },
  { id: 'weekends', name: 'Weekends (Sat and Sun)' },
  { id: 'weekly', name: 'Weekly' },
];
const HORIZON_DAYS = 400; // how far ahead the next change is looked for
const DAY = 1440;
const MS = 60000;

// ---------- the store's clock <-> real instants ----------
const formats = new Map();
function wallMs(tz, ms) {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formats.set(tz, f);
  }
  const p = {};
  for (const x of f.formatToParts(ms)) p[x.type] = +x.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}
const offsetAt = (tz, ms) => wallMs(tz, ms) - Math.floor(ms / 1000) * 1000;

/**
 * The instant (ms) at which the store's clock reads minute `min` of date `ymd`; `min` may run past midnight (1500 is
 * 01:00 the next day). edge: which of two to take when that time happens twice ('start': the first, 'end': the
 * second). A time the clocks skip gives the instant they change.
 */
export function storeInstant(tz, ymd, min, edge = 'start') {
  const zone = tzOf(tz);
  const [y, m, d] = ymd.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, min);
  const before = offsetAt(zone, wall - DAY * MS), after = offsetAt(zone, wall + DAY * MS);
  if (before === after) return wall - before;
  const hits = [wall - before, wall - after].filter((t) => wallMs(zone, t) === wall).sort((a, b) => a - b);
  if (hits.length) return edge === 'end' ? hits[hits.length - 1] : hits[0];
  let lo = Math.min(wall - before, wall - after), hi = Math.max(wall - before, wall - after);
  while (hi - lo > 1) { // the skipped hour: find the moment the offset changes
    const mid = Math.floor((lo + hi) / 2);
    if (offsetAt(zone, mid) === after) hi = mid; else lo = mid;
  }
  return hi;
}

/** Minutes of an end time: 23:59 is the end of the day. */
const endMin = (hm) => (hm === '23:59' ? DAY : toMin(hm));

// ---------- one schedule ----------
/** What the evaluator works from, or null for a schedule it cannot read (which then never plays). */
function read(s, tz) {
  if (!s || typeof s !== 'object') return null;
  const from = cleanDate(s.start && s.start.date), to = cleanDate(s.end && s.end.date);
  const st = cleanHm(s.start && s.start.time), et = cleanHm(s.end && s.end.time);
  if (!from || !to || !st || !et) return null;
  if (!SCHEDULE_MODES.some((m) => m.id === s.mode) || !SCHEDULE_REPEATS.some((r) => r.id === s.repeat)) return null;
  let range = null;
  if (s.mode === 'time-range') {
    const a = cleanHm(s.timeRange && s.timeRange.from), b = cleanHm(s.timeRange && s.timeRange.to);
    if (!a || !b || a === b) return null;
    range = { start: toMin(a), end: endMin(b) };
    if (range.end <= range.start) range.end += DAY;
  }
  return {
    mode: s.mode, repeat: s.repeat, from, to, range,
    // All day with no gap between its days: one unbroken period, so there is nothing to work out day by day.
    whole: s.mode === 'all-day' && (s.repeat === 'none' || s.repeat === 'daily'),
    open: storeInstant(tz, from, toMin(st), 'start'),
    close: storeInstant(tz, to, endMin(et), 'end'),
  };
}

/** Whether schedule `r` opens a session on date `ymd`. Without a repeat, a time range plays once, on the start date. */
function runsOn(r, ymd) {
  if (ymd < r.from || ymd > r.to) return false;
  const day = weekdayOf(ymd), weekend = day === 'sat' || day === 'sun';
  if (r.repeat === 'weekdays') return !weekend;
  if (r.repeat === 'weekends') return weekend;
  if (r.repeat === 'weekly') return day === weekdayOf(r.from);
  if (r.repeat === 'none' && r.mode === 'time-range') return ymd === r.from;
  return true;
}

/** The sessions schedule `r` opens on `ymd`, as instants [start, end), cut to its start and end. */
function sessionsFor(r, ymd, store, tz) {
  if (!runsOn(r, ymd)) return [];
  let list;
  if (r.mode === 'all-day') list = [{ start: 0, end: DAY }];
  else if (r.mode === 'time-range') list = [r.range];
  else {
    // As storeStateOn (hours.js): weekly hours running into a date with special hours stop at midnight.
    const special = store.special || [], nextSpecial = special.some((x) => x.date === addDays(ymd, 1));
    list = sessionsOn(store.sessions || [], special, ymd).map((x) => ({ start: x.start, end: !x.special && nextSpecial ? Math.min(x.end, DAY) : x.end }));
  }
  return list
    .map((x) => ({ s: Math.max(r.open, storeInstant(tz, ymd, x.start, 'start')), e: Math.min(r.close, storeInstant(tz, ymd, x.end, 'end')) }))
    .filter((x) => x.e > x.s);
}

/** The period that holds `now`, or the next one, with touching and overlapping sessions joined: {s, e, open} or null.
 *  open: it was still going at the horizon, so its end is not known. */
function nextPeriod(list, store, tz, now) {
  const today = ymdOf(storeDate(tz, new Date(now)));
  const first = list.reduce((a, r) => (r.from < a ? r.from : a), '9999-12-31');
  const last = list.reduce((a, r) => (r.to > a ? r.to : a), '');
  const yesterday = addDays(today, -1);
  const horizon = addDays(first > yesterday ? first : yesterday, HORIZON_DAYS), seen = new Set();
  let ymd = first > yesterday ? first : yesterday, cur = null;
  for (;;) {
    if (ymd > last) return cur;
    if (ymd > horizon) return cur ? { ...cur, open: true } : null;
    const found = [];
    for (const r of list) {
      if (r.whole) { if (r.from <= ymd && !seen.has(r)) { seen.add(r); found.push({ s: r.open, e: r.close }); } }
      else found.push(...sessionsFor(r, ymd, store, tz));
    }
    for (const x of found.sort((a, b) => a.s - b.s)) {
      if (x.e <= now) continue;
      if (!cur) cur = { s: x.s, e: x.e };
      else if (x.s <= cur.e) cur.e = Math.max(cur.e, x.e);
      else return cur;
      if (cur.s > now) return cur; // not live: only its start is needed
    }
    const next = addDays(ymd, 1);
    if (cur && cur.e < storeInstant(tz, next, 0, 'start')) return cur;
    // A long period: carry on from just before its end (a session opened before that can still outlast it).
    const near = cur ? addDays(ymdOf(storeDate(tz, new Date(cur.e))), -2) : next;
    ymd = near > next ? near : next;
  }
}

/**
 * The state of a template's schedules at `at` (a Date or ms; default now):
 *   live       activated, and inside at least one schedule (or it has none: it then runs continuously)
 *   scheduled  activated, not playing now, and a schedule has more to come
 *   ended      activated, and every schedule is over
 *   off        not activated: a schedule restricts playback, it never activates
 * nextChange: the next instant the state changes (a Date), nextState what it changes to; both null when nothing is due
 * (or not within 400 days). reason 'no-opening-hours': an opening-hours schedule with no hours to follow.
 */
export function evaluateSchedules(schedules, store = {}, at = new Date(), { activated = true } = {}) {
  const now = +at, none = { nextChange: null, nextState: null };
  if (!activated) return { state: 'off', ...none };
  const all = Array.isArray(schedules) ? schedules : [];
  if (!all.length) return { state: 'live', ...none };
  const tz = tzOf(store.tz);
  const stateAt = (t) => {
    const list = all.map((s) => read(s, tz)).filter((r) => r && r.close > t);
    return { list, p: list.length ? nextPeriod(list, store, tz, t) : null };
  };
  const { list, p } = stateAt(now);
  if (!p) {
    // Hours can still be set for an opening-hours schedule that has none ahead.
    if (list.some((r) => r.mode === 'opening-hours')) return { state: 'scheduled', ...none, reason: 'no-opening-hours' };
    return { state: 'ended', ...none };
  }
  if (p.s > now) return { state: 'scheduled', nextChange: new Date(p.s), nextState: 'live' };
  if (p.open) return { state: 'live', ...none };
  const then = stateAt(p.e);
  return { state: 'live', nextChange: new Date(p.e), nextState: then.p || then.list.some((r) => r.mode === 'opening-hours') ? 'scheduled' : 'ended' };
}

// ---------- wording ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "12.30pm" for "12:30". */
export function fmtClock(hm) {
  const [h, m] = String(hm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
  return `${h % 12 || 12}${m ? '.' + String(m).padStart(2, '0') : ''}${h >= 12 ? 'pm' : 'am'}`;
}
/** "5 Jan 2027" for "2027-01-05". */
export function fmtDay(ymd) {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : '';
}
/** A schedule's Mode as the table shows it: "All day", "12pm to 2pm", "Store's opening hours". */
export function modeText(s) {
  if (s.mode === 'time-range' && s.timeRange) return `${fmtClock(s.timeRange.from)} to ${fmtClock(s.timeRange.to)}`;
  return (SCHEDULE_MODES.find((m) => m.id === s.mode) || { name: s.mode }).name;
}
const LONG = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export function repeatText(s) {
  if (s.repeat === 'weekly' && s.start && cleanDate(s.start.date)) return `Weekly on ${LONG[weekdayOf(s.start.date)]}`;
  return (SCHEDULE_REPEATS.find((r) => r.id === s.repeat) || { name: s.repeat }).name;
}
/** An instant on the store's clock: "Tue 5 Jan 2027, 12pm". */
export function fmtInstant(date, tz) {
  const w = new Date(wallMs(tzOf(tz), +date)), pad = (n) => String(n).padStart(2, '0');
  const ymd = `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`, day = weekdayOf(ymd);
  return `${day[0].toUpperCase()}${day.slice(1)} ${fmtDay(ymd)}, ${fmtClock(`${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`)}`;
}
