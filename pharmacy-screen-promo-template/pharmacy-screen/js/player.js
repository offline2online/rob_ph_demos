// The player page: reads the campaign URL, gets the store's data and config live, and plays the promotion.
//
//   pharmacy-screen.html?device=${UniqueDeviceID}&promo=<promo id>
//
// The promo ID (the template's code) says exactly what plays; an unknown one shows an error, never another template.
// The orientation is the screen's own shape (wider than tall: landscape), followed if it changes; orientation=portrait
// or orientation=landscape overrides it.
//
// Store data comes from the back-end proxy (GET /api/device/{device}/campaign_data, ph-proxy/), config from
// the public config read (GET /api/screens/{store_code}, config-api/), both through js/live-data.js: polled
// every 20 s / 15 s, last good server first, re-rendered only on change, last good result kept in
// localStorage. The servers are the page's <meta name="pharmacy-screen-api"> (empty: this page's origin).
//
// Playback: the promotion plays once through and then stays on its last scene (an occasion: its last beat), fully
// drawn, until the PH player loads the next campaign of its rotation. It plays from the start again when the page is
// loaded again and when it becomes visible again after being hidden (visibilitychange, pageshow). The held scene still follows the store's clock and new data, redrawn in place.
//   loop=1             loop forever instead (the behaviour before), for a screen that shows this one campaign only
//   capture=1          the MP4 export's frame capture (config-api/src/video/): draws the first scene and waits, with no
//                      service worker, no polling after the first data and no clock ticks, until the renderer calls
//                      window.pharmacyScreen.capture(), which plays one loop (as loop=1) from the first scene under
//                      the renderer's stepped clock. A location's own template may be one no public address serves (Inactive):
//                      the renderer hands it to the page it opens (window.pharmacyScreenTemplate, read only here)
//
// Testing parameters (not used by the PH player):
//   mockapi=1          use the seed fixtures (fixtures/campaign-data.json, fixtures/config.json) instead of the API
//   debug=1            show the debug panel: device, store code, last fetch, server used, test time override
//   scene=<n>          hold on scene n (0-based) instead of playing the promotion (an occasion: beat n, held still)
//   now=<day>-<HH:MM>  pretend the store's local time is this, e.g. now=fri-18:45 (the "Open today" bar)
//   date=<YYYY-MM-DD>  pretend the store's date is this, e.g. date=2026-12-20 (which special opening hours apply;
//                      MM-DD for this year). With now= too, the time
//                      comes from now= and the weekday from the date.
//
// Scheduling: Personalisation Hub's campaign schedules decide when Morning, Afternoon, Sales Promos, Closed and the day
// templates (Christmas, New Year's, …) play: each plays whenever its URL is opened, whatever the date. promo=sale's end
// date is wording only ("Finishes Wednesday 2nd December").
// Any other promotion can have schedules of the location's own (docs/SCHEDULE-CONTRACT.md): they restrict it, so outside
// them this page plays the location's Fallback instead, and changes over on the minute. With none it always plays.
// promo=local-promo plays the location's highest-priority active local promo (js/own-templates.js), the one its config
// carries, and changes over by itself when that is another one; with none active, the location's Fallback. It never
// rotates and has no schedule here.

import { storeModel, resolvePromotion, fallbackPlay, sequence, sceneName, renderScene, renderMessage, renderNotSetUp, ScreenError, storeStateFor } from './render.js';
import { parseTestTime, parseTestDate, storeNow, storeDate, storeClock, weekdayOf, ymdOf } from './hours.js';
import { evaluateSchedules, storeInstant } from './schedule.js';
import { auditScene } from './fit-text.js';
import { ownPlay, ownImageUrl, loadOwnImages, LOCAL_PROMO_ID } from './own-templates.js';
import { parseServers, createLiveClient, createMockClient, createScreenData, screenView, CONFIG_POLL_MS, LOCAL_PROMO_POLL_MS } from './live-data.js';

