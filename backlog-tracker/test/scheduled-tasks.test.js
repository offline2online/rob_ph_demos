// Recurring scheduled tasks made over MCP (ticket 6BjqQaeN0XKqfcRPYq4w): the rules in
// functions/scheduled-tasks-core.js, and the automation's sweep against an in-memory Firestore:
// the next run planned on the task, its one ticket from 24 hours before the start, moved, withdrawn,
// skipped, archived and recorded as the task says.
// Run with:  node test/scheduled-tasks.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../functions/scheduled-tasks-core");
const st = require("../functions/schedule-time");
const { hasIntakePlaceholder } = require("../functions/intake");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}
const MIN = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-23T21:00:00Z"); // Thu 24 Dec 2026, 8:00 am in Sydney
const syd = (text) => st.sydneyWallToInstant(text).ms;
// 24 hours before the weekly task's first run (Tue 29 Dec 2026, 7:00 am): its ticket may exist from here.
const TUE = st.sydneyWallToInstant("2026-12-29T07:00").ms, DUE = TUE - 24 * 3600e3;
const INSTRUCTIONS = "Write this week's blog post for the website from the latest release notes and leave it as a draft for review.";

// ── In-memory Firestore (as answer-engine-fixes.test.js) ──
const key = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tasks-")), "sa.json");
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: key }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;
const ROOT = "projects/backlog-tracker-e4ed2/databases/(default)/documents/";
const docs = new Map(); // "collection/id" -> fields
const get = (fields, p) => p.split(".").reduce((v, k) => (v && (v.mapValue ? v.mapValue.fields[k] : v[k])), fields);
const setPath = (fields, p, v) => {
  const keys = p.split(".");
  let at = fields;
  for (const k of keys.slice(0, -1)) at = (at[k] = at[k] && at[k].mapValue ? at[k] : { mapValue: { fields: {} } }).mapValue.fields;
  at[keys[keys.length - 1]] = v;
};
const matches = (where, d) => {
  if (!where) return true;
  const f = where.fieldFilter, v = get(d, f.field.fieldPath);
  if (!v) return false;
  if (f.op === "EQUAL") return JSON.stringify(v) === JSON.stringify(f.value);
  if (f.op === "LESS_THAN_OR_EQUAL") return !!v.timestampValue && Date.parse(v.timestampValue) <= Date.parse(f.value.timestampValue);
  throw new Error(`operator ${f.op} not implemented`);
};
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const method = o.method || "GET";
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) {
    const q = JSON.parse(o.body).structuredQuery;
    return reply(200, [...docs].filter(([k, d]) => k.startsWith(`${q.from[0].collectionId}/`) && matches(q.where, d)).map(([k, fields]) => ({ document: { name: ROOT + k, fields } })));
  }
  if (url.endsWith(":commit")) {
    for (const wr of JSON.parse(o.body).writes) {
      const d = docs.get((wr.update ? wr.update.name : wr.transform.document).slice(ROOT.length));
      if (!d) return reply(404);
      if (wr.update) for (const k of wr.updateMask.fieldPaths) setPath(d, k, get(wr.update.fields, k));
      for (const t of wr.updateTransforms || wr.transform.fieldTransforms) d[t.fieldPath] = { arrayValue: { values: [...((d[t.fieldPath] && d[t.fieldPath].arrayValue.values) || []), ...t.appendMissingElements.values] } };
    }
    return reply(200);
  }
  const [p, qs = ""] = url.split("/documents/")[1].split("?");
  if (method === "POST") {
    const k = `${p}/${new URLSearchParams(qs).get("documentId")}`;
    if (docs.has(k)) return reply(409);
    docs.set(k, JSON.parse(o.body).fields);
    return reply(200);
  }
  if (!docs.has(p)) return reply(404);
  if (method === "PATCH") { for (const k of new URLSearchParams(qs).getAll("updateMask.fieldPaths")) setPath(docs.get(p), k, get(JSON.parse(o.body).fields, k)); return reply(200); }
  return reply(200, { fields: docs.get(p) });
};
const auto = require("../scripts/run-backlog-automation.js");
const put = (k, v) => docs.set(k, Object.fromEntries(Object.entries(v).map(([a, b]) => [a, auto.tv(b)])));
const edit = (k, v) => Object.assign(docs.get(k), Object.fromEntries(Object.entries(v).map(([a, b]) => [a, auto.tv(b)])));
const card = (id) => auto.fdoc(docs.get(`backlogItems/${id}`));
const SID = "task-blog", SERIES = `scheduleSeries/${SID}`;
const series = () => auto.fdoc(docs.get(SERIES));
const tickets = () => [...docs.keys()].filter((k) => k.startsWith(`backlogItems/${SID}-`)).map((k) => k.slice(13)).sort();
const lastNote = (id) => card(id).notes[card(id).notes.length - 1].text;
const weekly = (over = {}) => core.recurrenceFrom({ unit: "week", weekday: "tuesday", time: "07:00", ...over }).frequency;
function seed(frequency = weekly(), over = {}) {
  docs.clear();
  put("projects/P1", { name: "PH Website" });
  put(SERIES, { ...core.seriesFrom({ projectId: "P1", name: "Weekly blog post", instructions: INSTRUCTIONS, frequency, model: "standard", category: "PH Website", byEmail: "Admin@ph.example", now: NOW }), ...over });
}
let changes = 0;
const change = (v, at = NOW + ++changes) => edit(SERIES, { ...v, updatedAt: new Date(at) });
// The scheduler's own step for a due ticket, then a session that reported.
function started(id, at, session = { status: "done" }) {
  const c = card(id);
  edit(`backlogItems/${id}`, {
    scheduledBuildAt: null, scheduledRun: { state: "started", at: new Date(st.toMs(c.scheduledBuildAt)), by: null, settledAt: new Date(at), reason: null },
    lastFire: { status: "started", sessionId: "s", at: new Date(at) },
    ...(session ? { buildSession: { ...session, finishedAt: new Date(at + 10 * MIN) } } : {}),
  });
}

