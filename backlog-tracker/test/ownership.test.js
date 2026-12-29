// Who owns which path, and what follows from it (2WFBsUXFivYcDuOvTRXA):
// .github/CODEOWNERS and the files generated from it, the paths a ticket is
// likely to touch, the split by owner and the queue at intake (the trigger and
// create_backlog_item, twice and at once), and a click that meets that queue.
// The REAL modules against mcp-stubs.js' in-memory Firestore; no network. What
// follows from a record is tested on a fixture record; of the real file only what
// holds after any release: it can be read, and the generated copies match it.
//   node test/ownership.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const env = require("./mcp-stubs").install();
const fixture = require("./code-owners-fixture"); // before ownership.js
const o = require("../functions/ownership");
const lib = require("../scripts/code-owners-lib");
const order = require("../functions/build-order");
const intake = require("../functions/intake");
const { needsShortening } = require("../functions/ticket-context");
const { FieldValue } = require("firebase-admin/firestore");

let passed = 0;
const failures = [];
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const ROOT = path.join(__dirname, "..", "..");
const { BT, SK, PH, DSP } = fixture.ID;
const PROJECTS = [
  { id: BT, name: "Backlog Tracker & FAQs" }, { id: SK, name: "Staff Kanban", repoFolder: "kanban-staff-board" },
  { id: PH, name: "PH Website", repoFolder: "ph-website" }, { id: DSP, name: "Display Types & DSP Integration", repoFolder: "dsp-integration" }, { id: "general", name: "General" },
];
const project = (id) => PROJECTS.find((p) => p.id === id);
const TRIAGE = "backlog-tracker/functions/triage.js"; // the console's alone
const FILES = [TRIAGE, "backlog-tracker/functions/index.js", "backlog-tracker/public/js/app.js", "dsp-integration/apps/admin/src/app.js", "ph-website/pages/home.html", "backlog-tracker/README.md", "ph-website/README.md", "CLAUDE.md"];

// ── 1. The record ─────────────────────────────────────────────────────────
const OWNERS = fs.readFileSync(path.join(ROOT, ".github/CODEOWNERS"), "utf8");

test("the real file can be read, and names an owner's project for every path it assigns", () => {
  const record = lib.parseCodeOwners(OWNERS);
  assert.ok(record.projects.length && record.rules.length);
  assert.deepStrictEqual(record.rules.filter((r) => r.project && !record.projects.some((p) => p.id === r.project)), []);
});

test("the generated files are exactly what the code owners file gives", () => {
  for (const [p, content] of Object.entries(lib.generatedFiles(OWNERS))) {
    assert.strictEqual(fs.readFileSync(path.join(ROOT, p), "utf8"), content, `${p} is out of step: run node backlog-tracker/scripts/gen-code-owners.js`);
  }
});

test("the browser's copy, the page and the Documentation page say the same as the file", async () => {
  const { CODE_OWNERS } = await import("../public/js/code-owners.js");
  const record = lib.parseCodeOwners(OWNERS);
  assert.deepStrictEqual({ projects: CODE_OWNERS.projects, rules: CODE_OWNERS.rules }, record);
  const { ownershipRows } = await import("../public/js/ownership-view.js");
  const md = lib.ownershipMarkdown(record), html = lib.ownershipHtml(record);
  for (const p of record.projects) {
    const v = lib.projectView(record, p.id);
    const own = [...v.owns, ...v.shares].map((r) => r.path);
    assert.deepStrictEqual(ownershipRows(p.id).filter((r) => r.access.startsWith("Owned")).map((r) => r.path), own, p.name);
    const section = md.split(`\n## ${p.name}\n`)[1].split("\n## ")[0];
    for (const x of own) { assert.ok(section.includes(`\`${x}\``), `${x} in OWNERSHIP.md`); assert.ok(html.includes(`<code>${x}</code>`), `${x} on the Documentation page`); }
  }
});

test("the page is mirrored to the project's documents by board-docs.json", () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "backlog-tracker/board-docs.json"), "utf8")).mirrors.filter((x) => x.path === "backlog-tracker/OWNERSHIP.md");
  assert.strictEqual(m.length, 1);
});

