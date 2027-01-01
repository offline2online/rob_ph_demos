// GENERATED from public/js/kanban/kanban-core.js by test/kanban-core-copy.mjs.
// Do not edit: change the source and run  node test/kanban-core-copy.mjs --write
"use strict";
// Staff Kanban: the pure rules of the board, shared by the page
// (kanban-page.js), its data layer (kanban-store.js), the MCP tools
// (functions/kanban-mcp.js keeps a CommonJS copy, checked against this file
// by test/kanban-core.test.mjs) and the tests. No DOM, no Firebase.
//
// Spec: kanban-staff-board/REQUIREMENTS.md. Reference behaviour: the
// signed-off prototype in kanban-staff-board/prototype/js/kanban.js, which
// these functions were lifted from.

const STATUSES = [
  { key: "backlog", label: "Backlog", short: "Backlog" },
  { key: "ready-for-dev", label: "Ready for Dev", short: "Ready for Dev" },
  { key: "in-progress", label: "In Progress", short: "In Progress" },
  { key: "ready-for-testing", label: "Ready for Testing", short: "Testing" },
  { key: "approved", label: "Approved for Deployment", short: "Approved" },
  { key: "done", label: "Completed / Withdrawn", short: "Completed" },
];
const STATUS_KEYS = STATUSES.map((s) => s.key);
const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));
// A ticket in the last column is either completed or withdrawn (its resolution).
const RESOLUTIONS = [
  { key: "completed", label: "Completed", icon: "check_circle" },
  { key: "withdrawn", label: "Withdrawn", icon: "block" },
];
const TYPES = [
  { key: "task", label: "Task", icon: "check_box" },
  { key: "bug", label: "Bug", icon: "bug_report" },
  { key: "epic", label: "Epic", icon: "bolt" },
];
const PRIORITIES = [
  { key: "highest", label: "Highest", icon: "keyboard_double_arrow_up" },
  { key: "high", label: "High", icon: "keyboard_arrow_up" },
  { key: "medium", label: "Medium", icon: "drag_handle" },
  { key: "low", label: "Low", icon: "keyboard_arrow_down" },
  { key: "lowest", label: "Lowest", icon: "keyboard_double_arrow_down" },
];
const LINK_TYPES = ["blocks", "is blocked by", "relates to", "duplicates", "is duplicated by"];
// A link is stored on both tickets (KB-TASK-5): "A blocks B" is {blocks, B} on
// A and {is blocked by, A} on B, written in one batch.
const INVERSE_LINK = { blocks: "is blocked by", "is blocked by": "blocks", "relates to": "relates to", duplicates: "is duplicated by", "is duplicated by": "duplicates" };
const linkId = (l) => `${l.type}|${l.key}`;
// What changed between two link lists: { added, removed } (each { type, key }).
function linkChanges(before, after) {
  const was = new Map((before || []).map((l) => [linkId(l), l])), now = new Map((after || []).map((l) => [linkId(l), l]));
  return { added: [...now].filter(([k]) => !was.has(k)).map(([, l]) => l), removed: [...was].filter(([k]) => !now.has(k)).map(([, l]) => l) };
}
// The entry the other ticket of a link carries.
const inverseOf = (selfKey, l) => ({ type: INVERSE_LINK[l.type], key: selfKey });

// Core fields are always on the form; optional ones follow Kanban settings.
const CORE_FIELDS = [
  { key: "title", label: "Title", lockRequired: true },
  { key: "description", label: "Description" },
  { key: "reporter", label: "Reporter" },
  { key: "assignee", label: "Assignee" },
  { key: "status", label: "Status", lockRequired: true },
  { key: "release", label: "Release" },
  { key: "estimate", label: "Estimate" },
];
const OPTIONAL_FIELDS = [
  { key: "type", label: "Type" },
  { key: "priority", label: "Priority" },
  { key: "sprint", label: "Sprint" },
  { key: "project", label: "Project" },
  { key: "due", label: "Due date" },
  { key: "logged", label: "Time logged" },
  { key: "labels", label: "Labels" },
  { key: "comments", label: "Comments" },
  { key: "attachments", label: "Attachments", lockShow: true },
  { key: "epic", label: "Parent" },
  { key: "links", label: "Linked tickets" },
  { key: "flag", label: "Flag" },
];
const FIELD_LABEL = Object.fromEntries([...CORE_FIELDS, ...OPTIONAL_FIELDS].map((f) => [f.key, f.label]));
const FIELD_KEYS = [...CORE_FIELDS, ...OPTIONAL_FIELDS].map((f) => f.key);

function defaultFields() {
  return {
    title: { show: true, required: true }, description: { show: true, required: false },
    reporter: { show: true, required: true }, assignee: { show: true, required: false },
    status: { show: true, required: true }, release: { show: true, required: false },
    estimate: { show: true, required: false },
    type: { show: true, required: true }, priority: { show: true, required: false },
    sprint: { show: false, required: false }, project: { show: true, required: false }, due: { show: false, required: false },
    logged: { show: true, required: false }, labels: { show: false, required: false },
    comments: { show: true, required: false }, attachments: { show: true, required: false },
    links: { show: false, required: false },
    epic: { show: true, required: false }, flag: { show: true, required: false },
  };
}

// Compare dotted versions numerically ("4.9" before "4.12"); unversioned last.
function cmpVersion(a, b) {
  const pa = String(a || "").match(/\d+/g), pb = String(b || "").match(/\d+/g);
  if (!pa || !pb) return pa ? -1 : pb ? 1 : 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (+pa[i] || 0) - (+pb[i] || 0);
    if (d) return d;
  }
  return 0;
}
// The current release: the one an admin chose, else the earliest release not
// yet live by version. releases: [{id, version, released, order?}].
function currentReleaseId(settings, releases = []) {
  const chosen = settings && settings.currentRelease;
  if (chosen) return chosen;
  const open = releases.filter((r) => !r.released);
  open.sort((a, b) => cmpVersion(a.version, b.version) || (Number(a.order) || 0) - (Number(b.order) || 0));
  return open.length ? open[0].id : "";
}

// kanbanSettings/main as stored, filled out with defaults. Core fields are
// always shown, and title / status always required, whatever was saved.
function normaliseSettings(raw) {
  const s = raw || {};
  const fields = defaultFields();
  for (const k of FIELD_KEYS) {
    const f = s.fields && s.fields[k];
    if (f && typeof f === "object") fields[k] = { show: !!f.show, required: !!f.required };
  }
  for (const f of CORE_FIELDS) fields[f.key].show = true;
  // Attachments (videos, PDFs, spreadsheets, screenshots) are always on the
  // create and edit forms, whatever was saved (KB-SET-1): a ticket has to be
  // able to carry its files from the moment it is created.
  for (const f of OPTIONAL_FIELDS) if (f.lockShow) fields[f.key].show = true;
  fields.title.required = true;
  fields.status.required = true;
  for (const k of ["comments", "attachments", "flag", "release"]) fields[k].required = false; // a ticket may have no release
  for (const k of FIELD_KEYS) if (!fields[k].show) fields[k].required = false;
  return {
    fields,
    currentRelease: typeof s.currentRelease === "string" ? s.currentRelease : "",
    releaseDates: s.releaseDates && typeof s.releaseDates === "object" ? { ...s.releaseDates } : {},
    labels: Array.isArray(s.labels) ? s.labels.filter((l) => typeof l === "string") : [],
    // How each person is named on the board (KB-PPL-1), when the first word
    // of their console name isn't it ("Lê Quang Huy" → "Huy").
    firstNames: s.firstNames && typeof s.firstNames === "object" ? { ...s.firstNames } : {},
    templates: cleanTemplates(s.templates),
    projectTeams: cleanTeams(s.projectTeams),
    // Stamped by the server's links backfill once every stored link has its other side.
    linksTwoSidedAt: s.linksTwoSidedAt ? s.linksTwoSidedAt : null,
  };
}

const res = (t) => (t && t.status === "done" ? (t.resolution === "withdrawn" ? "withdrawn" : "completed") : null);
const statusLabel = (status, resolution) => (status === "done" ? (resolution === "withdrawn" ? "Withdrawn" : "Completed") : STATUS_LABEL[status] || status);
const statusShort = (t) => (t.status === "done" ? statusLabel("done", res(t)) : (STATUSES.find((s) => s.key === t.status) || { short: t.status }).short);
const typeOf = (k) => TYPES.find((t) => t.key === k) || TYPES[0];
const prioOf = (k) => PRIORITIES.find((p) => p.key === k) || PRIORITIES[2];
const remaining = (t) => (t.status === "done" ? 0 : Math.max((+t.estimate || 0) - (+t.logged || 0), 0));
const keyNumber = (key) => { const m = /^PH-(\d+)$/i.exec(String(key || "")); return m ? +m[1] : null; };
const keyOf = (n) => `PH-${n}`;

// Every ticket has its own address, #staff-kanban/ticket/PH-123 (KB-LINK-1):
// the PH key, never a database id, so it can be read, shared and edited.
const ticketSub = (key) => `ticket/${encodeURIComponent(key)}`;
const ticketHash = (key) => `#staff-kanban/${ticketSub(key)}`;
// What a ticket address names. null when `sub` isn't a ticket address; else
// { key, raw }: key is the PH key ("PH-124" from "PH-124", "ph-124" or "124")
// or "" when what was typed can't be a key, raw is what was typed.
function ticketFromSub(sub) {
  const m = /^ticket(?:\/(.*))?$/.exec(String(sub || ""));
  if (!m) return null;
  let raw = m[1] || "";
  try { raw = decodeURIComponent(raw); } catch (e) { /* a stray %: shown as typed */ }
  raw = raw.trim().replace(/\/+$/, "");
  const k = /^(?:PH-?)?0*(\d{1,9})$/i.exec(raw);
  return { key: k ? keyOf(+k[1]) : "", raw };
}

// Durations are stored as hours (a number), kept to the minute: 10m is 1/6.
// Whole minutes in an hours value (10m stored as 1/6 → 10).
const toMins = (h) => Math.round(+h * 60);
// Hours to "10m", "3h", "1h 30m", "12h 30m"; 0 → "0h". Days are not shown.
function fmtH(h) {
  if (h == null || h === "" || isNaN(h)) return "—";
  const m = toMins(h);
  if (m === 0) return "0h";
  const sign = m < 0 ? "-" : "", a = Math.abs(m), hh = Math.floor(a / 60), mm = a % 60;
  return sign + [hh ? `${hh}h` : "", mm ? `${mm}m` : ""].filter(Boolean).join(" ");
}
const DUR_UNIT = { d: 8, day: 8, days: 8, h: 1, hr: 1, hrs: 1, hour: 1, hours: 1, m: 1 / 60, min: 1 / 60, mins: 1 / 60, minute: 1 / 60, minutes: 1 / 60 };
// "1d 4h", "6h", "10m", "45 min", "1h 30m", "1.5h", "1.5" (hours) → hours, to the
// minute (1d = 8h); "" → null; nonsense → NaN. unit "m" reads a bare number as
// minutes (the ticket panel's unit switch); a unit typed in the text always wins.
function parseDur(str, unit) {
  const s = String(str == null ? "" : str).trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s) || /^\.\d+$/.test(s)) return unit === "m" ? Math.round(+s) / 60 : Math.round(+s * 60) / 60;
  let total = 0, matched = false;
  const rest = s.replace(/(\d+(?:\.\d+)?|\.\d+)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m)(?![a-z])/g, (_, n, u) => { matched = true; total += +n * DUR_UNIT[u]; return ""; });
  if (!matched || rest.replace(/[\s,]|\band\b/g, "")) return NaN;
  return Math.round(total * 60) / 60;
}
// Hours as a bare number in the panel's unit: "m" → whole minutes ("20"),
// "h" → hours to 2 places ("0.33", "1.5", "3").
function fmtUnit(h, unit) {
  if (h == null || h === "" || isNaN(h)) return "";
  const m = toMins(h);
  return unit === "m" ? String(m) : String(+(m / 60).toFixed(2));
}

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function fmtDate(iso, opts) {
  if (!iso) return "";
  const d = new Date(iso.length <= 10 ? iso + "T12:00:00" : iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("en-GB", opts || { day: "numeric", month: "short" });
}
function daysBetween(aIso, bDate) {
  const a = new Date(aIso + "T12:00:00");
  const b = new Date(bDate); b.setHours(12, 0, 0, 0);
  return Math.round((a - b) / 86400000);
}
function workingDaysUntil(iso, today) {
  if (!iso) return 0;
  const end = new Date(iso + "T12:00:00");
  let n = 0;
  for (let d = new Date(today); d < end; d.setDate(d.getDate() + 1)) { const w = d.getDay(); if (w && w !== 6) n++; }
  return n;
}

// Rank between two neighbours in a column (cards are ordered by rank).
function rankBetween(prev, next) {
  if (prev == null && next == null) return 10;
  if (prev == null) return next - 10;
  if (next == null) return prev + 10;
  return (prev + next) / 2;
}

// KB-BOARD-3: every column, on the plain board and in each staff swimlane,
// lists its tickets by priority, Highest first (a ticket with no priority
// counts as Medium), then by rank: the manual drag order within one priority.
const prioRank = (t) => { const i = PRIORITIES.findIndex((p) => p.key === (t && t.priority)); return i < 0 ? 2 : i; };
// KB-BOARD-5a: a ticket sent back from testing ("Needs more work") is drawn
// above every other ticket in its column. Stamped tickets go by rank alone, not
// priority, so the one sent back last (given the lowest rank) is first.
const needsWork = (t) => !!(t && t.needsMoreWork && typeof t.needsMoreWork === "object");
// KB-BOARD-3b: Ready for Testing groups its tickets by type before priority:
// bugs first, then tasks (and any other type), then epics at the bottom.
const TESTING_TYPE_ORDER = { bug: 0, task: 1, epic: 2 };
const typeBand = (t) => (t && t.status === "ready-for-testing" ? (Object.prototype.hasOwnProperty.call(TESTING_TYPE_ORDER, t.type) ? TESTING_TYPE_ORDER[t.type] : 1) : 0);
const boardBand = (t) => (needsWork(t) ? 0 : 100 + typeBand(t) * 10 + prioRank(t));
const byBoardOrder = (a, b) => boardBand(a) - boardBand(b) || (Number(a.rank) || 0) - (Number(b.rank) || 0);
// A drop at position idx of a column in board order (the dragged ticket left
// out) takes its rank from the nearest tickets of its own priority on each
// side, so a drop among another priority lands at the edge of its own: a drag
// never changes a ticket's priority, and the column stays sorted.
function dropNeighbours(list, idx, task) {
  const p = boardBand(task);
  let prev = null, next = null;
  for (let i = Math.min(idx, list.length) - 1; i >= 0; i--) if (boardBand(list[i]) === p) { prev = list[i]; break; }
  for (let i = Math.max(idx, 0); i < list.length; i++) if (boardBand(list[i]) === p) { next = list[i]; break; }
  return { prev, next };
}

// ── People: one person, several sign-in addresses ────────────────────────
// An alias is a second address the same person signs in with. The board
// never lists it as a person of its own: anything that names it (assignee,
// reporter, a mention, the signed-in agent) means the canonical address.
// No address is written here: the map is configuration, loaded at run time
// from consoleConfig/identity.personAliases (written only by
// scripts/set-owner-claim.js) and handed in through setPersonAliases().
// Never hard-code a person's address in this repo (root CLAUDE.md).
const PERSON_ALIASES = {};
function setPersonAliases(map) {
  for (const k of Object.keys(PERSON_ALIASES)) delete PERSON_ALIASES[k];
  if (map && typeof map === "object") {
    for (const [k, v] of Object.entries(map)) {
      const from = String(k || "").trim().toLowerCase();
      const to = String(v || "").trim().toLowerCase();
      if (from && to && from !== to && from.includes("@") && to.includes("@")) PERSON_ALIASES[from] = to;
    }
  }
  return PERSON_ALIASES;
}
function canonicalEmail(e) {
  const v = String(e == null ? "" : e).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PERSON_ALIASES, v) ? PERSON_ALIASES[v] : v;
}
// ── Reactions on a ticket or a comment (KB-MOD-3b) ───────────────────────
// Stored on it as { like: [address], rocket: [address], … }; firestore.rules (kanbanReactionsOk) lets a
// person add or take away only their own. Counted per person, whichever of their addresses is stored (KB-PPL-3).
const REACTIONS = [
  { key: "like", label: "Like", icon: "thumb_up" },
  { key: "rocket", label: "Rocket", icon: "rocket_launch" },
  { key: "lightning", label: "Lightning", hint: "Fast turnaround", icon: "bolt" },
  { key: "speech", label: "Speech bubble", hint: "Great communication", icon: "chat_bubble" },
  { key: "lightbulb", label: "Lightbulb", hint: "Improved beyond the ask", icon: "lightbulb" },
];
const reactionStored = (reactions, kind) => {
  const l = reactions && typeof reactions === "object" ? reactions[kind] : null;
  return Array.isArray(l) ? l.filter((e) => typeof e === "string" && e) : [];
};
// Who gave one kind, each person once, in the order they gave it.
const reactionPeople = (reactions, kind) => [...new Set(reactionStored(reactions, kind).map(canonicalEmail))];
// What pressing the button writes: { add: address }, or { remove: [addresses] } as they are stored.
function reactionToggle(reactions, kind, me) {
  const who = canonicalEmail(me);
  const mine = [...new Set(reactionStored(reactions, kind).filter((e) => canonicalEmail(e) === who))];
  return mine.length ? { remove: mine } : { add: who };
}
const isAliasEmail = (e) => Object.prototype.hasOwnProperty.call(PERSON_ALIASES, String(e == null ? "" : e).trim().toLowerCase());

