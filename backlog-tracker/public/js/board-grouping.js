// Personal agent boards: the Agent Board's "Group by" (CT40g7qRhbb76jUzhSCh).
//
// The board can be laid out three ways, as swimlanes (the Linear / Jira
// pattern): by Project (the board as it has always been), by Epic (a lane per
// Staff Kanban epic, each with its own four columns, cards naming their
// project) or by Release (each project's usual section under the release it
// is assigned to). Admins start on Project, everyone else on Epic; the choice
// is remembered per person in this browser (localStorage, keyed by the
// signed-in address).
//
// Pure functions only — no DOM, no Firestore — so test/board-grouping.test.mjs
// drives them. app.js renders what these return.

export const GROUP_BY_OPTIONS = [
  { key: "project", label: "Project" },
  { key: "epic", label: "Epic" },
  { key: "release", label: "Release" },
];
const KEYS = GROUP_BY_OPTIONS.map((o) => o.key);

// The catch-all lanes, always last.
export const NO_EPIC = "";
export const NO_EPIC_LABEL = "No epic";
export const NO_RELEASE = "";
export const NO_RELEASE_LABEL = "No release";

// A Staff Kanban ticket key (PH-123). firestore.rules and the MCP server
// accept the same shape for backlogItems.epicKey.
export const EPIC_KEY_RE = /^[A-Z][A-Z0-9]{0,9}-[0-9]{1,7}$/;
export function isEpicKey(v) {
  return typeof v === "string" && EPIC_KEY_RE.test(v);
}

export function isGroupBy(v) {
  return KEYS.includes(v);
}

// What a person sees before they choose: an admin runs the whole pipeline
// project by project; everyone else works their own tickets by epic.
export function defaultGroupBy(role) {
  return role === "admin" ? "project" : "epic";
}

export const GROUP_BY_STORAGE_PREFIX = "bt-board-group-by:";
export function groupByStorageKey(email) {
  return GROUP_BY_STORAGE_PREFIX + String(email || "").trim().toLowerCase();
}

// storage: a Storage-like object (localStorage) or null. Never throws: a
// private window or blocked storage falls back to the role's default.
// preferred: the Group by the person's agent console set-up chose
// (consoleUsers.agentConsole.groupBy, written by MCP setup_my_agent_console,
// Iy12WbNxNIyVT1wsXfrg). A choice made in this browser still wins over it.
export function readGroupBy(storage, email, role, preferred = null) {
  try {
    const v = storage ? storage.getItem(groupByStorageKey(email)) : null;
    if (isGroupBy(v)) return v;
  } catch (_) { /* storage unavailable */ }
  if (isGroupBy(preferred)) return preferred;
  return defaultGroupBy(role);
}
export function writeGroupBy(storage, email, value) {
  if (!isGroupBy(value)) return false;
  try {
    if (storage) storage.setItem(groupByStorageKey(email), value);
    return true;
  } catch (_) {
    return false;
  }
}

// Which epic a ticket belongs to: its own epicKey, else the epic above the
// Staff Kanban ticket it was sent from (kanbanKey), walking up through parent
// tickets. epics: Map key -> epic card; cards: Map key -> any Kanban card
// known so far (non-epic parents). "" when it has none (or it isn't known yet).
export function epicKeyOf(item, epics, cards = new Map()) {
  if (!item) return NO_EPIC;
  if (isEpicKey(item.epicKey)) return item.epicKey;
  let k = isEpicKey(item.kanbanKey) ? item.kanbanKey : "";
  const seen = new Set();
  while (k && !seen.has(k) && seen.size < 10) {
    seen.add(k);
    if (epics && epics.has(k)) return k;
    const c = cards && cards.get(k);
    if (!c) return NO_EPIC;
    if (c.type === "epic") return k;
    k = isEpicKey(c.epic) ? c.epic : "";
  }
  return NO_EPIC;
}

