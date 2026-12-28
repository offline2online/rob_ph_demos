// On your screens: the page everyone lands on (REQUIREMENTS.md item 47, docs/USER-GUIDE.md → "On your screens"). It lists
// promotions by store, in the editor's tab order: a store user (Retail Admin), and an administrator's ?store= link, see
// one store; an administrator sees every store, or the one picked in the store drop-down.
//
// Each row is a promotion of one store: its name, the orientations it plays in, its state and, under the three dots,
// Edit, which opens it in the editor. Sales Promos, Morning, Afternoon and their clones have the Active / Inactive
// switch (model.js → hasActiveSwitch), which is the store's own declaration. Nothing here says a promotion is playing:
// only Personalisation Hub knows that, so Closed and Seasonal, which have no switch, say what decides them instead.
//
// Under a store's promotions, the templates it made itself (item 50), each with its state on the screens: Live now,
// Scheduled (and from when), Ended or Off, worked out on the store's own clock by the screen's evaluator
// (own-templates.js → screenState). Edit opens the template.
//
// The stores and promotions are the editor's own lists; refresh() reads the stores again, so a switch another person
// changed shows when the page is opened again or comes back into view.
//
//   GET  /api/admin/pharmacies                                       (via onLoad)
//   GET  /api/admin/own-templates                                    (via onLoad)
//   PUT  /api/admin/pharmacies/{id}/promotions/{promotionId}/state   the row's switch (via onSetState)

import { esc } from '../../js/tokens.js';
import { promotionState, hasActiveSwitch, orientationsOf, sinceText, baseOfTemplate } from './model.js';
import { screenState, stateHtml as ownStateHtml, templateIcon } from './own-templates.js';

const ALL = 'all';
const ORIENTATION = {
  portrait: { name: 'Portrait', icon: 'stay_current_portrait' },
  landscape: { name: 'Landscape', icon: 'stay_current_landscape' },
};

/**
 * @param {object} o
 * @param {() => object[]} o.stores      the pharmacies to list (one for a store user or a ?store= link)
 * @param {boolean} o.manyStores         an administrator's page: the store drop-down and a heading per store
 * @param {() => object[]} o.promotions  the promotions, in the editor's tab order
 * @param {() => object[]} o.templates   the templates (which promotions have a switch)
 * @param {(p: object) => string} o.iconOf  the Material Symbol the editor's tab shows for a promotion
 * @param {() => Promise<void>} o.onLoad    read the stores again
 * @param {(storeId: string, promotionId: string, active: boolean) => Promise<object>} o.onSetState  save the switch
 * @param {(storeId: string|null, promotionId: string|null, templateId?: string) => void} o.onEdit  open the editor on a
 *                                       store's promotion or own template, or (nulls, Manage templates) as it was
 * @param {(store: object) => object[]} o.ownTemplates  the templates a store made itself
 * @param {(store: object) => object|null} o.storeOf    what its schedules run on ({tz, sessions, special})
 */
