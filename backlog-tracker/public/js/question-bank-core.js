// What Support › Question bank shows about each question (question-bank-section.js), worked out from
// the bank (site-questions-core.js), the console's Help Centre articles and the weekly search and AI
// checks (visibility-core.js). Pure: no page, no database (tested in test/question-bank-core.test.mjs).
import { answerLinks, gateOf, isWaiting, marksOf, matchesCheck, ownerQueue, pageLabel, questionKey, GATE_LABELS, MARK_LABELS } from "./site-questions-core.js";
import { VIS_FOCUS_GROUPS, VIS_TOPICS, industryLabel, answerText, rankText, isGoogleRow, isNotShown, isRetiredSurface, routeOf } from "./visibility-core.js";

const SITE = "https://personalisationhub.com";
export const NO_PAGE = "none"; // the Web page filter's value for a question with no page

// ── Help Centre articles ─────────────────────────────────────────────────────
export const ARTICLE_STATE_LABELS = { missing: "Missing", unpublished: "Not published" };
// The console's articles by slug and by id; null until they have loaded, so nothing is called
// missing before then. `hidden(a)`: is it kept off the website?
export function articleIndex(articles, hidden = () => false) {
  const list = articles || [];
  if (!list.length) return null;
  const index = new Map();
  for (const a of list) {
    const x = { key: String(a.slug || a.id), title: String(a.title || a.slug || a.id), state: a.status === "published" && !hidden(a) ? "ok" : "unpublished" };
    // Two articles with one slug: the one on the website answers for it.
    for (const k of [`slug:${x.key.toLowerCase()}`, `id:${a.id}`]) if (!index.has(k) || index.get(k).state !== "ok") index.set(k, x);
  }
  return index;
}
// Which article a Help Centre address is: /support-centre/<category>/<article>/ or article.html?id=.
// The Help Centre's home and a category are not articles -> null.
function articleRef(href) {
  let u;
  try { u = new URL(href, SITE); } catch { return null; }
  if (!/^(www\.)?personalisationhub\.com$/i.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if ((parts.shift() || "").toLowerCase() !== "support-centre" || !parts.length) return null;
  if (parts.length === 1) return parts[0] === "article.html" && u.searchParams.get("id") ? { by: "id", key: u.searchParams.get("id"), href: u.href } : null;
  let slug = parts[parts.length - 1];
  try { slug = decodeURIComponent(slug); } catch { /* as written */ }
  return { by: "slug", key: slug.toLowerCase(), href: u.href };
}
// The articles an answer links to, each once: [{key, title, href, state}]. state is ok, missing,
// unpublished, or "" while the articles are still loading.
export function linkedArticles(answer, index) {
  const out = new Map();
  for (const l of answerLinks(answer)) {
    const ref = articleRef(l.href);
    if (!ref) continue;
    const a = index && index.get(`${ref.by}:${ref.key}`);
    const x = a ? { ...a, href: ref.href } : { key: ref.key, title: l.text || ref.key, href: ref.href, state: index ? "missing" : "" };
    if (!out.has(x.key)) out.set(x.key, x);
  }
  return [...out.values()];
}

// ── Category: the search and AI topic in a question's slugs ──────────────────
export const CATEGORIES = [...new Set([...VIS_FOCUS_GROUPS, ...VIS_TOPICS])];
export const categoryLabel = industryLabel;
const categoriesOf = (e) => CATEGORIES.filter((c) => e.slugs.includes(c));

// ── AI performance ───────────────────────────────────────────────────────────
// The visibility questions by id and by wording, each with Google's rows of the last run that checked it
// there, and every other AI engine's own last answer (engines): never mixed, as in Search & AI visibility.
export function visibilityIndex(questions, checks) {
  const google = new Map(), engines = new Map(), byId = new Map(), byKey = new Map();
  const keepLatest = (map, key, c) => {
    const had = map.get(key);
    if (!had || c.runDate > had[0].runDate) map.set(key, [c]);
    else if (c.runDate === had[0].runDate) had.push(c);
  };
  // Google's rows: the latest run per question. Another engine's: the latest run per question, engine and way of reading it.
  for (const c of checks) {
    if (isRetiredSurface(c.surface)) continue;
    if (isGoogleRow(c)) keepLatest(google, c.questionId, c);
    else keepLatest(engines, `${c.questionId}|${c.surface}|${routeOf(c)}`, c);
  }
  const others = [...engines.values()].flat().sort((a, b) => a.surface.localeCompare(b.surface));
  // One still being checked answers for a wording before one that is switched off.
  for (const q of questions.slice().sort((a, b) => Number(b.active) - Number(a.active) || a.order - b.order)) {
    const x = { question: q, rows: (google.get(q.id) || []).slice().sort((a, b) => a.surface.localeCompare(b.surface)), engines: others.filter((c) => c.questionId === q.id) };
    byId.set(q.id, x);
    const k = questionKey(q.text);
    if (k && !byKey.has(k)) byKey.set(k, x);
  }
  return { byId, byKey };
}
// Tied only when the question came from a visibility question or asks the same thing as one.
export function aiPerformance(e, visibility) {
  const x = (e.source.kind === "visibility" && visibility.byId.get(e.source.ref)) || visibility.byKey.get(questionKey(e.question));
  if (!x) return { tracked: false, rows: [], engines: [], runDate: "", question: null };
  return { tracked: true, rows: x.rows, engines: x.engines, runDate: x.rows.length ? x.rows[0].runDate : "", question: x.question };
}
// "#4 · Named, not cited": the best rank on any search, and whether Google's AI answer named or cited PH, or "Not shown".
export function aiText(ai) {
  if (!ai.tracked) return "Not tracked";
  const ranks = ai.rows.map((r) => r.siteRank).filter((r) => typeof r === "number");
  const any = (k) => { const v = ai.rows.map((r) => r[k]).filter((x) => x != null); return v.length ? v.includes(true) : null; };
  const rank = ranks.length ? rankText({ siteRank: Math.min(...ranks) }) : ai.rows.some((r) => r.siteRank === "none") ? "Not in top 10" : "";
  return [rank, answerText({ named: any("named"), cited: any("cited") }) || (ai.rows.some(isNotShown) ? "Not shown" : "")].filter(Boolean).join(" · ") || "Not checked yet";
}

// ── The rows ─────────────────────────────────────────────────────────────────
export const waitingLabel = (p) => (p.retire ? "Retirement waiting" : p.offPage ? "Removal waiting" : "Change waiting");
// What the Status cell adds: where the change that waits stands; for a live question with none, that its
// own text is held for Rob or was sent back; or "". `needs`: is it one Rob is asked about (ownerQueue)?
function waitingText(e, needs) {
  if (e.status === "retired") return "";
  if (!isWaiting(e)) return needs ? MARK_LABELS["needs-rob"] : marksOf(e).includes("rejected") ? MARK_LABELS.rejected : "";
  const { state, readyForDecision } = gateOf(e);
  if (readyForDecision && !needs) return "Held, not ready"; // checked, but it could not be published
  return e.pending && ["needs-review", "clear"].includes(state) ? waitingLabel(e.pending) : GATE_LABELS[state];
}
export const byWhom = (email) => (email === "seed" ? "the import" : String(email || ""));
export function bankRows(entries, { articles, visibility }) {
  const asked = new Set(ownerQueue(entries).map((e) => e.id));
  return entries.map((e) => ({
    id: e.id, question: e.question, page: e.ownerPath || NO_PAGE, pageLabel: e.ownerPath ? pageLabel(e.ownerPath) : "No page",
    articles: linkedArticles(e.answer, articles), industry: e.industry, categories: categoriesOf(e),
    status: e.status, waiting: waitingText(e, asked.has(e.id)), held: matchesCheck(e, "held"), needs: asked.has(e.id), ai: aiPerformance(e, visibility),
    sources: e.sources, updatedAt: e.updatedAt || "", updatedBy: byWhom(e.updatedByEmail),
  }));
}

// ── What the page says after a change ────────────────────────────────────────
// `out` is the server's answer (outcomeOf, functions/site-questions.js).
export function doneText(action, out = {}) {
  const did = { save: "Saved.", approve: "Approved.", retire: out.waiting ? "Retirement asked for." : "Retired." }[action] || "Done.";
  if (!out.waiting) return did;
  const next = { "needs-review": "It waits for its fact check.", held: "It is held for Rob.", failed: "This text failed its fact check, so it stays refused until it is reworded.", rejected: "This text was sent back, so it stays refused until it is reworded." }[out.check] || out.next || "";
  return [did, next, out.live ? "The website keeps the current version until then." : ""].filter(Boolean).join(" ");
}
