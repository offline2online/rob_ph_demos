// The local promo editor (js/promo-editor.js, REQUIREMENTS.md item 59) end to end: the real editor in Chromium against the real config
// API, in memory, with every answer 150 ms late, so nothing here depends on speed or on the time of day. The page's web fonts come
// when they come, or not at all: FONTS=<ms> holds their files back that long, FONTS=none blocks them.
//
//   npm run test:promo

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer } from '../tools/dev-server.mjs';
import { withClock } from './clock.mjs';
import { MAX_FILE_BYTES } from '../js/image-prep.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { png } = require('../../config-api/test/images.js');
const LATE = 150, STORE = 'seed-pharmacy-vic-mp-003', // the seed's id for VIC-MP-004, dev-store's own store
  FIRST = 'seed-pharmacy-vic-mp-001';
let dev, browser;

const api = async (method, path, { token = 'dev-admin', body } = {}) => {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(dev.base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw || !body ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const at = (id = STORE) => `/api/admin/pharmacies/${id}/templates`;
const saved = async (id) => (await api('GET', at(id))).body.templates;
const file = (name, buffer, mimeType = 'image/png') => ({ name, mimeType, buffer });

before(async () => {
  dev = await startDevServer({ quiet: true });
  assert.equal((await api('PUT', '/api/settings/ph-api', { body: { baseUrls: ['https://ph-primary.example'], token: 'ph-promo-test-Zq7W1234' } })).status, 200);
  browser = withClock(await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}));
});
after(async () => { if (browser) await browser.close(); if (dev) await dev.close(); });

/** The page a location lands on. `fresh`: the location has no local promos of its own yet. */
async function open({ token = 'dev-store', path = '/admin/', viewport = { width: 1280, height: 900 }, fresh = STORE, ...context } = {}) {
  if (fresh) for (const t of await saved(fresh)) await api('DELETE', `${at(fresh)}/${t.id}`);
  const ctx = await browser.newContext({ viewport, reducedMotion: 'no-preference', ...context });
  const writes = [];
  let down = false;
  await ctx.route('**/api/admin/**', async (route) => {
    const q = route.request();
    if (q.method() !== 'GET') writes.push(`${q.method()} ${new URL(q.url()).pathname.split('/').pop()}`);
    try {
      if (down) return await route.abort();
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, LATE));
      await route.fulfill({ response });
    } catch (e) { /* the page was closed meanwhile */ }
  });
  const { FONTS } = process.env;
  if (FONTS) await ctx.route(FONTS === 'none' ? /fonts\.(googleapis|gstatic)\.com/ : /fonts\.gstatic\.com/, async (route) => {
    if (FONTS === 'none') return route.abort();
    await new Promise((r) => setTimeout(r, +FONTS));
    return route.continue().catch(() => {}); // the page was closed meanwhile
  });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(dev.base + path);
  await page.fill('#gateTokenIn', token);
  await page.click('#gateToken button[type=submit]');
  await page.waitForFunction(() => window.pharmacyAdmin && window.pharmacyAdmin.ready);
  return { ctx, page, writes, offline: (v) => { down = v; }, close: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
/** The editor is open, and drawn in the font it will keep: one that comes in later draws the copy again, at other sizes. */
const ready = async (page) => {
  await page.waitForSelector('#promoEd:not([hidden])');
  await page.evaluate(async () => {
    await document.fonts.load('800 10px Figtree', 'Your heading').catch(() => {});
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  });
};
const begin = async (page) => { await page.click('#owNew:not([disabled])'); await ready(page); };
const back = (page) => page.waitForSelector('#promoEd', { state: 'hidden' });
const save = async (page) => { await page.click('#peSave'); await back(page); };
const said = (page, text) => page.waitForFunction((t) => document.getElementById('owLive').textContent === t, text);
const add = async (page, what, f) => { await page.setInputFiles('#peFile', []); const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(`#peUp-${what}`)]); await chooser.setFiles(f); };
const addImage = async (page, w = 400, h = 300) => { await add(page, 'image', file('a.png', png(w, h))); await page.waitForSelector('#peScreen [data-el=image]'); };
/** What is on the preview from top to bottom: [data-el], with the box each has on the 1080x1920 (1920x1080) screen. */
const boxes = (page) => page.$$eval('#peScreen [data-el]', (l) => Object.fromEntries(l.map((n) => [n.dataset.el, { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight }])));
const stack = async (page) => Object.entries(await boxes(page)).sort((a, b) => a[1].y - b[1].y).map(([id]) => id);
const slide = (page, sel, v) => page.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
/** The page has stopped moving. The editor scrolls what has just got the focus clear of the preview a frame later. */
const still = (page) => page.evaluate(async () => {
  const now = () => `${scrollY} ${document.documentElement.scrollHeight}`, frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  for (let was = '', same = 0; same < 2;) { was = now(); await frame(); same = now() === was ? same + 1 : 0; }
});
const NO_MARGIN = '.pe-ctl *{scroll-margin:0!important}';
/** What has the focus: [its id, where it is if the bar or the preview covers it, or it is below the window]. */
const focusAt = (page) => page.evaluate(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the editor looks a frame after the focus came
  const e = document.activeElement, r = e.getBoundingClientRect(), pv = document.getElementById('pePv').getBoundingClientRect(), bar = document.querySelector('.pe-head').getBoundingClientRect().bottom;
  const under = e.closest('.pe-ctl') && (r.top < bar - 1 || (r.left < pv.right && r.right > pv.left && r.top < pv.bottom - 1 && r.bottom > pv.top) || r.top > innerHeight);
  return [e.id, under ? `${e.id || `${e.className} "${e.getAttribute('aria-label') || e.textContent}"`} at ${Math.round(r.top)}, preview to ${Math.round(pv.bottom)}` : ''];
});
/** Drag an element of the preview by so many pixels of the window. */
async function drag(page, id, dx, dy, act = async () => {}) {
  const b = await page.locator(`#peScreen [data-el="${id}"]`).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await act(); await page.mouse.up();
}

