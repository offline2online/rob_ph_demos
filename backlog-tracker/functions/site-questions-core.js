// GENERATED from public/js/site-questions-core.js by test/site-questions-core-copy.mjs.
// Do not edit: change the source and run  node test/site-questions-core-copy.mjs --write
"use strict";
// Support › Question bank (ticket T0b8wsoUHxdQnsJwr4Hm): the master copy of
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
//     "search-query" (ref: the search as typed in the Monday rankings check), "existing-page"
//     (ref: the page it was imported from) or "release" (ref: the release id, release-help.js)}, slugs (the industry or topic slugs it serves),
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
// - Every new question, reworded question or answer, changed source and retirement is fact checked
//   before it is published (ticket 5ZkQWpBtUpTQusW0MyrT): see "The fact check gate" below.
// - Only the one-off import of what the site prints today writes published entries directly,
//   and it is not refused for equal questions: the duplicate report shows them.

const { VENDORS, VIS_INDUSTRY_NAMES, isIndustrySlug } = require("./visibility-core");

const STATUSES = ["proposed", "approved", "published", "retired"];
const STATUS_LABELS = { proposed: "Proposed", approved: "Approved", published: "Published", retired: "Retired" };
const SOURCE_KINDS = ["visibility", "search-query", "existing-page", "release"];
const SOURCE_LABELS = { visibility: "Visibility question", "search-query": "Search query", "existing-page": "Existing page", release: "Release" };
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

