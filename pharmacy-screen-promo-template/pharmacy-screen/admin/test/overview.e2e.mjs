// On your screens, the page everyone lands on (REQUIREMENTS.md item 47), end to end on the local dev server with its
// seeded pharmacies: a store user's own promotions, an administrator's every store and store drop-down, the Active /
// Inactive switch, Edit and the way back, the site root with ?store=, that nothing about logging or brand campaigns is
// left, and the layout in the Personalisation Hub content frame.
//
//   npm run test:overview      (needs Playwright's Chromium, like editor.e2e.mjs)

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { createLegacyWrites } = require('../../config-api/test/legacy-writes.js');

const STORE = 'VIC-MP-004';
const PROMOS = ['Sales Promos', 'Morning', 'Afternoon', 'Closed', 'Christmas', "New Year's", 'Australia Day', "Valentine's Day", 'Easter', 'Anzac Day'];
let dev, browser;
const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const stores = async () => (await api('GET', '/api/admin/pharmacies')).body;
const promoId = async (name) => (await api('GET', '/api/admin/promotions')).body.find((p) => p.name === name).id;

before(async () => {
  dev = await startDevServer({ port: 0, quiet: true });
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  if (browser) await browser.close();
  if (dev) await dev.close();
});

// `delay`: every admin API answer reaches the page that many ms after the server gave it, as on a slow connection.
async function open({ token = 'dev-store', viewport = { width: 1210, height: 1000 }, path = '/admin/', delay = 0 } = {}) {
  const ctx = await browser.newContext({ viewport });
  if (delay) {
    await ctx.route('**/api/admin/**', async (route) => {
      try {
        const response = await route.fetch();
        await new Promise((r) => setTimeout(r, delay));
        await route.fulfill({ response });
      } catch (e) { /* the page was reloaded or closed meanwhile */ }
    });
  }
  const page = await ctx.newPage();
  const errors = [], calls = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`); });
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 });
  return { ctx, page, errors, calls };
}
const row = (page, name, store = '') => page.locator(`.ov-store${store ? `[aria-label="${store}"]` : ''} .pr`, { has: page.locator('.pr-name', { hasText: name }) });
const names = (page) => page.$$eval('.pr .pr-name span:last-child', (b) => b.map((x) => x.textContent));
const view = (page) => page.evaluate(() => window.pharmacyAdmin.view);
const inEditor = (page) => page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur, null, { timeout: 20000 });
const edit = async (r) => { await r.locator('.pf-dots').click(); await r.locator('[role=menuitem]').click(); };
// Back to On your screens: the editor sends its waiting saves first, so the page changes once they have answered.
const back = async (page) => { await page.click('#ovBack'); await page.waitForFunction(() => window.pharmacyAdmin.view === 'overview'); };
const shows = (r, text) => r.locator('.pr-stl', { hasText: new RegExp(`^${text}$`) }).waitFor();
const announced = (page, text) => page.waitForFunction((t) => document.getElementById('ovLive').textContent.includes(t), text);
const waitState = async (storeCode, id, active) => {
  for (let i = 0; i < 50; i++) {
    const s = (await stores()).find((p) => p.storeCode === storeCode);
    if (s.promotionStates && s.promotionStates[id] && s.promotionStates[id].active === active) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${id} never became ${active ? 'active' : 'inactive'} at ${storeCode}`);
};

