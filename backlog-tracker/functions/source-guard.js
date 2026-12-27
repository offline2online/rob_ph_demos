"use strict";
// Internal content stays internal (ticket EW55WT89EMmXn8Bzf0Az; REQUIREMENTS.md → "Release
// go-live and Complete project"). Content whose source is an Internal operations project, or
// a project with no type, never becomes a Help Centre article or draft, never enters the
// Answer Engine and never reaches the website, llms.txt, the public help search or the
// public MCP server. One definition, used by:
//   - the MCP tools that write help articles and Answer Engine entries (refused),
//   - promoteFaqRevisionIfReady in index.js (an approved revision is not published),
//   - the live feed and public search (help-search.js) and the hourly export
//     (scripts/faq-export.js), which every public surface reads (left out),
//   - scanArticles, the check that reports what is already published.
// firestore.rules refuses the project link in a browser's or a session's own write.
//
// "Source" is read three ways: a project the content names (projectId, sourceProjectId), a
// link to an internal document or project in the console or its files in the repository, and
// text copied from an Internal operations page (runs of SHINGLE words). PH Website is an
// internal project: its project documentation is covered, the website pages are not.
const { ownedPathsOf } = require("./ownership");
const goLive = require("./go-live-core");

const SHINGLE = 10;  // words in a run
const COPIED = 3;    // runs in common before text counts as copied
const str = (v) => (typeof v === "string" ? v : "");

const plain = (html) => str(html).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"');
const wordsOf = (t) => plain(t).toLowerCase().match(/[a-z0-9]+/g) || [];
function shingles(t) {
  const w = wordsOf(t), out = new Set();
  for (let i = 0; i + SHINGLE <= w.length; i++) out.add(w.slice(i, i + SHINGLE).join(" "));
  return out;
}

// projects: [{id, name, type, ownedPaths, repoFolder}]; docs: the documents of the
// Internal operations area [{id, title, bodyMd}].
function makeContext(projects, docs = []) {
  return { projects: new Map((projects || []).map((p) => [p.id, p])), docs: (docs || []).map((d) => ({ id: d.id, title: str(d.title), runs: shingles(d.bodyMd) })) };
}

// Why a project may not be a source ("" when it may).
function projectReason(ctx, id) {
  if (!id) return "";
  const p = ctx.projects.get(id);
  if (!p) return `its source project (${id}) does not exist, so its type is not known`;
  const type = goLive.projectTypeOf(p);
  if (type === goLive.AREA_PLATFORM) return "";
  return type ? `its source is "${p.name || id}", an Internal operations project` : `its source is "${p.name || id}", a project with no type`;
}

