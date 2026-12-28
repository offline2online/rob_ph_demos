"use strict";
// GENERATED from public/js/go-live-core.js by scripts/gen-go-live-core-cjs.sh — edit that file, then run this script.
// Release go-live and Complete project (ticket EW55WT89EMmXn8Bzf0Az): the words and
// rules the console and the server share. functions/go-live-core.js is the generated
// CommonJS copy (scripts/gen-go-live-core-cjs.sh); edit this file, then run it.
//
//   Released   a Platform project whose release went live and whose pages are written
//   Completed  an Internal operations project finished with "Complete project"
//   Archived   a project that was dropped: no documentation
//
// All three are stored as projects/{id}.archived: true, so everything that leaves a
// closed project alone keeps doing so; projects/{id}.completion says which it is.
// `completion` and `releases/{id}.goLive` are written by functions/go-live.js only.
//   completion {state, runId, error?, releaseId?, releaseLabel?, at, byEmail}
//   state: writing | failed (still active) | released | completed | reopened (active)
// goLiveRuns/{runId}.status: requested -> writing -> written -> awaiting-approval ->
//   approved, or failed. Pure functions, no DOM and no Firestore.

const AREA_PLATFORM = "Platform";
const AREA_INTERNAL = "Internal operations";
const AREAS = [AREA_PLATFORM, AREA_INTERNAL];
const RUNNING = ["requested", "writing", "written"];
const OPEN_TICKET_STATUSES = ["backlog", "ready-for-testing", "ready-to-publish"];
const TICKET_LABELS = { backlog: "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment" };

const text = (v) => (typeof v === "string" ? v.trim() : "");
const projectTypeOf = (p) => (p && AREAS.includes(p.type) ? p.type : "");

// ── What a project is now ────────────────────────────────────────────────
function projectState(p) {
  if (!p || p.archived !== true) return "active";
  const s = p.completion && p.completion.state;
  return s === "released" || s === "completed" ? s : "archived";
}
function projectStateLabel(p) {
  const s = projectState(p);
  if (s === "released") return `Released${p.completion.releaseLabel ? ` · ${p.completion.releaseLabel}` : ""}`;
  return s === "completed" ? "Completed" : s === "archived" ? "Archived" : "Active";
}
// The documentation being written for a project that is still active: null, or
// {state: "writing" | "failed", error}.
function projectWriting(p) {
  const c = p && p.archived !== true ? p.completion : null;
  return c && (c.state === "writing" || c.state === "failed") ? { state: c.state, error: text(c.error), runId: c.runId || "" } : null;
}

// ── Releases ─────────────────────────────────────────────────────────────
const releaseShort = (r) => text(r && r.version) || text(r && r.name) || "(unnamed)";
const releaseSection = (r) => (text(r && r.version) ? `Release ${text(r.version)}` : text(r && r.name) || "Release");
const runIdFor = (kind, id) => `${kind}-${id}`;
const pageIdFor = (runId, key) => `golive-${runId}-${key}`;

// Which projects one Go live covers. `finishing`: the ones it will release;
// `released`: already Released in this release, so the set stays whole.
function planRelease(release, projects) {
  const live = (projects || []).filter((p) => p && p.id !== "general");
  const mine = live.filter((p) => p.releaseId === release.id && projectState(p) !== "archived");
  const active = mine.filter((p) => projectState(p) === "active");
  return {
    finishing: active.filter((p) => projectTypeOf(p) === AREA_PLATFORM),
    released: mine.filter((p) => projectState(p) === "released" && projectTypeOf(p) === AREA_PLATFORM),
    internal: active.filter((p) => projectTypeOf(p) === AREA_INTERNAL),
    untyped: active.filter((p) => !projectTypeOf(p)),
    unassigned: live.filter((p) => projectState(p) === "active" && projectTypeOf(p) === AREA_PLATFORM && !p.releaseId),
  };
}
const quoted = (list) => list.map((p) => `"${p.name || p.id}"`).join(", ");
// Why Go live cannot start ("" when it can).
function releaseRefusal(release, plan, run) {
  if (run && RUNNING.includes(run.status)) return "The documentation for this release is being written now.";
  if (plan.untyped.length) return `Choose a type for ${quoted(plan.untyped)} first (Project Settings). A project with no type cannot be finished.`;
  if (release.status === "live" && !plan.finishing.length) return "This release is already live and none of its projects is active.";
  return "";
}
function projectRefusal(project, run) {
  if (!projectTypeOf(project)) return "Choose a type for this project first (Project Settings). A project with no type cannot be finished.";
  if (projectTypeOf(project) === AREA_PLATFORM) return "A Platform project is finished by its release: use Go live on the release.";
  if (projectState(project) !== "active") return `This project is already ${projectStateLabel(project).toLowerCase()}.`;
  if (run && RUNNING.includes(run.status)) return "This project's documentation is being written now.";
  return "";
}

