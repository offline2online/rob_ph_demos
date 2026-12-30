// Scheduled builds in Sydney time (ticket k7mrKaRaW5T22u1jhZoG, 21 Dec 2026).
// The shared module (public/js/schedule-time.js and its generated CommonJS
// copy), the automation's sweepScheduledBuilds driven against an in-memory
// Firestore, and the wiring in the board, the MCP server and the rules.
// No network or credentials.
//
// Run with:  node test/schedule-time.test.mjs
import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import * as st from "../public/js/schedule-time.js";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

const NOW = Date.parse("2026-12-21T10:00:00Z"); // Mon 21 Dec 2026, 9:00 pm AEDT

await test("the CommonJS copy is generated from the module and matches it", () => {
  const src = read("public/js/schedule-time.js").replace(/^export /gm, "");
  const cjs = read("functions/schedule-time.js");
  assert.ok(cjs.includes(src), "functions/schedule-time.js is stale: run scripts/gen-schedule-time-cjs.sh");
  const c = require("../functions/schedule-time.js");
  for (const k of Object.keys(st)) assert.ok(k in c, `CommonJS copy exports ${k}`);
});

await test("a recurring run's ticket is due 24 hours before its start, not a moment sooner", () => {
  const start = NOW + 3 * 24 * 3600e3;
  assert.strictEqual(st.SERIES_TICKET_LEAD_MS, 24 * 3600e3);
  assert.strictEqual(st.seriesTicketDue(start, NOW), false);
  assert.strictEqual(st.seriesTicketDue(start, start - st.SERIES_TICKET_LEAD_MS - 1), false);
  assert.strictEqual(st.seriesTicketDue(start, start - st.SERIES_TICKET_LEAD_MS), true);
  assert.strictEqual(st.seriesTicketDue(new Date(start), start + 1), true, "a start that has passed is due");
  assert.strictEqual(st.seriesTicketDue(null, NOW), false);
});

await test("a Sydney wall time is that instant in summer (AEDT) and winter (AEST)", () => {
  assert.strictEqual(new Date(st.sydneyWallToInstant("2026-12-22T09:00").ms).toISOString(), "2026-12-21T22:00:00.000Z");
  assert.strictEqual(new Date(st.sydneyWallToInstant("2026-07-01T09:00").ms).toISOString(), "2026-06-30T23:00:00.000Z");
  assert.strictEqual(st.formatSydney(Date.parse("2026-12-21T22:00:00Z")), "Tue 22 Dec 2026, 9:00 am AEDT");
  assert.strictEqual(st.formatSydney(Date.parse("2026-07-01T03:30:00Z")), "Wed 1 Jul 2026, 1:30 pm AEST");
  assert.strictEqual(st.sydneyIso(Date.parse("2026-12-21T22:00:00Z")), "2026-12-22T09:00:00+11:00");
  assert.strictEqual(st.sydneyIso(Date.parse("2026-06-30T23:00:00Z")), "2026-07-01T09:00:00+10:00");
  assert.strictEqual(st.toSydneyInputValue(Date.parse("2026-12-21T22:00:00Z")), "2026-12-22T09:00");
});

await test("daylight-saving gaps and repeats are refused, never guessed", () => {
  assert.match(st.sydneyWallToInstant("2026-10-04T02:30").error, /does not exist/);
  assert.match(st.sydneyWallToInstant("2026-04-05T02:30").error, /happens twice/);
  assert.match(st.sydneyWallToInstant("tomorrow 9am").error, /Sydney/);
  assert.match(st.sydneyWallToInstant("2026-13-01T09:00").error, /not a real/);
});

await test("ISO times with an offset are that instant; without one they are Sydney time", () => {
  assert.strictEqual(st.parseScheduleInput("2026-12-21T22:00:00Z").ms, Date.parse("2026-12-21T22:00:00Z"));
  assert.strictEqual(st.parseScheduleInput("2026-12-22T09:00:00+11:00").ms, Date.parse("2026-12-21T22:00:00Z"));
  assert.strictEqual(st.parseScheduleInput("2026-12-22T09:00").ms, Date.parse("2026-12-21T22:00:00Z"));
  assert.ok(st.parseScheduleInput("").error);
});

await test("a new schedule must be in the future and within a year", () => {
  assert.match(st.validateNewSchedule("2026-12-21T20:00", NOW).error, /in the past/); // 8 pm AEDT < 9 pm
  assert.ok(st.validateNewSchedule("2026-12-22T09:00", NOW).ms);
  assert.match(st.validateNewSchedule("2028-01-01T09:00", NOW).error, /within the next year/);
});

await test("only an agent ticket's owner may schedule it; anyone may schedule an ordinary one", () => {
  assert.ok(st.scheduleOwnerOk({}, "a@ph.example"));
  assert.ok(st.scheduleOwnerOk({ ownerEmail: "A@ph.example" }, "a@ph.example"));
  assert.ok(!st.scheduleOwnerOk({ ownerEmail: "a@ph.example" }, "b@ph.example"));
  assert.ok(!st.scheduleOwnerOk({ ownerEmail: "a@ph.example" }, null));
});