const q = new URLSearchParams(location.search);
const flag = (k) => q.has(k) && !/^(0|false|no|off)$/i.test(q.get(k) || '');
const params = {
  device: (q.get('device') || '').trim(),
  promo: (q.get('promo') || '').trim(),
  orientation: /^(portrait|landscape)$/.test(q.get('orientation') || '') ? q.get('orientation') : '', // '': the screen's shape
  hold: q.has('scene') ? Math.max(0, parseInt(q.get('scene'), 10) || 0) : null,
  now: q.get('now') || '',
  date: q.get('date') || '',
  mock: flag('mockapi'),
  debug: flag('debug'),
  loop: flag('loop') || flag('capture'),
  capture: flag('capture'),
};
// An unswapped ${UniqueDeviceID} is not a device ID.
if (params.device.includes('${')) params.device = '';

// Keep the screen on the device (sw.js): it starts from the device's copy, even with no network, and downloads the
// page, scripts, fonts and icons again only after a deploy changed them. How often the player asks whether one did
// (a request for sw.js, answered 304 while nothing changed); the browser also asks on every page load.
const UPDATE_CHECK_MS = 30 * 60 * 1000;
function keepOnDevice() {
  if (!('serviceWorker' in navigator)) return;
  // Off on a local server unless sw=1 (the tests route requests a service worker would hide); nosw=1 turns it off.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (flag('nosw') || flag('capture') || (local && !flag('sw'))) return;
  // A new version takes over the page: reload once so it runs the new code. Not when the first install takes over
  // an uncontrolled page, which already runs the current code.
  let controlled = !!navigator.serviceWorker.controller, reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlled) { controlled = true; return; }
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { scope: './pharmacy-screen.html' })
    .then((reg) => setInterval(() => reg.update().catch(() => {}), UPDATE_CHECK_MS))
    .catch(() => {}); // no service worker (an old player, a blocked one): the screen still plays, only uncached
}
keepOnDevice();

const ownTemplate = (params.capture && window.pharmacyScreenTemplate) || null;

const stage = document.getElementById('stage');
const el = document.getElementById('screen');
const meta = document.querySelector('meta[name="pharmacy-screen-api"]');
let config = null, store = null, play = null, data = null, panel = null; // panel: a promise of the debug panel (debug=1)
let scene = 0, playing = params.hold === null && !params.capture, timers = [], lastStateKey = '', last = null;
let testTime = null, started = false, fontsWaited = false, shown = '';
// Playing once (no loop=1): held is set once the last scene's seconds are up; playStart (performance.now()) is when
// the current run through began, so a redrawn occasion carries on from where it was.
let held = false, playStart = 0;
let nextImages = []; // a local promo's images, loaded and waiting to be drawn (nextLocalImage)
// The orientation drawn: the URL's, else the screen's own shape.
const orientationNow = () => params.orientation || (innerWidth > innerHeight ? 'landscape' : 'portrait');
let orientation = orientationNow();

// The day templates' fonts and Christmas photo (css/occasion-fonts.css, css/occasion-media.css, most of the
// screen's bytes) are loaded only when one of them (or the Fallback) plays, once; any other promotion never asks for them.
// The deploy rewrites these paths to the fingerprinted copies (scripts/deploy.mjs buildShell), and the service worker
// keeps them on the device with the rest of the screen, so they still play offline.
const OCCASION_STYLESHEETS = ['css/occasion-fonts.css', 'css/occasion-media.css'];
let occasionCss = null, occasionCssIn = false;
function loadOccasionCss() {
  if (!occasionCss) {
    occasionCss = Promise.all(OCCASION_STYLESHEETS.map((href) => new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = link.onerror = () => resolve(); // failed: the copy still plays, in the fallback fonts
      document.head.appendChild(link);
    }))).then(() => { occasionCssIn = true; });
  }
  return occasionCss;
}

function fit() {
  const W = orientation === 'landscape' ? 1920 : 1080, H = orientation === 'landscape' ? 1080 : 1920;
  const k = Math.min(innerWidth / W, innerHeight / H);
  stage.style.width = W + 'px';
  stage.style.height = H + 'px';
  stage.style.transform = `translate(${(innerWidth - W * k) / 2}px,${(innerHeight - H * k) / 2}px) scale(${k})`;
}
/** The screen was resized or turned: with no orientation= in the URL, what is on it is redrawn for its new shape. */
let redrawNotice = null; // redraws the message on screen
addEventListener('resize', () => {
  const was = orientation;
  if (innerWidth && innerHeight) orientation = orientationNow();
  fit();
  if (orientation === was) return;
  if (shown === 'scene' && play) show(scene, false);
  else if (redrawNotice) redrawNotice();
});

