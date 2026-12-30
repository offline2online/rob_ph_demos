// The question bank's one review ticket for the account owner (ticket xwMyb9PcQ5lrsIhMBCTz;
// functions/site-questions-review.js), through the real MCP server and the real decide endpoint with the
// Firebase SDKs stubbed (test/mcp-stubs.js).
//   node site-questions-review.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { install, makeReq, makeRes } = require("./mcp-stubs");
const env = install();
require("../functions/mcp-server.js");
const handler = env.captured.requestHandler;
const core = require("../functions/site-questions-core");
const kanbanCore = require("../functions/kanban-core");
const bank = require("../functions/site-questions");
const review = require("../functions/site-questions-review");

const ROB = "owner@example.com", KIT = "kit@ph.example", SAM = "sam@ph.example", LEE = "lee@ph.example";
const col = (n) => env.store.col(n);
const HELP = "https://personalisationhub.com/support-centre/a/b/";
let passed = 0;
const failures = [];
async function test(name, fn) {
  for (const c of ["siteQuestions", "siteQuestionHistory", "kanbanTasks", "kanbanCards", "kanbanCounters", "consoleConfig", "consoleUsers"]) col(c).clear();
  // A bank already imported and backfilled, and the team.
  for (const m of [bank.MARKER, bank.GATE_MARKER]) col("consoleConfig").set(m, { done: true });
  for (const [e, role] of [[ROB, "admin"], [KIT, "admin"], [SAM, "editor"], [LEE, "viewer"]]) {
    col("consoleUsers").set(e, { email: e, role });
    const claims = e === ROB ? { owner: true } : {};
    env.authState.users.set(e, { uid: `uid-${e}`, email: e, customClaims: claims });
    env.authState.idTokens.set(`t-${e}`, { uid: `uid-${e}`, email: e, email_verified: true, ...claims });
  }
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack}`); }
}
const WORDS = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"];
// A proposed question with no source, or one naming a competitor; then its fact check.
async function hold(i, { competitor = false, check = true } = {}) {
  const r = await bank.saveQuestion({ question: `Can ${WORDS[i]} stores use ${WORDS[i]} screens?`, answer: competitor ? "Yes, unlike Broadsign." : "Yes.", ownerPath: competitor ? "/broadsign-alternative/" : "/", ownerPageId: competitor ? 10927 : 2389, source: { kind: "search-query", ref: "x" }, ...(competitor ? { sources: [{ kind: "help-article", url: HELP }] } : {}), why: "Win a search", runId: "w1" }, SAM);
  assert.ok(!r.error, r.error);
  if (check) await checkIt(r.id);
  return r.id;
}
async function checkIt(id, result = "needs-rob") {
  const e = await bank.loadOne(id);
  const r = await bank.reviewQuestion({ id, hash: core.gateOf(e).hash, result, reason: "No source to open.", model: "claude-opus-5-6", runId: "c1" }, SAM);
  assert.ok(!r.error, r.error);
}
const hashOf = async (id) => core.gateOf(await bank.loadOne(id)).hash;
const tickets = () => [...col("kanbanTasks").values()];
const openTickets = () => tickets().filter((t) => t.status !== "done");
const linked = (t) => [...t.description.matchAll(/#question-bank\/([^"]+)"/g)].map((m) => m[1]).sort();
const needsYou = async () => core.ownerQueue(await bank.loadAll()).map((e) => e.id).sort();
async function inStep() {
  await review.keepTicket();
  const open = openTickets(), ids = await needsYou();
  assert.strictEqual(open.length, ids.length ? 1 : 0, "one open ticket, or none");
  if (open.length) assert.deepStrictEqual(linked(open[0]), ids, "the ticket and Needs you list the same questions");
  for (const t of tickets()) { const c = col("kanbanCards").get(t.key), w = kanbanCore.cardOf(t); for (const k of kanbanCore.CARD_FIELDS) assert.deepStrictEqual(c[k], w[k], `card ${k}`); assert.strictEqual(c.closedAt != null, t.closedAt != null); }
  return open[0];
}
async function decide(who, items) { const res = makeRes(); await handler(makeReq({ method: "POST", path: "/mcp/site-questions/decide", body: { items }, headers: { "X-Firebase-ID-Token": `t-${who}` } }), res); return res; }
const events = (id) => [...col("siteQuestionHistory").values()].filter((h) => h.entryId === id).map((h) => h.event);

(async () => {
  await test("held questions raise one ticket for the owner, only once they are fact checked; a fourth joins it (test steps 1, 2, 4, 6)", async () => {
    await inStep();
    assert.strictEqual(tickets().length, 0, "nothing held: no ticket");
    const a = await hold(0, { check: false });
    await inStep();
    assert.strictEqual(tickets().length, 0, "not checked yet: no ticket");
    await checkIt(a);
    await hold(1); await hold(2, { competitor: true });
    const t = await inStep();
    assert.strictEqual(t.key, "PH-1");
    assert.deepStrictEqual([t.assignee, t.reporter, t.status, t.updatedBy, linked(t).length], [ROB, ROB, "backlog", "question-bank", 3]);
    assert.ok(t.due > review.sydneyDay(Date.now()), "a deadline");
    assert.match(t.description, /Names a competitor/); assert.match(t.description, /No source/); assert.match(t.description, /Page: Home/);
    assert.ok(!kanbanCore.isApprovalTicket(t), "not the board's own approval ticket");
    await hold(3);
    const again = await inStep();
    assert.deepStrictEqual([tickets().length, again.key, linked(again).length], [1, "PH-1", 4]);
    assert.strictEqual(col("kanbanCounters").get("main").nextNumber, 2);
    assert.deepStrictEqual([...col("kanbanTasks/PH-1/activity").values()].map((x) => x.text), ["raised this ticket: 3 questions", "added 1 question"]);
    assert.strictEqual((await review.keepTicket()).action, "none", "nothing changed: nothing written");
  });

  await test("one approve for the lot: three publish, one goes back with the comment, and the ticket closes (test step 3)", async () => {
    const ids = [await hold(0), await hold(1), await hold(2, { competitor: true }), await hold(3)];
    await inStep();
    const items = await Promise.all(ids.map(async (id, i) => ({ id, hash: await hashOf(id), decision: i === 1 ? "rejected" : "approved", comment: i === 1 ? "Add a source." : "" })));
    for (const who of [KIT, SAM, LEE]) assert.strictEqual((await decide(who, items)).statusCode, 403, `${who} cannot decide`);
    const res = await decide(ROB, items);
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.results.map((r) => [r.error, r.published]), [["", true], ["", false], ["", true], ["", true]]);
    const all = Object.fromEntries((await bank.loadAll()).map((e) => [e.id, e]));
    assert.deepStrictEqual(ids.map((id) => all[id].status), ["approved", "proposed", "approved", "approved"]);
    for (const i of [0, 2, 3]) { assert.strictEqual(core.approvalRefusal(all[ids[i]]), "", "the sync may push it"); assert.strictEqual(all[ids[i]].approval.kind, "owner"); assert.ok(events(ids[i]).includes("decided") && events(ids[i]).includes("published")); }
    assert.strictEqual(core.gateOf(all[ids[1]]).state, "rejected");
    assert.strictEqual(core.gateOf(all[ids[1]]).decision.comment, "Add a source.");
    assert.ok(core.matchesCheck(all[ids[1]], "failed"), "back in the agent's queue");
    const t = tickets()[0];
    assert.deepStrictEqual([t.status, t.resolution, t.open], ["done", "completed", false]);
    assert.ok([...col("kanbanTasks/PH-1/activity").values()].some((x) => x.who === ROB && x.text === "approved 3 questions, sent back 1 question"));
    // A later hold raises a new ticket; the closed one is left alone.
    await hold(4);
    assert.strictEqual((await inStep()).key, "PH-2");
  });

  await test("an approval covers the exact text: a changed text is refused, and held again (test step 5)", async () => {
    const id = await hold(0), other = await hold(1);
    await inStep();
    const items = [{ id, hash: await hashOf(id), decision: "approved" }, { id: other, hash: await hashOf(other), decision: "approved" }];
    await bank.saveQuestion({ id, answer: "Yes, all of them.", why: "Clearer", runId: "w2" }, SAM);
    const res = await decide(ROB, items);
    assert.match(res.body.results[0].error, /changed|nothing held/i);
    assert.strictEqual(res.body.results[1].published, true, "the rest still go through");
    assert.deepStrictEqual([(await bank.loadOne(id)).status, await needsYou()], ["proposed", []]);
    await checkIt(id);
    assert.deepStrictEqual(await needsYou(), [id], "held again once checked");
    // And after an approval: a new text of a published question waits, the live one stays.
    await decide(ROB, [{ id, hash: await hashOf(id), decision: "approved" }]);
    await bank.saveQuestion({ id, answer: "Yes, most of them.", why: "Exact", runId: "w3" }, SAM);
    await checkIt(id);
    await inStep();
    const e = await bank.loadOne(id);
    assert.deepStrictEqual([e.answer, core.gateOf(e).state], ["Yes, all of them.", "held"]);
    const item = core.reviewItem(e);
    assert.deepStrictEqual([item.kind, item.changed, item.live.answer, item.answer, item.why], ["change", ["answer"], "Yes, all of them.", "Yes, most of them.", "Exact"]);
  });

  await test("a question taken out stays held on the ticket; its deadline runs from the oldest left", async () => {
    const a = await hold(0), b = await hold(1);
    await inStep();
    const res = await decide(ROB, [{ id: a, hash: await hashOf(a), decision: "approved" }]);
    assert.strictEqual(res.statusCode, 200);
    const t = await inStep();
    assert.deepStrictEqual([t.key, linked(t)], ["PH-1", [b]]);
    const all = await bank.loadAll(), now = Date.parse("2026-12-24T01:00:00Z");
    const old = { status: "backlog", questionReview: { since: { [b]: "2026-12-22", gone: "2026-12-01" } } };
    assert.strictEqual(review.planTicket(all, old, now).due, "2026-12-24");
    assert.strictEqual(review.addWorkingDays("2026-12-24", 2), "2026-12-28", "weekends are skipped");
  });

  await test("live questions held by the first fact check go on the same one ticket; deciding never touches the website", async () => {
    col("consoleConfig").clear();
    await bank.ensureReady();
    assert.strictEqual(tickets().length, 1, "the backfill raises one ticket");
    const ids = await needsYou();
    assert.ok(ids.length > 40 && ids.length === linked(tickets()[0]).length);
    const before = await bank.loadAll();
    const x = core.reviewItem(before.find((e) => e.id === ids[0]));
    assert.strictEqual(x.kind, "live");
    const res = await decide(ROB, ids.slice(0, 100).map((id, i) => ({ id, hash: core.gateOf(before.find((e) => e.id === id)).hash, decision: i ? "approved" : "rejected", comment: i ? "" : "Say which country." })));
    assert.ok(res.body.results.every((r) => !r.error && !r.published), JSON.stringify(res.body.results.find((r) => r.error)));
    const after = await bank.loadAll();
    const web = (l) => l.map((e) => [e.id, e.question, e.answer, e.status, e.ownerPageId, e.order, core.approvalRefusal(e)]);
    assert.deepStrictEqual(web(after), web(before));
    const one = (id) => after.find((e) => e.id === id);
    assert.ok(core.marksOf(one(ids[0])).includes("rejected") && core.matchesCheck(one(ids[0]), "failed"));
    assert.deepStrictEqual(core.marksOf(one(ids[1])), [], "approved: its marks are cleared");
    assert.strictEqual(core.approvalFor(one(ids[0]), { owner: true }).can, true, "and can be approved after all");
    assert.deepStrictEqual([await needsYou(), tickets()[0].status], [[], "done"]);
  });

  await test("closing or deleting the ticket by hand approves nothing and it is raised again; agents taking it back withdraws it", async () => {
    const id = await hold(0);
    await inStep();
    Object.assign(col("kanbanTasks").get("PH-1"), { status: "done", resolution: "completed", open: false, closedAt: new Date() });
    col("kanbanCards").get("PH-1").status = "done"; Object.assign(col("kanbanCards").get("PH-1"), { resolution: "completed", open: false, closedAt: new Date() });
    assert.strictEqual((await inStep()).key, "PH-2");
    assert.strictEqual((await bank.loadOne(id)).status, "proposed");
    col("kanbanTasks").delete("PH-2"); col("kanbanCards").delete("PH-2");
    assert.strictEqual((await inStep()).key, "PH-3");
    await bank.retireQuestion({ id, reason: "Not needed", runId: "w2" }, SAM);
    await inStep();
    assert.deepStrictEqual([col("kanbanTasks").get("PH-3").status, col("kanbanTasks").get("PH-3").resolution], ["done", "withdrawn"]);
  });

  await test("a held question that could not be published is not put to the owner", async () => {
    const id = await hold(0);
    Object.assign(col("siteQuestions").get(id), { ownerPath: "", ownerPageId: null });
    assert.deepStrictEqual(await needsYou(), []);
    await inStep();
  });

  await test("the lot is checked: empty, too many and repeated are refused; no owner means no ticket", async () => {
    for (const items of [[], Array(101).fill({ id: "x" }), [{ id: "a" }, { id: "a" }]]) assert.strictEqual((await decide(ROB, items)).statusCode, 409);
    const id = await hold(0), hash = await hashOf(id);
    assert.match((await decide(ROB, [{ id, hash, decision: "rejected", comment: " " }])).body.results[0].error, /comment/);
    const keep = env.authState.users.get(ROB);
    col("kanbanTasks").clear(); col("consoleConfig").delete("siteQuestionsReview");
    const { ownerEmail } = review;
    env.authState.users.delete(ROB);
    delete require.cache[require.resolve("../functions/site-questions-review")];
    assert.strictEqual((await require("../functions/site-questions-review").keepQuietly("test")).action, "no-owner");
    assert.strictEqual(tickets().length, 0);
    env.authState.users.set(ROB, keep);
    assert.strictEqual(await ownerEmail(), ROB);
  });

  // The review module as a new server instance has it: no owner remembered.
  const fresh = () => { delete require.cache[require.resolve("../functions/site-questions-review")]; return require("../functions/site-questions-review"); };
  const setOwner = (on) => { env.authState.users.get(ROB).customClaims = on ? { owner: true } : { consoleRole: "admin" }; };
  const marker = () => col("consoleConfig").get("siteQuestionsReview");
  const cardState = require("../functions/card-state");

  await test("no owner account and an answer waiting: Needs attention says so; once there is an owner the next run raises the one ticket and clears it", async () => {
    setOwner(false);
    const r = fresh();
    assert.strictEqual((await r.keepQuietly("hourly")).action, "none");
    assert.strictEqual(marker(), undefined, "nothing waits: nothing said");
    const a = await hold(0, { check: false });
    await r.keepQuietly("change");
    assert.strictEqual(marker(), undefined, "not fact checked yet: it does not wait for the owner");
    await checkIt(a);
    assert.deepStrictEqual(await r.keepQuietly("change"), { action: "no-owner", count: 1 });
    assert.strictEqual(tickets().length, 0);
    const since = marker().noOwner.since;
    let [e] = cardState.ownerAttention(marker(), Date.parse(since) + 3600e3);
    assert.match(e.line, /^1 answer is waiting for a decision, and no account is marked as the account owner, so nobody can approve it\. .*CONSOLE_OWNER_EMAIL.*set-owner-claim\.js/);
    assert.deepStrictEqual([e.kind, e.ageMs, e.warn], ["answer-engine", 3600e3, true]);
    assert.ok(cardState.waitingOnMe(e, { email: KIT, canApprove: true }) && !cardState.waitingOnMe(e, { email: SAM, canApprove: false }), "an admin can fix it");
    // Hourly again with nothing new: nothing is written. Another joins: the count follows, the start stays.
    const written = marker();
    await r.keepQuietly("hourly");
    assert.strictEqual(marker(), written);
    const b = await hold(1, { competitor: true });
    await r.keepQuietly("change");
    assert.deepStrictEqual(marker().noOwner, { since, count: 2 });
    [e] = cardState.ownerAttention(marker());
    assert.match(e.line, /^2 answers are waiting .*approve them\./);
    // The claim is set: the very next run, on the same server instance, raises the ticket by itself.
    setOwner(true);
    assert.deepStrictEqual(await r.keepQuietly("hourly"), { action: "raise", key: "PH-1", count: 2 });
    const [t] = tickets();
    assert.deepStrictEqual([t.assignee, linked(t), t.due], [ROB, [a, b].sort(), review.addWorkingDays(review.sydneyDay(Date.now()), review.DUE_DAYS)]);
    assert.deepStrictEqual(linked(t), await needsYou(), "the same questions as Needs you");
    assert.strictEqual(marker().noOwner, undefined);
    assert.deepStrictEqual(cardState.ownerAttention(marker()), []);
    assert.strictEqual((await r.keepQuietly("hourly")).action, "none");
    assert.strictEqual(tickets().length, 1);
  });

  await test("the missing owner is dropped when nothing waits any more, and said while a ticket is open too", async () => {
    setOwner(false);
    const a = await hold(0);
    await fresh().keepQuietly("change");
    assert.strictEqual(marker().noOwner.count, 1);
    await bank.retireQuestion({ id: a, reason: "Not needed", runId: "w2" }, SAM);
    assert.strictEqual((await fresh().keepQuietly("change")).action, "none");
    assert.strictEqual(marker().noOwner, undefined);
    setOwner(true);
    await hold(1);
    assert.strictEqual((await fresh().keepQuietly("change")).action, "raise");
    setOwner(false);
    await fresh().keepQuietly("hourly");
    assert.deepStrictEqual([marker().key, marker().noOwner.count, openTickets().length], ["PH-1", 1, 1], "the ticket stays, and the gap is said");
    await hold(2);
    assert.strictEqual((await fresh().keepQuietly("change")).action, "update");
    assert.strictEqual(marker().noOwner.count, 2, "kept when the ticket is brought up to date");
    setOwner(true);
    await fresh().keepQuietly("hourly");
    assert.deepStrictEqual([marker().key, marker().noOwner], ["PH-1", undefined]);
  });

  await test("a sign-in lookup that breaks is not a missing owner: nothing is said, and the next run raises the ticket", async () => {
    await hold(0);
    const get = env.authState.users.get;
    env.authState.users.get = () => { throw Object.assign(new Error("unavailable"), { code: "auth/internal-error" }); };
    try { assert.strictEqual((await fresh().keepQuietly("hourly")).action, "failed"); } finally { delete env.authState.users.get; }
    assert.strictEqual(env.authState.users.get, get);
    assert.strictEqual(marker(), undefined);
    assert.strictEqual((await fresh().keepQuietly("hourly")).action, "raise");
  });

  await test("the ticket is titled Answer Engine; an open one raised under the old name is retitled once, and nothing else on it changes", async () => {
    await hold(0);
    const t = await inStep(), TITLE = "Answer Engine: questions held for your decision";
    assert.strictEqual(t.title, TITLE);
    for (const c of ["kanbanTasks", "kanbanCards"]) col(c).get(t.key).title = "Question bank: questions held for your decision";
    const before = { ...col("kanbanTasks").get(t.key) };
    assert.strictEqual((await review.keepTicket()).action, "update");
    const now = col("kanbanTasks").get(t.key);
    assert.deepStrictEqual([now.title, col("kanbanCards").get(t.key).title], [TITLE, TITLE]);
    for (const k of ["description", "due", "status", "assignee", "labels", "rank"]) assert.deepStrictEqual(now[k], before[k], k);
    assert.strictEqual((await review.keepTicket()).action, "none", "once");
    for (const c of ["kanbanTasks", "kanbanCards"]) col(c).get(t.key).title = "My own title";
    assert.strictEqual((await review.keepTicket()).action, "none", "a title someone typed is left alone");
  });

  await test("every write to the bank, the backfill and the hourly job keep the ticket", () => {
    const src = fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8");
    const trigger = src.slice(src.indexOf("exports.onSiteQuestionWritten"), src.indexOf("exports.onSiteQuestionPageWritten"));
    assert.ok(trigger.indexOf("keepQuietly(") > 0 && trigger.indexOf("keepQuietly(") < trigger.indexOf("return;"), "before the sync's own exits");
    assert.match(src, /keepQuietly\("hourly"\)/);
  });

  console.log(`site-questions-review: ${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
