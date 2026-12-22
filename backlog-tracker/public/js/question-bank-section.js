// Support › Question bank (#question-bank; ticket YXo5CdmxpcsFtLGyk5gn): every question answered on
// personalisationhub.com, each with exactly one owner page. The console holds the master copy and
// WordPress only displays it, so this is the single source of truth for the questions optimised for
// AI agents. It was a section of Promote › Conversion Funnel (ticket T0b8wsoUHxdQnsJwr4Hm).
// Three views: Questions (an AG Grid, one row per question, the filters in the header row and kept in
// the URL), Duplicates (the site-wide duplicate report) and Sync log (what the one-way sync changed
// on WordPress, ticket fAppe7i1v2DIeG6vL5iS). A question opens in a drawer: answer, owner page, linked
// Help Centre articles, AI performance, sources, fact check, near-duplicates and change history.
// Managing: an editor edits, approves or retires a question from its "⋯" menu. The page never writes
// the bank itself (firestore.rules refuses it): it posts to /mcp/site-questions/{save,approve,retire}
// with the person's own sign-in, which runs the same functions as the agents' MCP tools
// (functions/site-questions.js), so the same rules, fact check gate and sync apply.
// Rules in site-questions-core.js (the bank) and question-bank-core.js (this page). No explanatory
// copy: help is in the info tooltips. Every control is a <button>, a link or a form control acting on
// click (the iPad rule).
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, where } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { loadAgGrid } from "./docs-grid.js";
import { ListFilter, ListFloatingFilter, FilterHeader, textModel } from "./grid-filters.js";
import {
  normaliseEntry, duplicateReport, pageLabel, sourceText, STATUSES, STATUS_LABELS, NEAR_DUPLICATE_THRESHOLD, ALL_INDUSTRIES,
  syncedPageIds, syncStateOf, sydneyTime, SYNC_LABELS, nearDuplicatesOf, questionKey, textHash, approvalFor,
  candidateOf, gateOf, isWaiting, isTakedown, takesOffPage, marksOf, questionIndustryLabel, GATE_LABELS, MARK_LABELS, SOURCE_TYPES, SOURCE_TYPE_LABELS, SQ_LIMITS, GATE_LIMITS,
} from "./site-questions-core.js";
import { normaliseQuestion, normaliseCheck, VIS_INDUSTRIES, surfaceLabel, resultText } from "./visibility-core.js";
import {
  articleIndex, visibilityIndex, bankRows, aiText, linkedArticles, categoryLabel, CATEGORIES, ARTICLE_STATE_LABELS, NO_PAGE, byWhom, doneText, waitingLabel,
} from "./question-bank-core.js";
import { questionBankHash, emptyFilters, hasFilters, LIST_FILTERS } from "./question-bank-route.js";

const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
// A near-duplicate's overlap: "67%", or "50%, contains" when a short question's words are all in the other.
const overlapText = (n) => `${Math.round((Number(n.similarity) || 0) * 100)}%${n.contained ? ", contains" : ""}`;
const tip = (text) => `<span class="material-symbols-outlined funnel-info" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const LOG_HELP = "What the sync changed on the website, newest first: pushed, unpublished, overwritten after an edit in WordPress, refused by the duplicate check, or failed.";
const LOG_KINDS = { push: "Pushed", unpublish: "Unpublished", drift: "Overwritten", refused: "Refused", failed: "Failed" };
const LOG_SHOWN = 30;
const PAGE_SIZE = 50;
const HEAD_HELP = {
  articles: "The Help Centre articles the answer links to. A link to an article that does not exist, or is not on the website, is marked.",
  categories: "The search and AI topic the question serves.",
  ai: "The last weekly check of the visibility question this one is tied to: its best search rank, and whether AI answers named and cited Personalisation Hub. Not tracked: it is not tied to one.",
  sources: "What the answer's facts rest on.",
};
const EVENT_LABELS = { created: "Added", changed: "Changed", "change-proposed": "Change asked for", "retire-requested": "Retirement asked for", "take-off-requested": "Removal from its page asked for", "taken-off": "Taken off its page", reviewed: "Fact checked", published: "Published", retired: "Retired", decided: "Decided", withdrawn: "Change withdrawn" };
const FIELD_LABELS = { question: "Question", answer: "Answer", sources: "Sources", status: "Status", ownerPath: "Page", ownerPageId: "Page id", order: "Order", parentId: "Variant of", slugs: "Slugs", industry: "Industry" };
const iso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : typeof v === "string" ? v : null);
// The grid column each list filter in the URL drives.
const COLUMN_OF = { page: "page", article: "articles", industry: "industry", category: "categories", status: "status" };

// An answer with its [text](/path/) links as links.
export function answerHtml(answer) {
  let out = "", at = 0;
  const text = String(answer || "");
  for (const m of text.matchAll(/\[([^\[\]]+)\]\(([^()\s]+)\)/g)) {
    out += esc(text.slice(at, m.index));
    const href = m[2].startsWith("/") ? `https://personalisationhub.com${m[2]}` : m[2];
    out += /^https:\/\//.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(m[1])}</a>` : esc(m[0]);
    at = m.index + m[0].length;
  }
  return out + esc(text.slice(at));
}

// The header row's filter heading (grid-filters.js), with an info tooltip where a column needs one.
class HelpHeader extends FilterHeader {
  init(params) {
    super.init(params);
    if (params.help) this.el.insertAdjacentHTML("beforeend", tip(params.help));
  }
}

// The same heading for a column with no filter: its name, a sort button and the tooltip.
class PlainHeader {
  init(params) {
    this.params = params;
    this.el = el("div", "pf-head");
    this.btn = el("button", "qb-sort"); this.btn.type = "button";
    this.btn.addEventListener("click", (e) => params.progressSort(e.shiftKey));
    this.el.append(this.btn);
    if (params.help) this.el.insertAdjacentHTML("beforeend", tip(params.help));
    this.paint = () => {
      const s = params.column.getSort();
      this.btn.setAttribute("aria-label", `Sort by ${params.displayName}${s ? (s === "asc" ? ", ascending" : ", descending") : ""}`);
      this.btn.innerHTML = `<span>${esc(params.displayName)}</span>${icon(s === "asc" ? "arrow_upward" : s === "desc" ? "arrow_downward" : "unfold_more")}`;
    };
    params.column.addEventListener("sortChanged", this.paint);
    this.paint();
  }
  getGui() { return this.el; }
  refresh() { return true; }
  destroy() { this.params.column.removeEventListener("sortChanged", this.paint); }
}

