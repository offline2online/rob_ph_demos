// node ph-website/tests/onq-comparison-pages.test.mjs : the Elementor side of /onq-digital-alternative/ (16 Dec 2026, ticket
// 0vOCmpLtu9QR53amxrhZ), tools/onq-comparison-pages.mjs, on fixture pages (the live /broadsign-alternative/ Elementor data of 15 Dec
// 2026 and the Retail Media page's "Comparing platforms?" line). Pure functions; php reads the snippet text; no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SLUG, ALSO_ID, ALSO_HTML, OLD_LINE, NEW_LINE, LINK_CASE_CSS, LINK_CASE_CSS_TEXT, HEADING_CSS, LINK_PAGES, TEMPLATE_PAGE,
  content, buildOnqPage, visibleText, editBroadsign, editLinkLine, isApplied, esc, longDate,
} from "../tools/onq-comparison-pages.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", "onq-comparison", f), "utf8"));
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
const cmp = content(SLUG);
const c = cmp.content;

/* ---------- 1. The onQ page, built from the snippet text on the Broadsign page's layout ---------- */
ok(cmp.def.url === "https://personalisationhub.com/onq-digital-alternative/" && c.h1 === "Personalisation Hub vs onQ Digital for in-store retail media", "the snippet's onQ page");
const { data, problems } = buildOnqPage(template, cmp, "16 December 2026");
ok(problems.length === 0 && Array.isArray(data) && data.length === 1, "built with no problems: " + problems.join("; "));
const els = data[0].elements;
ok(JSON.stringify(data[0].settings) === JSON.stringify(template[0].settings) && data[0].elType === "container", "same container settings as /broadsign-alternative/");
const kinds = els.map((e) => e.widgetType + (e.settings.header_size ? ":" + e.settings.header_size : ""));
ok(JSON.stringify(kinds) === JSON.stringify(["heading:h1", "text-editor", "text-editor", "heading:h2", "text-editor", "heading:h2", "html", "button", "heading:h2", "text-editor", "heading:h2", "html", "button"]), "page order: H1, opening, Last updated, PH suits, table, CTA, onQ suits, questions, CTA: " + kinds.join(","));
ok(kinds.filter((k) => k === "heading:h1").length === 1 && els[0].settings.title === c.h1, "one H1, the snippet's");
ok(els[1].settings.editor.includes(esc(c.opening.join(" "))), "the opening, word for word");
ok(els[2].settings.editor === '<p class="ph-cmp-updated">Last updated 16 December 2026</p>', "Last updated line (the deploy sets the date)");
ok(els[3].settings.title === "When Personalisation Hub suits better" && c.ph_suits.every((s) => els[4].settings.editor.includes("<li>" + esc(s.text) + "</li>")), '"When Personalisation Hub suits better" above the table, every line');
const table = els[6].settings.html;
const tStyle = template[0].elements.find((e) => e.id === "104161a").settings.html;
ok(table.startsWith(tStyle.slice(0, tStyle.indexOf("</style>"))) && table.includes(HEADING_CSS + "</style>"), "the table keeps the Broadsign page's styles (stacks into cards below 768px) plus the heading case rule");
ok(c.rows.every((r) => table.includes(`<th scope="row">${esc(r.topic)}</th><td data-label="Personalisation Hub">${esc(r.ph)}</td><td data-label="onQ Digital"><!-- Source: `) && table.includes(`-->${esc(r.vs)}</td></tr>`)), "every row: topic, PH cell, onQ cell with its onqdigitalgroup.com.au source in a comment, data-label on every cell");
ok((table.match(/<tr>/g) || []).length === c.rows.length + 1 && (table.match(/data-label=/g) || []).length === c.rows.length * 2, "10 rows plus the header row; a data-label per cell");
ok(table.includes("<!-- Source: https://onqdigitalgroup.com.au/services/retail-media-cms -->") && !/<!-- Source: https:\/\/(?!onqdigitalgroup\.com\.au\/)/.test(table), "sources are onQ's own pages only");
ok(table.endsWith('<p class="ph-cmp-note">onQ facts checked 16 December 2026 on onqdigitalgroup.com.au. The ISO 27001 statement is from the page linked beside it. A date beside a source is the day we read it.</p>'), '"onQ facts checked 16 December 2026" directly under the table');
const tBtn = template[0].elements.find((e) => e.id === "03b36a2").settings;
for (const b of [els[7], els[12]]) {
  ok(b.settings.text === "Try Free with AWS" && b.settings.link.url === c.cta[1] && b.settings.background_color === tBtn.background_color && b.settings.border_color === tBtn.border_color, "Try Free with AWS, the live button's style, to the Marketplace listing");
}
ok(els[8].settings.title === "When onQ Digital may suit better" && c.suits.every((s) => els[9].settings.editor.includes(esc(s.text) + "</li>")), '"When onQ Digital may suit better", every line, after the table CTA');
const faq = els[11].settings.html;
ok(c.faq.every((qa, i) => faq.includes(`<details id="faq-${i + 1}"><summary>${esc(qa[0])}</summary><p>${esc(qa[1])}</p></details>`)) && (faq.match(/<details/g) || []).length === 6, "six questions, word for word (the FAQPage JSON-LD prints the same text)");
const vis = visibleText(data);
ok(!/Broadsign/.test(vis), "the onQ page names no other vendor (no Broadsign, no Also compare)");
ok(!/personaliz/i.test(vis), "personalisation with an s");
ok(JSON.stringify(buildOnqPage(template, cmp, "16 December 2026").data) === JSON.stringify(data), "rebuilding gives the same data (fixed ids)");
ok(new Set(JSON.stringify(data).match(/"id":"[0-9a-f]{7}"/g)).size === 14, "14 distinct element ids");
ok(buildOnqPage([], cmp, "x").problems.length > 0, "refuses a template without the Broadsign page's widgets");
ok(longDate(new Date(Date.UTC(2026, 11, 16))) === "16 December 2026", "Last updated date format");

