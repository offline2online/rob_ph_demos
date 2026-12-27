// Release audit view logic — pure, so it is unit-tested without a browser
// (test/release-audit.test.mjs). The audit writes a live release's help
// articles once its documentation is approved (functions/release-help.js):
//   - an article with pendingRevision.sourceReleaseId === releaseId, !isNew  → "update"
//   - the same with isNew (a draft article the Routine created)              → "new"
//   - an article with retireProposal.sourceReleaseId === releaseId           → "retire"
// functions/release-audit.js carries the matching log-entry shape.

export const AUDIT_KIND_LABELS = { update: "Proposed updates", new: "New articles", retire: "Articles to retire" };
export const AUDIT_LOG_LABELS = {
  "audit-requested": "Audit requested",
  "audit-started": "Audit started",
  "audit-finished": "Audit finished",
  "audit-failed": "Audit failed",
  approved: "Approved",
  rejected: "Rejected",
  edited: "Edited",
  "retire-approved": "Retirement approved",
  "retire-rejected": "Retirement rejected",
  "went-live": "Went live",
  "on-website": "On the website",
};

// -> [{kind, article, state, reason}] ordered update, new, retire then title.
// state: "awaiting-review" | "approved" (a retirement can also be "rejected",
// which drops out of the batch — a rejection is only kept in the log).
export function classifyAudit(articles, releaseId) {
  const rows = [];
  for (const a of articles || []) {
    if (!a) continue;
    const rev = a.pendingRevision;
    if (rev && rev.sourceReleaseId === releaseId) {
      rows.push({ kind: rev.isNew ? "new" : "update", article: a, state: rev.reviewStatus === "approved" ? "approved" : "awaiting-review", reason: rev.reason || "" });
    }
    const ret = a.retireProposal;
    if (ret && ret.sourceReleaseId === releaseId && ret.reviewStatus !== "rejected") {
      rows.push({ kind: "retire", article: a, state: ret.reviewStatus === "approved" ? "approved" : "awaiting-review", reason: ret.reason || "" });
    }
  }
  const order = { update: 0, new: 1, retire: 2 };
  return rows.sort((x, y) => order[x.kind] - order[y.kind] || String(x.article.title || "").localeCompare(String(y.article.title || "")));
}

export function auditCounts(rows) {
  const c = { update: 0, new: 0, retire: 0, awaiting: 0 };
  for (const r of rows) { c[r.kind] += 1; if (r.state === "awaiting-review") c.awaiting += 1; }
  return c;
}

// A log entry's time as a sortable ms value; tolerant of ISO strings,
// Firestore timestamps and Dates.
export function logTimeMs(e) {
  const v = e && e.at;
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const ms = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(ms) ? ms : 0;
}

export function sortedLog(audit) {
  return (audit && Array.isArray(audit.log) ? audit.log.slice() : []).sort((a, b) => logTimeMs(a) - logTimeMs(b));
}

// The log line the console appends when a reviewer acts. Mirrors
// functions/release-audit.js auditLogEntry (same fields).
export function reviewLogEntry({ type, by, articleId, title, note, at }) {
  return { type, by: by || "editor", articleId: articleId || null, title: title ? String(title).slice(0, 200) : null, note: note ? String(note).slice(0, 500) : null, at: at || new Date().toISOString() };
}

// ── Where a release's help articles stand (releases/{id}.helpArticles) ────
export const HELP_LABELS = { writing: "Being written", failed: "Not written", "awaiting-approval": "Waiting for approval", publishing: "Being published", published: "Waiting for the website", "on-website": "On the website" };
// The Releases list's cell: "" when nothing is due yet.
export function helpLabel(release) {
  const r = release || {}, g = r.goLive && r.goLive.status, h = r.helpArticles && r.helpArticles.status;
  if (r.status !== "live") return "";
  if (g && g !== "approved") return "Waiting for the documentation";
  return HELP_LABELS[h] || "";
}

// The five steps from Go live to the website, for the release's own page.
// -> [{key, label, state: done | now | failed | waiting | none, note}]
export function releaseStages(release, audit) {
  const r = release || {}, g = r.goLive || {}, live = r.status === "live";
  const none = live && !g.status, docsDone = none || g.status === "approved";
  const a = docsDone && audit ? audit : {}, s = a.status, written = ["awaiting-approval", "publishing", "published"].includes(s);
  const step = (key, label, state, note = "") => ({ key, label, state, note });
  return [
    step("live", "Live", live ? "done" : "waiting", live ? "" : "Go live starts everything below"),
    none ? step("docs-written", "Documentation written", "none", "This release has none")
      : step("docs-written", "Documentation written", ["awaiting-approval", "approved"].includes(g.status) ? "done" : g.status === "failed" ? "failed" : g.status ? "now" : "waiting", g.status === "failed" ? g.error || "" : g.status === "writing" ? "Being written" : ""),
    none ? step("docs-approved", "Documentation approved", "none")
      : step("docs-approved", "Documentation approved", g.status === "approved" ? "done" : g.status === "awaiting-approval" ? "now" : "waiting", g.status === "awaiting-approval" ? "Waiting for the account owner" : ""),
    step("help-written", "Help articles written", written ? "done" : s === "failed" ? "failed" : s ? "now" : "waiting",
      s === "failed" ? a.errorMessage || "" : s && !written ? "Being written" : s ? "" : !live ? "" : docsDone ? "Not started" : "Waiting for the documentation"),
    step("on-website", "Help articles on the website", a.websiteAt ? "done" : written ? "now" : "waiting",
      a.websiteAt || !written ? "" : s === "awaiting-approval" ? "Waiting for the account owner" : s === "publishing" ? "Being published" : "Waiting for the website to show them"),
  ];
}

