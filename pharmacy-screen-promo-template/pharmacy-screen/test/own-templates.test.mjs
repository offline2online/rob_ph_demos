// The geometry of a location's own templates (js/own-templates.js) and the check on a picked file (admin/js/image-prep.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { coverRect, containRect, cropView, cropFor, ownImageBox, ownPlay, OWN_SECONDS, EFFECTS, blockSequence, effectTiming } from '../js/own-templates.js';
import { sequence, sceneName } from '../js/render.js';
import { fileProblem, sniffImage, MAX_FILE_BYTES } from '../admin/js/image-prep.js';

const { LAYOUTS, SECONDS, EFFECTS: API_EFFECTS } = createRequire(import.meta.url)('../config-api/src/own-templates.js');
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${m}: ${a} is not ${b}`);
const SHAPES = [[4000, 3000], [1080, 1920], [500, 5000], [6000, 400], [1, 1]];

test('an image fills its box or is seen whole, always in its own proportions, whatever its shape and crop', () => {
  for (const l of LAYOUTS) for (const o of ['portrait', 'landscape']) {
    const [left, top, bw, bh] = ownImageBox(l.id, o), [W, H] = o === 'landscape' ? [1920, 1080] : [1080, 1920];
    assert.ok(left >= 0 && top >= 0 && bw > 0 && bh > 0 && left + bw <= W && top + bh <= H, `${l.id} ${o}`);
    for (const [width, height] of SHAPES) {
      for (const crop of [null, { x: 0, y: 0, w: 0.2, h: 0.9 }, { x: 0.7, y: 0.7, w: 0.3, h: 0.3 }]) {
        const r = coverRect({ width, height, crop }, bw, bh);
        near(r.width / r.height, width / height, 'proportions');
        assert.ok(r.left <= 1e-6 && r.top <= 1e-6 && r.left + r.width >= bw - 1e-6 && r.top + r.height >= bh - 1e-6, 'the box is filled');
      }
      const c = containRect({ width, height }, bw, bh);
      near(c.width / c.height, width / height, 'proportions');
      assert.ok(c.left >= -1e-6 && c.top >= -1e-6 && c.width <= bw + 1e-6 && c.height <= bh + 1e-6, 'seen whole');
    }
  }
});

test('the crop frame: what is stored is what the frame showed, inside the image, and comes back as it was', () => {
  for (const [width, height] of SHAPES) for (const aspect of [9 / 16, 16 / 9, 1]) for (const v of [{ cx: 0.5, cy: 0.5, zoom: 1 }, { cx: 0.5, cy: 0.5, zoom: 2.5 }, { cx: -3, cy: 9, zoom: 4 }]) {
    const c = cropFor({ width, height }, aspect, v);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9);
    near((c.w * width) / (c.h * height), aspect, 'the frame keeps the box\'s shape');
    const back = cropView({ width, height, crop: c }, aspect);
    near(back.zoom, v.zoom, 'zoom');
    const again = cropFor({ width, height }, aspect, back);
    for (const k of ['x', 'y', 'w', 'h']) near(again[k], c[k], k);
  }
});

test('a template plays as one scene of 10 seconds, the length the config API states', () => {
  assert.equal(OWN_SECONDS, SECONDS);
  const play = ownPlay({ id: 't', name: 'Poster', design: { layout: 'full-image' } });
  assert.deepEqual(sequence(play), [{ k: 'own', t: 10 }]);
  assert.equal(sceneName(play, 0), 'Template');
  // A Sales promo is the Sales Promos design: two scenes, the same 10 seconds, whatever its data says.
  const sale = ownPlay({ id: 's', name: 'Sale', design: { layout: 'sales-promo', sale: { brands: ['A'], s1: 60 } } });
  assert.deepEqual([sale.base, sale.template.id, sequence(sale).reduce((n, s) => n + s.t, 0)], ['sale', 's', SECONDS]);
});

test('a picked file is judged by its first bytes and its size, never its name', () => {
  const head = (s) => new Uint8Array(Buffer.from(s, 'latin1'));
  assert.equal(sniffImage(head('\x89PNG\r\n\x1a\n')), 'image/png');
  assert.equal(sniffImage(head('\xff\xd8\xff\xe0')), 'image/jpeg');
  assert.equal(sniffImage(head('RIFF....WEBPVP8 ')), 'image/webp');
  for (const s of ['<svg xmlns=', 'GIF89a', '%PDF-1.7', 'RIFF....WAVE', '']) assert.equal(sniffImage(head(s)), null, s);
  assert.equal(fileProblem(10, head('\xff\xd8\xff')), '');
  assert.match(fileProblem(10, head('<html>')), /not a PNG, JPEG or WebP/);
  assert.equal(fileProblem(MAX_FILE_BYTES, head('\xff\xd8\xff')), '');
  assert.equal(fileProblem(25.5 * 1024 * 1024, head('\xff\xd8\xff')), 'This image is 25.5 MB. Choose one up to 20 MB.');
  assert.match(fileProblem(0, head('')), /empty/);
});

test('text effects: one block after another in the chosen order, all of it on screen within 3 seconds', () => {
  assert.deepEqual(EFFECTS.map((e) => e.id), API_EFFECTS, 'the config API accepts the same effects');
  const design = (text) => ({ layout: 'service-spotlight', text });
  // Saved before effects, or with one this version does not know: Fade, in the layout's order.
  assert.deepEqual(blockSequence(design({ headline: { text: 'Hi' }, line1: { text: 'x', effect: 'spin', order: 'first' } })), ['headline', 'accent', 'line1', 'line2'].map((id) => ({ id, effect: 'fade' })));
  assert.deepEqual(blockSequence(design({ headline: { order: 3 }, accent: { order: 1, effect: 'pop' }, line1: { order: 2 }, line2: { order: 4 } })).map((b) => b.id), ['accent', 'line1', 'headline', 'line2']);
  assert.deepEqual(blockSequence({ layout: 'full-image' }), []);

  const ids = ['headline', 'accent', 'line1', 'line2'];
  for (const effect of EFFECTS.map((e) => e.id)) for (const n of [1, 40, 160]) {
    const seq = ids.map((id) => ({ id, effect })), t = effectTiming(seq, Object.fromEntries(ids.map((id) => [id, n])));
    if (effect === 'none') { assert.deepEqual(t, {}); continue; }
    ids.reduce((end, id) => { assert.ok(t[id].at >= end - 1e-9 && t[id].dur > 0.3, `${effect} ${n}`); return t[id].at + t[id].dur; }, 0);
    assert.ok(t.line2.at + t.line2.dur < 3, `${effect} ${n}`);
  }
  // Nothing to show, or None: no time taken.
  const t = effectTiming([{ id: 'headline', effect: 'none' }, { id: 'accent', effect: 'pop' }, { id: 'line1', effect: 'fade' }], { headline: 5, accent: 0, line1: 5 });
  assert.deepEqual(Object.keys(t), ['line1']);
  assert.equal(t.line1.at, 0.2);
});