// ── The fact check gate (ticket 5ZkQWpBtUpTQusW0MyrT) ────────────────────────────────────────────
// Agents add, reword and retire questions on their own, but nothing they change reaches the website
// until the top Claude model has checked it against its sources, in a run other than the writer's.
// An entry also stores:
//   industry: a website industry slug (visibility-core.js) or ALL_INDUSTRIES. Data only.
//   sources: [{kind (SOURCE_TYPES), url, title, publisher}]: what the answer's facts rest on. Not
//     `source`, which is where the question came from.
//   approval {hash, kind: "review" | "owner" | "legacy" | "not-live", model, at}: why the top-level
//     text may be on the website. hash is that text's (textHash); the sync pushes nothing whose
//     hash differs. "legacy" is what was live before the gate, kept live whatever its check says.
//   review {hash, result, reason, model, runId, by, checkedAt, sourceChecks, competitors} and
//   decision {hash, decision, comment, by, at}: the last fact check of, and the owner's last decision
//     on, the top-level text. Either counts only while its hash is the text's, so an edit needs a new check.
//   author {runId, model, by, at, why}: who last wrote the top-level text (null for the import).
//   pending: null, or the change that waits, over the live entry: {changes: {field: value},
//     retire, author, hash, flag, review, decision}. The top-level fields stay the LIVE version, so
//     every reader of them (the sync, the duplicate report, ph-website's faq-bank-push.mjs) keeps
//     showing it. On a proposed entry, which is not live, text is edited in place and pending only
//     holds the status asked for.
// A change publishes when its exact text has a pass and nothing holds it. It is held for the owner,
// whatever the check says, when it names a competitor or has no source; a check can also refer it
// (needs-rob). A held change publishes when the owner approves that exact text; a failed one never.
//   verdicts: [{hash, review, decision}]: what stands against, or for, a text by its hash: a row for each
//     text that ever failed, was referred to the owner, had a competitor flagged by a reviewer, or was
//     decided by the owner. review is the strictest one given (fail, then needs-rob, then pass; every flagged
//     name kept), decision the owner's latest. A row outlives edits, withdrawals and publishing, so a later
//     pass of the same text, or typing it again, never undoes a fail, a hold or a rejection; the
//     owner's approval of a text also still counts when that exact text comes back.
//   pending.offPage: a page change that takes a live question off the website (takesOffPage) waits like a
//     retirement, with its own hash; changes then hold only the page fields. removal {hash, kind, model,
//     at, pageId}: the approval of the last such change; the sync takes a live question off only with it.
//   siteQuestionHistory/{id}: {entryId, at, seq, event, before, after, why, by, agent, review, decision, hash}.
//   historySeq: how many numbered events the entry has; seq is an event's own number (newestFirst).
const ALL_INDUSTRIES = "all-industries";
const isQuestionIndustry = (v) => v === ALL_INDUSTRIES || isIndustrySlug(v);
const questionIndustryLabel = (v) => (v === ALL_INDUSTRIES ? "All industries" : VIS_INDUSTRY_NAMES[v] || str(v));
const SOURCE_TYPES = ["help-article", "product-doc", "external"];
const SOURCE_TYPE_LABELS = { "help-article": "Help article", "product-doc": "Product documentation", external: "External" };
const REVIEW_RESULTS = ["pass", "fail", "needs-rob"];
const GATE_LABELS = { clear: "Passed", "needs-review": "Not checked", held: "Held for Rob", failed: "Failed", rejected: "Sent back" };
const MARK_LABELS = { failed: "Failed", "needs-rob": "Needs Rob", "no-source": "No source", competitor: "Names a competitor", unchecked: "Not checked", rejected: "Sent back" };
const GATE_LIMITS = { sources: 10, url: 500, title: 200, publisher: 120, why: 500, reason: 1000, runId: 120, model: 80, checks: 20, note: 300, competitors: 10, comment: 1000 };
const HELP_CENTRE_RE = /^https:\/\/(?:www\.)?personalisationhub\.com\/support-centre\/[^\s]+$/i;
// Other companies whose name holds a tracked vendor's alias (visibility-core.js, VENDORS).
const NOT_COMPETITORS = ["onq solutions", "onq marketing"];
// The fields a waiting change can hold.
const CHANGE_FIELDS = ["question", "answer", "sources", "ownerPath", "ownerPageId", "order", "parentId", "status"];
// The fields a page change that takes a question off the website holds.
const PAGE_FIELDS = ["ownerPath", "ownerPageId", "order"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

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

// The tracked competitors a text names, by vendor name: any alias in visibility-core.js, for every
// group, as whole words in any case, a hyphen read as a space (so a link to /broadsign-alternative/ counts).
const plainWords = (v) => ` ${str(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
function competitorsIn(text) {
  let t = plainWords(text);
  for (const n of NOT_COMPETITORS) t = t.split(` ${n} `).join(" ");
  return Object.values(VENDORS).filter((v) => v.aliases.some((a) => t.includes(plainWords(a)))).map((v) => v.name);
}

// ── A competitor's question sits on its own comparison page (ticket q7L6Cy5Gm5tngSw6Ri1B, 29 Dec 2026) ──
// Rob: a question that names a competitor belongs on that competitor's own page, never on a feature or
// industry page. The competitors with a comparison page: {name, page, aliases}. A new comparison page is
// a line here. planned: the page is not built yet; the rules are the same, and the website's own test does not look for it. Criteo has a page but is not here: it may be a partner (visibility-core.js, ALSO_NAMED).
// integration: published pages name it as a system Personalisation Hub connects to, so an answer may name
// it anywhere; a question that names it still belongs on its page.
const rival = (key, page) => ({ name: VENDORS[key].name, page, aliases: VENDORS[key].aliases });
const RIVAL_PAGES = [
  rival("broadsign", "/broadsign-alternative/"), rival("onq", "/onq-digital-alternative/"),
  rival("fusion", "/fusion-signage-alternative/"), rival("engagis", "/engagis-alternative/"),
  rival("dynamicyield", "/dynamic-yield-alternatives/"), rival("emarsys", "/emarsys-alternatives/"),
  rival("moengage", "/moengage-alternatives/"), { ...rival("salesforce", "/salesforce-marketing-cloud-alternatives/"), integration: true },
  { ...rival("qminder", "/qminder-alternatives/"), planned: true },
  { ...rival("qmatic", "/qmatic-alternatives/"), planned: true },
  { ...rival("waitwhile", "/waitwhile-alternatives/"), planned: true },
  { ...rival("booxi", "/booxi-alternatives/"), planned: true },
  { ...rival("qudini", "/qudini-alternatives/"), planned: true },
  { name: "OptiSigns", page: "/optisigns-alternatives/", aliases: ["OptiSigns", "Opti Signs"] },
  { name: "Yodeck", page: "/yodeck-alternatives/", aliases: ["Yodeck"] },
  { name: "ScreenCloud", page: "/screencloud-alternatives/", aliases: ["ScreenCloud", "Screen Cloud"] },
  { name: "Bloomreach", page: "/bloomreach-alternatives/", aliases: ["Bloomreach"] },
  { name: "Braze", page: "/braze-alternatives/", aliases: ["Braze"] },
];
// The pages that compare vendors: "<vendor>-alternative(s)", "<vendor>-vs-<vendor>" and the "best ..." guides.
// Every other page, so a new feature or industry page too, may not own a question naming a competitor.
const isComparisonPage = (path) => /^\/(?:[a-z0-9-]+-alternatives?|[a-z0-9-]+-vs-[a-z0-9-]+|best-[a-z0-9-]+)\/$/.test(str(path));
function rivalsIn(text) {
  let t = plainWords(text);
  for (const n of NOT_COMPETITORS) t = t.split(` ${n} `).join(" ");
  return RIVAL_PAGES.filter((v) => v.aliases.some((a) => t.includes(plainWords(a))));
}
// Where a question belongs when its own words name competitors: the one's page, "" when it names none or several.
function rivalPageFor(question) {
  const named = rivalsIn(question);
  return named.length === 1 ? named[0].page : "";
}
// Why this page may not own the question, or "" when it may. No owner page yet is fine.
function rivalPageProblem({ question, answer, ownerPath }) {
  if (!ownerPath) return "";
  const asked = rivalsIn(question), named = asked.length ? asked : rivalsIn(answer).filter((v) => !v.integration);
  if (!named.length) return "";
  const pages = named.map((v) => `${v.page} (${v.name})`).join(", ");
  if (!isComparisonPage(ownerPath)) return `it names ${named.map((v) => v.name).join(", ")}, and a question that names a competitor belongs on that competitor's comparison page, never on ${ownerPath}: set ownerPath to ${pages}, or leave the name out.`;
  if (asked.length === 1 && /-alternatives?\/$/.test(ownerPath) && ownerPath !== asked[0].page) return `it asks about ${asked[0].name}, so it belongs on ${pages}, not on ${ownerPath}.`;
  return "";
}

