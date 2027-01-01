// Staff Kanban on the server (functions/kanban.js) through the real MCP
// server, with the Firebase SDKs stubbed (test/mcp-stubs.js): the KB-MCP-1
// tools over JSON-RPC as an editor and as a viewer, the testing hand-off,
// keys from the counter, mentions, the member directory, and the voice agent
// fill with Claude stubbed. Also checks functions/kanban-core.js is the
// generated copy of public/js/kanban/kanban-core.js.
//   node kanban-mcp.test.js
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const path = require("path");
const { install, makeReq, makeRes } = require("./mcp-stubs");
const core = require("../functions/kanban-core");

const env = install();
const mcp = require("../functions/mcp-server.js");
const kanban = require("../functions/kanban.js");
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
const SAM = "sam@ph.example", KIT = "kit@ph.example", ROB = "owner@example.com", HUY = "huy.le@ph.example";
// The account owner and their second sign-in address are recognised by
// custom claims (scripts/set-owner-claim.js), never by an address in code.
const ROB_ALIAS = "owner.alias@example.com";
const CLAIMS = { [ROB]: { owner: true }, [ROB_ALIAS]: { owner: true, aliasOf: ROB } };
function signIn(email) {
  const token = `idtoken-${email}`;
  const claims = CLAIMS[email] || {};
  env.authState.idTokens.set(token, Object.assign({ uid: `uid-${email}`, email, email_verified: true }, claims));
  env.authState.users.set(email, { uid: `uid-${email}`, email, customClaims: Object.assign({}, claims) });
  return token;
}
function member(email, role, displayName) {
  env.store.col("consoleUsers").set(email, { email, role, displayName });
  env.store.col("memberDirectory").set(email, { email, displayName, photoUrl: "", disabled: false });
}
// The whole OAuth dance, as a client would do it, for one member.
async function connect(email) {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const reg = await call({ method: "POST", path: "/mcp/register", body: { client_name: "Claude", redirect_uris: [REDIRECT] } });
  const clientId = reg.body.client_id;
  const done = await call({ method: "POST", path: "/mcp/authorize/complete", body: { idToken: signIn(email), clientId, redirectUri: REDIRECT, state: "s", codeChallenge: challenge, codeChallengeMethod: "S256", scope: "board.read board.write" } });
  const code = new URL(done.body.redirect).searchParams.get("code");
  const tok = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT } });
  return tok.body.access_token;
}
// Every ticket against its board card (kanbanCards): what the board reads must be what the ticket says.
function cardDrift() {
  const tasks = env.store.col("kanbanTasks"), cards = env.store.col("kanbanCards");
  const out = [];
  for (const [k, t] of tasks) {
    const c = cards.get(k);
    if (!c) { out.push(`${k}: no card`); continue; }
    const want = core.cardOf(Object.assign({ key: k }, t));
    for (const f of core.CARD_FIELDS) if (JSON.stringify(c[f]) !== JSON.stringify(want[f])) out.push(`${k}.${f}: card ${JSON.stringify(c[f])}, ticket ${JSON.stringify(want[f])}`);
    if ((c.closedAt != null) !== (t.closedAt != null)) out.push(`${k}.closedAt: card ${c.closedAt ? "has" : "lacks"} it, ticket ${t.closedAt ? "has" : "lacks"} it`);
    for (const f of Object.keys(c)) if (!core.CARD_FIELDS.includes(f) && !["closedAt", "updatedAt", "updatedBy"].includes(f)) out.push(`${k}.${f}: not a card field`);
  }
  for (const k of cards.keys()) if (!tasks.has(k)) out.push(`${k}: card without a ticket`);
  return out;
}
async function tool(token, name, args) {
  const r0 = await tool1(token, name, args);
  // A tool that changes a ticket must change its card with it.
  const drift = cardDrift();
  if (drift.length) throw new Error(`${name} left a card out of step: ${drift.join("; ")}`);
  return r0;
}
// The tools cache the directory, settings and releases for a minute; these tests change them
// directly in the store, so each call starts with the caches empty (the cache has its own test).
let keepCaches = false;
async function tool1(token, name, args) {
  if (!keepCaches) kanban.clearCaches();
  const res = await call({ method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} } }, headers: { Authorization: `Bearer ${token}` } });
  const r = res.body.result;
  const text = r && r.content && r.content[0] && r.content[0].text;
  let json = null; try { json = JSON.parse(text); } catch { /* an error message */ }
  return { isError: !!(r && r.isError), text, json };
}
const task = (key) => env.store.col("kanbanTasks").get(key);
const activity = (key) => [...env.store.col(`kanbanTasks/${key}/activity`).values()].map((a) => a.text);