// A link to something internal: a console page of an internal project or document, or a file
// an internal project owns in the repository.
const CONSOLE = /https?:\/\/backlog-tracker-e4ed2\.(?:web\.app|firebaseapp\.com)\/?#(docs|doc|project)\/([A-Za-z0-9_%-]+)/g;
const REPO = /https?:\/\/(?:github\.com\/offline2online\/rob_ph_demos\/(?:blob|tree|raw)|raw\.githubusercontent\.com\/offline2online\/rob_ph_demos)\/[^/\s"'<>]+\/([^\s"'<>)#?]+)/g;
function linkReason(ctx, text) {
  const t = str(text);
  for (const m of t.matchAll(CONSOLE)) {
    let id = m[2];
    try { id = decodeURIComponent(id); } catch { /* as written */ }
    if (m[1] === "doc") {
      const d = ctx.docs.find((x) => x.id === id);
      if (d) return `it links to the internal document "${d.title}"`;
    } else if (projectReason(ctx, id)) return `it links to an internal project page (${projectReason(ctx, id)})`;
  }
  for (const m of t.matchAll(REPO)) {
    for (const p of ctx.projects.values()) {
      if (goLive.projectTypeOf(p) === goLive.AREA_PLATFORM) continue;
      if (ownedPathsOf(p).some((o) => o && m[1].startsWith(o))) return `it links to a file of "${p.name || p.id}", which is not a Platform project`;
    }
  }
  return "";
}
function copyReason(ctx, text) {
  if (!ctx.docs.length) return "";
  const mine = shingles(text);
  if (!mine.size) return "";
  for (const d of ctx.docs) {
    let n = 0;
    for (const s of mine) if (d.runs.has(s) && ++n >= COPIED) return `its text is copied from the internal document "${d.title}"`;
  }
  return "";
}
const textReason = (ctx, text) => linkReason(ctx, text) || copyReason(ctx, text);

const articleText = (a) => [a.title, a.summary, a.directAnswer, a.bodyMd].map(str).join("\n");
// Why this help article may not exist or be published ("" when it may). `pending`: its
// proposed revision counts too.
function articleReason(ctx, a, { pending = false } = {}) {
  const rev = pending && a && a.pendingRevision && typeof a.pendingRevision === "object" ? a.pendingRevision : null;
  return projectReason(ctx, str(a && a.projectId)) || projectReason(ctx, str(a && a.sourceProjectId)) || textReason(ctx, articleText(a || {}))
    || (rev ? projectReason(ctx, str(rev.sourceProjectId)) || textReason(ctx, articleText(rev)) : "");
}
// The same for an Answer Engine entry.
function questionReason(ctx, q) {
  return projectReason(ctx, str(q && q.sourceProjectId))
    || textReason(ctx, [q && q.question, q && q.answer, ...((q && Array.isArray(q.sources) && q.sources) || []).map((s) => s && s.url)].map(str).join("\n"));
}
const refusal = (what, reason) => `${what} is refused: ${reason}. Internal operations content never goes to the Help Centre, the Answer Engine or the website.`;

// ── The check over what is published ──────────────────────────────────────
// Reports, never changes: everything the block above would refuse, and every article that
// names an internal project or links to the members-only console.
function scanArticles(articles, ctx) {
  const names = [...ctx.projects.values()].filter((p) => goLive.projectTypeOf(p) !== goLive.AREA_PLATFORM && p.id !== "general")
    .map((p) => str(p.name)).filter((n) => n.split(/\s+/).length > 1).concat("PH Agent Console");
  const out = [];
  for (const a of articles || []) {
    if (!a || (a.status && a.status !== "published")) continue;
    const text = plain(articleText(a));
    const name = names.find((n) => text.includes(n));
    const reason = articleReason(ctx, a)
      || (/backlog-tracker-e4ed2\./.test(articleText(a)) ? "it links to the members-only console" : "")
      || (name ? `it names "${name}"` : "");
    if (reason) out.push({ id: a.id, title: str(a.title), reason });
  }
  return out;
}

const rows = (snap) => { const out = []; snap.forEach((d) => out.push({ ...(d.data() || {}), id: d.id })); return out; };
async function loadContext(db) {
  const [projects, docs] = await Promise.all([
    db.collection("projects").get(),
    db.collection("docArticles").where("area", "==", goLive.AREA_INTERNAL).get(),
  ]);
  return makeContext(rows(projects), rows(docs));
}

const SCAN_DOC = ["systemStatus", "helpInternalScan"];
const SCAN_EVERY_MS = 24 * 3600 * 1000;
async function runScan(db, by) {
  const [ctx, snap] = await Promise.all([loadContext(db), db.collection("faqArticles").where("status", "==", "published").get()]);
  const articles = rows(snap), found = scanArticles(articles, ctx);
  const out = { at: new Date(), by: by || "daily", checked: articles.length, found: found.slice(0, 200) };
  await db.collection(SCAN_DOC[0]).doc(SCAN_DOC[1]).set(out);
  return out;
}
async function runScanIfDue(db, now = Date.now()) {
  const snap = await db.collection(SCAN_DOC[0]).doc(SCAN_DOC[1]).get();
  const at = snap.exists ? (snap.data() || {}).at : null;
  const ms = at && typeof at.toMillis === "function" ? at.toMillis() : at instanceof Date ? at.getTime() : 0;
  return now - ms < SCAN_EVERY_MS ? { skipped: true } : runScan(db, "daily");
}

module.exports = { SHINGLE, COPIED, plain, makeContext, projectReason, textReason, articleReason, questionReason, refusal, scanArticles, loadContext, runScan, runScanIfDue, SCAN_DOC };
