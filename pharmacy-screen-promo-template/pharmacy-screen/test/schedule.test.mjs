// The shared schedule evaluator (js/schedule.js): modes, repeats, overnight, daylight saving, special hours, several
// schedules, and the next change. docs/SCHEDULE-CONTRACT.md → "Evaluation" has the same rules in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSchedules, storeInstant, modeText, repeatText, fmtInstant } from '../js/schedule.js';
import { parseOpeningHours, parseSpecialHours } from '../js/hours.js';

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
const TZ = 'Australia/Melbourne';
const store = {
  tz: TZ,
  sessions: parseOpeningHours(DAYS.map((d) => ({ open_day: d, open_time: '08:30:00', close_day: d, close_time: '18:00:00', is_active: true }))),
  special: parseSpecialHours([{ name: 'Cup Day', date: '2026-11-03', open: false }, { name: 'Late night', date: '2026-11-05', open: true, openTime: '10:00', closeTime: '21:00' }]),
};
const sch = (o = {}) => ({ id: 's', name: 'S', mode: 'all-day', timeRange: null, start: { date: '2026-10-01', time: '00:00' }, end: { date: '2027-12-31', time: '23:59' }, repeat: 'daily', ...o });
const lunch = sch({ mode: 'time-range', timeRange: { from: '12:00', to: '14:00' }, repeat: 'weekdays' });
const at = (ymd, hm, edge) => { const [h, m] = hm.split(':').map(Number); return new Date(storeInstant(TZ, ymd, h * 60 + m, edge)); };
const run = (list, ymd, hm, opts) => evaluateSchedules([].concat(list), store, at(ymd, hm), opts);
const local = (d) => d && fmtInstant(d, TZ);

test('weekday 12:00 to 14:00: live at 12:30 on a Tuesday, scheduled at 11:00, not live on Sunday', () => {
  const live = run(lunch, '2026-11-10', '12:30');
  assert.equal(live.state, 'live');
  assert.equal(local(live.nextChange), 'Tue 10 Nov 2026, 2pm');
  assert.equal(live.nextState, 'scheduled');
  const before = run(lunch, '2026-11-10', '11:00');
  assert.deepEqual([before.state, local(before.nextChange), before.nextState], ['scheduled', 'Tue 10 Nov 2026, 12pm', 'live']);
  const sunday = run(lunch, '2026-11-15', '12:30');
  assert.deepEqual([sunday.state, local(sunday.nextChange)], ['scheduled', 'Mon 16 Nov 2026, 12pm']);
  // The end is exclusive, the start inclusive.
  assert.equal(run(lunch, '2026-11-10', '12:00').state, 'live');
  assert.equal(run(lunch, '2026-11-10', '14:00').state, 'scheduled');
});

test('the same instant is judged on the store\'s clock, not the player\'s', () => {
  const t = at('2026-11-10', '12:30');
  assert.equal(evaluateSchedules([lunch], { ...store, tz: 'Australia/Perth' }, t).state, 'scheduled');
  assert.equal(evaluateSchedules([lunch], { ...store, tz: 'AUS Eastern Standard Time' }, t).state, 'live');
});

test('opening hours: weekly hours, a special closed day, special times, and none known', () => {
  const s = sch({ mode: 'opening-hours' });
  assert.equal(run(s, '2026-11-10', '09:00').state, 'live');
  assert.equal(local(run(s, '2026-11-10', '09:00').nextChange), 'Tue 10 Nov 2026, 6pm');
  const early = run(s, '2026-11-10', '08:00');
  assert.deepEqual([early.state, local(early.nextChange)], ['scheduled', 'Tue 10 Nov 2026, 8.30am']);
  const closed = run(s, '2026-11-03', '12:00'); // a Tuesday the store marked closed
  assert.deepEqual([closed.state, local(closed.nextChange)], ['scheduled', 'Wed 4 Nov 2026, 8.30am']);
  assert.equal(run(s, '2026-11-05', '09:00').state, 'scheduled');
  assert.equal(run(s, '2026-11-05', '20:00').state, 'live');
  assert.deepEqual(evaluateSchedules([s], { tz: TZ, sessions: [], special: [] }, at('2026-11-10', '12:00')), { state: 'scheduled', nextChange: null, nextState: null, reason: 'no-opening-hours' });
});

