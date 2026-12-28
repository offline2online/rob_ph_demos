// promo=own on the real screen page: the location's launched templates take turns, one per play, by orientation and
// schedule, offline too, and the branded Fallback plays when none is live (js/player.js, js/own-rotation.js).
//   npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { trimCampaignData } = require('../../ph-proxy/src/location-proxy.js');
const { buildScreenConfig } = require('../../config-api/src/publish.js');
const { png } = require('../../config-api/test/images.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CAMPAIGN = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/campaign-data.json'), 'utf8')).devices['DEVICE-VIC-MP-001'].data;
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/config.json'), 'utf8'));
const KEY = 'pharmacy-screen:own:portrait:DEVICE-VIC-MP-001';

const T = (id, over = {}) => ({ id, orientations: ['portrait', 'landscape'], design: { schemaVersion: 1, layout: 'full-image', layoutVersion: 1, showLogo: true, text: {}, images: { portrait: { imageId: id, url: `https://media.example/own/${id}.png`, width: 90, height: 160, crop: null }, landscape: null } }, ...over });
const A = T('aa'), B = T('bb');
// Tuesday 29 Dec 2026 from midday, in the store's time zone.
const NOON = { templateId: 'bb', schedules: [{ id: 's', mode: 'all-day', timeRange: null, start: { date: '2026-12-29', time: '12:00' }, end: { date: '2027-01-31', time: '23:59' }, repeat: 'daily' }] };
function published({ own = [], sets = [] }) {
  const ph = CONFIG.pharmacies.find((p) => p.storeCode === 'VIC-MP-001');
  return buildScreenConfig({ storeCode: 'VIC-MP-001', name: ph.name, colours: { primary: ph.brand.p, accent: ph.brand.a }, logo: null, content: { m: ph.content.morning } }, [{ id: 'm', promoId: 'morning', name: 'Morning', templateId: 'builtin-promotion-scenes' }], [], '2026-12-20T00:00:00.000Z', sets, own);
}

