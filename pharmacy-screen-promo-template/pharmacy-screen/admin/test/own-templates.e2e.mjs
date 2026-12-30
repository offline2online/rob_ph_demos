// A location's local promos (js/own-templates.js), making and editing one, end to end: the real editor in Chromium against the real
// config API, in memory (admin/tools/dev-server.mjs).
//
//   cd pharmacy-screen-promo-template/pharmacy-screen/admin && npm run test:own

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';
import { withClock } from './clock.mjs';
import { MAX_FILE_BYTES } from '../js/image-prep.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { png, jpeg } = require('../../config-api/test/images.js');
const STORE = 'seed-pharmacy-vic-mp-003', // the seed's id for VIC-MP-004, dev-store's own store
   OTHER = 'seed-pharmacy-vic-mp-001';
let dev, browser;

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const at = (id) => `/api/admin/pharmacies/${id}/templates`;

before(async () => {
  dev = await startDevServer({ quiet: true });
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { baseUrls: ['https://ph-primary.example'], token: 'ph-own-test-Zq7W1234' } })).status, 200);
  browser = withClock(await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}));
});
after(async () => { if (browser) await browser.close(); if (dev) await dev.close(); });

// `delay`: every admin API answer reaches the page that many ms after the server gave it, as on a slow connection.
async function open(token = 'dev-store', { viewport = { width: 1280, height: 1000 }, pharmacy, delay = 0 } = {}) {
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
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${dev.base}/admin/`);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
  if (token !== 'dev-store') { // a store user lands on the list (test/store-page.e2e.mjs); an administrator opens the editor
    await page.click('#tlSet');
    await page.waitForFunction(() => !!window.pharmacyAdmin.state.cur && !document.getElementById('settingsView').hidden);
    await page.click('#setBtn');
    await page.waitForFunction(() => window.pharmacyAdmin.view === 'editor' && !!window.pharmacyAdmin.state.cur);
  }
  if (pharmacy && await page.evaluate((id) => window.pharmacyAdmin.state.cur.id !== id, pharmacy)) { // picking the one already open reads it again, with nothing to wait for
    await page.selectOption('#pvSel', pharmacy);
    await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, pharmacy); // the one before stays until it is read
  }
  await page.waitForSelector('#owNew:not([disabled])');
  return { ctx, page, errors };
}
const file = (name, buffer, mimeType = 'image/png') => ({ name, mimeType, buffer });
const begin = async (page, layout, name) => { await page.click('#owNew'); await page.click(`[data-l=${layout}]`); await page.fill('#owfName', name); };
const add = async (page, side, f) => { await page.setInputFiles(`#owfF-${side}`, f); await page.waitForSelector(`#owfS-${side} img`); };
/** The preview and the buttons beside it are drawn once a frame: two frames on, they show what was just done. */
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const save = async (page) => { await page.click('#owfSave'); await page.waitForFunction(() => document.getElementById('owfState').textContent === 'No changes to save.'); await frames(page); };
const turn = async (page, o) => { await page.click(`#orTabs [data-or=${o}]`); await page.waitForFunction((x) => document.getElementById('screen').classList.contains('land') === (x === 'landscape'), o); };
const names = (page) => page.$$eval('.ow-card .tl-name span', (e) => e.map((x) => x.textContent));
const menu = async (page, name, act) => { await page.click(`.ow-card:has(.tl-name span:text-is("${name}")) .pf-dots`); await page.click(`.ow-card:has(.tl-name span:text-is("${name}")) [role=menuitem][data-act=${act}]`); };
/** The preview's pictures: [class, drawn proportions / the file's own], and whether they reach every edge of their box. */
const pictures = (page) => page.$$eval('#screen .ow-img img', (list) => list.map((im) => {
  const b = im.getBoundingClientRect(), p = im.parentElement.getBoundingClientRect(), e = 1;
  return { cls: im.className, stretch: +((im.offsetWidth / im.offsetHeight) / (im.naturalWidth / im.naturalHeight)).toFixed(2), fills: b.left <= p.left + e && b.top <= p.top + e && b.right >= p.right - e && b.bottom >= p.bottom - e, inside: b.left >= p.left - e && b.top >= p.top - e && b.right <= p.right + e && b.bottom <= p.bottom + e };
}));

test('a store user makes a Full-screen image template from one photo; nothing is stretched either way up', async () => {
  const { ctx, page, errors } = await open();
  await begin(page, 'full-image', 'Poster');
  await turn(page, 'portrait');
  assert.equal(await page.isVisible('.promo-mod'), false, 'the form takes the place of the promotions');
  await page.click('#owfSave');
  await page.waitForSelector('#owfErr:not([hidden])');
  assert.equal(await page.textContent('#owfErr'), 'Add an image');
  await add(page, 'portrait', file('photo.png', png(400, 300)));
  await page.waitForFunction(() => document.querySelector('#screen .ow-fit')?.naturalWidth);
  assert.deepEqual(await pictures(page), [{ cls: 'ow-fit', stretch: 1, fills: true, inside: false }]);

  // Zoom, then move with the keys and by dragging: the preview follows, and the frame never shows past the image's edge.
  await page.locator('#owfS-portrait input[type=range]').fill('2');
  const left = () => page.$eval('#screen .ow-fit', (e) => parseFloat(e.style.left));
  const a = await left();
  await page.focus('#owfS-portrait .ow-crop');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((v) => parseFloat(document.querySelector('#screen .ow-fit').style.left) < v, a);
  const box = await page.locator('#owfS-portrait .ow-crop').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 2000, box.y + 20, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => parseFloat(document.querySelector('#screen .ow-fit').style.left) === 0);
  assert.deepEqual(await pictures(page), [{ cls: 'ow-fit', stretch: 1, fills: true, inside: false }]);

  // Landscape has no image of its own: the portrait one, whole, over a blurred copy.
  await turn(page, 'landscape');
  await page.waitForFunction(() => document.querySelectorAll('#screen .ow-img img').length === 2);
  const [blur, whole] = await pictures(page);
  assert.deepEqual([blur.cls, blur.stretch, blur.fills], ['ow-blur', 1, true]);
  assert.deepEqual([whole.cls, whole.stretch, whole.inside], ['ow-fit', 1, true]);

  assert.equal(await page.locator('#screen .ow-logo').count(), 1);
  await page.uncheck('#owfLogo');
  await page.waitForFunction(() => !document.querySelector('#screen .ow-logo'));
  assert.match(await page.textContent('#tlTime'), /\/ 8\.0s · 1 scene$/);
  await save(page);
  await page.click('#owfBack');
  assert.deepEqual(await names(page), ['Poster']);
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'store');

  // Opened again it is as it was saved.
  await page.click('.ow-card .tl-name');
  assert.equal(await page.isChecked('#owfLogo'), false);
  assert.equal(await page.inputValue('#owfS-portrait input[type=range]'), '2');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a very long headline shrinks and stays in its area; tokens show the location\'s own values', async () => {
  const { ctx, page } = await open();
  await begin(page, 'image-headline', 'Long');
  await add(page, 'portrait', file('a.jpg', jpeg, 'image/jpeg'));
  await page.fill('#owf-headline', 'Hello ${Suburb} from ${StoreName}');
  await page.fill('#owf-offer', 'Call ${Phone}');
  await page.waitForFunction(() => /^Hello .* from .*Pharmacy$/.test(document.querySelector('#screen .ow-h')?.textContent) && /\d/.test(document.querySelector('#screen .ow-o')?.textContent));
  const { suburb } = (await api('GET', `/api/admin/pharmacies/${STORE}`)).body.details;
  assert.ok(suburb && (await page.textContent('#screen .ow-h')).startsWith(`Hello ${suburb} from `));

  await page.fill('#owf-headline', 'W'.repeat(60) + ' <b>and</b> ' + 'then some more '.repeat(4));
  await page.fill('#owf-smallPrint', 'Terms apply. '.repeat(18));
  for (const o of ['landscape', 'portrait']) {
    await turn(page, o);
    await page.waitForFunction(() => /<b>/.test(document.querySelector('#screen .ow-h').textContent));
    const r = await page.evaluate(() => { const c = document.querySelector('.ow-copy'), i = c.querySelector('.ow-in'); return [i.offsetHeight <= c.clientHeight + 1, [...i.children].every((x) => x.scrollWidth <= c.clientWidth + 1), i.querySelectorAll('b').length]; });
    assert.deepEqual(r, [true, true, 0], o);
  }
  await ctx.close();
});

