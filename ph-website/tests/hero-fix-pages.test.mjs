// node ph-website/tests/hero-fix-pages.test.mjs : the one hero pattern on four feature pages (ticket FDoJ0cInWGm9VIZ94vPd;
// ph-website/tools/hero-fix-pages.mjs). Pure functions on fixture pages shaped like the live ones, no network:
//   - each hero ends with at most a short subhead (under 15 words) and one intro paragraph (15 words or more), as the rendered
//     layout check (tests/hero-layout.mjs) wants them;
//   - the paragraphs taken out of the hero sit, word for word and in order, in a band straight after it; no word of the page is
//     added, lost or reworded;
//   - the H1 keeps its words and its tablet and mobile sizes, and gets the page's desktop size;
//   - applying twice changes nothing more, and a hero someone has changed since is left alone and reported.
import { EDITS, MORE_ID, BAND_ID, TEXT_ID, H1_TYPOGRAPHY, applyEdits, isApplied, paragraphs, wordCount, visibleWords } from "../tools/hero-fix-pages.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};
const find = (els, id) => {
  for (const e of els || []) {
    if (e.id === id) return e;
    const hit = find(e.elements, id);
    if (hit) return hit;
  }
  return null;
};
const lorem = (n, tag) => Array.from({ length: n }, (_, i) => tag + (i + 1)).join(" ");
const CUSTOM_64 = { ...H1_TYPOGRAPHY, typography_font_size: { unit: "px", size: 64, sizes: [] }, __globals__: { title_color: "globals/colors?id=primary", typography_typography: "" } };
const GLOBAL_80 = { __globals__: { title_color: "globals/colors?id=primary", typography_typography: "globals/typography?id=b2deeae" } };

