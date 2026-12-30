// A location's own templates drawn by the screen's render engine in Chromium: whatever is typed, every line stays inside
// its area in both orientations, with and without a logo and an image (js/own-templates.js, css/screen.css).
//   npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { LAYOUTS } = require('../../config-api/src/own-templates.js');
const { png } = require('../../config-api/test/images.js');
const IMAGE = { url: `data:image/png;base64,${png(300, 200).toString('base64')}`, width: 300, height: 200 };

let server, browser, page;
before(async () => {
  server = await serve(0);
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/pharmacy-screen.html?mockapi=1&device=TEST&promo=morning&scene=0`);
  await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
});
after(async () => { await browser.close(); server.close(); });

const draw = (design, orientation, store = {}) => page.evaluate(async ([design_, orientation_, store_]) => {
  const [{ renderScene }, { ownPlay }, { auditScene }] = await Promise.all([import('./js/render.js'), import('./js/own-templates.js'), import('./js/fit-text.js')]);
  const el = document.getElementById('screen');
  const s = { name: 'Bayside Dental', suburb: '', tz: 'Australia/Melbourne', phone: '03 9000 0000', state: 'VIC', storeCode: 'VIC-DN-001', sessions: [], special: [], tokens: {}, brand: { p: '#0f1050', a: '#5ee6b0' }, logo: null, ...store_ };
  const opts = { store: s, play: ownPlay({ name: 'x', design: design_ }), orientation: orientation_, scene: 0 };
  const first = renderScene(el, opts);
  await first.ready;
  const kept = el.firstElementChild;
  renderScene(el, opts);
  const box = el.getBoundingClientRect();
  return { fit: first.fit, problems: auditScene(el, first.G), kept: kept === el.firstElementChild, size: [el.offsetWidth, el.offsetHeight], text: [...el.querySelectorAll('[data-block]')].map((x) => x.textContent), tags: el.querySelectorAll('.ow-in b, .ow-in script').length,
    out: [...el.querySelectorAll('.ow-logo img, .ow-ico, .ow-in > *')].filter((x) => { const r = x.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1; }).length };
}, [design, orientation, store]);

test('every layout holds the longest copy it accepts, both ways up', async () => {
  const COPY = { short: () => 'Hi', words: (n) => 'Longer wording here '.repeat(20).slice(0, n).trim(), one: (n) => 'W'.repeat(n) };
  for (const l of LAYOUTS.filter((x) => !x.sale && !x.free)) for (const orientation of ['portrait', 'landscape']) for (const image of l.image === 'optional' ? [true, false] : [true]) for (const logo of [null, IMAGE.url]) for (const [kind, copy] of Object.entries(COPY)) {
    const design = { layout: l.id, images: { portrait: image ? { ...IMAGE, crop: null } : null, landscape: null }, ...(l.service ? { service: { id: 's', icon: 'dentistry', label: 'x' } } : {}), text: Object.fromEntries(l.blocks.map((b) => [b.id, { text: copy(b.max) }])) };
    const r = await draw(design, orientation, { logo });
    const what = `${l.id} ${orientation} ${kind}${image ? ' image' : ''}${logo ? ' logo' : ''}`;
    assert.deepEqual([r.fit.ok, r.problems, r.out, r.text.length], [true, [], 0, l.blocks.length], what);
    assert.equal(r.kept, true, `${what}: drawn again unchanged, its elements stay`);
    assert.deepEqual(r.size, orientation === 'landscape' ? [1920, 1080] : [1080, 1920]);
  }
});

test('a Sales promo holds the longest copy it accepts, both scenes and both ways up, as plain text', async () => {
  const max = LAYOUTS.find((l) => l.sale).sale, words = (n) => 'Longer wording here '.repeat(20).slice(0, n).trim();
  const long = { ...Object.fromEntries(['headline1', 'headline2', 'lead', 'suffix', 'caption', 'panelLabel'].map((k) => [k, words(max[k])])), brands: Array(6).fill('W'.repeat(30)), value: 99, endDate: '2026-09-23' };
  const own = { ...long, footer: { custom: true, line1: words(max.footer), line2: words(max.footer) } };
  const short = { headline1: '<b>Hi</b>', headline2: '', brands: ['A'], lead: '', value: 1, suffix: '', caption: '', endDate: '2026-12-02', panelLabel: '' };
  for (const [kind, sale] of [['long', long], ['own footer', own], ['short', short]]) for (const orientation of ['portrait', 'landscape']) for (const scene of [0, 1]) {
    const r = await page.evaluate(async ([sale_, orientation_, scene_]) => {
      const [{ renderScene }, { ownPlay }, { auditScene }] = await Promise.all([import('./js/render.js'), import('./js/own-templates.js'), import('./js/fit-text.js')]);
      const el = document.getElementById('screen');
      const store = { name: 'Bayside Dental', suburb: '', tz: 'Australia/Melbourne', phone: '', state: 'VIC', storeCode: 'VIC-DN-001', sessions: [], special: [], tokens: {}, brand: { p: '#0f1050', a: '#5ee6b0' }, logo: null };
      const out = renderScene(el, { store, play: ownPlay({ name: 'x', design: { layout: 'sales-promo', sale: sale_ } }), orientation: orientation_, scene: scene_ });
      return { problems: auditScene(el, out.G), tags: el.querySelectorAll('.sl h2 b').length };
    }, [sale, orientation, scene]);
    assert.deepEqual(r, { problems: [], tags: 0 }, `${kind} ${orientation} scene ${scene + 1}`);
  }
});

test('Download MP4 films a Sales promo from its saved design, both scenes in 10 seconds', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 } }), film = await ctx.newPage();
  await film.addInitScript(() => { window.pharmacyScreenTemplate = { id: 's', name: 'Sale', design: { layout: 'sales-promo', images: { portrait: null, landscape: null }, text: {}, sale: { headline1: 'WINTER', headline2: 'SALE', brands: ['ORAL-B'], lead: 'UP TO', value: 25, suffix: 'OFF', caption: '', endDate: '2037-01-31', panelLabel: 'ENDS' } } }; });
  await film.goto(`http://127.0.0.1:${server.address().port}/pharmacy-screen.html?mockapi=1&device=TEST&capture=1`);
  await film.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  assert.match(await film.textContent('#screen'), /WINTER.*ORAL-B/s);
  assert.equal(await film.evaluate(() => window.pharmacyScreen.capture()), 10);
  await film.waitForFunction(() => document.querySelector('#screen .sl-val')?.textContent === '25');
  await ctx.close();
});

