// End-to-end tests for Brand Campaigns, head office's page for the brand campaigns pharmacies see (REQUIREMENTS.md
// item 35, admin/js/brand-campaigns.js): the real editor in Chromium against the real config API (in memory,
// admin/tools/dev-server.mjs, loaded with the seed). "dev-admin" is an HQ administrator; "dev-store" is a store user
// for VIC-MP-003, as a Retail Admin session makes one. No network, no cloud.
//
//   cd pharmacy-screen-promo-template/pharmacy-screen/admin && npm run test:brands

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { sydneyDay, sydneyWeekStart } = require('../../config-api/src/promo-performance.js');

let dev, browser, lamisil, loreal, morning, sales;

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// A real, solid-colour PNG of width × height (the browser decodes it, so it must be well formed).
function png(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x40)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Earlier taps, written straight into two stores' counters. VIC-MP-003: Lamisil 4 enquiries / 1 sale yesterday and
// 10 / 5 nine days ago; Morning 2 / 1 nine days ago. VIC-MP-001: Lamisil 3 / 2 nine days ago; Sales Promos 1 / 3
// nine days ago. Plus, through the API, one Lamisil enquiry today at VIC-MP-001.
const now = new Date().toISOString();
const today = sydneyDay(now), weekStart = sydneyWeekStart(now);
const yesterday = addDays(today, -1), older = addDays(today, -9);
const inWeek = yesterday >= weekStart;

before(async () => {
  dev = await startDevServer({ quiet: true });
  browser = await chromium.launch();
  lamisil = (await api('POST', '/api/admin/brand-campaigns', { body: { brand: 'Lamisil', campaign: 'Tinea and fungal nail treatment', thumbnailLabel: 'Ask us', thumbnailHeadline: 'Treat tinea fast' } })).body;
  loreal = (await api('POST', '/api/admin/brand-campaigns', { body: { brand: "L'Oréal", campaign: 'Summer sun care range', thumbnailHeadline: 'Summer sun care' } })).body;
  const promos = (await api('GET', '/api/admin/promotions')).body;
  morning = promos.find((p) => p.name === 'Morning');
  sales = promos.find((p) => p.name === 'Sales Promos');
  assert.ok(lamisil.id && loreal.id && morning && sales);
  const L = `brand:${lamisil.id}`, M = `own:${morning.id}`, S = `own:${sales.id}`;
  await dev.store.transaction(async (tx) => {
    tx.set('promoTapCounts', 'VIC-MP-003', {
      storeCode: 'VIC-MP-003',
      total: { [L]: { enquiry: 14, sale: 6 }, [M]: { enquiry: 2, sale: 1 } },
      days: { [yesterday]: { [L]: { enquiry: 4, sale: 1 } }, [older]: { [L]: { enquiry: 10, sale: 5 }, [M]: { enquiry: 2, sale: 1 } } },
      today: { day: yesterday, stacks: {} },
      names: {},
    });
    tx.set('promoTapCounts', 'VIC-MP-001', {
      storeCode: 'VIC-MP-001',
      total: { [L]: { enquiry: 3, sale: 2 }, [S]: { enquiry: 1, sale: 3 } },
      days: { [older]: { [L]: { enquiry: 3, sale: 2 }, [S]: { enquiry: 1, sale: 3 } } },
      today: { day: older, stacks: {} },
      names: {},
    });
  });
  assert.equal((await api('POST', '/api/admin/promo-taps', { body: { storeCode: 'VIC-MP-001', promoKind: 'brand', promoId: lamisil.id, kind: 'enquiry' } })).status, 201);
});
after(async () => {
  if (browser) await browser.close();
  if (dev) await dev.close();
});

