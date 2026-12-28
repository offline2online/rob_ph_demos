// node ph-website/tests/connected-pages.test.mjs : the Elementor edits that link four pages to /connected-retail-experiences/ and
// retitle Store Sites (ph-website/tools/connected-pages.mjs; ticket owfhEJZ3iaLuz7HInaWQ). Pure functions only, no network.
import { EDITS, NEW_PATH, LINK_ID, CONTAINER_ID, applyEdits, isApplied, hasLink, linkHtml, linkContainer } from "../tools/connected-pages.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

const page = (h1) => [
  { id: "aaa0001", elType: "container", settings: { _title: "Hero" }, elements: [{ id: "cbd2dbf", elType: "widget", widgetType: "heading", settings: { title: h1, header_size: "h1" }, elements: [] }] },
  { id: "aaa0002", elType: "container", settings: [], elements: [] },
  { id: "aaa0003", elType: "container", settings: { _title: "Pricing Modal (Aug 2026)" }, elements: [] },
];

ok(JSON.stringify(Object.keys(EDITS)) === JSON.stringify(["2389", "3477", "3566", "7020"]), "the four pages: Home, Store Sites, Personalisation and Digital Signage");
ok(JSON.stringify(Object.values(EDITS).map((e) => e.path).sort()) === JSON.stringify(["/", "/digital-signage/", "/personalisation/", "/store-sites/"]), "their paths");
ok(EDITS[3477].seo.title === "Mobile Store Sites for Retail | Personalisation Hub", "Store Sites: the ticket's title");
ok(/mobile store site/i.test(EDITS[3477].h1.to) && EDITS[3477].h1.to.length < EDITS[3477].h1.from.length, 'Store Sites: the H1 says "mobile store site" and is no longer than the one it replaces');
for (const [id, e] of Object.entries(EDITS)) {
  const html = linkHtml(e);
  ok(html.startsWith("<p>") && html.endsWith("</p>") && (html.match(/<a /g) || []).length === 1 && html.includes(`<a href="${NEW_PATH}" style="color:#169BC2;text-decoration:underline;text-transform:none">`), `${id}: one link, to the new page`);
  ok(/connected retail experiences/.test(e.link[1]), `${id}: the anchor text names connected retail experiences`);
  const words = e.link.join("");
  ok(!/personaliz/i.test(words) && !/\b(Sydney|Australia|Australian)\b/.test(words) && !/\bthe only\b/i.test(words), `${id}: copy rules`);
  const c = linkContainer(e);
  ok(c.id === CONTAINER_ID && c.elType === "container" && c.elements.length === 1 && c.elements[0].widgetType === "text-editor" && c.elements[0].settings._element_id === LINK_ID, `${id}: one boxed container with one text line, id ${LINK_ID}`);
}

// Store Sites: H1 and link line, before the closing pricing band
const before = page("Connect your customer's journey when they arrive in-store");
const snap = JSON.stringify(before);
const r = applyEdits(3477, before);
ok(JSON.stringify(before) === snap, "the input is not changed in place");
ok(r.problems.length === 0 && r.data.length === 4 && r.data[2].id === CONTAINER_ID && r.data[3].id === "aaa0003", "the link line goes in before the pricing band");
ok(r.data[0].elements[0].settings.title === EDITS[3477].h1.to && r.data[0].elements[0].settings.header_size === "h1", "the H1 text changes and stays an H1");
ok(isApplied(3477, r.data) && !isApplied(3477, before) && hasLink(r.data) && !hasLink(before), "isApplied / hasLink");
const again = applyEdits(3477, r.data);
ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0, "a second run changes nothing");
// A changed H1 is left alone and reported; the link is still added
const odd = applyEdits(3477, page("Somebody else's new heading"));
ok(odd.problems.length === 1 && odd.data[0].elements[0].settings.title === "Somebody else's new heading" && hasLink(odd.data), "an H1 that is neither the old nor the new text is reported, not overwritten");
ok(applyEdits(3477, [{ id: "x", elType: "container", settings: {}, elements: [] }]).problems.length === 1, "a missing H1 element is reported");
// Other pages: only the link line; everything else byte for byte
const p2 = page("Omnichannel Personalisation Bridging Online and In-Store");
const r2 = applyEdits(3566, p2);
const rest = r2.data.filter((e) => e.id !== CONTAINER_ID);
ok(JSON.stringify(rest) === JSON.stringify(p2) && r2.data.length === p2.length + 1 && r2.problems.length === 0, "Personalisation: nothing but the new line changes");
// No pricing band: at the end
const r3 = applyEdits(2389, [{ id: "h", elType: "container", settings: { _title: "Hero" }, elements: [] }]);
ok(r3.data.length === 2 && r3.data[1].id === CONTAINER_ID, "a page with no pricing band gets the line at the end");
// A page another ticket already linked: left alone
const linked = [{ id: "h", elType: "container", settings: {}, elements: [{ id: "t", elType: "widget", widgetType: "text-editor", settings: { editor: '<p><a href="/connected-retail-experiences/">x</a></p>' }, elements: [] }] }];
ok(applyEdits(7020, linked).data.length === 1, "a page that already links to the new page gets no second line");
let threw = false;
try {
  applyEdits(1, []);
} catch {
  threw = true;
}
ok(threw, "an unknown page is refused");

console.log(fails ? `connected-pages: ${fails} of ${count} checks FAILED` : `connected-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
