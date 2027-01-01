// Promote › Conversion Funnel (#promote/conversion-funnel): visitor to won ACE
// opportunity and revenue as one funnel graphic, with paid acquisition (ad
// impressions, clicks, CTR, paid visitors) in its own card above it (ticket
// MWRXUX47SRq2J69GoYnu). Rules are in funnel-core.js.
// Reads `funnelDaily` (GA4 + Google Ads, written by the server-side ingest,
// functions/funnel-ingest.js; its "pc-export" rows, from the Partner Central S3
// data export, feed the Revenue stage), the ingest's status (consoleConfig/funnelIngest:
// when the data was last updated, which source failed), `leads`, `prospects`
// and the ACE opportunities (/partnerCentral/v1/ace).
// Apple-style layout (ticket pBLrPIJ6NoXQO5arTg3z; rules in css/apple.css): a header
// row (title, status pill, date segments, Compare, Filter), applied filters as
// chips, headline cards, then the funnel in one accent. No explanatory copy on
// the page: help is in the info tooltips.
// By industry (ticket CSmAMuwbwDkJjybn9oct): under the headline cards, the
// visitors' industry mix as one stacked bar and a sortable table (buildIndustries
// in funnel-core.js). A row click toggles the page's Industry filter; each site
// industry's "⋯" menu filters the funnel, opens its page on personalisationhub.com
// or the GA4 Audiences list.
// Human vs AI (ticket NWV0Ey4VthY6yRVkvwxV): under the headline cards, human
// visitors and AI agent requests (the website's own server count, `ai-agents`
// rows) on one line chart, the AI requests by purpose and the top AI operators
// (buildAiTraffic in funnel-core.js). A row's "⋯" menu filters the section, and
// only the section, to that operator (a chip in the section clears it).
// Search & AI visibility (ticket iPMrZNcvSd43glBLa1e1): per focus category whether the site
// ranks and AI answers name Personalisation Hub for buyer questions, following the page's
// Industry filter (visibility-section.js, rules in visibility-core.js).
// Page order (ticket fNGyjYNDMveisTEYYA2Z): the headline cards and the funnel, then Search & AI
// visibility, then the supporting detail: Paid, By industry and Human vs AI, each with its
// tables behind a heading that opens them (folds.js).
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { normaliseLead } from "./leads-core.js";
import { normaliseProspect } from "./prospects-core.js";
import {
  EMPTY_FILTER, FILTER_LABELS, normaliseWebRow, joinOpportunities, joinLeads, buildFunnel, buildHeadlines, buildPaid, filterOptions, presetRange, previousRange,
  fmtCount, fmtPct, fmtChange, fmtDay, fmtMoney, ingestStatusView, ingestFailureText, fmtUpdated, ga4AccessLinks,
  RANGE_PRESETS, DEFAULT_PRESET, activeFilterChips, sparkPoints, overNote,
  buildIndustries, INDUSTRY_COLUMNS, ga4AudiencesUrl, buildChannels, CHANNELS, AI_CHANNEL,
  buildAiTraffic, aiChartPoints, AI_CHART_INFO,
} from "./funnel-core.js";
import { mountVisibilitySection } from "./visibility-section.js";
import { createSteadyRender } from "./steady-render.js";
import { createFolds } from "./folds.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const $ = (id) => document.getElementById(id);

const SELECTS = [
  ["industry", "Company industry, from the Prospects (TAM) record or the lead, or the industry pages a visitor viewed. Google Ads has no industry, so the Paid card shows – while it is set."],
  ["channel", `Where the visit or lead came from. For opportunities this comes from the lead's source. ${AI_CHANNEL} is visitors who clicked a link in an AI assistant's answer.`],
  ["campaign", "An ad campaign. For opportunities, a campaign on the company's Prospects (TAM) record."],
  ["adGroup", "Only applies to the Paid card's impressions, clicks and CTR: the funnel's steps have no ad group, so they show – while it is set."],
  ["company", "A single Prospects (TAM) company."],
  ["country", "Country of the company or visitor."],
  ["content", "The product tour, calculator or industry page the visitor used."],
].map(([k, t]) => [k, FILTER_LABELS[k], t]);

