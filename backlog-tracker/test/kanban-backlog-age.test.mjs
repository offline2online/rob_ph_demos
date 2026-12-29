// Backlog age for the Dashboard's Staff Kanban summary (KB-DASH-1, cqp6ZaumvREFVwBe88rf).
import assert from "node:assert";
import { backlogAge, backlogAgeHTML, fmtAverageAge, fmtItemAge, UNASSIGNED } from "../public/js/kanban/kanban-backlog-age.js";

const NOW = Date.parse("2026-12-30T10:00:00Z"), DAY = 86400000;
const ago = (d, extra = 0) => new Date(NOW - d * DAY - extra).toISOString();
const names = { "ana@ph.example": "Ana Lopes", "ben@ph.example": "Ben <Okafor>", "cy@ph.example": "Cy Tan" };
const nameOf = (e) => names[e] || e;
const T = (key, d, more = {}) => ({ key, title: `Title ${key}`, status: "backlog", assignee: "ana@ph.example", createdAt: ago(d), ...more });
const tasks = [
  T("PH-1", 8), T("PH-2", 6), T("PH-3", 7, { assignee: "Ben@PH.example" }),
  T("PH-4", 20, { assignee: "", flagged: true, needsMoreWork: { reason: "Say <which> menu", by: "x", at: "" } }),
  T("PH-5", 90, { type: "epic" }), T("PH-6", 90, { project: "gone" }), T("PH-7", 90, { status: "in-progress" }), T("PH-8", 90, { status: "done" }),
];
const open = [...tasks, { key: "PH-9", status: "in-progress", assignee: "cy@ph.example" }];
const opts = { open, archived: new Set(["gone"]), now: NOW, nameOf };
const days = (ms) => (ms == null ? null : ms / DAY);

{ // Everyone: epics, archived projects and other columns are left out.
  const k = backlogAge(tasks, opts);
  assert.strictEqual(k.total, 4);
  assert.strictEqual(days(k.avgMs), (8 + 6 + 7 + 20) / 4);
  assert.deepStrictEqual(k.people.map((p) => [p.name, p.total, days(p.avgMs), p.old.length]), [["Unassigned", 1, 20, 1], ["Ana Lopes", 2, 7, 1], ["Ben <Okafor>", 1, 7, 0], ["Cy Tan", 0, null, 0]]);
  assert.deepStrictEqual(k.old.map((i) => i.key), ["PH-4", "PH-1"], "8 days is flagged, 6 and exactly 7 are not; oldest first");
  const html = backlogAgeHTML(k);
  assert.ok(html.includes('data-person="cy@ph.example"><th scope="row">Cy Tan</th><td>0</td><td>—</td>'), "no average, not 0 days");
  assert.ok(!/estimate|stuck/i.test(html));
  assert.ok(html.includes("Ben &lt;Okafor&gt;") && html.includes("Say &lt;which&gt; menu") && html.includes("Flagged"), "escaped, with why it waits");
}
{ // The boundary: just past 7 days is over it.
  assert.strictEqual(backlogAge([T("A", 7)], opts).old.length, 0);
  assert.strictEqual(backlogAge([T("A", 7, {}), T("B", 0, { createdAt: ago(7, 1) })], opts).old.length, 1);
}
{ // One person, whichever case their address is in; then nobody picked again.
  const k = backlogAge(tasks, { ...opts, person: "ANA@ph.example" });
  assert.deepStrictEqual([k.total, days(k.avgMs), k.people.map((p) => p.name), k.old.map((i) => i.key)], [2, 7, ["Ana Lopes"], ["PH-1"]]);
  assert.strictEqual(k.choices.length, 4, "the filter still offers everyone");
  assert.ok(backlogAgeHTML(k).includes('value="ana@ph.example" selected'));
  assert.deepStrictEqual(backlogAge(tasks, { ...opts, person: UNASSIGNED }).old.map((i) => i.key), ["PH-4"]);
  assert.strictEqual(backlogAge(tasks, { ...opts, person: "" }).total, 4);
}
{ // Somebody with nothing in Backlog, and somebody who holds nothing any more.
  for (const [person, name] of [["cy@ph.example", "Cy Tan"], ["left@ph.example", "left@ph.example"]]) {
    const html = backlogAgeHTML(backlogAge(tasks, { ...opts, person }));
    assert.ok(html.includes(`${name} has nothing in Backlog.`) && html.includes("—") && !html.includes('data-sec="old"') && html.includes(`value="${person}" selected`), html);
  }
}
{ // An empty backlog: an empty state, no list, no table.
  for (const list of [[], null]) {
    const k = backlogAge(list, { now: NOW });
    assert.strictEqual(k.avgMs, null);
    const html = backlogAgeHTML(k);
    assert.ok(html.includes("Nothing in Backlog.") && !html.includes("<table") && !html.includes('data-sec="old"') && !/NaN|undefined/.test(html), html);
  }
}
{ // Dates: a Firestore timestamp, none at all, one from a clock ahead of ours.
  const k = backlogAge([T("A", 0, { createdAt: { toMillis: () => NOW - 4 * DAY } }), T("B", 0, { createdAt: undefined }), T("C", -1)], opts);
  assert.deepStrictEqual([k.total, days(k.avgMs)], [3, 2], "an undated ticket is counted but has no age; a future one is 0");
  assert.strictEqual(k.old.length, 0);
}
assert.deepStrictEqual([null, 0.5 * DAY, DAY, 5.34 * DAY].map(fmtAverageAge), ["—", "Under 1 day", "1 day", "5.3 days"]);
assert.deepStrictEqual([null, 0.5 * DAY, 1.9 * DAY, 8.2 * DAY].map(fmtItemAge), ["—", "Under 1 day", "1 day", "8 days"]);
console.log("kanban backlog age: ok");
