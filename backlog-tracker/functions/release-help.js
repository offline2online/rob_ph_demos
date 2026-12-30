"use strict";
// The help articles and FAQs of a release, the second step of Go live (ticket utUAn04ZSJHo6R21wLWn;
// REQUIREMENTS.md → "Release audit"). Starts once the release's documentation set is approved.
//
//   POST /mcp/go-live/help-start     an admin starts it by hand, or again
//   POST /mcp/go-live/help-approve   the account owner: everything goes live together
//   onDocsApproved   goLiveRuns/release-<id> became approved: the audit starts by itself
//   onAuditWritten   releaseAudits/{releaseId}: "requested" starts the writing session (the Routine,
//                    ROUTINE_INSTRUCTIONS.md → "The 'Release Audit' flow"), "written" checks what it
//                    proposed and raises the one approval ticket, "publishing" publishes
//   sweep            from the pipeline's own write every few minutes: picks up whatever stopped, and
//                    asks the website whether it has the articles yet
//
// releaseAudits/{releaseId}, one per release for good, written by this file (the session reports on
// its own running attempt, a member adds log lines; firestore.rules):
//   status   requested -> running -> written -> awaiting-approval -> publishing -> published, or failed
//   attempt, docsAttempt (the approved documentation set it was written from; "" when there is none)
//   coverage [{capability, pages: [documentation page keys], outcome, articleIds, reason}]
//   articles [{id, kind: new | update | retire, title, stamp, state, note}]
//   questions [{…, kind: new | change, holds, state, note}], questionsLeftOut [{question, reason}]
// Until the approval the articles are proposals on faqArticles (pendingRevision, retireProposal) and
// the questions are only in this record, so nothing can reach the website. releases/{id}.helpArticles
// mirrors where it stands for the Releases page.
const { FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");
const logger = require("firebase-functions/logger");
const core = require("./go-live-core");
const goLive = require("./go-live");
const guard = require("./source-guard");
const feed = require("./faq-feed");
const bank = require("./site-questions");
const bankCore = require("./site-questions-core");
const ownerTicket = require("./owner-ticket");
const { isOpusModelId, isFableModelId } = require("./model-suggest");
const { auditLogEntry, buildAuditRequestText, promotedFields } = require("./release-audit");
const { inRange } = require("./help-search");
const { str, rows, millis, esc, ORIGIN, SILENT_MS, CHECK_STUCK_MS } = goLive;

const AUDITS = "releaseAudits";
const ACTOR = "release-audit";
const BUSY = ["requested", "running", "written"];
const SUPPORT_URL = (id) => `https://personalisationhub.com/support-centre/article.html?id=${encodeURIComponent(id)}`;
const PUBLISHED_URL = "https://personalisationhub.com/wp-json/ph-help/v1/published";
const BATCH = 10;                      // articles published per transaction (each up to about 200 KB)
const LEASE_MS = 10 * 60 * 1000;       // one publisher at a time; longer than the trigger may run
const MAX_ITEMS = 200, MAX_QUESTIONS = 60, MAX_TRIES = 3;
const MIN_TEXT = 200;
const SEO_MAX = { seoTitle: 60, metaDescription: 155, directAnswer: 300 };

const auditRef = (db, id) => db.collection(AUDITS).doc(id);
const releaseRef = (db, id) => db.collection("releases").doc(id);
const articleRef = (db, id) => db.collection("faqArticles").doc(id);
const list = (v) => (Array.isArray(v) ? v : []);
const line = (type, more = {}) => FieldValue.arrayUnion(auditLogEntry({ type, ...more, at: new Date().toISOString() }));
const n = (count, w, many = `${w}s`) => `${count} ${count === 1 ? w : many}`;
const isMap = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const topModel = (id) => isOpusModelId(id) || isFableModelId(id);
// The version of a proposal a person was shown: an edit since then changes it.
const stampOf = (p) => str(p.editedAt) || str(p.proposedAt);
const mirror = (tx, db, id, status, more = {}) => tx.update(releaseRef(db, id), { helpArticles: { status, at: new Date(), ...more } });

// ── Start ────────────────────────────────────────────────────────────────
// Why it cannot start ("" when it can). `docs`: the release's documentation run, or null.
function startRefusal(release, docs, audit) {
  if (release.status !== "live") return "This release is not live yet. Help articles are written after Go live.";
  if (docs && docs.status !== "approved") {
    return docs.status === "awaiting-approval" ? "The documentation waits for approval. The help articles start by themselves once it is approved."
      : docs.status === "failed" ? "The documentation could not be written. Retry it on the Releases page first."
        : "The documentation is being written. The help articles start by themselves once it is approved.";
  }
  if (audit && audit.status === "publishing") return "The approved articles are being published now.";
  return "";
}

// `hand`: an admin asked. By itself it starts once per approved documentation set, and a newer set
// takes over from a session still writing from the older one.
async function request(db, releaseId, by, { hand = false } = {}) {
  const [releaseSnap, projectSnap] = await Promise.all([releaseRef(db, releaseId).get(), db.collection("projects").get()]);
  if (!releaseSnap.exists) return { error: "That release no longer exists." };
  const attempt = crypto.randomBytes(6).toString("hex");
  return db.runTransaction(async (tx) => {
    const [relSnap, docsSnap, snap] = [await tx.get(releaseRef(db, releaseId)), await tx.get(db.collection(goLive.RUNS).doc(core.runIdFor("release", releaseId))), await tx.get(auditRef(db, releaseId))];
    const release = relSnap.data() || {}, docs = docsSnap.exists ? docsSnap.data() : null, had = snap.exists ? snap.data() : {};
    const refusal = startRefusal(release, docs, had);
    if (refusal) return { error: refusal };
    const docsAttempt = docs ? docs.attempt : "";
    if (hand ? BUSY.includes(had.status) : had.docsAttempt === docsAttempt) return { error: hand ? "The help articles are being written now." : "Already started for this documentation." };
    // Platform projects only, as they are now, whatever the release or the set lists.
    const projects = rows(projectSnap).filter((p) => core.projectTypeOf(p) === core.AREA_PLATFORM && core.projectState(p) !== "archived"
      && (docs ? list(docs.projectIds).includes(p.id) : p.releaseId === releaseId));
    if (!projects.length) return { error: "No Platform project is in this release, so there is nothing to write help articles from." };
    const now = new Date();
    tx.set(auditRef(db, releaseId), {
      releaseId, releaseName: str(release.name), releaseVersion: release.version || null, status: "requested", attempt, docsAttempt,
      requestedAt: now, requestedByEmail: by || null, heartbeatAt: now, updatedAt: now, projectIds: projects.map((p) => p.id),
      checkedArticleCount: 0, checked: [], coverage: [], articles: [], questions: [], questionsLeftOut: [], notes: [], check: null, summary: "",
      errorMessage: null, sessionUrl: null, approvedAt: null, approvedByEmail: null, websiteAt: null, websiteWaiting: [], tries: 0, leaseUntil: 0,
      kanbanKey: had.kanbanKey || null,
      log: [...list(had.log), auditLogEntry({ type: "audit-requested", by: by || "system", note: `${docs ? "Documentation approved" : "No documentation set: from the projects' own records"}; ${n(projects.length, "project")} in scope${hand ? "; started by hand" : ""}.`, at: now.toISOString() })],
    });
    mirror(tx, db, releaseId, "writing");
    return { started: true };
  });
}

// Claims a requested audit and fires its session. `h`: {fire(text, email) -> {sessionUrl, fireError},
// searchGaps() -> [{query, count}], skills() -> the bound skills block, fetch}.
async function fireAudit(db, releaseId, h) {
  const audit = await db.runTransaction(async (tx) => {
    const snap = await tx.get(auditRef(db, releaseId)), a = snap.exists ? snap.data() : null;
    if (!a || a.status !== "requested") return null;
    tx.update(auditRef(db, releaseId), { status: "running", heartbeatAt: new Date(), updatedAt: new Date() });
    return a;
  });
  if (!audit) return { skipped: true };
  let out;
  try {
    const runId = core.runIdFor("release", releaseId);
    const [release, docs, projects] = await Promise.all([releaseRef(db, releaseId).get(), db.collection(goLive.RUNS).doc(runId).get(), Promise.all(audit.projectIds.map((id) => db.collection("projects").doc(id).get()))]);
    let searchGaps = [];
    try { searchGaps = h.searchGaps ? await h.searchGaps() : []; } catch (e) { logger.warn("help search gaps unreadable", { error: String(e) }); }
    const skills = h.skills ? await h.skills() : "";
    out = await h.fire(skills + buildAuditRequestText({
      releaseId, release: release.data(), attempt: audit.attempt, requestedByEmail: audit.requestedByEmail, searchGaps,
      projects: projects.filter((p) => p.exists).map((p) => ({ ...p.data(), id: p.id })),
      pages: audit.docsAttempt && docs.exists ? list(docs.data().pages) : null,
    }), audit.requestedByEmail);
  } catch (err) { out = { fireError: String((err && err.message) || err) }; }
  if (out.fireError) return fail(db, releaseId, audit.attempt, `The writing session could not start: ${out.fireError}`);
  await auditRef(db, releaseId).update({ sessionUrl: out.sessionUrl || null, updatedAt: new Date(), log: line("audit-started", { note: out.sessionUrl || null }) });
  return { fired: true };
}

async function fail(db, releaseId, attempt, reason) {
  const message = str(reason).trim().slice(0, 1000) || "The help articles could not be written.";
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(auditRef(db, releaseId)), a = snap.exists ? snap.data() : null;
    if (!a || a.attempt !== attempt || ![...BUSY, "failed"].includes(a.status)) return { skipped: true };
    tx.update(auditRef(db, releaseId), { status: "failed", errorMessage: message, updatedAt: new Date(), log: line("audit-failed", { note: message }) });
    mirror(tx, db, releaseId, "failed", { error: message.slice(0, 500) });
    return { failed: message };
  });
}

