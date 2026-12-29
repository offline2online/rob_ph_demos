// Docs drift tickets the Deploy session files (step 3c) start by themselves, and a Backlog
// ticket nobody has sent is listed after a day (wSpsblVYLWNhu3sriEiS, 30 Dec 2026). The real
// sweeps run in the order main() runs them against an in-memory Firestore; intake's own
// planIntake cuts the tickets. No network or credentials.
//
// Run with:  node test/pipeline-filed.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { ID } = require("./code-owners-fixture"); // before anything that loads functions/ownership.js
const { auto, hooks, set, get, clear, docs } = require("./firestore-rest-stub");
const ownership = require("../functions/ownership");
const pf = require("../functions/pipeline-filed");
const buildOrder = require("../functions/build-order");
const cardState = require("../functions/card-state");

const MIN = 60 * 1000, HOUR = 60 * MIN;
const T0 = Date.parse("2026-12-30T00:00:00Z");
const RealDate = Date;
let clock = T0;
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock); } static now() { return clock; } };
const say = console.log, errors = [];
console.log = (...a) => { if (!/^\[/.test(String(a[0]))) say(...a); };
console.error = (...a) => errors.push(a.join(" "));
let passed = 0; const failures = [];
async function test(name, fn) {
  try { errors.length = 0; await fn(); assert.deepStrictEqual(errors, [], "no step failed"); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

const { BT, PH } = ID;
const PROJECTS = [{ id: BT, name: "Backlog Tracker & FAQs" }, { id: PH, name: "PH Website", repoFolder: "ph-website" }];
const FILES = ["backlog-tracker/README.md", "backlog-tracker/MCP.md", "backlog-tracker/functions/triage.js", "backlog-tracker/functions/usage-limits.js", "backlog-tracker/REQUIREMENTS.md", "ph-website/README.md", "ph-website/pages/home.html"];
const CAUSE = "Fe4tureTicket0000001";
const LOCKED = { trainLocked: true, trainStatus: "idle" };
const OPEN = { trainLocked: false, trainReady: false, trainStatus: "idle", trainHold: null };
const STEPS = ["sweepDependencyWaits", "sweepBuildQueue", "sweepRebuildRequests", "sweepUnbuiltReports", "sweepSilentBuildSessions", "sweepDeferredBuilds", "sweepScheduledBuilds"];

const card = (id) => ({ id, ...get(`backlogItems/${id}`) });
const cards = () => [...docs.keys()].filter((n) => /^backlogItems\/[^/]+$/.test(n)).map((n) => card(n.split("/")[1]));
const lastNote = (id) => (card(id).notes || []).map((n) => n.text).at(-1);
let asked = [];
// What the Deploy session writes (ROUTINE_INSTRUCTIONS.md, step 3c).
const DESC = "## Outcome\nREADME.md still says the button is to come. Caused by Fe4tureTicket0000001.\n\n## Test steps\n1. Read it.\n\n## Dependencies\nNone.\n\n## Spec reference\nREADME.md";
const drift = (more = {}) => ({ projectId: BT, status: "backlog", type: "bug", title: "Docs drift: README.md — the button is live", desc: DESC, notes: [], modelSuggested: { version: 999 }, createdAt: new Date(T0), statusEnteredAt: new Date(T0),
  pipelineFiled: { step: "docs-drift", projectId: BT, itemIds: [CAUSE], at: new Date(T0) }, buildAfterTrain: true, ...more });
function board(tickets, project = LOCKED) {
  clear(); asked = []; clock = T0;
  for (const p of PROJECTS) set(`projects/${p.id}`, { ...p, ...OPEN });
  set(`projects/${BT}`, project);
  set(`backlogItems/${CAUSE}`, { projectId: BT, status: "ready-to-publish", type: "feature", title: "The button", desc: "x", deployCommit: "c1", createdByEmail: "a@ph.example", notes: [] });
  for (const [id, t] of Object.entries(tickets)) set(`backlogItems/${id}`, t);
}
// One run of the job. `fire`: the board's function then answers each request, as
// notifyOnProjectReadyForReview does: the group's unsent slices go along, a ticket whose
// dependency is open is held, the others start.
async function run({ fire = true, after = 2 * MIN } = {}) {
  clock += after;
  const writes = new Set();
  hooks.beforePatch = (n) => { if (n.startsWith("projects/")) writes.add(n.split("/")[1]); };
  for (const s of STEPS) await auto[s](...(["sweepScheduledBuilds", "sweepUnbuiltReports", "sweepSilentBuildSessions"].includes(s) ? [clock] : []));
  await auto.flushBuildRequests();
  hooks.beforePatch = null;
  const out = [];
  for (const pid of writes) {
    const named = get(`projects/${pid}`).notifyItemIds;
    assert.ok(named && named.length, "a request always names its tickets");
    out.push(...named);
    if (!fire) continue;
    for (const id of buildOrder.withUnsentSlices(named, cards().filter((c) => c.projectId === pid && c.status === "backlog"), { automatic: true })) {
      const open = (card(id).dependsOnItemIds || []).map(card).filter((d) => d.status === "backlog");
      if (open.length) set(`backlogItems/${id}`, { blocked: buildOrder.heldBlock(open, new Date(clock).toISOString()) });
      else set(`backlogItems/${id}`, { lastFire: { status: "started", at: new Date(clock + 1000), sessionId: `s-${id}`, buildAttemptId: `a-${id}` }, buildAttemptId: `a-${id}`, buildSession: { attemptId: `a-${id}`, phase: "building", heartbeatAt: new Date(clock + 1000) } });
    }
  }
  asked.push(...out);
  return out.sort();
}
const merge = () => { set(`projects/${BT}`, { ...OPEN }); set(`backlogItems/${CAUSE}`, { status: "published-live", mergeCommit: "m1" }); };
const line = (id, project = get(`projects/${BT}`)) => cardState.cardState(card(id), { id: BT, ...project }, clock, { itemsById: Object.fromEntries(cards().map((c) => [c.id, c])) });
// Files `item` through intake as runOwnershipIntake does.
function intake(id, desc, more = {}) {
  board({ [id]: drift({ desc, ...more }) });
  const plan = ownership.planIntake(card(id), { projects: PROJECTS, files: FILES, backlog: cards().filter((c) => c.status === "backlog"), now: new Date(T0) });
  for (const p of [...plan.parts, ...((plan.slicing && plan.slicing.rest) || [])]) set(`backlogItems/${p.itemId}`, p.fields);
  if (plan.slicing && plan.slicing.head) { const { desc: d, sliceGroup } = plan.slicing.head; set(`backlogItems/${id}`, { desc: d, sliceGroup, ...(plan.slicing.head.dependsOnItemIds ? { dependsOnItemIds: plan.slicing.head.dependsOnItemIds } : {}) }); }
  if (plan.parts.length) set(`backlogItems/${id}`, { dependsOnItemIds: plan.parts.map((p) => p.itemId) });
  return plan;
}
const LONG = `Why: ${"the documents fell behind the product. ".repeat(60).trim()}`;
const section = (steps) => `\n\n## Test steps\n${steps}\n\n## Dependencies\nNone.\n\n## Spec reference\nREADME.md`;

(async () => {
  await test("the steps run here are main()'s, in its order", () => {
    const src = fs.readFileSync(path.join(__dirname, "../scripts/run-backlog-automation.js"), "utf8"), main = src.slice(src.indexOf("async function main("));
    const at = STEPS.map((s) => main.indexOf(`await ${s}(`));
    assert.ok(at.every((n, i) => n > 0 && (!i || n > at[i - 1])), at.join());
  });

  await test("Test step 1: held while the train is locked and merging, asked for once after the merge", async () => {
    board({ d: drift() });
    assert.deepStrictEqual(await run(), []);
    assert.deepStrictEqual([line("d").line, line("d").waitingOn], ["Starts by itself when the release it came from has merged", "automation"]);
    set(`projects/${BT}`, { trainReady: true, trainStatus: "deploying" });
    assert.deepStrictEqual(await run(), []);
    merge();
    assert.deepStrictEqual(await run({ fire: false }), ["d"]);
    assert.strictEqual(lastNote("d"), pf.STARTED_NOTE);
    assert.deepStrictEqual([await run({ fire: false }), await run()], [[], []], "asked for, and the session is still to start: not again");
    assert.strictEqual(card("d").buildAfterTrain, false);
  });

  await test("a deploy still at work holds it even when the lock is not set", async () => {
    board({ d: drift() }, { ...OPEN, trainReady: true });
    assert.deepStrictEqual(await run(), []);
    merge();
    assert.deepStrictEqual(await run(), ["d"]);
  });

  await test("Test step 2: a ticket cut into two slices starts both, once; a slice that needs the other follows it", async () => {
    const second = "2. usage-limits.js says when a limit lifts.\n3. triage.js names the cause.\n4. usage-limits.js names the time.\n5. triage.js names the ticket.";
    for (const needs of [false, true]) {
      const plan = intake("d", `## Outcome\nDocs drift.\n${LONG}\n1. triage.js has a comment that is wrong.\n${second}${section("1. Read triage.js: right.\n2. Read usage-limits.js: right.")}`);
      assert.ok(plan.slicing && plan.slicing.rest && plan.slicing.rest.length === 1, JSON.stringify(plan.slicing && plan.slicing.whole));
      const other = plan.slicing.rest[0].itemId;
      // As the dependency intake reads "Builds after d" in it (s05W1NfPTGO04C51kJq9 on 29 Dec).
      if (needs) set(`backlogItems/${other}`, { dependsOnItemIds: ["d"] });
      assert.deepStrictEqual([card(other).buildAfterTrain, card(other).pipelineFiled.step], [true, "docs-drift"]);
      assert.match(lastNote(other), /they start by themselves/);
      assert.deepStrictEqual([await run(), await run()], [[], []]);
      merge();
      await run(); await run();
      if (needs) {
        assert.deepStrictEqual(asked, ["d"]);
        assert.ok(!card(other).lastFire);
        set("backlogItems/d", { status: "ready-for-testing", deployCommit: "c2" });
        await run(); await run();
      }
      assert.deepStrictEqual(asked.slice().sort(), ["d", other].sort(), "each once");
      assert.ok(card("d").lastFire && card(other).lastFire && !card(other).buildAfterTrain);
    }
  });

  await test("Test step 2: a part moved to another project starts there after the filing release has merged, then the ticket that waits for it", async () => {
    const plan = intake("d", `## Outcome\nChange ph-website/pages/home.html and backlog-tracker/functions/triage.js: both comments are wrong.${section("1. Read both.")}`);
    assert.strictEqual(plan.parts.length, 1);
    const part = plan.parts[0].itemId;
    assert.deepStrictEqual([card(part).projectId, card(part).pipelineFiled.projectId, card(part).buildAfterTrain], [PH, BT, true]);
    assert.match(lastNote(part), /it starts by itself/);
    assert.deepStrictEqual([await run(), await run()], [[], []], "its own project is open, the filing one is still closing");
    merge();
    assert.deepStrictEqual([await run(), await run()], [[part], []]);
    assert.match(line("d").line, /^Builds after /);
    set(`backlogItems/${part}`, { status: "ready-for-testing", deployCommit: "c3" });
    assert.deepStrictEqual([await run(), await run()], [["d"], []]);
    // A part a build splits off later starts too.
    const stray = ownership.strayTicket(card("d"), PROJECTS[0], { projectId: PH, projectName: "PH Website", paths: ["ph-website/README.md"] }, { now: new Date(clock) });
    assert.strictEqual(stray.fields.buildAfterTrain, true);
  });

  await test("Test step 3: refused, then failed: it waits while the release is locked and starts when it unlocks; an unreadable project never loses it", async () => {
    const refused = { ...LOCKED, deployRoutine: { status: "error", firedAt: new Date(T0), finishedAt: new Date(T0 + MIN), errorMessage: "a line is wrong" }, deployRefused: { key: "x", reason: "a line is wrong", at: new Date(T0 + MIN) } };
    for (const ended of [refused, { ...LOCKED, trainStatus: "conflict" }]) {
      board({ d: drift() }, ended);
      for (let i = 0; i < 3; i++) assert.deepStrictEqual(await run({ after: 20 * HOUR }), []);
      assert.strictEqual(card("d").buildAfterTrain, true, "never lost");
      set(`projects/${BT}`, OPEN); // the refused ticket came off and the train is empty
      set(`backlogItems/${CAUSE}`, { status: "backlog", deployCommit: null, blocked: { reason: "needs-decision", note: "x" } });
      assert.deepStrictEqual([await run(), await run()], [["d"], []]);
    }
    board({ d: drift() }, OPEN);
    docs.has = (n) => { if (n === `projects/${BT}`) throw new Error("503"); return Map.prototype.has.call(docs, n); };
    try { assert.deepStrictEqual(await run(), []); } finally { delete docs.has; }
    assert.ok(errors.length); errors.length = 0;
    assert.strictEqual(card("d").buildAfterTrain, true);
    assert.deepStrictEqual(await run(), ["d"]);
  });

  await test("Test step 4: a question, a future schedule, auto-build off, an unmet dependency or another member as owner: this starts none", async () => {
    const waits = { projectId: BT, status: "backlog", type: "feature", title: "Ahead", desc: "x", notes: [], createdByEmail: "a@ph.example", blocked: { reason: "needs-decision", note: "x" } };
    const cases = {
      question: { blocked: { reason: "needs-decision", note: "A or B?", setBy: "a@ph.example", setAt: new Date(T0) } },
      schedule: { scheduledBuildAt: new Date(T0 + 90 * 24 * HOUR), scheduledBuildBy: "a@ph.example" },
      off: { autoBuild: false },
      due: { scheduledRun: { state: "ready", at: new Date(T0), settledAt: new Date(T0) } },
      dependency: { dependsOnItemIds: ["ahead"] },
      owner: { ownerEmail: "b@ph.example" },
    };
    for (const [name, more] of Object.entries(cases)) {
      board({ d: drift(more), ahead: waits });
      await run(); merge();
      for (let i = 0; i < 4; i++) assert.deepStrictEqual(await run({ after: HOUR }), [], name);
      assert.ok(!card("d").lastFire && !card("d").rebuildRequestedAt, name);
      assert.deepStrictEqual(card("d").pipelineFiled.step, "docs-drift");
      // The same rule for what is cut from it.
      const cut = pf.carried({ ...drift(more), id: "d" });
      if (name !== "dependency") assert.strictEqual(cut.buildAfterTrain, undefined, name);
    }
    board({ d: drift(cases.dependency), ahead: waits }, OPEN);
    await run();
    set("backlogItems/ahead", { status: "ready-for-testing" });
    assert.deepStrictEqual([await run(), await run()], [["d"], []], "the ticket ahead has landed");
  });

  await test("Test step 5: a person's ticket: nothing at 23 hours, listed at 25, and no build at either", async () => {
    const mine = { projectId: BT, status: "backlog", type: "feature", title: "An idea", desc: "Docs drift: is mentioned here", createdByEmail: "a@ph.example", notes: [], modelSuggested: { version: 999 }, statusEnteredAt: new Date(T0) };
    board({ p: mine }, OPEN);
    set(`backlogItems/${CAUSE}`, { status: "archived" });
    const listed = (project = {}) => cardState.needsAttention(cards(), PROJECTS.map((p) => ({ ...p, ...project })), clock);
    assert.deepStrictEqual(await run({ after: 23 * HOUR }), []);
    assert.deepStrictEqual([listed(), line("p").line], [[], "In Backlog · not started"]);
    assert.deepStrictEqual(await run({ after: 2 * HOUR }), []);
    assert.deepStrictEqual(listed().map((e) => [e.id, e.line, e.waitingOn, e.action, e.warn]), [["p", "Not sent to build · 25 h · Next: Ready for Dev", "decision", "build", true]]);
    assert.strictEqual(line("p").line, "Not sent to build · 25 h · Next: Ready for Dev");
    assert.deepStrictEqual([listed({ finalised: true }), listed({ archived: true })], [[], []], "a frozen project takes no builds");
    const entry = listed()[0];
    assert.deepStrictEqual(["a@ph.example", "b@ph.example"].map((email) => cardState.waitingOnMe(entry, { email })), [true, false]);
    assert.strictEqual(cardState.waitingOnMe({ ...entry, createdByEmail: null }, { email: "admin@ph.example", canApprove: true }), true);
    // Sent, timed, held or asked for since: not listed. Refused, or marked at intake behind another project's ticket: still unsent.
    const at = new Date(clock - HOUR), of = (more) => { set("backlogItems/p", more); const n = listed().filter((e) => e.state === "not-sent").length; for (const k of Object.keys(more)) set("backlogItems/p", { [k]: undefined }); return n; };
    for (const more of [{ scheduledBuildAt: new Date(clock + HOUR) }, { rebuildRequestedAt: at }, { startRetryAt: at }, { buildAfterTrain: true }, { lastFire: { status: "started", at } }, { queuedAfter: { itemId: "z", title: "Z", at, crossProject: true, requested: true } }, { patchReady: true }]) assert.strictEqual(of(more), 0, JSON.stringify(more));
    for (const more of [{ lastFire: { status: "refused", at } }, { lastFire: { status: "started", at: new Date(T0 - 2 * HOUR) }, buildSession: { status: "done", reportedAt: new Date(T0 - HOUR) } }, { queuedAfter: { itemId: "z", title: "Z", at, crossProject: true } }]) assert.strictEqual(of(more), 1, JSON.stringify(more));
  });

  await test("Test step 6: a docs-only release starts no loop: nothing filed, nothing started; one filed from it all the same is left for a person", async () => {
    // The train holds a drift ticket's own correction. Its documents match, so the session files nothing.
    const shipped = drift({ status: "ready-to-publish", deployCommit: "c9", buildAfterTrain: false, lastFire: { status: "started", at: new Date(T0) } });
    board({ d1: shipped });
    set(`backlogItems/${CAUSE}`, { status: "published-live" });
    await run(); merge(); set("backlogItems/d1", { status: "published-live" });
    assert.deepStrictEqual([await run(), await run()], [[], []]);
    // One filed anyway.
    const again = (itemIds) => ({ d1: shipped, d2: drift({ pipelineFiled: { step: "docs-drift", projectId: BT, itemIds, at: new Date(T0) } }) });
    board(again(["d1"]));
    await run(); merge();
    assert.deepStrictEqual([await run(), await run()], [[], []]);
    assert.deepStrictEqual([lastNote("d2"), card("d2").buildAfterTrain, card("d2").notes.length], [pf.LOOP_NOTE, false, 1]);
    clock = T0 + 25 * HOUR;
    assert.strictEqual(line("d2").state, "not-sent");
    // A release with a feature on it as well is an ordinary one.
    board(again(["d1", CAUSE]));
    merge();
    assert.deepStrictEqual(await run(), ["d2"]);
  });

  await test("build item 5: an unsent drift ticket nobody marked is started; one that only looks like it is not", async () => {
    const bare = (more = {}) => drift({ pipelineFiled: undefined, buildAfterTrain: undefined, ...more });
    const found = { title: "Record the deploy in the README", desc: "## Outcome\nDocs drift found by the Deploy session of 29 Dec 2026 (step 3c)." };
    for (const [name, more, starts] of [
      ["the title of step 3c", {}, true], ["the sentence it writes", found, true], ["a slice of one", { ...found, createdVia: "intake-slice" }, true],
      ["a person filed it", { createdByEmail: "a@ph.example" }, false], ["it only mentions the subject", { title: "Quicker docs drift check", desc: "spec-sync-check, step 3c" }, false],
      ["a person commented", { notes: [{ author: "a@ph.example", text: "Parked", at: new Date(T0) }] }, false], ["sent before", { lastFire: { status: "failed", at: new Date(T0 + 1) } }, false],
      ["a feature", { type: "feature" }, false], ["a recurring run", { scheduleSeriesId: "s" }, false],
    ]) {
      board({ d: bare(more) });
      assert.deepStrictEqual(await run(), [], name);
      merge();
      assert.deepStrictEqual([await run(), await run()], [starts ? ["d"] : [], []], name);
    }
  });

  // A person clicked Ready for Dev: the board's function started the session itself, so no
  // request of the pipeline's is behind it. `beat`: the session is still at work.
  const click = (id) => set(`backlogItems/${id}`, { buildAttemptId: `p-${id}`, lastFire: { status: "started", at: new Date(clock), sessionId: `p-${id}`, buildAttemptId: `p-${id}` }, buildSession: { attemptId: `p-${id}`, phase: "reading", heartbeatAt: new Date(clock) } });
  const beat = (id) => set(`backlogItems/${id}`, { buildSession: { attemptId: `p-${id}`, phase: "building", heartbeatAt: new Date(clock) } });
  async function stillBuilding(id, runs = 12) {
    const notes = (card(id).notes || []).length;
    for (let i = 0; i < runs; i++) { beat(id); assert.deepStrictEqual(await run({ after: 5 * MIN }), [], `run ${i + 1}: no second build`); }
    const now = card(id);
    assert.deepStrictEqual([(now.notes || []).length - notes, now.modelFallback, now.rebuildRequestedAt, now.buildAfterTrain], [0, undefined, undefined, false], "no comment, no other model, no request, no hold");
    assert.strictEqual(line(id, get(`projects/${now.projectId}`)).state, "building");
  }

  await test("Ready for Dev on a held part while its session works: no second build, comment or other model, before and after the merge", async () => {
    const plan = intake("d", `## Outcome\nChange ph-website/pages/home.html and backlog-tracker/functions/triage.js: both comments are wrong.${section("1. Read both.")}`);
    const part = plan.parts[0].itemId;
    assert.deepStrictEqual(await run(), []);
    click(part);
    await stillBuilding(part);
    merge();
    await stillBuilding(part);
    // A session that dies is still started again.
    assert.deepStrictEqual(await run({ after: 30 * MIN }), [part]);
  });

  await test("a question answered after the release has unlocked: the build it starts is the only one", async () => {
    board({ d: drift({ blocked: { reason: "needs-decision", note: "A or B?", setBy: "a@ph.example", setAt: new Date(T0) } }) });
    await run(); merge();
    assert.deepStrictEqual(await run(), []);
    // Answer: the flag goes, and the board asks for the build (app.js, saveAnswered).
    set("backlogItems/d", { blocked: null, blockedClearedAt: new Date(clock) });
    clock += MIN;
    click("d");
    await stillBuilding("d");
  });

  await test("a hold set while a session was still at work stands until that session ends; a clicked ticket waiting in the queue is not asked for", async () => {
    const at = new Date(T0 - 10 * MIN);
    const held = drift({ statusEnteredAt: new Date(T0 - HOUR), pipelineFiled: undefined, title: "A feature", type: "feature", blockedClearedAt: new Date(T0 - MIN), buildAttemptId: "p-d", lastFire: { status: "started", at, sessionId: "s", buildAttemptId: "p-d" }, buildSession: { attemptId: "p-d", heartbeatAt: new Date(T0) } });
    board({ d: held }, OPEN);
    assert.deepStrictEqual([await run(), card("d").buildAfterTrain], [[], true]);
    set("backlogItems/d", { buildSession: { attemptId: "p-d", status: "error", errorMessage: "stopped", reportedAt: new Date(clock) } });
    assert.deepStrictEqual([await run(), await run()], [["d"], []]);
    // Its patch was refused, or it landed and was sent back, before the session reported: the hold is for the rebuild.
    for (const more of [{ patchAttemptId: "p-d" }, { statusEnteredAt: new Date(T0 - MIN) }, { lastFailureReason: { category: "tests", at: new Date(T0 - MIN) } }]) {
      board({ d: { ...held, blockedClearedAt: undefined, ...more } });
      assert.deepStrictEqual([await run(), card("d").buildAfterTrain], [[], true], JSON.stringify(more));
      merge();
      assert.deepStrictEqual(await run(), ["d"], JSON.stringify(more));
    }
    // Clicked, and queued behind a ticket for the same files that is still building.
    const ahead = { projectId: BT, status: "backlog", type: "feature", title: "Ahead", desc: "x", notes: [], createdByEmail: "a@ph.example", buildAttemptId: "p-z", lastFire: { status: "started", at: new Date(T0), sessionId: "z", buildAttemptId: "p-z" }, buildSession: { attemptId: "p-z", heartbeatAt: new Date(T0) } };
    board({ z: ahead, d: drift({ queuedAfter: { itemId: "z", title: "Ahead", at: new Date(T0), requested: true } }) }, OPEN);
    for (let i = 0; i < 4; i++) { beat("z"); assert.deepStrictEqual(await run({ after: 10 * MIN }), []); }
    assert.deepStrictEqual([card("d").buildAfterTrain, card("d").notes.length], [false, 0]);
    set("backlogItems/z", { status: "ready-for-testing", deployCommit: "c4" });
    assert.deepStrictEqual([await run(), await run()], [["d"], []], "the queue starts it");
  });

  await test("a drift ticket flagged for a person's decision, as step 3c asks, is not adopted or started; the same ticket without the flag is", async () => {
    const asks = (more) => drift({ pipelineFiled: undefined, buildAfterTrain: undefined, title: "Docs drift: README.md, which of two is right?", ...more });
    board({ d: asks({ blocked: { reason: "needs-decision", note: "README.md and MCP.md disagree.", setBy: "claude", setAt: new Date(T0) } }) });
    await run(); merge();
    for (let i = 0; i < 4; i++) assert.deepStrictEqual(await run({ after: HOUR }), []);
    assert.deepStrictEqual([card("d").pipelineFiled, card("d").buildAfterTrain, card("d").notes.length, line("d").action], [undefined, undefined, 0, "answer"]);
    board({ d: asks() });
    await run(); merge();
    assert.deepStrictEqual(await run(), ["d"]);
  });

  await test("a rebuild of a drift ticket already sent follows the ordinary rule", () => {
    const sent = drift({ lastFire: { status: "started", at: new Date(T0) }, ownerEmail: "b@ph.example" });
    assert.strictEqual(auto.deferredBuildOutcome(sent, { id: BT, ...LOCKED }), "wait");
    assert.strictEqual(auto.deferredBuildOutcome(sent, { id: BT, ...OPEN }), "build");
  });

  await test("the instructions and the skill tell the Deploy session what to write, and that a train whose documents match files nothing", () => {
    const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
    const doc = read("ROUTINE_INSTRUCTIONS.md"), step = doc.slice(doc.indexOf("3c. **Spec/docs drift check"), doc.indexOf("3d. **PH Website only"));
    for (const text of [step, read("skill-sources/ph-spec-sync-check.md")]) for (const s of ["pipelineFiled", '"docs-drift"', "buildAfterTrain: true", "itemIds"]) assert.ok(text.includes(s), s);
    assert.match(step, /A train whose docs match files nothing/);
    for (const text of [step, read("skill-sources/ph-spec-sync-check.md")]) assert.match(text, /needs a person's decision.{0,200}blocked: \{reason: "needs-decision"/, "one for a person is flagged, not left unmarked");
    for (const s of ["Docs drift found by the Deploy session", "found by the docs check of the deploy"]) { assert.ok(pf.readsAsDrift({ type: "bug", desc: s })); assert.ok(read("REQUIREMENTS.md").includes(s), s); }
    assert.match(fs.readFileSync(path.join(__dirname, "../firestore.rules"), "utf8"), /"pipelineFiled"/);
  });

  global.Date = RealDate;
  console.log(`\npipeline-filed: ${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
})();
