// Promote › Leads (#promote/leads): the board and the lead form.
//
// One card per company in `leads/{id}`; the lanes are leads-core.js STAGES (OPERATOR_STAGES for network operator inquiries).
// A tile drags between lanes (HTML5 drag and drop), and up or down its own
// lane to set its priority (`rank`, leads-core.js planLaneOrder): the top of a
// lane is the lead to deal with next. Clicking a tile (or Enter)
// opens the lead summary drawer, whose stage select moves it without a pointer
// drag, which is how it moves on a tablet, and whose Priority row (Move to
// top / up / down) reorders it the same way; Alt+Arrow Up/Down does it from
// the keyboard. Tiles are coloured by industry
// (industry-palette.js), shown as a small dot beside the industry; everything
// else is neutral with one accent (the Apple-style rules in css/apple.css). The
// page, the detail view and the form are built from the shared grouped cards
// and rows in ap-components.js. A write is live for everyone at once through onSnapshot. The
// Enrich / Refresh info button queues a run at /leadEnrich/v1/enrich
// (functions/lead-enrich.js): an agent researches the company on the web and the
// findings (logo, facts, news, financials) arrive through the same snapshot.
// A new lead is enriched by itself when it is created.
// New lead is matched to Prospects (TAM) like a website lead (prospects-core.js
// planInbound): a second person from the same company and country joins that
// company's lead, and anyone from AWS goes to the AWS tile, from which an editor
// attaches them to a customer account's AWS team (prospectCompanies awsTeam).
// AWS Partner Central lead enrichment (functions/pc-lead-enrich.js) is sent for
// every new company lead by itself; its answer arrives through the same
// snapshot. A card shows the lead score (leads-core.js leadScore) and the
// drawer's Partner Central section shows what AWS said, the score breakdown
// and, for editors, Send again (POST /partnerCentral/v1/leads/{id}/enrich). Send all to
// Partner Central (editors, the title row) asks the server what it would send
// (POST /partnerCentral/v1/leads/enrich-all {dryRun}), confirms the catalogue and the counts,
// sends, and shows what happened; "Not sent: contact incomplete" filters the company board to
// the leads that need a contact email. AWS's best outreach windows are shown in local time.
// Network operator inquiries (leadType "operator", from the Run Your Own RMN
// page's product tour gate) are people, not companies: the Companies / Network
// operators switch shows one pipeline at a time, each with its own lanes,
// and a network operator inquiry is never matched to Prospects (TAM) or researched.
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, onSnapshot, serverTimestamp, writeBatch, runTransaction,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import {
  BUYING_ROLES, normaliseLead, groupByStage, leadFromForm, blankContact, stageLabel, roleLabel,
  companyLine, conversionFields, isStageFor, mergeInbound, inboundLabel,
  stagesFor, defaultStageFor, leadName, leadTypeLabel, BACKGROUNDS, backgroundLabel, AUDIENCES, audienceLabel, planLaneOrder, topRank,
  leadScore, partnerCentralStatusText, HOT_LEAD_SCORE, outreachWindowText, pcContactIncomplete,
} from "./leads-core.js";
import { normaliseProspect, planInbound, awsContactFrom, mergeContact, isAwsProspect, companyKey, AWS_PROSPECT_ID } from "./prospects-core.js";
import { kpis, formatMonthly, syncedLabel } from "./ace-core.js";
import { mountAceGrid } from "./ace-grid.js";
import { mountAceDetail } from "./ace-detail.js";
import { normaliseDetail, compactSummary, mailto, companyDocId, COMPANY_COLLECTION, AWS_ROLES, withAwsPerson, detailForSave, awsTeamWithAce, awsRoleLabel } from "./prospect-detail-core.js";
import { leadIndustryEntry, industryChipText, industryStyle } from "./industry-palette.js";
import { researchGroupsHTML, enrichmentRunning, enrichmentSkipped, enrichButtonLabel, enrichmentStatus, logoHTML, wireLogoFallback, wireLogoActions, wireBrandActions } from "./enrichment-view.js";
import { group, row, stackRow, lineRow, iconLink, linkedinLink, pill, tip } from "./ap-components.js";
import { normaliseFunding, fundingSuggestion, programView, claimDue, fundingMoney, CLAIM_SKILL } from "./funding-core.js";
import { aceGroupHTML } from "./ace-draft-view.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
// Addresses come from Firestore, which an agent can write: http(s) only.
const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
const $ = (id) => document.getElementById(id);

