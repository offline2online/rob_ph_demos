// Templates, the page an administrator lands on (REQUIREMENTS.md item 51), end to end on the local dev server: a card per
// template with a preview, Copy URL and the playback duration; Edit and the way back; New template, Duplicate, Delete;
// the search; what a real screen then plays; and the layout in the Personalisation Hub content frame.
//
//   npm run test:library      (needs Playwright's Chromium, like editor.e2e.mjs)
//   API_DELAY_MS=150 npm run test:library      every admin API answer 150 ms late: nothing here may depend on timing

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';
import { withClock } from './clock.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const BUILT_IN = [['Sales Promos', 'sale'], ['Morning', 'morning'], ['Afternoon', 'afternoon'], ['Closed', 'closed'], ['Christmas', 'christmas'], ["New Year's", 'new-years'], ['Australia Day', 'australia-day'], ["Valentine's Day", 'valentines-day'], ['Easter', 'easter'], ['Anzac Day', 'anzac-day']];
const DELAY = Number(process.env.API_DELAY_MS) || 0;
let dev, browser;
before(async () => {
  dev = await startDevServer({ quiet: true });
  browser = withClock(await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}));
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { baseUrls: ['https://ph.example.com'], token: 'library-test-token-1234' } })).status, 200); // the screens' store data
});
after(async () => { if (browser) await browser.close(); if (dev) await dev.close(); });

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const remove = async (code) => { const p = (await api('GET', '/api/admin/promotions')).body.find((x) => x.promoId === code); if (p) assert.equal((await api('DELETE', `/api/admin/promotions/${p.id}`)).status, 200); };

// `delay`: every admin API answer reaches the page that many ms after the server gave it, as on a slow connection.
async function open({ viewport = { width: 1163, height: 900 }, delay = DELAY, path = '/admin/' } = {}) {
  const ctx = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
  if (delay) {
    await ctx.route('**/api/admin/**', async (route) => {
      try { const response = await route.fetch(); await new Promise((r) => setTimeout(r, delay)); await route.fulfill({ response }); } catch (e) { /* closed meanwhile */ }
    });
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', 'dev-admin');
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
  return { ctx, page, errors };
}
const card = (page, name) => page.locator('.tl-card', { has: page.locator('.tl-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) });
/** The card's preview is a whole 1080x1920 drawing: the box is 9:16, and the drawing covers exactly the box. */
async function portrait(c) {
  const p = await c.locator('.tl-stage').evaluate((s) => {
    const el = s.firstElementChild, b = s.getBoundingClientRect(), d = el.getBoundingClientRect();
    return { size: [el.offsetWidth, el.offsetHeight], box: b.height / b.width, off: Math.max(...['left', 'top', 'right', 'bottom'].map((k) => Math.abs(b[k] - d[k]))) };
  });
  assert.deepEqual(p.size, [1080, 1920]);
  assert.ok(Math.abs(p.box - 16 / 9) < 0.01 && p.off < 0.6, JSON.stringify(p));
}
const names = (page) => page.$$eval('.tl-name', (e) => e.map((x) => x.textContent));
const menu = async (page, name, act) => { await card(page, name).locator('.pf-dots').click(); await card(page, name).locator(`[role=menuitem][data-act=${act}]`).click(); };
const inEditor = (page) => page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && window.pharmacyAdmin.state.cur);
const back = async (page) => { await page.click('#ovBack'); await page.waitForFunction(() => window.pharmacyAdmin.view === 'library'); };
/** Open a template's own campaign URL, as copied, on a test device: what plays there. */
async function plays(url, device = 'DEVICE-VIC-MP-001') {
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 } });
  const page = await ctx.newPage();
  await page.goto(url.replace('${UniqueDeviceID}', device));
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready, null, { timeout: 20000 });
  const r = await page.evaluate(() => ({ info: window.pharmacyScreen.info, text: document.getElementById('screen').innerText }));
  await ctx.close();
  return r;
}

