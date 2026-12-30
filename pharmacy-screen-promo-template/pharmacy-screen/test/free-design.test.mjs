// The free design of a local promo (js/free-design.js): where everything goes, the line breaks, the colours and the timing,
// worked out with no browser. Drawn in Chromium in test/ui/free-design.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { FREE, FREE_BY, breakLines, contrast, inkOn, inkOf, layoutFree, freeTiming, freeSeconds, freeStack } from '../js/free-design.js';
import { ownPlay, ownImageUrls, OWN_SECONDS } from '../js/own-templates.js';
import { sequence } from '../js/render.js';

const API = createRequire(import.meta.url)('../config-api/src/own-templates.js');
const place = { zone: 'middle', side: 'centre', dx: 0, dy: 0, animation: 'fade', speed: 0 };
const line = (id, kind, o = {}) => ({ id, kind, text: '', size: 'M', colour: 'auto', highlight: 'none', ...place, ...o });
const logoOf = (o = {}) => ({ show: true, size: 'M', panel: 'auto', image: null, ...place, zone: 'top', ...o });
const imageOf = (o = {}) => ({ url: 'x', width: 800, height: 600, fill: false, size: 65, front: false, ...place, zone: 'bottom', ...o });
const design = ({ lines = [], logo = logoOf(), image = null, order } = {}) => ({ background: { type: 'colour', colours: ['#000000'] }, lines, logo, image, order: order || ['logo', ...lines.map((l) => l.id), ...(image ? ['image'] : [])] });
/** Every letter half as wide as it is high. */
const measure = (weight, text) => text.length * 0.5;
const at = (d, words, land, logo = { own: false, aspect: 2, panel: false }) => layoutFree(d, { land, texts: new Map(Object.entries(words)), logo, measure });
const box = (r, id) => r.items.find((x) => x.id === id);
const words = (n) => 'Longer wording here '.repeat(20).slice(0, n).trim();
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1.5, `${m}: ${a} is not ${b}`);

test('the config API and the screen allow the same things', () => {
  assert.deepEqual({ ...API.FREE }, FREE);
  assert.deepEqual(FREE.lineAnimations, [...API.EFFECTS]);
});

test('lines are as few as fit and as even as they can be, and no word is split', () => {
  const of = (text, max) => { const w = text.split(' '); return breakLines(w.map((x) => x.length), 1, max).map(([a, b]) => w.slice(a, b).join(' ')); };
  assert.deepEqual(of('aaaa bbbb cccc d', 14), ['aaaa bbbb', 'cccc d']);
  assert.deepEqual(of('one two', 20), ['one two']);
  assert.deepEqual(of('a immunisations b', 5), ['a', 'immunisations', 'b'], 'a word wider than the room has a line of its own');
  for (let i = 0; i < 200; i++) {
    const text = Array.from({ length: 1 + (i % 12) }, (_, j) => 'x'.repeat(1 + ((i * 7 + j * 5) % 9))).join(' '), max = 9 + (i % 20), rows = of(text, max);
    assert.equal(rows.join(' '), text);
    assert.ok(rows.every((r) => r.length <= max), `${rows}`);
  }
});

test('elements stack by zone, then in the one order, and make room for each other', () => {
  const lines = [line('h', 'heading'), line('o', 'offer', { highlight: '#ffcc00' })], w = { h: 'Winter vaccinations', o: 'Save 20%' };
  const all = design({ lines, logo: logoOf({ zone: 'middle' }), image: imageOf({ zone: 'middle' }), order: ['image', 'h', 'logo', 'o'] });
  for (const land of [false, true]) {
    const r = at(all, w, land);
    assert.deepEqual(r.items.map((x) => x.id), ['image', 'h', 'logo', 'o']);
    r.items.reduce((a, b) => { assert.ok(b.y >= a.y + a.h, `${b.id} below ${a.id}`); return b; });
  }
  // The zone comes first, whatever the order says; a hidden logo, a line with nothing to show and no image take no room.
  assert.deepEqual(freeStack(design({ lines: [line('a', 'offer', { zone: 'bottom' }), line('b', 'offer', { zone: 'top' }), line('c', 'offer')] }), new Map([['a', 'x'], ['b', 'x']]), false).map((x) => x.id), ['b', 'a']);
});