const tip = (text, cls = "") => `<span class="material-symbols-outlined funnel-info${cls ? ` ${cls}` : ""}" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;

// canEdit(): whether the signed-in person may edit this page's questions; isOwner() -> promise: the account owner.
export function mountFunnelPage({ db, apiHeaders, canEdit = () => false, isOwner }) {
  // Live data redraws the page without moving it under a scrolling reader (steady-render.js).
  const steady = createSteadyRender({
    page: $("funnel-page"), markAttrs: ["data-ind", "data-ai-op", "data-stage", "data-vis-question"],
    scrollers: ".funnel-ind-scroll, .pd-tabs", skip: ".funnel-sheet, .funnel-sheet-backdrop, .funnel-pop",
  });
  const setHtml = steady.setHtml;
  const folds = createFolds("funnelFolds");
  const visibility = mountVisibilitySection({ db, $, steady, folds, canEdit, isOwner });
  let web = [], leads = [], prospects = [], opps = [], ingest = null;
  let aceError = "";
  // The page opens on the last 7 days with Compare on (q6Za9vUPimOvn76w5cK8).
  let filter = { ...EMPTY_FILTER, ...presetRange(DEFAULT_PRESET), compare: true };
  let preset = DEFAULT_PRESET;
  let unsubs = [], started = false, built = false;
  let optionsKey = "";
  // By industry: the table's sort, and which row's "⋯" menu is open.
  let indSort = { key: "visitors", dir: "desc" };
  let indMenu = null;
  // Human vs AI: the section's own operator filter, and which operator row's "⋯" menu is open.
  let aiOperator = "";
  let aiMenu = null;

  function start() {
    if (started) return;
    started = true;
    steady.start();
    const watch = (name, apply) => unsubs.push(onSnapshot(collection(db, name), (snap) => { apply(snap.docs.map((d) => ({ id: d.id, data: d.data() }))); liveRender(); },
      (err) => console.warn("backlog-tracker: funnel", name, err)));
    watch("funnelDaily", (rows) => { web = rows.map((r) => normaliseWebRow(r.id, r.data)); });
    watch("leads", (rows) => { leads = rows.map((r) => normaliseLead(r.id, r.data)).filter((l) => !l.archived && !l.test); });
    watch("prospects", (rows) => { prospects = rows.map((r) => normaliseProspect(r.id, r.data)); });
    unsubs.push(onSnapshot(doc(db, "consoleConfig", "funnelIngest"), (snap) => { ingest = snap.exists() ? snap.data() : null; liveRender(); },
      (err) => console.warn("backlog-tracker: funnel ingest status", err)));
    loadAce();
    visibility.start();
  }
  async function loadAce() {
    try {
      const resp = await fetch("/partnerCentral/v1/ace", { method: "GET", headers: await apiHeaders() });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      opps = Array.isArray(body.opportunities) ? body.opportunities : [];
      aceError = "";
    } catch (err) { opps = []; aceError = `ACE opportunities didn't load: ${err && err.message ? err.message : err}`; }
    liveRender();
  }

  // ── Popovers (status, custom dates) and the Filter sheet ─────────────────
  function setPop(pop, btn, open) {
    pop.hidden = !open;
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  let sheetReturn = null;
  function openSheet() {
    closePops();
    sheetReturn = document.activeElement;
    $("funnel-sheet").hidden = false; $("funnel-sheet-backdrop").hidden = false;
    $("funnel-filter-btn").setAttribute("aria-expanded", "true");
    const first = $("funnel-sheet").querySelector("select");
    if (first) first.focus();
  }
  function closeSheet() {
    if ($("funnel-sheet").hidden) return;
    $("funnel-sheet").hidden = true; $("funnel-sheet-backdrop").hidden = true;
    $("funnel-filter-btn").setAttribute("aria-expanded", "false");
    const back = sheetReturn && sheetReturn.isConnected ? sheetReturn : $("funnel-filter-btn");
    sheetReturn = null;
    try { back.focus(); } catch { /* focus is best effort */ }
  }
  function closePops() {
    setPop($("funnel-status-pop"), $("funnel-pill"), false);
    setPop($("funnel-custom-pop"), $("funnel-custom"), false);
    closeIndMenu();
    closeAiMenu();
  }

  // ── Human vs AI: the per-operator "⋯" menu ──────────────────────────────
  function closeAiMenu(focusBack = false) {
    const pop = $("funnel-ai-pop");
    if (!pop || pop.hidden) { aiMenu = null; return; }
    pop.hidden = true;
    const btn = aiMenu ? $("funnel-ai-body").querySelector(`[data-ai-menu="${CSS.escape(aiMenu)}"]`) : null;
    if (btn) { btn.setAttribute("aria-expanded", "false"); if (focusBack) btn.focus(); }
    aiMenu = null;
  }
  function openAiMenu(btn) {
    const name = btn.dataset.aiMenu;
    if (aiMenu === name) { closeAiMenu(); return; }
    closeAiMenu();
    closeIndMenu();
    setPop($("funnel-status-pop"), $("funnel-pill"), false);
    setPop($("funnel-custom-pop"), $("funnel-custom"), false);
    const pop = $("funnel-ai-pop");
    pop.innerHTML = aiOperator === name
      ? `<button type="button" role="menuitem" class="funnel-ind-item" data-ai-act="clear"><span class="material-symbols-outlined" aria-hidden="true">filter_alt</span><span>Clear operator filter</span></button>`
      : `<button type="button" role="menuitem" class="funnel-ind-item" data-ai-act="filter" data-ai-name="${esc(name)}"><span class="material-symbols-outlined" aria-hidden="true">filter_alt</span><span>Filter to this operator</span></button>`;
    pop.setAttribute("aria-label", `${name} actions`);
    const sec = $("funnel-ai").getBoundingClientRect(), b = btn.getBoundingClientRect();
    pop.style.top = `${Math.round(b.bottom - sec.top + 4)}px`;
    pop.style.right = `${Math.max(0, Math.round(sec.right - b.right))}px`;
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    aiMenu = name;
    const first = pop.querySelector("[role=menuitem]");
    if (first) first.focus();
  }

  // ── By industry: row click, sort headers and the per-row "⋯" menu ─────────
  // A row (or its name) toggles the page's Industry filter: a second click clears it.
  function toggleIndustry(name) {
    filter.industry = filter.industry === name ? "" : name;
    closeIndMenu();
    render();
  }
  function closeIndMenu(focusBack = false) {
    const pop = $("funnel-ind-pop");
    if (!pop || pop.hidden) { indMenu = null; return; }
    pop.hidden = true;
    const btn = indMenu ? $("funnel-ind-body").querySelector(`[data-ind-menu="${CSS.escape(indMenu)}"]`) : null;
    if (btn) { btn.setAttribute("aria-expanded", "false"); if (focusBack) btn.focus(); }
    indMenu = null;
  }
  function openIndMenu(btn) {
    const name = btn.dataset.indMenu;
    if (indMenu === name) { closeIndMenu(); return; }
    closeIndMenu();
    setPop($("funnel-status-pop"), $("funnel-pill"), false);
    setPop($("funnel-custom-pop"), $("funnel-custom"), false);
    const pop = $("funnel-ind-pop");
    const page = btn.dataset.indPage || "";
    pop.innerHTML =
      `<button type="button" role="menuitem" class="funnel-ind-item" data-ind-act="filter" data-ind-name="${esc(name)}"><span class="material-symbols-outlined" aria-hidden="true">filter_alt</span><span>Filter funnel to this industry</span></button>`
      + (page ? `<a role="menuitem" class="funnel-ind-item" data-ind-act="page" href="${esc(page)}" target="_blank" rel="noopener noreferrer" title="${esc(page)}"><span class="material-symbols-outlined" aria-hidden="true">open_in_new</span><span>Open industry page on personalisationhub.com</span></a>` : "")
      + `<a role="menuitem" class="funnel-ind-item" data-ind-act="audience" href="${esc(ga4AudiencesUrl((ingest && ingest.ga4Access && ingest.ga4Access.propertyId) || ""))}" target="_blank" rel="noopener noreferrer" title="${esc(`Opens the GA4 property's Audiences; this industry's audience is "Industry: ${name}".`)}"><span class="material-symbols-outlined" aria-hidden="true">group</span><span>Open GA4 audience</span></a>`;
    pop.setAttribute("aria-label", `${name} actions`);
    // Under the button, right-aligned to it, inside the section (position: relative).
    const sec = $("funnel-ind").getBoundingClientRect(), b = btn.getBoundingClientRect();
    pop.style.top = `${Math.round(b.bottom - sec.top + 4)}px`;
    pop.style.right = `${Math.max(0, Math.round(sec.right - b.right))}px`;
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    indMenu = name;
    const first = pop.querySelector("[role=menuitem]");
    if (first) first.focus();
  }

  function build() {
    if (built) return;
    built = true;
    const segs = RANGE_PRESETS.map(([k, l]) => k === "custom"
      ? `<button type="button" class="funnel-seg-btn" id="funnel-custom" data-preset="custom" aria-pressed="false" aria-haspopup="dialog" aria-expanded="false" aria-controls="funnel-custom-pop">${l}</button>`
      : `<button type="button" class="funnel-seg-btn" data-preset="${k}" aria-pressed="false">${l}</button>`).join("");
    $("funnel-filters").innerHTML =
      `<div class="funnel-range-wrap"><div class="seg funnel-seg" role="group" aria-label="Date range">${segs}</div>`
      + `<div class="funnel-pop funnel-custom-pop" id="funnel-custom-pop" role="dialog" aria-label="Custom range" hidden>`
      + `<div class="funnel-date-row"><input type="date" id="funnel-from" aria-label="From"><span aria-hidden="true">–</span><input type="date" id="funnel-to" aria-label="To">`
      + tip("Days are your local calendar days. Compare uses the same number of days straight before.") + `</div></div></div>`
      + `<label class="funnel-compare" for="funnel-compare"><input type="checkbox" id="funnel-compare"><span>Compare</span></label>`
      + `<button type="button" class="btn-ghost funnel-filter-btn" id="funnel-filter-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="funnel-sheet">`
      + `<span class="material-symbols-outlined" aria-hidden="true">tune</span><span>Filter</span><span class="funnel-filter-n" id="funnel-filter-n" hidden></span></button>`;
    $("funnel-sheet").innerHTML =
      `<div class="funnel-sheet-head"><h3 id="funnel-sheet-title">Filters</h3>`
      + `<button type="button" class="funnel-sheet-close" id="funnel-sheet-close" aria-label="Close filters"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></div>`
      + `<div class="funnel-sheet-body"><div class="ap-group funnel-sheet-group">`
      + SELECTS.map(([k, l, t]) => `<label class="ap-row ap-field funnel-sheet-row" for="funnel-${k}"><span class="ap-row-label">${esc(l)} ${tip(t)}</span><span class="ap-row-value"><select id="funnel-${k}"></select></span></label>`).join("")
      + `</div></div>`
      + `<div class="funnel-sheet-foot"><button type="button" class="btn-ghost" id="funnel-sheet-clear">Clear all</button><button type="button" class="btn-primary" id="funnel-sheet-done">Done</button></div>`;

    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on("funnel-from", "change", () => { filter.from = $("funnel-from").value; preset = "custom"; render(); });
    on("funnel-to", "change", () => { filter.to = $("funnel-to").value; preset = "custom"; render(); });
    on("funnel-compare", "change", () => { filter.compare = $("funnel-compare").checked; render(); });
    for (const [k] of SELECTS) on(`funnel-${k}`, "change", () => { filter[k] = $(`funnel-${k}`).value; render(); });
    $("funnel-filters").querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.preset;
      if (k === "custom") {
        const open = $("funnel-custom-pop").hidden;
        setPop($("funnel-status-pop"), $("funnel-pill"), false);
        preset = "custom";
        setPop($("funnel-custom-pop"), b, open);
        render();
        if (open) $("funnel-from").focus();
        return;
      }
      preset = k;
      Object.assign(filter, presetRange(k));
      closePops();
      render();
    }));
    on("funnel-filter-btn", "click", () => ($("funnel-sheet").hidden ? openSheet() : closeSheet()));
    on("funnel-sheet-close", "click", closeSheet);
    on("funnel-sheet-done", "click", closeSheet);
    on("funnel-sheet-backdrop", "click", closeSheet);
    const clearAll = () => { for (const [k] of SELECTS) filter[k] = ""; render(); };
    on("funnel-sheet-clear", "click", clearAll);
    // Chips: ✕ removes one filter, "Clear all" every one (the dates stay).
    on("funnel-chips", "click", (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      if (b.dataset.clear) filter[b.dataset.clear] = "";
      else if (b.id === "funnel-clear-all") clearAll();
      render();
      const next = $("funnel-chips").querySelector("button");
      (next || $("funnel-filter-btn")).focus();
    });
    // By industry: sort headers, row clicks (and the name button), the "⋯" menus.
    on("funnel-ind", "click", (ev) => {
      const t = ev.target;
      const sortBtn = t.closest("[data-ind-sort]");
      if (sortBtn) {
        const k = sortBtn.dataset.indSort;
        indSort = indSort.key === k ? { key: k, dir: indSort.dir === "desc" ? "asc" : "desc" } : { key: k, dir: k === "label" ? "asc" : "desc" };
        render();
        const again = $("funnel-ind").querySelector(`[data-ind-sort="${CSS.escape(k)}"]`);
        if (again) again.focus();
        return;
      }
      const more = t.closest("[data-ind-menu]");
      if (more) { openIndMenu(more); return; }
      const act = t.closest("[data-ind-act]");
      if (act) {
        if (act.dataset.indAct === "filter") { filter.industry = act.dataset.indName; closeIndMenu(); render(); }
        else closeIndMenu();
        return;
      }
      if (t.closest("#funnel-ind-pop") || t.closest(".funnel-info")) return;
      const row = t.closest("tr[data-ind-row]");
      if (row) toggleIndustry(row.dataset.indRow);
    });
    // Human vs AI: the operator rows' "⋯" menus and the section's operator chip.
    on("funnel-ai", "click", (ev) => {
      const t = ev.target;
      const more = t.closest("[data-ai-menu]");
      if (more) { openAiMenu(more); return; }
      const act = t.closest("[data-ai-act]");
      if (act) {
        aiOperator = act.dataset.aiAct === "filter" ? act.dataset.aiName : "";
        closeAiMenu();
        render();
        const chip = $("funnel-ai-body").querySelector("[data-ai-clear]");
        if (chip) chip.focus();
        return;
      }
      if (t.closest("[data-ai-clear]")) {
        aiOperator = "";
        render();
        const back = $("funnel-ai-body").querySelector("[data-ai-menu]");
        if (back) back.focus();
      }
    });
    for (const id of ["funnel-paid", "funnel-ind", "funnel-ai"]) folds.onClick($(id), () => { closeIndMenu(); closeAiMenu(); render(); });
    on("funnel-ai-pop", "keydown", (ev) => { if (ev.key === "Tab") closeAiMenu(); });
    on("funnel-ind-pop", "keydown", (ev) => {
      const items = [...$("funnel-ind-pop").querySelectorAll("[role=menuitem]")];
      const i = items.indexOf(document.activeElement);
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        const n = items.length;
        items[(i + (ev.key === "ArrowDown" ? 1 : n - 1)) % n].focus();
      } else if (ev.key === "Tab") closeIndMenu();
    });
    on("funnel-pill", "click", () => {
      const open = $("funnel-status-pop").hidden;
      setPop($("funnel-custom-pop"), $("funnel-custom"), false);
      setPop($("funnel-status-pop"), $("funnel-pill"), open);
    });
    // GA4 access problem: copy the values the fix needs (the row is drawn in renderAccess).
    on("funnel-access", "click", (ev) => {
      const b = ev.target.closest("[data-copy]");
      if (b) copyValue(b, b.dataset.copy);
    });
    // Escape and a click outside close whatever is open (listening only: nothing is stopped).
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape" || $("funnel-page").hidden) return;
      if (!$("funnel-sheet").hidden) closeSheet();
      else if (!$("funnel-ind-pop").hidden) closeIndMenu(true);
      else if (!$("funnel-ai-pop").hidden) closeAiMenu(true);
      else closePops();
    });
    document.addEventListener("click", (ev) => {
      if ($("funnel-page").hidden) return;
      const t = ev.target;
      if (!t || !t.closest) return;
      if (!$("funnel-status-pop").hidden && !t.closest(".funnel-status-wrap")) setPop($("funnel-status-pop"), $("funnel-pill"), false);
      if (!$("funnel-custom-pop").hidden && !t.closest(".funnel-range-wrap")) setPop($("funnel-custom-pop"), $("funnel-custom"), false);
      if (!$("funnel-ind-pop").hidden && !t.closest("#funnel-ind-pop") && !t.closest("[data-ind-menu]")) closeIndMenu();
      if (!$("funnel-ai-pop").hidden && !t.closest("#funnel-ai-pop") && !t.closest("[data-ai-menu]")) closeAiMenu();
    });
  }

  async function copyValue(btn, value) {
    let ok = false;
    try { await navigator.clipboard.writeText(value); ok = true; } catch {
      const ta = document.createElement("textarea");
      ta.value = value; ta.setAttribute("readonly", ""); ta.style.position = "absolute"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
    }
    const label = btn.querySelector(".funnel-access-label");
    const was = btn.dataset.label;
    label.textContent = ok ? "Copied" : "Copy failed";
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { label.textContent = was; }, 2000);
  }

  // The fix for a GA4 access problem, one click each: copy the service account and
  // the property id, open the property's access management (or the Data API page).
  function renderAccess(ga) {
    const box = $("funnel-access");
    box.hidden = !ga;
    if (!ga) { setHtml(box, ""); return; }
    const links = ga4AccessLinks(ga);
    const copy = (value, label, t) => `<button type="button" class="btn-ghost funnel-access-btn" data-copy="${esc(value)}" data-label="${esc(label)}" title="${esc(t)}">`
      + `<span class="material-symbols-outlined" aria-hidden="true">content_copy</span><span class="funnel-access-label">${esc(label)}</span></button>`;
    const open = (href, label) => `<a class="btn-ghost funnel-access-btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer">`
      + `<span class="material-symbols-outlined" aria-hidden="true">open_in_new</span><span>${esc(label)}</span></a>`;
    setHtml(box, ga.problem === "api-disabled"
      ? open(links.enableApi, "Enable the Data API")
      : (ga.serviceAccount ? copy(ga.serviceAccount, "Copy service account", ga.serviceAccount) : "")
        + (ga.propertyId ? copy(ga.propertyId, "Copy property ID", `GA4 property ${ga.propertyId}`) : "")
        + copy("Viewer", "Copy role", "Viewer")
        + open(links.propertyAccess, "Open GA4 access management"));
  }

  function syncControls(data) {
    $("funnel-from").value = filter.from; $("funnel-to").value = filter.to; $("funnel-compare").checked = filter.compare;
    $("funnel-filters").querySelectorAll("[data-preset]").forEach((b) => {
      const on = b.dataset.preset === preset;
      b.classList.toggle("active", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const opts = filterOptions(data, prospects);
    const lists = SELECTS.map(([k]) => (opts[k].includes(filter[k]) || !filter[k] ? opts[k] : [filter[k], ...opts[k]]));
    // Rebuild the options only when they change, so an open picker is not reset under the finger.
    const key = JSON.stringify(lists);
    SELECTS.forEach(([k, l], i) => {
      const sel = $(`funnel-${k}`);
      if (key !== optionsKey) sel.innerHTML = `<option value="">All</option>` + lists[i].map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
      sel.value = filter[k]; sel.setAttribute("aria-label", l);
    });
    optionsKey = key;
    const chips = activeFilterChips(filter);
    $("funnel-chips").hidden = chips.length === 0;
    setHtml($("funnel-chips"), chips.length === 0 ? ""
      : chips.map((c) => `<button type="button" class="funnel-chip" data-clear="${c.key}" title="${esc(c.label)}" aria-label="Remove filter ${esc(c.label)}: ${esc(c.value)}">${esc(c.value)}<span class="material-symbols-outlined" aria-hidden="true">close</span></button>`).join("")
        + `<button type="button" class="funnel-chip-clear" id="funnel-clear-all">Clear all</button>`);
    $("funnel-filter-n").hidden = chips.length === 0;
    $("funnel-filter-n").textContent = chips.length ? String(chips.length) : "";
  }

  // "1 Oct – 30 Oct 2026"
  const rangeText = (r) => (r && r.from && r.to ? `${fmtDay(r.from)} – ${fmtDay(r.to)}` : "All time");
  const deltaClass = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");

  function cardHtml(c, compare, prevRange) {
    const cur = c.money ? c.currency : "";
    const shown = (v) => (c.money ? fmtMoney(v, cur) : fmtCount(v));
    let delta = "";
    if (compare && prevRange) {
      delta = c.change
        ? `<span class="funnel-delta funnel-card-delta ${deltaClass(c.change.count)}" title="${esc(`${rangeText(prevRange)}: ${shown(c.prev)}`)}">`
          + `<span class="material-symbols-outlined" aria-hidden="true">${c.change.count > 0 ? "arrow_upward" : c.change.count < 0 ? "arrow_downward" : "remove"}</span>${esc(fmtChange(c.change, cur) || "0")}</span>`
        : `<span class="funnel-delta funnel-card-delta" title="${esc(`${rangeText(prevRange)}: ${shown(c.prev)}`)}">–</span>`;
    } else if (compare) {
      delta = `<span class="funnel-delta funnel-card-delta" title="Set both dates to compare">–</span>`;
    }
    const pts = sparkPoints(c.series, 120, 32);
    const spark = pts ? `<svg class="funnel-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true" focusable="false"><polyline points="${pts}"/></svg>` : `<span class="funnel-spark" aria-hidden="true"></span>`;
    return `<div class="funnel-card${c.value == null ? " funnel-card-na" : ""}" role="listitem" data-card="${c.key}">`
      + `<div class="funnel-card-label">${esc(c.label)} ${tip(c.info)}</div>`
      + `<div class="funnel-card-value">${esc(shown(c.value))}</div>`
      + `<div class="funnel-card-foot">${delta}${spark}</div></div>`;
  }

  // The Paid card: impressions, clicks, CTR and paid visitors in one card above the funnel.
  function paidHtml(p, compare) {
    const shown = (m, v) => (m.rate ? fmtPct(v) : fmtCount(v));
    const metric = (m) => {
      let delta = "";
      if (compare && p.prevRange) {
        const was = `${rangeText(p.prevRange)}: ${shown(m, m.prev)}`;
        delta = !m.change ? `<span class="funnel-delta" title="${esc(was)}">–</span>`
          : `<span class="funnel-delta ${deltaClass(m.change.count)}" title="${esc(was)}"><span class="material-symbols-outlined" aria-hidden="true">${m.change.count > 0 ? "arrow_upward" : m.change.count < 0 ? "arrow_downward" : "remove"}</span>`
            + `${esc(m.rate ? `${m.change.count > 0 ? "+" : m.change.count < 0 ? "−" : ""}${Math.abs(m.change.count).toFixed(1)} pts` : fmtChange(m.change) || "0")}</span>`;
      } else if (compare) delta = `<span class="funnel-delta" title="Set both dates to compare">–</span>`;
      return `<div class="funnel-paid-metric${m.value == null ? " funnel-card-na" : ""}" role="listitem" data-paid="${m.key}">`
        + `<div class="funnel-card-label">${esc(m.label)} ${tip(m.info)}</div>`
        + `<div class="funnel-paid-value">${esc(shown(m, m.value))}</div>${delta}</div>`;
    };
    return `<div class="funnel-paid-head"><h3 id="funnel-paid-title">Paid</h3>${tip("Paid acquisition from Google Ads, through the account linked to GA4. Not a funnel step: most visitors never saw an ad. Paid visitors are among the funnel's Visitors.")}</div>`
      + `<div class="funnel-paid-grid" role="list" aria-labelledby="funnel-paid-title">${p.metrics.map(metric).join("")}</div>`;
  }

  // Visitors by channel: every channel with its visitors and share, in the Paid / acquisition area.
  function channelsHtml(ch) {
    const row = (r) => `<li class="funnel-chan-row${r.selected ? " funnel-chan-sel" : ""}${r.visitors == null ? " funnel-card-na" : ""}" data-chan="${esc(r.key)}">`
      + `<span class="funnel-chan-name">${esc(r.label)}${tip(r.info)}</span>`
      + `<span class="funnel-chan-bar" aria-hidden="true"><span style="width:${r.shareOf ? Math.max(2, Math.round(r.shareOf)) : 0}%"></span></span>`
      + `<b class="funnel-chan-count">${esc(fmtCount(r.visitors))}</b><span class="funnel-chan-share">${esc(r.visitors == null ? "" : fmtPct(r.shareOf))}</span></li>`;
    return `<div class="funnel-chan">${folds.html("channels", "Visitors by channel", `<ul class="funnel-chan-list" aria-labelledby="funnel-chan-title">${ch.rows.map(row).join("")}</ul>`, { help: tip(ch.info), titleId: "funnel-chan-title" })}</div>`;
  }

  // By industry: the mix bar and the table (no copy: the help is in the tooltips).
  const IND_HELP = `Where the website's visitors come from, by industry, and how each converts. Click a row to filter the page to that industry; click it again to clear. The table itself always lists every industry and follows the other filters, including Channel (${CHANNELS.join(", ")}): ${AI_CHANNEL} is visitors who clicked a link in an AI assistant's answer.`;
  function industriesHtml(ind, compare) {
    const mixLabel = ind.mix.map((m) => `${m.label} ${fmtPct(m.shareOf)}`).join(", ");
    const mix = ind.mix.length
      ? `<div class="funnel-ind-mix" role="img" aria-label="${esc(`Visitors by industry: ${mixLabel}`)}">`
        + ind.mix.map((m) => `<span class="funnel-ind-seg${m.grey ? " funnel-ind-seg-grey" : ""}" data-ind-seg="${esc(m.key)}" style="flex-grow:${m.visitors};--funnel-o:${m.opacity.toFixed(2)}" title="${esc(`${m.label}: ${fmtCount(m.visitors)} (${fmtPct(m.shareOf)})`)}"></span>`).join("")
        + `</div>` : "";
    const sortState = (k) => (indSort.key === k ? (indSort.dir === "asc" ? "ascending" : "descending") : "none");
    const arrow = (k) => (indSort.key === k ? `<span class="material-symbols-outlined funnel-ind-arrow" aria-hidden="true">${indSort.dir === "asc" ? "arrow_upward" : "arrow_downward"}</span>` : "");
    const head = `<th scope="col" class="funnel-ind-name-col" aria-sort="${sortState("label")}"><button type="button" class="funnel-ind-sort" data-ind-sort="label">Industry${arrow("label")}</button></th>`
      + INDUSTRY_COLUMNS.map((c) => `<th scope="col" aria-sort="${sortState(c.key)}" data-ind-col="${c.key}"><span class="funnel-ind-th"><button type="button" class="funnel-ind-sort" data-ind-sort="${c.key}">${esc(c.label)}${arrow(c.key)}</button>${tip(ind.info[c.key])}</span></th>`).join("")
      + `<th scope="col" class="funnel-ind-trend-col"><span class="funnel-ind-th">Trend${tip("Visitors per day in the range.")}</span></th>`
      + `<th scope="col" class="funnel-ind-act-col"><span class="funnel-sr">Actions</span></th>`;
    const cell = (r, c) => {
      const v = r[c.key];
      const text = c.rate ? fmtPct(v) : fmtCount(v);
      if (c.key !== "visitors" || !compare) return `<td data-ind-col="${c.key}">${esc(text)}</td>`;
      const was = `${rangeText(ind.prevRange)}: ${fmtCount(r.prev)}`;
      const delta = r.change
        ? `<span class="funnel-delta funnel-ind-delta ${deltaClass(r.change.count)}" title="${esc(was)}"><span class="material-symbols-outlined" aria-hidden="true">${r.change.count > 0 ? "arrow_upward" : r.change.count < 0 ? "arrow_downward" : "remove"}</span>${esc(fmtChange(r.change) || "0")}</span>`
        : `<span class="funnel-delta funnel-ind-delta" title="${esc(ind.prevRange ? was : "Set both dates to compare")}">–</span>`;
      return `<td data-ind-col="visitors"><span class="funnel-ind-num">${esc(text)}</span>${delta}</td>`;
    };
    const body = ind.rows.map((r) => {
      const pts = sparkPoints(r.series, 64, 20);
      const spark = pts ? `<svg class="funnel-ind-spark" viewBox="0 0 64 20" preserveAspectRatio="none" aria-hidden="true" focusable="false"><polyline points="${pts}"/></svg>` : "";
      const name = r.site
        ? `<button type="button" class="funnel-ind-name" data-ind-filter="${esc(r.label)}" aria-pressed="${r.selected ? "true" : "false"}" title="${esc(r.selected ? `Clear the ${r.label} filter` : `Filter the page to ${r.label}`)}">${esc(r.label)}</button>`
        : `<span class="funnel-ind-name funnel-ind-name-plain">${esc(r.label)}</span>${tip(r.info)}`;
      const more = r.site
        ? `<button type="button" class="funnel-ind-more" data-ind-menu="${esc(r.label)}" data-ind-page="${esc(r.pageUrl)}" aria-haspopup="menu" aria-expanded="${indMenu === r.label ? "true" : "false"}" aria-controls="funnel-ind-pop" aria-label="${esc(`${r.label} actions`)}"><span class="material-symbols-outlined" aria-hidden="true">more_horiz</span></button>` : "";
      return `<tr class="${[r.site ? "funnel-ind-click" : "funnel-ind-static", r.selected ? "funnel-ind-sel" : ""].filter(Boolean).join(" ")}"${r.site ? ` data-ind-row="${esc(r.label)}" data-touch-tap` : ""} data-ind="${esc(r.label)}">`
        + `<th scope="row" class="funnel-ind-name-col">${name}</th>`
        + INDUSTRY_COLUMNS.map((c) => cell(r, c)).join("")
        + `<td class="funnel-ind-trend-col">${spark}</td><td class="funnel-ind-act-col">${more}</td></tr>`;
    }).join("");
    return `<div class="funnel-ind-head"><h3 id="funnel-ind-title">By industry</h3>${tip(IND_HELP)}</div>${mix}`
      + folds.html("industries", "Industry table", `<div class="funnel-ind-scroll"><table class="funnel-ind-table" aria-labelledby="funnel-ind-title"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
  }

  // Human vs AI: the chart, the AI requests by purpose and the top AI operators (no copy: help is in the tooltips).
  function aiHtml(ai, compare) {
    const chip = ai.operator
      ? `<button type="button" class="funnel-chip" data-ai-clear="operator" aria-label="${esc(`Remove operator filter: ${ai.operator}`)}">${esc(ai.operator)}<span class="material-symbols-outlined" aria-hidden="true">close</span></button>` : "";
    let delta = "";
    if (compare && ai.prevRange) {
      const was = `${rangeText(ai.prevRange)}: ${fmtCount(ai.prev)}`;
      delta = ai.change
        ? `<span class="funnel-delta ${deltaClass(ai.change.count)}" data-ai-delta title="${esc(was)}"><span class="material-symbols-outlined" aria-hidden="true">${ai.change.count > 0 ? "arrow_upward" : ai.change.count < 0 ? "arrow_downward" : "remove"}</span>${esc(fmtChange(ai.change) || "0")}</span>`
        : `<span class="funnel-delta" data-ai-delta title="${esc(was)}">–</span>`;
    }
    const head = `<div class="funnel-ai-head"><h3 id="funnel-ai-title">Human vs AI</h3>${tip(AI_CHART_INFO)}${chip}${delta}</div>`;
    if (!ai.setUp) return head + `<span class="funnel-ai-state" data-ai-state="not-set-up">Not set up yet</span>${tip(ai.info || "")}`;
    const { points, max } = aiChartPoints(ai.lines);
    const legend = `<ul class="funnel-ai-legend" aria-label="Lines">${ai.lines.map((l) => `<li data-ai-line="${l.key}"><span class="funnel-ai-swatch" data-line="${l.key}" aria-hidden="true"></span><span>${esc(l.label)}</span><b>${esc(fmtCount(l.total))}</b>${l.key === "ai" && ai.info ? tip(ai.info) : l.info ? tip(l.info) : ""}</li>`).join("")}</ul>`;
    const label = ai.lines.map((l) => `${l.label} ${fmtCount(l.total)}`).join(", ");
    const chart = Object.keys(points).length
      ? `<svg class="funnel-ai-chart" viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label="${esc(`Per day, ${rangeText(filter)}: ${label}`)}" focusable="false">`
        + ai.lines.filter((l) => points[l.key]).map((l) => `<polyline data-line="${l.key}" points="${points[l.key]}"><title>${esc(l.label)}</title></polyline>`).join("") + `</svg>`
        + `<div class="funnel-ai-axis" aria-hidden="true"><span>${esc(fmtDay(ai.days[0]))}</span><span>Max ${esc(fmtCount(max))} a day</span><span>${esc(fmtDay(ai.days[ai.days.length - 1]))}</span></div>` : "";
    const purpose = (r) => `<li class="funnel-chan-row${r.count == null ? " funnel-card-na" : ""}" data-ai-purpose="${esc(r.key)}">`
      + `<span class="funnel-chan-name">${esc(r.label)}${tip(r.info)}</span>`
      + `<span class="funnel-chan-bar" aria-hidden="true"><span style="width:${r.shareOf ? Math.max(2, Math.round(r.shareOf)) : 0}%"></span></span>`
      + `<b class="funnel-chan-count">${esc(fmtCount(r.count))}</b><span class="funnel-chan-share">${esc(r.count == null ? "" : fmtPct(r.shareOf))}</span></li>`;
    const purposes = `<div class="funnel-ai-purposes"><h5 class="funnel-ai-sub" id="funnel-ai-purpose-title">AI requests by purpose${tip(ai.info || "AI agent requests in the range by why the agent came. User-triggered fetches are an AI reading the site for a person right now.")}</h5>`
      + `<ul class="funnel-chan-list" aria-labelledby="funnel-ai-purpose-title">${ai.purposes.map(purpose).join("")}</ul></div>`;
    const opRow = (r) => {
      const pts = sparkPoints(r.series, 64, 20);
      const spark = pts ? `<svg class="funnel-ind-spark" viewBox="0 0 64 20" preserveAspectRatio="none" aria-hidden="true" focusable="false"><polyline points="${pts}"/></svg>` : "";
      return `<tr data-ai-op="${esc(r.key)}"${r.selected ? ' class="funnel-ai-op-sel"' : ""}><th scope="row" class="funnel-ind-name-col">${esc(r.label)}</th>`
        + `<td data-ai-col="count">${esc(fmtCount(r.count))}</td><td data-ai-col="share">${esc(fmtPct(r.shareOf))}</td><td data-ai-col="verifiedPct">${esc(fmtPct(r.verifiedPct))}</td>`
        + `<td class="funnel-ind-trend-col">${spark}</td>`
        + `<td class="funnel-ind-act-col"><button type="button" class="funnel-ind-more" data-ai-menu="${esc(r.key)}" aria-haspopup="menu" aria-expanded="${aiMenu === r.key ? "true" : "false"}" aria-controls="funnel-ai-pop" aria-label="${esc(`${r.label} actions`)}"><span class="material-symbols-outlined" aria-hidden="true">more_horiz</span></button></td></tr>`;
    };
    const th = (label, t) => `<th scope="col"><span class="funnel-ind-th">${esc(label)}${t ? tip(t) : ""}</span></th>`;
    const ops = `<div class="funnel-ai-ops"><h5 class="funnel-ai-sub" id="funnel-ai-ops-title">Top AI operators${tip(ai.info || "AI agent requests by the company running the agent, over the whole range (the operator filter narrows the chart and purposes, not this table). Others is every other operator and agents the site could not name.")}</h5>`
      + `<div class="funnel-ind-scroll"><table class="funnel-ind-table" aria-labelledby="funnel-ai-ops-title"><thead><tr>`
      + `<th scope="col" class="funnel-ind-name-col">Operator</th>${th("Requests")}${th("Share", "This operator's share of the AI agent requests in the range.")}${th("Verified", "Requests from inside the operator's published IP ranges. The rest are claimed: the user agent says so, but it could be copied.")}`
      + `<th scope="col" class="funnel-ind-trend-col"><span class="funnel-ind-th">Trend${tip("Requests per day in the range.")}</span></th><th scope="col" class="funnel-ind-act-col"><span class="funnel-sr">Actions</span></th>`
      + `</tr></thead><tbody>${ai.operators.map(opRow).join("")}</tbody></table></div></div>`;
    return head + legend + chart + folds.html("ai-requests", "AI requests by purpose and operator", `<div class="funnel-ai-grid">${purposes}${ops}</div>`);
  }

  function stageHtml(s, i, compare, pc) {
    const cur = s.money ? s.currency : "";
    const shown = (v) => (s.money ? fmtMoney(v, cur) : fmtCount(v));
    const change = s.change
      ? `<span class="funnel-delta ${deltaClass(s.change.count)}" title="Previous period: ${esc(shown(s.prev.count))}">${esc(fmtChange(s.change, cur))}${s.change.points == null ? "" : ` · ${s.change.points > 0 ? "+" : s.change.points < 0 ? "−" : ""}${Math.abs(s.change.points).toFixed(1)} pts`}</span>` : "";
    // Conversion once per row, "% of previous"; "% of top" is in the row's tooltip.
    // Revenue is an amount: funding used and the export's state instead.
    const rate = s.count == null ? "" : s.money
      ? (pc && pc.notSetUp
        ? `<span class="funnel-rate">Not set up yet</span>`
        : `<span class="funnel-rate" title="Partner Central funding used in the period">${esc(fmtMoney(s.fundingUsed, cur))} <small>funding used</small></span>`
          + (pc && pc.exportedAt ? `<span class="funnel-rate" title="When Partner Central wrote the export"><small>Export ${esc(fmtUpdated(pc.exportedAt))}</small></span>` : ""))
      : s.fromPrev == null ? "" : `<span class="funnel-rate${s.over ? " funnel-rate-over" : ""}" title="${esc(s.over ? `Of the previous stage, capped at 100%. ${overNote(s.over)}` : "Of the previous stage")}">${fmtPct(s.fromPrev)} <small>of previous</small></span>`;
    const na = s.count == null;
    const rowTip = !na && !s.money && s.ofTop != null ? `${s.label}: ${fmtPct(s.ofTop)} of top` : "";
    // One accent, a little lighter per stage down the funnel; Revenue matches the stage above it.
    const opacity = Math.max(0.3, 1 - Math.min(i, 5) * 0.12).toFixed(3);
    return `<li class="funnel-stage${s.money ? " funnel-stage-money" : ""}${na ? " funnel-stage-na" : ""}" data-stage="${s.key}"${rowTip ? ` title="${esc(rowTip)}"` : ""}>`
      + `<div class="funnel-stage-name"><span>${esc(s.label)}</span>${tip([s.info, ...(s.notes || [])].join(" "))}</div>`
      + `<div class="funnel-bar-wrap"><div class="funnel-bar${na ? " funnel-bar-na" : ""}" style="width:${s.width}%;--funnel-o:${opacity}"></div></div>`
      + `<div class="funnel-stage-rates"><b class="funnel-stage-count">${esc(shown(s.count))}</b>${rate}${compare ? change : ""}</div></li>`;
  }

  // From a listener or a fetch: waits for the reader to stop scrolling. From a person: at once.
  function liveRender() { steady.whenStill("page", draw); }
  function render() { steady.keepPlace(draw); }
  function draw() {
    if (!built) return;
    const aiStatus = ingest && ingest.sources && ingest.sources["ai-agents"];
    const data = { web, ace: joinOpportunities(opps, leads, prospects, web.filter((r) => r.source === "pc-export")), leads: joinLeads(leads, prospects), aiSetUp: !!aiStatus };
    syncControls(data);
    const f = buildFunnel(filter, data);
    const h = buildHeadlines(filter, data);
    const paid = buildPaid(filter, data);
    const iv = ingestStatusView(ingest);
    // Status pill: when the data was updated (local time), red when a source failed.
    const notes = [];
    if (iv.flagged) notes.push(ingestFailureText(iv));
    if (aceError) notes.push(aceError);
    if (!f.hasWebData && !f.empty) notes.push("No Google Ads or GA4 rows match these filters.");
    const failed = iv.flagged || !!aceError;
    const updated = iv.known ? `Updated ${fmtUpdated(iv.updatedAt)}` : "";
    const pill = $("funnel-pill");
    pill.hidden = !updated && notes.length === 0;
    pill.classList.toggle("funnel-pill-flag", failed);
    $("funnel-pill-text").textContent = failed ? (updated ? `Source failed · ${updated}` : "Source failed") : (updated || "Status");
    pill.setAttribute("aria-label", `Data status: ${failed ? "a source failed. " : ""}${updated || ""}`.trim());
    const status = $("funnel-status");
    setHtml(status, [updated ? `<div class="funnel-status-updated">${esc(updated)}</div>` : "", ...notes.map((n) => `<div>${esc(n)}</div>`)].join(""));
    status.classList.toggle("funnel-status-flag", failed);
    renderAccess(iv.flagged ? iv.ga4Access : null);
    if (pill.hidden) setPop($("funnel-status-pop"), pill, false);
    // Screen readers hear what recalculated; the numbers themselves are on the cards and the funnel.
    const won = f.stages.find((s) => s.key === "won"), revenue = f.stages.find((s) => s.key === "revenue");
    const prev = f.prevRange ? ` vs ${rangeText(f.prevRange)}` : filter.compare && !previousRange(filter.from, filter.to) ? " (set both dates to compare)" : "";
    const money = f.hasExportData ? `, ${fmtMoney(revenue.count, revenue.currency)} revenue` : "";
    $("funnel-count").textContent = `${fmtCount(f.stages[0].count)} visitors, ${fmtCount(won.count)} won${money}, ${rangeText(filter)}${prev}${updated ? `. ${updated}` : ""}`;
    setHtml($("funnel-cards"), h.cards.map((c) => cardHtml(c, filter.compare, h.prevRange)).join(""));
    setHtml($("funnel-ai-body"), aiHtml(buildAiTraffic(filter, data, aiOperator), filter.compare));
    if (aiMenu && !$("funnel-ai-body").querySelector(`[data-ai-menu="${CSS.escape(aiMenu)}"]`)) closeAiMenu();
    setHtml($("funnel-paid"), paidHtml(paid, filter.compare) + channelsHtml(buildChannels(filter, data)));
    // By industry: hidden only when no row has anything to show.
    const ind = buildIndustries(filter, data, iv, indSort);
    const indEmpty = ind.rows.every((r) => ["visitors", "engaged", "tools", "leads", "ace", "aiRequests"].every((k) => !r[k]));
    $("funnel-ind").hidden = indEmpty;
    $("funnel-ind").dataset.mode = ind.mode;
    if (indEmpty) closeIndMenu();
    setHtml($("funnel-ind-body"), indEmpty ? "" : industriesHtml(ind, filter.compare));
    $("funnel-empty").hidden = !f.empty;
    $("funnel-empty-text").textContent = !web.length && !opps.length ? "No funnel data yet." : "Nothing matches these filters.";
    const list = $("funnel-stages");
    list.hidden = f.empty;
    setHtml(list, f.empty ? "" : f.stages.map((s, i) => stageHtml(s, i, !!f.prevRange, iv.pcExport)).join(""));
    visibility.render(filter.industry);
  }

  function stop() { unsubs.forEach((u) => u()); unsubs = []; started = false; steady.stop(); visibility.stop(); if (built) { closeSheet(); closePops(); } }
  return { start, stop, render: () => { build(); render(); } };
}
