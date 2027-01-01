// The daily company brief (functions/company-brief.js): the ticket's test steps 1 to 7, against the
// real MCP server with the Firebase SDKs stubbed (mcp-stubs.js) and a clock the test sets.
// Run: node test/company-brief.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { install, makeReq, makeRes } = require("./mcp-stubs");
const env = install();
const mcp = require("../functions/mcp-server.js");
const cb = require("../functions/company-brief.js");
const codeMode = require("../functions/code-mode");
codeMode.sandbox.setIsolatedVmPath(require.resolve("isolated-vm"));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const quiet = { info() {}, warn() {}, error() {} };
const HOUR = 3600000, DAY = 24 * HOUR;
const FIVE = Date.parse("2026-12-29T18:00:00Z"); // 5:00am Wed 30 Dec 2026, Sydney (AEDT)
const OWNER = "owner@example.com", ANA = "ana@ph.example", BEN = "ben@ph.example", GONE = "gone@ph.example", VIC = "vic@ph.example", LEO = "leo@ph.example";
const at = (ms) => new Date(ms).toISOString();
const col = (n) => env.store.col(n);

function board() {
  for (const c of ["companyBriefs", "systemStatus", "backlogItems", "projects", "memberDirectory", "consoleUsers", "roles", "kanbanTasks", "kanbanSettings", "releases", "leads", "concepts", "docArticles", "docCategories"]) col(c).clear();
  const k = { clock: FIVE + 3 * 60000, broken: false };
  const member = (email, displayName, role, extra = {}) => { col("consoleUsers").set(email, { email, displayName, role, ...extra }); col("memberDirectory").set(email, { email, displayName, firstName: displayName.split(" ")[0], disabled: extra.disabled === true }); };
  member(OWNER, "Olive Owner", "admin"); member(ANA, "Ana Lopes", "editor"); member(BEN, "Ben Okafor", "editor");
  member(GONE, "Gone Person", "editor", { disabled: true }); member(VIC, "Vic Viewer", "viewer"); member(LEO, "Leo Limited", "viewer", { roleId: "engineer" });
  col("roles").set("engineer", { name: "Engineer", permissions: { "agent-board": "view", "staff-kanban": "view", concepts: "none", promote: "view", "promote-leads": "none", releases: "view" } });
  for (const [id, name, memberEmails] of [["alpha", "Alpha", [VIC]], ["beta", "Beta", []], ["gamma", "Gamma", []]]) col("projects").set(id, { name, memberEmails, releaseId: id === "alpha" ? "r5" : null });
  col("releases").set("r5", { name: "Big One", version: "5.0", status: "draft", order: 1 });
  k.item = (id, projectId, status, extra = {}) => col("backlogItems").set(id, { projectId, title: `${id} outcome`, status, type: "feature", createdAt: at(FIVE - 9 * DAY), updatedAt: at(FIVE - HOUR), notes: [], ...extra });
  k.shipped = (id, p, extra = {}) => k.item(id, p, "published-live", { mergedAt: at(FIVE - 2 * HOUR), deployConclusion: "success", ...extra });
  k.task = (key, extra) => col("kanbanTasks").set(key, { key, title: `${key} task`, type: "task", status: "backlog", assignee: "", project: "alpha", release: "", createdAt: at(FIVE - DAY), ...extra });
  const db = { ...env.db, collection: (n) => { if (k.broken && n === "leads") throw new Error("leads secret detail"); return env.db.collection(n); } };
  k.job = cb.createCompanyBrief({ db, ownerEmail: async () => OWNER, now: () => k.clock, logger: quiet });
  k.admin = { email: OWNER, role: "admin", scopes: ["board.read"] };
  k.viewer = { email: VIC, role: "viewer", scopes: ["board.read"] };
  k.limited = { email: LEO, role: "viewer", scopes: ["board.read"] };
  return k;
}
const section = (b, key) => b.sections.find((s) => s.key === key);
const lineOf = (b, key, label) => section(b, key).lines.find((l) => l.label === label);
// What the server's own readers answer, with its clock set to the test's.
async function served(k, fn) { const real = Date.now; Date.now = () => k.clock; try { return await fn(); } finally { Date.now = real; } }
const viaMcp = (k, session, params) => served(k, async () => {
  const r = await mcp.__test.TOOLS.find((t) => t.name === "get_insight").run({ name: "company_brief", ...(params ? { params } : {}) }, session);
  assert.ok(!r.isError, r.content[0].text);
  return JSON.parse(r.content[0].text);
});
const viaPage = (k, email, { method = "GET", query = {} } = {}) => served(k, async () => {
  env.authState.idTokens.set(`t-${email}`, { uid: email, email, email_verified: true, ...(email === OWNER ? { owner: true } : {}) });
  const req = makeReq({ method, path: "/mcp/company-brief", headers: { "X-Firebase-ID-Token": `t-${email}` } });
  req.query = query;
  const res = makeRes();
  await env.captured.requestHandler(req, res);
  return { status: res.statusCode, body: res.body };
});

