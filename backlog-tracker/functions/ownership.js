"use strict";
// Which project owns which path, and what follows from it (ticket
// 2WFBsUXFivYcDuOvTRXA, 26 Dec 2026).
//
// On 23 Dec 2026 the PH Website release and the console release would not merge
// with each other: PH Website tickets had changed files that belong to the
// console. A warning after the build was too late. So:
//   - .github/CODEOWNERS is the one record of ownership. code-owners.json beside
//     this file is generated from it (scripts/gen-code-owners.js);
//   - when a ticket is created, the paths its text names are looked up. Those
//     another project owns become a ticket on that project, which the original
//     builds after (runOwnershipIntake);
//   - a ticket heading for the same paths as an earlier open ticket in another
//     project queues behind it;
//   - a build that still changes another project's file is stopped and that part
//     is re-filed (strayPaths, strayTicket; scripts/ownership-automation.js);
//   - a complex ticket inside one project is cut into slices that build at the same
//     time (planSlices; ticket Xu0eXkY1Sp4JhyoUiIsl). The same check, id scheme and
//     transaction as the split by owner, so a ticket is only ever split here, once.
//
// Everything above runOwnershipIntake is pure, so test/ownership.test.js pins it.
const crypto = require("crypto");
const RECORD = require("./code-owners.json");
const { applyIntake, isIntakeFlag, parseSections, DESC_MAX, PLACEHOLDER, TO_COMPLETE } = require("./intake");
const buildOrder = require("./build-order");
const { explicitModel, suggestModel } = require("./model-suggest");
const cut = require("./ticket-slices");
const pipelineFiled = require("./pipeline-filed");

const VERSION_JS = "backlog-tracker/public/js/version.js";
// The record and what is generated from it. The automation keeps them in step
// (scripts/ownership-automation.js), so two trains never really conflict on them.
const CODEOWNERS_PATH = ".github/CODEOWNERS";
const GENERATED_FILES = ["backlog-tracker/functions/code-owners.json", "backlog-tracker/public/js/code-owners.js", "backlog-tracker/OWNERSHIP.md"];
const RECORD_FILES = [CODEOWNERS_PATH, ...GENERATED_FILES];
const isRecordFile = (p) => RECORD_FILES.includes(p);

const SPLIT_VIA = "ownership-split";     // createdVia of a ticket this module filed
const SLICE_VIA = "intake-slice";        // the same, for a slice of a complex ticket
const OWNED_PATHS_MAX = 30;              // firestore.rules' cap on projects/{id}.ownedPaths
const MAX_PATHS = 40;                    // predicted paths kept on a card
const MAX_STRAY_ROUNDS = 2;              // re-filed this often, then a person decides

const uniq = (xs) => [...new Set((xs || []).filter(Boolean))];

// ── 1. The record ───────────────────────────────────────────────────────────

// A rule's path is a folder ("a/b/"), a file ("a/b.js") or a name prefix ("a/b*").
function ruleMatches(rulePath, p) {
  if (rulePath.endsWith("*")) return p.startsWith(rulePath.slice(0, -1));
  if (rulePath.endsWith("/")) return p.startsWith(rulePath);
  return p === rulePath;
}
// The last match wins, as in CODEOWNERS itself.
function ruleFor(p, rules = RECORD.rules) {
  for (let i = rules.length - 1; i >= 0; i--) if (ruleMatches(rules[i].path, p)) return rules[i];
  return null;
}
const inRecord = (projectId, rules = RECORD.rules) => rules.some((r) => r.project === projectId);
const sharedWith = (rule, projectId) => !!rule && Array.isArray(rule.shared) && (rule.shared.includes("all") || rule.shared.includes(projectId));

// The repo-relative prefixes a project owns: the record's; for a project the
// record does not name yet, its own ownedPaths, else its repo folder.
function ownedPathsOf(project, rules = RECORD.rules) {
  if (!project) return [];
  const mine = rules.filter((r) => r.project === project.id).map((r) => r.path.replace(/\*$/, ""));
  if (mine.length) return uniq(mine);
  if (Array.isArray(project.ownedPaths) && project.ownedPaths.some((p) => typeof p === "string" && p.trim())) {
    return uniq(project.ownedPaths.map((p) => String(p).trim()));
  }
  const folder = typeof project.repoFolder === "string" ? project.repoFolder.trim().replace(/\/+$/, "") : "";
  return folder ? [`${folder}/`] : [];
}

// The same, as projects/{id}.ownedPaths stores it: a path inside another of the
// project's own paths is left out unless a different project's rule sits between.
function ownedPathsForBoard(projectId, rules = RECORD.rules) {
  const kept = [];
  const mine = rules.filter((r) => r.project === projectId);
  for (const r of mine) {
    const without = ruleFor(r.path.replace(/\*$/, ""), rules.filter((x) => x !== r));
    if (!(without && without.project === projectId)) kept.push(r.path.replace(/\*$/, ""));
  }
  return uniq(kept).slice(0, OWNED_PATHS_MAX);
}

// The board project that owns `p`, or null.
function ownerOf(p, projects, rules = RECORD.rules) {
  const list = projects || [];
  const rule = ruleFor(p, rules);
  const named = rule && rule.project ? list.find((x) => x && x.id === rule.project) : null;
  if (named) return named;
  let best = null;
  let bestLen = -1;
  for (const pr of list) {
    if (!pr || inRecord(pr.id, rules)) continue;
    for (const prefix of ownedPathsOf(pr, rules)) {
      if (p.startsWith(prefix) && prefix.length > bestLen) { best = pr; bestLen = prefix.length; }
    }
  }
  return best;
}

const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\.[a-z]+$/i;
const isTestPath = (p) => TEST_PATH_RE.test(p);

// Which of `paths` are another project's. Shared paths, version.js and a
// release-group mate's files never are. Tests alone are allowed (`tests`): a
// ticket may cover its own change in another project's suite. With other files
// of the same owner beside them they belong to that owner's part.
//   → { stray: [{projectId, projectName, paths}], tests: [same] }
function strayPaths(paths, project, projects, { mates = [], rules = RECORD.rules } = {}) {
  const none = { stray: [], tests: [] };
  if (!project || !ownedPathsOf(project, rules).length) return none; // owns nothing: "outside" means nothing
  const own = new Set([project.id, ...mates]);
  const byOwner = new Map();
  for (const p of uniq(paths)) {
    if (p === VERSION_JS || sharedWith(ruleFor(p, rules), project.id)) continue;
    const owner = ownerOf(p, projects, rules);
    if (!owner || own.has(owner.id)) continue;
    if (!byOwner.has(owner.id)) byOwner.set(owner.id, { projectId: owner.id, projectName: owner.name || owner.id, paths: [] });
    byOwner.get(owner.id).paths.push(p);
  }
  const all = [...byOwner.values()].map((e) => ({ ...e, paths: e.paths.sort() }));
  return { stray: all.filter((e) => !e.paths.every(isTestPath)), tests: all.filter((e) => e.paths.every(isTestPath)) };
}

