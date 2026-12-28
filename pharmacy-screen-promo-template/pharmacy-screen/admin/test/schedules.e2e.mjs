// The editor's Schedules section (js/schedules.js) end to end: the real page in Chromium against the real config API, in
// memory, with the mock Personalisation Hub Core provider on (admin/tools/dev-server.mjs).
//
//   cd pharmacy-screen-promo-template/pharmacy-screen/admin && npm run test:schedules

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
let dev, browser, lunch;
const OCEAN = 'seed-pharmacy-vic-mp-003', BEAU = 'seed-pharmacy-vic-mp-001';
// Tuesday 10 Nov 2026, 12.30pm in Melbourne; 11am; and the Sunday after.
const TUE_1230 = '2026-11-10T01:30:00Z', TUE_1100 = '2026-11-10T00:00:00Z', SUN_1230 = '2026-11-15T01:30:00Z';

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const at = (ph) => `/api/admin/pharmacies/${ph}/templates/${lunch.id}/schedules`;

before(async () => {
  dev = await startDevServer({ quiet: true, phCoreSchedules: 'mock' });
  browser = await chromium.launch();
  lunch = (await api('POST', '/api/admin/promotions', { body: { name: 'Lunch', promoId: 'lunch', templateId: 'builtin-promotion-scenes' } })).body;
  for (const ph of [OCEAN, BEAU]) await api('PUT', `/api/admin/pharmacies/${ph}/promotions/${lunch.id}/state`, { body: { active: true } });
});
after(async () => { if (browser) await browser.close(); if (dev) await dev.close(); });

async function open({ token = 'dev-admin', path = '/admin/', now = TUE_1230, viewport = { width: 1280, height: 1000 }, tab = 'Lunch', pharmacy = OCEAN } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date(now));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
  await page.click('#ovManage'); // everyone lands on On your screens
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
  if (await page.isVisible('#pvSel')) {
    await page.selectOption('#pvSel', pharmacy);
    await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, pharmacy);
  }
  await page.click(`#dpTabs button:has-text("${tab}")`);
  if (tab === 'Lunch') await page.waitForSelector('#scCount:not(:text("Loading"))');
  return { ctx, page, errors };
}
const text = async (page, sel) => (await page.innerText(sel)).replace(/\s+/g, ' ').trim();
const rows = (page) => page.$$eval('#scBody tr', (r) => r.map((x) => [...x.children].slice(0, 5).map((c) => c.textContent.trim())));
async function fill(page, v) {
  if (v.name !== undefined) await page.fill('#scName', v.name);
  if (v.mode) await page.selectOption('#scMode', v.mode);
  if (v.from) { await page.fill('#scFrom', v.from); await page.fill('#scTo', v.to); }
  if (v.start) await page.fill('#scSd', v.start);
  if (v.end) await page.fill('#scEd', v.end);
  if (v.repeat) await page.selectOption('#scRep', v.repeat);
}
// Saved: the dialog closes, then the list is read again; Save is enabled once that has answered.
const save = async (page) => { await page.click('#scSave'); await page.waitForSelector('#scDlg', { state: 'hidden' }); await page.waitForFunction(() => !document.getElementById('scSave').disabled); };
const menu = async (page, name, act) => { await page.click(`#scBody tr:has-text("${name}") .pf-dots`); await page.click(`#scMenu [data-act=${act}]`); };

