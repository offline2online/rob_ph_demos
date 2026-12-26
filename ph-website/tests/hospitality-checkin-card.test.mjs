// node ph-website/tests/hospitality-checkin-card.test.mjs : the Pubs & Hospitality page's "Check-in" card and "no click and collect on
// this page" (ph-website/tools/hospitality-checkin-card.mjs; ticket uFDGpcl8vUr1lWpDDqxW, 25 Dec 2026). Pure functions and the repo's
// own snippet files, no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TICKET, PAGE, CARD, BANNED, applyEdit, isApplied, restoreEdit, cardKept, mentions, findElement, pageProblems, publicProblems, fullSection, llmsLines } from "../tools/hospitality-checkin-card.mjs";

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

// The edit as the ticket states it.
ok(TICKET === "uFDGpcl8vUr1lWpDDqxW" && PAGE.id === 9861 && PAGE.path === "/industries/hospitality/", "one page: Pubs & Hospitality (9861)");
ok(CARD.from === "Check-in and click and collect" && CARD.to === "Check-in", 'the heading "Check-in and click and collect" becomes "Check-in"');
ok(CARD.text === "Booked guests check in on arrival and are seated faster." && CARD.link === "Explore store sites" && CARD.href.endsWith("/store-sites/"), "the card's text and link are the ones on the page, kept word for word");
ok(!BANNED.test(CARD.to) && !BANNED.test(CARD.text) && !BANNED.test(CARD.link) && BANNED.test(CARD.from), "nothing the card keeps mentions click and collect");
for (const s of ["click and collect", "Click & Collect", "Click &amp; Collect", "click &#038; collect", "Click-and-collect", "click\u00a0and collect", "CLICK AND COLLECT"]) ok(BANNED.test(s), `recognised as click and collect: ${s}`);
for (const s of ["Check-in", "click to collect your offer", "collect a click", "Booked guests check in on arrival"]) ok(!BANNED.test(s), `not click and collect: ${s}`);

// The page's Elementor data as it is live: the four-card row of V4 widgets (escaped-html values), the card a link to /store-sites/.
const v4 = (id, type, key, value) => ({ id, elType: "widget", widgetType: type, settings: { classes: { $$type: "classes", value: ["g-x"] }, [key]: { $$type: "escaped-html", value } }, elements: [] });
const card = (id, href, hid, heading, pid, text, lid, link) => ({
  id,
  elType: "e-flexbox",
  settings: href ? { link: { $$type: "link", value: { destination: { $$type: "url", value: href }, isTargetBlank: { $$type: "boolean", value: false } } } } : {},
  elements: [v4(hid, "e-heading", "title", heading), v4(pid, "e-paragraph", "paragraph", text), ...(link ? [{ id: lid + "w", elType: "e-flexbox", settings: {}, elements: [v4(lid, "e-paragraph", "paragraph", link)] }] : [])],
});
const page = (heading = CARD.from) => [
  { id: "hero", elType: "e-flexbox", settings: [], elements: [v4("h1", "e-heading", "title", "Higher revenue per head, every session.")] },
  {
    id: "129c9239",
    elType: "e-flexbox",
    settings: {},
    elements: [
      card("6be113bb", "https://personalisationhub.com/retail-queue-management/", "21ca2892", "Virtual queue and appointments", "4ee4d6cc", "Table bookings and a virtual waitlist for walk-ins.", "bb49126", "Explore queue management"),
      card("6e5d1e17", "https://personalisationhub.com/digital-signage/", "49fbdce6", "Digital signage", "1662f2ec", "Screens that follow the room, from lunch to the late session.", "1f54837b", "Explore digital signage"),
      card(CARD.container, CARD.href, CARD.heading, heading, "4c3e80b0", CARD.text, "6906b1fd", CARD.link),
      card("3c7df31e", "", "5eee2b8b", "Insights and measurement", "662df9ed", "Revenue per head, busy periods and campaign results by venue and screen."),
    ],
  },
];

const before = page();
const snap = JSON.stringify(before);
const r = applyEdit(before);
ok(JSON.stringify(before) === snap, "the input is not changed in place");
ok(r.problems.length === 0 && r.changes.length === 1 && /becomes "Check-in"/.test(r.changes[0]), "one change, no problem");
ok(isApplied(r.data) && !isApplied(before) && mentions(before).length === 1 && mentions(r.data).length === 0, "after the edit the page's copy holds no click and collect");
const h = findElement(r.data, CARD.heading);
ok(h.settings.title.value === "Check-in" && h.settings.title.$$type === "escaped-html" && JSON.stringify(h.settings.classes) === JSON.stringify(findElement(before, CARD.heading).settings.classes) && h.widgetType === "e-heading", "the heading widget keeps its type, classes and value shape; only its words change");
// Nothing else moves: put the old words back and the data is byte for byte the page as it was.
ok(JSON.stringify(restoreEdit(r.data, CARD.from)) === snap, "everything but that one setting is as it was (restore gives the page back exactly)");
ok(cardKept(r.data).length === 0 && JSON.stringify(findElement(r.data, "4c3e80b0")) === JSON.stringify(findElement(before, "4c3e80b0")) && JSON.stringify(findElement(r.data, "6906b1fd")) === JSON.stringify(findElement(before, "6906b1fd")), "the card's text and its link are untouched");
const again = applyEdit(r.data);
ok(JSON.stringify(again.data) === JSON.stringify(r.data) && again.problems.length === 0 && /already/.test(again.changes[0]), "a second run changes nothing");

