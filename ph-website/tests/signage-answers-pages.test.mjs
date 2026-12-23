// node ph-website/tests/signage-answers-pages.test.mjs : the Elementor edit that adds the answer sections to /digital-signage/
// (ph-website/tools/signage-answers-pages.mjs; ticket T39NSNVCakiai4z6cL8I). Pure functions only, no network.
import { ANCHOR, applyEdits, band, content, isApplied, tableHtml } from "../tools/signage-answers-pages.mjs";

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

const page = [box("aaa0001"), box("b5d1a01", ANCHOR), box("aaa0002"), box("f0b2370", "questions")];
const before = JSON.stringify(page);
const r = applyEdits(page);
ok(JSON.stringify(page) === before, "the input is not changed in place");
ok(r.problems.length === 0 && same(cssOf(r.data), ["aaa0001", ANCHOR, ...bands, "aaa0002", "questions"]), "the four bands go straight after the industry band, in order");
ok(same(r.data.filter((e) => !bands.includes(e.settings._element_id)), page), "nothing else on the page changes");
ok(isApplied(r.data) && !isApplied(page), "isApplied");
ok(same(applyEdits(r.data).data, r.data), "a second run changes nothing");

// Another ticket's change to the page is kept; an old text is replaced where it stands
const moved = JSON.parse(JSON.stringify(r.data));
moved.splice(3, 0, box("ccc0001", "someone-elses-band"));
moved.find((e) => e.settings._element_id === "ph-ds-ai").elements[0].elements[0].settings.title = "Old question?";
ok(!isApplied(moved), "an old text is not the current one");
const r2 = applyEdits(moved);
ok(same(cssOf(r2.data), cssOf(moved)) && isApplied(r2.data), "the band is replaced in place and the other ticket's band stays");
ok(applyEdits([box("aaa0001")]).problems.length === 1 && applyEdits([box("aaa0001")]).data.length === 1, "no industry band: reported, nothing inserted");
let threw = false;
try {
  applyEdits({});
} catch {
  threw = true;
}
ok(threw, "data that is not a list is refused");

// Markup
const widgets = bands.flatMap((id) => band(id).elements.flatMap((c) => c.elements));
ok(widgets.length === sections.length * 3, "three widgets a section: question, answer with what to check, table");
ok(widgets.filter((w) => w.widgetType === "heading").every((w, i) => w.settings.header_size === "h2" && w.settings.title.endsWith("?")), "each question is an H2");
for (const s of sections) {
  const h = tableHtml(s);
  ok((h.match(/<tr>/g) || []).length === s.rows.length + 1 && (h.match(/scope="row"/g) || []).length === s.rows.length, `${s.question}: one table row per row, each with a row heading`);
  ok((h.match(/<!-- Source: https:\/\/fusionsignage\.com\.au\//g) || []).length === (s.vs_src ? s.rows.length : 0), `${s.question}: every vendor cell carries its source`);
  ok((h.match(/data-label=/g) || []).length === s.rows.length * (s.cols.length - 1), `${s.question}: every cell is labelled for the phone cards`);
}
console.log(fails ? `signage-answers-pages: ${fails} of ${count} FAILED` : `signage-answers-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