// ── Status changes: the one place the testing hand-off happens ───────────
// Returns null when nothing changes, else { patch, note, activity } where
// patch holds the fields to write and activity is the line for the log.
// firstName(email) names people in the note.
// Ready for Testing hands the ticket to its designated tester (task.tester) if
// it has one, else to the person the mover chose (opts.tester). There is no
// board-wide default: with neither, the assignee is left alone.
// Needs more work (KB-BOARD-5a): opts.needsMoreWork = { reason, by, at } sends a
// ticket in Ready for Testing back to Ready for Dev (NEEDS_WORK_TO, whichever
// earlier column was asked for: Backlog is for unverified work), stamped as not
// passing testing and assigned to sendBackTo(): opts.movedBy, the person who
// last moved it to testing (sentToTestingBy), else whoever had it before. Callers
// read the column from patch.status. The stamp is cleared when the
// ticket reaches Ready for Testing again or is approved or closed. Reaching Ready
// for Testing again hands it straight back to the tester who sent it back
// (needsMoreWork.by), ahead of any designated or chosen tester. stampLine is the
// extra activity line the caller writes for either. opts.passRating = { rating, by, at }
// is how the tester rated a pass (KB-PASS-1); without one it is a plain pass.
const NEEDS_WORK_BACK = ["backlog", "ready-for-dev", "in-progress"]; // the columns a ticket keeps its stamp in
const NEEDS_WORK_TO = "ready-for-dev";
const PARENT_MOVE_NOTE = "all its child tickets are done"; // ends the line of a parent that moved itself (KB-TASK-14)
// Who last moved a ticket into Ready for Testing, read from its activity log:
// undefined when no such move is in the lines given, "" when that move was
// automatic (a parent moving itself) or not made by a person.
function sentToTestingBy(activity) {
  const last = lastTestingMove(activity);
  if (!last) return undefined;
  const who = last.itself ? "" : canonicalEmail(last.who);
  return who.includes("@") ? who : "";
}
// The newest move into Ready for Testing in an activity log: { who, itself }, where itself says it was a parent
// moving because its children were done. null when the lines given hold none.
function lastTestingMove(activity) {
  let last = null;
  for (const a of activity || []) {
    const p = parseActivity(a && a.text);
    if (p.kind !== "move" || p.to !== "ready-for-testing") continue;
    // A line the server has not stamped with its time yet is the newest.
    const n = a.at ? new Date(a.at).getTime() : NaN, ms = Number.isNaN(n) ? Infinity : n;
    if (!last || ms > last.ms) last = { ms, who: a.who, itself: p.note.endsWith(PARENT_MOVE_NOTE) };
  }
  return last && { who: last.who, itself: last.itself };
}
// Who a ticket that needs more work goes to: the person who moved it to testing,
// else whoever had it before, never its tester. Someone who moved their own
// ticket to testing and tests it themselves keeps it. "" = nobody on record.
function sendBackTo(task, by, movedBy) {
  const c = (e) => canonicalEmail(e || "");
  const mover = c(movedBy), before = c(task.previousAssignee), now = c(task.assignee);
  const testers = new Set([c(by), c(task.tester)]);
  if (before && before !== now) testers.add(now); // handed over for testing: its assignee is the tester
  return [mover, before, now].find((e) => e && !testers.has(e)) || mover;
}
function normNeedsWork(v) {
  if (!v || typeof v !== "object") return null;
  return { reason: String(v.reason == null ? "" : v.reason).trim().slice(0, 500), by: String(v.by || ""), at: String(v.at || ""), ...(v.kind === "scope" ? { kind: "scope" } : {}) };
}
// Why a ticket goes back (KB-BOARD-5b). Needs fixes is a failed test; Scope extended is new work on the same ticket
// and is not. Stored as needsMoreWork.kind, only for scope: a stamp without one needs fixes.
const SEND_BACK_KINDS = [
  { key: "fixes", label: "Needs fixes", stamp: "Needs more work" },
  { key: "scope", label: "Scope extended", stamp: "Scope extended" },
];
const sendBackKind = (stamp) => SEND_BACK_KINDS[stamp && stamp.kind === "scope" ? 1 : 0];
// ── Passing a ticket (KB-PASS-1) ─────────────────────────────────────────
// A pass is a move from Ready for Testing to Approved for Deployment or Completed; withdrawing is not one. It is
// stored on the ticket as passRating { rating, by, at }: the latest pass wins.
const PASS_RATINGS = [
  { key: "pass", label: "Pass", hint: "It passed testing", icon: "task_alt" },
  { key: "like", label: "Like", hint: "Good job", icon: "thumb_up" },
  { key: "rocket", label: "Rocket", hint: "Above and beyond: only basic testing was needed and everything passed", icon: "rocket_launch" },
];
const isPass = (from, status, resolution) => from === "ready-for-testing" && (status === "approved" || (status === "done" && resolution !== "withdrawn"));
function normPassRating(v) {
  const p = v && typeof v === "object" ? v : {};
  return { rating: PASS_RATINGS.some((r) => r.key === p.rating) ? p.rating : "pass", by: String(p.by || ""), at: String(p.at || "") };
}
// Who did the work on a ticket, for a comment template's ${AssigneeName} and the monthly counts: from Ready for
// Testing on its assignee is the tester, so whoever a send-back would go to; before that, its assignee.
const developerOf = (task, { by = "", movedBy = "" } = {}) => (["ready-for-testing", "approved", "done"].includes(task.status)
  ? sendBackTo(task, by, movedBy) : canonicalEmail(task.assignee || ""));
