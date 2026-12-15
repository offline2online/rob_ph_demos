// node ph-website/tests/omnichannel-page.test.mjs : the rebuilt omnichannel personalisation page, /personalisation/ (page 3566; ticket
// CzF19shxuN94GBbYNMQj): ph-website/elementor/personalisation-page.json and ph-website/tools/omnichannel-page.mjs. Repo files and pure
// functions only, no network.
import { SPEC, PAGE_ID, KEEP, buildPage, isApplied, describe } from "../tools/omnichannel-page.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

const val = (x) => {
  while (x && typeof x === "object" && "$$type" in x) x = x.value;
  return x;
};
const all = [];
const walk = (e, sec) => {
  all.push({ e, sec });
  for (const c of e.elements || []) walk(c, sec);
};
const secId = (s) => val(s.settings && s.settings._cssid) || s.id;
for (const s of SPEC.sections) if (!s.keep) walk(s, secId(s));
const type = (e) => e.widgetType || e.elType;
const strip = (h) => String(h).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const headings = all.filter((x) => type(x.e) === "e-heading").map((x) => ({ tag: val(x.e.settings.tag), text: val(x.e.settings.title), sec: x.sec }));
const paras = all.filter((x) => type(x.e) === "e-paragraph").map((x) => ({ text: val(x.e.settings.paragraph), sec: x.sec }));
const buttons = all.filter((x) => type(x.e) === "e-button").map((x) => ({ text: val(x.e.settings.text), href: val(val(val(x.e.settings.link) || {}).destination), sec: x.sec }));
const images = all.filter((x) => type(x.e) === "e-image").map((x) => val(val(val(x.e.settings.image)).src));
const htmls = Object.fromEntries(all.filter((x) => type(x.e) === "html").map((x) => [x.e.settings._element_id, x.e.settings.html]));
const links = all.map((x) => val(val(val(x.e.settings && x.e.settings.link) || {}).destination)).filter(Boolean);
const order = SPEC.sections.map((s) => (s.keep ? s.keep : secId(s)));

// ---- the page and its bands
ok(PAGE_ID === 3566 && SPEC.path === "/personalisation/", "the page is /personalisation/ (3566)");
ok(
  JSON.stringify(order) ===
    JSON.stringify(["ph-omni-hero", "ph-omni-journey", "ph-omni-ai", "ph-omni-first-party", "ph-omni-walkthrough", "ph-omni-connect", "ph-omni-features", "ph-omni-related", "ph-omni-industries", "3f2b268", "c0ec7ed", "ph-omni-cta", "f32c13f"]),
  "the bands, in order, with the partner logos, the connected retail experiences line and the pricing block kept: " + order.join(", "),
);
ok(JSON.stringify(KEEP) === JSON.stringify(["3f2b268", "c0ec7ed", "f32c13f"]) && order[order.length - 1] === "f32c13f", "the pricing block (f32c13f) is kept and stays last");
ok(all.filter((x) => x.e.elType === "e-flexbox" || x.e.elType === "widget").length === all.length, "every new element is an Elementor V4 flexbox or a widget");
const gclasses = all.flatMap((x) => val(x.e.settings && x.e.settings.classes) || []).filter((c) => c.startsWith("g-"));
ok(gclasses.length > 150, "the sections are styled with the industry pages' global classes (" + gclasses.length + " uses)");

// ---- one H1, logical H2/H3 order, the definition at the top (as set by nFeLypYPSzSufeVsJzDQ)
const h1 = headings.filter((h) => h.tag === "h1");
ok(h1.length === 1 && h1[0].text === "Omnichannel personalisation for retail, online and in-store." && h1[0].sec === "ph-omni-hero", "one H1, the earlier ticket's, in the hero");
ok(!Object.values(htmls).some((h) => /<h1[\s>]/i.test(h)), "no HTML widget prints an H1");
let last = 1;
let orderOk = headings[0].tag === "h1";
for (const h of headings.slice(1)) {
  const n = Number(h.tag.slice(1));
  if (n < 2 || n > 3 || n > last + 1) orderOk = false;
  last = n;
}
ok(orderOk, "headings run H1, then H2 with H3 beneath, never skipping a level: " + headings.map((h) => h.tag).join(" "));
const DEF =
  "Omnichannel personalisation (also written omni-channel) gives each customer one connected experience across your website, app and stores, using the same first-party data in every channel. Personalisation Hub is the omnichannel personalisation platform for retail that carries it into the store, onto screens, store sites and staff tablets, from one campaign running in your own cloud.";
