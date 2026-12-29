// The weekly search and AI visibility check (ticket mtJeb2vTSrLvt3oFeniY):
// functions/weekly-visibility.js, the automation's sweepWeeklyVisibility against an
// in-memory Firestore, the run's fire text and the schedule tool.
// Run with:  node test/weekly-visibility.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const w = require("../functions/weekly-visibility");
const st = require("../functions/schedule-time");
const bo = require("../functions/build-order");
const { unbuiltReportAction } = require("../functions/notify-routine");
const { cardState } = require("../functions/card-state");
const { hasIntakePlaceholder, applyIntake } = require("../functions/intake");
const { isVideoWork } = require("../functions/build-preflight");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}
const HOUR = 3600e3, DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-22T00:00:00Z"); // Tue 22 Dec 2026, 11:00 am in Sydney
const MONDAY = Date.parse("2026-12-27T19:40:00Z"); // Mon 28 Dec 2026, 6:40 am AEDT
const DAY_BEFORE = MONDAY - 24 * 3600e3; // when Monday's run gets its ticket (s6Z6U1Z7eiLydXhyDKK0)

// ── In-memory Firestore ──
const key = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "weekly-")), "sa.json");
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: key }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;
const ROOT = "projects/backlog-tracker-e4ed2/databases/(default)/documents/";
const docs = new Map(); // "collection/id" -> fields
const get = (fields, p) => p.split(".").reduce((v, k) => (v && (v.mapValue ? v.mapValue.fields[k] : v[k])), fields);
// One masked path, as Firestore applies it: the rest of a map is left as it was.
const setPath = (fields, p, v) => {
  const keys = p.split(".");
  let at = fields;
  for (const k of keys.slice(0, -1)) at = (at[k] = at[k] && at[k].mapValue ? at[k] : { mapValue: { fields: {} } }).mapValue.fields;
  at[keys[keys.length - 1]] = v;
};
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const method = o.method || "GET";
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) {
    const q = JSON.parse(o.body).structuredQuery;
    const f = q.where && q.where.fieldFilter;
    const hit = (fields) => {
      if (!f) return true;
      const v = get(fields, f.field.fieldPath);
      if (!v) return false;
      if (f.op === "EQUAL") return JSON.stringify(v) === JSON.stringify(f.value);
      return !!v.timestampValue && Date.parse(v.timestampValue) <= Date.parse(f.value.timestampValue);
    };
    return reply(200, [...docs].filter(([k, d]) => k.startsWith(`${q.from[0].collectionId}/`) && hit(d)).map(([k, fields]) => ({ document: { name: ROOT + k, fields } })));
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
const card = (id) => auto.fdoc(docs.get(`backlogItems/${id}`));
const patch = (id, v) => put(`backlogItems/${id}`, { ...asDates(card(id)), ...v });
// Timestamps read back as text; keep them timestamps when a test rewrites a card.
const asDates = (c) => ({ ...c, scheduledBuildAt: c.scheduledBuildAt && new Date(c.scheduledBuildAt), weeklyCheck: { ...c.weeklyCheck, ...Object.fromEntries(["at", "dueAt", "startedAt"].filter((k) => c.weeklyCheck[k]).map((k) => [k, new Date(c.weeklyCheck[k])])) } });
const series = () => auto.fdoc(docs.get("scheduleSeries/weekly-visibility"));
// A person's change to the series, as the panel writes it.
let changes = 0;
const change = (v, at = NOW + ++changes) => Object.assign(docs.get("scheduleSeries/weekly-visibility"), Object.fromEntries(Object.entries({ ...v, updatedAt: new Date(at) }).map(([k, x]) => [k, auto.tv(x)])));
// The weekly check's own tickets: the fixes ticket a finished check leaves has its own test, answer-engine-fixes.test.js.
const ids = () => [...docs.keys()].filter((k) => k.startsWith("backlogItems/") && !k.startsWith("backlogItems/answer-engine-fixes-")).map((k) => k.slice(13));
const upcoming = () => ids().filter((id) => card(id).status === "backlog");
const lastNote = (id) => card(id).notes[card(id).notes.length - 1].text;
const QUESTIONS = [["retail-media-01", "retail-media"], ["retail-media-12", "retail-media"], ["retail-digital-signage-01", "retail-digital-signage"]];
function seedQuestions() {
  for (const [id, industry] of QUESTIONS) put(`visibilityQuestions/${id}`, { industry, text: id, active: true });
  put("visibilityQuestions/grocery-01", { industry: "grocery", text: "old", active: false });
}
const row = (runDate, surface, questionId, over = {}) => put(`visibilityChecks/${runDate}_${surface}_${questionId}`, { runDate, surface, questionId, industry: QUESTIONS.find((q) => q[0] === questionId)[1], siteRank: surface === "web-search" ? "none" : null, named: surface === "web-search" ? null : false, cited: surface === "web-search" ? null : false, ...(["chatgpt", "perplexity"].includes(surface) ? { route: "api", model: "m" } : {}), ...over });
// functions/index.js under stubbed Firebase SDKs (as in notify-fanout.test.js).
function loadIndex() {
  const Module = require("module");
  const stubs = {
    "firebase-functions/v2/firestore": { onDocumentUpdated: (o, h) => h, onDocumentWritten: (o, h) => h },
    "firebase-functions/params": { defineSecret: () => ({ value: () => "" }) },
    "firebase-functions/logger": { info() {}, warn() {}, error() {}, debug() {} },
    "firebase-admin/app": { initializeApp: () => ({}) },
    "firebase-admin/firestore": { getFirestore: () => ({}), FieldValue: {} },
    "firebase-admin/auth": { getAuth: () => ({}) },
    "firebase-functions/v2/https": { onRequest: (o, h) => h },
    "google-auth-library": { GoogleAuth: class {} },
  };
  const load = Module._load;
  Module._load = function (request, ...rest) { return stubs[request] || load.call(this, request, ...rest); };
  try { return require("../functions/index.js"); } finally { Module._load = load; }
}
// The first ticket, fired and reported done.
async function firstRun() {
  docs.clear(); seedQuestions();
  const id = await auto.sweepWeeklyVisibility(NOW);
  return id;
}
const fired = (at) => ({ scheduledBuildAt: null, lastFire: { status: "started", sessionId: "s", at: new Date(at) } });
const done = (at, weeklyCheck) => ({ buildSession: { status: "done", finishedAt: new Date(at) }, ...(weeklyCheck ? { weeklyCheck } : {}) });

(async () => {
  await test("the next start is Monday 6:40 am Sydney time, on both sides of daylight saving", () => {
    assert.strictEqual(w.nextStart(w.DEFAULTS, NOW), MONDAY);
    assert.strictEqual(w.nextStart(w.DEFAULTS, MONDAY), MONDAY + 7 * DAY, "strictly after");
    assert.strictEqual(w.nextStart(w.DEFAULTS, MONDAY - 1), MONDAY);
    // Clocks go back on Sun 4 Apr 2027 and forward on Sun 3 Oct 2027.
    for (const [from, want] of [["2027-03-30T00:00:00Z", "Mon 5 Apr 2027, 6:40 am AEST"], ["2027-09-28T00:00:00Z", "Mon 4 Oct 2027, 6:40 am AEDT"]]) {
      assert.strictEqual(st.formatSydney(w.nextStart(w.DEFAULTS, Date.parse(from))), want);
    }
  });
  await test("the setting: defaults, and a time the clocks skip is refused", () => {
    assert.deepStrictEqual(w.settingsFrom(null), w.DEFAULTS);
    assert.deepStrictEqual(w.settingsFrom({ frequency: { weekday: "friday", time: "9:00" }, enabled: false }), { ...w.DEFAULTS, enabled: false, weekday: "friday" });
    assert.match(w.timeProblem("02:30"), /clocks change/);
    assert.match(w.timeProblem("25:00"), /HH:MM/);
    assert.strictEqual(w.timeProblem("06:40"), "");
  });
  await test("a run's ticket is complete at intake, joins no build lane, and is not video work", () => {
    const { fields } = w.nextTicket([], w.DEFAULTS, NOW);
    assert.strictEqual(hasIntakePlaceholder(fields.desc), false);
    assert.strictEqual(applyIntake(fields.desc).blocked, null);
    assert.deepStrictEqual(applyIntake(fields.desc).pending, []);
    const other = { id: "o", status: "backlog", desc: "## Outcome\nChange functions/visibility.js", createdAt: 1 };
    const plan = bo.planBuildOrder([{ id: "w", ...fields }, other], { depsById: {}, building: [] });
    assert.strictEqual(plan.fire.length, 2, "neither waits for the other");
    assert.ok(!isVideoWork(fields));
  });
  await test("the first sweep creates one catch-up run; a second creates nothing", async () => {
    const id = await firstRun();
    assert.strictEqual(id, "weekly-visibility-catch-up");
    assert.match(card(id).title, /^Search and AI visibility check: catch-up, 22 Dec 2026$/);
    assert.ok(Date.parse(card(id).scheduledBuildAt) - NOW <= 30 * 60e3);
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 60e3), null);
    assert.deepStrictEqual(ids(), [id]);
  });
  await test("a due run starts by itself, even while a release is closing", () => {
    const { fields } = w.nextTicket([], w.DEFAULTS, NOW);
    const later = NOW + w.CATCH_UP_DELAY_MS + 1000;
    assert.strictEqual(st.scheduleDuePlan(fields, { trainLocked: true }, later).action, "fire");
    assert.strictEqual(st.scheduleDuePlan({ ...fields, weeklyCheck: null }, { trainLocked: true }, later).action, "wait");
  });
  await test("a finished run closes itself with the counts, the change and the reasons, and one ticket is made for Monday", async () => {
    const id = await firstRun();
    row("2026-12-15", "web-search", "retail-media-01"); row("2026-12-15", "google-ai-overview", "retail-media-01");
    row("2026-12-22", "web-search", "retail-media-01", { siteRank: 4 }); row("2026-12-22", "google-ai-overview", "retail-media-01", { named: true, cited: false });
    row("2026-12-22", "web-search", "retail-media-12");
    patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, { ...asDates(card(id)).weeklyCheck, unchecked: [{ questionId: "retail-media-12", surface: "google-ai-overview", reason: "No AI answer was shown." }] }) });
    await auto.sweepWeeklyVisibility(NOW + 2 * HOUR + 1000);
    const c = card(id);
    assert.strictEqual(c.status, "published-live");
    assert.strictEqual(c.noDeploymentRequired, true);
    assert.ok(!c.deployCommit && !c.patchReady);
    assert.strictEqual(c.weeklyCheck.state, "completed");
    const text = lastNote(id);
    assert.match(text, /Weekly check of 2026-12-22 finished\. Google web search: 2 of 3 questions checked\. Google's AI answer: 1 of 3/);
    assert.match(text, /Retail media: in the top 10 1 of 2 \(up 50 points since 2026-12-15\)/i);
    assert.match(text, /No AI answer was shown\. \(retail-media-12\)/);
    assert.match(text, /The run gave no reason\. \(retail-digital-signage-01\)/);
    // Monday's run is a time on the series record until 24 hours before it: no ticket yet.
    assert.deepStrictEqual(upcoming(), []);
    assert.deepStrictEqual([Date.parse(series().nextRunAt), series().nextItemId], [MONDAY, null]);
    assert.strictEqual(await auto.sweepWeeklyVisibility(DAY_BEFORE - 1000), null);
    assert.deepStrictEqual(upcoming(), [], "a second before the day: still none");
    assert.strictEqual(await auto.sweepWeeklyVisibility(DAY_BEFORE), "weekly-visibility-2026-12-28");
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"]);
    assert.strictEqual(Date.parse(card("weekly-visibility-2026-12-28").scheduledBuildAt), MONDAY);
    assert.strictEqual(card("weekly-visibility-2026-12-28").startNotice, undefined);
    assert.strictEqual(series().nextItemId, "weekly-visibility-2026-12-28");
    // The same step again: still one.
    await auto.sweepWeeklyVisibility(DAY_BEFORE + HOUR);
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"]);
    assert.strictEqual(ids().length, 2);
    // Next Monday's finished run archives this one and makes the week after.
    row("2026-12-28", "web-search", "retail-media-01");
    const next = "weekly-visibility-2026-12-28";
    patch(next, { ...fired(MONDAY), ...done(MONDAY + HOUR, { ...asDates(card(next)).weeklyCheck }) });
    await auto.sweepWeeklyVisibility(MONDAY + HOUR + 1000);
    assert.strictEqual(card(id).status, "archived");
    assert.strictEqual(card(next).status, "published-live");
    assert.deepStrictEqual(upcoming(), [], "the week after has no ticket for six days");
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY + 7 * DAY);
    await auto.sweepWeeklyVisibility(MONDAY + 6 * DAY);
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2027-01-04"]);
  });
  await test("a run that checked nothing, or saved rows under another date, is a missed week with the reason", async () => {
    for (const other of ["2026-12-15", "2026-12-23"]) {
      const id = await firstRun();
      row(other, "web-search", "retail-media-01");
      patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, { ...asDates(card(id)).weeklyCheck, unchecked: QUESTIONS.flatMap(([questionId]) => w.SURFACES.map((surface) => ({ questionId, surface, reason: "www.google.com is refused by the network settings" }))) }) });
      await auto.sweepWeeklyVisibility(NOW + 2 * HOUR + 1000);
      assert.strictEqual(card(id).weeklyCheck.state, "missed");
      assert.strictEqual(card(id).status, "archived");
      assert.match(lastNote(id), /^Nothing was checked this week/);
      assert.match(lastNote(id), /refused by the network settings\. \(retail-media-01, /);
      await auto.sweepWeeklyVisibility(DAY_BEFORE); // the next run's ticket, made a day before it, still says so
      const n = { id: "n", ...card("weekly-visibility-2026-12-28") };
      assert.match(n.startNotice.text, /The last visibility check was missed\. Latest reason: nothing could be checked/);
      assert.match(cardState(n, { id: "p" }, DAY_BEFORE + HOUR).line || JSON.stringify(cardState(n, { id: "p" }, DAY_BEFORE + HOUR)), /Last scheduled run was missed/);
    }
  });
  await test("an error, a stall, a drop, a long block and an archive each leave next week's ticket, flagged", async () => {
    const late = NOW + w.CATCH_UP_DELAY_MS + DAY + HOUR;
    const cases = [
      [{ ...fired(NOW + HOUR), buildSession: { status: "error", errorMessage: "it broke", finishedAt: new Date(NOW + 2 * HOUR) } }, NOW + 2 * HOUR, /stopped with an error: it broke/],
      [fired(NOW + HOUR), late, /did not finish within 24 hours/],
      [{ scheduledBuildAt: null }, late, /did not start within 24 hours/],
      [{ blocked: { reason: "waiting-on-input", note: "x" } }, late, /was flagged \(waiting-on-input\)/],
      [{ status: "archived" }, NOW + HOUR, /was archived before/],
    ];
    for (const [change, at, why] of cases) {
      const id = await firstRun();
      patch(id, change);
      await auto.sweepWeeklyVisibility(at);
      assert.match(card(id).weeklyCheck.missedReason, why);
      assert.deepStrictEqual(upcoming(), [], String(why));
      await auto.sweepWeeklyVisibility(DAY_BEFORE);
      assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"], String(why));
      assert.match(card("weekly-visibility-2026-12-28").startNotice.text, why);
      await auto.sweepWeeklyVisibility(DAY_BEFORE + 60e3);
      assert.strictEqual(ids().length, 2);
    }
  });
  await test("a run still going, or given a later time by hand, is left alone; misses in a row are counted", async () => {
    const id = await firstRun();
    patch(id, fired(NOW + HOUR));
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 5 * HOUR), null);
    const moved = { status: "backlog", scheduledBuildAt: NOW + 3 * DAY, weeklyCheck: { kind: "visibility", at: NOW, state: "open" } };
    assert.strictEqual(w.runOutcome(moved, NOW + 2 * DAY), null);
    const c = (at, state) => ({ weeklyCheck: { kind: "visibility", at, state } });
    assert.strictEqual(w.missedInARow([c(1, "missed"), c(2, "completed"), c(3, "missed"), c(4, "missed"), c(5, "open")]), 2);
  });
  // The scheduler's pass, then the weekly one, as one automation run does them.
  const pass = async (now) => { await auto.sweepScheduledBuilds(now); await auto.sweepWeeklyVisibility(now); };
  await test("a run a person moved later starts, and its 24 hours count from the moved time", async () => {
    for (const later of [2 * DAY, 20 * HOUR]) {
      const id = await firstRun();
      put("projects/oTcLAbnhUUO2S7NkbsuV", { name: "P" });
      const due = NOW + w.CATCH_UP_DELAY_MS + later;
      patch(id, { scheduledBuildAt: new Date(due) });
      await pass(due - 60e3);
      assert.ok(card(id).scheduledBuildAt, "not before its time");
      await pass(due + 60e3);
      let c = card(id);
      assert.strictEqual(c.status, "backlog", "started, not archived");
      assert.strictEqual(c.scheduledBuildAt, null);
      assert.match(lastNote(id), /^Started on schedule/);
      assert.strictEqual(Date.parse(c.weeklyCheck.dueAt), due);
      assert.strictEqual(Date.parse(c.weeklyCheck.at), NOW + w.CATCH_UP_DELAY_MS, "the plan is kept, so a move is still told apart");
      patch(id, fired(due + 2 * 60e3));
      await pass(due + 5 * HOUR);
      await pass(due + 23 * HOUR);
      assert.strictEqual(card(id).status, "backlog", "still its own 24 hours");
      await pass(due + 25 * HOUR);
      assert.match(card(id).weeklyCheck.missedReason, /did not finish within 24 hours/);
      await pass(DAY_BEFORE);
      assert.strictEqual(upcoming().length, 1);
    }
  });
  await test("a run that keeps being started again is still missed after 24 hours; one started late gets three hours", async () => {
    const id = await firstRun();
    const due = NOW + w.CATCH_UP_DELAY_MS;
    const start = { ...asDates(card(id)).weeklyCheck, startedAt: new Date(due) };
    for (let h = 1; h < 24; h += 4) { patch(id, { ...fired(due + h * HOUR), weeklyCheck: start }); await pass(due + h * HOUR + 60e3); assert.strictEqual(card(id).status, "backlog"); }
    patch(id, fired(due + 24 * HOUR));
    await pass(due + 24 * HOUR + 60e3);
    assert.strictEqual(card(id).weeklyCheck.state, "missed");
    await pass(DAY_BEFORE);
    assert.strictEqual(upcoming().length, 1);
    const lateStart = { status: "backlog", weeklyCheck: { kind: "visibility", at: NOW, state: "open", startedAt: NOW + 23 * HOUR }, lastFire: { sessionId: "s", at: NOW + 23 * HOUR } };
    assert.strictEqual(w.runOutcome(lateStart, NOW + 25 * HOUR), null);
    assert.strictEqual(w.runOutcome(lateStart, NOW + 27 * HOUR).action, "missed");
  });
  await test("the run's date is its first start's Sydney day, kept through a restart after midnight", async () => {
    const id = await firstRun();
    const lateEvening = Date.parse("2026-12-22T12:50:00Z"); // 11:50 pm in Sydney
    const item = { id, ...card(id) };
    assert.deepStrictEqual(w.firstStart(item, { sessionId: null, startedAt: new Date(lateEvening) }), {}, "a fire that started nothing stamps nothing");
    const { weeklyCheck } = w.firstStart(item, { sessionId: "s", startedAt: new Date(lateEvening) });
    patch(id, { weeklyCheck: { ...asDates(card(id)).weeklyCheck, ...weeklyCheck } });
    const started = { id, ...card(id) };
    assert.deepStrictEqual(w.firstStart(started, { sessionId: "s2", startedAt: new Date(lateEvening + HOUR) }), {}, "a restart keeps the first");
    assert.deepStrictEqual(w.firstStart({ id: "b" }, { sessionId: "s", startedAt: new Date() }), {}, "no other ticket");
    assert.match(w.fireText({ item: started, projectId: "p", projectName: "P", buildAttemptId: "a", now: lateEvening + HOUR }), /with runDate "2026-12-22"/);
    // A check someone made earlier that day is not this run's; one it saved after midnight is.
    row("2026-12-22", "web-search", "retail-media-12", { recordedAt: new Date(NOW) });
    row("2026-12-22", "web-search", "retail-media-01", { recordedAt: new Date(lateEvening + HOUR) });
    patch(id, { ...fired(lateEvening + HOUR), ...done(lateEvening + 2 * HOUR) });
    await auto.sweepWeeklyVisibility(lateEvening + 2 * HOUR + 1000);
    assert.strictEqual(card(id).weeklyCheck.state, "completed");
    assert.strictEqual(card(id).weeklyCheck.runDate, "2026-12-22");
    assert.match(lastNote(id), /Google web search: 1 of 3/);
  });
  await test("a run that broke or stalled after saving rows is missed, and its comment counts them", async () => {
    for (const [change, at] of [[{ buildSession: { status: "error", errorMessage: "it broke", finishedAt: new Date(NOW + 2 * HOUR) } }, NOW + 2 * HOUR], [{}, NOW + 26 * HOUR]]) {
      const id = await firstRun();
      row("2026-12-22", "web-search", "retail-media-01", { siteRank: 4 });
      patch(id, { ...fired(NOW + HOUR), ...change });
      await auto.sweepWeeklyVisibility(at);
      assert.strictEqual(card(id).weeklyCheck.state, "missed");
      assert.match(lastNote(id), /^This week's check was missed: the run .*What it saved for 2026-12-22 before that is kept\. Google web search: 1 of 3 questions checked/);
      await auto.sweepWeeklyVisibility(DAY_BEFORE);
      assert.match(card(upcoming()[0]).startNotice.text, /was missed/);
    }
  });
  await test("a usage limit does not end a run; after 24 hours it is missed with that reason", async () => {
    const id = await firstRun();
    patch(id, { ...fired(NOW + HOUR), buildSession: { status: "error", errorMessage: "usage-limit: sonnet; resets unknown", finishedAt: new Date(NOW + 2 * HOUR) } });
    await auto.sweepWeeklyVisibility(NOW + 2 * HOUR);
    assert.strictEqual(card(id).status, "backlog");
    patch(id, { usageLimit: { since: new Date(NOW + 2 * HOUR), models: ["standard"] } });
    await auto.sweepWeeklyVisibility(NOW + 26 * HOUR);
    assert.match(card(id).weeklyCheck.missedReason, /usage limit stopped it/);
    assert.strictEqual(card(id).usageLimit, null);
    await auto.sweepWeeklyVisibility(DAY_BEFORE);
    assert.strictEqual(upcoming().length, 1);
  });
  await test("a closing release does not hold a run's restart after a usage limit", async () => {
    const id = await firstRun();
    put("projects/oTcLAbnhUUO2S7NkbsuV", { name: "P", trainLocked: true });
    put("systemStatus/usageLimits", { caps: {} });
    const ended = { ...fired(Date.now() - HOUR), buildSession: { status: "error", errorMessage: "usage-limit: sonnet; resets unknown", finishedAt: new Date(Date.now() - 60e3) } };
    patch(id, ended);
    put("backlogItems/b", { projectId: "oTcLAbnhUUO2S7NkbsuV", status: "backlog", ...ended });
    await auto.sweepUsageLimits();
    assert.ok(card(id).usageReportSeenAt && !card(id).buildAfterTrain);
    assert.strictEqual(card("b").buildAfterTrain, true, "a build still waits for the release");
  });
  await test("changing the setting moves the upcoming ticket, or withdraws it when the new time is over a day away; switching it off cancels it; on again plans one", async () => {
    const id = await firstRun();
    patch(id, { status: "archived" });
    await auto.sweepWeeklyVisibility(NOW);
    assert.deepStrictEqual(upcoming(), [], "Monday is over a day away");
    // Wednesday 7:15 am is 20 hours away: its ticket is made at once.
    change({ frequency: { every: 1, weekday: "wednesday", time: "07:15" } });
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 60e3), "weekly-visibility-2026-12-23");
    const up = "weekly-visibility-2026-12-23";
    assert.strictEqual(st.formatSydney(Date.parse(card(up).scheduledBuildAt)), "Wed 23 Dec 2026, 7:15 am AEDT");
    change({ frequency: { every: 1, weekday: "wednesday", time: "08:00" } });
    await auto.sweepWeeklyVisibility(NOW + 90e3);
    assert.strictEqual(st.formatSydney(Date.parse(card(up).scheduledBuildAt)), "Wed 23 Dec 2026, 8:00 am AEDT", "still within a day: moved");
    assert.match(card(up).title, /23 Dec 2026$/);
    // Friday is over a day away: the ticket is withdrawn, not moved, and the run stays planned.
    change({ frequency: { every: 1, weekday: "friday", time: "07:15" } });
    await auto.sweepWeeklyVisibility(NOW + 100e3);
    assert.deepStrictEqual(upcoming(), []);
    assert.deepStrictEqual([card(up).status, card(up).weeklyCheck.state, card(up).scheduledBuildAt], ["archived", "cancelled", null]);
    assert.match(lastNote(up), /withdrawn: a scheduled run gets its ticket only 24 hours before it starts\. It will be made again 24 hours before the run starts \(Fri 25 Dec 2026, 7:15 am AEDT\)\. This is not a missed run\./);
    assert.strictEqual(st.formatSydney(Date.parse(series().nextRunAt)), "Fri 25 Dec 2026, 7:15 am AEDT");
    assert.strictEqual(series().nextItemId, null);
    assert.ok(!series().runs.some((r) => r.itemId === up), "a withdrawn ticket is not a run");
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 110e3), null, "withdrawn once, not made and withdrawn in turn");
    change({ frequency: { every: 1, weekday: "wednesday", time: "07:15" } });
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 115e3), "weekly-visibility-2026-12-23-2");
    change({ enabled: false });
    await auto.sweepWeeklyVisibility(NOW + 120e3);
    assert.deepStrictEqual(upcoming(), []);
    assert.strictEqual(series().nextRunAt, null);
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 180e3), null);
    change({ enabled: true, frequency: { every: 1, weekday: "monday", time: "06:40" } });
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 240e3), null, "on again: planned, no ticket yet");
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY);
    assert.strictEqual(await auto.sweepWeeklyVisibility(DAY_BEFORE), "weekly-visibility-2026-12-28");
    assert.strictEqual(Date.parse(card("weekly-visibility-2026-12-28").scheduledBuildAt), MONDAY);
  });
  await test("a ticket made early under the earlier rule is withdrawn and made again a day before; one a person moved or that is flagged stays", async () => {
    const early = async (over = {}) => {
      const id = await firstRun();
      patch(id, { status: "archived" });
      await auto.sweepWeeklyVisibility(NOW); // settles the catch-up; Monday is planned
      const t = w.ticketFor({ at: MONDAY, taken: new Set(), now: NOW });
      put(`backlogItems/${t.id}`, { ...t.fields, ...over });
      await auto.sweepWeeklyVisibility(NOW + 60e3);
      return t.id;
    };
    const up = await early();
    assert.deepStrictEqual([card(up).status, card(up).weeklyCheck.state], ["archived", "cancelled"]);
    assert.match(lastNote(up), /withdrawn.*\(Mon 28 Dec 2026, 6:40 am AEDT\)\. This is not a missed run\./);
    assert.deepStrictEqual([Date.parse(series().nextRunAt), series().nextItemId], [MONDAY, null]);
    const rows = st.scheduleRows(w.PROJECT_ID, ids().map((x) => ({ id: x, ...card(x) })).filter((c) => c.status !== "archived"), [{ id: "weekly-visibility", ...series() }], NOW + HOUR);
    assert.deepStrictEqual([rows.length, rows[0].nextAt, rows[0].itemId], [1, MONDAY, null], "the panel still shows the next run, with no ticket");
    assert.strictEqual(await auto.sweepWeeklyVisibility(DAY_BEFORE), "weekly-visibility-2026-12-28-2");
    assert.strictEqual(Date.parse(card("weekly-visibility-2026-12-28-2").scheduledBuildAt), MONDAY);
    assert.strictEqual(w.missedInARow(ids().map((x) => ({ id: x, ...card(x) }))), 1, "only the catch-up: the withdrawn ticket is not a miss");
    const moved = await early({ scheduledBuildAt: new Date(MONDAY + 2 * HOUR) });
    assert.strictEqual(card(moved).status, "backlog", "a time a person gave it is left alone");
    const flagged = await early({ blocked: { reason: "waiting-on-input", note: "x" } });
    assert.strictEqual(card(flagged).status, "backlog", "a flagged one is left for its answer");
  });
  await test("the automation was away as a planned run fell due: its ticket is made late, and a week is never skipped without a trace", async () => {
    for (const [late, state] of [[HOUR, "open"], [30 * HOUR, "missed"]]) {
      const id = await firstRun();
      put("projects/oTcLAbnhUUO2S7NkbsuV", { name: "P" });
      patch(id, { status: "archived" });
      await auto.sweepWeeklyVisibility(NOW);
      assert.strictEqual(Date.parse(series().nextRunAt), MONDAY);
      assert.strictEqual(await auto.sweepWeeklyVisibility(MONDAY + late), "weekly-visibility-2026-12-28");
      await auto.sweepScheduledBuilds(MONDAY + late + 1000);
      await auto.sweepWeeklyVisibility(MONDAY + late + 2000);
      const c = card("weekly-visibility-2026-12-28");
      assert.strictEqual(c.weeklyCheck.state, state);
      if (state === "open") assert.match(lastNote("weekly-visibility-2026-12-28"), /^Started on schedule/);
      else assert.match(c.weeklyCheck.missedReason, /did not start within 24 hours/);
      assert.strictEqual(Date.parse(series().nextRunAt), MONDAY + 7 * DAY, "and the week after is planned");
    }
    // Not after a pause: a run is never fired late on resume.
    const cards = [{ id: "c", weeklyCheck: { kind: "visibility", at: MONDAY - 7 * DAY, state: "completed" } }];
    const stored = { nextItemId: null, nextRunAt: new Date(MONDAY) };
    assert.strictEqual(w.nextPlanned(cards, w.DEFAULTS, MONDAY + HOUR, stored).at, MONDAY);
    assert.strictEqual(w.nextPlanned(cards, { ...w.DEFAULTS, resumedAt: new Date(MONDAY + 30 * 60e3) }, MONDAY + HOUR, stored).at, MONDAY + 7 * DAY);
    assert.strictEqual(w.nextPlanned(cards, w.DEFAULTS, MONDAY + HOUR, null).at, MONDAY + 7 * DAY);
    assert.deepStrictEqual([w.nextDue(cards, w.DEFAULTS, DAY_BEFORE - 1), w.nextDue(cards, w.DEFAULTS, DAY_BEFORE)], [false, true]);
  });
  // One regular ticket upcoming for Monday, nothing running.
  async function upcomingMonday() {
    const id = await firstRun();
    patch(id, { status: "archived" });
    await auto.sweepWeeklyVisibility(NOW);
    await auto.sweepWeeklyVisibility(DAY_BEFORE); // its ticket is made a day before it
    return "weekly-visibility-2026-12-28";
  }
  await test("the series record: made once from the older setting, runs made before it join it, nothing is doubled or lost", async () => {
    docs.clear(); seedQuestions();
    put("consoleConfig/weeklyVisibility", { weekday: "tuesday", time: "08:00" });
    const { id, fields } = w.nextTicket([], w.DEFAULTS, NOW);
    const { scheduleSeriesId, ...old } = fields; // as the first version made it
    put(`backlogItems/${id}`, old);
    await auto.sweepWeeklyVisibility(NOW + 60e3);
    assert.deepStrictEqual(ids(), [id]);
    assert.strictEqual(card(id).scheduleSeriesId, "weekly-visibility");
    assert.deepStrictEqual(series().frequency, { every: 1, weekday: "tuesday", time: "08:00" });
    assert.strictEqual(series().projectId, w.PROJECT_ID);
    assert.strictEqual(series().nextItemId, id);
    assert.strictEqual(Date.parse(series().nextRunAt), Date.parse(card(id).scheduledBuildAt));
    assert.ok(Date.parse(series().syncedAt) >= Date.parse(series().updatedAt));
    put("consoleConfig/weeklyVisibility", { enabled: false });
    await auto.sweepWeeklyVisibility(NOW + 120e3);
    assert.strictEqual(card(id).status, "backlog", "the older setting is not read again");
  });
  await test("paused: the upcoming run is not started, not missed and not followed by another; resume sets exactly one next run", async () => {
    const up = await upcomingMonday();
    change({ paused: true });
    for (const at of [MONDAY + 60e3, MONDAY + 2 * DAY, MONDAY + 9 * DAY]) {
      await auto.sweepWeeklyVisibility(at);
      await auto.sweepScheduledBuilds(at);
    }
    assert.deepStrictEqual(upcoming(), [up]);
    assert.strictEqual(card(up).weeklyCheck.state, "open");
    assert.strictEqual(Date.parse(card(up).scheduledBuildAt), MONDAY, "kept, not started or dropped");
    assert.strictEqual(series().nextRunAt, null);
    const back = MONDAY + 9 * DAY + HOUR; // Wed 6 Jan 2027
    change({ paused: false, resumedAt: new Date(back) }, back);
    await auto.sweepScheduledBuilds(back + 1000); // whichever step runs first
    assert.strictEqual(Date.parse(card(up).scheduledBuildAt), MONDAY, "never fired late");
    await auto.sweepWeeklyVisibility(back + 1000);
    await auto.sweepScheduledBuilds(back + 2000);
    await auto.sweepWeeklyVisibility(back + 60e3);
    // The next start is five days on: the ticket is withdrawn, and made again a day before it.
    assert.deepStrictEqual(upcoming(), []);
    assert.strictEqual(card(up).weeklyCheck.state, "cancelled");
    assert.strictEqual(st.formatSydney(Date.parse(series().nextRunAt)), "Mon 11 Jan 2027, 6:40 am AEDT");
    const next = await auto.sweepWeeklyVisibility(MONDAY + 13 * DAY);
    assert.deepStrictEqual(upcoming(), [next]);
    assert.strictEqual(st.formatSydney(Date.parse(card(next).scheduledBuildAt)), "Mon 11 Jan 2027, 6:40 am AEDT");
    assert.match(card(next).title, /11 Jan 2027$/);
    assert.strictEqual(card(next).startNotice === undefined || !/2 weekly/.test(card(next).startNotice.text), true, "a paused week is not a missed one");
  });
  await test("paused after its time came but before it began (a usage limit held it): it is put back, not started and not missed", async () => {
    const up = await upcomingMonday();
    await auto.sweepScheduledBuilds(MONDAY + 60e3);
    patch(up, { usageLimit: { since: new Date(MONDAY + 90e3), models: ["all"], accounts: {}, resetsAt: null }, rebuildRequestedAt: null });
    change({ paused: true });
    await auto.sweepWeeklyVisibility(MONDAY + 2 * HOUR);
    assert.strictEqual(Date.parse(card(up).scheduledBuildAt), MONDAY);
    assert.strictEqual(card(up).usageLimit, null);
    await auto.sweepWeeklyVisibility(MONDAY + 2 * DAY);
    await auto.sweepScheduledBuilds(MONDAY + 2 * DAY);
    assert.strictEqual(card(up).weeklyCheck.state, "open");
    const back = MONDAY + 6 * DAY + HOUR; // resumed within a day of the next start: the ticket moves to it
    change({ paused: false, resumedAt: new Date(back) }, back);
    await auto.sweepWeeklyVisibility(back + 1000);
    assert.strictEqual(Date.parse(card(up).scheduledBuildAt), MONDAY + 7 * DAY);
    assert.deepStrictEqual(upcoming(), [up]);
  });
  await test("removed while paused, after a run's time passed: cancelled, never a missed week", async () => {
    const up = await upcomingMonday();
    change({ paused: true });
    await auto.sweepWeeklyVisibility(MONDAY + HOUR);
    change({ enabled: false });
    await auto.sweepWeeklyVisibility(MONDAY + 3 * DAY);
    assert.strictEqual(card(up).weeklyCheck.state, "cancelled");
    assert.ok(!series().runs.some((r) => r.itemId === up));
  });
  await test("Run now as the scheduled run falls due starts one run, not two", async () => {
    const up = await upcomingMonday();
    change({ runNowRequestedAt: new Date(MONDAY - 60e3) });
    await auto.sweepWeeklyVisibility(MONDAY + 1000);
    await auto.sweepScheduledBuilds(MONDAY + 1000);
    assert.deepStrictEqual(upcoming(), [up]);
    assert.strictEqual(Date.parse(series().runNowHandledAt), MONDAY - 60e3);
  });
  await test("a fire waiting to be retried does not start a ticket that has its time back", () => {
    const at = new Date(NOW - HOUR).toISOString();
    const item = { status: "backlog", rebuildRequestedAt: at, lastFire: { status: "retrying", at, nextAttemptAt: at } };
    assert.deepStrictEqual([auto.fireRetryDue(item, NOW), auto.rebuildRequestOutcome(item, NOW)], [true, "retry"]);
    const held = { ...item, scheduledBuildAt: at };
    assert.deepStrictEqual([auto.fireRetryDue(held, NOW), auto.rebuildRequestOutcome(held, NOW)], [false, "clear"]);
    assert.match(fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8"), /isAutomaticBuildRequest\(after\)\) items = items\.filter\(\(i\) => !scheduleTime\.scheduleWaiting\(i\) && !scheduleTime\.awaitsReadyForDev\(i\)\)/);
  });
  await test("an extra run that fails is not called a missed week", () => {
    const none = { checkedAny: false, surfaces: [], missed: [], runDate: null };
    assert.strictEqual(w.resultComment(none, [], [], "it broke", true), "This extra run did not finish: it broke. The next scheduled run is not affected. Nothing had been checked by then.");
    assert.match(w.resultComment(none, [], [], "it broke"), /^This week's check was missed: it broke\./);
  });
  await test("paused while a run is going: it finishes, nothing follows until resume, and an archived ticket is not a missed week", async () => {
    const id = await firstRun();
    row("2026-12-22", "web-search", "retail-media-01");
    patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, { ...asDates(card(id)).weeklyCheck, runDate: "2026-12-22" }) });
    change({ paused: true });
    await auto.sweepWeeklyVisibility(NOW + 3 * HOUR);
    assert.strictEqual(card(id).weeklyCheck.state, "completed");
    assert.deepStrictEqual(upcoming(), []);
    change({ paused: false, resumedAt: new Date(NOW + 4 * HOUR) });
    await auto.sweepWeeklyVisibility(NOW + 4 * HOUR);
    assert.deepStrictEqual(upcoming(), []);
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY, "planned again on resume");
    await auto.sweepWeeklyVisibility(DAY_BEFORE);
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"]);
    change({ paused: true });
    patch("weekly-visibility-2026-12-28", { status: "archived" });
    await auto.sweepWeeklyVisibility(DAY_BEFORE + HOUR);
    assert.strictEqual(card("weekly-visibility-2026-12-28").weeklyCheck.state, "cancelled");
    change({ paused: false, resumedAt: new Date(DAY_BEFORE + 2 * HOUR) });
    await auto.sweepWeeklyVisibility(DAY_BEFORE + 2 * HOUR);
    assert.strictEqual(upcoming().length, 1);
    assert.strictEqual(card(upcoming()[0]).startNotice, undefined);
  });
  await test("Run now: one extra run, even paused; the scheduled one keeps its time and its own result; a second click while it runs adds nothing", async () => {
    const up = await upcomingMonday();
    const at = MONDAY - 2 * HOUR; // the same Sydney day as the scheduled run
    change({ paused: true, runNowRequestedAt: new Date(at) });
    await auto.sweepWeeklyVisibility(at + 1000);
    await auto.sweepWeeklyVisibility(at + 2000);
    const extra = upcoming().filter((x) => x !== up);
    assert.deepStrictEqual(extra, [`weekly-visibility-now-${at}`]);
    assert.strictEqual(card(extra[0]).weeklyCheck.extra, true);
    await auto.sweepScheduledBuilds(at + 3000);
    assert.strictEqual(card(extra[0]).scheduledBuildAt, null, "started");
    assert.strictEqual(Date.parse(card(up).scheduledBuildAt), MONDAY);
    patch(extra[0], fired(at + 4000));
    change({ paused: false, resumedAt: new Date(at + 4500), runNowRequestedAt: new Date(at + 5000) });
    await auto.sweepWeeklyVisibility(at + 6000);
    assert.strictEqual(upcoming().length, 2, "already running: nothing more");
    row("2026-12-28", "web-search", "retail-media-01", { recordedAt: new Date(at + HOUR) });
    patch(extra[0], done(at + HOUR, { ...asDates(card(extra[0])).weeklyCheck, runDate: "2026-12-28" }));
    await auto.sweepWeeklyVisibility(at + HOUR + 1000);
    assert.strictEqual(card(extra[0]).weeklyCheck.state, "completed");
    assert.deepStrictEqual(upcoming(), [up], "the scheduled run is still the only one upcoming");
    // The scheduled run that records nothing does not complete on the extra's rows.
    patch(up, { ...fired(MONDAY), ...done(MONDAY + HOUR, { ...asDates(card(up)).weeklyCheck, startedAt: new Date(MONDAY) }) });
    await auto.sweepWeeklyVisibility(MONDAY + HOUR + 1000);
    assert.strictEqual(card(up).weeklyCheck.state, "missed");
    assert.deepStrictEqual(upcoming(), [], "next week's ticket comes a day before it");
    assert.deepStrictEqual(series().runs.map((x) => x.state), ["missed", "completed", "missed"], "newest first");
    const rows = st.scheduleRows(w.PROJECT_ID, ids().map((x) => ({ id: x, ...card(x) })).filter((c) => c.status !== "archived"), [{ id: "weekly-visibility", ...series() }], MONDAY + 2 * HOUR);
    assert.strictEqual(rows.length, 1, "one row, not one per week");
    assert.ok(rows[0].warn);
    assert.strictEqual(rows[0].nextAt, MONDAY + 7 * DAY, "from the series record: there is no ticket yet");
    assert.strictEqual(rows[0].itemId, null);
  });
  await test("every 2 weeks counts from the last planned run", async () => {
    const two = { ...w.DEFAULTS, every: 2 };
    assert.strictEqual(w.nextStart(two, MONDAY + DAY, MONDAY), MONDAY + 14 * DAY);
    assert.strictEqual(w.nextStart(two, NOW), MONDAY);
    assert.strictEqual(w.nextStart({ ...two, weekday: "tuesday" }, MONDAY + DAY, MONDAY), MONDAY + 15 * DAY, "a changed day is never sooner than 2 weeks");
    assert.strictEqual(w.nextStart({ ...two, weekday: "sunday" }, MONDAY + DAY, MONDAY), MONDAY + 20 * DAY);
    assert.strictEqual(w.nextStart({ ...w.DEFAULTS, weekday: "tuesday" }, MONDAY + HOUR, MONDAY), MONDAY + DAY, "weekly: the next chosen day");
    assert.strictEqual(st.formatSydney(w.nextStart(two, Date.parse("2027-03-29T00:00:00Z"), Date.parse("2027-03-28T19:40:00Z"))), "Mon 12 Apr 2027, 6:40 am AEST");
  });
  await test("a patch handed over on a run never lands, and ending without one is not a stuck build", async () => {
    const id = await firstRun();
    patch(id, { patchReady: true });
    await auto.processApplyPatch({ id, ...card(id) });
    assert.strictEqual(card(id).patchReady, false);
    assert.strictEqual(card(id).status, "backlog");
    const ended = { status: "backlog", buildSession: { status: "done", finishedAt: new Date(NOW).toISOString() } };
    assert.ok(unbuiltReportAction(ended, NOW + HOUR));
    assert.strictEqual(unbuiltReportAction({ ...ended, weeklyCheck: { kind: "visibility" } }, NOW + HOUR), null);
  });
  await test("the run gets its own text, and a whole-column click leaves an upcoming run alone", async () => {
    const { id, fields } = w.nextTicket([], w.DEFAULTS, NOW);
    const item = { id, ...fields };
    assert.ok(st.scheduleWaiting(item));
    assert.match(fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8"), /items = items\.filter\(\(i\) => !scheduleTime\.scheduleWaiting\(i\)\);/);
    const { fireBuildSessionsPerItem } = loadIndex().__test;
    const sent = [];
    const out = await fireBuildSessionsPerItem({
      items: [item, { id: "b", title: "Build", desc: "d", type: "bug" }], fireUrl: "https://api.anthropic.com/x", token: "t", projectId: "p", projectName: "P", prefix: "", suffix: "\nACCESS",
      skillsForItem: () => [{ slug: "ph-designer", reason: "r" }], spacingMs: 0,
      fetchImpl: async (u, o) => { sent.push(JSON.parse(o.body).text); return { ok: true, status: 200, json: async () => ({ claude_code_session_id: "s", claude_code_session_url: "u" }), text: async () => "{}" }; },
    });
    const run = sent.find((t) => t.includes(id)), build = sent.find((t) => t.includes("ticket b"));
    assert.match(run, /^=== WEEKLY VISIBILITY RUN ===/);
    assert.match(run, /ACCESS$/);
    assert.ok(run.includes(out[0].buildAttemptId));
    assert.ok(out[0].startedAt instanceof Date && run.includes(`runDate "${st.toSydneyInputValue(out[0].startedAt.getTime()).slice(0, 10)}"`));
    assert.doesNotMatch(run, /SKILLS BOUND|Before setting patchReady|ADVISOR/);
    assert.match(build, /SKILLS BOUND/);
  });
  await test("the fire's first start is written on the card with the fire", () => {
    const src = fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8");
    assert.match(src, /set\(\{ lastFire, .*weeklyVisibility\.firstStart\(item, f\).*\{ merge: true \}\)/);
  });
  await test("the other AI engines: counted on their own, one reason each, and never a missed week or a required question", async () => {
    const id = await firstRun();
    row("2026-12-22", "web-search", "retail-media-01"); row("2026-12-22", "google-ai-overview", "retail-media-01");
    row("2026-12-22", "chatgpt", "retail-media-01", { named: true }); row("2026-12-22", "chatgpt", "retail-media-12");
    patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, { ...asDates(card(id)).weeklyCheck, unreachedEngines: [{ surface: "chatgpt", reason: "It asked to sign in." }, { surface: "perplexity", reason: "api.perplexity.ai is refused by the network settings" }] }) });
    await auto.sweepWeeklyVisibility(NOW + 2 * HOUR + 1000);
    assert.strictEqual(card(id).weeklyCheck.state, "completed");
    const text = lastNote(id);
    assert.match(text, /- Retail media: .*; named 0 of 1; cited 0 of 1\./, "Google's shares, without ChatGPT's");
    assert.match(text, /- ChatGPT, 2 of 3 questions checked: Retail media named 1 of 2, cited 0 of 2\. The others: It asked to sign in\./);
    assert.match(text, /- Perplexity, not checked: api\.perplexity\.ai is refused by the network settings\./);
    assert.strictEqual(card(id).weeklyCheck.result.missedCount, 4, "only Google's two are required");
    assert.match(text, /- Copilot, not set up: no official route\./);
    assert.deepStrictEqual(w.SURFACES, ["google-web", "google-ai-overview"]);
    assert.deepStrictEqual(w.AI_ENGINES, ["chatgpt", "perplexity"]);
    const run = w.fireText({ item: { id, title: "t", weeklyCheck: {} }, projectId: "p", projectName: "P", buildAttemptId: "a", now: NOW });
    assert.match(run, /surfaces "chatgpt" and "perplexity"/);
    assert.doesNotMatch(run, /gemini/i);
    assert.match(run, /ask_visibility_engine tool only: \{runDate "\d{4}-\d\d-\d\d"/);
    assert.match(run, /This session holds no key: never look for one/);
    assert.doesNotMatch(run, /_API_KEY|Bearer|\[ -n/, "the session is told of no variable and no header");
    assert.match(run, /robot check, stop there and report it: never solve it, avoid it/);
    assert.match(run, /Copilot has no official route: do not ask it/);
    assert.match(run, /change nothing on the website, propose no question/);
    assert.match(run, /weeklyCheck\.unreachedEngines/);
  });
  await test("a run that reached only another AI engine keeps its rows, says so, and is not a completed week", async () => {
    const id = await firstRun();
    row("2026-12-22", "chatgpt", "retail-media-01", { named: true }); row("2026-12-22", "perplexity", "retail-media-01", { named: null, cited: null });
    patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, { ...asDates(card(id)).weeklyCheck, unchecked: w.SURFACES.map((surface) => ({ questionId: "retail-media-01", surface, reason: "www.google.com is refused" })) }) });
    await auto.sweepWeeklyVisibility(NOW + 2 * HOUR + 1000);
    assert.strictEqual(card(id).weeklyCheck.state, "missed");
    assert.match(card(id).weeklyCheck.missedReason, /^Google could not be checked\. www\.google\.com is refused/);
    const text = lastNote(id);
    assert.match(text, /^Nothing was checked on Google this week; what the other AI engines answered on 2026-12-22 is kept\. Google web search: 0 of 3/);
    assert.match(text, /- ChatGPT, 1 of 3 questions checked: Retail media named 1 of 1/);
    assert.match(text, /- Perplexity, 1 of 3 questions checked\. The others:/, "a row with no figure to give");
    const r = { ...w.runResult({ card: { weeklyCheck: {} }, questions: [], checks: [] }), engineAny: true, runDate: "2026-12-22" };
    assert.match(w.resultComment(r, [], [], "it stalled"), /^This week's check was missed: it stalled\. Nothing was checked on Google this week; /);
  });
  await test("a run with every Google row saved is completed even if it stalled on the other engines or ended in an error; one row short is missed", async () => {
    const error = { buildSession: { status: "error", errorMessage: "it broke.", finishedAt: new Date(NOW + 2 * HOUR) } };
    const all = w.SURFACES.flatMap((s) => QUESTIONS.map(([q]) => [s, q]));
    for (const [change, at, why] of [[error, NOW + 2 * HOUR, /although the run stopped with an error: it broke\.$/m], [{}, NOW + 26 * HOUR, /although the run started but did not finish within 24 hours\.$/m]]) {
      for (const short of [0, 1]) {
        const id = await firstRun();
        for (const [s, q] of all.slice(short)) row("2026-12-22", s, q);
        row("2026-12-22", "chatgpt", "retail-media-01", { named: true });
        patch(id, { ...fired(NOW + HOUR), ...change });
        await auto.sweepWeeklyVisibility(at);
        const c = card(id);
        assert.deepStrictEqual([c.weeklyCheck.state, c.status], short ? ["missed", "archived"] : ["completed", "published-live"]);
        if (short) { assert.match(lastNote(id), /^This week's check was missed: /); continue; }
        assert.strictEqual(c.weeklyCheck.missedReason, null);
        assert.match(lastNote(id), /^Weekly check of 2026-12-22 finished\. Google web search: 3 of 3/);
        assert.match(lastNote(id), why);
        assert.match(lastNote(id), /- ChatGPT, 1 of 3 questions checked/);
        await auto.sweepWeeklyVisibility(DAY_BEFORE);
        assert.ok(!card(upcoming()[0]).startNotice, "nothing was missed");
      }
    }
    // Every row saved never rescues a run a person archived, and other engines never stand in for Google.
    const full = { checkedAny: true, missed: [] }, archived = w.runOutcome({ status: "archived", weeklyCheck: {} }, NOW);
    assert.strictEqual(w.finalOutcome(archived, full).action, "missed");
    assert.strictEqual(w.finalOutcome({ action: "missed", reason: "r", unlessGoogle: true }, { checkedAny: false, engineAny: true, missed: [] }).action, "missed");
  });
  // ── Every day, overnight (JxluuzDsK8nwNt897Cnh) ──
  const DAILY = { ...w.DEFAULTS, unit: "day", every: 1, time: "00:30" };
  await test("daily: the same Sydney time every night, across both changes of the clocks", () => {
    const nights = (from, n) => { const out = []; let at = Date.parse(from); for (let i = 0; i < n; i++) { at = w.nextStart(DAILY, at); out.push(st.formatSydney(at)); } return out; };
    // The clocks go back at 3:00 am on Sun 4 Apr 2027 and forward at 2:00 am on Sun 3 Oct 2027.
    assert.deepStrictEqual(nights("2027-04-02T00:00:00Z", 4), ["Sat 3 Apr 2027, 12:30 am AEDT", "Sun 4 Apr 2027, 12:30 am AEDT", "Mon 5 Apr 2027, 12:30 am AEST", "Tue 6 Apr 2027, 12:30 am AEST"]);
    assert.deepStrictEqual(nights("2027-10-01T00:00:00Z", 4), ["Sat 2 Oct 2027, 12:30 am AEST", "Sun 3 Oct 2027, 12:30 am AEST", "Mon 4 Oct 2027, 12:30 am AEDT", "Tue 5 Oct 2027, 12:30 am AEDT"]);
    for (const [night, end] of [["Sun 4 Apr 2027", "2027-04-03T13:30:00Z"], ["Sun 3 Oct 2027", "2027-10-02T14:30:00Z"]]) assert.match(st.formatSydney(st.nightEnd(Date.parse(end))), new RegExp(`^${night}, 6:00 am`));
    assert.strictEqual(w.settingsFrom({ frequency: { unit: "day", time: "09:00" } }).time, "00:30", "never a daytime run every day");
    assert.strictEqual(w.settingsText(DAILY), "Every day, 12:30 am, Sydney time");
  });
  const NIGHT = Date.parse("2026-12-22T13:30:00Z"); // Wed 23 Dec 2026, 12:30 am in Sydney
  const SIX = Date.parse("2026-12-22T19:00:00Z"); // 6:00 am that day
  // The check set to every day at 11:00 am, with its first night's ticket.
  async function daily() {
    docs.clear(); seedQuestions();
    put("projects/oTcLAbnhUUO2S7NkbsuV", { name: "P" });
    put("scheduleSeries/weekly-visibility", { ...w.seriesFrom(null, NOW), frequency: { every: 1, weekday: "monday", time: "00:30", unit: "day" } });
    return auto.sweepWeeklyVisibility(NOW);
  }
  const googleRows = (day) => { for (const [q] of QUESTIONS) for (const s of ["google-web", "google-ai-overview"]) row(day, s, q); };
  await test("daily: one upcoming ticket for tonight, no catch-up run in the day; closed, the next night's comes at once", async () => {
    const id = await daily();
    assert.strictEqual(id, "weekly-visibility-2026-12-23");
    assert.strictEqual(Date.parse(card(id).scheduledBuildAt), NIGHT);
    assert.deepStrictEqual([card(id).weeklyCheck.daily, Date.parse(card(id).weeklyCheck.deadlineAt)], [true, SIX]);
    await auto.sweepScheduledBuilds(NIGHT + 60e3);
    patch(id, { ...fired(NIGHT + 120e3) });
    googleRows("2026-12-23"); row("2026-12-23", "chatgpt", "retail-media-01"); row("2026-12-23", "perplexity", "retail-media-01");
    patch(id, { buildSession: { status: "done", finishedAt: new Date(NIGHT + 3 * HOUR) }, weeklyCheck: { ...card(id).weeklyCheck, dueAt: new Date(NIGHT), deadlineAt: new Date(SIX), startedAt: new Date(NIGHT + 120e3) } });
    await auto.sweepWeeklyVisibility(NIGHT + 3 * HOUR + 60e3);
    assert.strictEqual(card(id).weeklyCheck.state, "completed");
    assert.match(lastNote(id), /^Daily check of 2026-12-23 finished\. Google web search: 3 of 3 questions checked/);
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-24"], "one a night, never two");
    assert.strictEqual(st.formatSydney(Date.parse(card("weekly-visibility-2026-12-24").scheduledBuildAt)), "Thu 24 Dec 2026, 12:30 am AEDT");
  });
  await test("daily: not started by 6:00 am is missed and never starts in working hours; one still going then is closed with what it saved", async () => {
    let id = await daily();
    // Nothing ran the scheduler all night: at 9:00 am it clears the start instead of firing it, and the sweep records the miss.
    await auto.sweepScheduledBuilds(SIX + 3 * HOUR);
    assert.ok(!card(id).rebuildRequestedAt, "no build was asked for");
    assert.match(lastNote(id), /was not reached by Wed 23 Dec 2026, 6:00 am AEDT, so this overnight run was not started/);
    await auto.sweepWeeklyVisibility(SIX + 3 * HOUR + 1000);
    assert.deepStrictEqual([card(id).weeklyCheck.state, card(id).weeklyCheck.missedReason], ["missed", "the run did not start by Wed 23 Dec 2026, 6:00 am AEDT"]);
    assert.match(lastNote(id), /^Last night's check was missed: the run did not start by/);
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-24"]);
    // Started, and silent or held by a usage limit at 6:00 am: never started again in the day.
    id = await daily();
    await auto.sweepScheduledBuilds(NIGHT + 60e3);
    patch(id, { ...fired(NIGHT + 120e3), weeklyCheck: { ...card(id).weeklyCheck, dueAt: new Date(NIGHT), deadlineAt: new Date(SIX), startedAt: new Date(NIGHT + 120e3) } });
    const item = { id, ...card(id) };
    assert.deepStrictEqual([await auto.waitsForTrain(item, {}, SIX - 1000), await auto.waitsForTrain(item, {}, SIX + 1000)], [false, true]);
    await auto.sweepWeeklyVisibility(SIX - 1000);
    assert.strictEqual(card(id).status, "backlog", "still its night");
    googleRows("2026-12-23");
    await auto.sweepWeeklyVisibility(SIX + 1000);
    assert.strictEqual(card(id).weeklyCheck.state, "completed", "Google was read in full");
    assert.match(lastNote(id), /although the run started but did not finish by Wed 23 Dec 2026, 6:00 am AEDT\./);
    // Its own fire text says when to stop.
    assert.match(w.fireText({ item, projectId: "p", projectName: "P", buildAttemptId: "a", now: NIGHT }), /This run is over at Wed 23 Dec 2026, 6:00 am AEDT\./);
    // Run now is a person's choice, at any time of the day: the usual 24 hours.
    const extra = w.ticketFor({ at: NOW, extraFor: 1, now: NOW, settings: DAILY }).fields;
    assert.strictEqual(extra.weeklyCheck.deadlineAt, undefined);
  });
  await test("weekly to daily moves the upcoming ticket to the night; back to weekly, one run a week again", async () => {
    await upcomingMonday(); // Monday 6:40 am, a day before it
    change({ frequency: { every: 1, weekday: "monday", time: "00:30", unit: "day" } });
    await auto.sweepWeeklyVisibility(DAY_BEFORE + 60e3);
    let c = card("weekly-visibility-2026-12-28");
    assert.deepStrictEqual([st.formatSydney(Date.parse(c.scheduledBuildAt)), c.weeklyCheck.daily, st.formatSydney(Date.parse(c.weeklyCheck.deadlineAt))], ["Mon 28 Dec 2026, 12:30 am AEDT", true, "Mon 28 Dec 2026, 6:00 am AEDT"]);
    change({ frequency: { every: 1, weekday: "monday", time: "06:40", unit: "week" } });
    await auto.sweepWeeklyVisibility(DAY_BEFORE + 120e3);
    c = card("weekly-visibility-2026-12-28");
    assert.deepStrictEqual([Date.parse(c.scheduledBuildAt), c.weeklyCheck.daily, c.weeklyCheck.deadlineAt], [MONDAY, false, null]);
    assert.strictEqual(upcoming().length, 1);
    assert.strictEqual(w.nextStart(w.settingsFrom(series()), MONDAY), MONDAY + 7 * DAY);
  });
  await test("the server's own record says why an engine did not answer, though the session reported nothing", async () => {
    const id = await firstRun();
    googleRows("2026-12-22"); row("2026-12-22", "perplexity", "retail-media-01");
    const text = (s) => ({ stringValue: s });
    docs.set("visibilityEngineAsks/2026-12-22_chatgpt", { engineReason: text("Not set up. Add the key in Settings → Integrations & MCP") });
    docs.set("visibilityEngineAsks/2026-12-22_perplexity", { engineReason: text(""), failed: { mapValue: { fields: { "retail-media-12": text("HTTP 503 from api.perplexity.ai"), "retail-media-01": text("answered since") } } } });
    patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, asDates(card(id)).weeklyCheck) });
    await auto.sweepWeeklyVisibility(NOW + 2 * HOUR + 1000);
    for (const k of ["chatgpt", "perplexity"]) docs.delete(`visibilityEngineAsks/2026-12-22_${k}`);
    assert.strictEqual(card(id).weeklyCheck.state, "completed");
    assert.deepStrictEqual(card(id).weeklyCheck.needsLook, [{ surface: "chatgpt", reason: "Not set up. Add the key in Settings → Integrations & MCP" }]);
    assert.match(lastNote(id), /- ChatGPT, not checked: Not set up\. Add the key in Settings → Integrations & MCP\./);
    assert.match(lastNote(id), /- Perplexity, 1 of 3 questions checked.* The others: HTTP 503 from api\.perplexity\.ai \(1 question\)\./);
  });
  await test("never silently empty: an engine with no rows makes the first such run one to look at, naming it and the exact reason", async () => {
    const id = await firstRun();
    googleRows("2026-12-22"); row("2026-12-22", "perplexity", "retail-media-01");
    // ChatGPT's website read by hand that day is not the run's reading.
    row("2026-12-22", "chatgpt", "retail-media-01", { route: "site-signed-out", model: undefined });
    patch(id, { ...fired(NOW + HOUR), ...done(NOW + 2 * HOUR, { ...asDates(card(id)).weeklyCheck, unreachedEngines: [{ surface: "chatgpt", reason: "Not set up. Add the key in Settings → Integrations & MCP" }] }) });
    await auto.sweepWeeklyVisibility(NOW + 2 * HOUR + 1000);
    assert.strictEqual(card(id).weeklyCheck.state, "completed", "a good Google run stays a completed one");
    assert.deepStrictEqual(card(id).weeklyCheck.needsLook, [{ surface: "chatgpt", reason: "Not set up. Add the key in Settings → Integrations & MCP" }]);
    const look = "ChatGPT: no rows. Not set up. Add the key in Settings → Integrations & MCP";
    assert.strictEqual(series().runs[0].look, look);
    const [r] = st.scheduleRows(w.PROJECT_ID, [], [{ id: "weekly-visibility", ...series() }], NOW + 3 * HOUR);
    assert.deepStrictEqual([r.warn, st.runShown(r.lastRun), st.RUN_STATE_TEXT[st.runShown(r.lastRun)]], [true, "look", "Needs a look"]);
    const { taskOut } = require("../functions/scheduled-tasks");
    const out = taskOut("weekly-visibility", series());
    assert.deepStrictEqual([out.needsLook, out.lastRun.state, out.lastRun.needsLook], [true, "completed", [look]]);
    // One Google surface empty is named too; with everything read there is nothing to look at.
    const q = [{ id: "a", industry: "retail-media", active: true }], checks = (...s) => s.map((surface) => ({ runDate: "2026-12-22", surface, questionId: "a", route: ["chatgpt", "perplexity"].includes(surface) ? "api" : "site-signed-out" }));
    const result = (list) => w.runResult({ card: { weeklyCheck: { startedAt: NOW, unchecked: [{ questionId: "a", surface: "google-web", reason: "Robot check." }] } }, questions: q, checks: list }).needsLook;
    assert.deepStrictEqual(result(checks("google-ai-overview", "chatgpt", "perplexity")), [{ surface: "google-web", reason: "Robot check." }]);
    assert.deepStrictEqual(result(checks("web-search", "google-ai-overview", "chatgpt", "perplexity")), [], "the older name of Google's web results counts");
    assert.deepStrictEqual(result(checks("google-web", "google-ai-overview")).map((x) => [x.surface, x.reason]), [["chatgpt", "The run gave no reason."], ["perplexity", "The run gave no reason."]], "a session that says nothing is told on as well");
  });
  await test("the routine instructions hold the section the run text names", () => {
    const md = fs.readFileSync(path.join(__dirname, "../ROUTINE_INSTRUCTIONS.md"), "utf8");
    assert.match(md, /^## The weekly visibility run/m);
  });
  console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
  process.exit(failures.length ? 1 : 0);
})();
