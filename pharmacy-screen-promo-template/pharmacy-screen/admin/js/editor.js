// The Pharmacy Screen admin editor: the concept prototype's editor (v41), saving to the config API instead of
// browser storage. Every change is written to the server as you edit (debounced), so another admin sees it
// after a reload; the server checks the admin role and writes an audit entry for every save.
//
// Live preview: the screen's own render engine (../../js/render.js), fed the same config the screen gets.

import CONFIG from '../config.js';
import { signIn, showBlocked, hideGate } from './auth.js';
import { createClient } from './api.js';
import { createSaveQueue } from './save-queue.js';
import { createLibrary } from './library.js';
import { rt, pt, bindRichText, bindPlainText, tokenWording } from './rich-text.js';
import { openPicker, closePicker } from './icon-picker.js';
import * as M from './model.js';
import { storeModel, resolvePromotion, sequence, sceneName, renderScene, renderMessage, saleCopy, saleFooter, saleFinishes, saleDateText, saleValue, cleanYmd, SALE_MAX_BRANDS, SALE_MAX_BRAND_LENGTH, DEFAULT_HTML, footerConfig, boost, tileTop, occasionOf, occasionFieldName, beatSeconds } from '../../js/render.js';
import { esc, TEMPLATE_TOKENS } from '../../js/tokens.js';
import { geom } from '../../js/fit-text.js';
import { nowInStateOn, storeDate } from '../../js/hours.js';
import { createOwnTemplates } from './own-templates.js';
import { createStorePage } from './store-page.js';

const $ = (id) => document.getElementById(id);
const pref = {
  get(k) { try { return localStorage.getItem('ps-admin-' + k); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem('ps-admin-' + k); else localStorage.setItem('ps-admin-' + k, v); } catch {} },
};

let api = null, session = null;
const S = {
  pharmacies: [], // list rows (no content)
  promotions: [],
  templates: [],
  services: [],
  types: [], // the business types (config-api/src/business-types.js): {id, name, label, noun}
  cur: null, // the selected pharmacy, full record with content; id null while it is a new, unsaved pharmacy;
             // {isMaster: true, …} while the master template is selected (its content is each promotion's master)
  masterSrc: null, // the pharmacy record a promotion without a master starts from, in the master template view
  note: null, // {promotionId, sec}: the section just set to be managed separately, to say so on it
  dpTab: null, // selected promotion's record id
  phApi: null,
  txApi: null, // the Transaction API settings while sales still wait for it (no token: only whether one is saved and its last 4)
  sample: null, // seed fixtures for Reset, if this deployment serves them
  lock: null, // pharmacy view: the store code an admin/?store=<code> link locks the editor to (null: the admin view)
};
let orient = pref.get('orient') === 'landscape' ? 'landscape' : 'portrait';

// ───────────────────────── saving ─────────────────────────
// The write queue lives in save-queue.js; this file only says what each save does.

const Save = createSaveQueue((state) => {
  const el = $('saveState');
  el.hidden = state.hidden;
  el.classList.toggle('err', !!state.error);
  if (state.error) {
    el.innerHTML = `<span class="ms" style="font-size:16px">error</span>${esc(state.error)} <button type="button" class="text" id="saveReload">Reload</button>`;
    $('saveReload').onclick = () => location.reload();
  } else el.innerHTML = state.busy ? '<span class="ms" style="font-size:16px">sync</span>Saving…' : '<span class="ms" style="font-size:16px">cloud_done</span>All changes saved';
});

addEventListener('beforeunload', (e) => { if (Save.pending()) { e.preventDefault(); e.returnValue = ''; } });

// ───────────────────────── model helpers ─────────────────────────

const promo = (id = S.dpTab) => S.promotions.find((p) => p.id === id) || S.promotions[0];
const baseOf = (id = S.dpTab) => (promo(id) ? M.baseOfTemplate(S.templates, promo(id).templateId) : 'scenes');
const isHours = (id = S.dpTab) => baseOf(id) === 'hours';
const isOcc = (id = S.dpTab) => baseOf(id) === 'occasion';
const isSale = (id = S.dpTab) => baseOf(id) === 'sale';
/** The day template promotion `id` plays ('christmas', …), or ''. */
const occId = (id = S.dpTab) => (promo(id) ? M.occasionOfTemplate(promo(id).templateId) : '');
const tmpl = (id) => M.findTemplate(S.templates, id);
const curT = () => tmpl(promo().templateId);
/** Templates are shared by every pharmacy: read-only for built-ins, and for everything in the pharmacy view. */
const tplRO = (T) => !!(T && T.builtIn) || !!S.lock;

// The location's business type: `kind()` its {name, label, noun}; `say()` wording written for a pharmacy, in its words;
// masterOf() the master template it inherits (in the master template view, the one being edited).
const kind = () => M.typeOf(S.types, S.cur);
const say = (text, opts) => M.inType(text, kind(), opts);
const masterOf = (p) => M.masterFor(p, S.cur);
tokenWording.of = (text) => say(text, { label: true });

/** This pharmacy's content for a promotion, with the fields its current template needs. In the master template
 *  view, the promotion's master (or, until one is saved, the starting pharmacy's content). For a pharmacy, the
 *  sections it inherits are kept equal to the master, so the editor and preview show what its screens play. */
function content(id = S.dpTab) {
  const p = promo(id);
  const all = S.cur.content || (S.cur.content = {});
  if (S.cur.isMaster && !all[p.id]) all[p.id] = masterOf(p) || M.clone((S.masterSrc && S.masterSrc.content && S.masterSrc.content[p.id]) || M.newContentFor({ promoId: p.promoId, templateId: p.templateId }, baseOf(id)));
  const b = baseOf(id), c = all[p.id];
  const fits = b === 'sale' ? c && c.sale && Array.isArray(c.sale.brands) && c.sale.brands.length > 0 && !!cleanYmd(c.sale.endDate)
    : b === 'occasion' ? c && Array.isArray(c.beats) && c.beats.length === occasionOf(occId(id)).beats.length
    : b === 'hours' ? c && Array.isArray(c.headlines) && c.headlines.length >= 3 : c && Array.isArray(c.slots) && c.close && typeof c.greeting === 'string';
  if (!fits) all[p.id] = c ? M.ensureContent(c, b, occId(id)) : M.newContentFor(p, b, S.cur);
  const master = masterOf(p);
  if (!S.cur.isMaster && master) {
    // In place, so the editor's bindings keep pointing at this object.
    const det = M.detachedOf(S.cur, p.id), key = `${p.version}|${det.join(',')}`, syn = S.cur._syn || (S.cur._syn = {});
    if (syn[p.id] !== key) { syn[p.id] = key; Object.assign(all[p.id], M.ensureContent(M.syncInherited(all[p.id], master, det), b, occId(id))); }
  }
  return all[p.id];
}

const previewCode = () => S.cur.storeCode || 'NEW';

/** The location on screen as the render engine reads it: {cfg, store}. */
function previewStore() {
  // The master template previews its ${Suburb} / ${StoreName} / ${Phone} tokens as written (M.previewPharmacy).
  const ph = { ...M.previewPharmacy(S.cur), storeCode: previewCode(), businessLabel: kind().label };
  const cfg = M.renderConfig({ pharmacies: [ph], promotions: S.promotions, templates: S.templates });
  // A pharmacy with a Screen device ID previews its store's own data, read live from Personalisation Hub (liveFor),
  // through the screen's own store mapping (storeModel); otherwise, and for the master template, sample data.
  const live = liveFor(S.cur);
  return { cfg, store: storeModel(M.campaignForPreview(live ? live.data : null, previewCode(), ph.name), cfg) };
}
function previewModel() {
  if (!ownOpen()) content();
  const { cfg, store } = previewStore();
  // The location's own template being filled in, as it is in the form; else the selected promotion.
  const play = ownOpen() ? own.play() : resolvePromotion(cfg, store, promo().promoId);
  return { cfg, store, play };
}

// ───────────────────────── preview ─────────────────────────

let ver = 0, scene = 0, elapsed = 0, playing = true, last = performance.now(), lastKey = '', model = null;
const seq = () => (model ? sequence(model.play) : [{ k: 0, t: 3 }]);

// "Open today bar in the preview": which message the preview's bar shows. null follows the store's clock (what the
// screen does); otherwise the preview is drawn at a store time in that state, today where today allows, on the real
// dates so a special day (Christmas Day closed) is never previewed as open (hours.js nowInStateOn). Editor only.
const BAR_STATES = [
  { k: null, label: "Store's time" },
  { k: 'open', label: 'While open', box: 'ftOpen' },
  { k: 'closing', label: 'Last 30 minutes', box: 'ftClosing' },
  { k: 'before', label: 'Before opening', box: 'ftBefore' },
  { k: 'closed', label: 'After closing', box: 'ftClosed' },
];
let barState = null, barFor = '';
function previewClock(store) {
  if (!barState || !store) return {};
  const at = nowInStateOn(store.sessions, store.special, barState, storeDate(store.tz));
  if (!at) return {};
  const [y, m, d] = at.ymd.split('-').map(Number);
  return { now: { day: at.day, min: at.min }, today: { y, m, d } };
}
function markBar() {
  BAR_STATES.forEach((x) => { const b = x.box && $(x.box); if (b) b.closest('.rtf').classList.toggle('focus', x.k === barState); });
  document.querySelectorAll('#barTabs button').forEach((b) => b.setAttribute('aria-selected', String((b.dataset.st || null) === barState)));
}
function setBarState(k) {
  if (k === barState) return;
  barState = k; lastKey = ''; renderScreen(true); markBar();
}

function fit() {
  const st = $('stage'), w = st.clientWidth;
  $('screen').style.transform = `scale(${w / (orient === 'landscape' ? 1920 : 1080)})`;
}
new ResizeObserver(fit).observe($('stage'));

function renderScreen(force) {
  if (!S.cur || (!S.promotions.length && !ownOpen())) return;
  // An occasion plays as one CSS loop: while playing it is drawn once (and again only when its copy, orientation or
  // promotion changes, restarting the loop and the timeline with it); paused, the selected beat is held still.
  const occLoop = !ownOpen() && isOcc() && playing;
  const minute = occLoop ? 0 : Math.floor(Date.now() / 60000);
  const tab = ownOpen() ? 'own' : S.dpTab;
  const key = [S.cur.id, tab, occLoop ? 'loop' : scene, ver, orient, minute, barState].join('|');
  if (key === lastKey && !force) return;
  if (occLoop) { scene = 0; elapsed = 0; }
  const sceneChanged = !lastKey.startsWith([S.cur.id, tab, scene].join('|') + '|');
  lastKey = key;
  renderPill();
  const el = $('screen');
  try {
    model = previewModel();
    if (scene >= sequence(model.play).length) scene = 0;
    const pc = previewClock(model.store);
    renderScene(el, { store: model.store, play: model.play, orientation: orient, scene, now: pc.now, today: pc.today, enter: sceneChanged, loop: occLoop });
  } catch (e) {
    model = null;
    renderMessage(el, orient, 'Preview unavailable', (e && (e.detail || e.message)) || String(e));
  }
  fit();
  renderSceneBtns();
  if (sceneChanged) markEditor(false);
}

/** The pill under the preview: "Live opening hours" when the preview has this pharmacy's store data from
 *  Personalisation Hub, else "Sample opening hours"; its tooltip says where the data came from, or how to get it. */
let pillKey = '';
function renderPill() {
  const d = M.previewDataLabel({ live: liveFor(S.cur), master: !!(S.cur && S.cur.isMaster), hasDevice: !!(S.cur && S.cur.device) });
  if (say(d.tip) === pillKey) return;
  pillKey = say(d.tip);
  $('pvData').textContent = d.label;
  $('pvData').classList.toggle('live', d.live);
  $('pvTip').textContent = say(d.tip);
}

function sceneLabel(i) { return model ? sceneName(model.play, i) : ''; }
function renderSceneBtns() {
  $('tl').innerHTML = seq().map((x, i) => `<button role="tab" aria-current="${i === scene}" data-i="${i}" style="--w:${x.t}" title="${esc(sceneLabel(i))} · ${x.t}s"><span class="bar"><i></i></span><span class="lb"><b>${i + 1}</b>${esc(sceneLabel(i))}</span></button>`).join('');
}
const secs = (t) => (Math.round(t * 10) / 10).toFixed(1) + 's';
function setPlaying(v) { playing = v; $('playIc').textContent = v ? 'pause' : 'play_arrow'; $('playTx').textContent = v ? 'Pause' : 'Play'; }

// The opening hours template leaves its unedited "Public Holidays" headline out while special hours are listed
// (render.js resolvePromotion, droppedHeadline): headline field h is then scene h, or h - 1 after the left-out one.
const droppedHl = () => (model && model.play && model.play.droppedHeadline >= 0 ? model.play.droppedHeadline : -1);
const sceneOfHeadline = (h) => { const x = droppedHl(); return x < 0 || h < x ? h : h === x ? -1 : h - 1; };
const headlineOfScene = (i) => { const x = droppedHl(); return x < 0 || i < x ? i : i + 1; };
function editorTarget(i) {
  if (ownOpen()) return null;
  if (isOcc()) return document.querySelector(`#occList .slot[data-o="${i}"]`);
  if (isSale()) return document.querySelector(`#dpBody .slot[data-sc="${i}"]`);
  if (isHours()) return document.querySelector(`#hlSec .slot[data-h="${headlineOfScene(i)}"]`);
  const s = seq()[i];
  if (!s) return null;
  if (s.k === 'intro') return $('dg') && $('dg').closest('.slot');
  if (s.k === 'close') return $('cdur') && $('cdur').closest('.slot');
  return document.querySelector(`#slotList .slot[data-i="${s.k}"]`);
}
function markEditor() {
  document.querySelectorAll('.focus').forEach((x) => x.classList.remove('focus'));
  const el = editorTarget(scene);
  if (el) el.classList.add('focus');
  markBar();
  return el;
}
function goScene(i, scroll) {
  scene = i; elapsed = 0; setPlaying(false); lastKey = ''; renderScreen(true);
  const el = markEditor();
  if (!el || !scroll) return;
  if ($('contentView').hidden) $('setBtn').click();
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
}
$('tl').onclick = (e) => { const b = e.target.closest('button'); if (b) goScene(+b.dataset.i, true); };
$('playBtn').onclick = () => setPlaying(!playing);
/** Play the preview from the start, entrances and text effects included. */
function replay() { scene = 0; elapsed = 0; lastKey = ''; setPlaying(true); }
$('rpBtn').onclick = replay;
$('stage').onclick = () => goScene(scene, true);
$('dpBody').addEventListener('focusin', (e) => {
  if (e.target.closest('.icp-pop')) return;
  // Into an Open today bar message: the preview shows that message. Anywhere else in the promotion except the bar
  // and its tabs: back to the store's clock.
  const box = BAR_STATES.find((x) => x.box && e.target.closest('#' + x.box));
  if (box) setBarState(box.k);
  else if (!e.target.closest('#footSlot, .bartabs, .inh[data-sec="footer"]')) setBarState(null);
  let i = -1;
  const sl = e.target.closest('.slot');
  if (isOcc()) { if (sl && sl.dataset.o !== undefined) i = +sl.dataset.o; }
  else if (isSale()) { if (sl && sl.dataset.sc !== undefined) i = +sl.dataset.sc; }
  else if (isHours()) { if (sl && sl.dataset.h !== undefined) i = sceneOfHeadline(+sl.dataset.h); }
  else if (sl) { if (sl.dataset.i !== undefined) i = +sl.dataset.i + 1; else if (sl.querySelector('#dg')) i = 0; else if (sl.querySelector('#cdur')) i = content().slots.length + 1; }
  if (i < 0) return;
  if (i !== scene || playing) goScene(i, false);
});

function loop(now) {
  const dt = (now - last) / 1000; last = now;
  if ($('app').hidden) { requestAnimationFrame(loop); return; }
  const s = seq();
  if (playing && s.length) { elapsed += dt; if (elapsed >= s[scene].t) { elapsed = 0; scene = (scene + 1) % s.length; if (ownOpen()) lastKey = ''; } } // its one scene plays again, effects too
  $('screen').classList.toggle('leaving', playing && s.length > 0 && elapsed > ((s[scene] && s[scene].t) || 2) - 0.25);
  renderScreen();
  const tot = s.reduce((a, b) => a + b.t, 0), pos = s.slice(0, scene).reduce((a, b) => a + b.t, 0) + Math.min(elapsed, (s[scene] && s[scene].t) || 0);
  $('tl').querySelectorAll('.bar i').forEach((f, i) => { f.style.width = (i < scene ? 100 : i > scene ? 0 : Math.min(1, elapsed / ((s[scene] && s[scene].t) || 1)) * 100) + '%'; });
  $('tlTime').innerHTML = `<b>${secs(pos)}</b> / ${secs(tot)} · ${s.length} scene${s.length === 1 ? '' : 's'}`;
  renderPlayback(tot);
  renderDl();
  requestAnimationFrame(loop);
}

