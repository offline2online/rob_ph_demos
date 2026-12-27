"use strict";
// .github/CODEOWNERS: read it, check it, write it back, and render what is
// generated from it (2WFBsUXFivYcDuOvTRXA). Pure: text in, text out, no git and
// no network. Used by gen-code-owners.js (a person's edit), by
// ownership-automation.js (what a release created or touched) and by
// test/ownership.test.js, which fails when a generated file is out of step.

const { ruleMatches, ruleFor, sharedWith, VERSION_JS, CODEOWNERS_PATH, GENERATED_FILES, isRecordFile } = require("../functions/ownership");

const HANDLE = "@offline2online";
const REPO_URL = "https://github.com/offline2online/rob_ph_demos";
const ID_RE = /^[A-Za-z0-9_-]{3,40}$/;
const UNSUPPORTED_RE = /[[\]!?\\#]|\*(?!$)/; // CODEOWNERS syntax this reader does not take

// ── Reading ─────────────────────────────────────────────────────────────────

// One line → null (blank or comment) | { rule } | { error }.
function parseLine(raw) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return null;
  const hash = line.indexOf("#");
  const left = (hash < 0 ? line : line.slice(0, hash)).trim();
  const comment = hash < 0 ? "" : line.slice(hash + 1).trim();
  const parts = left.split(/(?<!\\)\s+/);
  const pattern = parts[0].replace(/\\ /g, " ");
  if (!pattern.startsWith("/")) return { error: `"${pattern}": a path starts with /` };
  const path = pattern.slice(1);
  if (!path || UNSUPPORTED_RE.test(path) || path.split("/").includes("..")) return { error: `"${pattern}": only a folder/, a file or a name* is supported` };
  const handles = parts.slice(1);
  if (/^unowned\b/i.test(comment)) {
    if (handles.length) return { error: `${pattern}: an unowned path has no handle` };
    return { rule: { path, project: null, shared: [] } };
  }
  const m = /^project:\s*(\S+)\s+([^;]+?)\s*(?:;\s*shared:\s*(.+))?$/.exec(comment);
  if (!m) return { error: `${pattern}: needs "# project: <id> <name>" (or "# unowned")` };
  if (!handles.length || !handles.every((h) => /^@[\w-]+(?:\/[\w-]+)?$/.test(h))) return { error: `${pattern}: needs a GitHub handle` };
  const shared = (m[3] || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ID_RE.test(m[1]) || !shared.every((s) => s === "all" || ID_RE.test(s))) return { error: `${pattern}: a project is named by its board id` };
  if (shared.includes(m[1])) return { error: `${pattern}: shared with its own owner` };
  return { rule: { path, project: m[1], name: m[2], shared: [...new Set(shared)].sort() } };
}

// → { projects: [{id, name}], rules: [{path, project, shared}] }. Throws, naming
// every fault, so a bad file is never half used.
function parseCodeOwners(text) {
  const errors = [];
  const rules = [];
  const names = new Map();
  String(text).split("\n").forEach((raw, i) => {
    const out = parseLine(raw);
    if (!out) return;
    if (out.error) { errors.push(`line ${i + 1}: ${out.error}`); return; }
    const { name, ...rule } = out.rule;
    if (rules.some((r) => r.path === rule.path)) errors.push(`line ${i + 1}: /${rule.path} is listed twice`);
    // The last match wins, so a general line after a specific one would hide it.
    const hidden = rules.find((r) => r.path !== rule.path && ruleMatches(rule.path, r.path.replace(/\*$/, "")));
    if (hidden) errors.push(`line ${i + 1}: /${rule.path} comes after /${hidden.path}, which it would hide; put the general line first`);
    if (rule.project) {
      if (names.has(rule.project) && names.get(rule.project) !== name) errors.push(`line ${i + 1}: project ${rule.project} is called both "${names.get(rule.project)}" and "${name}"`);
      names.set(rule.project, name);
    }
    rules.push(rule);
  });
  for (const r of rules) for (const s of r.shared) if (s !== "all" && !names.has(s)) errors.push(`/${r.path}: shared with ${s}, which owns nothing here`);
  if (errors.length) throw new Error(`${CODEOWNERS_PATH}: ${errors.join("; ")}`);
  return { projects: [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), rules };
}

