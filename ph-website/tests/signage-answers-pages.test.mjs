// node ph-website/tests/signage-answers-pages.test.mjs : the Elementor edit that adds the answer sections to /digital-signage/
// (ph-website/tools/signage-answers-pages.mjs; ticket T39NSNVCakiai4z6cL8I). Pure functions only, no network.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ANCHOR, FAQ, FEATURES, SECURITY, applyEdits, band, bandHtml, content, industriesBefore, isApplied, reviewHtml, summaryHtml, tableHtml, withPreviewStyles } from "../tools/signage-answers-pages.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const box = (id, css) => ({ id, elType: "container", settings: css ? { _element_id: css } : [], elements: [] });
const { bands, sections } = content();
const cssOf = (d) => d.map((e) => e.settings._element_id || e.id);

const { hero, merged } = content().page;
const w = (id, widgetType, settings) => ({ id, elType: "widget", widgetType, settings, elements: [] });
const top = () => ({ ...box("8dd72b1"), elements: [{ ...box("56d8bb6"), elements: [w(hero.id, "text-editor", { editor: `<p>${hero.old}</p>` })] }] });
const low = Object.entries(merged).map(([id, title]) => ({ ...box(id), elements: [w("t" + id, "heading", { title }), w("e" + id, "text-editor", { editor: "<p>old</p>" })] }));
const [indH, indText] = industriesBefore();
const industry = { ...box("b5d1a01", ANCHOR), elements: [w("b5d1a02", "heading", { title: indH }), w("b5d1a03", "text-editor", { editor: indText })] };
const page = [top(), box(FEATURES), industry, box("aaa0002"), low[0], box("aaa0003"), low[1], box("f0b2370", FAQ)];
const before = JSON.stringify(page);
const r = applyEdits(page);
ok(JSON.stringify(page) === before, "the input is not changed in place");
ok(r.problems.length === 0 && same(cssOf(r.data), ["8dd72b1", SECURITY, FEATURES, ANCHOR, "aaa0002", "aaa0003", ...bands.slice(1), FAQ]), "security straight after the hero, the industry tiles after the features, the full answers straight before the FAQ, and the two merged sections gone");
ok(same(r.data.filter((e) => /^aaa|^f0b|^1fd/.test(e.id)), page.filter((e) => /^aaa|^f0b|^1fd/.test(e.id))), "nothing else on the page changes");
ok(r.data[0].elements[0].elements[0].settings.editor === `<p>${hero.new}</p>` && /[Hh]acked screens are a real risk/.test(hero.new), "the hero intro names the risk");
const change = (fn) => { const d = JSON.parse(before); fn(d); return applyEdits(d); };
ok(change((d) => { d[0].elements[0].elements[0].settings.editor = "<p>edited by hand</p>"; }).problems.length === 1, "a hero intro someone has edited is reported, not overwritten");
ok(change((d) => { d[4].elements[0].settings.title = "Another heading"; }).problems.length === 1, "a low section that has changed is reported, not removed");
ok(isApplied(r.data) && !isApplied(page), "isApplied");