test('1. New local promo opens the editor at once, in the store\'s colours with its logo; its text is greyed and nothing is to be saved', async () => {
  const { page, close } = await open();
  await begin(page);
  assert.deepEqual([await page.isVisible('#titlebar'), await page.isVisible('#stView'), await page.isVisible('#app'), await page.locator('dialog[open]').count()], [false, false, false, 0]);
  const { colours } = (await api('GET', `/api/admin/pharmacies/${STORE}`)).body;
  assert.equal(await page.inputValue('#peBg0'), colours.primary.toLowerCase());
  assert.equal(await page.getAttribute('#peLook-0', 'aria-pressed'), 'true');
  assert.equal(await page.locator('#peScreen .fr-drift').count(), 1);
  await page.waitForFunction(() => document.querySelector('#peScreen .fr-logo img')?.naturalWidth > 0);
  assert.deepEqual(await page.$$eval('#peScreen .pe-ask', (l) => l.map((x) => [x.textContent.replace(/\s/g, ''), getComputedStyle(x).opacity, x.dataset.free])), [['Yourheading', '0.5', undefined], ['Yoursubheading', '0.5', undefined]]);
  assert.deepEqual(await page.$$eval('#peCtl h2', (l) => l.map((x) => x.textContent)), ['Text', 'Logo', 'Foreground image', 'Background']);
  assert.deepEqual([await page.textContent('#peLen'), await page.getAttribute('#peTurn [data-v=portrait]', 'aria-pressed'), await page.isDisabled('#peUndo')], ['8 s', 'true', true]);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'peT-l1', 'ready to type');
  // Play is what a screen shows: no greyed text, then the editor again after the promo's 8 seconds.
  await page.click('#pePlay');
  assert.deepEqual(await stack(page), ['logo']);
  await page.waitForFunction(() => document.querySelectorAll('#peScreen .pe-ask').length === 2);
  await page.click('#peBack');
  assert.equal(await page.isVisible('#stView'), true, 'nothing to ask about');
  await close();
});

