// Staff Kanban: the console page (KB-NAV … KB-SET in
// kanban-staff-board/REQUIREMENTS.md). Ported from the signed-off prototype
// (kanban-staff-board/prototype/js/kanban.js) with its local mock state
// replaced by kanban-store.js, its people by the console's members and its
// releases by the console's own `releases` collection. app.js loads this
// module the first time someone opens #staff-kanban and calls
// mountStaffKanban() once; show() is then called on every route change.
import { createStore } from "./kanban-store.js";
import { KBEditor } from "./kanban-editor.js";
import { colourFor, photoSrcFor, setAvatarMember, getAvatarMember, initialOf, splitName } from "../avatar.js";
import { createResultReader, useContinuousMode, isAndroidDevice } from "../dictation-results.js";
import { standingBlock } from "../ticket-context-view.js";
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENT_BYTES, attachmentContentType, isAllowedAttachmentType, attachmentKind } from "../item-attachments.js";
import {
  STATUSES, STATUS_LABEL, RESOLUTIONS, TYPES, PRIORITIES, LINK_TYPES, CORE_FIELDS, OPTIONAL_FIELDS, FIELD_LABEL,
  res, statusLabel, statusShort, typeOf, prioOf, remaining, fmtH, parseDur, fmtUnit, toMins, fmtDate, daysBetween, workingDaysUntil,
  statusChange, currentReleaseId, rankBetween, byBoardOrder, dropNeighbours, fold, searchTickets, hasInlineImages, PICK_LIMIT, filterTasks, SHOW_FILTERS, SHOW_COLUMNS, agentDraft, keyNumber, isoDay,
  canonicalEmail, isAliasEmail, REACTIONS, reactionPeople, newCriterionId, AC_MAX_ITEMS, AC_MAX_TEXT, editActivity, ticketHash, ticketFromSub,
  isAgentId, CROSS_LINK_TYPES, BOARD_LABEL, moveRefusal, LOCK_REASON_MAX,
  MAX_LEVELS, LEVEL_NAMES, levelName, ancestorsOf, levelOf, heightOf, parentProblem, rollup, parentsToAdvance,
  AGENT_MAX_TICKETS, agentRollup, agentRollupRows, canSendToAgent, cleanAgentSplit,
  ticketHistory, fmtAge, matchSpokenNames, needsWork, normNeedsWork, NEEDS_WORK_BACK, NEEDS_WORK_TO, sentToTestingBy, sendBackTo,
  SEND_BACK_KINDS, sendBackKind, PASS_RATINGS, isPass, developerOf, fillTemplate, commentOf, TEMPLATE_MAX, TEMPLATE_TOKENS,
  PERF_COUNTS, perfMonth, perfMonths, perfMonthLabel, isPerfMonth, perfSummary, byPerf,
  STAFF_COLUMNS, STAFF_RECENT_DAYS, staffSummary, staffSummaryKeys, activityMoves,
  isApprovalTicket, approvalPlan, linksInHtml, requestChangesUrl, kanbanStanding,
} from "./kanban-core.js";