await test("scheduleDuePlan: fires when due, never early, holds, drops, expires", () => {
  const at = new Date(NOW - 60 * 1000).toISOString();
  const item = (over = {}) => ({ status: "backlog", scheduledBuildAt: at, scheduledBuildBy: "a@ph.example", ...over });
  assert.strictEqual(st.scheduleDuePlan({ status: "backlog" }, {}, NOW), null, "nothing scheduled");
  assert.strictEqual(st.scheduleDuePlan(item({ scheduledBuildAt: new Date(NOW + 60000).toISOString() }), {}, NOW), null, "not yet");
  const fire = st.scheduleDuePlan(item(), {}, NOW);
  assert.strictEqual(fire.action, "fire");
  assert.match(fire.reason, /Started on schedule: set for Mon 21 Dec 2026, 8:59 pm AEDT by a@ph\.example/);
  assert.strictEqual(st.scheduleDuePlan(item({ ownerEmail: "a@ph.example" }), {}, NOW).action, "fire", "owner scheduled their agent ticket");
  assert.strictEqual(st.scheduleDuePlan(item({ ownerEmail: "b@ph.example" }), {}, NOW).action, "drop", "someone else's agent ticket");
  assert.strictEqual(st.scheduleDuePlan(item({ blocked: { reason: "waiting-on-input" } }), {}, NOW).action, "wait");
  assert.strictEqual(st.scheduleDuePlan(item(), { trainLocked: true }, NOW).action, "wait");
  assert.strictEqual(st.scheduleDuePlan(item(), { trainLocked: true }, NOW, { releaseFix: true }).action, "fire", "a fix for that release is not held by it (PglMzjEGriViQfHEnC4k)");
  assert.strictEqual(st.scheduleDuePlan(item({ patchReady: true }), {}, NOW).action, "drop");
  assert.strictEqual(st.scheduleDuePlan(item(), {}, NOW, { building: true }).action, "drop");
  assert.strictEqual(st.scheduleDuePlan(item({ status: "ready-for-testing" }), {}, NOW).action, "drop");
  const stale = st.scheduleDuePlan(item({ scheduledBuildAt: new Date(NOW - st.SCHEDULE_STALE_MS - 1000).toISOString(), blocked: { reason: "waiting-on-input" } }), {}, NOW);
  assert.strictEqual(stale.action, "drop");
  assert.match(stale.reason, /expired/);
  // A Firestore Timestamp (the board) reads the same as an ISO string (REST).
  assert.strictEqual(st.scheduleDuePlan(item({ scheduledBuildAt: { toMillis: () => NOW - 1000 } }), {}, NOW).action, "fire");
});

await test("the card's line says when, in Sydney time", () => {
  assert.strictEqual(st.scheduleChipText({ status: "backlog", scheduledBuildAt: "2026-12-21T22:00:00Z" }, NOW), "Starts Tue 22 Dec 2026, 9:00 am AEDT");
  assert.match(st.scheduleChipText({ status: "backlog", scheduledBuildAt: new Date(NOW - 1000).toISOString() }, NOW), /^Due .*starting shortly$/);
  assert.strictEqual(st.scheduleChipText({ status: "ready-for-testing", scheduledBuildAt: "2026-12-21T22:00:00Z" }, NOW), "");
  assert.strictEqual(st.scheduleChipText({ status: "backlog" }, NOW), "");
});

// ── sweepScheduledBuilds against an in-memory Firestore ──────────────────
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-"));
const keyFile = path.join(dir, "sa.json");
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;