// ── Writing ─────────────────────────────────────────────────────────────────

function lineOf(rule, nameOf) {
  const pattern = `/${rule.path.replace(/ /g, "\\ ")}`;
  if (!rule.project) return `${pattern} # unowned`;
  return `${pattern} ${HANDLE} # project: ${rule.project} ${nameOf(rule.project)}${rule.shared && rule.shared.length ? `; shared: ${[...rule.shared].sort().join(",")}` : ""}`;
}

// Put one rule in the text: its own line rewritten in place, else a new line
// before the first line it covers, else at the end. Every other line, comments
// included, is left as it is.
function setRule(text, rule, nameOf) {
  const lines = String(text).replace(/\n+$/, "").split("\n");
  const pathAt = (l) => { const p = parseLine(l); return p && p.rule ? p.rule.path : null; };
  const fresh = lineOf(rule, nameOf);
  const at = lines.findIndex((l) => pathAt(l) === rule.path);
  if (at >= 0) lines[at] = fresh;
  else {
    const covered = lines.findIndex((l) => { const p = pathAt(l); return p !== null && ruleMatches(rule.path, p.replace(/\*$/, "")); });
    if (covered >= 0) lines.splice(covered, 0, fresh); else lines.push(fresh);
  }
  return `${lines.join("\n")}\n`;
}
function dropRule(text, path) {
  return String(text).split("\n").filter((l) => { const p = parseLine(l); return !(p && p.rule && p.rule.path === path); }).join("\n");
}

const namesOf = (...records) => { const m = new Map(records.flatMap((r) => r.projects.map((p) => [p.id, p.name]))); return (id) => m.get(id) || id; };
const sameRule = (a, b) => !!a && !!b && a.project === b.project && a.shared.join() === b.shared.join();

// Two edits of the file from one base: main's text, plus what this branch
// changed. Where both changed one path main's owner stands and the shared lists
// are joined, so nobody loses access either side gave.
function mergeCodeOwners(baseText, oursText, mainText) {
  const [base, ours, main] = [baseText, oursText, mainText].map(parseCodeOwners);
  const find = (rec, p) => rec.rules.find((r) => r.path === p) || null;
  const nameOf = namesOf(ours, main);
  let text = mainText;
  for (const o of ours.rules) {
    const b = find(base, o.path), m = find(main, o.path);
    if (sameRule(o, b) || sameRule(o, m)) continue;
    if (!m && b) continue; // main dropped it
    const both = m && b && !sameRule(m, b);
    const added = m && !b;
    const project = both || added ? m.project || o.project : o.project;
    const shared = both || added ? [...new Set([...m.shared, ...o.shared, ...(o.project && o.project !== project ? [o.project] : [])])].filter((s) => s !== project) : o.shared;
    text = setRule(text, { path: o.path, project, shared: shared.includes("all") ? ["all"] : shared }, nameOf);
  }
  for (const b of base.rules) if (!find(ours, b.path) && sameRule(find(main, b.path), b)) text = dropRule(text, b.path);
  parseCodeOwners(text);
  return text;
}

// ── Learning from a release ─────────────────────────────────────────────────

