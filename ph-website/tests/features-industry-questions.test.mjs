// node ph-website/tests/features-industry-questions.test.mjs : no features page asks or answers a question about one industry (ticket
// PxgoOzIQBmniZYthvrew, 25 Dec 2026; tools/features-industry-questions.mjs holds the features pages and the word list per industry).
// Repo files and pure functions, no network. Run from tests/run.php and backlog-tracker/test/ph-website.test.js.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FEATURES, INDUSTRY_WORDS, RMN, entryProblems, industriesIn, questionProblem, repoQuestions, rmnPreview, servedProblems } from "../tools/features-industry-questions.mjs";
import { content } from "../tools/signage-answers-pages.mjs";
import { entryHtml } from "../tools/faq-entries.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const snippets = path.join(here, "..", "snippets");
let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

/* ---------- the repo's own questions ---------- */
const all = repoQuestions();
const bad = all.map(questionProblem).filter(Boolean);
ok(bad.length === 0, "a features page asks or answers about one industry:\n  " + bad.join("\n  "));
// Fewer questions than there are would pass for the wrong reason: every list is read.
const n = (page, where) => all.filter((q) => q.page === page && q.where === where).length;
ok(n("/digital-signage/", "signage-answers.php") === 5 && n("/connected-retail-experiences/", "connected.php") === 10 && n("/run-your-own-rmn/", "operator-content.php") === 18, "the answer sections, the connected questions and the RMN questions are all read");
ok(n("/digital-signage/", "faq-data.php") === 11 && ["/", "/personalisation/", "/ai-agents/", "/retail-queue-management/", "/retail-appointment-bookings/", "/store-sites/", "/localisation-geo-targeting/", "/white-label-retail-media-platform/"].every((p) => n(p, "faq-data.php") >= 5), "faq-data.php: every page's questions are read");
ok(all.every((q) => q.question && q.text && q.page in FEATURES), "every question has its page, its words and its answer: " + JSON.stringify(all.find((q) => !(q.question && q.text && q.page in FEATURES)) || ""));
ok(all.every((q) => !q.industry || q.industry === "all-industries"), "no question file tags a features page's question with one industry");

/* ---------- the features pages listed are the site's ---------- */
const hygiene = fs.readFileSync(path.join(snippets, "ph-industry-enhancements", "ai-hygiene.php"), "utf8");
const listed = [.../function ai_feature_pages\(\) \{[\s\S]*?\n\}/.exec(hygiene)[0].matchAll(/^\t\t'([^']+)'\s*=>/gm)].map((m) => (m[1] === "/" ? "/" : `/${m[1]}/`));
ok(listed.length === 9 && listed.every((p) => p in FEATURES), "every page of ai_feature_pages() is in the list: " + listed.filter((p) => !(p in FEATURES)).join());
ok(!Object.keys(FEATURES).some((p) => p.startsWith("/industries/")) && Object.keys(FEATURES).length === 14, "fourteen features pages, no industry page");
const industries = [.../function ai_industry_names\(\) \{[\s\S]*?\n\}/.exec(hygiene)[0].matchAll(/'([a-z-]+)'\s*=>/g)].map((m) => m[1]).filter((k) => k !== "industries" && k !== "retail-media");
ok(industries.slice().sort().join() === Object.keys(INDUSTRY_WORDS).sort().join(), "a word list for every industry page but Retail Media, which two features pages are about");

/* ---------- the rule ---------- */
const [supermarkets, convenience] = content().gone["ph-ds-formats"];
const asks = (page, question, text = "Any store can.") => questionProblem({ page, question, text });
ok(asks("/digital-signage/", supermarkets).includes("/industries/grocery/") && asks("/digital-signage/", convenience).includes("/industries/convenience/"), "the two questions that moved fail when they are put back on /digital-signage/");
ok(asks("/personalisation/", RMN.was) && !asks("/run-your-own-rmn/", RMN.now), "a question about venues fails on a features page; the reworded one passes");
const each = { grocery: "Where do screens go in a supermarket?", convenience: "Can forecourt screens show offers?", pharmacy: "What should pharmacy screens show?", telco: "How do telco stores use queues?", hospitality: "What should screens in a pub show?", fashion: "Do fashion stores need new screens?", qsr: "Can a restaurant change its menu boards?", banking: "How do banks use appointments?" };
for (const [k, q] of Object.entries(each)) ok(asks("/store-sites/", q).includes(`/industries/${k}/`), `a question about ${k} fails`);
ok(asks("/digital-signage/", "Which screens work best?", "Deli and aisle screens, in every supermarket."), "a general question with an answer about one industry fails");
ok(!asks("/digital-signage/", "Which screens work best?", "It depends: a supermarket uses aisle screens, a pharmacy the counter."), "an answer with examples from several industries passes");
ok(!asks("/run-your-own-rmn/", "Which industries can I choose?", all.find((q) => q.question === "Which industries can I choose?").text), "the RMN page's list of industries passes");
ok(industriesIn("The convenience of one campaign: every branch, no extra revenue bank, a pumped-up launch.").length === 0, "everyday words are not industry words");
ok(all.some((q) => q.page === "/run-your-own-rmn/" && /venue/i.test(q.text)), "the RMN page still says venue in its answers, for any place that joins a network, and passes");