/** A page like the live one: hero band (eyebrow, H1, text, buttons | image), then two more bands. */
function fixture(id) {
  const e = EDITS[id];
  const texts = {
    2711: `<p><strong>Stop making customers stand in line.</strong></p><p>${lorem(45, "a")}</p><p>${lorem(30, "b")}</p><p>${lorem(28, "c")}</p>`,
    3035: `<p><strong>Improve NPS, aggregate customer insights &amp; maximise revenue</strong></p><p>${lorem(20, "a")} <a href="https://personalisationhub.com/retail-queue-management/">Virtual Store Queue</a>.</p><p>${lorem(27, "b")}</p><p>${lorem(24, "c")}</p>`,
    3477: `<p>${lorem(37, "a")}</p><p>${lorem(40, "b")}</p><p>${lorem(47, "c")}</p>`,
    3973: `<p><strong>${lorem(24, "a")}</strong></p><p>${lorem(24, "b")}</p>`,
  };
  const h1 = { id: "cbd2dbf", elType: "widget", widgetType: "heading", settings: { title: "The Page Headline", header_size: "h1", ...(id === 2711 || id === 3035 ? CUSTOM_64 : GLOBAL_80) }, elements: [] };
  const text = { id: "16ba2fa", elType: "widget", widgetType: "text-editor", settings: { editor: texts[id], align: "left", __globals__: { text_color: "globals/colors?id=primary" }, eael_vto_writing_gradient_color_repeater: [{ _id: "x" }] }, elements: [] };
  const left = { id: id === 3477 ? "e0f9aa9" : "56d8bb6", elType: "container", settings: id === 2711 ? { width: { unit: "%", size: "50" }, width_tablet: { unit: "%", size: 100 } } : {}, elements: [
    { id: "00329e1", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Eyebrow</p>" }, elements: [] }, h1, text,
    { id: "281ba34", elType: "container", settings: {}, elements: [{ id: "8d1fdbe", elType: "widget", widgetType: "button", settings: { text: "Try Free with AWS" }, elements: [] }] },
  ] };
  const right = { id: "c49672d", elType: "container", settings: id === 2711 ? { width: { unit: "%", size: 52 }, width_tablet: { unit: "%", size: 100, sizes: [] } } : {}, elements: [{ id: "5d80a8f", elType: "widget", widgetType: "image", settings: {}, elements: [] }] };
  return [
    { id: e.hero, elType: "container", settings: {}, elements: [left, right] },
    { id: "aaaa001", elType: "container", settings: {}, elements: [{ id: "aaaa002", elType: "widget", widgetType: "heading", settings: { title: "Second band" }, elements: [] }] },
    { id: "aaaa003", elType: "container", settings: {}, elements: [{ id: "aaaa004", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Third band text.</p>" }, elements: [] }] },
  ];
}

ok(Object.keys(EDITS).join(",") === "2711,3035,3477,3973", "the four pages of the ticket, by page id");
ok(Object.values(EDITS).map((e) => e.label).join(",") === "retail-queue-management,retail-appointment-bookings,store-sites,localisation-geo-targeting", "labels are hero-layout.mjs's own page labels");

for (const id of Object.keys(EDITS).map(Number)) {
  const e = EDITS[id];
  const before = fixture(id);
  const frozen = JSON.stringify(before);
  ok(!isApplied(id, before), `${e.name}: the fixture starts without the edits`);
  const { data, changes, problems } = applyEdits(id, before);
  ok(JSON.stringify(before) === frozen, `${e.name}: applyEdits does not change the data it was given`);
  ok(problems.length === 0, `${e.name}: no problems on a page as it is today (${problems.join("; ")})`);
  ok(changes.length >= 2, `${e.name}: says what it changed`);
  ok(isApplied(id, data), `${e.name}: isApplied after the edits`);

  // The hero: at most a short subhead, then one intro paragraph.
  const hero = data[0];
  ok(hero.id === e.hero, `${e.name}: the hero is still the first band`);
  const ps = paragraphs(find([hero], "16ba2fa").settings.editor);
  ok(ps && ps.length <= 2, `${e.name}: the hero text has at most two paragraphs`);
  const intro = ps[ps.length - 1];
  ok(wordCount(intro) >= 15, `${e.name}: the last hero paragraph is the intro (15 words or more)`);
  if (ps.length === 2) ok(wordCount(ps[0]) < 15 && /^<p><strong>[^<]+<\/strong><\/p>$/.test(ps[0]), `${e.name}: the paragraph before the intro is the short bold subhead`);

  // The moved paragraphs: straight after the hero, word for word, nothing lost.
  const was = paragraphs(find(before, "16ba2fa").settings.editor);
  if (e.merge) {
    ok(!find(data, BAND_ID) && data.length === before.length, `${e.name}: no band is added`);
    ok(intro.startsWith("<p><strong>") && wordCount(intro) === was.reduce((n, p) => n + wordCount(p), 0), `${e.name}: one paragraph with every word of the two, the first sentence still bold`);
  } else {
    ok(data.length === before.length + 1 && data[1].id === BAND_ID, `${e.name}: the new band sits straight after the hero`);
    ok(data[1].settings._element_id === MORE_ID && data[1].elType === "container", `${e.name}: the band has the CSS ID ${MORE_ID}`);
    const moved = data[1].elements[0];
    ok(moved.id === TEXT_ID && moved.widgetType === "text-editor", `${e.name}: the band holds one text widget`);
    ok(ps.join("") + moved.settings.editor === was.join(""), `${e.name}: hero text plus the band's text is the old hero text, byte for byte`);
    ok(moved.settings.align === "left" && moved.settings.__globals__.text_color === "globals/colors?id=primary", `${e.name}: the band's text keeps the hero text's look`);
    ok(!Object.keys(moved.settings).some((k) => k.startsWith("eael_")), `${e.name}: no add-on repeater ids are copied`);
    ok(data[2].id === "aaaa001" && data[3].id === "aaaa003", `${e.name}: the bands after it keep their order`);
  }
  ok(visibleWords(data).sort().join(" ") === visibleWords(before).sort().join(" "), `${e.name}: every visible word of the page is still there, none added`);

  // The H1.
  const h0 = find(before, "cbd2dbf").settings;
  const h1 = find(data, "cbd2dbf").settings;
  ok(h1.title === h0.title && h1.header_size === "h1", `${e.name}: the H1 keeps its words and its tag`);
  ok(h1.typography_typography === "custom" && h1.typography_font_size.size === e.h1 && h1.typography_font_size.unit === "px", `${e.name}: H1 is ${e.h1}px on desktop`);
  ok(h1.typography_font_size_tablet.size === 65 && h1.typography_font_size_mobile.size === 48 && h1.typography_line_height_mobile.size === 1, `${e.name}: H1 tablet and mobile sizes as before`);
  ok(h1.typography_font_family === "Kantumruy Pro" && h1.typography_font_weight === "700" && h1.typography_text_transform === "capitalize", `${e.name}: H1 font, weight and case as before`);
  ok(h1.__globals__.typography_typography === "" && h1.__globals__.title_color === "globals/colors?id=primary", `${e.name}: the kit headline style no longer overrides the size; the colour is kept`);
  ok(e.h1 <= 64 && e.h1 >= 40, `${e.name}: a headline size, not body text`);

  // Columns.
  if (e.widths) {
    for (const [col, size] of Object.entries(e.widths)) {
      const s = find(data, col).settings;
      ok(s.width.size === size && s.width.unit === "%" && s.width_tablet.size === 100, `${e.name}: column ${col} is ${size}% on desktop and still full width on tablet`);
    }
    ok(Object.values(e.widths).reduce((a, b) => a + b, 0) <= 102, `${e.name}: the two columns still fit the row`);
  } else ok(JSON.stringify(find(data, "c49672d").settings) === JSON.stringify(find(before, "c49672d").settings), `${e.name}: column widths untouched`);

  // Idempotent.
  const again = applyEdits(id, data);
  ok(JSON.stringify(again.data) === JSON.stringify(data) && again.problems.length === 0, `${e.name}: applying twice changes nothing more`);
  ok(again.changes.every((c) => /already/.test(c)), `${e.name}: the second run says everything is already there`);

  // A hero someone changed since: its text is left alone and the tool says so.
  const edited = fixture(id);
  find(edited, "16ba2fa").settings.editor += "<p>Someone added a paragraph.</p>";
  const r = applyEdits(id, edited);
  ok(r.problems.length === 1 && find(r.data, "16ba2fa").settings.editor === find(edited, "16ba2fa").settings.editor && !find(r.data, BAND_ID), `${e.name}: a hero text with another number of paragraphs is not touched, and is reported`);
  ok(!isApplied(id, r.data), `${e.name}: that page does not count as fixed`);
  const gone = fixture(id).slice(1);
  ok(applyEdits(id, gone).problems.length === 1 && JSON.stringify(applyEdits(id, gone).data) === JSON.stringify(gone), `${e.name}: no hero band, nothing changed`);
}

ok(paragraphs("<p>a</p><p>b <a href=\"x\">c</a></p>").length === 2 && paragraphs("<p>a</p>\n<p>b</p>").length === 2, "paragraphs() reads a text widget's paragraphs");
ok(paragraphs("<p>a</p><ul><li>b</li></ul>") === null && paragraphs("loose text<p>a</p>") === null, "paragraphs() refuses anything that is not only paragraphs");
let threw = false;
try { applyEdits(1, []); } catch { threw = true; }
ok(threw, "an unknown page id is an error");

console.log(`hero-fix-pages.test: ${count - fails}/${count} checks passed`);
process.exit(fails ? 1 : 0);
