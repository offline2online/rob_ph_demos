// node ph-website/tests/qr-checkin-copy.test.mjs : the QR Control wording that leads with check-in (ph-website/tools/qr-checkin-copy.mjs;
// ticket SQDPBA4KUzVDGdRNwkmy, 23 Dec 2026). Pure functions and the repo's own snippet files, no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDITS, LLMS, applyEdits, isApplied, occurrences, plainText, missingIn } from "../tools/qr-checkin-copy.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const snippet = (f) => fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", f), "utf8");

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

const all = Object.values(EDITS).flatMap((e) => e.texts);
ok(JSON.stringify(Object.keys(EDITS)) === JSON.stringify(["7020", "10002", "10018", "11056"]), "the four pages: Digital Signage, Fashion, Quick Service Restaurants and Connected Retail Experiences");
ok(all.length === 6 && EDITS[11056].texts.length === 3, "six lines on the pages (three on the connected page); the seventh is the /llms.txt line");
for (const t of [...all, LLMS]) {
  ok(t.from !== t.to && !t.to.includes(t.from) && !t.from.includes(t.to), `old and new words differ and neither holds the other: ${t.to.slice(0, 40)}`);
  ok(t.to.includes("QR Control") || t === LLMS, `the feature is "QR Control" with a capital C: ${t.to.slice(0, 40)}`);
  ok(!/QR control/.test(t.to) && !/personaliz/i.test(t.to) && !/\b(Sydney|Australia|Australian)\b/.test(t.to) && !/\bthe only\b/i.test(t.to) && !/[<>&]/.test(t.to), `copy rules, and plain text only: ${t.to.slice(0, 40)}`);
}
ok(all.filter((t) => /check in/.test(t.to)).length === 4 && /check in/.test(LLMS.to), "the connected heading and first paragraph, the two industry lines and the /llms.txt line lead with check-in");
ok(EDITS[7020].texts[0].from.toLowerCase() === EDITS[7020].texts[0].to.toLowerCase(), "Digital Signage: capitalisation only");

// One source: the snippet files carry the same new words and none of the old ones (G1.3, I3).
const cx = snippet("connected.php");
const md = snippet("md.php");
for (const t of EDITS[11056].texts) ok(cx.includes(`'${t.to}'`) && !cx.includes(t.from), `connected.php cx_content() holds the new words: ${t.what}`);
ok(cx.includes(LLMS.to) && !cx.includes(LLMS.from), "connected.php: the /llms.txt line's parenthesis");
for (const id of [10002, 10018]) for (const t of EDITS[id].texts) ok(md.split(t.to).length === 2 && !md.includes(t.from), `md.php twin holds the new words once: ${EDITS[id].name}`);
ok(cx.includes("'eyebrow'    => 'QR Control | Phone-to-Screen | Mobile Store Sites'") && cx.includes("'h1'         => 'Connected retail experiences, from phone to screen.'") && cx.includes("'title'      => 'Connected Retail Experiences: QR Control and Phone-to-Screen | Personalisation Hub'"), "connected.php: eyebrow, H1 and SEO title unchanged");