// What a fact check is of: the question, answer, sources and whether it is a retirement or a move off
// the website (and to where). 53 bits (cyrb53), hex: any edit to them changes it. Order, an owner
// page that keeps it on the website, and tags are not facts.
function textHash(e) {
  const s = JSON.stringify([str(e.question), str(e.answer), (e.sources || []).map((x) => [x.kind, x.url, x.publisher || ""]), e.status === "retired" || (e.offPage ? `off:${e.ownerPageId || "none"}` : false)]);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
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

// The Help Centre articles an answer links to, as full addresses.
function helpLinks(answer) {
  return [...new Set(answerLinks(answer).map((l) => (l.href.startsWith("/") ? `https://personalisationhub.com${l.href}` : l.href)).filter((u) => HELP_CENTRE_RE.test(u)))];
}
const httpsUrl = (v) => { try { const u = new URL(str(v).trim()); return u.protocol === "https:" && !u.username && !u.password && u.href.length <= GATE_LIMITS.url ? u.href : ""; } catch { return ""; } };
// The sources argument -> {errors, sources}.
function cleanSources(v) {
  const errors = [], sources = [];
  if (!Array.isArray(v)) return { errors: ["sources is a list of {kind, url, title, publisher}."], sources };
  if (v.length > GATE_LIMITS.sources) errors.push(`at most ${GATE_LIMITS.sources} sources.`);
  for (const x of v) {
    const kind = str(x && x.kind), url = httpsUrl(x && x.url);
    const title = str(x && x.title).trim().slice(0, GATE_LIMITS.title), publisher = str(x && x.publisher).trim().slice(0, GATE_LIMITS.publisher);
    if (!SOURCE_TYPES.includes(kind)) errors.push(`a source's kind is one of ${SOURCE_TYPES.join(", ")}.`);
    else if (!url) errors.push(`source "${str(x && x.url).slice(0, 80)}" must be a full https:// address.`);
    else if (kind === "help-article" && !HELP_CENTRE_RE.test(url)) errors.push(`help-article source ${url} is not a personalisationhub.com/support-centre/ page.`);
    else if (kind === "external" && !publisher) errors.push(`external source ${url} needs its publisher.`);
    else if (!sources.some((s) => s.url === url)) sources.push({ kind, url, title, publisher });
  }
  return { errors, sources };
}
// The industry tag for an entry that has none: its owner page's (/industries/<slug>/), else the one
// industry slug it serves, else all industries.
function defaultIndustry(e) {
  const m = /^\/industries\/([a-z-]+)\/$/.exec(str(e.ownerPath));
  if (m && isIndustrySlug(m[1])) return m[1];
  const own = cleanSlugs(e.slugs).filter(isIndustrySlug);
  return own.length === 1 ? own[0] : ALL_INDUSTRIES;
}
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
const strList = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const readSources = (v) => (Array.isArray(v) ? v.filter((s) => s && s.url).map((s) => ({ kind: SOURCE_TYPES.includes(s.kind) ? s.kind : "external", url: str(s.url), title: str(s.title), publisher: str(s.publisher) })) : []);
const readAuthor = (v) => (obj(v) ? { runId: str(v.runId), model: str(v.model), by: str(v.by), at: ts(v.at), why: str(v.why) } : null);
const readReview = (v) => (obj(v) && REVIEW_RESULTS.includes(v.result) ? {
  hash: str(v.hash), result: v.result, reason: str(v.reason), model: str(v.model), runId: str(v.runId), by: str(v.by), checkedAt: ts(v.checkedAt),
  sourceChecks: (Array.isArray(v.sourceChecks) ? v.sourceChecks : []).map((c) => ({ url: str(c && c.url), supports: Boolean(c && c.supports === true), note: str(c && c.note) })), competitors: strList(v.competitors),
} : null);
const readDecision = (v) => (obj(v) && ["approved", "rejected"].includes(v.decision) ? { hash: str(v.hash), decision: v.decision, comment: str(v.comment), by: str(v.by), at: ts(v.at) } : null);
const readFlag = (f) => (f && Array.isArray(f.nearDuplicates) && f.nearDuplicates.length
  ? { nearDuplicates: f.nearDuplicates.map((n) => (n.contained ? { id: str(n.id), similarity: Number(n.similarity) || 0, contained: true } : { id: str(n.id), similarity: Number(n.similarity) || 0 })) } : null);
function readPending(v) {
  if (!obj(v)) return null;
  const from = obj(v.changes) || {}, changes = {};
  for (const k of CHANGE_FIELDS) if (from[k] !== undefined) changes[k] = k === "sources" ? readSources(from[k]) : from[k];
  return { changes, retire: v.retire === true, offPage: v.offPage === true, author: readAuthor(v.author), hash: str(v.hash), flag: readFlag(v.flag), review: readReview(v.review), decision: readDecision(v.decision) };
}

// Two checks of one text -> the one that stands: the stricter result (the later one when equal), with
// every competitor either named.
const STRICTNESS = { pass: 0, "needs-rob": 1, fail: 2 };
function strictest(a, b) {
  if (!a || !b) return a || b || null;
  const d = STRICTNESS[a.result] - STRICTNESS[b.result];
  const top = d > 0 || (d === 0 && str(a.checkedAt) >= str(b.checkedAt)) ? a : b;
  return { ...top, competitors: [...new Set([...a.competitors, ...b.competitors])] };
}
const latest = (a, b) => (!a || !b ? a || b || null : str(a.at) >= str(b.at) ? a : b);
// The verdict rows of an entry: the stored ones and what its current checks and decisions say. A plain
// pass leaves no row, so a text that only passed is checked again when it comes back.
function verdictRows(stored, checks, decisions) {
  const rows = new Map();
  const row = (h) => rows.get(h) || rows.set(h, { hash: h, review: null, decision: null }).get(h);
  for (const v of checks) if (v) { const w = row(v.hash); w.review = strictest(w.review, v); }
  for (const v of decisions) if (v) { const w = row(v.hash); w.decision = latest(w.decision, v); }
  for (const v of Array.isArray(stored) ? stored : []) {
    if (!obj(v) || !v.hash) continue;
    const w = row(str(v.hash)); w.review = strictest(w.review, readReview(v.review)); w.decision = latest(w.decision, readDecision(v.decision));
  }
  return [...rows.values()].filter((w) => w.decision || (w.review && (w.review.result !== "pass" || w.review.competitors.length)));
}
// The rows as stored: shorter, since an entry keeps every one.
const storedVerdicts = (e) => e.verdicts.map((w) => ({ hash: w.hash, decision: w.decision, review: w.review ? { ...w.review, reason: w.review.reason.slice(0, GATE_LIMITS.note), sourceChecks: w.review.sourceChecks.filter((c) => c.supports).map((c) => ({ url: c.url, supports: true, note: "" })) } : null }));
// What other entries hold against a text (a failed answer added again as a new question): their row
// for its hash, without an approval, which is for that entry only. -> [row] or [].
function verdictsElsewhere(hash, e, all) {
  if (e && e.verdicts.some((w) => w.hash === hash)) return [];
  let review = null, decision = null;
  for (const o of all) for (const w of o.id === (e && e.id) ? [] : o.verdicts || []) if (w.hash === hash) { review = strictest(review, w.review); decision = latest(decision, w.decision); }
  if (decision && decision.decision !== "rejected") decision = null;
  return decision || (review && (review.result !== "pass" || review.competitors.length)) ? [{ hash, review, decision }] : [];
}

// A stored entry, read defensively. Each check and decision on it is the one that stands for its text.
function normaliseEntry(id, d) {
  const x = d || {};
  const pending = readPending(x.pending), own = readReview(x.review), decided = readDecision(x.decision);
  const verdicts = verdictRows(x.verdicts, [own, pending && pending.review], [decided, pending && pending.decision]);
  const stands = (r, field) => { const w = r && verdicts.find((v) => v.hash === r.hash); return (w && w[field]) || r; };
  if (pending) { pending.review = stands(pending.review, "review"); pending.decision = stands(pending.decision, "decision"); }
  const source = x.source && typeof x.source === "object" ? { kind: SOURCE_KINDS.includes(x.source.kind) ? x.source.kind : "existing-page", ref: str(x.source.ref) } : { kind: "existing-page", ref: "" };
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
    flag: readFlag(x.flag),
    industry: isQuestionIndustry(x.industry) ? x.industry : defaultIndustry(x),
    sources: readSources(x.sources),
    approval: obj(x.approval) && x.approval.hash ? { hash: str(x.approval.hash), kind: str(x.approval.kind), model: str(x.approval.model), at: ts(x.approval.at) } : null,
    removal: obj(x.removal) && x.removal.hash ? { hash: str(x.removal.hash), kind: str(x.removal.kind), model: str(x.removal.model), at: ts(x.removal.at), pageId: Number(x.removal.pageId) || null } : null,
    review: stands(own, "review"),
    decision: stands(decided, "decision"),
    verdicts,
    author: readAuthor(x.author),
    pending,
    updatedAt: ts(x.updatedAt),
    updatedByEmail: str(x.updatedByEmail),
  };
}