// Comment templates (kanbanSettings/main.templates), one per pass rating and send-back reason. An empty one posts nothing.
const TEMPLATE_MAX = 1000;
const TEMPLATE_TOKENS = ["AssigneeName", "TesterName", "TicketKey", "TicketTitle", "Reason"];
const DEFAULT_TEMPLATES = {
  pass: "Passed testing. Thanks, ${AssigneeName}.",
  like: "Good job, ${AssigneeName}! This passed testing.",
  rocket: "Above and beyond, ${AssigneeName}! Only basic testing was needed and everything passed.",
  fixes: "", scope: "",
};
const cleanTemplates = (raw) => Object.fromEntries(Object.entries(DEFAULT_TEMPLATES).map(([k, d]) => [k, raw && typeof raw[k] === "string" ? raw[k].slice(0, TEMPLATE_MAX) : d]));
// Fills ${TokenName}, whatever its capitals; a name that isn't a token is left as it was typed.
function fillTemplate(text, values) {
  const by = new Map(Object.entries(values || {}).map(([k, v]) => [k.toLowerCase(), String(v == null ? "" : v)]));
  return String(text || "").replace(/\$\{\s*(\w+)\s*\}/g, (m, k) => (by.has(k.toLowerCase()) ? by.get(k.toLowerCase()) : m)).trim();
}
// A plain-text comment as it is stored: { html, text, mentions }. The first time it names `person` ({ email, name })
// becomes an @mention, so they are told.
function commentOf(text, person) {
  const h = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const s = String(text || "").trim(), at = person && person.email && person.name ? s.indexOf(person.name) : -1;
  const cut = at < 0 ? [s, ""] : [s.slice(0, s[at - 1] === "@" ? at - 1 : at), s.slice(at + person.name.length)];
  const chip = at < 0 ? "" : `<span class="kb-mention" data-user="${h(person.email)}" data-name="${h(person.name)}">@${h(person.name)}</span>`;
  const html = (h(cut[0]) + chip + h(cut[1])).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, "<br>")}</p>`).join("");
  return { html, text: at < 0 ? s : `${cut[0]}@${person.name}${cut[1]}`, mentions: at < 0 ? [] : [person.email] };
}
function statusChange(task, status, { resolution, tester: chosen, firstName = (x) => x || "Unassigned", needsMoreWork, movedBy, passRating } = {}) {
  if (!STATUS_KEYS.includes(status)) throw new Error(`Unknown status ${status}`);
  const sentBackBy = needsWork(task) && task.needsMoreWork.by ? canonicalEmail(task.needsMoreWork.by) : "";
  const tester = sentBackBy || (task && task.tester) || chosen || "";
  const from = task.status, fromRes = res(task);
  const sendingBack = !!needsMoreWork && from === "ready-for-testing" && NEEDS_WORK_BACK.includes(status);
  if (sendingBack) status = NEEDS_WORK_TO;
  const toRes = status === "done" ? (RESOLUTIONS.some((r) => r.key === resolution) ? resolution : fromRes || "completed") : null;
  if (from === status && fromRes === toRes) return null;
  const patch = { status, resolution: toRes, open: status !== "done" };
  let note = "";
  if (status === "ready-for-testing" && tester && task.assignee !== tester) {
    patch.previousAssignee = task.assignee || "";
    patch.assignee = tester;
    note = `reassigned to ${firstName(tester)} for testing`;
  } else if (sendingBack) {
    const to = sendBackTo(task, needsMoreWork.by, movedBy);
    if (to !== canonicalEmail(task.assignee || "")) {
      patch.assignee = to;
      note = to ? `returned to ${firstName(to)}` : "left unassigned";
    }
  } else if (from === "ready-for-testing" && (status === "in-progress" || status === "ready-for-dev") && task.previousAssignee) {
    patch.assignee = task.previousAssignee;
    note = `returned to ${firstName(task.previousAssignee)}`;
  }
  let stampLine = "";
  if (sendingBack) {
    patch.needsMoreWork = normNeedsWork(needsMoreWork);
    stampLine = `marked ${sendBackKind(patch.needsMoreWork).stamp}${patch.needsMoreWork.reason ? ": " + patch.needsMoreWork.reason : ""}`;
  } else if (needsWork(task) && !NEEDS_WORK_BACK.includes(status)) {
    patch.needsMoreWork = null;
    stampLine = `cleared ${sendBackKind(task.needsMoreWork).stamp}`;
  }
  if (isPass(from, status, toRes)) patch.passRating = normPassRating(passRating); // a later pass replaces the earlier one
  const activity = `${statusLabel(from, fromRes)} → ${statusLabel(status, toRes)}${note ? " · " + note : ""}`;
  return { patch, note, activity, resolution: toRes, stampLine };
}

// ── Team performance (KB-PERF): monthly counts per person and project ─────
// The server writes one kanbanPerfEvents document per thing counted (functions/kanban-perf.js); this adds them up.
//   { kind: "pass" | "failed" | "scope" | "reaction", key, person, project, month, at, by,
//     firstTime, rating (pass), reaction, on: "ticket" | "comment" (reaction) }
const PERF_TZ = "Australia/Sydney"; // a month is the same month for everyone
function perfMonth(when = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: PERF_TZ, year: "numeric", month: "2-digit" }).formatToParts(new Date(when)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}`;
}
const isPerfMonth = (m) => /^20\d\d-(0[1-9]|1[0-2])$/.test(String(m || ""));
// The newest n months up to and including `to`, newest first.
function perfMonths(to, n = 12) {
  const [y, m] = to.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => { const k = y * 12 + (m - 1) - i; return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`; });
}
const perfMonthLabel = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const PERF_COUNTS = [
  { key: "passed", label: "Passed" }, { key: "firstTime", label: "First time" }, { key: "failed", label: "Failed" }, { key: "scope", label: "Scope extended" },
  ...REACTIONS.map((r) => ({ key: r.key, label: r.label, icon: r.icon, hint: r.hint })),
];
// { people: Map(email → counts), projects: Map(id → counts), total }. Everyone in `people` and every project in
// `projects` is there, at zero if nothing was counted; "" is nobody on record, or no project.
// A like or rocket given by passing and the same person's own like or rocket on that ticket are one.
function perfSummary(events, { people = [], projects = [], project = "" } = {}) {
  const zero = () => Object.fromEntries(PERF_COUNTS.map((c) => [c.key, 0]));
  const out = { people: new Map(people.map((e) => [canonicalEmail(e), zero()])), projects: new Map(projects.map((id) => [id, zero()])), total: zero() };
  const given = new Set();
  const row = (map, id) => { if (!map.has(id)) map.set(id, zero()); return map.get(id); };
  for (const e of events || []) {
    if (project && (e.project || "") !== project) continue;
    const person = canonicalEmail(e.person || ""), by = canonicalEmail(e.by || ""), add = [];
    const once = (kind) => { const id = `${e.key}|${kind}|${by}`; if (!given.has(id)) { given.add(id); add.push(kind); } };
    if (e.kind === "pass") {
      add.push("passed");
      if (e.firstTime) add.push("firstTime");
      if (e.rating !== "pass" && REACTIONS.some((r) => r.key === e.rating) && by !== person) once(e.rating);
    } else if (e.kind === "failed" || e.kind === "scope") add.push(e.kind);
    else if (e.kind === "reaction" && REACTIONS.some((r) => r.key === e.reaction)) { if (e.on === "comment") add.push(e.reaction); else once(e.reaction); }
    for (const k of add) { row(out.people, person)[k]++; row(out.projects, e.project || "")[k]++; out.total[k]++; }
  }
  return out;
}
// The leaderboard's order: most passed, then most passed first time, then fewest failed.
const byPerf = (a, b) => b.passed - a.passed || b.firstTime - a.firstTime || a.failed - b.failed;
// Each project's lead and team (kanbanSettings/main.projectTeams): { projectId: { lead, members: [address] } }.
function cleanTeams(raw) {
  const out = {};
  for (const [id, t] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
    if (!t || typeof t !== "object") continue;
    const lead = canonicalEmail(typeof t.lead === "string" ? t.lead : "");
    out[id] = { lead, members: [...new Set((Array.isArray(t.members) ? t.members : []).filter((e) => typeof e === "string" && e).map(canonicalEmail))] };
  }
  return out;
}

// ── History (KB-HIST-1): the audit trail and its figures ─────────────────
// The activity log is lines of text (who, when, text). This reads the lines
// the board and the MCP tools write back into what happened, so the History
// tab can show hand-offs as from → to and work out how long a ticket spent in
// each column, without a second, structured copy of the log to keep in step.
const LABEL_STATUS = Object.fromEntries(STATUSES.map((s) => [s.label, s.key]).concat([["Completed", "done"], ["Withdrawn", "done"]]));
function parseActivity(text) {
  const t = String(text == null ? "" : text).trim();
  let m = /^reassigned (.+?) → (.+)$/.exec(t);
  if (m) return { kind: "assign", from: m[1] === "Unassigned" ? "" : m[1], to: m[2] === "Unassigned" ? "" : m[2] };
  m = /^assigned to (.+)$/.exec(t);
  if (m) return { kind: "assign", from: null, to: m[1] };
  m = /^unassigned \(was (.+)\)$/.exec(t);
  if (m) return { kind: "assign", from: m[1] === "Unassigned" ? "" : m[1], to: "" };
  m = /^(.+?) → (.+?)(?: · (.+))?$/.exec(t);
  if (m && LABEL_STATUS[m[1]] && LABEL_STATUS[m[2]]) {
    const out = { kind: "move", from: LABEL_STATUS[m[1]], to: LABEL_STATUS[m[2]], fromLabel: m[1], toLabel: m[2], note: m[3] || "" };
    const h = /^reassigned to (.+) for testing$/.exec(out.note) || /^returned to (.+)$/.exec(out.note);
    if (h) out.handoffTo = h[1];
    return out;
  }
  if (/^(edited|deleted) a comment$/.test(t)) return { kind: "comment" };
  return { kind: "edit" };
}
// "3d 4h", "5h 12m", "12m", "under a minute": elapsed time, two units at most.
function fmtAge(ms) {
  const mins = Math.floor(Math.max(0, +ms || 0) / 60000);
  if (mins < 1) return "under a minute";
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}
// task: { created, createdBy, reporter, status, closedAt?, assignee }; activity: [{ id, who, at, text }].
// person(email) names the ticket's current assignee the way the log names people.
// Returns { events (newest first), stats: { openMs, closed, columns: [{ status, label, ms }], handoffs, moves, edits } }.
function ticketHistory(task, activity, { now = Date.now(), person = (e) => e || "" } = {}) {
  const time = (v) => { const n = v ? new Date(v).getTime() : NaN; return Number.isNaN(n) ? null : n; };
  const nowMs = typeof now === "number" ? now : new Date(now).getTime();
  const asc = (activity || []).map((a, i) => ({ id: a.id || `a${i}`, who: a.who || "", at: a.at || "", text: a.text || "", ms: time(a.at), ...parseActivity(a.text) }))
    .sort((a, b) => (a.ms == null ? Infinity : a.ms) - (b.ms == null ? Infinity : b.ms));
  const created = time(task && task.created);
  // Who held the ticket before each hand-off: the line says so, else whoever the line before it left it with.
  let holder = null;
  for (const e of asc) {
    if (e.kind === "assign") { if (e.from == null) e.from = holder; holder = e.to; e.handoff = true; }
    else if (e.kind === "move" && e.handoffTo) { e.handoffFrom = holder; holder = e.handoffTo; e.handoff = true; }
  }
  // Time in each column: from when it was opened, move by move, to now (or to when it was closed).
  const moves = asc.filter((e) => e.kind === "move" && e.ms != null);
  const spent = Object.fromEntries(STATUSES.map((s) => [s.key, 0]));
  const closed = !!task && task.status === "done";
  const lastClose = [...moves].reverse().find((e) => e.to === "done");
  const end = closed ? time(task.closedAt) || (lastClose && lastClose.ms) || nowMs : nowMs;
  if (created != null) {
    let at = created, status = moves.length ? moves[0].from : (task && task.status) || "backlog";
    for (const e of moves) {
      if (e.ms > at) { spent[e.from in spent ? e.from : status] += e.ms - at; at = e.ms; }
      status = e.to;
    }
    if (end > at && status in spent) spent[status] += end - at;
  }
  const events = asc.slice().reverse();
  if (task && (task.created || task.createdBy || task.reporter)) events.push({ id: "created", kind: "created", who: task.createdBy || task.reporter || "", at: task.created || "", ms: created, text: "opened this ticket" });
  return {
    events,
    stats: {
      openMs: created == null ? null : Math.max(0, end - created), closed,
      columns: STATUSES.filter((s) => s.key !== "done").map((s) => ({ status: s.key, label: s.label, ms: spent[s.key] })),
      handoffs: asc.filter((e) => e.handoff).length, moves: moves.length,
      edits: asc.filter((e) => e.kind === "edit" || e.kind === "comment").length,
      assignee: task && task.assignee ? person(task.assignee) : "",
    },
  };
}

// ── Staff summary (KB-LANE-2): the card shown on hovering a staff member ─────
// "Recent" movement, and "completed recently", look back this many days. Every move in
// that window is listed: the card scrolls, nothing is cut to "+ 3 more".
const STAFF_RECENT_DAYS = 7;
// The open columns the card counts, in board order.
const STAFF_COLUMNS = STATUSES.filter((s) => s.key !== "done").map((s) => s.key);
const DAY_MS = 86400000;
// The moves in a ticket's activity log, oldest first, each with its time in ms.
// A send-back writes "marked Needs more work…" in the same batch as its move
// line; the two are read as one movement (sentBack, with the reason).
function activityMoves(activity) {
  const lines = (activity || []).map((a) => ({ text: a.text || "", ms: a.at ? new Date(a.at).getTime() : NaN }))
    .filter((a) => !Number.isNaN(a.ms)).sort((a, b) => a.ms - b.ms);
  const marks = lines.map((a) => ({ ms: a.ms, m: /^marked Needs more work(?:: (.*))?$/.exec(a.text) })).filter((x) => x.m);
  const out = [];
  for (const a of lines) {
    const p = parseActivity(a.text);
    if (p.kind !== "move") continue;
    const mark = p.from === "ready-for-testing" ? marks.find((x) => Math.abs(x.ms - a.ms) < 5000) : null;
    out.push({ ms: a.ms, from: p.from, to: p.to, fromLabel: p.fromLabel, toLabel: p.toLabel, sentBack: !!mark, reason: mark ? mark.m[1] || "" : "" });
  }
  return out;
}
// Handed over for testing: the testing hand-off (statusChange) reassigns a ticket to its tester and
// keeps the developer in previousAssignee. Such a ticket is still that developer's work, so their
// summary keeps it while it is in Ready for Testing, Approved, or was completed in the window. It is
// counted apart ("handed"), never in the columns: those say what the person holds now, so no ticket
// is counted on two people's cards.
const STAFF_HANDED = ["ready-for-testing", "approved"];
function staffHandedOver(tasks, who, recentClosed) {
  return (tasks || []).filter((t) => t && t.previousAssignee && canonicalEmail(t.previousAssignee) === who && canonicalEmail(t.assignee || "") !== who
    && (STAFF_HANDED.includes(t.status) || (recentClosed(t) && res(t) !== "withdrawn")));
}
// tasks: the board's cards ({ key, title, type, status, resolution, assignee, previousAssignee, closedAt });
// person: a member's email; activity: { key: [{ at, text }] } for the tickets read so far.
// Returns { total, counts: { tasks: {column: n}, epics: {column: n} }, completed: { tasks, epics },
//   handed: { total, testing, approved, completed } (tickets this person handed over for testing, now with someone else),
//   moves (every one in the window, newest first; one on a handed-over ticket carries heldBy, who has it now),
//   pending (tickets not read yet) }.
function staffSummary(tasks, person, { activity = {}, now = Date.now(), recentDays = STAFF_RECENT_DAYS } = {}) {
  const nowMs = typeof now === "number" ? now : new Date(now).getTime();
  const since = nowMs - recentDays * DAY_MS;
  const who = canonicalEmail(person);
  const mine = (tasks || []).filter((t) => t && t.assignee && canonicalEmail(t.assignee) === who);
  const zero = () => Object.fromEntries(STAFF_COLUMNS.map((k) => [k, 0]));
  const counts = { tasks: zero(), epics: zero() };
  const completed = { tasks: 0, epics: 0 };
  const closedMs = (t) => (t.closedAt ? new Date(t.closedAt).getTime() : NaN);
  const recentClosed = (t) => t.status === "done" && closedMs(t) >= since;
  for (const t of mine) {
    const side = t.type === "epic" ? "epics" : "tasks";
    if (t.status in counts[side]) counts[side][t.status]++;
    else if (recentClosed(t) && res(t) !== "withdrawn") completed[side]++;
  }
  const handedOver = staffHandedOver(tasks, who, recentClosed);
  const handed = { total: handedOver.length, testing: 0, approved: 0, completed: 0 };
  for (const t of handedOver) handed[t.status === "ready-for-testing" ? "testing" : t.status === "approved" ? "approved" : "completed"]++;
  // The tickets the card reads the log of: every open one, those closed in the window, and those handed over for testing.
  const relevant = mine.filter((t) => t.status !== "done" || recentClosed(t)).concat(handedOver);
  const moves = [];
  let pending = 0;
  for (const t of relevant) {
    const log = activity[t.key];
    if (!log) { pending++; continue; }
    const heldBy = canonicalEmail(t.assignee || "") === who ? {} : { heldBy: t.assignee || "" };
    for (const m of activityMoves(log)) if (m.ms >= since && m.ms <= nowMs + 60000) moves.push({ key: t.key, title: t.title || "", type: t.type || "task", ...heldBy, ...m, at: new Date(m.ms).toISOString() });
  }
  moves.sort((a, b) => b.ms - a.ms || keyNumber(b.key) - keyNumber(a.key));
  return { total: mine.length, counts, completed, handed, moves, pending };
}
// The keys a staff summary needs the activity log of (see staffSummary).
function staffSummaryKeys(tasks, person, { now = Date.now(), recentDays = STAFF_RECENT_DAYS } = {}) {
  const nowMs = typeof now === "number" ? now : new Date(now).getTime();
  const since = nowMs - recentDays * DAY_MS, who = canonicalEmail(person);
  const recentClosed = (t) => t.status === "done" && !!t.closedAt && new Date(t.closedAt).getTime() >= since;
  return (tasks || []).filter((t) => t && t.assignee && canonicalEmail(t.assignee) === who
    && (t.status !== "done" || recentClosed(t))).concat(staffHandedOver(tasks, who, recentClosed)).map((t) => t.key);
}

// ── Spoken names → @mentions (KB-VOICE-1) ────────────────────────────────
// A dictated comment names people the way they are said. This finds those
// names in the transcript and says which are certain enough to tag.
//   people: [{ id, name (full), first (short name), said: [sound-alikes] }]
// `said` comes from the staff pronunciation list, which only the server holds
// (functions/kanban.js handleVoiceMentions); the page's own fallback passes none.
// Returns segments in order: { t: "text", text } | { t: "mention", id, name, said }
// | { t: "unsure", text, candidates: [{ id, name }] }. Only a "mention" is
// tagged; an "unsure" stays as the words that were heard, with the closest
// people offered, so nobody is tagged by a guess.
// (one string, split: the icon-font test reads any quoted word that is also an icon name, such as the first of these, as an icon in use)
const NAME_CUES = new Set("tag tagging mention mentioning ask asking tell telling ping pinging cc copy copying notify notifying at hi hey hello thanks thank cheers sorry".split(" "));
// Words a recogniser writes for ordinary speech that are also a name or a sound-alike ("I took the bus", "they will"):
// one of these is tagged only when the sentence says a person is meant.
const EVERYDAY_WORDS = new Set("rob took will mark may bill pat sue art hope joy grace dawn long son an my do ha le van can tin tan to hung dung lan bao hai kim sun ray guy don dean frank jack nick rich rose penny bob drew chase miles rusty sky lee may june april august summer faith chance bay zoom two too tea see sea sue hue who".split(" "));
const NAME_CUES_AFTER = new Set("please can could would should needs said says mentioned asked has is was".split(" "));
// Edit distance with a swap of two neighbouring letters counted once ("Zoung" for "Zuong").
const editDistance = (a, b) => {
  if (a === b) return 0;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i].concat(new Array(b.length).fill(0)));
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const cost = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
};
function soundAlikes(pronunciation) {
  const text = String(pronunciation || "");
  const quoted = [...text.matchAll(/["“”']([^"“”']{2,40})["“”']/g)].map((m) => m[1].trim());
  const list = quoted.length ? quoted : (/^[\p{L}\p{M}' -]{2,40}$/u.test(text.trim()) ? [text.trim()] : []);
  return [...new Set(list.map((x) => fold(x).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean))];
}
function matchSpokenNames(transcript, people = []) {
  const text = String(transcript == null ? "" : transcript);
  const words = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ raw: m[0], f: fold(m[0]), start: m.index, end: m.index + m[0].length }));
  if (!words.length || !people.length) return [{ t: "text", text }].filter((x) => x.text);
  const key = (s) => fold(s).replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  // phrase → [{ person, how }]: how is "full", "name" (short or first name) or "said" (a sound-alike).
  const phrases = new Map();
  const put = (phrase, person, how) => { const k = key(phrase); if (k.length < 2) return; if (!phrases.has(k)) phrases.set(k, []); if (!phrases.get(k).some((x) => x.person.id === person.id)) phrases.get(k).push({ person, how }); };
  for (const p of people) {
    if (!p || !p.id) continue;
    const full = String(p.name || p.full || "").trim(), first = String(p.first || "").trim() || full.split(/\s+/)[0] || "";
    if (full && key(full).includes(" ")) put(full, p, "full");
    if (first) put(first, p, "name");
    for (const s of p.said || []) put(s, p, "said");
  }
  const maxWords = Math.max(1, ...[...phrases.keys()].map((k) => k.split(" ").length));
  // A transcript with no capital after its first letter tells nothing about which words are names.
  const cased = /[\p{Lu}]/u.test(text.slice(words[0].start + 1));
  const sentenceStart = (i) => i === 0 || /[.!?\n]\s*$/.test(text.slice(words[i - 1].end, words[i].start));
  const capital = (i) => /^\p{Lu}/u.test(words[i].raw);
  const cueBefore = (i, prevWasName) => prevWasName || (i > 0 && NAME_CUES.has(words[i - 1].f)) || /@\s*$/.test(text.slice(i ? words[i - 1].end : 0, words[i].start));
  const nameOf = (p) => String(p.name || p.full || p.first || p.id);
  const out = [];
  let pos = 0, prevName = false;
  const push = (seg, from, to) => { if (from > pos) out.push({ t: "text", text: text.slice(pos, from) }); out.push(seg); pos = to; };
  for (let i = 0; i < words.length; i++) {
    let hit = null;
    for (let n = Math.min(maxWords, words.length - i); n >= 1 && !hit; n--) {
      const k = words.slice(i, i + n).map((w) => w.f).join(" ");
      if (phrases.has(k)) hit = { n, list: phrases.get(k) };
    }
    const from = words[i].start;
    if (hit) {
      const to = words[i + hit.n - 1].end, heard = text.slice(from, to);
      const k = words.slice(i, i + hit.n).map((w) => w.f).join(" ");
      const next = words[i + hit.n];
      // What says a person is meant: a word before it (ask, tag, @, another name), a capital the recogniser
      // gave it in the middle of a sentence, or, opening a sentence, what follows ("Rob please…", "Took can you…").
      const evidence = cueBefore(i, prevName) || (cased && capital(i) && !sentenceStart(i)) || (!!next && NAME_CUES_AFTER.has(next.f) && (sentenceStart(i) || next.f === "please"));
      const one = hit.list.length === 1 ? hit.list[0] : null;
      const everyday = EVERYDAY_WORDS.has(k);
      const sure = !!one && (one.how === "full" || evidence || (!everyday && (one.how === "said" || !cased || capital(i))));
      if (sure) {
        // "@ Rob" as a recogniser writes it, or "At Rob, …" said aloud for it: the "at" is the tag, not a word of the comment.
        let start = from;
        const at = /@\s*$/.exec(text.slice(pos, from));
        if (at) start = from - at[0].length;
        else if (i > 0 && words[i - 1].f === "at" && sentenceStart(i - 1) && words[i - 1].start >= pos) start = words[i - 1].start;
        // `said` is everything the tag stands for, so the segments always spell the transcript back.
        push({ t: "mention", id: one.person.id, name: nameOf(one.person), said: text.slice(start, to) }, start, to);
        prevName = true;
      } else if (everyday && !evidence) {
        // An ordinary word with nothing to say a person is meant ("I took the bus"): left alone, not even offered.
        prevName = false;
      } else {
        push({ t: "unsure", text: heard, candidates: hit.list.slice(0, 3).map((x) => ({ id: x.person.id, name: nameOf(x.person) })) }, from, to);
        prevName = false;
      }
      i += hit.n - 1;
      continue;
    }
    // Not a name as written. A word said where a name is expected (after ask, tag, @…, or a capital the
    // recogniser gave it mid-sentence) that is one slip away from a name is offered, never tagged.
    const w = words[i];
    if (w.f.length >= 4 && (cueBefore(i, false) || (cased && capital(i) && !sentenceStart(i)))) {
      const near = [];
      for (const [k, list] of phrases) {
        if (k.includes(" ")) continue;
        const d = editDistance(w.f, k);
        if (d <= (Math.max(w.f.length, k.length) >= 7 ? 2 : 1)) for (const x of list) if (!near.some((y) => y.id === x.person.id)) near.push({ id: x.person.id, name: nameOf(x.person), d });
      }
      if (near.length) { near.sort((a, b) => a.d - b.d); push({ t: "unsure", text: w.raw, candidates: near.slice(0, 3).map(({ id, name }) => ({ id, name })) }, w.start, w.end); }
    }
    prevName = false;
  }
  if (pos < text.length) out.push({ t: "text", text: text.slice(pos) });
  return out;
}

// ── Ticket hierarchy (KB-TASK-14) ─────────────────────────────────────────
// Tickets nest up to four levels: Epic > Task > Subtask > Sub-subtask. The
// parent is the `epic` field (the key of the ticket above; the name is kept
// from when only epics could be parents, so stored tickets need no change).
// An epic is always top level. Agent Board tickets attach below the lowest
// level, which is not counted here.
const MAX_LEVELS = 4;
const LEVEL_NAMES = ["Epic", "Task", "Subtask", "Sub-subtask"];
// The name of a ticket's level: a top-level ticket is named by its type.
function levelName(level, type) {
  if (level <= 1) return type === "epic" ? "Epic" : typeOf(type).label;
  return LEVEL_NAMES[Math.min(level, MAX_LEVELS) - 1];
}
// The keys above a ticket, nearest first. get(key) returns a ticket or null;
// the walk stops at a missing ticket or a loop.
function ancestorsOf(t, get) {
  const out = [], seen = new Set([t && t.key]);
  let p = t && t.type !== "epic" ? t.epic : "";
  while (p && !seen.has(p) && out.length < 10) {
    out.push(p); seen.add(p);
    const up = get(p);
    p = up && up.type !== "epic" ? up.epic : "";
  }
  return out;
}
const levelOf = (t, get) => 1 + ancestorsOf(t, get).length;
// How many levels a ticket and everything under it take (a leaf is 1).
// childrenOf(key) lists a ticket's children.
function heightOf(key, childrenOf, seen = new Set()) {
  if (!key || seen.has(key) || seen.size > 1000) return 1;
  seen.add(key);
  let h = 0;
  for (const c of childrenOf(key) || []) h = Math.max(h, heightOf(c.key, childrenOf, seen));
  return 1 + h;
}
// Why `parentKey` can't be the parent of ticket t (null when it can).
function parentProblem(t, parentKey, get, childrenOf) {
  if (!parentKey) return null;
  const key = t && t.key;
  if (key && parentKey === key) return "A ticket can't be its own parent.";
  const p = get(parentKey);
  if (!p) return `${parentKey} isn't a ticket.`;
  if (t && t.type === "epic") return "An epic is always at the top level, so it has no parent.";
  const above = [parentKey, ...ancestorsOf(p, get)];
  if (key && above.includes(key)) return `${parentKey} is under ${key}, so it can't be its parent.`;
  const level = above.length + 1;
  const height = key ? heightOf(key, childrenOf) : 1;
  if (level + height - 1 > MAX_LEVELS) {
    const lowest = height > 1 ? `, and ${key} has ${height - 1} level${height > 2 ? "s" : ""} of tickets under it` : "";
    return `${parentKey} is a ${levelName(above.length, p.type).toLowerCase()} (level ${above.length})${lowest}. Tickets nest at most ${MAX_LEVELS} levels: ${LEVEL_NAMES.join(" > ")}.`;
  }
  return null;
}
// Can ticket t have children? Not at the lowest level.
const canHaveChildren = (t, get) => levelOf(t, get) < MAX_LEVELS;
const ADVANCE_FROM = ["backlog", "ready-for-dev", "in-progress"];
// A child counts as done for its parent's progress when it is completed, or
// when it is a parent whose own children are all done and it has moved on to
// Ready for Testing or beyond (the automation below moved it there).
function isFinished(t, childrenOf, seen = new Set()) {
  if (!t) return false;
  if (t.status === "done") return res(t) === "completed";
  if (ADVANCE_FROM.includes(t.status) || seen.has(t.key)) return false;
  seen.add(t.key);
  const live = (childrenOf(t.key) || []).filter((c) => res(c) !== "withdrawn");
  return live.length > 0 && live.every((c) => isFinished(c, childrenOf, seen));
}
// A parent's progress: its children done of its children (withdrawn left out).
function rollup(key, childrenOf) {
  const kids = childrenOf(key) || [];
  const live = kids.filter((c) => res(c) !== "withdrawn");
  return { done: live.filter((c) => isFinished(c, childrenOf)).length, total: live.length, withdrawn: kids.length - live.length };
}
// The parents to move to Ready for Testing after ticket t changed: walking up
// from its parent, each one still before testing whose children are now all
// done, and its own parent in turn if that completes it. Nearest first.
function parentsToAdvance(t, get, childrenOf) {
  const out = [];
  const moved = new Map();
  const view = (k) => moved.get(k) || get(k);
  const kidsOf = (k) => (childrenOf(k) || []).map((c) => moved.get(c.key) || c);
  for (const pk of ancestorsOf(t, get)) {
    const p = view(pk);
    if (!p || !ADVANCE_FROM.includes(p.status)) break;
    const live = kidsOf(pk).filter((c) => res(c) !== "withdrawn");
    if (!live.length || !live.every((c) => isFinished(c, kidsOf))) break;
    out.push(pk);
    moved.set(pk, { ...p, status: "ready-for-testing" });
  }
  return out;
}

// ── Search ────────────────────────────────────────────────────────────────
const fold = (x) => String(x == null ? "" : x).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();
const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

// Tokens stored on each task (searchTokens) so the ticket picker and MCP can
// search on the server with one array-contains query: the key and its
// number, every title word and its prefixes, labels, and the description's
// whole words. Capped so a long description can't bloat the document.
const MAX_TOKENS = 600;
function searchTokens(t) {
  const out = new Set();
  const n = keyNumber(t.key);
  if (n != null) { out.add(String(n)); out.add(`ph-${n}`); }
  for (const w of words(t.title)) {
    for (let i = 2; i <= Math.min(w.length, 12); i++) out.add(w.slice(0, i));
    out.add(w);
  }
  for (const l of t.labels || []) out.add(fold(l));
  for (const w of words(t.descriptionText || "")) {
    if (out.size >= MAX_TOKENS) break;
    if (w.length >= 3 && w.length <= 30) out.add(w);
  }
  return [...out].slice(0, MAX_TOKENS);
}
// The one token a server query uses: the number, else the longest word.
function queryToken(query) {
  const q = fold(query).trim();
  const num = (/^(?:ph-?)?(\d+)$/.exec(q) || [])[1];
  if (num) return num;
  const ws = words(q).filter((w) => w.length >= 2);
  if (!ws.length) return "";
  return ws.reduce((a, b) => (b.length > a.length ? b : a)).slice(0, 30);
}
const byKeyDesc = (a, b) => (keyNumber(b.key) || 0) - (keyNumber(a.key) || 0);
// Rank: exact key, key prefix, title prefix, title words, description words.
// descText(t) gives the folded description text.
function searchTickets(list, query, descText = (t) => fold(t.descriptionText || "")) {
  const q = fold(query).trim();
  const num = (/^(?:ph-?)?(\d+)$/.exec(q) || [])[1];
  if (!q) return list.slice().sort(byKeyDesc).map((t) => ({ t, score: 5, where: "" }));
  const ws = q.split(/\s+/);
  const out = [];
  for (const t of list) {
    const key = String(t.key).toLowerCase(), title = fold(t.title);
    let score = -1, where = "";
    if (num && key === "ph-" + num) score = 0;
    else if (num && key.startsWith("ph-" + num)) score = 1;
    else if (key === q) score = 0;
    else if (title.startsWith(q)) score = 2;
    else if (ws.every((w) => title.includes(w))) score = 3;
    else if (ws.every((w) => title.includes(w) || descText(t).includes(w))) { score = 4; where = "desc"; }
    if (score >= 0) out.push({ t, score, where });
  }
  return out.sort((a, b) => a.score - b.score || byKeyDesc(a.t, b.t));
}
const PICK_LIMIT = 50;

// The board's text search: key, title, description text and labels.
// The folded text of a ticket is kept per ticket object (the store replaces the
// object when its document changes), so a keystroke scans prepared strings.
const haystacks = new WeakMap();
function matchesQuery(t, q) {
  const s = fold(q).trim();
  if (!s) return true;
  let h = haystacks.get(t);
  if (h === undefined) { h = fold(`${t.key} ${t.title} ${t.descriptionText || ""} ${(t.labels || []).join(" ")}`); haystacks.set(t, h); }
  return h.includes(s);
}

// Board / MCP filters (KB-FLT-1). f: { q, mine, me, flagged, assignees (Set
// or array of emails, "none" = unassigned), release, type, priority, sprint, project, label }.
function filterTasks(tasks, f) {
  const who = f.assignees instanceof Set ? f.assignees : new Set(f.assignees || []);
  return tasks.filter((t) => {
    if (f.mine && t.assignee !== f.me) return false;
    if (f.flagged && !t.flagged) return false;
    if (who.size && !who.has(t.assignee || "none")) return false;
    if (f.release && t.release !== f.release) return false;
    if (f.type && t.type !== f.type) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.sprint && t.sprint !== f.sprint) return false;
    if (f.project && t.project !== f.project) return false;
    if (f.label && !(t.labels || []).includes(f.label)) return false;
    if (f.status && (f.status.startsWith("done:") ? "done:" + res(t) !== f.status : t.status !== f.status)) return false;
    if (f.q && !matchesQuery(t, f.q)) return false;
    if (f.show && !matchesShow(t, f)) return false;
    return true;
  });
}