function setOrient(o) {
  orient = o; pref.set('orient', o);
  document.querySelectorAll('#orTabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.or === o));
  document.querySelector('.wrap').classList.toggle('isLand', o === 'landscape');
  renderUrl(); lastKey = '';
  // A promotion-scenes promotion's copy fields edit the wording of the orientation shown (landscape: in-store).
  if (S.cur && S.promotions.length && !isHours() && !isOcc() && !isSale()) keepPlace('#dpBody', renderDp);
  requestAnimationFrame(() => { fit(); lastKey = ''; });
}
$('orTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) setOrient(b.dataset.or); };

// ───────────────────────── pharmacy content edits ─────────────────────────

/** Run a write of pharmacy `ph`'s promotions `ids`; while it has failed, they are on `ph.unsaved` (changeType asks). */
async function tracked(ph, ids, run) {
  const list = ph.unsaved || (ph.unsaved = new Set());
  try { await run(); ids.forEach((id) => list.delete(id)); } catch (e) { ids.forEach((id) => list.add(id)); throw e; }
}

/** Save one promotion's content for pharmacy `ph` (a new pharmacy's content goes with its create). */
function saveContent(ph, promotionId) {
  if (!ph.id) return;
  const id = ph.id;
  Save.later(`content:${id}:${promotionId}`, `ph:${id}`, () => tracked(ph, [promotionId], async () => {
    const res = await api.setContent(id, promotionId, ph.content[promotionId], ph.version);
    ph.version = res.version;
    if (S.cur === ph) syncListRow();
  }));
}

/** Save the master template of promotion `p` (the content the master view edits). */
function saveMaster(p) {
  const type = M.typeIdOf(S.cur), own = type === M.PHARMACY;
  if (own) p.master = S.cur.content[p.id]; else p.typeMasters = { ...p.typeMasters, [type]: S.cur.content[p.id] };
  const start = $('msStart'); if (start) start.remove();
  Save.later(`master:${type}:${p.id}`, `promo:${p.id}`, async () => {
    const res = await api.updatePromotion(p.id, own ? { master: p.master } : { typeMasters: { [type]: p.typeMasters[type] } }, p.version);
    p.version = res.version;
  });
}

/** Something in the selected promotion's content changed. */
function changed() {
  ver++;
  if (S.cur.isMaster) saveMaster(promo()); else saveContent(S.cur, promo().id);
  renderJson();
}

function renderUrl() { const t = urlText(); $('cpTip').textContent = t; $('cpField').value = t; }
/** "Playback duration: Ns" beside Copy experience URL, and its setup tooltip (runs every frame; writes on change). */
let pbLast = -1;
function renderPlayback(tot) {
  const n = M.playbackSeconds(tot);
  if (n === pbLast) return;
  pbLast = n;
  $('pbSecs').textContent = `${n}s`;
  $('pbTip').textContent = M.playbackHelp(n);
}
function screenPage() { return CONFIG.screenPage || new URL('../pharmacy-screen.html', location.href).href; }
function urlText() { return M.templateUrl(screenPage(), promo() ? promo().promoId : ''); }
function renderJson() {
  if (!S.cur) return;
  const ph = { ...S.cur, storeCode: S.cur.storeCode };
  const cfg = M.renderConfig({ pharmacies: [ph], promotions: S.promotions, templates: S.templates });
  const p = cfg.pharmacies[0];
  $('cfgJson').textContent = JSON.stringify({ storeCode: p.storeCode, name: p.name, colours: S.cur.colours, logo: p.logo,
    promotions: S.promotions.map((x) => ({ name: x.name, promo: x.promoId, template: (tmpl(x.templateId) || {}).name, content: S.cur.content && S.cur.content[x.id] })) }, null, 2);
}

// rich text (headlines, bar messages): rich-text.js. Every edit there is a content change.
const bindRt = (id, set) => bindRichText(id, set, changed);

// icon picker: searchable Material Symbols, icon-picker.js

/** A scene's "seconds on screen" control (1-60) for its card's header. */
const durInput = (id, v, step = 0.1) => `<label class="dur" style="margin-left:auto" title="How long this shows on screen"><span class="ms">timer</span><input type="number" id="${id}" min="1" max="60" step="${step}" value="${v}" aria-label="Seconds on screen">s</label>`;
const loopText = (t) => `Loop ${t % 1 ? t.toFixed(1) : t}s`;
/** Promotion slots a promotion can hold: 6 in the admin view; 3 in the pharmacy view, where Add promotion is hidden
 *  at the limit. */
const MAX_SLOTS = 6, PHARMACY_MAX_SLOTS = 3;
const maxSlots = () => (S.lock ? PHARMACY_MAX_SLOTS : MAX_SLOTS);
/** Pharmacy view: scene timings are set by an administrator only, so every "seconds on screen" control is hidden
 *  (the slots can still be reordered and deleted). */
function hideTimings(B) { if (S.lock) B.querySelectorAll('.dur').forEach((e) => { e.hidden = true; }); }

// Promotion slots added since the page loaded: deleting one of these needs no confirmation.
const justAdded = new WeakSet();

function renderDp() {
  closePicker(); setTimeout(() => markEditor());
  renderPromoTabs(); renderPromoMeta();
  const bf = S.cur ? `${S.cur.id}|${S.dpTab}` : '';
  if (bf !== barFor) { barFor = bf; barState = null; lastKey = ''; }
  const B = $('dpBody');
  if (!S.promotions.length) { B.innerHTML = '<span class="hint">No templates yet. Add one on the Templates page.</span>'; return; }
  const s = S.cur, d = content();
  if (isHours()) {
    // Each headline is a scene with its own seconds on screen (headlineDurs[i]; blank: the default).
    const hs = M.headlineSeconds(d);
    B.innerHTML = `<span class="pill" id="loopLen" style="justify-self:start"></span><div id="hlSec" style="display:grid;gap:12px">${d.headlines.map((h, i) => `<div class="slot" data-h="${i}"><div class="slot-h">Headline ${i + 1}${durInput(`h${i}dur`, hs[i])}</div>${rt('ch' + i, 'Text', h, 'Headline ' + (i + 1))}</div>`).join('')}</div>
     <label class="chk"><input type="checkbox" id="cAddr" ${d.showAddress ? 'checked' : ''}>Show address under phone</label>`;
    const total = () => { $('loopLen').textContent = loopText(M.loopSeconds(d, 'hours')); };
    d.headlines.forEach((h, i) => {
      bindRt('ch' + i, (v) => { d.headlines[i] = v; });
      $(`h${i}dur`).oninput = (e) => {
        const durs = Array.isArray(d.headlineDurs) ? d.headlineDurs : (d.headlineDurs = []);
        while (durs.length < d.headlines.length) durs.push(null);
        durs[i] = M.clampDur(e.target.value) ?? null;
        changed(); total();
      };
    });
    total();
    $('cAddr').onchange = (e) => { d.showAddress = e.target.checked; changed(); };
    hideTimings(B); decorateSections(B);
    return;
  }
  if (isOcc()) { renderOccasion(B, d); hideTimings(B); decorateSections(B); return; }
  if (isSale()) { renderSale(B, d); hideTimings(B); decorateSections(B); return; }
  const f = pt; // every plain copy field has + Add token and its tokens used (rich-text.js)
  const F = footerConfig(d);
  // Landscape (the orientation tabs above the preview): the intro lines, each slot's headline, accent line and
  // lines 1 and 2, and the close's copy are its landscape (in-store) wording, saved in their `landscape`; an empty
  // field shows the shared (portrait) text greyed and plays it. The greeting, chip labels, icons and timings are shared.
  const land = orient === 'landscape';
  const cv = (obj, k) => (land ? M.landscapeText(obj, k) : obj[k]);
  const cph = (obj, k) => (land ? M.plainCopy(obj[k]) : '');
  const cset = (obj, k, v) => { if (land) M.setLandscapeText(obj, k, v); else obj[k] = v; };
  const lf = (id, label, obj, k) => f(id, label, cv(obj, k), cph(obj, k));
  const lr = (id, label, obj, k) => rt(id, label, cv(obj, k), label, cph(obj, k));
  const landNote = land ? `<div class="inh-bar land-note" id="landNote" role="status"><span class="pill inh-pill"><span class="ms">stay_current_landscape</span>Editing landscape wording</span><span class="ms help" title="Landscape screens are inside the ${kind().noun}, so these lines can say it differently from portrait. Leave a field empty to use the portrait wording, shown greyed. The greeting, chip labels, icons and timings are shared.">info</span></div>` : '';
  B.innerHTML = `<span class="pill" id="loopLen" style="justify-self:start"></span>${landNote}<div><div class="slot"><div class="slot-h">Top: Greeting<label class="dur" style="margin-left:auto" title="How long this shows on screen"><span class="ms">timer</span><input type="number" id="ddur" min="1" max="60" step="0.5" value="${+d.introDur || 3}" aria-label="Seconds on screen">s</label></div><div class="stack">${rt('dg', 'Headline', d.greeting)}${lf('dit', 'Line 1', d, 'introTitle')}${lf('dis', 'Line 2', d, 'introSub')}</div></div></div>
   <div id="slotsSec" style="display:grid;gap:12px"><div id="slotList" style="display:grid;gap:12px">${d.slots.map((x, i) => `<div class="slot" data-i="${i}"><div class="slot-h"><span class="ms drag" title="Drag to reorder" aria-label="Drag to reorder">drag_indicator</span><span class="ic" style="background:${esc(s.colours.primary)}"><span class="ms">${esc(x.icon)}</span></span>Promotion ${i + 1}<span class="hint" style="font-weight:400">· ${esc(x.label)}</span>
      <span style="margin-left:auto;display:flex;gap:2px;align-items:center"><label class="dur" title="How long this shows on screen"><span class="ms">timer</span><input type="number" id="s${i}dur" min="1" max="60" step="0.5" value="${+x.dur || 2}" aria-label="Seconds on screen">s</label><button type="button" class="text mv" data-mv="-1" ${i ? '' : 'disabled'} title="Move up" aria-label="Move up"><span class="ms">arrow_upward</span></button><button type="button" class="text mv" data-mv="1" ${i < d.slots.length - 1 ? '' : 'disabled'} title="Move down" aria-label="Move down"><span class="ms">arrow_downward</span></button>
      <button type="button" class="text del" ${d.slots.length > 1 ? '' : 'disabled'} style="color:var(--err)" title="Delete promotion" aria-label="Delete promotion ${i + 1}"><span class="ms">delete</span><span class="delt"></span></button></span></div>
     <div class="stack">${lr(`s${i}title`, 'Headline', x, 'title')}
     ${lf(`s${i}sub`, 'Accent line', x, 'sub')}
     <div class="grid2">${f(`s${i}label`, 'Service chip label', x.label)}<div class="f icp-wrap"><span style="font-size:12px;color:var(--muted)">Icon</span><button type="button" class="icp" id="s${i}icon" aria-haspopup="listbox" aria-expanded="false"><span class="cur"><span class="ms">${esc(x.icon)}</span><span>${esc(String(x.icon).replace(/_/g, ' '))}</span></span><span class="ms">expand_more</span></button></div></div>
     ${lf(`s${i}line1`, 'Line 1', x, 'line1')}
     ${lf(`s${i}line2`, 'Line 2', x, 'line2')}</div></div>`).join('')}</div>
   <button type="button" id="addSlot" ${d.slots.length < maxSlots() ? '' : S.lock ? 'hidden' : 'disabled'} style="justify-self:start" aria-expanded="false"><span class="ms">add</span>Add promotion</button>
   <div class="svcpick" id="svcPick" hidden>
     <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input type="search" id="svcQ" placeholder="Search ${M.servicesFor(S.services, S.cur).length} services" style="flex:1;min-width:180px" autocomplete="off">
       <button type="button" class="text" id="svcBlank"><span class="ms">edit_note</span>Blank promotion</button>
       <button type="button" class="text" id="svcClose" title="Close without adding" aria-label="Close without adding"><span class="ms">close</span>Close</button></div>
     <div class="svclist" id="svcList"></div></div></div>
   <div class="slot"><div class="slot-h">Tail: Walk-in close<label class="dur" style="margin-left:auto" title="How long this shows on screen"><span class="ms">timer</span><input type="number" id="cdur" min="1" max="60" step="0.5" value="${+d.close.dur || 2}" aria-label="Seconds on screen">s</label></div><div class="stack">${lr('cl1', 'Headline', d.close, 'title')}${lf('cl2', 'Accent line', d.close, 'sub')}${lf('cl3', 'Line 1', d.close, 'line1')}${lf('cl4', 'Line 2', d.close, 'line2')}</div></div>
   <div class="slot" id="footSlot"><div class="slot-h">Footer: Open today bar<label class="chk" style="margin-left:auto;font-weight:400"><input type="checkbox" id="ftShow" ${F.show !== false ? 'checked' : ''}>Show</label></div>
     <div class="stack">${rt('ftOpen', 'While open', F.open)}${rt('ftClosing', 'Last 30 minutes', F.closing)}${rt('ftBefore', 'Before opening', F.before)}${rt('ftClosed', 'After closing', F.closed)}</div>
     <span class="hint">Use \${CloseTime} and \${OpenTime} for today's hours.</span></div>`;
  const on = (id, fn) => { $(id).oninput = (e) => { fn(e.target.value); changed(); }; };
  const total = () => { $('loopLen').textContent = loopText(M.loopSeconds(d)); };
  $('ddur').oninput = (e) => { d.introDur = M.clampDur(e.target.value); changed(); total(); };
  $('cdur').oninput = (e) => { d.close.dur = M.clampDur(e.target.value); changed(); total(); };
  d.slots.forEach((x, i) => { $(`s${i}dur`).oninput = (e) => { x.dur = M.clampDur(e.target.value); changed(); total(); }; });
  total();
  bindRt('dg', (v) => { d.greeting = v; }); on('dit', (v) => cset(d, 'introTitle', v)); on('dis', (v) => cset(d, 'introSub', v));
  const reflow = () => { scene = 0; elapsed = 0; lastKey = ''; changed(); renderDp(); };
  const drawSvc = () => {
    const used = new Set(d.slots.map((x) => x.svc));
    // Every library service of the location's business type, whatever the store: its own service list may be out of date.
    const groups = M.filterServices(S.services, { q: $('svcQ').value, mine: false, type: M.typeIdOf(S.cur) });
    $('svcList').innerHTML = groups.length ? groups.map((g) => `<div class="svccat">${esc(g.category)}</div>` + g.services.map((v) => `<button type="button" class="svc" data-id="${esc(v.id)}" ${used.has(v.id) ? 'aria-pressed="true"' : ''}>
      <span class="ic" style="background:linear-gradient(145deg,${tileTop(s.colours.primary)},${esc(s.colours.primary)})"><span class="ms">${esc(v.icon)}</span></span>
      <span class="svct"><b>${esc(v.headline || v.label)}</b><span>${esc(v.accent)}</span></span>
      ${used.has(v.id) ? '<span class="hint">Added</span>' : ''}</button>`).join('')).join('')
      : '<div class="hint">No services match. Clear the search.</div>';
  };
  const showPick = (open) => { $('svcPick').hidden = !open; $('addSlot').setAttribute('aria-expanded', open); if (open) { $('svcQ').value = ''; drawSvc(); $('svcQ').focus(); } };
  $('addSlot').onclick = () => showPick($('svcPick').hidden);
  // Closing the picker adds nothing.
  $('svcClose').onclick = () => { showPick(false); $('addSlot').focus(); };
  $('svcPick').onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); showPick(false); $('addSlot').focus(); } };
  $('svcQ').oninput = drawSvc;
  const addSlot = (x) => { if (d.slots.length >= maxSlots()) return; justAdded.add(x); d.slots.push(x); reflow(); };
  $('svcBlank').onclick = () => addSlot(M.blankSlot());
  $('svcList').onclick = (e) => { const b = e.target.closest('.svc'); if (!b) return; const v = S.services.find((x) => x.id === b.dataset.id); if (v) addSlot(M.serviceToSlot(v)); };
  const SL = $('slotList'); let dragFrom = null;
  SL.querySelectorAll('.slot').forEach((el) => {
    const i = +el.dataset.i, h = el.querySelector('.drag');
    h.onmousedown = h.ontouchstart = () => { el.draggable = true; }; h.onmouseup = () => { el.draggable = false; };
    el.ondragstart = (e) => { dragFrom = i; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch (_) {} };
    el.ondragend = () => { el.draggable = false; el.classList.remove('dragging'); SL.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); };
    el.ondragover = (e) => { if (dragFrom === null) return; e.preventDefault(); SL.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); if (i !== dragFrom) el.classList.add('drop'); };
    el.ondrop = (e) => { e.preventDefault(); if (dragFrom === null || dragFrom === i) return; const [m] = d.slots.splice(dragFrom, 1); d.slots.splice(i, 0, m); dragFrom = null; reflow(); };
    el.querySelectorAll('.mv').forEach((b) => { b.onclick = () => { const j = i + +b.dataset.mv; [d.slots[i], d.slots[j]] = [d.slots[j], d.slots[i]]; reflow(); }; });
    const del = el.querySelector('.del'); let armed = false;
    del.onclick = () => {
      // A slot added in this session is discarded with one click; an existing one asks to confirm.
      if (!armed && !justAdded.has(d.slots[i])) { armed = true; del.querySelector('.delt').textContent = 'Confirm'; setTimeout(() => { armed = false; if (del.isConnected) del.querySelector('.delt').textContent = ''; }, 3000); return; }
      d.slots.splice(i, 1); reflow();
    };
  });
  d.slots.forEach((x, i) => {
    on(`s${i}label`, (v) => { x.label = v; });
    ['sub', 'line1', 'line2'].forEach((k) => on(`s${i}${k}`, (v) => cset(x, k, v)));
    bindRt(`s${i}title`, (v) => cset(x, 'title', v));
    $(`s${i}icon`).onclick = (e) => { e.stopPropagation(); openPicker($(`s${i}icon`), x.icon, (v) => { x.icon = v; changed(); renderDp(); }); };
  });
  const fset = (k, v) => { d.footer = Object.assign({}, footerConfig(d), { [k]: v }); };
  bindRt('ftOpen', (v) => fset('open', v)); bindRt('ftClosing', (v) => fset('closing', v)); bindRt('ftBefore', (v) => fset('before', v)); bindRt('ftClosed', (v) => fset('closed', v));
  $('ftShow').onchange = (e) => { fset('show', e.target.checked); changed(); };
  bindRt('cl1', (v) => cset(d.close, 'title', v)); on('cl2', (v) => cset(d.close, 'sub', v)); on('cl3', (v) => cset(d.close, 'line1', v)); on('cl4', (v) => cset(d.close, 'line2', v));
  ['dit', 'dis', 'cl2', 'cl3', 'cl4', ...d.slots.flatMap((x, i) => ['sub', 'label', 'line1', 'line2'].map((k) => `s${i}${k}`))].forEach(bindPlainText);
  hideTimings(B); decorateSections(B); renderBarTabs();
}