// The entry as it would be once its waiting change is published (itself when nothing waits).
function candidateOf(e) {
  if (!e.pending) return e;
  return { ...e, ...e.pending.changes, ...(e.pending.retire ? { status: "retired" } : {}), ...(e.pending.offPage ? { offPage: true } : {}) };
}
// Does a waiting change leave the text alone (a retirement, or a page change that takes it off the website)?
const isTakedown = (p) => Boolean(p && (p.retire || p.offPage));
// Would this page change take a live question off the website: to no page, or from a synced page to
// one that is not? `synced` is the synced page ids.
function takesOffPage(e, to, synced) {
  if (!LIVE.includes(e.status) || !e.ownerPageId || to.ownerPageId === e.ownerPageId) return false;
  return !to.ownerPageId || (synced.has(e.ownerPageId) && !synced.has(to.ownerPageId));
}
// The fact check of, the owner's decision on, and the author of, the candidate's exact text.
const forText = (e, field) => {
  const h = textHash(candidateOf(e));
  const w = (e.verdicts || []).find((v) => v.hash === h);
  return (w && w[field]) || [e.pending && e.pending[field], e[field]].find((r) => r && r.hash === h) || null;
};
const reviewOf = (e) => forText(e, "review");
const decisionOf = (e) => forText(e, "decision");
const authorOf = (e) => (e.pending && e.pending.author) || e.author || null;

// The sources a text has, given its check: its own, plus a Help Centre link in the answer the
// reviewer confirmed supports it.
function countedSources(e, review) {
  const ok = new Set(((review && review.sourceChecks) || []).filter((c) => c.supports).map((c) => c.url));
  return [...e.sources.map((s) => s.url), ...helpLinks(e.answer).filter((u) => ok.has(u))];
}
// Why a text waits for the owner whatever its check says (a name a reviewer flagged in any text of this
// question counts in every later one that still has it): [{kind: "competitor", names} | {kind: "no-source"}].
function holdReasons(e, review) {
  const text = `${e.question} ${e.answer}`, words = plainWords(text);
  const flagged = (e.verdicts || []).flatMap((w) => (w.review ? w.review.competitors : [])).filter((n) => plainWords(n).trim() && words.includes(plainWords(n)));
  const names = [...new Set([...competitorsIn(text), ...((review && review.competitors) || []), ...flagged])];
  return [...(names.length ? [{ kind: "competitor", names }] : []), ...(countedSources(e, review).length ? [] : [{ kind: "no-source" }])];
}
// Where the candidate stands: {state, hash, review, decision, holds, readyForDecision}.
//   clear: may publish. needs-review: no check of this exact text yet. failed, rejected: back to the
//   agent. held: waits for the owner (readyForDecision once it has been checked).
function gateOf(e) {
  const c = candidateOf(e), review = reviewOf(e), decision = decisionOf(e);
  const holds = holdReasons(c, review);
  if (review && review.result === "needs-rob") holds.push({ kind: "needs-rob" });
  let state;
  if (review && review.result === "fail") state = "failed";
  else if (decision && decision.decision === "rejected") state = "rejected";
  else if (holds.length) state = review && decision && decision.decision === "approved" ? "clear" : "held";
  else state = review ? "clear" : "needs-review";
  return { state, hash: textHash(c), review, decision, holds, readyForDecision: state === "held" && Boolean(review) };
}
// What the last check of the top-level text says about it, for a live question: [] when it passed
// with a source and no competitor, or the owner approved that text; else "failed", "rejected" (the owner
// sent it back), "needs-rob", "unchecked", "no-source", "competitor". Marks never take a question off the website.
function marksOf(e) {
  const own = { ...e, pending: null }, review = reviewOf(own), decision = decisionOf(own);
  const out = [];
  if (decision && review && review.result !== "fail") {
    if (decision.decision === "approved") return out;
    out.push("rejected");
  }
  if (!review) out.push("unchecked");
  else if (review.result === "fail") out.push("failed");
  else if (review.result === "needs-rob") out.push("needs-rob");
  const holds = holdReasons(e, review).map((h) => h.kind);
  return out.concat(["no-source", "competitor"].filter((k) => holds.includes(k)));
}
const isLive = (e) => LIVE.includes(e.status);
// Does something wait to be published: a pending change, or a proposed entry?
const isWaiting = (e) => Boolean(e.pending) || e.status === "proposed";
// Does the reviewer still have to check something here: the change that waits, or live text no one checked?
const needsReview = (e) => e.status !== "retired" && !reviewOf(e) && (isWaiting(e) || isLive(e));
const CHECK_FILTERS = ["needs-review", "held", "failed", "waiting", "passed", "no-source", "competitor"];
function matchesCheck(e, check) {
  if (e.status === "retired") return false;
  const gate = isWaiting(e) ? gateOf(e) : null, marks = marksOf(e);
  if (check === "needs-review") return needsReview(e);
  if (check === "waiting") return isWaiting(e);
  if (check === "held") return Boolean(gate && gate.state === "held");
  if (check === "failed") return gate ? ["failed", "rejected"].includes(gate.state) : marks.includes("failed") || marks.includes("rejected");
  if (check === "passed") return !marks.length;
  return marks.includes(check) || Boolean(gate && gate.holds.some((h) => h.kind === check));
}
// Why the sync must not push (or unpublish) this entry's top-level text, or "".
function approvalRefusal(e) {
  if (e.approval && e.approval.hash === textHash(e)) return "";
  return e.status === "retired" ? "its retirement has no fact check" : "its text has no fact check";
}