// ── 2. Which paths is a ticket likely to touch? ─────────────────────────────

const FILE_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|html|css|rules|json|ya?ml|sh|py|php|md|sql|txt|csv)$/i;
const URL_RE = /\bhttps?:\/\/\S+/gi;
const PATH_TOKEN_RE = /(?<![\w./:@-])(?:\.?[\w-][\w.-]*\/)+[\w.*-]*/g;
const NAME_TOKEN_RE = /(?<![\w./:@-])[\w-]+(?:\.[\w-]+)*\.(?:js|mjs|cjs|ts|tsx|jsx|html|css|rules|json|ya?ml|sh|py|php|md|sql)\b(?!\/)/gi;
// Paragraphs that name files the ticket does not change.
const ASIDE_RE = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:related|see also|not in scope|out of scope|spec(?:ification)? reference|dependencies|test steps?)\b/i;

// A path a sentence names without asking for a change to it. "Do not change X"
// rules X out; "align with X" and "see X" only point at it. "The totals do not
// change in X" is a bug in X, so "do not" and "see" count only where a sentence or
// clause starts.
const CLAUSE = "(?<=^\\s*(?:[-*•]\\s*)?|[.;:,!?(—–]\\s*|\\b(?:please|but|and|also)\\s+)";
const CHANGE = "(?:chang|edit|touch|modify|alter|rewrit|mov|renam|remov|delet|updat)";
const KEEP_OUT_RE = new RegExp(`(?:${CLAUSE}(?:(?:we|you)\\s+)?(?:do\\s+not|don['’]?t|never)|\\b(?:must|should|shall)(?:\\s+(?:not|never)|n['’]?t)|\\bno\\s+need\\s+to)\\s+(?:also\\s+)?${CHANGE}e?\\b|\\bwithout\\s+${CHANGE}ing\\b`, "gim");
const POINT_AT_RE = new RegExp(`\\b(?:align(?:s|ed|ing)?(?:\\s+[^\\s;]+){0,8}?|consistent|in\\s+line)\\s+with\\b|${CLAUSE}see(?:\\s+also)?\\b|\\brefer(?:s|ring)?\\s+to\\b|\\bas\\s+(?:described|specified|documented|set\\s+out)\\s+in\\b`, "gim");
// "Leave X as it is" and "X stays as it is" rule X out the same way.
const LEAVE_RE = new RegExp(`${CLAUSE}leave\\b`, "gim");
// The phrase has to end there ("as it is needed" is something else), and "X stays
// as it is" only counts where X starts the sentence or clause: "the header in X
// stays as it is" and "if X stays as it is" still ask for a change to X.
const AS_IT_IS = "\\s+as\\s+(?:it\\s+is|they\\s+are)\\b(?=\\s*(?:$|[.;:,!?)—–]|(?:and|but|or|except|other\\s+than|apart\\s+from|unless|until|while|when)\\b))";
const AS_IT_IS_RE = new RegExp(AS_IT_IS, "imy");
const PATH_WORD = "[`\"'“‘(\\[]*[\\w.*/-]+[`\"'”’)\\]]*";
const LIST_SEP = "(?:\\s*,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)";
const STAYS_RE = new RegExp(`${CLAUSE}(?<![\\w./*-])(${PATH_WORD}(?:${LIST_SEP}${PATH_WORD})*)\\s+stays?${AS_IT_IS}`, "gim");
// A link, without the full stop or comma that ends its sentence: in "See <link>.
// Change X." the "See" must not reach X. A link that ends its line ends the
// sentence too.
const withoutLinks = (text) => text.replace(/\bhttps?:\/\/\S+([ \t]*(?:\r?\n|$))?/gi, (all, eol) => {
  const url = eol ? all.slice(0, all.length - eol.length) : all;
  const stop = (/[.,;:!?)]+$/.exec(url) || [""])[0];
  return ` ${stop || (eol !== undefined ? "." : "")}${eol || ""}`;
});
const NEW_CLAUSE_RE = /^(?:and|then|but|only|just|instead)$/i;
const WHOLE_FILE_RE = /^(?:the|a|any|anything|files?|code|in|of|or)$/i;
const EXCEPT_RE = /\s*,?\s*(?:except|other than|apart from|beyond|unless|until|more than)\b/iy;

