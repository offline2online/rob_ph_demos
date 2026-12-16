// GENERATED from public/js/site-questions-core.js by test/site-questions-core-copy.mjs.
// Do not edit: change the source and run  node test/site-questions-core-copy.mjs --write
"use strict";
// Promote › Conversion Funnel › Question bank (ticket T0b8wsoUHxdQnsJwr4Hm): the master copy of
// every question answered on personalisationhub.com. Each question has exactly one owner page,
// so pages stop competing with each other for the same search; WordPress only displays what the
// console holds (pushed one way by functions/site-questions-sync.js, planSync below), and questions are never
// edited in WordPress.
// Pure functions only (no DOM, no Firestore): the page (question-bank-section.js) and, as a
// generated CommonJS copy (functions/site-questions-core.js, made by
// test/site-questions-core-copy.mjs), the MCP tools (functions/site-questions.js) use the same
// rules. test/site-questions.test.mjs drives them directly.
//
// One collection, written only by the MCP tools (firestore.rules refuses client writes, so the
// duplicate and variant rules below are always enforced on the server):
//   siteQuestions/{id}: {question, answer (plain text; links as [text](/path/) or
//     [text](https://...)), ownerPath (the personalisationhub.com path, e.g. "/personalisation/"),
//     ownerPageId (the WordPress page id, or null), order (1.. on that page), status (proposed,
//     approved, published, retired), source {kind: "visibility" (ref: a visibility question id),
//     "search-query" (ref: the search as typed in the Monday rankings check) or "existing-page"
//     (ref: the page it was imported from)}, slugs (the industry or topic slugs it serves),
//     parentId (the owner question it narrows, for a variant; else null), section ("faq" or
//     "key-facts" for what the import read; else ""), flag ({nearDuplicates: [{id, similarity, contained?}]}
//     when the last write found one, else null), createdAt, updatedAt, createdByEmail,
//     updatedByEmail}.
//
// Rules:
// - One owner page per question: a create, or an update that changes the question or the
//   status, is refused when its normalised question equals that of another approved or
//   published entry (normalised: case, punctuation, s/z spelling, stop words, plurals).
//   Contractions read as their full words (what's = what is, don't = do not), a possessive keeps
//   its noun (a visitor's = visitor), and a hyphenated word reads as one word (omni-channel =
//   omnichannel; click-and-collect = click and collect), so the key ignores word breaks.
// - Near-duplicates are saved, flagged, for a person to mark as a variant (parentId) or reword:
//   Jaccard similarity of the normalised word sets at or above NEAR_DUPLICATE_THRESHOLD when both
//   have at least MIN_TOKENS words; when either is shorter (but has at least MIN_SHORT_TOKENS),
//   every word of the shorter one appearing in the other, which has at most MAX_EXTRA_WORDS more
//   ("contained"; a short question naming only the product is not compared this way).
// - A variant has its own owner page (not its parent's), links to its parent's owner page in
//   its answer, and does not repeat its parent's question.
// - A new entry always starts as proposed (the weekly rankings run's questions included);
//   status only moves forward (proposed -> approved -> published), and an approved or published
//   entry needs an owner page path. Retiring is its own tool and is final.
// - Only the one-off import of what the site prints today writes published entries directly,
//   and it is not refused for equal questions: the duplicate report shows them.

const STATUSES = ["proposed", "approved", "published", "retired"];
const STATUS_LABELS = { proposed: "Proposed", approved: "Approved", published: "Published", retired: "Retired" };
const SOURCE_KINDS = ["visibility", "search-query", "existing-page"];
const SOURCE_LABELS = { visibility: "Visibility question", "search-query": "Search query", "existing-page": "Existing page" };
const SECTIONS = ["faq", "key-facts", ""];
const NEAR_DUPLICATE_THRESHOLD = 0.6;
const MIN_TOKENS = 3;
const MIN_SHORT_TOKENS = 2;
// A short question is compared by containment only with a question at most this many words
// longer, and only when it has a word besides the product's own name: "Who is Personalisation
// Hub for?" names nothing but the product, so it would contain half the bank.
const MAX_EXTRA_WORDS = 2;
const PRODUCT_NAME_WORDS = "Personalisation Hub".toLowerCase().split(" ");
const SQ_LIMITS = { question: 300, answer: 4000, path: 200, slugs: 12, slug: 60, ref: 300, order: 999 };
const LIVE = ["approved", "published"];
const PATH_RE = /^\/(?:[a-z0-9][a-z0-9-]*\/)*$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const LINK_RE = /\[([^\[\]]+)\]\(([^()\s]+)\)/g;

// Words that carry no meaning for "is this the same question".
const STOP_WORDS = new Set(("a am an and are as at be been but by can could did do does doing for from had has have how i if in into is it its "
  + "me my of on or our should so than that the their them then there these they this those to was we were what when where which who whom "
  + "why will with would you your yours us").split(" "));

