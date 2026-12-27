// The Ownership section of Project Settings, and the "Needed by" chip of a
// ticket split off another project's (2WFBsUXFivYcDuOvTRXA). The list is the
// code owners file itself: code-owners.js is generated from .github/CODEOWNERS,
// so there is nothing to edit here. Rendering only, checked without a browser by
// test/ownership-view.test.mjs.
import { CODE_OWNERS } from "./code-owners.js";

function escapeHTML(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// One row per path: what the project owns alone, what it owns and shares, then
// other projects' paths it may change.
export function ownershipRows(projectId, record = CODE_OWNERS) {
  const nameOf = (id) => (record.projects.find((p) => p.id === id) || {}).name || id;
  const sharedNames = (r) => (r.shared.includes("all") ? ["Every project"] : r.shared.map(nameOf).sort((a, b) => a.localeCompare(b)));
  const own = record.rules.filter((r) => r.project === projectId);
  const row = (r, access, projects) => ({ id: r.path, path: r.path, access, projects });
  return [
    ...own.filter((r) => !r.shared.length).map((r) => row(r, "Owned", [])),
    ...own.filter((r) => r.shared.length).map((r) => row(r, "Owned, shared", sharedNames(r))),
    ...record.rules.filter((r) => r.project && r.project !== projectId && (r.shared.includes("all") || r.shared.includes(projectId)))
      .map((r) => row(r, "Shared by its owner", [nameOf(r.project)])),
  ];
}

// What nobody owns yet, across the repo.
export function unownedLine(record = CODE_OWNERS) {
  const n = record.rules.filter((r) => !r.project).length;
  if (!n) return "Every path in the repo has an owner.";
  return n === 1 ? "1 path in the repo has no owner yet." : `${n} paths in the repo have no owner yet.`;
}

// The line above the list: the projects this one shares with.
export function ownershipSummary(project, record = CODE_OWNERS) {
  const id = project && project.id;
  const own = record.rules.filter((r) => r.project === id);
  if (!own.length) {
    const folder = project && typeof project.repoFolder === "string" ? project.repoFolder.trim().replace(/\/+$/, "") : "";
    return folder
      ? `Not in the code owners file yet. Until its first release adds it, this project owns its repo folder, ${folder}/.`
      : "This project owns no paths, so its tickets are not checked for other projects' files.";
  }
  const all = own.some((r) => r.shared.includes("all"));
  const names = [...new Set(own.flatMap((r) => r.shared.filter((s) => s !== "all")).concat(record.rules.filter((r) => r.project && r.project !== id && r.shared.includes(id)).map((r) => r.project)))]
    .map((p) => (record.projects.find((x) => x.id === p) || {}).name || p).sort((a, b) => a.localeCompare(b));
  if (!names.length) return all ? "Shares some paths with every project." : "Shares no paths with another project.";
  return `Shares paths with ${names.join(", ")}${all ? ", and some with every project" : ""}.`;
}

// The list's columns, for createDocsList (docs-grid.js).
export const OWNERSHIP_COLUMNS = [
  { key: "path", header: "Path", flex: 3, minWidth: 220, text: (r) => r.path, html: (r) => `<code title="${escapeHTML(r.path)}">${escapeHTML(r.path)}</code>` },
  { key: "access", header: "Access", width: 170, text: (r) => r.access, html: (r) => `<span class="docs-status-chip">${escapeHTML(r.access)}</span>` },
  { key: "projects", header: "Shared with", flex: 2, minWidth: 160, text: (r) => r.projects.join(", "), html: (r) => (r.projects.length ? `<span title="${escapeHTML(r.projects.join(", "))}">${escapeHTML(r.projects.join(", "))}</span>` : '<span class="interface-row-empty">Nobody</span>') },
];

// "Needed by <ticket>": this one was split off that ticket, which waits for it.
// `find` and `projectName` read the tickets and projects the page holds.
export function neededByChipHTML(item, find, projectName) {
  if (!item || (item.status || "backlog") !== "backlog") return "";
  const ids = (Array.isArray(item.requiredByItemIds) ? item.requiredByItemIds : []).filter((x) => typeof x === "string" && x);
  if (!ids.length) return "";
  const from = item.splitFrom && typeof item.splitFrom === "object" ? item.splitFrom : {};
  const links = ids.map((id) => {
    const t = find(id);
    const title = (t && t.title) || (from.itemId === id && from.title) || "another ticket";
    const project = (t && projectName(t.projectId)) || (from.itemId === id && from.projectName) || "";
    return { id, title, project };
  });
  const hover = `Builds first. Waiting for it:\n${links.map((l) => `• ${l.title}${l.project ? ` (${l.project})` : ""}`).join("\n")}`;
  return `<span class="order-chip order-chip-needed" title="${escapeHTML(hover)}"><span class="material-symbols-outlined" aria-hidden="true">link</span><span class="order-chip-label">Needed by: ${links.map((l) => `<a class="dependency-link" href="#item-${escapeHTML(l.id)}" data-goto-item="${escapeHTML(l.id)}">${escapeHTML(l.title)}</a>${l.project ? ` · ${escapeHTML(l.project)}` : ""}`).join(", ")}</span></span>`;
}

// The hover of a ticket queued behind another project's. `requested`: someone
// clicked Ready for Dev, so it starts by itself. Before that click the mark only
// shows the order, and no build follows from it.
export function crossQueueTitle(queuedAfter, title) {
  const paths = Array.isArray(queuedAfter.paths) ? queuedAfter.paths : [];
  return `"${title}"${queuedAfter.projectName ? ` (${queuedAfter.projectName})` : ""} was filed first and heads for the same files${paths.length ? `: ${paths.join(", ")}` : ""}. ${queuedAfter.requested ? "This one builds once that has landed. Nothing to do." : "This one builds after it. It still has to be sent to build."}`;
}