test('2. a heading alone is saved, Inactive, named after it; the greyed subheading is on neither the card nor the screen', async () => {
  const { page, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Flu shots in ${Suburb}');
  assert.equal(await page.inputValue('#peName'), 'Flu shots in Ocean Grove');
  await save(page);
  await said(page, 'Flu shots in Ocean Grove is saved. Switch it on when you are ready.');
  const [t] = await saved();
  assert.deepEqual([t.name, t.active, t.design.layout, t.design.lines.map((l) => l.text)], ['Flu shots in Ocean Grove', false, 'free', ['Flu shots in ${Suburb}']]);
  assert.equal(await page.textContent('.ow-card .pr-stl'), 'Inactive');
  await page.waitForFunction(() => /Flu/.test(document.querySelector('.ow-card .tl-stage').textContent));
  assert.doesNotMatch(await page.textContent('.ow-card .tl-stage'), /subheading/);
  assert.equal(await page.evaluate(() => document.activeElement.className), 'tl-name', 'the focus is on its card');
  await page.click('.ow-card .pr-switch');
  await said(page, 'Flu shots in Ocean Grove is active.');
  const screen = await page.context().newPage();
  await screen.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-004&promo=local-promo`);
  await screen.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready && window.pharmacyScreen.localPromo);
  assert.match(await screen.textContent('#screen'), /Flu.*Ocean/s);
  assert.doesNotMatch(await screen.textContent('#screen'), /subheading/);
  // Saving the active one again changes the screens' config, and keeps it active and its name.
  await page.bringToFront();
  await page.click('.ow-card .tl-name');
  await page.fill('#peT-l1', 'Flu shots today');
  assert.equal(await page.inputValue('#peName'), 'Flu shots in Ocean Grove', 'a saved name is the person\'s');
  await save(page);
  await said(page, 'Flu shots in Ocean Grove is saved.');
  assert.equal((await api('GET', '/api/screens/VIC-MP-004')).body.localPromo.design.lines[0].text, 'Flu shots today');
  await close();
});

test('3. with nothing typed and no image, Save says what is missing and sends nothing; an image alone is enough', async () => {
  const { page, writes, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', '   ');
  await page.click('#peSave');
  assert.equal(await page.textContent('#peMissing'), 'Enter a heading, or add an image.');
  assert.deepEqual([await page.evaluate(() => document.activeElement.id), writes, (await saved()).length], ['peT-l1', [], 0]);
  await page.type('#peT-l1', 'x');
  assert.equal(await page.locator('#peMissing').count(), 0);
  await page.fill('#peT-l1', '');
  await addImage(page);
  await save(page);
  await said(page, 'Image promo is saved. Switch it on when you are ready.');
  const [t] = await saved();
  assert.deepEqual([t.name, t.design.lines, t.design.image.size, t.design.image.width], ['Image promo', [], 65, 400]);
  await close();
});

test('4. Typewriter, slow, Use for everything: every line types at that speed, the logo and the image fade; Play shows it', async () => {
  const { page, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Winter sale');
  await page.fill('#peT-l2', 'This week only');
  await addImage(page);
  await page.click('#pe-l1-fx');
  assert.deepEqual(await page.$$eval('.pe-fx button', (l) => l.map((b) => b.textContent.slice(2))), ['None', 'Fade', 'Slide up', 'Pop', 'Typewriter']);
  await page.click('#peFx-typewriter');
  const normal = parseFloat(await page.textContent('#peSpeedOut'));
  await slide(page, '#peSpeed', '-60');
  assert.ok(parseFloat(await page.textContent('#peSpeedOut')) > normal * 1.7, 'slower takes longer');
  await page.click('#peAll');
  assert.deepEqual([await page.textContent('#peAll'), await page.isDisabled('#peAll')], ['checkUsed for everything', true]);
  await page.click('#pe-logo-fx');
  assert.equal(await page.locator('.pe-fx button').count(), 4, 'a logo is not typed');
  await page.click('#pePlay');
  assert.deepEqual(await page.evaluate(() => { const s = document.getElementById('peScreen'); return [s.classList.contains('enter'), s.querySelectorAll('.fr-text .fr-win').length > 1, s.querySelector('[data-el=image]').dataset.free, s.querySelector('.fr-in').dataset.free, s.getAnimations({ subtree: true }).some((a) => a.playState === 'running' && a.effect.target.closest('.fr-win'))]; }), [true, true, 'fade', 'fade', true]);
  await save(page);
  const { lines, logo, image } = (await saved())[0].design;
  assert.deepEqual([...lines, logo, image].map((o) => [o.animation, o.speed]), [['typewriter', -60], ['typewriter', -60], ['fade', -60], ['fade', -60]]);
  await close();
});

test('5. a text background follows each line\'s own length', async () => {
  const { page, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Hearing checks at no cost now');
  await page.click('#pe-l1-highlight');
  await page.click('#peC-ffffff');
  const rows = await page.$$eval('#peScreen [data-el=l1] .fr-row', (l) => l.map((r) => [r.offsetWidth, getComputedStyle(r).backgroundColor]));
  assert.ok(rows.length >= 2 && new Set(rows.map((r) => r[0])).size === rows.length, JSON.stringify(rows));
  assert.ok(rows.every((r) => r[1] === 'rgb(255, 255, 255)'));
  assert.equal(await page.locator('#pe-l1-highlight i').count(), 1, 'its icon shows the colour');
  await page.$eval('#peOwn', (e) => { e.value = '#ffcc00'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  assert.equal(await page.$eval('#peScreen [data-el=l1] .fr-row', (r) => getComputedStyle(r).backgroundColor), 'rgb(255, 204, 0)');
  await close();
});

test('6. the image\'s up arrow takes it past the subheading, the heading and the logo, then stops; Undo goes back one at a time', async () => {
  const { page, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Heading'); await page.fill('#peT-l2', 'Subheading');
  await addImage(page);
  const steps = [['logo', 'l1', 'l2', 'image'], ['logo', 'l1', 'image', 'l2'], ['logo', 'image', 'l1', 'l2'], ['image', 'logo', 'l1', 'l2']];
  assert.deepEqual(await stack(page), steps[0]);
  for (const s of steps.slice(1)) { assert.equal(await page.isDisabled('#peHandUp'), false); await page.click('#peHandUp'); assert.deepEqual(await stack(page), s); }
  assert.deepEqual([await page.isDisabled('#peHandUp'), await page.isDisabled('#peUp')], [true, true]);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'peHandDown', 'the focus is not lost with it');
  for (const s of steps.slice(0, 3).reverse()) { await page.click('#peUndo'); assert.deepEqual(await stack(page), s); }
  await page.keyboard.press('Control+y');
  assert.deepEqual(await stack(page), steps[1]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await stack(page), steps[0]);
  await page.click('#peUndo'); // the image itself
  assert.equal(await page.locator('#peScreen [data-el=image]').count(), 0);
  await page.click('#peUndo');
  assert.equal(await page.inputValue('#peT-l2'), '', 'a field typed in is one step');
  await close();
});

test('7. dragged, a line stays where it is put, in one step; Down lines it up again below the next element', async () => {
  const { page, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Heading'); await page.fill('#peT-l2', 'Subheading');
  await addImage(page);
  const was = await boxes(page);
  await drag(page, 'l2', 40, -120);
  const moved = (await boxes(page)).l2, scale = await page.$eval('#peStage', (s) => 1080 / s.clientWidth);
  assert.ok(Math.abs(moved.x - was.l2.x - 40 * scale) < 4 && Math.abs(moved.y - was.l2.y + 120 * scale) < 4, JSON.stringify([was.l2, moved]));
  assert.equal(await page.evaluate(() => document.activeElement.id === 'peT-l2'), false, 'a drag is not a press');
  await page.click('#peUndo');
  assert.deepEqual((await boxes(page)).l2, was.l2);
  await page.click('#peRedo');
  assert.deepEqual((await boxes(page)).l2, moved);
  // Out past the edge it stops inside, and a fine-tune arrow from there moves it at once.
  await drag(page, 'l2', 900, 0);
  const edge = (await boxes(page)).l2;
  assert.ok(edge.x + edge.w <= 1080);
  await page.click('#pe-l2-pos');
  await page.click('#peNudge-left');
  assert.equal((await boxes(page)).l2.x, edge.x - 22);
  await page.click('#peHandDown');
  const after = await boxes(page);
  assert.deepEqual([await stack(page), Math.abs(after.l2.x + after.l2.w / 2 - 540) <= 1, after.l2.y >= after.image.y + after.image.h], [['logo', 'l1', 'image', 'l2'], true, true]);
  // Picking a spot clears a drag too.
  await drag(page, 'l1', 60, 60);
  await page.click('#pe-l1-pos');
  await page.click('#peAt-middle-centre');
  const l1 = (await boxes(page)).l1;
  assert.ok(Math.abs(l1.x + l1.w / 2 - 540) <= 1);
  await close();
});

test('8. an image larger than the screen is cropped at its edges; Fill the screen covers it, landscape too', async () => {
  const { page, close } = await open();
  await begin(page);
  await addImage(page);
  await page.click('#pe-image-size');
  await slide(page, '#peSize', '250');
  let im = (await boxes(page)).image;
  assert.ok(im.w > 1080 && im.x < 0 && im.x + im.w > 1080, JSON.stringify(im));
  assert.ok(await page.$eval('#peSel', (e) => { const r = e.getBoundingClientRect(), s = e.parentElement.getBoundingClientRect(); return r.left >= s.left && r.right <= s.right; }), 'its outline stays on the preview');
  await page.click('#peFill');
  assert.equal(await page.inputValue('#peSize'), '100');
  for (const [way, W, H] of [['portrait', 1080, 1920], ['landscape', 1920, 1080]]) {
    await page.click(`#peTurn [data-v=${way}]`);
    im = (await boxes(page)).image;
    assert.ok(im.x <= 0 && im.y <= 0 && im.x + im.w >= W && im.y + im.h >= H, `${way} ${JSON.stringify(im)}`);
  }
  assert.equal(await page.isHidden('#peHand'), true, 'it has no place among the others');
  await page.click('#peFill');
  assert.equal(await page.inputValue('#peSize'), '65');
  await page.click('#peFront');
  await save(page);
  const { image } = (await saved())[0].design;
  assert.deepEqual([image.fill, image.front, image.size], [false, true, 65]);
  await close();
});