// Elementor data: a V4 heading and paragraphs (escaped-html values), a V3 image box, and things that must not move.
const v4 = (id, type, key, value) => ({ id, elType: "widget", widgetType: type, settings: { [key]: { $$type: "escaped-html", value } }, elements: [] });
const connected = () => [
  { id: "c1", elType: "container", settings: { _title: "QR Control" }, elements: [v4("b630c491", "e-heading", "title", EDITS[11056].texts[0].from), v4("ca98f6bb", "e-paragraph", "paragraph", EDITS[11056].texts[1].from), v4("c83613b7", "e-paragraph", "paragraph", EDITS[11056].texts[2].from)] },
  { id: "c2", elType: "container", settings: [], elements: [v4("faq1", "e-paragraph", "paragraph", "With QR Control, a shopper scans a code on a store screen and drives it from their phone, with nothing to download.")] },
];
const before = connected();
const snap = JSON.stringify(before);
const r = applyEdits(11056, before);
ok(JSON.stringify(before) === snap, "the input is not changed in place");
ok(r.problems.length === 0 && r.changes.length === 3 && isApplied(11056, r.data) && !isApplied(11056, before), "connected page: three lines change");
ok(r.data[0].elements.map((e) => Object.values(e.settings)[0].value).join("|") === EDITS[11056].texts.map((t) => t.to).join("|"), "connected page: each widget holds exactly the new words");
ok(JSON.stringify(r.data[1]) === JSON.stringify(before[1]) && r.data[0].id === "c1" && r.data[0].elements.map((e) => e.id + e.widgetType).join() === before[0].elements.map((e) => e.id + e.widgetType).join() && r.data[0].settings._title === "QR Control", "nothing else moves: ids, widget types, titles and the other text (an FAQ answer) are as they were");
const again = applyEdits(11056, r.data);
ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0 && again.changes.every((c) => /already/.test(c)), "a second run changes nothing");
// A line somebody else changed is reported and not overwritten; the other lines still change.
const odd = connected();
odd[0].elements[0].settings.title.value = "QR Control: somebody else's heading";
const ro = applyEdits(11056, odd);
ok(ro.problems.length === 1 && /first section heading/.test(ro.problems[0]) && ro.data[0].elements[0].settings.title.value === "QR Control: somebody else's heading" && occurrences(ro.data, EDITS[11056].texts[1].to) === 1 && !isApplied(11056, ro.data), "a line that reads neither the old nor the new words is reported, not overwritten");
// Digital Signage: the line sits inside a longer V3 image-box description; only its C changes.
const sig = [{ id: "s", elType: "container", settings: {}, elements: [{ id: "0d25a4c", elType: "widget", widgetType: "image-box", settings: { title_text: "Touchpoint Selection", description_text: "Choose which touchpoints and displays the campaign will run on\n<br><br>\n\n" + EDITS[7020].texts[0].from + "\n<br><br>" }, elements: [] }] }];
const rs = applyEdits(7020, sig);
ok(rs.problems.length === 0 && isApplied(7020, rs.data) && rs.data[0].elements[0].settings.description_text === sig[0].elements[0].settings.description_text.replace("QR control", "QR Control") && rs.data[0].elements[0].settings.title_text === "Touchpoint Selection", "Digital Signage: one capital letter changes inside the image box, nothing else");
// The two industry pages
for (const id of [10002, 10018]) {
  const d = [{ id: "j", elType: "container", settings: [], elements: [v4("p", "e-paragraph", "paragraph", EDITS[id].texts[0].from), v4("q", "e-paragraph", "paragraph", "Result: Engagement without waiting for staff.")] }];
  const x = applyEdits(id, d);
  ok(x.problems.length === 0 && isApplied(id, x.data) && x.data[0].elements[0].settings.paragraph.value === EDITS[id].texts[0].to && JSON.stringify(x.data[0].elements[1]) === JSON.stringify(d[0].elements[1]), `${EDITS[id].name}: the step's body line changes, its result line does not`);
}
ok(applyEdits(10002, [{ id: "x", elType: "container", settings: {}, elements: [] }]).problems.length === 1, "a page without the line is reported");
let threw = false;
try {
  applyEdits(1, []);
} catch {
  threw = true;
}
ok(threw, "an unknown page is refused");

// The public check: a sentence is found whatever tags or line breaks surround it.
const html = `<h2 class="x">${EDITS[11056].texts[0].to}</h2>\n<p>${EDITS[11056].texts[1].to}</p><p>${EDITS[11056].texts[2].to.replace("phone and it", "phone\n and   it")}</p><script>var a="${EDITS[11056].texts[0].from}"</script>`;
ok(missingIn(html, EDITS[11056].texts).length === 0, "live check: new words found in HTML, a script is not page text");
ok(missingIn(html.replace(EDITS[11056].texts[0].to, EDITS[11056].texts[0].from), EDITS[11056].texts).length === 2, "live check: an old line is named as still there and its new line as missing");
ok(plainText("a&amp;b&nbsp;c") === "a&b c", "plainText decodes the entities it meets");

console.log(fails ? `qr-checkin-copy: ${fails} of ${count} checks FAILED` : `qr-checkin-copy: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