async function open({ token = 'dev-admin', viewport = { width: 1210, height: 1000 } } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + '/admin/');
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  return { ctx, page, errors };
}
// An administrator lands on Brand Campaigns.
async function openBrands(opts) {
  const o = await open(opts);
  await o.page.waitForFunction(() => window.pharmacyAdmin.brandCampaigns && window.pharmacyAdmin.brandCampaigns.ready, null, { timeout: 10000 });
  return o;
}
const row = (page, name) => page.locator('.bcr', { has: page.locator('.bc-brand', { hasText: name }) });
const stats = (loc) => loc.evaluate((el) => ({ enquiry: +el.querySelector('.bcr-stats [data-n=enquiry]').textContent, sale: +el.querySelector('.bcr-stats [data-n=sale]').textContent }));
const tiles = (page) => page.evaluate(() => Object.fromEntries(['bcTileBrandEnq', 'bcTileBrandSale', 'bcTileOwnEnq', 'bcTileOwnSale'].map((id) => [id, +document.querySelector(`#${id} [data-v]`).textContent])));
const table = (page) => page.$$eval('#bcOwnBody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim())));
const settle = (page) => page.waitForFunction(() => !document.querySelector('#bcErr:not([hidden])'), null, { timeout: 5000 });
// The store user's Promo Performance card for a brand, as text and with its thumbnail image (if any).
async function storeCard(name) {
  const { ctx, page } = await open({ token: 'dev-store' });
  const c = page.locator('.bc', { has: page.locator('.bc-brand', { hasText: name }) });
  const out = (await c.count()) ? await c.evaluate((el) => ({ brand: el.querySelector('.bc-brand').textContent, camp: el.querySelector('.bc-camp').textContent, thumb: el.querySelector('.bc-thumb').textContent.replace(/\s+/g, ' ').trim(), img: (el.querySelector('.bc-thumb img') || {}).src || null })) : null;
  await ctx.close();
  return out;
}

test('an HQ administrator lands on Brand Campaigns, and Manage templates opens the template editor; a store user never sees it', async () => {
  const { ctx, page, errors } = await openBrands();
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'brand-campaigns');
  assert.equal(await page.textContent('#pageTitle'), 'Brand Campaigns');
  assert.equal(await page.title(), 'Brand Campaigns');
  assert.equal(await page.isVisible('#bcInfo'), true, 'the title has an info tooltip');
  assert.equal(await page.isHidden('#app'), true);
  assert.equal((await page.textContent('#bcCount')).trim(), '2 Brand campaigns');
  assert.match(await page.textContent('#bcNew'), /New Brand Campaign/);
  assert.equal(await page.$eval('#bcNew', (b) => b.classList.contains('primary')), true, 'solid teal');
  // Manage templates beside it: outlined teal, edit_square; no way back from here (this is where they land).
  assert.equal((await page.textContent('#bcManage')).replace('edit_square', '').trim(), 'Manage templates');
  assert.equal(await page.$eval('#bcManage .ms', (e) => e.textContent), 'edit_square');
  assert.equal(await page.$eval('#bcManage', (b) => b.nextElementSibling && b.nextElementSibling.id), 'bcNew');
  const look = await page.$eval('#bcManage', (b) => { const c = getComputedStyle(b); return { border: c.borderTopColor, color: c.color, bg: c.backgroundColor }; });
  assert.equal(look.border, 'rgb(22, 155, 194)', 'teal outline');
  assert.equal(look.color, 'rgb(22, 155, 194)', 'teal label');
  assert.notEqual(look.bg, 'rgb(22, 155, 194)', 'not solid');
  const top = await page.evaluate(() => [document.querySelector('#bcManage'), document.querySelector('#bcNew')].map((b) => Math.round(b.getBoundingClientRect().top)));
  assert.equal(top[0], top[1], 'on one row');
  assert.equal(await page.isHidden('#bcBack'), true);
  assert.equal(await page.isHidden('#app'), true, 'the editor has not opened');
  assert.deepEqual(await page.$$eval('#bcPeriod [role=tab]', (b) => b.map((x) => [x.textContent, x.getAttribute('aria-selected')])), [['Today', 'true'], ['This week', 'false'], ['Totals to date', 'false']]);
  assert.deepEqual(await page.$$eval('#bcTiles .pf-tile .lbl', (l) => l.map((x) => x.childNodes[0].textContent.trim())), ['Brand enquiries logged', 'Brand-driven sales', 'Pharmacy enquiries logged', 'Pharmacy-driven sales']);
  assert.match(await page.textContent('#bcSeeH'), /As pharmacies see them/);
  assert.equal((await page.$$eval('#bcStore option', (o) => o.map((x) => x.textContent)))[0], 'All pharmacies');
  assert.equal(await page.inputValue('#bcStore'), 'all');
  assert.deepEqual(await page.$$eval('#bcList .bc-brand', (b) => b.map((x) => x.textContent)), ['Lamisil', "L'Oréal"]);
  // The store's card, minus the Log buttons: thumbnail, brand, campaign, "Managed by head office", three dots.
  const lam = row(page, 'Lamisil');
  assert.equal(await lam.locator('.bc-camp').textContent(), 'Tinea and fungal nail treatment');
  assert.match(await lam.locator('.bc-lock').textContent(), /Managed by head office/);
  assert.equal(await lam.locator('.pf-log').count(), 0, 'no Log buttons');
  assert.equal(await lam.locator('.bc-edit').getAttribute('aria-label'), 'More actions for Lamisil');
  assert.deepEqual(await lam.locator('.bcr-stats span').allTextContents(), ['Enquiries', 'Sales']);
  // Not shown: status, schedule, number of pharmacies, screens, and no enquiry-to-sale rate.
  const text = await page.textContent('#bcView');
  assert.doesNotMatch(text.replace(/All pharmacies|Pharmacy promotions|pharmacies see|pharmacy chosen|pharmacies' own|Remove from pharmacies|pharmacies edit|Pharmacies stop/gi, ''), /status|schedul|\d+ pharmacies|screens?\b|display|%|conversion|rate/i);
  assert.match(await page.textContent('#bcOwnH'), /Pharmacy promotions/);
  assert.deepEqual(await page.$$eval('.bcv-table th', (t) => t.map((x) => x.textContent)), ['Promotion', 'Type', 'Pharmacy', 'Enquiries', 'Sales']);
  // Manage templates: the template editor, as it always opened (master template and pharmacies in Promo preview),
  // with ← Brand Campaigns in place of a toolbar button.
  await page.click('#bcManage');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
  assert.equal(await page.textContent('#pageTitle'), 'Pharmacy Screen Template');
  assert.equal(await page.title(), 'Pharmacy Screen Template');
  assert.equal(await page.isVisible('#app'), true);
  assert.equal(await page.isVisible('#toolbar'), true);
  assert.equal(await page.$eval('#pvSel option', (o) => o.textContent), 'Master template');
  assert.equal(await page.$('#bcBtn'), null, 'no Brand Campaigns toolbar button');
  assert.equal(await page.isHidden('#bcInfo'), true);
  assert.equal((await page.textContent('#bcBack')).replace('arrow_back', '').trim(), 'Brand Campaigns');
  await page.selectOption('#pvSel', '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  // ← Brand Campaigns returns to the overview; Manage templates again keeps the editor where it was.
  await page.click('#bcBack');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'brand-campaigns');
  assert.equal(await page.textContent('#pageTitle'), 'Brand Campaigns');
  assert.equal(await page.isHidden('#app'), true);
  assert.equal(await page.isHidden('#bcBack'), true);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'bcManage', null, { timeout: 5000 });
  await page.click('#bcManage');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor');
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.isMaster), true);
  // A reload lands on Brand Campaigns again; the editor then opens on the master template, the last pick.
  await page.reload();
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'brand-campaigns');
  await page.click('#bcManage');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.isMaster), true);
  assert.equal(await page.inputValue('#pvSel'), '__master');
  await page.evaluate(() => localStorage.removeItem('ps-admin-pharmacy'));
  assert.deepEqual(errors, []);
  await ctx.close();

  // An administrator's ?store= link lands on that pharmacy's Promo Performance, as the store sees it; Manage
  // promotions opens that pharmacy in the editor, and ← Promo Performance comes back.
  {
    const a = await browser.newContext({ viewport: { width: 1210, height: 1000 } });
    const pg = await a.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    await pg.goto(dev.base + '/admin/?store=VIC-MP-001');
    await pg.fill('#gateTokenIn', 'dev-admin');
    await pg.click('#gateToken button[type=submit]');
    await pg.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
    assert.equal(await pg.evaluate(() => window.pharmacyAdmin.view), 'performance');
    assert.equal(await pg.textContent('#pageTitle'), 'Promo Performance');
    assert.equal(await pg.isHidden('#bcView'), true);
    assert.equal(await pg.isHidden('#bcBack'), true);
    assert.ok(await pg.locator('#pfBrands .bc-brand', { hasText: 'Lamisil' }).count(), 'the brand campaigns the store sees');
    await pg.click('#pfManage');
    await pg.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
    assert.equal(await pg.evaluate(() => window.pharmacyAdmin.state.cur.storeCode), 'VIC-MP-001');
    assert.equal(await pg.textContent('#pageTitle'), 'Display Promotions');
    assert.equal(await pg.isVisible('#perfBack'), true);
    assert.equal(await pg.isHidden('#bcBack'), true);
    assert.equal(await pg.isHidden('#toolbar'), true);
    await pg.click('#perfBack');
    await pg.waitForFunction(() => window.pharmacyAdmin.view === 'performance');
    assert.deepEqual(errs, []);
    await a.close();
  }

  // A store user lands on Promo Performance with no way to Brand Campaigns, and the API refuses their writes.
  const s = await open({ token: 'dev-store' });
  assert.equal(await s.page.evaluate(() => window.pharmacyAdmin.view), 'performance');
  assert.equal(await s.page.isVisible('#bcManage'), false);
  await s.page.click('#pfManage');
  await s.page.waitForFunction(() => window.pharmacyAdmin.view === 'editor');
  assert.equal(await s.page.isVisible('#bcBack'), false, 'not in the pharmacy view either');
  assert.equal(await s.page.isVisible('#bcView'), false);
  await s.ctx.close();
  assert.equal((await api('POST', '/api/admin/brand-campaigns', { token: 'dev-store', body: { brand: 'X', campaign: 'Y' } })).status, 403);
});