/** The "Open today bar in the preview" tabs, just under the bar's messages. They sit outside the section, so they
 *  work while it is inherited from the master (read-only). Preview only: nothing is saved. */
function renderBarTabs() {
  const foot = $('footSlot');
  if (!foot) return;
  const row = document.createElement('div');
  row.className = 'bartabs';
  row.innerHTML = `<span class="bartabs-h">Open today bar in the preview<span class="ms help" tabindex="0" role="img" aria-label="About this preview" title="Shows the bar's message for each time of day in the preview only. Screens always show the message for the store's own time.">info</span></span>
    <div class="tabs" role="tablist" id="barTabs" aria-label="Open today bar in the preview">${BAR_STATES.map((x) => `<button type="button" role="tab" ${x.k ? `data-st="${x.k}"` : ''} aria-selected="${x.k === barState}">${esc(x.label)}</button>`).join('')}</div>`;
  foot.after(row);
  $('barTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) setBarState(b.dataset.st || null); };
  markBar();
}

// ───────────────────────── master template (requirement 23) ─────────────────────────
// Each promotion's master template holds the content every pharmacy uses by default. On a pharmacy, every section
// of a promotion that has a master shows whether it is inherited (read-only here, edited in the master template)
// or managed separately for this pharmacy, with the action to switch. Branding is always per pharmacy.

/** The element that holds each master section of the promotion just drawn in `B`. */
function sectionEls(B) {
  const by = (id) => B.querySelector('#' + id);
  const up = (id, sel) => { const e = by(id); return e && e.closest(sel); };
  return { greeting: up('dg', '.slot'), slots: by('slotsSec'), close: up('cdur', '.slot'), footer: by('footSlot'),
    headlines: by('hlSec'), address: up('cAddr', 'label'), beats: by('occList') };
}

function decorateSections(B) {
  const p = promo();
  if (S.cur.isMaster) { renderMasterStart(B, p); return; }
  if (!p || !masterOf(p)) return;
  const det = new Set(M.detachedOf(S.cur, p.id)), els = sectionEls(B), canEdit = !!S.cur.id;
  for (const sec of M.sectionsForBase(baseOf())) {
    const el = els[sec];
    if (!el) continue;
    const own = det.has(sec), name = M.SECTION_NAMES[sec];
    const wrap = document.createElement('div');
    wrap.className = 'inh' + (own ? ' own' : '');
    wrap.dataset.sec = sec;
    wrap.innerHTML = `<div class="inh-bar"><span class="pill inh-pill"><span class="ms">${own ? 'edit_note' : 'account_tree'}</span>${S.lock ? (own ? 'Your version' : 'HQ default') : own ? 'Managed separately' : 'Inherited from master'}</span>
      <span class="ms help" title="${S.lock ? (own ? `${esc(name)} is ${say("this pharmacy's own")}. Changes head office makes no longer reach it.` : `${esc(name)} follows head office. Choose Edit to change it for ${say('this pharmacy')}.`) : own ? `${esc(name)} is ${say("this pharmacy's own")}. Changes to the master template no longer reach it.` : `${esc(name)} comes from the master template. Edit it there, or manage it separately for ${say('this pharmacy')}.`}">info</span>
      <button type="button" class="text inh-act" data-sec="${sec}" data-own="${own ? 1 : 0}" ${canEdit ? '' : `disabled title="${say('Add the pharmacy name and store code first')}"`}><span class="ms">${own ? 'undo' : 'edit'}</span>${own ? (S.lock ? 'Use HQ default' : 'Revert to master') : S.lock ? 'Edit' : say('Edit for this pharmacy')}</button></div>`;
    if (own && S.note && S.note.promotionId === p.id && S.note.sec === sec) {
      wrap.insertAdjacentHTML('beforeend', `<div class="inh-alert" role="status"><span class="ms">info</span><span>${S.lock ? `<b>${esc(name)}</b> is now your version. Changes head office makes no longer reach it until you choose Use HQ default.` : `<b>${esc(name)}</b> is now managed separately for ${esc(S.cur.name)}. Changes to the master template no longer reach it until you revert it to the master.`}</span><button type="button" class="text inh-x" aria-label="Dismiss"><span class="ms">close</span></button></div>`);
    }
    el.replaceWith(wrap);
    wrap.append(el);
    if (!own) { el.inert = true; el.classList.add('inh-ro'); }
  }
  B.querySelectorAll('.inh-act').forEach((b) => { b.onclick = () => setSection(b.dataset.sec, b.dataset.own !== '1').catch(Save.fail); });
  B.querySelectorAll('.inh-x').forEach((b) => { b.onclick = () => { S.note = null; b.closest('.inh-alert').remove(); }; });
}

/** Run `redraw` without moving the page: the element `sel` names (found again after the redraw) stays at the same
 *  height on screen, and takes the focus back if it had it, so the page never jumps away from where you clicked.
 *  Without an element to hold on to, the page keeps its scroll position. */
function keepPlace(sel, redraw) {
  const se = document.scrollingElement || document.documentElement;
  const was = document.querySelector(sel), x = se.scrollLeft, y = se.scrollTop;
  const top = was ? was.getBoundingClientRect().top : null;
  const hadFocus = !!was && (document.activeElement === was || was.contains(document.activeElement));
  redraw();
  const now = document.querySelector(sel);
  if (hadFocus && now) now.focus({ preventScroll: true });
  se.scrollTop = y; se.scrollLeft = x; // the redraw may have dropped it (a shorter page, focus lost to the body)
  if (now && top !== null) se.scrollTop += now.getBoundingClientRect().top - top;
}

/** Manage section `sec` of the selected promotion separately for this pharmacy (on), or inherit it again (off). */
async function setSection(sec, on) {
  const ph = S.cur, p = promo();
  if (!ph.id || ph.isMaster) return;
  await Save.flush();
  ph.detached = M.setDetached(ph, p.id, sec, on);
  S.note = on ? { promotionId: p.id, sec } : null;
  // renderDp → content(): an inherited section takes the master's copy again. It redraws the whole panel, so
  // keep the section's Edit / Revert button where it was on screen, and focused.
  keepPlace(`#dpBody .inh[data-sec="${sec}"] .inh-act`, () => { ver++; lastKey = ''; renderDp(); renderJson(); renderRestore(); });
  const id = ph.id;
  await Save.queue(`ph:${id}`, () => tracked(ph, [p.id], async () => {
    // Its own copy first (the master's, until edited), then the switch, so the screen never plays an empty section.
    const a = await api.setContent(id, p.id, ph.content[p.id], ph.version); ph.version = a.version;
    const b = await api.updatePharmacy(id, { detached: ph.detached }, ph.version); ph.version = b.version;
    if (S.cur === ph) syncListRow();
  }));
}

/** The store's page: "Restore to default" at the top of the editor, in place of "shared by all pharmacies". It puts every
 *  section of Morning and Afternoon back to the HQ default; available while any section is the location's own, and asks for
 *  a second click before it discards its changes. Its content of any other template is never touched. */
let rsArm = false;
const isOwn = (p) => ((S.cur && S.cur.detached && S.cur.detached[p.id]) || []).length > 0;
const ownSections = () => S.promotions.some(isOwn);
function renderRestore() {
  $('restoreWrap').hidden = !S.lock; $('promoShared').hidden = !!S.lock;
  if (!S.lock || !S.cur) return;
  const any = ownSections();
  if (!any) rsArm = false;
  $('restoreBtn').disabled = !any || !S.cur.id;
  $('restoreBtn').title = any ? '' : 'Every section already follows the HQ default';
  $('restoreTx').textContent = rsArm ? 'Click again to restore' : 'Restore to default';
}
async function restoreDefaults() {
  const ph = S.cur;
  if (!S.lock || !ph.id || !ownSections()) return;
  if (!rsArm) { rsArm = true; renderRestore(); setTimeout(() => { rsArm = false; renderRestore(); }, 4000); return; }
  rsArm = false;
  await useDefault(S.promotions.filter(isOwn).map((p) => p.id));
}
/** Every section of the promotions `ids` follows the HQ default again. */
async function useDefault(ids) {
  await Save.flush();
  const ph = S.cur;
  ph.detached = Object.fromEntries(Object.entries(ph.detached || {}).filter(([id]) => !ids.includes(id)));
  S.note = null;
  for (const id of ids) content(id); // each inherited section takes the master's copy again
  ver++; lastKey = ''; scene = 0; elapsed = 0; renderDp(); renderJson(); renderRestore();
  const id = ph.id;
  await Save.queue(`ph:${id}`, () => tracked(ph, ids, async () => {
    for (const pid of ids) { const a = await api.setContent(id, pid, ph.content[pid], ph.version); ph.version = a.version; }
    const b = await api.updatePharmacy(id, { detached: ph.detached }, ph.version); ph.version = b.version;
    if (S.cur === ph) syncListRow();
  }));
}

$('restoreBtn').onclick = () => restoreDefaults().catch(Save.fail);

/** Master view, promotion with no master saved yet: which pharmacy it starts from, and Save as master. */
function renderMasterStart(B, p) {
  if (!p || masterOf(p)) return;
  const opts = S.pharmacies.filter((x) => M.typeIdOf(x) === M.typeIdOf(S.cur)).map((x) => `<option value="${esc(x.id)}" ${S.masterSrc && S.masterSrc.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  B.insertAdjacentHTML('afterbegin', `<div class="inh-alert warn" id="msStart"><span class="ms">info</span><span>No master saved for this promotion yet.${opts ? ' Starting from' : ''}</span>
    ${opts ? `<select id="msSrc" aria-label="Start from pharmacy">${opts}</select>` : ''}<button type="button" class="primary" id="msSave">Save as master</button></div>`);
  if ($('msSrc')) $('msSrc').onchange = async (e) => { S.masterSrc = await api.getPharmacy(e.target.value); delete S.cur.content[p.id]; ver++; lastKey = ''; renderDp(); renderJson(); };
  $('msSave').onclick = () => { saveMaster(p); ver++; renderDp(); renderJson(); };
}

// One master template per business type: '__master' is Pharmacy's (as it always was), '__master:<type id>' the others'.
const MASTER_ID = '__master';
const masterId = (type) => (type === M.PHARMACY ? MASTER_ID : `${MASTER_ID}:${type}`);
const isMasterId = (id) => id === MASTER_ID || S.types.some((x) => masterId(x.id) === id);
const masterName = (x) => (x.id === M.PHARMACY ? 'Master template' : `Master template · ${x.name}`);
const masterRecord = (type) => ({ id: '', isMaster: true, businessType: type.id, name: masterName(type), storeCode: '', colours: { primary: '#0f1050', accent: '#5ee6b0' }, logo: null, content: masterContent(type) });
/** Open a master template: the promotions' masters for its business type, previewed with the default branding. */
async function selectMaster(id = MASTER_ID) {
  const type = S.types.find((x) => masterId(x.id) === id) || { id: M.PHARMACY };
  await Save.flush();
  const src = S.pharmacies.find((x) => M.typeIdOf(x) === M.PHARMACY);
  if (!S.masterSrc && src && S.promotions.some((p) => !p.master)) S.masterSrc = await api.getPharmacy(src.id);
  S.cur = masterRecord(type);
  S.note = null;
  renderStoreSel(); loadStore();
}

/** Each promotion's master for a type. Sales Promos has one sale for every type until another is saved: a copy, so
 *  editing it for one type never changes the pharmacies'. */
const masterContent = (type) => Object.fromEntries(S.promotions.map((p) => [p, M.masterFor(p, { businessType: type.id })]).filter(([, m]) => m)
  .map(([p, m]) => [p.id, type.id !== M.PHARMACY && m === p.master ? M.clone(m) : m]));

/** The master view says what the master is, above the promotions. */
function showMasterChrome(on) {
  let card = $('masterCard');
  if (!card && on) {
    card = document.createElement('div');
    card.className = 'card'; card.id = 'masterCard';
    card.innerHTML = `<div class="sect">Master template <span class="ms help" id="masterHelp">info</span></div>
      <span class="lockmsg"><span class="ms">account_tree</span><span id="masterTx"></span></span>`;
    const promoCard = document.querySelector('.promo-mod');
    if (promoCard) promoCard.before(card);
  }
  if (card) card.hidden = !on;
  if (!on) return;
  $('masterHelp').title = say('Every pharmacy, including each new one, uses these promotions by default. A pharmacy can manage any section separately, and keeps its own name, logo and colours.');
  $('masterTx').textContent = say('Default content for every pharmacy');
}

/**
 * A day template (Christmas, New Year's, …): one card per beat of the design (a main line, and a small label line where
 * the design has one), each with its own seconds on screen (the loop is their sum; at the defaults, an equal share of
 * the design's 12 s). It plays whenever its URL is opened, so nothing here is a date.
 */
function renderOccasion(B, d) {
  const occ = occasionOf(occId()), loop = () => loopText(M.loopSeconds(d, 'occasion', occ.id));
  const field = (x, i, layout, key) => (key === 'label' ? pt(`o${i}label`, occasionFieldName(layout, 'label'), x.label) : rt(`o${i}text`, occasionFieldName(layout, 'text'), x.text));
  B.innerHTML = `<span class="pill" id="loopLen" style="justify-self:start">${loop()}</span>
   <div id="occList" style="display:grid;gap:12px">${occ.beats.map((layout, i) => {
    const x = d.beats[i], keys = layout.label ? (layout.label.pos === 'below' ? ['text', 'label'] : ['label', 'text']) : ['text'];
    return `<div class="slot" data-o="${i}"><div class="slot-h">Beat ${i + 1}${durInput(`o${i}dur`, beatSeconds(x, occ.beats.length))}</div>
     <div class="stack">${keys.map((k) => field(x, i, layout, k)).join('')}</div></div>`;
  }).join('')}</div>`;
  occ.beats.forEach((layout, i) => {
    const x = d.beats[i];
    bindRt(`o${i}text`, (v) => { x.text = v; });
    if (layout.label) { $(`o${i}label`).oninput = (e) => { x.label = e.target.value; changed(); }; bindPlainText(`o${i}label`); }
    $(`o${i}dur`).oninput = (e) => {
      const v = M.clampDur(e.target.value);
      if (v === undefined) delete x.dur; else x.dur = v;
      changed(); $('loopLen').textContent = loop();
    };
  });
}

// ───────────────────────── Sales Promos (promo=sale) ─────────────────────────

/**
 * The Sales Promos tab: this pharmacy's own sale copy (content.sale, js/render.js saleCopy). Scene 1 (the brands):
 * the headline's two lines, the brands (1-6, added, removed and reordered here) and caption line 1. Scene 2 (the
 * offer): the lead-in, the value (1-99, shown with %), the suffix, the end date (a date picker: its wording, with the
 * weekday, is worked out from it and feeds caption line 2, the panel and the footer) and the panel label. Each scene's
 * seconds (administrators only). The footer band's two lines are derived from the copy unless written by hand.
 * The end date is wording only: Personalisation Hub's campaign schedule decides when the sale plays, so nothing here
 * reads as a schedule. A date already over at the store gets one small hint under the field (#slEndPast), never a
 * warning: the screen still plays the sale whenever it is scheduled.
 */
function renderSale(B, d) {
  const c = d.sale = saleCopy(d.sale);
  const f = pt;
  const passed = M.saleDatePassed(d);
  const derived = saleFooter({ ...c, footer: undefined });
  const custom = !!(c.footer && c.footer.custom);
  const n = c.brands.length;
  const endHelp = 'The date the sale finishes, shown in caption line 2, the panel and the footer. The weekday is worked out from the date. It changes only the wording: Personalisation Hub schedules when the sale plays.';
  const footHelp = 'The band at the bottom of both scenes. By default its two lines are made from the headline, the offer and the end date.';
  B.innerHTML = `<span class="pill" id="loopLen" style="justify-self:start">${loopText(M.loopSeconds(d, 'sale'))}</span>
   <div class="slot" data-sc="0" id="slScene1"><div class="slot-h">Scene 1: The brands${durInput('sl1dur', c.s1)}</div>
     <div class="stack"><div class="grid2">${f('slH1', 'Headline line 1', c.headline1)}${f('slH2', 'Headline line 2', c.headline2)}</div>
     <div class="f"><span>Brands <span class="hint">(${n} of ${SALE_MAX_BRANDS})</span></span>
       <div class="slbrands" id="slBrands">${c.brands.map((b, i) => `<div class="slbrand" data-b="${i}"><input id="slB${i}" value="${esc(b)}" maxlength="${SALE_MAX_BRAND_LENGTH}" aria-label="Brand ${i + 1}">
         <button type="button" class="text mv" data-mv="-1" ${i ? '' : 'disabled'} title="Move up" aria-label="Move brand ${i + 1} up"><span class="ms">arrow_upward</span></button><button type="button" class="text mv" data-mv="1" ${i < n - 1 ? '' : 'disabled'} title="Move down" aria-label="Move brand ${i + 1} down"><span class="ms">arrow_downward</span></button>
         <button type="button" class="text del" ${n > 1 ? '' : 'disabled'} style="color:var(--err)" title="Remove brand" aria-label="Remove brand ${i + 1}"><span class="ms">delete</span></button></div>`).join('')}</div>
       <button type="button" id="slAdd" style="justify-self:start" ${n < SALE_MAX_BRANDS ? '' : 'disabled'}><span class="ms">add</span>Add brand</button></div>
     ${f('slCap', 'Caption line 1', c.caption)}
     <label class="f"><span>Caption line 2<span class="ms help" title="Worked out from the end date.">info</span></span><input id="slCap2" value="${esc(saleFinishes(c))}" readonly></label></div></div>
   <div class="slot" data-sc="1" id="slScene2"><div class="slot-h">Scene 2: The offer${durInput('sl2dur', c.s2)}</div>
     <div class="stack"><div class="grid3">${f('slLead', 'Offer lead-in', c.lead)}<label class="f"><span>Offer value</span><span class="slpct"><input type="number" id="slVal" min="1" max="99" step="1" value="${c.value}" aria-label="Offer value, per cent">%</span></label>${f('slSuf', 'Offer suffix', c.suffix)}</div>
     <span class="hint err" id="slValErr" hidden>Use a whole number from 1 to 99.</span>
     <div class="grid2"><label class="f"><span>End date<span class="ms help" title="${esc(endHelp)}">info</span></span><input type="date" id="slEnd" value="${esc(c.endDate)}" required${passed ? ' aria-describedby="slEndPast"' : ''}>${passed ? '<span class="hint" id="slEndPast">This date has passed. The screen still plays whenever Personalisation Hub schedules it.</span>' : ''}</label>
       <div class="f"><span>Shown as</span><span class="pill" id="slEndTx" style="justify-self:start;min-height:32px"><span class="ms" style="font-size:14px" aria-hidden="true">event</span><span>${esc(saleDateText(c.endDate))}</span></span></div></div>
     ${f('slPanel', 'Panel label', c.panelLabel)}</div></div>
   <div class="slot" id="slFoot"><div class="slot-h">Footer band<span class="ms help" title="${esc(footHelp)}">info</span><label class="chk" style="margin-left:auto;font-weight:400"><input type="checkbox" id="slFtOwn" ${custom ? 'checked' : ''}>Write my own</label></div>
     <div class="stack">${custom ? `${f('slF1', 'Line 1', c.footer.line1)}${f('slF2', 'Line 2', c.footer.line2)}`
       : `<label class="f"><span>Line 1</span><input id="slF1" value="${esc(derived.line1)}" readonly></label><label class="f"><span>Line 2</span><input id="slF2" value="${esc(derived.line2)}" readonly></label>`}</div></div>`;
  // Lines worked out from the copy, refreshed as it changes.
  const derive = () => {
    $('loopLen').textContent = loopText(M.loopSeconds(d, 'sale'));
    $('slCap2').value = saleFinishes(c);
    if (!(c.footer && c.footer.custom)) { const x = saleFooter({ ...c, footer: undefined }); $('slF1').value = x.line1; $('slF2').value = x.line2; }
  };
  const edit = (fn) => { fn(); changed(); derive(); };
  const text = (id, k) => { $(id).oninput = (e) => edit(() => { c[k] = e.target.value; }); bindPlainText(id); };
  text('slH1', 'headline1'); text('slH2', 'headline2'); text('slCap', 'caption'); text('slLead', 'lead'); text('slSuf', 'suffix'); text('slPanel', 'panelLabel');
  $('sl1dur').oninput = (e) => edit(() => { c.s1 = M.clampDur(e.target.value) ?? 3.5; });
  $('sl2dur').oninput = (e) => edit(() => { c.s2 = M.clampDur(e.target.value) ?? 5.85; });
  $('slVal').oninput = (e) => {
    const v = saleValue(e.target.value);
    $('slValErr').hidden = v !== undefined;
    if (v !== undefined) edit(() => { c.value = v; });
  };
  $('slEnd').onchange = (e) => {
    const v = cleanYmd(e.target.value);
    if (!v) { e.target.value = c.endDate; return; }
    c.endDate = v; changed();
    keepPlace('#slEnd', () => { lastKey = ''; renderDp(); });
  };
  // The brands: a structural change redraws the tab (and the preview's grid), keeping the place on the page.
  const restructure = (sel) => { changed(); keepPlace(sel, () => { lastKey = ''; renderDp(); }); };
  // A brand's stored SKU, RRP and category (c.brandDetails, from when sales were logged) are left as they are.
  c.brands.forEach((_, i) => { $(`slB${i}`).oninput = (e) => edit(() => { c.brands[i] = e.target.value; }); });
  $('slBrands').querySelectorAll('.slbrand').forEach((row) => {
    const i = +row.dataset.b;
    row.querySelectorAll('.mv').forEach((b) => { b.onclick = () => { const j = i + +b.dataset.mv; [c.brands[i], c.brands[j]] = [c.brands[j], c.brands[i]]; restructure(`#slB${j}`); }; });
    row.querySelector('.del').onclick = () => {
      if (c.brands.length <= 1) return;
      c.brands.splice(i, 1);
      restructure('#slAdd');
    };
  });
  $('slAdd').onclick = () => {
    if (c.brands.length >= SALE_MAX_BRANDS) return;
    c.brands.push('NEW BRAND');
    restructure('#slAdd');
    const inp = $(`slB${c.brands.length - 1}`); if (inp) { inp.focus(); inp.select(); }
  };
  $('slFtOwn').onchange = (e) => {
    if (e.target.checked) { const x = saleFooter({ ...c, footer: undefined }); c.footer = { custom: true, line1: x.line1, line2: x.line2 }; } else delete c.footer;
    restructure('#slFtOwn');
  };
  if (custom) {
    $('slF1').oninput = (e) => edit(() => { c.footer.line1 = e.target.value; }); bindPlainText('slF1');
    $('slF2').oninput = (e) => edit(() => { c.footer.line2 = e.target.value; }); bindPlainText('slF2');
  }
}

