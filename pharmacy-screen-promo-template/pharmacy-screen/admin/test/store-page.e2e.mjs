// A location's own page (REQUIREMENTS.md items 52, 54 and 55), where a store user and an administrator's ?store= link land:
// New local promo and a card for each local promo, one active at a time, then the default promos and the seasonal ones;
// and Settings. The real editor in Chromium against the real config API, in memory, with every answer 150 ms late, so nothing here depends on timing.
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
const MORNING = 'seed-promotion-morning', CLOSED = 'seed-promotion-closed', SALE = 'seed-promotion-sale', CHRISTMAS = 'seed-promotion-christmas';
const DEFAULTS = ['Good morning', 'Good afternoon', "Sorry, we're closed", 'Big Brand Sale'], SEASONAL = ['Christmas', "New Year's", 'Australia Day', "Valentine's Day", 'Easter', 'Anzac Day'];
/** The info tooltips beside the three headings, word for word, and where the link of the first two goes. */
const LOCAL_TIP = 'Create your own local promos. Activate or deactivate them by adding or removing the Show Local Promo store segment.',
  SEASONAL_TIP = 'Master templates managed by headquarters. Each local store can update them, and activates or deactivates them by adding or removing the Show Seasonal Campaign store segment.',
  DEFAULT_TIP = 'Master templates managed by headquarters. Each local store can update them.', TO_SEGMENTS = 'Go to Store Segments',
  SEGMENTS = 'https://ph.mipharmacy.net/retail-admin-web/store-info/segments';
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

/** The location with just these promos, [name, active], as the page lists them: the last one made first. */
async function promos(...list) {
  for (const t of await saved()) assert.equal((await api('DELETE', `${at}/templates/${t.id}`)).status, 200);
  const image = async () => (await api('POST', `${at}/template-images`, { body: png(90, 160) })).body.imageId;
  for (const [name, active] of list.reverse()) {
    const t = await api('POST', `${at}/templates`, { body: { name, design: { layout: 'full-image', images: { portrait: { imageId: await image() } } } } });
    assert.equal(t.status, 201);
    if (active) assert.equal((await api('PUT', `${at}/templates/${t.body.id}/state`, { body: { active } })).status, 200);
  }
}
/** One made before the promo editor, in one of the four older layouts: only the API makes them now. */
async function older(layout, name, design = {}) {
  const imageId = (await api('POST', `${at}/template-images`, { body: png(90, 160) })).body.imageId;
  const t = await api('POST', `${at}/templates`, { body: { name, design: { layout, images: { portrait: { imageId } }, ...design } } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
}
const SALE_DESIGN = { sale: { headline1: 'BIG BRAND', headline2: 'SALE', brands: ['ORAL-B'], lead: 'UP TO', value: 30, suffix: 'OFF', caption: '', endDate: '2037-01-31', panelLabel: 'SALE FINISHES' } };
// date: pin the browser's date.
async function open({ token = 'dev-store', viewport = { width: 1024, height: 1000 }, path = '/admin/', touch = false, date, anyView = false } = {}) {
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
  if (!anyView) {
    await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.view === 'store');
    await page.waitForSelector('#owNew:not([disabled])');
  } else await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready && document.getElementById('gate').hidden && (window.pharmacyAdmin.view === 'editor' || !document.getElementById('stErr').hidden));
  /** The network goes, as far as the browser can tell, or is back. */
  const offline = async (v) => { down = v; await ctx.setOffline(v); };
  return { ctx, page, errors, offline, close: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
/** A link that names a template: it opens the editor, or the page with a message. */
const openAt = (path, o) => open({ path, anyView: true, ...o });
const row = (page, name) => page.locator('.ow-card', { has: page.locator(`.tl-name span:text-is("${name}")`) });
const menu = async (page, name, act) => { await row(page, name).locator('.pf-dots').click(); await row(page, name).locator(`[role=menuitem][data-act=${act}]`).click(); };
/** The local promos as they read: ["Name Active", …]. */
const rows = (page) => page.$$eval('.ow-card', (l) => l.map((r) => `${r.querySelector('.tl-name').textContent} ${r.querySelector('.pr-stl').textContent}`));
const said = (page, text) => page.waitForFunction((t) => document.getElementById('owLive').textContent.includes(t), text);
/** Every preview on the page is drawn as its card comes near the view: something is on it, whole, and it is the size of its box. */
const drawn = async (page) => {
  const stages = page.locator('#stView .tl-card:not(.ow-none) .tl-stage'), n = await stages.count();
  assert.ok(n);
  assert.deepEqual(await stages.evaluateAll((l) => l.filter((t) => !t.childElementCount).length), 0, 'none is blank, drawn yet or not');
  for (let i = 0; i < n; i++) {
    await stages.nth(i).evaluate((t) => t.scrollIntoView({ block: 'center' }));
    await page.waitForFunction((k) => { const t = document.querySelectorAll('#stView .tl-card:not(.ow-none) .tl-stage')[k]; return t.querySelector('.screen') && !t.querySelector('.tl-none'); }, i);
  }
  await page.evaluate(() => scrollTo(0, 0));
  assert.deepEqual(await stages.evaluateAll((l) => l.map((t) => { const s = t.querySelector('.screen').getBoundingClientRect(), b = t.getBoundingClientRect(); return Math.abs(s.width - b.width) <= 1 && Math.abs(s.height - b.height) <= 1 && Math.abs(b.height / b.width - 16 / 9) < 0.01 && t.querySelector('.screen').childElementCount > 0; }).filter((x) => !x)), []);
};
/** The page's cards and visible headings, a line for each row of the grid. */
const grid = (page) => page.evaluate(() => {
  const lines = new Map();
  for (const e of document.querySelectorAll('#owGrid :is(.pr-h,.tl-card)')) {
    if (!e.offsetParent) continue;
    const top = Math.round(e.getBoundingClientRect().top + scrollY);
    lines.set(top, [...(lines.get(top) || []), e.querySelector('.tl-name, :scope > h2, :scope > b').textContent]);
  }
  return [...lines.keys()].sort((x, y) => x - y).map((k) => lines.get(k));
});
const stCard = (page, name) => page.locator('.st-card', { has: page.locator(`.tl-name span:text-is("${name}")`) });
const settings = async (page) => { await page.click('#stSet'); await page.waitForFunction(() => window.pharmacyAdmin.view === 'settings'); };
const toCards = async (page) => { await page.click('#ovBack'); await page.waitForFunction(() => window.pharmacyAdmin.view === 'store'); };
const editCard = async (page, name) => { const c = stCard(page, name); await c.locator('.pf-dots').click(); await c.locator('[role=menuitem][data-act=edit]').click(); };
const flush = async (page) => { await page.evaluate(() => window.pharmacyAdmin.flush()); await page.waitForFunction(() => !window.pharmacyAdmin.pending()); };

test('no local promo yet: New local promo and the four default promos in one row, then Seasonal promos; nothing to fill in', async () => {
  await promos();
  for (const [token, path] of [['dev-store', '/admin/'], ['dev-admin', '/admin/?store=VIC-MP-004']]) {
    const { page, close } = await open({ token, path, viewport: { width: 1210, height: 900 } });
    assert.equal(await page.textContent('#pageTitle'), 'Display Promotions', token);
    assert.deepEqual(await page.$$eval('#titlebar button', (b) => b.filter((x) => x.offsetParent).map((x) => x.lastChild.textContent)), ['Settings']);
    assert.deepEqual(await grid(page), [['New local promo', ...DEFAULTS], ['Seasonal promos'], SEASONAL.slice(0, 5), SEASONAL.slice(5)]);
    const [a, b] = await page.$$eval('#owGrid .tl-card', (c) => c.map((x) => { const r = x.getBoundingClientRect(); return [r.width, r.height].map(Math.round); }));
    assert.deepEqual(a, b, 'the dashed card is the size of the others');
    assert.equal(await page.$eval('#owNew', (e) => getComputedStyle(e).borderTopStyle), 'dashed');
    // Active is a label on the default promos only; no switch anywhere.
    assert.deepEqual(await page.$$eval('.st-card', (c) => c.map((x) => [...x.querySelectorAll('.pill')].map((p) => p.textContent).join())), [...DEFAULTS.map(() => 'Active,HQ default'), ...SEASONAL.map(() => 'HQ default')]);
    assert.equal(await page.locator('#stView [role=switch]').count(), 0);
    assert.equal(await page.locator('#stView :is(input,select,.req,.inh-alert,.warn,[role=alert]):visible').count(), 0);
    const text = await page.$eval('#stView', (v) => { const c = v.cloneNode(true); c.querySelectorAll('.tl-stage, #stSettings').forEach((x) => x.remove()); return c.textContent; });
    assert.doesNotMatch(text, /missing|required|incomplete|promo=|Playback|Copy URL|now playing|is playing|priority|Plays first/i);
    assert.equal(await page.textContent('#owH-t'), `${LOCAL_TIP} ${TO_SEGMENTS}`);
    assert.equal(await page.textContent('#stDef-t'), DEFAULT_TIP);
    assert.equal(await page.textContent('#stSea-t'), `${SEASONAL_TIP} ${TO_SEGMENTS}`);
    assert.match(await page.textContent('#ovTip'), /plays only while the Show local promos segment is on for this location\. To turn it on: in Retail Admin, open Store Info, then Store Segments, add Show local promos and save\..*\$\{Suburb\} are filled in automatically on the screen/);
    for (const id of ['#tlView', '#app', '#ovBack', '#toolbar', '#stSettings']) assert.equal(await page.isHidden(id), true, id);
    await drawn(page);
    await page.click('#owNew'); await page.click('#peBack');
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'store', 'nothing typed: nothing to ask');
    // Anywhere on a card opens the editor on that template, and nothing else.
    for (const name of [DEFAULTS[0], 'Anzac Day']) {
      await stCard(page, name).locator('.tl-stage').click();
      await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor');
      assert.equal(await page.textContent('#pageTitle'), name);
      assert.equal(await page.isHidden('#dpTabs'), true);
      assert.equal(await page.isHidden('#stSet'), true);
      await toCards(page);
      assert.equal(await page.evaluate(() => document.activeElement.textContent), name, 'back on its card');
    }
    await close();
  }
});

test('with local promos: they are a group of their own, newest first, and the default promos move down; a template head office adds comes last', async () => {
  await promos(['B'], ['A']);
  const added = await api('POST', '/api/admin/promotions', { body: { name: "Mother's Day", promoId: 'mothers-day', from: MORNING } });
  assert.equal(added.status, 201);
  const { page, close } = await open({ viewport: { width: 1210, height: 900 } });
  const groups = (...own) => [['Local promos'], ['New local promo', ...own], ['Default promos'], DEFAULTS, ['Seasonal promos'], SEASONAL.slice(0, 5), [SEASONAL[5], "Mother's Day"]];
  assert.deepEqual(await grid(page), groups('B', 'A'));
  await menu(page, 'A', 'duplicate');
  await row(page, 'A (copy)').waitFor();
  assert.deepEqual(await grid(page), groups('A (copy)', 'B', 'A'));
  await drawn(page);
  // The last one deleted: one row again.
  for (const name of ['A (copy)', 'B', 'A']) { await menu(page, name, 'delete'); await page.click('#owDelOk'); await row(page, name).waitFor({ state: 'detached' }); }
  assert.deepEqual((await grid(page))[0], ['New local promo', ...DEFAULTS]);
  assert.equal((await api('DELETE', `/api/admin/promotions/${added.body.id}`)).status, 200);
  await close();
});

test('how to turn promos on: the tooltips open whole inside the page, on a tablet and a phone', async () => {
  await promos(['A', true]);
  for (const width of [954, 390, 320]) {
    const { page, close } = await open({ viewport: { width, height: 900 }, touch: true });
    for (const [tip, icon, words] of [['#ovTip', '.titlebar .infowrap:has(#ovTip) .ms', /Show local promos.*Store Segments/s], ['#owH-t', '.pr-local .infowrap .ms', /Show Local Promo store segment/],
      ['#stDef-t', '.infowrap:has(#stDef-t) .ms', /^Master templates/], ['#stSea-t', '.infowrap:has(#stSea-t) .ms', /Show Seasonal Campaign store segment/]]) {
      await page.locator(icon).evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.tap(icon);
      await page.waitForFunction((t) => getComputedStyle(document.querySelector(t)).opacity === '1', tip);
      assert.match(await page.textContent(tip), words);
      const b = await page.$eval(tip, (t) => { const r = t.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, cut: t.scrollWidth > t.clientWidth + 1, w: innerWidth, h: innerHeight }; });
      assert.ok(b.left >= 0 && b.right <= b.w && b.top >= 0 && b.bottom <= b.h && !b.cut, `${tip} at ${width}px: ${JSON.stringify(b)}`);
    }
    await close();
  }
});

