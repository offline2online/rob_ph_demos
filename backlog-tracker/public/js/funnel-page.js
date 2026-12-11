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
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { normaliseLead } from "./leads-core.js";
import { normaliseProspect } from "./prospects-core.js";
import {
  EMPTY_FILTER, FILTER_LABELS, normaliseWebRow, joinOpportunities, joinLeads, buildFunnel, buildHeadlines, buildPaid, filterOptions, presetRange, previousRange,
  fmtCount, fmtPct, fmtChange, fmtDay, fmtMoney, ingestStatusView, ingestFailureText, fmtUpdated, ga4AccessLinks,
  RANGE_PRESETS, activeFilterChips, sparkPoints, overNote,
} from "./funnel-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const $ = (id) => document.getElementById(id);

const SELECTS = [
  ["industry", "Company industry, from the Prospects (TAM) record or the lead, or the industry pages a visitor viewed. Google Ads has no industry, so the Paid card shows – while it is set."],
  ["channel", "Where the visit or lead came from. For opportunities this comes from the lead's source."],
  ["campaign", "An ad campaign. For opportunities, a campaign on the company's Prospects (TAM) record."],
  ["adGroup", "Only applies to the Paid card's impressions, clicks and CTR: the funnel's steps have no ad group, so they show – while it is set."],
  ["company", "A single Prospects (TAM) company."],
  ["country", "Country of the company or visitor."],
  ["content", "The product tour, calculator or industry page the visitor used."],
].map(([k, t]) => [k, FILTER_LABELS[k], t]);

const tip = (text, cls = "") => `<span class="material-symbols-outlined funnel-info${cls ? ` ${cls}` : ""}" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;

export function mountFunnelPage({ db, apiHeaders }) {
  let web = [], leads = [], prospects = [], opps = [], ingest = null;
  let aceError = "";
  let filter = { ...EMPTY_FILTER, ...presetRange("30d"), compare: false };
  let preset = "30d";
  let unsubs = [], started = false, built = false;
  let optionsKey = "";

  function start() {
    if (started) return;
    started = true;
    const watch = (name, apply) => unsubs.push(onSnapshot(collection(db, name), (snap) => { apply(snap.docs.map((d) => ({ id: d.id, data: d.data() }))); render(); },
      (err) => console.warn("backlog-tracker: funnel", name, err)));
    watch("funnelDaily", (rows) => { web = rows.map((r) => normaliseWebRow(r.id, r.data)); });
    watch("leads", (rows) => { leads = rows.map((r) => normaliseLead(r.id, r.data)).filter((l) => !l.archived && !l.test); });
    watch("prospects", (rows) => { prospects = rows.map((r) => normaliseProspect(r.id, r.data)); });
    unsubs.push(onSnapshot(doc(db, "consoleConfig", "funnelIngest"), (snap) => { ingest = snap.exists() ? snap.data() : null; render(); },
      (err) => console.warn("backlog-tracker: funnel ingest status", err)));
    loadAce();
  }
  async function loadAce() {
    try {
      const resp = await fetch("/partnerCentral/v1/ace", { method: "GET", headers: await apiHeaders() });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      opps = Array.isArray(body.opportunities) ? body.opportunities : [];
      aceError = "";
    } catch (err) { opps = []; aceError = `ACE opportunities didn't load: ${err && err.message ? err.message : err}`; }
    render();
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
      if (!$("funnel-sheet").hidden) closeSheet(); else closePops();
    });
    document.addEventListener("click", (ev) => {
      if ($("funnel-page").hidden) return;
      const t = ev.target;
      if (!t || !t.closest) return;
      if (!$("funnel-status-pop").hidden && !t.closest(".funnel-status-wrap")) setPop($("funnel-status-pop"), $("funnel-pill"), false);
      if (!$("funnel-custom-pop").hidden && !t.closest(".funnel-range-wrap")) setPop($("funnel-custom-pop"), $("funnel-custom"), false);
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
    if (!ga) { box.innerHTML = ""; return; }
    const links = ga4AccessLinks(ga);
    const copy = (value, label, t) => `<button type="button" class="btn-ghost funnel-access-btn" data-copy="${esc(value)}" data-label="${esc(label)}" title="${esc(t)}">`
      + `<span class="material-symbols-outlined" aria-hidden="true">content_copy</span><span class="funnel-access-label">${esc(label)}</span></button>`;
    const open = (href, label) => `<a class="btn-ghost funnel-access-btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer">`
      + `<span class="material-symbols-outlined" aria-hidden="true">open_in_new</span><span>${esc(label)}</span></a>`;
    box.innerHTML = ga.problem === "api-disabled"
      ? open(links.enableApi, "Enable the Data API")
      : (ga.serviceAccount ? copy(ga.serviceAccount, "Copy service account", ga.serviceAccount) : "")
        + (ga.propertyId ? copy(ga.propertyId, "Copy property ID", `GA4 property ${ga.propertyId}`) : "")
        + copy("Viewer", "Copy role", "Viewer")
        + open(links.propertyAccess, "Open GA4 access management");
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
    $("funnel-chips").innerHTML = chips.length === 0 ? ""
      : chips.map((c) => `<button type="button" class="funnel-chip" data-clear="${c.key}" title="${esc(c.label)}" aria-label="Remove filter ${esc(c.label)}: ${esc(c.value)}">${esc(c.value)}<span class="material-symbols-outlined" aria-hidden="true">close</span></button>`).join("")
        + `<button type="button" class="funnel-chip-clear" id="funnel-clear-all">Clear all</button>`;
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

  function render() {
    if (!built) return;
    const data = { web, ace: joinOpportunities(opps, leads, prospects, web.filter((r) => r.source === "pc-export")), leads: joinLeads(leads, prospects) };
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
    status.innerHTML = [updated ? `<div class="funnel-status-updated">${esc(updated)}</div>` : "", ...notes.map((n) => `<div>${esc(n)}</div>`)].join("");
    status.classList.toggle("funnel-status-flag", failed);
    renderAccess(iv.flagged ? iv.ga4Access : null);
    if (pill.hidden) setPop($("funnel-status-pop"), pill, false);
    // Screen readers hear what recalculated; the numbers themselves are on the cards and the funnel.
    const won = f.stages.find((s) => s.key === "won"), revenue = f.stages.find((s) => s.key === "revenue");
    const prev = f.prevRange ? ` vs ${rangeText(f.prevRange)}` : filter.compare && !previousRange(filter.from, filter.to) ? " (set both dates to compare)" : "";
    const money = f.hasExportData ? `, ${fmtMoney(revenue.count, revenue.currency)} revenue` : "";
    $("funnel-count").textContent = `${fmtCount(f.stages[0].count)} visitors, ${fmtCount(won.count)} won${money}, ${rangeText(filter)}${prev}${updated ? `. ${updated}` : ""}`;
    $("funnel-cards").innerHTML = h.cards.map((c) => cardHtml(c, filter.compare, h.prevRange)).join("");
    $("funnel-paid").innerHTML = paidHtml(paid, filter.compare);
    $("funnel-empty").hidden = !f.empty;
    $("funnel-empty-text").textContent = !web.length && !opps.length ? "No funnel data yet." : "Nothing matches these filters.";
    const list = $("funnel-stages");
    list.hidden = f.empty;
    list.innerHTML = f.empty ? "" : f.stages.map((s, i) => stageHtml(s, i, !!f.prevRange, iv.pcExport)).join("");
  }

  function stop() { unsubs.forEach((u) => u()); unsubs = []; started = false; if (built) { closeSheet(); closePops(); } }
  return { start, stop, render: () => { build(); render(); } };
}
