// End-to-end tests for Brand Campaigns, head office's page for the brand campaigns pharmacies see (REQUIREMENTS.md
// items 35, 41 and 43, admin/js/brand-campaigns.js, admin/js/hq-results.js and admin/js/activity-log.js): the real editor in Chromium against the real config API (in memory,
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

// A real photo file made by the browser itself (canvas → toBlob): a two-colour picture, left half red and right half
// blue (top half / bottom half when portrait), so the crop can be read back from the thumbnail's pixels.
async function photo(page, width, height, type = 'image/jpeg') {
  const b64 = await page.evaluate(async ({ width, height, type }) => {
    const c = document.createElement('canvas'); c.width = width; c.height = height;
    const x = c.getContext('2d');
    x.fillStyle = '#ff0000'; x.fillRect(0, 0, width, height);
    x.fillStyle = '#0000ff';
    if (width >= height) x.fillRect(width / 2, 0, width / 2, height); else x.fillRect(0, height / 2, width, height / 2);
    const blob = await new Promise((r) => c.toBlob(r, type, 0.9));
    const a = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
    return { type: blob.type, data: btoa(s) };
  }, { width, height, type });
  assert.equal(b64.type, type, `this browser encodes ${type}`);
  return Buffer.from(b64.data, 'base64');
}
// The card's thumbnail as the editor shows it: its size and the colour at (x, y) of 330 × 400.
const thumbOf = (card, x = 165, y = 200) => card.locator('.bc-thumb img').evaluate(async (img, [x, y]) => {
  await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const [r, , b] = g.getImageData(x, y, 1, 1).data;
  return { width: img.naturalWidth, height: img.naturalHeight, colour: r > 128 && b < 128 ? 'red' : b > 128 && r < 128 ? 'blue' : 'mixed' };
}, [x, y]);

