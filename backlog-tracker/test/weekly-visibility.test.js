// The weekly search and AI visibility check (ticket mtJeb2vTSrLvt3oFeniY):
// functions/weekly-visibility.js, the automation's sweepWeeklyVisibility against an
// in-memory Firestore, the run's fire text and the schedule tool.
// Run with:  node test/weekly-visibility.test.js
"use strict";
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
const ids = () => [...docs.keys()].filter((k) => k.startsWith("backlogItems/")).map((k) => k.slice(13));
const upcoming = () => ids().filter((id) => card(id).status === "backlog");
const lastNote = (id) => card(id).notes[card(id).notes.length - 1].text;
const QUESTIONS = [["retail-media-01", "retail-media"], ["retail-media-12", "retail-media"], ["retail-digital-signage-01", "retail-digital-signage"]];
function seedQuestions() {
  for (const [id, industry] of QUESTIONS) put(`visibilityQuestions/${id}`, { industry, text: id, active: true });
  put("visibilityQuestions/grocery-01", { industry: "grocery", text: "old", active: false });
}
const row = (runDate, surface, questionId, over = {}) => put(`visibilityChecks/${runDate}_${surface}_${questionId}`, { runDate, surface, questionId, industry: QUESTIONS.find((q) => q[0] === questionId)[1], siteRank: surface === "web-search" ? "none" : null, named: surface === "web-search" ? null : false, cited: surface === "web-search" ? null : false, ...over });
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
    assert.deepStrictEqual(w.settingsFrom({ weekday: "friday", time: "9:00", enabled: false }), { enabled: false, weekday: "friday", time: "06:40" });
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
    assert.match(card(id).title, /^Weekly search and AI visibility check: catch-up, 22 Dec 2026$/);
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
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"]);
    assert.strictEqual(Date.parse(card("weekly-visibility-2026-12-28").scheduledBuildAt), MONDAY);
    assert.strictEqual(card("weekly-visibility-2026-12-28").startNotice, undefined);
    // The completion step again: still one.
    await auto.sweepWeeklyVisibility(NOW + 3 * HOUR);
    assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"]);
    assert.strictEqual(ids().length, 2);
    // Next Monday's finished run archives this one and makes the week after.
    row("2026-12-28", "web-search", "retail-media-01");
    const next = "weekly-visibility-2026-12-28";
    patch(next, { ...fired(MONDAY), ...done(MONDAY + HOUR, { ...asDates(card(next)).weeklyCheck }) });
    await auto.sweepWeeklyVisibility(MONDAY + HOUR + 1000);
    assert.strictEqual(card(id).status, "archived");
    assert.strictEqual(card(next).status, "published-live");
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
      const n = { id: "n", ...card("weekly-visibility-2026-12-28") };
      assert.match(n.startNotice.text, /weekly visibility check was missed\. Latest reason: nothing could be checked/);
      assert.match(cardState(n, { id: "p" }, NOW + 3 * HOUR).line || JSON.stringify(cardState(n, { id: "p" }, NOW + 3 * HOUR)), /Last weekly check was missed/);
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
      assert.deepStrictEqual(upcoming(), ["weekly-visibility-2026-12-28"], String(why));
      assert.match(card("weekly-visibility-2026-12-28").startNotice.text, why);
      await auto.sweepWeeklyVisibility(at + 60e3);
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
  await test("changing the setting moves the upcoming ticket; switching it off cancels it; on again makes one", async () => {
    const id = await firstRun();
    patch(id, { status: "archived" });
    await auto.sweepWeeklyVisibility(NOW);
    const up = "weekly-visibility-2026-12-28";
    put("consoleConfig/weeklyVisibility", { weekday: "wednesday", time: "07:15" });
    await auto.sweepWeeklyVisibility(NOW + 60e3);
    assert.strictEqual(st.formatSydney(Date.parse(card(up).scheduledBuildAt)), "Wed 23 Dec 2026, 7:15 am AEDT");
    assert.match(card(up).title, /23 Dec 2026$/);
    put("consoleConfig/weeklyVisibility", { enabled: false });
    await auto.sweepWeeklyVisibility(NOW + 120e3);
    assert.deepStrictEqual(upcoming(), []);
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 180e3), null);
    put("consoleConfig/weeklyVisibility", { enabled: true });
    assert.strictEqual(await auto.sweepWeeklyVisibility(NOW + 240e3), "weekly-visibility-2026-12-28-2");
    assert.strictEqual(Date.parse(card("weekly-visibility-2026-12-28-2").scheduledBuildAt), MONDAY);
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
    assert.ok(w.heldForItsTime(item, NOW));
    assert.ok(!w.heldForItsTime(item, NOW + DAY));
    assert.ok(!w.heldForItsTime({ scheduledBuildAt: NOW + DAY }, NOW));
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
  await test("the routine instructions hold the section the run text names", () => {
    const md = fs.readFileSync(path.join(__dirname, "../ROUTINE_INSTRUCTIONS.md"), "utf8");
    assert.match(md, /^## The weekly visibility run/m);
  });
  console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
  process.exit(failures.length ? 1 : 0);
})();
