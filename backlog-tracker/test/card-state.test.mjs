// Card state line (RC6wVNJJcPjNTR5hov9W, "Flow 7/9"): public/js/card-state.js
// and its CommonJS copy functions/card-state.js.
//
// 1. Every status × flag combination the board can hold returns exactly one
//    line and one waitingOn from the fixed list.
// 2. The thresholds table drives the warning state.
// 3. The ES module (browser) and the CommonJS copy (Cloud Functions, MCP,
//    automation) are the same source and give the same output.
// 4. trainStuckPatch: trainStuckSince set and cleared for each of the five
//    stuck states, and exactly one escalation per spell.
// 5. needsAttention / waitingOnMe / deployGate.
import assert from "assert";
import fs from "fs";
import { createRequire } from "module";
import * as esm from "../public/js/card-state.js";
const require = createRequire(import.meta.url);
const cjs = require("../functions/card-state.js");

let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log(`  ok  ${name}`); }

const H = 3600 * 1000;
const NOW = Date.parse("2026-11-16T12:00:00Z");
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();

test("the CommonJS copy is the ES module minus `export` (run scripts/gen-card-state-cjs.sh)", () => {
  const a = fs.readFileSync(new URL("../public/js/card-state.js", import.meta.url), "utf8").replace(/^export /gm, "").trimEnd();
  const b = fs.readFileSync(new URL("../functions/card-state.js", import.meta.url), "utf8")
    .replace(/^"use strict";\n\/\/ GENERATED[^\n]*\n/, "").replace(/\nmodule\.exports[^\n]*\n?$/, "").trimEnd();
  assert.strictEqual(b, a);
});

// ── The enumeration ─────────────────────────────────────────────────────
const STATUSES = ["backlog", "ready-for-testing", "ready-to-publish", "published-live", "archived"];
const FLAGS = {
  none: {},
  patchReady: { patchReady: true },
  buildAfterTrain: { buildAfterTrain: true },
  heldPatch: { patchReady: true, buildAfterTrain: true },
  queuedAfter: { queuedAfter: { itemId: "dep1", title: "Ahead" } },
  needsDecision: { blocked: { reason: "needs-decision", note: "A or B", setAt: iso(30 * H) } },
  waitingInput: { blocked: { reason: "waiting-on-input", note: "a file", setAt: iso(2 * H) } },
  modelUnavailable: { blocked: { reason: "model-unavailable", setAt: iso(H) } },
  toolsUnavailable: { blocked: { reason: "tools-unavailable", missing: ["wordpress-mcp"], setAt: iso(H) } },
  waitingDependency: { blocked: { reason: "waiting-on-dependency", note: "Waiting for: Dep" }, dependsOnItemIds: ["dep1"] },
  dependencyStuck: { blocked: { reason: "waiting-on-dependency", note: "Waiting for: Dep", stuckOn: { itemId: "dep1" } }, dependsOnItemIds: ["dep1"] },
  dependsOn: { dependsOnItemIds: ["dep1"] },
  revertRequested: { revertRequested: true },
  revertBlocked: { revertRequested: true, revertBlockedBy: ["Later ticket"] },
  buildingNoBeat: { lastFire: { status: "started", at: iso(5 * 60000), buildAttemptId: "a1" }, buildAttemptId: "a1" },
  buildingBeat: { lastFire: { status: "started", at: iso(30 * 60000), buildAttemptId: "a1" }, buildAttemptId: "a1", buildSession: { attemptId: "a1", phase: "testing", heartbeatAt: iso(3 * 60000) } },
  buildingLong: { lastFire: { status: "started", at: iso(3 * H), buildAttemptId: "a1" }, buildAttemptId: "a1", buildSession: { attemptId: "a1", phase: "building", heartbeatAt: iso(60000) } },
  fireRetrying: { lastFire: { status: "retrying", at: iso(60000), attempts: 1 } },
  fireFailed: { lastFire: { status: "failed", at: iso(60000), attempts: 3 } },
  buildErrored: { buildSession: { status: "error", reportedAt: iso(60000) } },
  round3: { testRound: 3 },
  mergeReady: { mergeReady: true },
  revertReady: { revertReady: true },
  deployPending: { mergeCommit: "m1", deployConclusion: "pending" },
  deploySuccess: { mergeCommit: "m1", deployConclusion: "success" },
  deployFailure: { mergeCommit: "m1", deployConclusion: "failure" },
};
const PROJECTS = {
  idle: { id: "p1", name: "P", trainStatus: "idle" },
  deploying: { id: "p1", name: "P", trainStatus: "deploying" },
  testsRunning: { id: "p1", name: "P", trainStatus: "deploying", trainHold: "tests-running" },
  testsRed: { id: "p1", name: "P", trainStatus: "deploying", trainHold: "tests-red", trainTestsRed: { "backlog-tracker-tests": { sha: "x" } } },
  queued: { id: "p1", name: "P", trainStatus: "deploying", trainHold: "queued", trainNote: "Queued behind DSP's deploy; starts by itself when that merges." },
  conflict: { id: "p1", name: "P", trainStatus: "conflict" },
  awaitingMerge: { id: "p1", name: "P", trainStatus: "awaiting-human-merge" },
  locked: { id: "p1", name: "P", trainLocked: true },
  redIdle: { id: "p1", name: "P", trainTestsRed: { "t": { sha: "x" } } },
};
const SIBLINGS = {
  none: [],
  testing: [{ id: "s1", projectId: "p1", title: "Sibling in testing", status: "ready-for-testing", deployCommit: "c1" }],
  reverting: [{ id: "s2", projectId: "p1", title: "Sibling coming off", status: "backlog", revertRequested: true }],
};

for (const [name, m] of [["esm", esm], ["cjs", cjs]]) {
  test(`${name}: every status × flag × project × sibling combination returns one line and one waitingOn`, () => {
    let n = 0;
    for (const status of STATUSES) for (const [fk, flags] of Object.entries(FLAGS)) for (const [pk, project] of Object.entries(PROJECTS)) for (const [sk, sibs] of Object.entries(SIBLINGS)) {
      const item = { id: "i1", projectId: "p1", title: "T", status, statusEnteredAt: iso(5 * H), updatedAt: iso(5 * H), deployCommit: status === "ready-for-testing" || status === "ready-to-publish" ? "c0" : undefined, ...flags };
      const ctx = { itemsById: Object.fromEntries([item, ...sibs, { id: "dep1", title: "Dep", status: "backlog", projectId: "p1" }].map((i) => [i.id, i])), projectItems: [item, ...sibs] };
      const s = m.cardState(item, project, NOW, ctx);
      const where = `${status}/${fk}/${pk}/${sk}`;
      assert.ok(typeof s.line === "string" && s.line.trim() && !/undefined|null|NaN/.test(s.line), `${where}: line "${s.line}"`);
      assert.ok(m.WAITING_ON.includes(s.waitingOn), `${where}: waitingOn ${s.waitingOn}`);
      assert.ok(typeof s.state === "string" && s.state, where);
      assert.ok(["open", "answer", "test", "approve", "deploy"].includes(s.action), `${where}: action ${s.action}`);
      n += 1;
    }
    assert.strictEqual(n, STATUSES.length * Object.keys(FLAGS).length * Object.keys(PROJECTS).length * Object.keys(SIBLINGS).length);
  });
}

