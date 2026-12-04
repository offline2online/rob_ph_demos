// Promo Performance: the page a store user lands on when they open the editor from Retail Admin
// (REQUIREMENTS.md items 34, 37 and 38, docs/USER-GUIDE.md → "Promo Performance"). Staff tap "Log an enquiry" or "Log
// a sale" whenever a customer asks about, or buys, something on the screens. One tap is one event; no product,
// quantity or value is asked. Taps are logged against:
//   - head office's brand campaigns (the cards at the top), and
//   - "What your screens are promoting": each service (from the promotion-scenes slots: Morning, Afternoon and any
//     promotion on that template) and each brand (from Sales Promos) featured in the pharmacy's Active promotions,
//     one row each however many promotions show it ("In: Morning, Afternoon"; model.js → promotedItems), brands
//     first, then services.
// Two tabs (item 39): **On your screens** (the default; everything below) and **Results** (js/results.js: the period's
// tiles, a chart per day with the previous period to compare, and a table). Never against a promotion itself. "Your promotions" lists the pharmacy's promotions by their own names, in tab order,
// with no counts. Sales Promos, Morning, Afternoon and any clone of them have an Active / Inactive switch on the row
// (the pharmacy's own declaration; Personalisation Hub still schedules what plays); Closed (promotes nothing) and
// Seasonal (plays by its season's dates) have none (model.js → hasActiveSwitch). Every row's three dots open it in the
// editor. An item only an inactive promotion featured drops off the list; its counts are kept and it comes back with
// them. The numbers come from the config API (config-api/src/promo-performance.js):
//
//   GET  /api/admin/brand-campaigns              head office's brand campaigns (read-only here)
//   GET  /api/admin/promo-totals?storeCode=…     Today / This week / Totals to date, per item, this store only
//   POST /api/admin/promo-taps                   one enquiry or sale {promoKind, itemId, name?, featuredIn?, kind}
//   POST /api/admin/promo-taps/undo              take back this store's last enquiry (or sale) for one item
//   PUT  /api/admin/pharmacies/{id}/promotions/{promotionId}/state   the row's Active switch (via onSetState)
//
// A tap shows at once (the counts go up before the server answers) and is taken back with a message if the server
// refuses it. Undo is possible only for today's taps (the server keeps today's undo stack only), so an Undo item is
// greyed out while an item has no enquiry (or sale) logged today. No screen or display status is shown: screens
// and stores are managed in Personalisation Hub.
//
// The page re-renders its lists only when the data is loaded; a tap or an undo changes the numbers in place, so the
// button that was tapped keeps focus.
//
// Celebrations (item 40, js/celebrate.js): every tap floats a "+1" beside that row's counts and drops a short burst of
// confetti (nothing moves with prefers-reduced-motion). For a store user (`records`), a sale that sets a record for its
// promotion (the tap's answer says so: config-api → recordSale) shows a dismissible banner at the top of On your
// screens, "New daily record for Morning!", with a bigger burst; Results shows Your records and the logging streak.
// Head office (an administrator's ?store= link) sees neither.

import { esc } from '../../js/tokens.js';
import { promotionState, promotedItems, featuredText, hasActiveSwitch, skuLine, rrpText } from './model.js';
import { createResults } from './results.js';
import { plusOne, confetti, recordText } from './celebrate.js';

/** A brand campaign's thumbnail: its 330 × 400 image, or the text thumbnail (label and headline). */
export function brandThumb(c) {
  const t = c.thumbnail && c.thumbnail.url;
  if (t) return `<div class="bc-thumb"><img src="${esc(t)}" alt="" width="66" height="80" loading="lazy"></div>`;
  return `<div class="bc-thumb txt" aria-hidden="true">${c.thumbnailLabel ? `<span class="k">${esc(c.thumbnailLabel)}</span>` : ''}<span class="h">${esc(c.thumbnailHeadline || c.brand)}</span></div>`;
}

/**
 * The inside of a brand campaign card, as pharmacies see it: thumbnail, brand, campaign line, its SKU (item 42) and
 * "Managed by head office". Promo Performance adds its counts and Log buttons; HQ's Brand Campaigns page
 * (js/brand-campaigns.js) uses the same card with only its three-dots button and the full "SKU … · RRP $… · Category"
 * line (`full`), so a campaign looks the same on both.
 */
