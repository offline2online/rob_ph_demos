// node ph-website/tests/store-sites-creative.test.mjs : the Store Sites creative (ph-website/tools/store-sites-creative.mjs; ticket
// 4Rzzo9Dt0GaJAOBeqHdE). Pure functions and repo files only, no network.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { MEDIA, IMAGES, ICONS, DIAGRAM, STEPS, STEPS_ID, OLD_IDS, applyEdits, isApplied, stepImgHtml, stepsRow, mediaUrl } from "../tools/store-sites-creative.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

// The media: one new attachment per image, WebP, at least 2x the displayed size, alt text on every content image, none on icons.
const ids = Object.values(MEDIA).map((m) => m.id);
ok(new Set(ids).size === ids.length && ids.every((i) => Number.isInteger(i) && i > 11000), "every new image is its own new attachment");
ok(Object.values(MEDIA).every((m) => m.file.endsWith(".webp") && mediaUrl(m).startsWith("https://personalisationhub.com/wp-content/uploads/")), "every image is a WebP in the Media Library");
ok(MEDIA.hero.w >= 1600, "hero at least 1600px wide");
for (const k of ["arrival", "offers", "carAway", "carStore", "carAisle", "carInsights"]) ok(MEDIA[k].w >= 1100, `${k}: at least 1100px wide`);
for (const k of ["stepAway", "stepStore", "stepAisle"]) ok(MEDIA[k].w >= 480, `${k}: at least 2x its 240px display width`);
const content = Object.entries(MEDIA).filter(([k]) => !k.startsWith("ic"));
const icons = Object.entries(MEDIA).filter(([k]) => k.startsWith("ic"));
ok(content.length === 10 && icons.length === 6, "ten content images and six icons");
for (const [k, m] of content) ok(m.alt.length >= 40 && m.alt.length <= 250, `${k}: descriptive alt text`);
for (const [k, m] of icons) ok(m.alt === "", `${k}: decorative icon, empty alt`);
const words = JSON.stringify([MEDIA, STEPS]);
ok(!/personaliz/i.test(words), '"personalisation" with an s');
ok(!/[–—]/.test(words), "no long dashes");
ok(!/\b(Westfield|Woolworths|Coles|Tesco|Walmart|Target|Aldi|Lidl|Kroger|Costco|iPhone|Apple|Samsung)\b/.test(words), "no real retailer or brand names");

// The edits cover every old image: hero, diagram, both section images, four carousel slides and six icons.
ok(Object.keys(IMAGES).length === 7 && Object.keys(ICONS).length === 6, "seven image widgets and six icons");
ok(new Set(Object.values(IMAGES).map((v) => v[2])).size === 7, "each image widget gets a different image (four distinct carousel slides)");
ok(JSON.stringify(OLD_IDS.sort((a, b) => a - b)) === JSON.stringify([3044, 3480, 3481, 3482, 3483, 3484, 6805, 10532, 10533, 10534, 10535, 10536, 10537]), "every legacy attachment is replaced");

// The three steps: a native section, selectable text, phones lazy-loaded with width, height and alt.
ok(JSON.stringify(STEPS.map((s) => s.title)) === JSON.stringify(["Away from store", "Store mode", "Aisle/section mode"]), "the three steps in order");
ok(STEPS.every((s) => s.line.split(/\s+/).length <= 12), "each label is one short line");
for (const s of STEPS) {
  const h = stepImgHtml(MEDIA[s.key]);
  ok(/ loading="lazy"/.test(h) && / width="324"/.test(h) && / height="644"/.test(h) && h.includes(`alt="${MEDIA[s.key].alt.replace(/'/g, "'")}`), `${s.title}: lazy, width, height and alt`);
}
const row = stepsRow();
ok(row.settings._element_id === STEPS_ID && row.settings.flex_direction === "row" && row.settings.flex_direction_mobile === "column", "three columns, stacked on a phone");
ok(row.elements.length === 3 && row.elements.every((c) => c.elements.map((e) => e.widgetType).join() === "html,heading,text-editor" && c.settings.width_mobile.size === 100), "each step: phone, heading, one line");
const allIds = JSON.stringify(row).match(/"id":"[^"]+"/g);
ok(new Set(allIds).size === allIds.length, "element ids are unique");

