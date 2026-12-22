// Promote › Conversion Funnel › Search & AI visibility (ticket iPMrZNcvSd43glBLa1e1):
// per industry and per topic set, the share of buyer questions where personalisationhub.com ranks in
// the top 10, the share of AI answers naming and citing Personalisation Hub (each
// with the change against the previous run), a weekly trend chart, the vendors
// named instead, and the questions with their latest result per surface (history
// on expand). Follows the page's Industry filter. Editors add, edit and
// deactivate questions (three-dots menu; [data-editor-only], so the console hides
// them from viewers and from roles without the Conversion Funnel edit grant, and
// firestore.rules refuses the write anyway); the results are written by the weekly
// agent check over MCP (record_visibility_check), never on the page.
// Rules in visibility-core.js. No explanatory copy: help is in the info tooltips.
// Ticket QYFI58W1pVdzP0lvK08R added, at the top, a scorecard (one tile per group: latest
// share with the change against the baseline and the previous run, and the active
// questions not checked yet) and the search and AI work list (tickets whose title starts
// "Search & AI:" or "SEO", with their column and live date; read by admins, who may read
// every ticket); per group, the trend over every run from the baseline, with the baseline
// and each live date marked, and "PH vs Broadsign": the share of AI answers naming
// Personalisation Hub and each competitor per run, folded away except for Retail media,
// with a separate quieter "Also named: Criteo n of m" line under it (ticket
// 38mva3bjPKMWj7lIuTKV: Criteo is tracked, never shown as a competitor). Ticket
// pSj52cjm5d0YOBMvfnPN added onQ Digital as a second competitor ("PH vs Broadsign and onQ
// Digital": a line and a column) and a question's optional location (the country the
// search is run from), shown beside its text and set in the question form. Ticket
// 07c07bsHKzUuJM4b1Cyn added Fusion Signage and Engagis: with four competitors the block
// reads "PH vs competitors" (the full list wraps at phone width) and names them in its legend.
// Ticket CmyZ9LwO1iig8O16FmhS narrowed the section to the three focus groups (Retail media,
// Omni-channel personalisation, Digital signage for retail; VIS_FOCUS_GROUPS), one tab each
// (the console's .pd-tabs pattern, scrolling sideways on a phone), the selected tab kept in the
// URL (#promote/conversion-funnel/visibility/<slug>). A tab holds only its group: the scorecard
// tile (latest, vs baseline, vs previous), the head-to-head against that group's own competitors
// (GROUP_VENDORS; always open; a group with none set shows PH's own counts with "Competitors not
// set" in its tooltip), the weekly trend, Named instead, the questions (absent or not checked by
// default, all on a toggle, where the edit menus are) and the group's search and AI work.
// Ticket goHunyb85omM2rNY1m70: the head-to-head also holds the top performers from the data, marked
// "From data" (trackedVendors), with those that dropped out on a line under the table; a "Target to
// beat" tile sits beside the scorecard, and the work list says what each ticket is aimed at.
import { collection, doc, onSnapshot, addDoc, updateDoc, serverTimestamp, query, where } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
  normaliseQuestion, normaliseCheck, buildVisibility, questionFromInput, VIS_FOCUS_GROUPS, isFocusGroup, industrySlugOf, industryLabel, surfaceLabel, KNOWN_SURFACES,
  fmtShare, fmtPoints, resultText, METRICS, TOP_RULE, VENDORS, alsoNamedFor, competitorCount, alsoNamedCount, competitorAliasText, alsoNamedAliasText, competitorNames, alsoNamedTip, vendorNames, gapText,
  WORK_TITLE_PREFIXES, workFromItems, workForGroup, workMarkers, timeAxis, seriesLines, visTabFromHash, visTabHash,
} from "./visibility-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const tip = (text) => `<span class="material-symbols-outlined funnel-info" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;
const fmtDate = (d) => { if (!d) return ""; const x = new Date(`${d}T00:00:00Z`); return x.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); };

const HELP = "Whether personalisationhub.com ranks in search, and whether AI answers name Personalisation Hub, for the questions buyers ask in the three focus areas: Retail media, Omni-channel personalisation and Digital signage for retail, one tab each. A weekly agent check records the results.";
// The scorecard's rows (ticket QYFI58W1pVdzP0lvK08R).
const TILE_LABELS = { ranked: "In top 10", named: "Named in AI answers", cited: "Cited in AI answers" };
const SCORE_HELP = "The latest share of questions in the top 10, and of AI answers naming and citing Personalisation Hub, with the change in points against the baseline (the first run that checked it) and against the previous run.";
const TARGET_HELP = `The competitor AI answers name most, against Personalisation Hub, over the last ${TOP_RULE.runs} runs together. The scorecard is the latest run only, so its share can differ.`;
const WORK_HELP = "Agent tickets doing search and AI work for this area: titles starting \"Search & AI:\" or \"SEO\" that name it, or name no area (site-wide), and the competitor and question each is aimed at. Each live date is marked on the trend chart.";

