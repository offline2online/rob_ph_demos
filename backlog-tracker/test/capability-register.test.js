// functions/capability-register.js — the capability register (E3rvDXWRIill46CFC5X6): the job
// that keeps it, over the stubbed Firestore, and the MCP tool and Aidan's reader on top of it.
// The model is a stub; no emulator, no credentials, no network.
// Run: node test/capability-register.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { install } = require("./mcp-stubs");
process.env.GCLOUD_PROJECT = "backlog-tracker-e4ed2";
process.env.MCP_PUBLIC_ORIGIN = "https://backlog-tracker-e4ed2.web.app";
const env = install();
const mcp = require("../functions/mcp-server.js");
const ac = require("../functions/aidan-core.js");
const cr = require("../functions/capability-register.js");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const MIN = 60000, quiet = { info() {}, warn() {}, error() {} };
const ADMIN = { email: "admin@ph.example", role: "admin", scopes: ["board.read"] };
const MEMBER = { email: "sam@ph.example", role: "editor", scopes: ["board.read"] };

// A clean board, a clock, and a model that sorts by the words before a colon.
function board() {
  for (const c of ["projects", "backlogItems", "capabilityRegister", "systemStatus", "releases", "goLiveRuns", "releaseAudits", "docArticles", "faqArticles"]) env.store.col(c).clear();
  const k = { clock: Date.parse("2026-12-30T00:00:00Z"), calls: [], broken: null };
  k.sort = async ({ capabilities, batch }) => {
    k.calls.push(batch.map(([id]) => id));
    if (k.broken) throw k.broken;
    return { assignments: batch.map(([, t], i) => {
      const name = t.t.split(":")[0], known = Object.entries(capabilities).find(([, c]) => c.name === name);
      return /^Chore/.test(name) ? { ticket: i + 1, capability: "none", name: "" } : known ? { ticket: i + 1, capability: known[0], name: "" } : { ticket: i + 1, capability: "new", name };
    }) };
  };
  k.reg = cr.createCapabilityRegister({ db: env.db, sort: k.sort, now: () => k.clock, logger: quiet });
  k.project = (id, name, more = {}) => env.store.col("projects").set(id, { name, ...more });
  k.item = (id, projectId, title, status, more = {}) => env.store.col("backlogItems").set(id, { projectId, title, type: "feature", status, createdAt: new Date(k.clock - 90 * MIN), ...more });
  k.live = (id, projectId, title, at, more = {}) => k.item(id, projectId, title, "published-live", { mergedAt: at, deployConclusion: "success", ...more });
  k.status = () => env.store.col("systemStatus").get(cr.STATUS);
  k.lines = async (args, who = ADMIN) => (await k.reg.read(who, args)).projects.flatMap((p) => p.capabilities);
  k.line = async (name, args) => (await k.lines(args)).find((l) => l.startsWith(`${name} |`));
  k.tick = (min = 3) => { k.clock += min * MIN; return k.reg.run(); };
  k.project("alpha", "Alpha"); k.project("beta", "Beta"); k.project("empty", "Empty");
  return k;
}
const tool = async (args, session = ADMIN) => {
  const out = await mcp.__test.TOOLS.find((t) => t.name === "get_capability_register").run(args, session);
  return out.isError ? { error: out.content[0].text } : { size: out.content[0].text.length, ...JSON.parse(out.content[0].text) };
};

