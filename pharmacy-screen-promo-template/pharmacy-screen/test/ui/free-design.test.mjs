// The free design of a local promo (js/free-design.js) drawn by the screen's render engine in Chromium, both ways up: what is
// on the screen and where, the colours, the highlights and the animations. The arithmetic behind it: test/free-design.test.mjs.
// Saved through the config API and played by promo=local-promo: test/ui/local-promo.test.mjs.
//   npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { png } = require('../../config-api/test/images.js');
const image = (w, h, rgb) => ({ url: `data:image/png;base64,${png(w, h, { rgb }).toString('base64')}`, width: w, height: h });
const PHOTO = image(400, 300, [208, 64, 111]), LOGO = image(300, 100, [94, 230, 176]);
const SIDES = ['portrait', 'landscape'];

let server, browser, page;
const open = async (o = {}) => {
  const p = await (await browser.newContext({ viewport: { width: 1920, height: 1920 }, ...o })).newPage();
  await p.goto(`http://127.0.0.1:${server.address().port}/pharmacy-screen.html?mockapi=1&device=TEST&promo=morning&scene=0&orientation=portrait`);
  await p.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  return p;
};
before(async () => {
  server = await serve(0);
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  page = await open();
});
after(async () => { await browser.close(); server.close(); });

const place = { zone: 'middle', side: 'centre', dx: 0, dy: 0, animation: 'none', speed: 0 };
const line = (id, kind, text, o = {}) => ({ id, kind, text, size: 'M', colour: 'auto', highlight: 'none', ...place, ...o });
const photo = (o = {}) => ({ imageId: 'p', ...PHOTO, fill: false, size: 65, front: false, ...place, zone: 'bottom', ...o });
const design = ({ background, lines = [], logo = {}, image: im = null, order } = {}) => ({
  layout: 'free', background: background || { type: 'colour', colours: ['#0f1050', '#2426c0'], movement: 'drift' }, lines,
  logo: { show: true, size: 'M', panel: 'auto', image: null, ...place, zone: 'top', ...logo }, image: im, order: order || ['logo', ...lines.map((l) => l.id), ...(im ? ['image'] : [])],
});
const words = (n) => 'Longer wording here '.repeat(20).slice(0, n).trim();

/** Draw it, held at each of `times` (ms into its entrance; none: as it ends), and read every element's box and look. */
const draw = (d, orientation, { times = null, store = {}, on = page } = {}) => on.evaluate(async ([design_, orientation_, store_, times_]) => {
  const [{ renderScene }, { ownPlay }, { auditScene }] = await Promise.all([import('./js/render.js'), import('./js/own-templates.js'), import('./js/fit-text.js')]);
  const el = document.getElementById('screen');
  document.getElementById('stage').style.transform = 'none';
  const s = { name: 'Bayside Dental', suburb: 'Brighton', tz: 'Australia/Melbourne', phone: '', state: 'VIC', storeCode: 'VIC-DN-001', sessions: [], special: [], tokens: {}, brand: { p: '#0f1050', a: '#5ee6b0' }, logo: null, ...store_ };
  const opts = { store: s, play: ownPlay({ name: 'x', design: design_ }), orientation: orientation_, scene: 0 };
  const first = renderScene(el, opts);
  await first.ready;
  const images = [...el.querySelectorAll('img')], root = el.firstElementChild;
  const r = renderScene(el, { ...opts, enter: !!times_ });
  await r.ready;
  const screen = el.getBoundingClientRect(), anims = el.getAnimations({ subtree: true });
  anims.forEach((a) => a.pause());
  const at = (x) => { const q = x.getBoundingClientRect(); return { l: q.left - screen.left, t: q.top - screen.top, r: q.right - screen.left, b: q.bottom - screen.top, w: q.width, h: q.height }; };
  /** How much of a typed line shows: the part of its box inside the window that opens. */
  const typed = (w) => { const a = at(w), b = at(w.firstElementChild), pad = parseFloat(getComputedStyle(w).paddingRight); return Math.max(0, Math.min(1, (Math.min(a.r - pad, b.r) - b.l) / b.w)); };
  const read = () => Object.fromEntries([...el.querySelectorAll('[data-el]')].map((x) => {
    const inner = x.dataset.el === 'logo' ? x.firstElementChild : x, c = getComputedStyle(inner);
    return [x.dataset.el, { ...at(inner), opacity: +c.opacity, still: c.transform === 'none', color: getComputedStyle(x).color, panel: c.backgroundColor, text: x.textContent, fs: parseFloat(getComputedStyle(x.querySelector('.fr-row') || x).fontSize),
      rows: [...x.querySelectorAll('.fr-row')].map((q) => ({ ...at(q), text: q.textContent, bg: getComputedStyle(q).backgroundColor })), typed: [...x.querySelectorAll('.fr-win')].map(typed) }];
  }));
  const out = (times_ || [null]).map((t) => { if (t !== null) anims.forEach((a) => { a.currentTime = t; }); return read(); });
  const ends = anims.filter((a) => a.effect.getComputedTiming().iterations === 1).map((a) => a.effect.getComputedTiming().endTime);
  const el2 = document.scrollingElement;
  return { out, fit: r.fit, problems: auditScene(el, r.G), kept: root === el.firstElementChild && images.every((x) => x.isConnected), scroll: [el2.scrollWidth <= innerWidth, el2.scrollHeight <= innerHeight],
    order: [...el.querySelectorAll('.fr > [data-el]')].map((x) => x.dataset.el), tags: el.querySelectorAll('.fr-text b, .fr-text script').length, count: anims.length, ends,
    props: [...new Set(anims.flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)).sort() };
}, [d, orientation, store, times]);
const size = (o) => (o === 'portrait' ? [1080, 1920] : [1920, 1080]);

