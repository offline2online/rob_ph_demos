// node ph-website/tests/signage-answers-pages.test.mjs : the Elementor edit that adds the answer sections to /digital-signage/
// (ph-website/tools/signage-answers-pages.mjs; ticket T39NSNVCakiai4z6cL8I). Pure functions only, no network.
import { createHash } from "node:crypto";
import { ANCHOR, SECURITY, applyEdits, band, content, isApplied, pointsHtml, summaryHtml, tableHtml } from "../tools/signage-answers-pages.mjs";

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
const page = [top(), box("aaa0001"), box("b5d1a01", ANCHOR), box("aaa0002"), low[0], box("aaa0003"), low[1], box("f0b2370", "questions")];
const before = JSON.stringify(page);
const r = applyEdits(page);
ok(JSON.stringify(page) === before, "the input is not changed in place");
ok(r.problems.length === 0 && same(cssOf(r.data), ["8dd72b1", SECURITY, "aaa0001", ANCHOR, ...bands.slice(1), "aaa0002", "aaa0003", "questions"]), "the security section goes straight after the hero, the other four after the industry band, and the two merged sections are gone");
ok(same(r.data.filter((e) => /^aaa|^f0b|^b5d/.test(e.id)), page.filter((e) => /^aaa|^f0b|^b5d/.test(e.id))), "nothing else on the page changes");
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
moved.find((e) => e.settings._element_id === "ph-ds-ai").elements[0].elements[0].settings.title = "Old question?";
ok(!isApplied(moved), "an old text is not the current one");
const r2 = applyEdits(moved);
ok(same(cssOf(r2.data), cssOf(moved)) && isApplied(r2.data), "the band is replaced in place and the other ticket's band stays");
ok(applyEdits([top()]).problems.length === 1 && applyEdits([top()]).data.length === 1, "no industry band: reported, nothing inserted");
let threw = false;
try {
  applyEdits({});
} catch {
  threw = true;
}
ok(threw, "data that is not a list is refused");

// Markup
const widgets = bands.flatMap((id) => band(id).elements.flatMap((c) => c.elements));
ok(widgets.length === (sections.length - 1) * 3 + 2, "three widgets a section: question, answer with what to check, table; two in the security section");
ok(widgets.filter((w) => w.widgetType === "heading").every((w, i) => w.settings.header_size === "h2" && w.settings.title.endsWith("?")), "each question is an H2");
const sec = sections[0];
ok(sec.band === SECURITY && sec.points.every(([lead, text]) => pointsHtml(sec).includes(`<li><strong>${lead}</strong> ${text}</li>`)), "the security section: every point");
const notes = pointsHtml(sec).match(/<p style="margin-top:16px">.*?<\/p>/g) || [];
const bare = (h) => h.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
ok(sec.risks.length === 2 && notes.length === 2 && sec.risks.every((r, i) => bare(notes[i]) === `${r.text} Source: ${r.label}.` && notes[i].includes(`<a href="${r.url}" target="_blank" rel="nofollow noopener"`)), "the two incidents, one paragraph each, one after the other, each with its source link");
ok(notes[0].replace(sec.risks[0].text, "").replace(sec.risks[0].url, "").replace(sec.risks[0].label, "") === notes[1].replace(sec.risks[1].text, "").replace(sec.risks[1].url, "").replace(sec.risks[1].label, ""), "both incidents have the same markup");

// The page as it was with April 2025 only: this edit replaces the security band's text in place and touches nothing else
const one = JSON.parse(JSON.stringify(r.data));
const words = one.find((e) => e.settings._element_id === SECURITY).elements[0].elements[1].settings;
words.editor = words.editor.replace(notes[1], "");
const r3 = applyEdits(one);
ok(!isApplied(one) && isApplied(r3.data) && same(r3.data, r.data) && r3.problems.length === 0 && r3.changes.filter((c) => c.endsWith("replaced by the current text")).length === 1 && r3.changes.includes(`#${SECURITY} replaced by the current text`), "the live page gains the second incident, and only the security band changes");
for (const s of sections.slice(1)) {
  const h = tableHtml(s);
  ok((h.match(/<tr>/g) || []).length === s.rows.length + 1 && (h.match(/scope="row"/g) || []).length === s.rows.length, `${s.question}: one table row per row, each with a row heading`);
  ok((h.match(/<!-- Source: https:\/\/fusionsignage\.com\.au\//g) || []).length === (s.vs_src ? s.rows.length : 0), `${s.question}: every vendor cell carries its source`);
  ok((h.match(/data-label=/g) || []).length === s.rows.length * (s.cols.length - 1), `${s.question}: every cell is labelled for the phone cards`);
}
// The band whose two questions moved to their industry pages (ticket PxgoOzIQBmniZYthvrew)
const gone = Object.entries(content().gone);
const [goneId, goneTitles] = gone[0];
const formats = { ...box("d5f0001", goneId), elements: goneTitles.map((title, i) => ({ ...box("d5f001" + i), elements: [w("d5f002" + i, "heading", { title }), w("d5f003" + i, "text-editor", { editor: "<p>old</p>" })] })) };
const live5 = JSON.parse(JSON.stringify(r.data));
live5.splice(live5.findIndex((e) => e.settings._element_id === "ph-ds-compare"), 0, formats);
const r5 = applyEdits(live5);
ok(gone.length === 1 && !isApplied(live5) && isApplied(r5.data) && same(r5.data, r.data) && r5.problems.length === 0 && r5.changes.filter((c) => !c.endsWith("already there")).length === 1, "the page loses the band with the two industry questions, and nothing else changes");
const edited = JSON.parse(JSON.stringify(live5));
edited.find((e) => e.settings._element_id === goneId).elements[1].elements[0].settings.title = "Another question?";
ok(applyEdits(edited).problems.length === 1, "a band someone has edited is reported, not removed");
ok(band("ph-ds-compare").elements[0].id === "d5" + createHash("sha1").update("7020:signage-answers:5:c").digest("hex").slice(0, 5), "the comparison band keeps the element ids it went live with");

console.log(fails ? `signage-answers-pages: ${fails} of ${count} FAILED` : `signage-answers-pages: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
