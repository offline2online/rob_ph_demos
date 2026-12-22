// Promote › Prospects (TAM) (#promote/prospects): the global prospects database
// as an AG Grid, built the same way as Settings › User Management › Users
// (user-management.js): `ag-theme-alpine um-grid`, one header row whose headings are the filters, a
// checkbox column with a bulk bar, a pinned-right "⋯" menu, pagination.
// AG Grid is loaded lazily by docs-grid.js.
//
// One row per company PER COUNTRY in `prospects/{id}` (prospects-core.js).
// Filtering is the grid's own, in the header row (each text and number
// filter has a × to clear it), so the count, the CSV and LinkedIn exports and the
// bulk actions all see the same rows. Clicking a company opens a right-hand
// drawer with every field (editors can edit there). A write is live for
// everyone through onSnapshot. "Convert to lead" writes one Leads card whose id
// comes from the prospect's (leadIdForProspect), so a prospect can never become
// two leads, and links the two both ways (lead.prospectId, prospect.leadId).
// Saved filters (grid filter model + sort) are per browser
// (localStorage, bt-prospect-grid-filters).
//
// Two tabs (17 Nov 2026): Companies (all of the above) and Contacts
// (#promote/prospects?tab=contacts, prospect-contacts.js): every person at the
// TAM companies. The Chrome extension adds a LinkedIn profile through
// window.__phAddProspectContact, which this page defines once it is mounted.
//
// AWS Partner Account Mapping (24 Nov 2026, prospects-core.js): the "AWS
// Account Mapping" panel exports the upload file for Partner Central (the
// selected rows, else the companies due a re-sync, else all) and imports AWS's
// results CSV onto the matching records (awsMapping, with today as the
// last-synced date). The grid shows AWS propensity, Greenfield eligibility and
// the awareness rank (the order stage-1 awareness spend follows); "Rank by
// propensity" sorts by it. consoleConfig/accountMapping is the daily check
// written by functions/account-mapping.js.
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, onSnapshot, serverTimestamp, writeBatch,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { loadAgGrid } from "./docs-grid.js";
import {
  STATUSES, SIZE_BANDS, PRIORITIES, normaliseProspect, toCsv, toLinkedInCsv, statusLabel, sizeBandLabel, priorityLabel, leadIdForProspect, leadFieldsFromProspect,
  prospectFromInput, prospectKey, prospectIdFor, slugId, INDUSTRY_LABELS, UNASSIGNED_INDUSTRY, COUNTRIES, canonicalCountry, normaliseIndustry, AWS_REGIONS,
  PROPENSITY_BANDS, NOT_SYNCED, propensityLabel, ELIGIBILITY_OPTIONS, eligibilityKey, mappingPropensity, awarenessRanks, isHighPotential, isMappingStale,
  toAccountMappingCsv, parseAccountMappingCsv, planAccountMappingImport, MAPPING_STALE_DAYS,
  missingIndustriesReport, missingIndustriesCsv,
} from "./prospects-core.js";
import { SEED_PROSPECTS, SEED_SOURCE } from "./prospects-seed.js";
import { mountProspectDetail } from "./prospect-detail.js";
import { mountProspectContacts } from "./prospect-contacts.js";

const $ = (id) => document.getElementById(id);
const SAVED_KEY = "bt-prospect-grid-filters";
const LEGACY_KEY = "bt-prospect-filters";
const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
// The company's icon found by enrichment (functions/lead-enrich.js): the site icon, else the
// light-background logo. Empty when the record has not been enriched with one.
export const prospectIconUrl = (e) => (e && typeof e === "object" ? safeUrl(e.logoUrl) || safeUrl(e.logos && e.logos.light) : "");
const linkedinHref = (u) => (/^https:\/\/www\.linkedin\.com\/(company|showcase)\/[A-Za-z0-9_%.-]+\/$/.test(String(u || "")) ? String(u) : "");
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textModel = (v) => ({ filterType: "text", type: "contains", filter: v });

// The old toolbar's saved filters (dropdown values) as a grid filter model.
export function legacySavedToModel(f) {
  const m = {};
  if (f.industry) m.industry = textModel(f.industry);
  if (f.country || f.market) m.country = textModel(f.country || f.market);
  if (f.priority) m.priority = { value: f.priority };
  if (f.awsRegion) m.awsRegion = { value: f.awsRegion };
  if (f.campaign) m.campaigns = textModel(f.campaign);
  if (f.sizeBand) m.sizeBand = { value: f.sizeBand };
  if (f.status) m.status = { value: f.status };
  const min = Number(f.minStores), max = Number(f.maxStores);
  const hasMin = String(f.minStores || "").trim() !== "" && Number.isFinite(min);
  const hasMax = String(f.maxStores || "").trim() !== "" && Number.isFinite(max);
  if (hasMin && hasMax) m.storeCount = { filterType: "number", operator: "AND", conditions: [{ filterType: "number", type: "greaterThanOrEqual", filter: min }, { filterType: "number", type: "lessThanOrEqual", filter: max }] };
  else if (hasMin) m.storeCount = { filterType: "number", type: "greaterThanOrEqual", filter: min };
  else if (hasMax) m.storeCount = { filterType: "number", type: "lessThanOrEqual", filter: max };
  return m;
}
export function readSaved(raw) {
  const out = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    const name = String((s && s.name) || "").trim().slice(0, 60);
    if (!name || out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    const model = Object.assign({}, s.model && typeof s.model === "object" ? s.model : s.filter && typeof s.filter === "object" ? legacySavedToModel(s.filter) : {});
    delete model.markets; // the Markets column is gone; Country filters now
    const sort = Array.isArray(s.sort) ? s.sort.filter((x) => x && typeof x.colId === "string" && (x.sort === "asc" || x.sort === "desc")).map((x) => ({ colId: x.colId, sort: x.sort })) : [];
    out.push({ name, model, sort });
  }
  return out.slice(0, 30);
}

