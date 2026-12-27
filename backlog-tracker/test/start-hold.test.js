// Builds that do not start: hold, one try every 10 minutes, release in build order,
// and one message per spell (jUQnp7cYd87YmNPZBYnM, 27 Dec 2026). The REAL sweeps of
// run-backlog-automation.js run every 2 minutes on a simulated clock over an in-memory
// Firestore; a stand-in for functions/index.js answers the build requests they make,
// and the real stage trigger rules record the time. No network or credentials.
//
// Run with:  node test/start-hold.test.js
"use strict";
const assert = require("assert");
const Module = require("module");
const { auto, set, get, clear, docs } = require("./firestore-rest-stub");
const rs = require("../functions/routine-starts");
const { preflightPlan } = require("../functions/build-preflight");
const { cardState, startAttention, needsAttention } = require("../functions/card-state");
const flow = require("../functions/flow-metrics");

const stubs = {
  "firebase-functions/v2/firestore": { onDocumentUpdated: (o, h) => h, onDocumentWritten: (o, h) => (typeof o === "function" ? o : h) },
  "firebase-functions/params": { defineSecret: () => ({ value: () => "" }) },
  "firebase-functions/logger": { info() {}, warn() {}, error() {}, debug() {} },
  "firebase-functions/v2/https": { onRequest: (o, h) => h },
  "firebase-admin/app": { initializeApp: () => ({}) },
  "firebase-admin/firestore": { getFirestore: () => ({}), FieldValue: {} },
  "firebase-admin/auth": { getAuth: () => ({}) },
  "google-auth-library": { GoogleAuth: class {} },
};
const load = Module._load;
Module._load = function (req, ...rest) { return Object.prototype.hasOwnProperty.call(stubs, req) ? stubs[req] : load.call(this, req, ...rest); };
let postRoutineNotStarting;
try { ({ postRoutineNotStarting } = require("../functions/index.js").__test); } finally { Module._load = load; }

