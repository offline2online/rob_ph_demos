// Promote › License Manager (#promote/license-manager): one row per buyer AWS
// account (ticket Rl7ZQICSrSg80xLmTeLv), with its company, licence (Trial / Paid /
// Trial + Paid / No active licence), trial end, TAM company or lead and onboarding.
// Each row opens a dropdown (a full-width row under it in the grid; AG Grid
// Community has no master/detail) listing the account's licences from AWS License
// Manager, with View terms, and its AWS Marketplace agreements, ended, cancelled
// and replaced ones included. A summary at the top counts accounts on a free trial
// only, on paid, the licences and the trials ending in 14 days (PH's own AWS
// account left out); pressing a figure filters the table. Rules are in
// licences-core.js.
// Reads `licences` (functions/marketplace-agreements.js), `licenceTerms`
// (functions/license-manager.js), `awsAccounts` (what people added per account),
// its status (consoleConfig/licenceSync), `prospects`, `prospectCompanies` and
// `leads`. Sync, a company name and the TAM / lead links go through
// /partnerCentral/v1/licences/… (editors and admins). Read-only towards AWS:
// nothing on the page creates, edits, extends, renews or deletes a licence term or
// an agreement; a company name and a link are console data only.
// No explanatory copy on the page: help is in the info tooltip.
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { loadAgGrid } from "./docs-grid.js";
import { normaliseLead } from "./leads-core.js";
import { normaliseProspect } from "./prospects-core.js";
import {
  normaliseLicence, normaliseLicenceTerms, normaliseAwsAccount, buildAccountRows, accountSummary, filterAccountRows, isActiveLicence, isActiveAgreement,
  syncStatusView, trialEndsView, entitlementText, MATCH, MATCH_LABELS, ONBOARDING_LABELS, FIGURES, PH_OWN_LABEL, ENDING_SOON_DAYS,
} from "./licences-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const $ = (id) => document.getElementById(id);
const fmtTime = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const LICENCE_TONE = { trial: "info", paid: "ok", both: "ok", unknown: "", none: "" };
const ROW_HEIGHT = 56;
const accountLabel = (r) => (r.own ? PH_OWN_LABEL : r.company || (r.awsAccountId ? `AWS account ${r.awsAccountId}` : "this account"));
const agreementTitle = (s) => { const v = String(s || "").toLowerCase(); return v ? v.charAt(0).toUpperCase() + v.slice(1) : "Unknown"; };