(async () => {
  await test("recurrence: every day, weeks on a weekday, monthly on a day up to 28; an update keeps what it does not name", () => {
    assert.deepStrictEqual(weekly(), { every: 1, weekday: "tuesday", time: "07:00", unit: "week" });
    assert.deepStrictEqual(core.recurrenceFrom({ unit: "day", time: "06:30" }).frequency, { every: 1, weekday: "monday", time: "06:30", unit: "day" });
    assert.deepStrictEqual(core.recurrenceFrom({ unit: "month", dayOfMonth: 15, time: "09:00" }).frequency, { every: 1, weekday: "monday", time: "09:00", unit: "month", dayOfMonth: 15 });
    assert.deepStrictEqual(core.recurrenceFrom({ time: "08:15" }, weekly({ everyWeeks: 2 })).frequency, { every: 2, weekday: "tuesday", time: "08:15", unit: "week" });
    assert.deepStrictEqual(core.recurrenceFrom({ unit: "day" }, weekly()).error.includes("recurrence.time is needed"), true, "a new unit takes nothing from the old one");
    for (const bad of [null, "weekly", {}, { unit: "year", time: "07:00" }, { unit: "week", time: "07:00" }, { unit: "week", weekday: "tuesday", time: "7am" }, { unit: "week", weekday: "tuesday", time: "02:30" },
      { unit: "week", weekday: "tuesday", time: "07:00", everyWeeks: 3 }, { unit: "day", time: "07:00", weekday: "monday" }, { unit: "month", time: "07:00" }, { unit: "month", time: "07:00", dayOfMonth: 29 }, { unit: "month", time: "07:00", dayOfMonth: 1.5 }]) {
      assert.ok(core.recurrenceFrom(bad).error, JSON.stringify(bad));
    }
    assert.deepStrictEqual(core.recurrenceOut(weekly({ everyWeeks: 2 })), { unit: "week", time: "07:00", weekday: "tuesday", everyWeeks: 2, timeZone: "Australia/Sydney", text: "Every 2 weeks on Tuesday, 7:00 am" });
    assert.strictEqual(core.recurrenceOut({ unit: "month", dayOfMonth: 3, time: "07:00" }).text, "Monthly on the 3rd, 7:00 am");
    // The first series were stored without a unit: still weeks.
    assert.strictEqual(core.recurrenceOut({ every: 1, weekday: "monday", time: "06:40" }).unit, "week");
  });

  await test("what is refused before anything is written: a missing or long title, thin or long instructions, an unknown model", () => {
    assert.ok(core.nameProblem("  ") && core.nameProblem("x".repeat(core.NAME_MAX + 1)) && !core.nameProblem("Weekly blog post"));
    assert.ok(core.instructionsProblem("") && core.instructionsProblem("blog") && core.instructionsProblem("word ".repeat(2000)));
    assert.strictEqual(core.instructionsProblem(INSTRUCTIONS), "");
    assert.ok(core.modelProblem("opus-please"));
    for (const m of [undefined, "auto", "standard", "advanced", "fable"]) assert.strictEqual(core.modelProblem(m), "", String(m));
    assert.deepStrictEqual([core.storedModel("auto"), core.storedModel(undefined), core.storedModel("advanced")], [null, null, "advanced"]);
  });

  await test("a new task shows its next run at once; a task with an owner is its owner's to change and any admin's to remove", () => {
    const s = core.seriesFrom({ projectId: "P1", name: " Weekly blog post ", instructions: INSTRUCTIONS, frequency: weekly(), ownerEmail: "Rob@PH.example", byEmail: "Rob@PH.example", now: NOW });
    assert.deepStrictEqual([s.kind, s.name, s.enabled, s.paused, s.model, s.ownerEmail, s.createdVia, s.createdByEmail], ["task", "Weekly blog post", true, false, null, "rob@ph.example", "mcp", "rob@ph.example"]);
    assert.strictEqual(s.nextRunAt.getTime(), syd("2026-12-29T07:00"), "the next Tuesday, 7:00 am in Sydney");
    assert.ok(s.description && s.description.length <= 160);
    const [row] = st.scheduleRows("P1", [], [{ id: "task-a", ...s }], NOW);
    assert.deepStrictEqual([row.kind, row.title, row.often, row.nextAt, row.ownerEmail, st.nextRunText(row, NOW)], ["recurring", "Weekly blog post", "Tuesdays, 7:00 am", syd("2026-12-29T07:00"), "rob@ph.example", "Tue 29 Dec 2026, 7:00 am AEDT"]);
    assert.strictEqual(core.changeRefusal(s, "ROB@ph.example"), "");
    assert.match(core.changeRefusal(s, "other@ph.example"), /rob@ph\.example's task/);
    assert.strictEqual(core.changeRefusal(s, "other@ph.example", "remove"), "");
    assert.strictEqual(core.changeRefusal({ ...s, ownerEmail: null }, "other@ph.example"), "");
  });

  await test("the next run is a time on the task until 24 hours before it; then one ticket: the instructions as its Outcome, the model, the task's time", async () => {
    seed();
    await auto.sweepScheduledTasks(NOW);
    assert.deepStrictEqual(tickets(), [], "five days ahead: no ticket anywhere");
    let s = series();
    assert.deepStrictEqual([s.nextItemId, st.toMs(s.nextRunAt), s.runs], [null, TUE, []]);
    assert.ok(st.toMs(s.syncedAt) >= st.toMs(s.updatedAt), "the panel stops saying Updating");
    let [row] = st.scheduleRows("P1", [], [{ id: SID, ...s }], NOW);
    assert.deepStrictEqual([row.itemId, row.nextAt, row.syncing], [null, TUE, false], "the panel shows the run with no ticket");
    await auto.sweepScheduledTasks(DUE - MIN);
    assert.deepStrictEqual(tickets(), []);
    await auto.sweepScheduledTasks(DUE);
    const id = `${SID}-20261229-0700`;
    assert.deepStrictEqual(tickets(), [id]);
    const c = card(id);
    assert.deepStrictEqual([c.projectId, c.title, c.status, c.category, c.model, c.modelAuto, c.scheduleSeriesId, c.scheduledBuildBy, c.ownerEmail, c.createdVia],
      ["P1", "Weekly blog post: 29 Dec 2026", "backlog", "PH Website", "standard", false, SID, null, undefined, "automation"]);
    assert.strictEqual(st.toMs(c.scheduledBuildAt), TUE);
    assert.ok(c.desc.startsWith(`## Outcome\n${INSTRUCTIONS}\n\n## Test steps\n`) && hasIntakePlaceholder(c.desc), "the build session completes the other sections, as for a ticket a person files");
    assert.ok(st.scheduleWaiting(c), "in the Scheduled panel, not the Backlog column");
    s = series();
    assert.deepStrictEqual([s.nextItemId, st.toMs(s.nextRunAt), st.toMs(s.plannedAt), s.runs], [id, TUE, TUE, []]);
    await auto.sweepScheduledTasks(DUE + 2 * MIN);
    assert.deepStrictEqual(tickets(), [id], "a second pass makes nothing more");
    [row] = st.scheduleRows("P1", [{ id, ...c }], [{ id: SID, ...s }], DUE);
    assert.deepStrictEqual([row.itemId, row.nextAt], [id, TUE]);
  });

  await test("an owner's task makes that owner's agent tickets, scheduled by the owner, so the scheduler starts them on the owner's Routine", async () => {
    seed(weekly(), { ownerEmail: "rob@ph.example", model: null });
    await auto.sweepScheduledTasks(DUE);
    const c = card(tickets()[0]);
    assert.deepStrictEqual([c.ownerEmail, c.scheduledBuildBy, c.model, c.modelAuto], ["rob@ph.example", "rob@ph.example", undefined, undefined]);
    assert.strictEqual(st.scheduleDuePlan(c, {}, TUE + MIN, { series: series() }).action, "fire");
  });

  await test("a changed time moves the upcoming ticket when the new start is a day away or less, unless a person gave that ticket its own time", async () => {
    seed();
    const noon = syd("2026-12-28T12:00");
    await auto.sweepScheduledTasks(noon);
    const id = tickets()[0];
    change({ frequency: weekly({ time: "10:00" }) }, noon + 1);
    await auto.sweepScheduledTasks(noon + MIN);
    assert.strictEqual(st.toMs(card(id).scheduledBuildAt), syd("2026-12-29T10:00"));
    assert.match(lastNote(id), /^Its task's time was changed: it now starts Tue 29 Dec 2026, 10:00 am AEDT\.$/);
    assert.strictEqual(st.toMs(series().nextRunAt), syd("2026-12-29T10:00"));
    // Moved by hand on the ticket: left alone when the task changes again.
    edit(`backlogItems/${id}`, { scheduledBuildAt: new Date(syd("2026-12-29T11:00")) });
    change({ frequency: weekly({ weekday: "friday" }) }, noon + 2 * MIN);
    await auto.sweepScheduledTasks(noon + 3 * MIN);
    assert.strictEqual(st.toMs(card(id).scheduledBuildAt), syd("2026-12-29T11:00"));
    assert.deepStrictEqual(tickets(), [id]);
  });

  await test("a change that puts the run over 24 hours away withdraws its ticket, which is made again a day before the new start", async () => {
    seed();
    await auto.sweepScheduledTasks(DUE);
    const id = tickets()[0];
    change({ frequency: weekly({ weekday: "wednesday", time: "09:30" }) }, DUE + 1);
    await auto.sweepScheduledTasks(DUE + MIN);
    const wed = syd("2026-12-30T09:30");
    assert.deepStrictEqual([card(id).status, card(id).scheduledBuildAt, card(id).scheduledRun], ["archived", null, undefined]);
    assert.strictEqual(lastNote(id), "Withdrawn: a scheduled run gets its ticket only 24 hours before it starts (Wed 30 Dec 2026, 9:30 am AEDT).");
    assert.deepStrictEqual([series().nextItemId, st.toMs(series().nextRunAt), series().runs], [null, wed, []], "neither a run nor a missed one");
    await auto.sweepScheduledTasks(wed - 24 * HOUR - MIN);
    assert.deepStrictEqual(tickets(), [id]);
    await auto.sweepScheduledTasks(wed - 24 * HOUR);
    assert.deepStrictEqual(tickets(), [id, `${SID}-20261230-0930`]);
    // A flagged ticket stays: a person may be answering it.
    seed();
    await auto.sweepScheduledTasks(DUE);
    edit(`backlogItems/${id}`, { blocked: { reason: "waiting-on-input" } });
    change({ frequency: weekly({ weekday: "friday" }) }, DUE + 1);
    await auto.sweepScheduledTasks(DUE + MIN);
    assert.deepStrictEqual([card(id).status, st.toMs(card(id).scheduledBuildAt)], ["backlog", syd("2027-01-01T07:00")]);
  });

  await test("each run is recorded on the task: running, finished, failed; then the next run is made", async () => {
    seed(core.recurrenceFrom({ unit: "day", time: "07:00" }).frequency);
    await auto.sweepScheduledTasks(NOW); // 8:00 am: today's 7:00 has passed, tomorrow's is 23 hours away
    const first = `${SID}-20261225-0700`;
    assert.deepStrictEqual(tickets(), [first]);
    const at = syd("2026-12-25T07:01");
    started(first, at, null);
    await auto.sweepScheduledTasks(at + MIN);
    assert.deepStrictEqual(series().runs.map((r) => [r.itemId, r.state]), [[first, "running"]]);
    assert.deepStrictEqual(tickets(), [first, `${SID}-20261226-0700`], "the next day's run waits while this one builds");
    edit(`backlogItems/${first}`, { buildSession: { status: "done", finishedAt: new Date(at + 20 * MIN) }, patchReady: true });
    await auto.sweepScheduledTasks(at + 30 * MIN);
    assert.deepStrictEqual(series().runs.map((r) => [r.itemId, r.title, r.state, r.summary, st.toMs(r.at)]), [[first, "Weekly blog post: 25 Dec 2026", "completed", "Built", at]]);
    edit(`backlogItems/${first}`, { status: "ready-for-testing" });
    await auto.sweepScheduledTasks(at + 40 * MIN);
    assert.strictEqual(series().runs[0].summary, "Ready for Testing");
    // The second run's session stops with an error: the panel's badge turns amber.
    const second = `${SID}-20261226-0700`, at2 = syd("2026-12-26T07:02");
    started(second, at2, { status: "error", errorMessage: "the draft could not be saved" });
    await auto.sweepScheduledTasks(at2 + MIN);
    const s = series();
    assert.deepStrictEqual(s.runs.map((r) => [r.itemId, r.state, r.reason]), [[second, "failed", "the draft could not be saved"], [first, "completed", ""]]);
    const [row] = st.scheduleRows("P1", tickets().map((id) => ({ id, ...card(id) })), [{ id: SID, ...s }], at2 + MIN);
    assert.deepStrictEqual([row.warn, row.lastRun.state, row.nextAt], [true, "failed", syd("2026-12-27T07:00")]);
    // Shipped: the run reads Live, and a ticket deleted later keeps its line.
    edit(`backlogItems/${first}`, { status: "published-live" });
    docs.delete(`backlogItems/${second}`);
    await auto.sweepScheduledTasks(at2 + 2 * MIN);
    assert.deepStrictEqual(series().runs.map((r) => [r.itemId, r.state, r.summary]), [[second, "failed", ""], [first, "completed", "Live"]]);
  });

  await test("a run that falls due while the one before it is still being built is skipped, not stacked", async () => {
    seed(core.recurrenceFrom({ unit: "day", time: "07:00" }).frequency);
    await auto.sweepScheduledTasks(NOW);
    const first = `${SID}-20261225-0700`, second = `${SID}-20261226-0700`;
    started(first, syd("2026-12-25T07:01"), null);
    await auto.sweepScheduledTasks(syd("2026-12-25T07:03"));
    await auto.sweepScheduledTasks(syd("2026-12-26T07:01"));
    const c = card(second);
    assert.deepStrictEqual([c.status, c.scheduledBuildAt, c.scheduledRun.state, c.scheduledRun.reason], ["archived", null, "missed", core.SKIP_REASON]);
    assert.strictEqual(lastNote(second), core.SKIP_REASON);
    assert.deepStrictEqual(series().runs.map((r) => [r.itemId, r.state]), [[second, "missed"], [first, "running"]]);
    assert.ok(tickets().includes(`${SID}-20261227-0700`), "the day after is made as usual");
  });

  // "Auto-build when the time comes" (FpAd4zxDPrnhHclHrkre).
  await test("auto-build: a run's ticket carries the task's setting; a change reaches a ticket that has not started, paused or not, unless a person set the ticket's own", async () => {
    seed();
    assert.strictEqual(series().autoBuild, true, "on by default");
    await auto.sweepScheduledTasks(DUE);
    const id = tickets()[0], setting = () => [card(id).autoBuild, card(id).autoBuildFromTask];
    assert.deepStrictEqual(setting(), [true, true]);
    change({ autoBuild: false }, DUE + 1);
    await auto.sweepScheduledTasks(DUE + MIN);
    assert.deepStrictEqual([...setting(), st.toMs(card(id).scheduledBuildAt)], [false, false, TUE], "its time is kept");
    change({ autoBuild: true, paused: true }, DUE + 2 * MIN);
    await auto.sweepScheduledTasks(DUE + 3 * MIN);
    assert.deepStrictEqual(setting(), [true, true]);
    // A person's own choice on the ticket stays, whatever the task does next.
    edit(`backlogItems/${id}`, { autoBuild: false });
    for (const [n, autoBuild] of [[4, false], [6, true]]) {
      change({ autoBuild, paused: false }, DUE + n * MIN);
      await auto.sweepScheduledTasks(DUE + (n + 1) * MIN);
      assert.deepStrictEqual(setting(), [false, true]);
    }
    // A task and ticket from before this setting: on, and off reaches the ticket.
    seed();
    delete docs.get(SERIES).autoBuild;
    await auto.sweepScheduledTasks(DUE);
    for (const k of ["autoBuild", "autoBuildFromTask"]) delete docs.get(`backlogItems/${id}`)[k];
    assert.strictEqual(st.scheduleDuePlan(card(id), {}, TUE, { series: series() }).action, "fire");
    change({ autoBuild: false }, DUE + 1);
    await auto.sweepScheduledTasks(DUE + MIN);
    assert.deepStrictEqual(setting(), [false, false]);
  });

  await test("auto-build off: a due run waits in Backlog, not failed or missed; the next is skipped while it waits, and Run now still builds", async () => {
    seed(core.recurrenceFrom({ unit: "day", time: "07:00" }).frequency, { autoBuild: false });
    await auto.sweepScheduledTasks(NOW);
    const first = `${SID}-20261225-0700`, second = `${SID}-20261226-0700`, third = `${SID}-20261227-0700`;
    const pass = async (now) => { await auto.sweepScheduledTasks(now); await auto.sweepScheduledBuilds(now); };
    await pass(syd("2026-12-25T07:01"));
    await pass(syd("2026-12-25T07:03"));
    assert.deepStrictEqual([card(first).status, card(first).scheduledBuildAt, card(first).scheduledRun.state, card(first).lastFire], ["backlog", null, "ready", undefined]);
    let s = series();
    assert.deepStrictEqual(s.runs.map((r) => [r.itemId, r.state]), [[first, "ready"]]);
    const row = () => st.scheduleRows("P1", tickets().map((id) => ({ id, ...card(id) })), [{ id: SID, ...series() }], syd("2026-12-25T08:00"))[0];
    assert.deepStrictEqual([row().warn, row().running, row().lastRun.state, st.RUN_STATE_TEXT.ready], [false, false, "ready", "Waiting for Ready for Dev"]);
    // Run now: a waiting run is not a running one, and the extra ticket builds.
    const asked = syd("2026-12-25T09:00");
    change({ runNowRequestedAt: new Date(asked) }, asked);
    await auto.sweepScheduledTasks(asked + MIN);
    const extra = `${SID}-now-${asked}`;
    assert.strictEqual(st.scheduleDuePlan(card(extra), {}, asked + MIN, { series: series() }).action, "fire");
    docs.delete(`backlogItems/${extra}`);
    // The next falls due while the first still waits: not stacked, with its reason.
    await pass(syd("2026-12-26T07:01"));
    assert.deepStrictEqual([card(second).status, card(second).scheduledRun.state, card(second).scheduledRun.reason], ["archived", "missed", core.SKIP_WAITING_REASON]);
    assert.strictEqual(card(first).status, "backlog", "the one waiting is left alone");
    // Archived without being started: it never ran, and no longer holds the next.
    edit(`backlogItems/${first}`, { status: "archived" });
    await pass(syd("2026-12-27T07:01"));
    s = series();
    assert.deepStrictEqual([card(third).status, card(third).scheduledRun.state], ["backlog", "ready"]);
    assert.ok(!s.runs.some((r) => r.itemId === first));
    // Switched on while one still waits: the next one starts.
    change({ autoBuild: true }, syd("2026-12-27T08:00"));
    await pass(syd("2026-12-27T08:01"));
    await pass(syd("2026-12-28T07:01"));
    assert.strictEqual(card(`${SID}-20261228-0700`).scheduledRun.state, "started");
  });

  await test("auto-build off, every 2 weeks: the next run counts from the one that waited", async () => {
    seed(weekly({ everyWeeks: 2 }), { autoBuild: false });
    await auto.sweepScheduledTasks(DUE);
    await auto.sweepScheduledBuilds(TUE + MIN);
    await auto.sweepScheduledTasks(TUE + 3 * MIN);
    assert.strictEqual(st.toMs(series().nextRunAt), syd("2027-01-12T07:00"));
  });

  await test("paused: nothing is made, moved or started and no run is missed; resumed after its time passed, the run moves to the next start", async () => {
    seed();
    await auto.sweepScheduledTasks(DUE);
    const id = tickets()[0];
    change({ paused: true, pausedAt: new Date(DUE + MIN), nextRunAt: null }, DUE + MIN);
    await auto.sweepScheduledTasks(TUE + HOUR);
    assert.strictEqual(st.toMs(card(id).scheduledBuildAt), TUE, "kept");
    assert.strictEqual(st.scheduleDuePlan(card(id), {}, TUE + HOUR, { series: series() }), null, "the scheduler does not start it");
    assert.deepStrictEqual([series().nextRunAt, series().runs], [null, []]);
    // Resumed: the next start is a week away, so the ticket is withdrawn, not started late.
    const next = syd("2027-01-05T07:00");
    change({ paused: false, resumedAt: new Date(TUE + 2 * HOUR), nextRunAt: new Date(next) }, TUE + 2 * HOUR);
    await auto.sweepScheduledTasks(TUE + 2 * HOUR + MIN);
    assert.deepStrictEqual([card(id).status, card(id).scheduledBuildAt], ["archived", null]);
    assert.match(lastNote(id), /^Withdrawn: .* \(Tue 5 Jan 2027, 7:00 am AEDT\)\.$/);
    assert.deepStrictEqual([st.toMs(series().nextRunAt), series().runs], [next, []]);
    await auto.sweepScheduledTasks(next - 24 * HOUR);
    assert.deepStrictEqual(tickets(), [id, `${SID}-20270105-0700`]);
    // Paused before any ticket existed: none is made, even inside the last day.
    seed();
    change({ paused: true, pausedAt: new Date(NOW + MIN), nextRunAt: null });
    await auto.sweepScheduledTasks(DUE + HOUR);
    assert.deepStrictEqual(tickets(), []);
  });

  await test("removed: the upcoming ticket is archived and nothing more is made; switched on again, the same start gets a new ticket", async () => {
    seed();
    await auto.sweepScheduledTasks(DUE);
    const id = tickets()[0];
    change({ enabled: false, nextRunAt: null }, DUE + 1);
    await auto.sweepScheduledTasks(DUE + MIN);
    assert.deepStrictEqual([card(id).status, card(id).scheduledBuildAt], ["archived", null]);
    assert.match(lastNote(id), /^Its task was removed from the schedule, so this run was archived before it started\.$/);
    assert.deepStrictEqual([series().nextItemId, series().nextRunAt, series().runs], [null, null, []]);
    assert.deepStrictEqual(st.scheduleRows("P1", [{ id, ...card(id) }], [{ id: SID, ...series() }], DUE), [], "it leaves the panel");
    await auto.sweepScheduledTasks(DUE + 2 * MIN);
    assert.deepStrictEqual(tickets(), [id]);
    change({ enabled: true, resumedAt: new Date(DUE + 3 * MIN), nextRunAt: new Date(TUE) }, DUE + 3 * MIN);
    await auto.sweepScheduledTasks(DUE + 4 * MIN);
    assert.deepStrictEqual(tickets(), [id, `${id}-2`]);
    assert.deepStrictEqual([series().nextItemId, st.toMs(series().nextRunAt)], [`${id}-2`, TUE]);
    await auto.sweepScheduledTasks(DUE + 5 * MIN);
    assert.strictEqual(tickets().length, 2, "and only one");
  });

  await test("Run now from the panel: one extra ticket due at once, whatever the next run's distance; one click, one ticket", async () => {
    seed();
    await auto.sweepScheduledTasks(NOW);
    const asked = NOW + 5 * MIN;
    change({ runNowRequestedAt: new Date(asked) });
    await auto.sweepScheduledTasks(asked + MIN);
    const extra = `${SID}-now-${asked}`;
    assert.deepStrictEqual(tickets(), [extra]);
    assert.deepStrictEqual([card(extra).title, st.toMs(card(extra).scheduledBuildAt), st.toMs(series().runNowHandledAt)], ["Weekly blog post: extra run, 24 Dec 2026", asked + MIN, asked]);
    assert.deepStrictEqual([series().nextItemId, st.toMs(series().nextRunAt)], [null, TUE], "the scheduled run keeps its time");
    await auto.sweepScheduledTasks(asked + 2 * MIN);
    assert.strictEqual(tickets().length, 1);
    await auto.sweepScheduledTasks(DUE);
    assert.deepStrictEqual(tickets(), [`${SID}-20261229-0700`, extra]);
  });

  await test("every 2 weeks and monthly keep their distance from the run before", async () => {
    seed(weekly({ everyWeeks: 2 }));
    await auto.sweepScheduledTasks(DUE);
    const first = tickets()[0];
    started(first, TUE + MIN);
    await auto.sweepScheduledTasks(TUE + 3 * MIN);
    const after = syd("2027-01-12T07:00");
    assert.deepStrictEqual([tickets(), st.toMs(series().nextRunAt)], [[first], after]);
    await auto.sweepScheduledTasks(after - 24 * HOUR);
    assert.deepStrictEqual(tickets(), [first, `${SID}-20270112-0700`]);
    seed(core.recurrenceFrom({ unit: "month", dayOfMonth: 1, time: "06:00" }).frequency);
    await auto.sweepScheduledTasks(NOW);
    assert.deepStrictEqual([tickets(), st.toMs(series().nextRunAt)], [[], syd("2027-01-01T06:00")]);
    await auto.sweepScheduledTasks(syd("2026-12-31T06:00"));
    assert.deepStrictEqual(tickets(), [`${SID}-20270101-0600`]);
    started(tickets()[0], syd("2027-01-01T06:01"));
    await auto.sweepScheduledTasks(syd("2027-01-01T06:03"));
    assert.deepStrictEqual([tickets().length, st.toMs(series().nextRunAt)], [1, syd("2027-02-01T06:00")]);
  });

  await test("the automation was away for the day before a run: its ticket is still made, late, so no run is skipped without a trace", async () => {
    seed();
    await auto.sweepScheduledTasks(NOW);
    await auto.sweepScheduledTasks(TUE + 2 * HOUR);
    const id = `${SID}-20261229-0700`;
    assert.deepStrictEqual(tickets(), [id]);
    assert.strictEqual(st.scheduleDuePlan(card(id), {}, TUE + 2 * HOUR, { series: series() }).action, "fire");
    // Over 24 hours late: the scheduler records it as missed, and the run after it is planned.
    seed();
    await auto.sweepScheduledTasks(NOW);
    await auto.sweepScheduledTasks(TUE + 25 * HOUR);
    assert.deepStrictEqual(st.scheduleDuePlan(card(id), {}, TUE + 25 * HOUR, { series: series() }).missed, true);
  });

  await test("a Finalised project gets no run ticket until it is unfrozen", async () => {
    seed();
    edit("projects/P1", { finalised: { version: 1, at: new Date(NOW) } });
    await auto.sweepScheduledTasks(DUE);
    assert.deepStrictEqual(tickets(), []);
    edit("projects/P1", { finalised: null });
    await auto.sweepScheduledTasks(DUE + MIN);
    assert.strictEqual(tickets().length, 1);
  });

  await test("one task that cannot be swept does not stop the others, and the job runs this before the scheduler", async () => {
    seed();
    put("scheduleSeries/task-bad", { kind: "task", projectId: "P1", name: "Broken", instructions: INSTRUCTIONS, frequency: "not a map", enabled: true, paused: false, runs: "x" });
    await auto.sweepScheduledTasks(DUE);
    assert.strictEqual(tickets().length, 1);
    // A series the automation owns is not a task: never touched here.
    put("scheduleSeries/weekly-visibility", { kind: "visibility", projectId: "P1", name: "Weekly check", frequency: { every: 1, weekday: "monday", time: "06:40" }, enabled: true });
    await auto.sweepScheduledTasks(DUE + MIN);
    assert.ok(![...docs.keys()].some((k) => k.startsWith("backlogItems/weekly-visibility")));
    const src = fs.readFileSync(path.join(__dirname, "../scripts/run-backlog-automation.js"), "utf8");
    assert.ok(src.indexOf("await sweepScheduledTasks();") > 0 && src.indexOf("await sweepScheduledTasks();") < src.indexOf("await sweepScheduledBuilds();"));
  });

  await test("the weekly flow review: made once for this project, in the panel with its next run, and never brought back once removed", async () => {
    const review = require("../functions/flow-review"), RID = `scheduleSeries/${review.SERIES_ID}`;
    docs.clear();
    assert.strictEqual(await auto.sweepFlowReviewSeries(NOW), false, "no such project here: nothing is made");
    put(`projects/${review.PROJECT_ID}`, { name: "Backlog Tracker & FAQs" });
    assert.strictEqual(core.instructionsProblem(review.INSTRUCTIONS), "");
    assert.strictEqual(await auto.sweepFlowReviewSeries(NOW), true);
    const s = { id: review.SERIES_ID, ...auto.fdoc(docs.get(RID)) };
    assert.deepStrictEqual([s.kind, s.projectId, s.model, s.createdVia, s.ownerEmail], ["task", review.PROJECT_ID, "standard", "automation", null]);
    const [row] = st.scheduleRows(review.PROJECT_ID, [], [s], NOW);
    assert.deepStrictEqual([row.title, row.often, st.nextRunText(row, NOW)], ["Weekly flow review", "Mondays, 7:00 am", "Mon 28 Dec 2026, 7:00 am AEDT"]);
    edit(RID, { enabled: false });
    assert.strictEqual(await auto.sweepFlowReviewSeries(NOW + DAY), false);
    assert.strictEqual(auto.fdoc(docs.get(RID)).enabled, false);
    // Its run is an ordinary ticket, made by the same sweep as every other task's.
    edit(RID, { enabled: true });
    await auto.sweepScheduledTasks(syd("2026-12-27T12:00"));
    const made = [...docs.keys()].filter((k) => k.startsWith("backlogItems/"));
    assert.deepStrictEqual(made, [`backlogItems/${review.SERIES_ID}-20261228-0700`]);
    assert.ok(!hasIntakePlaceholder(auto.fdoc(docs.get(made[0])).desc.split("## Test steps")[0]));
    const src = fs.readFileSync(path.join(__dirname, "../scripts/run-backlog-automation.js"), "utf8");
    assert.ok(src.indexOf("await sweepFlowReviewSeries();") > 0 && src.indexOf("await sweepFlowReviewSeries();") < src.indexOf("await sweepScheduledTasks();"));
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log(failures.map((f) => ` - ${f}`).join("\n")); process.exit(1); }
})();
