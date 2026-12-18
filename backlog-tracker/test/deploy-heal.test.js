// A transient backlog-tracker deploy failure heals itself (10 Oct 2026).
//
// PR #359 merged, its deploy-backlog-tracker.yml run (38087481082) failed on
// a one-off "Failed to make request to https://firestore.googleapis.com", and
// both cards on the train sat at "Deploy failure" until a person re-ran it.
// healFailedDeploy decides what the automation does about a failed run:
// adopt a newer successful deploy of main, wait for a newer one still going,
// re-run the failed run once if it is still the newest, else report it.
//
// Drives the REAL function with an injected `gh` — no network.
// Run with:  node test/deploy-heal.test.js
"use strict";
const assert = require("assert");
const { healFailedDeploy, legacyDeployHealable, HEALABLE_DEPLOYS, HOSTED_DEPLOYS, DEPLOY_FAILURE_RECHECK_MS, resolveDeployRun, fetchWithRetry, netRetryable } = require("../scripts/run-backlog-automation.js");

function fakeGh({ attempt = 1, runs = [] }) {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "run" && args[1] === "view") return JSON.stringify({ createdAt: "2026-10-10T21:24:08Z", attempt });
    if (args[0] === "run" && args[1] === "list") return JSON.stringify(runs);
    if (args[0] === "run" && args[1] === "rerun") return "";
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { gh, calls, reruns: () => calls.filter((c) => c.startsWith("run rerun")) };
}
const self = { databaseId: 100, url: "u/100", createdAt: "2026-10-10T21:24:08Z", status: "completed", conclusion: "failure" };

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`  ok  ${name}`); }

test("the newest failed run is re-run once, and only once for a whole train", () => {
  const f = fakeGh({ runs: [self] });
  const cache = new Map();
  assert.strictEqual(healFailedDeploy("100", cache, f.gh).action, "rerun");
  assert.strictEqual(healFailedDeploy("100", cache, f.gh).action, "rerun"); // the train's second card
  assert.deepStrictEqual(f.reruns(), ["run rerun 100 --repo offline2online/rob_ph_demos --failed"]);
});

test("a run that already failed its re-run is reported, not re-run again", () => {
  const f = fakeGh({ attempt: 2, runs: [self] });
  assert.strictEqual(healFailedDeploy("100", new Map(), f.gh).action, "report");
  assert.deepStrictEqual(f.reruns(), []);
});

test("a newer successful deploy of main is adopted — main is cumulative", () => {
  const newer = { databaseId: 101, url: "u/101", createdAt: "2026-10-10T22:00:00Z", status: "completed", conclusion: "success" };
  const f = fakeGh({ runs: [newer, self] });
  const v = healFailedDeploy("100", new Map(), f.gh);
  assert.strictEqual(v.action, "adopt");
  assert.strictEqual(v.run.url, "u/101");
  assert.deepStrictEqual(f.reruns(), []);
});

test("an older run is never re-run over a newer deploy still going", () => {
  const newer = { databaseId: 101, url: "u/101", createdAt: "2026-10-10T22:00:00Z", status: "in_progress", conclusion: "" };
  const f = fakeGh({ runs: [newer, self] });
  assert.strictEqual(healFailedDeploy("100", new Map(), f.gh).action, "wait");
  assert.deepStrictEqual(f.reruns(), []);
});

test("an older run is never re-run when a newer deploy also failed", () => {
  const newer = { databaseId: 101, url: "u/101", createdAt: "2026-10-10T22:00:00Z", status: "completed", conclusion: "failure" };
  const f = fakeGh({ runs: [newer, self] });
  assert.strictEqual(healFailedDeploy("100", new Map(), f.gh).action, "report");
  assert.deepStrictEqual(f.reruns(), []);
});

test("a gh error reports the failure rather than guessing", () => {
  const gh = () => { throw new Error("HTTP 502"); };
  assert.strictEqual(healFailedDeploy("100", new Map(), gh).action, "report");
});

test("it lists the workflow it is given (dsp-api-deploy.yml), the console's by default", () => {
  const f = fakeGh({ runs: [self] });
  healFailedDeploy("100", new Map(), f.gh, "dsp-api-deploy.yml");
  assert.ok(f.calls.some((c) => c.startsWith("run list") && c.includes("--workflow dsp-api-deploy.yml")));
  const g = fakeGh({ runs: [self] });
  healFailedDeploy("100", new Map(), g.gh);
  assert.ok(g.calls.some((c) => c.includes("--workflow deploy-backlog-tracker.yml")));
});

// 21 Oct 2026: 27 back-to-back dispatches cancelled each other; 18 cards read
// "cancelled" while the deploy that carried them succeeded.
test("a cancelled deploy is healed like a failed one; success and skipped are not", () => {
  assert.strictEqual(legacyDeployHealable("failure"), true);
  assert.strictEqual(legacyDeployHealable("cancelled"), true);
  assert.strictEqual(legacyDeployHealable("success"), false);
  assert.strictEqual(legacyDeployHealable("skipped"), false);
});

