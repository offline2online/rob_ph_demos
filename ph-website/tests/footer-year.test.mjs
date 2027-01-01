// node ph-website/tests/footer-year.test.mjs : the footer's copyright year (ticket N315mVdxxs0yjavyQsb4; ph-website/tools/footer-year.mjs).
// Pure functions on a fixture shaped like the live footer 9485 on 1 Jan 2027, no network.
import { LINE_ID, BEFORE, applyEdits, isApplied, yearTag, siteYear, shownYears } from "../tools/footer-year.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};
const fixture = (paragraph = { $$type: "escaped-html", value: "© Personalisation Hub 2026" }) => [
  { id: "a1", elType: "e-div-block", settings: {}, elements: [
    { id: "a2", elType: "widget", widgetType: "e-paragraph", settings: { paragraph: { $$type: "escaped-html", value: "Founded in 2018" } }, elements: [] },
    { id: LINE_ID, elType: "widget", widgetType: "e-paragraph", settings: { classes: { $$type: "classes", value: ["e-100edba-7d9e"] }, paragraph }, styles: { x: 1 }, elements: [] },
  ] },
];

const before = fixture();
const frozen = JSON.stringify(before);
const r = applyEdits(before);
ok(JSON.stringify(before) === frozen, "the data given is not changed");
ok(r.changes.length === 1 && !r.problems.length, "one change, no problem");
ok(!isApplied(before) && isApplied(r.data), "isApplied(): not before, yes after");
ok(JSON.stringify(r.data) === JSON.stringify(fixture(yearTag())), "only the copyright line's text changes: classes, styles and every other element stay");
ok(!/20\d\d/.test(JSON.stringify(yearTag())), "no year is stored, so none can go out of date");
ok(yearTag().value.settings.before.value === "© Personalisation Hub ", "the fixed words are the line's own, with the space before the year");

const again = applyEdits(r.data);
ok(!again.changes.length && !again.problems.length && JSON.stringify(again.data) === JSON.stringify(r.data), "applying twice changes nothing more");
ok(applyEdits(fixture({ $$type: "escaped-html", value: BEFORE + "2027" })).changes.length === 1, "a year someone typed in by hand is bound too");
for (const [what, data] of [["reworded", fixture({ $$type: "escaped-html", value: "© PH Pty Ltd 2026" })], ["bound to another tag", fixture({ $$type: "dynamic", value: { name: "site-title", settings: {} } })], ["gone", []]]) {
  const x = applyEdits(data);
  ok(x.problems.length === 1 && !x.changes.length && JSON.stringify(x.data) === JSON.stringify(data), `a line that is ${what} is left alone and reported`);
}

ok(siteYear(new Date("2027-12-31T12:59:59Z")) === "2027" && siteYear(new Date("2027-12-31T13:00:00Z")) === "2028", "the year turns at midnight in Sydney");
const html = (t) => `<p class="e-paragraph-base" data-e-type="widget" data-id="${LINE_ID}">${t}</p>`;
ok(shownYears(`<p>© Personalisation Hub 2026</p>${html("© Personalisation Hub 2027")}`).join() === "2027", "the public check reads the footer's own line only");
ok(!shownYears(html("© Personalisation Hub ")).length && !shownYears("").length, "a line with no year, or no line, is no year");

console.log(`footer-year: ${count - fails} of ${count} checks passed`);
process.exit(fails ? 1 : 0);