// The Dashboard's drill-down filter (uAp6fukjDyNxKusotmcQ): a Staff Kanban
// count on the Dashboard opens the board with `show` set, and these are the
// same rules dashboard-core.js kanbanKpi counts with, so the board shows the
// count's own tasks. Every one of them is open work: not done, not an epic.
//   open         every open task (with `column`, one of the tile's columns)
//   overdue      due before today (f.today, the viewer's local YYYY-MM-DD)
//   unassigned   no assignee
//   unestimated  no estimate
//   waiting      in Ready for Testing and assigned to the viewer (f.me)
// Tasks of an archived console project (f.archived, a Set of ids) are left
// out, as the tile leaves them out.
const SHOW_FILTERS = [
  { key: "open", label: "Open tasks" },
  { key: "overdue", label: "Overdue" },
  { key: "unassigned", label: "Unassigned" },
  { key: "unestimated", label: "Unestimated" },
  { key: "waiting", label: "Waiting on you in Testing" },
];
const SHOW_COLUMNS = [
  { key: "todo", label: "To do", statuses: ["backlog", "ready-for-dev"] },
  { key: "progress", label: "In progress", statuses: ["in-progress"] },
  { key: "testing", label: "Testing", statuses: ["ready-for-testing", "approved"] },
];
function matchesShow(t, f) {
  if (!t || t.status === "done" || t.type === "epic") return false;
  if (f.archived && f.archived.has(t.project)) return false;
  const col = f.column && SHOW_COLUMNS.find((c) => c.key === f.column);
  if (col && !col.statuses.includes(t.status)) return false;
  switch (f.show) {
    case "overdue": return !!t.due && String(t.due).slice(0, 10) < String(f.today || isoDay(new Date()));
    case "unassigned": return !t.assignee;
    case "unestimated": return !(+t.estimate > 0);
    case "waiting": return t.status === "ready-for-testing" && !!f.me && String(t.assignee || "").toLowerCase() === String(f.me).toLowerCase();
    default: return true;
  }
}