let server, browser, base;
before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}/pharmacy-screen.html`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser.close(); server.close(); });

async function open(state, { query = 'promo=own', clock = '2026-12-29T00:00:00Z', hidden = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 } });
  const page = await ctx.newPage(), errors = [], images = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A player that loads the page ahead of its slot, or hides it between them.
  await page.addInitScript((h) => {
    let v = h ? 'hidden' : 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => v });
    window.turnTo = (x) => { v = x; document.dispatchEvent(new Event('visibilitychange')); };
  }, hidden);
  await page.clock.install({ time: new Date(clock) });
  await ctx.route('https://media.example/**', (r) => { images.push(r.request().url().split('/').pop()); return r.fulfill({ status: 200, contentType: 'image/png', body: png(9, 16) }); });
  await ctx.route('**/api/**', (route) => {
    if (state.down) return route.abort();
    const body = new URL(route.request().url()).pathname.startsWith('/api/device/') ? { ok: true, data: trimCampaignData(CAMPAIGN), meta: {} } : published(state);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  const s = { ctx, page, errors, images, state,
    async load() { await page.goto(`${base}?device=DEVICE-VIC-MP-001&${query}`); await s.ready(); return s.now(); },
    async ready() { await page.clock.runFor(4000); await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready && window.pharmacyScreen.info, null, { timeout: 8000 }); },
    now: () => page.evaluate(() => { const i = window.pharmacyScreen.info; return i.template || i.occasion || i.promo; }),
    turnTo: (v) => page.evaluate((x) => window.turnTo(x), v),
    until: (id) => page.waitForFunction((x) => { const i = window.pharmacyScreen.info; return i && (i.template || i.occasion) === x; }, id, { timeout: 8000 }),
    async close() { assert.deepEqual(errors, []); await ctx.close(); } };
  return s;
}

test('one template per play, taking turns, whether the page is loaded again or only shown again; then it holds', async () => {
  const s = await open({ own: [A, B] });
  const seen = [await s.load(), await s.load(), await s.load()];
  assert.deepEqual(seen, ['aa', 'bb', 'aa']);
  await s.page.clock.runFor(60000);
  assert.deepEqual([await s.now(), await s.page.evaluate(() => window.pharmacyScreen.info.held)], ['aa', true], 'played once, then held');
  for (const next of ['bb', 'aa', 'bb']) { await s.turnTo('hidden'); await s.turnTo('visible'); assert.equal(await s.now(), next); }
  await s.turnTo('visible');
  assert.equal(await s.now(), 'bb', 'only once for each time it was hidden');
  await s.close();
});

test('a page loaded ahead of its slot plays the template it chose when it is shown, so none is skipped', async () => {
  const s = await open({ own: [A, B] }, { hidden: true });
  const seen = [];
  for (let i = 0; i < 4; i++) { await s.load(); await s.turnTo('visible'); seen.push(await s.now()); }
  assert.deepEqual(seen, ['aa', 'bb', 'aa', 'bb']);
  await s.close();
});

test('launched, updated and taken off while the screen runs: within one 15 second read; none left, the branded Fallback', async () => {
  const s = await open({ own: [] });
  assert.equal(await s.load(), 'fallback');
  assert.match(await s.page.textContent('#screen'), /Thank you/);
  s.state.own = [A];
  await s.page.clock.runFor(15100);
  await s.until('aa');
  s.state.own = [{ ...A, design: { ...A.design, images: { portrait: { ...A.design.images.portrait, url: 'https://media.example/own/new.png' }, landscape: null } } }, B];
  await s.page.clock.runFor(15100);
  await s.page.waitForFunction(() => /new\.png$/.test(document.querySelector('#screen .ow-fit').src), null, { timeout: 8000 });
  assert.equal(await s.now(), 'aa', 'the play carries on with its new version');
  s.state.own = [B];
  await s.page.clock.runFor(15100);
  await s.until('bb');
  s.state.own = [];
  await s.page.clock.runFor(15100);
  await s.until('fallback');
  await s.close();
});

test('portrait only never plays on a landscape screen', async () => {
  const s = await open({ own: [T('aa', { orientations: ['portrait'] })] }, { query: 'promo=own&orientation=landscape' });
  assert.equal(await s.load(), 'fallback');
  s.state.own.push(B);
  assert.deepEqual([await s.load(), await s.load()], ['bb', 'bb']);
  assert.ok(!s.images.includes('aa.png'));
  await s.close();
});

test('with no network it keeps its turns and follows the schedules; the images were fetched before their turn', async () => {
  // 11:59 in Melbourne.
  const s = await open({ own: [A, B], sets: [NOON] }, { clock: '2026-12-29T00:59:00Z' });
  assert.equal(await s.load(), 'aa');
  for (let i = 0; i < 50 && !s.images.includes('bb.png'); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(s.images.includes('bb.png'), 'fetched before its turn');
  s.state.down = true;
  assert.equal(await s.load(), 'aa', 'bb is not due yet');
  await s.page.clock.runFor(60000);
  assert.equal(await s.now(), 'aa', 'due now, but this play is still its own');
  assert.deepEqual([await s.load(), await s.load()], ['bb', 'aa']);
  // Alone and not due: the Fallback, changing over by itself at midday.
  await s.close();
  const alone = await open({ own: [B], sets: [NOON] }, { clock: '2026-12-29T00:59:00Z' });
  assert.equal(await alone.load(), 'fallback');
  alone.state.down = true;
  await alone.page.clock.runFor(61000);
  await alone.until('bb');
  await alone.close();
});

test('loop=1 moves on every 10 seconds; the test view and other campaigns take no turn', async () => {
  const s = await open({ own: [A, B] }, { query: 'promo=own&loop=1' });
  assert.equal(await s.load(), 'aa');
  await s.page.clock.runFor(10100);
  assert.equal(await s.now(), 'bb');
  await s.page.clock.runFor(10100);
  assert.equal(await s.now(), 'aa');
  await s.close();
  for (const query of ['promo=own&scene=0', 'promo=morning']) {
    const o = await open({ own: [A, B] }, { query });
    assert.equal(await o.load(), query === 'promo=morning' ? 'morning' : 'aa');
    assert.equal(JSON.parse((await o.page.evaluate((k) => localStorage.getItem(k), KEY)) || '[]').length, 0);
    await o.close();
  }
});
