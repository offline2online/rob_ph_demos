// The Ownership section and the split and queue chips (2WFBsUXFivYcDuOvTRXA):
// the REAL public/js/ownership-view.js, no DOM.   node test/ownership-view.test.mjs
import assert from "node:assert/strict";
import { ownershipRows, ownershipSummary, unownedLine, neededByChipHTML, crossQueueTitle } from "../public/js/ownership-view.js";
import { CODE_OWNERS } from "../public/js/code-owners.js";

const rec = {
  projects: [{ id: "aaa", name: "Alpha" }, { id: "bbb", name: "Beta <b>" }, { id: "ccc", name: "Gamma" }],
  rules: [
    { path: "a/", project: "aaa", shared: [] }, { path: "a/x.js", project: "aaa", shared: ["bbb"] }, { path: "README.md", project: "aaa", shared: ["all"] },
    { path: "b/", project: "bbb", shared: [] }, { path: "c/", project: "ccc", shared: [] }, { path: "old/", project: null, shared: [] },
  ],
};
assert.deepEqual(ownershipRows("aaa", rec).map((r) => [r.path, r.access, r.projects]), [["a/", "Owned", []], ["a/x.js", "Owned, shared", ["Beta <b>"]], ["README.md", "Owned, shared", ["Every project"]]]);
assert.deepEqual(ownershipRows("bbb", rec).map((r) => [r.path, r.access, r.projects]), [["b/", "Owned", []], ["a/x.js", "Shared by its owner", ["Alpha"]], ["README.md", "Shared by its owner", ["Alpha"]]]);
assert.equal(ownershipSummary({ id: "aaa" }, rec), "Shares paths with Beta <b>, and some with every project.");
assert.equal(ownershipSummary({ id: "bbb" }, rec), "Shares paths with Alpha.");
assert.equal(ownershipSummary({ id: "ccc" }, rec), "Shares no paths with another project.");
assert.match(ownershipSummary({ id: "new", repoFolder: "new-app/" }, rec), /this project owns its repo folder, new-app\/\./);
assert.match(ownershipSummary({ id: "general" }, rec), /owns no paths/);
assert.equal(unownedLine(rec), "1 path in the repo has no owner yet.");
assert.equal(unownedLine({ projects: [], rules: [] }), "Every path in the repo has an owner.");

const part = { status: "backlog", requiredByItemIds: ["w1"], splitFrom: { itemId: "w1", title: "Page <i>", projectName: "Alpha" } };
const chip = neededByChipHTML(part, () => null, () => "");
assert.match(chip, /Needed by: <a class="dependency-link" href="#item-w1" data-goto-item="w1">Page &lt;i&gt;<\/a> · Alpha/);
assert.match(neededByChipHTML(part, () => ({ title: "Renamed", projectId: "bbb" }), () => "Beta"), />Renamed<\/a> · Beta/);
assert.equal(neededByChipHTML({ ...part, status: "ready-for-testing" }, () => null, () => ""), "");
assert.equal(neededByChipHTML({ status: "backlog" }, () => null, () => ""), "");
assert.match(crossQueueTitle({ projectName: "Alpha", paths: ["a/x.js"] }, "First"), /^"First" \(Alpha\) was filed first and heads for the same files: a\/x\.js\./);

// Every project in the real record has a section that names only its own side.
for (const p of CODE_OWNERS.projects) assert.ok(ownershipRows(p.id).some((r) => r.access.startsWith("Owned")), p.name);
console.log("ownership view: all assertions passed");