const str = (v) => (v == null ? "" : String(v));

// s/z: the American -ize/-yze/-ization spellings read as the British -ise/-yse/-isation.
function sToZ(w) {
  return w.replace(/iz(e|es|ed|ing|ation|ations|er|ers)$/, "is$1").replace(/yz(e|es|ed|ing)$/, "ys$1");
}
// Light plural stemming: screens -> screen, queries -> query; not "ss" (access) or short words.
function stem(w) {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}
// Contractions spelt out before the stop words go: what's -> what is, don't -> do not. A
// possessive ('s, or a trailing ' after a plural) drops to its noun: a visitor's -> visitor.
function expandContractions(t) {
  return t.replace(/[’‘`]/g, "'")
    .replace(/\bwon't\b/g, "will not").replace(/\bcan't\b/g, "can not").replace(/\bshan't\b/g, "shall not")
    .replace(/n't\b/g, " not")
    .replace(/'re\b/g, " are").replace(/'ve\b/g, " have").replace(/'ll\b/g, " will").replace(/'d\b/g, " would").replace(/'m\b/g, " am")
    .replace(/'s\b/g, "")
    .replace(/'/g, "");
}
const meaningful = (w) => w && !STOP_WORDS.has(w);
// One word, normalised: s/z, then its plural; "" when it is a stop word (before or after the
// plural goes, so "whats" typed without its apostrophe still drops).
function normWord(w) {
  const z = sToZ(w);
  if (!meaningful(z)) return "";
  const s = stem(z);
  return meaningful(s) ? s : "";
}
// The question as a list of meaningful words, in order. A hyphenated word is one word, made of
// its meaningful parts: omni-channel -> omnichannel, click-and-collect -> clickcollect.
function questionTokens(text) {
  return expandContractions(str(text).toLowerCase())
    .replace(/([a-z0-9])-+(?=[a-z0-9])/g, "$1\u0001")
    .replace(/[^a-z0-9\u0001]+/g, " ")
    .split(" ")
    .map((w) => w.split("\u0001").map(normWord).join(""))
    .filter(Boolean);
}
// Two questions are the same when their keys are equal. The words are joined with no break, so
// "omni channel", "omni-channel" and "omnichannel" (and "click and collect", "click-and-collect")
// give the same key.
const questionKey = (text) => questionTokens(text).join("");
// Jaccard similarity of the two word sets, 0..1 (0 when either has no words).
function similarity(a, b) {
  const x = new Set(questionTokens(a)), y = new Set(questionTokens(b));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return Math.round((both / (x.size + y.size - both)) * 100) / 100;
}
// Is b a near-duplicate of a? -> {near, similarity, contained}. Both with MIN_TOKENS or more
// words: similarity at or above NEAR_DUPLICATE_THRESHOLD. Either shorter (a short question such as
// "What is omnichannel personalisation?" has two): every word of the shorter one is in the other,
// which has at most MAX_EXTRA_WORDS more, so "What does omnichannel personalisation mean for
// retailers?" is caught; a one-word question, or one naming only the product, is too broad. Equal questions are not near-duplicates (they are refused or reported
// as the same question).
function nearDuplicate(a, b) {
  const x = new Set(questionTokens(a)), y = new Set(questionTokens(b));
  const sim = similarity(a, b);
  if (!x.size || !y.size || questionKey(a) === questionKey(b)) return { near: false, similarity: sim, contained: false };
  if (x.size >= MIN_TOKENS && y.size >= MIN_TOKENS) return { near: sim >= NEAR_DUPLICATE_THRESHOLD, similarity: sim, contained: false };
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  const contained = small.size >= MIN_SHORT_TOKENS && big.size - small.size <= MAX_EXTRA_WORDS
    && [...small].some((w) => !PRODUCT_NAME_WORDS.includes(w)) && [...small].every((w) => big.has(w));
  return { near: contained, similarity: sim, contained };
}

// The links in an answer, [{text, href}].
function answerLinks(answer) {
  return [...str(answer).matchAll(LINK_RE)].map((m) => ({ text: m[1], href: m[2] }));
}
// "https://personalisationhub.com/x/?a#b" or "/x" -> "/x/"; "" for another site.
function sitePath(href) {
  let h = str(href).trim();
  const m = /^https:\/\/(?:www\.)?personalisationhub\.com(\/[^\s]*)?$/i.exec(h);
  if (m) h = m[1] || "/";
  if (!h.startsWith("/")) return "";
  h = h.replace(/[?#].*$/, "");
  return h.endsWith("/") ? h : `${h}/`;
}
const linksTo = (answer, path) => answerLinks(answer).some((l) => sitePath(l.href) === path);

const pageLabel = (path) => (path === "/" ? "Home" : str(path));
const sourceText = (s) => {
  if (!s || !s.kind) return "";
  const label = SOURCE_LABELS[s.kind] || s.kind;
  return s.ref && s.kind !== "existing-page" ? `${label}: ${s.ref}` : label;
};

function cleanSlugs(v) {
  const list = Array.isArray(v) ? v : [];
  return [...new Set(list.map((s) => str(s).trim().toLowerCase()).filter(Boolean))];
}
const ts = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v && typeof v === "object" && v._seconds ? new Date(v._seconds * 1000).toISOString() : typeof v === "string" ? v : null);

// A stored entry, read defensively.
function normaliseEntry(id, d) {
  const x = d || {};
  const source = x.source && typeof x.source === "object" ? { kind: SOURCE_KINDS.includes(x.source.kind) ? x.source.kind : "existing-page", ref: str(x.source.ref) } : { kind: "existing-page", ref: "" };
  const flag = x.flag && Array.isArray(x.flag.nearDuplicates) && x.flag.nearDuplicates.length
    ? { nearDuplicates: x.flag.nearDuplicates.map((n) => (n.contained ? { id: str(n.id), similarity: Number(n.similarity) || 0, contained: true } : { id: str(n.id), similarity: Number(n.similarity) || 0 })) } : null;
  return {
    id,
    question: str(x.question),
    answer: str(x.answer),
    ownerPath: str(x.ownerPath),
    ownerPageId: Number.isInteger(x.ownerPageId) && x.ownerPageId > 0 ? x.ownerPageId : null,
    order: Number.isFinite(Number(x.order)) ? Number(x.order) : SQ_LIMITS.order,
    status: STATUSES.includes(x.status) ? x.status : "proposed",
    source,
    slugs: cleanSlugs(x.slugs),
    parentId: x.parentId ? str(x.parentId) : null,
    section: SECTIONS.includes(x.section) ? x.section : "",
    flag,
    updatedAt: ts(x.updatedAt),
    updatedByEmail: str(x.updatedByEmail),
  };
}

// Owner page order: home first, then by path; within a page, by order then question.
function sortEntries(list) {
  return list.slice().sort((a, b) => (a.ownerPath === b.ownerPath ? 0 : !a.ownerPath ? 1 : !b.ownerPath ? -1 : a.ownerPath === "/" ? -1 : b.ownerPath === "/" ? 1 : a.ownerPath < b.ownerPath ? -1 : 1)
    || a.order - b.order || a.question.localeCompare(b.question));
}

// The entries filtered as list_site_questions does: page (path), status, slug.
function filterEntries(list, f = {}) {
  const page = f.page ? sitePath(f.page) || str(f.page) : "";
  return sortEntries(list.filter((e) => (!page || e.ownerPath === page)
    && (f.status ? e.status === f.status : e.status !== "retired" || f.includeRetired)
    && (!f.slug || e.slugs.includes(f.slug))));
}

// Near-duplicates of `e` among `all` (not retired, not itself, not its parent or its variants).
function nearDuplicatesOf(e, all) {
  const out = [];
  for (const o of all) {
    if (o.id === e.id || o.status === "retired") continue;
    if (o.id === e.parentId || o.parentId === e.id) continue;
    const n = nearDuplicate(e.question, o.question);
    if (n.near) out.push(n.contained ? { id: o.id, similarity: n.similarity, contained: true } : { id: o.id, similarity: n.similarity });
  }
  return out.sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id));
}

// Validate a create or update. `input` is the MCP tool's arguments; `existing` the stored entry
// for an update (normalised) or null; `all` every stored entry (normalised).
// -> {errors: [], fields: {...the entry to write}, nearDuplicates: [{id, similarity, contained?}]}
function entryFromInput(input, existing, all) {
  const a = input || {};
  const errors = [];
  const has = (k) => Object.prototype.hasOwnProperty.call(a, k) && a[k] !== undefined;
  const base = existing || { question: "", answer: "", ownerPath: "", ownerPageId: null, order: null, status: "proposed", source: null, slugs: [], parentId: null, section: "" };
  const question = has("question") ? str(a.question).replace(/\s+/g, " ").trim() : base.question;
  const answer = has("answer") ? str(a.answer).replace(/\r\n?/g, "\n").trim() : base.answer;
  const ownerPath = has("ownerPath") ? (a.ownerPath === null || a.ownerPath === "" ? "" : sitePath(a.ownerPath) || `!${str(a.ownerPath)}`) : base.ownerPath;
  const ownerPageId = has("ownerPageId") ? a.ownerPageId : base.ownerPageId;
  const slugs = has("slugs") ? cleanSlugs(a.slugs) : base.slugs;
  const parentId = has("parentId") ? (a.parentId ? str(a.parentId) : null) : base.parentId;
  let status = has("status") ? str(a.status) : base.status;
  let source = base.source;

  if (!question) errors.push("question is required.");
  else if (question.length > SQ_LIMITS.question) errors.push(`question is longer than ${SQ_LIMITS.question} characters.`);
  else if (!questionTokens(question).length) errors.push("question has no words once case, punctuation and stop words are removed.");
  if (!answer) errors.push("answer is required.");
  else if (answer.length > SQ_LIMITS.answer) errors.push(`answer is longer than ${SQ_LIMITS.answer} characters.`);
  else if (/<[a-z!/]/i.test(answer)) errors.push("answer is plain text: no HTML. Write a link as [text](/path/).");
  else {
    for (const l of answerLinks(answer)) if (!sitePath(l.href) && !/^https:\/\/[^\s]+$/.test(l.href)) errors.push(`link "${l.text}" must go to a site path (/path/) or an https:// address.`);
  }
  if (ownerPath.startsWith("!")) errors.push(`ownerPath "${ownerPath.slice(1)}" is not a personalisationhub.com path such as /personalisation/.`);
  else if (ownerPath && (!PATH_RE.test(ownerPath) || ownerPath.length > SQ_LIMITS.path)) errors.push(`ownerPath "${ownerPath}" is not a personalisationhub.com path such as /personalisation/.`);
  if (ownerPageId != null && !(Number.isInteger(ownerPageId) && ownerPageId > 0)) errors.push("ownerPageId is the WordPress page id: a positive whole number, or null.");
  if (slugs.length > SQ_LIMITS.slugs) errors.push(`at most ${SQ_LIMITS.slugs} slugs.`);
  for (const s of slugs) if (!SLUG_RE.test(s)) errors.push(`slug "${s}" is not a lower-case slug such as grocery or omnichannel-personalisation.`);

  // Source: set on create, never changed after.
  if (!existing) {
    const s = a.source || {};
    const kind = str(s.kind);
    const ref = str(s.ref).trim();
    if (!SOURCE_KINDS.includes(kind)) errors.push(`source.kind is one of ${SOURCE_KINDS.join(", ")}.`);
    else if (kind !== "existing-page" && !ref) errors.push(`source.ref is required for ${kind}: the ${kind === "visibility" ? "visibility question id" : "search query"}.`);
    else if (ref.length > SQ_LIMITS.ref) errors.push(`source.ref is longer than ${SQ_LIMITS.ref} characters.`);
    source = { kind, ref };
  } else if (has("source")) {
    errors.push("source is set when the question is created and cannot be changed.");
  }

  // Status: a new entry is always proposed; then only forward; retiring is retire_site_question.
  if (!existing) {
    if (has("status") && status !== "proposed") errors.push("a new question always starts as proposed; approve or publish it with a later update.");
    status = "proposed";
  } else {
    if (existing.status === "retired") errors.push(`${existing.id} is retired; add the question again as a new entry instead.`);
    else if (!STATUSES.includes(status) || status === "retired") errors.push(`status is one of proposed, approved, published (retire with retire_site_question).`);
    else if (STATUSES.indexOf(status) < STATUSES.indexOf(existing.status)) errors.push(`status moves forward only: ${existing.status} cannot go back to ${status}.`);
  }
  if (LIVE.includes(status) && !ownerPath) errors.push(`an ${status} question needs an owner page (ownerPath).`);

  // Order: on create, or on a move to another page, after the page's last question unless given.
  let order = has("order") ? a.order : existing && ownerPath !== existing.ownerPath ? null : base.order;
  if (order == null) {
    const same = all.filter((o) => o.ownerPath === ownerPath && o.status !== "retired" && (!existing || o.id !== existing.id));
    order = 1 + Math.max(0, ...same.map((o) => (o.order < SQ_LIMITS.order ? o.order : 0)));
  }
  if (!(Number.isInteger(order) && order >= 1 && order <= SQ_LIMITS.order)) errors.push(`order is a whole number from 1 to ${SQ_LIMITS.order}.`);

  // Variant rules.
  const others = all.filter((o) => !existing || o.id !== existing.id);
  if (parentId) {
    const parent = others.find((o) => o.id === parentId);
    if (!parent) errors.push(`parentId "${parentId}" is not a question in the bank.`);
    else if (parent.status === "retired") errors.push(`parent ${parentId} is retired.`);
    else {
      if (!ownerPath) errors.push("a variant needs its own owner page (ownerPath).");
      else if (ownerPath === parent.ownerPath) errors.push(`a variant has its own owner page: ${ownerPath} is its parent's.`);
      if (parent.ownerPath && answer && !linksTo(answer, parent.ownerPath)) errors.push(`a variant's answer must link to its parent's owner page, ${parent.ownerPath}, e.g. [${parent.question}](${parent.ownerPath}).`);
      if (question && questionKey(question) === questionKey(parent.question)) errors.push("a variant must not repeat its parent's question: word it for its narrower case.");
    }
  }

  // One owner page per question: refused when equal to another approved or published entry.
  const checkEqual = !existing || (has("question") && question !== existing.question) || status !== existing.status || (has("parentId") && parentId !== existing.parentId);
  if (question && checkEqual) {
    const key = questionKey(question);
    const twin = others.find((o) => LIVE.includes(o.status) && questionKey(o.question) === key && o.id !== parentId);
    if (twin) errors.push(`"${question}" is the same question as ${twin.id} ("${twin.question}", ${twin.status} on ${pageLabel(twin.ownerPath) || "no page"}). Each question has one owner page: update ${twin.id}, or word this one as a narrower variant (parentId ${twin.id}).`);
  }

  const fields = { question, answer, ownerPath, ownerPageId: ownerPageId == null ? null : ownerPageId, order, status, source, slugs, parentId: parentId || null, section: existing ? existing.section : "" };
  const nearDuplicates = errors.length ? [] : nearDuplicatesOf({ id: existing ? existing.id : "", ...fields }, others);
  return { errors, fields, nearDuplicates };
}

// The site-wide duplicate report over every entry (normalised).
// -> {samePage: [...], sameQuestion: [{key, question, pages: [{id, path, pageId, status}]}],
//     nearDuplicates: [{a: {...}, b: {...}, similarity, contained}], noPage: [{id, question, status}],
//     flagged: [{id, question, path, nearDuplicates}], counts: {...}}
function duplicateReport(all) {
  const live = all.filter((e) => e.status !== "retired");
  const view = (e) => ({ id: e.id, question: e.question, path: e.ownerPath, pageId: e.ownerPageId, status: e.status });
  const byKey = new Map();
  for (const e of live) {
    const k = questionKey(e.question);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(e);
  }
  const sameQuestion = [];
  for (const [key, list] of byKey) {
    const paths = new Set(list.map((e) => e.ownerPath));
    if (list.length > 1) sameQuestion.push({ key, question: list[0].question, pageCount: paths.size, pages: sortEntries(list).map(view) });
  }
  sameQuestion.sort((a, b) => b.pages.length - a.pages.length || a.question.localeCompare(b.question));
  const nearDuplicates = [];
  const reps = [...byKey.values()].map((list) => sortEntries(list)[0]);
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      const x = reps[i], y = reps[j];
      if (x.parentId === y.id || y.parentId === x.id) continue;
      const n = nearDuplicate(x.question, y.question);
      if (n.near) nearDuplicates.push({ similarity: n.similarity, contained: n.contained, a: view(x), b: view(y), aPages: byKey.get(questionKey(x.question)).map(view), bPages: byKey.get(questionKey(y.question)).map(view) });
    }
  }
  nearDuplicates.sort((p, q) => q.similarity - p.similarity || p.a.question.localeCompare(q.a.question));
  const noPage = sortEntries(live.filter((e) => LIVE.includes(e.status) && (!e.ownerPath || !e.ownerPageId))).map(view);
  const flagged = sortEntries(live.filter((e) => e.flag)).map((e) => ({ ...view(e), nearDuplicates: e.flag.nearDuplicates }));
  return {
    sameQuestion, nearDuplicates, noPage, flagged,
    threshold: NEAR_DUPLICATE_THRESHOLD,
    counts: { questions: live.length, sameQuestion: sameQuestion.length, nearDuplicates: nearDuplicates.length, noPage: noPage.length, flagged: flagged.length },
  };
}