// ───────────────────────── promotions (shared) ─────────────────────────

function selectPromo(id) {
  S.dpTab = id; S.note = null; renderDp();
  scene = 0; elapsed = 0; renderUrl(); renderJson(); lastKey = '';
}
$('dpTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) selectPromo(b.dataset.dp); };
function renderPromoTabs() {
  $('dpTabs').innerHTML = S.promotions.map((x) => `<button role="tab" data-dp="${esc(x.id)}" aria-selected="${x.id === S.dpTab}" title="promo=${esc(x.promoId)}"><span class="ms" style="font-size:16px">${isHours(x.id) ? 'schedule' : isOcc(x.id) ? 'celebration' : isSale(x.id) ? 'sell' : 'campaign'}</span>${esc(x.name)}</button>`).join('');
  // A tab can change width after it is drawn, when its fonts come in: the selected one is brought back into view then too.
  tabSizes.disconnect();
  for (const el of [$('dpTabs'), ...$('dpTabs').children]) tabSizes.observe(el);
  tabsActiveIntoView();
}

// The promotion tabs stay on one line whatever the width of the frame (Personalisation Hub's left menu expanded or
// collapsed): when they don't fit they scroll sideways, the arrows appear, and the selected tab is kept in view,
// including when the frame is resized.
function tabsSync() {
  const el = $('dpTabs'), max = el.scrollWidth - el.clientWidth, over = max > 1;
  $('dpScroll').classList.toggle('over', over);
  $('dpPrev').hidden = !over; $('dpNext').hidden = !over;
  $('dpPrev').disabled = el.scrollLeft <= 1; $('dpNext').disabled = el.scrollLeft >= max - 1;
}
function tabsActiveIntoView() {
  const el = $('dpTabs');
  tabsSync();
  const b = el.querySelector('[aria-selected="true"]');
  if (b) {
    const r = b.getBoundingClientRect(), c = el.getBoundingClientRect(), pad = 16;
    if (r.left < c.left + pad) el.scrollLeft -= c.left + pad - r.left;
    else if (r.right > c.right - pad) el.scrollLeft += r.right - (c.right - pad);
  }
  tabsSync();
}
const tabsStep = (dir) => { const el = $('dpTabs'); el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7) }); };
$('dpPrev').onclick = () => tabsStep(-1);
$('dpNext').onclick = () => tabsStep(1);
$('dpTabs').addEventListener('scroll', tabsSync, { passive: true });
const tabSizes = new ResizeObserver(tabsActiveIntoView);
tabSizes.observe($('dpTabs'));
// The Design drop-down: built-ins and custom ones. The sale's and the day templates' designs are not offered (the config
// API refuses to switch to them); a copy of one of those keeps the design it was copied with, so it shows that alone.
const fixedDesign = (t) => !!t && (t.kind === 'occasion' || t.kind === 'sale');
function tplOptions(sel) {
  const opt = (t) => `<option value="${esc(t.id)}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`;
  const now = S.templates.find((t) => t.id === sel);
  if (fixedDesign(now)) return opt(now);
  const g = (lab, arr) => (arr.length ? `<optgroup label="${lab}">${arr.map(opt).join('')}</optgroup>` : '');
  return g('Built-in', S.templates.filter((t) => t.builtIn && !fixedDesign(t))) + g('Custom', S.templates.filter((t) => !t.builtIn));
}
function renderPromoMeta() {
  const x = promo();
  // Pharmacy view: the grey section (template name, code, design, promo= line) is not shown: it is shared by every
  // location. Sales Promos and the day templates have none in either view: their name, code and design are fixed.
  // Making, duplicating and deleting a template is on the Templates page (js/library.js).
  $('promoMeta').hidden = !x || !!S.lock || M.isBuiltInPromotion(x);
  if (!x) return;
  $('pmName').value = x.name; $('pmToken').value = x.promoId; $('pmTpl').innerHTML = tplOptions(x.templateId);
  const fixed = fixedDesign(tmpl(x.templateId));
  $('pmName').readOnly = !!S.lock; $('pmTpl').disabled = !!S.lock || fixed; $('pmHtml').hidden = fixed; // no HTML of its own
  $('pmUrl').textContent = 'promo=' + x.promoId; $('pmErr').hidden = true;
}
// ───────────────────────── The location's own templates ─────────────────────────
// js/own-templates.js draws a location's local promos and the form of one, for a saved location (not a master template):
// the list on the store's page (#stOwn), or above the promotions in the full editor. While the form is open it takes the
// place of the promotions, and the preview shows the one in it.

let own = null, me = null;
const ownOpen = () => !!(own && own.open);
function renderOwnTemplates() {
  if (!own) {
    own = createOwnTemplates({
      card: $(S.lock ? 'stOwn' : 'ownCard'), form: $('ownForm'), api,
      info: () => (S.cur && S.cur.id && !S.cur.isMaster ? { pharmacyId: S.cur.id } : null),
      services: () => M.filterServices(S.services, { mine: false, type: M.typeIdOf(S.cur) }),
      store: () => previewStore().store,
      onChange: (what) => {
        ver++;
        if (what === 'effect') return replay();
        if (what !== 'open') return;
        $('rpBtn').hidden = !own.effects;
        document.querySelector('.promo-mod').hidden = ownOpen();
        $('cpRow').hidden = !!S.lock || ownOpen(); $('cpField').hidden = true; // a location's own template has no campaign URL of its own
        if (S.lock) { if (ownOpen()) showStoreEditor('Local promo'); else showStore(); } else if (!ownOpen()) renderDp();
        dlMsg(''); replay();
      },
    });
  }
  own.refresh();
}
/** Before anything that would close the form: false when the person chose to keep editing. */
const ownLeave = () => (own ? own.leave() : Promise.resolve(true));

function showPmErr(msg) { $('pmErr').textContent = msg; $('pmErr').hidden = !msg; }

async function reloadPromotions() {
  S.promotions = M.orderPromotions(await api.listPromotions());
  if (S.cur && S.cur.isMaster) Object.assign(S.cur.content, masterContent({ id: M.typeIdOf(S.cur) }));
  if (!S.promotions.some((p) => p.id === S.dpTab)) S.dpTab = S.promotions[0] && S.promotions[0].id;
}

function savePromotion(p) {
  Save.later(`promo:${p.id}`, `promo:${p.id}`, async () => {
    try {
      const res = await api.updatePromotion(p.id, { name: p.name, promoId: p.promoId, templateId: p.templateId }, p.version);
      p.version = res.version;
      showPmErr('');
    } catch (e) {
      if (e.code === 'duplicate-promo-id' || e.status === 400) {
        showPmErr(e.message);
        await reloadPromotions(); renderPromoTabs(); renderUrl(); lastKey = '';
        return;
      }
      throw e;
    }
  }, 500);
}
$('pmHtml').onclick = () => openHtml();
$('pmTpl').onchange = (e) => {
  if (S.lock) return;
  const p = promo();
  p.templateId = e.target.value;
  savePromotion(p);
  scene = 0; elapsed = 0; ver++; renderDp(); renderJson();
};
$('pmName').oninput = (e) => { if (S.lock) return; const p = promo(); p.name = e.target.value || 'Untitled'; savePromotion(p); renderPromoTabs(); lastKey = ''; };
// ───────────────────────── templates (Edit HTML modal) ─────────────────────────

