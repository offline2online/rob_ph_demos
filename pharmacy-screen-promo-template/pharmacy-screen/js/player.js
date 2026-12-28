// The player page: reads the campaign URL, gets the store's data and config live, and plays the promotion.
//
//   pharmacy-screen.html?device=${UniqueDeviceID}&promo=<promo id>&orientation=<portrait|landscape>
//
// Store data comes from the back-end proxy (GET /api/device/{device}/campaign_data, ph-proxy/), config from
// the public config read (GET /api/screens/{store_code}, config-api/), both through js/live-data.js: polled
// every 20 s / 15 s, last good server first, re-rendered only on change, last good result kept in
// localStorage. The servers are the page's <meta name="pharmacy-screen-api"> (empty: this page's origin).
//
// Playback: the promotion plays once through and then stays on its last scene (an occasion: its last beat), fully
// drawn, until the PH player loads the next campaign of its rotation. It plays from the start again when the page is
// loaded again, when it becomes visible again after being hidden (visibilitychange, pageshow), and when a season
// changes at midnight. The held scene still follows the store's clock and new data, redrawn in place.
//   loop=1             loop forever instead (the behaviour before), for a screen that shows this one campaign only
//   capture=1          the MP4 export's frame capture (config-api/src/video/): draws the first scene and waits, with no
//                      service worker, no polling after the first data and no clock ticks, until the renderer calls
//                      window.pharmacyScreen.capture(), which plays one loop (as loop=1) from the first scene under
//                      the renderer's stepped clock. A location's own template is a draft no public address serves:
//                      the renderer hands it to the page it opens (window.pharmacyScreenTemplate, read only here)
//
// Testing parameters (not used by the PH player):
//   mockapi=1          use the seed fixtures (fixtures/campaign-data.json, fixtures/config.json) instead of the API
//   debug=1            show the debug panel: device, store code, last fetch, server used, test time override
//   scene=<n>          hold on scene n (0-based) instead of playing the promotion (an occasion: beat n, held still)
//   now=<day>-<HH:MM>  pretend the store's local time is this, e.g. now=fri-18:45 (the "Open today" bar)
//   occasion=<id>      a Seasonal promotion plays this season (christmas, fallback, …) whatever the date: the season the
//                      editor's preview shows, for Download MP4
//   date=<YYYY-MM-DD>  pretend the store's date is this, e.g. date=2026-12-20 (which season the Seasonal promotion
//                      plays, and which special opening hours apply; MM-DD for this year). With now= too, the time
//                      comes from now= and the weekday from the date.
//
// Scheduling: Personalisation Hub's campaign schedules decide when Morning, Afternoon, Sales Promos and Closed play.
// Only the Seasonal promotion carries a schedule here (each season's dates). promo=sale always plays the Sales Promos
// template: its end date is wording only ("Finishes Wednesday 2nd December"), never when it plays.
// promo=own is one standing campaign for the templates a location makes and launches itself (js/own-rotation.js): each
// play shows the next one that is launched for this orientation and in its schedule, once through, then holds it. With
// none, the location's Fallback. A play counts once the page is visible: one loaded hidden, ahead of its slot, shows the
// template it chose when it appears. With loop=1 every 10 seconds is a play.
// Any other promotion can have schedules of the location's own (docs/SCHEDULE-CONTRACT.md): they restrict it, so outside
// them this page plays the location's Fallback instead, and changes over on the minute. With none it always plays.

import { storeModel, resolvePromotion, fallbackPlay, sequence, sceneName, renderScene, renderMessage, renderNotSetUp, ScreenError, OCCASION_IDS, storeStateFor } from './render.js';
import { parseTestTime, parseTestDate, storeNow, storeDate, storeClock, weekdayOf, ymdOf } from './hours.js';
import { evaluateSchedules, storeInstant } from './schedule.js';
import { auditScene } from './fit-text.js';
import { ownPlay } from './own-templates.js';
import { OWN_PROMO, ownFor, ownLive, nextOwn, playedNow, ownTurns, ownImage } from './own-rotation.js';
import { parseServers, createLiveClient, createMockClient, createScreenData, screenView } from './live-data.js';

