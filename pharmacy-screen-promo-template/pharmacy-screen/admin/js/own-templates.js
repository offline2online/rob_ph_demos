// The templates a location makes itself (REQUIREMENTS.md item 48, docs/USER-GUIDE.md → "Your templates"): the list with
// New template and, under three dots, Edit, Rename, Duplicate and Delete; and the form that fills one in. The page's own
// preview shows the template being filled in as it is, saved or not (editor.js asks for play()).
//
//   createOwnTemplates({ card, form, api, info, services, onChange }) -> { refresh, reset, leave, open, play, saved }
//
// info(): null for nothing to show (the master template, an unsaved location), else {pharmacyId, primary}.
// services(): the service library of the location's business type, grouped: [{category, services}].
// onChange(what): 'draft' when the template on the preview changed, 'effect' when a text effect or its order did (the
// preview plays again from the start), 'open' when the form opened or closed.
// The layouts, their text blocks and limits come from the server with the list, which decides what may be saved.

import { esc } from '../../js/tokens.js';
import { ownPlay, ownImageBox, coverRect, cropView, cropFor, EFFECTS, blockSequence } from '../../js/own-templates.js';
import { pt, bindPlainText } from './rich-text.js';
import { openPicker, closePicker } from './icon-picker.js';
import { prepareImage } from './image-prep.js';

const SIDES = [['portrait', 'Portrait', 'stay_current_portrait'], ['landscape', 'Landscape', 'stay_current_landscape']];
const LAYOUT_ICON = { 'full-image': 'image', 'image-headline': 'art_track', 'service-spotlight': 'medical_services' };
const MAX_ZOOM = 4;
const clone = (v) => JSON.parse(JSON.stringify(v));
/** A copy of a design with every text block's effect and order written out (a template saved before effects has neither). */
function withEffects(design) {
  const d = clone(design);
  blockSequence(d).forEach((b, i) => { d.text[b.id] = { ...d.text[b.id], effect: b.effect, order: i + 1 }; });
  return d;
}

