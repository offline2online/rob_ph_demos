// On your screens: the page a store user (Retail Admin), and an administrator's ?store= link, land on (REQUIREMENTS.md
// item 47, docs/USER-GUIDE.md → "On your screens"). It lists that one store's promotions, in the editor's tab order.
// (An administrator lands on Templates instead: js/library.js.)
//
// Each row is a promotion: its name, the orientations it plays in, its state and, under the three dots,
// Edit, which opens it in the editor. Sales Promos, Morning, Afternoon and their clones have the Active / Inactive
// switch (model.js → hasActiveSwitch), which is the store's own declaration. Nothing here says a promotion is playing:
// only Personalisation Hub knows that, so Closed and the day templates (Christmas, …), which have no switch, say what decides them instead.
//
// The store and promotions are the editor's own records; refresh() reads the store again, so a switch another person
// changed shows when the page is opened again or comes back into view.
//
//   GET  /api/admin/pharmacies                                       (via onLoad)
//   PUT  /api/admin/pharmacies/{id}/promotions/{promotionId}/state   the row's switch (via onSetState)

import { esc } from '../../js/tokens.js';
import { promotionState, hasActiveSwitch, orientationsOf, sinceText } from './model.js';

const ORIENTATION = {
  portrait: { name: 'Portrait', icon: 'stay_current_portrait' },
  landscape: { name: 'Landscape', icon: 'stay_current_landscape' },
};

/**
 * @param {object} o
 * @param {() => object} o.store         the pharmacy
 * @param {() => object[]} o.promotions  the promotions, in the editor's tab order
 * @param {() => object[]} o.templates   the templates (which promotions have a switch)
 * @param {(p: object) => string} o.iconOf  the Material Symbol the editor's tab shows for a promotion
 * @param {() => Promise<void>} o.onLoad    read the store again
 * @param {(promotionId: string, active: boolean) => Promise<object>} o.onSetState  save the switch
 * @param {(promotionId: string|null) => void} o.onEdit  open the editor on a promotion, or (null, Manage templates) as it was
 */
export function createOverview({ store, promotions, templates, iconOf, onLoad, onSetState, onEdit }) {
  const $ = (id) => document.getElementById(id);
  const root = $('ovView');
  const O = { ready: false, changing: new Map() }; // changing: promotion id -> {active}

  const stateOf = (p) => O.changing.get(p.id) || promotionState(store(), p);
  const switchable = (p) => hasActiveSwitch(p, templates());

  // ── rendering ────────────────────────────────────────────────────────

  function orientationHtml(p) {
    const list = orientationsOf(p).map((o) => ORIENTATION[o]);
    const text = list.map((o, i) => (i ? o.name.toLowerCase() : o.name)).join(' and ');
    return `<div class="pr-or">${list.map((o) => `<span class="ms" aria-hidden="true">${o.icon}</span>`).join('')}<span>${text}</span></div>`;
  }

  function stateHtml(p) {
    if (!switchable(p)) {
      return '<span class="pr-set">Set in Personalisation Hub</span>';
    }
    const st = stateOf(p), since = sinceText(st.since);
    return `<button type="button" role="switch" class="pr-switch" aria-checked="${st.active}" aria-label="${esc(p.name)} active"${since ? ` title="Since ${esc(since)}"` : ''}><span class="ph-switch" aria-hidden="true"></span><span class="pr-stl">${st.active ? 'Active' : 'Inactive'}</span></button>`;
  }

  function rowHtml(p) {
    const id = `ov-${p.id}`.replace(/[^A-Za-z0-9_-]/g, '_');
    return `<div class="pr" data-id="${esc(p.id)}" role="group" aria-labelledby="${id}">
        <div class="pr-in">
          <div class="pr-name"><span class="ms" aria-hidden="true">${esc(iconOf(p))}</span><span id="${id}">${esc(p.name)}</span></div>
          ${orientationHtml(p)}
          <div class="pr-acts">
            ${stateHtml(p)}
            <div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}-m" aria-label="More actions for ${esc(p.name)}" title="More actions"><span class="ms">more_horiz</span></button>
              <div class="pf-menu" role="menu" id="${id}-m" hidden><button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit</button></div></div>
          </div>
        </div>
      </div>`;
  }

  function renderCount() {
    const promos = promotions(), n = promos.length, active = promos.filter((p) => switchable(p) && stateOf(p).active).length;
    $('ovCount').innerHTML = `<b>${n}</b> promotion${n === 1 ? '' : 's'} · <b>${active}</b> active`;
  }

  /** The switches and the count as they are now, in the rows already drawn: focus and an open three-dots menu stay. */
  function drawStates() {
    for (const row of root.querySelectorAll('.pr')) {
      const b = row.querySelector('.pr-switch');
      const p = promotions().find((x) => x.id === row.dataset.id);
      if (!b || !p) continue;
      const st = stateOf(p), since = sinceText(st.since);
      b.setAttribute('aria-checked', String(st.active));
      b.querySelector('.pr-stl').textContent = st.active ? 'Active' : 'Inactive';
      if (since) b.title = `Since ${since}`; else b.removeAttribute('title');
    }
    renderCount();
  }

  function render() {
    openMenu = null;
    const promos = promotions();
    renderCount();
    $('ovList').innerHTML = promos.length ? `<div class="pf-own">${promos.map(rowHtml).join('')}</div>` : '<span class="hint">No promotions yet.</span>';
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

  const rowOf = (id) => root.querySelector(`.pr[data-id="${CSS.escape(id)}"]`);

  /** Shown at once, saved, and put back with a message if the server refuses it. */
  async function setState(id, active) {
    const p = promotions().find((x) => x.id === id);
    if (!p || !switchable(p) || O.changing.has(id)) return;
    O.changing.set(id, { active, since: null });
    drawStates();
    try {
      await onSetState(id, active);
      showErr('');
      announce(`${p.name} marked ${active ? 'active' : 'inactive'}.`);
    } catch (e) {
      showErr(`${p.name} was not marked ${active ? 'active' : 'inactive'}. ${e.message || ''}`.trim());
    }
    O.changing.delete(id);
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
    if (e.target.closest('#ovManage')) { onEdit(null); return; }
    const row = e.target.closest('.pr');
    if (!row) return;
    const { id } = row.dataset;
    const sw = e.target.closest('.pr-switch');
    if (sw) { setState(id, sw.getAttribute('aria-checked') !== 'true'); return; }
    const dots = e.target.closest('.pf-dots');
    if (dots) { toggleMenu(dots); return; }
    if (e.target.closest('[data-act=edit]')) { closeMenu(false); onEdit(id); }
  });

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
      const again = cls && rowOf(row.dataset.id);
      if (again) again.querySelector(`.${cls}`).focus();
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !root.hidden) refresh(); });

  return {
    get ready() { return O.ready; },
    refresh,
    show() { render(); root.hidden = false; O.ready = true; },
    hide() { closeMenu(false); root.hidden = true; },
  };
}