// A heading somebody reworded is reported, never overwritten.
const odd = applyEdit(page("Check-in on arrival"));
ok(odd.problems.length === 1 && /neither the old nor the new words/.test(odd.problems[0]) && findElement(odd.data, CARD.heading).settings.title.value === "Check-in on arrival", "a reworded heading is reported and left as it is");
// Click and collect somewhere else on the page is named (this tool does not rewrite it).
const elsewhere = page();
elsewhere[0].elements.push(v4("x1", "e-paragraph", "paragraph", "Order ahead with Click &amp; Collect."));
const re = applyEdit(elsewhere);
ok(re.problems.length === 1 && /still mentions click and collect/.test(re.problems[0]) && !isApplied(re.data) && findElement(re.data, CARD.heading).settings.title.value === "Check-in", "another mention on the page is reported, so the check stays red until it is gone");
// The card lost its text or its link: reported.
const lost = page();
findElement(lost, "6906b1fd").settings.paragraph.value = "Explore click and collect";
ok(applyEdit(lost).problems.some((p) => /link text is not/.test(p)), "a changed link text is reported");
// The heading moved out of the card, or is gone: nothing is written.
const moved = page();
moved[0].elements.push(findElement(moved, CARD.container).elements.shift());
ok(applyEdit(moved).problems.some((p) => /no longer in card/.test(p)) && findElement(applyEdit(moved).data, CARD.heading).settings.title.value === CARD.from, "a heading that is no longer in the card is left alone");
ok(applyEdit([{ id: "x", elType: "e-flexbox", settings: {}, elements: [] }]).problems.some((p) => /is not on the page/.test(p)), "a page without the heading is reported");
let threw = false;
try {
  applyEdit("nope");
} catch {
  threw = true;
}
ok(threw, "data that is not a list is refused");
// A V3-style plain string title is handled the same way.
const v3 = page();
findElement(v3, CARD.heading).settings.title = CARD.from;
ok(findElement(applyEdit(v3).data, CARD.heading).settings.title === "Check-in", "a plain string title is changed too");

// The served page: its whole source counts (JSON-LD and attributes included), and the card must read as it should.
const html = (heading, extra = "") => `<html><head><script type="application/ld+json">{"@type":"FAQPage","name":"Pubs"${extra}}</script></head><body><a href="${CARD.href}"><h3 class="ph-ind-h3" data-id="${CARD.heading}">${heading}</h3><p>${CARD.text}</p><p>${CARD.link}</p></a></body></html>`;
ok(pageProblems(html("Check-in")).length === 0, "live check: the page with the new heading passes");
ok(pageProblems(html(CARD.from)).length === 2, "live check: the old heading is named and the new one is missing");
ok(pageProblems(html("Check-in", ',"text":"Click \\u0026 Collect"')).length === 1 && pageProblems(html("Check-in", ',"text":"click and collect"')).length === 1, "live check: click and collect inside the JSON-LD fails it");
ok(pageProblems(html("Check-in").replace(CARD.link, "Explore")).some((p) => /link text missing/.test(p)), "live check: the link text must still be there");
ok(publicProblems("## Check-in\nBooked guests check in on arrival.").length === 0 && publicProblems("- Click and collect add-ons").length === 1, "twin check: markdown");
const full = "---\n\nURL: https://personalisationhub.com/industries/fashion/\n\nClick and collect\n\n---\n\nURL: https://personalisationhub.com/industries/hospitality/\n\n# Pubs\n\nBookings.\n\n---\n\nURL: https://personalisationhub.com/industries/telco/\n\nclick and collect\n";
ok(fullSection(full).includes("# Pubs") && publicProblems(fullSection(full)).length === 0 && fullSection("nothing") === "", "/llms-full.txt: only this page's own section is read, so other pages keep click and collect");
ok(llmsLines("- [Pubs](https://personalisationhub.com/industries/hospitality/?format=md): a\n- [Fashion](https://personalisationhub.com/industries/fashion/): click and collect").length === 1, "/llms.txt: only this page's lines are read");

// The copies of the page that come from snippet 10063 (questions, JSON-LD source, markdown twin): none mentions click and collect, and
// the other industries keep theirs.
const faq = snippet("industry-faq.php");
const entry = (src, key) => {
  const at = src.search(new RegExp(`^\\t'${key}'\\s*=>`, "m"));
  if (at < 0) return "";
  const rest = src.slice(at + 1);
  const end = rest.search(/^\t'[a-z0-9-]+'\s*=>/m);
  return end < 0 ? rest : rest.slice(0, end);
};
const hospFaq = entry(faq, "hospitality");
ok(hospFaq.length > 1000 && /pub/i.test(hospFaq), "industry-faq.php has the hospitality entry (questions, definition, how-to)");
ok(!BANNED.test(hospFaq), "industry-faq.php: no hospitality question, answer, definition or step mentions click and collect");
const md = snippet("md.php");
const hospMd = entry(md, "hospitality");
ok(hospMd.includes("# Personalisation Hub for Pubs & Hospitality") && !BANNED.test(hospMd), "md.php: the hospitality markdown twin does not mention click and collect");
ok(BANNED.test(entry(faq, "fashion")) && BANNED.test(entry(faq, "telco")) && BANNED.test(entry(faq, "pharmacy")) && BANNED.test(entry(md, "fashion")), "the other industries keep click and collect where it applies (fashion, telco, pharmacy)");
const llms = snippet("llms.php");
ok(!llms.split("\n").filter((l) => /hospitality/i.test(l)).some((l) => BANNED.test(l)), "llms.php: no hospitality line mentions click and collect");

console.log(fails ? `hospitality-checkin-card: ${fails} of ${count} checks FAILED` : `hospitality-checkin-card: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
