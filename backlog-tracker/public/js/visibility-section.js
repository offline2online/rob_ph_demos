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
import { collection, doc, onSnapshot, addDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
  normaliseQuestion, normaliseCheck, buildVisibility, questionFromInput, VIS_GROUPS, industryLabel, surfaceLabel, KNOWN_SURFACES,
  fmtShare, fmtPoints, resultText, trendLines, METRICS, HEAD_TO_HEAD_INDUSTRIES, headToHeadText, competitorNames, competitorAliasText,
} from "./visibility-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const tip = (text) => `<span class="material-symbols-outlined funnel-info" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;
const fmtDate = (d) => { if (!d) return ""; const x = new Date(`${d}T00:00:00Z`); return x.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); };

const HELP = "Whether personalisationhub.com ranks in search, and whether AI answers name Personalisation Hub, for the questions buyers in each industry ask. A weekly agent check records the results; each figure is the latest run, with the change against the previous run that checked it. Follows the page's Industry filter.";
const METRIC_INFO = {
  ranked: { label: "Ranked top 10", info: "Questions where personalisationhub.com is in the top 10 search results on any surface checked, of the questions whose search results were checked in the latest run." },
  named: { label: "Named in AI answers", info: "AI answers that name Personalisation Hub, of the AI answers checked in the latest run that checked AI answers." },
  cited: { label: "Site cited", info: "AI answers that cite or link personalisationhub.com, of the AI answers checked in the latest run that checked citations." },
};