test("step 1: a merged ticket shows as delivered, but only once its deploy has finished", async () => {
  const k = board();
  k.item("t1", "alpha", "Booking: by the hour", "ready-to-publish");
  await k.tick();
  assert.match(await k.line("Booking"), /^Booking \| in progress \| tickets: t1 \| help: none yet \| doc: none yet$/);
  k.live("t1", "alpha", "Booking: by the hour", new Date(k.clock).toISOString(), { deployConclusion: "pending" });
  const before = JSON.stringify(k.status());
  assert.deepStrictEqual(await k.tick(), { skipped: "deploy running" });
  assert.strictEqual(JSON.stringify(k.status()), before, "nothing is written while the deploy runs");
  env.store.col("backlogItems").get("t1").deployConclusion = "success";
  assert.strictEqual((await k.tick()).updated, true, "the next run after the deploy");
  assert.match(await k.line("Booking"), /^Booking \| delivered 2026-12-30 \| tickets: t1 \| help: missing \| doc: missing$/);
  assert.strictEqual(k.calls.length, 1, "a ticket is sorted once, for good");
  assert.deepStrictEqual(await k.tick(), { skipped: "nothing new" });
  // Shipped without a deployment: delivered too. A deploy stuck for hours holds nothing up.
  k.item("t2", "alpha", "Guide: first", "archived", { noDeploymentRequired: true, statusEnteredAt: new Date(k.clock) });
  k.live("t3", "beta", "Stuck: one", new Date(k.clock - 4 * 60 * MIN).toISOString(), { deployConclusion: "pending" });
  await k.tick(24 * 60);
  assert.match(await k.line("Guide"), /delivered/);
  assert.match(await k.line("Stuck"), /in progress/, "never called delivered on a deploy that did not succeed");
  k.live("t4", "beta", "Stuck: two", new Date(k.clock).toISOString());
  k.item("t5", "beta", "Later: x", "backlog");
  await k.tick(24 * 60);
  assert.match(await k.line("Stuck"), /delivered/, "a later deploy that succeeded carried it");
});

test("step 2: a failed update is on the register with the last good time, throws nothing, and the next merge recovers", async () => {
  const k = board();
  k.live("t1", "alpha", "Booking: one", "2026-12-01T00:00:00.000Z");
  k.item("t2", "alpha", "Reports: one", "ready-to-publish");
  await k.tick();
  const good = k.status().lastGoodAt;
  k.broken = Object.assign(new Error("secret detail sk-123"), { status: 529 });
  k.item("t3", "alpha", "Alerts: one", "ready-for-testing");
  assert.match((await k.tick()).failed, /model did not answer/);
  let out = await k.reg.read(ADMIN);
  assert.strictEqual(out.updateFailed.reason, "The model did not answer, so new tickets were not sorted.");
  assert.ok(out.updated.includes(good) && !JSON.stringify(k.status()).includes("sk-123"));
  assert.match(await k.line("Booking"), /delivered/, "the last good lines are still served");
  assert.deepStrictEqual(out.projects.find((p) => p.id === "alpha").notSortedYet.newest, ["Alerts: one | in progress | t3"], "the new ticket is not hidden");
  assert.deepStrictEqual(await k.tick(), { skipped: "nothing new" }, "no hammering");
  k.broken = null;
  env.store.col("backlogItems").set("t2", { ...env.store.col("backlogItems").get("t2"), status: "published-live", mergedAt: new Date(k.clock).toISOString(), deployConclusion: "success" });
  await k.tick();
  out = await k.reg.read(ADMIN);
  assert.ok(!out.updateFailed && !out.updated.includes(good));
  assert.match(await k.line("Reports"), /delivered/);
  assert.match(await k.line("Alerts"), /in progress/);
  // With no new merge it tries again by itself.
  k.broken = new Error("bad answer");
  k.item("t4", "alpha", "Exports: one", "backlog");
  await k.tick(); k.broken = null; await k.tick(11);
  assert.match(await k.line("Exports"), /planned/);
});