// ── What the session proposed ────────────────────────────────────────────
// The release's proposals as they are now: [{id, kind, article, proposal}].
async function proposals(db, releaseId) {
  const [revs, rets] = await Promise.all([
    db.collection("faqArticles").where("pendingRevision.sourceReleaseId", "==", releaseId).get(),
    db.collection("faqArticles").where("retireProposal.sourceReleaseId", "==", releaseId).get(),
  ]);
  return [
    ...rows(revs).filter((a) => a.pendingRevision.reviewStatus === "awaiting-review").map((a) => ({ id: a.id, kind: a.pendingRevision.isNew ? "new" : "update", article: a, proposal: a.pendingRevision })),
    ...rows(rets).filter((a) => a.retireProposal.reviewStatus === "awaiting-review").map((a) => ({ id: a.id, kind: "retire", article: a, proposal: a.retireProposal })),
  ];
}

const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+|\+\d[\d ()-]{8,}\d/g;
const OURS = /@(?:personalisationhub|yourdomain)\.com$/i;
// Secrets, account ids and personal data. The public support address, and one the live article
// already shows, are not new.
function secretIn(text, live) {
  const known = new Set((live.match(ADDRESS) || []));
  return goLive.contentProblem([text.replace(ADDRESS, (m) => (OURS.test(m) || known.has(m) ? "" : m))]);
}
// What a help article never shows: links to where we work, ticket numbers, a note to ourselves.
const INTERNAL = [
  ["a link to the console or the repository", /backlog-tracker-e4ed2\b|(?:github|raw\.githubusercontent)\.com\/offline2online/i],
  ["a ticket number", /\bPH-\d+\b/],
  ["an unfinished note", /TODO\s*\(verify\)/i],
];