// 26 Nov and 5 Dec 2026: the Pharmacy Screen deploy failed after a train merge
// (a role its deploy account lacked). It was not in HEALABLE_DEPLOYS, so the
// later successful deploy was never adopted and twelve cards read "Live ·
// deploy failure" for up to ten days.
test("every hosted deploy heals: a newer success of deploy-pharmacy-screen.yml turns its failed card green", () => {
  for (const d of HOSTED_DEPLOYS) assert.ok(HEALABLE_DEPLOYS.has(d.workflow), `${d.workflow} deploys all of main, so it must heal`);
  assert.ok(HEALABLE_DEPLOYS.has("deploy-pharmacy-screen.yml"));
  const newer = { databaseId: 101, url: "u/101", createdAt: "2026-11-26T22:15:40Z", status: "completed", conclusion: "success" };
  const gh = (args) => {
    if (args[0] === "run" && args[1] === "view" && args.includes("status,conclusion,url")) return JSON.stringify({ status: "completed", conclusion: "failure", url: "https://github.com/o/r/actions/runs/100" });
    if (args[0] === "run" && args[1] === "view") return JSON.stringify({ createdAt: "2026-11-26T07:50:32Z", attempt: 2 });
    if (args[0] === "run" && args[1] === "list") { assert.ok(args.includes("deploy-pharmacy-screen.yml")); return JSON.stringify([newer]); }
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  const entry = { workflow: "deploy-pharmacy-screen.yml", dispatchedAt: "2026-11-26T07:50:30Z", runUrl: "https://github.com/o/r/actions/runs/100", conclusion: "failure" };
  const out = resolveDeployRun(entry, { runs: new Map(), heal: new Map(), gh }, "abc");
  assert.strictEqual(out.conclusion, "success");
  assert.strictEqual(out.runUrl, "u/101");
  assert.ok(DEPLOY_FAILURE_RECHECK_MS >= 30 * 24 * 60 * 60 * 1000, "a failure that waits on a person is still re-checked after a week");
});

// 25 Nov to 5 Dec 2026: six automation runs died on "TypeError: fetch failed"
// in their first Firestore query.
async function netTests() {
  const realFetch = globalThis.fetch;
  const noSleep = { delays: [1, 1, 1], sleep: async () => {} };
  const quiet = console.log; console.log = () => {};
  try {
    let n = 0;
    globalThis.fetch = async () => { n++; if (n < 3) throw new TypeError("fetch failed"); return { ok: true, status: 200 }; };
    assert.strictEqual((await fetchWithRetry("https://firestore.googleapis.com/v1/x:runQuery", { method: "POST" }, noSleep)).status, 200);
    assert.strictEqual(n, 3, "a query that got no answer is tried again");

    n = 0;
    globalThis.fetch = async () => { n++; return { ok: n > 1, status: n > 1 ? 200 : 503 }; };
    assert.strictEqual((await fetchWithRetry("https://firestore.googleapis.com/v1/docs/a", undefined, noSleep)).status, 200);
    assert.strictEqual(n, 2, "503 is tried again");

    n = 0;
    globalThis.fetch = async () => { n++; return { ok: false, status: 404 }; };
    assert.strictEqual((await fetchWithRetry("https://firestore.googleapis.com/v1/docs/a", undefined, noSleep)).status, 404);
    assert.strictEqual(n, 1, "an ordinary HTTP error goes straight back to the caller");

    n = 0;
    globalThis.fetch = async () => { n++; throw new TypeError("fetch failed"); };
    await assert.rejects(() => fetchWithRetry("https://firestore.googleapis.com/v1/docs/backlogItems", { method: "POST" }, noSleep), /fetch failed/);
    assert.strictEqual(n, 1, "a POST that creates a document is never repeated");
    n = 0;
    await assert.rejects(() => fetchWithRetry("https://firestore.googleapis.com/v1/docs/a", { method: "PATCH" }, noSleep), /fetch failed/);
    assert.strictEqual(n, 4, "after the last try the error is the caller's");
  } finally {
    globalThis.fetch = realFetch; console.log = quiet;
  }
  assert.strictEqual(netRetryable("https://firestore.googleapis.com/v1/d:commit", { method: "POST" }), true);
  assert.strictEqual(netRetryable("https://oauth2.googleapis.com/token", { method: "POST" }), true);
  assert.strictEqual(netRetryable("https://firestore.googleapis.com/v1/d/docRevisions", { method: "POST" }), false);
  assert.strictEqual(netRetryable("https://firestore.googleapis.com/v1/d/x?updateMask.fieldPaths=a", { method: "DELETE" }), true);
  passed++; console.log("  ok  a dropped connection or a 503 is tried again; a create is never repeated");
}

netTests().then(() => console.log(`\n${passed} passed, 0 failed`), (err) => { console.error(err); process.exit(1); });