test('every template has a card: a drawn preview, its name and code, and nothing about active, schedules or stores', async () => {
  const { ctx, page, errors } = await open();
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'library');
  assert.deepEqual([await page.textContent('#pageTitle'), await page.title(), await page.textContent('#tlCount')], ['Templates', 'Templates', '10 templates']);
  assert.deepEqual(await page.$$eval('.tl-card:not(.tl-local)', (c) => c.map((x) => [x.querySelector('.tl-name').textContent, x.querySelector('.tl-code').textContent])), BUILT_IN);
  // Never blank: each preview holds that template's own drawing, in portrait, whole and to scale.
  for (const [name] of BUILT_IN) {
    const p = await card(page, name).locator('.tl-stage').evaluate((s) => ({ text: s.innerText.trim().length, w: s.clientWidth, drawn: Math.round(s.firstElementChild.getBoundingClientRect().width), cls: s.firstElementChild.className }));
    assert.ok(p.text > 5 && /screen/.test(p.cls) && !/\bland\b/.test(p.cls), `${name}: ${JSON.stringify(p)}`);
    assert.ok(Math.abs(p.w - p.drawn) <= 1, `${name} fills its card`);
    await portrait(card(page, name));
  }
  assert.match(await card(page, 'Christmas').locator('.tl-stage').innerText(), /Merry Christmas/);
  assert.equal(await page.isHidden('#tlFind'), true, 'no search for ten');
  // Local promo's own words are checked in its test below.
  const text = await page.evaluate(() => { const v = document.getElementById('tlView').cloneNode(true); v.querySelector('.tl-local').remove(); return v.textContent + document.getElementById('titlebar').innerText; });
  assert.doesNotMatch(text, /\bactive\b|inactive|playing|promotion|schedule|VIC-MP/i);
  assert.equal(await page.locator('[role=switch]:visible, #stView:visible').count(), 0);
  // The three dots: a built-in has no Delete.
  await card(page, 'Christmas').locator('.pf-dots').click();
  assert.deepEqual(await page.$$eval('.pf-menu:not([hidden]) [role=menuitem]', (b) => b.map((x) => x.lastChild.textContent)), ['Edit', 'Available to', 'Duplicate']);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'available');
  await page.keyboard.press('Escape');
  assert.equal(await card(page, 'Christmas').locator('.pf-dots').evaluate((b) => b === document.activeElement), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Copy URL: one click copies the campaign URL, which plays on a test device; the duration is the editor\'s; refused by the browser, the URL shows selected', async () => {
  const { ctx, page, errors } = await open();
  await card(page, 'Christmas').locator('.tl-copy').click();
  await card(page, 'Christmas').locator('.tl-ctx:text-is("Copied")').waitFor();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(url, `${dev.base}/pharmacy-screen.html?device=\${UniqueDeviceID}&promo=christmas`);
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'library', 'copying does not open the editor');
  assert.equal((await plays(url)).info.occasion, 'christmas');
  const tip = await card(page, 'Christmas').locator('.infotip').textContent();
  assert.match(tip, /Experience URL.*playback duration to 8 seconds/);
  await card(page, 'Christmas').locator('.tl-ctx:text-is("Copy URL")').waitFor();
  const seconds = {};
  for (const [name] of BUILT_IN) seconds[name] = await card(page, name).locator('.pbdur b').textContent();
  assert.deepEqual([seconds['Sales Promos'], seconds.Christmas], ['11s', '8s']);

  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); document.execCommand = () => false; });
  await card(page, 'Easter').locator('.tl-copy').click();
  await card(page, 'Easter').locator('.cpfield').waitFor();
  assert.match(await page.evaluate(() => document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)), /promo=easter$/);

  for (const name of ['Morning', 'Closed', 'Anzac Day']) {
    await card(page, name).locator('.tl-name').click();
    await inEditor(page);
    await page.waitForFunction((s) => document.getElementById('pbSecs').textContent === s, seconds[name]);
    await back(page);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Local promo: the last card copies its campaign URL, which plays the location\'s active promo; nothing to edit', async () => {
  const { ctx, page, errors } = await open();
  const local = page.locator('.tl-local');
  assert.equal(await page.$eval('#tlList', (l) => l.lastElementChild.classList.contains('tl-local')), true);
  assert.deepEqual([await local.locator('h2').textContent(), await local.locator('.tl-code').textContent(), await local.locator('.pbdur b').textContent()], ['Local promo', 'local-promo', '9s']);
  assert.match(await local.locator('.infotip').textContent(), /^Each location's own active promo plays\. Locations make and switch on their promos themselves\..*Experience URL.*9 seconds.*target the Show local promos store segment/);
  const stage = await local.locator('.tl-stage').evaluate((s) => ({ text: s.innerText, w: s.clientWidth, drawn: Math.round(s.firstElementChild.getBoundingClientRect().width) }));
  assert.match(stage.text, /Each location's own promo/);
  assert.ok(Math.abs(stage.w - stage.drawn) <= 1, JSON.stringify(stage));
  await portrait(local);
  assert.equal(await local.locator('.pf-dots, .tl-name, [data-act]:not([data-act=copy])').count(), 0);
  for (const part of ['.tl-stage', 'h2', '.tl-code']) await local.locator(part).click();
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'library', 'clicking it opens nothing');
  await local.locator('.tl-copy').click();
  await local.locator('.tl-ctx:text-is("Copied")').waitFor();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(url, `${dev.base}/pharmacy-screen.html?device=\${UniqueDeviceID}&promo=local-promo`);

  // With none active, the location's Fallback; then its own promo.
  assert.doesNotMatch((await plays(url)).text, /not found/i);
  const of = '/api/admin/pharmacies/seed-pharmacy-vic-mp-001/templates';
  const service = (await api('GET', '/api/admin/services')).body.find((s) => (s.businessType || 'pharmacy') === 'pharmacy').id;
  const made = await api('POST', of, { body: { name: 'Ours', design: { layout: 'service-spotlight', showLogo: true, images: {}, service: { id: service }, text: { headline: { text: 'Our own promo' }, accent: { text: 'Today' } } } } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await api('PUT', `${of}/${made.body.id}/state`, { body: { active: true } })).status, 200);
  assert.match((await plays(url)).text, /Our own promo/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a preview that cannot be drawn: the template\'s icon and name in the same portrait box', async () => {
  const { ctx, page, errors } = await open();
  await page.evaluate(() => {
    const set = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (...a) { if (a[0] === '--s-p') throw new Error('cannot draw'); return set.apply(this, a); };
    document.fonts.dispatchEvent(new Event('loadingdone')); // draws the previews again
  });
  const c = card(page, 'Morning');
  await c.locator('.tl-none').waitFor();
  assert.match(await c.locator('.tl-none').innerText(), /Morning$/);
  assert.equal(await c.locator('.tl-none .ms').count(), 1);
  await portrait(c);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the editor opens in Portrait; a switch to Landscape is remembered, and changes no card and no URL', async () => {
  const { ctx, page, errors } = await open(); // a new browser profile
  const shown = async (o) => {
    await page.waitForFunction((l) => { const s = document.getElementById('screen'); return s.classList.contains('screen') && s.innerText.trim() && s.classList.contains('land') === l; }, o === 'landscape');
    assert.equal(await page.getAttribute(`#orTabs [data-or=${o}]`, 'aria-selected'), 'true');
  };
  const urls = () => page.$$eval('.tl-card .cpfield', (f) => f.map((x) => x.value));
  const before = await urls();
  await card(page, 'Morning').locator('.tl-name').click();
  await inEditor(page);
  await shown('portrait');
  await page.click('#orTabs [data-or=landscape]');
  await shown('landscape');
  await back(page);
  await portrait(card(page, 'Morning'));
  assert.deepEqual(await urls(), before);
  await card(page, 'Christmas').locator('.tl-name').click();
  await inEditor(page);
  await shown('landscape');
  assert.deepEqual(errors, []);
  await ctx.close();
  // Another profile has made no choice.
  const other = await open();
  assert.equal(await other.page.getAttribute('#orTabs [data-or=portrait]', 'aria-selected'), 'true');
  await other.ctx.close();
});

for (const delay of [0, 150]) test(`Edit opens the master; the back link returns to the card, which shows the edit${delay ? ` (every answer ${delay} ms late)` : ''}`, async () => {
  const { ctx, page, errors } = await open({ delay });
  const at = () => page.evaluate(() => { const s = window.pharmacyAdmin.state; return [s.cur.isMaster, s.dpTab, document.getElementById('pvSel').value]; });
  await menu(page, 'Morning', 'edit');
  await inEditor(page);
  assert.deepEqual(await at(), [true, 'seed-promotion-morning', '__master']);
  assert.equal(await page.innerText('#ovBack span:last-child'), 'Templates');
  const words = `Morning ${delay}`;
  await page.locator('#dg').fill(words);
  await back(page);
  assert.match(await card(page, 'Morning').locator('.tl-stage').innerText(), new RegExp(words, 'i'));
  assert.deepEqual(await page.evaluate(() => [document.activeElement.className, document.activeElement.textContent]), ['tl-name', 'Morning']);
  // Straight back in, while the page is still being read again: what is typed is kept and saved.
  await card(page, 'Morning').locator('.tl-stage').click();
  await inEditor(page);
  await page.waitForTimeout(delay * 3);
  await page.locator('#dit').fill(`Typed ${delay}`);
  await back(page);
  const master = (await api('GET', '/api/admin/promotions/seed-promotion-morning')).body.master;
  assert.deepEqual([master.greeting, master.introTitle], [words, `Typed ${delay}`]);
  // Left on another business type, then Settings: another card still opens its own master, and Settings a location.
  await menu(page, 'Closed', 'edit');
  await inEditor(page);
  await page.selectOption('#pvSel', '__master:dentist');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.businessType === 'dentist');
  await back(page);
  await page.click('#tlSet');
  await page.waitForSelector('#pharmaciesCard');
  assert.equal(await page.inputValue('#storeSel'), 'seed-pharmacy-vic-mp-001');
  await back(page);
  await menu(page, 'Easter', 'edit');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  assert.deepEqual(await at(), [true, 'seed-promotion-easter', '__master']);
  assert.equal(await page.isVisible('#dpBody'), true, 'not on Settings');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('New template: the code follows the name, is checked as it is typed, and the template plays for every location', async () => {
  const { ctx, page, errors } = await open({ delay: 150 });
  await page.click('#tlAdd');
  assert.deepEqual(await page.$$eval('#tlFrom optgroup', (g) => g.map((x) => [x.label, x.children.length])), [['Templates', 10], ['Layouts', 2]]);
  await page.click('#tlCreate');
  assert.deepEqual([await page.textContent('#tlNameErr'), await page.textContent('#tlCodeErr')], ['Add a name.', 'Add a code.']);
  await page.fill('#tlName', "Mother's Day");
  assert.equal(await page.inputValue('#tlCode'), 'mothers-day');
  assert.deepEqual([await page.isHidden('#tlNameErr'), await page.isHidden('#tlCodeErr')], [true, true]);
  for (const [code, why] of [['morning', /already used by Morning/], ['local-promo', /reserved/], ['mothers day', /no spaces/], ['Mothers', /lower-case/]]) {
    await page.fill('#tlCode', code);
    assert.match(await page.textContent('#tlCodeErr'), why, code);
    await page.click('#tlCreate');
    assert.equal(await page.isVisible('#tlNew'), true, `${code} is refused`);
  }
  await page.fill('#tlCode', '');
  await page.fill('#tlName', "Mother's Day ");
  assert.equal(await page.inputValue('#tlCode'), 'mothers-day', 'emptied, it follows the name again');
  // Taken by someone else meanwhile: the server's answer, on the code.
  const other = (await api('POST', '/api/admin/promotions', { body: { name: 'Theirs', promoId: 'mothers-day', templateId: 'builtin-promotion-scenes' } })).body;
  await page.selectOption('#tlFrom', { label: "Valentine's Day" });
  await page.click('#tlCreate');
  await page.waitForFunction(() => /already used by Theirs/.test(document.getElementById('tlCodeErr').textContent));
  await api('DELETE', `/api/admin/promotions/${other.id}`);
  await page.click('#tlCreate');
  await page.waitForSelector('#tlNew', { state: 'hidden' });
  assert.deepEqual((await names(page)).at(-1), "Mother's Day");
  assert.equal(await page.textContent('#tlCount'), '11 templates');
  assert.match(await card(page, "Mother's Day").locator('.tl-stage').innerText(), /Happy Valentine/);
  await portrait(card(page, "Mother's Day"));

  // Its master is edited like any other, in the design it was copied with; the original keeps its own.
  await card(page, "Mother's Day").locator('.tl-name').click();
  await inEditor(page);
  assert.deepEqual([await page.inputValue('#pmToken'), await page.isDisabled('#pmTpl'), await page.isHidden('#pmHtml')], ['mothers-day', true, true]);
  assert.deepEqual(await page.$$eval('#pmTpl option', (o) => o.map((x) => x.textContent)), ["Valentine's Day"]);
  await page.locator('#o0text').fill("Happy Mother's Day");
  await back(page);
  const url = `${dev.base}/pharmacy-screen.html?device=\${UniqueDeviceID}&promo=mothers-day`;
  for (const device of ['DEVICE-VIC-MP-001', 'DEVICE-VIC-MP-004']) {
    const r = await plays(url, device);
    assert.deepEqual([r.info.promo, r.info.occasion], ['mothers-day', 'valentines-day'], device);
    assert.match(r.text, /Happy Mother's Day/, device);
  }
  assert.match((await plays(url.replace('mothers-day', 'valentines-day'))).text, /Happy Valentine/);

  // From a layout: it plays in each location's own colours and logo area, with sample wording.
  await page.click('#tlAdd');
  await page.fill('#tlName', 'Winter');
  await page.selectOption('#tlFrom', { label: 'Opening hours' });
  await page.click('#tlCreate');
  await card(page, 'Winter').waitFor();
  assert.equal((await plays(url.replace('mothers-day', 'winter'))).info.base, 'hours');
  assert.ok((await api('GET', '/api/admin/promotions')).body.find((p) => p.promoId === 'winter').master.headlines.length >= 3, 'saved with a master of its own');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Duplicate, then Delete: it asks first and warns, then the URL shows the error state; a refused delete says why', async () => {
  const { ctx, page, errors } = await open();
  await menu(page, 'Christmas', 'duplicate');
  assert.deepEqual([await page.textContent('#tlNewT'), await page.inputValue('#tlName'), await page.inputValue('#tlCode'), await page.isHidden('#tlFromRow')], ['Duplicate Christmas', 'Christmas (copy)', 'christmas-copy', true]);
  await page.click('#tlNew [data-close]');
  assert.equal(await card(page, 'Christmas').locator('.pf-dots').evaluate((b) => b === document.activeElement), true, 'cancelled: back where it was asked');
  await menu(page, 'Christmas', 'duplicate');
  await page.click('#tlCreate');
  await card(page, 'Christmas (copy)').waitFor();
  const url = await card(page, 'Christmas (copy)').locator('.cpfield').inputValue();
  assert.equal((await plays(url)).info.occasion, 'christmas');

  await menu(page, 'Christmas (copy)', 'delete');
  assert.equal(await page.textContent('#tlDelT'), 'Delete Christmas (copy)?');
  assert.match(await page.textContent('#tlDel'), /Campaigns using its URL will stop working/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
  await page.click('#tlDel [data-close]');
  assert.ok((await names(page)).includes('Christmas (copy)'));
  await menu(page, 'Christmas (copy)', 'delete');
  await page.route('**/api/admin/promotions/*', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: '{"error":{"code":"version-conflict","message":"Changed by someone else"}}' }));
  await page.click('#tlDelOk');
  await page.waitForSelector('#tlDelErr:not([hidden])');
  await page.unroute('**/api/admin/promotions/*');
  await page.click('#tlDelOk');
  await card(page, 'Christmas (copy)').waitFor({ state: 'detached' });
  assert.match((await plays(url)).text, /Promotion not found/);
  for (const [, code] of BUILT_IN) {
    const p = (await api('GET', '/api/admin/promotions')).body.find((x) => x.promoId === code);
    assert.equal((await api('DELETE', `/api/admin/promotions/${p.id}`)).status, 409, code);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

const ALL = ['pharmacy', 'dentist', 'medical-centre'];
const types = (page, box) => page.$$eval(`${box} input`, (l) => l.filter((x) => x.checked).map((x) => x.value));
const setTypes = async (code, availableTo) => assert.equal((await api('PATCH', `/api/admin/promotions/seed-promotion-${code}`, { body: { availableTo } })).status, 200);

test('Available to: a card names the types unless it is all three; at least one stays ticked; by keyboard and by touch, at 390 px and on a tablet', async () => {
  for (const [width, delay] of [[390, 0], [820, 150], [1163, 0]]) {
    const { ctx, page, errors } = await open({ viewport: { width, height: 844 }, delay });
    assert.deepEqual(await page.$$eval('.tl-card', (l) => l.filter((c) => c.querySelector('.tl-types')).map((c) => [c.querySelector('.tl-name').textContent, c.querySelector('.tl-types .pill').textContent])), [['Sales Promos', 'Pharmacy']]);
    await menu(page, 'Easter', 'available');
    assert.equal(await page.textContent('#tlAvailT'), 'Easter');
    assert.deepEqual(await types(page, '#tlAvailTypes'), ALL);
    assert.deepEqual(await page.$$eval('#tlAvailTypes label', (l) => l.map((x) => x.textContent)), ['Pharmacy', 'Dentist', 'Medical centre']);
    const box = await page.evaluate(() => { const d = document.getElementById('tlAvail').getBoundingClientRect(), l = [...document.querySelectorAll('#tlAvailTypes label')].map((x) => x.getBoundingClientRect()); return { inside: d.left >= 0 && d.right <= innerWidth && l.every((r) => r.left >= d.left && r.right <= d.right), low: l.filter((r) => r.height < 43.5).length, over: l.some((a, i) => l.some((b, k) => k > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)) }; });
    assert.deepEqual(box, { inside: true, low: 0, over: false }, `${width}px`);
    // The keyboard: the focus starts on the first box; the last one can't go.
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Space'); if (i < 2) await page.keyboard.press('Tab'); }
    assert.equal(await page.textContent('#tlAvailTypesErr'), 'Choose at least one business type.');
    await page.keyboard.press('Enter');
    assert.equal(await page.isVisible('#tlAvail'), true, 'refused');
    assert.deepEqual((await api('GET', '/api/admin/promotions/seed-promotion-easter')).body.availableTo, ALL, 'nothing is saved');
    assert.equal(await page.evaluate(() => document.activeElement.value), 'pharmacy', 'the focus is where one can be chosen');
    for (const key of ['Tab', 'Tab', 'Space']) await page.keyboard.press(key); // Medical centre again
    assert.equal(await page.isHidden('#tlAvailTypesErr'), true);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#tlAvail', { state: 'hidden' });
    assert.equal(await card(page, 'Easter').locator('.tl-types .pill').textContent(), 'Medical centre');
    assert.equal(await card(page, 'Easter').locator('.pf-dots').evaluate((b) => b === document.activeElement), true);
    assert.deepEqual((await api('GET', '/api/admin/promotions/seed-promotion-easter')).body.availableTo, ['medical-centre']);
    // It opens on a type it is for, whose templates alone are offered.
    await card(page, 'Easter').locator('.tl-name').click();
    await inEditor(page);
    assert.deepEqual([await page.inputValue('#pvSel'), await page.$eval('#dpTabs [aria-selected=true]', (b) => b.dataset.dp)], ['__master:medical-centre', 'seed-promotion-easter']);
    const tabs = () => page.$$eval('#dpTabs button', (l) => l.map((b) => b.dataset.dp.replace('seed-promotion-', '')));
    assert.deepEqual([(await tabs()).includes('sale'), (await tabs()).includes('easter')], [false, true]);
    await page.selectOption('#pvSel', '__master:dentist');
    await page.waitForFunction(() => window.pharmacyAdmin.state.cur.businessType === 'dentist');
    assert.deepEqual([(await tabs()).includes('sale'), (await tabs()).includes('easter')], [false, false]);
    await page.selectOption('#pvSel', 'seed-pharmacy-vic-mp-001');
    await page.waitForFunction(() => window.pharmacyAdmin.state.cur.id === 'seed-pharmacy-vic-mp-001');
    assert.deepEqual([(await tabs()).includes('sale'), (await tabs()).includes('easter')], [true, false]);
    await back(page);
    await setTypes('easter', ALL);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('New template is for every type, a copy for its original\'s; what is ticked by hand stays', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#tlAdd');
  assert.deepEqual(await types(page, '#tlNewTypes'), ALL);
  await page.selectOption('#tlFrom', { label: 'Sales Promos' });
  assert.deepEqual(await types(page, '#tlNewTypes'), ['pharmacy']);
  await page.selectOption('#tlFrom', { label: 'Opening hours' });
  assert.deepEqual(await types(page, '#tlNewTypes'), ALL);
  for (const id of ALL) await page.uncheck(`#tlNewTypes input[value=${id}]`);
  await page.fill('#tlName', 'Smiles');
  await page.click('#tlCreate');
  assert.equal(await page.textContent('#tlNewTypesErr'), 'Choose at least one business type.');
  assert.equal(await page.isVisible('#tlNew'), true);
  await page.check('#tlNewTypes input[value=dentist]');
  await page.selectOption('#tlFrom', { label: 'Sales Promos' });
  assert.deepEqual(await types(page, '#tlNewTypes'), ['dentist'], 'chosen by hand');
  await page.selectOption('#tlFrom', { label: 'Opening hours' });
  await page.click('#tlCreate');
  await card(page, 'Smiles').waitFor();
  assert.equal(await card(page, 'Smiles').locator('.tl-types .pill').textContent(), 'Dentist');
  await menu(page, 'Sales Promos', 'duplicate');
  assert.deepEqual(await types(page, '#tlNewTypes'), ['pharmacy']);
  await page.click('#tlCreate');
  await card(page, 'Sales Promos (copy)').waitFor();
  const all = (await api('GET', '/api/admin/promotions')).body;
  assert.deepEqual(['smiles', 'sales-promos-copy'].map((c) => all.find((p) => p.promoId === c).availableTo), [['dentist'], ['pharmacy']]);
  for (const code of ['smiles', 'sales-promos-copy']) await remove(code);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a dentist\'s screen sent Big Brand Sale plays its branded Fallback; its own templates play; an unknown code is still an error', async () => {
  const at = '/api/admin/pharmacies/seed-pharmacy-vic-mp-003';
  const store = (await api('GET', '/api/admin/pharmacies')).body.find((p) => p.storeCode === 'VIC-MP-004');
  const url = (code) => `${dev.base}/pharmacy-screen.html?device=\${UniqueDeviceID}&promo=${code}`, on = (code) => plays(url(code), 'DEVICE-VIC-MP-004');
  assert.equal((await on('sale')).info.base, 'sale');
  assert.equal((await api('PATCH', at, { body: { businessType: 'dentist', confirmServices: true } })).status, 200);
  const sale = await on('sale');
  assert.deepEqual([store.id, sale.info.base, sale.info.occasion, sale.info.promo], ['seed-pharmacy-vic-mp-003', 'occasion', 'fallback', 'sale']);
  assert.match(sale.text, /Thank you/);
  assert.doesNotMatch(sale.text, /not found|pharmacist|% ?off/i);
  assert.match((await on('morning')).text, /Good morning/);
  const none = await on('nope');
  assert.deepEqual([none.info, /Promotion not found/.test(none.text)], [null, true]);
  assert.equal((await api('PATCH', at, { body: { businessType: 'pharmacy', confirmServices: true } })).status, 200);
});

test('more than 12 templates: a search by name; a template added elsewhere shows when the page comes back into view', async () => {
  for (const code of ['mothers-day', 'winter']) await remove(code);
  const add = (n) => api('POST', '/api/admin/promotions', { body: { name: `Extra ${n}`, promoId: `extra-${n}`, templateId: 'builtin-promotion-scenes' } });
  for (const n of [1, 2]) await add(n);
  const { ctx, page, errors } = await open();
  assert.deepEqual([await page.textContent('#tlCount'), await page.isHidden('#tlFind')], ['12 templates', true]);
  await add(3);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.getElementById('tlCount').textContent === '13 templates');
  await page.fill('#tlQ', 'extra');
  assert.deepEqual([await names(page), await page.textContent('#tlCount')], [['Extra 1', 'Extra 2', 'Extra 3'], '3 of 13 templates']);
  assert.equal(await page.locator('.tl-local').count(), 0, 'the search covers Local promo too');
  await page.fill('#tlQ', 'local');
  assert.deepEqual([await names(page), await page.locator('.tl-local').count()], [[], 1]);
  await page.fill('#tlQ', 'zzz');
  assert.match(await page.textContent('#tlList'), /No template has that name/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a store user never reaches this page, or its API', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(dev.base + '/admin/');
  await page.fill('#gateTokenIn', 'dev-store');
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
  assert.deepEqual([await page.evaluate(() => window.pharmacyAdmin.view), await page.isHidden('#tlView')], ['store', true]);
  await ctx.close();
  const body = { name: 'X', promoId: 'x', from: 'seed-promotion-easter' };
  for (const [method, path] of [['POST', ''], ['PATCH', '/seed-promotion-easter'], ['DELETE', '/seed-promotion-easter']]) assert.equal((await api(method, `/api/admin/promotions${path}`, { token: 'dev-store', body })).status, 403, method);
});

// The PH content frame: sidebar collapsed (70 px) or expanded (256 px) on a laptop and a tablet, and a phone. (13
// templates are there by now, so the search is too.)
for (const [width, columns] of [[1400, 6], [1330, 5], [1144, 5], [954, 4], [768, 3], [390, 2], [360, 2]]) test(`layout at ${width}px: nothing clipped, overlapping or scrolling sideways; touch targets at least 44px`, async () => {
  const { ctx, page, errors } = await open({ viewport: { width, height: 900 } });
  const r = await page.evaluate(() => {
    const rect = (e) => e.getBoundingClientRect(), problems = [];
    for (const c of document.querySelectorAll('.tl-card')) {
      const cr = rect(c), parts = [...c.querySelectorAll('.tl-copy, .pbdur')].map(rect);
      for (const x of parts) if (x.left < cr.left || x.right > cr.right + 0.5 || x.bottom > cr.bottom) problems.push('outside its card');
      if (parts[0].right > parts[1].left && parts[0].bottom > parts[1].top) problems.push('Copy URL overlaps the duration');
      const name = c.querySelector('.tl-name>span');
      if (name && name.scrollHeight > name.clientHeight + 1) problems.push(`${name.textContent} is cut off`);
    }
    for (const b of document.querySelectorAll('.tl-card button:not([role=menuitem]), .tl-url .infowrap .ms, .ov-acts button, #tlQ')) if (rect(b).width && (rect(b).height < 44 || rect(b).width < 44)) problems.push(`${b.className || b.id} is ${rect(b).width}x${rect(b).height}`);
    return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, problems: [...new Set(problems)], columns: getComputedStyle(document.getElementById('tlList')).gridTemplateColumns.split(' ').length };
  });
  assert.deepEqual(r, { overflow: 0, problems: [], columns });
  if (width > 480) assert.ok(await page.$$eval('.tl-url', (u) => u.every((x) => x.clientHeight <= 46)), 'Copy URL and the duration share a line');
  for (const n of [0, 13]) await portrait(page.locator('.tl-card').nth(n));
  for (const n of [0, 3, 12, 13]) {
    const c = page.locator('.tl-card').nth(n);
    const inside = async (sel) => c.locator(sel).evaluate((e) => { const x = e.getBoundingClientRect(); return x.left >= 0 && x.right <= document.documentElement.clientWidth; });
    if (n < 13) { // 13: Local promo, which has no menu
      await c.locator('.pf-dots').click();
      assert.ok(await inside('.pf-menu'), 'the menu is inside the frame');
      await page.keyboard.press('Escape');
    }
    await c.locator('.infowrap .ms').focus();
    assert.ok(await inside('.infotip'), 'the tooltip is inside the frame');
  }
  // Refused by the browser, the longer label and the URL still fit the card.
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); document.execCommand = () => false; });
  const first = page.locator('.tl-card').first();
  await first.locator('.tl-copy').click();
  await first.locator('.cpfield').waitFor();
  assert.deepEqual(await first.evaluate((c) => { const m = c.getBoundingClientRect(); return [...c.querySelectorAll('.tl-copy, .pbdur, .cpfield')].filter((e) => { const x = e.getBoundingClientRect(); return x.left < m.left || x.right > m.right || x.bottom > m.bottom; }).length; }), 0);
  await page.click('#tlAdd');
  const d = await page.locator('#tlNew').boundingBox();
  assert.ok(d.x >= 0 && d.x + d.width <= width, 'the dialog fits');
  assert.deepEqual(errors, []);
  await ctx.close();
});
