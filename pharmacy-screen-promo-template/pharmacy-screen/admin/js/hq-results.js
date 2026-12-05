// Brand Campaigns → Results (REQUIREMENTS.md item 41, docs/USER-GUIDE.md → "Brand Campaigns" → "Results"): head
// office's view of the pharmacy Results tab (js/results.js, item 39), for all pharmacies or one. Administrators only:
// Brand Campaigns is where an administrator lands, and a store user is refused another store's numbers by the API.
//
//   Controls   Pharmacy (All pharmacies, then each pharmacy by name; default All), Date range (Last 7 / 14 / 28 days,
//              default 14), Compare to previous period (default on), Sales / Enquiries (default Sales).
//   Tiles      the four Results tiles, with ▲ / ▼ % against the previous range when compare is on.
//   Chart      a line per day: Show Brands and services, By promotion or Total; legend chips; dashed previous lines.
//   Table      Brand or service, Promotion, Pharmacies ("3 of 5" across all pharmacies: how many logged it in either
//              range; "All" for a brand campaign, which every pharmacy shows; the pharmacy's name when one is
//              chosen), Last N days, Previous period, Change. Brand campaigns, then brands, then services; within
//              each, by this period, most first. No records, no streak.
//
// Everything follows the Pharmacy drop-down: one call per pharmacy, range and measure,
// GET /api/admin/promo-series?storeCode=all|<code>&from=&to=&metric= (config-api/src/promo-performance.js → series).
// The line, axis and change helpers are the pharmacy tab's own (results.js), so both tabs draw alike.

import { esc } from '../../js/tokens.js';
import { change, linesFor, sydneyToday, addDays } from './results.js';

