// A location's own page (REQUIREMENTS.md items 52 and 54), where a store user and an administrator's ?store= link land:
// a card for each local promo in priority order, with the switch, dragging and Move up / Move down, then Morning and
// Afternoon; and Settings. The real editor in
// Chromium against the real config API, in memory, with every answer 150 ms late, so nothing here depends on timing.
//
//   npm run test:store

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';
import { withClock } from './clock.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { png } = require('../../config-api/test/images.js');
const STORE = 'seed-pharmacy-vic-mp-003', // the seed's id for VIC-MP-004, dev-store's own store
  OTHER = 'seed-pharmacy-vic-mp-001', LATE = 150;
const MORNING = 'seed-promotion-morning', AFTERNOON = 'seed-promotion-afternoon';
let dev, browser;

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(dev.base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw || !body ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const at = `/api/admin/pharmacies/${STORE}`;
const saved = async () => (await api('GET', `${at}/templates`)).body.templates;
const onScreen = async (code = 'VIC-MP-004') => (await api('GET', `/api/screens/${code}`, { token: null })).body;

before(async () => {
  dev = await startDevServer({ quiet: true });
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { baseUrls: ['https://ph-primary.example'], token: 'ph-store-test-Zq7W1234' } })).status, 200);
  browser = withClock(await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}));
});
after(async () => { if (browser) await browser.close(); if (dev) await dev.close(); });