// Per owner page, its entries in order: [{path, pageId, entries}] (home first; no page last).
function pagesOf(all, opts = {}) {
  const list = sortEntries(all.filter((e) => opts.includeRetired || e.status !== "retired"));
  const out = [];
  for (const e of list) {
    let p = out[out.length - 1];
    if (!p || p.path !== e.ownerPath) { p = { path: e.ownerPath, pageId: e.ownerPageId, entries: [] }; out.push(p); }
    if (!p.pageId && e.ownerPageId) p.pageId = e.ownerPageId;
    p.entries.push(e);
  }
  return out;
}

// What a tool returns for one entry.
const entryView = (e) => ({
  id: e.id, question: e.question, answer: e.answer, links: answerLinks(e.answer), ownerPath: e.ownerPath, ownerPageId: e.ownerPageId,
  order: e.order, status: e.status, source: e.source, slugs: e.slugs, parentId: e.parentId, section: e.section,
  flag: e.flag, updatedAt: e.updatedAt, updatedByEmail: e.updatedByEmail,
});

// ── One-way sync to WordPress (ticket fAppe7i1v2DIeG6vL5iS) ──────────────────────────────────────
// The bank is the only place a question changes; the console pushes each change to the ph_faq
// post type on personalisationhub.com (ph-website/snippets/ph-industry-enhancements/faq-entries.php,
// REST ph-faq/v1) as the ph-mcp user, keyed by ph_bank_id = the entry's id. Nothing is read back
// into the bank: an entry edited in WordPress is overwritten from here (the drift check).
// The server side is functions/site-questions-sync.js; these are its pure rules, which the
// Question bank page uses too.
//   siteQuestionPages/{wpPageId}: {synced (bool), path, setBy, setAt}: a page whose FAQ section
//     has moved to the loop grid is "synced" (set by set_site_question_page_sync, admin only).
//     Only entries owned by a synced page are pushed; every other entry is console-only.
//   siteQuestionSync/{entryId}: {state, reason, hash, wpPostId, syncedAt, attemptedAt, attempts,
//     cacheRefresh}: what the last push of that entry did (state: synced, pending, failed).
//   siteQuestionSyncLog/{id}: {at, kind (push, unpublish, drift, refused, failed), entryId, bankId,
//     pageId, changes, reason, by}: what changed on WordPress and why.
const SYNC_STATES = ["synced", "pending", "failed", "console-only"];
const SYNC_LABELS = { synced: "Synced", pending: "Pending", failed: "Sync failed", "console-only": "Console only" };
const SYNC_SITE = "https://personalisationhub.com";
const SYNC_USER = "ph-mcp";
// Approved and published entries are on the page; retired ones are unpublished; proposed never leave the console.
const PUSHED_STATUSES = ["approved", "published"];

