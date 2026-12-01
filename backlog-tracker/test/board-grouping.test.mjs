// Personal agent boards (CT40g7qRhbb76jUzhSCh): the Agent Board's Group by —
// Project, Epic or Release — and the per-person default. public/js/board-grouping.js is pure.
//
// Run with:  node test/board-grouping.test.mjs
import assert from "node:assert";
import {
  GROUP_BY_OPTIONS, NO_EPIC, NO_EPIC_LABEL, isEpicKey, isGroupBy, defaultGroupBy, groupByStorageKey,
  readGroupBy, writeGroupBy, epicKeyOf, kanbanKeysToResolve, epicLanes, releaseLanes, laneSelectionByProject,
} from "../public/js/board-grouping.js";

const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

// The three choices, in the order the select shows them.
assert.deepStrictEqual(GROUP_BY_OPTIONS.map((o) => o.key), ["project", "epic", "release"]);
assert.ok(isGroupBy("epic") && !isGroupBy("person"));

// Defaults: an admin starts on Project, everyone else on Epic.
assert.strictEqual(defaultGroupBy("admin"), "project");
assert.strictEqual(defaultGroupBy("editor"), "epic");
assert.strictEqual(defaultGroupBy("viewer"), "epic");

// Remembered per person (key by the signed-in address, lowercased).
const st = memStorage();
assert.strictEqual(groupByStorageKey("Staff@PH.example"), "bt-board-group-by:staff@ph.example");
assert.strictEqual(readGroupBy(st, "staff@ph.example", "editor"), "epic", "nothing stored: the role's default");
assert.strictEqual(writeGroupBy(st, "Staff@ph.example", "release"), true);
assert.strictEqual(readGroupBy(st, "staff@ph.example", "editor"), "release");
assert.strictEqual(readGroupBy(st, "other@ph.example", "admin"), "project", "another person keeps their own");
assert.strictEqual(writeGroupBy(st, "staff@ph.example", "nonsense"), false);
st.setItem(groupByStorageKey("odd@ph.example"), "garbage");
assert.strictEqual(readGroupBy(st, "odd@ph.example", "editor"), "epic", "a bad stored value falls back");
const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
assert.strictEqual(readGroupBy(throwing, "x@ph.example", "admin"), "project");
assert.strictEqual(writeGroupBy(throwing, "x@ph.example", "epic"), false);
assert.strictEqual(readGroupBy(null, "x@ph.example", "editor"), "epic");
// Agent console set-up (Iy12WbNxNIyVT1wsXfrg): the Group by it chose
// (consoleUsers.agentConsole.groupBy) is used until the person picks one here.
assert.strictEqual(readGroupBy(null, "x@ph.example", "admin", "epic"), "epic", "set-up's choice over the role default");
assert.strictEqual(readGroupBy(st, "staff@ph.example", "editor", "epic"), "release", "a choice in this browser still wins");
assert.strictEqual(readGroupBy(st, "new@ph.example", "admin", "nonsense"), "project", "a bad preference falls back");

assert.ok(isEpicKey("PH-12") && !isEpicKey("ph-12") && !isEpicKey("PH12") && !isEpicKey(null));