test('9. One colour and back brings the second colour back; so do an image and Colour, with the movement', async () => {
  const { page, close } = await open();
  await begin(page);
  await page.click('#peLook-1');
  await page.click('#movement-glow');
  await page.click('#count-1');
  assert.deepEqual([await page.locator('#peBg1').count(), await page.locator('#peScreen .fr-bg > *').count(), await page.locator('.pe-looks button').count()], [0, 1, 8]);
  await page.click('#count-2');
  assert.deepEqual([await page.inputValue('#peBg0'), await page.inputValue('#peBg1'), await page.locator('#peScreen .fr-g1').count()], ['#0b5f63', '#22a99a', 1]);
  await page.click('#bg-image');
  assert.equal(await page.locator('#peScreen .fr-g1').count(), 1, 'the colours stay until there is an image');
  await add(page, 'background', file('b.png', png(300, 200)));
  await page.waitForSelector('#peScreen .fr-bg > img');
  await slide(page, '#peDarken', '60');
  assert.equal(await page.$eval('#peScreen .fr-bg > i', (e) => e.style.background), 'rgba(0, 0, 0, 0.6)');
  await page.click('#bg-colour');
  assert.equal(await page.inputValue('#peBg1'), '#22a99a');
  await page.click('#bg-image');
  assert.equal(await page.inputValue('#peDarken'), '60');
  await page.click('#peRm-background');
  assert.equal(await page.inputValue('#peBg1'), '#22a99a');
  await close();
});