// The paths that directly follow position `from`: at most eight plain words, then
// a path and the list it starts. "a.js, b.js and c.js" is one list; in "a.js and
// restyle b.html" it stops at a.js.
//   → { end, paths, whole: nothing narrower than the file was named } or null
function pathsAfter(text, from) {
  const next = /\s+(\S+)/y; // "header/footer" is a word, "a/b/" and "b.js" are paths
  const paths = [];
  let end = from, whole = true, words = 0, open = true;
  for (next.lastIndex = from; ;) {
    const m = next.exec(text);
    if (!m) break;
    const word = m[1].replace(/^[`"'“‘([]+/, "").replace(/[`"'”’)\].,;:!?…]+$/, "");
    const closing = m[1].slice(m[1].lastIndexOf(word) + word.length);
    if (FILE_RE.test(word) || /\/$|\/.*\//.test(word)) {
      if (!open) break;
      paths.push(word);
      end = next.lastIndex;
      if (/[.;:!?…]/.test(closing)) break;
      open = closing.includes(",");
    } else if (paths.length) {
      if (/^(?:and|or|nor|&)$/i.test(word) && !closing) open = true;
      else if (!(open && /^the$/i.test(word))) break;
    } else {
      if (closing || !/^[\w'’/-]+$/.test(word) || NEW_CLAUSE_RE.test(word) || ++words > 8) return null;
      whole = whole && WHOLE_FILE_RE.test(word);
    }
  }
  return paths.length ? { end, paths, whole } : null;
}

// → { kept: the text without those paths, keptOut: the paths the ticket says to
// leave alone altogether, so naming one elsewhere asks for no change either }
function splitMentions(text) {
  const keptOut = [];
  const without = (from, markerRe, rulesOut, thenRe = null) => {
    let out = "", done = 0;
    for (const m of from.matchAll(markerRe)) {
      const start = m.index + m[0].length;
      const hit = start < done ? null : pathsAfter(from, start);
      if (!hit) continue;
      let after = hit.end;
      if (thenRe) { thenRe.lastIndex = hit.end; if (!thenRe.test(from)) continue; after = thenRe.lastIndex; }
      EXCEPT_RE.lastIndex = after;
      if (rulesOut && EXCEPT_RE.test(from)) continue;
      if (rulesOut && hit.whole) keptOut.push(...hit.paths);
      out += from.slice(done, start);
      done = hit.end;
    }
    return out + from.slice(done);
  };
  // "X stays as it is", "A, B and C stay as they are": the paths before it.
  const isPath = (w) => FILE_RE.test(w) || /\/$|\/.*\//.test(w);
  const bare = (w) => w.replace(/^[`"'“‘([]+/, "").replace(/[`"'”’)\]]+$/, "");
  const stays = (from) => from.replace(STAYS_RE, (all, list, at) => {
    const words = list.split(new RegExp(LIST_SEP, "i")).map(bare);
    if (!words.every(isPath)) return all;
    // "the header in A and B stay as they are": B does not start the clause, A's list does.
    const before = /(\S+)\s*(?:,|\s(?:and|or))\s*$/i.exec(from.slice(0, at));
    if (before && isPath(bare(before[1].replace(/,$/, "")))) return all;
    EXCEPT_RE.lastIndex = at + all.length;
    if (EXCEPT_RE.test(from)) return all;
    keptOut.push(...words);
    return " ";
  });
  const kept = without(without(without(stays(text), LEAVE_RE, true, AS_IT_IS_RE), KEEP_OUT_RE, true), POINT_AT_RE, false);
  return { kept, keptOut: keptOut.join("\n") };
}

// The text that says what will change: title and Outcome, without the asides.
function changeText(item) {
  const outcome = parseSections(item && item.desc).outcome || "";
  const kept = outcome.split(/\r?\n/).filter((l) => !ASIDE_RE.test(l)).join("\n");
  return `${(item && item.title) || ""}\n${kept}`;
}

// systemStatus/ownership.files (one path per line) as a lookup.
function fileIndex(files) {
  const all = Array.isArray(files) ? files : String(files || "").split("\n").filter(Boolean);
  const byName = new Map();
  for (const p of all) {
    const name = p.slice(p.lastIndexOf("/") + 1).toLowerCase();
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(p);
  }
  return { all, byName, tops: new Set(all.map((p) => p.split("/")[0])) };
}

// A bare or partial name against the index: the one file it can only mean, else
// the one of them the ticket's own project owns, else nothing.
function resolveName(name, index, project, projects, rules) {
  const base = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
  let hits = index.byName.get(base) || [];
  if (name.includes("/")) hits = hits.filter((p) => p.endsWith(`/${name}`));
  if (hits.length === 1) return hits[0];
  const own = hits.filter((p) => { const o = ownerOf(p, projects, rules); return o && project && o.id === project.id; });
  return own.length === 1 ? own[0] : null;
}

// → repo paths: files, and folders at least three deep. A project's own folder
// name on its own ("backlog-tracker/") says where, not what, so it is not one.
function predictPaths(item, { files = [], project = null, projects = [], rules = RECORD.rules } = {}) {
  const index = files && files.byName ? files : fileIndex(files);
  const tops = new Set([...rules.map((r) => r.path.split("/")[0]), ...index.tops]);
  const { kept, keptOut } = splitMentions(withoutLinks(changeText(item)));
  const not = pathsIn(keptOut, { index, tops, project, projects, rules });
  return pathsIn(kept, { index, tops, project, projects, rules })
    .filter((p) => p !== VERSION_JS && !not.some((n) => n === p || (n.endsWith("/") && p.startsWith(n)))).slice(0, MAX_PATHS);
}

// "Update README.md" means the ticket's own project's: its folder's, or the only one
// it has below the root. The root file is meant when the text says so, or when the
// project has none (or several, with no folder of its own to choose by).
const ROOT_BEFORE_RE = /\b(?:root|top[- ]level|repo(?:sitory)?)(?:['’]s)?\s+[`"'“‘(\[]*$/i;
const ROOT_AFTER_RE = /^[`"'”’)\]]*\s+(?:at|in)\s+the\s+(?:(?:repo(?:sitory)?)(?:['’]s)?\s+)?(?:root|top level)\b/i;
function ownReadme(name, before, after, { index, project, projects, rules }) {
  if (!project || ROOT_BEFORE_RE.test(before) || ROOT_AFTER_RE.test(after)) return null;
  const nested = (index.byName.get(name.toLowerCase()) || []).filter((p) => p.includes("/"));
  const folder = String(project.repoFolder || "").trim().replace(/\/+$/, "");
  const inFolder = folder ? nested.find((p) => p === `${folder}/${name}`) : null;
  if (inFolder) return inFolder;
  const own = nested.filter((p) => { const x = ownerOf(p, projects, rules); return !!x && x.id === project.id; });
  return own.length === 1 ? own[0] : null;
}

// The repo paths a text names, in full, in part or by a file name alone.
function pathsIn(from, { index, tops, project, projects, rules }) {
  const out = [];
  const text = from.replace(PATH_TOKEN_RE, (raw) => {
    let p = raw.replace(/[.,;:]+$/, "");
    if (p.includes("*")) p = p.slice(0, p.lastIndexOf("/", p.indexOf("*")) + 1);
    if (!tops.has(p.split("/")[0])) {
      const hit = FILE_RE.test(p) ? resolveName(p, index, project, projects, rules) : null;
      if (hit) out.push(hit);
      return " ";
    }
    if (FILE_RE.test(p)) { out.push(p); return " "; }
    const folder = p.endsWith("/") ? p : `${p}/`;
    if (folder.split("/").length > 3) out.push(folder);
    return " ";
  });
  for (const m of text.matchAll(NAME_TOKEN_RE)) {
    const name = m[0];
    const own = /^readme\.md$/i.test(name) ? ownReadme(name, text.slice(0, m.index), text.slice(m.index + name.length), { index, project, projects, rules }) : null;
    const atRoot = rules.some((r) => r.path === name) ? name : null;
    const hit = own || atRoot || resolveName(name, index, project, projects, rules);
    if (hit) out.push(hit);
  }
  return uniq(out);
}

const pathsOverlap = (a, b) => a === b || (a.endsWith("/") && b.startsWith(a)) || (b.endsWith("/") && a.startsWith(b));
const overlapOf = (mine, theirs) => (mine || []).filter((p) => (theirs || []).some((q) => pathsOverlap(p, q)));

// ── 3. Queueing behind another project's ticket ─────────────────────────────

// The latest earlier open Backlog ticket heading for one of `paths`: queued
// behind that one, so three of them form a line. Only an earlier ticket counts,
// so two never wait for each other. `anyProject`: a part split off another
// project's ticket also queues inside the project it landed in.
//   → the queuedAfter record, or null
function crossProjectQueue({ id, projectId, createdAt, paths }, backlog, { projects = [], files = [], exclude = [], anyProject = false, rules = RECORD.rules, now = new Date() } = {}) {
  if (!paths || !paths.length) return null;
  const skip = new Set([id, ...exclude]);
  const mineAt = buildOrder.toMillis(createdAt) ?? Number.MAX_SAFE_INTEGER;
  const index = files && files.byName ? files : fileIndex(files);
  const ahead = [];
  for (const t of backlog || []) {
    if (!t || skip.has(t.id) || (t.status || "backlog") !== "backlog") continue;
    if (!anyProject && t.projectId === projectId) continue;
    if (!changesCode(t)) continue;
    const at = buildOrder.toMillis(t.createdAt) ?? 0;
    if (at > mineAt || (at === mineAt && String(t.id) > String(id))) continue;
    const project = projects.find((p) => p.id === t.projectId) || null;
    const theirs = t.ownershipCheck && Array.isArray(t.ownershipCheck.paths) ? t.ownershipCheck.paths : predictPaths(t, { files: index, project, projects, rules });
    const shared = overlapOf(paths, theirs);
    if (shared.length) ahead.push({ t, at, shared, project });
  }
  if (!ahead.length) return null;
  const last = ahead.sort((a, b) => a.at - b.at || String(a.t.id).localeCompare(String(b.t.id))).pop();
  return {
    itemId: last.t.id, title: last.t.title || "another ticket", at: now, crossProject: true,
    projectId: last.t.projectId || null, projectName: (last.project && last.project.name) || last.t.projectId || null, paths: last.shared.slice(0, 10),
  };
}

// The ticket `item` was queued behind has gone (`gone`: its id): the next earlier
// open ticket heading for the same paths, found exactly as at intake, so C behind
// B behind A waits for A when B goes. `requested` and the three-hour clock carry
// over: the wait starts again behind the new one.
//   → the queuedAfter record, or null when nothing is ahead any more
function nextInLine(item, backlog, { projects = [], files = [], gone = [], rules = RECORD.rules, now = new Date() } = {}) {
  const check = (item && item.ownershipCheck) || {};
  const q = (item && item.queuedAfter) || {};
  const paths = Array.isArray(check.paths) && check.paths.length ? check.paths : q.paths || [];
  const related = [...(check.split || []).map((s) => s.itemId), ...(item.dependsOnItemIds || []), ...(item.requiredByItemIds || [])];
  const live = projects.filter((p) => p && p.archived !== true);
  const next = crossProjectQueue({ id: item.id, projectId: item.projectId, createdAt: item.createdAt, paths }, backlog, { projects: live, files, exclude: [...gone, ...related], anyProject: item.createdVia === SPLIT_VIA, rules, now });
  return next ? { ...next, ...(q.requested ? { requested: true } : {}) } : null;
}

// Whom does `item` wait for once the ticket ahead (`gone`) no longer holds it?
// Walks the line from the nearest earlier open ticket: one that would let it
// past anyway (blocked, could not start, finished without a patch, or the three
// hours are up: buildOrder.queueReleasePlan) is skipped, so C never passes an
// open A because B in between is stuck, and never swaps between two stuck ones.
// `at`: the time the wait began, carried over when the ticket ahead is still in
// Backlog, so a stuck line costs three hours at most; left out, the wait starts
// again behind the new one (the ticket ahead landed, was archived or deleted).
//   → the queuedAfter record, or null when nothing ahead holds it
// `skipStuck: false`: for a ticket that is also held on a dependency. Nothing waits
// on the queue yet, so the nearest earlier open ticket keeps its place, stuck or not.
function placeInLine(item, backlog, { projects = [], files = [], gone = [], at = null, requested = false, skipStuck = true, nowMs = Date.now(), rules = RECORD.rules } = {}) {
  const skip = [...gone];
  for (;;) {
    const next = nextInLine(item, backlog, { projects, files, gone: skip, rules, now: new Date(nowMs) });
    if (!next) return null;
    const mark = { ...next, ...(requested ? { requested: true } : {}), ...(at ? { at } : {}) };
    const ahead = (backlog || []).find((t) => t && t.id === next.itemId) || null;
    if (!skipStuck || !buildOrder.queueReleasePlan({ ...item, queuedAfter: mark }, ahead, nowMs).release) return mark;
    skip.push(next.itemId);
  }
}

// The same for a Ready for Dev click that comes before the automation's sweep has
// moved the mark: reads what intake reads.
async function nextInLineFrom(db, item, { now = new Date(), files = null, at = null, skipStuck = true } = {}) {
  const rows = async (q) => { const s = await q.get(); const out = []; s.forEach((d) => out.push({ ...d.data(), id: d.id })); return out; };
  const [projects, backlog, index] = await Promise.all([
    rows(db.collection("projects")),
    rows(db.collection("backlogItems").where("status", "==", "backlog")),
    files ? fileIndex(files) : indexFrom(db).catch(() => fileIndex([])),
  ]);
  return placeInLine(item, backlog, { projects, files: index, gone: [item.queuedAfter && item.queuedAfter.itemId], at, requested: true, skipStuck, nowMs: now.getTime() });
}

// ── 4. The tickets a split files ────────────────────────────────────────────

// The same id every time, so the trigger, the MCP tool and a retry can all run
// the split and there is still one ticket per owner. 20 letters and digits with
// a digit in it, so it reads as a ticket id wherever one is recognised.
function partId(parentId, ownerId, round = "intake") {
  const digest = crypto.createHash("sha256").update(`${parentId}|${ownerId}|${round}`).digest("base64").replace(/[^A-Za-z0-9]/g, "");
  return `s0${digest.slice(0, 18).padEnd(18, "0")}`;
}

const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const listPaths = (paths, n = 12) => paths.slice(0, n).join(", ") + (paths.length > n ? ` and ${paths.length - n} more` : "");
const partTitle = (item, entry) => `${clip(item.title || "Ticket", 150)} (${clip(entry.projectName, 40)} part)`;

function partDesc(item, project, entry, { built = null } = {}) {
  const own = parseSections(item.desc).outcome || item.title || "";
  const from = project ? project.name || project.id : "another project";
  const head = [
    `The ${entry.projectName} part of "${clip(item.title, 150)}", a ${from} ticket. ${entry.projectName} owns these paths, so the change to them is made here and that ticket builds after this one:`,
    ...entry.paths.map((p) => `- ${p}`),
    built
      ? `The change is already written. It was handed over with the ${from} build and stopped there. Read the diff from the board: backlogItems/${built.itemId}/pipeline/proposed, field "diff" (against ${String(built.baseSha || "").slice(0, 12) || "that project's branch"}). Apply it with git apply -3, check it against this project's branch, test it and hand it over as this ticket's patch.`
      : `Change only what belongs in these paths. ${from} makes the rest of the change in its own ticket.`,
  ].join("\n");
  const tail = `\n\n## Test steps\n${TO_COMPLETE}\n\n## Dependencies\nNone. The ${from} ticket "${clip(item.title, 100)}" builds after this one.\n\n## Spec reference\n${TO_COMPLETE}`;
  // The original request may itself hold section headings' text; quoted, it stays one paragraph block.
  const room = DESC_MAX - head.length - tail.length - 80;
  const quoted = own.split(/\r?\n/).map((l) => `> ${l}`).join("\n");
  const request = room > 200 ? `\n\nThe whole request, for context:\n${quoted.length > room ? `${quoted.slice(0, room - 1)}…` : quoted}` : "";
  return `## Outcome\n${head}${request}${tail}`;
}

// The new ticket. It belongs to whoever filed the original: same owner, board
// and epic, so an agent ticket's part fires under the same person's Routine.
function carriedFields(item, more = []) {
  const copy = { type: "feature", category: "Uncategorised" };
  for (const k of ["type", "category", "priority", "ownerEmail", "boardOwnerEmail", "createdByEmail", "epicKey", ...more]) if (item[k] != null) copy[k] = item[k];
  if (explicitModel(item)) Object.assign(copy, { model: item.model, modelAuto: false });
  // One the pipeline filed for itself starts by itself, and so does every ticket cut from it.
  return { ...copy, ...pipelineFiled.carried(item) };
}
function partFields(item, project, entry, { now = new Date(), built = null, stamp = now } = {}) {
  return {
    ...carriedFields(item),
    projectId: entry.projectId, title: partTitle(item, entry), desc: partDesc(item, project, entry, { built }),
    status: "backlog", createdVia: SPLIT_VIA,
    splitFrom: { itemId: item.id, title: item.title || "", projectId: item.projectId || null, projectName: (project && project.name) || null, at: built ? "build" : "intake" },
    // Read by the board only: the wait itself is the original's dependsOnItemIds.
    requiredByItemIds: [item.id],
    createdAt: stamp, updatedAt: stamp,
    notes: [{ author: "backlog-automation", text: `Split off a ${clip(project ? project.name : "different project", 30)} ticket: this project owns the files.\nNext: ${pipelineFiled.startsByItself(item) ? "it starts by itself" : "send it to build"}; that ticket waits for it.`, at: now }],
  };
}

const dependencyLine = (p) => `- Builds after ${p.itemId} "${clip(p.title, 160)}" (${p.projectName}), which changes ${listPaths(p.paths, 6)}. This ticket must not change ${p.paths.length === 1 ? "that file" : "those files"}.`;
// The Dependencies line on the original. It names the ticket's id, so the
// existing dependency intake reads it back should the list ever be rewritten.
function withDependencyLines(desc, parts) {
  const text = String(desc || "");
  const fresh = parts.filter((p) => !text.includes(p.itemId));
  if (!fresh.length) return text;
  const lines = fresh.map(dependencyLine).join("\n");
  const m = /^(#{1,6}\s*Dependencies\s*:?[ \t]*)$/im.exec(text);
  if (!m) return text; // not structured yet: the list alone carries it
  const from = m.index + m[0].length;
  const next = /^ {0,3}#{1,6}[ \t]/m.exec(text.slice(from + 1));
  const to = next ? from + 1 + next.index : text.length;
  const body = text.slice(from, to).trim();
  const keep = !body || body === PLACEHOLDER || body === TO_COMPLETE || /^none\b[.\s]*$/i.test(body) ? "" : `${body}\n`;
  const out = `${text.slice(0, from)}\n${keep}${lines}${next ? `\n\n${text.slice(to)}` : ""}`;
  return out.length <= DESC_MAX ? out : text;
}

// ── 4b. The slices of a complex ticket ──────────────────────────────────────

// The files a text changes, and those it only points at ("as described in X",
// "do not change the header in X"). A file it rules out altogether is neither.
function pathsNamed(text, ctx) {
  const changes = predictPaths({ desc: `## Outcome\n${text}` }, ctx);
  const index = ctx.files && ctx.files.byName ? ctx.files : fileIndex(ctx.files);
  const rules = ctx.rules || RECORD.rules;
  const read = { index, tops: new Set([...rules.map((r) => r.path.split("/")[0]), ...index.tops]), project: ctx.project, projects: ctx.projects, rules };
  const plain = withoutLinks(text);
  const ruledOut = pathsIn(splitMentions(plain).keptOut, read);
  return { changes, names: pathsIn(plain, read).filter((p) => p !== VERSION_JS && !changes.includes(p) && !ruledOut.includes(p)) };
}
// The files and functions two tickets of one area share a lane on (build-order.js),
// read from a slice's own items: the lines every slice repeats would put them all in one.
const laneKeysIn = (text) => buildOrder.laneKeysOf({ desc: `## Outcome\n${text}` }).filter((k) => /^(?:file|fn):/.test(k));

// Only a new ticket is cut: not a part or a slice, not one somebody has sent to
// build or that waits for an answer, not a run of a recurring task, and not a fix a
// closing release waits for.
const canSlice = (item) => item.createdVia !== SPLIT_VIA && !item.sliceGroup && !item.scheduleSeriesId && !item.releaseFix && !item.blocked && !item.lastFire && !item.rebuildRequestedAt && !(item.queuedAfter && item.queuedAfter.requested);

// Pure. A ticket the classifier marks complex, with several build items, as slices.
// The original becomes the first one, so its id, comments, files and links stay good;
// what it said as it was filed goes to its history.
//   → null (not complex, or one item) | { whole: why } | { head: { desc, … }, rest: [{ itemId, title, fields }], group }
function planSlices(item, { project, projects, files, backlog = [], byOwner = false, now, stamp = now, rules = RECORD.rules }) {
  if (!canSlice(item)) return null;
  const sections = parseSections(item.desc);
  const { lines, items } = cut.readItems(sections.outcome);
  if (items.length < cut.MIN_ITEMS || suggestModel(item, { projects }).model !== "advanced") return null;
  if (byOwner) return { whole: "it is already split by who owns its files" };
  const ctx = { pathsOf: (t) => pathsNamed(t, { files, project, projects, rules }), keysOf: (t) => laneKeysIn(t).filter((k) => k.startsWith("fn:")) };
  const common = `${item.title || ""}\n${lines.filter((l) => l.item === null).map((l) => l.text).join("\n")}`;
  const { whole, slices } = cut.groupItems(items, { ...ctx, common });
  if (whole) return { whole };

  const of = slices.length;
  const ids = slices.map((_, n) => (n === 0 ? item.id : partId(item.id, `slice-${n + 1}`)));
  const titles = slices.map((s, n) => (n === 0 ? item.title || "Ticket" : `${clip(item.title || "Ticket", 100)} (slice ${n + 1} of ${of}: ${cut.itemLabel(items, s)})`));
  const steps = cut.testStepsFor(sections.testSteps, slices, items, ctx);
  const said = String(sections.dependencies || "").trim();
  const descs = slices.map((s, n) => {
    const numbers = s.items.map((i) => items[i].number);
    const head = n === 0
      ? `This ticket is slice 1 of ${of} of a larger request. Build only build item${numbers.length > 1 ? "s" : ""} ${cut.listed(numbers)} below; the other items are tickets of their own. The request as it was filed is in this ticket's agent context.`
      : `Slice ${n + 1} of ${of} of a larger request. Build only build item${numbers.length > 1 ? "s" : ""} ${cut.listed(numbers)} below; the other items are tickets of their own. The request's comments and attachments are on ticket ${item.id}.`;
    const others = uniq(slices.flatMap((o, k) => (k === n || s.needs.includes(k) ? [] : o.main))).filter((p) => !s.main.includes(p));
    const deps = [said && !/^none\b[.\s]*$/i.test(said) ? said : "", ...s.needs.map((k) => dependencyLine({ itemId: ids[k], title: titles[k], projectName: `slice ${k + 1}`, paths: slices[k].main })), others.length ? `- Other slices change ${listPaths(others, 10)}. This ticket must not change ${others.length === 1 ? "that file" : "those files"}.` : ""].filter(Boolean).join("\n") || (said ? "None." : TO_COMPLETE);
    return `## Outcome\n${head}\n\n${cut.outcomeFor(lines, s.items)}\n\n## Test steps\n${steps[n]}\n\n## Dependencies\n${deps}\n\n## Spec reference\n${sections.specReference || TO_COMPLETE}`;
  });
  // Too long to say all of that: nothing is cut short.
  if (descs.some((d) => d.length > DESC_MAX)) return { whole: "it is too long to be cut without losing text" };

  const group = (n) => ({ id: item.id, title: item.title || "", slice: n + 1, of, itemIds: ids, paths: slices[n].paths.slice(0, MAX_PATHS), laneKeys: laneKeysIn(slices[n].items.map((i) => items[i].text).join("\n")) });
  const outside = item.dependsOnItemIds || [];
  const waits = (n) => {
    const list = uniq([...outside, ...slices[n].needs.map((k) => ids[k])]);
    // Not "intake": that list is rewritten from the description.
    return slices[n].needs.length ? { dependsOnItemIds: list, dependsOnSource: item.dependsOnSource && item.dependsOnSource !== "intake" ? item.dependsOnSource : "build" }
      : list.length ? { dependsOnItemIds: list, dependsOnSource: item.dependsOnSource || "build" } : {};
  };
  const place = (n) => {
    const paths = slices[n].paths.slice(0, MAX_PATHS);
    const queue = crossProjectQueue({ id: ids[n], projectId: item.projectId, createdAt: item.createdAt, paths }, backlog, { projects, files, exclude: [...ids, ...outside, ...(item.requiredByItemIds || [])], rules, now });
    return { queue, check: { key: checkKey({ projectId: item.projectId, title: n === 0 ? item.title : titles[n], desc: descs[n] }), state: "predicted", paths, split: [], at: now } };
  };
  const rest = slices.slice(1).map((_, k) => {
    const n = k + 1, { queue, check } = place(n);
    return {
      itemId: ids[n], title: titles[n],
      fields: {
        ...carriedFields(item, ["needsProductOwnerTest", "targetQuestionIds", "scheduledBuildAt", "scheduledBuildBy", "autoBuild"]),
        projectId: item.projectId, title: titles[n], desc: descs[n], status: "backlog", createdVia: SLICE_VIA,
        sliceGroup: group(n), ...waits(n), ...(queue ? { queuedAfter: queue } : {}), ownershipCheck: check,
        createdAt: stamp, updatedAt: stamp,
        notes: [{ author: "backlog-automation", text: `Slice ${n + 1} of ${of} of a larger ticket.\nNext: ${pipelineFiled.startsByItself(item) ? "they start by themselves" : "send any one of them to build; the others go with it"}.`, at: now }],
      },
    };
  });
  return { head: { desc: descs[0], sliceGroup: group(0), ...waits(0), ...place(0) }, rest, slices: ids.map((itemId, n) => ({ itemId, title: titles[n], paths: slices[n].paths, needs: slices[n].needs.map((k) => ids[k]) })) };
}

const sliceNote = (n, auto = false) => `Cut into ${n} slices that build at the same time, or in order where one needs another.\nNext: ${auto ? "they start by themselves" : "send any one to build; the others go with it"}.`;
const wholeNote = (why, auto = false) => `Kept as one ticket: ${why}.\nNext: ${auto ? "it starts by itself" : "send it to build"}.`;

// ── 5. At intake ────────────────────────────────────────────────────────────

// A weekly check or a blog run changes data or content, never code.
const changesCode = (item) => !(item && item.weeklyCheck);

// What the check was made on. The Dependencies line it adds itself, and the
// sections a build session fills in, are not part of it.
const checkKey = (item) => crypto.createHash("sha1").update(`${item.projectId || ""}\n${changeText(item).trim()}`).digest("hex").slice(0, 16);

// Before any build: once a session has started, what it changes is the
// backstop's to judge, not its description.
function needsOwnershipCheck(item) {
  if (!item || (item.status || "backlog") !== "backlog" || !item.projectId || !changesCode(item)) return false;
  if (item.patchReady || item.buildAttemptId || item.deployCommit || (item.lastFire && item.lastFire.status === "started")) return false;
  // Still raw text: the intake trigger structures it first, and that write comes back here.
  if ((!item.blocked || isIntakeFlag(item.blocked)) && applyIntake(item.desc).desc !== item.desc) return false;
  return !item.ownershipCheck || item.ownershipCheck.key !== checkKey(item);
}

const mateIds = (project, projects) => (project && project.releaseGroupId ? projects.filter((p) => p.releaseGroupId === project.releaseGroupId).map((p) => p.id) : []);

// Pure: what one ticket's check decides.
//   → { paths, state, parts: [{projectId, projectName, paths, itemId, title, fields}], refused: [entry], queue, slicing }
function planIntake(item, { projects = [], files = [], backlog = [], now = new Date(), stamp = now, rules = RECORD.rules } = {}) {
  const index = files && files.byName ? files : fileIndex(files);
  const live = projects.filter((p) => p && p.archived !== true);
  const project = live.find((p) => p.id === item.projectId) || null;
  const paths = predictPaths(item, { files: index, project, projects: live, rules });
  const mine = item.createdVia === SPLIT_VIA;
  // A part is never split again: it names the whole request, other projects' paths included.
  const { stray } = mine ? { stray: [] } : strayPaths(paths, project, live, { mates: mateIds(project, live), rules });
  const done = new Set(((item.ownershipCheck && item.ownershipCheck.split) || []).map((s) => s.projectId));
  const fresh = stray.filter((e) => !done.has(e.projectId));
  const takes = (e) => { const p = live.find((x) => x.id === e.projectId); return !!p && !p.finalised; };
  const parts = fresh.filter(takes).map((e) => {
    const itemId = partId(item.id, e.projectId);
    const queue = crossProjectQueue({ id: itemId, projectId: e.projectId, createdAt: null, paths: e.paths }, backlog, { projects: live, files: index, exclude: [item.id], anyProject: true, rules, now });
    const fields = partFields(item, project, e, { now, stamp });
    return { ...e, itemId, title: fields.title, queue, fields: { ...fields, ...(queue ? { queuedAfter: queue } : {}), ownershipCheck: { key: checkKey({ ...fields }), state: "predicted", paths: e.paths, split: [], at: now } } };
  });
  const gone = new Set(stray.flatMap((e) => e.paths));
  const own = mine && item.ownershipCheck ? item.ownershipCheck.paths || [] : paths.filter((p) => !gone.has(p));
  const related = [...parts.map((p) => p.itemId), ...((item.ownershipCheck && item.ownershipCheck.split) || []).map((s) => s.itemId), ...(item.dependsOnItemIds || []), ...(item.requiredByItemIds || [])];
  const queue = crossProjectQueue({ id: item.id, projectId: item.projectId, createdAt: item.createdAt, paths: own }, backlog, { projects: live, files: index, exclude: related, anyProject: mine, rules, now });
  // Split by owner, or cut into slices: never both, so no part of a ticket is split again.
  const slicing = planSlices(item, { project, projects: live, files: index, backlog, byOwner: stray.length > 0 || done.size > 0, now, stamp, rules });
  return { paths: own, state: paths.length ? "predicted" : "not-predicted", parts, refused: fresh.filter((e) => !takes(e)), queue, slicing };
}

function splitNote(parts, auto = false) {
  const names = clip(parts.map((p) => p.projectName).join(", "), 60);
  return `Split: ${names} own${parts.length === 1 ? "s" : ""} some of these files.\nNext: ${auto ? (parts.length === 1 ? "that part starts by itself" : "those parts start by themselves") : `send ${parts.length === 1 ? "that part" : "those parts"} to build`}; this ticket waits for ${parts.length === 1 ? "it" : "them"}.`;
}

// The file list the automation keeps for bare file names, read at most every ten minutes.
let filesCache = { at: 0, index: null };
async function indexFrom(db) {
  if (filesCache.index && Date.now() - filesCache.at < 10 * 60 * 1000) return filesCache.index;
  const snap = await db.collection("systemStatus").doc("ownership").get();
  filesCache = { at: Date.now(), index: fileIndex(snap.exists ? (snap.data() || {}).files : []) };
  return filesCache.index;
}

// Check one ticket and, where it crosses into another project's paths, split it.
// Called by the intake trigger on every way a ticket can arrive and, so an agent
// sees the result at once, by create_backlog_item. Running it twice, or both at
// once, files each part once: the part's id is fixed and the card is re-read and
// written in one transaction.
//   → null (nothing to check) | { state, paths, split, queuedAfter, slices, keptWhole }
async function runOwnershipIntake({ db, FieldValue, itemId, now = () => new Date(), files = null }) {
  const ref = db.collection("backlogItems").doc(itemId);
  const first = await ref.get();
  if (!first.exists || !needsOwnershipCheck(first.data())) return null;
  const rows = async (q) => { const s = await q.get(); const out = []; s.forEach((d) => out.push({ ...d.data(), id: d.id })); return out; };
  const [projects, backlog, index] = await Promise.all([
    rows(db.collection("projects")),
    rows(db.collection("backlogItems").where("status", "==", "backlog")),
    files ? fileIndex(files) : indexFrom(db).catch(() => fileIndex([])),
  ]);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !needsOwnershipCheck(snap.data())) return null;
    const item = { ...snap.data(), id: itemId };
    const at = now();
    const plan = planIntake(item, { projects, files: index, backlog, now: at, stamp: FieldValue.serverTimestamp() });
    const cutUp = plan.slicing && plan.slicing.head ? plan.slicing : null;
    const filed = [...plan.parts, ...(cutUp ? cutUp.rest : [])];
    const refs = filed.map((p) => db.collection("backlogItems").doc(p.itemId));
    const existing = [];
    for (const r of refs) existing.push(await tx.get(r));
    filed.forEach((p, n) => { if (!existing[n].exists) tx.set(refs[n], p.fields); });
    if (cutUp) return writeSlices(tx, { db, FieldValue, ref, item, cutUp, backlog, at });
    const before = (item.ownershipCheck && item.ownershipCheck.split) || [];
    const split = before.concat(plan.parts.map((p) => ({ projectId: p.projectId, projectName: p.projectName, itemId: p.itemId, title: p.title, paths: p.paths })));
    const upd = {
      ownershipCheck: { key: checkKey(item), state: plan.state, paths: plan.paths, split, ...(plan.refused.length ? { refused: plan.refused } : {}), at },
    };
    const whole = plan.slicing && plan.slicing.whole;
    const wasWhole = item.ownershipCheck && item.ownershipCheck.whole;
    if (whole) upd.ownershipCheck.whole = whole;
    // An unstarted queue mark of this check's own is replaced; one a click set stays.
    const q = item.queuedAfter;
    if (plan.queue && (!q || (q.crossProject && !q.requested))) upd.queuedAfter = plan.queue;
    else if (!plan.queue && q && q.crossProject && !q.requested) upd.queuedAfter = null;
    if (plan.parts.length) {
      upd.dependsOnItemIds = uniq([...(item.dependsOnItemIds || []), ...plan.parts.map((p) => p.itemId)]);
      // Not "intake": that list is rewritten from the description, and this must outlive an edit.
      upd.dependsOnSource = item.dependsOnSource && item.dependsOnSource !== "intake" ? item.dependsOnSource : "build";
      upd.desc = withDependencyLines(item.desc, plan.parts);
      upd.updatedAt = FieldValue.serverTimestamp();
    }
    const auto = pipelineFiled.startsByItself(item);
    const notes = [plan.parts.length ? splitNote(plan.parts, auto) : "", whole && whole !== wasWhole && !plan.parts.length ? wholeNote(whole, auto) : ""].filter(Boolean);
    if (notes.length) upd.notes = FieldValue.arrayUnion(...notes.map((text) => ({ author: "backlog-automation", text, at })));
    tx.update(ref, upd);
    return { state: plan.state, paths: plan.paths, split, queuedAfter: "queuedAfter" in upd ? upd.queuedAfter : q || null, slices: [], keptWhole: whole || null };
  });
}

// The original as the first slice. Its text as it was filed goes to its history, and a
// ticket that was waiting for it waits for every slice.
function writeSlices(tx, { db, FieldValue, ref, item, cutUp, backlog, at }) {
  const { desc, sliceGroup, dependsOnItemIds, dependsOnSource, queue, check } = cutUp.head;
  const q = item.queuedAfter;
  const queuedAfter = queue || (q && !q.crossProject ? q : null);
  tx.set(ref.collection("contextHistory").doc("original-request"), { at, author: "backlog-automation", kind: "note", text: `The request as it was filed, before it was cut into ${sliceGroup.of} slices:\n\n${item.title || ""}\n\n${item.desc}` });
  tx.update(ref, {
    desc, sliceGroup, ownershipCheck: check, queuedAfter, ...(dependsOnItemIds ? { dependsOnItemIds, dependsOnSource } : {}),
    notes: FieldValue.arrayUnion({ author: "backlog-automation", text: sliceNote(sliceGroup.of, pipelineFiled.startsByItself(item)), at }), updatedAt: FieldValue.serverTimestamp(),
  });
  for (const w of backlog) {
    if (!(w.dependsOnItemIds || []).includes(item.id) || sliceGroup.itemIds.includes(w.id)) continue;
    tx.update(db.collection("backlogItems").doc(w.id), { dependsOnItemIds: uniq([...w.dependsOnItemIds, ...sliceGroup.itemIds]).slice(0, buildOrder.MAX_DEPENDENCIES) });
  }
  return { state: check.state, paths: check.paths, split: [], queuedAfter, slices: cutUp.slices, keptWhole: null };
}

// ── 6. The build backstop ───────────────────────────────────────────────────

// The ticket for one owner's part of a stopped build. `round` counts the stops,
// so a rebuild that strays again files a new one.
function strayTicket(item, project, entry, { round = 1, baseSha = null, now = new Date() } = {}) {
  const itemId = partId(item.id, entry.projectId, `build-${round}`);
  const fields = partFields(item, project, entry, { now, built: { itemId, baseSha } });
  return { ...entry, itemId, title: fields.title, fields: { ...fields, ownershipCheck: { key: checkKey(fields), state: "built", paths: entry.paths, split: [], at: now } } };
}

function strayNote(parts, auto = false) {
  const one = parts.length === 1;
  return `Not built: it changes files ${clip(parts.map((p) => p.projectName).join(", "), 42)} own${one ? "s" : ""}, now on a ticket there.\nNext: ${auto ? `${one ? "that part starts" : "those parts start"} by ${one ? "itself" : "themselves"}.` : `${one ? "that part waits in Backlog there; send it" : "those parts wait in Backlog there; send them"} to build.`}`;
}

// The third time (or when the owner cannot take a ticket) a person decides.
function strayDecision(entries, why, nowIso) {
  return {
    reason: "needs-decision",
    note: `${why} The files: ${entries.map((e) => `${listPaths(e.paths, 6)} (${e.projectName})`).join("; ")}. Should these paths be shared with this project (add it under "shared" in .github/CODEOWNERS), or should the ticket move to the owning project? Answer on the card (Answer button)`,
    setBy: "ownership", setAt: nowIso,
  };
}

module.exports = {
  RECORD, VERSION_JS, CODEOWNERS_PATH, GENERATED_FILES, RECORD_FILES, isRecordFile, SPLIT_VIA, SLICE_VIA, OWNED_PATHS_MAX, MAX_STRAY_ROUNDS,
  ruleMatches, ruleFor, inRecord, sharedWith, ownedPathsOf, ownedPathsForBoard, ownerOf, isTestPath, strayPaths,
  changeText, fileIndex, predictPaths, pathsOverlap, overlapOf, crossProjectQueue, nextInLine, placeInLine, nextInLineFrom,
  partId, partDesc, partFields, withDependencyLines, checkKey, needsOwnershipCheck, planIntake, planSlices, splitNote, sliceNote, wholeNote, runOwnershipIntake,
  strayTicket, strayNote, strayDecision, mateIds,
};