// A reviewer's report -> {errors, review}. `isTopModel` says whether a model id is Advanced or above.
function reviewFromInput(input, e, { isTopModel }) {
  const a = input || {}, errors = [];
  const c = candidateOf(e), hash = textHash(c), author = authorOf(e);
  const text = (k, max) => str(a[k]).trim().slice(0, max);
  const model = text("model", GATE_LIMITS.model), runId = text("runId", GATE_LIMITS.runId), reason = text("reason", GATE_LIMITS.reason), result = str(a.result);
  if (e.status === "retired") errors.push(`${e.id} is retired.`);
  if (str(a.hash) !== hash) errors.push(`the text has changed since it was read (hash ${hash}, not ${str(a.hash) || "none"}): read it again and check the text it has now.`);
  if (!REVIEW_RESULTS.includes(result)) errors.push(`result is one of ${REVIEW_RESULTS.join(", ")}.`);
  if (!reason) errors.push("reason is required.");
  if (!isTopModel(model)) errors.push(`model "${model}" is not the top Claude model (Advanced tier or above): the fact check runs on Claude Opus or above.`);
  if (!runId) errors.push("runId is required: an id for this review run.");
  else if (author && author.runId && author.runId === runId) errors.push(`run ${runId} wrote this text: the fact check runs in a separate run.`);
  const links = helpLinks(c.answer), own = c.sources.map((s) => s.url), sourceChecks = [];
  for (const x of Array.isArray(a.sourceChecks) ? a.sourceChecks : []) {
    const url = httpsUrl(x && x.url);
    if (!url) errors.push(`sourceChecks: "${str(x && x.url).slice(0, 80)}" is not a full https:// address.`);
    else if (sourceChecks.length < GATE_LIMITS.checks && !sourceChecks.some((s) => s.url === url)) sourceChecks.push({ url, supports: x.supports === true, note: str(x.note).trim().slice(0, GATE_LIMITS.note) });
  }
  // A retirement (or a move off the website) passes when taking the question off is right; its sources may well not support the answer.
  if (result === "pass" && c.status !== "retired" && !c.offPage) {
    const good = new Set(sourceChecks.filter((x) => x.supports).map((x) => x.url));
    const missing = own.filter((u) => !good.has(u));
    if (missing.length) errors.push(`a pass needs every source opened and supporting the answer; not so for ${missing.join(", ")}.`);
    if (!own.length && !links.some((u) => good.has(u))) errors.push("a pass needs at least one source that supports the answer: with none, the result is needs-rob or fail.");
  }
  const competitors = [...new Set(strList(a.competitors).map((n) => n.trim().slice(0, 80)).filter(Boolean))].slice(0, GATE_LIMITS.competitors);
  return { errors, review: { hash, result, reason, model, runId, sourceChecks, competitors } };
}

// Can the candidate be published now, given the rest of the bank? Things may have moved since it was
// written: another entry may own the question, a parent or a variant may have changed. -> [reasons]
function publishBlockers(e, all) {
  const c = candidateOf(e), others = all.filter((o) => o.id !== e.id), out = [];
  if (c.status === "retired") {
    const kids = others.filter((o) => o.status !== "retired" && o.parentId === e.id);
    if (kids.length) out.push(`it has live variants (${kids.map((o) => o.id).join(", ")})`);
    return out;
  }
  if (!c.ownerPath) out.push("it has no owner page");
  const rivalWhy = c.offPage ? "" : rivalPageProblem(c);
  if (rivalWhy) out.push(rivalWhy.replace(/\.$/, ""));
  const twin = others.find((o) => isLive(o) && questionKey(o.question) === questionKey(c.question));
  if (twin && !(isLive(e) && questionKey(e.question) === questionKey(c.question))) out.push(`${twin.id} already asks the same question on ${pageLabel(twin.ownerPath) || "no page"}`);
  if (c.parentId) {
    const parent = others.find((o) => o.id === c.parentId);
    if (!parent || parent.status === "retired") out.push(`its parent ${c.parentId} is no longer in the Answer Engine`);
    else if (parent.ownerPath && !linksTo(c.answer, parent.ownerPath)) out.push(`it does not link to its parent's page, ${parent.ownerPath}`);
  }
  return out;
}

