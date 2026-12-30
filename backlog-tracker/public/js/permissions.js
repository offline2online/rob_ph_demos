// User Management → Roles: which console sections each role may view,
// edit or administer, and how that is enforced in the console's own UI.
//
// Pure functions only (no DOM, no Firestore) so test/permissions.test.mjs can
// drive them; app.js owns the roles/consoleUsers listeners and the rendering.
//
// Storage: `roles/{id}.permissions` = { <sectionKey>: "none"|"view"|"edit"|"admin" }.
// A role with no `permissions` map gets DEFAULT_LEVEL everywhere except User
// Management, so roles created before this existed keep working.
//
// This is console UI enforcement (nav hidden, route blocked, edit controls
// removed). firestore.rules still gate data by the fixed admin/editor/viewer
// console role, not per section.

export const LEVELS = ["none", "view", "edit", "admin"];
export const LEVEL_LABELS = { none: "No access", view: "View", edit: "Edit", admin: "Admin" };
const RANK = { none: 0, view: 1, edit: 2, admin: 3 };

// `nav` is the sidebar button (or buttons) the section owns; `edit` lists the
// controls that mutate data and disappear below Edit access.
export const SECTIONS = [
  { key: "agent-board", label: "Agent Board", nav: ["#nav-ph-console-btn"],
    edit: ["#new-project-btn", ".new-item-btn", ".project-rename-btn", ".card-move", ".card-select-cb"] },
  { key: "staff-kanban", label: "Staff Kanban", nav: ["#staff-kanban-btn"], edit: [] },
  { key: "concepts", label: "Concepts", nav: ["#concept-incubator-btn"],
    edit: ["#concept-add-btn", "#concept-incubator-page [data-editor-only]", "#concept-detail-page [data-editor-only]", "#concept-description-save"] },
  { key: "whiteboard", label: "Whiteboard", nav: ["#whiteboard-btn"], edit: ["#whiteboard-page [data-editor-only]"] },
  { key: "promote", label: "Brand Guidelines", nav: ["#promote-brand-btn"], edit: [] },
  // Leads used to sit under the single "promote" grant, so it inherits it.
  { key: "promote-leads", label: "Leads", nav: ["#promote-leads-btn"], inherits: "promote", edit: ["#leads-page [data-editor-only]", "#lead-backdrop [data-editor-only]"] },
  { key: "prospects", label: "Prospects (TAM)", nav: ["#promote-prospects-btn"], inherits: "promote-leads", edit: ["#prospects-page [data-editor-only]", "#prospects-grid [data-editor-only]", "#prospect-drawer-backdrop [data-editor-only]"] },
  { key: "conversion-funnel", label: "Conversion Funnel", nav: ["#promote-funnel-btn"], inherits: "prospects", edit: ["#funnel-page [data-editor-only]"] },
  // License Manager follows Prospects (TAM) until a role sets its own.
  { key: "license-manager", label: "License Manager", nav: ["#promote-licences-btn"], inherits: "prospects", edit: ["#licences-page [data-editor-only]"] },
  // Support Inbox sits above Help Centre in the Support group and follows its grant until a role sets its own.
  { key: "support-inbox", label: "Support Inbox", nav: ["#support-inbox-btn"], inherits: "faq", edit: ["#support-page [data-editor-only]"] },
  // Question bank (moved out of the Conversion Funnel) follows the Help Centre's grant until a role sets its own.
  { key: "question-bank", label: "Answer Engine", nav: ["#question-bank-btn"], inherits: "faq", edit: ["#question-bank-page [data-editor-only]", "#qb-drawer-backdrop [data-editor-only]"] },
  { key: "faq", label: "Help Centre", nav: ["#faq-articles-btn"],
    edit: ["#fa-new-article-btn", "#faq-new-category-btn", "#fa-save-draft", "#faq-cat-edit-save-btn"] },
  // Documentation (internal docs library) follows the Help Centre's grant until a role sets its own.
  { key: "documentation", label: "Documentation", nav: ["#documentation-btn"], inherits: "faq",
    edit: ["#doc-new-category-btn", "#doc-new-article-btn", "#documentation-page [data-editor-only]", "#doc-reader-page [data-editor-only]"] },
  { key: "settings", label: "Settings", nav: ["#faq-settings-btn"], edit: ["#faq-settings-page .btn-primary"] },
  { key: "user-management", label: "Settings > User Management", nav: ['[data-settings-page="user-management"]'],
    edit: ["#team-add-open", "#roles-create", ".role-actions", "#um-bulk", ".um-manage"] },
  { key: "releases", label: "Releases", nav: ['[data-settings-page="releases"]'], edit: ["#releases-add-btn", ".release-go-live-btn", "#ra-start", "#release-editor-save"] },
  { key: "skills", label: "Skills & phase bindings", nav: ['[data-settings-page="skills"]'], edit: ["#skills-add-btn", "#skills-page [data-editor-only]", "#skill-add-file-btn"] },
  { key: "project-docs", label: "Project docs", nav: [],
    edit: ["#docs-description-save", "#docs-repo-folder-save", "#docs-readme-save", "#docs-requirements-save", "#docs-add-doc-btn", "#docs-routine-prompt-save", "#docs-add-interface-btn"] },
];
export const SECTION_KEYS = SECTIONS.map((s) => s.key); // mutated in place by registerSection()
export const DEFAULT_LEVEL = "edit";
export const LOCKED_SECTION = "user-management"; // an admin can never lose this

