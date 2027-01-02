// Promote › Conversion Funnel › Search & AI visibility, what the page works out for itself (ticket
// fNGyjYNDMveisTEYYA2Z; public/js/visibility-view-core.js): vendor colours and markers, the score,
// the grid's rows, the ranked bars, the last check and the labels at the ends of the lines.
//   cd backlog-tracker/test && node visibility-view-core.test.mjs
import assert from "node:assert/strict";
import * as core from "../public/js/visibility-core.js";
import * as view from "../public/js/visibility-view-core.js";

let n = 0;
const test = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const row = (runDate, questionId, otherVendors, more = {}) => core.normaliseCheck(`${runDate}_${questionId}_${more.surface || "ai"}`, { runDate, surface: "google-ai-overview", questionId, industry: questionId.replace(/-\d+$/, ""), named: false, cited: false, siteRank: null, otherVendors, citedSources: [], ...more });
const q = (id, more = {}) => core.normaliseQuestion(id, { industry: id.replace(/-\d+$/, ""), text: `Question ${id}`, order: Number(id.split("-").pop()), ...more });
const build = (questions, checks) => core.buildVisibility(questions, checks, "").industries;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (h) => rgb(h).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const lum = (h) => { const [r, g, b] = lin(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const lab = (h) => { const [r, g, b] = lin(h); const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
const apart = (a, b) => 100 * Math.hypot(...lab(a).map((x, i) => x - lab(b)[i]));

test("colours: every slot is its own, readable on white, clearly apart, and never the brand teal; the palette grows without repeating", () => {
  const all = Array.from({ length: 80 }, (_, i) => view.slotColour(i));
  assert.equal(new Set(all).size, 80);
  assert.ok(!all.includes(view.PH.colour));
  assert.deepEqual(all.slice(0, view.PALETTE.length), view.PALETTE);
  for (const c of view.PALETTE) assert.ok(1.05 / (lum(c) + 0.05) >= 3, `${c} on white`);
  const first = [view.PH.colour, ...view.PALETTE.slice(0, 8)], whole = [view.PH.colour, ...view.PALETTE];
  const closest = (l) => Math.min(...l.flatMap((a, i) => l.slice(0, i).map((b) => apart(a, b))));
  assert.ok(closest(first) >= 15, `the fixed competitors: ${closest(first)}`);
  assert.ok(closest(whole) >= 7, `the whole palette: ${closest(whole)}`);
  assert.equal(new Set(Array.from({ length: 30 }, (_, i) => view.slotMarker(i))).size, 30, "thirty different markers");
});

test("colours: a fixed slot per fixed competitor; one from the data keeps its slot when later runs add more, and Criteo has none", () => {
  const every = new Set(Object.values(core.GROUP_VENDORS).flatMap((g) => g.competitors));
  assert.deepEqual(new Set([...view.FIXED_SLOTS, ...Object.keys(view.LATER_SLOTS)]), every);
  const one = [row("2026-12-01", "retail-media-1", ["Zeta", "Criteo"]), row("2026-12-01", "retail-digital-signage-1", ["Broadsign", "Yodeck"])];
  const a = view.vendorColours(one), b = view.vendorColours(one.concat([row("2026-12-08", "retail-media-1", ["Alpha", "Kevel"])]));
  assert.deepEqual([a.get("yodeck").slot, a.get("zeta").slot], [8, 9]);
  for (const [k, v] of a) assert.deepEqual(b.get(k), v, k);
  assert.ok(b.get("alpha").slot > 9 && !b.has("criteo"));
  assert.equal(b.get("ph").colour, "#169bc2");
  // Qminder, Qmatic and Waitwhile (VzZ2ZMXR3sqXVW71f6Ic), then Booxi and Verint (Qudini), came after the data had taken slots: they keep later ones, which the data skips.
  const many = Array.from({ length: 9 }, (_, d) => row(`2026-12-${String(d + 10)}`, "retail-media-1", Array.from({ length: 5 }, (_, i) => `Vendor ${d}x${i}`)));
  const c = view.vendorColours(many), slots = [...c.values()].map((v) => v.slot);
  assert.equal(new Set(slots).size, slots.length);
  assert.ok(slots.length > 40);
  assert.deepEqual(["qminder", "qmatic", "waitwhile", "booxi", "qudini"].map((k) => [a.get(k).slot, c.get(k).slot]), [[29, 29], [30, 30], [31, 31], [32, 32], [33, 33]]);
  const queue = [view.PH, ...["qminder", "qmatic", "waitwhile", "booxi", "qudini"].map((k) => c.get(k))].map((x) => x.colour);
  assert.ok(Math.min(...queue.flatMap((x, i) => queue.slice(0, i).map((y) => apart(x, y)))) >= 15);
});

test("a cited website is a vendor's only on an exact name", () => {
  const cites = (d, v) => view.citesVendor({ citedSources: [d] }, v);
  const { broadsign, onq, dynamicyield } = core.VENDORS;
  assert.ok(cites("broadsign.com", broadsign) && cites("docs.broadsign.com", broadsign) && cites("onqdigitalgroup.com.au", onq) && cites("dynamicyield.com", dynamicyield));
  assert.ok(cites("optisigns.com", { key: "optisigns", name: "OptiSigns" }) && cites("mirakl.com", { key: "miraklads", name: "Mirakl Ads" }) && cites("digitalsignage.com", { key: "digitalsignagecom", name: "DigitalSignage.com" }));
  assert.ok(!cites("onq.com", onq), "three letters claim nothing");
  assert.ok(!cites("broadsignage.com", broadsign) && !cites("broadsign.example.com", broadsign) && !cites("", broadsign));
});

test("grid rows: scores from the latest run with an answer, who is winning, losing, trend; unchecked is never zero", () => {
  const ids = [1, 2, 3, 4, 5].map((i) => `retail-media-${i}`);
  const checks = [
    row("2026-12-01", ids[0], ["Broadsign"], { citedSources: ["broadsign.com"] }), row("2026-12-08", ids[0], ["Broadsign"], { citedSources: ["example.com"] }),
    row("2026-12-15", ids[0], [], { surface: "web-search", named: null, cited: null, siteRank: 4 }),
    row("2026-12-08", ids[1], ["Broadsign", "Criteo"], { named: true, cited: false }),
    row("2026-12-08", ids[2], ["Criteo"]),
    row("2026-12-08", ids[3], [], { surface: "web-search", named: null, cited: null, siteRank: "none" }),
  ];
  const ind = build(ids.map((i) => q(i)), checks), rows = view.gridRows(ind), of = (id) => rows.find((r) => r.id === id);
  assert.deepEqual(rows.map((r) => r.id), ids, "losing, checked, search only, never checked");
  const a = of(ids[0]);
  assert.deepEqual(a.scores.broadsign, { named: true, cited: false, score: 1, sources: true });
  assert.deepEqual([a.winner, a.losing, a.trend, a.ph, a.rank, a.lastChecked, a.answerDate], ["Broadsign", true, "Closing", "Not named, not cited", "#4", "2026-12-15", "2026-12-08"]);
  assert.deepEqual([of(ids[1]).winner, of(ids[1]).losing, of(ids[1]).trend], ["Tied: Personalisation Hub and Broadsign", false, ""]);
  assert.deepEqual([of(ids[2]).winner, of(ids[2]).losing, "criteo" in of(ids[2]).scores], ["No one named", false, false], "Criteo never wins");
  assert.deepEqual([of(ids[3]).scores, of(ids[3]).winner, of(ids[3]).ph, of(ids[3]).rank], [null, "Not checked", "Not checked", "Not in top 10"]);
  assert.deepEqual([of(ids[4]).scores, of(ids[4]).winner, of(ids[4]).ph, of(ids[4]).lastChecked], [null, "Not checked", "Not checked", ""]);
  const losing = rows.filter((r) => r.losing).map((r) => r.id);
  assert.deepEqual(losing, ind[0].targetQuestions.map((x) => x.id), "the same questions the summary tool returns");
  assert.ok(!view.gridVendors(ind).some((v) => v.key === "criteo"));
  assert.deepEqual(view.gridVendors(ind).find((v) => v.key === "broadsign").groups, ["retail-media", "retail-digital-signage"]);
});

test("sorting keeps rows with no value last both ways", () => {
  const sort = (desc) => [null, 1, 0, null, 2].sort((a, b) => (desc ? -1 : 1) * view.nullsLast(a, b, null, null, desc));
  assert.deepEqual([sort(false), sort(true)], [[0, 1, 2, null, null], [2, 1, 0, null, null]]);
  assert.deepEqual([view.phSort({ scores: null, siteRank: null }), view.phSort({ scores: null, siteRank: "none" }), view.phSort({ scores: { ph: { score: 1 } }, siteRank: 3 })], [null, 0, 108]);
});

test("the gap's direction", () => {
  assert.deepEqual([[10, 20], [20, 10], [5, 5], [0, 5], [-5, 5], [-9, -5], [-5, -9], [0, -5], [5, null]].map(([a, b]) => view.gapTrend(a, b)),
    ["Closing", "Widening", "No change", "Now level", "Now ahead", "Lead growing", "Lead shrinking", "Now level", ""]);
  assert.deepEqual([view.trendSide(10, 20), view.trendSide(20, 10), view.trendSide(5, 5)], [1, -1, 0]);
});

test("ranked bars: the top five and Personalisation Hub, over the target's runs, best first", () => {
  const names = ["A1", "B1", "C1", "D1", "E1", "F1"];
  const checks = names.map((_, i) => row("2026-12-08", `retail-media-${i + 1}`, names.slice(0, 6 - i), { named: i === 0 }));
  const [g] = build(names.map((_, i) => q(`retail-media-${i + 1}`)), checks);
  const bars = view.rankedBars(g);
  assert.deepEqual(bars.map((b) => `${b.name} ${b.n}/${b.of}`), ["A1 6/6", "B1 5/6", "C1 4/6", "D1 3/6", "E1 2/6", "Personalisation Hub 1/6"]);
  assert.deepEqual(view.rankedBars(build([], [])[0]), []);
});

test("the last check: stale only after more than seven days, a category behind the others, questions never checked", () => {
  const ind = build([q("retail-media-1"), q("retail-media-2"), q("retail-digital-signage-1"), q("retail-media-3", { active: false })], [row("2026-12-15", "retail-media-1", []), row("2026-12-10", "retail-digital-signage-1", [])]);
  const on = (d) => view.checkStatus(ind, d);
  assert.deepEqual([on("2026-12-17").date, on("2026-12-17").days, on("2026-12-17").stale, on("2026-12-17").unchecked, on("2026-12-17").behind.length], ["2026-12-15", 2, false, 1, 0]);
  assert.deepEqual(on("2026-12-22").behind.map((g) => g.slug), ["retail-digital-signage"]);
  assert.equal(on("2026-12-22").stale, false, "seven days is not more than seven");
  assert.deepEqual([on("2026-12-23").stale, on("2026-12-23").days, on("2026-12-23").behind], [true, 8, []]);
  assert.deepEqual([view.checkStatus(build([], []), "2026-12-23").date, view.checkStatus(build([], []), "2026-12-23").stale], ["", false]);
  // A run that reached only another AI engine is a missed week, so it does not clear the warning.
  const gptOnly = build([q("retail-media-1")], [row("2026-12-15", "retail-media-1", []), row("2026-12-23", "retail-media-1", [], { surface: "chatgpt", named: true })]);
  assert.deepEqual([view.checkStatus(gptOnly, "2026-12-23").date, view.checkStatus(gptOnly, "2026-12-23").stale], ["2026-12-15", true]);
  assert.equal(view.todaySydney(new Date("2026-01-04T14:00:00Z")), "2026-01-05");
});

test("line labels never overlap and stay inside the plot; markers on one spot are found", () => {
  const series = [["a", 0], ["b", 0], ["c", 0], ["d", 2], ["e", 100], ["f", null]].map(([key, last]) => ({ key, last }));
  const at = view.endLabels(series, 220, 18), tops = [...at.values()].map((x) => x.top).sort((x, y) => x - y);
  assert.equal(at.size, 5);
  assert.ok(tops.every((y, i) => y >= 0 && y <= 220 && (!i || y - tops[i - 1] >= 18 - 1e-9)), tops.join());
  const same = view.samePoints([{ key: "a", points: [{ date: "x", value: 0 }] }, { key: "b", points: [{ date: "x", value: 0 }, { date: "y", value: null }] }]);
  assert.deepEqual([...same], [["x|0", ["a", "b"]]]);
});

test("another engine's answer never changes a question's score; page 2 is shown and sorts after every top 10 place", () => {
  const id = "retail-media-1", build1 = (more) => view.gridRows(build([q(id)], [row("2026-12-15", id, ["Broadsign"]), ...more]))[0];
  const alone = build1([]), beside = build1([row("2026-12-15", id, ["Engagis"], { surface: "chatgpt", named: true, cited: true })]);
  assert.deepEqual([beside.scores, beside.winner, beside.losing, beside.ph], [alone.scores, "Broadsign", true, alone.ph]);
  assert.equal(beside.latest.length, 2, "its own answer is in the panel");
  const web = build1([row("2026-12-15", id, [], { surface: "web-search", named: null, cited: null, siteRank: 14 })]);
  assert.deepEqual([web.rank, web.siteRank], ["Page 2 (#14)", 14]);
  const order = [1, 10, 11, 14, 20, "none"].map((siteRank) => view.phSort({ scores: null, siteRank }));
  assert.deepEqual(order, order.slice().sort((a, b) => b - a));
  assert.equal(new Set(order).size, order.length);
});

test("Last checked and the count of unchecked questions are Google's: a ChatGPT-only run changes neither, and stays in the panel", () => {
  const ids = ["retail-media-1", "retail-media-2"], qs = ids.map((id) => q(id));
  const google = [row("2026-12-15", ids[0], ["Broadsign"])], gpt = ids.map((id) => row("2026-12-22", id, [], { surface: "chatgpt", named: true }));
  const of = (checks) => { const g = build(qs, checks); return { dates: view.gridRows(g).map((r) => [r.id, r.lastChecked]), unchecked: view.checkStatus(g, "2026-12-22").unchecked }; };
  assert.deepEqual(of(google), { dates: [[ids[0], "2026-12-15"], [ids[1], ""]], unchecked: 1 });
  assert.deepEqual(of(google.concat(gpt)), of(google));
  assert.deepEqual(view.gridRows(build(qs, google.concat(gpt)))[1].latest.map((r) => r.surface), ["chatgpt"]);
});

test("a chart's line is the average of the 7 days up to each run, all answers together; with a run a week it is the runs", () => {
  const weekly = [["2026-12-15", 1, 2], ["2026-12-22", 2, 2]].map(([date, n, of]) => ({ date, n, of }));
  assert.deepEqual(view.averageLine(weekly).map((p) => p.value), [50, 100]);
  const daily = [["2026-12-15", 0, 1], ["2026-12-16", 9, 9], ["2026-12-21", 0, 0], ["2026-12-22", 0, 10]].map(([date, n, of]) => ({ date, n, of }));
  assert.deepEqual(view.averageLine(daily).map((p) => p.value), [0, 90, null, 47.4], "a day with few answers weighs less; the 15th is more than 7 days back");
});
test("engines: a chip for Google and for each with answers; its route in its name; an API engine that fell silent", () => {
  const e = (surface, route, latestRun) => ({ surface, name: surface, route, latestRun });
  const list = [e("google-ai-overview", "site-signed-out", null), e("chatgpt", "api", "2027-01-02"), e("chatgpt", "site-signed-out", "2026-12-27"), e("perplexity", "api", null), e("copilot", null, null)];
  assert.deepEqual(view.engineChoices(list).map(view.engineTitle), ["google-ai-overview", "chatgpt · API", "chatgpt · Site, signed out"]);
  assert.deepEqual(list.map((x) => view.engineSilentSince(x, "2027-01-03")), ["", "2027-01-02", "", "", ""]);
  assert.equal(view.engineSilentSince(list[1], "2027-01-02"), "");
});
console.log(`visibility view: ${n} passed`);