let tmArm = false;
function hdErr(msg) { $('hdErr').textContent = msg || ''; $('hdErr').hidden = !msg; }
function openHtml() { renderTmeta(); hdTab('bg'); hdErr(''); $('htmlDlg').showModal(); }
function renderTmeta() {
  const T = curT(), ro = tplRO(T), base = M.baseOfKind(T.kind);
  $('hdTitle').textContent = 'Template';
  $('tmName').value = T.name; $('tmName').disabled = ro; $('tmLock').hidden = !ro; $('tmDel').hidden = ro;
  // Pharmacy view: no Clone either, since a clone is a new shared template.
  $('tmClone').hidden = !!S.lock;
  $('tmLockTx').textContent = S.lock ? 'Shared by every location. Only an administrator can change it.' : 'Built-in template. Clone it to make your own version.';
  tmArm = false; $('tmDelTx').textContent = 'Delete';
  const used = S.promotions.filter((x) => x.templateId === T.id).map((x) => x.name);
  $('tmUsed').textContent = used.length ? 'Used by: ' + used.join(', ') : 'Not used by any promotion';
  $('hdHtml').value = T.html || DEFAULT_HTML[base]; $('hdCss').value = T.css || '';
  $('hdHtml').readOnly = $('hdCss').readOnly = ro;
  $('hdTokens').innerHTML = TEMPLATE_TOKENS[base].map((t) => `<button type="button" data-t="${t}" ${ro ? 'disabled' : ''} title="Insert \${${t}}">\${${t}}</button>`).join('');
  ['bgPbtn', 'bgLbtn', 'bgPrm', 'bgLrm', 'hdReset'].forEach((i) => { $(i).disabled = ro; });
  renderBgs();
}
function hdTab(t) {
  document.querySelectorAll('#hdTabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.t === t));
  document.querySelectorAll('#htmlDlg .dlg-b').forEach((p) => { p.hidden = p.dataset.p !== t; });
  $('hdNote').textContent = tplRO(curT()) ? '' : 'Changes apply to every promotion using this template.';
}
function bgSvg(land, img) {
  const G = geom(land, curT().kind === 'opening-hours'), b = S.cur.colours, p2 = boost(b.primary, 1.8);
  return `<svg viewBox="0 0 ${G.W} ${G.H}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;display:block" aria-hidden="true">
   <defs><linearGradient id="bgg${land ? 1 : 0}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1f3f8"/><stop offset="1" stop-color="#e6eaf3"/></linearGradient>
   <linearGradient id="pg${land ? 1 : 0}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${esc(b.primary)}"/><stop offset=".45" stop-color="${p2}"/></linearGradient></defs>
   ${img ? `<image href="${esc(img)}" x="0" y="0" width="${G.W}" height="${G.H}" preserveAspectRatio="xMidYMid slice"/>` : `<rect width="${G.W}" height="${G.H}" fill="url(#bgg${land ? 1 : 0})"/>`}
   <polygon points="${G.pts.map((p) => p.join(',')).join(' ')}" fill="url(#pg${land ? 1 : 0})"/>
   <polyline points="${G.edge.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${esc(b.accent)}" stroke-width="${land ? 8 : 6}"/></svg>`;
}
const bgUrl = (T, o) => (T.backgrounds && T.backgrounds[o] && T.backgrounds[o].url) || null;
function renderBgs() {
  const T = curT();
  [['P', 'portrait', false], ['L', 'landscape', true]].forEach(([k, o, land]) => {
    const v = bgUrl(T, o), other = bgUrl(T, land ? 'portrait' : 'landscape'), pv = $('bg' + k + 'prev');
    pv.innerHTML = bgSvg(land, v || other) + `<span class="bgcap">${v ? 'Uploaded image' : other ? 'Using the other image' : 'Default: light gradient'}</span>`;
    $('bg' + k + 'rm').hidden = !v;
    $('bg' + k + 'btn').lastChild.textContent = v ? 'Replace' : 'Upload';
  });
}
function shrinkImg(file, W, H) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const sc = Math.min(1, Math.max(W / im.width, H / im.height));
      const c = document.createElement('canvas'); c.width = Math.round(im.width * sc); c.height = Math.round(im.height * sc);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
      c.toBlob((b) => (b ? res(b) : rej(new Error('The image could not be read'))), 'image/webp', 0.82);
    };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('The image could not be read')); };
    im.src = u;
  });
}
/** Put a template record the server returned in place, keeping any local edit still waiting to save. */
function takeTemplate(res, keepText) {
  const i = S.templates.findIndex((t) => t.id === res.id);
  if (i < 0) { S.templates.push(res); return res; }
  const t = S.templates[i];
  const next = keepText ? { ...res, name: t.name, html: t.html, css: t.css } : res;
  S.templates[i] = Object.assign(t, next);
  return t;
}
const tChanged = () => { ver++; lastKey = ''; renderJson(); };
function saveTemplate(T, fields) {
  Save.later(`tpl:${T.id}:${Object.keys(fields).join(',')}`, `tpl:${T.id}`, async () => {
    const body = {}; for (const k of Object.keys(fields)) body[k] = T[k];
    try {
      const res = await api.updateTemplate(T.id, body, T.version);
      T.version = res.version; hdErr('');
    } catch (e) {
      if (e.status === 400) { hdErr(e.message); return; }
      throw e;
    }
  }, 400);
}
$('hdClose').onclick = $('hdDone').onclick = () => $('htmlDlg').close();
$('hdTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) hdTab(b.dataset.t); };
$('tmName').oninput = (e) => { const T = curT(); if (tplRO(T)) return; T.name = e.target.value || 'Untitled template'; saveTemplate(T, { name: 1 }); renderPromoMeta(); renderJson(); };
$('tmClone').onclick = async () => {
  if (S.lock) return;
  const T = curT(), p = promo();
  try {
    const rec = await Save.queue(`tpl:${T.id}`, () => api.cloneTemplate(T.id, `${T.name} copy`));
    S.templates.push(rec);
    p.templateId = rec.id; savePromotion(p);
    tChanged(); renderPromoMeta(); renderTmeta(); renderDp(); $('tmName').focus(); $('tmName').select();
  } catch (e) { hdErr(e.message); }
};
$('tmDel').onclick = async () => {
  const T = curT(); if (tplRO(T)) return;
  if (!tmArm) { tmArm = true; $('tmDelTx').textContent = 'Click again to delete'; setTimeout(() => { tmArm = false; $('tmDelTx').textContent = 'Delete'; }, 4000); return; }
  await Save.flush();
  try {
    await Save.queue(`tpl:${T.id}`, () => api.deleteTemplate(T.id, T.version));
    S.templates = S.templates.filter((t) => t.id !== T.id);
    await reloadPromotions(); // promotions that used it now use the built-in of the same kind
    tChanged(); renderPromoMeta(); renderTmeta(); renderDp();
  } catch (e) { hdErr(e.message); }
};
[['P', 'portrait', 1080, 1920], ['L', 'landscape', 1920, 1080]].forEach(([k, o, W, H]) => {
  $('bg' + k + 'btn').onclick = () => { if (!tplRO(curT())) $('bg' + k + 'in').click(); };
  $('bg' + k + 'in').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const T = curT(); if (tplRO(T)) return;
    try {
      const blob = await shrinkImg(f, W, H);
      const res = await Save.queue(`tpl:${T.id}`, () => api.setBackground(T.id, o, blob));
      takeTemplate(res, true); tChanged(); renderBgs(); hdErr('');
    } catch (err) { hdErr(err.message); }
  };
  $('bg' + k + 'rm').onclick = async () => {
    const T = curT(); if (tplRO(T)) return;
    try { takeTemplate(await Save.queue(`tpl:${T.id}`, () => api.removeBackground(T.id, o)), true); tChanged(); renderBgs(); } catch (err) { hdErr(err.message); }
  };
});
$('hdHtml').oninput = (e) => { const T = curT(); if (tplRO(T)) return; const base = M.baseOfKind(T.kind); T.html = e.target.value.trim() === DEFAULT_HTML[base].trim() ? '' : e.target.value; saveTemplate(T, { html: 1 }); tChanged(); };
$('hdCss').oninput = (e) => { const T = curT(); if (tplRO(T)) return; T.css = e.target.value; saveTemplate(T, { css: 1 }); tChanged(); };
$('hdTokens').onclick = (e) => { const b = e.target.closest('button'); if (!b || tplRO(curT())) return; const ta = $('hdHtml'), v = '${' + b.dataset.t + '}'; ta.setRangeText(v, ta.selectionStart, ta.selectionEnd, 'end'); ta.focus(); ta.dispatchEvent(new Event('input')); };
$('hdHtml').onkeydown = $('hdCss').onkeydown = (e) => { if (e.key === 'Tab' && !e.target.readOnly) { e.preventDefault(); e.target.setRangeText('  ', e.target.selectionStart, e.target.selectionEnd, 'end'); } };
$('hdReset').onclick = async () => {
  const T = curT(); if (tplRO(T)) return;
  const t = document.querySelector('#hdTabs [aria-selected=true]').dataset.t;
  if (t === 'bg') {
    try {
      for (const o of ['portrait', 'landscape']) if (bgUrl(T, o)) takeTemplate(await Save.queue(`tpl:${T.id}`, () => api.removeBackground(T.id, o)), true);
      renderBgs();
    } catch (err) { hdErr(err.message); }
  } else if (t === 'html') { T.html = ''; $('hdHtml').value = DEFAULT_HTML[M.baseOfKind(T.kind)]; saveTemplate(T, { html: 1 }); }
  else { T.css = ''; $('hdCss').value = ''; saveTemplate(T, { css: 1 }); }
  tChanged();
};

// ───────────────────────── pharmacies ─────────────────────────

function renderStoreSel() {
  // A pharmacy with no Screen device ID is marked: its preview is sample data and Download MP4 is off.
  const noDev = (s) => (String(s.device || '').trim() ? '' : ' · no screen device ID');
  const rows = S.pharmacies.map((s) => { const x = s.id === S.cur.id ? S.cur : s; const type = M.typeOf(S.types, x); return `<option value="${esc(s.id)}">${esc(x.name || M.inType('New pharmacy', type))}${x.storeCode ? ' · ' + esc(x.storeCode) : ''}${type.id === M.PHARMACY ? '' : ' · ' + esc(type.name)}${esc(noDev(x))}</option>`; });
  if (!S.cur.id && !S.cur.isMaster) rows.push(`<option value="">${esc(S.cur.name || say('New pharmacy'))}${S.cur.storeCode ? ' · ' + esc(S.cur.storeCode) : ''} (not saved yet)</option>`);
  // The same list feeds Settings' pharmacy picker and the promotions page's Promo preview drop-down; Promo preview
  // also offers the master template, first.
  if (S.lock) {
    // Pharmacy view: only this pharmacy, and it cannot be changed.
    const one = rows.filter((r, i) => S.pharmacies[i] && S.pharmacies[i].id === S.cur.id).join('');
    $('storeSel').innerHTML = $('pvSel').innerHTML = one;
    $('storeSel').disabled = $('pvSel').disabled = true;
  } else {
    $('storeSel').innerHTML = rows.join('');
    $('pvSel').innerHTML = [...S.types.map((x) => `<option value="${masterId(x.id)}">${esc(masterName(x))}</option>`), ...rows].join('');
  }
  $('storeSel').value = S.cur.id || '';
  $('pvSel').value = S.cur.isMaster ? masterId(M.typeIdOf(S.cur)) : S.cur.id || '';
  $('resetBtn').hidden = S.cur.isMaster || M.typeIdOf(S.cur) !== M.PHARMACY || !sampleFor(S.cur.storeCode);
  $('delBtn').hidden = S.cur.isMaster || S.pharmacies.length < 1 || (S.pharmacies.length < 2 && !!S.cur.id);
  delArm = false; $('delTx').textContent = 'Delete';
}
function detailsError() {
  const msg = !S.cur.name.trim() ? say('Add a pharmacy name.') : say(M.storeCodeError(S.cur.storeCode, S.pharmacies, S.cur.id));
  return msg;
}
function showCodeErr(msg) { $('codeErr').textContent = msg; $('codeErr').hidden = !msg; $('sCode').style.borderColor = msg && /code/i.test(msg) ? 'var(--err)' : ''; }
function syncListRow() {
  const row = S.pharmacies.find((p) => p.id === S.cur.id);
  if (row) Object.assign(row, { businessType: S.cur.businessType, name: S.cur.name, storeCode: S.cur.storeCode, colours: S.cur.colours, logo: S.cur.logo, device: S.cur.device || '', phFields: S.cur.phFields, version: S.cur.version });
}

/** Pharmacy details or branding changed: create the pharmacy once it is valid, or save the change. */
function detailsChanged() {
  ver++; renderJson(); renderDevInfo();
  const er = detailsError();
  showCodeErr(er);
  if (er) return;
  if (!S.cur.id) {
    Save.later('ph:create', 'ph:create', createPharmacy, 700);
    return;
  }
  saveDetails(S.cur);
}

/** Save pharmacy `ph`'s name, store code and colours. */
function saveDetails(ph) {
  const id = ph.id;
  Save.later(`ph:${id}:details`, `ph:${id}`, async () => {
    try {
      // With the device go the values Personalisation Hub supplies for it (phFields) and the hand-set tokens left
      // once PH's are taken; the config API keeps PH's values whatever is sent (validate.js lockPhFields).
      const res = await api.updatePharmacy(id, { name: ph.name, storeCode: ph.storeCode, colours: ph.colours, device: ph.device || '', phFields: ph.device ? ph.phFields || [] : [], tokens: ph.tokens || {} }, ph.version);
      ph.version = res.version;
      // The server's word on what it kept: PH's name and store code on a pharmacy with a verified device.
      if (ph.device && Array.isArray(res.phFields)) { ph.phFields = res.phFields; ph.name = res.name; ph.storeCode = res.storeCode; }
      if (S.cur === ph) { syncListRow(); renderStoreSel(); applyLocks(); }
    } catch (e) {
      if (e.code === 'duplicate-store-code' || e.status === 400) { if (S.cur === ph) showCodeErr(e.message); return; }
      throw e;
    }
  });
}

// ───────────────────────── Screen device ID ─────────────────────────
// Settings → Pharmacy details, first field. Entering an ID (paste, Enter, or leaving the field; Check reads it again)
// reads the device's store data through the PH API proxy (GET /api/device/{id}/campaign_data, the route the screen
// uses, with the proxy's own cache in front of PH) and gives every preview of this pharmacy that store's own data
// (liveFor). The ID is saved only once Personalisation Hub confirms its store is this pharmacy's: never for a
// malformed or unknown ID, a device of another store, or while PH cannot answer. Once it is verified, every value PH
// supplies is managed there (M.applyPh, phFields): the name and store code take PH's, a hand-set value for a token
// PH fills is dropped, and the inputs for them leave Settings (applyLocks); PH's values show as read-only text under
// the field. A value PH has none for (no logo_url, say) stays editable. Clearing the ID brings every input back.
// Opening hours, suburb and logo are never copied into the pharmacy: the preview reads them live, as the screen
// does. Read when a pharmacy is picked and on Check; nothing polls.

const LIVE = new Map(); // device ID -> {data, readAt}: the last store data read for it (kept through an outage)
const devState = new WeakMap(); // pharmacy record -> {state, typed, error, filled}
const devUi = (ph) => { let u = devState.get(ph); if (!u) devState.set(ph, (u = { state: 'idle', typed: null, error: null, filled: [] })); return u; };
const inflight = new Map();
let devSeq = 0;

/** The live store data the preview uses for `ph`: its device's last read, when that store is this pharmacy's. */
function liveFor(ph) {
  if (!ph || ph.isMaster || !ph.device) return null;
  const e = LIVE.get(ph.device);
  if (!e) return null;
  const code = M.normStoreCode(e.data && e.data.store_location && e.data.store_location.store_code);
  return code && code === M.normStoreCode(ph.storeCode) ? e : null;
}

