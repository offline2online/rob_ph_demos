// node ph-website/tests/retail-media-guide-pages.test.mjs : the Elementor side of the guide page /best-retail-media-platforms/
// (16 Dec 2026, ticket aAOJ3ZVetVScGaBOIcks), tools/retail-media-guide-pages.mjs, on fixture pages read from the live site on
// 16 Dec 2026 (/broadsign-alternative/ with its "Also compare" line, /fusion-signage-alternative/ without one, and the Retail Media
// page's container holding its "Comparing platforms?" line). Pure functions; php reads the snippet text; no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SLUG, PATH, MOUNT, IDS, MOUNT_ID_V3, MOUNT_ID_ATOMIC, LIVE_AT, LIVE_AT_GMT, SITE_TZ, TICKET, GUIDE_CSS,
  content, esc, visibleText, buildGuidePage, editComparison, editRetailMedia, hasMount, scheduleBody, joinAnd,
} from "../tools/retail-media-guide-pages.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", "guide", f), "utf8"));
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
const fusionPage = fx("page-11234-elementor.json");
const rmLine = fx("link-line-9971.json");
const guide = content(SLUG);
const c = guide.content;

/* ---------- 1. The guide page, built from the snippet text on the Broadsign page's layout ---------- */
ok(TICKET === "aAOJ3ZVetVScGaBOIcks" && guide.def.url === "https://personalisationhub.com/best-retail-media-platforms/" && c.h1 === "Best in-store retail media platforms and CMS in 2027", "the snippet's guide page");
const { data, problems } = buildGuidePage(template, guide);
ok(problems.length === 0 && Array.isArray(data) && data.length === 1, "built with no problems: " + problems.join("; "));
const els = data[0].elements;
ok(JSON.stringify(data[0].settings) === JSON.stringify(template[0].settings) && data[0].elType === "container" && data[0].id === IDS[0], "same container settings as /broadsign-alternative/");
const kinds = els.map((e) => e.widgetType + (e.settings.header_size ? ":" + e.settings.header_size : ""));
const want = ["heading:h1", "text-editor", "text-editor", "heading:h2", "text-editor", "heading:h2", "html", "button", "heading:h2"];
for (let i = 0; i < 5; i++) want.push("heading:h3", "text-editor");
want.push("heading:h2", "text-editor", "heading:h2", "html", "button");
ok(JSON.stringify(kinds) === JSON.stringify(want), "page order: H1, answer, Last updated, How we compared them, table, CTA, five option sections, CMS section, questions, CTA: " + kinds.join(","));
ok(kinds.filter((k) => k === "heading:h1").length === 1 && els[0].settings.title === c.h1, "one H1, the snippet's");
ok(els[1].settings.editor === "<p>" + esc(c.answer.join(" ")) + "</p>", "the two-sentence answer first, word for word");
ok(els[2].settings.editor === '<p class="ph-cmp-updated">Last updated 1 January 2027</p>', "Last updated 1 January 2027");
ok(!JSON.stringify(data).includes("2026"), 'no "2026" anywhere in the page data');
ok(els[4].settings.editor.includes(esc(c.method[0])) && c.method_links.every(([l, h]) => els[4].settings.editor.includes(`<a href="${h}" style="text-transform:none">${esc(l)}</a>`)), "How we compared them: the criteria and a link to each comparison page");
ok(!/December|checked \d/.test(visibleText(data)), "no check date printed on the guide");
const table = els[6].settings.html;
const tStyle = template[0].elements.find((e) => e.id === "104161a").settings.html;
ok(table.startsWith(tStyle.slice(0, tStyle.indexOf("</style>"))) && table.includes(GUIDE_CSS + "</style>") && /@media \(max-width:767px\)/.test(table), "the table keeps the comparison pages' styles (stacks into cards below 768px) plus the guide's width rule");
ok(c.rows.every((r) => table.includes(`<th scope="row">${esc(r.option)}</th>`) && r.cells.every((cell, i) => table.includes(`<td data-label="${esc(c.cols[i])}">${esc(cell.text)}</td>`))), "every option and cell, a data-label on every cell");
ok((table.match(/<tr>/g) || []).length === 6 && (table.match(/data-label=/g) || []).length === 5 * c.cols.length, "five rows plus the header row");
ok(table.indexOf("Personalisation Hub</th>") < table.indexOf("Broadsign</th>"), "Personalisation Hub is the first row");
ok(table.endsWith(`<p class="ph-cmp-note">${esc(c.table_note)}</p>`), "the note under the table");
const tBtn = template[0].elements.find((e) => e.id === "03b36a2").settings;
for (const b of [els[7], els[els.length - 1]]) {
  ok(b.widgetType === "button" && b.settings.text === "Try Free with AWS" && b.settings.link.url === c.cta[1] && b.settings.background_color === tBtn.background_color, "Try Free with AWS, the live button's style");
}
c.options.forEach((o, i) => {
  const h = els[9 + i * 2];
  const t = els[10 + i * 2].settings.editor;
  ok(h.settings.title === o.name && t.includes(`<p>${esc(o.what)}</p>`) && t.includes(`<strong>Best for:</strong> ${esc(o.best_for)}`) && o.links.every(([l, href]) => t.includes(`href="${href}"`)), "option section: " + o.name);
});
ok(els[19].settings.title === "Retail media platform or digital signage CMS?" && c.cms.every((p) => els[20].settings.editor.includes("<p>" + esc(p) + "</p>")), "the CMS section");
const faq = els[22].settings.html;
ok(c.faq.every((qa, i) => faq.includes(`<details id="faq-${i + 1}"><summary>${esc(qa[0])}</summary><p>${esc(qa[1])}</p></details>`)), "every question and answer, word for word");
ok(!/<img\b/i.test(JSON.stringify(data)), "no images");
const vt = visibleText(data);
for (const bad of ["Criteo", "CitrusAd", "PromoteIQ", "Vistar", "Koddi", "Sydney", "Australia", "personaliz"]) ok(!vt.toLowerCase().includes(bad.toLowerCase()), "the page does not say: " + bad);
ok(buildGuidePage([], guide).problems.length > 0, "a template without the layout is refused");