const tzOf = () => (store && store.tz) || 'Australia/Melbourne';
/** The test date (date=), as {y, m, d}, or null. */
const testDate = (at = new Date()) => (params.date ? parseTestDate(params.date, storeDate(tzOf(), at).y) : null);
/**
 * The test clock, or undefined for the real one. date= sets the date and so its weekday; now= (or the debug panel's
 * test time) sets the time, and its weekday too when there is no date= (the next date with that weekday, today
 * included: hours.js storeClock). date= alone: the real time on that date.
 */
function testNow(at = new Date()) {
  const t = testTime || (params.now ? parseTestTime(params.now, storeNow(tzOf(), at).day) : null);
  const d = testDate(at);
  if (d) return { day: weekdayOf(ymdOf(d)), min: (t || storeNow(tzOf(), at)).min };
  return t || undefined;
}
const nowForStore = (at = new Date()) => testNow(at) || storeNow(tzOf(), at);
/** The store's date ({y, m, d}): which special opening hours apply. */
const todayForStore = (at = new Date()) => testDate(at) || storeDate(tzOf(), at);
/**
 * The store's time and date read from ONE instant, so at the stroke of midnight the weekday and the date always agree
 * (two reads either side of midnight would put Thursday's time on Friday's date: storeClock then jumps a week).
 */
function clockForStore() {
  const at = new Date();
  return { now: nowForStore(at), today: todayForStore(at) };
}

/** The schedule state of promotion `play` now, on the store's clock (the test clock too), or null when it has none. */
function scheduleOf(p) {
  const list = p && p.promo && p.promo.schedules;
  if (!list || !list.length || !store || params.capture) return null;
  let at = Date.now();
  if (testNow() || testDate()) {
    const c = clockForStore(), day = storeClock(c.now, c.today);
    at = storeInstant(tzOf(), day.ymd, day.min);
  }
  // PH Core is playing this campaign, so it is activated: only the schedules decide.
  return evaluateSchedules(list, store, at);
}

/** What promotion `promoId` plays now: itself, or the location's Fallback while its schedules keep it off. */
function choose(promoId) {
  const p = resolvePromotion(config, store, promoId, { today: todayForStore() });
  const s = scheduleOf(p);
  return s && s.state !== 'live' ? fallbackPlay(store, p) : p;
}

/** Its schedules start or stop the promotion: change over, from the first scene. True when it did. */
function changeOver() {
  if (!play || !store || shown !== 'scene' || !(play.promo && play.promo.schedules)) return false;
  let next;
  try { next = choose(play.promoId); } catch (e) { return false; }
  if (!!next.offSchedule === !!play.offSchedule) return false;
  play = next;
  if (playing) restart(); else show(params.hold || 0, true);
  return true;
}

function stateKey() {
  const c = clockForStore();
  const s = storeStateFor(store, c.now, c.today);
  // The date too: the opening hours template's list of special hours moves on at midnight.
  return [s.state, s.openTime, s.closeTime, s.ymd].join('|');
}

function clearTimers() { timers.forEach(clearTimeout); timers = []; }