// ── The confirmation ─────────────────────────────────────────────────────
// `facts` is what POST /mcp/go-live/preview answers. One plain-text message.
function confirmText(facts) {
  const n = (c, w) => `${c} ${w}${c === 1 ? "" : "s"}`;
  const out = [];
  const release = facts.kind === "release";
  if (release) {
    const names = facts.projects.map((p) => `• ${p.name}`);
    out.push(names.length ? `Projects in this release:\n${names.join("\n")}` : "No active Platform project is assigned to this release, so no documentation is written.");
  }
  const rows = facts.projects.flatMap((p) => [
    ...p.tickets.map((t) => `• ${p.name}: ${t.title} (${TICKET_LABELS[t.status] || t.status})`),
    ...(p.ticketCount > p.tickets.length ? [`• ${p.name}: ${n(p.ticketCount - p.tickets.length, "more ticket")}`] : []),
    ...p.tasks.map((t) => `• ${p.name}: ${t.key} ${t.title} (Staff Kanban)`),
    ...(p.taskCount > p.tasks.length ? [`• ${p.name}: ${n(p.taskCount - p.tasks.length, "more Staff Kanban task")}`] : []),
  ]);
  const tickets = facts.projects.reduce((s, p) => s + p.ticketCount, 0), tasks = facts.projects.reduce((s, p) => s + p.taskCount, 0);
  if (facts.projects.length) out.push(rows.length ? `Outstanding: ${n(tickets, "open ticket")}, ${n(tasks, "open Staff Kanban task")}\n${rows.join("\n")}` : "Outstanding: nothing.");
  if (facts.internal && facts.internal.length) out.push(`Not included (Internal operations): ${facts.internal.join(", ")}.`);
  if (facts.unassigned && facts.unassigned.length) out.push(`Platform projects with no release, not included: ${facts.unassigned.join(", ")}.`);
  if (release) {
    if (!facts.live) out.push("A live release cannot go back to draft.");
    if (facts.projects.length) out.push("The projects become Released once their documentation is saved as drafts. Every ticket is kept.");
  } else out.push("The project becomes Completed once its documentation is saved as drafts under Internal operations. Every ticket is kept.");
  return out.join("\n\n");
}

// ── The pages ────────────────────────────────────────────────────────────
const RELEASE_PAGES = [
  { key: "whats-new", title: "What's new" },
  { key: "capability-", title: "How each capability works", many: true },
  { key: "how-it-connects", title: "How the capabilities connect" },
  { key: "api", title: "API and integration" },
  { key: "deployment", title: "Deployment and upgrade" },
  { key: "security", title: "Security" },
  { key: "known-limits", title: "Known limits" },
];
const PROJECT_PAGES = [
  { key: "what-it-is", title: "Overview" },
  { key: "how-it-works", title: "How it works" },
  { key: "running-it", title: "Running it" },
  { key: "integrations", title: "Integrations" },
  { key: "security", title: "Security" },
  { key: "known-limits", title: "Known limits" },
];
const pagesFor = (kind) => (kind === "release" ? RELEASE_PAGES : PROJECT_PAGES);
function missingPages(kind, keys) {
  return pagesFor(kind).filter((p) => !keys.some((k) => (p.many ? k.startsWith(p.key) && k.length > p.key.length : k === p.key))).map((p) => p.title);
}

// ── Documentation areas ──────────────────────────────────────────────────
// A document's or section's own `area`, else the nearest section's above it,
// else the type of the project it is linked to; "" when none says.
function areaOf(entity, cats, projects) {
  const byId = new Map((cats || []).map((c) => [c.id, c]));
  const seen = new Set();
  if (entity && AREAS.includes(entity.area)) return entity.area;
  let id = entity && (entity.categoryId || entity.parentId);
  while (id && !seen.has(id)) {
    seen.add(id);
    const c = byId.get(id);
    if (c && AREAS.includes(c.area)) return c.area;
    id = c && c.parentId;
  }
  return projectTypeOf((projects || []).find((p) => p.id === (entity && entity.projectId)));
}
function matchesArea(area, filter) {
  return !filter || filter === "all" || (filter === "unassigned" ? !area : area === filter);
}

module.exports = { AREA_PLATFORM, AREA_INTERNAL, AREAS, RUNNING, OPEN_TICKET_STATUSES, projectTypeOf, projectState, projectStateLabel, projectWriting, releaseShort, releaseSection, runIdFor, pageIdFor, planRelease, releaseRefusal, projectRefusal, confirmText, RELEASE_PAGES, PROJECT_PAGES, pagesFor, missingPages, areaOf, matchesArea };