// What a release changed against main, onto the record:
//   - a path nobody owned goes to the project that created or changed it: a listed
//     unowned folder as that whole folder, so the list empties as releases touch
//     it; a new top-level folder as a folder; anything else as that one file;
//   - a path another project owns, touched here and not shared yet, is shared
//     with this one; its owner stays;
//   - a line for a file that is not there any more goes;
//   - a tree path no line covers is listed as unowned, so nothing is unreported.
// changes: [{status: "A"|"M"|"D"|…, path, projectId}], names: {id: name},
// tree: every path in the release, newTops: top-level folders main does not have.
//   → { text, assigned, shared, dropped, unowned } (text unchanged when nothing was learned)
function learnFromRelease(text, { changes = [], names = {}, tree = [], newTops = [] } = {}) {
  let out = text;
  let record = parseCodeOwners(out);
  const known = namesOf(record);
  const nameOf = (id) => (known(id) !== id ? known(id) : names[id] || id);
  const put = (rule) => { out = setRule(out, rule, nameOf); record = parseCodeOwners(out); };
  const learned = { assigned: [], shared: [], dropped: [], unowned: [] };
  const usable = (p) => !UNSUPPORTED_RE.test(p) && !p.includes("*");
  for (const c of changes) {
    if (!c.path || c.path === VERSION_JS || isRecordFile(c.path) || !usable(c.path)) continue;
    if (c.status === "D") continue;
    const rule = ruleFor(c.path, record.rules);
    if (!c.projectId || !ID_RE.test(c.projectId) || !(names[c.projectId] || known(c.projectId) !== c.projectId)) continue;
    if (!rule || !rule.project) {
      const top = c.path.split("/")[0];
      const path = rule ? rule.path : c.path.includes("/") && newTops.includes(top) && !record.rules.some((r) => r.path.startsWith(`${top}/`)) ? `${top}/` : c.path;
      put({ path, project: c.projectId, shared: [] });
      learned.assigned.push({ path, projectId: c.projectId });
    } else if (rule.project !== c.projectId && !sharedWith(rule, c.projectId)) {
      if (!record.projects.some((p) => p.id === c.projectId)) continue; // shared names must own something
      put({ path: c.path, project: rule.project, shared: [...rule.shared, c.projectId] });
      learned.shared.push({ path: c.path, ownerId: rule.project, projectId: c.projectId });
    }
  }
  const there = new Set(tree);
  for (const r of there.size ? record.rules : []) {
    if (/[*/]$/.test(r.path) || there.has(r.path)) continue;
    out = dropRule(out, r.path);
    learned.dropped.push(r.path);
  }
  record = parseCodeOwners(out);
  const covered = new Set(record.rules.map((r) => r.path.split("/")[0]));
  for (const p of tree) {
    if (!usable(p) || ruleFor(p, record.rules)) continue;
    const top = p.split("/")[0];
    const path = p.includes("/") && !covered.has(top) ? `${top}/` : p;
    put({ path, project: null, shared: [] });
    covered.add(top);
    learned.unowned.push(path);
  }
  return { text: out, ...learned };
}

// Paths of a checkout that no project owns, whole folders as one entry.
function unownedPaths(tree, rules) {
  const out = new Map();
  for (const p of tree) {
    const rule = ruleFor(p, rules);
    if (rule && rule.project) continue;
    const key = rule ? rule.path : p;
    out.set(key, (out.get(key) || 0) + 1);
  }
  return [...out].map(([path, files]) => ({ path, files })).sort((a, b) => a.path.localeCompare(b.path));
}

// ── What is generated ───────────────────────────────────────────────────────

const recordJson = (record) => `{\n  "generatedFrom": "${CODEOWNERS_PATH}",\n  "projects": [\n${record.projects.map((p) => `    ${JSON.stringify(p)}`).join(",\n")}\n  ],\n  "rules": [\n${record.rules.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]\n}\n`;

// One project's side of the record: what it owns alone, what it owns and shares,
// and what it may change of others'.
function projectView(record, projectId) {
  const nameOf = namesOf(record);
  const withNames = (r) => (r.shared.includes("all") ? ["every project"] : r.shared.map(nameOf).sort((a, b) => a.localeCompare(b)));
  const own = record.rules.filter((r) => r.project === projectId);
  return {
    owns: own.filter((r) => !r.shared.length).map((r) => ({ path: r.path })),
    shares: own.filter((r) => r.shared.length).map((r) => ({ path: r.path, with: withNames(r) })),
    mayChange: record.rules.filter((r) => r.project && r.project !== projectId && sharedWith(r, projectId)).map((r) => ({ path: r.path, owner: nameOf(r.project) })),
  };
}