const isAdminRoleName = (n) => String(n || "").trim().toLowerCase() === "admin";
export const isAdminRole = (role) => !!role && isAdminRoleName(role.name);

export function validLevel(v) { return LEVELS.includes(v); }

// The stored level for one section, with defaults applied. Never throws.
export function storedLevel(role, key) {
  if (isAdminRole(role)) return "admin";
  const p = role && role.permissions;
  if (p && validLevel(p[key])) return p[key];
  const parent = (SECTIONS.find((s) => s.key === key) || {}).inherits;
  if (parent && p && validLevel(p[parent])) return p[parent];
  return key === LOCKED_SECTION ? "none" : DEFAULT_LEVEL;
}

// Every section's level for a role (what the matrix shows).
export function roleLevels(role) {
  const out = {};
  for (const k of SECTION_KEYS) out[k] = storedLevel(role, k);
  return out;
}

// What the signed-in person gets. `consoleRole` is the fixed admin/editor/
// viewer; `role` is their assigned role doc (or null). Rules, in order:
//  - no assigned role: unrestricted, as before roles existed;
//  - the fixed `admin` console role always keeps User Management;
//  - the fixed `viewer` console role never exceeds View;
export function effectiveLevels(consoleRole, role) {
  const out = {};
  for (const k of SECTION_KEYS) {
    let l = role ? storedLevel(role, k) : (consoleRole === "admin" || k !== LOCKED_SECTION ? "admin" : "none");
    if (k === LOCKED_SECTION && consoleRole === "admin") l = "admin";
    if (consoleRole === "viewer" && RANK[l] > RANK.view) l = "view";
    out[k] = l;
  }
  return out;
}

export const canView = (levels, key) => !levels || RANK[levels[key]] >= RANK.view;
export const canEdit = (levels, key) => !levels || RANK[levels[key]] >= RANK.edit;
export const canAdmin = (levels, key) => !levels || RANK[levels[key]] >= RANK.admin;

// Return a copy of `permissions` with one cell changed. The Admin role and the
// User Management column of an Admin role cannot be lowered.
export function setLevel(role, key, level) {
  if (!SECTION_KEYS.includes(key) || !validLevel(level)) throw new Error("Unknown section or level.");
  if (isAdminRole(role)) throw new Error("The Admin role always has full access.");
  return Object.assign(roleLevels(role), { [key]: level });
}

// The first section a person can open, for redirecting away from a blocked one.
export function firstAllowedSection(levels) {
  return SECTION_KEYS.find((k) => canView(levels, k)) || null;
}