test('New Brand Campaign: a card in edit mode that follows every field; a 330 × 400 image; Done saves; stores see the same card', async () => {
  const { ctx, page, errors } = await openBrands();
  await page.click('#bcNew');
  const card = page.locator('.bcr').first();
  assert.equal(await card.locator('.bce').count(), 1, 'opens in edit mode');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'brand');
  assert.deepEqual(await card.locator('.bce label.f > span').evaluateAll((l) => l.map((x) => x.childNodes[0].textContent.trim())), ['Thumbnail image', 'Brand', 'Campaign', 'Thumbnail label', 'Thumbnail headline']);
  assert.match(await card.locator('.bce-img .infotip').textContent(), /330 × 400 px/);
  // Done with nothing filled in: a message, nothing saved.
  await card.locator('.bce-done').click();
  assert.match(await card.locator('.bce-err').textContent(), /Brand and Campaign are required/);
  assert.equal((await api('GET', '/api/admin/brand-campaigns')).body.length, 2);
  // The card follows the fields as they are typed.
  await card.locator('[data-f=brand]').pressSequentially('Colgate');
  assert.equal(await card.locator('.bc-brand').textContent(), 'Colgate');
  await card.locator('[data-f=campaign]').fill('Whitening toothpaste');
  await card.locator('[data-f=thumbnailLabel]').fill('Smile');
  await card.locator('[data-f=thumbnailHeadline]').fill('Whiter in 1 week');
  assert.equal(await card.locator('.bc-camp').textContent(), 'Whitening toothpaste');
  assert.deepEqual(await card.locator('.bc-thumb span').allTextContents(), ['Smile', 'Whiter in 1 week']);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'thumbnailHeadline', 'typing keeps focus');
  // A wrong-sized image is refused here; a 330 × 400 one shows on the card at once.
  await card.locator('[data-f=file]').setInputFiles({ name: 'wrong.png', mimeType: 'image/png', buffer: png(400, 400) });
  await page.waitForFunction(() => /330 × 400 px \(this one is 400 × 400\)/.test(document.querySelector('.bce-err').textContent));
  assert.equal(await card.locator('.bc-thumb img').count(), 0);
  await card.locator('[data-f=file]').setInputFiles({ name: 'colgate.png', mimeType: 'image/png', buffer: png(330, 400) });
  await card.locator('.bc-thumb img').waitFor();
  assert.equal(await card.locator('.bce-clear').count(), 1, 'Use text thumbnail is offered');
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  await settle(page);
  assert.equal((await page.textContent('#bcCount')).trim(), '3 Brand campaigns');
  const saved = (await api('GET', '/api/admin/brand-campaigns')).body.find((c) => c.brand === 'Colgate');
  assert.ok(saved, 'saved on the server');
  assert.deepEqual({ campaign: saved.campaign, thumbnailLabel: saved.thumbnailLabel, thumbnailHeadline: saved.thumbnailHeadline }, { campaign: 'Whitening toothpaste', thumbnailLabel: 'Smile', thumbnailHeadline: 'Whiter in 1 week' });
  assert.equal(saved.thumbnail && saved.thumbnail.width, 330);
  assert.deepEqual(await stats(row(page, 'Colgate')), { enquiry: 0, sale: 0 });
  // The store's Promo Performance shows exactly the same card.
  const hq = await row(page, 'Colgate').evaluate((el) => ({ brand: el.querySelector('.bc-brand').textContent, camp: el.querySelector('.bc-camp').textContent, img: el.querySelector('.bc-thumb img').getAttribute('src') }));
  const store = await storeCard('Colgate');
  assert.deepEqual({ brand: store.brand, camp: store.camp }, { brand: hq.brand, camp: hq.camp });
  assert.ok(store.img && store.img.endsWith(saved.thumbnail.url.replace(/^.*(\/media\/)/, '$1')), `store thumbnail ${store.img}`);
  assert.deepEqual(errors, []);
  await ctx.close();
  // Back to a text thumbnail.
  const again = await openBrands();
  await row(again.page, 'Colgate').locator('.bc-edit').click();
  await again.page.click('.bce-clear');
  assert.equal(await row(again.page, 'Colgate').locator('.bc-thumb img').count(), 0, 'the card shows the text thumbnail at once');
  await again.page.click('.bce-done');
  await again.page.waitForFunction(() => !document.querySelector('.bce'));
  assert.equal((await api('GET', `/api/admin/brand-campaigns/${saved.id}`)).body.thumbnail, null);
  assert.equal((await storeCard('Colgate')).img, null);
  await again.ctx.close();
});