test('Service spotlight offers the location\'s own type of services and fills them in', async () => {
  assert.equal((await api('PATCH', `/api/admin/pharmacies/${OTHER}`, { body: { businessType: 'dentist', confirmServices: true } })).status, 200);
  const { ctx, page } = await open('dev-admin', { pharmacy: OTHER });
  await begin(page, 'service-spotlight', 'Check-ups');
  const offered = await page.$$eval('#owfSvc option:not([disabled])', (o) => o.map((x) => x.textContent));
  const dental = (await api('GET', '/api/admin/services')).body.filter((s) => s.businessType === 'dentist').map((s) => s.label);
  assert.deepEqual([...offered].sort(), dental.sort());
  await page.selectOption('#owfSvc', { label: 'Check-up and clean' });
  assert.equal(await page.inputValue('#owf-headline'), 'Check-up and clean');
  await page.fill('#owf-line1', 'Our own words');
  await page.waitForFunction(() => document.querySelector('#screen .ow-ico .ms')?.textContent === 'dentistry' && document.querySelector('#screen [data-block=line1]').textContent === 'Our own words');
  assert.equal(await page.getAttribute('#dlBtn', 'title'), 'Save this local promo first to download its video.');
  assert.equal(await page.isVisible('#cpRow'), false, 'a local promo has no campaign URL of its own');
  await save(page);
  await page.waitForFunction(() => /^Download this local promo/.test(document.getElementById('dlBtn').title)); // drawn with the preview's next frame
  await ctx.close();
});

