// A location's own schedules on the screen: inside them the promotion plays, outside them its branded Fallback, and it
// changes over by itself on the minute (js/player.js choose() / changeOver(), js/schedule.js).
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
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CAMPAIGN = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/campaign-data.json'), 'utf8')).devices['DEVICE-VIC-MP-001'].data;
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/config.json'), 'utf8'));

const PROMOS = [
  { id: 'rec-morning', promoId: 'morning', name: 'Morning', templateId: 'builtin-promotion-scenes' },
  { id: 'rec-lunch', promoId: 'lunch', name: 'Lunch', templateId: 'builtin-promotion-scenes' },
];
const LUNCH = { id: 's1', name: 'Weekday lunch', mode: 'time-range', timeRange: { from: '12:00', to: '14:00' }, start: { date: '2026-10-01', time: '00:00' }, end: { date: '2027-06-30', time: '23:59' }, repeat: 'weekdays' };
function published(sets) {
  const ph = CONFIG.pharmacies.find((p) => p.storeCode === 'VIC-MP-001');
  const content = Object.fromEntries(PROMOS.map((p) => [p.id, ph.content.morning]));
  return buildScreenConfig({ storeCode: 'VIC-MP-001', name: ph.name, colours: { primary: ph.brand.p, accent: ph.brand.a }, logo: null, content }, PROMOS, [], '2026-11-20T00:00:00.000Z', sets);
}
const set = (templateId, over = {}) => ({ pharmacyId: 'p', storeCode: 'VIC-MP-001', templateId, managedBy: 'app', schedules: [LUNCH], ...over });

let server, browser, base;
before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}/pharmacy-screen.html`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser.close(); server.close(); });

async function open(query, sets, { clock } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 } });
  const page = await ctx.newPage();
  const errors = [], api = { sets };
  page.on('pageerror', (e) => errors.push(e.message));
  if (clock) await page.clock.install({ time: new Date(clock) });
  await page.route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    const body = p.startsWith('/api/device/') ? { ok: true, data: trimCampaignData(CAMPAIGN), meta: {} } : published(api.sets);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(`${base}?device=DEVICE-VIC-MP-001&${query}`);
  if (clock) await page.clock.runFor(5000);
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready && window.pharmacyScreen.info, null, { timeout: 8000 });
  return { ctx, page, errors, api, info: () => page.evaluate(() => window.pharmacyScreen.info) };
}

test('plays inside its schedule and shows the branded Fallback outside it', async () => {
  for (const [q, base_, state] of [['date=2026-11-10&now=tue-12:30', 'scenes', 'live'], ['date=2026-11-10&now=tue-11:00', 'occasion', 'scheduled'], ['date=2026-11-15&now=sun-12:30', 'occasion', 'scheduled']]) {
    const s = await open(`promo=lunch&${q}`, [set('rec-lunch')]);
    const i = await s.info();
    assert.deepEqual([i.promo, i.base, i.schedule], ['lunch', base_, state], q);
    if (base_ === 'occasion') {
      assert.equal(i.occasion, 'fallback');
      assert.match(await s.page.textContent('#screen'), /Thank you/);
    }
    assert.deepEqual(s.errors, []);
    await s.ctx.close();
  }
});

test('changes over by itself when the schedule starts and ends', async () => {
  // Tuesday 10 Nov 2026, 11:59:30 in Melbourne (UTC+11).
  const s = await open('promo=lunch', [set('rec-lunch')], { clock: '2026-11-10T00:59:30Z' });
  assert.equal((await s.info()).base, 'occasion');
  await s.page.clock.runFor(60000);
  assert.deepEqual([(await s.info()).base, (await s.info()).schedule], ['scenes', 'live']);
  await s.page.clock.fastForward(2 * 3600 * 1000);
  await s.page.clock.runFor(61000);
  assert.deepEqual([(await s.info()).base, (await s.info()).schedule], ['occasion', 'scheduled']);
  assert.deepEqual(s.errors, []);
  await s.ctx.close();
});

test('a schedule added or removed reaches a running screen with the next config', async () => {
  const s = await open('promo=lunch', [], { clock: '2026-11-15T01:30:00Z' }); // a Sunday
  assert.deepEqual([(await s.info()).base, (await s.info()).schedule], ['scenes', null]);
  s.api.sets = [set('rec-lunch')];
  await s.page.clock.runFor(16000);
  await s.page.waitForFunction(() => window.pharmacyScreen.info.base === 'occasion', null, { timeout: 8000 });
  s.api.sets = [];
  await s.page.clock.runFor(16000);
  await s.page.waitForFunction(() => window.pharmacyScreen.info.base === 'scenes', null, { timeout: 8000 });
  await s.ctx.close();
});

test('standard promotions, schedules Personalisation Hub manages, and Download MP4 are never held back', async () => {
  const sunday = 'date=2026-11-15&now=sun-12:30';
  for (const [q, sets] of [[`promo=morning&${sunday}`, [set('rec-morning')]], [`promo=lunch&${sunday}`, [set('rec-lunch', { managedBy: 'ph-core' })]], [`promo=lunch&capture=1&${sunday}`, [set('rec-lunch')]]]) {
    const s = await open(q, sets);
    assert.deepEqual([(await s.info()).base, (await s.info()).schedule], ['scenes', null], q);
    await s.ctx.close();
  }
});

test('debug=1 says what the schedule is doing on the store\'s clock', async () => {
  const s = await open('promo=lunch&debug=1&date=2026-11-10&now=tue-11:00', [set('rec-lunch')]);
  await s.page.waitForFunction(() => /Schedule/.test((document.querySelector('.dbg-rows') || {}).textContent || ''));
  assert.match(await s.page.textContent('.dbg-rows'), /Scheduled · live from Tue 10 Nov 2026, 12pm/);
  await s.ctx.close();
});