// Every reason this proposal is not accepted. `ctx` is source-guard.js's.
function itemProblems({ kind, article: a, proposal: p }, ctx) {
  const out = [], name = `"${str(p.title) || str(a.title) || a.id}"`, draft = a.status === "draft";
  if (kind === "retire") return [...(draft ? [`${name} is proposed for retiring but is not on the website.`] : []), ...(str(p.reason).trim() ? [] : [`${name} has no reason for retiring it.`])];
  if (kind === "new" && !draft) out.push(`${name} is marked new but is already published.`);
  if (kind === "update" && draft) out.push(`${name} is a draft: propose it as new (isNew).`);
  const now = { ...a, ...p, projectId: a.projectId, id: a.id }, body = str(now.bodyMd);
  const missing = ["title", "summary", "seoTitle", "metaDescription", "directAnswer"].filter((k) => !str(now[k]).trim());
  if (!list(now.questionVariants).length) missing.push("questionVariants");
  if (!["guide", "faq", "reference"].includes(now.articleType)) missing.push("articleType");
  if (!["faq", "how-to", "reference", "explanation"].includes(now.docType)) missing.push("docType");
  if (missing.length) out.push(`${name} has no ${missing.join(", ")}.`);
  for (const [k, max] of Object.entries(SEO_MAX)) if (str(now[k]).length > max) out.push(`${name}: ${k} is longer than ${max} characters.`);
  if (guard.plain(body).replace(/\s+/g, " ").trim().length < MIN_TEXT) out.push(`${name} has almost no text.`);
  if (/<(?:script|iframe|h1)\b/i.test(body)) out.push(`${name} has markup an article may not have (script, iframe or h1).`);
  if (now.docType === "how-to" && !/<ol\b/i.test(body)) out.push(`${name} is a how-to with no numbered steps.`);
  const text = [now.title, now.summary, now.seoTitle, now.metaDescription, now.directAnswer, ...list(now.questionVariants), body].map(str).join("\n");
  const secret = secretIn(text, draft ? "" : [a.title, a.summary, a.bodyMd].map(str).join("\n"));
  if (secret) out.push(`${name} contains ${secret}.`);
  for (const [what, re] of INTERNAL) if (re.test(text)) out.push(`${name} contains ${what}.`);
  const why = guard.articleReason(ctx, a, { pending: true }) || (guard.scanArticles([{ ...now, status: "published" }], ctx)[0] || {}).reason;
  if (why) out.push(`${name}: ${why}.`);
  return out;
}

const OUTCOMES = ["new", "update", "existing", "not-covered"];
// The coverage list: every capability has an article or a reason, and nothing is proposed outside it.
// `known`: Map article id -> article, for the ids it names. `pages`: the documentation's page keys.
function coverageProblems(coverage, items, known, pages) {
  const out = [], byId = new Map(items.filter((i) => i.kind !== "retire").map((i) => [i.id, i.kind]));
  if (!coverage.length) return ["The list of capabilities is missing."];
  for (const c of coverage) {
    const name = `"${str(c.capability)}"`, ids = list(c.articleIds);
    if (!str(c.capability).trim() || !OUTCOMES.includes(c.outcome)) { out.push("The list of capabilities has a row with no name or outcome."); continue; }
    if (c.outcome === "not-covered") { if (!str(c.reason).trim()) out.push(`${name} is not covered and has no reason.`); continue; }
    if (!ids.length) out.push(`${name} names no article.`);
    const gone = ids.filter((id) => !byId.has(id) && !(known.has(id) && known.get(id).status !== "draft"));
    if (gone.length) out.push(`${name} names an article that is not published or proposed (${gone.join(", ")}).`);
    if (c.outcome !== "existing" && ids.length && !ids.some((id) => byId.get(id) === c.outcome)) out.push(`${name} says ${c.outcome} but no such proposal was saved.`);
  }
  const named = new Set(coverage.flatMap((c) => list(c.articleIds)));
  const stray = items.filter((i) => i.kind !== "retire" && !named.has(i.id));
  if (stray.length) out.push(`Proposed but not in the list of capabilities: ${stray.map((i) => str(i.proposal.title) || i.id).join(", ")}.`);
  const covered = new Set(coverage.flatMap((c) => list(c.pages)));
  const missed = pages.filter((k) => k.startsWith("capability-") && !covered.has(k));
  if (missed.length) out.push(`Capabilities in the documentation that the list leaves out: ${missed.join(", ")}.`);
  return out;
}

