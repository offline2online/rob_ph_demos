// A location's local promos, the templates it makes itself (REQUIREMENTS.md items 48, 50, 52 and 54, docs/USER-GUIDE.md →
// "Local promos"): a card each (js/cards.js) in priority order, with the Active / Inactive switch, the order (dragging, or
// Move up and Move down) and Edit, Duplicate, Rename and Delete under three dots; New local promo; and the form that
// fills one in. The page's own preview shows the one being filled in as it is, saved or not (editor.js asks for play()).
//
//   createOwnTemplates({ card, form, page, api, info, services, store, onChange }) -> { refresh, redraw, reset, leave, open, play, saved }
//
// page: {onSettings, after} when `card` is the location's Display Promotions page, with a page header like Templates has
//   and the cards in `after` (Morning and Afternoon) in the same grid; null for a section of head office's editor.
// info(): null for nothing to show (the master template, an unsaved location), else {pharmacyId}.
// services(): the service library of the location's business type, grouped: [{category, services}].
// store(): the location as the render engine reads it (js/model.js previewStore), for the cards' previews.
// onChange(what): 'draft' when the one on the preview changed, 'effect' when a text effect or its order did (the preview
// plays again from the start), 'open' when the form opened or closed.
// The layouts, their text blocks and limits come from the server with the list, which decides what may be saved.
//
// A switch or a new order shows at once and is saved in turn, one write after another. When one is not saved (the server
// refused it, or could not be reached) it is taken off the list at once, with a message, and the list is read again, as
// soon as it can be: the answer may have been lost after the server saved it.

import { esc } from '../../js/tokens.js';
import { saleFooter, saleDatePassed, saleValue, cleanYmd, SALE_MAX_BRANDS, SALE_MAX_BRAND_LENGTH } from '../../js/render.js';
import { ownPlay, ownImageBox, coverRect, cropView, cropFor, EFFECTS, blockSequence } from '../../js/own-templates.js';
import { pt, bindPlainText } from './rich-text.js';
import { openPicker, closePicker } from './icon-picker.js';
import { prepareImage } from './image-prep.js';
import { createMenus } from './menus.js';
import { cardHtml, actOf, drawStill } from './cards.js';

const SIDES = [['portrait', 'Portrait', 'stay_current_portrait'], ['landscape', 'Landscape', 'stay_current_landscape']];
const LAYOUT_ICON = { 'full-image': 'image', 'image-headline': 'art_track', 'service-spotlight': 'medical_services', 'sales-promo': 'sell' };
const iconOf = (t) => LAYOUT_ICON[t.design.layout] || 'dashboard';
/** What a new Sales promo starts with: the design's own words, and nothing about whose sale it is, how much or until when. */
const newSale = () => ({ headline1: 'BIG BRAND', headline2: 'SALE', brands: [''], lead: 'UP TO', value: null, suffix: 'OFF', caption: '', endDate: '', panelLabel: 'SALE FINISHES' });
const MAX_ZOOM = 4;
const clone = (v) => JSON.parse(JSON.stringify(v));
/** A copy of a design with every text block's effect and order written out (a template saved before effects has neither). */
function withEffects(design) {
  const d = clone(design);
  blockSequence(d).forEach((b, i) => { d.text[b.id] = { ...d.text[b.id], effect: b.effect, order: i + 1 }; });
  return d;
}