// A searchable multi-select ("set"-style) filter, used by every primary column
// (Country, Industry, Priority, Status, AWS region, Size band): the complete list
// of options (not only values present in the data), a search box that narrows
// it, tick several. The model is { values: [...] }; the old { value } model of a
// saved filter, and a Country text filter's { filter }, still load.
const UNASSIGNED = "__unassigned__";
class ListFilter {
  init(params) {
    this.params = params; this.selected = new Set(); this.panels = new Set();
    this.el = document.createElement("div");
    this.el.className = "pl-filter-host";
    this.mount(this.el);
  }
  // Options: [value, label] pairs, from the column's own list.
  options() { return this.params.values(); }
  mount(el) {
    const panel = buildListPanel(this, el);
    this.panels.add(panel);
    return panel;
  }
  setValues(list) {
    this.selected = new Set(list);
    this.panels.forEach((p) => p.sync());
    this.params.filterChangedCallback();
  }
  toggle(v) { const n = new Set(this.selected); if (n.has(v)) n.delete(v); else n.add(v); this.setValues([...n]); }
  getGui() { return this.el; }
  isFilterActive() { return this.selected.size > 0; }
  rowKey(p) {
    const raw = String((p.data || {})[this.params.colDef.field] == null ? "" : (p.data || {})[this.params.colDef.field]).trim();
    if (this.params.unassigned) return raw ? raw.toLowerCase() : UNASSIGNED;
    return (this.params.canon ? this.params.canon(raw) : raw).toLowerCase();
  }
  doesFilterPass(p) { const k = this.rowKey(p); return [...this.selected].some((v) => v.toLowerCase() === k); }
  getModel() { return this.selected.size ? { values: [...this.selected] } : null; }
  setModel(m) {
    const v = m && Array.isArray(m.values) ? m.values : m && m.value ? [m.value] : m && typeof m.filter === "string" && m.filter ? [this.params.canon ? this.params.canon(m.filter) : m.filter] : [];
    this.selected = new Set(v.map(String));
    this.panels.forEach((p) => p.sync());
  }
  afterGuiAttached() { this.panels.forEach((p) => p.render()); }
  destroy() { this.panels.clear(); }
}
// The searchable checkbox list. `f` is the filter; `into` is the element it fills.
function buildListPanel(f, into) {
  const label = f.params.colDef.headerName || "";
  into.innerHTML = `<div class="pl-search"><span class="material-symbols-outlined" aria-hidden="true">search</span><input type="text" class="pl-search-input" aria-label="Search ${esc(label)}" placeholder="Search ${esc(label.toLowerCase())}" autocomplete="off"></div>`
    + `<div class="pl-list" role="group" aria-label="${esc(label)} options"></div>`
    + `<div class="pl-foot"><span class="pl-count"></span><button type="button" class="pl-clear">Clear</button></div>`;
  const input = into.querySelector(".pl-search-input"), list = into.querySelector(".pl-list"), count = into.querySelector(".pl-count"), clear = into.querySelector(".pl-clear");
  const panel = {
    el: into, input,
    render() {
      const q = input.value.trim().toLowerCase();
      const opts = f.options().filter(([, l]) => !q || String(l).toLowerCase().includes(q));
      list.innerHTML = opts.length ? opts.map(([v, l]) => `<label class="pl-opt"><input type="checkbox" data-v="${esc(v)}"${[...f.selected].some((x) => x.toLowerCase() === String(v).toLowerCase()) ? " checked" : ""}><span>${esc(l)}</span></label>`).join("") : `<div class="pl-none">No match</div>`;
      this.sync(true);
    },
    sync(skipList) {
      if (!skipList) list.querySelectorAll("input[type=checkbox]").forEach((c) => { c.checked = [...f.selected].some((x) => x.toLowerCase() === c.dataset.v.toLowerCase()); });
      count.textContent = f.selected.size ? `${f.selected.size} selected` : "All";
      clear.disabled = !f.selected.size;
      if (panel.onChange) panel.onChange();
    },
  };
  input.addEventListener("input", () => panel.render());
  list.addEventListener("change", (e) => { const c = e.target.closest("input[type=checkbox]"); if (c) f.toggle(c.dataset.v); });
  clear.addEventListener("click", () => f.setValues([]));
  panel.render();
  return panel;
}
// The floating-filter cell: a button that shows the choice and opens the same list in a popover.
class ListFloatingFilter {
  init(params) {
    this.params = params; this.parent = null; this.open = false;
    this.btn = document.createElement("button");
    this.btn.type = "button"; this.btn.className = "pl-trigger";
    this.btn.setAttribute("aria-haspopup", "dialog"); this.btn.setAttribute("aria-expanded", "false");
    this.btn.setAttribute("aria-label", `Filter ${params.column.getColDef().headerName}`);
    this.paint(null);
    this.btn.addEventListener("click", () => (this.open ? this.close() : this.show()));
    params.parentFilterInstance((f) => { this.parent = f; });
  }
  paint(model) {
    const n = model && model.values ? model.values.length : 0;
    const opts = this.parent ? this.parent.options() : [];
    const one = n === 1 ? (opts.find(([v]) => String(v).toLowerCase() === String(model.values[0]).toLowerCase()) || [0, model.values[0]])[1] : "";
    this.btn.classList.toggle("has-value", n > 0);
    this.btn.innerHTML = `<span class="pl-trigger-text">${esc(n === 0 ? (this.params.allLabel || "All") : n === 1 ? one : `${n} selected`)}</span><span class="material-symbols-outlined" aria-hidden="true">${n ? "filter_alt" : "arrow_drop_down"}</span>`;
  }
  show() {
    this.params.parentFilterInstance((f) => {
      this.parent = f;
      const pop = document.createElement("div");
      pop.className = "pl-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", `${this.params.column.getColDef().headerName} filter`);
      document.body.appendChild(pop);
      const panel = f.mount(pop);
      panel.onChange = () => this.paint(f.getModel());
      const r = this.btn.getBoundingClientRect();
      const w = Math.max(r.width, 240);
      pop.style.minWidth = `${w}px`;
      pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
      const h = pop.offsetHeight;
      pop.style.top = `${r.bottom + h + 8 > window.innerHeight && r.top > h ? r.top - h - 4 : r.bottom + 4}px`;
      this.pop = pop; this.panel = panel; this.open = true;
      this.btn.setAttribute("aria-expanded", "true");
      panel.input.focus({ preventScroll: true });
      this.onDoc = (e) => { if (!pop.contains(e.target) && !this.btn.contains(e.target)) this.close(); };
      this.onKey = (e) => { if (e.key === "Escape") { this.close(); this.btn.focus(); } };
      document.addEventListener("click", this.onDoc, true);
      document.addEventListener("keydown", this.onKey);
    });
  }
  close() {
    if (!this.open) return;
    this.open = false;
    document.removeEventListener("click", this.onDoc, true);
    document.removeEventListener("keydown", this.onKey);
    if (this.parent && this.panel) this.parent.panels.delete(this.panel);
    if (this.pop) this.pop.remove();
    this.pop = null; this.panel = null;
    this.btn.setAttribute("aria-expanded", "false");
  }
  getGui() { return this.btn; }
  onParentModelChanged(model) { this.paint(model); }
  destroy() { this.close(); }
}

