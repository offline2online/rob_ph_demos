// The bracket around the slices of one complex ticket, and each card's chip
// (Xu0eXkY1Sp4JhyoUiIsl): the REAL public/js/slice-view.js, no browser.
// Run with:  node test/slice-view.test.mjs
import assert from "node:assert/strict";
import { sliceGroupId, slicesOf, sliceTimeText, sliceGroupHeadHTML, sliceChipHTML } from "../public/js/slice-view.js";

const T0 = Date.parse("2026-12-21T00:00:00Z"), iso = (min) => new Date(T0 + min * 60000).toISOString();
const st = (stage, min) => ({ stage, at: iso(min) });
const slice = (n, status, stages) => ({ id: `s${n}`, title: `Part ${n} <b>`, status, createdAt: iso(0), sliceGroup: { id: "s1", title: "Big <i>", slice: n, of: 2, itemIds: ["s1", "s2"] }, stages });
const one = slice(1, "ready-for-testing", [st("backlog", 0), st("starting", 10), st("building", 11), st("testing", 40)]);
const two = slice(2, "ready-for-testing", [st("backlog", 0), st("starting", 10), st("building", 12), st("testing", 48)]);
const now = T0 + 90 * 60000;

assert.equal(sliceGroupId({}), null);
assert.deepEqual(slicesOf("s1", [two, { id: "x" }, one]).map((i) => i.id), ["s1", "s2"]);
assert.equal(sliceTimeText([one, two], now), "38 min");
const running = { ...two, status: "backlog", stages: two.stages.slice(0, 3) };
assert.equal(sliceTimeText([one, running], T0 + 50 * 60000), "40 min so far");
const unsent = [one, two].map((i) => ({ ...i, status: "backlog", stages: [st("backlog", 0)] }));
assert.equal(sliceTimeText(unsent, now), "", "no time before it is sent to build");

const head = sliceGroupHeadHTML([one, two], now);
assert.match(head, /2 slices &middot; Big &lt;i&gt;/);
assert.match(head, /<span class="card-group-count">38 min</);
assert.match(head, /38 min from Ready for Dev to the last slice in Ready for Testing\./);
assert.match(head, /1\. Part 1 &lt;b&gt;: Ready for Testing\n2\. Part 2/);
assert.match(sliceGroupHeadHTML([one, running], now), /data-level="alert">1 h 20 min so far</, "past the 1 hour target");
assert.ok(!sliceGroupHeadHTML(unsent, now).includes("card-group-count"));
assert.match(sliceChipHTML(two), /Slice 2 of 2/);
assert.equal(sliceChipHTML({}), "");
console.log("slice-view: passed");
