// node ph-website/tests/industry-search-pages.test.mjs : the Elementor edits of "Search & AI: industry pages, signage and connected
// wording" (ph-website/tools/industry-search-pages.mjs; ticket HUjKekXDdgYX69DEh6wy) on fixture pages shaped like the live industry
// pages (Elementor V4 atomic elements). Pure functions only, no network (php reads industry-faq.php).
import { PAGES, FAQ_MOUNT, CONNECTED_ID, CONNECTED_H, NEW_URL, copy, applyEdits, isApplied, seoMeta, connectedHtml, textOf, repointOldLinks } from "../tools/industry-search-pages.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

const cls = (...v) => ({ $$type: "classes", value: v });
const H = (id, tag, text, c = "g-3073cdc") => ({ id, elType: "widget", widgetType: "e-heading", settings: { classes: cls(c), tag: { $$type: "string", value: tag }, title: { $$type: "escaped-html", value: text } }, elements: [] });
const P = (id, text, c = "g-434e645") => ({ id, elType: "widget", widgetType: "e-paragraph", settings: { classes: cls(c), paragraph: { $$type: "escaped-html", value: text } }, elements: [] });
const F = (id, c, elements, extra = {}) => ({ id, elType: "e-flexbox", settings: { classes: cls(c), ...extra }, elements, isInner: false, version: "0.0" });
const card = (n, q, a) => F(`c${n}`, "g-6177ceb", [H(`q${n}`, "h3", q, "g-2bb5a29"), P(`a${n}`, a, "g-a414115")]);

/** A fixture page: hero, the "Personalisation Hub for <X>" H2, the cloud band, the FAQ band with its live cards, the closing band. */
function page(h2, questions, extraLink = "") {
  return [
    F("hero0001", "g-hero", [H("h1h1h1a", "h1", "Sell more. Serve better.")]),
    F("intro001", "g-sec", [H("h2h2h2a", "h2", h2), P("p2p2p2a", "Personalisation Hub is a self-hosted personalisation platform." + extraLink)]),
    F("cloud001", "g-4577899", [F("cloud002", "g-b050f16", [F("cloud003", "g-5f74812", [F("cloud004", "g-d95d0ec", [P("cloud005", "Built for enterprise", "g-af92302")]), H("cloud006", "h2", "Your cloud. Your data. Your screens.")]), F("cloud007", "g-cards", [P("cloud008", "Runs in your own AWS account", "g-a414115")])])]),
    F("faq00001", "g-4577899", [F("faq00002", "g-b050f16", [F("faq00003", "g-94f2c7a", [H("faq00004", "h2", "What pharmacy teams ask us.")]), F("faq00005", "g-d2d4989", [F("faq00006", "g-06717d9", questions.map((q, i) => card(i, q, "Answer.")))])])]),
    F("close001", "g-close", [H("close002", "h2", "See it in your own pharmacies.")]),
  ];
}
const find = (els, pred) => {
  for (const e of els || []) {
    if (pred(e)) return e;
    const h = find(e.elements, pred);
    if (h) return h;
  }
  return null;
};
const cssid = (e) => e.settings && e.settings._cssid && e.settings._cssid.value;

const { faq, seo } = copy();
ok(Object.keys(PAGES).length === 10 && Object.values(PAGES).filter((p) => p.six).length === 6, "nine industry pages and Home; six get the H2, FAQ and SEO edits");
ok(JSON.stringify(Object.values(PAGES).filter((p) => p.six).map((p) => p.key).sort()) === JSON.stringify(["banking", "fashion", "hospitality", "pharmacy", "qsr", "telco"]), "the six pages");