// Which epic a ticket is in: its own epicKey, else the epic above its Kanban ticket.
const epics = new Map([
  ["PH-1", { key: "PH-1", type: "epic", title: "Checkout", status: "in-progress", project: "p1", rank: 2 }],
  ["PH-2", { key: "PH-2", type: "epic", title: "Onboarding", status: "backlog", project: "p1", rank: 1 }],
  ["PH-3", { key: "PH-3", type: "epic", title: "Finished", status: "done", project: "p1", rank: 0 }],
  ["PH-4", { key: "PH-4", type: "epic", title: "Other team", status: "backlog", project: "p9", rank: 3 }],
]);
const cards = new Map([
  ["PH-10", { key: "PH-10", type: "task", epic: "PH-11" }],
  ["PH-11", { key: "PH-11", type: "task", epic: "PH-1" }],
]);
assert.strictEqual(epicKeyOf({ epicKey: "PH-2", kanbanKey: "PH-10" }, epics, cards), "PH-2", "its own epicKey wins");
assert.strictEqual(epicKeyOf({ kanbanKey: "PH-10" }, epics, cards), "PH-1", "walks up through parent tickets");
assert.strictEqual(epicKeyOf({ kanbanKey: "PH-1" }, epics, cards), "PH-1", "sent from the epic itself");
assert.strictEqual(epicKeyOf({ kanbanKey: "PH-77" }, epics, cards), NO_EPIC, "an unknown card: no epic (yet)");
assert.strictEqual(epicKeyOf({}, epics, cards), NO_EPIC);
assert.deepStrictEqual(kanbanKeysToResolve([{ kanbanKey: "PH-77" }, { kanbanKey: "PH-10" }, { epicKey: "PH-1", kanbanKey: "PH-88" }], epics, cards), ["PH-77"]);
const loop = new Map([["PH-20", { type: "task", epic: "PH-21" }], ["PH-21", { type: "task", epic: "PH-20" }]]);
assert.strictEqual(epicKeyOf({ kanbanKey: "PH-20" }, epics, loop), NO_EPIC, "a loop ends");

// The Epic view's lanes: rank order, open epics of my projects even when empty, "No epic" last.
const items = [
  { id: "a", projectId: "p1", status: "backlog", epicKey: "PH-1" },
  { id: "b", projectId: "p2", status: "ready-for-testing", kanbanKey: "PH-10" },
  { id: "c", projectId: "p1", status: "backlog" },
  { id: "d", projectId: "p2", status: "backlog", epicKey: "PH-3" },
];
const lanes = epicLanes(items, epics, { cards, visibleProjectIds: ["p1", "p2"] });
assert.deepStrictEqual(lanes.map((l) => l.key), ["PH-3", "PH-2", "PH-1", NO_EPIC], "a done epic with tickets keeps its lane; PH-4 (another project) has none");
assert.deepStrictEqual(lanes.find((l) => l.key === "PH-1").items.map((i) => i.id), ["a", "b"], "a lane mixes projects");
assert.deepStrictEqual(lanes.find((l) => l.key === "PH-2").items, [], "an open epic in my project gets an empty lane");
assert.strictEqual(lanes.at(-1).title, NO_EPIC_LABEL);
assert.deepStrictEqual(epicLanes([], new Map()).map((l) => l.key), [NO_EPIC], "nothing at all: one No epic lane to raise a ticket from");
assert.deepStrictEqual(epicLanes([items[0]], epics, { visibleProjectIds: ["p2"] }).map((l) => l.key), ["PH-1"], "no No epic lane when it would be empty");

// The Release view: release order, "No release" last.
const releases = [{ id: "r2", name: "Release 2", order: 2 }, { id: "r1", name: "Release 1", order: 1 }];
const rl = releaseLanes([{ id: "p1", releaseId: "r2" }, { id: "p2" }, { id: "p3", releaseId: "r1" }, { id: "p4", releaseId: "gone" }], releases);
assert.deepStrictEqual(rl.map((l) => l.id), ["r1", "r2", ""]);
assert.deepStrictEqual(rl.at(-1).projects.map((p) => p.id), ["p2", "p4"], "an unknown release counts as none");

// A lane's Ready for Dev: the lane's ticked Backlog tickets, per project.
const sel = { p1: new Set(["a", "c", "zz"]), p2: new Set(["b"]) };
const byProject = laneSelectionByProject(items, (pid, id) => !!(sel[pid] && sel[pid].has(id)));
assert.deepStrictEqual([...byProject.entries()], [["p1", ["a", "c"]]], "only Backlog tickets in this lane");

console.log("board-grouping: ok");
