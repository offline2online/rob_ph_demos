// node ph-website/tests/answer-sections.test.mjs : the Elementor side of the answer-first sections (22 Dec 2026, ticket
// LfaRMA7R22tpixAwyTDK), tools/answer-sections.mjs: the empty container goes straight before the page's FAQ band and nothing else changes,
// the preview is what the snippet prints for the bank's waiting text, and the live check's rules. Pure functions; php renders the
// snippet; no network. Run from tests/run.php.
import { MOUNT_ID, PAGES, pageEdit, previewData, bankEntries, render, checkPage, checkText, walk } from "../tools/answer-sections.mjs";
import { checkLoopMarkup, answerQuestions, entryHtml } from "../tools/faq-entries.mjs";
import { checkMovedPage, checkTwin, idsFor } from "../tools/faq-migration.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

const band = (id, elements = [], settings = {}) => ({ id, elType: "e-flexbox", settings, elements });
const pageOf = (pg) => [band("hero"), band("stats"), band("faqband", [band("in", [{ id: pg.embed, elType: "widget", widgetType: "template", settings: { template_id: "11615" }, elements: [] }])]), band("cta")];

/* ---------- the container ---------- */
ok(PAGES.map((p) => p.pageId).join() === "9971,3266" && PAGES.every((p) => p.embed === idsFor(p.pageId).embed), "the two owner pages, found by the FAQ list widget the migration placed");
for (const pg of PAGES) {
  const before = pageOf(pg);
  const copy = JSON.stringify(before);
  const r = pageEdit(pg, before);
  ok(!r.problems.length && r.changes.length === 1 && r.data.map((e) => e.id).join() === `hero,stats,${pg.mount},faqband,cta`, `${pg.path}: the container goes straight before the FAQ band`);
  const m = r.data[2];
  ok(m.settings._cssid.value === MOUNT_ID && m.elements.length === 0 && !/"size":(?!0\b|100\b)/.test(JSON.stringify(m.styles)), `${pg.path}: it is empty and takes no space until it is filled`);
  ok(JSON.stringify(r.data.filter((e) => e.id !== pg.mount)) === copy && JSON.stringify(before) === copy, `${pg.path}: nothing else on the page changes`);
  const again = pageEdit(pg, r.data);
  ok(!again.changes.length && !again.problems.length && JSON.stringify(again.data) === JSON.stringify(r.data), `${pg.path}: idempotent`);
  ok(pageEdit(pg, [band("hero")]).problems.length === 1, `${pg.path}: refused when the FAQ list is not there`);
}
ok(pageEdit(PAGES[0], [...pageEdit(PAGES[0], pageOf(PAGES[0])).data, ...pageEdit(PAGES[0], pageOf(PAGES[0])).data]).problems.length === 1, "two containers are a problem, not a choice");

