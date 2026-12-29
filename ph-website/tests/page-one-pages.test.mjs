// node ph-website/tests/page-one-pages.test.mjs : Search & AI, four retail media questions from page 2 to page 1 (ticket
// MnuJ1OTkT79uO25C6JV1; ph-website/tools/page-one-pages.mjs). Pure functions on fixtures shaped like the live pages, no network:
//   - the hero stays the first element and the short-answer band (ph-answer-lead) is the element straight after it, never in it;
//   - each of the four search phrases is an h2 there, word for word, followed by a direct answer of two or three sentences;
//   - the titles hold the phrase word for word (seo-targets.json), the Retail Media H1 too; the White Label H1 keeps the page name;
//   - the pages that rank first link to the target pages in body copy with the search phrase as link text;
//   - applying twice changes nothing more; every other element is byte for byte as it was; a page whose hero is not first is left alone;
//   - copy rules: personalisation with an S, no competitor, client or DSP vendor names.
import { PAGES, QUESTIONS, LEAD_ID, applyEdits, missing, isApplied, seoMeta, seoTargets, linkText, heroOf, cssId, textOf, htmlOf, find } from "../tools/page-one-pages.mjs";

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
const H = (id, tag, text, extra = {}) => ({ id, elType: "widget", widgetType: "e-heading", settings: { classes: cls("g-h"), tag: { $$type: "string", value: tag }, title: { $$type: "escaped-html", value: text } }, elements: [], ...extra });
const P = (id, text, extra = {}) => ({ id, elType: "widget", widgetType: "e-paragraph", settings: { classes: cls("g-p"), paragraph: { $$type: "escaped-html", value: text } }, elements: [], ...extra });
const box = (id, elements, settings = {}) => ({ id, elType: "e-flexbox", settings: { classes: cls("g-band"), ...settings }, elements, isInner: false });
const local = (id) => ({ [id]: { id, label: "local", type: "class", variants: [{ meta: { breakpoint: "desktop", state: null }, props: {}, custom_css: null }] } });

/** Like 9971: an atomic hero, a snippet mount, then a text band with an eyebrow, h2, paragraph and cards. */
const retailMedia = () => [
  box("hero0001", [box("heroin01", [H("73e2389f", "h1", "Launch your own in-store retail media network."), P("intro001", "Intro."), { id: "btn00001", elType: "widget", widgetType: "e-button", settings: {}, elements: [] }])]),
  box("998cbb15", [], { _cssid: { $$type: "string", value: "ph-ind-howto" } }),
  box("ade63a64", [box("col00001", [box("eyebrow1", [P("d1d2ee46", "At a glance")]), H("a8672c2d", "h2", "Personalisation Hub for Retail Media"), P("ddb7cbcb", "Body."), box("cards001", [P("card0001", "Best for")])]), box("col00002", [P("side0001", "Side")])]),
  box("faq00001", [H("faqh0001", "h2", "What retail media teams ask us.")]),
];
/** Like 3266: V3 containers holding atomic widgets with local styles named after another element. */
const con = (id, elements, settings = {}) => ({ id, elType: "container", settings: { content_width: "full", ...settings }, elements, isInner: false });
const whiteLabel = () => [
  con("8dd72b1", [con("56d8bb6", [H("5793810f", "h1", "White Label Retail Media Platform"), P("6e7f3e04", "Intro.")])]),
  box("33811f16", [], { _cssid: { $$type: "string", value: "ph-ind-howto" } }),
  con("c52caae", [con("c52inner", [H("964fc8f", "h2", "Your Brand"), P("5fade818", "Run the network under your own name.", { styles: local("e-33f5fb28-367e"), settings: { classes: cls("e-33f5fb28-367e"), paragraph: { $$type: "escaped-html", value: "Run the network under your own name." } } })]), con("imgcol01", [])]),
  con("798e5b9", [con("798inner", [H("213c01c7", "h2", "Self-Hosted In Your Own AWS VPC"), P("5dc281d5", "The platform runs inside your own AWS account.")])]),
  con("af0138d", [box("4fc709e2", [H("578856e0", "h2", "Built-In SSP Features", { styles: local("e-5af323be-49a3"), settings: { classes: cls("e-5af323be-49a3"), tag: { $$type: "string", value: "h2" }, title: { $$type: "escaped-html", value: "Built-In SSP Features" } } }), P("2a3df485", "Sell your screen slots.", { styles: local("e-3512d66d-b1ea"), settings: { classes: cls("e-3512d66d-b1ea"), paragraph: { $$type: "escaped-html", value: "Sell your screen slots." } } }), P("ssp00003", "A third line.")])], { padding: { unit: "px", top: "80" } }),
];
const personalisation = () => [
  box("029f82cd", [H("83431107", "h1", "Omnichannel personalisation for retail, online and in-store."), P("beebe4d4", "Intro.")]),
  box("60f973c3", [H("a80a21ab", "h2", "One connected journey"), P("5b84e64d", "First."), P("104650ee", "Second."), P("a2a9dcfd", "What you get")]),
  box("e48a9ca1", [H("6f1ab09a", "h2", "Your data stays yours"), P("82de3151", "Runs inside your own cloud."), P("9ac5d383", "What you keep")]),
];
const FIX = { 9971: retailMedia, 3266: whiteLabel, 3566: personalisation };
const ids = (data) => {
  const out = [];
  const w = (els) => {
    for (const e of els || []) {
      out.push(e.id);
      w(e.elements);
    }
  };
  w(data);
  return out;
};
const styleIds = (data) => {
  const out = [];
  const w = (els) => {
    for (const e of els || []) {
      if (e.styles && !Array.isArray(e.styles)) out.push(...Object.keys(e.styles));
      w(e.elements);
    }
  };
  w(data);
  return out;
};
const byId = (data, id) => find(data, (e) => e.id === id);
const sentences = (s) => s.split(/(?<=[.!?])\s+/).filter(Boolean).length;

