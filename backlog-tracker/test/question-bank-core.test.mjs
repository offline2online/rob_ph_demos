// What Support › Question bank shows (ticket YXo5CdmxpcsFtLGyk5gn; public/js/question-bank-core.js) and its
// addresses (question-bank-route.js).
import assert from "node:assert";
import { normaliseEntry, approvalFor, textHash } from "../public/js/site-questions-core.js";
import { normaliseQuestion, normaliseCheck } from "../public/js/visibility-core.js";
import { articleIndex, linkedArticles, visibilityIndex, aiPerformance, aiText, bankRows, doneText, NO_PAGE } from "../public/js/question-bank-core.js";
import { questionBankRoute, questionBankHash, movedQuestionBankHash, emptyFilters } from "../public/js/question-bank-route.js";

const entry = (d) => normaliseEntry(d.id || "e1", { question: "What is retail media?", answer: "Ads in stores.", ownerPath: "/x/", ownerPageId: 1, status: "published", source: { kind: "existing-page", ref: "/x/" }, ...d });
const HC = "https://personalisationhub.com/support-centre";

// Linked articles: titled from the console, each once; missing and unpublished ones flagged; not the home or a category.
const arts = [{ id: "a1", slug: "one", title: "Article one", status: "published" }, { id: "a2", slug: "two", title: "Two", status: "draft" }, { id: "a3", slug: "three", title: "Three", status: "published", hide: true }];
const index = articleIndex(arts, (a) => a.hide === true);
const answer = `[a](${HC}/cat/one/) [again](/support-centre/cat/one/#x) [b](${HC}/cat/two/) [c](${HC}/cat/three/) [Old](${HC}/cat/gone/) [id](${HC}/article.html?id=a1) [home](${HC}/) [cat](${HC}/cat/) [page](/personalisation/)`;
assert.deepStrictEqual(linkedArticles(answer, index).map((a) => [a.key, a.title, a.state]), [["one", "Article one", "ok"], ["two", "Two", "unpublished"], ["three", "Three", "unpublished"], ["gone", "Old", "missing"]]);
assert.ok(linkedArticles(answer, articleIndex([])).every((a) => a.state === ""), "nothing is missing before the articles have loaded");