test('Local promos and Seasonal promos link to Store Segments: by touch, mouse and keyboard; Default promos has no link', async () => {
  await promos(['A', true]);
  const TIPS = [['#owH-t', LOCAL_TIP], ['#stSea-t', SEASONAL_TIP]];
  const shows = (page, tip, on) => page.waitForFunction(([t, o]) => getComputedStyle(document.querySelector(t)).opacity === o, [tip, on ? '1' : '0']);
  const icon = (tip) => `.infowrap:has(${tip}) .ms`;
  for (const [token, path] of [['dev-store', '/admin/'], ['dev-admin', '/admin/?store=VIC-MP-004']]) for (const touch of [true, false]) {
    const { ctx, page, close } = await open({ token, path, touch, viewport: { width: touch ? 390 : 1210, height: 900 } });
    await ctx.route(`${SEGMENTS}**`, (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Store Segments</h1>' }));
    assert.equal(await page.locator('#stDef-t a').count(), 0);
    for (const [tip, words] of TIPS) {
      const link = page.locator(`${tip} a`);
      assert.deepEqual([await page.textContent(`${tip} > span`), await link.textContent(), await link.getAttribute('href'), await link.getAttribute('target')], [words, TO_SEGMENTS, SEGMENTS, '_top']);
      // Closed, it is not in the way of the cards under it.
      await page.locator(icon(tip)).evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const hit = () => link.evaluate((a) => { const r = a.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a; });
      assert.equal(await hit(), false);
      if (touch) {
        await page.tap(icon(tip)); await shows(page, tip, true);
        await new Promise((r) => setTimeout(r, 1500)); // time to read it
        assert.equal(await hit(), true, 'still open, and the link can be tapped');
        assert.ok((await link.boundingBox()).height >= 44);
        await page.tap(`${tip} > span`); // its words: it stays
        assert.equal(await hit(), true);
        await page.tap('#pageTitle'); await shows(page, tip, false);
        await page.tap(icon(tip)); await shows(page, tip, true);
        await Promise.all([page.waitForURL(SEGMENTS), link.tap()]);
      } else {
        // With the mouse: from the icon down onto the link, step by step, without it closing.
        await page.hover(icon(tip)); await shows(page, tip, true);
        const b = await link.boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
        assert.equal(await hit(), true);
        await page.mouse.move(0, 0); await shows(page, tip, false);
        // With the keyboard: the icon opens it, Tab goes to the link.
        await page.focus(icon(tip)); await shows(page, tip, true);
        await page.keyboard.press('Tab');
        assert.equal(await link.evaluate((a) => a === document.activeElement), true);
        await shows(page, tip, true);
        await Promise.all([page.waitForURL(SEGMENTS), page.keyboard.press('Enter')]);
      }
      await page.goBack();
      await page.waitForSelector('#owNew:not([disabled])');
    }
    await close();
  }
});

test('a preview is drawn when its card comes near the view, and shows its icon and name until then', async () => {
  await promos(['A']);
  const { page, close } = await open({ viewport: { width: 390, height: 700 } });
  const state = () => page.$$eval('#stView .tl-stage', (l) => l.map((t) => (t.querySelector('.screen') ? 'drawn' : t.querySelector('.tl-none').textContent.length > 3 ? 'waiting' : 'blank')));
  const first = await state();
  assert.ok(!first.includes('blank'), first.join());
  assert.deepEqual([first[0], first.at(-1)], ['drawn', 'waiting']);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForFunction(() => [...document.querySelectorAll('#stView .tl-stage')].at(-1).querySelector('.screen'));
  await drawn(page);
  await close();
});

test('its page has the same cards, grid and header as Templates', async () => {
  await promos(['A']);
  const look = (page, list) => page.evaluate((l) => {
    const c = document.querySelector(`${l} .tl-card:not(.ow-none)`), css = (e, ...k) => k.map((x) => getComputedStyle(e)[x]);
    return [css(document.querySelector(l), 'display', 'gap'), getComputedStyle(document.querySelector(l)).gridTemplateColumns.split(' ').length, Math.round(c.getBoundingClientRect().width), css(c, 'border', 'borderRadius'), css(c.querySelector('.tl-name'), 'font', 'minHeight'), css(document.getElementById('pageTitle'), 'font')];
  }, list);
  for (const width of [1400, 954, 390]) {
    const store = await open({ viewport: { width, height: 900 } }), hq = await browser.newContext({ viewport: { width, height: 900 } }), page = await hq.newPage();
    await page.goto(`${dev.base}/admin/`);
    await page.fill('#gateTokenIn', 'dev-admin');
    await page.click('#gateToken button[type=submit]');
    await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
    for (const p of [store.page, page]) { await p.mouse.move(0, 0); await p.evaluate(() => document.fonts.ready); }
    const [a, b] = [await look(store.page, '#owGrid'), await look(page, '#tlList')];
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

test('one of each older kind keeps its card and its form; a Sales promo shows the location\'s own brands and offer', async () => {
  await promos();
  const service = (await api('GET', '/api/admin/services')).body.find((x) => !x.businessType || x.businessType === 'pharmacy');
  await older('full-image', 'Poster');
  await older('image-headline', 'Offer', { text: { headline: { text: 'Hello' }, offer: { text: '10% off' } } });
  await older('service-spotlight', 'Service', { images: {}, service: { id: service.id }, text: { headline: { text: service.label } } });
  await older('sales-promo', 'Sale', SALE_DESIGN);
  const { page, close } = await open();
  await menu(page, 'Sale', 'edit');
  {
    assert.equal(await page.locator('#owfS-portrait').count(), 0, 'no image to add');
    const refused = async (text) => { await page.click('#owfSave'); await page.waitForFunction((t) => document.getElementById('owfErr').textContent === t && !document.getElementById('owfSave').disabled, text); };
    await page.fill('#owsB0', '');
    await page.fill('#owsValue', '');
    await page.fill('#owsEnd', '');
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
    await page.click('#owfSave');
    await page.waitForFunction(() => document.getElementById('owfState').textContent === 'No changes to save.');
    await page.click('#owfBack');
    await row(page, 'Sale').waitFor();
  }
  assert.deepEqual(await rows(page), ['Sale Inactive', 'Service Inactive', 'Offer Inactive', 'Poster Inactive']);
  await drawn(page);
  assert.match(await row(page, 'Sale').locator('.tl-stage').textContent(), /COLGATE.*ORAL-B/);
  // The frame gets narrow, and wide again: the previews keep to their boxes.
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForFunction(() => [...document.querySelectorAll('#stView .tl-stage')].every((t) => Math.abs(t.querySelector('.screen, .tl-none').getBoundingClientRect().width - t.getBoundingClientRect().width) <= 1));
  }
  // Switched on it is what the campaign plays, with the location's own copy.
  await row(page, 'Sale').locator('.pr-switch').click();
  await said(page, 'Sale is active.');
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

test('the switch: one is active at a time, at once, on the screens and after a reload; the message names both', async () => {
  await promos(['Flu shots'], ['Sun care'], ['C']);
  const { page, close } = await open();
  const flip = (name) => row(page, name).locator('.pr-switch').click();
  const on = async (name) => {
    assert.deepEqual(await rows(page), ['Flu shots', 'Sun care', 'C'].map((n) => `${n} ${n === name ? 'Active' : 'Inactive'}`));
    assert.deepEqual(await page.$$eval('.ow-card.on .tl-name', (l) => l.map((x) => x.textContent)), name ? [name] : [], 'its card is outlined');
  };
  await flip('Sun care');
  await on('Sun care');
  await said(page, 'Sun care is active.');
  assert.equal(await page.textContent('#owLive'), 'Sun care is active.');
  await flip('Flu shots');
  await on('Flu shots'); // at once
  await said(page, 'Flu shots is active. Sun care is switched off.');
  const seen = await page.$eval('#owLive', (e) => { const r = e.getBoundingClientRect(); return e.parentElement.classList.contains('on') && r.top >= 0 && r.bottom <= innerHeight; });
  assert.equal(seen, true, 'the message is in view');
  assert.equal(await row(page, 'Flu shots').locator('.pr-switch').evaluate((b) => b === document.activeElement), true, 'the focus stays');
  assert.deepEqual((await saved()).map((t) => [t.name, t.active]), [['Flu shots', true], ['Sun care', false], ['C', false]]);
  assert.equal((await onScreen()).localPromo.id, (await saved())[0].id);
  // Two in a row, before the first has answered.
  await flip('Sun care'); await flip('C');
  await on('C');
  await said(page, 'C is active. Sun care is switched off.');
  await page.reload();
  await page.waitForSelector('.ow-card');
  await on('C');
  assert.equal((await onScreen()).localPromo.id, (await saved())[2].id);

  // Off: none is active, and the screen plays the Fallback.
  await flip('C');
  await on(null);
  await said(page, 'C is switched off. No local promo is active.');
  assert.ok(!('localPromo' in (await onScreen())));
  const screen = await page.context().newPage();
  await screen.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-004&promo=local-promo`);
  await screen.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  assert.equal(await screen.evaluate(() => window.pharmacyScreen.info.occasion), 'fallback');
  await screen.close();

  await page.bringToFront();
  await flip('Flu shots');
  await said(page, 'Flu shots is active.');
  await page.route('**/state', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: '{"error":{"code":"template-incomplete","message":"C is not complete."}}' }));
  await flip('C');
  await page.waitForSelector('#owErr:not([hidden])');
  assert.equal(await page.textContent('#owErr'), 'C was not switched on. C is not complete.');
  await on('Flu shots');
  await close();
});

test('someone else switched another on meanwhile: the message says which is active, and the cards follow', async () => {
  await promos(['A', true], ['B']);
  const { page, close } = await open();
  assert.equal((await api('PUT', `${at}/templates/${(await saved())[1].id}/state`, { body: { active: true } })).status, 200);
  await row(page, 'A').locator('.pr-switch').click();
  await said(page, 'A is switched off. B is active.');
  await page.waitForFunction(() => document.querySelectorAll('.ow-card .pr-switch')[1].getAttribute('aria-checked') === 'true');
  assert.deepEqual(await rows(page), ['A Inactive', 'B Active']);
  await close();
});

const NO_NETWORK = 'The server could not be reached. Check your connection and try again.';
const failed = (page, text) => page.waitForFunction((t) => { const e = document.getElementById('owErr'); return !e.hidden && e.textContent === t; }, text);

test('with no network both switches go back at once, with the message, and are not saved by a later change', async () => {
  // The store's own page, and head office's editor at the same location.
  for (const hq of [false, true]) {
    await promos(['A', true], ['B'], ['C']);
    const { page, offline, close } = await open(hq ? { token: 'dev-admin', path: '/admin/?store=VIC-MP-004' } : {});
    if (hq) {
      await page.goto(`${dev.base}/admin/`); // still signed in
      await page.click('#tlSet');
      await page.selectOption('#storeSel', STORE);
      await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, STORE);
      await page.click('#setBtn');
      await page.waitForSelector('#ownCard .ow-card');
      assert.deepEqual([await page.textContent('#owH'), await page.textContent('#owCount'), await page.isVisible('#ownCard #owNew')], ['Local promos', '3 of 20 local promos', true]);
      assert.equal(await page.textContent('#owH-t'), LOCAL_TIP, 'the link is Retail Admin\'s: not in HQ Admin');
    }
    const as = ['A Active', 'B Inactive', 'C Inactive'];
    await offline(true);
    await row(page, 'B').locator('.pr-switch').click();
    await failed(page, `B was not switched on. ${NO_NETWORK}`);
    assert.deepEqual(await rows(page), as);
    await row(page, 'A').locator('.pr-switch').click();
    await failed(page, `A was not switched off. ${NO_NETWORK}`);
    assert.deepEqual(await rows(page), as);
    assert.equal(await row(page, 'A').locator('.pr-switch').getAttribute('aria-checked'), 'true');
    // The page is shown again, still with no network: nothing comes back.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.deepEqual(await rows(page), as);

    await offline(false);
    await row(page, 'C').locator('.pr-switch').click();
    await said(page, 'C is active. A is switched off.');
    assert.equal(await page.isHidden('#owErr'), true);
    const now = ['A Inactive', 'B Inactive', 'C Active'];
    assert.deepEqual(await rows(page), now);
    assert.deepEqual((await saved()).map((t) => t.active), [false, false, true]);
    if (!hq) {
      await page.reload();
      await page.waitForSelector('.ow-card');
      assert.deepEqual(await rows(page), now);
    }
    await close();
  }
});

test('several switches in a row: only the one that could not be saved goes back, whichever it was', async () => {
  for (const [lost, want, error] of [[1, 'C', 'B was not switched on.'], [2, 'C', 'B was not switched off.'], [3, null, 'C was not switched on.']]) {
    await promos(['A', true], ['B'], ['C']);
    const { page, close } = await open();
    let n = 0, go;
    const all = new Promise((r) => { go = r; }); // nothing is answered until every change is made
    // Reads fail as well, so what the cards go back to is the page's own.
    await page.route(/\/(templates|state)$/, async (r) => { const lose = r.request().method() === 'GET' || ++n === lost; await all; return lose ? r.abort() : r.fallback(); });
    for (const name of ['B', 'B', 'C']) await row(page, name).locator('.pr-switch').click(); // B on, B off, C on
    go();
    await failed(page, `${error} ${NO_NETWORK}`);
    for (let i = 0; i < 100 && n < 3; i++) await page.waitForTimeout(20);
    await page.waitForTimeout(LATE * 2);
    assert.equal(n, 3, 'each was sent');
    const cards = ['A', 'B', 'C'].map((x) => `${x} ${x === want ? 'Active' : 'Inactive'}`);
    assert.deepEqual(await rows(page), cards, `lost: ${lost}`);
    assert.deepEqual((await saved()).map((t) => `${t.name} ${t.active ? 'Active' : 'Inactive'}`), cards);
    assert.equal(await page.textContent('#owErr'), `${error} ${NO_NETWORK}`, 'the message stays when the ones after it are saved');
    await close();
  }
});

test('saved, but the answer was lost with the network: the cards show it once the network is back', async () => {
  await promos(['A', true], ['B']);
  const { page, offline, close } = await open();
  await page.route('**/state', async (r) => { await r.fetch(); await offline(true); await r.abort(); });
  await row(page, 'B').locator('.pr-switch').click();
  await failed(page, `B was not switched on. ${NO_NETWORK}`);
  assert.deepEqual(await rows(page), ['A Active', 'B Inactive']);
  assert.deepEqual((await saved()).map((t) => t.active), [false, true]);
  await offline(false);
  await page.waitForFunction(() => document.querySelector('.ow-card .pr-switch').getAttribute('aria-checked') === 'false');
  assert.deepEqual(await rows(page), ['A Inactive', 'B Active']);
  await close();
});

test('on a phone: two cards across, and the switch by touch', async () => {
  await promos(['A', true], ['B']);
  const { page, close } = await open({ viewport: { width: 390, height: 844 }, touch: true });
  assert.deepEqual((await grid(page)).slice(0, 5), [['Local promos'], ['New local promo', 'A'], ['B'], ['Default promos'], DEFAULTS.slice(0, 2)]);
  await row(page, 'B').locator('.pr-switch').tap();
  await said(page, 'B is active. A is switched off.');
  assert.deepEqual(await rows(page), ['A Inactive', 'B Active']);
  await close();
});

test('duplicate, rename and delete; at 20 it says so; another person\'s promo shows when the page comes back', async () => {
  await promos(['A', true]);
  const { page, close } = await open();
  await menu(page, 'A', 'duplicate');
  await row(page, 'A (copy)').waitFor();
  assert.deepEqual(await rows(page), ['A (copy) Inactive', 'A Active']);
  await row(page, 'A').locator('.pf-dots').click();
  assert.deepEqual(await row(page, 'A').locator('[role=menuitem]').evaluateAll((l) => l.map((x) => x.lastChild.textContent)), ['Edit', 'Duplicate', 'Rename', 'Delete']);
  await page.keyboard.press('Escape');
  await menu(page, 'A (copy)', 'rename');
  await page.fill('#owNameIn', 'B');
  await page.click('#owNameOk');
  await row(page, 'B').waitFor();
  await menu(page, 'A', 'delete');
  await page.click('#owDelOk');
  await row(page, 'A').waitFor({ state: 'detached' });
  assert.deepEqual(await rows(page), ['B Inactive']);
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

test('Good morning: a service from the catalogue reaches that location\'s screen only; what it leaves alone follows HQ; it can go back', async () => {
  const slots = async (code, promo = 'morning') => (await onScreen(code)).promotions[promo].content.slots.map((x) => x.label);
  const hq = await slots('VIC-MP-001'), was = (await api('GET', `/api/admin/promotions/${MORNING}`)).body;
  // The location's own version of another template: it is never touched from this one.
  assert.equal((await api('PATCH', at, { body: { detached: { 'seed-promotion-closed': ['headlines'] } } })).status, 200);
  const { page, close } = await open();
  await editCard(page, 'Good morning');
  assert.equal(await page.textContent('#pageTitle'), 'Good morning');
  assert.equal(await page.isVisible('#stView'), false);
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
  assert.deepEqual(await pills(page), ['Your version', 'HQ default', 'Your version', 'HQ default'], 'and what it had of Closed');
  await page.waitForFunction((t) => document.querySelector('.st-card .tl-stage').textContent.includes(t), pick.label);

  // Head office changes Morning: the location keeps its services and takes the rest; so does its page when it comes back.
  const master = { ...was.master, introTitle: 'From head office', slots: [was.master.slots[2]] };
  assert.equal((await api('PATCH', `/api/admin/promotions/${MORNING}`, { body: { master } })).status, 200);
  assert.deepEqual([await slots('VIC-MP-004'), await slots('VIC-MP-001')], [[hq[0], hq[1], pick.label], [hq[2]]]);
  assert.equal((await onScreen()).promotions.morning.content.introTitle, 'From head office');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => /From head office/.test(document.querySelector('.st-card .tl-stage').textContent));

  await editCard(page, 'Good morning');
  await page.click('.inh[data-sec=slots] .inh-act');
  await flush(page);
  assert.deepEqual(await slots('VIC-MP-004'), [hq[2]]);
  // Restore to default, for all of it.
  await page.click('.inh[data-sec=greeting] .inh-act');
  await page.fill('#dit', 'Ours');
  await flush(page);
  await page.click('#restoreBtn');
  await page.click('#restoreBtn');
  await flush(page);
  assert.equal((await onScreen()).promotions.morning.content.introTitle, 'From head office');
  assert.deepEqual((await api('GET', at)).body.detached['seed-promotion-closed'], ['headlines']);
  assert.equal((await api('PATCH', `/api/admin/promotions/${MORNING}`, { body: { master: was.master } })).status, 200);
  await asSeeded();
  await close();
});

test('a dentist is offered dental services only', async () => {
  assert.equal((await api('PATCH', `/api/admin/pharmacies/${OTHER}`, { body: { businessType: 'dentist', confirmServices: true } })).status, 200);
  const { page, close } = await open({ token: 'dev-admin', path: '/admin/?store=VIC-MP-001' });
  await editCard(page, 'Good afternoon');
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

// ── Business type (REQUIREMENTS.md items 45 and 61): head office sets it, and it decides what the page shows ──
/** The location as it was seeded: a pharmacy with nothing of its own. */
const asSeeded = async () => assert.equal((await api('PATCH', at, { body: { businessType: 'pharmacy', confirmServices: true, detached: {} } })).status, 200);
/** What head office does in its Settings. */
const setType = async (businessType) => assert.equal((await api('PATCH', at, { body: { businessType, confirmServices: true } })).status, 200);
const availableTo = async (code, list) => { const r = await api('PATCH', `/api/admin/promotions/seed-promotion-${code}`, { body: { availableTo: list } }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
const ALL_TYPES = ['pharmacy', 'dentist', 'medical-centre'];
const comesBack = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const typeShown = (page, name) => page.waitForFunction((t) => document.getElementById('stType').textContent === t, name);
/** HQ default or Your version, on the default promos (three where there is no Big Brand Sale). */
const pills = (page, n = 4) => page.$$eval('.st-card .pill:last-of-type', (p, k) => p.slice(0, k).map((x) => x.textContent), n);
const cardShows = (page, n, text) => page.waitForFunction(([i, t]) => document.querySelectorAll('.st-card .tl-stage')[i].textContent.includes(t), [n, text]);
const cardNames = (page) => page.$$eval('.st-card .tl-name', (l) => l.map((x) => x.textContent));
/** Where the page in view says "pharmacy": in its words, its tooltips (the hidden ones too), labels, examples and values. */
const saysPharmacy = (page) => page.evaluate(() => [...document.querySelectorAll('#titlebar,#stView,#app,#promoEd')].filter((r) => r.offsetParent).flatMap((r) => [r, ...r.querySelectorAll('*')]).flatMap((e) => {
  const tip = e.closest('[role=tooltip]'), on = (tip && tip.parentElement.offsetParent) || e.offsetParent;
  if (!on || e.closest('style,script')) return [];
  const words = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).concat(['title', 'aria-label', 'placeholder', 'alt'].map((a) => e.getAttribute(a) || ''), e.matches('input:not([type=color]),textarea') ? e.value : '');
  return words.filter((w) => /pharmac/i.test(w));
}));

test('a dentist and a medical centre see only their own templates, in their own words; the type is text only head office changes', async () => {
  await promos(); await asSeeded();
  const name = (await api('GET', at)).body.name;
  assert.equal((await api('PUT', `${at}/details`, { body: { name: 'Bayside Health' } })).status, 200); // the store's name is its own word
  const other = await onScreen('VIC-MP-001'), library = (await api('GET', '/api/admin/services')).body;
  const { page, close } = await open({ viewport: { width: 1210, height: 900 } });
  assert.deepEqual(await cardNames(page), [...DEFAULTS, ...SEASONAL]);
  for (const [type, label, noun, first] of [['dentist', 'Dentist', 'practice', 'Check-up and clean'], ['medical-centre', 'Medical centre', 'medical centre', 'GP appointments']]) {
    await promos();
    await setType(type);
    await comesBack(page);
    await typeShown(page, label);
    await page.waitForFunction(() => !document.querySelector('.ow-card'));
    assert.deepEqual(await grid(page), [['New local promo', ...DEFAULTS.slice(0, 3)], ['Seasonal promos'], SEASONAL.slice(0, 5), SEASONAL.slice(5)], 'no Big Brand Sale');
    await cardShows(page, 0, first);
    await drawn(page);
    assert.deepEqual(await pills(page, 3), Array(3).fill('HQ default'));
    assert.deepEqual(await saysPharmacy(page), [], `${type}: the cards`);

    await settings(page);
    assert.deepEqual(await page.$eval('#stType', (e) => [e.tagName, e.textContent, e.isContentEditable]), ['SPAN', label, false]);
    assert.equal(await page.locator('#stSettings select').count(), 0);
    assert.equal(await page.textContent('#stTypeTip'), 'Set by head office. It decides which templates and services you see. Contact your administrator to change it.');
    assert.deepEqual(await saysPharmacy(page), [], `${type}: Settings`);
    await toCards(page);

    // Only its services: in Service spotlight, and in Morning's own copy.
    const mine = library.filter((x) => x.businessType === type).map((x) => x.id).sort();
    await older('service-spotlight', `Spotlight ${type}`, { images: {}, service: { id: mine[0] }, text: { headline: { text: 'Hello' } } });
    await comesBack(page);
    await menu(page, `Spotlight ${type}`, 'edit');
    assert.deepEqual((await page.$$eval('#owfSvc option:not([disabled])', (o) => o.map((x) => x.value))).sort(), mine);
    assert.deepEqual(await saysPharmacy(page), [], `${type}: a local promo's form`);
    await page.click('#owfBack');
    for (const title of [...DEFAULTS.slice(0, 3), 'Christmas']) {
      await editCard(page, title);
      await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor');
      assert.deepEqual(await saysPharmacy(page), [], `${type}: ${title}`);
      await toCards(page);
    }
    await editCard(page, 'Good morning');
    assert.match(await page.getAttribute('.inh[data-sec=greeting] .help', 'title'), new RegExp(`for this ${noun}`));
    await page.click('.inh[data-sec=slots] .inh-act');
    await flush(page);
    await page.click('#slotList .slot[data-i="2"] .del');
    await page.click('#slotList .slot[data-i="2"] .del');
    await page.click('#addSlot');
    assert.deepEqual((await page.$$eval('#svcList .svc', (l) => l.map((x) => x.dataset.id))).sort(), mine);
    assert.deepEqual(await saysPharmacy(page), [], `${type}: the services`);
    await page.click('#restoreBtn');
    await page.click('#restoreBtn');
    await flush(page);
    await toCards(page);
    await page.click('#owNew');
    await page.waitForSelector('#promoEd:not([hidden])');
    assert.deepEqual(await saysPharmacy(page), [], `${type}: New local promo`);
    await page.click('#peBack');
    await page.waitForFunction(() => window.pharmacyAdmin.view === 'store');
  }
  assert.deepEqual(await onScreen('VIC-MP-001'), other, 'another location is as it was');
  // An administrator's link shows the same text.
  const b = await open({ token: 'dev-admin', path: '/admin/?store=VIC-MP-004' });
  await settings(b.page);
  assert.deepEqual([await b.page.textContent('#stType'), await b.page.locator('#stSettings select').count(), await b.page.isVisible('#sType')], ['Medical centre', 0, false]);
  await toCards(b.page);
  assert.deepEqual(await cardNames(b.page), [...DEFAULTS.slice(0, 3), ...SEASONAL]);
  await b.close();
  await asSeeded();
  assert.equal((await api('PUT', `${at}/details`, { body: { name } })).status, 200);
  await comesBack(page);
  await typeShown(page, 'Pharmacy');
  await cardShows(page, 3, 'BIG BRAND');
  assert.deepEqual(await cardNames(page), [...DEFAULTS, ...SEASONAL]);
  await close();
});

test('a page left open from before: changing the type, or a template it no longer has, is refused in plain words', async () => {
  await promos(); await asSeeded();
  const was = (await api('GET', at)).body;
  for (const body of [{ businessType: 'dentist' }, { businessType: 'dentist', confirmServices: true }]) {
    const r = await api('PATCH', at, { token: 'dev-store', body });
    assert.equal(r.status, 403);
    assert.match(r.body.error.message, /set by head office, so it was not changed/);
  }
  assert.deepEqual((await api('GET', at)).body, was);
  const { page, close } = await open();
  await editCard(page, 'Big Brand Sale');
  await setType('dentist');
  await page.fill('#slVal', '15');
  await flush(page);
  assert.match(await page.textContent('#saveState'), /Not saved: This template is not available for your location, so nothing was saved\. Reload the page/);
  assert.equal('seed-promotion-sale' in (await api('GET', at)).body.content, 'seed-promotion-sale' in was.content);
  await close();
  await asSeeded();
});

test('a link to one template opens its editor; one that is not for the location, or that nobody has, is refused in plain words', async () => {
  await promos(); await asSeeded();
  const link = async (promo, o = {}) => {
    const { page, close } = await openAt(`/admin/?store=VIC-MP-004&promo=${promo}`, o);
    const r = await page.evaluate(() => ({ view: window.pharmacyAdmin.view, title: document.getElementById('pageTitle').textContent, err: document.getElementById('stErr').hidden ? '' : document.getElementById('stErr').textContent }));
    await close();
    return r;
  };
  assert.deepEqual(await link('sale'), { view: 'editor', title: 'Big Brand Sale', err: '' });
  await setType('dentist');
  const refused = { view: 'store', title: 'Display Promotions', err: 'The template in this link is not available for your location. These are the ones you can use.' };
  assert.deepEqual(await link('sale'), refused);
  assert.deepEqual(await link('sale', { token: 'dev-admin' }), refused);
  assert.deepEqual(await link('nope'), refused);
  assert.deepEqual(await link('morning'), { view: 'editor', title: 'Good morning', err: '' });
  await asSeeded();
});

test('Available to: a template goes from the pages of the other types and comes back; a heading with nothing under it is left out', async () => {
  await promos(['A']); await asSeeded(); await setType('dentist');
  const { page, close } = await open();
  await availableTo('christmas', ['medical-centre']);
  await comesBack(page);
  await page.waitForFunction(() => ![...document.querySelectorAll('.st-card .tl-name')].some((e) => e.textContent === 'Christmas'));
  const heads = () => page.$$eval('#owGrid .pr-h', (l) => l.filter((e) => e.offsetParent).map((e) => e.querySelector('h2').textContent));
  assert.deepEqual(await heads(), ['Local promos', 'Default promos', 'Seasonal promos']);
  const days = ['new-years', 'australia-day', 'valentines-day', 'easter', 'anzac-day'];
  for (const d of days) await availableTo(d, ['pharmacy']);
  await comesBack(page);
  await page.waitForFunction(() => document.querySelectorAll('.st-card').length === 3);
  assert.deepEqual(await heads(), ['Local promos', 'Default promos']);
  for (const d of ['morning', 'afternoon', 'closed']) await availableTo(d, ['pharmacy']);
  await comesBack(page);
  await page.waitForFunction(() => document.querySelectorAll('.st-card').length === 0);
  assert.deepEqual(await heads(), ['Local promos']);
  assert.equal(await page.isVisible('#owNew'), true);
  for (const d of ['christmas', ...days, 'morning', 'afternoon', 'closed']) await availableTo(d, ALL_TYPES);
  await comesBack(page);
  await page.waitForFunction(() => document.querySelectorAll('.st-card').length === 9);
  await close();
  await asSeeded();
});

test('its own pharmacy services: named before head office changes the type, kept after it, and easy to give back', async () => {
  await promos(); await asSeeded();
  const morning = (await onScreen()).promotions.morning.content;
  const flu = { label: 'Flu vaccine', icon: 'vaccines', title: 'Flu vaccine', sub: '', line1: '', line2: '', svc: 'seed-service-flu' };
  assert.equal((await api('PUT', `${at}/content/${MORNING}`, { body: { ...morning, slots: [flu] } })).status, 200);
  assert.equal((await api('PATCH', at, { body: { detached: { [MORNING]: ['slots'] } } })).status, 200);
  const before = await onScreen();
  const { page, close } = await open();
  assert.equal(await page.locator('.st-card .inh-alert').count(), 0, 'its own type\'s services need no word');
  const ask = await api('PATCH', at, { body: { businessType: 'dentist' } });
  assert.equal(ask.body.error.code, 'services-in-use');
  assert.ok(ask.body.error.details.services.includes('Flu vaccine'));
  const { publishedAt: _a, ...now } = await onScreen(), { publishedAt: _b, ...then } = before;
  assert.deepEqual(now, then, 'nothing changes until head office confirms');
  await setType('dentist');
  await comesBack(page);
  await typeShown(page, 'Dentist');
  assert.deepEqual((await onScreen()).promotions.morning.content.slots.map((s) => s.label), ['Flu vaccine']);
  assert.deepEqual(await pills(page, 3), ['Your version', ...Array(2).fill('HQ default')]);
  await cardShows(page, 1, 'Emergency appointments');
  assert.deepEqual(await page.$$eval('.st-card', (c) => c.slice(0, 3).map((x) => !!x.querySelector('.inh-alert'))), [true, false, false]);
  assert.match(await page.textContent('.st-card .inh-alert'), /services from your old business type: Flu vaccine\./);
  for (const width of [1210, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.st-card .inh-alert, .st-card .inh-alert button')].filter((e) => { const r = e.getBoundingClientRect(), c = (e.closest('.st-card') || document.getElementById('stView')).getBoundingClientRect(); return r.left < c.left || r.right > c.right || r.bottom > c.bottom + 0.5 || (e.matches('button,select') && r.height < 43.5); }).map((e) => e.className || e.id)), [], `${width}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, `${width}`);
  }
  // Use the HQ default says what goes; Cancel keeps it.
  await page.click('.st-card .inh-alert button');
  assert.match(await page.textContent('#typeDlg'), /Use the HQ default for Good morning\?.*Everything you changed in Good morning is discarded/s);
  await page.click('#typeCancel');
  assert.deepEqual(await pills(page, 3), ['Your version', ...Array(2).fill('HQ default')]);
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

test('a half-finished promo asks before it is left', async () => {
  await promos(['A']);
  await older('sales-promo', 'Sale', SALE_DESIGN);
  const { page, close } = await open();
  await menu(page, 'Sale', 'edit');
  assert.equal(await page.isHidden('#ovBack'), true, 'one way back');
  await page.click('#owsAdd');
  await page.click('#owfBack');
  await page.click('#owLeave [data-close]');
  assert.equal(await page.locator('.slbrand').count(), 2);
  await page.click('#owfBack');
  await page.click('#owLeaveOk');
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'store');
  assert.deepEqual(await rows(page), ['Sale Inactive', 'A Inactive']);
  await close();
});

const editor = async (page, name) => { await editCard(page, name); await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor'); };
/** A headline typed over the one that is there. */
const type = async (page, id, text) => { await page.click(id); await page.keyboard.press('Control+A'); await page.keyboard.type(text); await flush(page); };

test('Closed and the sale: its own version is on its own screens only, and the HQ default puts each back; head office\'s next change follows', async () => {
  await promos(); await asSeeded();
  const other = await onScreen('VIC-MP-001'), hq = await onScreen(), sale = (await api('GET', `/api/admin/promotions/${SALE}`)).body;
  const { page, close } = await open();
  await editor(page, "Sorry, we're closed");
  assert.equal(await page.isDisabled('#restoreBtn'), true);
  assert.equal(await page.locator('.dur:visible').count(), 0, 'no seconds on screen');
  await page.click('.inh[data-sec=headlines] .inh-act');
  await flush(page);
  await type(page, '#ch0', 'Back tomorrow');
  await toCards(page);
  // A sale has no sections: opened and left alone it still follows head office; its first change makes it all its own.
  await editor(page, 'Big Brand Sale');
  assert.deepEqual([await page.locator('#dpBody .inh').count(), await page.isDisabled('#restoreBtn'), await page.inputValue('#slEnd')], [0, true, sale.master.sale.endDate]);
  await toCards(page);
  assert.deepEqual(await pills(page), ['HQ default', 'HQ default', 'Your version', 'HQ default']);
  await editor(page, 'Big Brand Sale');
  await page.fill('#slEnd', '2037-01-31');
  await flush(page);
  assert.equal(await page.isDisabled('#restoreBtn'), false);
  await toCards(page);
  assert.deepEqual(await pills(page), ['HQ default', 'HQ default', 'Your version', 'Your version']);
  await page.waitForFunction(() => /Back tomorrow/.test(document.querySelectorAll('.st-card .tl-stage')[2].textContent));
  const mine = (await onScreen()).promotions;
  assert.match(mine.closed.content.headlines[0], /Back tomorrow/);
  assert.deepEqual([mine.sale.content.sale.endDate, mine.sale.content.sale.brands], ['2037-01-31', sale.master.sale.brands]);
  assert.deepEqual(await onScreen('VIC-MP-001'), other);

  // Head office changes the sale: this location keeps its version, another follows.
  const master = { sale: { ...sale.master.sale, value: 55 } };
  assert.equal((await api('PATCH', `/api/admin/promotions/${SALE}`, { body: { master } })).status, 200);
  assert.deepEqual([(await onScreen()).promotions.sale.content.sale.value, (await onScreen('VIC-MP-001')).promotions.sale.content.sale.value], [sale.master.sale.value, 55]);
  await page.reload();
  await page.waitForSelector('.st-card');
  assert.deepEqual(await pills(page), ['HQ default', 'HQ default', 'Your version', 'Your version']);
  for (const name of ['Big Brand Sale', "Sorry, we're closed"]) {
    await stCard(page, name).locator('.pf-dots').click();
    await stCard(page, name).locator('[data-act=default]').click();
    assert.match(await page.textContent('#typeDlg'), new RegExp(`Use the HQ default for ${name}\\?`));
    await page.click('#typeOk');
    await page.waitForFunction((n) => ![...document.querySelectorAll('.st-card')].some((c) => c.querySelector('.tl-name').textContent === n && /Your version/.test(c.textContent)), name);
    await flush(page);
    assert.equal(await stCard(page, name).locator('[data-act=default]').count(), 0);
  }
  const back = (await onScreen()).promotions;
  assert.deepEqual([back.closed, back.sale.content.sale.value], [hq.promotions.closed, 55]);
  // It follows head office again, on the page too, and after a look in the editor.
  await page.waitForFunction(() => /55/.test(document.querySelectorAll('.st-card .tl-stage')[3].textContent));
  assert.equal((await api('PATCH', `/api/admin/promotions/${SALE}`, { body: { master: sale.master } })).status, 200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction((v) => document.querySelectorAll('.st-card .tl-stage')[3].textContent.includes(`${v}%`), sale.master.sale.value);
  // Restore to default, in the editor.
  await editor(page, 'Big Brand Sale');
  await page.fill('#slH1', 'OURS');
  await flush(page);
  await page.click('#restoreBtn'); await page.click('#restoreBtn');
  await flush(page);
  assert.equal(await page.inputValue('#slH1'), sale.master.sale.headline1);
  assert.deepEqual((await onScreen()).promotions, hq.promotions);
  await close();
});

test('Christmas: its first line is its own; head office\'s next change reaches another location, not this one', async () => {
  await promos(); await asSeeded();
  const was = (await api('GET', `/api/admin/promotions/${CHRISTMAS}`)).body, line = async (code) => (await onScreen(code)).promotions.christmas.content.beats[0].text;
  const { page, close } = await open();
  await editor(page, 'Christmas');
  await page.click('.inh[data-sec=beats] .inh-act');
  await flush(page);
  await type(page, '#o0text', 'Happy Christmas from us');
  await toCards(page);
  assert.equal(await stCard(page, 'Christmas').locator('.pill').textContent(), 'Your version');
  const beats = was.master.beats.map((b, i) => (i ? b : { ...b, text: 'Season\'s greetings' }));
  assert.equal((await api('PATCH', `/api/admin/promotions/${CHRISTMAS}`, { body: { master: { beats } } })).status, 200);
  assert.match(await line('VIC-MP-004'), /Happy Christmas from us/);
  assert.equal(await line('VIC-MP-001'), 'Season\'s greetings');
  assert.equal((await api('PATCH', `/api/admin/promotions/${CHRISTMAS}`, { body: { master: was.master } })).status, 200);
  await asSeeded();
  await close();
});

test('Closed shows the sample opening hours, closed, whatever the time; every preview has the sample hours', async () => {
  await promos(); await asSeeded();
  const seen = new Set();
  for (const date of ['2027-01-06T04:00:00Z', '2027-01-06T10:00:00Z', '2027-01-10T01:00:00Z']) { // a Wednesday afternoon and evening, a Sunday
    const { page, close } = await open({ date });
    const card = stCard(page, "Sorry, we're closed").locator('.tl-stage');
    await card.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll('.st-card .tl-stage')[2].querySelector('.s-card'));
    seen.add(await card.locator('.s-card').textContent());
    await editor(page, "Sorry, we're closed");
    await page.waitForSelector('#screen .s-card');
    seen.add(await page.textContent('#screen .s-card'));
    assert.equal(await page.textContent('#pvData'), 'Sample opening hours');
    assert.doesNotMatch(await page.textContent('#dpBody'), /address/i);
    await toCards(page);
    await editor(page, 'Good morning');
    assert.equal(await page.textContent('#pvData'), 'Sample opening hours');
    await close();
  }
  assert.equal(seen.size, 1, [...seen].join('\n'));
  assert.match([...seen][0], /Closed now.*Monday9.00am – 5.30pm.*SundayClosed/is);

  // The screen: the store's own hours, and no address, also for a location that had asked for it.
  const master = (await api('GET', `/api/admin/promotions/${CLOSED}`)).body.master;
  assert.equal((await api('PUT', `${at}/content/${CLOSED}`, { token: 'dev-store', body: { ...master, showAddress: true } })).status, 200);
  const { store_info: info } = (await api('GET', '/api/device/DEVICE-VIC-MP-004/campaign_data')).body.data;
  assert.ok(info.address_info.address && info.opening_hours[0].open_time.startsWith('08:45'), 'not the sample hours');
  const { page, close } = await open();
  const screen = await page.context().newPage();
  await screen.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-004&promo=closed`);
  await screen.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  const text = await screen.textContent('#screen');
  assert.match(text, /Monday8.45am/);
  assert.ok(text.includes(`Phone ${info.address_info.phone_number}`) && !text.includes(info.address_info.address), text);
  await close();
  await asSeeded();
});

test('the server: another location, the master and head office\'s own things are refused; a scene\'s seconds stay', async () => {
  await asSeeded();
  const as = (method, path, body) => api(method, path, { token: 'dev-store', body });
  const other = `/api/admin/pharmacies/${OTHER}`;
  for (const [method, path, body] of [['GET', `${other}/templates`], ['PUT', `${other}/template-order`, { order: [] }], ['PUT', `${other}/content/${MORNING}`, {}], ['PUT', `${other}/content/${SALE}`, {}], ['PATCH', other, { detached: {} }], ['PATCH', other, { businessType: 'dentist', confirmServices: true }],
    ['PATCH', `/api/admin/promotions/${CLOSED}`, { master: {} }], ['DELETE', `/api/admin/promotions/${CHRISTMAS}`], ['PATCH', '/api/admin/templates/builtin-opening-hours', { html: 'x' }], ['PUT', `${at}/promotions/${MORNING}/state`, { active: false }]]) {
    assert.equal((await as(method, path, body)).status, 403, `${method} ${path}`);
  }
  const master = (await api('GET', `/api/admin/promotions/${SALE}`)).body.master.sale;
  const r = await as('PUT', `${at}/content/${SALE}`, { sale: { ...master, value: 12, s1: 60, s2: 60 } });
  assert.equal(r.status, 200);
  const plays = (await onScreen()).promotions.sale.content.sale;
  assert.deepEqual([plays.value, plays.s1, plays.s2], [12, master.s1, master.s2]);
  assert.equal((await as('PUT', `${at}/content/${SALE}`, {})).status, 200);
});

// The Retail Admin content frame: a laptop with its menu open, a tablet both ways up, and phones.
for (const width of [1210, 954, 768, 512, 390, 320]) test(`layout at ${width}px: nothing runs past the frame or overlaps; everything pressed is at least 44 px`, async () => {
  await promos(['A name long enough to run past the end of its row on every screen there is', true], ['B']);
  await older('sales-promo', 'Sale', SALE_DESIGN);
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
    for (const c of document.querySelectorAll('.ow-card .ow-foot,.tl-card :is(.tl-top,.tl-note),.pr-h,#titlebar')) {
      const parts = [...c.children].filter(seen).map((p) => [p, p.getBoundingClientRect()]);
      const own = c.getBoundingClientRect();
      parts.forEach(([a, x]) => { if (x.right > own.right + 0.5 || (!a.matches('.infowrap') && a.scrollWidth > a.clientWidth + 1)) problems.push(`${what_}: ${a.className} runs past its row`); });
      parts.forEach(([a, x], i) => parts.slice(i + 1).forEach(([b, y]) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) problems.push(`${what_}: ${a.className} overlaps ${b.className}`); }));
    }
    return problems;
  }, what);
  assert.deepEqual(await check('page'), []);
  await row(page, 'B').locator('.pf-dots').click();
  assert.deepEqual(await check('menu'), []);
  await page.keyboard.press('Escape');
  await editCard(page, 'Good morning');
  for (const sec of ['greeting', 'slots']) { await page.click(`.inh[data-sec=${sec}] .inh-act`); await flush(page); }
  assert.deepEqual(await check('Good morning'), []);
  for (const sec of ['greeting', 'slots']) { await page.click(`.inh[data-sec=${sec}] .inh-act`); await flush(page); }
  await page.click('#ovBack');
  for (const name of ["Sorry, we're closed", 'Big Brand Sale', 'Christmas']) { await editor(page, name); assert.deepEqual(await check(name), []); await toCards(page); }
  await menu(page, 'Sale', 'edit');
  assert.deepEqual(await check('Sales promo'), []);
  await close();
});

// ── Settings and the previews (REQUIREMENTS.md items 54 and 56) ─────────────────

// Stored for the location: head office's details, and an address, a state and opening hours from before 30 Dec 2026.
const NOTHING = { name: '', suburb: '', phone: '' };
/** The location with none of head office's details; `back()` puts them all back. */
async function emptied() {
  const was = (await api('GET', at)).body;
  const put = async (body) => assert.equal((await api('PUT', `${at}/details`, { body })).status, 200);
  await put(NOTHING);
  assert.equal((await api('DELETE', `${at}/logo`)).status, 200);
  return async () => put({ name: was.name, ...was.details });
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

const saves = (page, id) => page.waitForFunction((x) => (!x || /^This pharmacy · /.test(document.querySelector(`[data-saved=${x}]`).textContent)) && document.getElementById('dfState').textContent === 'No changes to save.', id);
/** The location with nothing of its own filled in. */
async function noneOfItsOwn() {
  assert.equal((await api('PUT', `${at}/details?for=previews`, { body: { ...NOTHING, primary: '', accent: '' } })).status, 200);
  assert.equal((await api('DELETE', `${at}/logo?for=previews`)).status, 200);
}

test('Settings: the business type, the notice, then the details, all optional; no address, state or opening hours', async () => {
  await noneOfItsOwn();
  const { page, close } = await open();
  await settings(page);
  assert.equal(await page.textContent('#pageTitle'), 'Settings');
  assert.deepEqual(await page.$$eval('#stSettings :is(input:not([type=file]),select,[role=note])', (l) => l.filter((e) => e.offsetParent).map((e) => e.id)), ['stNote', 'sName', 'sSuburb', 'sPhone', 'cP', 'cA']);
  assert.equal(await page.textContent('#stType'), 'Pharmacy', 'the business type, as text');
  assert.equal(await page.$eval('#stType', (e) => !!(e.compareDocumentPosition(document.getElementById('stNote')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'first');
  assert.equal(await page.isVisible('#stNote'), true, 'a notice, not a tooltip');
  assert.equal(await page.textContent('#stNote b'), 'The details below only change the previews here');
  assert.match(await page.textContent('#stNote'), /Your screens use the details held in Personalisation Hub, including your opening hours\. If something on a screen is wrong, contact your administrator\.$/);
  assert.doesNotMatch(await page.textContent('#stDetailsForm'), /Address|State|Opening hours|\*|not filled in|missing|required/i);
  assert.equal(await page.locator('#stSettings :is([required],[aria-required])').count(), 0);
  // Nothing of its own yet: head office's are what the previews show, so the form says so.
  const hq = (await api('GET', at)).body;
  assert.deepEqual(await page.$$eval('#sName,#sSuburb,#sPhone', (l) => l.map((e) => [e.value, e.placeholder])), [['', hq.name], ['', hq.details.suburb], ['', hq.details.phone]]);
  assert.deepEqual([await page.inputValue('#cP'), await page.textContent('[data-saved=suburb]'), await page.isVisible('[data-hq=primary]')], [hq.colours.primary, 'From head office', false]);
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
  await close();
});

for (const token of ['dev-store', 'dev-admin']) test(`Settings: what is saved there changes every preview on the page, never a screen or head office's record (${token})`, async () => {
  await promos(); await asSeeded(); await noneOfItsOwn();
  const image = (await api('POST', `${at}/template-images`, { body: png(90, 160) })).body.imageId;
  assert.equal((await api('POST', `${at}/templates`, { body: { name: 'Ours', design: { layout: 'image-headline', showLogo: true, images: { portrait: { imageId: image } }, text: { headline: { text: 'At ${StoreName}' }, offer: { text: 'Call ${Phone}' } } } } })).status, 201);
  const hq = (await api('GET', at)).body, live = await onScreen();
  const { page, close } = await open({ token, path: '/admin/?store=VIC-MP-004' });
  await settings(page);
  await page.fill('#sName', 'Bluff Pharmacy');
  await page.fill('#sSuburb', 'Barwon Heads');
  await page.fill('#cP', '#123456');
  await page.click('#dfSave');
  await saves(page, 'primary');
  await page.setInputFiles('#logoIn', { name: 'logo.png', mimeType: 'image/png', buffer: png(40, 20) });
  await saves(page, 'logo');
  const logo = await page.getAttribute('#logoPrev img', 'src');
  assert.notEqual(logo, hq.logo && hq.logo.url);
  const check = async () => {
    await toCards(page);
    for (let i = 0; i < await page.locator('.st-card').count(); i++) {
      const s = stage(page, i);
      await s.scrollIntoViewIfNeeded();
      await page.waitForFunction((k) => document.querySelectorAll('.st-card .tl-stage')[k].querySelector('.screen'), i);
      if (i > 3) continue; // the day templates have no branding: their copy is below
      assert.equal(await s.locator('.screen').evaluate((e) => e.style.getPropertyValue('--s-p')), '#123456', `card ${i}`);
      assert.equal(await s.locator('.s-logo img').getAttribute('src'), logo, `card ${i}`);
    }
    assert.match(await stage(page).textContent(), /Good morning,Barwon Heads/);
    assert.match(await stCard(page, 'Christmas').locator('.tl-stage').textContent(), /Barwon Heads.*Bluff Pharmacy/s);
    await row(page, 'Ours').scrollIntoViewIfNeeded();
    await page.waitForFunction((name) => [...document.querySelectorAll('.ow-card .tl-stage')].some((s) => s.textContent.includes(name)), 'At Bluff Pharmacy');
    assert.match(await row(page, 'Ours').locator('.tl-stage').textContent(), new RegExp(`Call ${hq.details.phone}`), 'the phone is head office\'s');
    await editor(page, 'Good morning');
    await page.waitForFunction(() => document.getElementById('screen').style.getPropertyValue('--s-p') === '#123456');
    assert.deepEqual(await onScreen(), live, 'not even published again');
    const now = (await api('GET', at)).body;
    for (const k of ['name', 'colours', 'logo', 'details', 'saved']) assert.deepEqual(now[k], hq[k], `head office's ${k}`);
  };
  await check();
  await page.reload();
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.view === 'store');
  await page.waitForSelector('.st-card');
  await settings(page);
  assert.deepEqual([await page.inputValue('#sName'), await page.inputValue('#cP')], ['Bluff Pharmacy', '#123456']);
  await check();
  // The real screen.
  const screen = await page.context().newPage();
  await screen.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-004&promo=morning`);
  await screen.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  assert.equal(await screen.$eval('#screen', (e) => e.style.getPropertyValue('--s-p')), hq.colours.primary);
  assert.doesNotMatch(await screen.innerHTML('#screen'), /Barwon|Bluff/);
  await screen.close();
  await close();
  await noneOfItsOwn(); await promos();
});

test('Settings: a detail that is cleared shows head office\'s again, or its token where there is none; a colour and the logo too', async () => {
  await promos(); await asSeeded(); await noneOfItsOwn();
  const hq = (await api('GET', at)).body;
  const { page, close } = await open();
  await settings(page);
  await page.fill('#sSuburb', 'Barwon Heads');
  await page.fill('#cP', '#123456');
  await page.click('#dfSave');
  await saves(page, 'suburb');
  await page.setInputFiles('#logoIn', { name: 'logo.png', mimeType: 'image/png', buffer: png(40, 20) });
  await saves(page, 'logo');

  // Head office changes one while Settings is open: it shows when the page is looked at again, and what is typed stays.
  await page.fill('#sPhone', '03 5254 9999');
  assert.equal((await api('PUT', `${at}/details`, { body: { name: 'Renamed Pharmacy', suburb: 'Head Office Town' } })).status, 200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.getElementById('sName').placeholder === 'Renamed Pharmacy');
  assert.deepEqual([await page.inputValue('#sPhone'), await page.inputValue('#sSuburb')], ['03 5254 9999', 'Barwon Heads']);
  await page.click('#dfCancel');

  await page.fill('#sSuburb', '');
  await page.click('[data-hq=primary]');
  assert.equal(await page.inputValue('#cP'), hq.colours.primary);
  await page.click('#dfSave');
  await saves(page);
  assert.equal(await page.isVisible('[data-hq=primary]'), false);
  await page.click('#logoRm');
  await page.waitForFunction(() => document.getElementById('logoRm').hidden);
  assert.deepEqual(Object.keys((await api('GET', at)).body.preview), ['saved']);
  await toCards(page);
  await page.waitForFunction(() => document.querySelector('.st-card .tl-stage').textContent.includes('Good morning,Head Office Town'));
  assert.equal(await stage(page).locator('.screen').evaluate((e) => e.style.getPropertyValue('--s-p')), hq.colours.primary);
  // None on either side: the word as written.
  assert.equal((await api('PUT', `${at}/details`, { body: { suburb: '' } })).status, 200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.querySelector('.st-card .tl-stage').textContent.includes('Good morning,${Suburb}'));
  assert.equal((await api('PUT', `${at}/details`, { body: { name: hq.name, ...hq.details } })).status, 200);
  await close();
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
      await page.locator(icon).evaluate((e) => e.scrollIntoView({ block: 'center' })); // clear of the bar at the foot of the form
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
    await opens('#ovInfo .ms', 'ovTip', /^Everything here is optional/);
    await opens('.st-type .infowrap .ms', 'stTypeTip', /^Set by head office\. It decides which templates and services you see\. Contact your administrator to change it\.$/);
    await opens('#stDetailsForm .f-h .ms', 'logoTip', /transparent PNG/);
    assert.equal(await page.locator('#stSettings .ms[title]').count(), 0, 'no help that only a mouse can read');
    await close();
  }
});
