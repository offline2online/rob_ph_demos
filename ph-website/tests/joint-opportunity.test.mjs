// node ph-website/tests/joint-opportunity.test.mjs : the bigger joint opportunity on the three retail media pages (ticket
// KmslnZNbO5nA4kXK3Ftp; ph-website/tools/joint-opportunity-pages.mjs). Pure functions and repo files only, no network:
//   - the Example uplift rows are worked out with the benefits calculator's own code (enhance.js MODELS.conv, Requirements R4.1);
//   - the Elementor edits: where each new band goes (straight after the media revenue band), idempotent, nothing else moved;
//   - copy rules: media revenue first, the example labelled illustrative and pointing to the calculator, every non-illustrative figure
//     with its publisher, report title, year and a link to the original, no client or vendor names, "personalisation" with an s;
//   - the copies AI tools read (the Retail Media twin in md.php, the RMN twin's OPERATOR_JOINT, the RMN Elementor brief, llms.txt
//     lines, the calculator outcome and the workbook note) carry the same words.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import {
  COPY, EXAMPLE, BCG_URL, BCG_TITLE, BCG_FIGURE, SECTION_ID, EXAMPLE_ID, CALC_ID, PATHS, RM, RMN, WL, EDITS, LINK_CSS_TEXT,
  exampleFigures, applyEdits, isApplied, lineHtml, lineMd, rmSection, rmCalcNote,
} from "../tools/joint-opportunity-pages.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const snip = (f) => fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", f), "utf8");
let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