// Earlier taps, written straight into two stores' counters. VIC-MP-003: Lamisil 4 enquiries / 1 sale yesterday and
// 10 / 5 nine days ago; blood pressure checks (in Morning) 2 / 1 nine days ago. VIC-MP-001: Lamisil 3 / 2 nine days
// ago; blood pressure checks 1 / 2 and the brand NATIO (in Sales Promos) 1 / 3, nine days ago. And from before item 38,
// logged against the promotions themselves: Morning 2 / 1 at VIC-MP-003, Sales Promos 1 / 3 at VIC-MP-001. Plus,
// through the API, one Lamisil enquiry today at VIC-MP-001.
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
  const L = `brand:${lamisil.id}`, M = `own:${morning.id}`, S = `own:${sales.id}`, BP = 'svc:seed-service-bp', N = 'pbrand:natio';
  const inMorning = [{ id: morning.id, name: 'Morning' }], inSales = [{ id: sales.id, name: 'Sales Promos' }];
  await dev.store.transaction(async (tx) => {
    tx.set('promoTapCounts', 'VIC-MP-003', {
      storeCode: 'VIC-MP-003',
      total: { [L]: { enquiry: 14, sale: 6 }, [M]: { enquiry: 2, sale: 1 }, [BP]: { enquiry: 2, sale: 1 } },
      days: { [yesterday]: { [L]: { enquiry: 4, sale: 1 } }, [older]: { [L]: { enquiry: 10, sale: 5 }, [M]: { enquiry: 2, sale: 1 }, [BP]: { enquiry: 2, sale: 1 } } },
      today: { day: yesterday, stacks: {} },
      names: { [BP]: { name: 'Blood pressure checks', featuredIn: inMorning, sku: BP_SKU } },
    });
    tx.set('promoTapCounts', 'VIC-MP-001', {
      storeCode: 'VIC-MP-001',
      total: { [L]: { enquiry: 3, sale: 2 }, [S]: { enquiry: 1, sale: 3 }, [BP]: { enquiry: 1, sale: 2 }, [N]: { enquiry: 1, sale: 3 } },
      days: { [older]: { [L]: { enquiry: 3, sale: 2 }, [S]: { enquiry: 1, sale: 3 }, [BP]: { enquiry: 1, sale: 2 }, [N]: { enquiry: 1, sale: 3 } } },
      today: { day: older, stacks: {} },
      names: { [BP]: { name: 'Blood pressure checks', featuredIn: inMorning, sku: BP_SKU }, [N]: { name: 'NATIO', featuredIn: inSales } },
    });
  });
  assert.equal((await api('POST', '/api/admin/promo-taps', { body: { storeCode: 'VIC-MP-001', promoKind: 'brandCampaign', itemId: lamisil.id, kind: 'enquiry' } })).status, 201);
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
// The Results tab (item 41): its tiles (value and change), its table's cells, and waiting for a load to finish.
const tiles = (page) => page.evaluate(() => Object.fromEntries(['hqTileBrandEnq', 'hqTileBrandSale', 'hqTileOwnEnq', 'hqTileOwnSale'].map((id) => [id, +document.querySelector(`#${id} [data-v]`).textContent])));
const deltas = (page) => page.$$eval('#hqTiles [data-delta]', (d) => d.map((x) => x.childNodes[0].textContent));
// Blood pressure's SKU as at its last tap (item 42): the SKU column shows it.
const BP_SKU = 'PHS-BP-CHECK';
const table = (page) => page.$$eval('#hqTableBody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim())));
const legend = (page) => page.$$eval('#hqLegend .pf-chip', (c) => c.map((x) => x.textContent.trim()));
const idle = (page) => page.waitForSelector('#hqResults[aria-busy="false"]', { state: 'attached', timeout: 10000 });
async function openResults(page) {
  await page.click('#bcTabResults');
  await idle(page);
}
const settle = (page) => page.waitForFunction(() => !document.querySelector('#bcErr:not([hidden])'), null, { timeout: 5000 });
// The store user's Promo Performance card for a brand, as text and with its thumbnail image (if any).
async function storeCard(name) {
  const { ctx, page } = await open({ token: 'dev-store' });
  const c = page.locator('.bc', { has: page.locator('.bc-brand', { hasText: name }) });
  const out = (await c.count()) ? await c.evaluate((el) => ({ brand: el.querySelector('.bc-brand').textContent, camp: el.querySelector('.bc-camp').textContent, thumb: el.querySelector('.bc-thumb').textContent.replace(/\s+/g, ' ').trim(), img: (el.querySelector('.bc-thumb img') || {}).src || null, sku: el.querySelector('.bc-sku').textContent })) : null;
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
  // Two tabs (item 41), Brand campaigns first and selected; Results hidden until chosen.
  assert.deepEqual(await page.$$eval('#bcTabs [role=tab]', (b) => b.map((x) => [x.textContent.replace(/^(campaign|monitoring|receipt_long)/, ''), x.querySelector('.ms').textContent, x.getAttribute('aria-selected')])), [['Brand campaigns', 'campaign', 'true'], ['Results', 'monitoring', 'false'], ['Activity log', 'receipt_long', 'false']]);
  assert.equal(await page.isVisible('#bcCampaigns'), true);
  assert.equal(await page.isHidden('#hqResults'), true);
  // No numbers on Brand campaigns: no period switch, tiles, pharmacy drop-down, per-card stats or tables.
  for (const sel of ['#bcPeriod', '#bcTiles', '#bcStore', '.bcr-stats', '#bcOwnBody', '#bcLegacy', '#bcGroup', '#bcCampaigns table']) assert.equal(await page.locator(sel).count(), 0, `${sel} is gone`);
  assert.match(await page.textContent('#bcSeeH'), /As pharmacies see them/);
  assert.deepEqual(await page.$$eval('#bcList .bc-brand', (b) => b.map((x) => x.textContent)), ['Lamisil', "L'Oréal"]);
  // The store's card, minus the Log buttons: thumbnail, brand, campaign, "Managed by head office", three dots.
  const lam = row(page, 'Lamisil');
  assert.equal(await lam.locator('.bc-camp').textContent(), 'Tinea and fungal nail treatment');
  assert.match(await lam.locator('.bc-lock').textContent(), /Managed by head office/);
  assert.equal(await lam.locator('.pf-log').count(), 0, 'no Log buttons');
  assert.equal(await lam.locator('.bc-edit').getAttribute('aria-label'), 'More actions for Lamisil');
  // Not shown on the cards tab: numbers, screen status, schedule, number of pharmacies, screens, or any rate.
  const text = await page.textContent('#bcCampaigns');
  assert.doesNotMatch(text.replace(/Their enquiries and sales are on the Results tab\./, '').replace(/pharmacies see|Remove from pharmacies/gi, ''), /status|schedul|\d+ pharmacies|screens?\b|display|%|conversion|rate|enquir|sales?\b/i);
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

test('New Brand Campaign: a card in edit mode that follows every field; any photo, cropped to 330 × 400; Done saves; stores see the same card', async () => {
  const { ctx, page, errors } = await openBrands();
  await page.click('#bcNew');
  const card = page.locator('.bcr').first();
  assert.equal(await card.locator('.bce').count(), 1, 'opens in edit mode');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'brand');
  assert.deepEqual(await card.locator('.bce label.f > span').evaluateAll((l) => l.map((x) => x.childNodes[0].textContent.trim())), ['Thumbnail image', 'Brand', 'Campaign', 'Thumbnail label', 'Thumbnail headline', 'SKU', 'RRP $ (optional)', 'Category']);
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
  // Any photo: a large landscape phone-sized JPEG is cropped to 330:400 at the centre and shown on the card at once.
  assert.match(await card.locator('.bce-img .infotip').textContent(), /^Any photo\. It's cropped to 330 × 400 px \(the mobile store site \/ QR control banner ratio\)\.$/);
  const big = await photo(page, 4032, 3024);
  await card.locator('[data-f=file]').setInputFiles({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: big });
  await card.locator('.bc-thumb img').waitFor();
  assert.equal(await card.locator('.bce-err').isHidden(), true, 'no message');
  const shown = await thumbOf(card, 5, 200);
  assert.deepEqual({ w: shown.width, h: shown.height }, { w: 330, h: 400 }, 'the card shows the 330 × 400 crop');
  assert.equal(shown.colour, 'red', 'centre crop of a landscape photo: its left edge is left of the middle');
  assert.equal((await thumbOf(card, 325, 200)).colour, 'blue');
  assert.equal(await card.locator('.bce-crop').count(), 1, 'the crop frame to move it');
  assert.equal(await card.locator('.bce-clear').count(), 1, 'Use text thumbnail is offered');
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  await settle(page);
  assert.equal((await page.textContent('#bcCount')).trim(), '3 Brand campaigns');
  const saved = (await api('GET', '/api/admin/brand-campaigns')).body.find((c) => c.brand === 'Colgate');
  assert.ok(saved, 'saved on the server');
  assert.deepEqual({ campaign: saved.campaign, thumbnailLabel: saved.thumbnailLabel, thumbnailHeadline: saved.thumbnailHeadline }, { campaign: 'Whitening toothpaste', thumbnailLabel: 'Smile', thumbnailHeadline: 'Whiter in 1 week' });
  assert.equal(saved.thumbnail && saved.thumbnail.width, 330);
  assert.equal(saved.thumbnail.contentType, 'image/jpeg', 'uploaded as the resized JPEG');
  const media = await fetch(new URL(saved.thumbnail.url, dev.base));
  assert.equal(media.status, 200);
  assert.ok((await media.arrayBuffer()).byteLength < 2 * 1024 * 1024, 'a small file, not the 4032 × 3024 photo');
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

test('thumbnail photos: portrait PNG, WebP, a tiny image, drag to move the crop, an unsupported format, a too-large file', async () => {
  const { ctx, page, errors } = await openBrands();
  const card = row(page, 'Lamisil');
  await card.locator('.bc-edit').click();
  // Pick a file and wait until the crop frame shows it (a new object URL) or a message shows.
  const pick = async (name, mimeType, buffer) => {
    const before = await page.evaluate(() => { const i = document.querySelector('.bce-crop img'); return i ? i.src : ''; });
    await card.locator('[data-f=file]').setInputFiles({ name, mimeType, buffer });
    await page.waitForFunction((was) => { const i = document.querySelector('.bce-crop img'); return (i && i.src !== was) || !document.querySelector('.bce-err').hidden; }, before);
  };
  // A portrait PNG (top red, bottom blue): centre crop keeps both halves.
  await pick('portrait.png', 'image/png', await photo(page, 1200, 4800, 'image/png'));
  assert.deepEqual([(await thumbOf(card, 165, 5)).colour, (await thumbOf(card, 165, 395)).colour], ['red', 'blue']);
  // Drag the picture up as far as it goes: the crop moves to the bottom of the photo (all blue).
  const frame = card.locator('.bce-crop');
  const box = await frame.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 400, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => window.pharmacyAdmin.brandCampaigns.cropping);
  assert.equal((await thumbOf(card, 165, 5)).colour, 'blue', 'dragged to the bottom');
  assert.ok(await frame.evaluate((el) => el === document.activeElement), 'the frame keeps focus');
  // And back with the arrow keys (Shift = bigger steps).
  for (let k = 0; k < 4; k++) await page.keyboard.press('Shift+ArrowUp');
  await page.evaluate(() => window.pharmacyAdmin.brandCampaigns.cropping);
  assert.equal((await thumbOf(card, 165, 395)).colour, 'red', 'moved to the top');
  // A WebP, and a tiny 200 × 200 image (upscaled, accepted).
  await pick('photo.webp', 'image/webp', await photo(page, 900, 600, 'image/webp'));
  assert.equal(await card.locator('.bce-err').isHidden(), true);
  await pick('tiny.png', 'image/png', png(200, 200));
  assert.deepEqual(await thumbOf(card), { width: 330, height: 400, colour: 'mixed' });
  assert.equal(await card.locator('.bce-err').isHidden(), true, 'a small image is accepted');
  // A format this browser cannot decode (a HEIC in Chromium): the plain message, and the last good crop stays.
  await card.locator('[data-f=file]').setInputFiles({ name: 'IMG_0002.HEIC', mimeType: 'image/heic', buffer: Buffer.from('....ftypheic not decodable here') });
  await page.waitForFunction(() => !document.querySelector('.bce-err').hidden);
  assert.equal(await card.locator('.bce-err').textContent(), "This image format isn't supported in this browser. Save it as JPEG or PNG and try again.");
  assert.equal(await card.locator('.bc-thumb img').count(), 1);
  // Over 20 MB: refused before decoding.
  await card.locator('[data-f=file]').setInputFiles({ name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(20 * 1024 * 1024 + 1) });
  await page.waitForFunction(() => /at most 20 MB/.test(document.querySelector('.bce-err').textContent));
  // Done uploads the 330 × 400 crop (the tiny image's).
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  const saved = (await api('GET', `/api/admin/brand-campaigns/${lamisil.id}`)).body;
  assert.deepEqual({ w: saved.thumbnail.width, h: saved.thumbnail.height, t: saved.thumbnail.contentType }, { w: 330, h: 400, t: 'image/jpeg' });
  assert.equal(await card.locator('.bce-crop').count(), 0, 'no crop frame once saved');
  // An upload the API refuses shows its message under the fields (not a silent failure).
  await card.locator('.bc-edit').click();
  await pick('tiny.png', 'image/png', png(200, 200));
  await page.route('**/thumbnail', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'bad-request', message: 'The thumbnail must be 330 × 400 px (this one is 1 × 1)' } }) }));
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => /Not saved\. The thumbnail must be 330 × 400 px/.test(document.querySelector('.bce-err').textContent));
  await page.unroute('**/thumbnail');
  await card.locator('.bce-clear').click();
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  assert.equal((await api('GET', `/api/admin/brand-campaigns/${lamisil.id}`)).body.thumbnail, null, 'Use text thumbnail clears it');
  assert.deepEqual(errors.filter((e) => !/400 \(Bad Request\)/.test(e)), []);
  await ctx.close();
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

