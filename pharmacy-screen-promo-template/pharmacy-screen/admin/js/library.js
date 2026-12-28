// Templates: head office's landing page (REQUIREMENTS.md item 51, docs/USER-GUIDE.md → "Templates"). One card per
// template: a still preview in portrait (what most screens are), its name and code, Copy URL with the campaign's playback duration beside it, and, under the
// three dots, Edit, Duplicate and Delete (not on a built-in). New template starts one from any other, or from a layout.
// Last comes the Local promo card: the one campaign that plays each location's own promo. Only its URL is used here.
//
// Nothing here says a template is active or playing: Personalisation Hub Core decides which one plays, and when. On this
// page they are called templates; in the API each is a promotion (its code is the promoId).
//
//   GET    /api/admin/promotions, /api/admin/templates   (via onLoad)
//   POST   /api/admin/promotions                         {name, promoId, from} or {name, promoId, templateId, master}
//   DELETE /api/admin/promotions/{id}

import { esc } from '../../js/tokens.js';
import { renderScene } from '../../js/render.js';
import { LOCAL_PROMO_ID, OWN_SECONDS } from '../../js/own-templates.js';
import { slug, codeError, canDeletePromotion, playbackHelp, playbackSeconds, localPromoHelp } from './model.js';

/** Searching by name starts to help once there are more templates than this. */
const SEARCH_OVER = 12;
/** Not a template: locations make and manage what it plays, so it has a URL to copy and nothing to edit. */
const LOCAL = { id: LOCAL_PROMO_ID, name: 'Local promo', promoId: LOCAL_PROMO_ID };

/**
 * @param {object} o
 * @param {() => object[]} o.templates    the templates (promotion records), in the order to show them
 * @param {() => object[]} o.layouts      the designs a new template can start from: {id, name}
 * @param {(t: object) => {store: object, play: object}} o.previewOf  what the render engine draws for one
 * @param {(t: object) => number} o.secondsOf   the campaign's playback duration, in seconds
 * @param {(t: object) => string} o.urlOf       its campaign URL
 * @param {(t: object) => string} o.iconOf      its Material Symbol, shown if its preview can't be drawn
 * @param {() => Promise<() => void>} o.onLoad  read everything again; the answer puts it in place
 * @param {(body: {name: string, code: string, from?: string, layout?: string}) => Promise<object>} o.onCreate
 * @param {(t: object) => Promise<void>} o.onDelete
 * @param {(id: string) => void} o.onEdit
 * @param {() => void} o.onSettings
 * @param {(text: string) => Promise<boolean>} o.copyText  false when the browser refused
 */