const q = new URLSearchParams(location.search);
const flag = (k) => q.has(k) && !/^(0|false|no|off)$/i.test(q.get(k) || '');
const params = {
  device: (q.get('device') || '').trim(),
  promo: (q.get('promo') || '').trim(),
  orientation: q.get('orientation') === 'landscape' ? 'landscape' : 'portrait',
  hold: q.has('scene') ? Math.max(0, parseInt(q.get('scene'), 10) || 0) : null,
  now: q.get('now') || '',
  date: q.get('date') || '',
  occasion: (q.get('occasion') || '').trim(),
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

// promo=own: the template whose turn it is ({id, shown, over}: shown on a visible page; over: that play has ended).
const ownMode = params.promo === OWN_PROMO;
let turn = null, turns = null;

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

// The Seasonal templates' fonts and Christmas photo (css/occasion-fonts.css, css/occasion-media.css, most of the
// screen's bytes) are loaded only when a Seasonal promotion plays, once; any other promotion never asks for them.
// The deploy rewrites these paths to the fingerprinted copies (scripts/deploy.mjs buildShell), and the service worker
// keeps them on the device with the rest of the screen, so a Seasonal promotion still plays offline.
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
  const W = params.orientation === 'landscape' ? 1920 : 1080, H = params.orientation === 'landscape' ? 1080 : 1920;
  const k = Math.min(innerWidth / W, innerHeight / H);
  stage.style.width = W + 'px';
  stage.style.height = H + 'px';
  stage.style.transform = `translate(${(innerWidth - W * k) / 2}px,${(innerHeight - H * k) / 2}px) scale(${k})`;
}
addEventListener('resize', fit);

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
/** The store's date ({y, m, d}): which season the Seasonal promotion plays, and the special opening hours that apply. */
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
  // PH Core is playing this campaign, so it is activated: only the schedules decide.
  return evaluateSchedules(list, store, scheduleInstant());
}
/** Now, or the instant the test clock stands for. */
function scheduleInstant() {
  if (!testNow() && !testDate()) return Date.now();
  const c = clockForStore(), day = storeClock(c.now, c.today);
  return storeInstant(tzOf(), day.ymd, day.min);
}

/** promo=own: the template whose turn it is while it can still play, else the next one, else the Fallback. */
function chooseOwn() {
  const live = ownLive(config.own, params.orientation, store, scheduleInstant());
  let t = turn && !turn.over ? live.find((x) => x.id === turn.id) : null;
  if (!t) {
    if (!turns) turns = ownTurns(deviceStorage(), params.device, params.orientation);
    t = nextOwn(live, turns.list);
    turn = t ? { id: t.id, shown: false, over: false } : null;
  }
  if (!t) return fallbackPlay(store, { promo: null, promoId: OWN_PROMO });
  return { ...ownPlay(t), promoId: OWN_PROMO, promo: t.schedules && t.schedules.length ? { schedules: t.schedules } : null };
}
/** The turn is taken once the template plays where a person can see it. */
function countTurn() {
  if (!turn || turn.shown || !playing || !play || play.base !== 'own' || document.visibilityState === 'hidden') return;
  turn.shown = true;
  turns.save(playedNow(turns.list, turn.id, config.own));
}
/** That play is over (the page was hidden, or loop=1 came round): the next one is another template's. */
const endTurn = () => { if (turn && turn.shown) turn.over = true; };
const playKey = (p) => (p && p.base === 'own' ? `own:${p.template.id}` : 'fallback');

/** Keep the images of every template launched for this orientation on the device (sw.js), so one that has not played yet
 *  still plays with no network. */