test("step 2, a bad record: noted by its id, its last good line kept, and gone once it is put right", async () => {
  const k = board();
  k.item("t1", "alpha", "Booking: one", "backlog");
  await k.tick();
  env.store.col("backlogItems").get("t1").title = 42;
  k.item("t2", "alpha", "Reports: one", "backlog");
  assert.match((await k.tick()).failed, /1 ticket has no readable title or project \(t1\)/);
  assert.match(await k.line("Booking"), /planned/);
  assert.match(await k.line("Reports"), /planned/, "the other tickets are not held up");
  env.store.col("backlogItems").get("t1").title = "Booking: one";
  await k.tick();
  assert.strictEqual((await k.reg.read(ADMIN)).updateFailed, undefined);
  // The board cannot be read at all: noted, nothing thrown, tried again after ten minutes.
  const down = cr.createCapabilityRegister({ db: { collection: (n) => { if (n === "backlogItems") throw new Error("unavailable"); return env.db.collection(n); } }, sort: k.sort, now: () => k.clock, logger: quiet });
  assert.deepStrictEqual(await down.run(), { failed: "error" });
  assert.match((await k.reg.read(ADMIN)).updateFailed.reason, /could not read or save/);
  assert.deepStrictEqual(await k.tick(3), { skipped: "waiting to retry" });
  await k.tick(10);
  assert.strictEqual((await k.reg.read(ADMIN)).updateFailed, undefined);
});