// ── What waits for the owner (ticket xwMyb9PcQ5lrsIhMBCTz) ───────────────────────────────────────
// The questions the owner is asked about: held, fact checked, and able to be published once approved. A
// waiting change, a proposed question, or a live question whose own text is held (its approval clears its
// marks; the website does not change). The "Needs you" filter, the Staff Kanban review ticket
// (functions/site-questions-review.js) and its review panel (question-review.js) all read this one list.
function ownerQueue(all) {
  return sortEntries(all.filter((e) => e.status !== "retired" && gateOf(e).readyForDecision && !(isWaiting(e) && publishBlockers(e, all).length)));
}
const HOLD_LABELS = { competitor: "Names a competitor", "no-source": "No source", "needs-rob": "Referred by the fact check" };
// One of those as the owner is shown it, bound to its exact text by `hash`.
//   kind: "new" | "change" | "retire" | "off-page" | "live" (on the website already, nothing changes)
//   changed: the text fields that differ from the live version, of question, answer, sources; `live`: that version
function reviewItem(e) {
  const c = candidateOf(e), g = gateOf(e), p = e.pending, author = authorOf(e), live = LIVE.includes(e.status);
  const kind = !live ? "new" : !p ? "live" : p.retire ? "retire" : p.offPage ? "off-page" : "change";
  const changed = kind === "change" ? ["question", "answer", "sources"].filter((k) => !same(e[k], c[k])) : [];
  return {
    id: e.id, hash: g.hash, kind, changed, live: { question: e.question, answer: e.answer, sources: e.sources },
    question: c.question, answer: c.answer, sources: c.sources, links: helpLinks(c.answer), page: kind === "off-page" ? e.ownerPath : c.ownerPath,
    holds: g.holds.map((h) => HOLD_LABELS[h.kind]), reason: g.review ? g.review.reason : "", why: kind !== "live" && author ? author.why : "",
  };
}
function reviewItemTitle(x) {
  const page = pageLabel(x.page) || "its page";
  return { new: "New question", change: `Changed: ${x.changed.join(", ") || "details"}`, retire: `Retire: comes off ${page}`, "off-page": `Comes off ${page}`, live: "On the website now, no change" }[x.kind];
}

// Can a person approve this question on the page, and does that take the owner's decision (decide)?
// Only a text that has been checked and did not fail: a proposed question that passed goes live; a held
// or sent back one, a live one included, takes the account owner. It never replaces the check. -> {can, decide, why}
function approvalFor(e, { owner = false } = {}) {
  const no = (why) => ({ can: false, decide: false, why });
  if (e.status === "retired") return no("It is retired.");
  const g = gateOf(e);
  if (!isWaiting(e) && !(g.review && ["held", "rejected"].includes(g.state))) return no("Nothing is waiting for approval.");
  if (g.state === "failed") return no("It failed its fact check.");
  if (!g.review) return no("It has not been fact checked yet.");
  if (g.state !== "clear") return owner ? { can: true, decide: true, why: "" } : no(g.state === "held" ? "It is held for the account owner." : "It was sent back for changes.");
  if (e.pending) return no("It is approved but cannot be published yet.");
  return { can: true, decide: false, why: "" };
}

// The write for an upsert: `fields` from entryFromInput over candidateOf(existing).
// -> {error} | {set (fields to store), textChanged, offPage, before, after}. `author` {runId, model, by, at, why};
// `synced` the synced page ids (a move off the website waits: takesOffPage).
function planUpsert(existing, fields, flag, author, synced = new Set()) {
  const { source: _s, section: _sec, ...f } = fields;
  if (!existing) return { set: { ...fields, flag, author, pending: null, approval: null, review: null, decision: null }, textChanged: true, before: null, after: f };
  const old = isTakedown(existing.pending) ? existing : candidateOf(existing);
  const textChanged = textHash(fields) !== textHash(old);
  const direct = { slugs: fields.slugs, industry: fields.industry };
  const diff = (from, to) => { const k = Object.keys(to).filter((n) => !same(from[n], to[n])); return { before: Object.fromEntries(k.map((n) => [n, from[n]])), after: Object.fromEntries(k.map((n) => [n, to[n]])) }; };
  const ba = diff(old, f);
  if (!isLive(existing)) {
    const { status, ...text } = f;
    const pending = status === "proposed" ? null : { changes: { status }, retire: false, author: null, hash: textHash(fields), flag: null, review: null, decision: null };
    return { set: { ...text, flag, pending, ...(textChanged ? { author } : {}) }, textChanged, ...ba };
  }
  if (takesOffPage(existing, f, synced)) {
    const waits = existing.pending && !existing.pending.offPage;
    if (textHash(fields) !== textHash(existing) || waits) return { error: `Taking a live question off its page is checked by itself: ${waits ? "another change of it is waiting. Let that finish, or drop it with withdraw: true, first" : "change the question, answer or sources in a separate call"}.` };
    const rest = { ...f }, changes = {};
    for (const k of PAGE_FIELDS) { delete rest[k]; if (!same(existing[k], f[k])) changes[k] = f[k]; }
    const hash = textHash({ ...existing, ...changes, offPage: true });
    const keep = existing.pending && existing.pending.hash === hash ? existing.pending : null;
    return { set: { ...rest, flag, pending: { changes, retire: false, offPage: true, author: keep ? keep.author : author, hash, flag: null, review: keep ? keep.review : null, decision: keep ? keep.decision : null } }, textChanged: false, offPage: true, ...ba };
  }
  // A retirement or a move off the website keeps waiting unless this call changes the text (which
  // replaces it); a move to a page on the website replaces a waiting move off it.
  if (isTakedown(existing.pending) && !textChanged) {
    const moved = existing.pending.offPage && !same(f.ownerPageId, existing.ownerPageId);
    return { set: { ...f, flag, ...(moved ? { pending: null } : {}) }, textChanged, ...ba };
  }
  if (textHash(fields) === textHash(existing)) return { set: { ...f, flag, pending: null }, textChanged, ...ba };
  const changes = {};
  for (const k of CHANGE_FIELDS) if (!same(existing[k], f[k])) changes[k] = f[k];
  const keep = !textChanged && existing.pending ? existing.pending : null;
  return { set: { ...direct, pending: { changes, retire: false, author: keep ? keep.author : author, hash: textHash(fields), flag, review: keep ? keep.review : null, decision: keep ? keep.decision : null } }, textChanged, ...ba };
}