export function mountVisibilitySection({ db, $ }) {
  let questions = [], checks = [], loaded = { q: false, c: false };
  let unsubs = [], bound = false;
  let industry = "";
  const open = new Set(); // expanded question ids
  let menu = null; // question id whose "⋯" menu is open
  let editing = null; // {id|null}
  const me = () => { try { const u = getAuth().currentUser; return String((u && u.email) || "").toLowerCase(); } catch { return ""; } };

  function start() {
    if (unsubs.length) return;
    unsubs.push(onSnapshot(collection(db, "visibilityQuestions"), (snap) => { questions = snap.docs.map((d) => normaliseQuestion(d.id, d.data())); loaded.q = true; draw(); },
      (err) => console.warn("backlog-tracker: visibility questions", err)));
    unsubs.push(onSnapshot(collection(db, "visibilityChecks"), (snap) => { checks = snap.docs.map((d) => normaliseCheck(d.id, d.data())); loaded.c = true; draw(); },
      (err) => console.warn("backlog-tracker: visibility checks", err)));
  }
  function stop() { unsubs.forEach((u) => u()); unsubs = []; closeMenu(); closeForm(); }

  // ── The question form (add / edit) ───────────────────────────────────────
  function openForm(id) {
    closeMenu();
    const q = id ? questions.find((x) => x.id === id) : null;
    editing = { id: q ? q.id : null };
    const sel = $("funnel-vis-form-industry");
    sel.innerHTML = VIS_GROUPS.map((s) => `<option value="${esc(s)}">${esc(industryLabel(s))}</option>`).join("");
    const slugFromFilter = VIS_GROUPS.find((s) => industryLabel(s) === industry) || "";
    sel.value = q ? q.industry : slugFromFilter || VIS_GROUPS[0];
    $("funnel-vis-form-text").value = q ? q.text : "";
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
    const r = questionFromInput({ industry: $("funnel-vis-form-industry").value, text: $("funnel-vis-form-text").value });
    if (r.errors.length) { $("funnel-vis-form-error").textContent = r.errors.join(" "); return; }
    const save = $("funnel-vis-form-save");
    save.disabled = true;
    try {
      if (editing.id) {
        await updateDoc(doc(db, "visibilityQuestions", editing.id), { industry: r.fields.industry, text: r.fields.text, updatedAt: serverTimestamp(), updatedByEmail: me() });
      } else {
        const order = 1 + Math.max(0, ...questions.filter((q) => q.industry === r.fields.industry && q.order < 999).map((q) => q.order));
        await addDoc(collection(db, "visibilityQuestions"), { industry: r.fields.industry, text: r.fields.text, active: true, order, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdByEmail: me(), updatedByEmail: me() });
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
      const exp = t.closest("[data-vis-expand]");
      if (exp) {
        const id = exp.dataset.visExpand;
        if (open.has(id)) open.delete(id); else open.add(id);
        draw();
        const again = $("funnel-vis-body").querySelector(`[data-vis-expand="${CSS.escape(id)}"]`);
        if (again) again.focus();
      }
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
  function metricHtml(m, v) {
    const d = v.latest[m];
    const meta = METRIC_INFO[m];
    const was = d.prevDate ? `Previous run ${fmtDate(d.prevDate)}: ${fmtShare(d.prevShare)}` : "No previous run to compare with";
    const delta = d.change == null ? `<span class="funnel-delta" title="${esc(was)}">–</span>`
      : `<span class="funnel-delta ${d.change > 0 ? "up" : d.change < 0 ? "down" : ""}" title="${esc(was)}"><span class="material-symbols-outlined" aria-hidden="true">${d.change > 0 ? "arrow_upward" : d.change < 0 ? "arrow_downward" : "remove"}</span>${esc(fmtPoints(d.change))}</span>`;
    const of = d.of ? `${d.n} of ${d.of}${d.date ? ` · ${fmtDate(d.date)}` : ""}` : "Not checked yet";
    return `<div class="funnel-card vis-metric${d.share == null ? " funnel-card-na" : ""}" role="listitem" data-vis-metric="${m}">`
      + `<div class="funnel-card-label">${esc(meta.label)} ${tip(meta.info)}</div>`
      + `<div class="funnel-card-value">${esc(fmtShare(d.share))}</div>`
      + `<div class="funnel-card-foot"><span class="vis-of">${esc(of)}</span>${delta}</div></div>`;
  }
  function chartHtml(v) {
    const W = 600, H = 120;
    if (!v.trend.length) return "";
    const lines = trendLines(v.trend, W, H);
    const n = v.trend.length;
    const x = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
    const dots = METRICS.map((m) => v.trend.map((t, i) => (t[m] == null ? "" : `<circle data-line="${m}" cx="${x(i).toFixed(1)}" cy="${(H - (t[m] / 100) * H).toFixed(1)}" r="3"><title>${esc(`${METRIC_INFO[m].label}, week of ${fmtDate(t.week)}: ${fmtShare(t[m])}`)}</title></circle>`)).join("")).join("");
    const label = v.trend.map((t) => `${fmtDate(t.week)}: ${METRICS.map((m) => `${METRIC_INFO[m].label} ${fmtShare(t[m])}`).join(", ")}`).join("; ");
    const legend = `<ul class="funnel-ai-legend vis-legend" aria-label="Lines">${METRICS.map((m) => `<li><span class="vis-swatch" data-line="${m}" aria-hidden="true"></span><span>${esc(METRIC_INFO[m].label)}</span></li>`).join("")}</ul>`;
    return `<div class="vis-trend"><h5 class="funnel-ai-sub">Weekly trend${tip("Each week's latest run, 0 to 100%.")}</h5>${legend}`
      + `<svg class="vis-chart" viewBox="-6 -6 ${W + 12} ${H + 12}" role="img" aria-label="${esc(`Weekly trend for ${v.name}: ${label}`)}" focusable="false">`
      + `<line class="vis-grid" x1="0" y1="0" x2="${W}" y2="0"/><line class="vis-grid" x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}"/><line class="vis-grid" x1="0" y1="${H}" x2="${W}" y2="${H}"/>`
      + METRICS.map((m) => lines[m].map((p) => `<polyline data-line="${m}" points="${p}"/>`).join("")).join("") + dots + `</svg>`
      + `<div class="funnel-ai-axis" aria-hidden="true"><span>${esc(fmtDate(v.trend[0].week))}</span><span>${esc(fmtDate(v.trend[n - 1].week))}</span></div></div>`;
  }
  function vendorsHtml(v) {
    const top = v.namedInstead.slice(0, 10);
    const body = top.length
      ? top.map((r) => `<tr data-vis-vendor="${esc(r.vendor)}"><th scope="row" class="funnel-ind-name-col">${esc(r.vendor)}</th><td>${esc(String(r.count))}</td><td>${esc(fmtDate(r.lastSeen))}</td></tr>`).join("")
      : `<tr><td colspan="3" class="vis-none">None recorded</td></tr>`;
    return `<div class="vis-vendors"><h5 class="funnel-ai-sub" id="funnel-vis-v-${esc(v.slug)}">Named instead${tip("Vendors named in AI answers to this industry's questions, by how many answers named them, over every run.")}</h5>`
      + `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table" aria-labelledby="funnel-vis-v-${esc(v.slug)}"><thead><tr><th scope="col" class="funnel-ind-name-col">Vendor</th><th scope="col">Answers</th><th scope="col">Last named</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }
  // PH vs Broadsign and Criteo (tickets 3HzORHZRWJdeNCzfWzxm, 5IDmxJcEnQfQpBQBCDhF; the list is
  // COMPETITORS in visibility-core.js): the latest run per surface, then every run.
  function headToHeadHtml(v) {
    if (!HEAD_TO_HEAD_INDUSTRIES.includes(v.slug)) return "";
    const h = v.headToHead;
    const head = `<h5 class="funnel-ai-sub" id="funnel-vis-h-${esc(v.slug)}">PH vs ${esc(competitorNames())}${h.latestRun ? ` · ${esc(fmtDate(h.latestRun))}` : ""}${tip(`For the latest run, per surface: the answers naming Personalisation Hub, of the answers where that was checked, and the answers naming ${competitorNames()}, each of every answer.${competitorAliasText() ? ` ${competitorAliasText()}` : ""} Below, the same for every run.`)}</h5>`;
    if (!h.surfaces.length) return `<div class="vis-h2h" data-vis-h2h="${esc(v.slug)}">${head}<span class="vis-none">Not checked yet</span></div>`;
    const lines = `<ul class="vis-hist vis-h2h-latest" aria-labelledby="funnel-vis-h-${esc(v.slug)}">`
      + h.surfaces.map((c) => `<li data-vis-h2h-surface="${esc(c.surface)}"><span class="vis-hist-surface">${esc(surfaceLabel(c.surface))}</span><b>${esc(headToHeadText(c))}</b></li>`).join("") + `</ul>`;
    const surfaces = [...new Set(h.history.flatMap((run) => run.surfaces.map((c) => c.surface)))]
      .sort((a, b) => { const i = h.surfaces.findIndex((c) => c.surface === a), j = h.surfaces.findIndex((c) => c.surface === b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b); });
    const rows = h.history.map((run) => {
      const by = new Map(run.surfaces.map((c) => [c.surface, c]));
      return `<tr data-vis-h2h-run="${esc(run.runDate)}"><th scope="row" class="funnel-ind-name-col">${esc(fmtDate(run.runDate))}</th>`
        + surfaces.map((s) => `<td data-vis-h2h-cell="${esc(s)}">${esc(by.has(s) ? headToHeadText(by.get(s), true) : "–")}</td>`).join("") + `</tr>`;
    }).join("");
    const table = `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-h2h-table" aria-label="${esc(`PH vs ${competitorNames()} by run`)}"><thead><tr><th scope="col" class="funnel-ind-name-col">Run</th>`
      + surfaces.map((s) => `<th scope="col">${esc(surfaceLabel(s))}</th>`).join("") + `</tr></thead><tbody>${rows}</tbody></table></div>`;
    return `<div class="vis-h2h" data-vis-h2h="${esc(v.slug)}">${head}${lines}${table}</div>`;
  }
  function questionsHtml(v) {
    const surfaces = [...new Set([...KNOWN_SURFACES.filter((s) => v.questionRows.some((q) => q.latest.some((r) => r.surface === s))), ...v.questionRows.flatMap((q) => q.latest.map((r) => r.surface))])];
    const head = `<th scope="col" class="funnel-ind-name-col">Question</th>` + surfaces.map((s) => `<th scope="col" data-vis-surface="${esc(s)}">${esc(surfaceLabel(s))}</th>`).join("")
      + `<th scope="col" class="funnel-ind-act-col" data-editor-only><span class="funnel-sr">Actions</span></th>`;
    const cols = 2 + surfaces.length;
    const rows = v.questionRows.map((q) => {
      const latest = new Map(q.latest.map((r) => [r.surface, r]));
      const expanded = open.has(q.id);
      const cells = surfaces.map((s) => { const r = latest.get(s); return `<td data-vis-cell="${esc(s)}"${r && r.notes ? ` title="${esc(r.notes)}"` : ""}>${esc(r ? resultText(r) : "–")}</td>`; }).join("");
      const name = `<button type="button" class="vis-q" data-vis-expand="${esc(q.id)}" aria-expanded="${expanded ? "true" : "false"}"${q.history.length ? "" : " disabled"}>`
        + `<span class="material-symbols-outlined" aria-hidden="true">${expanded ? "expand_more" : "chevron_right"}</span><span class="vis-q-text">${esc(q.text)}</span></button>`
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
    return `<div class="vis-questions"><h5 class="funnel-ai-sub" id="funnel-vis-q-${esc(v.slug)}">Questions${tip("The latest result per surface. #n is personalisationhub.com's position in the top 10. Open a question for every run.")}</h5>`
      + (v.questionRows.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table vis-qtable" aria-labelledby="funnel-vis-q-${esc(v.slug)}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
        : `<span class="vis-none">No questions yet</span>`)
      + `</div>`;
  }
  function industryHtml(v) {
    return `<div class="vis-ind" data-vis-ind="${esc(v.slug)}"><h4 class="vis-ind-name">${esc(v.name)}</h4>`
      + `<div class="vis-metrics" role="list" aria-label="${esc(`${v.name} visibility`)}">${METRICS.map((m) => metricHtml(m, v)).join("")}</div>`
      + headToHeadHtml(v)
      + `<div class="vis-grid">${chartHtml(v)}${vendorsHtml(v)}</div>`
      + questionsHtml(v) + `</div>`;
  }
  function draw() {
    if (!bound) return;
    const v = buildVisibility(questions, checks, industry);
    const add = `<button type="button" class="btn-ghost vis-add" id="funnel-vis-add" data-editor-only><span class="material-symbols-outlined" aria-hidden="true">add</span><span>Add question</span></button>`;
    const head = `<div class="funnel-ai-head vis-head"><h3 id="funnel-vis-title">Search &amp; AI visibility</h3>${tip(HELP)}${add}</div>`;
    let body;
    if (!loaded.q || !loaded.c) body = "";
    else if (!v.industries.length) body = `<span class="vis-none" data-vis-state="empty">No questions yet</span>`;
    else body = v.industries.map((i) => industryHtml(i)).join("");
    $("funnel-vis-body").innerHTML = head + body;
    if (menu && !$("funnel-vis-body").querySelector(`[data-vis-menu="${CSS.escape(menu)}"]`)) closeMenu();
  }
  // Called by the page on every render with its Industry filter (a display name, "" for all).
  function render(industryFilter) {
    bind();
    industry = industryFilter || "";
    draw();
  }
  return { start, stop, render };
}