// The questions that can go into the Answer Engine, with its own rules, and those left out with why.
function planQuestions(asked, { all, ctx, releaseId, attempt }) {
  const ready = [], leftOut = [], runId = `release-audit-${attempt}`;
  for (const q of asked.slice(0, MAX_QUESTIONS)) {
    const skip = (reason) => leftOut.push({ question: str(q && q.question).slice(0, 300) || "(no question)", reason: str(reason).slice(0, 500) });
    if (!isMap(q)) { skip("It could not be read."); continue; }
    const known = q.id ? all.find((e) => e.id === str(q.id)) : null;
    if (q.id && !known) { skip(`No question "${str(q.id)}" in the Answer Engine.`); continue; }
    const base = known ? bankCore.candidateOf(known) : null;
    const input = { question: q.question, answer: q.answer, sources: list(q.sources), ...(q.industry ? { industry: q.industry } : {}), ...(q.ownerPath !== undefined || !known ? { ownerPath: q.ownerPath } : {}), ...(q.ownerPageId !== undefined || !known ? { ownerPageId: q.ownerPageId } : {}), ...(known ? {} : { source: { kind: "release", ref: releaseId } }) };
    if (known && known.pending) { skip("Another change to this question is waiting in the Answer Engine."); continue; }
    const r = bankCore.entryFromInput(input, base, all);
    if (r.errors.length) { skip(r.errors.join(" ")); continue; }
    const f = r.fields, key = bankCore.questionKey(f.question);
    if (!f.ownerPath || !f.ownerPageId) { skip("It has no owner page (ownerPath and ownerPageId)."); continue; }
    const waiting = all.find((e) => e.status === "proposed" && e.id !== (known && known.id) && bankCore.questionKey(e.question) === key);
    if (waiting) { skip(`The same question already waits in the Answer Engine (${waiting.id}).`); continue; }
    if (ready.some((x) => bankCore.questionKey(x.question) === key || (known && x.id === known.id))) { skip("It is in the list twice."); continue; }
    if (known && bankCore.textHash(f) === bankCore.textHash(base)) { skip("Nothing in it changed."); continue; }
    const internal = guard.questionReason(ctx, { ...f, sourceProjectId: str(q.sourceProjectId) }) || (secretIn(`${f.question}\n${f.answer}`, "") && "it contains a secret or personal data");
    if (internal) { skip(guard.refusal("This question", internal)); continue; }
    const author = { runId, model: str(q.model), by: ACTOR, at: new Date().toISOString(), why: str(q.why).trim() || "New or changed in this release." };
    const entry = bankCore.normaliseEntry(known ? known.id : "new", { ...f, status: "proposed", author });
    const hash = bankCore.textHash(entry), check = isMap(q.check) ? q.check : {};
    const got = bankCore.reviewFromInput({ ...check, hash }, entry, { isTopModel: topModel });
    if (got.errors.length) { skip(`Its fact check is not valid: ${got.errors.join(" ")}`); continue; }
    if (got.review.result === "fail") { skip(`It failed its fact check: ${got.review.reason}`); continue; }
    const g = bankCore.gateOf({ ...entry, review: got.review });
    ready.push({
      id: known ? known.id : null, kind: known ? "change" : "new", question: f.question, answer: f.answer, was: known ? { question: base.question, answer: base.answer } : null,
      ownerPath: f.ownerPath, ownerPageId: f.ownerPageId, industry: f.industry, sources: f.sources, sourceProjectId: str(q.sourceProjectId) || null,
      baseHash: known ? bankCore.textHash(base) : null, why: author.why, model: author.model, runId,
      check: { result: got.review.result, reason: got.review.reason, model: got.review.model, runId: got.review.runId, sourceChecks: got.review.sourceChecks, competitors: got.review.competitors },
      holds: g.holds.map((h) => bankCore.HOLD_LABELS[h.kind]), near: r.nearDuplicates.map((x) => x.id), state: "", note: "",
    });
  }
  if (asked.length > MAX_QUESTIONS) leftOut.push({ question: `${asked.length - MAX_QUESTIONS} more`, reason: `At most ${MAX_QUESTIONS} questions are added for one release.` });
  return { ready, leftOut };
}

