// Brand Campaigns → Activity log (REQUIREMENTS.md item 43, docs/USER-GUIDE.md → "Brand Campaigns" → "Activity log"):
// every enquiry, sale and undo error staff logged, across all pharmacies or one, newest first. Administrators only:
// Brand Campaigns is where an administrator lands, and the config API refuses the log to anyone else.
//
//   Head       "Activity log" (the standard section label, ALL CAPS in CSS) with an info tooltip, then, 8px beneath,
//              "Showing N of M transactions" (the PH count line: text colour, numbers bold)
//   Filters    Pharmacy (All pharmacies, then each by name), Date range (Today / Last 3 days, the default / Last 7
//              days / Custom range, at most 92 days), Event (Enquiries, sales and undo errors / Sales only / Enquiries
//              only / Undo errors only), Campaign or promotion (All / Brand campaigns / Sales Promos / Morning /
//              Afternoon), and at the right end the icon-only Export to Excel (40 × 40, Material "download")
//   Table      Date, Time (Australia/Sydney), Store code, Pharmacy, Event (Enquiry / Sale / Undo (error) chips), Brand
//              or service, SKU, Category, Campaign or promotion, Logged by; 25 a page, the pager beneath. An undo is
//              its own row; the sale (or enquiry) it took back keeps its row. Last, Transaction API: each sale's publish
//              status (Sent / Pending / Failed / Not sent, with the reason in a tooltip; config-api/src/transaction-api.js),
//              and on an undo of a sale already sent, Not corrected (the Transaction API has no voids yet).
//   Export     an .xlsx of every row for the filters (not just this page), the same columns (js/xlsx.js).
//
// GET /api/admin/promo-activity?storeCode=&from=&to=&event=&promo=&offset=&limit= (config-api/src/promo-performance.js
// → activity); the export adds all=1.

import { esc } from '../../js/tokens.js';
import { sydneyToday, addDays } from './results.js';
import { xlsxBlob } from './xlsx.js';