test('a store user lands on On your screens: only their own promotions, with orientation, state and Edit, and nothing about logging', async () => {
  const { ctx, page, errors, calls } = await open();
  assert.equal(await view(page), 'overview');
  assert.equal(await page.textContent('#pageTitle'), 'On your screens');
  assert.equal(await page.title(), 'On your screens');
  assert.deepEqual(await names(page), PROMOS);
  assert.equal(await page.textContent('#ovCount'), '10 promotions · 3 active');
  assert.equal(await page.isHidden('#ovStore'), true, 'no store drop-down');
  assert.equal(await page.locator('.ov-store h2').count(), 0);
  for (const name of PROMOS) assert.match(await row(page, name).locator('.pr-or').textContent(), /Portrait and landscape/, name);
  for (const name of ['Sales Promos', 'Morning', 'Afternoon']) {
    assert.equal(await row(page, name).locator('[role=switch]').getAttribute('aria-checked'), 'true', name);
    assert.equal(await row(page, name).locator('.pr-stl').textContent(), 'Active');
  }
  // No switch: what decides it, never a claim that it is playing.
  assert.equal(await row(page, 'Closed').locator('.pr-acts').textContent().then((t) => t.includes('Set in Personalisation Hub')), true);
  for (const name of PROMOS.slice(3)) assert.equal(await row(page, name).locator('.pr-set').textContent(), 'Set in Personalisation Hub', name);
  assert.equal(await page.locator('.pr:has(.pr-set) [role=switch]').count(), 0);
  // The three dots hold Edit only.
  await row(page, 'Morning').locator('.pf-dots').click();
  assert.deepEqual(await page.$$eval('.pf-menu:not([hidden]) [role=menuitem]', (b) => b.map((x) => x.lastChild.textContent)), ['Edit']);
  await page.keyboard.press('Escape');
  assert.equal(await row(page, 'Morning').locator('.pf-dots').evaluate((b) => b === document.activeElement), true, 'focus back on the dots');
  const text = await page.evaluate(() => document.getElementById('ovView').textContent + document.getElementById('titlebar').textContent);
  assert.doesNotMatch(text, /playing|live now|\blog\b|enquir|undo|results|record|streak|brand campaign|activity|SKU/i);
  assert.equal(await page.locator('[role=tab]:visible').count(), 0, 'no tabs');
  assert.deepEqual(calls.filter((c) => /promo-|brand-campaigns|transaction/.test(c)), [], 'the stored history is not read');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('an administrator lands on every store; the drop-down picks one, and stays picked after editing', async () => {
  const { ctx, page, errors } = await open({ token: 'dev-admin' });
  const all = await stores();
  assert.equal(await view(page), 'overview');
  assert.equal(await page.textContent('#ovCount'), `${all.length} stores · ${all.length * 10} promotions · ${all.length * 3} active`);
  assert.deepEqual(await page.$$eval('.ov-store h2', (h) => h.map((x) => x.textContent)), all.map((s) => `${s.name} · ${s.storeCode}`));
  assert.deepEqual(await page.$$eval('#ovStore option', (o) => o.map((x) => x.textContent)), ['All stores', ...all.map((s) => `${s.name} · ${s.storeCode}`)]);
  assert.equal(await page.inputValue('#ovStore'), 'all');

  const og = all.find((s) => s.storeCode === STORE);
  await page.selectOption('#ovStore', og.id);
  assert.deepEqual(await page.$$eval('.ov-store h2', (h) => h.map((x) => x.textContent)), [`${og.name} · ${STORE}`]);
  assert.deepEqual(await names(page), PROMOS);
  assert.equal(await page.textContent('#ovCount'), '1 store · 10 promotions · 3 active');

  // Edit opens that store on that promotion; back keeps the store.
  await edit(row(page, 'Afternoon'));
  await inEditor(page);
  assert.equal(await page.textContent('#pageTitle'), 'Pharmacy Screen Template');
  assert.deepEqual(await page.evaluate(() => [window.pharmacyAdmin.state.cur.storeCode, window.pharmacyAdmin.state.dpTab]), [STORE, await promoId('Afternoon')]);
  await back(page);
  assert.equal(await page.inputValue('#ovStore'), og.id);

  // All stores again, then Edit another store's promotion while the editor holds the first, left on Settings.
  await page.click('#ovManage');
  await inEditor(page);
  await page.click('#setBtn');
  await back(page);
  await page.selectOption('#ovStore', 'all');
  const other = all.find((s) => s.storeCode !== STORE);
  await edit(row(page, 'Closed', other.name));
  await page.waitForFunction((c) => window.pharmacyAdmin.state.cur.storeCode === c, other.storeCode);
  await page.waitForFunction((id) => window.pharmacyAdmin.state.dpTab === id, await promoId('Closed'));
  assert.equal(await page.isVisible('#contentView'), true, 'on the promotions, not Settings');

  // A store that cannot be loaded: back on the overview, never the editor on the store it held before.
  await back(page);
  await page.route(`**/api/admin/pharmacies/${og.id}`, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"Something went wrong"}}' }));
  await edit(row(page, 'Morning', og.name));
  await page.waitForFunction(() => window.pharmacyAdmin.view === 'overview');
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const delay of [0, 150]) test(`the switch: Inactive is saved, holds after a reload, and shows in the editor and to the administrator; a refused change is put back${delay ? ` (every answer ${delay} ms late)` : ''}`, async () => {
  const id = await promoId('Morning');
  const { ctx, page, errors } = await open({ delay });
  await row(page, 'Morning').locator('[role=switch]').click();
  assert.equal(await row(page, 'Morning').locator('.pr-stl').textContent(), 'Inactive', 'at once');
  assert.equal(await page.textContent('#ovCount'), '10 promotions · 2 active');
  await waitState(STORE, id, false);
  await announced(page, 'marked inactive'); // the page has drawn the answer
  assert.equal(await row(page, 'Morning').locator('[role=switch]').evaluate((b) => b === document.activeElement), true, 'focus stays on the switch');
  await page.reload();
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready, null, { timeout: 20000 }).catch(async () => {});
  if (await page.isVisible('#gateTokenIn')) { await page.fill('#gateTokenIn', 'dev-store'); await page.click('#gateToken button[type=submit]'); await page.waitForFunction(() => window.pharmacyAdmin.ready); }
  assert.equal(await row(page, 'Morning').locator('.pr-stl').textContent(), 'Inactive', 'after a reload');

  // The administrator sees it, and only at that store.
  const hq = await open({ token: 'dev-admin', delay });
  const og = (await stores()).find((s) => s.storeCode === STORE);
  assert.equal(await row(hq.page, 'Morning', og.name).locator('.pr-stl').textContent(), 'Inactive');
  assert.equal(await hq.page.locator('.pr-stl', { hasText: 'Inactive' }).count(), 1);
  // Switched on in the editor: the overview follows on the way back.
  await edit(row(hq.page, 'Morning', og.name));
  await inEditor(hq.page);
  assert.equal(await hq.page.getAttribute('#pmActive', 'aria-checked'), 'false');
  await hq.page.click('#pmActive');
  await waitState(STORE, id, true);
  await back(hq.page);
  await shows(row(hq.page, 'Morning', og.name), 'Active');
  // ... and the other way: switched off on the overview, the editor already open on it follows.
  await row(hq.page, 'Morning', og.name).locator('[role=switch]').click();
  await waitState(STORE, id, false);
  await edit(row(hq.page, 'Morning', og.name));
  await hq.page.waitForFunction(() => document.getElementById('pmActive').getAttribute('aria-checked') === 'false');
  await hq.ctx.close();

  // The store's page, still open, catches up when it comes back into view.
  await api('PUT', `/api/admin/pharmacies/${og.id}/promotions/${id}/state`, { body: { active: true } });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => /3 active/.test(document.getElementById('ovCount').textContent));

  // Refused by the server: put back, with a message.
  await page.route('**/state', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":"forbidden","message":"This pharmacy is not one of yours"}}' }));
  await row(page, 'Afternoon').locator('[role=switch]').click();
  await page.waitForSelector('#ovErr:not([hidden])');
  assert.match(await page.textContent('#ovErr'), /Afternoon was not marked inactive\. This pharmacy is not one of yours/);
  assert.equal(await row(page, 'Afternoon').locator('.pr-stl').textContent(), 'Active');
  assert.deepEqual([...errors, ...hq.errors], []);
  await ctx.close();
});

test('while a switch is being saved: an open three-dots menu stays open and its Edit works, and the editor catches up when the answer comes', async () => {
  const { ctx, page, errors } = await open();
  // Each save waits here until the test lets its answer through.
  const held = [];
  await page.route('**/state', async (route) => { const response = await route.fetch(); held.push(() => route.fulfill({ response })); });
  const isHeld = async () => { for (let i = 0; i < 100 && !held.length; i++) await new Promise((r) => setTimeout(r, 50)); assert.equal(held.length, 1, 'one save under way'); };
  const morning = row(page, 'Morning'), editorSwitch = () => page.getAttribute('#pmActive', 'aria-checked');
  await edit(morning);
  await inEditor(page);
  assert.equal(await editorSwitch(), 'true');
  await back(page);

  // Edit before the save has answered.
  await morning.locator('[role=switch]').click();
  await isHeld();
  await edit(morning);
  await inEditor(page);
  await held.pop()();
  await page.waitForFunction(() => document.getElementById('pmActive').getAttribute('aria-checked') === 'false');
  assert.equal(await page.textContent('#pmActiveLbl'), 'Inactive');
  await back(page);
  await shows(morning, 'Inactive');

  // The menu opened before the save has answered.
  await morning.locator('[role=switch]').click();
  await isHeld();
  await morning.locator('.pf-dots').click();
  await held.pop()();
  await announced(page, 'marked active');
  assert.equal(await morning.locator('.pf-menu').isVisible(), true, 'the menu is still open');
  assert.equal(await morning.locator('[role=menuitem]').evaluate((b) => b === document.activeElement), true, 'focus stays in it');
  assert.equal(await morning.locator('.pr-stl').textContent(), 'Active');
  assert.equal(await page.textContent('#ovCount'), '10 promotions · 3 active');
  await morning.locator('[role=menuitem]').click();
  await inEditor(page);
  assert.equal(await editorSwitch(), 'true');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a store user: Edit and Manage templates open their own editor, and the back link returns', async () => {
  const { ctx, page, errors } = await open();
  await edit(row(page, 'Sales Promos'));
  await inEditor(page);
  assert.equal(await page.textContent('#pageTitle'), 'Display Promotions');
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.dpTab), await promoId('Sales Promos'));
  assert.equal(await page.isHidden('#toolbar'), true, 'no Settings or other pharmacies');
  await back(page);
  assert.equal(await page.textContent('#pageTitle'), 'On your screens');
  assert.equal(await page.isHidden('#app'), true);
  await page.click('#ovManage');
  await inEditor(page);
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.storeCode), STORE);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Sales Promos has no SKU, RRP or category inputs; the ones stored before are kept when the copy is edited', async () => {
  const id = await promoId('Sales Promos');
  const og = (await stores()).find((s) => s.storeCode === STORE);
  const brandDetails = { natio: { sku: 'NAT-200', rrp: 24.95, category: 'Skincare' } };
  assert.equal((await api('PUT', `/api/admin/pharmacies/${og.id}/content/${id}`, { body: { sale: { brands: ['NATIO', 'TOSHI'], endDate: '2026-12-31', brandDetails } } })).status, 200);
  const { ctx, page, errors } = await open();
  await edit(row(page, 'Sales Promos'));
  await inEditor(page);
  assert.equal(await page.inputValue('#slB0'), 'NATIO');
  assert.doesNotMatch(await page.textContent('#dpBody'), /SKU|RRP|Category/);
  await page.fill('#slB1', 'BLACKMORES');
  await page.evaluate(() => window.pharmacyAdmin.flush());
  const saved = (await api('GET', `/api/admin/pharmacies/${og.id}`)).body.content[id].sale;
  assert.deepEqual([saved.brands, saved.brandDetails], [['NATIO', 'BLACKMORES'], brandDetails]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Settings shows the Transaction API only while a sale still waits for it; sending the last one closes it', async () => {
  const TX = 'txn-ingest-editor-token-9876WXYZ';
  const { ctx, page, errors } = await open({ token: 'dev-admin' });
  await page.click('#ovManage');
  await inEditor(page);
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
  const { event } = await legacy.logTap({ uid: 'dev-store', stores: [STORE] }, { storeCode: STORE, promoKind: 'brandCampaign', itemId: bc.id, kind: 'sale' });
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

test('the site root with ?store= (the PH Experience URL) keeps its query through the redirect and lands on that store; an unresolved or unknown store code says the pharmacy is not found', async () => {
  // The redirect itself: / and /admin go to /admin/ with the query string, as on Firebase Hosting and CloudFront.
  for (const from of ['/?store=VIC-MP-004', '/admin?store=VIC-MP-004']) {
    const r = await fetch(dev.base + from, { redirect: 'manual' });
    assert.equal(r.status, 302, from);
    assert.equal(r.headers.get('location'), '/admin/?store=VIC-MP-004', from);
  }
  // A store user and an administrator (the fallback sign-in) both land on that one store, not the editor.
  for (const token of ['dev-store', 'dev-admin']) {
    const { ctx, page, errors } = await open({ token, path: '/?store=VIC-MP-004' });
    const u = new URL(page.url());
    assert.equal(u.pathname + u.search, '/admin/?store=VIC-MP-004', token);
    assert.equal(await view(page), 'overview', token);
    assert.deepEqual(await names(page), PROMOS, token);
    assert.equal(await page.isHidden('#ovStore'), true, token);
    assert.equal(await page.isHidden('#app'), true, `${token}: the editor stays closed`);
    await page.click('#ovManage');
    await inEditor(page);
    assert.equal(await page.evaluate(() => window.pharmacyAdmin.state.cur.storeCode), 'VIC-MP-004', token);
    assert.deepEqual(errors, [], token);
    await ctx.close();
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
    assert.equal(await page.isHidden('#ovView'), true);
    await ctx.close();
  }
});

// The PH content frame: sidebar collapsed (70 px) or expanded (256 px) on a laptop and a tablet, a tablet in portrait,
// and a phone.
for (const width of [1210, 1024, 768, 698, 390]) {
  test(`layout at ${width}px: nothing clipped, overlapping or scrolling sideways; touch targets at least 44px`, async () => {
    for (const token of ['dev-store', 'dev-admin']) {
      const { ctx, page, errors } = await open({ token, viewport: { width, height: 900 } });
      const r = await page.evaluate(() => {
        const rect = (e) => e.getBoundingClientRect();
        const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const problems = [];
        for (const c of document.querySelectorAll('.pr')) {
          const cr = rect(c), parts = [...c.querySelectorAll('.pr-name, .pr-or, .pr-acts')];
          for (const p of parts) { const x = rect(p); if (x.left < cr.left - 0.5 || x.right > cr.right + 0.5 || x.bottom > cr.bottom + 0.5) problems.push(`${p.className} outside its row`); }
          parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (overlap(rect(a), rect(b))) problems.push(`${a.className} overlaps ${b.className}`); }));
          const n = c.querySelector('.pr-name span:last-child');
          if (n.scrollWidth > n.clientWidth + 1) problems.push(`"${n.textContent}" is clipped`);
        }
        for (const b of document.querySelectorAll('.pr button:not([role=menuitem]), #ovManage, #ovStore:not([hidden])')) if (rect(b).height < 44 || rect(b).width < 44) problems.push(`${b.className || b.id} is ${rect(b).width}x${rect(b).height}`);
        return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, problems };
      });
      assert.ok(r.overflow <= 0, `${token}: the page scrolls sideways by ${r.overflow}px`);
      assert.deepEqual(r.problems, [], token);
      await page.locator('.pf-dots').first().click();
      const m = await page.$eval('.pf-menu:not([hidden])', (e) => { const x = e.getBoundingClientRect(); return { left: x.left, right: x.right, w: document.documentElement.clientWidth }; });
      assert.ok(m.left >= 0 && m.right <= m.w, `menu ${m.left}-${m.right} in a ${m.w}px frame`);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });
}