// AI performance: only with a tie, from the last run that checked it, never estimated.
const check = (id, questionId, d) => normaliseCheck(id, { questionId, ...d });
const vis = visibilityIndex([normaliseQuestion("v1", { text: "Best retail media platform", industry: "retail-media" }), normaliseQuestion("v2", { text: "What is retail media?", industry: "retail-media" })], [
  check("c1", "v1", { runDate: "2026-12-01", surface: "web-search", siteRank: 1 }),
  check("c2", "v1", { runDate: "2026-12-15", surface: "web-search", siteRank: 6 }),
  check("c3", "v1", { runDate: "2026-12-15", surface: "google-web", siteRank: 4 }),
  check("c4", "v1", { runDate: "2026-12-15", surface: "google-ai-overview", named: true, cited: false }),
]);
const ai = (d) => aiText(aiPerformance(entry(d), vis));
assert.strictEqual(ai({ question: "Other?", source: { kind: "visibility", ref: "v1" } }), "#4 · Named, not cited");
assert.strictEqual(ai({}), "Not checked yet", "tied by the same question, no run yet");
// Another AI engine's answers are kept beside Google's and never change its result, on the same day or a later one.
{
  const q = [normaliseQuestion("v1", { text: "Best retail media platform", industry: "retail-media" })];
  const google = [check("c1", "v1", { runDate: "2026-12-15", surface: "web-search", siteRank: 14 }), check("c2", "v1", { runDate: "2026-12-15", surface: "google-ai-overview", named: false, cited: false })];
  const gpt = (runDate) => check(`g${runDate}`, "v1", { runDate, surface: "chatgpt", named: true, cited: true });
  const of = (checks) => aiPerformance(entry({ source: { kind: "visibility", ref: "v1" } }), visibilityIndex(q, checks));
  const x = of([...google, gpt("2026-12-15"), gpt("2026-12-22")]);
  assert.strictEqual(aiText(x), "Page 2 (#14) · Not named, not cited");
  assert.deepStrictEqual([x.runDate, x.rows.length, x.engines.map((r) => [r.surface, r.runDate])], ["2026-12-15", 2, [["chatgpt", "2026-12-22"]]]);
  assert.strictEqual(aiText(of([gpt("2026-12-22")])), "Not checked yet", "Google has not been");
  // A web results row is Google's even when it was sent with named false.
  const web = of([check("w1", "v1", { runDate: "2026-12-22", surface: "web-search", siteRank: 4, named: false })]);
  assert.match(aiText(web), /^#4\b/);
  assert.deepStrictEqual([web.rows.length, web.engines], [1, []]);
}
// Google's AI answer that did not show was checked: "Not shown", beside the rank when there is one.
{
  const q = [normaliseQuestion("v1", { text: "Best retail media platform", industry: "retail-media" })];
  const hidden = check("n1", "v1", { runDate: "2026-12-22", surface: "google-ai-overview", state: "not-shown" });
  const of = (checks) => aiText(aiPerformance(entry({ source: { kind: "visibility", ref: "v1" } }), visibilityIndex(q, checks)));
  assert.strictEqual(of([hidden]), "Not shown");
  assert.strictEqual(of([hidden, check("n2", "v1", { runDate: "2026-12-22", surface: "web-search", siteRank: 4 })]), "#4 · Not shown");
}
assert.strictEqual(ai({ question: "Is it quick?" }), "Not tracked");
assert.strictEqual(ai({ question: "Is it quick?", source: { kind: "visibility", ref: "deleted" } }), "Not tracked");

// Rows: what waits, held for Rob, the topic but not the industry as category.
const row = (d) => bankRows([entry(d)], { articles: index, visibility: vis })[0];
const src = [{ kind: "product-doc", url: "https://x.example/", title: "T", publisher: "" }];
const pending = (p) => ({ pending: { changes: {}, retire: false, author: null, hash: "", ...p } });
assert.deepStrictEqual([row({}).waiting, row({}).held], ["", false]);
assert.strictEqual(row({ sources: src, ...pending({ changes: { answer: "New." } }) }).waiting, "Change waiting");
assert.strictEqual(row({ sources: src, ...pending({ retire: true }) }).waiting, "Retirement waiting");
assert.strictEqual(row({ sources: src, ...pending({ changes: { ownerPageId: null }, offPage: true }) }).waiting, "Removal waiting");
assert.deepStrictEqual([row({ status: "proposed" }).waiting, row({ status: "proposed" }).held], ["Held for Rob", true]);
assert.strictEqual(row({ status: "retired" }).waiting, "");
// What Rob is asked about (ownerQueue): held and fact checked, a live question's own text included.
const judged = (d, more = {}) => { const hash = textHash(entry(d)); return row({ ...d, review: { hash, result: "needs-rob", reason: "r", model: "m", runId: "r" }, ...(more.decision ? { decision: { hash, by: "o", at: "2026-12-22T00:00:00Z", ...more } } : {}) }); };
assert.strictEqual(row({ status: "proposed" }).needs, false, "not checked yet");
assert.deepStrictEqual([judged({ status: "proposed" }).waiting, judged({ status: "proposed" }).needs], ["Held for Rob", true]);
assert.deepStrictEqual([judged({ status: "proposed", ownerPath: "" }).waiting, judged({ status: "proposed", ownerPath: "" }).needs], ["Held, not ready", false]);
assert.deepStrictEqual([judged({}).waiting, judged({}).needs, judged({}).held], ["Needs Rob", true, false]);
assert.deepStrictEqual([judged({}, { decision: "rejected", comment: "x" }).waiting, judged({}, { decision: "rejected", comment: "x" }).needs], ["Sent back", false]);
assert.deepStrictEqual([judged({}, { decision: "approved" }).waiting, judged({}, { decision: "approved" }).needs], ["", false]);
assert.deepStrictEqual(row({ slugs: ["banking", "omnichannel-personalisation"] }).categories, ["omnichannel-personalisation"]);
assert.strictEqual(row({ ownerPath: "" }).page, NO_PAGE);

// Who may approve, and why not.
const prop = (review, more = {}) => { const e = entry({ status: "proposed", sources: src, ...more }); return entry({ status: "proposed", sources: src, ...more, review: review ? { hash: textHash(e), result: review, reason: "r", model: "m", runId: "r" } : null }); };
assert.match(approvalFor(prop(null), { owner: true }).why, /not been fact checked/);
assert.strictEqual(approvalFor(prop("pass")).can, true);
assert.match(approvalFor(prop("fail"), { owner: true }).why, /failed/);
assert.match(approvalFor(prop("needs-rob")).why, /account owner/);
assert.deepStrictEqual(approvalFor(prop("needs-rob"), { owner: true }), { can: true, decide: true, why: "" });

// Addresses.
const filters = { ...emptyFilters(), q: "a & b", page: ["/personalisation/", "/"], needs: true };
const h = questionBankHash({ filters });
assert.strictEqual(h, "#question-bank?q=a%20%26%20b&page=/personalisation/,/&needs=you");
assert.deepStrictEqual(questionBankRoute(h), { view: "questions", id: "", filters });
assert.strictEqual(questionBankRoute("#question-bank/home-01").id, "home-01");
assert.strictEqual(questionBankRoute("#question-bank/duplicates").view, "duplicates");
assert.strictEqual(questionBankRoute("#question-banks"), null);
assert.strictEqual(movedQuestionBankHash("#promote/conversion-funnel/question-bank"), "#question-bank");
assert.strictEqual(movedQuestionBankHash("#promote/conversion-funnel"), "");
// fo6ZNXhOWoQ5tGeGAlR2: the section is called Answer Engine; both addresses of that name turn into its own.
for (const from of ["#answer-engine", "#support/answer-engine"]) {
  assert.strictEqual(movedQuestionBankHash(from), "#question-bank");
  assert.strictEqual(movedQuestionBankHash(`${from}/home-01?needs=you`), "#question-bank/home-01?needs=you");
}
assert.strictEqual(movedQuestionBankHash("#answer-engines"), "");
assert.strictEqual(movedQuestionBankHash("#question-bank"), "", "its own address is not moved");

assert.strictEqual(doneText("save", { waiting: true, check: "needs-review", live: true }), "Saved. It waits for its fact check. The website keeps the current version until then.");
assert.strictEqual(doneText("retire", { waiting: false }), "Retired.");
assert.match(doneText("save", { waiting: true, check: "failed", live: true }), /stays refused/);
console.log("question-bank-core: ok");
