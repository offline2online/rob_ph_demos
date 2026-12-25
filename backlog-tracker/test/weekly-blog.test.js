// The weekly blog post (ticket lwxXgb1dPU9d3v2Yifrj): functions/weekly-blog.js, the
// automation's sweepWeeklyBlog against an in-memory Firestore, and the run's two
// session texts. The rule under test above all: nothing is published without an
// approval read before the go-live time.
// Run with:  node test/weekly-blog.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const b = require("../functions/weekly-blog");
const wv = require("../functions/weekly-visibility");
const st = require("../functions/schedule-time");
const kanbanCore = require("../functions/kanban-core");
const { unbuiltReportAction } = require("../functions/notify-routine");
const { hasIntakePlaceholder } = require("../functions/intake");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}
const MIN = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-22T22:00:00Z"); // Wed 23 Dec 2026, 9:00 am in Sydney
const MONDAY = Date.parse("2026-12-27T23:00:00Z"); // Mon 28 Dec 2026, 10:00 am AEDT
const DAY_BEFORE = MONDAY - DAY; // when a run gets its ticket
const TUESDAY = Date.parse("2026-12-28T20:00:00Z"); // Tue 29 Dec 2026, 7:00 am AEDT
const P = b.PROJECT_ID;

// ── In-memory Firestore ──
const key = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "weekly-blog-")), "sa.json");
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
const auto = require("../scripts/run-backlog-automation.js");
const put = (k, v) => docs.set(k, Object.fromEntries(Object.entries(v).map(([a, x]) => [a, auto.tv(x)])));
const card = (id) => auto.fdoc(docs.get(`backlogItems/${id}`));
const DATES = ["at", "dueAt", "startedAt", "publishAt", "approvedAt", "settledAt"];
const asDates = (c) => ({ ...c, scheduledBuildAt: c.scheduledBuildAt && new Date(c.scheduledBuildAt), weeklyCheck: { ...c.weeklyCheck, ...Object.fromEntries(DATES.filter((k) => c.weeklyCheck[k]).map((k) => [k, new Date(c.weeklyCheck[k])])) } });
const patch = (id, v) => put(`backlogItems/${id}`, { ...asDates(card(id)), ...v, weeklyCheck: { ...asDates(card(id)).weeklyCheck, ...(v.weeklyCheck || {}) } });
const series = () => auto.fdoc(docs.get("scheduleSeries/weekly-blog"));
let changes = 0;
const change = (v, at = NOW + ++changes) => Object.assign(docs.get("scheduleSeries/weekly-blog"), Object.fromEntries(Object.entries({ ...v, updatedAt: new Date(at) }).map(([k, x]) => [k, auto.tv(x)])));
const ids = () => [...docs.keys()].filter((k) => k.startsWith("backlogItems/")).map((k) => k.slice(13));
const upcoming = () => ids().filter((id) => card(id).status === "backlog" && card(id).scheduledBuildAt);
const lastNote = (id) => card(id).notes[card(id).notes.length - 1].text;
const fired = (at) => ({ scheduledBuildAt: null, lastFire: { status: "started", sessionId: "s", at: new Date(at) }, weeklyCheck: { startedAt: new Date(at) } });
const refired = (at) => ({ lastFire: { status: "started", sessionId: "s2", at: new Date(at) } });
const done = (at, weeklyCheck) => ({ buildSession: { status: "done", finishedAt: new Date(at) }, ...(weeklyCheck ? { weeklyCheck } : {}) });
const REPORT = { postId: 12001, postTitle: "What a week in retail media means for your stores", previewUrl: "https://personalisationhub.com/?p=12001&ph_preview=tok", kanbanKey: "PH-500", linkedinUrl: "https://backlog-tracker-e4ed2.web.app/#item-x", topic: "retail media" };
// The Staff Kanban approval ticket the draft session raises.
const kanban = (over = {}) => put("kanbanTasks/PH-500", { title: "Approve this week's blog post", labels: ["approval"], status: "backlog", createdAt: new Date(MONDAY + 30 * MIN), acceptanceCriteria: [{ id: "c1", text: "Blog post and LinkedIn copy approved", done: false }], ...over });
const approve = (over = {}) => kanban({ acceptanceCriteria: [{ id: "c1", text: "Blog post and LinkedIn copy approved", done: true }], ...over });
const pass = async (now) => { await auto.sweepScheduledBuilds(now); return auto.sweepWeeklyBlog(now); };
// This week's ticket, started on Monday, its draft reported and its approval ticket up.
async function drafted() {
  docs.clear();
  put(`projects/${P}`, { name: "PH Website" });
  const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
  await pass(MONDAY + MIN);
  // (The scheduler's own start request is answered by the session's first heartbeat.)
  patch(id, { ...fired(MONDAY + 2 * MIN), rebuildRequestedAt: null });
  await pass(MONDAY + 10 * MIN);
  kanban();
  patch(id, done(MONDAY + 40 * MIN, { report: REPORT }));
  await pass(MONDAY + 45 * MIN);
  return id;
}