export function mountLicencesPage({ db, canEdit = () => false, apiHeaders, openLead = () => {}, runDelete }) {
  let licences = [], terms = [], accounts = [], prospects = [], companies = [], leads = [], syncDoc = null;
  let all = { rows: [], review: [], noAccount: [] }, shown = [], tab = "all", busy = "", notice = "", failure = "", openTerms = "";
  let figure = "", showAll = false, hideOwn = false, query = "", naming = "";
  const expanded = new Set(), heights = new Map();
  let unsubs = [], started = false, built = false, api = null, gridLoading = null, reviewDrawn = "", renderQueued = false;

  // Naming an account's company, in its row: a small input in the Company cell. While it is open
  // the grid isn't redrawn by data updates, so typing is never thrown away.
  function startNaming(id) {
    if (!api || naming) return;
    const node = api.getRowNode(id);
    if (!node) return;
    naming = id;
    api.refreshCells({ rowNodes: [node], columns: ["company"], force: true });
    setTimeout(() => { const i = $("licences-grid").querySelector(".licences-name-input"); if (i) { i.focus(); i.select(); } }, 0);
  }
  function stopNaming(save, value) {
    if (!naming) return;
    const r = all.rows.find((x) => x.id === naming);
    naming = "";
    if (save && r) nameAccount(r.awsAccountId, value);
    render();
  }

  function start() {
    if (started) return;
    started = true;
    const watch = (name, apply) => unsubs.push(onSnapshot(collection(db, name), (snap) => { apply(snap.docs.map((d) => ({ id: d.id, data: d.data() }))); render(); },
      (err) => console.warn("backlog-tracker: license manager", name, err)));
    watch("licences", (list) => { licences = list.map((r) => normaliseLicence(r.id, r.data)); });
    watch("licenceTerms", (list) => { terms = list.map((r) => normaliseLicenceTerms(r.id, r.data)); });
    watch("awsAccounts", (list) => { accounts = list.map((r) => normaliseAwsAccount(r.id, r.data)); });
    watch("prospects", (list) => { prospects = list.map((r) => normaliseProspect(r.id, r.data)); });
    watch("prospectCompanies", (list) => { companies = list; });
    watch("leads", (list) => { leads = list.map((r) => normaliseLead(r.id, r.data)); });
    unsubs.push(onSnapshot(doc(db, "consoleConfig", "licenceSync"), (snap) => { syncDoc = snap.exists() ? snap.data() : null; render(); },
      (err) => console.warn("backlog-tracker: license manager sync status", err)));
  }

  async function post(path, body) {
    const resp = await fetch(`/partnerCentral/v1/licences/${path}`, { method: "POST", headers: await apiHeaders(), body: JSON.stringify(body || {}) });
    const out = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(out.error || `HTTP ${resp.status}`);
    return out;
  }
  async function act(running, fn, done, fail) {
    if (busy) return;
    busy = running; failure = ""; notice = ""; render();
    try { await fn(); notice = typeof done === "function" ? done() : done; } catch (err) { failure = `${fail}: ${err && err.message ? err.message : err}`; }
    busy = ""; render();
  }
  function sync() {
    let out = null;
    return act("sync", async () => { notice = "Syncing from AWS Marketplace…"; render(); out = await post("sync"); }, () => {
      const lt = out.licenceTerms;
      if (lt && lt.ok === false) failure = `AWS License Manager couldn't be read: ${lt.error}. The licence terms shown are from the last good sync.`;
      return `Synced ${out.count} ${out.count === 1 ? "agreement" : "agreements"}${out.contactErrors ? `; contacts couldn't be read for ${out.contactErrors}` : ""}`
        + (lt && lt.ok ? ` and ${lt.count} ${lt.count === 1 ? "licence" : "licences"} from AWS License Manager.` : ".");
    }, "Sync failed");
  }
  // What people add to an account is shown at once and confirmed by the snapshot; a failure puts it back.
  function saveAccount(accountId, fields, done) {
    const before = accounts.find((a) => a.accountId === accountId) || null;
    const optimistic = { accountId, companyName: "", prospectId: "", leadId: "", ...(before || {}), ...fields };
    return act("account", async () => {
      accounts = [...accounts.filter((a) => a.accountId !== accountId), optimistic]; render();
      try { await post("account", { accountId, ...fields }); } catch (err) { accounts = [...accounts.filter((a) => a.accountId !== accountId), ...(before ? [before] : [])]; throw err; }
    }, done, "Couldn't save");
  }
  function nameAccount(accountId, name) {
    const v = String(name == null ? "" : name).trim().slice(0, 120);
    const was = (accounts.find((a) => a.accountId === accountId) || {}).companyName || "";
    if (v === was) return;
    saveAccount(accountId, { companyName: v }, v ? `Company name saved for AWS account ${accountId}.` : `Company name cleared for AWS account ${accountId}.`);
  }
  function linkAccount(accountId, prospectId) {
    const p = prospects.find((x) => x.id === prospectId);
    saveAccount(accountId, { prospectId }, `Linked to ${p ? `${p.name}${p.country ? ` · ${p.country}` : ""}` : "the TAM company"}.`);
  }
  function linkLead(accountId, leadId) {
    const l = leads.find((x) => x.id === leadId);
    saveAccount(accountId, { leadId }, `Linked to the lead ${l && l.company && l.company.name ? l.company.name : ""}.`.replace(" .", "."));
  }
  // Easy to put back, so it doesn't ask; the link stays on the page until the server has removed it (delete-flow.js).
  function unlink(row, button) {
    if (!row.manual || busy) return;
    const accountId = row.awsAccountId;
    return runDelete({
      key: `licences/${row.id}/link`, button,
      onStart: () => { failure = ""; notice = ""; },
      remove: () => (row.manual === "account"
        ? post("account", { accountId, prospectId: "", leadId: "" })
        : Promise.all(row.manualAgreementIds.map((id) => post("link", { agreementId: id, prospectId: "" })))),
      after: () => {
        if (row.manual === "account") accounts = accounts.map((a) => (a.accountId === accountId ? { ...a, prospectId: "", leadId: "" } : a));
        notice = "Link removed."; render();
      },
      busyText: "Removing link…", doneText: "Link removed", failTitle: "Couldn't unlink", kept: "The link is still there",
    });
  }
  async function copyId(id) {
    try { await navigator.clipboard.writeText(id); notice = `Copied AWS account ID ${id}.`; }
    catch {
      const t = document.createElement("textarea"); t.value = id; t.setAttribute("readonly", ""); t.style.position = "absolute"; t.style.left = "-9999px";
      document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch { ok = false; }
      t.remove();
      notice = ok ? `Copied AWS account ID ${id}.` : `AWS account ID ${id}`;
    }
    failure = ""; render();
  }

  // ── The grid ──
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const pill = (text, tone, cls = "") => { const w = el("span", `licences-pill${cls ? ` ${cls}` : ""}`); w.dataset.tone = tone || ""; w.appendChild(el("span", "licences-pill-dot")); w.appendChild(el("span", "ace-trunc", text)); return w; };
  const pillHtml = (text, tone) => `<span class="licences-pill" data-tone="${esc(tone || "")}"><span class="licences-pill-dot"></span><span>${esc(text)}</span></span>`;
  const iconBtn = (icon, label, act, cls = "") => { const b = el("button", `licences-icon-btn${cls ? ` ${cls}` : ""}`); b.type = "button"; b.dataset.act = act; b.setAttribute("aria-label", label); b.title = label; b.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span>`; return b; };
  function columns() {
    const muted = (t) => el("span", "ace-none ace-trunc", t);
    const expander = (p) => {
      const r = p.data;
      if (r.kind !== "account") return el("span");
      const open = expanded.has(r.id);
      const b = iconBtn(open ? "expand_less" : "expand_more", `${open ? "Hide" : "Show"} licences and agreements for ${accountLabel(r)}`, "expand", "licences-expand");
      b.setAttribute("aria-expanded", open ? "true" : "false"); b.dataset.row = r.id;
      return b;
    };
    const company = (p) => {
      const r = p.data;
      if (naming && r.id === naming) {
        const i = el("input", "licences-name-input"); i.type = "text"; i.maxLength = 120; i.value = r.companyName || "";
        i.placeholder = "Company name"; i.setAttribute("aria-label", `Company name for AWS account ${r.awsAccountId}`); i.autocomplete = "off";
        let done = false;
        const finish = (save) => { if (done) return; done = true; stopNaming(save, i.value); };
        i.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); finish(true); } else if (e.key === "Escape") { e.preventDefault(); finish(false); } });
        i.addEventListener("blur", () => finish(true));
        return i;
      }
      const w = el("span", "licences-company");
      const name = r.company ? el("span", `ace-trunc licences-company-name${r.own ? " is-own" : ""}`, r.company) : muted(r.kind === "account" ? "No company name" : "Company not given");
      w.appendChild(name);
      if (r.kind === "lead") w.appendChild(pill(MATCH_LABELS[MATCH.awaiting], "", "licences-pill-sm"));
      if (r.kind === "account" && !r.own && canEdit()) {
        const b = iconBtn("edit_note", `Name the company for AWS account ${r.awsAccountId}`, "name", "licences-name-btn");
        b.dataset.row = r.id; b.dataset.editorOnly = "";
        w.appendChild(b);
      }
      return w;
    };
    const account = (p) => {
      const r = p.data;
      if (!r.awsAccountId) return muted(r.kind === "lead" ? "No agreement yet" : "No AWS account");
      const w = el("span", "licences-account");
      w.appendChild(el("span", "licences-account-id", r.awsAccountId));
      const b = iconBtn("content_copy", `Copy AWS account ID ${r.awsAccountId}`, "copy", "licences-copy");
      b.dataset.account = r.awsAccountId;
      w.appendChild(b);
      return w;
    };
    const licence = (p) => {
      const r = p.data;
      if (r.kind !== "account") return el("span");
      return pill(r.licenceKind, LICENCE_TONE[r.licenceState], "licences-licence");
    };
    const trialEnds = (p) => {
      const v = trialEndsView(p.data.trialEndMs);
      if (!v.text) return el("span");
      const w = el("span", `ace-trunc licences-trial-end${v.tone ? ` is-${v.tone}` : ""}`, v.text);
      if (v.tone) w.dataset.tone = v.tone;
      return w;
    };
    const tam = (p) => {
      const r = p.data;
      if (r.own) return el("span");
      if (!r.prospectId && !r.leadId) return r.match === MATCH.review ? pill(MATCH_LABELS[MATCH.review], "warn", "licences-pill-sm") : muted("Not linked");
      const w = el("span", "licences-tam");
      if (r.prospectId) w.appendChild(el("span", "ace-trunc", r.prospectCountry ? `${r.prospectName} · ${r.prospectCountry}` : r.prospectName));
      if (r.leadId) {
        const b = el("button", "ace-lead licences-lead-btn", r.prospectId ? "Lead" : r.leadName || "Lead card"); b.type = "button"; b.dataset.act = "lead"; b.dataset.leadId = r.leadId;
        b.setAttribute("aria-label", `Open the lead card for ${r.leadName || accountLabel(r)}`);
        w.appendChild(b);
      }
      return w;
    };
    const onboarding = (p) => {
      const v = p.data.onboarding;
      return v ? pill(ONBOARDING_LABELS[v], v === "ready" ? "ok" : "warn") : el("span");
    };
    return [
      { colId: "expand", headerName: "", width: 56, minWidth: 56, maxWidth: 56, resizable: false, cellRenderer: expander, cellClass: "licences-expand-cell" },
      { colId: "company", field: "company", headerName: "Company", minWidth: 200, flex: 1.5, cellRenderer: company, tooltipValueGetter: (p) => (p.data && p.data.company) || "" },
      { colId: "account", field: "awsAccountId", headerName: "AWS account ID", minWidth: 190, flex: 1, cellRenderer: account },
      { colId: "licence", field: "licenceKind", headerName: "Licence", minWidth: 170, flex: 1, cellRenderer: licence,
        tooltipValueGetter: (p) => (p.data && p.data.terms ? p.data.terms.map((t) => `${t.licenceType}: ${t.licenceName || t.productName || t.licenceArn} (${t.status || "status unknown"})`).join("\n") : "") },
      { colId: "trialEnds", field: "trialEndMs", headerName: "Trial ends", minWidth: 130, flex: 0.8, cellRenderer: trialEnds, tooltipValueGetter: (p) => (p.data ? trialEndsView(p.data.trialEndMs).label || "" : "") },
      { colId: "tam", headerName: "TAM company / lead", minWidth: 200, flex: 1.3, valueGetter: (p) => (p.data ? p.data.prospectName || p.data.leadName : ""), cellRenderer: tam, tooltipValueGetter: (p) => (p.data ? p.data.how : "") },
      { colId: "onboarding", field: "onboarding", headerName: "Onboarding", minWidth: 180, flex: 1, cellRenderer: onboarding },
    ];
  }

  // ── The dropdown: the account's licences, agreements and links ──
  function detailHtml(r) {
    const edit = canEdit();
    const lic = r.terms.length
      ? r.terms.map((t) => {
        const active = isActiveLicence(t);
        const end = trialEndsView(t.endMs);
        const type = t.licenceType === "Unknown" ? "Licence (type unknown)" : `${t.licenceType} licence`;
        const ents = t.entitlements.map(entitlementText).join(" · ");
        const when = end.text ? `${t.licenceType === "Trial" ? "Trial ends" : "Valid until"} <span class="licences-trial-end${end.tone ? ` is-${end.tone}` : ""}"${end.tone ? ` data-tone="${end.tone}"` : ""}>${esc(end.text)}</span>` : "";
        return `<div class="ap-row licences-detail-row" data-licence="${esc(t.id)}"><div class="ap-row-main">`
          + `<div class="licences-detail-line">${pillHtml(type, active ? (t.licenceType === "Trial" ? "info" : "ok") : "")}<span class="licences-detail-status">${esc(t.status || "Status unknown")}</span></div>`
          + `<div class="ap-row-sub">${[when, ents ? esc(ents) : ""].filter(Boolean).join(" · ")}</div></div>`
          + `<div class="ap-row-actions"><button type="button" class="btn-ghost licences-terms-btn" data-act="terms" data-terms="${esc(t.id)}" aria-label="View the ${esc(type.toLowerCase())} terms for ${esc(accountLabel(r))}">View terms</button></div></div>`;
      }).join("")
      : `<div class="ap-row"><span class="ace-none">No licence from AWS License Manager for this account.</span></div>`;
    const agr = r.agreements.length
      ? r.agreements.map((a) => `<div class="ap-row licences-detail-row" data-agreement="${esc(a.agreementId)}"><div class="ap-row-main">`
        + `<div class="licences-detail-line"><span class="licences-agreement-id">${esc(a.agreementId)}</span>${pillHtml(agreementTitle(a.status), isActiveAgreement(a) ? "ok" : "")}</div>`
        + `<div class="ap-row-sub">${esc([a.startMs ? `From ${fmtDate(a.startMs)}` : "", a.endMs ? `to ${fmtDate(a.endMs)}` : ""].filter(Boolean).join(" ") || "No dates on the agreement")}</div></div></div>`).join("")
      : `<div class="ap-row"><span class="ace-none">No AWS Marketplace agreement for this account.</span></div>`;
    const who = [r.contactName, r.contactEmail].filter(Boolean);
    const facts = [
      ["Contact", who.length ? `${esc(who.join(" · "))}${r.contactEmail ? ` <a class="ace-mail" href="mailto:${esc(r.contactEmail)}" aria-label="Email ${esc(r.contactName || r.contactEmail)}"><span class="material-symbols-outlined" aria-hidden="true">email</span></a>` : ""}` : `<span class="ace-none">No contact on the agreements</span>`],
      ["Country", r.country ? esc(r.country) : ""],
      ["Linked", r.own ? "" : esc(r.match === MATCH.linked ? r.how : MATCH_LABELS[r.match] || "")],
    ].filter(([, v]) => v).map(([k, v]) => `<div class="ap-row"><span class="ap-row-label">${k}</span><span class="ap-row-value">${v}</span></div>`).join("")
      + (r.contactsError ? `<div class="ap-row"><span class="licences-review-error">Contacts couldn't be read: ${esc(r.contactsError)}</span></div>` : "");
    let links = "";
    if (edit && !r.own) {
      const pOpts = prospects.slice().sort((a, b) => a.name.localeCompare(b.name) || String(a.country).localeCompare(String(b.country)))
        .map((p) => `<option value="${esc(p.id)}"${p.id === r.savedProspectId ? " selected" : ""}>${esc(p.name)}${p.country ? ` · ${esc(p.country)}` : ""}</option>`).join("");
      const lOpts = leads.filter((l) => !l.archived && !l.test).sort((a, b) => String(a.company && a.company.name).localeCompare(String(b.company && b.company.name)))
        .map((l) => `<option value="${esc(l.id)}"${l.id === r.savedLeadId ? " selected" : ""}>${esc((l.company && l.company.name) || l.id)}</option>`).join("");
      const id = esc(r.awsAccountId);
      links = `<div class="ap-row licences-link-row" data-editor-only><label class="ap-row-label" for="licences-tam-${id}">TAM company</label>`
        + `<select id="licences-tam-${id}" class="licences-select"><option value="">Choose a TAM company</option>${pOpts}</select>`
        + `<button type="button" class="btn-ghost ap-accent-btn" data-act="link-tam" data-account="${id}" data-pick="licences-tam-${id}">Link</button></div>`
        + `<div class="ap-row licences-link-row" data-editor-only><label class="ap-row-label" for="licences-lead-${id}">Lead</label>`
        + `<select id="licences-lead-${id}" class="licences-select"><option value="">Choose a lead</option>${lOpts}</select>`
        + `<button type="button" class="btn-ghost ap-accent-btn" data-act="link-lead" data-account="${id}" data-pick="licences-lead-${id}">Link</button></div>`
        + (r.manual ? `<div class="ap-row" data-editor-only><button type="button" class="btn-ghost licences-unlink" data-act="unlink" data-row="${esc(r.id)}" aria-label="Unlink ${esc(accountLabel(r))} from ${esc(r.prospectName || r.leadName)}">Unlink</button></div>` : "");
    }
    const n = (list) => `<span class="ap-group-aside">${list.length}</span>`;
    return `<div class="licences-detail" data-detail-for="${esc(r.id)}">`
      + `<section class="ap-section"><h4 class="ap-group-title">Licences${n(r.terms)}</h4><div class="ap-group">${lic}</div></section>`
      + `<section class="ap-section"><h4 class="ap-group-title">Agreements${n(r.agreements)}</h4><div class="ap-group">${agr}</div></section>`
      + `<section class="ap-section"><h4 class="ap-group-title">Account</h4><div class="ap-group">${facts}${links}</div></section>`
      + `</div>`;
  }
  // AG Grid Community full-width row: the dropdown. Its height follows its content.
  class DetailRow {
    init(params) {
      this.params = params;
      this.gui = el("div", "licences-detail-host");
      // Keys typed in the dropdown's pickers stay there (the grid would take arrows and Enter).
      this.gui.addEventListener("keydown", (e) => e.stopPropagation());
      this.draw(params.data);
      // Measured on the next frame, never inside the observer's own callback (that loops).
      this.queueFit = () => { if (this.frame) return; this.frame = requestAnimationFrame(() => { this.frame = 0; this.fit(); }); };
      if (typeof ResizeObserver === "function") { this.ro = new ResizeObserver(this.queueFit); this.ro.observe(this.gui); }
      this.queueFit();
    }
    draw(d) { const html = detailHtml(d.parent); if (html !== this.drawn) { this.gui.innerHTML = html; this.drawn = html; } }
    fit() {
      const h = Math.ceil(this.gui.scrollHeight);
      const node = this.params && this.params.node;
      if (!h || !node || Math.abs((node.rowHeight || 0) - h) < 2) return;
      heights.set(node.id, h);
      node.setRowHeight(h);
      this.params.api.onRowHeightChanged();
    }
    getGui() { return this.gui; }
    refresh(params) { this.params = params; this.draw(params.data); this.queueFit(); return true; }
    destroy() { if (this.ro) this.ro.disconnect(); if (this.frame) cancelAnimationFrame(this.frame); this.params = null; }
  }
  const estimate = (r) => 3 * 44 + 120 + 64 * Math.max(1, r.terms.length) + 64 * Math.max(1, r.agreements.length) + 44 * (canEdit() && !r.own ? 3 : 0);

  function gridRows() {
    const out = [];
    for (const r of shown) {
      out.push(r);
      if (expanded.has(r.id) && r.kind === "account") out.push({ id: `detail:${r.id}`, kind: "detail", parent: r });
    }
    return out;
  }
  function ensureGrid() {
    if (api) return Promise.resolve(api);
    if (gridLoading) return gridLoading;
    const host = $("licences-grid");
    gridLoading = loadAgGrid().then((ag) => {
      if (!ag) { host.innerHTML = '<p class="promote-empty">The grid could not load. Check your connection and reload.</p>'; return null; }
      api = ag.createGrid(host, {
        columnDefs: columns(),
        defaultColDef: { sortable: false, filter: false, resizable: true, suppressHeaderMenuButton: true },
        rowData: gridRows(), getRowId: (p) => String(p.data.id),
        isFullWidthRow: (p) => Boolean(p.rowNode.data && p.rowNode.data.kind === "detail"),
        fullWidthCellRenderer: DetailRow,
        getRowHeight: (p) => (p.data && p.data.kind === "detail" ? heights.get(p.data.id) || estimate(p.data.parent) : ROW_HEIGHT),
        getRowClass: (p) => (p.data && p.data.kind === "detail" ? "licences-detail-ag-row" : p.data && p.data.own ? "licences-own-row" : ""),
        suppressCellFocus: true, suppressColumnVirtualisation: true, tooltipShowDelay: 400, ensureDomOrder: true,
        headerHeight: 44, domLayout: "autoHeight",
        overlayNoRowsTemplate: '<span class="um-empty">No accounts match these filters.</span>',
      });
      return api;
    });
    return gridLoading;
  }
  function onGridClick(e) {
    const b = e.target.closest("[data-act]");
    if (!b || !$("licences-grid").contains(b)) return;
    const a = b.dataset.act;
    const row = (id) => all.rows.find((r) => r.id === id);
    if (a === "expand") { const id = b.dataset.row; if (expanded.has(id)) expanded.delete(id); else expanded.add(id); render(); return; }
    if (a === "copy") { copyId(b.dataset.account); return; }
    if (a === "lead") { openLead(b.dataset.leadId); return; }
    if (a === "terms") { showTerms(b.dataset.terms); return; }
    if (a === "name") { startNaming(b.dataset.row); return; }
    if (a === "unlink") { const r = row(b.dataset.row); if (r) unlink(r, b); return; }
    if (a === "link-tam" || a === "link-lead") {
      const sel = $(b.dataset.pick);
      if (!sel || !sel.value) { failure = a === "link-tam" ? "Choose a TAM company to link to." : "Choose a lead to link to."; notice = ""; render(); return; }
      if (a === "link-tam") linkAccount(b.dataset.account, sel.value); else linkLead(b.dataset.account, sel.value);
    }
  }

  // ── The summary: per AWS account, PH's own left out; each figure filters the table ──
  function summaryHtml(s) {
    const fig = (key, value, info) => `<button type="button" class="licences-figure" data-figure="${key}" aria-pressed="${figure === key ? "true" : "false"}" title="${esc(info)}">`
      + `<span class="licences-figure-value">${value}</span><span class="licences-figure-label">${esc(FIGURES[key].label)}</span></button>`;
    return fig("trialOnly", s.trialOnly, "AWS accounts whose only active licence is a free trial. Press to show them.")
      + fig("paid", s.paid, "AWS accounts with an active paid licence, with or without a trial. Press to show them.")
      + fig("licences", s.licences, "Licences from AWS License Manager across these accounts, ended ones included. Press to show every account with a licence.")
      + fig("endingSoon", s.endingSoon, `AWS accounts whose active trial ends in the next ${ENDING_SOON_DAYS} days. Press to show them.`);
  }

  // ── The review queue: accounts to link by hand, and licences with no AWS account ──
  function reviewHtml(review, noAccount) {
    if (!review.length && !noAccount.length) return `<p class="promote-empty licences-review-empty">Nothing to review. Every AWS account is linked to a TAM company.</p>`;
    const options = prospects.slice().sort((a, b) => a.name.localeCompare(b.name) || String(a.country).localeCompare(String(b.country)))
      .map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.country ? ` · ${esc(p.country)}` : ""}</option>`).join("");
    const edit = canEdit();
    const accountsHtml = review.map((r) => {
      const who = [r.contactName, r.contactEmail].filter(Boolean).join(" · ") || "No contact on the agreements";
      const facts = [r.country, `AWS account ${r.awsAccountId}`, r.licenceKind, `${r.agreementCount} ${r.agreementCount === 1 ? "agreement" : "agreements"}`].filter(Boolean).join(" · ");
      const suggest = r.suggestions.length
        ? `<div class="licences-suggest"><span class="licences-suggest-label">Suggested</span>${r.suggestions.map((s) => edit
          ? `<button type="button" class="btn-ghost licences-suggest-btn" data-editor-only data-link-account="${esc(r.awsAccountId)}" data-prospect="${esc(s.prospect.id)}" title="${esc(s.how)}">${esc(s.prospect.name)}${s.prospect.country ? ` · ${esc(s.prospect.country)}` : ""}</button>`
          : `<span class="ace-pill" title="${esc(s.how)}">${esc(s.prospect.name)}${s.prospect.country ? ` · ${esc(s.prospect.country)}` : ""}</span>`).join("")}</div>`
        : "";
      const pick = edit
        ? `<div class="licences-pick" data-editor-only><label class="visually-hidden" for="licences-pick-${esc(r.awsAccountId)}">TAM company for AWS account ${esc(r.awsAccountId)}</label>`
          + `<select id="licences-pick-${esc(r.awsAccountId)}"><option value="">Choose a TAM company</option>${options}</select>`
          + `<button type="button" class="btn-primary" data-link-pick="${esc(r.awsAccountId)}" data-pick-id="licences-pick-${esc(r.awsAccountId)}">Link</button></div>`
        : "";
      return `<li class="licences-review-item" data-account="${esc(r.awsAccountId)}">`
        + `<div class="licences-review-head"><span class="licences-review-company">${esc(r.company || "Company not given")}</span>${pillHtml(r.how, "warn")}</div>`
        + `<div class="licences-review-who">${esc(who)}</div><div class="licences-review-facts">${esc(facts)}</div>`
        + (r.contactsError ? `<div class="licences-review-error">Contacts couldn't be read: ${esc(r.contactsError)}</div>` : "")
        + suggest + pick + `</li>`;
    }).join("");
    const orphanHtml = noAccount.map((o) => {
      const t = o.terms[0];
      return `<li class="licences-review-item" data-licence="${esc(t.id)}">`
        + `<div class="licences-review-head"><span class="licences-review-company">${esc(t.licenceName || t.productName || "Licence")}</span>${pillHtml(o.how, "warn")}</div>`
        + `<div class="licences-review-facts">${esc([`${t.licenceType} licence`, t.status, t.licenceArn].filter(Boolean).join(" · "))}</div>`
        + `<div class="licences-suggest"><button type="button" class="btn-ghost licences-terms-btn" data-review-terms="${esc(t.id)}">View terms</button></div></li>`;
    }).join("");
    return `<ul class="licences-review-list">${accountsHtml}${orphanHtml}</ul>`;
  }

  // ── Licence terms (read-only) ──
  // One licence's full conditions, exactly as AWS License Manager holds them.
  // Deliberately no edit, extend, renew or delete control: changing a licence term
  // is a manual step in the AWS License Manager console.
  function termsHtml(t, owner) {
    const dt = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : "");
    const end = trialEndsView(t.endMs);
    const type = t.licenceType === "Unknown" ? "Licence (type unknown)" : `${t.licenceType} licence`;
    return `<div class="licences-terms-head"><h3 id="licences-terms-title">Licence terms · ${esc(owner)}</h3>`
      + `<button type="button" class="btn-ghost licences-icon-btn" id="licences-terms-close" aria-label="Close the licence terms"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></div>`
      + `<section class="licences-terms-card" aria-label="${esc(type)}">`
      + `<h4>${pillHtml(type, t.licenceType === "Trial" ? (end.tone === "bad" ? "bad" : end.tone || "info") : "ok")}</h4>`
      + `<dl class="licences-terms-list">`
      + dt("Product", [t.productName, t.productSku].filter(Boolean).join(" · "))
      + dt("Licence", t.licenceName) + dt("Status", t.status)
      + dt("Valid from", t.beginMs ? fmtDate(t.beginMs) : "") + dt("Valid until", end.text ? `${end.text}${end.label ? ` (${end.label.toLowerCase()})` : ""}` : "")
      + dt("Recipient AWS account", t.recipientAccountId) + dt("Beneficiary", t.beneficiary !== t.recipientAccountId ? t.beneficiary : "")
      + dt("Issuer", t.issuer) + dt("Home region", t.homeRegion)
      + dt("Version", t.version ? `${t.version}${t.versionCount > 1 ? ` (${t.versionCount} versions)` : ""}` : "")
      + dt("Licence ARN", t.licenceArn)
      + dt("Last synced", t.syncedAtMs ? fmtTime(t.syncedAtMs) : "")
      + `</dl>`
      + (t.entitlements.length ? `<h5>Entitlements</h5><ul class="licences-terms-ents">${t.entitlements.map((e) => `<li>${esc(entitlementText(e))}</li>`).join("")}</ul>` : "")
      + (t.detailError ? `<div class="licences-review-error">The full conditions couldn't be read on the last sync: ${esc(t.detailError)}</div>` : "")
      + `</section>`;
  }
  function findTerms(id) {
    for (const r of all.rows) { const t = r.terms.find((x) => x.id === id); if (t) return { t, owner: accountLabel(r) }; }
    const o = all.noAccount.find((x) => x.terms[0].id === id);
    return o ? { t: o.terms[0], owner: "No AWS account" } : null;
  }
  function showTerms(id) { openTerms = id; render(); const t = $("licences-terms"); if (t && !t.hidden) t.scrollIntoView({ block: "nearest" }); }

  function build() {
    if (built) return;
    built = true;
    $("licences-terms").addEventListener("click", (e) => { if (e.target.closest("#licences-terms-close")) { openTerms = ""; render(); } });
    $("licences-sync-btn").addEventListener("click", sync);
    $("licences-grid").addEventListener("click", onGridClick);
    $("licences-summary").addEventListener("click", (e) => {
      const b = e.target.closest("[data-figure]");
      if (!b) return;
      figure = figure === b.dataset.figure ? "" : b.dataset.figure;
      tab = "all"; render();
    });
    $("licences-search").addEventListener("input", (e) => { query = e.target.value; render(); });
    $("licences-show-all").addEventListener("change", (e) => { showAll = e.target.checked; render(); });
    $("licences-hide-own").addEventListener("change", (e) => { hideOwn = e.target.checked; render(); });
    const tabs = [...document.querySelectorAll("[data-licences-tab]")];
    const select = (t) => { tab = t; render(); };
    tabs.forEach((b) => {
      b.addEventListener("click", () => select(b.dataset.licencesTab));
      b.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const next = tabs[(tabs.indexOf(b) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        select(next.dataset.licencesTab); next.focus();
      });
    });
    $("licences-review").addEventListener("click", (e) => {
      const s = e.target.closest("[data-link-account]");
      if (s) { linkAccount(s.dataset.linkAccount, s.dataset.prospect); return; }
      const v = e.target.closest("[data-review-terms]");
      if (v) { showTerms(v.dataset.reviewTerms); return; }
      const p = e.target.closest("[data-link-pick]");
      if (p) {
        const sel = $(p.dataset.pickId);
        if (!sel || !sel.value) { failure = "Choose a TAM company to link to."; notice = ""; render(); return; }
        linkAccount(p.dataset.linkPick, sel.value);
      }
    });
  }

  function render() {
    if (!built) return;
    const nowMs = Date.now();
    all = buildAccountRows({ licences, prospects, leads, companies, terms, accounts, nowMs });
    shown = filterAccountRows(all.rows, { figure, showAll, hideOwn, query, nowMs });
    const s = accountSummary(all.rows, nowMs);
    const sv = syncStatusView(syncDoc);
    const summary = $("licences-summary");
    const sHtml = summaryHtml(s);
    if (summary.dataset.drawn !== sHtml) { summary.innerHTML = sHtml; summary.dataset.drawn = sHtml; }
    const toReview = s.review + all.noAccount.length;
    $("licences-count").innerHTML = `<b>${s.accounts}</b> AWS ${s.accounts === 1 ? "account" : "accounts"}`
      + (toReview ? ` · <b>${toReview}</b> to review` : "")
      + (s.awaiting ? ` · <b>${s.awaiting}</b> won ${s.awaiting === 1 ? "lead" : "leads"} awaiting an agreement` : "")
      + (figure ? ` · showing ${esc(FIGURES[figure].label.toLowerCase())}` : "");
    $("licences-review-count").textContent = toReview ? `(${toReview})` : "";
    const problem = [failure, sv.state === "error" ? sv.text : "", failure ? "" : sv.termsError || ""].filter(Boolean).join(" ");
    $("licences-alert").hidden = !problem;
    $("licences-alert-text").textContent = problem;
    $("licences-status").textContent = [notice, sv.state === "error" ? "" : `${sv.text}${sv.atMs ? ` Last sync ${fmtTime(sv.atMs)}.` : ""}`].filter(Boolean).join(" ");
    const syncBtn = $("licences-sync-btn");
    syncBtn.disabled = !!busy;
    syncBtn.setAttribute("aria-busy", busy === "sync" ? "true" : "false");
    document.querySelectorAll("[data-licences-tab]").forEach((b) => {
      const on = b.dataset.licencesTab === tab;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
    $("licences-show-all").checked = showAll;
    $("licences-hide-own").checked = hideOwn;
    const empty = all.rows.length === 0;
    $("licences-empty").hidden = !(empty && tab === "all");
    $("licences-toolbar").hidden = tab !== "all" || empty;
    $("licences-grid").hidden = tab !== "all" || empty;
    $("licences-review").hidden = tab !== "review";
    const open = openTerms ? findTerms(openTerms) : null;
    const panel = $("licences-terms");
    panel.hidden = !open;
    if (open) { const html = termsHtml(open.t, open.owner); if (panel.dataset.drawn !== html) { panel.innerHTML = html; panel.dataset.drawn = html; } }
    else { panel.innerHTML = ""; panel.dataset.drawn = ""; }
    if (tab === "review") {
      // Redrawn only when it changes, so a company chosen in a picker survives a data update.
      const html = reviewHtml(all.review, all.noAccount);
      if (html !== reviewDrawn) { $("licences-review").innerHTML = html; reviewDrawn = html; }
    } else reviewDrawn = "";
    if (tab === "all" && !empty) {
      ensureGrid().then((a) => {
        if (!a) return;
        // A company name being typed isn't thrown away by a data update; it redraws when typing stops.
        if (naming) { renderQueued = true; return; }
        renderQueued = false;
        a.setGridOption("rowData", gridRows());
        a.refreshCells({ force: true });
      });
    }
  }

  function stop() { unsubs.forEach((u) => u()); unsubs = []; started = false; }
  return { start, stop, render: () => { build(); render(); } };
}
