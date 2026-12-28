// node ph-website/tests/engagis-comparison-pages.test.mjs : the Elementor side of /engagis-alternative/ (16 Dec 2026, ticket
// reep4SA9HAgo7TDEqigX), tools/engagis-comparison-pages.mjs, on the Fusion Signage ticket's fixture pages (the live
// /broadsign-alternative/ and /onq-digital-alternative/ Elementor data of 16 Dec 2026 and the Retail Media page's "Comparing platforms?"
// line naming Broadsign and onQ), alone and after Fusion Signage's edits. Pure functions; php reads the snippet text; no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SLUG, PATH, IDS, ALSO_ID_ONQ, ALSO_LINK, HEADING_CSS, LINK_PAGES, ALSO_PAGES, TEMPLATE_PAGE, ONQ_PAGE, LINK_CASE_CSS, TICKET,
  content, buildEngagisPage, visibleText, editAlso, editLinkLine, addToLine, joinAnd, isApplied, esc, withFusionEdits,
} from "../tools/engagis-comparison-pages.mjs";
import * as fusion from "../tools/fusion-comparison-pages.mjs";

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

/* ---------- 1. The Engagis page, built from the snippet text on the Broadsign page's layout ---------- */
ok(TICKET === "reep4SA9HAgo7TDEqigX" && cmp.def.url === "https://personalisationhub.com/engagis-alternative/" && c.h1 === "Personalisation Hub vs Engagis for in-store retail media", "the snippet's Engagis page");
const { data, problems } = buildEngagisPage(template, cmp, "16 December 2026");
ok(problems.length === 0 && Array.isArray(data) && data.length === 1, "built with no problems: " + problems.join("; "));
const els = data[0].elements;
ok(JSON.stringify(data[0].settings) === JSON.stringify(template[0].settings) && data[0].elType === "container", "same container settings as /broadsign-alternative/");
const kinds = els.map((e) => e.widgetType + (e.settings.header_size ? ":" + e.settings.header_size : ""));
ok(JSON.stringify(kinds) === JSON.stringify(["heading:h1", "text-editor", "text-editor", "heading:h2", "text-editor", "heading:h2", "html", "button", "heading:h2", "text-editor", "heading:h2", "html", "button"]), "page order: H1, opening, Last updated, PH suits, table, CTA, Engagis suits, questions, CTA: " + kinds.join(","));
const onqKinds = onqPage[0].elements.map((e) => e.widgetType + (e.settings.header_size ? ":" + e.settings.header_size : ""));
ok(JSON.stringify(kinds) === JSON.stringify(onqKinds), "the same structure as the live /onq-digital-alternative/");
ok(els[0].settings.title === c.h1, "one H1, the snippet's");
ok(els[1].settings.editor.includes(esc(c.opening.join(" "))) && els[1].settings.editor.includes("<!-- Source: engagis.com, Media Management & Content Services page; site navigation -->"), "the opening, word for word, the Engagis sentence sourced");
ok(els[0].settings.title === "Personalisation Hub vs Engagis for in-store retail media" && els[1].settings.editor.endsWith(esc("Engagis provides managed digital signage and audiovisual services on its own Impress Plus platform.") + "</p>"), "H1, then the two PH sentences and the one Engagis sentence");
ok(els[2].settings.editor === '<p class="ph-cmp-updated">Last updated 16 December 2026</p>', "Last updated line (the deploy sets the date)");
ok(els[3].settings.title === "When Personalisation Hub suits better" && c.ph_suits.every((s) => els[4].settings.editor.includes("<li>" + esc(s.text) + "</li>")), '"When Personalisation Hub suits better" above the table, every line');
const table = els[6].settings.html;
const tStyle = template[0].elements.find((e) => e.id === "104161a").settings.html;
ok(table.startsWith(tStyle.slice(0, tStyle.indexOf("</style>"))) && table.includes(HEADING_CSS + "</style>") && /@media \(max-width:767px\)/.test(table), "the table keeps the Broadsign page's styles (stacks into cards below 768px) plus the heading case rule");
ok(c.rows.every((r) => table.includes(`<th scope="row">${esc(r.topic)}</th><td data-label="Personalisation Hub">${esc(r.ph)}</td><td data-label="Engagis"><!-- Source: engagis.com, `) && table.includes(`-->${esc(r.vs)}</td></tr>`)), "every row: topic, PH cell, Engagis cell with its engagis.com source in a comment, data-label on every cell");
ok(c.rows.length === 11 && (table.match(/Not stated on Engagis&apos;s site\./g) || []).length === 7, "11 rows, seven of them with the ticket's Not stated cell");
ok((table.match(/<tr>/g) || []).length === c.rows.length + 1 && (table.match(/data-label=/g) || []).length === c.rows.length * 2, "every row plus the header row; a data-label per cell");
ok((table.match(/<!-- Source: /g) || []).length === c.rows.length && (table.match(/<!-- Source: engagis\.com, /g) || []).length === c.rows.length, "sources are Engagis's own pages only");
ok(table.endsWith('<p class="ph-cmp-note">Engagis facts checked 16 December 2026 on engagis.com. The security and hosting statement is from the pages linked beside it.</p>'), '"Engagis facts checked 16 December 2026 on engagis.com." directly under the table');
const tBtn = template[0].elements.find((e) => e.id === "03b36a2").settings;
for (const b of [els[7], els[12]]) {
  ok(b.widgetType === "button" && b.settings.text === "Try Free with AWS" && b.settings.link.url === c.cta[1] && b.settings.background_color === tBtn.background_color, "Try Free with AWS, the live button's style, to the Marketplace listing");
}
ok(kinds[6] === "html" && kinds[7] === "button", "Try Free with AWS directly after the table");
ok(els[8].settings.title === "When Engagis may suit better" && c.suits.length === 3 && c.suits.every((s) => els[9].settings.editor.includes(esc(s.text) + "</li>")), '"When Engagis may suit better", every line');
const faq = els[11].settings.html;
ok(c.faq.every((qa, i) => faq.includes(`<details id="faq-${i + 1}"><summary>${esc(qa[0])}</summary><p>${esc(qa[1])}</p></details>`)) && (faq.match(/<details/g) || []).length === 6, "six questions, word for word (the FAQPage JSON-LD prints the same text)");
const vis = visibleText(data);
ok(!/Broadsign|onQ|Fusion|Also compare/.test(vis), "the Engagis page names no other vendor (no Also compare line)");
ok(!/Sydney|Australia/.test(vis), "no Sydney or Australia");
ok(!/personaliz/i.test(vis), "personalisation with an s");
ok(!/\$\s?\d/.test(vis), "no dollar prices");
ok(!/<img|"image"|background_image|widgetType":"image/.test(JSON.stringify(data)), "no images on the page (nothing that could show an empty screen)");
ok(JSON.stringify(buildEngagisPage(template, cmp, "16 December 2026").data) === JSON.stringify(data), "rebuilding gives the same data (fixed ids)");
const ids = JSON.stringify(data).match(/"id":"[0-9a-f]{7}"/g);
ok(new Set(ids).size === 14 && IDS.every((i) => ids.includes(`"id":"${i}"`)), "14 distinct element ids, the tool's own");
ok(!JSON.stringify(onqPage).includes('"id":"0e9a') && !JSON.stringify(template).includes('"id":"0e9a') && IDS.every((i) => !fusion.IDS.includes(i)) && ALSO_ID_ONQ !== fusion.ALSO_ID_ONQ, "ids do not clash with the Broadsign, onQ or Fusion Signage page");
ok(buildEngagisPage([], cmp, "x").problems.length > 0, "refuses a template without the Broadsign page's widgets");