test('edit and remove an existing campaign; the store page follows', async () => {
  const extra = (await api('POST', '/api/admin/brand-campaigns', { body: { brand: 'Voltaren', campaign: 'Back pain relief' } })).body;
  const { ctx, page, errors } = await openBrands();
  const card = row(page, 'Voltaren');
  await card.locator('.bc-edit').click();
  assert.equal(await card.locator('.bc-edit').getAttribute('aria-expanded'), 'true');
  assert.equal(await card.locator('[data-f=campaign]').inputValue(), 'Back pain relief');
  await card.locator('[data-f=campaign]').fill('Joint and back pain relief');
  assert.equal(await card.locator('.bc-camp').textContent(), 'Joint and back pain relief');
  // The three dots again is Done too.
  await card.locator('.bc-edit').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  assert.equal((await api('GET', `/api/admin/brand-campaigns/${extra.id}`)).body.campaign, 'Joint and back pain relief');
  assert.equal((await storeCard('Voltaren')).camp, 'Joint and back pain relief');
  // Remove from pharmacies asks first; Cancel keeps it.
  await card.locator('.bc-edit').click();
  await card.locator('.bce-rm').click();
  assert.equal(await page.isVisible('#bcDelDlg'), true);
  assert.equal(await page.textContent('#bcDelTitle'), 'Remove Voltaren from pharmacies?');
  await page.click('#bcDelCancel');
  assert.equal(await row(page, 'Voltaren').count(), 1);
  await card.locator('.bce-rm').click();
  await page.click('#bcDelOk');
  await page.waitForFunction(() => ![...document.querySelectorAll('.bc-brand')].some((b) => b.textContent === 'Voltaren'));
  assert.equal((await api('GET', `/api/admin/brand-campaigns/${extra.id}`)).status, 404);
  assert.equal(await storeCard('Voltaren'), null, 'gone from the store page');
  // A new card that was never saved is simply discarded.
  await page.click('#bcNew');
  await page.locator('.bce [data-f=brand]').fill('Draft');
  await page.click('.bce-rm');
  assert.equal(await page.isVisible('#bcDelDlg'), false);
  assert.equal(await page.locator('.bce').count(), 0);
  assert.equal((await api('GET', '/api/admin/brand-campaigns')).body.some((c) => c.brand === 'Draft'), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the pharmacy drop-down filters the tiles, every brand and the pharmacy promotions table; periods change the numbers', async () => {
  const { ctx, page, errors } = await openBrands();
  await settle(page);
  const lam = row(page, 'Lamisil');
  // All pharmacies, Today: one Lamisil enquiry at VIC-MP-001.
  assert.deepEqual(await tiles(page), { bcTileBrandEnq: 1, bcTileBrandSale: 0, bcTileOwnEnq: 0, bcTileOwnSale: 0 });
  assert.deepEqual(await stats(lam), { enquiry: 1, sale: 0 });
  assert.deepEqual(await stats(row(page, "L'Oréal")), { enquiry: 0, sale: 0 });
  // Totals to date: both stores summed.
  await page.click('#bcPeriod [data-p=toDate]');
  assert.deepEqual(await stats(lam), { enquiry: 14 + 3 + 1, sale: 6 + 2 });
  assert.deepEqual(await tiles(page), { bcTileBrandEnq: 18, bcTileBrandSale: 8, bcTileOwnEnq: 3, bcTileOwnSale: 4 });
  assert.equal(await page.textContent('#bcOwnSum'), '3 enquiries · 4 sales');
  assert.deepEqual(await table(page), [
    ['Sales Promos', 'Sales promo', 'Beaumaris Pharmacy', '1', '3'],
    ['Morning', 'Promotion scenes', 'Ocean Grove Terrace Pharmacy', '2', '1'],
  ], 'sorted by sales');
  // This week: yesterday's taps (when yesterday is in this week) plus today's.
  await page.click('#bcPeriod [data-p=week]');
  assert.deepEqual(await stats(lam), { enquiry: (inWeek ? 4 : 0) + 1, sale: inWeek ? 1 : 0 });
  assert.equal(await page.textContent('#bcOwnSum'), '0 enquiries · 0 sales');
  assert.equal((await table(page)).length, 2, 'the same rows, with this week\'s zeros');
  // One pharmacy.
  await page.click('#bcPeriod [data-p=toDate]');
  await page.selectOption('#bcStore', 'VIC-MP-003');
  await page.waitForFunction(() => document.querySelector('#bcTileBrandEnq [data-v]').textContent === '14');
  assert.deepEqual(await tiles(page), { bcTileBrandEnq: 14, bcTileBrandSale: 6, bcTileOwnEnq: 2, bcTileOwnSale: 1 });
  assert.deepEqual(await stats(lam), { enquiry: 14, sale: 6 });
  assert.deepEqual(await table(page), [['Morning', 'Promotion scenes', 'Ocean Grove Terrace Pharmacy', '2', '1']]);
  await page.selectOption('#bcStore', 'VIC-MP-002');
  await page.waitForFunction(() => document.querySelector('#bcTileBrandEnq [data-v]').textContent === '0');
  assert.deepEqual(await stats(lam), { enquiry: 0, sale: 0 });
  assert.match((await table(page))[0][0], /No enquiries or sales logged/);
  // All pharmacies again sums them.
  await page.selectOption('#bcStore', 'all');
  await page.waitForFunction(() => document.querySelector('#bcTileBrandEnq [data-v]').textContent === '18');
  assert.deepEqual(await stats(lam), { enquiry: 18, sale: 8 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

// The frame is narrower than the window when HQ Admin's sidebar is open (256 px), and narrower again on a tablet.
for (const [label, width, beside] of [['desktop', 1210, true], ['HQ Admin sidebar open', 950, true], ['tablet', 768, true], ['tablet, sidebar open', 560, false], ['phone', 390, false]]) {
  test(`layout at ${width} px (${label}): no clipping or overlap; stats ${beside ? 'beside' : 'below'} the card`, async () => {
    const { ctx, page, errors } = await openBrands({ viewport: { width, height: 1000 } });
    await row(page, 'Lamisil').locator('.bc-edit').click();
    const r = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect().toJSON();
      const rows = [...document.querySelectorAll('.bcr')].map((x) => ({ card: box(x.querySelector('.bc')), stats: box(x.querySelector('.bcr-stats')), dots: box(x.querySelector('.bc-edit')) }));
      const tiles = [...document.querySelectorAll('#bcTiles .pf-tile')].map(box);
      const fields = [...document.querySelectorAll('.bce input, .bce button')].map(box);
      return { scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, rows, tiles, fields, card: box(document.querySelector('.bcr .bc')) };
    });
    assert.ok(r.scroll <= r.client, `no sideways scroll (${r.scroll} > ${r.client})`);
    const overlap = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    for (const x of r.rows) {
      assert.equal(overlap(x.card, x.stats), false, 'card and stats do not overlap');
      assert.equal(beside ? x.stats.left >= x.card.right - 1 : x.stats.top >= x.card.bottom - 1, true, `stats ${beside ? 'beside' : 'below'}`);
      assert.ok(x.dots.right <= x.card.right && x.dots.left >= x.card.left, 'three dots inside the card');
      assert.ok(x.stats.right <= r.client, 'stats not clipped');
    }
    for (let i = 0; i < r.tiles.length; i++) for (let j = i + 1; j < r.tiles.length; j++) assert.equal(overlap(r.tiles[i], r.tiles[j]), false, 'tiles do not overlap');
    for (const f of r.fields) assert.ok(f.left >= r.card.left - 1 && f.right <= r.card.right + 1, 'edit fields inside the card');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
