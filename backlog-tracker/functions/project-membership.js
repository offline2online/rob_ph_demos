"use strict";

// Project membership and per-user visibility (IQWYNe5Izp2woiYNZyT9).
//
// Admins (and the board automation user) see everything. Everyone else sees:
//   - the projects whose memberEmails list holds their address
//     (projects/{id}.memberEmails, owner included; projectOwnerEmail names
//     the owner and is a label only);
//   - their own agent tickets: backlogItems/{id}.boardOwnerEmail (who the
//     ticket belongs to on the board) or ownerEmail (an agent ticket that
//     fires under their own Routine) is their address. Tickets with neither
//     — everything filed before this existed — are the admins' alone;
//   - the concepts an admin granted them (concepts/{id}.accessEmails).
//
// The same three tests are written into firestore.rules (seesAll, inList,
// ownsTicket) and public/js/membership.js; keep the three in step.
//
// A member is added by an admin (the project's Docs page → Members), by
// creating the project, or automatically when they are assigned a Staff
// Kanban ticket in the project (kanbanMembershipWrite below). Unassigning
// never removes anyone: membership is an admin's to take away.
//
// Pure functions first (test/mcp-server.test.js drives them), then
// the few Firestore reads the MCP server and the Kanban trigger need.

const AUTOMATION_EMAIL = "board-automation@backlog-tracker-e4ed2.firebaseapp.com";
const MEMBER_LIST_MAX = 200;

function normEmail(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s && s.includes("@") && s.length <= 200 ? s : null;
}