// "written" -> the one approval ticket, or the run fails with the reasons.
async function settle(db, releaseId) {
  const snap = await auditRef(db, releaseId).get(), audit = snap.exists ? snap.data() : null;
  if (!audit || audit.status !== "written") return { skipped: true };
  await bank.ensureReady(db);
  const [items, ctx, docsSnap, catSnap, all] = await Promise.all([
    proposals(db, releaseId), guard.loadContext(db), db.collection(goLive.RUNS).doc(core.runIdFor("release", releaseId)).get(), db.collection("faqCategories").get(), bank.loadAll(db),
  ]);
  const coverage = list(audit.coverage).filter(isMap), ids = [...new Set(coverage.flatMap((c) => list(c.articleIds).filter((x) => typeof x === "string" && /^[^/]+$/.test(x))))];
  const known = new Map((await Promise.all(ids.map((id) => articleRef(db, id).get()))).filter((s) => s.exists).map((s) => [s.id, s.data()]));
  const pages = audit.docsAttempt && docsSnap.exists ? list(docsSnap.data().pages).map((p) => str(p.key)) : [];
  const twice = items.filter((i) => i.kind === "retire" && items.some((o) => o.id === i.id && o.kind !== "retire"));
  const problems = [
    ...(items.length > MAX_ITEMS ? [`More than ${MAX_ITEMS} articles are proposed.`] : []),
    ...coverageProblems(coverage, items, known, pages),
    ...twice.map((i) => `"${str(i.article.title)}" is proposed for changing and for retiring.`),
    ...items.flatMap((i) => itemProblems(i, ctx)),
    ...(isMap(audit.check) && audit.check.result === "passed" && str(audit.check.checkedBy) ? [] : ["The check of the articles has not passed."]),
  ];
  if (problems.length) return fail(db, releaseId, audit.attempt, problems.slice(0, 5).join(" ") + (problems.length > 5 ? ` And ${problems.length - 5} more.` : ""));
  const { ready, leftOut } = planQuestions(list(audit.questions), { all, ctx, releaseId, attempt: audit.attempt });
  const cats = rows(catSnap), hidden = feed.hiddenCategoryIds(cats);
  const notes = items.filter((i) => i.kind !== "retire" && hidden.has(i.article.categoryId)).map((i) => `"${str(i.proposal.title)}" is in a category hidden from the website, so it will not show there until the category is shown.`)
    .concat(items.filter((i) => i.kind === "update" && i.article.hiddenFromWebsite === true && !i.proposal.showOnWebsite).map((i) => `"${str(i.article.title)}" is hidden from the website and stays hidden.`));
  const nothing = !items.length && !ready.length;
  const out = await db.runTransaction(async (tx) => {
    const again = await tx.get(auditRef(db, releaseId)), a = again.exists ? again.data() : null;
    if (!a || a.status !== "written" || a.attempt !== audit.attempt) return { skipped: true };
    const ticket = nothing ? await ownerTicket.read(tx, db, a.kanbanKey) : null, now = new Date();
    const order = { update: 0, new: 1, retire: 2 };
    tx.update(auditRef(db, releaseId), {
      status: nothing ? "published" : "awaiting-approval", errorMessage: null, writtenAt: now, updatedAt: now, notes, questions: ready, questionsLeftOut: leftOut,
      articles: items.map((i) => ({ id: i.id, kind: i.kind, title: i.kind === "retire" ? str(i.article.title) : str(i.proposal.title), reason: str(i.proposal.reason).slice(0, 1000), stamp: stampOf(i.proposal), state: "", note: "" }))
        .sort((x, y) => order[x.kind] - order[y.kind] || x.title.localeCompare(y.title)),
      ...(nothing ? { publishedAt: now, websiteAt: now } : {}),
      log: line("audit-finished", { by: "claude", note: `${n(items.length, "article change")}, ${n(ready.length, "question")}, ${n(coverage.filter((c) => c.outcome === "not-covered").length, "capability", "capabilities")} not covered.` }),
    });
    ownerTicket.close(tx, db, ticket, { actor: ACTOR, by: ACTOR, text: "the articles were read again and nothing needs changing", resolution: "withdrawn" });
    mirror(tx, db, releaseId, nothing ? "on-website" : "awaiting-approval", { kanbanKey: a.kanbanKey || null });
    return { settled: true, nothing };
  });
  if (out.settled && !nothing) await keepTicket(db, releaseId);
  return out;
}

// ── One Staff Kanban ticket for the account owner ────────────────────────
const KINDS = [["new", "New articles"], ["update", "Changed articles"], ["retire", "Articles to retire"]];
const pageUrl = (id) => `${ORIGIN}/#releases/${encodeURIComponent(id)}/audit`;
const itemUrl = (i) => (i.kind === "retire" ? SUPPORT_URL(i.id) : `${ORIGIN}/#faq-review/${encodeURIComponent(i.id)}`);
function describe(releaseId, a, name) {
  const articles = KINDS.map(([kind, label]) => {
    const mine = a.articles.filter((i) => i.kind === kind);
    return mine.length ? `<p>${label}:</p><ol>${mine.map((i) => `<li><a href="${esc(itemUrl(i))}">${esc(i.title)}</a></li>`).join("")}</ol>` : "";
  }).join("");
  const questions = a.questions.length ? `<p>Questions for the Answer Engine:</p><ol>${a.questions.map((q) => `<li>${esc(q.question)} (${esc(q.ownerPath)})</li>`).join("")}</ol>` : "";
  const not = a.coverage.filter((c) => c.outcome === "not-covered");
  return `<p>The help articles for ${esc(name)} are written and wait for your approval: <a href="${esc(pageUrl(releaseId))}">review and approve them all</a>. One Approve there puts everything on personalisationhub.com together and closes this ticket. Until then nothing on the website changes.</p>${articles}${questions}` +
    (not.length ? `<p>Not covered by an article:</p><ul>${not.map((c) => `<li>${esc(c.capability)}: ${esc(c.reason)}</li>`).join("")}</ul>` : "");
}
async function keepTicket(db, releaseId) {
  const out = await ownerTicket.keep(db, { actor: ACTOR, load: async (tx) => {
    const snap = await tx.get(auditRef(db, releaseId)), a = snap.exists ? snap.data() : null;
    if (!a || a.status !== "awaiting-approval") return null;
    const release = await tx.get(releaseRef(db, releaseId)), name = core.releaseSection({ name: a.releaseName, version: a.releaseVersion });
    return {
      key: a.kanbanKey, title: `Approve the help articles: ${name}`, description: describe(releaseId, a, name), labels: ["help-centre"], updated: "the help articles were written again",
      fields: { release: releaseId },
      onRaise: (t, key) => {
        t.update(auditRef(db, releaseId), { kanbanKey: key });
        if (release.exists) mirror(t, db, releaseId, "awaiting-approval", { kanbanKey: key });
      },
    };
  } });
  if (out.action === "no-owner") logger.warn("release help: no account owner to approve the help articles", { releaseId });
  return out;
}