// The write that publishes a clear candidate over the live version. -> {set, before, after}
function planPublish(e, at) {
  const c = candidateOf(e), g = gateOf(e), p = e.pending || { changes: {}, retire: false };
  const approval = { hash: textHash(c), kind: g.decision ? "owner" : "review", model: g.review.model, at };
  const next = { ...p.changes, ...(p.retire ? { status: "retired" } : {}) };
  const keys = Object.keys(next).filter((k) => !same(e[k], next[k]));
  const before = Object.fromEntries(keys.map((k) => [k, e[k]])), after = Object.fromEntries(keys.map((k) => [k, next[k]]));
  // Off the website: the text, its approval and its check stay as they are.
  if (p.offPage) return { set: { ...next, pending: null, removal: { ...approval, pageId: c.ownerPageId } }, review: g.review, decision: g.decision, hash: approval.hash, before, after };
  return {
    set: { ...next, flag: p.retire ? null : p.author ? p.flag : e.flag, pending: null, review: g.review, decision: g.decision, ...(p.author ? { author: p.author } : {}), approval },
    review: g.review, decision: g.decision, hash: approval.hash, before, after,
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
    && (!f.slug || e.slugs.includes(f.slug)) && (!f.industry || e.industry === f.industry) && (!f.check || matchesCheck(e, f.check))));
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
  const base = existing || { question: "", answer: "", ownerPath: "", ownerPageId: null, order: null, status: "proposed", source: null, slugs: [], parentId: null, section: "", sources: [], industry: "" };
  const question = has("question") ? str(a.question).replace(/\s+/g, " ").trim() : base.question;
  const answer = has("answer") ? str(a.answer).replace(/\r\n?/g, "\n").trim() : base.answer;
  const ownerPath = has("ownerPath") ? (a.ownerPath === null || a.ownerPath === "" ? "" : sitePath(a.ownerPath) || `!${str(a.ownerPath)}`) : base.ownerPath || (existing ? "" : rivalPageFor(question));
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

  let sources = base.sources || [];
  if (has("sources")) { const c = cleanSources(a.sources); errors.push(...c.errors); sources = c.sources; }
  let industry = has("industry") ? str(a.industry) : base.industry;
  if (!industry) industry = defaultIndustry({ ownerPath, slugs });
  if (!isQuestionIndustry(industry)) errors.push(`industry is one of ${[ALL_INDUSTRIES, ...Object.keys(VIS_INDUSTRY_NAMES)].join(", ")}.`);

  // Source: set on create, never changed after.
  if (!existing) {
    const s = a.source || {};
    const kind = str(s.kind);
    const ref = str(s.ref).trim();
    if (!SOURCE_KINDS.includes(kind)) errors.push(`source.kind is one of ${SOURCE_KINDS.join(", ")}.`);
    else if (kind !== "existing-page" && !ref) errors.push(`source.ref is required for ${kind}: the ${{ visibility: "visibility question id", release: "release id" }[kind] || "search query"}.`);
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

  // A competitor's question sits on its comparison page: refused when this change makes it so or moves it on.
  if (!existing || question !== existing.question || answer !== existing.answer || ownerPath !== existing.ownerPath || status !== existing.status) {
    const why = ownerPath.startsWith("!") ? "" : rivalPageProblem({ question, answer, ownerPath });
    if (why) errors.push(`Refused: ${why}`);
  }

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
    if (!parent) errors.push(`parentId "${parentId}" is not a question in the Answer Engine.`);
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
    // Another entry's live question, or the one its waiting change would give it.
    const twin = others.map((o) => [o, candidateOf(o)].find((v) => LIVE.includes(v.status) && questionKey(v.question) === key)).find((o) => o && o.id !== parentId);
    if (twin) errors.push(`"${question}" is the same question as ${twin.id} ("${twin.question}", ${twin.status} on ${pageLabel(twin.ownerPath) || "no page"}). Each question has one owner page: update ${twin.id}, or word this one as a narrower variant (parentId ${twin.id}).`);
    // The same add sent again: the entry still proposed on that page is the one to change.
    const again = !existing && !twin && ownerPath ? others.find((o) => o.status === "proposed" && o.ownerPath === ownerPath && questionKey(o.question) === key) : null;
    if (again) errors.push(`"${question}" is already proposed on ${ownerPath} as ${again.id}. Nothing was added: update ${again.id} instead.`);
  }

  const fields = { question, answer, ownerPath, ownerPageId: ownerPageId == null ? null : ownerPageId, order, status, source, slugs, parentId: parentId || null, section: existing ? existing.section : "", sources, industry };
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
  flag: e.flag, industry: e.industry, sources: e.sources, approval: e.approval, removal: e.removal, review: e.review, decision: e.decision, author: e.author, marks: e.status === "retired" ? [] : marksOf(e),
  pending: e.pending, waiting: isWaiting(e) ? waitingView(e) : null, updatedAt: e.updatedAt, updatedByEmail: e.updatedByEmail,
});
// The change that waits, for the reviewer and the owner: the text to check, its hash and where it stands.
function waitingView(e) {
  const c = candidateOf(e), g = gateOf(e);
  return { retire: c.status === "retired", offPage: c.offPage === true, question: c.question, answer: c.answer, sources: c.sources, ownerPath: c.ownerPath, status: c.status, hash: g.hash, state: g.state, holds: g.holds, readyForDecision: g.readyForDecision, review: g.review, decision: g.decision, author: authorOf(e) };
}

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
      // A live question moved off a page that still syncs comes off only when that move passed its check.
      const movedOff = LIVE.includes(e.status) && view && synced.has(Number(view.owner_page_id)) && !(e.removal && e.removal.pageId === e.ownerPageId);
      if (movedOff && view.status === "publish") actions.push({ ...base, kind: "refuse", reason: "Not taken off the website: its move off the page has no fact check." });
      else if (view && view.status === "publish") actions.push({ ...base, byPost: true, kind: "unpublish", reason: `not pushed any more (${why})`, changes: [{ field: "status", bank: "draft", wordpress: view.status }] });
      else actions.push({ ...base, kind: "console-only", reason: why });
      continue;
    }
    if (intent === "unpublish" || intent === "unpublish-if-present") {
      const held = view && view.status !== "draft" ? approvalRefusal(e) : "";
      if (held) actions.push({ ...base, kind: "refuse", reason: `Not taken off the website: ${held}.` });
      else if (view && view.status !== "draft") actions.push({ ...base, byPost: true, kind: "unpublish", reason: "retired", changes: [{ field: "status", bank: "draft", wordpress: view.status }] });
      else if (intent === "unpublish") actions.push({ ...base, kind: "skip", reason: view ? "retired and already unpublished" : "retired and never pushed" });
      else actions.push({ ...base, kind: "console-only", reason: "retired" });
      continue;
    }
    const unchecked = approvalRefusal(e);
    if (unchecked) { actions.push({ ...base, kind: "refuse", reason: `Not pushed: ${unchecked}. The website keeps what it has.` }); continue; }
    const refusal = duplicateRefusal(e, report);
    if (refusal) { actions.push({ ...base, kind: "refuse", reason: `Refused by the duplicate check: ${refusal}.` }); continue; }
    const changes = compareRemote(e, view, "publish");
    if (!changes.length) { actions.push({ ...base, kind: "skip", reason: "already matches WordPress" }); continue; }
    const drift = Boolean(view) && lastHash[e.id] === syncHash(e);
    actions.push({ ...base, kind: "upsert", reason: !view ? "not on WordPress yet" : drift ? "edited in WordPress: overwritten from the Answer Engine" : "changed in the Answer Engine", changes, drift });
  }
  if (opts.wpOnly) {
    const known = new Set(all.map((e) => e.id));
    for (const v of remote || []) {
      if (!v || v.status === "draft") continue;
      if (!v.bank_id) actions.push({ id: null, bankId: "", wpPostId: v.id, byPost: true, pageId: Number(v.owner_page_id) || null, kind: "unpublish", reason: "no bank id: unpublished, not deleted", drift: true, changes: [{ field: "status", bank: "draft", wordpress: v.status }] });
      else if (!known.has(str(v.bank_id))) actions.push({ id: null, bankId: str(v.bank_id), wpPostId: v.id, byPost: true, pageId: Number(v.owner_page_id) || null, kind: "unpublish", reason: "not in the Answer Engine: unpublished, not deleted", drift: true, changes: [{ field: "status", bank: "draft", wordpress: v.status }] });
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

// Sorts change history newest first, in the order it was saved. Two events can share a millisecond, and
// clocks differ between servers, so the event's number decides, not its time. Events saved before the
// numbers (22 Dec 2026) are older than every numbered one, and in time order.
function newestFirst(a, b) {
  const n = (h) => Number(h.seq) || 0;
  return n(b) - n(a) || String(ts(b.at)).localeCompare(String(ts(a.at)));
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

module.exports = { STATUSES, STATUS_LABELS, SOURCE_KINDS, SOURCE_LABELS, SECTIONS, NEAR_DUPLICATE_THRESHOLD, MIN_TOKENS, MIN_SHORT_TOKENS, MAX_EXTRA_WORDS, PRODUCT_NAME_WORDS, SQ_LIMITS, ALL_INDUSTRIES, isQuestionIndustry, questionIndustryLabel, SOURCE_TYPES, SOURCE_TYPE_LABELS, REVIEW_RESULTS, GATE_LABELS, MARK_LABELS, GATE_LIMITS, PAGE_FIELDS, STOP_WORDS, questionTokens, questionKey, similarity, nearDuplicate, competitorsIn, RIVAL_PAGES, isComparisonPage, rivalsIn, rivalPageFor, rivalPageProblem, textHash, answerLinks, sitePath, linksTo, pageLabel, sourceText, helpLinks, cleanSources, defaultIndustry, storedVerdicts, verdictsElsewhere, normaliseEntry, candidateOf, isTakedown, takesOffPage, reviewOf, decisionOf, authorOf, countedSources, holdReasons, gateOf, marksOf, isWaiting, needsReview, CHECK_FILTERS, matchesCheck, approvalRefusal, reviewFromInput, publishBlockers, ownerQueue, HOLD_LABELS, reviewItem, reviewItemTitle, approvalFor, planUpsert, planPublish, sortEntries, filterEntries, nearDuplicatesOf, entryFromInput, duplicateReport, pagesOf, entryView, SYNC_STATES, SYNC_LABELS, SYNC_SITE, SYNC_USER, PUSHED_STATUSES, wpAnswerHtml, normaliseHtml, syncedPageIds, syncIntent, wpPayload, syncHash, compareRemote, duplicateRefusal, planSync, keeperOf, duplicatePostAction, newestFirst, sydneyTime, syncStateOf };