// ── Release report (KB-REP-1) ─────────────────────────────────────────────
const CAPACITY_HOURS_PER_DAY = 6;
// tasks: every task in scope; f: { release, status, assignee, type, priority,
// sprint, label }; people: emails in display order.
function releaseReport(tasks, f, { people = [], releaseDate = "", released = false, today = new Date() } = {}) {
  const status = f.status || "outstanding";
  // Epics are left out unless Type is Epic, which shows epics only.
  const inScope = tasks.filter((t) => (f.type === "epic" ? t.type === "epic" : t.type !== "epic") && (!f.release || f.release === "all" || t.release === f.release));
  const filtered = inScope.filter((t) => {
    if (status === "outstanding" ? t.status === "done" : status.startsWith("done:") ? "done:" + res(t) !== status : status !== "all" && t.status !== status) return false;
    if (f.assignee && (t.assignee || "none") !== f.assignee) return false;
    if (f.type && t.type !== f.type) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.sprint && t.sprint !== f.sprint) return false;
    if (f.label && !(t.labels || []).includes(f.label)) return false;
    return true;
  });
  const outstanding = filtered.filter((t) => t.status !== "done");
  const sum = (list, fn) => list.reduce((n, t) => n + fn(t), 0);
  const wd = releaseDate && !released ? workingDaysUntil(releaseDate, today) : 0;
  const capPer = wd * CAPACITY_HOURS_PER_DAY;
  const ids = [...people, ""];
  for (const t of filtered) if (t.assignee && !ids.includes(t.assignee)) ids.splice(ids.length - 1, 0, t.assignee);
  const perPerson = ids.map((id) => {
    const mine = filtered.filter((t) => (t.assignee || "") === id);
    const out = mine.filter((t) => t.status !== "done");
    return { id, tasks: mine, out, est: sum(mine, (t) => +t.estimate || 0), log: sum(mine, (t) => +t.logged || 0), rem: sum(out, remaining) };
  }).filter((p) => p.tasks.length);
  perPerson.sort((a, b) => b.rem - a.rem || b.out.length - a.out.length);
  return {
    status, inScope, filtered, outstanding, perPerson, workingDays: wd, capacityPerPerson: capPer,
    totals: {
      remaining: sum(outstanding, remaining), estimate: sum(filtered, (t) => +t.estimate || 0), logged: sum(filtered, (t) => +t.logged || 0),
      completed: inScope.filter((t) => res(t) === "completed").length, withdrawn: inScope.filter((t) => res(t) === "withdrawn").length,
      flagged: outstanding.filter((t) => t.flagged).length, noEstimate: outstanding.filter((t) => !(+t.estimate)).length,
    },
  };
}