export function createLibrary({ templates, layouts, previewOf, secondsOf, urlOf, iconOf, onLoad, onCreate, onDelete, onEdit, onSettings, copyText }) {
  const $ = (id) => document.getElementById(id);
  const root = $('tlView'), list = $('tlList');
  let ready = false, drawn = '', visit = 0; // visit: changes each time the page is left, so a late answer is dropped
  const byId = (id) => (id === LOCAL.id ? LOCAL : templates().find((t) => t.id === id));
  const cardOf = (id) => list.querySelector(`.tl-card[data-id="${CSS.escape(id)}"]`);

  // ── rendering ────────────────────────────────────────────────────────

  /** A card's code, Copy URL and playback duration, with `help` on where both go. */
  const urlHtml = (t, id, n, help) => `<code class="tl-code" title="Code: promo=${esc(t.promoId)}">${esc(t.promoId)}</code>
          <div class="tl-url"><button type="button" class="tl-copy" data-act="copy" aria-label="Copy URL of ${esc(t.name)}"><span class="ms">link</span><span class="tl-ctx">Copy URL</span></button>
            <span class="pbdur"><span class="ms" aria-hidden="true">timer</span><span class="pf-sr">Playback duration: </span><b>${n}s</b><span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="Where the URL and playback duration go" aria-describedby="${id}-t">info</span><span class="infotip" id="${id}-t" role="tooltip">${esc(help)}</span></span></span></div>
          <input type="text" class="cpfield" readonly hidden aria-label="Campaign URL of ${esc(t.name)}" value="${esc(urlOf(t))}">`;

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

  function cardHtml(t, i) {
    const n = secondsOf(t), id = `tl-${i}`;
    return `<article class="tl-card" data-id="${esc(t.id)}" aria-labelledby="${id}">
        <div class="tl-stage" aria-hidden="true"><div class="tl-screen" id="${id}-s"></div></div>
        <div class="tl-body">
          <div class="tl-top"><h2 id="${id}"><button type="button" class="tl-name" data-act="edit" title="${esc(t.name)}"><span>${esc(t.name)}</span></button></h2>
            <div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}-m" aria-label="More actions for ${esc(t.name)}" title="More actions"><span class="ms">more_horiz</span></button>
              <div class="pf-menu" role="menu" id="${id}-m" hidden><button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit</button><button type="button" role="menuitem" data-act="duplicate"><span class="ms">content_copy</span>Duplicate</button>${canDeletePromotion(t) ? '<button type="button" role="menuitem" data-act="delete"><span class="ms">delete</span>Delete</button>' : ''}</div></div></div>
          ${urlHtml(t, id, n, playbackHelp(n, 'template'))}
        </div>
      </article>`;
  }

  // The box is 9:16 like the 1080x1920 drawing, so its width alone sets the scale; unrounded, so no edge is lost.
  const fitStage = (stage) => { stage.firstElementChild.style.transform = `scale(${stage.getBoundingClientRect().width / 1080})`; };
  const sizes = new ResizeObserver((es) => es.forEach((e) => { if (e.target.isConnected) fitStage(e.target); else sizes.unobserve(e.target); }));

  /** Its opening scene, held still, drawn by the screen's own engine; its icon and name if that fails: never blank. */
  function drawPreview(card) {
    const t = byId(card.dataset.id), stage = card.querySelector('.tl-stage');
    if (!t || t === LOCAL || !stage) return;
    try {
      renderScene(stage.firstElementChild, { ...previewOf(t), orientation: 'portrait', scene: 0, enter: false });
    } catch (e) {
      stage.firstElementChild.className = 'tl-none';
      stage.firstElementChild.innerHTML = `<span class="ms">${esc(iconOf(t))}</span><span>${esc(t.name)}</span>`;
    }
    fitStage(stage);
  }
  const drawPreviews = () => { if (!root.hidden) list.querySelectorAll('.tl-card').forEach(drawPreview); };

  function render() {
    openMenu = null;
    const all = templates(), many = all.length > SEARCH_OVER;
    if (!many) $('tlQ').value = '';
    $('tlFind').hidden = !many;
    const q = $('tlQ').value.trim().toLowerCase(), named = (t) => t.name.toLowerCase().includes(q), shown = all.filter(named);
    $('tlCount').innerHTML = q ? `<b>${shown.length}</b> of ${all.length} templates` : `<b>${all.length}</b> template${all.length === 1 ? '' : 's'}`;
    sizes.disconnect();
    list.innerHTML = shown.map(cardHtml).join('') + (named(LOCAL) ? localHtml() : '') || `<span class="hint">${q ? 'No template has that name.' : 'No templates yet.'}</span>`;
    drawPreviews();
    list.querySelectorAll('.tl-stage').forEach((s) => sizes.observe(s));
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

  // ── the three-dots menus ─────────────────────────────────────────────

  let openMenu = null;
  function closeMenu(focusButton) {
    if (!openMenu) return;
    const { btn, menu } = openMenu;
    openMenu = null;
    menu.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (focusButton) btn.focus();
  }
  function toggleMenu(btn) {
    const same = openMenu && openMenu.btn === btn;
    closeMenu(false);
    if (same) return;
    openMenu = { btn, menu: btn.nextElementSibling };
    openMenu.menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
    openMenu.menu.firstElementChild.focus();
  }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.btn.parentElement.contains(e.target)) closeMenu(false); });
  root.addEventListener('keydown', (e) => {
    if (!openMenu) return;
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...openMenu.menu.children], at = items.indexOf(document.activeElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });

  list.addEventListener('click', (e) => {
    const card = e.target.closest('.tl-card'), t = card && byId(card.dataset.id);
    if (!t) return;
    const dots = e.target.closest('.pf-dots');
    if (dots) { toggleMenu(dots); return; }
    const act = e.target.closest('[data-act]');
    // The rest of the card opens the editor too, except around its own controls.
    if (!act && (t === LOCAL || e.target.closest('.tl-url, .cpfield, .pf-more'))) return;
    closeMenu(false);
    ({ edit: () => onEdit(t.id), copy: () => copy(card, t), duplicate: () => askNew(t), delete: () => askDelete(t) })[act ? act.dataset.act : 'edit']();
  });

  // ── New template, Duplicate ──────────────────────────────────────────

  const dlg = $('tlNew'), del = $('tlDel');
  for (const d of [dlg, del]) d.querySelector('[data-close]').onclick = () => d.close();
  let typedCode = false, opener = null;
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
  $('tlNewForm').onsubmit = async (e) => {
    e.preventDefault();
    const bad = [checkName() && 'tlName', checkCode(true) && 'tlCode'].filter(Boolean);
    if (bad.length) { $(bad[0]).focus(); return; }
    if ($('tlCreate').disabled) return;
    $('tlCreate').disabled = true;
    say($('tlNewErr'), '');
    try {
      const at = $('tlFrom').value.indexOf(':'), kind = $('tlFrom').value.slice(0, at);
      const t = await onCreate({ name: $('tlName').value.trim(), code: $('tlCode').value, [kind]: $('tlFrom').value.slice(at + 1) });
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
    if (openMenu || dlg.open || del.open || stateKey() === drawn) return;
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
    hide() { visit++; closeMenu(false); root.hidden = true; },
  };
}