export function brandCardInner(c, nid, { counts = '', acts = '', full = false } = {}) {
  return `<div class="bc-in">
          ${brandThumb(c)}
          <div class="bc-info">
            <h3 class="bc-brand" id="${nid}">${esc(c.brand)}</h3>
            <div class="bc-camp">${esc(c.campaign)}</div>
            <div class="bc-sku${c.sku ? '' : ' none'}">${esc(full ? skuLine(c) : skuLine(c, { withCategory: false }).split(' · ')[0])}</div>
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
const keyOf = (promoKind, itemId) => `${promoKind}:${itemId}`;
const ITEM_KINDS = ['service', 'brand'];

/**
 * @param {object} o
 * @param {object} o.api           the editor's API client (api.js)
 * @param {string} o.storeCode     the store this page logs for (the store user's own)
 * @param {() => object[]} o.promotions  the pharmacy's promotions, in the editor's tab order
 * @param {() => object} o.pharmacy  the pharmacy record (its promotionStates say which promotions are Active)
 * @param {() => object[]} [o.templates]  the templates (which promotions are promotion scenes or Sales Promos)
 * @param {() => object[]} [o.services]   the service library (a slot's service id and name)
 * @param {(promotionId: string, active: boolean) => Promise<object>} o.onSetState  save Active / Inactive; resolves
 *                                 to the pharmacy record as saved
 * @param {(p: object) => string} o.iconOf  the Material Symbol the editor's tab shows for a promotion
 * @param {() => void} o.onManage  open the promotion editor
 * @param {(promotionId: string) => void} o.onEdit  open the promotion editor on one promotion
 * @param {boolean} [o.records]    a store user: record banners here, Your records and the streak on Results (head office:
 *                                 neither)
 */
export function createPerformance({ api, storeCode, promotions, pharmacy, templates = () => [], services = () => [], onSetState, iconOf, onManage, onEdit, records = false }) {
  const $ = (id) => document.getElementById(id);
  const root = $('perfView');
  // states: promotion id -> {active, since} while a change is on its way (shown at once, taken back if refused).
  const P = { tab: 'screens', period: 'today', campaigns: [], counts: new Map(), content: null, ready: false, states: new Map(), record: null };
  const results = createResults({ api, storeCode, promotions, records });

  const countsOf = (key) => {
    if (!P.counts.has(key)) P.counts.set(key, zeros());
    return P.counts.get(key);
  };
  const ownList = () => promotions();
  const stateOf = (p) => P.states.get(p.id) || promotionState(pharmacy(), p);
  const switchable = (p) => hasActiveSwitch(p, templates() || []);
  /** The promotions counted as active: those with a switch that is on (Closed and Seasonal have no state). */
  const activeList = () => ownList().filter((p) => switchable(p) && stateOf(p).active);
  /** The pharmacy as it is now shown: its content (the list of pharmacies has none, so the record read on load, or
   *  the editor's copy once it is open) and any Active / Inactive change on its way applied. */
  const shownPharmacy = () => {
    const ph = pharmacy();
    if (!ph) return ph;
    return { ...ph, content: ph.content || P.content || {}, promotionStates: { ...(ph.promotionStates || {}), ...Object.fromEntries(P.states) } };
  };
  const itemList = () => promotedItems(shownPharmacy(), ownList(), templates() || [], services() || []);

  // ── loading ──────────────────────────────────────────────────────────

  async function load() {
    const ph = pharmacy();
    const [campaigns, totals, rec] = await Promise.all([api.listBrandCampaigns(), api.promoTotals(storeCode), ph && ph.id ? api.getPharmacy(ph.id) : null]);
    P.content = (rec && rec.content) || {};
    P.campaigns = Array.isArray(campaigns) ? campaigns : [];
    P.counts = new Map();
    for (const r of (totals && totals.rows) || []) P.counts.set(keyOf(r.promoKind, r.itemId), { today: { ...zero(), ...r.today }, week: { ...zero(), ...r.week }, toDate: { ...zero(), ...r.toDate } });
  }

  async function refresh() {
    try {
      await load();
      showErr('');
    } catch (e) {
      showErr(`Promo Performance could not load. ${e.message || ''}`.trim());
    }
    render();
    if (P.tab === 'results') await results.refresh();
    P.ready = true;
  }

  // ── rendering ────────────────────────────────────────────────────────

  function info(id, label, text) {
    return `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="${esc(label)}" aria-describedby="${id}">info</span><span class="infotip" id="${id}" role="tooltip">${esc(text)}</span></span>`;
  }

  const UNDO_ITEMS = `<button type="button" role="menuitem" data-act="undo" data-k="enquiry"><span class="ms">undo</span>Undo last enquiry</button>
        <button type="button" role="menuitem" data-act="undo" data-k="sale"><span class="ms">undo</span>Undo last sale</button>`;
  function menu(key, name, items) {
    const id = `pfm-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    return `<div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}" aria-label="More actions for ${esc(name)}" title="More actions"><span class="ms">more_horiz</span></button>
      <div class="pf-menu" role="menu" id="${id}" hidden>
        ${items}
      </div></div>`;
  }

  function renderBrands() {
    const B = $('pfBrands');
    if (!P.campaigns.length) { B.innerHTML = '<span class="hint pf-empty">No brand campaigns yet.</span>'; return; }
    B.innerHTML = P.campaigns.map((c, i) => {
      const key = keyOf('brandCampaign', c.id), nid = `pfb-${i}`;
      return `<article class="bc" data-key="${esc(key)}" data-kind="brandCampaign" data-id="${esc(c.id)}" data-name="${esc(c.brand)}" aria-labelledby="${nid}">
        ${brandCardInner(c, nid, {
          counts: '<div class="bc-counts"><div><b data-n="enquiry">0</b><span>Enquiries</span></div><div><b data-n="sale">0</b><span>Sales</span></div></div>',
          acts: `<button type="button" class="pf-log" data-k="enquiry" aria-describedby="${nid}"><span class="ms">record_voice_over</span><span class="pf-lbl"><b>Log an enquiry</b><span>Customer asked about it</span></span></button>
            <button type="button" class="pf-log primary" data-k="sale" aria-describedby="${nid}"><span class="ms">shopping_bag</span><span class="pf-lbl"><b>Log a sale</b><span>Customer bought it</span></span></button>
            ${menu(key, c.brand, UNDO_ITEMS)}`,
        })}
      </article>`;
    }).join('');
  }

  /** One thing the screens are promoting: a service or a brand, the promotions featuring it, its counts, the two Log
   *  buttons and three dots with the Undo items. */
  function itemRow(it, i) {
    const key = keyOf(it.promoKind, it.itemId), nid = `pfi-${i}`, type = it.promoKind === 'brand' ? 'Brand' : 'Service';
    // A brand carries its SKU, RRP and category to the tap (its Sales Promos copy); a service's are read on the server.
    const detail = it.promoKind === 'brand' ? ` data-sku="${esc(it.sku || '')}" data-rrp="${esc(rrpText(it.rrp))}" data-category="${esc(it.category || '')}"` : '';
    return `<div class="pi" data-key="${esc(key)}" data-kind="${esc(it.promoKind)}" data-id="${esc(it.itemId)}" data-name="${esc(it.name)}" data-featured="${esc(it.featuredIn.map((f) => f.id).join(' '))}"${detail} role="group" aria-labelledby="${nid}">
        <div class="pi-in">
          <div class="pi-name"><span class="ms" aria-hidden="true">${esc(it.icon)}</span><span class="pi-t"><b id="${nid}">${esc(it.name)}</b><small>${type} · ${esc(featuredText(it.featuredIn))} · <span class="pi-sku">${it.sku ? `SKU ${esc(it.sku)}` : 'No SKU'}</span></small></span></div>
          <div class="pr-counts pi-counts"><b data-n="enquiry">0</b> <span data-l="enquiry">enquiries</span> · <b data-n="sale">0</b> <span data-l="sale">sales</span></div>
          <div class="pi-acts">
            <button type="button" class="pf-log" data-k="enquiry" aria-describedby="${nid}"><span class="ms">record_voice_over</span><span class="pf-lbl"><b>Log an enquiry</b><span>Customer asked about it</span></span></button>
            <button type="button" class="pf-log primary" data-k="sale" aria-describedby="${nid}"><span class="ms">shopping_bag</span><span class="pf-lbl"><b>Log a sale</b><span>Customer bought it</span></span></button>
            ${menu(key, it.name, UNDO_ITEMS)}
          </div>
        </div>
      </div>`;
  }

  function renderItems() {
    const I = $('pfItems'), items = itemList();
    I.innerHTML = items.length
      ? items.map(itemRow).join('')
      : '<span class="hint pf-empty">Nothing to log yet. Services in your Morning and Afternoon promotions and brands in your Sales Promos show here while those promotions are active.</span>';
  }

  /** One of the pharmacy's own promotions: its icon and its own name (no counts and no Log buttons: logging is never at
   *  promotion level), the Active / Inactive switch when it has one (Sales Promos, Morning, Afternoon and clones), and
   *  three dots with Edit promotion. */
  function ownRow(p, i) {
    const nid = `pfo-${i}`, sw = switchable(p), active = sw && stateOf(p).active;
    const state = sw
      ? `<button type="button" role="switch" class="pr-switch" aria-checked="${active}" aria-label="${esc(p.name)} active"><span class="ph-switch" aria-hidden="true"></span><span class="pr-stl">${active ? 'Active' : 'Inactive'}</span></button>`
      : '';
    return `<div class="pr" data-pid="${esc(p.id)}" data-id="${esc(p.id)}" data-name="${esc(p.name)}"${sw ? ` data-active="${active}"` : ''} role="group" aria-labelledby="${nid}">
        <div class="pr-in">
          <div class="pr-name"><span class="ms" aria-hidden="true">${esc(iconOf(p))}</span><span id="${nid}">${esc(p.name)}</span></div>
          <div class="pr-acts">
            ${state}
            ${menu(`promotion:${p.id}`, p.name, '<button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit promotion</button>')}
          </div>
        </div>
      </div>`;
  }

  function renderOwn() {
    const O = $('pfOwn'), list = ownList();
    O.innerHTML = list.length ? list.map(ownRow).join('') : '<span class="hint pf-empty">No promotions yet.</span>';
  }

  function render() {
    renderCount();
    renderBrands();
    renderItems();
    renderOwn();
    paint();
  }

  function renderCount() {
    const n = activeList().length;
    $('pfCount').innerHTML = `<b>${P.campaigns.length}</b> brand campaign${P.campaigns.length === 1 ? '' : 's'} · <b>${n}</b> active pharmacy promotion${n === 1 ? '' : 's'}`;
  }

  /** A promotion was switched Active or Inactive: redraw what the screens are promoting and the promotions. */
  function redrawOwn() {
    renderCount();
    renderItems();
    renderOwn();
    paint();
  }

  /** The numbers for the selected period, and which Undo items can be used (today's taps only). */
  function paint() {
    const p = P.period;
    root.querySelectorAll('#pfPeriod [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p === p)));
    $('pfScreens').querySelectorAll('[data-key]').forEach((el) => {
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
    const c = countsOf(key);
    for (const p of PERIODS) c[p][kind] = Math.max(0, c[p][kind] + by);
  }

  async function logTap(el, kind) {
    const promoKind = el.dataset.kind, itemId = el.dataset.id, key = el.dataset.key, name = el.dataset.name;
    bump(promoKind, key, kind, 1); paint(); pulse(el, kind);
    plusOne(el.querySelector('.bc-counts, .pi-counts'));
    confetti(root);
    // A service or brand carries its name and the active promotions featuring it at the moment of the tap.
    const item = ITEM_KINDS.includes(promoKind) ? { name, featuredIn: (el.dataset.featured || '').split(' ').filter(Boolean) } : {};
    // A pharmacy brand's SKU, RRP and category as they are now, kept with the tap (item 42).
    if (promoKind === 'brand') Object.assign(item, { sku: el.dataset.sku || null, rrp: el.dataset.rrp ? Number(el.dataset.rrp) : null, category: el.dataset.category || null });
    try {
      const r = await api.logTap({ storeCode, promoKind, itemId, ...item, kind });
      showErr('');
      announce(`${kind === 'sale' ? 'Sale' : 'Enquiry'} logged for ${name}.`);
      if (records && r && Array.isArray(r.records) && r.records.length) showRecord(r.records[0]);
    } catch (e) {
      bump(promoKind, key, kind, -1); paint();
      showErr(`That ${kind} was not logged. ${e.message || ''}`.trim());
    }
  }

  async function undoTap(el, kind) {
    const promoKind = el.dataset.kind, itemId = el.dataset.id, key = el.dataset.key, name = el.dataset.name;
    if (!(countsOf(key).today[kind] > 0)) return;
    bump(promoKind, key, kind, -1); paint();
    try {
      const r = await api.undoTap({ storeCode, promoKind, itemId, kind });
      if (!r || !r.undone) { bump(promoKind, key, kind, 1); paint(); announce(`Nothing to undo for ${name}.`); return; }
      showErr('');
      announce(`Last ${kind} for ${name} undone.`);
    } catch (e) {
      bump(promoKind, key, kind, 1); paint();
      showErr(`The last ${kind} was not undone. ${e.message || ''}`.trim());
    }
  }

  // ── record banner ────────────────────────────────────────────────────

  /** A record set by a sale (the weekly one when both were set): the banner at the top of On your screens, read out
   *  politely, and a bigger burst of confetti. Shown until dismissed or the next record. */
  function showRecord(rec) {
    const t = recordText(rec);
    P.record = rec;
    $('pfCele').innerHTML = `<div class="pf-cele" data-group="${esc(rec.group)}" data-period="${esc(rec.period)}">
        <span class="ms" aria-hidden="true">emoji_events</span>
        <div class="pf-cele-t"><b>${esc(t.title)}</b><span>${esc(t.text)}</span></div>
        <button type="button" class="pf-cele-x" aria-label="Dismiss" title="Dismiss"><span class="ms" aria-hidden="true">close</span></button>
      </div>`;
    confetti(root, { big: true });
  }
  function dismissRecord() {
    P.record = null;
    $('pfCele').innerHTML = '';
  }

  function pulse(el, kind) {
    const b = el.querySelector(`[data-n="${kind}"]`);
    if (!b) return;
    b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
  }

  // ── Active / Inactive ────────────────────────────────────────────────

  async function setState(el, active) {
    const id = el.dataset.id, name = el.dataset.name;
    const p = ownList().find((x) => x.id === id);
    if (!p || !switchable(p)) return;
    const before = stateOf(p);
    if (before.active === active) return;
    P.states.set(id, { active, since: new Date().toISOString() });
    redrawOwn();
    focusSwitch(id);
    try {
      await onSetState(id, active);
      P.states.delete(id);
      showErr('');
      announce(`${name} marked ${active ? 'active' : 'inactive'}.`);
    } catch (e) {
      P.states.delete(id);
      redrawOwn();
      focusSwitch(id);
      showErr(`${name} was not marked ${active ? 'active' : 'inactive'}. ${e.message || ''}`.trim());
    }
  }

  /** After a redraw, keep focus on the promotion's switch. */
  function focusSwitch(id) {
    const b = root.querySelector(`.pr[data-id="${CSS.escape(id)}"] .pr-switch`);
    if (b) b.focus();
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

  // ── the two tabs ─────────────────────────────────────────────────────

  const TABS = ['screens', 'results'];
  function showTab(tab, { focus = false } = {}) {
    P.tab = TABS.includes(tab) ? tab : 'screens';
    closeMenu(false);
    root.querySelectorAll('#pfTabs [role=tab]').forEach((b) => {
      const on = b.dataset.tab === P.tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    $('pfScreens').hidden = P.tab !== 'screens';
    $('pfResults').hidden = P.tab !== 'results';
    // Fresh numbers each time Results is shown, so a tap just logged is in today's point and the totals.
    if (P.tab === 'results') return results.refresh();
    return null;
  }
  $('pfTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[role=tab]');
    if (b) showTab(b.dataset.tab);
  });
  $('pfTabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = TABS.indexOf(P.tab);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    showTab(TABS[j], { focus: true });
  });

  root.addEventListener('click', (e) => {
    const tab = e.target.closest('#pfPeriod [role=tab]');
    if (tab) { P.period = PERIODS.includes(tab.dataset.p) ? tab.dataset.p : 'today'; paint(); return; }
    if (e.target.closest('#pfManage')) { onManage(); return; }
    if (e.target.closest('.pf-cele-x')) { dismissRecord(); return; }
    const el = e.target.closest('[data-key], [data-pid]');
    if (!el) return;
    const sw = e.target.closest('.pr-switch');
    if (sw) { setState(el, sw.getAttribute('aria-checked') !== 'true'); return; }
    const dots = e.target.closest('.pf-dots');
    if (dots) { toggleMenu(dots); return; }
    const item = e.target.closest('[role=menuitem]');
    if (item) {
      if (item.disabled) return;
      closeMenu(item.dataset.act === 'undo');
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
    get results() { return results; },
    refresh,
    showTab,
    show() { root.hidden = false; },
    hide() { closeMenu(false); root.hidden = true; },
  };
}
