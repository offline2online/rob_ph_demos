// What the local promo editor does to a design (admin/js/promo-design.js, REQUIREMENTS.md item 59), with no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as P from '../admin/js/promo-design.js';
import { FREE } from '../js/free-design.js';

const { LAYOUTS } = createRequire(import.meta.url)('../config-api/src/own-templates.js');
const brand = P.brandOf({ p: '#0F1050', a: '#5ee6b0' });
const fresh = () => P.newDesign(brand);
const picture = { imageId: 'i1', url: '/media/i1.png', width: 400, height: 300 };
const typed = (d, ...texts) => { texts.forEach((t, i) => { d.lines[i].text = t; }); return d; };

test('a new one: the store\'s two colours drifting, its logo, an empty heading and subheading that are never saved', () => {
  const d = fresh();
  assert.deepEqual([d.background.colours.length, d.background.colours[0], d.background.movement, d.logo.show, d.logo.zone], [2, '#0f1050', 'drift', true, 'top']);
  assert.deepEqual(d.lines.map((l) => [l.kind, l.text, l.animation, l.zone]), [['heading', '', 'slide', 'middle'], ['subheading', '', 'fade', 'middle']]);
  assert.equal(P.hasContent(d), false);
  const saved = P.forSaving(typed(d, 'Flu shots', '  '));
  assert.deepEqual([saved.lines.map((l) => l.text), saved.order], [['Flu shots'], ['logo', 'l1']]);
  assert.equal(P.hasContent(d), true);
  assert.deepEqual(LAYOUTS.filter((l) => l.offered !== false).map((l) => l.id), [d.layout], 'the server offers this layout and no other');
  assert.deepEqual(Object.keys(P.KINDS), Object.keys(FREE.kinds));
  const image = P.forEditing({ ...saved, lines: [], order: ['logo'] });
  assert.deepEqual([image.lines.length, image.order], [1, ['logo', 'l1', 'image']], 'one made of an image alone has a line to type in');
});

test('up goes past the next element, whatever it is, until there is nothing above; down the same way', () => {
  const d = fresh();
  d.image = P.newImage(picture);
  const seen = [];
  while (P.move(d, 'image', -1)) seen.push(P.stackOf(d).join(' '));
  assert.deepEqual(seen, ['logo l1 image l2', 'logo image l1 l2', 'image logo l1 l2']);
  assert.deepEqual([P.canMove(d, 'image', -1), d.image.zone], [false, 'top']);
  let n = 0;
  while (P.move(d, 'image', 1) && ++n < 20);
  assert.deepEqual([P.stackOf(d), d.image.zone, P.canMove(d, 'image', 1)], [['logo', 'l1', 'l2', 'image'], 'bottom', false], 'with none left below it goes on to the bottom of the screen');
  // The lines are listed as they are on the screen, and a move or a spot puts one back in line.
  Object.assign(d.lines[1], { dx: 40, dy: -300 });
  P.move(d, 'l2', -1);
  assert.deepEqual([d.lines.map((l) => l.id), d.lines[0].dx, d.lines[0].dy], [['l2', 'l1'], 0, 0]);
  Object.assign(d.logo, { dx: 5 });
  P.toSpot(d, 'logo', 'bottom', 'left');
  assert.deepEqual([d.logo.zone, d.logo.side, d.logo.dx], ['bottom', 'left', 0]);
  d.image.fill = true; d.logo.show = false;
  assert.deepEqual([P.stackOf(d), P.canMove(d, 'image', 1), P.move(d, 'image', 1)], [['l2', 'l1'], false, false], 'neither a hidden logo nor a full-screen image has a place among them');
});

test('a new line goes after the last one and before any small print, where that line is; up to six', () => {
  const d = fresh();
  Object.assign(d.lines[1], { zone: 'bottom', side: 'left' });
  P.addLine(d, 'smallPrint', brand);
  const id = P.addLine(d, 'offer', brand), offer = P.elementOf(d, id);
  assert.deepEqual(d.lines.map((l) => l.kind), ['heading', 'subheading', 'offer', 'smallPrint']);
  assert.deepEqual([offer.zone, offer.side, offer.highlight, offer.animation], ['bottom', 'left', '#5ee6b0', 'pop']);
  P.removeLine(d, 'l1'); P.removeLine(d, 'l2'); P.removeLine(d, id);
  P.addLine(d, 'heading', brand);
  assert.deepEqual(d.lines.map((l) => l.kind), ['heading', 'smallPrint'], 'before the small print when that is all there is');
  assert.equal(new Set(d.order).size, d.order.length);
});

test('Use for everything: the lines, the logo and the image; a typewriter is a fade on the last two', () => {
  const d = fresh();
  d.image = P.newImage(picture);
  Object.assign(d.lines[0], { animation: 'typewriter', speed: -60 });
  assert.equal(P.usedByAll(d, d.lines[0]), false);
  P.useForAll(d, { ...d.lines[0] });
  assert.deepEqual([...d.lines, d.logo, d.image].map((o) => [o.animation, o.speed]), [['typewriter', -60], ['typewriter', -60], ['fade', -60], ['fade', -60]]);
  assert.equal(P.usedByAll(d, d.lines[0]), true);
});

test('One colour, Two colours, Image and Colour: what was there before comes back', () => {
  const d = fresh(), mem = {};
  Object.assign(d.background, { colours: ['#0b5f63', '#22a99a'], movement: 'glow' });
  P.oneColour(d, mem);
  assert.deepEqual(d.background, { type: 'colour', colours: ['#0b5f63'] });
  P.twoColours(d, mem, brand);
  assert.deepEqual(d.background, { type: 'colour', colours: ['#0b5f63', '#22a99a'], movement: 'glow' });
  P.toImage(d, mem, picture);
  d.background.darken = 60;
  P.toColour(d, mem, brand);
  assert.equal(d.background.colours[1], '#22a99a');
  P.toImage(d, mem, mem.image);
  assert.deepEqual([d.background.image.imageId, d.background.darken], ['i1', 60]);
  d.background = { type: 'colour', colours: [brand.p2] };
  P.twoColours(d, {}, brand);
  assert.notEqual(d.background.colours[0], d.background.colours[1]);
});

test('its name follows the first heading with copy, else the first line, with the location\'s words', () => {
  const d = fresh(), fill = (t) => t.replace('${Suburb}', 'Ocean Grove');
  assert.equal(P.autoName(d, fill), '');
  assert.equal(P.autoName(typed(d, '', 'Walk in'), fill), 'Walk in');
  assert.equal(P.autoName(typed(d, 'Flu shots in  ${Suburb} '), fill), 'Flu shots in Ocean Grove');
  assert.equal(P.autoName(typed(d, 'x'.repeat(60)), () => 'y'.repeat(99)).length, 80);
});

test('the logo\'s panel: by itself only for the store\'s logo on a light background', () => {
  const d = fresh();
  assert.equal(P.hasPanel(d), false);
  d.background.colours = ['#d9eefb', '#ffffff'];
  assert.equal(P.hasPanel(d), true);
  d.logo.image = picture;
  assert.equal(P.hasPanel(d), false);
  d.logo.panel = 'on';
  assert.equal(P.hasPanel(d), true);
  assert.equal(P.swatches({ p: '#ffffff', a: '#5ee6b0' }, 'colour').length, 3, 'each colour once');
  assert.deepEqual([P.looks(brand, true).length, P.looks(brand, false).length], [8, 8]);
});