test('the middle stays in the middle while there is room, and the sides are kept', () => {
  const one = at(design({ lines: [line('h', 'heading'), line('s', 'smallPrint', { zone: 'bottom', side: 'right' })], logo: logoOf({ side: 'left' }) }), { h: 'Hello', s: 'Terms' }, false);
  near(box(one, 'h').y + box(one, 'h').h / 2, 960, 'middle');
  assert.equal(box(one, 'logo').x, 86);
  assert.equal(box(one, 's').x + box(one, 's').w, 1080 - 86);
  assert.equal(box(one, 's').y + box(one, 's').h, 1920 - 86);
  // The approved sizes.
  assert.deepEqual([box(one, 'h').fs, box(one, 's').fs, box(one, 'logo').h, box(one, 'h').lh], [140, 37, 238, 151]);
  assert.equal(box(at(design({ lines: [line('h', 'heading', { size: 'L' })] }), { h: 'Hi' }, false), 'h').fs, 175);
});

test('whatever is in it, in both orientations: nothing overlaps, no word is cut and all of it is on the screen', () => {
  const kinds = Object.keys(FREE.kinds);
  let shrunk = 0;
  for (let i = 0; i < 600; i++) {
    const pick = (list, n) => list[Math.floor(i / n) % list.length], land = i % 2 === 1, lines = [], w = {};
    for (let j = 0; j < i % 7; j++) {
      const kind = kinds[(i + j) % 4], id = `l${j}`;
      lines.push(line(id, kind, { size: pick(FREE.sizes, j + 1), zone: FREE.zones[(i + j * 2) % 3], side: FREE.sides[(i + j) % 3], highlight: j % 2 ? '#ffffff' : 'none' }));
      w[id] = i % 11 === 0 ? 'W'.repeat(FREE.kinds[kind]) : words(FREE.kinds[kind]);
    }
    const ratio = [[800, 600], [400, 1600], [3000, 300]][i % 3];
    const image = i % 5 ? imageOf({ width: ratio[0], height: ratio[1], size: [15, 65, 100][i % 3], zone: pick(FREE.zones, 3), side: pick(FREE.sides, 5) }) : null;
    const d = design({ lines, image, logo: logoOf({ size: pick(FREE.sizes, 2), zone: pick(FREE.zones, 7), side: pick(FREE.sides, 4) }) });
    const r = at(d, w, land, { own: i % 3 === 0, aspect: 2.4, panel: i % 4 === 0 }), [W, H] = land ? [1920, 1080] : [1080, 1920], what = `design ${i} ${JSON.stringify([r.k, r.image, r.all])}`;
    assert.equal(r.ok, true, what);
    if (r.k < 1) shrunk++;
    for (const x of r.items) {
      assert.ok(x.x >= -1 && x.y >= -1 && x.x + x.w <= W + 1 && x.y + x.h <= H + 1, `${what}: ${x.id} is on the screen`);
      if (x.lines) { assert.equal(x.lines.map((l) => l.text).join(' '), w[x.id]); for (const l of x.lines) assert.ok(l.w <= (land ? 1748 : 908) + 1); }
    }
    for (const a of r.items) for (const b of r.items) if (a !== b) assert.ok(a.x + a.w <= b.x + 2 || b.x + b.w <= a.x + 2 || a.y + a.h <= b.y + 2 || b.y + b.h <= a.y + 2, `${what}: ${a.id} over ${b.id}`);
  }
  assert.ok(shrunk > 100);
});

test('text is made smaller first, then the image', () => {
  const lines = [line('h', 'heading', { size: 'L' }), line('s', 'subheading')];
  const some = at(design({ lines, image: imageOf({ size: 100 }) }), { h: words(60), s: words(100) }, false);
  assert.ok(some.k < 1 && some.image === 1);
});