for (const [name, m] of [["esm", esm], ["cjs", cjs]]) {
  test(`${name}: a ticket that waits for one this reader does not hold is never "Not sent to build"`, () => {
    const at = (ids, more = {}) => ({ id: "i", projectId: "p1", title: "T", status: "backlog", statusEnteredAt: iso(30 * H), dependsOnItemIds: ids, ...more });
    const listed = (item, opts) => m.needsAttention([item], [PROJECTS.idle], NOW, opts).map((e) => e.state);
    for (const id of ["elsewhere", "PH-12"]) {
      const s = m.cardState(at([id]), PROJECTS.idle, NOW, { itemsById: {} });
      assert.deepStrictEqual([s.state, s.line, s.waitingOn, s.warn], ["after-dependency", "Builds after another ticket", "another ticket", false], id);
      assert.deepStrictEqual(listed(at([id])), [], id);
      assert.deepStrictEqual(listed(at([id]), { dependencies: { [id]: { status: "backlog", title: "Ahead" } } }), [], id);
      assert.strictEqual(m.cardState(at([id]), PROJECTS.idle, NOW, { itemsById: {}, dependencies: { [id]: { status: "backlog", title: "Ahead" } } }).line, "Builds after Ahead");
      for (const d of [{ status: "published-live" }, null]) assert.deepStrictEqual(listed(at([id]), { dependencies: { [id]: d } }), ["not-sent"], "landed, or gone");
    }
    // Nor does a held docs drift ticket say it starts by itself, nor one with a place in the queue that it was not sent.
    assert.strictEqual(m.cardState(at(["x"], { buildAfterTrain: true, pipelineFiled: { step: "docs-drift" } }), PROJECTS.idle, NOW, { itemsById: {} }).state, "after-dependency");
    assert.strictEqual(m.cardState(at(["x"], { queuedAfter: { itemId: "z", title: "Z", crossProject: true } }), PROJECTS.idle, NOW, { itemsById: {} }).state, "queued");
    // Asked with no tickets at all (flow-metrics.js): the ticket's own state only.
    assert.strictEqual(m.cardState(at(["x"]), null, NOW).state, "backlog");
    assert.deepStrictEqual(listed(at([])), ["not-sent"]);
  });
}

test("a card from before statusEnteredAt, buildSession or testRound still gets a line (falls back to updatedAt)", () => {
  const s = esm.cardState({ status: "ready-for-testing", updatedAt: iso(3 * H) }, null, NOW);
  assert.strictEqual(s.line, "Ready to test · 3 h");
  assert.strictEqual(s.waitingOn, "tester");
  assert.strictEqual(esm.cardState({}, null, NOW).line, "In Backlog · not started");
});

test("the lines the ticket names", () => {
  const ctx = { itemsById: { dep1: { id: "dep1", title: "Dep", status: "backlog" }, a: { id: "a", title: "Ahead" } } };
  const L = (flags, status = "backlog", project = PROJECTS.idle, c = ctx) => esm.cardState({ id: "i", projectId: "p1", status, statusEnteredAt: iso(5 * H), ...flags }, project, NOW, c).line;
  assert.strictEqual(L(FLAGS.buildingBeat), "Building · testing · heard from 3 min ago");
  assert.strictEqual(L({ queuedAfter: { itemId: "a" } }), "Queued: builds after Ahead");
  // A person's own flag is a question for a person.
  assert.strictEqual(L({ blocked: { reason: "waiting-on-input", setBy: "owner@example.com", setAt: iso(50 * H) } }), "Waiting for your answer · 2 d");
  // A flag the pipeline raised and answers itself is not (16 Nov 2026): it waits on the automation, with no Answer prompt…
  const auto = (flags) => esm.cardState({ id: "i", projectId: "p1", status: "backlog", statusEnteredAt: iso(5 * H), ...flags }, PROJECTS.idle, NOW, ctx);
  const raised = { reason: "waiting-on-input", setBy: "build-report", setAt: iso(50 * H) };
  assert.deepStrictEqual([auto({ blocked: raised }).line, auto({ blocked: raised }).waitingOn, auto({ blocked: raised }).action], ["Being rebuilt by itself · nothing to answer", "automation", "open"]);
  // After two automatic answers it is with the senior model, still nothing for a person…
  assert.strictEqual(auto({ blocked: raised, autoAnswers: 2, autoRetries: 1 }).line, "With the senior model to make the call · nothing to answer");
  assert.strictEqual(auto({ blocked: raised, autoAnswers: 2, autoRetries: 1 }).waitingOn, "automation");
  assert.strictEqual(auto({ blocked: raised, autoAnswers: 2, autoRetries: 9 }).waitingOn, "automation", "with no question written it never reaches a person (22 Dec 2026)");
  assert.strictEqual(auto({ blocked: { ...raised, kind: "sent-back" } }).line, "With the senior model to make the call · nothing to answer");
  assert.strictEqual(auto({ blocked: raised, dependsOnItemIds: ["dep1"] }).waitingOn, "automation", "a flag the pipeline raised is not a question because the ticket has dependencies");
  // …until the senior model writes a question of its own.
  const question = { ...raised, setBy: "claude", question: "CSV or XLSX?", options: ["CSV", "XLSX"] };
  assert.strictEqual(auto({ blocked: question, autoAnswers: 1 }).waitingOn, "automation", "not before the senior model has tried");
  const stopped = auto({ blocked: question, autoAnswers: 2, autoRetries: 1, dependsOnItemIds: ["dep1"] });
  assert.deepStrictEqual([stopped.line, stopped.waitingOn, stopped.action], ["Needs your pick: one question, options to click · 2 d", "decision", "answer"]);
  // Ready for Testing with nothing for a person (17 Nov 2026): tests-only tickets and already-fixed flaky tickets wait on the automation.
  const rft = (flags) => esm.cardState({ id: "i", projectId: "p1", status: "ready-for-testing", statusEnteredAt: iso(5 * H), ...flags }, PROJECTS.idle, NOW, ctx);
  const only = { deployCommit: "c0", testOnly: true };
  assert.deepStrictEqual([rft({ ...only, trainTest: { sha: "c0", state: "running" } }).line, rft({ ...only, trainTest: { sha: "c0", state: "running" } }).waitingOn], ["Tests only · approves itself when its tests pass", "automation"]);
  assert.strictEqual(rft({ ...only, trainTest: { sha: "c0", state: "passed" } }).line, "Tests only · tests passed · approving by itself");
  for (const state of ["failed", "not-run"]) assert.strictEqual(rft({ ...only, trainTest: { sha: "c0", state } }).waitingOn, "tester", `tests ${state}: a person's again`);
  assert.strictEqual(rft({ deployCommit: "c0", testOnly: false, trainTest: { sha: "c0", state: "passed" } }).waitingOn, "tester", "a product change still waits for its tester");
  assert.strictEqual(rft({ ...only, revertRequested: true }).waitingOn !== "automation" || rft({ ...only, revertRequested: true }).state !== "auto-approving", true);
  const fixed = { noDeploymentRequired: true, autoRaised: true, flakyCaseId: "TC-68" };
  assert.deepStrictEqual([rft(fixed).line, rft(fixed).waitingOn], ["Already fixed · closes by itself", "automation"]);
  assert.strictEqual(rft({ ...fixed, autoRaised: false }).waitingOn, "tester", "a person's own no-deploy ticket still needs confirming");
  const listed = esm.needsAttention([
    { id: "t1", projectId: "p1", status: "ready-for-testing", statusEnteredAt: iso(5 * H), ...only, trainTest: { sha: "c0", state: "running" } },
    { id: "t2", projectId: "p1", status: "ready-for-testing", statusEnteredAt: iso(5 * H), ...fixed },
    { id: "t3", projectId: "p1", status: "ready-for-testing", statusEnteredAt: iso(5 * H), deployCommit: "c1" },
  ], [{ id: "p1", ...PROJECTS.idle }], NOW);
  assert.deepStrictEqual(listed.filter((x) => x.kind === "ticket").map((x) => x.id), ["t3"], "only the ticket a person has to test is listed");
  // The question a person gets: the senior model's own, recommended first, two or three answers. None written, none asked.
  const pq = (b) => esm.personQuestion({ blocked: { ...raised, ...b } });
  assert.deepStrictEqual(pq({ question: "  Ship the export as CSV or as XLSX? ", options: ["XLSX", "XLSX", "", "Both", { label: "CSV", recommended: true }, "Neither"] }), { question: "Ship the export as CSV or as XLSX?", options: [
    { label: "CSV", recommended: true }, { label: "XLSX", recommended: false }, { label: "Both", recommended: false }] });
  assert.strictEqual(pq({ question: "Why?", options: ["Only one"] }), null);
  assert.strictEqual(pq({ options: ["A", "B"] }), null);
  // Needs attention lists the stopped one and the person's flag, never the one being retried.
  const na = esm.needsAttention([
    { id: "r", projectId: "p1", status: "backlog", statusEnteredAt: iso(5 * H), blocked: raised },
    { id: "s", projectId: "p1", status: "backlog", statusEnteredAt: iso(5 * H), blocked: question, autoAnswers: 2, autoRetries: 2 },
    { id: "u", projectId: "p1", status: "backlog", statusEnteredAt: iso(50 * H), usageLimit: { since: iso(50 * H), resetsAt: null } },
    { id: "nd", projectId: "p1", status: "published-live", statusEnteredAt: iso(50 * H), mergeCommit: "m1", deployConclusion: "not-applicable" },
    { id: "df", projectId: "p1", status: "published-live", statusEnteredAt: iso(4 * H), mergeCommit: "m1", deployConclusion: "failure" },
  ], [{ id: "p1", ...PROJECTS.idle }], NOW);
  assert.deepStrictEqual(na.filter((x) => x.kind === "ticket").map((x) => x.id), ["s", "df"], "never a usage limit or a ticket with nothing to deploy; a failed deploy still shows");
  assert.strictEqual(L({ mergeCommit: "m1", deployConclusion: "not-applicable" }, "published-live"), "Live · nothing to deploy");
  // The usage-limit tag, in Sydney time (AEDT, then AEST).
  const lim = (resetsAt, extra = {}) => ({ usageLimit: { since: iso(H), resetsAt }, ...extra });
  assert.deepStrictEqual(esm.usageLimitTag(lim("2026-12-21T09:00:00Z"), Date.parse("2026-12-21T08:30:00Z")), { title: "Usage limit reached", detail: "Restarts Mon 21 Dec, 8:00 pm Sydney time", resetsAt: Date.parse("2026-12-21T09:00:00Z") });
  assert.match(esm.usageLimitTag(lim("2026-07-06T10:00:00Z"), Date.parse("2026-07-06T08:30:00Z")).detail, /^Restarts Mon 6 July?, 8:00 pm Sydney time$/);
  assert.strictEqual(auto(lim(null)).line, "Usage limit reached · restarts by itself when the limit lifts");
  assert.deepStrictEqual([auto(lim(null)).waitingOn, auto(lim(null)).action, auto(lim(iso(1))).line], ["automation", "open", "Usage limit lifted · restarts in turn, a few at a time"]);
  assert.strictEqual(auto(lim(null, { patchReady: true })).state, "landing", "gone once it is built");
  assert.strictEqual(auto(lim(null, { buildAttemptId: "a1", lastFire: { status: "started", at: iso(10 * 60000) }, buildSession: { attemptId: "a1", phase: "reading", heartbeatAt: iso(60000) } })).state, "building", "gone when a build starts");
  assert.strictEqual(L({ testRound: 2 }, "ready-for-testing"), "Ready to test · round 2 · 5 h");
  assert.strictEqual(L({ deployCommit: "c0" }, "ready-to-publish", PROJECTS.idle, { itemsById: {}, projectItems: [{ id: "i", projectId: "p1", status: "ready-to-publish", deployCommit: "c0" }, ...SIBLINGS.testing] }), "Approved · waits for Sibling in testing to be approved");
  assert.strictEqual(L(FLAGS.buildAfterTrain), "Rebuild waits for this release to merge");
  assert.strictEqual(L(FLAGS.revertBlocked), "Being taken off the release · blocked by Later ticket");
  assert.match(L({}, "ready-to-publish", { ...PROJECTS.testsRunning, trainHoldSince: iso(12 * 60000) }), /^Deploying · tests running 12 min$/);
  assert.strictEqual(L(FLAGS.deploySuccess, "published-live"), "Live · deploy checked");
  assert.strictEqual(L({}, "ready-to-publish", PROJECTS.queued), "Queued behind DSP's deploy");
});