/* ---------- the Answer Engine and the served page ---------- */
const e = (x) => ({ id: "q", status: "published", ownerPath: "/digital-signage/", industry: "all-industries", question: "What is it?", answer: "Software.", waiting: null, ...x });
ok(entryProblems([e({}), e({ ownerPath: "/industries/grocery/", industry: "grocery", question: supermarkets }), e({ status: "retired", industry: "qsr" })]).length === 0, "entries: an industry page may own its question, a retired entry does not count");
ok(entryProblems([e({ industry: "grocery" })]).length === 1 && entryProblems([e({ question: convenience })]).length === 1 && entryProblems([e({ waiting: { question: supermarkets, answer: "x" } })]).length === 1, "entries: a tag, a question and a waiting question about one industry each fail");
const ld = (qs) => `<script type="application/ld+json">${JSON.stringify({ "@type": "FAQPage", mainEntity: qs.map((q) => ({ name: q, acceptedAnswer: { text: "A." } })) })}</script>`;
const html = (h2, qs = ["What is it?"]) => `<h2>${h2}</h2><div class="ph-faq-loop">${qs.map((q, i) => entryHtml(q, "<p>A.</p>", i + 1)).join("")}</div>${ld(qs)}`;
const md = "## How does it work?\n\n### What is it?\n";
ok(servedProblems("/digital-signage/", html("How does it work?"), md).length === 0, "served page: general questions pass");
ok(servedProblems("/digital-signage/", html(supermarkets), md).length === 1 && servedProblems("/digital-signage/", html("Grocery and supermarkets"), md).length === 0, "served page: a question heading about one industry fails, a heading that is not a question does not");
ok(servedProblems("/digital-signage/", html("Ready?") + ld(["What is it?"]), md).some((p) => p.includes("2 FAQPage")) && servedProblems("/digital-signage/", html("Ready?"), "## Other\n").some((p) => p.includes("twin lacks")), "served page: two FAQPage blocks, or a twin without the question, fail");

/* ---------- the reworded question on /run-your-own-rmn/ ---------- */
const embed = [{ id: "a", elType: "container", elements: [{ id: "f0b2110785", elType: "widget", widgetType: "template", settings: {}, elements: [] }, { id: "b", elType: "widget", widgetType: "heading", settings: { title: "Kept" }, elements: [] }] }];
const rows = [{ bank_id: "x", order: 3, question: "How do I make money?", answer_html: "<p>Sell.</p>" }, { bank_id: RMN.bankId, order: 4, question: RMN.was, answer_html: "<p>A share.</p>" }];
const pv = rmnPreview(embed, rows);
const out = JSON.stringify(pv.data);
ok(!pv.problems.length && /stores and sites that join my network/.test(out) && !out.includes("in it for the venues") && out.includes("How do I make money?") && out.includes("<p>A share.</p>") && out.includes('"Kept"'), "preview: the new question over the same answer, the rest of the page as it is");
ok(rmnPreview([], rows).problems.length === 1 && rmnPreview(embed, [{ ...rows[1], question: "Another?" }]).problems.length === 1, "preview: a page without the list, or a question someone else has changed, is reported");
const rmn = all.filter((q) => q.page === RMN.path).map((q) => q.question);
ok(rmn[3] === RMN.now && !rmn.includes(RMN.was), "operator-content.php: the fourth question is the reworded one");

/* ---------- MANIFEST.json ---------- */
const man = JSON.parse(fs.readFileSync(path.join(snippets, "MANIFEST.json"), "utf8")).flatMap((x) => x.files || []);
for (const f of ["signage-answers.php", "faq-answers.php", "operator-content.php"]) {
  const b = fs.readFileSync(path.join(snippets, "ph-industry-enhancements", f));
  const m = man.filter((x) => x.name === f);
  ok(m.length === 1 && m[0].bytes === b.length && m[0].sha256 === crypto.createHash("sha256").update(b).digest("hex"), `MANIFEST.json lists ${f} with its bytes and sha256`);
}
ok(spawnSync("node", [path.join(here, "..", "tools", "features-industry-questions.mjs"), "check"], { encoding: "utf8" }).status === 0, "the tool's own check passes");

console.log(fails ? `features-industry-questions: ${fails} of ${count} FAILED` : `features-industry-questions: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