/** The location with just these promos: [[name, active]]. */
async function promos(...list) {
  for (const t of await saved()) assert.equal((await api('DELETE', `${at}/templates/${t.id}`)).status, 200);
  const image = async () => (await api('POST', `${at}/template-images`, { body: png(90, 160) })).body.imageId;
  for (const [name, active] of list) {
    const t = await api('POST', `${at}/templates`, { body: { name, design: { layout: 'full-image', images: { portrait: { imageId: await image() } } } } });
    assert.equal(t.status, 201);
    if (active) assert.equal((await api('PUT', `${at}/templates/${t.body.id}/state`, { body: { active } })).status, 200);
  }
}
// date: pin the browser's date.
async function open({ token = 'dev-store', viewport = { width: 1024, height: 1000 }, path = '/admin/', touch = false, date } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch });
  let down = false;
  await ctx.route('**/api/admin/**', async (route) => {
    try {
      if (down) return await route.continue(); // route.fetch() is not the browser's own request: it would get through
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, LATE));
      await route.fulfill({ response });
    } catch (e) { /* the page was reloaded or closed meanwhile */ }
  });
  const page = await ctx.newPage();
  if (date) await page.clock.setFixedTime(new Date(date));
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.view === 'store');
  await page.waitForSelector('#owNew:not([disabled])');
  /** The network goes, as far as the browser can tell, or is back. */
  const offline = async (v) => { down = v; await ctx.setOffline(v); };
  return { ctx, page, errors, offline, close: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
const row = (page, name) => page.locator('.ow-card', { has: page.locator(`.tl-name span:text-is("${name}")`) });
const menu = async (page, name, act) => { await row(page, name).locator('.pf-dots').click(); await row(page, name).locator(`[role=menuitem][data-act=${act}]`).click(); };
/** The list as it reads: ["1 Name Active, Plays first", …]. */
const rows = (page) => page.$$eval('.ow-card', (l) => l.map((r) => `${r.querySelector('.ow-no').lastChild.textContent} ${r.querySelector('.tl-name').textContent} ${r.querySelector('.pr-stl').textContent}${r.querySelector('.ow-first') ? `, ${r.querySelector('.ow-first').textContent}` : ''}`));
const said = (page, text) => page.waitForFunction((t) => document.getElementById('owLive').textContent.includes(t), text);
/** Every preview on the page is drawn: something is on it, whole, and it is the size of its box. */
const drawn = async (page) => {
  await page.waitForFunction(() => { const l = [...document.querySelectorAll('#stView .tl-card:not(.ow-none) .tl-stage')]; return l.length && l.every((t) => t.querySelector('.screen') && !t.querySelector('.tl-none')); });
  assert.deepEqual(await page.$$eval('#stView .tl-card:not(.ow-none) .tl-stage', (l) => l.map((t) => { const s = t.querySelector('.screen').getBoundingClientRect(), b = t.getBoundingClientRect(); return Math.abs(s.width - b.width) <= 1 && Math.abs(s.height - b.height) <= 1 && Math.abs(b.height / b.width - 16 / 9) < 0.01 && t.querySelector('.screen').childElementCount > 0; }).filter((x) => !x)), []);
};
const settings = async (page) => { await page.click('#stSet'); await page.waitForFunction(() => window.pharmacyAdmin.view === 'settings'); };
const toCards = async (page) => { await page.click('#ovBack'); await page.waitForFunction(() => window.pharmacyAdmin.view === 'store'); };
const editCard = async (page, name) => { const c = page.locator('.st-card', { has: page.locator(`.tl-name span:text-is("${name}")`) }); await c.locator('.pf-dots').click(); await c.locator('[role=menuitem][data-act=edit]').click(); };
const flush = async (page) => { await page.evaluate(() => window.pharmacyAdmin.flush()); await page.waitForFunction(() => !window.pharmacyAdmin.pending()); };

test('a store user lands on its promo cards, like Templates: local promos, then Morning and Afternoon, and nothing to fill in', async () => {
  await promos();
  for (const [token, path] of [['dev-store', '/admin/'], ['dev-admin', '/admin/?store=VIC-MP-004']]) {
    const { page, close } = await open({ token, path });
    assert.equal(await page.textContent('#pageTitle'), 'Display Promotions', token);
    assert.deepEqual(await page.$$eval('#stView .ov-acts button', (b) => b.map((x) => x.lastChild.textContent)), ['Settings', 'New local promo']);
    // None of its own yet: a dashed card first, the size of the others.
    assert.deepEqual(await page.$$eval('#owGrid .tl-card', (c) => c.map((x) => (x.querySelector('.tl-name') || x.querySelector('b')).textContent)), ['New local promo', 'Morning', 'Afternoon']);
    const [a, b] = await page.$$eval('#owGrid .tl-card', (c) => c.map((x) => { const r = x.getBoundingClientRect(); return [r.width, r.height].map(Math.round); }));
    assert.deepEqual(a, b);
    assert.equal(await page.$eval('#owNone', (e) => getComputedStyle(e).borderTopStyle), 'dashed');
    // No form, warning, list of gaps or required mark; no switch or URL on Morning and Afternoon, no other template, and
    // no claim that anything is playing.
    assert.equal(await page.locator('#stView :is(input,select,.req,.inh-alert,.warn,[role=alert]):visible, #stCards [role=switch]').count(), 0);
    const text = await page.$eval('#stView', (v) => { const c = v.cloneNode(true); c.querySelectorAll('.tl-stage, #stSettings').forEach((x) => x.remove()); return c.textContent; });
    assert.doesNotMatch(text, /missing|required|incomplete|Closed|Seasonal|Christmas|Sales Promos|promo=|Playback|Copy URL|now playing|is playing/i);
    assert.match(await page.textContent('#owTip'), /Local promo segment is on: turn it on in Retail Admin, under Store Info, Store Segments/);
    assert.match(await page.textContent('#ovTip'), /\$\{Suburb\} are filled in automatically on the screen/);
    for (const id of ['#tlView', '#app', '#ovBack', '#toolbar', '#stSettings']) assert.equal(await page.isHidden(id), true, id);
    await drawn(page);
    // The dashed card and the button ask the same; anywhere on Morning's card opens it.
    for (const b of ['#owNone', '#owNew']) { await page.click(b); await page.click('#owPick [data-close]'); }
    await page.locator('.st-card .tl-stage').first().click();
    await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor');
    assert.equal(await page.textContent('#pageTitle'), 'Morning and Afternoon');
    await toCards(page);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Morning', 'back on its card');
    await close();
  }
});

test('its page has the same cards, grid and header as Templates', async () => {
  await promos(['A']);
  const look = (page, list) => page.evaluate((l) => {
    const c = document.querySelector(`${l} .tl-card`), css = (e, ...k) => k.map((x) => getComputedStyle(e)[x]);
    return [css(document.querySelector(l), 'display', 'gap'), getComputedStyle(document.querySelector(l)).gridTemplateColumns.split(' ').length, Math.round(c.getBoundingClientRect().width), css(c, 'border', 'borderRadius'), css(c.querySelector('.tl-name'), 'font', 'minHeight'), css(document.getElementById('pageTitle'), 'font'), Math.round(c.getBoundingClientRect().top)];
  }, list);
  for (const width of [1400, 954, 390]) {
    const store = await open({ viewport: { width, height: 900 } }), hq = await browser.newContext({ viewport: { width, height: 900 } }), page = await hq.newPage();
    await page.goto(`${dev.base}/admin/`);
    await page.fill('#gateTokenIn', 'dev-admin');
    await page.click('#gateToken button[type=submit]');
    await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
    for (const p of [store.page, page]) await p.evaluate(() => document.fonts.ready);
    const [a, b] = [await look(store.page, '#owGrid'), await look(page, '#tlList')];
    if (width === 390) { a.pop(); b.pop(); } // the buttons take a line more under the count's tooltip
    assert.deepEqual(a, b, `${width}px`);
    await hq.close();
    await store.close();
  }
});

test('the site root with ?store= (the PH Experience URL) keeps its query through the redirect and lands on that store; an unresolved or unknown store code says the pharmacy is not found', async () => {
  // The redirect itself: / and /admin go to /admin/ with the query string, as on Firebase Hosting and CloudFront.
  for (const from of ['/?store=VIC-MP-004', '/admin?store=VIC-MP-004']) {
    const r = await fetch(dev.base + from, { redirect: 'manual' });
    assert.equal(r.status, 302, from);
    assert.equal(r.headers.get('location'), '/admin/?store=VIC-MP-004', from);
  }
  // A store user and an administrator (the fallback sign-in) both land on that one store, not the editor.
  for (const token of ['dev-store', 'dev-admin']) {
    const { page, close } = await open({ token, path: '/?store=VIC-MP-004' });
    const u = new URL(page.url());
    assert.equal(u.pathname + u.search, '/admin/?store=VIC-MP-004', token);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'store', token);
    assert.equal(await page.isHidden('#app'), true, `${token}: the editor stays closed`);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.storeCode), 'VIC-MP-004', token);
    await close();
  }
  // ${StoreCode} left unresolved (opened outside Personalisation Hub), or a store code no pharmacy has: Pharmacy not
  // found, and no editor, whoever opens it.
  const cases = [['dev-admin', '/?store=${StoreCode}'], ['dev-store', '/?store=${StoreCode}'], ['dev-admin', '/?store=NO-SUCH-STORE']];
  for (const [token, path] of cases) {
    const ctx = await browser.newContext({ viewport: { width: 1210, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(dev.base + path);
    await page.fill('#gateTokenIn', token);
    await page.click('#gateToken button[type=submit]');
    await page.waitForSelector('#gateBlocked:not([hidden])', { timeout: 20000 });
    assert.equal(await page.textContent('#gateTitle'), 'Location not found', `${token} ${path}`);
    assert.match(await page.textContent('#gateBlockedTx'), path.includes('$') ? /no store code.*Personalisation Hub/ : /No location has the store code NO-SUCH-STORE/);
    assert.equal(await page.isHidden('#app'), true, `${token} ${path}: no editor`);
    assert.equal(await page.isHidden('#stView'), true);
    await ctx.close();
  }
});

test('one of each kind: each starts Inactive at the bottom; a Sales promo shows the location\'s own brands and offer', async () => {
  await promos();
  const { page, close } = await open();
  await page.click('#owNew');
  assert.deepEqual(await page.$$eval('#owLayouts b', (b) => b.map((x) => x.textContent)), ['Full-screen image', 'Image with headline and offer', 'Service spotlight', 'Sales promo']);
  await page.click('#owPick [data-close]');
  const make = async (layout, name, fill) => {
    await page.click('#owNew');
    await page.click(`[data-l=${layout}]`);
    await page.fill('#owfName', name);
    await fill();
    await page.click('#owfSave');
    await page.waitForFunction(() => document.getElementById('owfState').textContent === 'No changes to save.');
    await page.click('#owfBack');
    await row(page, name).waitFor();
  };
  const image = async () => { await page.setInputFiles('#owfF-portrait', { name: 'a.png', mimeType: 'image/png', buffer: png(90, 160) }); await page.waitForSelector('#owfS-portrait img'); };
  await make('full-image', 'Poster', image);
  await make('image-headline', 'Offer', async () => { await image(); await page.fill('#owf-headline', 'Hello'); await page.fill('#owf-offer', '10% off'); });
  await make('service-spotlight', 'Service', async () => { await page.selectOption('#owfSvc', { index: 1 }); });
  await make('sales-promo', 'Sale', async () => {
    assert.equal(await page.locator('#owfS-portrait').count(), 0, 'no image to add');
    const refused = async (text) => { await page.click('#owfSave'); await page.waitForFunction((t) => document.getElementById('owfErr').textContent === t && !document.getElementById('owfSave').disabled, text); };
    await refused('Add at least one brand');
    await page.fill('#owsB0', 'ORAL-B');
    await page.click('#owsAdd');
    await page.fill('#owsB1', 'COLGATE');
    await page.click('#owsBrands [data-b="1"] [data-mv="-1"]');
    await refused('Enter an offer value from 1 to 99');
    await page.fill('#owsValue', '25');
    await refused('Pick an end date');
    await page.fill('#owsEnd', '2020-01-31');
    assert.equal(await page.isVisible('#owsPast'), true, 'a date already over is said');
    await page.fill('#owsEnd', '2037-01-31');
    assert.equal(await page.isVisible('#owsPast'), false);
    await page.fill('#owsHeadline1', 'WINTER');
    assert.equal(await page.inputValue('#owsFoot1'), 'WINTER SALE · UP TO 25% OFF');
    await page.waitForFunction(() => /WINTER/.test(document.getElementById('screen').textContent));
    assert.match(await page.textContent('#tlTime'), /\/ 10\.0s · 2 scenes$/);
    await page.click('#tl button:nth-child(2)');
    await page.waitForFunction(() => /COLGATE · ORAL-B/.test(document.getElementById('screen').textContent));
    assert.match(await page.textContent('#screen'), /Saturday 31st January/);
  });
  assert.deepEqual(await rows(page), ['1 Poster Inactive', '2 Offer Inactive', '3 Service Inactive', '4 Sale Inactive']);
  await drawn(page);
  assert.match(await row(page, 'Sale').locator('.tl-stage').textContent(), /COLGATE.*ORAL-B/);
  // The frame gets narrow, and wide again: the previews keep to their boxes.
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForFunction(() => [...document.querySelectorAll('#stView .tl-stage')].every((t) => Math.abs(t.querySelector('.screen').getBoundingClientRect().width - t.getBoundingClientRect().width) <= 1));
  }
  // Switched on it is what the campaign plays, with the location's own copy.
  await row(page, 'Sale').locator('.pr-switch').click();
  await said(page, 'Sale is Active');
  const { brands, value } = (await onScreen()).localPromo.design.sale;
  assert.deepEqual([brands, value], [['COLGATE', 'ORAL-B'], 25]);
  const screen = await page.context().newPage();
  await screen.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-004&promo=local-promo&scene=0`);
  await screen.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready && window.pharmacyScreen.localPromo);
  assert.match(await screen.textContent('#screen'), /WINTER.*COLGATE.*ORAL-B/s);
  // Opened again it is as it was saved.
  await page.bringToFront();
  await menu(page, 'Sale', 'edit');
  assert.deepEqual([await page.inputValue('#owsB0'), await page.inputValue('#owsValue'), await page.inputValue('#owsEnd'), await page.textContent('#owfState')], ['COLGATE', '25', '2037-01-31', 'No changes to save.']);
  await close();
});

test('the switch: the highest Active one reads Plays first, at once and after a reload; a refused change is put back', async () => {
  await promos(['A'], ['B'], ['C']);
  const { page, close } = await open();
  await row(page, 'A').locator('.pr-switch').click();
  await row(page, 'B').locator('.pr-switch').click(); // before the first has answered
  const on = ['1 A Active, Plays first', '2 B Active', '3 C Inactive'];
  assert.deepEqual(await rows(page), on, 'shown at once');
  await said(page, 'B is Active');
  assert.equal(await row(page, 'B').locator('.pr-switch').evaluate((b) => b === document.activeElement), true, 'the focus stays');
  assert.deepEqual(await rows(page), on);
  assert.deepEqual((await saved()).map((t) => t.active), [true, true, false]);
  await row(page, 'A').locator('.pr-switch').click();
  assert.deepEqual(await rows(page), ['1 A Inactive', '2 B Active, Plays first', '3 C Inactive']);
  await said(page, 'A is Inactive');
  await page.reload();
  await page.waitForSelector('.ow-card');
  assert.deepEqual(await rows(page), ['1 A Inactive', '2 B Active, Plays first', '3 C Inactive']);

  await page.route('**/state', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: '{"error":{"code":"template-incomplete","message":"C is not complete."}}' }));
  await row(page, 'C').locator('.pr-switch').click();
  await page.waitForSelector('#owErr:not([hidden])');
  assert.equal(await page.textContent('#owErr'), 'C was not switched on. C is not complete.');
  assert.deepEqual(await rows(page), ['1 A Inactive', '2 B Active, Plays first', '3 C Inactive']);
  await close();
});

test('the order: dragging, and Move up and Move down, save at once and hold; a refused order is put back with a message', async () => {
  await promos(['A', true], ['B', true], ['C', true]);
  const { page, close } = await open();
  const drag = async (name, over, part) => {
    const a = await row(page, name).locator('.ow-drag').boundingBox(), b = await row(page, over).boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * part, b.y + b.height / 2, { steps: 5 });
    await page.mouse.up();
  };
  const order = async () => (await rows(page)).map((r) => r.split(' ')[1]).join('');
  await drag('C', 'A', 0.2);
  assert.deepEqual(await rows(page), ['1 C Active, Plays first', '2 A Active', '3 B Active'], 'shown at once');
  await said(page, 'C is now priority 1');
  assert.deepEqual((await saved()).map((t) => t.name), ['C', 'A', 'B']);
  assert.equal((await onScreen()).localPromo.id, (await saved())[0].id);
  await page.reload();
  await page.waitForSelector('.ow-card');
  assert.equal(await order(), 'CAB');
  await drag('C', 'B', 0.8);
  assert.equal(await order(), 'ABC');
  await drag('A', 'A', 0.9); // let go where it was
  assert.equal(await order(), 'ABC');
  await said(page, 'C is now priority 3');

  // By keyboard, several in a row without waiting.
  assert.deepEqual([await row(page, 'A').locator('[data-act=up]').isDisabled(), await row(page, 'C').locator('[data-act=down]').isDisabled()], [true, true]);
  await row(page, 'C').locator('.pf-dots').focus();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown'); // Edit, Duplicate, Rename, Move up
  await page.keyboard.press('Enter');
  assert.equal(await order(), 'ACB');
  assert.equal(await row(page, 'C').locator('.pf-dots').evaluate((b) => b === document.activeElement), true, 'the focus goes with it');
  await menu(page, 'C', 'up');
  await menu(page, 'A', 'down');
  assert.equal(await order(), 'CBA');
  await said(page, 'A is now priority 3');
  assert.deepEqual((await saved()).map((t) => t.name), ['C', 'B', 'A']);

  // Someone else deleted one meanwhile: refused, and the list is what is saved now.
  assert.equal((await api('DELETE', `${at}/templates/${(await saved())[1].id}`)).status, 200);
  await menu(page, 'A', 'up');
  await page.waitForSelector('#owErr:not([hidden])');
  assert.match(await page.textContent('#owErr'), /^The new order was not saved\. /);
  await row(page, 'B').waitFor({ state: 'detached' }); // it was the order before at once, and is now what was read again
  assert.equal(await order(), 'CA');
  assert.match(await page.textContent('#owErr'), /^The new order was not saved\. /);
  // It works again from there, and the message goes.
  await menu(page, 'A', 'up');
  await said(page, 'A is now priority 1');
  assert.equal(await page.isHidden('#owErr'), true);
  await close();
});

const NO_NETWORK = 'The server could not be reached. Check your connection and try again.';
const failed = (page, text) => page.waitForFunction((t) => { const e = document.getElementById('owErr'); return !e.hidden && e.textContent === t; }, text);

test('with no network a new order and a switch go back at once, with the message, and are not saved by a later change', async () => {
  // The store's own page, and head office's editor at the same location.
  for (const hq of [false, true]) {
    await promos(['A', true], ['B', true], ['C', true]);
    const { page, offline, close } = await open(hq ? { token: 'dev-admin', path: '/admin/?store=VIC-MP-004' } : {});
    if (hq) {
      await page.goto(`${dev.base}/admin/`); // still signed in
      await page.click('#tlSet');
      await page.selectOption('#storeSel', STORE);
      await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, STORE);
      await page.click('#setBtn');
      await page.waitForSelector('#ownCard .ow-card');
    }
    const as = ['1 A Active, Plays first', '2 B Active', '3 C Active'];
    await offline(true);
    await menu(page, 'B', 'up');
    await failed(page, `The new order was not saved. ${NO_NETWORK}`);
    assert.deepEqual(await rows(page), as);
    await row(page, 'A').locator('.pr-switch').click();
    await failed(page, `A was not switched off. ${NO_NETWORK}`);
    assert.deepEqual(await rows(page), as);
    assert.equal(await row(page, 'A').locator('.pr-switch').getAttribute('aria-checked'), 'true');
    // The page is shown again, still with no network: nothing comes back.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.deepEqual(await rows(page), as);

    await offline(false);
    await menu(page, 'C', 'up');
    await said(page, 'C is now priority 2');
    assert.equal(await page.isHidden('#owErr'), true);
    const now = ['1 A Active, Plays first', '2 C Active', '3 B Active'];
    assert.deepEqual(await rows(page), now);
    assert.deepEqual((await saved()).map((t) => [t.name, t.active]), [['A', true], ['C', true], ['B', true]]);
    if (!hq) {
      await page.reload();
      await page.waitForSelector('.ow-card');
      assert.deepEqual(await rows(page), now);
    }
    await close();
  }
});

test('several changes in a row: only the one that could not be saved goes back, whichever it was', async () => {
  const run = async (lost, act, want, error) => {
    await promos(['A', true], ['B', true], ['C', true]);
    const { page, close } = await open();
    let n = 0, go;
    const all = new Promise((r) => { go = r; }); // nothing is answered until every change is made
    // Reads fail as well, so what the cards go back to is the page's own.
    await page.route(/\/(templates|template-order|state)$/, async (r) => { const lose = r.request().method() === 'GET' || ++n === lost; await all; return lose ? r.abort() : r.fallback(); });
    await act(page);
    go();
    await failed(page, `${error} ${NO_NETWORK}`);
    for (let i = 0; i < 100 && n < 3; i++) await page.waitForTimeout(20);
    await page.waitForTimeout(LATE * 2);
    assert.equal(n, 3, 'each was sent');
    assert.deepEqual(await rows(page), want);
    assert.deepEqual((await saved()).map((t, i) => `${i + 1} ${t.name} ${t.active ? 'Active' : 'Inactive'}`), want.map((w) => w.replace(', Plays first', '')));
    assert.equal(await page.textContent('#owErr'), `${error} ${NO_NETWORK}`, 'the message stays when the ones after it are saved');
    await close();
  };
  const act = async (page) => {
    await menu(page, 'C', 'up'); // A C B
    await row(page, 'A').locator('.pr-switch').click();
    await menu(page, 'B', 'up'); // to priority 2: A B C again
  };
  await run(1, act, ['1 A Inactive', '2 B Active, Plays first', '3 C Active'], 'The new order was not saved.');
  await run(2, act, ['1 A Active, Plays first', '2 B Active', '3 C Active'], 'A was not switched off.');
  await run(3, act, ['1 A Inactive', '2 C Active, Plays first', '3 B Active'], 'The new order was not saved.');
});

test('saved, but the answer was lost with the network: the cards show it once the network is back', async () => {
  await promos(['A', true], ['B', true]);
  const { page, offline, close } = await open();
  await page.route('**/state', async (r) => { await r.fetch(); await offline(true); await r.abort(); });
  await row(page, 'A').locator('.pr-switch').click();
  await failed(page, `A was not switched off. ${NO_NETWORK}`);
  assert.deepEqual(await rows(page), ['1 A Active, Plays first', '2 B Active']);
  assert.deepEqual((await saved()).map((t) => t.active), [false, true]);
  await offline(false);
  await page.waitForFunction(() => document.querySelector('.ow-card .pr-switch').getAttribute('aria-checked') === 'false');
  assert.deepEqual(await rows(page), ['1 A Inactive', '2 B Active, Plays first']);
  await close();
});

test('on a phone: Move up by touch, and dragging by the handle', async () => {
  await promos(['A', true], ['B', true], ['C', true]);
  const { page, close } = await open({ viewport: { width: 390, height: 844 }, touch: true });
  await row(page, 'C').locator('.pf-dots').tap();
  await row(page, 'C').locator('[data-act=up]').tap();
  assert.deepEqual((await rows(page)).map((r) => r.split(' ')[1]), ['A', 'C', 'B']);
  await said(page, 'C is now priority 2');
  const cdp = await page.context().newCDPSession(page);
  // B is in the second row, a screen's height down: held near the top edge, the page scrolls to where A is.
  await row(page, 'B').locator('.ow-drag').scrollIntoViewIfNeeded();
  const a = await row(page, 'B').locator('.ow-drag').boundingBox(), from = await page.evaluate(() => scrollY);
  assert.ok(from > 0, 'the page is scrolled');
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', a.x + a.width / 2, a.y + a.height / 2);
  for (const y of [a.y * 0.6, a.y * 0.3, 30]) await touch('touchMove', 40, y);
  await page.waitForFunction(() => scrollY === 0);
  await touch('touchMove', 40, 200);
  await page.waitForFunction(() => !document.querySelector('.ow-card').classList.contains('dragging') && document.querySelector('.ow-card').classList.contains('before'));
  await touch('touchEnd');
  await said(page, 'B is now priority 1');
  assert.deepEqual((await saved()).map((t) => t.name), ['B', 'A', 'C']);
  await close();
});

test('duplicate, rename and delete; at 20 it says so; another person\'s promo shows when the page comes back', async () => {
  await promos(['A', true]);
  const { page, close } = await open();
  await menu(page, 'A', 'duplicate');
  await row(page, 'A (copy)').waitFor();
  assert.deepEqual(await rows(page), ['1 A Active, Plays first', '2 A (copy) Inactive']);
  await menu(page, 'A (copy)', 'rename');
  await page.fill('#owNameIn', 'B');
  await page.click('#owNameOk');
  await row(page, 'B').waitFor();
  await menu(page, 'A', 'delete');
  await page.click('#owDelOk');
  await row(page, 'A').waitFor({ state: 'detached' });
  assert.deepEqual(await rows(page), ['1 B Inactive']);
  const { id } = (await saved())[0];
  for (let i = 0; i < 19; i++) assert.equal((await api('POST', `${at}/templates/${id}/duplicate`)).status, 201);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.querySelectorAll('.ow-card').length === 20);
  assert.equal(await page.isDisabled('#owNew'), true);
  assert.equal(await page.textContent('#owCount'), '20 of 20 local promos. Delete one to make room for another.');
  await close();
});

test('a picture that cannot be loaded leaves its icon on the preview, never a blank', async () => {
  await promos(['A']);
  const { ctx, page, close } = await open();
  await ctx.route('**/media/**/own/**', (r) => r.abort());
  await page.reload();
  await page.waitForFunction(() => { const t = document.querySelector('.ow-card .tl-stage'); return t && t.querySelector('.tl-none') && !t.querySelector('.screen'); });
  assert.equal(await page.textContent('.ow-card .tl-stage .ms'), 'image');
  assert.match(await page.textContent('.ow-card .tl-none'), /A$/);
  await close();
});

test('Morning: a service from the catalogue reaches that location\'s screen only; what it leaves alone follows HQ; it can go back', async () => {
  const slots = async (code, promo = 'morning') => (await onScreen(code)).promotions[promo].content.slots.map((x) => x.label);
  const hq = await slots('VIC-MP-001'), was = (await api('GET', `/api/admin/promotions/${MORNING}`)).body;
  // Head office set something up for this location on another template: it is never touched from here.
  assert.equal((await api('PATCH', at, { body: { detached: { 'seed-promotion-closed': ['headlines'] } } })).status, 200);
  const { page, close } = await open();
  await editCard(page, 'Morning');
  assert.equal(await page.textContent('#pageTitle'), 'Morning and Afternoon');
  assert.equal(await page.isVisible('#stView'), false);
  assert.deepEqual(await page.$$eval('#dpTabs button', (b) => b.map((x) => x.lastChild.textContent)), ['Morning', 'Afternoon']);
  assert.doesNotMatch(await page.innerText('#contentView'), /Schedules|Annual|Activate on display/);
  await page.click('.inh[data-sec=slots] .inh-act');
  await flush(page);
  assert.match(await page.textContent('#contentView .inh-alert'), /your version.*Use HQ default/);
  await page.click('#slotList .slot[data-i="2"] .del');
  await page.click('#slotList .slot[data-i="2"] .del');
  await page.click('#addSlot');
  const type = await page.$$eval('#svcList .svc', (l) => l.map((x) => x.dataset.id));
  const library = (await api('GET', '/api/admin/services')).body, pharmacy = library.filter((s) => s.businessType === 'pharmacy');
  assert.deepEqual([...type].sort(), pharmacy.map((s) => s.id).sort(), 'its own business type\'s services only');
  const pick = pharmacy.find((s) => !hq.includes(s.label));
  await page.click(`#svcList .svc[data-id="${pick.id}"]`);
  assert.equal(await page.isHidden('#addSlot'), true, 'at most 3');
  await flush(page);
  assert.deepEqual(await slots('VIC-MP-004'), [hq[0], hq[1], pick.label]);
  assert.deepEqual(await slots('VIC-MP-001'), hq);
  await page.click('#ovBack');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'store');
  assert.deepEqual(await page.$$eval('.st-card .pill', (p) => p.map((x) => x.textContent)), ['Your version', 'HQ default']);
  await page.waitForFunction((t) => document.querySelector('.st-card .tl-stage').textContent.includes(t), pick.label);

  // Head office changes Morning: the location keeps its services and takes the rest; so does its page when it comes back.
  const master = { ...was.master, introTitle: 'From head office', slots: [was.master.slots[2]] };
  assert.equal((await api('PATCH', `/api/admin/promotions/${MORNING}`, { body: { master } })).status, 200);
  assert.deepEqual([await slots('VIC-MP-004'), await slots('VIC-MP-001')], [[hq[0], hq[1], pick.label], [hq[2]]]);
  assert.equal((await onScreen()).promotions.morning.content.introTitle, 'From head office');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => /From head office/.test(document.querySelector('.st-card .tl-stage').textContent));

  await editCard(page, 'Morning');
  await page.click('.inh[data-sec=slots] .inh-act');
  await flush(page);
  assert.deepEqual(await slots('VIC-MP-004'), [hq[2]]);
  // Restore to default, for the lot.
  await page.click('.inh[data-sec=greeting] .inh-act');
  await page.fill('#dit', 'Ours');
  await flush(page);
  await page.click('#restoreBtn');
  await page.click('#restoreBtn');
  await flush(page);
  assert.equal((await onScreen()).promotions.morning.content.introTitle, 'From head office');
  assert.deepEqual((await api('GET', at)).body.detached['seed-promotion-closed'], ['headlines']);
  assert.equal((await api('PATCH', `/api/admin/promotions/${MORNING}`, { body: { master: was.master } })).status, 200);
  await close();
});

