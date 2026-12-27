// A location's own templates drawn by the screen's render engine in Chromium: whatever is typed, every line stays inside
// its area in both orientations, with and without a logo and an image (js/own-templates.js, css/screen.css).
//   npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { LAYOUTS } = require('../../config-api/src/own-templates.js');
const { png } = require('../../config-api/test/images.js');
const IMAGE = { url: `data:image/png;base64,${png(300, 200).toString('base64')}`, width: 300, height: 200 };

let server, browser, page;
before(async () => {
  server = await serve(0);
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/pharmacy-screen.html?mockapi=1&device=TEST&promo=morning&scene=0`);
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
});
after(async () => { await browser.close(); server.close(); });

const draw = (design, orientation, store = {}) => page.evaluate(async ([design_, orientation_, store_]) => {
  const [{ renderScene }, { ownPlay }, { auditScene }] = await Promise.all([import('./js/render.js'), import('./js/own-templates.js'), import('./js/fit-text.js')]);
  const el = document.getElementById('screen');
  const s = { name: 'Bayside Dental', suburb: '', tz: 'Australia/Melbourne', phone: '03 9000 0000', state: 'VIC', storeCode: 'VIC-DN-001', sessions: [], special: [], tokens: {}, brand: { p: '#0f1050', a: '#5ee6b0' }, logo: null, ...store_ };
  const opts = { store: s, play: ownPlay({ name: 'x', design: design_ }), orientation: orientation_, scene: 0 };
  const first = renderScene(el, opts);
  await first.ready;
  const kept = el.firstElementChild;
  renderScene(el, opts);
  const box = el.getBoundingClientRect();
  return { fit: first.fit, problems: auditScene(el, first.G), kept: kept === el.firstElementChild, size: [el.offsetWidth, el.offsetHeight], text: [...el.querySelectorAll('[data-block]')].map((x) => x.textContent), tags: el.querySelectorAll('.ow-in b, .ow-in script').length,
    out: [...el.querySelectorAll('.ow-logo img, .ow-ico, .ow-in > *')].filter((x) => { const r = x.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1; }).length };
}, [design, orientation, store]);

test('every layout holds the longest copy it accepts, both ways up', async () => {
  const COPY = { short: () => 'Hi', words: (n) => 'Longer wording here '.repeat(20).slice(0, n).trim(), one: (n) => 'W'.repeat(n) };
  for (const l of LAYOUTS) for (const orientation of ['portrait', 'landscape']) for (const image of l.image === 'optional' ? [true, false] : [true]) for (const logo of [null, IMAGE.url]) for (const [kind, copy] of Object.entries(COPY)) {
    const design = { layout: l.id, images: { portrait: image ? { ...IMAGE, crop: null } : null, landscape: null }, ...(l.service ? { service: { id: 's', icon: 'dentistry', label: 'x' } } : {}), text: Object.fromEntries(l.blocks.map((b) => [b.id, { text: copy(b.max) }])) };
    const r = await draw(design, orientation, { logo });
    const what = `${l.id} ${orientation} ${kind}${image ? ' image' : ''}${logo ? ' logo' : ''}`;
    assert.deepEqual([r.fit.ok, r.problems, r.out, r.text.length], [true, [], 0, l.blocks.length], what);
    assert.equal(r.kept, true, `${what}: drawn again unchanged, its elements stay`);
    assert.deepEqual(r.size, orientation === 'landscape' ? [1920, 1080] : [1080, 1920]);
  }
});

test('copy is plain text: markup shows as typed, tokens fill, one with no value leaves nothing behind', async () => {
  const design = { layout: 'image-headline', images: { portrait: { ...IMAGE, crop: null } }, text: { headline: { text: 'Hello, ${Suburb}' }, offer: { text: '<b>10%</b> at ${StoreName} ${Nope}' }, smallPrint: { text: '${Phone} ${State} ${StoreCode} ${Parking}' } } };
  const none = await draw(design, 'portrait');
  assert.deepEqual([none.text, none.tags], [['Hello', '<b>10%</b> at Bayside Dental', '03 9000 0000 VIC VIC-DN-001'], 0]);
  const some = await draw(design, 'portrait', { suburb: 'Sandringham', tokens: { Parking: 'at the rear' } });
  assert.deepEqual([some.text[0], some.text[2]], ['Hello, Sandringham', '03 9000 0000 VIC VIC-DN-001 at the rear']);
});