/* ---------- 2. /broadsign-alternative/: "Also compare: onQ Digital" ---------- */
const b = editBroadsign(template, "16 December 2026");
ok(b.problems.length === 0, "Broadsign edit: no problems");
const bEls = b.data[0].elements;
const at = bEls.findIndex((e) => e.id === ALSO_ID);
ok(at > 0 && bEls[at - 1].id === "4a600a6" && bEls[at + 1].id === "03b36a2", "Also compare sits after the questions, before the closing CTA");
ok(bEls[at].widgetType === "html" && bEls[at].settings.html === ALSO_HTML && ALSO_HTML.includes('href="/onq-digital-alternative/"') && ALSO_HTML.includes(">onQ Digital</a>") && ALSO_HTML.includes("text-transform:none"), "the ticket's wording, linked, onQ's own case");
ok(bEls.find((e) => e.id === "d0201f7").settings.editor === '<p class="ph-cmp-updated">Last updated 16 December 2026</p>', "Broadsign Last updated moves to the deploy date");
ok(bEls.length === template[0].elements.length + 1 && JSON.stringify(bEls.filter((e) => e.id !== ALSO_ID && e.id !== "d0201f7")) === JSON.stringify(template[0].elements.filter((e) => e.id !== "d0201f7")), "nothing else on the Broadsign page changes");
ok(JSON.stringify(editBroadsign(b.data, "16 December 2026").data) === JSON.stringify(b.data), "Broadsign edit is idempotent");
ok(!isApplied(TEMPLATE_PAGE, template) && isApplied(TEMPLATE_PAGE, editBroadsign(template, "").data), "check: Broadsign page applied only after the edit");

/* ---------- 3. The retail media pages' "Comparing platforms?" line ---------- */
const line = fx("link-line-9971.json");
ok(JSON.stringify(Object.keys(LINK_PAGES).map(Number)) === JSON.stringify([3266, 9971, 10785]), "the three retail media pages");
const l = editLinkLine(9971, line);
ok(l.problems.length === 0, "link line: no problems: " + l.problems.join("; "));
const p = l.data[0].elements[0];
ok(p.settings.paragraph.value === NEW_LINE && NEW_LINE === 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> and <a href="/onq-digital-alternative/">Personalisation Hub vs onQ Digital</a>.', "the line names both comparisons, each its own link");
const v = Object.values(p.styles)[0].variants[0];
ok(v.custom_css && v.custom_css.raw === LINK_CASE_CSS && Buffer.from(LINK_CASE_CSS, "base64").toString() === LINK_CASE_CSS_TEXT && LINK_CASE_CSS_TEXT === "& a { text-transform: none !important; }", "its links keep their case (onQ, not OnQ)");
ok(JSON.stringify(v.props) === JSON.stringify(Object.values(line[0].elements[0].styles)[0].variants[0].props), "the line's own size and margin are unchanged");
ok(JSON.stringify(editLinkLine(9971, l.data).data) === JSON.stringify(l.data), "link line edit is idempotent");
ok(!isApplied(9971, line) && isApplied(9971, l.data), "check: applied only after the edit");
ok(editLinkLine(9971, [{ id: "x", elType: "e-flexbox", settings: {}, elements: [] }]).problems.length === 1, "a page without the line is a problem, not a silent pass");
const twice = JSON.parse(JSON.stringify(line));
twice[0].elements.push(JSON.parse(JSON.stringify(line[0].elements[0])));
ok(editLinkLine(9971, twice).problems.length === 1, "two lines on one page is a problem");
const css = JSON.parse(JSON.stringify(line));
Object.values(css[0].elements[0].styles)[0].variants[0].custom_css = { raw: "eA==" };
ok(editLinkLine(9971, css).problems.some((m) => m.includes("already has custom CSS")), "existing custom CSS is never overwritten");
ok(OLD_LINE.includes('href="/broadsign-alternative/"'), "the line as it is live on 15 Dec 2026");

console.log(fails ? `onq-comparison-pages: ${fails} of ${count} checks FAILED` : `onq-comparison-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