test('a dentist is offered dental services only', async () => {
  assert.equal((await api('PATCH', `/api/admin/pharmacies/${OTHER}`, { body: { businessType: 'dentist', confirmServices: true } })).status, 200);
  const { page, close } = await open({ token: 'dev-admin', path: '/admin/?store=VIC-MP-001' });
  await editCard(page, 'Afternoon');
  await page.click('.inh[data-sec=slots] .inh-act');
  await flush(page);
  await page.click('#slotList .slot[data-i="2"] .del');
  await page.click('#slotList .slot[data-i="2"] .del');
  await page.click('#addSlot');
  const dental = (await api('GET', '/api/admin/services')).body.filter((s) => s.businessType === 'dentist').map((s) => s.id);
  assert.deepEqual((await page.$$eval('#svcList .svc', (l) => l.map((x) => x.dataset.id))).sort(), dental.sort());
  await close();
  assert.equal((await api('PATCH', `/api/admin/pharmacies/${OTHER}`, { body: { businessType: 'pharmacy', confirmServices: true, detached: {} } })).status, 200);
});

// ── Business type (REQUIREMENTS.md item 45): the location sets its own ──
const typeOf = async (id = STORE) => (await api('GET', `/api/admin/pharmacies/${id}`)).body.businessType || 'pharmacy';
/** The location as it was seeded: a pharmacy with nothing of its own. */
const asSeeded = async () => assert.equal((await api('PATCH', at, { body: { businessType: 'pharmacy', confirmServices: true, detached: {} } })).status, 200);
const settled = (page, type) => page.waitForFunction((t) => { const s = document.getElementById('stType'); return !s.disabled && s.value === t && !document.getElementById('typeDlg').open; }, type);
const pick = async (page, type) => { await page.focus('#stType'); await page.selectOption('#stType', type); await page.waitForSelector('#typeDlg[open]'); };
const pills = (page) => page.$$eval('.st-card .pill', (p) => p.map((x) => x.textContent));
const cardShows = (page, n, text) => page.waitForFunction(([i, t]) => document.querySelectorAll('.st-card .tl-stage')[i].textContent.includes(t), [n, text]);