test("a file that cannot be read says what is wrong, line by line", () => {
  const bad = (text, re) => assert.throws(() => lib.parseCodeOwners(text), re);
  bad("a/ @x # project: aaa A", /line 1: "a\/": a path starts with \//);
  bad("/a/ @x", /needs "# project/);
  bad("/a/ # project: aaa A", /needs a GitHub handle/);
  bad("/a/**/b @x # project: aaa A", /only a folder/);
  bad("/a/b.js @x # project: aaa A\n/a/ @x # project: bbb B", /line 2: \/a\/ comes after \/a\/b\.js/);
  bad("/a/ @x # project: aaa A\n/a/ @x # project: aaa A", /listed twice/);
  bad("/a/ @x # project: aaa A; shared: zzz", /shared with zzz, which owns nothing/);
  bad("/a/ @x # unowned", /unowned path has no handle/);
  assert.deepStrictEqual(lib.parseCodeOwners("# c\n\n/a/ @x # project: aaa A\n/b.html # unowned\n").rules, [{ path: "a/", project: "aaa", shared: [] }, { path: "b.html", project: null, shared: [] }]);
});

test("one owner per path, the most specific line wins, and shared paths are nobody's trespass", () => {
  const owner = (p) => { const x = o.ownerOf(p, PROJECTS); return x && x.id; };
  assert.strictEqual(owner(TRIAGE), BT);
  assert.strictEqual(owner("backlog-tracker/functions/kanban-core.js"), SK);
  assert.strictEqual(owner("backlog-tracker/test/ph-website.test.js"), PH);
  assert.strictEqual(owner(".github/workflows/dsp-board.yml"), DSP);
  assert.strictEqual(owner("hello.html"), null);
  const stray = (paths, id, opts) => o.strayPaths(paths, project(id), PROJECTS, opts);
  assert.deepStrictEqual(stray(["ph-website/a.html", TRIAGE, "CLAUDE.md", "backlog-tracker/public/js/app.js", o.VERSION_JS, "hello.html"], PH).stray, [{ projectId: BT, projectName: "Backlog Tracker & FAQs", paths: [TRIAGE] }]);
  // Tests alone are allowed; beside the owner's code they go with it.
  assert.deepStrictEqual(stray(["backlog-tracker/test/triage.test.js"], PH), { stray: [], tests: [{ projectId: BT, projectName: "Backlog Tracker & FAQs", paths: ["backlog-tracker/test/triage.test.js"] }] });
  assert.deepStrictEqual(stray(["backlog-tracker/test/triage.test.js", TRIAGE], PH).stray[0].paths, [TRIAGE, "backlog-tracker/test/triage.test.js"]);
  assert.deepStrictEqual(stray([TRIAGE], PH, { mates: [BT] }).stray, [], "projects on one train do not trespass on each other");
  assert.deepStrictEqual(stray([TRIAGE], "general").stray, [], "a project that owns nothing has no outside");
});

test("what goes on projects/{id}.ownedPaths fits the rules' cap and still finds the owner", () => {
  for (const p of o.RECORD.projects) assert.ok(o.ownedPathsForBoard(p.id).length, p.name);
  const many = Array.from({ length: 40 }, (_, i) => ({ path: `f${i}.txt`, project: "aaa", shared: [] }));
  assert.strictEqual(o.ownedPathsForBoard("aaa", many).length, o.OWNED_PATHS_MAX);
  assert.ok(!o.ownedPathsForBoard(BT).includes("backlog-tracker/README.md"), "inside backlog-tracker/ already");
});

// ── 2. The paths a ticket is likely to touch ──────────────────────────────
const predict = (outcome, id = PH, title = "A ticket") => o.predictPaths({ title, desc: outcome }, { files: FILES, project: project(id), projects: PROJECTS });

test("prediction: paths, partial paths and bare file names; never a folder name alone, a link or an aside", () => {
  assert.deepStrictEqual(predict(`Change ${TRIAGE}, then ph-website/pages/home.html.`), [TRIAGE, "ph-website/pages/home.html"]);
  assert.deepStrictEqual(predict("Change functions/triage.js and `triage.js`"), [TRIAGE]);
  assert.deepStrictEqual(predict("Update CLAUDE.md"), ["CLAUDE.md"]);
  assert.deepStrictEqual(predict("A new file backlog-tracker/functions/brand-new.js"), ["backlog-tracker/functions/brand-new.js"]);
  assert.deepStrictEqual(predict("Under backlog-tracker/public/js/kanban/ somewhere"), ["backlog-tracker/public/js/kanban/"]);
  // Two app.js: the ticket's own project's, else no guess.
  assert.deepStrictEqual(predict("Fix app.js", BT), ["backlog-tracker/public/js/app.js"]);
  assert.deepStrictEqual(predict("Fix app.js", PH), []);
  assert.deepStrictEqual(predict("The backlog-tracker/ project should and/or could be faster on personalisationhub.com"), []);
  assert.deepStrictEqual(predict(`See https://github.com/x/y/blob/main/${TRIAGE}`), []);
  assert.deepStrictEqual(predict(`Make the page faster.\nRelated: ${TRIAGE}\nTest steps: open ${TRIAGE}\nSpec reference: triage.js`), []);
  assert.deepStrictEqual(o.predictPaths({ title: "x", desc: `## Outcome\nMake it faster please now\n\n## Test steps\nRun ${TRIAGE}\n\n## Spec reference\n${TRIAGE}` }, { files: FILES }), [], "only the title and the Outcome say what changes");
});

test("a bare README.md is the ticket's own project's, unless the text says the root one", () => {
  const files = [...FILES, "README.md", "dsp-integration/deploy/README.md"], rules = [...o.RECORD.rules, { path: "README.md", project: BT, shared: ["all"] }];
  const said = (outcome, id) => o.predictPaths({ title: "A ticket", desc: outcome }, { files, rules, project: project(id), projects: PROJECTS });
  assert.deepStrictEqual(said("Update README.md", PH), ["ph-website/README.md"], "its folder's");
  assert.deepStrictEqual(said("Update README.md", BT), ["backlog-tracker/README.md"], "no folder on the project: the only one it owns below the root");
  assert.deepStrictEqual([said("Update README.md", SK), said("Update README.md", "general")], [["README.md"], ["README.md"]], "none of its own");
  for (const t of ["Update the root README.md", "Update the repo's `README.md`", "Update the top-level README.md", "Update README.md in the repo root", "Update README.md at the root"]) assert.deepStrictEqual(said(t, PH), ["README.md"], t);
  assert.deepStrictEqual(said("Update README.md, then the repository README.md", PH), ["ph-website/README.md", "README.md"]);
  assert.deepStrictEqual(said("Update ph-website/README.md and CLAUDE.md", DSP), ["ph-website/README.md", "CLAUDE.md"]);
  // So two projects' tickets that each say it do not queue behind each other.
  const ticket = (id, projectId, n) => ({ id, projectId, status: "backlog", title: id, desc: "Update README.md", createdAt: new Date(n) });
  assert.strictEqual(o.crossProjectQueue({ ...ticket("b", PH, 2), paths: said("Update README.md", PH) }, [ticket("a", BT, 1)], { projects: PROJECTS, files, rules }), null);
});

test("a path the text says to leave alone, or only points at, is not one the ticket changes", () => {
  const HOME = "ph-website/pages/home.html", GUIDE = "docs/CONTRIBUTING-docs.md";
  const none = (t) => assert.deepStrictEqual(predict(t), [], t);
  const only = (t, ...paths) => assert.deepStrictEqual(predict(t), paths, t);
  // The two sentences the review found split.
  none(`Do not change ${TRIAGE}; only restyle the home page heading`);
  none(`Align with ${GUIDE} when the home page is written`);
  none(`See ${TRIAGE} for the shape of the result.`);
  none(`We don't touch anything in \`${TRIAGE}\`.`);
  none(`The layout is as described in ${GUIDE}`);
  only(`Do not change ${TRIAGE}, ${GUIDE} or index.js. Restyle ${HOME}.`, HOME);
  only(`Do not change ${TRIAGE} and restyle ${HOME}`, HOME);
  only(`Restyle ${HOME} without changing ${TRIAGE}`, HOME);
  only(`Align ${HOME} with ${GUIDE}`, HOME);
  // Ruled out as a whole, so naming it elsewhere asks for nothing either.
  none(`The page shows a field from ${TRIAGE}. This ticket must not change ${TRIAGE}.`);
  // Still a change: one part of the file is ruled out, an exception, or a bug report.
  only(`Do not change the layout in ${TRIAGE}; add a field to ${TRIAGE}`, TRIAGE);
  only(`Do not change ${TRIAGE} except for the new field`, TRIAGE);
  only(`The totals do not change in ${TRIAGE} after a save`, TRIAGE);
  only(`Staff see the wrong result from ${TRIAGE}`, TRIAGE);
  // The second review's: a link ends its sentence, so "See" stops there.
  only(`See https://example.com/spec/page. Change ${TRIAGE}.`, TRIAGE);
  only(`See https://example.com/spec/a.html, then change ${TRIAGE}`, TRIAGE);
  none(`See https://example.com/spec/page or ${TRIAGE} for the shape of the result.`);
  // "Leave X as it is" and "X stays as it is" rule X out like "Do not change X".
  none(`Leave ${TRIAGE} as it is; only restyle the home page heading`);
  none(`\`${TRIAGE}\` stays as it is. The home page gets a new heading.`);
  only(`Leave ${TRIAGE} and ${GUIDE} as they are. Restyle ${HOME}.`, HOME);
  only(`${TRIAGE} stays as it is and ${HOME} gets the field`, HOME);
  none(`The page shows a field from ${TRIAGE}. ${TRIAGE} stays as it is.`);
  only(`Leave ${TRIAGE} as it is except for the new field`, TRIAGE);
  only(`Leave the layout in ${TRIAGE} as it is; add a field to ${TRIAGE}`, TRIAGE);
  only(`Staff leave ${TRIAGE} open and it breaks`, TRIAGE);
  only(`Leave a comment in ${TRIAGE} as it is needed there`, TRIAGE);
  // A link that ends its line, or its bullet, ends the sentence as well.
  only(`See https://example.com/spec/page\nChange ${TRIAGE}.`, TRIAGE);
  only(`- See https://example.com/spec/page\n- Change ${TRIAGE}`, TRIAGE);
  // "X stays as it is" only where X starts the clause, and not with an exception.
  only(`The header in ${TRIAGE} stays as it is, but add a field to ${TRIAGE}`, TRIAGE);
  only(`If ${TRIAGE} stays as it is, the totals are wrong. Fix ${TRIAGE}`, TRIAGE);
  only(`${TRIAGE} stays as it is until the field is added to ${TRIAGE}`, TRIAGE);
  // A file name with two dots is one word, wherever the sentence starts.
  const TEST = "backlog-tracker/test/triage.test.js";
  only(`If ${TEST} stays as it is, the suite fails. Fix ${HOME}`, TEST, HOME);
  only(`The header in ${TEST} stays as it is, but add a case to ${TEST}`, TEST);
  none(`${TEST} stays as it is. The home page gets a new heading.`);
  // A list before it is ruled out as a whole.
  only(`${TRIAGE} and ${GUIDE} stay as they are. Restyle ${HOME}.`, HOME);
  only(`${TRIAGE}, ${GUIDE} stay as they are; restyle ${HOME}`, HOME);
  only(`${TRIAGE}, ${GUIDE} and ${TEST} stay as they are. Restyle ${HOME}.`, HOME);
  only(`The header in ${TRIAGE} and ${TEST} stay as they are, but ${TRIAGE} gets a field`, TRIAGE, TEST);
});

// ── 3. Intake ─────────────────────────────────────────────────────────────
const items = () => env.store.col("backlogItems");
function board(tickets = {}) {
  items().clear(); env.store.col("projects").clear();
  for (const { id, ...p } of PROJECTS) env.store.col("projects").set(id, p);
  env.store.col("systemStatus").set("ownership", { files: FILES.join("\n") });
  for (const [id, x] of Object.entries(tickets)) items().set(id, { status: "backlog", type: "feature", category: "PH Website", createdAt: new Date(1000), ...x, desc: intake.applyIntake(x.desc).desc });
}
const run = (itemId) => o.runOwnershipIntake({ db: env.db, FieldValue, itemId, files: FILES });
const partOf = (parent, owner = BT) => o.partId(parent, owner);

test("a ticket that needs another project's file is split at creation, the dependency on both", async () => {
  board({ w1: { projectId: PH, title: "Home page shows triage", ownerEmail: "a@example.com", priority: "high", desc: `Show the result on ph-website/pages/home.html, which needs a new field from ${TRIAGE}.` } });
  const out = await run("w1");
  const id = partOf("w1");
  assert.deepStrictEqual(out.split.map((s) => [s.itemId, s.projectId, s.paths]), [[id, BT, [TRIAGE]]]);
  const parent = items().get("w1"), part = items().get(id);
  assert.deepStrictEqual(parent.dependsOnItemIds, [id]);
  assert.ok(!parent.blocked, "held by the click, not flagged as a question");
  assert.match(parent.desc, new RegExp(`## Dependencies\\n- Builds after ${id} "Home page shows triage \\(Backlog Tracker & FAQs part\\)" \\(Backlog Tracker & FAQs\\), which changes ${TRIAGE}`));
  assert.match(parent.desc, /Show the result on ph-website\/pages\/home\.html/, "the person's text stays");
  assert.deepStrictEqual(parent.ownershipCheck.paths, ["ph-website/pages/home.html"]);
  assert.strictEqual(part.projectId, BT);
  assert.strictEqual(part.status, "backlog");
  assert.deepStrictEqual(part.requiredByItemIds, ["w1"]);
  assert.strictEqual(part.splitFrom.projectName, "PH Website");
  assert.strictEqual(part.ownerEmail, "a@example.com", "fires under the same person's Routine");
  assert.strictEqual(part.priority, "high");
  assert.match(part.desc, /## Outcome\nThe Backlog Tracker & FAQs part of "Home page shows triage", a PH Website ticket\./);
  assert.ok(part.desc.includes(`- ${TRIAGE}`));
  assert.strictEqual(intake.applyIntake(part.desc).blocked, null, "buildable as it is");
  assert.strictEqual(intake.applyIntake(part.desc).desc, part.desc, "already structured");
  assert.strictEqual(intake.applyIntake(parent.desc).desc, parent.desc);
  // The dependency intake reads the id back, so an edited list repairs itself; the part names no id, so there is no loop.
  assert.deepStrictEqual(order.findDependencyReferences(parent.desc, []).ids, [id]);
  assert.deepStrictEqual(order.findDependencyReferences(part.desc, []).ids, []);
  assert.ok(order.looksLikeItemId(id));
  // A click on the original holds it for the part.
  const plan = order.planBuildOrder([{ id: "w1", ...parent }], { depsById: { [id]: { id, ...part } } });
  assert.deepStrictEqual([plan.fire.length, plan.held[0].waitingFor[0].id], [0, id]);
  for (const n of [...parent.notes, ...part.notes]) assert.ok(!needsShortening(n) && n.text.length <= 160 && n.text.split("\n").length === 2, n.text);
});

test("running it again, or twice at once, files nothing more; an edit adds only what is new", async () => {
  board({ w1: { projectId: PH, title: "T", desc: `Needs a new field from ${TRIAGE} for the page.` } });
  await Promise.all([run("w1"), run("w1")]);
  assert.strictEqual(await run("w1"), null);
  assert.strictEqual(items().size, 2);
  assert.strictEqual(items().get("w1").notes.length, 1);
  assert.strictEqual(await run(partOf("w1")), null, "the part is not split again");
  // The build session filling in the other sections is not a new check.
  items().get("w1").desc = items().get("w1").desc.replace(/## Test steps\n.*/, `## Test steps\n1. Open dsp-integration/apps/admin/src/app.js`);
  assert.strictEqual(await run("w1"), null);
  // The outcome now needs a third project: one more part, the first one kept.
  items().get("w1").desc = items().get("w1").desc.replace("for the page.", "for the page and dsp-integration/apps/admin/src/app.js.");
  const out = await run("w1");
  assert.deepStrictEqual(out.split.map((s) => s.projectId), [BT, DSP]);
  assert.deepStrictEqual(items().get("w1").dependsOnItemIds, [partOf("w1"), partOf("w1", DSP)]);
  assert.strictEqual(items().size, 3);
});

test("left alone: shared files, its own files, no files named, a ticket already building, a weekly run", async () => {
  board({
    a: { projectId: PH, title: "T", desc: "Change backlog-tracker/public/js/app.js and CLAUDE.md for the page" },
    b: { projectId: BT, title: "T", desc: `Change ${TRIAGE} so that it is quicker` },
    c: { projectId: PH, title: "T", desc: "Make the whole home page a good deal nicer" },
    d: { projectId: PH, title: "T", desc: `Change ${TRIAGE} so that it is quicker`, buildAttemptId: "x" },
    e: { projectId: PH, title: "T", desc: `Change ${TRIAGE} so that it is quicker`, weeklyCheck: { at: 1 } },
    f: { projectId: "general", title: "T", desc: `Change ${TRIAGE} so that it is quicker` },
  });
  const got = {};
  for (const id of ["a", "b", "c", "d", "e", "f"]) got[id] = await run(id);
  assert.strictEqual(items().size, 6, "nothing was filed");
  assert.deepStrictEqual([got.a.state, got.c.state, got.d, got.e], ["predicted", "not-predicted", null, null]);
  assert.ok(!items().get("a").dependsOnItemIds);
});

test("a ticket that says not to change another project's file files nothing on it", async () => {
  board({ w1: { projectId: PH, title: "T", desc: `Do not change ${TRIAGE}; only restyle the home page heading` }, w2: { projectId: PH, title: "T", desc: "Align with docs/CONTRIBUTING-docs.md when the home page text is rewritten" } });
  for (const id of ["w1", "w2"]) assert.deepStrictEqual((await run(id)).split, [], id);
  assert.strictEqual(items().size, 2);
});

test("an owner that takes no tickets is recorded, not filed on", async () => {
  board({ w1: { projectId: PH, title: "T", desc: `Needs a new field from ${TRIAGE} for the page.` } });
  Object.assign(env.store.col("projects").get(BT), { finalised: true });
  const out = await run("w1");
  assert.deepStrictEqual([out.split, items().size], [[], 1]);
  assert.strictEqual(items().get("w1").ownershipCheck.refused[0].projectId, BT);
});

test("the second ticket for the same path queues behind the first, in another project or once split into the same one", async () => {
  board({
    first: { projectId: BT, title: "First", desc: `Change ${TRIAGE} and backlog-tracker/public/js/app.js here`, createdAt: new Date(1000) },
    shared: { projectId: PH, title: "Shared file", desc: "Change backlog-tracker/public/js/app.js for the page", createdAt: new Date(2000) },
    crosses: { projectId: PH, title: "Crosses", desc: `Needs a field from ${TRIAGE} for the page`, createdAt: new Date(3000) },
    apart: { projectId: PH, title: "Apart", desc: "Change ph-website/pages/home.html to say hello", createdAt: new Date(4000) },
  });
  for (const id of ["first", "shared", "crosses", "apart"]) await run(id);
  assert.ok(!items().get("first").queuedAfter, "the earlier one never waits for the later");
  const q = items().get("shared").queuedAfter;
  assert.deepStrictEqual([q.itemId, q.crossProject, q.projectName, q.paths], ["first", true, "Backlog Tracker & FAQs", ["backlog-tracker/public/js/app.js"]]);
  assert.strictEqual(items().get(partOf("crosses")).queuedAfter.itemId, "first", "the part queues in the project it landed in");
  assert.ok(!items().get("apart").queuedAfter);
  assert.ok(!items().get("crosses").queuedAfter, "it waits for its part instead");
});

test("three heading for one path form a line, and a mark goes when the text no longer names it", async () => {
  const same = "Change backlog-tracker/public/js/app.js for this project";
  board({ a: { projectId: BT, title: "A", desc: same, createdAt: new Date(1000) }, b: { projectId: PH, title: "B", desc: same, createdAt: new Date(2000) }, c: { projectId: SK, title: "C", desc: same, createdAt: new Date(3000) } });
  for (const id of ["a", "b", "c"]) await run(id);
  assert.deepStrictEqual(["a", "b", "c"].map((id) => (items().get(id).queuedAfter || {}).itemId), [undefined, "a", "b"]);
  items().get("c").desc = intake.applyIntake("Change kanban-staff-board/index.html to say hello").desc;
  await run("c");
  assert.strictEqual(items().get("c").queuedAfter, null);
});

// ── 4. Ready for Dev on a queued ticket ───────────────────────────────────
test("a click on it queues it until the other settles, three hours at most; before a click no clock runs", () => {
  const NOW = Date.parse("2026-12-26T00:00:00Z"), H = 3600000;
  const mark = { itemId: "a", title: "First", at: new Date(NOW - 90 * H), crossProject: true, paths: ["x"] };
  const w = { id: "w", title: "W", status: "backlog", projectId: PH, queuedAfter: mark };
  const pred = { id: "a", title: "First", status: "backlog" };
  assert.strictEqual(order.queueReleasePlan(w, pred, NOW).release, false, "filed days ago, still in line");
  assert.strictEqual(order.queueReleasePlan(w, { ...pred, status: "ready-for-testing" }, NOW).release, true);
  const plan = order.planBuildOrder([w], { aheadById: { a: pred } });
  assert.deepStrictEqual([plan.fire.length, plan.queued.length, plan.queued[0].cross.requested], [0, 1, true]);
  assert.match(plan.summary, /1 queued behind another project's ticket for the same files/);
  const asked = { ...w, queuedAfter: { ...mark, requested: true, at: new Date(NOW) } };
  assert.strictEqual(order.queueReleasePlan(asked, pred, NOW + 2 * H).release, false);
  assert.strictEqual(order.queueReleasePlan(asked, pred, NOW + 4 * H).release, true);
  // Landed, blocked or gone: it fires.
  for (const p of [{ ...pred, status: "ready-for-testing" }, { ...pred, blocked: { reason: "needs-decision" } }, null]) assert.strictEqual(order.planBuildOrder([w], { aheadById: { a: p } }).fire.length, 1);
});

// ── 5. create_backlog_item ────────────────────────────────────────────────
test("create_backlog_item answers with the split and the queue", async () => {
  const mcp = require("../functions/mcp-server");
  const tool = mcp.__test.TOOLS.find((x) => x.name === "create_backlog_item");
  board();
  const call = async (args) => { const r = await tool.run(args, { email: "a@example.com", role: "admin" }); return r.structuredContent || JSON.parse(r.content[0].text); };
  const one = await call({ projectId: BT, title: "First", desc: `Change ${TRIAGE} so that it is quicker` });
  assert.ok(!one.splitInto && !one.queuedAfter);
  const two = await call({ projectId: PH, title: "Second", desc: `Show it on ph-website/pages/home.html with a field from ${TRIAGE}` });
  const id = partOf(two.itemId);
  assert.deepStrictEqual(two.splitInto.map((s) => [s.itemId, s.project, s.paths]), [[id, "Backlog Tracker & FAQs", [TRIAGE]]]);
  assert.deepStrictEqual(two.dependsOn.map((d) => d.id), [id]);
  assert.strictEqual(items().get(id).queuedAfter.itemId, one.itemId);
  // The trigger comes later and finds it done.
  assert.strictEqual(await run(two.itemId), null);
  assert.strictEqual(items().size, 3);
  const three = await call({ projectId: PH, title: "Third", desc: "Change CLAUDE.md for the page on the website" });
  const four = await call({ projectId: DSP, title: "Fourth", desc: "Change CLAUDE.md for the page on the console" });
  assert.deepStrictEqual([four.queuedAfter.itemId, four.queuedAfter.project], [three.itemId, "PH Website"]);
  const get = mcp.__test.TOOLS.find((x) => x.name === "get_backlog_item");
  const r = await get.run({ itemId: id }, { email: "a@example.com", role: "admin" });
  assert.deepStrictEqual((r.structuredContent || JSON.parse(r.content[0].text)).requiredByItemIds, [two.itemId]);
});

test("the notes of a split and of a stopped build say who has to do what, in two short lines", () => {
  const one = [{ projectName: fixture.NAME.BT }], two = [...one, { projectName: "Retail Media Insights & Analytics Dashboards" }];
  assert.strictEqual(o.strayNote(one), "Not built: it changes files Backlog Tracker & FAQs owns, now on a ticket there.\nNext: that part waits in Backlog there; send it to build.");
  for (const text of [o.strayNote(one), o.strayNote(two), o.splitNote(one), o.splitNote(two)]) assert.ok(text.length <= 160 && text.split("\n").length === 2, `${text.length}: ${text}`);
});

// ── 5b. A complex ticket cut into slices (Xu0eXkY1Sp4JhyoUiIsl) ────────────
const F = "backlog-tracker/functions/", V = "backlog-tracker/public/js/";
const SLICE_FILES = [...FILES, `${F}usage-limits.js`, `${V}flow-view.js`, `${V}rework-log.js`, "backlog-tracker/scripts/flow-report.js", `${F}note-shorts.js`, "backlog-tracker/test/note-shorts.test.js"];
const WHY = `Why: ${"the week was slow for everyone who files tickets. ".repeat(50).trim()}`; // long enough to be complex
const SIX = `The console is quicker in six places.
${WHY}
1. In functions/triage.js, sort the open send-backs by age.
2. public/js/flow-view.js shows the median in bold.
3. scripts/flow-report.js prints the newest week first, with the order item 1 adds.
4. rework-log.js names the cause.
5. usage-limits.js says when a limit lifts.
   It is Sydney time.
6. note-shorts.js keeps the ticket name. Add a case to test/note-shorts.test.js.

Keep every existing time zone.

## Test steps
1. Open a sent-back ticket: the open send-backs are sorted by age, oldest first.
2. Open the Flow page: the median is bold.
3. Run scripts/flow-report.js: the newest week is first.
4. Look at item 5: a stopped ticket says when the limit lifts.
5. Use the console for a day: nothing is slower.

## Dependencies
None.

## Spec reference
backlog-tracker/REQUIREMENTS.md → "Ticket flow"`;
const cutRun = (id) => o.runOwnershipIntake({ db: env.db, FieldValue, itemId: id, files: SLICE_FILES });
const slicesFrom = (id) => (items().get(id).sliceGroup || { itemIds: [] }).itemIds.map((x) => ({ id: x, ...items().get(x) }));
const long = (list) => `One thing is better.\n${WHY}\n${list}`;
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);

test("a complex ticket with six items in six files becomes six slices that together say all of it", async () => {
  board({ w1: { projectId: BT, title: "Quicker console", desc: SIX, ownerEmail: "a@example.com", priority: "high", attachments: ["x"], dependsOnItemIds: ["A0000000000000000000"], dependsOnSource: "manual" }, later: { projectId: BT, title: "Later", desc: "Build this one after the other", dependsOnItemIds: ["w1"], dependsOnSource: "manual" } });
  const before = items().get("w1").desc;
  const out = await cutRun("w1");
  const all = slicesFrom("w1");
  assert.strictEqual(all.length, 6);
  assert.deepStrictEqual(out.slices.map((s) => s.itemId), all.map((s) => s.id));
  const outcomes = all.map((s) => intake.parseSections(s.desc).outcome), tests = all.map((s) => intake.parseSections(s.desc).testSteps);
  for (const l of lines(before)) {
    const text = l.replace(/^\d+\. (?=Open|Run|Look|Use)/, "");
    if (l === "None.") continue;
    const at = all.filter((s) => s.desc.includes(text)).length;
    assert.ok(at >= 1, `lost: ${l}`);
    if (/^\d+\. |^It is Sydney/.test(l)) assert.strictEqual(at, 1, `in one slice only: ${l}`);
  }
  for (const text of outcomes) assert.ok(text.includes(WHY) && text.includes("Keep every existing time zone."), "what is about the whole ticket is in each");
  assert.ok(outcomes[4].includes("It is Sydney time."));
  assert.deepStrictEqual(tests.map((x) => (x.match(/^\d+\. .*/gm) || []).map((s) => s.slice(0, 12))), [["1. Open a se"], ["1. Open the "], ["1. Run scrip"], [], ["1. Look at i"], []]);
  assert.match(tests[0], /^Checks of the whole request[^\n]*\n- Use the console for a day: nothing is slower\.\n\n1\. Open a sent-back/);
  assert.strictEqual(tests[3], "", "none was given: its build session writes them, nothing is made up");
  for (const s of all) {
    assert.strictEqual(intake.applyIntake(s.desc).desc, s.desc, "already structured");
    assert.strictEqual(intake.applyIntake(s.desc).blocked, null);
    assert.ok(s.desc.length <= intake.DESC_MAX && o.changeText(s).length);
    assert.deepStrictEqual([s.projectId, s.ownerEmail, s.priority, s.status, s.sliceGroup.of], [BT, "a@example.com", "high", "backlog", 6]);
    assert.strictEqual(await cutRun(s.id), null, "its own write, and the intake trigger's look at a new slice, start nothing");
    for (const n of s.notes) assert.ok(!needsShortening(n) && n.text.length <= 160 && n.text.split("\n").length === 2, n.text);
  }
  // The files of each, and the one that needs another builds after it.
  assert.deepStrictEqual(all.map((s) => s.sliceGroup.paths[0]), [TRIAGE, `${V}flow-view.js`, "backlog-tracker/scripts/flow-report.js", `${V}rework-log.js`, `${F}usage-limits.js`, "backlog-tracker/test/note-shorts.test.js"]);
  assert.deepStrictEqual(all.map((s) => s.dependsOnItemIds.slice(1)), [[], [], ["w1"], [], [], []]);
  assert.ok(all.every((s) => s.dependsOnItemIds[0] === "A0000000000000000000"), "what the ticket waited for, each slice waits for");
  assert.match(all[2].desc, /- Builds after w1 "Quicker console" \(slice 1\), which changes backlog-tracker\/functions\/triage\.js\. This ticket must not change that file\./);
  assert.match(all[1].desc, /- Other slices change [^\n]*triage\.js[^\n]*must not change those files\./);
  // Nothing lost: the ticket as it was filed is in its history, and what waited for it waits for them all.
  assert.ok(env.store.col("backlogItems/w1/contextHistory").get("original-request").text.endsWith(before));
  assert.deepStrictEqual(items().get("later").dependsOnItemIds, all.map((s) => s.id));
  assert.strictEqual(items().get("w1").title, "Quicker console");
  assert.deepStrictEqual(items().get("w1").attachments, ["x"]);
});

test("cut once: again, at once, or edited later files nothing more", async () => {
  board({ w1: { projectId: BT, title: "Quicker console", desc: SIX } });
  await Promise.all([cutRun("w1"), cutRun("w1")]);
  assert.strictEqual(items().size, 6);
  assert.strictEqual(items().get("w1").notes.length, 1);
  items().get("w1").desc = items().get("w1").desc.replace("by age.", "by age.\n7. In rework-log.js add a line.\n8. In usage-limits.js add a line.");
  const out = await cutRun("w1");
  assert.deepStrictEqual([out.slices, out.keptWhole, items().size], [[], null, 6]);
});

test("a click sends them all in one go; the one that needs another is held and nothing queues for the shared text", async () => {
  board({ w1: { projectId: BT, title: "Quicker console", desc: SIX } });
  await cutRun("w1");
  const all = slicesFrom("w1");
  assert.deepStrictEqual(order.withUnsentSlices([all[3].id], all).sort(), all.map((s) => s.id).sort(), "any one of them sends the group");
  const plan = order.planBuildOrder(all);
  assert.deepStrictEqual([plan.fire.length, plan.queued.length, plan.held.map((h) => [h.item.id, h.waitingFor.map((w) => w.id)])], [5, 0, [[all[2].id, ["w1"]]]]);
  // A rebuild, or a slice already on its way, sends no other; a blocked or scheduled one is left.
  const with_ = (n, more) => all.map((s, k) => (k === n ? { ...s, ...more } : s));
  assert.deepStrictEqual(order.withUnsentSlices(["w1"], with_(0, { lastFire: { status: "started" } })), ["w1"]);
  for (const more of [{ lastFire: {} }, { blocked: { reason: "x" } }, { status: "ready-for-testing" }, { queuedAfter: { itemId: "q" } }, { scheduledBuildAt: new Date() }, { usageLimit: {} }]) assert.ok(!order.withUnsentSlices(["w1"], with_(1, more)).includes(all[1].id), JSON.stringify(more));
  assert.deepStrictEqual(order.withUnsentSlices(["zz"], all), ["zz"]);
});

test("a scheduled ticket's slices keep its start time and its auto-build setting; a scheduled start takes no slice that waits for a person", async () => {
  const at = new Date("2030-01-01T00:00:00Z");
  for (const autoBuild of [false, true, undefined]) {
    board({ w1: { projectId: BT, title: "Quicker console", desc: SIX, scheduledBuildAt: at, scheduledBuildBy: "a@ph.example", ...(autoBuild === undefined ? {} : { autoBuild }) } });
    await cutRun("w1");
    const all = slicesFrom("w1");
    assert.strictEqual(all.length, 6);
    for (const s of all) assert.deepStrictEqual([new Date(s.scheduledBuildAt).getTime(), s.scheduledBuildBy, s.autoBuild], [at.getTime(), "a@ph.example", autoBuild], s.id);
  }
  const all = slicesFrom("w1").map((s) => ({ ...s, scheduledBuildAt: null }));
  const ids = all.map((s) => s.id).sort();
  const automatic = { automatic: true };
  const ready = { scheduledRun: { state: "ready", at, settledAt: at } };
  const first = (more) => all.map((s, k) => (k === 0 ? { ...s, ...more } : s));
  for (const more of [ready, { autoBuild: false }]) {
    assert.deepStrictEqual(order.withUnsentSlices([all[1].id], first(more), automatic).sort(), ids.filter((id) => id !== "w1"), JSON.stringify(more));
    assert.deepStrictEqual(order.withUnsentSlices([all[1].id], first(more)).sort(), ids, "a person's click takes every slice");
  }
  assert.deepStrictEqual(order.withUnsentSlices([all[1].id], all, automatic).sort(), ids, "with it on, the group goes together as before");
  // The build trigger says which of the two asked.
  assert.match(require("fs").readFileSync(require("path").join(__dirname, "../functions/index.js"), "utf8"), /withUnsentSlices\(after\.notifyItemIds, allBacklog, \{ automatic: ownerFiring\.isAutomaticBuildRequest\(after\) \}\)/);
});

test("what cannot be cut stays whole, untouched, and the card says why", async () => {
  const cases = {
    fn: ["1. In functions/triage.js make sortOpenItems stable.\n2. sortOpenItems takes a limit.\n3. sortOpenItems skips archived ones.\n4. In triage.js sortOpenItems returns ids.\n5. sortOpenItems logs once.", "every item changes sortOpenItems"],
    file: ["1. triage.js sorts.\n2. triage.js takes a limit.\n3. triage.js skips.\n4. triage.js returns ids.\n5. triage.js logs.", "every item changes triage.js"],
    around: ["Everything is in triage.js.\n1. flow-view.js sorts.\n2. usage-limits.js takes a limit.\n3. It skips.\n4. It returns.\n5. It logs.", "every item changes triage.js"],
    vague: ["1. A better header.\n2. A nice list.\n3. A tidy footer.\n4. In triage.js sort.\n5. Quicker.", "items 1, 2, 3 and 5 do not name the files"],
    chain: ["1. In triage.js sort.\n2. In flow-view.js show it. Needs item 1.\n3. In usage-limits.js use item 2.\n4. In rework-log.js use item 3.\n5. In note-shorts.js use item 4.", "each item needs the one before it"],
    loop: ["1. In triage.js use item 2.\n2. In flow-view.js use item 1.\n3. In triage.js log.\n4. In flow-view.js log.\n5. In triage.js stop.", "its items need each other"],
  };
  for (const [name, [list, why]] of Object.entries(cases)) {
    board({ w1: { projectId: BT, title: "T", desc: long(list) } });
    const before = items().get("w1").desc;
    const out = await cutRun("w1");
    assert.deepStrictEqual([name, out.keptWhole, out.slices, items().size], [name, why, [], 1]);
    const card = items().get("w1");
    assert.strictEqual(card.desc, before);
    assert.deepStrictEqual([card.ownershipCheck.whole, card.sliceGroup], [why, undefined]);
    assert.deepStrictEqual(card.notes.map((n) => n.text), [`Kept as one ticket: ${why}.\nNext: send it to build.`]);
    assert.ok(!needsShortening(card.notes[0]), card.notes[0].text);
    // Edited, and still whole for the same reason: it is not said twice.
    card.desc = card.desc.replace("One thing is better.", "One thing is much better.");
    await cutRun("w1");
    assert.strictEqual(items().get("w1").notes.length, 1);
  }
});

test("not looked at: a standard ticket, one already sent, flagged or a fix, and one split by owner is not cut as well", async () => {
  const two = "1. In triage.js sort.\n2. In flow-view.js show it.";
  board({
    short: { projectId: BT, title: "T", desc: two }, sent: { projectId: BT, title: "T", desc: SIX, queuedAfter: { itemId: "x", requested: true } },
    flagged: { projectId: BT, title: "T", desc: SIX, blocked: { reason: "needs-decision", setBy: "a@example.com" } }, fix: { projectId: BT, title: "T", desc: SIX, releaseFix: { itemIds: ["x"] } },
    weekly: { projectId: BT, title: "T", desc: SIX, scheduleSeriesId: "x" },
  });
  for (const id of ["short", "sent", "flagged", "fix", "weekly"]) { const out = await cutRun(id); assert.deepStrictEqual([id, out.slices, out.keptWhole], [id, [], null]); }
  assert.strictEqual(items().size, 5);
  board({ w1: { projectId: PH, title: "T", desc: `${long("1. ph-website/pages/home.html shows it.\n2. In functions/triage.js add a field.\n3. A.\n4. B.\n5. C.")}` } });
  const out = await cutRun("w1");
  assert.deepStrictEqual([out.split.length, out.slices.length, out.keptWhole, items().size], [1, 0, "it is already split by who owns its files", 2]);
  assert.strictEqual(items().get("w1").notes.length, 1);
});

test("items: two that share a file are one slice, a test goes with its file, seven become six at most", async () => {
  const cut = require("../functions/ticket-slices");
  const ctx = { pathsOf: (t) => ({ changes: (t.match(/[\w/-]+(?:\.test)?\.js/g) || []), names: [] }) };
  const group = (list) => cut.groupItems(cut.readItems(list).items, ctx);
  assert.deepStrictEqual(group("1. a.js\n2. b.js\n3. a.js again\n4. test/b.test.js\n5. more of it").slices.map((s) => s.items), [[0, 2], [1, 3, 4]]);
  const seven = group("1. a.js\n2. b.js\n3. c.js\n4. d.js\n5. e.js\n6. f.js\n7. g.js").slices;
  assert.deepStrictEqual([seven.length, seven.flatMap((s) => s.items).sort()], [6, [0, 1, 2, 3, 4, 5, 6]]);
  assert.deepStrictEqual(cut.refsIn("needs items 1 and 3, after 2; items 4 to 6, after 3 hours"), [1, 3, 2, 4, 5, 6]);
});

test("create_backlog_item answers with the slices, or with why it is one ticket", async () => {
  const mcp = require("../functions/mcp-server");
  const tool = (name) => mcp.__test.TOOLS.find((x) => x.name === name);
  const call = async (name, args) => { const r = await tool(name).run(args, { email: "a@example.com", role: "admin" }); return r.structuredContent || JSON.parse(r.content[0].text); };
  board();
  const full = (list) => long(list).replace(/(\b)(triage|usage-limits|note-shorts)\.js/g, `$1${F}$2.js`);
  const r = await call("create_backlog_item", { projectId: BT, title: "Many", desc: full("1. In triage.js sort.\n2. In usage-limits.js show it. Needs item 1.\n3. In note-shorts.js log.\n4. In triage.js log.\n5. In usage-limits.js log.") });
  assert.deepStrictEqual([r.slices.length, r.slices[0].itemId, r.slices[1].needs], [3, r.itemId, [r.itemId]]);
  assert.deepStrictEqual((await call("get_backlog_item", { itemId: r.slices[2].itemId })).sliceOf, { ticketId: r.itemId, title: "Many", slice: 3, of: 3, itemIds: r.slices.map((s) => s.itemId) });
  const sent = await call("send_to_build", { projectId: BT, itemIds: [r.itemId] });
  assert.deepStrictEqual([sent.count, sent.fired.length, sent.held.length], [3, 2, 1]);
  assert.deepStrictEqual(env.store.col("projects").get(BT).notifyItemIds, r.slices.map((s) => s.itemId));
  const one = await call("create_backlog_item", { projectId: BT, title: "One", desc: full("1. In triage.js sort.\n2. In triage.js show.\n3. In triage.js log.\n4. In triage.js log.\n5. In triage.js log.") });
  assert.deepStrictEqual([one.slices, one.keptWhole], [undefined, "every item changes triage.js"]);
});

// ── 6. Learning from a release, and two copies of the record ──────────────
const REC = "# Alpha\n/a/ @x # project: aaa Alpha\n/a/x.js @x # project: aaa Alpha; shared: bbb\n\n# Beta\n/b/ @x # project: bbb Beta\n/old/ # unowned\n";
const ruleOf = (text, p) => lib.parseCodeOwners(text).rules.find((r) => r.path === p) || null;

test("a release: new files get an owner, a second project's touch is shared, what is left is unowned", () => {
  const out = lib.learnFromRelease(REC, {
    names: { aaa: "Alpha", bbb: "Beta", ccc: "Gamma" }, newTops: ["fresh"],
    tree: ["a/x.js", "a/y.js", "b/z.js", "root.txt", "old/1", "fresh/one.js", "fresh/two.js", "strange/q.js"],
    changes: [
      { status: "A", path: "root.txt", projectId: "bbb" }, { status: "M", path: "a/y.js", projectId: "bbb" }, { status: "M", path: "a/x.js", projectId: "bbb" },
      { status: "A", path: "b/z.js", projectId: "bbb" }, { status: "A", path: "fresh/one.js", projectId: "ccc" }, { status: "A", path: "fresh/two.js", projectId: "ccc" },
      { status: "M", path: "old/1", projectId: "aaa" }, { status: "M", path: o.VERSION_JS, projectId: "bbb" }, { status: "M", path: o.CODEOWNERS_PATH, projectId: "bbb" },
    ],
  });
  assert.deepStrictEqual(out.assigned, [{ path: "root.txt", projectId: "bbb" }, { path: "fresh/", projectId: "ccc" }, { path: "old/", projectId: "aaa" }]);
  assert.deepStrictEqual(out.shared, [{ path: "a/y.js", ownerId: "aaa", projectId: "bbb" }]);
  assert.deepStrictEqual(out.unowned, ["strange/"]);
  assert.deepStrictEqual(ruleOf(out.text, "a/y.js"), { path: "a/y.js", project: "aaa", shared: ["bbb"] }, "its owner stays");
  assert.ok(out.text.startsWith(REC.trimEnd().split("\n").slice(0, 3).join("\n")), "existing lines and comments stay");
  const again = lib.learnFromRelease(out.text, { names: { bbb: "Beta" }, changes: [{ status: "M", path: "a/y.js", projectId: "bbb" }], tree: ["a/x.js", "a/y.js", "root.txt", "old/1"] });
  assert.strictEqual(again.text, out.text, "nothing new: not a byte changes");
  const gone = lib.learnFromRelease(out.text, { changes: [], tree: ["a/x.js", "a/y.js", "old/1"] });
  assert.deepStrictEqual(gone.dropped, ["root.txt"]);
});

test("a release that changes one file of a listed unowned folder takes the folder, as the page says", () => {
  const tree = ["media-studio/README.md", "media-studio/server/index.js", "hello.html", "dsp-integration/a.js"];
  const listed = (text) => lib.unownedPaths(tree, lib.parseCodeOwners(text).rules).map((u) => u.path);
  assert.deepStrictEqual(listed(fixture.OWNERS), ["hello.html", "media-studio/"]);
  const out = lib.learnFromRelease(fixture.OWNERS, { changes: [{ status: "M", path: "media-studio/README.md", projectId: DSP }], names: { [DSP]: fixture.NAME.DSP } });
  assert.deepStrictEqual(out.assigned, [{ path: "media-studio/", projectId: DSP }]);
  assert.strictEqual(ruleOf(out.text, "media-studio/").project, DSP);
  assert.strictEqual(ruleOf(out.text, "media-studio/README.md"), null, "one line for the folder, none for the file");
  assert.deepStrictEqual(listed(out.text), ["hello.html"]);
  // A second project in the same folder is shared with, as anywhere else.
  const next = lib.learnFromRelease(out.text, { changes: [{ status: "M", path: "media-studio/server/index.js", projectId: PH }] });
  assert.deepStrictEqual(next.shared, [{ path: "media-studio/server/index.js", ownerId: DSP, projectId: PH }]);
});

test("the paths nobody owns are listed until none remain", () => {
  const rules = lib.parseCodeOwners(REC).rules;
  assert.deepStrictEqual(lib.unownedPaths(["a/1", "old/1", "old/2", "loose.txt"], rules), [{ path: "loose.txt", files: 1 }, { path: "old/", files: 2 }]);
  assert.match(lib.ownershipMarkdown(lib.parseCodeOwners(REC)), /## Not owned yet \(1\)[^]*- `old\/`/);
  assert.match(lib.ownershipMarkdown(lib.parseCodeOwners(REC.replace("/old/ # unowned", "/old/ @x # project: bbb Beta"))), /Every path has an owner\./);
});

test("two branches that both added to the record merge, whatever git makes of it", () => {
  const ours = lib.setRule(lib.setRule(REC, { path: "a/n.js", project: "aaa", shared: ["bbb"] }, () => "Alpha"), { path: "a/x.js", project: "aaa", shared: [] }, () => "Alpha");
  const main = lib.setRule(lib.setRule(REC, { path: "a/n.js", project: "aaa", shared: ["ccc"] }, () => "Alpha").concat("/c/ @x # project: ccc Gamma\n"), { path: "z.txt", project: "ccc", shared: [] }, () => "Gamma");
  const merged = lib.mergeCodeOwners(REC, ours, main);
  assert.deepStrictEqual(ruleOf(merged, "a/n.js").shared, ["bbb", "ccc"], "both sides' access kept");
  assert.deepStrictEqual(ruleOf(merged, "a/x.js").shared, [], "one side's edit kept");
  assert.strictEqual(ruleOf(merged, "z.txt").project, "ccc");
  assert.strictEqual(lib.mergeCodeOwners(REC, REC, main), main);
  assert.strictEqual(ruleOf(lib.mergeCodeOwners(REC, lib.dropRule(REC, "old/"), main), "old/"), null);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.error(`FAIL  ${name}\n      ${err.stack}`); }
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
