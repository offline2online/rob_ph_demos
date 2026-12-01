// Guided agent console set-up over MCP (functions/agent-console.js, ticket
// Iy12WbNxNIyVT1wsXfrg): the pure stage / membership / live-check helpers,
// then the whole flow through the real MCP server with the Firebase SDKs
// stubbed (test/mcp-stubs.js) — the nudge in whoami, initialize and the first
// tool call; setup_my_agent_console; the Routine step; the live check; and
// the nudge stopping. Also keeps skill-sources/agent-console-onboarding.md and
// the bundled ONBOARDING_SKILL_MD the same text.
//   node agent-console.test.js
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { install, makeReq, makeRes } = require("./mcp-stubs");

const env = install();
const mcp = require("../functions/mcp-server.js");
const ac = require("../functions/agent-console.js");
const handler = env.captured.requestHandler;

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`FAIL  ${name}\n      ${err && err.message}`); }
}
async function call(opts) { const req = makeReq(opts); const res = makeRes(); await handler(req, res); return res; }

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const DEE = "dee@ph.example";     // staff, uses the Staff Kanban, no agent board
const ADA = "ada@ph.example";     // admin
const VIC = "vic@ph.example";     // viewer
const OLD = "old@ph.example";     // already using the agent board (bound, owns agent tickets)
function signIn(email) {
  const token = `idtoken-${email}`;
  env.authState.idTokens.set(token, { uid: `uid-${email}`, email, email_verified: true });
  env.authState.users.set(email, { uid: `uid-${email}`, email, customClaims: {} });
  return token;
}
async function connect(email, scope = "board.read board.write") {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const reg = await call({ method: "POST", path: "/mcp/register", body: { client_name: "Claude", redirect_uris: [REDIRECT] } });
  const clientId = reg.body.client_id;
  const done = await call({ method: "POST", path: "/mcp/authorize/complete", body: { idToken: signIn(email), clientId, redirectUri: REDIRECT, state: "s", codeChallenge: challenge, codeChallengeMethod: "S256", scope } });
  const code = new URL(done.body.redirect).searchParams.get("code");
  const tok = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT } });
  assert.ok(tok.body.access_token, `token for ${email}`);
  return tok.body.access_token;
}
async function rpc(token, method, params) {
  return call({ method: "POST", path: "/mcp", headers: { authorization: `Bearer ${token}` }, body: { jsonrpc: "2.0", id: 1, method, params } });
}
async function tool(token, name, args = {}) {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  return r.body.result;
}
const json = (result) => JSON.parse(result.content[0].text);
const lastText = (result) => result.content[result.content.length - 1].text;

function seed() {
  const users = env.store.col("consoleUsers");
  users.set(DEE, { email: DEE, role: "editor", displayName: "Dee" });
  users.set(ADA, { email: ADA, role: "admin", displayName: "Ada" });
  users.set(VIC, { email: VIC, role: "viewer", displayName: "Vic" });
  users.set(OLD, { email: OLD, role: "editor", displayName: "Old" });
  const projects = env.store.col("projects");
  projects.set("p-console", { name: "Backlog Tracker & FAQs", memberEmails: [ADA] });
  projects.set("p-dsp", { name: "Display Types", memberEmails: [DEE, ADA] });
  projects.set("p-gone", { name: "Gone", archived: true, memberEmails: [] });
  projects.set("p-other", { name: "Nothing of Dee's", memberEmails: [] });
  const tasks = env.store.col("kanbanTasks");
  tasks.set("PH-1", { key: "PH-1", title: "Tidy the FAQ", type: "task", status: "in-progress", assignee: DEE, project: "p-console" });
  tasks.set("PH-2", { key: "PH-2", title: "Shared one", type: "task", status: "backlog", assignee: [ADA, DEE], project: "p-dsp" });
  tasks.set("PH-3", { key: "PH-3", title: "Old project", type: "task", status: "done", assignee: DEE, project: "p-gone" });
  tasks.set("PH-4", { key: "PH-4", title: "Missing project", type: "task", status: "backlog", assignee: DEE, project: "p-nowhere" });
  tasks.set("PH-5", { key: "PH-5", title: "Someone else's", type: "task", status: "backlog", assignee: ADA, project: "p-other" });
  env.store.col("routineBindings").set(OLD, { email: OLD, fireUrl: "https://api.anthropic.com/v1/claude_code/routines/trig_old/fire", token: "sk-ant-old" });
  env.store.col("backlogItems").set("old-1", { projectId: "p-dsp", title: "Old's ticket", status: "backlog", ownerEmail: OLD, boardOwnerEmail: OLD });
}