export function mountStaffKanban(ctx) {
  "use strict";
  // ctx: { root, db, storage, auth, me, role(), releases(), projects(), interfaces(), confirm(message, opts), questionReview(el, opts), toggleMenu(btn), openContext(key, from, opts), go(sub, params) }
  const me = ctx.me;
  const root = document.documentElement;
  const pageEl = ctx.root;
  const canWrite = () => ctx.role() !== "viewer";
  const isAdmin = () => ctx.role() === "admin";
  const mqPhone = matchMedia("(max-width: 640px)");
  const store = createStore({
    db: ctx.db, storage: ctx.storage, me,
    backfill: backfillCards,
    onChange: (what) => onData(what),
    onError: (err) => { console.warn("staff kanban:", err); if (err && err.code === "permission-denied") toast("You don't have access to that. An admin can change your role in User Management → Users."); },
  });

  // The board reads kanbanCards, which a Cloud Function-side endpoint fills
  // from kanbanTasks (and moves inline screenshots to Storage) when it finds
  // them behind. Idempotent, and nobody has to run it (functions/kanban.js).
  // Asked once per session: a card that stays missing would otherwise make every open run it again.
  // (sessionStorage keeps it to once per browser session per member across reloads.)
  let cardsBackfillAsked = false;
  async function backfillCards() {
    const user = ctx.auth.currentUser;
    if (!user || cardsBackfillAsked) return;
    cardsBackfillAsked = true;
    const flag = `kb-cards-backfill:${user.uid || user.email || ""}`;
    try { if (sessionStorage.getItem(flag)) return; sessionStorage.setItem(flag, "1"); } catch (e) { /* storage blocked: once per page load */ }
    // A long run answers { done: false } after a slice of the tickets: ask again.
    let after = "";
    for (let i = 0; i < 400; i++) {
      const r = await fetch("/mcp/kanban/backfill", { method: "POST", headers: { "X-Firebase-ID-Token": await user.getIdToken(), "Content-Type": "application/json" }, body: JSON.stringify({ after }) });
      if (!r.ok) throw new Error(`card backfill answered ${r.status}`);
      const out = await r.json().catch(() => ({}));
      if (out.done !== false) return;
      after = out.after || "";
    }
  }

  // Links stored before they were written on both tickets are one-sided. The
  // server makes them two-sided (idempotent) and stamps kanbanSettings/main;
  // the board asks once per session, and only while the stamp is missing.
  let linksBackfillAsked = false;
  async function backfillLinks() {
    const user = ctx.auth.currentUser;
    if (!user || linksBackfillAsked || !store.state.settingsLoaded || store.state.settings.linksTwoSidedAt) return;
    linksBackfillAsked = true;
    let after = "";
    try {
      for (let i = 0; i < 60; i++) {
        const r = await fetch("/mcp/kanban/backfill-links", { method: "POST", headers: { "X-Firebase-ID-Token": await user.getIdToken(), "Content-Type": "application/json" }, body: JSON.stringify({ after }) });
        if (!r.ok) throw new Error(`links backfill answered ${r.status}`);
        const out = await r.json().catch(() => ({}));
        if (out.done !== false) return;
        after = out.after || "";
      }
    } catch (e) { console.warn("staff kanban: links backfill:", e); }
  }

  // ── State ───────────────────────────────────────────────────────────────
  const clone = (o) => JSON.parse(JSON.stringify(o));
  // The board's tickets as an array, rebuilt only when the store has changed.
  let taskList = [], taskListRev = -1;
  const state = {
    get tasks() {
      if (taskListRev !== store.state.rev) { taskList = [...store.state.tasks.values()]; taskListRev = store.state.rev; }
      return taskList;
    },
    get settings() { return effectiveSettings(); },
    me,
  };
  function effectiveSettings() {
    const s = store.state.settings;
    return { ...s, currentRelease: currentReleaseId(s, releases()) };
  }

  const board = { q: "", mine: false, flagged: false, assignees: new Set(), type: "", priority: "", sprint: "", project: "", release: "", label: "", show: "", column: "" };
  const collapsedCols = new Set();
  let filtersOpen = false;
  const collapsedLanes = new Set();

  // ── Helpers ─────────────────────────────────────────────────────────────
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Everyone on the console, by full name (KB-PPL-1): memberDirectory, plus
  // anyone a ticket names who isn't in it (a removed member keeps their name
  // on old tickets as their address). An alias address (PERSON_ALIASES) is
  // never a person of its own: it shows, and is picked, as its owner.
  // A person's initials for their circle: first + last name (Users →
  // first/last name), else the words of their display name, else the console's
  // own record of them (initialOf), else their address.
  function initialsOfRow(m, email) {
    let first = m && m.firstName, last = m && m.lastName;
    if (!first && !last && m && m.displayName) ({ firstName: first, lastName: last } = splitName(m.displayName));
    const s = (String(first || "").trim().charAt(0) + String(last || "").trim().charAt(0)).toUpperCase();
    return s || initialOf(email);
  }
  // Built once for each change to the members, the settings or the signed-in person's own record, not once for
  // every avatar and name on the board (a redraw asks for a few hundred). The list is shared: copy it to change it.
  let peopleKey = [], peopleList = [], peopleById = new Map();
  function people() {
    const self0 = canonicalEmail(me);
    const key = [store.state.members, store.state.settings, getAvatarMember(self0), ctx.auth.currentUser && ctx.auth.currentUser.displayName];
    if (key.every((v, i) => v === peopleKey[i]) && peopleKey.length) return peopleList;
    peopleList = buildPeople(); peopleKey = key;
    peopleById = new Map(peopleList.map((u) => [u.id, u]));
    return peopleList;
  }
  // full is the name shown everywhere: first name + last name as saved in
  // Users, else the display name, else the address. first is the short name
  // (Kanban settings → Team): what typing after @ and the voice fill match,
  // not shown as someone's name. The list is in full-name order, you first.
  function buildPeople() {
    const named = store.state.settings.firstNames || {};
    const list = store.state.members.filter((m) => !isAliasEmail(m.email)).map((m) => {
      const name = [m.firstName, m.lastName].map((x) => String(x || "").trim()).filter(Boolean).join(" ") || String(m.displayName || "").trim() || String(m.email).split("@")[0];
      return { id: m.email, first: String(named[m.email] || "").trim() || String(m.firstName || "").trim() || name.split(/\s+/)[0], full: name, email: m.email, color: colourFor(m.email), initials: initialsOfRow(m, m.email) };
    });
    const self = canonicalEmail(me);
    if (!list.some((u) => u.id === self)) {
      const own0 = getAvatarMember(self) || {};
      const name = [own0.firstName, own0.lastName].map((x) => String(x || "").trim()).filter(Boolean).join(" ") || (ctx.auth.currentUser && ctx.auth.currentUser.displayName) || self.split("@")[0];
      const own = getAvatarMember(self) || { displayName: name };
      list.push({ id: self, first: String(named[self] || "").trim() || name.split(/\s+/)[0], full: name, email: self, color: colourFor(self), initials: initialsOfRow(own, self) });
    }
    return list.sort((a, b) => (a.id === self ? -1 : b.id === self ? 1 : a.full.localeCompare(b.full)));
  }
  const user = (id) => (id ? (people(), peopleById.get(canonicalEmail(id))) || (id.includes("@") ? { id, first: id.split("@")[0], full: id, email: id, color: colourFor(id), initials: initialOf(id) } : null) : null);
  // A person's name wherever one is shown or written into a note: first name + last name.
  const fullName = (id) => { const u = user(id); return u ? u.full || u.first : "Unassigned"; };
  // Console releases, in release order; a release's date is a Kanban setting.
  function releases() {
    const dates = store.state.settings.releaseDates || {};
    return (ctx.releases() || []).slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)).map((r) => ({
      id: r.id, name: r.name || r.version || r.id, version: r.version || "", released: r.status === "live", date: dates[r.id] || "",
      label: releaseLabel(r),
    }));
  }
  // The release number comes first, the name in brackets: "4.13 (Spring release)".
  function releaseLabel(r) {
    const name = r.name || "", version = r.version || "";
    if (!version) return name || r.id;
    return !name || name === version ? version : `${version} (${name})`;
  }
  // Only releases that still have an open ticket (plus the one currently picked,
  // so a selection never vanishes from its own list).
  function activeReleases(keep) {
    const live = new Set(state.tasks.filter((t) => t.release && t.status !== "done").map((t) => t.release));
    return releases().filter((r) => live.has(r.id) || r.id === keep);
  }
  // Console projects (not archived, unless a ticket still names one), by name.
  function projects(keep) {
    return (ctx.projects() || []).filter((p) => !p.archived || p.id === keep).map((p) => ({ id: p.id, name: p.name || p.id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  const projectName = (id) => (id ? ((ctx.projects() || []).find((p) => p.id === id) || {}).name || "" : "");
  const release = (id) => releases().find((r) => r.id === id);
  const releaseName = (id) => (release(id) || {}).label || "No release";
  function sprints() {
    return store.state.sprints.map((s) => ({ ...s, range: [s.start && fmtDate(s.start), s.end && fmtDate(s.end)].filter(Boolean).join(" – ") }));
  }
  const sprint = (id) => sprints().find((s) => s.id === id);
  function allLabels() {
    const set = new Set(store.state.settings.labels || []);
    for (const t of state.tasks) for (const l of t.labels || []) set.add(l);
    return [...set].sort();
  }
  // Epics are ordinary tickets of type "epic". Tickets nest up to four levels
  // (Epic > Task > Subtask > Sub-subtask, KB-TASK-14): a ticket's parent is its
  // `epic` field, which may name any ticket above the lowest level.
  const byKey = (a, b) => (keyNumber(a.key) || 0) - (keyNumber(b.key) || 0);
  const epics = () => state.tasks.filter((t) => t.type === "epic").sort(byKey);
  const parentTicket = (t) => (t && t.type !== "epic" && t.epic ? taskByKey(t.epic) : null);
  // Children of every ticket the page knows, indexed once per change to what it holds.
  let kidIndex = null, kidRev = -1;
  const childrenOf = (key) => {
    if (!kidIndex || kidRev !== store.state.rev) {
      kidIndex = new Map();
      for (const t of knownTasks()) if (t.epic && t.type !== "epic") { if (!kidIndex.has(t.epic)) kidIndex.set(t.epic, []); kidIndex.get(t.epic).push(t); }
      kidRev = store.state.rev;
    }
    return kidIndex.get(key) || [];
  };
  const taskByKey = (k) => store.get(k);
  const levelOfT = (t) => levelOf(t, taskByKey);
  // Reads a ticket's parents and everything under it (at most four levels),
  // so a depth check or a roll-up sees tickets the board isn't holding.
  async function loadFamily(t) {
    let p = t && t.type !== "epic" ? t.epic : "";
    const seen = new Set();
    while (p && !seen.has(p) && seen.size < MAX_LEVELS) {
      seen.add(p);
      const up = taskByKey(p) || (await store.fetchTask(p));
      p = up && up.type !== "epic" ? up.epic : "";
    }
    let layer = t && t.key ? [t.key] : [];
    for (let i = 0; i < MAX_LEVELS && layer.length; i++) {
      const next = [];
      for (const k of layer) for (const c of await store.fetchChildren(k)) next.push(c.key);
      layer = next;
    }
  }
  // Every ticket the page knows of, the board's and those fetched on demand.
  // A board card has no description text; a search hit brings it, so the picker can match and quote it.
  const knownTasks = () => {
    const out = new Map();
    for (const t of store.state.extra.values()) out.set(t.key, t);
    for (const t of store.state.tasks.values()) { const x = store.state.texts.get(t.key); out.set(t.key, x && !t.descriptionText ? { ...t, descriptionText: x } : t); }
    return [...out.values()];
  };
  const tip = (text, cls = "") => `<button type="button" class="info-tip ${cls}" data-tip="${esc(text)}" aria-label="More information">i</button>`;
  // The staff summary card's (i) on a staff chip or swimlane header (KB-LANE-2): shown on a touch screen only,
  // where there is no hover. It sits inside the chip or header button, so it is a tap target of its own
  // (data-touch-tap) whose click never reaches the button: a tap on it opens the card, a tap elsewhere on the
  // button filters or collapses as before. Hidden from screen readers, who reach the card by focus. Drawn as the
  // board's (i) but not an .info-tip, which carries a tooltip of its own and draws a finger towards it.
  const staffInfoHTML = () => '<span class="kb-staff-info" data-touch-tap aria-hidden="true">i</span>';
  const statusPill = (t) => `<span class="kb-status-pill kb-sp-${t.status}${res(t) === "withdrawn" ? " kb-sp-withdrawn" : ""}">${esc(statusShort(t))}</span>`;
  const today = () => new Date();
  // A person's avatar: their console photo (Profile → Upload photo), else
  // their initial on their colour.
  const photoOf = (id) => (id ? photoSrcFor(id, id === me && ctx.auth.currentUser ? ctx.auth.currentUser.photoURL : "") : "");
  function avatar(id, size = "") {
    const u = user(id);
    if (!u) return `<span class="kb-avatar kb-avatar-none ${size}" title="Unassigned"><span class="material-symbols-outlined" aria-hidden="true">person</span></span>`;
    const ph = photoOf(u.id);
    const src = KBEditor.cssUrl(ph);
    if (src) return `<span class="kb-avatar kb-avatar-img ${size}" role="img" aria-label="${esc(u.full)}" title="${esc(u.full)}" style="background-image:url('${src}')"></span>`;
    return `<span class="kb-avatar ${size}" style="background:${u.color}" title="${esc(u.full)}">${esc(u.initials || u.first.charAt(0).toUpperCase())}</span>`;
  }

  // A toast shows for 3.6 seconds. One that names a ticket the person just created
  // (`opts.open`) is a button that opens that ticket, so a forgotten assignee or due date
  // is one click away, and it stays for 8 seconds, longer while the pointer or keyboard
  // focus rests on it.
  let toastTimer, toastMs = 3600;
  const TOAST_OPEN_MS = 8000;
  function toast(html, opts) {
    const el = $("#kb-toast");
    if (!el) return;
    const key = opts && opts.open;
    el.innerHTML = key
      ? `<button type="button" class="kb-toast-open" data-toast-key="${esc(key)}" aria-label="Open ${esc(key)}"><span class="kb-toast-msg">${html}</span><span class="kb-toast-cta">Open<span class="material-symbols-outlined" aria-hidden="true">open_in_new</span></span></button>`
      : html;
    el.classList.toggle("kb-toast-action", !!key);
    el.hidden = false;
    toastMs = key ? TOAST_OPEN_MS : 3600;
    if (!el._bound) {
      el._bound = true;
      const hold = () => clearTimeout(toastTimer);
      const resume = () => { if (!el.hidden && !el.matches(":hover") && !el.contains(document.activeElement)) armToast(); };
      el.addEventListener("mouseenter", hold);
      el.addEventListener("focusin", hold);
      el.addEventListener("mouseleave", resume);
      el.addEventListener("focusout", () => setTimeout(resume, 0));
      el.addEventListener("click", (e) => { const b = e.target.closest(".kb-toast-open"); if (b) openFromToast(b.dataset.toastKey); });
    }
    if (el.matches(":hover") || el.contains(document.activeElement)) clearTimeout(toastTimer);
    else armToast();
  }
  function armToast() {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { const el = $("#kb-toast"); if (el) el.hidden = true; }, toastMs);
  }
  // The ticket a toast names, opened over the board. A ticket dialog with unsaved changes
  // is never closed for it: the toast says so and stays.
  function openFromToast(key) {
    const el = $("#kb-toast");
    const open = !$("#task-backdrop").hidden;
    if (open && draft && draft.key === key) { clearTimeout(toastTimer); if (el) el.hidden = true; return; }
    if (open && changeBase != null && formState() !== changeBase) {
      toast(`Save or close the open ticket first, then open <b>${esc(key)}</b>.`, { open: key });
      return;
    }
    clearTimeout(toastTimer);
    if (el) el.hidden = true;
    if (open) { returnTo = null; closeTask({ keepAddress: true }); }
    openTask(key);
  }
  const fail = (err) => {
    console.warn("staff kanban: save failed", err);
    toast(err && err.code === "permission-denied" ? "That change wasn't saved: you don't have permission." : "That change wasn't saved. Check your connection and try again.");
    renderCurrent();
  };

  // A delete that didn't happen: the item is still there, and this says why.
  const failDelete = (err, what, verb = "deleted") => {
    console.warn("staff kanban: delete failed", err);
    toast(err && err.code === "permission-denied" ? `${esc(what)} wasn't ${verb}: you don't have permission.` : `${esc(what)} wasn't ${verb}. Check your connection and try again.`);
    renderCurrent();
  };

  // ── Status changes (the one place the testing hand-off happens) ─────────
  // Returns { patch, note, activity } for the store, or null when nothing changes.
  function setStatus(task, status, opts = {}) {
    const ch = statusChange(task, status, { resolution: opts.resolution, tester: opts.tester, firstName: fullName, needsMoreWork: opts.needsMoreWork, movedBy: opts.movedBy, passRating: opts.passRating || { rating: "pass", by: me, at: new Date().toISOString() } });
    if (!ch) return null;
    const sentBack = ch.patch.needsMoreWork && opts.needsMoreWork;
    if (!opts.silent) toast(`<b>${esc(task.key)}</b> ${sentBack ? esc(sendBackKind(ch.patch.needsMoreWork).label.toLowerCase()) + " · sent back to " + esc(STATUS_LABEL[ch.patch.status]) : status === "done" ? (ch.resolution === "withdrawn" ? "withdrawn" : "completed") : "moved to " + esc(STATUS_LABEL[status])}${ch.note ? ` · ${esc(ch.note)}` : ""}`);
    return ch;
  }

  function toggleFlag(task, quiet) {
    if (!task || !canWrite()) return;
    const flagged = !task.flagged;
    store.updateTask(task.key, { flagged }, [flagged ? "flagged this ticket" : "removed the flag"]).catch(fail);
    if (!quiet) { toast(`<b>${esc(task.key)}</b> ${flagged ? "flagged" : "flag removed"}`); renderCurrent(); }
  }

  // lane: the swimlane a card was dropped in ("none" = Unassigned); undefined on a plain board.
  // Ready for Testing needs a tester: the ticket's designated one, else the
  // mover picks. There is no default tester (never Rob by default).
  function askTester(task) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "modal-backdrop"; wrap.id = "kb-tester-backdrop";
      wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="kb-tester-h" style="max-width:420px"><div class="modal-body"><h3 id="kb-tester-h">Who will test ${esc(task.key)}?</h3><p class="kb-none">It moves to Ready for Testing and is assigned to them.</p><select id="kb-tester-pick" class="kb-input"><option value="">Choose a tester…</option>${people().map((u) => `<option value="${esc(u.id)}">${esc(u.full)}</option>`).join("")}</select></div><div class="modal-footer"><button type="button" class="btn-ghost" id="kb-tester-cancel">Cancel</button><button type="button" class="btn-primary" id="kb-tester-ok" disabled>Move to Ready for Testing</button></div></div>`;
      document.body.appendChild(wrap);
      const pick = wrap.querySelector("#kb-tester-pick"), ok = wrap.querySelector("#kb-tester-ok");
      const done = (v) => { wrap.remove(); resolve(v); };
      pick.addEventListener("change", () => { ok.disabled = !pick.value; });
      ok.addEventListener("click", () => pick.value && done(pick.value));
      wrap.querySelector("#kb-tester-cancel").addEventListener("click", () => done(null));
      wrap.addEventListener("click", (e) => { if (e.target === wrap) done(null); });
      wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
      pick.focus();
    });
  }
  // ── Cross-board dependencies (yrjTyVBTfy09asCsoxqN) ─────────────────────
  // kanbanLocks, as the server keeps it: per ticket, what it waits on and
  // blocks on either board and whether it is locked. A locked ticket stays in
  // Backlog or Ready for Dev (it can still be withdrawn); the move is refused
  // here with the reason, and by firestore.rules for any other writer.
  let locks = new Map();
  const lockFor = (key) => locks.get(key) || null;
  const isLockedTicket = (key) => { const l = lockFor(key); return !!(l && l.locked); };
  function refusedMove(task, status, resolution) {
    const why = moveRefusal(task, status, resolution, lockFor(task.key));
    if (why) { toast(`<span class="material-symbols-outlined kb-toast-ic" aria-hidden="true">lock</span>${esc(why)}`); renderCurrent(); }
    return why;
  }
  function moveTask(key, status, beforeKey, lane, resolution) {
    const task = taskByKey(key);
    if (!task || !canWrite()) return;
    if (refusedMove(task, status, resolution)) return;
    // A ticket sent back as Needs more work goes straight back to the tester who sent it (KB-BOARD-5a).
    if (status === "ready-for-testing" && task.status !== status && !task.tester && !(needsWork(task) && task.needsMoreWork.by)) {
      askTester(task).then((tester) => { if (tester) moveTaskTo(key, status, beforeKey, lane, resolution, tester); else renderCurrent(); });
      return;
    }
    // A pass is rated by whoever makes it (KB-PASS-1).
    if (isPass(task.status, status, resolution)) {
      askPass(task, status, movedToTestingBy(key)).then((out) => {
        const t = taskByKey(key);
        if (out && t && t.status === "ready-for-testing") moveTaskTo(key, status, beforeKey, lane, resolution, "", out); else renderCurrent();
      });
      return;
    }
    moveTaskTo(key, status, beforeKey, lane, resolution, "");
  }
  // extra: { needsMoreWork, movedBy } for a send-back, { passRating } for a pass, and the comment either one posts.
  function moveTaskTo(key, status, beforeKey, lane, resolution, tester, extra = {}) {
    const task = taskByKey(key);
    if (!task || !canWrite()) return;
    if (moveRefusal(task, status, resolution, lockFor(key))) { refusedMove(task, status, resolution); return; }
    // The column as drawn (Needs more work first, then type in Ready for Testing,
    // then priority, then rank); the rank comes from the nearest tickets of the
    // same band either side of the drop (KB-BOARD-3, KB-BOARD-3b, KB-BOARD-5a),
    // judged as the ticket will be after the move.
    const list = state.tasks.filter((t) => t.status === status && t !== task).sort(byBoardOrder);
    let idx = beforeKey ? list.findIndex((t) => t.key === beforeKey) : -1;
    if (idx < 0) idx = extra.needsMoreWork ? 0 : list.length; // sent back from testing: first in the column
    const stampAfter = extra.needsMoreWork && task.status === "ready-for-testing" && NEEDS_WORK_BACK.includes(status) ? normNeedsWork(extra.needsMoreWork)
      : NEEDS_WORK_BACK.includes(status) ? task.needsMoreWork || null : null;
    const { prev, next } = dropNeighbours(list, idx, { ...task, status, needsMoreWork: stampAfter });
    const patch = { rank: rankBetween(prev ? prev.rank : null, next ? next.rank : null) };
    const activity = [];
    const toAssignee = lane === undefined ? task.assignee : lane === "none" ? "" : lane;
    const reassigned = (toAssignee || "") !== (task.assignee || "");
    let base = task;
    if (reassigned) {
      activity.push(`reassigned ${fullName(task.assignee)} → ${fullName(toAssignee)}`);
      patch.assignee = toAssignee; patch.previousAssignee = "";
      base = { ...task, assignee: toAssignee, previousAssignee: "" };
    }
    const ch = setStatus(base, status, { silent: reassigned, resolution, tester, needsMoreWork: extra.needsMoreWork, movedBy: extra.movedBy, passRating: extra.passRating });
    if (ch) { Object.assign(patch, ch.patch); activity.push(ch.activity); if (ch.stampLine) activity.push(ch.stampLine); }
    if (reassigned) {
      const moved = task.status !== status ? ` · moved to ${esc(statusLabel(status, resolution))}` : "";
      toast(`<b>${esc(task.key)}</b> assigned to ${esc(fullName(toAssignee))}${moved}${ch && ch.note ? `, ${esc(ch.note)}` : ""}`);
    }
    store.updateTask(key, patch, activity).then(() => { if (ch) { postComment(key, extra.comment); return advanceParents(key); } }).catch(fail);
    renderKanbanBoard();
  }
  // The comment of a pass or a send-back, once the move itself is saved.
  function postComment(key, comment) {
    if (!comment) return;
    store.addComment(key, comment).catch((err) => {
      console.warn("staff kanban: comment not saved", key, err);
      toast(`<b>${esc(key)}</b> moved, but its comment wasn't saved. Add it on the ticket.`);
    });
  }
  // A comment template filled in for a ticket. who: the developer; named in it, they are tagged, so they are told.
  const templateText = (kind, task, who, reason = "") => fillTemplate(state.settings.templates[kind], {
    AssigneeName: who ? fullName(who) : "the team", TesterName: fullName(me), TicketKey: task.key, TicketTitle: task.title, Reason: reason,
  });
  const commentFor = (text, who) => (text ? commentOf(text, who && who !== canonicalEmail(me) ? { email: who, name: fullName(who) } : null) : null);
  // A row of choices, one of them on (the ticket form's type switch): data-choice holds the one picked.
  const choiceHTML = (id, name, list, on) => `<div class="kb-type-toggle kb-choice" id="${id}" role="radiogroup" aria-label="${esc(name)}">${list.map((c) => `<button type="button" class="type-opt${c.key === on ? " active" : ""}" role="radio" aria-checked="${c.key === on}" data-choice="${c.key}">${c.icon ? `<span class="material-symbols-outlined" aria-hidden="true">${c.icon}</span>` : ""}${esc(c.label)}</button>`).join("")}</div>`;
  function bindChoice(box, onPick) {
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-choice]"); if (!b) return;
      $$("[data-choice]", box).forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-checked", String(x === b)); });
      onPick(b.dataset.choice);
    });
  }

  // Passing a ticket (KB-PASS-1, KB-PASS-2): Pass, Like or Rocket, each with its comment template, filled in and open
  // to edit before it is posted; an empty one posts nothing. Resolves { passRating, comment }, or null when cancelled.
  function askPass(task, status, mover) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "modal-backdrop"; wrap.id = "kb-pass-backdrop";
      wrap.innerHTML = `<div class="modal-panel kb-ask" role="dialog" aria-modal="true" aria-labelledby="kb-pass-h"><div class="modal-body"><h3 id="kb-pass-h">${esc(task.key)} passed testing</h3><p class="kb-none">It moves to ${esc(statusLabel(status, "completed"))}. How good was the work?</p>${choiceHTML("kb-pass-rating", "Rating", PASS_RATINGS, "pass")}<p class="kb-none kb-choice-hint" id="kb-pass-hint" aria-live="polite">${esc(PASS_RATINGS[0].hint)}</p><label class="field-label" for="kb-pass-comment">Comment</label><div class="desc-wrap kb-needs-work-wrap"><textarea id="kb-pass-comment" class="kb-input" rows="4" maxlength="${PASS_COMMENT_MAX}" placeholder="Leave empty to post no comment"></textarea>${micBtn("kb-pass-mic", "Dictate the comment")}</div><p class="mic-error" id="kb-pass-mic-error"></p></div><div class="modal-footer"><button type="button" class="btn-ghost" id="kb-pass-cancel">Cancel</button><button type="button" class="btn-primary" id="kb-pass-ok" disabled>Move to ${esc(statusLabel(status, "completed"))}</button></div></div>`;
      document.body.appendChild(wrap);
      const txt = wrap.querySelector("#kb-pass-comment"), ok = wrap.querySelector("#kb-pass-ok");
      let rating = "pass", who = null, filled = "";
      // The template follows the rating until the words are the tester's own.
      const fill = () => { if (who == null || txt.value !== filled) return; filled = templateText(rating, task, who); txt.value = filled; };
      const done = (v) => { if (activeMic && activeMic.id === "kb-pass-mic") { haltMic(); activeMic = null; } wrap.remove(); resolve(v); };
      bindChoice(wrap.querySelector("#kb-pass-rating"), (k) => { rating = k; wrap.querySelector("#kb-pass-hint").textContent = PASS_RATINGS.find((r) => r.key === k).hint; fill(); });
      bindMic("kb-pass-mic", "kb-pass-comment", "kb-pass-mic-error");
      ok.addEventListener("click", () => done({ passRating: { rating, by: me, at: new Date().toISOString() }, comment: commentFor(txt.value.trim().slice(0, PASS_COMMENT_MAX), who) }));
      wrap.querySelector("#kb-pass-cancel").addEventListener("click", () => done(null));
      wrap.addEventListener("click", (e) => { if (e.target === wrap) done(null); });
      wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } });
      wrap.querySelector("#kb-pass-rating [data-choice]").focus();
      // Who did the work is read from the ticket's log: the comment names them, so it waits for that.
      mover.then((movedBy) => { who = developerOf(task, { by: me, movedBy }); fill(); ok.disabled = false; });
    });
  }
  const PASS_COMMENT_MAX = 2000;

  // Needs more work (KB-BOARD-5a): a ticket in Ready for Testing that didn't
  // pass goes back to Ready for Dev and to whoever moved it to testing, stamped
  // with what still needs doing, and sits at the top of whichever column it is in
  // until it reaches Ready for Testing again, when it returns to the tester who
  // sent it. mover: a promise of who moved it to testing; the prompt names who it
  // goes to once that is known. Resolves { reason, kind }: needs fixes, a failed test, or scope extended, which is not (KB-BOARD-5b).
  function askNeedsWork(task, mover) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "modal-backdrop"; wrap.id = "kb-needs-work-backdrop";
      wrap.innerHTML = `<div class="modal-panel kb-ask" role="dialog" aria-modal="true" aria-labelledby="kb-needs-work-h"><div class="modal-body"><h3 id="kb-needs-work-h">${esc(task.key)} needs more work</h3><p class="kb-none">It goes back to Ready for Dev<span id="kb-needs-work-to"></span>, stamped <span id="kb-needs-work-stamp">Needs more work</span> at the top of the column. When it reaches Ready for Testing again it comes back to you.</p>${choiceHTML("kb-needs-work-kind", "Reason", SEND_BACK_KINDS, "fixes")}<p class="kb-none kb-choice-hint" id="kb-needs-work-hint" aria-live="polite">${esc(KIND_HINT.fixes)}</p><label class="field-label" for="kb-needs-work-reason">What still needs doing?</label><div class="desc-wrap kb-needs-work-wrap"><textarea id="kb-needs-work-reason" class="kb-input" rows="4" maxlength="${NEEDS_WORK_MAX}" placeholder="What didn't pass testing. Type it, or tap the mic and talk"></textarea>${micBtn("kb-needs-work-mic", "Dictate what still needs doing")}</div><p class="mic-error" id="kb-needs-work-mic-error"></p><p class="kb-needs-work-count" id="kb-needs-work-count" aria-live="polite">0 / ${NEEDS_WORK_MAX}</p></div><div class="modal-footer"><button type="button" class="btn-ghost" id="kb-needs-work-cancel">Cancel</button><button type="button" class="btn-primary" id="kb-needs-work-ok" disabled>Send back to Ready for Dev</button></div></div>`;
      document.body.appendChild(wrap);
      const txt = wrap.querySelector("#kb-needs-work-reason"), ok = wrap.querySelector("#kb-needs-work-ok"), count = wrap.querySelector("#kb-needs-work-count");
      let kind = "fixes";
      bindChoice(wrap.querySelector("#kb-needs-work-kind"), (k) => { kind = k; wrap.querySelector("#kb-needs-work-hint").textContent = KIND_HINT[k]; wrap.querySelector("#kb-needs-work-stamp").textContent = sendBackKind({ kind: k }).stamp; });
      // Dictation writes the box directly, past maxlength, so the count says when it is too long to send.
      const sync = () => {
        const n = txt.value.trim().length, over = n > NEEDS_WORK_MAX;
        ok.disabled = !n || over;
        count.textContent = `${n} / ${NEEDS_WORK_MAX}${over ? " · too long, shorten it to send" : ""}`;
        count.classList.toggle("over", over);
      };
      const done = (v) => { if (activeMic && activeMic.id === "kb-needs-work-mic") { haltMic(); activeMic = null; } wrap.remove(); resolve(v); };
      txt.addEventListener("input", sync);
      ok.addEventListener("click", () => { const v = txt.value.trim(); if (v && v.length <= NEEDS_WORK_MAX) done({ reason: v, kind }); });
      // Talk instead of typing (the description and comment boxes' mic): the words land in the box, editable before sending.
      bindMic("kb-needs-work-mic", "kb-needs-work-reason", "kb-needs-work-mic-error");
      wrap.querySelector("#kb-needs-work-cancel").addEventListener("click", () => done(null));
      wrap.addEventListener("click", (e) => { if (e.target === wrap) done(null); });
      wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
      txt.focus();
      mover.then((movedBy) => { const to = sendBackTo(task, me, movedBy); wrap.querySelector("#kb-needs-work-to").textContent = to ? ` and to ${fullName(to)}` : ", unassigned"; });
    });
  }
  // Who moved the ticket to testing, from its activity log: the newest lines, or all of them when the move is
  // further back. A log that can't be read, or is slow, counts as no record (the assignee before testing gets it).
  async function movedToTestingBy(key) {
    const read = (async () => {
      const who = sentToTestingBy(await store.readActivity(key, MOVER_LOG_LINES));
      return who === undefined ? sentToTestingBy(await store.readActivity(key, 0)) : who;
    })();
    const slow = new Promise((resolve) => { setTimeout(resolve, MOVER_WAIT_MS); });
    try { return (await Promise.race([read, slow])) || ""; }
    catch (err) { console.warn("staff kanban: activity read failed", key, err); return ""; }
  }
  const MOVER_LOG_LINES = 30, MOVER_WAIT_MS = 8000;
  const KIND_HINT = { fixes: "It didn't pass: counted as a failed test.", scope: "New work was added to this ticket: logged, not counted as a fail." };
  const NEEDS_WORK_MAX = 500; // normNeedsWork keeps at most this many characters of the reason
  function sendBackNeedsWork(key) {
    const task = taskByKey(key);
    if (!task || !canWrite() || task.status !== "ready-for-testing") return;
    const mover = movedToTestingBy(key);
    askNeedsWork(task, mover).then(async (out) => {
      if (!out) return;
      const { reason, kind } = out, movedBy = await mover;
      const t = taskByKey(key);
      if (!t || t.status !== "ready-for-testing") return;
      const to = sendBackTo(t, me, movedBy);
      moveTaskTo(key, NEEDS_WORK_TO, null, undefined, undefined, "", { needsMoreWork: { reason, kind, by: me, at: new Date().toISOString() }, movedBy, comment: commentFor(templateText(kind, t, to, reason), to) });
    });
  }
  function passTicket(key) { moveTask(key, "approved"); }
  function needsWorkHTML(t, cls) {
    const n = t.needsMoreWork || {};
    const who = n.by ? fullName(n.by) : "";
    const when = n.at ? fmtDate(n.at.slice(0, 10)) : "";
    return `<div class="kb-needs-work ${cls}" role="note" title="${esc([n.kind === "scope" ? "Scope extended" : "Didn't pass testing", who && "sent back by " + who, when].filter(Boolean).join(" · "))}"><p class="kb-needs-work-head"><span class="material-symbols-outlined" aria-hidden="true">undo</span>${esc(sendBackKind(n).stamp)}</p>${n.reason ? `<p class="kb-needs-work-reason">${esc(n.reason)}</p>` : ""}${cls === "kb-needs-work-modal" && (who || when) ? `<p class="kb-needs-work-by">Sent back${who ? " by " + esc(who) : ""}${when ? " · " + esc(when) : ""}</p>` : ""}</div>`;
  }

  // Parent automation (KB-TASK-14): when a ticket's status changes, each
  // parent above it that is still before testing and whose children are now
  // all done moves to Ready for Testing, and its own parent in turn.
  async function advanceParents(key) {
    const t = taskByKey(key);
    if (!t || !t.epic || t.type === "epic" || !canWrite()) return;
    try { await loadFamily(parentTicket(t) || { key: t.epic }); } catch (e) { /* decide on what the page holds */ }
    const ups = parentsToAdvance(taskByKey(key), taskByKey, childrenOf);
    for (const pk of ups) {
      const p = taskByKey(pk);
      const ch = p && statusChange(p, "ready-for-testing", { firstName: fullName });
      if (!ch) continue;
      // A locked parent (KB-TASK-5b) waits for its blocker, not just its children.
      if (moveRefusal(p, "ready-for-testing", null, lockFor(pk))) {
        toast(`<b>${esc(pk)}</b> stays where it is: all its child tickets are done, but it is locked until its blocker is delivered`);
        continue;
      }
      const inCol = state.tasks.filter((x) => x.status === "ready-for-testing");
      const rank = inCol.length ? Math.max(...inCol.map((x) => x.rank)) + 10 : 10;
      await store.updateTask(pk, { ...ch.patch, rank }, [`${ch.activity} · all its child tickets are done`]);
      toast(`<b>${esc(pk)}</b> moved to Ready for Testing: all its child tickets are done`);
    }
    if (ups.length) renderCurrent();
  }

  // ── Router ──────────────────────────────────────────────────────────────
  // Sub-routes of #staff-kanban: "" (the board), "report", "performance", "settings".
  let current = { route: "kanban", params: new URLSearchParams() };
  function go(route, params) { ctx.go(route === "kanban" ? "" : route, params || null); }
  function show(sub, params) {
    // "ticket/PH-123" is one ticket's own address: the board, with it open.
    const link = ticketFromSub(sub);
    if (link && !$("#task-backdrop").hidden) { returnTo = null; closeTask({ keepAddress: true }); }
    current = { route: link ? "kanban" : sub || "kanban", params: params || new URLSearchParams(), ticket: link };
    addressTicket = link ? link.key || link.raw || " " : null;
    addressBefore = null;
    // The board's project filter lives in the address (#staff-kanban?project=<id>).
    if (current.route === "kanban" && current.params.has("project")) board.project = current.params.get("project") || "";
    // A Dashboard count opens the board on its own tasks (#staff-kanban?show=…):
    // every other filter is cleared, so the board shows exactly the count's tasks.
    if (current.route === "kanban" && current.params.has("show")) applyShowParams(current.params);
    root.dataset.page = "staff-kanban";
    render();
    if (link) openTicketAddress(link);
  }
  function hide() {
    hideStaffCard();
    watchPerf("");
    if (root.dataset.page === "staff-kanban") delete root.dataset.page;
    // The address already names another page: leave it alone.
    if (!$("#task-backdrop").hidden) { returnTo = null; closeTask({ keepAddress: true }); }
    addressTicket = null; addressBefore = null; current.ticket = null;
  }

  // ── Ticket addresses (KB-LINK-1..3) ─────────────────────────────────────
  // While a saved ticket is open the address bar holds its own address,
  // …#staff-kanban/ticket/PH-123, so it can be copied, shared and edited;
  // closing the ticket puts back the address of the page underneath.
  let addressTicket = null, addressBefore = null;
  const ticketUrl = (key) => window.location.origin + window.location.pathname + window.location.search + ticketHash(key);
  const boardHash = () => {
    const q = new URLSearchParams();
    if (board.project) q.set("project", board.project);
    if (board.show) {
      q.set("show", board.show);
      if (board.column) q.set("column", board.column);
      if (board.release) q.set("release", board.release);
      if (board.assignees.size === 1) q.set("assignee", [...board.assignees][0]);
    }
    const qs = q.toString();
    return "#staff-kanban" + (qs ? "?" + qs : "");
  };
  function applyShowParams(params) {
    const show = params.get("show") || "";
    Object.assign(board, { q: "", mine: false, flagged: false, type: "", priority: "", sprint: "", label: "",
      project: params.get("project") || "", release: params.get("release") || "",
      show: SHOW_FILTERS.some((x) => x.key === show) ? show : "",
      column: SHOW_COLUMNS.some((c) => c.key === params.get("column")) ? params.get("column") : "" });
    board.assignees.clear();
    if (board.show && params.get("assignee")) board.assignees.add(params.get("assignee"));
  }
  // The Dashboard filter's chip: what it shows, and its own way out.
  function showChipHTML() {
    if (!board.show) return "";
    const label = (SHOW_FILTERS.find((x) => x.key === board.show) || {}).label || "";
    const col = board.column ? (SHOW_COLUMNS.find((c) => c.key === board.column) || {}).label : "";
    return `<span class="kb-show-chip" id="kb-show-chip"><span class="material-symbols-outlined" aria-hidden="true">dashboard</span>`
      + `<span>Dashboard: <b>${esc(label)}${col ? ` · ${esc(col)}` : ""}</b></span>`
      + `<button type="button" class="kb-show-clear" id="kb-show-clear" aria-label="Clear the Dashboard filter"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></span>`;
  }
  const setAddress = (h) => { if (window.location.hash !== h) { try { history.replaceState(null, "", h); } catch (e) { /* the address just isn't kept */ } } };
  function showTicketAddress(t) {
    if (pageEl.hidden) return;
    if (addressBefore == null) addressBefore = current.route === "kanban" || ticketFromSub(window.location.hash.replace(/^#staff-kanban\/?/, "")) ? boardHash() : window.location.hash;
    addressTicket = t.key;
    setAddress(ticketHash(t.key));
    document.title = `${t.key} ${t.title || ""}`.trim() + " — PH Agent Console";
  }
  function restoreAddress() {
    const was = addressTicket, back = addressBefore;
    addressTicket = null; addressBefore = null; current.ticket = null;
    if (!was || pageEl.hidden || window.location.hash !== ticketHash(was)) return;
    setAddress(back || boardHash());
    document.title = ({ report: "Release report", performance: "Team performance", settings: "Kanban settings" }[current.route] || "Staff Kanban") + " — PH Agent Console";
  }
  // A card opens its ticket here, over the board, and the address bar takes
  // the ticket's own address (showTicketAddress), so it is shareable without
  // a new tab having to load the whole console again. Cmd/Ctrl/Shift-click or
  // a middle click still opens it in a new tab.
  //
  // The full ticket is read as the pointer comes to rest on a card, or is
  // pressed, so the read is usually done by the time the click lands. A read
  // is used once and only within PREFETCH_MS: the modal still opens on a
  // fresh ticket, never on one read long ago.
  const PREFETCH_MS = 10000;
  const prefetched = new Map();
  function prefetchTask(key) {
    if (!key) return;
    const hit = prefetched.get(key);
    if (hit && Date.now() - hit.at < PREFETCH_MS) return;
    const p = store.fetchTask(key);
    p.catch(() => { if (prefetched.get(key) && prefetched.get(key).p === p) prefetched.delete(key); });
    const entry = { p, at: Date.now() };
    prefetched.set(key, entry);
    // A read nobody used is let go, so a day of resting on cards doesn't hold a day of tickets.
    setTimeout(() => { if (prefetched.get(key) === entry) prefetched.delete(key); }, PREFETCH_MS + 1000);
  }
  function takePrefetch(key) {
    const hit = prefetched.get(key);
    prefetched.delete(key);
    return hit && Date.now() - hit.at < PREFETCH_MS ? hit.p : store.fetchTask(key);
  }
  let hoverTimer = 0, hoverKey = "";
  function openCard(key, e) {
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey)) { openTicketTab(key); return; }
    openTask(key);
  }
  let cardCopyTimer = 0;
  async function copyCardLink(btn) {
    const key = btn.dataset.copyLink, url = ticketUrl(key);
    if (await copyText(url)) {
      toast(`Link to <b>${esc(key)}</b> copied`);
      $$(".kb-link-btn.on").forEach((b) => { b.classList.remove("on"); $(".material-symbols-outlined", b).textContent = "link"; });
      const ic = $(".material-symbols-outlined", btn);
      btn.classList.add("on"); ic.textContent = "done";
      clearTimeout(cardCopyTimer);
      cardCopyTimer = setTimeout(() => { btn.classList.remove("on"); ic.textContent = "link"; }, 2000);
    } else toast(`The link couldn't be copied. Copy it from here: <span class="kb-toast-url">${esc(url)}</span>`);
  }
  // A new tab at the ticket's address. Where the browser won't open one (a
  // blocked pop-up), the ticket opens here instead.
  function openTicketTab(key) {
    let tab = null;
    try { tab = window.open(ticketUrl(key), "_blank"); } catch (e) { /* opens here */ }
    if (!tab) { openTask(key); return; }
    try { tab.opener = null; } catch (e) { /* nothing to cut */ }
  }
  // The people and settings lists fill the ticket's selects: wait for them (briefly) on a cold open.
  const listsLoaded = () => new Promise((done) => {
    const t0 = Date.now();
    (function check() { if ((store.state.membersLoaded && store.state.settingsLoaded) || Date.now() - t0 > 8000) done(); else setTimeout(check, 50); })();
  });
  async function openTicketAddress(link) {
    const here = () => current.ticket === link && !pageEl.hidden;
    if (!link.key) { renderTicketMissing(link.raw); return; }
    setAddress(ticketHash(link.key));
    store.warmThread(link.key);
    let t;
    try { t = await store.fetchTask(link.key); }
    catch (e) {
      console.warn("staff kanban: couldn't open", link.key, e);
      if (here()) { restoreAddress(); toast(e && e.code === "permission-denied" ? "You don't have access to that ticket." : `<b>${esc(link.key)}</b> couldn't be opened. Check your connection and try again.`); }
      return;
    }
    if (!here()) return;
    if (!t) { renderTicketMissing(link.key); return; }
    await listsLoaded();
    if (!here()) return;
    openTask(link.key, { loaded: true });
  }
  function renderTicketMissing(named) {
    current.route = "missing";
    document.title = "Ticket not found — PH Agent Console";
    $("#kb-view").innerHTML = `
      <div class="page-header"><h2>Staff Kanban</h2></div>
      <div class="kb-notfound" role="alert">
        <span class="material-symbols-outlined" aria-hidden="true">link_off</span>
        <h3>Ticket not found</h3>
        <p>${named ? `There is no ticket <b>${esc(named)}</b>. It may have been deleted, or the number in the address is wrong.` : "The address doesn't name a ticket. A ticket address ends with its number, like PH-123."}</p>
        <button type="button" class="btn-primary" id="kb-notfound-board">Go to Staff Kanban</button>
      </div>`;
    $("#kb-notfound-board").addEventListener("click", () => go("kanban"));
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* older browsers, or no permission: the selection route */ }
    try {
      const ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:absolute;left:-9999px;top:0";
      (document.querySelector(".kb-task-panel") || document.body).appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }
  let shareTimer;
  async function copyTicketLink() {
    if (!draft || draftIsNew) return;
    const url = ticketUrl(draft.key), b = $("#task-share");
    if (await copyText(url)) {
      toast("Link copied");
      if (b) { b.classList.add("on"); $(".material-symbols-outlined", b).textContent = "done"; clearTimeout(shareTimer); shareTimer = setTimeout(() => { b.classList.remove("on"); $(".material-symbols-outlined", b).textContent = "link"; }, 2000); }
    } else toast(`The link couldn't be copied. Copy it from here: <span class="kb-toast-url">${esc(url)}</span>`);
  }
  function syncModalShare() {
    const b = $("#task-share");
    const more = $("#task-options");
    for (const el of [b, more]) if (el) el.hidden = !draft || draftIsNew;
    if (more) $(".ticket-options-menu", more).hidden = true;
  }
  function render() {
    const view = $("#kb-view");
    if (current.route !== "performance") watchPerf("");
    if (current.route === "report") renderReport(view, current.params);
    else if (current.route === "performance") renderPerformance(view, current.params);
    else if (current.route === "settings") renderSettings(view);
    else renderKanban(view);
    document.title = ({ report: "Release report", performance: "Team performance", settings: "Kanban settings" }[current.route] || "Staff Kanban") + " — PH Agent Console";
    window.scrollTo(0, 0);
  }
  // A redraw that keeps the reader where they are (data arriving, a save).
  function renderCurrent() {
    if (pageEl.hidden || current.route === "missing") return;
    if (current.route === "kanban" && $("#kb-board")) { renderKanbanBoard(); refreshFilterCounts(); return; }
    keepPosition(() => render());
  }
  let dataTimer = 0, dataFrame = 0;
  const pendingData = new Set();
  function onData(what) {
    // Members the console hasn't loaded yet join its avatar cache, so photos
    // show here and everywhere else they appear.
    if (what === "members") {
      // Others' names and photos follow the directory; the signed-in person's
      // own row stays the console's (it carries more than the directory).
      for (const m of store.state.members) if (m.email !== me || !getAvatarMember(m.email)) setAvatarMember(m.email, m);
      syncDirectoryIfBehind();
    }
    if (what === "settings") backfillLinks();
    if (pageEl.hidden) return;
    // Coalesce bursts (the first load delivers six listeners at once) into one
    // render per animation frame. A hidden tab doesn't run frames: a timer covers it.
    pendingData.add(what);
    if (dataFrame) return;
    const run = () => { cancelAnimationFrame(dataFrame); clearTimeout(dataTimer); dataFrame = 0; flushData(); };
    dataFrame = requestAnimationFrame(run);
    dataTimer = setTimeout(run, 100);
  }
  function flushData() {
    if (pageEl.hidden) { pendingData.clear(); return; }
    const onlyTasks = [...pendingData].every((w) => w === "tasks");
    const hadTasks = pendingData.has("tasks");
    pendingData.clear();
    if (current.route === "kanban") {
      const b = $("#kb-board");
      // People and settings change the filter bar itself; tickets only the columns.
      if (b && onlyTasks) { renderKanbanBoard(); refreshFilterCounts(); }
      else if (b) {
        const typing = document.activeElement && document.activeElement.id === "kb-q";
        keepPosition(() => renderKanban($("#kb-view")));
        if (typing) { const q = $("#kb-q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
      } else render();
    }
    else if (current.route === "report" || (current.route === "performance" && !onlyTasks) || (current.route === "settings" && !pageEl.contains(document.activeElement))) keepPosition(() => render());
    if (draft && !draftIsNew && hadTasks) refreshOpenTask();
  }
  pageEl.addEventListener("click", (e) => {
    const r = e.target.closest("button[data-route], a[data-route]");
    if (r) { e.preventDefault(); go(r.dataset.route, r.dataset.params ? JSON.parse(r.dataset.params) : null); }
  });

  // The member directory is kept by a Cloud Function as people are added; the
  // first time the board opens it may not have caught up with everyone added
  // before it existed. Asking once fills it (functions/kanban.js).
  let directoryAsked = false;
  function syncDirectoryIfBehind() {
    if (directoryAsked || store.state.members.some((m) => m.email === me)) return;
    directoryAsked = true;
    const user = ctx.auth.currentUser;
    if (!user) return;
    user.getIdToken().then((t) => fetch("/mcp/kanban/directory-sync", { method: "POST", headers: { "X-Firebase-ID-Token": t } })).catch(() => {});
  }

  // ── Kanban page ─────────────────────────────────────────────────────────
  function boardTasks() {
    // A card has no description text: words in descriptions match through the
    // server's search hits (asked for as the box is typed in).
    const texts = store.state.texts;
    const list = board.q && texts.size ? state.tasks.map((t) => (!t.descriptionText && texts.has(t.key) ? { ...t, descriptionText: texts.get(t.key) } : t)) : state.tasks;
    const archived = new Set((ctx.projects() || []).filter((p) => p && p.archived).map((p) => p.id));
    return filterTasks(list, { ...board, me, today: isoDay(new Date()), archived });
  }
  let boardSearchTimer = 0;
  function searchDescriptions(q) {
    clearTimeout(boardSearchTimer);
    if (!q.trim()) return;
    boardSearchTimer = setTimeout(() => {
      store.searchServer(q.trim()).then(() => { if (board.q === q) renderKanbanBoard(); }).catch(() => {});
    }, 150);
  }
  // Counts in the pinned bar that change with the data, without redrawing it.
  function refreshFilterCounts() {
    const fc = $(".kb-flag-count");
    if (fc) fc.textContent = state.tasks.filter((t) => t.flagged && t.status !== "done").length;
  }
  const opt = (v, label, sel) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(label)}</option>`;

  function syncBoardUrl() {
    // An open ticket's address stays until the ticket closes.
    if (addressTicket) return;
    setAddress(boardHash());
  }
  function renderKanban(view) {
    // A project that no longer exists would filter the board to nothing.
    if (board.project && (ctx.projects() || []).length && !projectName(board.project)) board.project = "";
    if (!pageEl.hidden) syncBoardUrl();
    const relOpts = opt("", "All releases", board.release) + activeReleases(board.release).map((r) => opt(r.id, r.label + (r.id === state.settings.currentRelease ? " (current)" : r.released ? " (released)" : ""), board.release)).join("");
    store.watchRelease(board.release);
    headSig = ""; // (the view is drawn afresh below)
    // Primary filters: staff, My tasks, search, Release. Secondary (in Filters): flagged, type, priority, sprint, label.
    const moreCount = [board.flagged, board.type, board.priority, board.sprint, board.project, board.label].filter(Boolean).length;
    const filtersActive = moreCount || board.mine || board.assignees.size || board.release || board.q || board.show;
    const clearHTML = '<button type="button" class="link-btn kb-clear" id="kb-clear">Clear filters</button>';
    view.innerHTML = `
      <div class="page-header">
        <h2>Staff Kanban</h2>
        ${tip("Staff Kanban is for staff tasks only: work a human staff member does. Work for agents (product, docs, prototype and tooling changes, including for this project) goes in the project backlog on the Agent Board. Agents can still create and assign tasks for staff here.")}
        <span class="page-header-count" id="kb-count"></span>
        <div class="kb-header-actions">
          <button type="button" class="btn-ghost kb-icon-label" id="kb-report-btn"><span class="material-symbols-outlined" aria-hidden="true">monitoring</span>Release report</button>
          <button type="button" class="btn-ghost kb-icon-label" id="kb-perf-btn" data-route="performance"><span class="material-symbols-outlined" aria-hidden="true">groups</span>Team performance</button>
          ${canWrite() ? '<button type="button" class="btn-primary" id="kb-new-btn">+ New task</button>' : ""}
          <button type="button" class="btn-ghost kb-settings-btn" data-route="settings" title="Kanban settings" aria-label="Kanban settings"><span class="material-symbols-outlined" aria-hidden="true">settings</span></button>
        </div>
      </div>
      <div class="kb-sticky" id="kb-sticky">
        <div class="kb-sticky-row">
        <div class="kb-filters" role="search">
          <div class="kb-people" role="group" aria-label="Filter by assignee">
            ${people().map((u) => `<button type="button" class="kb-person-chip${board.assignees.has(u.id) ? " on" : ""}" data-person="${esc(u.id)}" aria-pressed="${board.assignees.has(u.id)}" title="${esc(u.full)}">${avatar(u.id)}${staffInfoHTML()}<span>${esc(u.full)}</span></button>`).join("")}
            <button type="button" class="kb-person-chip${board.assignees.has("none") ? " on" : ""}" data-person="none" aria-pressed="${board.assignees.has("none")}" title="Unassigned">${avatar("")}<span>Unassigned</span></button>
          </div>
          <button type="button" class="kb-mine${board.mine ? " on" : ""}" id="kb-mine" aria-pressed="${board.mine}"><span class="material-symbols-outlined" aria-hidden="true">person</span>My tasks</button>
          <label class="kb-search kb-filter-search"><span class="material-symbols-outlined" aria-hidden="true">search</span><input type="search" id="kb-q" placeholder="Search tasks" value="${esc(board.q)}" aria-label="Search tasks"></label>
          <select id="kb-release" class="kb-release-select" aria-label="Release">${relOpts}</select>
          <button type="button" class="kb-mine kb-filter-toggle${filtersOpen || moreCount ? " on" : ""}" id="kb-filter-toggle" aria-expanded="${filtersOpen}" aria-controls="kb-filter-panel"><span class="material-symbols-outlined" aria-hidden="true">tune</span>Filters${moreCount ? `<span class="kb-filter-count">${moreCount}</span>` : ""}</button>
          ${showChipHTML()}
          ${filtersActive ? clearHTML : ""}
        </div>
        ${canWrite() ? '<button type="button" class="btn-primary kb-pinned-new" id="kb-pinned-new">+ New task</button>' : ""}
        </div>
        <div class="kb-filter-anchor">
          <div class="kb-filter-panel" id="kb-filter-panel" role="dialog" aria-label="More filters"${filtersOpen ? "" : " hidden"}>
            <button type="button" class="kb-mine kb-flag-filter${board.flagged ? " on" : ""}" id="kb-flagged" aria-pressed="${board.flagged}"><span class="material-symbols-outlined" aria-hidden="true">flag</span>Flagged only<span class="kb-flag-count">${state.tasks.filter((t) => t.flagged && t.status !== "done").length}</span></button>
            <label class="kb-rfilter"><span>Type</span><select id="kb-type">${opt("", "All types", board.type)}${TYPES.map((t) => opt(t.key, t.label, board.type)).join("")}</select></label>
            <label class="kb-rfilter"><span>Priority</span><select id="kb-priority">${opt("", "All priorities", board.priority)}${PRIORITIES.map((p) => opt(p.key, p.label, board.priority)).join("")}</select></label>
            <label class="kb-rfilter"><span>Sprint</span><select id="kb-sprint">${opt("", "All sprints", board.sprint)}${sprints().map((s) => opt(s.id, s.name, board.sprint)).join("")}</select></label>
            <label class="kb-rfilter"><span>Project</span><select id="kb-project">${opt("", "All projects", board.project)}${projects(board.project).map((p) => opt(p.id, p.name, board.project)).join("")}</select></label>
            <label class="kb-rfilter"><span>Label</span><select id="kb-label">${opt("", "All labels", board.label)}${allLabels().map((l) => opt(l, l, board.label)).join("")}</select></label>
            <div class="kb-filter-panel-foot">${moreCount ? '<button type="button" class="link-btn" id="kb-clear-more">Clear these</button>' : "<span></span>"}<button type="button" class="btn-primary" id="kb-filter-done">Done</button></div>
          </div>
        </div>
        <div class="kb-lanes-sticky" id="kb-lanes-sticky" hidden>
          <div class="kb-lanes-head-scroll" id="kb-lanes-head-scroll"><div class="kb-board kb-lanes-head-grid" id="kb-lanes-head"></div></div>
          <button type="button" class="kb-lane-pin" id="kb-lane-pin" hidden></button>
        </div>
        <div class="kb-pager" id="kb-pager" role="tablist" aria-label="Columns"></div>
      </div>
      <div class="kb-lanes-bar" id="kb-lanes-bar" hidden>
        <span class="kb-lanes-bar-label"><span class="material-symbols-outlined" aria-hidden="true">view_agenda</span>Swimlanes by staff member</span>
        <button type="button" class="link-btn" id="kb-lanes-expand">Expand all</button>
        <button type="button" class="link-btn" id="kb-lanes-collapse">Collapse all</button>
      </div>
      <div class="kb-board-wrap" id="kb-board-wrap"><div class="kb-board" id="kb-board"></div></div>`;
    // The swimlane column headers live outside the sideways-scrolling board so
    // they can stick to the page; this keeps them lined up with the columns.
    const wrap = $("#kb-board-wrap"), headScroll = $("#kb-lanes-head-scroll");
    wrap.addEventListener("scroll", () => { headScroll.scrollLeft = wrap.scrollLeft; }, { passive: true });
    $("#kb-lane-pin").addEventListener("click", () => {
      const id = $("#kb-lane-pin").dataset.lane;
      if (!id) return;
      if (collapsedLanes.has(id)) collapsedLanes.delete(id); else collapsedLanes.add(id);
      renderKanbanBoard();
      // keep that lane's own header just under the pinned column headers
      const lane = $(`.kb-lane[data-lane="${id}"]`);
      if (lane) window.scrollTo(0, lane.getBoundingClientRect().top + scrollY - headScroll.getBoundingClientRect().bottom);
      updateLanePin();
    });
    $("#kb-lanes-expand").addEventListener("click", () => { collapsedLanes.clear(); renderKanbanBoard(); });
    $("#kb-lanes-collapse").addEventListener("click", () => { (laneIds() || []).forEach((id) => collapsedLanes.add(id)); renderKanbanBoard(); });

    const nb = $("#kb-new-btn");
    if (nb) nb.addEventListener("click", () => openTask(null));
    // + New task stays at the right of the pinned bar once the page header's
    // own button has scrolled away (the only header CTA that is pinned). Its
    // place on the bar's row is always kept and only its visibility changes,
    // so the bar never changes height or moves the board as it appears.
    const pinnedNew = $("#kb-pinned-new");
    if (pinnedObserver) { pinnedObserver.disconnect(); pinnedObserver = null; }
    if (pinnedNew) {
      pinnedNew.addEventListener("click", () => openTask(null));
      if (nb && window.IntersectionObserver) {
        const bar = $("#kb-sticky");
        const obs = new IntersectionObserver(([e]) => {
          // the board was redrawn or left (report, settings, a ticket): this view is gone
          if (!nb.isConnected || !bar || !bar.isConnected) { obs.disconnect(); if (pinnedObserver === obs) pinnedObserver = null; return; }
          const off = !e.isIntersecting && e.boundingClientRect.bottom <= (e.rootBounds ? e.rootBounds.top : 0) + 1;
          bar.classList.toggle("kb-sticky-new-on", off);
        });
        pinnedObserver = obs;
        pinnedObserver.observe(nb);
      }
    }
    $("#kb-report-btn").addEventListener("click", () => go("report", board.release ? { release: board.release } : null));
    let qTimer = 0;
    // Typing a search (or clearing it with the box's own ✕) shows or hides
    // Clear filters at once, without redrawing the bar, so the box keeps focus.
    const syncClear = () => {
      const active = moreCount || board.mine || board.assignees.size || board.release || board.q || board.show;
      const btn = $("#kb-clear");
      if (active && !btn) {
        $(".kb-filters").insertAdjacentHTML("beforeend", clearHTML);
        $("#kb-clear").addEventListener("click", clearAll);
      } else if (!active && btn) btn.remove();
    };
    $("#kb-q").addEventListener("input", (e) => {
      board.q = e.target.value;
      syncClear();
      clearTimeout(qTimer);
      qTimer = setTimeout(() => { renderKanbanBoard(); searchDescriptions(board.q); }, 150);
    });
    // A filter change redraws the board in place: the page keeps its scroll
    // position (and, on a phone, the column you were on).
    const redraw = () => keepPosition(() => renderKanban(view));
    // Height of the pinned bar, so a phone's swimlane names can pin just under it.
    const stickyEl = $("#kb-sticky");
    const setStickyH = () => root.style.setProperty("--kb-sticky-h", stickyEl.offsetHeight + "px");
    if (window.ResizeObserver) new ResizeObserver(setStickyH).observe(stickyEl);
    setStickyH();
    $$(".kb-person-chip").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.person;
      if (board.assignees.has(id)) board.assignees.delete(id); else board.assignees.add(id);
      redraw();
    }));
    $("#kb-filter-toggle").addEventListener("click", (e) => { e.stopPropagation(); filtersOpen = !filtersOpen; $("#kb-filter-panel").hidden = !filtersOpen; $("#kb-filter-toggle").setAttribute("aria-expanded", String(filtersOpen)); });
    $("#kb-filter-done").addEventListener("click", () => { filtersOpen = false; $("#kb-filter-panel").hidden = true; $("#kb-filter-toggle").setAttribute("aria-expanded", "false"); });
    $("#kb-mine").addEventListener("click", () => { board.mine = !board.mine; redraw(); });
    $("#kb-flagged").addEventListener("click", () => { board.flagged = !board.flagged; redraw(); });
    [["kb-release", "release"], ["kb-type", "type"], ["kb-priority", "priority"], ["kb-sprint", "sprint"], ["kb-project", "project"], ["kb-label", "label"]].forEach(([id, k]) =>
      $("#" + id).addEventListener("change", (e) => { board[k] = e.target.value; redraw(); }));
    const clearMore = $("#kb-clear-more");
    if (clearMore) clearMore.addEventListener("click", () => { Object.assign(board, { flagged: false, type: "", priority: "", sprint: "", project: "", label: "" }); redraw(); });
    // Clear filters resets every filter, the search box included.
    function clearAll() {
      clearTimeout(qTimer);
      Object.assign(board, { q: "", mine: false, flagged: false, release: "", type: "", priority: "", sprint: "", project: "", label: "", show: "", column: "" });
      board.assignees.clear();
      redraw();
    }
    const clear = $("#kb-clear");
    if (clear) clear.addEventListener("click", clearAll);
    const showClear = $("#kb-show-clear");
    if (showClear) showClear.addEventListener("click", () => { Object.assign(board, { show: "", column: "" }); redraw(); });
    // Phone: swipe the board left / right between columns.
    wrap.addEventListener("scroll", () => { if (mqPhone.matches && !$("#kb-board").classList.contains("kb-board-lanes")) syncPagerFromScroll(); }, { passive: true });
    let sw = null;
    wrap.addEventListener("touchstart", (e) => { if (e.touches.length === 1) sw = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
    wrap.addEventListener("touchend", (e) => {
      if (!sw || drag || !mqPhone.matches || !$("#kb-board").classList.contains("kb-board-lanes")) { sw = null; return; }
      const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
      sw = null;
      if (Math.abs(dx) > 60 && Math.abs(dy) < 50) goToColumn(phoneCol + (dx < 0 ? 1 : -1));
    }, { passive: true });
    renderKanbanBoard();
  }

  function keepPosition(fn) {
    const y = scrollY, wrap = $("#kb-board-wrap"), x = wrap ? wrap.scrollLeft : 0;
    fn();
    const w = $("#kb-board-wrap");
    if (w) { w.style.scrollBehavior = "auto"; w.scrollLeft = x; w.style.scrollBehavior = ""; }
    scrollTo(0, y);
    // The second attempt is for a page still too short to reach y. It must not
    // undo a scroll made since: only put y back if nothing has moved the page.
    const set = scrollY;
    requestAnimationFrame(() => { if (scrollY === set) scrollTo(0, y); });
  }

  // Phone: one column at a time. The pinned pager names the column you're on;
  // tap a name, or swipe the board, to move between them.
  let phoneCol = 0;
  function drawPager(tasks) {
    const pager = $("#kb-pager");
    if (!pager) return;
    pager.innerHTML = STATUSES.map((s, i) => {
      const n = tasks.filter((t) => t.status === s.key).length;
      return `<button type="button" class="kb-pager-tab kb-col-${s.key}${i === phoneCol ? " on" : ""}" role="tab" aria-selected="${i === phoneCol}" data-col="${i}">${esc(s.key === "done" ? "Completed / Withdrawn" : s.label)}<span class="kb-pager-count">${n}</span></button>`;
    }).join("");
    $$(".kb-pager-tab", pager).forEach((b) => b.addEventListener("click", () => goToColumn(+b.dataset.col)));
    scrollPagerToActive();
  }
  function scrollPagerToActive() {
    const on = $(".kb-pager-tab.on");
    if (on) on.parentElement.scrollTo({ left: on.offsetLeft - 16, behavior: "smooth" });
  }
  function setPagerActive(i) {
    phoneCol = Math.max(0, Math.min(STATUSES.length - 1, i));
    $$(".kb-pager-tab").forEach((b) => { const on = +b.dataset.col === phoneCol; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
    scrollPagerToActive();
  }
  function goToColumn(i) {
    setPagerActive(i);
    const el = $("#kb-board");
    if (!el) return;
    if (el.classList.contains("kb-board-lanes")) { el.dataset.col = STATUSES[phoneCol].key; return; }
    const col = $(`.kb-col[data-status="${STATUSES[phoneCol].key}"]`, el), wrap = $("#kb-board-wrap");
    if (col && wrap) wrap.scrollTo({ left: col.offsetLeft - parseFloat(getComputedStyle(wrap).paddingLeft), behavior: "smooth" });
    const top = wrap.getBoundingClientRect().top + scrollY - $("#kb-sticky").offsetHeight;
    if (scrollY > top) scrollTo({ top, behavior: "smooth" });
  }
  let pagerTimer;
  function syncPagerFromScroll() {
    clearTimeout(pagerTimer);
    pagerTimer = setTimeout(() => {
      const wrap = $("#kb-board-wrap"), cols = $$("#kb-board > .kb-col");
      if (!wrap || !cols.length) return;
      const mid = wrap.scrollLeft + wrap.clientWidth / 2;
      const i = cols.findIndex((c) => c.offsetLeft + c.offsetWidth >= mid);
      if (i >= 0 && i !== phoneCol) setPagerActive(i);
    }, 60);
  }

  // Swimlanes: one per staff member picked in the assignee filter (Jira's
  // swimlanes by assignee), each with its own expand / collapse header.
  function laneIds() {
    if (!board.assignees.size) return null;
    return [...people().map((u) => u.id), "none"].filter((id) => board.assignees.has(id));
  }
  const boardIsFiltered = () => !!(board.q || board.mine || board.flagged || board.assignees.size || board.release || board.type || board.priority || board.sprint || board.label || board.show);
  const colMeta = (list, s) => {
    if (s.key === "done") {
      const total = store.state.doneTotal;
      const all = !boardIsFiltered() && total != null && total > list.length ? `<span class="col-count kb-done-total" title="All completed and withdrawn tickets, including those not loaded">${total} in all</span>` : "";
      return `<span class="kb-col-meta">${RESOLUTIONS.map((r) => `<span class="col-count kb-res-count kb-res-count-${r.key}" title="${r.label}"><span class="material-symbols-outlined" aria-hidden="true">${r.icon}</span>${list.filter((t) => res(t) === r.key).length}</span>`).join("")}${all}</span>`;
    }
    const rem = list.reduce((n, t) => n + remaining(t), 0);
    return `<span class="kb-col-meta">${s.key !== "done" && rem ? `<span class="kb-col-effort" title="Remaining effort">${fmtH(rem)}</span>` : ""}<span class="col-count">${list.length}</span></span>`;
  };
  // Paging (KB §13): each column draws its first cards and a "Show more" row
  // for the rest. The counts in the headers are of the whole filtered list.
  const PAGE_STEP = 50, FIRST_PAGE = { backlog: 25 };
  const pageExtra = new Map();     // paging key -> cards revealed beyond the first page
  const pageSize = (status, key) => (FIRST_PAGE[status] || PAGE_STEP) + (pageExtra.get(key) || 0);
  const moreHTML = (key, shown, total) => (total > shown
    ? `<button type="button" class="btn-ghost kb-more" data-more="${esc(key)}">Show ${Math.min(PAGE_STEP, total - shown)} more<span class="kb-more-left">${total - shown} not shown</span></button>` : "");
  const emptyOf = (s, r) => (r ? `<p class="empty-hint kb-empty">Drop here to ${r.key === "completed" ? "complete" : "withdraw"}</p>` : '<p class="empty-hint kb-empty">No tasks</p>');
  // The cards of one column (or swimlane cell). The last column has two drop
  // zones, Completed and Withdrawn, each with its own count.
  function listsHTML(list, s, emptyHint, pageKey) {
    if (s.key !== "done") {
      const n = pageSize(s.key, `${pageKey}:${s.key}`);
      return `<div class="col-list kb-list">${list.slice(0, n).map(cardHTML).join("") || emptyHint}</div>${moreHTML(`${pageKey}:${s.key}`, n, list.length)}`;
    }
    return `<div class="kb-res-split">${RESOLUTIONS.map((r) => {
      const items = list.filter((t) => res(t) === r.key), k = `${pageKey}:done:${r.key}`, n = pageSize("done", k);
      return `<div class="kb-res-group kb-res-${r.key}"><div class="kb-res-head"><span class="material-symbols-outlined" aria-hidden="true">${r.icon}</span>${r.label}<span class="col-count">${items.length}</span></div>
        <div class="col-list kb-list" data-resolution="${r.key}">${items.slice(0, n).map(cardHTML).join("") || emptyOf(s, r)}</div>${moreHTML(k, n, items.length)}</div>`;
    }).join("")}</div>`;
  }
  // The plain board is drawn once as columns; after that only what changed in a
  // column is touched: a card whose markup is the same stays the same node.
  const cardSig = new WeakMap();
  function setMeta(head, html) {
    if (head.dataset.metaSig === html) return;
    head.dataset.metaSig = html;
    const old = head.querySelector(".kb-col-meta");
    if (old) old.outerHTML = html; else head.insertAdjacentHTML("beforeend", html);
  }
  function reconcileList(listEl, items, hint) {
    const have = new Map();
    for (const c of [...listEl.children]) {
      if (c.dataset.key && !have.has(c.dataset.key)) have.set(c.dataset.key, c);
      else if (items.length || !c.classList.contains("kb-empty")) c.remove();
    }
    const want = new Set(items.map((t) => t.key));
    for (const [k, c] of have) if (!want.has(k)) { c.remove(); have.delete(k); }
    const tpl = document.createElement("template");
    let prev = null;
    for (const t of items) {
      const html = cardHTML(t);
      let node = have.get(t.key);
      if (node && cardSig.get(node) !== html) {
        tpl.innerHTML = html;
        const fresh = tpl.content.firstElementChild;
        cardSig.set(fresh, html);
        node.replaceWith(fresh);
        node = fresh;
      } else if (!node) {
        tpl.innerHTML = html;
        node = tpl.content.firstElementChild;
        cardSig.set(node, html);
      }
      const at = prev ? prev.nextSibling : listEl.firstChild;
      if (node !== at) listEl.insertBefore(node, at);
      prev = node;
    }
    if (!items.length && !listEl.querySelector(".kb-empty")) listEl.insertAdjacentHTML("beforeend", hint);
  }
  function setMore(host, key, shown, total) {
    let row = host.nextElementSibling;
    if (!row || !row.classList.contains("kb-more-row")) { row = document.createElement("div"); row.className = "kb-more-row"; host.after(row); }
    const html = moreHTML(key, shown, total);
    if (row.dataset.sig !== html) { row.dataset.sig = html; row.innerHTML = html; }
  }
  function renderPlainBoard(el, tasks) {
    if (el.dataset.mode !== "plain") {
      el.dataset.mode = "plain";
      el.innerHTML = STATUSES.map((s) => `<section class="column kb-col" data-status="${s.key}" aria-label="${esc(s.label)}">
        <div class="col-head kb-col-head kb-col-${s.key}"><span class="kb-col-title">${esc(s.label)}</span></div>
        ${s.key === "done"
    ? `<div class="kb-res-split">${RESOLUTIONS.map((r) => `<div class="kb-res-group kb-res-${r.key}"><div class="kb-res-head"><span class="material-symbols-outlined" aria-hidden="true">${r.icon}</span>${r.label}<span class="col-count"></span></div><div class="col-list kb-list" data-resolution="${r.key}"></div></div>`).join("")}</div>`
    : '<div class="col-list kb-list"></div>'}
      </section>`).join("");
    }
    const byStatus = new Map(STATUSES.map((s) => [s.key, []]));
    for (const t of tasks) { const l = byStatus.get(t.status); if (l) l.push(t); }
    for (const s of STATUSES) {
      const list = byStatus.get(s.key).sort(byBoardOrder);
      const col = $(`.kb-col[data-status="${s.key}"]`, el);
      col.classList.toggle("column-collapsed", collapsedCols.has(s.key));
      setMeta($(".kb-col-head", col), colMeta(list, s));
      if (s.key !== "done") {
        const n = pageSize(s.key, `plain:${s.key}`), host = $(".kb-list", col);
        reconcileList(host, list.slice(0, n), emptyOf(s));
        setMore(host, `plain:${s.key}`, n, list.length);
      } else {
        for (const r of RESOLUTIONS) {
          const items = list.filter((t) => res(t) === r.key), k = `plain:done:${r.key}`, n = pageSize("done", k);
          const host = $(`.kb-list[data-resolution="${r.key}"]`, col);
          const count = $(".kb-res-head .col-count", host.parentElement);
          if (count.textContent !== String(items.length)) count.textContent = items.length;
          reconcileList(host, items.slice(0, n), emptyOf(s, r));
          setMore(host, k, n, items.length);
        }
      }
    }
  }
  let headSig = "";
  let pinnedObserver = null; // shows the pinned + New task while the header's is scrolled away
  function renderKanbanBoard() {
    // (after this draw: the staff summary card follows the board, KB-LANE-2)
    queueMicrotask(refreshStaffCard);
    const el = $("#kb-board");
    if (!el) return;
    const tasks = boardTasks();
    const countText = `${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
    if ($("#kb-count").textContent !== countText) $("#kb-count").textContent = countText;
    const lanes = laneIds();
    el.classList.toggle("kb-board-lanes", !!lanes);
    el.dataset.col = STATUSES[phoneCol].key;
    drawPager(tasks);
    const sorted = (list, k) => list.filter((t) => t.status === k).sort(byBoardOrder);
    if (lanes) {
      el.dataset.mode = "lanes";
      $("#kb-lanes-head").innerHTML = STATUSES.map((s) => `<div class="col-head kb-col-head kb-lanes-head kb-col-${s.key}"><span class="kb-col-title">${esc(s.label)}</span>${colMeta(sorted(tasks, s.key), s)}</div>`).join("");
      headSig = "";
      $("#kb-lanes-sticky").hidden = false;
      $("#kb-lanes-bar").hidden = false;
      $("#kb-lanes-head-scroll").scrollLeft = $("#kb-board-wrap").scrollLeft;
      el.innerHTML = lanes.map((id) => {
          const mine = tasks.filter((t) => (t.assignee || "none") === id);
          const rem = mine.reduce((n, t) => n + remaining(t), 0);
          const collapsed = collapsedLanes.has(id);
          const laneColor = (user(id) || {}).color || "var(--accent-backlog)";
          return `<div class="kb-lane${collapsed ? " kb-lane-collapsed" : ""}" data-lane="${id}" style="--lane-c:${laneColor}">
            <button type="button" class="kb-lane-head" aria-expanded="${!collapsed}">
              <span class="material-symbols-outlined kb-lane-caret" aria-hidden="true">expand_more</span>${avatar(id === "none" ? "" : id)}
              <span class="kb-lane-name">${esc(id === "none" ? "Unassigned" : fullName(id))}</span>
              <span class="col-count">${mine.length}</span>${rem ? `<span class="kb-col-effort">${fmtH(rem)} remaining</span>` : ""}${id === "none" ? "" : staffInfoHTML()}
            </button>
          </div>` + STATUSES.map((s) => {
            const list = sorted(mine, s.key);
            return `<section class="column kb-col kb-lane-cell${list.length ? "" : " kb-cell-empty"}${collapsed ? " kb-cell-hidden" : ""}" data-status="${s.key}" data-lane="${id}" aria-label="${esc((id === "none" ? "Unassigned" : fullName(id)) + " · " + s.label)}">
              <div class="kb-cell-head kb-col-${s.key}"><span>${esc(s.label)}</span><span class="col-count">${list.length}</span></div>
              ${listsHTML(list, s, "", `lane:${id}`)}
            </section>`;
          }).join("");
        }).join("");
      $$(".kb-lane-head", el).forEach((h) => h.addEventListener("click", () => {
        const id = h.parentElement.dataset.lane;
        if (collapsedLanes.has(id)) collapsedLanes.delete(id); else collapsedLanes.add(id);
        renderKanbanBoard();
      }));
      updateLanePin();
      return;
    }
    // Plain board: the page scrolls as a whole and the same pinned header
    // row as the swimlanes stays at the top (each column's own head is for phones).
    if (el.dataset.mode === "lanes") { el.innerHTML = ""; headSig = ""; }
    const headHTML = STATUSES.map((s) => `<div class="col-head kb-col-head kb-lanes-head kb-col-${s.key}"><span class="kb-col-title">${esc(s.label)}</span>${colMeta(sorted(tasks, s.key), s)}</div>`).join("");
    if (headHTML !== headSig) { headSig = headHTML; $("#kb-lanes-head").innerHTML = headHTML; }
    $("#kb-lanes-sticky").hidden = false;
    $("#kb-lanes-head-scroll").scrollLeft = $("#kb-board-wrap").scrollLeft;
    $("#kb-lanes-bar").hidden = true;
    updateLanePin();
    const fresh = el.dataset.mode !== "plain";
    renderPlainBoard(el, tasks);
    // Phone: open on the column the pager says you're on.
    if (fresh && mqPhone.matches) requestAnimationFrame(() => {
      const col = $(`.kb-col[data-status="${STATUSES[phoneCol].key}"]`, el), wrap = $("#kb-board-wrap");
      if (col && wrap) { wrap.style.scrollBehavior = "auto"; wrap.scrollLeft = col.offsetLeft - parseFloat(getComputedStyle(wrap).paddingLeft); wrap.style.scrollBehavior = ""; }
    });
  }
  // "Show 50 more" at the foot of a column.
  pageEl.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-more]");
    if (!b) return;
    pageExtra.set(b.dataset.more, (pageExtra.get(b.dataset.more) || 0) + PAGE_STEP);
    renderKanbanBoard();
  });

  // Desktop: the board scrolls sideways in its own box, so a lane header can't
  // CSS-stick to the page. Instead the pin under the column headers shows the
  // header of whichever lane is being scrolled through. (On a phone the board
  // doesn't scroll sideways and .kb-lane sticks natively.)
  function updateLanePin() {
    const pin = $("#kb-lane-pin"), head = $("#kb-lanes-head-scroll");
    if (!pin || !head) return;
    const lanes = $$(".kb-lane");
    let current = null;
    if (lanes.length && !mqPhone.matches && !$("#kb-lanes-sticky").hidden) {
      const line = head.getBoundingClientRect().bottom;
      const boardBottom = $("#kb-board").getBoundingClientRect().bottom;
      lanes.forEach((l, i) => {
        const top = l.getBoundingClientRect().top;
        const end = i + 1 < lanes.length ? lanes[i + 1].getBoundingClientRect().top : boardBottom;
        if (top < line && end > line + 48) current = l;
      });
    }
    if (!current) { pin.hidden = true; pin.dataset.lane = ""; return; }
    if (pin.dataset.lane !== current.dataset.lane || pin.dataset.sig !== current.querySelector(".kb-lane-head").innerHTML) {
      pin.innerHTML = current.querySelector(".kb-lane-head").innerHTML;
      pin.dataset.sig = current.querySelector(".kb-lane-head").innerHTML;
      pin.dataset.lane = current.dataset.lane;
      pin.style.setProperty("--lane-c", current.style.getPropertyValue("--lane-c"));
      pin.classList.toggle("kb-lane-collapsed", current.classList.contains("kb-lane-collapsed"));
    }
    pin.hidden = false;
  }
  addEventListener("scroll", updateLanePin, { passive: true });
  addEventListener("resize", updateLanePin);

  // The card's lock: a padlock while an open blocker holds it, naming the first.
  function lockChipHTML(t) {
    const l = lockFor(t.key);
    if (!l || !l.locked) return "";
    const open = (l.waitingOn || []).filter((r) => !r.closed);
    const first = open[0];
    const hover = `Locked: waiting on ${open.map((r) => `${r.key} (${BOARD_LABEL[r.board] || r.board}: ${r.title || r.key}, ${r.column})`).join("; ")}`;
    return `<span class="kb-meta-ic kb-lock-chip" title="${esc(hover)}" aria-label="${esc(hover)}"><span class="material-symbols-outlined" aria-hidden="true">lock</span>${first ? esc(first.key.length > 10 ? BOARD_LABEL[first.board] : first.key) : ""}${open.length > 1 ? ` +${open.length - 1}` : ""}</span>`;
  }
  function cardHTML(t) {
    const ty = typeOf(t.type), pr = prioOf(t.priority);
    const overdue = t.due && t.status !== "done" && daysBetween(t.due, today()) < 0;
    const dueSoon = t.due && t.status !== "done" && !overdue && daysBetween(t.due, today()) <= 2;
    const est = +t.estimate || 0, log = +t.logged || 0;
    const pct = est ? Math.min(100, Math.round((log / est) * 100)) : 0;
    const over = est && log > est;
    const ep = parentTicket(t);
    const kids = t.type === "epic" || childrenOf(t.key).length ? rollup(t.key, childrenOf) : null;
    const kidsLive = kids ? { length: kids.total } : null;
    const kidsDone = kids ? kids.done : 0;
    const flagBtn = `<button type="button" class="kb-flag-btn${t.flagged ? " on" : ""}" data-flag="${esc(t.key)}" aria-pressed="${!!t.flagged}" title="${t.flagged ? "Remove flag" : "Flag"}" aria-label="${t.flagged ? "Remove flag" : "Flag"} ${esc(t.key)}"><span class="material-symbols-outlined" aria-hidden="true">flag</span></button>`;
    const linkBtn = `<button type="button" class="kb-link-btn" data-copy-link="${esc(t.key)}" title="Copy link" aria-label="Copy a link to ${esc(t.key)}"><span class="material-symbols-outlined" aria-hidden="true">link</span></button>`;
    const nmw = needsWork(t);
    return `<article class="card kb-card${res(t) === "withdrawn" ? " kb-card-withdrawn" : ""}${t.flagged ? " kb-flagged" : ""}${nmw ? " kb-card-needs-work" : ""}${t.type === "epic" ? " kb-card-epic" : ""}" data-key="${esc(t.key)}" tabindex="0" aria-label="${esc(t.key + " " + t.title + (nmw ? ", needs more work" : "") + (t.flagged ? ", flagged" : ""))}">
      ${nmw ? needsWorkHTML(t, "kb-needs-work-card") : ""}
      <div class="kb-card-top">
        <span class="kb-type kb-type-${ty.key}" title="${ty.label}"><span class="material-symbols-outlined" aria-hidden="true">${ty.icon}</span></span>
        <span class="kb-key">${esc(t.key)}</span>
        <span class="kb-prio kb-prio-${pr.key}" title="${pr.label} priority"><span class="material-symbols-outlined" aria-hidden="true">${pr.icon}</span></span>
        ${linkBtn}
        ${state.settings.fields.flag.show || t.flagged ? flagBtn : ""}
      </div>
      <p class="card-title">${esc(t.title)}</p>
      ${ep ? `<p class="kb-parent-epic" title="Parent ${esc(levelName(levelOfT(ep), ep.type).toLowerCase())}: ${esc(ep.key + " " + ep.title)}"><span class="material-symbols-outlined" aria-hidden="true">${ep.type === "epic" ? "bolt" : "subdirectory_arrow_right"}</span><span>${esc(ep.title)}</span></p>` : ""}
      ${kids ? `<div class="kb-progress kb-epic-progress" title="${kidsDone} of ${kidsLive.length} child tickets done"><span style="width:${kidsLive.length ? (kidsDone / kidsLive.length) * 100 : 0}%"></span></div>` : ""}
      ${t.status === "ready-for-testing" && t.previousAssignee ? `<p class="kb-handoff"><span class="material-symbols-outlined" aria-hidden="true">swap_horiz</span>From ${esc(fullName(t.previousAssignee))}</p>` : ""}
      ${est ? `<div class="kb-progress${over ? " over" : ""}" title="${fmtH(log)} logged of ${fmtH(est)}"><span style="width:${pct}%"></span></div>` : ""}
      <div class="kb-card-footer">
        <div class="kb-card-chips">
          ${kids ? `<span class="card-cat kb-est kb-epic-count">${kidsDone}/${kidsLive.length} done</span>` : res(t) === "withdrawn" ? '<span class="card-cat kb-est kb-withdrawn-chip">Withdrawn</span>' : est ? `<span class="card-cat kb-est" title="Remaining of ${fmtH(est)} estimate">${t.status === "done" ? fmtH(est) : fmtH(remaining(t)) + " left"}</span>` : '<span class="card-cat kb-est kb-est-none">No estimate</span>'}
          ${t.project && projectName(t.project) ? `<span class="card-cat kb-project-chip" title="Project: ${esc(projectName(t.project))}"><span class="material-symbols-outlined" aria-hidden="true">folder</span>${esc(projectName(t.project))}</span>` : ""}
          ${t.due && t.status !== "done" ? `<span class="card-cat kb-due${overdue ? " overdue" : dueSoon ? " soon" : ""}"><span class="material-symbols-outlined" aria-hidden="true">event</span>${fmtDate(t.due)}</span>` : ""}
          ${t.commentCount > 0 ? `<span class="kb-meta-ic kb-comment-chip" title="${t.commentCount} comment${t.commentCount > 1 ? "s" : ""}"><span class="material-symbols-outlined" aria-hidden="true">chat_bubble</span>${t.commentCount}</span>` : ""}
          ${lockChipHTML(t)}
          ${t.agentTotal ? `<span class="kb-meta-ic kb-agent-chip${t.agentDone === t.agentTotal ? " done" : ""}" title="${t.agentDone || 0} of ${t.agentTotal} agent tickets built on the Agent Board"><span class="material-symbols-outlined" aria-hidden="true">smart_toy</span>${t.agentDone || 0}/${t.agentTotal}</span>` : ""}
          ${t.acTotal ? `<span class="kb-meta-ic kb-ac-chip${t.acDone === t.acTotal ? " done" : ""}" title="${t.acDone} of ${t.acTotal} acceptance criteria done"><span class="material-symbols-outlined" aria-hidden="true">checklist</span>AC ${t.acDone}/${t.acTotal}</span>` : ""}
          ${t.attachmentCount ? `<span class="kb-meta-ic" title="${t.attachmentCount} attachment${t.attachmentCount > 1 ? "s" : ""}"><span class="material-symbols-outlined" aria-hidden="true">attach_file</span>${t.attachmentCount}</span>` : ""}
        </div>
        ${avatar(t.assignee)}
      </div>
    </article>`;
  }

  // ── Drag and drop (pointer events: mouse drags at once, touch after a
  //    short press so the page still scrolls under a finger) ─────────────
  let drag = null, suppressClick = false;
  function initDrag() {
    document.addEventListener("pointerdown", (e) => {
      const card = e.target.closest(".kb-card");
      if (card && pageEl.contains(card) && !e.target.closest("[data-flag], [data-copy-link]")) prefetchTask(card.dataset.key);
      if (!card || e.button !== 0 || !$("#kb-board") || pageEl.hidden || !canWrite() || e.target.closest("[data-flag], [data-copy-link]")) return;
      drag = { card, key: card.dataset.key, x: e.clientX, y: e.clientY, type: e.pointerType, active: false, id: e.pointerId };
      if (e.pointerType !== "mouse") {
        drag.timer = setTimeout(() => { if (drag && !drag.active) startDrag(drag.x, drag.y); }, 260);
      }
    });
    document.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.active) {
        const dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
        if (drag.type === "mouse" && dist > 5) startDrag(e.clientX, e.clientY);
        else if (drag.type !== "mouse" && dist > 8) { clearTimeout(drag.timer); drag = null; return; }
        else { drag.x = e.clientX; drag.y = e.clientY; return; }
      }
      moveDrag(e.clientX, e.clientY);
    });
    // The layout moves under a held finger (the page or the board scrolls): work out the drop place again.
    document.addEventListener("scroll", () => { if (drag && drag.active) moveDrag(drag.lastX, drag.lastY, true); }, { capture: true, passive: true });
    document.addEventListener("touchmove", (e) => { if (drag && drag.active) e.preventDefault(); }, { passive: false });
    document.addEventListener("pointerup", (e) => { if (drag && e.pointerId === drag.id) endDrag(true); });
    document.addEventListener("pointercancel", () => { if (drag) endDrag(false); });
    document.addEventListener("contextmenu", (e) => { if (e.target.closest(".kb-card") && drag) e.preventDefault(); });
    document.addEventListener("click", (e) => {
      const card = e.target.closest(".kb-card");
      if (!card || !pageEl.contains(card)) return;
      if (suppressClick) { suppressClick = false; e.preventDefault(); return; }
      const fb = e.target.closest("[data-flag]");
      if (fb) { toggleFlag(taskByKey(fb.dataset.flag)); return; }
      const cl = e.target.closest("[data-copy-link]");
      if (cl) { copyCardLink(cl); return; }
      openCard(card.dataset.key, e);
    });
    // A middle click opens the ticket in a new tab, as a link would.
    document.addEventListener("auxclick", (e) => {
      const card = e.button === 1 && e.target.closest(".kb-card");
      if (!card || !pageEl.contains(card) || e.target.closest("[data-flag], [data-copy-link]")) return;
      e.preventDefault();
      openTicketTab(card.dataset.key);
    });
    // Read the ticket while the pointer rests on its card (not while it only passes over).
    document.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse") return;
      const card = e.target.closest && e.target.closest(".kb-card");
      const key = card && pageEl.contains(card) ? card.dataset.key : "";
      if (key === hoverKey) return;
      hoverKey = key; clearTimeout(hoverTimer);
      if (key) hoverTimer = setTimeout(() => { if (hoverKey === key) prefetchTask(key); }, 120);
    });
    document.addEventListener("focusin", (e) => {
      const card = e.target.closest && e.target.closest(".kb-card");
      if (card && pageEl.contains(card) && e.target === card) prefetchTask(card.dataset.key);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && drag && drag.active) { e.preventDefault(); endDrag(false); return; }
      const card = e.target.closest && e.target.closest(".kb-card");
      if (card && pageEl.contains(card) && (e.key === "Enter" || e.key === " ") && e.target === card) { e.preventDefault(); openCard(card.dataset.key, e); }
    });
  }
  function startDrag(x, y) {
    const r = drag.card.getBoundingClientRect();
    drag.active = true;
    drag.sx = x; drag.sy = y; drag.lastX = x; drag.lastY = y; drag.moved = false;
    drag.dx = x - r.left; drag.dy = y - r.top;
    const ghost = drag.card.cloneNode(true);
    ghost.classList.add("kb-ghost");
    ghost.style.width = r.width + "px";
    document.body.appendChild(ghost);
    drag.ghost = ghost;
    drag.marker = document.createElement("div");
    drag.marker.className = "kb-drop-marker";
    drag.card.classList.add("kb-dragging");
    document.body.classList.add("kb-drag-active");
    showCloseZones();
    if (navigator.vibrate && drag.type !== "mouse") { try { navigator.vibrate(10); } catch { /* ignore */ } }
    moveDrag(x, y);
  }
  // While a card is being dragged, the Completed / Withdrawn column's cards
  // are hidden and two drop targets take its place. On a tablet or desktop
  // they sit over that column and nowhere else (Completed three quarters,
  // Withdrawn one quarter, clipped to what is on screen; while the column is
  // scrolled out of view they are a slim strip at the right edge, and the
  // board scrolls sideways under a finger held there). On a phone they are a
  // slim bar above the tab bar that grows only when the card nears it, so the
  // board stays reachable.
  function showCloseZones() {
    if (!$("#kb-board")) return;
    const ov = document.createElement("div");
    ov.className = "kb-close-zones";
    ov.innerHTML = RESOLUTIONS.map((r) => {
      const n = state.tasks.filter((t) => res(t) === r.key).length;
      return `<div class="kb-close-zone kb-close-${r.key}" data-resolution="${r.key}"><span class="material-symbols-outlined" aria-hidden="true">${r.icon}</span><span class="kb-close-label">${r.label}</span><span class="kb-close-count">${n}</span></div>`;
    }).join("");
    if (mqPhone.matches) ov.classList.add("kb-close-slim");
    document.body.appendChild(ov);
    drag.zones = ov;
    drag.zoneStart = zoneAt(drag.sx, drag.sy);
    layoutCloseZones();
    if (mqPhone.matches) drag.barTop = ov.getBoundingClientRect().top;
  }
  function layoutCloseZones() {
    const ov = drag && drag.zones;
    if (!ov || mqPhone.matches) return;
    const ref = $("#kb-lanes-head .kb-col-done") || $('.kb-col[data-status="done"]');
    if (!ref) return;
    const head = $("#kb-sticky"), wrap = $("#kb-board-wrap");
    const r = ref.getBoundingClientRect();
    const wr = wrap ? wrap.getBoundingClientRect() : { left: 0, right: innerWidth };
    const top = Math.max(head && !head.hidden ? head.getBoundingClientRect().bottom : 0, 0) + 8;
    const strip = 56;
    let left = Math.max(r.left, wr.left, 0), right = Math.min(r.right, wr.right, innerWidth);
    ov.classList.toggle("kb-close-strip", right - left < strip);
    if (right - left < strip) { right = Math.min(wr.right, innerWidth); left = right - strip; }
    Object.assign(ov.style, { left: left + "px", width: right - left + "px", top: top + "px", bottom: "16px" });
  }
  const zoneAt = (x, y) => { const el = document.elementFromPoint(x, y); const z = el && el.closest(".kb-close-zone"); return z ? z.dataset.resolution : null; };
  function moveDrag(x, y, noScroll) {
    drag.lastX = x; drag.lastY = y;
    drag.ghost.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px) rotate(2deg)`;
    // Letting go without moving drops nothing: a finger held on a card low on the screen must not close it
    // because a target has appeared under it.
    if (!drag.moved) {
      if (Math.hypot(x - drag.sx, y - drag.sy) <= 6) { drag.target = null; return; }
      drag.moved = true;
    }
    if (drag.zones) {
      layoutCloseZones();
      if (mqPhone.matches) {
        // The bar grows when the card nears it and stays grown while the finger is on it.
        const grown = drag.zones.classList.contains("kb-close-grown");
        if (!drag.barTop) drag.barTop = drag.zones.getBoundingClientRect().top;
        const near = y >= (grown ? drag.zones.getBoundingClientRect().top - 8 : drag.barTop - 36);
        drag.zones.classList.toggle("kb-close-grown", near);
      }
    }
    const under = document.elementFromPoint(x, y);
    const zoneEl = under && under.closest(".kb-close-zone");
    const zoneKey = zoneEl ? zoneEl.dataset.resolution : null;
    // A drop on a target counts only once the finger has been somewhere else since the drag began.
    // (On a phone the bar changes shape under the finger, so there it means having been off the bar altogether.)
    if (!zoneEl || (!mqPhone.matches && zoneKey !== drag.zoneStart)) drag.armed = true;
    const zone = zoneEl && drag.armed ? zoneEl : null;
    if (drag.zones) $$(".kb-close-zone", drag.zones).forEach((z) => z.classList.toggle("on", z === zone));
    if (zone) {
      $$(".kb-col.kb-drop-target").forEach((c) => c.classList.remove("kb-drop-target"));
      drag.marker.remove();
      drag.target = { status: "done", resolution: zone.dataset.resolution, before: null };
      if (!noScroll) autoScroll(x, y, true);
      return;
    }
    const col = !zoneEl && under && under.closest(".kb-col");
    $$(".kb-col.kb-drop-target").forEach((c) => c !== col && c.classList.remove("kb-drop-target"));
    if (!col) { drag.marker.remove(); drag.target = null; if (!noScroll) autoScroll(x, y, !!zoneEl); return; }
    col.classList.add("kb-drop-target");
    const lists = $$(".kb-list", col);
    // In the split last column, pick the zone under the pointer (or the nearest one).
    const dist = (l) => { const r = (l.closest(".kb-res-group") || l).getBoundingClientRect(); return y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0; };
    const list = lists.reduce((best, l) => (dist(l) < dist(best) ? l : best), lists[0]);
    $$(".kb-res-group.kb-res-target").forEach((g) => g.classList.remove("kb-res-target"));
    if (list.dataset.resolution) list.closest(".kb-res-group").classList.add("kb-res-target");
    const cards = $$(".kb-card", list).filter((c) => c !== drag.card);
    const before = cards.find((c) => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
    if (before) list.insertBefore(drag.marker, before); else list.appendChild(drag.marker);
    drag.target = { status: col.dataset.status, lane: col.dataset.lane, resolution: list.dataset.resolution, before: before ? before.dataset.key : null };
    if (!noScroll) autoScroll(x, y, false);
  }
  // Near the top or bottom edge the page scrolls, near the left or right edge of the board the board does
  // (also over a closing target: the board is what brings the Completed column into view). The page does
  // not scroll while the finger is on a target. On a phone the bottom edge is the top of the slim bar's
  // reach, so the bar and the scrolling never compete for the same strip of screen.
  function autoScroll(x, y, overZone) {
    const edge = 60, wrap = $(".kb-board-wrap"), phone = mqPhone.matches;
    if (!overZone) {
      const bottom = phone && drag.barTop ? drag.barTop - 36 : innerHeight - edge;
      if (y < edge + 60) window.scrollBy(0, -14);
      else if (y > bottom - (phone ? 50 : 0) && y <= bottom + (phone ? 0 : edge)) window.scrollBy(0, 14);
    }
    if (wrap) { const r = wrap.getBoundingClientRect(); if (x < r.left + edge) wrap.scrollLeft -= 16; else if (x > r.right - edge) wrap.scrollLeft += 16; }
  }
  function endDrag(commit) {
    const d = drag; drag = null;
    clearTimeout(d.timer);
    if (!d.active) return;
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 0);
    d.ghost.remove(); d.marker.remove();
    if (d.zones) d.zones.remove();
    d.card.classList.remove("kb-dragging");
    document.body.classList.remove("kb-drag-active");
    $$(".kb-col.kb-drop-target").forEach((c) => c.classList.remove("kb-drop-target"));
    $$(".kb-res-group.kb-res-target").forEach((g) => g.classList.remove("kb-res-target"));
    if (commit && d.moved && d.target) moveTask(d.key, d.target.status, d.target.before, d.target.lane, d.target.resolution);
  }

  // ── Task create / edit modal ────────────────────────────────────────────
  let draft = null, draftIsNew = false;
  const fieldOn = (k) => (state.settings.fields[k] || {}).show;
  const fieldReq = (k) => (state.settings.fields[k] || {}).required;

  // returnTo: the epic to reopen when a child ticket opened from it closes.
  let returnTo = null;
  // An existing ticket opens for reading (KB-VIEW-1): its title, description, acceptance criteria and linked
  // tickets are read-only until their edit icon is pressed. `unlocked` holds what has been opened for editing
  // on the ticket that is open; drawing the same ticket again keeps it, and closing the ticket clears it. A new
  // ticket is a form from the start. The details column (status, assignee, priority…) changes too often to sit
  // behind an edit icon: for anyone who can edit it is always its form (KB-VIEW-3); a viewer reads it as text.
  let unlocked = new Set(), lockKey = "", threadTab = "comments";
  const lockable = () => !draftIsNew;
  const isLocked = (k) => lockable() && !unlocked.has(k) && !(k === "details" && canWrite());
  const editBtn = (k, what) => (canWrite() ? `<button type="button" class="icon-btn kb-ro-edit" data-kb-edit="${k}" title="Edit ${what}" aria-label="Edit ${what}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>` : "");
  // A field with a reading view and its form: the form is there from the start (Save compares it with what
  // was loaded) and shows once the field is opened for editing.
  const lockWrap = (k, ro, body) => (lockable()
    ? `<div class="kb-field kb-lockable${isLocked(k) ? " kb-locked" : ""}" data-field="${k}"><div class="kb-ro">${ro}</div><div class="kb-edit-body">${body}</div></div>`
    : `<div class="kb-field" data-field="${k}">${body}</div>`);
  function unlockField(k, focus) {
    if (!draft || !lockable() || !canWrite()) return;
    unlocked.add(k);
    const form = $("#task-form");
    const el = k === "details" ? $("#kb-task-side") : $(`[data-field="${k}"]`, form);
    if (el) el.classList.remove("kb-locked");
    if (k === "criteria") redrawCriteria();
    if (k === "links") { const l = $("#f-links"); if (l) l.innerHTML = linksHTML(); }
    if (!focus) return;
    if (k === "title") { const t = $("#f-title"); if (t) { t.focus(); t.select(); } }
    else if (k === "description") { if (descQ) descQ.focus(); }
    else if (k === "criteria") { const i = $("#f-ac-input"); if (i) i.focus(); }
    else if (el) { const first = $("select, input, .kb-picker-input", $(".kb-edit-body", el) || el); if (first) first.focus(); }
  }
  // A long description is cut short with "Show more" until it is asked for.
  function syncRoClamp() {
    const box = $("#f-description-ro"), more = $('[data-ro-more="f-description-ro"]');
    if (!box || !more) return;
    const open = more.getAttribute("aria-expanded") === "true";
    more.hidden = !open && box.scrollHeight <= box.clientHeight + 4;
  }
  // The open ticket's comments and activity arrive from their own listeners.
  let threadUnsubs = [];
  function unwatchThread() { threadUnsubs.splice(0).forEach((u) => u()); editingComment = ""; editQ = null; agentItems = new Map(); agentSplit = null; }
  function watchThread(key) {
    unwatchThread();
    watchAgents(key);
    const redraw = () => redrawComments();
    threadUnsubs.push(store.watchComments(key, (list) => { if (draft && draft.key === key) { const was = draft.comments; draft.comments = list; if (onlyReactionsChanged(was, list)) redrawReactions(); else redraw(); } }));
    threadUnsubs.push(store.watchReactions(key, (reactions) => { if (draft && draft.key === key && JSON.stringify(reactions) !== JSON.stringify(draft.reactions || {})) { draft.reactions = reactions; redrawReactions(); } }));
    threadUnsubs.push(store.watchActivity(key, (list) => { if (draft && draft.key === key) { draft.activity = list; redrawHistory(); } }));
  }
  // Opening a ticket the board isn't holding (a mention, a link, a child in
  // another release) fetches it first.
  // The board holds cards, so a ticket's modal reads the full ticket first.
  // The click is answered in the same turn, whatever the read takes (about half a second
  // on a real connection, and a card that is tapped has had no pointer resting on it):
  //   - a ticket read earlier and unchanged since (the store checks its card's stamp)
  //     opens at once from that copy, and is read again behind the open form;
  //   - any other shows the dialog with the ticket's key and title straight away, and
  //     the form when the read lands;
  //   - its comments and activity are asked for now, alongside the ticket, not after it.
  // `opening` counts opens: a read that lands after the dialog was closed, or after
  // another ticket was asked for, opens nothing.
  let opening = 0;
  async function openTaskByKey(key, preset) {
    const mine = ++opening;
    store.warmThread(key);
    if (store.current(key)) {
      prefetched.delete(key);
      openTask(key, { ...preset, loaded: true });
      recheckOpenTask(key);
      return;
    }
    const placeholder = showOpening(key);
    let t;
    try { t = await takePrefetch(key); }
    catch (e) { if (placeholder && mine === opening) hideOpening(); fail(e); return; }
    if (mine !== opening) return;
    if (!t) { if (placeholder) hideOpening(); toast(`<b>${esc(key)}</b> no longer exists`); return; }
    openTask(key, { ...preset, loaded: true });
  }
  // The dialog while its ticket is being read. Only over the board: with a ticket already
  // open (a link, a child ticket) that ticket stays as it is until the next one is here.
  function showOpening(key) {
    const bd = $("#task-backdrop");
    if (!bd.hidden || pageEl.hidden) return false;
    const card = taskByKey(key);
    clearInterval(changeTimer); changeBase = null;
    draft = null;
    $("#task-title-h").innerHTML = `<span class="kb-modal-key">${esc(key)}</span>`;
    ["task-watch", "task-flag", "task-share", "task-options"].forEach((id) => { const b = $("#" + id); if (b) b.hidden = true; });
    $(".kb-task-panel").classList.remove("kb-panel-flagged");
    $("#task-form").innerHTML = `<div class="kb-opening" role="status" aria-busy="true"><p class="kb-opening-title">${esc(card ? card.title : "")}</p><span class="kb-opening-line"></span><span class="kb-opening-line"></span><span class="kb-opening-line kb-opening-short"></span><span class="visually-hidden">Opening ${esc(key)}</span></div>`;
    bd.hidden = false;
    document.body.classList.add("kb-modal-open");
    return true;
  }
  function hideOpening() {
    if (draft) return;
    $("#task-backdrop").hidden = true;
    document.body.classList.remove("kb-modal-open");
    $("#task-form").innerHTML = "";
  }
  // A ticket opened from the copy the page held is read again behind the form. The card
  // said it hadn't changed, and a few writes touch the ticket alone (its watchers, its
  // agent tickets): when the read differs and nothing has been typed, the form is drawn
  // again from it. With unsaved changes the form is left alone; Save writes only what changed.
  function recheckOpenTask(key) {
    const shown = (store.getFull(key) || {}).updated;
    store.fetchTask(key).then((t) => {
      if (!draft || draftIsNew || draft.key !== key) return;
      if (!t) { toast(`<b>${esc(key)}</b> was deleted`); returnTo = null; closeTask(); return; }
      if (t.updated === shown || saving || changeBase == null || formState() !== changeBase) return;
      openTask(key, { loaded: true, returnTo });
    }).catch(() => {});
  }
  function openTask(key, preset) {
    // Always read the ticket fresh: what the board holds is the card.
    if (key && !(preset && preset.loaded)) { openTaskByKey(key, preset); return; }
    const t = key ? store.getFull(key) : null;
    if (key && !t) { openTaskByKey(key, preset); return; }
    if (!t && !canWrite()) return;
    draftIsNew = !t;
    if (!t || t.key !== lockKey) { unlocked = new Set(); lockKey = t ? t.key : ""; threadTab = "comments"; voice = null; }
    returnTo = preset && preset.returnTo ? preset.returnTo : null;
    draft = t ? { ...clone(t), comments: [], activity: [], _acSeen: t.updated } : Object.assign({
      key: "", type: "task", title: "", description: "", status: "backlog",
      assignee: board.mine ? state.me : "", reporter: state.me, release: state.settings.currentRelease,
      estimate: "", logged: 0, priority: "medium", sprint: "", project: "", due: "", labels: [], epic: "",
      comments: [], attachments: [], links: [], previousAssignee: "", activity: [], flagged: false, acceptanceCriteria: [],
    }, preset ? preset.fields : unsavedNew || {});
    if (!t && !(preset && preset.fields)) unsavedNew = null;
    if (t) {
      watchThread(t.key);
      // A ticket's children and parents may sit outside what the board holds.
      loadFamily(t).then(() => { if (draft && draft.key === t.key) refreshChildren(); }).catch(() => {});
      for (const l of t.links || []) if (!taskByKey(l.key)) store.fetchTask(l.key).then(() => { const el = $("#f-links"); if (el && draft && draft.key === t.key) el.innerHTML = linksHTML(); }).catch(() => {});
    } else unwatchThread();
    $("#task-title-h").innerHTML = draftIsNew ? "New task" : `<span class="kb-modal-key">${esc(draft.key)}</span>`;
    syncModalFlag();
    syncModalWatch();
    syncModalShare();
    if (t) showTicketAddress(t);
    renderForm();
    setSideCollapsed(sideCollapsed);
    syncCreateCta();
    $("#task-backdrop").hidden = false;
    document.body.classList.add("kb-modal-open");
    syncRoClamp(); // measured once the dialog is on show
    setTimeout(() => { const f = $("#f-title"); if (f && draftIsNew) f.focus(); }, 30);
  }
  // A new ticket's heading and primary button follow its type.
  const CREATE_CTA = { task: "Create task", bug: "Raise bug", epic: "Create epic" };
  const NEW_TITLE = { task: "New task", bug: "New bug", epic: "New epic" };
  function syncCreateCta() {
    if (!draftIsNew || !draft) return;
    const b = $("#f-save");
    if (b) b.textContent = CREATE_CTA[draft.type] || CREATE_CTA.task;
    const level = draft.type === "epic" ? 1 : levelOfT(draft);
    $("#task-title-h").textContent = level > 2 && draft.type === "task" ? `New ${LEVEL_NAMES[level - 1].toLowerCase()}` : NEW_TITLE[draft.type] || NEW_TITLE.task;
  }
  // The details column (priority, type, people, release, estimate…) can be
  // pushed off to the right so the description gets the full width.
  const SIDE_KEY = "kb-proto-side-collapsed";
  let sideCollapsed = (() => { try { return localStorage.getItem(SIDE_KEY) === "1"; } catch { return false; } })();
  function setSideCollapsed(v) {
    sideCollapsed = v;
    try { localStorage.setItem(SIDE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
    const g = $(".kb-task-grid");
    if (g) g.classList.toggle("kb-side-collapsed", v);
    const b = $("#task-side-toggle");
    b.setAttribute("aria-expanded", String(!v));
    b.title = v ? "Show details" : "Hide details";
    b.firstElementChild.textContent = v ? "right_panel_open" : "right_panel_close";
    const tab = $("#kb-side-tab");
    if (tab) tab.setAttribute("aria-expanded", String(!v));
  }
  function syncModalFlag() {
    const b = $("#task-flag");
    b.hidden = !(fieldOn("flag") || draft.flagged);
    b.classList.toggle("on", !!draft.flagged);
    b.setAttribute("aria-pressed", String(!!draft.flagged));
    $("#task-flag-label").textContent = draft.flagged ? "Flagged" : "Flag";
    $(".kb-task-panel").classList.toggle("kb-panel-flagged", !!draft.flagged);
  }
  // Watch (KB-NAV-2): follow a ticket's comments and changes. Its assignee and
  // reporter follow it already. Saved at once, not with the form.
  function syncModalWatch() {
    const b = $("#task-watch");
    if (!b) return;
    const implicit = !!draft && !draftIsNew && [draft.assignee, draft.reporter].some((x) => x && canonicalEmail(x) === canonicalEmail(me));
    const on = implicit || (!!draft && (draft.watchers || []).includes(me));
    b.hidden = !draft || draftIsNew;
    b.disabled = implicit;
    b.title = implicit ? "You're the assignee or reporter, so you follow this ticket" : on ? "Stop watching" : "Get notified about comments on this ticket";
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    $("#task-watch-label").textContent = on ? "Watching" : "Watch";
  }
  // Save on an existing ticket (and on a comment being edited) stays off until
  // something on the page differs from what was loaded (KB-TASK: Save only when changed).
  const TRACKED = ["f-title", "f-assignee", "f-reporter", "f-release", "f-priority", "f-sprint", "f-project", "f-due", "f-epic", "f-estimate", "f-logged", "f-status"];
  let changeBase = null, changeTimer = 0;
  // The estimate as an amount, so switching its unit (20 min ↔ 0.33 h) is not an unsaved change.
  const estState = (el) => { const p = parseDur(el.value, el.dataset.unit); return p == null ? "" : Number.isNaN(p) ? el.value : "m" + toMins(p); };
  function formState() {
    const form = $("#task-form");
    if (!form || !draft) return "";
    return JSON.stringify({
      v: TRACKED.map((id) => { const el = $("#" + id, form); return !el ? null : id === "f-estimate" ? estState(el) : el.value; }),
      type: draft.type, labels: draft.labels, links: draft.links, flagged: !!draft.flagged,
      att: (draft.attachments || []).map((a) => a.url || a.name || ""),
      desc: editorHtml("desc", descQ),
      comment: editorHtml("comment", commentQ),
    });
  }
  // Reading an editor's HTML copies its whole document. Save's state is re-read ten times a second while a ticket
  // is open, so the copy is kept until something could have changed it: the editor says its text changed, or the
  // form saw a key, a click or an input (a table cell is typed into without the editor hearing of it).
  const edHtml = { desc: null, comment: null };
  const edStale = () => { edHtml.desc = null; edHtml.comment = null; };
  function editorHtml(which, q) {
    if (!q) return null;
    if (!edHtml[which] || edHtml[which].q !== q) edHtml[which] = { q, html: KBEditor.getHtml(q) };
    return edHtml[which].html;
  }
  // The open dialog differs from how it was drawn. A dialog still drawing (no baseline yet) counts
  // as changed, so an outside click never discards anything before the check can be made.
  function taskHasUnsavedChanges() {
    if (!draft) return false;
    if (saving) return true;
    return changeBase == null || formState() !== changeBase;
  }
  function syncSaveState() {
    const b = $("#f-save");
    if (b && draft && !draftIsNew) b.disabled = saving || changeBase == null || formState() === changeBase;
    const cs = $("[data-comment-save]");
    if (cs) cs.disabled = !editQ || editBase == null || KBEditor.getHtml(editQ) === editBase;
  }
  // `loaded` is the form as it was drawn, before the editors arrived (Quill downloads the first time a modal
  // opens). A field changed in that gap is a change: only the editors' own text is taken from now.
  function watchChanges(loaded) {
    clearInterval(changeTimer);
    if (!draft) return;
    const now = formState();
    if (loaded && now) { const n = JSON.parse(now); changeBase = JSON.stringify({ ...JSON.parse(loaded), desc: n.desc, comment: n.comment }); }
    else changeBase = now;
    // A typed, pasted or dictated edit in either editor counts at once.
    edStale();
    [descQ, commentQ].forEach((q) => { if (q) q.on("text-change", () => { edStale(); syncSaveState(); }); });
    const form = $("#task-form");
    if (!form._changeBound) {
      ["input", "change", "click", "keyup", "paste", "drop"].forEach((ev) => form.addEventListener(ev, () => { edStale(); setTimeout(() => { edStale(); syncSaveState(); }, 0); }));
      form._changeBound = true;
    }
    // Dictation, uploads and the flag change the page without a form event.
    changeTimer = setInterval(syncSaveState, 100);
    syncSaveState();
  }
  function closeTask(opts) {
    opening++;
    clearInterval(changeTimer); changeBase = null; editBase = null;
    stopRecorder(true); unwatchThread(); unmountQuestions(); $("#task-backdrop").hidden = true; document.body.classList.remove("kb-modal-open"); draft = null;
    unlocked = new Set(); lockKey = ""; threadTab = "comments"; voice = null;
    if (!(opts && opts.keepAddress)) restoreAddress();
    const back = returnTo; returnTo = null;
    if (back && taskByKey(back)) openTask(back);
  }

  // The people list, plus whoever the ticket already names if they've left.
  function peopleWith(id) {
    const list = people().slice();
    if (id && !list.some((u) => u.id === id)) { const u = user(id); if (u) list.push(u); }
    return list;
  }
  function refreshOpenTask() {
    if (!draft || draftIsNew) return;
    if (!taskByKey(draft.key)) { toast(`<b>${esc(draft.key)}</b> was deleted`); returnTo = null; closeTask(); return; }
    refreshChildren();
    const el = $("#f-links");
    if (el) el.innerHTML = linksHTML();
    syncCriteriaFromBoard();
  }

  const micBtn = (id, aria) => `<button type="button" class="mic-btn kb-mic" id="${id}" title="Dictate" aria-label="${aria}" aria-pressed="false"><span class="material-symbols-outlined" aria-hidden="true">mic</span></button>`;
  function label(k, forId) {
    return `<label class="field-label" for="${forId || "f-" + k}">${esc(FIELD_LABEL[k])}${fieldReq(k) ? '<span class="kb-req" aria-hidden="true">*</span>' : ""}</label>`;
  }
  function fieldHTML(k) {
    const d = draft;
    switch (k) {
      case "voice": return `<div class="kb-voice" id="f-voice">
        <button type="button" class="kb-record-btn" id="f-record" aria-pressed="false"><span class="kb-record-dot"><span class="material-symbols-outlined" aria-hidden="true">mic</span></span><span class="kb-record-text"><span class="kb-record-label" id="f-record-label">Record task</span><span class="kb-record-sub" id="f-record-sub">Say what needs doing</span></span></button>
        ${tip("Talk through the task: what it is, who it's for, how urgent and how long it will take. The agent writes the title and description and fills in priority, type, assignee, release and estimate when you mention them. Check and edit before creating.")}
        <div class="kb-voice-live" id="f-voice-live" hidden></div>
        <p class="mic-error" id="f-voice-error"></p>
      </div>`;
      case "title": return lockWrap("title", `<div class="kb-ro-row"><h3 class="kb-ro-title" id="f-title-ro">${esc(d.title)}</h3>${editBtn("title", "title")}</div>`,
        `${label("title")}<input type="text" id="f-title" class="kb-input kb-title-input" maxlength="200" value="${esc(d.title)}" placeholder="What needs doing?">`);
      case "reactions": return `<div class="kb-field kb-ticket-reacts" id="f-reactions" data-field="reactions">${reactionsHTML(ticketReactions())}</div>`;
      case "description": return lockWrap("description",
        `<div class="kb-ro-head"><span class="field-label">${esc(FIELD_LABEL.description)}</span>${editBtn("description", "description")}</div>
        <div class="kb-rich kb-ro-desc kb-ro-clamp" id="f-description-ro">${d.description ? KBEditor.withCodeCopy(KBEditor.linkify(KBEditor.sanitize(d.description))) : '<span class="kb-none">No description</span>'}</div>
        <button type="button" class="kb-ro-more" data-ro-more="f-description-ro" aria-expanded="false" hidden>Show more</button>`,
        `${label("description")}<div class="desc-wrap kb-ed-wrap"><div class="kb-editor" id="f-description"></div>${draftIsNew ? "" : micBtn("f-desc-mic", "Dictate into the description")}</div>
        ${draftIsNew ? '<button type="button" class="kb-agent-link" id="f-agent-fill"><span class="material-symbols-outlined" aria-hidden="true">auto_awesome</span><span>Fill in the ticket from this description</span></button>' : '<p class="mic-error" id="f-desc-mic-error"></p>'}`);
      case "status": return `<div class="kb-field" data-field="status">${label("status")}<select id="f-status" class="kb-input">${STATUSES.filter((s) => s.key !== "done").map((s) => opt(s.key, s.label, d.status)).join("")}${RESOLUTIONS.map((r) => opt("done:" + r.key, r.label, d.status === "done" ? "done:" + res(d) : "")).join("")}</select><p class="kb-inline-note" id="f-status-note" hidden></p></div>`;
      case "assignee": return `<div class="kb-field" data-field="assignee">${label("assignee")}<select id="f-assignee" class="kb-input">${opt("", "Unassigned", d.assignee)}${peopleWith(d.assignee).map((u) => opt(u.id, u.full, d.assignee)).join("")}</select></div>`;
      case "reporter": return `<div class="kb-field" data-field="reporter">${label("reporter")}<select id="f-reporter" class="kb-input">${opt("", "—", d.reporter)}${peopleWith(d.reporter).map((u) => opt(u.id, u.full, d.reporter)).join("")}</select></div>`;
      case "release": return `<div class="kb-field" data-field="release">${label("release")}<select id="f-release" class="kb-input">${opt("", "No release", d.release)}${releases().map((r) => opt(r.id, r.label + (r.released ? " (released)" : ""), d.release)).join("")}</select></div>`;
      case "estimate": {
        // Bare numbers are read in the unit chosen beside the field; a unit typed in the text ("1h 30m") wins.
        const has = !(d.estimate === "" || d.estimate == null), u = has && toMins(d.estimate) > 0 && toMins(d.estimate) < 60 ? "m" : "h";
        const uBtn = (k, text, name) => `<button type="button" class="type-opt${u === k ? " active" : ""}" data-unit="${k}" role="radio" aria-checked="${u === k}" aria-label="${name}">${text}</button>`;
        return `<div class="kb-field" data-field="estimate">${label("estimate")}<div class="kb-est-row"><input type="text" id="f-estimate" class="kb-input" data-unit="${u}" value="${esc(has ? fmtUnit(d.estimate, u) : "")}" placeholder="${u === "m" ? "e.g. 20" : "e.g. 1.5"}" inputmode="text">
          <div class="type-toggle kb-unit-toggle" id="f-estimate-unit" role="radiogroup" aria-label="Estimate unit">${uBtn("m", "min", "Minutes")}${uBtn("h", "h", "Hours")}</div></div></div>`;
      }
      case "type": return `<div class="kb-field" data-field="type">${label("type", "f-type-task")}<div class="type-toggle kb-type-toggle" role="radiogroup">${TYPES.map((t) => `<button type="button" class="type-opt${d.type === t.key ? " active" : ""}" id="f-type-${t.key}" data-type="${t.key}" role="radio" aria-checked="${d.type === t.key}"><span class="material-symbols-outlined kb-type-${t.key}" aria-hidden="true">${t.icon}</span>${t.label}</button>`).join("")}</div></div>`;
      case "priority": return `<div class="kb-field" data-field="priority">${label("priority")}<select id="f-priority" class="kb-input">${opt("", "—", d.priority)}${PRIORITIES.map((p) => opt(p.key, p.label, d.priority)).join("")}</select></div>`;
      case "sprint": return `<div class="kb-field" data-field="sprint">${label("sprint")}<select id="f-sprint" class="kb-input">${opt("", "No sprint", d.sprint)}${sprints().map((s) => opt(s.id, s.range ? `${s.name} · ${s.range}` : s.name, d.sprint)).join("")}</select></div>`;
      case "project": return `<div class="kb-field" data-field="project">${label("project")}<select id="f-project" class="kb-input">${opt("", "No project", d.project)}${projects(d.project).map((p) => opt(p.id, p.name, d.project)).join("")}</select></div>`;
      case "due": return `<div class="kb-field" data-field="due">${label("due")}<input type="date" id="f-due" class="kb-input" value="${esc(d.due)}"></div>`;
      case "logged": {
        const est = +d.estimate || 0, log = +d.logged || 0;
        return `<div class="kb-field" data-field="logged">${label("logged")}<input type="text" id="f-logged" class="kb-input" value="${log ? esc(fmtH(log)) : ""}" placeholder="e.g. 15m or 3h">
          <div class="kb-logbar${est && log > est ? " over" : ""}" id="f-logbar"><span style="width:${est ? Math.min(100, (log / est) * 100) : 0}%"></span></div>
          <p class="kb-inline-note" id="f-logtext">${est ? `${fmtH(log)} of ${fmtH(est)} · ${fmtH(Math.max(est - log, 0))} remaining` : "No estimate"}</p></div>`;
      }
      case "labels": return `<div class="kb-field" data-field="labels">${label("labels", "f-label-input")}<div class="kb-labels" id="f-labels">${labelsHTML()}</div>
        <input type="text" id="f-label-input" class="kb-input" list="kb-label-list" placeholder="Add a label and press Enter"><datalist id="kb-label-list">${allLabels().map((l) => `<option value="${esc(l)}">`).join("")}</datalist></div>`;
      case "epic": {
        // Any epic, or any ticket that already has children, that this one fits under (four levels at most).
        const list = knownTasks().filter((e) => e.key === d.epic || (e.key !== d.key && (e.type === "epic" || childrenOf(e.key).length) && e.status !== "done" && !parentProblem(d, e.key, taskByKey, childrenOf))).sort(byKey);
        return `<div class="kb-field" data-field="epic"${d.type === "epic" ? " hidden" : ""}>${label("epic")}<select id="f-epic" class="kb-input">${opt("", list.length ? "No parent" : "No epics yet", d.epic)}${list.map((e) => opt(e.key, `${e.key} · ${e.title}${e.type === "epic" ? "" : ` (${levelName(levelOfT(e), e.type).toLowerCase()})`}`, d.epic)).join("")}</select></div>`;
      }
      case "children": {
        // Every ticket above the lowest level can hold child tickets (KB-TASK-14).
        const level = levelOfT(d);
        const shown = d.type === "epic" || (!draftIsNew && d.key);
        const where = `<span class="kb-level" data-level="${level}">Level ${level} of ${MAX_LEVELS} · ${esc(levelName(level, d.type))}</span>`;
        if (level >= MAX_LEVELS) {
          return `<div class="kb-field" data-field="children"${shown ? "" : " hidden"}><label class="field-label">Child tickets ${where}</label>
            <p class="kb-none kb-level-cap" id="f-level-cap">A ${esc(LEVEL_NAMES[MAX_LEVELS - 1].toLowerCase())} is the lowest level, so it can't have child tickets. Tickets nest at most ${MAX_LEVELS} levels: ${esc(LEVEL_NAMES.join(" > "))}.</p></div>`;
        }
        const kids = [...childrenOf(d.key)];
        const sum = d.key ? rollup(d.key, childrenOf) : { done: 0, total: 0, withdrawn: 0 };
        const done = sum.done, live = sum.total;
        const childName = LEVEL_NAMES[level].toLowerCase();
        const sub = (k) => { const r = childrenOf(k.key).length ? rollup(k.key, childrenOf) : null; return r ? `<span class="kb-none kb-child-rollup" title="${r.done} of ${r.total} of its child tickets done">${r.done}/${r.total}</span>` : ""; };
        return `<div class="kb-field" data-field="children"${shown ? "" : " hidden"}><label class="field-label">Child tickets <span class="kb-none">${done} of ${live} done${sum.withdrawn ? ` · ${sum.withdrawn} withdrawn` : ""}</span> ${where}</label>
          ${live ? `<div class="kb-logbar kb-epic-progress"><span style="width:${(done / live) * 100}%"></span></div>` : ""}
          <ul class="kb-sublist kb-children">${kids.sort((a, b) => STATUSES.findIndex((x) => x.key === a.status) - STATUSES.findIndex((x) => x.key === b.status)).map((k) => `<li data-open-child="${esc(k.key)}"><span class="kb-type kb-type-${typeOf(k.type).key}"><span class="material-symbols-outlined" aria-hidden="true">${typeOf(k.type).icon}</span></span><span class="kb-link-key">${esc(k.key)}</span><span class="kb-link-title">${esc(k.title)}</span>${sub(k)}${k.flagged ? '<span class="material-symbols-outlined kb-flag-mini" aria-label="Flagged">flag</span>' : ""}${statusPill(k)}${avatar(k.assignee)}<button type="button" class="icon-btn" data-unlink-child="${esc(k.key)}" title="Remove from ${esc(d.type === "epic" ? "epic" : "parent")}" aria-label="Remove ${esc(k.key)} from this ${esc(d.type === "epic" ? "epic" : "ticket")}">&times;</button></li>`).join("") || `<li class="kb-none">No tickets in this ${d.type === "epic" ? "epic" : esc(levelName(level, d.type).toLowerCase())} yet</li>`}</ul>
          <div class="kb-child-actions">
            <button type="button" class="btn-ghost kb-icon-label" data-add-child="task"><span class="material-symbols-outlined kb-type-task" aria-hidden="true">check_box</span>Add ${esc(childName)}</button>
            <button type="button" class="btn-ghost kb-icon-label" data-add-child="bug"><span class="material-symbols-outlined kb-type-bug" aria-hidden="true">bug_report</span>Add bug</button>
            <span class="kb-child-link">${pickerHTML("f-child-link", "Add an existing ticket: search by number, title or description")}</span>
          </div></div>`;
      }
      case "interface": return interfaceHTML();
      case "agents": return agentsHTML();
      case "deps": return depsHTML();
      case "signoff": return approvalHTML();
      case "questions": return isQuestionReview() ? `<div class="kb-field kb-qr" data-field="questions"><span class="field-label">Questions held for you${d.due ? ` · due ${esc(fmtDate(d.due))}` : ""}${tip("Switch a question off to take it out: it stays held and on this ticket. Send back returns it to the agent with your comment. An approval covers the exact text shown.")}</span><div id="f-questions"></div></div>` : "";
      case "links": return `<div class="kb-field${lockable() ? ` kb-lockable${isLocked("links") ? " kb-locked" : ""}` : ""}" data-field="links"><div class="kb-ro-head">${label("links", "f-link-key")}${lockable() ? editBtn("links", "linked tickets") : ""}</div>
        <ul class="kb-sublist" id="f-links">${linksHTML()}</ul>
        <div class="kb-add-row"><select id="f-link-type" class="kb-input" aria-label="Link type">${LINK_TYPES.map((x) => opt(x, x, "relates to")).join("")}</select>
          ${pickerHTML("f-link-key", "Search tickets by number, title or description")}</div></div>`;
      case "criteria": return `<div class="kb-field${lockable() ? ` kb-lockable${isLocked("criteria") ? " kb-locked" : ""}` : ""}" data-field="criteria"><div class="kb-ro-head"><label class="field-label" for="f-ac-input">Acceptance criteria <span class="kb-none" id="f-ac-count">${criteriaCountText()}</span></label>${lockable() ? editBtn("criteria", "acceptance criteria") : ""}</div>
        <ul class="kb-sublist kb-ac" id="f-ac">${criteriaHTML()}</ul>
        ${canWrite() ? `<div class="kb-add-row kb-ac-add"><input type="text" id="f-ac-input" class="kb-input" maxlength="${AC_MAX_TEXT}" placeholder="Add a criterion and press Enter" autocomplete="off"><button type="button" class="btn-ghost" id="f-ac-add">Add</button></div>` : ""}
        <p class="kb-inline-note" id="f-ac-note" hidden></p></div>`;
      case "attachments": return `<div class="kb-field" data-field="attachments">${label("attachments", "f-file")}<ul class="kb-sublist" id="f-attachments">${attachmentsHTML()}</ul>
        <label class="btn-attach kb-attach-btn"><span class="material-symbols-outlined" aria-hidden="true">attach_file</span>Attach file<input type="file" id="f-file" accept="${esc(ATTACHMENT_ACCEPT)}" multiple hidden></label>${tip("Attach videos, PDFs, Excel, Word and PowerPoint files, images, text files and zips, up to 100 MB each. Pick several at once.")}</div>`;
      // Comments and History share one place under the details (KB-VIEW-2): Comments first, with the box to add one.
      case "comments": return `<div class="kb-field kb-thread" data-field="comments">
        <div class="tabs kb-thread-tabs" role="tablist" aria-label="Comments and history">
          <button type="button" role="tab" id="f-tab-comments" data-thread-tab="comments" aria-controls="f-panel-comments" aria-selected="${threadTab === "comments"}" tabindex="${threadTab === "comments" ? 0 : -1}">Comments <span class="kb-tab-count" id="f-comment-count">${(d.comments || []).length || d.commentCount || 0}</span></button>
          <button type="button" role="tab" id="f-tab-history" data-thread-tab="history" aria-controls="f-panel-history" aria-selected="${threadTab === "history"}" tabindex="${threadTab === "history" ? 0 : -1}">History</button>
        </div>
        <div role="tabpanel" id="f-panel-comments" aria-labelledby="f-tab-comments"${threadTab === "comments" ? "" : " hidden"}>
          <div id="f-standing">${standingBox()}</div>
          <ul class="kb-comments" id="f-comments">${commentsHTML()}</ul>
          <div class="desc-wrap kb-ed-wrap"><div class="kb-editor kb-editor-compact" id="f-comment"></div>${micBtn("f-comment-mic", "Dictate a comment")}</div>
          <p class="mic-error" id="f-comment-mic-error"></p>
          <div class="kb-voice-review" id="f-comment-review" role="status" hidden></div>
          <div class="kb-add-row kb-add-row-end"><button type="button" class="btn-ghost" id="f-comment-add">Add comment</button></div>
        </div>
        <div role="tabpanel" id="f-panel-history" aria-labelledby="f-tab-history"${threadTab === "history" ? "" : " hidden"}>
          <div id="f-history-wrap">${historyHTML()}</div>
        </div></div>`;
    }
    return "";
  }
  // ── Acceptance criteria (KB-TASK-12) ────────────────────────────────────
  // On an existing ticket each add, edit, tick, move and removal is saved at
  // once against the latest copy (store.changeCriteria) with its own activity
  // line; on a new ticket they ride in the Create.
  const acList = () => draft.acceptanceCriteria || (draft.acceptanceCriteria = []);
  const criteriaCountText = () => { const l = acList(); return l.length ? `${l.filter((c) => c.done).length} of ${l.length} done` : "None yet"; };
  const criteriaHTML = () => {
    const l = acList(), w = canWrite();
    // Read-only: the criteria can be ticked (a tester's job) but not reworded, moved or removed.
    if (isLocked("criteria")) return l.map((c) => `<li class="kb-ac-item kb-ac-ro${c.done ? " done" : ""}" data-ac="${esc(c.id)}"><input type="checkbox" class="no-switch" data-ac-tick ${c.done ? "checked" : ""} ${w ? "" : "disabled"} aria-label="Done: ${esc(c.text)}"><span class="kb-ac-text kb-ac-ro-text">${esc(c.text)}</span></li>`).join("") || '<li class="kb-none">No acceptance criteria</li>';
    return l.map((c, i) => `<li class="kb-ac-item${c.done ? " done" : ""}" data-ac="${esc(c.id)}"><input type="checkbox" class="no-switch" data-ac-tick ${c.done ? "checked" : ""} ${w ? "" : "disabled"} aria-label="Done: ${esc(c.text)}"><input type="text" class="kb-input kb-ac-text" data-ac-text value="${esc(c.text)}" maxlength="${AC_MAX_TEXT}" ${w ? "" : "disabled"} aria-label="Criterion ${i + 1}">${w ? `<button type="button" class="icon-btn" data-ac-up ${i ? "" : "disabled"} aria-label="Move criterion ${i + 1} up"><span class="material-symbols-outlined" aria-hidden="true">arrow_upward</span></button><button type="button" class="icon-btn" data-ac-down ${i < l.length - 1 ? "" : "disabled"} aria-label="Move criterion ${i + 1} down"><span class="material-symbols-outlined" aria-hidden="true">arrow_downward</span></button><button type="button" class="icon-btn" data-ac-rm aria-label="Remove criterion ${i + 1}">&times;</button>` : ""}</li>`).join("") || '<li class="kb-none">No acceptance criteria</li>';
  };
  function redrawCriteria() {
    redrawApproval();
    const el = $("#f-ac");
    if (el) el.innerHTML = criteriaHTML();
    const c = $("#f-ac-count");
    if (c) c.textContent = criteriaCountText();
  }
  const acQuote = (t) => `"${t.length > 80 ? t.slice(0, 79) + "…" : t}"`;
  // change(list) edits a copy of the latest list and returns the activity lines.
  async function editCriteria(change) {
    const d = draft;
    if (!d || !canWrite()) return;
    const note = $("#f-ac-note");
    if (note) note.hidden = true;
    if (draftIsNew) {
      const list = clone(acList());
      change(list);
      d.acceptanceCriteria = list;
      redrawCriteria();
      return;
    }
    try {
      const res2 = await store.changeCriteria(d.key, (cur) => {
        const list = clone(cur);
        const lines = change(list);
        return lines && lines.length ? { list, activity: lines } : null;
      });
      if (draft === d && res2) d.acceptanceCriteria = res2.map((c) => ({ ...c }));
    } catch (e) {
      if (note) { note.hidden = false; note.textContent = e && e.code === "permission-denied" ? "You don't have permission to change this ticket." : "The criteria weren't saved. Check your connection and try again."; }
      console.warn("staff kanban: criteria save failed", e);
      if (draft === d) { const t = await store.fetchTask(d.key).catch(() => null); if (t && draft === d) d.acceptanceCriteria = t.acceptanceCriteria.map((c) => ({ ...c })); }
    }
    if (draft === d) redrawCriteria();
  }
  // The open ticket changed elsewhere (the board's cards carry the counts and
  // the time of the last write): read its criteria again unless one is being typed.
  function syncCriteriaFromBoard() {
    const held = taskByKey(draft.key);
    if (!held || held.updated === draft._acSeen) return;
    const d = draft;
    d._acSeen = held.updated;
    redrawStanding();
    const mine = acList();
    if (held.acTotal === mine.length && held.acDone === mine.filter((c) => c.done).length) return;
    const el = $("#f-ac");
    if (el && el.contains(document.activeElement) && document.activeElement.matches("[data-ac-text]")) return;
    store.fetchTask(d.key).then((t) => { if (t && draft === d) { d.acceptanceCriteria = t.acceptanceCriteria.map((c) => ({ ...c })); redrawCriteria(); } }).catch(() => {});
  }
  function bindCriteria(form) {
    const add = () => {
      const input = $("#f-ac-input");
      const text = input.value.replace(/\s+/g, " ").trim();
      if (!text) return;
      const note = $("#f-ac-note");
      if (acList().length >= AC_MAX_ITEMS) { note.hidden = false; note.textContent = `A ticket can have at most ${AC_MAX_ITEMS} criteria.`; return; }
      input.value = "";
      editCriteria((list) => {
        if (list.length >= AC_MAX_ITEMS) return null;
        list.push({ id: newCriterionId(new Set(list.map((c) => c.id))), text, done: false });
        return [`added criterion ${acQuote(text)}`];
      });
    };
    const addBtn = $("#f-ac-add"), input = $("#f-ac-input");
    if (addBtn) addBtn.addEventListener("click", add);
    if (input) input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    const ul = $("#f-ac");
    if (!ul) return;
    const idOf = (el) => el.closest("[data-ac]").dataset.ac;
    ul.addEventListener("change", (e) => {
      const id = idOf(e.target);
      if (e.target.matches("[data-ac-tick]")) {
        const done = e.target.checked;
        editCriteria((list) => {
          const c = list.find((x) => x.id === id);
          if (!c || c.done === done) return null;
          c.done = done;
          return [`${done ? "ticked" : "unticked"} criterion ${acQuote(c.text)}`];
        });
      } else if (e.target.matches("[data-ac-text]")) {
        const text = e.target.value.replace(/\s+/g, " ").trim();
        editCriteria((list) => {
          const c = list.find((x) => x.id === id);
          if (!c || !text || c.text === text) return null;
          const old = c.text;
          c.text = text;
          return [`edited criterion ${acQuote(old)} → ${acQuote(text)}`];
        });
      }
    });
    ul.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ac-up], [data-ac-down], [data-ac-rm]");
      if (!b || b.disabled) return;
      const id = idOf(b);
      if (b.matches("[data-ac-rm]")) {
        editCriteria((list) => { const i = list.findIndex((x) => x.id === id); if (i < 0) return null; const [c] = list.splice(i, 1); return [`removed criterion ${acQuote(c.text)}`]; });
      } else {
        const by = b.matches("[data-ac-up]") ? -1 : 1;
        editCriteria((list) => {
          const i = list.findIndex((x) => x.id === id), j = i + by;
          if (i < 0 || j < 0 || j >= list.length) return null;
          [list[i], list[j]] = [list[j], list[i]];
          return [`moved criterion ${acQuote(list[j].text)} ${by < 0 ? "up" : "down"}`];
        });
      }
    });
    // A blank edit puts the old text back.
    ul.addEventListener("focusout", (e) => { if (e.target.matches("[data-ac-text]") && !e.target.value.trim()) redrawCriteria(); });
  }
  const labelsHTML = () => (draft.labels || []).map((l) => `<span class="kb-label-chip">${esc(l)}<button type="button" data-rm-label="${esc(l)}" aria-label="Remove ${esc(l)}">&times;</button></span>`).join("") || '<span class="kb-none">No labels</span>';
  // The API contract a contract ticket carries: opens that project's Docs page at it.
  const interfaceHTML = () => {
    const id = draft.interfaceId;
    if (!id) return "";
    const f = (ctx.interfaces ? ctx.interfaces() || [] : []).find((x) => x.id === id);
    const pid = draft.project || ((f && f.projectIds) || [])[0] || "";
    const name = f ? f.name : "";
    return `<div class="kb-field" data-field="interface"><p class="kb-interface" id="f-interface">Interface: ${pid && name ? `<a href="#docs/${encodeURIComponent(pid)}?interface=${encodeURIComponent(id)}" data-interface-link>${esc(name)}</a>` : esc(name || id)}</p></div>`;
  };
  // ── Send to my agents (KB-AGENT-1) ──────────────────────────────────────
  // The ticket's assignee splits it into agent tickets on the Agent Board:
  // Claude proposes the split (functions/kanban-agent.js), the owner edits it,
  // and Create files them in the chosen project's Backlog, tagged with the
  // owner. The list below shows each one's live Agent Board status; when all
  // are built the server moves this ticket to Ready for Testing.
  // The roll-up every member sees (YXmH8Ps10jL63duvdscx) is the server's
  // summary (kanbanTasks/{key}/agentRollup/status): agent boards are personal,
  // so only the agent tickets' owner (or an admin) could read them directly.
  // Until the server has written it (a ticket sent before the roll-up), the
  // panel falls back to watching the agent tickets themselves.
  let agentItems = new Map(), agentSum = null, agentSplit = null, agentUnsub = null, agentSumUnsub = null;
  function watchAgents(key) {
    if (agentUnsub) { agentUnsub(); agentUnsub = null; }
    if (agentSumUnsub) { agentSumUnsub(); agentSumUnsub = null; }
    agentSum = null;
    const ids = ((draft && draft.key === key && draft.agentTickets) || []).map((x) => x.id);
    if (!ids.length) return;
    const watchItems = () => {
      if (agentUnsub || !store.watchAgentTickets) return;
      const off = store.watchAgentTickets(ids, (m) => { if (draft && draft.key === key) { agentItems = m; redrawAgents(); } });
      agentUnsub = off;
      threadUnsubs.push(() => { off(); if (agentUnsub === off) agentUnsub = null; });
    };
    if (!store.watchAgentRollup) { watchItems(); return; }
    const offSum = store.watchAgentRollup(key, (s) => {
      if (!draft || draft.key !== key) return;
      agentSum = s && Array.isArray(s.tickets) ? s : null;
      if (agentSum && agentUnsub) { agentUnsub(); agentUnsub = null; }
      if (!agentSum) watchItems();
      redrawAgents();
    });
    agentSumUnsub = offSum;
    threadUnsubs.push(() => { offSum(); if (agentSumUnsub === offSum) agentSumUnsub = null; });
  }
  function agentsHTML() {
    const d = draft;
    if (!d || draftIsNew || !d.key) return "";
    const linked = d.agentTickets || [];
    const mine = canWrite() && canSendToAgent(d, me);
    if (!linked.length && !mine) return "";
    const fromSum = agentSum && agentSum.tickets.length ? new Map(agentSum.tickets.filter((r) => r && r.id).map((r) => [r.id, r])) : null;
    const loaded = linked.length && linked.every((x) => agentItems.has(x.id));
    const sum = fromSum ? { total: agentSum.total || 0, done: agentSum.done || 0 } : loaded ? agentRollup(linked.map((x) => agentItems.get(x.id))) : { total: d.agentTotal || linked.length, done: d.agentDone || 0 };
    // The agent status roll-up (YXmH8Ps10jL63duvdscx): read-only, for everyone
    // who can open the ticket — each agent ticket's column, owner, blocked
    // state and last failure reason, live from the Agent Board.
    const rows = fromSum
      ? linked.filter((x) => x && x.id).map((x) => { const r = fromSum.get(x.id); return r ? Object.assign({ projectId: x.projectId || null }, r, { lastFailure: r.lastFailure || null, blocked: r.blocked || null }) : { id: x.id, projectId: x.projectId || null, loading: true }; })
      : agentRollupRows(linked, (id) => (agentItems.has(id) ? agentItems.get(id) : undefined));
    const list = rows.map((r) => {
      const meta = r.loading || r.removed ? "" : [
        r.owner ? `<span class="kb-agent-owner" data-agent-owner><span class="material-symbols-outlined" aria-hidden="true">person</span>${esc(fullName(r.owner))}</span>` : "",
        r.blocked ? `<span class="kb-agent-blocked" data-agent-blocked="${esc(r.blocked.reason)}"${r.blocked.note ? ` title="${esc(r.blocked.note)}"` : ""}><span class="material-symbols-outlined" aria-hidden="true">block</span>${esc(r.blocked.label)}${r.blocked.note ? `: ${esc(r.blocked.note)}` : ""}</span>` : "",
        r.lastFailure ? `<span class="kb-agent-failure" data-agent-failure${r.lastFailure.category ? ` title="${esc(r.lastFailure.category)}"` : ""}><span class="material-symbols-outlined" aria-hidden="true">error</span>Last failure: ${esc(r.lastFailure.text || r.lastFailure.category)}</span>` : "",
      ].filter(Boolean).join("");
      return `<li data-agent-ticket="${esc(r.id)}"><span class="material-symbols-outlined kb-agent-ic" aria-hidden="true">smart_toy</span><a class="kb-link-title" href="#item-${esc(r.id)}" data-agent-open>${esc(r.loading ? "Loading…" : r.removed ? "Removed from the Agent Board" : r.title)}</a>${projectName(r.projectId) ? `<span class="kb-none kb-agent-proj">${esc(projectName(r.projectId))}</span>` : ""}<span class="kb-status-pill kb-agent-status${r.built ? " built" : ""}${r.blocked ? " blocked" : ""}" data-agent-column>${esc(r.loading ? "…" : r.column)}</span>${meta ? `<span class="kb-agent-meta">${meta}</span>` : ""}</li>`;
    }).join("");
    return `<div class="kb-field" data-field="agents"><label class="field-label">Agent tickets ${linked.length ? `<span class="kb-none" id="f-agent-count">${sum.done} of ${sum.total} done</span>` : ""}${tip("Work an AI agent builds on the Agent Board, shown here to everyone on the ticket, read-only: each agent ticket's column, owner, whether it is blocked and why, and its last failure reason. When every agent ticket is built (Ready for Testing or later there), this ticket moves to Ready for Testing by itself. Only the ticket's assignee can send it to their own agents: the agent tickets are theirs, on their own agent board, linked to this ticket and its epic, with its description, attachments and model guidance.")}</label>
      ${linked.length ? `<div class="kb-logbar kb-epic-progress"><span style="width:${sum.total ? (sum.done / sum.total) * 100 : 0}%"></span></div><ul class="kb-sublist kb-agents" id="f-agents">${list}</ul>` : ""}
      ${mine ? agentSplitHTML() : ""}</div>`;
  }
  function agentSplitHTML() {
    const sp = agentSplit;
    if (!sp) return `<div class="kb-child-actions"><button type="button" class="btn-outline kb-icon-label" id="f-agent-send"><span class="material-symbols-outlined" aria-hidden="true">smart_toy</span>Send to my agents</button></div>`;
    if (sp.loading) return `<p class="kb-none kb-agent-wait" id="f-agent-wait">Claude is proposing agent tickets…</p>`;
    const projectList = projects(sp.projectId).filter((p) => !(ctx.projects() || []).some((x) => x.id === p.id && x.finalised));
    return `<div class="kb-agent-split" id="f-agent-split">
      <div class="kb-field"><label class="field-label" for="f-agent-project">Agent Board project</label><select id="f-agent-project" class="kb-input">${opt("", "Choose a project", sp.projectId)}${projectList.map((p) => opt(p.id, p.name, sp.projectId)).join("")}</select></div>
      <ol class="kb-agent-drafts">${sp.tickets.map((x, i) => `<li class="kb-agent-draft" data-agent-i="${i}">
        <div class="kb-agent-draft-head"><span class="kb-none">Agent ticket ${i + 1}</span>${sp.tickets.length > 1 ? `<button type="button" class="icon-btn" data-agent-rm="${i}" aria-label="Remove agent ticket ${i + 1}" title="Remove">&times;</button>` : ""}</div>
        <input type="text" class="kb-input" data-agent-title maxlength="200" value="${esc(x.title)}" placeholder="Title" aria-label="Agent ticket ${i + 1} title">
        <textarea class="kb-input kb-agent-text" data-agent-desc rows="3" maxlength="6000" placeholder="What the agent should build" aria-label="Agent ticket ${i + 1} description">${esc(x.description)}</textarea>
        <textarea class="kb-input kb-agent-text" data-agent-ac rows="3" placeholder="Acceptance criteria, one per line" aria-label="Agent ticket ${i + 1} acceptance criteria">${esc((x.acceptanceCriteria || []).join("\n"))}</textarea>
      </li>`).join("")}</ol>
      <p class="tm-error" id="f-agent-error"${sp.error ? "" : " hidden"}>${esc(sp.error || "")}</p>
      <div class="kb-child-actions kb-agent-actions">
        ${sp.tickets.length < AGENT_MAX_TICKETS ? '<button type="button" class="btn-ghost kb-icon-label" id="f-agent-add"><span class="material-symbols-outlined" aria-hidden="true">add</span>Add agent ticket</button>' : "<span></span>"}
        <span class="form-actions"><button type="button" class="btn-outline" id="f-agent-cancel">Cancel</button><button type="button" class="btn-primary" id="f-agent-create"${sp.saving ? " disabled" : ""}>${sp.saving ? "Creating…" : `Create ${sp.tickets.length} agent ticket${sp.tickets.length > 1 ? "s" : ""}`}</button></span>
      </div></div>`;
  }
  function redrawAgents() {
    const el = $('[data-field="agents"]', $("#task-form"));
    if (!el) return;
    readAgentSplit();
    const html = agentsHTML();
    if (!html) { el.remove(); return; }
    const box = document.createElement("div"); box.innerHTML = html;
    el.replaceWith(box.firstElementChild);
  }
  // What the owner typed into the split editor, back into agentSplit.
  function readAgentSplit() {
    const sp = agentSplit;
    if (!sp || !sp.tickets) return;
    const p = $("#f-agent-project"); if (p) sp.projectId = p.value;
    $$("[data-agent-i]", $("#task-form")).forEach((li) => {
      const x = sp.tickets[+li.dataset.agentI]; if (!x) return;
      x.title = $("[data-agent-title]", li).value;
      x.description = $("[data-agent-desc]", li).value;
      x.acceptanceCriteria = $("[data-agent-ac]", li).value.split(/\n/).map((c) => c.trim()).filter(Boolean);
    });
  }
  async function agentCall(body) {
    const user = ctx.auth && ctx.auth.currentUser;
    if (!user) throw new Error("Sign in again to send this ticket to an agent.");
    const res = await fetch("/mcp/kanban/send-to-agent", { method: "POST", headers: { "Content-Type": "application/json", "X-Firebase-ID-Token": await user.getIdToken() }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Send to my agents answered ${res.status}`);
    return out;
  }
  async function proposeAgentSplit() {
    const key = draft && draft.key;
    if (!key) return;
    agentSplit = { loading: true };
    redrawAgents();
    try {
      const out = await agentCall({ action: "propose", key });
      if (!draft || draft.key !== key || !agentSplit) return;
      const tickets = (out.proposal || []).slice(0, AGENT_MAX_TICKETS).map((x) => ({ title: x.title || "", description: x.description || "", acceptanceCriteria: x.acceptanceCriteria || [] }));
      agentSplit = { projectId: out.projectId || draft.project || "", tickets: tickets.length ? tickets : [{ title: draft.title, description: "", acceptanceCriteria: [] }], source: out.source };
    } catch (e) {
      if (!draft || draft.key !== key) return;
      agentSplit = null;
      toast(esc(e.message || "Send to my agents failed"));
    }
    redrawAgents();
  }
  async function createAgentTickets() {
    readAgentSplit();
    const sp = agentSplit, key = draft && draft.key;
    if (!sp || !key || sp.saving) return;
    const clean = cleanAgentSplit(sp.tickets);
    sp.error = !sp.projectId ? "Choose the Agent Board project these tickets go to." : clean.error || "";
    if (sp.error) { redrawAgents(); return; }
    sp.saving = true; redrawAgents();
    try {
      const out = await agentCall({ action: "confirm", key, projectId: sp.projectId, tickets: clean.tickets });
      if (!draft || draft.key !== key) return;
      draft.agentTickets = (draft.agentTickets || []).concat((out.created || []).map((x) => ({ id: x.id, projectId: x.projectId })));
      draft.agentTotal = out.agentTotal; draft.agentDone = out.agentDone;
      agentSplit = null;
      watchAgents(key);
      redrawAgents();
      toast(`Created <b>${(out.created || []).length}</b> agent ticket${(out.created || []).length === 1 ? "" : "s"} on ${esc(projectName(sp.projectId) || "the Agent Board")}`);
    } catch (e) {
      sp.saving = false; sp.error = e.message || "Send to my agents failed";
      redrawAgents();
    }
  }
  function bindAgents(form) {
    if (form._agentBound) return;
    form._agentBound = true;
    form.addEventListener("click", (e) => {
      if (e.target.closest("#f-unlock")) { e.preventDefault(); askUnlock(draft.key); return; }
      if (e.target.closest("#f-approve")) { e.preventDefault(); approveTicket(); return; }
      if (e.target.closest("[data-dep-agent]")) { closeTask({ keepAddress: true }); return; }
      const dk = e.target.closest("[data-dep-kanban]");
      if (dk) { e.preventDefault(); openTaskByKey(dk.dataset.depKanban); return; }
    });
    form.addEventListener("click", (e) => {
      if (!e.target.closest('[data-field="agents"]')) return;
      if (e.target.closest("#f-agent-send")) { proposeAgentSplit(); return; }
      if (e.target.closest("#f-agent-cancel")) { agentSplit = null; redrawAgents(); return; }
      if (e.target.closest("#f-agent-create")) { createAgentTickets(); return; }
      if (e.target.closest("#f-agent-add")) { readAgentSplit(); agentSplit.tickets.push({ title: "", description: "", acceptanceCriteria: [] }); redrawAgents(); return; }
      const rm = e.target.closest("[data-agent-rm]");
      if (rm) { readAgentSplit(); agentSplit.tickets.splice(+rm.dataset.agentRm, 1); redrawAgents(); return; }
      if (e.target.closest("[data-agent-open]")) { closeTask({ keepAddress: true }); }
    });
    // Enter in a title must not submit the ticket's own form.
    form.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-agent-title]")) e.preventDefault(); });
  }
  // A link to an Agent Board ticket: its title and column come from the lock doc
  // (members can't read another member's agent tickets).
  function agentLinkHTML(l, i) {
    const l2 = draft.key ? lockFor(draft.key) : null;
    const r = l2 ? [...(l2.waitingOn || []), ...(l2.blocks || [])].find((x) => x.key === l.key) : null;
    return `<li class="kb-link-agent"><span class="kb-link-type">${esc(l.type)}</span><span class="material-symbols-outlined kb-agent-ic" aria-hidden="true">smart_toy</span><a class="kb-link-key" href="#item-${esc(l.key)}" data-dep-agent title="Agent Board ticket ${esc(l.key)}">Agent Board</a><span class="kb-link-title">${esc(r ? r.title || "" : "Saved with the ticket")}</span>${r ? `<span class="kb-status-pill kb-agent-status${r.delivered ? " built" : ""}">${esc(r.column)}</span>` : ""}${isLocked("links") ? "" : `<button type="button" class="icon-btn" data-rm-link="${i}" aria-label="Remove link">&times;</button>`}</li>`;
  }
  // ── Approval tickets (uTgCKSNOnAJTZsgMSCex) ─────────────────────────────
  // A ticket asking for content to be approved (the label approval, or a title
  // starting "Approve") shows one Approve button for every item on it and a
  // Request changes link that opens a Claude chat holding the ticket's context.
  // Approve ticks the approval criteria, says so in the activity and the
  // comments, and completes the ticket when nothing else is left open, which
  // releases the Agent Board tickets waiting on it (functions/kanban-deps.js).
  // While the ticket is locked (the content is not delivered yet) Approve is
  // off and says why; the links and Request changes stay open.
  function approvalHTML() {
    if (draftIsNew || !draft || !draft.key || !isApprovalTicket(draft)) return "";
    const plan = approvalPlan(draft), l = lockFor(draft.key);
    const withdrawn = draft.status === "done" && res(draft) === "withdrawn";
    const locked = !!(l && l.locked);
    const waiting = ((l && l.waitingOn) || []).filter((r) => !r.closed);
    const ctx = { links: linksInHtml(draft.description), waitingOn: (l && l.waitingOn) || [], blocks: (l && l.blocks) || [], ticketUrl: ticketUrl(draft.key) };
    const changes = `<a class="kb-agent-link kb-approval-changes" id="f-request-changes" href="${esc(requestChangesUrl(draft, ctx))}" target="_blank" rel="noopener noreferrer" title="Opens a Claude chat with this ticket loaded. It writes your feedback back here with the PH Agent Console connector."><span class="material-symbols-outlined" aria-hidden="true">auto_awesome</span><span>Request changes</span></a>`;
    let state;
    if (withdrawn) state = '<p class="kb-approval-state kb-none">Withdrawn: nothing to approve.</p>';
    else if (plan.approved) state = `<p class="kb-approval-state kb-approval-done" role="status"><span class="material-symbols-outlined" aria-hidden="true">task_alt</span>Approved${plan.remaining.length ? ` · still to do: ${esc(plan.remaining.join("; "))}` : ""}</p>`;
    else state = `<button type="button" class="btn-primary kb-approve-btn" id="f-approve"${locked || !canWrite() ? " disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">check_circle</span>Approve</button>`
      + (locked ? `<p class="kb-approval-state kb-none" id="f-approve-why">Approve opens when ${waiting.length === 1 ? "this is" : "these are"} delivered: ${esc(waiting.map((r) => r.title || r.key).join("; ") || "its blocker")}.</p>` : "");
    return `<div class="kb-field kb-approval" data-field="signoff"><span class="field-label">Approval</span><div class="kb-approval-row">${state}${withdrawn ? "" : changes}</div></div>`;
  }
  // The question bank's review ticket (xwMyb9PcQ5lrsIhMBCTz): the questions held for the account owner and one
  // approve for the lot, in place of the description, which is the same list for readers without this panel.
  const isQuestionReview = () => !draftIsNew && !!draft && !!draft.questionReview && draft.status !== "done";
  let questionsStop = null;
  function unmountQuestions() { if (questionsStop) questionsStop(); questionsStop = null; }
  function mountQuestions() {
    unmountQuestions();
    const el = $("#f-questions");
    if (!el || !ctx.questionReview) return;
    const key = draft.key;
    let gone = false, stop = null;
    questionsStop = () => { gone = true; if (stop) stop(); };
    ctx.questionReview(el, { onDecided: (text) => { toast(esc(text)); recheckOpenTask(key); } })
      .then((s) => { stop = s; if (gone) s(); })
      .catch((err) => { console.warn("staff kanban: question review", err); if (!gone) el.innerHTML = '<p class="kb-none">The questions could not be loaded. Reload the page to try again.</p>'; });
  }
  function redrawApproval() {
    const form = $("#task-form");
    if (!form || !draft || draftIsNew) return;
    const el = $('[data-field="signoff"]', form), html = approvalHTML();
    const box = document.createElement("div"); box.innerHTML = html;
    if (el) { if (html) el.replaceWith(box.firstElementChild); else el.remove(); }
    else if (html) { const desc = $('[data-field="description"]', form); if (desc) desc.after(box.firstElementChild); }
  }
  let approving = false;
  async function approveTicket() {
    const d = draft;
    if (!d || !d.key || approving || !canWrite()) return;
    const task = taskByKey(d.key) || d;
    if (isLockedTicket(d.key)) { refusedMove(task, "done", "completed"); return; }
    approving = true;
    const btn = $("#f-approve"); if (btn) btn.disabled = true;
    try {
      let ticked = [];
      const list = await store.changeCriteria(d.key, (cur) => {
        const plan = approvalPlan({ ...d, acceptanceCriteria: cur });
        if (!plan.tick.length) return null;
        ticked = cur.filter((c) => plan.tick.includes(c.id)).map((c) => c.text);
        return { list: cur.map((c) => (plan.tick.includes(c.id) ? { ...c, done: true } : c)), activity: [`approved this ticket${ticked.length ? `: ${ticked.join("; ")}` : ""}`] };
      });
      if (list && draft === d) d.acceptanceCriteria = list.map((c) => ({ ...c }));
      const text = `Approved${ticked.length ? `: ${ticked.join("; ")}` : ""}.`;
      await store.addComment(d.key, { html: `<p>${esc(text)}</p>`, text });
      const plan = approvalPlan({ ...d, acceptanceCriteria: list || d.acceptanceCriteria || [] });
      if (plan.completes && task.status !== "done") moveTaskTo(d.key, "done", null, undefined, "completed", "");
      else toast(`<b>${esc(d.key)}</b> approved${plan.remaining.length ? ` · still to do: ${esc(plan.remaining.join("; "))}` : ""}`);
    } catch (e) { fail(e); }
    finally { approving = false; if (draft === d) redrawCriteria(); }
  }

  // Waiting on / Blocks (yrjTyVBTfy09asCsoxqN): both boards, with each
  // ticket's board, title and column and a link that opens it; an admin can
  // unlock a locked ticket with a reason.
  function depsHTML() {
    if (draftIsNew || !draft || !draft.key) return "";
    const l = lockFor(draft.key);
    const waiting = (l && l.waitingOn) || [], blocks = (l && l.blocks) || [];
    if (!waiting.length && !blocks.length) return "";
    const row = (r) => `<li class="kb-dep-row${r.closed ? " kb-dep-closed" : ""}">
        <span class="material-symbols-outlined kb-dep-ic" aria-hidden="true">${r.board === "agent" ? "smart_toy" : "view_kanban"}</span>
        <span class="kb-dep-board">${esc(BOARD_LABEL[r.board] || r.board)}</span>
        ${r.board === "agent" ? `<a class="kb-link-title" href="#item-${esc(r.key)}" data-dep-agent>${esc(r.gone ? "Removed from the Agent Board" : r.title || r.key)}</a>` : `<a class="kb-link-key" href="${esc(ticketHash(r.key))}" data-dep-kanban="${esc(r.key)}">${esc(r.key)}</a><span class="kb-link-title">${esc(r.title || "")}</span>`}
        <span class="kb-status-pill kb-agent-status${r.delivered ? " built" : ""}">${esc(r.column)}</span></li>`;
    const openCount = waiting.filter((r) => !r.closed).length;
    const head = l && l.locked
      ? `<p class="kb-lock-banner" role="status"><span class="material-symbols-outlined" aria-hidden="true">lock</span>Locked until ${openCount === 1 ? "its blocker is" : "its blockers are"} delivered. It can stay in Backlog or Ready for Dev, or be withdrawn.${isAdmin() && canWrite() ? ' <button type="button" class="link-btn" id="f-unlock">Unlock…</button>' : ""}</p>`
      : l && l.overridden && l.override ? `<p class="kb-lock-banner kb-lock-open" role="status"><span class="material-symbols-outlined" aria-hidden="true">lock_open</span>Unlocked by an admin: ${esc(l.override.reason)}</p>` : "";
    return `<div class="kb-field kb-deps" data-field="deps"><span class="field-label">Dependencies</span>${head}
      ${waiting.length ? `<p class="kb-deps-h"><span class="material-symbols-outlined" aria-hidden="true">${l && l.locked ? "lock" : "lock_open"}</span>Waiting on</p><ul class="kb-sublist">${waiting.map(row).join("")}</ul>` : ""}
      ${blocks.length ? `<p class="kb-deps-h"><span class="material-symbols-outlined" aria-hidden="true">block</span>Blocks</p><ul class="kb-sublist">${blocks.map(row).join("")}</ul>` : ""}</div>`;
  }
  function redrawDeps() {
    const form = $("#task-form");
    if (!form || !draft || draftIsNew) return;
    redrawStanding();
    redrawApproval();
    const el = $('[data-field="deps"]', form), html = depsHTML();
    const box = document.createElement("div"); box.innerHTML = html;
    if (el) { if (html) el.replaceWith(box.firstElementChild); else el.remove(); }
    else if (html) { const links = $('[data-field="links"]', form); if (links) links.before(box.firstElementChild); }
    const fl = $("#f-links"); if (fl) fl.innerHTML = linksHTML();
  }
  // An admin's unlock: a short reason, logged in the activity.
  function askUnlock(key) {
    const l = lockFor(key);
    if (!l || !l.locked || !isAdmin()) return;
    const open = (l.waitingOn || []).filter((r) => !r.closed);
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop"; wrap.id = "kb-unlock-backdrop";
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="kb-unlock-h" style="max-width:460px"><div class="modal-body"><h3 id="kb-unlock-h">Unlock ${esc(key)}?</h3><p class="kb-none">It is waiting on ${esc(open.map((r) => `${r.key} (${BOARD_LABEL[r.board]}: ${r.title || r.key})`).join("; "))}. The reason is logged in its history.</p><label class="field-label" for="kb-unlock-reason">Reason</label><input type="text" id="kb-unlock-reason" class="kb-input" maxlength="${LOCK_REASON_MAX}" autocomplete="off" placeholder="Why it can start now"></div><div class="modal-footer"><button type="button" class="btn-ghost" id="kb-unlock-cancel">Cancel</button><button type="button" class="btn-primary" id="kb-unlock-ok" disabled>Unlock</button></div></div>`;
    document.body.appendChild(wrap);
    const input = wrap.querySelector("#kb-unlock-reason"), ok = wrap.querySelector("#kb-unlock-ok");
    const done = () => wrap.remove();
    input.addEventListener("input", () => { ok.disabled = !input.value.trim(); });
    ok.addEventListener("click", () => {
      const reason = input.value.trim();
      if (!reason) return;
      done();
      store.unlockTask(key, reason, open.map((r) => r.key)).then(() => toast(`<b>${esc(key)}</b> unlocked`)).catch(fail);
    });
    wrap.querySelector("#kb-unlock-cancel").addEventListener("click", done);
    wrap.addEventListener("click", (e) => { if (e.target === wrap) done(); });
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") done(); });
    input.focus();
  }
  const linksHTML = () => (draft.links || []).map((l, i) => { if (isAgentId(l.key)) return agentLinkHTML(l, i); const t = taskByKey(l.key); return `<li><span class="kb-link-type">${esc(l.type)}</span><span class="kb-link-key">${esc(l.key)}</span><span class="kb-link-title">${esc(t ? t.title : "")}</span>${t ? statusPill(t) : ""}${isLocked("links") ? "" : `<button type="button" class="icon-btn" data-rm-link="${i}" aria-label="Remove link">&times;</button>`}</li>`; }).join("") || '<li class="kb-none">No linked tickets</li>';
  const fmtSize = (n) => (typeof n === "number" ? (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB") : String(n || ""));
  // The icon for an attachment, from its stored content type (else its name).
  const attachmentIcon = (a) => {
    const t = attachmentContentType({ type: a.contentType || "", name: a.name || "" });
    const kind = attachmentKind(t);
    if (kind === "image") return "image";
    if (kind === "video") return "movie";
    if (t === "application/pdf") return "picture_as_pdf";
    if (/spreadsheet|ms-excel|text\/csv/.test(t)) return "table_chart";
    return "description";
  };
  const attachmentsHTML = () => (draft.attachments || []).map((a, i) => `<li data-att-kind="${esc(attachmentIcon(a))}"><span class="material-symbols-outlined" aria-hidden="true">${attachmentIcon(a)}</span>${/^https:\/\//i.test(a.url || "") ? `<a class="kb-link-title" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.name)}</a>` : `<span class="kb-link-title">${esc(a.name)}</span>`}<span class="kb-none">${esc(a.uploading ? "Uploading…" : fmtSize(a.size))}</span>${canWrite() ? `<button type="button" class="icon-btn" data-rm-att="${i}" aria-label="Remove attachment">&times;</button>` : ""}</li>`).join("") || '<li class="kb-none">No attachments</li>';
  // Edit and Delete in a ⋮ menu: the author edits and deletes their own; an admin deletes anyone's (KB-MOD-3).
  let editingComment = "", editQ = null;
  // A comment is its author's whichever of their addresses wrote it (KB-PPL-3): one their agent added over MCP is
  // stored under the canonical address, and they may be signed in here with their second one.
  const ownComment = (c) => !!c.author && canonicalEmail(c.author) === canonicalEmail(state.me);
  const commentMenuHTML = (c) => {
    if (!c.id || !canWrite() || c.id === editingComment) return "";
    const own = ownComment(c);
    if (!own && !isAdmin()) return "";
    // The author's Edit is also a button of its own beside the menu, so a dictated comment is one press from being corrected.
    return `<span class="kb-comment-menu-wrap">${own ? `<button type="button" class="icon-btn kb-comment-fix" data-comment-fix="${esc(c.id)}" title="Edit comment" aria-label="Edit comment"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>` : ""}<button type="button" class="icon-btn kb-comment-menu-btn" data-comment-menu="${esc(c.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Comment actions"><span class="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
      <span class="kb-comment-menu" role="menu" hidden>${own ? `<button type="button" role="menuitem" data-comment-edit="${esc(c.id)}">Edit</button>` : ""}<button type="button" role="menuitem" data-comment-delete="${esc(c.id)}">Delete</button></span></span>`;
  };
  // Where the ticket stands, first thing above its comments (KB-CTX-3): from the ticket as saved, not the form.
  const standingBox = () => (!draft || draftIsNew ? "" : standingBlock(kanbanStanding(taskByKey(draft.key) || draft, { name: fullName, lock: lockFor(draft.key) })));
  function redrawStanding() { const el = $("#f-standing"); if (el) el.innerHTML = standingBox(); }
  function redrawComments() {
    const el = $("#f-comments"); if (!el) return;
    const keep = editQ && editingComment ? KBEditor.getHtml(editQ) : null;
    editQ = null;
    el.innerHTML = commentsHTML();
    const n = $("#f-comment-count"); if (n) n.textContent = String((draft.comments || []).length);
    redrawHistory();
    if (editingComment) mountCommentEditor(keep);
  }
  // (its own redraw: a new line in the log is no reason to rebuild a comment being edited)
  function redrawHistory() { const hw = $("#f-history-wrap"); if (hw) hw.innerHTML = historyHTML(); }
  let editBase = null;
  async function mountCommentEditor(html) {
    const host = $("#f-comment-edit");
    if (!host) { editingComment = ""; return; }
    const id = editingComment;
    try { await KBEditor.ready(); } catch (e) { toast("The editor couldn't load. Check your connection and try again."); editingComment = ""; redrawComments(); return; }
    if (!host.isConnected || editingComment !== id) return;
    editQ = KBEditor.create(host, { compact: true, users: staff(), upload: uploadFor(), placeholder: "Edit your comment", onNotice: toast, onMention: (u) => toast(`<b>${esc(u.full)}</b> will be notified when you save`) });
    const c = (draft.comments || []).find((x) => x.id === id);
    KBEditor.setHtml(editQ, html != null ? html : (c && (c.html || esc(c.text))) || "");
    editBase = KBEditor.getHtml(editQ);
    syncSaveState();
  }
  async function saveCommentEdit() {
    if (!editQ || !draft || !editingComment) return;
    const html = KBEditor.getHtml(editQ);
    if (!html) { toast("A comment can't be empty. Delete it instead."); return; }
    if (html === editBase) return;
    const id = editingComment, text = KBEditor.toText(html);
    editingComment = ""; editQ = null; editBase = null;
    const c = (draft.comments || []).find((x) => x.id === id);
    if (c) Object.assign(c, { html, text, edited: true });
    redrawComments();
    store.editComment(draft.key, id, { html, text }).then(() => toast("Comment updated")).catch(fail);
  }
  // ── Reactions (KB-MOD-3b) ────────────────────────────────────────────────
  // A new reaction changes the two buttons where they are: the thread is not redrawn, so a comment being edited,
  // the keyboard focus and an open menu are left alone.
  const reactionView = (c, r) => {
    const who = reactionPeople(c.reactions, r.key), names = who.map(fullName).join(", ");
    return { n: who.length, names, tip: [r.hint, names].filter(Boolean).join(" · "), on: who.includes(canonicalEmail(state.me)), label: (r.hint ? `${r.label} (${r.hint.toLowerCase()})` : r.label) + (names ? `, ${who.length}: ${names}` : "") };
  };
  // A viewer sees the reactions there are and can't add one; the buttons still take focus, to name who gave them.
  const reactionsHTML = (c) => (!c.id ? "" : `<div class="kb-reacts" role="group" aria-label="Reactions">${REACTIONS.map((r) => {
    const v = reactionView(c, r);
    return `<button type="button" class="kb-react" data-react="${r.key}" data-tip="${esc(v.tip)}" aria-pressed="${v.on}" aria-label="${esc(v.label)}"${canWrite() ? "" : ` aria-disabled="true"${v.n ? "" : " hidden"}`}><span class="material-symbols-outlined" aria-hidden="true">${r.icon}</span><span class="kb-react-n"${v.n ? "" : " hidden"}>${v.n}</span></button>`;
  }).join("")}</div>`);
  const commentsBut = (list) => JSON.stringify((list || []).map(({ reactions, ...c }) => c));
  const onlyReactionsChanged = (was, now) => now.length > 0 && commentsBut(was) === commentsBut(now);
  // The ticket's own reactions sit under its title, one press and no comment needed.
  const ticketReactions = () => ({ id: draft.key, reactions: draft.reactions });
  function redrawReactions() {
    for (const c of [ticketReactions(), ...(draft.comments || [])]) {
      const li = c.id && $(c.id === draft.key ? "#f-reactions" : `#f-comments [data-comment="${CSS.escape(c.id)}"]`);
      if (li) for (const r of REACTIONS) {
        const b = $(`[data-react="${r.key}"]`, li), n = b && $(".kb-react-n", b), v = reactionView(c, r);
        if (!b) continue;
        b.dataset.tip = v.tip; b.setAttribute("aria-pressed", String(v.on)); b.setAttribute("aria-label", v.label);
        n.textContent = String(v.n); n.hidden = !v.n;
        if (!canWrite()) b.hidden = !v.n;
      }
    }
    document.dispatchEvent(new Event("kb-tip-refresh"));
  }
  function reactPressed(b) {
    const li = b.closest("[data-comment]"), c = draft && !draftIsNew && (li ? (draft.comments || []).find((x) => x.id === li.dataset.comment) : ticketReactions());
    if (!c || !canWrite()) return;
    store.toggleReaction(draft.key, li ? c.id : "", b.dataset.react, c.reactions).catch((err) => {
      console.warn("staff kanban: reaction not saved", err);
      toast(err && err.code === "permission-denied" ? "Your reaction wasn't saved: you don't have permission." : "Your reaction wasn't saved. Check your connection and try again.");
    });
  }
  const deletingComments = new Set();
  async function deleteCommentFlow(id) {
    if (!draft || !id) return;
    if (!(await ctx.confirm("Delete this comment? This can't be undone.", { title: "Delete comment", okLabel: "Delete", danger: true }))) return;
    if (!draft || deletingComments.has(id)) return;
    const key = draft.key;
    // The comment says it is going, and stays until the server has deleted it.
    const mark = (on) => { const li = $(`#f-comments [data-comment="${CSS.escape(id)}"]`); if (li) { li.classList.toggle("is-deleting", on); li.setAttribute("aria-busy", String(on)); } };
    deletingComments.add(id); mark(true); toast("Deleting comment…");
    try {
      await store.deleteComment(key, id);
      if (draft && draft.key === key) {
        draft.comments = (draft.comments || []).filter((x) => x.id !== id);
        if (editingComment === id) { editingComment = ""; editQ = null; }
        redrawComments();
      }
      toast("Comment deleted");
    } catch (e) { mark(false); failDelete(e, "The comment"); } finally { deletingComments.delete(id); }
  }
  const commentsHTML = () => {
    const items = [...(draft.comments || [])].sort((a, b) => String(a.at || "9").localeCompare(String(b.at || "9")));
    return items.map((c) => `<li class="kb-comment" data-comment="${esc(c.id || "")}">${avatar(c.author)}<div class="kb-comment-body"><div class="kb-comment-meta"><b>${esc(fullName(c.author))}</b> · ${fmtDate(c.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}${c.voice ? ' · <span class="kb-comment-voice" title="Added by voice"><span class="material-symbols-outlined" aria-hidden="true">mic</span><span class="visually-hidden">Added by voice</span></span>' : ""}${c.edited ? ' · <span class="kb-comment-edited">edited</span>' : ""}${commentMenuHTML(c)}</div>${c.id && c.id === editingComment
        ? `<div class="kb-editor kb-editor-compact" id="f-comment-edit"></div><div class="kb-add-row kb-add-row-end"><button type="button" class="btn-ghost" data-comment-cancel>Cancel</button><button type="button" class="btn-ghost" data-comment-save disabled>Save</button></div>`
        : `<div class="kb-comment-text${c.html ? " kb-rich" : ""}">${c.html ? KBEditor.withCodeCopy(KBEditor.linkify(KBEditor.sanitize(c.html))) : KBEditor.linkify(esc(c.text))}</div>`}${reactionsHTML(c)}</div></li>`).join("") || '<li class="kb-none">No comments yet</li>';
  };
  // ── History (KB-HIST-1) ──────────────────────────────────────────────────
  // The ticket's audit trail, newest first, in the reader's own time zone, under the figures read from it:
  // how long it has been open, how long it spent in each column, and how often it changed hands.
  const HIST_ICON = { created: "add", move: "swap_horiz", assign: "person", comment: "comment", edit: "edit" };
  const histWhen = (iso) => (iso ? `<time class="kb-hist-at" datetime="${esc(iso)}">${esc(fmtDate(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</time>` : "");
  function historyHTML() {
    if (!draft || draftIsNew) return "";
    const { events, stats } = ticketHistory(draft, draft.activity || [], { now: Date.now(), person: fullName });
    const cols = stats.columns.filter((c) => c.ms > 0);
    const stat = (id, label, value, help) => `<div class="kb-hist-stat" data-hist-stat="${id}"><dt>${esc(label)}${help ? tip(help) : ""}</dt><dd>${value}</dd></div>`;
    const line = (e) => {
      // A hand-off reads from → to; a line that only names who took it says who had it before.
      const text = e.kind === "assign" && e.from && /^assigned to /.test(e.text) ? `${e.text} (from ${e.from})` : e.text;
      return `<li class="kb-activity kb-hist-${e.kind}${e.handoff ? " kb-hist-handoff" : ""}" data-hist="${esc(e.kind)}"><span class="material-symbols-outlined" aria-hidden="true">${HIST_ICON[e.kind] || "history"}</span><span class="kb-hist-text"><b>${esc(fullName(e.who))}</b> ${esc(text)}</span>${histWhen(e.at)}</li>`;
    };
    return `<dl class="kb-hist-stats" id="f-history-stats">
        ${stat("open", stats.closed ? "Time open (closed)" : "Time open", stats.openMs == null ? "—" : esc(fmtAge(stats.openMs)), "From when the ticket was opened until now, or until it was completed or withdrawn.")}
        ${stat("handoffs", "Handoffs", String(stats.handoffs), "How many times the ticket changed hands: each reassignment, each hand-over to a tester and each return to the developer.")}
        ${stat("moves", "Column moves", String(stats.moves))}
        ${stat("edits", "Edits", String(stats.edits), "Field changes, criteria ticked or edited, links, flags, and comments edited or deleted.")}
      </dl>
      <div class="kb-hist-cols" id="f-history-cols" aria-label="Time in each column">${cols.length ? cols.map((c) => `<span class="kb-hist-col kb-sp-${c.status}" data-hist-col="${c.status}"><span class="kb-hist-col-name">${esc(c.label)}</span><b>${esc(fmtAge(c.ms))}</b></span>`).join("") : '<span class="kb-none">No time recorded in a column yet</span>'}</div>
      <ul class="kb-comments kb-history" id="f-history">${events.map(line).join("") || '<li class="kb-none">No history yet</li>'}</ul>`;
  }
  function setThreadTab(name, focus) {
    threadTab = name === "history" ? "history" : "comments";
    for (const k of ["comments", "history"]) {
      const tab = $("#f-tab-" + k), panel = $("#f-panel-" + k);
      if (!tab || !panel) continue;
      const on = k === threadTab;
      tab.setAttribute("aria-selected", String(on)); tab.tabIndex = on ? 0 : -1;
      panel.hidden = !on;
      if (on && focus) tab.focus();
    }
    // The figures run to "now": opening History reads the clock again.
    if (threadTab === "history") { const hw = $("#f-history-wrap"); if (hw) hw.innerHTML = historyHTML(); }
  }

  // The details column as a viewer reads it (an editor always has its form, KB-VIEW-3): one line per field.
  function roDetail(k) {
    const d = draft, none = (t) => `<span class="kb-none">${esc(t)}</span>`;
    const who = (id) => (id ? `${avatar(id)}<span>${esc(fullName(id))}</span>` : none(k === "assignee" ? "Unassigned" : "—"));
    let v = "";
    switch (k) {
      case "priority": v = d.priority ? esc(prioOf(d.priority).label) : none("—"); break;
      case "type": v = `<span class="material-symbols-outlined kb-type-${typeOf(d.type).key}" aria-hidden="true">${typeOf(d.type).icon}</span><span>${esc(typeOf(d.type).label)}</span>`; break;
      case "epic": { if (d.type === "epic") return ""; const e = d.epic && taskByKey(d.epic); v = d.epic ? `<span>${esc(d.epic)}${e ? " · " + esc(e.title) : ""}</span>` : none("No parent"); break; }
      case "assignee": v = who(d.assignee); break;
      case "reporter": v = who(d.reporter); break;
      case "release": v = d.release ? esc(releaseName(d.release)) : none("No release"); break;
      case "estimate": v = d.estimate === "" || d.estimate == null ? none("—") : esc(fmtH(d.estimate)); break;
      case "logged": { const est = +d.estimate || 0, log = +d.logged || 0; v = log ? esc(est ? `${fmtH(log)} of ${fmtH(est)}` : fmtH(log)) : none("—"); break; }
      case "sprint": { const sp = sprints().find((x) => x.id === d.sprint); v = sp ? esc(sp.name) : none("No sprint"); break; }
      case "project": v = d.project ? esc(projectName(d.project) || d.project) : none("No project"); break;
      case "due": v = d.due ? esc(fmtDate(d.due, { day: "numeric", month: "short", year: "numeric" })) : none("—"); break;
      case "labels": v = (d.labels || []).length ? d.labels.map((l) => `<span class="kb-label-chip kb-label-ro">${esc(l)}</span>`).join("") : none("No labels"); break;
      case "status": v = statusPill(d); break;
      default: return "";
    }
    return `<div class="kb-ro-item" data-ro="${k}"><dt>${esc(FIELD_LABEL[k])}</dt><dd>${v}</dd></div>`;
  }
  // The Pass button (KB-PASS-1) and, under it, the Needs more work button sit in the details column, just above Status, while the ticket is in Ready for Testing (KB-BOARD-5a).
  const needsWorkBtnHTML = () => (!draftIsNew && draft.status === "ready-for-testing" && canWrite()
    ? `<div class="kb-needs-work-bar"><button type="button" class="kb-pass-btn" id="f-pass"><span class="material-symbols-outlined" aria-hidden="true">task_alt</span>Pass</button><button type="button" class="kb-needs-work-btn" id="f-needs-work"><span class="material-symbols-outlined" aria-hidden="true">undo</span>Needs more work</button></div>` : "");
  function sideHTML(fields) {
    const inner = fields.map((k) => (k === "status" ? needsWorkBtnHTML() : "") + fieldHTML(k)).join("");
    if (!isLocked("details")) return `<div class="kb-task-side" id="kb-task-side">${inner}</div>`;
    return `<div class="kb-task-side kb-lockable${isLocked("details") ? " kb-locked" : ""}" id="kb-task-side">
      <div class="kb-ro"><div class="kb-ro-head"><span class="field-label">Details</span>${editBtn("details", "details")}</div><dl class="kb-ro-details" id="f-details-ro">${fields.map(roDetail).join("")}</dl></div>
      <div class="kb-edit-body">${inner}</div></div>`;
  }
  function renderForm() {
    const form = $("#task-form");
    // A new task always starts in Backlog and has nothing to comment on yet.
    const main = draftIsNew ? ["voice", "title", "description", "criteria", "children", "attachments", "links"] : ["title", "reactions", isQuestionReview() ? "questions" : "description", "signoff", "interface", "criteria", "children", "agents", "deps", "links", "attachments", "comments"];
    // Status sits under Type, above the parent and Assignee (a new task has none: it starts in Backlog).
    const side = ["priority", "type"].concat(draftIsNew ? [] : ["status"], ["epic", "assignee", "reporter", "release", "estimate", "logged", "sprint", "project", "due", "labels"]);
    const visible = (k) => k === "voice" || k === "reactions" || k === "children" || k === "criteria" || k === "interface" || k === "agents" || k === "deps" || k === "signoff" || k === "questions" || CORE_FIELDS.some((f) => f.key === k) || fieldOn(k);
    const hidden = OPTIONAL_FIELDS.map((f) => f.key).filter((k) => k !== "flag" && !fieldOn(k) && !(draftIsNew && k === "comments"));
    // On an existing ticket, hidden fields stay editable below; a new task shows only the configured form.
    // "More fields" and the Created line close the left column, so the details column stays pinned beside
    // the ticket right down to its last line (KB-MOD-8).
    form.innerHTML = `
      ${!draftIsNew && needsWork(draft) ? needsWorkHTML(draft, "kb-needs-work-modal") : ""}
      <div class="kb-task-grid${sideCollapsed ? " kb-side-collapsed" : ""}">
        <div class="kb-task-main">${main.filter(visible).map(fieldHTML).join("")}
          ${!draftIsNew && hidden.length ? `<details class="kb-more"><summary>${hidden.length} more field${hidden.length > 1 ? "s" : ""}<span class="kb-more-names">${hidden.map((k) => esc(FIELD_LABEL[k])).join(", ")}</span></summary><div class="kb-more-body">${hidden.map(fieldHTML).join("")}</div></details>` : ""}
          ${draftIsNew ? "" : `<p class="kb-created">Created by ${esc(fullName(draft.reporter))} · ${fmtDate(draft.created, { day: "numeric", month: "short", year: "numeric" })}</p>`}
        </div>
        ${sideHTML(side.filter(visible))}
        <button type="button" class="kb-side-tab" id="kb-side-tab" aria-controls="kb-task-side" aria-expanded="false" title="Show details"><span class="material-symbols-outlined" aria-hidden="true">left_panel_open</span><span>Details</span></button>
      </div>
      <p class="tm-error" id="f-error" hidden></p>
      <div class="form-row kb-form-actions">
        ${draftIsNew || !canWrite() ? "<span></span>" : '<button type="button" class="btn-ghost fa-actions-delete" id="f-delete" aria-label="Delete ticket" title="Delete ticket"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>'}
        <div class="form-actions"><button type="button" class="btn-outline" id="f-cancel">${canWrite() ? "Cancel" : "Close"}</button>${canWrite() ? `<button type="submit" class="btn-primary" id="f-save"${draftIsNew ? "" : " disabled"}>${draftIsNew ? CREATE_CTA[draft.type] || CREATE_CTA.task : "Save"}</button>` : ""}</div>
      </div>`;
    bindForm();
    mountQuestions();
    syncRoClamp();
    drawVoiceReview();
  }
  function bindForm() {
    const form = $("#task-form");
    bindAgents(form);
    bindView(form);
    $$(".kb-type-toggle .type-opt", form).forEach((b) => b.addEventListener("click", () => {
      draft.type = b.dataset.type;
      syncCreateCta();
      $$(".kb-type-toggle .type-opt", form).forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-checked", String(x === b)); });
      const pe = $('[data-field="epic"]', form);
      if (pe) pe.hidden = draft.type === "epic";
      if (draft.type === "epic") draft.epic = "";
      refreshChildren();
    }));
    const st = $("#f-status");
    if (st) st.addEventListener("change", () => {
      const note = $("#f-status-note");
      note.hidden = true; // no automatic tester: set the assignee yourself
    });
    const est = $("#f-estimate"), lg = $("#f-logged");
    const syncLog = () => {
      const bar = $("#f-logbar"); if (!bar) return;
      const e = (est ? parseDur(est.value, est.dataset.unit) : +draft.estimate) || 0, l = parseDur(lg.value) || 0;
      bar.classList.toggle("over", e && l > e);
      bar.firstElementChild.style.width = (e ? Math.min(100, (l / e) * 100) : 0) + "%";
      $("#f-logtext").textContent = e ? `${fmtH(l)} of ${fmtH(e)} · ${fmtH(Math.max(e - l, 0))} remaining` : "No estimate";
    };
    if (lg) lg.addEventListener("input", syncLog);
    if (est) est.addEventListener("input", syncLog);
    // Minutes ↔ hours: the amount stays the same, only how it is shown changes (90 min → 1.5 h).
    $$("#f-estimate-unit .type-opt").forEach((b) => b.addEventListener("click", () => {
      const to = b.dataset.unit, from = est.dataset.unit;
      if (to === from) return;
      const p = parseDur(est.value, from);
      if (p != null && !Number.isNaN(p)) est.value = fmtUnit(p, to);
      est.dataset.unit = to;
      est.placeholder = to === "m" ? "e.g. 20" : "e.g. 1.5";
      $$("#f-estimate-unit .type-opt").forEach((x) => { const on = x === b; x.classList.toggle("active", on); x.setAttribute("aria-checked", String(on)); });
      syncLog();
    }));
    const li = $("#f-label-input");
    if (li) li.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== ",") return;
      e.preventDefault();
      const v = li.value.trim().toLowerCase().replace(/\s+/g, "-");
      if (v && !draft.labels.includes(v)) draft.labels.push(v);
      li.value = ""; $("#f-labels").innerHTML = labelsHTML();
    });
    // The form element outlives every open, so bind this delegated handler once: a handler per open ran N times on the Nth open.
    if (!form._rmBound) form.addEventListener("click", (e) => {
      const rl = e.target.closest("[data-rm-label]");
      if (rl) { draft.labels = draft.labels.filter((x) => x !== rl.dataset.rmLabel); $("#f-labels").innerHTML = labelsHTML(); }
      const rk = e.target.closest("[data-rm-link]");
      if (rk) { draft.links.splice(+rk.dataset.rmLink, 1); $("#f-links").innerHTML = linksHTML(); }
      const re = e.target.closest("[data-react]");
      if (re) { reactPressed(re); return; }
      const cm = e.target.closest("[data-comment-menu]");
      if (cm) {
        const menu = cm.nextElementSibling, open = menu.hidden;
        $$(".kb-comment-menu", form).forEach((m) => { m.hidden = true; });
        $$("[data-comment-menu]", form).forEach((b) => b.setAttribute("aria-expanded", "false"));
        menu.hidden = !open; cm.setAttribute("aria-expanded", String(open));
        return;
      }
      if (e.target.closest("[data-comment-edit], [data-comment-delete]")) $$(".kb-comment-menu", form).forEach((m) => { m.hidden = true; });
      const ce = e.target.closest("[data-comment-edit], [data-comment-fix]");
      if (ce) { editingComment = ce.dataset.commentEdit || ce.dataset.commentFix; redrawComments(); return; }
      const cd = e.target.closest("[data-comment-delete]");
      if (cd) { deleteCommentFlow(cd.dataset.commentDelete); return; }
      if (e.target.closest("[data-comment-cancel]")) { editingComment = ""; redrawComments(); return; }
      if (e.target.closest("[data-comment-save]")) { saveCommentEdit(); return; }
      $$(".kb-comment-menu", form).forEach((m) => { m.hidden = true; });
      const ra = e.target.closest("[data-rm-att]");
      if (ra) { draft.attachments.splice(+ra.dataset.rmAtt, 1); $("#f-attachments").innerHTML = attachmentsHTML(); }
    });
    form._rmBound = true;
    bindPicker("f-link-key", {
      candidates: () => knownTasks().filter((t) => t.key !== draft.key && !draft.links.some((l) => l.key === t.key)),
      // An Agent Board ticket id, pasted whole, links across boards (blocks / is blocked by).
      extra: (q) => (isAgentId(q) && !draft.links.some((l) => l.key === q.trim()) ? [{ key: q.trim(), title: "Agent Board ticket", type: "task", status: "backlog", agent: true }] : []),
      onPick: (t) => {
        const type = $("#f-link-type").value;
        if (t.agent && !CROSS_LINK_TYPES.includes(type)) { toast("An Agent Board ticket can only be linked as <b>blocks</b> or <b>is blocked by</b>"); return; }
        draft.links.push({ type, key: t.key });
        $("#f-links").innerHTML = linksHTML();
        toast(`Linked: ${esc(type)} <b>${esc(t.key)}</b>`);
      },
    });
    // Attachments upload to Storage straight away and are saved with the ticket.
    const ff = $("#f-file");
    if (ff) ff.addEventListener("change", () => {
      const files = Array.from(ff.files);
      ff.value = "";
      for (const f of files) {
        // The browser leaves the type empty for some files (.mov on Windows,
        // .xlsx on some machines); read it off the extension so Storage
        // accepts it, and refuse what Storage would refuse before uploading.
        let contentType = attachmentContentType(f);
        if (contentType === "application/x-zip-compressed") contentType = "application/zip";
        if (f.size > MAX_ATTACHMENT_BYTES) { toast(`<b>${esc(f.name)}</b> is over 100 MB`); continue; }
        if (!f.size) { toast(`<b>${esc(f.name)}</b> is empty`); continue; }
        if (!isAllowedAttachmentType(contentType)) { toast(`<b>${esc(f.name)}</b> can't be attached. Attach a video, PDF, Office document, image, text file or zip.`); continue; }
        const a = { name: f.name, size: f.size, contentType, uploading: true };
        draft.attachments.push(a);
        const d = draft;
        store.upload(d.key || "new", f, f.name, contentType).then((r) => { Object.assign(a, r); delete a.uploading; })
          .catch(() => { d.attachments = d.attachments.filter((x) => x !== a); toast(`<b>${esc(f.name)}</b> couldn't be uploaded`); })
          .finally(() => { const el = $("#f-attachments"); if (el && draft === d) el.innerHTML = attachmentsHTML(); });
      }
      $("#f-attachments").innerHTML = attachmentsHTML();
    });
    const ca = $("#f-comment-add");
    if (ca) ca.addEventListener("click", () => { addCommentPressed(); });
    const loaded = draft, asDrawn = formState();
    bindEditors().finally(() => watchChanges(draft === loaded ? asDrawn : ""));
    bindVoice();
    bindChildren(form);
    bindCriteria(form);
    $("#f-cancel").addEventListener("click", closeTask);
    const pb = $("#f-pass");
    if (pb) pb.addEventListener("click", () => { const k = draft && draft.key; if (!k) return; closeTask(); passTicket(k); });
    const nwb = $("#f-needs-work");
    if (nwb) nwb.addEventListener("click", () => { const k = draft && draft.key; if (!k) return; closeTask(); sendBackNeedsWork(k); });
    const del = $("#f-delete");
    if (del) del.addEventListener("click", async () => {
      const key = draft.key;
      if (!(await ctx.confirm(`Delete ${key}? This can't be undone.${draft.type === "epic" ? " Its tickets stay, without a parent epic." : ""}`, { title: "Delete ticket", okLabel: "Delete", danger: true }))) return;
      if (!draft || draft.key !== key) return;
      // Open, and marked as going, until the server has deleted it; then it closes and leaves the board.
      const panel = del.closest(".modal-panel"), mark = (on) => { del.disabled = on; del.setAttribute("aria-busy", String(on)); if (panel) panel.classList.toggle("is-deleting", on); };
      mark(true); toast(`Deleting <b>${esc(key)}</b>…`);
      try {
        await store.deleteTask(key);
        mark(false);
        if (draft && draft.key === key) { returnTo = null; closeTask(); }
        toast(`<b>${esc(key)}</b> deleted`);
      } catch (e) { mark(false); failDelete(e, key); }
    });
    // Viewers see everything and change nothing.
    if (!canWrite()) {
      $$("input, select, textarea, .type-opt, .kb-mic, .kb-record-btn, .kb-agent-link, #f-comment-add, .kb-child-actions, .kb-attach-btn, [data-rm-label], [data-rm-link], [data-unlink-child]", form).forEach((el) => { el.disabled = true; if (el.matches(".kb-child-actions, .kb-attach-btn, .kb-mic, .kb-record-btn, .kb-agent-link, #f-comment-add, [data-rm-label], [data-rm-link], [data-unlink-child]")) el.hidden = true; });
      const cw = $('[data-field="comments"] .kb-ed-wrap', form); if (cw) cw.hidden = true;
    }
    form.onsubmit = (e) => { e.preventDefault(); if (canWrite()) submitTask(); };
  }

  // ── Voice capture + agent fill ──────────────────────────────────────────
  // One Record button on a new task: Web Speech dictation, then the "agent"
  // turns the transcript into title, description, priority, type, assignee,
  // release, estimate, due date and labels. Front-end only, so the agent here
  // is a local stand-in; the real console would hand the transcript to Claude.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  // A start still waiting on the microphone; stopRecorder() cancels it, and
  // a second start while it waits is ignored (one recording at a time).
  let recStarting = null;
  function stopRecorder(abort) {
    recStarting = null;
    if (!rec) return;
    const r = rec; rec = null;
    r.wanted = false;
    clearInterval(r.timer);
    try { abort ? r.inst.abort() : r.inst.stop(); } catch { /* already stopped */ }
    if (!abort && r.onDone) setTimeout(() => r.onDone(r.text()), 250);
    if (r.onState) r.onState("idle");
  }
  // Android Chrome in continuous mode reports every in-progress guess as a
  // final, each the whole utterance so far — "add add a new add a new Epic…"
  // (21 Oct 2026). So Android records one utterance per session, restarted
  // when it ends, and dictation-results.js folds any cumulative finals that
  // still arrive (the same reader as the console's other mics in app.js).
  // The microphone is asked for once (15 Nov 2026: "it keeps asking for
  // permission over and over again"). Every start used to probe with
  // getUserMedia, and Safari (iPad) and a Chrome "allow this time" grant ask
  // again for each probe, on top of the recogniser's own prompt. Once access
  // has been given, in this visit or remembered by this browser (kb-mic-granted,
  // or the Permissions API saying "granted"), the recogniser starts directly.
  // If that is refused after all, the grant is forgotten and the start is
  // retried once through the probe, so a real prompt or error still shows.
  const MIC_KEY = "kb-mic-granted";
  let micGranted = false;
  try { micGranted = localStorage.getItem(MIC_KEY) === "1"; } catch { /* storage blocked */ }
  function rememberMic(on) {
    micGranted = on;
    try { if (on) localStorage.setItem(MIC_KEY, "1"); else localStorage.removeItem(MIC_KEY); } catch { /* storage blocked */ }
  }
  async function micAlreadyGranted() {
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const st = await navigator.permissions.query({ name: "microphone" });
        if (st && st.state === "granted") { rememberMic(true); return true; }
        if (st && st.state === "denied") { rememberMic(false); return false; }
      }
    } catch { /* "microphone" isn't a queryable name in this browser */ }
    return micGranted;
  }
  async function startRecorder({ onLive, onDone, onState, onError }, { forceProbe = false } = {}) {
    if (!SR) { onError("Voice capture isn't supported in this browser. Try Chrome, Edge or Safari, or type the description."); return; }
    if (recStarting || rec) return;
    const starting = recStarting = {};
    const skipProbe = !forceProbe && (await micAlreadyGranted());
    if (recStarting !== starting) return; // stopped or closed while checking
    if (!skipProbe) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        rememberMic(true);
      } catch (e) {
        if (recStarting !== starting) return;
        recStarting = null;
        if (e && e.name === "NotAllowedError") rememberMic(false);
        onError(e && e.name === "NotAllowedError" ? "Microphone access is blocked. Allow it in the browser's site settings and try again."
          : e && e.name === "NotFoundError" ? "No microphone found on this device." : "The microphone couldn't be started.");
        return;
      }
      // Android needs a moment to release the probe's hold on the mic, or the
      // recogniser shows as listening but never transcribes a word.
      if (isAndroidDevice()) await new Promise((ok) => setTimeout(ok, 250));
    }
    if (recStarting !== starting) return; // stopped or closed while waiting
    recStarting = null;
    // Committed segments, one per final (a cumulative final replaces the
    // segment before it), plus this session's words not yet finalized.
    const segs = [];
    let interim = "";
    const reader = createResultReader();
    const commit = (f) => { if (f.replaces && segs.length) segs[segs.length - 1] = f.text; else segs.push(f.text); };
    const r = { wanted: true, onDone, onState, started: Date.now(), text: () => [...segs, interim].join(" ").replace(/\s+/g, " ").trim() };
    const make = () => {
      const inst = new SR();
      inst.lang = "en-GB"; inst.continuous = useContinuousMode(); inst.interimResults = true;
      reader.reset();
      inst.onresult = (e) => {
        if (r.inst !== inst) return; // a replaced session's late events
        const out = reader.read(e);
        out.finals.forEach(commit);
        interim = out.interim;
        onLive(r.text());
      };
      inst.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") return;
        r.wanted = false;
        if (e.error === "not-allowed") rememberMic(false);
        // Started without the probe on a remembered grant that no longer
        // holds: ask properly once instead of showing "blocked".
        if (e.error === "not-allowed" && skipProbe && rec === r && !r.text()) {
          stopRecorder(true);
          startRecorder({ onLive, onDone, onState, onError }, { forceProbe: true });
          return;
        }
        onError(e.error === "not-allowed" ? "Microphone access is blocked. Allow it in the browser's site settings and try again."
          : e.error === "network" ? "Voice capture needs a network connection." : e.error === "audio-capture" ? "No microphone found on this device." : "Voice capture stopped unexpectedly. Try again.");
        stopRecorder(true);
      };
      // Browsers end a session on silence (Android after every utterance);
      // keep what was shown and keep listening until Stop, restarting the
      // same instance at once (the shortest gap between utterances), or a
      // new one if it won't start again.
      inst.onend = () => {
        if (r.inst !== inst) return;
        const settled = reader.settle(interim);
        interim = "";
        if (settled) commit(settled);
        if (rec !== r || !r.wanted) return;
        reader.reset();
        inst.continuous = useContinuousMode();
        try { inst.start(); } catch {
          try { r.inst = make(); r.inst.start(); } catch { stopRecorder(false); }
        }
      };
      return inst;
    };
    r.inst = make();
    rec = r;
    try { r.inst.start(); } catch { onError("Voice capture couldn't start. Try again."); rec = null; return; }
    onState("recording");
    r.timer = setInterval(() => onState("recording"), 1000);
  }

  function bindVoice() {
    const btn = $("#f-record");
    if (btn) {
      const label = $("#f-record-label"), sub = $("#f-record-sub"), live = $("#f-voice-live"), err = $("#f-voice-error");
      const setState = (st) => {
        btn.classList.toggle("recording", st === "recording");
        btn.classList.toggle("working", st === "working");
        btn.setAttribute("aria-pressed", String(st === "recording"));
        if (st === "recording") {
          const secs = rec ? Math.floor((Date.now() - rec.started) / 1000) : 0;
          label.textContent = "Stop recording"; sub.textContent = `Listening · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
        } else if (st === "working") { label.textContent = "Writing the ticket…"; sub.textContent = "Agent"; }
        else { label.textContent = draft && draft.title ? "Record again" : "Record task"; sub.textContent = draft && draft.title ? "Replaces the details below" : "Say what needs doing"; }
      };
      btn.addEventListener("click", () => {
        if (btn.classList.contains("working") || recStarting) return;
        if (rec) { stopRecorder(false); return; }
        err.classList.remove("on");
        live.hidden = false; live.textContent = "";
        live.classList.add("placeholder"); live.textContent = "Listening…";
        startRecorder({
          onLive: (t) => { live.classList.remove("placeholder"); live.textContent = t; },
          onState: setState,
          onError: (m) => { err.textContent = m; err.classList.add("on"); live.hidden = true; setState("idle"); },
          onDone: (t) => {
            if (!t) { live.hidden = true; err.textContent = "Nothing was heard. Try again, closer to the microphone."; err.classList.add("on"); setState("idle"); return; }
            runAgent(t, setState);
          },
        });
      });
    }
    const fill = $("#f-agent-fill");
    if (fill) fill.addEventListener("click", () => {
      const t = descQ ? KBEditor.getText(descQ) : "";
      if (!t.trim()) { if (descQ) descQ.focus(); return; }
      runAgent(t, () => {});
    });
    bindMic("f-desc-mic", "f-description", "f-desc-mic-error");
    bindMic("f-comment-mic", "f-comment", "f-comment-mic-error");
  }

  // A round mic inside a text box: dictates into that box, and shows a stop
  // icon while it is listening. One recording at a time across the modal.
  let activeMic = null;
  // Each mic run's number: words heard after a run was halted (typed over,
  // comment added) are dropped instead of rewriting the box.
  let micRun = 0;
  function haltMic() { micRun++; stopRecorder(true); }
  // Rich editors for the description and the comment box (js/editor.js).
  let descQ = null, commentQ = null, descInitial = "";
  const staff = () => people().map((u) => ({ id: u.id, first: u.first, full: u.full, color: u.color, photo: photoOf(u.id) }));
  // Screenshots and recordings go to Storage under the ticket's key.
  const uploadFor = () => { const d = draft; return (blob, name) => store.upload(d && d.key ? d.key : "new", blob, name).then((r) => r.url); };
  async function bindEditors() {
    descQ = commentQ = null;
    const d = $("#f-description"), c = $("#f-comment");
    // Quill downloads the first time a modal opens (js/quill-loader.js).
    try { await KBEditor.ready(); } catch (e) { toast("The editor couldn't load. Check your connection and reopen the ticket."); return; }
    // The modal may have been closed or re-rendered while Quill loaded.
    if ((d && !d.isConnected) || (c && !c.isConnected)) return;
    if (d) {
      descQ = KBEditor.create(d, { users: staff(), upload: uploadFor(), placeholder: "Context, steps to reproduce, acceptance criteria. Type @ to mention someone; paste a screenshot straight in.", onNotice: toast, onMention: (u) => toast(`<b>${esc(u.full)}</b> will be notified when you save`) });
      KBEditor.setHtml(descQ, draft.description || "");
      descInitial = KBEditor.getHtml(descQ);
    }
    if (c) {
      commentQ = KBEditor.create(c, { compact: true, users: staff(), upload: uploadFor(), placeholder: "Add a comment, @mention someone, or tap the mic and talk", onNotice: toast, onMention: (u) => toast(`<b>${esc(u.full)}</b> will be notified when you add the comment`) });
    }
    // Viewers see everything and change nothing.
    if (!canWrite()) [descQ, commentQ].forEach((q) => { if (q) q.enable(false); });
  }
  // A comment is saved as soon as it's added (it doesn't wait for Save).
  function addCommentFromEditor() {
    if (!commentQ || !draft || draftIsNew) return false;
    // Still dictating into the box: keep what it shows, stop listening first.
    if (activeMic && activeMic.id === "f-comment-mic" && (rec || recStarting)) haltMic();
    const html = KBEditor.getHtml(commentQ);
    if (!html) return false;
    const mentioned = KBEditor.mentionsIn(html).filter((id) => id !== state.me);
    const who = mentioned.map(fullName);
    const spoken = !!(voice && voice.dictated);
    const pending = { author: state.me, at: new Date().toISOString(), html, text: KBEditor.toText(html), voice: spoken };
    draft.comments = [...(draft.comments || []), pending];
    voice = null; drawVoiceReview();
    redrawComments();
    commentQ.setContents([]);
    store.addComment(draft.key, { html, text: pending.text, via: spoken ? "voice" : "" }).catch(fail);
    toast(who.length ? `Comment added · ${esc(who.join(", "))} notified` : "Comment added");
    return true;
  }
  // Add comment pressed: while the box is still being dictated into, the names said are tagged first
  // (a moment, never more than the request's own limit), so the people named are notified by this comment.
  async function addCommentPressed() {
    const q = commentQ, d = draft;
    if (activeMic && activeMic.id === "f-comment-mic" && (rec || recStarting)) haltMic();
    if (voiceRange) { const r = voiceRange; voiceRange = null; await tagDictation(r.q, r.start).catch(() => {}); }
    else if (voice && voice.busy && voice.done) await voice.done.catch(() => {});
    if (draft !== d || commentQ !== q) return;
    addCommentFromEditor();
  }
  // ── Voice comments: spoken names become @mentions (KB-VOICE-1) ───────────
  // When dictation into the comment box stops, the words heard go to the server, which matches them against
  // the staff list and the staff pronunciation list (only the server holds that one) and says which names
  // are certain. Those become @mention chips, exactly as if typed; a name it is not sure of stays as the
  // words heard, with the closest people offered beside the box. If the server doesn't answer, the page
  // matches against the names it shows (no pronunciations). Nothing is posted: the text stays in the box
  // to be checked and corrected, and the posted comment can be edited by its author.
  let voice = null;       // { dictated, busy, done, tagged: [name], unsure: [{ text, candidates: [{ id, name }] }] }
  let voiceRange = null;  // where the current dictation began in the comment box
  const VOICE_TIMEOUT_MS = 5000;
  async function serverSegments(text) {
    const user = ctx.auth && ctx.auth.currentUser;
    if (!user) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), VOICE_TIMEOUT_MS);
    try {
      const res = await fetch("/mcp/kanban/voice-mentions", { method: "POST", signal: ctl.signal, headers: { "Content-Type": "application/json", "X-Firebase-ID-Token": await user.getIdToken() }, body: JSON.stringify({ text }) });
      if (!res.ok) return null;
      const out = await res.json();
      return out && Array.isArray(out.segments) ? out.segments : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
  // Only people the board lists are tagged, by the name it shows, and never the speaker.
  function cleanSegments(segs, heard) {
    const known = (id) => { const u = id && id !== "none" ? peopleById.get(canonicalEmail(id)) : null; return u && canonicalEmail(u.id) !== canonicalEmail(me) ? u : null; };
    const out = [];
    for (const sg of segs || []) {
      if (!sg || typeof sg !== "object") continue;
      if (sg.t === "mention") { const u = known(sg.id); out.push(u ? { t: "mention", id: u.id, name: u.full || u.first, said: String(sg.said || "") } : { t: "text", text: String(sg.said || "") }); }
      else if (sg.t === "unsure") { const c = (sg.candidates || []).map((x) => known(x && x.id)).filter(Boolean).slice(0, 3).map((u) => ({ id: u.id, name: u.full || u.first })); out.push(c.length ? { t: "unsure", text: String(sg.text || ""), candidates: c } : { t: "text", text: String(sg.text || "") }); }
      else out.push({ t: "text", text: String(sg.text || "") });
    }
    // The segments must spell what was heard, or nothing is changed.
    return out.map((x) => (x.t === "mention" ? x.said : x.text)).join("") === heard ? out : null;
  }
  async function tagDictation(q, start) {
    if (!q || q !== commentQ) return;
    const heard = q.getText(start, Math.max(0, q.getLength() - 1 - start));
    if (!heard.trim()) return;
    people();
    const state0 = voice = { dictated: true, busy: true, tagged: (voice && voice.tagged) || [], unsure: (voice && voice.unsure) || [] };
    drawVoiceReview();
    state0.done = (async () => {
      const local = () => matchSpokenNames(heard, people().filter((u) => canonicalEmail(u.id) !== canonicalEmail(me)).map((u) => ({ id: u.id, name: u.full, first: u.first })));
      const segs = cleanSegments(await serverSegments(heard), heard) || cleanSegments(local(), heard) || [];
      state0.busy = false;
      if (voice !== state0) return;
      // Typed over while the names were being matched: the text is the person's now, and is left as it is.
      if (q !== commentQ || q.getText(start, heard.length) !== heard) { drawVoiceReview(); return; }
      if (segs.some((x) => x.t === "mention")) {
        q.deleteText(start, heard.length, "user");
        let at = start;
        for (const x of segs) {
          if (x.t === "mention") { q.insertEmbed(at, "mention", { id: x.id, name: x.name }, "user"); at += 1; if (!state0.tagged.includes(x.name)) state0.tagged.push(x.name); }
          else { q.insertText(at, x.text, "user"); at += x.text.length; }
        }
        q.setSelection(q.getLength() - 1, 0, "silent");
      }
      for (const x of segs) if (x.t === "unsure" && !state0.unsure.some((u) => u.text === x.text)) state0.unsure.push({ text: x.text, candidates: x.candidates });
      edStale();
      drawVoiceReview();
    })();
    return state0.done;
  }
  // Where `needle` sits in an editor's document (a chip counts as one place, which getText() leaves out).
  function findInEditor(q, needle) {
    let at = 0;
    for (const op of q.getContents().ops || []) {
      if (typeof op.insert !== "string") { at += 1; continue; }
      const i = op.insert.indexOf(needle);
      if (i >= 0) return at + i;
      at += op.insert.length;
    }
    return -1;
  }
  function drawVoiceReview() {
    const el = $("#f-comment-review");
    if (!el) return;
    if (!voice || !voice.dictated) { el.hidden = true; el.innerHTML = ""; return; }
    const unsure = voice.unsure.map((u, i) => `<span class="kb-voice-unsure" data-voice-unsure="${i}"><span class="kb-voice-heard">“${esc(u.text)}”</span>${u.candidates.map((c) => `<button type="button" class="kb-voice-pick" data-voice-pick="${i}" data-voice-id="${esc(c.id)}">Tag ${esc(c.name)}</button>`).join("")}<button type="button" class="icon-btn kb-voice-skip" data-voice-skip="${i}" title="Leave as written" aria-label="Leave ${esc(u.text)} as written">&times;</button></span>`).join("");
    el.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">mic</span><span class="kb-voice-review-text" id="f-comment-review-text">${voice.busy ? "Checking the names you said…" : `Added by voice. Check the words before you add the comment${voice.tagged.length ? ` · tagged ${esc(voice.tagged.join(", "))}` : ""}.`}</span>${unsure}`;
    el.hidden = false;
  }
  function pickVoiceName(i, id) {
    const u = voice && voice.unsure[i];
    if (!u || !commentQ) return;
    const person = id ? peopleById.get(canonicalEmail(id)) : null;
    if (person) {
      const at = findInEditor(commentQ, u.text);
      if (at >= 0) {
        commentQ.deleteText(at, u.text.length, "user");
        commentQ.insertEmbed(at, "mention", { id: person.id, name: person.full || person.first }, "user");
        if (!voice.tagged.includes(person.full || person.first)) voice.tagged.push(person.full || person.first);
        toast(`<b>${esc(person.full || person.first)}</b> will be notified when you add the comment`);
      }
    }
    voice.unsure.splice(i, 1);
    edStale();
    drawVoiceReview();
  }
  // A code block's Copy button (KB-MOD-3): the block's whole text, line breaks kept; the button says it worked.
  async function copyCodeBlock(btn) {
    const pre = btn.closest(".kb-code") && btn.closest(".kb-code").querySelector("pre");
    if (!pre) return;
    if (await copyText(KBEditor.codeText(pre))) {
      toast("Copied");
      btn.classList.add("on");
      const lbl = btn.querySelector(".kb-code-copy-label");
      if (lbl) lbl.textContent = "Copied";
      clearTimeout(btn._copiedTimer);
      btn._copiedTimer = setTimeout(() => { btn.classList.remove("on"); if (lbl) lbl.textContent = "Copy"; }, 1600);
    } else toast("Couldn't copy. Select the text and copy it instead.");
  }
  // The reading view's own controls: edit icons, "Show more", the Comments / History tabs, the names offered after dictation.
  function bindView(form) {
    if (form._viewBound) return;
    form._viewBound = true;
    form.addEventListener("click", (e) => {
      const ed = e.target.closest("[data-kb-edit]");
      if (ed) { e.preventDefault(); unlockField(ed.dataset.kbEdit, true); return; }
      const code = e.target.closest("[data-copy-code]");
      if (code) { e.preventDefault(); copyCodeBlock(code); return; }
      const more = e.target.closest("[data-ro-more]");
      if (more) {
        const box = $("#" + more.dataset.roMore), open = more.getAttribute("aria-expanded") !== "true";
        if (box) box.classList.toggle("kb-ro-clamp", !open);
        more.setAttribute("aria-expanded", String(open)); more.textContent = open ? "Show less" : "Show more";
        return;
      }
      const tab = e.target.closest("[data-thread-tab]");
      if (tab) { setThreadTab(tab.dataset.threadTab); return; }
      const pick = e.target.closest("[data-voice-pick]");
      if (pick) { pickVoiceName(+pick.dataset.voicePick, pick.dataset.voiceId); return; }
      const skip = e.target.closest("[data-voice-skip]");
      if (skip) pickVoiceName(+skip.dataset.voiceSkip, "");
    });
    form.addEventListener("keydown", (e) => {
      const tab = e.target.closest && e.target.closest("[data-thread-tab]");
      if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      setThreadTab(e.key === "Home" ? "comments" : e.key === "End" ? "history" : tab.dataset.threadTab === "comments" ? "history" : "comments", true);
    });
    // A picture that arrives late makes a description taller: look again whether it needs "Show more".
    form.addEventListener("load", (e) => { if (e.target.closest && e.target.closest("#f-description-ro")) syncRoClamp(); }, true);
  }
  // A text box the mic dictates into: a Quill editor or a plain field.
  function dictationTarget(id) {
    const q = id === "f-description" ? descQ : id === "f-comment" ? commentQ : null;
    if (q) {
      let start = 0;
      return {
        begin() { start = Math.max(0, q.getLength() - 1); if (start && !/\s$/.test(q.getText(start - 1, 1))) { q.insertText(start, " ", "user"); start++; } return start; },
        live(t) {
          const said = start ? t : t.charAt(0).toUpperCase() + t.slice(1);
          // A caret the person put at the end stays at the end: rewriting the
          // words pulled it back to where dictation began, so what they typed
          // next landed in the middle of the dictated text.
          const sel = q.getSelection(), atEnd = sel && sel.length === 0 && sel.index >= q.getLength() - 1;
          q.deleteText(start, q.getLength() - 1 - start, "user"); q.insertText(start, said, "user");
          if (atEnd) q.setSelection(q.getLength() - 1, 0, "silent");
        },
      };
    }
    const ta = $("#" + id);
    let base = "";
    return {
      begin() { base = ta.value.trim(); },
      live(t) { const said = base ? t : t.charAt(0).toUpperCase() + t.slice(1); ta.value = (base ? base + " " : "") + said; ta.dispatchEvent(new Event("input")); },
    };
  }
  function bindMic(btnId, taId, errId) {
    const mic = $("#" + btnId);
    if (!mic) return;
    const show = (on) => {
      mic.classList.toggle("listening", on);
      mic.setAttribute("aria-pressed", String(on));
      mic.title = on ? "Stop recording" : "Dictate";
      mic.firstElementChild.textContent = on ? "stop" : "mic";
    };
    // Typing in the box while it listens (15 Nov 2026: "I need to be able to
    // edit a comment using the text entry once I've done a verbal entry")
    // stops the dictation and keeps the text as it is, so the edit sticks:
    // before, the next words heard rewrote everything dictated so far,
    // including the person's corrections.
    const box = $("#" + taId);
    const typed = (e) => {
      if (e.type === "keydown" && (e.ctrlKey || e.metaKey || e.altKey || !e.key || !(e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter"))) return;
      if (activeMic === mic && (rec || recStarting)) {
        haltMic();
        // The comment was begun by voice and finished by hand: it is still shown for checking, and the
        // typed text is left exactly as typed (no names are tagged in it afterwards).
        if (btnId === "f-comment-mic") { voiceRange = null; if (!voice) voice = { dictated: true, busy: false, tagged: [], unsure: [] }; drawVoiceReview(); }
      }
      else if (!rec && !recStarting) micRun++; // a late result from a run already stopped writes nothing over the edit
    };
    if (box) ["beforeinput", "keydown", "paste", "drop"].forEach((t) => box.addEventListener(t, typed, true));
    mic.addEventListener("click", () => {
      if (recStarting) return; // still waiting on the microphone
      const target = dictationTarget(taId), err = $("#" + errId);
      if (rec) {
        const wasMe = activeMic === mic;
        stopRecorder(false);
        if (wasMe) return;
      }
      if (err) err.classList.remove("on");
      const began = target.begin();
      // The comment box remembers where this dictation began: the names said in it are tagged when it stops.
      const tags = btnId === "f-comment-mic" && commentQ && typeof began === "number" ? { q: commentQ, start: began } : null;
      voiceRange = tags;
      activeMic = mic;
      const run = ++micRun;
      startRecorder({
        onLive: (t) => { if (run === micRun) target.live(t); },
        onState: (st) => { const on = st === "recording"; show(on); if (on) activeMic = mic; else if (activeMic === mic) activeMic = null; },
        onError: (m) => { if (err) { err.textContent = m; err.classList.add("on"); } show(false); },
        onDone: () => { if (tags && run === micRun && voiceRange === tags) { voiceRange = null; tagDictation(tags.q, tags.start).catch(() => {}); } },
      });
    });
  }

  // KB-MOD-2: the transcript goes to Claude through the console's
  // /mcp/kanban/agent-fill endpoint (functions/kanban.js); when that isn't
  // configured or doesn't answer, the local stand-in fills the ticket instead.
  function agentContext() {
    return {
      users: people().map((u) => ({ id: u.id, first: u.first, full: u.full })),
      epics: epics().map((e) => ({ key: e.key, title: e.title })),
      releases: releases().map((r) => ({ id: r.id, name: r.name, version: r.version, released: r.released })),
      currentRelease: state.settings.currentRelease,
      sprints: sprints().map((s) => ({ id: s.id, name: s.name, start: s.start || "", end: s.end || "" })),
      labels: allLabels(),
      today: isoDay(today()),
      // Who is talking, so "for me" / "I need to" lands on them.
      me: canonicalEmail(me),
    };
  }
  async function claudeDraft(transcript, c) {
    const user = ctx.auth.currentUser;
    if (!user) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch("/mcp/kanban/agent-fill", {
        method: "POST", signal: ctl.signal,
        headers: { "Content-Type": "application/json", "X-Firebase-ID-Token": await user.getIdToken() },
        body: JSON.stringify({ transcript, context: c }),
      });
      if (!res.ok) return null;
      const out = await res.json();
      return out && out.draft ? out.draft : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
  async function runAgent(transcript, setState) {
    setState("working");
    const form = $("#task-form");
    form.classList.add("kb-agent-working");
    const c = agentContext();
    const fromClaude = await claudeDraft(transcript, c);
    {
      form.classList.remove("kb-agent-working");
      if (!draft) return;
      const out = Object.assign({ labels: [] }, fromClaude || agentDraft(transcript, { ...c, today: today() }));
      if (!Array.isArray(out.labels)) out.labels = [];
      if (out.description && !KBEditor.looksLikeHtml(out.description)) out.description = String(out.description);
      const filled = [];
      const put = (id, field, v) => { const el = $("#" + id); if (el && v != null && v !== "") { el.value = v; filled.push(field); } };
      put("f-title", "title", out.title);
      if (descQ && out.description) { KBEditor.setHtml(descQ, out.description); filled.push("description"); }
      put("f-priority", "priority", out.priority);
      put("f-assignee", "assignee", out.assignee);
      put("f-release", "release", out.release);
      put("f-estimate", "estimate", out.estimate != null ? fmtH(out.estimate) : "");
      put("f-due", "due", out.due);
      put("f-sprint", "sprint", out.sprint);
      put("f-epic", "epic", out.epic);
      if (out.flagged && !draft.flagged) { draft.flagged = true; syncModalFlag(); filled.push("flag"); }
      if (out.type) {
        draft.type = out.type; filled.push("type"); syncCreateCta();
        const pe = $('[data-field="epic"]', form); if (pe) pe.hidden = out.type === "epic";
        $$(".kb-type-toggle .type-opt", form).forEach((x) => { const on = x.dataset.type === out.type; x.classList.toggle("active", on); x.setAttribute("aria-checked", String(on)); });
      }
      if (out.labels.length && $("#f-labels")) { draft.labels = Array.from(new Set([...(draft.labels || []), ...out.labels])); $("#f-labels").innerHTML = labelsHTML(); filled.push("labels"); }
      draft.title = out.title;
      $$(".kb-agent-filled", form).forEach((x) => x.classList.remove("kb-agent-filled"));
      filled.forEach((k) => { const f = $(`[data-field="${k}"]`, form); if (f) f.classList.add("kb-agent-filled"); });
      const live = $("#f-voice-live"); if (live) live.hidden = true;
      setState("idle");
      const est = $("#f-estimate"); if (est) est.dispatchEvent(new Event("input"));
      toast(`Agent filled in ${filled.length} field${filled.length === 1 ? "" : "s"}. Check them before creating`);
    }
  }

  // Child tickets from inside an epic. Adding one saves the epic first (a new
  // epic needs its key to exist), opens the child with the epic as its
  // parent, and comes back to the epic when the child is created or cancelled.
  // Searchable ticket picker: type a number (12, PH-12) or any words from a
  // ticket's title or description. Shows the best 50 matches, so it stays
  // quick however many tickets there are; arrow keys + Enter, or click.
  // KB-TASK-6: ranks what the page holds at once, then asks the server
  // (one indexed query on searchTokens) and re-ranks with what comes back.
  const textCache = new Map();
  const descText = (t) => {
    const k = t.key + ":" + (t.descriptionText || "").length;
    if (!textCache.has(k)) textCache.set(k, fold(t.descriptionText || ""));
    return textCache.get(k);
  };
  function pickerHTML(id, placeholder) {
    return `<div class="kb-picker" id="${id}"><span class="material-symbols-outlined" aria-hidden="true">search</span><input type="search" class="kb-picker-input" placeholder="${esc(placeholder)}" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="${id}-list" aria-label="${esc(placeholder)}"><div class="kb-picker-list" id="${id}-list" role="listbox" hidden></div></div>`;
  }
  function snippet(t, query) {
    const text = String(t.descriptionText || "").replace(/\s+/g, " ");
    const w = fold(query).trim().split(/\s+/)[0];
    const i = fold(text).indexOf(w);
    if (i < 0) return "";
    const from = Math.max(0, i - 30), part = text.slice(from, i + w.length + 50);
    const j = i - from;
    return (from ? "…" : "") + esc(part.slice(0, j)) + "<mark>" + esc(part.slice(j, j + w.length)) + "</mark>" + esc(part.slice(j + w.length)) + "…";
  }
  function bindPicker(id, { candidates, onPick, note, extra }) {
    const root = $("#" + id);
    if (!root) return;
    const input = $(".kb-picker-input", root), box = $(".kb-picker-list", root);
    box.dataset.nativeTap = ""; // picks on mousedown, so the console-wide touch tap (touch-click.js) leaves it alone
    let results = [], active = 0, serverTimer = 0, asked = "";
    const draw = () => {
      const all = searchTickets(candidates(), input.value, descText);
      clearTimeout(serverTimer);
      const q = input.value.trim();
      if (q && q !== asked) serverTimer = setTimeout(() => {
        asked = q;
        store.searchServer(q).then(() => { if (!box.hidden && input.value.trim() === q) draw(); }).catch(() => {});
      }, 250);
      results = (extra ? extra(input.value).map((t) => ({ t, where: "" })) : []).concat(all).slice(0, PICK_LIMIT);
      active = Math.min(active, Math.max(0, results.length - 1));
      box.innerHTML = results.map(({ t, where }, i) => `<div class="kb-pick${i === active ? " on" : ""}" role="option" aria-selected="${i === active}" data-i="${i}">
          <span class="kb-type kb-type-${typeOf(t.type).key}"><span class="material-symbols-outlined" aria-hidden="true">${typeOf(t.type).icon}</span></span>
          <span class="kb-link-key">${esc(t.agent ? "Agent Board" : t.key)}</span><span class="kb-pick-main"><span class="kb-pick-title">${esc(t.title)}</span>${where === "desc" ? `<span class="kb-pick-snip">${snippet(t, input.value)}</span>` : ""}</span>
          ${note && note(t) ? `<span class="kb-pick-note">${esc(note(t))}</span>` : ""}${statusPill(t)}</div>`).join("")
        + (results.length ? `<div class="kb-pick-foot">${all.length > PICK_LIMIT ? `Showing ${PICK_LIMIT} of ${all.length} matches. Keep typing to narrow down` : `${all.length} match${all.length === 1 ? "" : "es"}`}</div>` : '<div class="kb-pick-foot">No tickets match. Try a number, or other words from the title or description</div>');
      box.hidden = false;
      input.setAttribute("aria-expanded", "true");
      const on = $(".kb-pick.on", box);
      if (on) on.scrollIntoView({ block: "nearest" });
    };
    const close = () => { box.hidden = true; input.setAttribute("aria-expanded", "false"); };
    const choose = (i) => { const r = results[i]; if (!r) return; input.value = ""; close(); onPick(r.t); };
    input.addEventListener("focus", () => { active = 0; draw(); });
    input.addEventListener("input", () => { active = 0; draw(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (box.hidden) draw(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % Math.max(1, results.length); draw(); }
      else if (e.key === "Enter") { e.preventDefault(); choose(active); }
      else if (e.key === "Escape") { if (!box.hidden) { e.stopPropagation(); close(); } }
    });
    box.addEventListener("mousedown", (e) => { const it = e.target.closest("[data-i]"); if (it) { e.preventDefault(); choose(+it.dataset.i); } });
    input.addEventListener("blur", () => setTimeout(close, 120));
  }

  function bindChildren(form) {
    const field = $('[data-field="children"]', form);
    if (!field) return;
    field.addEventListener("click", (e) => {
      const un = e.target.closest("[data-unlink-child]");
      if (un) {
        e.stopPropagation();
        // By key, not by the loaded card: a child not on this board (an old Done ticket) unlinks too.
        const childKey = un.dataset.unlinkChild;
        if (childKey && canWrite() && !un.disabled) {
          // Easy to put back, so it doesn't ask; the row stays until the server has done it.
          const epicKey = draft.key, li = un.closest("li");
          un.disabled = true; li.classList.add("is-deleting"); li.setAttribute("aria-busy", "true");
          toast(`Removing <b>${esc(childKey)}</b>…`);
          store.removeFromParent(childKey, epicKey, draft.type === "epic" ? "epic" : "parent")
            .then(() => { toast(`<b>${esc(childKey)}</b> removed from ${esc(epicKey)}`); if (draft && draft.key === epicKey) refreshChildren(); renderCurrent(); })
            .catch((err) => { un.disabled = false; li.classList.remove("is-deleting"); li.removeAttribute("aria-busy"); failDelete(err, childKey, "removed"); });
        }
        return;
      }
      const add = e.target.closest("[data-add-child]");
      if (add) {
        const type = add.dataset.addChild;
        withEpicSaved((epicKey) => {
          const ep = taskByKey(epicKey);
          openTask(null, { returnTo: epicKey, fields: { type, epic: epicKey, release: ep.release || state.settings.currentRelease, sprint: ep.sprint || "", labels: (ep.labels || []).slice() } });
        });
        return;
      }
      const li = e.target.closest("[data-open-child]");
      if (li) openTask(li.dataset.openChild, { returnTo: draft.key });
    });
    bindPicker("f-child-link", {
      // Tickets that fit under this one: not above it, and four levels at most.
      candidates: () => {
        const level = levelOfT(draft), above = new Set(ancestorsOf(draft, taskByKey));
        return knownTasks().filter((t) => t.type !== "epic" && t.epic !== draft.key && t.key !== draft.key && !above.has(t.key) && level + heightOf(t.key, childrenOf) <= MAX_LEVELS);
      },
      note: (t) => (t.epic ? `in ${t.epic}` : ""),
      onPick: (picked) => {
      const key = picked.key;
      withEpicSaved(async (epicKey) => {
        const t = taskByKey(key);
        if (!t) return;
        try { await loadFamily(t); await loadFamily(taskByKey(epicKey)); } catch (e) { /* checked against what the page holds */ }
        const why = parentProblem(taskByKey(key), epicKey, taskByKey, childrenOf);
        if (why) { toast(esc(why)); return; }
        const parent = taskByKey(epicKey);
        store.updateTask(key, { epic: epicKey }, [`added to ${parent && parent.type === "epic" ? "epic" : "parent"} ${epicKey}`]).catch(fail);
        renderCurrent();
        if (draft && draft.key === epicKey) refreshChildren();
        toast(`<b>${esc(key)}</b> added to ${esc(epicKey)}`);
      });
      },
    });
  }
  function refreshChildren() {
    const old = $('#task-form [data-field="children"]');
    if (!old || !draft) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = fieldHTML("children");
    old.replaceWith(tmp.firstElementChild);
    bindChildren($("#task-form"));
  }
  // A brand-new epic is created first; an existing one keeps its unsaved
  // edits by saving them before the child opens.
  function withEpicSaved(then) {
    const key = draft.key;
    if (!draftIsNew && !formDirty()) { then(key); return; }
    submitTask({ then: (savedKey) => { openTask(savedKey, { loaded: true }); then(savedKey); } });
  }
  function formDirty() {
    const t = taskByKey(draft.key);
    if (!t) return true;
    const v = (id) => { const el = $("#" + id); return el ? el.value : undefined; };
    return (v("f-title") !== undefined && v("f-title").trim() !== t.title) || (descQ && KBEditor.getHtml(descQ) !== descInitial) || draft.flagged !== t.flagged || draft.type !== t.type;
  }

  let saving = false;
  // A new ticket whose create failed after its form had closed, when the form couldn't be
  // put back (another ticket was open by then): the next New task starts from it.
  let unsavedNew = null;
  async function submitTask(opts = {}) {
    if (saving || !draft) return;
    const form = $("#task-form");
    const val = (id) => { const el = $("#" + id, form); return el ? el.value : undefined; };
    const next = clone(draft);
    const set = (k, v) => { if (v !== undefined) next[k] = v; };
    set("title", val("f-title") !== undefined ? val("f-title").trim() : undefined);
    let notify = [];
    if (descQ) {
      next.description = KBEditor.getHtml(descQ);
      // A description nobody touched is not saved again. The editor hands back its own form of the
      // HTML (a line break becomes a paragraph), so text written elsewhere (over MCP, by the voice
      // fill) used to be rewritten, and logged as changed, by a save that only renamed the ticket.
      if (!draftIsNew && next.description === descInitial) next.description = (store.getFull(next.key) || draft).description || "";
      if (hasInlineImages(next.description)) {
        try { next.description = await store.externaliseImages(next.key || "new", next.description); }
        catch (e) { toast("A screenshot couldn't be uploaded, so the ticket wasn't saved. Try again."); return; }
      }
      const before = KBEditor.mentionsIn(draftIsNew ? "" : (store.getFull(next.key) || {}).description);
      notify = KBEditor.mentionsIn(next.description).filter((id) => id !== state.me && !before.includes(id));
    }
    set("assignee", val("f-assignee"));
    set("reporter", val("f-reporter"));
    set("release", val("f-release"));
    set("priority", val("f-priority"));
    set("sprint", val("f-sprint"));
    set("project", val("f-project"));
    set("due", val("f-due"));
    set("epic", val("f-epic"));
    const errors = [];
    if (val("f-estimate") !== undefined) {
      const p = parseDur(val("f-estimate"), ($("#f-estimate", form) || {}).dataset?.unit);
      if (Number.isNaN(p)) errors.push(["estimate", "Estimate: use a number, or a format like 20m, 1h 30m or 1d 4h"]); else next.estimate = p == null ? "" : p;
    }
    if (val("f-logged") !== undefined) {
      const p = parseDur(val("f-logged"));
      if (Number.isNaN(p)) errors.push(["logged", "Time logged: use a format like 15m, 3h or 1h 30m"]); else next.logged = p || 0;
    }
    if ((draft.attachments || []).some((a) => a.uploading)) errors.push(["attachments", "Wait for the attachments to finish uploading"]);

    // Required fields that are on the form
    [...CORE_FIELDS, ...OPTIONAL_FIELDS].forEach((f) => {
      if (!fieldReq(f.key) || !$(`[data-field="${f.key}"]`, form) || $(`.kb-more [data-field="${f.key}"]`, form)) return;
      if (f.key === "epic" && next.type === "epic") return;
      if (f.key === "flag") return;
      const v = f.key === "links" ? next.links.length : next[f.key];
      const empty = Array.isArray(v) ? !v.length : v === "" || v == null || (f.key === "logged" && !v);
      if (empty && !errors.some((x) => x[0] === f.key)) errors.push([f.key, `${f.label} is required`]);
    });
    $$(".kb-field-error", form).forEach((x) => x.classList.remove("kb-field-error"));
    const err = $("#f-error");
    if (errors.length) {
      errors.forEach(([k]) => { const f = $(`[data-field="${k}"]`, form); if (f) f.classList.add("kb-field-error"); unlockField(f && f.closest("#kb-task-side") ? "details" : k); });
      if (sideCollapsed && errors.some(([k]) => $(`#kb-task-side [data-field="${k}"]`))) setSideCollapsed(false);
      err.hidden = false; err.textContent = errors.map((x) => x[1]).join(" · ");
      return;
    }
    if (next.type === "epic") next.epic = "";
    const existing = draftIsNew ? null : store.getFull(next.key);
    // A new or changed parent must keep the tree within four levels (KB-TASK-14).
    if (next.epic && next.epic !== ((existing || {}).epic || "")) {
      try { await loadFamily({ ...next, epic: next.epic }); } catch (e) { /* checked against what the page holds */ }
      const why = parentProblem(next, next.epic, taskByKey, childrenOf);
      if (why) {
        const f = $('[data-field="epic"]', form); if (f) f.classList.add("kb-field-error");
        unlockField("details");
        if (sideCollapsed) setSideCollapsed(false);
        err.hidden = false; err.textContent = why;
        return;
      }
    }
    const [newStatus, newRes] = (val("f-status") || draft.status).split(":");
    const endOf = (status) => { const inCol = state.tasks.filter((t) => t.status === status); return inCol.length ? Math.max(...inCol.map((t) => t.rank)) + 10 : 10; };
    // A new ticket goes to the top of Backlog, so it is among the 25 cards Backlog draws first (KB §13).
    const startOf = (status) => { const inCol = state.tasks.filter((t) => t.status === status); return inCol.length ? Math.min(...inCol.map((t) => t.rank)) - 10 : 10; };
    // Saved into Approved or Completed from Ready for Testing: rated first, over the open form (KB-PASS-1).
    let rated = null;
    if (existing && isPass(existing.status, newStatus, newRes) && !moveRefusal(existing, newStatus, newRes, lockFor(existing.key))) {
      rated = await askPass(existing, newStatus, movedToTestingBy(existing.key));
      if (!rated || !draft || draft.key !== existing.key) return;
    }
    saving = true;
    const saveBtn = $("#f-save"); if (saveBtn) saveBtn.disabled = true;
    try {
      if (existing) {
        const patch = {}, activity = [];
        for (const k of ["type", "title", "description", "assignee", "reporter", "release", "sprint", "project", "estimate", "logged", "priority", "due", "labels", "epic", "links", "flagged", "attachments"]) {
          const a = existing[k], b = next[k];
          if (JSON.stringify(a == null ? "" : a) !== JSON.stringify(b == null ? "" : b)) patch[k] = b;
        }
        // One line per changed field, with the old and new value (KB-BOARD-5).
        activity.push(...editActivity(existing, { ...existing, ...patch }, { person: fullName, release: (id) => (release(id) || {}).name || id, project: (id) => projectName(id) || id }));
        let ch = null;
        if (newStatus !== existing.status || (newStatus === "done" && newRes !== res(existing))) {
          const refusal = moveRefusal(existing, newStatus, newRes, lockFor(existing.key));
          if (refusal) { const e = new Error(refusal); e.lockRefusal = true; throw e; }
          ch = setStatus({ ...existing, ...patch }, newStatus, { resolution: newRes, passRating: rated && rated.passRating });
          if (ch) { patch.rank = endOf(newStatus); Object.assign(patch, ch.patch); activity.push(ch.activity); }
        }
        // An epic that stops being one keeps its children: any ticket above the lowest level can have them (KB-TASK-14).
        if (commentQ && KBEditor.getHtml(commentQ)) addCommentFromEditor();
        // The store shows a save on the board in the same turn (as a drag, a flag and a
        // comment already were), so the form closes without waiting for the server; a save
        // that is refused says so and puts the old values back. A changed description or
        // link still waits: a long text is not something to find out was lost after the
        // form has gone, and a link writes to other tickets.
        const waits = !!opts.then || "description" in patch || "links" in patch;
        if (Object.keys(patch).length) {
          const saved = store.updateTask(existing.key, patch, activity);
          if (waits) { await saved; if (ch) { postComment(existing.key, rated && rated.comment); advanceParents(existing.key).catch(fail); } }
          else saved.then(() => { if (ch) { postComment(existing.key, rated && rated.comment); return advanceParents(existing.key); } }).catch(fail);
        }
        if (!ch) toast(`<b>${esc(existing.key)}</b> saved`);
      } else {
        const fields = { ...next, status: "backlog", resolution: null, rank: startOf("backlog") };
        delete fields.key; delete fields.comments; delete fields.activity;
        if (!opts.then && !returnTo) {
          // A new ticket's number comes from the server (two round trips). The form closes
          // now; the ticket and its number follow. If it can't be created the form comes
          // back with everything that was in it.
          const keep = clone(next);
          delete keep.key; delete keep.comments; delete keep.activity;
          saving = false;
          closeTask(); renderCurrent();
          toast("Creating the ticket…");
          store.createTask(fields).then((key) => {
            toast(`<b>${esc(key)}</b> created in Backlog`, { open: key });
            if (notify.length) setTimeout(() => toast(`<b>${esc(key)}</b> created in Backlog · ${esc(notify.map(fullName).join(", "))} notified`, { open: key }), 1800);
            renderCurrent();
          }).catch((e) => {
            console.warn("staff kanban: create failed", e);
            const why = e && e.code === "permission-denied" ? "You don't have permission to create tickets." : "This ticket wasn't created. Check your connection and try again.";
            if ($("#task-backdrop").hidden && !pageEl.hidden) {
              openTask(null, { fields: keep });
              const err3 = $("#f-error");
              if (err3) { err3.hidden = false; err3.textContent = why; }
            } else { unsavedNew = keep; toast(`${esc(why)} What you wrote is kept: it is in the form the next time you open New task.`); }
          });
          return;
        }
        const key = await store.createTask(fields);
        next.key = key;
        toast(`<b>${esc(key)}</b> created in Backlog`, { open: key });
      }
      if (notify.length) setTimeout(() => (existing ? toast(`${esc(notify.map(fullName).join(", "))} notified about <b>${esc(next.key)}</b>`) : toast(`<b>${esc(next.key)}</b> created in Backlog · ${esc(notify.map(fullName).join(", "))} notified`, { open: next.key })), 1800);
    } catch (e) {
      saving = false;
      if (saveBtn) saveBtn.disabled = false;
      const err2 = $("#f-error");
      if (err2) { err2.hidden = false; err2.textContent = e && e.lockRefusal ? e.message : e && e.code === "permission-denied" ? "You don't have permission to save this ticket." : "This ticket wasn't saved. Check your connection and try again."; }
      console.warn("staff kanban: save failed", e);
      return;
    }
    saving = false;
    if (opts.then) { const back = returnTo; returnTo = null; closeTask(); returnTo = back; renderCurrent(); opts.then(next.key); return; }
    if (returnTo && !existing) toast(`<b>${esc(next.key)}</b> created in Backlog · added to ${esc(returnTo)}`, { open: next.key });
    closeTask(); renderCurrent();
  }
  function initModal() {
    $("#task-side-toggle").addEventListener("click", () => setSideCollapsed(!sideCollapsed));
    $("#task-form").addEventListener("click", (e) => { if (e.target.closest("#kb-side-tab")) setSideCollapsed(false); });
    $("#task-flag").addEventListener("click", () => { if (draft && canWrite()) { draft.flagged = !draft.flagged; syncModalFlag(); } });
    $("#task-watch").addEventListener("click", () => {
      if (!draft || draftIsNew || !canWrite()) return;
      const on = !(draft.watchers || []).includes(me);
      draft.watchers = on ? [...(draft.watchers || []), me] : (draft.watchers || []).filter((x) => x !== me);
      syncModalWatch();
      store.setWatching(draft.key, on).catch(fail);
      toast(on ? `Watching <b>${esc(draft.key)}</b>` : `Stopped watching <b>${esc(draft.key)}</b>`);
    });
    // Share link (KB-LINK-3). Added here, not in index.html, so a page cached
    // from before this shipped still gets the button.
    if (!$("#task-share")) {
      const share = document.createElement("button");
      share.type = "button"; share.id = "task-share"; share.className = "kb-task-flag kb-task-share"; share.hidden = true;
      share.title = "Copy link"; share.setAttribute("aria-label", "Copy a link to this ticket");
      share.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">link</span>';
      $(".kb-modal-head-actions").insertBefore(share, $("#task-watch"));
    }
    $("#task-share").addEventListener("click", copyTicketLink);
    // The ticket's ⋮ menu (KB-CTX-4). The agents' file is reached from here only, and read only when opened.
    if (!$("#task-options") && ctx.openContext) {
      const more = document.createElement("div");
      more.className = "ticket-options kb-task-options"; more.id = "task-options"; more.hidden = true;
      more.innerHTML = `<button type="button" class="kb-task-flag kb-task-share" id="task-options-btn" aria-haspopup="true" title="More options" aria-label="More options for this ticket"><span class="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
        <div class="ticket-options-menu" hidden><button type="button" class="options-menu-item" id="task-view-context">View agent context</button></div>`;
      $(".kb-modal-head-actions").insertBefore(more, $("#task-close"));
      $("#task-options-btn").addEventListener("click", (e) => ctx.toggleMenu(e.currentTarget));
      $("#task-view-context").addEventListener("click", () => {
        if (draft && !draftIsNew) ctx.openContext(draft.key, $("#task-options-btn"), { title: `${draft.key} ${draft.title || ""}`.trim(), closedText: "Closed: this ticket is completed or withdrawn" });
      });
    }
    $("#task-close").addEventListener("click", () => closeTask());
    // A click outside the dialog never throws away what was typed (KB-TASK: keep the draft on an
    // outside click). It closes the dialog only when the press also started outside, so a text
    // selection dragged past the panel's edge doesn't count. It also has to be a ticket with nothing
    // changed. With changes (a new ticket typed into, an edit not saved) the dialog stays open and the
    // toast says how to leave: Save, Cancel or ×.
    let pressedOutside = false;
    $("#task-backdrop").addEventListener("pointerdown", (e) => { pressedOutside = e.target.id === "task-backdrop"; });
    $("#task-backdrop").addEventListener("click", (e) => {
      const outside = e.target.id === "task-backdrop" && pressedOutside;
      pressedOutside = false;
      if (!outside) return;
      if (taskHasUnsavedChanges()) { toast(draftIsNew ? "This ticket isn't created yet. Create it, or use Cancel or × to discard it." : "You have unsaved changes. Save them, or use Cancel or × to discard them."); return; }
      closeTask();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#task-backdrop").hidden) closeTask(); });
  }

  // ── Release report ──────────────────────────────────────────────────────
  // Report columns: every status, with the last one split into Completed and Withdrawn.
  const REPORT_COLS = STATUSES.filter((s) => s.key !== "done").map((s) => ({ key: s.key, short: s.short, match: (t) => t.status === s.key }))
    .concat(RESOLUTIONS.map((r) => ({ key: "done:" + r.key, short: r.label, match: (t) => res(t) === r.key })));
  const REPORT_KEYS = ["release", "assignee", "status", "type", "priority", "sprint", "label"];
  function renderReport(view, params) {
    const f = Object.fromEntries(REPORT_KEYS.map((k) => [k, params.get(k) || ""]));
    if (!params.has("release")) f.release = state.settings.currentRelease;
    if (!f.status) f.status = "outstanding";
    const rel = release(f.release);
    store.watchRelease(f.release === "all" ? "" : f.release);
    const staffList = people();

    // Epics are left out of the effort figures unless Type is Epic: then the whole page is epics only.
    const epicView = f.type === "epic";
    const inScope = state.tasks.filter((t) => (epicView ? t.type === "epic" : t.type !== "epic") && (!f.release || f.release === "all" || t.release === f.release));
    const filtered = inScope.filter((t) => {
      if (f.status === "outstanding" ? t.status === "done" : f.status.startsWith("done:") ? "done:" + res(t) !== f.status : f.status !== "all" && t.status !== f.status) return false;
      if (f.assignee && (t.assignee || "none") !== f.assignee) return false;
      if (f.type && t.type !== f.type) return false;
      if (f.priority && t.priority !== f.priority) return false;
      if (f.sprint && t.sprint !== f.sprint) return false;
      if (f.label && !(t.labels || []).includes(f.label)) return false;
      return true;
    });
    const outstanding = filtered.filter((t) => t.status !== "done");
    const totalRem = outstanding.reduce((n, t) => n + remaining(t), 0);
    const totalEst = filtered.reduce((n, t) => n + (+t.estimate || 0), 0);
    const totalLog = filtered.reduce((n, t) => n + (+t.logged || 0), 0);
    const doneInRel = inScope.filter((t) => res(t) === "completed").length;
    const withdrawnInRel = inScope.filter((t) => res(t) === "withdrawn").length;
    const noEstimate = outstanding.filter((t) => !(+t.estimate)).length;
    const wd = rel && !rel.released && rel.date ? workingDaysUntil(rel.date, today()) : 0;
    const capPer = wd * 6;

    // per person
    const ids = staffList.map((u) => u.id);
    for (const t of inScope) if (t.assignee && !ids.includes(t.assignee)) ids.push(t.assignee);
    const rows = [...ids, ""].map((id) => {
      const mine = filtered.filter((t) => (t.assignee || "") === id);
      const out = mine.filter((t) => t.status !== "done");
      return {
        id, tasks: mine, out,
        byStatus: Object.fromEntries(REPORT_COLS.map((s) => [s.key, mine.filter(s.match).length])),
        est: mine.reduce((n, t) => n + (+t.estimate || 0), 0),
        log: mine.reduce((n, t) => n + (+t.logged || 0), 0),
        rem: out.reduce((n, t) => n + remaining(t), 0),
      };
    }).filter((p) => p.tasks.length);
    rows.sort((a, b) => b.rem - a.rem || b.out.length - a.out.length);
    const maxRem = Math.max(1, ...rows.map((p) => p.rem));
    const scale = Math.max(maxRem, capPer || 0);
    // Completed / Withdrawn columns only when the status filter includes them.
    const statusCols = REPORT_COLS.filter((s) => !s.key.startsWith("done:") || f.status === "all" || f.status === s.key);

    const sel = (k, all, items) => `<label class="kb-rfilter"><span>${esc(all[0])}</span><select data-rf="${k}">${items}</select></label>`;
    const relItems = activeReleases(f.release).map((r) => opt(r.id, r.label + (r.id === state.settings.currentRelease ? " (current)" : r.released ? " (released)" : ""), f.release)).join("") + opt("all", "All releases", f.release);
    const anyExtra = f.assignee || f.type || f.priority || f.sprint || f.label || f.status !== "outstanding" || f.release !== state.settings.currentRelease;

    const capState = (p) => {
      if (!capPer || !p.id) return "";
      const r = p.rem / capPer;
      const s = r > 1 ? ["bad", "Over capacity"] : r > 0.8 ? ["pending", "Tight"] : ["ok", "On track"];
      return `<span class="kb-cap"><span class="health-dot health-dot-${s[0]}" aria-hidden="true"></span>${s[1]}</span>`;
    };

    // Epic summary: each epic with a roll-up of the tickets under it (any release).
    const epicSummary = epicView ? (() => {
      const rows = filtered.slice().sort(byKey).map((e) => {
        const live = childrenOf(e.key).filter((k) => res(k) !== "withdrawn");
        const done = live.filter((k) => k.status === "done").length;
        const est = live.reduce((n, k) => n + (+k.estimate || 0), 0);
        const log = live.reduce((n, k) => n + (+k.logged || 0), 0);
        const rem = live.filter((k) => k.status !== "done").reduce((n, k) => n + remaining(k), 0);
        return `<tr class="kb-click-row" data-open="${esc(e.key)}"><td><span class="kb-task-cell"><span class="kb-type kb-type-epic"><span class="material-symbols-outlined" aria-hidden="true">bolt</span></span><span class="kb-key">${esc(e.key)}</span><span class="archive-row-title">${esc(e.title)}</span></span></td>
          <td>${statusPill(e)}</td><td>${avatar(e.assignee)}</td>
          <td class="num">${live.length}</td><td class="num">${done}</td><td class="num">${live.length - done}</td>
          <td><div class="kb-progress kb-epic-progress" title="${done} of ${live.length} tickets completed"><span style="width:${live.length ? (done / live.length) * 100 : 0}%"></span></div></td>
          <td class="num">${fmtH(est)}</td><td class="num">${fmtH(log)}</td><td class="num"><b>${fmtH(rem)}</b></td></tr>`;
      }).join("");
      return `<section class="docs-block kb-report-block" id="rp-epics">
        <div class="docs-block-header"><h3>Epic summary <span class="kb-h-count">${filtered.length}</span>${tip("Each epic with a roll-up of the tickets under it, in any release. Withdrawn tickets are left out. Click an epic to open it.")}</h3></div>
        <div class="archive-table-wrap">
          <table class="archive-table kb-table">
            <thead><tr><th>Epic</th><th>Status</th><th>Owner</th><th class="num">Tickets</th><th class="num">Done</th><th class="num">Open</th><th>Progress</th><th class="num">Estimate</th><th class="num">Logged</th><th class="num">Remaining</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="10" class="empty-hint">No epics match these filters</td></tr>'}</tbody>
          </table>
        </div>
      </section>`;
    })() : "";
    view.innerHTML = `
      <div class="page-header">
        <button type="button" class="btn-ghost kb-back" data-route="kanban" aria-label="Back to Staff Kanban" title="Back to Staff Kanban"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
        <h2>Release report</h2>
        <span class="page-header-count">${esc(f.release === "all" ? "All releases" : releaseName(f.release))}</span>
      </div>
      <div class="kb-filters kb-report-filters">
        ${sel("release", ["Release"], relItems)}
        ${sel("status", ["Status"], opt("outstanding", "Outstanding (not completed)", f.status) + opt("all", "All, including completed / withdrawn", f.status) + STATUSES.filter((s) => s.key !== "done").map((s) => opt(s.key, s.label, f.status)).join("") + RESOLUTIONS.map((r) => opt("done:" + r.key, r.label, f.status)).join(""))}
        ${sel("assignee", ["Staff member"], opt("", "Everyone", f.assignee) + staffList.map((u) => opt(u.id, u.full, f.assignee)).join("") + opt("none", "Unassigned", f.assignee))}
        ${sel("type", ["Type"], opt("", "All types", f.type) + TYPES.map((t) => opt(t.key, t.label, f.type)).join(""))}
        ${sel("priority", ["Priority"], opt("", "All priorities", f.priority) + PRIORITIES.map((p) => opt(p.key, p.label, f.priority)).join(""))}
        ${sel("sprint", ["Sprint"], opt("", "All sprints", f.sprint) + sprints().map((s) => opt(s.id, s.name, f.sprint)).join(""))}
        ${sel("label", ["Label"], opt("", "All labels", f.label) + allLabels().map((l) => opt(l, l, f.label)).join(""))}
        ${anyExtra ? '<button type="button" class="link-btn kb-clear" id="rp-reset">Reset to current release</button>' : ""}
      </div>

      <div class="kb-kpis">
        <div class="kb-kpi"><div class="kb-kpi-label">${epicView ? "Outstanding epics" : "Outstanding tasks"}${tip("Tasks in the selected release and filters that are not in Completed / Withdrawn.")}</div><div class="kb-kpi-value">${outstanding.length}</div><div class="kb-kpi-sub">${doneInRel} completed${withdrawnInRel ? ` · ${withdrawnInRel} withdrawn` : ""}${outstanding.filter((t) => t.flagged).length ? ` · <span class="kb-kpi-flag"><span class="material-symbols-outlined" aria-hidden="true">flag</span>${outstanding.filter((t) => t.flagged).length} flagged</span>` : ""}</div></div>
        <div class="kb-kpi"><div class="kb-kpi-label">Remaining effort${tip("Sum of estimate minus time logged on each outstanding task, never below zero.")}</div><div class="kb-kpi-value">${fmtH(totalRem)}</div><div class="kb-kpi-sub">${noEstimate ? `${noEstimate} without estimate` : "All estimated"}</div></div>
        <div class="kb-kpi"><div class="kb-kpi-label">Time logged${tip("Time logged against the filtered tasks, as a share of their total estimate.")}</div><div class="kb-kpi-value">${fmtH(totalLog)}</div><div class="kb-kpi-sub">${totalEst ? Math.round((totalLog / totalEst) * 100) + "% of " + fmtH(totalEst) : "—"}</div></div>
        <div class="kb-kpi"><div class="kb-kpi-label">Release date${tip("Working days (Mon–Fri) from today to the release date.")}</div><div class="kb-kpi-value">${rel && rel.date ? fmtDate(rel.date) : "—"}</div><div class="kb-kpi-sub">${rel ? (rel.released ? "Released" : rel.date ? `${wd} working days left` : "No date set (Kanban settings)") : "Pick a release"}</div></div>
      </div>

      ${epicSummary}

      <section class="docs-block kb-report-block">
        <div class="docs-block-header"><h3>Remaining effort by staff member${tip(capPer ? `Bar length is remaining effort. Capacity assumes 6 focused hours per working day until release: ${fmtH(capPer)} each.` : "Bar length is remaining effort.")}</h3></div>
        <div class="kb-bars" id="rp-bars">
          ${rows.filter((p) => p.out.length).map((p) => `<button type="button" class="kb-bar-row" data-person="${esc(p.id || "none")}" data-tip="${esc(`${fullName(p.id)}: ${fmtH(p.rem)} remaining · ${p.out.length} task${p.out.length === 1 ? "" : "s"}${capPer && p.id ? ` · ${Math.round((p.rem / capPer) * 100)}% of capacity` : ""}`)}">
            <span class="kb-bar-name">${avatar(p.id)}${esc(fullName(p.id))}</span>
            <span class="kb-bar-track">${capPer && p.id ? `<span class="kb-bar-cap" style="left:${(capPer / scale) * 100}%"></span>` : ""}<span class="kb-bar-fill" style="width:${(p.rem / scale) * 100}%"></span></span>
            <span class="kb-bar-val">${fmtH(p.rem)}</span>
          </button>`).join("") || '<p class="empty-hint">No outstanding tasks</p>'}
        </div>
        ${capPer ? `<div class="kb-bar-legend"><span class="kb-leg-fill"></span>Remaining<span class="kb-leg-cap"></span>Capacity to ${fmtDate(rel.date)}</div>` : ""}
      </section>

      <section class="docs-block kb-report-block">
        <div class="docs-block-header"><h3>Breakdown by staff member${tip("Click a row to filter the report to that person. Ready for Testing tasks sit with the tester.")}</h3></div>
        <div class="archive-table-wrap">
          <table class="archive-table kb-table">
            <thead><tr><th>Staff member</th><th class="num">Tasks</th>${statusCols.map((s) => `<th class="num">${esc(s.short)}</th>`).join("")}<th class="num">Estimate</th><th class="num">Logged</th><th class="num">Remaining</th>${capPer ? "<th>Capacity</th>" : ""}</tr></thead>
            <tbody>
              ${rows.map((p) => `<tr class="kb-click-row${f.assignee === (p.id || "none") ? " kb-row-on" : ""}" data-person="${esc(p.id || "none")}"><td><span class="kb-person-cell">${avatar(p.id)}${esc(fullName(p.id))}</span></td><td class="num">${p.tasks.length}</td>${statusCols.map((s) => `<td class="num${p.byStatus[s.key] ? "" : " kb-zero"}">${p.byStatus[s.key] || "–"}</td>`).join("")}<td class="num">${fmtH(p.est)}</td><td class="num">${fmtH(p.log)}</td><td class="num"><b>${fmtH(p.rem)}</b></td>${capPer ? `<td>${capState(p)}</td>` : ""}</tr>`).join("") || `<tr><td colspan="${6 + statusCols.length}" class="empty-hint">No tasks match these filters</td></tr>`}
            </tbody>
            ${rows.length ? `<tfoot><tr><td><b>Total</b></td><td class="num"><b>${filtered.length}</b></td>${statusCols.map((s) => `<td class="num"><b>${filtered.filter(s.match).length || "–"}</b></td>`).join("")}<td class="num"><b>${fmtH(totalEst)}</b></td><td class="num"><b>${fmtH(totalLog)}</b></td><td class="num"><b>${fmtH(totalRem)}</b></td>${capPer ? "<td></td>" : ""}</tr></tfoot>` : ""}
          </table>
        </div>
      </section>

      <section class="docs-block kb-report-block">
        <div class="docs-block-header"><h3>${f.status === "outstanding" ? "Outstanding tasks" : "Tasks"} <span class="kb-h-count">${filtered.length}</span>${tip("Grouped by staff member. Click a task to open it.")}</h3></div>
        <div class="archive-table-wrap">
          <table class="archive-table kb-table">
            <thead><tr><th>Task</th><th>Status</th><th>Priority</th><th>Sprint</th><th>Due</th><th class="num">Estimate</th><th class="num">Logged</th><th class="num">Remaining</th></tr></thead>
            <tbody>
              ${rows.map((p) => `<tr class="kb-group-row"><td colspan="8"><span class="kb-person-cell">${avatar(p.id)}<b>${esc(fullName(p.id))}</b><span class="kb-none">${p.tasks.length} task${p.tasks.length === 1 ? "" : "s"} · ${fmtH(p.rem)} remaining</span></span></td></tr>` +
                p.tasks.slice().sort((a, b) => STATUSES.findIndex((s) => s.key === a.status) - STATUSES.findIndex((s) => s.key === b.status) || a.rank - b.rank).map((t) => {
                  const overdue = t.due && t.status !== "done" && daysBetween(t.due, today()) < 0;
                  const pr = prioOf(t.priority), ty = typeOf(t.type);
                  return `<tr class="kb-click-row" data-open="${esc(t.key)}"><td><span class="kb-task-cell"><span class="kb-type kb-type-${ty.key}"><span class="material-symbols-outlined" aria-hidden="true">${ty.icon}</span></span><span class="kb-key">${esc(t.key)}</span><span class="archive-row-title">${esc(t.title)}</span>${t.flagged ? '<span class="material-symbols-outlined kb-flag-mini" title="Flagged" aria-label="Flagged">flag</span>' : ""}</span></td>
                    <td>${statusPill(t)}</td>
                    <td><span class="kb-prio-cell kb-prio-${pr.key}"><span class="material-symbols-outlined" aria-hidden="true">${pr.icon}</span>${pr.label}</span></td>
                    <td class="archive-row-date">${esc(sprint(t.sprint) ? sprint(t.sprint).name : "—")}</td>
                    <td class="archive-row-date${overdue ? " kb-overdue" : ""}">${t.due ? fmtDate(t.due) : "—"}</td>
                    <td class="num">${fmtH(t.estimate)}</td><td class="num">${fmtH(t.logged)}</td><td class="num"><b>${t.status === "done" ? "—" : +t.estimate ? fmtH(remaining(t)) : "—"}</b></td></tr>`;
                }).join("")).join("") || '<tr><td colspan="8" class="empty-hint">No tasks match these filters</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`;

    const update = (k, v) => {
      const next = Object.fromEntries(REPORT_KEYS.map((x) => [x, f[x]]));
      next[k] = v;
      if (next.status === "outstanding") delete next.status;
      Object.keys(next).forEach((x) => { if (!next[x] && x !== "release") delete next[x]; });
      go("report", next);
    };
    $$("[data-rf]", view).forEach((s) => s.addEventListener("change", () => update(s.dataset.rf, s.value)));
    const reset = $("#rp-reset");
    if (reset) reset.addEventListener("click", () => go("report"));
    $$("[data-person]", view).forEach((r) => r.addEventListener("click", () => update("assignee", f.assignee === r.dataset.person ? "" : r.dataset.person)));
    $$("[data-open]", view).forEach((r) => r.addEventListener("click", () => openTask(r.dataset.open)));
    // bar hover tooltip
    const bt = $("#kb-bar-tip");
    $$(".kb-bar-row", view).forEach((b) => {
      b.addEventListener("pointermove", (e) => { bt.hidden = false; bt.textContent = b.dataset.tip; bt.style.left = Math.min(e.clientX + 14, innerWidth - bt.offsetWidth - 8) + "px"; bt.style.top = e.clientY + 14 + "px"; });
      b.addEventListener("pointerleave", () => { bt.hidden = true; });
    });
  }

  // ── Team performance (KB-PERF) ──────────────────────────────────────────
  // One month's counts per person and per project, live: kanbanPerfEvents, written by the server, added up here.
  const perf = { month: "", events: null, failed: false, stop: null };
  function watchPerf(month) {
    if (perf.month === month) return;
    if (perf.stop) perf.stop();
    Object.assign(perf, { month, events: null, failed: false, stop: null });
    if (!month) return;
    perf.stop = store.watchPerf(month, (list, err) => {
      if (perf.month !== month) return;
      if (err) console.warn("staff kanban: team performance not read", err);
      perf.events = list; perf.failed = !!err;
      if (!pageEl.hidden && current.route === "performance") keepPosition(() => render());
    });
  }
  function renderPerformance(view, params) {
    const now = perfMonth(), month = isPerfMonth(params.get("month")) ? params.get("month") : now;
    const project = projectName(params.get("project")) ? params.get("project") : "";
    watchPerf(month);
    const months = perfMonths(now); if (!months.includes(month)) months.push(month);
    const teams = state.settings.projectTeams, list = projects();
    const sum = perfSummary(perf.events || [], { people: people().map((u) => u.id), projects: list.map((p) => p.id).filter((id) => !project || id === project), project });
    const rowsOf = (map, name) => [...map].map(([id, c]) => ({ id, c, name: name(id) })).sort((a, b) => byPerf(a.c, b.c) || a.name.localeCompare(b.name));
    const persons = rowsOf(sum.people, (id) => fullName(id)), projs = rowsOf(sum.projects, (id) => (id ? projectName(id) || "Removed project" : "No project"));
    const head = PERF_COUNTS.map((c) => `<th class="num">${c.icon ? `<span class="material-symbols-outlined kb-perf-ic" title="${esc(c.hint ? `${c.label}: ${c.hint.toLowerCase()}` : c.label)}" aria-hidden="true">${c.icon}</span><span class="visually-hidden">${esc(c.label)}</span>` : esc(c.label)}</th>`).join("");
    const cells = (c) => PERF_COUNTS.map((x) => `<td class="num${c[x.key] ? "" : " kb-zero"}" data-count="${x.key}">${c[x.key]}</td>`).join("");
    const who = (id) => `<span class="kb-person-cell">${avatar(id)}${esc(fullName(id))}</span>`;
    const state1 = perf.failed ? '<p class="empty-hint" role="alert">The counts could not be loaded. Reload the page to try again.</p>' : !perf.events ? '<p class="empty-hint" role="status">Loading…</p>' : "";
    view.innerHTML = `
      <div class="page-header">
        <button type="button" class="btn-ghost kb-back" data-route="kanban" aria-label="Back to Staff Kanban" title="Back to Staff Kanban"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
        <h2>Team performance</h2>
        <span class="page-header-count">${esc(perfMonthLabel(month))}</span>
      </div>
      <div class="kb-filters kb-report-filters">
        <label class="kb-rfilter"><span>Month</span><select id="pf-month">${months.map((m) => opt(m, perfMonthLabel(m), month)).join("")}</select></label>
        <label class="kb-rfilter"><span>Project</span><select id="pf-project">${opt("", "All projects", project)}${projects(project).map((p) => opt(p.id, p.name, project)).join("")}</select></label>
      </div>
      ${state1 || `<section class="docs-block kb-report-block" id="pf-people">
        <div class="docs-block-header"><h3>By person${tip("Credited to whoever moved the ticket to Ready for Testing, not its tester. Passed: moved on from Ready for Testing. First time: passed without ever being sent back with Needs fixes. Failed: sent back with Needs fixes. Scope extended is counted apart and is not a fail. Epics are left out.")}</h3></div>
        <div class="archive-table-wrap"><table class="archive-table kb-table kb-perf-table">
          <thead><tr><th>Person</th>${head}</tr></thead>
          <tbody>${persons.map((r) => `<tr data-perf-person="${esc(r.id || "none")}"><td>${who(r.id)}</td>${cells(r.c)}</tr>`).join("")}</tbody>
          <tfoot><tr><td><b>Total</b></td>${PERF_COUNTS.map((x) => `<td class="num"><b>${sum.total[x.key]}</b></td>`).join("")}</tr></tfoot>
        </table></div>
      </section>
      <section class="docs-block kb-report-block" id="pf-projects">
        <div class="docs-block-header"><h3>By project${tip("The project a ticket was in when it was counted. An admin sets each project's lead and team in Kanban settings.")}</h3></div>
        <div class="archive-table-wrap"><table class="archive-table kb-table kb-perf-table">
          <thead><tr><th>Project</th><th>Lead</th><th>Team</th>${head}</tr></thead>
          <tbody>${projs.map((r) => { const t = teams[r.id] || { lead: "", members: [] }; return `<tr data-perf-project="${esc(r.id || "none")}"><td>${esc(r.name)}</td><td data-lead>${t.lead ? who(t.lead) : '<span class="kb-none">No lead</span>'}</td><td><span class="kb-perf-team">${t.members.map((m) => `<span title="${esc(fullName(m))}">${avatar(m)}<span class="visually-hidden">${esc(fullName(m))}</span></span>`).join("") || '<span class="kb-none">—</span>'}</span></td>${cells(r.c)}</tr>`; }).join("") || `<tr><td colspan="${3 + PERF_COUNTS.length}" class="empty-hint">No projects yet</td></tr>`}</tbody>
        </table></div>
      </section>`}`;
    const update = () => { const q = {}, m = $("#pf-month").value, p = $("#pf-project").value; if (m !== now) q.month = m; if (p) q.project = p; go("performance", q); };
    for (const id of ["#pf-month", "#pf-project"]) $(id).addEventListener("change", update);
  }

  // ── Kanban settings (KB-SET-1, KB-SET-2) ────────────────────────────────
  // Everyone can see them; only an admin can change them (firestore.rules
  // kanbanSettings / kanbanSprints).
  function renderSettings(view) {
    const S = state.settings;
    const stored = store.state.settings; // what the server has, not the fallback it uses
    const admin = isAdmin();
    const dis = admin ? "" : " disabled";
    const row = (f, core) => {
      const c = S.fields[f.key];
      return `<div class="kb-set-row${core ? " kb-set-core" : ""}">
        <span class="kb-set-name">${esc(f.label)}${core && f.lockRequired ? '<span class="kb-set-tag">Always required</span>' : ""}${f.lockShow ? '<span class="kb-set-tag">Always shown</span>' : ""}</span>
        <label class="kb-set-toggle"><span class="kb-set-col">Show</span><input type="checkbox" data-show="${f.key}" ${c.show ? "checked" : ""} ${core || f.lockShow || !admin ? "disabled" : ""} aria-label="Show ${esc(f.label)} on the form"></label>
        <label class="kb-set-toggle"><span class="kb-set-col">Required</span><input type="checkbox" data-req="${f.key}" ${c.required ? "checked" : ""} ${f.lockRequired || !c.show || !admin || ["comments", "attachments", "flag", "release"].includes(f.key) ? "disabled" : ""} aria-label="${esc(f.label)} required"></label>
      </div>`;
    };
    const rels = releases();
    const TEMPLATE_ROWS = [...PASS_RATINGS.map((x) => [x.key, x.key === "pass" ? "Pass" : `Pass with ${x.label}`]), ...SEND_BACK_KINDS.map((x) => [x.key, `Sent back: ${x.label}`])];
    const teamRow = (p) => {
      const t = S.projectTeams[p.id] || { lead: "", members: [] };
      return `<div class="kb-set-team" data-team="${esc(p.id)}"><span class="kb-set-name">${esc(p.name)}</span>
        <select class="kb-input" data-team-lead="${esc(p.id)}"${dis} aria-label="Lead of ${esc(p.name)}">${opt("", "No lead", t.lead)}${peopleWith(t.lead).map((u) => opt(u.id, u.full, t.lead)).join("")}</select>
        <div class="kb-set-members">${t.members.map((m) => `<span class="kb-label-chip">${esc(fullName(m))}${admin ? `<button type="button" data-team-rm="${esc(m)}" aria-label="Remove ${esc(fullName(m))} from ${esc(p.name)}">&times;</button>` : ""}</span>`).join("")}${admin ? `<select class="kb-input" data-team-add="${esc(p.id)}" aria-label="Add someone to ${esc(p.name)}">${opt("", "Add to team…", "")}${people().filter((u) => !t.members.includes(u.id)).map((u) => opt(u.id, u.full, "")).join("")}</select>` : t.members.length ? "" : '<span class="kb-none">No team</span>'}</div></div>`;
    };
    view.innerHTML = `
      <div class="page-header">
        <button type="button" class="btn-ghost kb-back" data-route="kanban" aria-label="Back to Staff Kanban" title="Back to Staff Kanban"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
        <h2>Kanban settings</h2>
      </div>
      <div class="kb-settings">
        ${admin ? "" : '<p class="kb-readonly-note"><span class="material-symbols-outlined" aria-hidden="true">lock</span>Only an admin can change these settings.</p>'}
        <section class="docs-block">
          <div class="docs-block-header"><h3>Task form fields${tip("Choose which optional fields appear on the create / edit form and which must be filled in. Hidden fields stay settable over MCP and editable later on an existing ticket.")}</h3>
            ${canWrite() ? '<button type="button" class="btn-ghost" id="st-preview">Preview form</button>' : ""}</div>
          <div class="kb-set-group-label">Core</div>
          ${CORE_FIELDS.map((f) => row(f, true)).join("")}
          <div class="kb-set-group-label">Optional</div>
          ${OPTIONAL_FIELDS.map((f) => row(f, false)).join("")}
        </section>
        <section class="docs-block">
          <div class="docs-block-header"><h3>Workflow${tip("Moving a task into Ready for Testing assigns it to its designated tester, or to the tester the person moving it picks. Moving it back to In Progress or Ready for Dev returns it to the developer.")}</h3></div>
          <label class="field-label" for="st-release">Current release</label>
          <select id="st-release" class="kb-input"${dis}>${opt("", S.currentRelease ? `Not set (${releaseName(S.currentRelease)} is used)` : rels.length ? "Not set" : "No releases yet (add one on the Releases page)", stored.currentRelease)}${rels.filter((r) => !r.released || r.id === stored.currentRelease).map((r) => opt(r.id, r.date ? `${r.name} · ${fmtDate(r.date, { day: "numeric", month: "short", year: "numeric" })}` : r.name, stored.currentRelease)).join("")}</select>
        </section>
        <section class="docs-block">
          <div class="docs-block-header"><h3>Release dates${tip("The release report counts working days to these dates and sizes each person's capacity from them. Releases themselves are managed on the console's Releases page.")}</h3></div>
          <div class="kb-set-dates">${rels.map((r) => `<label class="kb-set-row"><span class="kb-set-name">${esc(r.name)}${r.released ? '<span class="kb-set-tag">Released</span>' : ""}</span><input type="date" class="kb-input" data-rel-date="${esc(r.id)}" value="${esc(r.date)}"${dis} aria-label="${esc(r.name)} release date"></label>`).join("") || '<p class="kb-none">No releases yet</p>'}</div>
        </section>
        <section class="docs-block" id="st-templates">
          <div class="docs-block-header"><h3>Comment templates${tip(`Posted on a ticket when it passes or is sent back. The tester can edit a pass comment before it is posted; a send-back comment is posted as it is here. Leave one empty to post nothing. Filled in for you: ${TEMPLATE_TOKENS.map((t) => "${" + t + "}").join(", ")}. AssigneeName is the developer, who is tagged. Reason is what the tester wrote when sending it back.`)}</h3></div>
          ${TEMPLATE_ROWS.map(([k, name]) => `<div class="kb-set-template"><label class="field-label" for="st-tpl-${k}">${esc(name)}</label><textarea id="st-tpl-${k}" class="kb-input" rows="2" maxlength="${TEMPLATE_MAX}" data-template="${k}" placeholder="No comment"${dis}>${esc(S.templates[k])}</textarea></div>`).join("")}
        </section>
        <section class="docs-block" id="st-teams">
          <div class="docs-block-header"><h3>Project teams${tip("Each project's lead and team, shown on Team performance. It changes nobody's access.")}</h3></div>
          ${projects().map(teamRow).join("") || '<p class="kb-none">No projects yet</p>'}
        </section>
        <section class="docs-block">
          <div class="docs-block-header"><h3>Sprints${tip("Sprint is a field and a filter (no sprint planning board). Add the sprints people can pick.")}</h3></div>
          <ul class="kb-sublist">${sprints().map((sp) => `<li><span class="kb-link-title">${esc(sp.name)}</span><span class="kb-none">${esc(sp.range)}</span></li>`).join("") || '<li class="kb-none">No sprints yet</li>'}</ul>
          ${admin ? `<div class="kb-add-row kb-sprint-add"><input type="text" class="kb-input" id="st-sprint-name" placeholder="Sprint name" maxlength="80" aria-label="Sprint name"><input type="date" class="kb-input" id="st-sprint-start" aria-label="Start date"><input type="date" class="kb-input" id="st-sprint-end" aria-label="End date"><button type="button" class="btn-ghost" id="st-sprint-add">Add sprint</button></div>` : ""}
        </section>
        <section class="docs-block">
          <div class="docs-block-header"><h3>Team${tip("Everyone added under User Management → Users appears in the assignee list by full name (first name, last name). The short name is what typing after @ and the voice fill match; it is not shown as their name. Each person sets their own photo from the profile menu (Upload photo); an admin can set anyone's under User Management → Users.")}</h3></div>
          <ul class="kb-team">${people().map((u) => `<li>${avatar(u.id)}<span><b>${esc(u.full)}</b></span><span class="kb-none kb-team-email">${esc(u.email)}</span>${admin ? `<label class="kb-team-name"><span class="kb-none">Short name</span><input type="text" class="kb-input" data-first-for="${esc(u.id)}" value="${esc(u.first)}" maxlength="40" aria-label="Short name for ${esc(u.full)}"></label>` : ""}</li>`).join("")}</ul>
        </section>
      </div>`;
    const saveS = (patch, msg) => store.saveSettings(patch).then(() => toast(msg)).catch(fail);
    $$("[data-show]", view).forEach((c) => c.addEventListener("change", () => {
      const fields = clone(S.fields);
      fields[c.dataset.show].show = c.checked;
      if (!c.checked) fields[c.dataset.show].required = false;
      saveS({ fields }, `${esc(FIELD_LABEL[c.dataset.show])} ${c.checked ? "shown on" : "hidden from"} the form`);
    }));
    $$("[data-req]", view).forEach((c) => c.addEventListener("change", () => {
      const fields = clone(S.fields);
      fields[c.dataset.req].required = c.checked;
      saveS({ fields }, `${esc(FIELD_LABEL[c.dataset.req])} ${c.checked ? "required" : "optional"}`);
    }));
    $("#st-release").addEventListener("change", (e) => saveS({ currentRelease: e.target.value }, `Current release is <b>${esc(releaseName(e.target.value || currentReleaseId({}, releases())))}</b>`));
    $$("[data-rel-date]", view).forEach((inp) => inp.addEventListener("change", () => {
      saveS({ releaseDates: { ...(store.state.settings.releaseDates || {}), [inp.dataset.relDate]: inp.value } }, `${esc(releaseName(inp.dataset.relDate))} date saved`);
    }));
    $$("[data-first-for]", view).forEach((inp) => inp.addEventListener("change", () => {
      const v = inp.value.trim();
      const firstNames = { ...(store.state.settings.firstNames || {}) };
      if (v) firstNames[inp.dataset.firstFor] = v; else delete firstNames[inp.dataset.firstFor];
      saveS({ firstNames }, v ? `Short name is <b>${esc(v)}</b>` : "Short name reset");
    }));
    $$("[data-template]", view).forEach((inp) => inp.addEventListener("change", () => saveS({ templates: { ...store.state.settings.templates, [inp.dataset.template]: inp.value.trim() } }, "Comment template saved")));
    // (redrawn at once: the page isn't redrawn by itself while one of its fields has the focus)
    const saveTeam = (id, change) => {
      const t = store.state.settings.projectTeams[id] || { lead: "", members: [] };
      saveS({ projectTeams: { [id]: { ...t, ...change(t) } } }, `<b>${esc(projectName(id))}</b> team saved`).then(() => {
        if (current.route !== "settings" || pageEl.hidden) return;
        keepPosition(() => render());
        const el = $(`[data-team-add="${CSS.escape(id)}"]`); if (el) el.focus({ preventScroll: true });
      });
    };
    $$("[data-team-lead]", view).forEach((x) => x.addEventListener("change", () => saveTeam(x.dataset.teamLead, () => ({ lead: x.value }))));
    $$("[data-team-add]", view).forEach((x) => x.addEventListener("change", () => { if (x.value) saveTeam(x.dataset.teamAdd, (t) => ({ members: [...t.members, x.value] })); }));
    $$("[data-team-rm]", view).forEach((b) => b.addEventListener("click", () => saveTeam(b.closest("[data-team]").dataset.team, (t) => ({ members: t.members.filter((m) => m !== b.dataset.teamRm) }))));
    const add = $("#st-sprint-add");
    if (add) add.addEventListener("click", () => {
      const name = $("#st-sprint-name").value.trim();
      if (!name) { $("#st-sprint-name").focus(); return; }
      store.addSprint({ name, start: $("#st-sprint-start").value, end: $("#st-sprint-end").value }).then(() => toast(`<b>${esc(name)}</b> added`)).catch(fail);
    });
    const pv = $("#st-preview");
    if (pv) pv.addEventListener("click", () => openTask(null));
  }

  // (i) tips render in one floating bubble on <body>, placed above the icon
  // (or below if there's no room) and kept inside the window, so a scrolling
  // modal or the screen edge never cuts them off. Only on this page: the rest
  // of the console keeps its own CSS tooltips.
  function initTips() {
    const bubble = document.createElement("div");
    bubble.className = "kb-tip-bubble";
    bubble.setAttribute("role", "tooltip");
    bubble.hidden = true;
    document.body.appendChild(bubble);
    let current = null, shownAt = 0;
    const mine = (b) => b && (pageEl.contains(b) || $("#task-backdrop").contains(b));
    const show = (b) => {
      if (current !== b) shownAt = Date.now();
      current = b;
      bubble.textContent = b.dataset.tip;
      bubble.hidden = false;
      const r = b.getBoundingClientRect(), w = bubble.offsetWidth, h = bubble.offsetHeight, m = 8;
      let left = r.left + r.width / 2 - w / 2;
      left = Math.max(m, Math.min(left, innerWidth - w - m));
      let top = r.top - h - 8;
      if (top < m) top = r.bottom + 8;
      top = Math.max(m, Math.min(top, innerHeight - h - m));
      bubble.style.left = left + "px"; bubble.style.top = top + "px";
    };
    const hide = () => { bubble.hidden = true; current = null; };
    const tipOf = (e) => { const b = e.target.closest && e.target.closest(".info-tip"); return mine(b) ? b : null; };
    document.addEventListener("pointerover", (e) => { const b = tipOf(e); if (b) show(b); else if (current && !e.target.closest(".kb-tip-bubble")) hide(); });
    document.addEventListener("focusin", (e) => { const b = tipOf(e); if (b) show(b); });
    document.addEventListener("focusout", (e) => { if (tipOf(e)) hide(); });
    document.addEventListener("click", (e) => {
      const b = tipOf(e);
      if (b) { e.preventDefault(); e.stopPropagation(); if (current === b && !bubble.hidden && Date.now() - shownAt > 400) hide(); else show(b); }
      else if (current) hide();
    }, true);
    addEventListener("scroll", hide, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
    // A comment's reaction names who gave it (KB-MOD-3b): on hover and keyboard focus, and after a tap. Its press
    // is its own, so it is handled apart from the (i)s, after them (they put away whatever is showing); with nobody to
    // name it shows nothing.
    const reactOf = (e) => { const b = e.target.closest && e.target.closest(".kb-react"); return mine(b) ? b : null; };
    let react = null;
    const showReact = (b) => { react = b; if (b.dataset.tip) show(b); else hide(); };
    document.addEventListener("pointerover", (e) => { react = null; const b = reactOf(e); if (b) showReact(b); });
    document.addEventListener("focusin", (e) => { const b = reactOf(e); if (b && b.matches(":focus-visible")) showReact(b); });
    document.addEventListener("focusout", (e) => { if (reactOf(e)) { react = null; hide(); } });
    document.addEventListener("click", (e) => { react = null; const b = reactOf(e); if (b) showReact(b); }, true);
    document.addEventListener("kb-tip-refresh", () => { if (react && react.isConnected) showReact(react); });
  }

  // ── Staff summary card (KB-LANE-2) ──────────────────────────────────────
  // Resting the mouse on a staff member's filter chip or swimlane header (or
  // reaching it with the keyboard) shows where their work stands: counts per
  // column (epics apart) and every move of the last 7 days, from each
  // ticket's activity log. The counts come from the cards the board holds; the
  // moves from the activity logs, read on the first hover and kept per
  // ticket until its card changes. A touch screen has no hover: there each
  // chip and header carries an (i), and a tap on it opens the card; a tap on
  // the rest of the chip or header filters or collapses as before.
  const STAFF_CARD_DELAY_MS = 250, STAFF_CARD_GRACE_MS = 250, STAFF_LOG_LINES = 30, STAFF_READS_AT_ONCE = 6, STAFF_PRESS_ROOM = 40;
  const staffLogs = new Map(); // ticket key → { stamp, p: Promise<{ log }> }
  const staffCard = { el: null, anchor: null, title: null, person: "", kind: "", timer: 0, hideTimer: 0, seq: 0, loads: 0, pressed: null };
  function staffLogOf(t) {
    const stamp = t.updated || "";
    const hit = staffLogs.get(t.key);
    if (hit && hit.stamp === stamp) return hit.p;
    const p = (async () => {
      let log = await store.readActivity(t.key, STAFF_LOG_LINES);
      // A busy ticket: the newest lines do not reach back the whole window, so read the rest. No move is left out.
      const since = Date.now() - STAFF_RECENT_DAYS * 86400000;
      if (log.length >= STAFF_LOG_LINES && log.every((a) => !a.at || new Date(a.at).getTime() >= since)) log = await store.readActivity(t.key, 0);
      return { log };
    })();
    const entry = { stamp, p, value: null };
    staffLogs.set(t.key, entry);
    p.then((v) => { entry.value = v; }, () => { if (staffLogs.get(t.key) === entry) staffLogs.delete(t.key); });
    return p;
  }
  // The logs the card needs, a few reads at a time; onEach redraws as they arrive.
  async function loadStaffLogs(keys, onEach) {
    const queue = keys.slice();
    const worker = async () => {
      while (queue.length) {
        const key = queue.shift();
        const t = state.tasks.find((x) => x.key === key);
        if (!t) continue;
        try { await staffLogOf(t); } catch (err) { console.warn("staff kanban: activity read failed", key, err); }
        onEach();
      }
    };
    await Promise.all(Array.from({ length: Math.min(STAFF_READS_AT_ONCE, queue.length) }, worker));
  }
  // What has been read so far, as staffSummary takes it.
  function staffLogsRead(keys) {
    const activity = {};
    for (const key of keys) {
      const v = (staffLogs.get(key) || {}).value;
      if (v) activity[key] = v.log;
    }
    return { activity };
  }
  const staffWhen = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? "" : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
  function staffAnchorOf(target) {
    const el = target && target.closest && target.closest('.kb-person-chip[data-person], .kb-lane-head, #kb-lane-pin');
    if (!el || !pageEl.contains(el)) return null;
    const person = el.matches(".kb-person-chip") ? el.dataset.person : el.id === "kb-lane-pin" ? el.dataset.lane : (el.closest(".kb-lane") || {}).dataset?.lane;
    if (!person || person === "none") return null;
    return { el, person, kind: el.matches(".kb-person-chip") ? "chip" : "lane" };
  }
  // The element the card hangs from, found again after a redraw replaced it.
  function staffAnchorEl() {
    const id = CSS.escape(staffCard.person);
    if (staffCard.kind === "chip") return $(`.kb-person-chip[data-person="${id}"]`);
    const pin = $("#kb-lane-pin");
    return (pin && !pin.hidden && pin.dataset.lane === staffCard.person ? pin : null) || $(`.kb-lane[data-lane="${id}"] > .kb-lane-head`);
  }
  function hideStaffCard() {
    clearTimeout(staffCard.timer); clearTimeout(staffCard.hideTimer);
    staffCard.seq++; staffCard.loads = 0;
    if (staffCard.anchor && staffCard.title != null) { staffCard.anchor.title = staffCard.title; }
    if (staffCard.anchor) staffCard.anchor.removeAttribute("aria-describedby");
    staffCard.anchor = null; staffCard.title = null; staffCard.person = ""; staffCard.kind = "";
    if (staffCard.el) staffCard.el.hidden = true;
  }
  function placeStaffCard() {
    const el = staffCard.el, a = staffCard.anchor;
    if (!el || el.hidden || !a || !a.isConnected) return;
    const r = a.getBoundingClientRect(), m = 8, gap = 6;
    el.style.maxHeight = "";
    const w = el.offsetWidth;
    let h = el.offsetHeight;
    const left = Math.max(m, Math.min(r.left, innerWidth - w - m));
    // Below the name, else above it; where neither has room (an iPad turned to landscape, a long card)
    // it takes the roomier side and scrolls inside, so it stays in the window and off the name.
    const below = innerHeight - m - (r.bottom + gap), above = r.top - gap - m;
    let under = true;
    if (h > below) {
      if (h <= above) under = false;
      else {
        under = below >= above;
        const room = Math.max(120, Math.floor(under ? below : above));
        el.style.maxHeight = `${room}px`;
        h = el.offsetHeight;
      }
    }
    const top = under ? r.bottom + gap : r.top - gap - h;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(m, Math.min(top, innerHeight - m - h)))}px`;
  }
  function staffTicketHTML(key, title, line) {
    return `<li><button type="button" class="kb-staff-ticket" data-key="${esc(key)}"><span class="kb-staff-ticket-top"><b>${esc(key)}</b><span class="kb-staff-ticket-title">${esc(title)}</span></span><span class="kb-staff-ticket-line">${line}</span></button></li>`;
  }
  function drawStaffCard() {
    const el = staffCard.el, person = staffCard.person;
    if (!el || el.hidden || !person) return;
    const read = staffLogsRead(staffSummaryKeys(state.tasks, person));
    const s = staffSummary(state.tasks, person, read);
    const loading = s.pending > 0 && staffCard.loads > 0;
    const head = `<div class="kb-staff-head">${avatar(person)}<b class="kb-staff-name">${esc(fullName(person))}</b><span class="kb-none">${s.total === 1 ? "1 ticket" : `${s.total} tickets`}</span></div>`;
    if (!s.total && !s.handed.total) {
      el.innerHTML = `${head}<p class="kb-none kb-staff-empty">No tickets assigned</p>`;
      placeStaffCard();
      return;
    }
    const rows = STAFF_COLUMNS.map((k) => `<tr data-status="${k}"><th scope="row">${esc(STATUS_LABEL[k])}</th><td>${s.counts.tasks[k]}</td><td>${s.counts.epics[k]}</td></tr>`).join("")
      + `<tr data-status="done" class="kb-staff-done"><th scope="row">Completed · last ${STAFF_RECENT_DAYS} days</th><td>${s.completed.tasks}</td><td>${s.completed.epics}</td></tr>`;
    const counts = `<table class="kb-staff-counts"><thead><tr><th scope="col"><span class="visually-hidden">Column</span></th><th scope="col">Tasks &amp; bugs</th><th scope="col">Epics</th></tr></thead><tbody>${rows}</tbody></table>`;
    // Tickets this person handed over for testing (KB-BOARD-5 gave them to a tester): counted apart from
    // the columns, which say what the person holds now, and listed in the movement with who has them.
    const handedParts = [[s.handed.testing, "in testing"], [s.handed.approved, "approved"], [s.handed.completed, `completed in the last ${STAFF_RECENT_DAYS} days`]].filter(([n]) => n).map(([n, label]) => `${n} ${label}`);
    const handed = s.handed.total ? `<p class="kb-staff-handed" data-handed="${s.handed.total}"><span>Handed over for testing</span><b>${esc(handedParts.join(" · "))}</b></p>` : "";
    const moveLine = (m) => `${esc(m.fromLabel)} → ${esc(m.toLabel)}${m.sentBack ? ' · <span class="kb-staff-back">Needs more work</span>' : ""}${m.heldBy ? `<span class="kb-none kb-staff-held"> · with ${esc(fullName(m.heldBy))}</span>` : ""}<span class="kb-none"> · ${esc(staffWhen(m.at))}</span>`;
    const moves = s.moves.length
      ? `<ul class="kb-staff-list">${s.moves.map((m) => staffTicketHTML(m.key, m.title, moveLine(m))).join("")}</ul>${loading ? '<p class="kb-none kb-staff-loading">Loading…</p>' : ""}`
      : `<p class="kb-none kb-staff-empty">${loading ? "Loading…" : `No moves in the last ${STAFF_RECENT_DAYS} days`}</p>`;
    el.innerHTML = `${head}${counts}${handed}
      <section class="kb-staff-sec" data-sec="moves"><h4>Recent movement · last ${STAFF_RECENT_DAYS} days</h4>${moves}</section>`;
    placeStaffCard();
  }
  function showStaffCard(anchor) {
    clearTimeout(staffCard.timer); clearTimeout(staffCard.hideTimer);
    if (staffCard.person === anchor.person && staffCard.anchor === anchor.el && staffCard.el && !staffCard.el.hidden) return;
    hideStaffCard();
    if (!staffCard.el) {
      const el = staffCard.el = document.createElement("div");
      el.className = "kb-staff-card"; el.id = "kb-staff-card"; el.setAttribute("role", "dialog"); el.hidden = true;
      el.addEventListener("pointerenter", () => clearTimeout(staffCard.hideTimer));
      el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") armStaffHide(); });
      el.addEventListener("click", (e) => {
        const b = e.target.closest(".kb-staff-ticket");
        if (!b) return;
        hideStaffCard();
        openCard(b.dataset.key, e);
      });
      el.addEventListener("focusout", (e) => { if (!el.contains(e.relatedTarget) && !(staffCard.anchor && staffCard.anchor.contains(e.relatedTarget))) hideStaffCard(); });
      document.body.appendChild(el);
    }
    staffCard.person = anchor.person; staffCard.kind = anchor.kind; staffCard.anchor = anchor.el;
    // The card says the name: the chip's own tooltip would cover it.
    staffCard.title = anchor.el.hasAttribute("title") ? anchor.el.title : null;
    if (staffCard.title != null) anchor.el.removeAttribute("title");
    anchor.el.setAttribute("aria-describedby", "kb-staff-card");
    staffCard.el.setAttribute("aria-label", `${fullName(anchor.person)}: summary`);
    staffCard.el.innerHTML = "";
    staffCard.el.hidden = false;
    const seq = staffCard.seq;
    loadStaffCard(anchor.person, seq);
  }
  // Draws the card now from what is held, and again as each log it still needs arrives.
  function loadStaffCard(person, seq) {
    staffCard.loads++;
    drawStaffCard();
    loadStaffLogs(staffSummaryKeys(state.tasks, person), () => { if (seq === staffCard.seq) drawStaffCard(); })
      .finally(() => { if (seq === staffCard.seq) { staffCard.loads--; drawStaffCard(); } });
  }
  function armStaffHide() {
    clearTimeout(staffCard.timer); clearTimeout(staffCard.hideTimer);
    if (staffCard.el && !staffCard.el.hidden) staffCard.hideTimer = setTimeout(hideStaffCard, STAFF_CARD_GRACE_MS);
  }
  // The board changed while the card is open (a move, a new ticket): draw it again from the cards,
  // reading the log of any ticket whose card has moved on.
  function refreshStaffCard() {
    if (!staffCard.el || staffCard.el.hidden || !staffCard.person) return;
    if (pageEl.hidden || root.dataset.page !== "staff-kanban") { hideStaffCard(); return; }
    if (!staffCard.anchor || !staffCard.anchor.isConnected) {
      const a = staffAnchorEl();
      if (!a) { hideStaffCard(); return; }
      staffCard.anchor = a;
      staffCard.title = a.hasAttribute("title") ? a.title : staffCard.title;
      a.removeAttribute("title");
      a.setAttribute("aria-describedby", "kb-staff-card");
    }
    const seq = staffCard.seq;
    loadStaffCard(staffCard.person, seq);
  }
  // A touch screen shows each staff name's (i): one with any touch input, or once a finger has touched it.
  const staffTouch = () => document.documentElement.classList.add("kb-touch");
  const staffInfoOf = (target) => {
    const i = target && target.closest && target.closest(".kb-staff-info");
    return i && pageEl.contains(i) ? i : null;
  };
  function initStaffCard() {
    try { if (navigator.maxTouchPoints > 0 || matchMedia("(any-pointer: coarse)").matches) staffTouch(); } catch { /* no matchMedia: wait for a touch */ }
    // A tap on a name's (i) opens that person's card, or closes it when it is the one open. The click
    // stops here, so the chip does not filter and the lane does not fold; never while a ticket is dragged.
    document.addEventListener("click", (e) => {
      const i = staffInfoOf(e.target);
      if (!i) return;
      // (immediate: the "a click elsewhere closes it" listener below is on document too)
      e.preventDefault(); e.stopImmediatePropagation();
      const a = staffAnchorOf(i);
      if (!a || (drag && drag.active) || suppressClick) return;
      if (staffCard.el && !staffCard.el.hidden && staffCard.person === a.person && staffCard.anchor === a.el) { hideStaffCard(); return; }
      showStaffCard(a);
    }, true);
    document.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse") return;
      if (staffCard.el && staffCard.el.contains(e.target)) { clearTimeout(staffCard.hideTimer); return; }
      // Never while a button is held: a card being dragged passes over names on its way to a lane.
      if (e.buttons || (drag && drag.active)) { clearTimeout(staffCard.timer); return; }
      // Just after a press (a click on a name to filter by it or collapse its lane, which redraws what is
      // under the pointer) no card opens until the pointer has really moved away from where it pressed.
      const pr = staffCard.pressed;
      if (pr && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) < STAFF_PRESS_ROOM) { clearTimeout(staffCard.timer); return; }
      staffCard.pressed = null;
      const a = staffAnchorOf(e.target);
      if (!a) { clearTimeout(staffCard.timer); armStaffHide(); return; }
      if (staffCard.el && !staffCard.el.hidden && staffCard.person === a.person && staffCard.anchor === a.el) { clearTimeout(staffCard.hideTimer); return; }
      clearTimeout(staffCard.timer);
      staffCard.timer = setTimeout(() => showStaffCard(a), STAFF_CARD_DELAY_MS);
    });
    // Keyboard focus shows it too; focus from a click or tap does not.
    document.addEventListener("focusin", (e) => {
      const a = staffAnchorOf(e.target);
      if (!a || e.target !== a.el) return;
      let keyboard = false;
      try { keyboard = a.el.matches(":focus-visible"); } catch { /* no :focus-visible: hover only */ }
      if (keyboard) showStaffCard(a);
    });
    document.addEventListener("focusout", (e) => {
      if (!staffCard.anchor || e.target !== staffCard.anchor) return;
      if (staffCard.el && staffCard.el.contains(e.relatedTarget)) return;
      hideStaffCard();
    });
    // A press anywhere else (a click on the name itself, the start of a drag) closes it at once, and
    // cancels one about to open, so it is never in the way of what the press is for.
    // (a press on the open card's own (i) leaves it to the tap, which closes it)
    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch" || e.pointerType === "pen") staffTouch();
      clearTimeout(staffCard.timer);
      staffCard.pressed = { x: e.clientX, y: e.clientY };
      const i = staffInfoOf(e.target), mineI = i && staffCard.anchor && staffCard.anchor.contains(i);
      if (staffCard.el && !staffCard.el.hidden && !staffCard.el.contains(e.target) && !mineI) hideStaffCard();
    }, true);
    // A click on the chip or the lane header does what it always did (filter, collapse); the card goes.
    document.addEventListener("click", (e) => {
      if (!staffCard.el || staffCard.el.hidden || staffCard.el.contains(e.target)) return;
      hideStaffCard();
    }, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && staffCard.el && !staffCard.el.hidden) hideStaffCard(); });
    // A scroll moves the card with its name; once the name has gone off screen, the card goes too.
    addEventListener("scroll", (e) => {
      if (!staffCard.el || staffCard.el.hidden || (e.target instanceof Node && staffCard.el.contains(e.target))) return;
      const a = staffCard.anchor, r = a && a.isConnected ? a.getBoundingClientRect() : null;
      if (!r || !r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) hideStaffCard();
      else placeStaffCard();
    }, true);
    // The pointer left the window.
    document.addEventListener("pointerout", (e) => { if (e.pointerType === "mouse" && !e.relatedTarget) armStaffHide(); });
    addEventListener("resize", () => placeStaffCard());
  }

  // Filters panel: a click anywhere else closes it.
  document.addEventListener("click", (e) => {
    if (pageEl.hidden || !filtersOpen || e.target.closest("#kb-filter-panel, #kb-filter-toggle")) return;
    filtersOpen = false;
    const fp = $("#kb-filter-panel"); if (fp) fp.hidden = true;
    const ft = $("#kb-filter-toggle"); if (ft) ft.setAttribute("aria-expanded", "false");
  });
  // Pinned headers sit under the console's topbar while it's on screen.
  const measure = () => { const tb = $(".topbar"); if (tb) root.style.setProperty("--sticky-topbar-h", tb.offsetHeight + "px"); };
  addEventListener("resize", measure); measure();

  // ── Boot ────────────────────────────────────────────────────────────────
  initModal();
  initDrag();
  initTips();
  initStaffCard();
  store.start();
  // Locks only change what the board's cards and an open ticket show: redraw those, and only on a change.
  if (store.watchLocks) store.watchLocks((m) => {
    const was = locks;
    locks = m;
    if (!was.size && !m.size) return;
    try {
      if (!pageEl.hidden && current.route === "kanban" && $("#kb-board")) renderKanbanBoard();
      redrawDeps();
    } catch (e) { console.warn("staff kanban: locks redraw", e); }
  });
  return {
    show, hide,
    refresh: () => renderCurrent(),
    // Opens a ticket by key from elsewhere in the console (Command-K).
    openTask: (key) => openTaskByKey(key),
    store,
  };
}
