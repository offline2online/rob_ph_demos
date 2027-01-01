// "Answer Engine fixes: week of <date>" (ticket VKGPBGfTuJgegLosCpiE): functions/answer-engine-fixes.js,
// the automation's sweep against an in-memory Firestore, the brief from the stored rows, the weekly
// check's closing comment, and a check recorded by hand and closed with Run now.
// Run with:  node test/answer-engine-fixes.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const fx = require("../functions/answer-engine-fixes");
const w = require("../functions/weekly-visibility");
const st = require("../functions/schedule-time");
const core = require("../functions/visibility-core");
const bank = require("../functions/site-questions-core");
const { hasIntakePlaceholder, applyIntake } = require("../functions/intake");
const { isVideoWork } = require("../functions/build-preflight");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}
const MIN = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const EIGHT = Date.parse("2026-12-27T21:00:00Z"); // Mon 28 Dec 2026, 8:00 am in Sydney
const NINE = EIGHT + HOUR;

// ── In-memory Firestore (as weekly-visibility.test.js) ──
const key = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fixes-")), "sa.json");
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: key }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;
const ROOT = "projects/backlog-tracker-e4ed2/databases/(default)/documents/";
const docs = new Map(); // "collection/id" -> fields
let failCreate = "";
const get = (fields, p) => p.split(".").reduce((v, k) => (v && (v.mapValue ? v.mapValue.fields[k] : v[k])), fields);
const setPath = (fields, p, v) => {
  const keys = p.split(".");
  let at = fields;
  for (const k of keys.slice(0, -1)) at = (at[k] = at[k] && at[k].mapValue ? at[k] : { mapValue: { fields: {} } }).mapValue.fields;
  at[keys[keys.length - 1]] = v;
};
const matches = (where, d) => {
  if (!where) return true;
  if (where.compositeFilter) return where.compositeFilter.filters.every((x) => matches(x, d));
  if (where.unaryFilter) { const v = get(d, where.unaryFilter.field.fieldPath); return !!v && !("nullValue" in v); }
  const f = where.fieldFilter, v = get(d, f.field.fieldPath);
  if (!v) return false;
  if (f.op === "EQUAL") return JSON.stringify(v) === JSON.stringify(f.value);
  if (f.op === "GREATER_THAN") return v.stringValue > f.value.stringValue;
  if (f.op === "LESS_THAN") return v.stringValue < f.value.stringValue;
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
    if (failCreate && k.includes(failCreate)) return reply(500, { error: "down" });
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
const SERIES = "scheduleSeries/answer-engine-fixes";
const series = () => auto.fdoc(docs.get(SERIES));
const tickets = () => [...docs.keys()].filter((k) => k.startsWith("backlogItems/answer-engine-fixes-")).map((k) => k.slice(13));
const lastNote = (id) => card(id).notes[card(id).notes.length - 1].text;
const WEB = fx.PROJECT_ID;

const SLUGS = core.VIS_FOCUS_GROUPS;
const qid = (slug, n) => `${slug}-0${n}`;
function seedAll() {
  docs.clear(); failCreate = "";
  put(`projects/${WEB}`, { name: "PH Website" });
  for (const slug of SLUGS) for (let n = 1; n <= 5; n++) put(`visibilityQuestions/${qid(slug, n)}`, { industry: slug, text: `${slug} question ${n}`, active: true, order: n });
}
const LEAD = { "retail-media": "Broadsign", "omnichannel-personalisation": "Emarsys", "retail-digital-signage": "Engagis", "virtual-queue-appointments": "Qminder" };
const slugOf = (id) => SLUGS.find((s) => id.startsWith(`${s}-`));
const row = (runDate, surface, id, over = {}, at = EIGHT - HOUR) => put(`visibilityChecks/${runDate}_${surface}_${id}`, { runDate, surface, questionId: id, industry: slugOf(id), question: id, siteRank: null, named: null, cited: null, otherVendors: [], citedSources: [], notes: "", recordedAt: new Date(at), ...over });
// One whole check: per group, question 1 not ranked and unseen, 2 ranks 7, 3 cited not named, 4 and 5 lose to the leader.
function record(runDate, at = EIGHT - HOUR) {
  for (const slug of SLUGS) {
    const ai = (n, otherVendors, more = {}) => row(runDate, "google-ai-overview", qid(slug, n), { named: false, cited: false, otherVendors, ...more }, at);
    ai(1, []); ai(2, []); ai(3, [], { cited: true, citedSources: ["personalisationhub.com"] });
    ai(4, ["Acme Screens", LEAD[slug]], { citedSources: ["acme.example"] }); ai(5, [LEAD[slug], "Zed", "Criteo"]);
    for (let n = 1; n <= 5; n++) row(runDate, "web-search", qid(slug, n), { siteRank: n === 2 ? 7 : "none" }, at);
  }
}
// A regular run due at `at`, its session done.
const weeklyCard = (id, at, over = {}) => put(`backlogItems/${id}`, {
  projectId: w.PROJECT_ID, title: "Weekly check", desc: "d", status: "backlog", scheduleSeriesId: w.SERIES_ID, notes: [], scheduledBuildAt: null,
  weeklyCheck: { kind: "visibility", state: "open", catchUp: false, at: new Date(at), startedAt: new Date(at), ...over }, lastFire: { status: "started", sessionId: "s", at: new Date(at) },
  buildSession: { status: "done", finishedAt: new Date(at + 10 * MIN) },
});
const RUN = "2026-12-28", TICKET = "answer-engine-fixes-2026-12-28";
// The first pass makes the two series; then a check that finished at `at`.
async function closed(at = EIGHT, over = {}) {
  seedAll();
  weeklyCard("before", at - 7 * DAY, { state: "completed", settledAt: new Date(at - 7 * DAY) });
  await auto.sweepWeeklyVisibility(at - DAY);
  record(RUN, at - 30 * MIN);
  weeklyCard("chk", at - HOUR, over);
  await auto.sweepWeeklyVisibility(at);
}
let changes = 0;
const change = (v, at = EIGHT + ++changes) => edit(SERIES, { ...v, updatedAt: new Date(at) });

(async () => {
  await test("a check that closed with results leaves one PH Website ticket for 9:00 am Sydney time, an ordinary build ticket in the Scheduled panel", async () => {
    await closed();
    assert.strictEqual(card("chk").weeklyCheck.state, "completed");
    assert.deepStrictEqual(tickets(), [TICKET], "none for the check that closed before the series existed");
    const c = card(TICKET);
    assert.deepStrictEqual([c.title, c.projectId, c.status, c.category, c.scheduleSeriesId, c.weeklyCheck], ["Answer Engine fixes: week of 28 Dec 2026", WEB, "backlog", "PH Website", "answer-engine-fixes", undefined]);
    assert.strictEqual(Date.parse(c.scheduledBuildAt), NINE);
    const rows = st.scheduleRows(WEB, [{ id: TICKET, ...c }], [{ id: "answer-engine-fixes", ...series() }], EIGHT);
    assert.deepStrictEqual([rows.length, rows[0].title, rows[0].often, rows[0].itemId, st.nextRunText(rows[0], EIGHT)], [1, "Answer Engine fixes", "Mondays, 9:00 am", TICKET, "Mon 28 Dec 2026, 9:00 am AEDT"]);
    assert.strictEqual(st.scheduleRows(w.PROJECT_ID, [], [{ id: "answer-engine-fixes", ...series() }]).length, 0, "not in the console's own project");
    // Again and again: still one.
    await auto.sweepWeeklyVisibility(EIGHT + 2 * MIN); await auto.sweepWeeklyVisibility(EIGHT + 4 * MIN);
    assert.deepStrictEqual(tickets(), [TICKET]);
    // It starts at its time as a build, and the panel shows next week's.
    await auto.sweepScheduledBuilds(NINE + MIN);
    assert.ok(card(TICKET).rebuildRequestedAt, "a build was asked for");
    assert.strictEqual(card(TICKET).scheduledBuildAt, null);
    await auto.sweepWeeklyVisibility(NINE + 2 * MIN);
    const [after] = st.scheduleRows(WEB, [{ id: TICKET, ...card(TICKET) }], [{ id: "answer-engine-fixes", ...series() }], NINE + 2 * MIN);
    assert.deepStrictEqual([after.running, after.nextAt, st.nextRunText(after)], [true, NINE + 7 * DAY, "Mon 4 Jan 2027, 9:00 am AEDT"]);
  });
  await test("the ticket is complete at intake, is not video work, and carries its questions as targets", async () => {
    await closed();
    const c = card(TICKET);
    assert.strictEqual(hasIntakePlaceholder(c.desc), false);
    assert.deepStrictEqual([applyIntake(c.desc).blocked, applyIntake(c.desc).pending], [null, []]);
    assert.ok(!isVideoWork(c));
    assert.deepStrictEqual(c.targetQuestionIds, SLUGS.flatMap((s) => [qid(s, 4), qid(s, 5), qid(s, 3)]), "two that name the leader, then the one cited and not named");
    assert.deepStrictEqual(core.workTargets(core.workFromItems([{ id: TICKET, ...c }])[0]), c.targetQuestionIds);
  });
  await test("the brief: three questions per group in the ticket's order, with vendors in order, sources, rank and owner page", async () => {
    seedAll();
    record(RUN);
    put("siteQuestions/q-a", { question: "What wins question 4?", answer: "A.", ownerPath: "/four/", status: "published", source: { kind: "visibility", ref: "retail-media-04" }, sources: [] });
    put("siteQuestions/q-b", { question: "retail-media question 5", answer: "A.", ownerPath: "/five/", status: "proposed", source: { kind: "search-query", ref: "x" }, sources: [] });
    put("siteQuestions/q-c", { question: "retail-media question 3", answer: "A.", ownerPath: "/gone/", status: "retired", source: { kind: "visibility", ref: "retail-media-03" }, sources: [] });
    row(RUN, "google-ai-overview", "retail-media-05", { named: true, cited: true, otherVendors: ["Broadsign"] });
    weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    const d = card(TICKET).desc;
    assert.strictEqual((d.match(/^\d\. .* \([a-z-]+-0\d\)/gm) || []).length, 12);
    const part = d.slice(d.indexOf("### Retail media"), d.indexOf("### Omni"));
    assert.deepStrictEqual([...part.matchAll(/\((retail-media-0\d)\)/g)].map((m) => m[1]), ["retail-media-04", "retail-media-03", "retail-media-02"], "leader named, then cited not named, then ranked 4 to 10");
    assert.match(part, /names, in this order: Acme Screens, Broadsign\. Personalisation Hub: not named, not cited\./);
    assert.match(part, /Sources it used: acme\.example/);
    assert.match(part, /rank on Google: #7/);
    assert.match(part, /Owner page: \/four\//);
    assert.strictEqual((part.match(/no page answers this/g) || []).length, 2, "a retired answer owns nothing");
    assert.match(d, /Broadsign 40%, Personalisation Hub 20% over one check: 20 pts behind\. No question answered in both the last 7 days and the 7 days before, so nothing to compare\./);
    assert.match(d.slice(d.indexOf("### Omni")), /\(omnichannel-personalisation-05\)/);
    const q = core.normaliseQuestion("retail-media-05", { text: "retail-media question 5" });
    assert.deepStrictEqual(fx.ownerPages([bank.normaliseEntry("q-b", auto.fdoc(docs.get("siteQuestions/q-b")))])(q), { path: "/five/", status: "proposed" }, "the same question, by its wording");
  });
  await test("the brief sends a question naming a competitor to that competitor's comparison page (q7L6Cy5Gm5tngSw6Ri1B)", () => {
    const text = "Fusion Signage alternatives", q = core.normaliseQuestion("retail-media-30", { industry: "retail-media", text, active: true, order: 1 });
    const checks = [core.normaliseCheck("c", { runDate: RUN, surface: "google-ai-overview", questionId: q.id, industry: "retail-media", question: text, named: false, cited: false, otherVendors: ["Fusion Signage"], citedSources: [] })];
    const owned = (ownerPath) => [bank.normaliseEntry("q-f", { question: text, answer: "A.", ownerPath, status: "published", source: { kind: "visibility", ref: q.id }, sources: [] })];
    const at = (entries) => fx.ticketFor({ runDate: RUN, time: "09:00", questions: [q], checks, entries, work: [], now: EIGHT }).fields.desc;
    for (const entries of [[], owned("/digital-signage/")]) assert.match(at(entries), /Owner page: \/fusion-signage-alternative\/ \(the comparison page of the competitor it names\)/);
    assert.match(at(owned("/best-digital-signage-software-for-retail/")), /Owner page: \/best-digital-signage-software-for-retail\/\n/, "a guide that compares several may own it");
    assert.match(at([]), /never on a feature or industry page/);
  });
  await test("the brief fits the board's limit with long answers, and keeps every question", () => {
    const questions = SLUGS.flatMap((s) => [1, 2, 3].map((n) => core.normaliseQuestion(qid(s, n), { industry: s, text: "x".repeat(300), active: true, order: n })));
    const checks = questions.map((q) => core.normaliseCheck("c", { runDate: RUN, surface: "google-ai-overview", questionId: q.id, industry: q.industry, named: false, cited: false, otherVendors: Array.from({ length: 30 }, (_, i) => `Vendor ${i} ${"y".repeat(40)}`), citedSources: Array.from({ length: 30 }, (_, i) => `${"z".repeat(30)}${i}.example`) }));
    const t = fx.ticketFor({ runDate: RUN, time: "09:00", questions, checks, entries: [], work: [], now: EIGHT });
    assert.ok(t.fields.desc.length <= 10000, String(t.fields.desc.length));
    assert.strictEqual(t.targets.length, 12);
    for (const id of t.targets) assert.ok(t.fields.desc.includes(`(${id})`), `${id} is in the brief`);
    assert.strictEqual(fx.ticketFor({ runDate: RUN, time: "09:00", questions, checks: [], entries: [], work: [], now: EIGHT }), null, "nothing to fix, no ticket");
  });
  await test("a question whose fix changed nothing in 14 days is left out; one with a fix on its way comes last and names it", () => {
    const q = [1, 2, 3, 4, 5].map((n) => core.normaliseQuestion(qid("retail-media", n), { industry: "retail-media", text: `q${n}`, active: true, order: n }));
    const checks = ["2026-12-14", "2026-12-21", "2026-12-24", RUN].flatMap((d) => q.map((x) => core.normaliseCheck("c", { runDate: d, surface: "google-ai-overview", questionId: x.id, industry: "retail-media", named: false, cited: false, otherVendors: ["Broadsign"] })));
    const work = core.workFromItems([
      { id: "old", title: "SEO: old", status: "published-live", mergedAt: "2026-12-14T00:00:00Z", targetQuestionIds: ["retail-media-01"] },
      { id: "now", title: "SEO: now", status: "ready-for-testing", targetQuestionIds: ["retail-media-02"] },
    ]);
    const b = fx.briefQuestions({ questions: q, checks, entries: [], work });
    assert.deepStrictEqual(b.groups[0].questions.map((x) => x.id), ["retail-media-03", "retail-media-04", "retail-media-05"]);
    assert.deepStrictEqual(b.leftOut, ["retail-media-01"]);
    const t = fx.ticketFor({ runDate: RUN, time: "09:00", questions: q.slice(0, 4), checks, entries: [], work, now: EIGHT });
    assert.deepStrictEqual(t.targets, ["retail-media-03", "retail-media-04", "retail-media-02"], "it fills the three");
    assert.doesNotMatch(t.fields.desc, /retail-media-01/);
    assert.match(t.fields.desc, /already on its way: "SEO: now" \(Ready for Testing\)/);
    assert.match(t.fields.desc, /Left out: 1 question whose fixes changed nothing in 14 days/);
  });
  // ── Week after week: each fixes ticket goes live, the next check is recorded and closed by the real sweep ──
  // Twelve questions (or `size`), all behind the leader the same way. liveAfter: days from a check until its ticket is live.
  // look: called after each check with its number (0 for the first), date, the ticket it left (or null) and results.
  async function weeks({ count, liveAfter, look, answer = () => ({}), before = () => {}, size = 12 }) {
    docs.clear(); failCreate = "";
    put(`projects/${WEB}`, { name: "PH Website" });
    const all = Array.from({ length: size }, (_, i) => `retail-media-${String(i + 1).padStart(2, "0")}`);
    all.forEach((id, i) => put(`visibilityQuestions/${id}`, { industry: "retail-media", text: `Question ${id}`, active: true, order: i + 1 }));
    await auto.sweepWeeklyVisibility(EIGHT - 6 * DAY);
    const briefs = [];
    for (let n = 0; n < count; n++) {
      const start = EIGHT + n * 7 * DAY - HOUR, close = EIGHT + n * 7 * DAY, date = st.sydneyDay(close);
      // The next check's ticket is made a day before its start, not when the last one closed (s6Z6U1Z7eiLydXhyDKK0).
      if (n) await auto.sweepWeeklyVisibility(start - 12 * HOUR);
      await before(n, start);
      const [k] = [...docs.keys()].filter((x) => x.startsWith("backlogItems/weekly-visibility-") && auto.fdoc(docs.get(x)).weeklyCheck.state === "open");
      const c = auto.fdoc(docs.get(k));
      edit(k, { scheduledBuildAt: null, weeklyCheck: { ...c.weeklyCheck, at: new Date(start), startedAt: new Date(start) }, lastFire: { status: "started", sessionId: "s", at: new Date(start) }, buildSession: { status: "done", finishedAt: new Date(close - 5 * MIN) } });
      for (const id of all) {
        row(date, "google-ai-overview", id, { named: false, cited: false, otherVendors: ["Broadsign"], ...answer(id, n) }, close - 30 * MIN);
        row(date, "web-search", id, { siteRank: "none" }, close - 30 * MIN);
      }
      await auto.sweepWeeklyVisibility(close);
      assert.strictEqual(auto.fdoc(docs.get(k)).weeklyCheck.state, "completed", `check ${n}`);
      const made = docs.has(`backlogItems/answer-engine-fixes-${date}`) ? card(`answer-engine-fixes-${date}`) : null;
      briefs.push(made ? made.targetQuestionIds : []);
      const results = [...lastNote(k.slice(13)).matchAll(/^- (retail-media-\d\d) \(.*?\), live [^:]*: ([^.]*)\./gm)].map((m) => [m[1], m[2]]);
      await look(n, { date, made, results: new Map(results), note: lastNote(k.slice(13)), briefs });
      if (made) {
        await auto.sweepScheduledBuilds(close + HOUR + MIN);
        const live = new Date(close + liveAfter * DAY);
        edit(`backlogItems/answer-engine-fixes-${date}`, { status: "published-live", mergedAt: live, statusEnteredAt: live });
        await auto.sweepWeeklyVisibility(+live + MIN);
      }
    }
    return briefs;
  }
  for (const liveAfter of [1, 3, 6]) await test(`week after week, each ticket live ${liveAfter} day${liveAfter === 1 ? "" : "s"} after its check and nothing moving: marked after 14 unchanged days, never in the next brief, and no brief repeats`, async () => {
    const briefs = await weeks({ count: 6, liveAfter, look: (n, { made, results, briefs: b }) => {
      if (n > 0) {
        const waiting = b.slice(Math.max(0, n - 2), n).flat();
        assert.ok(waiting.every((id) => !b[n].includes(id)), `check ${n}: a live fix waits for its 14 days`);
        for (const id of waiting) assert.strictEqual(results.get(id), "Waiting for 14 days of checks", `check ${n}`);
      }
      if (n > 2) for (const id of b.slice(0, n - 2).flat()) {
        assert.strictEqual(results.get(id), "Needs another approach", `check ${n}: ${id}`);
        assert.ok(!b[n].includes(id), `check ${n}: ${id} is not asked for again`);
      }
      if (made && n === 1) assert.match(made.desc, /Not asked for yet: 3 questions whose fix is live and waits for its 14 days of checks\./);
      if (made && n === 3) assert.match(made.desc, /Left out: 3 questions whose fixes changed nothing in 14 days\./);
    } });
    assert.deepStrictEqual(briefs.map((b) => b.length), [3, 3, 3, 3, 0, 0], "the next questions by gap each week, and no ticket once every question had its fix");
    assert.strictEqual(new Set(briefs.flat()).size, 12);
  });
  await test("week after week: a weekly ticket on a question already waiting or marked never starts its count again", async () => {
    // The question is put back on every weekly ticket by hand.
    const one = "retail-media-01", seen = [];
    await weeks({ count: 5, liveAfter: 1, look: (n, { date, made, results, note }) => {
      seen.push(results.get(one) || "");
      if (made && !made.targetQuestionIds.includes(one)) edit(`backlogItems/answer-engine-fixes-${date}`, { targetQuestionIds: [one, ...made.targetQuestionIds] });
      if (n === 3) assert.match(note, /- retail-media-01 \(.*\), live 29 Dec 2026 \(fixed again 5 Jan 2027, 12 Jan 2027\): Needs another approach\. Before: [^.]*\. After \(4 Jan 2027\)/);
    } });
    assert.deepStrictEqual(seen, ["", "Waiting for 14 days of checks", "Waiting for 14 days of checks", "Needs another approach", "Needs another approach"]);
  });
  await test("week after week, the way out of needs another approach: a check that moved, or another kind of fix going live, each with a new count", async () => {
    const [moved, other] = ["retail-media-01", "retail-media-02"], seen = [];
    const briefs = await weeks({
      count: 8, liveAfter: 1,
      // From the fifth check on, the answer to the first question names another vendor first.
      answer: (id, n) => (id === moved && n >= 4 ? { otherVendors: ["Kevel", "Broadsign"] } : {}),
      // A person's own fix for the second goes live the day after the fourth check, when it was marked.
      before: (n, start) => { if (n === 4) put("backlogItems/person", { projectId: WEB, title: "Rebuild the comparison page", desc: `Aimed at: Broadsign · ${other}`, status: "published-live", mergedAt: new Date(start - 6 * DAY) }); },
      look: (n, { results }) => seen.push([results.get(moved) || "", results.get(other) || ""]),
    });
    const W = "Waiting for 14 days of checks", A = "Needs another approach";
    assert.deepStrictEqual(seen, [["", ""], [W, W], [W, W], [A, A], ["Leader changed", W], [W, W], [W, A], [A, A]]);
    assert.ok(briefs[0].includes(moved) && briefs[0].includes(other));
    assert.deepStrictEqual(briefs.map((b, n) => (b.includes(moved) ? n : -1)).filter((n) => n >= 0), [0, 4], "back in the brief once it moved, and out again while its new fix waits");
    assert.deepStrictEqual(briefs.map((b, n) => (b.includes(other) ? n : -1)).filter((n) => n >= 0), [0], "its new fix waited for its 14 days, then it was marked again");
  });
  // One letter per question and one word per weekly check: L names the leader and not Personalisation Hub, P
  // names Personalisation Hub, H is not shown. What Needs attention and the comment say after each check.
  const ANSWERS = { L: {}, P: { named: true, otherVendors: [] }, H: { state: "not-shown", named: null, cited: null, otherVendors: [] } };
  async function gapsAfter(words) {
    const out = [];
    await weeks({ count: words.length, size: words[0].length, liveAfter: 1, answer: (id, n) => ANSWERS[words[n][Number(id.slice(-2)) - 1]], look: (n, { note }) => {
      const { groups } = auto.fdoc(docs.get("scheduleSeries/weekly-visibility")).gapAlerts;
      assert.strictEqual(/The gap widened/.test(note), groups.length === 1, `check ${n}: the comment and Needs attention agree`);
      out.push(groups.length ? [groups[0].line, note] : null);
    } });
    return out;
  }
  for (const [name, words, widened] of [
    ["one loss, then unchanged weeks", ["LLPPPP", "LLLPPP", "LLLPPP", "LLLPPP", "LLLPPP", "LLLPPP"], [1]],
    ["an answer not shown, then back unchanged", ["LLLLP", "LLLHP", "LLLLP"], []],
    ["a gain after a loss", ["PPPPL", "LLLLP", "LLLPP"], [1]],
    ["the oldest check leaving the 28 days in a week of a gain", ["PPPPPP", "LLLLPP", "LLLPPP", "LLLPPP", "LLPPPP"], [1]],
  ]) await test(`the gap, week after week: ${name}`, async () => {
    const got = await gapsAfter(words);
    assert.deepStrictEqual(got.map((x, n) => (x ? n : -1)).filter((n) => n >= 0), widened);
    for (const x of got.filter(Boolean)) { assert.match(x[0], /in the last 7 days, .* in the 7 days before \(\d questions answered in both\)\. Questions lost: retail-media-0/); assert.ok(x[1].includes(x[0].split(". Questions")[0]), "the same two figures in the comment"); }
  });
  await test("page 2 is not close to the top, and another engine's answers are not in the brief", () => {
    const q = [1, 2].map((n) => core.normaliseQuestion(qid("retail-media", n), { industry: "retail-media", text: `q${n}`, active: true, order: n }));
    const c = (surface, n, over) => core.normaliseCheck("c", { runDate: RUN, surface, questionId: qid("retail-media", n), industry: "retail-media", ...over });
    const checks = [c("web-search", 1, { siteRank: 12 }), c("web-search", 2, { siteRank: 10 }), c("chatgpt", 1, { named: false, otherVendors: ["Broadsign"] }), c("chatgpt", 2, { named: true, otherVendors: ["Kevel"] })];
    const [g] = fx.briefQuestions({ questions: q, checks, entries: [], work: [] }).groups;
    assert.deepStrictEqual(g.questions.map((x) => [x.id, x.reason, x.ai]), [["retail-media-02", "ranked", null], ["retail-media-01", "absent", null]]);
    assert.match(g.questions[1].why, /not in the top 10/);
    const t = fx.ticketFor({ runDate: RUN, time: "09:00", questions: q, checks, entries: [], work: [], now: EIGHT });
    assert.match(t.fields.desc, /rank on Google: Page 2 \(#12\)|rank on Google: page 2 \(#12\)/i);
    assert.doesNotMatch(t.fields.desc, /names, in this order/);
  });
  await test("a missed check, and one with nothing checked, leave no ticket", async () => {
    seedAll();
    weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    assert.strictEqual(card("chk").weeklyCheck.state, "missed");
    // A run that broke is missed when a question has no row on Google, and closed with results when every one has.
    for (const whole of [false, true]) {
      seedAll();
      await auto.sweepWeeklyVisibility(EIGHT - DAY);
      record(RUN);
      if (!whole) docs.delete(`visibilityChecks/${RUN}_google-ai-overview_retail-media-01`);
      weeklyCard("chk", EIGHT - HOUR);
      edit("backlogItems/chk", { buildSession: { status: "error", errorMessage: "it broke", finishedAt: new Date(EIGHT) } });
      await auto.sweepWeeklyVisibility(EIGHT + MIN);
      assert.strictEqual(card("chk").weeklyCheck.state, whole ? "completed" : "missed");
      await auto.sweepWeeklyVisibility(EIGHT + 3 * MIN);
      assert.deepStrictEqual(tickets(), whole ? [TICKET] : []);
      if (whole) assert.match(lastNote("chk"), /Google was checked in full, so this run counts, although .*it broke\.\nTarget to beat/);
    }
  });
  await test("a week that reached only another AI engine is no check: no ticket, and the gaps under Needs attention stay as they were", async () => {
    seedAll();
    await auto.sweepWeeklyVisibility(EIGHT - DAY);
    const kept = { at: new Date(EIGHT - 7 * DAY), groups: [{ slug: "retail-media", title: "t", line: "l", runDate: "2026-12-21", lost: [] }] };
    edit("scheduleSeries/weekly-visibility", { gapAlerts: kept });
    row(RUN, "chatgpt", "retail-media-01", { named: false, cited: false, otherVendors: ["Broadsign"] }, EIGHT - 30 * MIN);
    weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    assert.strictEqual(card("chk").weeklyCheck.state, "missed");
    assert.deepStrictEqual(tickets(), []);
    assert.deepStrictEqual(auto.fdoc(docs.get("scheduleSeries/weekly-visibility")).gapAlerts.groups, kept.groups);
  });
  await test("a check recorded by hand and closed with Run now works the same, that day or up to a week later; a regular run never takes it", async () => {
    for (const later of [HOUR, 2 * DAY]) {
      seedAll();
      weeklyCard("before", EIGHT - 7 * DAY, { state: "completed", settledAt: new Date(EIGHT - 7 * DAY) });
      await auto.sweepWeeklyVisibility(EIGHT - 6 * DAY);
      record(RUN, EIGHT); // by hand, before the run starts
      edit("scheduleSeries/weekly-visibility", { paused: true }); // the scheduled run is not in the way
      edit("scheduleSeries/weekly-visibility", { runNowRequestedAt: new Date(EIGHT + later), updatedAt: new Date(EIGHT + later) });
      await auto.sweepWeeklyVisibility(EIGHT + later + 1000);
      const id = `weekly-visibility-now-${EIGHT + later}`;
      const start = EIGHT + later + 2 * MIN;
      // Its session cannot open Google and reports every question unchecked.
      const c = card(id);
      edit(`backlogItems/${id}`, { scheduledBuildAt: null, weeklyCheck: { ...c.weeklyCheck, at: new Date(c.weeklyCheck.at), startedAt: new Date(start), unchecked: [] }, lastFire: { status: "started", sessionId: "s", at: new Date(start) }, buildSession: { status: "done", finishedAt: new Date(start + 5 * MIN) } });
      await auto.sweepWeeklyVisibility(start + 6 * MIN);
      assert.strictEqual(card(id).weeklyCheck.state, "completed", String(later));
      assert.match(lastNote(id), /^Extra check of 2026-12-28 finished\. Google web search: 20 of 20 questions checked/);
      assert.deepStrictEqual(tickets(), [TICKET]);
      // Closed once: a second Run now has nothing new to close.
      const again = w.runResult({ card: { weeklyCheck: { kind: "visibility", extra: true, startedAt: start + HOUR } }, questions: SLUGS.map((s) => core.normaliseQuestion(qid(s, 1), { industry: s, active: true })), checks: [{ ...core.normaliseCheck("c", { runDate: RUN, surface: "web-search", questionId: qid(SLUGS[0], 1) }), recordedAt: EIGHT }], lastClosedAt: start });
      assert.strictEqual(again.checkedAny, false);
    }
    seedAll(); record(RUN, EIGHT);
    weeklyCard("chk", EIGHT + HOUR);
    await auto.sweepWeeklyVisibility(EIGHT + 2 * HOUR);
    assert.strictEqual(card("chk").weeklyCheck.state, "missed");
  });
  await test("only one upcoming; a check closed after 9:00 schedules at once; never more than 24 hours ahead", async () => {
    await closed();
    row("2026-12-29", "google-ai-overview", "retail-media-01", { named: false, otherVendors: ["Broadsign"] }, NINE);
    edit(`backlogItems/${TICKET}`, { scheduledBuildAt: new Date(NINE + 3 * DAY) }); // moved by hand
    weeklyCard("chk2", EIGHT + DAY - HOUR);
    row("2026-12-29", "web-search", "retail-media-01", { siteRank: "none" }, EIGHT + DAY - 30 * MIN);
    await auto.sweepWeeklyVisibility(EIGHT + DAY);
    assert.strictEqual(card("chk2").weeklyCheck.state, "completed");
    assert.deepStrictEqual(tickets(), [TICKET]);
    assert.strictEqual(Date.parse(card(TICKET).scheduledBuildAt), NINE + 3 * DAY, "a time given by hand is left alone");
    const late = NINE + 5 * HOUR;
    await closed(late);
    assert.strictEqual(Date.parse(card(TICKET).scheduledBuildAt), late, "2:00 pm: at once, not next week");
    for (let h = 0; h < 24; h++) { const now = EIGHT + h * HOUR, at = fx.startFor("09:00", now, now); assert.ok(at >= now && at - now < DAY); }
  });
  await test("changing the time moves the upcoming ticket; a time already past starts it at once", async () => {
    await closed();
    change({ frequency: { every: 1, weekday: "monday", time: "10:30" } });
    await auto.sweepWeeklyVisibility(EIGHT + 2 * MIN);
    assert.strictEqual(st.formatSydney(Date.parse(card(TICKET).scheduledBuildAt)), "Mon 28 Dec 2026, 10:30 am AEDT");
    assert.match(lastNote(TICKET), /was changed: this ticket now starts Mon 28 Dec 2026, 10:30 am/);
    assert.ok(Date.parse(series().syncedAt) >= Date.parse(series().updatedAt));
    change({ frequency: { every: 1, weekday: "monday", time: "07:00" } });
    await auto.sweepWeeklyVisibility(EIGHT + 4 * MIN);
    assert.strictEqual(Date.parse(card(TICKET).scheduledBuildAt), EIGHT + 4 * MIN);
  });
  await test("paused: nothing starts and none is made; resumed, the waiting one starts; switched off, it is archived", async () => {
    await closed();
    change({ paused: true });
    await auto.sweepWeeklyVisibility(NINE + MIN); await auto.sweepScheduledBuilds(NINE + MIN);
    assert.strictEqual(Date.parse(card(TICKET).scheduledBuildAt), NINE);
    const back = NINE + 3 * HOUR;
    change({ paused: false, resumedAt: new Date(back) }, back);
    await auto.sweepWeeklyVisibility(back + MIN);
    assert.strictEqual(Date.parse(card(TICKET).scheduledBuildAt), back + MIN);
    change({ enabled: false }, back + 2 * MIN);
    await auto.sweepWeeklyVisibility(back + 30 * MIN);
    assert.strictEqual(card(TICKET).status, "archived");
    seedAll();
    await auto.sweepWeeklyVisibility(EIGHT - DAY);
    change({ paused: true }, EIGHT - DAY);
    record(RUN); weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    assert.strictEqual(card("chk").weeklyCheck.state, "completed");
    assert.deepStrictEqual(tickets(), []);
  });
  await test("a pass that fails half way is finished by the next one, and the weekly check is closed either way", async () => {
    seedAll();
    await auto.sweepWeeklyVisibility(EIGHT - DAY);
    record(RUN); weeklyCard("chk", EIGHT - HOUR);
    failCreate = "answer-engine-fixes-";
    await auto.sweepWeeklyVisibility(EIGHT);
    assert.strictEqual(card("chk").weeklyCheck.state, "completed");
    assert.deepStrictEqual(tickets(), []);
    failCreate = "";
    await auto.sweepWeeklyVisibility(EIGHT + 2 * MIN);
    assert.deepStrictEqual(tickets(), [TICKET]);
    assert.strictEqual(series().lastCheckItemId, "chk");
  });
  // ── A check a day, the fixes once a week (JxluuzDsK8nwNt897Cnh) ──
  const NIGHT = Date.parse("2026-12-27T13:30:00Z"); // Mon 28 Dec 2026, 12:30 am in Sydney
  // One nightly check: started at 12:30 am, closed three hours later, with five questions a group.
  async function night(n, answers = () => ({})) {
    const start = NIGHT + n * DAY, date = st.sydneyDay(start), id = `night-${date}`;
    record(date, start + HOUR);
    for (const slug of SLUGS) for (let k = 1; k <= 5; k++) { const more = answers(qid(slug, k), n); if (more) row(date, "google-ai-overview", qid(slug, k), { named: false, cited: false, otherVendors: [LEAD[slug]], ...more }, start + HOUR); }
    weeklyCard(id, start, { daily: true, deadlineAt: new Date(st.nightEnd(start)) });
    edit(`backlogItems/${id}`, { buildSession: { status: "done", finishedAt: new Date(start + 3 * HOUR) } });
    await auto.sweepWeeklyVisibility(start + 3 * HOUR + MIN);
    assert.strictEqual(card(id).weeklyCheck.state, "completed", id);
    for (const h of [9, 14]) { await auto.sweepWeeklyVisibility(start + h * HOUR); await auto.sweepScheduledBuilds(start + h * HOUR + MIN); await auto.sweepWeeklyVisibility(start + h * HOUR + 2 * MIN); }
    return date;
  }
  await test("a check every night leaves one fixes ticket a week, on its own day at 9:00 am, from all the week's checks", async () => {
    seedAll();
    put("scheduleSeries/weekly-visibility", { ...w.seriesFrom(null, NIGHT - 2 * DAY), frequency: { every: 1, weekday: "monday", time: "00:30", unit: "day" } });
    await auto.sweepWeeklyVisibility(NIGHT - 2 * HOUR);
    assert.strictEqual(series().follows, undefined);
    const seen = [];
    for (let n = 0; n < 15; n++) { await night(n, (id, k) => (id === "retail-media-04" ? { named: k % 7 === 1, otherVendors: k % 7 < 5 ? ["Broadsign", "Kevel"] : ["Kevel"] } : null)); seen.push(tickets().length); }
    assert.deepStrictEqual(seen, [1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 3]);
    assert.deepStrictEqual(tickets(), ["answer-engine-fixes-2026-12-28", "answer-engine-fixes-2027-01-04", "answer-engine-fixes-2027-01-11"]);
    const second = card("answer-engine-fixes-2027-01-04");
    assert.match(second.notes.map((x) => x.text).join("\n"), /Started on schedule: set for Mon 4 Jan 2027, 9:00 am AEDT/);
    assert.match(second.desc, /from the 7 checks of 29 Dec 2026 to 4 Jan 2027\./);
    const part = second.desc.slice(second.desc.indexOf("(retail-media-04)"));
    assert.match(part, /The AI answers name Broadsign, the leader, more often than Personalisation Hub\./);
    assert.match(part, /AI answers: \(7 answers, 2026-12-29 to 2027-01-04\) name, with how many of them do: Kevel \(7\), Broadsign \(5\)\. Personalisation Hub: named in 1 of 7, cited in 0 of 7\./);
    const [r] = st.scheduleRows(WEB, [], [{ id: "answer-engine-fixes", ...series() }], NIGHT + 15 * DAY);
    assert.deepStrictEqual([r.often, st.nextRunText(r, NIGHT + 15 * DAY)], ["Mondays, 9:00 am", "Mon 18 Jan 2027, 9:00 am AEDT"]);
  });
  await test("its own weekday: changed after this week's ticket, the next comes the week after; before the day's check, nothing is made from an older one", async () => {
    seedAll();
    await auto.sweepWeeklyVisibility(NIGHT - 2 * HOUR);
    await night(0);
    assert.strictEqual(tickets().length, 1);
    change({ frequency: { every: 1, weekday: "wednesday", time: "09:00" } }, NIGHT + 20 * HOUR);
    for (let n = 1; n < 9; n++) await night(n);
    assert.strictEqual(tickets().length, 1, "Wednesday 30 Dec is in the same week");
    await auto.sweepWeeklyVisibility(NIGHT + 9 * DAY - 10 * MIN);
    assert.strictEqual(tickets().length, 1, "just after midnight on the day: that night's check comes first");
    await night(9);
    assert.deepStrictEqual(tickets(), ["answer-engine-fixes-2026-12-28", "answer-engine-fixes-2027-01-06"]);
  });
  await test("no check with results by its time: it waits, says so, and is made when one closes; the week after keeps its day", async () => {
    seedAll();
    await auto.sweepWeeklyVisibility(NIGHT - 2 * HOUR);
    await auto.sweepWeeklyVisibility(NINE + MIN);
    assert.deepStrictEqual([tickets(), series().waitsForCheck, series().nextRunAt], [[], true, null]);
    const [r] = st.scheduleRows(WEB, [], [{ id: "answer-engine-fixes", ...series() }], NINE + MIN);
    assert.strictEqual(st.nextRunText(r, NINE + MIN), "After the next check with results");
    await night(2);
    assert.deepStrictEqual([tickets(), series().waitsForCheck], [["answer-engine-fixes-2026-12-30"], false]);
    assert.strictEqual(st.formatSydney(Date.parse(series().nextRunAt)), "Mon 4 Jan 2027, 9:00 am AEDT");
  });
  await test("the earlier record, which followed the check, becomes a weekly one by itself; Run now makes one from the checks since, and the scheduled one stays", async () => {
    seedAll();
    put(SERIES, { ...fx.seriesFrom(NIGHT - 9 * DAY), follows: "weekly-visibility", description: "After each weekly check.", lastCheckItemId: "old", plannedAt: new Date(NIGHT - 4 * DAY) });
    put("backlogItems/answer-engine-fixes-2026-12-24", { projectId: WEB, title: "Answer Engine fixes: week of 24 Dec 2026", desc: "d", status: "published-live", scheduleSeriesId: "answer-engine-fixes", createdAt: new Date(NIGHT - 4 * DAY) });
    await auto.sweepWeeklyVisibility(NIGHT - 2 * HOUR);
    assert.deepStrictEqual([series().follows, series().description, st.formatSydney(Date.parse(series().nextRunAt))], [null, fx.seriesFrom(0).description, "Mon 28 Dec 2026, 9:00 am AEDT"]);
    await night(0);
    assert.match(card(TICKET).desc, /from the check of 28 Dec 2026\./, "since the ticket of 24 Dec");
    await night(1);
    const asked = NIGHT + DAY + 15 * HOUR;
    change({ runNowRequestedAt: new Date(asked) }, asked);
    await auto.sweepWeeklyVisibility(asked + MIN);
    await auto.sweepWeeklyVisibility(asked + 3 * MIN);
    assert.deepStrictEqual(tickets(), ["answer-engine-fixes-2026-12-24", TICKET, "answer-engine-fixes-2026-12-29"]);
    assert.strictEqual(Date.parse(series().runNowHandledAt), asked);
    await auto.sweepScheduledBuilds(asked + 4 * MIN); await auto.sweepWeeklyVisibility(asked + 5 * MIN);
    assert.strictEqual(st.formatSydney(Date.parse(series().nextRunAt)), "Mon 4 Jan 2027, 9:00 am AEDT");
  });
  await test("a scheduled start that expired is a missed run in the panel", async () => {
    await closed();
    edit(`projects/${WEB}`, { trainLocked: true });
    await auto.sweepScheduledBuilds(NINE + MIN);
    assert.ok(card(TICKET).scheduledBuildAt, "held while the release closes");
    await auto.sweepScheduledBuilds(NINE + DAY + MIN);
    assert.strictEqual(card(TICKET).scheduledRun.state, "missed");
    await auto.sweepWeeklyVisibility(NINE + DAY + 2 * MIN);
    const [r] = st.scheduleRows(WEB, [{ id: TICKET, ...card(TICKET) }], [{ id: "answer-engine-fixes", ...series() }], NINE + DAY + 2 * MIN);
    assert.deepStrictEqual([r.lastRun.state, r.warn], ["missed", true]);
  });
  await test("the four fixes made before the field existed get their target questions once; targets a ticket has are kept", async () => {
    seedAll();
    const [a, b] = Object.keys(fx.FIRST_FIXES);
    for (const id of [a, b]) put(`backlogItems/${id}`, { projectId: WEB, title: "Alternatives pages", desc: "d", status: "backlog", ...(id === b ? { targetQuestionIds: ["mine"] } : {}) });
    await auto.sweepWeeklyVisibility(EIGHT);
    assert.deepStrictEqual(card(a).targetQuestionIds, ["11", "20", "23", "24", "29", "30", "31"].map((n) => `retail-media-${n}`));
    assert.deepStrictEqual(card(b).targetQuestionIds, ["mine"]);
    edit(`backlogItems/${a}`, { targetQuestionIds: [] });
    await auto.sweepWeeklyVisibility(EIGHT + 2 * MIN);
    assert.deepStrictEqual(card(a).targetQuestionIds, [], "never put back");
    assert.strictEqual(docs.has("backlogItems/T39NSNVCakiai4z6cL8I"), false, "a ticket that is gone is not made");
  });
  await test("the closing comment: gaps, each fixed question before and after, answers waiting over seven days and fixes not live", async () => {
    seedAll();
    await auto.sweepWeeklyVisibility(EIGHT - 8 * DAY);
    record("2026-12-21", EIGHT - 7 * DAY);
    record(RUN);
    row(RUN, "google-ai-overview", "retail-media-01", { named: false, cited: false, otherVendors: ["Broadsign"] });
    row(RUN, "google-ai-overview", "retail-media-04", { named: true, cited: true, otherVendors: ["Broadsign"] });
    row(RUN, "google-ai-overview", "retail-digital-signage-01", { state: "not-shown" });
    put("backlogItems/live", { projectId: WEB, title: "Alternatives pages", desc: "d", status: "published-live", mergedAt: new Date("2026-12-22T02:00:00Z"), targetQuestionIds: ["retail-media-04"] });
    put("backlogItems/built", { projectId: WEB, title: "Sections on the retail media page", desc: "d", status: "ready-for-testing", deployCommit: "a".repeat(40), statusEnteredAt: new Date(EIGHT - DAY) });
    const entry = (id, age, over = {}) => put(`siteQuestions/${id}`, { question: `Question ${id}?`, answer: "It is.", ownerPath: "/x/", status: "proposed", source: { kind: "existing-page", ref: "/x/" }, sources: [{ kind: "external", url: "https://a.example/" }], createdAt: new Date(EIGHT - age * DAY), ...over });
    entry("q-old", 12, { sources: [] }); entry("q-week", 6); entry("q-comp", 9, { answer: "Unlike Broadsign, it is." }); entry("q-live", 30, { status: "published" });
    entry("q-change", 30, { status: "published", pending: { changes: { answer: "New." }, author: { at: new Date(EIGHT - 8 * DAY).toISOString(), by: "a", why: "w", runId: "r", model: "m" } } });
    weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    const text = lastNote("chk");
    assert.match(text, /- Retail media: Broadsign 50%, Personalisation Hub 10% over the last 28 days \(2 checks\): 40 pts behind\. 40 pts behind in the last 7 days, 40 pts behind in the 7 days before \(5 questions answered in both\)\.\n/);
    assert.match(text, /- retail-media-04 \(retail-media question 4\), live 22 Dec 2026: Waiting for 14 days of checks\. Before: Not in top 10, not named, not cited, leader Acme Screens\. After \(28 Dec 2026\): Not in top 10, named, cited, leader Broadsign\./);
    assert.match(text, /Google's AI answer not shown after two loads, left out of every share, 1 question: retail-digital-signage-01\./);
    assert.match(text, /Google's AI answer: 20 of 20 questions checked/, "not shown is checked");
    assert.match(text, /waiting more than seven days \(3\):/);
    assert.match(text, /Question q-old\? \(q-old, \/x\/\): 12 days, held: no source/);
    assert.match(text, /q-comp.*9 days, held: names a competitor \(Broadsign\)/);
    assert.match(text, /q-change.*8 days, waits for its fact check/);
    assert.doesNotMatch(text, /q-week|q-live/, "six days, and nothing waiting");
    assert.match(text, /Website fixes built but not live \(1\):\n- Sections on the retail media page \(built\): Ready for Testing\./);
    assert.deepStrictEqual(auto.fdoc(docs.get("scheduleSeries/weekly-visibility")).gapAlerts.groups, [], "no gap widened");
  });
  await test("a missed week still lists what waits; the gap that widened is kept for Needs attention", async () => {
    seedAll();
    put("siteQuestions/q-old", { question: "Old?", answer: "A.", ownerPath: "/x/", status: "proposed", source: { kind: "existing-page", ref: "/x/" }, sources: [], createdAt: new Date(EIGHT - 12 * DAY) });
    weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    assert.match(lastNote("chk"), /^Nothing was checked this week[\s\S]*waiting more than seven days \(1\):[\s\S]*Website fixes built but not live: none\./);
    assert.doesNotMatch(lastNote("chk"), /Target to beat|Did the fixes work/);
    seedAll();
    await auto.sweepWeeklyVisibility(EIGHT - 8 * DAY);
    record("2026-12-21", EIGHT - 7 * DAY); record(RUN);
    row(RUN, "google-ai-overview", "retail-media-01", { named: false, cited: false, otherVendors: ["Broadsign"] });
    weeklyCard("chk", EIGHT - HOUR);
    await auto.sweepWeeklyVisibility(EIGHT);
    const { groups } = auto.fdoc(docs.get("scheduleSeries/weekly-visibility")).gapAlerts;
    assert.deepStrictEqual(groups.map((g) => [g.slug, g.lost]), [["retail-media", ["retail-media-01"]]]);
    assert.match(lastNote("chk"), /60 pts behind in the last 7 days, 40 pts behind in the 7 days before \(5 questions answered in both\)\. The gap widened\. Questions lost: retail-media-01\./);
  });
  await test("the release's own trouble is the reason a fix is not live", () => {
    const items = [{ id: "a", projectId: WEB, title: "A", status: "ready-to-publish", deployCommit: "x", statusEnteredAt: EIGHT - DAY }, { id: "n", projectId: "other", title: "N", status: "ready-for-testing" }, { id: "b", projectId: WEB, title: "B", status: "backlog" }, { id: "c", projectId: WEB, title: "C", status: "backlog", patchReady: true }];
    const list = fx.waitingFixes(items, new Map([[WEB, { id: WEB, name: "PH Website", trainHold: "conflict", trainStuckReason: "conflict", trainConflictAt: "x" }]]), EIGHT);
    assert.deepStrictEqual(list.map((x) => [x.id, x.column]), [["a", "Approved"], ["c", "Backlog"]]);
  });
  await test("the run's text tells the session to record an answer that did not show", () => {
    const t = w.fireText({ item: { id: "i", title: "T", weeklyCheck: { kind: "visibility" } }, projectId: "p", projectName: "P", buildAttemptId: "a", now: EIGHT });
    assert.match(t, /state "not-shown"/);
    assert.match(fs.readFileSync(path.join(__dirname, "../ROUTINE_INSTRUCTIONS.md"), "utf8"), /`state: "not-shown"`/);
  });
  console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
  process.exit(failures.length ? 1 : 0);
})();