test('a store user changes its business type: the HQ default, the services, the wording and HQ Admin follow; no other location does', async () => {
  await promos(); await asSeeded();
  const other = await onScreen('VIC-MP-001'), library = (await api('GET', '/api/admin/services')).body;
  const { page, close } = await open();
  assert.match(await page.textContent('.st-card .infotip'), /only this pharmacy's screens/);
  await settings(page);
  assert.equal(await page.$eval('#stSettings', (s) => s.querySelector('select, input').id), 'stType', 'Business type is first');
  assert.deepEqual(await page.$$eval('#stType option', (o) => o.map((x) => x.textContent)), ['Pharmacy', 'Dentist', 'Medical centre']);
  assert.equal(await page.inputValue('#stType'), 'pharmacy');

  for (const [type, name, noun, first] of [['dentist', 'Dentist', 'practice', 'Check-up and clean'], ['medical-centre', 'Medical centre', 'medical centre', 'GP appointments']]) {
    const was = await typeOf();
    await pick(page, type);
    assert.match(await page.textContent('#typeDlg'), new RegExp(`Change .* to ${name}\\?.* services are in use in Morning, Afternoon: .*The rest switches to the ${name} HQ default`, 's'));
    await page.click('#typeCancel');
    await settled(page, was);
    assert.equal(await typeOf(), was, 'Cancel changes nothing');
    await pick(page, type);
    await page.click('#typeOk');
    await settled(page, type);
    assert.equal(await typeOf(), type);
    assert.equal(await page.evaluate(() => document.activeElement.id || document.activeElement.outerHTML.slice(0, 200)), 'stType', 'the focus stays');
    await toCards(page);
    await cardShows(page, 0, first);
    assert.deepEqual(await pills(page), ['HQ default', 'HQ default']);
    assert.equal(await page.locator('.st-card .inh-alert').count(), 0);
    assert.match(await page.textContent('.st-card .infotip'), new RegExp(`only this ${noun}'s screens`));

    // Only its services: in Service spotlight, and in Morning, where two of them are saved.
    const mine = library.filter((s) => s.businessType === type).map((s) => s.id).sort();
    await page.click('#owNew');
    await page.click('[data-l=service-spotlight]');
    assert.deepEqual((await page.$$eval('#owfSvc option:not([disabled])', (o) => o.map((x) => x.value))).sort(), mine);
    await page.click('#owfBack');
    await editCard(page, 'Morning');
    assert.match(await page.getAttribute('.inh[data-sec=greeting] .help', 'title'), new RegExp(`for this ${noun}`));
    await page.click('.inh[data-sec=slots] .inh-act');
    await flush(page);
    const had = await page.$$eval('#slotList .slot', (l) => l.length);
    assert.equal(had, 3);
    for (let i = 2; i > 0; i--) { await page.click(`#slotList .slot[data-i="${i}"] .del`); await page.click(`#slotList .slot[data-i="${i}"] .del`); }
    const used = (await onScreen()).promotions.morning.content.slots.map((s) => s.svc), add = mine.filter((id) => !used.includes(id)).slice(0, 2);
    for (const id of add) {
      await page.click('#addSlot');
      assert.deepEqual((await page.$$eval('#svcList .svc', (l) => l.map((x) => x.dataset.id))).sort(), mine);
      await page.click(`#svcList .svc[data-id="${id}"]`);
    }
    await flush(page);
    assert.deepEqual((await onScreen()).promotions.morning.content.slots.map((s) => s.svc).slice(1), add);
    await page.click('#restoreBtn');
    await page.click('#restoreBtn');
    await flush(page);
    await toCards(page);
    await settings(page);
  }
  assert.deepEqual([await onScreen('VIC-MP-001'), await typeOf(OTHER)], [other, 'pharmacy']);

  // HQ Admin shows the same value; changed back there, the store's page follows.
  const hq = await page.context().newPage();
  await hq.goto(`${dev.base}/admin/`);
  await hq.fill('#gateTokenIn', 'dev-admin');
  await hq.click('#gateToken button[type=submit]');
  await hq.click('#tlSet');
  await hq.selectOption('#storeSel', STORE);
  await hq.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, STORE);
  assert.equal(await hq.inputValue('#sType'), 'medical-centre');
  await hq.selectOption('#sType', 'pharmacy');
  await hq.click('#typeOk');
  await hq.waitForFunction(() => !document.getElementById('sType').disabled && document.getElementById('sType').value === 'pharmacy');
  assert.equal(await typeOf(), 'pharmacy');
  await hq.close();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await settled(page, 'pharmacy');
  await toCards(page);
  await cardShows(page, 0, 'Blood pressure');
  await close();
});