test('each text block has an effect and a place in the order; changing one plays the preview again', async () => {
  const { ctx, page, errors } = await open('dev-admin', { pharmacy: STORE });
  await begin(page, 'full-image', 'No copy');
  assert.equal(await page.isVisible('#rpBtn'), false, 'a layout with no text has nothing to replay');
  await page.click('#owfCancel');
  await page.click('#owLeaveOk');
  await begin(page, 'image-headline', 'Moves');
  assert.deepEqual(await page.$$eval('#owfFx-headline option', (o) => o.map((x) => x.textContent)), ['None', 'Fade', 'Slide in', 'Pop', 'Typewriter']);
  assert.equal(await page.inputValue('#owfFx-headline'), 'fade');
  await add(page, 'portrait', file('a.png', png(40, 30)));
  await page.fill('#owf-headline', 'Hello ${Suburb}');
  await page.fill('#owf-offer', 'Book today');
  /** The blocks on the preview in the order they start, with their effects. */
  const order = () => page.$$eval('#screen [data-fx]', (l) => l.map((x) => [parseFloat(x.style.getPropertyValue('--at')), x.dataset.block, x.dataset.fx]).sort((a, b) => a[0] - b[0]).map((x) => `${x[1]} ${x[2]}`));
  /** Do something 1.5 s into the preview and see it start again, effects under way. */
  const restarts = async (act) => {
    await page.waitForFunction(() => parseFloat(document.querySelector('#tlTime b').textContent) >= 1.5);
    await act();
    await page.waitForFunction(() => parseFloat(document.querySelector('#tlTime b').textContent) < 1 && document.getElementById('screen').classList.contains('enter') && document.getElementById('screen').getAnimations({ subtree: true }).some((a) => a.playState === 'running'));
  };
  await restarts(() => page.selectOption('#owfFx-headline', 'typewriter'));
  await restarts(() => page.selectOption('#owfFx-offer', 'pop'));
  assert.deepEqual(await order(), ['headline typewriter', 'offer pop']);
  await restarts(() => page.selectOption('#owfOr-offer', { label: 'First' }));
  assert.deepEqual(await order(), ['offer pop', 'headline typewriter']);
  assert.deepEqual(await page.$$eval('[id^=owfOr-]', (l) => l.map((x) => x.selectedOptions[0].textContent)), ['Second', 'First', 'Third']);
  await restarts(async () => { await page.click('#playBtn'); await page.click('#rpBtn'); });
  assert.equal(await page.textContent('#playTx'), 'Pause', 'Replay plays, also when paused');
  await page.selectOption('#owfFx-smallPrint', 'none');
  assert.deepEqual([await page.isDisabled('#owfOr-smallPrint'), await page.locator('#owfOr-headline option').count()], [true, 2]);
  await save(page);
  const { text } = (await api('GET', at(STORE))).body.templates.find((t) => t.name === 'Moves').design;
  assert.deepEqual(Object.entries(text).map(([k, b]) => [k, b.effect, b.order]), [['headline', 'typewriter', 2], ['offer', 'pop', 1], ['smallPrint', 'none', 3]]);
  await page.click('#owfBack');
  assert.equal(await page.isVisible('#rpBtn'), false);
  await page.click('.ow-card .tl-name:has(span:text-is("Moves"))');
  assert.deepEqual([await page.inputValue('#owfFx-headline'), await page.inputValue('#owfFx-offer'), await page.textContent('#owfState')], ['typewriter', 'pop', 'No changes to save.']);
  // An effect or an order alone is a change like any other: every way out asks first, and Keep editing keeps it.
  for (const [change, value, picked] of [['#owfFx-offer', 'slide', 'slide'], ['#owfOr-offer', '2', '2']]) {
    await page.selectOption(change, value);
    assert.equal(await page.textContent('#owfState'), 'You have unsaved changes.');
    for (const way of ['#owfBack', '#ovBack', '#owfCancel']) {
      await page.click(way);
      await page.waitForSelector('#owLeave[open]');
      await page.click('#owLeave [data-close]');
      await page.waitForSelector('#owLeave:not([open])', { state: 'attached' });
      assert.equal(await page.inputValue(change), picked, `${way} after ${change}`);
    }
    await page.click('#owfCancel');
    await page.click('#owLeaveOk');
    await page.waitForFunction(() => document.getElementById('owfState').textContent === 'No changes to save.');
    assert.deepEqual([await page.inputValue('#owfFx-offer'), await page.inputValue('#owfOr-offer'), await page.textContent('#owfState')], ['pop', '1', 'No changes to save.']);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a file that is not an image, and one that is too large, are refused with a clear message', async () => {
  const { ctx, page } = await open();
  await begin(page, 'full-image', 'Refused');
  const refused = async (f, re) => {
    await page.setInputFiles('#owfF-portrait', f);
    await page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#owfS-portrait .err').textContent), re);
    assert.equal(await page.locator('#owfS-portrait img').count(), 0);
  };
  await refused(file('photo.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), 'not a PNG, JPEG or WebP image');
  await refused(file('photo.png', Buffer.concat([png(10, 10), Buffer.alloc(MAX_FILE_BYTES)])), 'This image is 20\\.1 MB\\. Choose one up to 20 MB\\.');
  await refused(file('photo.jpg', jpeg.subarray(0, 30), 'image/jpeg'), 'could not be opened|damaged');
  // A large picture is made smaller before it is sent, not refused.
  await add(page, 'portrait', file('wide.png', png(5000, 2500)));
  assert.equal(await page.$eval('#owfS-portrait img', async (im) => { await im.decode(); return im.naturalWidth; }), 3840);
  await ctx.close();
});

test('rename, duplicate and delete; delete and unsaved changes ask first', async () => {
  const { ctx, page } = await open('dev-admin', { pharmacy: STORE });
  const start = (await names(page)).length;
  await begin(page, 'full-image', 'Mine');
  await add(page, 'landscape', file('a.png', png(40, 30)));
  await page.click('#owfBack');
  await page.click('#owLeave [data-close]');
  assert.equal(await page.inputValue('#owfName'), 'Mine');
  await page.click('#ovBack');
  await page.waitForSelector('#owLeave[open]');
  await page.click('#owLeave [data-close]');
  assert.equal(await page.evaluate(() => window.pharmacyAdmin.view), 'editor');
  await save(page);
  await page.click('#owfBack');

  await menu(page, 'Mine', 'rename');
  await page.fill('#owNameIn', ' ');
  await page.click('#owNameOk');
  await page.waitForSelector('#owNameErr:not([hidden])');
  assert.equal(await page.textContent('#owNameErr'), 'Enter a name');
  await page.fill('#owNameIn', 'Ours');
  await page.click('#owNameOk');
  await page.waitForSelector('.ow-card .tl-name span:text-is("Ours")');
  await menu(page, 'Ours', 'duplicate');
  await page.waitForSelector('.ow-card .tl-name span:text-is("Ours (copy)")');
  await menu(page, 'Ours', 'delete');
  assert.equal(await page.textContent('#owDelT'), 'Delete Ours?');
  await page.click('#owDel [data-close]');
  assert.equal((await names(page)).length, start + 2);
  await menu(page, 'Ours', 'delete');
  await page.click('#owDelOk');
  await page.waitForFunction(() => ![...document.querySelectorAll('.ow-card .tl-name span')].some((e) => e.textContent === 'Ours'));
  assert.equal((await names(page)).length, start + 1);

  // Changes thrown away on purpose.
  await page.click('.ow-card .tl-name:has(span:text-is("Ours (copy)"))');
  await page.fill('#owfName', 'Not kept');
  await page.click('#owfBack');
  await page.click('#owLeaveOk');
  assert.ok((await names(page)).includes('Ours (copy)'));
  await ctx.close();
});

test('Cancel asks first: Keep editing keeps the form, Discard closes a new template and puts a saved one back', async () => {
  const { ctx, page, errors } = await open();
  const start = await names(page), form = async () => [await page.inputValue('#owfName'), await page.inputValue('#owf-headline')];
  const cancel = async (answer) => {
    await page.click('#owfCancel');
    await page.waitForSelector('#owLeave[open]');
    await page.click(answer);
    await page.waitForSelector('#owLeave:not([open])', { state: 'attached' });
  };
  await begin(page, 'image-headline', 'Cancelled');
  await page.fill('#owf-headline', 'Typed, not saved');
  await cancel('#owLeave [data-close]');
  assert.deepEqual(await form(), ['Cancelled', 'Typed, not saved']);
  await cancel('#owLeaveOk');
  await page.waitForSelector('#owfName', { state: 'detached' });
  assert.deepEqual(await names(page), start);

  await begin(page, 'image-headline', 'Kept');
  await add(page, 'portrait', file('a.png', png(40, 30)));
  await page.fill('#owf-headline', 'As saved');
  await page.fill('#owf-offer', '20% off');
  await save(page);
  await page.fill('#owfName', 'Changed');
  await page.fill('#owf-headline', 'Changed too');
  await cancel('#owLeave [data-close]');
  assert.deepEqual(await form(), ['Changed', 'Changed too']);
  await cancel('#owLeaveOk');
  await page.waitForFunction(() => document.getElementById('owfName').value === 'Kept');
  assert.deepEqual(await form(), ['Kept', 'As saved']);
  assert.equal(await page.textContent('#owfState'), 'No changes to save.');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('an image still uploading is unsaved work too, and one that arrives after Cancel is dropped', async () => {
  const { ctx, page, errors } = await open();
  // Every upload's answer waits here until the test lets it through.
  const held = [];
  await page.route('**/template-images', async (route) => {
    const response = await route.fetch();
    await new Promise((go) => held.push(go));
    await route.fulfill({ response });
  });
  const until = async (n) => { for (let i = 0; held.length < n && i < 200; i++) await new Promise((r) => setTimeout(r, 25)); assert.equal(held.length, n); };
  const arrive = async (n) => { const got = page.waitForResponse('**/template-images'); held[n](); await (await got).finished(); await frames(page); };
  const uploading = () => page.textContent('#owfState');

  // A new template whose only change is the upload: leaving asks, and Keep editing gets the image.
  await page.click('#owNew');
  await page.click('[data-l=full-image]');
  await page.setInputFiles('#owfF-portrait', file('a.png', png(40, 30)));
  await until(1);
  assert.equal(await uploading(), 'Uploading…');
  await page.click('#owfBack');
  await page.waitForSelector('#owLeave[open]');
  await page.click('#owLeave [data-close]');
  await arrive(0);
  await page.waitForSelector('#owfS-portrait img');
  await page.fill('#owfName', 'Upload');
  await save(page);

  // A saved one: Cancel, Discard, and only then does the image arrive. The saved template stays as it was put back.
  await page.fill('#owfName', 'Not kept');
  await page.setInputFiles('#owfF-landscape', file('b.png', png(30, 40)));
  await until(2);
  await page.click('#owfCancel');
  await page.click('#owLeaveOk');
  await page.waitForFunction(() => document.getElementById('owfName').value === 'Upload');
  assert.equal(await page.isEnabled('#owfS-landscape [data-up]'), true);
  await arrive(1);
  assert.deepEqual([await page.locator('#owfS-landscape img').count(), await page.locator('#owfS-portrait img').count(), await uploading()], [0, 1, 'No changes to save.']);
  // The next upload is a new one and is taken.
  await page.setInputFiles('#owfF-landscape', file('c.png', png(30, 40)));
  await until(3);
  await arrive(2);
  await page.waitForSelector('#owfS-landscape img');
  assert.equal(await uploading(), 'You have unsaved changes.');
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const delay of [0, 150]) test(`Add location, a Business type change, Reset and Delete ask before they throw an unsaved template away${delay ? ` (every answer ${delay} ms late)` : ''}`, async () => {
  const { ctx, page, errors } = await open('dev-admin', { pharmacy: STORE, delay });
  const cur = () => page.evaluate(() => { const c = window.pharmacyAdmin.state.cur; return [c.id, c.businessType || 'pharmacy']; });
  const saved = async () => { const { businessType, content } = (await api('GET', `/api/admin/pharmacies/${STORE}`)).body; return { businessType, content }; };
  const was = await cur(), before = await saved();
  assert.equal(was[0], STORE);
  await begin(page, 'image-headline', 'Half done');
  await page.fill('#owf-headline', 'Typed, not saved');
  await page.click('#setBtn');

  const keep = async (what, ask) => {
    await ask();
    await page.waitForSelector('#owLeave[open]');
    await page.click('#owLeave [data-close]');
    await page.waitForSelector('#owLeave:not([open])', { state: 'attached' });
    await page.evaluate(() => window.pharmacyAdmin.flush());
    assert.deepEqual(await cur(), was, what);
    assert.deepEqual([await page.inputValue('#sType'), await page.inputValue('#storeSel')], [was[1], STORE], what);
    assert.deepEqual([await page.inputValue('#owfName'), await page.inputValue('#owf-headline')], ['Half done', 'Typed, not saved'], what);
    assert.deepEqual(await saved(), before, `${what}: nothing is saved`);
  };
  const add = () => page.click('#addBtn'), type = () => page.selectOption('#sType', 'dentist');
  await keep('Add location', add);
  await keep('Business type', type);
  await keep('Reset', () => page.click('#resetBtn'));
  await keep('Delete', async () => { await page.click('#delBtn'); await page.click('#delBtn'); });
  // The menu is right again before the page does anything else, not a moment after the question has gone.
  await type();
  await page.waitForSelector('#owLeave[open]');
  assert.deepEqual(await page.evaluate(async () => {
    document.querySelector('#owLeave [data-close]').click();
    for (let i = 0; i < 20; i++) await null; // promise steps only: no timer or event runs in between
    return [document.getElementById('owLeave').open, document.getElementById('sType').value];
  }), [false, was[1]]);
  // Escape keeps the changes too, and the question can be asked again straight away.
  await keep('Add location after Escape', async () => {
    await type();
    await page.waitForSelector('#owLeave[open]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#owLeave:not([open])', { state: 'attached' });
    assert.equal(await page.inputValue('#sType'), was[1]);
    await add();
  });
  await page.click('#setBtn');
  assert.equal(await page.isVisible('#ownForm'), true, 'the form is still there to go on with');

  // Discard goes on with what was asked for.
  await page.click('#setBtn');
  await type();
  await page.click('#owLeaveOk');
  // The page takes the new type at once and asks about services in use when the server answers: wait for one or the other.
  await page.waitForFunction(() => document.getElementById('typeDlg').open || (window.pharmacyAdmin.state.cur.businessType === 'dentist' && !document.getElementById('sType').disabled));
  if (await page.$eval('#typeDlg', (d) => d.open)) await page.click('#typeOk');
  await page.waitForFunction((id) => { const c = window.pharmacyAdmin.state.cur; return c.id === id && c.businessType === 'dentist' && !document.getElementById('owfName'); }, STORE);
  assert.equal((await saved()).businessType, 'dentist');
  await page.waitForFunction(() => !document.getElementById('sType').disabled);
  await page.click('#setBtn');
  await page.waitForSelector('#owNew:not([disabled])');
  await begin(page, 'full-image', 'Another');
  await page.click('#setBtn');
  await add();
  await page.click('#owLeaveOk');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.id === null);
  assert.equal(await page.locator('#owfName').count(), 0);
  // The new location has its own templates as soon as it is saved.
  await page.fill('#sName', 'New location');
  await page.fill('#sCode', `VIC-NW-00${delay ? 2 : 1}`);
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.id);
  await page.click('#setBtn');
  await page.waitForSelector('#owNew:not([disabled])');
  assert.equal(await page.textContent('#owCount'), '0 of 20 local promos');
  assert.equal((await api('PATCH', `/api/admin/pharmacies/${STORE}`, { body: { businessType: 'pharmacy', confirmServices: true } })).status, 200);
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const delay of [0, 150]) test(`a new one is Inactive; one switched on reads Active and saving it changes what the screens play${delay ? ` (every answer ${delay} ms late)` : ''}`, async () => {
  const { ctx, page, errors } = await open('dev-store', { delay });
  const name = `Promo ${delay}`, state = `.ow-card:has(.tl-name span:text-is("${name}")) .pr-stl`;
  await begin(page, 'full-image', name);
  await add(page, 'portrait', file('photo.png', png(90, 160)));
  await save(page);
  assert.equal(await page.textContent('.ow-top .pill'), 'Inactive');
  const { id, storeCode } = await page.evaluate(() => window.pharmacyAdmin.state.cur);
  const call = async (method, path, body) => { const r = await fetch(dev.base + path, { method, headers: { authorization: 'Bearer dev-store', 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); assert.equal(r.status, 200, `${method} ${path}`); return r.json(); };
  const t = (await call('GET', `/api/admin/pharmacies/${id}/templates`)).templates.find((x) => x.name === name);
  await call('PUT', `/api/admin/pharmacies/${id}/templates/${t.id}/state`, { active: true });
  // The form was open all along: it can still be saved, and the screens' config has the change at once.
  await page.uncheck('#owfLogo');
  await save(page);
  const plays = (await call('GET', `/api/screens/${storeCode}`)).localPromo;
  assert.deepEqual([plays.id, plays.design.showLogo], [t.id, false]);
  await page.click('#owfBack');
  assert.equal(await page.textContent(state), 'Active');
  await menu(page, name, 'delete');
  await page.click('#owDelOk');
  await page.waitForFunction((n) => ![...document.querySelectorAll('.ow-card .tl-name span')].some((x) => x.textContent === n), name);
  assert.ok(!('localPromo' in (await call('GET', `/api/screens/${storeCode}`))));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('another store\'s user cannot reach them; an administrator can, and not on the master template', async () => {
  const mine = (await api('GET', at(STORE))).body.templates;
  assert.ok(mine.length);
  assert.equal((await api('GET', at(OTHER), { token: 'dev-store' })).status, 403);
  assert.equal((await api('GET', at(STORE), { token: 'dev-viewer' })).status, 403);
  const { ctx, page } = await open('dev-admin', { pharmacy: STORE });
  await page.waitForFunction((n) => document.querySelectorAll('.ow-card').length === n, mine.length);
  await page.click('.ow-card .tl-name');
  await page.fill('#owfName', 'By head office');
  await page.selectOption('#pvSel', '__master');
  await page.click('#owLeave [data-close]');
  await page.waitForFunction((id) => document.getElementById('pvSel').value === id, STORE); // the location stays when the changes are kept
  await page.selectOption('#pvSel', '__master');
  await page.click('#owLeaveOk');
  await page.waitForFunction(() => window.pharmacyAdmin.state.cur.isMaster);
  assert.deepEqual([await page.isVisible('#ownCard'), await page.isVisible('#ownForm'), await page.isVisible('.promo-mod')], [false, false, true]);
  await ctx.close();
});

test('nothing runs past the frame, from a phone to a wide screen', async () => {
  for (const width of [390, 760, 1163]) {
    const { ctx, page } = await open('dev-store', { viewport: { width, height: 900 } });
    await page.click('.ow-card .tl-name:has(span:text-is("Moves"))');
    await page.waitForSelector('#owfS-landscape');
    for (const sel of ['#ownForm', '.controls', 'body']) assert.ok(await page.$eval(sel, (e) => e.scrollWidth <= e.clientWidth + 1), `${sel} at ${width}`);
    await ctx.close();
  }
});

test('a free design is not offered in the picker yet; one made through the API shows on its card, plays in the preview and is saved whole', async () => {
  const design = { layout: 'free', background: { type: 'colour', colours: ['#ffffff'] }, lines: [{ id: 'h', kind: 'heading', text: 'Winter is here', highlight: '#ffcc00', animation: 'typewriter' }] };
  const made = await api('POST', at(STORE), { body: { name: 'Free one', design } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { ctx, page, errors } = await open();
  await page.click('#owNew');
  assert.deepEqual(await page.$$eval('#owLayouts [data-l]', (e) => e.map((x) => x.dataset.l)), ['full-image', 'image-headline', 'service-spotlight', 'sales-promo']);
  await page.click('#owPick [data-close]');
  await page.waitForFunction(() => [...document.querySelectorAll('.ow-card')].some((c) => /Winter/.test(c.querySelector('.tl-stage').textContent)));
  await menu(page, 'Free one', 'edit');
  await page.waitForFunction(() => /Winter/.test(document.querySelector('#screen').textContent));
  await page.fill('#owfName', 'Free two');
  await save(page);
  const saved = (await api('GET', `${at(STORE)}/${made.body.id}`)).body;
  assert.deepEqual([saved.name, saved.design], ['Free two', made.body.design]);
  assert.deepEqual(errors, []);
  await ctx.close();
  await api('DELETE', `${at(STORE)}/${made.body.id}`);
});

test('a large picture made ready to send keeps what is transparent when that is asked for', async () => {
  const { ctx, page } = await open();
  const r = await page.evaluate(async () => {
    const { prepareImage } = await import('./js/image-prep.js');
    const c = Object.assign(document.createElement('canvas'), { width: 4200, height: 2400 }), x = c.getContext('2d');
    // Noise, so that it is large in every format; its left half is clear.
    const d = x.createImageData(2100, 2400);
    for (let i = 0; i < d.data.length; i += 4) { d.data[i] = Math.random() * 256; d.data[i + 1] = Math.random() * 256; d.data[i + 2] = Math.random() * 256; d.data[i + 3] = 255; }
    x.putImageData(d, 2100, 0);
    const file = new File([await new Promise((ok) => c.toBlob(ok))], 'cut-out.png'), out = await prepareImage(file, { clear: true });
    const im = await createImageBitmap(out), k = Object.assign(document.createElement('canvas'), { width: im.width, height: im.height }).getContext('2d');
    k.drawImage(im, 0, 0);
    return { type: out.type, small: out.size <= 4 * 1024 * 1024 && file.size > 4 * 1024 * 1024, alpha: [k.getImageData(10, 10, 1, 1).data[3], k.getImageData(im.width - 10, 10, 1, 1).data[3]] };
  });
  assert.deepEqual([r.type !== 'image/jpeg', r.small, r.alpha], [true, true, [0, 255]]);
  await ctx.close();
});
