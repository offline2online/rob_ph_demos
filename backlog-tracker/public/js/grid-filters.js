// The console's header-row grid filters: each column's heading is its filter. Shared by
// Promote › Prospects (TAM) (prospects-page.js, where they came from) and Support › Question
// bank (question-bank-section.js), and Conversion Funnel › Search & AI visibility. Styles: .pf-* and .pl-* in css/styles.css and css/apple.css.
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const textModel = (v) => ({ filterType: "text", type: "contains", filter: v });

// A searchable multi-select ("set"-style) filter, e.g. Prospects' Country,
// Industry, Priority, Status, AWS region and Size band: the complete list
// of options (not only values present in the data), a search box that narrows
// it, tick several. The model is { values: [...] }; the old { value } model of a
// saved filter, and a Country text filter's { filter }, still load. A column whose rows hold
// several values gives `keys(row)`: a row passes when any of them is ticked.
export const UNASSIGNED = "__unassigned__";
export class ListFilter {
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
  doesFilterPass(p) {
    if (this.params.keys) { const has = new Set(this.params.keys(p.data || {}).map((k) => String(k).toLowerCase())); return [...this.selected].some((v) => has.has(v.toLowerCase())); }
    const k = this.rowKey(p); return [...this.selected].some((v) => v.toLowerCase() === k);
  }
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
export class ListFloatingFilter {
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
export class FilterHeader {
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

const tip = (text) => `<span class="material-symbols-outlined funnel-info" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;
// The filter heading with an info tooltip where a column needs one (params.help).
export class HelpHeader extends FilterHeader {
  init(params) {
    super.init(params);
    if (params.help) this.el.insertAdjacentHTML("beforeend", tip(params.help));
  }
}

// The same heading for a column with no filter: its name, a sort button and the tooltip (params.help). params.mark() is
// HTML before the name, e.g. a vendor's colour.
export class PlainHeader {
  init(params) {
    this.params = params;
    this.el = Object.assign(document.createElement("div"), { className: "pf-head" });
    this.btn = Object.assign(document.createElement("button"), { type: "button", className: "qb-sort" });
    this.btn.addEventListener("click", (e) => params.progressSort(e.shiftKey));
    this.el.append(this.btn);
    if (params.help) this.el.insertAdjacentHTML("beforeend", tip(params.help));
    this.paint = () => {
      const s = params.column.getSort(), mark = params.mark ? params.mark() : "";
      this.btn.setAttribute("aria-label", `Sort by ${params.displayName}${s ? (s === "asc" ? ", ascending" : ", descending") : ""}`);
      this.btn.innerHTML = `${mark}<span>${esc(params.displayName)}</span><span class="material-symbols-outlined" aria-hidden="true">${s === "asc" ? "arrow_upward" : s === "desc" ? "arrow_downward" : "unfold_more"}</span>`;
    };
    params.column.addEventListener("sortChanged", this.paint);
    this.paint();
  }
  getGui() { return this.el; }
  refresh() { return true; }
  destroy() { this.params.column.removeEventListener("sortChanged", this.paint); }
}