export function mountLeadsPage({ db, auth, canEdit, apiHeaders, alert: showAlert = async (m) => window.alert(m), confirm: showConfirm = async (m) => window.confirm(m), runDelete }) {
  const page = $("leads-page");
  const board = $("leads-board");
  const backdrop = $("lead-backdrop");
  let leads = [];
  let leadsLoaded = false, waitingLead = ""; // a lead asked for by its address before the leads were read
  let allLeads = []; // archived included: a company's archived lead is still its lead
  let members = [];
  let unsub = null;
  let unsubAws = null;
  let unsubFunding = null;
  const funding = new Map(); // leadId -> its AWS funding check (leadFunding, written only by the partnerCentral function)
  // leadId -> { stage, data, busy }: the lead summary's ACE opportunity group, read from
  // GET /partnerCentral/v1/leads/{id}/ace (functions/ace-draft.js) when the summary opens or the stage moves.
  const aceViews = new Map();
  let openId = null;          // the lead in the form, null for a new one
  let draft = { contacts: [] }; // contact rows held in memory while the form is open
  let started = false;
  // Which pipeline the board shows: "company" or "operator" (kept per browser).
  let view = "company";
  try { if (localStorage.getItem("bt-leads-type") === "operator") view = "operator"; } catch { /* storage blocked */ }
  let formType = "company"; // the type of the lead in the form
  let contactFilter = false; // "Not sent: contact incomplete" (company board only, not kept)
  const isOperator = (l) => !!l && l.leadType === "operator";
  const detailCache = new Map(); // companyDocId -> the company's shared detail (org chart, AWS team), read once

  const me = () => String((auth.currentUser && auth.currentUser.email) || "").toLowerCase();
  const memberName = (email) => {
    const m = members.find((x) => x.email === email);
    return (m && (m.displayName || m.name)) || email;
  };

  function start() {
    if (started) return;
    started = true;
    unsub = onSnapshot(collection(db, "leads"), (snap) => {
      allLeads = snap.docs.map((d) => normaliseLead(d.id, d.data({ serverTimestamps: "estimate" })));
      leads = allLeads.filter((l) => !l.archived);
      leadsLoaded = true;
      render();
      loadDetails();
      if (waitingLead) { const id = waitingLead; waitingLead = ""; if (!board.closest("#leads-page")?.hidden) openSummary(id); }
    }, () => { board.innerHTML = ""; showBoardError("Leads could not be loaded. Reload the page to try again."); });
    getDocs(collection(db, "memberDirectory")).then((snap) => {
      members = snap.docs.map((d) => ({ email: d.id, ...d.data() })).filter((m) => !m.disabled);
      fillAssignees(); render();
    }).catch(() => {});
    unsubAws = onSnapshot(doc(db, "prospects", AWS_PROSPECT_ID), (s) => {
      awsRecord = s.exists() ? normaliseProspect(s.id, s.data()) : null;
      renderAws();
    }, () => {});
    unsubFunding = onSnapshot(collection(db, "leadFunding"), (snap) => {
      funding.clear();
      for (const d of snap.docs) { const f = normaliseFunding(d.data({ serverTimestamps: "estimate" })); if (f) funding.set(d.id, f); }
      if (summaryId && !sumBackdrop.hidden) renderSummary();
    }, () => {});
    fillStages();
    loadAce();
  }
  function stop() { if (unsub) unsub(); if (unsubAws) unsubAws(); if (unsubFunding) unsubFunding(); unsub = null; unsubAws = null; unsubFunding = null; started = false; }

  // The compact org chart and AWS team on a card come from the company's shared detail (prospectCompanies).
  function loadDetails() {
    for (const l of leads) {
      if (isOperator(l)) continue;
      const key = companyDocId(l.company.name);
      if (!key || detailCache.has(key)) continue;
      detailCache.set(key, null);
      getDoc(doc(db, COMPANY_COLLECTION, key)).then((s) => { if (s.exists()) { detailCache.set(key, normaliseDetail(s.data())); render(); } }).catch(() => {});
    }
  }
  function compactHTML(l) {
    const d = detailCache.get(companyDocId(l.company.name));
    if (!d) return "";
    const c = compactSummary(d, l);
    if (c.empty) return "";
    const aws = c.aws.map((m) => m.name).join(", ") + (c.awsMore ? ` +${c.awsMore}` : "");
    return `<div class="lead-card-detail">
      ${c.peopleCount ? `<p class="lead-card-roles" title="Org chart: ${c.peopleCount} ${c.peopleCount === 1 ? "person" : "people"}">${c.roles.map((r) => `<span class="pd-role pd-role-${esc(r.key)}">${esc(r.label)} ${r.count}</span>`).join("")}</p>` : ""}
      ${c.gaps.length ? `<p class="lead-card-gap" title="${esc(c.gaps.join(" "))}"><span class="material-symbols-outlined" aria-hidden="true">warning</span><span>${esc(c.gaps[0])}</span></p>` : ""}
      ${c.aws.length ? `<p class="lead-card-aws" title="AWS team: ${esc(c.aws.map((m) => `${m.name} (${m.role})`).join(", "))}"><span class="material-symbols-outlined" aria-hidden="true">cloud</span><span class="visually-hidden">AWS team:</span><span>${esc(aws)}</span></p>` : ""}
    </div>`;
  }
  // The account's AWS team (the company's shared detail), for the detail view.
  function awsTeamOf(l) {
    const d = detailCache.get(companyDocId(l.company.name));
    return d ? awsTeamWithAce(d.awsTeam, d.aceOpportunity) : [];
  }

  // ── The AWS tile: people from AWS (contacts on the AWS TAM record) ──────
  // They never become customer leads. An editor attaches one to a customer
  // company (a TAM record or a lead: both share the company's detail) as part
  // of that account's AWS team.
  let awsRecord = null;
  let awsOpen = false;
  let attachAt = -1;        // the contact whose Attach form is open
  let awsCompanies = null;  // [{ key, name }] customer companies, read when a form opens
  async function loadAwsCompanies() {
    const byKey = new Map();
    const add = (name) => { const k = companyDocId(name); if (k && !AWS_KEYS.has(companyKey(name)) && !byKey.has(k)) byKey.set(k, { key: k, name }); };
    try { (await getDocs(collection(db, "prospects"))).docs.forEach((d) => { const p = normaliseProspect(d.id, d.data()); if (!isAwsProspect(p)) add(p.name); }); } catch { /* leads alone */ }
    for (const l of leads) if (!l.test) add(l.company.name);
    awsCompanies = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  const AWS_KEYS = new Set(["aws", "amazonwebservices"]);
  function renderAws() {
    const box = $("leads-aws");
    if (!box) return;
    const people = awsRecord ? awsRecord.contacts : [];
    box.hidden = !people.length;
    if (!people.length) { box.innerHTML = ""; return; }
    const keepStatus = ($("leads-aws-status") || {}).textContent || "";
    const form = (i) => `<div class="leads-aws-form" data-index="${i}">
        <label class="ap-row ap-field"><span class="ap-row-label">Customer account</span><select class="leads-aws-company" aria-label="Customer account">${awsCompanies
          ? `<option value="">Choose a company</option>${awsCompanies.map((c) => `<option value="${esc(c.key)}">${esc(c.name)}</option>`).join("")}`
          : '<option value="">Loading…</option>'}</select></label>
        <label class="ap-row ap-field"><span class="ap-row-label">AWS role</span><select class="leads-aws-role" aria-label="AWS role">${AWS_ROLES.map((r) => `<option value="${esc(r.key)}">${esc(r.label)}</option>`).join("")}</select></label>
        <div class="ap-row leads-aws-actions"><button type="button" class="btn-ghost leads-aws-cancel">Cancel</button><button type="button" class="btn-ghost ap-accent-btn leads-aws-save">Attach</button></div>
      </div>`;
    const person = (c, i) => `<li class="leads-aws-person">${stackRow(`<p class="lead-sum-contact-name">${esc(c.name)}</p>
          ${c.role ? `<p class="ap-row-sub">${esc(c.role)}</p>` : ""}
          ${c.email ? `<p class="ap-row-sub">${esc(c.email)}</p>` : ""}
          ${c.lastContact ? `<p class="ap-row-sub">Came in ${esc(c.lastContact)}</p>` : ""}`,
        `${iconLink(c.email ? `mailto:${c.email}` : "", "mail", `Email ${c.name}`)}${attachAt === i ? "" : `<button type="button" class="btn-ghost ap-accent-btn leads-aws-attach" data-index="${i}" data-editor-only>Attach to account</button>`}`)}
        ${attachAt === i ? form(i) : ""}</li>`;
    box.innerHTML = `<div class="ap-group"><button type="button" class="ap-row ap-row-btn ap-disclosure leads-aws-head" id="leads-aws-toggle" aria-expanded="${awsOpen}" aria-controls="leads-aws-list">
        <span class="material-symbols-outlined" aria-hidden="true">cloud</span><span class="leads-aws-title">AWS</span>
        <span class="ap-pill lead-lane-count" title="People from AWS">${people.length}</span>
        <span class="material-symbols-outlined leads-aws-chevron" aria-hidden="true">${awsOpen ? "expand_less" : "expand_more"}</span>
      </button>
      <ul class="leads-aws-list" id="leads-aws-list"${awsOpen ? "" : " hidden"}>${people.map(person).join("")}</ul></div>
      <p class="ap-status leads-aws-status" id="leads-aws-status" role="status" aria-live="polite">${esc(keepStatus)}</p>`;
    box.querySelectorAll("[data-editor-only]").forEach((el) => { el.hidden = !canEdit(); });
  }
  async function attachAws(i, key, role) {
    const person = awsRecord && awsRecord.contacts[i];
    const company = (awsCompanies || []).find((c) => c.key === key);
    if (!person || !company || !canEdit()) return;
    const say = (t) => { const st = $("leads-aws-status"); if (st) st.textContent = t; };
    try {
      const ref = doc(db, COMPANY_COLLECTION, key);
      const snap = await getDoc(ref);
      const d = normaliseDetail(snap.exists() ? snap.data() : {});
      const r = withAwsPerson(d.awsTeam, person, role);
      if (r.error) { say(r.error); return; }
      await setDoc(ref, { name: snap.exists() && snap.data().name ? snap.data().name : company.name, ...detailForSave({ ...d, awsTeam: r.team }), updatedAt: serverTimestamp(), updatedByEmail: me() });
      detailCache.delete(key); attachAt = -1;
      renderAws();
      say(`${person.name} ${r.added ? "attached to" : "updated on"} ${company.name}'s AWS team.`);
      loadDetails();
    } catch (err) { say(`Couldn't attach: ${err && err.message ? err.message : err}`); }
  }
  $("leads-aws").addEventListener("click", async (e) => {
    const t = e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest("#leads-aws-toggle")) { awsOpen = !awsOpen; if (!awsOpen) attachAt = -1; renderAws(); return; }
    const open = t.closest(".leads-aws-attach");
    if (open && canEdit()) {
      attachAt = Number(open.dataset.index); renderAws();
      if (!awsCompanies) { await loadAwsCompanies(); renderAws(); }
      const sel = $("leads-aws").querySelector(".leads-aws-company"); if (sel) sel.focus();
      return;
    }
    if (t.closest(".leads-aws-cancel")) { attachAt = -1; renderAws(); return; }
    const save = t.closest(".leads-aws-save");
    if (save) {
      const f = save.closest(".leads-aws-form");
      const key = f.querySelector(".leads-aws-company").value;
      if (!key) { const st = $("leads-aws-status"); if (st) st.textContent = "Choose the customer account first."; return; }
      save.disabled = true;
      await attachAws(Number(f.dataset.index), key, f.querySelector(".leads-aws-role").value);
      save.disabled = false;
    }
  });

  // ── The board ───────────────────────────────────────────────────────────
  const initials = (nameOrEmail) => {
    const base = String(nameOrEmail || "").split("@")[0];
    const parts = base.split(/[\s._-]+/).filter(Boolean);
    return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  };
  const isWebsite = (l) => /^web/i.test(l.source);
  const sourceLabel = (l) => (isWebsite(l) ? "Website" : (l.source && l.source.toLowerCase() !== "manual" ? l.source : "Manual"));
  const chipHTML = (l) => `<span class="lead-chip" title="${esc(industryChipText(l))}"><span class="lead-ind-dot" aria-hidden="true"></span>${esc(industryChipText(l))}</span>`;
  const typeChipHTML = (l) => (isOperator(l) ? `<span class="lead-chip lead-type-chip">${esc(leadTypeLabel(l.leadType))}</span>` : "");
  const sourceText = (l) => (l.sourceLabel ? l.sourceLabel + (l.sourceDetail ? " · " + l.sourceDetail : "") : sourceLabel(l));
  // A network operator inquiry's tile: the person, their lead type, who they are ("I am"), where they plan to operate, the industry they want to run and their background.
  function operatorCardHTML(l) {
    const line = companyLine(l);
    const who = l.assignee ? memberName(l.assignee) : "";
    const name = leadName(l);
    return `<article class="lead-card lead-card-operator" draggable="${canEdit() ? "true" : "false"}" data-lead-id="${esc(l.id)}" data-lead-type="operator" tabindex="0" role="button" aria-label="${esc(name)}, network operator inquiry, open lead summary">
      <div class="lead-card-top">${logoHTML(null, name, "lead-logo")}<h4 class="lead-card-name">${esc(name)}</h4></div>
      <div class="lead-card-chips">${typeChipHTML(l)}${l.inboundCount > 1 ? `<span class="lead-inbound" title="Submissions from this person">${esc(inboundLabel(l))}</span>` : ""}${l.test ? '<span class="lead-test-badge">Test</span>' : ""}</div>
      ${line ? `<p class="lead-card-line">${esc(line)}</p>` : ""}
      <div class="lead-card-foot">
        <span class="lead-card-who" title="${esc(who || "Unassigned")}">${who ? `<span class="lead-avatar" aria-hidden="true">${esc(initials(who))}</span><span class="visually-hidden">${esc(who)}</span>` : "Unassigned"}</span>
        <span class="lead-card-source" title="${esc(sourceText(l))}"><span class="material-symbols-outlined" aria-hidden="true">${isWebsite(l) ? "public" : "edit"}</span>${esc(isWebsite(l) ? "Website" : sourceLabel(l))}</span>
      </div>
    </article>`;
  }
  // The lead score on a card: "Score 78", accented when it is at the Hot Lead
  // threshold, with a dot while Partner Central has not answered yet.
  function scoreChipHTML(l) {
    const s = leadScore(l);
    const pc = l.partnerCentral;
    const title = `Lead score ${s.score} of 100${s.enriched ? ` (Partner Central${pc && pc.catalog === "Sandbox" ? ", Sandbox" : ""})` : ` (${partnerCentralStatusText(pc).replace(/…$/, "")})`}`;
    return `<span class="lead-score${s.hot ? " lead-score-hot" : ""}${s.enriched ? "" : " lead-score-pending"}" title="${esc(title)}" data-score="${s.score}">Score ${s.score}</span>`;
  }
  function cardHTML(l) {
    if (isOperator(l)) return operatorCardHTML(l);
    const line = companyLine(l);
    const entry = leadIndustryEntry(l);
    const who = l.assignee ? memberName(l.assignee) : "";
    return `<article class="lead-card" draggable="${canEdit() ? "true" : "false"}" data-lead-id="${esc(l.id)}" data-industry="${esc(entry.key)}" style="${industryStyle(entry)}" tabindex="0" role="button" aria-label="${esc(l.company.name)}, open lead summary">
      <div class="lead-card-top">${logoHTML(l.enrichment, l.company.name, "lead-logo")}<h4 class="lead-card-name">${esc(l.company.name)}</h4></div>
      <div class="lead-card-chips">${chipHTML(l)}${l.inboundCount ? `<span class="lead-inbound" title="Inbound contacts and submissions from this company">${esc(inboundLabel(l))}</span>` : ""}${scoreChipHTML(l)}${l.test ? '<span class="lead-test-badge">Test</span>' : ""}</div>
      ${line ? `<p class="lead-card-line">${esc(line)}</p>` : ""}
      ${compactHTML(l)}
      <div class="lead-card-foot">
        <span class="lead-card-who" title="${esc(who || "Unassigned")}">${who ? `<span class="lead-avatar" aria-hidden="true">${esc(initials(who))}</span><span class="visually-hidden">${esc(who)}</span>` : "Unassigned"}</span>
        <span class="lead-card-source" title="${esc(sourceLabel(l))}"><span class="material-symbols-outlined" aria-hidden="true">${isWebsite(l) ? "public" : "edit"}</span>${esc(sourceLabel(l))}</span>
      </div>
    </article>`;
  }

  function renderTypeSwitch() {
    for (const t of ["company", "operator"]) {
      const tab = $(`leads-type-${t}`);
      tab.setAttribute("aria-selected", String(view === t));
      tab.classList.toggle("active", view === t);
      const n = leads.filter((l) => (l.leadType === t)).length;
      $(`leads-type-${t}-count`).textContent = n ? String(n) : "";
    }
  }
  function renderFilters() {
    const n = leads.filter(pcContactIncomplete).length;
    $("leads-filters").hidden = view !== "company";
    const chip = $("leads-filter-contact");
    chip.setAttribute("aria-pressed", String(contactFilter));
    $("leads-filter-contact-count").textContent = n ? String(n) : "";
    chip.title = contactFilter ? "Show every company lead" : "Show only the leads AWS Partner Central has not taken because no contact has a name and an email";
  }
  function render() {
    if (page.hidden) return;
    renderTypeSwitch();
    renderFilters();
    const filtered = view === "company" && contactFilter;
    const shown = leads.filter((l) => l.leadType === view && (!filtered || pcContactIncomplete(l)));
    const lanes = groupByStage(shown, view);
    $("leads-empty-text").textContent = filtered ? "No leads waiting for a contact email" : view === "operator" ? "No network operator inquiries yet" : "No leads yet";
    $("leads-empty-add").hidden = !canEdit() || filtered;
    $("leads-empty").hidden = shown.length > 0;
    board.dataset.leadType = view;
    board.innerHTML = stagesFor(view).map((s) => `<section class="lead-lane lead-lane-${s.key}" data-stage="${s.key}" aria-label="${esc(s.label)}">
      <header class="lead-lane-head"><h3>${esc(s.label)}</h3><span class="lead-lane-count">${lanes[s.key].length}</span></header>
      <div class="lead-lane-body">${lanes[s.key].map(cardHTML).join("")}</div>
    </section>`).join("");
    wireLogoFallback(board, "lead-logo");
    if (summaryId) renderSummary();
    if (openId && !backdrop.hidden) { const open = leads.find((x) => x.id === openId); if (open) renderEnrichment(open); }
    if (aceRows) renderAce();
  }
  $("leads-filter-contact").addEventListener("click", () => { contactFilter = !contactFilter; render(); });
  $("leads-type").addEventListener("click", (e) => {
    const tab = e.target.closest && e.target.closest("[data-lead-type]");
    if (!tab || tab.dataset.leadType === view) return;
    view = tab.dataset.leadType === "operator" ? "operator" : "company";
    try { localStorage.setItem("bt-leads-type", view); } catch { /* storage blocked */ }
    render();
  });

  // The leads in one lane of the shown pipeline, in the order the board draws them.
  const laneOf = (type, stage) => groupByStage(leads.filter((x) => x.leadType === type), type)[stage] || [];
  // Moved to another stage with no drop position (the summary's Stage select): it lands at the top of that lane.
  async function moveTo(id, stage) {
    const l = leads.find((x) => x.id === id);
    if (!l || !isStageFor(l.leadType, stage) || l.stage === stage || !canEdit()) return;
    const rank = topRank(laneOf(l.leadType, stage), id);
    l.stage = stage; l.rank = rank; render(); // optimistic; the snapshot confirms or corrects it
    try {
      await updateDoc(doc(db, "leads", id), { stage, rank, stageChangedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedByEmail: me() });
    } catch (err) {
      showBoardError(`Couldn't move ${leadName(l)}: ${err && err.message ? err.message : err}`);
    }
  }
  // Put a lead at position `index` of `stage`'s lane (0 = top, the highest
  // priority): a drop at a place in a lane, or the summary's Priority buttons.
  // Only the leads whose rank changes are written, in one batch.
  async function placeLead(id, stage, index) {
    const l = leads.find((x) => x.id === id);
    if (!l || !isStageFor(l.leadType, stage) || !canEdit()) return;
    const lane = laneOf(l.leadType, stage);
    const writes = planLaneOrder(lane, id, index);
    const stageChanged = l.stage !== stage;
    if (!writes.length && !stageChanged) return;
    for (const w of writes) { const x = leads.find((y) => y.id === w.id); if (x) x.rank = w.rank; }
    l.stage = stage; render(); // optimistic; the snapshot confirms or corrects it
    try {
      const batch = writeBatch(db);
      for (const w of writes) {
        if (w.id === id) continue;
        batch.update(doc(db, "leads", w.id), { rank: w.rank });
      }
      const own = writes.find((w) => w.id === id);
      const mine = { ...(own ? { rank: own.rank } : {}), updatedAt: serverTimestamp(), updatedByEmail: me() };
      if (stageChanged) { mine.stage = stage; mine.stageChangedAt = serverTimestamp(); }
      batch.update(doc(db, "leads", id), mine);
      await batch.commit();
    } catch (err) {
      showBoardError(`Couldn't move ${leadName(l)}: ${err && err.message ? err.message : err}`);
    }
  }
  // Move a lead up or down its own lane by `delta` places ("top" = to the top).
  function nudge(id, delta) {
    const l = leads.find((x) => x.id === id);
    if (!l) return;
    const lane = laneOf(l.leadType, l.stage);
    const at = lane.findIndex((x) => x.id === id);
    const to = delta === "top" ? 0 : at + delta;
    if (at < 0 || to < 0 || to >= lane.length || to === at) return;
    placeLead(id, l.stage, to);
  }
  function showBoardError(msg) { $("leads-empty-text").textContent = msg; $("leads-empty-add").hidden = true; $("leads-empty").hidden = false; }

  board.addEventListener("dragstart", (e) => {
    const card = e.target.closest && e.target.closest(".lead-card");
    if (!card || !canEdit()) { e.preventDefault(); return; }
    e.dataTransfer.setData("text/plain", card.dataset.leadId);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("lead-dragging");
  });
  // Where in a lane a drop at clientY lands: the index among the lane's other
  // cards (the dragged one left out), and the card it goes before (null = the end).
  function dropPlace(lane, clientY) {
    const cards = [...lane.querySelectorAll(".lead-card")].filter((c) => !c.classList.contains("lead-dragging"));
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return { index: i, before: cards[i] };
    }
    return { index: cards.length, before: null };
  }
  const clearDropMarks = () => {
    board.querySelectorAll(".lead-drop-target").forEach((c) => c.classList.remove("lead-drop-target"));
    board.querySelectorAll(".lead-drop-marker").forEach((m) => m.remove());
  };
  board.addEventListener("dragend", () => {
    board.querySelectorAll(".lead-dragging").forEach((c) => c.classList.remove("lead-dragging"));
    clearDropMarks();
  });
  board.addEventListener("dragover", (e) => {
    const lane = e.target.closest && e.target.closest(".lead-lane");
    if (!lane || !canEdit()) return;
    e.preventDefault();
    board.querySelectorAll(".lead-drop-target").forEach((c) => { if (c !== lane) c.classList.remove("lead-drop-target"); });
    lane.classList.add("lead-drop-target");
    // A line shows where the card will land in the lane.
    const body = lane.querySelector(".lead-lane-body");
    if (!body) return;
    const { before } = dropPlace(lane, e.clientY);
    let marker = board.querySelector(".lead-drop-marker");
    if (!marker) { marker = document.createElement("div"); marker.className = "lead-drop-marker"; marker.setAttribute("aria-hidden", "true"); }
    if (marker.parentNode !== body || marker.nextSibling !== before) body.insertBefore(marker, before);
  });
  board.addEventListener("drop", (e) => {
    const lane = e.target.closest && e.target.closest(".lead-lane");
    if (!lane) return;
    e.preventDefault();
    const { index } = dropPlace(lane, e.clientY);
    clearDropMarks();
    const id = e.dataTransfer.getData("text/plain");
    if (id) placeLead(id, lane.dataset.stage, index);
  });
  board.addEventListener("click", (e) => {
    const card = e.target.closest && e.target.closest(".lead-card");
    if (card) openSummary(card.dataset.leadId);
  });
  board.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { // reorder from the keyboard
      const card = e.target.closest && e.target.closest(".lead-card");
      if (!card || e.target !== card || !canEdit()) return;
      e.preventDefault();
      const id = card.dataset.leadId;
      nudge(id, e.key === "ArrowUp" ? -1 : 1);
      const again = board.querySelector(`.lead-card[data-lead-id="${CSS.escape(id)}"]`); if (again) again.focus();
      return;
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest && e.target.closest(".lead-card");
    if (card && e.target === card) { e.preventDefault(); openSummary(card.dataset.leadId); }
  });

  // ── The lead summary (click-through drawer) ─────────────────────────────
  const sumBackdrop = $("lead-summary-backdrop");
  let summaryId = null;
  const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
  const linkOf = (u, text) => { const h = safeUrl(u); return h ? `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(text || u)}</a>` : esc(text || u); };
  const pageLink = (l) => {
    if (!l.sourcePage) return "";
    const h = safeUrl(l.sourcePage) || (l.sourcePage.startsWith("/") && l.company.website ? safeUrl(new URL(l.sourcePage, l.company.website).href) : "");
    return h ? linkOf(h, l.sourcePage) : esc(l.sourcePage);
  };
  function tamHTML(l) {
    const t = l.tam;
    const entries = t ? Object.entries(t).filter(([, v]) => v != null && typeof v !== "object" && String(v) !== "") : [];
    if (!entries.length) return ""; // hidden until a TAM record is linked
    return group("TAM record", entries.map(([k, v]) => row(k, esc(v))).join(""), { id: "lead-sum-tam" });
  }
  function prospectHTML(l) {
    if (!l.prospectId) return "";
    return group("Prospect record", row("From", '<a href="#promote/prospects">Prospects (TAM)</a>'), { id: "lead-sum-prospect" });
  }
  // Its place in its lane (1 = deal with it next), with Move to top / up / down for editors.
  function priorityHTML(l) {
    const lane = laneOf(l.leadType, l.stage);
    const at = lane.findIndex((x) => x.id === l.id);
    const btn = (act, icon, label, off) => `<button type="button" class="lead-prio-btn" data-prio="${act}" aria-label="${label}" title="${label}" data-editor-only${off ? " disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">${icon}</span></button>`;
    const tools = canEdit() ? `<span class="lead-prio-tools">${btn("top", "keyboard_double_arrow_up", "Move to top", at <= 0)}${btn("up", "arrow_upward", "Move up", at <= 0)}${btn("down", "arrow_downward", "Move down", at < 0 || at >= lane.length - 1)}</span>` : "";
    return `<span class="lead-prio"><span id="lead-sum-priority">${at >= 0 ? `${at + 1} of ${lane.length} in ${esc(stageLabel(l.stage))}` : ""}</span>${tools}</span>`;
  }
  function historyHTML(l) {
    if (!l.history.length) return "";
    return group("Notes and history", [...l.history].reverse().map((h) => stackRow(`<p class="ap-row-text">${esc(h.text)}</p><p class="ap-row-sub">${esc([h.atMs ? fmtDate(h.atMs) : "", h.by ? memberName(h.by) : ""].filter(Boolean).join(" · "))}</p>`)).join(""), { id: "lead-sum-history" });
  }
  // Contacts first, with the company's inbound count beside the title.
  function contactsHTML(l) {
    const rows = l.contacts.map((c) => stackRow(
      `<p class="lead-sum-contact-name">${esc(c.name)}${c.buyingRole ? ` ${pill(roleLabel(c.buyingRole), "lead-sum-role")}` : ""}</p>
        ${c.jobTitle ? `<p class="ap-row-sub">${esc(c.jobTitle)}</p>` : ""}
        ${c.email ? `<p class="ap-row-sub">${esc(c.email)}</p>` : ""}
        ${c.awsAccountId ? `<p class="ap-row-sub">AWS account ${esc(c.awsAccountId)}</p>` : ""}`,
      iconLink(c.email ? `mailto:${c.email}` : "", "mail", `Email ${c.name}`) + linkedinLink(safeUrl(c.linkedin), `Open ${c.name}'s LinkedIn profile`),
      "lead-sum-contact")).join("");
    const empty = lineRow("No contacts yet") + (canEdit() ? '<button type="button" class="ap-row-btn" id="lead-sum-add-contact"><span class="material-symbols-outlined" aria-hidden="true">add</span>Add contact</button>' : "");
    const inbound = l.inboundCount ? `<span class="lead-inbound">${esc(inboundLabel(l))}</span>${tip("Inbound contacts and submissions from this company and country", "About inbound")}` : "";
    return group("Contacts", rows || empty, { id: "lead-sum-contacts", aside: inbound });
  }
  function awsHTML(l) {
    const team = awsTeamOf(l);
    const rows = team.map((m) => stackRow(
      `<p class="lead-sum-contact-name">${esc(m.name)}</p><p class="ap-row-sub">${esc(awsRoleLabel(m.role))}${m.dealRole ? ` · ${esc(m.dealRole)}` : ""}</p>`,
      iconLink(mailto(m.email, `${l.company.name} opportunity`), "mail", `Email ${m.name}`))).join("");
    return group("AWS team", rows || lineRow("No AWS team yet"), { id: "lead-sum-aws" });
  }
  // AWS funding (ticket O37hnP69Cnn8N32HpHot): suggested once the lead is a Hot Lead or has an ACE
  // opportunity. An admin runs the check (the Partner Central agent, functions/partner-central.js); the
  // agent's drafts wait for an admin's approval in Settings → Integrations & MCP, and nothing is submitted.
  function fundingHTML(l) {
    const f = funding.get(l.id) || null;
    const s = fundingSuggestion(l, f);
    if (!s.show) return "";
    const btn = (act, label, cls, icon) => `<button type="button" class="${cls}" data-funding="${act}" data-admin-only>${icon ? `<span class="material-symbols-outlined notify-claude-icon" aria-hidden="true">${icon}</span><span class="notify-claude-label">${esc(label)}</span>` : esc(label)}</button>`;
    const rows = [];
    if (!f || !f.checkedAtMs) rows.push(lineRow(s.suggested ? `Funding check suggested: ${s.reason}` : "No funding check yet", "lead-fund-suggest"));
    if (f && f.checkedAtMs) {
      for (const p of f.programs) {
        const v = programView(p, f);
        rows.push(stackRow(`<p class="lead-sum-contact-name lead-fund-prog"><span class="lead-fund-dot is-${v.tone}" aria-hidden="true"></span>${esc(p.name)} ${pill(v.label, `lead-fund-pill is-${v.tone}`)}</p>
          ${v.detail ? `<p class="ap-row-sub">${esc(v.detail)}</p>` : ""}
          ${v.draft ? `<p class="ap-row-sub lead-fund-draft">${esc(v.draft)}</p>` : ""}
          ${v.reason ? `<p class="ap-row-sub">${esc(v.reason)}</p>` : ""}`, "", "lead-fund-row"));
      }
      if (!f.structured && f.replyText) rows.push(stackRow(`<p class="ap-row-text lead-fund-reply">${esc(f.replyText)}</p>`, "", "lead-fund-row"));
      if (f.pendingApprovals) rows.push(stackRow(`<p class="ap-row-text"><span class="lead-fund-dot is-amber" aria-hidden="true"></span>${f.pendingApprovals} ${f.pendingApprovals === 1 ? "draft waits" : "drafts wait"} for approval</p>`, '<a class="btn-ghost lead-fund-link" href="#settings/integrations" data-admin-only>Review drafts</a>', "lead-fund-pending"));
      rows.push(stackRow(`<p class="ap-row-sub">Checked ${esc(fmtDate(f.checkedAtMs))}${f.checkedBy ? ` by ${esc(memberName(f.checkedBy))}` : ""}${f.opportunityId ? ` · ACE ${esc(f.opportunityId)}` : ""}${f.sessionId ? ` · AI session ${esc(f.sessionId)}` : ""}</p>`, "", "lead-fund-meta"));
    }
    if (claimDue(f)) {
      const a = f.pocApproved;
      rows.push(stackRow(`<p class="lead-sum-contact-name"><span class="lead-fund-dot is-green" aria-hidden="true"></span>POC approved</p><p class="ap-row-sub">${esc([fmtDate(a.atMs), a.reference, a.amount !== null ? fundingMoney(a.amount, a.currency) : ""].filter(Boolean).join(" · "))}</p>`, btn("poc-clear", "Undo", "btn-ghost"), "lead-fund-poc"));
      rows.push(stackRow(`<p class="lead-sum-contact-name"><span class="lead-fund-dot is-amber" aria-hidden="true"></span>Claim sign-off document due</p><p class="ap-row-sub">Proof of execution · Skill: ${esc(CLAIM_SKILL)}</p>`, "", "lead-fund-claim"));
    }
    const checked = !!(f && f.checkedAtMs);
    rows.push(`<div class="ap-row lead-fund-actions" data-admin-only>${btn("run-check", checked ? "Check again" : "Check funding eligibility", "notify-claude-btn", "auto_awesome")}${checked ? btn("re-read", "Refresh", "btn-ghost") : ""}${claimDue(f) ? "" : btn("poc", "POC approved", "btn-ghost")}</div>`);
    const aside = f && f.catalog === "Sandbox" ? '<span class="lead-test-badge">Sandbox</span>' : "";
    return group("AWS funding", rows.join(""), { id: "lead-sum-funding", aside, tipText: "Eligibility, agent estimates and budget from AWS Partner Central for POC funding, Innovation Sandbox credits, MAP and other programmes. The agent drafts the POC and Innovation Sandbox requests; an admin approves each draft, and the account lead submits it in Partner Central. Nothing is submitted from the console." });
  }
  // ACE opportunity (ticket qLIDYPTSvzKqYLLsI8kC): a Hot Lead whose TAM company runs on AWS is drafted through the
  // Partner Central agent; the create waits for an admin's approval in Settings. Read when the summary opens.
  function aceHTML(l) {
    const v = aceViews.get(l.id);
    return v && v.data ? aceGroupHTML(v.data, { busy: v.busy }) : "";
  }
  async function loadLeadAce(id, stage, delayMs = 0) {
    const cur = aceViews.get(id);
    aceViews.set(id, { ...(cur || {}), stage, loading: true });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); // a stage move: let the trigger record it first
    try {
      const resp = await fetch(`/partnerCentral/v1/leads/${encodeURIComponent(id)}/ace`, { headers: await apiHeaders() });
      const body = await resp.json().catch(() => ({}));
      const prev = aceViews.get(id) || {};
      aceViews.set(id, { ...prev, loading: false, data: resp.ok && body && body.leadId === id ? body : null });
    } catch {
      aceViews.set(id, { ...(aceViews.get(id) || {}), loading: false });
    }
    if (summaryId === id && !sumBackdrop.hidden) renderSummary();
  }
  async function draftLeadAce(id) {
    const status = $("lead-sum-status");
    aceViews.set(id, { ...(aceViews.get(id) || {}), busy: true });
    renderSummary();
    status.textContent = "Drafting the ACE opportunity through the Partner Central agent… this can take a minute.";
    try {
      const resp = await fetch(`/partnerCentral/v1/leads/${encodeURIComponent(id)}/ace/draft`, { method: "POST", headers: await apiHeaders(), body: "{}" });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      const prev = aceViews.get(id) || {};
      aceViews.set(id, { ...prev, busy: false, data: body.ace && body.ace.leadId === id ? body.ace : prev.data });
      status.textContent = body.status === "awaiting-approval" ? "Drafted. The create waits for an admin's approval; nothing was written to Partner Central." : body.reason ? `Not drafted: ${body.reason}` : "Done.";
    } catch (err) {
      aceViews.set(id, { ...(aceViews.get(id) || {}), busy: false });
      status.textContent = `Couldn't draft the ACE opportunity: ${err && err.message ? err.message : err}`;
    }
    if (summaryId === id) renderSummary();
  }
  async function runFunding(id, act) {
    const status = $("lead-sum-status");
    const path = { "run-check": "/check", "re-read": "/refresh" }[act] || "/poc-approved"; // leading "/": a bare quoted word reads as an icon name to test/icon-font.test.mjs
    const verb = { "run-check": "check AWS funding", "re-read": "refresh the funding check" }[act] || "record the POC approval";
    status.textContent = act === "run-check" ? "Checking AWS funding… this can take a minute." : act === "re-read" ? "Reading the check from Partner Central…" : "Saving…";
    const btns = [...$("lead-sum-body").querySelectorAll("[data-funding]")];
    btns.forEach((b) => { b.disabled = true; });
    try {
      const resp = await fetch(`/partnerCentral/v1/funding/${encodeURIComponent(id)}${path}`, { method: "POST", headers: await apiHeaders(), body: JSON.stringify(act === "poc-clear" ? { clear: true } : {}) });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      const f = normaliseFunding(body.funding);
      if (f) funding.set(id, f);
      if (summaryId === id) renderSummary();
      status.textContent = act === "run-check" || act === "re-read" ? (f && f.pendingApprovals ? "Done. Drafts wait for an admin's approval; nothing was submitted." : "Done. Nothing was submitted.") : "Saved.";
    } catch (err) {
      status.textContent = `Couldn't ${verb}: ${err && err.message ? err.message : err}`;
      btns.forEach((b) => { b.disabled = false; });
    }
  }
  // AWS Partner Central lead enrichment and the lead score, in the drawer.
  const levelPill = (v) => (v ? `<span class="lead-pc-level lead-pc-level-${esc(v.toLowerCase())}">${esc(v)}</span>` : "");
  function partnerCentralHTML(l) {
    const pc = l.partnerCentral;
    const s = leadScore(l);
    const c = pc ? pc.customer : null;
    const i = pc ? pc.insights : null;
    const done = !!(pc && pc.status === "done");
    const busy = !!(pc && (pc.status === "sending" || pc.status === "running"));
    const programs = done && c.eligiblePrograms.length ? c.eligiblePrograms.map((p) => pill(p)).join(" ") : "";
    // AWS sends the windows in UTC; the console shows them in the viewer's own time, never UTC.
    const windows = done && i.outreachWindows.length ? i.outreachWindows.map((w) => outreachWindowText(w)).filter(Boolean).join(", ") : "";
    const rows = [
      row("Lead score", `<span class="lead-score${s.hot ? " lead-score-hot" : ""}${s.enriched ? "" : " lead-score-pending"}">${s.score} of 100</span>${s.hot ? ` <span class="ap-row-sub">Hot Lead from ${HOT_LEAD_SCORE}</span>` : ""}`),
      row("Status", esc(partnerCentralStatusText(pc)) + (pc && pc.catalog === "Sandbox" ? ' <span class="lead-test-badge">Sandbox</span>' : "")),
      done ? row("Lead readiness", levelPill(i.leadReadiness)) : "",
      done ? row("Marketplace engagement", levelPill(i.marketplaceEngagement)) : "",
      done ? row("Solution fit", esc([i.solutionScore, [i.solutionCategory, i.solutionSubCategory].filter(Boolean).join(" › ")].filter(Boolean).join(" · "))) : "",
      done ? row("Eligible programs", programs || esc("None listed")) : "",
      done ? row("Segment", esc([c.segment, c.companySize].filter(Boolean).join(" · "))) : "",
      done ? row("AWS classification", esc([c.industry, c.subIndustry].filter(Boolean).join(" › "))) : "",
      done ? row("AWS geography", esc([c.geo, c.region, c.subRegion, c.country].filter(Boolean).join(" · "))) : "",
      done ? row("Best channel", esc([i.recommendedChannel === "CALL" ? "Call" : i.recommendedChannel === "EMAIL" ? "Email" : i.recommendedChannel, windows].filter(Boolean).join(" · "))) : "",
      done && c.publicProfileSummary ? stackRow(`<p class="ap-row-sub">Public profile</p><p class="ap-row-text">${esc(c.publicProfileSummary)}</p>`) : "",
      stackRow(`<p class="ap-row-sub">How the score is made</p><ul class="lead-score-parts">${s.parts.map((p) => `<li><span>${esc(p.label)}</span><span>${p.points} / ${p.max}${p.from !== "Partner Central" && p.from !== "console" ? ` <span class="ap-row-sub">(${esc(p.from)})</span>` : ""}</span></li>`).join("")}</ul>`),
      canEdit() && !busy ? `<button type="button" class="ap-row-btn" id="lead-pc-send" data-editor-only>${done ? "Refresh from Partner Central" : pc && pc.status ? "Send to Partner Central again" : "Send to Partner Central"}</button>` : "",
    ].join("");
    return group("AWS Partner Central", rows, { id: "lead-sum-pc", tipText: "Lead enrichment and prospecting from AWS Partner Central: propensity to buy, AWS Marketplace engagement, solution fit and the AWS programs the company is eligible for. New leads are sent by themselves; a test lead uses the Sandbox catalogue." });
  }
  async function sendToPartnerCentral(id) {
    const resp = await fetch(`/partnerCentral/v1/leads/${encodeURIComponent(id)}/enrich`, { method: "POST", headers: await apiHeaders(), body: "{}" });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) return body.reason || body.error || `Partner Central didn't take it (HTTP ${resp.status}).`;
    return body.ok ? "Sent to Partner Central. The enrichment appears here when AWS has finished it." : `Not sent: ${body.reason || "no reason given"}`;
  }
  // Send all to Partner Central: preview, confirm, send, summarise.
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const catalogText = (c) => (c === "AWS" ? "AWS live" : "Sandbox");
  const skippedLines = (skipped) => Object.entries(skipped || {}).sort((a, b) => b[1] - a[1]).map(([why, n]) => `• ${n}: ${why}`);
  async function postSendAll(dryRun) {
    const resp = await fetch("/partnerCentral/v1/leads/enrich-all", { method: "POST", headers: await apiHeaders(), body: JSON.stringify(dryRun ? { dryRun: true } : {}) });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || !body.ok) throw new Error(body.reason || body.error || `HTTP ${resp.status}`);
    return body;
  }
  async function sendAllToPartnerCentral() {
    if (!canEdit()) return;
    const btn = $("leads-send-all-btn");
    btn.disabled = true;
    try {
      let plan;
      try { plan = await postSendAll(true); } catch (err) { await showAlert(`Couldn't check the leads: ${err.message}`, { title: "Send all to Partner Central" }); return; }
      const skippedN = Object.values(plan.skipped || {}).reduce((a, n) => a + n, 0);
      const lines = [`Catalogue: ${catalogText(plan.catalog)}${plan.testLeads ? ` (${plural(plan.testLeads, "test lead goes", "test leads go")} to the Sandbox)` : ""}`, ""];
      lines.push(`To send: ${plural(plan.toSend, "lead", "leads")}`);
      if (skippedN) lines.push(`Skipped: ${plural(skippedN, "lead", "leads")}`, ...skippedLines(plan.skipped));
      if (!plan.toSend) { await showAlert(lines.concat("", "No lead needs sending.").join("\n"), { title: "Send all to Partner Central" }); return; }
      lines.push("", "Each sent lead's first contact name and email go to AWS.");
      const ok = await showConfirm(lines.join("\n"), { title: "Send all to Partner Central", okLabel: `Send ${plural(plan.toSend, "lead", "leads")}` });
      if (!ok) return;
      btn.textContent = "Sending…";
      let out;
      try { out = await postSendAll(false); } catch (err) { await showAlert(`Send all didn't finish: ${err.message}`, { title: "Send all to Partner Central" }); return; }
      const skippedAfter = Object.values(out.skipped || {}).reduce((a, n) => a + n, 0);
      const failed = Array.isArray(out.failed) ? out.failed : [];
      const sum = [`Catalogue: ${catalogText(out.catalog)}`, "", `Sent: ${plural(out.sent || 0, "lead", "leads")}`];
      if (skippedAfter) sum.push(`Skipped: ${plural(skippedAfter, "lead", "leads")}`, ...skippedLines(out.skipped));
      sum.push(`Failed: ${plural(failed.length, "lead", "leads")}`, ...failed.map((f) => `• ${f.name || f.id}: ${f.reason || "no reason given"}`));
      if (out.notReached) sum.push("", `${plural(out.notReached, "lead was", "leads were")} not reached in time. Press Send all to Partner Central again to send the rest.`);
      if (out.sent) sum.push("", "Each lead's enrichment appears on its card when AWS has finished it.");
      render();
      await showAlert(sum.join("\n"), { title: "Sent to Partner Central" });
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">send</span>Send all to Partner Central';
    }
  }
  $("leads-send-all-btn").addEventListener("click", () => { sendAllToPartnerCentral(); });
  // A network operator inquiry's summary: the person, their details, the pipeline, website activity and history.
  function renderOperatorSummary(l) {
    const stageOptions = stagesFor(l.leadType).map((s) => `<option value="${s.key}"${s.key === l.stage ? " selected" : ""}>${esc(s.label)}</option>`).join("");
    const f = l.operator || {};
    const name = leadName(l);
    $("lead-sum-title").textContent = name;
    $("lead-sum-sub").textContent = companyLine(l);
    $("lead-sum-logo").innerHTML = logoHTML(null, name);
    const panel = $("lead-summary-panel");
    panel.style.cssText = ""; panel.dataset.industry = ""; panel.dataset.leadType = "operator";
    $("lead-sum-badges").innerHTML = `${typeChipHTML(l)}${l.test ? '<span class="lead-test-badge">Test</span>' : ""}`;
    const keepStage = document.activeElement && document.activeElement.id === "lead-sum-stage";
    $("lead-sum-body").innerHTML = `
      ${contactsHTML(l)}
      ${group("Network operator", [
        row("I am", esc(audienceLabel(f.audience))),
        row("Where they plan to operate", esc(f.region || "")),
        row("Industry they want to run", esc(f.networkIndustry || "")),
        row("Background", esc(backgroundLabel(f.background))),
        f.message ? stackRow(`<p class="ap-row-label">Message</p><p class="ap-row-text">${esc(f.message)}</p>`, "", "lead-sum-message") : "",
      ].join(""), { id: "lead-sum-operator" })}
      ${group("Lead", [
        row("Type", esc(leadTypeLabel(l.leadType))),
        row("Stage", `<select id="lead-sum-stage" class="lead-sum-stage" aria-label="Stage" data-editor-only>${stageOptions}</select><span class="lead-sum-stage-ro">${esc(stageLabel(l.stage))}</span>`),
        row("Priority", priorityHTML(l)),
        row("Assignee", esc(l.assignee ? memberName(l.assignee) : "Unassigned")),
        row("Source", esc(sourceText(l))),
        row("Source page", pageLink(l)),
        row("Created", esc(fmtDate(l.createdAtMs))),
        row("Updated", esc(fmtDate(l.updatedAtMs))),
      ].join(""), { id: "lead-sum-lead" })}
      ${group("AWS Partner Central", row("Status", esc("Not sent: network operator inquiries are people, not companies")), { id: "lead-sum-pc" })}
      ${l.websiteActivity.length ? group("Website activity", [...l.websiteActivity].reverse().map((a) => stackRow(`<p class="ap-row-text">${esc(a.label || "Website form")}${a.detail ? ` · ${esc(a.detail)}` : ""}</p><p class="ap-row-sub">${esc(a.atMs ? fmtDate(a.atMs) : "")}</p>`)).join(""), { id: "lead-sum-activity" }) : ""}
      ${historyHTML(l)}`;
    $("lead-sum-delete").hidden = !canEdit();
    $("lead-sum-enrich").hidden = true; // a person, not a company: nothing to research
    $("lead-sum-status").textContent = "";
    if (keepStage) $("lead-sum-stage").focus();
  }
  function renderSummary() {
    const l = leads.find((x) => x.id === summaryId);
    if (!l) { closeSummary(); return; }
    if (isOperator(l)) { renderOperatorSummary(l); return; }
    const av = aceViews.get(l.id);
    if (av && !av.loading && !av.busy && av.stage !== l.stage) loadLeadAce(l.id, l.stage, 2500);
    $("lead-sum-enrich").hidden = !canEdit();
    $("lead-summary-panel").dataset.leadType = "company";
    const entry = leadIndustryEntry(l);
    const e = l.enrichment;
    const stageOptions = stagesFor(l.leadType).map((s) => `<option value="${s.key}"${s.key === l.stage ? " selected" : ""}>${esc(s.label)}</option>`).join("");
    $("lead-sum-title").textContent = l.company.name;
    $("lead-sum-sub").textContent = companyLine(l);
    $("lead-sum-logo").innerHTML = logoHTML(e, l.company.name);
    wireLogoFallback($("lead-sum-logo"));
    const panel = $("lead-summary-panel");
    panel.style.cssText = industryStyle(entry);
    panel.dataset.industry = entry.key;
    $("lead-sum-badges").innerHTML = `${chipHTML(l)}${l.test ? '<span class="lead-test-badge">Test</span>' : ""}`;
    const keepStage = document.activeElement && document.activeElement.id === "lead-sum-stage";
    $("lead-sum-body").innerHTML = `
      ${contactsHTML(l)}
      ${awsHTML(l)}
      ${partnerCentralHTML(l)}
      ${fundingHTML(l)}
      ${aceHTML(l)}
      <div id="lead-sum-research">${researchGroupsHTML(e, l.leadType === "operator" || l.test ? undefined : l.walkthroughBrand || null)}</div>
      ${group("Lead", [
        row("Stage", `<select id="lead-sum-stage" class="lead-sum-stage" aria-label="Stage" data-editor-only>${stageOptions}</select><span class="lead-sum-stage-ro">${esc(stageLabel(l.stage))}</span>`),
        row("Priority", priorityHTML(l)),
        row("Assignee", esc(l.assignee ? memberName(l.assignee) : "Unassigned")),
        row("Inbound", esc(inboundLabel(l))),
        row("Source", esc(sourceText(l))),
        row("Source page", pageLink(l)),
        row("Source industry", esc(l.sourceIndustry)),
        row("Created", esc(fmtDate(l.createdAtMs))),
        row("Updated", esc(fmtDate(l.updatedAtMs))),
        row("Customer account", l.customerAccount ? esc(l.customerAccount.name || l.customerAccount.id) + (l.customerAccount.id && l.customerAccount.name ? ` (${esc(l.customerAccount.id)})` : "") : ""),
      ].join(""), { id: "lead-sum-lead" })}
      ${group("Company", [
        row("Name", esc(l.company.name)),
        row("Website", l.company.website ? linkOf(l.company.website) : ""),
        row("Alternative names", esc(l.company.altNames.join(", "))),
        row("Email domains", esc(l.company.emailDomains.join(", "))),
        row("Industry", l.company.industry ? esc(l.company.industry) : ""),
        row("Countries", l.company.countries.length ? esc(l.company.countries.join(", ")) : ""),
        row("AWS account ID", esc(l.company.awsAccountId || "")),
        row("Stores", l.company.storeCount != null ? esc(l.company.storeCount.toLocaleString("en-GB")) : ""),
      ].join(""), { id: "lead-sum-company" })}
      ${tamHTML(l)}
      ${prospectHTML(l)}
      ${l.websiteActivity.length ? group("Website activity", [...l.websiteActivity].reverse().map((a) => stackRow(`<p class="ap-row-text">${esc(a.label || "Website form")}${a.detail ? ` · ${esc(a.detail)}` : ""}</p><p class="ap-row-sub">${esc(a.atMs ? fmtDate(a.atMs) : "")}</p>`)).join(""), { id: "lead-sum-activity" }) : ""}
      ${historyHTML(l)}`;
    $("lead-sum-delete").hidden = !canEdit();
    setEnrichButton($("lead-sum-enrich"), e);
    const sumStatus = enrichmentStatus(e);
    if (sumStatus || enrichStatusShown.summary) { $("lead-sum-status").textContent = sumStatus; enrichStatusShown.summary = !!sumStatus; }
    wireLogoFallback($("lead-sum-body"));
    if (keepStage) $("lead-sum-stage").focus();
  }
  function openSummary(id) {
    if (!leads.some((x) => x.id === id)) return;
    summaryId = id;
    $("lead-sum-status").textContent = "";
    const l0 = leads.find((x) => x.id === id);
    if (l0 && !isOperator(l0)) loadLeadAce(id, l0.stage);
    renderSummary();
    sumBackdrop.hidden = false;
    $("lead-sum-close").focus();
  }
  // "#promote/leads?lead=<id>" (app.js): its summary, once the leads are read. One that is archived
  // or gone leaves the board as it is.
  function showLead(id) { if (leadsLoaded) openSummary(id); else waitingLead = id; }
  function closeSummary(restoreFocus = true) {
    const id = summaryId;
    summaryId = null; sumBackdrop.hidden = true;
    if (restoreFocus && id) { const t = board.querySelector(`.lead-card[data-lead-id="${CSS.escape(id)}"]`); if (t) t.focus(); }
  }
  $("lead-sum-close").addEventListener("click", () => closeSummary());
  sumBackdrop.addEventListener("mousedown", (e) => { if (e.target === sumBackdrop) closeSummary(); });
  sumBackdrop.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeSummary(); return; }
    if (e.key !== "Tab") return; // keep focus inside the drawer
    const f = [...$("lead-summary-panel").querySelectorAll("button, a[href], select, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  $("lead-sum-body").addEventListener("click", async (e) => {
    const pcBtn = e.target.closest && e.target.closest("#lead-pc-send");
    if (pcBtn && summaryId && canEdit()) {
      pcBtn.disabled = true; $("lead-sum-status").textContent = "Sending to Partner Central…";
      try { $("lead-sum-status").textContent = await sendToPartnerCentral(summaryId); } catch (err) { $("lead-sum-status").textContent = `Couldn't send: ${err && err.message ? err.message : err}`; pcBtn.disabled = false; }
      return;
    }
    const aceBtn = e.target.closest && e.target.closest("#lead-sum-ace-draft");
    if (aceBtn && summaryId && !aceBtn.disabled) { draftLeadAce(summaryId); return; }
    const fund = e.target.closest && e.target.closest("[data-funding]");
    if (fund && summaryId && !fund.disabled) { runFunding(summaryId, fund.dataset.funding); return; }
    const prio = e.target.closest && e.target.closest(".lead-prio-btn");
    if (prio && summaryId && !prio.disabled) {
      const act = prio.dataset.prio;
      nudge(summaryId, act === "top" ? "top" : act === "up" ? -1 : 1);
      // The drawer was redrawn: keep focus in it (on the same button, or the next one still usable) so Esc and Tab keep working.
      const btns = [...$("lead-sum-body").querySelectorAll(".lead-prio-btn")].filter((b) => !b.disabled);
      const again = btns.find((b) => b.dataset.prio === act) || btns[0] || $("lead-sum-close");
      if (again) again.focus();
      return;
    }
    if (!e.target.closest || !e.target.closest("#lead-sum-add-contact") || !summaryId) return;
    const id = summaryId; closeSummary(false); openLead(id);
  });
  $("lead-sum-body").addEventListener("change", (e) => {
    const sel = e.target.closest && e.target.closest("#lead-sum-stage");
    if (sel && summaryId) moveTo(summaryId, sel.value);
  });
  $("lead-sum-edit").addEventListener("click", () => { const id = summaryId; closeSummary(false); openLead(id); });
  // The lead stays, and stays open, until the server has deleted it (delete-flow.js).
  let disarm = 0; // one press's time limit must not undo a later press
  const deleteLead = (l, button, after) => runDelete({
    key: `leads/${l.id}`, button, after,
    remove: () => runTransaction(db, async (tx) => { tx.delete(doc(db, "leads", l.id)); }),
    busyText: "Deleting lead…", doneText: "Lead deleted", failTitle: "Lead not deleted",
  });
  $("lead-sum-delete").addEventListener("click", async () => {
    const l = leads.find((x) => x.id === summaryId);
    if (!l || !canEdit()) return;
    const btn = $("lead-sum-delete");
    if (!btn.dataset.armed) { // a second click confirms, in the page (no native dialog)
      btn.dataset.armed = "1"; btn.textContent = "Click again to delete";
      disarm = setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Delete lead"; }, 6000);
      return;
    }
    clearTimeout(disarm); delete btn.dataset.armed; btn.textContent = "Delete lead";
    await deleteLead(l, btn, () => { if (summaryId === l.id) closeSummary(false); });
  });
  $("lead-sum-enrich").addEventListener("click", async () => {
    if (!canEdit() || !summaryId) return;
    const btn = $("lead-sum-enrich"); const status = $("lead-sum-status");
    btn.disabled = true; status.textContent = "Starting the research…";
    try { const r = await runEnrich(summaryId); status.textContent = r.message; enrichStatusShown.summary = true; if (!r.ok) btn.disabled = false; }
    catch (err) { status.textContent = `Enrichment failed: ${err && err.message ? err.message : err}`; btn.disabled = false; }
  });

  // ── The form ────────────────────────────────────────────────────────────
  function fillStages(type = "company") {
    $("lead-stage").innerHTML = stagesFor(type).map((s) => `<option value="${s.key}">${esc(s.label)}</option>`).join("");
  }
  $("lead-audience").innerHTML = `<option value="">Not given</option>` + AUDIENCES.map((a) => `<option value="${a.key}">${esc(a.label)}</option>`).join("");
  $("lead-background").innerHTML = `<option value="">Not given</option>` + BACKGROUNDS.map((b) => `<option value="${b.key}">${esc(b.label)}</option>`).join("");
  // The form for a company lead or a network operator inquiry (a person: no company, one contact).
  function setFormType(type) {
    formType = type === "operator" ? "operator" : "company";
    const fr = formType === "operator";
    $("lead-backdrop").dataset.leadType = formType;
    $("lead-company-section").hidden = fr;
    $("lead-operator-section").hidden = !fr;
    $("lead-add-contact-section").hidden = fr;
    fillStages(formType);
  }
  function fillAssignees(selected) {
    const sel = $("lead-assignee");
    const keep = selected != null ? selected : sel.value;
    const list = members.slice().sort((a, b) => memberName(a.email).localeCompare(memberName(b.email)));
    if (keep && !list.some((m) => m.email === keep)) list.push({ email: keep });
    sel.innerHTML = `<option value="">Unassigned</option>` + list.map((m) => `<option value="${esc(m.email)}">${esc(memberName(m.email))}</option>`).join("");
    sel.value = keep || "";
  }

  // Each contact is its own inset grouped card of label/value rows.
  function contactRowHTML(c, i) {
    const roles = `<option value="">None</option>` + BUYING_ROLES.map((r) => `<option value="${r.key}"${r.key === c.buyingRole ? " selected" : ""}>${esc(r.label)}</option>`).join("");
    const e = c.enrichment;
    const note = e ? `<div class="ap-row ap-row-line lead-contact-enriched">Enriched${e.added && e.added.length ? `: added ${esc(e.added.join(", "))}` : ""}${e.listedAs ? ` · listed as ${esc(e.listedAs)}` : ""}</div>` : "";
    // A network operator inquiry is one person: name, email and LinkedIn only.
    const fr = formType === "operator";
    const field = (label, input, companyOnly) => `<label class="ap-row ap-field"${companyOnly && fr ? " hidden" : ""}><span class="ap-row-label">${label}</span>${input}</label>`;
    return `<fieldset class="lead-contact ap-section" data-index="${i}">
      <legend class="ap-group-title">${fr ? "Person" : `Contact ${i + 1}`}</legend>
      <div class="ap-group">
        ${field(fr ? "Full name" : "Name", `<input type="text" class="lc-name" maxlength="120" value="${esc(c.name)}" autocomplete="off">`)}
        ${field("Job title", `<input type="text" class="lc-title" maxlength="120" value="${esc(c.jobTitle)}" autocomplete="off">`, true)}
        ${field("Buying role", `<select class="lc-role" aria-label="Buying role">${roles}</select>`, true)}
        ${field("Email", `<input type="text" class="lc-email" maxlength="200" value="${esc(c.email)}" autocomplete="off">`)}
        ${field("LinkedIn", `<input type="text" class="lc-linkedin" maxlength="300" value="${esc(c.linkedin)}" placeholder="linkedin.com/in/…" autocomplete="off">`)}
        ${field("AWS account ID", `<input type="text" class="lc-aws" maxlength="14" inputmode="numeric" value="${esc(c.awsAccountId)}" placeholder="12 digits, if known" autocomplete="off">`, true)}
        ${note}
        ${fr ? "" : '<button type="button" class="ap-row-btn ap-destructive lc-remove" data-editor-only>Remove contact</button>'}
      </div>
    </fieldset>`;
  }
  function renderContacts() {
    $("lead-contacts").innerHTML = draft.contacts.map(contactRowHTML).join("");
  }
  // Rows -> draft (keeping each contact's enrichment, which has no input).
  function readContacts() {
    draft.contacts = [...$("lead-contacts").querySelectorAll(".lead-contact")].map((fs) => ({
      ...draft.contacts[Number(fs.dataset.index)],
      name: fs.querySelector(".lc-name").value, jobTitle: fs.querySelector(".lc-title").value,
      buyingRole: fs.querySelector(".lc-role").value, email: fs.querySelector(".lc-email").value,
      linkedin: fs.querySelector(".lc-linkedin").value, awsAccountId: fs.querySelector(".lc-aws").value,
    }));
  }
  $("lead-add-contact").addEventListener("click", () => { readContacts(); draft.contacts.push(blankContact()); renderContacts(); });
  $("lead-contacts").addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest(".lc-remove");
    if (!btn) return;
    readContacts();
    draft.contacts.splice(Number(btn.closest(".lead-contact").dataset.index), 1);
    renderContacts();
  });

  function setError(msg) { const e = $("lead-error"); e.textContent = msg || ""; e.hidden = !msg; }

  // The Enrich / Refresh info button: its label follows the record, and it waits while a run is underway.
  const enrichStatusShown = { summary: false, form: false };
  function setEnrichButton(btn, e) {
    btn.lastChild.textContent = ` ${enrichButtonLabel(e)}`;
    btn.disabled = enrichmentRunning(e);
  }
  function renderEnrichment(l) {
    const e = l && l.enrichment;
    const box = $("lead-enrichment");
    // The walkthrough brand needs a saved company lead (not a test lead or an operator inquiry).
    box.innerHTML = researchGroupsHTML(e, l && l.id && l.leadType !== "operator" && !l.test ? l.walkthroughBrand || null : undefined);
    wireLogoFallback(box);
    setEnrichButton($("lead-enrich-btn"), e);
    const st = enrichmentStatus(e);
    if (st || enrichStatusShown.form) { $("lead-enrich-status").textContent = st; enrichStatusShown.form = !!st; }
  }
  function renderAccount(l) {
    const a = l && l.customerAccount;
    $("lead-account-line").textContent = a ? `${a.name || a.id}${a.id && a.name ? ` (${a.id})` : ""}` : "Not linked yet";
    $("lead-account-name").value = a ? a.name : "";
    $("lead-account-id").value = a ? a.id : "";
    $("lead-convert-btn").textContent = a ? "Update linked account" : "Convert and link account";
  }

  function fill(l) {
    setFormType(l.leadType);
    $("lead-region").value = (l.operator && l.operator.region) || "";
    $("lead-background").value = (l.operator && l.operator.background) || "";
    $("lead-audience").value = (l.operator && l.operator.audience) || "";
    $("lead-network-industry").value = (l.operator && l.operator.networkIndustry) || "";
    // The message and the form that sent it have no input: an edit keeps them.
    draft.operator = { message: (l.operator && l.operator.message) || "", form: (l.operator && l.operator.form) || "" };
    $("lead-name").value = l.company.name;
    $("lead-website").value = l.company.website;
    $("lead-alt-names").value = (l.company.altNames || []).join(", ");
    $("lead-email-domains").value = (l.company.emailDomains || []).join(", ");
    $("lead-industry").value = l.company.industry;
    $("lead-countries").value = l.company.countries.join(", ");
    $("lead-stores").value = l.company.storeCount == null ? "" : String(l.company.storeCount);
    $("lead-aws-account").value = l.company.awsAccountId || "";
    $("lead-stage").value = l.stage;
    $("lead-source").value = l.source;
    fillAssignees(l.assignee);
    draft.contacts = l.contacts.length ? l.contacts.map((c) => ({ ...c })) : [blankContact()];
    renderContacts();
  }

  function openLead(id) {
    openId = id || null;
    const l = id ? leads.find((x) => x.id === id) : null;
    if (id && !l) return;
    const type = l ? l.leadType : view;
    $("lead-title").textContent = l ? leadName(l) : (type === "operator" ? "New network operator inquiry" : "New lead");
    setError("");
    $("lead-enrich-status").textContent = "";
    $("lead-existing").hidden = !l || type === "operator"; // research and customer accounts are for companies
    $("lead-delete").hidden = !l;
    if (l) { fill(l); if (type !== "operator") { renderEnrichment(l); renderAccount(l); } }
    else {
      fill({ leadType: type, operator: { region: "", background: "", audience: "", networkIndustry: "", message: "", form: "" }, company: { name: "", website: "", industry: "", countries: [], storeCount: null, awsAccountId: "" }, contacts: [], stage: defaultStageFor(type), source: "Manual", assignee: me() });
    }
    backdrop.hidden = false;
    (type === "operator" ? $("lead-contacts").querySelector(".lc-name") : $("lead-name")).focus();
  }
  function closeLead() { backdrop.hidden = true; openId = null; }

  function gather() {
    readContacts();
    const fr = formType === "operator";
    return leadFromForm({
      leadType: formType, region: fr ? $("lead-region").value : "", background: fr ? $("lead-background").value : "", audience: fr ? $("lead-audience").value : "",
      networkIndustry: fr ? $("lead-network-industry").value : "", message: fr && draft.operator ? draft.operator.message : "", form: fr && draft.operator ? draft.operator.form : "",
      name: fr ? "" : $("lead-name").value, website: $("lead-website").value, industry: $("lead-industry").value,
      altNames: fr ? "" : $("lead-alt-names").value, emailDomains: fr ? "" : $("lead-email-domains").value,
      countries: $("lead-countries").value, storeCount: $("lead-stores").value, awsAccountId: $("lead-aws-account").value,
      contacts: draft.contacts, stage: $("lead-stage").value, source: $("lead-source").value, assignee: $("lead-assignee").value,
    });
  }

  // Writes the form (and anything in `extra`); returns the lead's id.
  async function persist(extra) {
    const r = gather();
    if (r.errors.length) { setError(r.errors.join(" ")); return null; }
    setError("");
    const f = r.fields;
    if (!openId && !extra && f.leadType !== "operator") { // a person is never matched to Prospects (TAM)
      const placed = await placeNew(f);
      if (placed) { if (placed.id) openId = placed.id; return placed; }
    }
    if (!openId) {
      const ref = await addDoc(collection(db, "leads"), {
        ...f, customerAccount: null, ...(extra || {}),
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), stageChangedAt: serverTimestamp(), createdByEmail: me(), updatedByEmail: me(),
      });
      openId = ref.id;
      return ref.id;
    }
    const before = leads.find((x) => x.id === openId);
    const patch = { ...f, ...(extra || {}), updatedAt: serverTimestamp(), updatedByEmail: me() };
    if (!before || before.stage !== (patch.stage || f.stage)) patch.stageChangedAt = serverTimestamp();
    await updateDoc(doc(db, "leads", openId), patch);
    return openId;
  }

  // A new lead, matched to Prospects (TAM) the way a website lead is. Returns
  // { id, message } (id null for AWS), or null to save it as a plain lead
  // (Prospects can't be read, or the name can't hold a TAM record).
  async function placeNew(f) {
    let prospects;
    try { prospects = (await getDocs(collection(db, "prospects"))).docs.map((d) => normaliseProspect(d.id, d.data())); } catch { return null; }
    const contact = f.contacts.find((c) => c.email) || f.contacts[0] || null;
    const plan = planInbound({ prospects, leads: allLeads, company: f.company, contact });
    if (plan.kind === "none") return null;
    const stamp = { updatedAt: serverTimestamp(), updatedByEmail: me() };
    const pRef = doc(db, "prospects", plan.prospectId);
    if (plan.kind === "aws") {
      const day = new Date().toISOString().slice(0, 10);
      let contacts = plan.prospect ? plan.prospect.contacts : [];
      for (const c of f.contacts) contacts = mergeContact(contacts, awsContactFrom(c, day));
      if (plan.createProspect) await setDoc(pRef, { ...plan.createProspect, contacts, createdAt: serverTimestamp(), createdByEmail: me(), ...stamp });
      else await updateDoc(pRef, { contacts, ...stamp });
      awsOpen = true; renderAws();
      return { id: null, message: "From AWS: added to the AWS tile, not as a lead." };
    }
    const link = { leadId: plan.leadId, status: "converted" };
    if (plan.createProspect) await setDoc(pRef, { ...plan.createProspect, ...link, createdAt: serverTimestamp(), createdByEmail: me(), ...stamp });
    else if (plan.linkProspect) await updateDoc(pRef, { ...link, ...stamp });
    if (plan.lead) {
      const m = mergeInbound(plan.lead, f, f.contacts);
      await updateDoc(doc(db, "leads", plan.lead.id), { company: m.company, contacts: m.contacts, inboundCount: m.inboundCount, ...(plan.lead.prospectId ? {} : { prospectId: plan.prospectId }), ...stamp });
      return { id: plan.lead.id, message: `Added to the existing lead for ${plan.lead.company.name} (${inboundLabel({ inboundCount: m.inboundCount })}).` };
    }
    await setDoc(doc(db, "leads", plan.leadId), {
      ...f, customerAccount: null, prospectId: plan.prospectId, inboundCount: 1,
      createdAt: serverTimestamp(), stageChangedAt: serverTimestamp(), createdByEmail: me(), ...stamp,
    });
    return { id: plan.leadId, message: "" };
  }

  $("lead-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!canEdit()) return;
    $("lead-save").disabled = true;
    try {
      const saved = await persist();
      if (saved) {
        closeLead();
        if (saved.message && saved.id && leads.some((x) => x.id === saved.id)) { openSummary(saved.id); $("lead-sum-status").textContent = saved.message; }
        else if (saved.message) { const st = $("leads-aws-status"); if (st) st.textContent = saved.message; }
      }
    } catch (err) { setError(`Couldn't save: ${err && err.message ? err.message : err}`); }
    finally { $("lead-save").disabled = false; }
  });
  $("lead-close").addEventListener("click", closeLead);
  $("lead-cancel").addEventListener("click", closeLead);
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) closeLead(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !backdrop.hidden) closeLead(); });
  $("leads-add-btn").addEventListener("click", () => openLead(null));
  $("leads-empty-add").addEventListener("click", () => openLead(null));

  $("lead-delete").addEventListener("click", async () => {
    const l = leads.find((x) => x.id === openId);
    if (!l || !canEdit()) return;
    const btn = $("lead-delete");
    if (!btn.dataset.armed) { // a second click confirms, in the page (no native dialog)
      btn.dataset.armed = "1"; btn.textContent = "Click again to delete";
      disarm = setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Delete lead"; }, 6000);
      return;
    }
    clearTimeout(disarm); delete btn.dataset.armed; btn.textContent = "Delete lead";
    await deleteLead(l, btn, () => { if (openId === l.id) closeLead(); });
  });

  // Queues an enrichment run for a saved lead. The agent's findings arrive
  // through the leads snapshot, which re-renders the drawer and the form.
  async function runEnrich(id) {
    // A lead the check stopped ("Research anyway") is researched without the check.
    const l = leads.find((x) => x.id === id);
    const force = enrichmentSkipped(l && l.enrichment);
    const resp = await fetch("/leadEnrich/v1/enrich", { method: "POST", headers: await apiHeaders(), body: JSON.stringify({ leadId: id, ...(force ? { force: true } : {}) }) });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) return { ok: false, message: body.error || `Enrichment failed (HTTP ${resp.status}).` };
    return { ok: true, message: "Researching the company on the web… the findings appear here when it finishes (usually under two minutes)." };
  }

  // Logos for the website walkthrough: Find logos again and a checked upload, in the drawer and the form.
  wireLogoActions($("lead-sum-body"), { target: () => ({ leadId: summaryId }), headers: () => apiHeaders(), canEdit });
  wireLogoActions($("lead-enrichment"), { target: () => ({ leadId: openId }), headers: () => apiHeaders(), canEdit });
  // The walkthrough brand: set, Find logos, upload, use a record's logos, remove (functions/lead-enrich.js /v1/brand).
  wireBrandActions($("lead-sum-body"), { target: () => ({ leadId: summaryId }), headers: () => apiHeaders(), canEdit });
  wireBrandActions($("lead-enrichment"), { target: () => ({ leadId: openId }), headers: () => apiHeaders(), canEdit });
  $("lead-enrich-btn").addEventListener("click", async () => {
    if (!canEdit() || !openId) return;
    const status = $("lead-enrich-status");
    const btn = $("lead-enrich-btn");
    btn.disabled = true;
    status.textContent = "Saving, then starting the research…";
    try {
      if (!(await persist())) { status.textContent = ""; btn.disabled = false; return; }
      const r = await runEnrich(openId);
      status.textContent = r.message; enrichStatusShown.form = true;
      if (!r.ok) btn.disabled = false;
    } catch (err) {
      status.textContent = `Enrichment failed: ${err && err.message ? err.message : err}`;
      btn.disabled = false;
    }
  });

  $("lead-convert-btn").addEventListener("click", async () => {
    if (!canEdit() || !openId) return;
    const c = conversionFields({ name: $("lead-account-name").value, id: $("lead-account-id").value });
    if (c.error) { setError(c.error); return; }
    try {
      if (await persist({ stage: c.fields.stage, customerAccount: c.fields.customerAccount })) closeLead();
    } catch (err) { setError(`Couldn't convert: ${err && err.message ? err.message : err}`); }
  });

  // ── AWS ACE opportunities (under the board) ─────────────────────────────
  // Loading and the count/KPI/stage header live here; the grid is ace-grid.js.
  let aceRows = null;
  let aceMeta = {};
  let aceGrid = null;
  const grid = () => aceGrid || (aceGrid = mountAceGrid({ host: $("ace-grid"), pop: $("ace-pop"), onOpenLead: (id) => openSummary(id), onOpen: (id, from) => { const r = (aceRows || []).find((x) => x.id === id); if (r) aceDetail().open(r, from); } }));
  // The detail dialog: a saved or created opportunity replaces/joins its table row straight away.
  let aceDlg = null;
  const aceDetail = () => aceDlg || (aceDlg = mountAceDetail({
    backdrop: $("ace-backdrop"), apiHeaders, canEdit, runDelete,
    onSaved: (opp) => {
      if (!opp || !opp.id) return;
      const i = (aceRows || []).findIndex((x) => x.id === opp.id);
      aceRows = aceRows || [];
      if (i >= 0) aceRows[i] = { ...aceRows[i], ...opp }; else aceRows.unshift(opp);
      renderAce();
    },
  }));
  const aceAlert = (msg) => {
    $("ace-alert-text").textContent = msg; $("ace-alert").hidden = !msg;
  };
  // The table reads the console's synced copy of AWS Partner Central (the server syncs first when the
  // copy is over 15 minutes old). `sync: true` is the Sync now button: sync from AWS, then the same answer.
  async function loadAce({ sync = false } = {}) {
    aceAlert("");
    $("ace-count").textContent = sync ? "Syncing…" : "Loading…";
    $("ace-refresh").disabled = true;
    if (aceRows) grid().setLoading(true);
    try {
      const resp = sync
        ? await fetch("/partnerCentral/v1/ace/refresh", { method: "POST", headers: await apiHeaders(), body: "{}" })
        : await fetch("/partnerCentral/v1/ace", { method: "GET", headers: await apiHeaders() });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(resp.status === 403 ? (body.error || "Only editors and admins can see the ACE opportunities.") : (body.error || `HTTP ${resp.status}`));
      aceRows = Array.isArray(body.opportunities) ? body.opportunities : [];
      aceMeta = body;
      renderAce(body);
    } catch (err) {
      aceRows = null;
      for (const id of ["ace-kpis", "ace-grid", "ace-empty"]) $(id).hidden = true;
      $("ace-count").textContent = "";
      $("ace-synced").textContent = "";
      aceAlert(`Couldn't load the ACE opportunities: ${err && err.message ? err.message : err}`);
    } finally { if (aceGrid) aceGrid.setLoading(false); $("ace-refresh").disabled = false; }
  }
  function kpiCard(icon, label, value, tone) {
    return `<div class="ace-kpi" data-kpi="${tone}"><span class="ace-kpi-icon" aria-hidden="true"><span class="material-symbols-outlined">${icon}</span></span><div class="ace-kpi-text"><div class="ace-kpi-label">${esc(label)}</div><div class="ace-kpi-value">${value}</div></div></div>`;
  }
  function renderAce(meta = aceMeta) {
    if (!aceRows) return;
    const rows = aceRows;
    const n = rows.length;
    $("ace-count").innerHTML = `${n}${meta.catalog === "Sandbox" ? ' <span class="ace-flag">Sandbox</span>' : ""}${meta.truncated ? ' <span class="ace-flag">first 300 shown</span>' : ""}`;
    // When the copy was last synced from AWS; a failed sync says so beside the rows of the last good one.
    $("ace-synced").textContent = syncedLabel(meta);
    aceAlert(meta.syncError ? `Couldn't sync with AWS Partner Central: ${meta.syncError} Showing the opportunities as last synced.` : "");
    $("ace-empty").hidden = n > 0;
    for (const id of ["ace-kpis", "ace-grid"]) $(id).hidden = n === 0;
    if (n) {
      const k = kpis(rows);
      const rev = k.revenue.length ? k.revenue.map((r) => esc(formatMonthly(r))).join(" · ") : "–";
      $("ace-kpis").innerHTML = kpiCard("payments", "Expected monthly AWS revenue", rev, "revenue") + kpiCard("check_circle", "Approved", k.approved, "approved") + kpiCard("report", "Needs action", k.needsAction, "action");
    }
    grid().setRows(rows, leads);
  }
  $("ace-refresh").addEventListener("click", () => loadAce({ sync: true }));
  $("ace-new").addEventListener("click", (e) => aceDetail().openNew(e.currentTarget));
  // Retry: sync again when rows are showing (the sync failed); a load that failed outright is loaded again.
  $("ace-retry").addEventListener("click", () => loadAce({ sync: !!aceRows }));

  return { start, stop, render, stageLabel, roleLabel, open: openLead, openSummary, showLead };
}