// The one header row. Each filterable column's heading IS its filter (no separate floating-filter row, no header
// menu, so no second copy of the filter): a search box for text columns (placeholder = the column name, × to
// clear), a number box for Stores / Contacts, and the tick-box list for the pick-lists, plus a sort button.
// Columns with no filter (select, LinkedIn, row menu) keep AG Grid's own header.
class FilterHeader {
  init(params) {
    this.params = params;
    const col = params.column, def = col.getColDef(), name = params.displayName || def.headerName || "";
    this.name = name; this.colId = col.getColId();
    this.el = document.createElement("div");
    this.el.className = "pf-head";
    this.kind = def.filter === ListFilter ? "list" : def.filter === "agNumberColumnFilter" ? "number" : "text";
    if (this.kind === "list") {
      this.list = new ListFloatingFilter();
      this.list.init({
        column: col, allLabel: name,
        parentFilterInstance: (cb) => { params.api.getColumnFilterInstance(this.colId).then((f) => { if (f) cb(f); }); },
      });
      this.el.appendChild(this.list.getGui());
    } else {
      const wrap = document.createElement("div");
      wrap.className = "ag-floating-filter-input pf-input";
      const input = document.createElement("input");
      input.type = this.kind === "number" ? "number" : "text"; input.className = "ag-input-field-input";
      input.placeholder = this.kind === "number" ? `${name} ≥` : name;
      input.setAttribute("aria-label", `${name} Filter Input`); input.autocomplete = "off";
      input.addEventListener("input", () => this.apply(input.value));
      wrap.appendChild(input); this.wrap = wrap; this.input = input;
      this.el.appendChild(wrap);
    }
    if (def.sortable !== false) {
      this.sortBtn = document.createElement("button");
      this.sortBtn.type = "button"; this.sortBtn.className = "pf-sort";
      this.sortBtn.addEventListener("click", (e) => params.progressSort(e.shiftKey));
      this.el.appendChild(this.sortBtn);
      this.onSort = () => this.paintSort();
      col.addEventListener("sortChanged", this.onSort);
      this.paintSort();
    }
    this.onFilter = () => this.paintFilter();
    params.api.addEventListener("filterChanged", this.onFilter);
    this.paintFilter();
  }
  apply(v) {
    const api = this.params.api, model = Object.assign({}, api.getFilterModel() || {});
    const t = String(v == null ? "" : v).trim();
    if (!t) delete model[this.colId];
    else model[this.colId] = this.kind === "number" ? { filterType: "number", type: "greaterThanOrEqual", filter: Number(t) } : textModel(t);
    api.setFilterModel(Object.keys(model).length ? model : null);
  }
  paintSort() {
    const s = this.params.column.getSort();
    this.sortBtn.setAttribute("aria-label", `Sort by ${this.name}${s ? (s === "asc" ? ", ascending" : ", descending") : ""}`);
    this.sortBtn.classList.toggle("is-on", !!s);
    this.sortBtn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${s === "asc" ? "arrow_upward" : s === "desc" ? "arrow_downward" : "unfold_more"}</span>`;
  }
  paintFilter() {
    const model = (this.params.api.getFilterModel() || {})[this.colId] || null;
    if (this.list) { this.list.paint(model); return; }
    const c = model && (model.filter != null ? model : model.conditions && model.conditions[0]);
    const v = c && c.filter != null ? String(c.filter) : "";
    if (this.input.value !== v && (!model || document.activeElement !== this.input)) this.input.value = v;
    this.wrap.classList.toggle("has-value", !!model);
  }
  getGui() { return this.el; }
  refresh() { return true; }
  destroy() {
    if (this.onSort) this.params.column.removeEventListener("sortChanged", this.onSort);
    if (this.onFilter) this.params.api.removeEventListener("filterChanged", this.onFilter);
    if (this.list) this.list.destroy();
  }
}

// The grid's AWS Account Mapping columns, read off each record's awsMapping,
// and the awareness rank across every record (prospects-core.js awarenessRanks).
export function withMapping(list) {
  const ranks = awarenessRanks(list);
  return list.map((p) => {
    const m = p.awsMapping;
    return {
      ...p,
      awsPropensity: mappingPropensity(p),
      awsGreenfield: eligibilityKey(m && m.greenfieldEligible),
      awsSalesMotion: eligibilityKey(m && m.salesMotionEligible),
      awsMatch: eligibilityKey(m && m.matched),
      awsSyncedMs: (m && m.lastSyncedAtMs) || 0,
      awsHighPotential: isHighPotential(p),
      awarenessRank: ranks.get(p.id) || null,
    };
  });
}

export function mountProspectsPage({ db, auth, canEdit, askName, runDelete }) {
  // The console's API headers (the same as app.js's consoleApiHeaders), for the detail view's Enrich button.
  const apiHeaders = async () => {
    const user = auth.currentUser;
    if (!user) throw new Error("Not signed in.");
    return { "X-Firebase-ID-Token": await user.getIdToken(), "Content-Type": "application/json" };
  };
  const page = $("prospects-page");
  const host = $("prospects-grid");
  const status = $("prospects-status");
  const pop = $("prospects-pop");
  let rows = [];
  let unsub = null;
  let started = false;
  let grid = null;
  let gridLoading = null;
  let saved = [];
  let popAnchor = null;
  const me = () => String((auth.currentUser && auth.currentUser.email) || "").toLowerCase();
  const say = (t, bad) => { status.textContent = t || ""; status.classList.toggle("is-error", !!bad); };

  try {
    const raw = localStorage.getItem(SAVED_KEY) || localStorage.getItem(LEGACY_KEY) || "[]";
    saved = readSaved(JSON.parse(raw));
  } catch { saved = []; }
  const persistSaved = () => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch { /* private mode */ } };

  // ── Popup menu (row actions, saved filters, columns) ─────────────────────
  function closePop() { pop.hidden = true; pop.innerHTML = ""; if (popAnchor) popAnchor.setAttribute("aria-expanded", "false"); popAnchor = null; }
  function openPop(anchor, html, onItem) {
    if (popAnchor === anchor && !pop.hidden) { closePop(); return; }
    closePop();
    popAnchor = anchor; anchor.setAttribute("aria-expanded", "true");
    pop.innerHTML = html; pop.style.maxHeight = ""; pop.hidden = false;
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth;
    // Open below the button, or above it when there is more room there, and never past the
    // edge of the screen: on a phone a long list (Columns) scrolls inside the menu instead.
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = pop.offsetHeight > below && above > below;
    const room = Math.max(120, up ? above : below);
    if (pop.offsetHeight > room) pop.style.maxHeight = `${room}px`;
    const h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    // Below the button, else above it; either way kept inside the viewport (the Columns list is long on a phone).
    const top = up ? r.top - h - 4 : r.bottom + 4;
    pop.style.top = `${Math.max(8, Math.min(top, window.innerHeight - h - 8))}px`;
    pop._onItem = onItem;
    const first = pop.querySelector("button, input");
    if (first) first.focus({ preventScroll: true });
  }
  pop.addEventListener("click", (e) => {
    const t = e.target.closest("[data-pop]");
    if (t && pop._onItem) pop._onItem(t.dataset.pop, t.dataset.arg, t);
  });
  document.addEventListener("click", (e) => { if (!pop.hidden && !pop.contains(e.target) && !(popAnchor && popAnchor.contains(e.target))) closePop(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) { const a = popAnchor; closePop(); if (a) a.focus(); } });

  // ── Header: count, bulk bar ──────────────────────────────────────
  const filteredRows = () => {
    const out = [];
    if (grid) grid.api.forEachNodeAfterFilterAndSort((n) => { if (n.data) out.push(n.data); });
    return out;
  };
  const selectedRows = () => (grid ? grid.api.getSelectedRows() : []);
  function updateCount() {
    const total = rows.length;
    const shown = grid ? filteredRows().length : total;
    const word = total === 1 ? "Prospect" : "Prospects";
    $("prospects-count").innerHTML = shown === total ? `<b>${total.toLocaleString("en-GB")}</b> ${word}` : `<b>${shown.toLocaleString("en-GB")}</b> of ${total.toLocaleString("en-GB")} ${word}`;
    $("prospects-empty").hidden = total > 0;
    $("prospects-seed-btn").hidden = total > 0 || !canEdit();
    host.hidden = total === 0;
    $("prospects-tools").hidden = total === 0;
    const gaps = missingIndustriesReport(rows).unassigned;
    $("prospects-gaps-btn").textContent = gaps ? `Missing industries (${gaps.toLocaleString("en-GB")})` : "Missing industries";
    if (!$("prospect-gaps-backdrop").hidden) renderGaps();
    if (!$("prospect-awsmap-backdrop").hidden) renderAwsmap();
  }
  function updateBulk() {
    const sel = selectedRows();
    $("prospects-bulk").hidden = sel.length === 0 || !canEdit();
    $("prospects-bulk-count").textContent = `${sel.length} selected`;
  }

  function download(list, stem, build = toCsv, noun = "prospect") {
    const blob = new Blob([build(list)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${stem}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    say(`Exported ${list.length.toLocaleString("en-GB")} ${list.length === 1 ? noun : noun + "s"}.`);
  }
  $("prospects-export").addEventListener("click", () => download(filteredRows(), "prospects"));
  // LinkedIn Campaign Manager's Matched Audiences company list: the selected rows, else the filtered ones.
  $("prospects-export-linkedin").addEventListener("click", () => {
    const sel = selectedRows();
    download(sel.length ? sel : filteredRows(), "prospects-linkedin", toLinkedInCsv, "company");
  });
  $("prospects-export-selected").addEventListener("click", () => { const l = selectedRows(); if (l.length) download(l, "prospects-selected"); });

  // ── Saved filters ────────────────────────────────────────────────────────
  function currentView() {
    const sort = grid ? grid.api.getColumnState().filter((c) => c.sort).sort((a, b) => (a.sortIndex || 0) - (b.sortIndex || 0)).map((c) => ({ colId: c.colId, sort: c.sort })) : [];
    return { model: grid ? grid.api.getFilterModel() : {}, sort };
  }
  function applyView(v) {
    if (!grid) return;
    grid.api.setFilterModel(Object.keys(v.model || {}).length ? v.model : null);
    grid.api.applyColumnState({ state: (v.sort || []).map((s, i) => ({ colId: s.colId, sort: s.sort, sortIndex: i })), defaultState: { sort: null } });
  }
  function savedMenuHtml() {
    const items = saved.map((s) => `<div class="prospects-pop-row"><button type="button" role="menuitem" class="prospects-pop-item" data-pop="apply" data-arg="${esc(s.name)}">${esc(s.name)}</button><button type="button" class="prospects-pop-del" data-pop="delete" data-arg="${esc(s.name)}" aria-label="Delete the saved filter ${esc(s.name)}"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button></div>`).join("");
    return `<button type="button" role="menuitem" class="prospects-pop-item" data-pop="savefilter"><span class="material-symbols-outlined" aria-hidden="true">add</span>Save current filter…</button>`
      + `<button type="button" role="menuitem" class="prospects-pop-item" data-pop="reset"><span class="material-symbols-outlined" aria-hidden="true">close</span>Clear all filters</button>`
      + (items ? `<div class="prospects-pop-sep"></div>${items}` : "");
  }
  function savedMenuAction(act, arg) {
    if (act === "reset") { applyView({ model: {}, sort: [] }); closePop(); return; }
    if (act === "apply") { const s = saved.find((x) => x.name === arg); if (s) applyView(s); closePop(); say(`Applied the filter "${arg}".`); return; }
    if (act === "delete") {
      saved = saved.filter((s) => s.name !== arg); persistSaved(); say(`Deleted the filter "${arg}".`);
      openPop(popAnchor, savedMenuHtml(), savedMenuAction); return;
    }
    if (act === "savefilter") {
      const anchor = popAnchor; closePop();
      (async () => {
        const v = currentView();
        if (!Object.keys(v.model).length && !v.sort.length) { say("Set a filter or sort to save.", true); return; }
        const name = await askName("Name this filter");
        const n = String(name == null ? "" : name).trim().slice(0, 60);
        if (name == null) return;
        if (!n) { say("Name the filter before saving it.", true); return; }
        saved = readSaved([...saved.filter((s) => s.name.toLowerCase() !== n.toLowerCase()), { name: n, ...v }]); persistSaved();
        say(`Saved the filter "${n}".`);
        if (anchor) anchor.focus();
      })();
    }
  }
  $("prospects-saved-btn").addEventListener("click", (e) => openPop(e.currentTarget, savedMenuHtml(), savedMenuAction));

  // ── Columns chooser ──────────────────────────────────────────────────────
  $("prospects-columns-btn").addEventListener("click", (e) => {
    if (!grid) return;
    const cols = grid.api.getColumns().filter((c) => c.getColDef().headerName && !["select", "actions"].includes(c.getColId()));
    const html = cols.map((c) => `<label class="prospects-pop-check" role="menuitemcheckbox"><input type="checkbox" data-pop="col" data-arg="${esc(c.getColId())}"${c.isVisible() ? " checked" : ""}>${esc(c.getColDef().headerName)}</label>`).join("");
    openPop(e.currentTarget, html, (act, arg, el) => { if (act === "col") grid.api.setColumnsVisible([arg], el.checked); });
  });

  // ── Convert to lead, status ──────────────────────────────────────────────
  async function convert(id, quiet) {
    const p = rows.find((x) => x.id === id);
    if (!p || !canEdit()) return false;
    if (p.leadId) { if (!quiet) window.location.hash = "#promote/leads"; return true; }
    if (!quiet) say(`Converting ${p.name}…`);
    try {
      const leadRef = doc(db, "leads", leadIdForProspect(p.id));
      const existing = await getDoc(leadRef);
      if (!existing.exists()) {
        await setDoc(leadRef, {
          ...leadFieldsFromProspect(p, me()),
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(), stageChangedAt: serverTimestamp(), createdByEmail: me(), updatedByEmail: me(),
        });
      }
      await updateDoc(doc(db, "prospects", p.id), { leadId: leadRef.id, status: "converted", updatedAt: serverTimestamp(), updatedByEmail: me() });
      if (!quiet) say(existing.exists() ? `${p.name} already had a lead; the two are now linked.` : `${p.name} is now a lead.`);
      return true;
    } catch (e) {
      say(`Couldn't convert ${p.name}: ${e && e.message ? e.message : e}`, true);
      return false;
    }
  }
  async function setStatus(ids, next) {
    if (!canEdit() || !ids.length) return;
    try {
      for (let i = 0; i < ids.length; i += 400) {
        const batch = writeBatch(db);
        ids.slice(i, i + 400).forEach((id) => batch.update(doc(db, "prospects", id), { status: next, updatedAt: serverTimestamp(), updatedByEmail: me() }));
        await batch.commit();
      }
      say(`Set ${ids.length} ${ids.length === 1 ? "prospect" : "prospects"} to ${statusLabel(next)}.`);
    } catch (e) { say(`Couldn't save the status: ${e && e.message ? e.message : e}`, true); }
  }
  const SETTABLE = STATUSES.filter((s) => s.key !== "converted"); // Converted is set only by Convert to lead
  $("prospects-bulk-status").innerHTML = SETTABLE.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join("");
  $("prospects-bulk-apply").addEventListener("click", () => setStatus(selectedRows().map((r) => r.id), $("prospects-bulk-status").value));

  // The "⋯" menu on a row.
  function rowMenu(anchor, p) {
    const item = (act, icon, label, arg) => `<button type="button" role="menuitem" class="prospects-pop-item" data-pop="${act}"${arg ? ` data-arg="${esc(arg)}"` : ""}>${icon ? `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span>` : `<span class="prospects-pop-gap" aria-hidden="true"></span>`}${esc(label)}</button>`;
    let html = item("profile", "business", "Open company profile");
    if (p.leadId) html += item("view", "open_in_new", "View lead");
    else if (canEdit()) html += item("convert", "add", "Convert to lead");
    if (canEdit()) {
      html += `<div class="prospects-pop-sep"></div><div class="prospects-pop-label">Set status</div>`;
      html += SETTABLE.map((s) => item("status", s.key === p.status ? "check_circle" : "", s.label, s.key)).join("");
    }
    html += `<div class="prospects-pop-sep"></div>` + item("open", "right_panel_open", "Open all fields");
    if (safeUrl(p.website)) html += item("site", "link", "Open website");
    openPop(anchor, html, (act, arg) => {
      closePop();
      if (act === "profile") openDetail(p.id);
      else if (act === "view") window.location.hash = "#promote/leads";
      else if (act === "convert") convert(p.id);
      else if (act === "status") setStatus([p.id], arg);
      else if (act === "open") openDrawer(p.id);
      else if (act === "site") window.open(safeUrl(p.website), "_blank", "noopener,noreferrer");
      anchor.focus();
    });
  }

  // ── Company detail view ──────────────────────────────────────────────────
  let contactsUi = null;
  const detailUi = mountProspectDetail({
    db, root: $("prospect-detail"), canEdit, me, say, apiHeaders, runDelete,
    getRow: (id) => rows.find((x) => x.id === id) || null,
    getCompanyRows: (key) => rows.filter((x) => slugId(x.name) === key),
    onAllFields: (id) => openDrawer(id, null),
    onClose: () => { page.classList.remove("is-detail"); closePop(); },
    getContacts: (key) => (contactsUi ? contactsUi.forCompany(key) : []),
    onAddContact: (id, from) => contactsUi && contactsUi.openForm({ prospectId: id }, from),
    onOpenContact: (cid, from) => contactsUi && contactsUi.openForm({ id: cid }, from),
  });
  function openDetail(id, tab) {
    closePop();
    if (currentTab === "contacts") { history.replaceState(null, "", "#promote/prospects"); showTab("companies"); }
    page.classList.add("is-detail"); detailUi.open(id, tab); window.scrollTo(0, 0);
  }

  // ── Tabs: Companies | Contacts ───────────────────────────────────────────
  let currentTab = "companies";
  const tabFromHash = () => (new URLSearchParams(String(window.location.hash).split("?")[1] || "").get("tab") === "contacts" ? "contacts" : "companies");
  const tabHash = (t) => (t === "contacts" ? "#promote/prospects?tab=contacts" : "#promote/prospects");
  function showTab(t) {
    currentTab = t;
    page.classList.toggle("is-contacts", t === "contacts");
    document.querySelectorAll("[data-prospects-tab]").forEach((b) => {
      const on = b.dataset.prospectsTab === t;
      b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
    });
    $("prospects-contacts").hidden = t !== "contacts";
    if (t === "contacts") { closePop(); if (contactsUi) contactsUi.show(); }
    else if (contactsUi) contactsUi.hide();
  }
  document.querySelectorAll("[data-prospects-tab]").forEach((b) => b.addEventListener("click", () => {
    const t = b.dataset.prospectsTab;
    if (t === currentTab && !detailUi.isOpen()) return;
    if (detailUi.isOpen()) { detailUi.close(); page.classList.remove("is-detail"); }
    if (window.location.hash !== tabHash(t)) window.location.hash = tabHash(t);
    else showTab(t);
  }));
  $("prospects-tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = currentTab === "contacts" ? "companies" : "contacts";
    const b = document.querySelector(`[data-prospects-tab="${next}"]`);
    if (b) { b.click(); b.focus(); }
  });
  window.addEventListener("hashchange", () => {
    const base = String(window.location.hash).split("?")[0];
    if (detailUi.isOpen() && (base !== "#promote/prospects" || tabFromHash() === "contacts")) { detailUi.close(); page.classList.remove("is-detail"); }
    if (base === "#promote/prospects" && tabFromHash() !== currentTab) showTab(tabFromHash());
  });

  // ── Contacts ─────────────────────────────────────────────────────────────
  contactsUi = mountProspectContacts({
    db, canEdit, me, say, runDelete,
    getProspects: () => rows,
    openCompany: (id) => openDetail(id, "contacts"),
    onChange: () => detailUi.refresh(),
  });
  // The Chrome extension's entry point: it runs this in the console's tab with what it read off a LinkedIn profile.
  window.__phAddProspectContact = async (payload) => {
    await prospectsReady; // so the company can be matched
    if (detailUi.isOpen()) { detailUi.close(); page.classList.remove("is-detail"); }
    if (currentTab !== "contacts") { history.replaceState(null, "", tabHash("contacts")); showTab("contacts"); }
    return contactsUi.addFromExtension(payload);
  };

  // ── Starter set ──────────────────────────────────────────────────────────
  $("prospects-seed-btn").addEventListener("click", async () => {
    if (!canEdit()) return;
    say("Loading the starter set…");
    try {
      const have = new Set((await getDocs(collection(db, "prospects"))).docs.map((d) => { const q = normaliseProspect(d.id, d.data()); return prospectKey(q.name, q.country); }));
      const todo = SEED_PROSPECTS.map((s) => ({ ...prospectFromInput({ ...s, country: s.hqCountry, source: SEED_SOURCE }) }))
        .filter((r) => r.errors.length === 0 && !have.has(prospectKey(r.fields.name, r.fields.country)))
        .map((r) => ({ ...r, id: prospectIdFor(r.fields.name, r.fields.country) }));
      for (let i = 0; i < todo.length; i += 400) {
        const batch = writeBatch(db);
        todo.slice(i, i + 400).forEach((r) => batch.set(doc(db, "prospects", r.id), {
          ...r.fields, leadId: "", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdByEmail: me(), updatedByEmail: me(),
        }));
        await batch.commit();
      }
      say(`Loaded ${todo.length} prospects.`);
    } catch (e) { say(`Couldn't load the starter set: ${e && e.message ? e.message : e}`, true); }
  });

  // ── Clear (×) buttons in the floating text and number filters ────────────
  // AG Grid builds the floating filter inputs itself (and again whenever a column is shown or
  // the header refreshes), so the × is added to whatever inputs exist, and its visibility follows
  // the input's value.
  function syncClears() {
    host.querySelectorAll(".ag-floating-filter-input").forEach((wrap) => {
      const input = wrap.querySelector("input:not([type=checkbox]):not([type=radio])");
      if (!input) return;
      if (!wrap.querySelector(".prospect-clear")) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "prospect-clear";
        // The floating filter cell carries no column id; its input is labelled "<heading> Filter Input".
        const heading = String(input.getAttribute("aria-label") || "").replace(/\s*Filter Input$/i, "");
        const head = grid ? grid.api.getColumns().find((c) => c.getColDef().headerName === heading) : null;
        b.dataset.clearCol = head ? head.getColId() : "";
        b.dataset.heading = heading;
        b.setAttribute("aria-label", `Clear the ${heading} filter`);
        b.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">close</span>';
        wrap.appendChild(b);
      }
      wrap.classList.toggle("has-value", input.value !== "");
    });
  }
  function watchFilters() {
    let queued = false;
    const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; syncClears(); }); };
    host.addEventListener("input", later);
    host.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest(".prospect-clear");
      if (!b || !grid) return;
      e.preventDefault(); e.stopPropagation();
      const model = Object.assign({}, grid.api.getFilterModel());
      if (!b.dataset.clearCol) return;
      delete model[b.dataset.clearCol];
      grid.api.setFilterModel(Object.keys(model).length ? model : null);
      setTimeout(syncClears, 0);
      const input = b.parentElement.querySelector("input");
      if (input) input.focus({ preventScroll: true });
    });
    new MutationObserver(later).observe(host, { childList: true, subtree: true });
    later();
  }

  // ── AWS Account Mapping: upload file out, AWS's results in (prospects-core.js) ──
  const mapBox = $("prospect-awsmap-backdrop");
  let mapOpener = null;
  let mapCheck = null; // consoleConfig/accountMapping, the daily check (functions/account-mapping.js)
  const fmtDay = (msv) => (msv ? new Date(msv).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
  const dueRows = () => rows.filter((p) => p.status !== "disqualified" && p.status !== "converted" && isMappingStale(p, Date.now()));
  function uploadRows() {
    const sel = selectedRows();
    if (sel.length) return { list: sel, what: "selected" };
    const due = dueRows();
    return due.length ? { list: due, what: "due" } : { list: rows, what: "all" };
  }
  function renderAwsmap() {
    const n = (v) => v.toLocaleString("en-GB");
    const synced = rows.filter((p) => p.awsMapping && p.awsMapping.lastSyncedAtMs);
    const last = synced.reduce((m, p) => Math.max(m, p.awsMapping.lastSyncedAtMs), 0);
    const due = dueRows().length;
    $("prospect-awsmap-sub").textContent = last ? `${n(synced.length)} of ${n(rows.length)} companies synced · last import ${fmtDay(last)}` : `None of the ${n(rows.length)} companies synced yet`;
    const kpi = (label, v) => `<div class="prospect-awsmap-kpi"><dt>${esc(label)}</dt><dd>${n(v)}</dd></div>`;
    const checked = mapCheck && mapCheck.checkedAt && typeof mapCheck.checkedAt.toMillis === "function" ? fmtDay(mapCheck.checkedAt.toMillis()) : "";
    $("prospect-awsmap-body").innerHTML = (due
      ? `<p class="prospect-awsmap-alert" role="status"><span class="material-symbols-outlined" aria-hidden="true">schedule</span><span>${n(due)} ${due === 1 ? "company is" : "companies are"} due a re-sync (never synced, or last synced over ${MAPPING_STALE_DAYS} days ago).${checked ? ` Checked daily, last ${esc(checked)}.` : ""}</span></p>`
      : `<p class="prospect-awsmap-alert is-ok" role="status"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><span>Every company was synced in the last ${MAPPING_STALE_DAYS} days.</span></p>`)
      + `<dl class="prospect-awsmap-kpis">${kpi("Matched to AWS", rows.filter((p) => p.awsMapping && p.awsMapping.matched === true).length)}${kpi("High propensity", rows.filter((p) => p.awsPropensity === "high").length)}${kpi("Greenfield eligible", rows.filter((p) => p.awsGreenfield === "yes").length)}${kpi("High-potential shared", rows.filter((p) => p.awsHighPotential).length)}</dl>`;
    const u = uploadRows();
    $("prospect-awsmap-export").textContent = u.what === "selected" ? `Export upload file (${n(u.list.length)} selected)` : u.what === "due" ? `Export upload file (${n(u.list.length)} due)` : "Export upload file";
    $("prospect-awsmap-export").disabled = !u.list.length;
  }
  function awsmapResult(text, bad) {
    const el = $("prospect-awsmap-result");
    el.textContent = text || ""; el.hidden = !text; el.classList.toggle("is-error", !!bad);
  }
  async function openAwsmap(opener) {
    closePop();
    mapOpener = opener || null;
    awsmapResult("");
    renderAwsmap();
    mapBox.hidden = false;
    $("prospect-awsmap-close").focus();
    try { const snap = await getDoc(doc(db, "consoleConfig", "accountMapping")); mapCheck = snap.exists() ? snap.data() : null; } catch { mapCheck = null; }
    if (!mapBox.hidden) renderAwsmap();
  }
  function closeAwsmap(restoreFocus = true) {
    const opener = mapOpener;
    mapOpener = null; mapBox.hidden = true;
    if (restoreFocus && opener && opener.isConnected) opener.focus();
  }
  async function importAwsmap(file) {
    if (!file || !canEdit()) return;
    awsmapResult("Reading the file…");
    let text = "";
    try { text = await file.text(); } catch (e) { awsmapResult(`Couldn't read the file: ${e && e.message ? e.message : e}`, true); return; }
    const parsed = parseAccountMappingCsv(text);
    if (parsed.errors.length) { awsmapResult(parsed.errors.join(" "), true); return; }
    const plan = planAccountMappingImport(rows, parsed, Date.now());
    try {
      for (let i = 0; i < plan.updates.length; i += 400) {
        const batch = writeBatch(db);
        // The sync date is the server's clock, like updatedAt.
        for (const u of plan.updates.slice(i, i + 400)) batch.update(doc(db, "prospects", u.id), { ...u.fields, awsMapping: { ...u.fields.awsMapping, lastSyncedAt: serverTimestamp() }, updatedAt: serverTimestamp(), updatedByEmail: me() });
        await batch.commit();
      }
    } catch (e) { awsmapResult(`Couldn't save the results: ${e && e.message ? e.message : e}`, true); return; }
    const parts = [`Updated ${plan.updates.length.toLocaleString("en-GB")} ${plan.updates.length === 1 ? "company" : "companies"} from AWS Account Mapping.`];
    if (plan.unmatched.length) parts.push(`${plan.unmatched.length} ${plan.unmatched.length === 1 ? "row matched" : "rows matched"} no company: ${plan.unmatched.slice(0, 5).map((u) => `line ${u.line}${u.name ? ` (${u.name})` : ""}`).join(", ")}${plan.unmatched.length > 5 ? ", …" : ""}.`);
    if (parsed.unknownHeaders.length) parts.push(`Columns not read: ${parsed.unknownHeaders.slice(0, 8).join(", ")}.`);
    awsmapResult(parts.join(" "), !plan.updates.length);
    say(parts[0]);
  }
  $("prospects-awsmap-btn").addEventListener("click", (e) => openAwsmap(e.currentTarget));
  $("prospect-awsmap-close").addEventListener("click", () => closeAwsmap());
  mapBox.addEventListener("click", (e) => { if (e.target === mapBox) closeAwsmap(); });
  mapBox.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeAwsmap(); return; }
    if (e.key !== "Tab") return; // keep focus inside the panel
    const f = [...$("prospect-awsmap").querySelectorAll("button:not([disabled]), [tabindex='0']")].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  $("prospect-awsmap-export").addEventListener("click", () => {
    const u = uploadRows();
    if (u.list.length) download(u.list, "aws-account-mapping-upload", toAccountMappingCsv, "company");
  });
  $("prospect-awsmap-import").addEventListener("click", () => { if (canEdit()) $("prospect-awsmap-file").click(); });
  $("prospect-awsmap-file").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    await importAwsmap(f);
  });
  // The AWS columns are off by default (the default columns fit without scrolling);
  // these two show them with the ranking or the filter applied.
  async function showAws(cols, apply) {
    const g = await ensureGrid();
    if (!g) return;
    g.api.setColumnsVisible(cols, true);
    apply(g.api);
    closeAwsmap(false);
    $("prospects-awsmap-btn").focus();
  }
  $("prospect-awsmap-show").addEventListener("click", () => showAws(["awsPropensity", "awarenessRank"], (api) => api.applyColumnState({ state: [{ colId: "awarenessRank", sort: "asc" }], defaultState: { sort: null } })));
  $("prospect-awsmap-greenfield").addEventListener("click", () => showAws(["awsPropensity", "awsGreenfield"], (api) => api.setFilterModel(Object.assign({}, api.getFilterModel() || {}, { awsGreenfield: { values: ["yes"] } }))));

  // ── Missing industries: every company with no website industry, grouped by
  // the industry it would need (missingIndustriesReport). "Show in grid" sets
  // the Industry column's Unassigned filter, so new blank companies are easy to spot.
  const gapsBox = $("prospect-gaps-backdrop");
  let gapsOpener = null;
  function renderGaps() {
    const r = missingIndustriesReport(rows);
    $("prospect-gaps-sub").textContent = `${r.unassigned.toLocaleString("en-GB")} of ${r.total.toLocaleString("en-GB")} companies have no website industry · ${r.groups.length} ${r.groups.length === 1 ? "industry" : "industries"} needed`;
    $("prospect-gaps-body").innerHTML = r.groups.length
      ? r.groups.map((g) => `<section class="prospect-gaps-group"><h3><span>${esc(g.label)}</span><span class="prospect-gaps-count">${g.count} ${g.count === 1 ? "company" : "companies"}</span></h3>`
        + `<ul class="prospect-gaps-list">${g.companies.map((c) => `<li>${esc(c.name)}${c.country ? ` <span class="prospect-gaps-country">· ${esc(c.country)}</span>` : ""}</li>`).join("")}</ul></section>`).join("")
      : `<p class="field-hint">Every company has a website industry.</p>`;
    $("prospect-gaps-show").disabled = !r.unassigned;
    $("prospect-gaps-export").disabled = !r.unassigned;
  }
  function openGaps(opener) {
    closePop();
    gapsOpener = opener || null;
    renderGaps();
    gapsBox.hidden = false;
    $("prospect-gaps-close").focus();
  }
  function closeGaps(restoreFocus = true) {
    const opener = gapsOpener;
    gapsOpener = null; gapsBox.hidden = true;
    if (restoreFocus && opener && opener.isConnected) opener.focus();
  }
  $("prospects-gaps-btn").addEventListener("click", (e) => openGaps(e.currentTarget));
  $("prospect-gaps-close").addEventListener("click", () => closeGaps());
  gapsBox.addEventListener("click", (e) => { if (e.target === gapsBox) closeGaps(); });
  gapsBox.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeGaps(); return; }
    if (e.key !== "Tab") return; // keep focus inside the panel
    const f = [...$("prospect-gaps").querySelectorAll("button:not([disabled])")].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  $("prospect-gaps-show").addEventListener("click", async () => {
    const g = await ensureGrid();
    if (!g) return;
    const model = Object.assign({}, g.api.getFilterModel() || {}, { industry: { values: [UNASSIGNED] } });
    g.api.setFilterModel(model);
    closeGaps(false);
    $("prospects-gaps-btn").focus();
  });
  $("prospect-gaps-export").addEventListener("click", () => {
    const r = missingIndustriesReport(rows);
    download(r.groups.flatMap((g) => g.companies), "missing-industries", () => missingIndustriesCsv(r));
  });

  // ── The detail drawer ────────────────────────────────────────────────────
  const drawer = $("prospect-drawer-backdrop");
  let drawerId = null, drawerOpener = null, editing = false;
  const dash = '<span class="field-hint">—</span>';
  const drow = (label, html) => `<div class="lead-sum-row"><dt>${esc(label)}</dt><dd>${html || dash}</dd></div>`;
  const dtext = (v) => (v ? esc(v) : "");
  const FORM = [
    ["name", "Company", "text"], ["country", "Country", "text"], ["website", "Website", "text"],
    ["altNames", "Alternative names (comma separated)", "text"], ["emailDomains", "Email domains (comma separated)", "text"], ["awsAccountId", "AWS account ID (12 digits, if known)", "text"], ["industry", "Industry", "text"], ["subIndustry", "Sub-industry", "text"],
    ["hqCountry", "HQ country", "text"], ["markets", "Other markets (comma separated)", "text"], ["awsRegion", "AWS region", "text"],
    ["priority", "Priority", "select"], ["status", "Status", "select"], ["storePresence", "Store presence (as written)", "text"], ["storeCount", "Store count", "text"],
    ["ownership", "Ownership", "text"], ["decisionMakers", "Decision makers", "textarea"], ["linkedinUrl", "LinkedIn company page", "text"],
    ["linkedinOrgId", "LinkedIn organisation id (digits)", "text"], ["linkedinVerified", "LinkedIn page verified", "checkbox"], ["insights", "Insights", "textarea"],
    ["contacts", "Contacts (one per line: name | role | last contact | AWS account ID | email)", "textarea"], ["vendors", "Current vendors (comma separated)", "text"],
    ["campaigns", "Campaigns (comma separated)", "text"], ["source", "Source", "text"], ["notes", "Notes", "textarea"],
  ];
  const contactsText = (p) => p.contacts.map((c) => [c.name, c.role, c.lastContact, c.awsAccountId || "", c.email || ""].join(" | ").replace(/( \| )+$/, "")).join("\n");
  const formValue = (p, k) => (k === "markets" || k === "vendors" || k === "campaigns" || k === "altNames" || k === "emailDomains" ? (p[k] || []).join(", ") : k === "contacts" ? contactsText(p) : k === "storeCount" ? (p.storeCount == null ? "" : String(p.storeCount)) : p[k]);
  function drawerBody(p) {
    const stat = p.status === "converted" ? (p.leadId ? `${esc(statusLabel(p.status))} · <a href="#promote/leads">View lead</a>` : esc(statusLabel(p.status))) : esc(statusLabel(p.status));
    const prio = canEdit()
      ? `<select id="prospect-priority" class="lead-sum-stage" aria-label="Priority" data-editor-only><option value="">Not set</option>${PRIORITIES.map((x) => `<option value="${esc(x.key)}"${x.key === p.priority ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>`
      : dtext(priorityLabel(p.priority));
    const li = linkedinHref(p.linkedinUrl);
    const site = safeUrl(p.website);
    return `
      <section class="lead-sum-section"><h3>Company</h3><dl class="lead-sum-dl">
        ${drow("Country", dtext(p.country))}
        ${drow("Website", site ? `<a href="${esc(site)}" target="_blank" rel="noopener noreferrer">${esc(p.website)}</a>` : dtext(p.website))}
        ${drow("Alternative names", dtext((p.altNames || []).join(", ")))}${drow("Email domains", dtext((p.emailDomains || []).join(", ")))}
        ${drow("Industry", dtext(p.industry))}${drow("Sub-industry", dtext(p.subIndustry))}
        ${drow("HQ country", dtext(p.hqCountry))}${drow("Other markets", dtext(p.markets.join(", ")))}${drow("AWS region", dtext(p.awsRegion))}
        ${drow("Ownership", dtext(p.ownership))}
        ${drow("AWS account ID", dtext(p.awsAccountId))}
      </dl></section>
      <section class="lead-sum-section"><h3>Targeting</h3><dl class="lead-sum-dl">
        ${drow("Priority", prio)}${drow("Status", stat)}
        ${drow("Store presence", dtext(p.storePresence))}${drow("Stores", p.storeCount == null ? "" : esc(p.storeCount.toLocaleString("en-GB")))}${drow("Size band", esc(sizeBandLabel(p.sizeBand)))}
        ${drow("Decision makers", dtext(p.decisionMakers))}
        ${drow("Current vendors", dtext(p.vendors.join(", ")))}${drow("Campaigns", dtext(p.campaigns.join(", ")))}
      </dl></section>
      <section class="lead-sum-section" id="prospect-sum-linkedin"><h3>LinkedIn</h3><dl class="lead-sum-dl">
        ${drow("Company page", li ? `<a href="${esc(li)}" target="_blank" rel="noopener noreferrer">${esc(li)}</a>` : "")}
        ${drow("Organisation id", dtext(p.linkedinOrgId))}${drow("Verified", p.linkedinVerified ? "Yes" : "No")}
      </dl></section>
      <section class="lead-sum-section"><h3>Insights</h3>${p.insights ? `<p class="prospect-insights">${esc(p.insights)}</p>` : `<p class="field-hint">No insights yet.</p>`}</section>
      <section class="lead-sum-section" id="prospect-sum-contacts"><h3>Contacts (${p.contacts.length})</h3>${p.contacts.length
        ? `<table class="prospect-contacts-table"><thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Last contact</th><th scope="col">AWS account ID</th><th scope="col">Email</th></tr></thead><tbody>${p.contacts.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.role)}</td><td>${esc(c.lastContact)}</td><td>${esc(c.awsAccountId)}</td><td>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ""}</td></tr>`).join("")}</tbody></table>`
        : `<p class="field-hint">No contacts yet.</p>`}</section>
      <section class="lead-sum-section"><h3>Record</h3><dl class="lead-sum-dl">
        ${drow("Source", dtext(p.source))}${drow("Notes", dtext(p.notes))}
      </dl></section>`;
  }
  function drawerForm(p) {
    const field = ([k, label, kind]) => {
      const id = `pf-${k}`, v = formValue(p, k);
      if (kind === "textarea") return `<label for="${id}">${esc(label)}</label><textarea id="${id}" rows="${k === "contacts" ? 6 : 3}">${esc(v)}</textarea>`;
      if (kind === "checkbox") return `<label class="prospect-check" for="${id}"><input type="checkbox" id="${id}"${p[k] ? " checked" : ""}>${esc(label)}</label>`;
      if (kind === "select") {
        const opts = k === "priority" ? [["", "Not set"], ...PRIORITIES.map((x) => [x.key, x.label])] : p.status === "converted" ? [["converted", "Converted to lead"]] : SETTABLE.map((x) => [x.key, x.label]);
        return `<label for="${id}">${esc(label)}</label><select id="${id}"${k === "status" && p.status === "converted" ? " disabled" : ""}>${opts.map(([o, l]) => `<option value="${esc(o)}"${o === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
      }
      return `<label for="${id}">${esc(label)}</label><input type="text" id="${id}" value="${esc(v)}" autocomplete="off">`;
    };
    return `<form class="prospect-form" id="prospect-form" novalidate>${FORM.map(field).join("")}</form>`;
  }
  function renderDrawer() {
    const p = rows.find((x) => x.id === drawerId);
    if (!p) { closeDrawer(false); return; }
    $("prospect-drawer-title").textContent = p.name;
    $("prospect-drawer-badges").innerHTML = `<span class="lead-chip">${esc(p.country || "No country")}</span>${p.industry ? `<span class="lead-chip">${esc(p.industry)}</span>` : ""}`;
    if (!editing) $("prospect-drawer-body").innerHTML = drawerBody(p);
    $("prospect-drawer-edit").hidden = editing || !canEdit();
    $("prospect-drawer-save").hidden = !editing || !canEdit();
    $("prospect-drawer-cancel").hidden = !editing;
  }
  function openDrawer(id, opener) {
    if (!rows.some((x) => x.id === id)) return;
    drawerId = id; editing = false; drawerOpener = opener || null;
    $("prospect-drawer-status").textContent = "";
    renderDrawer();
    drawer.hidden = false;
    $("prospect-drawer-close").focus();
  }
  function closeDrawer(restoreFocus = true) {
    const opener = drawerOpener;
    drawerId = null; editing = false; drawerOpener = null; drawer.hidden = true;
    if (restoreFocus && opener && opener.isConnected) opener.focus();
  }
  $("prospect-drawer-close").addEventListener("click", () => closeDrawer());
  drawer.addEventListener("mousedown", (e) => { if (e.target === drawer) closeDrawer(); });
  drawer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeDrawer(); return; }
    if (e.key !== "Tab") return; // keep focus inside the drawer
    const f = [...$("prospect-drawer").querySelectorAll("button, a[href], select, input, textarea, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  $("prospect-drawer-body").addEventListener("change", async (e) => {
    const sel = e.target.closest && e.target.closest("#prospect-priority");
    if (!sel || !drawerId || !canEdit()) return;
    const st = $("prospect-drawer-status");
    try {
      await updateDoc(doc(db, "prospects", drawerId), { priority: sel.value, updatedAt: serverTimestamp(), updatedByEmail: me() });
      st.classList.remove("is-error"); st.textContent = sel.value ? `Priority set to ${priorityLabel(sel.value)}.` : "Priority cleared.";
    } catch (err) { st.classList.add("is-error"); st.textContent = `Couldn't save the priority: ${err && err.message ? err.message : err}`; }
  });
  $("prospect-drawer-edit").addEventListener("click", () => {
    const p = rows.find((x) => x.id === drawerId);
    if (!p || !canEdit()) return;
    editing = true; $("prospect-drawer-body").innerHTML = drawerForm(p); renderDrawer();
    $("pf-name").focus();
  });
  $("prospect-drawer-cancel").addEventListener("click", () => { editing = false; $("prospect-drawer-status").textContent = ""; renderDrawer(); $("prospect-drawer-edit").focus(); });
  function parseContactLines(text) {
    return String(text || "").split(/\r?\n/).map((l) => l.split("|").map((x) => x.trim())).filter((c) => c.some(Boolean)).map((c) => ({ name: c[0] || "", role: c[1] || "", lastContact: c[2] || "", awsAccountId: c[3] || "", email: c[4] || "" }));
  }
  $("prospect-drawer-save").addEventListener("click", async () => {
    const p = rows.find((x) => x.id === drawerId);
    if (!p || !canEdit() || !editing) return;
    const st = $("prospect-drawer-status");
    const val = (k) => $(`pf-${k}`).value;
    const input = {};
    for (const [k, , kind] of FORM) {
      if (kind === "checkbox") { input[k] = $(`pf-${k}`).checked; continue; }
      if (k === "status" && p.status === "converted") continue; // Converted is set only by Convert to lead
      if (k === "storeCount") { if (val(k).trim() !== formValue(p, k)) input.storeCount = val(k); continue; } // so a changed Store presence can set it
      if (k === "contacts") { input.contacts = parseContactLines(val(k)); continue; }
      input[k] = val(k);
    }
    const r = prospectFromInput(input, p);
    if (r.errors.length) { st.classList.add("is-error"); st.textContent = r.errors.join(" "); return; }
    const key = prospectKey(r.fields.name, r.fields.country);
    const twin = rows.find((x) => x.id !== p.id && prospectKey(x.name, x.country) === key);
    if (twin) { st.classList.add("is-error"); st.textContent = `${r.fields.name} · ${r.fields.country} already exists as another record.`; return; }
    st.classList.remove("is-error"); st.textContent = "Saving…";
    try {
      await updateDoc(doc(db, "prospects", p.id), { ...r.fields, updatedAt: serverTimestamp(), updatedByEmail: me() });
      editing = false; st.textContent = "Saved."; renderDrawer(); $("prospect-drawer-edit").focus();
    } catch (err) { st.classList.add("is-error"); st.textContent = `Couldn't save: ${err && err.message ? err.message : err}`; }
  });

  // ── The grid ─────────────────────────────────────────────────────────────
  const distinct = (pick) => [...new Set(rows.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((v) => [v, v]);
  function buildColumns() {
    const trunc = (params) => {
      const span = document.createElement("span");
      span.className = "prospect-trunc";
      span.textContent = params.valueFormatted != null ? params.valueFormatted : params.value == null ? "" : String(params.value);
      return span;
    };
    // The company name opens the company's detail view; its website is one click further in.
    // An enriched company with an icon shows it to the left of its name; one without shows none.
    const company = (params) => {
      const span = document.createElement("span");
      span.className = "prospect-trunc prospect-name-cell";
      const icon = prospectIconUrl(params.data.enrichment);
      if (icon) {
        const im = document.createElement("img");
        im.className = "prospect-logo"; im.src = icon; im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer";
        im.width = 20; im.height = 20;
        im.addEventListener("error", () => im.remove()); // a broken link shows the name alone
        span.appendChild(im);
      }
      const b = document.createElement("button");
      b.type = "button"; b.className = "prospect-name-btn"; b.dataset.prospectOpen = params.data.id; b.textContent = params.value;
      b.setAttribute("aria-label", `Open details for ${params.data.name} in ${params.data.country}`);
      b.addEventListener("click", (e) => { e.stopPropagation(); openDetail(params.data.id); });
      span.appendChild(b);
      return span;
    };
    const linkedin = (params) => {
      const href = linkedinHref(params.data.linkedinUrl);
      if (!href) return document.createTextNode("");
      const a = document.createElement("a");
      a.className = "prospect-li-link"; a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.setAttribute("aria-label", `LinkedIn page for ${params.data.name}`); a.title = "Open the LinkedIn page";
      a.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">business</span>';
      a.addEventListener("click", (e) => e.stopPropagation());
      return a;
    };
    const manage = (params) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "um-manage"; b.dataset.prospectMenu = params.data.id;
      b.setAttribute("aria-label", `Actions for ${params.data.name}`);
      b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
      b.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>';
      b.addEventListener("click", (e) => { e.stopPropagation(); const p = rows.find((x) => x.id === params.data.id); if (p) rowMenu(b, p); });
      return b;
    };
    const list = (field) => ({ field, valueGetter: (p) => ((p.data && p.data[field]) || []).join(", ") });
    const select = (values, extra) => ({ filter: ListFilter, filterParams: { values, ...extra } });
    const countryOptions = () => { const seen = new Set(COUNTRIES.map((c) => c.toLowerCase())); const extra = [...new Set(rows.map((p) => canonicalCountry(p.country)).filter((c) => c && !seen.has(c.toLowerCase())))].sort((a, b) => a.localeCompare(b)); return [...COUNTRIES, ...extra].map((c) => [c, c]); };
    const industryOptions = () => [...INDUSTRY_LABELS.map((l) => [l, l]), [UNASSIGNED, UNASSIGNED_INDUSTRY]];
    const tip = (p) => (p.valueFormatted != null ? p.valueFormatted : p.value);
    const eligibility = (p) => ((ELIGIBILITY_OPTIONS.find((o) => o.key === p.value) || { label: "" }).label);
    const eligibilityOptions = () => ELIGIBILITY_OPTIONS.map((o) => [o.key, o.label]);
    const rankOrder = (a, b) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : a - b); // unranked last, either way
    // AWS propensity as a pill; a high-potential shared account adds a star.
    const propensity = (params) => {
      const span = document.createElement("span");
      span.className = "prospect-prop-cell";
      const v = params.value;
      if (v && v !== NOT_SYNCED) {
        const pill = document.createElement("span");
        pill.className = `prospect-prop prospect-prop-${v}`; pill.textContent = propensityLabel(v);
        span.appendChild(pill);
      } else { const t = document.createElement("span"); t.className = "field-hint"; t.textContent = "Not synced"; span.appendChild(t); }
      if (params.data && params.data.awsHighPotential) {
        const hp = document.createElement("span");
        hp.className = "prospect-hp"; hp.setAttribute("role", "img"); hp.setAttribute("aria-label", "High-potential shared account");
        hp.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">star</span>';
        span.appendChild(hp);
      }
      return span;
    };
    const colStd = { cellRenderer: trunc, tooltipValueGetter: tip };
    return withFilterHeaders([
      { colId: "select", headerName: "", width: 52, checkboxSelection: true, headerCheckboxSelection: true, headerCheckboxSelectionCurrentPageOnly: true, sortable: false, filter: false, floatingFilter: false, resizable: false, suppressMovable: true, pinned: "left", hide: !canEdit() },
      { field: "name", headerName: "Company", minWidth: 150, flex: 2, cellRenderer: company, tooltipValueGetter: tip },
      { field: "country", headerName: "Country", minWidth: 130, flex: 1, ...select(countryOptions, { canon: canonicalCountry }), ...colStd },
      { field: "industry", headerName: "Industry", minWidth: 150, flex: 1, ...select(industryOptions, { unassigned: true, canon: (v) => normaliseIndustry(v) || UNASSIGNED }), ...colStd },
      { field: "priority", headerName: "Priority", minWidth: 100, flex: 1, valueFormatter: (p) => priorityLabel(p.value), ...select(() => PRIORITIES.map((x) => [x.key, x.label])), cellRenderer: trunc },
      { field: "storeCount", headerName: "Stores", width: 96, type: "numericColumn", filter: "agNumberColumnFilter", valueFormatter: (p) => (p.value == null ? "" : p.value.toLocaleString("en-GB")) },
      { colId: "linkedin", field: "linkedinUrl", headerName: "LinkedIn", width: 90, sortable: false, filter: false, floatingFilter: false, cellRenderer: linkedin },
      { field: "status", headerName: "Status", minWidth: 110, flex: 1, valueFormatter: (p) => statusLabel(p.value), ...select(() => STATUSES.map((s) => [s.key, s.label])), cellRenderer: trunc },
      { field: "awsPropensity", headerName: "AWS propensity", minWidth: 140, flex: 1, hide: true, valueFormatter: (p) => propensityLabel(p.value), ...select(() => [...PROPENSITY_BANDS.map((b) => [b.key, b.label]), [NOT_SYNCED, "Not synced"]]), cellRenderer: propensity, tooltipValueGetter: (p) => (p.data && p.data.awsHighPotential ? "High-potential shared account: request joint planning from the company's profile" : null) },
      { field: "awsGreenfield", headerName: "Greenfield", minWidth: 110, flex: 1, hide: true, valueFormatter: eligibility, ...select(eligibilityOptions), cellRenderer: trunc },
      { field: "awarenessRank", headerName: "Awareness rank", width: 140, hide: true, type: "numericColumn", filter: "agNumberColumnFilter", comparator: rankOrder, valueFormatter: (p) => (p.value == null ? "" : String(p.value)), headerTooltip: "Stage-1 awareness targeting order: AWS propensity first, then priority, then store count. 1 gets spend first." },
      { field: "awsMatch", headerName: "AWS match", minWidth: 110, flex: 1, hide: true, valueFormatter: eligibility, ...select(eligibilityOptions), cellRenderer: trunc },
      { field: "awsSalesMotion", headerName: "Partner-led sales motion", minWidth: 150, flex: 1, hide: true, valueFormatter: eligibility, ...select(eligibilityOptions), cellRenderer: trunc },
      { field: "awsSyncedMs", headerName: "AWS last synced", minWidth: 130, flex: 1, hide: true, filter: false, valueFormatter: (p) => (p.value ? new Date(p.value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Never") },
      { field: "subIndustry", headerName: "Sub-industry", minWidth: 130, flex: 1, hide: true, ...colStd },
      { field: "hqCountry", headerName: "HQ country", minWidth: 100, flex: 1, hide: true, ...colStd },
      { field: "awsRegion", headerName: "AWS region", minWidth: 100, flex: 1, hide: true, ...select(() => [...new Set([...AWS_REGIONS, ...rows.map((p) => p.awsRegion).filter(Boolean)])].map((v) => [v, v])) },
      { field: "sizeBand", headerName: "Size band", minWidth: 100, flex: 1, hide: true, valueFormatter: (p) => sizeBandLabel(p.value), ...select(() => SIZE_BANDS.map((b) => [b.key, b.label])), cellRenderer: trunc },
      { field: "storePresence", headerName: "Store presence", minWidth: 120, flex: 1, hide: true, ...colStd },
      { field: "ownership", headerName: "Ownership", minWidth: 120, flex: 1, hide: true, ...colStd },
      { field: "insights", headerName: "Insights", minWidth: 200, flex: 2, hide: true, ...colStd },
      { field: "decisionMakers", headerName: "Decision makers", minWidth: 160, flex: 1, hide: true, ...colStd },
      { colId: "contacts", headerName: "Contacts", width: 100, hide: true, type: "numericColumn", filter: "agNumberColumnFilter", valueGetter: (p) => ((p.data && p.data.contacts) || []).length },
      { field: "source", headerName: "Source", minWidth: 120, flex: 1, hide: true, ...colStd },
      { ...list("vendors"), headerName: "Current vendors", minWidth: 160, flex: 1, hide: true, ...colStd },
      { ...list("campaigns"), headerName: "Campaigns", minWidth: 160, flex: 1, hide: true, ...colStd },
      { colId: "actions", headerName: "", width: 64, pinned: "right", sortable: false, filter: false, floatingFilter: false, resizable: false, suppressMovable: true, cellRenderer: manage },
    ]);
  }
  function withFilterHeaders(defs) {
    return defs.map((d) => (d.filter === false ? d : { ...d, headerComponent: FilterHeader }));
  }
  function ensureGrid() {
    if (grid) return Promise.resolve(grid);
    if (gridLoading) return gridLoading;
    gridLoading = loadAgGrid().then((ag) => {
      if (!ag) { host.innerHTML = '<p class="promote-empty">The grid could not load. Check your connection and reload.</p>'; return null; }
      const api = ag.createGrid(host, {
        columnDefs: buildColumns(),
        defaultColDef: { sortable: true, filter: "agTextColumnFilter", floatingFilter: false, resizable: true, suppressHeaderMenuButton: true },
        rowData: rows,
        getRowId: (p) => p.data.id,
        rowSelection: "multiple", suppressRowClickSelection: true,
        suppressCellFocus: true, suppressColumnVirtualisation: true, tooltipShowDelay: 400,
        headerHeight: 44, rowHeight: 48, domLayout: "autoHeight",
        pagination: true, paginationPageSize: 50, paginationPageSizeSelector: [25, 50, 100, 250],
        overlayNoRowsTemplate: '<span class="um-empty">No prospects match these filters.</span>',
        onSelectionChanged: updateBulk,
        onModelUpdated: () => { updateCount(); updateBulk(); },
        onFilterChanged: () => syncClears(),
        onGridReady: () => syncClears(),
      });
      grid = { api };
      watchFilters();
      updateCount();
      return grid;
    });
    return gridLoading;
  }

  let regionKey = "";
  let prospectsLoaded = null;
  const prospectsReady = new Promise((r) => { prospectsLoaded = r; });
  function start() {
    if (started) return;
    started = true;
    updateCount();
    contactsUi.start();
    showTab(tabFromHash());
    unsub = onSnapshot(collection(db, "prospects"), (snap) => {
      rows = withMapping(snap.docs.map((d) => normaliseProspect(d.id, d.data({ serverTimestamps: "estimate" }))));
      updateCount();
      prospectsLoaded();
      contactsUi.refresh();
      if (drawerId) renderDrawer();
      detailUi.refresh();
      if (grid) {
        grid.api.setGridOption("rowData", rows);
        // The Company cell also shows the enrichment icon, which can arrive without the name changing.
        grid.api.refreshCells({ columns: ["name", "awsPropensity"], force: true });
        const key = distinct((p) => p.awsRegion).join("|");
        if (key !== regionKey) { regionKey = key; grid.api.refreshHeader(); }
      } else if (rows.length) ensureGrid();
    }, () => { say("Prospects could not be loaded. Reload the page to try again.", true); });
  }
  function stop() { closePop(); closeDrawer(false); closeAwsmap(false); closeGaps(false); detailUi.close(); page.classList.remove("is-detail"); contactsUi.stop(); if (unsub) unsub(); unsub = null; started = false; }
  function render() {
    updateCount();
    contactsUi.refresh();
    if (drawerId) renderDrawer();
    if (grid) { grid.api.setColumnsVisible(["select"], canEdit()); updateBulk(); }
    else if (rows.length) ensureGrid();
  }
  return { start, stop, render, page, _rows: () => rows };
}