ok(JSON.stringify(Object.keys(PAGES).sort()) === JSON.stringify(["3266", "3566", "9971"]), "three pages are edited: 9971, 3266 and 3566");
ok(Object.keys(QUESTIONS).length === 4 && ["retail-media-01", "retail-media-16", "retail-media-17", "retail-media-21"].every((q) => QUESTIONS[q]), "the four target questions");
const owners = {};
for (const [id, p] of Object.entries(PAGES)) for (const [q] of p.lead ? p.lead.qa : []) owners[q] = (owners[q] || []).concat(id);
ok(Object.keys(owners).length === 4 && Object.values(owners).every((v) => v.length === 1), "each question has its short answer on exactly one page");
for (const [q, v] of Object.entries(owners)) ok(PAGES[v[0]].path === QUESTIONS[q].owner, `${q}: answered on its owner page ${QUESTIONS[q].owner}`);

const seo = seoTargets();
ok(seo["/industries/retail-media/"].title.toLowerCase().startsWith(QUESTIONS["retail-media-01"].phrase.toLowerCase() + " |") && seo["/industries/retail-media/"].h1 === QUESTIONS["retail-media-01"].phrase + ".", "Retail Media: title and H1 state the search phrase word for word");
ok(seo["/white-label-retail-media-platform/"].title.toLowerCase().includes(QUESTIONS["retail-media-21"].phrase.toLowerCase()) && seo["/white-label-retail-media-platform/"].h1 === "White Label Retail Media Platform", "White Label: the title states the phrase; the H1 keeps the page name");