// ── The owner's one Approve ──────────────────────────────────────────────
// `attempt` and `seen` ({articleId: stamp}) are the set that was on screen, so one written again, or
// an article edited since, is not approved unseen. An article rejected meanwhile is left out.
async function approve(db, body, by) {
  const releaseId = str(body && body.releaseId), seen = isMap(body && body.seen) ? body.seen : {};
  if (!releaseId) return { error: "releaseId is required." };
  const ctx = await guard.loadContext(db);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(auditRef(db, releaseId)), a = snap.exists ? snap.data() : null;
    if (!a || a.status !== "awaiting-approval") return { error: "These help articles are not waiting for an approval." };
    if (str(body.attempt) !== a.attempt) return { error: "The help articles have been written again since they were shown: read them again." };
    const items = [], changed = [], problems = [];
    for (const i of a.articles) {
      const d = await tx.get(articleRef(db, i.id)), art = d.exists ? { ...d.data(), id: d.id } : null;
      const p = art && (i.kind === "retire" ? art.retireProposal : art.pendingRevision);
      if (!p || p.sourceReleaseId !== releaseId || p.reviewStatus !== "awaiting-review") { items.push({ ...i, state: "rejected" }); continue; }
      if (str(seen[i.id]) !== stampOf(p)) changed.push(i.title);
      problems.push(...itemProblems({ kind: i.kind, article: art, proposal: p }, ctx)); // as it is now
      items.push({ ...i, stamp: stampOf(p), title: i.kind === "retire" ? i.title : str(p.title) });
    }
    if (changed.length) return { error: `Changed since it was shown: ${changed.join(", ")}. Reload the page and read it again.` };
    if (problems.length) return { error: `${problems.slice(0, 3).join(" ")} Put it right or reject it, then approve.` };
    const ticket = await ownerTicket.read(tx, db, a.kanbanKey), now = new Date(), go = items.filter((i) => !i.state).length;
    tx.update(auditRef(db, releaseId), { status: "publishing", articles: items, approvedAt: now, approvedByEmail: by, updatedAt: now, tries: 0, leaseUntil: 0, log: line("approved", { by, note: `${n(go, "article change")} and ${n(a.questions.length, "question")}, approved together` }) });
    mirror(tx, db, releaseId, "publishing", { kanbanKey: a.kanbanKey || null });
    ownerTicket.close(tx, db, ticket, { actor: ACTOR, by, text: `approved the help articles: ${n(go, "article change")}, ${n(a.questions.length, "question")}` });
    return { approved: true, articles: go, questions: a.questions.length };
  });
}

// ── Publish ──────────────────────────────────────────────────────────────
// Every write says what is done in the record, so a run that stops half way goes on where it was.
async function publishArticles(db, releaseId) {
  for (;;) {
    const left = await db.runTransaction(async (tx) => {
      const a = (await tx.get(auditRef(db, releaseId))).data(), todo = a.articles.filter((i) => !i.state).slice(0, BATCH);
      if (!todo.length) return 0;
      const got = [];
      for (const i of todo) got.push([i, await tx.get(articleRef(db, i.id))]);
      const now = new Date(), done = new Map(), log = [];
      for (const [i, d] of got) {
        const art = d.exists ? d.data() : null, p = art && (i.kind === "retire" ? art.retireProposal : art.pendingRevision);
        if (!p || p.sourceReleaseId !== releaseId || stampOf(p) !== i.stamp) { done.set(i.id + i.kind, { state: "skipped", note: "It changed after the approval, so it was left as it was." }); continue; }
        if (i.kind === "retire") {
          tx.update(d.ref, { status: "draft", retiredAt: now.toISOString(), retiredBy: a.approvedByEmail, needsReview: false, updatedAt: now, retireProposal: { ...p, reviewStatus: "approved", approvedAt: now.toISOString(), approvedBy: a.approvedByEmail } });
        } else {
          const launch = i.kind === "new" || p.showOnWebsite === true;
          tx.update(d.ref, { ...promotedFields(art, p, now), ...(i.kind === "new" ? { introducedInReleaseId: releaseId, removedInReleaseId: null } : {}), ...(launch && art.hiddenFromWebsite ? { hiddenFromWebsite: false } : {}) });
        }
        done.set(i.id + i.kind, { state: "published", note: "" });
        log.push(auditLogEntry({ type: "went-live", by: "system", articleId: i.id, title: i.title, note: i.kind === "retire" ? "Unpublished from the Help Centre" : null, at: now.toISOString() }));
      }
      tx.update(auditRef(db, releaseId), { articles: a.articles.map((i) => (done.has(i.id + i.kind) ? { ...i, ...done.get(i.id + i.kind) } : i)), updatedAt: now, ...(log.length ? { log: FieldValue.arrayUnion(...log) } : {}) });
      return todo.length;
    });
    if (!left) return;
  }
}