test('six lines with the longest copy, a logo and an image: all of it fits, in whole words, both ways up', async () => {
  const lines = [line('a', 'heading', words(60)), line('b', 'heading', words(60), { size: 'L', highlight: '#ffcc00' }), line('c', 'subheading', words(100)), line('d', 'offer', words(30), { highlight: '#5ee6b0' }), line('e', 'smallPrint', words(160), { zone: 'bottom' }), line('f', 'smallPrint', words(160), { size: 'L', zone: 'bottom' })];
  for (const o of SIDES) for (const animation of ['none', 'typewriter']) {
    const d = design({ lines: lines.map((l) => ({ ...l, animation })), image: photo({ size: 100 }) }), r = await draw(d, o, { store: { logo: LOGO.url } }), [now] = r.out, [W, H] = size(o);
    assert.deepEqual([r.fit.ok, r.problems, r.kept], [true, [], true], o);
    const all = Object.entries(now);
    assert.equal(all.length, 8);
    for (const [id, x] of all) {
      assert.ok(x.l >= 0 && x.t >= 0 && x.r <= W && x.b <= H, `${o}: ${id} is on the screen`);
      for (const [other, y] of all) if (other !== id) assert.ok(x.r <= y.l + 1 || y.r <= x.l + 1 || x.b <= y.t + 1 || y.b <= x.t + 1, `${o}: ${id} over ${other}`);
    }
    for (const l of lines) assert.equal(now[l.id].rows.map((q) => q.text).join(' '), l.text, 'whole words, all of them');
  }
});