test('10. a file that is not an image, and one over the limit, are refused in plain words and change nothing', async () => {
  const { page, writes, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Heading');
  const was = await page.innerHTML('#peScreen');
  const refused = async (what, f, text) => { await add(page, what, f); await page.waitForFunction(([w, t]) => document.getElementById(`peE-${w}`)?.textContent === t, [what, text]); };
  await refused('image', file('photo.png', Buffer.from('not a picture')), 'This file is not a PNG, JPEG or WebP image. Choose another file.');
  await refused('image', file('photo.png', Buffer.concat([png(10, 10), Buffer.alloc(MAX_FILE_BYTES)])), 'This image is 20.1 MB. Choose one up to 20 MB.');
  await refused('logo', file('logo.png', Buffer.from('<svg/>')), 'This file is not a PNG, JPEG or WebP image. Choose another file.');
  assert.deepEqual([await page.innerHTML('#peScreen'), writes], [was, []]);
  // A good one after it: the message goes, and it can be the logo, with the store's put back afterwards.
  await add(page, 'logo', file('logo.png', png(200, 100)));
  await page.waitForSelector('#peLogoStore');
  assert.equal(await page.locator('#peE-logo').count(), 0);
  await page.click('#pePanel');
  assert.equal(await page.locator('#peScreen .fr-panel').count(), 1);
  await page.click('#peLogoStore');
  await page.click('#peLogoOn');
  assert.deepEqual([await page.locator('#peScreen .fr-logo').count(), await page.textContent('#peLogoOn span:last-child')], [0, 'Hidden']);
  await close();
});

test('11. leaving with changes asks first; a save that fails keeps the design on screen, and can be tried again', async () => {
  const { page, offline, close } = await open();
  await begin(page);
  await page.fill('#peT-l1', 'Keep me');
  await page.click('#peBack');
  await page.waitForSelector('#owLeave[open]');
  await page.click('#owLeave [data-close]');
  assert.equal(await page.inputValue('#peT-l1'), 'Keep me');
  offline(true);
  await page.click('#peSave');
  await page.waitForSelector('#peErr:not([hidden])');
  assert.equal(await page.textContent('#peErr'), 'This local promo is not saved. The server could not be reached. Check your connection and try again.');
  assert.deepEqual([await page.inputValue('#peT-l1'), /Keep/.test(await page.textContent('#peScreen')), await page.textContent('#peSave'), await page.$eval('#peBody', (e) => e.inert)], ['Keep me', true, 'Save', false]);
  offline(false);
  await save(page);
  assert.equal((await saved()).length, 1);
  // Discard: the changes go, the saved one stays.
  await page.click('.ow-card .tl-name');
  await page.fill('#peName', 'Other name');
  await page.click('#peBack');
  await page.click('#owLeaveOk');
  await back(page);
  assert.equal((await saved())[0].name, 'Keep me');
  // An image still on its way is a change too, and Save waits for it.
  await page.click('.ow-card .tl-name');
  let arrive;
  const held = new Promise((r) => { arrive = r; });
  await page.route('**/template-images', async (route) => { const response = await route.fetch(); await held; await route.fulfill({ response }); });
  await add(page, 'image', file('a.png', png(40, 30)));
  await page.waitForSelector('#peUp-image[aria-disabled=true]');
  await page.focus('#peSave');
  await page.keyboard.press('Enter');
  assert.equal(await page.textContent('#peErr'), 'An image is still uploading. Save when it is in.');
  await page.click('#peBack');
  await page.waitForSelector('#owLeave[open]');
  await page.click('#owLeave [data-close]');
  arrive();
  await page.waitForSelector('#peScreen [data-el=image]');
  await close();
});

test('12. a Sales promo from before opens its own form, and a duplicate of a new one opens the editor', async () => {
  const { page, close } = await open();
  const make = async (name, design) => assert.equal((await api('POST', at(), { body: { name, design } })).status, 201);
  await make('Old sale', { layout: 'sales-promo', sale: { headline1: 'BIG', brands: ['ORAL-B'], value: 25, endDate: '2037-01-31', lead: 'UP TO', suffix: 'OFF', caption: '', headline2: 'SALE', panelLabel: 'ENDS' } });
  await make('New kind', { layout: 'free', background: { type: 'colour', colours: ['#ffffff'] }, lines: [{ id: 'h', kind: 'heading', text: 'Hello' }] });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const card = (n) => page.locator('.ow-card', { has: page.locator(`.tl-name span:text-is("${n}")`) });
  await card('Old sale').locator('.tl-name').click();
  assert.deepEqual([await page.inputValue('#owsB0'), await page.isVisible('#promoEd')], ['ORAL-B', false]);
  await page.click('#owfBack');
  await card('New kind').locator('.pf-dots').click();
  await card('New kind').locator('[data-act=duplicate]').click();
  await card('New kind (copy)').locator('.tl-name').click();
  assert.deepEqual([await page.inputValue('#peName'), await page.inputValue('#peT-h'), await page.locator('.pe-el input').count()], ['New kind (copy)', 'Hello', 1]);
  await page.click('#peBack');
  await back(page);
  await close();
});

for (const [width, height] of [[1024, 768], [768, 1024], [390, 844], [320, 568]]) test(`14. ${width}px: the preview stays in view, nothing overlaps or runs past the frame, everything is at least 44px; by touch and by keyboard`, async () => {
  const { page, close } = await open({ viewport: { width, height }, hasTouch: true, isMobile: width < 700 });
  await page.tap('#owNew:not([disabled])');
  await ready(page);
  const check = async (what) => {
    const r = await page.evaluate(() => {
      const out = [], seen = (e) => e.offsetParent && !e.disabled && e.getBoundingClientRect().width > 0;
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('scrolls sideways');
      const all = [...document.querySelectorAll('#promoEd :is(button,input:not([type=file]),.infowrap .ms)')].filter(seen).map((e) => [e, e.getBoundingClientRect()]);
      for (const [e, r] of all) {
        if (r.width < 43.5 || r.height < 43.5) out.push(`${e.id || e.className} is ${Math.round(r.width)}x${Math.round(r.height)}`);
        if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`${e.id} runs past the frame`);
      }
      const same = all.filter(([e]) => !e.closest('.pf-menu')), over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const group = (e) => (e.closest('.pe-head') ? 'head' : e.closest('.pe-pv') ? 'pv' : 'ctl'); // the bar and the preview stay while the controls go under them
      same.forEach(([a, x], i) => same.slice(i + 1).forEach(([b, y]) => { if (group(a) === group(b) && over(x, y)) out.push(`${a.id} overlaps ${b.id || b.className}`); }));
      const s = document.getElementById('peStage').getBoundingClientRect();
      if (s.top < 0 || s.bottom > innerHeight) out.push('the preview is not in view');
      return out;
    });
    assert.deepEqual(r, [], what);
  };
  await check('new');
  await page.tap('#peT-l1');
  await page.keyboard.type('Flu shots');
  for (const k of ['fx', 'pos', 'size', 'colour', 'highlight']) { await page.tap(`#pe-l1-${k}`); await check(k); }
  await add(page, 'image', file('a.png', png(400, 300)));
  await page.waitForSelector('#peScreen [data-el=image]');
  await check('image');
  for (const id of ['#pe-image-size', '#pe-logo-pos', '#bg-image', '#bg-colour']) { await page.tap(id); await check(id); }
  await page.tap('#peTurn [data-v=landscape]');
  await check('landscape');
  await page.tap('#peTurn [data-v=portrait]');
  // Every tooltip opens inside the frame.
  for (const ms of await page.locator('#peCtl .infowrap .ms').all()) { await ms.tap(); assert.ok(await ms.evaluate((e) => { const r = e.nextElementSibling.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })); }
  // The last one tapped has the focus, and the page is still, before where it is scrolled to is noted.
  await page.waitForFunction(() => document.activeElement === [...document.querySelectorAll('#peCtl .infowrap .ms')].at(-1));
  await still(page);
  // Dragged by touch on the preview: the element moves and the page does not.
  const b = await page.locator('#peScreen [data-el=l1]').boundingBox(), was = (await boxes(page)).l1, top = await page.evaluate(() => scrollY);
  const cdp = await page.context().newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await touch('touchStart', x, y);
  for (let i = 1; i <= 5; i++) await touch('touchMove', x, y - 5 * i);
  await touch('touchEnd');
  await page.waitForFunction((v) => document.querySelector('#peScreen [data-el=l1]').offsetTop < v, was.y);
  assert.equal(await page.evaluate(() => scrollY), top);
  // The keyboard gets to everything, and what has the focus is never under the bar or the preview.
  const tabThrough = async (key) => {
    const reached = new Set();
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press(key);
      const [id, hidden] = await focusAt(page);
      assert.equal(hidden, '');
      if (id === 'peBack' || (id === 'peName' && reached.has(id))) break;
      reached.add(id);
    }
    return reached;
  };
  await page.focus('#peBack');
  const reached = await tabThrough('Tab');
  const missed = await page.$$eval('#promoEd :is(button,input:not([type=file]))', (l) => l.filter((e) => e.id && e.offsetParent && !e.disabled).map((e) => e.id));
  assert.deepEqual(missed.filter((id) => !reached.has(id) && id !== 'peBack'), []);
  // Some browsers put what gets the focus in the middle of the window, whatever scroll-margin says: the same without it, both ways.
  const style = await page.addStyleTag({ content: NO_MARGIN });
  await page.focus('#peBack');
  await tabThrough('Tab');
  await page.focus('#peBack');
  await tabThrough('Shift+Tab');
  await style.evaluate((e) => e.remove());
  // An option opened, used and closed with the keys alone.
  await page.focus('#pe-l1-size');
  await page.keyboard.press('Enter');
  await page.focus('#size-L');
  await page.keyboard.press('Space');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.getAttribute('aria-pressed')]), ['size-L', 'true']);
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.querySelectorAll('.pe-panel').length]), ['pe-l1-size', 0]);
  await close();
});