export function createOverview({ stores, manyStores, promotions, templates, iconOf, onLoad, onSetState, onEdit, ownTemplates, storeOf }) {
  const $ = (id) => document.getElementById(id);
  const root = $('ovView');
  const O = { store: ALL, ready: false, changing: new Map() }; // changing: "<store id>/<promotion id>" -> {active}

  const keyOf = (s, p) => `${s.id}/${p.id}`;
  const stateOf = (s, p) => O.changing.get(keyOf(s, p)) || promotionState(s, p);
  const switchable = (p) => hasActiveSwitch(p, templates());
  const shown = () => (O.store === ALL ? stores() : stores().filter((s) => s.id === O.store));

  // ── rendering ────────────────────────────────────────────────────────

  function orientationHtml(orientations) {
    const list = orientations.map((o) => ORIENTATION[o]);
    const text = list.map((o, i) => (i ? o.name.toLowerCase() : o.name)).join(' and ');
    return `<div class="pr-or">${list.map((o) => `<span class="ms" aria-hidden="true">${o.icon}</span>`).join('')}<span>${text}</span></div>`;
  }

  function stateHtml(s, p) {
    if (!switchable(p)) {
      const seasonal = baseOfTemplate(templates(), p.templateId) === 'occasion';
      return `<span class="pr-set">${seasonal ? 'By season dates' : 'Set in Personalisation Hub'}</span>`;
    }
    const st = stateOf(s, p), since = sinceText(st.since);
    return `<button type="button" role="switch" class="pr-switch" aria-checked="${st.active}" aria-label="${esc(p.name)}${manyStores ? ` at ${esc(s.name)}` : ''} active"${since ? ` title="Since ${esc(since)}"` : ''}><span class="ph-switch" aria-hidden="true"></span><span class="pr-stl">${st.active ? 'Active' : 'Inactive'}</span></button>`;
  }

  function rowHtml(s, p) {
    const id = `ov-${s.id}-${p.id}`.replace(/[^A-Za-z0-9_-]/g, '_');
    return `<div class="pr" data-store="${esc(s.id)}" data-id="${esc(p.id)}" role="group" aria-labelledby="${id}">
        <div class="pr-in">
          <div class="pr-name"><span class="ms" aria-hidden="true">${esc(iconOf(p))}</span><span id="${id}">${esc(p.name)}</span></div>
          ${orientationHtml(orientationsOf(p))}
          <div class="pr-acts">
            ${stateHtml(s, p)}
            <div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}-m" aria-label="More actions for ${esc(p.name)}${manyStores ? ` at ${esc(s.name)}` : ''}" title="More actions"><span class="ms">more_horiz</span></button>
              <div class="pf-menu" role="menu" id="${id}-m" hidden><button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit</button></div></div>
          </div>
        </div>
      </div>`;
  }

  // ── the templates a store made itself ────────────────────────────────
  const OWN_HELP = 'Live now means it is launched and in schedule. Personalisation Hub decides which campaigns the screen plays.';
  const ownState = (t, store) => { const s = screenState(t, store); return `<span class="pr-own"${s.pending ? ' title="It has saved changes that are not on the screens."' : ''}>${ownStateHtml(s)}</span>`; };
  function ownHtml(s) {
    const list = ownTemplates(s);
    if (!list.length) return '';
    const store = list.some((t) => t.launch) ? storeOf(s) : null, tip = `ov-tip-${s.id}`.replace(/[^A-Za-z0-9_-]/g, '_');
    return `<h3 class="ov-own">Own templates <span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About the state of own templates" aria-describedby="${tip}">info</span><span class="infotip" id="${tip}" role="tooltip">${OWN_HELP}</span></span></h3>
      <div class="pf-own">${list.map((t) => {
        const id = `ov-${s.id}-t-${t.id}`.replace(/[^A-Za-z0-9_-]/g, '_');
        return `<div class="pr" data-store="${esc(s.id)}" data-template="${esc(t.id)}" role="group" aria-labelledby="${id}">
        <div class="pr-in">
          <div class="pr-name"><span class="ms" aria-hidden="true">${templateIcon(t.layout)}</span><span id="${id}">${esc(t.name)}</span></div>
          ${t.launch ? orientationHtml(t.launch.orientations) : ''}
          <div class="pr-acts">
            ${ownState(t, store)}
            <div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}-m" aria-label="More actions for ${esc(t.name)}${manyStores ? ` at ${esc(s.name)}` : ''}" title="More actions"><span class="ms">more_horiz</span></button>
              <div class="pf-menu" role="menu" id="${id}-m" hidden><button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit</button></div></div>
          </div>
        </div>
      </div>`; }).join('')}</div>`;
  }
  const countText = (list) => {
    const own = list.flatMap((s) => { const ts = ownTemplates(s), store = ts.some((t) => t.launch) ? storeOf(s) : null; return ts.map((t) => screenState(t, store).key); });
    const promos = promotions(), n = list.length * promos.length;
    const active = list.reduce((sum, s) => sum + promos.filter((p) => switchable(p) && stateOf(s, p).active).length, 0);
    return `${manyStores ? `<b>${list.length}</b> store${list.length === 1 ? '' : 's'} · ` : ''}<b>${n}</b> promotion${n === 1 ? '' : 's'} · <b>${active}</b> active${own.length ? ` · <b>${own.length}</b> own template${own.length === 1 ? '' : 's'} · <b>${own.filter((k) => k === 'live').length}</b> live now` : ''}`;
  };
  function renderCount() {
    const count = countText(shown());
    if ($('ovCount').innerHTML !== count) $('ovCount').innerHTML = count;
  }

  /**
   * The switches, the own templates' states and the count as they are now, in the rows already drawn: focus and an open
   * three-dots menu stay. Called when a switch changes, when the time moved on, and when a store's clock and hours arrive.
   */
  function drawStates() {
    if (root.hidden) return; // show() draws them again
    for (const row of root.querySelectorAll('.pr')) {
      const b = row.querySelector('.pr-switch');
      const s = stores().find((x) => x.id === row.dataset.store), p = promotions().find((x) => x.id === row.dataset.id);
      if (!b || !s || !p) continue;
      const st = stateOf(s, p), since = sinceText(st.since);
      b.setAttribute('aria-checked', String(st.active));
      b.querySelector('.pr-stl').textContent = st.active ? 'Active' : 'Inactive';
      if (since) b.title = `Since ${since}`; else b.removeAttribute('title');
    }
    for (const s of shown()) {
      const list = ownTemplates(s), store = list.some((t) => t.launch) ? storeOf(s) : null;
      for (const t of store ? list : []) {
        const el = root.querySelector(`.pr[data-store="${CSS.escape(s.id)}"][data-template="${CSS.escape(t.id)}"] .pr-own`), html = ownState(t, store);
        if (el && el.outerHTML !== html) el.outerHTML = html;
      }
    }
    renderCount();
  }
  setInterval(drawStates, 15000);

  function render() {
    openMenu = null;
    const list = shown(), promos = promotions();
    if (manyStores) {
      if (O.store !== ALL && !list.length) { O.store = ALL; render(); return; } // the store picked was deleted
      $('ovStore').innerHTML = `<option value="${ALL}">All stores</option>${stores().map((s) => `<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.storeCode)}</option>`).join('')}`;
      $('ovStore').value = O.store;
    }
    renderCount();
    if (!list.length) $('ovList').innerHTML = '<span class="hint">No stores yet. Add one under Manage templates, in Settings.</span>';
    else if (!promos.length && !list.some((s) => ownTemplates(s).length)) $('ovList').innerHTML = '<span class="hint">No promotions yet.</span>';
    else {
      $('ovList').innerHTML = list.map((s) => `<section class="ov-store"${manyStores ? ` aria-label="${esc(s.name)}"` : ' aria-labelledby="pageTitle"'}>
        ${manyStores ? `<h2 class="sect">${esc(s.name)} · ${esc(s.storeCode)}</h2>` : ''}
        ${promos.length ? `<div class="pf-own">${promos.map((p) => rowHtml(s, p)).join('')}</div>` : ''}
        ${ownHtml(s)}
      </section>`).join('');
    }
  }

  // ── messages ─────────────────────────────────────────────────────────

  function showErr(msg) { const e = $('ovErr'); e.textContent = msg || ''; e.hidden = !msg; }
  let liveTimer = 0;
  function announce(msg) {
    const e = $('ovLive');
    e.textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { e.textContent = msg; }, 30);
  }

  // ── Active / Inactive ────────────────────────────────────────────────

  const rowOf = (storeId, id) => root.querySelector(`.pr[data-store="${CSS.escape(storeId)}"][data-id="${CSS.escape(id)}"]`);

  /** Shown at once, saved, and put back with a message if the server refuses it. */
  async function setState(storeId, id, active) {
    const s = stores().find((x) => x.id === storeId), p = promotions().find((x) => x.id === id);
    if (!s || !p || !switchable(p) || O.changing.has(keyOf(s, p))) return;
    O.changing.set(keyOf(s, p), { active, since: null });
    drawStates();
    try {
      await onSetState(storeId, id, active);
      showErr('');
      announce(`${p.name} marked ${active ? 'active' : 'inactive'}.`);
    } catch (e) {
      showErr(`${p.name} was not marked ${active ? 'active' : 'inactive'}. ${e.message || ''}`.trim());
    }
    O.changing.delete(keyOf(s, p));
    drawStates();
  }

  // ── the three-dots menus ─────────────────────────────────────────────

  let openMenu = null;
  function closeMenu(focusButton) {
    if (!openMenu) return;
    const { btn, list } = openMenu;
    list.hidden = true; btn.setAttribute('aria-expanded', 'false');
    openMenu = null;
    if (focusButton) btn.focus();
  }
  function toggleMenu(btn) {
    const same = openMenu && openMenu.btn === btn;
    closeMenu(false);
    if (same) return;
    const list = btn.parentElement.querySelector('.pf-menu');
    list.hidden = false; btn.setAttribute('aria-expanded', 'true');
    openMenu = { btn, list };
    list.querySelector('[role=menuitem]').focus();
  }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.btn.parentElement.contains(e.target)) closeMenu(false); });
  root.addEventListener('keydown', (e) => { if (openMenu && e.key === 'Escape') { e.preventDefault(); closeMenu(true); } });

  root.addEventListener('click', (e) => {
    if (e.target.closest('#ovManage')) { onEdit(null, null); return; }
    const row = e.target.closest('.pr');
    if (!row) return;
    const { store, id, template } = row.dataset;
    const sw = e.target.closest('.pr-switch');
    if (sw) { setState(store, id, sw.getAttribute('aria-checked') !== 'true'); return; }
    const dots = e.target.closest('.pf-dots');
    if (dots) { toggleMenu(dots); return; }
    if (e.target.closest('[data-act=edit]')) { closeMenu(false); if (template) onEdit(store, null, template); else onEdit(store, id); }
  });
  $('ovStore').onchange = (e) => { O.store = e.target.value; render(); };

  async function refresh() {
    try {
      await onLoad();
      showErr('');
    } catch (e) {
      showErr(`The latest changes could not be loaded. ${e.message || ''}`.trim());
    }
    // A menu left open, or a switch being saved, is not pulled from under the person using it.
    if (!openMenu) {
      const el = document.activeElement, row = el && el.closest && el.closest('#ovView .pr'), cls = row && ['pr-switch', 'pf-dots'].find((c) => el.classList.contains(c));
      render();
      const { store, id, template } = (row && row.dataset) || {};
      const again = cls && (template ? root.querySelector(`.pr[data-store="${CSS.escape(store)}"][data-template="${CSS.escape(template)}"]`) : rowOf(store, id));
      if (again) again.querySelector(`.${cls}`).focus();
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !root.hidden) refresh(); });

  $('ovStore').hidden = !manyStores;
  return {
    get ready() { return O.ready; },
    get store() { return O.store; },
    refresh, drawStates,
    show() { render(); root.hidden = false; O.ready = true; },
    hide() { closeMenu(false); root.hidden = true; },
  };
}
