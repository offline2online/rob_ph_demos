// The geometry of a location's own templates (js/own-templates.js) and the check on a picked file (admin/js/image-prep.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { coverRect, containRect, cropView, cropFor, ownImageBox, ownPlay, OWN_SECONDS } from '../js/own-templates.js';
import { sequence, sceneName } from '../js/render.js';
import { fileProblem, sniffImage, MAX_FILE_BYTES } from '../admin/js/image-prep.js';

const { LAYOUTS, SECONDS } = createRequire(import.meta.url)('../config-api/src/own-templates.js');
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