/* ---------- 2. "Also compare" on /broadsign-alternative/ and /onq-digital-alternative/ ---------- */
ok(JSON.stringify(Object.keys(ALSO_PAGES).map(Number)) === JSON.stringify([10927, 11200]) && TEMPLATE_PAGE === 10927 && ONQ_PAGE === 11200, "the two comparison pages");
const b = editAlso(10927, template, "16 December 2026");
ok(b.problems.length === 0, "Broadsign: no problems: " + b.problems.join("; "));
const bAlso = b.data[0].elements.find((e) => e.id === "0a1c0e1");
ok(bAlso.settings.html === '<p class="ph-cmp-also">Also compare: <a href="/onq-digital-alternative/" style="text-transform:none">onQ Digital</a>, <a href="/engagis-alternative/" style="text-transform:none">Engagis</a></p>', "Broadsign: Engagis appended to the existing Also compare line");
ok(b.data[0].elements.length === template[0].elements.length && JSON.stringify(b.data[0].elements.filter((e) => !["0a1c0e1", "d0201f7"].includes(e.id))) === JSON.stringify(template[0].elements.filter((e) => !["0a1c0e1", "d0201f7"].includes(e.id))), "Broadsign: nothing else changes");
ok(b.data[0].elements.find((e) => e.id === "d0201f7").settings.editor === '<p class="ph-cmp-updated">Last updated 16 December 2026</p>', "Broadsign: Last updated moves to the deploy date");
ok(JSON.stringify(editAlso(10927, b.data, "16 December 2026").data) === JSON.stringify(b.data), "Broadsign: idempotent");
const o = editAlso(11200, onqPage, "16 December 2026");
ok(o.problems.length === 0, "onQ: no problems: " + o.problems.join("; "));
const oEls = o.data[0].elements;
const at = oEls.findIndex((e) => e.id === ALSO_ID_ONQ);
ok(at > 0 && oEls[at - 1].id === "0c0a00d" && oEls[at + 1].id === "0c0a00e", "onQ: Also compare after the questions, before the closing CTA");
ok(oEls[at].widgetType === "html" && oEls[at].settings.html === `<p class="ph-cmp-also">Also compare: ${ALSO_LINK}</p>` && ALSO_LINK.includes(`href="${PATH}"`), "onQ: the new line links to Engagis only");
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
const NEW = 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>, <a href="/onq-digital-alternative/">Personalisation Hub vs onQ Digital</a> and <a href="/engagis-alternative/">Personalisation Hub vs Engagis</a>.';
ok(l.data[0].elements[0].settings.paragraph.value === NEW, "the line names all three comparisons, each its own link");
ok(JSON.stringify(l.data[0].elements[0].styles) === JSON.stringify(line[0].elements[0].styles) && Object.values(l.data[0].elements[0].styles)[0].variants[0].custom_css.raw === LINK_CASE_CSS, "the line's style is unchanged (its links already keep their case)");
ok(JSON.stringify(editLinkLine(9971, l.data).data) === JSON.stringify(l.data), "link line edit is idempotent");
ok(!isApplied(9971, line) && isApplied(9971, l.data), "check: applied only after the edit");
ok(addToLine('Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>.').value === 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> and <a href="/engagis-alternative/">Personalisation Hub vs Engagis</a>.', "a one-link line becomes A and B");
const withFusion = 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>, <a href="/onq-digital-alternative/">Personalisation Hub vs onQ Digital</a> and <a href="/fusion-signage-alternative/">Personalisation Hub vs Fusion Signage</a>.';
ok(addToLine(withFusion).value === withFusion.replace(" and <a href=\"/fusion", ", <a href=\"/fusion").replace(/\.$/, ' and <a href="/engagis-alternative/">Personalisation Hub vs Engagis</a>.'), "a line Fusion Signage landed on first keeps its links and gains Engagis last");
ok(addToLine("Comparing platforms? See the <a href=\"https://personalisationhub.com/white-label-retail-media-platform/\">White Label Retail Media Platform</a>.") === null, "the other \"Comparing platforms? See the White Label ...\" sentence is not this line");
ok(addToLine('Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> today.').problem, "a line with other words is a problem, not a guess");
ok(joinAnd(["a"]) === "a" && joinAnd(["a", "b"]) === "a and b" && joinAnd(["a", "b", "c"]) === "a, b and c", "joinAnd");
ok(editLinkLine(9971, [{ id: "x", elType: "e-flexbox", settings: {}, elements: [] }]).problems.length === 1, "a page without the line is a problem, not a silent pass");
const twice = JSON.parse(JSON.stringify(line));
twice[0].elements.push(JSON.parse(JSON.stringify(line[0].elements[0])));
ok(editLinkLine(9971, twice).problems.length === 1, "two lines on one page is a problem");


/* ---------- 4. As the train ships it: Fusion Signage's edits first, then Engagis's (and the other order) ---------- */
const bF = editAlso(10927, withFusionEdits(10927, template), "");
ok(bF.problems.length === 0 && bF.data[0].elements.find((e) => e.id === "0a1c0e1").settings.html === '<p class="ph-cmp-also">Also compare: <a href="/onq-digital-alternative/" style="text-transform:none">onQ Digital</a>, <a href="/fusion-signage-alternative/" style="text-transform:none">Fusion Signage</a>, <a href="/engagis-alternative/" style="text-transform:none">Engagis</a></p>', 'Broadsign after Fusion Signage: "Also compare: onQ Digital, Fusion Signage, Engagis"');
const oF = editAlso(11200, withFusionEdits(11200, onqPage), "");
const oFEls = oF.data[0].elements;
ok(oF.problems.length === 0 && oFEls.length === onqPage[0].elements.length + 1 && oFEls.find((e) => e.id === fusion.ALSO_ID_ONQ).settings.html === '<p class="ph-cmp-also">Also compare: <a href="/fusion-signage-alternative/" style="text-transform:none">Fusion Signage</a>, <a href="/engagis-alternative/" style="text-transform:none">Engagis</a></p>' && !oFEls.some((e) => e.id === ALSO_ID_ONQ), 'onQ after Fusion Signage: one line, "Also compare: Fusion Signage, Engagis" (never Broadsign)');
const lF = editLinkLine(9971, withFusionEdits(9971, line));
ok(lF.problems.length === 0 && lF.data[0].elements[0].settings.paragraph.value === withFusion.replace(" and <a href=\"/fusion", ", <a href=\"/fusion").replace(/\.$/, ' and <a href="/engagis-alternative/">Personalisation Hub vs Engagis</a>.'), "retail media line after Fusion Signage: Broadsign, onQ Digital, Fusion Signage and Engagis, Engagis last");
ok(isApplied(10927, bF.data) && isApplied(11200, oF.data) && isApplied(9971, lF.data) && fusion.isApplied(10927, bF.data) && fusion.isApplied(11200, oF.data) && fusion.isApplied(9971, lF.data), "check: both tickets' edits are seen as applied on the combined pages");
const rev = fusion.editAlso(11200, editAlso(11200, onqPage, "").data, "");
ok(rev.problems.length === 0 && (JSON.stringify(rev.data).match(/class=\\"ph-cmp-also\\"/g) || []).length === 1 && isApplied(11200, rev.data) && fusion.isApplied(11200, rev.data), "the other order also gives one Also compare line carrying both");
ok(JSON.stringify(withFusionEdits(10927, bF.data)) === JSON.stringify(bF.data), "Fusion Signage's edit is not applied twice");

console.log(fails ? `engagis-comparison-pages: ${fails} of ${count} checks FAILED` : `engagis-comparison-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