// ── Agent fill: local stand-in ────────────────────────────────────────────
// Used when the console's Claude-backed fill (functions kanbanAgentFill)
// isn't configured or doesn't answer. Reads the transcript for the details
// people usually say out loud and writes a short title and a tidy
// description. ctx: { users: [{id, first}], epics: [{key, title}],
// releases: [{id, name, version}] in order, currentRelease, sprints:
// [{id, start, end}], today: Date, me: the speaker's id }.
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5, couple: 2 };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const AGENT_LABELS = [["menu-boards", /menu ?boards?|local offers?|offer/], ["dsp", /\bdsp\b|partner api|exchange|display types?|playlist|advertis/], ["help-centre", /help cent(re|er)|faq|freshdesk/], ["retail-admin", /retail admin|queue|appointment|store hours/], ["hq-admin", /hq admin|product assets|stockists|pricing page/], ["visitor-profile", /visitor profile|personali[sz]ation attribute|attribute/], ["performance", /slow|performance|latency|speed/], ["accessibility", /accessib|screen reader|wcag|contrast/], ["security", /security|permission|consent|rate.?limit/], ["api", /\bapi\b|endpoint|webhook/]];
function agentDraft(raw, ctx = {}) {
  const users = ctx.users || [], epics = ctx.epics || [], releases = ctx.releases || [], sprints = ctx.sprints || [];
  const today = ctx.today ? new Date(ctx.today) : new Date();
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  const low = fold(text);
  const out = { labels: [] };
  // assignee: "assign it to Minh", "for Huy to do", "Linh should pick this up"
  for (const u of users) {
    const n = reEsc(fold(u.first));
    if (!n) continue;
    if (new RegExp(`\\b(assign(ed)?( it| this)? to|give (it|this) to|for|ask) ${n}\\b|\\b${n} (should|can|could|to) (pick|take|do|look)`).test(low)) { out.assignee = u.id; break; }
  }
  // "for me", "assign it to myself", "I need to…": the speaker (ctx.me),
  // so a note someone dictates for themselves lands on their own name.
  if (!out.assignee && ctx.me && /\b(assign(ed)?( it| this)? to (me|myself)|give (it|this) to me|for me to|for myself|(it'?s|this is) for me|remind me|note to self|my (own )?(task|job|todo|to-do)|i (need|have|want|must|ought) to|i should|i'?ll|i will)\b/.test(low)) out.assignee = canonicalEmail(ctx.me);
  if (/\b(urgent|asap|as soon as possible|critical|blocker|blocking|show ?stopper|top priority|highest priority)\b/.test(low)) out.priority = "highest";
  else if (/\b(high priority|important|quite urgent|soon as we can)\b/.test(low)) out.priority = "high";
  else if (/\b(lowest priority)\b/.test(low)) out.priority = "lowest";
  else if (/\b(low priority|nice to have|no rush|whenever|not urgent)\b/.test(low)) out.priority = "low";
  else if (/\b(medium priority|normal priority)\b/.test(low)) out.priority = "medium";
  if (/\b(bug|broken|breaks|fails?|failing|failed|error|crash(es|ing)?|doesn'?t work|isn'?t working|not working|wrong|regression|missing)\b/.test(low)) out.type = "bug";
  else if (/\b(epic|programme of work|umbrella)\b/.test(low)) out.type = "epic";
  else out.type = "task";
  const est = low.match(/\b(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|couple)\s*(?:of\s*)?(?:an?\s*)?(hours?|hrs?|days?|minutes?|mins?)\b/);
  if (est && /(take|estimate|about|around|roughly|should be|needs?|maybe|probably|half)/.test(low.slice(Math.max(0, est.index - 30), est.index + est[0].length))) {
    const n = NUM[est[1]] != null ? NUM[est[1]] : +est[1];
    out.estimate = /^d/.test(est[2]) ? n * 8 : /^m/.test(est[2]) ? Math.round(n) / 60 : Math.round(n * 60) / 60;
  }
  // release: named ("PH 4.13", "4.13") or "this / next release"
  const named = releases.find((r) => [r.version, r.name].filter(Boolean).some((v) => {
    const f = fold(v).replace(/^ph\s*/, "");
    return f && new RegExp(`\\b${reEsc(f).replace(/\\\./g, "[ .]")}\\b`).test(low);
  }));
  const curIdx = releases.findIndex((r) => r.id === ctx.currentRelease);
  if (named) out.release = named.id;
  else if (/\bnext release\b/.test(low) && curIdx >= 0 && releases[curIdx + 1]) out.release = releases[curIdx + 1].id;
  else if (/\b(this|current) release\b/.test(low) && ctx.currentRelease) out.release = ctx.currentRelease;
  const day = isoDay(today);
  const curSprint = sprints.find((s) => s.start <= day && (!s.end || s.end >= day));
  if (/\bnext sprint\b/.test(low)) {
    const next = sprints.filter((s) => s.start > day).sort((a, b) => a.start.localeCompare(b.start))[0];
    if (next) out.sprint = next.id;
  } else if (/\bthis sprint\b/.test(low) && curSprint) out.sprint = curSprint.id;
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const byDay = low.match(/\bby (tomorrow|end of (the )?week|monday|tuesday|wednesday|thursday|friday)\b/);
  if (byDay) {
    const d = new Date(today);
    if (byDay[1] === "tomorrow") d.setDate(d.getDate() + 1);
    else { const target = byDay[1].startsWith("end") ? 5 : days.indexOf(byDay[1]); let add = (target - d.getDay() + 7) % 7; if (!add) add = 7; d.setDate(d.getDate() + add); }
    out.due = isoDay(d);
  }
  if (/\b(flag (it|this)|flagged|blocked)\b/.test(low)) out.flagged = true;
  if (out.type !== "epic") {
    const ep = epics.find((e) => { const name = fold(String(e.title).split(" — ")[0]); return name && (low.includes(name) || (/\bepic\b/.test(low) && name.split(" ").filter((w) => w.length > 3).every((w) => low.includes(w)))); });
    if (ep) out.epic = ep.key;
  }
  AGENT_LABELS.forEach(([l, re]) => { if (re.test(low)) out.labels.push(l); });

  // Description: the transcript, minus the routing talk, in tidy sentences.
  const ROUTING = /\b(assign(ed)? (it |this )?to \S+|give (it|this) to \S+|(it'?s |this is |make it )?(urgent|high priority|low priority|medium priority|top priority|nice to have|no rush)|((for|in) )?(the )?(next|this|current) (release|sprint)|(it )?(should|will|might) take (about |around |roughly )?\S+ (hours?|days?|minutes?)|by (tomorrow|end of (the )?week|monday|tuesday|wednesday|thursday|friday)|(maybe|about|around|roughly|probably|approximately) (\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|half an?|a couple of) (hours?|days?|minutes?))\b[,.]?/gi;
  const sentences = text.split(/(?<=[.!?])\s+|\s+(?:and then|also|and also)\s+/i).map((x) => x.replace(ROUTING, "").replace(/\s+([,.])/g, "$1").replace(/^[\s,]*(and|so|um+|uh+|okay|ok|right)[\s,]+/i, "").trim()).filter((x) => x.replace(/[^a-z]/gi, "").length > 3);
  const assigned = out.assignee && users.find((x) => x.id === out.assignee);
  if (assigned) {
    const u = assigned;
    const names = Array.from(new Set([u.first, fold(u.first)])).map(reEsc).join("|");
    const re = new RegExp(`\\b((this is|it'?s) )?(for|ask) (${names})( to (do|pick up|look at|take))?\\b[,.]?|\\b(${names}) (should|can|could) (pick (it|this) up|take (it|this)|do (it|this)|look at (it|this))\\b[,.]?`, "gi");
    for (let i = 0; i < sentences.length; i++) sentences[i] = sentences[i].replace(re, "").replace(/\s+([,.])/g, "$1").trim();
    for (let i = sentences.length - 1; i >= 0; i--) if (sentences[i].replace(/[^a-z]/gi, "").length <= 3) sentences.splice(i, 1);
  }
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  out.description = sentences.map((x) => cap(x).replace(/[,\s]+$/, "") + (/[.!?]$/.test(x) ? "" : ".")).join(" ");

  // Title: the first sentence with the filler taken off, at most ~70 chars.
  let t = (sentences[0] || text)
    .replace(/^(so |ok(ay)? |right |um+ |uh+ )+/i, "")
    .replace(/^(we|i)('d| would)? (need|want|like|have) to (get |have )?/i, "")
    .replace(/^(can|could) (you|we|someone) (please )?/i, "")
    .replace(/^(please |there'?s an? (bug|issue|problem) (where|with|in) |there is an? (bug|issue|problem) (where|with|in) |it'?s (a bug|an issue) (where|with) )/i, "")
    .replace(/^(add|create|make) (a )?(ticket|task) (to |for )?/i, "")
    .replace(/^the /i, "")
    .replace(/[.!?,]+$/, "").trim();
  if (t.length > 72) { t = t.slice(0, 72); t = t.slice(0, t.lastIndexOf(" ")); }
  out.title = cap(t);
  return out;
}

// Plain text of stored HTML, for searching and descriptionText (no DOM).
function htmlToText(html) {
  return String(html || "")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}
// Emails mentioned in stored HTML (the editor's mention blot).
function mentionsIn(html) {
  const out = new Set();
  String(html || "").replace(/data-user="([^"]+)"/g, (_, id) => { out.add(id.replace(/&amp;/g, "&")); return ""; });
  return [...out];
}

// ── Acceptance criteria (KB-TASK-12) ─────────────────────────────────────────
// A checklist of up to 50 items, each { id, text (1-500 characters), done }.
// It is STORED as a list of strings "<8-char id>\t<0|1>\t<text>": firestore.rules
// cannot loop and caps an operation at 1000 expressions, so a list of maps
// can't be checked item by item at 50 items, but a list of strings can be
// checked whole (count, shape of every line, text length) with two patterns
// over the joined list. The page, MCP and tests see { id, text, done } through
// decodeCriteria; text never holds a tab or a line break (cleanCriteria folds them).
const AC_MAX_ITEMS = 50;
const AC_MAX_TEXT = 500;
const AC_ID = /^[a-z0-9]{8}$/;
function newCriterionId(taken = new Set()) {
  for (;;) {
    let id = "";
    for (let i = 0; i < 8; i++) id += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)];
    if (!taken.has(id)) return id;
  }
}
function encodeCriteria(list) {
  return (Array.isArray(list) ? list : []).map((c) => `${c.id}\t${c.done ? 1 : 0}\t${c.text}`);
}
function decodeCriteria(stored) {
  const out = [];
  for (const line of Array.isArray(stored) ? stored : []) {
    if (line && typeof line === "object" && typeof line.text === "string") { out.push({ id: String(line.id || ""), text: line.text, done: !!line.done }); continue; }
    const m = /^([a-z0-9]{8})\t([01])\t([\s\S]*)$/.exec(String(line));
    if (m) out.push({ id: m[1], text: m[3], done: m[2] === "1" });
  }
  return out;
}
// Counts from a stored or decoded checklist.
function acCounts(list) {
  const items = decodeCriteria(list);
  return { total: items.length, done: items.filter((c) => c.done).length };
}
// Strings or { text, done, id } → the checklist, or the problems. An item keeps
// its id when it names one that is still free, else when `existing` holds an
// unclaimed item with the same text; else it gets a new id.
function cleanCriteria(input, existing = []) {
  const errors = [];
  if (input == null) return { value: [], errors };
  if (!Array.isArray(input)) return { value: [], errors: ["acceptanceCriteria must be a list"] };
  if (input.length > AC_MAX_ITEMS) errors.push(`acceptanceCriteria is limited to ${AC_MAX_ITEMS} items`);
  const have = decodeCriteria(existing);
  const claimed = new Set(), taken = new Set();
  const items = [];
  input.slice(0, AC_MAX_ITEMS).forEach((raw, i) => {
    const obj = raw && typeof raw === "object" ? raw : { text: raw };
    const text = String(obj.text == null ? "" : obj.text).replace(/\s+/g, " ").trim();
    if (!text) { errors.push(`acceptanceCriteria item ${i + 1} is empty`); return; }
    if (text.length > AC_MAX_TEXT) { errors.push(`acceptanceCriteria item ${i + 1} is limited to ${AC_MAX_TEXT} characters`); return; }
    items.push({ text, done: !!obj.done, wanted: typeof obj.id === "string" && AC_ID.test(obj.id) ? obj.id : "" });
  });
  for (const it of items) {
    if (it.wanted && !taken.has(it.wanted)) { taken.add(it.wanted); it.id = it.wanted; claimed.add(it.wanted); }
  }
  for (const it of items) {
    if (it.id) continue;
    const same = have.find((h) => h.text === it.text && !claimed.has(h.id) && !taken.has(h.id));
    if (same) { it.id = same.id; claimed.add(same.id); taken.add(same.id); }
  }
  for (const it of items) if (!it.id) { it.id = newCriterionId(new Set([...taken, ...have.map((h) => h.id)])); taken.add(it.id); }
  return { value: items.map((it) => ({ id: it.id, text: it.text, done: it.done })), errors };
}

// The activity lines for a change of checklist (before and after both decoded).
function diffCriteria(before, after) {
  const q = (t) => `"${t.length > 80 ? t.slice(0, 79) + "…" : t}"`;
  const lines = [];
  const was = new Map(decodeCriteria(before).map((c) => [c.id, c]));
  const now = decodeCriteria(after);
  const keep = new Set(now.map((c) => c.id));
  for (const c of was.values()) if (!keep.has(c.id)) lines.push(`removed criterion ${q(c.text)}`);
  for (const c of now) {
    const o = was.get(c.id);
    if (!o) lines.push(`added criterion ${q(c.text)}`);
    else {
      if (o.text !== c.text) lines.push(`edited criterion ${q(o.text)} → ${q(c.text)}`);
      if (o.done !== c.done) lines.push(`${c.done ? "ticked" : "unticked"} criterion ${q(c.text)}`);
    }
  }
  const order = (l) => l.filter((c) => was.has(c.id) && keep.has(c.id)).map((c) => c.id).join();
  if (!lines.length && order([...was.values()]) !== order(now)) lines.push("reordered the acceptance criteria");
  return lines.slice(0, 20);
}

// Validates and normalises the writable fields of a task (MCP and page).
// Returns { value, errors }.
function cleanTaskFields(input, { partial = false, existingCriteria = [] } = {}) {
  const v = {}, errors = [];
  const str = (k, max) => {
    if (!(k in input)) return;
    const s = input[k] == null ? "" : String(input[k]);
    if (s.length > max) errors.push(`${k} is limited to ${max} characters`);
    v[k] = s.trim();
  };
  str("title", 200);
  if (!partial && !v.title) errors.push("title is required");
  if ("title" in v && partial && !v.title) errors.push("title can't be empty");
  if ("description" in input) { const s = String(input.description || ""); if (s.length > 200000) errors.push("description is limited to 200000 characters"); v.description = s; }
  if ("type" in input) { if (!TYPES.some((t) => t.key === input.type)) errors.push("type must be task, bug or epic"); else v.type = input.type; }
  if ("priority" in input) { if (input.priority && !PRIORITIES.some((p) => p.key === input.priority)) errors.push("priority must be highest, high, medium, low or lowest"); else v.priority = input.priority || ""; }
  for (const k of ["assignee", "reporter", "previousAssignee"]) if (k in input) { const s = String(input[k] || "").trim().toLowerCase(); if (s && !/^[^@\s]+@[^@\s]+$/.test(s)) errors.push(`${k} must be an email`); else v[k] = s; }
  str("release", 100); str("sprint", 100); str("project", 100); str("epic", 20);
  if ("due" in input) { const s = String(input.due || ""); if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) errors.push("due must be YYYY-MM-DD"); else v.due = s; }
  for (const k of ["estimate", "logged"]) if (k in input) {
    const raw = input[k];
    const n = raw === "" || raw == null ? null : typeof raw === "number" ? (Number.isFinite(raw) ? Math.round(raw * 60) / 60 : NaN) : parseDur(raw);
    if (Number.isNaN(n) || (n != null && (n < 0 || n > 100000))) errors.push(`${k} must be hours or a duration like 10m, 1h 30m or 1d 4h`);
    else v[k] = k === "logged" ? n || 0 : n;
  }
  if ("labels" in input) {
    const l = Array.isArray(input.labels) ? input.labels : [];
    v.labels = [...new Set(l.map((x) => String(x).trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean))].slice(0, 30);
  }
  if ("links" in input) {
    const l = Array.isArray(input.links) ? input.links : [];
    // A PH key, or (blocks / is blocked by only) an Agent Board ticket id, kept as typed (ticket yrjTyVBTfy09asCsoxqN).
    v.links = l.filter((x) => x && LINK_TYPES.includes(x.type) && (keyNumber(x.key) != null || (CROSS_LINK_TYPES.includes(x.type) && isAgentId(x.key))))
      .map((x) => ({ type: x.type, key: isAgentId(x.key) ? String(x.key).trim() : String(x.key).toUpperCase() }))
      .filter((x, i, all) => all.findIndex((y) => linkId(y) === linkId(x)) === i).slice(0, 50);
  }
  if ("acceptanceCriteria" in input) {
    const c = cleanCriteria(input.acceptanceCriteria, existingCriteria);
    errors.push(...c.errors);
    v.acceptanceCriteria = c.value;
  }
  if ("flagged" in input) v.flagged = !!input.flagged;
  return { value: v, errors };
}

// The activity lines for an edit of a ticket's fields: one per field, with the
// old and new value ("changed Priority from Medium to High", "assigned to
// Duong", KB-BOARD-5). names: { person(email), release(id), project(id) } turn
// stored values into what the board shows. Status moves are written by
// statusChange, not here. Shared by the page, the prototype and the tests.
function editActivity(before, after, names = {}) {
  const person = names.person || ((e) => e || "Unassigned"), release = names.release || ((x) => x), project = names.project || ((x) => x);
  const none = (v) => (v === "" || v == null ? "none" : v);
  const out = [];
  const change = (label, a, b) => out.push(`changed ${label} from ${none(a)} to ${none(b)}`);
  const differs = (k) => JSON.stringify(before[k] == null ? "" : before[k]) !== JSON.stringify(after[k] == null ? "" : after[k]);
  const prio = (v) => (PRIORITIES.find((p) => p.key === v) || {}).label || v;
  const hours = (v) => (v === "" || v == null ? "" : fmtH(v));
  if (differs("title")) change("Title", before.title, after.title);
  if (differs("type")) change("Type", (TYPES.find((t) => t.key === before.type) || {}).label || before.type, (TYPES.find((t) => t.key === after.type) || {}).label || after.type);
  if (differs("description")) out.push("edited the description");
  if (differs("assignee")) out.push(after.assignee ? `assigned to ${person(after.assignee)}` : `unassigned (was ${person(before.assignee)})`);
  if (differs("reporter")) change("Reporter", before.reporter ? person(before.reporter) : "", after.reporter ? person(after.reporter) : "");
  if (differs("priority")) change("Priority", prio(before.priority), prio(after.priority));
  if (differs("estimate")) change("Estimate", hours(before.estimate), hours(after.estimate));
  if (differs("logged")) change("Time logged", hours(before.logged || ""), hours(after.logged || ""));
  if (differs("release")) change("Release", before.release ? release(before.release) : "", after.release ? release(after.release) : "");
  if (differs("sprint")) change("Sprint", before.sprint, after.sprint);
  if (differs("project")) change("Project", before.project ? project(before.project) : "", after.project ? project(after.project) : "");
  if (differs("due")) change("Due date", before.due, after.due);
  if (differs("epic")) change("Epic", before.epic, after.epic);
  if (differs("labels")) {
    const a = new Set(before.labels || []), b = new Set(after.labels || []);
    for (const l of b) if (!a.has(l)) out.push(`added label ${l}`);
    for (const l of a) if (!b.has(l)) out.push(`removed label ${l}`);
  }
  if (differs("links")) {
    const { added, removed } = linkChanges(before.links, after.links);
    for (const l of added) out.push(`linked: ${l.type} ${l.key}`);
    for (const l of removed) out.push(`unlinked: ${l.type} ${l.key}`);
  }
  if (!!before.flagged !== !!after.flagged) out.push(after.flagged ? "flagged this ticket" : "removed the flag");
  return out;
}

// ── The board card (kanbanCards/{PH-n}) ─────────────────────────────────────
// The board's listeners read this light copy of a ticket: only what a card
// shows, so opening the board downloads no descriptions, screenshots, links or
// search tokens (REQUIREMENTS.md §12–13). Every writer of a ticket writes its
// card in the same batch or transaction; closedAt (a timestamp) and
// updatedAt/updatedBy ride beside these fields. The server's backfill and the
// tests use the same functions, so a card and its ticket cannot be derived two ways.
// (one string, not a list of quoted words: a lone quoted word that is also an icon name fails test/icon-font.test.mjs)
const CARD_FIELDS = ("key type title status resolution open rank assignee previousAssignee release sprint project "
  + "priority flagged estimate logged due labels epic commentCount attachmentCount acTotal acDone agentTotal agentDone needsMoreWork").split(" ");
const CARD_NORM = {
  key: (v) => String(v || ""),
  type: (v) => v || "task",
  title: (v) => String(v || ""),
  status: (v) => v || "backlog",
  resolution: (v) => v || null,
  rank: (v) => (typeof v === "number" ? v : 0),
  assignee: (v) => v || "",
  previousAssignee: (v) => v || "",
  release: (v) => v || "",
  sprint: (v) => v || "",
  project: (v) => v || "",
  priority: (v) => v || "",
  flagged: (v) => !!v,
  estimate: (v) => (typeof v === "number" ? v : null),
  logged: (v) => (typeof v === "number" ? v : 0),
  due: (v) => v || "",
  labels: (v) => (Array.isArray(v) ? v.slice(0, 30) : []),
  epic: (v) => v || "",
  commentCount: (v) => (Number.isInteger(v) && v > 0 ? v : 0),
  needsMoreWork: (v) => normNeedsWork(v),
};
// A ticket (or a card) → the fields of its card.
function cardOf(t) {
  const c = {};
  for (const k of CARD_FIELDS) {
    if (k === "open") c.open = (t.status || "backlog") !== "done";
    else if (k === "attachmentCount") c.attachmentCount = Array.isArray(t.attachments) ? t.attachments.length : Number.isInteger(t.attachmentCount) && t.attachmentCount > 0 ? t.attachmentCount : 0;
    else if (k === "acTotal" || k === "acDone") {
      const n = Array.isArray(t.acceptanceCriteria) ? acCounts(t.acceptanceCriteria)[k === "acTotal" ? "total" : "done"] : t[k];
      c[k] = Number.isInteger(n) && n > 0 ? n : 0;
    } else if (k === "agentTotal" || k === "agentDone") {
      // Send to Agent (KB-AGENT-1): only the server writes these, so a card
      // carries them only once the ticket has agent tickets; a page writing a
      // card never sends a zero over the server's count.
      if (Number.isInteger(t.agentTotal) && t.agentTotal > 0) c[k] = Number.isInteger(t[k]) && t[k] > 0 ? Math.min(t[k], t.agentTotal) : 0;
    } else c[k] = CARD_NORM[k](t[k]);
  }
  return c;
}

// ── Send to Agent (KB-AGENT-1) ──────────────────────────────────────────────
// A Kanban ticket's owner (its assignee) splits it into agent tickets on the
// Agent Board. kanbanTasks/{PH-n}.agentTickets lists them ({id, projectId}),
// and agentTotal / agentDone (on the ticket and its card) count them, kept by
// the server as the agent tickets move. An agent ticket counts as built once
// it reaches Ready for Testing, or anything after it on the Agent Board.
const AGENT_MAX_TICKETS = 10;
// Below the board's 10,000-character description limit, with room for intake.
const AGENT_DESC_MAX = 9500;
const AGENT_BUILT = ["ready-for-testing", "ready-to-publish", "published-live"];
const AGENT_STATUS_LABEL = {
  backlog: "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment",
  "published-live": "Merged to Main (Live)", archived: "Archived",
};
// An Agent Board ticket (its stored fields) → built or not. A status alone is
// not proof: any editor can write status from a browser, and this decides an
// automatic move of the Kanban ticket under its assignee's name. Built means
// the pipeline itself stamped it — deployCommit, mergeCommit or testVersion,
// which firestore.rules lets only the automation write.
function agentBuilt(item) {
  if (!item) return false;
  const stamped = !!(item.deployCommit || item.mergeCommit || item.testVersion);
  if (AGENT_BUILT.includes(item.status)) return stamped;
  return item.status === "archived" && !!(item.mergeCommit || item.deployCommit);
}
// ── Cross-board dependencies (ticket yrjTyVBTfy09asCsoxqN) ─────────────────
// A Staff Kanban "is blocked by" / "blocks" link may name an Agent Board ticket
// (its 20-character id) as well as a PH key, and an Agent Board ticket's
// dependsOnItemIds may name a PH key. Both sides carry the link: "PH-3 is
// blocked by X" is {is blocked by, X} on PH-3 and "PH-3" in X.kanbanBlocks;
// "X waits for PH-3" is "PH-3" in X.dependsOnItemIds and {blocks, X} on PH-3
// (the server mirrors the agent side: functions/kanban-deps.js).
// A ticket with an open blocker is locked: it can't move past Ready for Dev
// (it may still be withdrawn). The server keeps kanbanLocks/{key} — who it
// waits on and who it blocks, with each one's board, title and column — for
// every member to read, since Agent Board tickets are their owners' own.
const AGENT_ID_RE = /^[A-Za-z0-9]{20}$/;
const isAgentId = (s) => typeof s === "string" && AGENT_ID_RE.test(s.trim()) && keyNumber(s) == null;
const CROSS_LINK_TYPES = ["blocks", "is blocked by"];
const LOCKED_COLUMNS = ["in-progress", "ready-for-testing", "approved", "done"];
const KANBAN_LOCKS = "kanbanLocks";
const LOCK_REASON_MAX = 300;
// One side of a dependency, as kanbanLocks, kanban_get_task and get_backlog_item
// show it. board "kanban": item is the kanbanTasks doc; "agent": the
// backlogItems doc; null when the ticket no longer exists.
// Delivered: an Agent Board ticket Merged to Main (Live) (or archived after
// merging), a Staff Kanban ticket Completed. Closed (no longer blocks): delivered,
// or one that will never deliver — withdrawn, deleted, archived unmerged.
function dependencyRef(board, key, item) {
  const ref = { board, key: String(key), title: null, status: null, column: "Removed", delivered: false, closed: true, gone: true, withdrawn: false };
  if (!item) return ref;
  const status = item.status || "backlog";
  if (board === "agent") {
    const delivered = status === "published-live" || (status === "archived" && !!item.mergeCommit);
    return Object.assign(ref, { title: String(item.title || key).slice(0, 200), status, column: AGENT_STATUS_LABEL[status] || status, delivered, closed: delivered || status === "archived", gone: false, projectId: item.projectId || null });
  }
  const withdrawn = status === "done" && item.resolution === "withdrawn";
  const delivered = status === "done" && !withdrawn;
  return Object.assign(ref, { title: String(item.title || key).slice(0, 200), status, column: statusLabel(status, status === "done" ? item.resolution || "completed" : null), delivered, closed: status === "done", gone: false, withdrawn, assignee: item.assignee || "" });
}
const boardOfKey = (k) => (isAgentId(k) ? "agent" : "kanban");
const BOARD_LABEL = { kanban: "Staff Kanban", agent: "Agent Board" };
// The links that are dependencies: [{ dir: "waits" | "blocks", key, board }].
function dependencyLinks(links) {
  const out = [];
  for (const l of Array.isArray(links) ? links : []) {
    if (!l || !CROSS_LINK_TYPES.includes(l.type) || typeof l.key !== "string") continue;
    const dir = l.type === "is blocked by" ? "waits" : "blocks";
    if (!out.some((x) => x.dir === dir && x.key === l.key)) out.push({ dir, key: l.key, board: boardOfKey(l.key) });
  }
  return out;
}
// An admin's unlock: { by, at, reason, blockers: [keys open when granted] }.
function cleanLockOverride(v) {
  if (!v || typeof v !== "object") return null;
  const reason = String(v.reason == null ? "" : v.reason).replace(/\s+/g, " ").trim().slice(0, LOCK_REASON_MAX);
  if (!reason) return null;
  const blockers = (Array.isArray(v.blockers) ? v.blockers : []).filter((k) => typeof k === "string" && k).slice(0, 50);
  return { by: String(v.by || ""), at: String(v.at || ""), reason, blockers };
}
// waiting: dependencyRef rows for the ticket's blockers; override as above.
// → { locked, open: [rows still open], overridden }. An override covers the
// blockers that were open when it was granted; a new blocker locks again.
function lockOf(waiting, override) {
  const open = (waiting || []).filter((r) => r && !r.closed);
  const ov = cleanLockOverride(override);
  const overridden = !!ov && open.length > 0 && open.every((r) => ov.blockers.includes(r.key));
  return { locked: open.length > 0 && !overridden, open, overridden };
}
// One blocker in words: "D6vf… (Agent Board: PH Website MCP, Backlog)".
const dependencyText = (r) => `${r.key} (${BOARD_LABEL[r.board] || r.board}: ${r.title || r.key}, ${r.column})`;
// A move the lock refuses → the reason, else null. lock: a kanbanLocks doc or
// lockOf() result ({ locked, open|waitingOn }).
function moveRefusal(task, status, resolution, lock) {
  if (!task || !lock || !lock.locked) return null;
  if (!LOCKED_COLUMNS.includes(status) || status === task.status) return null;
  if (status === "done" && resolution === "withdrawn") return null;
  const open = (lock.open || (lock.waitingOn || []).filter((r) => !r.closed));
  return `${task.key} is locked until its blocker${open.length === 1 ? " is" : "s are"} delivered: waiting on ${open.map(dependencyText).join("; ") || "another ticket"}. It can stay in Backlog or Ready for Dev, or be withdrawn.`;
}
// kanbanLocks/{key} as the server stores it. waiting / blocks: dependencyRef rows.
function lockDoc(key, waiting, blocks, override) {
  const l = lockOf(waiting, override);
  const strip = (r) => ({ board: r.board, key: r.key, title: r.title, column: r.column, status: r.status, delivered: r.delivered, closed: r.closed, gone: r.gone, withdrawn: !!r.withdrawn });
  return { key, locked: l.locked, overridden: l.overridden, waitingOn: (waiting || []).map(strip), blocks: (blocks || []).map(strip), override: cleanLockOverride(override) };
}
// The note an assignee gets when the lock lifts by itself.
function unlockedText(key, waiting) {
  const rows = waiting || [];
  const anyWithdrawn = rows.some((r) => !r.delivered && r.closed);
  const agent = rows.some((r) => r.board === "agent" && r.delivered);
  if (anyWithdrawn && !rows.some((r) => r.delivered)) return `${key} is unlocked: its blocker was withdrawn or removed, not delivered`;
  return `${key} is ready to start: its blocker ${rows.length > 1 ? "tickets are" : "is"} ${agent ? "live" : "done"}`;
}

// The agent tickets that still exist → { total, done }.
function agentRollup(items) {
  const live = (items || []).filter(Boolean);
  return { total: live.length, done: live.filter(agentBuilt).length };
}
// Agent status roll-up (ticket YXmH8Ps10jL63duvdscx): one read-only row per
// linked agent ticket, for everyone on the project — the Kanban modal's
// Agent tickets panel and kanban_get_task over MCP. The agent boards stay
// personal; this only reports where each child is.
// linked: the ticket's agentTickets; get(id) → the Agent Board ticket's
// stored fields, null when it is gone, undefined while still loading.
const AGENT_BLOCKED_LABEL = {
  "waiting-on-input": "Waiting on an answer", "waiting-on-dependency": "Waiting on another ticket",
  "model-unavailable": "Needs Claude Opus", "tools-unavailable": "Tools missing",
};
function agentBlocked(item) {
  const b = item && item.blocked;
  if (!b || typeof b !== "object" || !b.reason) return null;
  const reason = String(b.reason).slice(0, 60);
  return { reason, label: AGENT_BLOCKED_LABEL[reason] || "Blocked", note: String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 300) };
}
function agentLastFailure(item) {
  const f = item && item.lastFailureReason;
  if (!f || typeof f !== "object" || !(f.text || f.category)) return null;
  return { category: String(f.category || "").slice(0, 60), text: String(f.text || "").replace(/\s+/g, " ").trim().slice(0, 300), at: f.at || null };
}
function agentRollupRows(linked, get) {
  return (Array.isArray(linked) ? linked : []).filter((x) => x && typeof x.id === "string" && x.id).map((x) => {
    const it = get(x.id);
    const row = { id: x.id, projectId: x.projectId || (it && it.projectId) || null };
    if (it === undefined) return Object.assign(row, { loading: true });
    if (!it) return Object.assign(row, { removed: true, column: "Removed", built: false, blocked: null, lastFailure: null, owner: null, title: null, status: null });
    return Object.assign(row, {
      title: it.title || x.id, status: it.status || "backlog",
      column: AGENT_STATUS_LABEL[it.status || "backlog"] || it.status,
      owner: it.boardOwnerEmail || it.ownerEmail || null,
      built: agentBuilt(it), blocked: agentBlocked(it), lastFailure: agentLastFailure(it),
    });
  });
}
// The roll-up as one plain object (no Firestore types): what the server
// stores at kanbanTasks/{key}/agentRollup/status for every member to read
// live (agent boards are personal, so other members cannot read the agent
// tickets themselves), and what kanban_get_task returns. Same rows, so the
// panel and MCP cannot drift. get(id) as for agentRollupRows, never undefined.
const AGENT_ROLLUP_DOC = "status";
const isoAt = (v) => {
  if (!v) return null;
  if (typeof v.toDate === "function") { try { return v.toDate().toISOString(); } catch (e) { return null; } }
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString();
  if (typeof v === "string") return v.slice(0, 40);
  if (typeof v._seconds === "number") return new Date(v._seconds * 1000).toISOString();
  if (typeof v.seconds === "number") return new Date(v.seconds * 1000).toISOString();
  return null;
};
function agentRollupSummary(linked, get) {
  const rows = agentRollupRows(linked, (id) => get(id) || null);
  const live = rows.filter((r) => !r.removed);
  const done = live.filter((r) => r.built).length;
  return {
    total: live.length, done, linked: rows.length,
    allBuilt: live.length > 0 && done === live.length && live.length === rows.length,
    tickets: rows.map((r) => ({
      id: r.id, projectId: r.projectId || null, title: r.title || null, status: r.status || null, column: r.column,
      owner: r.owner || null, built: !!r.built, removed: !!r.removed,
      blocked: r.blocked ? { reason: r.blocked.reason, label: r.blocked.label, note: r.blocked.note || null } : null,
      lastFailure: r.lastFailure ? { category: r.lastFailure.category || null, text: r.lastFailure.text || null, at: isoAt(r.lastFailure.at) } : null,
    })),
  };
}
// Only the ticket's assignee may send it to an agent, and only while it is open.
function canSendToAgent(t, me) {
  if (!t || !t.key || !me || !t.assignee) return false;
  if (t.status === "done") return false;
  return canonicalEmail(t.assignee) === canonicalEmail(me);
}
// A proposed or edited split → tickets the server accepts, or { error }.
function cleanAgentSplit(list) {
  if (!Array.isArray(list) || !list.length) return { error: "Add at least one agent ticket." };
  if (list.length > AGENT_MAX_TICKETS) return { error: `At most ${AGENT_MAX_TICKETS} agent tickets at a time.` };
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const x = list[i] || {};
    const title = String(x.title || "").replace(/\s+/g, " ").trim();
    const description = String(x.description || "").trim();
    if (!title) return { error: `Agent ticket ${i + 1} needs a title.` };
    if (title.length > 200) return { error: `Agent ticket ${i + 1}'s title is over 200 characters.` };
    if (description.length > 6000) return { error: `Agent ticket ${i + 1}'s description is over 6000 characters.` };
    const ac = (Array.isArray(x.acceptanceCriteria) ? x.acceptanceCriteria : String(x.acceptanceCriteria || "").split(/\r?\n/))
      .map((c) => String(c && typeof c === "object" ? c.text || "" : c || "").replace(/^\s*[-*•]\s*/, "").replace(/\s+/g, " ").trim()).filter(Boolean);
    if (ac.length > 20) return { error: `Agent ticket ${i + 1} has more than 20 acceptance criteria.` };
    if (ac.some((c) => c.length > 500)) return { error: `An acceptance criterion on agent ticket ${i + 1} is over 500 characters.` };
    // The written description repeats the criteria (Outcome and Test steps); the
    // board saves at most 10,000 characters, so a longer one could never be edited,
    // approved or archived there. Measured with the longest Kanban title and link.
    const longest = agentTicketDesc({ title, description, acceptanceCriteria: ac }, { key: "PH-99999", title: "x".repeat(200), url: "x".repeat(200) }).length;
    if (longest > AGENT_DESC_MAX) return { error: `Agent ticket ${i + 1} is too long for the Agent Board: shorten its description or criteria by about ${longest - AGENT_DESC_MAX} characters.` };
    out.push({ title, description, acceptanceCriteria: ac });
  }
  return { tickets: out };
}
// An agent ticket's description, in the Agent Board's four intake sections.
// The acceptance criteria become its test steps; the Kanban ticket is its spec.
function agentTicketDesc(x, kanban) {
  const ac = x.acceptanceCriteria || [];
  const outcome = [x.description || x.title, ac.length ? "Acceptance criteria:\n" + ac.map((c) => `- ${c}`).join("\n") : ""].filter(Boolean).join("\n\n");
  const steps = ac.length ? ac.map((c, i) => `${i + 1}. Check: ${c}`).join("\n") : "";
  return [
    `## Outcome\n${outcome}`,
    `## Test steps\n${steps}`,
    "## Dependencies\n",
    `## Spec reference\nStaff Kanban ticket ${kanban.key} "${String(kanban.title || "").slice(0, 200)}" (Send to Agent), ${kanban.url || ticketHash(kanban.key)}`,
  ].join("\n\n");
}
// A patch to a ticket → the patch to its card (only what it changes).
function cardPatchOf(patch) {
  const c = {};
  for (const k of Object.keys(CARD_NORM)) if (k in patch) c[k] = CARD_NORM[k](patch[k]);
  if ("status" in patch) c.open = (patch.status || "backlog") !== "done";
  if ("acceptanceCriteria" in patch) { const n = acCounts(patch.acceptanceCriteria); c.acTotal = n.total; c.acDone = n.done; }
  if ("attachments" in patch) c.attachmentCount = Array.isArray(patch.attachments) ? patch.attachments.length : 0;
  return c;
}