function show(i, enter) {
  // A day template before its stylesheets are in (one the data switched to): drawn now, and again once they
  // are, so its copy is fitted in its own fonts.
  if (play.base === 'occasion' && !occasionCssIn) {
    const p = play;
    loadOccasionCss().then(() => { if (play === p) show(scene, false); });
  }
  const seq = sequence(play);
  const once = playing && !params.loop;
  // Played through: a redraw (new data, the bar's next state) stays on the last scene.
  if (once && held) i = seq.length - 1;
  scene = ((i % seq.length) + seq.length) % seq.length;
  // An occasion is one continuous animation: while playing, its beats run in CSS with no timers; played once, a redraw
  // carries on from the seconds already played (at), so the beats don't start again.
  const occ = playing && play.base === 'occasion';
  if (occ) scene = 0;
  const at = occ && once ? (performance.now() - playStart) / 1000 : 0;
  const c = clockForStore();
  last = renderScene(el, { store, play, orientation, scene, now: c.now, today: c.today, enter, loop: occ, once: occ && once, at, images: nextImages });
  nextImages = [];
  lastStateKey = stateKey();
  shown = 'scene';
  clearTimers();
  if (!playing || occ) return;
  const t = seq[scene].t * 1000;
  // Played once: after the last scene's seconds it stays, with no leaving fade and no return to the first scene.
  if (once && scene === seq.length - 1) {
    if (!held) timers.push(setTimeout(() => { held = true; }, t));
    return;
  }
  timers.push(setTimeout(() => el.classList.add('leaving'), Math.max(0, t - 250)));
  timers.push(setTimeout(() => show(scene + 1, true), t));
}

/** Play the promotion from its first scene (the page loaded or shown again, or its schedules started or stopped it). */
function restart() {
  held = false;
  playStart = performance.now();
  show(0, true);
}

/** Whether playback has played once through and is holding its last scene (an occasion: its last beat). */
function isHeld() {
  if (!play || !playing || params.loop) return false;
  if (play.base !== 'occasion') return held;
  return (performance.now() - playStart) / 1000 >= sequence(play).reduce((a, s) => a + s.t, 0);
}

function message(title, detail, opts) {
  clearTimers();
  play = null;
  shown = 'message';
  redrawNotice = () => renderMessage(el, orientation, title, detail, opts);
  redrawNotice();
}

function notSetUp(detail, logo) {
  clearTimers();
  play = null;
  shown = 'not-set-up';
  redrawNotice = () => renderNotSetUp(el, { orientation, title: 'Screen not set up', detail, device: params.device, logo });
  redrawNotice();
}

function fail(e) {
  if (e instanceof ScreenError && e.code === 'not-set-up') notSetUp(e.detail);
  else if (e instanceof ScreenError) message(e.title, e.detail);
  else message('Screen data could not load', String((e && e.message) || e));
}

// Copy is fitted to the panel by measuring it, so wait (up to 3 s) for the fonts before the first scene.
async function fontsReady() {
  if (fontsWaited) return;
  fontsWaited = true;
  const fonts = (document.fonts && document.fonts.ready) || Promise.resolve();
  let fontsIn = false;
  await Promise.race([fonts.then(() => { fontsIn = true; }), new Promise((r) => setTimeout(r, 3000))]);
  if (!fontsIn) fonts.then(() => { if (play) show(scene, false); });
}

/** Which local promo a play is ('' for anything else): another one starts from its beginning. */
const localId = (p) => (p && p.base === 'own' && p.promoId === LOCAL_PROMO_ID ? p.template.id : '');

/** A local promo about to replace what is on screen: its image first, for up to 3 s, so the screen shows no gap. The
 *  loaded elements themselves are drawn (show): a new one would have to load it again in some browsers. */
function nextLocalImage(cfg) {
  if (params.promo !== LOCAL_PROMO_ID || shown !== 'scene') return null;
  const next = ((cfg.pharmacies || [])[0] || {}).localPromo;
  const side = el.classList.contains('land') ? 'landscape' : 'portrait', url = next ? ownImageUrl(next.design, side) : '';
  if (!url || [...el.querySelectorAll('img')].some((x) => x.getAttribute('src') === url)) return null;
  const images = loadOwnImages(next.design, side);
  return Promise.race([Promise.all(images.map((x) => x.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 3000))]).then(() => images);
}