test('on a phone what is being used stays clear of the preview as options, a message and a taller preview come and go; what was scrolled away from does not pull the page back', async () => {
  const { page, close } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.tap('#owNew:not([disabled])');
  await ready(page);
  await page.addStyleTag({ content: NO_MARGIN });
  const clear = async (id, what) => assert.deepEqual(await focusAt(page), [id, ''], what);
  const height = () => page.evaluate(() => [document.getElementById('pePv').offsetHeight, parseFloat(document.getElementById('promoEd').style.getPropertyValue('--pe-pv'))]);
  await page.fill('#peT-l1', 'x'.repeat(58));
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  for (const k of ['fx', 'pos', 'colour']) for (const what of ['opened', 'closed']) { await page.focus(`#pe-l1-${k}`); await page.keyboard.press('Enter'); await clear(`pe-l1-${k}`, `${k} ${what}`); }
  // A message under the bar moves the controls: shown for a token there is no room for, gone at the next letter.
  await page.click('.pe-el[data-el=l1] .pf-dots'); await page.click('.pe-el[data-el=l1] [data-act=token-Suburb]');
  assert.equal(await page.isVisible('#peErr'), true);
  await clear('peT-l1', 'message shown');
  await page.keyboard.type('y');
  assert.equal(await page.isVisible('#peErr'), false);
  await clear('peT-l1', 'message gone');
  // The height the browser is told is the preview's own at once, not when an observer gets to it.
  for (const way of ['landscape', 'portrait']) {
    const [real, told] = await page.evaluate((v) => { document.querySelector(`#peTurn [data-v=${v}]`).click(); return [document.getElementById('pePv').offsetHeight, parseFloat(document.getElementById('promoEd').style.getPropertyValue('--pe-pv'))]; }, way);
    assert.equal(told, real, way);
  }
  assert.equal(...await height());
  // The field keeps the focus, far above: moving something on the preview leaves the page where it is.
  await page.focus('#peT-l1');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const top = await page.evaluate(() => scrollY), b = await page.locator('#peScreen .fr-in').boundingBox();
  assert.ok(top > 300);
  const cdp = await page.context().newCDPSession(page), touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: b.x + b.width / 2, y: b.y + b.height / 2 + y }] });
  await touch('touchStart', 0);
  for (let i = 1; i <= 5; i++) await touch('touchMove', 5 * i);
  await touch('touchEnd');
  await page.waitForFunction(() => !document.getElementById('peUndo').disabled);
  await focusAt(page);
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, scrollY]), ['peT-l1', top]);
  await close();
});