export function createOwnTemplates({ card, form, api, info, services, onChange }) {
  const L = { key: '', data: null, error: '' };
  let seq = 0;
  let E = null; // the form: {pharmacyId, id, version, active, name, design, base (what is saved, as JSON), busy: Set, saving, errors}
  const $ = (id) => document.getElementById(id);

  card.innerHTML = `<div class="sc-head"><h2 class="sect" id="owH">Your templates <span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About your templates" aria-describedby="owTip">info</span><span class="infotip" id="owTip" role="tooltip">Templates made for this location only, highest priority first. The first Active one plays when Personalisation Hub plays the Local promo campaign, and saving it changes the screen. A new one is Inactive. Each plays for 10 seconds.</span></span></h2>
      <button type="button" id="owNew"><span class="ms">add</span>New template</button></div>
    <span class="hint" id="owCount" role="status"></span>
    <div class="pf-own ow-list" id="owList" hidden></div>
    <span class="hint err" id="owErr" role="alert" hidden></span>
    <dialog id="owPick" class="sc-dlg" aria-labelledby="owPickT"><div class="dlg-h"><h2 id="owPickT">New template</h2></div>
      <div class="dlg-b" id="owLayouts" role="group" aria-label="Pick a layout"></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Cancel</button></div></dialog>
    <dialog id="owName" class="sc-dlg" aria-labelledby="owNameT"><form id="owNameForm" novalidate><div class="dlg-h"><h2 id="owNameT">Rename template</h2></div>
      <div class="dlg-b"><label class="f"><span><i class="req">*</i> Name</span><input id="owNameIn" maxlength="80" autocomplete="off"></label><span class="hint err" id="owNameErr" role="alert" hidden></span></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Cancel</button><button type="submit" class="primary" id="owNameOk">Rename</button></div></form></dialog>
    <dialog id="owDel" class="sc-dlg" aria-labelledby="owDelT"><div class="dlg-h"><h2 id="owDelT"></h2></div>
      <div class="dlg-b"><span>It is deleted for good. This can't be undone.</span><span class="hint err" id="owDelErr" role="alert" hidden></span></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Cancel</button><button type="button" class="primary danger" id="owDelOk">Delete</button></div></dialog>`;
  // Outside the form, which is hidden while Settings is open.
  const guard = document.createElement('dialog');
  guard.id = 'owLeave'; guard.className = 'sc-dlg'; guard.setAttribute('aria-labelledby', 'owLeaveT');
  guard.innerHTML = `<div class="dlg-h"><h2 id="owLeaveT">Discard your changes?</h2></div><div class="dlg-b"><span>This template has changes that are not saved.</span></div>
    <div class="dlg-f"><span class="hint"></span><button type="button" data-close>Keep editing</button><button type="button" class="primary danger" id="owLeaveOk">Discard</button></div>`;
  document.body.append(guard);
  for (const d of [...card.querySelectorAll('dialog'), guard]) d.querySelector('[data-close]').onclick = () => d.close();

  const say = (el, m) => { el.textContent = m || ''; el.hidden = !m; };
  const layoutOf = (id) => ((L.data && L.data.layouts) || []).find((l) => l.id === id) || { id, name: id, blocks: [] };
  const here = (key) => key === L.key && !!info();

  // ── the list ─────────────────────────────────────────────────────────
  function draw() {
    const i = info(), d = L.data;
    card.hidden = !i || !!E;
    form.hidden = !i || !E;
    if (!i) return;
    closeMenu();
    const n = d ? d.templates.length : 0;
    $('owNew').disabled = !d || n >= d.limit;
    $('owNew').title = d && n >= d.limit ? `You have ${d.limit} templates, the most a location can have. Delete one to make room.` : '';
    $('owCount').innerHTML = d ? (n ? `<b>${n}</b> of ${d.limit} templates` : 'No templates yet.') : L.error ? '' : 'Loading…';
    say($('owErr'), L.error);
    $('owList').hidden = !n;
    $('owList').innerHTML = !d ? '' : d.templates.map((t) => `<div class="ow-row" data-id="${esc(t.id)}">
        <button type="button" class="ow-open" data-act="edit"><span class="ms" aria-hidden="true">${LAYOUT_ICON[t.design.layout] || 'dashboard'}</span><span class="ow-nm">${esc(t.name)}</span></button>
        <span class="hint">${esc(layoutOf(t.design.layout).name)}</span><span class="pill">${t.active ? 'Active' : 'Inactive'}</span>
        <div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for ${esc(t.name)}" title="More actions"><span class="ms">more_horiz</span></button>
          <div class="pf-menu" role="menu" hidden>${[['edit', 'edit_square', 'Edit'], ['rename', 'edit_note', 'Rename'], ['duplicate', 'content_copy', 'Duplicate'], ['delete', 'delete', 'Delete']].map(([act, icon, label]) => `<button type="button" role="menuitem" data-act="${act}"${act === 'duplicate' && n >= d.limit ? ' disabled' : ''}><span class="ms">${icon}</span>${label}</button>`).join('')}</div></div>
      </div>`).join('');
  }

  /** Load the location on screen; `force` reads it again. */
  async function refresh(force = false) {
    const i = info(), key = i ? i.pharmacyId : '';
    if (key === L.key && !force) { draw(); return; }
    const n = ++seq;
    if (key !== L.key) Object.assign(L, { key, data: null, error: '' });
    draw();
    if (!i) return;
    try {
      const d = await api.listOwnTemplates(key);
      if (n !== seq) return;
      L.data = d; L.error = '';
    } catch (e) {
      if (n !== seq) return;
      L.error = e.message;
    }
    draw();
  }

  let menu = null; // {btn, list}
  function closeMenu(focus) {
    if (!menu) return;
    const { btn, list } = menu;
    menu = null; list.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (focus) btn.focus();
  }
  document.addEventListener('click', (e) => { if (menu && !menu.btn.parentElement.contains(e.target)) closeMenu(); });
  card.addEventListener('keydown', (e) => {
    if (!menu) return;
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...menu.list.querySelectorAll('button:not([disabled])')], at = items.indexOf(document.activeElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });
  $('owList').onclick = (e) => {
    const row = e.target.closest('.ow-row'), dots = e.target.closest('.pf-dots'), act = e.target.closest('[data-act]');
    if (!row) return;
    if (dots) {
      const same = menu && menu.btn === dots;
      closeMenu();
      if (!same) { menu = { btn: dots, list: dots.nextElementSibling }; menu.list.hidden = false; dots.setAttribute('aria-expanded', 'true'); menu.list.firstElementChild.focus(); }
      return;
    }
    const t = act && L.data.templates.find((x) => x.id === row.dataset.id);
    if (!t) return;
    closeMenu();
    ({ edit: () => start(t), rename: () => askName(t), duplicate: () => duplicate(t), delete: () => askDelete(t) })[act.dataset.act]();
  };

  /** Take a saved template into the list. */
  function take(t) {
    const at = L.data.templates.findIndex((x) => x.id === t.id);
    if (at < 0) L.data.templates.push(t); else L.data.templates[at] = t;
  }

  async function duplicate(t) {
    const key = L.key;
    try {
      const copy = await api.duplicateOwnTemplate(key, t.id);
      if (!here(key)) return;
      take(copy); L.error = '';
    } catch (e) { if (here(key)) L.error = e.message; }
    draw();
  }

  /** A dialog's one action: the button waits for it, the dialog closes when it worked, and says why when it did not. */
  async function act(dialog, button, err, run) {
    if (button.disabled) return;
    const key = L.key;
    button.disabled = true;
    try {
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

  $('owNew').onclick = () => {
    $('owLayouts').innerHTML = L.data.layouts.map((l) => `<button type="button" class="ow-layout" data-l="${esc(l.id)}"><span class="ms" aria-hidden="true">${LAYOUT_ICON[l.id] || 'dashboard'}</span><span class="svct"><b>${esc(l.name)}</b><span>${esc(l.about)}</span></span></button>`).join('');
    $('owPick').showModal();
  };
  $('owLayouts').onclick = (e) => {
    const b = e.target.closest('[data-l]');
    if (!b) return;
    $('owPick').close();
    const l = layoutOf(b.dataset.l);
    start({ id: null, name: '', design: { layout: l.id, showLogo: true, images: { portrait: null, landscape: null }, ...(l.service ? { service: null } : {}), text: Object.fromEntries(l.blocks.map((x) => [x.id, { text: '' }])) } });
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
    draw();
    onChange('open');
    if (!focus) return;
    const row = id && card.querySelector(`.ow-row[data-id="${CSS.escape(id)}"] .ow-open`);
    (row || $('owNew')).focus();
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
    form.innerHTML = `<div class="ow-top"><button type="button" class="text" id="owfBack"><span class="ms">arrow_back</span>Your templates</button><span class="pill">${E.active ? 'Active' : 'Inactive'}</span></div>
      <div class="sect"><span>${esc(l.name)}</span></div>
      <label class="f"><span><i class="req">*</i> Name</span><input id="owfName" maxlength="80" autocomplete="off" value="${esc(E.name)}"></label>
      ${svc}
      <div class="slot"><div class="slot-h">${l.image === 'required' ? 'Image' : 'Image (optional)'} <span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About images" aria-describedby="owfImgTip">info</span><span class="infotip" id="owfImgTip" role="tooltip">PNG, JPEG or WebP, up to 20 MB. Add one for each way your screens hang. With only one, the other shows it whole over a blurred background. Drag an image to choose the part that shows.</span></span></div>
        <div class="ow-sides">${SIDES.map(([o]) => `<div class="ow-side" id="owfS-${o}"></div>`).join('')}</div></div>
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
    drawSides(); drawBar();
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
    get open() { return !!E; },
    /** Whether the open template has copy whose effects can be played again. */
    get effects() { return !!E && blockSequence(E.design).length > 0; },
    /** What the preview plays while the form is open. */
    play: () => ownPlay({ id: E.id, name: E.name, design: E.design }),
    /** The template as saved, for Download MP4; null while there is something to save. */
    get saved() { return E && E.id && !dirty() && !E.busy.size ? { id: E.id, name: E.name } : null; },
  };
}