for (const [id, p] of Object.entries(PAGES)) {
  if (p.linksOnly) continue;
  const entry = faq[p.key];
  const live = p.six ? ["Do we need new screens?", "How do we get started?"] : [];
  const before = page(p.six ? p.h2From.replace(/&/g, "&amp;") : "Something else", live.length ? live : ["Q"]);
  const snap = JSON.stringify(before);
  const r = applyEdits(Number(id), before, "live");
  ok(JSON.stringify(before) === snap, `${id}: the input is not changed in place`);
  ok(r.problems.length === 0, `${id}: no problems (${r.problems.join("; ")})`);
  // connected band straight after the cloud band, built from its layout
  const at = r.data.findIndex((e) => e.id === "cloud001");
  const band = r.data[at + 1];
  ok(band && cssid(band) === CONNECTED_ID && r.data.length === before.length + 1, `${id}: the connected band follows the cloud band`);
  const hd = find([band], (e) => e.widgetType === "e-heading");
  ok(hd && textOf(hd) === CONNECTED_H && hd.settings.tag.value === "h2", `${id}: its H2 is "${CONNECTED_H}"`);
  const para = find([band], (e) => e.widgetType === "e-paragraph" && /href/.test(e.settings.paragraph.value));
  ok(para && para.settings.paragraph.value === connectedHtml(entry) && para.settings.classes.value.includes("g-434e645"), `${id}: its paragraph is industry-faq.php's copy, in the page's own intro style`);
  ok(!find([band], (e) => e.id === "cloud008" || /AWS account/.test(textOf(e))) && !find([band], (e) => ["cloud001", "cloud006"].includes(e.id)), `${id}: the cards are dropped and every element has a new id`);
  ok(/omnichannel/i.test(textOf(para)) && /connected experience/i.test(textOf(para)) && ["/personalisation/", "/connected-retail-experiences/", "/digital-signage/"].every((u) => para.settings.paragraph.value.includes(`href="${u}"`)), `${id}: omnichannel, connected experience and the three links`);
  ok(isApplied(Number(id), r.data) && !isApplied(Number(id), before), `${id}: isApplied`);
  const again = applyEdits(Number(id), r.data, "live");
  ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0, `${id}: a second run changes nothing`);
  if (!p.six) {
    ok(textOf(find(r.data, (e) => e.id === "h2h2h2a")) === "Something else" && find(r.data, (e) => e.id === "faq00006"), `${id}: retail media, grocery and fuel keep their headings and FAQ`);
    continue;
  }
  const t = seo[`/industries/${p.key}/`];
  ok(textOf(find(r.data, (e) => e.id === "h2h2h2a")) === t.h2 && find(r.data, (e) => e.id === "h2h2h2a").settings.title.value.includes("&amp;"), `${id}: the H2 says "${t.h2}" (escaped)`);
  ok(textOf(find(r.data, (e) => e.id === "h1h1h1a")) === "Sell more. Serve better.", `${id}: the H1 is not touched`);
  const mount = find(r.data, (e) => cssid(e) === FAQ_MOUNT);
  ok(mount && mount.id === "faq00005" && mount.elements.length === 0 && mount.settings.classes.value.includes("g-d2d4989"), `${id}: the FAQ cards become the empty ${FAQ_MOUNT} container (the Fuel & Convenience pattern)`);
  ok(find(r.data, (e) => e.id === "faq00004"), `${id}: the FAQ band keeps its heading`);
  const seoM = seoMeta(Number(id));
  ok(seoM._seopress_titles_title === t.title && seoM._seopress_social_twitter_title === t.title && seoM._seopress_titles_desc === t.description, `${id}: SEOPress title, description and social fields`);
  // a live question the list lacks is reported, not dropped
  const lost = applyEdits(Number(id), page(p.h2From, ["Do we need new screens?", "A question only the live page has?"]), "live");
  ok(lost.problems.some((m) => m.includes("A question only the live page has?")) && find(lost.data, (e) => e.id === "faq00006"), `${id}: a live question not in industry-faq.php is reported and the FAQ left alone`);
  // preview: the same list as cards in the page's own card style
  const pv = applyEdits(Number(id), before, "preview");
  const qs = [];
  const walk = (els) => (els || []).forEach((e) => (e.widgetType === "e-heading" && e.settings.tag.value === "h3" && qs.push(textOf(e)), walk(e.elements)));
  walk([find(pv.data, (e) => e.id === "faq00006")]);
  ok(JSON.stringify(qs) === JSON.stringify(entry.faq.map((qa) => qa[0])) && !find(pv.data, (e) => cssid(e) === FAQ_MOUNT), `${id}: a preview shows the ${entry.faq.length} questions as cards and no mount`);
  ok(JSON.stringify(applyEdits(Number(id), pv.data, "preview").data) === JSON.stringify(pv.data), `${id}: preview is idempotent`);
  // an H2 someone changed is reported
  ok(applyEdits(Number(id), page("A heading somebody changed", live), "live").problems.some((m) => /H2/.test(m)), `${id}: a changed H2 is reported, not overwritten`);
}

// Home: links to the retired URL point at the white label page
const home = [F("h1", "g", [], { eael_wrapper_link: { url: "https://personalisationhub.com/retail-media-platform/" } }), { id: "972d063", elType: "widget", widgetType: "icon", settings: { link: { url: "https://personalisationhub.com/retail-media-platform/" } }, elements: [] }, P("x", 'See <a href="/white-label-retail-media-platform/">x</a>')];
const rh = applyEdits(2389, home, "live");
ok(rh.changes.some((c) => c.startsWith("2 link(s)")) && JSON.stringify(rh.data).split(NEW_URL).length - 1 === 3 && !/[^-]retail-media-platform\//.test(JSON.stringify(rh.data).replace(/white-label-retail-media-platform/g, "")), "Home: both links to /retail-media-platform/ now go straight to the white label page; an existing white label link is untouched");
ok(isApplied(2389, rh.data) && !isApplied(2389, home) && !find(rh.data, (e) => cssid(e) === CONNECTED_ID), "Home: links only, no band");
ok(repointOldLinks(JSON.parse(JSON.stringify(rh.data))) === 0, "Home: nothing left to repoint");

console.log(fails ? `industry-search-pages: ${fails} of ${count} checks FAILED` : `industry-search-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