export function createOwnTemplates({ card, form, page, api, info, services, store, onChange }) {
  const L = { key: '', data: null, error: '', first: null }; // data: the server's list as last known to be saved, and `pending`, the changes on their way to it; first: its first read
  let seq = 0;
  let E = null; // the form: {pharmacyId, id, version, active, name, design, base (what is saved, as JSON), busy: Set, saving, errors}
  const $ = (id) => document.getElementById(id);

  const about = `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About local promos" aria-describedby="owTip">info</span><span class="infotip" id="owTip" role="tooltip">Promos made for this location only, highest priority first. The Active one nearest the top plays first. Your screens show it only while your Local promo segment is on: turn it on in Retail Admin, under Store Info, Store Segments. Personalisation Hub then decides when it plays. Each lasts 10 seconds.</span></span>`;
  const add = '<button type="button" class="primary" id="owNew" disabled><span class="ms">add</span>New local promo</button>';
  card.innerHTML = `${page ? `<div class="ov-head"><div class="ow-count"><p class="count" id="owCount" role="status"></p>${about}</div><div class="ov-acts"><button type="button" id="stSet"><span class="ms">settings</span>Settings</button>${add}</div></div>`
    : `<div class="sc-head"><h2 class="sect" id="owH">Local promos ${about}</h2>${add}</div><span class="hint" id="owCount" role="status"></span>`}
    <div class="pf-err" id="owErr" role="alert" hidden></div>
    <div class="tl-list" id="owGrid"><div class="tl-run" id="owList"></div></div>
    <span class="pf-sr" id="owLive" aria-live="polite"></span>
    <dialog id="owPick" class="sc-dlg" aria-labelledby="owPickT"><div class="dlg-h"><h2 id="owPickT">New local promo</h2></div>
      <div class="dlg-b" id="owLayouts" role="group" aria-label="Pick a layout"></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Cancel</button></div></dialog>
    <dialog id="owName" class="sc-dlg" aria-labelledby="owNameT"><form id="owNameForm" novalidate><div class="dlg-h"><h2 id="owNameT">Rename local promo</h2></div>
      <div class="dlg-b"><label class="f"><span><i class="req">*</i> Name</span><input id="owNameIn" maxlength="80" autocomplete="off"></label><span class="hint err" id="owNameErr" role="alert" hidden></span></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Cancel</button><button type="submit" class="primary" id="owNameOk">Rename</button></div></form></dialog>
    <dialog id="owDel" class="sc-dlg" aria-labelledby="owDelT"><div class="dlg-h"><h2 id="owDelT"></h2></div>
      <div class="dlg-b"><span>It is deleted for good. This can't be undone.</span><span class="hint err" id="owDelErr" role="alert" hidden></span></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Cancel</button><button type="button" class="primary danger" id="owDelOk">Delete</button></div></dialog>`;
  // Outside the form, which is hidden while Settings is open.
  const guard = document.createElement('dialog');
  guard.id = 'owLeave'; guard.className = 'sc-dlg'; guard.setAttribute('aria-labelledby', 'owLeaveT');
  guard.innerHTML = `<div class="dlg-h"><h2 id="owLeaveT">Discard your changes?</h2></div><div class="dlg-b"><span>This local promo has changes that are not saved.</span></div>
    <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Keep editing</button><button type="button" class="primary danger" id="owLeaveOk">Discard</button></div>`;
  document.body.append(guard);
  if (page) { $('owGrid').append(page.after); $('stSet').onclick = page.onSettings; }
  for (const d of [...card.querySelectorAll('dialog'), guard]) d.querySelector('[data-close]').onclick = () => d.close();

  const say = (el, m) => { el.textContent = m || ''; el.hidden = !m; };
  const layoutOf = (id) => ((L.data && L.data.layouts) || []).find((l) => l.id === id) || { id, name: id, blocks: [] };
  const here = (key) => key === L.key && !!info();

  // ── the list ─────────────────────────────────────────────────────────
  const menus = createMenus($('owList'));
  /** The promos as the cards show them: what is saved, with the changes still being saved made to it. */
  const shown = () => (L.data ? L.data.pending.reduce((list, apply) => apply(list), L.data.templates) : []);
  let html = '', drag = null; // drag: the card being moved, {id, card, x, y (on the page), px, py (in the frame), to}
  function promoHtml(t, i, list, first, full) {
    return cardHtml({ id: t.id, at: `ow-${t.id}`, name: t.name, cls: 'ow-card',
      items: [['edit', 'edit_square', 'Edit'], ['duplicate', 'content_copy', 'Duplicate', full], ['rename', 'edit_note', 'Rename'], ['up', 'arrow_upward', 'Move up', !i], ['down', 'arrow_downward', 'Move down', i === list.length - 1], ['delete', 'delete', 'Delete']],
      under: `<div class="tl-note"><span class="ow-no"><span class="pf-sr">Priority </span>${i + 1}</span>${t === first ? '<span class="pill ow-first">Plays first</span>' : ''}<span class="hint">${esc(layoutOf(t.design.layout).name)}</span></div>
        <div class="ow-foot" data-keep><button type="button" role="switch" class="pr-switch" aria-checked="${t.active === true}" aria-label="${esc(t.name)} active"><span class="ph-switch" aria-hidden="true"></span><span class="pr-stl">${t.active ? 'Active' : 'Inactive'}</span></button>
          ${list.length > 1 ? '<span class="ow-drag" title="Drag to change the order" aria-hidden="true"><span class="ms">drag_indicator</span></span>' : ''}</div>` });
  }
  const firstHtml = '<button type="button" class="tl-card ow-none" id="owNone"><span class="tl-stage"><span class="ms" aria-hidden="true">add</span><b>New local promo</b><span class="hint">Make one from a photo, a service or a sale.</span></span></button>';
  function draw() {
    const i = info(), d = L.data;
    card.hidden = !i || !!E;
    form.hidden = !i || !E;
    if (!i || drag) return; // a card being moved is drawn when it is let go
    const list = shown(), n = list.length, full = !!d && n >= d.limit;
    $('owNew').disabled = !d || full;
    $('owCount').hidden = !d && !!L.error;
    $('owCount').innerHTML = d ? `<b>${n}</b> of ${d.limit} local promos${full ? '. Delete one to make room for another.' : ''}` : 'Loading…';
    say($('owErr'), L.error);
    $('owGrid').hidden = !page && !n; // in the editor the count says it: the templates below stay where they are
    const next = page && d && !n ? firstHtml : list.map((t, at) => promoHtml(t, at, list, list.find((x) => x.active), full)).join('');
    if (next !== html) {
      // Redrawn: the previews move with their cards, and the focus stays on the control it was on.
      const was = document.activeElement && document.activeElement.closest('.ow-card') ? document.activeElement : null;
      const back = was && [was.closest('.ow-card').dataset.id, was.closest('.pf-more') ? '.pf-dots' : was.matches('.pr-switch') ? '.pr-switch' : '.tl-name'];
      const stages = new Map(cards().map((c) => [c.dataset.id, c.querySelector('.tl-stage')]));
      menus.close();
      $('owList').innerHTML = html = next;
      for (const c of cards()) { const s = stages.get(c.dataset.id); if (s) c.querySelector('.tl-stage').replaceWith(s); }
      const to = back && cardOf(back[0]);
      if (to) to.querySelector(back[1]).focus({ preventScroll: true });
    }
    if (!n || !card.offsetParent) return; // drawn while its page is hidden: redraw() when it shows
    const s = store();
    for (const t of list) {
      drawStill(cardOf(t.id).querySelector('.tl-stage'), { icon: iconOf(t), name: t.name, key: JSON.stringify([t.name, t.design, { ...s, content: 0, localPromo: 0 }, fonts]), store: () => s, play: () => ownPlay(t) });
    }
  }
  const cards = () => [...$('owList').querySelectorAll('.ow-card')];
  const cardOf = (id) => $('owList').querySelector(`.ow-card[data-id="${CSS.escape(id)}"]`);
  // Copy is fitted in the screen's own fonts: drawn again once they are in.
  let fonts = 0;
  document.fonts.addEventListener('loadingdone', () => { fonts++; if (!card.hidden) draw(); });

  /** Load the location on screen; `force` reads it again. Resolves once there is a list, or a message, to show. */
  async function refresh(force = false) {
    const i = info(), key = i ? i.pharmacyId : '';
    if (key === L.key && !force) { draw(); await L.first; return; }
    if (key !== L.key) Object.assign(L, { key, data: null, error: '', first: null });
    draw();
    if (!i) return;
    const reading = read(key);
    if (!L.first) L.first = reading;
    await reading;
  }
  /** Read the list. An answer that something changed after, here or by opening another location, is dropped. */
  async function read(key, message = '') {
    const n = ++seq, late = () => n !== seq || (!!L.data && L.data.pending.length > 0);
    try {
      const d = await api.listOwnTemplates(key);
      if (late()) return;
      L.data = { ...d, pending: [] }; L.error = message;
    } catch (e) {
      if (late()) return;
      L.error = message || e.message;
    }
    draw();
  }

  // ── the switch and the order ─────────────────────────────────────────
  let chain = Promise.resolve();
  /**
   * Show a change at once and save it after the ones before it. apply(list): the list with the change made, and nothing
   * else, so one that is not saved leaves nothing behind in the ones after it. run(key, list): save it, `list` being what
   * is saved with this change made. failed: what to say when it is not saved.
   */
  function change(apply, run, failed, done) {
    const key = L.key, d = L.data; // another location may be open when its turn comes
    seq++; // a read under way is older than this
    L.error = '';
    d.pending.push(apply);
    draw();
    chain = chain.then(async () => {
      let message = '';
      try {
        await run(key, apply(d.templates));
        d.templates = apply(d.templates);
      } catch (e) { message = `${failed} ${e.message || ''}`.trim(); }
      d.pending.shift(); // changes are saved in turn: it is the first
      if (!here(key)) return;
      if (message) { d.unsure = true; L.error = message; draw(); } else announce(done);
      if (!d.pending.length && (d.unsure || d !== L.data)) await read(key, L.error);
    });
  }
  // unsure: something was not saved and the list has not been read since. With no network that read failed too.
  addEventListener('online', () => { if (L.data && L.data.unsure && here(L.key)) read(L.key, L.error); });
  function announce(message) { $('owLive').textContent = ''; setTimeout(() => { $('owLive').textContent = message; }, 30); }
  function setState(t, active) {
    change((list) => list.map((x) => (x.id === t.id ? { ...x, active } : x)), (key) => api.setOwnTemplateState(key, t.id, active), `${t.name} was not switched ${active ? 'on' : 'off'}.`, `${t.name} is ${active ? 'Active' : 'Inactive'}.`);
  }
  /** Put a promo at place `to` (0 is the highest priority). */
  function move(id, to) {
    const now = shown(), at = now.findIndex((x) => x.id === id), t = now[at];
    if (at < 0 || to < 0 || to >= now.length || to === at) return;
    const place = (list) => {
      const one = list.find((x) => x.id === id), rest = list.filter((x) => x !== one);
      if (one) rest.splice(to, 0, one);
      return rest;
    };
    // The order as it is when its turn comes: a copy made meanwhile is in it.
    change(place, (key, list) => api.orderOwnTemplates(key, list.map((x) => x.id)), 'The new order was not saved.', `${t.name} is now priority ${to + 1}.`);
  }
  // Dragging, by the handle: across and down the grid. Near the top or bottom edge the page scrolls, as cards are tall.
  const EDGE = 70;
  $('owList').addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.ow-drag');
    if (!handle || e.button) return;
    e.preventDefault();
    menus.close();
    const c = handle.closest('.ow-card');
    drag = { id: c.dataset.id, card: c, x: e.clientX + scrollX, y: e.clientY + scrollY, px: e.clientX, py: e.clientY, to: -1 };
    handle.setPointerCapture(e.pointerId);
    c.classList.add('dragging');
    requestAnimationFrame(scrollEdge);
  });
  function scrollEdge() {
    if (!drag) return;
    const by = drag.moved && drag.py < EDGE ? -12 : drag.moved && drag.py > innerHeight - EDGE ? 12 : 0, was = scrollY;
    if (by) scrollBy(0, by);
    if (scrollY !== was) follow();
    requestAnimationFrame(scrollEdge);
  }
  /** Put the card under the pointer, and mark where it would go: before or after the card nearest to it. */
  function follow() {
    const { card: c, x, y, px, py } = drag, others = cards().filter((o) => o !== c);
    c.style.transform = `translate(${px + scrollX - x}px,${py + scrollY - y}px)`;
    const far = (o) => { const r = o.getBoundingClientRect(); return Math.hypot(Math.max(r.left - px, 0, px - r.right), Math.max(r.top - py, 0, py - r.bottom)); };
    const near = others.reduce((a, o) => (far(o) < far(a) ? o : a)), r = near.getBoundingClientRect(), after = px > r.left + r.width / 2;
    drag.to = others.indexOf(near) + (after ? 1 : 0);
    for (const o of others) { o.classList.toggle('before', o === near && !after); o.classList.toggle('after', o === near && after); }
  }
  $('owList').addEventListener('pointermove', (e) => {
    if (!drag) return;
    Object.assign(drag, { px: e.clientX, py: e.clientY, moved: true });
    follow();
  });
  const drop = (keep) => {
    if (!drag) return;
    const { id, card: c, to } = drag;
    drag = null;
    c.classList.remove('dragging'); c.style.transform = '';
    for (const o of cards()) o.classList.remove('before', 'after');
    if (keep && to >= 0) move(id, to);
    draw();
  };
  $('owList').addEventListener('pointerup', () => drop(true));
  $('owList').addEventListener('pointercancel', () => drop(false));
  document.addEventListener('keydown', (e) => { if (drag && e.key === 'Escape') drop(false); });

  $('owList').addEventListener('click', (e) => {
    if (e.target.closest('#owNone')) { pickLayout(); return; }
    const c = e.target.closest('.ow-card'), at = c ? shown().findIndex((x) => x.id === c.dataset.id) : -1, t = shown()[at];
    if (!t) return;
    if (e.target.closest('.pr-switch')) { setState(t, !t.active); return; }
    const act = actOf(e);
    if (!act) return;
    menus.close(true);
    ({ edit: () => start(t), rename: () => askName(t), duplicate: () => duplicate(t), delete: () => askDelete(t), up: () => move(t.id, at - 1), down: () => move(t.id, at + 1) })[act]();
  });

  /** Take a saved template into the list. */
  function take(t) {
    seq++;
    const at = L.data.templates.findIndex((x) => x.id === t.id);
    if (at < 0) L.data.templates.push(t); else L.data.templates[at] = t;
  }

  function duplicate(t) {
    const key = L.key;
    chain = chain.then(async () => { // after the switches and orders before it
      try {
        const copy = await api.duplicateOwnTemplate(key, t.id);
        if (!here(key)) return;
        take(copy); L.error = '';
      } catch (e) { if (here(key)) L.error = e.message; }
      draw();
    });
  }

  /** A dialog's one action: the button waits for it, the dialog closes when it worked, and says why when it did not. */
  async function act(dialog, button, err, run) {
    if (button.disabled) return;
    const key = L.key;
    button.disabled = true;
    try {
      await chain;
      const done = await run(key);
      if (here(key)) { done(); L.error = ''; }
      dialog.close();
      draw();
    } catch (e) { say(err, e.message); } finally { button.disabled = false; }
  }
  let target = null;
  function askName(t) { target = t; $('owNameIn').value = t.name; say($('owNameErr'), ''); $('owName').showModal(); $('owNameIn').select(); }
  $('owNameForm').onsubmit = (e) => {
    e.preventDefault();
    act($('owName'), $('owNameOk'), $('owNameErr'), async (key) => { const t = await api.updateOwnTemplate(key, target.id, { name: $('owNameIn').value }, target.version); return () => take(t); });
  };
  function askDelete(t) { target = t; $('owDelT').textContent = `Delete ${t.name}?`; say($('owDelErr'), ''); $('owDel').showModal(); $('owDel').querySelector('[data-close]').focus(); }
  $('owDelOk').onclick = () => act($('owDel'), $('owDelOk'), $('owDelErr'), async (key) => {
    const { id, version } = target;
    await api.deleteOwnTemplate(key, id, version);
    return () => { L.data.templates = L.data.templates.filter((x) => x.id !== id); };
  });

  $('owNew').onclick = pickLayout;
  function pickLayout() {
    $('owLayouts').innerHTML = L.data.layouts.map((l) => `<button type="button" class="ow-layout" data-l="${esc(l.id)}"><span class="ms" aria-hidden="true">${LAYOUT_ICON[l.id] || 'dashboard'}</span><span class="svct"><b>${esc(l.name)}</b><span>${esc(l.about)}</span></span></button>`).join('');
    $('owPick').showModal();
  }
  $('owLayouts').onclick = (e) => {
    const b = e.target.closest('[data-l]');
    if (!b) return;
    $('owPick').close();
    const l = layoutOf(b.dataset.l);
    start({ id: null, name: '', design: { layout: l.id, showLogo: true, images: { portrait: null, landscape: null }, ...(l.service ? { service: null } : {}), ...(l.sale ? { sale: newSale() } : {}), text: Object.fromEntries(l.blocks.map((x) => [x.id, { text: '' }])) } });
  };

  // ── the form ─────────────────────────────────────────────────────────
  const stateOf = () => JSON.stringify([E.name, E.design]);
  const dirty = () => !!E && stateOf() !== E.base;
  /** Something would be lost by leaving: changes not saved, or an image still on its way. */
  const unsaved = () => dirty() || (!!E && E.busy.size > 0);
  addEventListener('beforeunload', (e) => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });

  function start(t) {
    E = { pharmacyId: L.key, id: t.id, version: t.version, active: !!t.active, name: t.name, design: withEffects(t.design), busy: new Set(), saving: false, errors: {} };
    E.base = stateOf();
    drawForm(); draw();
    onChange('open');
    scrollTo(0, 0);
    $('owfName').focus();
  }
  function close(focus = true) {
    if (!E) return;
    const id = E.id;
    E = null;
    closePicker();
    form.innerHTML = '';
    onChange('open'); // before the list is drawn: the page it is on may have been hidden
    draw();
    if (!focus) return;
    const at = id && cardOf(id);
    (at ? at.querySelector('.tl-name') : $('owNew')).focus();
  }
  /** Ask before unsaved changes are lost: true to go on. */
  let leaving = null;
  function leave() {
    if (!unsaved()) return Promise.resolve(true);
    if (leaving) return leaving;
    leaving = new Promise((resolve) => {
      // Answered on the click itself. The dialog's close event comes a task later: a caller that waited for it would
      // show the refused choice (a Business type, a location) for a moment after the question has gone.
      const answer = (ok) => { if (!leaving) return; leaving = null; guard.close(); resolve(ok); };
      $('owLeaveOk').onclick = () => answer(true);
      guard.querySelector('[data-close]').onclick = guard.oncancel = () => answer(false);
      guard.onclose = () => { if (!guard.open) answer(false); }; // closed any other way
      guard.showModal();
      guard.querySelector('[data-close]').focus();
    });
    return leaving;
  }
  /** The form closed whatever is in it (another location was opened). */
  const reset = () => close(false);

  function changed(what) {
    if (what !== 'crop') drawBar();
    onChange(what === 'effect' ? 'effect' : 'draft');
  }
  function drawBar() {
    const bar = $('owfSave');
    if (!bar) return;
    const d = dirty(), busy = E.saving || E.busy.size > 0;
    $('owfState').textContent = E.saving ? 'Saving…' : E.busy.size ? 'Uploading…' : d ? 'You have unsaved changes.' : 'No changes to save.';
    $('owfState').classList.toggle('warn', d && !busy);
    bar.disabled = !d || busy;
    $('owfCancel').disabled = !d || E.saving;
  }

  function drawForm() {
    const l = layoutOf(E.design.layout), d = E.design;
    const svc = l.service ? serviceField() : '';
    form.innerHTML = `<div class="ow-top"><button type="button" class="text" id="owfBack"><span class="ms">arrow_back</span>${page ? 'Display Promotions' : 'Local promos'}</button><span class="pill">${E.active ? 'Active' : 'Inactive'}</span></div>
      <div class="sect"><span>${esc(l.name)}</span></div>
      <label class="f"><span><i class="req">*</i> Name</span><input id="owfName" maxlength="80" autocomplete="off" value="${esc(E.name)}"></label>
      ${svc}
      ${l.sale ? saleFields() : ''}
      ${l.image === 'none' ? '' : `<div class="slot"><div class="slot-h">${l.image === 'required' ? 'Image' : 'Image (optional)'} <span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About images" aria-describedby="owfImgTip">info</span><span class="infotip" id="owfImgTip" role="tooltip">PNG, JPEG or WebP, up to 20 MB. Add one for each way your screens hang. With only one, the other shows it whole over a blurred background. Drag an image to choose the part that shows.</span></span></div>
        <div class="ow-sides">${SIDES.map(([o]) => `<div class="ow-side" id="owfS-${o}"></div>`).join('')}</div></div>`}
      ${l.logoOptional ? `<label class="chk"><input type="checkbox" id="owfLogo" ${d.showLogo !== false ? 'checked' : ''}>Show logo</label>` : ''}
      ${l.blocks.length ? `<div class="stack">${l.blocks.map((b) => `<div class="ow-block">${pt(`owf-${b.id}`, `${b.required ? '<i class="req">*</i> ' : ''}${esc(b.label)}`, d.text[b.id].text)}
        <div class="ow-fx"><label class="f"><span>Effect</span><select id="owfFx-${b.id}" aria-label="${esc(b.label)} effect">${EFFECTS.map((x) => `<option value="${x.id}">${x.name}</option>`).join('')}</select></label>
          <label class="f"><span>Order</span><select id="owfOr-${b.id}" aria-label="${esc(b.label)} order"></select></label></div></div>`).join('')}</div>` : ''}
      <div class="ow-bar"><span class="hint" id="owfState" role="status"></span><span class="hint err" id="owfErr" role="alert" hidden></span><button type="button" id="owfCancel">Cancel</button><button type="button" class="primary" id="owfSave">Save</button></div>`;
    $('owfBack').onclick = async () => { if (await leave()) close(); };
    $('owfName').oninput = (e) => { E.name = e.target.value; changed(); };
    if (l.logoOptional) $('owfLogo').onchange = (e) => { d.showLogo = e.target.checked; changed(); };
    for (const b of l.blocks) {
      const el = $(`owf-${b.id}`);
      el.maxLength = b.max;
      el.oninput = () => { d.text[b.id] = { ...d.text[b.id], text: el.value }; changed(); };
      bindPlainText(el.id);
      $(`owfFx-${b.id}`).onchange = (e) => { d.text[b.id] = { ...d.text[b.id], effect: e.target.value }; drawEffects(); changed('effect'); };
      $(`owfOr-${b.id}`).onchange = (e) => { moveBlock(b.id, +e.target.value); drawEffects(); changed('effect'); };
    }
    drawEffects();
    if (l.service) bindService(l);
    if (l.sale) bindSale(l.sale);
    if (l.image !== 'none') drawSides();
    drawBar();
    $('owfCancel').onclick = async () => {
      if (!(await leave())) return;
      const [name, design] = JSON.parse(E.base);
      Object.assign(E, { name, design, errors: {}, busy: new Set() }); // a new set: an upload under way is dropped (upload())
      if (E.id) { drawForm(); changed(); } else close();
    };
    $('owfSave').onclick = save;
  }

  // ── text effects ─────────────────────────────────────────────────────
  // Order counts the blocks that have an effect; one with None is on screen from the start, so it has no place in it.
  const moving = () => blockSequence(E.design).filter((b) => b.effect !== 'none');
  /** Put a block at place `n` (1 is first) and move the others along. */
  function moveBlock(id, n) {
    const all = blockSequence(E.design), list = all.filter((b) => b.effect !== 'none' && b.id !== id);
    list.splice(n - 1, 0, all.find((b) => b.id === id));
    [...list, ...all.filter((b) => b.effect === 'none')].forEach((b, i) => { E.design.text[b.id] = { ...E.design.text[b.id], order: i + 1 }; });
  }
  function drawEffects() {
    const list = moving();
    for (const { id, effect } of blockSequence(E.design)) {
      const at = list.findIndex((b) => b.id === id), order = $(`owfOr-${id}`);
      $(`owfFx-${id}`).value = effect;
      order.disabled = at < 0;
      order.innerHTML = at < 0 ? '<option>From the start</option>' : list.map((_, i) => `<option value="${i + 1}" ${i === at ? 'selected' : ''}>${['First', 'Second', 'Third', 'Fourth'][i] || i + 1}</option>`).join('');
    }
  }

  async function save() {
    const at = E;
    if (!dirty() || at.saving || at.busy.size) return;
    const body = { name: at.name, design: at.design }, sent = stateOf();
    at.saving = true; say($('owfErr'), ''); drawBar();
    try {
      await chain; // a switch just before: the answer below has it
      const t = at.id ? await api.updateOwnTemplate(at.pharmacyId, at.id, body, at.version) : await api.createOwnTemplate(at.pharmacyId, body);
      if (L.key === at.pharmacyId) take(t);
      Object.assign(at, { id: t.id, version: t.version, active: t.active, saving: false });
      if (E !== at) return;
      // Anything typed while it was being saved is kept, and still to be saved.
      if (stateOf() === sent) { Object.assign(at, { name: t.name, design: withEffects(t.design) }); at.base = stateOf(); const was = document.activeElement && document.activeElement.id; drawForm(); changed(); if (was && $(was)) $(was).focus(); }
      else { at.base = sent; drawBar(); }
    } catch (e) {
      at.saving = false;
      if (E !== at) return;
      say($('owfErr'), e.message); drawBar();
    }
  }

  // ── the service (Service spotlight) ──────────────────────────────────
  function serviceField() {
    const s = E.design.service, groups = services();
    const known = !s || groups.some((g) => g.services.some((x) => x.id === s.id));
    return `<div class="grid2"><label class="f"><span><i class="req">*</i> Service <span class="ms help" title="Picking a service fills in its icon and wording, which you can then change.">info</span></span><select id="owfSvc"><option value="" ${s ? '' : 'selected'} disabled>Pick a service</option>
        ${known ? '' : `<option value="${esc(s.id)}" selected>${esc(s.label)}</option>`}
        ${groups.map((g) => `<optgroup label="${esc(g.category)}">${g.services.map((x) => `<option value="${esc(x.id)}" ${s && s.id === x.id ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <div class="f icp-wrap"><span>Icon</span><button type="button" class="icp" id="owfIcon" aria-haspopup="listbox" aria-expanded="false" ${s ? '' : 'disabled'}><span class="cur"><span class="ms">${esc(s ? s.icon : 'medical_services')}</span><span>${esc(s ? s.icon.replace(/_/g, ' ') : 'Pick a service first')}</span></span><span class="ms">expand_more</span></button></div></div>`;
  }
  function bindService() {
    const d = E.design;
    $('owfSvc').onchange = (e) => {
      const s = services().flatMap((g) => g.services).find((x) => x.id === e.target.value);
      if (!s) return;
      d.service = { id: s.id, icon: s.icon || 'medical_services', label: s.label };
      d.text = { ...d.text, headline: { ...d.text.headline, text: s.headline || s.label }, accent: { ...d.text.accent, text: s.accent || '' }, line1: { ...d.text.line1, text: s.line1 || '' }, line2: { ...d.text.line2, text: s.line2 || '' } };
      drawForm(); changed();
      $('owfSvc').focus();
    };
    $('owfIcon').onclick = (e) => { e.stopPropagation(); openPicker($('owfIcon'), d.service.icon, (icon) => { d.service = { ...d.service, icon }; drawForm(); changed(); $('owfIcon').focus(); }); };
  }

  // ── the sale (Sales promo) ───────────────────────────────────────────
  function saleFields() {
    const c = E.design.sale, n = c.brands.length, own = !!(c.footer && c.footer.custom), foot = saleFooter(shownSale(c));
    const star = '<i class="req">*</i> ';
    return `<div class="slot"><div class="slot-h">The brands</div><div class="stack">
        <div class="grid2">${pt('owsHeadline1', `${star}Headline line 1`, c.headline1)}${pt('owsHeadline2', 'Headline line 2', c.headline2)}</div>
        <div class="f" role="group" aria-labelledby="owsBr"><span id="owsBr">${star}Brands <span class="hint">(${n} of ${SALE_MAX_BRANDS})</span></span>
          <div class="slbrands" id="owsBrands">${c.brands.map((b, i) => `<div class="slbrand" data-b="${i}"><input id="owsB${i}" value="${esc(b)}" maxlength="${SALE_MAX_BRAND_LENGTH}" autocomplete="off" aria-label="Brand ${i + 1}">
            <button type="button" class="text mv" data-mv="-1" ${i ? '' : 'disabled'} title="Move up" aria-label="Move brand ${i + 1} up"><span class="ms">arrow_upward</span></button><button type="button" class="text mv" data-mv="1" ${i < n - 1 ? '' : 'disabled'} title="Move down" aria-label="Move brand ${i + 1} down"><span class="ms">arrow_downward</span></button>
            <button type="button" class="text del" ${n > 1 ? '' : 'disabled'} title="Remove brand" aria-label="Remove brand ${i + 1}"><span class="ms">delete</span></button></div>`).join('')}</div>
          <button type="button" id="owsAdd" ${n < SALE_MAX_BRANDS ? '' : 'disabled'}><span class="ms">add</span>Add brand</button></div>
        ${pt('owsCaption', 'Caption', c.caption)}</div></div>
      <div class="slot"><div class="slot-h">The offer</div><div class="stack">
        <div class="grid3">${pt('owsLead', 'Lead-in', c.lead)}<label class="f"><span>${star}Offer</span><span class="slpct"><input type="number" id="owsValue" min="1" max="99" step="1" inputmode="numeric" value="${c.value ?? ''}" aria-label="Offer, per cent">%</span></label>${pt('owsSuffix', 'Suffix', c.suffix)}</div>
        <div class="grid2"><label class="f"><span>${star}End date <span class="ms help" title="Shown in words on the screen, with its weekday. It changes only the wording: switch the promo off when the sale ends.">info</span></span><input type="date" id="owsEnd" value="${esc(c.endDate)}"></label>${pt('owsPanelLabel', 'Panel label', c.panelLabel)}</div>
        <span class="hint warn" id="owsPast" role="status" hidden>This date has passed. The promo still plays while it is Active.</span></div></div>
      <div class="slot"><div class="slot-h">Footer<label class="chk"><input type="checkbox" id="owsOwn" ${own ? 'checked' : ''}>Write my own</label></div><div class="stack">
        ${own ? `${pt('owsFoot1', 'Line 1', c.footer.line1)}${pt('owsFoot2', 'Line 2', c.footer.line2)}` : `<label class="f"><span>Line 1</span><input id="owsFoot1" value="${esc(foot.line1)}" readonly></label><label class="f"><span>Line 2</span><input id="owsFoot2" value="${esc(foot.line2)}" readonly></label>`}</div></div>`;
  }
  /** The sale as the preview draws it: an offer not typed yet reads 0%. */
  const shownSale = (c) => ({ ...c, value: c.value ?? 0 });
  function bindSale(max) {
    const c = E.design.sale;
    const past = () => { const t = new Date(); $('owsPast').hidden = !c.endDate || !saleDatePassed(c, { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() }); };
    const edit = (fn) => { fn(); if (!c.footer) { const x = saleFooter(shownSale(c)); $('owsFoot1').value = x.line1; $('owsFoot2').value = x.line2; } past(); changed(); };
    const redraw = (fn, focus) => { fn(); drawForm(); changed(); $(focus).focus(); };
    for (const k of ['headline1', 'headline2', 'caption', 'lead', 'suffix', 'panelLabel']) {
      const id = `ows${k[0].toUpperCase()}${k.slice(1)}`;
      $(id).maxLength = max[k];
      $(id).oninput = (e) => edit(() => { c[k] = e.target.value; });
      bindPlainText(id);
    }
    // Anything but a whole number from 1 to 99 is kept as typed: the server says what is wrong when it is saved.
    $('owsValue').oninput = (e) => edit(() => { c.value = e.target.value === '' ? null : saleValue(e.target.value) ?? Number(e.target.value); });
    $('owsEnd').onchange = (e) => edit(() => { c.endDate = cleanYmd(e.target.value); });
    c.brands.forEach((_, i) => { $(`owsB${i}`).oninput = (e) => edit(() => { c.brands[i] = e.target.value; }); });
    $('owsBrands').onclick = (e) => {
      const row = e.target.closest('.slbrand'), mv = e.target.closest('.mv'), i = row ? +row.dataset.b : -1;
      if (mv) { const j = i + +mv.dataset.mv; redraw(() => { [c.brands[i], c.brands[j]] = [c.brands[j], c.brands[i]]; }, `owsB${j}`); }
      if (e.target.closest('.del') && c.brands.length > 1) redraw(() => c.brands.splice(i, 1), `owsB${Math.min(i, c.brands.length - 2)}`);
    };
    $('owsAdd').onclick = () => { if (c.brands.length < SALE_MAX_BRANDS) redraw(() => c.brands.push(''), `owsB${c.brands.length}`); };
    $('owsOwn').onchange = (e) => redraw(() => { if (e.target.checked) { const x = saleFooter(shownSale(c)); c.footer = { custom: true, line1: x.line1.slice(0, max.footer), line2: x.line2.slice(0, max.footer) }; } else delete c.footer; }, 'owsOwn');
    if (c.footer) for (const [id, k] of [['owsFoot1', 'line1'], ['owsFoot2', 'line2']]) { $(id).maxLength = max.footer; $(id).oninput = (e) => edit(() => { c.footer[k] = e.target.value; }); bindPlainText(id); }
    past();
  }

  // ── the images and their crop frames ─────────────────────────────────
  const boxOf = (o) => ownImageBox(E.design.layout, o);
  const drawSides = () => SIDES.forEach(([o]) => drawSide(o));
  function drawSide(o) {
    const root = $(`owfS-${o}`), [, name, icon] = SIDES.find(([x]) => x === o);
    const im = E.design.images[o], other = E.design.images[o === 'portrait' ? 'landscape' : 'portrait'], busy = E.busy.has(o);
    const [, , bw, bh] = boxOf(o);
    const note = busy ? 'Uploading…' : im ? '' : other ? `Shows the ${o === 'portrait' ? 'landscape' : 'portrait'} image whole` : 'No image yet';
    root.innerHTML = `<span class="hint ow-sh"><span class="ms">${icon}</span>${name}</span>
      <div class="ow-crop${im ? '' : ' none'}" style="aspect-ratio:${bw}/${bh}" ${im ? `tabindex="0" role="group" aria-label="${name} crop. Use the arrow keys to move the image."` : ''}>${im ? `<img src="${esc(im.url)}" alt="" draggable="false">` : `<span>${note}</span>`}</div>
      ${im ? `<label class="ow-zoom"><span class="ms" aria-hidden="true">zoom_in</span><input type="range" min="1" max="${MAX_ZOOM}" step="0.01" aria-label="${name} zoom"></label>` : ''}
      <div class="ow-acts"><input type="file" accept="image/png,image/jpeg,image/webp" id="owfF-${o}" hidden><button type="button" data-up ${busy ? 'disabled' : ''}><span class="ms">upload</span>${busy ? 'Uploading…' : im ? 'Replace' : 'Upload'}</button>${im && !busy ? '<button type="button" class="text" data-rm><span class="ms">delete</span>Remove</button>' : ''}</div>
      <span class="hint err" role="alert" ${E.errors[o] ? '' : 'hidden'}>${esc(E.errors[o] || '')}</span>`;
    const input = $(`owfF-${o}`);
    root.querySelector('[data-up]').onclick = () => input.click();
    input.onchange = () => { const f = input.files[0]; input.value = ''; if (f) upload(o, f); };
    const rm = root.querySelector('[data-rm]');
    if (rm) rm.onclick = () => { E.design.images[o] = null; delete E.errors[o]; drawSides(); changed(); $(`owfS-${o}`).querySelector('[data-up]').focus(); };
    if (im) bindCrop(root, o);
  }

  function bindCrop(root, o) {
    const frame = root.querySelector('.ow-crop'), img = frame.querySelector('img'), zoom = root.querySelector('input[type=range]');
    const [, , bw, bh] = boxOf(o), aspect = bw / bh, im = () => E.design.images[o];
    const place = () => {
      const r = coverRect(im(), 100 * aspect, 100); // the frame as 100 units high, written in percent of it
      Object.assign(img.style, { left: `${r.left / aspect}%`, top: `${r.top}%`, width: `${r.width / aspect}%`, height: `${r.height}%` });
    };
    const set = (v) => {
      E.design.images[o] = { ...im(), crop: cropFor(im(), aspect, v) };
      place(); changed('crop'); drawBar();
    };
    zoom.value = cropView(im(), aspect).zoom;
    zoom.oninput = () => set({ ...cropView(im(), aspect), zoom: +zoom.value });
    let from = null;
    frame.onpointerdown = (e) => { if (e.button) return; from = { x: e.clientX, y: e.clientY, view: cropView(im(), aspect), size: img.getBoundingClientRect() }; frame.setPointerCapture(e.pointerId); };
    frame.onpointermove = (e) => { if (from) set({ zoom: from.view.zoom, cx: from.view.cx - (e.clientX - from.x) / from.size.width, cy: from.view.cy - (e.clientY - from.y) / from.size.height }); };
    frame.onpointerup = frame.onpointercancel = () => { from = null; };
    frame.onkeydown = (e) => {
      const step = { ArrowLeft: [0.02, 0], ArrowRight: [-0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key];
      if (!step) return;
      e.preventDefault();
      const v = cropView(im(), aspect);
      set({ ...v, cx: v.cx + step[0], cy: v.cy + step[1] });
    };
    place();
  }

  async function upload(o, file) {
    const at = E, busy = at.busy;
    delete at.errors[o];
    busy.add(o); drawSide(o); drawBar();
    try {
      const saved = await api.uploadTemplateImage(at.pharmacyId, await prepareImage(file));
      if (at.busy !== busy) return; // cancelled meanwhile: the image was discarded with the rest
      const same = at.design.images[o] && at.design.images[o].width / at.design.images[o].height === saved.width / saved.height;
      at.design.images[o] = { ...saved, crop: same ? at.design.images[o].crop : null };
    } catch (e) {
      if (at.busy !== busy) return;
      at.errors[o] = e.message;
    }
    busy.delete(o);
    if (E !== at) return;
    drawSides(); changed();
  }

  return {
    refresh, reset, leave,
    /** Draw the list again: its page is shown, or what the previews show about the location changed. */
    redraw: draw,
    get open() { return !!E; },
    /** Whether the open template has copy whose effects can be played again. */
    get effects() { return !!E && blockSequence(E.design).length > 0; },
    /** What the preview plays while the form is open. */
    play: () => ownPlay({ id: E.id, name: E.name, design: E.design.sale ? { ...E.design, sale: shownSale(E.design.sale) } : E.design }),
    /** The template as saved, for Download MP4; null while there is something to save. */
    get saved() { return E && E.id && !dirty() && !E.busy.size ? { id: E.id, name: E.name } : null; },
  };
}