test('its own pharmacy services: named before the change, kept after it, and easy to give back', async () => {
  await promos(); await asSeeded();
  const morning = (await onScreen()).promotions.morning.content;
  const flu = { label: 'Flu vaccine', icon: 'vaccines', title: 'Flu vaccine', sub: '', line1: '', line2: '', svc: 'seed-service-flu' };
  assert.equal((await api('PUT', `${at}/content/${MORNING}`, { body: { ...morning, slots: [flu] } })).status, 200);
  assert.equal((await api('PATCH', at, { body: { detached: { [MORNING]: ['slots'] } } })).status, 200);
  const before = await onScreen();
  const { page, close } = await open();
  assert.equal(await page.locator('.st-card .inh-alert').count(), 0, 'its own type\'s services need no word');
  await settings(page);
  await pick(page, 'dentist');
  assert.match(await page.textContent('#typeTx'), /Flu vaccine/);
  // The page comes back into view while it asks: nothing is read again under the question.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(LATE * 3);
  assert.equal(await page.inputValue('#stType'), 'dentist');
  await page.keyboard.press('Escape');
  await settled(page, 'pharmacy');
  const { publishedAt: _a, ...now } = await onScreen(), { publishedAt: _b, ...then } = before;
  assert.deepEqual(now, then, 'Cancel changes nothing');
  await pick(page, 'dentist');
  await page.click('#typeOk');
  await settled(page, 'dentist');
  assert.deepEqual((await onScreen()).promotions.morning.content.slots.map((s) => s.label), ['Flu vaccine']);
  await toCards(page);
  assert.deepEqual(await pills(page), ['Your version', 'HQ default']);
  await cardShows(page, 1, 'Emergency appointments');
  assert.deepEqual(await page.$$eval('.st-card', (c) => c.map((x) => !!x.querySelector('.inh-alert'))), [true, false]);
  assert.match(await page.textContent('.st-card .inh-alert'), /services from your old business type: Flu vaccine\./);
  for (const width of [1210, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.st-card .inh-alert, .st-card .inh-alert button')].filter((e) => { const r = e.getBoundingClientRect(), c = (e.closest('.st-card') || document.getElementById('stView')).getBoundingClientRect(); return r.left < c.left || r.right > c.right || r.bottom > c.bottom + 0.5 || (e.matches('button,select') && r.height < 43.5); }).map((e) => e.className || e.id)), [], `${width}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, `${width}`);
  }
  // Use the HQ default says what goes; Cancel keeps it.
  await page.click('.st-card .inh-alert button');
  assert.match(await page.textContent('#typeDlg'), /Use the HQ default for Morning\?.*Everything you changed in Morning is discarded/s);
  await page.click('#typeCancel');
  assert.deepEqual(await pills(page), ['Your version', 'HQ default']);
  await page.locator('.st-card').first().locator('.pf-dots').click();
  await page.click('.st-card [role=menuitem][data-act=default]');
  await page.click('#typeOk');
  await page.waitForFunction(() => ![...document.querySelectorAll('.st-card .pill')].some((p) => p.textContent === 'Your version'));
  await flush(page);
  assert.equal(await page.locator('.st-card .inh-alert').count(), 0);
  await cardShows(page, 0, 'Check-up and clean');
  assert.deepEqual((await onScreen()).promotions.morning.content.slots.map((s) => s.svc), ['seed-service-dent-checkup', 'seed-service-dent-children', 'seed-service-dent-gum']);
  await close();
  await asSeeded();
});

test('a change of business type that is refused is put back; an edit that could not be saved asks before it is lost', async () => {
  await promos(); await asSeeded();
  const { page, ctx, close } = await open();
  let down = true;
  await settings(page);
  await ctx.route('**/api/admin/pharmacies/*', (r) => (down && r.request().method() === 'PATCH' ? r.abort() : r.fallback()));
  await page.selectOption('#stType', 'dentist');
  await page.waitForFunction(() => /Not saved/.test(document.getElementById('saveState').textContent));
  await settled(page, 'pharmacy');
  down = false;
  await toCards(page);
  // An edit to Morning is refused, and so is reading the location again: it is on this page only.
  await editCard(page, 'Morning');
  await page.click('.inh[data-sec=greeting] .inh-act');
  await flush(page);
  down = true;
  await ctx.route('**/api/admin/pharmacies/**', (r) => (down ? r.abort() : r.fallback()));
  await page.fill('#dit', 'Only here');
  await flush(page);
  await page.click('#ovBack');
  await page.waitForSelector('#stErr:not([hidden])');
  down = false;
  await page.click('#stSet');
  await pick(page, 'dentist');
  assert.match(await page.textContent('#typeDlg'), /Discard your changes\?.*Your last changes to Morning could not be saved/s);
  await page.click('#typeCancel');
  await settled(page, 'pharmacy');
  assert.equal(await page.evaluate((id) => window.pharmacyAdmin.state.cur.content[id].introTitle, MORNING), 'Only here');
  await pick(page, 'dentist');
  await page.click('#typeOk');
  await page.waitForFunction(() => document.getElementById('typeDlg').open && /to Dentist/.test(document.getElementById('typeTitle').textContent));
  await page.click('#typeOk');
  await settled(page, 'dentist');
  assert.equal(await typeOf(), 'dentist');
  assert.doesNotMatch(await page.textContent('#saveState'), /Not saved/);
  await close();
  await asSeeded();
});

test('a half-finished promo asks before it is left', async () => {
  await promos(['A']);
  const { page, close } = await open();
  await page.click('#owNew');
  await page.click('[data-l=sales-promo]');
  assert.equal(await page.isHidden('#ovBack'), true, 'one way back');
  await page.click('#owsAdd');
  await page.click('#owfBack');
  await page.click('#owLeave [data-close]');
  assert.equal(await page.locator('.slbrand').count(), 2);
  await page.click('#owfBack');
  await page.click('#owLeaveOk');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'store');
  assert.deepEqual(await rows(page), ['1 A Inactive']);
  await close();
});

