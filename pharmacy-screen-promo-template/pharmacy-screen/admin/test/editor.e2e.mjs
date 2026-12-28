// End-to-end tests for the admin editor: the real page in Chromium against the real config API and PH API
// proxy (in memory, admin/tools/dev-server.mjs, loaded with the seed). No network, no cloud.
//
//   cd pharmacy-screen-promo-template/pharmacy-screen/admin && npm test
//
// Covers the ticket's test steps: the prototype's interactions, server persistence (another admin sees an
// edit after a reload), non-admins refused, and the PH API token never shown back.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer, DEV_DEVICES } from '../tools/dev-server.mjs';
import * as M from '../js/model.js';
import fs from 'node:fs';
const CAMPAIGN_DEVICES = JSON.parse(fs.readFileSync(new URL('../../fixtures/campaign-data.json', import.meta.url), 'utf8')).devices;

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { createLegacyWrites } = require('../../config-api/test/legacy-writes.js');
// Download MP4's file-name rule, the one the server uses.
const { slug: videoSlug } = require('../../config-api/src/video/format.js');

let dev, browser;
const TOKEN = 'e2e-' + Math.random().toString(36).slice(2) + 'ABCDEFGH' + 'QRST';

before(async () => {
  dev = await startDevServer({ quiet: true });
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (dev) await dev.close();
});

// An administrator lands on Templates (library.e2e.mjs), and with ?store= on the store's page (store-page.e2e.mjs). These
// tests are about the editor on a location, so they click through to it: Templates → Settings (the location last picked,
// else the first) → Back to editing; or Morning's Edit.
async function toEditor(page) {
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  if (await page.evaluate(() => window.pharmacyAdmin.view) === 'store') {
    const card = page.locator('.st-card', { has: page.locator('h3:text-is("Morning")') });
    await card.locator('.pf-dots').click();
    await card.locator('[data-act=edit]').click();
  } else {
    await page.click('#tlSet');
    await page.waitForFunction(() => !!window.pharmacyAdmin.state.cur && !document.getElementById('settingsView').hidden, null, { timeout: 20000 });
    await page.click('#setBtn');
  }
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur, null, { timeout: 20000 });
}

// date: pin the browser's date.
// The editor opens on its first tab, Sales Promos; most tests here work on Morning, so open() selects it unless told
// to stay (stay: true), and says which tab was selected when the editor opened (firstTab).
async function open(token = 'dev-admin', { viewport = { width: 1400, height: 1000 }, path = '/admin/', date, stay = false } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  if (date) await page.clock.setFixedTime(new Date(date));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  let firstTab = null;
  if (token === 'dev-admin') {
    await toEditor(page);
    firstTab = await page.$eval('#dpTabs [aria-selected="true"]', (b) => b.dataset.dp).catch(() => null);
    if (!stay && firstTab === 'seed-promotion-sale') await page.click('#dpTabs button:has-text("Morning")');
  }
  return { ctx, page, errors, firstTab };
}
// Beaumaris's special hours (the mock data) start on 24 Dec 2026: none within 90 days of 1 Jun 2026.
const NO_SPECIAL_DATE = '2026-06-01T02:00:00Z';
async function deviceOf(id) { return (await api('GET', `/api/admin/pharmacies/${id}`)).body.device; }
const settle = (page) => page.evaluate(async () => { await window.pharmacyAdmin.flush(); for (let i = 0; i < 100 && window.pharmacyAdmin.pending(); i++) await new Promise((r) => setTimeout(r, 50)); });
const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null), text: '' };
};
const detachedOf = (rec) => rec.detached;
// Pick in Promo preview, and wait until the editor holds the record that answers: until then it still shows the one
// before, which a wait on the store code alone would take for the new one when it is the same store.
async function pickPh(page, value) {
  await page.evaluate(() => { window.__was = window.pharmacyAdmin.state.cur; });
  await page.selectOption('#pvSel', value);
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur !== window.__was);
}
const headline = (page) => page.$eval('#screen .s-head h2', (e) => e.textContent);
// The seeded promotions have a master template (Beaumaris's content), so a pharmacy inherits every section.
// Tests that edit a pharmacy's own copy first set the selected promotion's sections to be managed separately.
const own = async (page) => {
  for (let i = 0; i < 8; i++) {
    const b = await page.$('#dpBody .inh-act[data-own="0"]:not([disabled])');
    if (!b) return;
    await b.click();
    await settle(page);
  }
};