test("step 2: nothing in the release path knows the register: a job of its own, one at a time", () => {
  const root = path.join(__dirname, "..", ".."), read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  for (const f of ["backlog-tracker/scripts/run-backlog-automation.js", ".github/workflows/deploy-backlog-tracker.yml", ".github/workflows/backlog-automation.yml"]) assert.ok(!/capability-?register/i.test(read(f)), f);
  assert.match(read("backlog-tracker/functions/index.js"), /exports\.updateCapabilityRegister = onDocumentWritten\(\{ document: "systemStatus\/pipeline".*maxInstances: 1, concurrency: 1 \}/);
});

test("step 3: the whole register is one compact call with every project; project and keyword cut it", async () => {
  const k = board();
  for (let p = 0; p < 8; p += 1) {
    k.project(`p${p}`, `Project number ${p}`);
    for (let c = 0; c < 40; c += 1) for (let n = 0; n < 5; n += 1) k.live(`p${p}c${c}n${n}abcdefghijkl`, `p${p}`, `Capability with a long name ${c}: part ${n}`, "2026-12-01T00:00:00.000Z");
  }
  k.live("one", "alpha", "Booking: by the hour", "2026-12-01T00:00:00.000Z");
  k.live("two", "beta", "Reports: booking totals", "2026-12-01T00:00:00.000Z");
  while ((await k.tick()).updated && k.status().unsorted);
  const all = await tool({});
  assert.ok(all.size <= cr.FULL_CHARS, `${all.size} characters`);
  assert.deepStrictEqual(all.projects.map((p) => p.id).sort(), ["alpha", "beta", "empty", "p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
  assert.strictEqual(all.projects.find((p) => p.id === "empty").note, "No capabilities recorded.");
  const p0 = all.projects.find((p) => p.id === "p0");
  for (let c = 0; c < 40; c += 1) assert.ok(JSON.stringify(p0).includes(`Capability with a long name ${c}`), "every capability is named, whatever detail is cut");
  const one = await tool({ projectId: "p0" });
  assert.deepStrictEqual([one.projects.length, one.projects[0].capabilities.length], [1, 40]);
  assert.ok(one.projects[0].capabilities.every((l) => /tickets: (\S+ ){4}\S+ \|/.test(l)), "every ticket id");
  const word = await tool({ keyword: "BOOKING" });
  assert.deepStrictEqual(word.projects.map((p) => [p.id, p.capabilities.length]), [["alpha", 1], ["beta", 1]], "by the capability's name or a ticket's title");
  const none = await tool({ keyword: "teleport" });
  assert.deepStrictEqual([none.projects, /Nothing on the register matches/.test(none.note)], [[], true]);
  assert.match((await tool({ projectId: "nope" })).error, /No project with id nope/);
  assert.match((await tool({ keyword: 7 })).error, /must be a string/);
});

test("step 4: Aidan reads the same register with the same tool", async () => {
  const k = board();
  k.live("one", "alpha", "Booking: by the hour", "2026-12-01T00:00:00.000Z");
  await k.tick();
  const reader = mcp.consoleReader(ac.CONSOLE_READ_TOOLS);
  assert.ok(reader.tools().some((t) => t.name === "get_capability_register"));
  const { size, ...mine } = await tool({ projectId: "alpha" });
  assert.deepStrictEqual(JSON.parse((await reader.read("get_capability_register", { projectId: "alpha" })).text), mine);
  assert.match(ac.CONSOLE_PLAN_SYSTEM, /the first read is get_capability_register/);
  const plan = ac.cleanConsolePlan({ changeRequested: false, reads: [{ tool: "get_capability_register", args: "{\"projectId\":\"alpha\"}" }], script: "", insight: "", insightParams: "{}", reason: "x" }, { done: [], codeModeDone: false, scriptCovers: true });
  assert.deepStrictEqual(plan.reads.map((r) => [r.tool, r.args]), [["get_capability_register", { projectId: "alpha" }]]);
});

test("step 5: a link only from a record that ties the page to the capability, else missing", async () => {
  const k = board();
  k.live("one", "alpha", "Booking: by the hour", "2026-12-01T00:00:00.000Z");
  const art = (id, more) => env.store.col("faqArticles").set(id, { title: "How booking works", status: "published", projectId: null, ...more });
  art("near", {}); art("other", { title: "Booking", projectId: "beta" });
  await k.tick();
  assert.match(await k.line("Booking"), /help: missing \| doc: missing$/, "a similar title or another project's page is no link");
  art("mine", { sourceItemId: "one" });
  await k.tick(24 * 60);
  assert.match(await k.line("Booking"), /help: mine \| doc: missing$/);
  art("mine", { sourceItemId: "one", hiddenFromWebsite: true });
  env.store.col("goLiveRuns").set("release-r1", { kind: "release", targetId: "r1", projectIds: ["alpha"] });
  env.store.col("docArticles").set("golive-release-r1-capability-booking", { title: "Bookings", status: "draft" });
  env.store.col("releaseAudits").set("r1", { coverage: [{ capability: "Book", pages: ["capability-booking"], articleIds: ["gone", "near"] }] });
  await k.tick(24 * 60);
  assert.match(await k.line("Booking"), /help: near \| doc: missing$/, "a draft page and a hidden article are no links");
  env.store.col("docArticles").get("golive-release-r1-capability-booking").status = "published";
  await k.tick(24 * 60);
  assert.match(await k.line("Booking"), /doc: golive-release-r1-capability-booking$/);
});

test("step 6: planned, in progress and delivered; a dropped ticket is not on it", async () => {
  const k = board();
  k.item("a", "alpha", "Wishes: one", "backlog");
  k.item("b", "alpha", "Building: one", "backlog", { buildAttemptId: "x", lastFire: { status: "started", buildAttemptId: "x", at: new Date(k.clock) }, buildSession: { attemptId: "x", status: "started", heartbeatAt: new Date() } });
  k.item("c", "alpha", "Testing: one", "ready-for-testing");
  k.live("d", "alpha", "Booking: one", "2026-11-01T00:00:00.000Z"); k.item("e", "alpha", "Booking: two", "ready-for-testing"); k.item("f", "alpha", "Booking: three", "backlog");
  k.item("g", "alpha", "Dropped: one", "archived"); k.item("h", "alpha", "Flaky test: TC-1", "backlog"); k.item("i", "alpha", "Chore: tidy", "backlog");
  k.item("j", "alpha", "Lone fix: one", "backlog", { type: "bug" });
  await k.tick();
  const lines = await k.lines();
  assert.deepStrictEqual(lines.map((l) => l.split(" | ").slice(0, 2).join(" | ")), ["Booking | delivered 2026-11-01 (+1 in progress, +1 planned)", "Building | in progress", "Testing | in progress", "Wishes | planned"]);
  assert.ok(!k.calls.flat().includes("h"), "a flaky-test report is not worth asking about");
  k.item("a", "alpha", "Wishes: one", "archived");
  await k.tick();
  assert.strictEqual(await k.line("Wishes"), undefined, "archived without going live: gone within one run");
  env.store.col("backlogItems").delete("c");
  await k.tick();
  assert.strictEqual(await k.line("Testing"), undefined, "deleted: gone too");
});

test("a member sees only their projects, and no one else's ticket titles", async () => {
  const k = board();
  k.project("alpha", "Alpha", { memberEmails: [MEMBER.email] }); k.project("beta", "Beta", { memberEmails: [] });
  k.live("one", "alpha", "Booking: secret wording", "2026-12-01T00:00:00.000Z"); k.live("two", "beta", "Reports: x", "2026-12-01T00:00:00.000Z");
  await k.tick();
  k.broken = new Error("x"); k.item("three", "alpha", "Private title: x", "backlog"); await k.tick();
  const out = await tool({}, MEMBER);
  assert.deepStrictEqual(out.projects.map((p) => p.id), ["alpha"]);
  assert.ok(!/secret wording|Private title/.test(JSON.stringify(out)) && !/Private title/.test(JSON.stringify(k.status())));
  assert.deepStrictEqual((await tool({ keyword: "wording" }, MEMBER)).projects, [], "a hidden title is not findable either");
  assert.match((await tool({ projectId: "beta" }, MEMBER)).error, /No project with id beta/);
});

test("the model only sorts: an unknown answer leaves the ticket to be asked again, then it joins Other changes", () => {
  const reg = { capabilities: { booking: { name: "Booking" } }, tickets: {} }, batch = [["a", { t: "A" }], ["b", { t: "B", b: 1 }], ["c", { t: "C" }]];
  cr.applyAssignments(reg, batch, { assignments: [{ ticket: 1, capability: "made-up", name: "" }, { ticket: 2, capability: "new", name: "A fix" }, { ticket: 3, capability: "new", name: "Two\nlines | piped" }] });
  assert.deepStrictEqual(batch.map(([, t]) => t.c), [undefined, "-", "two-lines-piped"]);
  assert.strictEqual(reg.capabilities["two-lines-piped"].name, "Two lines piped");
  const fix = [["f", { t: "F", b: 1 }], ["g", { t: "G" }]];
  cr.applyAssignments(reg, fix, { assignments: [{ ticket: 1, capability: "new", name: "Exports" }, { ticket: 2, capability: "new", name: "Exports" }] });
  assert.deepStrictEqual(fix.map(([, t]) => t.c), ["exports", "exports"], "a fix listed before the feature that names its capability joins it");
  for (let i = 0; i < 2; i += 1) cr.applyAssignments(reg, batch.slice(0, 1), { assignments: [] });
  assert.strictEqual(batch[0][1].c, "other-changes");
  assert.throws(() => cr.applyAssignments(reg, batch, { nope: 1 }));
  for (let i = 0; i < 60; i += 1) cr.applyAssignments(reg, [[`n${i}`, { t: "x" }]], { assignments: [{ ticket: 1, capability: "new", name: `Name ${i}` }] });
  assert.ok(Object.keys(reg.capabilities).length <= cr.MAX_CAPABILITIES + 1);
});

test("agents are told to check it before raising a ticket", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  assert.match(mcp.__test.SERVER_INSTRUCTIONS, /Before a ticket: get_capability_register/);
  assert.match(mcp.__test.TOOLS.find((t) => t.name === "create_backlog_item").description, /First check get_capability_register/);
  for (const f of ["ROUTINE_INSTRUCTIONS.md", "START-HERE.md", "MCP.md", "REQUIREMENTS.md", "README.md", "claude-plugin/skills/console/SKILL.md"]) assert.match(read(f), /get_capability_register/, f);
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok - ${name}`); } catch (err) { failed += 1; console.error(`FAIL - ${name}\n${err && err.stack}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