test('a word wider than its line makes only that line smaller, at every size and both ways up', () => {
  const LONG = 'Pneumonoultramicroscopicsilicovolcanoconiosisantidisestablis';
  assert.equal(LONG.length, 60);
  for (const land of [false, true]) {
    const room = land ? 1748 : 908;
    for (const size of FREE.sizes) for (const highlight of ['none', '#ffcc00']) {
      const what = `${size} ${highlight} ${land ? 'landscape' : 'portrait'}`;
      const d = design({ lines: [line('h', 'heading', { size, highlight }), line('s', 'subheading'), line('p', 'smallPrint')] });
      const long = at(d, { h: LONG, s: 'Book today', p: 'Terms apply' }, land), short = at(d, { h: 'Hello', s: 'Book today', p: 'Terms apply' }, land), h = box(long, 'h');
      assert.deepEqual([long.k, long.image, long.all, box(long, 's').fs, box(long, 'p').fs], [1, 1, 1, 69, 37], what);
      assert.deepEqual([box(short, 's').fs, box(short, 'p').fs], [69, 37], what);
      assert.deepEqual(h.lines.map((l) => l.text), [LONG], what);
      assert.ok(h.w <= room && h.w > room - 3 && h.fs < box(short, 'h').fs, `${what}: as large as the line allows, ${h.w}`);
    }
    // A web address in one line; the others keep their size.
    const web = at(design({ lines: [line('h', 'heading'), line('s', 'subheading'), line('p', 'smallPrint')] }), { h: 'Hello', s: 'www.baysidepharmacy.com.au/vaccinations', p: 'Terms' }, land);
    assert.deepEqual([web.k, box(web, 'h').fs, box(web, 'p').fs, box(web, 's').lines.length], [1, 140, 37, 1]);
    // Too tall as well: the others are made smaller only as much as the height takes, never because of the word.
    const six = [line('h', 'heading'), line('a', 'subheading'), line('b', 'subheading'), line('c', 'offer'), line('p', 'smallPrint'), line('q', 'smallPrint')];
    const copy = { a: words(100), b: words(100), c: words(30), p: words(160), q: words(160) };
    const full = at(design({ lines: six }), { ...copy, h: words(60) }, land), one = at(design({ lines: six }), { ...copy, h: LONG }, land);
    assert.ok(one.k >= full.k && one.ok, `${one.k} ${full.k}`);
    assert.equal(box(one, 'h').lines.length, 1);
  }
});

test('the image: its size, past 100 per cent, moved off the edge, and filling the screen', () => {
  const of = (image, land = false) => box(at(design({ image: imageOf(image), logo: logoOf({ show: false }) }), {}, land, null), 'image');
  near(of({ size: 100, width: 500, height: 1000 }).h, 972, 'as high as it gets');
  near(of({ size: 100, width: 1000, height: 1000 }).w, 907, 'as wide as it gets');
  near(of({ size: 100 }, true).h, 389, 'landscape, centre');
  const side = of({ size: 100, side: 'left' }, true);
  assert.deepEqual([side.x, side.w], [86, 768]);
  // Past 100 per cent it grows from the middle of the room it had at 100.
  const a = of({ size: 100 }), b = of({ size: 250 });
  near(b.w, a.w * 2.5, '250 per cent'); near(b.x + b.w / 2, a.x + a.w / 2, 'the middle stays');
  // At least half of it, or of what can show of it, stays on the screen, in the corners too.
  const seen = (r, W, H) => ((Math.min(W, r.x + r.w) - Math.max(0, r.x)) / Math.min(r.w, W)) * ((Math.min(H, r.y + r.h) - Math.max(0, r.y)) / Math.min(r.h, H));
  for (const land of [false, true]) for (const size of [15, 65, 100, 250, 400]) for (const dx of [-1920, 0, 700, 1920]) for (const dy of [-1920, 0, 1920]) {
    const r = of({ size, dx, dy }, land), share = seen(r, ...(land ? [1920, 1080] : [1080, 1920]));
    assert.ok(share >= 0.499, `${size} ${dx} ${dy}: ${share}`);
    near(r.w / r.h, 800 / 600, 'proportions');
  }
  for (const land of [false, true]) for (const size of [100, 180, 400]) for (const [dx, dy] of [[0, 0], [900, -900], [-1920, 1920]]) for (const [width, height] of [[800, 600], [100, 900]]) {
    const r = of({ fill: true, size, dx, dy, width, height }, land), [W, H] = land ? [1920, 1080] : [1080, 1920];
    assert.ok(r.x <= 0.01 && r.y <= 0.01 && r.x + r.w >= W - 0.01 && r.y + r.h >= H - 0.01, 'covered');
  }
});

