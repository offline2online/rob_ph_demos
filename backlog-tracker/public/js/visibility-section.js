// Promote › Conversion Funnel › Search & AI visibility (ticket iPMrZNcvSd43glBLa1e1, laid out
// again by fNGyjYNDMveisTEYYA2Z): how Personalisation Hub does in search and in AI answers for the
// questions buyers ask, in the focus categories. Top to bottom:
//   1. The summary (#funnel-vis-body): when the last check was and how many questions no run has
//      checked; one card per category, which are also the tabs (role=tab, kept in the URL:
//      #promote/conversion-funnel/visibility/<slug>); for the selected one a ranked bar chart, PH
//      against the leading vendors, and "Fix next", the questions a leader is named for and PH is not.
//   2. The grid (#funnel-vis-questions): one AG Grid row per tracked question, a sortable score
//      column per competitor. Selecting a category sets its Sector filter. A row opens a side panel
//      with the latest answers, the scores and every run.
//   3. The detail (#funnel-vis-more) of the selected category: whether the fixes that went live
//      worked, before and after (visibility-fixes.js; Google's results only), then, for one AI engine at a time (Google's AI
//      answer first; every figure above is Google's only, never mixed): PH vs competitors by run, then folded
//      away the latest run by surface, the scorecard and daily trend, the vendors named instead and
//      the search and AI work. Before that choice, every engine's own trend side by side, each with how its answers
//      were read (its API, or its website signed out or in): two ways of reading one engine are two trends.
// 2 and 3 are hidden until "Show search questions" opens them (ticket b82oBDKmpcgcpWNkLw1w), so the next
// section is close by; the choice is remembered in this browser like the page's other folds.
// Figures come from visibility-core.js, which the MCP tools share; colours, scores and rows from
// visibility-view-core.js. A vendor's colour and marker are the same everywhere, and a line is told
// apart by its marker and the label at its end too, never by colour alone. Criteo is tracked as
// "also named" (ticket 38mva3bjPKMWj7lIuTKV): never a line, a column, a leader or a bar.
// Editors add, edit and deactivate questions; firestore.rules refuses anyone else. The results are
// written by the agent check, daily or weekly, over MCP (record_visibility_check), never on the page.
// No explanatory copy: help is in the info tooltips.
import { collection, doc, onSnapshot, addDoc, updateDoc, serverTimestamp, query, where } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { loadAgGrid } from "./docs-grid.js";
import { ListFilter, ListFloatingFilter, HelpHeader, PlainHeader } from "./grid-filters.js";
import {
  normaliseQuestion, normaliseCheck, buildVisibility, questionFromInput, CONFIRM_REASONS, confirmReasonFor, ANSWER_SURFACE, DEFAULT_ROUTE, VIS_FOCUS_GROUPS, isFocusGroup, industrySlugOf, industryLabel, surfaceLabel, routeLabel, isGoogleRow, vendorOf,
  fmtShare, fmtPoints, resultText, METRICS, TOP_RULE, VENDORS, alsoNamedFor, competitorCountText, sameQuestion, alsoNamedCount, competitorAliasText, alsoNamedAliasText, competitorNames, alsoNamedTip, vendorNames, gapText,
  WORK_QUERIES, workFromItems, workForGroup, workMarkers, timeAxis, seriesLines, visTabFromHash, visTabHash,
} from "./visibility-core.js";
import { fixResults, sameSnapshot, snapshotText, VERDICTS } from "./visibility-fixes.js";
import { PH, SCORE_HELP, NOT_CHECKED, NOT_SHOWN_TEXT, NOBODY, vendorColours, gridRows, gridVendors, nullsLast, phSort, rankedBars, gapTrend, trendSide, checkStatus, todaySydney, STALE_DAYS, endLabels, samePoints, engineTitle, engineChoices, engineSilentSince, averageLine, DENSE_RUNS } from "./visibility-view-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const tip = (text) => `<span class="material-symbols-outlined funnel-info" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmtDate = (d) => { if (!d) return ""; const x = new Date(`${d}T00:00:00Z`); return x.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const nOf = (x) => `${x.n} of ${x.of}`;

const HELP = "Whether personalisationhub.com ranks in search, and whether AI answers name Personalisation Hub, for the questions buyers ask about Retail media, Omni-channel personalisation, Digital signage for retail and Virtual queue & appointments. AI answers here are Google's; each other engine has its own figures in the category's detail, never mixed. An agent check records the results. Select a category to see its detail and filter the questions to it.";
const TILE_LABELS = { ranked: "In top 10", named: "Named in AI answers", cited: "Cited in AI answers" };
const SCORE_CARD_HELP = `The latest run on its own: the share of questions in the top 10, and of AI answers naming and citing Personalisation Hub, with the change in points against the baseline (the first run that checked it) and the previous run. The category cards take ${TOP_RULE.days} days together, so they can differ.`;
const WINDOW_HELP = `The ${TOP_RULE.days} days up to the latest run together`;
const LINE_HELP = "Points are single runs; a line is the average of the 7 days up to each.";
const ENGINE_HELP = "The AI engine the comparison, scorecard and daily trend below are for. Each engine is counted on its own; In top 10 is always web search.";
const ENGINE_TRENDS_HELP = `The share of each AI engine's answers naming and citing Personalisation Hub, on the same dates and the same scale. ${LINE_HELP} API: read through the engine's official interface with web search on, which can differ from what its app shows. Site: read on its website; signed in, an answer can be personal. Two ways of reading an engine are two trends, never joined.`;
const FIX_HELP = "Questions whose latest AI answer names a competitor and not Personalisation Hub: those naming a leader first, then those naming the most competitors.";
const GRID_HELP = `One row per tracked question. ${SCORE_HELP} Losing: a competitor is named and Personalisation Hub is not. ${NOT_CHECKED}: no run has Google's AI answer for it yet. ${NOT_SHOWN_TEXT}: Google showed no AI answer in the last check; it counts in no share.`;
const TREND_HELP = "Personalisation Hub's distance from the best competitor's score, against the question's run before. – with one run.";
const WORK_HELP = "Agent tickets doing search and AI work for this area: titles starting \"Search & AI:\", \"SEO\" or \"Answer Engine fixes:\", and tickets with target questions or an \"Aimed at:\" line, that name it, or name no area (site-wide), and the competitor and question each is aimed at. Each live date is marked on the daily trend.";
const FIXES_HELP = "Each question a website fix targeted, once the fix is live: the last 7 days of checks before that day, the first 7 after it, and the latest 7. The result is given after 14 days. Leader: the vendor Google's AI answers name first most often. Needs another approach: still not named, and nothing moved in 14 days, counted from the first fix, so the same fix is not asked for again. It ends when a week moves, or when a fix that is not a weekly Answer Engine fixes ticket goes live.";
// The three measures of Personalisation Hub's own trend: one brand colour, told apart by marker, dash and label.
const METRIC_LINES = { ranked: { marker: "quad", dash: "2 5" }, named: { marker: "disc", dash: "" }, cited: { marker: "tri", dash: "8 5" } };
const SHOW = ["losing", "unchecked", "confirm", "inactive"];
const PLOT_H = 220, LABEL_GAP = 18; // pixels; the plot's height is .vis-plot in css/apple.css

// A marker as SVG, 12 by 12, in the current vendor colour (.vis-c sets it). "-o" is hollow, "-h" half filled.
const SHAPES = {
  disc: '<circle cx="6" cy="6" r="4.2"/>', quad: '<rect x="2" y="2" width="8" height="8"/>', tri: '<path d="M6 1.2 11 10.4H1z"/>', gem: '<path d="M6 .8 11.2 6 6 11.2.8 6z"/>',
  ex: '<path d="M2.6 1 6 4.4 9.4 1 11 2.6 7.6 6 11 9.4 9.4 11 6 7.6 2.6 11 1 9.4 4.4 6 1 2.6z"/>', tridown: '<path d="M6 10.8 1 1.6h10z"/>', cross: '<path d="M4.5 1h3v3.5H11v3H7.5V11h-3V7.5H1v-3h3.5z"/>',
  spark: '<path d="M6 .6 7.6 4.3l4 .4-3 2.7.9 3.9L6 9.2l-3.5 2.1.9-3.9-3-2.7 4-.4z"/>', hex: '<path d="M3.4 1.4h5.2L11.2 6 8.6 10.6H3.4L.8 6z"/>',
  home5: '<path d="M6 .8 11 5v6H1V5z"/>', bowtie: '<path d="M1 1.5 6 5l5-3.5v9L6 7l-5 3.5z"/>',
};
const markerSvg = (name) => { const [shape, fill] = String(name).split("-"); return `<svg class="vis-marker${fill ? " is-hollow" : ""}${fill === "h" ? " is-half" : ""}" viewBox="0 0 12 12" aria-hidden="true" focusable="false">${SHAPES[shape] || SHAPES.disc}</svg>`; };