const INTRO = "Every path in the repo has one owning project. A ticket that needs another project's file is split when it is filed: the owner's part becomes a ticket there, and the original builds after it. A build that still changes another project's file is stopped and that part is re-filed. A shared path may be changed by the projects it names; its owner stays the owner.";
const HOW = `The list comes from \`${CODEOWNERS_PATH}\`. To change it, edit that file and run \`node backlog-tracker/scripts/gen-code-owners.js\`. A release adds by itself the new files it created (to the project that created them) and a path a second project touched (as shared).`;

const mdCell = (s) => String(s).replace(/\|/g, "\\|");
function ownershipMarkdown(record) {
  const out = ["# Code ownership: which project owns which path", "", `<!-- Generated from ${CODEOWNERS_PATH} by backlog-tracker/scripts/gen-code-owners.js. Edit that file, not this one. -->`, "", INTRO, "", HOW, ""];
  for (const p of record.projects) {
    const v = projectView(record, p.id);
    out.push(`## ${p.name}`, "");
    if (v.owns.length) out.push("Owns:", "", ...v.owns.map((r) => `- \`${r.path}\``), "");
    if (v.shares.length) out.push("Owns and shares:", "", "| Path | Shared with |", "|---|---|", ...v.shares.map((r) => `| \`${mdCell(r.path)}\` | ${mdCell(r.with.join(", "))} |`), "");
  }
  const none = record.rules.filter((r) => !r.project);
  out.push(`## Not owned yet (${none.length})`, "");
  if (none.length) out.push("The first project whose release changes one of these becomes its owner.", "", ...none.map((r) => `- \`${r.path}\``), "");
  else out.push("Every path has an owner.", "");
  return `${out.join("\n").replace(/\n+$/, "")}\n`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inlineCode = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
// The same page as the Documentation library holds it (rich-text HTML).
function ownershipHtml(record) {
  const list = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
  const out = [`<p>${inlineCode(INTRO)}</p>`, `<p>${inlineCode(HOW)}</p>`];
  for (const p of record.projects) {
    const v = projectView(record, p.id);
    out.push(`<h2>${esc(p.name)}</h2>`);
    if (v.owns.length) out.push("<h3>Owns</h3>", list(v.owns.map((r) => `<code>${esc(r.path)}</code>`)));
    if (v.shares.length) out.push("<h3>Owns and shares</h3>", list(v.shares.map((r) => `<code>${esc(r.path)}</code>, shared with ${esc(r.with.join(", "))}`)));
  }
  const none = record.rules.filter((r) => !r.project);
  out.push(`<h2>Not owned yet (${none.length})</h2>`);
  out.push(none.length ? `<p>The first project whose release changes one of these becomes its owner.</p>${list(none.map((r) => `<code>${esc(r.path)}</code>`))}` : "<p>Every path has an owner.</p>");
  return out.join("\n");
}

// path → content of every generated file.
function generatedFiles(text) {
  const record = parseCodeOwners(text);
  const json = recordJson(record);
  return {
    [GENERATED_FILES[0]]: json,
    [GENERATED_FILES[1]]: `// Generated from ${CODEOWNERS_PATH} by scripts/gen-code-owners.js. Edit that file, then run the script.\nexport const CODE_OWNERS = ${json.replace(/\n$/, "")};\n`,
    [GENERATED_FILES[2]]: ownershipMarkdown(record),
  };
}

module.exports = {
  HANDLE, REPO_URL, parseCodeOwners, setRule, dropRule, mergeCodeOwners, learnFromRelease, unownedPaths,
  projectView, ownershipMarkdown, ownershipHtml, generatedFiles,
};