(async () => {
  await test("the series: PH Website, Mondays 10:00 am, and a post that goes live the Tuesday after at 7:00 am", () => {
    const s = b.seriesFrom(NOW);
    assert.strictEqual(s.projectId, "ezm0maxN6hmtogaW5M2P");
    assert.strictEqual(s.kind, "blog");
    assert.deepStrictEqual(s.frequency, { every: 1, weekday: "monday", time: "10:00" });
    assert.strictEqual(st.frequencyText(s.frequency), "Mondays, 10:00 am");
    assert.strictEqual(st.nextStart(b.settingsFrom(s), NOW), MONDAY);
    assert.deepStrictEqual(b.settingsFrom({ frequency: { every: 1, weekday: "friday", time: "bad" } }), { enabled: true, paused: false, resumedAt: null, every: 1, weekday: "friday", time: "10:00" });
    const t = b.ticketFor({ at: MONDAY, taken: new Set(), now: NOW });
    assert.strictEqual(t.id, "weekly-blog-2026-12-28");
    assert.strictEqual(t.fields.title, "Weekly blog post: for 29 Dec 2026");
    assert.strictEqual(t.fields.scheduleSeriesId, "weekly-blog");
    assert.strictEqual(hasIntakePlaceholder(t.fields.desc), false, "all four sections are filled");
    assert.strictEqual(b.publishAtOf({ weeklyCheck: t.fields.weeklyCheck, scheduledBuildAt: t.fields.scheduledBuildAt }), TUESDAY);
    assert.strictEqual(b.gmt(TUESDAY), "2026-12-28T20:00:00Z");
    // Through daylight saving the post still goes live at 7:00 am Sydney.
    assert.strictEqual(st.formatSydney(b.publishAtOf({ weeklyCheck: { kind: "blog", at: new Date("2027-04-04T23:00:00Z") } })), "Tue 6 Apr 2027, 7:00 am AEST");
    // The row the Scheduled panel shows for PH Website.
    const rows = st.scheduleRows(P, [{ id: t.id, ...t.fields }], [{ id: "weekly-blog", ...s }], NOW);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].title, "Weekly blog post");
    assert.strictEqual(rows[0].often, "Mondays, 10:00 am");
    assert.strictEqual(st.nextRunText(rows[0], NOW), "Mon 28 Dec 2026, 10:00 am AEDT");
  });

  await test("it is not the visibility check: its own kind, its own text, and no report without a patch is chased", () => {
    const t = b.ticketFor({ at: MONDAY, taken: new Set(), now: NOW });
    const item = { id: t.id, ...t.fields };
    assert.strictEqual(wv.isWeekly(item), false);
    assert.strictEqual(b.isBlog(item), true);
    assert.strictEqual(b.isBlog({ weeklyCheck: { kind: "visibility" } }), false);
    assert.strictEqual(unbuiltReportAction({ ...item, buildSession: { status: "done" } }, NOW), null);
    assert.deepStrictEqual(b.firstStart(item, { sessionId: "s", startedAt: 5 }), { weeklyCheck: { startedAt: 5 } });
    assert.deepStrictEqual(b.firstStart({ ...item, weeklyCheck: { ...item.weeklyCheck, startedAt: 1 } }, { sessionId: "s", startedAt: 5 }), {}, "the publish step keeps the first start");
    assert.deepStrictEqual(b.firstStart({ weeklyCheck: { kind: "visibility" } }, { sessionId: "s", startedAt: 5 }), {});
  });

  await test("the draft step's text: news first, a draft with the 7:00 am date, one approval ticket, never published", () => {
    const t = b.ticketFor({ at: MONDAY, taken: new Set(), now: NOW });
    const text = b.fireText({ item: { id: t.id, ...t.fields }, projectId: P, projectName: "PH Website", buildAttemptId: "abc", now: MONDAY });
    assert.match(text, /^=== WEEKLY BLOG RUN ===/);
    assert.match(text, /Step: draft\./);
    assert.match(text, /The weekly blog run/);
    assert.match(text, /date_gmt 2026-12-28T20:00:00Z/);
    assert.match(text, /Tue 29 Dec 2026, 7:00 am AEDT/);
    assert.ok(text.indexOf("scan this week's news") < text.indexOf("pick the most timely topic"), "the scan comes before the topic");
    for (const want of [/retail media, digital signage, omnichannel personalisation/, /get_visibility_summary/, /\[news-shortlist\]/, /\[linkedin-copy\]/, /status "draft"/, /never status "publish" in this step/, /ONE Staff Kanban approval ticket/, /weeklyCheck\.report/, /build attempt abc/]) assert.match(text, want);
    assert.doesNotMatch(text, /patchFiles: /);
    assert.doesNotMatch(text, /ph-blog\/update-post/, "the draft step is never told how to publish");
  });

  await test("24 hours before the run the first sweep makes the series and one ticket, and a second sweep makes nothing more", async () => {
    docs.clear();
    const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
    assert.strictEqual(id, "weekly-blog-2026-12-28");
    assert.strictEqual(series().projectId, P);
    assert.strictEqual(series().nextItemId, id);
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY);
    assert.strictEqual(Date.parse(card(id).scheduledBuildAt), MONDAY);
    assert.strictEqual(card(id).projectId, P);
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE + MIN), null);
    assert.deepStrictEqual(ids(), [id]);
  });

  await test("Monday: it starts on schedule even while a release is closing, and next week's run is planned, its ticket made a day before it", async () => {
    docs.clear();
    put(`projects/${P}`, { name: "PH Website", trainLocked: true });
    const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
    await pass(MONDAY - MIN);
    assert.ok(card(id).scheduledBuildAt, "not before its time");
    await pass(MONDAY + MIN);
    assert.strictEqual(card(id).scheduledBuildAt, null);
    assert.match(lastNote(id), /^Started on schedule/);
    assert.strictEqual(Date.parse(card(id).weeklyCheck.dueAt), MONDAY);
    patch(id, fired(MONDAY + 2 * MIN));
    assert.strictEqual(await pass(MONDAY + 3 * MIN), null);
    assert.deepStrictEqual(upcoming(), []);
    assert.strictEqual(series().nextItemId, null);
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY + 7 * DAY);
    assert.strictEqual(series().runs[0].state, "running");
    // (This week's run has ended by then, without a report.)
    assert.strictEqual(await pass(DAY_BEFORE + 7 * DAY - MIN), null);
    assert.strictEqual(await pass(DAY_BEFORE + 7 * DAY), "weekly-blog-2027-01-04");
    assert.deepStrictEqual(upcoming(), ["weekly-blog-2027-01-04"]);
    assert.strictEqual(Date.parse(card("weekly-blog-2027-01-04").scheduledBuildAt), MONDAY + 7 * DAY);
  });

  await test("the draft is in: the ticket waits for approval, says so, and nothing is started", async () => {
    const id = await drafted();
    const c = card(id);
    assert.strictEqual(c.weeklyCheck.state, "awaiting-approval");
    assert.strictEqual(Date.parse(c.weeklyCheck.publishAt), TUESDAY);
    assert.strictEqual(c.status, "backlog");
    assert.match(lastNote(id), /Staff Kanban ticket PH-500/);
    assert.match(lastNote(id), /Not approved by then, it stays a draft and nothing is published/);
    assert.strictEqual(c.rebuildRequestedAt, null, "no session is asked for");
    await pass(MONDAY + 5 * HOUR);
    assert.strictEqual(card(id).weeklyCheck.state, "awaiting-approval", "an unticked approval changes nothing");
    assert.strictEqual(card(id).rebuildRequestedAt, null);
    assert.match(series().runs.find((r) => r.itemId === id).summary, /Waiting for approval before Tue 29 Dec 2026, 7:00 am AEDT/);
    // Sent to build by hand meanwhile: that session is told to do nothing, and its report changes nothing.
    const text = b.fireText({ item: { id, ...asDates(card(id)) }, projectId: P, projectName: "PH Website", buildAttemptId: "x", now: MONDAY + 6 * HOUR });
    assert.match(text, /Step: wait\./);
    assert.match(text, /Do nothing on the site/);
    assert.doesNotMatch(text, /create-post|update-post|kanban_create_task/);
    patch(id, refired(MONDAY + 6 * HOUR));
    patch(id, done(MONDAY + 6 * HOUR + MIN));
    await pass(MONDAY + 6 * HOUR + 2 * MIN);
    assert.strictEqual(card(id).weeklyCheck.state, "awaiting-approval");
  });

  await test("NOT approved by 7:00 am Tuesday: no publish step ever starts, the run ends, the post stays a draft", async () => {
    const id = await drafted();
    await pass(TUESDAY - MIN);
    assert.strictEqual(card(id).weeklyCheck.state, "awaiting-approval");
    await pass(TUESDAY);
    const c = card(id);
    assert.strictEqual(c.weeklyCheck.state, "not-approved");
    assert.strictEqual(c.status, "archived");
    assert.strictEqual(c.rebuildRequestedAt, null, "no session was asked for");
    assert.strictEqual(c.weeklyCheck.approvedAt, undefined);
    assert.ok(!c.notes.some((n) => /^Approved on Staff Kanban/.test(n.text)), "the publish step was never started");
    assert.match(lastNote(id), /was not published: it was not approved before Tue 29 Dec 2026, 7:00 am AEDT/);
    assert.match(lastNote(id), /stays a draft/);
    // A late approval publishes nothing.
    approve();
    await pass(TUESDAY + HOUR);
    assert.strictEqual(card(id).weeklyCheck.state, "not-approved");
    assert.strictEqual(card(id).rebuildRequestedAt, null);
    const run = series().runs.find((r) => r.itemId === id);
    assert.strictEqual(run.state, "missed");
    assert.match(run.reason, /not approved/);
    // Next week's ticket, made a day before its run, says so.
    assert.deepStrictEqual(upcoming(), []);
    await pass(DAY_BEFORE + 7 * DAY);
    assert.match(card("weekly-blog-2027-01-04").startNotice.text, /not approved before Tue 29 Dec 2026/);
    assert.deepStrictEqual(upcoming(), ["weekly-blog-2027-01-04"]);
  });

  await test("approved in time: the publish step is started once, and the run completes when the post is scheduled", async () => {
    const id = await drafted();
    approve();
    await pass(MONDAY + 8 * HOUR);
    let c = card(id);
    assert.strictEqual(c.weeklyCheck.state, "approved");
    assert.ok(c.rebuildRequestedAt, "the session is asked for");
    assert.match(lastNote(id), /^Approved on Staff Kanban ticket PH-500/);
    const notes = c.notes.length;
    // The draft session's old report is not taken for the publish step's.
    await pass(MONDAY + 8 * HOUR + 5 * MIN);
    assert.strictEqual(card(id).weeklyCheck.state, "approved");
    assert.strictEqual(card(id).notes.length, notes, "asked once");
    // The publish step's text.
    const text = b.fireText({ item: { id, ...asDates(card(id)) }, projectId: P, projectName: "PH Website", buildAttemptId: "def", now: MONDAY + 8 * HOUR });
    assert.match(text, /Step: publish\./);
    assert.match(text, /Staff Kanban ticket PH-500/);
    assert.match(text, /ph-blog\/update-post on post 12001 with status "publish" and date_gmt 2026-12-28T20:00:00Z/);
    assert.match(text, /only if its approval is still ticked/);
    assert.match(text, /weeklyCheck\.publish/);
    patch(id, refired(MONDAY + 8 * HOUR + 6 * MIN));
    patch(id, done(MONDAY + 8 * HOUR + 12 * MIN, { publish: { postStatus: "future", link: "https://personalisationhub.com/a-week-in-retail-media/" } }));
    await pass(MONDAY + 8 * HOUR + 15 * MIN);
    c = card(id);
    assert.strictEqual(c.weeklyCheck.state, "completed");
    assert.strictEqual(c.status, "published-live");
    assert.strictEqual(c.noDeploymentRequired, true);
    assert.match(lastNote(id), /scheduled and goes live Tue 29 Dec 2026, 7:00 am AEDT/);
    const run = series().runs.find((r) => r.itemId === id);
    assert.strictEqual(run.state, "completed");
    assert.match(run.summary, /scheduled for Tue 29 Dec 2026, 7:00 am AEDT/);
  });

  await test("approved, but the publish step found the approval withdrawn or broke: nothing published, and it is said plainly", async () => {
    for (const [report, want] of [
      [done(MONDAY + 9 * HOUR, { publish: { postStatus: "draft", reason: "the approval was no longer ticked" } }), /approved, but the post was not scheduled: the approval was no longer ticked/],
      [{ buildSession: { status: "error", errorMessage: "WordPress MCP not available", finishedAt: new Date(MONDAY + 9 * HOUR) } }, /approved, but the run stopped with an error: WordPress MCP not available/],
    ]) {
      const id = await drafted();
      approve();
      await pass(MONDAY + 8 * HOUR);
      patch(id, refired(MONDAY + 8 * HOUR + MIN));
      patch(id, report);
      await pass(MONDAY + 9 * HOUR + MIN);
      assert.strictEqual(card(id).weeklyCheck.state, "missed");
      assert.strictEqual(card(id).status, "archived");
      assert.match(card(id).weeklyCheck.missedReason, want);
    }
    // The publish session never reports: ended three hours after the go-live time.
    const id = await drafted();
    approve();
    await pass(TUESDAY - HOUR);
    await pass(TUESDAY + 2 * HOUR);
    assert.strictEqual(card(id).weeklyCheck.state, "approved");
    await pass(TUESDAY + 3 * HOUR + MIN);
    assert.match(card(id).weeklyCheck.missedReason, /did not finish/);
  });

  await test("only this run's own approval ticket counts", async () => {
    const plans = { isApprovalTicket: kanbanCore.isApprovalTicket, approvalPlan: kanbanCore.approvalPlan };
    const c = { weeklyCheck: { kind: "blog", startedAt: new Date(MONDAY) } };
    const ticked = { title: "Approve the post", labels: ["approval"], createdAt: new Date(MONDAY + HOUR), acceptanceCriteria: [{ id: "a", text: "Post approved", done: true }] };
    assert.strictEqual(b.approvalOf(c, ticked, plans).approved, true);
    assert.strictEqual(b.approvalOf(c, null, plans).approved, false);
    assert.strictEqual(b.approvalOf(c, { ...ticked, createdAt: new Date(MONDAY - DAY) }, plans).approved, false, "an older ticket, approved for another post");
    assert.strictEqual(b.approvalOf(c, { ...ticked, labels: [], title: "Some task" }, plans).approved, false, "not an approval ticket");
    assert.strictEqual(b.approvalOf(c, { ...ticked, acceptanceCriteria: [{ id: "a", text: "Post approved", done: false }] }, plans).approved, false);
    assert.strictEqual(b.approvalOf(c, { ...ticked, acceptanceCriteria: [] }, plans).approved, false, "nothing to tick is not an approval");
    // Through the sweep: a ticket made before the run started never releases it.
    const id = await drafted();
    approve({ createdAt: new Date(MONDAY - DAY) });
    await pass(MONDAY + 8 * HOUR);
    assert.strictEqual(card(id).weeklyCheck.state, "awaiting-approval");
    await pass(TUESDAY + MIN);
    assert.strictEqual(card(id).weeklyCheck.state, "not-approved");
    assert.match(card(id).weeklyCheck.missedReason, /not made by this run/);
  });

  await test("a draft run that hands back no post or no approval ticket, breaks, or never starts is missed, and nothing waits for approval", async () => {
    assert.match(b.reportProblem(null), /no WordPress draft/);
    assert.match(b.reportProblem({ postId: 5 }), /no Staff Kanban approval ticket/);
    assert.match(b.reportProblem({ postId: 5, kanbanKey: "backlogItems/x" }), /no Staff Kanban approval ticket/);
    assert.strictEqual(b.reportProblem({ postId: "5", kanbanKey: "ph-12" }), "");
    for (const [report, want] of [
      [done(MONDAY + HOUR), /reported no WordPress draft/],
      [{ buildSession: { status: "error", errorMessage: "no web search", finishedAt: new Date(MONDAY + HOUR) } }, /stopped with an error: no web search/],
    ]) {
      docs.clear();
      put(`projects/${P}`, { name: "PH Website" });
      const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
      await pass(MONDAY + MIN);
      patch(id, fired(MONDAY + 2 * MIN));
      patch(id, report);
      await pass(MONDAY + HOUR + MIN);
      assert.strictEqual(card(id).weeklyCheck.state, "missed");
      assert.match(card(id).weeklyCheck.missedReason, want);
      assert.match(lastNote(id), /Nothing was published/);
    }
    // Held (flagged) past its own go-live time: missed, never started late.
    docs.clear();
    put(`projects/${P}`, { name: "PH Website" });
    const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
    patch(id, { blocked: { reason: "waiting-on-input" } });
    await pass(MONDAY + MIN);
    await pass(TUESDAY + MIN);
    assert.strictEqual(card(id).weeklyCheck.state, "missed");
    // A usage limit is not the end of a run.
    const limited = { id: "x", status: "backlog", weeklyCheck: { kind: "blog", at: new Date(MONDAY), startedAt: new Date(MONDAY) }, lastFire: { sessionId: "s", at: new Date(MONDAY), model: "standard" }, buildSession: { status: "error", errorMessage: "usage-limit: sonnet; resets unknown", finishedAt: new Date(MONDAY + HOUR) } };
    assert.strictEqual(b.runOutcome(limited, MONDAY + 2 * HOUR), null);
  });

  await test("two missed weeks in a row: the next ticket says so", async () => {
    const c = (at, state) => ({ weeklyCheck: { kind: "blog", at, state } });
    assert.strictEqual(b.missedInARow([c(1, "missed"), c(2, "completed"), c(3, "not-approved"), c(4, "missed"), c(5, "open")]), 2);
    const t = b.ticketFor({ at: MONDAY, taken: new Set(), now: NOW, missed: { count: 2, reason: "it was not approved before Tue 29 Dec 2026, 7:00 am AEDT." } });
    assert.match(t.fields.startNotice.text, /^The last 2 weekly blog posts were not published\. Latest reason: it was not approved/);
  });

  await test("paused, resumed, moved and switched off", async () => {
    docs.clear();
    put(`projects/${P}`, { name: "PH Website" });
    const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
    // Paused: its time passes and nothing starts.
    change({ paused: true, pausedAt: new Date(DAY_BEFORE + HOUR) }, DAY_BEFORE + HOUR);
    await pass(MONDAY + HOUR);
    assert.strictEqual(Date.parse(card(id).scheduledBuildAt), MONDAY);
    assert.strictEqual(series().nextRunAt, null);
    // Resumed after its time: withdrawn until a day before next week's, not started late and not missed.
    change({ paused: false, resumedAt: new Date(MONDAY + 2 * HOUR) }, MONDAY + 2 * HOUR);
    assert.strictEqual(await pass(MONDAY + 2 * HOUR + MIN), null);
    assert.deepStrictEqual([card(id).status, card(id).weeklyCheck.state, card(id).scheduledBuildAt], ["archived", "cancelled", null]);
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY + 7 * DAY);
    assert.deepStrictEqual(series().runs, []);
    // A new day and time is followed, by the plan and then by the same ticket.
    change({ frequency: { every: 1, weekday: "friday", time: "09:00" } }, MONDAY + 3 * HOUR);
    await pass(MONDAY + 3 * HOUR + MIN);
    assert.strictEqual(st.formatSydney(Date.parse(series().nextRunAt)), "Fri 1 Jan 2027, 9:00 am AEDT");
    const friday = Date.parse(series().nextRunAt);
    assert.strictEqual(await pass(friday - DAY), id);
    assert.strictEqual(card(id).title, "Weekly blog post: for 5 Jan 2027");
    assert.strictEqual(st.formatSydney(Date.parse(card(id).scheduledBuildAt)), "Fri 1 Jan 2027, 9:00 am AEDT");
    assert.strictEqual(st.formatSydney(b.publishAtOf(asDates(card(id)))), "Tue 5 Jan 2027, 7:00 am AEDT");
    // Still within a day: the ticket is moved.
    change({ frequency: { every: 1, weekday: "friday", time: "08:00" } }, friday - DAY + HOUR);
    await pass(friday - DAY + HOUR + MIN);
    assert.strictEqual(Date.parse(card(id).scheduledBuildAt), friday - HOUR);
    assert.match(lastNote(id), /time was changed: this run now starts Fri 1 Jan 2027, 8:00 am AEDT/);
    // Switched off: the upcoming ticket is cancelled and none is made.
    change({ enabled: false }, friday - DAY + 2 * HOUR);
    assert.strictEqual(await pass(friday - DAY + 2 * HOUR + MIN), null);
    assert.strictEqual(series().nextRunAt, null);
    assert.strictEqual(card(id).weeklyCheck.state, "cancelled");
    assert.deepStrictEqual(upcoming(), []);
  });

  await test("switched off or paused after the draft went up: an approval in time still publishes", async () => {
    const id = await drafted();
    change({ paused: true, pausedAt: new Date(MONDAY + HOUR) }, MONDAY + HOUR);
    approve();
    await pass(MONDAY + 2 * HOUR);
    assert.strictEqual(card(id).weeklyCheck.state, "approved");
    assert.ok(card(id).rebuildRequestedAt);
  });

  await test("Run now makes one extra run, and none while a run is under way", async () => {
    docs.clear();
    put(`projects/${P}`, { name: "PH Website" });
    const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
    change({ runNowRequestedAt: new Date(DAY_BEFORE + HOUR) }, DAY_BEFORE + HOUR);
    await auto.sweepWeeklyBlog(DAY_BEFORE + HOUR + MIN);
    const extra = ids().find((x) => x.startsWith("weekly-blog-now-"));
    assert.ok(extra);
    assert.strictEqual(card(extra).weeklyCheck.extra, true);
    assert.match(card(extra).title, /extra run, for 29 Dec 2026/);
    assert.strictEqual(Date.parse(card(id).scheduledBuildAt), MONDAY, "the regular run keeps its time");
    change({ runNowRequestedAt: new Date(DAY_BEFORE + 2 * HOUR) }, DAY_BEFORE + 2 * HOUR);
    await auto.sweepWeeklyBlog(DAY_BEFORE + 2 * HOUR + MIN);
    assert.strictEqual(ids().filter((x) => x.startsWith("weekly-blog-now-")).length, 1, "an extra run is already waiting");
  });

  await test("a patch handed over on a blog run is not used", async () => {
    docs.clear();
    put(`projects/${P}`, { name: "PH Website" });
    const id = await auto.sweepWeeklyBlog(DAY_BEFORE);
    patch(id, { patchReady: true });
    await auto.processApplyPatch({ id, ...card(id) });
    assert.strictEqual(card(id).patchReady, false);
    assert.match(lastNote(id), /not used/);
  });

  await test("the fire picks the blog text for a blog ticket, with no skills block", async () => {
    const index = loadIndex();
    const t = b.ticketFor({ at: MONDAY, taken: new Set(), now: NOW });
    const sent = [];
    const fetchImpl = async (url, o) => { sent.push(JSON.parse(o.body).text); return { ok: true, status: 200, json: async () => ({ claude_code_session_id: "s1", claude_code_session_url: "u" }), text: async () => "{}" }; };
    const out = await index.__test.fireBuildSessionsPerItem({ items: [{ id: t.id, ...t.fields }, { id: "b", title: "Build", desc: "d", type: "bug" }], projectId: P, projectName: "PH Website", prefix: "", suffix: "\nACCESS", fireUrl: "https://api.anthropic.com/x", token: "t", fetchImpl, skillsForItem: () => [{ slug: "ph-designer", reason: "r" }], spacingMs: 0 });
    const run = sent.find((x) => x.includes(t.id)), build = sent.find((x) => x.includes("ticket b"));
    assert.match(run, /^=== WEEKLY BLOG RUN ===/);
    assert.match(run, /ACCESS$/);
    assert.ok(run.includes(out[0].buildAttemptId));
    assert.doesNotMatch(run, /SKILLS BOUND|Before setting patchReady|ADVISOR/);
    assert.match(build, /SKILLS BOUND/, "an ordinary ticket of the same click still gets the build text");
    assert.doesNotMatch(build, /WEEKLY BLOG RUN/);
  });

  // ── The ticket exists only from 24 hours before its run (xiu0ADsPwCrGYTjnLMb3) ──
  const panel = (now) => st.scheduleRows(P, ids().map((id) => ({ id, ...card(id) })), [{ id: "weekly-blog", ...series() }], now);
  const snapshot = () => JSON.stringify([...docs]);
  // The ticket as the earlier rule left it: made days early, with a person's comments and a handover.
  const HANDOVER = "The post for this run is WordPress draft 11842: use it.";
  const early = (over = {}, settings = {}) => {
    docs.clear();
    put(`projects/${P}`, { name: "PH Website" });
    const t = b.ticketFor({ at: MONDAY, taken: new Set(), now: NOW - HOUR });
    put(`backlogItems/${t.id}`, { ...t.fields, notes: [{ author: "rob", text: HANDOVER, at: "2026-12-22T21:30:00.000Z" }], ...over });
    put(`backlogItems/${t.id}/context/state`, { current: HANDOVER });
    put("scheduleSeries/weekly-blog", { ...b.seriesFrom(NOW - HOUR), nextItemId: t.id, nextRunAt: new Date(MONDAY), ...settings });
    return t.id;
  };

  await test("four days before the run there is no ticket: the series holds the time and the panel shows it; 24 hours before, exactly one is made", async () => {
    docs.clear();
    for (const at of [NOW, NOW, DAY_BEFORE - MIN]) assert.strictEqual(await auto.sweepWeeklyBlog(at), null);
    assert.deepStrictEqual(ids(), []);
    assert.strictEqual(series().nextItemId, null);
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY);
    const [row, ...more] = panel(NOW);
    assert.strictEqual(more.length, 0);
    assert.strictEqual(row.title, "Weekly blog post");
    assert.strictEqual(st.nextRunText(row, NOW), "Mon 28 Dec 2026, 10:00 am AEDT");
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE), "weekly-blog-2026-12-28");
    const after = snapshot();
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE), null);
    assert.strictEqual(snapshot(), after);
    assert.deepStrictEqual(ids(), ["weekly-blog-2026-12-28"]);
    assert.strictEqual(series().nextItemId, "weekly-blog-2026-12-28");
  });

  await test("a ticket waiting four days ahead is withdrawn, is no run and no miss, and the same ticket is back 24 hours before with its comments and context", async () => {
    const id = early();
    assert.strictEqual(await auto.sweepWeeklyBlog(NOW), null);
    const c = card(id);
    assert.deepStrictEqual([c.status, c.weeklyCheck.state, c.scheduledBuildAt], ["archived", "cancelled", null]);
    assert.ok(c.weeklyCheck.withdrawnAt);
    assert.match(lastNote(id), /^Withdrawn until 24 hours before the run \(Mon 28 Dec 2026, 10:00 am AEDT\).*not a missed week\.$/);
    assert.strictEqual(series().nextItemId, null);
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY);
    assert.deepStrictEqual(series().runs, []);
    assert.strictEqual(b.missedInARow([{ id, ...c }]), 0);
    assert.strictEqual(st.nextRunText(panel(NOW)[0], NOW), "Mon 28 Dec 2026, 10:00 am AEDT");
    const after = snapshot();
    for (const at of [NOW, NOW + MIN, DAY_BEFORE - MIN]) assert.strictEqual(await pass(at), null);
    assert.strictEqual(snapshot(), after, "nothing more is written until the run is a day away");

    assert.strictEqual(await pass(DAY_BEFORE), id);
    const back = card(id);
    assert.deepStrictEqual(ids().filter((x) => !x.includes("/")), [id], "one ticket for one run");
    assert.deepStrictEqual([back.status, back.archivedAt, back.weeklyCheck.state, back.weeklyCheck.withdrawnAt], ["backlog", null, "open", null]);
    assert.strictEqual(Date.parse(back.scheduledBuildAt), MONDAY);
    assert.strictEqual(back.notes[0].text, HANDOVER);
    assert.match(lastNote(id), /is back for its start \(Mon 28 Dec 2026, 10:00 am AEDT\)/);
    assert.ok(!back.startNotice, "no week was missed");
    assert.strictEqual(card(`${id}/context/state`).current, HANDOVER);
    assert.strictEqual(series().nextItemId, id);
    const settled = snapshot();
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE), null);
    assert.strictEqual(snapshot(), settled);
    await pass(MONDAY + MIN);
    assert.match(lastNote(id), /^Started on schedule/);
    // The session is sent to what was prepared, and told to make no second post.
    const text = b.fireText({ item: { id, ...asDates(card(id)) }, projectId: P, projectName: "PH Website", buildAttemptId: "x", now: MONDAY });
    assert.ok(text.includes(`backlogItems/${id}/context/state`));
    assert.match(text, /create no second post and no second approval ticket/);
    for (const n of back.notes) assert.ok(n.text.length <= 160, `short enough for a comment: ${n.text}`);
  });

  await test("a flagged ticket, a paused task's and one moved by hand are left alone", async () => {
    for (const [over, settings] of [
      [{ blocked: { reason: "waiting-on-input" } }, {}],
      [{}, { paused: true }],
      [{ scheduledBuildAt: new Date(MONDAY + 2 * HOUR) }, {}],
    ]) {
      const id = early(over, settings);
      const before = JSON.stringify(docs.get(`backlogItems/${id}`));
      assert.strictEqual(await auto.sweepWeeklyBlog(NOW), null);
      assert.strictEqual(JSON.stringify(docs.get(`backlogItems/${id}`)), before);
      assert.strictEqual(ids().filter((x) => !x.includes("/")).length, 1);
    }
  });

  await test("a withdrawn ticket stays away while the task is off or paused, and comes back for the next run after it", async () => {
    const id = early();
    await auto.sweepWeeklyBlog(NOW);
    change({ enabled: false }, NOW + HOUR);
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE), null);
    change({ enabled: true, paused: true }, DAY_BEFORE + HOUR);
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE + 2 * HOUR), null);
    assert.strictEqual(card(id).status, "archived");
    change({ paused: false, resumedAt: new Date(MONDAY + HOUR) }, MONDAY + HOUR);
    assert.strictEqual(await auto.sweepWeeklyBlog(MONDAY + 2 * HOUR), null);
    assert.strictEqual(await auto.sweepWeeklyBlog(DAY_BEFORE + 7 * DAY), id);
    assert.strictEqual(card(id).title, "Weekly blog post: for 5 Jan 2027");
    assert.strictEqual(Date.parse(card(id).scheduledBuildAt), MONDAY + 7 * DAY);
  });

  await test("withdrawn while another week's run was missed: it comes back saying so", async () => {
    const id = early();
    put("backlogItems/weekly-blog-2026-12-21", { projectId: P, status: "archived", weeklyCheck: { kind: "blog", state: "missed", at: new Date(MONDAY - 7 * DAY), settledAt: new Date(MONDAY - 6 * DAY), missedReason: "no web search" } });
    await auto.sweepWeeklyBlog(NOW);
    await auto.sweepWeeklyBlog(DAY_BEFORE);
    assert.match(card(id).startNotice.text, /not published\. Latest reason: no web search/);
    assert.strictEqual(card(id).notes[0].text, HANDOVER);
  });

  await test("the automation was away for the day before the run: late but in time it still runs, after the go-live time it is missed", async () => {
    docs.clear();
    put(`projects/${P}`, { name: "PH Website" });
    await auto.sweepWeeklyBlog(NOW);
    const planned = [...docs].map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]);
    const id = await auto.sweepWeeklyBlog(MONDAY + 3 * HOUR);
    assert.strictEqual(id, "weekly-blog-2026-12-28");
    await auto.sweepScheduledBuilds(MONDAY + 3 * HOUR);
    assert.match(lastNote(id), /^Started/);
    docs.clear();
    for (const [k, v] of planned) docs.set(k, v);
    assert.strictEqual(await auto.sweepWeeklyBlog(TUESDAY + HOUR), id);
    assert.strictEqual(card(id).weeklyCheck.state, "missed");
    await auto.sweepScheduledBuilds(TUESDAY + HOUR);
    assert.ok(!card(id).rebuildRequestedAt, "no draft is started that nobody could approve in time");
    assert.strictEqual(series().runs[0].state, "missed");
    assert.strictEqual(Date.parse(series().nextRunAt), MONDAY + 7 * DAY);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log(failures.map((f) => `  - ${f}`).join("\n")); process.exit(1);
  }
})();