test('copy is plain text: markup shows as typed, tokens fill, one with no value leaves nothing behind', async () => {
  const design = { layout: 'image-headline', images: { portrait: { ...IMAGE, crop: null } }, text: { headline: { text: 'Hello, ${Suburb}' }, offer: { text: '<b>10%</b> at ${StoreName} ${Nope}' }, smallPrint: { text: '${Phone} ${State} ${StoreCode} ${Parking}' } } };
  const none = await draw(design, 'portrait');
  assert.deepEqual([none.text, none.tags], [['Hello', '<b>10%</b> at Bayside Dental', '03 9000 0000 VIC VIC-DN-001'], 0]);
  const some = await draw(design, 'portrait', { suburb: 'Sandringham', tokens: { Parking: 'at the rear' } });
  assert.deepEqual([some.text[0], some.text[2]], ['Hello, Sandringham', '03 9000 0000 VIC VIC-DN-001 at the rear']);
});

/** Play a template's entrance, then read its copy as it is at each time (ms), the effects held there. */
const play = (design, orientation, times, { store = {}, on = page } = {}) => on.evaluate(async ([design_, orientation_, store_, times_]) => {
  const [{ renderScene }, { ownPlay }, { auditScene }] = await Promise.all([import('./js/render.js'), import('./js/own-templates.js'), import('./js/fit-text.js')]);
  const el = document.getElementById('screen');
  const s = { name: 'Bayside Dental', suburb: 'Sandringham', tz: 'Australia/Melbourne', phone: '', state: 'VIC', storeCode: 'VIC-DN-001', sessions: [], special: [], tokens: {}, brand: { p: '#0f1050', a: '#5ee6b0' }, logo: null, ...store_ };
  const opts = { store: s, play: ownPlay({ name: 'x', design: design_ }), orientation: orientation_, scene: 0 };
  renderScene(el, opts); // drawn still first, as for Download MP4: the entrance must start on the same markup
  const image = el.querySelector('.ow-img img');
  const r = renderScene(el, { ...opts, enter: true });
  const sameImage = image === el.querySelector('.ow-img img');
  const running = el.getAnimations({ subtree: true });
  running.forEach((a) => a.pause());
  const screen = el.getBoundingClientRect();
  const shown = (b) => { const l = [...b.querySelectorAll('span')]; return l.length ? l.filter((x) => getComputedStyle(x).visibility === 'visible').length / l.length : +getComputedStyle(b).opacity; };
  const at = times_.map((t) => {
    running.forEach((a) => { a.currentTime = t; });
    return Object.fromEntries([...el.querySelectorAll('[data-block]')].map((b) => [b.dataset.block, { shown: shown(b), still: getComputedStyle(b).transform === 'none', letters: [...b.querySelectorAll('span')].map((x) => { const q = x.getBoundingClientRect(); return [q.left - screen.left, q.top - screen.top, q.width]; }).join(';') }]));
  });
  // A redraw with nothing changed leaves the effects running; one with new copy shows all of it at once.
  renderScene(el, opts);
  const carriesOn = el.classList.contains('enter');
  renderScene(el, { ...opts, store: { ...s, brand: { p: '#101010', a: '#5ee6b0' }, name: 'New name', logo: design_.images.portrait.url } });
  return { fit: r.fit, problems: auditScene(el, r.G), at, count: running.length, props: [...new Set(running.flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)).sort(),
    sameImage, carriesOn, after: el.getAnimations({ subtree: true }).length, text: [...el.querySelectorAll('[data-block]')].map((x) => x.textContent) };
}, [design, orientation, store, times]);
const poster = (text) => ({ layout: 'image-headline', images: { portrait: { ...IMAGE, crop: null }, landscape: null }, text });
const LONG = 'Winter vaccinations for the whole family at ${StoreName}, ${Suburb}';