const docs = new Map();
let projectFields = {};
const projectWrites = [];
const DOC = (id) => `projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`;
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) {
    const q = JSON.parse(o.body).structuredQuery;
    const f = q.where && q.where.fieldFilter;
    const rows = [...docs].filter(([, fields]) => {
      if (!f || f.field.fieldPath !== "scheduledBuildAt") return true;
      const v = fields.scheduledBuildAt;
      return v && v.timestampValue && Date.parse(v.timestampValue) <= Date.parse(f.value.timestampValue);
    });
    return reply(200, rows.map(([name, fields]) => ({ document: { name, fields } })));
  }
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) {
      const name = w.update ? w.update.name : w.transform.document;
      if (name.includes("/contextHistory/")) continue; // a long note's full text
      const d = docs.get(name);
      if (!d) return reply(404, {});
      if (w.update) for (const k of w.updateMask.fieldPaths) d[k] = w.update.fields[k];
      for (const ft of (w.updateTransforms || w.transform.fieldTransforms || [])) {
        const have = (d[ft.fieldPath] && d[ft.fieldPath].arrayValue.values) || [];
        d[ft.fieldPath] = { arrayValue: { values: [...have, ...ft.appendMissingElements.values] } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  if (url.includes("/projects/") && !url.includes("/backlogItems/")) {
    if ((o.method || "GET") === "PATCH") { projectWrites.push(JSON.parse(o.body).fields); return reply(200); }
    return reply(200, { fields: projectFields });
  }
  if ((o.method || "GET") === "PATCH") {
    const d = docs.get(DOC(url.split("/backlogItems/")[1].split("?")[0]));
    for (const [k, v] of Object.entries(JSON.parse(o.body).fields)) d[k] = v;
    return reply(200);
  }
  return reply(200);
};
const auto = require("../scripts/run-backlog-automation.js");
function reset(cards, project = {}) {
  docs.clear(); projectWrites.length = 0;
  projectFields = Object.fromEntries(Object.entries({ name: "P", ...project }).map(([k, v]) => [k, auto.tv(v)]));
  for (const { id, ...rest } of cards) {
    const fields = Object.fromEntries(Object.entries({ projectId: "P1", status: "backlog", ...rest }).map(([k, v]) => [k, auto.tv(v)]));
    if (rest.scheduledBuildAt) fields.scheduledBuildAt = { timestampValue: rest.scheduledBuildAt };
    docs.set(DOC(id), fields);
  }
}
const card = (id) => auto.fdoc(docs.get(DOC(id)));
const notes = (id) => (card(id).notes || []).map((n) => n.text);
const past = new Date(NOW - 2 * 60 * 1000).toISOString();
const future = new Date(NOW + 60 * 60 * 1000).toISOString();

await test("sweep: a due ticket is requested on the pipeline's own path and its schedule cleared", async () => {
  reset([
    { id: "due", scheduledBuildAt: past, scheduledBuildBy: "a@ph.example" },
    { id: "later", scheduledBuildAt: future, scheduledBuildBy: "a@ph.example" },
  ]);
  await auto.sweepScheduledBuilds(NOW);
  await auto.flushBuildRequests();
  assert.strictEqual(card("due").scheduledBuildAt, null);
  assert.match(notes("due").join("\n"), /Started on schedule/);
  assert.ok(card("later").scheduledBuildAt, "a future schedule is left alone");
  const req = projectWrites.find((f) => f.notifyItemIds);
  assert.ok(req, "a build was requested");
  assert.deepStrictEqual(req.notifyItemIds.arrayValue.values.map((v) => v.stringValue), ["due"]);
  assert.ok(req.notifyAutomationAt, "marked as the pipeline's own request, so an agent ticket fires on its owner's Routine");
});

await test("sweep: a flagged ticket keeps its schedule and is noted once; a closing release holds it too", async () => {
  reset([{ id: "held", scheduledBuildAt: past, scheduledBuildBy: "a@ph.example", blocked: { reason: "waiting-on-input", note: "x" } }]);
  await auto.sweepScheduledBuilds(NOW);
  await auto.sweepScheduledBuilds(NOW + 60000);
  await auto.flushBuildRequests();
  assert.ok(card("held").scheduledBuildAt);
  assert.strictEqual(notes("held").filter((t) => /is due, but/.test(t)).length, 1);
  assert.ok(!projectWrites.some((f) => f.notifyItemIds));
  reset([{ id: "locked", scheduledBuildAt: past }], { trainLocked: true });
  await auto.sweepScheduledBuilds(NOW);
  await auto.flushBuildRequests();
  assert.ok(card("locked").scheduledBuildAt);
  assert.ok(!projectWrites.some((f) => f.notifyItemIds));
});

await test("sweep: someone else's schedule on an agent ticket is cleared without starting it", async () => {
  reset([{ id: "agent", scheduledBuildAt: past, scheduledBuildBy: "b@ph.example", ownerEmail: "a@ph.example" }]);
  await auto.sweepScheduledBuilds(NOW);
  await auto.flushBuildRequests();
  assert.strictEqual(card("agent").scheduledBuildAt, null);
  assert.match(notes("agent").join("\n"), /only this agent ticket's owner/);
  assert.ok(!projectWrites.some((f) => f.notifyItemIds));
});

await test("sweep: a paused ticket keeps its time; what became of a schedule is kept on the card", async () => {
  const stale = new Date(NOW - 25 * 3600e3).toISOString();
  reset([{ id: "paused", scheduledBuildAt: stale, scheduledBuildBy: "a@ph.example", schedulePaused: true }, { id: "stale", scheduledBuildAt: stale }, { id: "due", scheduledBuildAt: past }, { id: "gone", scheduledBuildAt: past, status: "ready-for-testing" }]);
  await auto.sweepScheduledBuilds(NOW);
  await auto.flushBuildRequests();
  assert.ok(card("paused").scheduledBuildAt);
  assert.strictEqual(card("stale").scheduledRun.state, "missed");
  assert.match(card("stale").scheduledRun.reason, /expired/);
  assert.strictEqual(card("due").scheduledRun.state, "started");
  assert.ok(card("due").rebuildRequestedAt, "asked for again if this job stops here");
  assert.strictEqual(card("gone").scheduledRun, undefined, "leaving Backlog is not a failure");
});

// "Auto-build when the time comes" (FpAd4zxDPrnhHclHrkre).
await test("auto-build off: due, it goes back to Backlog with one short comment and nothing starts; no value and true start as before", async () => {
  reset([
    { id: "off", scheduledBuildAt: past, scheduledBuildBy: "a@ph.example", autoBuild: false },
    { id: "on", scheduledBuildAt: past, scheduledBuildBy: "a@ph.example", autoBuild: true },
    { id: "old", scheduledBuildAt: past, scheduledBuildBy: "a@ph.example" },
    { id: "later", scheduledBuildAt: future, scheduledBuildBy: "a@ph.example", autoBuild: false },
    { id: "paused", scheduledBuildAt: past, schedulePaused: true, autoBuild: false },
  ]);
  await auto.sweepScheduledBuilds(NOW);
  await auto.sweepScheduledBuilds(NOW + 60000);
  await auto.flushBuildRequests();
  const req = projectWrites.filter((f) => f.notifyItemIds);
  assert.deepStrictEqual(req.flatMap((f) => f.notifyItemIds.arrayValue.values.map((v) => v.stringValue)).sort(), ["old", "on"]);
  const c = card("off");
  assert.deepStrictEqual([c.status, c.scheduledBuildAt, c.autoBuild, c.scheduledRun.state, c.scheduledRun.reason, c.rebuildRequestedAt, c.lastFire], ["backlog", null, null, "ready", null, undefined, undefined]);
  assert.strictEqual(notes("off").length, 1, "one comment, once");
  assert.match(notes("off")[0], /^Due now: it was scheduled for .*\.\nNext: click Ready for Dev to start the build\.$/);
  assert.ok(notes("off")[0].length <= 160 && notes("off")[0].split("\n").length <= 2, "short enough to be kept whole");
  assert.ok(!st.scheduleWaiting({ id: "off", ...c }), "back in the Backlog column");
  assert.deepStrictEqual(st.scheduleRows("P1", [{ id: "off", ...c }], [], NOW), [], "no row, so no amber badge");
  assert.ok(card("later").scheduledBuildAt && card("later").autoBuild === false && card("paused").scheduledBuildAt, "not due, or paused: kept");
  // Then a person starts it: an ordinary run.
  assert.strictEqual(st.onceRun({ id: "off", ...c, lastFire: { status: "started", at: new Date(NOW + 120000) } }).state, "running");
});

await test("auto-build off: a flag, a closing release, a day's delay or a frozen project does not hold it, and nothing left over starts it", async () => {
  const stale = new Date(NOW - 30 * 3600e3).toISOString();
  reset([
    { id: "asked", scheduledBuildAt: past, autoBuild: false, blocked: { reason: "waiting-on-input", note: "x" } },
    { id: "dep", scheduledBuildAt: past, autoBuild: false, dependsOnItemIds: ["z"], blocked: { reason: "waiting-on-dependency" }, queuedAfter: { itemId: "z" }, buildAfterTrain: true, rebuildRequestedAt: new Date(NOW - 1000), lastFire: { status: "retrying", at: new Date(NOW - 9e6) } },
    { id: "stale", scheduledBuildAt: stale, autoBuild: false },
  ], { trainLocked: true, finalised: { at: "x" } });
  await auto.sweepScheduledBuilds(NOW);
  await auto.flushBuildRequests();
  for (const id of ["asked", "dep", "stale"]) assert.deepStrictEqual([card(id).scheduledBuildAt, card(id).scheduledRun.state], [null, "ready"], id);
  assert.strictEqual(card("asked").blocked.reason, "waiting-on-input", "a question stays");
  const d = card("dep");
  assert.deepStrictEqual([d.blocked, d.queuedAfter, d.buildAfterTrain, d.rebuildRequestedAt, d.dependsOnItemIds], [null, null, false, null, ["z"]], "its dependency is kept for Ready for Dev, which holds it again");
  assert.ok(!projectWrites.some((f) => f.notifyItemIds));
});

// The ticket was sent back once (29 Dec 2026): other steps of the job started such a ticket.
const requestedIds = () => projectWrites.filter((f) => f.notifyItemIds).flatMap((f) => f.notifyItemIds.arrayValue.values.map((v) => v.stringValue)).sort();
await test("auto-build off: a slice whose time has come starts no slice that waits for a person", async () => {
  const { withUnsentSlices } = require("../functions/build-order.js");
  const sliceGroup = { id: "s1", of: 3, itemIds: ["s1", "s2", "s3"] };
  const group = () => ["s1", "s2", "s3"].map((id) => ({ id, ...card(id) }));
  const off = { scheduledBuildAt: past, scheduledBuildBy: "a@ph.example", autoBuild: false, sliceGroup };
  reset([{ id: "s1", ...off }, { id: "s2", ...off }, { id: "s3", ...off }]);
  await auto.sweepScheduledBuilds(NOW); await auto.flushBuildRequests();
  assert.deepStrictEqual(requestedIds(), [], "none of the group is asked for");
  for (const s of group()) assert.deepStrictEqual([s.scheduledRun.state, s.notes.length], ["ready", 1], s.id);
  assert.deepStrictEqual(withUnsentSlices(["s2"], group()).sort(), ["s1", "s2", "s3"], "a person's Ready for Dev sends them all");
  // One slice switched on by a person: it alone starts.
  reset([{ id: "s1", ...off }, { id: "s2", ...off, autoBuild: true }, { id: "s3", ...off }]);
  await auto.sweepScheduledBuilds(NOW); await auto.flushBuildRequests();
  assert.deepStrictEqual(requestedIds(), ["s2"]);
  assert.deepStrictEqual(withUnsentSlices(requestedIds(), group(), { automatic: true }), ["s2"]);
  // Also when the request is read before the slice says it was asked for.
  const unread = group().map((s) => ({ ...s, rebuildRequestedAt: null }));
  assert.deepStrictEqual(withUnsentSlices(["s2"], unread, { automatic: true }), ["s2"]);
  assert.deepStrictEqual(withUnsentSlices(["s2"], unread).sort(), ["s1", "s2", "s3"]);
});

await test("a scheduled ticket is started by its schedule only: not when its dependency lands, its lane-mate lands or the release merges", async () => {
  const landed = { id: "z", status: "ready-for-testing", title: "Z" };
  const hold = { dependsOnItemIds: ["z"], blocked: { reason: "waiting-on-dependency", note: "Waiting for: Z", setBy: "build-order" } };
  const steps = {
    sweepDependencyWaits: [hold, () => auto.sweepDependencyWaits(), (c) => [c.blocked, c.dependsOnItemIds], [null, ["z"]]],
    releaseDependents: [hold, () => auto.releaseDependents(new Map([["P1", { ids: new Set(["z"]), project: { id: "P1", name: "P" } }]])), (c) => [c.blocked, c.dependsOnItemIds], [null, ["z"]]],
    sweepBuildQueue: [{ queuedAfter: { itemId: "z", title: "Z", at: new Date(NOW) } }, () => auto.sweepBuildQueue(NOW), (c) => c.queuedAfter, null],
    sweepDeferredBuilds: [{ buildAfterTrain: true }, () => auto.sweepDeferredBuilds(), (c) => c.buildAfterTrain, false],
  };
  for (const [name, [fields, run, left, want]] of Object.entries(steps)) {
    for (const autoBuild of [false, true, undefined]) {
      const t = { id: "t", ...fields, scheduledBuildBy: "a@ph.example", ...(autoBuild === undefined ? {} : { autoBuild }) };
      const label = `${name}, auto-build ${autoBuild}`;
      reset([{ ...t, scheduledBuildAt: future }, landed]);
      await run(); await run(); await auto.flushBuildRequests();
      assert.deepStrictEqual(requestedIds(), [], `${label}: nothing starts early`);
      assert.ok(card("t").scheduledBuildAt, `${label}: its time is kept`);
      assert.deepStrictEqual(left(card("t")), want, `${label}: nothing keeps it from its time`);
      if (fields === hold) assert.deepStrictEqual(notes("t"), autoBuild === false ? [] : ["No longer waiting for another ticket.\nNext: it starts at its scheduled time."], label);
      // At its time it starts, or waits for a person.
      await auto.sweepScheduledBuilds(NOW + 2 * 3600e3); await auto.flushBuildRequests();
      assert.deepStrictEqual(requestedIds(), autoBuild === false ? [] : ["t"], `${label}: at its time`);
      if (autoBuild === false) assert.deepStrictEqual([card("t").scheduledRun.state, notes("t").length], ["ready", 1], `${label}: one comment in all`);
      // The same ticket with no schedule starts, as before.
      reset([{ ...t, scheduledBuildBy: null }, landed]);
      await run(); await auto.flushBuildRequests();
      assert.deepStrictEqual(requestedIds(), ["t"], `${name}: with no schedule`);
    }
  }
});

await test("auto-build off: once due, no automatic answer or retry starts it, only a person; a later build of it is retried as before", async () => {
  const fired = { status: "started", sessionId: "s", at: new Date(NOW - 5 * 3600e3) };
  const reported = (status, more = {}) => ({ status, reportedAt: new Date(NOW - 4 * 3600e3), ...more });
  const cases = {
    sweepAutoAnswers: [{ blocked: { reason: "waiting-on-input", note: "Which?", recommendation: "The first.", setBy: "claude", setAt: new Date(NOW - 4 * 3600e3) }, buildSession: reported("done") }, (at) => auto.sweepAutoAnswers(at)],
    "sweepModelWaits, no Fable": [{ model: "fable", buildSession: reported("error", { errorMessage: "fable-unavailable" }) }, (at) => auto.sweepModelWaits(at)],
    "sweepModelWaits, old flag": [{ blocked: { reason: "model-unavailable", note: "x" }, buildSession: reported("done") }, (at) => auto.sweepModelWaits(at)],
    sweepOldFlags: [{ blocked: { reason: "waiting-on-input", kind: "never-ran", note: "x" }, buildSession: reported("done") }, (at) => auto.sweepOldFlags(at)],
    sweepToolsRetries: [{ blocked: { reason: "tools-unavailable", setAt: new Date(NOW - 4 * 3600e3) }, buildSession: reported("error") }, (at) => auto.sweepToolsRetries(at), { routineBoundAt: new Date(NOW - 3600e3) }],
    sweepUnbuiltReports: [{ buildSession: reported("done"), notes: [{ author: "a@ph.example", text: "Take the first one.", at: new Date(NOW - 3600e3) }] }, (at) => auto.sweepUnbuiltReports(at)],
    // Fired again after an older report, and silent since.
    sweepSilentBuildSessions: [{ buildAttemptId: "a1", buildSession: { status: "done", reportedAt: new Date(NOW - 9 * 3600e3) } }, (at) => auto.sweepSilentBuildSessions(at)],
  };
  for (const [name, [fields, run, project]] of Object.entries(cases)) {
    // What each query asks for is filtered by the database; this board holds only the ticket.
    reset([{ id: "t", lastFire: fired, ...fields, scheduledBuildAt: past, autoBuild: false }], project);
    await auto.sweepScheduledBuilds(NOW);
    assert.strictEqual(card("t").scheduledRun.state, "ready", name);
    const before = JSON.stringify(docs.get(DOC("t")));
    for (const min of [2, 60, 600]) await run(NOW + min * 60e3);
    await auto.flushBuildRequests();
    assert.deepStrictEqual(requestedIds(), [], `${name}: not started`);
    assert.strictEqual(JSON.stringify(docs.get(DOC("t"))), before, `${name}: left as it is, any question included`);
    // The same ticket with no schedule behind it is started, as before.
    reset([{ id: "t", lastFire: fired, ...fields }], project);
    await run(NOW + 2 * 60e3); await auto.flushBuildRequests();
    assert.deepStrictEqual(requestedIds(), ["t"], `${name}: with no schedule`);
  }
  // A person started it since, or gave it a new time: no longer waiting for one.
  const ready = { status: "backlog", scheduledRun: { state: "ready", at: new Date(NOW), settledAt: new Date(NOW) } };
  assert.ok(st.awaitsReadyForDev(ready) && st.awaitsReadyForDev({ ...ready, lastFire: fired }));
  assert.ok(!st.awaitsReadyForDev({ ...ready, lastFire: { at: new Date(NOW + 1000) } }));
  assert.ok(!st.awaitsReadyForDev({ ...ready, scheduledBuildAt: future }) && !st.awaitsReadyForDev({ status: "backlog" }) && !st.awaitsReadyForDev(null));
});

await test("auto-build: what is already built, building or past Backlog is dropped as before; the board's own runs always start", () => {
  const off = { status: "backlog", scheduledBuildAt: past, autoBuild: false };
  assert.strictEqual(st.scheduleDuePlan({ ...off, patchReady: true }, {}, NOW).action, "drop");
  assert.strictEqual(st.scheduleDuePlan(off, {}, NOW, { building: true }).action, "drop");
  assert.strictEqual(st.scheduleDuePlan({ ...off, status: "ready-for-testing" }, {}, NOW).action, "drop");
  assert.strictEqual(st.scheduleDuePlan({ ...off, ownerEmail: "a@x", scheduledBuildBy: "b@x" }, {}, NOW).action, "ready", "nobody's Routine is spent");
  const ids = [require("../functions/weekly-visibility").SERIES_ID, require("../functions/weekly-blog").SERIES_ID, require("../functions/answer-engine-fixes").SERIES_ID];
  assert.deepStrictEqual([...st.BUILT_IN_SERIES].sort(), ids.sort());
  for (const scheduleSeriesId of ids) assert.strictEqual(st.scheduleDuePlan({ ...off, scheduleSeriesId }, {}, NOW).action, "fire", scheduleSeriesId);
  assert.strictEqual(st.scheduleDuePlan({ ...off, weeklyCheck: { kind: "blog" } }, {}, NOW).action, "fire");
});

await test("auto-build: what each row, chip and next run says", () => {
  const item = (more) => ({ id: "t", projectId: "P1", status: "backlog", title: "T", desc: "x", scheduledBuildAt: future, ...more });
  const row = (i, s = []) => st.scheduleRows("P1", i ? [i] : [], s, NOW)[0];
  assert.deepStrictEqual([undefined, null, true, false].map((autoBuild) => st.autoBuildText(row(item({ autoBuild })).autoBuild)), ["Builds automatically", "Builds automatically", "Builds automatically", "Waits for Ready for Dev"]);
  assert.match(st.nextRunText(row(item({ autoBuild: false, scheduledBuildAt: past })), NOW), /moving to Backlog shortly$/);
  assert.match(st.scheduleChipText(item({ autoBuild: false }), NOW), /then waits for Ready for Dev$/);
  assert.match(st.scheduleChipText(item({}), NOW), /^Starts /);
  const s = (more) => ({ id: "task-1", projectId: "P1", kind: "task", name: "S", enabled: true, frequency: { unit: "day", time: "07:00" }, ...more });
  const r1 = (series, i) => { const x = row(i, [series]); return [x.autoBuild, x.nextAutoBuild, x.autoBuildFixed]; };
  assert.deepStrictEqual(r1(s({})), [true, true, false]);
  assert.deepStrictEqual(r1(s({ autoBuild: false })), [false, false, false]);
  assert.deepStrictEqual(r1(s({}), item({ scheduleSeriesId: "task-1", autoBuild: false, autoBuildFromTask: true })), [true, false, false], "its next ticket was set differently by a person");
  assert.deepStrictEqual(r1(s({ autoBuild: false }), item({ scheduleSeriesId: "task-1", autoBuild: true, autoBuildFromTask: true })), [false, false, false], "just changed on the task: the ticket follows");
  for (const kind of ["visibility", "blog", "answer-engine-fixes"]) assert.deepStrictEqual(r1(s({ kind, autoBuild: false })), [true, true, true], kind);
});

await test("rows: a waiting ticket is a row and off the board; once cleared, dropped or started it is back; failures stay listed", () => {
  const base = { projectId: "P1", status: "backlog", title: "T", desc: "## Outcome\nDo the thing. Then more.\n\n## Test steps\n1. x" };
  const rows = (...items) => st.scheduleRows("P1", items.map((i, n) => ({ id: `t${n}`, ...base, ...i })), [], NOW);
  const states = [
    [{ scheduledBuildAt: future }, true, true], [{ scheduledBuildAt: future, schedulePaused: true }, true, true], [{ scheduledBuildAt: past, blocked: { reason: "waiting-on-input" } }, true, true],
    [{ scheduledBuildAt: null }, false, false], [{ scheduledBuildAt: future, patchReady: true }, false, false],
    [{ scheduledBuildAt: future, lastFire: { status: "started", at: past } }, false, false],
    [{ scheduledBuildAt: null, scheduledRun: { state: "missed", at: past, settledAt: past, reason: "expired" } }, false, true],
    [{ scheduledBuildAt: null, scheduledRun: { state: "started", at: past, settledAt: past }, lastFire: { status: "started", at: past }, buildSession: { status: "error", errorMessage: "it broke", finishedAt: future } }, false, true],
    [{ scheduledBuildAt: null, usageLimit: { since: future }, scheduledRun: { state: "started", at: past, settledAt: past }, lastFire: { status: "started", at: past }, buildSession: { status: "error", errorMessage: "usage-limit: all", finishedAt: future } }, false, false], // restarts by itself
    [{ status: "ready-for-testing", scheduledRun: { state: "started", at: past, settledAt: past } }, false, false],
  ];
  for (const [i, waiting, listed] of states) {
    const item = { ...base, ...i };
    assert.strictEqual(st.scheduleWaiting(item), waiting, JSON.stringify(i));
    assert.strictEqual(rows(i).length, listed ? 1 : 0, JSON.stringify(i));
    assert.ok(!(st.scheduleWaiting(item) && !rows(i).length), "never hidden from both");
  }
  const failed = rows(states[7][0])[0];
  assert.ok(failed.warn && failed.lastRun.state === "failed" && failed.lastRun.reason === "it broke");
  assert.strictEqual(failed.what, "Do the thing. Then more.");
  assert.deepStrictEqual(rows({ scheduledBuildAt: new Date(NOW + 9e6).toISOString(), title: "Late" }, { scheduledBuildAt: future, title: "Soon" }, { projectId: "P2", scheduledBuildAt: future }).map((r) => r.title), ["Soon", "Late"]);
});

await test("rows: a recurring task just removed keeps its waiting ticket in the panel, never as Once, until it is archived", () => {
  const off = { id: "wk", projectId: "P1", kind: "visibility", name: "Weekly check", enabled: false, frequency: { every: 1, weekday: "monday", time: "06:40" } };
  const item = { id: "up", projectId: "P1", status: "backlog", title: "Weekly check: next", scheduledBuildAt: future, scheduleSeriesId: "wk" };
  const [row, ...more] = st.scheduleRows("P1", [item], [off], NOW);
  assert.strictEqual(more.length, 0);
  assert.ok(st.scheduleWaiting(item) && row.removed && row.itemId === "up", "never hidden from both");
  assert.strictEqual(row.often, "Mondays, 6:40 am");
  assert.strictEqual(row.nextAt, null);
  assert.match(st.nextRunText(row, NOW), /schedule was removed/);
  assert.deepStrictEqual(st.scheduleRows("P1", [{ ...item, status: "archived" }], [off], NOW), []);
  assert.deepStrictEqual(st.scheduleRows("P1", [{ ...item, scheduledBuildAt: null }], [off], NOW), [], "a started one is on the board");
  assert.strictEqual(st.scheduleRows("P1", [item], [{ ...off, enabled: true }], NOW)[0].removed, undefined);
});

await test("frequency: every day and monthly on a day up to 28; a unit that is not given is weeks, as before", () => {
  const at = (text) => st.sydneyWallToInstant(text).ms;
  assert.deepStrictEqual(st.normaliseFrequency({ every: 2, weekday: "friday", time: "09:15" }), { every: 2, weekday: "friday", time: "09:15" }, "the first series keep their shape");
  assert.deepStrictEqual(st.normaliseFrequency({ unit: "week", every: 2, weekday: "friday", time: "09:15" }), { every: 2, weekday: "friday", time: "09:15", unit: "week" });
  assert.deepStrictEqual(st.normaliseFrequency({ unit: "day", every: 4, time: "07:00" }), { every: 1, weekday: "monday", time: "07:00", unit: "day" });
  assert.deepStrictEqual(st.normaliseFrequency({ unit: "month", dayOfMonth: 31, time: "07:00" }), { every: 1, weekday: "monday", time: "07:00", unit: "month", dayOfMonth: 1 }, "a day some months lack is never kept");
  assert.deepStrictEqual([st.FREQUENCY_UNITS, st.MONTH_DAY_MAX], [["day", "week", "month"], 28]);
  assert.strictEqual(st.frequencyText({ unit: "day", time: "07:00" }), "Every day, 7:00 am");
  assert.deepStrictEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map((d) => st.frequencyText({ unit: "month", dayOfMonth: d, time: "13:05" }).replace(/^Monthly on the |, .*$/g, "")),
    ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "28th"]);
  const day = { unit: "day", time: "07:00" };
  assert.strictEqual(st.nextStart(day, at("2026-12-24T06:59")), at("2026-12-24T07:00"));
  assert.strictEqual(st.nextStart(day, at("2026-12-24T07:00")), at("2026-12-25T07:00"), "strictly after");
  // The same wall-clock time through the end of daylight saving (Sun 4 Apr 2027).
  assert.strictEqual(st.nextStart(day, at("2027-04-03T07:00")), at("2027-04-04T07:00"));
  assert.strictEqual(at("2027-04-04T07:00") - at("2027-04-03T07:00"), 25 * 60 * 60 * 1000);
  const month = { unit: "month", dayOfMonth: 28, time: "06:00" };
  assert.strictEqual(st.nextStart(month, at("2026-12-28T05:00")), at("2026-12-28T06:00"));
  assert.strictEqual(st.nextStart(month, at("2026-12-28T06:00")), at("2027-01-28T06:00"), "over the year's end");
  assert.strictEqual(st.nextStart(month, at("2027-02-01T00:00")), at("2027-02-28T06:00"));
  // A series row carries the task's owner, for who may change it.
  const s = { id: "task-1", projectId: "P1", kind: "task", name: "Daily check", frequency: day, enabled: true, ownerEmail: "ada@ph.example", nextRunAt: at("2026-12-25T07:00") };
  const [row] = st.scheduleRows("P1", [], [s], at("2026-12-24T08:00"));
  assert.deepStrictEqual([row.often, row.ownerEmail, row.nextAt, row.frequency.unit], ["Every day, 7:00 am", "ada@ph.example", at("2026-12-25T07:00"), "day"]);
});

await test("overnight: a daily check's times, when its night is over, and a start missed by then", () => {
  assert.deepStrictEqual(["00:00", "00:30", "04:59"].map(st.overnightProblem), ["", "", ""]);
  for (const t of ["05:00", "09:00", "23:59"]) assert.match(st.overnightProblem(t), /runs overnight: pick a time from 12:00 am to 4:59 am/);
  assert.match(st.overnightProblem("02:30"), /clocks change/);
  const at = st.sydneyWallToInstant("2026-12-28T00:30").ms, end = st.nightEnd(at);
  assert.strictEqual(st.formatSydney(end), "Mon 28 Dec 2026, 6:00 am AEDT");
  const item = { status: "backlog", scheduledBuildAt: at, weeklyCheck: { deadlineAt: end } };
  assert.strictEqual(st.scheduleDuePlan(item, {}, end).action, "fire");
  const late = st.scheduleDuePlan(item, {}, end + 1000);
  assert.deepStrictEqual([late.action, late.missed], ["drop", true]);
  assert.strictEqual(st.scheduleDuePlan({ ...item, scheduledBuildAt: end + 3600e3 }, {}, end + 7200e3).action, "fire", "a later time a person gave it is their choice");
});
await test("wiring: the job runs the sweep before it flushes build requests", () => {
  const src = read("scripts/run-backlog-automation.js");
  const main = src.slice(src.indexOf("await sweepScheduledBuilds();"));
  assert.ok(src.includes("await sweepScheduledBuilds();"));
  assert.ok(main.indexOf("await flushBuildRequests();") > 0, "flushBuildRequests runs after the sweep");
});

await test("wiring: the board, the MCP server and the rules", () => {
  const app = read("public/js/app.js");
  assert.match(app, /from "\.\/schedule-time\.js"/);
  assert.match(app, /scheduleBadge/);
  assert.match(app, /patch\.scheduledBuildBy = /);
  const html = read("public/index.html");
  assert.match(html, /<input type="datetime-local" id="ei-schedule-input"/);
  assert.match(html, /Start the build at \(Sydney time\)/);
  const mcp = read("functions/mcp-server.js");
  assert.match(mcp, /require\("\.\/schedule-time"\)/);
  assert.ok((mcp.match(/scheduledBuildAt: \{ type: "string"/g) || []).length === 2, "create and update both take scheduledBuildAt");
  assert.match(mcp, /timeZone: scheduleTime\.SCHEDULE_TZ/);
  const rules = read("firestore.rules");
  assert.match(rules, /function scheduleByOk\(changed, me\)/);
  assert.match(rules, /approvalFieldsOk\(changed, me\) && scheduleByOk\(changed, me\)/);
});

console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
process.exit(failures.length ? 1 : 0);