test("a send-back the advisor is looking at says so, and waits on nobody; once decided the revert shows as before", () => {
  for (const m of [esm, cjs]) {
    const it = { id: "t", projectId: "p1", title: "T", status: "backlog", deployCommit: "c", revertRequested: true, triage: { status: "requested", requestedAt: iso(3 * 60000) } };
    const c = m.cardState(it, PROJECTS.idle, NOW, { itemsById: {} });
    assert.deepStrictEqual([c.line, c.waitingOn, c.warn], ["Sent back · the advisor is choosing the fix", "automation", false]);
    assert.strictEqual(m.cardState({ ...it, triage: { status: "done" } }, PROJECTS.idle, NOW, { itemsById: {} }).line, "Being taken off the release");
    assert.strictEqual(m.deployGate({ id: "p1" }, [it]).line, "Deploy to Main waits while the advisor decides about T");
  }
});

test("waitingOn names who the card waits for", () => {
  const W = (flags, status = "backlog", project = PROJECTS.idle) => esm.cardState({ id: "i", status, statusEnteredAt: iso(H), ...flags }, project, NOW, { itemsById: {} }).waitingOn;
  assert.strictEqual(W({}, "ready-for-testing"), "tester");
  assert.strictEqual(W({ deployCommit: "c" }, "ready-to-publish"), "approver");
  assert.strictEqual(W(FLAGS.needsDecision), "decision");
  assert.strictEqual(W(FLAGS.buildingBeat), "automation");
  assert.strictEqual(W(FLAGS.queuedAfter), "another ticket");
  assert.strictEqual(W({}, "ready-to-publish", PROJECTS.queued), "another project");
  assert.strictEqual(W({}), "nobody");
});

test("the thresholds table drives the warning state", () => {
  const T = esm.AGE_THRESHOLDS;
  assert.deepStrictEqual(Object.keys(T).sort(), ["backlog-blocked", "building", "not-sent", "ready-for-testing", "ready-to-publish"]);
  const warn = (status, ms, flags = {}) => esm.cardState({ status, statusEnteredAt: iso(ms), ...flags }, PROJECTS.idle, NOW, { itemsById: {} }).warn;
  assert.strictEqual(warn("ready-for-testing", T["ready-for-testing"] - 60000), false);
  assert.strictEqual(warn("ready-for-testing", T["ready-for-testing"]), true);
  assert.strictEqual(warn("ready-to-publish", T["ready-to-publish"], { deployCommit: "c" }), true);
  assert.strictEqual(warn("ready-to-publish", T["ready-to-publish"] - 60000, { deployCommit: "c" }), false);
  assert.strictEqual(warn("backlog", 0, { blocked: { reason: "needs-decision", setAt: iso(T["backlog-blocked"]) } }), true);
  assert.strictEqual(warn("backlog", 0, { blocked: { reason: "needs-decision", setAt: iso(H) } }), false);
  assert.strictEqual(warn("backlog", 0, FLAGS.buildingLong), true, "a build running past 2 h");
  assert.strictEqual(warn("backlog", 0, FLAGS.buildingBeat), false);
  assert.strictEqual(warn("backlog", T["not-sent"] - 60000), false);
  assert.strictEqual(warn("backlog", T["not-sent"]), true, "nobody has sent it for a day (test/pipeline-filed.test.js)");
});

test("ageLabel: quiet ages", () => {
  assert.deepStrictEqual([0, 3 * 60000, 2 * H, 47 * H, 72 * H].map(esm.ageLabel), ["just now", "3 min", "2 h", "47 h", "3 d"]);
});