// One question through the Answer Engine's own functions: saved, its fact check recorded, and
// approved by the owner whose Approve this was. -> {id, state, note}
async function publishQuestion(db, q, releaseId, by) {
  const all = await bank.loadAll(db), key = bankCore.questionKey(q.question);
  // Already saved by a run that stopped.
  let entry = q.id ? all.find((e) => e.id === q.id) : all.find((e) => e.status !== "retired" && e.source && e.source.kind === "release" && e.source.ref === releaseId && bankCore.questionKey(e.question) === key);
  const want = { question: q.question, answer: q.answer, ownerPath: q.ownerPath, ownerPageId: q.ownerPageId, industry: q.industry, sources: q.sources, ...(q.sourceProjectId ? { sourceProjectId: q.sourceProjectId } : {}) };
  const hashOf = (e) => bankCore.textHash(bankCore.candidateOf(e));
  const same = entry && bankCore.textHash({ ...bankCore.candidateOf(entry), question: q.question, answer: q.answer, sources: q.sources }) === hashOf(entry);
  if (!same) {
    const out = await bank.saveQuestion({ ...want, ...(entry ? { id: entry.id, baseHash: q.baseHash || undefined } : { source: { kind: "release", ref: releaseId } }), why: q.why, runId: q.runId, model: q.model }, ACTOR, db);
    if (out.error) return { state: "not-added", note: out.error };
    entry = out.entry;
  }
  if (!bankCore.gateOf(entry).review) {
    const out = await bank.reviewQuestion({ ...q.check, id: entry.id, hash: hashOf(entry) }, ACTOR, db);
    if (out.error) return { id: entry.id, state: "waiting", note: out.error };
    entry = out.entry;
  }
  if (bankCore.isWaiting(entry)) {
    const held = bankCore.gateOf(entry).state === "held";
    const out = held ? await bank.decideQuestion({ id: entry.id, hash: hashOf(entry), decision: "approved" }, by, db)
      : await bank.saveQuestion({ id: entry.id, status: "approved", baseHash: hashOf(entry) }, by, db);
    if (out.error) return { id: entry.id, state: "waiting", note: out.error };
    entry = out.entry;
  }
  return bankCore.isWaiting(entry) ? { id: entry.id, state: "waiting", note: "It waits in the Answer Engine." } : { id: entry.id, state: "added", note: "" };
}

async function publish(db, releaseId) {
  const audit = await db.runTransaction(async (tx) => {
    const snap = await tx.get(auditRef(db, releaseId)), a = snap.exists ? snap.data() : null;
    if (!a || a.status !== "publishing" || Number(a.leaseUntil) > Date.now()) return null;
    tx.update(auditRef(db, releaseId), { leaseUntil: Date.now() + LEASE_MS, tries: (Number(a.tries) || 0) + 1 });
    return a;
  });
  if (!audit) return { skipped: true };
  const last = (Number(audit.tries) || 0) + 1 >= MAX_TRIES;
  try {
    await publishArticles(db, releaseId);
    await bank.ensureReady(db);
    const questions = audit.questions.map((q) => ({ ...q }));
    let failed = null;
    for (const q of questions) {
      if (q.state) continue;
      try { Object.assign(q, await publishQuestion(db, q, releaseId, audit.approvedByEmail)); } catch (err) {
        logger.error("release help: a question could not be saved", { releaseId, error: String((err && err.stack) || err) });
        if (last) Object.assign(q, { state: "not-added", note: "It could not be saved." }); else failed = err;
      }
      await auditRef(db, releaseId).update({ questions, updatedAt: new Date() });
    }
    if (failed) throw failed;
    await db.runTransaction(async (tx) => {
      const now = new Date();
      tx.update(auditRef(db, releaseId), { status: "published", publishedAt: now, updatedAt: now, leaseUntil: 0, errorMessage: null });
      mirror(tx, db, releaseId, "published", { kanbanKey: audit.kanbanKey || null });
    });
    return { published: true };
  } catch (err) {
    // The sweep tries again; the page says so.
    await auditRef(db, releaseId).update({ leaseUntil: 0, errorMessage: "Publishing stopped and is tried again within a few minutes.", updatedAt: new Date() });
    throw err;
  }
}

