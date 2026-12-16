// node ph-website/tests/faq-entries.test.mjs : the Elementor side of FAQ entries (16 Dec 2026, ticket jBmGSHtgmj2i3j9IpTKR),
// tools/faq-entries.mjs, on the live /broadsign-alternative/ Elementor data of 16 Dec 2026 (fixtures/faq-entries/page-10927-elementor.json):
// the pilot's six entries equal the page's questions (same text, same order, the question bank's ids), the Loop Item and section
// templates (question as h3, answer below, one column, Query ID ph_faq_page, no pagination or load more), the pilot edit (the heading and
// HTML FAQ swapped for the section, nothing else touched), the preview's static rendering, and the deploy check's own rules (one
// FAQPage equal to the visible FAQ, every question and answer in the source in order, no client-side loading, the twin carries the text).
// Pure functions; php reads the snippet text; no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TICKET, PILOT_PAGE, HEADING_ID, FAQ_WIDGET_ID, QUERY_ID, IDS, AJAX_MARKERS, CHECK_PAGES,
  content, pilotEntries, loopItemData, entryHtml, loopCss, sectionData, pilotEdit, previewEdit, staticLoopHtml, faqPages, checkPageSource, checkMarkdown, plain, esc,
} from "../tools/faq-entries.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const page = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "faq-entries", "page-10927-elementor.json"), "utf8"));
let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};
const all = (data) => {
  const out = [];
  const w = (els) => (els || []).forEach((e) => (out.push(e), w(e.elements)));
  w(data);
  return out;
};

const faq = content().content.faq;
ok(TICKET === "jBmGSHtgmj2i3j9IpTKR" && PILOT_PAGE === 10927, "the ticket and the pilot page");
ok(faq.length === 6, "the pilot has six questions");

/* ---------- the six entries: the page's text, word for word, in order, with the question bank's ids ---------- */
const entries = pilotEntries(faq);
ok(entries.map((e) => e.bank_id).join(",") === "broadsign-alternative-01,broadsign-alternative-02,broadsign-alternative-03,broadsign-alternative-04,broadsign-alternative-05,broadsign-alternative-06", "entries: the question bank's ids for the page (site-questions-import.json)");
ok(entries.every((e, i) => e.question === faq[i][0] && e.answer === faq[i][1] && e.order === i + 1 && e.owner_page_id === 10927 && e.status === "publish"), "entries: same questions, answers and order, owned by page 10927, published");
const liveFaqHtml = all(page).find((e) => e.id === FAQ_WIDGET_ID).settings.html;
const liveQs = [...liveFaqHtml.matchAll(/<summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p>/g)].map((m) => [plain(m[1]).trim(), plain(m[2]).trim()]);
ok(JSON.stringify(liveQs) === JSON.stringify(faq.map(([q, a]) => [q, a])), "entries: equal to the live page's six questions and answers, in order");

/* ---------- 1. the Loop Item template ---------- */
const item = loopItemData();
const iw = all(item).filter((e) => e.elType === "widget");
ok(iw.length === 1 && iw[0].widgetType === "shortcode" && iw[0].settings.shortcode === "[ph_faq_entry]", "loop item: one Shortcode widget, [ph_faq_entry]");
ok(!JSON.stringify(item).includes("accordion") && !JSON.stringify(item).includes("faq_schema"), "loop item: no accordion widget (and no widget schema toggle that could print a second FAQPage)");
const snip = fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", "faq-entries.php"), "utf8");
ok(snip.includes("add_shortcode( 'ph_faq_entry'") && snip.includes("'<details class=\"ph-faq-entry\" id=\"faq-' . (int) $order . '\"><summary>' . faq_esc( $question ) . '</summary>' . $answer_html . '</details>'"), "loop item: the shortcode prints faq_entry_html(), the markup entryHtml() mirrors");
ok(entryHtml("Can I try it?", "<p>Yes.</p>", 6) === '<details class="ph-faq-entry" id="faq-6"><summary>Can I try it?</summary><p>Yes.</p></details>', "loop item: question in the summary, answer below, the page's #faq-N anchor kept");
const liveCss = (liveFaqHtml + JSON.stringify(page)).match(/\.ph-cmp-faq [^{]+\{[^}]*\}/g) || [];
ok(liveCss.length >= 4 && loopCss().includes("border-bottom:1px solid #D0D5DD") && loopCss().includes("font-weight:600;font-size:18px"), "loop styles: the comparison pages' FAQ look (rule for rule)");

/* ---------- 2. the section template ---------- */
const sec = sectionData(4242);
const sw = all(sec).filter((e) => e.elType === "widget");
ok(sw[0].widgetType === "heading" && sw[0].settings.title === "Questions" && sw[0].settings.header_size === "h2", "section: the \"Questions\" h2, as on the page today");
ok(/\bph-faq-loop\b/.test(sec[0].settings.css_classes), "section: class ph-faq-loop (the loop's styles)");
const grid = sw[1];
ok(grid.widgetType === "loop-grid" && grid.settings.template_id === "4242" && grid.settings.post_query_query_id === QUERY_ID && QUERY_ID === "ph_faq_page", "section: a Loop Grid of the Loop Item, Query ID ph_faq_page");
ok(grid.settings.columns === 1 && grid.settings.columns_mobile === 1 && grid.settings.pagination_type === "", "section: one column, no pagination");
ok(!/load_more|infinite|ajax/i.test(JSON.stringify(sec)), "section: no load more, infinite scroll or AJAX");