(async () => {
  // ── pure ─────────────────────────────────────────────────────────────────
  await test("the repo copy of the skill and the bundled text are the same", () => {
    const md = fs.readFileSync(path.join(__dirname, "..", "skill-sources", "agent-console-onboarding.md"), "utf8");
    assert.strictEqual(ac.ONBOARDING_SKILL_MD, md);
    assert.match(md, /^---\nname: agent-console-onboarding\n/);
    for (const w of ["setup_my_agent_console", "get_routine_setup_instructions", "set_my_routine_binding", "check_my_agent_console", "Send to Agent", "Ready for Dev", "one step at a time"]) {
      assert.ok(md.includes(w), `the skill mentions ${w}`);
    }
    // Every tool the skill names is a real tool.
    const names = new Set(mcp.__test.TOOLS.map((t) => t.name));
    for (const w of md.match(/\b[a-z]+(?:_[a-z]+)+\b/g) || []) assert.ok(names.has(w), `the skill names ${w}, which is not a tool`);
  });

  await test("setupStage: setup, routine, live check, then nothing; active users aren't nagged", () => {
    assert.strictEqual(ac.setupStage({}, {}), "setup");
    assert.strictEqual(ac.setupStage({}, { hasBinding: true }), "setup");
    assert.strictEqual(ac.setupStage({}, { hasBinding: true, ownsAgentTickets: true }), null);
    assert.strictEqual(ac.setupStage({ setUpAt: new Date() }, {}), "routine");
    assert.strictEqual(ac.setupStage({ setUpAt: new Date() }, { hasBinding: true }), "live-check");
    assert.strictEqual(ac.setupStage({ setUpAt: new Date(), liveCheck: { passedAt: new Date() } }, { hasBinding: true }), null);
    assert.strictEqual(ac.setupStage({ completedAt: new Date() }, {}), null);
    assert.strictEqual(ac.setupNudge("setup").nudge, "Want me to set up your agent console?");
    assert.strictEqual(ac.setupNudge(null), null);
  });

  await test("eligible: writers who aren't admins", () => {
    assert.strictEqual(ac.eligible({ email: DEE, role: "editor", scopes: ["board.read", "board.write"] }), true);
    assert.strictEqual(ac.eligible({ email: ADA, role: "admin", scopes: ["board.read", "board.write"] }), false);
    assert.strictEqual(ac.eligible({ email: VIC, role: "viewer", scopes: ["board.read"] }), false);
  });

  await test("kanbanProjectIds and membershipPlan", () => {
    const ids = ac.kanbanProjectIds([
      { assignee: DEE, project: "b" }, { assignee: ["x@ph.example", DEE.toUpperCase()], project: "a" },
      { assignee: DEE, project: "b" }, { assignee: "x@ph.example", project: "c" }, { assignee: DEE, project: "" },
      { assignee: DEE, project: "bad/id" }, { assignee: DEE, project: "d", deleted: true },
    ], DEE);
    assert.deepStrictEqual(ids, ["a", "b"]);
    const plan = ac.membershipPlan(["a", "b", "c", "d"], new Map([["a", { memberEmails: [] }], ["b", { memberEmails: [DEE] }], ["c", { archived: true }]]), DEE);
    assert.deepStrictEqual(plan.add, ["a"]);
    assert.deepStrictEqual(plan.already, ["b"]);
    assert.deepStrictEqual(plan.skipped.map((s) => s.id), ["c", "d"]);
  });

  await test("liveCheckFrom: sent, fired, rolled up, built", () => {
    const none = ac.liveCheckFrom([], new Map(), DEE);
    assert.strictEqual(none.passed, false);
    assert.match(none.next, /Send to Agent/);
    const item = { id: "i1", title: "Do it", kanbanKey: "PH-1", ownerEmail: DEE, status: "backlog" };
    const sent = ac.liveCheckFrom([item], new Map([["PH-1", { agentTickets: [{ id: "i1", projectId: "p" }], agentTotal: 1, agentDone: 0 }]]), DEE);
    assert.deepStrictEqual([sent.sent, sent.fired, sent.rolledUp, sent.built, sent.passed], [true, false, true, false, false]);
    assert.match(sent.next, /Ready for Dev/);
    const fired = ac.liveCheckFrom([Object.assign({}, item, { lastFire: { status: "started" } })], new Map([["PH-1", { agentTickets: [{ id: "i1" }], agentTotal: 1, agentDone: 0 }]]), DEE);
    assert.strictEqual(fired.passed, true);
    assert.match(fired.next, /0 of 1 built/);
    // Someone else's ticket never counts.
    assert.strictEqual(ac.liveCheckFrom([Object.assign({}, item, { ownerEmail: OLD, lastFire: { status: "started" } })], new Map(), DEE).sent, false);
  });

  await test("versionNewer", () => {
    assert.strictEqual(ac.versionNewer("1.10.0", "1.2.0"), true);
    assert.strictEqual(ac.versionNewer("1.0.0", "1.0.0"), false);
    assert.strictEqual(ac.versionNewer("1.0.0", undefined), true);
  });

  // ── through the MCP server ───────────────────────────────────────────────
  seed();
  const dee = await connect(DEE);

  await test("a connected staff member with no board is nudged in whoami and at initialize", async () => {
    const who = json(await tool(dee, "whoami"));
    assert.ok(who.agentConsoleSetup, "whoami carries agentConsoleSetup");
    assert.strictEqual(who.agentConsoleSetup.needed, "setup");
    assert.strictEqual(who.agentConsoleSetup.nudge, "Want me to set up your agent console?");
    assert.strictEqual(who.agentConsoleSetup.skill, "agent-console-onboarding");
    const init = (await rpc(dee, "initialize", { protocolVersion: "2025-06-18", capabilities: {} })).body.result.instructions;
    assert.ok(init.startsWith(ac.instructionsFor("setup")), "the set-up nudge leads the instructions");
    assert.ok(init.includes("Want me to set up your agent console?"));
    assert.ok(init.endsWith(mcp.__test.SERVER_INSTRUCTIONS));
  });

  await test("the first tool call of a session carries the nudge as its own trailing block, once", async () => {
    const first = await tool(dee, "list_projects");
    assert.ok(first.content.length >= 2, "a trailing block was added");
    JSON.parse(first.content[0].text); // the result itself is untouched
    assert.match(lastText(first), /Want me to set up your agent console\?/);
    assert.ok(env.store.col("consoleUsers").get(DEE).agentConsole.lastNudgedAt, "the throttle is stamped");
    const second = await tool(dee, "list_projects");
    assert.strictEqual(second.content.length, 1, "not again in the same session");
    // A new session hours later is nudged again.
    env.store.col("consoleUsers").get(DEE).agentConsole.lastNudgedAt = new Date(Date.now() - ac.NUDGE_EVERY_MS - 1000);
    assert.match(lastText(await tool(dee, "list_projects")), /agent console/);
  });

  await test("admins and viewers are not nudged; someone already using the board isn't either", async () => {
    const ada = await connect(ADA);
    assert.strictEqual(json(await tool(ada, "whoami")).agentConsoleSetup, null);
    assert.strictEqual((await tool(ada, "list_projects")).content.length, 1);
    const vic = await connect(VIC, "board.read");
    assert.strictEqual(json(await tool(vic, "whoami")).agentConsoleSetup, null);
    const old = await connect(OLD);
    assert.strictEqual(json(await tool(old, "whoami")).agentConsoleSetup, null);
    assert.strictEqual((await tool(old, "list_projects")).content.length, 1);
    const init = (await rpc(old, "initialize", { protocolVersion: "2025-06-18", capabilities: {} })).body.result.instructions;
    assert.strictEqual(init, mcp.__test.SERVER_INSTRUCTIONS);
  });

  await test("setup_my_agent_console: board, memberships from Kanban tickets, Group by Epic, the skill", async () => {
    const out = json(await tool(dee, "setup_my_agent_console"));
    assert.strictEqual(out.alreadySetUp, false);
    assert.strictEqual(out.groupBy, "epic");
    assert.deepStrictEqual(out.memberships.added.map((p) => p.id), ["p-console"]);
    assert.deepStrictEqual(out.memberships.already.map((p) => p.id), ["p-dsp"]);
    assert.deepStrictEqual(out.memberships.skipped.map((p) => p.id).sort(), ["p-gone", "p-nowhere"]);
    assert.ok(env.store.col("projects").get("p-console").memberEmails.includes(DEE));
    assert.ok(!(env.store.col("projects").get("p-other").memberEmails || []).includes(DEE), "only projects where they hold Kanban tickets");
    assert.strictEqual(env.store.col("projects").get("p-nowhere"), undefined, "no phantom project");
    const row = env.store.col("consoleUsers").get(DEE);
    assert.ok(row.agentConsole.setUpAt);
    assert.strictEqual(row.agentConsole.groupBy, "epic");
    assert.deepStrictEqual(row.agentConsole.projectIds, ["p-console", "p-dsp"]);
    assert.strictEqual(row.role, "editor", "the rest of the row is untouched");
    assert.strictEqual(out.routine.hasRoutineBinding, false);
    assert.match(out.routine.next, /get_routine_setup_instructions/);
    const skill = env.store.col("skills").get("agent-console-onboarding");
    assert.ok(skill, "the onboarding skill is in the library");
    assert.strictEqual(skill.slug, "agent-console-onboarding");
    assert.strictEqual(skill.files[0].content, ac.ONBOARDING_SKILL_MD);
    assert.strictEqual(out.skill.library, "added");
    // Safe to run again.
    const again = json(await tool(dee, "setup_my_agent_console"));
    assert.strictEqual(again.alreadySetUp, true);
    assert.deepStrictEqual(again.memberships.added, []);
    assert.strictEqual(again.skill.library, "present");
    assert.strictEqual(env.store.col("projects").get("p-console").memberEmails.filter((e) => e === DEE).length, 1);
  });

  await test("a person's edit to the skill is never overwritten; an older server copy is upgraded", async () => {
    const skills = env.store.col("skills");
    skills.set("agent-console-onboarding", Object.assign({}, skills.get("agent-console-onboarding"), { version: "0.9.0", lastWriteVia: "console", files: [{ path: "SKILL.md", content: "edited" }] }));
    assert.strictEqual(await ac.ensureOnboardingSkill(() => require("firebase-admin/firestore").getFirestore(), require("firebase-admin/firestore").FieldValue), "present");
    assert.strictEqual(skills.get("agent-console-onboarding").files[0].content, "edited");
    skills.set("agent-console-onboarding", Object.assign({}, skills.get("agent-console-onboarding"), { lastWriteVia: "agent-console" }));
    assert.strictEqual(await ac.ensureOnboardingSkill(() => require("firebase-admin/firestore").getFirestore(), require("firebase-admin/firestore").FieldValue), "upgraded");
    assert.strictEqual(skills.get("agent-console-onboarding").files[0].content, ac.ONBOARDING_SKILL_MD);
  });

  await test("after set-up, the nudge names the next step: the Routine", async () => {
    const who = json(await tool(dee, "whoami"));
    assert.strictEqual(who.agentConsoleSetup.needed, "routine");
    assert.match(who.agentConsoleSetup.nudge, /isn't finished/);
    // The Routine step at initialize is the existing Routine walkthrough.
    const init = (await rpc(dee, "initialize", { protocolVersion: "2025-06-18", capabilities: {} })).body.result.instructions;
    assert.ok(init.startsWith(mcp.__test.ROUTINE_SETUP_INSTRUCTIONS));
    const res = await tool(dee, "set_my_routine_binding", { fireUrl: "https://api.anthropic.com/v1/claude_code/routines/trig_dee/fire", token: "sk-ant-dee-token" });
    assert.strictEqual(json(res).registered, true);
    assert.strictEqual(json(await tool(dee, "whoami")).agentConsoleSetup.needed, "live-check");
  });

  await test("check_my_agent_console walks the live check and completes set-up; the nudge then stops", async () => {
    let chk = json(await tool(dee, "check_my_agent_console"));
    assert.strictEqual(chk.complete, false);
    assert.strictEqual(chk.board.setUp, true);
    assert.deepStrictEqual(chk.memberships.map((p) => p.id), ["p-console", "p-dsp"]);
    assert.strictEqual(chk.routine.hasRoutineBinding, true);
    assert.strictEqual(chk.liveCheck.sent, false);
    assert.match(chk.next, /Send to Agent/);
    // Dee clicks Send to Agent on PH-1 (functions/kanban-agent.js does this).
    env.store.col("backlogItems").set("dee-1", { projectId: "p-console", title: "Tidy the FAQ", status: "backlog", ownerEmail: DEE, boardOwnerEmail: DEE, kanbanKey: "PH-1" });
    const t = env.store.col("kanbanTasks").get("PH-1");
    env.store.col("kanbanTasks").set("PH-1", Object.assign({}, t, { agentTickets: [{ id: "dee-1", projectId: "p-console" }], agentTotal: 1, agentDone: 0 }));
    chk = json(await tool(dee, "check_my_agent_console"));
    assert.deepStrictEqual([chk.liveCheck.sent, chk.liveCheck.fired, chk.liveCheck.rolledUp, chk.liveCheck.passed], [true, false, true, false]);
    assert.match(chk.next, /Ready for Dev/);
    assert.ok(json(await tool(dee, "whoami")).agentConsoleSetup, "still nudged until the live check passes");
    // Dee clicks Ready for Dev; their Routine starts a session (functions/index.js lastFire).
    env.store.col("backlogItems").set("dee-1", Object.assign({}, env.store.col("backlogItems").get("dee-1"), { lastFire: { status: "started", at: new Date() } }));
    chk = json(await tool(dee, "check_my_agent_console"));
    assert.strictEqual(chk.complete, true);
    assert.strictEqual(chk.liveCheck.passed, true);
    assert.strictEqual(chk.liveCheck.kanbanKey, "PH-1");
    const row = env.store.col("consoleUsers").get(DEE);
    assert.ok(row.agentConsole.liveCheck.passedAt);
    assert.ok(row.agentConsole.completedAt);
    assert.strictEqual(row.agentConsole.groupBy, "epic", "the earlier set-up fields are kept");
    // The nudge stops: whoami, initialize and the first tool call.
    assert.strictEqual(json(await tool(dee, "whoami")).agentConsoleSetup, null);
    const init = (await rpc(dee, "initialize", { protocolVersion: "2025-06-18", capabilities: {} })).body.result.instructions;
    assert.strictEqual(init, mcp.__test.SERVER_INSTRUCTIONS);
    row.agentConsole.lastNudgedAt = new Date(0);
    assert.strictEqual((await tool(dee, "list_projects")).content.length, 1);
    // A later check records the build rolling up (agentDone).
    env.store.col("kanbanTasks").set("PH-1", Object.assign({}, env.store.col("kanbanTasks").get("PH-1"), { agentDone: 1 }));
    chk = json(await tool(dee, "check_my_agent_console"));
    assert.strictEqual(chk.liveCheck.built, true);
    assert.strictEqual(env.store.col("consoleUsers").get(DEE).agentConsole.liveCheck.built, true);
  });

  await test("setup_my_agent_console is board.write; a viewer is refused", async () => {
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "setup_my_agent_console").scope, "board.write");
    const vic = await connect(VIC, "board.read");
    const res = await tool(vic, "setup_my_agent_console");
    assert.strictEqual(res.isError, true);
    assert.ok(!(env.store.col("consoleUsers").get(VIC).agentConsole), "nothing written for a viewer");
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  for (const [name, err] of failures) console.log(`\n--- ${name}\n${err && err.stack ? err.stack : err}`);
  process.exit(failures.length ? 1 : 0);
})();