// ── Is it on the website? ────────────────────────────────────────────────
// Reads the Support Centre's public list of what it shows (the same one FAQ Management reads). Done
// once each article is there with today's text and each retired one is gone.
async function confirmWebsite(db, releaseId, fetchImpl) {
  const audit = (await auditRef(db, releaseId).get()).data();
  const done = audit.articles.filter((i) => i.state === "published");
  const [arts, relSnap, catSnap, ctx] = await Promise.all([Promise.all(done.map((i) => articleRef(db, i.id).get())), db.collection("releases").get(), db.collection("faqCategories").get(), guard.loadContext(db)]);
  const releases = Object.fromEntries(rows(relSnap).map((r) => [r.id, { ...r, order: Number(r.order) || 0 }]));
  const live = Math.max(...Object.values(releases).filter((r) => r.status === "live").map((r) => r.order)), hidden = feed.hiddenCategoryIds(rows(catSnap));
  const res = await fetchImpl(PUBLISHED_URL, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json || !Array.isArray(json.articles)) throw new Error("unexpected response");
  const there = new Map(json.articles.map((x) => [String(x.id), x]));
  const waiting = done.filter((i, at) => {
    const a = arts[at].exists ? arts[at].data() : null, row = there.get(i.id);
    // Published again, edited, hidden or deleted by a person since: the website follows that.
    const shown = a && a.status !== "draft" && inRange(a, releases, live) && !feed.isHiddenFromWebsite(a, hidden, ctx);
    return shown ? !row || row.hash !== feed.hash(str(a.bodyMd)) : Boolean(row);
  });
  const titles = waiting.map((i) => i.title).slice(0, 50);
  if (waiting.length) {
    if (JSON.stringify(titles) !== JSON.stringify(list(audit.websiteWaiting))) await auditRef(db, releaseId).update({ websiteWaiting: titles, updatedAt: new Date() });
    return { waiting: waiting.length };
  }
  return db.runTransaction(async (tx) => {
    const a = (await tx.get(auditRef(db, releaseId))).data();
    if (a.status !== "published" || a.attempt !== audit.attempt || a.websiteAt) return { skipped: true };
    tx.update(auditRef(db, releaseId), { websiteAt: new Date(), websiteWaiting: [], updatedAt: new Date(), log: line("on-website", { note: `${n(done.length, "article change")} on personalisationhub.com` }) });
    mirror(tx, db, releaseId, "on-website", { kanbanKey: a.kanbanKey || null });
    return { onWebsite: true };
  });
}

// ── Triggers ─────────────────────────────────────────────────────────────
// goLiveRuns/{runId}: only a release's set that has just been approved starts anything. An Internal
// operations project's never does.
async function onDocsApproved(db, before, after) {
  if (!after || after.kind !== "release" || after.status !== "approved" || (before && before.status === "approved" && before.attempt === after.attempt)) return { skipped: true };
  return request(db, after.targetId, after.approvedByEmail || after.requestedByEmail);
}
async function onAuditWritten(db, releaseId, before, after, h) {
  if (!after || (before && before.status === after.status && before.attempt === after.attempt && before.nudge === after.nudge)) return { skipped: true };
  if (after.status === "requested") return fireAudit(db, releaseId, h);
  if (after.status === "written") return settle(db, releaseId);
  if (after.status === "publishing") return publish(db, releaseId);
  // The session said it could not finish.
  if (after.status === "failed" && before && before.status === "running") return fail(db, releaseId, after.attempt, after.errorMessage);
  return { skipped: true };
}
async function sweep(db, h, now = Date.now()) {
  const out = [], audits = new Map(rows(await db.collection(AUDITS).get()).map((a) => [a.id, a]));
  const safely = async (id, fn) => { try { out.push(await fn()); } catch (err) { logger.error("release help sweep failed", { releaseId: id, error: String((err && err.stack) || err) }); } };
  for (const run of rows(await db.collection(goLive.RUNS).where("status", "==", "approved").get())) {
    if (run.kind !== "release") continue;
    const a = audits.get(run.targetId);
    if (!a || (a.docsAttempt !== run.attempt && a.status !== "publishing")) await safely(run.targetId, () => request(db, run.targetId, run.approvedByEmail || run.requestedByEmail));
  }
  for (const [id, a] of audits) {
    const quiet = now - Math.max(millis(a.heartbeatAt), millis(a.updatedAt));
    // Work that stopped is started again by the audit's own trigger, which has the time for it.
    const stuck = (["requested", "written"].includes(a.status) && quiet > CHECK_STUCK_MS) || (a.status === "publishing" && Number(a.leaseUntil) <= now);
    if (stuck) await safely(id, async () => { await auditRef(db, id).update({ nudge: now }); return { nudged: id }; });
    else if (a.status === "running" && quiet > SILENT_MS) await safely(id, () => fail(db, id, a.attempt, "The writing session stopped before it finished."));
    else if (a.status === "awaiting-approval") await safely(id, async () => (await ownerTicket.isOpen(db, a.kanbanKey) ? { action: "none" } : keepTicket(db, id)));
    else if (a.status === "published" && !a.websiteAt && h.fetch) await safely(id, () => confirmWebsite(db, id, h.fetch));
  }
  return out;
}

// POST /mcp/go-live/help-{start,approve}. -> {status, body}
async function handle(db, action, body, user, { owner = false } = {}) {
  if (action === "help-approve" && !owner) return { status: 403, body: { error: "only the account owner approves the help articles" } };
  const out = action === "help-start" ? await request(db, str(body && body.releaseId) || "-", user.email, { hand: true })
    : action === "help-approve" ? await approve(db, body, user.email) : null;
  if (!out) return { status: 404, body: { error: "not found" } };
  return { status: out.error ? 409 : 200, body: out };
}

module.exports = { AUDITS, handle, request, approve, fireAudit, settle, fail, publish, confirmWebsite, keepTicket, onDocsApproved, onAuditWritten, sweep, itemProblems, coverageProblems, planQuestions, startRefusal, SUPPORT_URL, PUBLISHED_URL };