// folds: the page's opened parts (folds.js). canEdit(): whether this person may edit the questions.
// isOwner() -> promise: whether they are the account owner, who alone confirms a waiting question.
export function mountVisibilitySection({ db, $, steady, folds, canEdit, isOwner = async () => false }) {
  let owner = false;
  let questions = [], checks = [], loaded = { q: false, c: false };
  let unsubs = [], bound = false;
  let industry = "";
  const GOOGLE = `${ANSWER_SURFACE}|${DEFAULT_ROUTE}`;
  let engine = GOOGLE; // the AI engine the detail shows, and how it was read
  // The selected category (a focus group), the page filter it last followed, and whether a tab route
  // in the URL still has to scroll the section into view once the data is there.
  let tab = VIS_FOCUS_GROUPS[0], lastFilter = null, scrollPending = false;
  let menu = null; // question id whose "⋯" menu is open
  let editing = null; // {id|null}
  // Search and AI work: "loading", "ok", or "unavailable" (only admins read every ticket).
  let work = [], workState = "loading";
  // What the page shows, worked out once per change of the stored questions and results.
  let view = null;
  const pinned = {}; // chart -> the line a tapped legend item keeps highlighted
  let grid = null, gridLoading = null, show = "", filterBtns = [], syncing = false;
  const QUESTIONS = "vis-questions"; // the fold holding the grid and the detail
  let allSectors = false; // the grid, once loaded, starts on every category
  let panelId = "", panelHtml = "", opener = null;
  const me = () => { try { const u = getAuth().currentUser; return String((u && u.email) || "").toLowerCase(); } catch { return ""; } };

  function start() {
    if (unsubs.length) return;
    isOwner().then((v) => { owner = v; }, () => {});
    unsubs.push(onSnapshot(collection(db, "visibilityQuestions"), (snap) => { questions = snap.docs.map((d) => normaliseQuestion(d.id, d.data())); loaded.q = true; view = null; liveDraw(); },
      (err) => console.warn("backlog-tracker: visibility questions", err)));
    unsubs.push(onSnapshot(collection(db, "visibilityChecks"), (snap) => { checks = snap.docs.map((d) => normaliseCheck(d.id, d.data())); loaded.c = true; view = null; liveDraw(); },
      (err) => console.warn("backlog-tracker: visibility checks", err)));
    if (document.documentElement.dataset.consoleRole !== "admin") { workState = "unavailable"; return; }
    // The work list's queries (WORK_QUERIES, shared with the MCP tools and the automation);
    // firestore.rules lets an admin read every ticket.
    const queries = WORK_QUERIES.map((filters) => query(collection(db, "backlogItems"), ...filters.map((f) => where(...f))));
    const sets = queries.map(() => []);
    queries.forEach((q, i) => {
      unsubs.push(onSnapshot(q, (snap) => {
        sets[i] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const byId = new Map(sets.flat().map((x) => [x.id, x]));
        work = workFromItems([...byId.values()]);
        workState = "ok";
        liveDraw();
      }, (err) => { console.warn("backlog-tracker: visibility work", err); workState = "unavailable"; liveDraw(); }));
    });
  }
  function stop() { unsubs.forEach((u) => u()); unsubs = []; closeMenu(); closeForm(); closePanel(false); }
  function model() {
    if (!view) {
      const industries = buildVisibility(questions, checks, "").industries;
      view = { industries, colours: vendorColours(checks), rows: gridRows(industries), vendors: gridVendors(industries) };
    }
    return view;
  }
  const lookOf = (key) => model().colours.get(key) || null;
  // A vendor's colour and marker. Any vendor without one of its own (Criteo among them) has a small neutral dot.
  function markOf(key) {
    const c = lookOf(key);
    return c ? `<span class="vis-c vis-key" data-vis-colour="${esc(key)}" style="--vc:${c.colour}">${markerSvg(c.marker)}</span>` : `<span class="vis-key vis-key-none" aria-hidden="true"></span>`;
  }

  // ── The question form (add / edit) ───────────────────────────────────────
  function openForm(id) {
    closeMenu();
    const q = id ? questions.find((x) => x.id === id) : null;
    editing = { id: q ? q.id : null };
    const sel = $("funnel-vis-form-industry");
    // The focus groups only (CmyZ9LwO1iig8O16FmhS); a question of another group keeps its own.
    const groups = q && !isFocusGroup(q.industry) ? VIS_FOCUS_GROUPS.concat([q.industry]) : VIS_FOCUS_GROUPS;
    sel.innerHTML = groups.map((s) => `<option value="${esc(s)}">${esc(industryLabel(s))}</option>`).join("");
    sel.value = q ? q.industry : tab;
    $("funnel-vis-form-text").value = q ? q.text : "";
    $("funnel-vis-form-location").value = q && q.location ? q.location : "";
    $("funnel-vis-form-title").textContent = q ? "Edit question" : "Add question";
    $("funnel-vis-form-error").textContent = "";
    $("funnel-vis-form").hidden = false;
    $("funnel-vis-form-text").focus();
  }
  function closeForm(focusBack) {
    const f = $("funnel-vis-form");
    if (!f || f.hidden) { editing = null; return; }
    f.hidden = true;
    editing = null;
    if (focusBack) { const b = $("funnel-vis-add"); if (b) b.focus(); }
  }
  async function saveForm() {
    if (!editing) return;
    const r = questionFromInput({ industry: $("funnel-vis-form-industry").value, text: $("funnel-vis-form-text").value, location: $("funnel-vis-form-location").value });
    if (r.errors.length) { $("funnel-vis-form-error").textContent = r.errors.join(" "); return; }
    const twin = sameQuestion(questions, r.fields, editing.id || "");
    if (twin) { $("funnel-vis-form-error").textContent = `Already a question in this category${twin.confirm ? ", waiting to be confirmed" : twin.active ? "" : ", inactive"}.`; return; }
    // A question naming one of the category's vendors waits for the account owner, unless the owner writes it.
    const before = editing.id ? questions.find((q) => q.id === editing.id) : null;
    const same = Boolean(before) && before.text === r.fields.text && before.industry === r.fields.industry;
    const hold = !owner && !same ? confirmReasonFor(r.fields.industry, r.fields.text) : "";
    const held = hold ? { active: false, confirm: hold } : {};
    const save = $("funnel-vis-form-save");
    save.disabled = true;
    try {
      if (editing.id) {
        await updateDoc(doc(db, "visibilityQuestions", editing.id), { industry: r.fields.industry, text: r.fields.text, location: r.fields.location, ...held, updatedAt: serverTimestamp(), updatedByEmail: me() });
      } else {
        const order = 1 + Math.max(0, ...questions.filter((q) => q.industry === r.fields.industry && q.order < 999).map((q) => q.order));
        await addDoc(collection(db, "visibilityQuestions"), { industry: r.fields.industry, text: r.fields.text, location: r.fields.location, active: true, order, ...held, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdByEmail: me(), updatedByEmail: me() });
      }
      closeForm(true);
    } catch (err) {
      $("funnel-vis-form-error").textContent = `Not saved: ${err && err.message ? err.message : err}`;
    } finally { save.disabled = false; }
  }
  async function setActive(id, active) {
    closeMenu();
    try { await updateDoc(doc(db, "visibilityQuestions", id), { active, updatedAt: serverTimestamp(), updatedByEmail: me() }); } catch (err) { console.warn("backlog-tracker: visibility question", err); }
  }

  // The owner's decision on a waiting question: checked from the next run on, or kept inactive.
  async function decide(id, active) {
    closeMenu();
    try { await updateDoc(doc(db, "visibilityQuestions", id), { active, confirm: null, updatedAt: serverTimestamp(), updatedByEmail: me() }); } catch (err) { console.warn("backlog-tracker: visibility question", err); }
  }

  // ── The per-question "⋯" menu ────────────────────────────────────────────
  function closeMenu(focusBack = false) {
    const pop = $("funnel-vis-pop");
    if (!pop || pop.hidden) { menu = null; return; }
    pop.hidden = true;
    const btn = menu ? $("funnel-vis").querySelector(`[data-vis-menu="${CSS.escape(menu)}"]`) : null;
    if (btn) { btn.setAttribute("aria-expanded", "false"); if (focusBack) btn.focus(); }
    menu = null;
  }
  function openMenu(btn) {
    const id = btn.dataset.visMenu;
    if (menu === id) { closeMenu(); return; }
    closeMenu();
    const q = questions.find((x) => x.id === id);
    if (!q) return;
    const pop = $("funnel-vis-pop");
    const item = (act, icon, label) => `<button type="button" role="menuitem" class="funnel-ind-item" data-vis-act="${act}" data-vis-id="${esc(id)}"><span class="material-symbols-outlined" aria-hidden="true">${icon}</span><span>${label}</span></button>`;
    pop.innerHTML = item("edit", "edit", "Edit question") + (q.confirm ? (owner ? item("confirm", "check_circle", "Confirm question") + item("decline", "visibility_off", "Keep inactive") : "") : q.active ? item("deactivate", "visibility_off", "Deactivate") : item("activate", "visibility", "Reactivate"));
    pop.setAttribute("aria-label", "Question actions");
    const sec = $("funnel-vis").getBoundingClientRect(), b = btn.getBoundingClientRect();
    pop.style.top = `${Math.round(b.bottom - sec.top + 4)}px`;
    pop.style.right = `${Math.max(0, Math.round(sec.right - b.right))}px`;
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    menu = id;
    const first = pop.querySelector("[role=menuitem]");
    if (first) first.focus();
  }

  function bind() {
    if (bound) return;
    bound = true;
    const root = $("funnel-vis");
    folds.onClick(root, () => { closeMenu(); draw(); });
    root.addEventListener("click", (ev) => {
      const t = ev.target;
      if (t.closest("#funnel-vis-add")) { openForm(null); return; }
      if (t.closest("#funnel-vis-form-cancel")) { closeForm(true); return; }
      const more = t.closest("[data-vis-menu]");
      if (more) { openMenu(more); return; }
      const act = t.closest("[data-vis-act]");
      if (act) {
        const id = act.dataset.visId;
        if (act.dataset.visAct === "edit") openForm(id);
        else if (act.dataset.visAct === "confirm" || act.dataset.visAct === "decline") decide(id, act.dataset.visAct === "confirm");
        else setActive(id, act.dataset.visAct === "activate");
        return;
      }
      const tb = t.closest("[data-vis-tab]");
      if (tb) { selectTab(tb.dataset.visTab, true); return; }
      const openQ = t.closest("[data-vis-open]");
      if (openQ) { openPanel(openQ.dataset.visOpen, openQ); return; }
      const chip = t.closest("[data-vis-show]");
      if (chip) { setShow(show === chip.dataset.visShow ? "" : chip.dataset.visShow); return; }
      if (t.closest("#funnel-vis-clear")) { clearFilters(); return; }
      // The number of questions never checked: the grid, of every category, showing just those.
      if (t.closest("[data-vis-unchecked]")) {
        if (!folds.isOpen(QUESTIONS)) { folds.toggle(QUESTIONS); draw(); }
        if (grid) grid.setFilterModel(null); else allSectors = true;
        setShow("unchecked");
        const target = $("funnel-vis-questions");
        target.setAttribute("tabindex", "-1");
        target.scrollIntoView({ block: "start", behavior: "smooth" });
        target.focus({ preventScroll: true });
        return;
      }
      const eng = t.closest("[data-vis-engine]");
      if (eng) {
        engine = eng.dataset.visEngine;
        draw();
        const b = root.querySelector(`[data-vis-engine="${CSS.escape(engine)}"]`);
        if (b) b.focus({ preventScroll: true });
        return;
      }
      const leg = t.closest("[data-vis-line]");
      if (leg) {
        const chart = leg.closest("[data-vis-chart]"), k = leg.dataset.visLine;
        pinned[chart.dataset.visChart] = pinned[chart.dataset.visChart] === k ? "" : k;
        highlight(chart);
      }
    });
    // Pointing at a legend item, a line's label or a marker brings that line forward; a tap keeps it.
    const point = (ev) => {
      const chart = ev.target.closest && ev.target.closest("[data-vis-chart]");
      if (!chart) return;
      const on = ev.target.closest("[data-vis-line], [data-line]");
      highlight(chart, on ? on.dataset.visLine || on.dataset.line : "");
    };
    root.addEventListener("pointerover", (ev) => { if (ev.pointerType !== "touch") point(ev); });
    root.addEventListener("focusin", point);
    root.addEventListener("pointerout", (ev) => { const chart = ev.target.closest("[data-vis-chart]"); if (chart && !chart.contains(ev.relatedTarget)) highlight(chart); });
    root.addEventListener("keydown", (ev) => {
      const tb = ev.target && ev.target.closest && ev.target.closest("[data-vis-tab]");
      if (!tb || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) return;
      ev.preventDefault();
      const i = VIS_FOCUS_GROUPS.indexOf(tb.dataset.visTab), n = VIS_FOCUS_GROUPS.length;
      const j = ev.key === "Home" ? 0 : ev.key === "End" ? n - 1 : (i + (ev.key === "ArrowRight" ? 1 : n - 1)) % n;
      selectTab(VIS_FOCUS_GROUPS[j], true);
    });
    // A pasted or typed tab link while the page is open.
    window.addEventListener("hashchange", () => {
      if ($("funnel-page").hidden) return;
      const h = visTabFromHash(window.location.hash);
      if (h && h !== tab) selectTab(h, false);
    });
    $("funnel-vis-form").addEventListener("submit", (ev) => { ev.preventDefault(); saveForm(); });
    $("funnel-vis-pop").addEventListener("keydown", (ev) => {
      const items = [...$("funnel-vis-pop").querySelectorAll("[role=menuitem]")];
      const i = items.indexOf(document.activeElement);
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); const n = items.length; items[(i + (ev.key === "ArrowDown" ? 1 : n - 1)) % n].focus(); }
      else if (ev.key === "Tab") closeMenu();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape" || $("funnel-page").hidden) return;
      if (!$("vis-drawer-backdrop").hidden) return; // the side panel's own Escape
      if (!$("funnel-vis-pop").hidden) closeMenu(true);
      else if (!$("funnel-vis-form").hidden) closeForm(true);
    });
    document.addEventListener("click", (ev) => {
      if ($("funnel-page").hidden || !ev.target || !ev.target.closest) return;
      if (!$("funnel-vis-pop").hidden && !ev.target.closest("#funnel-vis-pop") && !ev.target.closest("[data-vis-menu]")) closeMenu();
    });
    const back = $("vis-drawer-backdrop");
    $("vis-drawer-close").addEventListener("click", () => closePanel());
    back.addEventListener("click", (ev) => { if (ev.target === back) closePanel(); });
    back.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") { ev.stopPropagation(); closePanel(); return; }
      if (ev.key !== "Tab") return; // keep focus inside the panel
      const f = [...$("vis-drawer").querySelectorAll("button, a[href], [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
      else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
    });
  }

  // ── The charts ───────────────────────────────────────────────────────────
  // A delta in points, coloured up or down ("–" with nothing to compare against).
  // In the scorecard's narrow tiles the colour and the sign carry the direction, without the arrow.
  function deltaHtml(c, title, attr) {
    if (c == null) return `<span class="funnel-delta" ${attr} title="${esc(title)}">–</span>`;
    return `<span class="funnel-delta ${c > 0 ? "up" : c < 0 ? "down" : ""}" ${attr} title="${esc(title)}">${esc(fmtPoints(c))}</span>`;
  }
  // Lines over a time axis, 0 to 100%, one per series: {key, name, colour, marker, dash?, width?,
  // points: [{date, value, title}], line?: [{date, value}] (the points themselves without it)}, drawn in order (the first one last, on top). HTML around a
  // stretched SVG, so text and markers keep their size on a phone. Each line has its marker, its
  // name at its end and a legend item; lines on the same spot have their markers side by side.
  // under: SVG drawn behind the lines, given the axis.
  function plotHtml({ id, label, series, dates, axisLabel, under = () => "", over = () => "", legendMore = "" }) {
    const axis = timeAxis(dates, 100);
    const at = samePoints(series), one = axis.from === axis.to;
    const last = series.map((s) => { const p = (s.line || s.points).filter((x) => x.value != null).pop(); return { key: s.key, last: p ? p.value : null }; });
    const ends = endLabels(last, PLOT_H, LABEL_GAP);
    const style = (s) => `style="--vc:${s.colour}"`;
    const legend = `<ul class="funnel-ai-legend vis-legend" aria-label="Lines">${series.map((s) => `<li data-vis-vendor-line="${esc(s.key)}"><button type="button" class="vis-leg vis-c" data-vis-line="${esc(s.key)}" aria-pressed="false" ${style(s)}>${markerSvg(s.marker)}<span>${esc(s.name)}</span></button>${s.pill || ""}</li>`).join("")}${legendMore}</ul>`;
    const lines = series.slice().reverse().map((s) => seriesLines(s.line || s.points, axis.x, 100).map((p) => `<polyline class="vis-c" data-line="${esc(s.key)}" points="${p}" ${style(s)}${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}/>`).join("")).join("");
    const marks = series.slice().reverse().map((s) => s.points.filter((p) => p.value != null).map((p) => {
      const same = at.get(`${p.date}|${p.value}`), i = same.indexOf(s.key), n = same.length;
      // Side by side: centred on the point, or inwards at either end of the axis.
      const step = one || (p.date !== axis.from && p.date !== axis.to) ? i - (n - 1) / 2 : p.date === axis.from ? i : -i;
      return `<span class="vis-dot vis-c" data-line="${esc(s.key)}" data-vis-run="${esc(p.date)}" title="${esc(p.title)}" style="--vc:${s.colour};--n:${step};left:${axis.x(p.date)}%;top:${100 - p.value}%">${markerSvg(s.marker)}</span>`;
    }).join("")).join("");
    const names = series.map((s) => { const e = ends.get(s.key); return e ? `<span class="vis-end" data-line="${esc(s.key)}" style="top:${e.top.toFixed(1)}px">${esc(s.short || s.name)}</span>` : ""; }).join("");
    const ties = series.map((s) => { const e = ends.get(s.key); return e ? `<line class="vis-c" data-line="${esc(s.key)}" x1="0" y1="${e.y.toFixed(1)}" x2="16" y2="${e.top.toFixed(1)}" ${style(s)}/>` : ""; }).join("");
    const dense = new Set(series.flatMap((s) => s.points.map((p) => p.date))).size >= DENSE_RUNS;
    return `<div class="vis-chart${dense ? " is-dense" : ""}" data-vis-chart="${esc(id)}">${legend}<div class="vis-plot-row">`
      + `<div class="vis-scale" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>`
      + `<div class="vis-plot" role="img" aria-label="${esc(label)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false"><line class="vis-rule" x1="0" y1="0" x2="100" y2="0"/><line class="vis-rule" x1="0" y1="50" x2="100" y2="50"/><line class="vis-rule" x1="0" y1="100" x2="100" y2="100"/>${under(axis)}${lines}</svg>${over(axis)}${marks}</div>`
      + `<svg class="vis-ties" width="16" height="${PLOT_H}" viewBox="0 0 16 ${PLOT_H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${ties}</svg><div class="vis-ends" aria-hidden="true">${names}</div></div>`
      + `<div class="funnel-ai-axis vis-axis${one ? " is-one" : ""}" aria-hidden="true"><span>${esc(axisLabel || fmtDate(axis.from))}</span>${one ? "" : `<span>${esc(fmtDate(axis.to))}</span>`}</div></div>`;
  }
  // Bring one line forward (key), or go back to the one a tap has kept, or none.
  function highlight(chart, key = "") {
    const keep = pinned[chart.dataset.visChart] || "", on = key || keep;
    chart.classList.toggle("has-on", !!on);
    chart.querySelectorAll("[data-line]").forEach((x) => x.classList.toggle("is-on", x.dataset.line === on));
    chart.querySelectorAll("[data-vis-line]").forEach((x) => { x.classList.toggle("is-on", x.dataset.visLine === on); x.setAttribute("aria-pressed", String(x.dataset.visLine === keep)); });
  }

  // ── The summary ──────────────────────────────────────────────────────────
  function statusHtml(st) {
    if (!st.date) return `<div class="vis-status"><span class="vis-none">Not checked yet</span></div>`;
    const ago = (days) => (days > 0 ? `${plural(days, "day")} ago` : "Today");
    const each = st.groups.map((g) => `${g.name}: ${g.date ? fmtDate(g.date) : "never"}, ${g.unchecked} not checked`).join(". ");
    return `<div class="vis-status" data-vis-status="${st.stale ? "stale" : "ok"}">`
      + (st.stale ? `<span class="vis-warn" role="status" data-vis-stale>${icon("warning")}<span>Last check ${esc(fmtDate(st.date))}, ${esc(ago(st.days))}</span></span>` : `<span data-vis-last-check title="${esc(ago(st.days))}">Last check ${esc(fmtDate(st.date))}</span>`)
      + st.behind.map((g) => `<span class="vis-warn" data-vis-stale="${esc(g.slug)}">${icon("warning")}<span>${esc(`${g.name} last checked ${fmtDate(g.date)}`)}</span></span>`).join("")
      + (st.unchecked ? `<button type="button" class="vis-tile-link" data-vis-unchecked>${esc(`${plural(st.unchecked, "question")} never checked`)}</button>` : `<span data-vis-unchecked-none>Every question checked</span>`)
      + tip(`${each}. Checked means on Google; other AI engines do not count. The warning shows when a check is more than ${STALE_DAYS} days old.`) + `</div>`;
  }
  // One card per category, and its tab: PH's share of AI answers, the leader's, the gap and which way it is moving.
  function cardHtml(g) {
    const on = g.slug === tab, t = g.targetToBeat;
    const moved = t ? gapTrend(t.gap, t.previousGap) : "", side = t ? trendSide(t.gap, t.previousGap) : 0;
    const lead = !t ? "" : !t.leaders.length ? "No competitor named" : t.leaders.length > 2 ? `${t.leaders[0].name} and ${t.leaders.length - 1} more` : vendorNames(t.leaders);
    const row = (key, name, x, cls) => `<span class="vis-card-row ${cls}" data-vis-card-row="${cls}"><span class="vis-card-name">${key ? markOf(key) : ""}<span>${esc(name)}</span></span><b>${esc(fmtShare(x.share))}</b><span class="vis-of">${esc(nOf(x))}</span></span>`;
    const body = t
      ? row(PH.key, PH.name, t.ph, "ph") + row(t.leaders.length ? t.leaders[0].key : "", lead, t.leader, "leader")
        + `<span class="vis-card-foot"><span data-vis-card-gap>${esc(gapText(t.gap))}</span>${moved ? `<span class="funnel-delta ${side > 0 ? "up" : side < 0 ? "down" : ""}" data-vis-card-trend title="${esc(`A week earlier: ${gapText(t.previousGap)}`)}">${esc(moved)}</span>` : ""}`
        + (t.provisional ? `<span class="vis-pill" data-vis-target-provisional title="${esc(`Answers to ${plural(t.questions, "question")} so far; ${TOP_RULE.minQuestions} are needed to rank vendors`)}">Provisional</span>` : "") + `</span>`
      : `<span class="vis-none">Not checked yet</span>`;
    const said = t ? ` title="${esc(`${t.leaders.length ? `${vendorNames(t.leaders)}: ${nOf(t.leader)} AI answers` : "No competitor named"}. ${t.runs.length > 1 ? `${t.runs.length} runs, ${fmtDate(t.runs[0])} to ${fmtDate(t.runs[t.runs.length - 1])}` : `1 run, ${fmtDate(t.runs[0])}`}.`)}"` : "";
    return `<button type="button" role="tab" class="funnel-card vis-card" id="funnel-vis-tab-${esc(g.slug)}" data-vis-tab="${esc(g.slug)}" aria-selected="${on}" aria-controls="funnel-vis-panel" tabindex="${on ? "0" : "-1"}"${said}><span class="vis-card-title">${esc(g.name)}</span><span class="vis-of" data-vis-card-count>${esc(plural(g.activeQuestions, "question"))}</span>${body}</button>`;
  }
  function barsHtml(g) {
    const bars = rankedBars(g);
    if (!bars.length) return `<span class="vis-none">Not checked yet</span>`;
    const max = Math.max(...bars.map((b) => b.share), 1);
    return `<ol class="vis-bars" aria-labelledby="funnel-vis-rank-title">${bars.map((b) => `<li class="vis-bar${b.key === PH.key ? " is-ph" : ""}" data-vis-bar="${esc(b.key)}"><span class="vis-bar-name">${markOf(b.key)}<span>${esc(b.name)}</span></span>`
      + `<span class="vis-bar-track" aria-hidden="true"><span class="vis-c" style="--vc:${(lookOf(b.key) || { colour: "#8e8e93" }).colour};width:${((b.share / max) * 100).toFixed(1)}%"></span></span><b>${esc(fmtShare(b.share))}</b><span class="vis-of">${esc(nOf(b))}</span></li>`).join("")}</ol>`;
  }
  function fixHtml(g) {
    const list = g.targetQuestions.slice(0, 3);
    if (!list.length) return `<span class="vis-none" data-vis-fix-none>${g.targetToBeat ? "None" : "Not checked yet"}</span>`;
    return `<ol class="vis-fix">${list.map((q) => { const named = q.leaders.length ? q.leaders : q.competitors; return `<li><button type="button" data-vis-open="${esc(q.id)}" data-vis-fix aria-haspopup="dialog"><span class="vis-fix-text">${esc(q.text)}</span><span class="vis-of">${esc(`${vendorNames(named.map((name) => ({ name })))} named`)}</span></button></li>`; }).join("")}</ol>`;
  }
  function summaryHtml(v, cur) {
    return statusHtml(checkStatus(v.industries))
      + `<div class="vis-cards" role="tablist" aria-label="Categories">${v.industries.map(cardHtml).join("")}</div>`
      + `<div class="vis-panel" id="funnel-vis-panel" role="tabpanel" aria-labelledby="funnel-vis-tab-${esc(cur.slug)}"><div class="vis-two" data-vis-ind="${esc(cur.slug)}">`
      + `<div class="vis-part"><div class="vis-part-head"><h4 id="funnel-vis-rank-title">Share of AI answers</h4>${tip(`${WINDOW_HELP}: the share of AI answers in ${cur.name} naming Personalisation Hub and each of the vendors named most.`)}</div>${barsHtml(cur)}</div>`
      + `<div class="vis-part"><div class="vis-part-head"><h4>Fix next</h4>${tip(FIX_HELP)}</div>${fixHtml(cur)}</div></div></div>`;
  }

  // ── The grid ─────────────────────────────────────────────────────────────
  const confirmText = (r) => `${CONFIRM_REASONS[r.confirm]}: not checked until the account owner confirms it`;
  const scoreText = (s) => `${s.named ? "Named" : "Not named"}, ${s.sources ? (s.cited ? "website cited" : "website not cited") : "no cited websites recorded"}`;
  function columns() {
    const muted = (t) => el("span", "qb-none", t);
    const list = (values, extra = {}) => ({ filter: ListFilter, filterParams: { values, ...extra } });
    const head = (help) => ({ headerComponent: HelpHeader, headerComponentParams: { help } });
    const plain = (help, mark) => ({ filter: false, headerComponent: PlainHeader, headerComponentParams: { help, mark } });
    const question = (p) => {
      const b = el("button", "qb-open"); b.type = "button"; b.dataset.visOpen = p.data.id; b.dataset.visQuestion = p.data.id; b.setAttribute("aria-haspopup", "dialog");
      const text = el("span", "qb-open-text", p.data.question);
      if (p.data.location) { const l = el("span", "vis-pill", p.data.location); l.dataset.visLocation = p.data.location; l.title = `Searched from ${p.data.location}`; text.append(l); }
      if (p.data.confirm) { const w = el("span", "vis-pill", "To confirm"); w.dataset.visConfirm = p.data.confirm; w.title = confirmText(p.data); text.append(w); }
      b.append(text);
      return b;
    };
    const winner = (p) => {
      if (!p.data.winners.length) return muted(p.value);
      const w = el("span", "vis-win"); w.innerHTML = p.data.winners.slice(0, 3).map((k) => markOf(k.key)).join("") + `<span class="qb-line">${esc(p.value)}</span>`;
      return w;
    };
    const result = (p) => { const w = el("span", "qb-two"), s = el("span", p.data.scores && !p.data.notShown ? "qb-line vis-ph" : "qb-line qb-none", p.data.ph); s.dataset.visPh = p.data.phState; w.append(s); if (p.data.rank) w.append(el("span", "qb-under", p.data.rank)); return w; };
    const score = (k) => (p) => {
      if (!p.data.tracked.includes(k.key)) return muted("–");
      if (!p.data.scores) return muted(p.data.none);
      const w = el("span", `vis-score${p.value ? "" : " is-zero"}`); w.innerHTML = `${p.value ? markOf(k.key) : ""}<b>${p.value}</b>`;
      return w;
    };
    const trend = (p) => {
      if (!p.data.trend) return muted("–");
      const side = trendSide(p.data.gap, p.data.previousGap);
      return el("span", `funnel-delta ${side > 0 ? "up" : side < 0 ? "down" : ""}`.trim(), p.data.trend);
    };
    const manage = (p) => {
      if (!questions.some((q) => q.id === p.data.id)) return "";
      const b = el("button", "qb-more"); b.type = "button"; b.dataset.visMenu = p.data.id;
      b.setAttribute("aria-label", `Actions for ${p.data.question}`); b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-controls", "funnel-vis-pop");
      b.innerHTML = icon("more_horiz");
      return b;
    };
    const winners = () => [[PH.key, PH.name], ...model().vendors.map((k) => [k.key, k.name]), [NOBODY, "No one named"], ["not-shown", NOT_SHOWN_TEXT], ["unchecked", NOT_CHECKED]];
    const { vendors } = model();
    return [
      { colId: "question", field: "question", headerName: "Question", cellRenderer: question, ...head() },
      { colId: "sector", field: "industry", headerName: "Sector", width: 200, valueFormatter: (p) => industryLabel(p.value), tooltipValueGetter: (p) => p.data.sector, ...list(() => VIS_FOCUS_GROUPS.map((s) => [s, industryLabel(s)])), ...head() },
      { colId: "winner", field: "winner", headerName: "Who is winning", width: 178, cellRenderer: winner, tooltipValueGetter: (p) => p.value, ...list(winners, { keys: (r) => (r.winners.length ? r.winners.map((k) => k.key) : [r.scores ? NOBODY : r.notShown ? "not-shown" : "unchecked"]) }), ...head() },
      { colId: "ph", headerName: "PH result", width: 172, valueGetter: (p) => phSort(p.data), comparator: nullsLast, cellRenderer: result, tooltipValueGetter: (p) => [p.data.ph, p.data.rank].filter(Boolean).join(" · "), ...plain("Personalisation Hub in the question's latest results: named and cited by AI answers, and personalisationhub.com's place in the first two pages of search.", () => markOf(PH.key)) },
      ...vendors.map((k) => ({
        colId: `v-${k.key}`, headerName: k.name, width: Math.max(108, 62 + Math.round(k.name.length * 6.8)), valueGetter: (p) => (p.data.scores && p.data.tracked.includes(k.key) ? p.data.scores[k.key].score : null), comparator: nullsLast, cellRenderer: score(k),
        tooltipValueGetter: (p) => (p.data.scores && p.data.tracked.includes(k.key) ? `${k.name}, ${fmtDate(p.data.answerDate)}: ${scoreText(p.data.scores[k.key])}` : ""),
        ...plain("", () => markOf(k.key)),
      })),
      { colId: "trend", headerName: "Trend", width: 130, valueGetter: (p) => (p.data.trend ? p.data.previousGap - p.data.gap : null), comparator: nullsLast, cellRenderer: trend, ...plain(TREND_HELP) },
      { colId: "checked", headerName: "Last checked", width: 140, valueGetter: (p) => p.data.lastChecked || null, comparator: nullsLast, cellRenderer: (p) => (p.value ? el("span", "qb-line", fmtDate(p.value)) : muted(NOT_CHECKED)), ...plain() },
      { colId: "actions", headerName: "", width: 52, pinned: "right", sortable: false, resizable: false, suppressMovable: true, filter: false, cellRenderer: manage, cellClass: "qb-actions-cell" },
    ];
  }
  const phone = window.matchMedia("(max-width: 640px)");
  const sectors = () => { const m = grid ? (grid.getFilterModel() || {}).sector : null; return m && m.values.length ? m.values : VIS_FOCUS_GROUPS; };
  // The competitors of the sectors shown, and the Sector column only when more than one is; the
  // question always in view while the scores scroll sideways.
  function fit() {
    const on = sectors(), { vendors } = model();
    const shown = vendors.filter((k) => k.groups.some((g) => on.includes(g))).map((k) => `v-${k.key}`);
    grid.setColumnsVisible(vendors.map((k) => `v-${k.key}`).filter((id) => !shown.includes(id)), false);
    grid.setColumnsVisible(shown, true);
    grid.setColumnsVisible(["sector"], !phone.matches && on.length > 1);
    grid.setColumnsVisible(["actions"], canEdit());
    grid.applyColumnState({ state: [{ colId: "question", pinned: "left", width: phone.matches ? 168 : 256 }] });
  }
  const passes = (r) => (show === "confirm" ? Boolean(r.confirm) : show === "inactive" ? !r.active && !r.confirm : r.active && (!show || (show === "losing" ? r.losing : !r.lastChecked)));
  function ensureGrid() {
    if (grid || gridLoading) return;
    const host = $("funnel-vis-grid");
    gridLoading = loadAgGrid().then((ag) => {
      gridLoading = null;
      if (!ag) { host.innerHTML = '<span class="vis-none">The grid could not load. Check your connection and reload.</span>'; return; }
      host.innerHTML = "";
      grid = ag.createGrid(host, {
        columnDefs: columns(), rowData: model().rows, getRowId: (p) => p.data.id,
        defaultColDef: { sortable: true, resizable: true, suppressHeaderMenuButton: true, sortingOrder: ["desc", "asc", null] },
        isExternalFilterPresent: () => true, doesExternalFilterPass: (n) => passes(n.data),
        suppressCellFocus: true, suppressColumnVirtualisation: true, tooltipShowDelay: 400, enableCellTextSelection: true,
        headerHeight: 44, getRowHeight: () => (phone.matches ? 72 : 56), domLayout: "autoHeight", alwaysShowHorizontalScroll: true,
        pagination: true, paginationPageSize: 10, paginationPageSizeSelector: phone.matches ? false : [10, 25, 50, 100],
        overlayNoRowsTemplate: '<span class="um-empty">No questions match these filters.</span>',
        // The whole row opens its question; the question's own button does it for the keyboard.
        onCellClicked: (e) => { const t = e.event && e.event.target; if (e.column.getColId() !== "actions" && !(t && t.closest && t.closest("button, a"))) openPanel(e.data.id, host.querySelector(`[data-vis-question="${CSS.escape(e.data.id)}"]`)); },
        onFilterChanged: () => { if (!syncing) { fit(); drawTools(); } }, onModelUpdated: drawCount,
      });
      gridView = view; gridVendorKeys = vendorKeys();
      phone.addEventListener("change", () => { closeMenu(); fit(); grid.resetRowHeights(); });
      // The Sector and Who is winning filters again above the grid: the first has no column while one
      // sector is shown, and a phone shows neither heading at once.
      const box = $("funnel-vis-filters");
      box.innerHTML = "";
      filterBtns = ["sector", "winner"].map((id) => {
        const column = grid.getColumn(id), f = new ListFloatingFilter();
        f.init({ column, allLabel: column.getColDef().headerName, parentFilterInstance: (cb) => { grid.getColumnFilterInstance(id).then((x) => { if (x) cb(x); }); } });
        f.getGui().dataset.visFilter = id;
        box.append(f.getGui());
        return [id, f];
      });
      setSector(allSectors ? "" : tab);
      allSectors = false;
      drawTools();
    });
  }
  // The grid's columns follow the vendors tracked; its rows change only when a result or a question did.
  const vendorKeys = () => model().vendors.map((k) => k.key).join();
  let gridView = null, gridVendorKeys = "";
  function drawGrid() {
    if (!grid) { ensureGrid(); return; }
    model();
    if (gridView === view) return;
    closeMenu();
    if (vendorKeys() !== gridVendorKeys) grid.setGridOption("columnDefs", columns());
    gridView = view; gridVendorKeys = vendorKeys();
    grid.setGridOption("rowData", view.rows);
    grid.refreshCells({ force: true });
    grid.refreshHeader();
    fit();
    drawTools();
  }
  function setSector(slug) {
    if (!grid) return;
    const m = { ...(grid.getFilterModel() || {}) };
    if (slug) m.sector = { values: [slug] }; else delete m.sector;
    syncing = true;
    grid.setFilterModel(Object.keys(m).length ? m : null);
    syncing = false;
    grid.paginationGoToFirstPage();
    fit();
    drawTools();
  }
  function setShow(v) {
    show = v;
    if (grid) { grid.onFilterChanged(); grid.paginationGoToFirstPage(); }
    drawTools();
  }
  function clearFilters() { show = ""; if (grid) { grid.setFilterModel(null); grid.onFilterChanged(); } drawTools(); $("funnel-vis-grid").querySelector("button, input")?.focus({ preventScroll: true }); }
  function drawTools() {
    if (!view) return;
    const on = sectors(), rows = view.rows.filter((r) => on.includes(r.industry));
    const n = { losing: rows.filter((r) => r.active && r.losing).length, unchecked: rows.filter((r) => r.active && !r.lastChecked).length, confirm: rows.filter((r) => r.confirm).length, inactive: rows.filter((r) => !r.active && !r.confirm).length };
    for (const k of SHOW) {
      const b = $("funnel-vis-questions").querySelector(`[data-vis-show="${k}"]`);
      b.setAttribute("aria-pressed", String(show === k));
      b.lastElementChild.textContent = String(n[k]);
      b.hidden = (k === "inactive" || k === "confirm") && !n[k] && show !== k;
    }
    const m = grid ? grid.getFilterModel() || {} : {};
    $("funnel-vis-clear").hidden = !show && !Object.keys(m).length;
    for (const [id, f] of filterBtns) f.paint(m[id] || null);
    drawCount();
  }
  function drawCount() {
    if (!grid || !view) return;
    const total = view.rows.filter((r) => r.active).length, shown = grid.getDisplayedRowCount();
    steady.setHtml($("funnel-vis-count"), shown === total ? `<b>${total}</b> ${total === 1 ? "question" : "questions"}` : `<b>${shown}</b> of ${total}`);
  }

  // ── The side panel: one question ─────────────────────────────────────────
  const part = (label, html, help = "") => `<section class="qb-part"><h3>${esc(label)}${help ? tip(help) : ""}</h3>${html}</section>`;
  const vendorChip = (name) => { const v = vendorOf(name); return `<span class="vis-named" data-vis-named="${esc(name)}">${markOf(v ? v.key : "")}${esc(name)}</span>`; };
  const routePill = (route, model = "") => pill(`data-vis-route="${esc(route)}"`, routeLabel(route), model ? `Model: ${model}` : "");
  const pill = (attr, text, title = "") => `<span class="vis-pill" ${attr}${title ? ` title="${esc(title)}"` : ""}>${esc(text)}</span>`;
  function answerHtml(r) {
    const site = (d) => `<a href="${esc(`https://${d}`)}" target="_blank" rel="noopener">${esc(d)}</a>`;
    const other = !isGoogleRow(r), unsure = other && r.named != null && r.cited == null;
    const rows = [["Vendors named", r.otherVendors.length ? r.otherVendors.map(vendorChip).join("") : `<span class="vis-none">None</span>`], ["Cited sources", [r.citedSources.map(site).join(", "), r.sourceLabels.map((s) => `<span class="vis-pill" data-vis-source-label title="Source name shown without a domain">${esc(s)}</span>`).join("")].filter(Boolean).join(" ") || `<span class="vis-none">None recorded</span>`]];
    return `<div class="vis-answer" data-vis-answer="${esc(r.surface)}"><div class="vis-answer-head"><b>${esc(surfaceLabel(r.surface))}</b>${other ? routePill(r.route, r.model) : ""}<span class="vis-of">${esc(fmtDate(r.runDate))}</span></div><div>${esc(resultText(r))}${unsure ? ", citation not checked" : ""}</div>`
      + rows.map(([k, h]) => `<div class="vis-answer-row"><span class="vis-of">${k}</span><div>${h}</div></div>`).join("") + (r.notes ? `<div class="vis-hist-more">${esc(r.notes)}</div>` : "") + `</div>`;
  }
  function questionHtml(r) {
    const names = new Map(model().vendors.map((k) => [k.key, k.name]));
    const out = [part("Latest answers", r.latest.length ? r.latest.map(answerHtml).join("") : `<span class="vis-none" data-vis-panel-unchecked>${NOT_CHECKED}</span>`)];
    if (r.scores) {
      const list = [PH.key, ...r.tracked].map((k) => ({ k, name: k === PH.key ? PH.name : names.get(k), s: r.scores[k] })).sort((a, b) => b.s.score - a.s.score);
      out.push(part("Scores", `<ul class="vis-scores">${list.map((x) => `<li data-vis-panel-score="${esc(x.k)}">${markOf(x.k)}<span>${esc(x.name)}</span><span class="vis-of">${esc(scoreText(x.s))}</span><b>${x.s.score}</b></li>`).join("")}</ul>`, SCORE_HELP));
    }
    out.push(part("History", r.history.length ? `<ul class="vis-hist" data-vis-history="${esc(r.id)}">${r.history.map((h) => `<li><span class="vis-hist-date">${esc(fmtDate(h.runDate))}</span><span class="vis-hist-surface">${esc(isGoogleRow(h) ? surfaceLabel(h.surface) : `${surfaceLabel(h.surface)} · ${routeLabel(h.route)}`)}</span><b>${esc(resultText(h))}</b>`
      + (h.otherVendors.length ? `<span class="vis-hist-more">Named: ${esc(h.otherVendors.join(", "))}</span>` : "") + (h.citedSources.length || h.sourceLabels.length ? `<span class="vis-hist-more">Cited: ${esc(h.citedSources.concat(h.sourceLabels).join(", "))}</span>` : "") + (h.notes ? tip(h.notes) : "") + `</li>`).join("")}</ul>` : `<span class="vis-none">No runs yet</span>`));
    if (r.source) out.push(part("Source", `<a href="${esc(r.source)}" target="_blank" rel="noopener" data-vis-source>${esc(new URL(r.source).hostname.replace(/^www\./, ""))}</a>`, "A published page that answers this search."));
    return out.join("");
  }
  function openPanel(id, from) {
    closeMenu();
    if ($("vis-drawer-backdrop").hidden) opener = from || document.activeElement;
    panelId = id; panelHtml = "";
    drawPanel();
    $("vis-drawer").scrollTop = 0;
    $("vis-drawer-close").focus();
  }
  function closePanel(focusBack = true) {
    const b = $("vis-drawer-backdrop");
    if (!b || b.hidden) return;
    b.hidden = true;
    const id = panelId, o = opener;
    panelId = ""; opener = null;
    const back = o && o.isConnected ? o : $("funnel-vis").querySelector(`[data-vis-open="${CSS.escape(id)}"]`);
    if (focusBack && back) back.focus({ preventScroll: true });
  }
  function drawPanel() {
    if (!panelId) return;
    const r = model().rows.find((x) => x.id === panelId);
    if (!r) { closePanel(false); return; }
    $("vis-drawer-title").textContent = r.question;
    const pills = pill("data-vis-panel-sector", r.sector) + (r.location ? pill(`data-vis-location="${esc(r.location)}"`, r.location, `Searched from ${r.location}`) : "") + (r.losing ? pill("data-vis-panel-losing", "Losing") : "") + (r.confirm ? pill("data-vis-panel-confirm", "To confirm", confirmText(r)) : r.active ? "" : pill("data-vis-panel-inactive", "Inactive"));
    const html = questionHtml(r);
    if (html + pills !== panelHtml) { $("vis-drawer-pills").innerHTML = pills; $("vis-drawer-body").innerHTML = html; panelHtml = html + pills; }
    $("vis-drawer-backdrop").hidden = false;
  }

  // ── The detail ───────────────────────────────────────────────────────────
  // Vendors that were in the top and no longer are: name and the last run they were in it, every run's count on hover.
  function droppedHtml(v) {
    if (!v.droppedCompetitors.length) return "";
    return `<div class="vis-also" data-vis-dropped><span class="vis-also-label">No longer in the top ${TOP_RULE.top}:</span> `
      + v.droppedCompetitors.map((k) => `<span data-vis-dropped-vendor="${esc(k.key)}" tabindex="0" title="${esc(k.history.map((h) => `${fmtDate(h.runDate)}: ${h.n} of ${h.of}`).join("; "))}">${esc(`${k.name} (${fmtDate(k.until)})`)}</span>`).join(`<span aria-hidden="true"> · </span>`) + `</div>`;
  }
  // Two competitors fit the heading ("PH vs Broadsign and onQ Digital"); more wrap at phone
  // width, so the heading reads "PH vs competitors" and the legend and tooltip name them.
  const h2hTitle = (comps) => (comps.length && comps.length <= 2 ? `PH vs ${competitorNames(comps)}` : "PH vs competitors");
  function alsoNamedHtml(h, also) {
    if (!h.surfaces.length) return "";
    return also.map((k) => {
      const more = alsoNamedAliasText([k]);
      return `<div class="vis-also" data-vis-also="${esc(k.key)}"><span class="vis-also-label">Also named:</span> <span>${esc(k.name)}</span> `
        + h.surfaces.map((c) => `<span data-vis-also-surface="${esc(c.surface)}">${esc(`${alsoNamedCount(c, k.key)} of ${c.answers}`)}${h.surfaces.length > 1 ? ` <span class="vis-also-on">${esc(surfaceLabel(c.surface))}</span>` : ""}</span>`).join(`<span aria-hidden="true"> · </span>`)
        + tip(`${alsoNamedTip(k)}${more ? `. ${more}` : ""}`) + `</div>`;
    }).join("");
  }
  // One engine's figures in the shape the detail draws: its own shares, runs and trend, never another's.
  const engineView = (v) => {
    const e = v.engines.find((x) => x.key === engine) || v.engines[0];
    return { ...v, engine: e, latest: e.latest, runs: e.runs, vendorRuns: e.vendorRuns, droppedCompetitors: e.surface === ANSWER_SURFACE ? v.droppedCompetitors : [] };
  };
  const enginesHtml = (v) => `<div class="vis-engines" role="group" aria-label="AI engine">${engineChoices(v.engines).map((e) => `<button type="button" class="qb-chip" data-vis-engine="${esc(e.key)}" aria-pressed="${e.key === v.engine.key}">${esc(engineTitle(e))}</button>`).join("")}${tip(ENGINE_HELP)}</div>`;
  const enginePill = (v) => pill("data-vis-engine-name", engineTitle(v.engine));
  // Every engine's own trend, one small chart each on the same dates and scale, so they compare without
  // sharing a line. One with no answers says what is missing.
  const ENGINE_METRICS = ["named", "cited"];
  function engineTrendsHtml(v) {
    const dates = v.engines.flatMap((e) => e.runs.filter((r) => ENGINE_METRICS.some((m) => r[m].of > 0)).map((r) => r.date));
    const axis = timeAxis(dates, 100), latestCheck = v.engines[0].latestRun || "";
    const card = (e) => {
      const runs = e.runs.filter((r) => ENGINE_METRICS.some((m) => r[m].of > 0));
      const head = `<div class="vis-eng-head"><h5>${esc(e.name)}</h5>${e.route ? routePill(e.route, e.model) : ""}</div>`;
      if (!runs.length) return `<li class="vis-eng" data-vis-engine-card="${esc(e.key)}">${head}<span class="vis-none" data-vis-engine-note>${esc(e.note || "Not checked yet")}</span></li>`;
      const silent = engineSilentSince(e, latestCheck);
      const figure = (m) => { const x = e.latest[m]; return `<span class="vis-eng-figure vis-c" style="--vc:${PH.colour}" data-vis-engine-figure="${m}">${markerSvg(METRIC_LINES[m].marker)}<span class="vis-eng-name">${m === "named" ? "Named" : "Cited"}</span><b>${esc(fmtShare(x.share))}</b><span class="vis-of">${esc(x.of ? nOf(x) : NOT_CHECKED)}</span></span>`; };
      const said = runs.map((r) => `${fmtDate(r.date)}: ${ENGINE_METRICS.map((m) => `${m} ${fmtShare(r[m].of ? r[m].share : null)}`).join(", ")}`).join("; ");
      const plot = ENGINE_METRICS.map((m) => {
        const points = runs.map((r) => ({ date: r.date, n: r[m].n, of: r[m].of, share: r[m].share }));
        const line = seriesLines(averageLine(points), axis.x, 100).map((p) => `<polyline class="vis-c" points="${p}" style="--vc:${PH.colour}"${METRIC_LINES[m].dash ? ` stroke-dasharray="${METRIC_LINES[m].dash}"` : ""}/>`).join("");
        const marks = points.filter((p) => p.of).map((p) => `<span class="vis-dot vis-c" data-vis-run="${esc(p.date)}" title="${esc(`${m === "named" ? "Named" : "Cited"}, ${fmtDate(p.date)}: ${fmtShare(p.share)} (${nOf(p)} answers)`)}" style="--vc:${PH.colour};--n:0;left:${axis.x(p.date)}%;top:${100 - p.share}%">${markerSvg(METRIC_LINES[m].marker)}</span>`).join("");
        return { line, marks };
      });
      return `<li class="vis-eng" data-vis-engine-card="${esc(e.key)}">${head}${silent ? `<span class="vis-warn" data-vis-engine-silent>${icon("warning")}<span>${esc(`No answers since ${fmtDate(silent)}`)}</span></span>` : ""}<div class="vis-eng-figures">${ENGINE_METRICS.map(figure).join("")}</div>`
        + `<div class="vis-chart vis-mini${runs.length >= DENSE_RUNS ? " is-dense" : ""}"><div class="vis-mini-scale" aria-hidden="true"><span>100%</span><span>0%</span></div><div class="vis-plot" role="img" aria-label="${esc(`${engineTitle(e)} for ${v.name}, by run: ${said}`)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">${[0, 50, 100].map((y) => `<line class="vis-rule" x1="0" y1="${y}" x2="100" y2="${y}"/>`).join("")}${plot.map((p) => p.line).join("")}</svg>${plot.map((p) => p.marks).join("")}</div>`
        + `<div class="vis-mini-axis" aria-hidden="true"><span>${esc(fmtDate(axis.from))}</span>${axis.from === axis.to ? "" : `<span>${esc(fmtDate(axis.to))}</span>`}</div></div></li>`;
    };
    return `<div class="vis-part" data-vis-engine-trends="${esc(v.slug)}"><div class="vis-part-head"><h4 id="funnel-vis-engines-title">Trend by AI engine</h4>${tip(ENGINE_TRENDS_HELP)}</div><ul class="vis-engs" aria-labelledby="funnel-vis-engines-title">${v.engines.map(card).join("")}</ul></div>`;
  }
  // PH vs competitors: per run, the share of AI answers naming Personalisation Hub and each of the
  // category's competitors, the fixed ones and those added from the data (marked "From data").
  function headToHeadHtml(v) {
    const comps = v.competitors, runs = v.vendorRuns;
    const aliases = competitorAliasText(comps.filter((k) => k.source === "fixed").map((k) => VENDORS[k.key]));
    const rule = v.ranking.thin ? `Vendors are added from the data once answers to ${TOP_RULE.minQuestions} questions are recorded.`
      : `From data: in the top ${TOP_RULE.top} by share of AI answers over ${TOP_RULE.days} days, named in at least ${TOP_RULE.minAnswers}.`;
    const info = comps.length
      ? `Per run, the share of AI answers naming Personalisation Hub, and naming ${competitorNames(comps)}.${aliases ? ` ${aliases}` : ""} ${rule} ${LINE_HELP} Tap a name to highlight its line.`
      : "Competitors not set. Per run, the share of AI answers naming Personalisation Hub.";
    let body = `<span class="vis-none">Not checked yet</span>`;
    if (runs.length) {
      // The answers searched for a vendor: every one, but for a vendor tracked after some were recorded.
      const ofAnswers = (r, key) => r[key].of ?? r.answers;
      const series = [PH, ...comps].map((k) => ({
        key: k.key, name: k.name, colour: lookOf(k.key).colour, marker: lookOf(k.key).marker,
        pill: k.source === "data" && k.since ? `<span class="vis-pill" data-vis-from-data title="${esc(`In the top ${TOP_RULE.top} since ${fmtDate(k.since)}`)}">From data</span>` : "",
        points: runs.map((r) => ({ date: r.runDate, value: r[k.key] ? r[k.key].share : null, title: r[k.key] ? `${k.name}, ${fmtDate(r.runDate)}: ${fmtShare(r[k.key].share)} (${r[k.key].n} of ${ofAnswers(r, k.key)} answers${r[k.key].of == null ? "" : " checked"})` : "" })),
        line: averageLine(runs.map((r) => ({ date: r.runDate, n: r[k.key] ? r[k.key].n : 0, of: r[k.key] ? ofAnswers(r, k.key) : 0 }))),
      }));
      const label = `${engineTitle(v.engine)} answers naming ${comps.length ? "each vendor" : "Personalisation Hub"} for ${v.name}, by run: ${runs.map((r) => `${fmtDate(r.runDate)}: ${series.map((l) => `${l.name} ${r[l.key] && r[l.key].of === 0 ? "not checked" : fmtShare(r[l.key] ? r[l.key].share : null)}`).join(", ")}`).join("; ")}`;
      body = plotHtml({ id: "h2h", label, series, dates: runs.map((r) => r.runDate) }) + droppedHtml(v);
    }
    return `<div class="vis-part vis-h2h" data-vis-h2h="${esc(v.slug)}" data-vis-competitors="${comps.length ? "set" : "none"}"><div class="vis-part-head"><h4 id="funnel-vis-h-${esc(v.slug)}"><span data-vis-h2h-title>${esc(h2hTitle(comps))}</span></h4>${tip(info)}${runs.length === 1 ? `<span class="vis-pill" data-vis-baseline-only>Baseline only</span>` : ""}</div>${body}</div>`;
  }
  // The latest run, per surface: PH's named and cited counts, each competitor's, and the also-named line.
  function surfacesHtml(v) {
    const h = v.headToHead, comps = v.competitors;
    if (!h.surfaces.length) return `<span class="vis-none">Not checked yet</span>`;
    const ofChecked = (n, of) => (n == null ? NOT_CHECKED : `${n} of ${of}`);
    return `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-h2h-table" aria-label="${esc(`Latest run, ${fmtDate(h.latestRun)}, per surface`)}"><thead><tr><th scope="col" class="funnel-ind-name-col">${esc(`Latest run · ${fmtDate(h.latestRun)}`)}</th><th scope="col">Answers</th>`
      + `<th scope="col">PH named</th><th scope="col">PH cited</th>` + comps.map((k) => `<th scope="col">${esc(k.name)}</th>`).join("") + `</tr></thead><tbody>`
      + h.surfaces.map((c) => `<tr data-vis-h2h-surface="${esc(c.surface)}"><th scope="row" class="funnel-ind-name-col"${c.route ? ` data-vis-h2h-route="${esc(c.route)}"` : ""}>${esc(surfaceLabel(c.surface))}${c.route ? routePill(c.route) : ""}</th><td>${esc(String(c.answers))}</td>`
        + `<td data-vis-h2h-cell="ph">${esc(ofChecked(c.brandNamed, c.brandChecked))}</td><td data-vis-h2h-cell="ph-cited">${esc(ofChecked(c.brandCited, c.brandCitedChecked))}</td>`
        + comps.map((k) => `<td data-vis-h2h-cell="${esc(k.key)}">${esc(sentence(competitorCountText(c, k.key)))}</td>`).join("") + `</tr>`).join("")
      + `</tbody></table></div>` + alsoNamedHtml(h, alsoNamedFor(v.slug));
  }
  // The latest run's share of each measure, with the change against the baseline and the run before.
  function scorecardHtml(v) {
    const rows = METRICS.map((m) => {
      const d = v.latest[m];
      const baseTitle = d.baselineDate ? `Baseline ${fmtDate(d.baselineDate)}: ${fmtShare(d.baselineShare)}` : NOT_CHECKED;
      const prevTitle = d.prevDate ? `Previous run ${fmtDate(d.prevDate)}: ${fmtShare(d.prevShare)}` : "No previous run to compare with";
      const vsBase = d.share != null && d.baselineChange == null
        ? `<span class="vis-tile-base" data-vis-vs="baseline" title="${esc(baseTitle)}">Baseline</span>`
        : deltaHtml(d.baselineChange, baseTitle, 'data-vis-vs="baseline"');
      const of = d.of ? nOf(d) : "";
      return `<tr data-vis-tile-metric="${m}"><th scope="row">${esc(TILE_LABELS[m])}</th><td class="vis-tile-share" title="${esc(of)}">${esc(fmtShare(d.share))}</td>`
        + `<td class="vis-tile-of">${esc(of || "–")}</td><td>${vsBase}</td><td>${deltaHtml(d.change, prevTitle, 'data-vis-vs="previous"')}</td></tr>`;
    }).join("");
    return `<div class="vis-tile" data-vis-tile="${esc(v.slug)}"><div class="vis-part-head"><h5 id="funnel-vis-score-${esc(v.slug)}">Scorecard</h5>${tip(SCORE_CARD_HELP)}${enginePill(v)}</div>`
      + `<table class="vis-tile-table" aria-labelledby="funnel-vis-score-${esc(v.slug)}"><thead><tr><th scope="col"><span class="funnel-sr">Measure</span></th><th scope="col">Latest</th><th scope="col">Of</th><th scope="col">vs baseline</th><th scope="col">vs previous</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  // The daily trend: Personalisation Hub's three measures over every run from the baseline, with each search and AI work live date marked.
  function trendHtml(v) {
    const runs = v.runs.filter((r) => METRICS.some((m) => r[m].of > 0));
    if (!runs.length) return "";
    const base = runs[0].date;
    const marks = workMarkers(work, v.slug).filter((m) => m.date >= base);
    const series = METRICS.map((m) => ({ key: m, name: TILE_LABELS[m], short: TILE_LABELS[m].replace(" in AI answers", ""), colour: PH.colour, ...METRIC_LINES[m],
      points: runs.map((r) => ({ date: r.date, value: r[m].of > 0 ? r[m].share : null, title: `${TILE_LABELS[m]}, ${fmtDate(r.date)}: ${fmtShare(r[m].share)} (${nOf(r[m])})` })),
      line: averageLine(runs.map((r) => ({ date: r.date, n: r[m].n, of: r[m].of }))) }));
    const label = `Trend for ${v.name} from the baseline, ${fmtDate(base)}: ${runs.map((r) => `${fmtDate(r.date)}: ${METRICS.map((m) => `${TILE_LABELS[m]} ${fmtShare(r[m].of > 0 ? r[m].share : null)}`).join(", ")}`).join("; ")}`
      + (marks.length ? `. Work went live: ${marks.map((m) => `${fmtDate(m.date)} (${m.items.map((i) => i.title).join("; ")})`).join("; ")}` : "");
    const under = (axis) => `<line class="vis-base" data-vis-baseline="${esc(base)}" x1="${axis.x(base)}" y1="0" x2="${axis.x(base)}" y2="100"/>`;
    const over = (axis) => marks.map((m) => `<span class="vis-mark" data-vis-mark="${esc(m.date)}" style="left:${axis.x(m.date)}%" title="${esc(`Went live ${fmtDate(m.date)}: ${m.items.map((i) => i.title).join("; ")}`)}"></span>`).join("");
    const legendMore = `<li><span class="vis-swatch-base" aria-hidden="true"></span><span>Baseline</span></li>${marks.length ? `<li><span class="vis-swatch-mark" aria-hidden="true"></span><span>Work went live</span></li>` : ""}`;
    return `<div class="vis-trend" data-vis-trend="${esc(v.slug)}"><div class="vis-part-head"><h5>Daily trend</h5>${tip("Personalisation Hub's own results, every run from the baseline (the first run), 0 to 100%. Points are single runs; a line is the average of the 7 days up to each. Flags mark search and AI work going live; hover one for the tickets.")}${enginePill(v)}${runs.length === 1 ? `<span class="vis-pill" data-vis-baseline-only>Baseline only</span>` : ""}</div>`
      + plotHtml({ id: "trend", label, series, dates: runs.map((r) => r.date).concat(marks.map((m) => m.date)), axisLabel: `Baseline ${fmtDate(base)}`, under, over, legendMore }) + `</div>`;
  }
  function vendorsHtml(v) {
    const top = v.namedInstead.slice(0, 10);
    const body = top.length
      ? top.map((r) => `<tr data-vis-vendor="${esc(r.vendor)}"><th scope="row" class="funnel-ind-name-col">${esc(r.vendor)}</th><td>${esc(String(r.count))}</td><td>${esc(fmtDate(r.lastSeen))}</td></tr>`).join("")
      : `<tr><td colspan="3" class="vis-none">None recorded</td></tr>`;
    return `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table" aria-label="Named instead"><thead><tr><th scope="col" class="funnel-ind-name-col">Vendor</th><th scope="col">Answers</th><th scope="col">Last named</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }
  // "OptiSigns: <question>" per "Aimed at:" line, a question this page does not hold by its id; "–" with none.
  function aimedHtml(w) {
    if (!w.aimedAt.length) return "–";
    return w.aimedAt.map((a) => {
      const qs = a.questions.map((id) => { const q = questions.find((x) => x.id === id); return q ? q.text : id; }).join(", ");
      return `<span class="vis-aim">${esc([a.competitors.join(", "), qs].filter(Boolean).join(": "))}</span>`;
    }).join("");
  }
  function workHtml(slug) {
    if (workState === "unavailable") return `<span class="vis-none" data-vis-work-state="unavailable">Shown to admins</span>`;
    if (workState === "loading") return "";
    const list = workForGroup(work, slug);
    return list.length
      ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-work-table" aria-label="Search and AI work"><thead><tr><th scope="col" class="funnel-ind-name-col">Ticket</th><th scope="col">Area</th><th scope="col">Aimed at</th><th scope="col">Column</th><th scope="col">Live</th></tr></thead><tbody>`
        + list.map((w) => `<tr data-vis-work-item="${esc(w.id)}"><th scope="row" class="funnel-ind-name-col"><a class="vis-work-link" href="#item-${esc(w.id)}">${esc(w.title)}</a></th>`
          + `<td>${esc(w.groups.length ? w.groups.map(industryLabel).join(", ") : "All")}</td><td class="vis-aims" data-vis-work-aimed>${aimedHtml(w)}</td><td data-vis-work-column>${esc(w.column)}</td><td data-vis-work-live>${esc(w.liveOn ? fmtDate(w.liveOn) : "–")}</td></tr>`).join("")
        + `</tbody></table></div>`
      : `<span class="vis-none" data-vis-work-state="empty">No search and AI work yet</span>`;
  }
  // "Did last week's fixes work": the category's questions a live fix targets, before and after.
  const VERDICT_SIDE = { better: "up", worse: "down", "another-approach": "down" };
  function fixesHtml(v) {
    let body;
    if (workState === "unavailable") body = `<span class="vis-none" data-vis-fixes-state="unavailable">Shown to admins</span>`;
    else if (workState === "loading") body = "";
    else {
      const list = fixResults(questions, checks, work, todaySydney()).filter((r) => r.industry === v.slug);
      const cell = (s) => (s ? `${esc(snapshotText(s).replace(/^./, (c) => c.toUpperCase()))}<span class="vis-aim vis-of">${esc(fmtDate(s.date))}</span>` : "–");
      body = list.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-work-table vis-fixes-table" aria-labelledby="funnel-vis-fixes-title"><thead><tr><th scope="col" class="funnel-ind-name-col">Question</th><th scope="col">Result</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Fix</th></tr></thead><tbody>`
          + list.map((r) => `<tr data-vis-fixed="${esc(r.id)}" data-vis-verdict="${r.verdict}"><th scope="row" class="funnel-ind-name-col"><button type="button" class="vis-work-link vis-fixed-open" data-vis-open="${esc(r.id)}" aria-haspopup="dialog">${esc(r.text)}</button></th>`
            + `<td><span class="funnel-delta ${VERDICT_SIDE[r.verdict] || ""}" data-vis-fixed-verdict>${esc(VERDICTS[r.verdict])}</span>${r.verdict === "waiting" && r.daysLeft ? `<span class="vis-aim vis-of" data-vis-fixed-left>${esc(`${plural(r.daysLeft, "day")} to go`)}</span>` : ""}</td>`
            + `<td class="vis-aims" data-vis-fixed-before>${cell(r.before)}</td><td class="vis-aims" data-vis-fixed-after>${cell(r.after)}${r.latest && !sameSnapshot(r.after, r.latest) ? `<span class="vis-aim">Latest: ${esc(snapshotText(r.latest))}<span class="vis-aim vis-of">${esc(fmtDate(r.latest.date))}</span></span>` : ""}</td>`
            + `<td class="vis-aims"><a class="vis-work-link" href="#item-${esc(r.fix.id)}">${esc(r.fix.title)}</a><span class="vis-aim vis-of">Live ${esc(fmtDate(r.liveOn))}</span>${r.again.map((x) => `<span class="vis-aim" data-vis-fixed-again="${esc(x.id)}">Again: <a class="vis-work-link" href="#item-${esc(x.id)}">${esc(x.title)}</a><span class="vis-aim vis-of">Live ${esc(fmtDate(x.liveOn))}</span></span>`).join("")}</td></tr>`).join("")
          + `</tbody></table></div>`
        : `<span class="vis-none" data-vis-fixes-state="empty">No fix has gone live yet</span>`;
    }
    return `<div class="vis-part" data-vis-fixes="${esc(v.slug)}"><div class="vis-part-head"><h4 id="funnel-vis-fixes-title">Did last week's fixes work</h4>${tip(FIXES_HELP)}</div>${body}</div>`;
  }
  function detailHtml(all) {
    const v = engineView(all);
    return `<div data-vis-detail="${esc(v.slug)}">${fixesHtml(v)}${engineTrendsHtml(v)}${enginesHtml(v)}${headToHeadHtml(v)}<div class="vis-folds">`
      + folds.html("vis-surfaces", "Latest run by surface", surfacesHtml(v), { help: tip("The latest run's answers on each surface: how many named and cited Personalisation Hub, and named each competitor.") })
      + folds.html("vis-scorecard", "Scorecard and daily trend", `<div class="vis-two">${scorecardHtml(v)}${trendHtml(v)}</div>`)
      + folds.html("vis-instead", "Named instead", vendorsHtml(v), { help: tip("Vendors named in AI answers to this area's questions, by how many answers named them, over every run.") })
      + folds.html("vis-work", "Search & AI work", `<div data-vis-work>${workHtml(v.slug)}</div>`, { help: tip(WORK_HELP) }) + `</div></div>`;
  }

  // ── Drawing ──────────────────────────────────────────────────────────────
  // Select a category; from a click or key, also keep it in the URL (replaced, so Back leaves the
  // page) and move focus to it. The questions follow it.
  function selectTab(slug, fromUser) {
    if (!isFocusGroup(slug)) return;
    tab = slug;
    allSectors = false;
    closeMenu();
    if (fromUser && !$("funnel-page").hidden && window.location.hash !== visTabHash(slug)) history.replaceState(null, "", visTabHash(slug));
    draw();
    if (fromUser) { const b = $(`funnel-vis-tab-${slug}`); if (b) b.focus({ preventScroll: true }); }
  }
  // New data waits for the reader to stop scrolling (steady-render.js); a tab, a fold or a menu
  // redraws at once.
  function liveDraw() { steady.whenStill("visibility", drawNow); }
  function draw() { steady.keepPlace(drawNow); }
  function drawToggle(open) {
    const b = $("funnel-vis-toggle");
    b.hidden = false;
    b.setAttribute("aria-expanded", String(open));
    b.firstElementChild.textContent = open ? "expand_less" : "expand_more";
    b.lastElementChild.textContent = `${open ? "Hide" : "Show"} search questions`;
    $("funnel-vis-questions").hidden = !open;
    $("funnel-vis-more").hidden = !open;
  }
  let shownTab = ""; // the category the grid last followed
  function drawNow() {
    if (!bound) return;
    const add = `<button type="button" class="btn-ghost vis-add" id="funnel-vis-add" data-editor-only>${icon("add")}<span>Add question</span></button>`;
    const bank = `<a class="vis-bank" href="#question-bank" title="The website's own questions and answers">Answer Engine</a>`;
    const head = `<div class="funnel-ai-head vis-head"><h3 id="funnel-vis-title">Search &amp; AI visibility</h3>${tip(HELP)}<span class="vis-head-end">${bank}${add}</span></div>`;
    const ready = loaded.q && loaded.c, v = ready ? model() : null;
    const cur = v ? v.industries.find((i) => i.slug === tab) || v.industries[0] : null;
    steady.setHtml($("funnel-vis-body"), head + (v ? summaryHtml(v, cur) : ""));
    steady.setHtml($("funnel-vis-more"), v ? detailHtml(cur) : "");
    if (v) {
      steady.setHtml($("funnel-vis-questions-help"), tip(GRID_HELP));
      // While hidden the grid is neither loaded nor redrawn; opening it catches up.
      const open = folds.isOpen(QUESTIONS);
      drawToggle(open);
      if (open) {
        drawGrid();
        if (shownTab !== tab) { shownTab = tab; setSector(tab); }
      }
      drawPanel();
      $("funnel-vis").querySelectorAll("[data-vis-chart]").forEach((c) => highlight(c));
    }
    if (menu && !$("funnel-vis").querySelector(`[data-vis-menu="${CSS.escape(menu)}"]`)) closeMenu();
    if (scrollPending && v) { scrollPending = false; requestAnimationFrame(() => { const x = $("funnel-vis"); if (x) x.scrollIntoView({ block: "start" }); }); }
  }
  // Called by the page on every render with its Industry filter (a display name, "" for all).
  // A tab route in the URL wins (an old or retired slug opens Retail media and the URL is
  // corrected); otherwise a newly set filter naming a focus group selects its tab, and any other
  // filter leaves the tabs as they are.
  function render(industryFilter) {
    bind();
    industry = industryFilter || "";
    const fromHash = visTabFromHash(window.location.hash);
    const slug = industrySlugOf(industry);
    if (lastFilter !== null && industry !== lastFilter && isFocusGroup(slug)) {
      tab = slug;
      if (fromHash) history.replaceState(null, "", visTabHash(slug));
    } else if (fromHash) {
      if (lastFilter === null) scrollPending = true;
      tab = fromHash;
      if (window.location.hash.split("?")[0] !== visTabHash(fromHash)) history.replaceState(null, "", visTabHash(fromHash));
    } else if (lastFilter === null && isFocusGroup(slug)) tab = slug;
    lastFilter = industry;
    draw();
  }
  return { start, stop, render };
}
