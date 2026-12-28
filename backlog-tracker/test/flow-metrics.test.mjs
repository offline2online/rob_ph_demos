// Stage timings and the flow measures (ticket ZLGjnoYj8TVAQkIzn6Qz): the REAL
// public/js/flow-metrics.js and flow-view.js, the CommonJS copy, the Cloud Function that
// writes `stages`, and scripts/flow-report.js. Pure: no network, no credentials.
// Run with:  node test/flow-metrics.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import * as flow from "../public/js/flow-metrics.js";
import * as view from "../public/js/flow-view.js";
const require = createRequire(import.meta.url);
const cjs = require("../functions/flow-metrics.js");
const report = require("../scripts/flow-report.js");
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };
const T0 = Date.parse("2026-12-21T00:00:00Z"); // Mon 21 Dec 2026, 11:00 am in Sydney
const at = (min) => T0 + min * 60000;
const iso = (min) => new Date(at(min)).toISOString();
const st = (stage, min, more) => ({ stage, at: iso(min), ...more });
const card = (more = {}) => ({ id: "t", projectId: "p1", title: "Ticket", status: "backlog", createdAt: iso(0), updatedAt: iso(0), notes: [], ...more });
const stageOf = (more) => flow.flowStage(card(more), at(100));

await test("the CommonJS copy is the ES module with requires (run scripts/gen-flow-metrics-cjs.sh)", () => {
  const a = read("../public/js/flow-metrics.js").replace(/^import (\{.*\}) from "\.\/([a-z-]+)\.js";$/gm, 'const $1 = require("./$2");').replace(/^export /gm, "").trimEnd();
  const b = read("../functions/flow-metrics.js").split("\n").slice(2).join("\n").replace(/\nmodule\.exports = \{[^\n]*\};\n?$/, "").trimEnd();
  assert.equal(b, a);
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(flow).sort());
});