test('the server: another location is refused, and so is any head office template but Morning and Afternoon', async () => {
  const as = (method, path, body) => api(method, path, { token: 'dev-store', body });
  const other = `/api/admin/pharmacies/${OTHER}`;
  for (const [method, path, body] of [['GET', `${other}/templates`], ['PUT', `${other}/template-order`, { order: [] }], ['PUT', `${other}/content/${MORNING}`, {}], ['PATCH', other, { detached: {} }], ['PATCH', other, { businessType: 'dentist', confirmServices: true }],
    ['PUT', `${at}/content/seed-promotion-christmas`, {}], ['PUT', `${at}/content/seed-promotion-sale`, {}], ['PATCH', at, { detached: { 'seed-promotion-closed': [] } }], ['PUT', `${at}/promotions/${AFTERNOON}/state`, { active: false }]]) {
    assert.equal((await as(method, path, body)).status, 403, `${method} ${path}`);
  }
});

// The Retail Admin content frame: a laptop with its menu open, a tablet both ways up, and phones.
for (const width of [1210, 954, 768, 512, 390, 320]) test(`layout at ${width}px: nothing runs past the frame or overlaps; everything pressed is at least 44 px`, async () => {
  await promos(['A name long enough to run past the end of its row on every screen there is', true], ['B']);
  const { page, close } = await open({ viewport: { width, height: 900 } });
  await drawn(page);
  const check = (what) => page.evaluate((what_) => {
    const seen = (e) => e.offsetParent && !e.closest('[inert]') && e.getBoundingClientRect().width > 0, problems = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) problems.push(`${what_}: scrolls sideways`);
    for (const b of document.querySelectorAll('button,select,input:not([type=checkbox]):not([type=file]),[role=menuitem],.infowrap .ms')) {
      if (!seen(b) || b.closest('.tl')) continue;
      const r = b.getBoundingClientRect();
      if (r.height < 43.5 || r.width < 43.5) problems.push(`${what_}: ${b.id || b.className || b.textContent} is ${Math.round(r.width)}x${Math.round(r.height)}`);
      if (!b.closest('.tabs') && (r.left < -0.5 || r.right > innerWidth + 0.5)) problems.push(`${what_}: ${b.id || b.className} runs past the frame`);
    }
    for (const c of document.querySelectorAll('.ow-card .ow-foot,.tl-card .tl-top')) {
      const parts = [...c.children].filter(seen).map((p) => [p, p.getBoundingClientRect()]);
      const own = c.getBoundingClientRect();
      parts.forEach(([a, x]) => { if (x.right > own.right + 0.5 || a.scrollWidth > a.clientWidth + 1) problems.push(`${what_}: ${a.className} runs past its row`); });
      parts.forEach(([a, x], i) => parts.slice(i + 1).forEach(([b, y]) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) problems.push(`${what_}: ${a.className} overlaps ${b.className}`); }));
    }
    return problems;
  }, what);
  assert.deepEqual(await check('page'), []);
  await row(page, 'B').locator('.pf-dots').click();
  assert.deepEqual(await check('menu'), []);
  await page.keyboard.press('Escape');
  await editCard(page, 'Morning');
  for (const sec of ['greeting', 'slots']) { await page.click(`.inh[data-sec=${sec}] .inh-act`); await flush(page); }
  assert.deepEqual(await check('Morning'), []);
  for (const sec of ['greeting', 'slots']) { await page.click(`.inh[data-sec=${sec}] .inh-act`); await flush(page); }
  await page.click('#ovBack');
  await page.click('#owNew');
  assert.deepEqual(await check('layouts'), []);
  await page.click('[data-l=sales-promo]');
  assert.deepEqual(await check('Sales promo'), []);
  await close();
});

