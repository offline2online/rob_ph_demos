// Promo Performance → Results (REQUIREMENTS.md item 39, docs/USER-GUIDE.md → "Results"): which brands and services
// drive enquiries and sales over a period, and how that compares with the previous period of the same length. No A/B
// testing: a pharmacy runs something for a few weeks, then looks here.
//
//   Controls   Date range (Last 7 / 14 / 28 days, default 14), Compare to previous period (default on), Sales /
//              Enquiries (default Sales).
//   Tiles      Brand enquiries logged, Brand-driven sales, Pharmacy enquiries logged, Pharmacy-driven sales for the
//              range; with compare on, ▲ / ▼ % against the previous range.
//   Chart      "Sales per day" / "Enquiries per day", a line per series, a point per day. Show: Brands and services
//              (a line per brand campaign, pharmacy brand and service), By promotion (Brand campaigns, then each
//              promotion featuring a brand or service: Sales Promos, Morning, Afternoon and any clone) or Total. With
//              compare on, each line has a dashed, lighter twin for the previous range, day for day. Legend chips
//              (aria-pressed) hide and show lines.
//   Records    Your records (item 40, a store user only: `records`): beside the heading, the logging streak ("Logged N
//              days in a row"); a tile per promotion (Brand campaigns, Sales Promos, Morning, Afternoon) with its best
//              week of sales, "Best week · best day N" and a trophy when a record was set this week. From
//              GET /api/admin/promo-records?storeCode= (config-api → records), loaded with the series. Head office's
//              Results never show it.
//   Table      Brand or service, Promotion, Last N days, Previous period, Change, by this period, most first.
//
// One call per range and measure: GET /api/admin/promo-series?storeCode=&from=&to=&metric= (config-api/src/
// promo-performance.js → series). It is called again each time the tab is shown, so a tap just logged on On your
// screens is in today's point and the totals.
//
// "By promotion" counts a brand or service in every promotion featuring it (as at its last tap), so those lines can add
// up to more than Total; the chart's info tooltip says so.

import { esc } from '../../js/tokens.js';
import { streakText } from './celebrate.js';