const RANGES = [7, 14, 28];
const METRICS = ['sale', 'enquiry'];
const SHOWS = ['items', 'promos', 'total'];
const ORDER = { brandCampaign: 0, brand: 1, service: 2 };
// The pharmacy Results tab's line colours, in the same order.
const PALETTE = ['#169bc2', '#c2185b', '#2e7d32', '#d46b08', '#6a3fb5', '#0d5f7a', '#a8461b', '#5c6b7a', '#00897b', '#ad8b00', '#3949ab', '#8d6e63'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (day) => { const [, m, d] = day.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const sum = (a) => a.reduce((n, v) => n + v, 0);

const itemName = (s) => (s.name || (s.promoKind === 'brandCampaign' ? 'Brand campaign' : s.itemId)) + (s.removed ? ' (removed)' : '');
const promotionText = (s) => (s.promoKind === 'brandCampaign' ? 'Brand campaign' : (s.featuredIn || []).map((f) => f.name).join(', ') || 'Not featured now');

/**
 * The table's rows: brand campaigns, then brands, then services; within each, this period most first, then the
 * previous period, then by name.
 * @param {object[]} series   the promo-series rows
 * @param {object} o
 * @param {string} o.store    'all' or the store code chosen
 * @param {string} o.storeName  the chosen pharmacy's name
 * @param {number} o.pharmacyCount  how many pharmacies there are (the "of N")
 */
export function hqRows(series, { store = 'all', storeName = '', pharmacyCount = 0 } = {}) {
  return series
    .map((s) => {
      const now = s.total ?? sum(s.current || []), prev = s.previousTotal ?? sum(s.previous || []);
      let where;
      if (store !== 'all') where = storeName || store;
      else if (s.promoKind === 'brandCampaign' && !s.removed) where = 'All';
      else where = `${s.storeCount || 0} of ${pharmacyCount}`;
      return { s, name: itemName(s), sku: s.sku || '', promotion: promotionText(s), where, now, prev };
    })
    .sort((a, b) => (ORDER[a.s.promoKind] ?? 9) - (ORDER[b.s.promoKind] ?? 9) || b.now - a.now || b.prev - a.prev || a.name.localeCompare(b.name));
}

/**
 * @param {object} o
 * @param {object} o.api                   the editor's API client (api.js: promoSeries)
 * @param {() => object[]} o.pharmacies    every pharmacy {storeCode, name}
 * @param {() => object[]} o.promotions    the promotions in tab order (By promotion follows it)
 */
export function createHqResults({ api, pharmacies = () => [], promotions = () => [] }) {
  const $ = (id) => document.getElementById(id);
  const root = $('hqResults');
  const R = { store: 'all', range: 14, compare: true, metric: 'sale', show: 'items', hidden: new Set(), data: null, seq: 0, loading: false, error: '' };

  const pharmacyList = () => (pharmacies() || []).filter((p) => p && p.storeCode).sort((a, b) => String(a.name || a.storeCode).localeCompare(String(b.name || b.storeCode)));

  function info(id, label, text) {
    return `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="${esc(label)}" aria-describedby="${id}">info</span><span class="infotip" id="${id}" role="tooltip">${esc(text)}</span></span>`;
  }

  // ── loading ──────────────────────────────────────────────────────────

  async function load() {
    const seq = ++R.seq;
    const to = sydneyToday();
    const from = addDays(to, -(R.range - 1));
    R.loading = true;
    root.setAttribute('aria-busy', 'true');
    renderStores();
    try {
      const data = await api.promoSeries(R.store, { from, to, metric: R.metric });
      if (seq !== R.seq) return; // a newer choice was made meanwhile
      R.data = data;
      R.error = '';
    } catch (e) {
      if (seq !== R.seq) return;
      R.error = `Results could not load. ${(e && e.message) || ''}`.trim();
    }
    R.loading = false;
    root.setAttribute('aria-busy', 'false');
    render();
  }

  // ── rendering ────────────────────────────────────────────────────────

  function renderStores() {
    const sel = $('hqStore'), list = pharmacyList();
    sel.innerHTML = `<option value="all">All pharmacies</option>${list.map((p) => `<option value="${esc(p.storeCode)}">${esc(p.name || p.storeCode)}</option>`).join('')}`;
    if (R.store !== 'all' && !list.some((p) => p.storeCode === R.store)) R.store = 'all';
    sel.value = R.store;
  }

  function renderControls() {
    $('hqRange').value = String(R.range);
    $('hqCompare').setAttribute('aria-checked', String(R.compare));
    $('hqMetric').querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.m === R.metric)));
    $('hqShow').value = R.show;
  }

  function renderTiles() {
    const s = (R.data && R.data.summary) || {};
    const v = (kind, range, k) => (((s[kind] || {})[range] || {})[k]) || 0;
    const tip = R.store === 'all' ? "Only the services and brands the pharmacies' own promotions feature." : "Only the services and brands this pharmacy's own promotions feature.";
    const tile = (id, label, kind, k) => {
      const now = v(kind, 'current', k), prev = v(kind, 'previous', k), c = change(now, prev);
      const delta = R.compare ? `<span class="pf-delta ${c.dir}" data-delta title="Previous ${R.range} days: ${prev}">${esc(c.text)}<span class="pf-sr"> against the previous ${R.range} days</span></span>` : '';
      const help = kind === 'pharmacy' ? ` ${info(`${id}Tip`, `About ${label.toLowerCase()}`, tip)}` : '';
      return `<div class="pf-tile" id="${id}"><div class="lbl">${esc(label)}${help}</div><div class="pf-tv"><span class="v${k === 'sale' ? ' sale' : ''}" data-v>${now}</span>${delta}</div></div>`;
    };
    $('hqTiles').innerHTML = [
      tile('hqTileBrandEnq', 'Brand enquiries logged', 'brandCampaign', 'enquiry'),
      tile('hqTileBrandSale', 'Brand-driven sales', 'brandCampaign', 'sale'),
      tile('hqTileOwnEnq', 'Pharmacy enquiries logged', 'pharmacy', 'enquiry'),
      tile('hqTileOwnSale', 'Pharmacy-driven sales', 'pharmacy', 'sale'),
    ].join('');
  }

  function lines() {
    const days = (R.data && R.data.days) || [];
    return linesFor((R.data && R.data.series) || [], R.show, promotions() || [], days.length).map((l, i) => ({ ...l, color: PALETTE[i % PALETTE.length] }));
  }

  function renderChart() {
    const word = R.metric === 'sale' ? 'Sales' : 'Enquiries';
    $('hqChartT').textContent = `${word} per day`;
    const days = (R.data && R.data.days) || [];
    const all = lines();
    const shown = all.filter((l) => !R.hidden.has(l.id));
    const values = shown.flatMap((l) => (R.compare ? l.current.concat(l.previous) : l.current));
    const step = Math.max(1, Math.ceil(Math.max(4, ...values) / 4));
    const yMax = step * 4;
    const W = 1000, H = 240, n = days.length;
    const x = (i) => (n > 1 ? (i / (n - 1)) * W : W / 2);
    const y = (v) => H - (v / yMax) * H;
    const path = (vals) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
    const grid = [1, 2, 3].map((k) => `<line x1="0" x2="${W}" y1="${(H / 4) * k}" y2="${(H / 4) * k}" class="pf-grid" vector-effect="non-scaling-stroke"></line>`).join('');
    const paths = shown.map((l) => `<g data-line="${esc(l.id)}">${R.compare ? `<path class="pf-prev" d="${path(l.previous)}" stroke="${l.color}" vector-effect="non-scaling-stroke"></path>` : ''}<path class="pf-cur" d="${path(l.current)}" stroke="${l.color}" vector-effect="non-scaling-stroke"></path></g>`).join('');
    const label = `${word} per day, last ${R.range} days${R.compare ? ', with the previous period dashed' : ''}: ${shown.map((l) => `${l.name} ${sum(l.current)}`).join(', ') || 'no lines shown'}.`;
    $('hqPlot').innerHTML = n ? `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${grid}${paths}</svg>` : '';
    $('hqYAxis').innerHTML = [4, 3, 2, 1, 0].map((k) => `<span>${k * step}</span>`).join('');
    const ticks = n ? [...new Set([0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round(((n - 1) * 3) / 4), n - 1])] : [];
    $('hqXAxis').innerHTML = ticks.map((i) => `<span style="left:${n > 1 ? (i / (n - 1)) * 100 : 50}%">${esc(dayLabel(days[i]))}</span>`).join('');
    $('hqLegend').innerHTML = all.length
      ? all.map((l) => {
        const on = !R.hidden.has(l.id);
        return `<button type="button" class="pf-chip" aria-pressed="${on}" data-line="${esc(l.id)}" title="${on ? 'Hide' : 'Show'} ${esc(l.name)}"><span class="pf-dot" style="background:${on ? l.color : 'transparent'};border-color:${l.color}" aria-hidden="true"></span>${esc(l.name)}</button>`;
      }).join('')
      : '<span class="hint">Nothing logged in this period yet.</span>';
  }

  function renderTable() {
    $('hqTableNow').textContent = `Last ${R.range} days`;
    const list = pharmacyList();
    const ph = list.find((p) => p.storeCode === R.store);
    const rows = hqRows((R.data && R.data.series) || [], { store: R.store, storeName: ph ? ph.name || ph.storeCode : R.store, pharmacyCount: list.length });
    $('hqTableBody').innerHTML = rows.length
      ? rows.map((r) => {
        const c = change(r.now, r.prev);
        return `<tr><th scope="row">${esc(r.name)}</th><td class="sku">${r.sku ? esc(r.sku) : '<span class="none">No SKU</span>'}</td><td>${esc(r.promotion)}</td><td>${esc(r.where)}</td><td class="n"><b>${r.now}</b></td><td class="n">${r.prev}</td><td class="n"><span class="pf-delta ${c.dir}">${esc(c.text)}</span></td></tr>`;
      }).join('')
      : `<tr><td colspan="7" class="pf-empty">Nothing logged in the last ${R.range} days or the ${R.range} before.</td></tr>`;
  }

  function render() {
    renderStores();
    renderControls();
    const e = $('hqResErr');
    e.textContent = R.error;
    e.hidden = !R.error;
    renderTiles();
    renderChart();
    renderTable();
  }

  // ── controls ─────────────────────────────────────────────────────────

  $('hqStore').addEventListener('change', (e) => {
    const v = e.target.value;
    R.store = v === 'all' || pharmacyList().some((p) => p.storeCode === v) ? v : 'all';
    R.hidden.clear();
    load();
  });
  $('hqRange').addEventListener('change', (e) => {
    const n = Number(e.target.value);
    R.range = RANGES.includes(n) ? n : 14;
    load();
  });
  $('hqShow').addEventListener('change', (e) => {
    R.show = SHOWS.includes(e.target.value) ? e.target.value : 'items';
    R.hidden.clear();
    renderChart();
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('#hqCompare')) { R.compare = !R.compare; render(); return; }
    const m = e.target.closest('#hqMetric [role=tab]');
    if (m) { if (METRICS.includes(m.dataset.m) && m.dataset.m !== R.metric) { R.metric = m.dataset.m; renderControls(); load(); } return; }
    const chip = e.target.closest('.pf-chip');
    if (chip) {
      const id = chip.dataset.line;
      if (R.hidden.has(id)) R.hidden.delete(id); else R.hidden.add(id);
      renderChart();
      const again = root.querySelector(`.pf-chip[data-line="${CSS.escape(id)}"]`);
      if (again) again.focus();
    }
  });
  $('hqMetric').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    R.metric = R.metric === 'sale' ? 'enquiry' : 'sale';
    renderControls();
    const b = $('hqMetric').querySelector(`[data-m="${R.metric}"]`);
    if (b) b.focus();
    load();
  });

  return {
    get state() { return R; },
    /** Fresh numbers (called whenever the Results tab is shown). */
    refresh: load,
  };
}
