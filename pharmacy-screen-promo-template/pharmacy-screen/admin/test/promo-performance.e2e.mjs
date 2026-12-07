// End-to-end tests for Promo Performance, the page a store user lands on from Retail Admin (REQUIREMENTS.md item 34,
// admin/js/performance.js): the real editor in Chromium against the real config API (in memory, admin/tools/
// dev-server.mjs, loaded with the seed). The access token "dev-store" is a store user for VIC-MP-003, as a Retail
// Admin session makes one. No network, no cloud.
//
//   cd pharmacy-screen-promo-template/pharmacy-screen/admin && npm run test:perf

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { sydneyDay, sydneyWeekStart } = require('../../config-api/src/promo-performance.js');

const STORE = 'VIC-MP-003';
let dev, browser, lamisil, loreal;

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// Earlier taps for Lamisil at this store, written straight into its counters: 4 enquiries and 1 sale yesterday
// (in this week unless today is a Monday) and 10 enquiries and 5 sales nine days ago (before this week).
const now = new Date().toISOString();
const today = sydneyDay(now), weekStart = sydneyWeekStart(now);
const yesterday = addDays(today, -1), older = addDays(today, -9);
const inWeek = yesterday >= weekStart;

before(async () => {
  dev = await startDevServer({ quiet: true });
  browser = await chromium.launch();
  lamisil = (await api('POST', '/api/admin/brand-campaigns', { body: { brand: 'Lamisil', campaign: 'Tinea and fungal nail treatment', thumbnailLabel: 'Ask us', thumbnailHeadline: 'Treat tinea fast' } })).body;
  loreal = (await api('POST', '/api/admin/brand-campaigns', { body: { brand: "L'Oréal", campaign: 'Summer sun care range', thumbnailHeadline: 'Summer sun care' } })).body;
  assert.ok(lamisil && lamisil.id && loreal && loreal.id, 'brand campaigns created');
  const key = `brand:${lamisil.id}`; // a brand campaign's counter key (config-api/src/promo-performance.js)
  await dev.store.transaction(async (tx) => {
    tx.set('promoTapCounts', STORE, {
      storeCode: STORE,
      total: { [key]: { enquiry: 14, sale: 6 } },
      days: { [yesterday]: { [key]: { enquiry: 4, sale: 1 } }, [older]: { [key]: { enquiry: 10, sale: 5 } } },
      today: { day: yesterday, stacks: { [key]: { enquiry: ['old-1'], sale: [] } } },
      names: { [key]: { name: 'Lamisil', detail: 'Tinea and fungal nail treatment' } },
    });
  });
});
after(async () => {
  if (browser) await browser.close();
  if (dev) await dev.close();
});

