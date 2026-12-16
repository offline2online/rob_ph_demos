// node ph-website/tests/fusion-comparison-pages.test.mjs : the Elementor side of /fusion-signage-alternative/ (16 Dec 2026, ticket
// frq5ya8Ktd702T5BArS9), tools/fusion-comparison-pages.mjs, on fixture pages (the live /broadsign-alternative/ and
// /onq-digital-alternative/ Elementor data of 16 Dec 2026 and the Retail Media page's "Comparing platforms?" line naming Broadsign and
// onQ). Pure functions; php reads the snippet text; no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SLUG, PATH, IDS, ALSO_ID_ONQ, ALSO_LINK, HEADING_CSS, LINK_PAGES, ALSO_PAGES, TEMPLATE_PAGE, ONQ_PAGE, LINK_CASE_CSS,
  content, buildFusionPage, visibleText, editAlso, editLinkLine, addToLine, joinAnd, isApplied, esc,
} from "../tools/fusion-comparison-pages.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", "fusion-comparison", f), "utf8"));
let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

const template = fx("page-10927-elementor.json");
const onqPage = fx("page-11200-elementor.json");
const cmp = content(SLUG);
const c = cmp.content;

/* ---------- 1. The Fusion Signage page, built from the snippet text on the Broadsign page's layout ---------- */
ok(cmp.def.url === "https://personalisationhub.com/fusion-signage-alternative/" && c.h1 === "Personalisation Hub vs Fusion Signage for in-store retail media", "the snippet's Fusion Signage page");
const { data, problems } = buildFusionPage(template, cmp, "16 December 2026");
ok(problems.length === 0 && Array.isArray(data) && data.length === 1, "built with no problems: " + problems.join("; "));
const els = data[0].elements;
ok(JSON.stringify(data[0].settings) === JSON.stringify(template[0].settings) && data[0].elType === "container", "same container settings as /broadsign-alternative/");
const kinds = els.map((e) => e.widgetType + (e.settings.header_size ? ":" + e.settings.header_size : ""));
ok(JSON.stringify(kinds) === JSON.stringify(["heading:h1", "text-editor", "text-editor", "heading:h2", "text-editor", "heading:h2", "html", "button", "heading:h2", "text-editor", "heading:h2", "html", "button"]), "page order: H1, opening, Last updated, PH suits, table, CTA, Fusion suits, questions, CTA: " + kinds.join(","));
const onqKinds = onqPage[0].elements.map((e) => e.widgetType + (e.settings.header_size ? ":" + e.settings.header_size : ""));
ok(JSON.stringify(kinds) === JSON.stringify(onqKinds), "the same structure as the live /onq-digital-alternative/");
ok(els[0].settings.title === c.h1, "one H1, the snippet's");
ok(els[1].settings.editor.includes(esc(c.opening.join(" "))) && els[1].settings.editor.includes("<!-- Source: https://fusionsignage.com.au/ https://fusionsignage.com.au/features -->"), "the opening, word for word, the Fusion sentence sourced");
ok(els[2].settings.editor === '<p class="ph-cmp-updated">Last updated 16 December 2026</p>', "Last updated line (the deploy sets the date)");
ok(els[3].settings.title === "When Personalisation Hub suits better" && c.ph_suits.every((s) => els[4].settings.editor.includes("<li>" + esc(s.text) + "</li>")), '"When Personalisation Hub suits better" above the table, every line');
const table = els[6].settings.html;
const tStyle = template[0].elements.find((e) => e.id === "104161a").settings.html;
ok(table.startsWith(tStyle.slice(0, tStyle.indexOf("</style>"))) && table.includes(HEADING_CSS + "</style>") && /@media \(max-width:767px\)/.test(table), "the table keeps the Broadsign page's styles (stacks into cards below 768px) plus the heading case rule");
ok(c.rows.every((r) => table.includes(`<th scope="row">${esc(r.topic)}</th><td data-label="Personalisation Hub">${esc(r.ph)}</td><td data-label="Fusion Signage"><!-- Source: `) && table.includes(`-->${esc(r.vs)}</td></tr>`)), "every row: topic, PH cell, Fusion cell with its fusionsignage.com.au source in a comment, data-label on every cell");
ok((table.match(/<tr>/g) || []).length === c.rows.length + 1 && (table.match(/data-label=/g) || []).length === c.rows.length * 2, "every row plus the header row; a data-label per cell");
ok(!/<!-- Source: https:\/\/(?!fusionsignage\.com\.au\/)/.test(table), "sources are Fusion Signage's own pages only");
ok(table.endsWith('<p class="ph-cmp-note">Fusion Signage facts checked 16 December 2026 on fusionsignage.com.au.</p>'), '"Fusion Signage facts checked 16 December 2026 on fusionsignage.com.au." directly under the table');
const tBtn = template[0].elements.find((e) => e.id === "03b36a2").settings;
for (const b of [els[7], els[12]]) {
  ok(b.widgetType === "button" && b.settings.text === "Try Free with AWS" && b.settings.link.url === c.cta[1] && b.settings.background_color === tBtn.background_color, "Try Free with AWS, the live button's style, to the Marketplace listing");
}
ok(kinds[6] === "html" && kinds[7] === "button", "Try Free with AWS directly after the table");
ok(els[8].settings.title === "When Fusion Signage may suit better" && c.suits.every((s) => els[9].settings.editor.includes(esc(s.text) + "</li>")), '"When Fusion Signage may suit better", every line');
const faq = els[11].settings.html;
ok(c.faq.every((qa, i) => faq.includes(`<details id="faq-${i + 1}"><summary>${esc(qa[0])}</summary><p>${esc(qa[1])}</p></details>`)) && (faq.match(/<details/g) || []).length === 6, "six questions, word for word (the FAQPage JSON-LD prints the same text)");
const vis = visibleText(data);
ok(!/Broadsign|onQ|Engagis|Also compare/.test(vis), "the Fusion Signage page names no other vendor (no Also compare line)");
ok(!/personaliz/i.test(vis), "personalisation with an s");
ok(!/\$\s?\d/.test(vis), "no dollar prices");
ok(!/<img|"image"|background_image|widgetType":"image/.test(JSON.stringify(data)), "no images on the page (nothing that could show an empty screen)");
ok(JSON.stringify(buildFusionPage(template, cmp, "16 December 2026").data) === JSON.stringify(data), "rebuilding gives the same data (fixed ids)");
const ids = JSON.stringify(data).match(/"id":"[0-9a-f]{7}"/g);
ok(new Set(ids).size === 14 && IDS.every((i) => ids.includes(`"id":"${i}"`)), "14 distinct element ids, the tool's own");
ok(!JSON.stringify(onqPage).includes('"id":"0f5a') && !JSON.stringify(template).includes('"id":"0f5a'), "ids do not clash with the Broadsign or onQ page");
ok(buildFusionPage([], cmp, "x").problems.length > 0, "refuses a template without the Broadsign page's widgets");

