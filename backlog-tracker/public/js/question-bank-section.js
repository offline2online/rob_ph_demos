// Promote › Conversion Funnel › Question bank (ticket T0b8wsoUHxdQnsJwr4Hm): the master copy of
// every question answered on personalisationhub.com, each with exactly one owner page. Read-only
// here: the questions are written by the MCP tools (upsert_site_question, retire_site_question;
// functions/site-questions.js), which enforce the one-owner-page and variant rules, and
// firestore.rules refuses client writes. WordPress only displays what the bank holds: the
// one-way sync (functions/site-questions-sync.js, ticket fAppe7i1v2DIeG6vL5iS) pushes each change
// as the ph-mcp user; each question shows its sync state (synced, pending, failed, console-only),
// the header the last sync time in Sydney time, and the sync log what changed on WordPress.
// Two parts: the duplicate report (questions answered on more than one page, near-duplicate
// pairs, approved or published questions with no owner page, flagged entries) and, per owner
// page, its questions in the page's order with status and source; a question opens to its answer.
// Each question also shows where it stands with the fact check (ticket 5ZkQWpBtUpTQusW0MyrT): the
// Fact check column (a change that waits, else the marks on the live text) and, when opened, its
// industry, sources, last check, waiting change and change history. The page approves nothing.
// Rules in site-questions-core.js. No explanatory copy: help is in the info tooltips.
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, where } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import {
  normaliseEntry, duplicateReport, pagesOf, pageLabel, sourceText, STATUS_LABELS, NEAR_DUPLICATE_THRESHOLD,
  syncedPageIds, syncStateOf, sydneyTime, SYNC_LABELS,
  candidateOf, gateOf, isWaiting, marksOf, questionIndustryLabel, GATE_LABELS, MARK_LABELS, SOURCE_TYPE_LABELS,
} from "./site-questions-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
// A near-duplicate's overlap: "67%", or "50%, contains" when a short question's words are all in the other.
const overlapText = (n) => `${Math.round((Number(n.similarity) || 0) * 100)}%${n.contained ? ", contains" : ""}`;
const tip = (text) => `<span class="material-symbols-outlined funnel-info" tabindex="0" role="img" aria-label="${esc(text)}" title="${esc(text)}">info</span>`;
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
// "Updated 16 Dec 2026 by sam@ph.example" (the one-off import reads "by the import").
const updatedText = (e) => (e.updatedAt || e.updatedByEmail ? `Updated${e.updatedAt ? ` ${fmtDay(e.updatedAt)}` : ""}${e.updatedByEmail ? ` by ${e.updatedByEmail === "seed" ? "the import" : e.updatedByEmail}` : ""}` : "");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const HELP = "Every question answered on personalisationhub.com, each with exactly one owner page, so pages do not compete for the same search. The website only displays what is here. Questions are added and changed by agents over MCP: a new one starts as proposed, including the questions the weekly rankings check finds.";
const REPORT_HELP = `Questions answered on more than one page, pairs that are ${Math.round(NEAR_DUPLICATE_THRESHOLD * 100)}% or more the same words (or a short question contained in a longer one), approved or published questions with no owner page, and questions flagged as near-duplicates when they were saved. Case, punctuation, s/z spelling, contractions, hyphens and small words are ignored.`;
const PAGES_HELP = "Each owner page's questions in the order the page shows them, with status, source, fact check and sync. Fact check: every change is checked against its sources by the top Claude model before it is published. A change that names a competitor or has no source is held for Rob. While a change waits, the website keeps the live version. Open a question for its answer, sources and change history.";
const SYNC_HELP = "Questions change only here. Each change is pushed to the website's FAQ entries for pages whose FAQ section is synced; an edit made in WordPress is overwritten. Synced: the website matches. Pending: waiting to be pushed. Sync failed: not pushed, with the reason. Console only: not on a synced page, or not approved yet.";
const LOG_HELP = "What the sync changed on the website, newest first: pushed, unpublished, overwritten after an edit in WordPress, refused by the duplicate check, or failed.";
const LOG_KINDS = { push: "Pushed", unpublish: "Unpublished", drift: "Overwritten", refused: "Refused", failed: "Failed" };
const LOG_SHOWN = 30;
const EVENT_LABELS = { created: "Added", changed: "Changed", "change-proposed": "Change asked for", "retire-requested": "Retirement asked for", "take-off-requested": "Removal from its page asked for", "taken-off": "Taken off its page", reviewed: "Fact checked", published: "Published", retired: "Retired", decided: "Decided", withdrawn: "Change withdrawn" };
const FIELD_LABELS = { question: "Question", answer: "Answer", sources: "Sources", status: "Status", ownerPath: "Page", ownerPageId: "Page id", order: "Order", parentId: "Variant of", slugs: "Slugs", industry: "Industry" };
const iso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : typeof v === "string" ? v : null);

