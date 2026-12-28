// promo=local-promo on the real screen page: the location's highest-priority active local promo plays, changes reach a
// running screen, the branded Fallback plays when none is active, and it plays with no network (js/player.js,
// js/render.js localPromoPlay). The config is made by the real config API, and every answer comes 150 ms late.
//   npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/serve.mjs';

const require = createRequire(import.meta.url);
// The pinned Playwright (1.56) hands the service worker's own requests to ctx.route only with this set; without it the
// worker asks the real network for the image, and the offline test has nothing kept to show.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS ??= '1';
const { chromium } = require('playwright');
const { trimCampaignData } = require('../../ph-proxy/src/location-proxy.js');
const { createConfigApi } = require('../../config-api/src/api.js');
const { createMemoryStore } = require('../../config-api/src/adapters/memory-store.js');
const { createMemoryBlobs } = require('../../config-api/src/adapters/blobs.js');
const { createStaticAuth } = require('../../config-api/src/adapters/auth.js');
const { png } = require('../../config-api/test/images.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CAMPAIGN = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/campaign-data.json'), 'utf8')).devices['DEVICE-VIC-MP-001'].data;
const LATE = 150;

let server, browser, base;
before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}/pharmacy-screen.html`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser.close(); server.close(); });

/** A location with promos A, B, C… (all active unless told otherwise), and a screen of it. */
async function location({ names = 'ABC', active = names, serviceWorker = false } = {}) {
  const blobs = createMemoryBlobs({ baseUrl: 'https://media.example/' });
  const api = createConfigApi({ store: createMemoryStore(), blobs, auth: createStaticAuth({ hq: { uid: 'hq', admin: true } }) });
  const call = async (method, url, body) => {
    const raw = Buffer.isBuffer(body);
    const r = await api.handle({ method, path: url, query: {}, headers: { authorization: 'Bearer hq', ...(raw ? {} : { 'content-type': 'application/json' }) }, body: body === undefined || raw ? body : Buffer.from(JSON.stringify(body)) });
    assert.ok(r.status < 300, `${method} ${url}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const ph = await call('POST', '/api/admin/pharmacies', { storeCode: 'VIC-MP-001', name: 'Beaumaris', colours: { primary: '#0a7d5a', accent: '#f2a900' } });
  await call('POST', '/api/admin/promotions', { name: 'Morning', promoId: 'morning', templateId: 'builtin-promotion-scenes' });
  const root = `/api/admin/pharmacies/${ph.id}`, ids = {};
  const image = () => call('POST', `${root}/template-images`, png(9, 16));
  const design = async (text) => ({ layout: 'image-headline', images: { portrait: { imageId: (await image()).imageId } }, text: { headline: { text }, offer: { text: 'Today' } } });
  const L = {
    ids, design, net: { down: false }, errors: [], configReads: 0,
    add: async (name) => { ids[name] = (await call('POST', `${root}/templates`, { name, design: await design(`Promo ${name}`) })).id; },
    state: (name, on) => call('PUT', `${root}/templates/${ids[name]}/state`, { active: on }),
    order: (list) => call('PUT', `${root}/template-order`, { order: [...list].map((n) => ids[n]) }),
    save: (name, d) => call('PATCH', `${root}/templates/${ids[name]}`, { design: d }),
    remove: (name) => call('DELETE', `${root}/templates/${ids[name]}`),
  };
  for (const n of names) await L.add(n);
  for (const n of active) await L.state(n, true);
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 }, serviceWorkers: serviceWorker ? 'allow' : 'block' });
  const late = () => new Promise((r) => setTimeout(r, LATE));
  await ctx.route('https://media.example/**', async (r) => {
    await late();
    const o = blobs.objects.get(new URL(r.request().url()).pathname.slice(1));
    if (L.net.down || !o) return r.abort();
    return r.fulfill({ status: 200, contentType: o.contentType, headers: { 'access-control-allow-origin': '*' }, body: o.buffer });
  });
  await ctx.route('**/api/**', async (r) => {
    await late();
    if (L.net.down) return r.abort();
    const p = new URL(r.request().url()).pathname;
    if (p.startsWith('/api/device/')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: trimCampaignData(CAMPAIGN), meta: {} }) });
    L.configReads += 1;
    const a = await api.handle({ method: 'GET', path: p, query: {}, headers: {} });
    return r.fulfill({ status: a.status, contentType: 'application/json', body: JSON.stringify(a.body) });
  });
  const page = await ctx.newPage();
  // Every image drawn before it was loaded, from the second one on: a gap on a screen that is playing.
  await page.addInitScript(() => {
    window.gaps = [];
    let first = true;
    new MutationObserver(() => {
      const im = document.querySelector('#screen .ow-fit');
      if (!im || im === window.lastImage) return;
      window.lastImage = im;
      if (!first && !(im.complete && im.naturalWidth > 0)) window.gaps.push(im.src);
      first = false;
    }).observe(document, { childList: true, subtree: true });
  });
  page.on('pageerror', (e) => L.errors.push(e.message));
  L.page = page;
  L.now = () => page.evaluate(() => { const s = window.pharmacyScreen; return s.info ? s.localPromo || s.info.occasion || s.info.promo : (document.querySelector('#screen') || {}).textContent; });
  L.load = async (query = 'promo=local-promo') => {
    await page.goto(`${base}?device=DEVICE-VIC-MP-001&${query}`);
    await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
    return L.now();
  };
  /** What the running screen comes to, as the promo's letter ('fallback': the Fallback), with no reload. It reads at once
   *  instead of at its next poll, as when its network comes back; the test of the 15 seconds waits for the poll. */
  L.read = () => page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  L.until = async (name) => {
    await L.read();
    await page.waitForFunction((want) => { const s = window.pharmacyScreen; return s.info && (s.localPromo || s.info.occasion) === want; }, ids[name] || name, { timeout: 20000 });
  };
  L.close = async () => { assert.deepEqual(L.errors, []); await ctx.close(); };
  return L;
}