async function open({ token = 'dev-store', viewport = { width: 1210, height: 1000 }, path = '/admin/' } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  return { ctx, page, errors };
}
const card = (page, name) => page.locator('.bc', { has: page.locator('.bc-brand', { hasText: name }) });
const row = (page, name) => page.locator('.pr', { has: page.locator('.pr-name', { hasText: name }) });
const item = (page, name) => page.locator('.pi', { has: page.locator('.pi-t b', { hasText: new RegExp(`^${name}$`) }) });
const itemNames = (page) => page.$$eval('.pi .pi-t b', (b) => b.map((x) => x.textContent));
const counts = (loc) => loc.evaluate((el) => ({ enquiry: +el.querySelector('[data-n=enquiry]').textContent, sale: +el.querySelector('[data-n=sale]').textContent }));
const readTiles = (page) => page.evaluate(() => Object.fromEntries(['pfTileBrandEnq', 'pfTileBrandSale', 'pfTileOwnEnq', 'pfTileOwnSale'].map((id) => [id, +document.querySelector(`#${id} [data-v]`).textContent])));
// Results (item 39): wait until the newest range or measure has loaded.
const resultsLoaded = (page) => page.waitForFunction(() => { const r = window.pharmacyAdmin.results; return r && !r.loading && !!r.data; }, null, { timeout: 10000 });
async function showResults(page) {
  await page.click('#pfTabResults');
  await resultsLoaded(page);
}
async function showScreens(page) { await page.click('#pfTabScreens'); }
// The four tiles, which live on the Results tab (Last 14 days by default): open Results, read them, come back.
async function tiles(page, range = 14) {
  await showResults(page);
  if (+(await page.inputValue('#pfRange')) !== range) { await page.selectOption('#pfRange', String(range)); await resultsLoaded(page); }
  const t = await readTiles(page);
  await showScreens(page);
  return t;
}
const settle = (page) => page.waitForFunction(() => !document.querySelector('#pfErr:not([hidden])'), null, { timeout: 5000 });
const serverTotals = async () => (await api('GET', `/api/admin/promo-totals?storeCode=${STORE}`, { token: 'dev-store' })).body;
const serverRow = async (kind, id) => (await serverTotals()).rows.find((r) => r.promoKind === kind && r.itemId === id);
const waitServer = async (kind, id, period, want) => {
  for (let i = 0; i < 50; i++) {
    const r = await serverRow(kind, id);
    if (r && r[period].enquiry === want.enquiry && r[period].sale === want.sale) return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  assert.fail(`server totals for ${kind}:${id} never reached ${JSON.stringify(want)}`);
};
async function menuItems(page, loc) {
  await loc.locator('.pf-dots').click();
  await page.waitForSelector('.pf-menu:not([hidden])');
  const items = await loc.locator('.pf-menu [role=menuitem]').evaluateAll((els) => els.map((e) => ({ text: e.textContent.trim().replace(/^(undo|edit_square|pause_circle|play_circle)/, ''), disabled: e.disabled })));
  return items;
}

test('a store user lands on Promo Performance: title, count line, brand campaigns above their own promotions', async () => {
  const { ctx, page, errors } = await open();
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'performance');
  assert.equal(await page.textContent('#pageTitle'), 'Promo Performance');
  assert.equal(await page.title(), 'Promo Performance');
  assert.equal(await page.isVisible('#titleInfo'), true, 'the title has an info tooltip');
  assert.match(await page.textContent('#titleTip'), /Log an enquiry or Log a sale/);
  assert.equal(await page.isHidden('#app'), true, 'the promotion editor waits behind Manage promotions');
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur), null, 'the editor has not loaded the pharmacy yet');
  // Only Sales Promos, Morning and Afternoon have an Active / Inactive state; Closed and Seasonal are never counted.
  assert.equal((await page.textContent('#pfCount')).trim(), '2 brand campaigns · 3 active pharmacy promotions');
  // No period switch on On your screens (the counts are today's; other periods are on Results).
  assert.equal(await page.locator('#pfPeriod').count(), 0, 'no Today / This week / Totals to date switch');
  assert.deepEqual(await page.$$eval('#pfScreens [role=tablist]', (t) => t.map((x) => x.getAttribute('aria-label'))), [], 'no switch of any kind above the brand campaigns');
  assert.doesNotMatch(await page.textContent('#pfScreens'), /This week|Totals to date/);
  // Two tabs (item 39), On your screens first and selected; the four tiles are on Results, not above the tabs.
  assert.deepEqual(await page.$$eval('#pfTabs [role=tab]', (b) => b.map((x) => [x.textContent, x.getAttribute('aria-selected')])), [['campaignOn your screens', 'true'], ['monitoringResults', 'false']]);
  assert.equal(await page.isVisible('#pfScreens'), true);
  assert.equal(await page.isHidden('#pfResults'), true);
  assert.equal(await page.locator('#pfScreens .pf-tile, #perfView > .pf-tiles').count(), 0, 'no tiles on On your screens');
  assert.equal(await page.evaluate(() => !!(document.getElementById('pfTabs').compareDocumentPosition(document.getElementById('pfTiles')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'the tiles come after the tabs');
  // Brand campaigns first, then the pharmacy's own promotions, in the editor's tab order.
  assert.equal(await page.evaluate(() => !!(document.getElementById('pfBrands').compareDocumentPosition(document.getElementById('pfOwn')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  assert.deepEqual(await page.$$eval('.bc-brand', (b) => b.map((x) => x.textContent)), ['Lamisil', "L'Oréal"]);
  assert.deepEqual(await page.$$eval('.pr-name', (b) => b.map((x) => x.textContent.replace(/^(sell|campaign|schedule|celebration)/, ''))), ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Seasonal']);
  // What the screens are promoting (item 38) sits between them: the Sales Promos brands first, then the seeded Morning
  // and Afternoon services, each once with the promotions featuring it; the promotions have no counts and no Log buttons.
  assert.equal(await page.evaluate(() => !!(document.getElementById('pfBrands').compareDocumentPosition(document.getElementById('pfItems')) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(document.getElementById('pfItems').compareDocumentPosition(document.getElementById('pfOwn')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  assert.equal(await page.textContent('#pfItemsH'), 'What your screens are promoting info' + await page.textContent('#pfItemsTip'));
  assert.deepEqual(await itemNames(page), ['TOSHI', 'CETAPHIL', 'NATIO', 'BLACKMORES', 'Blood pressure checks', 'MedsCheck', 'Weekly medicine packs', 'Vaccinations', 'Sleep apnoea', 'Ear piercing']);
  const kinds = await page.$$eval('#pfItems .pi', (r) => r.map((x) => x.dataset.kind));
  assert.ok(kinds.includes('brand') && kinds.includes('service') && kinds.lastIndexOf('brand') < kinds.indexOf('service'), `every brand row above every service row (${kinds.join(', ')})`);
  assert.equal(await item(page, 'Sleep apnoea').locator('.pi-t small').textContent(), 'Service · In: Afternoon · SKU PHS-SLEEP-APNOEA');
  assert.equal(await item(page, 'NATIO').locator('.pi-t small').textContent(), 'Brand · In: Sales Promos · No SKU');
  assert.equal(await page.locator('.pi .pf-log').count(), 20, 'Log an enquiry and Log a sale on every service and brand');
  assert.deepEqual((await menuItems(page, item(page, 'NATIO'))).map((i) => i.text), ['Undo last enquiry', 'Undo last sale']);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.pr .pf-log, .pr .pr-counts').count(), 0, 'no Log buttons or counts on a promotion');
  assert.equal(await page.textContent('#pfOwnH'), 'Your promotions info' + await page.textContent('#pfOwnTip'));
  // Your promotions: one list in tab order, each by its own name. Sales Promos, Morning and Afternoon have an Active
  // switch (≥ 44 px) on the row; Closed and Seasonal have none; there is no Inactive group.
  assert.deepEqual(await page.$$eval('.pr', (r) => r.map((x) => [x.querySelector('.pr-name span:last-child').textContent, x.querySelector('[role=switch]') ? x.querySelector('[role=switch]').getAttribute('aria-checked') : null])),
    [['Sales Promos', 'true'], ['Morning', 'true'], ['Afternoon', 'true'], ['Closed', null], ['Seasonal', null]]);
  assert.equal(await row(page, 'Morning').locator('.pr-switch .pr-stl').textContent(), 'Active');
  assert.equal(await row(page, 'Morning').locator('.pr-switch').getAttribute('aria-label'), 'Morning active');
  for (const h of await page.$$eval('.pr-switch', (b) => b.map((x) => x.getBoundingClientRect().height))) assert.ok(h >= 44, `a switch is ${h}px tall`);
  assert.equal(await page.locator('#pfOffBtn, #pfOffList').count(), 0, 'no Inactive (N) group');
  for (const name of ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Seasonal']) {
    assert.deepEqual(await menuItems(page, row(page, name)), [{ text: 'Edit promotion', disabled: false }], `${name}: only Edit promotion`);
    await page.keyboard.press('Escape');
  }
  // A brand card is exactly as head office set it: thumbnail at 330:400, brand, campaign line, "Managed by head
  // office"; no status, schedule or dates, and nothing to edit.
  const lam = card(page, 'Lamisil');
  assert.equal(await lam.locator('.bc-camp').textContent(), 'Tinea and fungal nail treatment');
  assert.match(await lam.locator('.bc-lock').textContent(), /lock\s*Managed by head office/);
  assert.match(await lam.locator('.bc-thumb').textContent(), /Ask us\s*Treat tinea fast/);
  const box = await lam.locator('.bc-thumb').boundingBox();
  assert.ok(Math.abs(box.width / box.height - 330 / 400) < 0.02, `thumbnail ratio ${box.width}x${box.height}`);
  for (const t of await page.$$eval('.bc', (c) => c.map((x) => x.textContent))) {
    assert.doesNotMatch(t, /playing|scheduled|schedule|starts|until|status|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i);
  }
  assert.equal(await page.locator('.bc input, .bc textarea, .bc select, .bc [contenteditable]').count(), 0);
  assert.deepEqual((await menuItems(page, lam)).map((i) => i.text), ['Undo last enquiry', 'Undo last sale'], 'no Edit on a brand campaign');
  await page.keyboard.press('Escape');
  // No screen or display status, and no "recently logged" list, anywhere on the page.
  assert.doesNotMatch(await page.textContent('#perfView'), /display status|screen status|online|offline|recently logged/i);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Log an enquiry and Log a sale: the card shows today\'s counts, the tiles count up and the server keeps every period', async () => {
  const { ctx, page, errors } = await open();
  const lam = card(page, 'Lamisil');
  // Before: today nothing on the card; the server has yesterday's taps this week and everything to date.
  const weekBefore = inWeek ? { enquiry: 4, sale: 1 } : { enquiry: 0, sale: 0 };
  assert.deepEqual(await counts(lam), { enquiry: 0, sale: 0 });
  // Yesterday's tap is not undoable today.
  assert.deepEqual(await menuItems(page, lam), [{ text: 'Undo last enquiry', disabled: true }, { text: 'Undo last sale', disabled: true }]);
  await page.keyboard.press('Escape');

  await lam.locator('.pf-log[data-k=enquiry]').click();
  await lam.locator('.pf-log[data-k=enquiry]').click();
  await lam.locator('.pf-log[data-k=sale]').click();
  assert.deepEqual(await counts(lam), { enquiry: 2, sale: 1 });
  // Results' tiles: Last 14 days has today's, yesterday's and nine days ago's; Last 7 days not the oldest.
  const t = await tiles(page);
  assert.deepEqual([t.pfTileBrandEnq, t.pfTileBrandSale, t.pfTileOwnEnq, t.pfTileOwnSale], [16, 7, 0, 0]);
  const t7 = await tiles(page, 7);
  assert.deepEqual([t7.pfTileBrandEnq, t7.pfTileBrandSale], [6, 2]);
  await waitServer('brandCampaign', lamisil.id, 'today', { enquiry: 2, sale: 1 });
  await settle(page);
  // One tap, one event: three taps are three events, each with this store, no product or value.
  assert.equal((await dev.store.list('promoTaps')).filter((e) => e.itemId === lamisil.id).length, 3);
  // A sale also carries its Transaction API publish status (item 44); nothing else is added, and an enquiry has none.
  for (const e of await dev.store.list('promoTaps')) {
    assert.deepEqual(Object.keys(e).filter((k) => k !== 'publish').sort(), ['at', 'category', 'day', 'group', 'id', 'itemId', 'kind', 'name', 'promoKind', 'rrp', 'sku', 'storeCode', 'userEmail', 'userId']);
    assert.equal('publish' in e, e.kind === 'sale', `${e.kind}: publish only on a sale`);
  }

  // The card stays on today's counts (there is no period switch); the server still keeps the week and the total.
  await waitServer('brandCampaign', lamisil.id, 'week', { enquiry: weekBefore.enquiry + 2, sale: weekBefore.sale + 1 });
  await waitServer('brandCampaign', lamisil.id, 'toDate', { enquiry: 16, sale: 7 });
  assert.deepEqual(await counts(lam), { enquiry: 2, sale: 1 });
  // Another card is untouched.
  assert.deepEqual(await counts(card(page, "L'Oréal")), { enquiry: 0, sale: 0 });

  // After a reload the numbers come from the server.
  await page.reload();
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  assert.deepEqual(await counts(card(page, 'Lamisil')), { enquiry: 2, sale: 1 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('three dots → Undo last sale takes one off; with nothing to undo the item is greyed out', async () => {
  const { ctx, page, errors } = await open();
  const lam = card(page, 'Lamisil');
  const before = await counts(lam);
  assert.ok(before.sale >= 1, 'a sale logged today by the previous test');
  let items = await menuItems(page, lam);
  assert.deepEqual(items.map((i) => i.disabled), [false, false]);
  // The menu opens with focus on its first item; Escape closes it and gives focus back to the three dots.
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim().replace(/^undo/, '')), 'Undo last enquiry');
  await lam.locator('.pf-menu [data-act=undo][data-k=sale]').click();
  assert.equal(await lam.locator('.pf-menu').isHidden(), true);
  assert.deepEqual(await counts(lam), { enquiry: before.enquiry, sale: before.sale - 1 });
  await waitServer('brandCampaign', lamisil.id, 'today', { enquiry: before.enquiry, sale: before.sale - 1 });
  await settle(page);
  // Every sale logged today undone: Undo last sale is greyed out and does nothing.
  for (let s = before.sale - 1; s > 0; s--) {
    await lam.locator('.pf-dots').click();
    await lam.locator('.pf-menu [data-act=undo][data-k=sale]').click();
    await waitServer('brandCampaign', lamisil.id, 'today', { enquiry: before.enquiry, sale: s - 1 });
  }
  items = await menuItems(page, lam);
  assert.deepEqual(items, [{ text: 'Undo last enquiry', disabled: false }, { text: 'Undo last sale', disabled: true }]);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('pf-dots')), true);
  // A brand campaign with nothing logged: both greyed out.
  assert.deepEqual((await menuItems(page, card(page, "L'Oréal"))).map((i) => i.disabled), [true, true]);
  // A click outside closes the menu.
  await page.click('#pageTitle');
  assert.equal(await page.locator('.pf-menu:not([hidden])').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// Active / Inactive (REQUIREMENTS.md item 37). Logging is never at promotion level: no Log buttons on these rows.
const stateOf = async (promotionId) => {
  const ph = (await api('GET', '/api/admin/pharmacies', { token: 'dev-store' })).body.find((p) => p.storeCode === STORE);
  return { ph, st: ph.promotionStates && ph.promotionStates[promotionId] };
};
const waitState = async (promotionId, active) => {
  for (let i = 0; i < 50; i++) {
    const r = await stateOf(promotionId);
    if (r.st && r.st.active === active) return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  assert.fail(`${promotionId} never became ${active ? 'active' : 'inactive'} on the server`);
};
const rowNames = (page, sel) => page.$$eval(sel, (b) => b.map((x) => x.textContent.replace(/^(sell|campaign|schedule|celebration)/, '')));

// What the screens are promoting (REQUIREMENTS.md item 38): this store's Morning features flu vaccinations and
// medication reviews, its Afternoon medication reviews and blood pressure checks (the ticket's test steps).
async function withServices(fn) {
  const ph = (await dev.store.list('pharmacies')).find((p) => p.storeCode === STORE);
  const before = structuredClone(ph);
  const slot = (label) => ({ label, icon: 'medical_services', title: label, sub: '', line1: '', line2: '' });
  await dev.store.transaction(async (tx) => tx.set('pharmacies', ph.id, {
    ...ph,
    content: { ...(ph.content || {}), 'seed-promotion-morning': { slots: [slot('Flu vaccine'), slot('Medicine review')] }, 'seed-promotion-afternoon': { slots: [slot('Medicine review'), slot('Blood pressure')] } },
    detached: { ...(ph.detached || {}), 'seed-promotion-morning': ['slots'], 'seed-promotion-afternoon': ['slots'] },
  }));
  try { await fn(); } finally {
    const now = await dev.store.get('pharmacies', ph.id);
    await dev.store.transaction(async (tx) => tx.set('pharmacies', ph.id, { ...now, content: before.content, detached: before.detached }));
  }
}

test('what the screens are promoting: one row per service and brand of the active promotions, logged against; a promotion marked inactive takes away what only it featured and brings it back with its counts', async () => withServices(async () => {
  const afternoonId = (await api('GET', '/api/admin/promotions', { token: 'dev-store' })).body.find((p) => p.name === 'Afternoon').id;
  // Counts logged against a promotion itself before item 38 are history only: in the counters, never shown here.
  await dev.store.transaction(async (tx) => {
    const c = await tx.get('promoTapCounts', STORE);
    tx.set('promoTapCounts', STORE, { ...c, total: { ...c.total, [`own:${afternoonId}`]: { enquiry: 2, sale: 1 } } });
  });
  assert.equal((await api('POST', '/api/admin/promo-taps', { token: 'dev-store', body: { storeCode: STORE, promoKind: 'own', itemId: afternoonId, kind: 'sale' } })).status, 400, 'no new promotion-level taps');
  const { ctx, page, errors } = await open();
  // 1. Medication reviews once, "In: Morning, Afternoon"; Log buttons on every item, none on a promotion.
  assert.deepEqual(await itemNames(page), ['TOSHI', 'CETAPHIL', 'NATIO', 'BLACKMORES', 'Flu vaccinations', 'Medication reviews', 'Blood pressure checks']);
  assert.equal(await item(page, 'Medication reviews').locator('.pi-t small').textContent(), 'Service · In: Morning, Afternoon · SKU PHS-MED-REVIEW');
  assert.equal(await item(page, 'Flu vaccinations').locator('.pi-t small').textContent(), 'Service · In: Morning · SKU PHS-FLU-VACC');
  assert.equal(await item(page, 'NATIO').locator('.pi-t small').textContent(), 'Brand · In: Sales Promos · No SKU', 'a brand without a SKU says so');
  assert.equal(await item(page, 'Blood pressure checks').locator('.pf-log').count(), 2);
  assert.equal(await page.locator('.pr .pf-log').count(), 0, 'no Log enquiry / Log sale on promotion rows');
  const t0 = await tiles(page, 28);
  assert.deepEqual([t0.pfTileOwnEnq, t0.pfTileOwnSale], [0, 0], 'promotion-level history is not in the pharmacy tiles');

  // 2. A sale on a Sales Promos brand: its row and Pharmacy-driven sales go up; the server keeps it with its name
  // and the promotion featuring it.
  await item(page, 'NATIO').locator('.pf-log[data-k=sale]').click();
  assert.deepEqual(await counts(item(page, 'NATIO')), { enquiry: 0, sale: 1 });
  const natio = await waitServer('brand', 'natio', 'today', { enquiry: 0, sale: 1 });
  assert.equal((await tiles(page)).pfTileOwnSale, 1);
  assert.equal(natio.name, 'NATIO');
  assert.deepEqual(natio.featuredIn.map((f) => f.name), ['Sales Promos']);
  // A sale and an enquiry on blood pressure checks, a sale on medication reviews.
  const bp = item(page, 'Blood pressure checks');
  await bp.locator('.pf-log[data-k=sale]').click();
  await bp.locator('.pf-log[data-k=enquiry]').click();
  await item(page, 'Medication reviews').locator('.pf-log[data-k=sale]').click();
  const bpServer = await waitServer('service', 'seed-service-bp', 'today', { enquiry: 1, sale: 1 });
  assert.deepEqual(bpServer.featuredIn.map((f) => f.name), ['Afternoon']);
  assert.deepEqual((await waitServer('service', 'seed-service-review', 'today', { enquiry: 0, sale: 1 })).featuredIn.map((f) => f.name), ['Morning', 'Afternoon']);
  assert.equal((await tiles(page)).pfTileOwnSale, 3);
  const tap = (await dev.store.list('promoTaps')).find((e) => e.itemId === 'natio');
  assert.deepEqual(Object.keys(tap).filter((k) => k !== 'publish').sort(), ['at', 'category', 'day', 'featuredIn', 'group', 'id', 'itemId', 'kind', 'name', 'promoKind', 'rrp', 'sku', 'storeCode', 'userEmail', 'userId']);
  // Item 42: a library service's SKU and category are stored with the tap.
  const bpTap = (await dev.store.list('promoTaps')).find((e) => e.itemId === 'seed-service-bp');
  assert.deepEqual([bpTap.sku, bpTap.rrp], ['PHS-BP-CHECK', null]);
  await settle(page);

  // 3. Afternoon switched off: blood pressure checks drops off, medication reviews stays (still in Morning).
  const afternoon = row(page, 'Afternoon');
  assert.deepEqual(await menuItems(page, afternoon), [{ text: 'Edit promotion', disabled: false }]);
  await page.keyboard.press('Escape');
  await afternoon.locator('.pr-switch').click();
  assert.equal(await afternoon.locator('.pr-switch').getAttribute('aria-checked'), 'false');
  assert.equal(await afternoon.locator('.pr-stl').textContent(), 'Inactive');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('pr-switch') && document.activeElement.closest('.pr').dataset.name), 'Afternoon', 'focus stays on the switch');
  assert.equal(await page.locator('#pfOffBtn').count(), 0, 'it stays in its place: no Inactive group');
  assert.equal((await page.textContent('#pfCount')).trim(), '2 brand campaigns · 2 active pharmacy promotions');
  assert.deepEqual(await rowNames(page, '.pr .pr-name'), ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Seasonal']);
  assert.deepEqual(await itemNames(page), ['TOSHI', 'CETAPHIL', 'NATIO', 'BLACKMORES', 'Flu vaccinations', 'Medication reviews']);
  assert.equal(await item(page, 'Medication reviews').locator('.pi-t small').textContent(), 'Service · In: Morning · SKU PHS-MED-REVIEW');
  assert.equal((await tiles(page)).pfTileOwnSale, 3, 'the counts are kept');
  const saved = await waitState(afternoonId, false);
  // The next tap on medication reviews records only Morning.
  await item(page, 'Medication reviews').locator('.pf-log[data-k=enquiry]').click();
  assert.deepEqual((await waitServer('service', 'seed-service-review', 'today', { enquiry: 1, sale: 1 })).featuredIn.map((f) => f.name), ['Morning']);
  // Switched on again: blood pressure checks comes back, with its counts.
  assert.equal(await afternoon.locator('.pf-log').count(), 0);
  await afternoon.locator('.pr-switch').click();
  assert.equal(await afternoon.locator('.pr-switch').getAttribute('aria-checked'), 'true');
  assert.deepEqual(await rowNames(page, '.pr .pr-name'), ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Seasonal']);
  assert.deepEqual(await itemNames(page), ['TOSHI', 'CETAPHIL', 'NATIO', 'BLACKMORES', 'Flu vaccinations', 'Medication reviews', 'Blood pressure checks']);
  assert.deepEqual(await counts(item(page, 'Blood pressure checks')), { enquiry: 1, sale: 1 });
  await waitState(afternoonId, true);

  // 4. Undo last sale on a service: its counts go down, here and on the server.
  await item(page, 'Blood pressure checks').locator('.pf-dots').click();
  await item(page, 'Blood pressure checks').locator('.pf-menu [data-act=undo][data-k=sale]').click();
  assert.deepEqual(await counts(item(page, 'Blood pressure checks')), { enquiry: 1, sale: 0 });
  await waitServer('service', 'seed-service-bp', 'today', { enquiry: 1, sale: 0 });
  assert.equal((await tiles(page)).pfTileOwnSale, 2);
  assert.deepEqual((await menuItems(page, item(page, 'Blood pressure checks'))).map((i) => i.disabled), [false, true]);
  await page.keyboard.press('Escape');
  // After a reload the numbers come from the server.
  await page.reload();
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  assert.deepEqual(await counts(item(page, 'NATIO')), { enquiry: 0, sale: 1 });
  assert.deepEqual(await counts(item(page, 'Medication reviews')), { enquiry: 1, sale: 1 });
  // Each Active / Inactive change is in the audit log: who, when, before and after.
  const audit = (await api('GET', `/api/admin/audit?entity=pharmacy&entityId=${saved.ph.id}`)).body.filter((e) => e.promotionId === afternoonId && e.promotionState);
  assert.deepEqual(audit.map((e) => `${e.promotionState.before}>${e.promotionState.after}`), ['inactive>active', 'active>inactive']);
  assert.ok(audit.every((e) => e.actorUid && e.at));
  await settle(page);
  assert.deepEqual(errors, []);
  await ctx.close();
}));

// Results (REQUIREMENTS.md item 39): range, compare, Sales / Enquiries, Show, legend chips and the table, from
// GET /api/admin/promo-series; a sale logged on On your screens is in today's point when Results is opened.
test('Results: range, compare to the previous period, Sales / Enquiries, Show and legend chips drive the tiles, chart and table; a sale just logged is in today\'s point', async () => {
  // Blood pressure checks: 4 sales eight days ago (the previous period of Last 7 days, inside Last 14 days).
  const eightAgo = addDays(today, -8), bpKey = 'svc:seed-service-bp';
  await dev.store.transaction(async (tx) => {
    const c = await tx.get('promoTapCounts', STORE);
    const day = { ...(c.days[eightAgo] || {}), [bpKey]: { enquiry: 0, sale: 4 } };
    tx.set('promoTapCounts', STORE, { ...c, days: { ...c.days, [eightAgo]: day }, names: { ...c.names, [bpKey]: c.names[bpKey] || { name: 'Blood pressure checks', featuredIn: [{ id: 'seed-promotion-afternoon', name: 'Afternoon' }] } } });
  });
  const { ctx, page, errors } = await open();
  const R = () => page.evaluate(() => window.pharmacyAdmin.results);
  await showResults(page);
  assert.deepEqual(await page.$$eval('#pfTabs [role=tab]', (b) => b.map((x) => x.getAttribute('aria-selected'))), ['false', 'true']);
  assert.equal(await page.isHidden('#pfScreens'), true);
  // Defaults: Last 14 days, compare on, Sales, Brands and services.
  assert.equal(await page.inputValue('#pfRange'), '14');
  assert.deepEqual(await page.$$eval('#pfRange option', (o) => o.map((x) => x.textContent)), ['Last 7 days', 'Last 14 days', 'Last 28 days']);
  assert.equal(await page.getAttribute('#pfCompare', 'aria-checked'), 'true');
  assert.deepEqual(await page.$$eval('#pfMetric [role=tab]', (b) => b.map((x) => [x.textContent, x.getAttribute('aria-selected')])), [['Sales', 'true'], ['Enquiries', 'false']]);
  assert.equal(await page.inputValue('#pfShow'), 'items');
  assert.equal(await page.textContent('#pfChartT'), 'Sales per day');
  assert.equal(await page.textContent('#pfTableNow'), 'Last 14 days');
  assert.deepEqual(await page.$$eval('#pfResults .pf-table thead th', (t) => t.map((x) => x.textContent)), ['Brand or service', 'SKU', 'Promotion', 'Last 14 days', 'Previous period', 'Change']);
  let r = await R();
  assert.equal(r.data.days.length, 14);
  assert.equal(r.data.days[13], today);
  // A line per brand campaign, brand and service (brand campaigns first), each with a dashed previous-period twin.
  const chips = () => page.$$eval('.pf-chip', (c) => c.map((x) => [x.textContent, x.getAttribute('aria-pressed')]));
  const names = (await chips()).map(([n]) => n);
  assert.deepEqual(names.slice(0, 2), ['Lamisil', "L'Oréal"]);
  assert.ok(names.includes('Blood pressure checks') && names.includes('NATIO'), names.join(', '));
  assert.equal(await page.locator('#pfPlot g[data-line]').count(), names.length);
  assert.equal(await page.locator('#pfPlot .pf-prev').count(), names.length);
  assert.equal(await page.locator('#pfTiles [data-delta]').count(), 4, 'a ▲ / ▼ badge on every tile');
  assert.match(await page.textContent('#pfTileBrandSale [data-delta]'), /^(▲|▼|0%)/);
  // The table: by this period, most first.
  const nowCol = await page.$$eval('#pfTableBody tr', (rows) => rows.map((x) => +x.children[3].textContent));
  assert.deepEqual(nowCol, [...nowCol].sort((a, b) => b - a));
  const bpRow = () => page.$$eval('#pfTableBody tr', (rows) => { const x = rows.find((t) => t.children[0].textContent === 'Blood pressure checks'); return x && [x.children[2].textContent, +x.children[3].textContent, +x.children[4].textContent, x.children[5].textContent]; });
  const bp14 = await bpRow();
  assert.equal(bp14[0], 'Afternoon');
  assert.ok(bp14[1] >= 4, `Last 14 days has the 4 sales eight days ago (${bp14[1]})`);

  // Last 7 days: the 4 sales move to Previous period.
  await page.selectOption('#pfRange', '7');
  await resultsLoaded(page);
  assert.equal(await page.textContent('#pfTableNow'), 'Last 7 days');
  assert.equal((await R()).data.days.length, 7);
  const bp7 = await bpRow();
  assert.equal(bp7[2], 4);
  assert.equal(bp7[1], bp14[1] - 4);
  assert.match(bp7[3], /▼|0%/);
  // Last 28 days.
  await page.selectOption('#pfRange', '28');
  await resultsLoaded(page);
  assert.equal((await R()).data.days.length, 28);
  assert.equal(await page.locator('#pfXAxis span').count(), 5);

  // Compare off: no dashed lines and no % badges; on again, back.
  await page.click('#pfCompare');
  assert.equal(await page.getAttribute('#pfCompare', 'aria-checked'), 'false');
  assert.equal(await page.locator('#pfPlot .pf-prev').count(), 0);
  assert.equal(await page.locator('#pfTiles [data-delta]').count(), 0);
  await page.click('#pfCompare');
  assert.ok(await page.locator('#pfPlot .pf-prev').count() > 0);

  // A legend chip hides and shows its line.
  const chip = page.locator('.pf-chip', { hasText: 'Lamisil' });
  await chip.click();
  assert.equal(await chip.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator(`#pfPlot g[data-line="brandCampaign:${lamisil.id}"]`).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('pf-chip')), true, 'focus stays on the chip');
  await chip.click();
  assert.equal(await chip.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator(`#pfPlot g[data-line="brandCampaign:${lamisil.id}"]`).count(), 1);

  // Show: By promotion (brand campaigns, then the promotions in tab order), Total.
  await page.selectOption('#pfShow', 'promos');
  const promoNames = (await chips()).map(([n]) => n);
  assert.equal(promoNames[0], 'Brand campaigns');
  assert.deepEqual(promoNames.slice(1), ['Sales Promos', 'Morning', 'Afternoon'].filter((n) => promoNames.includes(n)));
  assert.ok(promoNames.includes('Afternoon'));
  await page.selectOption('#pfShow', 'total');
  assert.deepEqual(await chips(), [['Total', 'true']]);
  assert.equal(await page.locator('#pfPlot g[data-line]').count(), 1);

  // Enquiries.
  await page.click('#pfMetric [data-m=enquiry]');
  await resultsLoaded(page);
  assert.equal(await page.textContent('#pfChartT'), 'Enquiries per day');
  assert.equal((await R()).data.metric, 'enquiry');
  await page.click('#pfMetric [data-m=sale]');
  await resultsLoaded(page);

  // A sale logged on On your screens is in today's point and the tiles when Results is opened again.
  r = await R();
  const lorealLine = (d) => d.series.find((x) => x.promoKind === 'brandCampaign' && x.itemId === loreal.id);
  const before = { today: lorealLine(r.data).current.at(-1), tile: +(await page.textContent('#pfTileBrandSale [data-v]')) };
  await showScreens(page);
  await card(page, "L'Oréal").locator('.pf-log[data-k=sale]').click();
  await waitServer('brandCampaign', loreal.id, 'today', { enquiry: 0, sale: 1 });
  await showResults(page);
  r = await R();
  assert.equal(lorealLine(r.data).current.at(-1), before.today + 1);
  assert.equal(+(await page.textContent('#pfTileBrandSale [data-v]')), before.tile + 1);

  // A store user cannot read another store's series.
  assert.equal((await api('GET', `/api/admin/promo-series?storeCode=VIC-MP-001&from=${addDays(today, -6)}&to=${today}&metric=sale`, { token: 'dev-store' })).status, 403);
  assert.equal((await api('GET', `/api/admin/promo-series?storeCode=${STORE}&from=${addDays(today, -6)}&to=${today}&metric=sale`, { token: 'dev-store' })).status, 200);
  // Arrow keys move between the tabs.
  await page.focus('#pfTabResults');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.getAttribute('#pfTabScreens', 'aria-selected'), 'true');
  assert.equal(await page.isVisible('#pfScreens'), true);
  await settle(page);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// Celebrations (REQUIREMENTS.md item 40): "+1" and confetti on every tap (none with reduced motion), a record banner
// once per record, Your records and the streak on Results; head office sees neither records nor streak.
test('celebrations: +1 and confetti on every tap without blocking the next; reduced motion moves nothing', async () => {
  const { ctx, page, errors } = await open();
  const lam = card(page, 'Lamisil');
  const before = await counts(lam);
  await lam.locator('.pf-log[data-k=sale]').click();
  assert.equal(await lam.locator('.bc-counts .pf-plus').count(), 1, 'a +1 beside the counts');
  assert.equal(await lam.locator('.bc-counts .pf-plus').textContent(), '+1');
  assert.equal(await page.locator('#perfView > .pf-confetti').count(), 1, 'a burst of confetti in the page frame');
  const layer = await page.$eval('#perfView > .pf-confetti', (el) => ({ pe: getComputedStyle(el).pointerEvents, pos: getComputedStyle(el).position, hidden: el.getAttribute('aria-hidden'), n: el.children.length }));
  assert.deepEqual([layer.pe, layer.pos, layer.hidden], ['none', 'absolute', 'true']);
  assert.ok(layer.n > 10);
  // The next tap goes straight through the confetti.
  await lam.locator('.pf-log[data-k=sale]').click({ timeout: 1000 });
  assert.equal((await counts(lam)).sale, before.sale + 2);
  // Gone after about 2 seconds.
  await page.waitForFunction(() => !document.querySelector('#perfView > .pf-confetti') && !document.querySelector('.pf-plus'), null, { timeout: 4000 });
  await settle(page);
  assert.deepEqual(errors, []);
  await ctx.close();

  // prefers-reduced-motion: the count changes, nothing is added.
  const ctx2 = await browser.newContext({ viewport: { width: 1210, height: 1000 }, reducedMotion: 'reduce' });
  const page2 = await ctx2.newPage();
  await page2.goto(dev.base + '/admin/');
  await page2.fill('#gateTokenIn', 'dev-store');
  await page2.click('#gateToken button[type=submit]');
  await page2.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  const lam2 = card(page2, 'Lamisil');
  const b2 = await counts(lam2);
  await lam2.locator('.pf-log[data-k=enquiry]').click();
  assert.equal((await counts(lam2)).enquiry, b2.enquiry + 1);
  assert.equal(await page2.locator('.pf-plus, .pf-confetti').count(), 0);
  await settle(page2);
  await ctx2.close();
});

test('records: a sale beating a promotion\'s best day shows the banner once, with a bigger burst; Your records and the streak on Results; head office sees neither', async () => {
  // Morning's and Afternoon's best earlier day: 1 sale (and a best week no sale here will reach).
  await dev.store.transaction(async (tx) => {
    const c = await tx.get('promoTapCounts', STORE);
    const past = { bestDay: { on: older, n: 1 }, bestWeek: { from: addDays(weekStart, -14), n: 999 } };
    tx.set('promoTapCounts', STORE, { ...c, records: { morning: past, afternoon: past } });
  });
  const { ctx, page, errors } = await open();
  const svc = page.locator('.pi[data-kind=service]').first();
  const sale = () => svc.locator('.pf-log[data-k=sale]').click();
  assert.equal(await page.locator('#pfCele .pf-cele').count(), 0, 'no banner yet');
  assert.equal(await page.getAttribute('#pfCele', 'aria-live'), 'polite');
  await sale();
  await settle(page);
  assert.equal(await page.locator('#pfCele .pf-cele').count(), 0, 'one sale only equals the best day');
  await sale();
  await page.waitForSelector('#pfCele .pf-cele', { timeout: 5000 });
  const title = await page.textContent('#pfCele .pf-cele-t b');
  const m = title.match(/^New daily record for (Morning|Afternoon)!$/);
  assert.ok(m, title);
  assert.equal(await page.textContent('#pfCele .pf-cele-t span'), '2 sales today, beating your best day of 1.');
  assert.equal(await page.locator('#pfCele .pf-cele > .ms').textContent(), 'emoji_events');
  assert.equal(await page.locator('#perfView > .pf-confetti.big').count(), 1, 'the bigger burst');
  // Dismissed, it stays away: the record is celebrated once a day.
  await page.click('#pfCele .pf-cele-x');
  assert.equal(await page.locator('#pfCele .pf-cele').count(), 0);
  await sale();
  await settle(page);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.locator('#pfCele .pf-cele').count(), 0, 'once per record per day');

  // Results → Your records, directly under the chart: one tile per promotion; the trophy on the one just beaten.
  await showResults(page);
  await page.waitForSelector('#pfRecords:not([hidden]) .pf-rec');
  assert.equal(await page.evaluate(() => document.getElementById('pfChart').nextElementSibling.id), 'pfRecords');
  assert.equal(await page.textContent('#pfRecH'), 'Your records info' + (await page.textContent('#pfRecTip')));
  assert.deepEqual(await page.$$eval('#pfRecords .pf-rec .lbl', (l) => l.map((x) => x.firstChild.textContent)), ['Brand campaigns', 'Sales Promos', 'Morning', 'Afternoon']);
  const tile = page.locator(`#pfRecords .pf-rec[data-group="${m[1].toLowerCase()}"]`);
  assert.equal(await tile.locator('.pf-trophy').count(), 1);
  assert.equal(await tile.locator('.pf-rsub').textContent(), 'Best week · best day 3');
  assert.equal(await tile.locator('[data-v]').textContent(), '999');
  assert.equal(await page.locator('#pfRecords .pf-trophy').count(), 1, 'no other promotion set a record this week');
  // The streak: days in a row with a tap here (the seeded taps yesterday and today's).
  const server = (await api('GET', `/api/admin/promo-records?storeCode=${STORE}`, { token: 'dev-store' })).body;
  assert.ok(server.streak.days >= 2, JSON.stringify(server.streak));
  assert.equal(await page.textContent('#pfStreak'), `local_fire_departmentLogged ${server.streak.days} days in a row`);
  assert.deepEqual(errors, []);
  await ctx.close();

  // Head office on the store's page (?store=): no Your records, no streak, no record banner.
  await dev.store.transaction(async (tx) => {
    const c = await tx.get('promoTapCounts', STORE);
    tx.set('promoTapCounts', STORE, { ...c, records: { ...c.records, morning: { bestDay: { on: older, n: 1 }, bestWeek: { from: older, n: 999 } }, afternoon: { bestDay: { on: older, n: 1 }, bestWeek: { from: older, n: 999 } } } });
  });
  const hq = await open({ token: 'dev-admin', path: `/admin/?store=${STORE}` });
  const hsvc = hq.page.locator('.pi[data-kind=service]').first();
  await hsvc.locator('.pf-log[data-k=sale]').click();
  await settle(hq.page);
  await hsvc.locator('.pf-log[data-k=sale]').click();
  await settle(hq.page);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await hq.page.locator('#pfCele .pf-cele').count(), 0);
  await showResults(hq.page);
  assert.equal(await hq.page.isHidden('#pfRecords'), true);
  assert.equal(await hq.page.locator('#pfStreak, .pf-rec').count(), 0);
  assert.deepEqual(hq.errors, []);
  await hq.ctx.close();
});

test('a new promotion starts Inactive; the editor\'s Active switch puts it on Promo Performance; Edit promotion and Manage promotions open the editor', async () => {
  const created = (await api('POST', '/api/admin/promotions', { body: { name: 'Weekend', promoId: 'weekend', templateId: 'builtin-promotion-scenes' } })).body;
  assert.equal(created.startsInactive, true);
  try {
    const { ctx, page, errors } = await open();
    // Weekend (a clone of Morning's template) has its own switch, off, in its place in the list.
    assert.equal((await page.textContent('#pfCount')).trim(), '2 brand campaigns · 3 active pharmacy promotions');
    const weekend = row(page, 'Weekend');
    assert.equal(await weekend.locator('.pr-switch').getAttribute('aria-checked'), 'false');
    assert.equal(await weekend.locator('.pr-stl').textContent(), 'Inactive');
    // Edit promotion opens the existing editor on that promotion, with its Active switch off.
    await weekend.locator('.pf-dots').click();
    await weekend.locator('.pf-menu [data-act=edit]').click();
    await page.waitForFunction(() => !!window.pharmacyAdmin.state.cur);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'editor');
    assert.equal(await page.textContent('#pageTitle'), 'Display Promotions');
    assert.equal(await page.isHidden('#titleInfo'), true);
    assert.equal(await page.getAttribute('#dpTabs [aria-selected="true"]', 'data-dp'), created.id);
    // The pharmacy view of the editor, unchanged: no Promo preview, Settings or New promotion.
    assert.equal(await page.isHidden('#toolbar'), true);
    assert.equal(await page.isHidden('#newPromoBtn'), true);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.lock), 'VIC-MP-003');
    assert.equal(await page.isVisible('#pmState'), true);
    assert.equal(await page.getAttribute('#pmActive', 'role'), 'switch');
    assert.equal(await page.getAttribute('#pmActive', 'aria-checked'), 'false');
    assert.equal(await page.textContent('#pmActiveLbl'), 'Inactive');
    const h = await page.$eval('#pmActive', (b) => b.getBoundingClientRect().height);
    assert.ok(h >= 44, `the switch is ${h}px tall`);
    await page.click('#pmActive');
    assert.equal(await page.getAttribute('#pmActive', 'aria-checked'), 'true');
    assert.equal(await page.textContent('#pmActiveLbl'), 'Active');
    assert.match(await page.textContent('#pmActiveSince'), /^since \d{1,2} \w{3} \d{4}$/);
    await page.evaluate(() => window.pharmacyAdmin.flush());
    assert.equal((await stateOf(created.id)).st.active, true);
    // Back to Promo Performance: Weekend is active now, and the group is gone.
    await page.click('#perfBack');
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'performance');
    assert.equal(await page.textContent('#pageTitle'), 'Promo Performance');
    assert.equal(await page.isHidden('#app'), true);
    await page.waitForFunction(() => document.querySelector('.pr[data-name="Weekend"] .pr-switch[aria-checked="true"]'));
    assert.equal(await row(page, 'Weekend').getAttribute('data-active'), 'true');
    assert.equal((await page.textContent('#pfCount')).trim(), '2 brand campaigns · 4 active pharmacy promotions');
    // Switch it off here; Manage promotions opens the editor, where the switch is off too.
    await row(page, 'Weekend').locator('.pr-switch').click();
    await waitState(created.id, false);
    await page.click('#pfManage');
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'editor');
    assert.equal(await page.isVisible('#dpTabs'), true);
    await page.click(`#dpTabs [data-dp="${created.id}"]`);
    assert.equal(await page.getAttribute('#pmActive', 'aria-checked'), 'false');
    // The editor's Active switch shows on Sales Promos, Morning and Afternoon (and Weekend, a clone), never on Closed
    // or Seasonal.
    for (const [name, shown] of [['Sales Promos', true], ['Morning', true], ['Afternoon', true], ['Closed', false], ['Seasonal', false]]) {
      await page.locator('#dpTabs [data-dp]', { hasText: name }).first().click();
      assert.equal(await page.isVisible('#pmState'), shown, `${name}: switch ${shown ? 'shown' : 'hidden'}`);
    }
    await page.click(`#dpTabs [data-dp="${created.id}"]`);
    // The editor holds the record's new version after both changes, so its next content save is not refused (409).
    const server = (await stateOf(created.id)).ph.version;
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.version), server);
    assert.doesNotMatch((await page.textContent('#saveState')) || '', /Not saved|Someone else/);
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally {
    await api('DELETE', `/api/admin/promotions/${created.id}`);
  }
});

test('another store\'s taps and totals stay out of reach of a store user; an administrator\'s ?store= link lands on that pharmacy\'s Promo Performance', async () => {
  const other = { storeCode: 'VIC-MP-001', promoKind: 'brandCampaign', itemId: lamisil.id, kind: 'sale' };
  assert.equal((await api('POST', '/api/admin/promo-taps', { token: 'dev-store', body: other })).status, 403);
  assert.equal((await api('POST', '/api/admin/promo-taps/undo', { token: 'dev-store', body: other })).status, 403);
  assert.equal((await api('GET', '/api/admin/promo-totals?storeCode=VIC-MP-001', { token: 'dev-store' })).status, 403);
  // Brand campaigns are read-only for a store user.
  assert.equal((await api('PATCH', `/api/admin/brand-campaigns/${lamisil.id}`, { token: 'dev-store', body: { brand: 'x' } })).status, 403);
  // As the store sees it: Promo Performance first, then Manage promotions opens that pharmacy in the editor.
  const { ctx, page, errors } = await open({ token: 'dev-admin', path: '/admin/?store=VIC-MP-003' });
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'performance');
  assert.equal(await page.textContent('#pageTitle'), 'Promo Performance');
  assert.equal(await page.isVisible('#perfView'), true);
  assert.equal(await page.isHidden('#perfBack'), true);
  await page.click('#pfManage');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
  assert.equal(await page.textContent('#pageTitle'), 'Display Promotions');
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.storeCode), 'VIC-MP-003');
  assert.equal(await page.isHidden('#perfView'), true);
  assert.equal(await page.isVisible('#perfBack'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the site root with ?store= (the PH Experience URL) keeps its query through the redirect and lands on that store\'s Promo Performance; an unresolved or unknown store code says the pharmacy is not found', async () => {
  // The redirect itself: / and /admin go to /admin/ with the query string, as on Firebase Hosting and CloudFront.
  for (const from of ['/?store=VIC-MP-003', '/admin?store=VIC-MP-003']) {
    const r = await fetch(dev.base + from, { redirect: 'manual' });
    assert.equal(r.status, 302, from);
    assert.equal(r.headers.get('location'), '/admin/?store=VIC-MP-003', from);
  }
  // A store user and an administrator (the fallback sign-in) both land on that store's Promo Performance, not the editor.
  for (const token of ['dev-store', 'dev-admin']) {
    const { ctx, page, errors } = await open({ token, path: '/?store=VIC-MP-003' });
    const u = new URL(page.url());
    assert.equal(u.pathname + u.search, '/admin/?store=VIC-MP-003', token);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'performance', token);
    assert.equal(await page.textContent('#pageTitle'), 'Promo Performance', token);
    assert.equal(await page.isHidden('#app'), true, `${token}: the editor stays closed`);
    await page.click('#pfManage');
    await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.storeCode), 'VIC-MP-003', token);
    assert.deepEqual(errors, [], token);
    await ctx.close();
  }
  // ${StoreCode} left unresolved (opened outside Personalisation Hub), or a store code no pharmacy has: Pharmacy not
  // found, and no editor, whoever opens it.
  const cases = [['dev-admin', '/?store=${StoreCode}'], ['dev-store', '/?store=${StoreCode}'], ['dev-admin', '/?store=NO-SUCH-STORE']];
  for (const [token, path] of cases) {
    const ctx = await browser.newContext({ viewport: { width: 1210, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(dev.base + path);
    await page.fill('#gateTokenIn', token);
    await page.click('#gateToken button[type=submit]');
    await page.waitForSelector('#gateBlocked:not([hidden])', { timeout: 20000 });
    assert.equal(await page.textContent('#gateTitle'), 'Pharmacy not found', `${token} ${path}`);
    assert.match(await page.textContent('#gateBlockedTx'), path.includes('$') ? /no store code.*Personalisation Hub/ : /No pharmacy has the store code NO-SUCH-STORE/);
    assert.equal(await page.isHidden('#app'), true, `${token} ${path}: no editor`);
    assert.equal(await page.isHidden('#perfView'), true);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// The Retail Admin content frame: sidebar collapsed (70 px) or expanded (256 px) on a 1280 px laptop and a 1024 px
// tablet, a tablet in portrait, and a phone. The layout follows the frame's width (container queries).
const FRAMES = [
  { name: 'laptop, sidebar collapsed', width: 1280 - 70, oneLine: true },
  { name: 'laptop, sidebar expanded', width: 1280 - 256, oneLine: true },
  { name: 'tablet landscape, sidebar collapsed', width: 1024 - 70 },
  { name: 'tablet landscape, sidebar expanded', width: 1024 - 256 },
  { name: 'tablet portrait, sidebar collapsed', width: 768 - 70 },
  { name: 'phone', width: 390, stacked: true },
];
for (const f of FRAMES) {
  test(`layout at ${f.width}px (${f.name}): nothing clipped or overlapping, buttons on one line where there is room, touch targets ≥ 44px`, async () => {
    const { ctx, page, errors } = await open({ viewport: { width: f.width, height: 900 } });
    const r = await page.evaluate(() => {
      const rect = (e) => e.getBoundingClientRect();
      const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
      const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const out = { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, problems: [], cards: [] };
      for (const c of document.querySelectorAll('.bc, .pi, .pr')) {
        const cr = rect(c);
        const parts = [...c.querySelectorAll('.bc-thumb, .bc-info, .bc-counts, .bc-acts, .pi-name, .pi-counts, .pi-acts, .pr-name, .pr-acts')];
        for (const p of parts) if (!inside(rect(p), cr)) out.problems.push(`${p.className} outside its card`);
        for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (overlap(rect(parts[i]), rect(parts[j]))) out.problems.push(`${parts[i].className} overlaps ${parts[j].className}`);
        for (const b of c.querySelectorAll('.pf-log, .pf-dots')) {
          const br = rect(b);
          if (br.height < 44 || br.width < 44) out.problems.push(`${b.textContent.trim()} is ${br.width}x${br.height}`);
          if (b.scrollWidth > b.clientWidth + 1) out.problems.push(`${b.textContent.trim()} is clipped`);
        }
        for (const t of c.querySelectorAll('.pf-lbl b, .pf-lbl span, .pi-counts, .bc-brand')) if (t.scrollWidth > t.clientWidth + 1) out.problems.push(`"${t.textContent}" is clipped`);
        const logs = [...c.querySelectorAll('.pf-log')].map(rect);
        const info = c.querySelector('.bc-info, .pi-name, .pr-name');
        const dots = c.querySelector('.pf-dots');
        out.cards.push({ brand: c.classList.contains('bc'), item: c.classList.contains('pi'), logs: logs.length, sameLine: logs.length === 2 && Math.abs(logs[0].top - logs[1].top) < 1, withInfo: logs.length && Math.abs(rect(info).top + rect(info).height / 2 - (logs[0].top + logs[0].height / 2)) < 30, dotsBeside: !!dots && Math.abs(rect(info).top - rect(dots).top) < 30 });
      }
      for (const b of document.querySelectorAll('#pfManage')) if (rect(b).height < 44) out.problems.push(`${b.textContent.trim()} is ${rect(b).height}px tall`);
      return out;
    });
    assert.ok(r.pageOverflow <= 0, `the page scrolls sideways by ${r.pageOverflow}px`);
    assert.deepEqual(r.problems, []);
    const brand = r.cards.filter((c) => c.brand), items = r.cards.filter((c) => c.item), own = r.cards.filter((c) => !c.brand && !c.item);
    assert.ok(items.length > 0 && items.every((c) => c.logs === 2), 'Log buttons on every service and brand');
    if (f.stacked) assert.ok([...brand, ...items].every((c) => !c.sameLine), 'on a phone the buttons stack');
    else assert.ok([...brand, ...items].every((c) => c.sameLine), 'the two buttons stay on one line');
    if (f.oneLine) assert.ok(items.every((c) => c.withInfo), 'an item\'s buttons beside its name when there is room');
    if (f.oneLine) assert.ok(brand.every((c) => c.withInfo), 'buttons beside the content when there is room');
    assert.ok(own.every((c) => c.logs === 0), 'no Log buttons on the pharmacy\'s own promotions');
    assert.ok(own.every((c) => c.dotsBeside), 'a promotion\'s three dots stay beside its name');
    // The open menu fits the frame.
    await card(page, 'Lamisil').locator('.pf-dots').click();
    const m = await page.$eval('.pf-menu:not([hidden])', (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, w: document.documentElement.clientWidth }; });
    assert.ok(m.left >= 0 && m.right <= m.w, `menu ${m.left}-${m.right} in a ${m.w}px frame`);
    await page.keyboard.press('Escape');
    // Results (item 39): the controls wrap inside the frame, every control is ≥ 44px, the chart fits, and the table
    // scrolls in its own box rather than the page.
    await showResults(page);
    const res = await page.evaluate(() => {
      const rect = (e) => e.getBoundingClientRect();
      const frame = rect(document.getElementById('pfResults'));
      const out = { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, problems: [] };
      for (const e of document.querySelectorAll('#pfRange, #pfCompare, #pfMetric [role=tab], #pfShow, .pf-chip, #pfTabs [role=tab]')) {
        const r = rect(e);
        if (r.height < 44) out.problems.push(`${e.id || e.textContent.trim()} is ${r.height}px tall`);
        if (r.left < frame.left - 0.5 || r.right > frame.right + 0.5) out.problems.push(`${e.id || e.textContent.trim()} is outside the frame`);
      }
      for (const e of document.querySelectorAll('.pf-tile, #pfChart, .pf-table')) { const r = rect(e); if (r.right > frame.right + 0.5) out.problems.push(`${e.className || e.id} is wider than the frame`); }
      const box = document.querySelector('#pfResults .pf-table');
      out.tableScrolls = box.scrollWidth > box.clientWidth;
      out.plot = rect(document.getElementById('pfPlot')).width;
      return out;
    });
    assert.ok(res.pageOverflow <= 0, `Results scrolls the page sideways by ${res.pageOverflow}px`);
    assert.deepEqual(res.problems, []);
    assert.ok(res.plot > 150, `the chart is ${res.plot}px wide`);
    if (f.stacked) assert.equal(res.tableScrolls, true, 'on a phone the table scrolls in its own box');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('a Sales Promos brand\'s SKU, RRP and Category: set in the editor\'s Sales Promos tab, kept when the brand is renamed, shown on its row and stored with each tap', async () => {
  const ph = (await dev.store.list('pharmacies')).find((p) => p.storeCode === STORE);
  const before = structuredClone(ph);
  try {
    const { ctx, page, errors } = await open();
    assert.equal(await item(page, 'NATIO').locator('.pi-sku').textContent(), 'No SKU');
    const sales = row(page, 'Sales Promos');
    await sales.locator('.pf-dots').click();
    await sales.locator('.pf-menu [data-act=edit]').click();
    await page.waitForFunction(() => !!document.querySelector('#slBrands'));
    const i = await page.$$eval('#slBrands .slbrand input', (xs) => xs.findIndex((x) => x.value === 'NATIO'));
    assert.ok(i >= 0, 'NATIO is one of the brands');
    // One SKU, an optional RRP and a Category under each brand; explanations in info tooltips.
    assert.equal(await page.getAttribute(`#slSku${i}`, 'aria-label'), `Brand ${i + 1} SKU`);
    assert.equal(await page.locator(`.sldet[data-b="${i}"] .ms.help`).count(), 2);
    await page.fill(`#slSku${i}`, 'nat 200');
    assert.match(await page.textContent(`#slDetErr${i}`), /no spaces/, 'a bad SKU is not kept');
    await page.fill(`#slSku${i}`, 'nat-200');
    assert.equal(await page.isHidden(`#slDetErr${i}`), true);
    await page.fill(`#slRrp${i}`, '$24.95');
    await page.selectOption(`#slCat${i}`, 'Skincare');
    // Renaming the brand keeps its SKU.
    await page.fill(`#slB${i}`, 'NATIO AU');
    await page.evaluate(() => window.pharmacyAdmin.flush());
    const saved = await dev.store.get('pharmacies', ph.id);
    const sale = Object.values(saved.content || {}).map((c) => c && c.sale).find((s) => s && s.brandDetails);
    assert.deepEqual(sale.brandDetails, { 'natio-au': { sku: 'NAT-200', rrp: 24.95, category: 'Skincare' } });
    // Back on Promo Performance the brand's row shows its SKU, and a sale carries the SKU, RRP and category.
    await page.click('#perfBack');
    await page.waitForFunction(() => [...document.querySelectorAll('.pi .pi-t b')].some((b) => b.textContent === 'NATIO AU'));
    assert.equal(await item(page, 'NATIO AU').locator('.pi-t small').textContent(), 'Brand · In: Sales Promos · SKU NAT-200');
    await item(page, 'NATIO AU').locator('.pf-log[data-k=sale]').click();
    await waitServer('brand', 'natio-au', 'today', { enquiry: 0, sale: 1 });
    const tap = (await dev.store.list('promoTaps')).find((e) => e.itemId === 'natio-au');
    assert.deepEqual([tap.sku, tap.rrp, tap.category], ['NAT-200', 24.95, 'Skincare']);
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally {
    const now = await dev.store.get('pharmacies', ph.id);
    await dev.store.transaction(async (tx) => tx.set('pharmacies', ph.id, { ...now, content: before.content, detached: before.detached }));
  }
});