// applyEdits on a fixture with the live page's shape.
const img = (id, att, extra = {}) => ({ id, elType: "widget", widgetType: "image", settings: { image: { id: att, url: "https://p.test/" + att + ".webp" }, ...extra }, elements: [] });
const box = (id, att) => ({ id, elType: "widget", widgetType: "image-box", settings: { image: { id: att, url: "https://p.test/" + att + ".png" }, title_text: "T", thumbnail_custom_dimension: { width: "500" } }, elements: [] });
const page = () => [
  { id: "02375d2", elType: "container", settings: {}, elements: [{ id: "e0f9aa9", elType: "container", settings: {}, elements: [{ id: "cbd2dbf", elType: "widget", widgetType: "heading", settings: { title: "A mobile store site for every store", header_size: "h1" }, elements: [] }] }, img("4d3b78e", 10532)] },
  { id: DIAGRAM.container, elType: "container", settings: { padding: { top: "80" } }, elements: [img(DIAGRAM.widget, DIAGRAM.oldId, { image_size: "full" })] },
  { id: "c52caae", elType: "container", settings: {}, elements: [img("6892b06", 10534)] },
  { id: "5b2e9ef", elType: "container", settings: {}, elements: [img("f7f116a", 10535)] },
  { id: "af0138d", elType: "container", settings: {}, elements: Object.entries(ICONS).map(([id, v]) => box(id, v[1])) },
  { id: "e484988", elType: "container", settings: {}, elements: [img("f4a36e4", 10536), img("9ca97c8", 10534), img("ebc050e", 10537), img("64dc1d2", 6805)] },
  { id: "c0ec7ed", elType: "container", settings: {}, elements: [] },
];
const before = page();
const snap = JSON.stringify(before);
const r = applyEdits(before);
ok(JSON.stringify(before) === snap, "the input is not changed in place");
ok(r.problems.length === 0 && r.changes.length === 14, "fourteen changes, no problems");
ok(isApplied(r.data) && !isApplied(before), "isApplied tells the two apart");
const out = JSON.stringify(r.data);
ok(OLD_IDS.every((i) => !out.includes(`"id":${i},`)), "no legacy attachment is left");
ok(out.includes('"cbd2dbf"') && out.includes("A mobile store site for every store") && out.includes('"c0ec7ed"'), "the H1 and the link line from the earlier ticket are kept");
ok(r.data[1].elements.length === 1 && r.data[1].elements[0].settings._element_id === STEPS_ID && r.data[1].settings.padding.top === "80", "the diagram image is replaced by the three-step section, in the same band");
ok(!out.includes("thumbnail_custom_dimension") && /"thumbnail_size":"full"/.test(out), "icons use the full 192px file");
const again = applyEdits(r.data);
ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0, "a second run changes nothing");
const moved = page();
moved[2].elements[0].settings.image.id = 999;
const r2 = applyEdits(moved);
ok(r2.problems.length === 1 && /6892b06/.test(r2.problems[0]) && JSON.stringify(r2.data).includes('"id":999'), "an image someone else changed is reported and left alone");

// The repo sources: the six SVG line icons and the composition script.
const dir = path.join(here, "..", "tools", "store-sites-creative");
const svgs = fs.readdirSync(path.join(dir, "icons")).filter((f) => f.endsWith(".svg"));
ok(svgs.length === 6, "six SVG icon sources");
for (const f of svgs) {
  const s = fs.readFileSync(path.join(dir, "icons", f), "utf8");
  ok(/viewBox="0 0 48 48"/.test(s) && /stroke="#169BC2"/.test(s) && /stroke-width="2.5"/.test(s) && /fill="none"/.test(s) && !/<text/.test(s) && !/#(?!169BC2)[0-9A-Fa-f]{6}/.test(s), `${f}: one line style, brand teal, no text`);
  ok(icons.some(([, m]) => m.file === f.replace(".svg", ".webp")), `${f}: its WebP is in MEDIA`);
}
const compose = fs.readFileSync(path.join(dir, "compose.cjs"), "utf8");
ok(/tour\.html/.test(compose) && /Farrowdale Markets/.test(compose) && fs.existsSync(path.join(dir, "qr.svg")), "the composition script renders from the walkthrough's components");

console.log(`store-sites-creative: ${count - fails} of ${count} checks passed`);
process.exit(fails ? 1 : 0);