/* ---------- 2. "Also compare" on /broadsign-alternative/ and /onq-digital-alternative/ ---------- */
ok(JSON.stringify(Object.keys(ALSO_PAGES).map(Number)) === JSON.stringify([10927, 11200]) && TEMPLATE_PAGE === 10927 && ONQ_PAGE === 11200, "the two comparison pages");
const b = editAlso(10927, template, "16 December 2026");
ok(b.problems.length === 0, "Broadsign: no problems: " + b.problems.join("; "));
const bAlso = b.data[0].elements.find((e) => e.id === "0a1c0e1");
ok(bAlso.settings.html === '<p class="ph-cmp-also">Also compare: <a href="/onq-digital-alternative/" style="text-transform:none">onQ Digital</a>, <a href="/fusion-signage-alternative/" style="text-transform:none">Fusion Signage</a></p>', "Broadsign: Fusion Signage appended to the existing Also compare line");
ok(b.data[0].elements.length === template[0].elements.length && JSON.stringify(b.data[0].elements.filter((e) => !["0a1c0e1", "d0201f7"].includes(e.id))) === JSON.stringify(template[0].elements.filter((e) => !["0a1c0e1", "d0201f7"].includes(e.id))), "Broadsign: nothing else changes");
ok(b.data[0].elements.find((e) => e.id === "d0201f7").settings.editor === '<p class="ph-cmp-updated">Last updated 16 December 2026</p>', "Broadsign: Last updated moves to the deploy date");
ok(JSON.stringify(editAlso(10927, b.data, "16 December 2026").data) === JSON.stringify(b.data), "Broadsign: idempotent");
const o = editAlso(11200, onqPage, "16 December 2026");
ok(o.problems.length === 0, "onQ: no problems: " + o.problems.join("; "));
const oEls = o.data[0].elements;
const at = oEls.findIndex((e) => e.id === ALSO_ID_ONQ);
ok(at > 0 && oEls[at - 1].id === "0c0a00d" && oEls[at + 1].id === "0c0a00e", "onQ: Also compare after the questions, before the closing CTA");
ok(oEls[at].widgetType === "html" && oEls[at].settings.html === `<p class="ph-cmp-also">Also compare: ${ALSO_LINK}</p>` && ALSO_LINK.includes(`href="${PATH}"`), "onQ: the new line links to Fusion Signage only");
ok(oEls.length === onqPage[0].elements.length + 1, "onQ: one widget added");
ok(JSON.stringify(editAlso(11200, o.data, "16 December 2026").data) === JSON.stringify(o.data), "onQ: idempotent");
ok(!isApplied(10927, template) && isApplied(10927, editAlso(10927, template, "").data) && !isApplied(11200, onqPage) && isApplied(11200, editAlso(11200, onqPage, "").data), "check: applied only after the edit");
const broken = JSON.parse(JSON.stringify(template));
broken[0].elements.find((e) => e.id === "0a1c0e1").settings.html = '<p class="ph-cmp-also">Also compare: see below</p>';
ok(editAlso(10927, broken, "").problems.length === 1, "an Also compare line that is not a list of links is a problem, not a guess");