/** One read of a device's store data at a time. -> {ok: true, entry} | {ok: false, err} */
function readDevice(id) {
  if (inflight.has(id)) return inflight.get(id);
  const p = api.campaignData(id).then((r) => {
    if (!r || !r.data || !r.data.store_location) throw Object.assign(new Error('No store data'), { status: 502, code: 'UPSTREAM_UNAVAILABLE' });
    const entry = { data: r.data, readAt: Date.parse(r.meta && r.meta.fetchedAt) || Date.now() };
    LIVE.set(id, entry);
    return { ok: true, entry };
  }, (err) => {
    if (err && (err.code === 'DEVICE_NOT_FOUND' || err.code === 'INVALID_DEVICE_ID')) LIVE.delete(id);
    return { ok: false, err };
  }).finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

function liveChanged() { ver++; lastKey = ''; drawStorePage(); renderDevInfo(); renderTokens(); renderPill(); applyLocks(); renderLogo(); }

/** Read the saved device's store data again (a pharmacy picked, or Check). */
async function refreshLive(ph) {
  const ui = devUi(ph);
  ui.typed = null;
  if (!ph || ph.isMaster || !ph.device) { ui.state = 'idle'; ui.error = null; if (S.cur === ph) liveChanged(); return; }
  const id = ph.device;
  ui.state = 'checking'; ui.error = null;
  if (S.cur === ph) renderDevInfo();
  const r = await readDevice(id);
  if (ph.device !== id || ui.typed) return;
  ui.state = r.ok ? 'ok' : 'error';
  ui.error = r.ok ? null : M.lookupError(r.err, { readAt: LIVE.has(id) ? LIVE.get(id).readAt : null });
  // A pharmacy whose device was verified before PH's values were managed takes them now (the config API accepts
  // its phFields once, then keeps them).
  if (r.ok && ph.id && !S.lock && !Array.isArray(ph.phFields) && !M.fillPlan(ph, r.entry.data, S.pharmacies).refusal) {
    M.applyPh(ph, r.entry.data);
    if (S.cur === ph) { $('sName').value = ph.name; $('sCode').value = ph.storeCode; renderStoreSel(); }
    saveDetails(ph);
  }
  if (S.cur === ph) liveChanged();
}

/** The ID in the field was entered: check it with Personalisation Hub, fill in, and save it if it is this store's. */
async function commitDevice() {
  if (S.lock || !S.cur || S.cur.isMaster) return;
  const ph = S.cur, ui = devUi(ph), id = $('sDev').value.trim();
  if (ui.state === 'checking' && (ui.typed || ph.device) === id) return; // Enter, then leaving the field
  if (id === (ph.device || '')) { if (id) refreshLive(ph); return; }
  const seq = ++devSeq;
  if (!id) {
    // Cleared: saved at once. The preview goes back to sample data and Download MP4 is off.
    ph.device = ''; ph.phFields = undefined; ui.state = 'idle'; ui.typed = null; ui.error = null; ui.filled = [];
    renderStoreSel(); renderDl(); detailsChanged(); liveChanged();
    return;
  }
  ui.typed = id; ui.filled = [];
  const bad = M.deviceIdError(id);
  if (bad) { ui.state = 'error'; ui.error = { kind: 'invalid', message: bad }; renderDevInfo(); return; }
  ui.state = 'checking'; ui.error = null; renderDevInfo();
  const r = await readDevice(id);
  // A slow answer for an ID the field no longer holds (or another pharmacy now picked) is dropped.
  if (seq !== devSeq || S.cur !== ph || $('sDev').value.trim() !== id) return;
  if (!r.ok) {
    const e = M.lookupError(r.err);
    ui.state = e.kind === 'down' || e.kind === 'not-set-up' ? 'held' : 'error';
    ui.error = e;
    renderDevInfo();
    return;
  }
  const plan = M.fillPlan(ph, r.entry.data, S.pharmacies);
  if (plan.refusal) { ui.state = 'refused'; ui.error = { kind: 'wrong-store', message: plan.refusal }; renderDevInfo(); return; }
  // Verified: PH's name and store code are taken, with every other value it supplies (M.applyPh).
  ui.filled = M.applyFill(ph, plan);
  M.applyPh(ph, r.entry.data);
  ph.device = id; ui.typed = null; ui.state = 'ok'; ui.error = null;
  $('sName').value = ph.name; $('sCode').value = ph.storeCode;
  renderStoreSel(); renderDl(); detailsChanged(); liveChanged();
}

const STATE_TEXT = { checking: 'Reading the store details from Personalisation Hub…' };
function renderDevInfo() {
  const ph = S.cur, box = $('sDevInfo');
  if (!ph || ph.isMaster) { box.innerHTML = ''; return; }
  const ui = devUi(ph), out = [];
  const alert = (kind, icon, html, btn = '') => `<div class="inh-alert ${kind}" data-dev="${kind}"><span class="ms">${icon}</span><span>${html}</span>${btn}</div>`;
  const entry = ph.device && !ui.typed ? LIVE.get(ph.device) : null;
  const plan = entry ? M.fillPlan(ph, entry.data, S.pharmacies) : null;
  $('sDev').setAttribute('aria-invalid', String(!!ui.typed && ['error', 'refused'].includes(ui.state)));
  if (ui.state === 'checking') out.push(`<span class="hint" data-dev="checking"><span class="ms" style="font-size:16px">sync</span> ${STATE_TEXT.checking}</span>`);
  else if (ui.typed && ui.error) {
    const held = ui.state === 'held';
    const tail = held ? ' Not saved yet: the device ID is saved once Personalisation Hub confirms which store it belongs to.' : ' The device ID was not saved.';
    out.push(alert(held ? 'warn' : 'err', held ? 'cloud_off' : 'error', `${esc(say(ui.error.message))}${tail}`, held ? '<button type="button" class="text" data-dev-retry>Check again</button>' : ''));
  } else if (!ph.device) {
    out.push(alert('warn', 'info', 'No screen device ID yet. Until one is added, the preview shows sample data and Download MP4 is off.'));
  } else if (plan && plan.refusal) {
    out.push(alert('err', 'error', esc(say(plan.refusal.replace(/\.$/, ''))) + '. The preview shows sample data until the device ID or the store code is corrected.'));
  } else if (ui.error) {
    out.push(alert(ui.error.kind === 'down' ? 'warn' : 'err', ui.error.kind === 'down' ? 'cloud_off' : 'error', esc(say(ui.error.message)), '<button type="button" class="text" data-dev-retry>Check again</button>'));
  }
  const managed = M.phManaged(ph);
  if (managed.size && !ui.typed && ui.state !== 'checking') {
    // The values Personalisation Hub supplies, as plain read-only text next to the device ID: which pharmacy was
    // matched and what its tokens resolve to. With no read yet (PH down), the saved name and store code.
    const line = entry ? M.phLine(entry.data) : [ph.name, ph.storeCode].filter(Boolean).join(' · ');
    out.unshift(`<p class="devsum" data-dev="managed"><span class="ms">verified</span><span id="sDevSum">${esc(line)}</span><span class="ms help" title="Managed in Personalisation Hub for this screen device ID, so they cannot be changed here. Clear the device ID to edit them here again.">info</span></p>`);
  }
  if (entry && plan && !plan.refusal && ui.state !== 'checking') {
    const s = plan.summary, stale = !!(ui.error && ui.error.kind === 'down');
    const tag = (t) => `<span class="devfill">${t}</span>`;
    // Each value PH supplies says which token it fills (the name is ${StoreName}).
    const tok = (field, name = field) => (managed.has(field) ? tag(`\${${name}}`) : '');
    const rows = [
      ['Store name', esc(s.name || '–') + tok('name', 'StoreName')],
      ['Store code', esc(s.code || '–') + tok('StoreCode')],
      ['Address', esc(s.address || '–')],
      ['Suburb', esc(s.suburb || '–') + tok('Suburb')],
      ['State', esc(s.state || '–') + tok('State')],
      ['Postcode', esc(s.postcode || '–')],
      ['Phone', esc(s.phone || '–') + tok('Phone')],
      ['Timezone', esc(s.timezone || '–')],
      ['Today', esc(s.today || 'No opening hours in Personalisation Hub')],
      ['Logo', s.logo ? `<img class="devlogo" src="${esc(s.logo)}" alt="">${tag('shown on screens')}` : `None in Personalisation Hub, so screens show the logo uploaded under Branding${ph.logo ? '' : ' (none yet)'}`],
    ];
    out.push(`<div class="devcard" data-dev="live"><div class="devcard-h"><span class="dot" style="background:var(--${stale ? 'warn' : 'ok'})"></span><b>${stale ? 'Last read from Personalisation Hub' : 'Live from Personalisation Hub'}</b><span>· read ${esc(M.readAtText(entry.readAt))}</span></div>`
      + `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd data-f="${k}">${v}</dd>`).join('')}</dl>`
      + '</div>');
  }
  box.innerHTML = out.join('');
  box.querySelectorAll('[data-dev-retry]').forEach((b) => { b.onclick = () => (ui.typed ? commitDevice() : refreshLive(ph)); });
  applyLocks();
}

/** Settings without an input for any value Personalisation Hub supplies (M.phManaged): the pharmacy name and store
 *  code, the tokens it fills, and the logo upload. Everything comes back when the device ID is cleared. */
function applyLocks() {
  const ph = S.cur, managed = M.phManaged(ph);
  const name = managed.has('name'), code = managed.has('storeCode');
  $('sName').closest('label').hidden = name;
  $('sCode').closest('label').hidden = code;
  $('sName').closest('.grid2').hidden = name && code;
  const logo = managed.has('logo');
  $('logoBtn').hidden = logo;
  if (logo) $('logoRm').hidden = true;
  $('logoPh').hidden = !logo;
  const inputs = [...$('tokList').querySelectorAll('input[data-token]')];
  for (const e of inputs) e.closest('label').hidden = managed.has(e.dataset.token);
  // Every token the pharmacy uses comes from Personalisation Hub: the card says so rather than standing empty.
  const allPh = inputs.length > 0 && inputs.every((e) => managed.has(e.dataset.token));
  $('tokEmpty').textContent = allPh ? say('Every token this pharmacy uses comes from Personalisation Hub.') : 'No promotion or template uses a token yet.';
  $('tokEmpty').hidden = !allPh && inputs.length > 0;
}
$('sDev').addEventListener('input', (e) => {
  if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') { commitDevice(); return; }
  const ui = devUi(S.cur);
  if (ui.typed && ui.state !== 'checking') { ui.typed = null; ui.error = null; ui.state = 'idle'; renderDevInfo(); } // typing again clears the last message
});
$('sDev').addEventListener('change', () => commitDevice());
$('sDev').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commitDevice(); } });
$('sDevCheck').onclick = () => { if (S.cur && $('sDev').value.trim() !== (S.cur.device || '')) commitDevice(); else if (S.cur) refreshLive(S.cur); };

// ───────────────────────── Download MP4 ─────────────────────────
// Under the preview, at the end of the Play/Pause row: an MP4 of the promotion on the preview, for the selected
// pharmacy and orientation, in the Android 12 signage format (config-api/src/video/). Made on the server from the
// real screen page with the pharmacy's screen device ID, so it shows the store's own name and opening hours, not the
// sample hours. It uses what is saved: waiting edits are saved first, and nothing is made if a save failed.

let dlBusy = false, dlKey = '';
function dlBlocked() {
  if (!S.cur || S.cur.isMaster || !S.cur.id) return say('Pick a pharmacy to download its video.');
  if (ownOpen() && !own.saved) return 'Save this local promo first to download its video.';
  if (!String(S.cur.device || '').trim()) return say("Add this pharmacy's screen device ID in Settings to download its video.");
  return '';
}
function renderDl() {
  const why = dlBlocked();
  const tip = dlBusy ? 'Preparing video…' : why || `Download this ${ownOpen() ? 'local promo' : 'promotion'} as an MP4 (${orient}) for ${S.cur.name}. It uses the saved version.`;
  const key = [dlBusy, tip].join('|');
  if (key === dlKey) return;
  dlKey = key;
  const b = $('dlBtn');
  b.setAttribute('aria-disabled', String(!!why || dlBusy));
  b.setAttribute('aria-busy', String(dlBusy));
  b.title = tip;
  $('dlIc').textContent = dlBusy ? 'hourglass_top' : 'download';
  $('dlTx').textContent = dlBusy ? 'Preparing video…' : 'Download MP4';
}
function dlMsg(text, { err = false, link = null } = {}) {
  const m = $('dlMsg');
  m.hidden = !text;
  m.classList.toggle('err', err);
  m.textContent = text || '';
  if (link) {
    const a = document.createElement('a');
    a.href = link.url; a.download = link.fileName; a.textContent = link.fileName; a.rel = 'noopener';
    m.append(' ', a);
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// How long the editor waits for a video: the server's render lease (config-api/src/video/jobs.js LEASE_MS), after
// which the job reads as failed anyway. A poll the server refuses (4xx: signed out, no such video) stops at once;
// a network or server error is tried again, but not more than DL_POLL_ERRORS times in a row.
const DL_WAIT_MS = 20 * 60 * 1000, DL_POLL_MS = 1500, DL_POLL_ERRORS = 8;
function pollError(e) {
  if (e && e.status === 401) return 'Your sign-in has ended, so the video could not be fetched. Sign in again and try again.';
  if (e && e.status >= 400 && e.status < 500) return e.message || 'The video could not be fetched. Try again.';
  return null;
}
async function downloadMp4() {
  if (dlBusy || dlBlocked()) return;
  const ph = S.cur, p = promo(), orientation = orient;
  const body = { pharmacyId: ph.id, orientation, ...(ownOpen() ? { templateId: own.saved.id } : { promotionId: p.id }) };
  dlBusy = true; renderDl();
  try {
    if (Save.pending()) { dlMsg('Saving your changes first…'); await Save.flush(); }
    if (Save.failed()) throw new Error('Your latest change is not saved, so no video was made. Reload the page and try again.');
    dlMsg('Preparing video…');
    let job = await api.startVideo(body);
    const until = Date.now() + DL_WAIT_MS;
    for (let errors = 0; job.status === 'queued' || job.status === 'rendering';) {
      if (Date.now() > until) throw new Error('The video took too long and was stopped. Try again.');
      await pause(DL_POLL_MS);
      try {
        job = await api.getVideo(job.id); errors = 0;
      } catch (e) {
        const msg = pollError(e);
        if (msg) throw new Error(msg);
        if (++errors >= DL_POLL_ERRORS) throw new Error('The connection to the server was lost while the video was being made. Try again.');
        continue;
      }
      dlMsg(job.status === 'rendering' ? `Preparing video… ${Math.round((job.progress || 0) * 100)}%` : 'Preparing video…');
    }
    if (job.status !== 'done' || !job.url) throw new Error(job.error || 'The video could not be made. Try again.');
    const a = document.createElement('a');
    a.href = job.url; a.download = job.fileName; a.rel = 'noopener';
    document.body.append(a); a.click(); a.remove();
    dlMsg('Downloaded:', { link: { url: job.url, fileName: job.fileName } });
  } catch (e) {
    dlMsg((e && e.message) || 'The video could not be made. Try again.', { err: true });
  } finally {
    dlBusy = false; renderDl();
  }
}
$('dlBtn').onclick = downloadMp4;

// A new pharmacy is created once its name and store code are valid. The editor stays live while the create is
// in flight, so the create posts a copy of the draft and, when it resolves, saves whatever was edited in the
// meantime (details, and each promotion's content) on the new pharmacy's own chain. Those saves are queued
// before the create's own write finishes, so the status pill reads "Saving…" until they land.
async function createPharmacy() {
  const draft = S.cur;
  if (draft.id || detailsError()) return;
  const sent = M.clone({ businessType: M.typeIdOf(draft), storeCode: draft.storeCode, name: draft.name, colours: draft.colours, content: draft.content || {}, ...(draft.device ? { device: draft.device, phFields: draft.phFields || [] } : {}), ...(draft.tokens ? { tokens: draft.tokens } : {}) });
  try {
    const rec = await api.createPharmacy(sent);
    draft.id = rec.id; draft.version = rec.version; if (draft.device) draft.phFields = rec.phFields || [];
    S.pharmacies.push({ ...rec, content: undefined });
    if (S.cur === draft) { pref.set('pharmacy', rec.id); renderStoreSel(); renderLogo(); renderTokens(); renderOwnTemplates(); lastKey = ''; }
    saveEditsMadeDuring(draft, sent);
  } catch (e) {
    if (e.code === 'duplicate-store-code' || e.status === 400) { showCodeErr(e.message); return; }
    throw e;
  }
}

/** Save what changed on `ph` since `sent` was posted (see createPharmacy). */
function saveEditsMadeDuring(ph, sent) {
  const edits = M.editsSince(sent, ph);
  if (M.typeIdOf(ph) !== M.typeIdOf(sent)) saveType(ph, M.typeIdOf(ph), { confirmServices: true }).catch(Save.fail);
  if (edits.details) saveDetails(ph);
  for (const promotionId of edits.content) saveContent(ph, promotionId);
}

function bindVal(id, get, set) { const e = $(id); e.value = get() ?? ''; e.oninput = () => { set(e.value); detailsChanged(); }; }
function loadStore() {
  const s = S.cur;
  if (own) own.reset();
  showMasterChrome(!!s.isMaster);
  renderType();
  bindVal('sName', () => s.name, (v) => { s.name = v; renderStoreSel(); });
  $('sCode').readOnly = !!S.lock;
  bindVal('sCode', () => s.storeCode, (v) => { if (S.lock) return; s.storeCode = M.normStoreCode(v); $('sCode').value = s.storeCode; renderStoreSel(); });
  $('sDev').value = s.device || '';
  $('sDev').readOnly = !!S.lock; $('sDevCheck').disabled = !!S.lock;
  if (!s.isMaster) refreshLive(s);
  bindVal('cP', () => s.colours.primary, (v) => { s.colours.primary = v.toLowerCase(); renderLogo(); renderDp(); });
  bindVal('cA', () => s.colours.accent, (v) => { s.colours.accent = v.toLowerCase(); });
  showCodeErr(s.id ? '' : detailsError());
  $('logoIn').value = ''; $('logoErr').hidden = true;
  renderLogo(); renderTokens(); renderDp(); renderUrl(); renderJson(); renderRestore();
  renderOwnTemplates();
  dlMsg(''); renderDl();
  scene = 0; elapsed = 0; lastKey = '';
}
// Tokens set by hand: every token this pharmacy's promotions and templates use (master template included), each
// with a value that, when set, shows on its screens instead of the store's data.
function renderTokens() {
  const s = S.cur, list = M.usedTokens(s, S.promotions, S.templates);
  $('tokEmpty').hidden = list.length > 0;
  $('tokList').innerHTML = list.map((t) => {
    // A token Personalisation Hub fills for a verified device has no input (applyLocks hides it).
    const live = t.name === 'Suburb' && liveFor(s), sub = live ? M.storeSummary(live.data).suburb : '';
    const ph = sub ? `${sub} (from Personalisation Hub)` : t.data ? M.TOKEN_SOURCES[t.name] : 'Not set, shows nothing';
    const used = t.promotions.length ? `Used in ${t.promotions.join(', ')}` : 'Not used by any promotion';
    return `<label class="f"><span>\${${esc(t.name)}}</span><input data-token="${esc(t.name)}" value="${esc(t.value)}" placeholder="${esc(ph)}" maxlength="200" autocomplete="off"${s.id ? '' : ` disabled title="${say('Add the pharmacy name and store code first')}"`}><span class="hint">${esc(used)}</span></label>`;
  }).join('');
  for (const e of $('tokList').querySelectorAll('input[data-token]')) e.oninput = () => {
    if (M.phManaged(s).has(e.dataset.token)) return;
    s.tokens = M.setToken(s, e.dataset.token, e.value);
    ver++; lastKey = ''; renderJson(); saveTokens(s);
  };
  applyLocks();
}
/** Save pharmacy `ph`'s hand-set token values. */
function saveTokens(ph) {
  const id = ph.id; if (!id) return;
  Save.later(`ph:${id}:tokens`, `ph:${id}`, async () => {
    const res = await api.updatePharmacy(id, { tokens: ph.tokens || {} }, ph.version);
    ph.version = res.version;
    if (S.cur === ph) syncListRow();
  });
}
function renderLogo() {
  // A logo from Personalisation Hub (a verified device's logo_url) is the one screens show, and has no upload.
  const live = M.phManaged(S.cur).has('logo') && liveFor(S.cur), phLogo = live ? M.storeSummary(live.data).logo : null;
  const s = S.cur, url = phLogo || (s.logo && s.logo.url);
  $('logoPrev').innerHTML = url ? `<img src="${esc(url)}" alt="">` : '<span class="hint" style="color:#fff">No logo</span>';
  $('logoPrev').style.background = s.colours.primary;
  $('logoRm').hidden = !url; $('logoBtnTx').textContent = url ? 'Replace logo' : 'Upload logo';
  $('logoBtn').disabled = !s.id; $('logoBtn').title = s.id ? '' : say('Add the pharmacy name and store code first');
  applyLocks();
}
function logoErr(m) { $('logoErr').textContent = m || ''; $('logoErr').hidden = !m; }
$('logoBtn').onclick = () => $('logoIn').click();
$('logoRm').onclick = async () => {
  const id = S.cur.id;
  try {
    const res = await Save.queue(`ph:${id}`, () => api.removeLogo(id));
    if (S.cur.id === id) { S.cur.logo = null; S.cur.version = res.version; syncListRow(); renderLogo(); ver++; renderJson(); }
  } catch (e) { logoErr(e.message); }
};
$('logoIn').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (f.type !== 'image/png') { logoErr('Upload a transparent PNG.'); return; }
  const id = S.cur.id;
  try {
    const res = await Save.queue(`ph:${id}`, () => api.setLogo(id, f));
    if (S.cur.id === id) { S.cur.logo = res.logo; S.cur.version = res.version; syncListRow(); renderLogo(); logoErr(''); ver++; renderJson(); }
  } catch (err) { logoErr(err.message); }
};

async function selectPharmacy(id) {
  await Save.flush();
  const rec = await api.getPharmacy(id);
  S.cur = { ...rec, content: rec.content || {} };
  S.note = null;
  if (!S.lock) pref.set('pharmacy', id); // the pharmacy view never changes the admin view's remembered pharmacy
  renderStoreSel(); loadStore();
}
function newDraft(businessType = M.PHARMACY) {
  // A new pharmacy starts with each promotion's master template and inherits every section of it.
  return { id: null, businessType, storeCode: '', name: '', colours: { primary: '#0f1050', accent: '#5ee6b0' }, logo: null, content: M.newPharmacyContent(S.promotions, S.templates, { businessType }) };
}
// ───────────────────────── Business type (REQUIREMENTS.md item 45) ─────────────────────────
// It decides which master template and which library services the location gets. An administrator sets it in Settings →
// the location's details (#sType), a location for itself on its own page, beside Morning and Afternoon (#stType): one
// value. On a saved location the server says when services of the old type are on its screens (409 services-in-use); the
// change is then sent again only once the person confirms it. The location's own content is kept.

/** The drop-downs, and the page's wording in the location's words ([data-say]: text and title written for a pharmacy). */
function renderType() {
  for (const sel of [$('sType'), $('stType')]) {
    sel.innerHTML = S.types.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    sel.value = M.typeIdOf(S.cur);
  }
  for (const el of document.querySelectorAll('[data-say]')) {
    const src = el._say || (el._say = { text: el.childElementCount ? null : el.textContent, title: el.title });
    if (src.text !== null) el.textContent = say(src.text, { label: true });
    if (src.title) el.title = say(src.title, { label: true });
  }
}
/** Save business type `type` for `ph`, and reload it with the content it now plays. */
async function saveType(ph, type, extra = {}) {
  const res = await Save.queue(`ph:${ph.id}`, () => api.updatePharmacy(ph.id, { businessType: type, ...extra }, ph.version));
  ph.version = res.version;
  const row = S.pharmacies.find((x) => x.id === ph.id);
  if (row) Object.assign(row, { businessType: res.businessType, version: res.version });
  if (S.cur === ph) await selectPharmacy(ph.id);
}
/** Ask before the business type, or what goes with it, changes. Resolves true to go ahead. */
function ask(title, lines, ok) {
  const dlg = $('typeDlg');
  $('typeTitle').textContent = title;
  $('typeTx').innerHTML = lines.map((x) => `<span>${esc(x)}</span>`).join('');
  $('typeOk').textContent = ok;
  return new Promise((resolve) => {
    dlg.returnValue = '';
    dlg.onclose = () => resolve(dlg.returnValue === 'ok');
    $('typeCancel').onclick = () => dlg.close('cancel');
    $('typeOk').onclick = () => dlg.close('ok');
    dlg.showModal();
    $('typeCancel').focus();
  });
}
/** Services of the old type stay on, or leave, the location's screens. */
const confirmType = (ph, from, to, used) => ask(`Change ${ph.name} to ${to.name}?`, [
  `${from.name} services are in use in ${used.promotions.join(', ')}: ${used.services.join(', ')}.`,
  S.lock ? `What you changed yourself is kept, so check it afterwards. The rest switches to the ${to.name} HQ default.`
    : `Content managed separately here is kept, so check it afterwards. Sections inherited from master switch to the ${to.name} master template.`,
], 'Change type');

let typeBusy = false; // a change is being asked about or saved: the store's page is not read again meanwhile
async function changeType(sel) {
  if (typeBusy || !S.cur || S.cur.isMaster) return;
  let ph = S.cur;
  const next = sel.value, to = M.typeOf(S.types, { businessType: next });
  if (next === M.typeIdOf(ph)) return;
  typeBusy = true;
  try {
    if (!(await ownLeave())) return;
    if (!ph.id) {
      // Not saved yet: start again from the new type's master template, keeping the details already typed.
      const start = newDraft(next);
      Object.assign(ph, { businessType: next, content: start.content, detached: start.detached, _syn: {} });
      ver++; renderStoreSel(); loadStore(); detailsChanged();
      return;
    }
    sel.disabled = true;
    await Save.flush();
    if (ph.unsaved && ph.unsaved.size) {
      const names = S.promotions.filter((p) => ph.unsaved.has(p.id)).map((p) => p.name).join(' and ');
      if (!(await ask('Discard your changes?', [`Your last changes to ${names} could not be saved. Changing the business type discards them.`], 'Discard'))) return;
      await selectPharmacy(ph.id);
      ph = S.cur;
    }
    if (S.lock) Save.clear(); // nothing is unsaved here now: an error from before is over
    try { await saveType(ph, next); } catch (err) {
      if (err.code !== 'services-in-use') throw err;
      if (await confirmType(ph, kind(), to, err.details)) await saveType(ph, next, { confirmServices: true });
    }
  } catch (err) { Save.fail(err); } finally {
    typeBusy = false;
    sel.disabled = false;
    renderType(); renderStoreSel(); drawStorePage();
    if (document.activeElement === document.body) sel.focus(); // disabled, it lost the focus
  }
}
$('sType').onchange = () => { if (!S.lock) changeType($('sType')); };
$('stType').onchange = () => changeType($('stType'));

let delArm = false;
$('storeSel').onchange = $('pvSel').onchange = async (e) => {
  if (S.lock) return;
  if (!(await ownLeave())) { renderStoreSel(); return; }
  if (isMasterId(e.target.value)) selectMaster(e.target.value).catch(Save.fail); else if (e.target.value) selectPharmacy(e.target.value).catch(Save.fail);
};
// Adding a pharmacy, and its details and branding, live in Settings.
$('addBtn').onclick = async () => {
  if (S.lock || !(await ownLeave())) return;
  await Save.flush();
  S.cur = newDraft(); renderStoreSel(); loadStore();
  if ($('settingsView').hidden) $('setBtn').click();
  $('sDev').focus(); // a new pharmacy can start from its Screen device ID alone: the rest fills in
};
$('delBtn').onclick = async () => {
  if (S.lock) return;
  if (!delArm) { delArm = true; $('delTx').textContent = 'Click again to delete'; setTimeout(() => { delArm = false; $('delTx').textContent = 'Delete'; }, 4000); return; }
  if (!(await ownLeave())) return;
  await Save.flush();
  const s = S.cur;
  try {
    if (s.id) await Save.queue(`ph:${s.id}`, () => api.deletePharmacy(s.id, s.version));
    S.pharmacies = S.pharmacies.filter((p) => p.id !== s.id);
    if (S.pharmacies.length) await selectPharmacy(S.pharmacies[0].id);
    else { S.cur = newDraft(); renderStoreSel(); loadStore(); }
  } catch (e) { Save.fail(e); }
};

// Reset: put a launch pharmacy back to its sample (seed) content, when this deployment serves the seed fixtures.
const sampleFor = (code) => (S.sample && code ? S.sample.find((p) => p.storeCode === code) : null);
async function loadSample() {
  try {
    const r = await fetch(new URL('../seed/fixtures/pharmacies.json', location.href), { cache: 'no-store' });
    if (r.ok) S.sample = (await r.json()).pharmacies || null;
  } catch { S.sample = null; }
}
$('resetBtn').onclick = async () => {
  const s = S.cur, o = sampleFor(s.storeCode); if (!o || !s.id || S.lock) return;
  if (!(await ownLeave())) return;
  await Save.flush();
  const contentNext = { ...(s.content || {}) };
  for (const p of S.promotions) if (o.content && o.content[p.promoId]) contentNext[p.id] = JSON.parse(JSON.stringify(o.content[p.promoId]));
  try {
    await Save.queue(`ph:${s.id}`, async () => {
      const res = await api.updatePharmacy(s.id, { name: o.name, colours: o.colours, content: contentNext }, s.version);
      s.version = res.version;
      if (o.logo && o.logo.file) {
        const b64 = (await (await fetch(new URL(`../seed/fixtures/${o.logo.file}`, location.href))).text()).replace(/\s+/g, '');
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        await api.setLogo(s.id, new Blob([bytes], { type: o.logo.contentType }));
      }
    });
    await selectPharmacy(s.id);
    const row = S.pharmacies.find((p) => p.id === s.id); if (row) Object.assign(row, { name: S.cur.name }); renderStoreSel();
  } catch (e) { Save.fail(e); }
};

// ───────────────────────── settings ─────────────────────────

$('setBtn').onclick = () => {
  const on = $('settingsView').hidden;
  $('settingsView').hidden = !on; $('contentView').hidden = on; $('toolbar').classList.toggle('inSettings', on);
  $('setBtn').setAttribute('aria-pressed', on); $('setTx').textContent = on ? 'Back to editing' : 'Settings';
  $('setBtn').firstChild.textContent = on ? 'arrow_back' : 'settings';
  if (on) { if (!S.lock) { loadPhApi(); loadTxApi(); } if (!S.cur.isMaster) renderTokens(); }
  // Settings works on pharmacies, never the master template: show the first pharmacy there.
  if (on && S.cur && S.cur.isMaster && S.pharmacies[0]) selectPharmacy(S.pharmacies[0].id).catch(Save.fail);
};

function apiErr(m) { $('apiErr').textContent = m || ''; $('apiErr').hidden = !m; }
function renderApi({ clearToken = false } = {}) {
  const a = S.phApi; if (!a) return;
  if (document.activeElement !== $('apiBase')) $('apiBase').value = (a.baseUrls || []).join(', ');
  if (clearToken) $('apiTok').value = '';
  const t = a.token || {};
  $('apiTok').placeholder = t.set ? 'Paste a new token to replace it' : 'Paste token';
  $('apiState').innerHTML = t.set ? `<span class="dot" style="background:var(--ok)"></span>Token saved, encrypted · ••••${esc(t.last4)}` : '<span class="dot" style="background:var(--warn)"></span>No token saved';
  $('apiRm').hidden = !t.set;
  $('apiSave').lastChild.textContent = t.set ? 'Replace token' : 'Save token';
}
async function loadPhApi() {
  try { S.phApi = await api.getPhApi(); renderApi({ clearToken: true }); apiErr(''); } catch (e) { apiErr(e.message); }
}
const baseUrls = () => $('apiBase').value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
$('apiBase').onchange = async () => {
  if (S.lock) return;
  const list = baseUrls(); if (!list.length) { apiErr('Add the API base URL, starting with https://.'); return; }
  try { S.phApi = await Save.queue('phapi', () => api.savePhApi({ baseUrls: list })); renderApi(); apiErr(''); } catch (e) { apiErr(e.message); }
};
$('apiSave').onclick = async () => {
  if (S.lock) return;
  const t = $('apiTok').value.trim(), list = baseUrls();
  if (!list.length || !list.every((u) => /^https:\/\/[^\s/]+/.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)/.test(u))) { apiErr('Add the API base URL, starting with https://.'); return; }
  if (!t) { apiErr('Paste the full API token.'); return; }
  try {
    S.phApi = await Save.queue('phapi', () => api.savePhApi({ baseUrls: list, token: t }));
    $('apiTok').value = ''; renderApi({ clearToken: true }); apiErr('');
  } catch (e) { $('apiTok').value = ''; apiErr(e.message); }
};
$('apiRm').onclick = async () => {
  if (S.lock) return;
  try { S.phApi = await Save.queue('phapi', () => api.removePhApiToken()); renderApi({ clearToken: true }); apiErr(''); } catch (e) { apiErr(e.message); }
};

// ── Transaction API (config-api/src/transaction-api.js), administrators only ──
// Sales are no longer logged here. The section shows only while sales logged before that still wait to be sent, so an
// administrator can fix the address or token; it goes away once every one is sent or recorded as failed. The token is
// write-only: the server answers only whether one is saved and its last 4 characters.
function txErr(m) { $('txErr').textContent = m || ''; $('txErr').hidden = !m; }
function txMsg(m, ok = false) { $('txMsg').textContent = m || ''; $('txMsg').hidden = !m; $('txMsg').classList.toggle('ok', !!ok); }
function renderTx({ clearToken = false } = {}) {
  const a = S.txApi; if (!a) return;
  $('txApiCard').hidden = !a.pending;
  if (document.activeElement !== $('txBase')) $('txBase').value = a.baseUrl || '';
  if (clearToken) $('txTok').value = '';
  const t = a.token || {};
  $('txTok').placeholder = t.set ? 'Paste a new token to replace it' : 'Paste token';
  $('txState').innerHTML = t.set ? `<span class="dot" style="background:var(--ok)"></span>Token saved, encrypted · ••••${esc(t.last4)}` : '<span class="dot" style="background:var(--warn)"></span>No token saved: these sales cannot be sent';
  $('txRm').hidden = !t.set;
  $('txSave').lastChild.textContent = t.set ? 'Replace token' : 'Save token';
  const n = a.pending || 0;
  $('txPending').textContent = `${n} sale${n === 1 ? '' : 's'} waiting to be sent.`;
  $('txSend').hidden = !t.set;
}
async function loadTxApi() {
  try { S.txApi = await api.getTransactionApi(); renderTx({ clearToken: true }); txErr(''); } catch (e) { txErr(e.message); }
}
/** A refused write: when the last waiting sale was settled meanwhile (410), the section goes away. */
function txFail(e) { if (e.status === 410) loadTxApi(); else txErr(e.message); }
const txBase = () => $('txBase').value.trim();
const txBaseOk = (u) => /^https:\/\/[^\s/]+/.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)/.test(u);
$('txBase').onchange = async () => {
  if (S.lock) return;
  const u = txBase(); if (!txBaseOk(u)) { txErr('Add the Transaction API address, starting with https://.'); return; }
  try { S.txApi = await Save.queue('txapi', () => api.saveTransactionApi({ baseUrl: u })); renderTx(); txErr(''); txMsg(''); } catch (e) { txFail(e); }
};
$('txSave').onclick = async () => {
  if (S.lock) return;
  const t = $('txTok').value.trim(), u = txBase();
  if (!txBaseOk(u)) { txErr('Add the Transaction API address, starting with https://.'); return; }
  if (!t) { txErr('Paste the full Transaction Ingest token.'); return; }
  try {
    S.txApi = await Save.queue('txapi', () => api.saveTransactionApi({ baseUrl: u, token: t }));
    $('txTok').value = ''; renderTx({ clearToken: true }); txErr(''); txMsg('');
  } catch (e) { $('txTok').value = ''; txFail(e); }
};
$('txRm').onclick = async () => {
  if (S.lock) return;
  try { S.txApi = await Save.queue('txapi', () => api.removeTransactionApiToken()); renderTx({ clearToken: true }); txErr(''); txMsg(''); } catch (e) { txFail(e); }
};
$('txTest').onclick = async () => {
  if (S.lock) return;
  const b = $('txTest'); b.disabled = true; txErr(''); txMsg('Testing the connection…');
  try { const r = await api.testTransactionApi(); txMsg(r.message, r.ok); if (!r.ok) { txMsg(''); txErr(r.message); } } catch (e) { txMsg(''); txFail(e); }
  b.disabled = false;
};
$('txSend').onclick = async () => {
  if (S.lock) return;
  const b = $('txSend'); b.disabled = true; txErr('');
  try {
    const r = await api.sendPendingTransactions();
    S.txApi = r.settings; renderTx();
    txMsg(`Sent ${r.sent}${r.failed ? `, ${r.failed} refused` : ''}${r.pending ? `, ${r.pending} still waiting` : ''}.`, !r.failed && !r.pending);
  } catch (e) { txFail(e); }
  b.disabled = false;
};

/**
 * Copy text to the clipboard. The Clipboard API first; where it is refused (Personalisation Hub shows the editor in
 * a content frame that is not given clipboard access, so the API rejects every write there), the copy command on a
 * selected, off-screen text field, which a click in a frame may still use. True when either copied.
 */
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* refused: try the copy command */ }
  const ta = document.createElement('textarea');
  ta.value = t; ta.setAttribute('readonly', ''); ta.setAttribute('aria-hidden', 'true');
  ta.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}
/** Copy experience URL: the URL of the promotion on the preview, the same for every location and both orientations. If the browser refuses to copy,
 *  the URL is shown selected in a read-only field under the button, for the keyboard shortcut. */
let cpTimer = 0;
$('cpUrl').onclick = async () => {
  const t = urlText(), ok = await copyText(t), f = $('cpField');
  f.value = t; f.hidden = ok;
  if (!ok) { f.focus(); f.select(); }
  else $('cpUrl').focus();
  const key = /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent) ? '\u2318C' : 'Ctrl+C';
  $('cpTx').textContent = ok ? 'Copied' : `Press ${key} to copy the URL below`;
  clearTimeout(cpTimer);
  cpTimer = setTimeout(() => { $('cpTx').textContent = 'Copy experience URL'; }, ok ? 1600 : 4000);
};

// ───────────────────────── start ─────────────────────────

async function main() {
  session = await signIn({ ...(CONFIG.auth || {}), apiBase: CONFIG.apiBase });
  api = createClient({ apiBase: CONFIG.apiBase, getToken: session.getToken });
  try {
    me = await api.me();
  } catch (e) {
    if (session.ph) showBlocked('Access denied', e.status === 403 ? 'Your Personalisation Hub account cannot open this page.' : 'Your Personalisation Hub session was not accepted. Sign in to Personalisation Hub again.');
    else if (e.status === 403) showBlocked('Admin role required', 'You are signed in, but this account does not have the admin role, so it cannot open the editor. Ask an administrator to grant it.', { signOut: session.signOut });
    else if (e.status === 401) showBlocked('Not signed in', 'Your sign-in was not accepted. Sign out and sign in again.', { signOut: session.signOut });
    else showBlocked('The editor could not load', e.message, { signOut: session.signOut });
    return;
  }
  const [pharmacies, promotions, templates, services, types] = await Promise.all([api.listPharmacies(), api.listPromotions(), api.listTemplates(), api.listServices(), api.listBusinessTypes(), loadSample()]);
  S.pharmacies = pharmacies; S.promotions = M.orderPromotions(promotions); S.templates = templates; S.services = services; S.types = types;
  S.dpTab = S.promotions[0] && S.promotions[0].id;
  // Pharmacy view: admin/?store=<store code> (or ?storeCode=) opens the editor locked to that one pharmacy.
  // A store user (a Retail Admin session) is always locked to one of their own stores: the server only ever
  // returns and accepts those (config-api/src/service.js), and ?store= is just which of them to open. A store
  // code that is not theirs is refused here rather than quietly swapped for their own.
  const asked = M.storeFromQuery(location.search);
  const mineOnly = !!me && me.admin !== true;
  const own = mineOnly ? (Array.isArray(me.stores) ? me.stores : []) : null;
  // The Experience URL in PH CTA Settings is <site>?store=${StoreCode}; opened outside Personalisation Hub the
  // placeholder arrives unresolved. That is no store at all: say so, for anyone, rather than open the editor.
  if (asked && !M.isStoreCode(asked)) {
    showBlocked('Location not found', `This link has no store code (it reads ${asked}). Open it from Personalisation Hub, which fills in the store code.`, session.ph ? {} : { signOut: session.signOut });
    return;
  }
  if (mineOnly && (!own.length || (asked && !own.includes(asked)))) {
    showBlocked('Access denied', asked ? `Your Personalisation Hub sign-in does not include the store ${asked}.` : 'Your Personalisation Hub sign-in has no store to edit.');
    return;
  }
  const lock = asked || (mineOnly ? own.find((c) => S.pharmacies.some((p) => p.storeCode === c)) || own[0] : null);
  if (lock) {
    const mine = S.pharmacies.find((p) => p.storeCode === lock);
    if (!mine && mineOnly) { showBlocked('Location not set up', `The store ${lock} has no display promotions yet. Ask your administrator to add it.`); return; }
    if (!mine) { showBlocked('Location not found', `No location has the store code ${lock}. Check the link, or open the admin page without a store code.`, { signOut: session.signOut }); return; }
    S.lock = lock;
    applyLock();
    await openStore(mine.id);
    hideGate();
    return;
  }
  hideGate();
  openLibrary();
}

let previewStarted = false;
/** Size the preview and start its play loop (once). */
function startPreview() {
  setOrient(orient); fit();
  if (previewStarted) return;
  previewStarted = true;
  requestAnimationFrame(loop);
  try { document.fonts.ready.then(() => { lastKey = ''; }); document.fonts.addEventListener('loadingdone', () => { lastKey = ''; }); } catch (e) {}
}

const tabIcon = (p) => (isHours(p.id) ? 'schedule' : isOcc(p.id) ? 'celebration' : isSale(p.id) ? 'sell' : 'campaign');

/** Leave the editor for the page it was opened from: true once unsaved work is dealt with. */
async function leaveEditor() {
  if (!(await ownLeave())) return false;
  if (own) own.reset();
  try { await Save.flush(); } catch (e) { /* the save state pill says what failed */ }
  return true;
}
/** The title bar of the editor, or (`page`: {title, tip}) of the page it is opened from. */
function titleBar(page) {
  document.title = $('pageTitle').textContent = page ? page.title : S.lock ? 'Display Promotions' : 'Pharmacy Screen Template';
  if (page) { $('ovTip').textContent = page.tip; $('ovInfo').firstElementChild.setAttribute('aria-label', `About ${page.title}`); }
  $('ovInfo').hidden = !page; $('ovBack').hidden = !!page; $('app').hidden = !!page;
}

// ───────────────────────── Templates ─────────────────────────
// js/library.js draws the page an administrator lands on (REQUIREMENTS.md item 51). A card opens that template's master
// here, and ← Templates comes back; the business type and location are picked in the editor (Promo preview).

let library = null, editing = null; // editing: the template the editor was opened on
const LIBRARY_PAGE = { title: 'Templates', tip: 'Every template, ready to use as a campaign in Personalisation Hub. Each has one URL, the same for every location, and shows that location\'s own branding. Personalisation Hub decides which template plays, and when.' };

/** What a template's card draws and lasts, from each business type's master. */
function masterPlay(p, type) {
  const ph = { ...M.previewPharmacy(masterRecord(type)), storeCode: 'NEW', businessLabel: type.label };
  const cfg = M.renderConfig({ pharmacies: [ph], promotions: S.promotions, templates: S.templates });
  const store = storeModel(M.campaignForPreview(null, 'NEW', ph.name), cfg);
  return { store, play: resolvePromotion(cfg, store, p.promoId) };
}
const pharmacyType = () => M.typeOf(S.types, null);
/** One campaign plays at every location, so it lasts as long as the longest business type's. */
const masterSeconds = (p) => M.playbackSeconds(Math.max(...(S.types.length ? S.types : [pharmacyType()]).map((type) => sequence(masterPlay(p, type).play).reduce((a, s) => a + s.t, 0))));

function openLibrary() {
  $('ovBack').lastElementChild.textContent = LIBRARY_PAGE.title;
  $('promoSect').textContent = 'Templates';
  library = createLibrary({
    templates: () => S.promotions,
    // The designs with editable HTML, and any made from them that no template uses.
    layouts: () => S.templates.filter((t) => !fixedDesign(t) && (t.builtIn || !S.promotions.some((p) => p.templateId === t.id))),
    previewOf: (p) => masterPlay(p, pharmacyType()),
    secondsOf: masterSeconds,
    urlOf: (p) => M.templateUrl(screenPage(), p.promoId),
    iconOf: tabIcon,
    onLoad: async () => {
      await Save.flush();
      const [pharmacies, promotions, templates] = await Promise.all([api.listPharmacies(), api.listPromotions(), api.listTemplates()]);
      return () => { S.pharmacies = pharmacies; S.templates = templates; S.promotions = M.orderPromotions(promotions); };
    },
    onCreate: async ({ name, code, from, layout }) => {
      const body = from ? { from } : { templateId: layout, master: M.newContentFor({ templateId: layout }, M.baseOfTemplate(S.templates, layout)) };
      const rec = await api.createPromotion({ name, promoId: code, ...body });
      // A copy of a template with HTML of its own came with a design of its own.
      if (!S.templates.some((t) => t.id === rec.templateId)) S.templates = await api.listTemplates();
      S.promotions = M.orderPromotions([...S.promotions, rec]);
      return rec;
    },
    onDelete: async (p) => {
      await api.deletePromotion(p.id, p.version);
      S.promotions = S.promotions.filter((x) => x.id !== p.id);
    },
    onEdit: (id) => editTemplate(id).catch(Save.fail),
    onSettings: () => openSettings().catch(Save.fail),
    copyText,
  });
  showLibrary();
}
function showLibrary(focusId) {
  titleBar(LIBRARY_PAGE);
  scrollTo(0, 0);
  library.show(focusId);
}
/** The editor, on the master of template `id`. */
async function editTemplate(id) {
  library.hide(); titleBar(null);
  editing = id;
  if (!$('settingsView').hidden) $('setBtn').click();
  S.dpTab = id;
  try { await selectMaster(); } catch (e) { showLibrary(id); throw e; }
  selectPromo(id);
  startPreview();
  scrollTo(0, 0);
}
/** Settings, on the location last picked. */
async function openSettings() {
  library.hide(); titleBar(null);
  editing = null;
  const at = S.pharmacies.find((p) => p.id === pref.get('pharmacy')) || S.pharmacies[0];
  if (at) await selectPharmacy(at.id); else { S.cur = newDraft(); renderStoreSel(); loadStore(); }
  if ($('settingsView').hidden) $('setBtn').click();
  startPreview();
  scrollTo(0, 0);
}

$('ovBack').onclick = async () => {
  if (!(await leaveEditor())) return;
  if (storePage) {
    const id = S.dpTab;
    showStore();
    storePage.focus(id);
    refreshStore();
    return;
  }
  showLibrary(editing);
  if (!editing) $('tlSet').focus();
  await library.refresh();
};

// ───────────────────────── The store's page ─────────────────────────
// Where a store user, and an administrator's ?store= link, land: Local promos (js/own-templates.js), then Morning and
// Afternoon (js/store-page.js). Editing either shows the editor in its place, and the way back returns here.

const STORE_TITLE = 'Display Promotions';
let storePage = null;

/** Morning and Afternoon only: every other head office template is out of this page, and its content is never touched. */
async function openStore(id) {
  S.promotions = M.storePromotions(S.promotions);
  S.dpTab = S.promotions[0] ? S.promotions[0].id : null;
  await selectPharmacy(id);
  storePage = createStorePage({ root: $('stCards'), promotions: () => S.promotions, isOwn, still: storeStill,
    oldServices: (p) => M.otherTypeServices(content(p.id), S.services, S.cur),
    onEdit: (promotionId) => { selectPromo(promotionId); showStoreEditor('Morning and Afternoon'); },
    onDefault: (promotionId) => storeDefault(promotionId).catch(Save.fail) });
  document.fonts.addEventListener('loadingdone', () => { fontsIn++; drawStorePage(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshStore(); });
  showStore();
}
/** Use the HQ default on a card: the whole template, once the person has confirmed what they lose. */
async function storeDefault(promotionId) {
  const p = promo(promotionId);
  if (await ask(`Use the HQ default for ${p.name}?`, [`Everything you changed in ${p.name} is discarded, and it follows head office again.`], 'Use the HQ default')) {
    try { await useDefault([promotionId]); } finally { drawStorePage(); }
  }
  storePage.focus(promotionId);
}
let fontsIn = 0; // copy is fitted in the screen's own fonts: the stills are drawn again once they are in
function storeStill(p) {
  const c = content(p.id), { cfg, store } = previewStore(), T = tmpl(p.templateId);
  return { icon: tabIcon(p), store: () => store, play: () => resolvePromotion(cfg, store, p.promoId),
    key: JSON.stringify([c, T && [T.id, T.version], store.name, store.suburb, store.brand, store.logo, store.tokens, store.sessions, fontsIn]) };
}
function drawStorePage() {
  if (!storePage || $('stView').hidden) return;
  storePage.draw();
  own.redraw();
}
function showStore() {
  $('app').hidden = true;
  $('stView').hidden = false;
  $('ovBack').hidden = true;
  document.title = $('pageTitle').textContent = STORE_TITLE;
  drawStorePage();
  scrollTo(0, 0);
}
/** The editor in place of the page: a local promo's form, which has its own way back, or Morning and Afternoon. */
function showStoreEditor(title) {
  $('stView').hidden = true;
  $('app').hidden = false;
  $('ovBack').hidden = ownOpen();
  document.title = $('pageTitle').textContent = title;
  startPreview();
  scrollTo(0, 0);
}
/** What the server has now, when the page is shown again: another person's promos, or a head office change. Dropped when
 *  the page has been left, or something was changed on it, while it was being read. */
let refreshes = 0;
async function refreshStore() {
  if ($('stView').hidden || typeBusy) return;
  const n = ++refreshes; // of two at once, the later one counts
  const ph = S.cur, was = ph.version;
  own.refresh(true);
  try {
    const [rec, promotions] = await Promise.all([api.getPharmacy(ph.id), api.listPromotions()]);
    if (n !== refreshes || $('stView').hidden || typeBusy || S.cur !== ph || Save.pending() || ph.version !== was) return;
    S.promotions = M.storePromotions(promotions);
    if (!S.promotions.some((p) => p.id === S.dpTab)) S.dpTab = S.promotions[0] ? S.promotions[0].id : null;
    S.cur = { ...rec, content: rec.content || {} };
    loadStore();
    drawStorePage();
    $('stErr').hidden = true;
  } catch (e) {
    if (n !== refreshes) return;
    $('stErr').textContent = `The latest changes could not be loaded. ${e.message || ''}`.trim();
    $('stErr').hidden = false;
  }
}

/** The store's page: the administrator's controls are hidden: the Promo preview drop-down, Settings (other pharmacies,
 *  details, tokens, branding, the PH API), the master template, creating or deleting promotions, every scene timing
 *  (hideTimings), the ${Suburb} hint, the remote config, and Copy experience URL with the playback duration. "Restore to
 *  default" replaces "shared by all pharmacies" (renderRestore), and Add promotion stops at 3 slots (maxSlots). Every
 *  write handler checks S.lock as well, and the server refuses a store user the rest. */
function applyLock() {
  document.body.classList.add('store');
  $('toolbar').hidden = true; // Promo preview, the lock pill and Settings
  $('promoSect').textContent = 'Templates';
  $('ovBack').lastElementChild.textContent = STORE_TITLE;
  $('ownCard').remove();
  $('settingsView').hidden = true;
  // Administrator-only page furniture: the ${Suburb} hint, the remote config, and Copy experience URL with the
  // playback duration and its tooltip (the campaign is set up by an administrator in the full editor).
  for (const id of ['dpHint', 'cfgBox', 'cpRow', 'dlBtn', 'dlMsg']) $(id).hidden = true;
}

// Hook for the editor's end-to-end tests.
window.pharmacyAdmin = {
  // Ready once the page it opens on is drawn.
  get ready() { return !!(storePage || (library && library.ready)); },
  get view() { return !$('tlView').hidden ? 'library' : !$('stView').hidden ? 'store' : 'editor'; },
  state: S, flush: () => Save.flush(), pending: () => Save.pending(),
};

main().catch((e) => showBlocked('The editor could not load', (e && e.message) || String(e), session ? { signOut: session.signOut } : {}));