/* ---------- the preview: the bank's waiting text, as the snippet prints it ---------- */
const P = "/industries/retail-media/";
const bank = [
  { id: "b", ownerPath: P, order: 2, status: "published", question: "How is it priced?", answer: "Old answer.", waiting: { question: "How is it priced?", answer: "New answer, see [this](/x/).\n\n1. First step. Do it.\n\n2. Second step. Do that." } },
  { id: "a", ownerPath: P, order: 1, status: "published", question: "What is it?", answer: "It's a platform.", waiting: null },
  { id: "c", ownerPath: P, order: 3, status: "retired", question: "Gone?", answer: "x" },
  { id: "d", ownerPath: "/other/", order: 1, status: "published", question: "Elsewhere?", answer: "x" },
];
const entries = bankEntries(bank, P);
ok(entries.map((e) => e.id).join() === "a,b" && entries[1].answer.startsWith("New answer"), "entries: this page's, in order, the waiting text over the live one, no retired one");
const x = render(entries);
ok(answerQuestions(x.sections).join() === "How is it priced?" && x.inLoop.map((q) => q.question).join() === "What is it?" && x.css.includes(".ph-answers"), "render: the answer with steps is a section, the other stays in the FAQ");
const pv = previewData(PAGES[0], pageOf(PAGES[0]), entries);
const html = [];
walk(pv.data, (e) => e.widgetType === "html" && html.push(e.settings.html));
ok(html.length === 2 && html[0].includes("<ol><li><strong>First step.</strong> Do it.</li>") && /It(&#0?39;|&apos;|')s a platform\./.test(html[1]) && !html[1].includes("How is it priced?"), "preview: the sections and the rest of the FAQ, each question once");

/* ---------- the live check ---------- */
const live = [
  { bank_id: "a", order: 1, question: "What is it?", answer_html: "<p>A platform.</p>" },
  { bank_id: "b", order: 2, question: "How is it priced?", answer_html: '<p>New, see <a href="/x/">this</a>.</p>\n<p>1. First step. Do it.</p>\n<p>2. Second step. Do that.</p>' },
];
const ld = (qs) => `<script type="application/ld+json">${JSON.stringify({ "@type": "FAQPage", mainEntity: qs.map(([q, a]) => ({ name: q, acceptedAnswer: { text: a } })) })}</script>`;
const both = [["What is it?", "A platform."], ["How is it priced?", "New, see this. 1. First step. Do it. 2. Second step. Do that."]];
const good = `<div id="ph-answers">${render([{ question: "How is it priced?", answer: "New.\n\n1. First step. Do it.\n\n2. Second step. Do that.", order: 2 }]).sections}</div><div class="ph-faq-loop">${entryHtml("What is it?", "<p>A platform.</p>", 1)}</div>${ld(both)}`;
ok(checkPage(good, live, ["b"]).length === 0, "check: a right page passes: " + checkPage(good, live, ["b"]).join("; "));
ok(checkPage(good.replace('id="ph-answers"', ""), live).some((p) => p.includes("container")), "check: no container fails");
ok(checkPage(good.replace("</div><div class=\"ph-faq-loop\">", `</div><div class="ph-faq-loop">${entryHtml("How is it priced?", "<p>New.</p>", 2)}`), live).some((p) => p.includes("FAQ list")), "check: a question printed twice fails");
ok(checkPage(good.replace("A platform.\"", "Another.\""), live).some((p) => p.includes("FAQPage")), "check: a FAQPage that differs fails");
ok(checkPage(good, live, ["a"]).some((p) => p.includes("without its steps")) && checkPage(good, live, ["z"]).some((p) => p.includes("not published")), "check: an expected section that is not live yet fails");
const md = "## FAQ\n\n### What is it?\n\nA platform.\n\n### How is it priced?\n\nNew.\n";
const line = `- [How is it priced?](https://personalisationhub.com${P}#faq-2): New.`;
ok(checkText(md, line, PAGES[0], live).length === 0 && checkText(md, "", PAGES[0], live).length === 1, "check: the twin and /llms.txt carry the question");

/* ---------- the FAQ tools' own checks count a section as its entry ---------- */
ok(checkLoopMarkup(good, 2).problems.length === 0 && checkLoopMarkup(good, 3).problems.length === 1, "checkLoopMarkup: a section stands for its entry");
ok(checkMovedPage(good, [{ question: "What is it?", answer: "A platform." }, { question: "How is it priced?", answer: "New." }]).length === 0, "checkMovedPage: a question shown as a section is not missing from the loop");
ok(checkTwin("## Q one?\n\n## Q two?\n\n### Q two?\n", [{ question: "Q one?" }, { question: "Q two?" }]).length === 0, "checkTwin: an h2 section counts; a band asking the same question above the FAQ does not double it");
ok(checkTwin("### Q one?\n\n### Q one?\n", [{ question: "Q one?" }]).length === 1 && checkTwin("text", [{ question: "Q one?" }]).length === 1, "checkTwin: twice or missing fails");

console.log(fails ? `answer-sections.test.mjs: ${fails} of ${count} checks FAILED` : `answer-sections.test.mjs: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
