// node ph-website/tests/home-hero.test.mjs : the one hero pattern on the home page (ticket kfe9gLAXq4uMRp7YFzaq;
// ph-website/tools/home-hero.mjs). Pure functions on a fixture shaped like the live page 2389 on 25 Dec 2026, no network:
//   - the hero text ends as ONE intro paragraph (15 words or more, as the rendered layout check, tests/hero-layout.mjs, wants it),
//     with nothing left between the H1 and it;
//   - the two paragraphs are joined word for word: no word of the page is added, lost or reworded, the bold name stays bold and the
//     H1 widget, the buttons, the image and every other band are byte for byte as they were;
//   - only the hero band's desktop top padding changes (200px to 100px); tablet and mobile padding are as before;
//   - applying twice changes nothing more, and a hero someone has changed since is left alone and reported;
//   - the home page is in the layout check's own page list, as "home".
import { PAGE_ID, LABEL, HERO_ID, H1_ID, TEXT_ID, PAD_WAS, PAD_TOP, applyEdits, isApplied, paragraphs, wordCount, visibleWords } from "../tools/home-hero.mjs";
import { heroPages } from "./hero-layout.mjs";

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

const P1 = '<p data-start="486" data-end="690"><strong data-start="486" data-end="509">Personalisation Hub</strong> enables retailers to deliver connected, one-to-one experiences across web, mobile and on digital signage in-store -&gt; all from a single, secure platform running in your own cloud environment.</p>';
const P2 = '<p data-start="692" data-end="870">We built the platform from the ground up to bridge the gap between online and offline, helping retailers surface relevant experiences at every stage of the customer journey -&gt; not just to serve ads.</p>';
const H1_HTML = '<div id="model-response-message-contentr_da8abbdc783b1158" class="markdown markdown-main-panel stronger enable-updated-hr-color" dir="ltr"><h1 data-sourcepos="1:1-1:312">AI-Native Digital Signage &amp; Omnichannel Personalisation Platform</h1></div>';