// ── Train stuck clock ────────────────────────────────────────────────────
const train = (status, extra = {}) => ({ id: `t-${status}`, projectId: "p1", title: `T ${status}`, status, deployCommit: "c1", ...extra });
const STUCK_CASES = {
  "conflict": [{ id: "p1", trainStatus: "conflict" }, [train("ready-to-publish")]],
  "awaiting-human-merge": [{ id: "p1", trainStatus: "awaiting-human-merge" }, [train("ready-to-publish")]],
  "tests-red-no-culprit": [{ id: "p1", trainStatus: "deploying", trainHold: "tests-red", trainTestsRed: { w: {} } }, [train("ready-to-publish")]],
  "locked-unapproved": [{ id: "p1", trainLocked: true }, [train("ready-to-publish"), train("ready-for-testing")]],
  "revert-blocked": [{ id: "p1" }, [{ id: "r", projectId: "p1", status: "backlog", revertRequested: true, revertBlockedBy: ["Later"] }]],
  "deploy-refused": [{ id: "p1", trainLocked: true }, [train("ready-to-publish", { blocked: { reason: "waiting-on-input", note: "WordPress side not applied. Hero check fails on 4 pages.", setBy: "claude" } })]],
};
for (const [name, m] of [["esm", esm], ["cjs", cjs]]) {
  test(`${name}: trainStuckSince set and cleared for each of the five stuck states, one escalation per spell`, () => {
    for (const [reason, [project, items]] of Object.entries(STUCK_CASES)) {
      assert.strictEqual(m.trainStuckReason(project, items), reason);
      // Enters: stamped.
      let p = { ...project };
      let patch = m.trainStuckPatch(p, items, NOW);
      assert.deepStrictEqual(patch, { trainStuckSince: new Date(NOW).toISOString(), trainStuckReason: reason, trainStuckEscalatedAt: null }, reason);
      p = { ...p, ...patch };
      // Still stuck, under the threshold: no write.
      const limit = m.TRAIN_STUCK_THRESHOLDS[reason];
      assert.strictEqual(m.trainStuckPatch(p, items, NOW + limit - 1), null, `${reason}: before threshold`);
      // Past the threshold: one escalation.
      patch = m.trainStuckPatch(p, items, NOW + limit);
      assert.ok(patch && patch.trainStuckEscalatedAt, `${reason}: escalated`);
      p = { ...p, ...patch };
      let escalations = 1;
      for (let k = 1; k <= 20; k++) {
        const again = m.trainStuckPatch(p, items, NOW + limit + k * H);
        if (again && again.trainStuckEscalatedAt) escalations += 1;
        assert.strictEqual(again, null, `${reason}: no repeat`);
      }
      assert.strictEqual(escalations, 1);
      // The state ends: cleared, and a clean project gets no write.
      const cleared = m.trainStuckPatch({ ...p, trainStatus: "idle", trainHold: null, trainTestsRed: null, trainLocked: false }, [], NOW + 2 * limit);
      assert.deepStrictEqual(cleared, { trainStuckSince: null, trainStuckReason: null, trainStuckEscalatedAt: null }, `${reason}: cleared`);
      assert.strictEqual(m.trainStuckPatch({ id: "p1" }, [], NOW), null);
    }
    assert.strictEqual(m.TRAIN_STUCK_THRESHOLDS["locked-unapproved"], 12 * H);
    assert.strictEqual(m.TRAIN_STUCK_THRESHOLDS["conflict"], 2 * H);
  });
}

// a1url1yfUzDeQ2TIRPyZ (23 Dec 2026): what was refused is remembered, so the
// reason and what clears it are shown instead of the same button.
test("a refusal holds while the train is what was refused, says why and what clears it, and ends when anything on it changes", () => {
  const items = [train("ready-to-publish", { id: "a", title: "Alternatives" }), train("ready-to-publish", { id: "b" })];
  for (const m of [esm, cjs]) {
    const p = { id: "p1", trainLocked: true, deployRefused: { key: m.deployTrainKey(items), reason: "Not merged: the hero check failed.", action: "Send Alternatives back.", at: iso(H) } };
    const gate = m.deployGate(p, items);
    assert.deepStrictEqual([gate.kind, gate.line], ["refused", "Deploy to Main was refused: the hero check failed. Next: Send Alternatives back."]);
    assert.strictEqual(m.trainStuckReason(p, items), "deploy-refused");
    assert.strictEqual(m.trainState(p, items, NOW).state, "deploy-refused");
    assert.strictEqual(m.cardState(items[1], p, NOW, { projectItems: items }).line, "Approved · Deploy to Main was refused · 60 min".replace("60 min", "1 h"));
    const flagged = [{ ...items[0], blocked: { reason: "waiting-on-input" } }, items[1]];
    assert.match(m.deployRefusedAction(flagged), /clear the flag on Alternatives/);
    const held = { ...p, deployRefused: { ...p.deployRefused, key: m.deployTrainKey(flagged) } };
    assert.ok(m.deployWithheld(held, flagged));
    assert.strictEqual(m.deployWithheld(held, items), null, "the flag was cleared");
    assert.strictEqual(m.deployWithheld(p, [items[1]]), null, "a ticket came off");
    assert.strictEqual(m.deployWithheld({ ...p, deployRefused: { ...p.deployRefused, retry: true } }, items), null);
    assert.strictEqual(m.deployWithheld({ id: "p1" }, items), null);
    // The key is the same whether a time came from the browser's SDK or REST.
    const when = "2026-12-23T05:00:00.123456Z";
    assert.strictEqual(m.deployTrainKey([{ ...items[0], approvedAt: when }]), m.deployTrainKey([{ ...items[0], approvedAt: { toMillis: () => Date.parse(when) } }]));
  }
});