const heroParas = paras.filter((p) => p.sec === "ph-omni-hero");
ok(heroParas.some((p) => p.text === DEF) && heroParas.filter((p) => p.text.split(" ").length >= 15).length === 1, "the two-sentence definition is the hero's one intro paragraph, word for word");

// ---- copy rules
const texts = [...headings.map((h) => h.text), ...paras.map((p) => p.text), ...buttons.map((b) => b.text), ...Object.values(htmls).map(strip), ...images.map((i) => val(i.alt))];
const copy = texts.join("\n");
ok(!/->|&gt;|→/.test(copy), 'no "->" arrows in the copy');
ok(!/A\.I\.|&\/OR|\b1st\b|Re-Imagined|nightmare|past 5 years|80%/i.test(copy) && !/OmniChannel|Omni-Channel/.test(copy), 'none of the old wording ("A.I.", "&/OR", "1st Party", the nightmare quote, "the past 5 years", the unsourced 80% figure)');
ok(!/personali[zZ]/.test(copy) && /personalisation/.test(copy), '"personalisation" with an s');
ok(!/\b(Sydney|Australia|Australian)\b/.test(copy), "no Sydney or Australia positioning");
ok(!/\b(nFeLypYP|CzF19shx|ticket|v5|legacy)\b/i.test(copy), "no internal project names");
const ALLOW = new Set(["AI", "AI-native", "AWS", "Personalisation", "Hub", "API", "NPS", "QR"]);
const titled = headings.filter((h) => h.text.split(/\s+/).slice(1).some((w) => /^[A-Z]/.test(w) && !ALLOW.has(w.replace(/[.,:;]$/, ""))));
ok(titled.length === 0, "sentence-case headings: " + titled.map((h) => h.text).join(" | "));

// ---- CTA label and link exactly "Try Free with AWS"
const AWS = "https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=622e3017-f790-4cac-8a2e-4ebb3339f6b4&sc_channel=el&source=personalisationhub";
const cta = buttons.filter((b) => /aws/i.test(b.text) || /aws\.amazon\.com/.test(b.href || ""));
ok(cta.length === 2 && cta.every((b) => b.text === "Try Free with AWS" && b.href === AWS) && cta[0].sec === "ph-omni-hero" && cta[1].sec === "ph-omni-cta", 'the trial button reads exactly "Try Free with AWS" and opens the AWS Marketplace listing, in the hero and the closing band');

// ---- the four online and in-store points, once each, in order
const four = headings.filter((h) => h.sec === "ph-omni-connect" && h.tag === "h3").map((h) => h.text);
ok(JSON.stringify(four) === JSON.stringify(["Connect online and in-store experiences", "Identify customers in store", "Use the customer insights you already have", "Keep improving the experience"]), "the four online and in-store points appear once each, in order");
ok(JSON.stringify(paras.filter((p) => p.sec === "ph-omni-connect" && /^\d$/.test(p.text)).map((p) => p.text)) === JSON.stringify(["1", "2", "3", "4"]), "numbered 1 to 4");
ok(!all.some((x) => /carousel/.test(type(x.e))), "no carousel repeats them");