/* ---------- 1. The arithmetic: the calculator's own method ---------- */
const sandbox = { module: { exports: {} }, window: {}, document: {} };
vm.runInNewContext(snip("enhance.js"), sandbox);
const { MODELS } = sandbox.module.exports;
ok(typeof MODELS.conv === "function", "enhance.js exports the calculator models");
const fig = exampleFigures();
ok(fig.salesToday === 219e6, "example network: sales today $219M a year (100 x 1,000 x 365 x 20% x $30)");
const want = [[5, 21, 365000, 10.95e6, "$11M"], [10, 22, 730000, 21.9e6, "$22M"], [15, 23, 1095000, 32.85e6, "$33M"]];
fig.rows.forEach((r, i) => {
  const [u, conv, n, sales, shown] = want[i];
  const calc = MODELS.conv({ stores: EXAMPLE.stores, traffic: EXAMPLE.traffic, conv: EXAMPLE.conv, value: EXAMPLE.value, upl: u }, { buy: "purchases", per: 365 });
  const extraRow = calc.rows.find((row) => row[0] === "Extra purchases a year");
  ok(r.uplift === u && Math.abs(r.newConv - conv) < 1e-9 && Math.abs(r.extraPurchases - n) < 1e-6 && Math.abs(r.extraSales - sales) < 1e-3, `uplift ${u}%: ${conv}% conversion, ${n} extra purchases, ${sales} extra sales`);
  ok(extraRow && Math.abs(extraRow[1] - n) < 1e-6 && Math.abs(calc.total - sales) < 1e-3, `uplift ${u}%: the calculator's own MODELS.conv gives the same figures`);
  const row = COPY.rm.exampleRows[i].join(" ");
  ok(row.includes(`Conversion up ${u}%`) && row.includes(`to ${conv}%`) && row.includes(`about ${shown} extra sales a year`), `uplift ${u}%: the visible row says ${conv}% and about ${shown}`);
  ok(row.includes(i === 2 ? "about 1.1M extra purchases" : `about ${n.toLocaleString("en-US")} extra purchases`), `uplift ${u}%: the visible row's purchases`);
});
ok(COPY.rm.exampleNetwork.includes("about $219M a year") && /100 stores, 1,000 shoppers per store per day, 20% of shoppers buy, \$30 average spend per purchase/.test(COPY.rm.exampleNetwork), "the example network as the ticket gives it");
ok(/calculator's default/.test(COPY.rm.exampleRows[2][0]) && JSON.stringify(sandbox.module.exports.CALC["retail-media"].assumptions.find((a) => a.id === "upl").def) === "15", "15% is the calculator's default uplift");
for (const k of ["rmn", "wl"]) ok(COPY[k].example[0].includes("lifting conversion by 15% (to 23%) adds about $33M in sales a year") && COPY[k].example[0].includes("100 stores with 1,000 shoppers a day each, 20% buying at $30 a purchase"), `${k}: the one-line example is the 15% row, with its inputs`);

/* ---------- 2. Copy rules ---------- */
const ILL = "Illustrative example using the Personalisation Hub benefits calculator's method; your figures will differ";
ok(COPY.rm.exampleLabel.startsWith(ILL) && /not a result or a claim/.test(COPY.rm.exampleLabel), "Retail Media: the example is labelled illustrative, not a result or a claim");
ok(COPY.rmn.example[0].startsWith(ILL) && COPY.wl.example[0].startsWith(ILL), "RMN and White Label: the one-line example is labelled illustrative");
ok(COPY.rm.exampleShared[2] === "#" + CALC_ID && /benefits calculator/.test(COPY.rm.exampleShared[1]), "the example points to the calculator to try your own numbers");
ok(/shared between you and the brands funding the offers, on top of your media revenue/.test(COPY.rm.exampleShared[0]), "the example says the value is shared with the brands funding the offers, on top of media revenue");
ok(COPY.rm.source[0].includes(BCG_FIGURE) && COPY.rm.source[0].includes("(BCG with Google, ") && COPY.rm.source[1] === BCG_TITLE && COPY.rm.source[2] === BCG_URL && COPY.rm.source[3] === ", 2020).", "the BCG figure names publisher, report title and year next to it and links the original PDF");
ok(/^https:\/\/thinkwithgoogle\.com\//.test(BCG_URL) && lineHtml(COPY.rm.source).includes(`<a href="${BCG_URL}" target="_blank">${BCG_TITLE}</a>`), "the BCG link goes to the publisher's original and opens in a new tab");
const sourced = COPY.rm.source.join("");
const figures = (t) => (t.match(/\$?\d[\d,.]*\s*(%|x|M\b)?/g) || []).filter((m) => /%|x|\$|M/.test(m));
for (const [where, t] of [["sub", COPY.rm.sub], ...COPY.rm.points.map((p, i) => [`point ${i + 1}`, p.join(" ")]), ["calculator note", COPY.rm.calcNote.join("")], ["RMN lead", COPY.rmn.p.join("")], ["White Label lead", COPY.wl.p.join("")]]) {
  ok(figures(t).length === 0, `${where}: no figure outside the illustrative example and the sourced line`);
}
ok(figures(sourced).every((f) => /2x|1\.5x/.test(f)) && /up to 2x/.test(sourced) && /up to 1\.5x/.test(sourced), "the sourced line carries only the study's own figures, each with 'up to'");
const allText = JSON.stringify(COPY);
ok(!/personaliz/i.test(allText), 'personalisation with an s');
ok(!/\b(Sydney|Australia|Australian)\b/.test(allText), "no Sydney or Australia positioning");
ok(!/\b(Broadsign|Vistar|Samsung|LG|BrightSign|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|Amazon Signage)\b/.test(allText), "no client, prospect or vendor names");
ok(!/9 out of 10|\b75\s*(%|percent)/i.test(allText) && !/the only platform/i.test(allText), "none of the unsupported claims");
ok(!/\bUSD\b|AUD|A\$|US\$/.test(allText), 'a plain "$" with no country');
ok(COPY.rm.points.length === 4 && /moment of decision/i.test(COPY.rm.points[0].join(" ")) && /advertising dollar/.test(COPY.rm.points[1][0]) && /Endemic brands/.test(COPY.rm.points[1][1]) && /computer vision/.test(COPY.rm.points[2][1]) && /edge models/.test(COPY.rm.points[2][1]) && /agentic AI/.test(COPY.rm.points[2][1]) && /AWS account/.test(COPY.rm.points[2][1]) && /Everyone wins/.test(COPY.rm.points[3][0]) && /media revenue plus incremental sales/.test(COPY.rm.points[3][1]), "the four points, in the ticket's order");
ok(/^Media revenue .* comes first\./.test(COPY.rm.sub) && /^Advertising income is the core .* comes first\./.test(COPY.rmn.p[0]) && /^Media revenue from your screens comes first\./.test(COPY.wl.p[0]), "every block says media revenue comes first");
ok(COPY.rmn.p[2] === "https://personalisationhub.com" + PATHS.retailMedia + "#" + SECTION_ID && COPY.wl.p[2] === COPY.rmn.p[2] && COPY.rmn.example[2].endsWith("#" + EXAMPLE_ID) && COPY.wl.example[2] === COPY.rmn.example[2], "RMN and White Label link to the Retail Media band and its example");
ok(/text-transform: none/.test(LINK_CSS_TEXT) && /text-decoration: underline/.test(LINK_CSS_TEXT) && /color: inherit/.test(LINK_CSS_TEXT), "links keep the paragraph's look, underlined");

/* ---------- 3. The Elementor edits (fixture pages) ---------- */
const p = (id, text, extra = {}) => ({ id, elType: "widget", widgetType: "e-paragraph", settings: { classes: { $$type: "classes", value: ["g-a414115"] }, paragraph: { $$type: "escaped-html", value: text } }, elements: [], ...extra });
const style = (sid) => ({ [sid]: { id: sid, label: "local", type: "class", variants: [{ meta: { breakpoint: "desktop", state: null }, props: {}, custom_css: null }] } });
const rmPage = () => [
  { id: "3adc2395", elType: "e-flexbox", settings: {}, elements: [] },
  { id: RM.after, elType: "e-flexbox", settings: {}, elements: [] },
  { id: "4b403246", elType: "e-flexbox", settings: {}, elements: [] },
  { id: RM.calcBand, elType: "e-flexbox", settings: { classes: { $$type: "classes", value: [] } }, elements: [{ id: RM.calcPanel, elType: "e-flexbox", settings: {}, elements: [p("1f0b0197", "row"), { id: RM.calcCtas, elType: "e-flexbox", settings: {}, elements: [] }] }] },
];
let r = applyEdits(9971, rmPage());
ok(r.problems.length === 0 && r.data.map((e) => e.id).join(",") === ["3adc2395", RM.after, RM.sectionId, "4b403246", RM.calcBand].join(","), "Retail Media: the new band sits straight after the media revenue band, nothing else moves");
const sec = r.data[2];
ok(sec.settings._cssid.value === SECTION_ID && JSON.stringify(sec.settings.classes.value) === JSON.stringify(["g-4577899", "g-764f202"]), "Retail Media: the band has its anchor and the page's own section classes");
const flat = (es) => es.flatMap((e) => [e, ...flat(e.elements || [])]);
const secEls = flat([sec]);
const texts = secEls.map((e) => (e.settings.title || e.settings.paragraph || {}).value).filter(Boolean);
ok(texts.includes(COPY.rm.h2) && secEls.find((e) => e.settings.tag && e.settings.tag.value === "h2"), "Retail Media: the H2");
ok(COPY.rm.points.every(([h, t]) => texts.includes(h) && texts.includes(t)) && secEls.filter((e) => e.settings.tag && e.settings.tag.value === "h3").length === 5, "Retail Media: four point cards and the Example uplift heading (h3)");
ok(secEls.some((e) => e.settings._cssid && e.settings._cssid.value === EXAMPLE_ID), "Retail Media: the Example uplift block has its anchor");
ok(texts.some((t) => t.includes(`<a href="${BCG_URL}" target="_blank">`)) && texts.some((t) => t.includes(`<a href="#${CALC_ID}">`)), "Retail Media: the source link and the calculator link");
ok(new Set(secEls.map((e) => e.id)).size === secEls.length && secEls.every((e) => /^[0-9a-f]{8}$/.test(e.id)), "Retail Media: element ids are unique 8-hex ids");
const calc = flat(r.data).find((e) => e.id === RM.calcBand);
const panel = flat(r.data).find((e) => e.id === RM.calcPanel);
ok(calc.settings._cssid.value === CALC_ID, "Retail Media: the calculator band gets the CSS ID the example links to");
ok(panel.elements.map((e) => e.id).join(",") === ["1f0b0197", RM.noteId, RM.calcCtas].join(","), "Retail Media: the calculator note goes after the result rows, before the buttons");
ok(rmCalcNote().settings.paragraph.value.startsWith("Beyond media revenue: ") && rmCalcNote().settings.classes.value[0] === "g-3e1faf4", "Retail Media: the note is labelled and styled as a result-row label");
ok(isApplied(9971, r.data) && !isApplied(9971, rmPage()), "Retail Media: isApplied");
const again = applyEdits(9971, r.data);
ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0, "Retail Media: applying twice changes nothing");
ok(applyEdits(9971, rmPage().filter((e) => e.id !== RM.after)).problems.length > 0, "Retail Media: a missing media revenue band is reported, nothing guessed");

const rmnPage = () => [
  { id: "f035802b", elType: "e-flexbox", settings: {}, elements: [] },
  { id: RMN.template, elType: "e-flexbox", settings: { classes: { $$type: "classes", value: ["e-77dee3f1-15b2"] }, _cssid: { $$type: "string", value: "why" } }, styles: style("e-77dee3f1-15b2"), elements: [
    { id: "ef3acf32", elType: "e-flexbox", settings: { classes: { $$type: "classes", value: [] } }, elements: [
      { id: "1391427f", elType: "widget", widgetType: "e-heading", settings: { classes: { $$type: "classes", value: ["e-372cbabb-ef4b"] }, tag: { $$type: "string", value: "h2" }, title: { $$type: "escaped-html", value: "Your head start" } }, styles: style("e-372cbabb-ef4b"), elements: [] },
      { id: "a199553e", elType: "e-flexbox", settings: { classes: { $$type: "classes", value: [] } }, elements: [
        p("878f0b9f", "one", { settings: { classes: { $$type: "classes", value: ["e-34d2363a-ba6a"] }, paragraph: { $$type: "escaped-html", value: "one" } }, styles: style("e-34d2363a-ba6a") }),
        p("b3698251", "two", { settings: { classes: { $$type: "classes", value: ["e-d929dda9-1d62"] }, paragraph: { $$type: "escaped-html", value: "two" } }, styles: style("e-d929dda9-1d62") }),
        p("5b52cbcd", "three"),
      ] },
    ] },
  ] },
  { id: RMN.after, elType: "e-flexbox", settings: {}, elements: [] },
  { id: "8c58651", elType: "e-flexbox", settings: {}, elements: [] },
];
r = applyEdits(10785, rmnPage());
ok(r.problems.length === 0 && r.data.map((e) => e.id).join(",") === ["f035802b", RMN.template, RMN.after, RMN.sectionId, "8c58651"].join(","), "RMN: the new band sits straight after the Independents band, before the FAQ");
const rb = flat([r.data[3]]);
ok(r.data[3].settings._cssid.value === "joint-opportunity" && rb.find((e) => e.settings.title && e.settings.title.value === COPY.rmn.h2), "RMN: anchor and H2");
const rbp = rb.filter((e) => e.widgetType === "e-paragraph");
ok(rbp.length === 2 && rbp[0].settings.paragraph.value === lineHtml(COPY.rmn.p) && rbp[1].settings.paragraph.value === lineHtml(COPY.rmn.example), "RMN: the lead and the one-line example, with their links");
ok(rb.every((e) => !e.styles || Object.keys(e.styles).every((k) => k.startsWith(`e-${e.id}-`) && e.settings.classes.value.includes(k))), "RMN: the copied local styles are renamed with the new ids and still applied");
ok(rbp.every((e) => Object.values(e.styles)[0].variants[0].custom_css), "RMN: the link look on both paragraphs");
ok(JSON.stringify(rmnPage()[1]) === JSON.stringify(r.data[1]), "RMN: the template band itself is unchanged");
ok(JSON.stringify(applyEdits(10785, r.data).data) === JSON.stringify(r.data), "RMN: applying twice changes nothing");

const wlPage = () => [
  { id: "8dd72b1", elType: "container", settings: {}, elements: [] },
  { id: WL.template, elType: "container", settings: { _title: "Queueing-Key Features", background_overlay_background: "classic", background_overlay_color: "#F5F5F5" }, elements: [
    { id: "4fc709e2", elType: "e-flexbox", settings: { classes: { $$type: "classes", value: ["e-640f21f2-4e11"] } }, styles: style("e-640f21f2-4e11"), elements: [
      { id: "578856e0", elType: "widget", widgetType: "e-heading", settings: { classes: { $$type: "classes", value: ["e-5af323be-49a3"] }, tag: { $$type: "string", value: "h2" }, title: { $$type: "escaped-html", value: "Built-In SSP Features" } }, styles: style("e-5af323be-49a3"), elements: [] },
      p("2a3df485", "SSP", { settings: { classes: { $$type: "classes", value: ["e-3512d66d-b1ea"] }, paragraph: { $$type: "escaped-html", value: "SSP" } }, styles: style("e-3512d66d-b1ea") }),
    ] },
  ] },
  { id: "8a3a0ae", elType: "container", settings: {}, elements: [] },
];
r = applyEdits(3266, wlPage());
ok(r.problems.length === 0 && r.data.map((e) => e.id).join(",") === ["8dd72b1", WL.template, WL.sectionId, "8a3a0ae"].join(","), "White Label: the new band sits straight after the SSP band");
const wb = flat([r.data[2]]);
ok(r.data[2].settings._element_id === "joint-opportunity" && !r.data[2].settings.background_overlay_color, "White Label: anchor, and a white band (not a second grey one)");
ok(wb.find((e) => e.settings.title && e.settings.title.value === COPY.wl.h2) && wb.filter((e) => e.widgetType === "e-paragraph").map((e) => e.settings.paragraph.value).join("|") === lineHtml(COPY.wl.p) + "|" + lineHtml(COPY.wl.example), "White Label: H2, lead and one-line example");
ok(new Set(wb.map((e) => e.id)).size === wb.length && JSON.stringify(applyEdits(3266, r.data).data) === JSON.stringify(r.data), "White Label: unique ids; applying twice changes nothing");
ok(JSON.stringify(Object.keys(EDITS)) === JSON.stringify(["3266", "9971", "10785"]), "the three pages only");

/* ---------- 4. The copies AI tools read carry the same words ---------- */
const unq = (s) => s.replace(/\\'/g, "'");
const md = unq(snip("md.php"));
const rmMd = md.slice(md.indexOf("'retail-media' => '# Launch"));
ok(rmMd.includes("## " + COPY.rm.h2.replace(/\.$/, "") + "\n" + COPY.rm.sub + "\n"), "Retail Media twin: the section and its intro");
ok(COPY.rm.points.every(([h, t]) => rmMd.includes(`- **${h}:** ${t}\n`)) && rmMd.indexOf("## Beyond media revenue") > rmMd.indexOf("## Real-time targeting for advertisers") && rmMd.indexOf("## Beyond media revenue") < rmMd.indexOf("## How a visit is personalised"), "Retail Media twin: the four points, after the media revenue sections (as on the page)");
ok(rmMd.includes(`### ${COPY.rm.exampleH}\n${COPY.rm.exampleLabel}\n\n${COPY.rm.exampleNetwork}\n`) && COPY.rm.exampleRows.every(([l, t]) => rmMd.includes(`- **${l}** ${t}\n`)) && rmMd.includes(lineMd(COPY.rm.exampleShared)) && rmMd.includes(lineMd(COPY.rm.source)), "Retail Media twin: the Example uplift block word for word, with both links");
ok(rmMd.includes(lineMd(COPY.rm.calcNote)) && rmMd.indexOf(lineMd(COPY.rm.calcNote)) > rmMd.indexOf("## Benefits calculator"), "Retail Media twin: the calculator note under the calculator");
const oc = unq(snip("operator-content.php"));
ok(oc.includes(`'${COPY.rmn.h2}'`) && COPY.rmn.p.every((x) => oc.includes(`'${x}'`)) && COPY.rmn.example.every((x) => oc.includes(`'${x}'`)), "RMN: OPERATOR_JOINT (the twin's copy) is the page's words");
const brief = fs.readFileSync(path.join(here, "..", "elementor", "run-your-own-rmn.md"), "utf8");
ok(brief.includes(`H2: "${COPY.rmn.h2}"`) && brief.includes(`"${COPY.rmn.p[0]}" then the link "${COPY.rmn.p[1]}" to \`${COPY.rmn.p[2]}\``) && brief.includes(`"${COPY.rmn.example[0]}" then the link "${COPY.rmn.example[1]}" to \`${COPY.rmn.example[2]}\``), "RMN Elementor brief: the band word for word");
const op = unq(snip("operator.php"));
ok(/take the interactive product tour\. Beyond advertising income, personalised in-store offers are a bigger joint opportunity: incremental sales for the venues and the endemic brands that fund the offers\.'/.test(op), "llms.txt RMN summary: advertising income first, then one sentence on the joint opportunity");
const JOINT = " Beyond media revenue, personalised in-store offers are a bigger joint opportunity: incremental sales for the retailer and the brands that fund the offers.";
const llms = snip("llms.php");
ok(llms.includes("so every sale is proven back to the advertiser that paid for it." + JOINT + "\n") && llms.includes("with advertiser self-service and closed loop measurement." + JOINT + "\n"), "llms.txt Retail Media and White Label lines: media revenue first, then one sentence on the joint opportunity");
const sm = unq(snip("simple-model.php"));
ok(/'joint' => 'Media revenue is the headline of this case\. Beyond it, the incremental sales from personalised offers are the bigger joint opportunity, shared between you and the brands that fund the offers\.'/.test(sm) && sm.indexOf("'joint' =>") > sm.indexOf("'retail-media' => array(") && sm.indexOf("'joint' =>") < sm.indexOf("'grocery'      => array("), "workbook and calculator outcome: the labelled joint line, Retail Media only");

console.log(fails ? `joint-opportunity: ${fails} of ${count} checks FAILED` : `joint-opportunity: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