const kept = new Map();
function keepOwnImages() {
  if (!ownMode || params.capture) return;
  for (const t of ownFor(config.own, params.orientation)) {
    const url = ownImage(t, params.orientation);
    if (!/^https?:|^\//.test(url) || kept.has(url)) continue;
    const im = new Image();
    kept.set(url, im);
    im.onerror = () => kept.delete(url); // tried again with the next change or play
    im.src = url;
  }
}

/** What promotion `promoId` plays now: itself, or the location's Fallback while its schedules keep it off. */
function choose(promoId, opts = {}) {
  if (ownMode) return chooseOwn();
  const p = resolvePromotion(config, store, promoId, { today: todayForStore(), ...opts });
  const s = scheduleOf(p);
  return s && s.state !== 'live' ? fallbackPlay(store, p) : p;
}

/** Its schedules start or stop the promotion: change over, from the first scene. True when it did. */
function changeOver() {
  if (!play || !store || shown !== 'scene' || !(ownMode || (play.promo && play.promo.schedules))) return false;
  let next;
  try { next = choose(play.promoId); } catch (e) { return false; }
  if (ownMode ? playKey(next) === playKey(play) : !!next.offSchedule === !!play.offSchedule) return false;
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
  // A Seasonal promotion before its stylesheets are in (one the data switched to): drawn now, and again once they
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
  last = renderScene(el, { store, play, orientation: params.orientation, scene, now: c.now, today: c.today, enter, loop: occ, once: occ && once, at });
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
  timers.push(setTimeout(() => {
    if (!ownMode || !params.loop) { show(scene + 1, true); return; }
    endTurn();
    play = choose(OWN_PROMO);
    restart();
  }, t));
}

/** Play the promotion from its first scene (the page loaded, shown again, or a new season). */
function restart() {
  held = false;
  playStart = performance.now();
  show(0, true);
  countTurn();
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
  renderMessage(el, params.orientation, title, detail, opts);
}

function notSetUp(detail, logo) {
  clearTimers();
  play = null;
  shown = 'not-set-up';
  renderNotSetUp(el, { orientation: params.orientation, title: 'Screen not set up', detail, device: params.device, logo });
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

/** Render what the data says, called only when it changed. */
async function apply(s) {
  const v = screenView(s);
  if (v.kind === 'invalid') return message('Invalid screen URL', 'This screen’s campaign URL has no valid device ID.');
  if (v.kind === 'not-set-up') {
    const logo = s.campaign && s.campaign.store_info ? s.campaign.store_info.logo_url : null;
    return notSetUp(v.reason === 'store' ? `Store ${v.storeCode} has no screen content yet.` : 'This device is not linked to a store in Personalisation Hub.', logo);
  }
  if (v.kind === 'offline') return message('Screen data could not load', 'No server answered. The screen will keep trying.', { badge: 'Offline · retrying' });
  if (v.kind !== 'ready') return;
  const before = { config, store }, wasOff = !!(play && play.offSchedule), was = playKey(play);
  let nextPlay;
  try {
    store = storeModel(s.campaign, s.config);
    config = s.config;
    const promoId = params.promo || ((s.config.promotions || [])[0] || {}).promoId || ((s.config.promotions || [])[0] || {}).id;
    nextPlay = ownTemplate ? ownPlay(ownTemplate) : choose(promoId, params.occasion ? { occasion: params.occasion } : {});
  } catch (e) { ({ config, store } = before); fail(e); return; }
  const first = !started || shown !== 'scene';
  play = nextPlay;
  keepOwnImages();
  if (first) {
    started = true;
    if (play.base === 'occasion') await loadOccasionCss();
    await fontsReady();
    if (!play) return; // replaced by a message while the fonts loaded
    if (params.capture) show(0, false); // drawn still, so fonts and images are in before capture() plays it
    else if (params.hold === null) restart();
    else show(params.hold, true);
  } else if ((!!play.offSchedule !== wasOff || (ownMode && playKey(play) !== was)) && playing) {
    restart(); // its schedules changed, or the store's hours they follow; or another of the location's own templates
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
  // (A season shows nothing that depends on the store's hours: no redraw, so its beats carry on, until its dates
  // end or another season's begin: then the season for the new date plays from its first beat, with nobody needing
  // to change anything.)
  // (Sales Promos has no schedule here: it plays whatever its end date, so nothing changes at midnight or noon.)
  if (changeOver()) {
    // done: it plays from its first scene
  } else if (play && store && play.base === 'occasion' && playing && !params.occasion) {
    let next = null;
    try { next = choose(play.promoId); } catch (e) { next = null; }
    if (next && next.occasion !== play.occasion) { play = next; restart(); }
  } else if (play && store && play.base !== 'occasion' && stateKey() !== lastStateKey) {
    // A new state or a new date: the opening hours template's headlines follow the special hours listed (render.js
    // resolvePromotion), so the promotion is resolved again before it is redrawn.
    try { play = choose(play.promoId); } catch (e) { /* keep it */ }
    show(scene, false);
  }
  if (panel && data) panel.then((p) => p && p.update(debugInfo(data.state)));
  setTimeout(minuteTick, 60000 - (Date.now() % 60000) + 50);
}

function deviceStorage() {
  try { return window.localStorage; } catch (e) { return null; }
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
  data = createScreenData({
    client,
    device: params.device,
    storage: deviceStorage(),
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
  // promo=own: the next template, once for each time the page was hidden.
  let leaving = false; // the page is being left: a visibilitychange on the way out is never a play
  const replay = () => {
    if (leaving) return;
    if (document.visibilityState === 'hidden') { endTurn(); return; }
    if (!play || !playing || shown !== 'scene') return;
    if (params.loop) { countTurn(); return; }
    if (ownMode) play = choose(OWN_PROMO);
    restart();
  };
  if (params.capture) return; // one read of the data; nothing may redraw the screen while frames are captured
  document.addEventListener('visibilitychange', () => { replay(); catchUp(); });
  window.addEventListener('online', catchUp);
  window.addEventListener('pagehide', () => { leaving = true; endTurn(); });
  window.addEventListener('pageshow', (e) => { leaving = false; if (e.persisted) { replay(); catchUp(); } });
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
  // A scene drawn (not only chosen: the first one waits for the fonts, and a Seasonal one for its stylesheets), or a message.
  get ready() { return (!!play && shown === 'scene') || !!el.querySelector('.s-msg,.s-setup-body'); },
  get info() { return play ? { store: store.code, promo: play.promoId, base: play.base, occasion: play.occasion || null, auto: !!play.auto, ...(play.base === 'own' ? { template: play.template.id } : {}), scene, scenes: sequence(play).map((s, i) => sceneName(play, i)), fit: last && last.fit, state: last && last.state.state, playback: params.loop ? 'loop' : 'once', held: isHeld(), schedule: (scheduleOf(play) || { state: null }).state } : null; },
  get data() { return data ? JSON.parse(JSON.stringify({ storeCode: data.state.storeCode, deviceStatus: data.state.deviceStatus, configStatus: data.state.configStatus, fromCache: data.state.fromCache, lastStore: data.state.lastStore, lastConfig: data.state.lastConfig, view: screenView(data.state).kind })) : null; },
  promotions: () => (config ? config.promotions.map((p) => p.promoId || p.token || p.id) : []),
  occasions: () => OCCASION_IDS.slice(),
  /** Stop playback and show one promotion's scene, exactly as it renders after its entrance (an occasion: beat i,
   *  held still). `occasion`: play that occasion on an occasion promotion (the copy-fit audit checks every one);
   *  without it, what the screen plays on the store's date (an activation, the season by date, else the Fallback). */
  show(promoId, i, occasion) {
    playing = false;
    clearTimers();
    play = resolvePromotion(config, store, promoId, { occasion, today: todayForStore() });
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