const htmlEsc = (s) => str(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const wpLinkOk = (href) => /^(https:\/\/[^\s"<>]+|\/[^\s"<>]*)$/.test(str(href));
// The entry's content as WordPress stores it: faq_answer_html() in faq-entries.php, ported. Paragraphs
// on blank lines, [text](url) links as <a>, everything else escaped.
function wpAnswerHtml(text) {
  const paras = str(text).replace(/\r\n?/g, "\n").trim().split(/\n\s*\n/);
  const out = [];
  for (const raw of paras) {
    const p = raw.replace(/\s*\n\s*/g, " ").trim();
    if (!p) continue;
    let html = "", at = 0;
    for (const m of p.matchAll(/\[([^\[\]]+)\]\(([^()\s]+)\)/g)) {
      html += htmlEsc(p.slice(at, m.index));
      html += wpLinkOk(m[2]) ? `<a href="${htmlEsc(m[2])}">${htmlEsc(m[1])}</a>` : htmlEsc(m[1]);
      at = m.index + m[0].length;
    }
    out.push(`<p>${html}${htmlEsc(p.slice(at))}</p>`);
  }
  return out.join("\n");
}
// Content compared without caring how WordPress spelt an entity or wrapped a line.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
function normaliseHtml(html) {
  return str(html)
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m))
    .replace(/[‘’]/g, "'").replace(/[“”]/g, "\"")
    .replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
}