test('one unbroken 60-letter word is made smaller by itself, at every size and both ways up', async () => {
  const LONG = 'Pneumonoultramicroscopicsilicovolcanoconiosisantidisestablis';
  const fits = (now, o, what) => {
    const [W, H] = size(o), all = Object.entries(now);
    for (const [id, x] of all) {
      assert.ok(x.l >= 0 && x.t >= 0 && x.r <= W && x.b <= H, `${what}: ${id} is on the screen`);
      for (const [other, y] of all) if (other !== id) assert.ok(x.r <= y.l + 1 || y.r <= x.l + 1 || x.b <= y.t + 1 || y.b <= x.t + 1, `${what}: ${id} over ${other}`);
    }
  };
  for (const o of SIDES) {
    for (const s of ['S', 'M', 'L']) {
      const of = (heading) => draw(design({ lines: [line('a', 'heading', heading, { size: s }), line('b', 'subheading', 'Book today'), line('c', 'smallPrint', 'Terms apply')] }), o);
      const long = await of(LONG), short = await of('Hello'), [now] = long.out, [was] = short.out, what = `${o} ${s}`;
      assert.deepEqual([long.fit.k, long.fit.ok, long.problems], [1, true, []], what);
      assert.deepEqual([now.b.fs, now.c.fs], [69, 37], what);
      assert.deepEqual([was.b.fs, was.c.fs], [69, 37], what);
      assert.deepEqual(now.a.rows.map((q) => q.text), [LONG], `${what}: whole, on one line`);
      assert.ok(now.a.fs < was.a.fs && now.a.w <= size(o)[0] - 2 * 86 + 1, `${what}: within its room`);
      fits(now, o, what);
    }
    // The longest copy on six lines: the other lines are as large with the word as with a heading of ordinary words, or larger.
    const six = (heading) => draw(design({ lines: [line('a', 'heading', heading), line('b', 'subheading', words(100)), line('c', 'subheading', words(100)), line('d', 'offer', words(30)), line('e', 'smallPrint', words(160)), line('f', 'smallPrint', words(160))] }), o);
    const long = await six(LONG), full = await six(words(60));
    assert.deepEqual([long.fit.ok, long.problems], [true, []], o);
    for (const id of ['b', 'c', 'd', 'e', 'f']) assert.ok(long.out[0][id].fs >= full.out[0][id].fs, `${o}: ${id} ${long.out[0][id].fs} ${full.out[0][id].fs}`);
    fits(long.out[0], o, `${o}, six lines`);
    // With an image too, landscape has to make text smaller for height: to 60 per cent, with the word or without it.
    if (o === 'landscape') for (const heading of [LONG, words(60)]) {
      const lines = [line('a', 'heading', heading), line('b', 'subheading', words(100)), line('c', 'subheading', words(100)), line('d', 'offer', words(30)), line('e', 'smallPrint', words(160)), line('f', 'smallPrint', words(160))];
      const r = await draw(design({ lines, image: photo() }), o), [now] = r.out;
      assert.deepEqual([r.fit.k, r.fit.ok, r.problems, Math.round(now.b.fs), Math.round(now.c.fs), Math.round(now.e.fs)], [0.6, true, [], 41, 41, 22]);
      fits(now, o, `landscape with an image, ${heading.slice(0, 6)}`);
    }
  }
  const web = await draw(design({ lines: [line('a', 'heading', 'Hello'), line('b', 'subheading', 'www.baysidepharmacy.com.au/vaccinations'), line('c', 'smallPrint', 'Terms apply')] }), 'portrait');
  assert.deepEqual([web.fit.k, web.out[0].a.fs, web.out[0].c.fs, web.out[0].b.rows.length], [1, 140, 37, 1]);
});

test('a text background is as long as the words on each line, and grows with the typing', async () => {
  const text = 'Book your winter vaccinations today';
  for (const o of SIDES) {
    const l = line('a', 'heading', text, { size: 'L', highlight: '#5ee6b0', side: 'left' });
    const { out: [{ a }] } = await draw(design({ lines: [l] }), o);
    assert.ok(a.rows.length >= 2 && new Set(a.rows.map((q) => Math.round(q.w))).size > 1, `${o}: each line its own length`);
    assert.ok(a.rows.every((q) => q.bg === 'rgb(94, 230, 176)' && Math.abs(q.l - a.l) < 1));
    a.rows.reduce((p, q) => { assert.ok(Math.abs(q.t - p.b) < 1, 'no gap between the lines'); return q; });
    assert.equal(a.color, 'rgb(20, 32, 43)', 'dark on its own light background');
    // Typed: nothing, no empty block, before it starts; then more and more; and letters never move.
    const r = await draw(design({ lines: [{ ...l, animation: 'typewriter' }] }), o, { times: [0, 199, 600, 1000, 2000] }), shown = r.out.map((x) => x.a.typed.reduce((n, v) => n + v, 0));
    assert.deepEqual([shown[0], shown[1]], [0, 0]);
    assert.ok(shown[2] > 0 && shown[2] < shown[3] && shown[3] < shown[4] && Math.abs(shown[4] - a.rows.length) < 0.01, `${o}: ${shown}`);
    for (const x of r.out) x.a.rows.forEach((q, i) => assert.ok(Math.abs(q.l - a.rows[i].l) < 1.5 && Math.abs(q.t - a.rows[i].t) < 1, `${o}: ${q.l} ${a.rows[i].l}`));
  }
});