// An answer with its [text](/path/) links as links.
function answerHtml(answer) {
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

export function mountQuestionBankSection({ db, $, steady }) {
  let entries = [], loaded = false, unsub = null, bound = false;
  let records = {}, syncPages = [], syncState = {}, syncLog = [], unsubSync = [];
  const history = {}; // question id -> its history records, read when it is opened
  const open = new Set(); // expanded question ids
  const fold = new Set(["same"]); // open parts: "same", "near", "nopage", "flagged", and "page:<path>"

  function start() {
    if (unsub) return;
    unsub = onSnapshot(collection(db, "siteQuestions"), (snap) => { entries = snap.docs.map((d) => normaliseEntry(d.id, d.data())); loaded = true; for (const id of open) readHistory(id); liveDraw(); },
      (err) => console.warn("backlog-tracker: question bank", err));
    const warn = (err) => console.warn("backlog-tracker: question bank sync", err);
    unsubSync = [
      onSnapshot(collection(db, "siteQuestionSync"), (snap) => { records = {}; for (const d of snap.docs) records[d.id] = d.data() || {}; liveDraw(); }, warn),
      onSnapshot(collection(db, "siteQuestionPages"), (snap) => { syncPages = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })); liveDraw(); }, warn),
      onSnapshot(doc(db, "consoleConfig", "siteQuestionSync"), (snap) => { syncState = (snap && typeof snap.data === "function" && snap.data()) || {}; liveDraw(); }, warn),
      onSnapshot(query(collection(db, "siteQuestionSyncLog"), orderBy("at", "desc"), limit(LOG_SHOWN)), (snap) => { syncLog = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })); liveDraw(); }, warn),
    ];
  }
  function stop() { if (unsub) unsub(); unsub = null; for (const u of unsubSync) u(); unsubSync = []; }

  function bind() {
    if (bound) return;
    bound = true;
    $("funnel-qb").addEventListener("click", (ev) => {
      const t = ev.target;
      const f = t.closest("[data-qb-fold]");
      if (f) {
        const k = f.dataset.qbFold;
        if (fold.has(k)) fold.delete(k); else fold.add(k);
        draw();
        const again = $("funnel-qb-body").querySelector(`[data-qb-fold="${CSS.escape(k)}"]`);
        if (again) again.focus();
        return;
      }
      const exp = t.closest("[data-qb-expand]");
      if (exp) {
        const id = exp.dataset.qbExpand;
        if (open.has(id)) open.delete(id); else { open.add(id); readHistory(id); }
        draw();
        const again = $("funnel-qb-body").querySelector(`[data-qb-expand="${CSS.escape(id)}"]`);
        if (again) again.focus();
      }
    });
  }

  // A fold heading: a button that opens and closes one part.
  function foldHead(key, label, count, help, level = "h5") {
    const isOpen = fold.has(key);
    const bodyId = `funnel-qb-f-${key.replace(/[^a-z0-9]+/gi, "-")}`;
    return { isOpen, bodyId, html: `<${level} class="funnel-ai-sub"><button type="button" class="vis-fold" data-qb-fold="${esc(key)}" aria-expanded="${isOpen ? "true" : "false"}" aria-controls="${esc(bodyId)}">`
      + `<span class="material-symbols-outlined" aria-hidden="true">${isOpen ? "expand_more" : "chevron_right"}</span><span>${esc(label)}</span><span class="vis-pill" data-qb-count="${esc(key)}">${esc(String(count))}</span></button>${help ? tip(help) : ""}</${level}>` };
  }
  const pagesCell = (pages) => pages.map((p) => `<span class="qb-page" data-qb-page="${esc(p.path)}">${esc(pageLabel(p.path) || "No page")}</span>`).join(`<span aria-hidden="true">, </span>`);

  function reportHtml(r) {
    const parts = [];
    const same = foldHead("same", "Same question on more than one page", r.sameQuestion.length, "Each of these is answered on every page listed. Keep it on one owner page; retire it elsewhere, or word the others as narrower variants.");
    parts.push(`<div class="qb-part" data-qb-part="same">${same.html}<div id="${same.bodyId}"${same.isOpen ? "" : " hidden"}>`
      + (r.sameQuestion.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table qb-table" aria-label="Same question on more than one page"><thead><tr><th scope="col" class="funnel-ind-name-col">Question</th><th scope="col">Pages</th></tr></thead><tbody>`
          + r.sameQuestion.map((g) => `<tr data-qb-same="${esc(g.key)}"><th scope="row" class="funnel-ind-name-col">${esc(g.question)}</th><td>${pagesCell(g.pages)}</td></tr>`).join("") + `</tbody></table></div>`
        : `<span class="vis-none">None</span>`) + `</div></div>`);
    const near = foldHead("near", "Near-duplicates", r.nearDuplicates.length, `Pairs of questions that share ${Math.round(NEAR_DUPLICATE_THRESHOLD * 100)}% or more of their words, or where every word of a short question is in the other ("contains"). Mark one as a variant of the other, or reword it.`);
    parts.push(`<div class="qb-part" data-qb-part="near">${near.html}<div id="${near.bodyId}"${near.isOpen ? "" : " hidden"}>`
      + (r.nearDuplicates.length
        ? `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table qb-table" aria-label="Near-duplicates"><thead><tr><th scope="col" class="funnel-ind-name-col">Question</th><th scope="col">Pages</th><th scope="col">Similar question</th><th scope="col">Pages</th><th scope="col">Overlap</th></tr></thead><tbody>`
          + r.nearDuplicates.map((n) => `<tr data-qb-near="${esc(`${n.a.id}|${n.b.id}`)}"><th scope="row" class="funnel-ind-name-col">${esc(n.a.question)}</th><td>${pagesCell(n.aPages)}</td><td>${esc(n.b.question)}</td><td>${pagesCell(n.bPages)}</td><td>${esc(overlapText(n))}</td></tr>`).join("") + `</tbody></table></div>`
        : `<span class="vis-none">None</span>`) + `</div></div>`);
    const none = foldHead("nopage", "No owner page", r.noPage.length, "Approved or published questions with no owner page path or WordPress page id.");
    parts.push(`<div class="qb-part" data-qb-part="nopage">${none.html}<div id="${none.bodyId}"${none.isOpen ? "" : " hidden"}>`
      + (r.noPage.length ? `<ul class="vis-hist">${r.noPage.map((e) => `<li data-qb-nopage="${esc(e.id)}"><b>${esc(e.question)}</b><span class="vis-hist-more">${esc(STATUS_LABELS[e.status])}${e.path ? ` · ${esc(e.path)}` : ""}</span></li>`).join("")}</ul>` : `<span class="vis-none">None</span>`)
      + `</div></div>`);
    if (r.flagged.length) {
      const byId = new Map(entries.map((e) => [e.id, e]));
      const fl = foldHead("flagged", "Flagged as near-duplicates", r.flagged.length, "Saved with a near-duplicate. Mark it as a variant or reword it.");
      parts.push(`<div class="qb-part" data-qb-part="flagged">${fl.html}<div id="${fl.bodyId}"${fl.isOpen ? "" : " hidden"}><ul class="vis-hist">`
        + r.flagged.map((e) => `<li data-qb-flagged="${esc(e.id)}"><b>${esc(e.question)}</b><span class="vis-hist-more">${esc(e.nearDuplicates.map((n) => `${(byId.get(n.id) || {}).question || n.id} (${overlapText(n)})`).join("; "))}</span></li>`).join("")
        + `</ul></div></div>`);
    }
    return `<div class="qb-report" data-qb-report><h4 class="funnel-ai-sub" id="funnel-qb-report-title">Duplicate report${tip(REPORT_HELP)}</h4>${parts.join("")}</div>`;
  }

  // The Sync cell: the state as a pill; a failure says why underneath.
  function syncCell(e, synced) {
    const s = syncStateOf(e, records[e.id], synced);
    const title = s.state === "synced" && s.syncedAt ? `Last synced ${sydneyTime(iso(s.syncedAt))}` : s.reason;
    return `<td data-qb-sync-cell><span class="vis-pill" data-qb-sync="${esc(s.state)}"${title ? ` title="${esc(title)}"` : ""}>${esc(SYNC_LABELS[s.state])}</span>`
      + (s.state === "failed" && s.reason ? `<span class="qb-sync-reason" data-qb-sync-reason>${esc(s.reason)}</span>` : "") + `</td>`;
  }
  const waitingLabel = (p) => (p.retire ? "Retirement waiting" : p.offPage ? "Removal waiting" : "Change waiting");
  // The Fact check cell: the change that waits, else what is marked on the live text, else Passed.
  function checkCell(e) {
    const states = e.status === "retired" ? [] : isWaiting(e) ? [[gateOf(e).state, GATE_LABELS[gateOf(e).state]]] : marksOf(e).map((m) => [m, MARK_LABELS[m]]);
    const pills = (states.length ? states : [["clear", GATE_LABELS.clear]]).map(([k, label]) => `<span class="vis-pill" data-qb-check="${esc(k)}">${esc(label)}</span>`).join("");
    return `<td data-qb-check-cell>${pills}${e.pending ? `<span class="qb-check-note" data-qb-waiting>${esc(waitingLabel(e.pending))}</span>` : ""}</td>`;
  }
  const sourcesHtml = (list) => list.map((s) => `<li data-qb-src="${esc(s.kind)}"><a href="${esc(/^https:\/\//.test(s.url) ? s.url : "#")}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a><span class="vis-hist-more">${esc([SOURCE_TYPE_LABELS[s.kind], s.kind === "external" ? s.publisher : ""].filter(Boolean).join(" · "))}</span></li>`).join("");
  const reviewText = (r) => [r.reason, r.model, r.checkedAt ? fmtDay(r.checkedAt) : ""].filter(Boolean).join(" · ");
  const part = (label, html) => `<div class="qb-detail"><b>${esc(label)}</b>${html}</div>`;
  const valueText = (k, v) => (v == null || v === "" ? "none" : k === "sources" ? (v.length ? v.map((s) => s.title || s.url).join(", ") : "none") : k === "status" ? STATUS_LABELS[v] || v : k === "industry" ? questionIndustryLabel(v) : Array.isArray(v) ? v.join(", ") || "none" : String(v));
  // What an opened question shows under its answer.
  function detailHtml(e) {
    const out = [part("Industry", `<span>${esc(questionIndustryLabel(e.industry))}</span>`), part("Sources", e.sources.length ? `<ul class="vis-hist">${sourcesHtml(e.sources)}</ul>` : `<span class="vis-none">None</span>`)];
    if (!e.pending && e.review && !marksOf(e).includes("unchecked")) out.push(part("Fact check", `<span data-qb-review>${esc(reviewText(e.review))}</span>`));
    if (e.pending) {
      const c = candidateOf(e), g = gateOf(e), p = e.pending;
      const body = p.retire ? "" : (p.changes.question ? `<div class="qb-answer">${esc(c.question)}</div>` : "") + (p.changes.answer ? `<div class="qb-answer">${answerHtml(c.answer)}</div>` : "") + (p.changes.sources ? `<ul class="vis-hist">${sourcesHtml(c.sources)}</ul>` : "");
      out.push(part(waitingLabel(p), `<div data-qb-change>${body}<span class="vis-hist-more">${esc([GATE_LABELS[g.state], ...g.holds.filter((h) => MARK_LABELS[h.kind]).map((h) => MARK_LABELS[h.kind]), p.author ? p.author.why : "", g.review ? reviewText(g.review) : "", g.decision ? g.decision.comment : ""].filter(Boolean).join(" · "))}</span></div>`));
    }
    const h = history[e.id];
    if (h && h.length) {
      out.push(part("History", `<ul class="vis-hist" data-qb-history>${h.map((x) => {
        const fields = Object.keys({ ...(x.before || {}), ...(x.after || {}) }).filter((k) => FIELD_LABELS[k]);
        const text = fields.map((k) => (x.before && k in x.before ? `${FIELD_LABELS[k]}: ${valueText(k, x.before[k])} → ${valueText(k, (x.after || {})[k])}` : `${FIELD_LABELS[k]}: ${valueText(k, x.after[k])}`));
        const said = x.event === "reviewed" && x.review ? [`${{ pass: "Passed", fail: "Failed", "needs-rob": "Needs Rob" }[x.review.result] || ""}`, x.review.reason, x.review.model] : x.event === "decided" && x.decision ? [x.decision.decision === "approved" ? "Approved" : "Sent back", x.decision.comment] : [];
        return `<li data-qb-event="${esc(x.event)}"><b>${esc(EVENT_LABELS[x.event] || x.event)}</b><span class="vis-hist-more">${esc([sydneyTime(iso(x.at)), x.by === "seed" ? "the import" : x.by, x.why, ...said, ...text].filter(Boolean).join(" · "))}</span></li>`;
      }).join("")}</ul>`));
    }
    return out.join("");
  }
  // Read again each time a question is opened or changes while open.
  function readHistory(id) {
    getDocs(query(collection(db, "siteQuestionHistory"), where("entryId", "==", id))).then((snap) => {
      history[id] = snap.docs.map((d) => d.data() || {}).sort((a, b) => String(iso(b.at)).localeCompare(String(iso(a.at))));
      liveDraw();
    }, (err) => console.warn("backlog-tracker: question bank history", err));
  }
  function syncedText(e, synced) {
    const s = syncStateOf(e, records[e.id], synced);
    return s.syncedAt ? `Last synced ${sydneyTime(iso(s.syncedAt))}` : "";
  }

  function logHtml() {
    const key = "synclog";
    const head = foldHead(key, "Sync log", syncLog.length, LOG_HELP);
    const body = syncLog.length
      ? `<ul class="vis-hist">${syncLog.map((l) => {
        const q = (entries.find((e) => e.id === l.entryId) || {}).question || l.bankId || (l.wpPostId ? `WordPress entry ${l.wpPostId}` : "");
        const more = [sydneyTime(iso(l.at)), l.reason, ...(Array.isArray(l.changes) ? l.changes : [])].filter(Boolean).join(" · ");
        return `<li data-qb-log="${esc(l.kind || "")}"><b>${esc(LOG_KINDS[l.kind] || l.kind || "")}: ${esc(q)}</b><span class="vis-hist-more">${esc(more)}</span></li>`;
      }).join("")}</ul>`
      : `<span class="vis-none">Nothing synced yet</span>`;
    return `<div class="qb-part" data-qb-part="synclog">${head.html}<div id="${head.bodyId}"${head.isOpen ? "" : " hidden"}>${body}</div></div>`;
  }

  function pageHtml(p, byId, synced) {
    const key = `page:${p.path}`;
    const label = `${pageLabel(p.path) || "No page"}${p.pageId ? ` · page ${p.pageId}` : ""}${p.pageId && synced.has(p.pageId) ? " · synced to the website" : ""}`;
    const head = foldHead(key, label, p.entries.length, "");
    let body = "";
    if (head.isOpen) {
      body = `<div class="funnel-ind-scroll"><table class="funnel-ind-table vis-table qb-table" aria-label="${esc(`Questions on ${pageLabel(p.path) || "no page"}`)}"><thead><tr><th scope="col">#</th><th scope="col" class="funnel-ind-name-col">Question</th><th scope="col">Status</th><th scope="col">Source</th><th scope="col">Fact check</th><th scope="col">Sync</th></tr></thead><tbody>`
        + p.entries.map((e) => {
          const expanded = open.has(e.id);
          const parent = e.parentId ? byId.get(e.parentId) : null;
          const pills = (e.section === "key-facts" ? `<span class="vis-pill" data-qb-section="key-facts">Key facts</span>` : "")
            + (parent ? `<span class="vis-pill" data-qb-variant="${esc(parent.id)}" title="${esc(`Variant of: ${parent.question} (${pageLabel(parent.ownerPath)})`)}">Variant</span>` : "")
            + (e.flag ? `<span class="vis-pill" data-qb-flag title="${esc("Near-duplicate: mark as a variant or reword")}">Near-duplicate</span>` : "");
          const q = `<button type="button" class="vis-q" data-qb-expand="${esc(e.id)}" aria-expanded="${expanded ? "true" : "false"}"><span class="material-symbols-outlined" aria-hidden="true">${expanded ? "expand_more" : "chevron_right"}</span><span class="vis-q-text">${esc(e.question)}</span></button>${pills}`;
          const row = `<tr data-qb-question="${esc(e.id)}"><td data-qb-order>${esc(String(e.order))}</td><th scope="row" class="funnel-ind-name-col">${q}</th><td data-qb-status="${esc(e.status)}">${esc(STATUS_LABELS[e.status])}</td><td data-qb-source="${esc(e.source.kind)}">${esc(sourceText(e.source))}</td>${checkCell(e)}${syncCell(e, synced)}</tr>`;
          const more = expanded
            ? `<tr class="vis-hist-row" data-qb-answer="${esc(e.id)}"><td></td><td colspan="5"><div class="qb-answer">${answerHtml(e.answer)}</div>${detailHtml(e)}`
              + `<span class="vis-hist-more">${esc([e.slugs.length ? e.slugs.join(", ") : "", updatedText(e), syncedText(e, synced)].filter(Boolean).join(" · "))}</span>`
              + `</td></tr>`
            : "";
          return row + more;
        }).join("") + `</tbody></table></div>`;
    }
    return `<div class="qb-pg" data-qb-pg="${esc(p.path)}">${head.html}<div id="${head.bodyId}"${head.isOpen ? "" : " hidden"}>${body}</div></div>`;
  }

  // New data waits for the reader to stop scrolling (steady-render.js); a fold redraws at once.
  function liveDraw() { steady.whenStill("question-bank", drawNow); }
  function draw() { steady.keepPlace(drawNow); }
  function drawNow() {
    if (!bound) return;
    const live = entries.filter((e) => e.status !== "retired");
    const pages = pagesOf(entries);
    const count = loaded && live.length ? `<span class="vis-of" data-qb-total>${esc(`${plural(live.length, "question")} on ${plural(pages.filter((p) => p.path).length, "page")}`)}</span>` : "";
    const lastRun = iso(syncState.lastRunAt);
    const syncNote = loaded && live.length ? `<span class="vis-of" data-qb-last-sync>${esc(lastRun ? `Last sync ${sydneyTime(lastRun)}` : "Not synced yet")}</span>${tip(SYNC_HELP)}` : "";
    const head = `<div class="funnel-ai-head vis-head"><h3 id="funnel-qb-title">Question bank</h3>${tip(HELP)}${count}${syncNote}</div>`;
    let body;
    if (!loaded) body = "";
    else if (!live.length) body = `<span class="vis-none" data-qb-state="empty">No questions yet</span>`;
    else {
      const byId = new Map(entries.map((e) => [e.id, e]));
      const synced = syncedPageIds(syncPages);
      body = reportHtml(duplicateReport(entries))
        + `<div class="qb-pages" data-qb-pages><h4 class="funnel-ai-sub" id="funnel-qb-pages-title">By page${tip(PAGES_HELP)}</h4>${pages.map((p) => pageHtml(p, byId, synced)).join("")}</div>`
        + `<div class="qb-sync" data-qb-sync-log>${logHtml()}</div>`;
    }
    steady.setHtml($("funnel-qb-body"), head + body);
  }
  function render() { bind(); draw(); }
  return { start, stop, render };
}