// The Kanban keys a resolver still needs to fetch to place these tickets:
// the kanbanKey of every ticket with no epicKey, and any parent above it that
// is known but isn't an epic yet.
export function kanbanKeysToResolve(items, epics, cards = new Map()) {
  const want = new Set();
  for (const item of items || []) {
    if (!item || isEpicKey(item.epicKey) || !isEpicKey(item.kanbanKey)) continue;
    let k = item.kanbanKey;
    const seen = new Set();
    while (k && !seen.has(k) && seen.size < 10) {
      seen.add(k);
      if (epics && epics.has(k)) break;
      const c = cards.get(k);
      if (!c) { want.add(k); break; }
      if (c.type === "epic") break;
      k = isEpicKey(c.epic) ? c.epic : "";
    }
  }
  return [...want];
}

const keyNumber = (k) => {
  const m = /-(\d+)$/.exec(String(k || ""));
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

// The Epic view's lanes. items: the tickets on the board (any project);
// epics: Map key -> epic card ({key, title, status, project, rank}).
// visibleProjectIds: the projects on this person's board — an open epic in
// one of them gets a lane even with no tickets yet, so a ticket can be raised
// straight into it. Lanes: epics in rank order (then key), "No epic" last and
// only when it has tickets or there is no other lane.
// -> [{ key, title, epic, project, items }]
export function epicLanes(items, epics, { cards = new Map(), visibleProjectIds = null } = {}) {
  const byKey = new Map();
  const lane = (key) => {
    if (!byKey.has(key)) {
      const e = key ? (epics && epics.get(key)) || null : null;
      byKey.set(key, { key, title: key ? (e && e.title) || key : NO_EPIC_LABEL, epic: e, project: (e && e.project) || "", items: [] });
    }
    return byKey.get(key);
  };
  for (const item of items || []) lane(epicKeyOf(item, epics, cards)).items.push(item);
  const visible = visibleProjectIds ? new Set(visibleProjectIds) : null;
  for (const [key, e] of epics || []) {
    if (byKey.has(key) || !e || e.status === "done") continue;
    if (visible && !(e.project && visible.has(e.project))) continue;
    lane(key);
  }
  const rank = (l) => (l.epic && typeof l.epic.rank === "number" ? l.epic.rank : Number.MAX_SAFE_INTEGER);
  const lanes = [...byKey.values()].filter((l) => l.key !== NO_EPIC)
    .sort((a, b) => (rank(a) - rank(b)) || (keyNumber(a.key) - keyNumber(b.key)) || a.key.localeCompare(b.key));
  const none = byKey.get(NO_EPIC);
  if (none || !lanes.length) lanes.push(none || lane(NO_EPIC));
  return lanes;
}

// The Release view: projects (already in board order) under the release they
// are assigned to (project.releaseId), releases in their own order, then
// "No release" for the rest. Releases with no project on this board are left out.
// -> [{ id, release, projects }]
export function releaseLanes(projects, releases) {
  const known = new Map((releases || []).map((r) => [r.id, r]));
  const byId = new Map();
  for (const p of projects || []) {
    const id = p && p.releaseId && known.has(p.releaseId) ? p.releaseId : NO_RELEASE;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(p);
  }
  const order = (r) => (r && typeof r.order === "number" ? r.order : Number.MAX_SAFE_INTEGER);
  const lanes = [...byId.entries()].filter(([id]) => id !== NO_RELEASE)
    .map(([id, ps]) => ({ id, release: known.get(id), projects: ps }))
    .sort((a, b) => (order(a.release) - order(b.release)) || String(a.release.name || "").localeCompare(String(b.release.name || "")));
  if (byId.has(NO_RELEASE)) lanes.push({ id: NO_RELEASE, release: null, projects: byId.get(NO_RELEASE) });
  return lanes;
}

// A lane's "Ready for Dev — N selected": the lane's ticked Backlog tickets,
// per project, since a build is started one project at a time.
// isSelected(projectId, itemId) -> bool. -> Map projectId -> [itemIds]
export function laneSelectionByProject(laneItems, isSelected, projectOf = (i) => i.projectId) {
  const out = new Map();
  for (const i of laneItems || []) {
    if (!i || i.status !== "backlog") continue;
    const pid = projectOf(i);
    if (!isSelected(pid, i.id)) continue;
    if (!out.has(pid)) out.set(pid, []);
    out.get(pid).push(i.id);
  }
  return out;
}