test('text effects play in the chosen order and all copy is on screen and still by 3 seconds, both ways up', async () => {
  for (const orientation of ['portrait', 'landscape']) for (const effect of ['fade', 'slide', 'pop', 'typewriter']) {
    const r = await play(poster({ headline: { text: LONG, effect, order: 2 }, offer: { text: 'Book today', effect, order: 1 }, smallPrint: { text: 'Terms apply', effect, order: 3 } }), orientation, [0, 800, 3000, 9900]);
    const what = `${effect} ${orientation}`, [start, first, ...end] = r.at;
    assert.deepEqual(Object.values(start).map((b) => b.shown), [0, 0, 0], what);
    assert.ok(first.offer.shown > 0.9 && first.headline.shown < 0.5 && first.smallPrint.shown === 0, `${what}: ${JSON.stringify(first, (k, v) => (k === 'letters' ? undefined : v))}`);
    for (const t of end) assert.ok(Object.values(t).every((b) => b.shown === 1 && b.still), what);
    assert.deepEqual(r.props, { fade: ['opacity'], slide: ['opacity', 'transform'], pop: ['opacity', 'transform'], typewriter: ['visibility'] }[effect], what);
    assert.deepEqual([r.fit.ok, r.problems, r.sameImage, r.carriesOn, r.after], [true, [], true, true, 0], what);
  }
});

test('Typewriter keeps every letter where it ends up, with the tokens already filled', async () => {
  for (const orientation of ['portrait', 'landscape']) for (const text of [LONG, 'W'.repeat(120), 'Tom & <b>Jo</b> 👨‍👩‍👧 café ${Suburb}']) {
    const r = await play(poster({ headline: { text, effect: 'typewriter' }, offer: { text: 'Now', effect: 'none' } }), orientation, [0, 500, 1200, 3000]);
    assert.ok(r.at[0].headline.letters.length > 20);
    assert.equal(new Set(r.at.map((t) => t.headline.letters)).size, 1, `${orientation} ${text}`);
    assert.ok(r.at[1].headline.shown > 0 && r.at[1].headline.shown < 1);
    assert.deepEqual([r.fit.ok, r.at[0].offer.shown], [true, 1], 'None is there from the start');
    assert.doesNotMatch(r.text[0], /\$\{/);
  }
  assert.match((await play(poster({ headline: { text: LONG, effect: 'typewriter' } }), 'portrait', [0], { store: { name: 'Bay' } })).text[0], /Sandringham$/);
});

test('a template saved before effects fades in; with reduced motion the copy simply shows', async () => {
  const old = await play(poster({ headline: { text: 'Hi' }, offer: { text: 'Book today' } }), 'portrait', [0, 3000]);
  assert.deepEqual([old.count, old.props], [2, ['opacity']]);
  const still = await (await browser.newContext({ viewport: { width: 1080, height: 1920 }, reducedMotion: 'reduce' })).newPage();
  await still.goto(page.url());
  await still.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
  for (const effect of ['fade', 'slide', 'pop', 'typewriter']) {
    const r = await play(poster({ headline: { text: 'Hi', effect }, offer: { text: 'Book today', effect } }), 'portrait', [0], { on: still });
    assert.deepEqual([r.count, r.at[0].headline.shown, r.at[0].offer.shown], [0, 1, 1], effect);
  }
  await still.context().close();
});