/** Render what the data says, called only when it changed. */
let applying = 0;
async function apply(s) {
  const mine = ++applying;
  const v = screenView(s);
  if (v.kind === 'invalid') return message('Invalid screen URL', 'This screen’s campaign URL has no valid device ID.');
  if (v.kind === 'not-set-up') {
    const logo = s.campaign && s.campaign.store_info ? s.campaign.store_info.logo_url : null;
    return notSetUp(v.reason === 'store' ? `Store ${v.storeCode} has no screen content yet.` : 'This device is not linked to a store in Personalisation Hub.', logo);
  }
  if (v.kind === 'offline') return message('Screen data could not load', 'No server answered. The screen will keep trying.', { badge: 'Offline · retrying' });
  if (v.kind !== 'ready') return;
  const image = nextLocalImage(s.config);
  if (image) {
    const images = await image;
    if (mine !== applying) return; // newer data came meanwhile
    nextImages = images;
  }
  const before = { config, store }, wasOff = !!(play && play.offSchedule), wasLocal = localId(play);
  let nextPlay;
  try {
    store = storeModel(s.campaign, s.config);
    config = s.config;
    nextPlay = ownTemplate ? ownPlay(ownTemplate) : choose(params.promo);
  } catch (e) { ({ config, store } = before); fail(e); return; }
  const first = !started || shown !== 'scene';
  play = nextPlay;
  if (first) {
    started = true;
    if (play.base === 'occasion') await loadOccasionCss();
    await fontsReady();
    if (!play) return; // replaced by a message while the fonts loaded
    if (params.capture) show(0, false); // drawn still, so fonts and images are in before capture() plays it
    else if (params.hold === null) restart();
    else show(params.hold, true);
  } else if ((!!play.offSchedule !== wasOff || localId(play) !== wasLocal) && playing) {
    restart(); // its schedules changed, or the store's hours they follow; or another local promo plays now
  } else {
    // New data for the same screen: redraw the current scene in place, playback carries on.
    show(scene, false);
  }
}

function debugInfo(s) {
  const f = [s.lastStore, s.lastConfig].filter(Boolean);
  const failing = f.some((x) => x.kind === 'down');
  const health = !f.length ? 'wait' : failing ? (s.campaign ? 'warn' : 'bad') : s.lastStore && s.lastStore.kind !== 'ok' ? 'bad' : 'ok';
  const latest = [s.lastStore, s.lastConfig].filter((x) => x && x.server !== null && x.server !== undefined).sort((a, b) => b.at - a.at)[0];
  const t = store || s.campaign ? nowForStore() : null;
  return {
    device: params.device,
    storeCode: s.storeCode,
    source: s.mock ? 'Mock fixtures (mockapi=1)' : s.fromCache ? 'Last good data (cached)' : 'Live',
    lastStore: s.lastStore,
    lastConfig: s.lastConfig,
    server: latest ? latest.server : null,
    health,
    storeTime: t,
    barState: store ? (({ now, today }) => storeStateFor(store, now, today))(clockForStore()).state : null,
    testTime: testNow() || null,
    schedule: play ? scheduleOf(play) : null,
    tz: tzOf(),
  };
}

// The "Open today" bar follows the store's clock (store_timezone): re-check at the turn of every minute.
function minuteTick() {
  // (A day template shows nothing that depends on the store's hours or date: no redraw, so its beats carry on.)
  // (Sales Promos has no schedule here: it plays whatever its end date, so nothing changes at midnight or noon.)
  if (changeOver()) {
    // done: it plays from its first scene
  } else if (play && store && play.base !== 'occasion' && stateKey() !== lastStateKey) {
    // A new state or a new date: the opening hours template's headlines follow the special hours listed (render.js
    // resolvePromotion), so the promotion is resolved again before it is redrawn.
    try { play = choose(play.promoId); } catch (e) { /* keep it */ }
    show(scene, false);
  }
  if (panel && data) panel.then((p) => p && p.update(debugInfo(data.state)));
  setTimeout(minuteTick, 60000 - (Date.now() % 60000) + 50);
}

