// Promo Performance: the page a store user lands on when they open the editor from Retail Admin
// (REQUIREMENTS.md item 34, docs/USER-GUIDE.md → "Promo Performance"). Staff tap "Log an enquiry" or "Log a sale"
// whenever a customer asks about, or buys, something a promotion on the screens is about. One tap is one event; no
// product, quantity or value is asked. The numbers come from the config API (config-api/src/promo-performance.js):
//
//   GET  /api/admin/brand-campaigns              head office's brand campaigns (read-only here)
//   GET  /api/admin/promo-totals?storeCode=…     Today / This week / Totals to date, per promotion, this store only
//   POST /api/admin/promo-taps                   one enquiry or sale
//   POST /api/admin/promo-taps/undo              take back this store's last enquiry (or sale) for one promotion
//
// A tap shows at once (the counts go up before the server answers) and is taken back with a message if the server
// refuses it. Undo is possible only for today's taps (the server keeps today's undo stack only), so an Undo item is
// greyed out while a promotion has no enquiry (or sale) logged today. No screen or display status is shown: screens
// and stores are managed in Personalisation Hub.
//
// The page re-renders its lists only when the data is loaded; a tap or an undo changes the numbers in place, so the
// button that was tapped keeps focus.

import { esc } from '../../js/tokens.js';

/** A brand campaign's thumbnail: its 330 × 400 image, or the text thumbnail (label and headline). */
export function brandThumb(c) {
  const t = c.thumbnail && c.thumbnail.url;
  if (t) return `<div class="bc-thumb"><img src="${esc(t)}" alt="" width="66" height="80" loading="lazy"></div>`;
  return `<div class="bc-thumb txt" aria-hidden="true">${c.thumbnailLabel ? `<span class="k">${esc(c.thumbnailLabel)}</span>` : ''}<span class="h">${esc(c.thumbnailHeadline || c.brand)}</span></div>`;
}

/**
 * The inside of a brand campaign card, as pharmacies see it: thumbnail, brand, campaign line and "Managed by head
 * office". Promo Performance adds its counts and Log buttons; HQ's Brand Campaigns page (js/brand-campaigns.js) uses
 * the same card with only its three-dots button, so a campaign looks the same on both.
 */
export function brandCardInner(c, nid, { counts = '', acts = '' } = {}) {
  return `<div class="bc-in">
          ${brandThumb(c)}
          <div class="bc-info">
            <h3 class="bc-brand" id="${nid}">${esc(c.brand)}</h3>
            <div class="bc-camp">${esc(c.campaign)}</div>
            <div class="bc-lock" title="Set up by head office. It can't be changed here."><span class="ms">lock</span>Managed by head office</div>
          </div>
          ${counts}
          <div class="bc-acts">
            ${acts}
          </div>
        </div>`;
}

const PERIODS = ['today', 'week', 'toDate'];
const KINDS = ['enquiry', 'sale'];
const zero = () => ({ enquiry: 0, sale: 0 });
const zeros = () => ({ today: zero(), week: zero(), toDate: zero() });
const keyOf = (promoKind, promoId) => `${promoKind}:${promoId}`;

/**
 * @param {object} o
 * @param {object} o.api           the editor's API client (api.js)
 * @param {string} o.storeCode     the store this page logs for (the store user's own)
 * @param {() => object[]} o.promotions  the pharmacy's promotions, in the editor's tab order
 * @param {(p: object) => string} o.iconOf  the Material Symbol the editor's tab shows for a promotion
 * @param {() => void} o.onManage  open the promotion editor
 * @param {(promotionId: string) => void} o.onEdit  open the promotion editor on one promotion
 */
