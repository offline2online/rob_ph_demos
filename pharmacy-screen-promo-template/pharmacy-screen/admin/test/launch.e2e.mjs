// Launching a location's own templates end to end (REQUIREMENTS.md item 50): the real editor, the real config API in
// memory and the real screen page on promo=own (admin/tools/dev-server.mjs).
//
//   cd pharmacy-screen-promo-template/pharmacy-screen/admin && npm run test:launch

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { png } = require('../../config-api/test/images.js');
const STORE = 'seed-pharmacy-vic-mp-003', DEVICE = 'DEVICE-VIC-MP-004'; // VIC-MP-004, dev-store's own store
let dev, browser;
const api = async (method, path, { token = 'dev-admin', body, raw } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(raw ? { 'Content-Type': 'image/png' } : body ? { 'Content-Type': 'application/json' } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const at = `/api/admin/pharmacies/${STORE}/templates`;
async function make(name) {
  const im = await api('POST', `/api/admin/pharmacies/${STORE}/template-images`, { raw: png(90, 160) });
  const r = await api('POST', at, { body: { name, design: { layout: 'full-image', images: { portrait: { imageId: im.body.imageId } } } } });
  assert.equal(r.status, 201);
  return r.body;
}

before(async () => {
  dev = await startDevServer({ port: 0, quiet: true });
  await api('PUT', '/api/settings/ph-api', { body: { baseUrls: ['https://ph-primary.example'], token: 'ph-launch-test-Zq7W1234' } });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { if (browser) await browser.close(); if (dev) await dev.close(); });

async function open({ token = 'dev-store', viewport = { width: 1280, height: 1000 }, manage = true } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${dev.base}/admin/`);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
  if (manage) { await page.click('#ovManage'); await page.waitForSelector('#owNew:not([disabled])'); }
  return { ctx, page, errors };
}
const row = (page, name) => page.locator('.ow-row', { has: page.locator(`.ow-nm:text-is("${name}")`) });
const menu = async (page, name, act) => { await row(page, name).locator('.pf-dots').click(); await row(page, name).locator(`[data-act=${act}]`).last().click(); };
const state = (page, name) => row(page, name).locator('.pill').textContent();
const own = async () => (await api('GET', '/api/screens/VIC-MP-004')).body.own || [];
async function screen(ctx) {
  const page = await ctx.newPage();
  await page.goto(`${dev.base}/pharmacy-screen.html?device=${DEVICE}&promo=own&orientation=portrait`);
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.info);
  const shows = () => page.evaluate(() => { const i = window.pharmacyScreen.info; return i.template || i.occasion; });
  return { page, shows, until: (v) => page.waitForFunction((x) => { const i = window.pharmacyScreen.info; return (i.template || i.occasion) === x; }, v, { timeout: 45000 }) };
}

test('a store user launches from the form, edits, updates and takes it off; the screen follows', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#owNew'); await page.click('[data-l=image-headline]');
  assert.equal(await page.isDisabled('#owfLaunch'), true, 'nothing saved yet');
  await page.fill('#owfName', 'Summer');
  await page.setInputFiles('#owfF-portrait', { name: 'a.png', mimeType: 'image/png', buffer: png(90, 160) });
  await page.waitForSelector('#owfS-portrait img');
  await page.fill('#owf-headline', 'First'); await page.fill('#owf-offer', 'Offer');
  await page.click('#owfSave');
  await page.waitForSelector('#owfLaunch:not([disabled])');
  const tv = await screen(ctx);
  assert.equal(await tv.shows(), 'fallback');

  await page.bringToFront();
  await page.click('#owfLaunch');
  assert.equal(await page.textContent('#owLaunchT'), 'Launch Summer');
  await page.uncheck('#owOr-portrait'); await page.uncheck('#owOr-landscape');
  assert.equal(await page.isDisabled('#owLaunchOk'), true, 'an orientation is needed');
  await page.check('#owOr-portrait');
  await page.click('#owLaunchOk');
  await page.waitForFunction(() => /Live now/.test(document.getElementById('owfTop').textContent));
  const [l] = await own();
  assert.deepEqual([l.orientations, l.design.text.headline.text], [['portrait'], 'First']);
  await tv.until(l.id);

  await page.fill('#owf-headline', 'Second');
  await page.click('#owfSave');
  await page.waitForSelector('#owfUpdate:not([disabled])');
  assert.match(await page.textContent('#owfTop'), /Changes not on screens/);
  assert.equal((await own())[0].design.text.headline.text, 'First');
  assert.match(await tv.page.textContent('#screen'), /First/);
  await page.click('#owfUpdate');
  await page.waitForFunction(() => !document.getElementById('owfUpdate'));
  await tv.page.waitForFunction(() => /Second/.test(document.getElementById('screen').textContent), null, { timeout: 45000 });

  await page.click('#owfBack');
  assert.match(await state(page, 'Summer'), /^Live now/);
  await row(page, 'Summer').locator('.pf-dots').click();
  assert.equal(await row(page, 'Summer').locator('[data-act=delete]').isDisabled(), true, 'not deleted while it is on the screens');
  await page.keyboard.press('Escape');
  await menu(page, 'Summer', 'off');
  await page.waitForFunction(() => /Draft/.test(document.querySelector('.ow-row .pill').textContent));
  await tv.until('fallback');
  assert.equal(await page.isHidden('#owCp'), true, 'the campaign URL is for administrators');
  assert.deepEqual(errors, []);
  await api('DELETE', `${at}/${l.id}`);
  await ctx.close();
});

test('schedules in the Launch dialog; the list and On your screens say Scheduled and from when', async () => {
  const t = await make('New year'), u = await make('Always');
  const { ctx, page, errors } = await open();
  await menu(page, 'New year', 'launch');
  await page.click('#osAdd');
  await page.fill('#osName', 'January'); await page.fill('#osSd', '2099-01-05'); await page.fill('#osSt', '12:00'); await page.fill('#osEd', '2099-01-31');
  await page.click('#osSave');
  await page.waitForSelector('#osBody tr');
  assert.deepEqual(await own(), [], 'a schedule launches nothing');
  await page.click('#owLaunchOk');
  await page.waitForFunction(() => /Scheduled/.test(document.getElementById('owList').textContent));
  assert.match(await state(page, 'New year'), /Scheduled\s*from Mon 5 Jan 2099, 12pm/);
  await menu(page, 'Always', 'launch');
  await page.click('#owLaunchOk');
  await page.waitForFunction(() => /Live now/.test(document.getElementById('owList').textContent));
  const tv = await screen(ctx);
  assert.equal(await tv.shows(), u.id);

  await page.bringToFront();
  await make('Not launched');
  await page.click('#ovBack');
  await page.waitForFunction(() => document.querySelectorAll('.pr[data-template]').length === 3);
  const rows = await page.$$eval('.pr[data-template]', (r) => r.map((x) => [x.querySelector('.pr-name span:last-child').textContent, x.querySelector('.pr-own').textContent.replace(/\s+/g, ' '), (x.querySelector('.pr-or > span:last-child') || { textContent: '' }).textContent]));
  assert.deepEqual(rows, [['New year', 'Scheduledfrom Mon 5 Jan 2099, 12pm', 'Portrait and landscape'], ['Always', 'Live now', 'Portrait and landscape'], ['Not launched', 'Off', '']]);
  assert.equal(await page.textContent('#ovCount'), '5 promotions · 3 active · 3 own templates · 1 live now');
  assert.match(await page.textContent('.ov-own .infotip'), /Personalisation Hub decides which campaigns the screen plays/);
  await page.setViewportSize({ width: 420, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing runs off a narrow frame');
  assert.equal(await page.$$eval('.pr[data-template]', (r) => r.every((x) => ((n) => n.clientWidth > 0 && n.scrollWidth <= n.clientWidth + 1)(x.querySelector('.pr-name > span:last-child')) && [...x.querySelectorAll('.pr-name, .pr-or')].every((n) => n.getBoundingClientRect().right <= x.querySelector('.pr-own').getBoundingClientRect().left + 1))), true, 'the state never covers the name');

  // Edit opens the template, also after another one was open.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.locator('.pr[data-template]', { hasText: 'Always' }).locator('.pf-dots').click();
  await page.locator('.pr[data-template]', { hasText: 'Always' }).locator('[data-act=edit]').click();
  await page.waitForFunction(() => { const n = document.getElementById('owfName'); return n && n.value === 'Always'; });
  assert.deepEqual(errors, []);
  assert.equal((await api('GET', at)).body.templates.find((x) => x.id === t.id).schedules.length, 1);
  await ctx.close();
});

test('leaving a launched template with unsaved changes asks first, whichever way; the state and the preview never lose them', async () => {
  const { ctx, page, errors } = await open({ token: 'dev-admin', manage: false });
  // Edit on On your screens opens the form.
  await page.waitForSelector(`.pr[data-template][data-store="${STORE}"]`);
  const entry = page.locator(`.pr[data-template][data-store="${STORE}"]`, { hasText: 'Always' });
  await entry.locator('.pf-dots').click();
  await entry.locator('[data-act=edit]').click();
  await page.waitForFunction(() => { const n = document.getElementById('owfName'); return n && n.value === 'Always'; });
  const before = await own();
  await page.fill('#owfName', 'Typed, not saved');
  assert.equal(await page.isDisabled('#owfSave'), false);

  const asks = async (what, leave) => {
    await leave();
    await page.waitForSelector('#owLeave[open]');
    // Its answer is given on its close event, a moment after it is gone.
    const closed = page.evaluate(() => new Promise((done) => { document.getElementById('owLeave').addEventListener('close', () => done(), { once: true }); }));
    await page.click('#owLeave [data-close]');
    await closed;
    assert.equal(await page.inputValue('#owfName'), 'Typed, not saved', what);
    assert.equal(await page.inputValue('#storeSel'), STORE, what);
    assert.equal(await page.isHidden('#ovView'), true, what);
  };
  const other = await page.$$eval('#storeSel option', (o, id) => o.map((x) => x.value).find((v) => /^seed-pharmacy/.test(v) && v !== id), STORE);
  await asks('Your templates', () => page.click('#owfBack'));
  await asks('On your screens', () => page.click('#ovBack'));
  await asks('another location', () => page.selectOption('#pvSel', other));
  await page.click('#setBtn');
  await asks('Add location', () => page.click('#addBtn'));
  await asks('Business type', () => page.selectOption('#sType', 'dentist'));
  await page.click('#setBtn');

  // Turning the preview redraws the list's side of the card, not the form.
  for (const o of ['landscape', 'portrait']) await page.click(`#orTabs [data-or=${o}]`);
  assert.equal(await page.inputValue('#owfName'), 'Typed, not saved');
  assert.deepEqual(await own(), before, 'and the screens keep what was launched');

  // Discard goes on to On your screens, and opening the template again shows it as it was saved.
  await page.click('#ovBack');
  await page.click('#owLeaveOk');
  await page.waitForSelector('#ovView:not([hidden])');
  await entry.locator('.pf-dots').click();
  await entry.locator('[data-act=edit]').click();
  await page.waitForFunction(() => { const n = document.getElementById('owfName'); return n && n.value === 'Always'; });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('an administrator sees every location\'s, and copies the one campaign URL with its playback duration', async () => {
  const { ctx, page, errors } = await open({ token: 'dev-admin', manage: false });
  await page.waitForFunction(() => document.querySelectorAll('.pr[data-template]').length === 3);
  assert.match(await page.textContent('#ovCount'), /^\d+ stores · \d+ promotions · \d+ active · 3 own templates · 1 live now$/);
  await page.click('#ovManage');
  await page.waitForSelector('#owCp:not([hidden])');
  assert.equal(await page.textContent('#owCpSecs'), '11s');
  for (const o of ['landscape', 'portrait']) {
    await page.click(`#orTabs [data-or=${o}]`);
    await page.waitForFunction((x) => document.getElementById('owCpTip').textContent.endsWith(`?device=\${UniqueDeviceID}&promo=own&orientation=${x}`), o);
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#owCpUrl');
  await page.waitForFunction(() => document.getElementById('owCpTx').textContent === 'Copied');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /promo=own&orientation=portrait$/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
