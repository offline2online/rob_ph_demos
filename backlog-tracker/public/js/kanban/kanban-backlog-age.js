// Backlog age (KB-DASH-1, cqp6ZaumvREFVwBe88rf): how long tickets have sat in
// the Backlog column, for all staff or one person. The console's Dashboard
// shows it as the Staff Kanban summary. No Firebase and no DOM here: the rules
// and the HTML only, so test/kanban-backlog-age.test.mjs runs it in Node.
import { canonicalEmail, needsWork } from "./kanban-core.js";

const DAY_MS = 86400000;
// "Older than 7 days" is strictly more than 7 x 24 hours since it was created.
export const BACKLOG_OLD_DAYS = 7;
export const UNASSIGNED = "none";
const msOf = (v) => {
  if (v == null || v === "") return NaN;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return new Date(v).getTime();
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// tasks: tickets with their creation date (kanbanTasks); a ticket in any other
//   column is ignored, and so are epics and an archived project's tickets.
// open: the board's open cards: whoever holds one is listed, with no average
//   when none of theirs is in Backlog. nameOf(email) gives the name to show.
// archived: a Set of archived project ids; person: an email, UNASSIGNED or "".
// → { total, avgMs, oldest, old: [item, oldest first], people: [row], choices, person }
//   avgMs is null when nothing has a known age: never 0. A ticket with no
//   creation date is counted but has no age.
export function backlogAge(tasks, { open = [], person = "", archived = new Set(), now = Date.now(), nameOf = (e) => e } = {}) {
  const counts = (t) => t && t.type !== "epic" && !archived.has(t.project);
  const who = (t) => (t.assignee ? canonicalEmail(t.assignee) : UNASSIGNED);
  const items = (tasks || []).filter((t) => counts(t) && (t.status || "backlog") === "backlog").map((t) => {
    const at = msOf(t.createdAt != null ? t.createdAt : t.created);
    return { key: t.key || t.id || "", title: t.title || "", person: who(t), ageMs: Number.isNaN(at) ? null : Math.max(0, now - at),
      flagged: !!t.flagged, sentBack: needsWork(t) ? String(t.needsMoreWork.reason || "") : null };
  });
  const rows = new Map();
  const row = (id) => {
    if (!rows.has(id)) rows.set(id, { id, name: id === UNASSIGNED ? "Unassigned" : nameOf(id), items: [] });
    return rows.get(id);
  };
  for (const t of open || []) if (counts(t) && t.status !== "done" && t.assignee) row(who(t));
  for (const i of items) row(i.person).items.push(i);
  const isOld = (i) => i.ageMs != null && i.ageMs > BACKLOG_OLD_DAYS * DAY_MS;
  const sum = (list) => ({ total: list.length, avgMs: mean(list.filter((i) => i.ageMs != null).map((i) => i.ageMs)), old: list.filter(isOld).sort((a, b) => b.ageMs - a.ageMs || a.key.localeCompare(b.key)) });
  // Longest average first; nobody's average last; Unassigned after a person it ties with.
  const people = [...rows.values()].map((r) => ({ id: r.id, name: r.name, ...sum(r.items) }))
    .sort((a, b) => (b.avgMs ?? -1) - (a.avgMs ?? -1) || (a.id === UNASSIGNED) - (b.id === UNASSIGNED) || a.name.localeCompare(b.name));
  const choices = people.map((p) => ({ id: p.id, name: p.name })).sort((a, b) => (a.id === UNASSIGNED) - (b.id === UNASSIGNED) || a.name.localeCompare(b.name));
  const wanted = person && person !== UNASSIGNED ? canonicalEmail(person) : person || "";
  // Someone picked who holds nothing any more stays picked, with nothing in Backlog.
  if (wanted && !rows.has(wanted)) {
    const gone = { id: wanted, name: wanted === UNASSIGNED ? "Unassigned" : nameOf(wanted) };
    choices.push(gone);
    people.push({ ...gone, ...sum([]) });
  }
  const scope = wanted ? items.filter((i) => i.person === wanted) : items;
  return { ...sum(scope), person: wanted, people: wanted ? people.filter((p) => p.id === wanted) : people, choices, nameOf: (id) => (rows.get(id) || {}).name || "" };
}

// An average to one decimal ("5.3 days"); a ticket's own age in whole days.
export function fmtAverageAge(ms) {
  if (ms == null) return "—";
  if (ms < DAY_MS) return "Under 1 day";
  const d = Math.round((ms / DAY_MS) * 10) / 10;
  return `${d} ${d === 1 ? "day" : "days"}`;
}
export function fmtItemAge(ms) {
  if (ms == null) return "—";
  const d = Math.floor(ms / DAY_MS);
  return d < 1 ? "Under 1 day" : `${d} ${d === 1 ? "day" : "days"}`;
}

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// The summary, in the staff summary card's style (KB-LANE-2): the average, a
// small table, then the tickets over 7 days. k: backlogAge(). The staff filter
// is a <select data-backlog-person>; the page that shows this redraws on change.
export function backlogAgeHTML(k) {
  const filter = `<label class="kb-age-filter"><span>Staff</span><select data-backlog-person><option value="">All staff</option>${k.choices.map((c) => `<option value="${esc(c.id)}"${c.id === k.person ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>`;
  const head = `<div class="kb-age-head"><p class="kb-age-avg"><span>Average backlog age</span><b data-age-average>${fmtAverageAge(k.avgMs)}</b><span class="kb-none">${k.total === 1 ? "1 item" : `${k.total} items`} in Backlog</span></p>${filter}</div>`;
  if (!k.total) {
    // "All staff" with an empty column: nothing to break down either.
    return `<div class="kb-age">${head}<p class="kb-none kb-staff-empty" data-age-empty>${k.person ? `${esc((k.people[0] || {}).name || "")} has nothing in Backlog.` : "Nothing in Backlog."}</p></div>`;
  }
  const table = `<table class="kb-staff-counts kb-age-table"><thead><tr><th scope="col">Staff member</th><th scope="col">In Backlog</th><th scope="col">Average age</th><th scope="col">Over ${BACKLOG_OLD_DAYS} days</th></tr></thead><tbody>${k.people.map((p) => `<tr data-person="${esc(p.id)}"><th scope="row">${esc(p.name)}</th><td>${p.total}</td><td>${fmtAverageAge(p.avgMs)}</td><td>${p.old.length}</td></tr>`).join("")}</tbody></table>`;
  const line = (i) => [
    k.person ? "" : esc(k.nameOf(i.person)),
    `${fmtItemAge(i.ageMs)} old`,
    i.flagged ? '<span class="kb-staff-back">Flagged</span>' : "",
    i.sentBack != null ? `<span class="kb-staff-back">Needs more work${i.sentBack ? `: ${esc(i.sentBack)}` : ""}</span>` : "",
  ].filter(Boolean).join(" · ");
  const old = k.old.length
    ? `<section class="kb-staff-sec" data-sec="old"><h4>Older than ${BACKLOG_OLD_DAYS} days (${k.old.length})</h4><ul class="kb-staff-list">${k.old.map((i) => `<li><a class="kb-staff-ticket" href="#staff-kanban/ticket/${encodeURIComponent(i.key)}"><span class="kb-staff-ticket-top"><b>${esc(i.key)}</b><span class="kb-staff-ticket-title">${esc(i.title)}</span></span><span class="kb-staff-ticket-line">${line(i)}</span></a></li>`).join("")}</ul></section>`
    : "";
  return `<div class="kb-age">${head}${table}${old}</div>`;
}