test("a ticket refused at deploy says it is coming off by itself, or why it could not", () => {
  const p = { id: "p1", trainLocked: true };
  const refused = (more) => train("ready-to-publish", { id: "a", deployRefusal: { status: "open", reason: "Kevel's line has no source.", at: iso(H), ...more } });
  const off = esm.cardState(refused(), p, NOW, { projectItems: [refused()] });
  assert.deepStrictEqual([off.state, off.waitingOn], ["deploy-taken-off", "automation"]);
  assert.match(off.line, /^Refused at deploy · being taken off the release · Kevel's line has no source/);
  const stuck = refused({ stopped: "Kevel's line has no source. It stays on the release because \"Guide\" is built on it." });
  const s = esm.cardState(stuck, p, NOW, { projectItems: [stuck] });
  assert.deepStrictEqual([s.state, s.waitingOn], ["deploy-refused", "decision"]);
  assert.strictEqual(esm.cardState({ status: "backlog", patchReady: true, factCheck: { status: "requested", requestedAt: iso(H) } }, p, NOW).line, "Built · its facts are being checked");
});

test("a red train with a pinned culprit is not 'no culprit'; a change of reason restarts the clock", () => {
  const items = [train("ready-to-publish", { trainTest: { state: "failed", sha: "c1" } })];
  assert.strictEqual(esm.trainStuckReason({ id: "p1", trainHold: "tests-red", trainTestsRed: { w: {} } }, items), null);
  const p = { id: "p1", trainStatus: "conflict", trainStuckSince: iso(5 * H), trainStuckReason: "awaiting-human-merge", trainStuckEscalatedAt: iso(H) };
  assert.strictEqual(esm.trainStuckPatch(p, [], NOW).trainStuckReason, "conflict");
  assert.strictEqual(esm.trainStuckPatch(p, [], NOW).trainStuckEscalatedAt, null);
});

// ── A refused Deploy to Main (17 Dec 2026) ───────────────────────────────
// 16 Dec: the Deploy session refused the PH Website train twice; both times
// the cards and the train still said "Approved · ready for Deploy to Main".
test("a refused Deploy to Main shows on the card and the train, never as ready", () => {
  const note = "WordPress side not applied. Deploy stopped before any write to personalisationhub.com: 4 pages already fail the hero check. Decide one of: …";
  const p = { id: "p1", trainLocked: true, deployNotifyRequestedAt: iso(H) };
  const flagged = [train("ready-to-publish", { id: "a", blocked: { reason: "waiting-on-input", note, setBy: "claude", setAt: iso(H / 2) } }), train("ready-to-publish", { id: "b" })];
  for (const m of [esm, cjs]) {
    for (const it of flagged) {
      const c = m.cardState(it, p, NOW, { projectItems: flagged });
      assert.strictEqual(c.state, "deploy-refused", it.id);
      assert.strictEqual(c.waitingOn, "decision");
      assert.ok(/^Deploy refused · Deploy stopped before any write/.test(c.line), c.line);
      assert.ok(!/ready for Deploy to Main/.test(c.line));
    }
    const t = m.trainState({ ...p, trainStuckReason: "deploy-refused", trainStuckSince: iso(H / 2) }, flagged, NOW);
    assert.strictEqual(t.state, "deploy-refused");
    assert.strictEqual(t.waitingOn, "decision");
    assert.ok(/^Deploy refused · /.test(t.line), t.line);
    // A routine error after the last approval, with no flag on the cards.
    const plain = [train("ready-to-publish", { approvedAt: iso(3 * H) })];
    const errored = { id: "p1", deployRoutine: { status: "error", finishedAt: iso(H), errorMessage: "Deploy refused: the train is unchanged (head 713eaafa). More." } };
    assert.strictEqual(m.trainStuckReason(errored, plain), "deploy-refused");
    assert.strictEqual(m.cardState(plain[0], errored, NOW, { projectItems: plain }).line, "Deploy refused · the train is unchanged (head 713eaafa) · 1 h");
    // An error from before the latest approval is history, not a refusal.
    const older = { id: "p1", deployRoutine: { status: "error", finishedAt: iso(5 * H) } };
    assert.strictEqual(m.trainStuckReason(older, plain), null);
    assert.strictEqual(m.cardState(plain[0], older, NOW, { projectItems: plain }).state, "approved");
    // A finished deploy is no refusal.
    assert.strictEqual(m.trainStuckReason({ id: "p1", deployRoutine: { status: "done", finishedAt: iso(H) } }, plain), null);
  }
});

test("a Deploy session at work shows as Deploying, not as ready", () => {
  const items = [train("ready-to-publish", { approvedAt: iso(3 * H) })];
  const p = { id: "p1", trainLocked: true, deployRoutine: { status: "in-progress", firedAt: iso(H / 2), heartbeatAt: iso(60000) } };
  for (const m of [esm, cjs]) {
    const c = m.cardState(items[0], p, NOW, { projectItems: items });
    assert.strictEqual(c.state, "deploying");
    assert.strictEqual(c.waitingOn, "automation");
    assert.strictEqual(c.line, "Deploying · Deploy session applying the site · 30 min");
    const t = m.trainState(p, items, NOW);
    assert.strictEqual(t.state, "deploying");
    assert.strictEqual(t.line, "Deploying · Deploy session applying the site · 30 min");
    // A run from before the last approval is not this train's.
    const old = { ...p, deployRoutine: { status: "in-progress", firedAt: iso(5 * H) } };
    assert.strictEqual(m.cardState(items[0], old, NOW, { projectItems: items }).state, "approved");
  }
});

// ── Deploy gate (header reason) ──────────────────────────────────────────
test("deployGate names why Deploy to Main is missing, with the next action", () => {
  const approved = train("ready-to-publish");
  assert.strictEqual(esm.deployGate({ id: "p1" }, [approved, { ...train("ready-for-testing"), title: "Half done" }]).line, "Deploy to Main appears when Half done is approved or sent back");
  assert.strictEqual(esm.deployGate({ id: "p1" }, [approved, { id: "r", projectId: "p1", title: "Rejected", status: "backlog", revertRequested: true }]).line, "Deploy to Main appears when the revert of Rejected finishes");
  assert.strictEqual(esm.deployGate(PROJECTS.queued, [approved]).line, "Queued behind DSP's deploy");
  assert.match(esm.deployGate({ id: "p1", trainTestsRed: { "backlog-tracker-tests": {} } }, [approved]).line, /^Tests failing: backlog-tracker-tests — nobody is pinned/);
  assert.match(esm.deployGate({ id: "p1", trainTestsRed: { "w": {} } }, [{ ...approved, title: "Breaker", trainTest: { state: "failed", sha: "c1" } }]).line, /Breaker is being sent back/);
  assert.strictEqual(esm.deployGate({ id: "p1" }, [approved]), null, "nothing in the way: the button shows");
  assert.strictEqual(esm.deployGate({ id: "p1" }, []), null);
});

// ── Needs attention ──────────────────────────────────────────────────────
test("needsAttention lists a stale Ready for Testing card, a blocked card and a red train, oldest first", () => {
  const projects = [{ id: "p1", name: "One", trainStatus: "deploying", trainHold: "tests-red", trainTestsRed: { w: {} }, trainStuckReason: "tests-red-no-culprit", trainStuckSince: iso(3 * H) }];
  const items = [
    { id: "stale", projectId: "p1", title: "Stale", status: "ready-for-testing", deployCommit: "c1", statusEnteredAt: iso(30 * H), createdByEmail: "owner@example.com" },
    { id: "blocked", projectId: "p1", title: "Blocked", status: "backlog", blocked: { reason: "needs-decision", setAt: iso(10 * H) }, createdByEmail: "someone@ph.example" },
    { id: "quiet", projectId: "p1", title: "Quiet", status: "backlog", statusEnteredAt: iso(20 * H) },
    { id: "live", projectId: "p1", title: "Live", status: "published-live", deployConclusion: "success" },
  ];
  const list = esm.needsAttention(items, projects, NOW);
  assert.deepStrictEqual(list.map((e) => e.id), ["stale", "blocked", "p1"]);
  assert.strictEqual(list[0].action, "test");
  assert.strictEqual(list[0].warn, true);
  assert.strictEqual(list[1].action, "answer");
  assert.strictEqual(list[2].kind, "train");
  assert.match(list[2].line, /no ticket is pinned/);
  assert.deepStrictEqual(cjs.needsAttention(items, projects, NOW), list, "same output from the CommonJS copy");
  // Waiting on me.
  const mine = list.filter((e) => esm.waitingOnMe(e, { email: "owner@example.com", canApprove: false }));
  assert.deepStrictEqual(mine.map((e) => e.id), ["stale"]);
  const approver = list.filter((e) => esm.waitingOnMe(e, { email: "x@ph.example", canApprove: true }));
  assert.deepStrictEqual(approver.map((e) => e.id), ["stale", "p1"]);
  assert.deepStrictEqual(list.filter((e) => esm.waitingOnMe(e, { email: "someone@ph.example" })).map((e) => e.id), ["blocked"]);
});

test("Waiting on me follows approval routing: the routed approver and the deployment owner (5IrenAlxufZqgRYWz2Dn)", () => {
  const projects = [{ id: "p1", name: "One", deploymentOwnerEmail: "dana@ph.example" }];
  const items = [
    { id: "t1", projectId: "p1", title: "To test", status: "ready-for-testing", deployCommit: "c1", statusEnteredAt: iso(30 * H), routedApproverEmail: "tom@ph.example", routedDeployOwnerEmail: "dana@ph.example" },
    { id: "t2", projectId: "p1", title: "Approved", status: "ready-to-publish", deployCommit: "c2", statusEnteredAt: iso(30 * H), routedDeployOwnerEmail: "dana@ph.example" },
  ];
  const list = esm.needsAttention(items, projects, NOW);
  const ids = (viewer) => list.filter((e) => esm.waitingOnMe(e, viewer)).map((e) => e.id).sort();
  assert.ok(list.find((e) => e.id === "t1").routedApproverEmail === "tom@ph.example");
  assert.deepStrictEqual(ids({ email: "Tom@ph.example", canApprove: false }), ["t1"], "the routed approver: the ticket to sign off, not the deploy");
  assert.deepStrictEqual(ids({ email: "dana@ph.example", canApprove: false }), [], "the deployment owner waits for the train to be approved");
  // Once the whole train is approved, it waits on the deployment owner.
  const approved = esm.needsAttention([items[1]], projects, NOW);
  assert.deepStrictEqual(approved.filter((e) => esm.waitingOnMe(e, { email: "dana@ph.example" })).map((e) => e.id), ["t2"], "the approved ticket waiting for Deploy to Main");
  assert.deepStrictEqual(approved.filter((e) => esm.waitingOnMe(e, { email: "tom@ph.example" })).map((e) => e.id), [], "not the approver's any more");
  assert.deepStrictEqual(ids({ email: "else@ph.example", canApprove: false }), [], "nobody else");
  assert.deepStrictEqual(cjs.needsAttention(items, projects, NOW), list, "same output from the CommonJS copy");
});

test("a stuck train under its threshold is not listed; an escalated one is", () => {
  const p = { id: "p1", name: "One", trainStatus: "conflict", trainStuckReason: "conflict", trainStuckSince: iso(30 * 60000) };
  assert.strictEqual(esm.needsAttention([], [p], NOW).length, 0);
  assert.strictEqual(esm.needsAttention([], [{ ...p, trainStuckSince: iso(3 * H) }], NOW).length, 1);
  assert.strictEqual(esm.needsAttention([], [{ ...p, trainStuckEscalatedAt: iso(0) }], NOW).length, 1);
});

test("statusEnteredPatch: only a real status change, never a loop, a writer's own stamp wins", () => {
  assert.deepStrictEqual(esm.statusEnteredPatch({ status: "backlog" }, { status: "ready-for-testing" }, "now"), { statusEnteredAt: "now" });
  assert.deepStrictEqual(esm.statusEnteredPatch(undefined, { status: "backlog" }, "now"), { statusEnteredAt: "now" }, "a new card");
  assert.strictEqual(esm.statusEnteredPatch({ status: "backlog" }, { status: "backlog", title: "x" }, "now"), null);
  assert.strictEqual(esm.statusEnteredPatch({ status: "backlog", statusEnteredAt: iso(H) }, { status: "archived", statusEnteredAt: iso(0) }, "now"), null, "stamped by the writer");
  assert.deepStrictEqual(esm.statusEnteredPatch({ status: "backlog", statusEnteredAt: iso(H) }, { status: "archived", statusEnteredAt: iso(H) }, "now"), { statusEnteredAt: "now" });
  assert.strictEqual(esm.statusEnteredPatch({ status: "x" }, undefined, "now"), null, "a delete");
});

test("ownerAttention: answers waiting with no account owner, only while the server says so", () => {
  for (const m of [null, {}, { key: "PH-1" }, { noOwner: { since: iso(H), count: 0 } }]) assert.deepStrictEqual(esm.ownerAttention(m, NOW), []);
  const [e] = esm.ownerAttention({ key: "", noOwner: { since: iso(5 * H), count: 83 } }, NOW);
  assert.match(e.line, /^83 answers are waiting for a decision, and no account is marked as the account owner/);
  assert.deepStrictEqual([e.ageMs, e.warn, esm.WAITING_ON.includes(e.waitingOn)], [5 * H, true, true]);
});

test("startAttention: one entry per Routine that is not starting, never one per ticket (GLSHHTwOUCcuz7VshLUF)", () => {
  const r = (over = {}) => ({ kind: "build", account: "console", label: "The console's Routine", openedAt: iso(H), since: iso(2 * H), tries: 4, cause: "C.", action: "Next: A.", fails: [{ itemId: "t1", projectId: "p1", n: 3 }, { itemId: "t2", projectId: "p2", n: 1 }], ...over });
  for (const m of [null, {}, { routines: {} }, { routines: { a: null, b: r({ openedAt: null }), c: r({ fails: [] }) } }]) assert.deepStrictEqual(esm.startAttention(m, NOW), []);
  const [e, ...none] = esm.startAttention({ routines: { build_console: r() } }, NOW);
  assert.strictEqual(none.length, 0);
  assert.strictEqual(e.line, `Builds are not starting · since ${esm.sydneyTime(NOW - 2 * H)} Sydney time · 4 tries. C. Next: A.`);
  assert.deepStrictEqual([e.kind, e.ageMs, e.warn, e.waitingOn, e.projectId], ["routine", 2 * H, true, "decision", "p1"]);
  assert.match(esm.startAttention({ routines: { x: r({ kind: "deploy" }) } }, NOW)[0].line, /^Deploy sessions are not starting/);
  assert.deepStrictEqual(cjs.startAttention({ routines: { build_console: r() } }, NOW), [e]);
  // The tickets themselves are not listed as well, however long they wait; a Fable ticket still is after a day.
  const t1 = (kind) => ({ id: "t1", projectId: "p1", title: "T", status: "backlog", startNotice: { kind, text: "x", at: iso(30 * H) } });
  assert.deepStrictEqual(esm.needsAttention([t1("no-model")], [], NOW), []);
  assert.strictEqual(esm.needsAttention([t1("fable-wait")], [], NOW).length, 1);
});

test("tools-unavailable (Flow 8/9): names the missing tool, waits on a decision, and shows on Needs attention", () => {
  const card = { id: "t1", projectId: "p", status: "backlog", title: "Hero copy", blocked: { reason: "tools-unavailable", missing: ["wordpress-mcp"], setAt: iso(30 * H) } };
  const st = esm.cardState(card, {}, NOW);
  assert.strictEqual(st.state, "tools-unavailable");
  assert.match(st.line, /^Not built: this session has no wordpress-mcp/);
  assert.strictEqual(st.waitingOn, "decision");
  assert.ok(esm.needsAttention([card], [{ id: "p", name: "P" }], NOW).some((x) => x.id === "t1"), "listed for a person");
  assert.match(esm.cardState({ ...card, blocked: { reason: "tools-unavailable", setAt: iso(H) } }, {}, NOW).line, /^Not built: a tool this project needs is missing/);
});

// ── A fix for the release that is closing (PglMzjEGriViQfHEnC4k, 25 Dec 2026) ─
const fixOf = (ids, more = {}) => ({ id: "f", projectId: "p1", title: "Correct the three statements", status: "backlog", statusEnteredAt: iso(H), releaseFix: { itemIds: ids, setBy: "claude", setAt: iso(H) }, ...more });
test("releaseFix counts only while a ticket it names is on the train, and never while the merge runs", () => {
  const items = [train("ready-to-publish", { id: "a" }), { id: "b", projectId: "p1", status: "backlog" }];
  for (const m of [esm, cjs]) {
    assert.strictEqual(m.isReleaseFix(fixOf(["a"]), items), true);
    for (const none of [fixOf(["b"]), fixOf(["zz"]), fixOf([]), fixOf(["f"]), fixOf(["a"], { status: "ready-for-testing" }), { ...fixOf(["a"]), releaseFix: null }, { ...fixOf(["a"]), releaseFix: { itemIds: "a" } }, null]) assert.strictEqual(m.isReleaseFix(none, items), false, JSON.stringify(none));
    assert.strictEqual(m.passesTrainLock(fixOf(["a"]), { trainLocked: true }, items), true);
    for (const p of [{ trainReady: true }, { trainStatus: "deploying" }, { trainStatus: "awaiting-human-merge" }]) assert.strictEqual(m.passesTrainLock(fixOf(["a"]), p, items), false, JSON.stringify(p));
    // A release group is one release: a fix in one project may correct the other's.
    const projects = { p1: { id: "p1", releaseGroupId: "g" }, p2: { id: "p2", releaseGroupId: "g" }, p3: { id: "p3" } };
    const all = [...items, fixOf(["a"], { projectId: "p2" }), { id: "x", projectId: "p3" }];
    assert.deepStrictEqual(m.releaseContext(projects.p2, all, projects).releaseItems.map((i) => i.id), ["a", "b", "f"]);
    assert.deepStrictEqual(m.releaseContext(projects.p2, all, projects).trainItems.map((i) => i.id), ["a"]);
  }
});

test("Test step 7: a refused release nothing is fixing says so after an hour and names the way out; a fix under way or a ticket sent back takes it off the list", () => {
  const a = train("ready-to-publish", { id: "a", title: "Alternatives", approvedAt: iso(9 * H), blocked: { reason: "waiting-on-input", kind: "wordpress-step", note: "Three statements failed the fact check.", setBy: "claude", setAt: iso(3 * H) } });
  const b = train("ready-to-publish", { id: "b", title: "Guide", approvedAt: iso(9 * H) });
  const stuckFor = (h) => ({ id: "p1", name: "P", trainLocked: true, trainStuckReason: "deploy-refused", trainStuckSince: iso(h * H) });
  const listed = (m, p, items) => m.needsAttention(items, [p], NOW).find((e) => e.kind === "train");
  for (const m of [esm, cjs]) {
    assert.strictEqual(m.TRAIN_STUCK_THRESHOLDS["deploy-refused"], H);
    const e = listed(m, stuckFor(2), [a, b]);
    assert.strictEqual(e.line, "Deploy refused · nothing is fixing it · Three statements failed the fact check · Next: file a fix for this release, or send the refused ticket back · 2 h");
    assert.strictEqual(listed(m, stuckFor(0.5), [a, b]), undefined, "not before an hour");
    // Marked and never sent to build: still nothing fixing it, and the way out is that.
    assert.match(listed(m, stuckFor(2), [a, b, fixOf(["a"])]).line, /nothing is fixing it .* Next: send "Correct the three statements" to build, it fixes this release/);
    // Under way: no entry for the release, and its cards say what it waits for.
    for (const going of [{ buildAfterTrain: true }, { patchReady: true }, { lastFire: { status: "started", at: iso(H / 4) } }]) {
      const items = [a, b, fixOf(["a"], going)];
      assert.strictEqual(m.trainStuckReason(stuckFor(2), items), null, JSON.stringify(going));
      assert.strictEqual(listed(m, stuckFor(2), items), undefined);
      assert.deepStrictEqual(m.trainStuckPatch(stuckFor(2), items, NOW), { trainStuckSince: null, trainStuckReason: null, trainStuckEscalatedAt: null }, "the hour starts again if it stops");
      const s = m.cardState(a, stuckFor(2), NOW, { projectItems: items });
      assert.deepStrictEqual([s.line, s.waitingOn], ['Refused at deploy · "Correct the three statements" is being built to fix it', "automation"]);
      assert.strictEqual(m.cardState(b, stuckFor(2), NOW, { projectItems: items }).line, 'Approved · waits for "Correct the three statements", which fixes this release');
      assert.match(m.trainState(stuckFor(2), items, NOW).line, /^Deploy refused · "Correct the three statements" is being built to fix it$/);
    }
    // A mark naming a ticket that is not on this release changes nothing.
    assert.strictEqual(m.trainStuckReason(stuckFor(2), [a, b, fixOf(["zz"], { buildAfterTrain: true })]), "deploy-refused");
    // Sent back: coming off.
    assert.strictEqual(m.trainStuckReason(stuckFor(2), [b, { ...a, status: "backlog", revertRequested: true }]), null);
    // Refused by report only, and a ticket sent back since.
    const p = { ...stuckFor(2), deployRoutine: { status: "error", finishedAt: iso(3 * H), errorMessage: "Alternatives: failed." } };
    assert.strictEqual(m.trainStuckReason(p, [b]), "deploy-refused");
    assert.strictEqual(m.trainStuckReason(p, [b, { id: "a", projectId: "p1", status: "backlog", revertedCommits: ["c1"], lastFailureReason: { at: iso(2 * H) } }]), null);
    // A refusal that says to click again keeps that as the way out.
    const again = { ...p, deployRefused: { key: m.deployTrainKey([b]), retry: true, action: "Click Deploy to Main again.", reason: "x" } };
    assert.match(m.trainState(again, [b], NOW).line, /Next: click Deploy to Main again/);
  }
});

test("a landed fix: the release is locked waiting for its approval, not refused; approved, Deploy to Main is offered", () => {
  const a = train("ready-to-publish", { id: "a", title: "Alternatives", approvedAt: iso(9 * H) });
  const landed = (status, more = {}) => train(status, { id: "f", title: "Correct the three statements", deployCommit: "c9", releaseFixLanded: { itemIds: ["a"], at: iso(H) }, ...more });
  for (const m of [esm, cjs]) {
    const p = { id: "p1", trainLocked: true, deployRoutine: { status: "error", finishedAt: iso(3 * H), errorMessage: "Three statements failed." }, deployRefused: { key: m.deployTrainKey([a]), reason: "Three statements failed.", at: iso(3 * H) } };
    assert.strictEqual(m.trainStuckReason(p, [a]), "deploy-refused");
    const testing = [a, landed("ready-for-testing")];
    assert.strictEqual(m.trainStuckReason(p, testing), "locked-unapproved");
    assert.match(m.trainState(p, testing, NOW).line, /^Release locked · Correct the three statements not approved yet/);
    const approved = [a, landed("ready-to-publish", { approvedAt: iso(H / 2) })];
    assert.strictEqual(m.deployWithheld(p, approved), null, "something changed since the refusal");
    assert.strictEqual(m.trainStuckReason(p, approved), null);
    assert.strictEqual(m.trainState(p, approved, NOW).state, "approved");
  }
});

test("a refused ticket that cannot come off names the fix as a way out, and a waiting fix says where it lands", () => {
  const stuck = train("ready-to-publish", { id: "a", deployRefusal: { status: "open", reason: "No source.", stopped: "Kevel's line has no source. It stays on the release because \"Guide\" is built on it.", at: iso(H) } });
  assert.match(esm.cardState(stuck, { id: "p1", trainLocked: true }, NOW, { projectItems: [stuck] }).line, / · Next: file a fix for this release, or send the other ticket back too/);
  const on = train("ready-to-publish", { id: "a" });
  const line = (f, p = { id: "p1", trainLocked: true }) => esm.cardState(f, p, NOW, { itemsById: { a: on, f } }).line;
  assert.strictEqual(line(fixOf(["a"], { buildAfterTrain: true })), "Fixes this release · its build starts by itself");
  assert.strictEqual(line(fixOf(["a"], { buildAfterTrain: true, patchReady: true })), "Built · lands on this release, which it fixes");
  assert.strictEqual(line(fixOf(["a"], { buildAfterTrain: true, patchReady: true }), { id: "p1", trainLocked: true, trainReady: true }), "Built · joins the next release");
});

test("a fix queued behind a patch held for the next release is not under way: the refused release says nothing is fixing it after an hour; behind a running build it is", () => {
  const a = train("ready-to-publish", { id: "a", title: "Alternatives", approvedAt: iso(9 * H), blocked: { reason: "waiting-on-input", kind: "wordpress-step", note: "Three statements failed.", setBy: "claude", setAt: iso(3 * H) } });
  const p = { id: "p1", name: "P", trainLocked: true, trainStuckReason: "deploy-refused", trainStuckSince: iso(2 * H) };
  const f = fixOf(["a"], { queuedAfter: { itemId: "w1", title: "Ahead", at: iso(2 * H) } });
  const w1 = { id: "w1", projectId: "p1", title: "Ahead", status: "backlog", statusEnteredAt: iso(5 * H) };
  // In a position past the first of the list too: the item list, not an index, is what is read.
  const with_ = (ahead) => [{ id: "z", projectId: "p1", status: "backlog" }, a, f, ...(ahead ? [ahead] : [])];
  for (const m of [esm, cjs]) {
    const stuck = with_({ ...w1, patchReady: true, buildAfterTrain: true });
    for (const ctx of [{}, m.releaseContext(p, stuck, { p1: p })]) {
      assert.strictEqual(m.trainStuckReason(p, stuck, ctx), "deploy-refused");
      const s = m.trainState(p, stuck, NOW, ctx);
      assert.deepStrictEqual([s.warn, s.waitingOn], [true, "decision"]);
      assert.match(s.line, /^Deploy refused · nothing is fixing it · Three statements failed · Next: send "Correct the three statements" to build/);
    }
    assert.strictEqual(m.needsAttention(stuck, [p], NOW).filter((e) => e.kind === "train").length, 1);
    assert.strictEqual(m.trainState({ ...p, trainStuckSince: iso(H / 2) }, stuck, NOW).warn, false, "not before an hour");
    assert.match(m.cardState(a, p, NOW, { projectItems: stuck }).line, /fixes it\. Next: send that to build/);
    // A build that is running, a patch about to land, or one this list does not hold: it is under way.
    for (const ahead of [{ ...w1, lastFire: { status: "started", at: iso(H / 4) } }, { ...w1, patchReady: true }, null]) {
      assert.strictEqual(m.trainStuckReason(p, with_(ahead)), null, JSON.stringify(ahead));
      assert.strictEqual(m.needsAttention(with_(ahead), [p], NOW).filter((e) => e.kind === "train").length, 0);
    }
  }
});

test("a fix whose correction was on main already ends the refusal too, though it has no commit on the train", () => {
  const a = train("ready-to-publish", { id: "a", title: "Alternatives", approvedAt: iso(9 * H) });
  const p = { id: "p1", trainLocked: true, deployRoutine: { status: "error", finishedAt: iso(3 * H), errorMessage: "Three statements failed." } };
  const f = (status, at) => ({ id: "f", projectId: "p1", title: "Correct", status, noDeploymentRequired: true, releaseFixLanded: { itemIds: ["a"], at } });
  for (const m of [esm, cjs]) {
    for (const status of ["ready-for-testing", "published-live"]) assert.strictEqual(m.trainStuckReason(p, [a, f(status, iso(H))]), null, status);
    assert.strictEqual(m.trainStuckReason(p, [a, f("ready-for-testing", iso(4 * H))]), "deploy-refused", "refused again since");
    assert.strictEqual(m.trainStuckReason(p, [a, f("backlog", iso(H))]), "deploy-refused", "sent back");
  }
});

// ── The release is held on the fix itself (second review, 25 Dec 2026) ───────
test("a release with a fix still to land is withheld and names it, whatever is refused or recorded; with every fix on it and approved it is offered", () => {
  const a = train("ready-to-publish", { id: "a", title: "Alternatives", approvedAt: iso(9 * H) });
  const b = train("ready-to-publish", { id: "b", title: "Guide", deployCommit: "c2", approvedAt: iso(9 * H) });
  const going = { lastFire: { status: "started", at: iso(H / 4) } };
  const on = (id, title) => train("ready-to-publish", { id, title, deployCommit: "c9", approvedAt: iso(H / 2), releaseFixLanded: { itemIds: ["b"], at: iso(H) } });
  for (const m of [esm, cjs]) {
    // b's wordpress-step flag went when the fix landed; the fix was sent back since.
    for (const deployRefused of [undefined, null, { key: m.deployTrainKey([a, b]), retry: true, reason: "x" }, { key: "another train", reason: "x" }]) {
      const p = { id: "p1", trainLocked: true, deployRefused }, items = [a, b, fixOf(["b"], going)];
      const held = m.deployWithheld(p, items);
      assert.strictEqual(held.reason, 'This release waits for "Correct the three statements" to be built and approved.');
      assert.strictEqual(held.action, 'When "Correct the three statements" has landed, approve it and click Deploy to Main.');
      assert.deepStrictEqual([held.refused, held.fixes.map((f) => f.id)], [null, ["f"]]);
      const gate = m.deployGate(p, items);
      assert.deepStrictEqual([gate.kind, gate.line], ["fix", 'Deploy to Main waits for "Correct the three statements" to be built and approved. It fixes this release.']);
      assert.strictEqual(m.trainState(p, items, NOW).line, gate.line);
      assert.strictEqual(m.trainStuckReason(p, items), null, "it is being built");
      assert.strictEqual(m.cardState(a, p, NOW, { projectItems: items }).line, 'Approved · waits for "Correct the three statements", which fixes this release');
      // Off the train only just now, or nobody building it: held the same, and an hour later it is listed.
      const idle = [a, b, fixOf(["b"])];
      assert.match(m.deployGate(p, idle).line, /Next: send "Correct the three statements" to build\. It fixes this release\.$/);
      // Marked at intake behind another project's ticket is not sent to build; a click's or a lane-mate's mark is.
      const cross = { itemId: "z", title: "Z", crossProject: true };
      for (const [queuedAfter, sent] of [[cross, false], [{ ...cross, requested: null }, false], [{ ...cross, requested: true }, true], [{ itemId: "z", title: "Z", crossProject: null, requested: null }, true]]) {
        assert.strictEqual(/Next: send "Correct the three statements" to build/.test(m.deployGate(p, [a, b, fixOf(["b"], { queuedAfter })]).line), !sent, JSON.stringify(queuedAfter));
      }
      assert.strictEqual(m.trainStuckReason(p, idle), "deploy-refused");
      assert.match(m.trainState({ ...p, trainStuckReason: "deploy-refused", trainStuckSince: iso(2 * H) }, idle, NOW).line, /nothing is fixing it .* Next: send "Correct the three statements" to build/);
      assert.ok(m.deployWithheld(p, [a, b, { ...fixOf([]), releaseFix: null, releaseFixLanded: { itemIds: ["b"], at: iso(H) } }]));
    }
    const p = { id: "p1", trainLocked: true };
    // Refused as well: the refusal is still what the header says, and the reason names both.
    const refused = { ...p, deployRefused: { key: m.deployTrainKey([a, b]), reason: "The hero check failed", action: "x", at: iso(H) } };
    assert.match(m.deployWithheld(refused, [a, b, fixOf(["b"], going)]).reason, /^The hero check failed\. This release waits for "Correct the three statements"/);
    assert.match(m.deployGate(refused, [a, b, fixOf(["b"], going)]).line, /^Deploy to Main was refused: The hero check failed\. "Correct the three statements" is being built to fix it\.$/);
    assert.strictEqual(m.deployWithheld(refused, [a, b]).reason, "The hero check failed", "its mark taken off, the same train is still refused");
    // Two fixes, one approved on the release and one still being built.
    const two = [a, b, on("g", "Correct the guide"), fixOf(["a"], going)];
    assert.match(m.deployWithheld(p, two).reason, /waits for "Correct the three statements" to be/);
    assert.strictEqual(m.deployGate(p, two).kind, "fix");
    assert.strictEqual(m.deployGate(p, two.slice(0, 3)), null, "every fix is on it and approved");
    assert.strictEqual(m.deployWithheld(p, two.slice(0, 3)), null);
    // What is not a fix for this train holds nothing: no mark, another train's ticket, an archived one.
    for (const none of [fixOf(["zz"]), { ...fixOf(["b"]), releaseFix: null }, fixOf(["b"], { status: "archived" })]) assert.deepStrictEqual([m.deployWithheld(p, [a, b, none]), m.outstandingReleaseFixes([a, b, none])], [null, []]);
    // The other project of a release group holds it too, and its key changes with the fix.
    const other = fixOf(["b"], { projectId: "p2", ...going }), ctx = { releaseItems: [a, b, other], trainItems: [a, b] };
    assert.strictEqual(m.deployGate(p, [a, b], ctx).kind, "fix");
    assert.notStrictEqual(m.deployTrainKey([a, b, other]), m.deployTrainKey([a, b]));
    // Still being tested: that comes first, on the header and as the reason it is stuck.
    const testing = [a, { ...b, status: "ready-for-testing" }, fixOf(["b"])];
    assert.deepStrictEqual([m.deployGate(p, testing).kind, m.trainStuckReason(p, testing)], ["testing", "locked-unapproved"]);
  }
});

test("a sent-back ticket the closing release holds does not hide a refusal about another ticket: after an hour nothing is fixing it", () => {
  const b = train("ready-to-publish", { id: "b", title: "Guide", approvedAt: iso(9 * H) });
  const back = (more = {}) => ({ id: "c", projectId: "p1", title: "Alternatives", status: "backlog", statusEnteredAt: iso(2 * H), revertedCommits: ["c1"], lastFailureReason: { at: iso(2 * H) }, buildAfterTrain: true, ...more });
  for (const m of [esm, cjs]) {
    const said = (reason, items = [b]) => ({ id: "p1", name: "P", trainLocked: true, trainStuckReason: "deploy-refused", trainStuckSince: iso(2 * H), deployRefused: { key: m.deployTrainKey(items), reason, action: "x", at: iso(3 * H) } });
    const p = said('"Guide" was refused at deploy');
    const listed = (project, items) => m.needsAttention(items, [project], NOW).filter((e) => e.kind === "train").map((e) => e.line);
    assert.strictEqual(m.trainStuckReason(p, [b, back()]), "deploy-refused");
    assert.match(listed(p, [b, back()])[0], /^Deploy refused · nothing is fixing it/);
    // Refused by the Deploy session's report only.
    const report = { ...p, deployRefused: null, deployRoutine: { status: "error", finishedAt: iso(3 * H), errorMessage: "Guide: the line is wrong." } };
    assert.strictEqual(m.trainStuckReason(report, [b, back()]), "deploy-refused");
    // The one it is about, held until the release has merged, is what puts it right.
    const about = { ...report, deployRoutine: { ...report.deployRoutine, errorMessage: "Alternatives: the line is wrong." } };
    assert.strictEqual(m.trainStuckReason(about, [b, back()]), null);
    // A refusal that names nobody: the ticket that was on what was refused counts, another does not.
    const nobody = (items) => ({ ...said("Three lines are wrong.", items), deployRoutine: { status: "error", finishedAt: iso(3 * H), errorMessage: "Three lines are wrong." } });
    assert.strictEqual(m.trainStuckReason(nobody([b, train("ready-to-publish", { id: "c" })]), [b, back()]), null);
    assert.strictEqual(m.trainStuckReason(nobody([b]), [b, back()]), "deploy-refused");
    // Not held: its rebuild is on its way, as before. And a valid fix under way is in hand, held or not.
    assert.strictEqual(m.trainStuckReason(p, [b, back({ buildAfterTrain: false })]), null);
    const fix = back({ releaseFix: { itemIds: ["b"], setBy: "backlog-automation", setAt: iso(H) } });
    assert.strictEqual(m.trainStuckReason(p, [b, fix]), null);
    assert.deepStrictEqual(listed(p, [b, fix]), []);
  }
});

console.log(`card-state: ${passed} passed`);