test('one after another from the top, still by 4.5 seconds at the slowest, with transform and opacity only', async () => {
  for (const o of SIDES) for (const animation of ['fade', 'slide', 'pop', 'typewriter']) for (const speed of [-100, 0]) {
    const anim = { animation, speed }, other = { animation: animation === 'typewriter' ? 'fade' : animation, speed };
    const d = design({ lines: [line('a', 'heading', words(60), anim), line('b', 'subheading', words(100), anim), line('c', 'smallPrint', words(160), anim)], logo: other, image: photo(other) });
    const r = await draw(d, o, { times: [0, 4500, 7900], store: { logo: LOGO.url } }), what = `${o} ${animation} ${speed}`;
    const on = (x) => (x.typed.length ? x.typed.reduce((n, v) => n + v, 0) / x.typed.length : x.opacity);
    assert.ok(Object.values(r.out[0]).every((x) => on(x) === 0), `${what}: nothing at the start`);
    for (const late of [r.out[1], r.out[2]]) for (const [id, x] of Object.entries(late)) assert.ok(on(x) > 0.999 && (x.typed.length || x.still), `${what}: ${id} ${on(x)}`);
    if (speed) assert.ok(Math.max(...r.ends) > 4400, `${what}: as slow as it can be`);
    assert.deepEqual([r.props, r.kept, r.problems], [['opacity', 'transform'], true, []], what);
  }
  // Order: the logo on top is first, then the lines, then the image at the bottom.
  const f = { animation: 'fade' }, d = design({ lines: [line('a', 'heading', 'Hi', f), line('b', 'offer', 'Yo', f)], logo: f, image: photo(f) });
  const { out: [t] } = await draw(d, 'portrait', { times: [700], store: { logo: LOGO.url } });
  assert.ok(t.logo.opacity > t.a.opacity && t.a.opacity > t.b.opacity && t.image.opacity === 0);
});

test('a large image is cropped at the edge, with at least half of it left and nothing to scroll', async () => {
  for (const o of SIDES) {
    const { out: [{ image: x }], scroll, problems } = await draw(design({ lines: [line('a', 'heading', 'Hello')], image: photo({ size: 250, dx: 1900 }) }), o), [W, H] = size(o);
    assert.ok(x.r > W && x.b > H, `${o}: over the edges`);
    const seen = (Math.min(W, x.r) - Math.max(0, x.l)) / Math.min(W, x.w) * ((Math.min(H, x.b) - Math.max(0, x.t)) / Math.min(H, x.h));
    assert.ok(seen >= 0.499 && Math.abs(x.w / x.h - 4 / 3) < 0.01, `${o}: ${seen}`);
    assert.deepEqual([scroll, problems], [[true, true], []]);
  }
});

test('an image that fills the screen covers it, behind the copy or in front of it', async () => {
  for (const o of SIDES) for (const front of [false, true]) {
    const { out: [now], order } = await draw(design({ lines: [line('a', 'heading', 'Hello')], logo: { show: false }, image: photo({ fill: true, size: 100, dx: 300, front }) }), o), [W, H] = size(o);
    assert.ok(now.image.l <= 0.5 && now.image.t <= 0.5 && now.image.r >= W - 0.5 && now.image.b >= H - 0.5, o);
    assert.deepEqual(order, front ? ['a', 'image'] : ['image', 'a']);
  }
});