test('loads the pharmacies, promotions and a live preview from the server', async () => {
  const { ctx, page, errors, firstTab } = await open();
  // Sales Promos is the first tab, and the one selected when the editor opens.
  assert.equal(firstTab, 'seed-promotion-sale');
  const opts = await page.$$eval('#storeSel option', (o) => o.map((x) => x.textContent));
  assert.equal(opts.length, 5);
  assert.match(opts[0], /Beaumaris Pharmacy · VIC-MP-001/);
  // Promo preview offers the master template first, then the same pharmacies.
  assert.deepEqual(await page.$$eval('#pvSel option', (o) => o.map((x) => x.textContent)), ['Master template', 'Master template · Dentist', 'Master template · Medical centre', ...opts]);
  assert.deepEqual(await page.$$eval('#dpTabs button', (b) => b.map((x) => x.textContent.replace(/^(sell|campaign|schedule|celebration)/, ''))), ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Christmas', "New Year's", 'Australia Day', "Valentine's Day", 'Easter', 'Anzac Day']);
  assert.equal(await page.$$eval('#tl button', (b) => b.length), 5);
  await page.click('#playBtn'); // pause
  await page.click('#tl button[data-i="0"]');
  assert.match(await headline(page), /^Good morning/);
  // Head office's editor says nothing about active, schedules or making templates (REQUIREMENTS.md item 51). The open
  // location's own local promos, in Your templates, do have a state (item 50).
  assert.equal(await page.$('#contentView [role=switch]:not(#ownCard *)'), null);
  assert.doesNotMatch(await page.evaluate(() => { const v = document.getElementById('contentView'), own = document.getElementById('ownCard').innerText; return v.innerText.replace(own, ''); }), /\bactive\b|\bschedules\b|annual|new promotion/i);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('edits are saved to the server and another admin sees them after a reload', async () => {
  const a = await open();
  await own(a.page);
  await a.page.click('#setBtn'); // pharmacy details are in Settings
  await a.page.fill('#sName', 'Beaumaris Pharmacy Plus');
  await a.page.click('#setBtn');
  await a.page.fill('#dit', 'Four reasons to walk in');
  await settle(a.page);
  assert.match(await a.page.textContent('#saveState'), /All changes saved/);
  const rec = await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001');
  assert.equal(rec.body.name, 'Beaumaris Pharmacy Plus');
  assert.equal(rec.body.content['seed-promotion-morning'].introTitle, 'Four reasons to walk in');
  // published config for the screens follows
  const pub = await api('GET', '/api/screens/VIC-MP-001?promo=morning', { token: '' });
  assert.equal(pub.body.promotions.morning.content.introTitle, 'Four reasons to walk in');
  // a different admin, fresh browser context (no shared storage)
  const b = await open();
  assert.equal(await b.page.inputValue('#sName'), 'Beaumaris Pharmacy Plus');
  assert.equal(await b.page.inputValue('#dit'), 'Four reasons to walk in');
  // nothing kept in browser storage but view preferences
  const keys = await b.page.evaluate(() => Object.keys(localStorage));
  assert.ok(keys.every((k) => /^ps-admin-(orient|pharmacy)/.test(k)), keys.join(','));
  await a.ctx.close(); await b.ctx.close();
});

test('a non-admin cannot open the editor or call write endpoints', async () => {
  const { ctx, page } = await open('dev-viewer');
  await page.waitForSelector('#gateBlocked:not([hidden])');
  assert.match(await page.textContent('#gateTitle'), /Admin role required/);
  assert.equal(await page.isHidden('#app'), true);
  await ctx.close();
  for (const [m, p, body] of [['POST', '/api/admin/pharmacies', { storeCode: 'X-1', name: 'x', colours: { primary: '#000000', accent: '#ffffff' } }], ['PATCH', '/api/admin/promotions/seed-promotion-morning', { name: 'x' }], ['PUT', '/api/settings/ph-api', { token: 'abcdefgh1234' }], ['DELETE', '/api/admin/pharmacies/seed-pharmacy-aspendale']]) {
    assert.equal((await api(m, p, { token: 'dev-viewer', body })).status, 403, `${m} ${p}`);
    assert.equal((await api(m, p, { token: 'nobody', body })).status, 401, `${m} ${p}`);
  }
});

test('the PH API token is write-only: saved encrypted, shown only as its last 4', async () => {
  const { ctx, page } = await open();
  await page.click('#setBtn');
  assert.equal(await page.isHidden('#pvSel'), true); // only "Back to editing" in the toolbar
  assert.match(await page.textContent('#setBtn'), /Back to editing/);
  await page.waitForSelector('#apiState:has-text("No token saved")');
  await page.fill('#apiBase', 'https://ph.example.com');
  await page.fill('#apiTok', TOKEN);
  await page.click('#apiSave');
  await page.waitForSelector('#apiState:has-text("••••QRST")');
  assert.equal(await page.inputValue('#apiTok'), '');
  assert.equal(await page.isVisible('#apiRm'), true);
  await page.reload();
  await toEditor(page);
  await page.click('#setBtn');
  await page.waitForSelector('#apiState:has-text("••••QRST")');
  assert.equal(await page.inputValue('#apiTok'), '');
  assert.ok(!(await page.content()).includes(TOKEN.slice(0, -4)), 'token not in the page');
  const got = await api('GET', '/api/settings/ph-api');
  assert.ok(!JSON.stringify(got.body).includes(TOKEN.slice(0, -4)), 'token not returned by the API');
  assert.ok(!JSON.stringify(dev.phSettings.raw()).includes(TOKEN), 'token not stored in plain text');
  assert.deepEqual(got.body.settings.baseUrls, ['https://ph.example.com']);
  // the screens' Location API calls go through the proxy, which adds the saved token
  assert.equal((await api('GET', '/api/device/DEVICE-VIC-MP-001/campaign_data', { token: '' })).status, 200);
  assert.ok(dev.upstreamCalls.length && dev.upstreamCalls.every((c) => c.key === TOKEN), 'the proxy adds the saved token');
  await ctx.close();
});

test('Settings holds the pharmacies, their details and branding, and the API; promotions has only a Promo preview drop-down', async () => {
  const { ctx, page, errors } = await open();
  // promotions page: no pharmacy details, branding or pharmacy management, just the Promo preview drop-down
  for (const id of ['#detailsCard', '#brandingCard', '#pharmaciesCard', '#addBtn', '#delBtn', '#sName', '#cP', '#logoBtn']) assert.equal(await page.isHidden(id), true, id);
  assert.equal(await page.isVisible('#pvSel'), true);
  assert.match(await page.textContent('#toolbar'), /Promo preview/);
  const pv = await page.$$eval('#pvSel option', (o) => o.map((x) => x.value));
  assert.deepEqual(pv, ['__master', '__master:dentist', '__master:medical-centre', ...(await page.$$eval('#storeSel option', (o) => o.map((x) => x.value)))]);
  assert.equal(pv.length, 8);
  // picking a pharmacy in Promo preview switches the content and the preview
  await pickPh(page, 'seed-pharmacy-vic-mp-003');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-004');
  assert.equal(await page.inputValue('#storeSel'), 'seed-pharmacy-vic-mp-003');
  // The pill says whose opening hours the preview uses. It sits under the preview, directly to the right of Pause on the
  // controls row (nothing about it above the preview any more), and always shows in full; the scene time is on its
  // own line under the scene bar. Its info tooltip says each screen uses its store's actual hours for the day and
  // time the promotion plays, opens above the row on hover and keyboard focus, and is not clipped.
  // VIC-MP-004 has a Screen device ID and the PH API token is saved (an earlier test), so the preview has its live
  // store data and the pill says so (Settings → Screen device ID).
  await page.waitForFunction(() => document.getElementById('pvData').textContent === 'Live opening hours');
  const pvRow = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const p = document.getElementById('pvData'), row = p.parentElement, b = p.getBoundingClientRect(), play = r('#playBtn');
    return { cls: row.className, kids: [...row.children].map((e) => e.id || e.className), parent: row.parentElement.className,
      afterPlay: row.previousElementSibling && row.previousElementSibling.id, cut: p.scrollWidth > p.clientWidth, h: b.height, top: b.top,
      left: b.left, playRight: play.right, centre: (b.top + b.bottom) / 2, playCentre: (play.top + play.bottom) / 2,
      stageBottom: r('#stage').bottom, tlBottom: r('#tl').bottom, timeTop: r('#tlTime').top, timeBottom: r('#tlTime').bottom, controlsTop: r('.controls').top,
      tabsNext: document.getElementById('orTabs').nextElementSibling.id, timeInControls: !!document.querySelector('.controls #tlTime') };
  });
  assert.equal(pvRow.cls, 'pvnote', JSON.stringify(pvRow));
  assert.deepEqual(pvRow.kids, ['pvData', 'infowrap'], 'the label holds only the pill and its info icon');
  assert.equal(pvRow.parent, 'controls', 'on the controls row under the preview');
  assert.equal(pvRow.afterPlay, 'playBtn', 'directly to the right of Pause');
  assert.equal(pvRow.tabsNext, 'stage', 'nothing between the Portrait/Landscape tabs and the preview');
  assert.ok(pvRow.top >= pvRow.stageBottom && pvRow.left > pvRow.playRight && Math.abs(pvRow.centre - pvRow.playCentre) <= 1, `below the screen, right of Pause, same row: ${JSON.stringify(pvRow)}`);
  assert.equal(pvRow.cut, false, 'the label is not cut off');
  assert.equal(pvRow.timeInControls, false, 'the scene time is not on the controls row');
  assert.ok(pvRow.timeTop >= pvRow.tlBottom - 0.5 && pvRow.timeBottom <= pvRow.controlsTop, `scene time under the scene bar: ${JSON.stringify(pvRow)}`);
  // In the narrowest preview column (240px, a tablet-sized frame), Pause shows as its icon alone and the label still
  // shares its line and shows in full.
  const pvNarrow = await page.evaluate(async () => {
    const pv = document.querySelector('.pv'), row = document.querySelector('.controls'), p = document.getElementById('pvData'), play = document.getElementById('playBtn');
    pv.style.width = '240px';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const b = p.getBoundingClientRect(), pb = play.getBoundingClientRect(), i = document.getElementById('pvInfo').getBoundingClientRect();
    const d = document.getElementById('dlBtn').getBoundingClientRect();
    const out = { h: b.height, cut: p.scrollWidth > p.clientWidth, inside: i.right <= d.left + 0.5 && d.right <= row.getBoundingClientRect().right + 0.5, dlSameLine: Math.abs((d.top + d.bottom) / 2 - (pb.top + pb.bottom) / 2) <= 1, sameLine: Math.abs((b.top + b.bottom) / 2 - (pb.top + pb.bottom) / 2) <= 1, overlap: b.left < pb.right, text: p.innerText.replace(/\s+/g, ' '), playName: play.textContent.replace('pause', '').trim(), playW: pb.width };
    pv.style.width = '';
    return out;
  });
  assert.ok(Math.abs(pvNarrow.h - pvRow.h) < 1, `one line when narrow: ${JSON.stringify(pvNarrow)} vs ${pvRow.h}`);
  assert.equal(pvNarrow.cut, false);
  assert.equal(pvNarrow.inside, true, `Download MP4 fits after the label, inside the row: ${JSON.stringify(pvNarrow)}`);
  assert.equal(pvNarrow.dlSameLine, true, JSON.stringify(pvNarrow));
  assert.equal(pvNarrow.sameLine, true, JSON.stringify(pvNarrow));
  assert.equal(pvNarrow.overlap, false, JSON.stringify(pvNarrow));
  assert.equal(pvNarrow.text, 'Live opening hours');
  assert.ok(['Pause', 'Play'].includes(pvNarrow.playName) && pvNarrow.playW < 60, `Pause as its icon, named for screen readers: ${JSON.stringify(pvNarrow)}`);
  assert.match(await page.textContent('#pvTip'), /^Read from Personalisation Hub for Ocean Grove Terrace Pharmacy at \d{1,2}:\d{2} [ap]m\. The preview shows its own opening hours, suburb, store name and logo, as its screens do\.$/);
  await page.hover('#pvInfo');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('pvTip')).opacity === '1');
  const pvTip = await page.$eval('#pvTip', (e) => { const r = e.getBoundingClientRect(), c = e.closest('.controls').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, cl: c.left, cr: c.right, ct: c.top, h: r.height }; });
  assert.ok(pvTip.l >= pvTip.cl - 0.5 && pvTip.r <= pvTip.cr + 0.5 && pvTip.b <= pvTip.ct && pvTip.t >= 0 && pvTip.h > 40, JSON.stringify(pvTip));
  await page.mouse.move(0, 0);
  await page.focus('#playBtn');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pvInfo');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('pvTip')).opacity === '1');
  await page.evaluate(() => document.activeElement.blur());
  // Settings: pharmacies, details, branding and the PH API; the store record section is gone
  await page.click('#setBtn');
  for (const id of ['#pharmaciesCard', '#addBtn', '#detailsCard', '#sDev', '#brandingCard', '#cP', '#cA', '#logoBtn', '#apiBase']) assert.equal(await page.isVisible(id), true, id);
  // Its Screen device ID is verified: the name and store code come from Personalisation Hub, read-only, no inputs.
  await page.waitForSelector('#sDevSum');
  assert.equal(await page.textContent('#sDevSum'), 'Ocean Grove Terrace Pharmacy · VIC-MP-004 · Ocean Grove');
  for (const id of ['#sName', '#sCode']) assert.equal(await page.isVisible(id), false, id);
  assert.equal(await page.inputValue('#sCode'), 'VIC-MP-004');
  assert.equal((await page.$$('#devId, #devGo, #recBody')).length, 0);
  assert.doesNotMatch(await page.textContent('#settingsView'), /Store record/);
  // picking a pharmacy in Settings moves Promo preview with it
  await page.selectOption('#storeSel', 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  assert.equal(await page.inputValue('#pvSel'), 'seed-pharmacy-vic-mp-001');
  await page.click('#setBtn');
  assert.equal(await page.isVisible('#dpTabs'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Settings → Tokens: lists the tokens the pharmacy uses (master included); a value set by hand shows and is published', async () => {
  // Tokens set by hand are for a pharmacy without a verified Screen device ID (with one, PH's values are not
  // editable: see the Screen device ID tests). Its device is put back at the end.
  const device = await deviceOf('seed-pharmacy-vic-mp-001');
  assert.equal((await api('PATCH', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001', { body: { device: '' } })).status, 200);
  const { ctx, page, errors } = await open();
  await pickPh(page, 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#setBtn');
  assert.equal(await page.isVisible('#tokensCard'), true);
  const names = await page.$$eval('#tokList input[data-token]', (l) => l.map((e) => e.dataset.token));
  assert.ok(names.includes('Suburb'), `Suburb in ${names}`);
  // ${StoreName} is the Pharmacy name field (its token shown beside the label); today's hours are filled live.
  for (const n of ['StoreName', 'CloseTime', 'OpenTime']) assert.ok(!names.includes(n), `${n} not in ${names}`);
  assert.equal((await page.textContent('#detailsCard label:has(#sName) > span')).trim(), 'Pharmacy name * ${StoreName}');
  assert.equal(await page.textContent('#sNameTok'), '${StoreName}');
  assert.ok(!names.some((n) => ['Headline', 'Logo', 'Content', 'Footer'].includes(n)), 'layout slots are not listed');
  // A pharmacy with live store data shows its Personalisation Hub suburb as the placeholder; else where it comes from.
  assert.equal(await page.getAttribute('#tokList input[data-token="Suburb"]', 'placeholder'), (await page.textContent('#pvData')) === 'Live opening hours' ? 'Beaumaris (from Personalisation Hub)' : 'Suburb from store details');
  assert.match(await page.textContent('#tokList'), /Used in Morning/);
  // A value set by hand wins over the store's suburb, in the preview as on the screens.
  assert.doesNotMatch(await headline(page), /Testville/);
  await page.fill('#tokList input[data-token="Suburb"]', 'Testville');
  await page.waitForFunction(() => /Testville/.test(document.querySelector('#screen .s-head h2').textContent));
  await settle(page);
  assert.deepEqual((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.tokens, { Suburb: 'Testville' });
  assert.deepEqual((await api('GET', '/api/screens/VIC-MP-001', { token: null })).body.tokens, { Suburb: 'Testville' });
  // Kept after a reload; clearing it shows the store's data again and removes it from the record.
  await page.reload();
  await toEditor(page);
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#setBtn');
  assert.equal(await page.inputValue('#tokList input[data-token="Suburb"]'), 'Testville');
  await page.fill('#tokList input[data-token="Suburb"]', '');
  await settle(page);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.tokens, undefined);
  // A token used only in a custom template renders from the value set by hand; ${StoreName} in copy is always the
  // pharmacy name, even with a value stored for it before it stopped being settable.
  const html = await page.evaluate(async () => {
    const R = await import('/js/render.js');
    const el = document.createElement('div'); el.id = 'tokTest'; el.className = 'screen'; document.body.append(el);
    const cfg = { promotions: [{ id: 'x', promoId: 'x', template: 'c1' }], templates: [{ id: 'c1', base: 'scenes', html: '<div class="s-head">${Headline}</div><p class="w">${Website}</p><div class="s-body">${Content}</div>' }],
      pharmacies: [{ storeCode: 'T1', name: 'Own Name', brand: { p: '#0f1050', a: '#5ee6b0' }, tokens: { Website: 'mi.example', StoreName: 'Set Name' },
        content: { x: { greeting: 'Hi', introTitle: 'From ${StoreName}', introSub: 'Visit ${Website}', slots: [], close: { title: 'Bye' } } } }] };
    const store = R.storeModel({ data: { store_location: { store_code: 'T1' } } }, cfg);
    R.renderScene(el, { store, play: R.resolvePromotion(cfg, store, 'x'), orientation: 'portrait', scene: 0 });
    const out = el.innerHTML; el.remove(); return out;
  });
  assert.match(html, /<p class="w">mi\.example<\/p>/);
  assert.match(html, /From Own Name/);
  assert.doesNotMatch(html, /Set Name/);
  assert.match(html, /Visit mi\.example/);
  assert.deepEqual(errors, []);
  await ctx.close();
  assert.equal((await api('PATCH', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001', { body: { device } })).status, 200);
});

test('a template head office added: its name and design can be changed, its code can\'t', async () => {
  const made = (await api('POST', '/api/admin/promotions', { body: { name: 'Weekend', promoId: 'weekend', templateId: 'builtin-promotion-scenes' } })).body;
  const { ctx, page } = await open();
  await page.click('#dpTabs button:has-text("Weekend")');
  assert.equal(await page.textContent('#pmUrl'), 'promo=weekend');
  assert.equal(await page.$eval('#pmToken', (e) => e.readOnly), true);
  assert.deepEqual(await page.$$eval('#pmTpl option', (o) => o.map((x) => x.textContent)), ['Promotion scenes', 'Opening hours'], 'the built-in designs have their own templates');
  await page.fill('#pmName', 'Saturday and Sunday');
  await settle(page);
  const p = (await api('GET', `/api/admin/promotions/${made.id}`)).body;
  assert.deepEqual([p.name, p.promoId], ['Saturday and Sunday', 'weekend']);
  assert.match(await page.textContent('#cpTip'), /promo=weekend$/);
  await ctx.close();
  assert.equal((await api('DELETE', `/api/admin/promotions/${made.id}`)).status, 200);
});

test('templates: built-ins read-only, clone, edit HTML with token chips, unsafe HTML refused, delete falls back', async () => {
  const { ctx, page } = await open();
  await page.click('#dpTabs button:has-text("Afternoon")');
  await page.click('#pmHtml');
  assert.equal(await page.isVisible('#tmLock'), true);
  assert.equal(await page.isDisabled('#tmName'), true);
  await page.click('#tmClone');
  await page.waitForFunction(() => !document.getElementById('tmName').disabled);
  assert.equal(await page.inputValue('#tmName'), 'Promotion scenes copy');
  await page.fill('#tmName', 'Afternoon layout');
  await page.click('#hdTabs button[data-t="html"]');
  assert.ok(await page.$$eval('#hdTokens button', (b) => b.some((x) => x.textContent === '${Headline}')));
  await page.click('#hdTabs button[data-t="css"]');
  await page.fill('#hdCss', '.s-head h2{letter-spacing:.02em}');
  await settle(page);
  let t = (await api('GET', '/api/admin/templates')).body.find((x) => x.name === 'Afternoon layout');
  assert.ok(t, 'custom template saved');
  assert.equal(t.css, '.s-head h2{letter-spacing:.02em}');
  const promo = (await api('GET', '/api/admin/promotions/seed-promotion-afternoon')).body;
  assert.equal(promo.templateId, t.id);
  await page.click('#hdTabs button[data-t="html"]');
  await page.click('#hdTokens button[data-t="Footer"]');
  assert.match(await page.inputValue('#hdHtml'), /\$\{Footer\}/);
  await page.fill('#hdHtml', '<div class="s-head">${Headline}</div><script>alert(1)</script>');
  await settle(page);
  await page.waitForSelector('#hdErr:not([hidden])');
  assert.match(await page.textContent('#hdErr'), /script/);
  await page.click('#hdReset');
  assert.match(await page.inputValue('#hdHtml'), /class="s-top"/);
  await settle(page);
  await page.click('#tmDel');
  await page.click('#tmDel');
  await page.waitForFunction(() => document.getElementById('tmName').disabled);
  assert.equal(await page.inputValue('#tmName'), 'Promotion scenes');
  assert.equal((await api('GET', '/api/admin/promotions/seed-promotion-afternoon')).body.templateId, 'builtin-promotion-scenes');
  await page.click('#hdDone');
  await ctx.close();
});

test('a day template: its own tab, copy and seconds, no dates and no settings; every one previews its own design in a 7 s loop', async () => {
  const { ctx, page, errors } = await open('dev-admin', { date: '2026-07-01T12:00:00' });
  await page.click('#dpTabs button:has-text("Christmas")');
  await own(page);
  await page.click('#playBtn'); // pause
  await page.waitForFunction(() => document.querySelector('#screen .occ.occ-christmas'));
  // Built in, like Sales Promos: no name, promo ID, template, schedule or delete; and nothing that picks a date.
  assert.equal(await page.isHidden('#promoMeta'), true);
  assert.equal(await page.$$eval('#dpBody select', (e) => e.length), 0);
  assert.doesNotMatch(await page.textContent('#dpBody'), /Every year|Dates|display|Copy from master/);
  // Christmas: two beats, each a card of its lines; the preview draws the standalone design (no brand panel).
  assert.deepEqual(await page.$$eval('#tl button .lb', (b) => b.map((x) => x.textContent)), ['1Beat 1', '2Beat 2']);
  assert.equal(await page.textContent('#loopLen'), 'Loop 7s');
  await page.waitForFunction(() => document.getElementById('pbSecs').textContent === '8s');
  // Each Main line and each Small line has its "+ Add token" menu (aria-label "Add token") on its label row, and
  // its "Tokens used" row under it.
  assert.deepEqual(await page.$$eval('#occList .slot [aria-label], #occList .slot input', (e) => e.map((x) => x.getAttribute('aria-label') || (x.labels && x.labels[0] ? x.labels[0].textContent : x.closest('label').querySelector('span').textContent))), ['Seconds on screen', 'Add token', 'Main line', 'Tokens used', 'Seconds on screen', 'Add token', 'Small line above', 'Tokens used', 'Add token', 'Main line', 'Tokens used']);
  // Each beat has its own seconds on screen: the loop, the timeline and the playback duration follow, and the playing
  // preview runs the beats on keyframes of that length.
  assert.deepEqual(await page.$$eval('#occList input[type=number]', (e) => e.map((x) => x.value)), ['3', '4']);
  await page.fill('#o0dur', '8');
  assert.equal(await page.textContent('#loopLen'), 'Loop 12s');
  await page.waitForFunction(() => document.getElementById('pbSecs').textContent === '13s');
  assert.match(await page.getAttribute('#tl button[data-i="0"]', 'title'), /· 8s$/);
  await page.click('#playBtn'); // play
  await page.waitForFunction(() => { const b = document.querySelector('#screen .occ-christmas:not(.hold) .b1'); return b && getComputedStyle(b).animationDuration === '12s' && /^occT8_4B1$/.test(getComputedStyle(b).animationName); });
  await page.click('#playBtn'); // pause
  await settle(page);
  assert.equal((await api('GET', '/api/screens/VIC-MP-001', { token: null })).body.promotions.christmas.content.beats[0].dur, 8);
  await page.fill('#o0dur', '3');
  assert.equal(await page.textContent('#loopLen'), 'Loop 7s');
  await page.click('#tl button[data-i="1"]');
  await page.waitForFunction(() => document.querySelector('#screen .occ.occ-christmas.hold .b2.on'));
  assert.equal(await page.$$eval('#screen .s-top, #screen .s-logo, #screen .s-foot', (e) => e.length), 0);
  // ${StoreName} is the store name Personalisation Hub returns for the pharmacy's screen device, as on its screens
  // (the preview reads it live); the pharmacy's name as saved only without live store data.
  const name = await page.evaluate(() => { const ph = window.pharmacyAdmin.state.cur; return document.getElementById('pvData').textContent === 'Live opening hours' ? 'Beaumaris Pharmacy' : ph.name; });
  assert.equal(await page.$eval('#screen .b2 .sub', (e) => e.textContent), `from the whole ${name} team`);
  assert.equal(await page.$eval('#screen .b2 .kicker', (e) => e.textContent), 'With warm wishes');
  // Edit Christmas's second beat, then Easter's: two separate templates.
  await page.fill('#o1text', 'from all of us at ${StoreName}');
  await page.waitForFunction(() => /from all of us at/.test(document.querySelector('#screen .b2 .sub').textContent));
  await page.click('#dpTabs button:has-text("Easter")');
  await own(page);
  await page.click('#tl button[data-i="0"]');
  await page.waitForFunction(() => document.querySelector('#screen .occ.occ-easter .b1.on') && /Happy Easter/.test(document.querySelector('#screen .b1.on').textContent));
  assert.deepEqual(await page.$$eval('#tl button .lb', (b) => b.map((x) => x.textContent)), ['1Beat 1', '2Beat 2', '3Beat 3']);
  await page.fill('#o1text', 'Have a safe long weekend, everyone');
  await settle(page);
  const screen = (await api('GET', '/api/screens/VIC-MP-001', { token: null })).body.promotions;
  assert.equal(screen.easter.content.beats[1].text, 'Have a safe long weekend, everyone');
  assert.equal(screen.christmas.content.beats[1].text, 'from all of us at ${StoreName}');
  assert.equal((await api('GET', '/api/screens/VIC-MP-002', { token: null })).body.promotions.easter.content.beats[1].text, 'Wishing you a restful long weekend', 'other stores are not touched');
  // Every one previews its own design, in both orientations, and shows its seeded seconds: a 7 s loop.
  for (const o of ['christmas', 'new-years', 'australia-day', 'valentines-day', 'easter', 'anzac-day']) {
    await page.click(`#dpTabs button[data-dp="seed-promotion-${o}"]`);
    await page.waitForFunction((d) => document.querySelector('#screen .occ.occ-' + d), { christmas: 'christmas', 'new-years': 'newyear', 'australia-day': 'ausday', 'valentines-day': 'valentine', easter: 'easter', 'anzac-day': 'anzac' }[o]);
    const secs = { christmas: ['3', '4'], 'new-years': ['2', '2', '3'], 'australia-day': ['2', '2', '3'], 'valentines-day': ['3', '2', '2'], easter: ['2', '3', '2'], 'anzac-day': ['3', '2', '2'] }[o];
    await page.waitForFunction((n) => document.querySelectorAll('#occList input[type=number]').length === n, secs.length);
    assert.deepEqual(await page.$$eval('#occList input[type=number]', (e) => e.map((x) => x.value)), secs, `${o}: seconds per beat`);
    assert.equal(await page.textContent('#loopLen'), 'Loop 7s', `${o}: loop`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('scenes: add from the whole service library, reorder, durations, delete', async () => {
  const { ctx, page } = await open();
  await pickPh(page, 'seed-pharmacy-edithvale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-003');
  await page.click('#dpTabs button:has-text("Morning")');
  await own(page);
  const before = await page.$$eval('#slotList .slot', (s) => s.length);
  await page.click('#addSlot');
  // every pharmacy service in the library, for every pharmacy: no "offered by" filter or labels
  const services = (await api('GET', '/api/admin/services')).body.filter((s) => s.businessType === 'pharmacy');
  assert.equal(services.length, 28);
  assert.ok(services.some((s) => !s.offeredBy.includes('VIC-MP-003')));
  assert.equal(await page.$$eval('#svcList .svc', (b) => b.length), services.length);
  assert.equal(await page.$('#svcMine'), null);
  assert.equal(await page.locator('#svcList', { hasText: 'SKU' }).count(), 0, 'no SKUs in the picker');
  assert.doesNotMatch(await page.textContent('#svcPick'), /offered by/i);
  await page.fill('#svcQ', 'first aid');
  await page.click('#svcList .svc');
  assert.equal(await page.$$eval('#slotList .slot', (s) => s.length), before + 1);
  const last = before; // index of the added slot
  assert.equal(await page.inputValue(`#s${last}label`), 'First aid');
  await page.click(`#slotList .slot[data-i="${last}"] .mv[data-mv="-1"]`);
  assert.equal(await page.inputValue(`#s${last - 1}label`), 'First aid');
  await page.fill(`#s${last - 1}dur`, '4');
  assert.match(await page.textContent('#loopLen'), /Loop 1[0-9]s/);
  await settle(page);
  let c = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-edithvale')).body.content['seed-promotion-morning'];
  assert.equal(c.slots[last - 1].label, 'First aid');
  assert.equal(c.slots[last - 1].dur, 4);
  // a just-added promotion is deleted with one click
  await page.click(`#slotList .slot[data-i="${last - 1}"] .del`);
  assert.equal(await page.$$eval('#slotList .slot', (s) => s.length), before);
  await settle(page);
  c = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-edithvale')).body.content['seed-promotion-morning'];
  assert.ok(!c.slots.some((s) => s.label === 'First aid'));
  // an existing promotion still asks to confirm
  await page.click('#slotList .slot[data-i="0"] .del');
  assert.equal(await page.$$eval('#slotList .slot', (s) => s.length), before);
  assert.match(await page.textContent('#slotList .slot[data-i="0"] .del'), /Confirm/);
  await ctx.close();
});

test('scenes: Add promotion picker closes without adding; a new promotion can be removed at once', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#playBtn'); // pause
  await page.click('#dpTabs button:has-text("Afternoon")');
  await own(page);
  const heads = await page.$$eval('#dpBody .slot-h', (h) => h.map((x) => x.textContent.trim()));
  assert.ok(heads.some((t) => t.startsWith('Top: Greeting')), heads.join('|'));
  assert.ok(heads.some((t) => t.startsWith('Tail: Walk-in close')), heads.join('|'));
  assert.ok(heads.some((t) => t.startsWith('Footer: Open today bar')), heads.join('|'));
  assert.equal(await page.isChecked('#ftShow'), true);
  const before = await page.$$eval('#slotList .slot', (s) => s.length);
  const scenes = await page.$$eval('#tl button', (b) => b.length);
  // Close button: nothing added
  await page.click('#addSlot');
  assert.equal(await page.isVisible('#svcPick'), true);
  await page.click('#svcClose');
  assert.equal(await page.isHidden('#svcPick'), true);
  assert.equal(await page.getAttribute('#addSlot', 'aria-expanded'), 'false');
  // Escape: nothing added
  await page.click('#addSlot');
  await page.press('#svcQ', 'Escape');
  assert.equal(await page.isHidden('#svcPick'), true);
  assert.equal(await page.$$eval('#slotList .slot', (s) => s.length), before);
  assert.equal(await page.$$eval('#tl button', (b) => b.length), scenes);
  // add a blank promotion, then delete it straight away: preview timeline follows
  await page.click('#addSlot');
  await page.click('#svcBlank');
  assert.equal(await page.$$eval('#slotList .slot', (s) => s.length), before + 1);
  await page.waitForFunction((n) => document.querySelectorAll('#tl button').length === n, scenes + 1);
  await page.click(`#slotList .slot[data-i="${before}"] .del`);
  assert.equal(await page.$$eval('#slotList .slot', (s) => s.length), before);
  await page.waitForFunction((n) => document.querySelectorAll('#tl button').length === n, scenes);
  await settle(page);
  const c = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.content['seed-promotion-afternoon'];
  assert.equal(c.slots.length, before);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('preview: Copy experience URL with a live playback duration and its setup tooltip', async () => {
  // A date with no special hours coming up for Beaumaris, so Closed plays its three default headlines.
  const { ctx, page } = await open('dev-admin', { date: NO_SPECIAL_DATE });
  await own(page);
  // The admin view keeps the ${Suburb} hint, the remote config and this row (the pharmacy view hides them).
  for (const id of ['#dpHint', '#cfgBox', '#cpRow', '#pbInfo']) assert.equal(await page.isVisible(id), true, id);
  assert.match(await page.textContent('#cpTx'), /^Copy experience URL$/);
  const total = async () => +(await page.textContent('#tlTime')).match(/ ([\d.]+)s/)[1];
  const shown = async () => +(await page.textContent('#pbSecs')).replace('s', '');
  // The total and the playback duration are drawn together, a frame or more after a tab change: until Morning's five
  // scenes are there, both still show Sales Promos'.
  await page.waitForFunction(() => / 5 scenes$/.test(document.getElementById('tlTime').textContent));
  const t0 = await total();
  assert.equal(await shown(), Math.ceil(t0 + 1));
  assert.match(await page.textContent('#pbDur'), /^Playback duration: \d+s/);
  // retime the first scene by +3s: the number follows at once
  const d0 = +(await page.inputValue('#s0dur'));
  await page.fill('#s0dur', String(d0 + 3));
  await page.waitForFunction((n) => document.getElementById('pbSecs').textContent === `${n}s`, Math.ceil(t0 + 3 + 1));
  await page.fill('#s0dur', String(d0 + 2.5));
  await page.waitForFunction((n) => document.getElementById('pbSecs').textContent === `${n}s`, Math.ceil(t0 + 2.5 + 1));
  await page.fill('#s0dur', String(d0));
  await page.waitForFunction((n) => document.getElementById('pbSecs').textContent === `${n}s`, Math.ceil(t0 + 1));
  // the info tooltip names the same N and wraps
  const n = await shown();
  assert.equal(await page.textContent('#pbTip'), `To run this promotion, open the campaign's Creative tab, turn on Experience URL and paste this URL in. Set the playback duration to ${n} seconds, which is one second longer than the promotion so the last scene finishes. Then save and activate the campaign to put it live.`);
  await page.hover('#pbInfo');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('pbTip')).opacity === '1');
  const box = await page.$eval('#pbTip', (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, vw: innerWidth }; });
  assert.ok(box.h > 40 && box.w <= 281 && box.l >= 0, JSON.stringify(box));
  // another promotion carries its own length
  await page.click('#dpTabs button:has-text("Closed")');
  await page.waitForFunction(() => document.querySelectorAll('#tl button').length === 3);
  await page.waitForFunction(() => { const m = document.getElementById('tlTime').textContent.match(/ ([\d.]+)s/); return m && document.getElementById('pbSecs').textContent === `${Math.ceil(+m[1] + 1)}s`; });
  await ctx.close();
});

test('preview: timeline and editor highlight each other; orientation and experience URL follow', async () => {
  // A date with no special hours coming up for Beaumaris, so Closed plays its three default headlines.
  const { ctx, page } = await open('dev-admin', { date: NO_SPECIAL_DATE });
  await own(page);
  await page.click('#playBtn');
  await page.click('#tl button[data-i="2"]');
  assert.ok(await page.$eval('#slotList .slot[data-i="1"]', (e) => e.classList.contains('focus')));
  await page.focus('#cl3');
  await page.waitForSelector('#tl button[data-i="4"][aria-current="true"]');
  assert.match(await headline(page), /Walk in today/);
  await page.click('#dpTabs button:has-text("Closed")');
  await page.waitForFunction(() => document.querySelectorAll('#tl button').length === 3);
  await own(page);
  await page.click('#orTabs button[data-or="landscape"]');
  await page.waitForFunction(() => document.getElementById('screen').classList.contains('land'));
  assert.match(await page.textContent('#cpTip'), /pharmacy-screen\.html\?device=\$\{UniqueDeviceID\}&promo=closed$/);
  await page.hover('#cpUrl');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('cpTip')).opacity === '1');
  // opening hours editor: three rich-text headlines, each with its own seconds on screen, and the address toggle
  assert.equal(await page.$$eval('#dpBody .rt', (r) => r.length), 3);
  assert.deepEqual(await page.$$eval('#hlSec input[type=number]', (e) => e.map((x) => x.value)), ['2.7', '2.7', '2.6']);
  assert.equal(await page.textContent('#loopLen'), 'Loop 8s');
  await page.fill('#h1dur', '4');
  assert.equal(await page.textContent('#loopLen'), 'Loop 9.3s');
  await page.waitForSelector('#tl button[data-i="1"][aria-current="true"]');
  // The timeline re-renders after the edit: wait for it rather than reading the title straight away.
  await page.waitForFunction(() => /· 4s$/.test(document.querySelector('#tl button[data-i="1"]').title), null, { timeout: 5000 });
  assert.ok(await page.$eval('#hlSec .slot[data-h="1"]', (e) => e.classList.contains('focus')));
  await settle(page);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.content['seed-promotion-closed'].headlineDurs[1], 4);
  await page.check('#cAddr');
  await settle(page);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.content['seed-promotion-closed'].showAddress, true);
  await page.click('#orTabs button[data-or="portrait"]');
  await ctx.close();
});

test('pharmacies: add (unique store code), logo upload and remove, delete', async () => {
  const { ctx, page } = await open();
  await page.click('#setBtn'); // adding a pharmacy, its details and branding are in Settings
  await page.click('#addBtn');
  assert.equal(await page.isVisible('#settingsView'), true);
  await page.fill('#sName', 'Brighton Pharmacy');
  await page.fill('#sCode', 'vic-mp-001');
  assert.match(await page.textContent('#codeErr'), /already used/);
  await page.fill('#sCode', 'vic mp 006');
  assert.equal(await page.inputValue('#sCode'), 'VICMP006');
  await page.fill('#sCode', 'VIC-MP-006');
  await settle(page);
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.id);
  const list = (await api('GET', '/api/admin/pharmacies')).body;
  const created = list.find((p) => p.storeCode === 'VIC-MP-006');
  assert.ok(created);
  assert.deepEqual(created.promotionsWithContent.sort(), ['sale', 'morning', 'afternoon', 'closed', 'christmas', 'new-years', 'australia-day', 'valentines-day', 'easter', 'anzac-day'].map((c) => 'seed-promotion-' + c).sort());
  // a 1x1 transparent PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#logoIn', { name: 'logo.png', mimeType: 'image/png', buffer: png });
  await page.waitForSelector('#logoRm:not([hidden])');
  assert.ok((await api('GET', `/api/admin/pharmacies/${created.id}`)).body.logo);
  await page.click('#logoRm');
  await page.waitForSelector('#logoRm[hidden]', { state: 'attached' });
  await page.click('#delBtn');
  await page.click('#delBtn');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode !== 'VIC-MP-006');
  assert.ok(!(await api('GET', '/api/admin/pharmacies')).body.some((p) => p.storeCode === 'VIC-MP-006'));
  await ctx.close();
});

test('edits made while a new pharmacy is being created are saved too, and the pill waits for them', async () => {
  const { ctx, page, errors } = await open();
  // a slow create (a Cloud Function cold start)
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/api/admin/pharmacies', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await held;
    return route.continue();
  });
  await page.click('#setBtn');
  await page.click('#addBtn');
  await page.fill('#sName', 'Hampton Pharmacy');
  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/admin\/pharmacies$/.test(r.url()));
  await page.fill('#sCode', 'VIC-MP-007');
  const req = await posted;
  assert.equal(JSON.parse(req.postData()).name, 'Hampton Pharmacy');
  // while the create is in flight: rename it and change its accent colour (its content is the master template's,
  // inherited, so there is no content of its own to edit yet)
  assert.equal(await page.$eval('#dit', (e) => e.closest('[inert]') !== null), true);
  await page.fill('#sName', 'Hampton Street Pharmacy');
  await page.fill('#cA', '#123456');
  await page.waitForTimeout(800); // longer than the edit debounce
  assert.match(await page.textContent('#saveState'), /Saving/);
  release();
  // no flush from the test: the pill alone must not say saved before the edits land
  await page.waitForFunction(() => /All changes saved/.test(document.getElementById('saveState').textContent), null, { timeout: 15000 });
  const created = (await api('GET', '/api/admin/pharmacies')).body.find((p) => p.storeCode === 'VIC-MP-007');
  assert.ok(created);
  const rec = (await api('GET', `/api/admin/pharmacies/${created.id}`)).body;
  assert.equal(rec.name, 'Hampton Street Pharmacy');
  assert.equal(rec.colours.accent, '#123456');
  assert.equal(detachedOf(rec), undefined, 'a new pharmacy inherits every section');
  // another admin sees both after a reload
  const b = await open();
  await pickPh(b.page, created.id);
  await b.page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, created.id);
  assert.equal(await b.page.inputValue('#sName'), 'Hampton Street Pharmacy');
  assert.equal(await b.page.inputValue('#cA'), '#123456');
  await b.ctx.close();
  // switching pharmacy while a create is in flight waits for it, so the new one is kept and listed
  await page.unroute('**/api/admin/pharmacies');
  let release2;
  const held2 = new Promise((r) => { release2 = r; });
  await page.route('**/api/admin/pharmacies', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await held2;
    return route.continue();
  });
  await page.click('#addBtn'); // still in Settings
  await page.fill('#sName', 'Sandringham Pharmacy');
  const posted2 = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/admin\/pharmacies$/.test(r.url()));
  await page.fill('#sCode', 'VIC-MP-008');
  await posted2;
  await page.fill('#sName', 'Sandringham Village Pharmacy');
  const switched = page.evaluate((id) => { const sel = document.getElementById('storeSel'); sel.value = id; sel.dispatchEvent(new Event('change')); }, created.id);
  await page.waitForTimeout(300);
  release2();
  await switched;
  await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, created.id);
  await settle(page);
  const second = (await api('GET', '/api/admin/pharmacies')).body.find((p) => p.storeCode === 'VIC-MP-008');
  assert.ok(second);
  assert.equal(second.name, 'Sandringham Village Pharmacy');
  assert.ok(await page.$eval('#storeSel', (s, id) => [...s.options].some((o) => o.value === id), second.id));
  // tidy up
  for (const id of [created.id, second.id]) {
    const r = (await api('GET', `/api/admin/pharmacies/${id}`)).body;
    await fetch(dev.base + `/api/admin/pharmacies/${id}`, { method: 'DELETE', headers: { Authorization: 'Bearer dev-admin', 'If-Match': `"${r.version}"` } });
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('master template: every pharmacy inherits it section by section; a section can be managed separately and reverted', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#playBtn'); // pause
  // Promo preview → Master template: the masters of the shared promotions, nothing inherited in the master itself.
  await pickPh(page, '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  assert.equal(await page.isVisible('#masterCard'), true);
  assert.equal(await page.$('#dpBody .inh-bar'), null);
  // The master's preview shows its tokens as written: the greeting carries ${Suburb}.
  await page.click('#dpTabs button:has-text("Morning")');
  await page.click('#tl button[data-i="0"]');
  await page.waitForFunction(() => /Good morning,\s*\$\{Suburb\}/.test(document.querySelector('#screen .s-head h2').textContent));
  // Seeded from Beaumaris: the master's Morning greeting is Beaumaris's fixture copy.
  const master = (await api('GET', '/api/admin/promotions/seed-promotion-morning')).body.master;
  assert.equal(master.introSub, 'No fuss. Just ask in store.');
  await page.fill('#dis', 'Walk in, no appointment');
  await settle(page);
  assert.equal((await api('GET', '/api/admin/promotions/seed-promotion-morning')).body.master.introSub, 'Walk in, no appointment');
  // A pharmacy that inherits everything plays the master's copy at once, with its own branding.
  let scr = (await api('GET', '/api/screens/VIC-MP-002?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.introSub, 'Walk in, no appointment');
  assert.equal(scr.name, 'Aspendale Pharmacy');
  // On that pharmacy every section says it is inherited and is read-only.
  await pickPh(page, 'seed-pharmacy-aspendale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-002');
  assert.equal(await page.isHidden('#masterCard'), true);
  // A pharmacy's preview fills its tokens in: no token shows as written.
  await page.click('#tl button[data-i="0"]');
  await page.waitForFunction(() => !/\$\{/.test(document.querySelector('#screen').textContent));
  assert.deepEqual(await page.$$eval('#dpBody .inh', (s) => s.map((x) => x.dataset.sec)), ['greeting', 'slots', 'close', 'footer']);
  assert.ok((await page.$$eval('#dpBody .inh-pill', (p) => p.map((x) => x.textContent))).every((t) => /Inherited from master/.test(t)));
  assert.equal(await page.inputValue('#dis'), 'Walk in, no appointment');
  assert.equal(await page.$eval('#dis', (e) => e.closest('[inert]') !== null), true);
  // Edit for this pharmacy: the message says the section is now managed separately; the copy is its own.
  await page.click('.inh[data-sec="greeting"] .inh-act');
  await settle(page);
  assert.match(await page.textContent('.inh[data-sec="greeting"] .inh-alert'), /Greeting is now managed separately for Aspendale Pharmacy\. Changes to the master template no longer reach it/);
  assert.match(await page.textContent('.inh[data-sec="greeting"] .inh-pill'), /Managed separately/);
  await page.fill('#dis', 'Aspendale only');
  await settle(page);
  assert.deepEqual(detachedOf((await api('GET', '/api/admin/pharmacies/seed-pharmacy-aspendale')).body), { 'seed-promotion-morning': ['greeting'] });
  scr = (await api('GET', '/api/screens/VIC-MP-002?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.introSub, 'Aspendale only');
  // A later master change no longer reaches it, but still reaches the sections it inherits.
  await pickPh(page, '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  await page.fill('#dis', 'Master again');
  await page.fill('#cl3', 'From the master');
  await settle(page);
  scr = (await api('GET', '/api/screens/VIC-MP-002?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.introSub, 'Aspendale only');
  assert.equal(scr.promotions.morning.content.close.line1, 'From the master');
  // Revert to master: it inherits again.
  await pickPh(page, 'seed-pharmacy-aspendale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-002');
  await page.click('.inh[data-sec="greeting"] .inh-act');
  await settle(page);
  assert.equal(await page.inputValue('#dis'), 'Master again');
  assert.equal(detachedOf((await api('GET', '/api/admin/pharmacies/seed-pharmacy-aspendale')).body), undefined);
  scr = (await api('GET', '/api/screens/VIC-MP-002?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.introSub, 'Master again');
  // Settings works on pharmacies: opened from the master template it shows the first pharmacy.
  await pickPh(page, '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  await page.click('#setBtn');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  assert.equal(await page.inputValue('#sCode'), 'VIC-MP-001');
  // A new pharmacy starts as the master.
  await page.click('#addBtn');
  assert.equal(await page.inputValue('#dis'), 'Master again');
  assert.equal(await page.isDisabled('.inh[data-sec="greeting"] .inh-act'), true);
  // put the master back for the other tests
  await page.click('#setBtn');
  await pickPh(page, '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  await page.fill('#dis', master.introSub);
  await page.fill('#cl3', master.close.line1);
  await settle(page);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('every save is audit-logged with the admin who made it', async () => {
  const audit = (await api('GET', '/api/admin/audit?limit=500')).body;
  const byEditor = audit.filter((e) => e.actorUid === 'dev-admin');
  for (const entity of ['pharmacy', 'promotion', 'template']) assert.ok(byEditor.some((e) => e.entity === entity), entity);
  assert.ok(dev.phAudit.entries.some((e) => e.action === 'ph-api.token.set' && e.actorUid === 'dev-admin'));
});

test('layout follows the frame inside the PH shell: menu expanded or collapsed, nothing wraps, tabs scroll', async () => {
  // Personalisation Hub shows the editor in an iframe beside its left menu (256px expanded, 70px collapsed).
  // Extra promotions so the tabs cannot fit on one line at the narrow width.
  const promos = (await api('GET', '/api/admin/promotions')).body;
  const templateId = promos[0].templateId;
  const made = [];
  for (let i = 1; i <= 6; i++) {
    const r = await api('POST', '/api/admin/promotions', { body: { name: `Layout check promotion ${i}`, promoId: `layout-${i}`, templateId } });
    assert.equal(r.status < 300, true, JSON.stringify(r.body));
    made.push(r.body);
  }
  const shell = `<!doctype html><html><head><style>html,body{margin:0;height:100%}body{display:flex}
    aside{width:256px;flex:none;background:#333}body.collapsed aside{width:70px}
    main{flex:1;min-width:0;display:flex}iframe{border:0;flex:1;min-width:0;height:100%}</style></head>
    <body><aside></aside><main><iframe src="/admin/"></iframe></main></body></html>`;
  const lines = (sel) => { // how many lines the visible children of `sel` sit on
    const el = document.querySelector(sel);
    let n = 0, bottom = -1e9;
    for (const c of el.children) {
      if (!c.offsetParent || getComputedStyle(c).position === 'absolute') continue;
      const b = c.getBoundingClientRect();
      if (b.top >= bottom - 1) n++;
      bottom = Math.max(bottom, b.bottom);
    }
    return n;
  };
  for (const width of [1280, 1440, 1920]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/ph-shell.html', (r) => r.fulfill({ contentType: 'text/html', body: shell }));
    await page.goto(dev.base + '/ph-shell.html');
    const fr = page.frame({ url: /\/admin\/$/ });
    await fr.fill('#gateTokenIn', 'dev-admin');
    await fr.click('#gateToken button[type=submit]');
    await toEditor(fr);
    await fr.click(`#dpTabs button[data-dp="${made[5].id}"]`); // the last tab, selected
    const seen = {};
    for (const state of ['expanded', 'collapsed', 'expanded', 'collapsed']) {
      await page.evaluate((s) => document.body.classList.toggle('collapsed', s === 'collapsed'), state);
      await fr.waitForFunction((w) => innerWidth === w, width - (state === 'collapsed' ? 70 : 256));
      await fr.waitForTimeout(400); // the tab strip's smooth scroll
      // Slower on a busy machine: until the selected tab is in view (asserted below) and the strip has stopped.
      await fr.waitForFunction(() => {
        const t = document.getElementById('dpTabs'), a = t.querySelector('[aria-selected="true"]').getBoundingClientRect(), c = t.getBoundingClientRect(), was = t.dataset.at;
        t.dataset.at = t.scrollLeft;
        return was === t.dataset.at && a.left >= c.left - 1 && a.right <= c.right + 1;
      }, null, { polling: 100, timeout: 8000 }).catch(() => {});
      const m = await fr.evaluate((linesSrc) => {
        const lines = eval(linesSrc);
        const t = document.getElementById('dpTabs'), a = t.querySelector('[aria-selected="true"]').getBoundingClientRect(), c = t.getBoundingClientRect();
        return {
          editor: Math.round(document.querySelector('.edcol').getBoundingClientRect().width),
          preview: Math.round(document.querySelector('.pv').getBoundingClientRect().width),
          tabLines: lines('#dpTabs'), barLines: lines('.promo-bar'), toolbarLines: lines('#toolbar'), controlsLines: lines('.controls'),
          pmLines: lines('.pm-row'), metaLines: lines('.meta-row'), copyRowLines: lines('.cprow'),
          activeInView: a.left >= c.left - 1 && a.right <= c.right + 1,
          scrolls: t.scrollWidth > t.clientWidth, arrows: !document.getElementById('dpPrev').hidden && !document.getElementById('dpNext').hidden,
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
          fixed: [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).position === 'fixed').length,
        };
      }, lines.toString());
      const where = `${width}px, menu ${state}: ${JSON.stringify(m)}`;
      for (const k of ['tabLines', 'barLines', 'toolbarLines', 'controlsLines', 'pmLines', 'metaLines', 'copyRowLines']) assert.equal(m[k], 1, `${k} at ${where}`);
      assert.equal(m.activeInView, true, where);
      assert.equal(m.pageOverflow, 0, where);
      assert.equal(m.fixed, 0, where);
      if (m.scrolls) assert.equal(m.arrows, true, where);
      if (seen[state]) assert.deepEqual([m.editor, m.preview], seen[state], `same layout after toggling back, ${where}`);
      seen[state] = [m.editor, m.preview];
    }
    assert.ok(seen.collapsed[0] > seen.expanded[0], 'the editor widens when the menu collapses, without a reload');
    if (width === 1280) {
      // the narrowest frame: the tabs scroll, and the arrows move them
      await page.evaluate(() => document.body.classList.remove('collapsed'));
      await fr.waitForFunction((w) => innerWidth === w, width - 256);
      await fr.waitForFunction(() => document.getElementById('dpTabs').scrollLeft > 0);
      const before = await fr.$eval('#dpTabs', (t) => t.scrollLeft);
      assert.equal(await fr.isDisabled('#dpPrev'), false);
      await fr.click('#dpPrev');
      await fr.waitForFunction((x) => document.getElementById('dpTabs').scrollLeft < x - 50, before);
      await fr.waitForFunction(() => !document.getElementById('dpNext').disabled);
      // picking a tab that is scrolled out of view brings it back
      await fr.click('#dpTabs button[data-dp="seed-promotion-morning"]');
      await fr.click(`#dpTabs button[data-dp="${made[5].id}"]`);
      await fr.waitForFunction(() => { const t = document.getElementById('dpTabs'), a = t.querySelector('[aria-selected="true"]').getBoundingClientRect(), c = t.getBoundingClientRect(); return a.right <= c.right + 1 && a.left >= c.left - 1; });
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  for (const p of made) {
    const r = (await api('GET', '/api/admin/promotions')).body.find((x) => x.id === p.id);
    await fetch(dev.base + `/api/admin/promotions/${p.id}`, { method: 'DELETE', headers: { Authorization: 'Bearer dev-admin', 'If-Match': `"${r.version}"` } });
  }
});

test('on a tablet the preview scrolls up until the orientation tabs lock to the top, and nothing below is cut off', async () => {
  // iPad landscape sizes, the shorter ones being the visible height with Safari's bars showing
  for (const viewport of [{ width: 1024, height: 768 }, { width: 1024, height: 620 }, { width: 1180, height: 740 }, { width: 1366, height: 940 }]) {
    for (const or of ['portrait', 'landscape']) {
      const { ctx, page, errors } = await open('dev-admin', { viewport });
      if (or === 'landscape') await page.click('#orTabs [data-or="landscape"]');
      await page.evaluate(() => scrollTo(0, 600));
      await page.waitForFunction(() => scrollY >= 600);
      const m = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { tabsTop: Math.round(r('#orTabs').top), pvBottom: Math.round(r('.pv').bottom), copyBottom: Math.round(r('#cpUrl').bottom), vh: innerHeight };
      });
      const where = `${viewport.width}x${viewport.height} ${or}: ${JSON.stringify(m)}`;
      assert.equal(m.tabsTop, 0, `the Portrait/Landscape tabs lock to the very top, ${where}`);
      assert.ok(m.pvBottom <= m.vh && m.copyBottom <= m.vh, `the whole preview is in view, ${where}`);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  }
});

test('with the PH left menu expanded on a tablet or small laptop, the preview stays beside the editor and in view', async () => {
  // Ticket IrKm7Pajph6dMIRvULez: below a 920px frame the preview used to drop under the whole editor and seemed to
  // disappear. 1024 - 256 = 768px and 1180 - 256 = 924px frames; the collapsed menu (70px) is checked too.
  const shell = `<!doctype html><html><head><style>html,body{margin:0;height:100%}body{display:flex}
    aside{width:256px;flex:none;background:#333}body.collapsed aside{width:70px}
    main{flex:1;min-width:0;display:flex}iframe{border:0;flex:1;min-width:0;height:100%}</style></head>
    <body><aside></aside><main><iframe src="/admin/"></iframe></main></body></html>`;
  for (const viewport of [{ width: 1024, height: 768 }, { width: 1180, height: 820 }]) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/ph-shell.html', (r) => r.fulfill({ contentType: 'text/html', body: shell }));
    await page.goto(dev.base + '/ph-shell.html');
    const fr = page.frame({ url: /\/admin\/$/ });
    await fr.fill('#gateTokenIn', 'dev-admin');
    await fr.click('#gateToken button[type=submit]');
    await toEditor(fr);
    for (const or of ['portrait', 'landscape']) {
      await fr.click(`#orTabs [data-or="${or}"]`);
      for (const state of ['expanded', 'collapsed', 'expanded']) {
        await page.evaluate((s) => document.body.classList.toggle('collapsed', s === 'collapsed'), state);
        await fr.waitForFunction((w) => innerWidth === w, viewport.width - (state === 'collapsed' ? 70 : 256));
        const m = await fr.evaluate(() => {
          const r = (s) => document.querySelector(s).getBoundingClientRect();
          const ed = r('.edcol'), pv = r('.pv'), st = r('.stage');
          return { frame: innerWidth, edRight: Math.round(ed.right), edTop: Math.round(ed.top), pvLeft: Math.round(pv.left), pvTop: Math.round(pv.top),
            stageW: Math.round(st.width), stageBottom: Math.round(st.bottom), vh: innerHeight, pageOverflow: document.documentElement.scrollWidth - innerWidth };
        });
        const where = `${viewport.width}px ${or}, menu ${state}: ${JSON.stringify(m)}`;
        assert.ok(m.pvLeft >= m.edRight, `the preview is to the right of the editor, ${where}`);
        assert.ok(Math.abs(m.pvTop - m.edTop) <= 2, `the preview starts level with the editor, not below it, ${where}`);
        assert.ok(m.stageW >= 200 && m.stageBottom <= m.vh, `the preview screen is visible without scrolling, ${where}`);
        assert.equal(m.pageOverflow, 0, where);
      }
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('the store\'s page, Edit: Morning and Afternoon of that location only; its own content is editable, shared things and timings are not', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const signInAt = async (path) => {
    await page.goto(dev.base + path);
    if (await page.isVisible('#gateTokenIn')) { await page.fill('#gateTokenIn', 'dev-admin'); await page.click('#gateToken button[type=submit]'); }
  };
  await signInAt('/admin/?store=vic-mp-005');
  await toEditor(page);
  await page.click('#playBtn'); // pause
  // Locked to that pharmacy; only Morning and Afternoon show: no Promo preview drop-down, no Settings, no switch.
  assert.equal(await page.textContent('#pageTitle'), 'Morning and Afternoon');
  assert.equal(await page.title(), 'Morning and Afternoon');
  assert.deepEqual(await page.$$eval('#dpTabs button', (b) => b.map((x) => x.lastChild.textContent)), ['Morning', 'Afternoon']);
  assert.equal(await page.locator('#contentView [role=switch]:visible').count(), 0);
  assert.equal(await page.isHidden('#toolbar'), true);
  for (const id of ['#pvSel', '#setBtn', '#settingsView']) assert.equal(await page.isHidden(id), true, id);
  // No ${Suburb} hint, no remote config, and no Copy experience URL or playback duration (with its tooltip) under
  // the preview: an administrator sets up the campaign in the full editor.
  for (const id of ['#dpHint', '#cfgBox', '#cfgJson', '#cpRow', '#cpUrl', '#cpField', '#pbDur', '#pbInfo']) assert.equal(await page.isHidden(id), true, id);
  assert.equal(await page.isVisible('#stage'), true);
  assert.equal(await page.isVisible('#playBtn'), true);
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.id), 'seed-pharmacy-vic-mp-005');
  // The grey promotion section (name, promo ID, template, promo= line) is not shown;
  // the fields stay read-only underneath. Creating or deleting a promotion is not offered.
  for (const tab of ['Afternoon', 'Morning']) {
    await page.click(`#dpTabs button:has-text("${tab}")`);
    for (const id of ['#promoMeta', '#pmName', '#pmToken', '#pmTpl', '#pmUrl', '#pmHtml']) assert.equal(await page.isHidden(id), true, `${tab} ${id}`);
  }
  assert.equal(await page.$eval('#pmName', (e) => e.readOnly), true);
  assert.equal(await page.$eval('#pmToken', (e) => e.readOnly), true);
  assert.equal(await page.isDisabled('#pmTpl'), true);
  // The top of the page offers Restore to default instead of "shared by all pharmacies"; nothing to restore yet.
  assert.equal(await page.isHidden('#promoShared'), true);
  assert.equal(await page.isVisible('#restoreBtn'), true);
  assert.equal(await page.textContent('#restoreTx'), 'Restore to default');
  assert.equal(await page.isDisabled('#restoreBtn'), true);
  // Each inherited section's action is simply "Edit".
  assert.deepEqual(await page.$$eval('#dpBody .inh-act', (b) => b.map((x) => x.textContent.replace('edit', '').trim())), ['Edit', 'Edit', 'Edit', 'Edit']);
  // Timings are set by an administrator only: no scene shows its seconds on screen.
  assert.equal(await page.$$eval('#dpBody .dur', (d) => d.length) > 0, true);
  assert.equal(await page.$$eval('#dpBody .dur', (d) => d.every((x) => x.hidden && x.offsetParent === null)), true);
  // Its own content: make the greeting its own and edit it; it saves and reaches its screen.
  await page.click('.inh[data-sec="greeting"] .inh-act');
  await settle(page);
  await page.fill('#dit', 'This pharmacy only');
  await settle(page);
  let scr = (await api('GET', '/api/screens/VIC-MP-005?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.introTitle, 'This pharmacy only');
  assert.equal(await page.isDisabled('#restoreBtn'), false);
  // Its own slots: at most 3, so Add promotion is hidden at 3 and back after a delete. Slots can still be
  // reordered and deleted, but their timings stay hidden.
  await page.click('.inh[data-sec="slots"] .inh-act');
  await settle(page);
  assert.equal(await page.$$eval('#slotList .slot', (x) => x.length), 3);
  assert.equal(await page.isHidden('#addSlot'), true);
  assert.equal(await page.isHidden('#s0dur'), true);
  assert.equal(await page.isVisible('#slotList .slot[data-i="0"] .mv[data-mv="1"]'), true);
  await page.click('#slotList .slot[data-i="2"] .del');
  await page.click('#slotList .slot[data-i="2"] .del'); // confirm
  await settle(page);
  assert.equal((await api('GET', '/api/screens/VIC-MP-005?promo=morning', { token: null })).body.promotions.morning.content.slots.length, 2);
  assert.equal(await page.isVisible('#addSlot'), true);
  await page.click('#addSlot');
  await page.click('#svcBlank');
  await settle(page);
  scr = (await api('GET', '/api/screens/VIC-MP-005?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.slots.length, 3);
  assert.equal(await page.isHidden('#addSlot'), true);
  // Reload: the same pharmacy, still locked. The admin view's remembered pharmacy is untouched.
  await page.reload();
  await toEditor(page);
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.lock), 'VIC-MP-005');
  assert.equal(await page.evaluate(() => localStorage.getItem('ps-admin-pharmacy')), null);
  assert.equal(await page.getAttribute('#dpTabs button[data-dp="seed-promotion-morning"]', 'aria-selected'), 'true');
  // Restore to default (second click confirms): every section inherits the master template again, on the screen too.
  await page.click('#playBtn');
  const master = (await api('GET', '/api/admin/promotions/seed-promotion-morning')).body.master;
  await page.click('#restoreBtn');
  assert.equal(await page.textContent('#restoreTx'), 'Click again to restore');
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-005')).body.detached['seed-promotion-morning'].length, 2);
  await page.click('#restoreBtn');
  await settle(page);
  assert.equal(detachedOf((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-005')).body), undefined);
  scr = (await api('GET', '/api/screens/VIC-MP-005?promo=morning', { token: null })).body;
  assert.equal(scr.promotions.morning.content.introTitle, master.introTitle);
  assert.equal((await api('GET', '/api/screens/VIC-MP-005', { token: null })).body.promotions.christmas.content.beats[0].text, 'Merry Christmas, ${Suburb}', 'Christmas too');
  assert.equal(scr.promotions.morning.content.slots.length, master.slots.length);
  assert.equal(await page.inputValue('#dit'), master.introTitle);
  assert.ok((await page.$$eval('#dpBody .inh-pill', (p) => p.map((x) => x.textContent))).every((t) => /HQ default/.test(t)));
  assert.equal(await page.isDisabled('#restoreBtn'), true);
  assert.equal(await page.textContent('#restoreTx'), 'Restore to default');
  // ?storeCode= works too.
  await signInAt('/admin/?storeCode=VIC-MP-005');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.state.lock === 'VIC-MP-005', null, { timeout: 20000 });
  // An unknown store code is refused.
  await signInAt('/admin/?store=NOPE-1');
  await page.waitForSelector('#gateBlocked:not([hidden])');
  assert.match(await page.textContent('#gateBlocked'), /No location has the store code NOPE-1/);
  assert.match(await page.textContent('#gateTitle'), /Location not found/);
  assert.equal(await page.isHidden('#app'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Edit for this pharmacy / Edit / Revert to master keep the page where it was', async () => {
  // The panel is redrawn when a section switches; the button clicked stays at the same place on screen (it used
  // to move, or jump the page), in the admin view and in the pharmacy view, at desktop and phone widths.
  for (const viewport of [{ width: 1400, height: 700 }, { width: 390, height: 800 }]) {
    for (const path of ['/admin/', '/admin/?store=VIC-MP-002']) {
      const { ctx, page, errors } = await open('dev-admin', { viewport, path });
      await page.click('#playBtn'); // pause, so nothing else redraws the panel
      if (path === '/admin/') {
        await pickPh(page, 'seed-pharmacy-aspendale');
        await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-002');
      }
      const where = (sec) => page.$eval(`.inh[data-sec="${sec}"] .inh-act`, (b) => Math.round(b.getBoundingClientRect().top));
      const toMiddle = (sec) => page.$eval(`.inh[data-sec="${sec}"] .inh-act`, (b) => b.scrollIntoView({ block: 'center' }));
      // greeting, then footer: the greeting's "managed separately" message goes when the footer's is shown, above it
      for (const sec of ['greeting', 'footer', 'footer', 'greeting']) {
        await toMiddle(sec);
        const before = await where(sec), scrolled = await page.evaluate(() => document.scrollingElement.scrollTop);
        assert.ok(scrolled > 0 || sec === 'greeting', `${path} ${viewport.width} ${sec}: the page is scrolled`);
        await page.click(`.inh[data-sec="${sec}"] .inh-act`);
        await settle(page);
        assert.ok(Math.abs((await where(sec)) - before) <= 1, `${path} ${viewport.width} ${sec}: the button stayed put`);
        assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(`.inh[data-sec="${s}"] .inh-act`), sec), true);
      }
      // back to inheriting everything, for the other tests
      assert.equal(detachedOf((await api('GET', '/api/admin/pharmacies/seed-pharmacy-aspendale')).body), undefined);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  }
});

test('Open today bar: each message can be shown in the preview, by tab or by clicking into it', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#playBtn'); // pause
  // A pharmacy the other tests leave inheriting every section.
  await pickPh(page, 'seed-pharmacy-aspendale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-002');
  const bar = () => page.$eval('#screen .s-foot .f1', (e) => e.textContent.trim());
  const tab = () => page.$eval('#barTabs button[aria-selected="true"]', (b) => b.textContent);
  const marked = () => page.$$eval('#footSlot .rtf.focus .rt', (e) => e.map((x) => x.id));
  // The tabs, with the store's time selected; the section is inherited from the master and they still work.
  assert.deepEqual(await page.$$eval('#barTabs button', (b) => b.map((x) => x.textContent)), ["Store's time", 'While open', 'Last 30 minutes', 'Before opening', 'After closing']);
  assert.equal(await tab(), "Store's time");
  assert.equal(await page.$eval('.inh[data-sec="footer"] #footSlot', (e) => e.inert), true);
  assert.deepEqual(await marked(), []);
  const want = { 'While open': [/^Open today until \d/, 'ftOpen'], 'Last 30 minutes': [/^Closing soon · \d/, 'ftClosing'], 'Before opening': [/^Opens today at 9AM$/, 'ftBefore'], 'After closing': [/^Closed now$/, 'ftClosed'] };
  for (const [label, [re, box]] of Object.entries(want)) {
    await page.click(`#barTabs button:text-is("${label}")`);
    assert.equal(await tab(), label);
    assert.match(await bar(), re, label);
    assert.deepEqual(await marked(), [box], label);
  }
  // The same close time in "While open" and "Last 30 minutes".
  await page.click('#barTabs button:text-is("While open")');
  const close = (await bar()).match(/\d[\d.]*[AP]M/)[0];
  await page.click('#barTabs button:text-is("Last 30 minutes")');
  assert.equal((await bar()).match(/\d[\d.]*[AP]M/)[0], close);
  // Managed separately: clicking into a message shows it, and typing updates the bar as you type.
  await own(page);
  await page.click('#barTabs button:text-is("After closing")');
  await page.click('#ftBefore');
  assert.equal(await tab(), 'Before opening');
  assert.deepEqual(await marked(), ['ftBefore']);
  assert.match(await bar(), /^Opens today at 9AM$/);
  await page.keyboard.press('End');
  await page.keyboard.type(' sharp');
  await page.waitForFunction(() => /sharp$/.test(document.querySelector('#screen .s-foot .f1').textContent.trim()));
  // Anywhere else in the promotion: back to the store's clock.
  await page.click('#dit');
  assert.equal(await tab(), "Store's time");
  assert.deepEqual(await marked(), []);
  await page.click('#barTabs button:text-is("While open")');
  await page.click('#barTabs button:text-is("Store\'s time")');
  assert.equal(await tab(), "Store's time");
  assert.deepEqual(await marked(), []);
  // A new pharmacy or promotion starts on the store's time again.
  await page.click('#barTabs button:text-is("After closing")');
  await page.click('#dpTabs button:nth-child(3)');
  await page.click('#dpTabs button:nth-child(2)');
  assert.equal(await tab(), "Store's time");
  await settle(page);
  // Put the pharmacy back to inheriting, for the other tests.
  for (let i = 0; i < 8; i++) {
    const b = await page.$('#dpBody .inh-act[data-own="1"]');
    if (!b) break;
    await b.click();
    await settle(page);
  }
  assert.equal(detachedOf((await api('GET', '/api/admin/pharmacies/seed-pharmacy-aspendale')).body), undefined);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Remote config for this pharmacy opens inside the editor column, never over the preview', async () => {
  // Ticket Jh9lIUcSFVZq0lZ7eTrx: opened on a narrow frame (a 1024px iPad), the JSON's longest line widened the box
  // past the editor column and over the preview. Its lines now wrap inside the column.
  for (const viewport of [{ width: 768, height: 900 }, { width: 1024, height: 768 }, { width: 1400, height: 1000 }]) {
    const { ctx, page, errors } = await open('dev-admin', { viewport });
    const box = () => page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const ed = r('.edcol'), cfg = r('#cfgBox'), pre = r('#cfgJson'), pv = r('.pv'), el = document.querySelector('#cfgJson');
      return { edLeft: Math.round(ed.left), edRight: Math.round(ed.right), cfgLeft: Math.round(cfg.left), cfgRight: Math.round(cfg.right),
        preRight: Math.round(pre.right), pvLeft: Math.round(pv.left), sideScroll: el.scrollWidth - el.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth };
    });
    const shut = await box();
    await page.click('#cfgBox summary');
    assert.equal(await page.$eval('#cfgBox', (d) => d.open), true);
    assert.ok((await page.textContent('#cfgJson')).includes('"storeCode"'));
    const m = await box();
    const where = `${viewport.width}px: ${JSON.stringify(m)}`;
    assert.equal(m.cfgRight, shut.cfgRight, `opening it does not widen the box, ${where}`);
    assert.ok(m.cfgLeft >= m.edLeft && m.cfgRight <= m.edRight && m.preRight <= m.edRight, `the box stays in the editor column, ${where}`);
    assert.ok(m.pvLeft >= m.edRight || m.pvLeft === m.edLeft, `the preview keeps its place, ${where}`);
    assert.equal(m.sideScroll, 0, `long lines wrap, ${where}`);
    assert.equal(m.pageOverflow, 0, where);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('+ Add token above every headline field lists the available tokens and inserts one at the caret', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#playBtn'); // pause
  await pickPh(page, 'seed-pharmacy-edithvale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-003');
  // Every rich-text field (each headline, the Open today bar messages) has its own "+ Add token" on its label row.
  const fields = await page.$$eval('#dpBody .rtf', (l) => l.map((f) => !!f.querySelector('.rt-lab .tok-add')));
  assert.ok(fields.length >= 3 && fields.every(Boolean), `${fields.length} headline fields, each with Add token`);
  await own(page);
  const add = '.tok-add[data-tok-for="dg"]', menu = '[data-tok-menu="dg"]';
  assert.equal((await page.textContent(add)).replace('add', '').trim(), 'Add token');
  assert.equal(await page.isVisible(menu), false);
  await page.click(add);
  assert.equal(await page.getAttribute(add, 'aria-expanded'), 'true');
  assert.deepEqual(await page.$$eval(`${menu} button .tok-l`, (l) => l.map((e) => e.textContent)),
    ['Store name', 'Suburb', 'Store code', 'State', 'Phone number']);
  assert.deepEqual(await page.$$eval(`${menu} button code`, (l) => l.map((e) => e.textContent)),
    ['${StoreName}', '${Suburb}', '${StoreCode}', '${State}', '${Phone}']);
  // Brand name, Website, Languages spoken and Localised copy are gone, and nothing says "From Personalisation Hub".
  assert.doesNotMatch(await page.textContent(menu), /Brand name|Website|Languages spoken|Localised copy|Personalisation Hub/);
  assert.deepEqual(await page.$$eval(`${menu} button .tok-s`, (l) => l.map((e) => e.textContent)), ['Pharmacy name']);
  // Escape and a click elsewhere close it without inserting anything.
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible(menu), false);
  await page.click(add);
  await page.click('#dpBody .sect', { position: { x: 2, y: 2 } }).catch(() => page.mouse.click(5, 5));
  assert.equal(await page.isVisible(menu), false);
  // A pick goes in where the caret was, and the preview fills it from the store's data.
  await page.click('#dg');
  await page.keyboard.press('End');
  await page.keyboard.type(' at ');
  await page.click(add);
  await page.click(`${menu} button[data-t="StoreCode"]`);
  assert.equal(await page.isVisible(menu), false);
  assert.match(await page.textContent('#dg'), / at \$\{StoreCode\}$/);
  await page.waitForFunction(() => /at VIC-MP-003/.test(document.querySelector('#screen').textContent));
  await settle(page);
  const rec = await api('GET', '/api/admin/pharmacies/seed-pharmacy-edithvale');
  assert.match(rec.body.content['seed-promotion-morning'].greeting, / at \$\{StoreCode\}$/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('+ Add token on every copy field, plain lines too, with the tokens each field uses, in the admin and pharmacy views', async () => {
  for (const path of ['/admin/', '/admin/?store=VIC-MP-004']) {
    const { ctx, page, errors } = await open('dev-admin', { path });
    await page.click('#playBtn'); // pause
    if (path === '/admin/') {
      await pickPh(page, 'seed-pharmacy-vic-mp-003');
      await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-004');
    }
    await own(page);
    // Every copy field, headlines and plain lines alike (accent lines, Line 1 / Line 2, service chip labels), has
    // its own "+ Add token" with the same menu.
    const plain = await page.$$eval('#dpBody .ptf', (l) => l.map((f) => [f.querySelector('input').id, !!f.querySelector('.rt-lab .tok-add')]));
    for (const id of ['dit', 'dis', 's0sub', 's0label', 's0line1', 's0line2', 'cl2', 'cl3', 'cl4']) assert.ok(plain.some(([x, has]) => x === id && has), `${path}: ${id} has Add token`);
    assert.ok(await page.$$eval('#dpBody .rtf', (l) => l.every((f) => !!f.querySelector('.rt-lab .tok-add'))));
    assert.deepEqual(await page.$$eval('[data-tok-menu="cl3"] button code', (l) => l.map((e) => e.textContent)),
      ['${StoreName}', '${Suburb}', '${StoreCode}', '${State}', '${Phone}']);
    // The tokens a field uses are shown under it, and follow the copy as it changes.
    assert.deepEqual(await page.$$eval('[data-tok-used="ftOpen"] .tok', (l) => l.map((e) => e.textContent)), ['${CloseTime}']);
    await page.fill('#cl3', 'Ask for ');
    assert.equal(await page.isHidden('[data-tok-used="cl3"]'), true);
    // A pick goes in at the caret of a plain line, saves it, and the preview fills it from the store's data.
    await page.click('#cl3');
    await page.keyboard.press('End');
    await page.click('.tok-add[data-tok-for="cl3"]');
    await page.click('[data-tok-menu="cl3"] button[data-t="StoreCode"]');
    assert.equal(await page.isVisible('[data-tok-menu="cl3"]'), false);
    assert.equal(await page.inputValue('#cl3'), 'Ask for ${StoreCode}');
    assert.deepEqual(await page.$$eval('[data-tok-used="cl3"] .tok', (l) => l.map((e) => e.textContent)), ['${StoreCode}']);
    await page.click('.tok-add[data-tok-for="cl3"]');
    await page.click('[data-tok-menu="cl3"] button[data-t="Phone"]');
    assert.deepEqual(await page.$$eval('[data-tok-used="cl3"] .tok', (l) => l.map((e) => e.textContent)), ['${StoreCode}', '${Phone}']);
    // A token the menu does not offer (one set by hand in Settings → Tokens) is shown too.
    await page.fill('#cl4', 'Visit ${Website}');
    assert.deepEqual(await page.$$eval('[data-tok-used="cl4"] .tok', (l) => l.map((e) => e.textContent)), ['${Website}']);
    await settle(page);
    const close = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-003')).body.content['seed-promotion-morning'].close;
    assert.equal(close.line1, 'Ask for ${StoreCode}${Phone}');
    assert.equal(close.line2, 'Visit ${Website}');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('Christmas master: inheriting stores of that type follow an edit; a store with its own copy does not', async () => {
  const { ctx, page, errors } = await open('dev-admin', { date: '2026-07-01T12:00:00' });
  const xmas = async (code) => (await api('GET', `/api/screens/${code}`, { token: null })).body.promotions.christmas.content.beats;
  // VIC-MP-004 (its record id is from its first seed as VIC-MP-003) takes its own copy.
  const pick = async (id) => {
    await pickPh(page, id);
    await page.waitForFunction((x) => { const c = window.pharmacyAdmin.state.cur; return c && (x === '__master' ? c.isMaster : c.id === x); }, id);
    await page.click('#dpTabs button:has-text("Christmas")');
  };
  const OCEAN = 'seed-pharmacy-vic-mp-003', master = (await api('GET', '/api/admin/promotions/seed-promotion-christmas')).body.master;
  await pick(OCEAN);
  await own(page);
  await page.fill('#o0text', 'Ocean Grove says hello');
  await settle(page);
  await pick('__master');
  await page.fill('#o0text', 'Edited for every store');
  await page.fill('#o0dur', '9');
  await settle(page);
  for (const c of ['VIC-MP-002', 'VIC-MP-003', 'VIC-MP-005']) assert.deepEqual([(await xmas(c))[0].text, (await xmas(c))[0].dur], ['Edited for every store', 9], c);
  assert.equal((await xmas('VIC-MP-004'))[0].text, 'Ocean Grove says hello');
  const dentist = (await api('GET', '/api/admin/promotions/seed-promotion-christmas')).body.typeMasters.dentist;
  assert.equal(dentist.beats[0].text, 'Merry Christmas, ${Suburb}', 'the other types keep their own master');
  // Revert to master: it follows again.
  await pick(OCEAN);
  await page.click('.inh[data-sec="beats"] .inh-act');
  await settle(page);
  assert.equal((await xmas('VIC-MP-004'))[0].text, 'Edited for every store');
  assert.equal((await api('PATCH', '/api/admin/promotions/seed-promotion-christmas', { body: { master } })).status, 200);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Sales Promos: the first tab, no promotion settings; a pharmacy\'s own copy (offer, brands, end date by date picker) drives the preview and its screens; others keep the defaults in their own colours; a past date is only a hint (Personalisation Hub schedules it)', async () => {
  const { ctx, page, errors, firstTab } = await open(undefined, { stay: true, date: '2026-11-26T10:00:00' });
  assert.equal(firstTab, 'seed-promotion-sale');
  await pickPh(page, 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#dpTabs button:has-text("Sales Promos")');
  // A built-in like Morning, Afternoon and Closed: no promotion settings section (so no Delete either).
  assert.equal(await page.isHidden('#promoMeta'), true);
  assert.deepEqual(await page.$$eval('#tl button', (b) => b.map((x) => x.textContent)), ['1The brands', '2The offer']);
  assert.match(await page.textContent('#tlTime'), / 10\.0s · 2 scenes/);
  assert.equal(await page.textContent('#pbSecs'), '11s');
  // The defaults (the Big Brand Sale), drawn by the screen's own template.
  await page.click('#playBtn'); // pause
  await page.click('#tl button[data-i="0"]');
  assert.deepEqual(await page.$$eval('#screen .sl-nm', (n) => n.map((x) => x.textContent)), ['TOSHI', 'CETAPHIL', 'NATIO', 'BLACKMORES']);
  assert.equal(await page.textContent('#screen .sl-l2'), 'SALE');
  assert.equal(await page.textContent('#screen .sl-c2'), 'Finishes Wednesday 2nd December');
  await page.click('#tl button[data-i="1"]');
  assert.equal(await page.textContent('#screen .sl-pd'), 'Wednesday 2nd December');
  assert.equal(await page.textContent('#slEndTx'), 'eventWednesday 2nd December');
  // Offer 25, one brand removed and another added, a new end date from the date picker: preview, caption, panel and
  // footer follow, with the right weekday.
  await page.fill('#slVal', '25');
  await page.waitForFunction(() => document.querySelector('#screen .sl-val').textContent === '25');
  await page.click('#slBrands .slbrand[data-b="1"] .del');
  await page.click('#slAdd');
  await page.fill('#slB3', 'SWISSE');
  await page.fill('#slEnd', '2026-12-09');
  await page.waitForFunction(() => document.querySelector('#screen .sl-pd').textContent === 'Wednesday 9th December');
  assert.equal(await page.textContent('#slEndTx'), 'eventWednesday 9th December');
  assert.equal(await page.inputValue('#slCap2'), 'Finishes Wednesday 9th December');
  assert.equal(await page.inputValue('#slF1'), 'BIG BRAND SALE · UP TO 25% OFF');
  assert.equal(await page.textContent('#screen .sl-foot .f2'), 'Finishes Wednesday 9th December');
  assert.equal(await page.textContent('#screen .sl-brands'), 'TOSHI · NATIO · BLACKMORES · SWISSE');
  await settle(page);
  const rec = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.content['seed-promotion-sale'].sale;
  assert.deepEqual([rec.value, rec.brands, rec.endDate], [25, ['TOSHI', 'NATIO', 'BLACKMORES', 'SWISSE'], '2026-12-09']);
  const pub = (await api('GET', '/api/screens/VIC-MP-001?promo=sale', { token: '' })).body.promotions.sale;
  assert.deepEqual([pub.template.kind, pub.content.sale.value], ['sale', 25]);
  // Footer written by hand.
  await page.check('#slFtOwn');
  await page.fill('#slF1', 'Our biggest sale');
  await page.waitForFunction(() => document.querySelector('#screen .sl-foot .f1').textContent === 'Our biggest sale');
  await page.uncheck('#slFtOwn');
  await page.waitForFunction(() => document.querySelector('#screen .sl-foot .f1').textContent === 'BIG BRAND SALE · UP TO 25% OFF');
  // Another pharmacy keeps the defaults, in its own colours; Beaumaris's edits are not there.
  await pickPh(page, 'seed-pharmacy-edithvale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-003');
  await page.click('#dpTabs button:has-text("Sales Promos")');
  assert.equal(await page.inputValue('#slVal'), '30');
  assert.equal(await page.inputValue('#slEnd'), '2026-12-02');
  assert.equal(await page.$$eval('#slBrands .slbrand', (r) => r.length), 4);
  const primary = await page.evaluate(() => window.pharmacyAdmin.state.cur.colours.primary);
  assert.equal(await page.$eval('#screen', (e) => e.style.getPropertyValue('--s-p')), primary);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-edithvale')).body.content['seed-promotion-sale'], undefined, 'nothing saved for it');
  // Back on Beaumaris: an end date before today ("yesterday"). Personalisation Hub schedules the sale, so nothing reads
  // as a schedule: no "Sale has ended" on the tab or at the top, just one small hint under the date field, and the
  // preview still plays the sale with that date's own weekday.
  await pickPh(page, 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#dpTabs button:has-text("Sales Promos")');
  assert.equal(await page.isVisible('#slEndPast'), false);
  await page.fill('#slEnd', '2026-11-25');
  await page.waitForSelector('#slEndPast');
  assert.equal(await page.textContent('#slEndPast'), 'This date has passed. The screen still plays whenever Personalisation Hub schedules it.');
  assert.equal(await page.getAttribute('#slEnd', 'aria-describedby'), 'slEndPast');
  assert.equal(await page.textContent('#dpTabs button[data-dp="seed-promotion-sale"]'), 'sellSales Promos');
  assert.equal(await page.$('#saleEnded'), null);
  assert.doesNotMatch(await page.textContent('#dpBody'), /Sale has ended|Morning or Afternoon/);
  await page.waitForFunction(() => document.querySelector('#screen .sl-pd') && document.querySelector('#screen .sl-pd').textContent === 'Wednesday 25th November');
  assert.equal(await page.textContent('#screen .sl-foot .f2'), 'Finishes Wednesday 25th November');
  // A future date: the hint goes. (And puts the copy back for the other tests.)
  await page.fill('#slEnd', '2026-12-02');
  await page.waitForSelector('#slEndPast', { state: 'detached' });
  await page.fill('#slVal', '30');
  await settle(page);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Download MP4: on the Pause row at 1024, 1180 and 390px; disabled with a tooltip until a pharmacy with a screen device ID is picked; downloads that pharmacy\'s MP4', async () => {
  for (const viewport of [{ width: 1024, height: 768 }, { width: 1180, height: 820 }, { width: 390, height: 800 }]) {
    const { ctx, page, errors } = await open('dev-admin', { viewport, stay: true });
    for (const or of ['portrait', 'landscape']) {
      await page.click(`#orTabs [data-or="${or}"]`);
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => {
        const row = document.querySelector('.controls').getBoundingClientRect();
        const rs = ['playBtn', 'pvData', 'pvInfo', 'dlBtn'].map((id) => document.getElementById(id).getBoundingClientRect());
        const c = rs.map((r) => (r.top + r.bottom) / 2);
        return { sameLine: c.every((x) => Math.abs(x - c[0]) <= 1), inside: rs.every((r) => r.left >= row.left - 0.5 && r.right <= row.right + 0.5), afterLabel: rs[3].left >= rs[2].right, icon: document.getElementById('dlIc').textContent, name: document.getElementById('dlTx').textContent, overflow: document.documentElement.scrollWidth - innerWidth };
      });
      const where = `${viewport.width}px ${or}: ${JSON.stringify(m)}`;
      assert.ok(m.sameLine && m.inside && m.afterLabel, `Pause, the label and Download MP4 on one line, inside the row: ${where}`);
      assert.equal(m.icon, 'download', where);
      assert.equal(m.name, 'Download MP4', `named for screen readers even as an icon: ${where}`);
      assert.equal(m.overflow, 0, where);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // The video reads the store's data through the PH API proxy, as a screen does: it needs a token saved.
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { token: 'dl-test-token-1234' } })).status, 200);
  const { ctx, page, errors } = await open('dev-admin', { stay: true });
  // The master template is not a pharmacy: disabled, and the tooltip says what to do.
  await pickPh(page, '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  await page.waitForFunction(() => document.getElementById('dlBtn').getAttribute('aria-disabled') === 'true');
  assert.match(await page.getAttribute('#dlBtn', 'title'), /Pick a pharmacy/);
  assert.equal(await page.isEnabled('#dlBtn'), false, 'disabled for assistive technology too');
  await page.click('#dlBtn', { force: true });
  assert.equal(await page.isVisible('#dlMsg'), false, 'a disabled click does nothing');
  // A pharmacy with no screen device ID: disabled, the tooltip says to add it in Settings. Settings → Screen device ID.
  await pickPh(page, 'seed-pharmacy-aspendale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-002');
  await page.click('#setBtn');
  assert.equal(await page.inputValue('#sDev'), 'DEVICE-VIC-MP-002');
  // The ID is taken on Enter, paste or leaving the field (Settings → Screen device ID); clearing it saves at once.
  await page.fill('#sDev', '');
  await page.press('#sDev', 'Enter');
  await page.waitForFunction(() => /screen device ID in Settings/.test(document.getElementById('dlBtn').title));
  assert.equal(await page.getAttribute('#dlBtn', 'aria-disabled'), 'true');
  await settle(page);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-aspendale')).body.device, undefined, 'cleared on the server');
  await page.fill('#sDev', 'DEVICE-VIC-MP-002');
  await page.press('#sDev', 'Enter'); // checked with Personalisation Hub (its store is VIC-MP-002), then saved
  await page.waitForSelector('#sDevInfo [data-dev="live"]');
  await settle(page);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-aspendale')).body.device, 'DEVICE-VIC-MP-002', 'saved on the server');
  await page.click('#setBtn');
  // Beaumaris, Sales Promos, portrait: progress while it is made, then the file, named as the ticket says.
  await pickPh(page, 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#dpTabs button[data-dp="seed-promotion-sale"]');
  await page.click('#orTabs [data-or="portrait"]');
  await page.waitForFunction(() => document.getElementById('dlBtn').getAttribute('aria-disabled') === 'false');
  assert.match(await page.getAttribute('#dlBtn', 'title'), /uses the saved version/);
  const download = page.waitForEvent('download', { timeout: 180000 });
  await page.click('#dlBtn');
  await page.waitForFunction(() => document.getElementById('dlBtn').getAttribute('aria-busy') === 'true');
  assert.equal(await page.getAttribute('#dlBtn', 'aria-disabled'), 'true', 'cannot be clicked twice');
  assert.equal(await page.textContent('#dlTx'), 'Preparing video…');
  assert.match(await page.textContent('#dlMsg'), /Preparing video…/);
  const d = await download;
  // The name follows the pharmacy's saved name, which an earlier test in this file changes ("Beaumaris Pharmacy
  // Plus"), so the expected name is built from the name it has now, by the same rule (src/video/format.js slug).
  const phName = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.name;
  const want = new RegExp(`^${videoSlug(phName)}-sales-promos-portrait-\\d+s_android\\.mp4$`);
  assert.match(d.suggestedFilename(), want);
  assert.match(d.suggestedFilename(), /^beaumaris-pharmacy(-[a-z0-9]+)*-sales-promos-portrait-\d+s_android\.mp4$/);
  await page.waitForFunction(() => document.getElementById('dlBtn').getAttribute('aria-busy') === 'false');
  assert.equal(await page.textContent('#dlTx'), 'Download MP4');
  assert.equal(await page.textContent('#dlMsg'), `Downloaded: ${d.suggestedFilename()}`);
  // A failure is a plain message and the button is usable again.
  await page.route('**/api/admin/videos', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: { code: 'video-busy', message: 'A video is already being made. Try again in a minute.' } }) }));
  await page.click('#dlBtn');
  await page.waitForFunction(() => document.getElementById('dlMsg').classList.contains('err'));
  assert.equal(await page.textContent('#dlMsg'), 'A video is already being made. Try again in a minute.');
  assert.equal(await page.getAttribute('#dlBtn', 'aria-disabled'), 'false');
  // A job the server stops answering for (a 401 once the sign-in has ended) stops waiting at once, with a plain
  // message, and the button is usable again: it never stays on "Preparing video…".
  await page.unroute('**/api/admin/videos');
  await page.route('**/api/admin/videos', (r) => r.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ id: 'job-x', status: 'queued', progress: 0, orientation: 'portrait' }) }));
  let polls = 0;
  await page.route('**/api/admin/videos/job-x', (r) => { polls++; return r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthenticated', message: 'Sign in first' } }) }); });
  await page.click('#dlBtn');
  await page.waitForFunction(() => document.getElementById('dlMsg').classList.contains('err'), null, { timeout: 15000 });
  assert.match(await page.textContent('#dlMsg'), /sign-in has ended/);
  assert.equal(polls, 1, 'a 401 is not polled again');
  assert.equal(await page.getAttribute('#dlBtn', 'aria-busy'), 'false');
  assert.equal(await page.getAttribute('#dlBtn', 'aria-disabled'), 'false');
  await page.unroute('**/api/admin/videos');
  await page.unroute('**/api/admin/videos/job-x');
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ── Settings → Screen device ID (ticket LCmvnIfZA6ZoVjLr7p8P): the store's details read live from Personalisation Hub
// (the dev server's mock Location API, through the real proxy), the pharmacy filled in from them, and every preview
// drawn with them. ──
const EXAMPLE_DEVICE = DEV_DEVICES.beaumaris; // the test site's Beaumaris screen
const paste = (page, sel, text) => page.evaluate(([s, t]) => {
  const e = document.querySelector(s); e.focus(); e.value = t;
  e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: t }));
}, [sel, text]);
const enter = async (page, sel, text) => { await page.fill(sel, text); await page.press(sel, 'Enter'); };
const devInfo = (page) => page.textContent('#sDevInfo');
// Shown and usable: an input that can be typed in, or a button that can be clicked.
const canEdit = async (page, sel) => (await page.isVisible(sel)) && (await page.$eval(sel, (e) => (e.matches('input') ? !e.readOnly && !e.disabled : !e.disabled)));

test('Screen device ID: the first field of Settings; fits at 1024, 1180 and 390px with the live pill on the Pause row', async () => {
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { token: 'device-id-token-1234' } })).status, 200);
  for (const viewport of [{ width: 1024, height: 768 }, { width: 1180, height: 820 }, { width: 390, height: 800 }]) {
    const { ctx, page, errors } = await open('dev-admin', { viewport });
    await pickPh(page, 'seed-pharmacy-vic-mp-001');
    await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
    await page.waitForFunction(() => document.getElementById('pvData').textContent === 'Live opening hours');
    const row = await page.evaluate(() => {
      const r = document.querySelector('.controls').getBoundingClientRect();
      const rs = ['playBtn', 'pvData', 'pvInfo', 'dlBtn'].map((id) => document.getElementById(id).getBoundingClientRect());
      const c = rs.map((x) => (x.top + x.bottom) / 2);
      return { sameLine: c.every((x) => Math.abs(x - c[0]) <= 1), inside: rs.every((x) => x.left >= r.left - 0.5 && x.right <= r.right + 0.5), cut: document.getElementById('pvData').scrollWidth > document.getElementById('pvData').clientWidth };
    });
    assert.ok(row.sameLine && row.inside && !row.cut, `${viewport.width}px: ${JSON.stringify(row)}`);
    await page.click('#setBtn');
    await page.waitForSelector('#sDevInfo [data-dev="live"]');
    const m = await page.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      // Its device ID is verified, so the name and store code have no inputs: PH's values show under the field.
      const card = box('detailsCard'), dev = box('sDev'), info = box('sDevInfo'), check = box('sDevCheck');
      const first = document.querySelector('#detailsCard .sect').nextElementSibling;
      return { first: first && first.id, above: dev.bottom <= info.top && document.getElementById('sName').offsetParent === null, wide: dev.right - card.left > (card.right - card.left) * 0.75,
        inside: [dev, info, check, box('delBtn'), box('addBtn')].every((x) => x.left >= card.left - 0.5 && x.right <= card.right + 0.5),
        overflow: document.documentElement.scrollWidth - innerWidth, help: document.getElementById('sDevHelp').textContent };
    });
    const where = `${viewport.width}px: ${JSON.stringify(m)}`;
    assert.equal(m.first, 'sDevRow', `the first field of the pharmacy's details: ${where}`);
    assert.ok(m.above, where);
    assert.equal(m.inside, true, where);
    assert.equal(m.overflow, 0, where);
    if (viewport.width > 600) assert.ok(m.wide, `full width: ${where}`);
    assert.equal(m.help, "Paste the Personalisation Hub device ID of one of this pharmacy's screens. Its store details are then read live from Personalisation Hub.");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('Screen device ID: a pasted ID is read from Personalisation Hub and shown under the field; once verified, every value PH supplies is read-only and kept by the config API; every preview uses the live data', async () => {
  const { ctx, page, errors } = await open();
  await pickPh(page, 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#setBtn');
  // No device ID: a prompt in Settings, a marker in the pharmacy list, sample data in the preview.
  await enter(page, '#sDev', '');
  await settle(page);
  assert.equal(await deviceOf('seed-pharmacy-vic-mp-001'), undefined);
  assert.match(await page.textContent('#sDevInfo [data-dev="warn"]'), /No screen device ID yet\. Until one is added, the preview shows sample data and Download MP4 is off\./);
  assert.match(await page.$eval('#storeSel option:checked', (o) => o.textContent), /Beaumaris Pharmacy.* · VIC-MP-001 · no screen device ID$/);
  assert.equal(await page.textContent('#pvData'), 'Sample opening hours');
  assert.match(await page.textContent('#pvTip'), /add its Screen device ID in Settings\./);
  // Test step 1: with no device ID, name, store code, the tokens and the logo upload are all shown and editable.
  for (const id of ['#sName', '#sCode', '#tokList input[data-token="Suburb"]', '#logoBtn']) assert.equal(await canEdit(page, id), true, id);
  assert.equal(await page.isVisible('#sDevSum'), false);
  // A name typed by hand and a suburb set by hand, both different from Personalisation Hub's.
  await page.fill('#sName', 'Beaumaris Pharmacy Plus');
  await page.fill('#tokList input[data-token="Suburb"]', 'Sandringham');
  await settle(page);
  // Test step 2: paste the test site's example ID: the store's details appear under the field, marked live.
  await paste(page, '#sDev', EXAMPLE_DEVICE);
  await page.waitForFunction((d) => window.pharmacyAdmin.state.cur.device === d, EXAMPLE_DEVICE);
  const info = await devInfo(page);
  for (const want of ['Live from Personalisation Hub', 'Beaumaris Pharmacy', 'VIC-MP-001', '1A East Concourse, Beaumaris, Victoria', '03 9589 2676', 'Australia/Melbourne', M.storeSummary(CAMPAIGN_DEVICES['DEVICE-VIC-MP-001']).today, 'None in Personalisation Hub']) assert.ok(info.includes(want), `${want} in ${info}`);
  assert.match(info, /· read \d{1,2}:\d{2} [ap]m/);
  await settle(page);
  assert.equal(await deviceOf('seed-pharmacy-vic-mp-001'), EXAMPLE_DEVICE, 'saved: the store is this pharmacy\'s');
  assert.doesNotMatch(await page.$eval('#storeSel option:checked', (o) => o.textContent), /no screen device ID/);
  // PH's values replace the typed ones and show as read-only text next to the ID; their inputs are gone.
  const readOnly = async () => {
    await page.waitForSelector('#sDevSum');
    assert.equal(await page.textContent('#sDevSum'), 'Beaumaris Pharmacy · VIC-MP-001 · Beaumaris');
    for (const id of ['#sName', '#sCode']) assert.equal(await page.isVisible(id), false, `${id} has no input`);
    const shown = await page.$$eval('#tokList input[data-token]', (l) => l.filter((e) => e.offsetParent).map((e) => e.dataset.token));
    for (const t of ['Suburb', 'State', 'Phone', 'StoreCode']) assert.ok(!shown.includes(t), `no input for \${${t}}: ${shown}`);
    // Test step 3: Personalisation Hub has no logo for Beaumaris, so the logo upload stays.
    assert.equal(await page.isVisible('#logoBtn'), true);
    assert.equal(await page.isVisible('#logoPh'), false);
    assert.match(await page.textContent('#sDevInfo dd[data-f="Suburb"]'), /Beaumaris\s*\$\{Suburb\}/);
    assert.match(await page.textContent('#sDevInfo dd[data-f="Store name"]'), /Beaumaris Pharmacy\s*\$\{StoreName\}/);
  };
  await readOnly();
  const rec = (await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body;
  assert.equal(rec.name, 'Beaumaris Pharmacy');
  assert.equal((rec.tokens || {}).Suburb, undefined, 'the hand-set suburb is dropped, so screens show PH\'s');
  assert.deepEqual(rec.phFields, ['name', 'storeCode', 'Suburb', 'State', 'Phone', 'StoreCode']);
  assert.equal(((await api('GET', '/api/screens/VIC-MP-001', { token: null })).body.tokens || {}).Suburb, undefined, 'screens get PH\'s suburb');
  // Test step 5: the config API keeps PH's values whatever a save sends.
  const kept = await api('PATCH', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001', { body: { name: 'Somewhere Else', storeCode: 'VIC-MP-099', tokens: { Suburb: 'Testville' } } });
  assert.equal(kept.status, 200);
  assert.deepEqual([kept.body.name, kept.body.storeCode, (kept.body.tokens || {}).Suburb], ['Beaumaris Pharmacy', 'VIC-MP-001', undefined]);
  // Test step 4: still read-only after a reload.
  await page.reload();
  await toEditor(page);
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await page.click('#setBtn');
  await page.waitForSelector('#sDevInfo [data-dev="live"]');
  await readOnly();
  // Test step 7: clearing the device ID brings every input back; then it is entered again.
  await enter(page, '#sDev', '');
  await page.waitForFunction(() => !window.pharmacyAdmin.state.cur.device);
  for (const id of ['#sName', '#sCode', '#tokList input[data-token="Suburb"]', '#logoBtn']) assert.equal(await canEdit(page, id), true, `${id} back`);
  assert.equal(await page.isVisible('#sDevSum'), false);
  await settle(page);
  assert.equal((await api('GET', '/api/admin/pharmacies/seed-pharmacy-vic-mp-001')).body.phFields, undefined);
  // Test step 6: an ID that does not resolve says so, and the inputs stay editable.
  await enter(page, '#sDev', 'NO-SUCH-DEVICE-123');
  await page.waitForFunction(() => /Personalisation Hub does not know this device/.test(document.getElementById('sDevInfo').textContent));
  for (const id of ['#sName', '#sCode', '#tokList input[data-token="Suburb"]']) assert.equal(await canEdit(page, id), true, `${id} after an unknown ID`);
  await paste(page, '#sDev', EXAMPLE_DEVICE);
  await page.waitForFunction((d) => window.pharmacyAdmin.state.cur.device === d, EXAMPLE_DEVICE);
  await readOnly();
  await settle(page);
  // Every promotion, both orientations: the live store data, and the pill says so.
  await page.click('#setBtn');
  await page.click('#playBtn'); // pause
  for (const tab of ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Christmas', "New Year's", 'Australia Day', "Valentine's Day", 'Easter', 'Anzac Day']) {
    await page.click(`#dpTabs button:has-text("${tab}")`);
    for (const or of ['portrait', 'landscape']) {
      await page.click(`#orTabs [data-or="${or}"]`);
      await page.waitForTimeout(80);
      const where = `${tab} ${or}`;
      assert.equal(await page.textContent('#pvData'), 'Live opening hours', where);
      const screen = await page.textContent('#screen');
      assert.doesNotMatch(screen, /Preview unavailable/, where);
      if (tab === 'Closed') {
        assert.match(screen, /8\.30am – 7\.00pm/, `Beaumaris's own weekday hours: ${where}`);
        assert.doesNotMatch(screen, /9\.00am – 5\.30pm/, `not the sample hours: ${where}`);
      }
    }
  }
  assert.match(await page.textContent('#pvTip'), /^Read from Personalisation Hub for Beaumaris Pharmacy at \d{1,2}:\d{2} [ap]m\./);
  // Personalisation Hub cannot be reached: the last read is kept, and says when it was read. The preview keeps it.
  const host = new URL((await api('GET', '/api/settings/ph-api')).body.settings.baseUrls[0]).host;
  dev.downHosts.add(host);
  try {
    await page.click('#setBtn');
    await page.click('#sDevCheck');
    await page.waitForSelector('#sDevInfo [data-dev="warn"]');
    assert.match(await devInfo(page), /Personalisation Hub could not be reached\. Showing the details read at \d{1,2}:\d{2} [ap]m\./);
    assert.match(await devInfo(page), /Last read from Personalisation Hub/);
    assert.equal(await page.textContent('#pvData'), 'Live opening hours');
  } finally { dev.downHosts.delete(host); }
  await page.click('#sDevCheck');
  await page.waitForFunction(() => /Live from Personalisation Hub/.test(document.getElementById('sDevInfo').textContent));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Screen device ID: another store\'s device, a malformed ID, an unknown ID and an unset API each say so and are not saved; a new pharmacy starts from a device ID alone', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#setBtn');
  await page.selectOption('#storeSel', 'seed-pharmacy-edithvale');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-003');
  const saved = await deviceOf('seed-pharmacy-edithvale');
  // Beaumaris's device on Edithvale: refused in plain words.
  await paste(page, '#sDev', EXAMPLE_DEVICE);
  await page.waitForSelector('#sDevInfo [data-dev="err"]');
  assert.equal((await devInfo(page)).replace(/^error/, ''), 'This device belongs to Beaumaris Pharmacy (VIC-MP-001), not this pharmacy. The device ID was not saved.');
  assert.equal(await page.getAttribute('#sDev', 'aria-invalid'), 'true');
  // Malformed, and well-formed but unknown: each its own message.
  await enter(page, '#sDev', 'not a device!');
  await page.waitForFunction(() => /not a valid screen device ID/.test(document.getElementById('sDevInfo').textContent));
  await enter(page, '#sDev', 'NO-SUCH-DEVICE-123');
  await page.waitForFunction(() => /Personalisation Hub does not know this device/.test(document.getElementById('sDevInfo').textContent));
  await settle(page);
  assert.equal(await deviceOf('seed-pharmacy-edithvale'), saved, 'none of them saved');
  // The PH API not set up: held, not saved, until it can be checked; Check again then saves it.
  assert.equal((await api('DELETE', '/api/settings/ph-api/token')).status, 200);
  await enter(page, '#sDev', 'TEST-LATE-NIGHT');
  await page.waitForSelector('#sDevInfo [data-dev="warn"]');
  assert.match(await devInfo(page), /The Personalisation Hub API is not set up\..*Not saved yet/);
  await settle(page);
  assert.equal(await deviceOf('seed-pharmacy-edithvale'), saved);
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { token: 'device-id-token-1234' } })).status, 200);
  await page.click('#sDevInfo [data-dev-retry]');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.device === 'TEST-LATE-NIGHT');
  await settle(page);
  assert.equal(await deviceOf('seed-pharmacy-edithvale'), 'TEST-LATE-NIGHT');
  await enter(page, '#sDev', saved || '');
  await page.waitForFunction((d) => (window.pharmacyAdmin.state.cur.device || '') === d, saved || ''); // checked, then saved
  await settle(page);
  assert.equal(await deviceOf('seed-pharmacy-edithvale'), saved);
  // Add pharmacy: the device ID field takes the focus; pasting one fills in the rest and creates the pharmacy.
  await page.click('#addBtn');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'sDev');
  await paste(page, '#sDev', DEV_DEVICES.newStore);
  await page.waitForSelector('#sDevSum');
  assert.equal(await page.inputValue('#sName'), 'Brighton Pharmacy');
  assert.equal(await page.inputValue('#sCode'), 'VIC-MP-006');
  assert.equal(await page.textContent('#sDevSum'), 'Brighton Pharmacy · VIC-MP-006 · Brighton 3186');
  for (const id of ['#sName', '#sCode']) assert.equal(await page.isVisible(id), false, `${id}: from Personalisation Hub, no input`);
  await page.waitForFunction(() => !!window.pharmacyAdmin.state.cur.id);
  await settle(page);
  const made = (await api('GET', '/api/admin/pharmacies')).body.find((p) => p.storeCode === 'VIC-MP-006');
  assert.ok(made, 'created');
  assert.equal(made.name, 'Brighton Pharmacy');
  assert.equal(made.device, DEV_DEVICES.newStore);
  assert.deepEqual(made.phFields, ['name', 'storeCode', 'Suburb', 'State', 'Phone', 'StoreCode']);
  // A new pharmacy from a device whose store is already set up is refused, naming it.
  await page.click('#addBtn');
  for (const id of ['#sName', '#sCode']) assert.equal(await canEdit(page, id), true, `${id}: a new pharmacy has its inputs`);
  await paste(page, '#sDev', 'DEVICE-VIC-MP-002');
  await page.waitForFunction(() => /already set up here as Aspendale Pharmacy/.test(document.getElementById('sDevInfo').textContent));
  assert.equal(await page.inputValue('#sCode'), '');
  assert.equal(await canEdit(page, '#sCode'), true, 'not verified: still editable');
  assert.equal((await api('DELETE', `/api/admin/pharmacies/${made.id}`)).status < 300, true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('special opening hours: the editor\'s preview plays what the screen plays, and a bar message is never previewed on a closed special day', async () => {
  // Beaumaris with its Screen device ID: live data from the dev server's PH mock, which carries its special hours
  // (Christmas Eve to Australia Day). 26 Nov 2026, noon in Melbourne.
  const NOV26 = '2026-11-26T01:00:00Z';
  const { ctx, page, errors } = await open('dev-admin', { date: NOV26 });
  await pickPh(page, 'seed-pharmacy-vic-mp-001');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  if (await page.evaluate(() => window.pharmacyAdmin.state.cur.device) !== EXAMPLE_DEVICE) {
    await page.click('#setBtn');
    await paste(page, '#sDev', EXAMPLE_DEVICE);
    await page.waitForFunction((d) => window.pharmacyAdmin.state.cur.device === d, EXAMPLE_DEVICE);
    await settle(page);
    await page.click('#setBtn');
  }
  await page.waitForFunction(() => document.getElementById('pvData').textContent === 'Live opening hours');
  await page.click('#playBtn'); // pause
  await page.click('#dpTabs button:has-text("Closed")');
  await page.waitForTimeout(80);
  const editorScenes = await page.$$eval('#tl button .lb', (b) => b.map((x) => x.textContent.replace(/^\d+/, '')));
  const preview = await page.textContent('#screen');
  assert.match(preview, /Christmas Day/, 'the special hours are listed in the preview');
  // Every scene of the preview: never "Please call to confirm" beside the confirmed special hours.
  for (let i = 0; i < editorScenes.length; i++) {
    await page.click(`#tl button[data-i="${i}"]`);
    assert.doesNotMatch(await page.textContent('#screen'), /Please call to confirm/, `preview scene ${i + 1}`);
  }
  // The screen itself, same device and date: the same scenes.
  const sctx = await browser.newContext({ viewport: { width: 540, height: 960 } });
  const sp = await sctx.newPage();
  await sp.clock.setFixedTime(new Date(NOV26));
  await sp.goto(`${dev.base}/pharmacy-screen.html?device=${EXAMPLE_DEVICE}&promo=closed&scene=0`);
  await sp.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready && window.pharmacyScreen.info, null, { timeout: 20000 });
  const screenScenes = await sp.evaluate(() => window.pharmacyScreen.info.scenes);
  await sctx.close();
  assert.deepEqual(editorScenes, screenScenes);
  assert.equal(editorScenes.length, 2);
  assert.deepEqual(errors, []);
  await ctx.close();
  // Christmas Day (closed in PH): "While open" previews the next real open time, not a closed bar; "After closing"
  // is still closed.
  const x = await open('dev-admin', { date: '2026-12-25T01:00:00Z' });
  await pickPh(x.page, 'seed-pharmacy-vic-mp-001');
  await x.page.waitForFunction(() => window.pharmacyAdmin.state.cur.storeCode === 'VIC-MP-001');
  await x.page.waitForFunction(() => document.getElementById('pvData').textContent === 'Live opening hours');
  await x.page.click('#playBtn');
  const bar = () => x.page.$eval('#screen .s-foot .f1', (e) => e.textContent.trim());
  await x.page.click('#barTabs button:text-is("While open")');
  assert.match(await bar(), /^Open today until \d/);
  await x.page.click('#barTabs button:text-is("After closing")');
  assert.match(await bar(), /^Closed now$/);
  assert.deepEqual(x.errors, []);
  await x.ctx.close();
});

test('landscape wording: the orientation tabs show and edit each wording separately, and the preview follows', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#playBtn'); // pause
  await pickPh(page, '__master');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  await page.click('#dpTabs button:has-text("Afternoon")');
  await page.click('#tl button[data-i="0"]');
  const text = (sel) => page.$eval(`#screen ${sel}`, (e) => e.textContent.replace(/\s+/g, ' ').trim());
  // Portrait: the shared wording, no landscape note.
  assert.equal(await page.inputValue('#dit'), 'Three reasons to walk in');
  assert.equal(await page.$('#landNote'), null);
  assert.equal(await text('.s-title'), 'Three reasons to walk in');
  // Landscape: the in-store wording, with the shared wording as each field's placeholder.
  await page.click('#orTabs button[data-or="landscape"]');
  await page.waitForFunction(() => document.getElementById('screen').classList.contains('land') && document.getElementById('landNote'));
  assert.equal(await page.inputValue('#dit'), 'Our services');
  assert.equal(await page.getAttribute('#dit', 'placeholder'), 'Three reasons to walk in');
  assert.equal(await page.inputValue('#s1line2'), 'Talk to us today');
  assert.equal(await page.getAttribute('#s1line2', 'placeholder'), 'Talk to us on your way home');
  assert.equal(await page.inputValue('#s2sub'), 'Ask us to book');
  assert.equal(await page.inputValue('#cl4'), '');
  assert.equal(await page.getAttribute('#cl4', 'placeholder'), 'Trusted local care since 1952');
  assert.equal(await page.$eval('#cl1', (e) => e.textContent), 'Speak to your pharmacist');
  await page.waitForFunction(() => document.querySelector('#screen .s-title').textContent === 'Our services');
  // An edit in landscape changes the landscape wording only.
  await page.fill('#cl3', 'Ask us about our services');
  await settle(page);
  let master = (await api('GET', '/api/admin/promotions/seed-promotion-afternoon')).body.master;
  assert.equal(master.close.landscape.line1, 'Ask us about our services');
  assert.equal(master.close.line1, 'We look forward to seeing you');
  // Emptied, a landscape field falls back to the shared wording.
  await page.fill('#dis', '');
  await settle(page);
  master = (await api('GET', '/api/admin/promotions/seed-promotion-afternoon')).body.master;
  assert.deepEqual(master.landscape, { introTitle: 'Our services' });
  assert.equal(master.introSub, 'No fuss. Just ask in store.');
  await page.waitForFunction(() => document.querySelector('#screen .s-sub').textContent === 'No fuss. Just ask in store.');
  // The screens get it: a pharmacy that inherits the master.
  const scr = (await api('GET', '/api/screens/VIC-MP-002?promo=afternoon', { token: null })).body;
  assert.equal(scr.promotions.afternoon.content.close.landscape.line1, 'Ask us about our services');
  // Back in portrait: the shared wording, untouched.
  await page.fill('#dis', 'Speak to your pharmacist');
  await settle(page);
  await page.click('#orTabs button[data-or="portrait"]');
  await page.waitForFunction(() => !document.getElementById('screen').classList.contains('land') && !document.getElementById('landNote'));
  assert.equal(await page.inputValue('#cl3'), 'We look forward to seeing you');
  assert.equal(await page.inputValue('#dis'), 'No fuss. Just ask in store.');
  assert.equal(await text('.s-sub'), 'No fuss. Just ask in store.');
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ── Business type (REQUIREMENTS.md item 45) ──
const pickerTexts = async (page, q = '') => {
  if (await page.isHidden('#svcPick')) await page.click('#addSlot');
  await page.fill('#svcQ', q);
  return page.$$eval('#svcList .svc b', (l) => l.map((e) => e.textContent));
};
const services = async () => (await api('GET', '/api/admin/services')).body;

test('Business type: existing pharmacies are Pharmacy; a new dentist and medical centre get their own content, services and labels', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#setBtn');
  assert.equal(await page.inputValue('#sType'), 'pharmacy');
  assert.deepEqual(await page.$$eval('#sType option', (o) => o.map((x) => x.textContent)), ['Pharmacy', 'Dentist', 'Medical centre']);
  const library = await services();
  for (const [type, name, code, label] of [['dentist', 'Example Dental', 'DEN-E2E', 'Practice'], ['medical-centre', 'Example Medical', 'MED-E2E', 'Medical centre']]) {
    if (await page.isHidden('#settingsView')) await page.click('#setBtn');
    await page.click('#addBtn');
    await page.selectOption('#sType', type);
    assert.equal((await page.textContent('#detailsCard .sect')).trim(), `${label} details`);
    assert.equal((await page.textContent('#detailsCard label:has(#sName) > span')).trim(), `${label} name * \${StoreName}`);
    await page.fill('#sName', name);
    await page.fill('#sCode', code);
    await settle(page);
    const rec = (await api('GET', '/api/admin/pharmacies')).body.find((p) => p.storeCode === code);
    assert.equal(rec.businessType, type);
    await page.click('#setBtn');
    assert.equal(await page.textContent('#screen .s-mark'), `${label} logo`);
    for (const tab of ['Morning', 'Afternoon']) {
      await page.click(`#dpTabs button:has-text("${tab}")`);
      const body = await page.$eval('#dpBody', (b) => b.textContent + [...b.querySelectorAll('input')].map((i) => i.value).join(' ') + [...b.querySelectorAll('[title]')].map((i) => i.title).join(' '));
      assert.doesNotMatch(body, /pharmac/i, `${type} ${tab}`);
      const mine = library.filter((s) => s.businessType === type);
      assert.deepEqual((await page.$$eval('#slotList .slot-h .hint', (l) => l.map((e) => e.textContent.replace('· ', '')))).filter((l) => !mine.some((s) => s.label === l)), []);
    }
    assert.equal(await page.textContent('#dpBody .inh[data-sec="slots"] .inh-act'), `edit${`Edit for this ${label.toLowerCase()}`}`);
    await page.click('#dpBody .inh-act[data-sec="slots"]');
    await settle(page);
    assert.deepEqual((await pickerTexts(page)).sort(), library.filter((s) => s.businessType === type).map((s) => s.headline).sort());
    assert.ok(await page.$$eval('#svcList .svccat', (l) => l.length) > 1, 'grouped by category');
    if (type === 'dentist') assert.deepEqual(await pickerTexts(page, 'flu'), []);
    // Adding one saves.
    await pickerTexts(page);
    await page.click('#svcList .svc:not([aria-pressed="true"])');
    await settle(page);
    assert.equal((await api('GET', `/api/admin/pharmacies/${rec.id}`)).body.content['seed-promotion-afternoon'].slots.length, 4);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Business type: changing it asks first while its services are in use, and keeps the location\'s own content', async () => {
  const { body: rec } = await api('POST', '/api/admin/pharmacies', { body: { storeCode: 'TYPE-E2E', name: 'Example Corner Store', colours: { primary: '#0a7d5a', accent: '#f2a900' } } });
  const { ctx, page, errors } = await open();
  await pickPh(page, rec.id);
  await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, rec.id);
  await page.click('#dpBody .inh-act[data-sec="greeting"]');
  await settle(page);
  await page.fill('#dit', 'Our own first line');
  await settle(page);
  await page.click('#setBtn');
  await page.selectOption('#sType', 'dentist');
  await page.waitForSelector('#typeDlg[open]');
  assert.match(await page.textContent('#typeDlg'), /Change Example Corner Store to Dentist\?.*Pharmacy services are in use in Morning, Afternoon: Blood pressure/s);
  await page.click('#typeCancel');
  await page.waitForFunction(() => !document.querySelector('#sType').disabled);
  assert.equal(await page.inputValue('#sType'), 'pharmacy');
  assert.equal((await api('GET', `/api/admin/pharmacies/${rec.id}`)).body.businessType, undefined);
  await page.selectOption('#sType', 'dentist');
  await page.click('#typeOk');
  await page.waitForFunction(() => !document.querySelector('#sType').disabled && document.querySelector('#sType').value === 'dentist');
  assert.equal((await api('GET', `/api/admin/pharmacies/${rec.id}`)).body.businessType, 'dentist');
  await page.click('#setBtn');
  assert.equal(await page.inputValue('#dit'), 'Our own first line');
  assert.match(await page.textContent('#slotList'), /Check-up and clean/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Business type: each type has its own master template; a store user has no Business type and the server refuses one', async () => {
  const { ctx, page, errors } = await open();
  await pickPh(page, '__master:medical-centre');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.businessType === 'medical-centre');
  assert.equal(await page.textContent('#masterTx'), 'Default content for every medical centre');
  await page.fill('#dit', 'Edited for medical centres');
  await settle(page);
  const p = (await api('GET', '/api/admin/promotions')).body.find((x) => x.promoId === 'morning');
  assert.equal(p.typeMasters['medical-centre'].introTitle, 'Edited for medical centres');
  assert.notEqual(p.master.introTitle, 'Edited for medical centres');
  assert.equal(p.typeMasters.dentist.introTitle, 'Three ways we can help');
  await page.click('#dpTabs button:has-text("Sales Promos")');
  await page.fill('#slB0', 'ONLY MEDICAL');
  await settle(page);
  const sale = (await api('GET', '/api/admin/promotions')).body.find((x) => x.promoId === 'sale');
  assert.equal(sale.typeMasters['medical-centre'].sale.brands[0], 'ONLY MEDICAL');
  assert.notEqual(sale.master.sale.brands[0], 'ONLY MEDICAL');
  assert.deepEqual(errors, []);
  await ctx.close();
  const store = await api('PATCH', '/api/admin/pharmacies/seed-pharmacy-vic-mp-004', { token: 'dev-store', body: { businessType: 'dentist' } });
  assert.equal(store.status, 403);
});

test('Sales Promos has no SKU, RRP or category inputs; the ones stored before are kept when the copy is edited', async () => {
  const id = 'seed-promotion-sale', at = '/api/admin/pharmacies/seed-pharmacy-vic-mp-003';
  const brandDetails = { natio: { sku: 'NAT-200', rrp: 24.95, category: 'Skincare' } };
  assert.equal((await api('PUT', `${at}/content/${id}`, { body: { sale: { brands: ['NATIO', 'TOSHI'], endDate: '2026-12-31', brandDetails } } })).status, 200);
  const { ctx, page, errors } = await open('dev-admin', { stay: true });
  await pickPh(page, 'seed-pharmacy-vic-mp-003');
  await page.click('#dpTabs button:has-text("Sales Promos")');
  assert.equal(await page.inputValue('#slB0'), 'NATIO');
  assert.doesNotMatch(await page.textContent('#dpBody'), /SKU|RRP|Category/);
  await page.fill('#slB1', 'BLACKMORES');
  await settle(page);
  const saved = (await api('GET', at)).body.content[id].sale;
  assert.deepEqual([saved.brands, saved.brandDetails], [['NATIO', 'BLACKMORES'], brandDetails]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Settings shows the Transaction API only while a sale still waits for it; sending the last one closes it', async () => {
  const TX = 'txn-ingest-editor-token-9876WXYZ';
  const { ctx, page, errors } = await open();
  const settings = async () => {
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/admin/settings/transaction-api'));
    await page.click('#setBtn');
    await answered;
  };
  await settings();
  await page.waitForFunction(() => window.pharmacyAdmin.state.txApi);
  assert.equal(await page.isHidden('#txApiCard'), true, 'nothing waiting: no section');
  await page.click('#setBtn');

  // A sale the last release logged and had not sent.
  const legacy = createLegacyWrites({ store: dev.store });
  const bc = await legacy.addCampaign({ brand: 'Lamisil', campaign: 'Tinea', sku: 'LAM-15G' });
  await dev.store.transaction(async (tx) => { tx.set('settings', 'transactionApi', { baseUrl: null, token: { last4: 'OLD1' }, version: 1 }); });
  const { event } = await legacy.logTap({ uid: 'dev-store', stores: ['VIC-MP-004'] }, { storeCode: 'VIC-MP-004', promoKind: 'brandCampaign', itemId: bc.id, kind: 'sale' });
  await dev.store.transaction(async (tx) => { tx.delete('settings', 'transactionApi'); });

  await settings();
  await page.waitForSelector('#txApiCard:not([hidden])');
  assert.equal(await page.textContent('#txPending'), '1 sale waiting to be sent.');
  assert.match(await page.textContent('#txState'), /No token saved/);
  assert.equal(await page.isHidden('#txSend'), true);
  await page.fill('#txTok', 'refused-token');
  await page.click('#txSave');
  await page.waitForSelector('#txState:has-text("••••oken")');
  await page.click('#txTest');
  await page.waitForSelector('#txErr:has-text("refused the saved token")');
  await page.fill('#txTok', TX);
  await page.click('#txSave');
  await page.waitForSelector('#txState:has-text("••••WXYZ")');
  assert.equal(await page.inputValue('#txTok'), '');
  await page.click('#txTest');
  await page.waitForSelector('#txMsg:has-text("Connected")');
  await page.fill('#txBase', 'https://evil.example.com');
  await page.dispatchEvent('#txBase', 'change');
  await page.waitForSelector('#txErr:has-text("not a Personalisation Hub server")');
  assert.ok(!(await page.content()).includes(TX.slice(0, -4)), 'token not in the page');
  assert.ok(!JSON.stringify(await dev.store.get('settings', 'transactionApi')).includes(TX), 'token not stored in plain text');
  assert.ok(!dev.logLines.join('\n').includes(TX.slice(0, -4)), 'token not in any log line');

  await page.click('#txSend');
  await page.waitForSelector('#txApiCard', { state: 'hidden' });
  assert.equal((await dev.store.get('promoTaps', event.id)).publish.status, 'sent');
  assert.equal(dev.transactionApi.stored.size, 1);
  const refused = await api('PUT', '/api/admin/settings/transaction-api', { body: { token: TX } });
  assert.deepEqual([refused.status, refused.body.error.code], [410, 'retired']);
  assert.deepEqual(errors, []);
  await ctx.close();
});
