// node ph-website/tests/hospitality-qr-answer.test.mjs : the Pubs & Hospitality page's QR Control answer says what the screen does
// (ph-website/tools/hospitality-qr-answer.mjs; ticket EIN0hm0vTCUVQcQbHPqP, 25 Dec 2026). Pure functions and the repo's own snippet
// files, no network.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { TICKET, PAGE, ENTRY, OLD_PHRASE, MUST_SAY, wordCount, answerProblems, norm, withNewAnswer, staticLoopHtml, previewData, loopAnswer, pageProblems, markdownProblems, fullSection, snippetAnswer } from "../tools/hospitality-qr-answer.mjs";
import { idsFor } from "../tools/faq-migration.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const snippetFile = (f) => path.join(here, "..", "snippets", "ph-industry-enhancements", f);
const snippet = (f) => fs.readFileSync(snippetFile(f), "utf8");

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

// The answer as the ticket asks for it.
ok(TICKET === "EIN0hm0vTCUVQcQbHPqP" && PAGE.id === 9861 && PAGE.path === "/industries/hospitality/", "one page: Pubs & Hospitality (9861)");
ok(ENTRY.bankId === "industries-hospitality-04" && ENTRY.order === 4 && ENTRY.question === "Can guests control a venue screen from their phone?", "one Answer Engine entry: industries-hospitality-04, the page's fourth question");
ok(answerProblems(ENTRY.answer).length === 0, "the new answer keeps the page's pattern and says everything the ticket asks: " + answerProblems(ENTRY.answer).join("; "));
ok(wordCount(ENTRY.answer) >= 40 && wordCount(ENTRY.answer) <= 80, `the new answer is 40 to 80 words (${wordCount(ENTRY.answer)})`);
ok(wordCount("Today's menu, a well-known chef: 3 offers.") === 7, "words are counted as industry-answers.test.php counts them");
ok(ENTRY.answer.startsWith("Yes. With QR Control a venue screen shows a QR code that keeps changing; the guest scans it with their phone") && ENTRY.answer.includes("with nothing to download"), "the opening is kept: scan the changing QR code, nothing to download");
ok(/On their phone they browse[^.]*menu, events or offers/.test(ENTRY.answer), "what is on the phone: the menu, events or offers");
ok(/the screen stays in sync, adding content made for the big screen/.test(ENTRY.answer), "what the screen does: it stays in sync and adds content made for the big screen");
ok(/tap today's specials and the screen can play a celebrity chef talking through them/.test(ENTRY.answer), "one example, worded as something a venue can show: a celebrity chef on today's specials");
ok(ENTRY.answer.endsWith("The next step, such as joining the waitlist, appears on their phone."), "the next step stays on the phone");
for (const term of ["QR Control", "mobile store site", "screen"]) ok(ENTRY.answer.includes(term), `established term: ${term}`);
ok(!/\b(customer|client|brand)s?\b/i.test(ENTRY.answer) && !/[A-Z][a-z]+ [A-Z][a-z]+'s (kitchen|restaurant)/.test(ENTRY.answer), "no customer, client or brand is named or claimed (R2.1, G5.1)");
ok(MUST_SAY.length === 8 && MUST_SAY.every(([, w]) => ENTRY.answer.includes(w)), "every required point is in the answer word for word");
ok(answerProblems(ENTRY.was).some((p) => p.includes(OLD_PHRASE)) && answerProblems(ENTRY.waited).some((p) => p.includes(OLD_PHRASE)), `the answer until now, and the 23 Dec 2026 wording, said only "${OLD_PHRASE}"`);
ok(answerProblems(ENTRY.answer + " And more words to take it past the limit of eighty.").some((p) => /40 to 80/.test(p)), "a longer answer is refused");
ok(answerProblems(ENTRY.answer.replace("Yes. ", "")).some((p) => /first sentence/.test(p)), "an answer that does not open with the answer is refused");

// The snippet's own copy (industry-faq.php: prints nothing while the page shows the FAQ loop) holds the same words, and only this page changed.
ok(snippetAnswer() === ENTRY.answer, "industry-faq.php: the hospitality answer is the Answer Engine's new text, word for word");
const faq = snippet("industry-faq.php");
ok(!faq.includes("a venue screen shows a QR code that keeps changing; the guest scans it with their phone camera"), "industry-faq.php: the old hospitality answer is gone");
const others = ["pharmacy", "store", "store", "restaurant", "branch"];
ok((faq.match(/and the phone becomes the remote control, with nothing to download/g) || []).length === 5, "industry-faq.php: the five other industry pages' QR Control answers are unchanged (pharmacy, telco, fashion, quick service restaurants, banking)");
for (const w of new Set(others)) ok(faq.includes(`Yes. With QR Control a ${w} screen shows a QR code that keeps changing;`), `industry-faq.php: the "${w} screen" answer is still there`);
ok(snippetAnswer("x 'Can guests control a venue screen from their phone?',\n 'a',\n 'Can guests control a venue screen from their phone?',\n 'b',") === null, "a question printed twice is not read as one answer");
const bytes = fs.readFileSync(snippetFile("industry-faq.php"));
const man = JSON.parse(fs.readFileSync(path.join(here, "..", "snippets", "MANIFEST.json"), "utf8"));
const mf = man.flatMap((e) => e.files || []).filter((f) => f.name === "industry-faq.php");
ok(mf.length === 1 && mf[0].bytes === bytes.length && mf[0].sha256 === crypto.createHash("sha256").update(bytes).digest("hex"), "MANIFEST.json lists industry-faq.php with its bytes and sha256");

// The 16 Dec 2026 import records are history and keep the answer as it was then.
for (const f of [path.join(here, "..", "data", "faq-migration-source.json"), path.join(here, "..", "..", "backlog-tracker", "functions", "site-questions-import.json")]) {
  const rec = JSON.parse(fs.readFileSync(f, "utf8"));
  const list = Array.isArray(rec) ? rec : rec.questions || rec.entries || Object.values(rec).find(Array.isArray) || [];
  const e = list.find((q) => q.id === ENTRY.bankId);
  ok(e && e.answer === ENTRY.was, `${path.basename(f)}: the import record keeps the answer of 16 Dec 2026`);
}

// The page's nine entries with the new answer in place; nothing else changes.
const list = ["What is pub digital signage?", "What should screens in a pub or venue show?", "How does personalisation work in pubs and hospitality venues?", ENTRY.question, "How do we connect bookings, our app and the venue?"].map((q, i) => ({ question: q, answer: q === ENTRY.question ? ENTRY.was : `Answer ${i + 1} with today's [link](/store-sites/).` }));
const next = withNewAnswer(list);
ok(next.length === 5 && next[3].answer === ENTRY.answer && next.filter((e, i) => i !== 3).every((e, i) => e.answer === list.filter((x, j) => j !== 3)[i].answer), "only this question's answer changes");
ok(list[3].answer === ENTRY.was, "the list passed in is not changed");
let threw = 0;
for (const bad of [list.filter((e) => e.question !== ENTRY.question), [...list, list[3]]]) {
  try {
    withNewAnswer(bad);
  } catch {
    threw++;
  }
}
ok(threw === 2, "a page without the question, or with it twice, stops the preview");

// The preview copy: the loop embed becomes a static rendering; the rest of the page is left alone.
const embedId = idsFor(PAGE.id).embed;
ok(embedId === "f0b219861", "the page's own FAQ loop embed id");
const cardRow = { id: "34f9e48", elType: "e-flexbox", settings: { link: { $$type: "link", value: { destination: { $$type: "url", value: "https://personalisationhub.com/store-sites/" } } } }, elements: [
  { id: "9b19579", elType: "widget", widgetType: "e-heading", settings: { title: { $$type: "escaped-html", value: "Check-in and click and collect" } }, elements: [] },
  { id: "c1", elType: "widget", widgetType: "e-paragraph", settings: { paragraph: { $$type: "escaped-html", value: "Booked guests check in on arrival and are seated faster." } }, elements: [] },
  { id: "c2", elType: "widget", widgetType: "e-paragraph", settings: { paragraph: { $$type: "escaped-html", value: "Explore store sites" } }, elements: [] },
] };
const pageData = (withCard) => [
  { id: "hero", elType: "e-flexbox", settings: {}, elements: [{ id: "h1", elType: "widget", widgetType: "e-heading", settings: { title: { $$type: "escaped-html", value: "Every guest, a regular." } }, elements: [] }, ...(withCard ? [cardRow] : [])] },
  { id: "78d079a7", elType: "e-flexbox", settings: { _cssid: { $$type: "string", value: "ph-faq" } }, elements: [{ id: embedId, elType: "widget", widgetType: "template", settings: { template_id: "11615", _element_cache: "no" }, elements: [] }] },
];
const src = pageData(true);
const before = JSON.stringify(src);
const pv = previewData(src, next);
ok(JSON.stringify(src) === before, "the page's data passed in is not changed");
ok(pv.problems.length === 0 && pv.changes.length === 2, "preview: the loop embed and the Check-in card heading, no problems");
const widget = pv.data[1].elements[0];
ok(widget.id === embedId && widget.widgetType === "html" && pv.data[1].elements.length === 1 && pv.data[1].settings._cssid.value === "ph-faq", "preview: the embed becomes one HTML widget in the same container (#ph-faq)");
ok(loopAnswer(widget.settings.html) === ENTRY.answer && (widget.settings.html.match(/<details class="ph-faq-entry"/g) || []).length === 5 && widget.settings.html.includes(`ticket ${TICKET}`), "preview: the loop's own markup, one entry per question, with the new answer");
ok(widget.settings.html.includes('<a href="/store-sites/">link</a>') && !/<details[^>]*>[^<]*<summary>[^<]*<[^/]/.test(widget.settings.html), "preview: a link in an answer is a link, as the loop prints it");
ok(pv.data[0].elements[1].elements[0].settings.title.value === "Check-in" && JSON.stringify(pv.data[0].elements[0]) === JSON.stringify(src[0].elements[0]), "preview: the Check-in card heading of the same train is applied; the hero is untouched");
const noCard = previewData(pageData(false), next);
ok(noCard.problems.length === 0 && noCard.changes.some((c) => /left as the live page has it/.test(c)) && noCard.data[1].elements[0].widgetType === "html", "preview: a page whose card cannot be edited cleanly still gets the new answer, card untouched");
ok(previewData([src[0]], next).problems.length === 1 && previewData([src[1], src[1]], next).problems.length === 1, "preview: no embed, or two, is a problem and nothing is made");

// The served page once the answer is live: the loop, the one FAQPage, and no old words.
const ld = (a, n = 1) => Array.from({ length: n }, () => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: ENTRY.question, acceptedAnswer: { "@type": "Answer", text: a } }] }] })}</script>`).join("");
const html = (a, n = 1) => `<html><head><style>.x{content:"${OLD_PHRASE}"}</style>${ld(a, n)}</head><body><div id="ph-faq">${staticLoopHtml(withNewAnswer(list).map((e) => (e.question === ENTRY.question ? { ...e, answer: a } : e)))}</div></body></html>`;
ok(pageProblems(html(ENTRY.answer)).length === 0, "live check: the new answer in the loop and in the one FAQPage passes: " + pageProblems(html(ENTRY.answer)).join("; "));
ok(pageProblems(html(ENTRY.answer).replace(/today's/g, "today&#8217;s")).length === 0 && pageProblems(html(ENTRY.answer).replace(/today's/g, "today&apos;s")).length === 0, "live check: an apostrophe written as an entity is the same words");
ok(pageProblems(html(ENTRY.was)).length === 3, "live check: the answer until now fails (the loop, the FAQPage, the old words)");
ok(pageProblems(html(ENTRY.answer, 2)).some((p) => /2 FAQPage/.test(p)) && pageProblems(html(ENTRY.answer, 0)).some((p) => /0 FAQPage/.test(p)), "live check: exactly one FAQPage");
ok(pageProblems(html(ENTRY.answer, 0), { faqPage: false }).length === 0, "preview check: a draft copy prints no FAQPage of its own, so only the visible answer is read");
ok(pageProblems(html(ENTRY.answer).replace(ld(ENTRY.answer), ld(ENTRY.was))).some((p) => /FAQPage answer/.test(p)), "live check: a FAQPage that still holds the old answer fails");
ok(pageProblems("<html><body><p>No questions here.</p></body></html>", { faqPage: false }).some((p) => /not in the FAQ loop/.test(p)), "live check: a page without the question fails");
ok(norm("<p>Today&apos;s  menu &amp; more</p>") === "Today's menu & more", "text is read as a reader sees it");

// The markdown copies: the twin and the page's section of /llms-full.txt.
const twin = (a) => `# Personalisation Hub for Pubs & Hospitality\n\n## FAQ\n\n### What is pub digital signage?\n\nScreens.\n\n### ${ENTRY.question}\n\n${a}\n\n### How do we connect bookings, our app and the venue?\n\nBy context.\n`;
ok(markdownProblems(twin(ENTRY.answer)).length === 0, "twin check: the question once, the new answer under it");
ok(markdownProblems(twin(ENTRY.was)).length === 2 && markdownProblems(twin(ENTRY.answer) + `\n### ${ENTRY.question}\n\nAgain.\n`).some((p) => /2 times/.test(p)), "twin check: the old answer, or the question twice, fails");
const full = `---\n\nURL: https://personalisationhub.com/industries/fashion/\n\n### Can shoppers control a store screen from their phone?\n\n${OLD_PHRASE}\n\n---\n\nURL: https://personalisationhub.com/industries/hospitality/\n\n${twin(ENTRY.answer)}\n---\n\nURL: https://personalisationhub.com/industries/telco/\n`;
ok(markdownProblems(fullSection(full)).length === 0 && fullSection("nothing") === "", "/llms-full.txt: only this page's own section is read, so the other pages keep their answers");

// /llms.txt lists this page's questions, never its answers: nothing there carries the text.
const llms = snippet("llms.php");
ok(!llms.includes(OLD_PHRASE) && !llms.includes("celebrity chef"), "llms.php carries neither the old nor the new answer (the page's line lists questions only)");

console.log(fails ? `hospitality-qr-answer: ${fails} of ${count} checks FAILED` : `hospitality-qr-answer: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