function normEmails(list) {
  const out = [];
  for (const v of Array.isArray(list) ? list : [list]) {
    const e = normEmail(v);
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

// Does this caller see the whole board? A session is { email, role, ... }
// (mcp-server.js); `seesAll: true` marks a trusted stand-in (the support
// mailbox's Aidan reader) that has always read the whole board.
function seesAll(session) {
  if (!session) return false;
  if (session.seesAll === true) return true;
  if (session.role === "admin") return true;
  return normEmail(session.email) === AUTOMATION_EMAIL;
}

function isProjectMember(project, email) {
  const e = normEmail(email);
  return Boolean(e && project && normEmails(project.memberEmails).includes(e));
}

function ownsTicket(item, email) {
  const e = normEmail(email);
  if (!e || !item) return false;
  return normEmail(item.boardOwnerEmail) === e || normEmail(item.ownerEmail) === e;
}

// A ticket routed to this person for sign-off or deployment (approval
// routing, 5IrenAlxufZqgRYWz2Dn: the server-written routedApproverEmail /
// routedDeployOwnerEmail) is theirs to read and act on, though not to own.
function routedTo(item, email) {
  const e = normEmail(email);
  if (!e || !item) return false;
  return normEmail(item.routedApproverEmail) === e || normEmail(item.routedDeployOwnerEmail) === e;
}

function canSeeConcept(concept, email) {
  const e = normEmail(email);
  return Boolean(e && concept && normEmails(concept.accessEmails).includes(e));
}

function canSeeProject(project, session) {
  return seesAll(session) || isProjectMember(project, session && session.email);
}
function canSeeTicket(item, session) {
  return seesAll(session) || ownsTicket(item, session && session.email) || routedTo(item, session && session.email);
}
function canSeeConceptAs(concept, session) {
  return seesAll(session) || canSeeConcept(concept, session && session.email);
}

// A project's member list as stored: lowercased, de-duplicated, the owner
// always included and listed first.
function memberList(emails, ownerEmail) {
  const owner = normEmail(ownerEmail);
  const rest = normEmails(emails).filter((e) => e !== owner);
  return (owner ? [owner, ...rest] : rest).slice(0, MEMBER_LIST_MAX);
}

// A Staff Kanban ticket's assignee(s): a string or a list, emails only.
function kanbanAssignees(task) {
  if (!task) return [];
  return normEmails(task.assignee);
}

// Who a Kanban write makes a member of which project: every assignee of the
// ticket as it now is, in its project, who was not already assigned to it in
// that same project before the write. { projectId, emails } or null.
function kanbanMembershipChange(before, after) {
  if (!after) return null;
  const projectId = typeof after.project === "string" ? after.project.trim() : "";
  if (!projectId || projectId.includes("/")) return null;
  const now = kanbanAssignees(after);
  if (!now.length) return null;
  const had = before && before.project === after.project ? kanbanAssignees(before) : [];
  const emails = now.filter((e) => !had.includes(e));
  return emails.length ? { projectId, emails } : null;
}

// ── Firestore ─────────────────────────────────────────────────────────────

// The Kanban trigger (exports.projectMembershipFromKanban in mcp-server.js).
// update(), never set(): a Kanban ticket naming a project id that does not
// exist must not create a phantom project, so that write simply fails.
async function kanbanMembershipWrite(db, FieldValue, event, logger) {
  const before = event && event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event && event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const change = kanbanMembershipChange(before, after);
  if (!change) return null;
  try {
    await db().collection("projects").doc(change.projectId).update({ memberEmails: FieldValue.arrayUnion(...change.emails) });
    return change;
  } catch (err) {
    if (logger) logger.warn("kanban membership: project not updated", { projectId: change.projectId, error: String(err && err.message ? err.message : err) });
    return null;
  }
}

// What a non-admin caller may see, read once per call: the ids of their
// projects, their own tickets and their granted concepts. null for a caller
// who sees everything.
async function scopeFor(db, session) {
  if (seesAll(session)) return null;
  const email = normEmail(session && session.email);
  const projects = new Set();
  const tickets = new Set();
  const concepts = new Set();
  if (email) {
    const [p, t1, t2, c, t3, t4] = await Promise.all([
      db().collection("projects").where("memberEmails", "array-contains", email).select().get(),
      db().collection("backlogItems").where("boardOwnerEmail", "==", email).select().get(),
      db().collection("backlogItems").where("ownerEmail", "==", email).select().get(),
      db().collection("concepts").where("accessEmails", "array-contains", email).select().get(),
      // Tickets routed to them for sign-off or deployment (approval routing).
      db().collection("backlogItems").where("routedApproverEmail", "==", email).select().get(),
      db().collection("backlogItems").where("routedDeployOwnerEmail", "==", email).select().get(),
    ]);
    p.forEach((d) => projects.add(d.id));
    t1.forEach((d) => tickets.add(d.id));
    t2.forEach((d) => tickets.add(d.id));
    t3.forEach((d) => tickets.add(d.id));
    t4.forEach((d) => tickets.add(d.id));
    c.forEach((d) => concepts.add(d.id));
  }
  const key = `${email || "-"}:${[...projects].sort().join(",")}:${[...tickets].sort().join(",")}:${[...concepts].sort().join(",")}`;
  return { email, projects, tickets, concepts, key, allow: (e) => entryVisible(e, { projects, tickets, concepts }) };
}

// One search-index entry (functions/context) against a caller's scope.
// Staff Kanban, the help centre, leads, prospects, support and the rest are
// not membership-scoped; their own role checks still apply.
function entryVisible(e, scope) {
  if (!e) return false;
  const inProject = (id) => Boolean(id) && scope.projects.has(id);
  switch (e.source) {
    case "ticket": return scope.tickets.has(e.id);
    case "project": return scope.projects.has(e.id);
    case "concept": return scope.concepts.has(e.id);
    case "critique": return Boolean(e.conceptId) && scope.concepts.has(e.conceptId);
    case "document": {
      const ids = Array.isArray(e.projectIds) && e.projectIds.length ? e.projectIds : [e.projectId].filter(Boolean);
      if (ids.length) return ids.some(inProject) || (Boolean(e.conceptId) && scope.concepts.has(e.conceptId));
      return e.conceptId ? scope.concepts.has(e.conceptId) : true;
    }
    default: return true;
  }
}

// A docRevisions row (list_doc_revisions / get_doc_revision) against a
// caller's scope. A revision follows the document it replaced: a project's
// Requirements/README only for its members (a project document's too, when
// it names its project, as entryVisible treats it), a concept's
// README/Requirements only for people granted the concept, interfaces and
// skills for every member (as those collections are). Any other target is
// the admins'. firestore.rules' revisionVisible() is the same test.
const REVISION_TARGETS_EVERY_MEMBER = ["interface", "interface.deleted", "skill", "skill.deleted"];
const REVISION_TARGETS_PROJECT_DOC = ["projectDoc", "projectDoc.deleted"];
const REVISION_TARGETS_PROJECT = ["project.requirementsMd", "project.readmeMd"];
const REVISION_TARGETS_CONCEPT = ["concept.readmeMd", "concept.requirementsMd"];
function revisionVisible(rev, scope) {
  if (!scope) return true; // a caller who sees everything
  if (!rev) return false;
  const t = typeof rev.target === "string" ? rev.target : "";
  if (REVISION_TARGETS_EVERY_MEMBER.includes(t)) return true;
  if (REVISION_TARGETS_PROJECT_DOC.includes(t)) return rev.projectId == null || (typeof rev.projectId === "string" && scope.projects.has(rev.projectId));
  if (REVISION_TARGETS_PROJECT.includes(t)) return typeof rev.projectId === "string" && scope.projects.has(rev.projectId);
  if (REVISION_TARGETS_CONCEPT.includes(t)) return typeof rev.conceptId === "string" && scope.concepts.has(rev.conceptId);
  return false;
}

// The guard every MCP tool runs behind (mcp-server.js wraps each tool's
// run): a ticket, project or concept named by id that the caller may not see
// is answered as one that does not exist ("No ticket with id …"). An id that
// names nothing is left to the tool's own not-found answer. Returns the
// refusal text, or null to go ahead.
async function guardArgs(db, session, args) {
  if (seesAll(session) || !args || typeof args !== "object") return null;
  const email = normEmail(session && session.email);
  const ids = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim());
  for (const id of ids(args.projectId)) {
    if (id.includes("/")) return `No project with id ${id}.`;
    const snap = await db().collection("projects").doc(id).get();
    if (snap.exists && !isProjectMember(snap.data() || {}, email)) return `No project with id ${id}.`;
  }
  for (const id of [...ids(args.itemId), ...ids(args.itemIds)]) {
    if (id.includes("/")) return `No ticket with id ${id}.`;
    const snap = await db().collection("backlogItems").doc(id).get();
    if (snap.exists && !ownsTicket(snap.data() || {}, email) && !routedTo(snap.data() || {}, email)) return `No ticket with id ${id}.`;
  }
  for (const id of ids(args.conceptId)) {
    if (id.includes("/")) return `No concept with id ${id}.`;
    const snap = await db().collection("concepts").doc(id).get();
    if (snap.exists && !canSeeConcept(snap.data() || {}, email)) return `No concept with id ${id}.`;
  }
  return null;
}

module.exports = {
  AUTOMATION_EMAIL, MEMBER_LIST_MAX,
  normEmail, normEmails, seesAll, isProjectMember, ownsTicket, routedTo, canSeeConcept,
  canSeeProject, canSeeTicket, canSeeConceptAs, memberList,
  kanbanAssignees, kanbanMembershipChange, kanbanMembershipWrite,
  scopeFor, entryVisible, guardArgs,
  REVISION_TARGETS_EVERY_MEMBER, REVISION_TARGETS_PROJECT_DOC, REVISION_TARGETS_PROJECT, REVISION_TARGETS_CONCEPT, revisionVisible,
};
