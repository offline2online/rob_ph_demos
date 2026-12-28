// A Deploy to Main click nobody served is made again by itself, and a session
// that reports after the release was flagged replaces the flag
// (GLSHHTwOUCcuz7VshLUF, 24 Dec 2026). The REAL reconcileDeployRequests over an
// in-memory Firestore; the Deploy fire itself is in notify-fanout.test.js.
// No network or credentials.
//
// Run with:  node test/deploy-retry.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { hooks, auto, set, get, clear } = require("./firestore-rest-stub");
const trainLock = require("../functions/train-lock");
const { deployTrainKey, startAttention, deployWithheld, deployGate, cardState } = require("../functions/card-state");

const MIN = 60 * 1000;
const CLICK = Date.parse("2026-12-24T11:02:00Z");
const iso = (ms) => new Date(ms).toISOString();
const NO_FIRE = "WordPress side NOT applied: no Deploy session ran for this Deploy to Main click, so the train was not merged. Click Deploy to Main again to apply it.";
let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

const PATHS = { snip: ["ph-website/snippets/ph-tour/tour.php"], test: ["ph-website/tests/tour.test.mjs"] };
const changedPathsOf = (i) => (i.id in PATHS ? PATHS[i.id] : ["ph-website/snippets/x.php"]);
const project = () => get("projects/P1");
const items = (...ids) => ids.map((id) => ({ id, ...get(`backlogItems/${id}`) }));
const notes = (id) => (get(`backlogItems/${id}`).notes || []).map((n) => n.text);
const onTrain = (id, over = {}) => set(`backlogItems/${id}`, { projectId: "P1", status: "ready-to-publish", title: id === "snip" ? "Tour copy" : "Tidy the tour test", deployCommit: id.padEnd(40, "0"), approvedAt: iso(CLICK - 60 * MIN), statusEnteredAt: iso(CLICK - 60 * MIN), notes: [], ...over });
// A click, and what notifyOnProjectReadyToDeploy records with it (`fired`: false when it never ran).
function clicked(at, { recorded = true, ...over } = {}) {
  set("projects/P1", { deployNotifyRequestedAt: new Date(at), deployNotifyRequestedVia: null, deployNotifyRequestedByEmail: "rob@ph.example",
    ...(recorded ? { deployClickTrain: { clickAt: new Date(at), key: deployTrainKey(items("snip", "test")) } } : {}), ...over });
}
function reset(over = {}) {
  clear();
  set("projects/P1", { name: "PH Website", repoFolder: "ph-website", deployBranch: "deploy/ph-website", trainLocked: true, trainStatus: "idle", trainReady: false });
  onTrain("snip"); onTrain("test");
  clicked(CLICK, over);
}
const session = (at, over = {}) => set("projects/P1", { deployRoutine: { status: "in-progress", sessionId: "s1", sessionUrl: "https://claude.ai/code/s1", firedAt: new Date(at), firedVia: "shared", account: "shared", errorMessage: null, ...over } });
const fireFailed = (at, over = {}) => session(at, { status: "error", sessionId: null, sessionUrl: null, httpStatus: 503, errorMessage: "Routine fire endpoint responded with status 503 (request 9 bytes): overloaded", ...over });
const run = async (now) => { await auto.reconcileDeployRequests({ now, changedPathsOf }); await auto.sweepRoutineStarts(now); };
const clickAt = () => Date.parse(project().deployNotifyRequestedAt);
const untouched = () => { assert.ok(!get("backlogItems/snip").blocked, "no ticket is flagged"); assert.deepStrictEqual(notes("snip"), []); assert.notStrictEqual(project().trainReady, true); };
const flagged = (note) => { assert.strictEqual(get("backlogItems/snip").blocked.kind, "wordpress-step"); assert.strictEqual(get("backlogItems/snip").blocked.note, note); assert.deepStrictEqual(notes("snip"), [note]); assert.ok(!get("backlogItems/test").blocked); };