test('Results: All pharmacies shows network totals; one pharmacy switches the tiles, chart and table; Pharmacies counts vs the name', async () => {
  const pharmacies = (await api('GET', '/api/admin/pharmacies')).body.filter((p) => p.storeCode);
  const N = pharmacies.length;
  const { ctx, page, errors } = await openBrands();
  await settle(page);
  await openResults(page);
  assert.deepEqual(await page.$$eval('#bcTabs [role=tab]', (b) => b.map((x) => x.getAttribute('aria-selected'))), ['false', 'true', 'false']);
  assert.equal(await page.isHidden('#bcCampaigns'), true);
  // The header keeps Manage templates and New Brand Campaign.
  assert.equal(await page.isVisible('#bcManage'), true);
  assert.equal(await page.isVisible('#bcNew'), true);
  // Controls, in order: Pharmacy (All pharmacies, then each pharmacy by name), date range, compare, Sales / Enquiries.
  assert.deepEqual(await page.$$eval('#hqResults .pf-rctl > *', (c) => c.map((x) => x.id)), ['hqStore', 'hqRange', 'hqCompare', 'hqMetric']);
  const opts = await page.$$eval('#hqStore option', (o) => o.map((x) => [x.value, x.textContent]));
  assert.deepEqual(opts[0], ['all', 'All pharmacies']);
  assert.deepEqual(opts.slice(1).map((o) => o[1]), pharmacies.map((p) => p.name || p.storeCode).sort((a, b) => a.localeCompare(b)));
  assert.equal(await page.inputValue('#hqStore'), 'all');
  assert.equal(await page.inputValue('#hqRange'), '14');
  assert.equal(await page.getAttribute('#hqCompare', 'aria-checked'), 'true');
  assert.deepEqual(await page.$$eval('#hqMetric [role=tab]', (b) => b.map((x) => [x.textContent, x.getAttribute('aria-selected')])), [['Sales', 'true'], ['Enquiries', 'false']]);
  // All pharmacies, last 14 days: both stores added together; nothing in the 14 days before, so ▲ New.
  assert.deepEqual(await page.$$eval('#hqTiles .pf-tile .lbl', (l) => l.map((x) => x.childNodes[0].textContent.trim())), ['Brand enquiries logged', 'Brand-driven sales', 'Pharmacy enquiries logged', 'Pharmacy-driven sales']);
  assert.deepEqual(await tiles(page), { hqTileBrandEnq: 4 + 10 + 3 + 1, hqTileBrandSale: 1 + 5 + 2, hqTileOwnEnq: 2 + 1 + 1, hqTileOwnSale: 1 + 2 + 3 });
  assert.deepEqual(await deltas(page), ['▲ New', '▲ New', '▲ New', '▲ New']);
  assert.match(await page.textContent('#hqTileOwnEnqTip'), /pharmacies' own promotions/);
  // The table: Brand or service, Promotion, Pharmacies, Last 14 days, Previous period, Change. Brand campaigns, then
  // brands, then services; within each, this period most first. "N of M" for all pharmacies; a brand campaign is All.
  assert.deepEqual(await page.$eval('#hqTableBody', (b) => [...b.closest('table').querySelectorAll('thead th')].map((x) => x.textContent)), ['Brand or service', 'SKU', 'Promotion', 'Pharmacies', 'Last 14 days', 'Previous period', 'Change']);
  const all = await table(page);
  const names = all.map((r) => r[0]);
  assert.equal(names[0], 'Lamisil', 'the brand campaign with most sales first');
  assert.ok(names.indexOf('NATIO') > names.indexOf("L'Oréal"), 'brands after brand campaigns');
  assert.ok(names.indexOf('Blood pressure checks') > names.indexOf('NATIO'), 'services after brands, even with the same sales');
  assert.deepEqual(all[0], ['Lamisil', 'No SKU', 'Brand campaign', 'All', '8', '0', '▲ New']);
  assert.deepEqual(all.find((r) => r[0] === "L'Oréal"), ["L'Oréal", 'No SKU', 'Brand campaign', 'All', '0', '0', '0%']);
  assert.deepEqual(all.find((r) => r[0] === 'NATIO'), ['NATIO', 'No SKU', 'Sales Promos', `1 of ${N}`, '3', '0', '▲ New']);
  assert.deepEqual(all.find((r) => r[0] === 'Blood pressure checks'), ['Blood pressure checks', BP_SKU, 'Morning', `2 of ${N}`, '3', '0', '▲ New']);
  assert.equal(all.some((r) => /^(Morning|Sales Promos)$/.test(r[0])), false, 'promotion-level history is not a row');
  // No records and no streak here.
  for (const sel of ['#hqResults .pf-records', '#hqRecords', '#hqStreak', '#hqResults [class*=streak]', '#hqResults [class*=record]']) assert.equal(await page.locator(sel).count(), 0, sel);
  // The chart: a line per brand campaign, brand and service, brand campaigns first.
  assert.equal(await page.textContent('#hqChartT'), 'Sales per day');
  assert.equal((await legend(page))[0], 'Lamisil');
  assert.equal(await page.locator('#hqPlot svg path.pf-prev').count() > 0, true, 'dashed previous-period lines');
  assert.equal(await page.locator('#hqPlot svg path.pf-cur').count(), (await legend(page)).length);

  // One pharmacy: Ocean Grove. The tiles, chart and table switch to it; Pharmacies shows its name.
  const ocean = pharmacies.find((p) => p.storeCode === 'VIC-MP-003');
  await page.selectOption('#hqStore', 'VIC-MP-003');
  await idle(page);
  assert.deepEqual(await tiles(page), { hqTileBrandEnq: 14, hqTileBrandSale: 6, hqTileOwnEnq: 2, hqTileOwnSale: 1 });
  const one = await table(page);
  assert.deepEqual(one[0], ['Lamisil', 'No SKU', 'Brand campaign', ocean.name, '6', '0', '▲ New']);
  assert.deepEqual(one.find((r) => r[0] === 'Blood pressure checks'), ['Blood pressure checks', BP_SKU, 'Morning', ocean.name, '1', '0', '▲ New']);
  assert.equal(one.some((r) => r[0] === 'NATIO'), false, 'NATIO was only logged at Beaumaris');
  assert.ok(one.every((r) => r[3] === ocean.name));
  assert.equal(await page.inputValue('#hqStore'), 'VIC-MP-003');
  // A pharmacy with nothing logged: zeros, brand campaigns still listed.
  await page.selectOption('#hqStore', 'VIC-MP-002');
  await idle(page);
  assert.deepEqual(await tiles(page), { hqTileBrandEnq: 0, hqTileBrandSale: 0, hqTileOwnEnq: 0, hqTileOwnSale: 0 });
  assert.equal((await table(page)).some((r) => r[0] === 'Blood pressure checks'), false);
  // All pharmacies again.
  await page.selectOption('#hqStore', 'all');
  await idle(page);
  assert.equal((await tiles(page)).hqTileBrandSale, 8);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Results: range, compare, Sales / Enquiries and Show work as on the pharmacy Results tab', async () => {
  const { ctx, page, errors } = await openBrands();
  await settle(page);
  await openResults(page);
  // Last 7 days: yesterday's and today's taps now; nine days ago is the previous period.
  await page.selectOption('#hqRange', '7');
  await idle(page);
  assert.equal(await page.textContent('#hqTableNow'), 'Last 7 days');
  assert.deepEqual((await table(page))[0], ['Lamisil', 'No SKU', 'Brand campaign', 'All', '1', '7', '▼ 86%']);
  assert.deepEqual(await tiles(page), { hqTileBrandEnq: 4 + 1, hqTileBrandSale: 1, hqTileOwnEnq: 0, hqTileOwnSale: 0 });
  assert.deepEqual(await deltas(page), ['▼ 62%', '▼ 86%', '▼ 100%', '▼ 100%']);
  // Compare off: no ▲ / ▼ on the tiles and no dashed lines.
  await page.click('#hqCompare');
  assert.equal(await page.getAttribute('#hqCompare', 'aria-checked'), 'false');
  assert.equal(await page.locator('#hqTiles [data-delta]').count(), 0);
  assert.equal(await page.locator('#hqPlot path.pf-prev').count(), 0);
  await page.click('#hqCompare');
  assert.equal(await page.locator('#hqTiles [data-delta]').count(), 4);
  // Enquiries.
  await page.click('#hqMetric [data-m=enquiry]');
  await idle(page);
  assert.equal(await page.textContent('#hqChartT'), 'Enquiries per day');
  assert.deepEqual((await table(page))[0], ['Lamisil', 'No SKU', 'Brand campaign', 'All', '5', '13', '▼ 62%']);
  // Show: By promotion (Brand campaigns first) and Total.
  await page.click('#hqMetric [data-m=sale]');
  await idle(page);
  await page.selectOption('#hqRange', '14');
  await idle(page);
  await page.selectOption('#hqShow', 'promos');
  const promos = await legend(page);
  assert.equal(promos[0], 'Brand campaigns');
  assert.ok(promos.includes('Morning') && promos.includes('Sales Promos'), promos.join(', '));
  await page.selectOption('#hqShow', 'total');
  assert.deepEqual(await legend(page), ['Total']);
  // A legend chip hides and shows its line.
  await page.click('#hqLegend .pf-chip');
  assert.equal(await page.getAttribute('#hqLegend .pf-chip', 'aria-pressed'), 'false');
  assert.equal(await page.locator('#hqPlot path.pf-cur').count(), 0);
  await page.click('#hqLegend .pf-chip');
  assert.equal(await page.locator('#hqPlot path.pf-cur').count(), 1);
  // New Brand Campaign from Results goes back to the cards with the new one open; arrow keys move between tabs.
  await page.click('#bcNew');
  await page.waitForSelector('.bce');
  assert.equal(await page.isVisible('#bcCampaigns'), true);
  assert.equal(await page.isHidden('#hqResults'), true);
  await page.click('.bce-rm');
  await page.focus('#bcTabCampaigns');
  await page.keyboard.press('ArrowRight');
  await idle(page);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'bcTabResults');
  assert.equal(await page.isVisible('#hqResults'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// The frame is narrower than the window when HQ Admin's sidebar is open (256 px), and narrower again on a tablet.
for (const [label, width] of [['desktop', 1210], ['HQ Admin sidebar open', 950], ['tablet', 768], ['tablet, sidebar open', 560], ['phone', 390]]) {
  test(`layout at ${width} px (${label}): no clipping or overlap on either tab`, async () => {
    const { ctx, page, errors } = await openBrands({ viewport: { width, height: 1000 } });
    const overlap = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    await row(page, 'Lamisil').locator('.bc-edit').click();
    const r = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect().toJSON();
      const rows = [...document.querySelectorAll('.bcr')].map((x) => ({ card: box(x.querySelector('.bc')), dots: box(x.querySelector('.bc-edit')) }));
      const fields = [...document.querySelectorAll('.bce input, .bce button')].map(box);
      const tabs = [...document.querySelectorAll('#bcTabs [role=tab]')].map(box);
      return { scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, rows, fields, tabs, card: box(document.querySelector('.bcr .bc')) };
    });
    assert.ok(r.scroll <= r.client, `no sideways scroll (${r.scroll} > ${r.client})`);
    for (const x of r.rows) {
      assert.ok(x.dots.right <= x.card.right && x.dots.left >= x.card.left, 'three dots inside the card');
      assert.ok(x.card.right <= r.client, 'card not clipped');
    }
    for (const f of r.fields) assert.ok(f.left >= r.card.left - 1 && f.right <= r.card.right + 1, 'edit fields inside the card');
    for (const t of r.tabs) assert.ok(t.height >= 44, 'tab targets are at least 44 px');
    await page.click('.bce-done');
    await page.waitForFunction(() => !document.querySelector('.bce'));
    await openResults(page);
    const q = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect().toJSON();
      return {
        scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
        tiles: [...document.querySelectorAll('#hqTiles .pf-tile')].map(box),
        controls: [...document.querySelectorAll('#hqResults .pf-rctl > *')].map(box),
        chips: [...document.querySelectorAll('#hqLegend .pf-chip')].map(box),
        table: box(document.querySelector('#hqResults .pf-table')),
      };
    });
    assert.ok(q.scroll <= q.client, `Results: no sideways scroll (${q.scroll} > ${q.client})`);
    for (let i = 0; i < q.tiles.length; i++) for (let j = i + 1; j < q.tiles.length; j++) assert.equal(overlap(q.tiles[i], q.tiles[j]), false, 'tiles do not overlap');
    for (let i = 0; i < q.controls.length; i++) {
      assert.ok(q.controls[i].right <= q.client + 1, 'controls not clipped');
      assert.ok(q.controls[i].height >= 40, 'controls are tall enough to tap');
      for (let j = i + 1; j < q.controls.length; j++) assert.equal(overlap(q.controls[i], q.controls[j]), false, 'controls do not overlap');
    }
    for (const c of q.chips) assert.ok(c.height >= 44, 'legend chips are at least 44 px');
    assert.ok(q.table.right <= q.client + 1, 'the table scrolls in its own box');
    // Activity log (item 43): the filters wrap, the export stays 40 × 40 at the right, the table scrolls in its own box.
    await page.click('#bcTabLog');
    await page.waitForSelector('#hqLog[aria-busy="false"]', { state: 'attached', timeout: 10000 });
    const g = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect().toJSON();
      return {
        scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
        controls: [...document.querySelectorAll('#hqLog .al-ctl > :not([hidden])')].map(box),
        exp: box(document.querySelector('#alExport')), table: box(document.querySelector('#hqLog .pf-table')),
      };
    });
    assert.ok(g.scroll <= g.client, `Activity log: no sideways scroll (${g.scroll} > ${g.client})`);
    for (let i = 0; i < g.controls.length; i++) {
      assert.ok(g.controls[i].right <= g.client + 1, 'activity log controls not clipped');
      for (let j = i + 1; j < g.controls.length; j++) assert.equal(overlap(g.controls[i], g.controls[j]), false, 'activity log controls do not overlap');
    }
    assert.deepEqual([Math.round(g.exp.width), Math.round(g.exp.height)], [40, 40], 'Export to Excel is 40 × 40');
    assert.ok(g.table.right <= g.client + 1, 'the activity log table scrolls in its own box');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('SKU, RRP and Category: set under the three dots, checked, shown on the card as "SKU … · RRP $… · Category"; the store\'s card shows the SKU', async () => {
  const swisse = (await api('POST', '/api/admin/brand-campaigns', { body: { brand: 'Swisse', campaign: 'Vitamins for winter' } })).body;
  const { ctx, page, errors } = await openBrands();
  const card = row(page, 'Swisse');
  assert.equal(await card.locator('.bc-sku').textContent(), 'No SKU · Uncategorised', 'a campaign without a SKU says so');
  await card.locator('.bc-edit').click();
  assert.equal(await card.locator('[data-f=category]').inputValue(), 'Uncategorised');
  assert.deepEqual(await card.locator('[data-f=category] option').evaluateAll((o) => o.map((x) => x.textContent)), ['Antifungals', 'Sun care', 'Skincare', 'Vitamins', 'Oral care', 'Cough and cold', 'Pain relief', 'Uncategorised']);
  // Explanations are info tooltips only.
  assert.equal(await card.locator('.bce .infotip').count(), 3, 'thumbnail, SKU and RRP');
  await card.locator('[data-f=sku]').fill('sku 41180');
  await card.locator('[data-f=rrp]').fill('24.95');
  await card.locator('[data-f=category]').selectOption('Vitamins');
  await card.locator('.bce-done').click();
  assert.match(await card.locator('.bce-err').textContent(), /no spaces/, 'a SKU with a space is refused before saving');
  await card.locator('[data-f=sku]').fill('sku-41180');
  assert.equal(await card.locator('.bc-sku').textContent(), 'SKU SKU-41180 · RRP $24.95 · Vitamins', 'the card follows every keystroke');
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  const saved = (await api('GET', `/api/admin/brand-campaigns/${swisse.id}`)).body;
  assert.deepEqual([saved.sku, saved.rrp, saved.category], ['SKU-41180', 24.95, 'Vitamins']);
  assert.equal((await storeCard('Swisse')).sku, 'SKU SKU-41180', 'the store view shows the SKU');
  // The RRP is optional and can be cleared; a bad one is refused.
  await card.locator('.bc-edit').click();
  assert.equal(await card.locator('[data-f=rrp]').inputValue(), '24.95');
  await card.locator('[data-f=rrp]').fill('lots');
  await card.locator('.bce-done').click();
  assert.match(await card.locator('.bce-err').textContent(), /dollar amount/);
  await card.locator('[data-f=rrp]').fill('');
  await card.locator('.bce-done').click();
  await page.waitForFunction(() => !document.querySelector('.bce'));
  assert.equal((await api('GET', `/api/admin/brand-campaigns/${swisse.id}`)).body.rrp, null);
  assert.equal(await card.locator('.bc-sku').textContent(), 'SKU SKU-41180 · Vitamins');
  assert.deepEqual(errors, []);
  await ctx.close();
  await api('DELETE', `/api/admin/brand-campaigns/${swisse.id}`);
});

// The .xlsx is a zip with no compression (js/xlsx.js), so its parts can be read straight out of the file.
function zipEntries(buf) {
  const out = {};
  for (let i = 0; i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50;) {
    const size = buf.readUInt32LE(i + 18), nameLen = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28);
    const name = buf.toString('utf8', i + 30, i + 30 + nameLen);
    const start = i + 30 + nameLen + extra;
    out[name] = buf.toString('utf8', start, start + size);
    i = start + size;
  }
  return out;
}
const sheetRows = (xml) => [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>(.*?)<\/t>/g)].map((c) => c[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')));

test('Activity log (item 43): every enquiry, sale and undo error, filtered, paged and exported to Excel; store users cannot open it', async () => {
  const tap = (storeCode, itemId, kind) => api('POST', '/api/admin/promo-taps', { body: { storeCode, promoKind: 'brandCampaign', itemId, kind } });
  // VIC-MP-005: two Lamisil sales and a L'Oréal enquiry, then the last Lamisil sale undone (a mistake).
  assert.equal((await tap('VIC-MP-005', lamisil.id, 'sale')).status, 201);
  assert.equal((await tap('VIC-MP-005', lamisil.id, 'sale')).status, 201);
  assert.equal((await tap('VIC-MP-005', loreal.id, 'enquiry')).status, 201);
  const u = await api('POST', '/api/admin/promo-taps/undo', { body: { storeCode: 'VIC-MP-005', promoKind: 'brandCampaign', itemId: lamisil.id, kind: 'sale' } });
  assert.ok(u.body.undoId, 'the undo is kept as its own event');
  // VIC-MP-004: 26 enquiries, a page and one more.
  for (let i = 0; i < 26; i++) assert.equal((await tap('VIC-MP-004', loreal.id, 'enquiry')).status, 201);

  // Store users can't open it.
  assert.equal((await api('GET', '/api/admin/promo-activity', { token: 'dev-store' })).status, 403);

  const { ctx, page, errors } = await openBrands();
  await settle(page);
  const idleLog = () => page.waitForSelector('#hqLog[aria-busy="false"]', { state: 'attached', timeout: 10000 });
  const rows = () => page.$$eval('#alBody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  const count = () => page.textContent('#alCount');
  await page.click('#bcTabLog');
  await idleLog();
  assert.deepEqual(await page.$$eval('#bcTabs [role=tab]', (b) => b.map((x) => x.getAttribute('aria-selected'))), ['false', 'false', 'true']);
  assert.equal(await page.isHidden('#hqResults'), true);
  // Heading with its tooltip and the count line above the filters; no section label between filters and table.
  const order = await page.evaluate(() => ['alH', 'alCount', 'alStore', 'alBody'].map((id) => document.getElementById(id).getBoundingClientRect().top));
  assert.ok(order[0] < order[1] && order[1] < order[2] && order[2] < order[3], `heading, count, filters, table (${order})`);
  assert.equal(await page.$$eval('#hqLog h2, #hqLog h3', (h) => h.length), 1);
  // The heading is the standard section label (as on the other two tabs) and the count line the PH count line, in the
  // text colour, 8px beneath the heading: they never touch or overlap.
  const head = await page.evaluate(() => {
    const h = document.getElementById('alH'), c = document.getElementById('alCount'), other = document.getElementById('hqTableH');
    const hs = getComputedStyle(h), cs = getComputedStyle(c), os = getComputedStyle(other);
    return { gap: Math.round(c.getBoundingClientRect().top - h.getBoundingClientRect().bottom), sameAsOtherTabs: ['fontSize', 'fontWeight', 'textTransform', 'letterSpacing', 'color'].every((k) => hs[k] === os[k]), transform: hs.textTransform, countColour: cs.color, bodyColour: getComputedStyle(document.body).color, countSize: cs.fontSize, bold: getComputedStyle(c.querySelector('b')).fontWeight };
  });
  assert.equal(head.gap, 8, 'the count line sits 8px beneath the heading');
  assert.equal(head.sameAsOtherTabs, true, "the heading is styled as the other tabs' section headings");
  assert.equal(head.transform, 'uppercase');
  assert.equal(head.countColour, head.bodyColour, 'the count line is in the text colour');
  assert.equal(head.countSize, '14px');
  assert.ok(Number(head.bold) >= 700, 'the numbers are bold');
  assert.match(await page.textContent('#alTip'), /undo error/);
  // Filters in order, the export icon-only at the right end.
  assert.deepEqual(await page.$$eval('#hqLog .al-ctl > *', (c) => c.map((x) => x.id)), ['alStore', 'alRange', 'alCustom', 'alEvent', 'alPromo', 'alExport']);
  assert.equal(await page.inputValue('#alRange'), '3');
  assert.deepEqual(await page.$$eval('#alRange option', (o) => o.map((x) => x.textContent)), ['Today', 'Last 3 days', 'Last 7 days', 'Custom range']);
  assert.deepEqual(await page.$$eval('#alEvent option', (o) => o.map((x) => x.textContent)), ['Enquiries, sales and undo errors', 'Sales only', 'Enquiries only', 'Undo errors only']);
  assert.deepEqual(await page.$$eval('#alPromo option', (o) => o.map((x) => x.textContent)), ['All campaigns and promotions', 'Brand campaigns', 'Sales Promos', 'Morning', 'Afternoon']);
  assert.equal(await page.getAttribute('#alExport', 'aria-label'), 'Export to Excel');
  assert.equal(await page.getAttribute('#alExport', 'title'), 'Export to Excel');
  assert.equal((await page.textContent('#alExport')).trim(), 'download');
  const ctl = await page.evaluate(() => [document.querySelector('#hqLog .al-ctl').getBoundingClientRect().right, document.getElementById('alExport').getBoundingClientRect().right]);
  assert.ok(Math.abs(ctl[0] - ctl[1]) <= 1, 'the export sits at the right end of the filters row');
  assert.deepEqual(await page.$$eval('#hqLog thead th', (t) => t.map((x) => x.textContent)), ['Date', 'Time', 'Store code', 'Pharmacy', 'Event', 'Brand or service', 'SKU', 'Category', 'Campaign or promotion', 'Logged by', 'Transaction API']);

  // One pharmacy: its four rows, newest first; the undone sale keeps its row and the undo is its own.
  await page.selectOption('#alStore', 'VIC-MP-005');
  await idleLog();
  let r = await rows();
  assert.deepEqual(r.map((x) => x[4]), ['Undo (error)', 'Enquiry', 'Sale', 'Sale']);
  assert.deepEqual(r.map((x) => x[5]), ['Lamisil', "L'Oréal", 'Lamisil', 'Lamisil']);
  // No Transaction API token saved yet: the sales say so; the enquiry and the undo have no status.
  assert.deepEqual(r.map((x) => x[10]), ['', '', 'Not set up', 'Not set up']);
  assert.ok(r.every((x) => x[2] === 'VIC-MP-005' && x[8] === 'Brand campaigns' && x[9] === 'admin@example.com'));
  assert.match(r[0][1], /^\d{1,2}:\d{2} (am|pm)$/, 'time of day, Sydney');
  assert.equal(await count(), 'Showing 4 of 4 transactions');
  assert.equal(await page.$eval('#alBody tr .al-ev.undo', (e) => e.textContent), 'Undo (error)');
  assert.equal(await page.isHidden('#alPager'), true);

  // Event filter: undo errors only.
  await page.selectOption('#alEvent', 'undo');
  await idleLog();
  assert.deepEqual((await rows()).map((x) => x[4]), ['Undo (error)']);
  await page.selectOption('#alEvent', 'sale');
  await idleLog();
  assert.equal(await count(), 'Showing 2 of 2 transactions');
  // Campaign or promotion: nothing from Sales Promos here.
  await page.selectOption('#alEvent', 'all');
  await page.selectOption('#alPromo', 'salesPromos');
  await idleLog();
  assert.equal(await count(), 'Showing 0 of 0 transactions');
  await page.selectOption('#alPromo', 'all');
  await idleLog();

  // Export to Excel: an .xlsx with every row for the filters and the same columns.
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#alExport')]);
  assert.match(download.suggestedFilename(), /^activity-log-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const file = await download.path();
  const { readFile } = await import('node:fs/promises');
  const parts = zipEntries(await readFile(file));
  assert.deepEqual(Object.keys(parts).sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
  const sheet = sheetRows(parts['xl/worksheets/sheet1.xml']);
  assert.deepEqual(sheet[0], ['Date', 'Time', 'Store code', 'Pharmacy', 'Event', 'Brand or service', 'SKU', 'Category', 'Campaign or promotion', 'Logged by', 'Transaction API']);
  assert.deepEqual(sheet.slice(1).map((x) => x[4]), ['Undo (error)', 'Enquiry', 'Sale', 'Sale']);
  assert.match(sheet[1][0], /^\d{1,2} [A-Z][a-z]{2} \d{4}$/, 'the date with its year');

  // Paging: 26 enquiries at VIC-MP-004 are two pages; the export still has all 26.
  await page.selectOption('#alStore', 'VIC-MP-004');
  await idleLog();
  assert.equal(await count(), 'Showing 25 of 26 transactions');
  assert.equal(await page.isVisible('#alPager'), true);
  assert.equal(await page.getAttribute('#alPager [aria-current=page]', 'aria-label'), 'Page 1');
  await page.click('#alPager [aria-label="Page 2"]');
  await idleLog();
  assert.equal(await count(), 'Showing 1 of 26 transactions');
  assert.equal((await rows()).length, 1);
  const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#alExport')]);
  assert.equal(sheetRows(zipEntries(await readFile(await d2.path()))['xl/worksheets/sheet1.xml']).length, 27, 'header and every one of the 26 rows');
  // A new filter starts again at page 1.
  await page.selectOption('#alRange', '1');
  await idleLog();
  assert.equal(await count(), 'Showing 25 of 26 transactions');
  // Custom range: two date fields; a start after the end is refused here, not sent.
  await page.selectOption('#alRange', 'custom');
  await idleLog();
  assert.equal(await page.isVisible('#alFrom'), true);
  assert.equal(await count(), 'Showing 25 of 26 transactions');
  await page.fill('#alFrom', '2026-01-10');
  await page.fill('#alTo', '2026-01-01');
  await page.dispatchEvent('#alTo', 'change');
  await page.waitForSelector('#alErr:not([hidden])');
  assert.match(await page.textContent('#alErr'), /start date/);
  assert.equal(await page.isDisabled('#alExport'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Transaction API (item 44): each sale\'s publish status in the Activity log, the reason in a tooltip; an undo of a sent sale reads Not corrected', async () => {
  // Saved as an administrator would in Settings (the editor's Settings card is tested in editor.e2e.mjs).
  assert.equal((await api('PUT', '/api/admin/settings/transaction-api', { body: { token: 'txn-ingest-dev-token-1234' } })).status, 200);
  await api('PATCH', `/api/admin/brand-campaigns/${loreal.id}`, { body: { sku: 'LOR-SUN-50', rrp: 24.95 } });
  const tap = (kind) => api('POST', '/api/admin/promo-taps', { body: { storeCode: 'VIC-MP-002', promoKind: 'brandCampaign', itemId: loreal.id, kind } });
  // The API down: pending. Then up: sent on the retry, once.
  dev.transactionApi.down = true;
  const pending = (await tap('sale')).body.event;
  assert.equal(pending.publish.status, 'pending');
  dev.transactionApi.down = false;
  const sent = (await tap('sale')).body.event;
  assert.equal(sent.publish.status, 'sent');
  assert.equal((await tap('enquiry')).body.event.publish, undefined, 'an enquiry is not sent');
  // The last sale undone after it was sent: no RETURN, the undo reads Not corrected.
  await api('POST', '/api/admin/promo-taps/undo', { body: { storeCode: 'VIC-MP-002', promoKind: 'brandCampaign', itemId: loreal.id, kind: 'sale' } });
  const posted = dev.transactionApi.calls.filter((c) => c.body && c.body.transactions && c.body.transactions.length).flatMap((c) => c.body.transactions);
  assert.ok(posted.every((t) => t.items.every((i) => i.item_type === 'SALE')), 'never a RETURN');

  const { ctx, page, errors } = await openBrands();
  await settle(page);
  const idleLog = () => page.waitForSelector('#hqLog[aria-busy="false"]', { state: 'attached', timeout: 10000 });
  await page.click('#bcTabLog');
  await idleLog();
  await page.selectOption('#alStore', 'VIC-MP-002');
  await idleLog();
  const cells = () => page.$$eval('#alBody tr', (rs) => rs.map((r) => [r.cells[4].textContent.trim(), r.cells[10].textContent.trim(), (r.cells[10].querySelector('.al-pub') || {}).title || '']));
  let r = await cells();
  assert.deepEqual(r.map((x) => [x[0], x[1]]), [['Undo (error)', 'Not corrected'], ['Enquiry', ''], ['Sale', 'Sent'], ['Sale', 'Pending']]);
  assert.match(r[0][2], /already sent.*no voids/i, 'the reason, in the tooltip');
  assert.match(r[3][2], /HTTP 503/);
  assert.match(r[2][2], /^Event [0-9a-f-]{36}\.$/);
  // Each status cell has a dot, and the reason is read out too.
  assert.equal(await page.$$eval('#alBody .al-pub .dot', (d) => d.length), 3);
  assert.match(await page.getAttribute('#alBody tr:last-child .al-pub', 'aria-label'), /^Pending\. /);
  // Send pending now (Settings), then the log again: sent.
  const sp = await api('POST', '/api/admin/settings/transaction-api/send-pending');
  assert.equal(sp.body.sent, 1);
  await page.selectOption('#alEvent', 'sale');
  await idleLog();
  r = await cells();
  assert.deepEqual(r.map((x) => x[1]), ['Sent', 'Sent']);
  assert.equal(dev.transactionApi.stored.size, 2, 'two sales, two transactions: the retry was not a duplicate');
  assert.deepEqual(errors, []);
  await ctx.close();
  await api('DELETE', '/api/admin/settings/transaction-api/token');
});