export function mountVisibilitySection({ db, $, steady }) {
  let questions = [], checks = [], loaded = { q: false, c: false };
  let unsubs = [], bound = false;
  let industry = "";
  // The selected tab (a focus group), the page filter it last followed, and whether a tab route
  // in the URL still has to scroll the section into view once the data is there.
  let tab = VIS_FOCUS_GROUPS[0], lastFilter = null, scrollPending = false;
  let shownTab = ""; // the tab last brought into view in the tab bar
  const open = new Set(); // expanded question ids
  const allQs = new Set(); // groups showing every question, not only absent or not checked
  let menu = null; // question id whose "⋯" menu is open
  let editing = null; // {id|null}
  // Search and AI work: "loading", "ok", or "unavailable" (only admins read every ticket).
  let work = [], workState = "loading";
  const me = () => { try { const u = getAuth().currentUser; return String((u && u.email) || "").toLowerCase(); } catch { return ""; } };

  function start() {
    if (unsubs.length) return;
    unsubs.push(onSnapshot(collection(db, "visibilityQuestions"), (snap) => { questions = snap.docs.map((d) => normaliseQuestion(d.id, d.data())); loaded.q = true; liveDraw(); },
      (err) => console.warn("backlog-tracker: visibility questions", err)));
    unsubs.push(onSnapshot(collection(db, "visibilityChecks"), (snap) => { checks = snap.docs.map((d) => normaliseCheck(d.id, d.data())); loaded.c = true; liveDraw(); },
      (err) => console.warn("backlog-tracker: visibility checks", err)));
    if (document.documentElement.dataset.consoleRole !== "admin") { workState = "unavailable"; return; }
    // One title range per prefix; firestore.rules lets an admin read every ticket.
    const sets = WORK_TITLE_PREFIXES.map(() => []);
    WORK_TITLE_PREFIXES.forEach((p, i) => {
      unsubs.push(onSnapshot(query(collection(db, "backlogItems"), where("title", ">", p), where("title", "<", `${p}`)), (snap) => {
        sets[i] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const byId = new Map(sets.flat().map((x) => [x.id, x]));
        work = workFromItems([...byId.values()]);
        workState = "ok";
        liveDraw();
      }, (err) => { console.warn("backlog-tracker: visibility work", err); workState = "unavailable"; liveDraw(); }));
    });
  }
  function stop() { unsubs.forEach((u) => u()); unsubs = []; closeMenu(); closeForm(); }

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
    const save = $("funnel-vis-form-save");
    save.disabled = true;
    try {
      if (editing.id) {
        await updateDoc(doc(db, "visibilityQuestions", editing.id), { industry: r.fields.industry, text: r.fields.text, location: r.fields.location, updatedAt: serverTimestamp(), updatedByEmail: me() });
      } else {
        const order = 1 + Math.max(0, ...questions.filter((q) => q.industry === r.fields.industry && q.order < 999).map((q) => q.order));
        await addDoc(collection(db, "visibilityQuestions"), { industry: r.fields.industry, text: r.fields.text, location: r.fields.location, active: true, order, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdByEmail: me(), updatedByEmail: me() });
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

  // ── The per-question "⋯" menu ────────────────────────────────────────────
  function closeMenu(focusBack = false) {
    const pop = $("funnel-vis-pop");
    if (!pop || pop.hidden) { menu = null; return; }
    pop.hidden = true;
    const btn = menu ? $("funnel-vis-body").querySelector(`[data-vis-menu="${CSS.escape(menu)}"]`) : null;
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
    pop.innerHTML = item("edit", "edit", "Edit question") + (q.active ? item("deactivate", "visibility_off", "Deactivate") : item("activate", "visibility", "Reactivate"));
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
    $("funnel-vis").addEventListener("click", (ev) => {
      const t = ev.target;
      if (t.closest("#funnel-vis-add")) { openForm(null); return; }
      if (t.closest("#funnel-vis-form-cancel")) { closeForm(true); return; }
      const more = t.closest("[data-vis-menu]");
      if (more) { openMenu(more); return; }
      const act = t.closest("[data-vis-act]");
      if (act) {
        const id = act.dataset.visId;
        if (act.dataset.visAct === "edit") openForm(id);
        else setActive(id, act.dataset.visAct === "activate");
        return;
      }
      const tb = t.closest("[data-vis-tab]");
      if (tb) { selectTab(tb.dataset.visTab, true); return; }
      const qv = t.closest("[data-vis-qview]");
      if (qv) {
        if (qv.dataset.visQview === "all") allQs.add(tab); else allQs.delete(tab);
        draw();
        const again = $("funnel-vis-body").querySelector(`[data-vis-qview="${qv.dataset.visQview}"]`);
        if (again) again.focus();
        return;
      }
      // The scorecard's "not checked yet" count goes to the group's absent and unchecked questions.
      const un = t.closest("[data-vis-unchecked]");
      if (un) {
        allQs.delete(tab);
        draw();
        const target = $(`funnel-vis-q-${tab}`);
        if (target) { target.scrollIntoView({ block: "start", behavior: "smooth" }); target.setAttribute("tabindex", "-1"); target.focus({ preventScroll: true }); }
        return;
      }
      const exp = t.closest("[data-vis-expand]");
      if (exp) {
        const id = exp.dataset.visExpand;
        if (open.has(id)) open.delete(id); else open.add(id);
        draw();
        const again = $("funnel-vis-body").querySelector(`[data-vis-expand="${CSS.escape(id)}"]`);
        if (again) again.focus();
      }
    });
    $("funnel-vis").addEventListener("keydown", (ev) => {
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
      if (!$("funnel-vis-pop").hidden) closeMenu(true);
      else if (!$("funnel-vis-form").hidden) closeForm(true);
    });
    document.addEventListener("click", (ev) => {
      if ($("funnel-page").hidden || !ev.target || !ev.target.closest) return;
      if (!$("funnel-vis-pop").hidden && !ev.target.closest("#funnel-vis-pop") && !ev.target.closest("[data-vis-menu]")) closeMenu();
    });
  }

  // ── Drawing ──────────────────────────────────────────────────────────────
  // A delta in points, coloured up or down ("–" with nothing to compare against).
  // In the scorecard's narrow tiles the colour and the sign carry the direction, without the arrow.
  function deltaHtml(c, title, attr) {
    if (c == null) return `<span class="funnel-delta" ${attr} title="${esc(title)}">–</span>`;
    return `<span class="funnel-delta ${c > 0 ? "up" : c < 0 ? "down" : ""}" ${attr} title="${esc(title)}">${esc(fmtPoints(c))}</span>`;
  }
  // Trend over every run from the baseline, on a time axis (ticket QYFI58W1pVdzP0lvK08R):
  // the three shares, the baseline marked, and each search and AI work live date as a flag.
  const W = 600, H = 120;
  function markersSvg(marks, x) {
    return marks.map((m) => `<g class="vis-mark" data-vis-mark="${esc(m.date)}"><title>${esc(`Went live ${fmtDate(m.date)}: ${m.items.map((i) => i.title).join("; ")}`)}</title>`
      + `<line x1="${x(m.date)}" y1="0" x2="${x(m.date)}" y2="${H}"/><path d="M${x(m.date) - 5} -6 h10 l-5 7 z"/></g>`).join("");
  }
  function chartFrame(name, label, body, axisFrom, axisTo, baseline) {
    return `<svg class="vis-chart" viewBox="-8 -8 ${W + 16} ${H + 16}" role="img" aria-label="${esc(label)}" focusable="false">`
      + `<line class="vis-grid" x1="0" y1="0" x2="${W}" y2="0"/><line class="vis-grid" x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}"/><line class="vis-grid" x1="0" y1="${H}" x2="${W}" y2="${H}"/>`
      + body + `</svg>`
      + `<div class="funnel-ai-axis" aria-hidden="true"><span>${esc(baseline ? `Baseline ${fmtDate(axisFrom)}` : fmtDate(axisFrom))}</span>${axisTo && axisTo !== axisFrom ? `<span>${esc(fmtDate(axisTo))}</span>` : ""}</div>`;
  }
  function chartHtml(v) {
    const runs = v.runs.filter((r) => METRICS.some((m) => r[m].of > 0));
    if (!runs.length) return "";
    const base = runs[0].date;
    const marks = workMarkers(work, v.slug).filter((m) => m.date >= base);
    const axis = timeAxis(runs.map((r) => r.date).concat(marks.map((m) => m.date)), W);
    const y = (s) => (H - (s / 100) * H).toFixed(1);
    const lines = METRICS.map((m) => seriesLines(runs.map((r) => ({ date: r.date, value: r[m].of > 0 ? r[m].share : null })), axis.x, H).map((p) => `<polyline data-line="${m}" points="${p}"/>`).join("")).join("");
    const dots = METRICS.map((m) => runs.map((r) => (r[m].of > 0 ? `<circle data-line="${m}" data-vis-run="${esc(r.date)}" cx="${axis.x(r.date)}" cy="${y(r[m].share)}" r="3.5"><title>${esc(`${TILE_LABELS[m]}, ${fmtDate(r.date)}: ${fmtShare(r[m].share)}`)}</title></circle>` : "")).join("")).join("");
    const baseLine = `<line class="vis-base" data-vis-baseline="${esc(base)}" x1="${axis.x(base)}" y1="0" x2="${axis.x(base)}" y2="${H}"/>`;
    const only = runs.length === 1;
    const label = `Trend for ${v.name} from the baseline, ${fmtDate(base)}: ${runs.map((r) => `${fmtDate(r.date)}: ${METRICS.map((m) => `${TILE_LABELS[m]} ${fmtShare(r[m].of > 0 ? r[m].share : null)}`).join(", ")}`).join("; ")}`
      + (marks.length ? `. Work went live: ${marks.map((m) => `${fmtDate(m.date)} (${m.items.map((i) => i.title).join("; ")})`).join("; ")}` : "");
    const legend = `<ul class="funnel-ai-legend vis-legend" aria-label="Lines">${METRICS.map((m) => `<li><span class="vis-swatch" data-line="${m}" aria-hidden="true"></span><span>${esc(TILE_LABELS[m])}</span></li>`).join("")}`
      + `<li><span class="vis-swatch vis-swatch-base" aria-hidden="true"></span><span>Baseline</span></li>`
      + (marks.length ? `<li><span class="vis-swatch vis-swatch-mark" aria-hidden="true"></span><span>Work went live</span></li>` : "") + `</ul>`;
    return `<div class="vis-trend" data-vis-trend="${esc(v.slug)}"><h5 class="funnel-ai-sub">Weekly trend${tip("Every run from the baseline (the first run), 0 to 100%. Flags mark search and AI work going live; hover one for the tickets.")}${only ? `<span class="vis-pill" data-vis-baseline-only>Baseline only</span>` : ""}</h5>${legend}`
      + chartFrame(v.name, label, baseLine + markersSvg(marks, axis.x) + lines + dots, axis.from, axis.to, true) + `</div>`;
  }
  // PH vs competitors (tickets QYFI58W1pVdzP0lvK08R, 38mva3bjPKMWj7lIuTKV, pSj52cjm5d0YOBMvfnPN,
  // 07c07bsHKzUuJM4b1Cyn; per group since CmyZ9LwO1iig8O16FmhS): per run, the share of AI answers
  // naming Personalisation Hub and each of the group's competitors (GROUP_VENDORS in
  // visibility-core.js), and a small table of the latest run per surface with PH's named and cited
  // counts and each competitor's. The group's also-named vendors (Criteo, on Retail media) are never
  // a line, a legend entry or a column here: each gets one quieter line under the table
  // (alsoNamedHtml). A group with no competitors set shows PH's own line and counts, and says
  // "Competitors not set" in the heading's tooltip.
  // A competitor's stroke comes from its place in the list (data-dash 1 to 9 in apple.css): the
  // vendors added from the data (goHunyb85omM2rNY1m70) change, so none can have a rule of its own.
  const vendorLines = (comps) => [{ key: "ph", label: "Personalisation Hub", dash: 0 }].concat(comps.map((k, i) => ({ key: k.key, label: k.name, dash: i + 1, since: k.source === "data" ? k.since : "" })));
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
  function headToHeadHtml(v) {
    const comps = v.competitors, also = alsoNamedFor(v.slug);
    const lines = vendorLines(comps);
    const aliases = competitorAliasText(comps.filter((k) => k.source === "fixed").map((k) => VENDORS[k.key]));
    const rule = v.ranking.thin ? `Vendors are added from the data once answers to ${TOP_RULE.minQuestions} questions are recorded.`
      : `From data: in the top ${TOP_RULE.top} by share of AI answers over the last ${TOP_RULE.runs} runs, named in at least ${TOP_RULE.minAnswers}.`;
    const info = comps.length
      ? `Per run, the share of AI answers naming Personalisation Hub, and naming ${competitorNames(comps)}.${aliases ? ` ${aliases}` : ""} ${rule} Below, the latest run per surface.`
      : "Competitors not set. Per run, the share of AI answers naming Personalisation Hub. Below, the latest run per surface.";
    const head = `<h5 class="funnel-ai-sub" id="funnel-vis-h-${esc(v.slug)}"><span data-vis-h2h-title>${esc(h2hTitle(comps))}</span>`
      + tip(info) + `</h5>`;
    let body;
    const runs = v.vendorRuns;
    if (!runs.length) body = `<span class="vis-none">Not checked yet</span>`;
    else {
      const axis = timeAxis(runs.map((r) => r.runDate), W);
      const y = (s) => (H - (s / 100) * H).toFixed(1);
      const polys = lines.map((l) => seriesLines(runs.map((r) => ({ date: r.runDate, value: r[l.key] ? r[l.key].share : null })), axis.x, H).map((p) => `<polyline data-line="${esc(l.key)}" data-dash="${l.dash}" points="${p}"/>`).join("")).join("");
      const dots = lines.map((l) => runs.map((r) => (r[l.key] ? `<circle data-line="${esc(l.key)}" data-dash="${l.dash}" data-vis-run="${esc(r.runDate)}" cx="${axis.x(r.runDate)}" cy="${y(r[l.key].share)}" r="3.5"><title>${esc(`${l.label}, ${fmtDate(r.runDate)}: ${fmtShare(r[l.key].share)} (${r[l.key].n} of ${r.answers} answers)`)}</title></circle>` : "")).join("")).join("");
      const label = `AI answers naming ${comps.length ? "each vendor" : "Personalisation Hub"} for ${v.name}, by run: ${runs.map((r) => `${fmtDate(r.runDate)}: ${lines.map((l) => `${l.label} ${fmtShare(r[l.key] ? r[l.key].share : null)}`).join(", ")}`).join("; ")}`;
      const legend = `<ul class="funnel-ai-legend vis-legend" aria-label="Lines">${lines.map((l) => `<li data-vis-vendor-line="${esc(l.key)}"><span class="vis-swatch" data-line="${esc(l.key)}" data-dash="${l.dash}" aria-hidden="true"></span><span>${esc(l.label)}</span>${l.since ? `<span class="vis-pill" data-vis-from-data title="${esc(`In the top ${TOP_RULE.top} since ${fmtDate(l.since)}`)}">From data</span>` : ""}</li>`).join("")}</ul>`;
      const h = v.headToHead;
      const ofChecked = (n, of) => (n == null ? "Not checked" : `${n} of ${of}`);
      const table = h.surfaces.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-h2h-table" aria-label="${esc(`Latest run, ${fmtDate(h.latestRun)}, per surface`)}"><thead><tr><th scope="col" class="funnel-ind-name-col">${esc(`Latest run · ${fmtDate(h.latestRun)}`)}</th><th scope="col">Answers</th>`
          + `<th scope="col">PH named</th><th scope="col">PH cited</th>` + comps.map((k) => `<th scope="col">${esc(k.name)}</th>`).join("") + `</tr></thead><tbody>`
          + h.surfaces.map((c) => `<tr data-vis-h2h-surface="${esc(c.surface)}"><th scope="row" class="funnel-ind-name-col">${esc(surfaceLabel(c.surface))}</th><td>${esc(String(c.answers))}</td>`
            + `<td data-vis-h2h-cell="ph">${esc(ofChecked(c.brandNamed, c.brandChecked))}</td><td data-vis-h2h-cell="ph-cited">${esc(ofChecked(c.brandCited, c.brandCitedChecked))}</td>`
            + comps.map((k) => `<td data-vis-h2h-cell="${esc(k.key)}">${esc(`${competitorCount(c, k.key)} of ${c.answers}`)}</td>`).join("") + `</tr>`).join("")
          + `</tbody></table></div>`
        : "";
      body = legend + (runs.length === 1 ? `<span class="vis-pill" data-vis-baseline-only>Baseline only</span>` : "")
        + chartFrame(v.name, label, polys + dots, axis.from, axis.to, false) + table + droppedHtml(v) + alsoNamedHtml(h, also);
    }
    return `<div class="vis-h2h" data-vis-h2h="${esc(v.slug)}" data-vis-competitors="${comps.length ? "set" : "none"}">${head}<div class="vis-h2h-body">${body}</div></div>`;
  }
  function vendorsHtml(v) {
    const top = v.namedInstead.slice(0, 10);
    const body = top.length
      ? top.map((r) => `<tr data-vis-vendor="${esc(r.vendor)}"><th scope="row" class="funnel-ind-name-col">${esc(r.vendor)}</th><td>${esc(String(r.count))}</td><td>${esc(fmtDate(r.lastSeen))}</td></tr>`).join("")
      : `<tr><td colspan="3" class="vis-none">None recorded</td></tr>`;
    return `<div class="vis-vendors"><h5 class="funnel-ai-sub" id="funnel-vis-v-${esc(v.slug)}">Named instead${tip("Vendors named in AI answers to this area's questions, by how many answers named them, over every run.")}</h5>`
      + `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table" aria-labelledby="funnel-vis-v-${esc(v.slug)}"><thead><tr><th scope="col" class="funnel-ind-name-col">Vendor</th><th scope="col">Answers</th><th scope="col">Last named</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }
  // Absent (checked, and nowhere in the top 10, named or cited) or not checked yet: the content gaps.
  const isGap = (q) => q.active && (q.absent || !q.latest.length);
  function questionsHtml(v) {
    const all = allQs.has(v.slug);
    const gaps = v.questionRows.filter(isGap);
    const shown = all ? v.questionRows : gaps;
    const surfaces = [...new Set([...KNOWN_SURFACES.filter((s) => shown.some((q) => q.latest.some((r) => r.surface === s))), ...shown.flatMap((q) => q.latest.map((r) => r.surface))])];
    const head = `<th scope="col" class="funnel-ind-name-col">Question</th>` + surfaces.map((s) => `<th scope="col" data-vis-surface="${esc(s)}">${esc(surfaceLabel(s))}</th>`).join("")
      + `<th scope="col" class="funnel-ind-act-col" data-editor-only><span class="funnel-sr">Actions</span></th>`;
    const cols = 2 + surfaces.length;
    const rows = shown.map((q) => {
      const latest = new Map(q.latest.map((r) => [r.surface, r]));
      const expanded = open.has(q.id);
      const cells = surfaces.map((s) => { const r = latest.get(s); return `<td data-vis-cell="${esc(s)}"${r && r.notes ? ` title="${esc(r.notes)}"` : ""}>${esc(r ? resultText(r) : "–")}</td>`; }).join("");
      const name = `<button type="button" class="vis-q" data-vis-expand="${esc(q.id)}" aria-expanded="${expanded ? "true" : "false"}"${q.history.length ? "" : " disabled"}>`
        + `<span class="material-symbols-outlined" aria-hidden="true">${expanded ? "expand_more" : "chevron_right"}</span><span class="vis-q-text">${esc(q.text)}</span></button>`
        + (q.location ? `<span class="vis-pill" data-vis-location="${esc(q.location)}" title="${esc(`Searched from ${q.location}`)}">${esc(q.location)}</span>` : "")
        + (q.active ? "" : `<span class="vis-pill">Inactive</span>`);
      const more = questions.some((x) => x.id === q.id)
        ? `<td class="funnel-ind-act-col" data-editor-only><button type="button" class="funnel-ind-more" data-vis-menu="${esc(q.id)}" aria-haspopup="menu" aria-expanded="${menu === q.id ? "true" : "false"}" aria-controls="funnel-vis-pop" aria-label="Question actions"><span class="material-symbols-outlined" aria-hidden="true">more_horiz</span></button></td>`
        : `<td class="funnel-ind-act-col" data-editor-only></td>`;
      let hist = "";
      if (expanded) {
        hist = `<tr class="vis-hist-row" data-vis-history="${esc(q.id)}"><td colspan="${cols}"><ul class="vis-hist">`
          + q.history.map((r) => `<li><span class="vis-hist-date">${esc(fmtDate(r.runDate))}</span><span class="vis-hist-surface">${esc(surfaceLabel(r.surface))}</span><b>${esc(resultText(r))}</b>`
            + (r.otherVendors.length ? `<span class="vis-hist-more">Named: ${esc(r.otherVendors.join(", "))}</span>` : "")
            + (r.citedSources.length ? `<span class="vis-hist-more">Cited: ${esc(r.citedSources.join(", "))}</span>` : "")
            + (r.notes ? tip(r.notes) : "") + `</li>`).join("")
          + `</ul></td></tr>`;
      }
      return `<tr data-vis-question="${esc(q.id)}"${q.active ? "" : ' class="vis-inactive"'}><th scope="row" class="funnel-ind-name-col">${name}</th>${cells}${more}</tr>${hist}`;
    }).join("");
    const seg = (key, label, n, on) => `<button type="button" class="${on ? "active" : ""}" data-vis-qview="${key}" aria-pressed="${on ? "true" : "false"}">${esc(`${label} (${n})`)}</button>`;
    const views = `<div class="seg vis-qview" role="group" aria-label="Questions shown">${seg("gaps", "Absent or not checked", gaps.length, !all)}${seg("all", "All questions", v.questionRows.length, all)}</div>`;
    return `<div class="vis-questions"><h5 class="funnel-ai-sub" id="funnel-vis-q-${esc(v.slug)}">Questions${tip("Absent or not checked: active questions where personalisationhub.com is in no top 10 and Personalisation Hub is neither named nor cited in the latest result, or that no run has checked yet. All questions: every question, with its menu. #n is personalisationhub.com's position in the top 10. Open a question for every run.")}</h5>`
      + views
      + (shown.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-qtable" aria-labelledby="funnel-vis-q-${esc(v.slug)}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
        : `<span class="vis-none" data-vis-questions-none>${all ? "No questions yet" : "None"}</span>`)
      + `</div>`;
  }
  // The group's scorecard (ticket QYFI58W1pVdzP0lvK08R; in its tab since CmyZ9LwO1iig8O16FmhS):
  // the latest share of each measure with the change against the baseline and the previous run,
  // and the active questions not checked yet.
  function tileHtml(v) {
    const rows = METRICS.map((m) => {
      const d = v.latest[m];
      const baseTitle = d.baselineDate ? `Baseline ${fmtDate(d.baselineDate)}: ${fmtShare(d.baselineShare)}` : "Not checked yet";
      const prevTitle = d.prevDate ? `Previous run ${fmtDate(d.prevDate)}: ${fmtShare(d.prevShare)}` : "No previous run to compare with";
      const vsBase = d.share != null && d.baselineChange == null
        ? `<span class="vis-tile-base" data-vis-vs="baseline" title="${esc(baseTitle)}">Baseline</span>`
        : deltaHtml(d.baselineChange, baseTitle, 'data-vis-vs="baseline"');
      const of = d.of ? `${d.n} of ${d.of}` : "";
      return `<tr data-vis-tile-metric="${m}"><th scope="row">${esc(TILE_LABELS[m])}</th><td class="vis-tile-share" title="${esc(of)}">${esc(fmtShare(d.share))}</td>`
        + `<td class="vis-tile-of">${esc(of || "–")}</td><td>${vsBase}</td><td>${deltaHtml(d.change, prevTitle, 'data-vis-vs="previous"')}</td></tr>`;
    }).join("");
    const unchecked = v.uncheckedCount
      ? `<button type="button" class="vis-tile-link" data-vis-unchecked="${esc(v.slug)}">${esc(`${v.uncheckedCount} not checked yet`)}</button>`
      : `<span class="vis-of" data-vis-unchecked-none>${v.activeQuestions ? "All checked" : "No questions yet"}</span>`;
    return `<div class="vis-score-wrap"><h5 class="funnel-ai-sub" id="funnel-vis-score-${esc(v.slug)}">Scorecard${tip(SCORE_HELP)}</h5>`
      + `<div class="funnel-card vis-tile" data-vis-tile="${esc(v.slug)}">`
      + `<table class="vis-tile-table" aria-labelledby="funnel-vis-score-${esc(v.slug)}"><thead><tr><th scope="col"><span class="funnel-sr">Measure</span></th><th scope="col">Latest</th><th scope="col">Of</th><th scope="col">vs baseline</th><th scope="col">vs previous</th></tr></thead><tbody>${rows}</tbody></table>`
      + `<div class="vis-tile-foot"><span class="vis-of">${esc(v.baselineDate ? `Baseline ${fmtDate(v.baselineDate)}` : "No run yet")}</span>${unchecked}</div></div></div>`;
  }
  // The target to beat (ticket goHunyb85omM2rNY1m70): the leader, its share of AI answers, PH's and the gap.
  function targetHtml(v) {
    const t = v.targetToBeat;
    const row = (name, share, of, cls = "") => `<tr data-vis-target-row${cls}><th scope="row">${esc(name)}</th><td class="vis-tile-share">${esc(share)}</td><td class="vis-tile-of">${esc(of)}</td></tr>`;
    const n = (x) => `${x.n} of ${x.of}`;
    const body = t
      ? `<table class="vis-tile-table" aria-labelledby="funnel-vis-target-${esc(v.slug)}"><thead><tr><th scope="col"><span class="funnel-sr">Vendor</span></th><th scope="col">AI answers</th><th scope="col">Of</th></tr></thead><tbody>`
        + row(t.leaders.length ? vendorNames(t.leaders) : "No competitor named", fmtShare(t.leader.share), n(t.leader)) + row("Personalisation Hub", fmtShare(t.ph.share), n(t.ph)) + row("Gap", gapText(t.gap), "")
        + `</tbody></table><div class="vis-tile-foot"><span class="vis-of">${esc(t.runs.length > 1 ? `${t.runs.length} runs, ${fmtDate(t.runs[0])} to ${fmtDate(t.runs[t.runs.length - 1])}` : `1 run, ${fmtDate(t.runs[0])}`)}</span></div>`
      : `<span class="vis-none">Not checked yet</span>`;
    const early = t && t.provisional ? `<span class="vis-pill" data-vis-target-provisional title="${esc(`Answers to ${t.questions} question${t.questions === 1 ? "" : "s"} so far; ${TOP_RULE.minQuestions} are needed to rank vendors`)}">Provisional</span>` : "";
    return `<div class="vis-score-wrap"><h5 class="funnel-ai-sub" id="funnel-vis-target-${esc(v.slug)}">Target to beat${tip(TARGET_HELP)}${early}</h5>`
      + `<div class="funnel-card vis-tile" data-vis-target="${esc(v.slug)}">${body}</div></div>`;
  }
  // "OptiSigns: <question>" per "Aimed at:" line, a question this page does not hold by its id; "–" with none.
  function aimedHtml(w) {
    if (!w.aimedAt.length) return "–";
    return w.aimedAt.map((a) => {
      const qs = a.questions.map((id) => { const q = questions.find((x) => x.id === id); return q ? q.text : id; }).join(", ");
      return `<span class="vis-aim">${esc([a.competitors.join(", "), qs].filter(Boolean).join(": "))}</span>`;
    }).join("");
  }
  // Search and AI work for the group: title, the groups it names, its column and the day it went live.
  function workHtml(slug) {
    const head = `<h5 class="funnel-ai-sub" id="funnel-vis-work-title">Search &amp; AI work${tip(WORK_HELP)}</h5>`;
    let body;
    if (workState === "unavailable") body = `<span class="vis-none" data-vis-work-state="unavailable">Shown to admins</span>`;
    else if (workState === "loading") body = "";
    else {
      const list = workForGroup(work, slug);
      body = list.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-work-table" aria-labelledby="funnel-vis-work-title"><thead><tr><th scope="col" class="funnel-ind-name-col">Ticket</th><th scope="col">Area</th><th scope="col">Aimed at</th><th scope="col">Column</th><th scope="col">Live</th></tr></thead><tbody>`
          + list.map((w) => `<tr data-vis-work-item="${esc(w.id)}"><th scope="row" class="funnel-ind-name-col"><a class="vis-work-link" href="#item-${esc(w.id)}">${esc(w.title)}</a></th>`
            + `<td>${esc(w.groups.length ? w.groups.map(industryLabel).join(", ") : "All")}</td><td class="vis-aims" data-vis-work-aimed>${aimedHtml(w)}</td><td data-vis-work-column>${esc(w.column)}</td><td data-vis-work-live>${esc(w.liveDate ? fmtDate(w.liveDate) : "–")}</td></tr>`).join("")
          + `</tbody></table></div>`
        : `<span class="vis-none" data-vis-work-state="empty">No search and AI work yet</span>`;
    }
    return `<div class="vis-work" data-vis-work>${head}${body}</div>`;
  }
  function industryHtml(v) {
    return `<div class="vis-ind" data-vis-ind="${esc(v.slug)}">`
      + `<div class="vis-tops">${tileHtml(v)}${targetHtml(v)}</div>`
      + headToHeadHtml(v)
      + `<div class="vis-grid">${chartHtml(v)}${vendorsHtml(v)}</div>`
      + questionsHtml(v) + workHtml(v.slug) + `</div>`;
  }
  // The tab bar: one tab per focus group (the console's .pd-tabs; scrolls sideways on a phone).
  function tabsHtml() {
    return `<nav class="pd-tabs vis-tabs" role="tablist" aria-label="Focus areas">${VIS_FOCUS_GROUPS.map((s) => {
      const on = s === tab;
      return `<button type="button" role="tab" class="pd-tab" id="funnel-vis-tab-${esc(s)}" data-vis-tab="${esc(s)}" aria-selected="${on ? "true" : "false"}" aria-controls="funnel-vis-panel" tabindex="${on ? "0" : "-1"}">${esc(industryLabel(s))}</button>`;
    }).join("")}</nav>`;
  }
  // Select a tab; from a click or key, also keep it in the URL (replaced, so Back leaves the page)
  // and move focus to it.
  function selectTab(slug, fromUser) {
    if (!isFocusGroup(slug)) return;
    tab = slug;
    closeMenu();
    if (fromUser && !$("funnel-page").hidden && window.location.hash !== visTabHash(slug)) history.replaceState(null, "", visTabHash(slug));
    draw();
    if (fromUser) { const b = $(`funnel-vis-tab-${slug}`); if (b) b.focus(); }
  }
  // New data waits for the reader to stop scrolling (steady-render.js); a tab, a fold or a menu
  // redraws at once.
  function liveDraw() { steady.whenStill("visibility", drawNow); }
  function draw() { steady.keepPlace(drawNow); }
  function drawNow() {
    if (!bound) return;
    const v = buildVisibility(questions, checks, "");
    const add = `<button type="button" class="btn-ghost vis-add" id="funnel-vis-add" data-editor-only><span class="material-symbols-outlined" aria-hidden="true">add</span><span>Add question</span></button>`;
    const head = `<div class="funnel-ai-head vis-head"><h3 id="funnel-vis-title">Search &amp; AI visibility</h3>${tip(HELP)}${add}</div>`;
    let body = "";
    if (loaded.q && loaded.c) {
      const cur = v.industries.find((i) => i.slug === tab) || v.industries[0];
      body = tabsHtml() + `<div class="vis-panel" id="funnel-vis-panel" role="tabpanel" aria-labelledby="funnel-vis-tab-${esc(cur.slug)}">${industryHtml(cur)}</div>`;
    }
    const wrote = steady.setHtml($("funnel-vis-body"), head + body);
    if (menu && !$("funnel-vis-body").querySelector(`[data-vis-menu="${CSS.escape(menu)}"]`)) closeMenu();
    // On a phone the tab bar scrolls sideways: bring a newly selected tab into view.
    const bar = $("funnel-vis-body").querySelector(".vis-tabs"), sel = bar && bar.querySelector('[aria-selected="true"]');
    if (wrote && bar && sel && shownTab !== tab && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = Math.max(0, sel.offsetLeft - bar.offsetLeft - 16);
    if (bar) shownTab = tab;
    if (scrollPending && body) { scrollPending = false; requestAnimationFrame(() => { const s = $("funnel-vis"); if (s) s.scrollIntoView({ block: "start" }); }); }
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