// The synced page ids from siteQuestionPages docs [{id, synced}] -> Set of numbers.
function syncedPageIds(pages) {
  return new Set((pages || []).filter((p) => p && p.synced === true).map((p) => Number(p.id)).filter((n) => Number.isInteger(n) && n > 0));
}

// Does the bank want this entry on WordPress? "publish", "unpublish" (retired, after it was on a
// synced page) or "console-only" (proposed, no owner page id, or the page is not synced).
function syncIntent(e, synced) {
  if (!e.ownerPageId || !synced.has(e.ownerPageId)) return e.status === "retired" ? "unpublish-if-present" : "console-only";
  if (e.status === "retired") return "unpublish";
  return PUSHED_STATUSES.includes(e.status) ? "publish" : "console-only";
}

// What the upsert route is sent for an entry (faq_validate's input).
function wpPayload(e, all) {
  const parent = e.parentId ? (all || []).find((o) => o.id === e.parentId) : null;
  return {
    bank_id: e.id, question: e.question, answer: e.answer, owner_page_id: String(e.ownerPageId), order: String(e.order),
    parent_bank_id: parent && parent.status !== "retired" ? parent.id : "", status: "publish",
  };
}

// A short hash of what is pushed, so an unchanged entry is not pushed again (FNV-1a, hex).
function syncHash(e) {
  const s = JSON.stringify([e.question, e.answer, e.ownerPageId, e.order, e.status, e.parentId || ""]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// The differences between the bank entry and the ph_faq entry WordPress returned (faq_view()):
// [{field, bank, wordpress}] over title, content, owner page, order and status. Empty when they match.
function compareRemote(e, view, want = "publish") {
  const diffs = [];
  if (!view) return [{ field: "entry", bank: "present", wordpress: "missing" }];
  const wantStatus = want === "unpublish" ? "draft" : "publish";
  if (want !== "unpublish") {
    // Entity-decoded, as the content is: WordPress may store "&" in a title as "&amp;".
    if (normaliseHtml(view.question) !== normaliseHtml(e.question)) diffs.push({ field: "title", bank: e.question, wordpress: str(view.question) });
    if (normaliseHtml(view.answer_html) !== normaliseHtml(wpAnswerHtml(e.answer))) diffs.push({ field: "content", bank: wpAnswerHtml(e.answer), wordpress: str(view.answer_html) });
    if (Number(view.owner_page_id) !== e.ownerPageId) diffs.push({ field: "owner page", bank: e.ownerPageId, wordpress: Number(view.owner_page_id) || null });
    if (Number(view.order) !== e.order) diffs.push({ field: "order", bank: e.order, wordpress: Number(view.order) || null });
  }
  if (str(view.status) !== wantStatus) diffs.push({ field: "status", bank: wantStatus, wordpress: str(view.status) });
  return diffs;
}

// Why the bank's own duplicate check refuses this entry, or "": the same question as another live
// entry (on any page), or a live entry with no owner page path or id. Near-duplicates are only flagged.
function duplicateRefusal(e, report) {
  const same = (report.sameQuestion || []).find((g) => g.pages.some((p) => p.id === e.id));
  const twins = same ? same.pages.filter((p) => p.id !== e.id && PUSHED_STATUSES.includes(p.status)) : [];
  if (twins.length) return `the same question is approved or published on another page too (${twins.map((p) => `${p.id} on ${pageLabel(p.path) || "no page"}`).join(", ")}): keep one owner page`;
  if ((report.noPage || []).some((p) => p.id === e.id)) return "it has no owner page path or WordPress page id";
  return "";
}

// The plan for a run over `entries` (all normalised bank entries, or one page's / one entry's with
// `all` the whole bank), the ph_faq entries WordPress listed (`remote`, faq_view() shapes) and the
// synced pages. Each action: {kind: "upsert" | "unpublish" | "refuse" | "skip" | "console-only",
// id, bankId, pageId, reason, changes}. `drift: true` marks a WordPress entry that differed from
// the bank although the bank had not changed (someone edited WordPress).
// opts: {all, synced (Set), lastHash (id -> hash of the last synced push), wpOnly (also handle
//   remote entries no bank entry owns: no bank id, or a bank id not in the bank)}.
function planSync(entries, remote, opts = {}) {
  const all = opts.all || entries;
  const synced = opts.synced || new Set();
  const lastHash = opts.lastHash || {};
  const report = duplicateReport(all);
  const byBank = new Map(); // bank id -> every ph_faq entry carrying it
  for (const v of remote || []) if (v && v.bank_id) { const k = str(v.bank_id); if (!byBank.has(k)) byBank.set(k, []); byBank.get(k).push(v); }
  const actions = [];
  for (const e of entries) {
    const intent = syncIntent(e, synced);
    const { keep: view, extras } = keeperOf(byBank.get(e.id), e.ownerPageId);
    const base = { id: e.id, bankId: e.id, pageId: e.ownerPageId, path: e.ownerPath, wpPostId: view ? view.id : null };
    // One bank id, one ph_faq entry: any other published entry with the same bank id (two pushes that
    // raced) is unpublished by its post id, never deleted, and the run says so.
    for (const x of extras) actions.push(duplicatePostAction(e.id, x, view));
    if (intent === "console-only") {
      const why = e.status === "proposed" ? "proposed: not yet approved" : !e.ownerPageId ? "no WordPress page id" : "its page is not synced";
      // On WordPress from an earlier push (moved off a synced page, or its page stopped syncing): take it off.
      if (view && view.status === "publish") actions.push({ ...base, byPost: true, kind: "unpublish", reason: `not pushed any more (${why})`, changes: [{ field: "status", bank: "draft", wordpress: view.status }] });
      else actions.push({ ...base, kind: "console-only", reason: why });
      continue;
    }
    if (intent === "unpublish" || intent === "unpublish-if-present") {
      if (view && view.status !== "draft") actions.push({ ...base, byPost: true, kind: "unpublish", reason: "retired", changes: [{ field: "status", bank: "draft", wordpress: view.status }] });
      else if (intent === "unpublish") actions.push({ ...base, kind: "skip", reason: view ? "retired and already unpublished" : "retired and never pushed" });
      else actions.push({ ...base, kind: "console-only", reason: "retired" });
      continue;
    }
    const refusal = duplicateRefusal(e, report);
    if (refusal) { actions.push({ ...base, kind: "refuse", reason: `Refused by the duplicate check: ${refusal}.` }); continue; }
    const changes = compareRemote(e, view, "publish");
    if (!changes.length) { actions.push({ ...base, kind: "skip", reason: "already matches WordPress" }); continue; }
    const drift = Boolean(view) && lastHash[e.id] === syncHash(e);
    actions.push({ ...base, kind: "upsert", reason: !view ? "not on WordPress yet" : drift ? "edited in WordPress: overwritten from the bank" : "changed in the bank", changes, drift });
  }
  if (opts.wpOnly) {
    const known = new Set(all.map((e) => e.id));
    for (const v of remote || []) {
      if (!v || v.status === "draft") continue;
      if (!v.bank_id) actions.push({ id: null, bankId: "", wpPostId: v.id, byPost: true, pageId: Number(v.owner_page_id) || null, kind: "unpublish", reason: "no bank id: unpublished, not deleted", drift: true, changes: [{ field: "status", bank: "draft", wordpress: v.status }] });
      else if (!known.has(str(v.bank_id))) actions.push({ id: null, bankId: str(v.bank_id), wpPostId: v.id, byPost: true, pageId: Number(v.owner_page_id) || null, kind: "unpublish", reason: "not in the bank: unpublished, not deleted", drift: true, changes: [{ field: "status", bank: "draft", wordpress: v.status }] });
    }
  }
  return actions;
}

// Of the ph_faq entries sharing one bank id, the one the sync keeps: a published one on the bank's
// owner page first, then any published one, then the lowest post id. The others that are still
// published are `extras` (a draft is already off the page and is left alone).
function keeperOf(views, ownerPageId) {
  const list = (views || []).filter(Boolean);
  if (!list.length) return { keep: null, extras: [] };
  const rank = (v) => (v.status === "publish" ? 0 : 2) + (Number(v.owner_page_id) === Number(ownerPageId) ? 0 : 1);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b) || Number(a.id) - Number(b.id));
  const keep = sorted[0];
  return { keep, extras: sorted.slice(1).filter((v) => v.status !== "draft") };
}

