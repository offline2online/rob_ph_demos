// Templates: head office's landing page (REQUIREMENTS.md item 51, docs/USER-GUIDE.md → "Templates"). One card per
// template: a still preview in portrait (what most screens are), its name and code, Copy URL with the campaign's playback duration beside it, and, under the
// three dots, Edit, Available to (which business types it is for; its card names them unless it is for all), Duplicate and
// Delete (not on a built-in). New template starts one from any other, or from a layout.
// Last comes the Local promo card: the one campaign that plays each location's own promo. Only its URL is used here.
//
// Nothing here says a template is active or playing: Personalisation Hub Core decides which one plays, and when. On this
// page they are called templates; in the API each is a promotion (its code is the promoId).
//
//   GET    /api/admin/promotions, /api/admin/templates   (via onLoad)
//   POST   /api/admin/promotions                         {name, promoId, availableTo, from} or {name, promoId, availableTo, templateId, master}
//   PATCH  /api/admin/promotions/{id}                    {availableTo}
//   DELETE /api/admin/promotions/{id}

import { esc } from '../../js/tokens.js';
import { LOCAL_PROMO_ID, OWN_SECONDS } from '../../js/own-templates.js';
import { createMenus } from './menus.js';
import { cardHtml, actOf, drawStill, keepFitted } from './cards.js';
import { slug, codeError, canDeletePromotion, typesShown, playbackHelp, playbackSeconds, localPromoHelp } from './model.js';

/** Searching by name starts to help once there are more templates than this. */
const SEARCH_OVER = 12;
/** Not a template: locations make and manage what it plays, so it has a URL to copy and nothing to edit. */
const LOCAL = { id: LOCAL_PROMO_ID, name: 'Local promo', promoId: LOCAL_PROMO_ID };

/**
 * @param {object} o
 * @param {() => object[]} o.templates    the templates (promotion records), in the order to show them
 * @param {() => object[]} o.layouts      the designs a new template can start from: {id, name}
 * @param {() => {id: string, name: string}[]} o.types  the business types
 * @param {(t: object) => {store: object, play: object}} o.previewOf  what the render engine draws for one
 * @param {(t: object) => number} o.secondsOf   the campaign's playback duration, in seconds
 * @param {(t: object) => string} o.urlOf       its campaign URL
 * @param {(t: object) => string} o.iconOf      its Material Symbol, shown if its preview can't be drawn
 * @param {() => Promise<() => void>} o.onLoad  read everything again; the answer puts it in place
 * @param {(body: {name: string, code: string, availableTo: string[], from?: string, layout?: string}) => Promise<object>} o.onCreate
 * @param {(t: object, availableTo: string[]) => Promise<void>} o.onAvailable
 * @param {(t: object) => Promise<void>} o.onDelete
 * @param {(id: string) => void} o.onEdit
 * @param {() => void} o.onSettings
 * @param {(text: string) => Promise<boolean>} o.copyText  false when the browser refused
 */