export const PAGE_SIZE = 25;
export const RANGE_MAX = 92;
const RANGES = ['1', '3', '7', 'custom'];
const EVENTS = ['all', 'sale', 'enquiry', 'undo'];
const PROMOS = ['all', 'brandCampaigns', 'salesPromos', 'morning', 'afternoon'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const COLUMNS = ['Date', 'Time', 'Store code', 'Pharmacy', 'Event', 'Brand or service', 'SKU', 'Category', 'Campaign or promotion', 'Logged by', 'Transaction API'];
const EVENT_LABEL = { enquiry: 'Enquiry', sale: 'Sale', undo: 'Undo (error)' };

/** "2026-12-04" → "4 Dec" (the table) or "4 Dec 2026" (the export). */
export function dateText(day, { year = false } = {}) {
  const [y, m, d] = String(day || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ''}`;
}

/** "09:05" → "9:05 am"; "13:40" → "1:40 pm". */
export function timeText(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

const PUBLISH = {
  sent: { label: 'Sent', cls: 'sent' },
  pending: { label: 'Pending', cls: 'pending' },
  failed: { label: 'Failed', cls: 'failed' },
  skipped: { label: 'Not sent', cls: 'skipped' },
  cancelled: { label: 'Not sent', cls: 'skipped' },
  off: { label: 'Not set up', cls: 'skipped', tip: 'No Transaction API token was saved when this sale was logged, so it was not sent.' },
  'not-corrected': { label: 'Not corrected', cls: 'failed' },
};

/** A row's Transaction API status: {label, cls, tip} (tip: the reason, for the tooltip), or null (an enquiry, or a row
 *  logged before sales were published). */
export function publishStatus(r) {
  const p = r && r.publish;
  if (!p || !PUBLISH[p.status]) return null;
  const s = PUBLISH[p.status];
  const bits = [];
  if (p.op === 'void') bits.push('Void of the undone sale.');
  if (p.reason) bits.push(String(p.reason).replace(/([^.])$/, '$1.'));
  else if (s.tip) bits.push(s.tip);
  if (p.status === 'sent' && p.apiEventId) bits.push(`Event ${p.apiEventId}${p.duplicate ? ' (already received)' : ''}.`);
  if (p.status === 'pending' && p.nextAttemptAt) bits.push(`Next try ${timeText(new Date(p.nextAttemptAt).toLocaleTimeString('en-GB', { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))}.`);
  return { label: s.label, cls: s.cls, tip: bits.join(' ') };
}

/** One API row → the eleven column values, as the table shows them (the export adds the year to the date). */
export function rowValues(r, { year = false } = {}) {
  return [
    dateText(r.date, { year }),
    timeText(r.time),
    r.storeCode || '',
    r.pharmacy || r.storeCode || '',
    EVENT_LABEL[r.event] || r.event || '',
    r.name || (r.promoKind === 'brandCampaign' ? 'Brand campaign' : r.itemId || ''),
    r.sku || '',
    r.category || '',
    r.promotion || '',
    r.loggedBy || '',
    (publishStatus(r) || {}).label || '',
  ];
}

/** The page numbers to show: first, last, and two either side of the current one, with null for a gap. */
export function pageList(page, pages) {
  const want = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((p) => p >= 1 && p <= pages));
  const out = [];
  let last = 0;
  for (const p of [...want].sort((a, b) => a - b)) {
    if (p - last > 1) out.push(null);
    out.push(p);
    last = p;
  }
  return out;
}

/**
 * @param {object} o
 * @param {object} o.api                   the editor's API client (api.js: promoActivity)
 * @param {() => object[]} o.pharmacies    every pharmacy {storeCode, name}
 */
export function createActivityLog({ api, pharmacies = () => [] }) {
  const $ = (id) => document.getElementById(id);
  const root = $('hqLog');
  const L = { store: 'all', range: '3', from: '', to: '', event: 'all', promo: 'all', page: 1, data: null, seq: 0, loading: false, exporting: false, error: '' };

  const pharmacyList = () => (pharmacies() || []).filter((p) => p && p.storeCode).sort((a, b) => String(a.name || a.storeCode).localeCompare(String(b.name || b.storeCode)));

  /** The Sydney days asked for, or an error message for a custom range that can't be used. */
  function days() {
    const today = sydneyToday();
    if (L.range !== 'custom') return { from: addDays(today, -(Number(L.range) - 1)), to: today };
    const from = L.from || addDays(today, -6), to = L.to || today;
    if (from > to) return { error: 'The start date must not be after the end date.' };
    if (to > today) return { error: 'The end date cannot be after today.' };
    if (addDays(from, RANGE_MAX - 1) < to) return { error: `A custom range is at most ${RANGE_MAX} days.` };
    return { from, to };
  }

  function query(extra = {}) {
    const d = days();
    return { storeCode: L.store, from: d.from, to: d.to, event: L.event, promo: L.promo, ...extra };
  }

  // ── loading ──────────────────────────────────────────────────────────

  async function load() {
    const seq = ++L.seq;
    renderControls();
    const d = days();
    if (d.error) {
      L.data = null;
      L.error = d.error;
      render();
      return;
    }
    L.loading = true;
    root.setAttribute('aria-busy', 'true');
    try {
      const data = await api.promoActivity(query({ offset: (L.page - 1) * PAGE_SIZE, limit: PAGE_SIZE }));
      if (seq !== L.seq) return; // a newer choice was made meanwhile
      L.data = data;
      L.error = '';
      // The page asked for is past the end (rows went away): show the last one instead.
      const pages = Math.max(1, Math.ceil((data.total || 0) / PAGE_SIZE));
      if (L.page > pages) { L.page = pages; await load(); return; }
    } catch (e) {
      if (seq !== L.seq) return;
      L.error = `The activity log could not load. ${(e && e.message) || ''}`.trim();
    }
    L.loading = false;
    root.setAttribute('aria-busy', 'false');
    render();
  }

  // ── rendering ────────────────────────────────────────────────────────

  function renderControls() {
    const sel = $('alStore'), list = pharmacyList();
    sel.innerHTML = `<option value="all">All pharmacies</option>${list.map((p) => `<option value="${esc(p.storeCode)}">${esc(p.name || p.storeCode)}</option>`).join('')}`;
    if (L.store !== 'all' && !list.some((p) => p.storeCode === L.store)) L.store = 'all';
    sel.value = L.store;
    $('alRange').value = L.range;
    $('alCustom').hidden = L.range !== 'custom';
    if (L.range === 'custom') {
      const today = sydneyToday();
      if (!L.from) L.from = addDays(today, -6);
      if (!L.to) L.to = today;
      $('alFrom').value = L.from;
      $('alTo').value = L.to;
      $('alFrom').max = $('alTo').max = today;
    }
    $('alEvent').value = L.event;
    $('alPromo').value = L.promo;
  }

  // The Transaction API cell: a status dot and label, the reason in a tooltip (title) and for screen readers.
  function pubCell(r) {
    const p = publishStatus(r);
    if (!p) return '';
    return `<span class="al-pub ${esc(p.cls)}"${p.tip ? ` title="${esc(p.tip)}" tabindex="0" aria-label="${esc(`${p.label}. ${p.tip}`)}"` : ''}><span class="dot" aria-hidden="true"></span>${esc(p.label)}</span>`;
  }

  function renderRows() {
    const rows = (L.data && L.data.rows) || [];
    $('alBody').innerHTML = rows.length
      ? rows.map((r) => {
        const v = rowValues(r);
        return `<tr data-id="${esc(r.id)}" data-event="${esc(r.event)}"><td>${esc(v[0])}</td><td>${esc(v[1])}</td><td class="sku">${esc(v[2])}</td><td>${esc(v[3])}</td><td><span class="al-ev ${esc(r.event)}">${esc(v[4])}</span></td><td class="al-item">${esc(v[5])}</td><td class="sku">${v[6] ? esc(v[6]) : '<span class="none">No SKU</span>'}</td><td>${esc(v[7])}</td><td>${esc(v[8])}</td><td>${esc(v[9])}</td><td>${pubCell(r)}</td></tr>`;
      }).join('')
      : `<tr><td colspan="${COLUMNS.length}" class="pf-empty">${L.loading ? 'Loading…' : 'Nothing logged for these filters.'}</td></tr>`;
  }

  function renderPager() {
    const total = (L.data && L.data.total) || 0;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const nav = $('alPager');
    nav.hidden = total <= PAGE_SIZE;
    if (nav.hidden) { nav.innerHTML = ''; return; }
    const btn = (p, label, aria, { disabled = false, current = false } = {}) => `<button type="button" data-page="${p}" aria-label="${esc(aria)}"${current ? ' aria-current="page"' : ''}${disabled ? ' disabled' : ''}>${label}</button>`;
    nav.innerHTML = [
      btn(L.page - 1, '<span class="ms" aria-hidden="true">chevron_left</span>', 'Previous page', { disabled: L.page <= 1 }),
      ...pageList(L.page, pages).map((p) => (p === null ? '<span class="gap" aria-hidden="true">…</span>' : btn(p, String(p), `Page ${p}`, { current: p === L.page }))),
      btn(L.page + 1, '<span class="ms" aria-hidden="true">chevron_right</span>', 'Next page', { disabled: L.page >= pages }),
    ].join('');
  }

  function render() {
    renderControls();
    const e = $('alErr');
    e.textContent = L.error;
    e.hidden = !L.error;
    const rows = (L.data && L.data.rows) || [];
    const total = (L.data && L.data.total) || 0;
    $('alCount').innerHTML = `Showing <b>${rows.length}</b> of <b>${total}</b> transaction${total === 1 ? '' : 's'}`;
    $('alExport').disabled = L.exporting || !!days().error;
    renderRows();
    renderPager();
  }

  // ── export ───────────────────────────────────────────────────────────

  /** Every row for the filters (not only this page) as an .xlsx, downloaded. */
  async function exportXlsx() {
    if (L.exporting || days().error) return;
    L.exporting = true;
    $('alExport').disabled = true;
    try {
      const q = query({ all: 1 });
      const data = await api.promoActivity(q);
      const rows = [COLUMNS, ...((data && data.rows) || []).map((r) => rowValues(r, { year: true }))];
      const blob = xlsxBlob(rows, { sheet: 'Activity log' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `activity-log-${q.from}-to-${q.to}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      L.error = '';
    } catch (e) {
      L.error = `The export could not be made. ${(e && e.message) || ''}`.trim();
    }
    L.exporting = false;
    render();
  }

  // ── controls ─────────────────────────────────────────────────────────

  const restart = () => { L.page = 1; load(); };
  $('alStore').addEventListener('change', (e) => {
    const v = e.target.value;
    L.store = v === 'all' || pharmacyList().some((p) => p.storeCode === v) ? v : 'all';
    restart();
  });
  $('alRange').addEventListener('change', (e) => { L.range = RANGES.includes(e.target.value) ? e.target.value : '3'; restart(); });
  $('alFrom').addEventListener('change', (e) => { L.from = e.target.value; restart(); });
  $('alTo').addEventListener('change', (e) => { L.to = e.target.value; restart(); });
  $('alEvent').addEventListener('change', (e) => { L.event = EVENTS.includes(e.target.value) ? e.target.value : 'all'; restart(); });
  $('alPromo').addEventListener('change', (e) => { L.promo = PROMOS.includes(e.target.value) ? e.target.value : 'all'; restart(); });
  $('alExport').addEventListener('click', () => { exportXlsx(); });
  $('alPager').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-page]');
    if (!b || b.disabled) return;
    const p = Number(b.dataset.page);
    if (!Number.isInteger(p) || p < 1 || p === L.page) return;
    L.page = p;
    load().then(() => { const cur = $('alPager').querySelector('[aria-current=page]'); if (cur) cur.focus(); });
  });

  return {
    get state() { return L; },
    /** Fresh rows (called whenever the Activity log tab is shown). */
    refresh: load,
    exportXlsx,
  };
}