test('a store user adds, edits and deletes their location\'s schedules; the state follows the store\'s clock', async () => {
  const { ctx, page, errors } = await open({ token: 'dev-store' });
  assert.equal(await text(page, '#scCount'), 'No Schedules Assigned. When activated, this runs continuously.');
  assert.equal(await text(page, '#scState'), 'Live');
  assert.equal(await page.isVisible('#scTable'), false);
  assert.equal(await page.isVisible('#scByWrap'), false, 'who manages them is an administrator\'s choice');

  // The server's messages, on the fields they are about.
  await page.click('#scAdd');
  await fill(page, { mode: 'time-range', from: '12:00', to: '14:00', start: '2026-11-02', end: '2026-11-01', repeat: 'weekdays' });
  await page.click('#scSave');
  await page.waitForSelector('#scDlgErr:not([hidden])');
  assert.equal(await text(page, '#scDlgErr'), 'Enter a name for the schedule. The end must be after the start.');
  assert.deepEqual(await page.$$eval('#scForm .bad', (e) => e.map((x) => x.id)), ['scName', 'scEd']);
  await fill(page, { name: 'Weekday lunch 12-2', end: '2027-06-30' });
  await save(page);
  assert.equal(await text(page, '#scCount'), '1 Schedule Assigned');
  assert.deepEqual(await rows(page), [['Weekday lunch 12-2', '12pm to 2pm', '2 Nov 2026, 12am', '30 Jun 2027, 11.59pm', 'Weekdays (Mon to Fri)']]);
  assert.equal(await text(page, '#scState'), 'Live until Tue 10 Nov 2026, 2pm');
  await page.clock.setFixedTime(new Date(TUE_1100));
  await page.click('#dpTabs button:has-text("Morning")');
  assert.equal(await page.isVisible('#schedSec'), false, 'the standard promotions have no Schedules section');
  await page.click('#dpTabs button:has-text("Lunch")');
  await page.waitForFunction(() => /^Scheduled/.test(document.getElementById('scState').textContent));
  assert.equal(await text(page, '#scState'), 'Scheduled from Tue 10 Nov 2026, 12pm');

  // Switched to Inactive: off, whatever its schedules say.
  await page.click('#pmActive');
  await page.waitForFunction(() => document.getElementById('scState').textContent === 'Off');
  await page.click('#pmActive');
  await page.waitForFunction(() => /^Scheduled/.test(document.getElementById('scState').textContent));

  await menu(page, 'Weekday lunch', 'edit');
  assert.deepEqual([await page.inputValue('#scName'), await page.inputValue('#scFrom'), await page.inputValue('#scEd')], ['Weekday lunch 12-2', '12:00', '2027-06-30']);
  await fill(page, { name: 'While open', mode: 'opening-hours', repeat: 'daily' });
  assert.equal(await page.isVisible('#scRange'), false);
  await save(page);
  assert.deepEqual((await rows(page))[0].slice(0, 2), ['While open', "Store's opening hours"]);
  assert.match(await text(page, '#scState'), /^Live until Tue 10 Nov 2026/);

  await menu(page, 'While open', 'delete');
  assert.equal(await text(page, '#scDelT'), 'Delete While open?');
  await page.click('#scDelNo');
  assert.equal((await rows(page)).length, 1);
  await menu(page, 'While open', 'delete');
  await page.click('#scDelOk');
  await page.waitForSelector('#scDel', { state: 'hidden' });
  await page.waitForSelector('#scTable', { state: 'hidden' });
  assert.equal((await api('GET', at(OCEAN))).body.count, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
  // Another store's: refused by the server.
  assert.equal((await api('POST', at(BEAU), { token: 'dev-store', body: {} })).status, 403);
});

test('handed to the mock Personalisation Hub: the same schedules and state, read-only; and back', async () => {
  const body = { name: 'Weekday lunch', mode: 'time-range', timeRange: { from: '12:00', to: '14:00' }, start: { date: '2026-11-02', time: '00:00' }, end: { date: '2027-06-30', time: '23:59' }, repeat: 'weekdays' };
  assert.equal((await api('POST', at(BEAU), { body })).status, 201);
  const { ctx, page, errors } = await open({ pharmacy: BEAU, now: SUN_1230 });
  const before = [await rows(page), await text(page, '#scState')];
  assert.equal(before[1], 'Scheduled from Mon 16 Nov 2026, 12pm');
  await page.selectOption('#scBy', 'ph-core');
  await page.waitForSelector('#scManaged:not([hidden])');
  assert.deepEqual([await rows(page), await text(page, '#scState')], before);
  assert.equal(await page.isVisible('#scAdd'), false);
  assert.equal(await page.$('#scBody .pf-dots'), null);
  // Not on the master template, which has no location.
  await page.selectOption('#pvSel', { label: 'Master template' });
  await page.waitForSelector('#schedSec', { state: 'hidden' });
  await page.selectOption('#pvSel', BEAU);
  await page.waitForSelector('#scManaged:not([hidden])');
  await page.selectOption('#scBy', 'app');
  await page.waitForSelector('#scAdd:not([hidden])');
  assert.deepEqual(await rows(page), before[0]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('someone else changed it first: the dialog says so and keeps what was typed', async () => {
  const { ctx, page } = await open({ pharmacy: BEAU });
  await menu(page, 'Weekday lunch', 'edit');
  const s = (await api('GET', at(BEAU))).body.schedules[0];
  assert.equal((await api('PUT', `${at(BEAU)}/${s.id}`, { body: { ...s, name: 'Weekday lunch B' } })).status, 200);
  await page.fill('#scName', 'Mine');
  await page.click('#scSave');
  await page.waitForSelector('#scDlgErr:not([hidden])');
  assert.match(await text(page, '#scDlgErr'), /changed by someone else/);
  assert.equal(await page.inputValue('#scName'), 'Mine');
  await ctx.close();
});

test('fits a tablet and a phone: the table scrolls in its own box, the menu is not cut off, keyboard works', async () => {
  for (const width of [768, 390]) {
    const { ctx, page } = await open({ pharmacy: BEAU, viewport: { width, height: 900 } });
    await page.evaluate(() => document.getElementById('schedSec').scrollIntoView({ block: 'center' }));
    // (A phone frame's own promotion slots already run a little wide, so this measures the section.)
    const over = await page.evaluate(() => { const s = document.getElementById('schedSec'); return Math.max(s.getBoundingClientRect().right - document.documentElement.clientWidth, s.scrollWidth - s.clientWidth); });
    assert.ok(over <= 0, `${width}: no sideways scroll (${over})`);
    await page.focus('#scBody .pf-dots');
    await page.keyboard.press('Enter');
    const box = await page.locator('#scMenu').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, `${width}: menu inside the page`);
    const hit = await page.evaluate(() => { const r = document.querySelector('#scMenu [data-act=delete]').getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e && !!e.closest('#scMenu'); });
    assert.ok(hit, `${width}: Delete can be pressed`);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'delete');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'pf-dots');
    await page.click('#scAdd');
    const dlg = await page.locator('#scDlg').boundingBox();
    assert.ok(dlg.x >= 0 && dlg.x + dlg.width <= width, `${width}: dialog fits`);
    await page.click('#scCancel');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'scAdd');
    await ctx.close();
  }
});
