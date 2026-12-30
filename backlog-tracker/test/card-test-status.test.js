// Each train card's own test result (trainTest) — the pure decisions behind it.
// A tester approving a Ready for Testing card could not see whether that
// ticket's own run was going, passed or failed (Oct 2026).
const assert = require("assert");
const { trainTestGate, gateRunFor, nextTrainTestsRed, pickRedCulprit, cardEvidenceRun, trainRunVerdict, withEarlierAttempts, readHeadRun, retestPlan, TRAIN_TEST_START_GRACE_MS, worstTrainTestState, trainTestRunState, landingTrainTest, nextCardTrainTest, memoByKey, trainTestsFor } = require("../scripts/run-backlog-automation.js");

const SHA = "a".repeat(40);
const T0 = Date.parse("2026-10-19T10:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const run = (status, conclusion, url = "https://github.com/x/actions/runs/1") => ({ headSha: SHA, status, conclusion, url });
const CONSOLE = "firestore-rules-test.yml";
const DSP = "e2e-quick.yml";
const stateOf = (r) => { const x = trainTestRunState(r ? [r] : []); return x && x.state; };

// each run status and conclusion maps to its state
assert.strictEqual(stateOf(run("queued", null)), "running");
assert.strictEqual(stateOf(run("in_progress", null)), "running");
assert.strictEqual(stateOf(run("completed", "success")), "passed");
for (const c of ["failure", "timed_out", "startup_failure"]) assert.strictEqual(stateOf(run("completed", c)), "failed", c);
for (const c of ["cancelled", "skipped", "neutral", "stale"]) assert.strictEqual(stateOf(run("completed", c)), "not-run", c);
// runs that are all action_required count as no run
assert.strictEqual(trainTestRunState([run("completed", "action_required"), run("completed", "action_required")]), null);
assert.strictEqual(stateOf(run("completed", "success")), "passed");

// ── The run that speaks for a commit (decidingRun, 30 Dec 2026) ────────────
// On 29 Dec 2026 a run that passed on its second attempt was hidden by a later
// run that was cancelled, and a tested ticket read "Tests not run".
{
  const at = (min) => new Date(T0 + min * 60e3).toISOString();
  const r = (id, conclusion, startedMin, extra = {}) => ({ id, headSha: SHA, attempt: 1, status: conclusion ? "completed" : "in_progress", conclusion, url: `https://github.com/x/actions/runs/${id}`, startedAt: at(startedMin), ...extra });
  const state = (...runs) => { const x = trainTestRunState(runs); return x && [x.state, x.runUrl.split("/").pop()]; };
  // Test step 1: first run cancelled, then passed on attempt 2; newer run cancelled.
  assert.deepStrictEqual(state(r(2, "cancelled", 1), r(1, "success", 2, { attempt: 2 })), ["passed", "1"]);
  assert.deepStrictEqual(state(r(2, "success", 5), r(1, "cancelled", 1)), ["passed", "2"]);
  assert.deepStrictEqual(state(r(2, "cancelled", 5), r(1, "success", 1)), ["passed", "1"], "whichever was created first");
  // Test step 2: a real failure still counts.
  assert.deepStrictEqual(state(r(2, "failure", 5), r(1, "success", 1)), ["failed", "2"], "a newer failure is not hidden by an older pass");
  assert.deepStrictEqual(state(r(2, "cancelled", 5), r(1, "failure", 1)), ["failed", "1"], "a cancelled run never hides a failure");
  assert.deepStrictEqual(state(r(2, "success", 3), r(1, "failure", 9, { attempt: 2 })), ["failed", "1"], "newer is when the attempt started, not when the run was created");
  assert.deepStrictEqual(state(r(2, "failure", 5, { startedAt: undefined }), r(1, "success", 9)), ["failed", "2"], "no start time: the list's own order");
  // Test step 3: running until one has a result.
  assert.deepStrictEqual(state(r(2, "cancelled", 5), r(1, null, 6, { attempt: 2 })), ["running", "1"]);
  assert.deepStrictEqual(state(r(2, null, 6, { status: "pending" }), r(1, "cancelled", 5)), ["running", "2"], "queued behind another run of its group");
  assert.deepStrictEqual(state(r(2, null, 6), r(1, "failure", 5)), ["running", "2"]);
  assert.deepStrictEqual(state(r(2, null, 6), r(1, "success", 5)), ["passed", "1"], "a duplicate still going does not hide a pass");
  assert.deepStrictEqual(state(r(2, "cancelled", 5), r(1, "cancelled", 1)), ["not-run", "2"]);
  // Test step 5: a pass on a different commit does not count.
  assert.deepStrictEqual(state(r(2, "cancelled", 5), r(1, "success", 9, { headSha: "f".repeat(40) })), ["not-run", "2"]);

  // GitHub lists only the latest attempt: the result a cancelled re-run hides is read back.
  const asked = [];
  const attempts = (byN) => (id, n) => { asked.push(`${id}/${n}`); return byN[n] || null; };
  const again = (runs, byN) => withEarlierAttempts(runs, attempts(byN));
  assert.deepStrictEqual(state(...again([r(1, "cancelled", 9, { attempt: 2 })], { 1: r(1, "success", 1) })), ["passed", "1"]);
  const hidden = again([r(1, "cancelled", 9, { attempt: 3 })], { 2: r(1, "cancelled", 5), 1: r(1, "failure", 1) })[0];
  assert.deepStrictEqual([hidden.conclusion, hidden.attempt, hidden.cancelledAttempt], ["failure", 1, 3]);
  asked.length = 0;
  again([r(1, "cancelled", 9), r(3, "failure", 1, { attempt: 2 })], {});
  again([r(4, null, 9), r(1, "success", 1)], {});
  again([r(2, "cancelled", 3, { attempt: 2 }), r(1, "success", 5)], {});
  again([r(2, null, 3, { attempt: 2 }), r(1, "success", 5)], {});
  assert.deepStrictEqual(asked, [], "not read: a first attempt, a finished re-run, a re-run older than the newest pass");
  assert.strictEqual(withEarlierAttempts([r(1, "cancelled", 9, { attempt: 2 })], () => { throw new Error("502"); })[0].conclusion, "cancelled", "unreadable: as listed");
  // A failure whose re-run was cancelled is re-run again up to the limit, then it stands.
  const verdict = (cancelledAttempt) => trainRunVerdict({ ...r(1, "failure", 1), cancelledAttempt });
  assert.deepStrictEqual([2, 3, 4].map(verdict), ["rerun", "rerun", "failed"]);

  // Run 1 passed, run 2 failed later, and that failure is re-run (sent back 29
  // Dec 2026: the card read "passed" and the deploy gate was green). The card
  // reads the runs on the commit, the gate the branch's runs plus those.
  const readBoth = (runs, byN, onBranch = runs, broken = () => false) => {
    const gh = (a) => {
      if (a[0] === "run") return JSON.stringify(onBranch.map((x) => ({ ...x, databaseId: x.id })));
      if (broken(a[1])) throw new Error("HTTP 502");
      const m = /\/runs\/(\d+)\/attempts\/(\d+)$/.exec(a[1]);
      return JSON.stringify(m ? (byN[`${m[1]}/${m[2]}`] || null) : runs);
    };
    const seen = withEarlierAttempts(runs, (id, n) => { if (broken(`/runs/${id}/attempts/${n}`)) throw new Error("HTTP 502"); return byN[`${id}/${n}`] || null; });
    const head = readHeadRun(CONSOLE, "deploy/x", SHA, gh);
    const gate = trainTestGate([{ workflow: CONSOLE, label: "x", run: head, speaksForHead: true }]).state;
    const next = nextCardTrainTest({ id: "c", deployCommit: SHA, trainTest: { sha: SHA, state: "failed", since: iso(T0), workflows: [{ workflow: CONSOLE, label: "x", state: "failed", runUrl: "", since: iso(T0) }] } }, { [CONSOLE]: seen }, T0);
    // Nothing is started beside it: a failure is re-run in place, a live re-run waited for.
    if (next) assert.deepStrictEqual(retestPlan({ deployCommit: SHA }, next, T0), { start: [], cleanup: [], giveUp: [] });
    return { card: [...state(...seen)], cardRecord: next ? next.state : "failed", gate, head: String(head.id), verdict: trainRunVerdict(head) };
  };
  const run1 = r(1, "success", 1), failedFirst = { "2/1": r(2, "failure", 5) };
  const going = r(2, null, 9, { attempt: 2 }), stopped = r(2, "cancelled", 9, { attempt: 2 });
  assert.deepStrictEqual(readBoth([going, run1], failedFirst), { card: ["running", "2"], cardRecord: "running", gate: "pending", head: "2", verdict: "running" }, "the failure is being re-run");
  assert.deepStrictEqual(readBoth([stopped, run1], failedFirst), { card: ["failed", "2"], cardRecord: "failed", gate: "red", head: "2", verdict: "rerun" }, "its re-run was cancelled: failed, and re-run within the limit");
  // The same when the attempt just before was cancelled too.
  const twice = { "2/2": stopped, ...failedFirst };
  assert.strictEqual(readBoth([r(2, null, 12, { attempt: 3 }), run1], twice).card[0], "running");
  assert.strictEqual(readBoth([r(2, "cancelled", 12, { attempt: 4 }), run1], { "2/3": r(2, "cancelled", 11), ...twice }).verdict, "failed", "over the limit it stands");
  // Nothing newer than the pass failed: the pass speaks.
  for (const conclusion of [null, "cancelled"]) {
    assert.deepStrictEqual(readBoth([r(2, conclusion, 9), run1], {}).card, ["passed", "1"], "a first attempt going or cancelled");
    assert.strictEqual(readBoth([r(2, conclusion, 9), run1], {}).gate, "green");
    assert.deepStrictEqual(readBoth([r(2, conclusion, 9, { attempt: 2 }), run1], { "2/1": r(2, "cancelled", 5) }).card, ["passed", "1"], "a re-run of a cancelled attempt");
    assert.deepStrictEqual(readBoth([r(2, conclusion, 9, { attempt: 2 }), r(1, "success", 6)], failedFirst).card, ["passed", "1"], "the pass came after the failure");
  }
  // Branch run passed, a later train-retest run on the same commit failed.
  const retest = readBoth([r(2, "failure", 5, { attempt: 2 }), run1], {}, [run1]);
  assert.deepStrictEqual([retest.card[0], retest.gate, retest.head], ["failed", "red", "2"]);
  // GitHub can't be read beside a pass: wait for the next sweep, trust nothing.
  assert.strictEqual(readBoth([run1], {}, [run1], (p) => p.includes("head_sha=")).gate, "pending");
  assert.deepStrictEqual(state(...withEarlierAttempts([going, run1], () => { throw new Error("gh: Not Found (HTTP 404)"); })), ["passed", "1"], "an attempt GitHub no longer has hides nothing");
  assert.strictEqual(state(...withEarlierAttempts([going, run1], () => r(2, "failure", 5, { startedAt: undefined })))[0], "running", "no start time: wait");
  for (const x of [going, stopped]) {
    const unread = readBoth([x, run1], failedFirst, [run1], (p) => p.includes("/attempts/"));
    assert.deepStrictEqual([unread.card[0], unread.gate], ["running", "pending"]);
  }

  // Test step 5 of the build: every reader agrees, whatever the mix.
  const outcomes = ["success", "failure", "cancelled", null];
  for (const a of outcomes) for (const b of outcomes) for (const c of outcomes) for (const older of [0, 9]) {
    const runs = [r(3, a, 8), r(2, b, 5), r(1, c, 1 + older, { attempt: 2 })];
    const chip = trainTestRunState(runs).state;
    const gate = trainTestGate([{ workflow: CONSOLE, label: "x", run: gateRunFor(runs, SHA), speaksForHead: true }]).state;
    assert.strictEqual(gate, { passed: "green", failed: "red", running: "pending", "not-run": "missing" }[chip], JSON.stringify([a, b, c, older]));
    const red = nextTrainTestsRed({}, CONSOLE, gateRunFor(runs, SHA), SHA, "t");
    assert.strictEqual(!!red, chip === "failed", "trainTestsRed is set exactly when the card reads failed");
    const scan = pickRedCulprit([SHA], [{ id: "c", status: "ready-for-testing", deployCommit: SHA }], { [SHA]: cardEvidenceRun([{ sha: SHA, message: "m" }], SHA, { [SHA]: runs }) });
    assert.strictEqual(!!scan, chip === "failed", "the culprit scan blames exactly a failed card");
  }
  // A cancelled run on a generated-only commit after the card's does not hide the card's own result.
  const tr = [{ sha: "own", message: "t" }, { sha: "gen", message: "rebuild", generatedOnly: true }];
  assert.strictEqual(cardEvidenceRun(tr, "own", { own: [r(1, "success", 1, { headSha: "own" })], gen: [r(2, "cancelled", 5, { headSha: "gen" })] }).id, 1);
}

// worst workflow wins, in the documented order
assert.strictEqual(worstTrainTestState(["passed", "running"]), "running");
assert.strictEqual(worstTrainTestState(["running", "failed", "passed"]), "failed");
assert.strictEqual(worstTrainTestState(["starting", "not-run"]), "not-run");
assert.strictEqual(worstTrainTestState(["starting", "running"]), "running");
assert.strictEqual(worstTrainTestState([]), "not-applicable");

// at landing: no workflows → not-applicable; a failed dispatch → not-run
const KANBAN = "kanban-staff-board-tests.yml";
const consoleT = trainTestsFor(["backlog-tracker/x.js"]);
assert.strictEqual(landingTrainTest(SHA, ["faq/index.html"], [], iso(T0)).state, "not-applicable");
assert.strictEqual(landingTrainTest(SHA, ["backlog-tracker/x.js"], consoleT, iso(T0)).state, "starting");
assert.strictEqual(landingTrainTest(SHA, ["backlog-tracker/x.js"], [], iso(T0)).state, "not-run");
const both = landingTrainTest(SHA, ["backlog-tracker/x.js", "dsp-integration/y.ts"], consoleT, iso(T0));
assert.deepStrictEqual(both.workflows.map((w) => [w.workflow, w.state]), [[CONSOLE, "starting"], [DSP, "not-run"]]);
assert.strictEqual(both.state, "not-run");
assert.strictEqual(both.sha, SHA);

// no run is starting for 10 minutes, then not-run
const card = { id: "c1", deployCommit: SHA, trainTest: landingTrainTest(SHA, ["backlog-tracker/x.js"], consoleT, iso(T0)) };
assert.strictEqual(nextCardTrainTest(card, { [CONSOLE]: [] }, T0 + 60e3), undefined);
assert.strictEqual(nextCardTrainTest(card, { [CONSOLE]: [run("completed", "action_required")] }, T0 + 9 * 60e3), undefined);
const late = nextCardTrainTest(card, { [CONSOLE]: [] }, T0 + TRAIN_TEST_START_GRACE_MS);
assert.strictEqual(late.state, "not-run");
assert.strictEqual(late.since, iso(T0), "the record keeps when it started");

// transitions, and the same input twice returns undefined
const running = nextCardTrainTest(card, { [CONSOLE]: [run("in_progress", null)] }, T0 + 30e3);
assert.strictEqual(running.state, "running");
assert.strictEqual(running.workflows[0].runUrl, "https://github.com/x/actions/runs/1");
const runningCard = { ...card, trainTest: running };
assert.strictEqual(nextCardTrainTest(runningCard, { [CONSOLE]: [run("in_progress", null)] }, T0 + 90e3), undefined);
const passed = nextCardTrainTest(runningCard, { [CONSOLE]: [run("completed", "success")], [KANBAN]: [run("completed", "success")] }, T0 + 120e3);
assert.strictEqual(passed.state, "passed");
assert.strictEqual(nextCardTrainTest({ ...card, trainTest: passed }, { [CONSOLE]: [run("completed", "success")], [KANBAN]: [run("completed", "success")] }, T0 + 180e3), undefined);

// the worst of two workflows wins
const twoCard = { id: "c2", deployCommit: SHA, trainTest: both };
const mixed = nextCardTrainTest(twoCard, { [CONSOLE]: [run("completed", "success")], [DSP]: [run("completed", "failure")], [KANBAN]: [run("completed", "success")] }, T0 + 60e3);
assert.strictEqual(mixed.state, "failed");
assert.deepStrictEqual(mixed.workflows.map((w) => w.state), ["passed", "failed"]);

// a new deployCommit gives a fresh record (not the old sha's)
const NEW = "b".repeat(40);
const moved = nextCardTrainTest({ id: "c1", deployCommit: NEW, trainTest: passed }, { [CONSOLE]: [run("in_progress", null)] }, T0 + 400e3, ["backlog-tracker/y.js"]);
assert.strictEqual(moved.sha, NEW);
assert.strictEqual(moved.state, "running");
assert.strictEqual(moved.since, iso(T0 + 400e3));

// backfill: no record → from the commit's files; none needed → not-applicable
const filled = nextCardTrainTest({ id: "c3", deployCommit: SHA }, { [CONSOLE]: [run("completed", "success")], [KANBAN]: [run("completed", "success")] }, T0, ["backlog-tracker/a.js"]);
assert.strictEqual(filled.state, "passed");
assert.strictEqual(nextCardTrainTest({ id: "c4", deployCommit: SHA }, {}, T0, ["faq/a.html"]).state, "not-applicable");
assert.strictEqual(nextCardTrainTest({ id: "c5" }, {}, T0), undefined, "a card with no commit has nothing to record");

// the memo fetches once per (workflow, sha)
let calls = 0;
const memo = memoByKey((w, s) => { calls += 1; return Promise.resolve([w, s]); });
// a stale own-commit failure plus a fresh running run on the revert: running
const train = [{ sha: "a1b2c3d4", message: "p", generatedOnly: false }, { sha: "k2", message: "k", generatedOnly: false }, { sha: "v3", message: "Revert\n\nThis reverts commit a1b2c3d4.", generatedOnly: false }];
const fresh = cardEvidenceRun(train, "k2", { k2: [run("completed", "failure")], v3: [run("in_progress", null)] });
const staleCard = { id: "c3", deployCommit: "k2", trainTest: { sha: "k2", state: "failed", workflows: [{ workflow: CONSOLE, label: "console tests", state: "failed", runUrl: "https://github.com/x/actions/runs/1", since: iso(T0) }], since: iso(T0) } };
assert.strictEqual(nextCardTrainTest(staleCard, { [CONSOLE]: fresh ? [fresh] : [] }, T0 + 60e3, []).state, "running");

(async () => {
  await memo(CONSOLE, SHA); await memo(CONSOLE, SHA); await memo(DSP, SHA); await memo(CONSOLE, NEW);
  assert.strictEqual(calls, 3);
  console.log("card-test-status: ok");
})();