test('lines are added, given a token at the cursor and removed; pressing the preview selects', async () => {
  const { page, close } = await open();
  await begin(page);
  for (const kind of ['smallPrint', 'offer', 'heading', 'subheading']) await page.click(`#peAdd-${kind}`);
  assert.deepEqual(await page.$$eval('.pe-el > label', (l) => l.map((x) => x.textContent)), ['Heading', 'Subheading', 'Offer', 'Heading', 'Subheading', 'Small print']);
  assert.equal(await page.isDisabled('#peAdd-offer'), true, 'six at most');
  const token = async (id, name) => { await page.click(`.pe-el[data-el=${id}] .pf-dots`); await page.click(`.pe-el[data-el=${id}] [data-act=token-${name}]`); };
  await page.fill('#peT-l1', 'Hello today');
  await page.$eval('#peT-l1', (e) => { e.focus(); e.setSelectionRange(5, 5); });
  await token('l1', 'Suburb');
  assert.equal(await page.inputValue('#peT-l1'), 'Hello ${Suburb} today');
  await page.waitForFunction(() => /Ocean/.test(document.querySelector('#peScreen [data-el=l1]').textContent));
  await page.fill('#peT-l1', 'x'.repeat(58));
  await token('l1', 'Suburb');
  assert.equal(await page.textContent('#peErr'), 'There is no room for that in this line.');
  await page.click('.pe-el[data-el=l2] .pf-dots');
  await page.click('.pe-el[data-el=l2] [data-act=remove]');
  assert.equal(await page.locator('.pe-el[data-el=l2]').count(), 0);
  await page.click('#peScreen [data-el=l1]', { force: true });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'peT-l1');
  await page.click('#peScreen .fr-in', { force: true });
  assert.deepEqual([await page.evaluate(() => document.activeElement.id), await page.isVisible('#peAt-top-centre'), await page.isVisible('#peSel')], ['pe-logo-pos', true, true]);
  await page.mouse.click(...await page.$eval('#peStage', (s) => { const r = s.getBoundingClientRect(); return [r.left + 5, r.bottom - 5]; }));
  assert.equal(await page.isVisible('#peSel'), false, 'the background: nothing is selected');
  await page.fill('#peName', 'My name');
  await page.fill('#peT-l1', 'Another heading');
  assert.equal(await page.inputValue('#peName'), 'My name');
  await page.fill('#peName', '');
  await page.press('#peName', 'Tab');
  assert.equal(await page.inputValue('#peName'), 'Another heading', 'cleared, it follows the heading again');
  await close();
});

