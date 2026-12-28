// The campaign URL (REQUIREMENTS.md item 3): one per template, the same for every location. The code says exactly what
// plays whatever the date; an unknown one shows an error; with no orientation= the screen's own shape decides, and
// follows a turn or a resize. API answers arrive 150 ms late, as on a slow connection: nothing here depends on timing.
//   npm run test:ui     (uses the sandbox's preinstalled Playwright/Chromium; CHROMIUM_PATH for another binary)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const DAYS = { christmas: 'christmas', 'new-years': 'newyear', 'australia-day': 'ausday', 'valentines-day': 'valentine', easter: 'easter', 'anzac-day': 'anzac' };
const PORTRAIT = { width: 1080, height: 1920 }, LANDSCAPE = { width: 1920, height: 1080 };

let server, browser, base;
before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}/pharmacy-screen.html`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser.close(); server.close(); });

async function open(query, viewport = PORTRAIT) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/fixtures/*.json', async (route) => { const r = await route.fetch(); await new Promise((d) => setTimeout(d, 150)); await route.fulfill({ response: r }); });
  await page.goto(`${base}?mockapi=1&device=TEST&${query}`);
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  return { ctx, page, errors, info: () => page.evaluate(() => window.pharmacyScreen.info) };
}
/** The screen's drawn size, and whether it is the landscape layout. */
const drawn = (page) => page.evaluate(() => { const s = document.getElementById('stage'); return [s.style.width, s.style.height, document.getElementById('screen').classList.contains('land')]; });

test('each of the six codes plays its own design, in July and in December', async () => {
  for (const [code, design] of Object.entries(DAYS)) for (const date of ['2026-07-01', '2026-12-25']) {
    const s = await open(`promo=${code}&date=${date}`);
    const i = await s.info();
    assert.deepEqual([i.promo, i.occasion], [code, code], date);
    assert.equal(await s.page.locator(`#screen .occ-${design}`).count(), 1, `${code} ${date}`);
    assert.deepEqual(s.errors, []);
    await s.ctx.close();
  }
});

test('promo=occasions, a made-up code and no code show the error state, in the screen\'s shape', async () => {
  for (const q of ['promo=occasions', 'promo=halloween', 'promo=fallback', 'promo=', '']) {
    const s = await open(q, LANDSCAPE);
    assert.equal(await s.info(), null, `"${q}" plays nothing`);
    assert.match(await s.page.innerText('#screen'), /Promotion not found/i);
    assert.deepEqual(await drawn(s.page), ['1920px', '1080px', true]);
    await s.page.setViewportSize(PORTRAIT);
    await s.page.waitForFunction(() => !document.getElementById('screen').classList.contains('land'));
    assert.match(await s.page.innerText('#screen'), /Promotion not found/i, 'still said after a turn');
    await s.ctx.close();
  }
});

test('no orientation: 1080x1920 plays portrait, 1920x1080 landscape, and a turned screen follows; orientation= overrides', async () => {
  for (const promo of ['morning&now=wed-12:00', 'christmas']) {
    const s = await open(`promo=${promo}`);
    assert.deepEqual(await drawn(s.page), ['1080px', '1920px', false], promo);
    await s.page.setViewportSize(LANDSCAPE);
    await s.page.waitForFunction(() => document.getElementById('screen').classList.contains('land'));
    assert.deepEqual(await drawn(s.page), ['1920px', '1080px', true]);
    assert.equal((await s.info()).orientation, 'landscape');
    assert.deepEqual(s.errors, []);
    await s.ctx.close();
  }
  const land = await open('promo=christmas', LANDSCAPE);
  assert.deepEqual(await drawn(land.page), ['1920px', '1080px', true]);
  await land.ctx.close();
  const forced = await open('promo=christmas&orientation=landscape');
  assert.deepEqual(await drawn(forced.page), ['1920px', '1080px', true], 'on a portrait screen');
  await forced.ctx.close();
  const portrait = await open('promo=christmas&orientation=portrait', LANDSCAPE);
  assert.deepEqual(await drawn(portrait.page), ['1080px', '1920px', false], 'on a landscape screen');
  await portrait.ctx.close();
  const unset = await open('promo=christmas&orientation=', LANDSCAPE);
  assert.deepEqual(await drawn(unset.page), ['1920px', '1080px', true], 'an empty value is no override');
  await unset.ctx.close();
});