// ── Screenshots in a description ────────────────────────────────────────────
// Pasted and dropped screenshots are stored in Storage and the description
// holds their download URL; a data: URI inline would be downloaded by every
// listener and fills the description's size limit in two or three pictures.
const INLINE_IMG = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+)\2/gi;
function hasInlineImages(html) { return /<img\b[^>]*\bsrc\s*=\s*["']data:image\//i.test(String(html || "")); }
// Replaces each distinct inline image with `await upload(dataUri)` (a URL).
async function externaliseInlineImages(html, upload) {
  const src = String(html || "");
  const found = new Set();
  src.replace(INLINE_IMG, (m, a, q, uri) => { found.add(uri); return m; });
  if (!found.size) return src;
  const urls = new Map();
  for (const uri of found) urls.set(uri, await upload(uri));
  return src.replace(INLINE_IMG, (m, a, q, uri) => `${a}${q}${String(urls.get(uri)).replace(/&(?!amp;)/g, "&amp;")}${q}`);
}
// "data:image/jpeg;base64,…" → { contentType, base64 }, or null.
function dataUriParts(uri) {
  const m = /^data:([^;,]+);base64,([\s\S]*)$/.exec(String(uri || ""));
  return m ? { contentType: m[1], base64: m[2].replace(/\s+/g, "") } : null;
}

// ── Approval tickets (uTgCKSNOnAJTZsgMSCex, 14 Dec 2026) ───────────────────
// A Staff Kanban ticket that asks a person to approve content (the weekly
// blog, LinkedIn and video approvals) shows one Approve button and a Request
// changes link instead of asking for each tick box. It is an approval ticket
// when it carries the label approval, or (tickets filed before the label)
// its title starts with "Approve".
// (A pattern, not a quoted word: the icon-font check reads every quoted icon-like word as an icon.)
const APPROVAL_LABEL_RE = /^\s*approval\s*$/i;
function isApprovalTicket(t) {
  if (!t) return false;
  const labels = Array.isArray(t.labels) ? t.labels : [];
  if (labels.some((l) => APPROVAL_LABEL_RE.test(String(l || "")))) return true;
  return /^\s*approve\b/i.test(String(t.title || ""));
}
// The criteria Approve ticks: those that are approvals ("Video approved"). A
// criterion that is a later step ("Posted on LinkedIn after the blog post is
// live") is left for whoever does it. A ticket whose criteria name no approval
// at all treats every criterion as one.
const APPROVAL_CRITERION_RE = /\bapprov/i;
function approvalCriteria(list) {
  const l = Array.isArray(list) ? list : [];
  const named = l.filter((c) => c && APPROVAL_CRITERION_RE.test(String(c.text || "")));
  return named.length ? named : l.filter(Boolean);
}
// What pressing Approve does to a ticket's criteria:
// → { tick: [ids to tick], approved: bool (every approval criterion is done
//   already), completes: bool (no criterion left open afterwards, so the ticket
//   is Completed, which releases the Agent Board tickets waiting on it),
//   remaining: [texts of the criteria left open] }.
function approvalPlan(t) {
  const list = Array.isArray(t && t.acceptanceCriteria) ? t.acceptanceCriteria : [];
  const appr = approvalCriteria(list);
  const tick = appr.filter((c) => !c.done).map((c) => c.id);
  const remaining = list.filter((c) => c && !c.done && !tick.includes(c.id)).map((c) => String(c.text || ""));
  return { tick, approved: !tick.length && (appr.length > 0 || t.status === "done"), completes: !remaining.length, remaining };
}
// The links in a ticket's description, in order and once each: [{ text, url }].
// Only http(s) links; text is the link's own words, or the line it sits on.
function linksInHtml(html) {
  const out = [];
  const s = String(html || "");
  const add = (url, text) => {
    url = String(url || "").replace(/&amp;/g, "&").trim();
    if (!/^https?:\/\//i.test(url) || out.some((x) => x.url === url)) return;
    out.push({ text: htmlToText(String(text || "")).replace(/\s+/g, " ").trim().slice(0, 120) || url, url });
  };
  const re = /<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(s))) add(m[2] != null ? m[2] : m[3], m[4]);
  // Bare addresses typed or pasted as plain text.
  const plain = s.replace(re, " ").replace(/<[^>]+>/g, " ");
  for (const u of plain.match(/https?:\/\/[^\s<>"')\]]+/gi) || []) add(u.replace(/[.,;:!?]+$/, ""), "");
  return out;
}
// The Request changes link: a new Claude chat already holding the ticket's
// context (its key and title, its items and their links, the Agent Board
// tickets it waits on and releases) and what to do with the feedback. The
// chat needs the PH Agent Console connector to write anything back.
const CLAUDE_NEW_CHAT = "https://claude.ai/new";
function requestChangesPrompt(t, { links = [], waitingOn = [], blocks = [], ticketUrl = "" } = {}) {
  const key = String((t && t.key) || "");
  const list = Array.isArray(t && t.acceptanceCriteria) ? t.acceptanceCriteria : [];
  const items = approvalCriteria(list).map((c) => `- ${String(c.text || "").slice(0, 120)}`);
  const agent = (rows) => rows.filter((r) => r && r.board === "agent").map((r) => `- ${r.key}: ${String(r.title || r.key).slice(0, 120)} (${r.column || "unknown column"})`);
  const lines = [
    `I need changes before I can approve Staff Kanban ticket ${key}: "${String((t && t.title) || "").slice(0, 160)}".`,
    ticketUrl ? `Ticket: ${ticketUrl}` : "",
    items.length ? `Items to approve:\n${items.join("\n")}` : "",
    links.length ? `Links:\n${links.slice(0, 12).map((l) => `- ${l.text === l.url ? l.url : `${l.text}: ${l.url}`}`).join("\n")}` : "",
    agent(waitingOn).length ? `Agent Board tickets that produce this content:\n${agent(waitingOn).join("\n")}` : "",
    agent(blocks).length ? `Agent Board tickets waiting on this approval:\n${agent(blocks).join("\n")}` : "",
    `Using the PH Agent Console connector: read the ticket with kanban_get_task("${key}"), then ask me what needs to change for each item. When I have told you, write my feedback on ${key} with kanban_comment, starting "Changes requested:"; record it as rework on each Agent Board ticket that produces the content with add_item_comment (and send it back with fail_testing if it is in Ready for Testing); leave ${key} open and its approval boxes unticked so it comes back to me for approval. Then tell me what you wrote where.`,
  ];
  return lines.filter(Boolean).join("\n\n");
}
const requestChangesUrl = (t, ctx) => `${CLAUDE_NEW_CHAT}?q=${encodeURIComponent(requestChangesPrompt(t, ctx))}`;

// ── Where a ticket stands (KB-CTX-3) ──────────────────────────────────────
// One or two plain lines for the top of its comments: where it is and what
// happens next. Worked out from the ticket itself, so it is right at every
// stage without anyone writing it. name(email) → the person's name; lock: its
// kanbanLocks doc or lockOf() result.
function kanbanStanding(t, { name = (e) => String(e).split("@")[0], lock = null } = {}) {
  if (!t || !t.status) return [];
  const cut = (s, n) => { const x = String(s || "").replace(/\s+/g, " ").trim(); return x.length > n ? `${x.slice(0, n - 1).trimEnd()}…` : x; };
  const who = t.assignee ? name(t.assignee) : "";
  if (t.status === "done") return t.resolution === "withdrawn" ? ["Withdrawn. Nothing more is planned."] : ["Completed. Nothing more to do."];
  const total = Number.isInteger(t.agentTotal) ? t.agentTotal : 0, built = Number.isInteger(t.agentDone) ? t.agentDone : 0;
  const agents = total ? ` ${built} of ${total} agent ticket${total > 1 ? "s" : ""} built.` : "";
  const open = lock && lock.locked ? (lock.open || (lock.waitingOn || []).filter((r) => !r.closed)) : [];
  if (open.length) return [`Waiting for ${cut(open[0].title || open[0].key, 70)}${open.length > 1 ? ` and ${open.length - 1} more` : ""}.`, "Next: it unlocks by itself once that is delivered."];
  const sentBack = normNeedsWork(t.needsMoreWork);
  if (sentBack && ADVANCE_FROM.includes(t.status)) return sentBack.kind === "scope"
    ? [`Scope extended: ${cut(sentBack.reason, 90)}`, `Next: ${who || "someone"} adds it and sends it back to testing.`]
    : [`Sent back from testing: ${cut(sentBack.reason, 90)}`, `Next: ${who || "someone"} fixes it and sends it back to testing.`];
  const at = `${statusLabel(t.status, null)}${who ? `, with ${who}` : ", not assigned"}.${agents}`;
  const next = {
    backlog: who ? `${who} checks it and moves it to Ready for Dev.` : "someone takes it.",
    "ready-for-dev": who ? `${who} starts it.` : "someone takes it.",
    "in-progress": total && built < total ? "the agents finish building, then it goes to testing." : `${who || "someone"} finishes it and sends it to testing.`,
    "ready-for-testing": who ? `${who} tests it.` : "someone tests it.",
    approved: "it is released, then marked Completed.",
  }[t.status];
  return next ? [at, `Next: ${next}`] : [at];
}

module.exports = { STATUSES, STATUS_KEYS, STATUS_LABEL, RESOLUTIONS, TYPES, PRIORITIES, LINK_TYPES, INVERSE_LINK, linkChanges, inverseOf, CORE_FIELDS, OPTIONAL_FIELDS, FIELD_LABEL, FIELD_KEYS, defaultFields, currentReleaseId, normaliseSettings, res, statusLabel, statusShort, typeOf, prioOf, remaining, keyNumber, keyOf, ticketSub, ticketHash, ticketFromSub, toMins, fmtH, parseDur, fmtUnit, isoDay, fmtDate, daysBetween, workingDaysUntil, rankBetween, prioRank, needsWork, TESTING_TYPE_ORDER, typeBand, boardBand, byBoardOrder, dropNeighbours, PERSON_ALIASES, setPersonAliases, canonicalEmail, REACTIONS, reactionPeople, reactionToggle, isAliasEmail, NEEDS_WORK_BACK, NEEDS_WORK_TO, sentToTestingBy, lastTestingMove, sendBackTo, normNeedsWork, SEND_BACK_KINDS, sendBackKind, PASS_RATINGS, isPass, normPassRating, developerOf, TEMPLATE_MAX, TEMPLATE_TOKENS, DEFAULT_TEMPLATES, cleanTemplates, fillTemplate, commentOf, statusChange, PERF_TZ, perfMonth, isPerfMonth, perfMonths, perfMonthLabel, PERF_COUNTS, perfSummary, byPerf, cleanTeams, parseActivity, fmtAge, ticketHistory, STAFF_RECENT_DAYS, STAFF_COLUMNS, activityMoves, staffSummary, staffSummaryKeys, soundAlikes, matchSpokenNames, MAX_LEVELS, LEVEL_NAMES, levelName, ancestorsOf, levelOf, heightOf, parentProblem, canHaveChildren, isFinished, rollup, parentsToAdvance, fold, MAX_TOKENS, searchTokens, queryToken, searchTickets, PICK_LIMIT, matchesQuery, filterTasks, SHOW_FILTERS, SHOW_COLUMNS, matchesShow, CAPACITY_HOURS_PER_DAY, releaseReport, AGENT_LABELS, agentDraft, htmlToText, mentionsIn, AC_MAX_ITEMS, AC_MAX_TEXT, newCriterionId, encodeCriteria, decodeCriteria, acCounts, cleanCriteria, diffCriteria, cleanTaskFields, editActivity, CARD_FIELDS, cardOf, AGENT_MAX_TICKETS, AGENT_DESC_MAX, AGENT_BUILT, AGENT_STATUS_LABEL, agentBuilt, AGENT_ID_RE, isAgentId, CROSS_LINK_TYPES, LOCKED_COLUMNS, KANBAN_LOCKS, LOCK_REASON_MAX, dependencyRef, boardOfKey, BOARD_LABEL, dependencyLinks, cleanLockOverride, lockOf, dependencyText, moveRefusal, lockDoc, unlockedText, agentRollup, AGENT_BLOCKED_LABEL, agentBlocked, agentLastFailure, agentRollupRows, AGENT_ROLLUP_DOC, agentRollupSummary, canSendToAgent, cleanAgentSplit, agentTicketDesc, cardPatchOf, hasInlineImages, externaliseInlineImages, dataUriParts, APPROVAL_LABEL_RE, isApprovalTicket, approvalCriteria, approvalPlan, linksInHtml, CLAUDE_NEW_CHAT, requestChangesPrompt, requestChangesUrl, kanbanStanding };