test('the colours go on moving while a line is typed; with reduced motion nothing moves until Play is pressed', async () => {
  const { page, close } = await open();
  await begin(page);
  const time = () => page.evaluate(() => document.querySelector('#peScreen .fr-drift').getAnimations()[0]?.currentTime ?? null);
  await page.evaluate(() => { document.querySelector('#peScreen .fr-drift').getAnimations()[0].currentTime = 5000; });
  await page.keyboard.type('Hello');
  assert.ok(await time() >= 5000);
  await close();
  const calm = await open({ reducedMotion: 'reduce' });
  await begin(calm.page);
  await calm.page.fill('#peT-l1', 'Hello');
  const running = () => calm.page.evaluate(() => document.getElementById('peScreen').getAnimations({ subtree: true }).length);
  assert.equal(await running(), 0);
  await calm.page.click('#pe-l1-fx'); await calm.page.click('#peFx-pop');
  assert.equal(await running(), 0);
  await calm.page.click('#pePlay');
  assert.ok(await running() >= 3);
  await calm.page.fill('#peT-l1', 'Hello again');
  assert.equal(await running(), 0);
  await calm.close();
});

test('13. head office has the same editor at a location, with Download MP4; a store user has it for its own location only', async () => {
  for (const [id, status] of [[FIRST, 403], [STORE, 201]]) assert.equal((await api('POST', at(id), { token: 'dev-store', body: { name: 'x', design: { layout: 'free', background: { type: 'colour', colours: ['#ffffff'] }, lines: [{ id: 'a', kind: 'heading', text: 'x' }] } } })).status, status);
  const { page, close } = await open({ token: 'dev-admin', fresh: FIRST });
  await page.click('#tlSet');
  await page.waitForFunction(() => !!window.pharmacyAdmin.state.cur && !document.getElementById('settingsView').hidden);
  await page.click('#setBtn');
  // Picking the one already open reads it again, with nothing to wait for.
  if (await page.evaluate((id) => window.pharmacyAdmin.state.cur.id !== id, FIRST)) await page.selectOption('#pvSel', FIRST);
  await page.waitForFunction((id) => window.pharmacyAdmin.state.cur.id === id, FIRST);
  await begin(page);
  assert.deepEqual([await page.isVisible('#promoEd'), await page.isVisible('#titlebar')], [true, false]);
  await page.fill('#peT-l1', 'By head office');
  assert.equal(await page.getAttribute('#dlBtn', 'title'), 'Save this local promo first to download its video.');
  await save(page);
  await said(page, 'By head office is saved. Switch it on when you are ready.');
  assert.deepEqual([await page.isVisible('#toolbar'), await page.isVisible('.controls #dlBtn'), (await saved(FIRST)).map((t) => t.name)], [true, true, ['By head office']]);
  await page.click('.ow-card .tl-name');
  await page.click('#peTurn [data-v=landscape]');
  assert.match(await page.getAttribute('#dlBtn', 'title'), /^Download this local promo as an MP4 \(landscape\)/);
  assert.equal(await page.isVisible('#pePv #dlBtn'), true);
  await page.click('#peBack');
  await back(page);
  assert.equal(await page.isVisible('#pvSel'), true);
  // The same from a ?store= link, on that location's page.
  await close();
  const link = await open({ token: 'dev-admin', path: '/admin/?store=VIC-MP-001', fresh: null });
  await begin(link.page);
  assert.equal(await link.page.isVisible('#dlBtn'), false);
  await link.page.click('#peBack');
  await back(link.page);
  await link.close();
});