const MIN = 60 * 1000, HOUR = 60 * MIN;
const T0 = Date.parse("2026-12-24T05:43:00Z"); // 4:43 pm in Sydney
const RealDate = Date;
let clock = T0;
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock); } static now() { return clock; } };
const say = console.log;
console.log = (...a) => { if (!/^\[/.test(String(a[0]))) say(...a); }; // the sweeps' own log

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

// ── The board, the fire function and the Routine ──────────────────────────
let up = () => false;   // does a session on this model start now?
let fires = [];         // {id, at, model}
let posts = [];
let handled = {};
let n = 0;
const card = (id) => get(`backlogItems/${id}`);
const ids = () => [...docs.keys()].filter((k) => k.startsWith("backlogItems/")).map((k) => k.split("/")[1]);
const status = () => get("systemStatus/routineStarts");
const entries = () => startAttention(status(), clock);
const ticket = (id, over = {}) => set(`backlogItems/${id}`, { projectId: "P1", status: "backlog", title: `Ticket ${id}`, createdAt: new Date(T0 - HOUR), statusEnteredAt: new Date(T0 - HOUR).toISOString(), notes: [], stages: [{ stage: "backlog", at: new Date(T0 - HOUR).toISOString() }], ...over });
function reset() { clear(); for (const k of Object.keys(claims)) delete claims[k]; clock = T0; up = () => false; fires = []; posts = []; handled = {}; set("projects/P1", { name: "Console" }); set("projects/P2", { name: "DSP" }); }
function stamp() { for (const id of ids()) { const s = flow.nextStages(card(id), clock); if (s) set(`backlogItems/${id}`, { stages: s }); } }
function fire(id) {
  const model = preflightPlan(card(id), { now: clock }).model, buildAttemptId = `a${++n}`;
  fires.push({ id, at: clock, model });
  set(`backlogItems/${id}`, { buildAttemptId, startRetryAt: null, lastFire: { status: "started", at: new Date(clock), requestedAt: new Date(clock), sessionId: `s${n}`, buildAttemptId, model, account: model === "advanced" ? "advanced" : "shared", firedVia: "shared", httpStatus: 200 } });
  if (up(model)) set(`backlogItems/${id}`, { buildSession: { attemptId: buildAttemptId, phase: "reading", heartbeatAt: new Date(clock + 1000) } });
}
const click = (...list) => { for (const id of list) fire(id); stamp(); };
const claims = {};
const db = {
  collection: (c) => ({ doc: (d) => ({ name: `${c}/${d}`, get: async () => { const v = get(`${c}/${d}`); return { exists: !!v, data: () => v }; } }) }),
  runTransaction: async (fn) => fn({ get: async (ref) => ({ exists: !!claims[ref.name], data: () => claims[ref.name] }), set: (ref, v) => { claims[ref.name] = { sent: { ...(claims[ref.name] || {}).sent, ...v.sent } }; } }),
};
const deliver = (before, after, more = {}) => postRoutineNotStarting({ data: { before: { data: () => before || undefined }, after: { data: () => after || undefined } } },
  { webhookUrl: "https://hooks.example/x", db, waitMs: 0, fetchImpl: async (url, init) => { posts.push({ at: clock, text: JSON.parse(init.body).text }); return { ok: true, status: 200 }; }, ...more });
// One run of the automation, in main()'s order, then what the triggers do.
async function run() {
  clock += 2 * MIN;
  const before = status();
  await auto.sweepRebuildRequests();
  await auto.sweepRoutineStarts(clock);
  await auto.sweepSilentBuildSessions(clock);
  await auto.flushBuildRequests();
  stamp();
  const after = status();
  await deliver(before, after); await deliver(before, after); // delivered twice
  for (const pid of ["P1", "P2"]) {
    const p = get(`projects/${pid}`);
    const asked = Date.parse(p.notifyRequestedAt);
    if (!asked || asked === handled[pid]) continue;
    handled[pid] = asked;
    clock += 5000;
    for (const id of p.notifyItemIds) fire(id);
    clock -= 5000;
  }
  stamp();
}
async function until(when, max) { const end = clock + max; while (clock < end) { await run(); if (when()) return true; } return false; }
const spans = (id) => flow.flowOf(card(id), clock).spans.map((s) => s.stage);

(async () => {
  await test("Test steps 1 to 4: one message, one try every 10 minutes, release in build order, and the wait is Held with its cause", async () => {
    reset();
    ticket("solo");
    click("solo");
    assert.ok(await until(() => entries().length, HOUR), "three failed starts in a row on one ticket are listed");
    assert.strictEqual(fires.length, 3);
    assert.strictEqual(posts.length, 1);
    assert.ok(posts[0].at - (fires[2].at + 6 * MIN) <= 15 * MIN, "within 15 minutes of the failed starts");
    assert.ok(posts[0].at - (T0 + 6 * MIN) <= 20 * MIN, `${(posts[0].at - T0) / MIN} minutes after the first fire`);
    assert.match(posts[0].text, /^Builds are not starting: The console's Routine, since Thu 24 Dec, 4:43 pm Sydney time \(3 tries\)\. Waiting: "Ticket solo"\. The board cannot read why\. Next: check the Routine's model/);
    assert.strictEqual(cardState(card("solo"), {}, clock).state, "start-hold");

    // Four more are sent to build while it is down. Each has its own click, then waits.
    ticket("late", { createdAt: new Date(T0 - 10 * MIN) }); ticket("old", { createdAt: new Date(T0 - 50 * MIN) });
    ticket("dep", { createdAt: new Date(T0 - 55 * MIN), dependsOnItemIds: ["late"] }); ticket("dsp", { projectId: "P2", createdAt: new Date(T0 - 5 * MIN) });
    click("late", "old", "dep", "dsp");
    const from = fires.length, start = clock;
    await until(() => false, 2 * HOUR);
    const tries = fires.slice(from);
    assert.ok(tries.length >= 9 && tries.length <= 12, `one every 10 minutes: ${tries.length} in 2 hours`);
    tries.reduce((a, b) => { assert.ok(b.at - a.at >= 10 * MIN, `${(b.at - a.at) / MIN} min apart`); return b; }, { at: start });
    assert.strictEqual(new Set(tries.map((t) => t.id)).size, 5, "a different ticket each time");
    assert.deepStrictEqual([...new Set(tries.map((t) => t.model))].sort(), ["advanced", "standard"], "and each model has its turn");
    assert.strictEqual(posts.length, 1, "no second message");
    for (const id of ids()) {
      assert.strictEqual(card(id).notes.length, 1, `${id}: one comment, updated in place`);
      assert.match(cardState(card(id), {}, clock).line, /^Held · build sessions do not start/);
    }
    assert.deepStrictEqual(needsAttention(ids().map((id) => ({ id, ...card(id) })), [{ id: "P1" }, { id: "P2" }], clock), [], "listed once, for the Routine");

    // It works again.
    const down = clock, last = fires.length;
    up = () => true;
    assert.ok(await until(() => fires.length >= last + 5, 20 * MIN), JSON.stringify(fires.slice(last)));
    const [probe, ...rest] = fires.slice(last);
    assert.ok(rest[rest.length - 1].at - probe.at <= 5 * MIN, "the rest within a few minutes of the first start");
    const order = rest.map((r) => r.id).filter((id) => id !== "dsp"), build = ["solo", "late", "dep", "old"].filter((id) => id !== probe.id);
    assert.deepStrictEqual(order, build, "what a ticket depends on first, then the oldest");
    await run();
    assert.deepStrictEqual(entries(), []);
    for (const id of ids()) {
      assert.strictEqual(card(id).startHold, null, id);
      assert.strictEqual(cardState(card(id), {}, clock).state, "building", id);
    }
    assert.strictEqual(fires.length, last + 5, "each started once");

    // Test step 4: the wait is Held, from the first try, and says why.
    const f = flow.flowOf(card("solo"), clock), held = f.spans.find((s) => s.stage === "held");
    assert.deepStrictEqual(spans("solo").slice(0, 2), ["backlog", "held"]);
    assert.strictEqual(held.from, T0, "from the first try, not from when it was listed");
    assert.match(held.who, /^Build sessions do not start\. The board cannot read why\.$/);
    assert.ok(held.ms >= down - T0 - 10 * MIN);
    assert.ok(f.spans.filter((s) => s.stage === "starting").reduce((t, s) => t + s.ms, 0) <= 10 * MIN, "Session start is the last few minutes only");
    const row = flow.flowReport(ids().map((id) => ({ id, ...card(id) })), { now: clock }).stages.find((s) => s.stage === "held");
    assert.ok(row.notStarted.hours > 2 && /do not start/.test(row.notStarted.cause));

    // A new spell is a new message.
    up = () => false;
    ticket("again"); ticket("again2"); click("again", "again2");
    await until(() => posts.length > 1, HOUR);
    assert.strictEqual(posts.length, 2);
    assert.match(posts[1].text, /Waiting: "Ticket again", "Ticket again2"\./);
  });

  await test("two tickets of one click are listed, told and held within 15 minutes of the click", async () => {
    reset(); ticket("t1"); ticket("t2"); click("t1", "t2");
    await until(() => posts.length, HOUR);
    assert.ok(posts[0].at - T0 <= 15 * MIN);
    assert.ok(card("t1").startHold && card("t2").startHold);
  });

  await test("one model does not start and the other does: tickets go to the one that does, and nothing is held for long", async () => {
    reset(); up = (m) => m === "advanced";
    ticket("t1"); ticket("t2"); ticket("t3"); click("t1", "t2", "t3");
    assert.ok(await until(() => ids().every((id) => flow.flowStage(card(id), clock) === "building"), 30 * MIN));
    assert.deepStrictEqual(fires.slice(3).map((x) => x.model), ["advanced", "advanced", "advanced"]);
    assert.strictEqual(fires.length, 6);
  });

  await test("a personal Routine that does not start holds only its own tickets", async () => {
    reset(); ticket("mine"); ticket("mine2"); ticket("t1");
    const own = { status: "started", at: new Date(T0), sessionId: "s", model: "standard", account: "member:sam@ph.example", firedVia: "owner" };
    for (const id of ["mine", "mine2"]) set(`backlogItems/${id}`, { ownerEmail: "sam@ph.example", buildAttemptId: `x${id}`, lastFire: { ...own, buildAttemptId: `x${id}` } });
    up = () => true; click("t1");
    for (let i = 0; i < 4; i++) await run();
    assert.ok(card("mine").startHold && card("mine2").startHold);
    assert.ok(!card("t1").startHold);
    assert.ok(!JSON.stringify(card("mine").startHold.cause).includes("sam@"), "no address on the ticket");
  });

  await test("no ticket stays held for another reason's sake, or when the entry goes without a start", async () => {
    const down = async () => { reset(); for (const id of ["t1", "t2", "t3"]) ticket(id); click("t1", "t2", "t3"); await until(() => card("t3").startHold, HOUR); };
    await down();
    set("backlogItems/t1", { blocked: { reason: "waiting-on-input", note: "x" } }); set("backlogItems/t2", { status: "archived" }); set("backlogItems/t3", { usageLimit: { since: new Date(clock), models: ["standard"], resetsAt: null } });
    const n0 = fires.length;
    await run();
    for (const id of ids()) assert.strictEqual(card(id).startHold, null, id);
    assert.strictEqual(fires.length, n0, "and none of them is built by it");
    // The record is gone (nothing tried for a day, or its tickets left): the held ones are asked for again.
    await down();
    set("systemStatus/routineStarts", { routines: {} });
    clock += 4 * HOUR;
    for (const id of ids()) set(`backlogItems/${id}`, { lastFire: { ...card(id).lastFire, at: new Date(clock - 4 * HOUR) } });
    await run();
    for (const id of ids()) assert.strictEqual(card(id).startHold, null, id);
    assert.deepStrictEqual(fires.slice(-3).map((x) => x.id), ["t1", "t2", "t3"]);
    // A closing release still comes first.
    await down();
    set("projects/P1", { trainLocked: true });
    const n1 = fires.length;
    await until(() => false, 30 * MIN);
    assert.strictEqual(fires.length, n1, "no try while the release is closing");
    set("systemStatus/routineStarts", { routines: {} }); clock += 4 * HOUR;
    await run();
    assert.deepStrictEqual([card("t1").startHold, card("t1").buildAfterTrain], [null, true]);
  });

  await test("a person's click goes through, and counts as the try", async () => {
    reset(); for (const id of ["t1", "t2", "t3"]) ticket(id); click("t1", "t2", "t3"); await until(() => card("t3").startHold, HOUR);
    clock = Math.max(...fires.map((x) => x.at)) + 9 * MIN;
    const n0 = fires.length, at = clock;
    click("t2");
    await until(() => fires.length > n0 + 1, HOUR);
    assert.ok(fires[n0 + 1].at - at >= 10 * MIN, "the next try is 10 minutes after the click");
    assert.strictEqual(cardState(card("t2"), {}, clock).state, "start-hold");
  });

  await test("Test step 5 and the post itself: no channel, no message and nothing claimed; a post that fails is tried 3 times; a deploy record sends none", async () => {
    reset();
    const rec = (over = {}) => ({ routines: { build_console: { kind: "build", account: "console", label: "The console's Routine", openedAt: new Date(T0 + HOUR), since: new Date(T0), tries: 6, cause: "Cause: Claude refused the Routine's token (401).", action: "Next: give this Routine a new token.", starts: {},
      fails: Array.from({ length: 7 }, (_, i) => ({ itemId: `t${i}`, model: "standard", n: 1, firstAt: new Date(T0), lastAt: new Date(T0) })), ...over } } });
    for (let i = 0; i < 7; i++) ticket(`t${i}`);
    assert.deepStrictEqual(await deliver(null, rec(), { webhookUrl: "" }), [{ id: "build_console", posted: false }]);
    assert.deepStrictEqual([posts.length, claims], [0, {}]);
    let calls = 0;
    const [r] = await deliver(null, rec(), { fetchImpl: async () => { calls++; if (calls < 3) throw new Error("down"); return { ok: true, status: 200 }; } });
    assert.deepStrictEqual([r.posted, calls], [true, 3]);
    assert.match(r.text, /Waiting: "Ticket t0", "Ticket t1", "Ticket t2", "Ticket t3", "Ticket t4" and 2 more\. Cause: Claude refused the Routine's token \(401\)\. Next: give this Routine a new token\./);
    assert.deepStrictEqual(await deliver(rec(), rec({ tries: 7 })), [], "an update of the same spell");
    assert.deepStrictEqual(await deliver(null, rec({ kind: "deploy", openedAt: new Date(T0 + 2 * HOUR) })), []);
    assert.deepStrictEqual(rs.openedSpells(rec(), rec({ openedAt: null })), []);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