test('opening hours past midnight: weekly hours stop at midnight before a special day', () => {
  const late = { tz: TZ, sessions: parseOpeningHours([{ open_day: 'MONDAY', open_time: '18:00', close_day: 'TUESDAY', close_time: '02:00', is_active: true }]), special: [] };
  const s = sch({ mode: 'opening-hours' });
  assert.equal(evaluateSchedules([s], late, at('2026-11-10', '01:00')).state, 'live');
  assert.equal(evaluateSchedules([s], { ...late, special: store.special }, at('2026-11-03', '01:00')).state, 'scheduled');
});

test('overnight: the session belongs to the day it opens', () => {
  const night = sch({ mode: 'time-range', timeRange: { from: '22:00', to: '02:00' }, repeat: 'weekdays' });
  assert.equal(run(night, '2026-11-13', '23:00').state, 'live'); // Friday
  const sat = run(night, '2026-11-14', '01:00'); // Friday's session, on Saturday
  assert.deepEqual([sat.state, local(sat.nextChange)], ['live', 'Sat 14 Nov 2026, 2am']);
  assert.equal(run(night, '2026-11-14', '23:00').state, 'scheduled');
  assert.equal(run(night, '2026-11-16', '01:00').state, 'scheduled'); // Sunday opens none
  // Nothing opens before the start date, and the end cuts a running session.
  const edge = { ...night, repeat: 'daily', start: { date: '2026-11-10', time: '00:00' }, end: { date: '2026-11-12', time: '01:00' } };
  assert.equal(run(edge, '2026-11-10', '00:30').state, 'scheduled');
  assert.deepEqual([run(edge, '2026-11-12', '00:30').state, run(edge, '2026-11-12', '00:30').nextState], ['live', 'ended']);
  assert.equal(run(edge, '2026-11-12', '01:00').state, 'ended');
});

test('daylight saving starts (4 Oct 2026, 2am -> 3am): a skipped time is the moment the clocks change', () => {
  const change = Date.UTC(2026, 9, 3, 16);
  assert.equal(storeInstant(TZ, '2026-10-04', 150), change);
  assert.equal(storeInstant(TZ, '2026-10-04', 180), change);
  const s = sch({ mode: 'time-range', timeRange: { from: '01:00', to: '02:30' }, start: { date: '2026-10-04', time: '00:00' } });
  assert.equal(evaluateSchedules([s], store, change - 1).state, 'live');
  assert.equal(+evaluateSchedules([s], store, change - 1).nextChange, change);
  assert.equal(evaluateSchedules([s], store, change).state, 'scheduled');
  // 22:00 to 06:00 across the change is seven hours, and still ends at 6am.
  const night = sch({ mode: 'time-range', timeRange: { from: '22:00', to: '06:00' } });
  const r = run(night, '2026-10-03', '22:00');
  assert.equal(local(r.nextChange), 'Sun 4 Oct 2026, 6am');
  assert.equal((r.nextChange - at('2026-10-03', '22:00')) / 3600000, 7);
});

test('daylight saving ends (4 Apr 2027, 3am -> 2am): the repeated hour is never cut short', () => {
  const second = Date.UTC(2027, 3, 3, 16, 30); // 2.30am the second time
  assert.equal(storeInstant(TZ, '2027-04-04', 150, 'start'), second - 3600000);
  assert.equal(storeInstant(TZ, '2027-04-04', 150, 'end'), second);
  const s = sch({ mode: 'time-range', timeRange: { from: '01:00', to: '02:30' } });
  assert.equal(evaluateSchedules([s], store, second - 1800000).state, 'live');
  assert.equal(+evaluateSchedules([s], store, second - 1800000).nextChange, second);
  // The next day's lunch is at 12 on the clock, not an hour out.
  assert.equal(local(run(lunch, '2027-04-04', '12:30').nextChange), 'Mon 5 Apr 2027, 12pm');
});

