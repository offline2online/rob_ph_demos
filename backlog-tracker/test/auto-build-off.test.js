// "Auto-build when the time comes" switched off (FpAd4zxDPrnhHclHrkre): nothing but a person
// starts the ticket. The ticket was sent back twice because tests ran one step of the job at a
// time; here every step runs, in the order main() runs them, in ONE run after another, before the
// time, at it and long after, with an unrelated ticket on the board. What is checked is the raw
// project write: an empty list of tickets reads as "the whole Backlog". No network or credentials.
//
// Run with:  node test/auto-build-off.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { auto, hooks, set, get, clear } = require("./firestore-rest-stub");
const st = require("../functions/schedule-time");
const rs = require("../functions/routine-starts");

const MIN = 60 * 1000, HOUR = 60 * MIN;
const DUE = Date.parse("2026-12-29T01:00:00Z"); // noon in Sydney
const RealDate = Date;
let clock = DUE;
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock); } static now() { return clock; } };
const say = console.log, errors = [];
console.log = (...a) => { if (!/^\[/.test(String(a[0]))) say(...a); }; // the sweeps' own log
console.error = (...a) => errors.push(a.join(" "));

let passed = 0; const failures = [];
async function test(name, fn) {
  try { errors.length = 0; await fn(); assert.deepStrictEqual(errors, [], "no step failed"); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

// The order main() runs them in, read from it, so a step added there is run here. Left out: what
// needs git or GitHub, and the series that make tickets of their own (they start no other ticket).
const NOT_HERE = ["sweepLandedFixes", "sweepDeployRefusals", "sweepStuckTrains", "sweepContextBackfill", "sweepWeeklyVisibility", "sweepFlowReviewSeries", "sweepScheduledTasks", "sweepWeeklyBlog"];
const src = fs.readFileSync(path.join(__dirname, "../scripts/run-backlog-automation.js"), "utf8");
const main = src.slice(src.indexOf("async function main("));
const STEPS = [...main.slice(0, main.indexOf("await flushBuildRequests()")).matchAll(/await (sweep\w+)\(/g)].map((m) => m[1]).filter((n) => !NOT_HERE.includes(n));

let asked = []; // every write to a project: {at, ids}, ids null when the write names none
const card = (id) => get(`backlogItems/${id}`);
const notes = (id) => (card(id).notes || []).map((n) => n.text);
const ago = (ms) => new Date(DUE - ms);
function reset(cards, project = {}) {
  clear(); asked = []; clock = DUE - 30 * MIN;
  set("projects/P1", { name: "P", ...project });
  for (const { id, ...c } of [{ id: "other", title: "Unrelated" }, ...cards]) set(`backlogItems/${id}`, { projectId: "P1", status: "backlog", title: `Ticket ${id}`, desc: "## Outcome\nx", notes: [], modelSuggested: { version: 999 }, ...c });
  hooks.beforePatch = (name) => { if (name.startsWith("projects/")) asked.push(name); };
}
async function run(at, only = STEPS) {
  clock = at;
  for (const name of only) await auto[name](...(/^sweep(DependencyWaits|RebuildRequests|DeferredBuilds|ModelSuggestions)$/.test(name) ? [] : [at]));
  const before = asked.length;
  await auto.flushBuildRequests();
  return asked.length > before ? get("projects/P1").notifyItemIds : null; // null: nothing written at all
}
// Two runs before the time, the run that finds it due, two soon after, and days later.
const BEFORE = [-20 * MIN, -2 * MIN], AFTER = [MIN, 3 * MIN, 5 * MIN, 2 * HOUR, 50 * HOUR];
const off = { scheduledBuildAt: new Date(DUE), scheduledBuildBy: "a@ph.example", autoBuild: false };
const fired = (more = {}) => ({ status: "started", at: ago(5 * HOUR), sessionId: "s1", buildAttemptId: "a1", model: "standard", account: "shared", firedVia: "shared", ...more });
const reported = (status, more = {}) => ({ attemptId: "a1", status, heartbeatAt: ago(4 * HOUR), reportedAt: ago(4 * HOUR), finishedAt: ago(4 * HOUR), ...more });
const built = (bs, more) => ({ buildAttemptId: "a1", lastFire: fired(), buildSession: bs, ...more });
const question = (more = {}) => ({ reason: "waiting-on-input", note: "Which of the two?", recommendation: "The first.", setBy: "claude", setAt: ago(4 * HOUR), ...more });
const landed = { id: "z", status: "ready-for-testing", title: "Z", deployCommit: "c" };
const hold = { dependsOnItemIds: ["z"], blocked: { reason: "waiting-on-dependency", note: "Waiting for: Z.", setBy: "build-order", setAt: ago(HOUR).toISOString() } };
const slice = (n) => ({ sliceGroup: { id: "t", title: "Big", slice: n, of: 3, itemIds: ["t", "t2", "t3"] } });

// [fields of the ticket, more tickets, the project]
const KINDS = {
  "a plain ticket": [{}],
  "flagged with a build's question": [built(reported("done"), { blocked: question() })],
  "flagged, and answered in the very run that finds it due": [built(reported("done"), { blocked: question({ setAt: new Date(DUE - MIN) }) })],
  "held for a ticket that has landed": [hold, [landed]],
  "held for a ticket still in Backlog": [hold, [{ ...landed, status: "backlog", deployCommit: null, blocked: { reason: "needs-decision", note: "x" } }]],
  "its last build found no Fable": [built(reported("error", { errorMessage: "fable-unavailable" }), { model: "fable" })],
  "flagged for a missing model by the old rules": [built(reported("done"), { blocked: { reason: "model-unavailable", note: "x", setAt: ago(4 * HOUR) } })],
  "cut into slices": [slice(1), [{ id: "t2", ...off, ...slice(2) }, { id: "t3", ...off, ...slice(3) }]],
  "its last build ended on a usage limit": [built(reported("error", { errorMessage: "usage-limit: sonnet; resets unknown", reportedAt: ago(3 * MIN), finishedAt: ago(3 * MIN) }))],
  "its last build lacked a tool, and the project has its own Routine now": [built(reported("error"), { blocked: { reason: "tools-unavailable", note: "x", setAt: ago(4 * HOUR) } }), [], { routineBoundAt: ago(HOUR) }],
  "flagged as never ran by the old rules": [built(reported("done"), { blocked: { reason: "waiting-on-input", kind: "never-ran", setBy: "self-heal", note: "x", setAt: ago(4 * HOUR) } })],
  "its last build stopped with nothing, and a person replied": [built(reported("done"), { notes: [{ author: "a@ph.example", text: "Take the first one.", at: ago(HOUR) }] }), [], {}, 1],
  "its last session died": [built({ attemptId: "a1", phase: "building", heartbeatAt: ago(4 * HOUR) })],
  "its last session never sent a heartbeat": [built(null, { lastFire: fired({ at: ago(HOUR) }) })],
  "its last fire is still to be retried": [{ lastFire: fired({ status: "retrying", sessionId: null, at: ago(40 * MIN), nextAttemptAt: ago(MIN), httpStatus: 503 }) }],
  "queued behind a ticket that has landed": [{ queuedAfter: { itemId: "z", title: "Z", at: ago(HOUR), requested: true } }, [landed]],
  "left for after a release that has merged": [{ buildAfterTrain: true }],
  "asked for, and never started": [{ rebuildRequestedAt: ago(HOUR) }],
};

(async () => {
  await test("the steps are main()'s, and every one of them can be run here", () => {
    for (const n of STEPS) assert.strictEqual(typeof auto[n], "function", `${n} is not exported: export it, or say in NOT_HERE why it starts no ticket`);
    assert.ok(STEPS.length >= 13 && STEPS.indexOf("sweepScheduledBuilds") > STEPS.indexOf("sweepAutoAnswers"), STEPS.join(", "));
  });

  for (const [name, [fields, more = [], project = {}, had = 0]] of Object.entries(KINDS)) {
    const mine = ["t", ...more.filter((c) => c.sliceGroup).map((c) => c.id)];
    await test(`off, ${name}: no project write before, at or after its time, one comment, and it waits for Ready for Dev`, async () => {
      reset([{ id: "t", ...off, ...fields }, ...more], project);
      for (const t of BEFORE) assert.strictEqual(await run(DUE + t), null, `${t / MIN} min`);
      const flag = card("t").blocked;
      for (const t of AFTER) {
        assert.strictEqual(await run(DUE + t), null, `+${t / MIN} min: nothing is asked for, not even an empty list`);
        for (const id of mine) {
          const c = card(id);
          assert.deepStrictEqual([c.status, c.scheduledBuildAt, c.scheduledRun && c.scheduledRun.state, c.rebuildRequestedAt || null, st.awaitsReadyForDev(c)], ["backlog", null, "ready", null, true], `${id} at +${t / MIN} min`);
          assert.strictEqual(notes(id).length, 1 + (id === "t" ? had : 0), `${id}: ${JSON.stringify(notes(id))}`);
          assert.match(notes(id).at(-1), /^Due now: .*\nNext: click Ready for Dev to start the build\.$/);
        }
      }
      if (flag && flag.reason !== "waiting-on-dependency") assert.deepStrictEqual(card("t").blocked, flag, "a flag stays for a person");
      if (fields.dependsOnItemIds) assert.deepStrictEqual([card("t").blocked, card("t").dependsOnItemIds], [null, ["z"]]);
      assert.deepStrictEqual([card("other").rebuildRequestedAt, card("other").lastFire, notes("other")], [undefined, undefined, []], "the unrelated ticket is left alone");
    });
    // The same ticket with it on, or with no stored value: at its time, once, and only that ticket.
    if (name === "held for a ticket still in Backlog") continue; // kept waiting: "Held, dropped, expired"
    await test(`on, ${name}: not before its time, then once, and no other ticket`, async () => {
      for (const autoBuild of [true, undefined]) {
        const on = (c) => ({ ...c, ...off, autoBuild });
        reset([on({ id: "t", ...fields }), ...more.map((c) => (c.sliceGroup ? on(c) : c))], project);
        for (const t of BEFORE) assert.strictEqual(await run(DUE + t), null, `${t / MIN} min, auto-build ${autoBuild}`);
        assert.deepStrictEqual((await run(DUE + MIN) || []).slice().sort(), mine, `auto-build ${autoBuild}`);
      }
    });
  }

  // ── The backstop, and the paths that are not steps of the job ────────────
  await test("a request already made in this run is taken back: alone, nothing is written; with another ticket's, only that one is sent", async () => {
    const answered = built(reported("done"), { blocked: question() });
    for (const also of [false, true]) {
      reset([{ id: "t", ...answered }, ...(also ? [{ id: "u", ...answered }] : [])]);
      clock = DUE + MIN;
      await auto.sweepAutoAnswers(clock); // no schedule yet: both are asked for
      set("backlogItems/t", off);         // a person sets one that is already due, in between
      await auto.sweepScheduledBuilds(clock);
      asked = []; await auto.flushBuildRequests();
      assert.deepStrictEqual([asked.length, get("projects/P1").notifyItemIds], also ? [1, ["u"]] : [0, undefined]);
      assert.ok(!card("t").rebuildRequestedAt);
    }
  });

  await test("start hold: a ticket whose fire failed within 3 hours is not held, tried or released once it waits for Ready for Dev", async () => {
    const failed = (id) => ({ itemId: id, projectId: "P1", model: "standard", n: 3, firstAt: ago(2 * HOUR), lastAt: ago(HOUR), status: 503, message: "" });
    const record = (open) => ({ routines: { build_console: { kind: "build", account: "console", openedAt: open ? ago(HOUR) : null, fails: open ? [failed("t"), failed("u")] : [], starts: {} } } });
    const fire = fired({ status: "failed", sessionId: null, at: ago(HOUR), httpStatus: 503 });
    for (const more of [{}, { startHold: { routine: "build_console", since: ago(HOUR), cause: "x" } }]) {
      reset([{ id: "t", ...off, lastFire: fire, ...more }]); set("systemStatus/routineStarts", record(true));
      for (const t of [...BEFORE, MIN, 11 * MIN, 22 * MIN]) assert.strictEqual(await run(DUE + t), null, `${t / MIN} min`);
      assert.ok(!card("t").startHold);
      set("systemStatus/routineStarts", record(false)); // sessions start again
      assert.strictEqual(await run(DUE + 24 * MIN), null, "and it is not among those released");
      assert.strictEqual(notes("t").length, 1);
    }
    // A person started it since, and that fire failed: held and tried like any other.
    reset([{ id: "t", lastFire: { ...fire, at: new Date(DUE + 2 * MIN) }, scheduledRun: { state: "started", at: new Date(DUE), settledAt: new Date(DUE) } }]);
    set("systemStatus/routineStarts", record(true));
    const ask = await run(DUE + 20 * MIN);
    assert.ok(card("t").startHold && ask && ask[0] === "t");
    // The rule itself.
    const c = (more) => ({ id: "t", projectId: "P1", status: "backlog", lastFire: fire, ...more });
    const records = { build_console: { ...rs.load(record(true)).build_console, cause: "x" } };
    const lists = (card_, held) => { const p = rs.holdPlan({ records, cards: [card_], held: held ? [card_] : [], now: DUE + 20 * MIN }); return [p.hold.length, p.probes.length, p.release.length]; };
    const ready = { scheduledRun: { state: "ready", at: new Date(DUE), settledAt: new Date(DUE) } };
    assert.deepStrictEqual([lists(c()), lists(c(ready)), lists(c({ ...ready, startHold: { cause: "x" } }), true)], [[1, 1, 0], [0, 0, 0], [0, 0, 0]]);
  });

  await test("a dependency that lands after the time: a person's own flag stays, with no build; the hold a person's Ready for Dev put there is released", async () => {
    const flag = { reason: "waiting-on-input", note: "Waiting for the copy from marketing", setBy: "a@ph.example", setAt: ago(HOUR).toISOString() };
    const ready = { dependsOnItemIds: ["z"], scheduledRun: { state: "ready", at: new Date(DUE), settledAt: new Date(DUE) } };
    for (const status of ["backlog", "ready-for-testing"]) {
      reset([{ id: "t", ...ready, blocked: flag }, { ...landed, status }]);
      for (const t of [2 * MIN, 4 * MIN]) assert.strictEqual(await run(DUE + t), null);
      assert.deepStrictEqual([card("t").blocked, notes("t")], [flag, []], status);
      set("backlogItems/z", { status: "ready-for-testing" }); // it lands later: still a person's flag
      await auto.releaseDependents(new Map([["P1", { ids: new Set(["z"]), project: { id: "P1", name: "P" } }]]));
      assert.strictEqual(await run(DUE + 6 * MIN), null);
      assert.deepStrictEqual(card("t").blocked, flag);
    }
    // Before its time: with it off the flag stays too. With it on, a plain flag whose tickets have
    // landed is a wait that is over: left on, it would hold the start until it expired as missed.
    for (const autoBuild of [false, true, undefined]) {
      reset([{ id: "t", ...off, autoBuild, dependsOnItemIds: ["z"], blocked: flag }, landed]);
      assert.strictEqual(await run(DUE - 10 * MIN), null);
      assert.deepStrictEqual(card("t").blocked, autoBuild === false ? flag : null);
      assert.deepStrictEqual([await run(DUE + MIN), await run(DUE + 3 * MIN)], autoBuild === false ? [null, null] : [["t"], null]);
    }
    // Ready for Dev records the click (state "started", notify-fanout.test.js) and then holds it.
    const sent = { ...ready, scheduledRun: { ...ready.scheduledRun, state: "started" } };
    reset([{ id: "t", ...sent, blocked: hold.blocked }, landed]);
    assert.deepStrictEqual(await run(DUE + 2 * MIN), ["t"], "clicked, held, landed: it builds");
    reset([{ id: "t", ...sent, queuedAfter: { itemId: "z", title: "Z", at: new Date(DUE + MIN), requested: true } }, landed]);
    assert.deepStrictEqual(await run(DUE + 2 * MIN), ["t"], "clicked, queued, landed: it builds");
    reset([{ id: "t", ...sent, usageLimit: { since: new Date(DUE + MIN), models: ["standard"], accounts: {} } }]);
    assert.deepStrictEqual(await run(DUE + 30 * MIN), ["t"], "clicked, stopped by a limit that has lifted: it builds");
    // The same marks on a ticket nobody has sent, however they got there: taken off, no build.
    for (const mark of [{ blocked: hold.blocked }, { queuedAfter: { itemId: "z", title: "Z", at: new Date(DUE + MIN), requested: true } }, { buildAfterTrain: true }, { rebuildRequestedAt: new Date(DUE - HOUR) }, { usageLimit: { since: new Date(DUE + MIN), models: ["standard"], accounts: {} } }]) {
      reset([{ id: "t", ...ready, ...mark }, landed]);
      for (const t of [30, 32]) assert.strictEqual(await run(DUE + t * MIN), null, Object.keys(mark)[0]);
      const k = Object.keys(mark)[0];
      assert.deepStrictEqual([!!card("t")[k], notes("t")], [false, []], `${k} is gone, with no comment`);
    }
  });

  await test("a late patch that is refused, or a send-back given a time: no rebuild; without a schedule it is rebuilt as before", async () => {
    const project = { id: "P1", name: "P" }, ready = { scheduledRun: { state: "ready", at: new Date(DUE), settledAt: new Date(DUE) } };
    const plan = (item) => { const p = auto.selfHealPlan({ status: "backlog", patchReady: true, ...item }, project, "why"); return [p.action, p.sentence]; };
    assert.deepStrictEqual(plan(ready), ["schedule", "It is not rebuilt by itself: it waits for Ready for Dev."]);
    assert.deepStrictEqual(plan(off), ["schedule", "It is not rebuilt by itself: it waits for Ready for Dev."]);
    assert.deepStrictEqual(plan({ ...off, autoBuild: true }), ["schedule", "It is rebuilt at its scheduled time."]);
    assert.strictEqual(plan({})[0], "rebuild");
    const closing = auto.selfHealPlan({ status: "backlog", patchReady: true, ...ready }, { ...project, trainLocked: true }, "why");
    assert.deepStrictEqual([closing.action, closing.fields], ["schedule", {}], "a closing release leaves no mark to start it from later");
    assert.strictEqual(auto.selfHealPlan({ status: "backlog", patchReady: true }, { ...project, trainLocked: true }, "why").action, "defer");
    for (const [fields, want] of [[ready, null], [off, null], [{ ...off, autoBuild: true }, null], [{}, ["t"]]]) {
      reset([{ id: "t", ...fields }]); clock = DUE - 5 * MIN;
      await auto.rebuildSentBack({ id: "t", ...card("t") }, project);
      assert.deepStrictEqual(await run(clock, []), want);
    }
  });

  // ── A person's send while the release is closing ─────────────────────────
  // The answer as the board writes it (app.js → saveAnswered): the flag off, and heldAnswer's marks.
  const answer = (id, all, blockedFor) => {
    const cards = all.map((x) => ({ id: x, ...card(x) }));
    const held = st.heldAnswer(cards.find((c) => c.id === id), cards, blockedFor);
    set(`backlogItems/${id}`, { blocked: null, blockedClearedAt: new Date(clock) });
    for (const w of held.writes) set(`backlogItems/${w.id}`, w.fields);
    return held;
  };
  const LOCKED = { trainLocked: true }, run0 = { state: "ready", at: new Date(DUE), by: "a@ph.example", settledAt: new Date(DUE), reason: null };
  const outcome = (id, project) => auto.deferredBuildOutcome({ id, ...card(id) }, { id: "P1", name: "P", ...project });

  await test("an Answer on a due ticket while the release is closing: held until the merge, then built once, only that ticket; a mark nobody sent is taken off", async () => {
    const waits = built(reported("done"), { scheduledRun: run0, blocked: question() });
    reset([{ id: "t", ...waits }], LOCKED); clock = DUE + MIN;
    const held = answer("t", ["t", "other"]);
    assert.deepStrictEqual(held, { why: "held", writes: [{ id: "t", fields: { buildAfterTrain: true, "scheduledRun.state": "started" } }] });
    assert.strictEqual(new Date(card("t").scheduledRun.at).getTime(), DUE, "the planned time stays: a task every 2 weeks counts from it");
    assert.strictEqual(outcome("t", LOCKED), "wait");
    for (const t of [2, 4, 90]) {
      assert.strictEqual(await run(DUE + t * MIN), null, "closing");
      assert.strictEqual(card("t").buildAfterTrain, true, "the hold survives");
    }
    set("projects/P1", { trainLocked: false });
    assert.strictEqual(outcome("t", {}), "build");
    assert.deepStrictEqual([await run(DUE + 92 * MIN), card("t").buildAfterTrain], [["t"], false]);
    reset([{ id: "t", ...waits, blocked: null, buildAfterTrain: true }], LOCKED);
    assert.strictEqual(outcome("t", LOCKED), "clear");
    assert.strictEqual(await run(DUE + 2 * MIN), null);
    set("projects/P1", { trainLocked: false });
    assert.deepStrictEqual([await run(DUE + 4 * MIN), card("t").buildAfterTrain, st.awaitsReadyForDev(card("t"))], [null, false, true]);
  });

  await test("the same Answer on a slice nobody has sent takes the other unsent slices along; a flagged or sent one is left", async () => {
    const flag = question({ setBy: "a@ph.example" });
    reset([{ id: "t", scheduledRun: run0, blocked: flag, ...slice(1) }, { id: "t2", scheduledRun: run0, ...slice(2) }, { id: "t3", scheduledRun: run0, blocked: flag, ...slice(3) }], LOCKED); clock = DUE + MIN;
    answer("t", ["t", "t2", "t3", "other"]);
    assert.strictEqual(await run(DUE + 2 * MIN), null);
    set("projects/P1", { trainLocked: false });
    assert.deepStrictEqual((await run(DUE + 4 * MIN)).slice().sort(), ["t", "t2"]);
    assert.ok(st.awaitsReadyForDev(card("t3")));
    const sent = { id: "t", status: "backlog", scheduledRun: run0, lastFire: fired(), ...slice(1) };
    assert.deepStrictEqual(st.heldAnswer(sent, [{ id: "t2", status: "backlog", scheduledRun: run0, ...slice(2) }]).writes.map((w) => w.id), ["t"], "a slice built before sends only itself, as Ready for Dev does");
  });

  await test("the same Answer from someone who may not start it, before its time, on an ordinary ticket, and on a fix for the closing release", async () => {
    const waits = { scheduledRun: run0, blocked: question(), ownerEmail: "sam@ph.example" };
    reset([{ id: "t", ...waits }], LOCKED); clock = DUE + MIN;
    assert.deepStrictEqual(answer("t", ["t"], () => true), { why: "owner", writes: [] });
    set("projects/P1", { trainLocked: false });
    assert.strictEqual(await run(DUE + 2 * MIN), null);
    assert.ok(st.awaitsReadyForDev(card("t")), "it still waits for its owner");
    for (const autoBuild of [false, true]) {
      reset([{ id: "t", ...off, autoBuild, blocked: question() }], LOCKED); clock = DUE - 10 * MIN;
      assert.deepStrictEqual(answer("t", ["t"]), { why: "timed", writes: [] });
      assert.strictEqual(await run(DUE + MIN), null, "due, and the release is still closing");
      set("projects/P1", { trainLocked: false });
      assert.deepStrictEqual(await run(DUE + 3 * MIN), autoBuild ? ["t"] : null);
      assert.strictEqual(st.awaitsReadyForDev(card("t")), !autoBuild);
    }
    assert.deepStrictEqual(st.heldAnswer({ id: "t", status: "backlog" }), { why: "held", writes: [{ id: "t", fields: { buildAfterTrain: true } }] }, "no schedule: as before");
    const fix = { id: "f", status: "backlog", scheduledRun: { ...run0, state: "started" }, buildAfterTrain: true, releaseFix: { itemIds: ["r"] } }, r = { id: "r", projectId: "P1", status: "ready-to-publish", deployCommit: "c" };
    assert.strictEqual(auto.deferredBuildOutcome(fix, { id: "P1", ...LOCKED }, [r]), "build", "it is not held by the release it fixes");
    // The words of the dialog.
    const s = { ...off, ownerEmail: "sam@ph.example" };
    assert.match(st.heldAnswerText({ ...s, autoBuild: true }, "timed"), /stays scheduled for Tue 29 Dec 2026, 12:00 pm AEDT and builds by itself then/);
    assert.match(st.heldAnswerText(s, "timed"), /and then waits for Ready for Dev\.$/);
    assert.match(st.heldAnswerText(s, "timed", { paused: true }), /paused/);
    const { ownerFireBlock } = await import("../public/js/owner-fire.js");
    const says = (viewer) => st.heldAnswerText(s, "owner", { ownerWhy: ownerFireBlock(s, viewer).message });
    assert.match(says({ email: "ada@ph.example" }), /still waits for Ready for Dev\. Agent ticket owned by sam@ph\.example\..*only they can start it/);
    assert.match(says({ email: "sam@ph.example", hasBinding: false }), /still waits for Ready for Dev\..*you haven't set up your personal Claude Routine yet/);
    assert.match(st.heldAnswerText(s, "held"), /built automatically as soon as the train merges/);
  });

  await test("Ready for Dev held by a dependency, a queue or a usage limit that lets go while the release is closing: built after the merge", async () => {
    const sent = { scheduledRun: { ...run0, state: "started" }, dependsOnItemIds: ["z"] }; // as the trigger records the click
    for (const mark of [{ blocked: hold.blocked }, { queuedAfter: { itemId: "z", title: "Z", at: new Date(DUE + MIN), requested: true } }, { usageLimit: { since: new Date(DUE + MIN), models: ["standard"], accounts: {} } }]) {
      const k = Object.keys(mark)[0];
      reset([{ id: "t", ...sent, ...mark }, landed], LOCKED);
      for (const t of [30, 32]) assert.strictEqual(await run(DUE + t * MIN), null, k);
      assert.strictEqual(card("t").buildAfterTrain, true, `${k}: held for the merge`);
      set("projects/P1", { trainLocked: false });
      assert.deepStrictEqual(await run(DUE + 34 * MIN), ["t"], k);
    }
  });

  await test("a refused click started nothing, so the ticket still waits; a real start ends the wait for good", () => {
    const c = { status: "backlog", scheduledRun: { state: "ready", at: new Date(DUE), settledAt: new Date(DUE) } }, later = new Date(DUE + MIN);
    assert.ok(st.awaitsReadyForDev({ ...c, lastFire: { status: "refused", at: later } }));
    assert.strictEqual(st.onceRun({ id: "t", ...c, lastFire: { status: "refused", at: later } }).state, "ready");
    assert.ok(!st.awaitsReadyForDev({ ...c, lastFire: { status: "started", at: later } }));
    assert.ok(!st.awaitsReadyForDev({ ...c, scheduledRun: { ...c.scheduledRun, state: "started" }, lastFire: { status: "refused", at: later } }), "started, then a refused click");
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