// The action that unpublishes one extra ph_faq entry for a bank id (by post id; no bank entry's
// record is touched, so `id` is null).
function duplicatePostAction(bankId, v, keep) {
  return { id: null, bankId: str(bankId), wpPostId: v.id, byPost: true, pageId: Number(v.owner_page_id) || null, kind: "unpublish", reason: `a second ph_faq entry for the same bank id${keep ? ` (kept post ${keep.id})` : ""}: unpublished, not deleted`, drift: false, changes: [{ field: "status", bank: "draft", wordpress: v.status }] };
}

// "16 Dec 2026, 3:12 pm" in Sydney time (AEDT/AEST), for the page and the tools.
function sydneyTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Parts, not a locale string: browsers spell months and "pm" differently ("June", "p.m.").
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Sydney", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(d)) parts[p.type] = p.value;
  const h = Number(parts.hour) % 24;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(parts.month) - 1];
  return `${Number(parts.day)} ${month} ${parts.year}, ${h % 12 || 12}:${parts.minute} ${h < 12 ? "am" : "pm"} Sydney`;
}

// An entry's sync state as the page and get_sync_status show it: the stored record when the
// entry is pushed, else console-only.
function syncStateOf(e, record, synced) {
  const intent = syncIntent(e, synced);
  if (intent === "console-only" || (intent === "unpublish-if-present" && !(record && record.wpPostId))) return { state: "console-only", reason: "", syncedAt: null };
  const r = record || {};
  const state = SYNC_STATES.includes(r.state) ? r.state : "pending";
  return { state, reason: str(r.reason), syncedAt: r.syncedAt || null, cacheRefresh: r.cacheRefresh || null };
}

module.exports = { STATUSES, STATUS_LABELS, SOURCE_KINDS, SOURCE_LABELS, SECTIONS, NEAR_DUPLICATE_THRESHOLD, MIN_TOKENS, MIN_SHORT_TOKENS, MAX_EXTRA_WORDS, PRODUCT_NAME_WORDS, SQ_LIMITS, STOP_WORDS, questionTokens, questionKey, similarity, nearDuplicate, answerLinks, sitePath, linksTo, pageLabel, sourceText, normaliseEntry, sortEntries, filterEntries, nearDuplicatesOf, entryFromInput, duplicateReport, pagesOf, entryView, SYNC_STATES, SYNC_LABELS, SYNC_SITE, SYNC_USER, PUSHED_STATUSES, wpAnswerHtml, normaliseHtml, syncedPageIds, syncIntent, wpPayload, syncHash, compareRemote, duplicateRefusal, planSync, keeperOf, duplicatePostAction, sydneyTime, syncStateOf };