// URL hash → section key. "" (the board) is agent-board; unknown hashes are
// not a section and are never blocked.
export function sectionForHash(hash) {
  const h = String(hash || "").split("?")[0];
  if (h === "" || h === "#" || h === "#board" || h.startsWith("#scheduled/")) return "agent-board";
  if (h === "#faq-management" || h.startsWith("#faq-article") || h.startsWith("#faq-review/")) return "faq";
  // The Answer Engine's other addresses (question-bank-route.js), before the Support Inbox's own.
  if (/^#(?:question-bank|(?:support\/)?answer-engine|support\/question-bank)(?:\/|$)/.test(h)) return "question-bank";
  if (h === "#support" || h.startsWith("#support/")) return "support-inbox";
  if (h === "#documentation" || h.startsWith("#doc/") || h.startsWith("#doc-approval/")) return "documentation";
  if (h === "#promote/prospects") return "prospects";
  if (h === "#promote/conversion-funnel") return "conversion-funnel";
  if (h === "#promote/license-manager") return "license-manager";
  if (h === "#promote" || h.startsWith("#promote/")) {
    const k = "promote-" + h.slice(9).split("/")[0];
    return SECTION_KEYS.includes(k) ? k : "promote";
  }
  if (h === "#skills") return "skills";
  if (h === "#releases" || h.startsWith("#releases/")) return "releases";
  if (h === "#whiteboard" || h.startsWith("#whiteboard/")) return "whiteboard";
  if (h === "#concept-incubator" || h.startsWith("#concept-")) return "concepts";
  if (h.startsWith("#docs/")) return "project-docs";
  if (h === "#staff-kanban" || h.startsWith("#staff-kanban/")) return "staff-kanban";
  if (h.startsWith("#user-management") || h.startsWith("#settings/user-management")) return "user-management";
  if (h === "#settings" || h.startsWith("#settings/")) return "settings";
  return null;
}

// The hash a section opens at, for the redirect.
export const SECTION_HASH = {
  "agent-board": "#board", "staff-kanban": "#staff-kanban", concepts: "#concept-incubator", whiteboard: "#whiteboard", promote: "#promote/brand-guidelines", "promote-leads": "#promote/leads", prospects: "#promote/prospects", "conversion-funnel": "#promote/conversion-funnel", "license-manager": "#promote/license-manager", "support-inbox": "#support", "question-bank": "#question-bank", faq: "#faq-management", documentation: "#documentation",
  skills: "#settings/skills", releases: "#settings/releases", "project-docs": "", settings: "#settings",
  "user-management": "#settings/user-management/users",
};

// A settings sub-page also needs the section it shows (Releases, Skills).
export function sectionForSettingsPage(page) {
  return page === "releases" ? "releases" : page === "skills" ? "skills" : page === "user-management" ? "user-management" : "settings";
}

// The role page groups sections the way the sidebar does, in the sidebar's
// order. `sectionsByGroup()` builds it from SECTIONS plus the "Other" group.
export const PERMISSION_GROUPS = [
  { label: "Build", keys: ["agent-board", "staff-kanban", "concepts", "whiteboard"] },
  { label: "Promote", keys: ["promote", "promote-leads", "prospects", "conversion-funnel", "license-manager"] },
  { label: "Support", keys: ["support-inbox", "question-bank", "faq", "documentation"] },
  { label: "Settings", keys: ["settings", "user-management", "releases", "skills"] },
  { label: "Other", keys: ["project-docs"] },
];

// Add a section for a sidebar button no section owns, so a new menu item shows
// up in Roles without anyone editing this file. `inherits` (optional) is the
// section whose stored grant a role without its own entry should follow.
export function registerSection(section, groupLabel) {
  if (SECTION_KEYS.includes(section.key)) return false;
  SECTIONS.push({ edit: [], ...section });
  SECTION_KEYS.push(section.key);
  let g = PERMISSION_GROUPS.find((x) => x.label === groupLabel);
  if (!g) { g = { label: groupLabel, keys: [] }; PERMISSION_GROUPS.splice(Math.max(0, PERMISSION_GROUPS.length - 1), 0, g); }
  g.keys.push(section.key);
  return true;
}

// `items`: [{ id, label, group }] for every sidebar button, read from the DOM
// by app.js. Buttons a section already owns (or that are not pages, like Search
// and the collapse toggle) are skipped; the rest are registered.
const NOT_A_PAGE = new Set(["cmdk-open-btn", "nav-collapse-btn"]);
export function discoverNavSections(items) {
  const owned = new Set(SECTIONS.flatMap((s) => s.nav));
  const added = [];
  for (const it of items || []) {
    if (!it.id || !it.label || NOT_A_PAGE.has(it.id) || owned.has("#" + it.id)) continue;
    const key = it.id.replace(/-btn$/, "");
    const firstInGroup = PERMISSION_GROUPS.find((g) => g.label === it.group);
    const inherits = firstInGroup && firstInGroup.keys.length ? firstInGroup.keys[0] : undefined;
    if (registerSection({ key, label: it.label, nav: ["#" + it.id], inherits }, it.group || "Other")) added.push(key);
  }
  return added;
}

// Stylesheet text that hides what the levels remove. Selectors come only from
// SECTIONS above, never from user input.
export function permissionCss(levels) {
  if (!levels) return "";
  const rules = [];
  for (const s of SECTIONS) {
    if (!canView(levels, s.key) && s.nav.length) rules.push(`${s.nav.join(",")}{display:none !important}`);
    if (!canEdit(levels, s.key) && s.edit.length) rules.push(`${s.edit.join(",")}{display:none !important}`);
  }
  if (!canEdit(levels, "user-management")) rules.push(".um-role-select{pointer-events:none;opacity:.6}");
  return rules.join("\n");
}