(async () => {
  console.log("\nStaff Kanban — server\n");
  // The alias map is configuration (consoleConfig/identity), not code.
  env.store.col("consoleConfig").set("identity", { personAliases: { [ROB_ALIAS]: ROB } });
  member(SAM, "editor", "Sam Sample");
  member(KIT, "viewer", "Kit Viewer");
  member(ROB, "admin", "Rob");
  member(HUY, "editor", "Lê Quang Huy");
  env.store.col("kanbanSettings").set("main", { tester: ROB, currentRelease: "r412", releaseDates: { r412: "2026-10-28" }, firstNames: { [HUY]: "Huy" } });
  env.store.col("releases").set("r412", { name: "PH 4.12", status: "draft", order: 1 });
  const sam = await connect(SAM);
  const kit = await connect(KIT);

  await test("functions/kanban-core.js is the generated copy of the page's kanban-core.js", async () => {
    execFileSync(process.execPath, [path.join(__dirname, "kanban-core-copy.mjs")], { stdio: "pipe" });
  });

  await test("the twenty kanban_* tools are registered, reads as board.read", async () => {
    const t = mcp.__test.TOOLS.filter((x) => x.name.startsWith("kanban_"));
    assert.deepStrictEqual(t.map((x) => x.name).sort(), ["kanban_active_context", "kanban_assign_task", "kanban_attach_file", "kanban_attach_uploaded", "kanban_capture_screenshot", "kanban_capture_screenshots", "kanban_check_criteria", "kanban_comment", "kanban_create_contract_ticket", "kanban_create_task", "kanban_create_tasks", "kanban_create_upload_url", "kanban_delete_comment", "kanban_edit_comment", "kanban_flag_task", "kanban_get_staff_names", "kanban_get_task", "kanban_list_notifications", "kanban_list_people", "kanban_list_tasks", "kanban_mark_notifications_read", "kanban_move_task", "kanban_my_work", "kanban_release_report", "kanban_remove_attachment", "kanban_search_tickets", "kanban_send_to_my_agents", "kanban_set_staff_pronunciation", "kanban_update_task"]);
    for (const x of t) assert.strictEqual(x.scope, /^kanban_(list_(?!notif)|list_notifications|get|search|release|my_work|active_context)/.test(x.name) ? "board.read" : "board.write", x.name);
  });

  await test("every kanban_* tool description carries KANBAN_SCOPE, and the backlog side says its half", async () => {
    const t = mcp.__test.TOOLS.filter((x) => x.name.startsWith("kanban_"));
    assert.ok(t.length >= 11);
    for (const x of t) assert.ok(x.description.includes(kanban.KANBAN_SCOPE), `${x.name} lacks the scope sentence`);
    assert.match(kanban.KANBAN_SCOPE, /^Staff Kanban is for staff tasks only: /);
    const b = mcp.__test.TOOLS.find((x) => x.name === "create_backlog_item");
    assert.match(b.description, /agent work/); assert.match(b.description, /kanban_create_task/);
    const init = await call({ method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }, headers: { Authorization: `Bearer ${sam}` } });
    const ins = init.body.result.instructions;
    assert.match(ins, /Staff Kanban is for staff tasks only/); assert.match(ins, /create_backlog_item/); assert.match(ins, /still create and assign staff tasks/);
  });

  await test("kanban_create_task: PH-1 in Backlog, no release unless given, attributed, logged", async () => {
    const r = await tool(sam, "kanban_create_task", { title: "Offer expiry sweep ignores the store's time zone", description: "Stores outside London expire an hour early.\n\nAround DST.", type: "bug", assignee: HUY, estimate: "1d 4h", priority: "high", labels: ["Menu Boards"] });
    assert.ok(!r.isError, r.text);
    assert.deepStrictEqual(r.json, { created: true, key: "PH-1", status: "backlog" });
    const t = task("PH-1");
    assert.strictEqual(t.status, "backlog"); assert.strictEqual(t.open, true); assert.strictEqual(t.resolution, null);
    assert.strictEqual(t.release, ""); assert.strictEqual(t.reporter, SAM); assert.strictEqual(t.createdBy, SAM); assert.strictEqual(t.updatedBy, SAM);
    assert.strictEqual(t.estimate, 12); assert.deepStrictEqual(t.labels, ["menu-boards"]);
    assert.strictEqual(t.description, "<p>Stores outside London expire an hour early.</p><p>Around DST.</p>");
    assert.ok(t.searchTokens.includes("ph-1") && t.searchTokens.includes("sweep") && t.searchTokens.includes("swe") && t.searchTokens.includes("london"));
    assert.strictEqual(env.store.col("kanbanCounters").get("main").nextNumber, 2);
    assert.deepStrictEqual(activity("PH-1"), ["created this ticket over MCP"]);
  });

  await test("keys come from the counter and are never reused", async () => {
    const r = await tool(sam, "kanban_create_task", { title: "Second", release: "r412" });
    assert.strictEqual(r.json.key, "PH-2");
    env.store.col("kanbanTasks").delete("PH-2"); env.store.col("kanbanCards").delete("PH-2");
    const r3 = await tool(sam, "kanban_create_task", { title: "Third", release: "r412" });
    assert.strictEqual(r3.json.key, "PH-3");
  });

  await test("bad input is refused, with what's wrong", async () => {
    const r = await tool(sam, "kanban_create_task", { title: "x", estimate: "soon", assignee: "not-an-email" });
    assert.ok(r.isError); assert.match(r.text, /estimate/); assert.match(r.text, /assignee must be an email/);
    const e = await tool(sam, "kanban_create_task", { title: "x", epic: "PH-999" });
    assert.ok(e.isError); assert.match(e.text, /PH-999 isn't a ticket/);
  });

  await test("kanban_move_task: Ready for Testing with no tester leaves the assignee (never defaults to Rob)", async () => {
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
    const r = await tool(sam, "kanban_move_task", { key: "ph1", status: "ready-for-testing" });
    assert.strictEqual(r.json.assignee, HUY); assert.match(r.json.note, /No tester set/);
    assert.strictEqual(task("PH-1").assignee, HUY);
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
  });

  await test("kanban_move_task: Ready for Testing hands it to the chosen tester, and back returns it", async () => {
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
    const r = await tool(sam, "kanban_move_task", { key: "ph1", status: "ready-for-testing", tester: ROB });
    assert.strictEqual(r.json.assignee, ROB); assert.match(r.json.note, /reassigned to Rob for testing/);
    assert.strictEqual(task("PH-1").previousAssignee, HUY);
    const back = await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
    assert.match(back.json.note, /returned to Lê Quang Huy/);
    assert.strictEqual(task("PH-1").assignee, HUY);
    assert.ok(activity("PH-1").includes("In Progress → Ready for Testing · reassigned to Rob for testing"));
  });

  await test("kanban_move_task: needsMoreWork sends a ticket in testing back stamped, and testing again clears it (KB-BOARD-5a)", async () => {
    // (PH-1 is In Progress with Huy)
    const early = await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-dev", needsMoreWork: "not tested yet" });
    assert.ok(early.isError); assert.match(early.text, /Ready for Testing/);
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-testing", tester: ROB });
    const blank = await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-dev", needsMoreWork: "  " });
    assert.ok(blank.isError);
    const fwd = await tool(sam, "kanban_move_task", { key: "PH-1", status: "approved", needsMoreWork: "nope" });
    assert.ok(fwd.isError); assert.strictEqual(task("PH-1").status, "ready-for-testing");
    const r = await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-dev", needsMoreWork: "Save still fails on the iPad" });
    assert.ok(!r.isError, r.text);
    assert.strictEqual(r.json.needsMoreWork.reason, "Save still fails on the iPad");
    const t = task("PH-1");
    assert.strictEqual(t.status, "ready-for-dev"); assert.strictEqual(t.assignee, HUY);
    assert.strictEqual(t.needsMoreWork.reason, "Save still fails on the iPad"); assert.ok(t.needsMoreWork.by); assert.ok(t.needsMoreWork.at);
    assert.deepStrictEqual(env.store.col("kanbanCards").get("PH-1").needsMoreWork, t.needsMoreWork);
    assert.ok(activity("PH-1").includes("marked Needs more work: Save still fails on the iPad"));
    assert.deepStrictEqual(cardDrift(), []);
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
    assert.strictEqual(task("PH-1").needsMoreWork.reason, "Save still fails on the iPad");
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-testing", tester: ROB });
    assert.strictEqual(task("PH-1").needsMoreWork, null);
    assert.strictEqual(task("PH-1").assignee, t.needsMoreWork.by, "back with the tester who sent it back, ahead of the tester passed");
    assert.strictEqual(env.store.col("kanbanCards").get("PH-1").needsMoreWork, null);
    assert.ok(activity("PH-1").includes("cleared Needs more work"));
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
    assert.strictEqual(task("PH-1").assignee, HUY);
    // status backlog is never the destination: it lands in Ready for Dev, and the result says so
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-testing", tester: ROB });
    const bl = await tool(sam, "kanban_move_task", { key: "PH-1", status: "backlog", needsMoreWork: "Still fails" });
    assert.ok(!bl.isError, bl.text);
    assert.strictEqual(task("PH-1").status, "ready-for-dev"); assert.strictEqual(task("PH-1").assignee, HUY);
    assert.strictEqual(bl.json.status, "ready-for-dev"); assert.match(bl.json.note, /always goes to Ready for Dev, not Backlog; returned to/);
    assert.strictEqual(task("PH-1").needsMoreWork.reason, "Still fails");
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-testing" });
    await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
    assert.strictEqual(task("PH-1").assignee, HUY);
    assert.deepStrictEqual(cardDrift(), []);
  });

  await test("kanban_move_task: needsMoreWork goes to whoever last moved it to testing, first in Ready for Dev, every time (KB-BOARD-5a)", async () => {
    const T = env.store.col("kanbanTasks"), C = env.store.col("kanbanCards"), before = task("PH-1"), cardBefore = C.get("PH-1");
    const log = env.store.col("kanbanTasks/PH-1/activity"), kept = new Map(log);
    // An older stamped Highest ticket already sits at the top of Ready for Dev.
    const old = Object.assign({}, before, { key: "PH-900", number: 900, status: "ready-for-dev", priority: "highest", rank: -40, needsMoreWork: { reason: "old", by: ROB, at: "2026-12-01T00:00:00Z" } });
    const put = (key, t) => { T.set(key, t); C.set(key, core.cardOf(Object.assign({ key }, t))); };
    put("PH-900", old);
    const top = () => [...T.entries()].map(([key, t]) => Object.assign({ key }, t)).filter((t) => t.status === "ready-for-dev").sort(core.byBoardOrder)[0].key;
    const rob = await connect(ROB);
    // Built by Huy, moved to testing by Sam, sent back by Rob: Sam gets it, twice over.
    for (const status of ["ready-for-dev", "backlog"]) {
      await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-testing", tester: ROB });
      assert.strictEqual(task("PH-1").assignee, ROB);
      const r = await tool(rob, "kanban_move_task", { key: "PH-1", status, needsMoreWork: "Not yet" });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.assignee, SAM); assert.strictEqual(task("PH-1").assignee, SAM);
      assert.strictEqual(task("PH-1").status, "ready-for-dev"); assert.strictEqual(top(), "PH-1");
      put("PH-900", Object.assign({}, T.get("PH-900"), { rank: task("PH-1").rank - 10 })); // something else sent back since
    }
    // No record of the move: the assignee before testing. Nobody on record at all: unassigned, never the tester.
    for (const [previousAssignee, want] of [[HUY, HUY], ["", ""]]) {
      log.clear();
      put("PH-1", Object.assign({}, task("PH-1"), { status: "ready-for-testing", assignee: ROB, previousAssignee, needsMoreWork: null }));
      const r = await tool(rob, "kanban_move_task", { key: "PH-1", status: "ready-for-dev", needsMoreWork: "Not yet" });
      assert.strictEqual(task("PH-1").assignee, want); assert.strictEqual(r.json.assignee, want || null);
    }
    log.clear(); for (const [k, v] of kept) log.set(k, v);
    const au = env.store.col("mcpAuditLog"); for (const [k, v] of au) if (v.email === ROB) au.delete(k); // the audit check below is of Sam's writes
    T.delete("PH-900"); C.delete("PH-900"); T.set("PH-1", before); C.set("PH-1", cardBefore);
    assert.deepStrictEqual(cardDrift(), []);
  });

  await test("Staff names: seeded pronunciations, admin-only setting, new members prompted, nothing leaks to the board", async () => {
    const NEWB = "newbie@ph.example";
    member("duong@ph.example", "editor", "Dương Nguyễn");
    member("duy@ph.example", "editor", "Duy Tran");
    member("thuc@ph.example", "editor", "Thuc Le");
    member("hong@ph.example", "editor", "Hong Pham");
    try {
      const names = await tool(kit, "kanban_get_staff_names", {});
      const by = (n) => names.json.staff.find((x) => x.name === n);
      assert.match(by("Dương").pronunciation, /Zuong/); assert.match(by("Duy").pronunciation, /Zui/);
      assert.match(by("Thuc").pronunciation, /Took/); assert.match(by("Hong").pronunciation, /Hong/);
      assert.ok(by("Dương").fullName && by("Rob").pronunciation);
      const ppl = await tool(kit, "kanban_list_people", {});
      assert.match(ppl.json.people.find((x) => x.email === "duy@ph.example").pronunciation, /Zui/);
      member(NEWB, "editor", "Newbie Person");
      const again = await tool(kit, "kanban_get_staff_names", {});
      assert.ok(again.json.pronunciationNeeded.some((x) => x.email === NEWB)); assert.match(again.json.prompt, /ask the admin/i);
      assert.ok((await tool(kit, "kanban_list_people", {})).json.pronunciationNeeded.some((x) => x.email === NEWB));
      const denied = await tool(sam, "kanban_set_staff_pronunciation", { person: NEWB, pronunciation: "Said \"New-bee\"" });
      assert.ok(denied.isError);
      const rob = await connect(ROB);
      assert.ok((await tool(rob, "kanban_set_staff_pronunciation", { person: "nobody@example.com", pronunciation: "x" })).isError);
      assert.ok(!(await tool(rob, "kanban_set_staff_pronunciation", { person: NEWB, pronunciation: "Said \"New-bee\"" })).isError);
      const after = await tool(kit, "kanban_get_staff_names", {});
      assert.match(after.json.staff.find((x) => x.email === NEWB).pronunciation, /New-bee/);
      assert.ok(!(after.json.pronunciationNeeded || []).some((x) => x.email === NEWB));
      // Server-only: it is never copied onto the member directory the board reads.
      for (const d of env.store.col("memberDirectory").values()) assert.ok(!("pronunciation" in d));
      assert.match(env.store.col("staffPronunciations").get(NEWB).pronunciation, /New-bee/);
    } finally {
      for (const e of ["duong", "duy", "thuc", "hong"]) { env.store.col("consoleUsers").delete(`${e}@ph.example`); env.store.col("memberDirectory").delete(`${e}@ph.example`); }
      env.store.col("consoleUsers").delete(NEWB); env.store.col("memberDirectory").delete(NEWB); env.store.col("staffPronunciations").delete(NEWB);
    }
  });

  await test("TC-47: with no current release stored, the default applies", async () => {
    const saved = env.store.col("kanbanSettings").get("main");
    const savedRel = env.store.col("releases").get("r412");
    env.store.col("kanbanSettings").set("main", { releaseDates: {}, firstNames: { [HUY]: "Huy" } });
    env.store.col("releases").set("r409", { name: "PH 4.9", version: "4.9", status: "draft", order: 5 });
    env.store.col("releases").set("r412", { name: "PH 4.12", version: "4.12", status: "draft", order: 1 });
    try {
      const people = await tool(kit, "kanban_list_people", {});
      assert.strictEqual(people.json.tester, undefined); assert.strictEqual(people.json.currentRelease, "r409");
      assert.strictEqual((await tool(kit, "kanban_release_report", {})).json.release, "r409");
      await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" });
      const r = await tool(sam, "kanban_move_task", { key: "PH-1", status: "ready-for-testing" });
      assert.strictEqual(r.json.assignee, HUY);
      assert.match((await tool(sam, "kanban_move_task", { key: "PH-1", status: "in-progress" })).json.note, /returned to Lê Quang Huy/);
    } finally {
      env.store.col("kanbanSettings").set("main", saved);
      env.store.col("releases").delete("r409");
      env.store.col("releases").set("r412", savedRel);
    }
  });

  await test("closing: completed or withdrawn, with open and closedAt kept in step", async () => {
    const r = await tool(sam, "kanban_move_task", { key: "PH-3", status: "done", resolution: "withdrawn" });
    assert.strictEqual(r.json.resolution, "withdrawn");
    const t = task("PH-3");
    assert.strictEqual(t.open, false); assert.ok(t.closedAt);
    await tool(sam, "kanban_move_task", { key: "PH-3", status: "backlog" });
    assert.strictEqual(task("PH-3").open, true); assert.ok(!("closedAt" in task("PH-3")));
  });

  await test("kanban_update_task, kanban_assign_task, kanban_flag_task", async () => {
    const u = await tool(sam, "kanban_update_task", { key: "PH-3", title: "Third, renamed", logged: "2h" });
    assert.deepStrictEqual(u.json.changed.sort(), ["logged", "title"]);
    assert.ok(task("PH-3").searchTokens.includes("renamed"));
    const a = await tool(sam, "kanban_assign_task", { key: "PH-3", assignee: HUY });
    assert.ok(!a.isError, a.text);
    assert.ok(activity("PH-3").includes("reassigned Unassigned → Lê Quang Huy"));
    const n = await tool(sam, "kanban_assign_task", { key: "PH-3", assignee: "stranger@example.com" });
    assert.ok(n.isError); assert.match(n.text, /isn't a member/);
    await tool(sam, "kanban_flag_task", { key: "PH-3", flagged: true });
    assert.strictEqual(task("PH-3").flagged, true);
  });

  await test("estimates and time logged keep minutes: 10m, 45 min, 1h 30m, 1.5h, 0.25 (not 0h)", async () => {
    for (const [estimate, shown] of [["10m", "10m"], ["45 min", "45m"], ["1h 30m", "1h 30m"], ["1.5h", "1h 30m"], [0.25, "15m"], [0.17, "10m"]]) {
      const u = await tool(sam, "kanban_update_task", { key: "PH-3", estimate });
      assert.ok(!u.isError, u.text);
      const g = (await tool(sam, "kanban_get_task", { key: "PH-3" })).json;
      assert.strictEqual(g.estimate, shown, String(estimate));
    }
    await tool(sam, "kanban_update_task", { key: "PH-3", estimate: "20m", logged: "15m" });
    const g = (await tool(sam, "kanban_get_task", { key: "PH-3" })).json;
    assert.strictEqual(g.logged, "15m"); assert.strictEqual(g.remaining, "5m");
    assert.strictEqual(Math.round(task("PH-3").estimate * 60), 20);
    const made = await tool(sam, "kanban_create_tasks", { tasks: [{ title: "Five-minute fix", estimate: "5m" }] });
    assert.ok(!made.isError, made.text);
    await tool(sam, "kanban_update_task", { key: "PH-3", estimate: "3h", logged: "2h" });
    assert.strictEqual((await tool(sam, "kanban_get_task", { key: "PH-3" })).json.estimate, "3h");
  });

  await test("acceptance criteria: 5 on create, returned by kanban_get_task, counted in the list and on the card", async () => {
    const r = await tool(sam, "kanban_create_task", { title: "Criteria ticket", acceptanceCriteria: ["Field A is required", { text: "Saves on Enter", done: true }, "Shows an error on 500", "Clears on cancel", "Keyboard reachable"] });
    assert.ok(!r.isError, r.text);
    const key = r.json.key;
    const stored = task(key).acceptanceCriteria;
    assert.strictEqual(stored.length, 5); assert.ok(stored.every((l) => /^[a-z0-9]{8}\t[01]\t.+/.test(l)), "stored as id/done/text lines");
    const g = await tool(sam, "kanban_get_task", { key });
    assert.strictEqual(g.json.acceptanceCriteria.length, 5);
    assert.deepStrictEqual(g.json.acceptanceCriteria.map((c) => [c.text, c.done]), [["Field A is required", false], ["Saves on Enter", true], ["Shows an error on 500", false], ["Clears on cancel", false], ["Keyboard reachable", false]]);
    assert.strictEqual(g.json.criteriaTotal, 5); assert.strictEqual(g.json.criteriaDone, 1);
    const card = env.store.col("kanbanCards").get(key);
    assert.strictEqual(card.acTotal, 5); assert.strictEqual(card.acDone, 1);
    assert.ok(!("acceptanceCriteria" in card), "the card carries the counts only");
    const l = await tool(sam, "kanban_list_tasks", { search: "Criteria ticket" });
    assert.strictEqual(l.json.tasks[0].criteriaTotal, 5);
  });

  await test("kanban_check_criteria ticks and unticks by id without resending the list, one activity line each", async () => {
    const key = [...env.store.col("kanbanTasks").keys()].find((k) => task(k).title === "Criteria ticket");
    const ids = (await tool(sam, "kanban_get_task", { key })).json.acceptanceCriteria.map((c) => c.id);
    const t = await tool(sam, "kanban_check_criteria", { key, ids: [ids[0], ids[2]], done: true });
    assert.ok(!t.isError, t.text);
    assert.strictEqual(t.json.acDone, 3); assert.strictEqual(t.json.acTotal, 5); assert.strictEqual(t.json.changed, 2);
    assert.strictEqual(env.store.col("kanbanCards").get(key).acDone, 3);
    assert.deepStrictEqual(activity(key).filter((a) => /^ticked/.test(a)).sort(), ['ticked criterion "Field A is required"', 'ticked criterion "Shows an error on 500"']);
    const u = await tool(sam, "kanban_check_criteria", { key, ids: [ids[1]], done: false });
    assert.strictEqual(u.json.acDone, 2);
    assert.ok(activity(key).includes('unticked criterion "Saves on Enter"'));
    const same = await tool(sam, "kanban_check_criteria", { key, ids: [ids[1]], done: false });
    assert.strictEqual(same.json.changed, 0);
    const bad = await tool(sam, "kanban_check_criteria", { key, ids: ["nosuchid"], done: true });
    assert.ok(bad.isError); assert.match(bad.text, /no criterion nosuchid/);
    assert.ok((await tool1(kit, "kanban_check_criteria", { key, ids: [ids[0]], done: false })).isError, "a viewer can't tick");
  });

  await test("kanban_update_task replaces the list, keeping ids and state of unchanged text, and logs what changed", async () => {
    const key = [...env.store.col("kanbanTasks").keys()].find((k) => task(k).title === "Criteria ticket");
    const before = (await tool(sam, "kanban_get_task", { key })).json.acceptanceCriteria;
    const u = await tool(sam, "kanban_update_task", { key, acceptanceCriteria: ["Keyboard reachable", "Field A is required", "A brand new one"] });
    assert.ok(!u.isError, u.text);
    const after = (await tool(sam, "kanban_get_task", { key })).json.acceptanceCriteria;
    assert.strictEqual(after.length, 3);
    assert.strictEqual(after[1].id, before[0].id); assert.strictEqual(after[0].id, before[4].id);
    assert.ok(activity(key).includes('added criterion "A brand new one"'));
    assert.ok(activity(key).some((a) => /^removed criterion/.test(a)));
    const cleared = await tool(sam, "kanban_update_task", { key, acceptanceCriteria: [] });
    assert.ok(!cleared.isError); assert.strictEqual(env.store.col("kanbanCards").get(key).acTotal, 0);
  });

  await test("51 criteria, or a 501-character one, are refused over MCP", async () => {
    const many = await tool(sam, "kanban_create_task", { title: "Too many", acceptanceCriteria: Array.from({ length: 51 }, (_, i) => `Criterion ${i}`) });
    assert.ok(many.isError); assert.match(many.text, /limited to 50 items/);
    const long = await tool(sam, "kanban_create_task", { title: "Too long", acceptanceCriteria: ["x".repeat(501)] });
    assert.ok(long.isError); assert.match(long.text, /limited to 500 characters/);
    const ok = await tool(sam, "kanban_create_task", { title: "Edge", acceptanceCriteria: ["x".repeat(500), ...Array.from({ length: 49 }, (_, i) => `c${i}`)] });
    assert.ok(!ok.isError, ok.text);
    const empty = await tool(sam, "kanban_update_task", { key: ok.json.key, acceptanceCriteria: ["fine", "  "] });
    assert.ok(empty.isError); assert.match(empty.text, /is empty/);
  });

  await test("an admin with no console row is a member: listed, assignable by email and as \"me\"", async () => {
    const people = await tool(sam, "kanban_list_people", {});
    assert.ok(people.json.people.some((p) => p.email === ROB));
    const c = await tool(sam, "kanban_create_task", { title: "For me", assignee: "me" });
    assert.ok(!c.isError, c.text); assert.strictEqual(task(c.json.key).assignee, SAM);
    const a = await tool(sam, "kanban_assign_task", { key: c.json.key, assignee: ROB });
    assert.ok(!a.isError, a.text); assert.strictEqual(task(c.json.key).assignee, ROB);
    const m = await tool(sam, "kanban_assign_task", { key: c.json.key, assignee: "me" });
    assert.ok(!m.isError, m.text); assert.strictEqual(task(c.json.key).assignee, SAM);
  });

  await test("an epic: children listed, and losing its type keeps them (any ticket can be a parent, KB-TASK-14)", async () => {
    const e = await tool(sam, "kanban_create_task", { title: "Menu Boards — scheduled local offers", type: "epic" });
    await tool(sam, "kanban_update_task", { key: "PH-1", epic: e.json.key });
    const got = await tool(sam, "kanban_get_task", { key: e.json.key });
    assert.deepStrictEqual(got.json.children.map((c) => c.key), ["PH-1"]);
    assert.strictEqual(got.json.level, 1); assert.strictEqual(got.json.levelName, "Epic");
    await tool(sam, "kanban_update_task", { key: e.json.key, type: "task" });
    assert.strictEqual(task("PH-1").epic, e.json.key);
    await tool(sam, "kanban_update_task", { key: "PH-1", epic: "" });
  });

  await test("kanban_comment: saved, counted, and only real members are notified", async () => {
    const r = await tool(sam, "kanban_comment", { key: "PH-1", text: "Fix in review.", mention: [HUY, "nobody@example.com", SAM] });
    assert.deepStrictEqual(r.json.notified, [HUY]);
    assert.strictEqual(task("PH-1").commentCount, 1);
    // The tool no longer writes notifications: the Firestore trigger (kanban-notify.js) does, for every path.
    assert.strictEqual(env.store.col("kanbanNotifications").size, 0);
    const got = await tool(sam, "kanban_get_task", { key: "PH-1" });
    assert.strictEqual(got.json.comments[0].text, "Fix in review.");
    assert.strictEqual(got.json.assigneeName, "Lê Quang Huy", "the full name, not the short name in Kanban settings");
  });

  await test("kanban_list_tasks / kanban_search_tickets / kanban_release_report read the board", async () => {
    const l = await tool(kit, "kanban_list_tasks", { assignee: HUY });
    assert.deepStrictEqual(l.json.tasks.map((t) => t.key).sort(), ["PH-1", "PH-3"]);
    const s = await tool(kit, "kanban_search_tickets", { query: "sweep" });
    assert.strictEqual(s.json.results[0].key, "PH-1");
    const byNumber = await tool(kit, "kanban_search_tickets", { query: "PH-3" });
    assert.strictEqual(byNumber.json.results[0].key, "PH-3");
    assert.ok(!(await tool(sam, "kanban_update_task", { key: "PH-1", release: "r412" })).isError); // PH-1 was created with no release
    const rep = await tool(kit, "kanban_release_report", {});
    assert.strictEqual(rep.json.release, "r412"); assert.strictEqual(rep.json.releaseName, "PH 4.12");
    assert.ok(rep.json.outstanding >= 2);
    const huy = rep.json.byPerson.find((p) => p.assignee === HUY);
    assert.strictEqual(huy.name, "Lê Quang Huy");
    const people = await tool(kit, "kanban_list_people", {});
    assert.ok(people.json.people.some((p) => p.email === HUY && p.name === "Huy" && p.fullName === "Lê Quang Huy"));
    assert.strictEqual(people.json.tester, undefined);
  });

  await test("a viewer reads but can't write", async () => {
    for (const [name, args] of [["kanban_create_task", { title: "x" }], ["kanban_move_task", { key: "PH-1", status: "approved" }], ["kanban_comment", { key: "PH-1", text: "x" }]]) {
      const r = await tool(kit, name, args);
      assert.ok(r.isError, `${name} should be refused`);
    }
    assert.notStrictEqual(task("PH-1").status, "approved");
  });

  await test("every write is in the audit log as the caller", async () => {
    const tools = [...env.store.col("mcpAuditLog").values()].filter((a) => String(a.tool).startsWith("kanban_"));
    assert.ok(tools.length >= 8);
    const writes = tools.filter((a) => /^kanban_(create|move|update|assign|flag|comment)/.test(a.tool));
    assert.ok(writes.length >= 8 && writes.every((a) => a.email === SAM));
    assert.ok(tools.every((a) => [SAM, KIT, ROB].includes(a.email)));
  });
  await test("every kanban_* call is in the audit log with the milliseconds it took", async () => {
    const rows = [...env.store.col("mcpAuditLog").values()].filter((a) => String(a.tool).startsWith("kanban_"));
    assert.ok(rows.length >= 8);
    for (const a of rows) assert.ok(typeof a.ms === "number" && a.ms >= 0, `${a.tool} has no ms`);
    const before = env.store.col("mcpAuditLog").size;
    await tool1(kit, "kanban_list_tasks", {});
    assert.strictEqual(env.store.col("mcpAuditLog").size, before + 1, "a read writes one row");
    const created = await tool1(sam, "kanban_create_task", { title: "Audit row" });
    assert.strictEqual(env.store.col("mcpAuditLog").size, before + 2, "a write writes one row, not two");
    const row = [...env.store.col("mcpAuditLog").values()].filter((a) => a.tool === "kanban_create_task").pop();
    assert.strictEqual(row.key, created.json.key); assert.ok(typeof row.ms === "number");
    await tool1(sam, "kanban_move_task", { key: created.json.key, status: "done", resolution: "withdrawn" });
    env.store.col("kanbanTasks").delete(created.json.key); env.store.col("kanbanCards").delete(created.json.key);
  });

  await test("kanban_edit_comment / kanban_delete_comment: own comments only, an admin deletes any, counts and activity follow", async () => {
    await tool(sam, "kanban_create_task", { title: "Comment edits" });
    const key = [...env.store.col("kanbanTasks").keys()].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).pop();
    await tool(sam, "kanban_comment", { key, text: "first draft" });
    const huy = await connect(HUY), rob = await connect(ROB);
    await tool(huy, "kanban_comment", { key, text: "Huy's note" });
    const ids = () => tool(sam, "kanban_get_task", { key }).then((g) => g.json.comments);
    let cs = await ids();
    const mine = cs.find((c) => c.author === SAM), his = cs.find((c) => c.author === HUY);
    assert.ok(mine.id && his.id, "kanban_get_task returns comment ids");
    const e = await tool(sam, "kanban_edit_comment", { key, commentId: mine.id, text: "second draft", mention: [HUY] });
    assert.ok(!e.isError, JSON.stringify(e));
    cs = await ids();
    const edited = cs.find((c) => c.id === mine.id);
    assert.strictEqual(edited.text, "second draft");
    assert.ok(edited.edited, "an edited comment says so");
    assert.ok((await tool(sam, "kanban_edit_comment", { key, commentId: his.id, text: "hijack" })).isError, "someone else's comment can't be edited");
    assert.ok((await tool(sam, "kanban_delete_comment", { key, commentId: his.id })).isError, "a non-admin can't delete someone else's");
    assert.ok((await tool(sam, "kanban_edit_comment", { key, commentId: "nope", text: "x" })).isError);
    assert.ok(!(await tool(sam, "kanban_delete_comment", { key, commentId: mine.id })).isError);
    assert.strictEqual(task(key).commentCount, 1);
    assert.ok(!(await tool(rob, "kanban_delete_comment", { key, commentId: his.id })).isError, "an admin deletes anyone's");
    assert.strictEqual(task(key).commentCount, 0);
    const texts = (await tool(sam, "kanban_get_task", { key })).json.activity.map((a) => a.text);
    assert.ok(texts.includes("edited a comment") && texts.filter((t) => t === "deleted a comment").length === 2, texts.join("|"));
  });

  // A comment belongs to the person, not the address it was written under (KB-PPL-3): one added from the board
  // while signed in with the second address is stored under that address, and its owner's agent can correct it.
  await test("kanban_edit_comment / kanban_delete_comment: a comment stored under the caller's second address is theirs", async () => {
    await tool(sam, "kanban_create_task", { title: "Alias comment" });
    const key = [...env.store.col("kanbanTasks").keys()].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).pop();
    const rob = await connect(ROB);
    env.store.col(`kanbanTasks/${key}/comments`).set("fromalias", { author: ROB_ALIAS, html: "<p>said by voice</p>", text: "said by voice", mentions: [], via: "voice", at: new Date() });
    assert.ok((await tool(sam, "kanban_edit_comment", { key, commentId: "fromalias", text: "hijack" })).isError, "still nobody else's");
    const e = await tool(rob, "kanban_edit_comment", { key, commentId: "fromalias", text: "said by voice, corrected" });
    assert.ok(!e.isError, JSON.stringify(e));
    const c = env.store.col(`kanbanTasks/${key}/comments`).get("fromalias");
    assert.strictEqual(c.text, "said by voice, corrected"); assert.ok(c.editedAt); assert.strictEqual(c.via, "voice", "the edit keeps how it was added");
    assert.ok((await tool(sam, "kanban_get_task", { key })).json.activity.some((a) => a.text === "edited a comment"), "the edit is in the history");
  });

  // ── voice comments: spoken names (KB-VOICE-1) ────────────────────────────
  await test("/mcp/kanban/voice-mentions: names and pronunciations become tags, uncertain ones are offered, nothing of the list leaks", async () => {
    member("duong@ph.example", "editor", "Dương Nguyễn");
    member("thuc@ph.example", "editor", "Thuc Le");
    kanban.clearCaches(); // the directory is kept for a minute in each instance
    try {
      const ask = (email, text) => call({ method: "POST", path: "/mcp/kanban/voice-mentions", headers: { "X-Firebase-ID-Token": signIn(email) }, body: { text } });
      const r = await ask(SAM, "Can you ask Zuong to check this, and I took the bus so tell Took");
      assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.body.source, "server");
      const segs = r.body.segments;
      assert.deepStrictEqual(segs.filter((x) => x.t === "mention").map((x) => [x.id, x.said]), [["duong@ph.example", "Zuong"], ["thuc@ph.example", "Took"]]);
      assert.strictEqual(segs.find((x) => x.t === "mention").name, "Dương Nguyễn", "tagged by the full name the board shows");
      assert.strictEqual(segs.map((x) => (x.t === "mention" ? x.said : x.text)).join(""), "Can you ask Zuong to check this, and I took the bus so tell Took");
      assert.deepStrictEqual(Object.keys(segs.find((x) => x.t === "mention")).sort(), ["id", "name", "said", "t"], "a tag carries who and the words heard, never the pronunciation on file");
      assert.ok(!/northern|close to/i.test(JSON.stringify(r.body)), "the pronunciation list stays on the server");
      // The spelling works too, and nobody tags themselves.
      assert.deepStrictEqual((await ask(SAM, "thanks Huy")).body.segments.filter((x) => x.t === "mention").map((x) => x.id), [HUY]);
      assert.deepStrictEqual((await ask(HUY, "thanks Huy")).body.segments, [{ t: "text", text: "thanks Huy" }]);
      // A near miss where a name is expected is offered, not tagged.
      const near = (await ask(SAM, "ask Zoung about it")).body.segments.find((x) => x.t !== "text");
      assert.strictEqual(near.t, "unsure"); assert.deepStrictEqual(near.candidates.map((c) => c.id), ["duong@ph.example"]);
      assert.strictEqual((await ask(KIT, "ask Zuong")).statusCode, 403, "a viewer can't comment, so can't ask");
      assert.strictEqual((await ask(SAM, "  ")).statusCode, 400);
      assert.strictEqual((await call({ method: "GET", path: "/mcp/kanban/voice-mentions", headers: { "X-Firebase-ID-Token": signIn(SAM) } })).statusCode, 405);
    } finally {
      for (const e of ["duong", "thuc"]) { env.store.col("consoleUsers").delete(`${e}@ph.example`); env.store.col("memberDirectory").delete(`${e}@ph.example`); }
      kanban.clearCaches();
    }
  });

  // ── member directory ──────────────────────────────────────────────────
  await test("the directory follows consoleUsers: added, renamed, removed (no role copied)", async () => {
    const write = (before, after) => kanban.syncMemberDirectoryWrite({ params: { userEmail: "new@ph.example" }, data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } } });
    await write(null, { email: "new@ph.example", role: "admin", displayName: "New Person" });
    const d = env.store.col("memberDirectory").get("new@ph.example");
    assert.strictEqual(d.displayName, "New Person"); assert.ok(!("role" in d));
    await write({ displayName: "New Person" }, { displayName: "Renamed" });
    assert.strictEqual(env.store.col("memberDirectory").get("new@ph.example").displayName, "Renamed");
    await write({ displayName: "Renamed" }, null);
    assert.ok(!env.store.col("memberDirectory").has("new@ph.example"));
  });
  await test("/mcp/kanban/directory-sync fills the directory for any member", async () => {
    env.store.col("memberDirectory").clear();
    const r = await call({ method: "POST", path: "/mcp/kanban/directory-sync", headers: { "X-Firebase-ID-Token": signIn(KIT) } });
    assert.strictEqual(r.statusCode, 200);
    // The bootstrap admin has no consoleUsers row but is a member all the
    // same; its alias (owner.alias@example.com) is not a member of its own.
    const ids = [...env.store.col("consoleUsers").keys()];
    for (const b of ["owner@example.com"]) if (!ids.includes(b)) ids.push(b);
    assert.strictEqual(env.store.col("memberDirectory").size, ids.length);
    assert.ok(env.store.col("memberDirectory").has("owner@example.com"));
    assert.ok(!env.store.col("memberDirectory").has("owner.alias@example.com"));
    const out = await call({ method: "POST", path: "/mcp/kanban/directory-sync", headers: { "X-Firebase-ID-Token": signIn("nobody@example.com") } });
    assert.strictEqual(out.statusCode, 403);
  });

  // ── agent fill (KB-MOD-2) ────────────────────────────────────────────────
  const ctx = { today: "2026-10-21", users: [{ id: HUY, first: "Huy", full: "Lê Quang Huy" }], epics: [{ key: "PH-4", title: "Menu Boards" }], releases: [{ id: "r412", name: "PH 4.12" }], currentRelease: "r412", sprints: [], labels: [] };
  await test("agent fill without a key answers draft: null (the page falls back to its own)", async () => {
    env.authState.secrets.ANTHROPIC_API_KEY = "unset";
    const r = await call({ method: "POST", path: "/mcp/kanban/agent-fill", headers: { "X-Firebase-ID-Token": signIn(SAM) }, body: { transcript: "the sweep is broken", context: ctx } });
    assert.strictEqual(r.statusCode, 200); assert.deepStrictEqual(r.body, { draft: null, reason: "not-configured" });
  });
  await test("agent fill is refused to a viewer and needs a transcript", async () => {
    const v = await call({ method: "POST", path: "/mcp/kanban/agent-fill", headers: { "X-Firebase-ID-Token": signIn(KIT) }, body: { transcript: "x" } });
    assert.strictEqual(v.statusCode, 403);
    const e = await call({ method: "POST", path: "/mcp/kanban/agent-fill", headers: { "X-Firebase-ID-Token": signIn(SAM) }, body: {} });
    assert.strictEqual(e.statusCode, 400);
  });
  await test("with a key: Claude's JSON comes back as a draft, unknown ids dropped", async () => {
    let sent = null;
    class FakeAnthropic {
      constructor(opts) { this.opts = opts; this.beta = { messages: { create: async (req) => { sent = req; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ title: "Offer sweep ignores time zone", description: "Stores outside London expire early.", type: "bug", priority: "highest", assignee: HUY, release: "nope", estimateHours: 4, due: "2026-10-24", sprint: "", labels: ["Menu Boards"], epic: "PH-4", flagged: false }) }] }; } } }; }
    }
    const draft = await kanban.claudeDraft("sk-test", "the offer sweep ignores the time zone, urgent, Huy, four hours", ctx, { Anthropic: FakeAnthropic });
    assert.strictEqual(sent.model, kanban.AGENT_MODEL);
    assert.strictEqual(sent.output_config.format.type, "json_schema");
    assert.match(sent.messages[0].content, /four hours/);
    assert.deepStrictEqual(draft, { title: "Offer sweep ignores time zone", description: "Stores outside London expire early.", type: "bug", priority: "highest", assignee: HUY, release: "", sprint: "", epic: "PH-4", due: "2026-10-24", labels: ["menu-boards"], flagged: false, estimate: 4 });
  });
  await test("a refusal or unreadable answer gives no draft", async () => {
    const make = (resp) => class { constructor() { this.beta = { messages: { create: async () => resp } }; } };
    assert.strictEqual(await kanban.claudeDraft("k", "x", ctx, { Anthropic: make({ stop_reason: "refusal", content: [] }) }), null);
    assert.strictEqual(await kanban.claudeDraft("k", "x", ctx, { Anthropic: make({ stop_reason: "end_turn", content: [{ type: "text", text: "not json" }] }) }), null);
  });

  // TC-45d of kanban-staff-board/docs/E2E-TEST-PLAN.md: the fourth way to move a ticket (the three
  // others, mouse drag, touch drag and the Status menu, are in the browser suites). One ticket walks every
  // ordered move between the seven places (Backlog, Ready for Dev, In Progress, Ready for Testing,
  // Approved for Deployment, Completed, Withdrawn): 42 moves, each checked for what the board reads.
  await test("TC-45d kanban_move_task: all 42 moves between the seven places", async () => {
    const { allMoves, PLACES } = await import("../../kanban-staff-board/test/lib/driver.mjs");
    const label = { backlog: "Backlog", "ready-for-dev": "Ready for Dev", "in-progress": "In Progress", "ready-for-testing": "Ready for Testing", approved: "Approved for Deployment", completed: "Completed", withdrawn: "Withdrawn" };
    const made = await tool(sam, "kanban_create_task", { title: "Walks every move", assignee: HUY, estimate: "5h" });
    const key = made.json.key;
    const moves = allMoves(PLACES.map((p) => p.id));
    assert.strictEqual(moves.length, 42);
    let assignee = HUY, prev = "";
    for (const [i, [from, to]] of moves.entries()) {
      const pl = PLACES.find((p) => p.id === to);
      const before = activity(key).length;
      const r = await tool(sam, "kanban_move_task", pl.status === "done" ? { key, status: "done", resolution: pl.resolution }   : pl.status === "ready-for-testing" ? { key, status: pl.status, tester: ROB } : { key, status: pl.status });
      const at = `move ${i + 1} ${from} → ${to}`;
      assert.ok(!r.isError && r.json.moved === true, `${at}: ${r.text}`);
      const t = task(key);
      assert.strictEqual(t.status, pl.status, at);
      assert.strictEqual(t.resolution || null, pl.resolution || null, `${at}: resolution`);
      assert.strictEqual(t.open, pl.status !== "done", `${at}: open`);
      if (pl.status === "done") assert.ok(t.closedAt, `${at}: closedAt set`); else assert.ok(!("closedAt" in t), `${at}: closedAt cleared`);
      // the testing hand-off
      if (to === "ready-for-testing" && assignee !== ROB) { prev = assignee; assignee = ROB; }
      else if (from === "ready-for-testing" && (to === "in-progress" || to === "ready-for-dev") && prev) assignee = prev;
      assert.strictEqual(t.assignee, assignee, `${at}: assignee`);
      const lines = activity(key);
      assert.strictEqual(lines.length, before + 1, `${at}: one activity line`);
      assert.ok(lines[lines.length - 1].startsWith(`${label[from]} → ${label[to]}`), `${at}: "${lines[lines.length - 1]}"`);
      assert.strictEqual(r.json.status, pl.status); assert.strictEqual(r.json.resolution || null, pl.resolution || null);
    }
    // moving to where it already is changes nothing
    const again = await tool(sam, "kanban_move_task", { key, status: "backlog" }); // the circuit ends where it began
    assert.strictEqual(again.json.moved, false);
  });

  // TC-44 (server half): what the board writes when a person moves or edits a card is what kanban_get_task
  // returns. The browser half (a ticket made over MCP appears on an open board) is in the console UI suite.
  await test("TC-44 a change made on the board is what kanban_get_task returns", async () => {
    const made = await tool(sam, "kanban_create_task", { title: "Moved by hand on the board", assignee: HUY, estimate: "2h" });
    const key = made.json.key;
    // the page's updateTask: one batch with the ticket's fields and an activity line
    const edited = { ...task(key), status: "in-progress", resolution: null, open: true, priority: "highest", labels: ["from-the-board"], updatedBy: HUY };
    env.store.col("kanbanTasks").set(key, edited);
    env.store.col("kanbanCards").set(key, { ...core.cardOf(edited), updatedBy: HUY }); // (the page writes both in one batch)
    env.store.col(`kanbanTasks/${key}/activity`).set("a-board", { who: HUY, text: "Backlog → In Progress", at: new Date() });
    env.store.col(`kanbanTasks/${key}/comments`).set("c-board", { author: HUY, text: "Started on this", html: "<p>Started on this</p>", at: new Date() });
    const got = await tool(sam, "kanban_get_task", { key });
    assert.ok(!got.isError, got.text);
    assert.strictEqual(got.json.status, "in-progress");
    assert.strictEqual(got.json.priority, "highest");
    assert.ok(got.json.activity.some((a) => a.text === "Backlog → In Progress" && a.who === HUY));
    assert.strictEqual(got.json.comments[0].text, "Started on this");
    // and the other way: a change over MCP is what the board's store would read
    await tool(sam, "kanban_move_task", { key, status: "done", resolution: "completed" });
    const t = task(key);
    assert.strictEqual(t.open, false); assert.strictEqual(t.status, "done"); assert.strictEqual(t.updatedBy, SAM);
  });
  await test("a ticket with no release can be given one later", async () => {
    const r = await tool(sam, "kanban_create_task", { title: "Create a one-pager" });
    assert.ok(!r.isError, r.text);
    assert.strictEqual(task(r.json.key).release, "");
    const u = await tool(sam, "kanban_update_task", { key: r.json.key, release: "r412" });
    assert.ok(!u.isError, u.text);
    assert.strictEqual(task(r.json.key).release, "r412");
  });

  // ── aliases (consoleConfig/identity → core.PERSON_ALIASES) ─────────────────────────────────────
  await test("an alias is never a person of its own: not listed, and folds into its owner", async () => {
    const ALIAS = "owner.alias@example.com";
    env.store.col("memberDirectory").set(ALIAS, { email: ALIAS, displayName: "", photoUrl: "", disabled: false });
    const ppl = await tool(sam, "kanban_list_people");
    const emails = ppl.json.people.map((p) => p.email);
    assert.ok(emails.includes(ROB) && !emails.includes(ALIAS), emails.join(", "));
    assert.strictEqual(ppl.json.people.find((p) => p.email === ROB).name.includes("@"), false, "named, not shown as an address");
    // assigning, reporting and mentioning by the alias all land on the owner
    const made = await tool(sam, "kanban_create_task", { title: "Alias assignee", assignee: ALIAS, reporter: ALIAS });
    assert.ok(!made.isError, made.text);
    assert.strictEqual(task(made.json.key).assignee, ROB);
    assert.strictEqual(task(made.json.key).reporter, ROB);
    const a = await tool(sam, "kanban_assign_task", { key: made.json.key, assignee: ALIAS });
    assert.ok(!a.isError, a.text);
    assert.strictEqual(task(made.json.key).assignee, ROB);
    const c = await tool(sam, "kanban_comment", { key: made.json.key, text: "over to you", mention: [ALIAS] });
    assert.deepStrictEqual(c.json.notified, [ROB]);
    const mine = await tool(sam, "kanban_list_tasks", { assignee: ALIAS });
    assert.ok(mine.json.tasks.some((t) => t.key === made.json.key));
  });
  await test("an agent signed in as the alias works as its owner: \"me\" and authorship", async () => {
    const ALIAS = "owner.alias@example.com";
    const alias = await connect(ALIAS);
    const who = await tool(alias, "kanban_create_task", { title: "Note to self", assignee: "me" });
    assert.ok(!who.isError, who.text);
    const t = task(who.json.key);
    assert.strictEqual(t.assignee, ROB);
    assert.strictEqual(t.createdBy, ROB);
    const mine = await tool(alias, "kanban_list_tasks", { assignee: "me" });
    assert.ok(mine.json.tasks.some((x) => x.key === who.json.key));
  });
  await test("the directory never keeps an entry for an alias", async () => {
    const ALIAS = "owner.alias@example.com";
    env.store.col("consoleUsers").set(ALIAS, { email: ALIAS, role: "admin" });
    await kanban.syncWholeDirectory();
    assert.strictEqual(env.store.col("memberDirectory").get(ALIAS), undefined);
    env.store.col("memberDirectory").set(ALIAS, { email: ALIAS });
    await kanban.syncMemberDirectoryWrite({ params: { userEmail: ALIAS }, data: { before: null, after: { exists: true, data: () => ({ email: ALIAS, role: "admin" }) } } });
    assert.strictEqual(env.store.col("memberDirectory").get(ALIAS), undefined);
    env.store.col("consoleUsers").delete(ALIAS);
  });
  await test("agent fill tells Claude who is speaking, from the token, and folds an alias answer", async () => {
    const c = kanban.cleanContext({ users: [{ id: ROB, first: "Rob" }, { id: "owner.alias@example.com", first: "rob" }, { id: HUY, first: "Huy" }], me: "owner.alias@example.com" });
    assert.deepStrictEqual(c.users.map((u) => u.id), [ROB, HUY]);
    assert.strictEqual(c.me, ROB);
    const d = kanban.draftFromClaude({ title: "Chase the printer", assignee: "owner.alias@example.com" }, c);
    assert.strictEqual(d.assignee, ROB);
    let sent = null;
    class Spy { constructor() { this.beta = { messages: { create: async (req) => { sent = req; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ title: "Chase the printer", assignee: ROB }) }] }; } } }; } }
    const out = await kanban.claudeDraft("k", "remind me to chase the printer", kanban.cleanContext({ users: [{ id: ROB, first: "Rob" }], me: ROB }), { Anthropic: Spy });
    assert.strictEqual(out.assignee, ROB);
    assert.match(sent.messages[0].content, /"me":"owner@example.com"/);
    assert.match(sent.system, /speaker/);
  });

  // ── references, links and descriptions an agent relies on ─────────────
  await test("a non-member assignee or reporter is refused; an alias folds to its owner", async () => {
    const bad = await tool(sam, "kanban_create_task", { title: "Nobody", assignee: "nobody@example.com" });
    assert.ok(bad.isError); assert.match(bad.text, /nobody@example\.com isn't a member.*kanban_list_people/);
    const rep = await tool(sam, "kanban_update_task", { key: "PH-1", reporter: "nobody@example.com" });
    assert.ok(rep.isError); assert.match(rep.text, /reporter nobody@example\.com isn't a member/);
    const as = await tool(sam, "kanban_assign_task", { key: "PH-1", assignee: "nobody@example.com" });
    assert.ok(as.isError); assert.match(as.text, /isn't a member.*kanban_list_people/);
    const ok = await tool(sam, "kanban_create_task", { title: "Alias owner", assignee: "owner.alias@example.com" });
    assert.ok(!ok.isError, ok.text); assert.strictEqual(task(ok.json.key).assignee, ROB);
  });
  await test("a release must exist; an id, name or version all find it", async () => {
    env.store.col("releases").set("rDSP", { name: "DSP Integration", version: "5.0", status: "draft", order: 2 });
    const bad = await tool(sam, "kanban_create_task", { title: "No such release", release: "not-a-release" });
    assert.ok(bad.isError); assert.match(bad.text, /release not-a-release isn't a release/);
    const upd = await tool(sam, "kanban_update_task", { key: "PH-1", release: "not-a-release" });
    assert.ok(upd.isError);
    for (const r of ["rDSP", "DSP Integration", "dsp integration", "5.0"]) {
      const ok = await tool(sam, "kanban_create_task", { title: `Release ${r}`, release: r });
      assert.ok(!ok.isError, ok.text); assert.strictEqual(task(ok.json.key).release, "rDSP", r);
    }
    const up = await tool(sam, "kanban_update_task", { key: "PH-1", release: "PH 4.12" });
    assert.ok(!up.isError, up.text); assert.strictEqual(task("PH-1").release, "r412");
  });
  await test("every problem in one error: bad due, bad estimate, unknown epic, non-member, unknown release", async () => {
    const r = await tool(sam, "kanban_create_task", { title: "All wrong", due: "tomorrow", estimate: "lots", epic: "PH-999999", assignee: "nobody@example.com", release: "nope" });
    assert.ok(r.isError);
    for (const re of [/due must be YYYY-MM-DD/, /estimate must be/, /PH-999999 isn't a ticket/, /isn't a member/, /isn't a release/]) assert.match(r.text, re);
  });
  await test("project: a ticket names a console project by id or name; unknown is refused with the other errors; '' clears it", async () => {
    env.store.col("projects").set("pStaff", { name: "Staff Kanban" });
    env.store.col("projects").set("pOther", { name: "Other Project" });
    const byName = await tool(sam, "kanban_create_task", { title: "Project by name", project: "staff kanban" });
    assert.ok(!byName.isError, byName.text); assert.strictEqual(task(byName.json.key).project, "pStaff");
    assert.strictEqual(env.store.col("kanbanCards").get(byName.json.key).project, "pStaff", "the card carries it");
    const byId = await tool(sam, "kanban_create_task", { title: "Project by id", project: "pOther" });
    assert.strictEqual(task(byId.json.key).project, "pOther");
    const bad = await tool(sam, "kanban_create_task", { title: "x", project: "nope", due: "tomorrow" });
    assert.ok(bad.isError); assert.match(bad.text, /project nope isn't a project/); assert.match(bad.text, /due must be YYYY-MM-DD/);
    assert.ok((await tool(sam, "kanban_update_task", { key: byId.json.key, project: "nope" })).isError);
    const set = await tool(sam, "kanban_update_task", { key: byId.json.key, project: "Staff Kanban" });
    assert.ok(!set.isError, set.text); assert.strictEqual(task(byId.json.key).project, "pStaff");
    const clr = await tool(sam, "kanban_update_task", { key: byId.json.key, project: "" });
    assert.ok(!clr.isError, clr.text); assert.strictEqual(task(byId.json.key).project, ""); assert.strictEqual(env.store.col("kanbanCards").get(byId.json.key).project, "");
    const l = await tool(sam, "kanban_list_tasks", { project: "pStaff" });
    assert.deepStrictEqual(l.json.tasks.map((t) => t.key), [byName.json.key]); assert.strictEqual(l.json.tasks[0].project, "pStaff");
    assert.deepStrictEqual((await tool(sam, "kanban_list_tasks", { project: "Staff Kanban" })).json.tasks.map((t) => t.key), [byName.json.key], "a name filters too");
    assert.ok((await tool(sam, "kanban_list_tasks", { project: "nope" })).isError);
    const g = await tool(sam, "kanban_get_task", { key: byName.json.key });
    assert.strictEqual(g.json.project, "pStaff"); assert.strictEqual(g.json.projectName, "Staff Kanban");
    assert.ok((await tool(sam, "kanban_list_people")).json.projects.some((x) => x.id === "pStaff" && x.name === "Staff Kanban"));
  });
  await test("kanban_create_contract_ticket: interface, api-contract ticket and blocks links in one step; refused wholesale on any problem", async () => {
    env.store.col("projects").set("pBe", { name: "Console API" });
    const fe = await tool(sam, "kanban_create_task", { title: "Build the front end" });
    const be = await tool(sam, "kanban_create_task", { title: "Build the back end" });
    const ifaces = () => env.store.col("interfaces"), nTasks = () => env.store.col("kanbanTasks").size;
    const base = { title: "API contract: Staff Kanban data", project: "Staff Kanban", interface: { name: "Staff Kanban ↔ Console API", contentMd: "# Draft\nGET /tickets", with: { type: "project", id: "pBe" } }, blocks: [fe.json.key, be.json.key] };
    // refused: nothing is created
    const before = { i: ifaces().size, t: nTasks(), counter: JSON.stringify(env.store.col("kanbanCounters").get("main")) };
    const untouched = () => { assert.strictEqual(ifaces().size, before.i); assert.strictEqual(nTasks(), before.t); assert.strictEqual(JSON.stringify(env.store.col("kanbanCounters").get("main")), before.counter); };
    const unknown = await tool(sam, "kanban_create_contract_ticket", Object.assign({}, base, { blocks: [fe.json.key, "PH-9999"] }));
    assert.ok(unknown.isError); assert.match(unknown.text, /no such ticket PH-9999/); untouched();
    const big = await tool(sam, "kanban_create_contract_ticket", Object.assign({}, base, { interface: Object.assign({}, base.interface, { contentMd: "x".repeat(20001) }), blocks: ["PH-9999"], artifactVersion: 7 }));
    assert.ok(big.isError); assert.match(big.text, /limited to 20000/); assert.match(big.text, /PH-9999/); assert.match(big.text, /artifactVersion 7/, "every problem comes back together"); untouched();
    const nobody = await tool(sam, "kanban_create_contract_ticket", Object.assign({}, base, { interface: Object.assign({}, base.interface, { with: { type: "project", id: "nope" } }), blocks: [] }));
    assert.ok(nobody.isError); assert.match(nobody.text, /No project with id nope/); assert.match(nobody.text, /at least one story/); untouched();
    // the happy path
    env.store.col("projects").set("pStaff", { name: "Staff Kanban" });
    const ok = await tool(sam, "kanban_create_contract_ticket", Object.assign({}, base, { labels: ["draft"] }));
    assert.ok(!ok.isError, ok.text);
    const t = env.store.col("kanbanTasks").get(ok.json.key);
    assert.deepStrictEqual(t.labels, ["api-contract", "draft"]); assert.strictEqual(t.project, "pStaff"); assert.strictEqual(t.status, "backlog");
    assert.strictEqual(ifaces().size, before.i + 1);
    const iface = ifaces().get(t.interfaceId);
    assert.strictEqual(iface.name, "Staff Kanban ↔ Console API"); assert.deepStrictEqual(iface.projectIds, ["pStaff", "pBe"]); assert.strictEqual(iface.createdByEmail, SAM); assert.strictEqual(iface.createdVia, "mcp");
    assert.deepStrictEqual(t.links, [{ type: "blocks", key: fe.json.key }, { type: "blocks", key: be.json.key }]);
    for (const k of [fe.json.key, be.json.key]) assert.ok(env.store.col("kanbanTasks").get(k).links.some((l) => l.type === "is blocked by" && l.key === ok.json.key), `${k} is blocked by the contract`);
    assert.match(ok.json.docsUrl, new RegExp(`#docs/pStaff\\?interface=${t.interfaceId}$`));
    const g = await tool(sam, "kanban_get_task", { key: ok.json.key });
    assert.deepStrictEqual(g.json.interface, { id: t.interfaceId, name: "Staff Kanban ↔ Console API", docsUrl: ok.json.docsUrl });
    assert.strictEqual((await tool(sam, "kanban_get_task", { key: fe.json.key })).json.interface, null);
    // a viewer may not
    const viewer = await tool(kit, "kanban_create_contract_ticket", base);
    assert.ok(viewer.isError);
  });
  await test("kanban_list_tasks: no status covers open tickets only, as its description says", async () => {
    const desc = mcp.__test.TOOLS.find((x) => x.name === "kanban_list_tasks").description;
    assert.match(desc, /every open ticket/); assert.doesNotMatch(desc, /Without a release it covers every open ticket and the 300/);
    const made = await tool(sam, "kanban_create_task", { title: "Closed for list" });
    await tool(sam, "kanban_move_task", { key: made.json.key, status: "done", resolution: "completed" });
    const open = await tool(sam, "kanban_list_tasks", {});
    assert.ok(!open.json.tasks.some((t) => t.key === made.json.key));
    const done = await tool(sam, "kanban_list_tasks", { status: "done" });
    assert.ok(done.json.tasks.some((t) => t.key === made.json.key));
  });
  // ── Cross-board dependencies (yrjTyVBTfy09asCsoxqN) ────────────────────
  await test("cross-board: a Kanban ticket blocked by an Agent Board ticket is locked until it is live, then unlocks and tells the assignee", async () => {
    const AG = "D6vfWEpZiFLuXnqZ5ejK";
    env.store.col("backlogItems").set(AG, { title: "PH Website: WordPress MCP for board sessions", status: "backlog", projectId: "p-web" });
    const bad = await tool(sam, "kanban_create_task", { title: "Rob's setup step", links: [{ type: "is blocked by", key: "Zz0000000000000000zZ" }] });
    assert.ok(bad.isError && /no such Agent Board ticket/.test(bad.text), bad.text);
    const k = (await tool(sam, "kanban_create_task", { title: "Rob's setup step", assignee: ROB, links: [{ type: "is blocked by", key: AG }, { type: "relates to", key: AG }] })).json.key;
    assert.deepStrictEqual(task(k).links, [{ type: "is blocked by", key: AG }], "an agent id is kept as typed, and only on blocks / is blocked by");
    // The server mirrors the agent side (functions/kanban-deps.js trigger).
    const deps = require("../functions/kanban-deps");
    const ev = (col, id, before, after, n) => ({ id: `ev-${n}`, params: col === "kanbanTasks" ? { key: id } : { itemId: id }, data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } } });
    await deps.taskWritten(ev("kanbanTasks", k, null, task(k), 1));
    assert.deepStrictEqual(env.store.col("backlogItems").get(AG).kanbanBlocks, [k], "the agent ticket says it blocks the Kanban ticket");
    const lock = env.store.col("kanbanLocks").get(k);
    assert.ok(lock && lock.locked, JSON.stringify(lock));
    assert.deepStrictEqual(lock.waitingOn.map((r) => [r.board, r.key, r.column]), [["agent", AG, "Backlog"]]);
    const g = await tool(sam, "kanban_get_task", { key: k });
    assert.strictEqual(g.json.locked, true);
    assert.deepStrictEqual(g.json.dependencies.map((d) => [d.direction, d.board, d.key, d.column, d.delivered]), [["is blocked by", "agent", AG, "Backlog", false]]);
    const refused = await tool(sam, "kanban_move_task", { key: k, status: "in-progress" });
    assert.ok(refused.isError && refused.text.includes(AG) && /locked/.test(refused.text), refused.text);
    assert.ok((await tool(sam, "kanban_move_task", { key: k, status: "done", resolution: "completed" })).isError, "nor straight to Completed");
    assert.ok(!(await tool(sam, "kanban_move_task", { key: k, status: "ready-for-dev" })).isError, "Ready for Dev is allowed");
    // The agent ticket goes live: the lock lifts and the assignee is told.
    const before = env.store.col("backlogItems").get(AG);
    const after = Object.assign({}, before, { status: "published-live", mergeCommit: "abc" });
    env.store.col("backlogItems").set(AG, after);
    await deps.agentWritten(ev("backlogItems", AG, before, after, 2));
    assert.strictEqual(env.store.col("kanbanLocks").get(k).locked, false);
    const note = [...env.store.col("kanbanNotifications").values()].find((x) => x.kind === "unlocked" && x.taskKey === k);
    assert.ok(note && note.to === ROB && note.text === `${k} is ready to start: its blocker is live`, JSON.stringify(note));
    const moved = await tool(sam, "kanban_move_task", { key: k, status: "in-progress" });
    assert.ok(!moved.isError, moved.text);
  });
  await test("cross-board: an agent ticket can build after a Kanban ticket; both sides show it", async () => {
    const AG = "Ag0000000000000000x1";
    env.store.col("backlogItems").set(AG, { title: "Agent work after the Kanban step", status: "backlog", projectId: "p-web", ownerEmail: SAM });
    const k = (await tool(sam, "kanban_create_task", { title: "Kanban blocker" })).json.key;
    const deps = require("../functions/kanban-deps");
    const before = env.store.col("backlogItems").get(AG);
    const after = Object.assign({}, before, { dependsOnItemIds: [k] });
    env.store.col("backlogItems").set(AG, after);
    await deps.agentWritten({ id: "ev-3", params: { itemId: AG }, data: { before: { exists: true, data: () => before }, after: { exists: true, data: () => after } } });
    assert.ok(task(k).links.some((l) => l.type === "blocks" && l.key === AG), JSON.stringify(task(k).links));
    const gi = await tool(sam, "get_backlog_item", { itemId: AG });
    assert.deepStrictEqual(gi.json.dependsOn.map((d) => [d.id, d.board, d.column, d.delivered]), [[k, "kanban", "Backlog", false]]);
    assert.strictEqual(gi.json.locked, true);
    const bo = require("../functions/build-order");
    const plan = bo.planBuildOrder([{ id: AG, title: "x", dependsOnItemIds: [k] }], { depsById: { [k]: bo.kanbanDependency(k, task(k)) } });
    assert.strictEqual(plan.held.length, 1, "held from build while the Kanban ticket is open");
    await tool(sam, "kanban_move_task", { key: k, status: "done", resolution: "completed" });
    const plan2 = bo.planBuildOrder([{ id: AG, title: "x", dependsOnItemIds: [k] }], { depsById: { [k]: bo.kanbanDependency(k, task(k)) } });
    assert.strictEqual(plan2.fire.length, 1, "released once it is Completed");
    assert.strictEqual((await tool(sam, "get_backlog_item", { itemId: AG })).json.locked, false);
  });
  await test("cross-board: Kanban links on the same board lock too; withdrawing a blocker unlocks", async () => {
    const a = (await tool(sam, "kanban_create_task", { title: "Waits" })).json.key;
    const b = (await tool(sam, "kanban_create_task", { title: "Blocker" })).json.key;
    await tool(sam, "kanban_update_task", { key: a, links: [{ type: "is blocked by", key: b }] });
    const r = await tool(sam, "kanban_move_task", { key: a, status: "in-progress" });
    assert.ok(r.isError && r.text.includes(b), r.text);
    await tool(sam, "kanban_move_task", { key: b, status: "done", resolution: "withdrawn" });
    assert.ok(!(await tool(sam, "kanban_move_task", { key: a, status: "in-progress" })).isError);
  });
  await test("cross-board: a locked parent is not rolled up to Ready for Testing when its children are done", async () => {
    const parent = (await tool(sam, "kanban_create_task", { title: "Locked parent" })).json.key;
    const blocker = (await tool(sam, "kanban_create_task", { title: "Open blocker" })).json.key;
    const child = (await tool(sam, "kanban_create_task", { title: "Only child", epic: parent })).json.key;
    await tool(sam, "kanban_update_task", { key: parent, links: [{ type: "is blocked by", key: blocker }] });
    assert.ok((await tool(sam, "kanban_move_task", { key: parent, status: "ready-for-testing" })).isError, "the direct move is refused");
    const done = await tool(sam, "kanban_move_task", { key: child, status: "done", resolution: "completed" });
    assert.ok(!done.isError, done.text);
    assert.strictEqual(done.json.parentsMovedToTesting, undefined);
    assert.deepStrictEqual(done.json.parentsLocked, [parent]);
    assert.strictEqual(task(parent).status, "backlog", "the roll-up leaves a locked parent where it is");
    assert.ok(activity(parent).some((l) => /locked until its blocker is delivered/.test(l)), JSON.stringify(activity(parent)));
    // Once the blocker is delivered, the next roll-up moves it.
    await tool(sam, "kanban_move_task", { key: blocker, status: "done", resolution: "completed" });
    const again = await tool(sam, "kanban_move_task", { key: child, status: "in-progress" });
    assert.ok(!again.isError, again.text);
    const redone = await tool(sam, "kanban_move_task", { key: child, status: "done", resolution: "completed" });
    assert.deepStrictEqual(redone.json.parentsMovedToTesting, [parent]);
  });
  await test("TC-39 links are stored on both tickets with the reverse type; removing from either side removes both", async () => {
    const a = (await tool(sam, "kanban_create_task", { title: "Link A" })).json.key;
    const b = (await tool(sam, "kanban_create_task", { title: "Link B" })).json.key;
    const c = (await tool(sam, "kanban_create_task", { title: "Link C", links: [{ type: "duplicates", key: a }, { type: "relates to", key: b }] })).json.key;
    const has = (k, type, other) => (task(k).links || []).some((l) => l.type === type && l.key === other);
    assert.ok(has(a, "is duplicated by", c) && has(b, "relates to", c), "created with links: stored on the other tickets too");
    await tool(sam, "kanban_update_task", { key: a, links: [{ type: "duplicates", key: c }, { type: "blocks", key: b }] });
    assert.ok(has(b, "is blocked by", a) && has(c, "is duplicated by", a), JSON.stringify([task(b).links, task(c).links]));
    assert.ok(!has(c, "duplicates", a), "replacing A's links drops the old one from C as well");
    const reads = () => env.store.reads.get("kanbanTasks") || 0;
    const before = reads();
    const gb = await tool(sam, "kanban_get_task", { key: b });
    assert.ok(reads() - before <= 2, "kanban_get_task reads the ticket and the one it is blocked by, not the collection");
    assert.ok(gb.json.links.some((l) => l.type === "is blocked by" && l.key === a), JSON.stringify(gb.json.links));
    assert.ok(gb.json.links.some((l) => l.type === "relates to" && l.key === c));
    // removing from the other side removes both
    await tool(sam, "kanban_update_task", { key: b, links: [{ type: "relates to", key: c }] });
    assert.ok(!has(a, "blocks", b) && !has(b, "is blocked by", a));
    assert.ok(has(a, "duplicates", c) && has(c, "is duplicated by", a), "other links stay");
    assert.ok(activity(a).includes(`unlinked: blocks ${b}`), activity(a).join(" | "));
    assert.deepStrictEqual(cardDrift(), []);
  });
  await test("links to nowhere or to the ticket itself are refused", async () => {
    const a = (await tool(sam, "kanban_create_task", { title: "Self link" })).json.key;
    const self = await tool(sam, "kanban_update_task", { key: a, links: [{ type: "relates to", key: a }] });
    assert.ok(self.isError && /itself/.test(self.text), self.text);
    const nowhere = await tool(sam, "kanban_create_task", { title: "Nowhere", links: [{ type: "blocks", key: "PH-99999" }] });
    assert.ok(nowhere.isError && /no such ticket/.test(nowhere.text), nowhere.text);
  });
  await test("the links backfill makes one-sided links two-sided, idempotently, and stamps the settings", async () => {
    const a = (await tool(sam, "kanban_create_task", { title: "Old A" })).json.key;
    const b = (await tool(sam, "kanban_create_task", { title: "Old B" })).json.key;
    env.store.col("kanbanTasks").set(a, { ...task(a), links: [{ type: "blocks", key: b }, { type: "duplicates", key: "PH-99999" }] });
    const run = () => kanban.backfillLinksSlice({});
    const first = await run();
    assert.strictEqual(first.done, true); assert.strictEqual(first.links, 1);
    assert.deepStrictEqual(task(b).links, [{ type: "is blocked by", key: a }]);
    const again = await run();
    assert.strictEqual(again.links, 0); assert.deepStrictEqual(task(b).links, [{ type: "is blocked by", key: a }]);
    assert.ok(env.store.col("kanbanSettings").get("main").linksTwoSidedAt, "stamped");
  });
  await test("kanban_get_task returns descriptionHtml beside the text", async () => {
    const k = (await tool(sam, "kanban_create_task", { title: "Rich", description: '<h2>Heading</h2><p>See <a href="https://example.com/x">the page</a></p>' })).json.key;
    const g = await tool(sam, "kanban_get_task", { key: k });
    assert.match(g.json.descriptionHtml, /<h2>Heading<\/h2>.*href="https:\/\/example\.com\/x"/);
    assert.match(g.json.description, /Heading/); assert.doesNotMatch(g.json.description, /<h2>/);
  });
  await test("assigning to the same person, or an alias of them, logs no reassignment", async () => {
    const k = (await tool(sam, "kanban_create_task", { title: "Same owner", assignee: ROB })).json.key;
    await tool(sam, "kanban_assign_task", { key: k, assignee: "owner.alias@example.com" });
    await tool(sam, "kanban_update_task", { key: k, assignee: "owner.alias@example.com" });
    assert.ok(!activity(k).some((t) => /reassigned/.test(t)), activity(k).join(" | "));
    assert.strictEqual(task(k).assignee, ROB);
  });

  // ── board cards (kanbanCards) and the backfill ───────────────────────────
  await test("the card check can fail: a ticket changed without its card, a card without a ticket", async () => {
    assert.deepStrictEqual(cardDrift(), []);
    const t = task("PH-1");
    env.store.col("kanbanTasks").set("PH-1", { ...t, title: "Changed behind the card's back" });
    assert.match(cardDrift().join(";"), /PH-1\.title/);
    env.store.col("kanbanTasks").set("PH-1", t);
    env.store.col("kanbanCards").set("PH-99", { ...env.store.col("kanbanCards").get("PH-1"), key: "PH-99" });
    assert.match(cardDrift().join(";"), /PH-99: card without a ticket/);
    env.store.col("kanbanCards").delete("PH-99");
    env.store.col("kanbanCards").delete("PH-1");
    assert.match(cardDrift().join(";"), /PH-1: no card/);
    env.store.col("kanbanCards").set("PH-1", { ...core.cardOf(t), updatedAt: new Date(), updatedBy: SAM });
    assert.deepStrictEqual(cardDrift(), []);
  });
  await test("a card holds the 20 board fields and nothing of the description, and equals the ticket's", async () => {
    const c = env.store.col("kanbanCards").get("PH-1"), t = task("PH-1");
    // agentTotal / agentDone ride on a card only once its ticket has agent tickets (Send to Agent).
    assert.deepStrictEqual(Object.keys(c).sort(), [...core.CARD_FIELDS.filter((f) => !["agentTotal", "agentDone"].includes(f)), "updatedAt", "updatedBy"].sort());
    for (const f of ["description", "descriptionText", "searchTokens", "links", "attachments", "mentions"]) assert.ok(!(f in c), f);
    assert.strictEqual(c.attachmentCount, (t.attachments || []).length);
    assert.strictEqual(c.commentCount, t.commentCount);
  });
  await test("a comment and a flag are on the card as well as on the ticket", async () => {
    const before = env.store.col("kanbanCards").get("PH-1").commentCount;
    await tool(sam, "kanban_comment", { key: "PH-1", text: "Counted on the card too." });
    assert.strictEqual(env.store.col("kanbanCards").get("PH-1").commentCount, before + 1);
    await tool(sam, "kanban_flag_task", { key: "PH-1", flagged: true });
    assert.strictEqual(env.store.col("kanbanCards").get("PH-1").flagged, true);
  });
  await test("list and release report read the cards; a text search reads the tickets", async () => {
    env.store.col("kanbanCards").set("PH-1", { ...env.store.col("kanbanCards").get("PH-1"), title: "ONLY ON THE CARD" });
    const l = await tool1(sam, "kanban_list_tasks", { assignee: HUY });
    assert.ok(l.json.tasks.some((x) => x.title === "ONLY ON THE CARD"), "the list reads cards");
    const q = await tool1(sam, "kanban_list_tasks", { search: "sweep" });
    assert.ok(q.json.tasks.some((x) => x.key === "PH-1" && x.title !== "ONLY ON THE CARD"), "a search reads tickets");
    const g = await tool1(sam, "kanban_get_task", { key: "PH-1" });
    assert.notStrictEqual(g.json.title, "ONLY ON THE CARD", "kanban_get_task reads the ticket");
    env.store.col("kanbanCards").set("PH-1", { ...core.cardOf(task("PH-1")), updatedAt: new Date(), updatedBy: SAM });
  });
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  await test("/mcp/kanban/backfill: cards from tickets, inline screenshots to Storage, idempotent, sliced", async () => {
    // Tickets the way they were before cards: no card, a description holding two pictures (one repeated).
    const old = { ...task("PH-1"), key: "PH-1", description: `<p>See</p><p><img src="${PNG}"></p><p><img src="${PNG}"><img src="data:image/jpeg;base64,/9j/4AAQSkZJRg=="></p>` };
    env.store.col("kanbanTasks").set("PH-1", old);
    env.store.col("kanbanCards").delete("PH-1");
    env.store.col("kanbanCards").set("PH-ORPHAN", { key: "PH-ORPHAN" });
    env.store.col("kanbanTasks").set("PH-200", { ...task("PH-1"), description: "<p>No pictures</p>", key: "PH-200", number: 200, title: "Closed long ago", status: "done", resolution: "completed", open: false, closedAt: { toMillis: () => 5, _ts: true } });
    env.store.col("kanbanCards").delete("PH-200");
    assert.ok(cardDrift().length >= 2);
    assert.strictEqual((await call({ method: "POST", path: "/mcp/kanban/backfill", headers: { "X-Firebase-ID-Token": signIn("nobody@example.com") } })).statusCode, 403);
    const r = await call({ method: "POST", path: "/mcp/kanban/backfill", headers: { "X-Firebase-ID-Token": signIn(KIT) }, body: {} });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(r.body.done, true); assert.ok(r.body.cards >= 2); assert.strictEqual(r.body.images, 1); assert.strictEqual(r.body.orphans, 1);
    assert.deepStrictEqual(cardDrift(), []);
    const html = task("PH-1").description;
    assert.ok(!/data:image/.test(html), "no inline picture is left");
    const urls = [...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
    assert.strictEqual(urls.length, 3);
    assert.strictEqual(urls[0], urls[1], "the same picture is stored once");
    assert.match(urls[0], /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/kanban%2FPH-1%2F.*-screenshot\.png\?alt=media&amp;token=/);
    assert.strictEqual(Object.keys(env.authState.uploads).length, 2);
    assert.ok(Object.keys(env.authState.uploads).every((p) => p.startsWith("kanban/PH-1/")));
    // again: nothing to do
    const again = await call({ method: "POST", path: "/mcp/kanban/backfill", headers: { "X-Firebase-ID-Token": signIn(KIT) }, body: {} });
    assert.deepStrictEqual([again.body.cards, again.body.images, again.body.orphans], [0, 0, 0]);
    assert.strictEqual(Object.keys(env.authState.uploads).length, 2);
    // sliced: a small slice says it isn't done and where to carry on
    const first = await kanban.backfillSlice({ size: 2 });
    assert.strictEqual(first.done, false); assert.ok(first.after);
    const rest = await kanban.backfillSlice({ after: first.after, size: 1000 });
    assert.strictEqual(rest.done, true);
  });
  await test("while the cards are behind the tickets, tools read the tickets (none disappears) and the write fills its card", async () => {
    env.store.col("kanbanCards").clear();
    kanban.clearCaches("board"); // kanban_get_task (any ticket now lists its children) read the board a moment ago
    assert.strictEqual(await kanban.boardCollection(), "kanbanTasks");
    const l = await tool1(sam, "kanban_list_tasks", {});
    assert.ok(l.json.tasks.length > 3, "every open ticket is listed");
    await tool1(sam, "kanban_flag_task", { key: "PH-3", flagged: false });
    assert.ok(env.store.col("kanbanCards").has("PH-3"));
    await kanban.backfillSlice({ size: 1000 });
    assert.strictEqual(await kanban.boardCollection(), "kanbanCards");
    assert.deepStrictEqual(cardDrift(), []);
  });

  // ── kanban_attach_file (PH-19) ────────────────────────────────────────
  const pngBytes = (n) => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(n, 7)]); // magic bytes only (the screenshot tests stub the browser)
  // A real, decodable png of about n bytes (random pixels don't compress).
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32BE(data.length, 0); h.write(type, 4, "latin1"); const t = Buffer.concat([h.subarray(4), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(t), 0); return Buffer.concat([h.subarray(0, 4), t, c]); };
  const realPng = (n, w) => {
    w = w || 300; const rows = Math.max(1, Math.ceil(n / (w * 4 + 1)));
    const raw = Buffer.alloc(rows * (w * 4 + 1)); require("crypto").randomFillSync(raw); for (let r = 0; r < rows; r++) raw[r * (w * 4 + 1)] = 0;
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(rows, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", require("zlib").deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
  };
  const sha = (b) => require("crypto").createHash("sha256").update(b).digest("hex");
  const attach = (token, args) => tool(token, "kanban_attach_file", Object.assign({ key: "PH-1", name: "home page.png", contentType: "image/png" }, args));
  await test("kanban_attach_file: stored under kanban/PH-n/, listed with a URL, counted on the card, logged and audited", async () => {
    env.authState.uploads = {};
    const before = (task("PH-1").attachments || []).length;
    const png = realPng(200 * 1024);
    const r = await attach(sam, { data: png.toString("base64"), sha256: sha(png), size: png.length });
    assert.ok(!r.isError, r.text);
    assert.strictEqual(r.json.attached, true);
    assert.match(r.json.path, /^kanban\/PH-1\/\d+-[0-9a-f]{6}-home-page\.png$/);
    assert.match(r.json.url, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/kanban%2FPH-1%2F\d+-[0-9a-f]{6}-home-page\.png\?alt=media&token=/);
    assert.strictEqual(env.authState.uploads[r.json.path].contentType, "image/png");
    assert.strictEqual(env.authState.uploads[r.json.path].size, png.length);
    assert.strictEqual(sha(env.authState.uploads[r.json.path].buf), sha(png));
    const t = task("PH-1");
    assert.strictEqual(t.attachments.length, before + 1);
    assert.deepStrictEqual(Object.keys(t.attachments[before]).sort(), ["contentType", "name", "path", "size", "url"]);
    assert.strictEqual(env.store.col("kanbanCards").get("PH-1").attachmentCount, before + 1);
    const g = await tool1(sam, "kanban_get_task", { key: "PH-1" });
    assert.ok(g.json.attachments.some((a) => a.name === "home page.png" && a.url === r.json.url));
    assert.ok(g.json.activity.some((a) => a.who === SAM && a.text === "attached home page.png over MCP"));
    const log = [...env.store.col("mcpAuditLog").values()].filter((a) => a.tool === "kanban_attach_file");
    assert.strictEqual(log.length, 1); assert.strictEqual(log[0].email, SAM);
  });
  await test("kanban_attach_file: inline puts the Storage URL in the description, never a data: URI", async () => {
    const r = await attach(sam, { name: "shot.png", data: realPng(50).toString("base64"), inline: true, caption: "Home <page>" });
    assert.ok(!r.isError, r.text);
    const d = task("PH-1").description;
    assert.ok(!/data:image/.test(d));
    assert.ok(d.includes(`src="${r.json.url.replace(/&/g, "&amp;")}"`), d);
    assert.ok(d.includes("<em>Home &lt;page&gt;</em>"));
    assert.ok(task("PH-1").descriptionText !== undefined);
    assert.strictEqual(task("PH-1").attachments.length, env.store.col("kanbanCards").get("PH-1").attachmentCount);
  });
  await test("kanban_attach_file: a pdf is a plain attachment, and cannot be inline", async () => {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n").toString("base64");
    const r = await attach(sam, { name: "spec.pdf", contentType: "application/pdf", data: pdf });
    assert.ok(!r.isError, r.text);
    const bad = await attach(sam, { name: "spec.pdf", contentType: "application/pdf", data: pdf, inline: true });
    assert.ok(bad.isError); assert.match(bad.text, /image/);
  });
  await test("kanban_attach_file: refuses 6 MB, other types, wrong bytes, bad base64 and unknown tickets, writing nothing", async () => {
    const snapshot = () => JSON.stringify([Object.keys(env.authState.uploads), task("PH-1").attachments.length, env.store.col("kanbanTasks").get("PH-1").description]);
    const was = snapshot();
    const big = await attach(sam, { data: realPng(6 * 1024 * 1024).toString("base64") });
    assert.ok(big.isError); assert.match(big.text, /5 MB/);
    const html = await attach(sam, { name: "x.html", contentType: "text/html", data: Buffer.from("<script>1</script>").toString("base64") });
    assert.ok(html.isError); assert.match(html.text, /png, jpeg, webp or gif/);
    const svg = await attach(sam, { name: "x.svg", contentType: "image/svg+xml", data: Buffer.from("<svg/>").toString("base64") });
    assert.ok(svg.isError);
    const lie = await attach(sam, { data: Buffer.from("<html>not a png</html>").toString("base64") });
    assert.ok(lie.isError); assert.match(lie.text, /aren't a image\/png/);
    const junk = await attach(sam, { data: "not base64!!" });
    assert.ok(junk.isError);
    const none = await attach(sam, { key: "PH-9999", data: realPng(10).toString("base64") });
    assert.ok(none.isError);
    assert.strictEqual(snapshot(), was);
  });
  await test("kanban_attach_file: a viewer is refused (board.write)", async () => {
    const was = Object.keys(env.authState.uploads).length;
    const r = await attach(kit, { data: realPng(10).toString("base64") });
    assert.ok(r.isError);
    assert.strictEqual(Object.keys(env.authState.uploads).length, was);
  });
  await test("kanban_attach_file: images over 1400 px are downscaled before they are stored", async () => {
    const orig = kanban.imageResizer.resize;
    kanban.imageResizer.resize = async (buf) => ({ buf: Buffer.concat([buf.subarray(0, 8), Buffer.alloc(100)]), resized: true });
    try {
      const r = await attach(sam, { name: "wide.png", data: realPng(4000).toString("base64") });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.downscaled, true);
      assert.strictEqual(r.json.size, 108);
      assert.strictEqual(env.authState.uploads[r.json.path].size, 108);
    } finally { kanban.imageResizer.resize = orig; }
  });
  await test("kanban_attach_file: 60 files an hour per member, then refused; the window is per member", async () => {
    const lim = env.store.col("kanbanAttachLimits");
    member("lena@ph.example", "editor", "Lena Editor");
    const kitEditor = await connect("lena@ph.example");
    lim.set(SAM, { windowStart: Date.now() - 60000, count: 59 });
    const last = await attach(sam, { name: "last.png", data: realPng(5).toString("base64") });
    assert.ok(!last.isError, last.text);
    const over = await attach(sam, { data: realPng(5).toString("base64") });
    assert.ok(over.isError); assert.match(over.text, /60 files an hour/);
    assert.strictEqual(lim.get(SAM).count, 60);
    const other = await attach(kitEditor, { data: realPng(5).toString("base64") });
    assert.ok(!other.isError, "another member has their own allowance");
    lim.set(SAM, { windowStart: Date.now() - 3700000, count: 60 });
    const again = await attach(sam, { name: "again.png", data: realPng(5).toString("base64") });
    assert.ok(!again.isError, "a new hour starts a new allowance: " + again.text);
  });

  await test("kanban_attach_file: a truncated png (valid magic bytes, cut-off data) is refused; nothing stored, description unchanged", async () => {
    const png = realPng(20000);
    const snapshot = () => JSON.stringify([Object.keys(env.authState.uploads), task("PH-1").attachments, env.store.col("kanbanTasks").get("PH-1").description]);
    const was = snapshot();
    for (const cut of [png.subarray(0, 2385), png.subarray(0, png.length - 12), png.subarray(0, png.length - 1)]) {
      const r = await attach(sam, { name: "cut.png", data: cut.toString("base64"), inline: true });
      assert.ok(r.isError); assert.match(r.text, /incomplete|can't be decoded/);
    }
    assert.strictEqual(snapshot(), was);
    const jpg = await attach(sam, { name: "x.jpg", contentType: "image/jpeg", data: Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.alloc(500, 1)]).toString("base64") });
    assert.ok(jpg.isError); assert.match(jpg.text, /incomplete|can't be decoded/);
    assert.strictEqual(snapshot(), was);
  });
  await test("kanban_attach_file: a wrong sha256 or size is refused; a right one passes", async () => {
    const png = realPng(3000);
    const was = Object.keys(env.authState.uploads).length;
    const badSha = await attach(sam, { data: png.toString("base64"), sha256: sha(Buffer.from("other")) });
    assert.ok(badSha.isError); assert.match(badSha.text, /sha256 doesn't match/);
    const badSize = await attach(sam, { data: png.toString("base64"), size: png.length - 1 });
    assert.ok(badSize.isError); assert.match(badSize.text, /size says/);
    const notHex = await attach(sam, { data: png.toString("base64"), sha256: "zz" });
    assert.ok(notHex.isError); assert.match(notHex.text, /64 hex/);
    assert.strictEqual(Object.keys(env.authState.uploads).length, was);
    const ok = await attach(sam, { name: "fine.png", data: png.toString("base64"), sha256: sha(png).toUpperCase(), size: png.length });
    assert.ok(!ok.isError, ok.text);
  });

  // ── upload URL route: kanban_create_upload_url → PUT → kanban_attach_uploaded
  const mkUrl = (token, args) => tool(token, "kanban_create_upload_url", Object.assign({ key: "PH-1", name: "exchange.png", contentType: "image/png" }, args));
  const put = (r, buf) => { env.authState.uploads[new URL(r.json.uploadUrl).pathname.split("/").slice(2).join("/")] = { size: buf.length, buf }; };
  const finish = (token, r, args) => tool(token, "kanban_attach_uploaded", Object.assign({ key: "PH-1", uploadId: r.json.uploadId }, args));
  let uploaded;
  await test("upload URL: sign, PUT, attach inline; the stored sha256 matches, picture and caption are in the description, staging is gone", async () => {
    env.authState.uploads = {}; env.authState.signed = [];
    const png = realPng(500 * 1024);
    const before = task("PH-1").attachments.length;
    const r = await mkUrl(sam, { sha256: sha(png), size: png.length });
    assert.ok(!r.isError, r.text);
    assert.match(r.json.uploadUrl, /^https:\/\/storage\.googleapis\.com\//);
    assert.match(r.json.curlExample, /curl .*-X PUT/);
    assert.strictEqual(r.json.method, "PUT");
    const sig = env.authState.signed[0];
    assert.strictEqual(sig.action, "write"); assert.strictEqual(sig.contentType, "image/png");
    assert.ok(sig.expires - Date.now() <= 15 * 60 * 1000 && sig.expires - Date.now() > 14 * 60 * 1000);
    assert.ok(sig.extensionHeaders["x-goog-content-length-range"].endsWith("5242880"));
    put(r, png);
    const a = await finish(sam, r, { inline: true, caption: "Exchange <page>" });
    assert.ok(!a.isError, a.text);
    assert.strictEqual(a.json.attached, true);
    assert.match(a.json.path, /^kanban\/PH-1\/\d+-[0-9a-f]{6}-exchange\.png$/);
    assert.strictEqual(sha(env.authState.uploads[a.json.path].buf), sha(png));
    assert.deepStrictEqual(Object.keys(env.authState.uploads).filter((p) => p.startsWith("kanban-uploads/")), [], "staging object deleted");
    const t = task("PH-1");
    assert.strictEqual(t.attachments.length, before + 1);
    assert.strictEqual(env.store.col("kanbanCards").get("PH-1").attachmentCount, before + 1);
    assert.ok(t.description.includes(`src="${a.json.url.replace(/&/g, "&amp;")}"`));
    assert.ok(t.description.includes("<em>Exchange &lt;page&gt;</em>"));
    assert.ok(t.attachments.at(-1).caption === "Exchange <page>");
    assert.ok(env.store.col("mcpAuditLog").size && [...env.store.col("mcpAuditLog").values()].some((x) => x.tool === "kanban_attach_uploaded"));
    const again = await finish(sam, r);
    assert.ok(again.isError); assert.match(again.text, /No such upload/);
    uploaded = a.json;
  });
  await test("upload URL: a truncated or mismatching upload is refused and deleted; nothing is stored or inlined", async () => {
    const snapshot = () => JSON.stringify([task("PH-1").attachments, env.store.col("kanbanTasks").get("PH-1").description]);
    const was = snapshot();
    const png = realPng(30000);
    const cut = await mkUrl(sam); put(cut, png.subarray(0, 4000));
    const c = await finish(sam, cut, { inline: true });
    assert.ok(c.isError); assert.match(c.text, /incomplete|can't be decoded/);
    const sh = await mkUrl(sam, { sha256: sha(Buffer.from("nope")) }); put(sh, png);
    const s2 = await finish(sam, sh);
    assert.ok(s2.isError); assert.match(s2.text, /sha256 doesn't match/);
    const sz = await mkUrl(sam); put(sz, png);
    const s3 = await finish(sam, sz, { size: png.length + 1 });
    assert.ok(s3.isError); assert.match(s3.text, /size says/);
    assert.strictEqual(snapshot(), was);
    assert.deepStrictEqual(Object.keys(env.authState.uploads).filter((p) => p.startsWith("kanban-uploads/")), []);
  });
  await test("upload URL: nothing uploaded yet, wrong member, wrong ticket, bad type and oversize are all refused", async () => {
    const r = await mkUrl(sam);
    const early = await finish(sam, r);
    assert.ok(early.isError); assert.match(early.text, /Nothing has been uploaded/);
    put(r, realPng(100));
    const other = await finish(await connect("lena@ph.example"), r);
    assert.ok(other.isError); assert.match(other.text, /No such upload/);
    const wrongKey = await tool(sam, "kanban_attach_uploaded", { key: "PH-2", uploadId: r.json.uploadId });
    assert.ok(wrongKey.isError);
    const svg = await mkUrl(sam, { name: "x.svg", contentType: "image/svg+xml" });
    assert.ok(svg.isError);
    const big = await mkUrl(sam, { size: 6 * 1024 * 1024 });
    assert.ok(big.isError); assert.match(big.text, /5 MB/);
    const none = await mkUrl(sam, { key: "PH-9999" });
    assert.ok(none.isError);
    const viewer = await mkUrl(kit);
    assert.ok(viewer.isError);
  });
  await test("upload URL: an expired URL is refused and its upload deleted; a signing failure is said plainly", async () => {
    const r = await mkUrl(sam); put(r, realPng(100));
    env.store.col("kanbanUploads").get(r.json.uploadId).expiresAt = Date.now() - 1;
    const e = await finish(sam, r);
    assert.ok(e.isError); assert.match(e.text, /expired/);
    assert.ok(!env.store.col("kanbanUploads").has(r.json.uploadId));
    assert.ok(!Object.keys(env.authState.uploads).some((p) => p.endsWith(r.json.uploadId)));
    env.authState.signFails = true;
    try { const f = await mkUrl(sam); assert.ok(f.isError); assert.match(f.text, /Token Creator/); } finally { env.authState.signFails = false; }
  });
  await test("upload URL: counts against the 60 files an hour per member", async () => {
    env.store.col("kanbanAttachLimits").set(SAM, { windowStart: Date.now() - 60000, count: 60 });
    const r = await mkUrl(sam);
    assert.ok(r.isError); assert.match(r.text, /60 files an hour/);
    env.store.col("kanbanAttachLimits").set(SAM, { windowStart: Date.now() - 3700000, count: 60 });
    const ok = await mkUrl(sam);
    assert.ok(!ok.isError, ok.text);
  });

  // ── kanban_remove_attachment ───────────────────────────────────────────
  await test("kanban_remove_attachment: removes the attachment, its Storage object, its inline picture and caption, and nothing else", async () => {
    const other = await attach(sam, { name: "keep.png", data: realPng(500).toString("base64"), inline: true, caption: "Keep me" });
    assert.ok(!other.isError, other.text);
    const kept = other.json.url;
    const count = task("PH-1").attachments.length;
    const descBefore = task("PH-1").description;
    assert.ok(descBefore.includes(uploaded.url.replace(/&/g, "&amp;")));
    const r = await tool(sam, "kanban_remove_attachment", { key: "PH-1", path: uploaded.path });
    assert.ok(!r.isError, r.text);
    assert.strictEqual(r.json.removedFromDescription, true); assert.strictEqual(r.json.fileDeleted, true);
    const t = task("PH-1");
    assert.strictEqual(t.attachments.length, count - 1);
    assert.strictEqual(env.store.col("kanbanCards").get("PH-1").attachmentCount, count - 1);
    assert.ok(!t.attachments.some((a) => a.path === uploaded.path));
    assert.ok(!env.authState.uploads[uploaded.path], "storage object deleted");
    assert.ok(!t.description.includes("Exchange &lt;page&gt;") && !t.description.includes(uploaded.path.split("/").pop().replace(/\./g, "%2E")) && !t.description.includes("exchange.png"));
    assert.ok(t.description.includes(kept.replace(/&/g, "&amp;")) && t.description.includes("<em>Keep me</em>"), "other pictures stay");
    assert.ok(env.authState.uploads[other.json.path], "other file stays");
    assert.strictEqual(t.descriptionText, require("../functions/kanban-core").htmlToText(t.description).slice(0, 20000));
    const g = await tool1(sam, "kanban_get_task", { key: "PH-1" });
    assert.ok(g.json.activity.some((a) => a.who === SAM && a.text === "removed attachment exchange.png over MCP"));
    assert.ok([...env.store.col("mcpAuditLog").values()].some((x) => x.tool === "kanban_remove_attachment" && x.email === SAM));
    const gone = await tool(sam, "kanban_remove_attachment", { key: "PH-1", path: uploaded.path });
    assert.ok(gone.isError);
  });
  await test("kanban_remove_attachment: an attachment naming a file outside the ticket's folder is unlinked, and that file is left alone", async () => {
    // A ticket's attachments are written by members; one can name any path. The server must not delete it.
    const outside = "avatars/someone-else.jpg", otherTicket = "kanban/PH-2/secret.png";
    env.authState.uploads[outside] = { size: 1 }; env.authState.uploads[otherTicket] = { size: 1 };
    const t0 = task("PH-1");
    env.store.col("kanbanTasks").set("PH-1", { ...t0, attachments: [...(t0.attachments || []), { name: "a.jpg", url: "https://example.test/a", path: outside }, { name: "b.png", url: "https://example.test/b", path: otherTicket }, { name: "c.png", url: "https://example.test/c", path: "kanban/PH-1/../PH-2/secret.png" }] });
    for (const p of [outside, otherTicket, "kanban/PH-1/../PH-2/secret.png"]) {
      const r = await tool(sam, "kanban_remove_attachment", { key: "PH-1", path: p });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.fileDeleted, false, `${p} is not deleted`);
      assert.ok(!task("PH-1").attachments.some((x) => x.path === p), "the attachment is off the ticket");
    }
    assert.ok(env.authState.uploads[outside], "a file outside kanban/ stays");
    assert.ok(env.authState.uploads[otherTicket], "another ticket's file stays");
    delete env.authState.uploads[outside]; delete env.authState.uploads[otherTicket];
  });
  await test("kanban_remove_attachment: by name; an ambiguous name asks for the path; unknown, no argument, unknown ticket and viewer are refused", async () => {
    const a = await attach(sam, { name: "dup.png", data: realPng(300).toString("base64") });
    const b = await attach(sam, { name: "dup.png", data: realPng(310).toString("base64") });
    const amb = await tool(sam, "kanban_remove_attachment", { key: "PH-1", name: "dup.png" });
    assert.ok(amb.isError); assert.match(amb.text, /pass the path/);
    const one = await tool(sam, "kanban_remove_attachment", { key: "PH-1", path: a.json.path });
    assert.ok(!one.isError, one.text);
    assert.strictEqual(one.json.removedFromDescription, false);
    const byName = await tool(sam, "kanban_remove_attachment", { key: "PH-1", name: "dup.png" });
    assert.ok(!byName.isError, byName.text); assert.strictEqual(byName.json.path, b.json.path);
    assert.ok((await tool(sam, "kanban_remove_attachment", { key: "PH-1", name: "dup.png" })).isError);
    assert.ok((await tool(sam, "kanban_remove_attachment", { key: "PH-1" })).isError);
    assert.ok((await tool(sam, "kanban_remove_attachment", { key: "PH-9999", name: "x" })).isError);
    assert.ok((await tool(kit, "kanban_remove_attachment", { key: "PH-1", name: "x" })).isError);
  });

  // ── kanban_capture_screenshot[s]: the board renders the page itself ─────
  const captureLib = require("../functions/kanban-capture");
  const ART = "https://offline2online.github.io/rob_ph_demos/dsp-integration/prototype/";
  const fakePage = (over) => Object.assign({ status: 200, finalUrl: ART, text: "Exchange settings\nSave changes", png: pngBytes(300), warnings: [] }, over);
  async function withRenderer(fn, body) {
    const orig = captureLib.renderer.render; const calls = [];
    captureLib.renderer.render = async (o) => { calls.push(o); return fn(o); };
    try { return await body(calls); } finally { captureLib.renderer.render = orig; }
  }
  const cap = (token, args) => tool(token, "kanban_capture_screenshot", Object.assign({ key: "PH-1", url: ART + "#/exchange" }, args));
  await test("kanban_capture_screenshot: renders, stores as an attachment, replaces the Screenshot line in the description", async () => {
    env.authState.uploads = {};
    env.store.col("kanbanTasks").get("PH-1").description = "<p>Exchange settings page.</p><p>Screenshot: https://example.org/old.png</p><p>After.</p>";
    await withRenderer((o) => fakePage({ finalUrl: o.url }), async (calls) => {
      const r = await cap(sam, { caption: "Exchange <settings>" });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.ok, true);
      assert.strictEqual(calls[0].width, 1440); assert.strictEqual(calls[0].height, 900); assert.strictEqual(calls[0].fullPage, true);
      assert.match(r.json.path, /^kanban\/PH-1\/\d+-capture-PH-1\.png$/);
      assert.strictEqual(env.authState.uploads[r.json.path].contentType, "image/png");
      const t = task("PH-1");
      assert.ok(t.attachments.some((a) => a.path === r.json.path && a.caption === "Exchange <settings>"));
      assert.ok(!/Screenshot:/.test(t.description), t.description);
      assert.match(t.description, /<p>Exchange settings page\.<\/p><p><img src="https:\/\/firebasestorage[^"]+capture-PH-1\.png[^"]*" alt="Exchange &lt;settings&gt;"><br><em>Exchange &lt;settings&gt;<\/em><\/p><p>After\.<\/p>/);
      assert.ok(!/data:image/.test(t.description));
      // A second capture replaces the first: one attachment, one picture.
      const again = await cap(sam, {});
      assert.ok(!again.isError, again.text);
      assert.strictEqual(again.json.replacedEarlierCapture, true);
      const t2 = task("PH-1");
      assert.strictEqual(t2.attachments.filter((a) => a.name === "capture-PH-1.png").length, 1);
      assert.strictEqual((t2.description.match(/<img /g) || []).length, 1);
    });
  });
  await test("kanban_capture_screenshot: a URL outside the allowed domains is refused and the browser is never started", async () => {
    await withRenderer(() => { throw new Error("must not render"); }, async (calls) => {
      for (const url of ["https://example.com/x", "http://offline2online.github.io/x", "https://offline2online.github.io.evil.com/x", "https://user:pw@offline2online.github.io/x", "https://offline2online.github.io:8443/x", "https://169.254.169.254/latest/meta-data", "file:///etc/passwd", "not a url"]) {
        const r = await cap(sam, { url });
        assert.ok(r.isError, url);
      }
      assert.strictEqual(calls.length, 0);
    });
  });
  await test("kanban_capture_screenshot: non-200, not-found text and a redirect home are reported and attach nothing", async () => {
    const before = JSON.stringify(task("PH-1").attachments) + task("PH-1").description;
    const was = Object.keys(env.authState.uploads).length;
    const cases = [[{ status: 404 }, /404/], [{ text: "404\nPage not found" }, /doesn't exist/], [{ finalUrl: ART + "#/" }, /redirected/], [{ png: Buffer.alloc(0) }, /no image/]];
    for (const [over, re] of cases) {
      await withRenderer((o) => fakePage(Object.assign({ finalUrl: o.url }, over)), async () => {
        const r = await cap(sam, { url: ART + "#/nope" });
        assert.ok(r.isError); assert.match(r.text, re);
      });
    }
    await withRenderer(() => { throw new Error("net::ERR_NAME_NOT_RESOLVED"); }, async () => { const r = await cap(sam, {}); assert.ok(r.isError); assert.match(r.text, /couldn't be rendered/); });
    assert.strictEqual(JSON.stringify(task("PH-1").attachments) + task("PH-1").description, before);
    assert.strictEqual(Object.keys(env.authState.uploads).length, was);
  });
  await test("kanban_capture_screenshot: viewport and wait are validated and passed on; warnings come back", async () => {
    await withRenderer((o) => fakePage({ finalUrl: o.url, warnings: ["The icon font didn't load"] }), async (calls) => {
      const r = await cap(sam, { width: 1024, height: 700, fullPage: false, waitMs: 3000 });
      assert.ok(!r.isError, r.text);
      assert.deepStrictEqual([calls[0].width, calls[0].height, calls[0].fullPage, calls[0].waitMs], [1024, 700, false, 3000]);
      assert.deepStrictEqual(r.json.warnings, ["The icon font didn't load"]);
      assert.ok((await cap(sam, { width: 50 })).isError);
      assert.ok((await cap(sam, { waitMs: 60000 })).isError);
      assert.ok((await cap(sam, { caption: "x".repeat(301) })).isError);
      assert.ok((await cap(sam, { key: "PH-9999" })).isError);
    });
  });
  await test("kanban_capture_screenshot: a viewer is refused (board.write); no browser installed is said plainly", async () => {
    const r = await cap(kit, {});
    assert.ok(r.isError);
    const orig = captureLib.renderer._render;
    captureLib.renderer._render = async () => { const e = new Error("The screenshot browser isn't installed on the server"); e.code = "no-browser"; throw e; };
    try { const x = await cap(sam, {}); assert.ok(x.isError); assert.match(x.text, /isn't installed/); } finally { captureLib.renderer._render = orig; }
  });
  await test("kanban_capture_screenshots: one call, each page reported on its own; the bad ones attach nothing", async () => {
    member("lena2@ph.example", "editor", "Lena Two");
    const lena = await connect("lena2@ph.example");
    await withRenderer((o) => (/nope/.test(o.url) ? fakePage({ status: 404, finalUrl: o.url }) : fakePage({ finalUrl: o.url })), async (calls) => {
      const r = await tool(lena, "kanban_capture_screenshots", { caption: "As designed", items: [
        { key: "PH-1", url: ART + "#/exchange" }, { key: "PH-3", url: ART + "#/nope" }, { key: "PH-4", url: "https://example.com/x" }, { key: "PH-9999", url: ART },
      ] });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.captured, 1); assert.strictEqual(r.json.failed, 3);
      assert.deepStrictEqual(r.json.results.map((x) => [x.key, x.ok]), [["PH-1", true], ["PH-3", false], ["PH-4", false], ["PH-9999", false]]);
      assert.match(r.json.results[1].error, /404/); assert.match(r.json.results[2].error, /allowed domain/);
      assert.strictEqual(calls.length, 2, "the refused URL and the unknown ticket never reach the browser");
      assert.ok(!(task("PH-3").attachments || []).some((a) => /^capture-/.test(a.name)));
      assert.match(task("PH-1").description, /<em>As designed<\/em>/);
      const all = await tool(lena, "kanban_capture_screenshots", { items: [{ key: "PH-3", url: ART + "#/nope" }] });
      assert.ok(all.isError, "every page failing is an error");
      const many = await tool(lena, "kanban_capture_screenshots", { items: Array.from({ length: 21 }, () => ({ key: "PH-1", url: ART })) });
      assert.ok(many.isError);
    });
  });
  await test("kanban_capture_screenshot: selector(s) and padding are validated and passed to the browser; a missing element attaches nothing", async () => {
    await withRenderer((o) => fakePage({ finalUrl: o.url }), async (calls) => {
      const r = await cap(sam, { selector: "#revenue-card", padding: 12 });
      assert.ok(!r.isError, r.text);
      assert.deepStrictEqual(calls[0].selectors, ["#revenue-card"]); assert.strictEqual(calls[0].padding, 12);
      assert.deepStrictEqual(r.json.selectors, ["#revenue-card"]);
      const pair = await cap(sam, { selectors: ["#a", ".b"] });
      assert.ok(!pair.isError, pair.text);
      assert.deepStrictEqual(calls[1].selectors, ["#a", ".b"]); assert.strictEqual(calls[1].padding, 8);
      await cap(sam, {});
      assert.deepStrictEqual(calls[2].selectors, []);
      for (const bad of [{ padding: 500 }, { selector: 5 }, { selectors: "a" }, { selectors: ["a", "b", "c", "d", "e"] }, { selector: "x".repeat(201) }, { selectors: [""] }]) assert.ok((await cap(sam, bad)).isError, JSON.stringify(bad));
    });
    const before = JSON.stringify(task("PH-1").attachments) + task("PH-1").description;
    const was = Object.keys(env.authState.uploads).length;
    await withRenderer(() => { const e = new Error('Nothing matching the selector "#nope" appeared within 8 seconds.'); e.code = "no-element"; throw e; }, async () => {
      const r = await cap(sam, { selector: "#nope" });
      assert.ok(r.isError); assert.match(r.text, /Nothing matching the selector/); assert.match(r.text, /Nothing was attached/);
    });
    assert.strictEqual(JSON.stringify(task("PH-1").attachments) + task("PH-1").description, before);
    assert.strictEqual(Object.keys(env.authState.uploads).length, was);
  });
  await test("kanban_capture_screenshots: each pair crops to its own selector; the call's selector is the default", async () => {
    member("lena3@ph.example", "editor", "Lena Three");
    const lena = await connect("lena3@ph.example");
    await withRenderer((o) => (o.selectors.includes("#gone") ? (() => { const e = new Error("Nothing matching the selector"); e.code = "no-element"; throw e; })() : fakePage({ finalUrl: o.url })), async (calls) => {
      const r = await tool(lena, "kanban_capture_screenshots", { selector: ".card", items: [
        { key: "PH-1", url: ART, selector: "#revenue" }, { key: "PH-3", url: ART, selectors: ["#a", "#b"] }, { key: "PH-4", url: ART }, { key: "PH-5", url: ART, selector: "#gone" },
      ] });
      assert.ok(!r.isError, r.text);
      assert.deepStrictEqual(calls.map((c) => c.selectors), [["#revenue"], ["#a", "#b"], [".card"], ["#gone"]]);
      assert.deepStrictEqual(r.json.results.map((x) => x.ok), [true, true, true, false]);
      assert.ok(!(task("PH-5").attachments || []).some((a) => /^capture-/.test(a.name)));
    });
  });
  await test("capture: elementsClip crops to the box around the elements, with padding", async () => {
    const boxes = { "#a": { x: 100, y: 200, width: 300, height: 150 }, "#b": { x: 450, y: 220, width: 200, height: 100 }, "#zero": { x: 0, y: 0, width: 0, height: 0 } };
    const page = { waitForSelector: async (sel) => { if (sel === "#nope") { const e = new Error("t"); e.name = "TimeoutError"; throw e; } if (sel === "!!") throw new Error("syntax"); return { evaluate: async () => boxes[sel], dispose: async () => {} }; } };
    assert.deepStrictEqual(await captureLib.elementsClip(page, ["#a"], 8, 2000), { x: 92, y: 192, width: 316, height: 166 });
    assert.deepStrictEqual(await captureLib.elementsClip(page, ["#a", "#b"], 0, 2000), { x: 100, y: 200, width: 550, height: 150 });
    await assert.rejects(captureLib.elementsClip(page, ["#nope"], 8, 2000), (e) => e.code === "no-element" && /within 8 seconds/.test(e.message));
    await assert.rejects(captureLib.elementsClip(page, ["!!"], 8, 2000), (e) => e.code === "no-element" && /isn't valid/.test(e.message));
    await assert.rejects(captureLib.elementsClip(page, ["#zero"], 8, 2000), (e) => e.code === "no-element" && /no size/.test(e.message));
  });
  await test("capture: route comparison, not-found detection and the description placement", () => {
    assert.ok(captureLib.sameRoute(ART + "#/a", ART + "index.html#/a/"));
    assert.ok(!captureLib.sameRoute(ART + "#/a", ART + "#/"));
    assert.ok(!captureLib.sameRoute(ART + "#/a", "https://offline2online.github.io/other/#/a"));
    assert.ok(captureLib.looksMissing("Oops\nPage not found")); assert.ok(!captureLib.looksMissing("Exchange settings"));
    const img = captureLib.imageParagraph("https://x/capture-PH-1.png", "", "capture-PH-1.png");
    assert.strictEqual(captureLib.placeScreenshot("<p>A</p>", img), "<p>A</p>" + img);
    assert.strictEqual(captureLib.placeScreenshot("A\nScreenshot: x\nB", img), "A" + "\n" + img + "\nB".replace("\n", "\n"));
    assert.strictEqual(captureLib.placeScreenshot("<p>Screenshot: a</p><p>Screenshot: b</p>", img), img);
  });

  // ── Notifications (KB-NAV-2): the fan-out, and the two MCP tools ──────────
  const notify = require("../functions/kanban-notify");
  const snap = (d) => ({ exists: d != null, data: () => d });
  const ev = (id, key, before, after) => ({ id, params: { key }, data: { before: snap(before), after: snap(after) } });
  const notesFor = (to) => [...env.store.col("kanbanNotifications").values()].filter((n) => n.to === to);
  const base = { title: "Sweep is broken", status: "in-progress", assignee: HUY, reporter: ROB, updatedBy: ROB, mentions: [], watchers: [] };

  await test("mention: kanban_create_task and kanban_update_task tag people in the description, and the trigger tells exactly those newly tagged", async () => {
    const made = await tool(sam, "kanban_create_task", { title: "Tagged on create", description: "Please look at the offer banner.", mention: [HUY, KIT, HUY] });
    assert.ok(!made.isError, made.text);
    assert.deepStrictEqual(made.json.tagged, [HUY, KIT], "each person once");
    const key = made.json.key, t1 = task(key);
    assert.deepStrictEqual([...t1.mentions].sort(), [HUY, KIT].sort(), "stored where the trigger reads them");
    assert.ok(t1.description.startsWith("<p>Please look at the offer banner.</p>"), "the text is kept");
    for (const e of [HUY, KIT]) assert.ok(t1.description.includes(`<span class="kb-mention" data-user="${e}"`), `${e} has a chip`);
    assert.ok(!t1.descriptionText.includes("data-user"), "the plain text carries names, not markup");
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten(ev("m1", key, null, t1));
    assert.deepStrictEqual([HUY, KIT].map((e) => notesFor(e).map((n) => [n.kind, n.via])), [[["mention", "description"]], [["mention", "description"]]]);
    assert.strictEqual(notesFor(SAM).length, 0, "the person who tagged is told nothing");
    // Tag one more on the ticket as it stands: only they are new.
    const more = await tool(sam, "kanban_update_task", { key, mention: [HUY, ROB] });
    assert.ok(!more.isError, more.text);
    assert.deepStrictEqual(more.json.tagged, [ROB]);
    const t2 = task(key);
    assert.deepStrictEqual([...t2.mentions].sort(), [HUY, KIT, ROB].sort());
    assert.strictEqual((t2.description.match(new RegExp(`data-user="${HUY}"`, "g")) || []).length, 1, "nobody is tagged twice");
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten(ev("m2", key, t1, t2));
    assert.deepStrictEqual(notesFor(ROB).map((n) => n.kind), ["mention"]);
    assert.strictEqual(notesFor(HUY).length + notesFor(KIT).length, 0, "those already tagged are not told again");
    const g = await tool1(sam, "kanban_get_task", { key });
    assert.ok(g.json.activity.some((a) => a.who === SAM && /^tagged .+ in the description$/.test(a.text)), "the log says who was tagged");
    // A new description sent with a mention carries the tag too.
    const both = await tool(sam, "kanban_update_task", { key, description: "Rewritten.", mention: [KIT] });
    assert.ok(!both.isError, both.text);
    assert.ok(task(key).description.startsWith("<p>Rewritten.</p>") && task(key).description.includes(`data-user="${KIT}"`));
    // Refusals: everyone already tagged; someone who isn't a member; too many; a viewer.
    const again = await tool(sam, "kanban_update_task", { key, mention: [KIT] });
    assert.ok(again.isError && /already tagged/.test(again.text), again.text);
    const stranger = await tool(sam, "kanban_update_task", { key, mention: ["nobody@example.com"] });
    assert.ok(stranger.isError && /not a member: nobody@example.com/.test(stranger.text), stranger.text);
    const strangerNew = await tool(sam, "kanban_create_task", { title: "No", mention: ["nobody@example.com"] });
    assert.ok(strangerNew.isError && /not a member/.test(strangerNew.text), strangerNew.text);
    assert.ok(![...env.store.col("kanbanTasks").values()].some((x) => x.title === "No"), "nothing is created when a tag is refused");
    const many = await tool(sam, "kanban_update_task", { key, mention: Array.from({ length: 21 }, (_, i) => `p${i}@example.com`) });
    assert.ok(many.isError, many.text);
    // A name that could carry markup is written as text.
    assert.ok(!/<(script|img)/i.test(task(key).description));
  });

  await test("fan-out: assigned goes to the assignee, never to the person who acted", async () => {
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten(ev("e1", "PH-50", null, { ...base, createdBy: ROB }));
    assert.strictEqual(notesFor(HUY).length, 1); assert.strictEqual(notesFor(HUY)[0].kind, "assigned"); assert.strictEqual(notesFor(HUY)[0].from, ROB);
    assert.strictEqual(notesFor(ROB).length, 0, "Rob acted, so he is told nothing");
    await notify.taskWritten(ev("e2", "PH-50", { ...base }, { ...base, assignee: SAM }));
    assert.strictEqual(notesFor(SAM)[0].kind, "assigned");
  });

  await test("fan-out: a retried delivery writes nothing twice", async () => {
    env.store.col("kanbanNotifications").clear();
    const e = ev("e3", "PH-50", { ...base }, { ...base, assignee: SAM });
    await notify.taskWritten(e); await notify.taskWritten(e);
    assert.strictEqual(notesFor(SAM).length, 1);
  });

  await test("fan-out: a move between columns tells nobody: not the tester it is handed to, not the developer it returns to", async () => {
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten(ev("e4", "PH-50", { ...base, assignee: HUY }, { ...base, assignee: ROB, previousAssignee: HUY, status: "ready-for-testing", updatedBy: HUY }));
    await notify.taskWritten(ev("e5", "PH-50", { ...base, assignee: ROB, previousAssignee: HUY, status: "ready-for-testing" }, { ...base, assignee: HUY, previousAssignee: HUY, status: "in-progress", updatedBy: ROB }));
    // Needs more work hands it to whoever moved it to testing, who need not be the assignee before: still nobody is told.
    await notify.taskWritten(ev("e5n", "PH-50", { ...base, assignee: ROB, previousAssignee: HUY, status: "ready-for-testing", needsMoreWork: null }, { ...base, assignee: KIT, previousAssignee: HUY, status: "ready-for-dev", needsMoreWork: { reason: "r", by: ROB, at: "" }, updatedBy: ROB }));
    await notify.taskWritten(ev("e5b", "PH-50", { ...base, status: "backlog" }, { ...base, status: "in-progress", updatedBy: SAM }));
    assert.strictEqual(env.store.col("kanbanNotifications").size, 0, "no notification for any of the three moves");
    // Someone tagged in the same save is still told, and so is a person made the assignee by hand while it moves.
    await notify.taskWritten(ev("e5c", "PH-50", { ...base, status: "backlog" }, { ...base, status: "in-progress", mentions: [SAM], updatedBy: ROB }));
    assert.deepStrictEqual(notesFor(SAM).map((n) => n.kind), ["mention"]);
    await notify.taskWritten(ev("e5d", "PH-50", { ...base, assignee: HUY, status: "backlog" }, { ...base, assignee: KIT, status: "in-progress", updatedBy: ROB }));
    assert.deepStrictEqual(notesFor(KIT).map((n) => n.kind), ["assigned"]);
  });

  await test("fan-out: a description @mention notifies once, and wins over assigned", async () => {
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten(ev("e6", "PH-50", { ...base, assignee: "" }, { ...base, assignee: HUY, mentions: [HUY, SAM] }));
    assert.deepStrictEqual(notesFor(HUY).map((n) => [n.kind, n.via]), [["mention", "description"]]);
    assert.deepStrictEqual(notesFor(SAM).map((n) => [n.kind, n.via]), [["mention", "description"]]);
    await notify.taskWritten(ev("e7", "PH-50", { ...base, mentions: [HUY] }, { ...base, mentions: [HUY], title: "Renamed" }));
    assert.strictEqual(notesFor(HUY).length, 1, "an old mention is not repeated by an unrelated edit");
  });

  await test("fan-out: closing a ticket is a move too and tells nobody", async () => {
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten(ev("e8", "PH-50", { ...base }, { ...base, status: "done", resolution: "completed", updatedBy: SAM }));
    await notify.taskWritten(ev("e8b", "PH-50", { ...base }, { ...base, status: "done", resolution: "withdrawn", updatedBy: SAM }));
    assert.strictEqual(env.store.col("kanbanNotifications").size, 0);
  });

  await test("fan-out: a comment tells the assignee, reporter and watchers, not its author", async () => {
    env.store.col("kanbanNotifications").clear();
    env.store.col("kanbanTasks").set("PH-51", { ...base, watchers: [KIT] });
    const c = { author: HUY, mentions: [SAM] };
    await notify.commentCreated({ id: "c1", params: { key: "PH-51" }, data: { data: () => c } });
    assert.deepStrictEqual(notesFor(ROB).map((n) => n.kind), ["commented"], "the reporter");
    assert.deepStrictEqual(notesFor(KIT).map((n) => n.kind), ["commented"], "a watcher");
    assert.deepStrictEqual(notesFor(SAM).map((n) => [n.kind, n.via]), [["mention", "comment"]]);
    assert.strictEqual(notesFor(HUY).length, 0, "the commenter is told nothing");
  });

  await test("fan-out: two people whose addresses differ only by punctuation are each told", async () => {
    env.store.col("kanbanNotifications").clear();
    env.store.col("kanbanTasks").set("PH-51", { ...base, watchers: [] });
    const c = { author: HUY, mentions: ["linh.tran@ph.example", "linh_tran@ph.example", "linh-tran@ph.example"] };
    await notify.commentCreated({ id: "c9", params: { key: "PH-51" }, data: { data: () => c } });
    for (const who of c.mentions) assert.strictEqual(notesFor(who).length, 1, `${who} has their own notification`);
    await notify.commentCreated({ id: "c9", params: { key: "PH-51" }, data: { data: () => c } });
    for (const who of c.mentions) assert.strictEqual(notesFor(who).length, 1, `${who}: a redelivery adds nothing`);
  });

  await test("fan-out: editing a comment tells only the people it newly mentions", async () => {
    env.store.col("kanbanNotifications").clear();
    env.store.col("kanbanTasks").set("PH-51", { ...base, watchers: [KIT] });
    const edit = (before, after) => notify.commentEdited({ id: "c2", params: { key: "PH-51" }, data: { before: { data: () => before }, after: { data: () => after } } });
    await edit({ author: HUY, mentions: [SAM] }, { author: HUY, mentions: [SAM, KIT] });
    assert.deepStrictEqual(notesFor(KIT).map((n) => [n.kind, n.via]), [["mention", "comment"]], "the newly named person");
    assert.strictEqual(notesFor(SAM).length, 0, "already named: not told again");
    assert.strictEqual(notesFor(ROB).length, 0, "the reporter isn't told of an edit");
    env.store.col("kanbanNotifications").clear();
    await edit({ author: HUY, mentions: [SAM] }, { author: HUY, mentions: [SAM] });
    assert.strictEqual(env.store.col("kanbanNotifications").size, 0, "an edit that names nobody new tells nobody");
  });

  await test("a reaction on a comment tells nobody and reads nothing (KB-MOD-3b)", async () => {
    env.store.col("kanbanNotifications").clear();
    env.store.col("kanbanTasks").set("PH-51", { ...base, watchers: [KIT] });
    const was = { author: HUY, text: "x", mentions: [SAM] };
    const ev = (before, after) => ({ id: "c3", params: { get key() { throw new Error("the ticket was read"); } }, data: { before: { data: () => before }, after: { data: () => after } } });
    assert.strictEqual(await notify.commentEdited(ev(was, { ...was, reactions: { like: [ROB] } })), null);
    assert.strictEqual(await notify.commentEdited(ev({ author: HUY, text: "x" }, { author: HUY, text: "x", reactions: { rocket: [ROB] } })), null);
    assert.strictEqual(env.store.col("kanbanNotifications").size, 0);
  });

  await test("team performance (KB-PERF): passes, send-backs and reactions are counted once, credited to the developer, whatever order events come in", async () => {
    const perf = require("../functions/kanban-perf");
    const E = env.store.col("kanbanPerfEvents"), T = env.store.col("kanbanTasks"), L = env.store.col("kanbanTasks/PH-70/activity"), C = env.store.col("kanbanTasks/PH-70/comments");
    const snap = (d) => ({ exists: !!d, data: () => d });
    const fire = (time, before, after) => { if (after) T.set("PH-70", after); return perf.taskWritten({ id: "x", time, params: { key: "PH-70" }, data: { before: snap(before), after: snap(after) } }); };
    const line = (who, at, text) => L.set(`l${L.size}`, { who, text, at: new Date(at) });
    const sum = (month) => core.perfSummary([...E.values()].filter((e) => e.month === month));
    const t0 = { type: "task", title: "T", status: "ready-for-testing", assignee: ROB, previousAssignee: HUY, project: "p1", needsMoreWork: null, updatedBy: HUY };
    E.clear(); L.clear(); C.clear();
    line(HUY, "2027-01-02T00:00:00Z", "In Progress → Ready for Testing · reassigned to Rob for testing");
    // Scope extended: not a fail, and still passed first time.
    const scoped = { ...t0, status: "ready-for-dev", assignee: HUY, needsMoreWork: { reason: "more", by: ROB, at: "2027-01-03T00:00:00.000Z", kind: "scope" }, updatedBy: ROB };
    await fire("2027-01-03T00:00:00Z", t0, scoped); await fire("2027-01-03T00:00:00Z", t0, scoped);
    line(ROB, "2027-01-03T00:00:00Z", "marked Scope extended: more");
    const rocket = { ...t0, status: "approved", passRating: { rating: "rocket", by: ROB, at: "2027-01-04T00:00:00.000Z" }, updatedBy: ROB };
    await fire("2027-01-04T00:00:00Z", t0, rocket);
    let p = sum("2027-01").people.get(HUY);
    assert.deepStrictEqual([p.passed, p.firstTime, p.failed, p.scope, p.rocket], [1, 1, 0, 1, 1]);
    assert.strictEqual(sum("2027-01").projects.get("p1").passed, 1); assert.strictEqual(sum("2027-01").people.has(ROB), false, "nothing for the tester");
    // Approved to Completed is no second pass; withdrawing is none at all.
    await fire("2027-01-04T01:00:00Z", rocket, { ...rocket, status: "done", resolution: "completed" });
    await fire("2027-01-04T02:00:00Z", t0, { ...t0, status: "done", resolution: "withdrawn" });
    assert.strictEqual(E.size, 2);
    // Reopened, failed, and passed again next month with Like: the latest pass stands, no longer a first-time one.
    const fixes = { ...scoped, needsMoreWork: { reason: "broken", by: ROB, at: "2027-01-05T00:00:00.000Z" }, passRating: rocket.passRating };
    await fire("2027-01-05T00:00:00Z", { ...t0, passRating: rocket.passRating }, fixes);
    line(ROB, "2027-01-05T00:00:00Z", "marked Needs more work: broken");
    const like = { ...rocket, passRating: { rating: "like", by: ROB, at: "2027-02-02T00:00:00.000Z" } };
    await fire("2027-02-02T00:00:00Z", { ...t0, passRating: rocket.passRating }, like);
    await fire("2027-01-04T00:00:00Z", t0, rocket); // the first pass delivered again, late
    T.set("PH-70", like);
    p = sum("2027-02").people.get(HUY); assert.deepStrictEqual([p.passed, p.firstTime, p.like, p.rocket], [1, 0, 1, 0]);
    p = sum("2027-01").people.get(HUY); assert.deepStrictEqual([p.passed, p.failed, p.scope, p.rocket], [0, 1, 1, 0]);
    // Reactions on the ticket: the developer's; the rater's own like is the same like; your own count for nothing.
    const react = (reactions, time = "2027-02-03T00:00:00Z") => { const was = T.get("PH-70"); return fire(time, was, { ...was, reactions }); };
    await react({ like: [ROB, SAM], lightning: [HUY], lightbulb: [SAM] });
    p = sum("2027-02").people.get(HUY); assert.deepStrictEqual([p.like, p.lightning, p.lightbulb], [2, 0, 1]);
    await react({ like: [ROB], lightning: [HUY], lightbulb: [] });
    p = sum("2027-02").people.get(HUY); assert.deepStrictEqual([p.like, p.lightbulb], [1, 0]);
    // An event that says "added" arriving after the reaction was taken back adds nothing.
    await perf.taskWritten({ id: "late", time: "2027-02-03T00:00:00Z", params: { key: "PH-70" }, data: { before: snap({ ...like, reactions: {} }), after: snap({ ...like, reactions: { speech: [SAM] } }) } });
    assert.strictEqual(sum("2027-02").people.get(HUY).speech, 0);
    // On a comment: whoever wrote it, and gone with it.
    const c = { author: SAM, text: "x", reactions: { speech: [ROB, SAM] } };
    C.set("c1", c); await perf.commentWritten({ time: "2027-02-04T00:00:00Z", params: { key: "PH-70", commentId: "c1" }, data: { before: snap({ author: SAM, text: "x" }), after: snap(c) } });
    assert.strictEqual(sum("2027-02").people.get(SAM).speech, 1);
    C.delete("c1"); await perf.commentWritten({ time: "2027-02-04T01:00:00Z", params: { key: "PH-70", commentId: "c1" }, data: { before: snap(c), after: snap(null) } });
    assert.strictEqual(sum("2027-02").people.has(SAM), false);
    // Epics, and a parent that moved itself, are left out.
    const n = E.size;
    await fire("2027-02-05T00:00:00Z", { ...t0, type: "epic" }, { ...rocket, type: "epic" });
    line(HUY, "2027-02-05T00:00:00Z", "In Progress → Ready for Testing · all its child tickets are done");
    await fire("2027-02-06T00:00:00Z", t0, { ...rocket, type: "bug", updatedBy: SAM });
    assert.strictEqual(E.size, n); assert.strictEqual(E.get("PH-70_pass").month, "2027-02"); assert.strictEqual(E.get("PH-70_pass").at, "2027-02-02T00:00:00.000Z");
    // Any other write reads nothing, and a reaction tells nobody.
    const other = { params: { get key() { throw new Error("read"); } }, data: { before: snap(t0), after: snap({ ...t0, title: "Renamed" }) } };
    assert.strictEqual(await perf.taskWritten(other), null);
    env.store.col("kanbanNotifications").clear();
    await notify.taskWritten({ id: "r1", params: { key: "PH-70" }, data: { before: snap(t0), after: snap({ ...t0, reactions: { like: [SAM] } }) } });
    assert.strictEqual(env.store.col("kanbanNotifications").size, 0);
    E.clear(); L.clear(); C.clear(); T.delete("PH-70");
  });

  await test("kanban_move_task: a rated pass posts its template naming the developer; reasons and refusals; kanban_get_task returns both (KB-PASS-1, KB-BOARD-5b)", async () => {
    const T = env.store.col("kanbanTasks"), A = env.store.col("kanbanTasks/PH-71/activity"), C = env.store.col("kanbanTasks/PH-71/comments");
    const put = (o = {}) => { T.set("PH-71", { ...base, key: "PH-71", number: 71, title: "Login", status: "ready-for-testing", assignee: SAM, previousAssignee: HUY, needsMoreWork: null, commentCount: 0, ...o }); C.clear(); };
    const move = (args) => tool1(sam, "kanban_move_task", { key: "PH-71", ...args }), said = () => [...C.values()];
    A.clear(); A.set("m", { who: HUY, text: "In Progress → Ready for Testing", at: new Date("2027-01-02T00:00:00Z") });
    put(); let r = await move({ status: "approved", rating: "rocket" });
    assert.ok(!r.isError, r.text); assert.strictEqual(r.json.rating, "rocket");
    assert.match(said()[0].text, /^Above and beyond, @Lê Quang Huy!/); assert.deepStrictEqual(said()[0].mentions, [HUY]);
    assert.strictEqual(T.get("PH-71").passRating.rating, "rocket"); assert.strictEqual(T.get("PH-71").passRating.by, SAM); assert.strictEqual(T.get("PH-71").commentCount, 1);
    T.set("PH-71", { ...T.get("PH-71"), reactions: { lightning: [ROB] } });
    const got = (await tool1(sam, "kanban_get_task", { key: "PH-71" })).json;
    assert.strictEqual(got.passRating.rating, "rocket"); assert.deepStrictEqual(got.reactions.map((x) => [x.kind, x.count]), [["lightning", 1]]);
    put(); await move({ status: "done", resolution: "completed", rating: "like", comment: "Neat, ${AssigneeName}" }); assert.strictEqual(said()[0].text, "Neat, @Lê Quang Huy");
    put(); await move({ status: "approved", rating: "like", comment: "" }); assert.strictEqual(said().length, 0, "an empty comment posts none");
    put(); await move({ status: "approved" }); assert.strictEqual(said().length, 0); assert.strictEqual(T.get("PH-71").passRating.rating, "pass");
    put(); r = await move({ status: "ready-for-dev", needsMoreWork: "Also the iPad", sendBackReason: "scope" });
    assert.ok(!r.isError, r.text); assert.strictEqual(T.get("PH-71").needsMoreWork.kind, "scope"); assert.strictEqual(said().length, 0, "no template set, no comment");
    for (const args of [{ status: "done", resolution: "withdrawn", rating: "like" }, { status: "in-progress", rating: "like" }, { status: "ready-for-dev", sendBackReason: "scope" }, { status: "approved", rating: "gold" }]) { put(); assert.ok((await move(args)).isError, JSON.stringify(args)); assert.strictEqual(T.get("PH-71").status, "ready-for-testing"); }
    A.clear(); C.clear(); T.delete("PH-71"); env.store.col("kanbanCards").delete("PH-71");
  });

  await test("kanban_get_task returns each comment's reactions: kind, count and who; an edit over MCP keeps them", async () => {
    const col = env.store.col("kanbanTasks/PH-51/comments");
    col.set("r1", { author: SAM, html: "<p>x</p>", text: "x", mentions: [], at: new Date(Date.UTC(2026, 9, 1)), reactions: { rocket: [SAM], like: [HUY, SAM] } });
    col.set("r2", { author: SAM, html: "<p>y</p>", text: "y", mentions: [], at: new Date(Date.UTC(2026, 9, 2)) });
    col.set("r3", { author: SAM, html: "<p>z</p>", text: "z", mentions: [], at: new Date(Date.UTC(2026, 9, 3)), reactions: { like: [], rocket: [] } });
    const read = async () => Object.fromEntries((await tool1(sam, "kanban_get_task", { key: "PH-51" })).json.comments.map((c) => [c.id, c.reactions]));
    const got = await read();
    assert.deepStrictEqual(got.r1.map((r) => [r.kind, r.count, r.who.map((w) => w.email)]), [["like", 2, [HUY, SAM]], ["rocket", 1, [SAM]]]);
    assert.strictEqual(got.r1[0].who[0].name, "Lê Quang Huy");
    assert.deepStrictEqual(got.r2, []); assert.deepStrictEqual(got.r3, []);
    const e = await tool1(sam, "kanban_edit_comment", { key: "PH-51", commentId: "r1", text: "x, corrected" });
    assert.ok(!e.isError, e.text);
    assert.deepStrictEqual((await read()).r1, got.r1);
  });

  await test("kanban_list_notifications / kanban_mark_notifications_read: unread first, only your own, count follows", async () => {
    env.store.col("kanbanNotifications").clear();
    const col = env.store.col("kanbanNotifications");
    for (let i = 0; i < 150; i++) col.set(`n${i}`, { to: SAM, from: HUY, taskKey: "PH-1", taskTitle: "Sweep", kind: "commented", read: i === 149, at: new Date(Date.UTC(2026, 9, 29, 0, 0, i)) });
    col.set("other", { to: ROB, from: HUY, taskKey: "PH-1", taskTitle: "Sweep", kind: "assigned", read: false, at: new Date() });
    const l = await tool1(sam, "kanban_list_notifications", {});
    assert.strictEqual(l.json.unreadCount, 149); assert.strictEqual(l.json.returned, 30);
    assert.ok(l.json.notifications.every((n) => n.id !== "other"));
    assert.strictEqual(l.json.notifications[0].read, false, "unread first");
    assert.match(l.json.notifications[0].message, /Lê Quang Huy commented on PH-1 Sweep/);
    // The Answer Engine's review ticket is written by the server under its stored id.
    col.set("ae", { to: SAM, from: "question-bank", taskKey: "PH-1", taskTitle: "Held", kind: "assigned", read: false, at: new Date(Date.UTC(2026, 9, 30)) });
    const held = (await tool1(sam, "kanban_list_notifications", { limit: 1 })).json.notifications[0];
    assert.strictEqual(held.fromName, "Answer Engine"); assert.match(held.message, /^Answer Engine assigned/);
    col.delete("ae");
    const u = await tool1(sam, "kanban_list_notifications", { unread_only: true, limit: 5 });
    assert.ok(u.json.notifications.length <= 5 && u.json.notifications.every((n) => !n.read));
    const some = await tool1(sam, "kanban_mark_notifications_read", { ids: ["n0", "other"] });
    assert.strictEqual(some.json.marked, 1, "someone else's is left alone"); assert.strictEqual(col.get("other").read, false);
    const all = await tool1(sam, "kanban_mark_notifications_read", { all: true });
    assert.strictEqual(all.json.unreadCount, 0);
    assert.ok((await tool1(sam, "kanban_mark_notifications_read", {})).isError);
    assert.ok((await tool1(kit, "kanban_mark_notifications_read", { all: true })).isError, "a viewer cannot write");
  });

  await test("marking read prunes the caller's own read notifications older than 30 days, 200 at a time, and no one else's", async () => {
    const col = env.store.col("kanbanNotifications"); col.clear();
    const old = new Date(Date.now() - 40 * 86400000), recent = new Date(Date.now() - 5 * 86400000);
    col.set("a", { to: SAM, read: true, at: old }); col.set("b", { to: SAM, read: false, at: old }); col.set("c", { to: SAM, read: true, at: recent });
    col.set("k", { to: KIT, read: true, at: old });
    const r = await tool1(sam, "kanban_mark_notifications_read", { ids: ["b"] });
    assert.strictEqual(r.json.marked, 1);
    assert.deepStrictEqual([...col.keys()].sort(), ["a", "b", "c", "k"].filter((k) => k !== "a" && k !== "b"), "the old read ones of Sam go, including the one just marked (it is old)");
    col.clear();
    for (let i = 0; i < 250; i++) col.set(`o${i}`, { to: SAM, read: true, at: old });
    col.set("u", { to: SAM, read: false, at: recent });
    await tool1(sam, "kanban_mark_notifications_read", { all: true });
    assert.strictEqual([...col.keys()].filter((k) => k.startsWith("o")).length, 50, "one query of 200 a time");
    assert.ok(col.has("u") === false || col.get("u").read === true);
    col.clear();
  });
  await test("no scheduled function: nothing exports onSchedule, and the prune query has its index", async () => {
    const fs = require("fs");
    for (const f of ["../functions/index.js", "../functions/mcp-server.js", "../functions/kanban.js", "../functions/kanban-notify.js"]) {
      const src = fs.readFileSync(path.join(__dirname, f), "utf8");
      assert.ok(!/onSchedule|firebase-functions\/v2\/scheduler|kanbanPruneNotifications/.test(src), `${f} must not define or export a scheduled function`);
    }
    const idx = JSON.parse(fs.readFileSync(path.join(__dirname, "../firestore.indexes.json"), "utf8")).indexes;
    const has = (coll, fields) => idx.some((x) => x.collectionGroup === coll && JSON.stringify(x.fields.map((f) => [f.fieldPath, f.order])) === JSON.stringify(fields));
    assert.ok(has("kanbanNotifications", [["to", "ASCENDING"], ["read", "ASCENDING"], ["at", "ASCENDING"]]), "(to, read, at)");
    assert.ok(has("kanbanTasks", [["status", "ASCENDING"], ["rank", "DESCENDING"]]), "kanbanTasks status+rank desc");
    assert.ok(has("kanbanTasks", [["status", "ASCENDING"], ["rank", "ASCENDING"]]), "kanbanTasks status+rank asc (a new ticket's place at the top of Backlog)");
  });

  // ── Bounded reads (10,000 closed + 2,000 open tickets) ──────────────────
  await test("bounded reads: a big board", async () => {
    const tasks = env.store.col("kanbanTasks"), cards = env.store.col("kanbanCards");
    for (const k of [...tasks.keys()]) { tasks.delete(k); cards.delete(k); }
    const OTHER = "ada@ph.example";
    const seed = (n, over) => {
      const key = core.keyOf(n);
      const t = Object.assign({ key, number: n, type: "task", title: `Seed ${n}`, description: "", status: "backlog", resolution: null, open: true, rank: n * 10, assignee: OTHER, previousAssignee: "", reporter: OTHER, release: "", sprint: "", project: "", estimate: null, logged: 0, priority: "medium", due: "", labels: [], epic: "", links: [], flagged: false, attachments: [], commentCount: 0, searchTokens: [`ph-${n}`] }, over);
      tasks.set(key, t);
      cards.set(key, Object.assign(core.cardOf(t), t.open ? {} : { closedAt: t.closedAt }));
    };
    for (let i = 1; i <= 10000; i++) seed(i, { status: "done", resolution: "completed", open: false, closedAt: new Date(1700000000000 + i * 1000), release: i % 50 === 0 ? "r412" : "", assignee: i % 7 === 0 ? SAM : OTHER });
    for (let i = 10001; i <= 12000; i++) seed(i, { status: i % 2 ? "backlog" : "in-progress", assignee: i % 100 === 0 ? SAM : OTHER, labels: i % 500 === 0 ? ["rare"] : [] });
    env.store.col("kanbanCounters").set("main", { nextNumber: 12001 });
    kanban.clearCaches();
    const totalReads = () => (env.store.reads.get("kanbanTasks") || 0) + (env.store.reads.get("kanbanCards") || 0);
    const measure = async (fn) => { env.store.reads.clear(); const t0 = Date.now(); const out = await fn(); return { out, reads: totalReads(), ms: Date.now() - t0 }; };

    // 1. move to done
    let m = await measure(() => tool1(sam, "kanban_move_task", { key: "PH-10001", status: "done", resolution: "completed" }));
    assert.ok(!m.out.isError, m.out.text);
    assert.ok(m.reads <= 5, `move to done read ${m.reads} documents`); assert.ok(m.ms < 500, `${m.ms} ms`);
    const top = Math.max(...[...tasks.entries()].filter(([k, t]) => t.status === "done" && k !== "PH-10001").map(([, t]) => t.rank));
    assert.strictEqual(task("PH-10001").rank, top + 10, "ranked after the top of the column");
    // 2. create
    m = await measure(() => tool1(sam, "kanban_create_task", { title: "Fresh ticket" }));
    assert.ok(!m.out.isError, m.out.text); assert.ok(m.reads <= 5, `create read ${m.reads} documents`); assert.ok(m.ms < 500, `${m.ms} ms`);
    // A new ticket goes to the top of Backlog (lowest rank minus 10), so it is among the 25 cards the board draws first.
    const lowBacklog = Math.min(...[...tasks.entries()].filter(([k, t]) => t.status === "backlog" && k !== m.out.json.key).map(([, t]) => t.rank));
    assert.strictEqual(task(m.out.json.key).rank, lowBacklog - 10, "a new ticket goes to the top of Backlog");
    // 3. list: me reads only Sam's open tickets
    const samOpen = [...tasks.values()].filter((t) => t.open && t.assignee === SAM).length;
    m = await measure(() => tool1(sam, "kanban_list_tasks", { assignee: "me" }));
    assert.strictEqual(m.reads, samOpen, "only that person's tickets are read"); assert.strictEqual(m.out.json.matched, samOpen);
    assert.strictEqual(m.out.json.truncated, false);
    m = await measure(() => tool1(sam, "kanban_list_tasks", { label: "rare" }));
    assert.strictEqual(m.reads, m.out.json.matched, "a label is a query, not a filter over every open ticket"); assert.strictEqual(m.out.json.matched, 4);
    m = await measure(() => tool1(sam, "kanban_list_tasks", { status: "in-progress", type: "task", priority: "medium", flagged: false }));
    assert.ok(m.reads <= 501 && m.out.json.matched === 500 && m.out.json.truncated, `${m.reads} reads for ${m.out.json.matched}: 1,000 in progress, one page of 500`);
    // a page is 500 tickets; the cursor carries on
    m = await measure(() => tool1(sam, "kanban_list_tasks", { limit: 5 }));
    assert.strictEqual(m.reads, 501, "one page of 500, plus one document to know there is more"); assert.strictEqual(m.out.json.truncated, true); assert.ok(m.out.json.nextCursor);
    const next = await tool1(sam, "kanban_list_tasks", { cursor: m.out.json.nextCursor });
    assert.ok(next.json.matched >= 1 && next.json.matched <= 500);
    assert.ok(next.json.tasks.every((t) => t.key > m.out.json.nextCursor), "the cursor is exclusive");
    // done: the 300 most recent, not all 10,000
    m = await measure(() => tool1(sam, "kanban_list_tasks", { status: "done", limit: 200 }));
    assert.strictEqual(m.reads, 300);
    // release report reads that release's cards only
    m = await measure(() => tool1(sam, "kanban_release_report", { release: "r412" }));
    assert.strictEqual(m.reads, 200, "10,000 / 50 closed tickets in r412, nothing else");

    // 4. get_task: the ticket, newest 100 comments and activity lines, an epic's children
    tasks.set("PH-11999", Object.assign({}, task("PH-11999"), { type: "epic" })); cards.set("PH-11999", core.cardOf(Object.assign({ key: "PH-11999" }, task("PH-11999"))));
    for (let i = 1; i <= 30; i++) { tasks.set(core.keyOf(11000 + i), Object.assign({}, task(core.keyOf(11000 + i)), { epic: "PH-11999" })); cards.set(core.keyOf(11000 + i), core.cardOf(Object.assign({ key: core.keyOf(11000 + i) }, task(core.keyOf(11000 + i))))); }
    for (let i = 0; i < 150; i++) env.store.col("kanbanTasks/PH-11999/comments").set(`c${i}`, { author: SAM, text: `comment ${i}`, at: new Date(1700000000000 + i * 1000) });
    for (let i = 0; i < 120; i++) env.store.col("kanbanTasks/PH-11999/activity").set(`a${i}`, { who: SAM, text: `line ${i}`, at: new Date(1700000000000 + i * 1000) });
    m = await measure(() => tool1(sam, "kanban_get_task", { key: "PH-11999" }));
    assert.ok(!m.out.isError, m.out.text);
    const g = m.out.json;
    assert.strictEqual(g.comments.length, 100); assert.strictEqual(g.commentsOmitted, 50); assert.strictEqual(g.activity.length, 100); assert.strictEqual(g.activityOmitted, 20);
    assert.strictEqual(g.comments[0].text, "comment 50"); assert.strictEqual(g.comments[99].text, "comment 149");
    assert.strictEqual(g.activity[99].text, "line 119", "oldest first, newest 100 kept");
    assert.strictEqual(g.children.length, 30);
    assert.strictEqual(env.store.reads.get("kanbanTasks"), 1, "the ticket"); assert.strictEqual(env.store.reads.get("kanbanCards"), 30, "its children");
    assert.strictEqual(env.store.reads.get("kanbanTasks/PH-11999/comments"), 100); assert.strictEqual(env.store.reads.get("kanbanTasks/PH-11999/activity"), 100);

    // An index still building: today's read, never an error.
    env.store.failOrder = new Set(["rank"]);
    try {
      const c = await tool1(sam, "kanban_create_task", { title: "While the index builds" });
      assert.ok(!c.isError, c.text);
      assert.strictEqual(task(c.json.key).rank, Math.min(...[...tasks.entries()].filter(([k, t]) => t.status === "backlog" && k !== c.json.key).map(([, t]) => t.rank)) - 10);
      const mv = await tool1(sam, "kanban_move_task", { key: c.json.key, status: "in-progress" });
      assert.ok(!mv.isError, mv.text);
    } finally { env.store.failOrder = null; }
    env.store.failOrder = new Set(["__name__"]);
    try {
      const l = await tool1(sam, "kanban_list_tasks", { assignee: "me" });
      assert.ok(!l.isError, l.text); assert.strictEqual(l.json.matched, [...tasks.values()].filter((t) => t.open && t.assignee === SAM).length);
    } finally { env.store.failOrder = null; }

    // backfill pages by document id: the tickets are read about once each, not once a slice
    cards.set("PH-ORPHAN2", { key: "PH-ORPHAN2" });
    env.store.reads.clear();
    let after = "", calls = 0, last;
    do { last = await kanban.backfillSlice({ after, size: 100 }); after = last.after; calls++; assert.ok(calls < 400); } while (!last.done);
    assert.ok((env.store.reads.get("kanbanTasks") || 0) < 30000, `backfill read ${env.store.reads.get("kanbanTasks")} ticket documents`);
    assert.ok(!cards.has("PH-ORPHAN2"), "the orphan card is removed");
    assert.ok(cards.has("PH-1") && cards.size === tasks.size);
  });

  await test("the directory, settings and releases are cached for 60 s per instance; this instance's directory writes drop the copy", async () => {
    keepCaches = true; kanban.clearCaches();
    try {
      env.store.reads.clear();
      await tool1(sam, "kanban_list_people", {});
      const first = ["memberDirectory", "kanbanSettings", "releases", "kanbanSprints", "projects"].map((c) => env.store.reads.get(c) || 0);
      assert.ok(first[0] >= 1 && first[1] >= 1 && first[2] >= 1, `first read ${first}`);
      env.store.reads.clear();
      await tool1(sam, "kanban_list_people", {});
      await tool1(sam, "kanban_comment", { key: "PH-1", text: "no mention", mention: [] }).catch(() => null);
      for (const c of ["memberDirectory", "kanbanSettings", "releases", "kanbanSprints", "projects"]) assert.ok(!env.store.reads.get(c), `${c} was read again within the minute`);
      // a directory write on this instance drops the copy
      await kanban.syncMemberDirectoryWrite({ params: { userEmail: "late@ph.example" }, data: { before: { exists: false }, after: { exists: true, data: () => ({ email: "late@ph.example", displayName: "Late" }) } } });
      const p = await tool1(sam, "kanban_list_people", {});
      assert.ok(p.json.people.some((x) => x.email === "late@ph.example"));
      env.store.col("memberDirectory").delete("late@ph.example");
    } finally { keepCaches = false; kanban.clearCaches(); }
  });

  // ── kanban_create_tasks / kanban_my_work ────────────────────────────────
  const counter = () => env.store.col("kanbanCounters").get("main").nextNumber;
  const rowsOf = (n, extra = {}) => Array.from({ length: n }, (_, i) => Object.assign({ title: `Bulk ${i + 1}` }, extra));
  await test("kanban_create_tasks: 50 tickets with an epic and 10 children by ref → sequential keys, children under the epic, one counter write", async () => {
    const before = counter();
    const rows = [{ ref: "e1", type: "epic", title: "Bulk epic" }];
    for (let i = 0; i < 10; i++) rows.push({ title: `Child ${i + 1}`, epic: "e1", assignee: HUY, acceptanceCriteria: ["Works", { text: "Tested", done: true }], project: "staff kanban", labels: ["Bulk"] });
    rows.push(...rowsOf(39));
    const t0 = Date.now();
    const r = await tool(sam, "kanban_create_tasks", { tasks: rows });
    assert.ok(!r.isError, r.text);
    assert.ok(Date.now() - t0 < 5000);
    assert.strictEqual(r.json.written, 50);
    r.json.tickets.forEach((t, n) => { assert.strictEqual(t.key, `PH-${before + n}`); assert.strictEqual(t.row, n + 1); });
    assert.strictEqual(counter(), before + 50);
    const epicKey = r.json.tickets[0].key;
    assert.strictEqual(r.json.tickets[0].ref, "e1");
    for (let i = 1; i <= 10; i++) { const t = task(r.json.tickets[i].key); assert.strictEqual(t.epic, epicKey); assert.strictEqual(t.assignee, HUY); assert.strictEqual(t.status, "backlog"); assert.strictEqual(t.acceptanceCriteria.length, 2); }
    assert.strictEqual(task(r.json.tickets[11].key).epic, "");
    const ranks = r.json.tickets.map((t) => task(t.key).rank);
    ranks.forEach((x, n) => n && assert.strictEqual(x, ranks[n - 1] + 10));
    // The batch sits above every Backlog ticket that was there before it, in its own order.
    const made = new Set(r.json.tickets.map((t) => t.key));
    const older = [...env.store.col("kanbanTasks").entries()].filter(([k, t]) => t.status === "backlog" && !made.has(k)).map(([, t]) => t.rank);
    if (older.length) assert.strictEqual(ranks[ranks.length - 1], Math.min(...older) - 10, "the batch goes to the top of Backlog");
    assert.deepStrictEqual(activity(r.json.tickets[3].key), ["created this ticket over MCP (bulk upload, row 4 of 50)"]);
    assert.ok(r.json.board.includes("staff-kanban"));
    const row = [...env.store.col("mcpAuditLog").values()].filter((a) => a.tool === "kanban_create_tasks").pop();
    assert.strictEqual(row.detail ? row.detail.written : row.written, 50);
    // the notification fan-out belongs to the server trigger: the tool writes none
    assert.strictEqual([...env.store.col("kanbanNotifications").values()].filter((n) => n.taskKey === r.json.tickets[1].key).length, 0);
  });
  // 100 tickets that each link to two existing ones: 7 writes each, 700 in all.
  const linked = async () => {
    const x = (await tool(sam, "kanban_create_task", { title: "Link target X" })).json.key, y = (await tool(sam, "kanban_create_task", { title: "Link target Y" })).json.key;
    return rowsOf(100, { links: [{ type: "relates to", key: x }, { type: "relates to", key: y }] });
  };
  await test("kanban_create_tasks: a batch over 450 writes goes in several commits, none over 500", async () => {
    const rows = await linked();
    const sizes = []; env.store.onBatch = (n) => sizes.push(n);
    try {
      const r = await tool(sam, "kanban_create_tasks", { tasks: rows });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.written, 100);
      assert.ok(sizes.length >= 2 && sizes.every((n) => n <= 450), JSON.stringify(sizes));
      assert.strictEqual(sizes.reduce((a, b) => a + b, 0), 700);
      assert.strictEqual(task(rows[0].links[0].key).links.length, 100, "the other side of every link");
    } finally { env.store.onBatch = null; }
  });
  await test("kanban_create_tasks: 3 bad rows → one error listing rows and fields, nothing written, counter unchanged", async () => {
    const before = counter(), tasksBefore = env.store.col("kanbanTasks").size;
    const rows = rowsOf(50);
    rows[4] = { title: "Bad due", due: "tomorrow" }; rows[19] = { title: "Bad who", assignee: "nobody@example.com", estimate: "lots" }; rows[33] = { title: "Bad epic", epic: "missing-ref" };
    const r = await tool(sam, "kanban_create_tasks", { tasks: rows });
    assert.ok(r.isError); assert.strictEqual(r.json.created, false); assert.strictEqual(r.json.written, 0);
    const by = (row) => r.json.problems.filter((p) => p.row === row);
    assert.strictEqual(by(5)[0].field, "due"); assert.strictEqual(by(20).length, 2); assert.deepStrictEqual(by(20).map((p) => p.field).sort(), ["assignee", "estimate"]); assert.strictEqual(by(34)[0].field, "epic");
    assert.deepStrictEqual([...new Set(r.json.problems.map((p) => p.row))], [5, 20, 34]);
    assert.strictEqual(counter(), before); assert.strictEqual(env.store.col("kanbanTasks").size, tasksBefore);
    // partial: the 47 good rows are written, the 3 reported
    const p = await tool(sam, "kanban_create_tasks", { tasks: rows, partial: true });
    assert.ok(!p.isError, p.text); assert.strictEqual(p.json.written, 47); assert.deepStrictEqual([...new Set(p.json.skipped.map((x) => x.row))], [5, 20, 34]);
    assert.strictEqual(counter(), before + 47); assert.ok(!p.json.tickets.some((t) => [5, 20, 34].includes(t.row)));
  });
  await test("kanban_create_tasks: dryRun validates only; the counter and the allowance don't move", async () => {
    const before = counter(), lim = JSON.stringify(env.store.col("kanbanBulkLimits").get(SAM));
    const ok = await tool(sam, "kanban_create_tasks", { tasks: [{ ref: "a", type: "epic", title: "A" }, { title: "B", epic: "a" }], dryRun: true });
    assert.ok(!ok.isError, ok.text); assert.strictEqual(ok.json.dryRun, true); assert.strictEqual(ok.json.valid, 2); assert.strictEqual(ok.json.written, 0);
    assert.deepStrictEqual(ok.json.wouldUseKeys, [`PH-${before}`, `PH-${before + 1}`]);
    const bad = await tool(sam, "kanban_create_tasks", { tasks: [{ title: "x", due: "soon" }], dryRun: true });
    assert.ok(!bad.isError); assert.strictEqual(bad.json.problems[0].field, "due"); assert.strictEqual(bad.json.valid, 0);
    assert.strictEqual(counter(), before); assert.strictEqual(JSON.stringify(env.store.col("kanbanBulkLimits").get(SAM)), lim);
  });
  await test("kanban_create_tasks: refs and epics are checked (not an epic, own epic, duplicate ref, key-shaped ref, existing epic), a failed epic row takes its children with it, over 100 refused", async () => {
    const epic = (await tool(sam, "kanban_create_task", { title: "Existing epic", type: "epic" })).json.key;
    const task1 = (await tool(sam, "kanban_create_task", { title: "Existing task" })).json.key;
    const r = await tool(sam, "kanban_create_tasks", { tasks: [
      { ref: "t", title: "Plain" }, { title: "Under plain", epic: "t" }, { ref: "self", type: "epic", title: "Self", epic: "self" },
      { ref: "t", title: "Dup" }, { ref: "PH-9", title: "Keyish" }, { title: "Under existing", epic: epic }, { title: "Under a task", epic: task1 },
      { ref: "bad", type: "epic", title: "Bad epic", due: "x" }, { title: "Orphan", epic: "bad" } ], partial: true });
    assert.ok(!r.isError, r.text);
    const rowsBad = [...new Set(r.json.skipped.map((p) => p.row))];
    assert.deepStrictEqual(rowsBad, [3, 4, 5, 8, 9]);
    assert.deepStrictEqual(r.json.tickets.map((t) => t.row), [1, 2, 6, 7]);
    assert.strictEqual(task(r.json.tickets[1].key).epic, r.json.tickets[0].key, "a task row can be a parent (KB-TASK-14)");
    assert.strictEqual(task(r.json.tickets[2].key).epic, epic);
    assert.strictEqual(task(r.json.tickets[3].key).epic, task1);
    // Four levels at most, through refs and existing parents alike.
    const deep = await tool(sam, "kanban_create_tasks", { tasks: [
      { ref: "e", type: "epic", title: "E" }, { ref: "t", title: "T", epic: "e" }, { ref: "s", title: "S", epic: "t" }, { ref: "ss", title: "SS", epic: "s" }, { title: "Fifth", epic: "ss" },
      { title: "Under an existing sub-subtask", epic: r.json.tickets[1].key }, { ref: "x", type: "epic", title: "Epic under a row", epic: "t" } ], dryRun: true });
    assert.deepStrictEqual(deep.json.problems.map((p) => [p.row, p.field]), [[5, "epic"], [7, "epic"]], JSON.stringify(deep.json.problems));
    assert.match(deep.json.problems[0].message, /level 5.*at most 4 levels/); assert.match(deep.json.problems[1].message, /epic is always at the top level/);
    const many = await tool(sam, "kanban_create_tasks", { tasks: rowsOf(101) });
    assert.ok(many.isError); assert.match(many.text, /At most 100/);
    const none = await tool(sam, "kanban_create_tasks", { tasks: [] });
    assert.ok(none.isError);
    const unknown = await tool(sam, "kanban_create_tasks", { tasks: [{ title: "x", colour: "red" }], dryRun: true });
    assert.strictEqual(unknown.json.problems[0].field, "colour");
  });
  await test("hierarchy (KB-TASK-14): epic > task > subtask > sub-subtask; a fifth level is refused; completing the leaves moves each parent to Ready for Testing", async () => {
    const mk = async (title, extra) => { const r = await tool(sam, "kanban_create_task", Object.assign({ title }, extra)); assert.ok(!r.isError, r.text); return r.json.key; };
    const E = await mk("Hierarchy epic", { type: "epic" });
    const T = await mk("Front end", { epic: E }), T2 = await mk("Back end", { epic: E });
    const S = await mk("Login page", { epic: T });
    const SS1 = await mk("Form layout", { epic: S }), SS2 = await mk("Validation", { epic: S });
    const fifth = await tool(sam, "kanban_create_task", { title: "Too deep", epic: SS1 });
    assert.ok(fifth.isError); assert.match(fifth.text, /level 4\).*at most 4 levels: Epic > Task > Subtask > Sub-subtask/);
    // Moving a branch under another that would make five levels is refused too; a loop as well.
    const branch = await mk("Branch"); await mk("Branch child", { epic: branch });
    const deeper = await tool(sam, "kanban_update_task", { key: branch, epic: S });
    assert.ok(deeper.isError); assert.match(deeper.text, /has 1 level of tickets under it/);
    const loop = await tool(sam, "kanban_update_task", { key: T, epic: SS1 });
    assert.ok(loop.isError); assert.match(loop.text, /is under/);
    const got = await tool(sam, "kanban_get_task", { key: SS1 });
    assert.deepStrictEqual([got.json.level, got.json.levelName], [4, "Sub-subtask"]);
    const gs = await tool(sam, "kanban_get_task", { key: S });
    assert.deepStrictEqual(gs.json.children.map((c) => c.key).sort(), [SS1, SS2].sort());
    // Completing the leaves: the subtask moves when both are done; then the task; the epic waits for its other task.
    const one = await tool(sam, "kanban_move_task", { key: SS1, status: "done", resolution: "completed" });
    assert.strictEqual(one.json.parentsMovedToTesting, undefined); assert.strictEqual(task(S).status, "backlog");
    const two = await tool(sam, "kanban_move_task", { key: SS2, status: "done", resolution: "completed" });
    assert.deepStrictEqual(two.json.parentsMovedToTesting, [S, T]);
    assert.strictEqual(task(S).status, "ready-for-testing"); assert.strictEqual(task(T).status, "ready-for-testing"); assert.strictEqual(task(E).status, "backlog");
    assert.strictEqual(env.store.col("kanbanCards").get(T).status, "ready-for-testing", "the card moves with the ticket");
    assert.ok(activity(S).some((l) => /Ready for Testing · all its child tickets are done/.test(l)), JSON.stringify(activity(S)));
    const three = await tool(sam, "kanban_move_task", { key: T2, status: "done", resolution: "withdrawn" });
    assert.deepStrictEqual(three.json.parentsMovedToTesting, [E], "withdrawn children are left out; the other task is finished");
    assert.strictEqual(task(E).status, "ready-for-testing");
    assert.deepStrictEqual(cardDrift(), []);
  });
  await test("kanban_create_tasks: a viewer can't write; 500 tickets an hour per member, refused whole when over", async () => {
    const v = await tool(kit, "kanban_create_tasks", { tasks: [{ title: "x" }] });
    assert.ok(v.isError);
    const lim = env.store.col("kanbanBulkLimits");
    lim.set(SAM, { windowStart: Date.now() - 60000, count: 498 });
    const before = counter();
    const over = await tool(sam, "kanban_create_tasks", { tasks: rowsOf(3) });
    assert.ok(over.isError); assert.match(over.text, /500 tickets an hour/); assert.match(over.text, /2 left/);
    assert.strictEqual(counter(), before);
    const ok = await tool(sam, "kanban_create_tasks", { tasks: rowsOf(2) });
    assert.ok(!ok.isError, ok.text); assert.strictEqual(lim.get(SAM).count, 500);
    lim.set(SAM, { windowStart: Date.now() - 3700000, count: 500 });
    const again = await tool(sam, "kanban_create_tasks", { tasks: rowsOf(1) });
    assert.ok(!again.isError, again.text);
  });
  await test("kanban_create_tasks: a write that fails part-way says exactly which keys were written", async () => {
    const rows = await linked();
    const orig = env.store.onBatch; let n = 0;
    env.store.onBatch = () => { if (++n === 2) throw new Error("UNAVAILABLE: boom"); };
    try {
      const before = counter();
      const r = await tool1(sam, "kanban_create_tasks", { tasks: rows });
      assert.ok(r.isError); assert.strictEqual(r.json.created, false);
      assert.ok(r.json.writtenKeys.length > 0 && r.json.writtenKeys.length < 100);
      assert.strictEqual(r.json.writtenKeys.length + r.json.notWritten.length, 100);
      for (const k of r.json.writtenKeys) assert.ok(task(k), k);
      for (const x of r.json.notWritten) assert.ok(!task(x.key), x.key);
      assert.strictEqual(r.json.writtenKeys[0], `PH-${before}`);
    } finally { env.store.onBatch = orig; }
  });
  await test("kanban_my_work: only the caller's open tickets, grouped by column, overdue / due this week / flagged, unread count", async () => {
    const huy = await connect(HUY);
    const day = (d) => { const x = new Date(Date.now() + d * 86400000); return x.toISOString().slice(0, 10); };
    const a = (await tool(sam, "kanban_create_task", { title: "Huy overdue", assignee: HUY, due: day(-3), flagged: true })).json.key;
    const b = (await tool(sam, "kanban_create_task", { title: "Huy today", assignee: HUY, due: day(0) })).json.key;
    const c = (await tool(sam, "kanban_create_task", { title: "Huy far", assignee: HUY, due: day(30) })).json.key;
    const d = (await tool(sam, "kanban_create_task", { title: "Sam's own", assignee: "me", due: day(-1) })).json.key;
    await tool(sam, "kanban_move_task", { key: b, status: "in-progress" });
    const done = (await tool(sam, "kanban_create_task", { title: "Huy finished", assignee: HUY })).json.key;
    await tool(sam, "kanban_move_task", { key: done, status: "done", resolution: "completed" });
    env.store.col("kanbanNotifications").set("n-huy-1", { to: HUY, read: false, kind: "assigned", taskKey: a, at: new Date() });
    env.store.col("kanbanNotifications").set("n-huy-2", { to: HUY, read: true, kind: "assigned", taskKey: b, at: new Date() });
    env.store.col("kanbanNotifications").set("n-sam-1", { to: SAM, read: false, kind: "assigned", taskKey: d, at: new Date() });
    const r = await tool(huy, "kanban_my_work", {});
    assert.ok(!r.isError, r.text);
    const keys = r.json.columns.flatMap((x) => x.tasks.map((t) => t.key));
    assert.ok(keys.includes(a) && keys.includes(b) && keys.includes(c));
    assert.ok(!keys.includes(d) && !keys.includes(done), "nobody else's, nothing closed");
    for (const col of r.json.columns) for (const t of col.tasks) assert.strictEqual(t.assignee, HUY);
    assert.deepStrictEqual(r.json.columns.map((x) => x.status), ["backlog", "in-progress"]);
    assert.strictEqual(r.json.open, keys.length);
    assert.deepStrictEqual(r.json.overdue.map((t) => t.key), [a]);
    assert.ok(r.json.dueThisWeek.some((t) => t.key === b) && !r.json.dueThisWeek.some((t) => t.key === c));
    assert.deepStrictEqual(r.json.flagged.map((t) => t.key), [a]);
    assert.strictEqual(r.json.unreadNotifications, 1);
    const s = await tool(sam, "kanban_my_work", {});
    assert.ok(s.json.columns.every((x) => x.tasks.every((t) => t.assignee === SAM)));
    assert.strictEqual(s.json.unreadNotifications, 1);
    const v = await tool(kit, "kanban_my_work", {});
    assert.ok(!v.isError); assert.strictEqual(v.json.open, 0);
  });

  // ── The agent context (KB-CTX, functions/kanban-context.js) ──────────────
  const { FieldValue } = require("firebase-admin/firestore");
  const kanbanContext = require("../functions/kanban-context.js");
  const ticketContext = require("../functions/ticket-context.js");
  const stateOf = (path) => env.store.col(`${path}/context`).get("state");
  const historyOf = (path) => [...env.store.col(`${path}/contextHistory`).values()];
  const comments = (key) => [...env.store.col(`kanbanTasks/${key}/comments`).values()];
  const rob = await connect(ROB);
  // The trigger a status change fires.
  const moved = async (token, key, args) => {
    const before = Object.assign({}, task(key));
    const r = await tool(token, "kanban_move_task", { key, ...args });
    assert.ok(!r.isError, r.text);
    return kanbanContext.taskWritten(env.db, FieldValue, key, before, task(key));
  };
  await test("context: the three ticket context tools take a PH key, and history is kept in order", async () => {
    const key = (await tool(sam, "kanban_create_task", { title: "Plan the pop-up", description: "Find a venue.", assignee: "me" })).json.key;
    assert.strictEqual((await tool(kit, "get_ticket_context", { itemId: key })).json.currentState, null);
    const first = (await tool(sam, "set_ticket_state", { itemId: key.toLowerCase(), currentState: "Venue: two options" })).json;
    assert.strictEqual(first.itemId, key);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok((await tool(sam, "set_ticket_state", { itemId: key, currentState: "Venue: the mill", expectedUpdatedAt: first.updatedAt })).json.saved);
    assert.match((await tool(sam, "set_ticket_state", { itemId: key, currentState: "x", expectedUpdatedAt: first.updatedAt })).text, /Read it again/);
    await Promise.all(["one", "two"].map((text) => tool1(sam, "append_ticket_context", { itemId: key, text })));
    const r = (await tool(kit, "get_ticket_context", { itemId: key, history: true })).json;
    assert.deepStrictEqual([r.title, r.closed, r.currentState], ["Plan the pop-up", false, "Venue: the mill"]);
    assert.strictEqual(r.history[0].text, "Venue: two options", "the version it replaced");
    assert.deepStrictEqual(r.history.map((h) => h.text).sort(), ["Venue: two options", "one", "two"]);
    await tool(kit, "set_ticket_state", { itemId: key, currentState: "x" });
    assert.strictEqual(stateOf(`kanbanTasks/${key}`).current, "Venue: the mill", "a viewer cannot write");
    assert.match((await tool(sam, "get_ticket_context", { itemId: "PH-99999" })).text, /No ticket with id PH-99999/);
    assert.strictEqual(env.store.col(`backlogItems/${key}/context`).size, 0, "never under the Agent Board's collection");
  });
  await test("context: a long comment from an agent is two lines on the ticket and whole in the file; edits too; mentions still notify", async () => {
    const key = (await tool(sam, "kanban_create_task", { title: "Print the signs" })).json.key;
    const long = `The signs are ready for the window. ${"Each one was measured twice against the frame. ".repeat(120)}`.trim();
    assert.ok(long.length > 4000);
    const r = (await tool(sam, "kanban_comment", { key, text: long, mention: [HUY] })).json;
    assert.strictEqual(r.shortened, true);
    const c = comments(key)[0];
    assert.ok(c.text.length <= 160 && c.text.split("\n").length <= 2 && c.text.startsWith("The signs are ready for the window."), c.text);
    assert.strictEqual(c.html, `<p>${c.text.replace("\n", "<br>")}</p>`);
    assert.deepStrictEqual([c.via, c.mentions], ["mcp", [HUY]]);
    assert.deepStrictEqual(historyOf(`kanbanTasks/${key}`).map((h) => [h.text, h.author]), [[long, SAM]], "the full text, once");
    const seen = (await tool(kit, "kanban_get_task", { key })).json;
    assert.strictEqual(seen.comments[0].shortened, true);
    assert.ok(seen.standing.length >= 1 && seen.standing.length <= 2);
    // Markup is measured as the words it shows, and kept whole in the file.
    const html = `<p>Boxes packed.</p><ul>${"<li>Another box checked and closed</li>".repeat(12)}</ul>`;
    await tool(sam, "kanban_edit_comment", { key, commentId: seen.comments[0].id, text: html });
    assert.doesNotMatch(comments(key)[0].text, /<|&lt;/);
    assert.ok(comments(key)[0].text.length <= 160);
    assert.ok(historyOf(`kanbanTasks/${key}`).some((h) => h.text === html));
    await tool(sam, "kanban_edit_comment", { key, commentId: seen.comments[0].id, text: "Done." });
    assert.strictEqual(comments(key)[0].text, "Done."); assert.ok(!comments(key)[0].contextId);
    // Straight to Firestore: only the automation account is an agent there. A person's, typed or dictated, is never touched.
    const col = env.store.col(`kanbanTasks/${key}/comments`);
    const BOT = "board-automation@backlog-tracker-e4ed2.firebaseapp.com";
    for (const [id, x] of [["typed", { author: SAM }], ["spoken", { author: SAM, via: "voice" }], ["bot", { author: BOT }]]) {
      col.set(id, { ...x, text: long, html: `<p>${long}</p>`, at: new Date() });
      await kanbanContext.commentCreated(env.db, key, id, col.get(id));
    }
    assert.deepStrictEqual([col.get("typed").text, col.get("spoken").text], [long, long]);
    assert.ok(col.get("bot").text.length <= 160 && col.get("bot").contextId);
    assert.strictEqual(col.get("bot").author, BOT);
  });
  await test("active context: In Progress first, then Ready for Dev, never Backlog; your own only, unless you are an admin", async () => {
    const ID = "ivy@ph.example"; member(ID, "editor", "Ivy");
    const ivy = await connect(ID);
    const make = async (title, status) => { const k = (await tool(ivy, "kanban_create_task", { title, description: `About ${title}`, assignee: "me" })).json.key; if (status) await tool(ivy, "kanban_move_task", { key: k, status }); return k; };
    const backlog = await make("Later"), ready = await make("Next", "ready-for-dev"), doing = await make("Now", "in-progress");
    await tool(ivy, "set_ticket_state", { itemId: doing, currentState: "Half done" });
    const r = (await tool(ivy, "kanban_active_context", {})).json;
    assert.deepStrictEqual(r.active.map((t) => [t.key, t.column, t.currentState]), [[doing, "In Progress", "Half done"], [ready, "Ready for Dev", null]]);
    assert.strictEqual(r.active[1].description, "About Next");
    await tool(ivy, "kanban_move_task", { key: backlog, status: "in-progress" });
    assert.deepStrictEqual((await tool(ivy, "kanban_active_context", { assignee: "me" })).json.active.map((t) => t.status), ["in-progress", "in-progress", "ready-for-dev"]);
    const no = await tool(sam, "kanban_active_context", { assignee: ID });
    assert.ok(no.isError); assert.match(no.text, /your own active context only/); assert.ok(!no.text.includes(doing));
    assert.strictEqual((await tool(rob, "kanban_active_context", { assignee: ID })).json.tickets, 3);
    assert.match((await tool(rob, "kanban_active_context", { assignee: "nobody@ph.example" })).text, /not a member/);
    // Too much for one answer: every ticket is still listed, and says where the rest is.
    for (const k of [doing, ready]) await tool(ivy, "set_ticket_state", { itemId: k, currentState: "z".repeat(50000) });
    const big = (await tool(ivy, "kanban_active_context", {})).json;
    assert.strictEqual(big.active.length, 3);
    assert.ok(big.active.reduce((n, t) => n + (t.currentState || "").length, 0) <= kanbanContext.ACTIVE_CHARS);
    assert.ok(big.active.some((t) => /get_ticket_context, itemId PH-/.test(t.cut || "")));
  });
  await test("context: completing writes the final summary and closes the file; reopening opens it; closing again does not nest", async () => {
    const key = (await tool(sam, "kanban_create_task", { title: "Book the van", description: "For Friday.", assignee: "me", acceptanceCriteria: ["Van booked"] })).json.key;
    await tool(sam, "set_ticket_state", { itemId: key, currentState: "Called two firms." });
    assert.strictEqual(await moved(sam, key, { status: "done", resolution: "completed" }), "closed");
    const s = stateOf(`kanbanTasks/${key}`);
    assert.strictEqual(s.closed, true);
    for (const want of [`# Final summary`, `**${key} Book the van** was completed on`, "For Friday.", "- [ ] Van booked", "Called two firms."]) assert.ok(s.current.includes(want), want);
    for (const [name, args] of [["set_ticket_state", { currentState: "x" }], ["append_ticket_context", { text: "x" }]]) assert.match((await tool(sam, name, { itemId: key, ...args })).text, /ticket is closed/);
    assert.strictEqual(await moved(sam, key, { status: "in-progress" }), "reopened");
    assert.strictEqual((await tool(sam, "get_ticket_context", { itemId: key })).json.closed, false);
    assert.strictEqual(await moved(sam, key, { status: "done", resolution: "withdrawn" }), "closed");
    const again = stateOf(`kanbanTasks/${key}`).current;
    assert.match(again, /was withdrawn on/);
    assert.strictEqual(again.split("# Final summary").length, 2, "one summary, not one inside the other");
    assert.ok(again.includes("Called two firms."), "the working state is still there");
    // A late event never closes a ticket that has been reopened since.
    await moved(sam, key, { status: "in-progress" });
    assert.strictEqual(await kanbanContext.taskWritten(env.db, FieldValue, key, { status: "in-progress" }, { status: "done" }), null);
    assert.strictEqual(stateOf(`kanbanTasks/${key}`).closed, false);
  });
  await test("context: sent to agents, each agent ticket starts from the current state; live, its summary comes back once", async () => {
    env.store.col("projects").set("ctxProj", { name: "Ctx Proj" });
    const key = (await tool(sam, "kanban_create_task", { title: "Tablet view", description: "It wraps.", assignee: "me", project: "ctxProj" })).json.key;
    await tool(sam, "set_ticket_state", { itemId: key, currentState: "Decided: two columns." });
    const r = await tool(sam, "kanban_send_to_my_agents", { key, dryRun: false });
    assert.ok(!r.isError, r.text);
    const id = r.json.created[0].id, path = `backlogItems/${id}`;
    const seeded = stateOf(path);
    assert.match(seeded.current, new RegExp(`^_Started from Staff Kanban ticket \\[${key} Tablet view\\]`));
    assert.ok(seeded.current.endsWith("Decided: two columns.")); assert.strictEqual(seeded.updatedBy, SAM);
    assert.ok(historyOf(`kanbanTasks/${key}`).some((h) => h.text.includes(`#item-${id}`)), "the staff ticket links back");
    const items = env.store.col("backlogItems");
    const live = async (itemId) => { const before = Object.assign({}, items.get(itemId)); items.set(itemId, { ...before, status: "published-live", mergeCommit: "m", testSummary: "Two columns on a tablet." }); await ticketContext.onTicketWritten(env.db, FieldValue, itemId, before, items.get(itemId)); };
    await live(id);
    const back = () => historyOf(`kanbanTasks/${key}`).filter((h) => /went live/.test(h.text));
    assert.strictEqual(back().length, 1); assert.match(back()[0].text, /Two columns on a tablet\./);
    assert.strictEqual(stateOf(`kanbanTasks/${key}`).current, "Decided: two columns.", "the current state is its agents' to write");
    assert.strictEqual(await kanbanContext.agentWentLive(env.db, id, items.get(id)), null, "never added twice");
    // A ticket that only claims the link adds nothing.
    items.set("forged", { title: "Forged", desc: "d", projectId: "ctxProj", status: "backlog", kanbanKey: key, notes: [] });
    await live("forged");
    assert.strictEqual(back().length, 1);
  });

  // ── Send to Agent (KB-AGENT-1, functions/kanban-agent.js) ────────────────
  {
    const kanbanAgent = require("../functions/kanban-agent.js");
    const modelSuggest = require("../functions/model-suggest.js");
    const send = (email, body) => call({ method: "POST", path: "/mcp/kanban/send-to-agent", headers: { "X-Firebase-ID-Token": signIn(email) }, body });
    env.store.col("projects").set("agentProj", { name: "Agent Proj" });
    env.store.col("projects").set("frozenProj", { name: "Frozen", finalised: true });
    env.authState.secrets.ANTHROPIC_API_KEY = "unset";
    let key = "", ids = [];
    await test("send to agent: only the assignee may, and without a key the proposal is the ticket itself", async () => {
      key = (await tool(sam, "kanban_create_task", { title: "Ship the loyalty widget", description: "Customers see their points.", assignee: "me", project: "agentProj", acceptanceCriteria: ["Points show", "Zero shows as 0"] })).json.key;
      const huy = await send(HUY, { action: "propose", key });
      assert.strictEqual(huy.statusCode, 403); assert.match(huy.body.error, /assignee/);
      assert.strictEqual((await send(KIT, { action: "propose", key })).statusCode, 403);
      const r = await send(SAM, { action: "propose", key });
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.body.source, "ticket"); assert.strictEqual(r.body.projectId, "agentProj");
      assert.deepStrictEqual(r.body.proposal, [{ title: "Ship the loyalty widget", description: "Customers see their points.", acceptanceCriteria: ["Points show", "Zero shows as 0"] }]);
    });
    await test("send to agent: Claude's split is cleaned, and a refusal gives none", async () => {
      let sent = null;
      class Fake { constructor() { this.beta = { messages: { create: async (req) => { sent = req; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ tickets: [{ title: "  Points API ", description: "Expose points.", acceptanceCriteria: ["- returns points"] }, { title: "Widget", description: "Show it.", acceptanceCriteria: [] }] }) }] }; } } }; } }
      const out = await kanbanAgent.claudeSplit("k", task(key) && Object.assign({ key }, task(key)), { Anthropic: Fake });
      assert.strictEqual(sent.model, kanbanAgent.AGENT_SPLIT_MODEL); assert.strictEqual(sent.output_config.format.type, "json_schema");
      assert.deepStrictEqual(out, [{ title: "Points API", description: "Expose points.", acceptanceCriteria: ["returns points"] }, { title: "Widget", description: "Show it.", acceptanceCriteria: [] }]);
      const refusal = class { constructor() { this.beta = { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } }; } };
      assert.strictEqual(await kanbanAgent.claudeSplit("k", { key, title: "x" }, { Anthropic: refusal }), null);
    });
    await test("send to agent: confirm files owner-tagged agent tickets in Backlog, linked both ways", async () => {
      const tickets = [
        { title: "Points API", description: "Expose a customer's points.", acceptanceCriteria: ["GET returns points"] },
        { title: "Loyalty widget", description: "Show the points.", acceptanceCriteria: ["Widget shows points", "Zero shows as 0"] },
        { title: "Help article", description: "Explain points.", acceptanceCriteria: [] },
      ];
      assert.strictEqual((await send(HUY, { action: "confirm", key, projectId: "agentProj", tickets })).statusCode, 403);
      assert.strictEqual((await send(SAM, { action: "confirm", key, projectId: "nope", tickets })).statusCode, 400);
      assert.strictEqual((await send(SAM, { action: "confirm", key, projectId: "frozenProj", tickets })).statusCode, 400);
      assert.strictEqual((await send(SAM, { action: "confirm", key, projectId: "agentProj", tickets: [{ title: " ", description: "x" }] })).statusCode, 400);
      assert.strictEqual((await send(SAM, { action: "confirm", key, projectId: "agentProj", tickets: Array.from({ length: 11 }, (_, i) => ({ title: `T${i}` })) })).statusCode, 400);
      const r = await send(SAM, { action: "confirm", key, projectId: "agentProj", tickets });
      assert.strictEqual(r.statusCode, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.created.length, 3); assert.strictEqual(r.body.agentTotal, 3); assert.strictEqual(r.body.agentDone, 0);
      ids = r.body.created.map((x) => x.id);
      for (const [i, id] of ids.entries()) {
        const it = env.store.col("backlogItems").get(id);
        assert.strictEqual(it.projectId, "agentProj"); assert.strictEqual(it.status, "backlog");
        assert.strictEqual(it.ownerEmail, SAM); assert.strictEqual(it.kanbanKey, key); assert.strictEqual(it.createdVia, "send-to-agent");
        assert.strictEqual(it.boardOwnerEmail, SAM, "on the assignee's own agent board"); assert.strictEqual(it.modelAuto, true);
        assert.strictEqual(it.title, tickets[i].title);
        assert.match(it.desc, /^## Outcome\n/); assert.match(it.desc, new RegExp(`## Spec reference\\nStaff Kanban ticket ${key} `));
        if (tickets[i].acceptanceCriteria.length) assert.match(it.desc, /## Test steps\n1\. Check: /);
      }
      const t = task(key);
      assert.deepStrictEqual(t.agentTickets, ids.map((id) => ({ id, projectId: "agentProj" })));
      assert.strictEqual(t.agentTotal, 3); assert.strictEqual(t.agentDone, 0);
      const c = env.store.col("kanbanCards").get(key);
      assert.strictEqual(c.agentTotal, 3); assert.strictEqual(c.agentDone, 0);
      assert.deepStrictEqual(cardDrift(), []);
      assert.ok(activity(key).some((a) => /^sent to agent: 3 agent tickets on Agent Proj/.test(a)));
    });
    await test("agent status roll-up: kanban_get_task lists each agent ticket's column, owner, blocked state and last failure, for any member, read-only", async () => {
      const items = env.store.col("backlogItems");
      const keep = ids.map((id) => Object.assign({}, items.get(id)));
      items.set(ids[0], Object.assign({}, keep[0], { status: "ready-for-testing", deployCommit: "d0" }));
      items.set(ids[1], Object.assign({}, keep[1], { blocked: { reason: "waiting-on-input", note: "Needs the brand logo" }, lastFailureReason: { category: "functional", text: "The widget shows NaN", action: "failTesting", at: new Date("2026-12-01T10:00:00Z") } }));
      const g = await tool(kit, "kanban_get_task", { key });
      assert.ok(!g.isError, g.text);
      const r = g.json.agentRollup;
      assert.ok(r, "a viewer sees the roll-up");
      assert.deepStrictEqual([r.total, r.done, r.linked, r.allBuilt], [3, 1, 3, false]);
      assert.deepStrictEqual(r.tickets.map((x) => x.id), ids);
      assert.deepStrictEqual([r.tickets[0].column, r.tickets[0].built, r.tickets[0].owner, r.tickets[0].projectName], ["Ready for Testing", true, SAM, "Agent Proj"]);
      assert.deepStrictEqual(r.tickets[1].blocked, { reason: "waiting-on-input", label: "Waiting on an answer", note: "Needs the brand logo" });
      assert.deepStrictEqual(r.tickets[1].lastFailureReason, { category: "functional", text: "The widget shows NaN", at: "2026-12-01T10:00:00.000Z" });
      assert.strictEqual(r.tickets[2].blocked, null); assert.strictEqual(r.tickets[2].lastFailureReason, null); assert.strictEqual(r.tickets[2].column, "Backlog");
      // Reading it changes nothing.
      assert.deepStrictEqual(items.get(ids[1]).blocked, { reason: "waiting-on-input", note: "Needs the brand logo" });
      // A ticket with no agent tickets has none.
      const plain = (await tool(sam, "kanban_create_task", { title: "No agents here" })).json.key;
      assert.strictEqual((await tool(kit, "kanban_get_task", { key: plain })).json.agentRollup, null);
      ids.forEach((id, i) => items.set(id, keep[i]));
    });
    const written = (id, before, after) => kanbanAgent.agentTicketWritten({ data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } }, params: { itemId: id } });
    await test("send to agent: built agent tickets are counted, and all built moves the Kanban ticket to Ready for Testing", async () => {
      assert.strictEqual(kanbanAgent.rollupChanged({ status: "backlog" }, { status: "ready-for-testing" }), null);
      assert.strictEqual(kanbanAgent.rollupChanged({ kanbanKey: key, status: "backlog", title: "a" }, { kanbanKey: key, status: "backlog", title: "a", desc: "edited" }), null, "a change the roll-up doesn't show");
      // The status roll-up (YXmH8Ps10jL63duvdscx) shows the title, owner, blocked state and last failure, so those count.
      assert.strictEqual(kanbanAgent.rollupChanged({ kanbanKey: key, status: "backlog", title: "a" }, { kanbanKey: key, status: "backlog", title: "b" }), key);
      assert.strictEqual(kanbanAgent.rollupChanged({ kanbanKey: key, status: "backlog" }, { kanbanKey: key, status: "backlog", blocked: { reason: "waiting-on-input", note: "?" } }), key);
      assert.strictEqual(kanbanAgent.rollupChanged({ kanbanKey: key, status: "backlog" }, { kanbanKey: key, status: "backlog", lastFailureReason: { category: "functional", text: "NaN" } }), key);
      const items = env.store.col("backlogItems");
      // The pipeline stamps what it moves (deployCommit / mergeCommit); a status alone is not "built".
      const STAMP = { "ready-for-testing": { deployCommit: "d" }, "ready-to-publish": { deployCommit: "d" }, "published-live": { mergeCommit: "m" } };
      const move = async (id, status) => { const before = Object.assign({}, items.get(id)); items.set(id, Object.assign({}, before, { status }, STAMP[status] || {})); return written(id, before, items.get(id)); };
      const bare = async (id, status) => { const before = Object.assign({}, items.get(id)); items.set(id, Object.assign({}, before, { status })); return written(id, before, items.get(id)); };
      kanban.clearCaches();
      // A browser-written status with no pipeline stamp is not built.
      let r = await bare(ids[0], "ready-for-testing");
      assert.strictEqual(r.done, 0, "status alone is not proof");
      r = await move(ids[0], "ready-for-testing");
      assert.strictEqual(r.done, 1); assert.strictEqual(r.moved, false);
      assert.strictEqual(task(key).agentDone, 1); assert.strictEqual(env.store.col("kanbanCards").get(key).agentDone, 1);
      assert.strictEqual(task(key).status, "backlog");
      // The server-written status roll-up every member reads (agent boards are personal).
      const rollupDoc = () => env.store.col(`kanbanTasks/${key}/agentRollup`).get("status");
      assert.deepStrictEqual([rollupDoc().total, rollupDoc().done, rollupDoc().allBuilt], [3, 1, false]);
      assert.deepStrictEqual(rollupDoc().tickets.map((x) => [x.id, x.column, x.built]), [[ids[0], "Ready for Testing", true], [ids[1], "Backlog", false], [ids[2], "Backlog", false]]);
      assert.strictEqual(rollupDoc().tickets[0].owner, items.get(ids[0]).boardOwnerEmail || items.get(ids[0]).ownerEmail || null);
      // Flagged and failed on the Agent Board: the roll-up says so, with nothing else changing.
      { const before = Object.assign({}, items.get(ids[1])); items.set(ids[1], Object.assign({}, before, { blocked: { reason: "waiting-on-input", note: "Needs   the logo" }, lastFailureReason: { category: "functional", text: "Shows NaN", at: new Date("2026-12-01T10:00:00Z") } })); await written(ids[1], before, items.get(ids[1])); }
      assert.deepStrictEqual(rollupDoc().tickets[1].blocked, { reason: "waiting-on-input", label: "Waiting on an answer", note: "Needs the logo" });
      assert.deepStrictEqual(rollupDoc().tickets[1].lastFailure, { category: "functional", text: "Shows NaN", at: "2026-12-01T10:00:00.000Z" });
      { const before = Object.assign({}, items.get(ids[1])); const after = Object.assign({}, before); delete after.blocked; delete after.lastFailureReason; items.set(ids[1], after); await written(ids[1], before, after); }
      assert.strictEqual(rollupDoc().tickets[1].blocked, null, "the flag clears in the roll-up");
      r = await move(ids[1], "published-live");
      assert.strictEqual(r.done, 2);
      kanban.clearCaches();
      r = await move(ids[2], "ready-to-publish");
      assert.strictEqual(r.done, 3); assert.strictEqual(r.moved, true);
      assert.strictEqual(task(key).status, "ready-for-testing");
      assert.strictEqual(env.store.col("kanbanCards").get(key).status, "ready-for-testing");
      assert.ok(activity(key).some((a) => a === "all 3 agent tickets are built on the Agent Board"));
      assert.deepStrictEqual(cardDrift(), []);
      // Sent back on the Agent Board: the count drops, the Kanban ticket stays where it is.
      r = await move(ids[2], "backlog");
      assert.strictEqual(task(key).agentDone, 2); assert.strictEqual(task(key).status, "ready-for-testing");
      // A deleted agent ticket leaves the count.
      const gone = Object.assign({}, items.get(ids[2])); items.delete(ids[2]);
      await written(ids[2], gone, null);
      assert.strictEqual(task(key).agentTotal, 2); assert.strictEqual(task(key).agentDone, 2);
      assert.deepStrictEqual([rollupDoc().total, rollupDoc().linked, rollupDoc().allBuilt, rollupDoc().tickets[2].removed], [2, 3, false, true]);
    });
    // Send to my agents (4SbS1vrXg5hYJRdVUNCt): the assignee's own agent board, the epic, the parent's text, attachments and model guidance; and the MCP tool.
    await test("send to my agents: MCP dry run by default, then files the assignee's own agent tickets linked to the epic, with the parent's description, attachments and model", async () => {
      const epic = (await tool(sam, "kanban_create_task", { title: "Agent access", type: "epic" })).json.key;
      const story = (await tool(sam, "kanban_create_task", { title: "Lock down the board", assignee: "me" })).json.key;
      await tool(sam, "kanban_update_task", { key: story, epic });
      const sub = (await tool(sam, "kanban_create_task", { title: "Owners only edit their tickets", description: "Change firestore.rules so only a ticket's owner can edit it.", assignee: "me", project: "agentProj" })).json.key;
      await tool(sam, "kanban_update_task", { key: sub, epic: story });
      env.store.col("kanbanTasks").set(sub, Object.assign({}, task(sub), { attachments: [{ name: "rules.png", size: 10, contentType: "image/png", url: "https://storage.example/kanban/rules.png", path: "kanban/rules.png" }, { name: "bad", url: "javascript:alert(1)" }] }));
      env.store.col("kanbanCards").set(sub, core.cardOf(Object.assign({ key: sub }, task(sub))));
      const items = env.store.col("backlogItems");
      const before = items.size;
      const huy = await connect(HUY);
      assert.ok((await tool1(huy, "kanban_send_to_my_agents", { key: sub })).isError, "not the assignee");
      assert.ok((await tool1(kit, "kanban_send_to_my_agents", { key: sub, dryRun: false })).isError, "a viewer cannot write");
      const dry = await tool(sam, "kanban_send_to_my_agents", { key: sub });
      assert.ok(!dry.isError, dry.text);
      assert.strictEqual(dry.json.dryRun, true); assert.strictEqual(dry.json.projectId, "agentProj"); assert.strictEqual(dry.json.source, "ticket");
      assert.deepStrictEqual(dry.json.proposal.map((x) => x.title), ["Owners only edit their tickets"]);
      assert.strictEqual(items.size, before, "a dry run files nothing");
      const r = await tool(sam, "kanban_send_to_my_agents", { key: sub, dryRun: false, tickets: [{ title: "Rule: owner-only edits", description: "Refuse an edit from anyone but the owner.", acceptanceCriteria: ["A stranger's edit is refused"] }, { title: "Explain it", description: "A help line." }] });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.sent, true); assert.strictEqual(r.json.epicKey, epic); assert.strictEqual(r.json.created.length, 2);
      for (const c of r.json.created) {
        const it = items.get(c.id);
        assert.strictEqual(it.ownerEmail, SAM); assert.strictEqual(it.boardOwnerEmail, SAM);
        assert.strictEqual(it.kanbanKey, sub); assert.strictEqual(it.epicKey, epic); assert.strictEqual(it.projectId, "agentProj");
        assert.match(it.desc, new RegExp(`From Staff Kanban ticket ${sub} "Owners only edit their tickets":\\nChange firestore\\.rules`));
        assert.match(it.desc, /Attachments on PH-\d+:\n- rules\.png: https:\/\/storage\.example\/kanban\/rules\.png/);
        assert.ok(it.desc.indexOf("From Staff Kanban ticket") < it.desc.indexOf("## Test steps"), "the parent's text is in the Outcome");
        assert.deepStrictEqual(it.kanbanAttachments, [{ name: "rules.png", url: "https://storage.example/kanban/rules.png", path: "kanban/rules.png", contentType: "image/png" }]);
        // Security-sensitive parent: Advanced, chosen by the classifier (modelAuto), for every agent ticket.
        assert.strictEqual(it.model, "advanced"); assert.strictEqual(it.modelAuto, true); assert.strictEqual(c.model, "advanced");
        assert.ok(it.modelSuggested.reasons.some((x) => x.key === "security"));
        assert.deepStrictEqual(modelSuggest.autoModelFields(it, modelSuggest.suggestModel(it)), {}, "the intake trigger would not re-score it differently");
      }
      assert.strictEqual(task(sub).agentTotal, 2);
      const again = await tool(sam, "kanban_send_to_my_agents", { key: sub });
      assert.strictEqual(again.json.alreadySent, 2); assert.match(again.json.note, /already has 2 agent tickets/);
    });
    await test("send to my agents: ordinary work is Standard, and a ticket with no epic gets none", async () => {
      const k = (await tool(sam, "kanban_create_task", { title: "Show the points total", description: "Customers see their points on the widget.", assignee: "me", project: "agentProj" })).json.key;
      const r = await tool(sam, "kanban_send_to_my_agents", { key: k, dryRun: false });
      assert.ok(!r.isError, r.text);
      assert.strictEqual(r.json.epicKey, null);
      const it = env.store.col("backlogItems").get(r.json.created[0].id);
      assert.strictEqual(it.model, "standard"); assert.ok(!("epicKey" in it)); assert.ok(!("kanbanAttachments" in it));
      assert.ok(!/From Staff Kanban ticket/.test(it.desc), "the ticket itself as the split is not repeated");
    });
    await test("send to my agents: the parent's context is cut to fit the board's limit, keeping the links", async () => {
      const t = { key: "PH-7", title: "Long", descriptionText: "x".repeat(20000) };
      const x = { title: "A", description: "B", acceptanceCriteria: [] };
      const att = [{ name: "a.png", url: "https://storage.example/a.png" }];
      const out = kanbanAgent.withParentContext(core.agentTicketDesc(x, { key: "PH-7", title: "Long", url: "u" }), x, t, att);
      assert.ok(out.length <= core.AGENT_DESC_MAX, `${out.length}`);
      assert.match(out, /…\n\nAttachments on PH-7:\n- a\.png: https:\/\/storage\.example\/a\.png\n\n## Test steps/);
      assert.strictEqual(await kanbanAgent.epicKeyOf({ key: "PH-3", epic: "PH-2" }, async (k) => ({ "PH-2": { key: "PH-2", epic: "PH-1" }, "PH-1": { key: "PH-1", type: "epic" } })[k] || null), "PH-1");
      assert.strictEqual(await kanbanAgent.epicKeyOf({ key: "PH-3", epic: "PH-3" }, async () => null), null);
    });
    await test("send to agent: a closed ticket can't be sent, and an agent ticket with no Kanban link changes nothing", async () => {
      await tool(sam, "kanban_move_task", { key, status: "done", resolution: "completed" });
      assert.strictEqual((await send(SAM, { action: "propose", key })).statusCode, 403);
      assert.strictEqual(await written("x", { status: "backlog" }, { status: "ready-for-testing" }), null);
    });
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { for (const [n, e] of failures) console.log(`\n--- ${n}\n${e && e.stack}`); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
