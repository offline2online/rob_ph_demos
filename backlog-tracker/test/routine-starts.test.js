// Sessions that cannot start (GLSHHTwOUCcuz7VshLUF, 24 Dec 2026): counted per
// ticket and per Routine, one Needs attention entry per Routine, cleared by the
// first heartbeat, and one retry note per card however many tries. The pure
// rules (functions/routine-starts.js), then the REAL sweeps of
// run-backlog-automation.js over an in-memory Firestore. What the fire writes on
// the card is in notify-fanout.test.js. No network or credentials.
//
// Run with:  node test/routine-starts.test.js
"use strict";
const assert = require("assert");
const { auto, set, get, clear } = require("./firestore-rest-stub");
const rs = require("../functions/routine-starts");
const usageLimits = require("../functions/usage-limits");
const { startAttention, needsAttention, waitingOnMe, usageLimitTag } = require("../functions/card-state");

const MIN = 60 * 1000, HOUR = 60 * MIN;
const T0 = Date.parse("2026-12-24T05:43:00Z"); // 4:43 pm in Sydney
const iso = (ms) => new Date(ms).toISOString();
let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

let attempts = 0;
// What functions/index.js leaves on the card when the endpoint ACCEPTS a fire.
function accepted(id, at, over = {}) {
  const buildAttemptId = `attempt${++attempts}`;
  set(`backlogItems/${id}`, { buildAttemptId, startRetryAt: null, lastFire: { status: "started", at: new Date(at), sessionId: `s${attempts}`, sessionUrl: `https://claude.ai/code/s${attempts}`, buildAttemptId, model: "standard", account: "shared", firedVia: "shared", httpStatus: 200, ...over } });
  return buildAttemptId;
}
function refused(id, at, over = {}) {
  set(`backlogItems/${id}`, { lastFire: { status: "retrying", at: new Date(at), sessionId: null, error: "Routine fire endpoint responded with status 503", detail: "overloaded", httpStatus: 503, model: "standard", account: "shared", firedVia: "shared", nextAttemptAt: new Date(at + 5 * MIN), ...over } });
}
const beat = (id, attemptId, at) => set(`backlogItems/${id}`, { buildSession: { attemptId, phase: "reading", heartbeatAt: new Date(at) } });
const ticket = (id, over = {}) => set(`backlogItems/${id}`, { projectId: "P1", status: "backlog", title: `Ticket ${id}`, statusEnteredAt: iso(T0 - HOUR), notes: [], ...over });
function reset() { clear(); set("projects/P1", { name: "Console" }); set("projects/P2", { name: "DSP" }); }
const status = () => get("systemStatus/routineStarts");
const entries = (now, opts) => startAttention(status(), now, opts);
const autoNotes = (id) => (get(`backlogItems/${id}`).notes || []).filter((n) => n.author === "backlog-automation").map((n) => n.text);
async function sweep(now) { await auto.sweepRoutineStarts(now); await auto.sweepSilentBuildSessions(now); }