// ── Settings and the previews (REQUIREMENTS.md item 54) ─────────────────

const NOTHING = { name: '', address: '', suburb: '', state: '', phone: '', hours: {} };
/** The location with none of its details; `back()` puts them all back. */
async function emptied() {
  const was = (await api('GET', at)).body;
  const put = async (body) => assert.equal((await api('PUT', `${at}/details`, { body })).status, 200);
  await put(NOTHING);
  assert.equal((await api('DELETE', `${at}/logo`)).status, 200);
  return async () => put({ ...NOTHING, name: was.name, ...was.details, primary: was.colours.primary, accent: was.colours.accent });
}
const stage = (page, n = 0) => page.locator('.st-card .tl-stage').nth(n);

test('nothing filled in: every preview shows, with the tokens as written, the logo placeholder and the sample hours; never on a screen', async () => {
  const back = await emptied();
  await promos();
  const image = (await api('POST', `${at}/template-images`, { body: png(90, 160) })).body.imageId;
  const words = '${StoreName} ${Suburb} ${State} ${Phone} ${CloseTime} ${NoSuchToken}';
  for (const [name, design] of [['Sale', { layout: 'sales-promo', sale: { headline1: 'BIG', headline2: 'SALE', brands: ['ORAL-B'], lead: 'UP TO', value: 25, suffix: 'OFF', caption: 'Only at ${StoreName}, ${Suburb}', endDate: '2037-01-31', panelLabel: 'ENDS' } }],
    ['Picture', { layout: 'image-headline', showLogo: true, images: { portrait: { imageId: image } }, text: { headline: { text: 'Hello ${Suburb}' }, offer: { text: 'Call ${Phone}' }, smallPrint: { text: words } } }]]) {
    const t = await api('POST', `${at}/templates`, { body: { name, design } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    if (name === 'Picture') assert.equal((await api('PUT', `${at}/templates/${t.body.id}/state`, { body: { active: true } })).status, 200);
  }
  const { page, close } = await open();
  await drawn(page);
  assert.equal(await page.locator('#stView :is(input,select,.warn,[role=alert]):visible').count(), 0);
  assert.match(await stage(page).textContent(), /Pharmacy logo.*Good morning,\$\{Suburb\}/s);
  assert.match(await stage(page, 1).textContent(), /Pharmacy logo.*Good afternoon,\$\{Suburb\}/s);
  assert.match(await row(page, 'Sale').locator('.tl-stage').textContent(), /Pharmacy logo.*Only at \$\{StoreName\}, \$\{Suburb\}/s);
  const own = await row(page, 'Picture').locator('.tl-stage').textContent();
  assert.match(own, /Pharmacy logo.*Hello \$\{Suburb\}/s);
  assert.match(own, /\$\{StoreName\} \$\{Suburb\} \$\{State\} \$\{Phone\}/);
  assert.doesNotMatch(own, /NoSuchToken|CloseTime/, 'today\'s hours are the sample week\'s; a token nothing fills shows as nothing');

  // In the editor: Morning and the local promo, every scene both ways up, with no copy cut off.
  for (const open_ of [() => page.locator('.st-card .tl-name').first().click(), () => row(page, 'Picture').locator('.tl-name').click(), () => row(page, 'Sale').locator('.tl-name').click()]) {
    await open_();
    await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor');
    assert.equal(await page.isVisible('#stage'), true);
    assert.equal(await page.textContent('#pvData'), 'Sample opening hours');
    assert.match(await page.textContent('#pvTip'), /\$\{Suburb\} are filled in automatically/);
    for (const o of ['portrait', 'landscape']) {
      await page.click(`#orTabs [data-or=${o}]`);
      for (let i = 0; i < await page.locator('#tl button').count(); i++) {
        await page.evaluate((k) => document.querySelectorAll('#tl button')[k].click(), i);
        await page.waitForFunction(([k, l]) => document.querySelector('#tl [aria-current=true]').dataset.i === String(k) && document.getElementById('screen').classList.contains('land') === l, [i, o === 'landscape']);
        const out = await page.evaluate(() => { const b = document.getElementById('stage').getBoundingClientRect(); return [...document.querySelectorAll('#screen :is(h1,h2,h3,p,.s-title,.s-sub,.s-mark,[data-block],.sl-cap)')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1 || e.scrollWidth > e.clientWidth + 2); }).map((e) => e.className || e.tagName); });
        assert.deepEqual(out, [], `${o}, scene ${i + 1}`);
      }
    }
    await page.click('#orTabs [data-or=portrait]');
    await page.click(await page.isVisible('#owfBack') ? '#owfBack' : '#ovBack');
    await page.waitForFunction(() => window.pharmacyAdmin.view === 'store');
  }

  // The screen has the store's own data, and none of this.
  for (const promo of ['morning', 'local-promo']) {
    const screen = await page.context().newPage();
    await screen.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-004&promo=${promo}`);
    await screen.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
    const text = await screen.textContent('#screen');
    assert.match(text, /Ocean Grove/, promo);
    assert.doesNotMatch(text, promo === 'morning' ? /\$\{/ : /\$\{|Pharmacy logo/, promo); // Morning has always said where the logo goes
    await screen.close();
  }
  await close();
  await back();
});

test('Settings: any part of it can be saved; what is filled in shows in the previews, and what is cleared is a token again', async () => {
  const back = await emptied();
  await promos();
  // Noon in Melbourne: the card names the closing time only while the store is open, and it closes at 11.45 pm below.
  const { page, close } = await open({ date: '2027-01-09T01:00:00Z' });
  await settings(page);
  assert.equal(await page.textContent('#pageTitle'), 'Settings');
  assert.match(await page.textContent('#ovTip'), /^On your screens these details come from Personalisation Hub automatically\. Fill them in only to see them in the previews here\./);
  assert.deepEqual(await page.$$eval('#stSettings :is(input,select)', (l) => l.filter((e) => e.required || e.ariaRequired).map((e) => e.id)), []);
  assert.doesNotMatch(await page.textContent('#stSettings'), /\*|not filled in|missing|required/i);
  assert.equal(await page.isEnabled('#dfSave'), false, 'nothing to save yet');

  // Cancel puts it back; leaving asks first.
  await page.fill('#sSuburb', 'Nowhere');
  await page.click('#dfCancel');
  assert.equal(await page.inputValue('#sSuburb'), '');
  await page.fill('#sSuburb', 'Nowhere');
  await page.click('#ovBack');
  assert.match(await page.textContent('#typeDlg'), /Discard your changes\?/);
  await page.click('#typeCancel');
  assert.deepEqual([await page.evaluate(() => window.pharmacyAdmin.view), await page.inputValue('#sSuburb')], ['settings', 'Nowhere']);
  await page.click('#ovBack');
  await page.click('#typeOk');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'store');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'stSet');
  await settings(page);
  assert.equal(await page.inputValue('#sSuburb'), '');

  // Only the suburb, and a day with one time: the suburb is saved, and the hours say what they wait for.
  const isSaved = (id) => page.waitForFunction((x) => /^This pharmacy · /.test(document.querySelector(`[data-saved=${x}]`).textContent) && !/Saving/.test(document.getElementById('dfState').textContent), id);
  await page.fill('#sSuburb', 'Barwon Heads');
  await page.locator('[data-day=mon] [type=checkbox]').check();
  await page.fill('[data-day=mon] [data-t=open]', '08:30');
  await page.click('#dfSave');
  await isSaved('suburb');
  assert.equal(await page.textContent('#dfHoursErr'), 'Add both times for Monday.');
  assert.equal(await page.isHidden('#dfErr'), true);
  let rec = (await api('GET', at)).body;
  assert.deepEqual([rec.details, rec.name, rec.saved.suburb.by], [{ suburb: 'Barwon Heads' }, '', 'store']);
  assert.equal(await page.textContent('#dfState'), 'You have unsaved changes.', 'the hours are kept in the form');
  await page.click('#dfCancel');
  await toCards(page);
  await page.waitForFunction(() => document.querySelector('.st-card .tl-stage').textContent.includes('Good morning,Barwon Heads'));
  assert.match(await stage(page).textContent(), /Pharmacy logo/);

  // Everything else.
  await settings(page);
  await page.fill('#sName', 'Bluff Pharmacy');
  await page.fill('#sAddress', '1 Hitchcock Avenue');
  await page.selectOption('#sState', 'Victoria');
  await page.fill('#sPhone', '03 5254 0000');
  await page.fill('#cP', '#123456');
  for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) await page.locator(`[data-day=${d}] [type=checkbox]`).check();
  for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) { await page.fill(`[data-day=${d}] [data-t=open]`, '00:00'); await page.fill(`[data-day=${d}] [data-t=close]`, '23:45'); }
  await page.click('#dfSave');
  await isSaved('phone');
  assert.equal(await page.textContent('#dfState'), 'No changes to save.');
  await page.setInputFiles('#logoIn', { name: 'logo.png', mimeType: 'image/png', buffer: png(40, 20) });
  await isSaved('logo');
  await toCards(page);
  await page.waitForFunction(() => { const s = document.querySelector('.st-card .tl-stage'); return s.querySelector('.s-logo img') && /11.45PM/i.test(s.textContent); });
  assert.equal(await stage(page).locator('.screen').evaluate((e) => e.style.getPropertyValue('--s-p')), '#123456');
  assert.doesNotMatch(await page.$eval('#owGrid', (g) => g.textContent), /\$\{|Pharmacy logo/);

  // Head office changes one while Settings is open: it shows when the page is looked at again, and what is typed stays.
  await settings(page);
  await page.fill('#sPhone', '03 5254 9999');
  assert.equal((await api('PUT', `${at}/details`, { body: { address: '2 Hitchcock Avenue' } })).status, 200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.getElementById('sAddress').value === '2 Hitchcock Avenue');
  assert.match(await page.textContent('[data-saved=address]'), /^Head office · /);
  assert.equal(await page.inputValue('#sPhone'), '03 5254 9999');

  // Cleared: tokens again.
  for (const id of ['#sName', '#sAddress', '#sSuburb', '#sPhone']) await page.fill(id, '');
  await page.selectOption('#sState', '');
  for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) await page.locator(`[data-day=${d}] [type=checkbox]`).uncheck();
  await page.click('#dfSave');
  await page.waitForFunction(() => document.getElementById('dfState').textContent === 'No changes to save.');
  await page.click('#logoRm');
  await page.waitForFunction(() => !document.querySelector('#logoPrev img'));
  rec = (await api('GET', at)).body;
  assert.deepEqual([rec.name, rec.details, rec.logo], ['', undefined, null]);
  await toCards(page);
  await page.waitForFunction(() => /Pharmacy logo.*Good morning,\$\{Suburb\}/s.test(document.querySelector('.st-card .tl-stage').textContent));

  // Another store's details are refused by the server.
  assert.equal((await api('PUT', `/api/admin/pharmacies/${OTHER}/details`, { token: 'dev-store', body: { suburb: 'Mine' } })).status, 403);
  await close();
  await back();
});

test('Settings fit a tablet, a phone and a narrow frame, with 44px targets', async () => {
  for (const width of [1024, 768, 390, 320]) {
    const { page, close } = await open({ viewport: { width, height: 900 } });
    await settings(page);
    const m = await page.evaluate(() => {
      const card = document.getElementById('stSettings').getBoundingClientRect();
      const all = [...document.querySelectorAll('#stSettings :is(input:not([type=file]),select,button,.infowrap .ms), #ovBack, #ovInfo .ms')].filter((e) => e.offsetParent);
      return { out: all.filter((e) => { const r = e.getBoundingClientRect(); return !e.closest('.titlebar') && (r.left < card.left || r.right > card.right); }).map((e) => e.id),
        small: all.filter((e) => { const r = (e.type === 'checkbox' ? e.closest('label') : e).getBoundingClientRect(); return r.height < 44 || r.width < 44; }).map((e) => e.id || e.getAttribute('aria-label')), overflow: document.documentElement.scrollWidth - innerWidth };
    });
    assert.deepEqual(m, { out: [], small: [], overflow: 0 }, `${width}px`);
    await close();
  }
});

test('the info icons beside the title, Business type and Logo open on a tap and close on a tap elsewhere; nothing moves', async () => {
  for (const width of [768, 390, 320]) {
    const { page, close } = await open({ viewport: { width, height: 900 }, touch: true });
    const tips = () => page.$$eval('.infotip', (l) => l.filter((t) => t.offsetParent && t.matches('.infowrap:hover *, :focus + *')).map((t) => t.id));
    const places = () => page.$$eval('#titlebar, #titlebar *, #stView :is(button, select, input)', (l) => l.filter((e) => !e.matches('.infotip')).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width, r.height].map(Math.round).join(); }));
    const opens = async (icon, tip, words) => {
      await page.locator(icon).scrollIntoViewIfNeeded();
      const was = await places();
      // The edge of the target, not the drawing in the middle of it.
      const box = await page.locator(icon).boundingBox();
      await page.locator(icon).tap({ position: { x: box.width / 2, y: box.height - 3 } });
      assert.deepEqual(await tips(), [tip], `${width}px`);
      assert.match(await page.textContent(`#${tip}`), words);
      assert.equal(await page.evaluate(() => document.activeElement.matches('.infowrap .ms')), true, 'the field beside it is not pressed');
      const m = await page.$eval(`#${tip}`, (t) => { const r = t.getBoundingClientRect(); return { inside: r.left >= 0 && r.right <= innerWidth, overflow: document.documentElement.scrollWidth - innerWidth }; });
      assert.deepEqual(m, { inside: true, overflow: 0 }, `${tip} at ${width}px`);
      assert.deepEqual(await places(), was, 'nothing moves');
      await page.locator('#pageTitle').tap();
      assert.deepEqual(await tips(), [], 'closed');
    };
    assert.equal(await page.$eval('#titlebar', (t) => t.offsetHeight), await page.$eval('#pageTitle', (t) => t.offsetHeight), 'the title bar is no taller for the icon');
    await opens('#ovInfo .ms', 'ovTip', /filled in automatically/);
    await settings(page);
    await opens('#ovInfo .ms', 'ovTip', /come from Personalisation Hub automatically/);
    await opens('.st-type .infowrap .ms', 'stTypeTip', /which services this pharmacy can add/);
    await opens('#stDetailsForm .f-h .ms', 'logoTip', /Transparent PNG/);
    assert.equal(await page.locator('#stSettings .ms[title]').count(), 0, 'no help that only a mouse can read');
    await close();
  }
});