test('on a white background the text is dark and the store logo has a panel in the primary colour', async () => {
  const white = { type: 'colour', colours: ['#ffffff'] }, lines = [line('a', 'heading', 'Hello')], store = { logo: LOGO.url };
  for (const o of SIDES) {
    const look = async (d) => { const { out: [x] } = await draw(design({ lines, ...d }), o, { store }); return [x.a.color, x.logo.panel]; };
    const none = 'rgba(0, 0, 0, 0)';
    assert.deepEqual(await look({ background: white }), ['rgb(20, 32, 43)', 'rgb(15, 16, 80)']);
    assert.deepEqual(await look({}), ['rgb(255, 255, 255)', none]);
    assert.deepEqual(await look({ background: white, logo: { panel: 'off' } }), ['rgb(20, 32, 43)', none]);
    assert.deepEqual(await look({ background: white, logo: { image: LOGO } }), ['rgb(20, 32, 43)', none], 'its own logo: no panel unless asked');
    assert.deepEqual(await look({ logo: { image: LOGO, panel: 'on' } }), ['rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
    assert.deepEqual((await look({ background: { type: 'image', image: PHOTO, darken: 40 } }))[0], 'rgb(255, 255, 255)');
  }
  // The store logo hugs its picture, and one moved by hand stops 22 pixels from the edge.
  const { out: [x] } = await draw(design({ lines, logo: { dx: 1900 } }), 'portrait', { store });
  assert.ok(Math.abs(x.logo.r - 1058) < 1.5 && Math.abs(x.logo.w - 714) < 1.5, JSON.stringify(x.logo));
  // With no logo to show there is no room kept for one; a preview says where it goes.
  assert.equal((await draw(design({ lines }), 'portrait')).out[0].logo, undefined);
  assert.equal((await draw(design({ lines }), 'portrait', { store: { asWritten: ['Suburb'] } })).out[0].logo.text, 'Pharmacy logo');
});

test('copy is plain text with its tokens filled; a line with nothing left to show takes no room', async () => {
  const lines = [line('a', 'heading', 'Hi, ${Suburb}'), line('b', 'offer', '<b>10%</b> & <script>x</script>'.slice(0, 30)), line('c', 'smallPrint', '${Nope}')];
  const { out: [x], tags } = await draw(design({ lines }), 'portrait');
  assert.deepEqual([x.a.rows.map((q) => q.text).join(' '), x.b.rows.map((q) => q.text).join(' '), x.c, tags], ['Hi, Brighton', '<b>10%</b> & <script>x</script'.slice(0, 30), undefined, 0]);
  assert.equal((await draw(design({ lines }), 'portrait', { store: { suburb: '' } })).out[0].a.text, 'Hi');
});

test('colours move by transform and opacity, and go on after the copy is in; with reduced motion everything simply shows', async () => {
  const still = await open({ reducedMotion: 'reduce' });
  for (const [movement, count] of [['still', 0], ['drift', 1], ['blend', 1], ['glow', 2]]) {
    const d = design({ background: { type: 'colour', colours: ['#0b5f63', '#22a99a'], movement }, lines: [line('a', 'heading', 'Hello', { animation: 'typewriter' })] });
    const r = await draw(d, 'portrait');
    assert.deepEqual([r.count, r.ends.length], [count, 0], movement);
    const calm = await draw(d, 'portrait', { times: [0], on: still });
    assert.deepEqual([calm.count, calm.out[0].a.typed], [0, [1]], `${movement}, reduced motion`);
  }
  await still.context().close();
});

test('Download MP4 films a free design for its 8 seconds', async () => {
  const film = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
  await film.addInitScript((d) => { window.pharmacyScreenTemplate = { id: 'f', name: 'Free', design: d }; }, design({ lines: [line('a', 'heading', 'Winter is here', { animation: 'typewriter' })], image: photo() }));
  await film.goto(`http://127.0.0.1:${server.address().port}/pharmacy-screen.html?mockapi=1&device=TEST&capture=1`);
  await film.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  await film.evaluate(() => window.pharmacyScreen.settled());
  assert.equal(await film.evaluate(() => window.pharmacyScreen.capture()), 8);
  assert.match(await film.textContent('#screen'), /Winter/);
  await film.context().close();
});