const TIME_ZONE = 'Australia/Sydney';
const RANGES = [7, 14, 28];
const METRICS = ['sale', 'enquiry'];
const ORDER = { brandCampaign: 0, brand: 1, service: 2 };
// Line colours: distinct in hue and lightness, readable on white (PH primary first).
const PALETTE = ['#169bc2', '#c2185b', '#2e7d32', '#d46b08', '#6a3fb5', '#0d5f7a', '#a8461b', '#5c6b7a', '#00897b', '#ad8b00', '#3949ab', '#8d6e63'];

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Today in Sydney, "YYYY-MM-DD". */
export function sydneyToday(now = new Date()) {
  return dayFmt.format(now);
}
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (day) => { const [, m, d] = day.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const sum = (a) => a.reduce((n, v) => n + v, 0);

/** Change against the previous period: {text, dir} — ▲ / ▼ with a whole percent, "New" from nothing, "0%" unchanged. */
export function change(now, prev) {
  if (!prev) return now ? { text: '▲ New', dir: 'up' } : { text: '0%', dir: 'flat' };
  const p = Math.round(((now - prev) / prev) * 100);
  if (p > 0) return { text: `▲ ${p}%`, dir: 'up' };
  if (p < 0) return { text: `▼ ${Math.abs(p)}%`, dir: 'down' };
  return { text: '0%', dir: 'flat' };
}

const itemName = (s) => (s.name || (s.promoKind === 'brandCampaign' ? 'Brand campaign' : s.itemId)) + (s.removed ? ' (removed)' : '');
const promotionText = (s) => (s.promoKind === 'brandCampaign' ? 'Brand campaign' : (s.featuredIn || []).map((f) => f.name).join(', ') || 'Not featured now');

/**
 * The lines to draw for one Show choice, from the API's series.
 * @param {object[]} series      the promo-series rows (current / previous per day)
 * @param {'items'|'promos'|'total'} show
 * @param {object[]} promotions  the pharmacy's promotions in tab order (By promotion follows it)
 * @param {number} days          the range's length (an empty line is all zeros)
 */
export function linesFor(series, show, promotions = [], days = 0) {
  const zeros = () => Array(days).fill(0);
  const addInto = (a, b) => { for (let i = 0; i < a.length; i++) a[i] += b[i] || 0; };
  if (show === 'total') {
    const l = { id: 'total', name: 'Total', current: zeros(), previous: zeros() };
    for (const s of series) { addInto(l.current, s.current); addInto(l.previous, s.previous); }
    return [l];
  }
  if (show === 'promos') {
    const out = [{ id: 'promo:brandCampaigns', name: 'Brand campaigns', current: zeros(), previous: zeros() }];
    const byId = new Map();
    for (const s of series) {
      if (s.promoKind === 'brandCampaign') { addInto(out[0].current, s.current); addInto(out[0].previous, s.previous); continue; }
      for (const f of s.featuredIn || []) {
        if (!byId.has(f.id)) byId.set(f.id, { id: `promo:${f.id}`, name: f.name, current: zeros(), previous: zeros() });
        const l = byId.get(f.id);
        addInto(l.current, s.current); addInto(l.previous, s.previous);
      }
    }
    // The pharmacy's promotions in tab order (with their names as they are now), then any no longer there.
    const rank = new Map(promotions.map((p, i) => [p.id, i]));
    const names = new Map(promotions.map((p) => [p.id, p.name]));
    const promo = [...byId.entries()]
      .map(([id, l]) => ({ ...l, name: names.get(id) || l.name, rank: rank.has(id) ? rank.get(id) : Infinity }))
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
      .map(({ rank: _r, ...l }) => l);
    return out.concat(promo);
  }
  return [...series]
    .sort((a, b) => (ORDER[a.promoKind] ?? 9) - (ORDER[b.promoKind] ?? 9))
    .map((s) => ({ id: `${s.promoKind}:${s.itemId}`, name: itemName(s), current: s.current.slice(), previous: s.previous.slice() }));
}

/**
 * @param {object} o
 * @param {object} o.api           the editor's API client (api.js: promoSeries)
 * @param {string} o.storeCode     the store (the store user's own)
 * @param {() => object[]} o.promotions  the pharmacy's promotions in tab order
 * @param {boolean} [o.records]    show Your records and the streak (a store user; never head office)
 */
export function createResults({ api, storeCode, promotions = () => [], records = false }) {
  const $ = (id) => document.getElementById(id);
  const R = { range: 14, compare: true, metric: 'sale', show: 'items', hidden: new Set(), data: null, records: null, seq: 0, loading: false, error: '' };

  function info(id, label, text) {
    return `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="${esc(label)}" aria-describedby="${id}">info</span><span class="infotip" id="${id}" role="tooltip">${esc(text)}</span></span>`;
  }

  // ── loading ──────────────────────────────────────────────────────────

  async function load() {
    const seq = ++R.seq;
    const to = sydneyToday();
    const from = addDays(to, -(R.range - 1));
    R.loading = true;
    $('pfResults').setAttribute('aria-busy', 'true');
    try {
      const [data, recs] = await Promise.all([
        api.promoSeries(storeCode, { from, to, metric: R.metric }),
        // Records are not worth failing the chart for: without them the section stays hidden.
        records && api.promoRecords ? api.promoRecords(storeCode).catch(() => null) : null,
      ]);
      if (seq !== R.seq) return; // a newer choice was made meanwhile
      R.data = data;
      R.records = recs;
      R.error = '';
    } catch (e) {
      if (seq !== R.seq) return;
      R.error = `Results could not load. ${(e && e.message) || ''}`.trim();
    }
    R.loading = false;
    $('pfResults').setAttribute('aria-busy', 'false');
    render();
  }

  // ── rendering ────────────────────────────────────────────────────────

  function renderControls() {
    $('pfRange').value = String(R.range);
    $('pfCompare').setAttribute('aria-checked', String(R.compare));
    $('pfMetric').querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.m === R.metric)));
    $('pfShow').value = R.show;
  }

  function renderTiles() {
    const s = (R.data && R.data.summary) || {};
    const v = (kind, range, k) => (((s[kind] || {})[range] || {})[k]) || 0;
    const tip = "Only the services and brands this pharmacy's own promotions feature.";
    const tile = (id, label, kind, k) => {
      const now = v(kind, 'current', k), prev = v(kind, 'previous', k), c = change(now, prev);
      const delta = R.compare ? `<span class="pf-delta ${c.dir}" data-delta title="Previous ${R.range} days: ${prev}">${esc(c.text)}<span class="pf-sr"> against the previous ${R.range} days</span></span>` : '';
      const help = kind === 'pharmacy' ? ` ${info(`${id}Tip`, `About ${label.toLowerCase()}`, tip)}` : '';
      return `<div class="pf-tile" id="${id}"><div class="lbl">${esc(label)}${help}</div><div class="pf-tv"><span class="v${k === 'sale' ? ' sale' : ''}" data-v>${now}</span>${delta}</div></div>`;
    };
    $('pfTiles').innerHTML = [
      tile('pfTileBrandEnq', 'Brand enquiries logged', 'brandCampaign', 'enquiry'),
      tile('pfTileBrandSale', 'Brand-driven sales', 'brandCampaign', 'sale'),
      tile('pfTileOwnEnq', 'Pharmacy enquiries logged', 'pharmacy', 'enquiry'),
      tile('pfTileOwnSale', 'Pharmacy-driven sales', 'pharmacy', 'sale'),
    ].join('');
  }

  function lines() {
    const days = (R.data && R.data.days) || [];
    return linesFor((R.data && R.data.series) || [], R.show, promotions() || [], days.length).map((l, i) => ({ ...l, color: PALETTE[i % PALETTE.length] }));
  }

  function renderChart() {
    const word = R.metric === 'sale' ? 'Sales' : 'Enquiries';
    $('pfChartT').textContent = `${word} per day`;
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
    $('pfPlot').innerHTML = n ? `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${grid}${paths}</svg>` : '';
    $('pfYAxis').innerHTML = [4, 3, 2, 1, 0].map((k) => `<span>${k * step}</span>`).join('');
    const ticks = n ? [...new Set([0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round(((n - 1) * 3) / 4), n - 1])] : [];
    $('pfXAxis').innerHTML = ticks.map((i) => `<span style="left:${n > 1 ? (i / (n - 1)) * 100 : 50}%">${esc(dayLabel(days[i]))}</span>`).join('');
    $('pfLegend').innerHTML = all.length
      ? all.map((l) => {
        const on = !R.hidden.has(l.id);
        return `<button type="button" class="pf-chip" aria-pressed="${on}" data-line="${esc(l.id)}" title="${on ? 'Hide' : 'Show'} ${esc(l.name)}"><span class="pf-dot" style="background:${on ? l.color : 'transparent'};border-color:${l.color}" aria-hidden="true"></span>${esc(l.name)}</button>`;
      }).join('')
      : '<span class="hint">Nothing logged in this period yet.</span>';
  }

  function renderTable() {
    const series = (R.data && R.data.series) || [];
    $('pfTableNow').textContent = `Last ${R.range} days`;
    const rows = series
      .map((s) => ({ s, now: s.total ?? sum(s.current), prev: s.previousTotal ?? sum(s.previous) }))
      .sort((a, b) => b.now - a.now || b.prev - a.prev || (ORDER[a.s.promoKind] ?? 9) - (ORDER[b.s.promoKind] ?? 9) || itemName(a.s).localeCompare(itemName(b.s)));
    $('pfTableBody').innerHTML = rows.length
      ? rows.map(({ s, now, prev }) => {
        const c = change(now, prev);
        return `<tr><th scope="row">${esc(itemName(s))}</th><td class="sku">${s.sku ? esc(s.sku) : '<span class="none">No SKU</span>'}</td><td>${esc(promotionText(s))}</td><td class="n"><b>${now}</b></td><td class="n">${prev}</td><td class="n"><span class="pf-delta ${c.dir}">${esc(c.text)}</span></td></tr>`;
      }).join('')
      : `<tr><td colspan="6" class="pf-empty">Nothing logged in the last ${R.range} days or the ${R.range} before.</td></tr>`;
  }

  /** Your records: the streak beside the heading and one tile per promotion (best week, best day, trophy this week). */
  function renderRecords() {
    const box = $('pfRecords');
    if (!box) return;
    const d = records && R.records;
    box.hidden = !d;
    if (!d) { box.innerHTML = ''; return; }
    const days = (d.streak && d.streak.days) || 0;
    const streak = days > 0
      ? `<span class="pf-streak" id="pfStreak" title="Days in a row your pharmacy has logged at least one enquiry or sale."><span class="ms" aria-hidden="true">local_fire_department</span>${esc(streakText(days))}</span>`
      : '';
    const tip = "Each promotion's best week (Monday to Sunday) and best day of sales logged here. A service in both Morning and Afternoon counts towards the one running when it's logged: Morning before 12:00, Afternoon after. The trophy shows a record set this week.";
    const tiles = (d.records || []).map((g) => {
      const trophy = g.recordThisWeek ? '<span class="ms pf-trophy" role="img" aria-label="New record this week" title="New record this week">emoji_events</span>' : '';
      return `<div class="pf-tile pf-rec" data-group="${esc(g.group)}"><div class="lbl">${esc(g.name)}${trophy}</div><div class="pf-tv"><span class="v" data-v>${Number(g.bestWeek) || 0}</span></div><div class="pf-rsub">Best week · best day <b data-d>${Number(g.bestDay) || 0}</b></div></div>`;
    }).join('');
    box.innerHTML = `<div class="pf-rech"><h2 class="sect pf-h" id="pfRecH">Your records <span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About your records" aria-describedby="pfRecTip">info</span><span class="infotip" id="pfRecTip" role="tooltip">${esc(tip)}</span></span></h2>${streak}</div>
      <div class="pf-tiles pf-rtiles" role="group" aria-labelledby="pfRecH">${tiles}</div>`;
  }

  function render() {
    renderControls();
    const e = $('pfResErr');
    e.textContent = R.error;
    e.hidden = !R.error;
    renderTiles();
    renderChart();
    renderRecords();
    renderTable();
  }

  // ── controls ─────────────────────────────────────────────────────────

  const root = $('pfResults');
  $('pfRange').addEventListener('change', (e) => {
    const n = Number(e.target.value);
    R.range = RANGES.includes(n) ? n : 14;
    load();
  });
  $('pfShow').addEventListener('change', (e) => {
    R.show = ['items', 'promos', 'total'].includes(e.target.value) ? e.target.value : 'items';
    R.hidden.clear();
    renderChart();
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('#pfCompare')) { R.compare = !R.compare; render(); return; }
    const m = e.target.closest('#pfMetric [role=tab]');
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
  $('pfMetric').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    R.metric = R.metric === 'sale' ? 'enquiry' : 'sale';
    renderControls();
    const b = $('pfMetric').querySelector(`[data-m="${R.metric}"]`);
    if (b) b.focus();
    load();
  });

  return {
    get state() { return R; },
    /** Fresh numbers (called whenever the Results tab is shown). */
    refresh: load,
  };
}