/* ---------- 3. The retail media pages' "Comparing platforms?" line ---------- */
ok(JSON.stringify(Object.keys(LINK_PAGES).map(Number)) === JSON.stringify([3266, 9971, 10785]), "the three retail media pages");
const line = fx("link-line-9971.json");
const l = editLinkLine(9971, line);
ok(l.problems.length === 0, "link line: no problems: " + l.problems.join("; "));
const NEW = 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>, <a href="/onq-digital-alternative/">Personalisation Hub vs onQ Digital</a> and <a href="/fusion-signage-alternative/">Personalisation Hub vs Fusion Signage</a>.';
ok(l.data[0].elements[0].settings.paragraph.value === NEW, "the line names all three comparisons, each its own link");
ok(JSON.stringify(l.data[0].elements[0].styles) === JSON.stringify(line[0].elements[0].styles) && Object.values(l.data[0].elements[0].styles)[0].variants[0].custom_css.raw === LINK_CASE_CSS, "the line's style is unchanged (its links already keep their case)");
ok(JSON.stringify(editLinkLine(9971, l.data).data) === JSON.stringify(l.data), "link line edit is idempotent");
ok(!isApplied(9971, line) && isApplied(9971, l.data), "check: applied only after the edit");
ok(addToLine('Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>.').value === 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> and <a href="/fusion-signage-alternative/">Personalisation Hub vs Fusion Signage</a>.', "a one-link line becomes A and B");
const withEngagis = 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>, <a href="/onq-digital-alternative/">Personalisation Hub vs onQ Digital</a> and <a href="/engagis-alternative/">Personalisation Hub vs Engagis</a>.';
ok(addToLine(withEngagis).value === withEngagis.replace(" and <a href=\"/engagis", ", <a href=\"/engagis").replace(/\.$/, ' and <a href="/fusion-signage-alternative/">Personalisation Hub vs Fusion Signage</a>.'), "a line another comparison page landed on first keeps its links and gains Fusion Signage last");
ok(addToLine("Comparing platforms? See the <a href=\"https://personalisationhub.com/white-label-retail-media-platform/\">White Label Retail Media Platform</a>.") === null, "the other \"Comparing platforms? See the White Label ...\" sentence is not this line");
ok(addToLine('Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> today.').problem, "a line with other words is a problem, not a guess");
ok(joinAnd(["a"]) === "a" && joinAnd(["a", "b"]) === "a and b" && joinAnd(["a", "b", "c"]) === "a, b and c", "joinAnd");
ok(editLinkLine(9971, [{ id: "x", elType: "e-flexbox", settings: {}, elements: [] }]).problems.length === 1, "a page without the line is a problem, not a silent pass");
const twice = JSON.parse(JSON.stringify(line));
twice[0].elements.push(JSON.parse(JSON.stringify(line[0].elements[0])));
ok(editLinkLine(9971, twice).problems.length === 1, "two lines on one page is a problem");

console.log(fails ? `fusion-comparison-pages: ${fails} of ${count} checks FAILED` : `fusion-comparison-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