/* ---------- 2. The gated link: an empty mount on each linking page ---------- */
const linkHtml = guide.def.link_html;
const b = editComparison(10927, template, linkHtml);
const bEls = b.data[0].elements;
const at = bEls.findIndex((e) => e.id === MOUNT_ID_V3);
ok(b.problems.length === 0 && at > 0 && /class="ph-cmp-also"/.test(bEls[at - 1].settings.html) && bEls[at + 1].widgetType === "button", "Broadsign page: the mount after its Also compare line, before the closing CTA");
ok(bEls[at].settings.html === `<div id="${MOUNT}"></div><style>.elementor-element-${MOUNT_ID_V3}:has(#${MOUNT}:empty){display:none}</style>`, "the deployed mount is empty (the snippet fills it once the guide is live) and takes no space while empty");
ok(bEls.length === template[0].elements.length + 1 && JSON.stringify(bEls.filter((e) => e.id !== MOUNT_ID_V3)) === JSON.stringify(template[0].elements), "nothing else on the page changes");
ok(!visibleText(b.data).includes("See all retail media platforms compared"), "no link text on the live page before the guide is live");
const again = editComparison(10927, b.data, linkHtml);
ok(JSON.stringify(again.data) === JSON.stringify(b.data) && hasMount(b.data), "applying twice changes nothing");
const f = editComparison(11234, fusionPage, linkHtml, true);
const fEls = f.data[0].elements;
const fat = fEls.findIndex((e) => e.id === MOUNT_ID_V3);
ok(f.problems.length === 0 && /class="ph-cmp-faq"/.test(fEls[fat - 1].settings.html) && fEls[fat + 1].widgetType === "button", "Fusion Signage page (no Also compare line): the mount after the questions");
ok(fEls[fat].settings.html.includes(linkHtml) && visibleText(f.data).includes("See all retail media platforms compared"), "a preview copy shows the link as it will be from 1 January 2027");
const r = editRetailMedia(9971, rmLine, linkHtml);
const kids = r.data[0].elements;
const ri = kids.findIndex((e) => e.id === MOUNT_ID_ATOMIC);
ok(r.problems.length === 0 && kids[ri - 1].id === "936fd845" && kids[ri].elType === "e-flexbox" && kids[ri].settings._cssid.value === MOUNT && kids[ri].elements.length === 0, "Retail Media: an empty e-flexbox mount straight after the Comparing platforms? line");
ok(JSON.stringify(kids[ri].styles).includes('"padding"') && JSON.stringify(kids[ri].styles).includes('"size":0'), "the atomic mount has no padding");
ok(JSON.stringify(kids.filter((e) => e.id !== MOUNT_ID_ATOMIC)) === JSON.stringify(rmLine[0].elements), "nothing else in the container changes");
const rp = editRetailMedia(9971, rmLine, linkHtml, true);
ok(visibleText(rp.data).includes("See all retail media platforms compared"), "a Retail Media preview copy shows the link");
ok(editRetailMedia(9971, [{ id: "x", elType: "e-flexbox", elements: [] }], linkHtml).problems.length === 1, "a page without the line is a problem, not a guess");

/* ---------- 3. Scheduling ---------- */
ok(LIVE_AT === "2027-01-01T00:01:00" && LIVE_AT_GMT === "2026-12-31T13:01:00" && SITE_TZ === "Australia/Sydney", "12:01am 1 January 2027 Sydney time (UTC+11)");
ok(JSON.stringify(scheduleBody()) === JSON.stringify({ status: "future", date: LIVE_AT }), "the deploy schedules the page (status future), never publishes it");
ok(guide.def.live_at === "2027-01-01 00:01:00" && guide.def.tz === SITE_TZ && PATH === guide.def.path, "the tool and the snippet agree on the time and path");
ok(joinAnd(["a", "b", "c"]) === "a, b and c", "joinAnd");

console.log(fails ? `retail-media-guide-pages: ${fails} of ${count} checks FAILED` : `retail-media-guide-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