test('two schedules: live when either matches, and touching sessions are one period', () => {
  const morning = sch({ mode: 'time-range', timeRange: { from: '09:00', to: '12:00' } });
  assert.equal(run([lunch, morning], '2026-11-10', '10:00').state, 'live');
  assert.equal(local(run([lunch, morning], '2026-11-10', '10:00').nextChange), 'Tue 10 Nov 2026, 2pm');
  assert.equal(run([lunch, morning], '2026-11-15', '10:00').state, 'live');
  assert.equal(run([lunch, morning], '2026-11-15', '12:30').state, 'scheduled');
});

test('no schedule and activated: live continuously; not activated: off, whatever the schedules say', () => {
  assert.deepEqual(run([], '2026-11-10', '03:00'), { state: 'live', nextChange: null, nextState: null });
  assert.deepEqual(run([], '2026-11-10', '03:00', { activated: false }), { state: 'off', nextChange: null, nextState: null });
  assert.equal(run(lunch, '2026-11-10', '12:30', { activated: false }).state, 'off');
});

test('repeat options, all day, and before and after the whole schedule', () => {
  const window = { start: { date: '2026-11-10', time: '09:00' }, end: { date: '2026-11-24', time: '17:00' } };
  const all = sch({ ...window, repeat: 'none' });
  assert.deepEqual([run(all, '2026-11-01', '09:00').state, local(run(all, '2026-11-01', '09:00').nextChange)], ['scheduled', 'Tue 10 Nov 2026, 9am']);
  assert.deepEqual([run(all, '2026-11-14', '03:00').state, local(run(all, '2026-11-14', '03:00').nextChange), run(all, '2026-11-14', '03:00').nextState], ['live', 'Tue 24 Nov 2026, 5pm', 'ended']);
  assert.equal(run(all, '2026-11-24', '17:00').state, 'ended');
  const weekly = sch({ ...window, repeat: 'weekly' });
  assert.deepEqual(['2026-11-10', '2026-11-11', '2026-11-17', '2026-11-24'].map((d) => run(weekly, d, '10:00').state), ['live', 'scheduled', 'live', 'live']);
  const weekend = sch({ ...window, repeat: 'weekends' });
  assert.deepEqual([run(weekend, '2026-11-13', '12:00').state, local(run(weekend, '2026-11-14', '12:00').nextChange)], ['scheduled', 'Mon 16 Nov 2026, 12am']);
  const once = sch({ ...window, mode: 'time-range', timeRange: { from: '12:00', to: '14:00' }, repeat: 'none' });
  assert.equal(run(once, '2026-11-10', '13:00').state, 'live');
  assert.equal(run(once, '2026-11-11', '13:00').state, 'ended');
});

test('23:59 is the end of the day, with no gap at midnight', () => {
  const s = sch({ mode: 'time-range', timeRange: { from: '00:00', to: '23:59' }, end: { date: '2026-11-20', time: '23:59' } });
  const r = evaluateSchedules([s], store, +at('2026-11-10', '23:59') + 30000);
  assert.deepEqual([r.state, local(r.nextChange)], ['live', 'Sat 21 Nov 2026, 12am']);
});

test('a schedule it cannot read never plays', () => {
  assert.equal(run(sch({ mode: 'lunar' }), '2026-11-10', '12:30').state, 'ended');
  assert.equal(run([sch({ mode: 'lunar' }), lunch], '2026-11-10', '12:30').state, 'live');
});

test('wording', () => {
  assert.equal(modeText(lunch), '12pm to 2pm');
  assert.equal(modeText(sch({ mode: 'opening-hours' })), "Store's opening hours");
  assert.equal(repeatText(sch({ repeat: 'weekly', start: { date: '2026-11-10', time: '00:00' } })), 'Weekly on Tuesday');
});
