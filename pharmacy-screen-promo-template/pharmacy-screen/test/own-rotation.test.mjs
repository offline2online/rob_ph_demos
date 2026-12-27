// Whose turn it is on promo=own (js/own-rotation.js): fair, across page loads, by orientation and schedule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownFor, ownLive, nextOwn, playedNow, ownTurns, ownImage } from '../js/own-rotation.js';
import { fromPublishedConfig } from '../js/live-data.js';
import { templateUrl, playbackSeconds, promoIdError } from '../admin/js/model.js';

const T = (id, over = {}) => ({ id, orientations: ['portrait', 'landscape'], design: { layout: 'full-image', images: {} }, ...over });
const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, v); }, m }; };
/** `n` plays, each a page load of its own: what the player does. */
function plays(n, list, storage, { orientation = 'portrait', random } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const own = typeof list === 'function' ? list(i) : list, turns = ownTurns(storage, 'D1', orientation);
    const t = nextOwn(ownLive(own, orientation, { tz: 'Australia/Melbourne' }, Date.UTC(2026, 11, 28)), turns.list, random);
    out.push(t ? t.id : null);
    if (t) turns.save(playedNow(turns.list, t.id, own));
  }
  return out.join('');
}

test('every live template has its turn, in the order launched, and the turn survives a page load', () => {
  assert.equal(plays(7, [T('a'), T('b'), T('c')], memory()), 'abcabca');
  assert.equal(plays(3, [T('a')], memory()), 'aaa');
  assert.equal(plays(1, [], memory()), '');
});

test('one launched, taken off or back in its schedule takes its place; the others keep their order', () => {
  const a = T('a'), b = T('b'), c = T('c');
  assert.equal(plays(8, (i) => (i < 3 ? [a, b] : i < 6 ? [a, b, c] : [b, c]), memory()), 'abacbabc'.slice(0, 5) + 'a' + 'cb');
});

test('only its orientations, only inside its schedules; one the screen cannot read never plays', () => {
  const day = (from, to) => [{ id: 's', mode: 'all-day', timeRange: null, start: { date: from, time: '00:00' }, end: { date: to, time: '23:59' }, repeat: 'daily' }];
  const own = [T('p', { orientations: ['portrait'] }), T('now', { schedules: day('2026-12-01', '2026-12-31') }), T('later', { schedules: day('2027-01-01', '2027-01-31') }), T('over', { schedules: day('2026-01-01', '2026-01-31') }), null, {}, { id: 'x' }];
  const live = (o, at = Date.UTC(2026, 11, 28)) => ownLive(own, o, { tz: 'Australia/Melbourne' }, at).map((t) => t.id);
  assert.deepEqual(live('portrait'), ['p', 'now']);
  assert.deepEqual(live('landscape'), ['now']);
  assert.deepEqual(live('landscape', Date.UTC(2027, 0, 10)), ['later']);
  assert.deepEqual(ownFor(own, 'portrait').map((t) => t.id), ['p', 'now', 'later', 'over'], 'their images are kept ahead of time');
  assert.deepEqual(ownFor(undefined, 'portrait'), []);
});

test('portrait and landscape take their turns separately; a device that cannot remember still varies them', () => {
  const s = memory();
  assert.equal(plays(1, [T('a'), T('b')], s), 'a');
  assert.equal(plays(1, [T('a'), T('b')], s, { orientation: 'landscape' }), 'a');
  assert.equal(plays(1, [T('a'), T('b')], s), 'b');
  let n = 0;
  const random = () => [0.1, 0.9, 0.6, 0.2][n++];
  const full = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } };
  assert.equal(plays(2, [T('a'), T('b')], full, { random }) + plays(2, [T('a'), T('b')], null, { random }), 'abba');
  const bad = memory();
  bad.setItem('pharmacy-screen:own:portrait:D1', '{oops');
  assert.equal(plays(2, [T('a'), T('b')], bad), 'ab', 'unreadable turns start again');
});

test('the image it shows, the published config, and the campaign the administrator sets up once', () => {
  const p = { url: 'https://x/p.png' }, l = { url: 'https://x/l.png' };
  assert.equal(ownImage(T('a', { design: { images: { portrait: p, landscape: l } } }), 'landscape'), l.url);
  assert.equal(ownImage(T('a', { design: { images: { portrait: p, landscape: null } } }), 'landscape'), p.url);
  assert.equal(ownImage(T('a'), 'portrait'), '');
  assert.deepEqual(fromPublishedConfig({ storeCode: 'X', promotions: {}, own: [T('a')] }).own, [T('a')]);
  assert.equal('own' in fromPublishedConfig({ storeCode: 'X', promotions: {} }), false);
  assert.equal(templateUrl('https://s/pharmacy-screen.html', 'own', 'landscape'), 'https://s/pharmacy-screen.html?device=${UniqueDeviceID}&promo=own&orientation=landscape');
  assert.equal(playbackSeconds(10), 11);
  assert.match(promoIdError('own', []), /locations make themselves/);
});