test('all active: priority 1 plays every time the page loads or is shown again; it never takes turns', async () => {
  const s = await location();
  for (let i = 0; i < 3; i++) assert.equal(await s.load(), s.ids.A);
  assert.match(await s.page.textContent('#screen'), /Promo A/);
  await s.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await s.now(), s.ids.A);
  assert.equal(await s.load('promo=local-promo&orientation=landscape'), s.ids.A);
  assert.equal(await s.load('promo=morning'), 'morning', 'other campaigns play as before');
  await s.close();
});

test('switched, reordered, added, edited and deleted while the screen runs: it follows by itself; with none, the Fallback', async () => {
  const s = await location();
  await s.load();
  await s.state('A', false); await s.until('B');
  await s.state('B', false); await s.until('C');
  await s.state('C', false); await s.until('fallback');
  assert.match(await s.page.textContent('#screen'), /Thank you/);
  await s.order('CAB'); await s.state('A', true); await s.until('A');
  await s.state('C', true); await s.until('C');
  const edited = await s.design('Edited copy');
  await s.save('C', edited);
  await s.read();
  await s.page.waitForFunction(() => /Edited copy/.test(document.querySelector('#screen').textContent), null, { timeout: 20000 });
  assert.equal(await s.now(), s.ids.C);
  assert.equal(await s.page.evaluate(() => { const im = document.querySelector('#screen .ow-fit'); return im.complete && im.naturalWidth > 0; }), true, 'its new image was in before it was shown');
  // Only its words change: the image on screen stays, the same element.
  await s.page.evaluate(() => { window.before = document.querySelector('#screen .ow-fit'); });
  await s.save('C', { ...edited, text: { headline: { text: 'New words' }, offer: { text: 'Today' } } });
  await s.read();
  await s.page.waitForFunction(() => /New words/.test(document.querySelector('#screen').textContent), null, { timeout: 20000 });
  assert.equal(await s.page.evaluate(() => document.querySelector('#screen .ow-fit') === window.before), true, 'the image stays while its words change');
  await s.remove('C'); await s.until('A');
  assert.deepEqual(await s.page.evaluate(() => window.gaps), [], 'every promo came on with its image in');
  await s.close();
});

test('a change reaches the screen within 15 seconds: read every 10, and the CDN keeps an answer 5', async () => {
  const s = await location({ names: 'AB' });
  await s.page.clock.install();
  await s.load();
  await s.page.evaluate(() => window.pharmacyScreen.settled());
  // The read after the first has been set: from here only the clock moves it.
  await s.page.waitForFunction(() => window.pharmacyScreen.data.lastConfig);
  const reads = s.configReads;
  await s.state('A', false);
  await s.page.clock.runFor(10000);
  await s.page.waitForFunction((id) => window.pharmacyScreen.localPromo === id, s.ids.B, { timeout: 20000 });
  assert.equal(s.configReads, reads + 1);
  await s.close();
});

test('no promos, or none active: the branded Fallback from the first load, never an error', async () => {
  for (const set of [{ names: '' }, { names: 'AB', active: '' }]) {
    const s = await location(set);
    assert.equal(await s.load(), 'fallback');
    assert.equal(await s.page.locator('.s-msg').count(), 0);
    await s.close();
  }
});

test('with no network it plays the same promo after a reload, image included, and picks up changes when it is back', async () => {
  const s = await location({ names: 'AB', serviceWorker: true });
  await s.load('promo=local-promo&sw=1');
  await s.page.evaluate(() => navigator.serviceWorker.ready);
  await s.page.waitForFunction(() => navigator.serviceWorker.controller);
  await s.load('promo=local-promo&sw=1'); // through the service worker, which keeps the image
  // Polled in the page: waitForFunction takes an async answer for true before it has one in some Playwright versions.
  assert.equal(await s.page.evaluate(async () => {
    const u = document.querySelector('#screen .ow-fit').src;
    for (let i = 0; i < 200; i++) { if (await caches.match(u)) return true; await new Promise((r) => setTimeout(r, 50)); }
    return false;
  }), true, 'the image is kept on the device');
  s.net.down = true;
  assert.equal(await s.load('promo=local-promo&sw=1'), s.ids.A);
  await s.page.waitForFunction(() => { const im = document.querySelector('#screen .ow-fit'); return im && im.complete && im.naturalWidth > 0; });
  await s.state('A', false);
  s.net.down = false;
  await s.until('B');
  await s.close();
});

test('promo=own and any other unknown code show the error state', async () => {
  const s = await location();
  for (const code of ['own', 'nope', 'Local-Promo']) assert.match(await s.load(`promo=${code}`), /Promotion not found/, code);
  await s.close();
});

test('one URL with no orientation: a local promo and the Fallback take the screen\'s own shape and follow it when it is turned', async () => {
  const s = await location({ names: 'A' });
  const shape = (o) => s.page.waitForFunction((want) => window.pharmacyScreen.info.orientation === want && document.querySelector('#screen').classList.contains('land') === (want === 'landscape'), o);
  assert.equal(await s.load(), s.ids.A);
  await shape('portrait');
  await s.page.setViewportSize({ width: 960, height: 540 });
  await shape('landscape');
  assert.match(await s.page.textContent('#screen'), /Promo A/);
  await s.state('A', false); await s.until('fallback');
  await shape('landscape');
  await s.page.setViewportSize({ width: 540, height: 960 });
  await shape('portrait');
  assert.match(await s.page.textContent('#screen'), /Thank you/);
  await s.close();
});
