// The Sales Promos screen (promo=sale) in headless Chromium, on mock data: both scenes in portrait and landscape with
// nothing leaving its box (the default four brands, six long brand names, one brand), the loop playing scene 1, the
// offer and back, the value counting up from 0, reduced motion, and the sale still playing after its end date (Personalisation Hub schedules it).
//   npm run test:ui     (uses the sandbox's preinstalled Playwright/Chromium; CHROMIUM_PATH for another binary)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';
import { trackRequests, answered } from './answered.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'config.json'), 'utf8'));

let server, browser, base;
before(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}/pharmacy-screen.html`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser.close(); server.close(); });

// The mock config with Beaumaris's sale copy changed by `sale`.
function configWith(sale) {
  const c = JSON.parse(JSON.stringify(FIXTURE));
  const ph = c.pharmacies.find((p) => p.storeCode === 'VIC-MP-001');
  ph.content.sale = { sale: { ...ph.content.sale.sale, ...sale } };
  return c;
}

async function screen(query, { orientation = 'portrait', sale, reducedMotion } = {}) {
  const land = orientation === 'landscape';
  const ctx = await browser.newContext({ viewport: land ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }, reducedMotion });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (sale) await page.route('**/fixtures/config.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(configWith(sale)) }));
  await page.goto(`${base}?mockapi=1&device=TEST&promo=sale&orientation=${orientation}&${query}`);
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, errors };
}

// Both scenes held, as drawn after their entrance: what leaves its box, and the sizes the fit settled on.
async function scenes(page) {
  return page.evaluate(async () => {
    const out = [];
    for (const i of [0, 1]) {
      const info = window.pharmacyScreen.show('sale', i);
      await window.pharmacyScreen.settled();
      const el = document.getElementById('screen');
      const cards = [...el.querySelectorAll('.sl-card')].map((c) => { const n = c.querySelector('.sl-nm'); return { name: n.textContent, fits: n.offsetWidth <= c.clientWidth - 47 }; });
      const valw = el.querySelector('.sl-valw');
      out.push({ base: info.base, scene: info.scene, problems: window.pharmacyScreen.audit(), fit: info.fit, cards, val: valw ? valw.offsetWidth : 0,
        offerFits: (() => { const o = el.querySelector('.sl-offer'); if (!o) return true; const r = o.getBoundingClientRect(), s = el.getBoundingClientRect(); return [...o.querySelectorAll('.sl-lead,.sl-valw,.sl-suf,.sl-panel,.sl-brands')].every((x) => { const b = x.getBoundingClientRect(); return b.left >= s.left - 1 && b.right <= s.right + 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1; }); })() });
    }
    return out;
  });
}

const LONG = ['ELIZABETH ARDEN SKINCARE', 'LA ROCHE-POSAY DERMATOLOGY', 'NATURE\'S WAY KIDS SMART', 'BLACKMORES SUPERIOR', 'SWISSE ULTIVITE DAILY', 'NEUTROGENA HYDRO BOOST'];

for (const orientation of ['portrait', 'landscape']) {
  for (const [what, sale] of [['four brands', null], ['six long brand names', { brands: LONG, value: 99, caption: 'Six big brands, every one of them on sale this week only' }], ['one brand', { brands: ['TOSHI'], value: 5 }]]) {
    test(`${orientation}, ${what}: both scenes fit (headline in the wedge, cards and names, the offer, the footer)`, async () => {
      const { ctx, page, errors } = await screen('date=2026-11-30&scene=0', { orientation, sale: sale || undefined });
      const [s1, s2] = await scenes(page);
      assert.deepEqual([s1.base, s1.scene, s2.scene], ['sale', 0, 1]);
      assert.deepEqual(s1.problems, [], 'scene 1');
      assert.deepEqual(s2.problems, [], 'scene 2');
      assert.ok(s1.fit.ok && s1.fit.okb, JSON.stringify(s1.fit));
      assert.equal(s1.cards.length, sale ? sale.brands.length : 4);
      for (const c of s1.cards) assert.ok(c.fits, `${c.name} fits its card`);
      assert.ok(s2.offerFits && s2.fit.ok2, JSON.stringify(s2.fit));
      if (orientation === 'portrait') assert.ok(s2.val <= 1080 * 0.8 + 1 && s2.val >= 1080 * (sale && sale.value === 5 ? 0.3 : 0.5), `the value is ${s2.val}px wide`);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  }
}

test('playback: scene 1, the transition into the offer, the value counting up from 0, and (loop=1) back to scene 1', async () => {
  const { ctx, page, errors } = await screen('date=2026-11-30&loop=1');
  assert.equal(await page.evaluate(() => window.pharmacyScreen.info.scene), 0);
  assert.deepEqual(await page.evaluate(() => window.pharmacyScreen.info.scenes), ['The brands', 'The offer']);
  await page.waitForFunction(() => window.pharmacyScreen.info.scene === 1, null, { timeout: 6000 });
  // The wedge slides over the screen (transform only) and the value starts from 0.
  assert.equal(await page.$eval('#screen .sl-wedge', (e) => getComputedStyle(e).animationName), 'slGrow');
  assert.equal(await page.$eval('#screen .sl-val', (e) => e.textContent), '0');
  await page.waitForFunction(() => document.querySelector('#screen .sl-val').textContent === '30', null, { timeout: 4000 });
  await page.waitForFunction(() => window.pharmacyScreen.info.scene === 0, null, { timeout: 9000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('played once (the player\'s default) it holds the offer at the end', async () => {
  const { ctx, page } = await screen('date=2026-11-30');
  await page.waitForFunction(() => window.pharmacyScreen.info.held, null, { timeout: 14000 });
  assert.equal(await page.evaluate(() => window.pharmacyScreen.info.scene), 1);
  assert.equal(await page.$eval('#screen .sl-val', (e) => e.textContent), '30');
  await ctx.close();
});

test('reduced motion: no animation, everything drawn at once, the value at its number', async () => {
  const { ctx, page } = await screen('date=2026-11-30&scene=1', { reducedMotion: 'reduce' });
  assert.equal(await page.$eval('#screen .sl-val', (e) => e.textContent), '30');
  assert.deepEqual(await page.$$eval('#screen .sl *', (els) => [...new Set(els.map((e) => getComputedStyle(e).animationName).filter((n) => n !== 'none'))]), []);
  assert.equal(await page.$eval('#screen .sl-wedge', (e) => getComputedStyle(e).transform), 'none', 'the brand colour fills the screen');
  await ctx.close();
});

test('after its end date the sale still plays (Personalisation Hub schedules it), in portrait and landscape, morning and afternoon', async () => {
  for (const orientation of ['portrait', 'landscape']) {
    for (const q of ['date=2026-12-03&now=thu-09:30', 'date=2026-12-03&now=thu-13:00', 'date=2027-02-10&now=wed-00:01']) {
      const { ctx, page, errors } = await screen(`${q}&scene=0`, { orientation });
      const info = await page.evaluate(() => window.pharmacyScreen.info);
      assert.deepEqual([info.promo, info.base, 'endedSale' in info], ['sale', 'sale', false], `${orientation} ${q}`);
      // The end date is wording only: caption line 2 still names it, with its own weekday.
      assert.equal(await page.$eval('#screen .sl-c2', (e) => e.textContent), 'Finishes Wednesday 2nd December', `${orientation} ${q}`);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  }
});

test('left running past its end date, across 12:00 and midnight, the screen keeps playing the sale', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 } });
  const page = await ctx.newPage();
  trackRequests(page);
  // 11:58 on Thursday 3 Dec 2026 in Melbourne (UTC+11): the day after the fixture's end date (2 Dec).
  await page.clock.install({ time: new Date('2026-12-03T00:58:00Z') });
  await page.goto(`${base}?mockapi=1&device=TEST&promo=sale&loop=1`);
  // Fake time in small steps with real time between them, so the mock data's fetches answer in time.
  const run = async (ms) => { for (let t = 0; t < ms; t += 2000) { await page.clock.runFor(2000); await new Promise((r) => setTimeout(r, 30)); await answered(page); } };
  for (let i = 0; i < 100 && !(await page.evaluate(() => !!(window.pharmacyScreen && window.pharmacyScreen.info))); i++) await run(2000);
  const now = () => page.evaluate(() => { const i = window.pharmacyScreen.info; return i && { promo: i.promo, base: i.base }; });
  assert.deepEqual(await now(), { promo: 'sale', base: 'sale' }, 'before 12:00');
  await run(4 * 60000); // past 12:00
  assert.deepEqual(await now(), { promo: 'sale', base: 'sale' }, 'after 12:00');
  await page.clock.setSystemTime(new Date('2026-12-03T12:58:00Z')); // 23:58
  await run(4 * 60000); // past midnight, into Friday 4 Dec
  assert.deepEqual(await now(), { promo: 'sale', base: 'sale' }, 'after midnight');
  await ctx.close();
});