/** A page like the live home page: the hero band (H1 in a text widget, the text, the buttons row, the image), then two more bands. */
function fixture(text = P1 + P2, top = String(PAD_WAS)) {
  return [
    {
      id: HERO_ID, elType: "container", isInner: false,
      settings: {
        flex_direction: "column", min_height: { unit: "vh", size: 90, sizes: [] }, flex_justify_content: "flex-end", background_background: "classic",
        background_image: { url: "https://personalisationhub.com/wp-content/uploads/2026/11/home-hero-bg.webp", id: "", size: "", alt: "", source: "url" },
        padding: { unit: "px", top, right: "150", bottom: "0", left: "150", isLinked: false },
        padding_tablet: { unit: "px", top: "60", right: "60", bottom: "0", left: "60", isLinked: false },
        padding_mobile: { unit: "px", top: "80", right: "20", bottom: "0", left: "20", isLinked: false },
        _title: "Hero Banner", content_width: "full",
      },
      elements: [
        { id: H1_ID, elType: "widget", widgetType: "text-editor", settings: { editor: H1_HTML, align: "center" }, elements: [] },
        { id: TEXT_ID, elType: "widget", widgetType: "text-editor", settings: { editor: text, align: "center", typography_font_size: { unit: "px", size: 20, sizes: [] }, eael_vto_writing_gradient_color_repeater: [{ _id: "47fdcbe" }] }, elements: [] },
        { id: "281ba34", elType: "container", isInner: true, settings: { flex_direction: "row" }, elements: [
          { id: "8d1fdbe", elType: "widget", widgetType: "button", settings: { text: "Try Free with AWS" }, elements: [] },
          { id: "97ba28b", elType: "widget", widgetType: "html", settings: { html: '<a href="#">Arrange a Demo</a>' }, elements: [] },
        ] },
        { id: "b301377", elType: "widget", widgetType: "image", settings: { image: { id: 10447 } }, elements: [] },
      ],
    },
    { id: "c52caae", elType: "container", settings: { _title: "About Us" }, elements: [{ id: "734ac2a", elType: "widget", widgetType: "heading", settings: { title: "Built for Personalisation. Proven in the Real World." }, elements: [] }] },
    { id: "fd5ef6a", elType: "container", settings: {}, elements: [{ id: "1971c5d", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>Third band text.</p><p>With two paragraphs of its own.</p>" }, elements: [] }] },
  ];
}
const without = (data, strip) => JSON.stringify(strip(JSON.parse(JSON.stringify(data))));

ok(PAGE_ID === 2389 && LABEL === "home", "the home page, by page id, under hero-layout.mjs's label");
ok(PAD_TOP < PAD_WAS && PAD_TOP >= 60, "the desktop top padding gets smaller, never below the tablet value");

const before = fixture();
const frozen = JSON.stringify(before);
const r = applyEdits(before);
ok(JSON.stringify(before) === frozen, "applyEdits() does not change the data it is given");
ok(r.problems.length === 0 && r.changes.length === 2, "both edits are made, with no problem: " + JSON.stringify(r));
ok(!isApplied(before) && isApplied(r.data), "isApplied(): not before, yes after");

// The hero text: one intro paragraph, word for word.
const text = find(r.data, TEXT_ID).settings.editor;
const ps = paragraphs(text);
ok(ps && ps.length === 1, "the hero text is one paragraph");
ok(wordCount(text) === wordCount(P1) + wordCount(P2) && wordCount(text) >= 15, `it has every word of the two (${wordCount(text)}), enough to be the intro the layout check looks for`);
ok(wordCount(text) >= 45 && wordCount(text) <= 75, "about 60 words, as the hero pattern says");
ok(text === P1.replace(/<\/p>$/, "") + " " + P2.replace(/^<p\b[^>]*>/, ""), "the two paragraphs joined by one space, the first paragraph's tag kept, every character of both as it was");
ok(text.includes('<strong data-start="486" data-end="509">Personalisation Hub</strong> enables retailers') && text.startsWith("<p"), "it opens with the bold name and the definition sentence");
ok((text.match(/-&gt;/g) || []).length === 2, "the copy's own arrows are untouched (no rewording)");
ok(visibleWords(r.data).join(" ") === visibleWords(before).join(" "), "no word of the page is added, lost, reordered or reworded");

// The H1 and everything else.
ok(JSON.stringify(find(r.data, H1_ID)) === JSON.stringify(find(before, H1_ID)), "the H1 widget is byte for byte as it was (Requirements H1.5)");
for (const id of ["281ba34", "b301377", "c52caae", "fd5ef6a"]) ok(JSON.stringify(find(r.data, id)) === JSON.stringify(find(before, id)), `element ${id} is as it was`);
ok(r.data.length === before.length && r.data.map((e) => e.id).join(",") === before.map((e) => e.id).join(","), "no band is added, removed or moved");
ok(r.data[0].elements.map((e) => e.id).join(",") === [H1_ID, TEXT_ID, "281ba34", "b301377"].join(","), "the hero keeps its order: H1, intro, buttons, image");
const textRest = (d) => without(d, (x) => { delete find(x, TEXT_ID).settings.editor; delete x[0].settings.padding; return x; });
ok(textRest(r.data) === textRest(before), "nothing changes but the text's HTML and the hero band's padding");

// The padding: desktop top only.
const pad = r.data[0].settings.padding;
ok(pad.top === String(PAD_TOP) && pad.right === "150" && pad.bottom === "0" && pad.left === "150" && pad.unit === "px" && pad.isLinked === false, `desktop padding: top ${PAD_TOP}px, the sides and bottom as before`);
ok(JSON.stringify(r.data[0].settings.padding_tablet) === JSON.stringify(before[0].settings.padding_tablet) && JSON.stringify(r.data[0].settings.padding_mobile) === JSON.stringify(before[0].settings.padding_mobile), "tablet and mobile padding are as before");
ok(r.data[0].id === HERO_ID && r.data[0].settings.background_image.url === before[0].settings.background_image.url && r.data[0].settings.min_height.size === 90, "the hero band keeps its id, background and height (the performance snippet keys on them)");

// Idempotent.
const again = applyEdits(r.data);
ok(again.problems.length === 0 && JSON.stringify(again.data) === JSON.stringify(r.data), "applying twice changes nothing more");
ok(again.changes.every((c) => /already/.test(c)), "and says both edits are already there");

// A hero someone has changed since is left alone and reported.
{
  const three = fixture(P1 + P2 + "<p>A third paragraph someone added.</p>");
  const x = applyEdits(three);
  ok(x.problems.length === 1 && /3 paragraph/.test(x.problems[0]) && find(x.data, TEXT_ID).settings.editor === find(three, TEXT_ID).settings.editor, "a hero text with three paragraphs is not touched, and is reported");
  ok(!isApplied(x.data), "that page does not count as fixed");
  const list = fixture(P1 + "<ul><li>a list</li></ul>");
  ok(applyEdits(list).problems.some((p) => /unreadable/.test(p)) && find(applyEdits(list).data, TEXT_ID).settings.editor === find(list, TEXT_ID).settings.editor, "a hero text that is not only paragraphs is not touched");
  const padded = fixture(P1 + P2, "160");
  const y = applyEdits(padded);
  ok(y.problems.length === 1 && /160px/.test(y.problems[0]) && y.data[0].settings.padding.top === "160", "a top padding someone has changed is not touched, and is reported");
  ok(paragraphs(find(y.data, TEXT_ID).settings.editor).length === 1 && !isApplied(y.data), "the text is still joined there, and the page does not count as fixed");
  const gone = fixture().slice(1);
  const z = applyEdits(gone);
  ok(z.problems.length === 1 && JSON.stringify(z.data) === JSON.stringify(gone) && !isApplied(gone), "no hero band, nothing changed");
  const noH1 = fixture();
  noH1[0].elements.shift();
  ok(applyEdits(noH1).problems.length === 1 && JSON.stringify(applyEdits(noH1).data) === JSON.stringify(noH1), "a hero without its H1 widget, nothing changed");
}
let threw = false;
try { applyEdits({}); } catch { threw = true; }
ok(threw, "data that is not a list is an error");
ok(paragraphs("<p>a</p>\n<p>b <a href=\"x\">c</a></p>").length === 2 && paragraphs("loose text<p>a</p>") === null, "paragraphs() reads only paragraphs");

// The layout check's own page list has the home page, so every deploy checks it.
{
  const pages = heroPages();
  ok(pages.filter((p) => p.label === LABEL).length === 1 && pages.find((p) => p.label === LABEL).path === "/", "hero-layout.mjs checks the home page as \"home\" at /");
}

console.log(`home-hero.test: ${count - fails}/${count} checks passed`);
process.exit(fails ? 1 : 0);