// ---- the guided walkthrough replaces the campaign-launch block, with a text summary beside it
const wk = headings.filter((h) => h.sec === "ph-omni-walkthrough").map((h) => h.tag + ":" + h.text);
ok(JSON.stringify(wk.slice(1)) === JSON.stringify(["h3:Automated campaign creative", "h3:Localisation and scheduling", "h3:Personalisation"]) && wk[0].startsWith("h2:"), "the walkthrough band: an H2 and the three steps as text");
ok(paras.filter((p) => p.sec === "ph-omni-walkthrough" && p.text.split(" ").length >= 10).length >= 4, "each step has a sentence of summary, readable without running the tour");
const tour = htmls["ph-omni-tour"] || "";
ok(/data-ph-omni-tour="fashion"/.test(tour) && tour.includes('"/industries/"+ind+"/tour/?embed=1"'), "it frames the existing walkthrough the industry pages use (/industries/fashion/tour/?embed=1): no new screens");
ok(tour.includes('endpoint:"/wp-json/ph-site/v1/tour-lead"') && tour.includes('brandEndpoint:"/wp-json/ph-site/v1/tour-brand"') && tour.includes('nonce:""'), "gated the same way: the tour's own lead and brand endpoints (window.PH_TOUR as enhance.js sets it)");
ok(/f\.loading="lazy"/.test(tour) && /IntersectionObserver/.test(tour), "the frame is lazy: mounted when the band nears the viewport");
ok(/ph-tour-height/.test(tour) && /ph-tour-fullscreen/.test(tour) && /e\.origin!==location\.origin/.test(tour), "same-origin height and full-screen messages, as on an industry page");
ok(/class="ph-omni-tour-fallback"/.test(tour) && /href="\/industries\/fashion\/#ph-tour"/.test(tour), "a no-JavaScript line links to the walkthrough on the industry page");
ok(!/Campaign Brief|Select the|Touchpoints' that|Hyper-Personalised/.test(copy), "the old three-step campaign-launch copy is gone");

// ---- the three animated diagrams: SVG and CSS, lazy, reduced motion, described in text
for (const [id, words] of [
  ["ph-omni-loop", ["website", "mobile app", "in-store screens", "staff tablets", "content, timing and targeting"]],
  ["ph-omni-checkin", ["browses an offer", "checks in", "in-store screen", "staff tablet"]],
  ["ph-omni-data", ["own cloud", "third party"]],
]) {
  const h = htmls[id] || "";
  ok(/<svg[^>]+role="img"[^>]+aria-labelledby="[^"]+"/.test(h) && /<title id=/.test(h) && /<desc id=/.test(h), `${id}: an SVG with a title and a description for screen readers`);
  const desc = (h.match(/<desc[^>]*>([\s\S]*?)<\/desc>/) || [])[1] || "";
  ok(words.every((w) => desc.includes(w)), `${id}: the description says what the diagram shows (${words.join("; ")})`);
  ok(/@keyframes/.test(h) && /infinite/.test(h) && !/<video|<img|\.gif|\.mp4|<canvas/i.test(h), `${id}: animated with CSS, looping, no video or image file`);
  ok(/@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none!important/.test(h), `${id}: prefers-reduced-motion shows a static diagram`);
  ok(/data-ph-omni/.test(h) && /:not\(\.is-in\) \*\{animation-play-state:paused!important\}/.test(h), `${id}: paused until it scrolls into view`);
  ok(h.length < 8000, `${id}: lightweight (${h.length} bytes)`);
}
ok(Object.values(htmls).filter((h) => /IntersectionObserver/.test(h) && /__phOmniAnim/.test(h)).length >= 1, "one small observer starts the diagrams in view");
const steps = (htmls["ph-omni-loop-steps"] || "").match(/<li[\s\S]*?<\/li>/g) || [];
ok(steps.length === 4 && /^Campaign created:/.test(strip(steps[0])) && /^Delivered across touchpoints: the website, the mobile app, in-store screens and staff tablets\./.test(strip(steps[1])) && /^Results captured:/.test(strip(steps[2])) && /^Next version optimised: content, timing and targeting/.test(strip(steps[3])), "the closed loop is also written out as four steps of text beside the diagram");
ok(paras.some((p) => p.sec === "ph-omni-journey" && /^How it works:/.test(p.text)) && paras.some((p) => p.sec === "ph-omni-first-party" && /^How it works:/.test(p.text)), "the check-in flow and the first-party data diagram each have a text description beneath");

// ---- images and links
ok(images.length >= 12 && images.every((i) => String(val(i.alt) || "").trim().length >= 4 && /^https:\/\/personalisationhub\.com\/wp-content\/uploads\//.test(val(i.url))), "every image has alt text and is served from the site's own uploads");
const imgTags = Object.values(htmls).flatMap((h) => h.match(/<img[^>]*>/g) || []);
ok(imgTags.length === 1 && imgTags.every((t) => /alt="[^"]{10,}"/.test(t) && /width="\d+" height="\d+"/.test(t)), "the hero image has descriptive alt text and its dimensions (no layout shift)");
for (const p of ["/digital-signage/", "/white-label-retail-media-platform/", "/industries/retail-media/", "/store-sites/", "/industries/", ...["grocery", "convenience", "pharmacy", "telco", "hospitality", "fashion", "qsr", "banking"].map((s) => `/industries/${s}/`)]) {
  ok(links.includes("https://personalisationhub.com" + p), "links to " + p);
}
const anchors = paras.filter((p) => p.sec === "ph-omni-related" && /^Explore /.test(p.text) && p.text !== "Explore the platform").map((p) => p.text);
ok(anchors.includes("Explore AI digital signage software for retail") && anchors.includes("Explore the white label retail media platform") && anchors.length === 4, "descriptive anchor text on the platform links: " + anchors.join(" | "));
ok(!/\b(click here|learn more|read more)\b/i.test(copy), 'no "click here" or "learn more" anchors');

// ---- buildPage: the new sections around the page's own kept bands
const liveBand = (id, title) => ({ id, elType: "container", settings: { _title: title }, elements: [{ id: id + "x", elType: "widget", widgetType: "heading", settings: { title: title + " as it is live" }, elements: [] }] });
const live = [liveBand("8dd72b1", "Queueing-Hero Banner"), liveBand("c52caae", "Queueing-Benefits-1"), liveBand("4d6429f", "Carousel"), liveBand("3f2b268", "Partners Integrations"), liveBand("c0ec7ed", "Connected link"), liveBand("f32c13f", "Pricing Modal (Aug 2026)")];
const snap = JSON.stringify(live);
const r = buildPage(live);
ok(JSON.stringify(live) === snap, "the input is not changed in place");
ok(r.problems.length === 0 && r.data.length === SPEC.sections.length, "builds the whole page");
ok(JSON.stringify(r.data[r.data.length - 1]) === JSON.stringify(live[5]) && JSON.stringify(r.data[9]) === JSON.stringify(live[3]) && JSON.stringify(r.data[10]) === JSON.stringify(live[4]), "the kept bands are the page's own, byte for byte (pricing block unchanged)");
ok(!JSON.stringify(r.data).includes("Queueing-Benefits-1") && !JSON.stringify(r.data).includes("Carousel"), "the old hero, campaign-launch and carousel bands are gone");
ok(isApplied(r.data) && !isApplied(live), "isApplied: true after, false before");
const again = buildPage(r.data);
ok(JSON.stringify(again.data) === JSON.stringify(r.data), "applying twice changes nothing");
const edited = JSON.parse(JSON.stringify(r.data));
edited[edited.length - 1].elements[0].settings.title = "Pricing edited by another ticket";
ok(isApplied(edited) && buildPage(edited).data[edited.length - 1].elements[0].settings.title === "Pricing edited by another ticket", "a later edit to a kept band survives a re-apply");
const missing = buildPage(live.filter((e) => e.id !== "f32c13f"));
ok(missing.problems.length === 1 && /f32c13f/.test(missing.problems[0]), "a page without its pricing block is a problem, not a silent drop");
const d = describe(live);
ok(d.removed.length === 3 && d.added.length === 10 && d.kept.length === 3, "plan: 3 old bands leave, 10 arrive, 3 stay");
const ids = all.map((x) => x.e.id);
ok(new Set(ids).size === ids.length && !ids.some((i) => KEEP.includes(i)), "element ids are unique and none collides with a kept band");

console.log(`omnichannel-page.test.mjs: ${count - fails}/${count} checks passed`);
process.exit(fails ? 1 : 0);