/* ---------- 3. the pilot edit ---------- */
const r = pilotEdit(page, 777);
ok(r.problems.length === 0 && r.changes.length === 1, "pilot: one change, no problems: " + r.problems.join("; "));
const after = all(r.data);
ok(!after.some((e) => e.id === FAQ_WIDGET_ID || e.id === HEADING_ID), "pilot: the HTML FAQ and its heading are gone");
const embed = after.find((e) => e.id === IDS.embed);
ok(embed && embed.widgetType === "template" && embed.settings.template_id === "777", "pilot: the section template embedded in their place");
const before = all(page).filter((e) => e.id !== FAQ_WIDGET_ID && e.id !== HEADING_ID).map((e) => JSON.stringify({ ...e, elements: undefined }));
const kept = after.filter((e) => e.id !== IDS.embed).map((e) => JSON.stringify({ ...e, elements: undefined }));
ok(JSON.stringify(before) === JSON.stringify(kept), "pilot: every other element unchanged, in order");
const order = page[0].elements.map((e) => e.id);
const newOrder = r.data[0].elements.map((e) => e.id);
ok(newOrder.indexOf(IDS.embed) === order.indexOf(HEADING_ID), "pilot: the section sits where the questions were");
const again = pilotEdit(r.data, 777);
ok(again.problems.length === 0 && again.changes.length === 0 && JSON.stringify(again.data) === JSON.stringify(r.data), "pilot: applying twice changes nothing");
ok(pilotEdit([{ id: "x", elType: "container", elements: [] }], 1).problems.length === 1, "pilot: a page without the FAQ widget is a problem, not a guess");

/* ---------- the preview copy: a static rendering of the loop's output ---------- */
const pv = previewEdit(page, faq);
ok(pv.problems.length === 0, "preview: no problems");
const pw = all(pv.data).find((e) => e.id === IDS.preview);
ok(pw && pw.widgetType === "html" && pw.settings.html === staticLoopHtml(faq), "preview: the FAQ widget shows the loop's markup");
ok((pw.settings.html.match(/<details class="ph-faq-entry"/g) || []).length === 6 && pw.settings.html.includes(`<style>${loopCss()}</style>`), "preview: six entries in the loop's markup, with its styles");
ok(all(pv.data).some((e) => e.id === HEADING_ID), "preview: the \"Questions\" heading kept");
ok(plain(pw.settings.html).includes(faq[3][1]), "preview: answers word for word");

/* ---------- the deploy check's rules ---------- */
const ld = (qa) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: qa.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) })}</script>`;
const body = faq.map(([q, a]) => `<h3 class="elementor-heading-title">${esc(q)}</h3><div class="elementor-widget-container"><p>${esc(a).replace(/&apos;/g, "&#8217;")}</p></div>`).join("");
const good = `<html><head>${ld(faq)}</head><body>${body}</body></html>`;
ok(checkPageSource(good, faq).length === 0, "check: a good page passes (curly apostrophes from wptexturize read as straight): " + checkPageSource(good, faq).join("; "));
ok(checkPageSource(good.replace("</head>", ld(faq) + "</head>"), faq).some((p) => /2 FAQPage/.test(p)), "check: two FAQPage blocks fail");
ok(checkPageSource(`<html><head>${ld(faq.slice(0, 5))}</head><body>${body}</body></html>`, faq).some((p) => /does not equal/.test(p)), "check: a FAQPage that differs from the visible FAQ fails");
ok(checkPageSource(`<html><head>${ld(faq)}</head><body>${body.replace(esc(faq[5][0]), "")}</body></html>`, faq).some((p) => /question not in/.test(p)), "check: a missing question fails");
const swapped = faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`);
[swapped[0], swapped[1]] = [swapped[1], swapped[0]];
ok(checkPageSource(`<html><head>${ld(faq)}</head><body>${swapped.join("")}</body></html>`, faq).some((p) => /out of order/.test(p)), "check: questions out of ph_order fail");
for (const mk of AJAX_MARKERS) ok(checkPageSource(good.replace("</body>", `<div class="${mk}"></div></body>`), faq).some((p) => p.includes(mk)), "check: client-side loading fails: " + mk);
const graph = `<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":"FAQPage","mainEntity":[]}]}</script>`;
ok(faqPages(graph).length === 1 && faqPages(graph + ld(faq)).length === 2, "check: a FAQPage inside an @graph is counted");
const twin = "## Questions\n\n" + faq.map(([q, a]) => `### ${q}\n\n${a}\n\n`).join("");
ok(checkMarkdown(twin, faq, "twin").length === 0 && checkMarkdown(twin.replace(faq[2][1], "changed"), faq, "twin").length === 1, "check: the twin must carry every question and answer");
ok(CHECK_PAGES[0] === "/broadsign-alternative/" && CHECK_PAGES.includes("/industries/retail-media/") && CHECK_PAGES.length >= 10, "check: the FAQPage count covers the pilot, the comparison pages and the industry pages");

const toolSrc = fs.readFileSync(path.join(here, "..", "tools", "faq-entries.mjs"), "utf8");
ok(!/offline2online/.test(toolSrc.replace(/never offline2online\.com/g, "")), "tool: personalisationhub.com only");
ok(/status: 'draft'/.test(toolSrc) && /comment_status: 'closed'/.test(toolSrc), "tool: the preview is a draft with comments closed");
ok(/restoring the page and unpublishing the pilot entries/.test(toolSrc), "tool: a failed live check restores the page and unpublishes the entries");

if (fails) {
  console.error(`faq-entries.test.mjs: ${fails} of ${count} checks failed`);
  process.exit(1);
}
console.log(`faq-entries.test.mjs: all ${count} checks passed`);
