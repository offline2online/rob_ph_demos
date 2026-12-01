"use strict";
// GENERATED from public/js/approval-routing.js by scripts/gen-approval-routing-cjs.sh — edit that file, then run this script.
// Per-project approval roles and test routing (5IrenAlxufZqgRYWz2Dn).
//
// A project names three people (projects/{id}, admin-only to change, edited
// on the project's Docs page → Members):
//   deploymentOwnerEmail   runs Deploy to Main for the project's train
//   technicalApproverEmail signs off an unflagged ticket in Ready for Testing
//   productOwnerEmail      signs off a ticket flagged "Needs product owner test"
// A ticket carries the flag as backlogItems/{id}.needsProductOwnerTest.
//
// Who may do what:
//   Approve for Deployment — the ticket's routed approver, and admins.
//   Deploy to Main         — the project's own deployment owner, and admins
//                            (in a release group, from their own project).
// A role nobody holds leaves that step with the admins alone; a flagged
// ticket with no product owner goes to the admins, never to the technical
// approver. Admins (the owner claim or the admin console role) can always
// approve and deploy, so the account owner's own work is unchanged.
//
// So that a non-admin approver can see a ticket they do not own, a Firestore
// trigger (functions/index.js → onBacklogItemApprovalRouting and
// onProjectApprovalRoles) keeps two server-written fields on each ticket:
//   routedApproverEmail    the routed approver while it is in Ready for Testing
//   routedDeployOwnerEmail the deployment owner while it is on the train
// firestore.rules reads them for visibility and for the approval gate.
//
// Plain ESM with no imports, no DOM and no Firebase. functions/approval-routing.js
// is its generated CommonJS copy (scripts/gen-approval-routing-cjs.sh);
// test/approval-routing.test.mjs fails if the two drift.

const ROLE_FIELDS = Object.freeze({
  deploymentOwner: "deploymentOwnerEmail",
  technicalApprover: "technicalApproverEmail",
  productOwner: "productOwnerEmail",
});
const ROLE_LABELS = Object.freeze({
  deploymentOwner: "Deployment owner",
  technicalApprover: "Technical approver",
  productOwner: "Product owner",
});

function normRoleEmail(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s && s.includes("@") && s.length <= 200 ? s : null;
}

// The project's three roles, each an address or null.
function projectRoles(project) {
  const p = project || {};
  return {
    deploymentOwner: normRoleEmail(p.deploymentOwnerEmail),
    technicalApprover: normRoleEmail(p.technicalApproverEmail),
    productOwner: normRoleEmail(p.productOwnerEmail),
  };
}

// Which role signs off this ticket in Ready for Testing.
function routedRole(item) {
  return item && item.needsProductOwnerTest === true ? "productOwner" : "technicalApprover";
}

// { role, label, email } — email null when nobody holds the role (admins approve).
function routedApprover(item, project) {
  const role = routedRole(item);
  return { role, label: ROLE_LABELS[role], email: projectRoles(project)[role] };
}

// A viewer is { email, isAdmin }.
function viewerEmail(viewer) {
  return normRoleEmail(viewer && viewer.email);
}

function canApproveItem(viewer, item, project) {
  if (viewer && viewer.isAdmin === true) return true;
  const me = viewerEmail(viewer);
  const routed = routedApprover(item, project).email;
  return Boolean(me && routed && me === routed);
}

// The deployment owners of a set of projects (each project's own), deduplicated.
function deploymentOwnersOf(projects) {
  const out = [];
  for (const p of Array.isArray(projects) ? projects : [projects]) {
    const e = projectRoles(p).deploymentOwner;
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

// Deploy to Main on a project is its OWN deployment owner's, and admins'.
// A release group shares one train, but each member's deployment owner
// deploys it from their own project (header or MCP projectId), never from
// another member's: firestore.rules checks the clicked project's
// deploymentOwnerEmail only, and the button and MCP must agree with it.
function canDeployProject(viewer, project) {
  if (viewer && viewer.isAdmin === true) return true;
  const me = viewerEmail(viewer);
  const owner = projectRoles(project).deploymentOwner;
  return Boolean(me && owner && me === owner);
}

// The other projects in this project's release group whose deployment owner
// is the viewer: where they can deploy the shared train from instead. [] if none.
function ownDeployProjectsInGroup(viewer, groupProjects) {
  const me = viewerEmail(viewer);
  if (!me) return [];
  return (Array.isArray(groupProjects) ? groupProjects : []).filter((p) => projectRoles(p).deploymentOwner === me);
}

// The two server-written routing fields a ticket should carry now.
function routingFields(item, project) {
  const i = item || {};
  const status = i.status || "backlog";
  const routed = status === "ready-for-testing" ? routedApprover(i, project).email : null;
  const onTrain = status === "ready-for-testing" || status === "ready-to-publish";
  const deployOwner = onTrain ? projectRoles(project).deploymentOwner : null;
  return { routedApproverEmail: routed, routedDeployOwnerEmail: deployOwner };
}

// What to write to bring a ticket's routing fields up to date, or null when
// they already are (so the trigger never writes twice and never loops).
function routingPatch(item, project) {
  const want = routingFields(item, project);
  const i = item || {};
  const patch = {};
  for (const [k, v] of Object.entries(want)) {
    const have = i[k] === undefined ? null : i[k];
    if (have !== v) patch[k] = v;
  }
  return Object.keys(patch).length ? patch : null;
}

// Did a project write change any of the three roles?
function rolesChanged(before, after) {
  const a = projectRoles(before);
  const b = projectRoles(after);
  return Object.keys(ROLE_FIELDS).some((k) => a[k] !== b[k]);
}

// The member list once the role holders are on it: each role holder must see
// the project to act on it. Order kept; new names appended; at most 200.
function membersWithRoles(memberEmails, roles) {
  const out = [];
  for (const v of Array.isArray(memberEmails) ? memberEmails : []) {
    const e = normRoleEmail(v);
    if (e && !out.includes(e)) out.push(e);
  }
  for (const k of Object.keys(ROLE_FIELDS)) {
    const e = normRoleEmail(roles && roles[k]);
    if (e && !out.includes(e)) out.push(e);
  }
  return out.slice(0, 200);
}

// The short line a Ready for Testing card and the Needs attention strip show.
function routedLine(item, project) {
  const r = routedApprover(item, project);
  return r.email ? `Sign-off: ${r.email} (${r.label.toLowerCase()})` : `Sign-off: an admin (no ${r.label.toLowerCase()} set)`;
}

module.exports = { ROLE_FIELDS, ROLE_LABELS, normRoleEmail, projectRoles, routedRole, routedApprover, canApproveItem, deploymentOwnersOf, canDeployProject, ownDeployProjectsInGroup, routingFields, routingPatch, rolesChanged, membersWithRoles, routedLine };
