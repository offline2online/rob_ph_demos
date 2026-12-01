// Project membership and concept access (IQWYNe5Izp2woiYNZyT9): the pure
// parts of the project Docs page's Members block and the concept page's
// Access block. No DOM, no Firestore, so test/ui/console-click.test.mjs and
// a unit test can drive them. The server's copy of the same rules is
// functions/project-membership.js; firestore.rules enforces them.

export const MEMBER_LIST_MAX = 200;

export function normEmail(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200 ? s : null;
}

// Text typed into a box, one address per line (commas and semicolons work
// too) -> { emails, invalid }: lowercased, de-duplicated, in typed order.
export function parseEmailLines(text) {
  const emails = [];
  const invalid = [];
  for (const raw of String(text || "").split(/[\n,;]+/)) {
    const t = raw.trim();
    if (!t) continue;
    const e = normEmail(t);
    if (!e) { invalid.push(t); continue; }
    if (!emails.includes(e)) emails.push(e);
  }
  return { emails, invalid };
}

// The Members block's two boxes -> what is saved on the project: the owner
// first, then every contributor, owner never listed twice.
export function memberFields(ownerText, contributorsText) {
  const owner = String(ownerText || "").trim();
  const ownerEmail = owner ? normEmail(owner) : null;
  const parsed = parseEmailLines(contributorsText);
  const invalid = parsed.invalid.slice();
  if (owner && !ownerEmail) invalid.unshift(owner);
  const rest = parsed.emails.filter((e) => e !== ownerEmail);
  const memberEmails = (ownerEmail ? [ownerEmail, ...rest] : rest).slice(0, MEMBER_LIST_MAX);
  const tooMany = (ownerEmail ? 1 : 0) + rest.length > MEMBER_LIST_MAX;
  return { memberEmails, projectOwnerEmail: ownerEmail, invalid, tooMany };
}

// What the Members block shows for a project: the owner box and the
// contributors (everyone else on the list), one per line.
export function memberBoxes(project) {
  const owner = normEmail(project && project.projectOwnerEmail) || "";
  const list = Array.isArray(project && project.memberEmails) ? project.memberEmails : [];
  const contributors = [];
  for (const v of list) {
    const e = normEmail(v);
    if (e && e !== owner && !contributors.includes(e)) contributors.push(e);
  }
  return { owner, contributors: contributors.join("\n") };
}