// The three lower sections whose text is now a summary with a link (ticket 3Ik60BYnBoph6BMBAjpJ)
const { summaries } = content().page;
const lower = Object.entries(summaries).map(([id, s]) => ({ ...box("s" + id.slice(1)), elements: [w("h" + id.slice(1), "heading", { title: "Heading" }), w(id, "text-editor", { editor: s.old, _margin: 1 })] }));
const long = [...JSON.parse(before), ...lower];
const r4 = applyEdits(long);
const texts = r4.data.slice(-3).map((e) => e.elements[1].settings);
ok(r4.problems.length === 0 && Object.values(summaries).every((s, i) => texts[i].editor === summaryHtml(s.new) && texts[i]._margin === 1 && /<a href="\/[^"]+"/.test(texts[i].editor)), "each lower section's text becomes a summary with its link, its settings kept");
ok(r4.data.slice(-3).every((e) => e.elements[0].settings.title === "Heading") && isApplied(r4.data) && same(applyEdits(r4.data).data, r4.data), "their headings stay, and a second run changes nothing");
ok(!isApplied([...r.data, ...lower]), "a lower section with its old text is not the current page");
const hand = JSON.parse(JSON.stringify(long));
hand[hand.length - 1].elements[1].settings.editor = "<p>edited by hand</p>";
ok(applyEdits(hand).problems.length === 1, "a lower section someone has edited is reported, not overwritten");
ok(same(applyEdits(r.data).data, r.data), "a second run changes nothing");

// Another ticket's change to the page is kept; an old text is replaced where it stands
const moved = JSON.parse(JSON.stringify(r.data));
moved.splice(4, 0, box("ccc0001", "someone-elses-band"));
moved.find((e) => e.settings._element_id === "ph-ds-ai").elements[0].settings.html = "<h2>Old question?</h2>";
ok(!isApplied(moved), "an old text is not the current one");
const r2 = applyEdits(moved);
ok(r2.data.length === moved.length && same(r2.data.filter((e) => e.id !== "ccc0001"), r.data) && r2.data.some((e) => e.id === "ccc0001") && isApplied(r2.data), "the band gets its current text and the other ticket's band stays");
ok(applyEdits([top()]).problems.length === 1 && applyEdits([top()]).data.length === 1, "no industry band: reported, nothing inserted");
let threw = false;
try {
  applyEdits({});
} catch {
  threw = true;
}
ok(threw, "data that is not a list is refused");

// The page as it was live before the layouts: old-look bands high on the page end where the layouts put them (ticket XB84WtQed68HSlhf2WU6)
const oldLook = JSON.parse(JSON.stringify(r.data)).filter((e) => ![...bands, ANCHOR].includes(e.settings._element_id));
const plain = (id) => ({ ...box("d5" + id.slice(-5), id), elements: [w("e" + id, "heading", { title: "Old look?" })] });
oldLook.splice(1, 0, plain(SECURITY));
oldLook.splice(3, 0, JSON.parse(JSON.stringify(industry)), ...bands.slice(1).map(plain));
const r6 = applyEdits(oldLook);
ok(r6.problems.length === 0 && same(r6.data, r.data) && !isApplied(oldLook), "the old plain sections are replaced and moved, and nothing else changes");
const words6 = JSON.parse(before);
words6[2].elements[1].settings.editor = indText.replace("offers in the aisle", "deals in the aisle");
ok(applyEdits(words6).problems.length === 1, "an industry band someone has edited is reported, not overwritten");
ok(applyEdits(page.slice(0, -1)).problems.length === 1 && applyEdits(page.filter((e) => e.id !== FEATURES)).problems.length === 1, "no FAQ or no features band: reported, nothing written");
const shuffled = [...r.data.filter((e) => e.settings._element_id !== "ph-ds-ai")];
shuffled.splice(2, 0, r.data.find((e) => e.settings._element_id === "ph-ds-ai"));
ok(same(applyEdits(shuffled).data, r.data), "a band that was moved goes back to its place");

// Markup: the shared layouts, with every published word
const strip = (h) => h.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1").trim();
const all = [SECURITY, ANCHOR, ...bands.slice(1)];
ok(all.every((id) => { const b = band(id); return b.settings.css_classes === "ph-ans-band" && b.settings._element_id === id && b.elements.every((e) => e.widgetType === "html"); }), "each band is a shared layout container (enhance.css loads for it) with its CSS id");
const [sec, ...asked] = sections;
const secHtml = bandHtml(SECURITY)[0];
ok(/^<section class="ph-ans ph-ans-split /.test(secHtml) && /<img [^>]*alt="[^"]{20,}"/.test(secHtml), "the security question is a split with a described picture");
ok(strip(secHtml) === strip([sec.question, sec.answer, ...sec.points.flatMap(([a, b]) => [a, b]), ...sec.risks.flatMap((x) => [x.text, "Source:", x.label + "."]), ...Object.keys(sec.links)].join(" ")), "the security section says the published words once, in order, and nothing else");
ok(sec.risks.every((x) => secHtml.includes(`Source: <a href="${x.url}" target="_blank" rel="nofollow noopener">`)) && (secHtml.match(/<li class="ph-ans-card">/g) || []).length === 7, "seven points as cards; each incident with its source link");
const answers = bands.slice(1).flatMap(bandHtml);
const every = all.flatMap(bandHtml).join("");
ok(asked.length === 3 && sections.every((s) => every.split(s.question + "</h").length === 2), "four questions, each heading on the page once");
ok(asked.map((s, i) => /<section [^>]*\bid="([^"]+)"/.exec(answers[i])?.[1]).join() === "ph-ds-look-for,ph-ds-personalised,ph-ds-ai-stores", "each full answer keeps its anchor");
asked.forEach((s, i) => {
  const h = answers[i], shown = s.rows.flat();
  ok(strip(h) === strip([s.question, s.answer, "What to check", ...s.check, ...s.cols, ...shown, s.note || "", ...Object.keys(s.links)].join(" ")), `${s.question}: the full answer says the published words once, in order, and nothing else`);
  ok(/ph-ans-split/.test(h) && h.includes("ph-ans-flip") === (i % 2 === 1), `${s.question}: a split, the picture on alternate sides`);
  ok((h.match(/<tr>/g) || []).length === s.rows.length + 1 && (h.match(/scope="row"/g) || []).length === s.rows.length && (h.match(/data-label=/g) || []).length === s.rows.length * (s.cols.length - 1), `${s.question}: one table row per row, every cell labelled for the phone cards`);
  ok(!/<!--|fusion/i.test(h), `${s.question}: no competitor, in the text or in a comment`);
  ok((tableHtml(s).match(/<tr>/g) || []).length === s.rows.length + 1, `${s.question}: the angle pages' table still builds`);
});
const ind = bandHtml(ANCHOR)[0];
ok(strip(ind) === strip([indH, indText].join(" ")), "the industry tiles say the published words, and nothing else");
const anchors = (h) => [...h.matchAll(/<a [^>]*?href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((x) => [x[1], x[2]]);
ok(anchors(ind).length === 8 && same(anchors(ind), anchors(indText)), "eight tiles with the same link text and targets");
const twin = (h) => execFileSync("php", ["-r", `require ${JSON.stringify(new URL("../snippets/ph-agent-endpoint/lib.php", import.meta.url).pathname)};echo AngieSnippets\\PhAgentEndpoint___ID__\\html_to_markdown(stream_get_contents(STDIN));`], { input: h, encoding: "utf8" });
ok(twin(ind) === twin(`<h2>${indH}</h2>${indText}`), "the industry band's markdown twin is the same as before");
const styled = withPreviewStyles(r.data);
ok(styled.length === r.data.length + 1 && /<style>\/\* The parts under/.test(styled.at(-1).elements[0].settings.html) && !JSON.stringify(r.data).includes("<style>"), "only a preview draft carries a copy of the new styles");
ok(readFileSync(new URL("../review/digital-signage.html", import.meta.url), "utf8") === reviewHtml(), "review/digital-signage.html is current (signage-answers-pages.mjs review)");
// The band whose two questions moved to their industry pages (ticket PxgoOzIQBmniZYthvrew)
const gone = Object.entries(content().gone);
const [goneId, goneTitles] = gone[0];
const formats = { ...box("d5f0001", goneId), elements: goneTitles.map((title, i) => ({ ...box("d5f001" + i), elements: [w("d5f002" + i, "heading", { title }), w("d5f003" + i, "text-editor", { editor: "<p>old</p>" })] })) };
const live5 = JSON.parse(JSON.stringify(r.data));
live5.splice(live5.findIndex((e) => e.settings._element_id === "ph-ds-ai"), 0, formats);
const r5 = applyEdits(live5);
ok(gone.length === 3 && !isApplied(live5) && isApplied(r5.data) && same(r5.data, r.data) && r5.problems.length === 0 && r5.changes.filter((c) => !c.endsWith("already there")).length === 1, "the page loses the band with the two industry questions, and nothing else changes");
const edited = JSON.parse(JSON.stringify(live5));
edited.find((e) => e.settings._element_id === goneId).elements[1].elements[0].settings.title = "Another question?";
ok(applyEdits(edited).problems.length === 1, "a band someone has edited is reported, not removed");

// The competitor comparison and the tiles that repeated the questions (ticket q7L6Cy5Gm5tngSw6Ri1B), as they were live
const html = (id, css, heads) => ({ ...box(id, css), elements: heads.map((h, i) => w(id + i, "html", { html: `<section><h${i ? 3 : 2} class="ph-ans-h">${h}</h${i ? 3 : 2}><p>Text.</p></section>` })) });
const live7 = JSON.parse(JSON.stringify(r.data));
live7.splice(live7.findIndex((e) => e.settings._element_id === ANCHOR), 0, html("d5e0001", "ph-ds-questions", content().gone["ph-ds-questions"]));
live7.splice(live7.findIndex((e) => e.settings._element_id === FAQ), 0, html("d5e0002", "ph-ds-compare", content().gone["ph-ds-compare"]));
const r7 = applyEdits(live7);
ok(!isApplied(live7) && r7.problems.length === 0 && same(r7.data, r.data) && r7.changes.filter((c) => /taken out/.test(c)).length === 2, "the comparison and the repeated questions go, and nothing else changes");
live7.find((e) => e.settings._element_id === "ph-ds-compare").elements[0].settings.html = "<h2>Someone's own heading?</h2>";
ok(applyEdits(live7).problems.length === 1, "an edited comparison is reported, not removed");

console.log(fails ? `signage-answers-pages: ${fails} of ${count} FAILED` : `signage-answers-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