export function createLibrary({ templates, layouts, types, previewOf, secondsOf, urlOf, iconOf, onLoad, onCreate, onAvailable, onDelete, onEdit, onSettings, copyText }) {
  const $ = (id) => document.getElementById(id);
  const root = $('tlView'), list = $('tlList');
  let ready = false, drawn = '', visit = 0; // visit: changes each time the page is left, so a late answer is dropped
  const byId = (id) => (id === LOCAL.id ? LOCAL : templates().find((t) => t.id === id));
  const cardOf = (id) => list.querySelector(`.tl-card[data-id="${CSS.escape(id)}"]`);

  // ── rendering ────────────────────────────────────────────────────────

  /** A card's code, Copy URL and playback duration, with `help` on where both go. */
  const urlHtml = (t, id, n, help) => `<code class="tl-code" title="Code: promo=${esc(t.promoId)}">${esc(t.promoId)}</code>
          <div class="tl-url" data-keep><button type="button" class="tl-copy" data-act="copy" aria-label="Copy URL of ${esc(t.name)}"><span class="ms">link</span><span class="tl-ctx">Copy URL</span></button>
            <span class="pbdur"><span class="ms" aria-hidden="true">timer</span><span class="pf-sr">Playback duration: </span><b>${n}s</b><span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="Where the URL and playback duration go" aria-describedby="${id}-t">info</span><span class="infotip" id="${id}-t" role="tooltip">${esc(help)}</span></span></span></div>
          <input type="text" class="cpfield" data-keep readonly hidden aria-label="Campaign URL of ${esc(t.name)}" value="${esc(urlOf(t))}">`;

  function localHtml() {
    const n = playbackSeconds(OWN_SECONDS);
    return `<article class="tl-card tl-local" data-id="${LOCAL.id}" aria-labelledby="tl-local">
        <div class="tl-stage" aria-hidden="true"><div class="tl-none"><span class="ms">storefront</span><span>Each location's own promo</span></div></div>
        <div class="tl-body">
          <div class="tl-top"><h2 id="tl-local">${LOCAL.name}</h2></div>
          ${urlHtml(LOCAL, 'tl-local', n, localPromoHelp(n))}
        </div>
      </article>`;
  }

  const templateHtml = (t, i) => {
    const n = secondsOf(t), at = `tl-${i}`, only = typesShown(types(), t);
    return cardHtml({ id: t.id, at, name: t.name, under: (only.length ? `<div class="tl-types"><span class="pf-sr">Available to: </span><span class="pill">${esc(only.join(', '))}</span></div>` : '') + urlHtml(t, at, n, playbackHelp(n, 'template')),
      items: [['edit', 'edit_square', 'Edit'], ['available', 'storefront', 'Available to'], ['duplicate', 'content_copy', 'Duplicate'], ...(canDeletePromotion(t) ? [['delete', 'delete', 'Delete']] : [])] });
  };

  function drawPreview(card) {
    const t = byId(card.dataset.id), stage = card.querySelector('.tl-stage');
    if (t === LOCAL) keepFitted(stage);
    else if (t) { let p; drawStill(stage, { play: () => (p = previewOf(t)).play, store: () => p.store, icon: iconOf(t), name: t.name }); }
  }
  const drawPreviews = () => { if (!root.hidden) list.querySelectorAll('.tl-card').forEach(drawPreview); };

  function render() {
    menus.close();
    const all = templates(), many = all.length > SEARCH_OVER;
    if (!many) $('tlQ').value = '';
    $('tlFind').hidden = !many;
    const q = $('tlQ').value.trim().toLowerCase(), named = (t) => t.name.toLowerCase().includes(q), shown = all.filter(named);
    $('tlCount').innerHTML = q ? `<b>${shown.length}</b> of ${all.length} templates` : `<b>${all.length}</b> template${all.length === 1 ? '' : 's'}`;
    list.innerHTML = shown.map(templateHtml).join('') + (named(LOCAL) ? localHtml() : '') || `<span class="hint">${q ? 'No template has that name.' : 'No templates yet.'}</span>`;
    drawPreviews();
    drawn = stateKey();
  }
  /** What the cards show, without who saved a record when: that alone redraws nothing under a click. */
  const stateKey = () => JSON.stringify([templates(), layouts()], (k, v) => (k === 'updatedAt' || k === 'updatedBy' ? undefined : v));

  // ── messages ─────────────────────────────────────────────────────────

  const say = (el, m) => { el.textContent = m || ''; el.hidden = !m; };
  let liveTimer = 0;
  function announce(msg) {
    $('tlLive').textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { $('tlLive').textContent = msg; }, 30);
  }

  // ── Copy URL ─────────────────────────────────────────────────────────

  const copying = new WeakMap();
  async function copy(card, t) {
    const b = card.querySelector('.tl-copy'), field = card.querySelector('.cpfield'), label = b.querySelector('.tl-ctx'), icon = b.firstElementChild;
    const ok = await copyText(urlOf(t));
    field.hidden = ok;
    if (ok) b.focus(); else { field.focus(); field.select(); }
    const key = /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent) ? '⌘C' : 'Ctrl+C';
    label.textContent = ok ? 'Copied' : `Press ${key}`; icon.textContent = ok ? 'check' : 'link';
    announce(ok ? `Campaign URL of ${t.name} copied.` : `The URL could not be copied. Press ${key} to copy it from the field.`);
    clearTimeout(copying.get(b));
    copying.set(b, setTimeout(() => { label.textContent = 'Copy URL'; icon.textContent = 'link'; }, ok ? 1600 : 4000));
  }

  const menus = createMenus(list);
  list.addEventListener('click', (e) => {
    const card = e.target.closest('.tl-card'), t = card && byId(card.dataset.id), act = t && actOf(e);
    if (!act || (t === LOCAL && act === 'edit')) return;
    menus.close();
    ({ edit: () => onEdit(t.id), copy: () => copy(card, t), available: () => askTypes(t), duplicate: () => askNew(t), delete: () => askDelete(t) })[act]();
  });

  // ── Available to ─────────────────────────────────────────────────────

  /** The tick boxes of a dialog (`box`, its message `err`): at least one business type. */
  function typeBoxes(box, err) {
    const all = () => [...box.querySelectorAll('input')], ids = () => all().filter((x) => x.checked).map((x) => x.value);
    const check = () => {
      const m = ids().length ? '' : 'Choose at least one business type.';
      say(err, m);
      for (const x of all()) x.setAttribute('aria-invalid', String(!!m));
      return m;
    };
    box.addEventListener('change', check);
    return { ids, check, focus: () => all()[0].focus(),
      draw(on) { box.innerHTML = types().map((x) => `<label class="chk"><input type="checkbox" value="${esc(x.id)}" aria-describedby="${err.id}"${!on || on.includes(x.id) ? ' checked' : ''}>${esc(x.name)}</label>`).join(''); say(err, ''); } };
  }
  const avail = $('tlAvail'), availTypes = typeBoxes($('tlAvailTypes'), $('tlAvailTypesErr'));
  let availOf = null;
  function askTypes(t) {
    availOf = t;
    $('tlAvailT').textContent = t.name;
    availTypes.draw(t.availableTo);
    say($('tlAvailErr'), '');
    avail.showModal();
    availTypes.focus();
  }
  $('tlAvailForm').onsubmit = async (e) => {
    e.preventDefault();
    if (availTypes.check()) { availTypes.focus(); return; }
    if ($('tlAvailOk').disabled) return;
    const t = availOf, ids = availTypes.ids();
    $('tlAvailOk').disabled = true;
    say($('tlAvailErr'), '');
    try {
      if (ids.join() !== (t.availableTo || []).join()) await onAvailable(t, ids);
      render();
      avail.close();
      announce(`${t.name} is available to ${types().filter((x) => ids.includes(x.id)).map((x) => x.name).join(', ')}.`);
    } catch (err) { say($('tlAvailErr'), err.message); } finally { $('tlAvailOk').disabled = false; }
  };
  avail.addEventListener('close', () => { const c = availOf && cardOf(availOf.id); availOf = null; if (c) c.querySelector('.pf-dots').focus(); });

  // ── New template, Duplicate ──────────────────────────────────────────

  const dlg = $('tlNew'), del = $('tlDel'), newTypes = typeBoxes($('tlNewTypes'), $('tlNewTypesErr'));
  for (const d of [dlg, del, avail]) d.querySelector('[data-close]').onclick = () => d.close();
  let typedCode = false, typedTypes = false, opener = null; // typed…: set by hand, so no longer suggested
  /** The code's message, under its field; `now`: also when nothing is typed yet (Create was pressed). */
  function checkCode(now) {
    const v = $('tlCode').value, m = v || now ? codeError(v, templates()) : '';
    say($('tlCodeErr'), m);
    $('tlCode').setAttribute('aria-invalid', String(!!m));
    return m;
  }
  function checkName() {
    const m = $('tlName').value.trim() ? '' : 'Add a name.';
    say($('tlNameErr'), m);
    $('tlName').setAttribute('aria-invalid', String(!!m));
    return m;
  }
  function askNew(from) {
    const opt = (kind, x, on) => `<option value="${kind}:${esc(x.id)}" ${on ? 'selected' : ''}>${esc(x.name)}</option>`;
    $('tlNewT').textContent = from ? `Duplicate ${from.name}` : 'New template';
    $('tlFrom').innerHTML = `<optgroup label="Templates">${templates().map((t) => opt('from', t, from && t.id === from.id)).join('')}</optgroup>`
      + `<optgroup label="Layouts">${layouts().map((l, i) => opt('layout', l, !from && !i)).join('')}</optgroup>`;
    typedTypes = false; newTypes.draw(from && from.availableTo);
    $('tlFromRow').hidden = !!from; // a duplicate starts from the one it was asked on
    $('tlName').value = from ? `${from.name.slice(0, 113)} (copy)` : '';
    $('tlCode').value = slug($('tlName').value);
    typedCode = false; opener = document.activeElement;
    for (const id of ['tlNameErr', 'tlCodeErr', 'tlNewErr']) say($(id), '');
    for (const id of ['tlName', 'tlCode']) $(id).setAttribute('aria-invalid', 'false');
    if (from) checkCode();
    dlg.showModal();
    $('tlName').focus(); $('tlName').select();
  }
  $('tlName').oninput = () => {
    if (!$('tlNameErr').hidden) checkName();
    if (!typedCode) { $('tlCode').value = slug($('tlName').value); checkCode(); }
  };
  // Emptied, it follows the name again.
  $('tlCode').oninput = () => { typedCode = !!$('tlCode').value; checkCode(); };
  $('tlNewTypes').addEventListener('change', () => { typedTypes = true; });
  // A copy starts with its original's business types, a layout with all of them.
  $('tlFrom').onchange = () => { const [kind, id] = startFrom(); if (!typedTypes) newTypes.draw(kind === 'from' ? byId(id).availableTo : null); };
  const startFrom = () => { const v = $('tlFrom').value, at = v.indexOf(':'); return [v.slice(0, at), v.slice(at + 1)]; };
  $('tlNewForm').onsubmit = async (e) => {
    e.preventDefault();
    const bad = [checkName() && 'tlName', checkCode(true) && 'tlCode'].filter(Boolean);
    const noType = newTypes.check();
    if (bad.length) { $(bad[0]).focus(); return; }
    if (noType) { newTypes.focus(); return; }
    if ($('tlCreate').disabled) return;
    $('tlCreate').disabled = true;
    say($('tlNewErr'), '');
    try {
      const [kind, id] = startFrom();
      const t = await onCreate({ name: $('tlName').value.trim(), code: $('tlCode').value, availableTo: newTypes.ids(), [kind]: id });
      opener = null;
      dlg.close();
      $('tlQ').value = '';
      render();
      const card = cardOf(t.id);
      if (card) { card.scrollIntoView({ block: 'nearest' }); card.querySelector('.tl-name').focus({ preventScroll: true }); }
      announce(`${t.name} added.`);
    } catch (err) {
      // Taken or reserved meanwhile: said on the code.
      const onCode = ['duplicate-promo-id', 'reserved-promo-id'].includes(err.code);
      say($(onCode ? 'tlCodeErr' : 'tlNewErr'), err.message);
      if (onCode) { $('tlCode').setAttribute('aria-invalid', 'true'); $('tlCode').focus(); }
    } finally { $('tlCreate').disabled = false; }
  };
  dlg.addEventListener('close', () => { const o = opener; opener = null; const b = o && o.closest('.pf-more') ? o.closest('.pf-more').firstElementChild : o; if (b && b.isConnected) b.focus(); });

  // ── Delete ───────────────────────────────────────────────────────────

  let target = null;
  function askDelete(t) {
    target = t;
    $('tlDelT').textContent = `Delete ${t.name}?`;
    say($('tlDelErr'), '');
    del.showModal();
    del.querySelector('[data-close]').focus();
  }
  $('tlDelOk').onclick = async () => {
    if ($('tlDelOk').disabled) return;
    const t = target;
    $('tlDelOk').disabled = true;
    try {
      await onDelete(t);
      target = null;
      del.close();
      render();
      $('tlAdd').focus();
      announce(`${t.name} deleted.`);
    } catch (e) { say($('tlDelErr'), e.message); } finally { $('tlDelOk').disabled = false; }
  };
  del.addEventListener('close', () => { const c = target && cardOf(target.id); if (c) c.querySelector('.pf-dots').focus(); });

  // ── the page ─────────────────────────────────────────────────────────

  $('tlAdd').onclick = () => askNew(null);
  $('tlSet').onclick = () => onSettings();
  $('tlQ').oninput = render;

  /** Read everything again. An answer that comes after the page was left is dropped: the editor holds these records. */
  async function refresh() {
    const v = visit;
    try {
      const apply = await onLoad();
      if (v !== visit) return;
      apply();
      say($('tlErr'), '');
    } catch (e) {
      if (v === visit) say($('tlErr'), `The latest changes could not be loaded. ${e.message || ''}`.trim());
      return;
    }
    // Nothing is redrawn under the person using it: an open menu or dialog, or a page that already shows the answer.
    if (menus.open || dlg.open || del.open || avail.open || stateKey() === drawn) return;
    const card = document.activeElement && document.activeElement.closest('.tl-card'), id = card && card.dataset.id;
    const cls = id && ['tl-name', 'tl-copy', 'pf-dots'].find((c) => document.activeElement.classList.contains(c));
    render();
    const again = cls && cardOf(id);
    if (again) again.querySelector(`.${cls}`).focus();
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !root.hidden) refresh(); });
  // The copy is fitted by measuring it, so once more when the fonts are in.
  try { document.fonts.ready.then(drawPreviews); document.fonts.addEventListener('loadingdone', drawPreviews); } catch (e) { /* drawn as it is */ }

  return {
    get ready() { return ready; },
    refresh,
    /** `focusId`: the template to come back to. */
    show(focusId) {
      root.hidden = false;
      render();
      ready = true;
      const card = focusId && cardOf(focusId);
      if (card) { card.scrollIntoView({ block: 'center' }); card.querySelector('.tl-name').focus({ preventScroll: true }); }
    },
    hide() { visit++; menus.close(); root.hidden = true; },
  };
}