test('beside a left or right image in landscape the copy has the other half; in portrait it is in the stack', () => {
  for (const side of ['left', 'right']) {
    const d = design({ lines: [line('h', 'heading')], image: imageOf({ side, zone: 'middle', size: 100 }) });
    const r = at(d, { h: words(60) }, true), h = box(r, 'h'), im = box(r, 'image');
    assert.ok(side === 'left' ? h.x >= im.x + im.w : h.x + h.w <= im.x, side);
    assert.equal(r.items[0].id, 'image', 'it comes on first');
    assert.ok(box(at(d, { h: words(60) }, false), 'image').y >= box(at(d, { h: words(60) }, false), 'h').y);
  }
});

test('a fine offset moves an element from its place, never off the screen, and the others stay', () => {
  const d = (o) => design({ lines: [line('h', 'heading', o), line('s', 'subheading')], logo: logoOf() }), w = { h: 'Hello', s: 'There' };
  const was = at(d({}), w, false), now = at(d({ dx: 40, dy: -60 }), w, false), far = at(d({ dx: 1920, dy: -1920 }), w, false);
  assert.deepEqual([box(now, 'h').x - box(was, 'h').x, box(now, 'h').y - box(was, 'h').y, box(now, 's').y], [40, -60, box(was, 's').y]);
  assert.deepEqual([box(far, 'h').x + box(far, 'h').w, box(far, 'h').y], [1080 - 22, 22]);
});

test('auto text is white or dark, whichever is easier to read on the worst of the background', () => {
  assert.deepEqual([inkOn('#ffffff'), inkOn('#0f1050'), inkOn('#5ee6b0'), inkOn('#d9eefb', '#ffffff')], ['#14202b', '#ffffff', '#14202b', '#14202b']);
  for (const c of ['#777777', '#ff0000', '#169bc2', '#f2a900']) { const ink = inkOn(c); assert.ok(contrast(ink, c) >= contrast(ink === '#ffffff' ? '#14202b' : '#ffffff', c)); }
  assert.equal(inkOf({ type: 'image' }), '#ffffff');
});

test('one after another, all of it on by 4.5 seconds whatever the speeds', () => {
  assert.deepEqual([freeSeconds({ animation: 'fade' }), freeSeconds({ animation: 'pop' }), freeSeconds({ animation: 'typewriter', chars: 10 }), freeSeconds({ animation: 'typewriter', chars: 160 }), freeSeconds({ animation: 'none', speed: -100 })], [0.7, 0.6, 0.5, 1.2, 0]);
  near(freeSeconds({ animation: 'fade', speed: -100 }) * 100, 210, 'three times as slow'); near(freeSeconds({ animation: 'fade', speed: 100 }) * 100, 23, 'three times as fast');
  const t = freeTiming([{ animation: 'fade' }, { animation: 'none' }, { animation: 'typewriter', chars: 10 }, { animation: 'pop' }]).map((x) => +x.at.toFixed(3));
  assert.deepEqual(t, [0.2, 0.655, 0.655, 1.155], 'the next at 65 per cent, after a typewriter when it has finished; None takes no time');
  for (const animation of FREE.lineAnimations) for (const speed of [-100, -40, 0, 100]) for (const n of [1, 3, 8]) {
    const list = freeTiming(Array(n).fill({ animation, speed, chars: 160 }));
    list.reduce((a, b) => { assert.ok(b.at >= a.at); return b; });
    assert.ok(Math.max(...list.map((x) => x.at + x.dur)) <= FREE_BY + 1e-9, `${animation} ${speed} ${n}`);
  }
  const slow = freeTiming(Array(8).fill({ animation: 'typewriter', speed: -100, chars: 160 })), last = slow[slow.length - 1];
  near((last.at + last.dur) * 100, 450, 'made quicker only as much as it takes');
});

test('it plays 8 seconds as one scene, and its images are asked for before it is drawn', () => {
  const d = { layout: 'free', ...design({ image: imageOf({ url: 'front.png' }), logo: logoOf({ image: { url: 'logo.png' } }) }), background: { type: 'image', image: { url: 'back.jpg' }, darken: 40 } };
  assert.deepEqual(sequence(ownPlay({ id: 'f', name: 'Free', design: d })), [{ k: 'own', t: 8 }]);
  assert.equal(OWN_SECONDS, API.SECONDS);
  assert.deepEqual(ownImageUrls(d, 'portrait'), ['back.jpg', 'front.png', 'logo.png']);
  assert.deepEqual(ownImageUrls({ ...d, logo: { ...d.logo, show: false } }, 'landscape'), ['back.jpg', 'front.png']);
});