const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const STAGE_ICONS = { done: "check_circle", now: "schedule", failed: "error", waiting: "radio_button_unchecked", none: "remove" };
const STAGE_WORDS = { done: "Done", now: "In progress", failed: "Failed", waiting: "Not yet", none: "Not needed" };
export function stagesHTML(stages) {
  return `<ol class="ra-stages">${stages.map((s) => `<li class="ra-stage is-${s.state}" data-stage="${s.key}"><span class="material-symbols-outlined" aria-hidden="true">${STAGE_ICONS[s.state]}</span><span><span class="ra-stage-name">${esc(s.label)}</span><span class="visually-hidden"> (${STAGE_WORDS[s.state]})</span>${s.note ? `<span class="ra-note">${esc(s.note)}</span>` : ""}</span></li>`).join("")}</ol>`;
}

// The version of a proposal on screen (functions/release-help.js stampOf): the
// approval sends it, so one edited since is not approved unseen.
export function seenStamps(audit, articles) {
  const byId = new Map((articles || []).map((a) => [a.id, a]));
  return Object.fromEntries(((audit && audit.articles) || []).map((i) => {
    const a = byId.get(i.id) || {}, p = (i.kind === "retire" ? a.retireProposal : a.pendingRevision) || {};
    return [i.id, p.editedAt || p.proposedAt || ""];
  }));
}

const OUTCOME_LABELS = { new: "New article", update: "Changed article", existing: "Already covered", "not-covered": "Not covered" };
export function coverageHTML(audit, articles) {
  const rows = (audit && audit.coverage) || [];
  if (!rows.length) return "";
  const byId = new Map((articles || []).map((a) => [a.id, a])), listed = new Map(((audit && audit.articles) || []).map((i) => [i.id, i.title]));
  const title = (id) => listed.get(id) || (byId.get(id) || {}).title || id;
  return `<h3>What this release covers (${rows.length})</h3><div class="ra-scroll"><table class="ra-log-table"><thead><tr><th>Capability</th><th>Outcome</th><th>Article or reason</th></tr></thead><tbody>${rows.map((c) =>
    `<tr><td>${esc(c.capability)}</td><td>${esc(OUTCOME_LABELS[c.outcome] || c.outcome)}</td><td>${esc(c.outcome === "not-covered" ? c.reason : (c.articleIds || []).map(title).join(", "))}</td></tr>`).join("")}</tbody></table></div>`;
}

const QUESTION_STATES = { added: "In the Answer Engine", waiting: "Waiting in the Answer Engine", "not-added": "Not added" };
export function questionsHTML(audit) {
  const a = audit || {}, asked = a.status === "awaiting-approval" || a.status === "publishing" || a.status === "published" ? a.questions || [] : [], left = asked.length || a.status !== "running" ? a.questionsLeftOut || [] : [];
  const row = (q) => `<div class="ra-row"><strong>${esc(q.question)}</strong><span class="badge ${q.state === "added" ? "badge-status-published" : "badge-status-draft"}">${esc(QUESTION_STATES[q.state] || (q.kind === "change" ? "Changed question" : "New question"))}</span>${(q.holds || []).map((h) => `<span class="badge badge-needs-review">${esc(h)}</span>`).join("")}
    ${q.was && q.was.answer !== q.answer ? `<div class="ra-note">Now: ${esc(q.was.answer)}</div>` : ""}<div class="ra-answer">${esc(q.answer)}</div>
    <div class="ra-note">Page: ${esc(q.ownerPath)}${(q.holds || []).length && q.check ? ` · ${esc(q.check.reason)}` : ""}${q.note ? ` · ${esc(q.note)}` : ""}</div></div>`;
  return (asked.length ? `<h3>Questions for the Answer Engine (${asked.length})</h3>${asked.map(row).join("")}` : "")
    + (left.length ? `<details><summary>Questions left out (${left.length})</summary><ul>${left.map((q) => `<li>${esc(q.question)}: ${esc(q.reason)}</li>`).join("")}</ul></details>` : "");
}

// The one Approve for the lot. `count`: the articles still proposed.
export function approveBarHTML(audit, count, owner) {
  if (!audit || audit.status !== "awaiting-approval") return "";
  if (!owner) return '<p class="ra-note" role="status">Only the account owner approves this, all at once. Nothing on the website changes before that.</p>';
  return '<div class="ra-approve-bar"><button type="button" class="btn-primary" id="ra-approve-all"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><span>Approve all</span></button><span class="ra-note">'
    + `${esc(approveText(audit, count))} go on the website together.</span></div>`;
}
export function approveText(audit, count) {
  const q = (audit.questions || []).length, n = (c, w) => `${c} ${w}${c === 1 ? "" : "s"}`;
  return n(count, "article change") + (q ? ` and ${n(q, "question")}` : "");
}