await test("every state a Backlog card can be in has a stage, and every stage says who it waits on", () => {
  const src = read("../public/js/card-state.js");
  const backlog = src.slice(src.indexOf("  // Backlog.\n"), src.indexOf("function queuedBehindName"));
  const states = [...backlog.matchAll(/result\("([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(states.length > 20, "the Backlog half of cardState was found");
  for (const s of states) assert.ok(flow.STATE_STAGE[s], `cardState's "${s}" has no stage`);
  for (const s of flow.STAGES) assert.ok(s.on ? s.who && flow.WAIT_LABELS[s.on] : ["deployed", "closed"].includes(s.key), s.key);
});

await test("the stage a ticket is in: queued, held, starting, building, landing, sent back, and the columns", () => {
  const fired = { buildAttemptId: "a1", lastFire: { status: "started", at: iso(5), requestedAt: iso(4), buildAttemptId: "a1" } };
  assert.equal(stageOf({}), "backlog");
  assert.equal(stageOf({ scheduledBuildAt: new Date(at(900)) }), "scheduled");
  assert.equal(stageOf({ blocked: { reason: "waiting-on-input", setBy: "someone@ph.example" } }), "answer");
  assert.equal(stageOf({ blocked: { reason: "waiting-on-dependency", setBy: "build-order" }, dependsOnItemIds: ["x"] }), "held");
  assert.equal(stageOf({ queuedAfter: { itemId: "x" } }), "queued");
  assert.equal(stageOf({ queuedAfter: { itemId: "x", crossProject: true } }), "backlog", "nobody has sent it to build");
  assert.equal(stageOf({ queuedAfter: { itemId: "x", crossProject: true, requested: true } }), "queued");
  assert.equal(stageOf({ rebuildRequestedAt: iso(9) }), "starting");
  assert.equal(stageOf(fired), "starting", "fired, not heard from");
  assert.equal(stageOf({ ...fired, buildSession: { attemptId: "a0", heartbeatAt: iso(6) } }), "starting", "an earlier attempt's heartbeat");
  assert.equal(stageOf({ ...fired, buildSession: { attemptId: "a1", heartbeatAt: iso(7) } }), "building");
  assert.equal(stageOf({ patchReady: true }), "landing");
  assert.equal(stageOf({ patchReady: true, buildAfterTrain: true }), "held");
  assert.equal(stageOf({ revertRequested: true }), "sent-back");
  const landed = { status: "ready-for-testing", deployCommit: "c1" };
  assert.equal(stageOf(landed), "testing");
  assert.equal(stageOf({ ...landed, trainTest: { sha: "c1", state: "running" } }), "checking");
  assert.equal(stageOf({ ...landed, autoReview: { commit: "c1" } }), "checking", "its review is still to come");
  assert.equal(stageOf({ status: "ready-to-publish" }), "approved");
  assert.equal(stageOf({ status: "published-live" }), "deployed");
  assert.equal(stageOf({ status: "archived", mergedAt: iso(1) }), "deployed");
  assert.equal(stageOf({ status: "archived" }), "closed");
});

await test("what the trigger writes: one entry per change of stage, at the time the ticket itself gives, and nothing twice", () => {
  let c = card({ stages: [st("backlog", 0)] });
  assert.equal(flow.nextStages(c, at(1)), null, "no change, no write");
  c = { ...c, model: "advanced", buildAttemptId: "a", lastFire: { status: "started", requestedAt: iso(10), at: iso(11), buildAttemptId: "a" } };
  c.stages = flow.nextStages(c, at(12));
  assert.deepEqual(c.stages[1], { stage: "starting", at: iso(10), model: "advanced" }, "from the click, not the write");
  assert.equal(flow.nextStages(c, at(13)), null);
  c = { ...c, buildSession: { attemptId: "a", heartbeatAt: iso(14) } };
  c.stages = flow.nextStages(c, at(14));
  c = { ...c, buildSession: { attemptId: "a", heartbeatAt: iso(18) } };
  assert.equal(flow.nextStages(c, at(18)), null, "a heartbeat changes no stage");
  c = { ...c, approvedAt: iso(2), status: "ready-to-publish" };
  assert.equal(flow.nextStages(c, at(20)).at(-1).at, iso(20), "an older time than the last entry is not used");
  // Capped without losing the first, the last or the total.
  const long = card({ stages: Array.from({ length: 80 }, (_, i) => st(i % 2 ? "building" : "starting", i * 2)), status: "archived" });
  const kept = flow.nextStages(long, at(500));
  assert.ok(kept.length <= flow.STAGES_KEPT && kept.length > flow.STAGES_KEPT - 3);
  assert.deepEqual([kept[0].at, kept.at(-1).stage], [iso(0), "closed"]);
  for (let i = 1; i < kept.length; i++) assert.notEqual(kept[i].stage, kept[i - 1].stage);
});

const note = (text, min, author = "backlog-automation") => ({ author, text, at: iso(min) });
// Filed 0, sent to build 10, session 15, landed 50, sent back 80, rebuilt 84 to 150, approved 400, live 430.
const OLD = card({
  status: "archived", mergedAt: iso(430), approvedAt: iso(400), archivedAt: iso(500), model: "advanced", deployCommit: "c",
  sendBackCount: 1, countedSendBacks: 1, sendBacks: [{ at: iso(80), by: "review", cause: "code-wrong", counted: true, action: "rebuilt", minutes: 70 }],
  notes: [note("[pre-flight] Model for this build: Advanced (Opus).", 10), note("[pre-flight] Reviewed.", 15, "claude"), note("[build] Built.", 48, "claude"),
    note("Committed to the project's integration branch, ready to test.", 50), note("Taken off this release: its change was reverted.", 82), note("[pre-flight] Model for this build: Advanced (Opus).", 84),
    note("[build] Rebuilt.", 90, "claude"), note("Committed to the project's integration branch, ready to test.", 150), note("Merged to main with this release.", 430)],
});
await test("backfill: an older ticket's stages come from the times it holds, marked estimated, and nothing is made up", () => {
  const stages = flow.stagesFromHistory(OLD, at(1000));
  assert.deepEqual(stages.map((s) => [s.stage, (Date.parse(s.at) - T0) / 60000]), [["backlog", 0], ["starting", 10], ["building", 15], ["testing", 50], ["sent-back", 80], ["starting", 84], ["building", 90], ["testing", 150], ["approved", 400], ["deployed", 430]]);
  assert.ok(stages.every((s) => s.estimated));
  assert.deepEqual(flow.stagesFromHistory(card({ status: "ready-for-testing", statusEnteredAt: iso(30) }), at(60)).map((s) => s.stage), ["backlog", "testing"], "no build stage is invented");
  assert.deepEqual(flow.stagesFromHistory(card(), at(60)), [st("backlog", 0)], "only ever in Backlog: when it was filed is known");
  assert.equal(flow.flowOf(card({ status: "ready-for-testing", statusEnteredAt: iso(30) }), at(60)).buildMs, null, "so it has no build time");
  // Its next change stores them, and what follows is not an estimate.
  const seeded = flow.nextStages(card({ status: "ready-to-publish", approvedAt: iso(70), notes: OLD.notes.slice(0, 4) }), at(71));
  assert.deepEqual([seeded.length, seeded.at(-1).stage], [5, "approved"]);
  const next = flow.nextStages({ ...card({ status: "published-live", mergedAt: iso(90) }), stages: seeded }, at(91));
  assert.deepEqual(next.at(-1), { stage: "deployed", at: iso(90) });
});

await test("one ticket: build time counts its rework and not the tester's time; each wait is a person's or the automation's", () => {
  const f = flow.flowOf(OLD, at(1000));
  const m = (ms) => ms / 60000;
  assert.equal(m(f.buildMs), 40 + 70, "10 to 50, then 80 to 150: the 30 minutes in testing are not build time");
  assert.equal(m(f.reworkMs), 70);
  assert.equal(m(f.queueMs), 5);
  assert.deepEqual([m(f.leadMs), m(f.cycleMs)], [430, 420]);
  assert.deepEqual([m(f.waitPersonMs), m(f.waitAutomationMs), m(f.workMs)], [10 + 30 + 250 + 30, 5 + 4 + 6, 35 + 60]);
  assert.equal(m(f.waitPersonMs + f.waitAutomationMs + f.workMs), 430, "every minute is somebody's");
  assert.equal(f.longest.label, "Rework: code wrong");
  assert.equal(f.complex, true);
  assert.equal(flow.flowOf({ ...OLD, model: "advanced", modelEscalatedAt: iso(82) }, at(1000)).complex, false, "raised after it failed: it was sent as standard");
  assert.equal(flow.flowOf({ ...OLD, status: "backlog", mergedAt: null, approvedAt: null, archivedAt: null, stages: [st("backlog", 0), st("starting", 1), st("testing", 40), st("sent-back", 50)] }, at(60)).built, null, "sent back and not in again: not built");
});

await test("the report: median and 90th percentile, standard and complex apart, who missed 1 hour and why, stages and the weeks before", () => {
  const quick = (id, start, took, more = {}) => card({ id, title: id, status: "ready-for-testing", stages: [st("backlog", 0), st("starting", start, { model: more.model || "standard" }), st("building", start + 2), st("landing", start + took - 1), st("testing", start + took)], ...more });
  const now = at(7 * 1440 - 10);
  const items = [quick("a", 10, 30), quick("b", 20, 40), quick("c", 30, 50), { ...OLD, id: "old" },
    quick("d", 100, 400, { stages: [st("backlog", 0), st("held", 100), st("starting", 400, { model: "standard" }), st("building", 405), st("testing", 500)] }),
    quick("before", -3000, 90, { createdAt: iso(-4000), stages: [st("backlog", -4000), st("starting", -3000), st("building", -2990), st("testing", -2910)] })];
  const r = flow.flowReport(items, { now, weeks: 2 });
  assert.deepEqual([r.all.built, r.all.withinTarget, r.all.missed, r.all.withinTargetPercent], [5, 3, 2, 60]);
  assert.deepEqual([r.standard.built, r.standard.buildMinutes, r.complex.built, r.complex.buildMinutes], [4, { median: 45, p90: 400 }, 1, { median: 110, p90: 110 }]);
  assert.equal(r.all.firstPassYieldPercent, 80);
  assert.equal(r.all.reworkRatePercent, 11, "70 of 630 minutes");
  assert.deepEqual(r.missed.map((m) => [m.id, m.minutes, m.why, m.whyMinutes]), [["d", 400, "Held", 300], ["old", 110, "Rework: code wrong", 70]]);
  assert.deepEqual(r.missedBecause.map((c) => c.why), ["Held", "Rework: code wrong"]);
  assert.equal(r.slowest.label, "Ready for Testing");
  assert.equal(r.slowestBuild.label, "Held");
  assert.deepEqual(r.trend.map((w) => [w.built, w.median]), [[1, 90], [5, 50]]);
  assert.equal(r.rework.byCause.find((c) => c.cause === "code-wrong").minutes, 70, "the same roll-up as get_pipeline_health");
  assert.deepEqual(flow.flowSummary(r), { targetMinutes: 60, medianMinutes: 50, p90Minutes: 400, missedTarget: 2, slowestStage: "Ready for Testing" });
  const empty = flow.flowReport([], { now });
  assert.deepEqual([empty.all.buildMinutes, empty.all.withinTargetPercent, empty.slowest, empty.trend.length], [{ median: null, p90: null }, null, null, flow.TREND_WEEKS]);
});

await test("no build session starts: the wait is Held with its cause, from when the session was asked for", () => {
  const fired = (min) => ({ status: "started", at: iso(min), sessionId: "s", buildAttemptId: "a" });
  const hold = (cause) => ({ routine: "build_console", since: iso(10), cause });
  let c = card({ buildAttemptId: "a", lastFire: fired(20), startHold: hold("Build sessions do not start. Why A."), stages: [st("backlog", 0), st("starting", 10, { model: "advanced" })] });
  c.stages = flow.nextStages(c, at(30));
  assert.deepEqual(c.stages, [st("backlog", 0), st("held", 10, { model: "advanced", cause: "Build sessions do not start. Why A." })]);
  assert.equal(flow.nextStages(c, at(31)), null);
  c = { ...c, startHold: hold("Build sessions do not start. Why B.") };
  c.stages = flow.nextStages(c, at(32));
  assert.deepEqual([c.stages.length, c.stages[1].cause], [2, "Build sessions do not start. Why B."], "a cause known better replaces the first");
  // Held by a limit next, then released and built.
  const limited = flow.nextStages({ ...c, usageLimit: { since: iso(40), models: ["standard"] } }, at(41));
  assert.deepEqual(limited.slice(-1), [st("held", 40)], "another reason is another entry");
  c = { ...c, startHold: null, rebuildRequestedAt: iso(130) };
  c.stages = flow.nextStages(c, at(130));
  assert.deepEqual(c.stages.at(-1), st("starting", 130, { model: "standard" }));
  // Held again before it started: one wait, not two.
  const again = flow.nextStages({ ...c, rebuildRequestedAt: null, startHold: hold("Why C.") }, at(140));
  assert.deepEqual(again, [c.stages[0], { ...c.stages[1], cause: "Why C." }]);
  // The session's own heartbeat ends it, before the sweep takes the mark off.
  assert.equal(stageOf({ buildAttemptId: "a", lastFire: fired(20), startHold: hold("x"), buildSession: { attemptId: "a", heartbeatAt: iso(21) } }), "building");
  assert.equal(stageOf({ buildAttemptId: "a", lastFire: fired(20), startHold: hold("x"), buildSession: { attemptId: "a", heartbeatAt: iso(5) } }), "held", "an earlier session's does not");
  c = { ...c, status: "ready-for-testing", stages: [...c.stages, st("building", 133), st("testing", 160)] };
  const r = flow.flowReport([c], { now: at(200) }), html = view.flowStagesHTML(r), own = view.ticketFlowHTML(c, { now: at(200), expanded: true });
  assert.deepEqual([r.missed[0].why, r.missed[0].whyMinutes, r.missed[0].complex], ["Held: build sessions did not start", 120, true]);
  assert.match(html, /Held<span class="flow-cause">2 h: build sessions do not start\. Why B\.<\/span>/);
  assert.match(own, /Automation: build sessions do not start\. Why B\./);
});

await test("over MCP and from the script every time is Sydney time", () => {
  const out = JSON.stringify([flow.reportOut(flow.flowReport([OLD], { now: at(1000) })), flow.flowOut(OLD, at(1000))]);
  assert.doesNotMatch(out, /\dZ"/);
  assert.match(out, /2026-12-21T11:10:00\+11:00/);
  assert.deepEqual(cjs.flowOut(OLD, at(1000)), flow.flowOut(OLD, at(1000)));
  // What the script asks the board for is all the measures read.
  const only = Object.fromEntries(Object.entries(OLD).filter(([k]) => k === "id" || report.FIELDS.includes(k)));
  assert.deepEqual(flow.flowOut(only, at(1000)), flow.flowOut(OLD, at(1000)));
  assert.deepEqual(report.options(["--weeks", "3", "--project", "p1"]), { weeks: 3, projectId: "p1" });
  assert.throws(() => report.options(["--weeks", "99"]));
  assert.deepEqual(report.decode({ mapValue: { fields: { a: { arrayValue: { values: [{ integerValue: "2" }, { nullValue: null }] } }, b: { timestampValue: iso(0) } } } }), { a: [2, null], b: iso(0) });
});

await test("the ticket's block and the page: Sydney times, who it waited on, escaped, and no explanation on the page", () => {
  const shut = view.ticketFlowHTML(OLD, { now: at(1000) });
  assert.match(shut, /Built in 1 h 50 min<\/b> · 5 h 20 min waiting on a person, 15 min on automation/);
  assert.doesNotMatch(shut, /flow-spans/);
  const open = view.ticketFlowHTML(OLD, { now: at(1000), expanded: true });
  assert.match(open, /Mon 21 Dec, 11:10 am to Mon 21 Dec, 11:15 am/);
  assert.match(open, /A person: the tester/);
  assert.match(open, /rework/);
  assert.match(open, /Estimated/);
  assert.match(view.ticketFlowHTML(card({ stages: [st("backlog", 0)] }), { now: at(90) }), /Backlog for 1 h 30 min/);
  assert.equal(view.ticketFlowHTML(null), "");
  const r = flow.flowReport([OLD], { now: at(1000) });
  const html = view.flowTilesHTML(r) + view.flowGroupsHTML(r) + view.flowStagesHTML(r) + view.flowTrendHTML(r) + view.flowSectionTitle("<b>", "stages");
  assert.match(html, /Median build/); assert.match(html, /90th percentile/); assert.match(html, /1 h 50 min/);
  assert.ok(!html.includes("<h3 class=\"flow-title\"><b>"));
  assert.doesNotMatch(html.replace(/ (title|aria-label)="[^"]*"/g, ""), /last 7 days|does not count/, "explanations are in the tooltips");
  assert.doesNotMatch(html + open, /UTC/);
});

await test("the trigger: a changed stage is written from the ticket as it is stored now; no change writes nothing", async () => {
  const stubs = {
    "firebase-functions/v2/firestore": { onDocumentUpdated: (o, h) => h, onDocumentWritten: (o, h) => (typeof o === "function" ? o : h) },
    "firebase-functions/params": { defineSecret: () => ({ value: () => "" }) },
    "firebase-functions/logger": { info() {}, warn() {}, error() {}, debug() {} },
    "firebase-functions/v2/https": { onRequest: (o, h) => h },
    "firebase-admin/app": { initializeApp: () => ({}) },
    "firebase-admin/firestore": { getFirestore: () => db, FieldValue: {} },
    "firebase-admin/auth": { getAuth: () => ({}) },
    "google-auth-library": { GoogleAuth: class {} },
  };
  let stored, writes = [], reads = 0;
  const db = { runTransaction: (fn) => fn({ get: async () => { reads += 1; return { exists: !!stored, data: () => stored }; }, update: (ref, u) => { writes.push(u); Object.assign(stored, u); } }) };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return Object.hasOwn(stubs, req) ? stubs[req] : orig.call(this, req, ...rest); };
  let run;
  try { run = require("../functions/index.js").__test.stampFlowStage; } finally { Module._load = orig; }
  const fire = (after) => run({ data: { after: after ? { data: () => after, ref: {} } : undefined } });
  stored = card({ stages: [st("backlog", 0)], status: "ready-for-testing", deployCommit: "c" });
  await fire({ ...stored });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].stages.at(-1).stage, "testing");
  await fire({ ...stored });
  assert.deepEqual([writes.length, reads], [1, 1], "its own write starts nothing more");
  stored = undefined;
  await fire(card({ status: "archived", stages: [st("backlog", 0)] }));
  await fire(undefined);
  assert.equal(writes.length, 1, "a deleted ticket is not written back");

  // A new ticket, with no stages field, from its creation to Ready for Testing: all exact.
  const now = Date.now(), t = (min) => new Date(now + min * 60000).toISOString();
  const change = async (more) => { Object.assign(stored, more); await fire({ ...stored }); };
  const walk = async (first) => {
    stored = card({ createdAt: t(-1), updatedAt: t(-1), ...first });
    assert.ok(!("stages" in stored));
    await fire({ ...stored });
    if (!first) assert.deepEqual(stored.stages, [{ stage: "backlog", at: t(-1) }], "the creation itself is the first entry");
    await change({ model: "advanced", buildAttemptId: "a", lastFire: { status: "started", requestedAt: t(-0.9), at: t(-0.8), buildAttemptId: "a" } });
    await change({ buildSession: { attemptId: "a", heartbeatAt: t(-0.5) } });
    await change({ patchReady: true, notes: [note("[build] Built.", 0, "claude")] });
    await change({ patchReady: false, status: "ready-for-testing", deployCommit: "c" });
    assert.deepEqual(stored.stages.map((s) => s.stage), ["backlog", "starting", "building", "landing", "testing"]);
    assert.ok(stored.stages.every((s) => !("estimated" in s)));
    const out = flow.flowOut(stored);
    assert.deepEqual([out.estimated, out.complex, out.stages.length], [false, true, 5]);
    assert.doesNotMatch(view.ticketFlowHTML(stored, { expanded: true }), /Estimated/);
  };
  await walk();
  await walk({ model: "advanced", lastFire: { status: "started", requestedAt: t(-0.9), at: t(-0.8) }, rebuildRequestedAt: null }); // the second change is seen first
  // An older one is still an estimate, from its first change on.
  stored = { ...OLD, status: "ready-to-publish", mergedAt: null, archivedAt: null };
  delete stored.stages;
  await fire({ ...stored });
  assert.ok(stored.stages.length > 5 && stored.stages[0].estimated);
  assert.equal(flow.flowOut(stored).estimated, true);
});

await test("the slices of one ticket count once, from the first one sent to the last one ready", () => {
  const slice = (n, stages, more) => card({ id: `s${n}`, title: `Slice ${n}`, status: "ready-for-testing", sliceGroup: { id: "s1", title: "Big", slice: n, of: 3, itemIds: ["s1", "s2", "s3"] }, stages, ...more });
  const one = slice(1, [st("backlog", 0), st("starting", 10, { model: "standard" }), st("building", 12), st("testing", 40)]);
  const two = slice(2, [st("backlog", 0), st("starting", 11, { model: "standard" }), st("building", 13), st("landing", 28), st("testing", 30)]);
  const last = slice(3, [st("backlog", 0), st("held", 10), st("starting", 41, { model: "standard" }), st("building", 42), st("testing", 65)]);
  const now = at(100), other = card({ id: "o", status: "ready-for-testing", stages: [st("backlog", 0), st("starting", 10, { model: "standard" }), st("building", 11), st("testing", 40)] });
  const r = flow.flowReport([one, other, last, two], { now, weeks: 1 });
  assert.deepEqual([r.all.built, r.standard.built, r.complex.built], [2, 1, 1]);
  assert.equal(r.complex.buildMinutes.median, 55, "10 to 65, not 30 + 19 + 55");
  // Not there until all of them are, and time a person had one in testing is not lost or added twice.
  const open = { ...last, status: "backlog", stages: last.stages.slice(0, 4) };
  assert.equal(flow.flowReport([one, two, open], { now, weeks: 1 }).all.built, 0);
  assert.equal(Math.round(flow.sliceFlow([one, two, open], now).soFarMs / 60000), 90);
  // Sent back after they were all ready: it is rework of the one ticket.
  const back = { ...two, sendBacks: [{ at: iso(70), cause: "code-wrong", counted: true, minutes: 20 }], countedSendBacks: 1, stages: [...two.stages, st("sent-back", 70), st("starting", 71, { model: "standard" }), st("building", 72), st("testing", 90)] };
  const again = flow.flowReport([one, back, last], { now, weeks: 1 });
  assert.deepEqual([again.all.built, again.complex.firstPassYieldPercent, again.missed.length, again.missed[0].id, again.missed[0].title, again.missed[0].slices, again.missed[0].minutes], [1, 0, 1, "s1", "Big", 3, 75]);
  assert.equal(again.rework.total.sendBacks, 1);
  // One closed without shipping no longer holds the group.
  assert.equal(flow.flowReport([one, two, { ...open, status: "archived", stages: [...open.stages, st("closed", 50)] }], { now, weeks: 1 }).complex.buildMinutes.median, 30);
});

await test("scripts/flow-report.js reads the tickets the page counts: moved in the window, or still in the pipeline", async () => {
  const now = at(30 * 1440), since = now - 2 * flow.WEEK_MS;
  const held = { projectId: "p1", title: "Held", status: "backlog", createdAt: iso(0), statusEnteredAt: iso(0), stages: [st("backlog", 0), { stage: "held", at: new Date(now - 48 * 3600000).toISOString() }] };
  const board = { held, moved: { projectId: "p1", status: "archived", statusEnteredAt: new Date(now - 86400000).toISOString() }, both: { projectId: "p1", status: "ready-for-testing", statusEnteredAt: new Date(now - 86400000).toISOString() }, old: { projectId: "p1", status: "archived", statusEnteredAt: iso(0) } };
  const value = (v) => (Array.isArray(v) ? { arrayValue: { values: v.map(value) } } : v && typeof v === "object" ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, value(x)])) } } : /^\d{4}-/.test(v) ? { timestampValue: v } : { stringValue: v });
  const run = async ({ structuredQuery: q }) => {
    const { field, op, value: want } = q.where.fieldFilter;
    const fits = (t) => (op === "IN" ? want.arrayValue.values.some((v) => v.stringValue === t[field.fieldPath]) : t[field.fieldPath] > want.timestampValue);
    return [{ readTime: "x" }, ...Object.entries(board).filter(([, t]) => fits(t)).map(([id, t]) => ({ document: { name: `x/backlogItems/${id}`, fields: value(t).mapValue.fields } }))];
  };
  const items = await report.readTickets(run, since);
  assert.deepEqual(items.map((i) => i.id).sort(), ["both", "held", "moved"], "each once, and not the one long finished");
  const r = flow.flowReport(items, { now, weeks: 2 });
  assert.deepEqual([r.slowestBuild.label, r.slowestBuild.hours, r.slowestBuild.tickets], ["Held", 48, 1]);
});

console.log(`flow-metrics: ${passed} passed`);