export function createPerformance({ api, storeCode, promotions, iconOf, onManage, onEdit }) {
  const $ = (id) => document.getElementById(id);
  const root = $('perfView');
  const P = { period: 'today', campaigns: [], counts: new Map(), summary: { brand: zeros(), own: zeros() }, ready: false };

  const countsOf = (key) => {
    if (!P.counts.has(key)) P.counts.set(key, zeros());
    return P.counts.get(key);
  };
  const ownList = () => promotions();

  // ── loading ──────────────────────────────────────────────────────────

  async function load() {
    const [campaigns, totals] = await Promise.all([api.listBrandCampaigns(), api.promoTotals(storeCode)]);
    P.campaigns = Array.isArray(campaigns) ? campaigns : [];
    P.counts = new Map();
    for (const r of (totals && totals.rows) || []) P.counts.set(keyOf(r.promoKind, r.promoId), { today: { ...zero(), ...r.today }, week: { ...zero(), ...r.week }, toDate: { ...zero(), ...r.toDate } });
    const s = (totals && totals.summary) || {};
    P.summary = { brand: { ...zeros(), ...s.brand }, own: { ...zeros(), ...s.own } };
  }

  async function refresh() {
    try {
      await load();
      showErr('');
    } catch (e) {
      showErr(`Promo Performance could not load. ${e.message || ''}`.trim());
    }
    render();
    P.ready = true;
  }

  // ── rendering ────────────────────────────────────────────────────────

  function info(id, label, text) {
    return `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="${esc(label)}" aria-describedby="${id}">info</span><span class="infotip" id="${id}" role="tooltip">${esc(text)}</span></span>`;
  }

  function menu(key, name, withEdit) {
    const id = `pfm-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    return `<div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}" aria-label="More actions for ${esc(name)}" title="More actions"><span class="ms">more_horiz</span></button>
      <div class="pf-menu" role="menu" id="${id}" hidden>
        <button type="button" role="menuitem" data-act="undo" data-k="enquiry"><span class="ms">undo</span>Undo last enquiry</button>
        <button type="button" role="menuitem" data-act="undo" data-k="sale"><span class="ms">undo</span>Undo last sale</button>
        ${withEdit ? '<button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit promotion</button>' : ''}
      </div></div>`;
  }

  function renderBrands() {
    const B = $('pfBrands');
    if (!P.campaigns.length) { B.innerHTML = '<span class="hint pf-empty">No brand campaigns yet.</span>'; return; }
    B.innerHTML = P.campaigns.map((c, i) => {
      const key = keyOf('brand', c.id), nid = `pfb-${i}`;
      return `<article class="bc" data-key="${esc(key)}" data-kind="brand" data-id="${esc(c.id)}" data-name="${esc(c.brand)}" aria-labelledby="${nid}">
        ${brandCardInner(c, nid, {
          counts: '<div class="bc-counts"><div><b data-n="enquiry">0</b><span>Enquiries</span></div><div><b data-n="sale">0</b><span>Sales</span></div></div>',
          acts: `<button type="button" class="pf-log" data-k="enquiry" aria-describedby="${nid}"><span class="ms">record_voice_over</span><span class="pf-lbl"><b>Log an enquiry</b><span>Customer asked about it</span></span></button>
            <button type="button" class="pf-log primary" data-k="sale" aria-describedby="${nid}"><span class="ms">shopping_bag</span><span class="pf-lbl"><b>Log a sale</b><span>Customer bought it</span></span></button>
            ${menu(key, c.brand, false)}`,
        })}
      </article>`;
    }).join('');
  }

  function renderOwn() {
    const O = $('pfOwn'), list = ownList();
    if (!list.length) { O.innerHTML = '<span class="hint pf-empty">No promotions yet.</span>'; return; }
    O.innerHTML = list.map((p, i) => {
      const key = keyOf('own', p.id), nid = `pfo-${i}`;
      return `<div class="pr" data-key="${esc(key)}" data-kind="own" data-id="${esc(p.id)}" data-name="${esc(p.name)}" role="group" aria-labelledby="${nid}">
        <div class="pr-in">
          <div class="pr-name"><span class="ms" aria-hidden="true">${esc(iconOf(p))}</span><span id="${nid}">${esc(p.name)}</span></div>
          <div class="pr-counts"><b data-n="enquiry">0</b> <span data-l="enquiry">enquiries</span> · <b data-n="sale">0</b> <span data-l="sale">sales</span></div>
          <div class="pr-acts">
            <button type="button" class="pf-log" data-k="enquiry" aria-describedby="${nid}"><span class="ms">record_voice_over</span>Log enquiry</button>
            <button type="button" class="pf-log" data-k="sale" aria-describedby="${nid}"><span class="ms">shopping_bag</span>Log sale</button>
            ${menu(key, p.name, true)}
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function renderTiles() {
    const t = (id, label, kind, tip) => `<div class="pf-tile" id="${id}"><div class="lbl">${esc(label)}${tip ? ` ${info(`${id}Tip`, `About ${label.toLowerCase()}`, tip)}` : ''}</div><div class="v${kind === 'sale' ? ' sale' : ''}" data-v>0</div></div>`;
    $('pfTiles').innerHTML = [
      t('pfTileBrandEnq', 'Brand enquiries logged', 'enquiry'),
      t('pfTileBrandSale', 'Brand-driven sales', 'sale'),
      t('pfTileOwnEnq', 'Pharmacy enquiries logged', 'enquiry', "Only this pharmacy's own promotions."),
      t('pfTileOwnSale', 'Pharmacy-driven sales', 'sale', "Only this pharmacy's own promotions."),
    ].join('');
  }

  function render() {
    const n = ownList().length;
    $('pfCount').innerHTML = `<b>${P.campaigns.length}</b> brand campaign${P.campaigns.length === 1 ? '' : 's'} · <b>${n}</b> pharmacy promotion${n === 1 ? '' : 's'}`;
    renderTiles();
    renderBrands();
    renderOwn();
    paint();
  }

  /** The numbers for the selected period, and which Undo items can be used (today's taps only). */
  function paint() {
    const p = P.period;
    root.querySelectorAll('#pfPeriod [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p === p)));
    const set = (id, v) => { const e = $(id); if (e) e.querySelector('[data-v]').textContent = String(v); };
    set('pfTileBrandEnq', P.summary.brand[p].enquiry);
    set('pfTileBrandSale', P.summary.brand[p].sale);
    set('pfTileOwnEnq', P.summary.own[p].enquiry);
    set('pfTileOwnSale', P.summary.own[p].sale);
    root.querySelectorAll('[data-key]').forEach((el) => {
      const c = countsOf(el.dataset.key);
      for (const k of KINDS) {
        const b = el.querySelector(`[data-n="${k}"]`);
        if (b) b.textContent = String(c[p][k]);
        const l = el.querySelector(`[data-l="${k}"]`);
        if (l) l.textContent = k === 'enquiry' ? (c[p][k] === 1 ? 'enquiry' : 'enquiries') : (c[p][k] === 1 ? 'sale' : 'sales');
        const u = el.querySelector(`[data-act="undo"][data-k="${k}"]`);
        if (u) { const none = !(c.today[k] > 0); u.disabled = none; u.setAttribute('aria-disabled', String(none)); }
      }
    });
  }

  // ── messages ─────────────────────────────────────────────────────────

  function showErr(msg) { const e = $('pfErr'); e.textContent = msg || ''; e.hidden = !msg; }
  let liveTimer = 0;
  function announce(msg) {
    const e = $('pfLive');
    e.textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { e.textContent = msg; }, 30);
  }

  // ── taps ─────────────────────────────────────────────────────────────

  function bump(promoKind, key, kind, by) {
    const c = countsOf(key), s = P.summary[promoKind];
    for (const p of PERIODS) {
      c[p][kind] = Math.max(0, c[p][kind] + by);
      if (s) s[p][kind] = Math.max(0, s[p][kind] + by);
    }
  }

  async function logTap(el, kind) {
    const promoKind = el.dataset.kind, promoId = el.dataset.id, key = el.dataset.key, name = el.dataset.name;
    bump(promoKind, key, kind, 1); paint(); pulse(el, kind);
    try {
      await api.logTap({ storeCode, promoKind, promoId, kind });
      showErr('');
      announce(`${kind === 'sale' ? 'Sale' : 'Enquiry'} logged for ${name}.`);
    } catch (e) {
      bump(promoKind, key, kind, -1); paint();
      showErr(`That ${kind} was not logged. ${e.message || ''}`.trim());
    }
  }

  async function undoTap(el, kind) {
    const promoKind = el.dataset.kind, promoId = el.dataset.id, key = el.dataset.key, name = el.dataset.name;
    if (!(countsOf(key).today[kind] > 0)) return;
    bump(promoKind, key, kind, -1); paint();
    try {
      const r = await api.undoTap({ storeCode, promoKind, promoId, kind });
      if (!r || !r.undone) { bump(promoKind, key, kind, 1); paint(); announce(`Nothing to undo for ${name}.`); return; }
      showErr('');
      announce(`Last ${kind} for ${name} undone.`);
    } catch (e) {
      bump(promoKind, key, kind, 1); paint();
      showErr(`The last ${kind} was not undone. ${e.message || ''}`.trim());
    }
  }

  function pulse(el, kind) {
    const b = el.querySelector(`[data-n="${kind}"]`);
    if (!b) return;
    b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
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
    const list = btn.parentElement.querySelector('.pf-menu');
    if (openMenu && openMenu.btn === btn) { closeMenu(false); return; }
    closeMenu(false);
    list.hidden = false; btn.setAttribute('aria-expanded', 'true');
    openMenu = { btn, list };
    const first = list.querySelector('[role=menuitem]:not([disabled])');
    if (first) first.focus();
  }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.btn.parentElement.contains(e.target)) closeMenu(false); });
  root.addEventListener('keydown', (e) => {
    if (!openMenu) return;
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...openMenu.list.querySelectorAll('[role=menuitem]:not([disabled])')];
      if (!items.length) return;
      const i = items.indexOf(document.activeElement), down = e.key === 'ArrowDown';
      const j = i < 0 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : items.length - 1)) % items.length;
      items[j].focus();
    }
  });

  root.addEventListener('click', (e) => {
    const tab = e.target.closest('#pfPeriod [role=tab]');
    if (tab) { P.period = PERIODS.includes(tab.dataset.p) ? tab.dataset.p : 'today'; paint(); return; }
    if (e.target.closest('#pfManage')) { onManage(); return; }
    const el = e.target.closest('[data-key]');
    if (!el) return;
    const dots = e.target.closest('.pf-dots');
    if (dots) { toggleMenu(dots); return; }
    const item = e.target.closest('[role=menuitem]');
    if (item) {
      if (item.disabled) return;
      closeMenu(item.dataset.act !== 'edit');
      if (item.dataset.act === 'undo') undoTap(el, item.dataset.k);
      else if (item.dataset.act === 'edit') onEdit(el.dataset.id);
      return;
    }
    const log = e.target.closest('.pf-log');
    if (log) logTap(el, log.dataset.k);
  });
  // Arrow keys move between the three periods, as on any tab list.
  $('pfPeriod').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = PERIODS.indexOf(P.period), j = (i + (e.key === 'ArrowRight' ? 1 : PERIODS.length - 1)) % PERIODS.length;
    P.period = PERIODS[j]; paint();
    const b = root.querySelector(`#pfPeriod [data-p="${PERIODS[j]}"]`); if (b) b.focus();
  });

  // Back in the tab or the app after a while: fresh numbers (another device in the store may have logged some).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !root.hidden) refresh(); });

  return {
    get ready() { return P.ready; },
    get state() { return P; },
    refresh,
    show() { root.hidden = false; },
    hide() { closeMenu(false); root.hidden = true; },
  };
}