(async () => {
  await test("Test step 1: three failed starts in a row on one ticket are one entry; a fourth try updates it; the first heartbeat clears it, a session id alone does not", async () => {
    reset(); ticket("t1");
    let at = T0;
    for (let n = 1; n <= 3; n++) {
      accepted("t1", at);
      await sweep(at + 5 * MIN);
      assert.strictEqual(entries(at + 5 * MIN).length, 0, `try ${n} still has its 6 minutes`);
      await sweep(at + 7 * MIN);
      await sweep(at + 9 * MIN); // the same fire seen again counts once
      assert.strictEqual(entries(at + 9 * MIN).length, n === 3 ? 1 : 0, `after ${n}`);
      at += 20 * MIN;
    }
    let [e] = entries(at);
    assert.match(e.line, /^Builds are not starting · since Thu 24 Dec, 4:43 pm Sydney time · 3 tries\. The board cannot read why\. Next: check the Routine's model and its usage limit, the Routine's token, and its environment\.$/);
    assert.deepStrictEqual([e.kind, e.title, e.waitingOn, e.projectId, e.state], ["routine", "The console's Routine", "decision", "P1", "not-starting"]);
    assert.ok(at - T0 <= HOUR, "within the hour");
    const start = accepted("t1", at); // accepted again: an id, and no more
    await sweep(at + MIN);
    assert.strictEqual(entries(at + MIN).length, 1, "a session id alone does not clear it");
    await sweep(at + 7 * MIN);
    [e] = entries(at + 7 * MIN);
    assert.strictEqual(entries(at + 7 * MIN).length, 1, "updated, not added");
    assert.match(e.line, /since Thu 24 Dec, 4:43 pm Sydney time · 4 tries/);
    // A late first heartbeat of that same session is a start too.
    beat("t1", start, at + 8 * MIN);
    await sweep(at + 9 * MIN);
    assert.deepStrictEqual(entries(at + 9 * MIN), []);
  });

  await test("the pre-flight moves a ticket between Standard and Advanced: still one entry, and the third failure opens it", async () => {
    reset(); ticket("t1");
    for (const [i, m] of ["advanced", "standard", "advanced"].entries()) { accepted("t1", T0 + i * 7 * MIN, { model: m, account: m === "advanced" ? "advanced" : "shared" }); await sweep(T0 + i * 7 * MIN + 6 * MIN + 1000); }
    assert.strictEqual(entries(T0 + 30 * MIN).length, 1);
    assert.match(entries(T0 + 30 * MIN)[0].line, /· 3 tries\./);
    // One model starting is enough here: the other has not failed three times itself.
    const id = accepted("t1", T0 + 30 * MIN); beat("t1", id, T0 + 31 * MIN);
    await sweep(T0 + 32 * MIN);
    assert.deepStrictEqual(entries(T0 + 32 * MIN), []);
  });

  await test("Test step 2: failed starts on two tickets of one Routine within an hour are one entry, not two; further apart they are none", async () => {
    reset(); ticket("t1"); ticket("t2", { projectId: "P2" }); ticket("t3");
    for (const [i, id] of ["t1", "t2", "t3"].entries()) accepted(id, T0 + i * MIN);
    await sweep(T0 + 10 * MIN);
    assert.strictEqual(entries(T0 + 10 * MIN).length, 1);
    assert.match(entries(T0 + 10 * MIN)[0].line, /· 3 tries\./);
    assert.strictEqual(entries(T0 + 10 * MIN, { projectId: "P2" }).length, 1, "each project it failed for has it");
    assert.strictEqual(entries(T0 + 10 * MIN, { projectId: "P9" }).length, 0);
    reset(); ticket("t1"); ticket("t2");
    accepted("t1", T0); await auto.sweepRoutineStarts(T0 + 7 * MIN);
    accepted("t2", T0 + 61 * MIN); await auto.sweepRoutineStarts(T0 + 68 * MIN);
    assert.deepStrictEqual(entries(T0 + 68 * MIN), []);
  });

  await test("a member's own Routine has its own entry, seen by that member and admins; it never opens one for another Routine", async () => {
    reset(); ticket("t1", { ownerEmail: "sam@ph.example" }); ticket("t2");
    for (let n = 0; n < 3; n++) { accepted("t1", T0 + n * 10 * MIN, { account: "member:sam@ph.example", firedVia: "owner" }); await auto.sweepRoutineStarts(T0 + n * 10 * MIN + 7 * MIN); }
    accepted("t2", T0 + 25 * MIN); await auto.sweepRoutineStarts(T0 + 32 * MIN);
    const now = T0 + 32 * MIN;
    assert.deepStrictEqual(entries(now).map((e) => e.title), ["The personal Routine of sam@ph.example"]);
    assert.strictEqual(entries(now, { seeAll: false, email: "Sam@ph.example" }).length, 1);
    assert.strictEqual(entries(now, { seeAll: false, email: "kim@ph.example" }).length, 0);
    assert.ok(waitingOnMe(entries(now)[0], { email: "sam@ph.example", canApprove: false }));
    assert.ok(waitingOnMe(entries(now)[0], { email: "admin@ph.example", canApprove: true }));
  });

  await test("a wait is not a failed start: a usage-limit stop, a schedule, a flagged card, a refused or deferred fire, a finished patch", async () => {
    const waits = {
      limit: { usageLimit: { since: new Date(T0), models: ["standard"], resetsAt: null } }, scheduled: { scheduledBuildAt: new Date(T0 + 9 * HOUR) },
      flagged: { blocked: { reason: "waiting-on-input", note: "x" } }, built: { patchReady: true }, landed: { status: "ready-for-testing" },
    };
    for (const how of [accepted, refused]) {
      reset();
      for (const [id, over] of Object.entries(waits)) { ticket(id, over); how(id, T0); }
      ticket("deferred"); refused("deferred", T0, { deferred: true, httpStatus: null });
      ticket("owner"); refused("owner", T0, { status: "refused" });
      await auto.sweepRoutineStarts(T0 + 10 * MIN);
      assert.strictEqual(status(), null, "nothing counted, nothing written");
    }
    // A closing release fires nothing, so the one failure before it stays one.
    reset(); ticket("t1"); accepted("t1", T0); set("projects/P1", { trainLocked: true });
    for (let n = 0; n < 5; n++) await sweep(T0 + (7 + n * 20) * MIN);
    assert.deepStrictEqual(entries(T0 + 90 * MIN), []);
  });

  await test("a ticket that came due with auto-build off waits for a person: not held, tried or released, though its fire failed within 3 hours", () => {
    const card = (more) => ({ id: "t", projectId: "P1", status: "backlog", lastFire: { status: "failed", at: new Date(T0), sessionId: null, httpStatus: 503, model: "standard", account: "shared", firedVia: "shared" }, ...more });
    const ready = { scheduledRun: { state: "ready", at: new Date(T0 + HOUR), settledAt: new Date(T0 + HOUR) } }, now = T0 + 2 * HOUR;
    const open = { build_console: { kind: "build", account: "console", openedAt: T0, cause: "x", starts: {}, fails: [{ itemId: "t", model: "standard", n: 3, firstAt: T0 - HOUR, lastAt: T0 }] } };
    const plan = (records, c) => { const p = rs.holdPlan({ records, cards: [c], held: c.startHold ? [c] : [], now }); return [p.hold.length, p.probes.length, p.release.length, p.clear.length]; };
    const startHold = { routine: "build_console", since: new Date(T0), cause: "x" };
    assert.deepStrictEqual([plan(open, card()), plan({}, card({ startHold }))], [[1, 1, 0, 0], [0, 0, 1, 0]], "with no schedule behind it");
    assert.deepStrictEqual([plan(open, card(ready)), plan(open, card({ ...ready, startHold })), plan({}, card({ ...ready, startHold }))], [[0, 0, 0, 0], [0, 0, 0, 1], [0, 0, 0, 1]]);
  });

  await test("the endpoint's own limit on fires (429) needs three in a row on one ticket, not two tickets of one click", async () => {
    reset(); ticket("t1"); ticket("t2");
    refused("t1", T0, { httpStatus: 429 }); refused("t2", T0, { httpStatus: 429 });
    await auto.sweepRoutineStarts(T0 + MIN);
    assert.deepStrictEqual(entries(T0 + MIN), []);
    refused("t1", T0 + 5 * MIN, { httpStatus: 429 }); await auto.sweepRoutineStarts(T0 + 6 * MIN);
    refused("t1", T0 + 15 * MIN, { httpStatus: 429, status: "failed" }); await auto.sweepRoutineStarts(T0 + 16 * MIN);
    assert.match(entries(T0 + 16 * MIN)[0].line, /how often a Routine can be started \(429\)/);
  });

  await test("the cause: the fire's own answer, a usage limit in force, or the model that does not start", async () => {
    const fail = async (over, how = refused) => { reset(); ticket("t1"); ticket("t2"); how("t1", T0, over); how("t2", T0 + MIN, over); };
    const line = async (now = T0 + 10 * MIN) => { await auto.sweepRoutineStarts(now); return entries(now)[0].line; };
    await fail({ httpStatus: 401 }); assert.match(await line(), /Cause: Claude refused the Routine's token \(401\)\. Next: give this Routine a new token\.$/);
    await fail({ httpStatus: 404 }); assert.match(await line(), /did not find this Routine \(404\)/);
    await fail({}); assert.match(await line(), /Claude answered 503 when the session was asked for \("overloaded"\)\. Next: check the Routine's model/);
    // 24 Dec 2026: accepted, silent, and the Fable limit used up on that account.
    await fail({}, accepted);
    const caps = usageLimits.capsFrom({ models: ["fable"], resetsAt: Date.parse("2026-12-28T09:00:00Z"), text: "x" }, { account: "shared", now: T0 });
    set("systemStatus/usageLimits", { caps });
    assert.match(await line(), /Possible cause: Usage limit reached for Fable 5\.2 until Mon 28 Dec, 8:00 pm Sydney time\. Next: if the Routine is set to Fable 5\.2, set it to another model\.$/);
    // Two tickets fail on Advanced while Standard starts.
    await fail({ model: "advanced", account: "advanced" }, accepted);
    ticket("t3"); beat("t3", accepted("t3", T0 + 2 * MIN), T0 + 3 * MIN);
    assert.match(await line(), /Advanced \(Opus\) does not start; Standard does\. Next: check the model set on the Routine that builds Advanced \(Opus\), and that model's usage limit\.$/);
    // …and it closes when Advanced starts.
    beat("t3", accepted("t3", T0 + 20 * MIN, { model: "advanced", account: "advanced" }), T0 + 21 * MIN);
    await auto.sweepRoutineStarts(T0 + 22 * MIN);
    assert.deepStrictEqual(entries(T0 + 22 * MIN), []);
  });

  await test("an entry never outlives its reason: gone with its tickets, or after a day with no try; an unchanged record is not written again", async () => {
    reset(); ticket("t1"); ticket("t2"); accepted("t1", T0); accepted("t2", T0);
    await auto.sweepRoutineStarts(T0 + 7 * MIN);
    assert.strictEqual(entries(T0 + 7 * MIN).length, 1);
    let writes = 0; const { hooks, docs } = require("./firestore-rest-stub");
    hooks.beforePatch = (n) => { if (n.startsWith("systemStatus")) writes++; };
    await auto.sweepRoutineStarts(T0 + 8 * MIN);
    assert.strictEqual(writes, 0);
    hooks.beforePatch = null;
    set("backlogItems/t1", { status: "archived" }); docs.delete("backlogItems/t2");
    await auto.sweepRoutineStarts(T0 + 9 * MIN);
    assert.deepStrictEqual(entries(T0 + 9 * MIN), []);
    reset(); ticket("t1"); ticket("t2"); accepted("t1", T0); accepted("t2", T0);
    await auto.sweepRoutineStarts(T0 + 7 * MIN);
    await auto.sweepRoutineStarts(T0 + 23 * HOUR); assert.strictEqual(entries(T0 + 23 * HOUR).length, 1);
    await auto.sweepRoutineStarts(T0 + 25 * HOUR); assert.deepStrictEqual(entries(T0 + 25 * HOUR), []);
  });

  await test("Test step 4: ten failed tries on one card leave one retry note, updated in place", async () => {
    reset(); ticket("t1");
    let at = T0;
    const models = ["standard", "advanced"];
    for (let n = 0; n < 10; n++) {
      accepted("t1", at, { model: models[n % 2], account: n % 2 ? "advanced" : "shared" });
      set("projects/P1", { notifyRoutine: { status: "in-progress", firedAt: new Date(at), sentItemIds: ["t1"] } });
      await sweep(at + 7 * MIN);
      if (n === 4) await auto.closeNotifyRoutines(at + 80 * MIN); // "has not reported back for 75 minutes"
      at += 90 * MIN;
    }
    const mine = get("backlogItems/t1").notes;
    assert.strictEqual(mine.length, 1, JSON.stringify(autoNotes("t1")));
    assert.match(mine[0].text, /sent no first heartbeat within 6 minutes/);
    assert.strictEqual(mine[0].key, `build-not-starting:${iso(T0 - HOUR)}`);
    assert.ok(mine[0].firstAt && mine[0].firstAt <= mine[0].at);
    // And once in Needs attention: the Routine, never the ticket as well.
    const card = { id: "t1", ...get("backlogItems/t1") };
    assert.ok(card.startNotice, "the card still says its build has not started");
    assert.deepStrictEqual(needsAttention([card], [{ id: "P1", name: "Console" }], at + 48 * HOUR), []);
    assert.strictEqual(entries(at).length, 1);
    // A session that did beat and then went quiet keeps a note of its own.
    beat("t1", accepted("t1", at), at + MIN);
    await auto.sweepSilentBuildSessions(at + 40 * MIN);
    assert.strictEqual(get("backlogItems/t1").notes.length, 2);
  });

  await test("Test step 3: once a fire says it is a usage limit, the card shows the tag and nothing is counted or noted as not started", async () => {
    reset(); ticket("t1", { usageLimit: { since: new Date(T0), models: ["standard", "advanced"], accounts: {}, resetsAt: new Date(T0 + 5 * HOUR) } });
    accepted("t1", T0 - 20 * MIN);
    await sweep(T0 + MIN);
    assert.deepStrictEqual(autoNotes("t1"), []);
    assert.strictEqual(status(), null);
    assert.deepStrictEqual([usageLimitTag(get("backlogItems/t1"), T0).title, usageLimitTag(get("backlogItems/t1"), T0).detail], ["Usage limit reached", "Restarts Thu 24 Dec, 9:43 pm Sydney time"]);
  });

  await test("Deploy sessions: no heartbeat in 6 minutes is a failed start, on an entry of its own; a heartbeat or a report clears it", async () => {
    reset();
    const fired = (pid, at, over = {}) => set(`projects/${pid}`, { deployRoutine: { status: "in-progress", sessionId: "s", firedAt: new Date(at), firedVia: "shared", account: "shared", ...over } });
    fired("P1", T0); fired("P2", T0 + MIN);
    await auto.sweepRoutineStarts(T0 + 5 * MIN); assert.deepStrictEqual(entries(T0 + 5 * MIN), []);
    await auto.sweepRoutineStarts(T0 + 8 * MIN);
    assert.match(entries(T0 + 8 * MIN)[0].line, /^Deploy sessions are not starting · since Thu 24 Dec, 4:43 pm Sydney time · 2 tries\./);
    fired("P1", T0, { heartbeatAt: new Date(T0 + 9 * MIN) }); // a slow one after all
    await auto.sweepRoutineStarts(T0 + 10 * MIN);
    assert.deepStrictEqual(entries(T0 + 10 * MIN), [], "one ticket's single failure is left");
    const event = (r, more = {}) => rs.deployStartEvent({ id: "P1", deployRoutine: { firedAt: iso(T0), sessionId: "s", ...r }, ...more }, T0 + HOUR);
    assert.strictEqual(event({ status: "done", finishedAt: iso(T0 + 9 * MIN) }).outcome, "started");
    assert.strictEqual(event({ status: "error", errorMessage: "a commit is missing", finishedAt: iso(T0 + 9 * MIN) }).outcome, "started", "it refused the deploy, so it ran");
    assert.strictEqual(event({ status: "error", errorMessage: "silent", finishedAt: iso(T0 + 26 * MIN) }, { deploySilence: { message: "silent" } }).outcome, "failed", "the pipeline's own words are not a report");
    assert.strictEqual(event({ status: "error", firedVia: "refused", sessionId: null }), null);
  });

  await test("a token or fire address never survives in what is kept", () => {
    const fireUrl = "https://api.anthropic.com/v1/claude_code/routines/trig_0abc/fire", token = "sk-ant-oat01-secret_value";
    const out = rs.safeFireText(`bad ${token} at ${fireUrl}; Authorization: Bearer abc.def-ghi; see https://api.anthropic.com/v1/claude_code/routines/trig_9/fire?x=1 trig_9`, { fireUrl, token });
    for (const s of [token, fireUrl, "abc.def", "trig_", "sk-ant"]) assert.ok(!out.includes(s), `${s} in ${out}`);
    assert.strictEqual(rs.safeFireText("You've hit your weekly limit · resets 8pm (Australia/Sydney)"), "You've hit your weekly limit · resets 8pm (Australia/Sydney)");
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