// deps: db; canEdit(); isOwner() -> promise; apiHeaders(); articles() and articleHidden(a), the
// console's Help Centre articles; setHash(hash, {replace}); confirm(message, opts)
// and promptReason(question), the console's dialogs.
export function mountQuestionBankSection({ db, canEdit, isOwner, apiHeaders, articles, articleHidden, setHash, promptReason, confirm }) {
  const page = $("question-bank-page"), host = $("qb-grid"), pop = $("qb-pop");
  const drawer = $("qb-drawer-backdrop"), body = $("qb-drawer-body"), actions = $("qb-drawer-actions");
  const phone = window.matchMedia("(max-width: 640px)");
  let entries = [], loaded = false, failed = false, rows = [], unsubs = [];
  let visQuestions = [], visChecks = [];
  let records = {}, syncPages = [], syncState = {}, syncLog = [];
  let route = { view: "questions", id: "", filters: emptyFilters() };
  let grid = null, gridLoading = null, applying = false;
  let owner = false, editing = null, busy = false, opener = null, popAnchor = null, popTop = 0, shownId = "", shownHtml = "";
  const history = {}; // question id -> its history records, read when it is opened
  const fold = new Set(["same", "near", "nopage", "flagged"]); // open parts of the duplicate report
  const entryOf = (id) => entries.find((e) => e.id === id) || null;

  // ── Data ─────────────────────────────────────────────────────────────────
  function start() {
    if (unsubs.length) return;
    isOwner().then((v) => { if (v !== owner) { owner = v; drawDrawer(); } });
    const warn = (what) => (err) => console.warn(`backlog-tracker: question bank ${what}`, err);
    const watch = (name, apply) => unsubs.push(onSnapshot(collection(db, name), (snap) => { apply(snap.docs); draw(); }, warn(name)));
    unsubs.push(onSnapshot(collection(db, "siteQuestions"), (snap) => {
      entries = snap.docs.map((d) => normaliseEntry(d.id, d.data())); loaded = true; failed = false;
      if (route.id) readHistory(route.id);
      draw();
    }, (err) => { warn("questions")(err); failed = true; draw(); }));
    watch("visibilityQuestions", (docs) => { visQuestions = docs.map((d) => normaliseQuestion(d.id, d.data())); });
    watch("visibilityChecks", (docs) => { visChecks = docs.map((d) => normaliseCheck(d.id, d.data())); });
    watch("siteQuestionSync", (docs) => { records = Object.fromEntries(docs.map((d) => [d.id, d.data() || {}])); });
    watch("siteQuestionPages", (docs) => { syncPages = docs.map((d) => ({ id: d.id, ...(d.data() || {}) })); });
    unsubs.push(onSnapshot(doc(db, "consoleConfig", "siteQuestionSync"), (snap) => { syncState = (snap && typeof snap.data === "function" && snap.data()) || {}; draw(); }, warn("sync state")));
    unsubs.push(onSnapshot(query(collection(db, "siteQuestionSyncLog"), orderBy("at", "desc"), limit(LOG_SHOWN)), (snap) => { syncLog = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })); draw(); }, warn("sync log")));
  }
  function stop() { unsubs.forEach((u) => u()); unsubs = []; closePop(); hideDrawer(false); }
  // Read again each time a question is opened or changes while open.
  function readHistory(id) {
    getDocs(query(collection(db, "siteQuestionHistory"), where("entryId", "==", id))).then((snap) => {
      history[id] = snap.docs.map((d) => d.data() || {}).sort((a, b) => String(iso(b.at)).localeCompare(String(iso(a.at))));
      if (route.id === id) drawDrawer();
    }, (err) => console.warn("backlog-tracker: question bank history", err));
  }

  // ── The route ────────────────────────────────────────────────────────────
  // Filters replace the address (one Back leaves the page); opening a question or a view adds to it.
  function go(next, { replace = false } = {}) { route = { ...route, ...next }; setHash(questionBankHash(route), { replace }); }
  function show(r) {
    const other = r.id !== route.id;
    route = r;
    if (other && r.id) readHistory(r.id);
    start();
    applyFilters();
    draw();
  }

  // ── The grid ─────────────────────────────────────────────────────────────
  const pageOptions = () => {
    const seen = new Map(rows.filter((r) => r.status !== "retired" || route.filters.status.includes("retired")).map((r) => [r.page, r.pageLabel]));
    for (const v of route.filters.page) if (!seen.has(v)) seen.set(v, pageLabel(v));
    return [...seen];
  };
  const articleOptions = () => {
    const seen = new Map();
    for (const r of rows) for (const a of r.articles) if (!seen.has(a.key)) seen.set(a.key, a.title);
    for (const v of route.filters.article) if (!seen.has(v)) seen.set(v, v);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  };
  function columns() {
    const list = (values, extra = {}) => ({ filter: ListFilter, filterParams: { values, ...extra } });
    const two = (top, under, cls = "") => { const w = el("span", `qb-two ${cls}`.trim()); w.append(el("span", "qb-line", top)); if (under) w.append(el("span", "qb-under", under)); return w; };
    const none = (text) => el("span", "qb-none", text);
    const question = (p) => {
      const b = el("button", "qb-open"); b.type = "button"; b.dataset.qbOpen = p.data.id; b.setAttribute("aria-haspopup", "dialog");
      b.append(el("span", "qb-open-text", p.data.question));
      b.addEventListener("click", (e) => { e.stopPropagation(); openQuestion(p.data.id, b); });
      return b;
    };
    const web = (p) => {
      if (p.data.page === NO_PAGE) return none("No page");
      const a = el("a", "qb-link qb-line", p.data.pageLabel); a.href = `https://personalisationhub.com${p.data.page}`; a.target = "_blank"; a.rel = "noopener";
      return a;
    };
    const help = (p) => {
      if (!p.data.articles.length) return none("None");
      const w = el("span", "qb-two"), first = p.data.articles.find((a) => a.state === "missing" || a.state === "unpublished") || p.data.articles[0];
      const line = el("span", "qb-line"), a = el("a", "qb-link", first.title); a.href = first.href; a.target = "_blank"; a.rel = "noopener"; line.append(a); w.append(line);
      const more = p.data.articles.length - 1, bad = p.data.articles.filter((x) => ARTICLE_STATE_LABELS[x.state]);
      if (more || bad.length) {
        const u = el("span", "qb-under");
        if (bad.length) { const f = el("span", "qb-flag", ARTICLE_STATE_LABELS[bad[0].state]); f.dataset.qbArticleFlag = bad[0].state; u.append(f); }
        if (more) u.append(`${bad.length ? " · " : ""}+${more} more`);
        w.append(u);
      }
      return w;
    };
    const status = (p) => { const w = two(STATUS_LABELS[p.data.status], p.data.waiting, "qb-status"); w.dataset.qbStatus = p.data.status; if (p.data.held || p.data.needs) w.dataset.held = "true"; return w; };
    const ai = (p) => { const s = el("span", p.data.ai.tracked ? "qb-line" : "qb-none", aiText(p.data.ai)); s.dataset.qbAi = p.data.ai.tracked ? "tracked" : "none"; return s; };
    const manage = (p) => {
      const b = el("button", "qb-more"); b.type = "button"; b.dataset.qbMenu = p.data.id;
      b.setAttribute("aria-label", `Actions for ${p.data.question}`); b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
      b.innerHTML = icon("more_horiz");
      b.addEventListener("click", (e) => { e.stopPropagation(); openMenu(b, p.data.id); });
      return b;
    };
    const head = (help) => ({ headerComponent: HelpHeader, headerComponentParams: { help } });
    const plain = { filter: false };
    return [
      { colId: "question", field: "question", headerName: "Question", minWidth: 160, flex: 2.6, cellRenderer: question, ...head() },
      { colId: "page", field: "page", headerName: "Web page", minWidth: 190, flex: 1.4, cellRenderer: web, tooltipValueGetter: (p) => p.data.pageLabel, ...list(pageOptions), ...head() },
      { colId: "articles", headerName: "Help articles", minWidth: 230, flex: 1.7, valueGetter: (p) => p.data.articles.map((a) => a.title).join(", "), cellRenderer: help, tooltipValueGetter: (p) => p.value, ...list(articleOptions, { keys: (r) => r.articles.map((a) => a.key) }), ...head(HEAD_HELP.articles) },
      { colId: "industry", field: "industry", headerName: "Industry", minWidth: 150, flex: 1, valueFormatter: (p) => questionIndustryLabel(p.value), ...list(() => [ALL_INDUSTRIES, ...VIS_INDUSTRIES].map((v) => [v, questionIndustryLabel(v)])), ...head() },
      { colId: "categories", headerName: "Category", minWidth: 180, flex: 1.1, valueGetter: (p) => p.data.categories.map(categoryLabel).join(", "), cellRenderer: (p) => (p.value ? el("span", "qb-line", p.value) : none("None")), tooltipValueGetter: (p) => p.value, ...list(() => CATEGORIES.map((v) => [v, categoryLabel(v)]), { keys: (r) => r.categories }), ...head(HEAD_HELP.categories) },
      { colId: "status", field: "status", headerName: "Status", minWidth: 124, width: 150, cellRenderer: status, ...list(() => STATUSES.map((v) => [v, STATUS_LABELS[v]])), ...head() },
      { colId: "ai", headerName: "AI performance", minWidth: 190, flex: 1.1, valueGetter: (p) => aiText(p.data.ai), cellRenderer: ai, tooltipValueGetter: (p) => (p.data.ai.runDate ? `Checked ${fmtDay(p.data.ai.runDate)}` : ""), ...plain, headerComponent: PlainHeader, headerComponentParams: { help: HEAD_HELP.ai } },
      { colId: "sources", headerName: "Sources", width: 120, valueGetter: (p) => p.data.sources.length, cellRenderer: (p) => (p.value ? el("span", "qb-line", plural(p.value, "source")) : none("None")), tooltipValueGetter: (p) => p.data.sources.map((s) => s.title || s.url).join(", "), ...plain, headerComponent: PlainHeader, headerComponentParams: { help: HEAD_HELP.sources } },
      { colId: "updated", field: "updatedAt", headerName: "Last changed", minWidth: 170, flex: 1, cellRenderer: (p) => two(fmtDay(p.value), p.data.updatedBy), tooltipValueGetter: (p) => [sydneyTime(p.value), p.data.updatedBy].filter(Boolean).join(" by "), ...plain, headerComponent: PlainHeader },
      { colId: "actions", headerName: "", width: 52, pinned: "right", sortable: false, resizable: false, suppressMovable: true, ...plain, cellRenderer: manage, cellClass: "qb-actions-cell" },
    ];
  }
  // On a phone: the question, its status and the menu; the rest is in the drawer and its filters above the grid.
  const PHONE_HIDDEN = ["page", "articles", "industry", "categories", "ai", "sources", "updated"];
  function fit() {
    if (!grid) return;
    grid.setColumnsVisible(PHONE_HIDDEN, !phone.matches);
    grid.setColumnsVisible(["actions"], canEdit());
    const wide = window.innerWidth >= 1024;
    grid.applyColumnState({ state: [{ colId: "question", pinned: wide ? "left" : null, ...(wide ? { width: 320, flex: null } : { flex: 2.6 }) }, { colId: "status", width: phone.matches ? 124 : 150 }] });
  }
  function ensureGrid() {
    if (grid) return Promise.resolve(grid);
    if (gridLoading) return gridLoading;
    gridLoading = loadAgGrid().then((ag) => {
      if (!ag) { gridLoading = null; host.innerHTML = '<p class="promote-empty">The grid could not load. Check your connection and reload.</p>'; return null; }
      grid = ag.createGrid(host, {
        columnDefs: columns(),
        defaultColDef: { sortable: true, resizable: true, suppressHeaderMenuButton: true },
        rowData: rows, getRowId: (p) => p.data.id,
        // Retired questions stay out, as in list_site_questions, unless the Status filter asks for them.
        isExternalFilterPresent: () => true,
        doesExternalFilterPass: (n) => (n.data.status !== "retired" || route.filters.status.includes("retired")) && (!route.filters.needs || n.data.needs),
        suppressCellFocus: true, suppressColumnVirtualisation: true, tooltipShowDelay: 400,
        headerHeight: 44, getRowHeight: () => (phone.matches ? 72 : 60), domLayout: "autoHeight",
        pagination: true, paginationPageSize: PAGE_SIZE, paginationPageSizeSelector: phone.matches ? false : [25, 50, 100, 250],
        overlayNoRowsTemplate: '<span class="um-empty">No questions match these filters.</span>',
        onFilterChanged: readFilters, onModelUpdated: drawCount,
      });
      const refit = () => { closePop(); fit(); grid.resetRowHeights(); };
      phone.addEventListener("change", refit);
      window.matchMedia("(min-width: 1024px)").addEventListener("change", refit);
      fit();
      phoneFilters();
      applyFilters();
      return grid;
    });
    return gridLoading;
  }
  // The URL's filters onto the grid, and the grid's into the URL.
  function applyFilters() {
    if (!grid) return;
    const f = route.filters, model = {};
    if (f.q) model.question = textModel(f.q);
    for (const k of LIST_FILTERS) if (f[k].length) model[COLUMN_OF[k]] = { values: f[k] };
    applying = true;
    grid.setFilterModel(Object.keys(model).length ? model : null);
    grid.onFilterChanged();
    applying = false;
    drawTools();
  }
  function readFilters() {
    if (applying || !grid) return;
    const m = grid.getFilterModel() || {}, f = { ...emptyFilters(), needs: route.filters.needs };
    f.q = String((m.question && m.question.filter) || "");
    for (const k of LIST_FILTERS) f[k] = ((m[COLUMN_OF[k]] || {}).values || []).slice();
    const retiredShown = f.status.includes("retired") !== route.filters.status.includes("retired");
    go({ filters: f }, { replace: true });
    drawTools();
    if (retiredShown) { applying = true; grid.onFilterChanged(); applying = false; }
  }
  function setNeeds(v) { go({ filters: { ...route.filters, needs: v } }, { replace: true }); applyFilters(); }
  function clearFilters() { go({ filters: emptyFilters() }, { replace: true }); applyFilters(); }
  // A phone's own row of filters for the columns it does not show; the same filters as the headings.
  let phoneBtns = [];
  function phoneFilters() {
    const box = $("qb-phone-filters");
    box.innerHTML = "";
    phoneBtns = ["page", "articles", "industry", "categories"].map((id) => {
      const column = grid.getColumn(id), f = new ListFloatingFilter();
      f.init({ column, allLabel: column.getColDef().headerName, parentFilterInstance: (cb) => { grid.getColumnFilterInstance(id).then((x) => { if (x) cb(x); }); } });
      f.getGui().dataset.qbPhoneFilter = id;
      box.append(f.getGui());
      return [id, f];
    });
  }

  // ── The menu ─────────────────────────────────────────────────────────────
  function closePop(focusBack = false) {
    const a = popAnchor;
    pop.hidden = true; pop.innerHTML = ""; popAnchor = null;
    if (a) { a.setAttribute("aria-expanded", "false"); if (focusBack && a.isConnected) a.focus(); }
  }
  function openMenu(anchor, id) {
    if (popAnchor === anchor) { closePop(); return; }
    closePop();
    const e = entryOf(id);
    if (!e || !canEdit()) return;
    const can = approvalFor(e, { owner }), gone = e.status === "retired";
    const item = (act, ic, label, why) => `<button type="button" role="menuitem" class="prospects-pop-item" data-qb-act="${act}" data-qb-id="${esc(id)}"${why ? " disabled" : ""}>${icon(ic)}<span>${esc(label)}${why ? `<span class="qb-why">${esc(why)}</span>` : ""}</span></button>`;
    pop.innerHTML = item("edit", "edit", "Edit", gone ? "It is retired." : "") + item("approve", "check_circle", "Approve", can.can ? "" : can.why)
      + item("retire", "archive", "Retire", gone ? "It is retired." : e.pending && e.pending.retire ? "Its retirement is waiting." : "");
    popAnchor = anchor; anchor.setAttribute("aria-expanded", "true"); pop.hidden = false;
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    popTop = r.top;
    pop.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    pop.style.top = `${r.bottom + h + 8 > window.innerHeight && r.top > h ? r.top - h - 4 : r.bottom + 4}px`;
    const first = pop.querySelector("button:not([disabled])");
    if (first) first.focus({ preventScroll: true });
  }
  pop.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-qb-act]");
    if (!b || b.disabled) return;
    const { qbAct: act, qbId: id } = b.dataset, from = popAnchor;
    closePop();
    if (act === "edit") openQuestion(id, from, true);
    else if (act === "approve") approve(id);
    else retire(id);
  });
  document.addEventListener("click", (e) => { if (!pop.hidden && !pop.contains(e.target) && !(popAnchor && popAnchor.contains(e.target))) closePop(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) { e.stopPropagation(); closePop(true); } }, true);
  // The menu is fixed to the window: it closes once its button has moved away from it. (A scroll that
  // ended as the menu opened still sends its last event, and moves nothing.)
  window.addEventListener("scroll", () => { if (popAnchor && Math.abs(popAnchor.getBoundingClientRect().top - popTop) > 8) closePop(); }, { passive: true });

  // ── Managing a question ──────────────────────────────────────────────────
  const say = (text, bad) => { for (const id of ["qb-status", "qb-drawer-status"]) { const s = $(id); s.textContent = text || ""; s.classList.toggle("is-error", !!bad); } };
  async function post(action, data) {
    if (busy) return null;
    busy = true;
    say(action === "save" ? "Saving…" : action === "approve" ? "Approving…" : "Retiring…");
    try {
      const resp = await fetch(`/mcp/site-questions/${action}`, { method: "POST", headers: await apiHeaders(), body: JSON.stringify(data) });
      const out = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(out.error || `HTTP ${resp.status}`);
      say(doneText(action, out));
      return out;
    } catch (err) {
      say(`${action === "save" ? "Not saved" : action === "approve" ? "Not approved" : "Not retired"}: ${err && err.message ? err.message : err}`, true);
      return null;
    } finally { busy = false; }
  }
  async function approve(id) {
    const e = entryOf(id);
    if (!e || !canEdit()) return;
    const hash = gateOf(e).hash, c = candidateOf(e);
    // The text being approved is on screen when the answer to this is given.
    const p = e.pending || {}, g = gateOf(e);
    const what = p.retire ? "Retire this question." : p.offPage ? `Take it off ${pageLabel(e.ownerPath)}.` : c.answer;
    const said = g.state !== "clear" && g.review ? `\n\nFact check: ${g.review.reason}` : "";
    if (!(await confirm(`${c.question}\n\n${what}${said}`, { title: p.retire ? "Approve this retirement?" : p.offPage ? "Approve this removal?" : "Approve this question?", okLabel: "Approve" }))) return;
    await post("approve", { id, hash });
  }
  async function retire(id) {
    const e = entryOf(id);
    if (!e || !canEdit()) return;
    // The server keeps one waiting change per question, so this one would go.
    if (e.pending && !e.pending.retire && !(await confirm(`${waitingLabel(e.pending)}. Retiring the question drops that ${e.pending.offPage ? "removal" : "change"}.`, { title: "Retire this question?", okLabel: "Continue" }))) return;
    const why = await promptReason(e.question);
    if (why == null) return;
    if (!why.trim()) { say("Not retired: say why.", true); return; }
    await post("retire", { id, why: why.trim() });
  }

  // ── The drawer: a question, or its edit form ─────────────────────────────
  function openQuestion(id, from, edit = false) {
    if (!drawer.hidden && route.id === id && !edit) return;
    if (drawer.hidden) opener = from || document.activeElement;
    editing = edit ? startEdit(id) : null;
    say("");
    if (route.id !== id) { go({ id, view: "questions" }); readHistory(id); }
    drawDrawer();
  }
  function hideDrawer(focusBack = true) {
    if (drawer.hidden) return;
    drawer.hidden = true; editing = null; shownId = "";
    const back = opener && opener.isConnected ? opener : opener && opener.dataset && opener.dataset.qbOpen ? host.querySelector(`[data-qb-open="${CSS.escape(opener.dataset.qbOpen)}"]`) : null;
    opener = null;
    if (focusBack && back) back.focus({ preventScroll: true });
  }
  async function closeDrawer() {
    if (editing && changedFields().any && !(await confirm("You have unsaved changes. Discard them?", { okLabel: "Discard" }))) return;
    closePop();
    hideDrawer();
    go({ id: "" }, { replace: true });
  }
  const part = (label, html, help = "") => `<section class="qb-part"><h3>${esc(label)}${help ? tip(help) : ""}</h3>${html}</section>`;
  const NONE = `<span class="vis-none">None</span>`;
  const sourcesHtml = (list) => list.map((s) => `<li data-qb-src="${esc(s.kind)}"><a href="${esc(/^https:\/\//.test(s.url) ? s.url : "#")}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a><span class="vis-hist-more">${esc([SOURCE_TYPE_LABELS[s.kind], s.kind === "external" ? s.publisher : ""].filter(Boolean).join(" · "))}</span></li>`).join("");
  const reviewText = (r) => [r.reason, r.model, r.checkedAt ? fmtDay(r.checkedAt) : ""].filter(Boolean).join(" · ");
  const pill = (attr, key, label) => `<span class="vis-pill" ${attr}="${esc(key)}">${esc(label)}</span>`;
  const valueText = (k, v) => (v == null || v === "" ? "none" : k === "sources" ? (v.length ? v.map((s) => s.title || s.url).join(", ") : "none") : k === "status" ? STATUS_LABELS[v] || v : k === "industry" ? questionIndustryLabel(v) : Array.isArray(v) ? v.join(", ") || "none" : String(v));
  function historyHtml(id) {
    const h = history[id];
    if (!h) return `<span class="vis-none">Loading…</span>`;
    if (!h.length) return NONE;
    return `<ul class="vis-hist" data-qb-history>${h.map((x) => {
      const fields = Object.keys({ ...(x.before || {}), ...(x.after || {}) }).filter((k) => FIELD_LABELS[k]);
      const text = fields.map((k) => (x.before && k in x.before ? `${FIELD_LABELS[k]}: ${valueText(k, x.before[k])} → ${valueText(k, (x.after || {})[k])}` : `${FIELD_LABELS[k]}: ${valueText(k, x.after[k])}`));
      const said = x.event === "reviewed" && x.review ? [`${{ pass: "Passed", fail: "Failed", "needs-rob": "Needs Rob" }[x.review.result] || ""}`, x.review.reason, x.review.model] : x.event === "decided" && x.decision ? [x.decision.decision === "approved" ? "Approved" : "Sent back", x.decision.comment] : [];
      return `<li data-qb-event="${esc(x.event)}"><b>${esc(EVENT_LABELS[x.event] || x.event)}</b><span class="vis-hist-more">${esc([sydneyTime(iso(x.at)), byWhom(x.by), x.why, ...said, ...text].filter(Boolean).join(" · "))}</span></li>`;
    }).join("")}</ul>`;
  }
  function detailHtml(e) {
    const index = articleIndex(articles(), articleHidden), row = rows.find((r) => r.id === e.id), out = [];
    const linked = (text) => linkedArticles(text, index);
    out.push(`<div class="qb-answer" data-qb-answer="${esc(e.id)}">${answerHtml(e.answer)}</div>`);
    if (e.pending) {
      const c = candidateOf(e), g = gateOf(e), p = e.pending;
      const moved = Object.keys(p.changes).filter((k) => !["question", "answer", "sources"].includes(k) && FIELD_LABELS[k]).map((k) => `${FIELD_LABELS[k]}: ${valueText(k, p.changes[k])}`);
      const text = p.retire ? "" : (p.changes.question ? `<div class="qb-answer"><b>${esc(c.question)}</b></div>` : "") + (p.changes.answer ? `<div class="qb-answer">${answerHtml(c.answer)}</div>` : "") + (p.changes.sources ? `<ul class="vis-hist">${sourcesHtml(c.sources)}</ul>` : "");
      const bad = p.changes.answer ? linked(c.answer).filter((a) => ARTICLE_STATE_LABELS[a.state]).map((a) => `${a.title}: ${ARTICLE_STATE_LABELS[a.state].toLowerCase()}`) : [];
      out.push(part(waitingLabel(p), `<div class="qb-change" data-qb-change>${text}<span class="vis-hist-more">${esc([GATE_LABELS[g.state], ...g.holds.filter((h) => MARK_LABELS[h.kind]).map((h) => MARK_LABELS[h.kind]), ...moved, ...bad, p.author ? p.author.why : "", g.review ? reviewText(g.review) : "", g.decision ? g.decision.comment : ""].filter(Boolean).join(" · "))}</span></div>`));
    }
    out.push(part("Web page", e.ownerPath ? `<a href="https://personalisationhub.com${esc(e.ownerPath)}" target="_blank" rel="noopener" data-qb-owner>${esc(pageLabel(e.ownerPath))}</a>` : `<span class="vis-none">No page</span>`));
    const arts = linked(e.answer);
    out.push(part("Help Centre articles", arts.length ? `<ul class="vis-hist" data-qb-articles>${arts.map((a) => `<li data-qb-article="${esc(a.key)}"><a href="${esc(a.href)}" target="_blank" rel="noopener">${esc(a.title)}</a>${ARTICLE_STATE_LABELS[a.state] ? `<span class="vis-pill" data-qb-article-flag="${esc(a.state)}">${esc(ARTICLE_STATE_LABELS[a.state])}</span>` : ""}</li>`).join("")}</ul>` : NONE));
    const ai = row ? row.ai : { tracked: false };
    out.push(part("AI performance", !ai.tracked ? `<span class="vis-none" data-qb-ai-detail="none">Not tracked</span>`
      : `<div data-qb-ai-detail="tracked">${ai.rows.length ? `<ul class="vis-hist">${ai.rows.map((r) => `<li><b>${esc(surfaceLabel(r.surface))}</b><span class="vis-hist-more">${esc(resultText(r))}</span></li>`).join("")}</ul>` : `<span class="vis-none">Not checked yet</span>`}<span class="vis-hist-more">${esc([ai.question.text, ai.runDate ? `checked ${fmtDay(ai.runDate)}` : ""].filter(Boolean).join(" · "))}</span></div>`, HEAD_HELP.ai));
    out.push(part("Sources", e.sources.length ? `<ul class="vis-hist">${sourcesHtml(e.sources)}</ul>` : NONE));
    // The fact check of the live text (or a proposed one): its marks, then what the reviewer said.
    const marks = e.status === "retired" ? [] : marksOf(e);
    const pills = marks.length ? marks.map((m) => pill("data-qb-check", m, MARK_LABELS[m])).join("") : pill("data-qb-check", "clear", GATE_LABELS.clear);
    out.push(part("Fact check", `${e.status === "retired" && !e.review ? NONE : pills}${e.review && !marks.includes("unchecked") ? `<div class="vis-hist-more" data-qb-review>${esc(reviewText(e.review))}</div>` : ""}`, "Every change is checked against its sources by the top Claude model before it is published. A change that names a competitor or has no source is held for Rob. While a change waits, the website keeps the live version."));
    const key = questionKey(e.question), byId = new Map(entries.map((x) => [x.id, x]));
    const near = e.status === "retired" ? [] : [...entries.filter((x) => x.id !== e.id && x.status !== "retired" && questionKey(x.question) === key).map((x) => ({ id: x.id, text: "Same question" })), ...nearDuplicatesOf(e, entries).map((n) => ({ id: n.id, text: overlapText(n) }))];
    out.push(part("Near-duplicates", near.length ? `<ul class="vis-hist" data-qb-near-list>${near.map((n) => `<li><button type="button" class="qb-link qb-near" data-qb-goto="${esc(n.id)}">${esc(byId.get(n.id).question)}</button><span class="vis-hist-more">${esc([pageLabel(byId.get(n.id).ownerPath) || "No page", n.text].join(" · "))}</span></li>`).join("")}</ul>` : NONE));
    const parent = e.parentId ? byId.get(e.parentId) : null, s = syncStateOf(e, records[e.id], syncedPageIds(syncPages));
    const facts = [["Industry", questionIndustryLabel(e.industry)], ["Category", e.slugs.length && row && row.categories.length ? row.categories.map(categoryLabel).join(", ") : "None"], ["Came from", sourceText(e.source)], ...(parent ? [["Variant of", parent.question]] : []), ["Position on the page", String(e.order)],
      ["Website", [SYNC_LABELS[s.state], s.state === "failed" ? s.reason : "", s.syncedAt ? `last synced ${sydneyTime(iso(s.syncedAt))}` : ""].filter(Boolean).join(" · ")], ["Last changed", [fmtDay(e.updatedAt), byWhom(e.updatedByEmail)].filter(Boolean).join(" by ")]];
    out.push(part("Details", `<dl class="lead-sum-dl" data-qb-facts data-qb-sync="${esc(s.state)}">${facts.map(([k, v]) => `<div class="lead-sum-row"><dt>${esc(k)}</dt><dd>${esc(v || "None")}</dd></div>`).join("")}</dl>`));
    out.push(part("Change history", historyHtml(e.id)));
    return out.join("");
  }

  // The form holds the text as it will be (a waiting change's, when there is one) and the hash of what
  // it was filled from, so the server refuses a save over someone else's change.
  function startEdit(id) {
    const e = entryOf(id);
    if (!e || e.status === "retired" || !canEdit()) return null;
    const c = isTakedown(e.pending) ? e : candidateOf(e);
    return { id, hash: textHash(candidateOf(e)), from: { question: c.question, answer: c.answer, ownerPath: c.ownerPath, industry: e.industry, sources: c.sources.map((s) => ({ ...s })) } };
  }
  const sourceRow = (s) => `<div class="qb-src-row" data-qb-src-row><select aria-label="Source type" data-f="kind">${SOURCE_TYPES.map((k) => `<option value="${k}"${k === s.kind ? " selected" : ""}>${esc(SOURCE_TYPE_LABELS[k])}</option>`).join("")}</select>`
    + `<input type="text" data-f="title" aria-label="Source title" placeholder="Title" maxlength="${GATE_LIMITS.title}" value="${esc(s.title)}"><input type="url" data-f="url" aria-label="Source address" placeholder="https://" maxlength="${GATE_LIMITS.url}" value="${esc(s.url)}">`
    + `<input type="text" data-f="publisher" aria-label="Publisher" placeholder="Publisher" maxlength="${GATE_LIMITS.publisher}" value="${esc(s.publisher)}"><button type="button" class="icon-btn" data-qb-src-remove aria-label="Remove this source">${icon("close")}</button></div>`;
  function formHtml(f) {
    const pages = [...new Set(entries.filter((e) => e.ownerPageId).map((e) => e.ownerPath).filter(Boolean).concat(f.ownerPath || []))].sort((a, b) => (a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b)));
    return `<form class="prospect-form qb-form" id="qb-form" novalidate>
      <label for="qbf-question">Question</label><textarea id="qbf-question" rows="2" maxlength="${SQ_LIMITS.question}">${esc(f.question)}</textarea>
      <label for="qbf-answer">Answer ${tip("Plain text. Write a link as [text](/path/) or [text](https://…).")}</label><textarea id="qbf-answer" rows="10" maxlength="${SQ_LIMITS.answer}">${esc(f.answer)}</textarea>
      <label for="qbf-page">Web page</label><select id="qbf-page">${f.ownerPath ? "" : `<option value="">No page</option>`}${pages.map((p) => `<option value="${esc(p)}"${p === f.ownerPath ? " selected" : ""}>${esc(pageLabel(p))}</option>`).join("")}</select>
      <label for="qbf-industry">Industry</label><select id="qbf-industry">${[ALL_INDUSTRIES, ...VIS_INDUSTRIES].map((v) => `<option value="${esc(v)}"${v === f.industry ? " selected" : ""}>${esc(questionIndustryLabel(v))}</option>`).join("")}</select>
      <fieldset class="qb-src"><legend>Sources ${tip("What the answer's facts rest on. An external source needs its publisher. An answer with no source is held for Rob.")}</legend><div id="qbf-sources">${f.sources.map(sourceRow).join("")}</div><button type="button" class="btn-ghost" id="qbf-source-add">Add source</button></fieldset>
      <label for="qbf-why">Reason for the change</label><input type="text" id="qbf-why" maxlength="${GATE_LIMITS.why}" autocomplete="off">
    </form>`;
  }
  function changedFields() {
    if (!editing || !$("qb-form")) return { any: false, fields: {} };
    const f = editing.from, fields = {}, val = (id) => $(id).value;
    if (val("qbf-question").trim() !== f.question) fields.question = val("qbf-question").trim();
    if (val("qbf-answer").trim() !== f.answer) fields.answer = val("qbf-answer").trim();
    if (val("qbf-page") !== f.ownerPath) {
      fields.ownerPath = val("qbf-page");
      fields.ownerPageId = (entries.find((e) => e.ownerPath === fields.ownerPath && e.ownerPageId) || {}).ownerPageId || null;
    }
    if (val("qbf-industry") !== f.industry) fields.industry = val("qbf-industry");
    const sources = [...body.querySelectorAll("[data-qb-src-row]")].map((r) => Object.fromEntries([...r.querySelectorAll("[data-f]")].map((x) => [x.dataset.f, x.value.trim()]))).filter((s) => s.url || s.title);
    const flat = (list) => JSON.stringify(list.map((s) => [s.kind, s.url, s.title, s.publisher]));
    if (flat(sources) !== flat(f.sources)) fields.sources = sources;
    return { any: Object.keys(fields).length > 0, fields };
  }
  async function save() {
    const { any, fields } = changedFields(), why = $("qbf-why").value.trim();
    if (!any) { say("Nothing has changed.", true); return; }
    if (!why) { say("Say why this is changing.", true); $("qbf-why").focus(); return; }
    const id = editing.id, e = entryOf(id), reworded = "question" in fields || "answer" in fields || "sources" in fields;
    if (e && "ownerPath" in fields && takesOffPage(e, fields, syncedPageIds(syncPages))) {
      if (reworded) { say("This page change takes the question off the website, which is checked by itself. Save it without the other changes.", true); return; }
      if (e.pending && !e.pending.offPage) { say("Another change of this question is waiting. Change its page once that is done.", true); return; }
    }
    if (e && reworded && isTakedown(e.pending) && !(await confirm(`${waitingLabel(e.pending)}. Saving new text drops it, and the question stays on the website.`, { title: "Save the new text?", okLabel: "Save" }))) return;
    const btn = $("qb-save"); btn.disabled = true;
    const out = await post("save", { id, hash: editing.hash, why, ...fields });
    btn.disabled = false;
    if (!out || !editing || editing.id !== id) return;
    editing = null;
    drawDrawer();
    $("qb-drawer-menu").focus();
  }

  function drawDrawer() {
    if (!route.id || route.view !== "questions" || !loaded) { if (!route.id) hideDrawer(); return; }
    const e = entryOf(route.id);
    const opening = drawer.hidden;
    drawer.hidden = false;
    $("qb-drawer-title").textContent = e ? e.question : "Question not found";
    $("qb-drawer-pills").innerHTML = e ? pill("data-qb-pill", e.status, STATUS_LABELS[e.status]) + (isWaiting(e) ? pill("data-qb-pill", gateOf(e).state, GATE_LABELS[gateOf(e).state]) : "") : "";
    $("qb-drawer-menu").hidden = !e || !canEdit() || !!editing;
    actions.hidden = !editing;
    const key = `${route.id}|${editing ? "edit" : "view"}`;
    if (editing) {
      // A live update never redraws the form under the person typing in it.
      if (shownId !== key) { body.innerHTML = formHtml(editing.from); $("qbf-question").focus(); }
    } else {
      const html = e ? detailHtml(e) : `<span class="vis-none">It is not in the question bank.</span>`;
      if (shownHtml !== html || shownId !== key) { body.innerHTML = html; shownHtml = html; }
      if (opening) $("qb-drawer-close").focus();
    }
    if (shownId !== key) $("qb-drawer").scrollTop = 0;
    shownId = key;
  }
  $("qb-drawer-close").addEventListener("click", closeDrawer);
  $("qb-drawer-menu").addEventListener("click", (e) => { e.stopPropagation(); openMenu(e.currentTarget, route.id); });
  $("qb-save").addEventListener("click", save);
  $("qb-cancel").addEventListener("click", async () => {
    if (changedFields().any && !(await confirm("You have unsaved changes. Discard them?", { okLabel: "Discard" }))) return;
    editing = null; say(""); drawDrawer(); $("qb-drawer-menu").focus();
  });
  drawer.addEventListener("click", (e) => { if (e.target === drawer) closeDrawer(); });
  drawer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeDrawer(); return; }
    if (e.key !== "Tab") return; // keep focus inside the drawer
    const f = [...$("qb-drawer").querySelectorAll("button, a[href], select, input, textarea, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  body.addEventListener("submit", (e) => { e.preventDefault(); save(); });
  body.addEventListener("click", (e) => {
    const t = e.target.closest("[data-qb-goto], [data-qb-src-remove], #qbf-source-add");
    if (!t) return;
    if (t.dataset.qbGoto) { openQuestion(t.dataset.qbGoto); $("qb-drawer-close").focus(); return; }
    if (t.id === "qbf-source-add") { $("qbf-sources").insertAdjacentHTML("beforeend", sourceRow({ kind: SOURCE_TYPES[0], title: "", url: "", publisher: "" })); $("qbf-sources").lastElementChild.querySelector("select").focus(); }
    else { t.closest("[data-qb-src-row]").remove(); $("qbf-source-add").focus(); }
    // The console's Save rule (modal-polish.js) follows input events.
    $("qb-form").dispatchEvent(new Event("input", { bubbles: true }));
  });

  // ── Duplicates and the sync log ──────────────────────────────────────────
  // A fold heading: a button that opens and closes one part.
  function foldHead(key, label, count, help, level = "h3") {
    const isOpen = fold.has(key);
    const bodyId = `qb-f-${key.replace(/[^a-z0-9]+/gi, "-")}`;
    return { isOpen, bodyId, html: `<${level} class="qb-fold-head"><button type="button" class="vis-fold" data-qb-fold="${esc(key)}" aria-expanded="${isOpen ? "true" : "false"}" aria-controls="${esc(bodyId)}">`
      + `<span class="material-symbols-outlined" aria-hidden="true">${isOpen ? "expand_more" : "chevron_right"}</span><span>${esc(label)}</span><span class="vis-pill" data-qb-count="${esc(key)}">${esc(String(count))}</span></button>${help ? tip(help) : ""}</${level}>` };
  }
  const showBtn = (id, text) => `<button type="button" class="qb-link qb-near" data-qb-show="${esc(id)}">${esc(text)}</button>`;
  const pagesCell = (pages) => pages.map((p) => `<span class="qb-page" data-qb-page="${esc(p.path)}">${esc(pageLabel(p.path) || "No page")}</span>`).join(`<span aria-hidden="true">, </span>`);

  function reportHtml(r) {
    const parts = [];
    const same = foldHead("same", "Same question on more than one page", r.sameQuestion.length, "Each of these is answered on every page listed. Keep it on one owner page; retire it elsewhere, or word the others as narrower variants.");
    parts.push(`<div class="qb-card" data-qb-part="same">${same.html}<div id="${same.bodyId}"${same.isOpen ? "" : " hidden"}>`
      + (r.sameQuestion.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table qb-table" aria-label="Same question on more than one page"><thead><tr><th scope="col" class="funnel-ind-name-col">Question</th><th scope="col">Pages</th></tr></thead><tbody>`
          + r.sameQuestion.map((g) => `<tr data-qb-same="${esc(g.key)}"><th scope="row" class="funnel-ind-name-col">${showBtn(g.pages[0].id, g.question)}</th><td>${pagesCell(g.pages)}</td></tr>`).join("") + `</tbody></table></div>`
        : `<span class="vis-none">None</span>`) + `</div></div>`);
    const near = foldHead("near", "Near-duplicates", r.nearDuplicates.length, `Pairs of questions that share ${Math.round(NEAR_DUPLICATE_THRESHOLD * 100)}% or more of their words, or where every word of a short question is in the other ("contains"). Mark one as a variant of the other, or reword it.`);
    parts.push(`<div class="qb-card" data-qb-part="near">${near.html}<div id="${near.bodyId}"${near.isOpen ? "" : " hidden"}>`
      + (r.nearDuplicates.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table qb-table" aria-label="Near-duplicates"><thead><tr><th scope="col" class="funnel-ind-name-col">Question</th><th scope="col">Pages</th><th scope="col">Similar question</th><th scope="col">Pages</th><th scope="col">Overlap</th></tr></thead><tbody>`
          + r.nearDuplicates.map((n) => `<tr data-qb-near="${esc(`${n.a.id}|${n.b.id}`)}"><th scope="row" class="funnel-ind-name-col">${showBtn(n.a.id, n.a.question)}</th><td>${pagesCell(n.aPages)}</td><td>${showBtn(n.b.id, n.b.question)}</td><td>${pagesCell(n.bPages)}</td><td>${esc(overlapText(n))}</td></tr>`).join("") + `</tbody></table></div>`
        : `<span class="vis-none">None</span>`) + `</div></div>`);
    const none = foldHead("nopage", "No owner page", r.noPage.length, "Approved or published questions with no owner page path or WordPress page id.");
    parts.push(`<div class="qb-card" data-qb-part="nopage">${none.html}<div id="${none.bodyId}"${none.isOpen ? "" : " hidden"}>`
      + (r.noPage.length ? `<ul class="vis-hist">${r.noPage.map((e) => `<li data-qb-nopage="${esc(e.id)}">${showBtn(e.id, e.question)}<span class="vis-hist-more">${esc(STATUS_LABELS[e.status])}${e.path ? ` · ${esc(e.path)}` : ""}</span></li>`).join("")}</ul>` : `<span class="vis-none">None</span>`)
      + `</div></div>`);
    if (r.flagged.length) {
      const byId = new Map(entries.map((e) => [e.id, e]));
      const fl = foldHead("flagged", "Flagged as near-duplicates", r.flagged.length, "Saved with a near-duplicate. Mark it as a variant or reword it.");
      parts.push(`<div class="qb-card" data-qb-part="flagged">${fl.html}<div id="${fl.bodyId}"${fl.isOpen ? "" : " hidden"}><ul class="vis-hist">`
        + r.flagged.map((e) => `<li data-qb-flagged="${esc(e.id)}">${showBtn(e.id, e.question)}<span class="vis-hist-more">${esc(e.nearDuplicates.map((n) => `${(byId.get(n.id) || {}).question || n.id} (${overlapText(n)})`).join("; "))}</span></li>`).join("")
        + `</ul></div></div>`);
    }
    return `<div class="qb-report" data-qb-report>${parts.join("")}</div>`;
  }

  function logHtml() {
    const list = syncLog.length
      ? `<ul class="vis-hist">${syncLog.map((l) => {
        const q = (entryOf(l.entryId) || {}).question || l.bankId || (l.wpPostId ? `WordPress entry ${l.wpPostId}` : "");
        const more = [sydneyTime(iso(l.at)), l.reason, ...(Array.isArray(l.changes) ? l.changes : [])].filter(Boolean).join(" · ");
        return `<li data-qb-log="${esc(l.kind || "")}"><b>${esc(LOG_KINDS[l.kind] || l.kind || "")}: ${esc(q)}</b><span class="vis-hist-more">${esc(more)}</span></li>`;
      }).join("")}</ul>`
      : `<span class="vis-none">Nothing synced yet</span>`;
    return `<section class="qb-card" data-qb-sync-log><h3>Latest changes on the website${tip(LOG_HELP)}</h3>${list}</section>`;
  }

  // ── Drawing ──────────────────────────────────────────────────────────────
  page.addEventListener("click", (ev) => {
    const tab = ev.target.closest("[data-qb-view]");
    if (tab) { go({ view: tab.dataset.qbView, id: "" }); draw(); return; }
    const goto = ev.target.closest("[data-qb-show]");
    if (goto) { openQuestion(goto.dataset.qbShow, goto); draw(); return; }
    const f = ev.target.closest("[data-qb-fold]");
    if (!f) return;
    const k = f.dataset.qbFold;
    if (fold.has(k)) fold.delete(k); else fold.add(k);
    drawViews();
    const again = page.querySelector(`[data-qb-fold="${CSS.escape(k)}"]`);
    if (again) again.focus();
  });
  $("qb-needs").addEventListener("click", () => setNeeds(!route.filters.needs));
  $("qb-clear").addEventListener("click", clearFilters);

  function drawCount() {
    if (!loaded) { $("qb-count").textContent = failed ? "Questions could not be loaded. Reload the page to try again." : ""; return; }
    const total = rows.filter((r) => r.status !== "retired").length;
    const shown = grid && hasFilters(route.filters) ? grid.getDisplayedRowCount() : null;
    const lastRun = iso(syncState.lastRunAt);
    $("qb-count").innerHTML = `${shown == null ? `<b data-qb-total>${total}</b> question${total === 1 ? "" : "s"}` : `<b data-qb-shown>${shown}</b> of <span data-qb-total>${total}</span> questions`} · <span data-qb-last-sync>${esc(lastRun ? `Last sync ${sydneyTime(lastRun)}` : "Not synced yet")}</span>`;
  }
  function drawTools() {
    const f = route.filters, n = rows.filter((r) => r.needs).length;
    $("qb-needs").setAttribute("aria-pressed", String(f.needs));
    $("qb-needs-count").textContent = String(n);
    $("qb-clear").hidden = !hasFilters(f);
    if (grid) { const m = grid.getFilterModel() || {}; for (const [id, b] of phoneBtns) b.paint(m[id] || null); }
    drawCount();
  }
  function drawViews() {
    page.querySelectorAll("[data-qb-view]").forEach((t) => { const on = t.dataset.qbView === route.view; t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; });
    for (const v of ["questions", "duplicates", "sync-log"]) $(`qb-view-${v}`).hidden = v !== route.view;
    if (!loaded) return;
    if (route.view === "duplicates") $("qb-view-duplicates").innerHTML = reportHtml(duplicateReport(entries));
    if (route.view === "sync-log") $("qb-view-sync-log").innerHTML = logHtml();
  }
  function draw() {
    if (page.hidden) return;
    rows = bankRows(entries, { articles: articleIndex(articles(), articleHidden), visibility: visibilityIndex(visQuestions, visChecks) });
    drawViews();
    if (loaded && route.view === "questions") {
      if (grid) { grid.setGridOption("rowData", rows); grid.refreshCells({ force: true }); fit(); drawTools(); }
      else ensureGrid();
    }
    drawTools();
    drawDrawer();
  }
  return { show, stop, refresh: draw };
}