test("a ticket that waits for a Staff Kanban ticket is not said to be waiting for Ready for Dev, until that one is Completed", async () => {
  const old = { statusEnteredAt: at(FIVE - 30 * HOUR), createdByEmail: OWNER };
  const waits = (taskStatus) => cb.buildBrief({ ownerEmail: OWNER, projects: [{ id: "alpha", name: "Alpha" }], tasks: [{ key: "PH-5", title: "Setup", status: taskStatus, project: "alpha" }],
    items: [{ id: "a", projectId: "alpha", title: "A", status: "backlog", dependsOnItemIds: ["PH-5"], ...old }, { id: "b", projectId: "alpha", title: "B", status: "backlog", dependsOnItemIds: ["shipped"], ...old }] },
  { day: "2026-12-30", from: FIVE - DAY, to: FIVE }).rows.filter((r) => r.k === "ticketWait").map((r) => r.id).sort();
  assert.deepStrictEqual(waits("in-progress"), ["b"]);
  assert.deepStrictEqual(waits("done"), ["a", "b"]);
});

test("step 1: written once, at or after 5:00am Sydney, by itself, with its real time", async () => {
  const k = board();
  k.shipped("a1", "alpha");
  k.clock = FIVE - 60000;
  assert.match((await k.job.runIfDue()).skipped, /before 5:00am/);
  assert.match((await k.job.runIfDue({ force: true })).skipped, /before 5:00am/, "asking early writes nothing either");
  assert.strictEqual((await k.job.read(k.admin)).message, "There is no brief yet. One is written every day at 5:00am Sydney time.");
  k.clock = FIVE + 3 * 60000;
  assert.strictEqual((await k.job.runIfDue()).written, "2026-12-30");
  const b = await k.job.read(k.admin);
  assert.match(b.generatedAtSydney, /^Wed 30 Dec 2026, 5:03 am AEDT$/);
  const kept = JSON.stringify(col("companyBriefs").get("2026-12-30"));
  k.shipped("a2", "alpha"); k.clock += HOUR;
  assert.deepStrictEqual(await k.job.runIfDue({ force: true }), { skipped: "written" });
  assert.strictEqual(JSON.stringify(col("companyBriefs").get("2026-12-30")), kept, "a second trigger changes nothing");
  // 5:00am holds in winter time too.
  k.clock = Date.parse("2027-07-01T18:59:00Z"); // 4:59am AEST
  assert.match((await k.job.runIfDue()).skipped, /before 5:00am/);
  k.clock += 60000;
  assert.strictEqual((await k.job.runIfDue()).written, "2027-07-02");
});
test("step 1: two triggers at once write one brief; a run that died holds the day ten minutes", async () => {
  const k = board();
  const out = await Promise.all([k.job.runIfDue(), k.job.runIfDue()]);
  assert.strictEqual(out.filter((o) => o.written).length, 1, JSON.stringify(out));
  col("companyBriefs").clear();
  col("systemStatus").set("companyBrief", { running: at(k.clock - 60000) });
  assert.deepStrictEqual(await k.job.runIfDue(), { skipped: "running" });
  k.clock += 10 * 60000;
  assert.ok((await k.job.runIfDue()).written);
});
test("step 1: a failed run keeps the previous brief with a notice, is retried, and the notice goes", async () => {
  const k = board();
  k.shipped("a1", "alpha");
  await k.job.runIfDue();
  k.clock += DAY; k.broken = true;
  k.item("b1", "beta", "published-live", { mergedAt: at(FIVE + DAY - HOUR), deployConclusion: "success", updatedAt: at(FIVE + DAY - HOUR) });
  assert.deepStrictEqual(await k.job.runIfDue(), { failed: "2026-12-31" });
  let b = await k.job.read(k.admin);
  assert.ok(b.found && b.day === "2026-12-30" && b.sections.length, "the last brief is still there");
  assert.match(b.notice.text, /^Today's brief failed at Thu 31 Dec 2026, 5:03 am AEDT\. .*This is the brief of Wed 30 Dec 2026\.$/);
  assert.ok(!JSON.stringify(b).includes("secret"), "what broke is for the log");
  assert.deepStrictEqual(await k.job.runIfDue(), { skipped: "waiting to retry" });
  k.clock += 11 * 60000; k.broken = false;
  assert.strictEqual((await k.job.runIfDue()).written, "2026-12-31");
  b = await k.job.read(k.admin);
  assert.ok(!b.notice && b.day === "2026-12-31");
  assert.deepStrictEqual(section(b, "shipped").counts, { changed: 1, shipped: 1 }, "since the previous brief: a1 is not said twice");
  // No run at all, and no failure recorded: said after an hour.
  k.clock += DAY;
  assert.ok(!(await k.job.read(k.admin)).notice);
  k.clock += HOUR;
  assert.strictEqual((await k.job.read(k.admin)).notice.kind, "late");
});
test("step 2: MCP and the Dashboard give the same brief, in one call", async () => {
  const k = board();
  k.shipped("a1", "alpha"); k.shipped("b1", "beta");
  await k.job.runIfDue();
  const agent = await viaMcp(k, k.admin), page = await viaPage(k, OWNER);
  assert.strictEqual(page.status, 200);
  const { insight, ...same } = agent;
  assert.strictEqual(insight, "company_brief");
  const { cards, ...words } = page.body;
  assert.deepStrictEqual(same, words, "the same text and sections");
  assert.ok(!("cards" in agent), "the cards are for drawing: an agent's answer has none");
  assert.deepStrictEqual(cards.map((c) => [c.key, c.title]), same.sections.map((s) => [s.key, s.title]), "one card per section, in order");
  assert.deepStrictEqual(section(page.body, "shipped").counts, { changed: 2, shipped: 2 });
});
test("step 2: a viewer gets only what they may open, with counts to match, on both", async () => {
  const k = board();
  k.shipped("a1", "alpha", { boardOwnerEmail: VIC }); k.shipped("a2", "alpha"); k.shipped("b1", "beta");
  col("concepts").set("c1", { name: "Hidden idea", createdAt: at(FIVE - HOUR), updatedAt: at(FIVE - HOUR), comments: [], accessEmails: [] });
  col("leads").set("l1", { company: { name: "Contoso" }, stage: "lead", createdAt: at(FIVE - HOUR), updatedAt: at(FIVE - HOUR) });
  await k.job.runIfDue();
  for (const b of [await viaMcp(k, k.viewer), (await viaPage(k, VIC)).body]) {
    assert.deepStrictEqual(section(b, "shipped").counts, { changed: 1, shipped: 1 });
    for (const word of ["Beta", "b1", "a2", "Hidden idea"]) assert.ok(!JSON.stringify(b).includes(word), `${word} is not theirs`);
    assert.ok(section(b, "leads").headline.startsWith("1 new"));
  }
  // An assigned role without Leads and Concepts: those sections are not there, and the answer says so.
  const b = await viaMcp(k, k.limited);
  assert.deepStrictEqual([section(b, "leads"), section(b, "concepts")], [undefined, undefined]);
  assert.deepStrictEqual(b.notIncludedForYourRole, ["Leads", "Concepts"]);
  assert.ok(!JSON.stringify(b).includes("Contoso"));
  col("roles").delete("engineer");
  assert.deepStrictEqual((await viaMcp(k, k.limited)).sections, [], "a role that cannot be found shows nothing");
  assert.strictEqual((await viaPage(k, VIC, { method: "POST" })).status, 403, "only an admin may start a run");
  const none = makeRes(); await env.captured.requestHandler(makeReq({ method: "GET", path: "/mcp/company-brief" }), none);
  assert.strictEqual(none.statusCode, 401);
});
test("step 2: the role rule is the console's own (permissions.js)", async () => {
  const { storedLevel } = await import("../public/js/permissions.js");
  const LEVELS = [undefined, "none", "view", "edit", "admin", "nonsense"];
  for (const key of new Set(Object.values(cb.ROW_SECTION))) for (const own of LEVELS) for (const promote of LEVELS) for (const name of ["Admin", "Engineer"]) {
    const role = { name, permissions: { ...(own ? { [key]: own } : {}), ...(promote ? { promote } : {}) } };
    assert.strictEqual(cb.mayView(role, key), storedLevel(role, key) !== "none", JSON.stringify({ key, role }));
  }
});
test("step 3: automation comments are nothing; a person's comment or a stage change is something", async () => {
  const k = board();
  const auto = ["Merged to main with this release.", "Deployed.", "Tests re-run.", "Committed to the project's integration branch"].flatMap((text) => ["backlog-automation", "claude", "ph-reviewer", "board-automation@backlog-tracker-e4ed2.firebaseapp.com"].map((author) => ({ author, text, at: at(FIVE - HOUR) })));
  k.item("quiet", "alpha", "backlog", { notes: [...auto, { author: ANA, text: "Filed from ana@ph.example's agent via MCP.", at: at(FIVE - HOUR) }] });
  k.item("oldtalk", "alpha", "backlog", { notes: [{ author: ANA, text: "Said last week", at: at(FIVE - 6 * DAY) }] });
  k.shipped("a1", "alpha", { notes: auto });
  k.item("talked", "alpha", "ready-for-testing", { statusEnteredAt: at(FIVE - 4 * DAY), notes: [...auto, { author: ANA, text: "The header is wrong", at: at(FIVE - HOUR) }] });
  k.item("moved", "beta", "ready-for-testing", { statusEnteredAt: at(FIVE - HOUR), notes: auto });
  await k.job.runIfDue();
  const b = await k.job.read(k.admin);
  assert.deepStrictEqual(section(b, "shipped").counts, { changed: 3, shipped: 1 });
  assert.strictEqual(lineOf(b, "shipped", "Alpha").text, "1 shipped, 1 discussed");
  assert.deepStrictEqual(lineOf(b, "shipped", "Alpha").items.map((i) => i.title), ["a1 outcome"]);
  assert.strictEqual(lineOf(b, "shipped", "Beta").text, "1 ready to test");
  const all = JSON.stringify(b);
  for (const t of ["Tests re-run", "Merged to main with", "integration branch", "quiet outcome"]) assert.ok(!all.includes(t), t);
});
test("a merge whose deploy failed is not called shipped until one succeeds", async () => {
  const k = board();
  k.shipped("a1", "alpha", { deployConclusion: "failure" });
  await k.job.runIfDue();
  assert.match(lineOf(await k.job.read(k.admin), "shipped", "Alpha").text, /1 merged, deploy not finished/);
  col("backlogItems").get("a1").deployConclusion = "success";
  k.clock += DAY; await k.job.runIfDue();
  assert.deepStrictEqual(section(await k.job.read(k.admin), "shipped").counts, { changed: 1, shipped: 1 });
});
test("step 4: 25 tickets in 3 projects are all counted, commented or not, in either date form", async () => {
  const k = board();
  const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms), _ts: true });
  for (let n = 0; n < 25; n += 1) k.shipped(`t${n}`, ["alpha", "beta", "gamma"][n % 3], { updatedAt: n % 2 ? at(FIVE - HOUR) : ts(FIVE - HOUR), mergedAt: n % 2 ? at(FIVE - HOUR) : ts(FIVE - HOUR), notes: [{ author: ANA, text: "Looks right", at: at(FIVE - HOUR) }] });
  await k.job.runIfDue();
  const b = await k.job.read(k.admin), lines = section(b, "shipped").lines;
  assert.deepStrictEqual(section(b, "shipped").counts, { changed: 25, shipped: 25 });
  assert.deepStrictEqual(lines.map((l) => [l.label, l.total]), [["Alpha", 9], ["Beta", 8], ["Gamma", 8]]);
  for (const l of lines) assert.strictEqual(l.items.length + l.more, l.total, "what is not named is counted");
  assert.ok(!/only (the )?20|most recently changed/i.test(JSON.stringify(b)));
});
test("step 5: everyone is listed, with nothing in progress when so; a disabled member is not", async () => {
  const k = board();
  k.task("PH-1", { status: "in-progress", assignee: ANA });
  k.item("built", "beta", "backlog", { ownerEmail: LEO, lastFire: { status: "started", at: at(FIVE - 600000) }, buildSession: { status: "running", heartbeatAt: at(FIVE - 60000), phase: "building" } });
  await k.job.runIfDue();
  const b = await k.job.read(k.admin);
  assert.strictEqual(lineOf(b, "working", "Ana Lopes").text, "1 task");
  assert.strictEqual(lineOf(b, "working", "Leo Limited").text, "agents on 1 ticket", "agent work is work");
  assert.strictEqual(lineOf(b, "working", "Nothing in progress").text, "Ben Okafor, Olive Owner, Vic Viewer");
  assert.ok(!JSON.stringify(b).includes("Gone Person"));
});
test("step 6: an earlier day is read unchanged; a day with none, or a date that is not one, says so", async () => {
  const k = board();
  k.shipped("a1", "alpha");
  await k.job.runIfDue();
  const first = await k.job.read(k.admin);
  k.clock += DAY; await k.job.runIfDue();
  const back = await viaMcp(k, k.admin, { date: "2026-12-30" });
  assert.strictEqual(back.text, first.text);
  assert.deepStrictEqual(back.sections, first.sections);
  assert.deepStrictEqual((await viaPage(k, OWNER, { query: { date: "2026-12-30" } })).body.sections, first.sections);
  assert.deepStrictEqual(back.days, ["2026-12-31", "2026-12-30"]);
  for (const date of ["2026-12-01", "2030-01-01", "../x", "last tuesday"]) {
    const none = await viaMcp(k, k.admin, { date });
    assert.strictEqual(none.found, false);
    assert.strictEqual(none.message, `There is no brief for ${date}. The latest is 2026-12-31.`);
  }
});
test("step 7: a very busy day still reads in under a minute, and every count stands", async () => {
  const k = board();
  for (let p = 0; p < 9; p += 1) col("projects").set(`p${p}`, { name: `Project number ${p}` });
  for (let n = 0; n < 120; n += 1) k.shipped(`t${n}`, `p${n % 9}`, { title: `Ticket ${n} with a title that is really quite long and goes on for a while` });
  for (let n = 0; n < 60; n += 1) k.task(`PH-${n}`, { title: `Task ${n} with a long title that goes on`, assignee: [ANA, BEN][n % 2], status: n % 3 ? "backlog" : "in-progress", createdAt: at(FIVE - 20 * DAY), release: "r5" });
  for (let n = 0; n < 30; n += 1) col("leads").set(`l${n}`, { company: { name: `Company ${n}` }, stage: "lead", createdAt: at(FIVE - 40 * DAY), updatedAt: at(FIVE - 40 * DAY) });
  await k.job.runIfDue();
  const b = await k.job.read(k.admin);
  assert.ok(cb.wordsIn(b.text) <= cb.WORDS_MAX, `${cb.wordsIn(b.text)} words`);
  assert.deepStrictEqual(section(b, "shipped").counts, { changed: 120, shipped: 120 });
  assert.strictEqual(section(b, "backlog").headline, "40 tasks");
  assert.strictEqual(section(b, "leads").headline, "No movement, 30 stalled");
});
test("the rest of the brief: waiting on the owner, backlog age at the boundary, the release, leads, concepts", async () => {
  const k = board(), now = k.clock;
  k.item("ask", "alpha", "backlog", { blocked: { reason: "needs-decision", note: "Which?", setBy: "claude", setAt: at(FIVE - DAY) } });
  k.item("try", "alpha", "ready-for-testing", { statusEnteredAt: at(FIVE - HOUR) });
  k.item("bens", "alpha", "ready-for-testing", { statusEnteredAt: at(FIVE - HOUR), routedApproverEmail: BEN });
  k.task("PH-1", { assignee: ANA, createdAt: at(now - 7 * DAY) });       // exactly 7 days: not yet
  k.task("PH-2", { assignee: ANA, createdAt: at(now - 7 * DAY - 1) });
  k.task("PH-3", { createdAt: at(now - 30 * DAY), type: "epic" });
  k.task("PH-4", { status: "ready-for-testing", assignee: OWNER, release: "r5" });
  k.task("PH-5", { status: "done", release: "r5", closedAt: at(FIVE - HOUR), resolution: "completed" });
  col("leads").set("l1", { company: { name: "Contoso" }, stage: "demo", stageChangedAt: at(FIVE - HOUR), createdAt: at(FIVE - 9 * DAY), updatedAt: at(FIVE - HOUR) });
  col("leads").set("l2", { company: { name: "Testco" }, test: true, stage: "lead", createdAt: at(FIVE - HOUR) });
  col("concepts").set("c1", { name: "Voice", createdAt: at(FIVE - 9 * DAY), updatedAt: at(FIVE - HOUR), comments: [{ author: ANA, text: "x", at: at(FIVE - HOUR) }] });
  await k.job.runIfDue();
  const b = await k.job.read(k.admin);
  assert.strictEqual(section(b, "waiting").title, "Waiting on Olive");
  assert.deepStrictEqual(section(b, "waiting").lines.map((l) => [l.label, l.text]), [["To decide", "1"], ["To test", "1"], ["Staff tasks to test", "1"]], "a ticket routed to Ben is not waiting on Olive");
  assert.strictEqual(section(b, "backlog").headline, "1 task");
  assert.strictEqual(lineOf(b, "backlog", "By person").text, "Ana Lopes 1");
  assert.deepStrictEqual([section(b, "release").title, section(b, "release").headline], ["Release: Big One 5.0", "1 of 2 done, 1 outstanding"]);
  assert.strictEqual(section(b, "leads").headline, "0 new, 1 moved, 0 stalled");
  assert.strictEqual(lineOf(b, "concepts", "Active").items[0].note, "1 comment");
});
test("the Dashboard's cards: the sections' own counts, more names, a lead's own address, and quiet empty ones", async () => {
  const k = board();
  await k.job.runIfDue();
  const card = (b, key) => b.cards.find((c) => c.key === key);
  const none = await k.job.read(k.admin, { cards: true });
  assert.deepStrictEqual(none.cards.map((c) => [c.key, c.empty]), [["shipped", "Nothing completed"], ["working", "Nothing in progress"], ["waiting", "Nothing waiting"], ["backlog", "Nothing over 7 days"], ["release", "No staff tasks in it"], ["leads", "No movement"], ["concepts", "No new activity"]]);
  assert.ok(!card(none, "release").progress, "no bar over nothing");
  col("companyBriefs").clear();
  for (let n = 0; n < 8; n += 1) k.shipped(`a${n}`, "alpha", { boardOwnerEmail: n ? OWNER : VIC });
  k.item("b1", "beta", "ready-for-testing", { statusEnteredAt: at(FIVE - HOUR) });
  for (let n = 0; n < 9; n += 1) k.task(`PH-${n}`, { assignee: n % 2 ? ANA : BEN, createdAt: at(FIVE - (10 + n) * DAY), status: n < 3 ? "done" : "backlog", closedAt: n < 3 ? at(FIVE - 5 * DAY) : null, release: "r5" });
  col("leads").set("l/1", { company: { name: "Contoso" }, stage: "lead", createdAt: at(FIVE - 40 * DAY), updatedAt: at(FIVE - 40 * DAY) });
  await k.job.runIfDue();
  const b = await k.job.read(k.admin, { cards: true });
  const shipped = card(b, "shipped"), [alpha, beta] = shipped.groups[0].chips;
  assert.strictEqual(shipped.value, section(b, "shipped").counts.shipped);
  assert.deepStrictEqual([alpha.name, alpha.n, alpha.items.length, alpha.more], ["Alpha", 8, 5, 3], "five names, and the rest counted");
  assert.deepStrictEqual([beta.n, beta.stats], [0, [{ n: 1, label: "ready to test" }]]);
  assert.deepStrictEqual(card(b, "release").progress, { done: 3, total: 9 });
  assert.match(section(b, "release").headline, /^3 of 9 done/);
  const old = card(b, "backlog");
  assert.strictEqual(old.value, 6);
  assert.deepStrictEqual(old.groups[0].chips, [{ name: "Ana Lopes", n: 3 }, { name: "Ben Okafor", n: 3 }]);
  assert.deepStrictEqual(old.groups[1].items.map((i) => i.badge), ["18 days", "17 days", "16 days", "15 days", "14 days"]);
  const lead = card(b, "leads").groups[0];
  assert.deepStrictEqual([lead.label, lead.items[0].url, lead.items[0].badge], ["No activity for 14 days", "#promote/leads?lead=l%2F1", "40 days"]);
  assert.strictEqual(lineOf(b, "leads", "No activity for 14 days").items[0].url, "#promote/leads", "an agent's link is as it was");
  // Cut to the reader like the words: only what they may open, and no card for a section they may not.
  const theirs = await k.job.read(k.viewer, { cards: true });
  assert.strictEqual(card(theirs, "shipped").value, 1);
  assert.ok(!JSON.stringify(theirs.cards).includes("Beta"));
  assert.deepStrictEqual((await k.job.read(k.limited, { cards: true })).cards.map((c) => c.key), ["shipped", "working", "waiting", "backlog", "release"]);
});
test("its documentation page is written once, with the first brief, and then left alone", async () => {
  const k = board(), doc = require("../functions/company-brief-doc");
  col("docCategories").set(doc.CATEGORY, { name: "Engineering Process" });
  await k.job.runIfDue();
  assert.strictEqual(col("docArticles").get(doc.DOC_ID).status, "published");
  col("docArticles").get(doc.DOC_ID).bodyMd = "Edited by the team";
  k.clock += DAY; await k.job.runIfDue();
  assert.strictEqual(col("docArticles").get(doc.DOC_ID).bodyMd, "Edited by the team");
});
test("wired: the pipeline write and the hourly call run it, no browser reads the rows, and it is documented", async () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const index = read("functions/index.js");
  assert.match(index, /exports\.writeCompanyBrief = onDocumentWritten\(\{ document: "systemStatus\/pipeline".*maxInstances: 1, concurrency: 1 \}/);
  assert.match(index.slice(index.indexOf("exports.aceToGa4")), /await companyBriefJob\(\)\.runIfDue\(\);/);
  assert.match(read("firestore.rules"), /match \/companyBriefs\/\{day\} \{ allow read, write: if false; \}/);
  for (const f of ["MCP.md", "README.md", "REQUIREMENTS.md", "claude-plugin/skills/console/SKILL.md"]) assert.match(read(f), /company_brief/, f);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.log(`FAIL  ${name}\n${err && err.stack}`); }
  }
  console.log(failed ? `\n${failed} failed` : `\n${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