(async () => {
  await test("Test step 5: a click with no session after 5 minutes is made again, at most twice, 10 minutes apart; then the tickets are flagged with the existing words and Deploy sessions are listed as not starting", async () => {
    reset();
    await run(CLICK + 4 * MIN); assert.strictEqual(clickAt(), CLICK, "inside the 5 minutes");
    await run(CLICK + 6 * MIN);
    const first = CLICK + 6 * MIN;
    assert.strictEqual(clickAt(), first); untouched();
    assert.strictEqual(project().deployNotifyRequestedVia, "pipeline");
    assert.strictEqual(project().deployNotifyRequestedByEmail, "rob@ph.example", "the person who clicked, for owner-only firing");
    assert.deepStrictEqual([project().deployRetry.n, Date.parse(project().deployRetry.firstClickAt)], [1, CLICK]);
    assert.match(project().trainNote, /made again by itself \(try 2 of 3\)\. Nothing was changed on the website\. No need to click\.$/);
    assert.strictEqual(project().deployRequestHandledAt, undefined, "the click is still open");
    await run(first + 6 * MIN); assert.strictEqual(clickAt(), first, "10 minutes apart"); untouched();
    await run(first + 10 * MIN);
    const second = first + 10 * MIN;
    assert.strictEqual(clickAt(), second); assert.strictEqual(project().deployRetry.n, 2); untouched();
    await run(second + 6 * MIN);
    assert.strictEqual(clickAt(), second, "never a third");
    flagged(NO_FIRE);
    assert.match(project().trainNote, /^Not merged: no Deploy Routine run was recorded for this Deploy to Main click\. 1 PH Website ticket/);
    const [e] = startAttention(get("systemStatus/routineStarts"), second + 6 * MIN);
    assert.match(e.line, /^Deploy sessions are not starting · since Thu 24 Dec, 10:02 pm Sydney time · 3 tries\./);
    assert.ok(second + 6 * MIN - CLICK < 60 * MIN);
    const settled = JSON.stringify([project(), get("backlogItems/snip")]);
    for (const m of [10, 60, 600]) await run(second + m * MIN);
    assert.strictEqual(JSON.stringify([project(), get("backlogItems/snip")]), settled, "it does not run on for ever");
    // A person's new click starts from nothing.
    clicked(second + 700 * MIN); await run(second + 706 * MIN);
    assert.strictEqual(project().deployRetry.n, 1);
  });

  await test("a session that never gives a sign of life: 25 minutes as before, then made again; listed within the hour, before the tickets are flagged", async () => {
    reset(); session(CLICK + MIN);
    await run(CLICK + 24 * MIN); assert.strictEqual(clickAt(), CLICK, "the 25-minute rule is unchanged");
    await run(CLICK + 26 * MIN); const second = clickAt(); assert.strictEqual(second, CLICK + 26 * MIN); untouched();
    session(second); await run(second + 25 * MIN); const third = clickAt(); assert.strictEqual(third, second + 25 * MIN); untouched();
    session(third); await run(third + 7 * MIN);
    assert.ok(third + 7 * MIN - CLICK < 60 * MIN);
    assert.strictEqual(startAttention(get("systemStatus/routineStarts"), third + 7 * MIN).length, 1, "each try counts as it happens");
    untouched();
    await run(third + 25 * MIN);
    flagged("WordPress side NOT applied: the Deploy session stopped reporting before it started the WordPress step, so the train was not merged. Click Deploy to Main again to apply it.");
  });

  await test("a heartbeat and then silence: nothing is made again, and the tickets are flagged \"may be incomplete\"", async () => {
    reset(); session(CLICK + MIN, { heartbeatAt: new Date(CLICK + 2 * MIN) });
    await run(CLICK + 26 * MIN); untouched();
    await run(CLICK + 28 * MIN);
    assert.strictEqual(clickAt(), CLICK, "no second session beside one that may have changed the site");
    assert.match(get("backlogItems/snip").blocked.note, /^WordPress step may be incomplete: the Deploy session stopped sending heartbeats for 25 minutes\. No ticket was recorded as applied\./);
  });

  await test("a heartbeat (or a person's click) that lands while the retry is being decided wins", async () => {
    for (const late of [() => set("projects/P1", { "deployRoutine.heartbeatAt": new Date(CLICK + 26 * MIN) }), () => set("projects/P1", { deployNotifyRequestedAt: new Date(CLICK + 26 * MIN) })]) {
      reset(); session(CLICK + MIN);
      hooks.beforePatch = (name) => { if (name === "projects/P1") { hooks.beforePatch = null; late(); } };
      await run(CLICK + 27 * MIN);
      assert.notStrictEqual(clickAt(), CLICK + 27 * MIN, "not made again"); assert.strictEqual(project().deployRetry, undefined); untouched();
    }
  });

  await test("a Deploy fire that failed with no session is made again too; an owner-only refusal and a session's own error are not", async () => {
    reset(); fireFailed(CLICK + 1000);
    await run(CLICK + 3 * MIN); assert.strictEqual(clickAt(), CLICK);
    await run(CLICK + 6 * MIN); const second = clickAt(); assert.strictEqual(second, CLICK + 6 * MIN); untouched();
    fireFailed(second + 1000); await run(second + 6 * MIN); assert.strictEqual(clickAt(), second);
    await run(second + 10 * MIN); const third = clickAt(); assert.strictEqual(third, second + 10 * MIN);
    fireFailed(third + 1000); await run(third + 6 * MIN); flagged(NO_FIRE);
    assert.match(startAttention(get("systemStatus/routineStarts"), third + 6 * MIN)[0].line, /· 3 tries\. Cause: Claude answered 503 when the session was asked for \("overloaded"\)\./);
    for (const over of [{ firedVia: "refused", errorMessage: "Only sam can deploy this train" }, { sessionId: "s1", errorMessage: "a commit is missing", finishedAt: new Date(CLICK + 5 * MIN) }]) {
      reset(); fireFailed(CLICK + 1000, over); await run(CLICK + 60 * MIN);
      assert.strictEqual(clickAt(), CLICK); untouched();
    }
    // A session's report that dropped firedAt and sessionId is still a session's.
    reset(); set("projects/P1", { deployRoutine: { status: "error", errorMessage: "a commit is missing", finishedAt: new Date(CLICK + 5 * MIN) } });
    await run(CLICK + 60 * MIN); assert.strictEqual(clickAt(), CLICK);
  });

  await test("Test step 6: the release changed since the click: nothing is fired, before the first retry or the second", async () => {
    const changes = [() => onTrain("snip", { deployCommit: "f".repeat(40) }), () => onTrain("late", { title: "Joined late" }), () => set("backlogItems/test", { status: "backlog", revertRequested: true, statusEnteredAt: iso(CLICK + 2 * MIN) }), () => set("backlogItems/test", { status: "ready-for-testing", statusEnteredAt: iso(CLICK + 2 * MIN) })];
    for (const recorded of [true, false]) for (const change of changes.slice(recorded ? 0 : 2)) {
      reset({ recorded }); change();
      await run(CLICK + 6 * MIN);
      assert.strictEqual(clickAt(), CLICK, "no new click"); assert.strictEqual(project().deployRetry, undefined);
      assert.strictEqual(get("backlogItems/snip").blocked.note, NO_FIRE, "flagged as before");
    }
    reset(); await run(CLICK + 6 * MIN); changes[0]();
    await run(CLICK + 20 * MIN);
    assert.strictEqual(clickAt(), CLICK + 6 * MIN); assert.strictEqual(project().deployRetry.n, 1);
    // A click with no record of its own is still made again when nothing has moved.
    reset({ recorded: false }); await run(CLICK + 6 * MIN); assert.strictEqual(project().deployRetry.n, 1);
  });

  await test("the retry is not a new human click: an earlier refusal stays on record, and other trains are left to their own rules", async () => {
    reset(); const deployRefused = { key: "older", reason: "x", action: "y", retry: true, at: new Date(CLICK - 600 * MIN) };
    set("projects/P1", { deployRefused }); await run(CLICK + 6 * MIN);
    assert.strictEqual(project().deployRefused.key, "older");
    reset(); set("projects/P1", { repoFolder: "dsp-integration" }); await run(CLICK + 6 * MIN);
    assert.strictEqual(clickAt(), CLICK); assert.strictEqual(project().trainReady, true, "handed over as before");
    reset(); set("backlogItems/snip", { status: "published-live" }); await run(CLICK + 6 * MIN);
    assert.strictEqual(clickAt(), CLICK); assert.strictEqual(project().trainReady, true, "a code-only release has no WordPress step to wait for");
  });

  await test("a release group: one click for the whole train, and a later click on another member is that click's", async () => {
    reset(); set("releaseGroups/g", { name: "Site", deployBranch: "deploy/site", projectIds: ["P1", "P2"] });
    set("projects/P1", { releaseGroupId: "g" }); set("projects/P2", { name: "Second", repoFolder: "ph-website", releaseGroupId: "g" });
    onTrain("other", { projectId: "P2" });
    clicked(CLICK, { deployClickTrain: { clickAt: new Date(CLICK), key: deployTrainKey(items("snip", "test", "other")) } });
    await run(CLICK + 6 * MIN);
    assert.strictEqual(project().deployRetry.n, 1);
    assert.strictEqual(get("projects/P2").deployNotifyRequestedAt, undefined, "one click, one session");
    assert.match(get("projects/P2").trainNote, /made again by itself/);
  });

  const MESSAGE = "Fact check failed: \"Kevel has 40 clients\" is not on the page it names";
  async function silent() {
    reset(); session(CLICK + MIN);
    set("projects/P1", { deployRetry: { n: 2, trainKey: "k", firstClickAt: new Date(CLICK - 60 * MIN), lastAt: new Date(CLICK) } });
    await run(CLICK + 27 * MIN);
    assert.match(project().trainNote, /never reported back/);
    assert.ok(get("backlogItems/snip").blocked);
  }
  await test("Test step 7: a session that reports an error after the silence flag: the header, the refusal and every flagged card carry its reason only", async () => {
    await silent();
    const before = project();
    await run(CLICK + 28 * MIN);
    assert.deepStrictEqual(project(), before, "our own words are not its report");
    set("projects/P1", { "deployRoutine.status": "error", "deployRoutine.errorMessage": MESSAGE, "deployRoutine.finishedAt": new Date(CLICK + 40 * MIN) });
    await run(CLICK + 41 * MIN);
    assert.strictEqual(project().trainNote, `Not merged: ${MESSAGE}`);
    assert.strictEqual(project().deployRefused.reason, MESSAGE);
    flagged2(MESSAGE);
    for (const text of [project().trainNote, get("backlogItems/snip").blocked.note, ...notes("snip")]) assert.doesNotMatch(text, /never reported back|stopped reporting|NOT applied/);
    // The header and the card say the same thing, and Deploy to Main waits for a change.
    const all = items("snip", "test"), p = { id: "P1", ...project() };
    assert.ok(deployWithheld(p, all));
    assert.ok(deployGate(p, all).line.includes("Kevel has 40 clients"));
    assert.ok(cardState(all[0], p, CLICK + 41 * MIN).line.includes("Kevel has 40 clients"));
    const settled = JSON.stringify([project(), get("backlogItems/snip")]);
    await run(CLICK + 50 * MIN);
    assert.strictEqual(JSON.stringify([project(), get("backlogItems/snip")]), settled);
  });
  function flagged2(reason) {
    assert.strictEqual(get("backlogItems/snip").blocked.note, reason);
    assert.deepStrictEqual(notes("snip"), [`Deploy refused: ${reason}`], "the same note, updated in place");
  }

  await test("…a flag a person or the session set itself is left alone; a late \"done\" asks for the click it needs; a report about an older click changes nothing", async () => {
    await silent();
    set("backlogItems/snip", { blocked: { reason: "waiting-on-input", kind: "wordpress-step", note: "its own words", setBy: "claude" } });
    set("projects/P1", { "deployRoutine.errorMessage": MESSAGE, "deployRoutine.finishedAt": new Date(CLICK + 40 * MIN) });
    await run(CLICK + 41 * MIN);
    assert.strictEqual(get("backlogItems/snip").blocked.note, "its own words");
    await silent();
    set("projects/P1", { "deployRoutine.status": "done", "deployRoutine.finishedAt": new Date(CLICK + 40 * MIN) });
    await run(CLICK + 41 * MIN);
    assert.match(project().trainNote, /^The Deploy session finished after this release had been flagged as silent\. Click Deploy to Main again/);
    assert.strictEqual(get("backlogItems/snip").blocked.note, project().trainNote);
    assert.notStrictEqual(project().trainReady, true, "the click was used up: a person's gate stays a person's");
    await silent();
    clicked(CLICK + 45 * MIN);
    set("projects/P1", { "deployRoutine.errorMessage": MESSAGE, "deployRoutine.finishedAt": new Date(CLICK + 40 * MIN) });
    assert.strictEqual(trainLock.lateDeployReport(project()), null);
  });

  await test("Test step 8: ROUTINE_INSTRUCTIONS.md, Deploy flow: the heartbeat is the first step, through every step, on heartbeatAt alone", () => {
    const doc = fs.readFileSync(path.join(__dirname, "../ROUTINE_INSTRUCTIONS.md"), "utf8");
    const flow = doc.slice(doc.indexOf('## The "Notify Claude — Deploy" flow'), doc.indexOf('## The "Release Audit" flow'));
    const first = flow.indexOf("**First action: check the click, then send a heartbeat");
    assert.ok(first > 0 && first < flow.indexOf("show the person what is about to ship") && first < flow.indexOf("\n0. "));
    const step = flow.slice(first, flow.indexOf("**Before step 0"));
    assert.match(step, /every 10 minutes through every step/);
    assert.match(step, /updateMask\.fieldPaths=deployRoutine\.heartbeatAt" \\/);
    assert.doesNotMatch(step.match(/curl[\s\S]*?```/)[0], /lastAppliedItemId/);
    assert.doesNotMatch(flow, /Other projects' trains never send a\s+heartbeat/);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