function start() {
  fit();
  if (params.debug) {
    panel = createDebugPanelLazy();
  }
  if (!params.device) {
    message('Invalid screen URL', 'This screen’s campaign URL has no device ID.');
    if (panel) panel.then((p) => p && p.update(debugInfo({ mock: params.mock })));
    return;
  }
  const client = params.mock ? createMockClient() : createLiveClient({ servers: parseServers(meta && meta.content) });
  let storage = null;
  try { storage = window.localStorage; } catch (e) { storage = null; }
  data = createScreenData({
    client,
    device: params.device,
    storage,
    configPollMs: params.promo === LOCAL_PROMO_ID ? LOCAL_PROMO_POLL_MS : CONFIG_POLL_MS,
    onUpdate: (s, changed) => {
      if (changed) apply(s);
      if (panel) panel.then((p) => p && p.update(debugInfo(s)));
    },
  });
  data.start();
  // A player that hid the page between playlist slots, or lost its network, catches up at once instead of waiting
  // for the next poll.
  const catchUp = () => { if (document.visibilityState !== 'hidden') data.refresh(); };
  // Shown again (the player's next turn for this campaign): play from the first scene again, unless loop=1.
  const replay = () => { if (document.visibilityState !== 'hidden' && play && playing && shown === 'scene' && !params.loop) restart(); };
  if (params.capture) return; // one read of the data; nothing may redraw the screen while frames are captured
  document.addEventListener('visibilitychange', () => { replay(); catchUp(); });
  window.addEventListener('online', catchUp);
  window.addEventListener('pageshow', (e) => { if (e.persisted) { replay(); catchUp(); } });
  // Ask the browser not to evict the screen's copy (the shell, images and last good data) under storage pressure.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
  if (!params.capture) setTimeout(minuteTick, 60000 - (Date.now() % 60000) + 50);
}

// The debug panel is loaded only with debug=1, so the PH player never fetches it.
function createDebugPanelLazy() {
  return import('./debug-panel.js').then(({ createDebugPanel }) => createDebugPanel(document, {
    onTestTime(t) {
      testTime = t;
      if (!changeOver() && play && play.base !== 'occasion') show(scene, false);
      if (data) panel.then((p) => p && p.update(debugInfo(data.state)));
    },
  })).catch(() => null);
}

// Hook for the overflow audit, the screen tests and the admin editor's tests.
window.pharmacyScreen = {
  // A scene drawn (not only chosen: the first one waits for the fonts, and a day template for its stylesheets), or a message.
  get ready() { return (!!play && shown === 'scene') || !!el.querySelector('.s-msg,.s-setup-body'); },
  get info() { return play ? { store: store.code, promo: play.promoId, base: play.base, occasion: play.occasion || null, orientation, scene, scenes: sequence(play).map((s, i) => sceneName(play, i)), fit: last && last.fit, state: last && last.state.state, playback: params.loop ? 'loop' : 'once', held: isHeld(), schedule: (scheduleOf(play) || { state: null }).state } : null; },
  get data() { return data ? JSON.parse(JSON.stringify({ storeCode: data.state.storeCode, deviceStatus: data.state.deviceStatus, configStatus: data.state.configStatus, fromCache: data.state.fromCache, lastStore: data.state.lastStore, lastConfig: data.state.lastConfig, view: screenView(data.state).kind })) : null; },
  /** promo=local-promo: the id of the local promo on screen; null for the Fallback and any other promotion. */
  get localPromo() { return localId(play) || null; },
  promotions: () => (config ? config.promotions.map((p) => p.promoId || p.token || p.id) : []),
  /** Stop playback and show one promotion's scene, exactly as it renders after its entrance (an occasion: beat i,
   *  held still). promoId null: the store's Fallback, which no promo ID plays. */
  show(promoId, i) {
    playing = false;
    clearTimers();
    play = promoId === null ? fallbackPlay(store, { promo: null, promoId: '' }) : resolvePromotion(config, store, promoId, { today: todayForStore() });
    show(i, false);
    return this.info;
  },
  /** Resolves once what is on screen is final (an occasion: its stylesheets and fonts are in and its copy refitted). */
  settled() { return Promise.resolve(occasionCss).then(() => (last && last.ready) || null).then(() => true); },
  audit() { return last ? auditScene(el, last.G) : ['nothing rendered']; },
  /** capture=1 only: stop reading data and play one loop from the first scene (as loop=1). Returns the loop's
   *  seconds, or null when there is nothing to play (a message is on screen). */
  capture() {
    if (!params.capture || !play || shown !== 'scene') return null;
    if (data) data.stop();
    playing = true;
    restart();
    return Math.round(sequence(play).reduce((a, s) => a + s.t, 0) * 1000) / 1000;
  },
};

start();