for (const id of [9971, 3266, 3566]) {
  const page = PAGES[id];
  const before = FIX[id]();
  const r = applyEdits(id, before);
  ok(r.problems.length === 0, `${id}: no problems (${r.problems.join("; ")})`);
  ok(JSON.stringify(before) === JSON.stringify(FIX[id]()), `${id}: the input data is not changed in place`);
  ok(missing(id, before, {}).length > 0 && isApplied(id, r.data, seoMeta(id)), `${id}: not applied before, applied after`);
  const all = ids(r.data);
  ok(new Set(all).size === all.length, `${id}: element ids are unique`);
  const st = styleIds(r.data);
  ok(new Set(st).size === st.length, `${id}: local style ids are unique`);
  const again = applyEdits(id, r.data);
  ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0, `${id}: applying twice changes nothing more`);

  const { h1, hero } = heroOf(r.data);
  ok(r.data[0] === hero && r.data[0].id === before[0].id, `${id}: the hero is still the first element`);
  if (page.seo) ok(textOf(h1) === seo[page.path].h1, `${id}: the H1 is the seo-targets.json H1`);
  if (page.lead) {
    const band = r.data[1];
    ok(cssId(band) === LEAD_ID && r.data.filter((e) => cssId(e) === LEAD_ID).length === 1, `${id}: ${LEAD_ID} is the element straight after the hero, once`);
    ok(r.data.length === before.length + 1 && r.data[2].id === before[1].id, `${id}: one band added, the rest keeps its order`);
    ok(!find([hero], (e) => cssId(e) === LEAD_ID) && !find([band], (e) => e.settings && e.settings.tag && e.settings.tag.value === "h1"), `${id}: the band is outside the hero and holds no H1`);
    const texts = [];
    const tags = [];
    const w = (els) => {
      for (const e of els || []) {
        if (e.widgetType === "e-heading" || e.widgetType === "e-paragraph") {
          texts.push(textOf(e));
          tags.push(e.widgetType === "e-heading" ? e.settings.tag.value : "p");
        }
        w(e.elements);
      }
    };
    w([band]);
    // a band of split sections holds the words in its HTML widgets: eyebrow, h2, answer, per question
    for (const e of page.lead.split ? band.elements : []) {
      for (const m of e.settings.html.matchAll(/<p class="ph-ans-eyebrow">([^<]*)<\/p>|<h2[^>]*>([^<]*)<\/h2>|<div class="ph-ans-body"><p>([^<]*)<\/p><\/div>/g)) {
        texts.push((m[1] ?? m[2] ?? m[3]).replace(/&#0?39;/g, "'"));
        tags.push(m[2] !== undefined ? "h2" : "p");
      }
    }
    page.lead.qa.forEach(([q, a]) => {
      const i = texts.indexOf(QUESTIONS[q].phrase);
      ok(i >= 0 && tags[i] === "h2" && texts[i + 1] === a && tags[i + 1] === "p", `${id}: ${q} is an h2 with its answer straight under it`);
      ok(sentences(a) >= 2 && sentences(a) <= 3, `${id}: ${q} answer is two or three sentences (${sentences(a)})`);
      const words = a.split(/\s+/).length;
      ok(words >= 40 && words <= 80, `${id}: ${q} answer is 40 to 80 words (${words})`);
      ok(/Personalisation Hub/.test(a), `${id}: ${q} answer names Personalisation Hub`);
    });
    ok(texts.filter((t, i) => tags[i] === "h2").length === 2 && texts.length <= (page.lead.split ? 6 : 5), `${id}: the band holds the two questions and answers (and at most an eyebrow), nothing else`);
    ok(!texts.includes("Best for") && !texts.includes("Side") && !texts.includes("A third line."), `${id}: nothing else of the style source band is copied`);
  }
  for (const link of page.links) {
    const p = find(r.data, (e) => cssId(e) === link.id);
    ok(p && p.widgetType === "e-paragraph", `${id}: link sentence ${link.id} is a paragraph`);
    const parent = find(r.data, (e) => (e.elements || []).includes(p));
    ok(parent.elements[parent.elements.indexOf(p) - 1].id === link.after, `${id}: ${link.id} sits straight after paragraph ${link.after}, in body copy`);
    for (const [q, to] of link.to) {
      ok(htmlOf(p).includes(`<a href="${to}">${linkText(q)}</a>`), `${id}: ${link.id} links "${linkText(q)}" to ${to}`);
      ok(to === QUESTIONS[q].owner && to !== page.path, `${id}: ${q} is linked to its owner page, not to this page`);
    }
    ok(!/^<a /.test(htmlOf(p)) && textOf(p).split(/\s+/).length >= 12, `${id}: ${link.id} is a sentence, not a bare link`);
    ok(byId(r.data, link.after) && JSON.stringify(byId(r.data, link.after)) === JSON.stringify(byId(before, link.after)), `${id}: paragraph ${link.after} itself is unchanged`);
  }
  // every element that was on the page is still there, unchanged, except the H1 widget
  for (const eid of ids(before)) {
    const a = byId(before, eid);
    const b = byId(r.data, eid);
    if (!a.elements.length && !(page.seo && eid === heroOf(before).h1.id)) ok(b && JSON.stringify(a) === JSON.stringify(b), `${id}: element ${eid} is unchanged`);
  }
  const m = seoMeta(id);
  ok(page.seo ? m._seopress_titles_title === seo[page.path].title && m._seopress_social_fb_title === m._seopress_titles_title && m._seopress_social_twitter_desc === seo[page.path].description : Object.keys(m).length === 0, `${id}: SEO fields ${page.seo ? "are the seo-targets.json values" : "are not touched"}`);
  if (page.seo) ok(missing(id, r.data, { ...m, _seopress_titles_title: "Old" }).includes("_seopress_titles_title"), `${id}: a page with the old title is not applied`);
}

// link text is the search phrase
ok(linkText("retail-media-21") === "retail media platform for physical stores" && linkText("retail-media-17") === "retail media platform with a built-in SSP for in-store screens" && linkText("retail-media-01") === "retail media network software for retailers", "link text is the search phrase, lower case first letter");
ok(linkText("retail-media-16").replace("how a retailer can", "how can a retailer") + "?" === QUESTIONS["retail-media-16"].phrase.charAt(0).toLowerCase() + QUESTIONS["retail-media-16"].phrase.slice(1), "the one full question is linked as \"how a retailer can ...\", otherwise word for word");
const linked = new Set();
for (const p of Object.values(PAGES)) for (const l of p.links) for (const [q] of l.to) linked.add(q);
ok(linked.size === 4, "every one of the four questions is linked from a page that ranks first");

// the Retail Media H1 gets its desktop size once
{
  const r = applyEdits(9971, retailMedia());
  const h1 = heroOf(r.data).h1;
  const ls = `e-${h1.id}-p1`;
  ok(h1.settings.classes.value.includes("g-h") && h1.settings.classes.value.includes(ls) && Buffer.from(h1.styles[ls].variants[0].custom_css.raw, "base64").toString().includes("min-width: 1025px"), "Retail Media: the H1 keeps its class and gets a desktop-only size");
  ok(!heroOf(applyEdits(3266, whiteLabel()).data).h1.styles, "White Label: the H1 widget is not restyled");
}

// Retail Media: two split sections on alternating sides (ticket zvi4dCctlnSlANtLBaCm), and a text-only band already there is replaced
{
  const want = applyEdits(9971, retailMedia()).data[1];
  const [a, b] = want.elements.map((e) => e.settings.html);
  ok(want.elements.length === 2 && want.settings.css_classes === "ph-ans-band" && [a, b].every((h) => /^<section class="ph-ans ph-ans-split ph-ans-t-pink/.test(h)), "Retail Media: one ph-ans-band container with two split sections");
  ok(!/ph-ans-flip/.test(a) && /ph-ans-flip/.test(b) && !/ph-ans-paper/.test(a) && /ph-ans-paper/.test(b), "Retail Media: the first image is on the right, the second on the left, on the light band");
  ok(/<p class="ph-ans-eyebrow">The short answer<\/p>/.test(a) && /<p class="ph-ans-eyebrow">Your data, your cloud<\/p>/.test(b), "Retail Media: each section has its own eyebrow");
  ok(/<img src="https:\/\/personalisationhub\.com\/[^"]+" alt="[^"]{20,}" width="1680" height="944" loading="lazy"/.test(a) && /<svg [^>]*role="img" aria-labelledby="ph-rm-own-t ph-rm-own-d"/.test(b) && /<title id="ph-rm-own-t">/.test(b) && /<desc id="ph-rm-own-d">/.test(b), "Retail Media: the photo has alt text and its size, the diagram a title and a description");
  const old = retailMedia();
  old.splice(1, 0, box("0ldband1", [H("0ldh2001", "h2", QUESTIONS["retail-media-01"].phrase), P("0ldp0001", PAGES[9971].lead.qa[0][1])], { _cssid: { $$type: "string", value: LEAD_ID } }));
  const r = applyEdits(9971, old);
  const text = (e) => e.elements.map((k) => k.settings.html).join("");
  ok(r.problems.length === 0 && r.data.length === old.length && text(r.data[1]) === a + b && missing(9971, old, {}).includes("short answers as split sections") && !missing(9971, r.data, {}).length, "Retail Media: the live text-only band is replaced where it stands");
  ok(r.data.every((e, i) => i <= 1 || JSON.stringify(e) === JSON.stringify(old[i])), "Retail Media: every element after the band is unchanged by the replacement");
  const howto = JSON.parse(JSON.stringify(r.data));
  howto.splice(2, 1, box("5teps001", [P("5teps002", "Steps")]));
  ok(applyEdits(9971, howto).data[2].id === "5teps001" && !missing(9971, howto, {}).length, "Retail Media: another ticket's change to the section below is kept");
  ok(!/ph-ans-/.test(JSON.stringify(applyEdits(3266, whiteLabel()).data)), "White Label: its band is not changed by this");
}

// refusals: a page whose hero is not first, a missing style source, a missing paragraph, a misplaced band
{
  const d = retailMedia();
  d.unshift(box("notice01", [P("notice02", "A notice")]));
  const r = applyEdits(9971, d);
  ok(r.problems.some((p) => /hero/.test(p)) && !find(r.data, (e) => cssId(e) === LEAD_ID), "a page whose hero is not the first element gets no band, and says so");
  const d2 = whiteLabel();
  d2[4].elements[0].elements.splice(1, 1);
  ok(applyEdits(3266, d2).problems.some((p) => /style source/.test(p)), "a missing style source is a problem, not a guess");
  const d3 = personalisation();
  d3[2].elements.splice(1, 1);
  ok(applyEdits(3566, d3).problems.some((p) => /82de3151/.test(p)), "a missing paragraph is a problem");
  const d4 = applyEdits(9971, retailMedia()).data;
  d4.splice(3, 0, d4.splice(1, 1)[0]);
  ok(applyEdits(9971, d4).problems.some((p) => /not straight after the hero/.test(p)) && missing(9971, d4, {}).length > 0, "a band that is not straight after the hero is reported");
  let threw = false;
  try {
    applyEdits(1, []);
  } catch {
    threw = true;
  }
  ok(threw, "an unknown page is refused");
}

// copy rules on every word this ticket publishes
const copy = [];
for (const p of Object.values(PAGES)) {
  for (const [, a] of p.lead ? p.lead.qa : []) copy.push(a);
  for (const l of p.links) copy.push(l.html.replace(/<[^>]+>/g, ""));
}
for (const q of Object.values(QUESTIONS)) copy.push(q.phrase);
for (const path of ["/industries/retail-media/", "/white-label-retail-media-platform/"]) copy.push(seo[path].title, seo[path].description, seo[path].h1);
const text = copy.join(" ");
ok(!/personaliz/i.test(text), "personalisation with an S");
ok(!/zitcha|criteo|broadsign|onq|engagis|fusion signage|kevel|moloco|scala|walmart|kroger|tesco|coles|woolworths|google|trade desk/i.test(text), "no competitor, client or DSP vendor names");
ok(!/the only platform|sydney|australia|\u2014/i.test(text), "no \"the only platform\", no place names, no em dash");

if (fails) {
  console.error(`page-one-pages: ${fails} of ${count} checks FAILED`);
  process.exit(1);
}
console.log(`page-one-pages: all ${count} checks passed`);
