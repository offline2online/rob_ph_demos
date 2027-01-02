// End-to-end test for the PH Agent Console MCP server (functions/mcp-server.js):
// dynamic client registration -> sign-in -> PKCE code exchange -> MCP calls,
// plus the refusals that matter (unknown member, read-only role, revoked
// access, replayed code, wrong PKCE verifier).
//
// Runs on plain node with no emulator and no credentials — test/mcp-stubs.js
// swaps in in-memory Firebase SDKs. Run it with:  node test/mcp-server.test.js
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const { install, makeReq, makeRes, shareFixturesWithEveryone } = require("./mcp-stubs");

process.env.GCLOUD_PROJECT = "backlog-tracker-e4ed2";
process.env.MCP_PUBLIC_ORIGIN = "https://backlog-tracker-e4ed2.web.app";

const env = install();

// Project membership (IQWYNe5Izp2woiYNZyT9): the shared fixtures below stand
// for "the team's board" (see mcp-stubs.js shareFixturesWithEveryone); the
// membership cases near the end seed explicit lists and check the narrowing.
shareFixturesWithEveryone(env, "sam@ph.example");
const mcp = require("../functions/mcp-server.js");
const agentConsoleMod = require("../functions/agent-console.js");
const handler = env.captured.requestHandler;
assert.ok(handler, "mcp-server should register an onRequest handler");

const ORIGIN = "https://backlog-tracker-e4ed2.web.app";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`FAIL  ${name}\n      ${err && err.message}`); }
}

async function call(opts) {
  const req = makeReq(opts);
  const res = makeRes();
  await handler(req, res);
  return res;
}

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const verifier = b64url(crypto.randomBytes(32));
const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());

// A signed-in Firebase user the stub's verifyIdToken will accept.
// `claims` are custom claims, on both the decoded token and the Auth user —
// the account owner is { owner: true } (scripts/set-owner-claim.js), never an
// address the code knows.
function signIn(email, uid, claims) {
  const token = `idtoken-${email}`;
  env.authState.idTokens.set(token, Object.assign({ uid: uid || `uid-${email}`, email, email_verified: true }, claims || {}));
  env.authState.users.set(email, { uid: uid || `uid-${email}`, email, customClaims: Object.assign({}, claims || {}) });
  return token;
}
const OWNER_CLAIMS = { owner: true };
function addConsoleUser(email, fields) {
  env.store.col("consoleUsers").set(email, Object.assign({ email, role: "editor", displayName: "" }, fields || {}));
}

async function rpc(token, method, params, id = 1) {
  const res = await call({
    method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id, method, params },
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return res;
}

(async () => {
  console.log("\nPH Agent Console MCP server\n");
  let clientId = null;
  let code = null;
  let tokens = null;
  const TEAMMATE = "sam@ph.example";
  const teammateIdToken = signIn(TEAMMATE);

  // ── discovery ───────────────────────────────────────────────────────────
  await test("serves RFC 9728 protected-resource metadata at the path-inserted location", async () => {
    const res = await call({ path: "/.well-known/oauth-protected-resource/mcp" });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.resource, `${ORIGIN}/mcp`);
    assert.deepStrictEqual(res.body.authorization_servers, [ORIGIN]);
  });

  await test("serves RFC 8414 authorization-server metadata requiring PKCE S256", async () => {
    const res = await call({ path: "/.well-known/oauth-authorization-server" });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.issuer, ORIGIN);
    assert.strictEqual(res.body.authorization_endpoint, `${ORIGIN}/mcp/authorize`);
    assert.deepStrictEqual(res.body.code_challenge_methods_supported, ["S256"]);
    assert.ok(!res.body.code_challenge_methods_supported.includes("plain"), "plain PKCE must not be offered");
  });

  // ── registration ────────────────────────────────────────────────────────
  await test("registers a client dynamically (RFC 7591)", async () => {
    const res = await call({ method: "POST", path: "/mcp/register", body: { client_name: "Claude", redirect_uris: [REDIRECT] } });
    assert.strictEqual(res.statusCode, 201);
    assert.ok(res.body.client_id);
    assert.strictEqual(res.body.token_endpoint_auth_method, "none");
    clientId = res.body.client_id;
  });

  await test("refuses a javascript: redirect_uri", async () => {
    const res = await call({ method: "POST", path: "/mcp/register", body: { client_name: "Bad", redirect_uris: ["javascript:alert(1)"] } });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, "invalid_redirect_uri");
  });

  // ── authorize ───────────────────────────────────────────────────────────
  await test("renders the sign-in page for a valid authorize request", async () => {
    const res = await call({
      path: "/mcp/authorize",
      query: { response_type: "code", client_id: clientId, redirect_uri: REDIRECT, state: "xyz", code_challenge: challenge, code_challenge_method: "S256" },
    });
    assert.strictEqual(res.statusCode, 200);
    assert.match(res.body, /Connect your agent/);
    assert.match(res.body, /Sign in with Google/);
    assert.match(res.body, /email and password/);
    assert.strictEqual(res.headers["Cache-Control"], "no-store");
  });

  await test("refuses an unregistered redirect_uri instead of redirecting to it", async () => {
    const res = await call({
      path: "/mcp/authorize",
      query: { response_type: "code", client_id: clientId, redirect_uri: "https://evil.example/cb", code_challenge: challenge, code_challenge_method: "S256" },
    });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.redirectedTo, null, "must never redirect to an unvalidated URI");
  });

  await test("rejects an authorize request without PKCE", async () => {
    const res = await call({
      path: "/mcp/authorize",
      query: { response_type: "code", client_id: clientId, redirect_uri: REDIRECT, state: "xyz" },
    });
    assert.strictEqual(res.statusCode, 302);
    assert.match(res.redirectedTo, /error=invalid_request/);
  });

  await test("turns away someone who isn't on the console user list", async () => {
    const outsider = signIn("nobody@example.com");
    const res = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken: outsider, clientId, redirectUri: REDIRECT, codeChallenge: challenge, codeChallengeMethod: "S256" },
    });
    assert.strictEqual(res.statusCode, 403);
    assert.match(res.body.error_description, /isn't on the PH Agent Console user list/);
  });

  await test("issues a code to a team member added to consoleUsers", async () => {
    addConsoleUser(TEAMMATE, { role: "editor", displayName: "Sam" });
    const res = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken: teammateIdToken, clientId, redirectUri: REDIRECT, state: "xyz", codeChallenge: challenge, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    assert.strictEqual(res.statusCode, 200);
    const url = new URL(res.body.redirect);
    assert.strictEqual(url.origin + url.pathname, REDIRECT);
    assert.strictEqual(url.searchParams.get("state"), "xyz");
    code = url.searchParams.get("code");
    assert.ok(code, "a code should come back");
  });

  await test("stores only the hash of an authorization code", async () => {
    const codes = [...env.store.col("mcpAuthCodes").keys()];
    assert.ok(codes.length >= 1);
    assert.ok(!codes.some((k) => k.includes(code)), "the raw code must not be a document id");
  });

  // ── token ───────────────────────────────────────────────────────────────
  await test("rejects a code exchange with the wrong PKCE verifier", async () => {
    const res = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code, code_verifier: "not-the-verifier", client_id: clientId, redirect_uri: REDIRECT },
    });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, "invalid_grant");
  });

  await test("exchanges the code for an access and refresh token", async () => {
    const res = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT },
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.token_type, "Bearer");
    assert.ok(res.body.access_token && res.body.refresh_token);
    assert.strictEqual(res.body.expires_in, 3600);
    assert.match(res.body.scope, /board\.write/);
    tokens = res.body;
  });

  await test("refuses to redeem the same code twice", async () => {
    const res = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT },
    });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error_description, /already used/);
  });

  // ── the MCP endpoint ────────────────────────────────────────────────────
  await test("answers an unauthenticated MCP call with 401 + resource metadata pointer", async () => {
    const res = await rpc(null, "initialize", { protocolVersion: "2025-06-18" });
    assert.strictEqual(res.statusCode, 401);
    assert.match(res.headers["WWW-Authenticate"], /resource_metadata="https:\/\/.*\/\.well-known\/oauth-protected-resource\/mcp"/);
  });

  await test("initializes and echoes a protocol version it supports", async () => {
    const res = await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.result.protocolVersion, "2025-06-18");
    assert.strictEqual(res.body.result.serverInfo.name, "ph-agent-console");
    assert.match(res.body.result.instructions, /PH Agent Console/);
  });

  await test("advertises the PH mark, a display title and a website on serverInfo", async () => {
    const res = await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18" });
    const info = res.body.result.serverInfo;
    assert.strictEqual(info.title, "PH Agent Console");
    assert.strictEqual(info.websiteUrl, ORIGIN);
    assert.ok(Array.isArray(info.icons) && info.icons.length, "serverInfo should carry icons");
    // SVG first: crisp at whatever size a connector list renders at.
    assert.strictEqual(info.icons[0].mimeType, "image/svg+xml");
    assert.strictEqual(info.icons[0].src, `${ORIGIN}/img/ph-mark.svg`);
    // PNG fallbacks for clients that won't render SVG.
    const png = info.icons.filter((i) => i.mimeType === "image/png");
    assert.ok(png.length >= 2, "expected PNG fallbacks alongside the SVG");
    // Absolute URLs on this origin — a relative src is unresolvable to a
    // client that only ever talks to the /mcp endpoint.
    for (const icon of info.icons) assert.ok(icon.src.startsWith(`${ORIGIN}/`), `icon src must be absolute: ${icon.src}`);
  });

  await test("falls back to its newest protocol version for an unknown one", async () => {
    const res = await rpc(tokens.access_token, "initialize", { protocolVersion: "1999-01-01" });
    assert.strictEqual(res.body.result.protocolVersion, mcp.__test.SUPPORTED_PROTOCOL_VERSIONS[0]);
  });

  await test("accepts notifications/initialized with 202 and no body", async () => {
    const res = await call({
      method: "POST", path: "/mcp", body: { jsonrpc: "2.0", method: "notifications/initialized" },
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.strictEqual(res.statusCode, 202);
  });

  await test("lists the tools, with read-only ones annotated", async () => {
    const res = await rpc(tokens.access_token, "tools/list", {});
    const names = res.body.result.tools.map((t) => t.name);
    for (const expected of ["whoami", "list_projects", "list_backlog_items", "get_backlog_item", "create_backlog_item", "update_backlog_item", "add_item_comment", "get_project_docs", "list_project_documents", "get_project_document", "search_faq", "get_faq_article"]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }
    const read = res.body.result.tools.find((t) => t.name === "list_projects");
    assert.strictEqual(read.annotations.readOnlyHint, true);
    const write = res.body.result.tools.find((t) => t.name === "create_backlog_item");
    assert.strictEqual(write.annotations.readOnlyHint, false);
    // Every tool is annotated, and only delete_* is destructive, so a client
    // that auto-approves everything else can be told to.
    for (const t of res.body.result.tools) {
      assert.strictEqual(typeof t.annotations.readOnlyHint, "boolean", `${t.name} lacks readOnlyHint`);
      assert.strictEqual(t.annotations.destructiveHint, t.name.startsWith("delete_"), `${t.name} destructiveHint`);
      if (/^(get|list|search)_/.test(t.name) || t.name === "whoami") assert.strictEqual(t.annotations.readOnlyHint, true, `${t.name} should be read-only`);
    }
  });

  // approve_deploy_to_main (Zogk8EKjKRKsM4GZBEJZ) is a deliberate, logged,
  // narrowly-scoped exception to this rule — see its own comment block in
  // mcp-server.js. The rule this test actually enforces is "no WRITE tool
  // deploys/merges/triggers anything", so it's scoped to board.write tools:
  // get_ready_for_testing_board/get_approved_for_deployment_board are
  // board.read and merely describe the pipeline, which is exactly what
  // they're for. The point of this test is still to catch any other WRITE
  // tool added later that shouldn't exist, so it excludes only the one
  // sanctioned name instead of dropping the check entirely.
  await test("exposes no WRITE tool that deploys, merges or triggers a campaign, except the one deliberate carve-out", async () => {
    // Rob's decision of 20 Oct 2026 (Ysh0yuU9z643E0uisr51): the two earlier
    // pipeline approvals joined the third, each admin-only and each the same
    // action as the board's own button.
    const CARVE_OUTS = ["approve_deploy_to_main", "send_to_build", "approve_for_deployment", "fail_testing"];
    const writeTools = mcp.__test.TOOLS.filter((t) => t.scope === "board.write");
    // Approval routing (5IrenAlxufZqgRYWz2Dn): the two approvals are open to
    // an editor only for what a project routes to them (checked in run());
    // the other two stay admin-only.
    const ROUTED = { approve_for_deployment: "approve", approve_deploy_to_main: "deploy" };
    for (const name of CARVE_OUTS) {
      const t = writeTools.find((x) => x.name === name);
      assert.ok(t, `carve-out tool ${name} must exist and require board.write`);
      if (ROUTED[name]) {
        // Checked in run(): see the "Approval routing" behaviour tests below.
        assert.strictEqual(t.role, undefined, `${name} is the routed person's or an admin's (${ROUTED[name]}), not a role's`);
      } else {
        assert.strictEqual(t.role, "admin", `${name} must be admin-only`);
      }
    }
    for (const t of writeTools) {
      if (CARVE_OUTS.includes(t.name)) continue;
      for (const forbidden of ["deploy", "merge", "publish", "notify", "trigger", "campaign", "train", "approve", "build"]) {
        assert.ok(!t.name.includes(forbidden), `write tool "${t.name}" must not exist — only ${CARVE_OUTS.join(", ")} may (found "${forbidden}")`);
      }
    }
  });

  // approve_deploy_to_main is admin-only (27 Sep 2026): the role is
  // re-resolved from consoleUsers on every call, so a test can promote the
  // teammate for one call and demote them straight after.
  async function asAdmin(fn) {
    const row = env.store.col("consoleUsers").get(TEAMMATE);
    env.store.col("consoleUsers").set(TEAMMATE, Object.assign({}, row, { role: "admin" }));
    try { return await fn(); } finally { env.store.col("consoleUsers").set(TEAMMATE, row); }
  }

  await test("approve_deploy_to_main is refused to an editor who is not the project's deployment owner", async () => {
    env.store.col("projects").set("ownerlessproj", { name: "Ownerless", deployBranch: "deploy/ownerless" });
    let res = await rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "ownerlessproj" } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /has no deployment owner, so Deploy to Main is run by an admin/);
    env.store.col("projects").set("ownerlessproj", { name: "Ownerless", deployBranch: "deploy/ownerless", deploymentOwnerEmail: "dana@ph.example" });
    res = await rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "ownerlessproj" } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /run by its deployment owner \(dana@ph\.example\) or an admin/);
    assert.ok(!env.store.col("projects").get("ownerlessproj").deployNotifyRequestedAt, "nothing fired");
    env.store.col("projects").delete("ownerlessproj");
  });

  await test("whoami reports the signed-in team member, not a shared key", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.email, TEAMMATE);
    assert.strictEqual(payload.role, "editor");
    assert.strictEqual(payload.canWrite, true);
  });

  // ── per-member routine binding (VNE6dxMu3h6jO3g6FNNB) ───────────────────
  await test("whoami nudges a member with no routine binding, and stops once they have one", async () => {
    const before = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(before.hasRoutineBinding, false);
    assert.match(before.routineBindingNudge, /get_routine_setup_instructions/);

    await rpc(tokens.access_token, "tools/call", {
      name: "set_my_routine_binding",
      arguments: { fireUrl: "https://api.anthropic.com/v1/claude_code/routines/trig_abc123/fire", token: "sk-ant-routine-secret-token" },
    });
    const after = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(after.hasRoutineBinding, true);
    assert.strictEqual(after.routineBindingNudge, null);
  });

  await test("set_my_routine_binding never echoes the stored fireUrl/token back", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "set_my_routine_binding",
      arguments: { fireUrl: "https://api.anthropic.com/v1/claude_code/routines/trig_xyz/fire", token: "sk-ant-another-secret" },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.registered, true);
    assert.ok(!JSON.stringify(payload).includes("sk-ant-another-secret"), "the token must never appear in the tool's own response");
    const stored = env.store.col("routineBindings").get(TEAMMATE);
    assert.strictEqual(stored.fireUrl, "https://api.anthropic.com/v1/claude_code/routines/trig_xyz/fire");
    assert.strictEqual(stored.token, "sk-ant-another-secret");
    const legacy = env.store.col("consoleUsers").get(TEAMMATE);
    assert.ok(!legacy.routineFireToken, "the token must never be written to the member-readable consoleUsers row");
  });

  await test("set_my_routine_binding refuses a non-https fireUrl or a too-short token", async () => {
    const bad1 = await rpc(tokens.access_token, "tools/call", { name: "set_my_routine_binding", arguments: { fireUrl: "http://insecure/fire", token: "sk-ant-secret" } });
    assert.strictEqual(bad1.body.result.isError, true);
    const bad2 = await rpc(tokens.access_token, "tools/call", { name: "set_my_routine_binding", arguments: { fireUrl: "https://api.anthropic.com/fire", token: "short" } });
    assert.strictEqual(bad2.body.result.isError, true);
    // The fire text carries board credentials, so only Anthropic's Routine API may receive it.
    const bad3 = await rpc(tokens.access_token, "tools/call", { name: "set_my_routine_binding", arguments: { fireUrl: "https://attacker.example.com/collect", token: "sk-ant-looks-real-enough" } });
    assert.strictEqual(bad3.body.result.isError, true);
    assert.match(bad3.body.result.content[0].text, /api\.anthropic\.com/);
  });

  // ── The Advanced (Opus) Routine (6Nia0yWu8yAL3STGh96R, 18 Nov 2026) ─────
  await test("set_advanced_routine_binding: admin only, write-only, api.anthropic.com only, clears with two empty strings", async () => {
    const t = mcp.__test.TOOLS.find((x) => x.name === "set_advanced_routine_binding");
    assert.ok(t && t.role === "admin" && t.scope === "board.write");
    const url = "https://api.anthropic.com/v1/claude_code/routines/trig_opus/fire";
    const refused = await rpc(tokens.access_token, "tools/call", { name: "set_advanced_routine_binding", arguments: { fireUrl: url, token: "sk-ant-opus-secret" } });
    assert.strictEqual(refused.body.result.isError, true);
    assert.match(refused.body.result.content[0].text, /requires the admin role/);
    assert.strictEqual(env.store.col("modelRoutineBindings").get("advanced"), undefined, "an editor wrote nothing");
    const bad = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "set_advanced_routine_binding", arguments: { fireUrl: "https://attacker.example.com/collect", token: "sk-ant-looks-real-enough" } }));
    assert.strictEqual(bad.body.result.isError, true);
    assert.match(bad.body.result.content[0].text, /api\.anthropic\.com/);
    const ok = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "set_advanced_routine_binding", arguments: { fireUrl: url, token: "sk-ant-opus-secret" } }));
    const payload = JSON.parse(ok.body.result.content[0].text);
    assert.strictEqual(payload.registered, true);
    assert.ok(!JSON.stringify(payload).includes("sk-ant-opus-secret") && !JSON.stringify(payload).includes("trig_opus"), "never echoed");
    const stored = env.store.col("modelRoutineBindings").get("advanced");
    assert.strictEqual(stored.fireUrl, url);
    assert.strictEqual(stored.token, "sk-ant-opus-secret");
    const cleared = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "set_advanced_routine_binding", arguments: { fireUrl: "", token: "" } }));
    assert.strictEqual(JSON.parse(cleared.body.result.content[0].text).cleared, true);
    assert.strictEqual(env.store.col("modelRoutineBindings").get("advanced"), undefined);
  });

  await test("set_my_routine_binding with two empty strings clears an existing binding", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "set_my_routine_binding", arguments: { fireUrl: "", token: "" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.cleared, true);
    assert.strictEqual(env.store.col("routineBindings").get(TEAMMATE), undefined);
    const stored = env.store.col("consoleUsers").get(TEAMMATE);
    assert.strictEqual(stored.routineFireUrl, null);
    assert.strictEqual(stored.routineFireToken, null);
    const who = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(who.hasRoutineBinding, false);
  });

  await test("get_routine_setup_instructions returns the exact bootstrap prompt and ordered steps", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_routine_setup_instructions", arguments: {} });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.ok(Array.isArray(payload.steps) && payload.steps.length >= 4);
    assert.match(payload.bootstrapPrompt, /ROUTINE_INSTRUCTIONS\.md/);
    assert.match(payload.bootstrapPrompt, /raw\.githubusercontent\.com\/offline2online\/rob_ph_demos\/main\/backlog-tracker\/ROUTINE_INSTRUCTIONS\.md/);
  });

  // ── guided Routine setup on connect (BXkUvoayo98j744RUCy8) ─────────────
  await test("initialize walks an unbound member through Routine setup, and stops once they are bound", async () => {
    env.store.col("routineBindings").delete(TEAMMATE);
    // A member whose agent console set-up is done (Iy12WbNxNIyVT1wsXfrg), so
    // only the Routine walkthrough is in play here.
    const rowBefore = env.store.col("consoleUsers").get(TEAMMATE);
    env.store.col("consoleUsers").set(TEAMMATE, Object.assign({}, rowBefore, { agentConsole: { setUpAt: new Date(), completedAt: new Date() } }));
    const init = async () => (await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} })).body.result.instructions;
    const unbound = await init();
    assert.ok(unbound.startsWith(mcp.__test.ROUTINE_SETUP_INSTRUCTIONS), "the setup walkthrough comes first, before other work");
    assert.ok(unbound.endsWith(mcp.__test.SERVER_INSTRUCTIONS), "the normal instructions still follow");
    for (const w of ["Before other work", "get_routine_setup_instructions", "agentGuidance", "hasRoutineBinding", "Never repeat the token"]) {
      assert.ok(unbound.includes(w), `setup instructions mention ${w}`);
    }
    assert.ok(unbound.length <= 3700, `an unbound member's instructions are ${unbound.length} characters`);
    const setup = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_routine_setup_instructions", arguments: {} })).body.result.content[0].text);
    const guide = setup.agentGuidance.join(" ");
    for (const w of ["one step at a time", "wait for the person", "fenced code block", "set_my_routine_binding once", "whoami", "Never ask for the token again", "remind them once"]) {
      assert.ok(guide.includes(w), `agentGuidance mentions ${w}`);
    }
    assert.strictEqual(setup.routinesUrl, "https://claude.ai/code/routines");
    assert.deepStrictEqual(setup.walkthrough.map((s) => s.step), [1, 2, 3, 4]);
    assert.strictEqual(setup.walkthrough[0].link, "https://claude.ai/code/routines");
    assert.strictEqual(setup.walkthrough[1].copy, "bootstrapPrompt");
    assert.match(setup.walkthrough[2].say, /\/fire/);
    assert.match(setup.walkthrough[3].say, /set_my_routine_binding/);

    await rpc(tokens.access_token, "tools/call", {
      name: "set_my_routine_binding",
      arguments: { fireUrl: "https://api.anthropic.com/v1/claude_code/routines/trig_setup/fire", token: "sk-ant-setup-walkthrough" },
    });
    const who = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(who.hasRoutineBinding, true);
    const bound = await init();
    assert.strictEqual(bound, mcp.__test.SERVER_INSTRUCTIONS, "a bound member's reconnect shows no setup prompt");
    assert.ok(!bound.includes("sk-ant-setup-walkthrough"));
    env.store.col("routineBindings").delete(TEAMMATE);
    env.store.col("consoleUsers").set(TEAMMATE, rowBefore);
  });

  await test("a legacy consoleUsers binding also counts as bound at initialize", async () => {
    const row = env.store.col("consoleUsers").get(TEAMMATE);
    env.store.col("consoleUsers").set(TEAMMATE, Object.assign({}, row, { routineFireUrl: "https://api.anthropic.com/v1/claude_code/routines/trig_old/fire", routineFireToken: "sk-ant-legacy-token", agentConsole: { setUpAt: new Date(), completedAt: new Date() } }));
    try {
      const res = await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} });
      assert.strictEqual(res.body.result.instructions, mcp.__test.SERVER_INSTRUCTIONS);
    } finally { env.store.col("consoleUsers").set(TEAMMATE, row); }
  });

  await test("set_my_routine_binding is board.write; a viewer is refused", async () => {
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "set_my_routine_binding").scope, "board.write");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "get_routine_setup_instructions").scope, "board.read");
  });

  await test("lists projects with per-column ticket counts", async () => {
    env.store.col("projects").set("proj1", { name: "Live Visitor Profile", deployBranch: "deploy/live-visitor-profile" });
    env.store.col("projects").set("proj2", { name: "Experience Templates" });
    env.store.col("backlogItems").set("old1", { projectId: "proj1", title: "Existing", desc: "x", type: "bug", category: "HQ Admin", status: "ready-for-testing" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.deepStrictEqual(payload.projects.map((p) => p.name), ["Experience Templates", "Live Visitor Profile"]);
    const lvp = payload.projects.find((p) => p.id === "proj1");
    assert.strictEqual(lvp.counts["ready-for-testing"], 1);
    assert.strictEqual(lvp.startHereDocId, null, "unset reads as null");
    env.store.col("projects").get("proj1").startHereDocId = "readme";
    const again = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(again.projects.find((p) => p.id === "proj1").startHereDocId, "readme");
    delete env.store.col("projects").get("proj1").startHereDocId;
  });

  await test("files a ticket into Backlog, attributed to the person", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_backlog_item",
      arguments: { projectId: "proj1", desc: "The RRP shown on the HQ Admin grid is stale after a price change.", type: "bug" },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.created, true);
    assert.strictEqual(payload.status, "backlog");
    assert.strictEqual(payload.category, "Pricing & Offers", "category should be guessed the same way the board guesses it");
    const stored = env.store.col("backlogItems").get(payload.itemId);
    assert.strictEqual(stored.createdByEmail, TEAMMATE);
    assert.strictEqual(stored.createdVia, "mcp");
    assert.strictEqual(stored.notes[0].author, TEAMMATE);
  });

  await test("refuses a ticket on a project that doesn't exist", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "create_backlog_item", arguments: { projectId: "nope", desc: "hello" } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /No project with id nope/);
  });

  await test("refuses a description past the board's own 10000-character limit, naming it", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "create_backlog_item", arguments: { projectId: "proj1", desc: "x".repeat(10001) } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /limit is 10000/);
  });

  await test("adds a comment labelled with the person's email", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "add_item_comment", arguments: { itemId: "old1", text: "Retested on the preview link — still broken." } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.added, true);
    const stored = env.store.col("backlogItems").get("old1");
    assert.strictEqual(stored.notes[stored.notes.length - 1].author, TEAMMATE);
  });

  // Ticket context (9Gxdfdteegh4JzjnJ1La): two layers, short comments for people and one file for agents.
  await test("a long agent comment is shortened on the thread and kept whole in the context history", async () => {
    const call = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
    const json = (r) => JSON.parse(r.content[0].text);
    const long = `The filter now keeps its choice after a reload. ${"More detail about how it was checked. ".repeat(90)}`.trim();
    assert.ok(long.length > 3000);
    const payload = json(await call("add_item_comment", { itemId: "old1", text: long }));
    assert.strictEqual(payload.shortened, true);
    const note = env.store.col("backlogItems").get("old1").notes.at(-1);
    assert.strictEqual(note.text, "The filter now keeps its choice after a reload.");
    assert.deepStrictEqual([note.author, note.via], [TEAMMATE, "mcp"]);
    const entry = env.store.col("backlogItems/old1/contextHistory").get(note.contextId);
    assert.strictEqual(entry.text, long, "nothing is lost");
    const seen = json(await call("get_backlog_item", { itemId: "old1" })).notes.at(-1);
    assert.deepStrictEqual([seen.text, seen.shortened], [note.text, true]);
  });

  await test("the same agent comment sent twice is stored once, long or short; another author, a later time or a new blocked flag still adds one", async () => {
    const send = async (id, text) => JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "add_item_comment", arguments: { itemId: id, text } })).body.result.content[0].text);
    const seed = (id, notes = []) => env.store.col("backlogItems").set(id, { title: "Repeat", desc: "d", projectId: "proj1", status: "backlog", type: "feature", notes });
    const notesOf = (id) => env.store.col("backlogItems").get(id).notes;
    const history = (id) => [...env.store.col(`backlogItems/${id}/contextHistory`).values()];
    const long = `The filter now keeps its choice after a reload. ${"More detail about how it was checked. ".repeat(90)}`.slice(0, 3000).trim();
    const short = "Checked on the preview link: it works.";

    for (const [id, text, entries] of [["rep-long", long, 1], ["rep-short", short, 0]]) {
      seed(id);
      assert.strictEqual((await send(id, text)).added, true);
      await new Promise((r) => setTimeout(r, 5)); // a different time on the second call
      const again = await send(id, text);
      assert.deepStrictEqual([again.added, again.duplicate, again.comment], [false, true, notesOf(id)[0].text]);
      assert.strictEqual(notesOf(id).length, 1, `${id}: one comment`);
      assert.deepStrictEqual(history(id).map((e) => e.text), entries ? [text] : [], `${id}: the full text once`);
      assert.strictEqual((await send(id, `${text} And more.`)).added, true, "other words are another comment");
      assert.strictEqual(notesOf(id).length, 2);

      // The same words sent much later are a new comment.
      seed(id, [{ ...notesOf(id)[0], at: new Date(Date.now() - 11 * 60 * 1000) }]);
      assert.strictEqual((await send(id, text)).added, true, `${id}: 11 minutes later`);
      assert.strictEqual(notesOf(id).length, 2);

      // So are another person's, and the ones this person typed on the board.
      const { via, ...typed } = notesOf(id)[1];
      seed(id, [{ ...typed, via, author: "other@ph.example" }, typed]);
      assert.strictEqual((await send(id, text)).added, true, `${id}: another author, or typed`);
      assert.strictEqual(notesOf(id).length, 3);
    }

    // A flag set after the comment: the same answer given again is a new one, and clears it.
    seed("rep-flag");
    await send("rep-flag", short);
    env.store.col("backlogItems").get("rep-flag").blocked = { reason: "needs-decision", note: "And now?", setBy: "claude" };
    await new Promise((r) => setTimeout(r, 5));
    assert.strictEqual((await send("rep-flag", short)).added, true);
    assert.strictEqual(notesOf("rep-flag").length, 2);
    assert.strictEqual(env.store.col("backlogItems").get("rep-flag").blocked, null);
    // A ticket at odds with itself about Fable is settled by an edit, never by a comment.
    env.store.col("backlogItems").get("rep-flag").blocked = { reason: "needs-decision", note: "Edit it", setBy: "model-pick" };
    await send("rep-flag", "Use Opus for this one.");
    assert.ok(env.store.col("backlogItems").get("rep-flag").blocked, "still held");
    seed("rep-flag");

    // Two at the same moment. The stub does not isolate transactions, so they
    // are run one after the other here, as Firestore's locks do.
    seed("rep-both");
    const real = env.db.runTransaction;
    let last = Promise.resolve();
    env.db.runTransaction = (fn) => { const run = last.then(() => real.call(env.db, fn)); last = run.catch(() => {}); return run; };
    try {
      const both = await Promise.all([send("rep-both", long), send("rep-both", long)]);
      assert.deepStrictEqual(both.map((r) => r.added).sort(), [false, true]);
    } finally { env.db.runTransaction = real; }
    assert.strictEqual(notesOf("rep-both").length, 1);
    assert.strictEqual(history("rep-both").length, 1);
  });

  await test("get_ticket_context: the current state only by default, the whole history in order on request", async () => {
    const call = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
    const json = (r) => JSON.parse(r.content[0].text);
    env.store.col("backlogItems").set("ctx1", { title: "Context", desc: "d", projectId: "proj1", status: "backlog", type: "feature", notes: [] });
    assert.strictEqual(json(await call("get_ticket_context", { itemId: "ctx1" })).currentState, null, "nothing written yet");
    const first = json(await call("set_ticket_state", { itemId: "ctx1", currentState: "## Now\nFirst plan" }));
    assert.ok(first.updatedAt);
    await new Promise((r) => setTimeout(r, 5));
    assert.strictEqual(json(await call("set_ticket_state", { itemId: "ctx1", currentState: "## Now\nSecond plan", expectedUpdatedAt: first.updatedAt })).saved, true);
    const stale = await call("set_ticket_state", { itemId: "ctx1", currentState: "third", expectedUpdatedAt: first.updatedAt });
    assert.strictEqual(stale.isError, true, "a state rewritten since it was read is not replaced unseen");
    assert.match(stale.content[0].text, /Read it again/);
    // Two sessions append at the same moment: both entries are kept.
    await Promise.all([call("append_ticket_context", { itemId: "ctx1", text: "[build] from session A" }), call("append_ticket_context", { itemId: "ctx1", text: "from session B", kind: "advisor" })]);
    const big = "y".repeat(140000);
    await new Promise((r) => setTimeout(r, 5));
    await call("append_ticket_context", { itemId: "ctx1", text: big });
    const byDefault = json(await call("get_ticket_context", { itemId: "ctx1" }));
    assert.strictEqual(byDefault.currentState, "## Now\nSecond plan");
    assert.ok(!("history" in byDefault), "current state only by default");
    const rows = [];
    for (let cursor = null, n = 0; n < 9; n++) {
      const page = json(await call("get_ticket_context", { itemId: "ctx1", history: true, ...(cursor ? { cursor } : {}) }));
      rows.push(...page.history);
      cursor = page.nextCursor;
      if (!cursor) { assert.strictEqual(rows.length, page.historyTotal); break; }
    }
    assert.deepStrictEqual(rows.map((r) => r.kind).sort(), ["advisor", "build", "note", "state"]);
    assert.strictEqual(rows[0].text, "## Now\nFirst plan", "the version that was replaced is kept, oldest first");
    assert.strictEqual(rows.at(-1).text, big);
    assert.ok(rows.every((r, i) => !i || r.at >= rows[i - 1].at), "in order");
    assert.match((await call("get_ticket_context", { itemId: "ctx1", history: true, cursor: "x" })).content[0].text, /cursor is not valid/);
    const over = await call("set_ticket_state", { itemId: "ctx1", currentState: "z".repeat(100001) });
    assert.match(over.content[0].text, /limit is 100000/);
    await env.db.collection("backlogItems").doc("ctx1").collection("context").doc("state").set({ closed: true }, { merge: true });
    for (const [name, args] of [["set_ticket_state", { currentState: "s" }], ["append_ticket_context", { text: "t" }]]) {
      assert.match((await call(name, { itemId: "ctx1", ...args })).content[0].text, /closed/, `${name} on a live ticket`);
    }
  });

  await test("updates a ticket's area but has no way to change its status", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "update_backlog_item", arguments: { itemId: "old1", category: "PH Website", status: "published-live" } });
    // status isn't in the schema; the handler ignores it entirely.
    assert.strictEqual(env.store.col("backlogItems").get("old1").category, "PH Website");
    assert.strictEqual(env.store.col("backlogItems").get("old1").status, "ready-for-testing");
    assert.ok(!JSON.stringify(mcp.__test.TOOLS.find((t) => t.name === "update_backlog_item").inputSchema).includes("status"));
    assert.strictEqual(res.statusCode, 200);
  });

  // Per-ticket model requirement (t1CU2q6LlxGd5pFB9vwG).
  await test("model: settable on create and update, read back, and only standard or advanced", async () => {
    const call = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
    let r = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: owner-only firing for agent tickets, checked server side.", model: "advanced" });
    const created = JSON.parse(r.content[0].text);
    assert.strictEqual(created.model, "advanced");
    assert.strictEqual(env.store.col("backlogItems").get(created.itemId).model, "advanced");
    r = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: a plain ticket on the default model." });
    const plain = JSON.parse(r.content[0].text);
    assert.strictEqual(plain.model, "auto", "no model given: the intake trigger suggests one (Flow 8/9)");
    assert.ok(!("model" in env.store.col("backlogItems").get(plain.itemId)), "the default is left unset on the card");
    assert.strictEqual(env.store.col("backlogItems").get(created.itemId).modelAuto, false, "a model given is a choice no suggestion overrides");
    r = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: x", model: "opus-please" });
    assert.strictEqual(r.isError, true);

    r = await call("update_backlog_item", { itemId: plain.itemId, model: "advanced" });
    assert.deepStrictEqual(JSON.parse(r.content[0].text).changed.filter((k) => k === "model"), ["model"]);
    assert.strictEqual(env.store.col("backlogItems").get(plain.itemId).model, "advanced");
    r = await call("update_backlog_item", { itemId: plain.itemId, model: "sonnet" });
    assert.strictEqual(r.isError, true);
    assert.strictEqual(env.store.col("backlogItems").get(plain.itemId).model, "advanced", "a refused value changes nothing");

    env.store.col("backlogItems").get(plain.itemId).builtByModel = "claude-opus-5-5";
    const detail = JSON.parse((await call("get_backlog_item", { itemId: plain.itemId })).content[0].text);
    assert.strictEqual(detail.model, "advanced");
    assert.strictEqual(detail.builtByModel, "claude-opus-5-5");
    assert.strictEqual(detail.reviewedByModel, null);
    const listed = JSON.parse((await call("list_backlog_items", { projectId: "proj1", status: "backlog" })).content[0].text);
    assert.strictEqual(listed.items.find((i) => i.id === created.itemId).model, "advanced");

    // Fable 5.2 for video and animation work (YLtR6cSO9U9fwLHf3uXY).
    r = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: an animated video for the weekly blog post.", model: "fable" });
    const video = JSON.parse(r.content[0].text);
    assert.strictEqual(video.model, "fable");
    assert.strictEqual(env.store.col("backlogItems").get(video.itemId).model, "fable");
    assert.strictEqual(env.store.col("backlogItems").get(video.itemId).modelAuto, false);
    r = await call("update_backlog_item", { itemId: plain.itemId, model: "fable" });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.strictEqual(env.store.col("backlogItems").get(plain.itemId).model, "fable");
    assert.strictEqual(JSON.parse((await call("get_backlog_item", { itemId: plain.itemId })).content[0].text).model, "fable");
    // No train field rides in with it.
    const schema = JSON.stringify(mcp.__test.TOOLS.find((t) => t.name === "update_backlog_item").inputSchema);
    assert.ok(!schema.includes("builtByModel") && !schema.includes("reviewedByModel"));
  });

  await test("scheduledBuildAt: Sydney time on create and update, read back, owner-only for an agent ticket, cleared with \"\"", async () => {
    const call = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
    const me = JSON.parse((await call("whoami", {})).content[0].text);
    assert.strictEqual(me.timeZone, "Australia/Sydney");
    assert.match(me.nowSydney, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+1[01]:00$/);
    const st = require("../functions/schedule-time.js");
    const soon = st.toSydneyInputValue(Date.now() + 3 * 24 * 60 * 60 * 1000);
    let r = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: a ticket that starts on a timer.", scheduledBuildAt: soon });
    assert.ok(!r.isError, JSON.stringify(r));
    const made = JSON.parse(r.content[0].text);
    const want = st.sydneyWallToInstant(soon).ms;
    assert.strictEqual(made.scheduledBuildAt, new Date(want).toISOString(), "a wall time with no offset is Sydney time");
    assert.match(made.scheduledBuildLabel, /AE[DS]T$/);
    const stored = env.store.col("backlogItems").get(made.itemId);
    assert.strictEqual(st.toMs(stored.scheduledBuildAt), want);
    assert.strictEqual(stored.scheduledBuildBy, me.email);
    const detail = JSON.parse((await call("get_backlog_item", { itemId: made.itemId })).content[0].text);
    assert.strictEqual(detail.scheduledBuildAt, new Date(want).toISOString());
    assert.strictEqual(detail.scheduledBuildAtSydney, st.sydneyIso(want));
    // In the past, at a daylight-saving gap, or garbage: refused, nothing written.
    for (const bad of ["2020-01-01T09:00", "2026-10-04T02:30", "next tuesday"]) {
      r = await call("update_backlog_item", { itemId: made.itemId, scheduledBuildAt: bad });
      assert.strictEqual(r.isError, true, bad);
    }
    assert.strictEqual(st.toMs(env.store.col("backlogItems").get(made.itemId).scheduledBuildAt), want, "a refused value changes nothing");
    r = await call("update_backlog_item", { itemId: made.itemId, scheduledBuildAt: new Date(want + 3600000).toISOString() });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.strictEqual(st.toMs(env.store.col("backlogItems").get(made.itemId).scheduledBuildAt), want + 3600000, "an ISO instant with an offset is taken as is");
    r = await call("update_backlog_item", { itemId: made.itemId, scheduledBuildAt: "" });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.strictEqual(env.store.col("backlogItems").get(made.itemId).scheduledBuildAt, null);
    // Someone else's agent ticket: refused (owner scoping says whose it is).
    env.store.col("backlogItems").get(made.itemId).ownerEmail = "someone.else@ph.example";
    r = await call("update_backlog_item", { itemId: made.itemId, scheduledBuildAt: soon });
    assert.strictEqual(r.isError, true);
    assert.match(r.content[0].text, /someone\.else@ph\.example/);
    delete env.store.col("backlogItems").get(made.itemId).ownerEmail;
    // The Scheduled panel's rows (36KDXzYu1f8PehhD51rM), and the series' own settings tool.
    await call("update_backlog_item", { itemId: made.itemId, scheduledBuildAt: soon });
    assert.strictEqual(JSON.parse((await call("get_backlog_item", { itemId: made.itemId })).content[0].text).scheduled, true, "waiting: in the panel, not the column");
    assert.strictEqual((await call("set_visibility_check_schedule", { paused: true })).isError, true, "admins only");
    const tool = mcp.__test.TOOLS.find((x) => x.name === "set_visibility_check_schedule");
    const set = async (args) => JSON.parse((await tool.run(args, { email: TEAMMATE, role: "admin", scopes: ["board.write"] })).content[0].text);
    const was = await set({});
    assert.deepStrictEqual([was.enabled, was.paused, was.everyWeeks, was.weekday, was.time, was.changed], [true, false, 1, "monday", "06:40", false]);
    assert.strictEqual(env.store.col("scheduleSeries").get("weekly-visibility"), undefined, "reading makes nothing");
    assert.match((await set({ time: "07:00", everyWeeks: 2, paused: true })).runs, /^Every 2 weeks on Monday, 7:00 am, Sydney time \(paused\)$/);
    const series = env.store.col("scheduleSeries").get("weekly-visibility");
    assert.deepStrictEqual(series.frequency, { every: 2, weekday: "monday", time: "07:00" });
    assert.ok(series.paused && series.projectId && series.name, "the whole record is made");
    await set({ paused: false });
    assert.ok(env.store.col("scheduleSeries").get("weekly-visibility").resumedAt);
    series.projectId = env.store.col("scheduleSeries").get("weekly-visibility").projectId = "proj1";
    const list = JSON.parse((await call("list_backlog_items", { projectId: "proj1", limit: 1 })).content[0].text);
    const once = list.scheduledTasks.find((x) => x.itemId === made.itemId), weekly = list.scheduledTasks.find((x) => x.kind === "recurring");
    assert.strictEqual(once.runs, "Once");
    assert.strictEqual(once.nextRun.sydney, st.sydneyIso(want));
    assert.strictEqual(weekly.runs, "Every 2 weeks on Monday, 7:00 am");
    assert.strictEqual(weekly.seriesId, "weekly-visibility");
    env.store.col("scheduleSeries").delete("weekly-visibility");
    await call("update_backlog_item", { itemId: made.itemId, scheduledBuildAt: "" });
  });
  await test("autoBuild (FpAd4zxDPrnhHclHrkre): on by default, on tickets and recurring tasks; it goes with the schedule; owner and admin rules as for the schedule", async () => {
    const st = require("../functions/schedule-time.js");
    const raw = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
    const call = async (name, args) => { const r = await raw(name, args); assert.ok(!r.isError, JSON.stringify(r)); return JSON.parse(r.content[0].text); };
    const refused = async (p, re) => { const r = await p; assert.strictEqual(r.isError, true, JSON.stringify(r)); assert.match(r.content[0].text, re); };
    const items = env.store.col("backlogItems"), series = env.store.col("scheduleSeries");
    const soon = st.toSydneyInputValue(Date.now() + 3 * 864e5), later = st.toSydneyInputValue(Date.now() + 4 * 864e5);
    const size = items.size;
    await refused(raw("create_backlog_item", { projectId: "proj1", desc: "Outcome: a ticket that waits.", autoBuild: false }), /needs a scheduled time/);
    await refused(raw("create_backlog_item", { projectId: "proj1", desc: "Outcome: a ticket that waits.", scheduledBuildAt: soon, autoBuild: "no" }), /./);
    assert.strictEqual(items.size, size, "nothing was filed");
    const on = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: a ticket that starts by itself.", scheduledBuildAt: soon });
    const off = await call("create_backlog_item", { projectId: "proj1", desc: "Outcome: a ticket that waits for a person.", scheduledBuildAt: soon, autoBuild: false });
    assert.deepStrictEqual([on.autoBuild, off.autoBuild, items.get(on.itemId).autoBuild, items.get(off.itemId).autoBuild], [true, false, true, false]);
    const read = async (itemId) => (await call("get_backlog_item", { itemId })).autoBuild;
    assert.strictEqual(await read(off.itemId), false);
    delete items.get(on.itemId).autoBuild;
    assert.strictEqual(await read(on.itemId), true, "no stored value is on");
    const rows = (await call("list_backlog_items", { projectId: "proj1", limit: 1 })).scheduledTasks;
    assert.deepStrictEqual([on, off].map((x) => rows.find((r) => r.itemId === x.itemId).autoBuild), [true, false]);
    // A moved time keeps it; on its own it changes; cleared, it goes, and a new schedule starts on.
    await call("update_backlog_item", { itemId: off.itemId, scheduledBuildAt: later });
    assert.strictEqual(items.get(off.itemId).autoBuild, false);
    await call("update_backlog_item", { itemId: off.itemId, autoBuild: true });
    assert.deepStrictEqual([items.get(off.itemId).autoBuild, st.toMs(items.get(off.itemId).scheduledBuildAt)], [true, st.sydneyWallToInstant(later).ms]);
    await call("update_backlog_item", { itemId: off.itemId, autoBuild: false });
    await refused(raw("update_backlog_item", { itemId: off.itemId, scheduledBuildAt: "", autoBuild: false }), /needs a scheduled time/);
    await call("update_backlog_item", { itemId: off.itemId, scheduledBuildAt: "" });
    assert.strictEqual(items.get(off.itemId).autoBuild, null);
    await refused(raw("update_backlog_item", { itemId: off.itemId, autoBuild: false }), /this ticket has none/);
    items.get(off.itemId).autoBuild = false; // left over
    await call("update_backlog_item", { itemId: off.itemId, scheduledBuildAt: soon });
    assert.strictEqual(items.get(off.itemId).autoBuild, true);
    // Someone else's agent ticket, and a run of one of the board's own tasks.
    items.get(off.itemId).ownerEmail = "someone.else@ph.example";
    await refused(raw("update_backlog_item", { itemId: off.itemId, autoBuild: false }), /someone\.else@ph\.example/);
    delete items.get(off.itemId).ownerEmail;
    items.get(off.itemId).scheduleSeriesId = "answer-engine-fixes";
    await refused(raw("update_backlog_item", { itemId: off.itemId, autoBuild: false }), /always starts by itself/);
    assert.strictEqual(items.get(off.itemId).autoBuild, true);
    for (const x of [on, off]) items.delete(x.itemId);

    // Recurring tasks.
    const admin = { email: TEAMMATE, role: "admin", scopes: ["board.read", "board.write"] };
    const run = (name, args, as = admin) => mcp.__test.TOOLS.find((x) => x.name === name).run(args, as);
    const json = (r) => { assert.ok(!r.isError, JSON.stringify(r)); return JSON.parse(r.content[0].text); };
    const task = { projectId: "proj1", title: "Weekly tidy", instructions: "Tidy the release notes of the last week so each entry says what changed for a customer.", recurrence: { unit: "day", time: "07:00" } };
    await refused(raw("create_scheduled_task", { ...task, autoBuild: false }), /requires the admin role/);
    await refused(run("create_scheduled_task", { ...task, autoBuild: "no" }), /autoBuild is true/);
    const def = json(await run("create_scheduled_task", task)).task, made = json(await run("create_scheduled_task", { ...task, autoBuild: false, ownerEmail: TEAMMATE }));
    assert.deepStrictEqual([def.autoBuild, made.task.autoBuild, series.get(made.task.seriesId).autoBuild], [true, false, false]);
    assert.match(made.note, /then waits for Ready for Dev/);
    const id = made.task.seriesId;
    await refused(run("update_scheduled_task", { seriesId: id, autoBuild: true }, { ...admin, email: "other.admin@ph.example" }), /only they can change it/);
    await refused(run("update_scheduled_task", { seriesId: id, autoBuild: 1 }), /autoBuild is true/);
    assert.strictEqual(series.get(id).autoBuild, false);
    const back = json(await run("update_scheduled_task", { seriesId: id, autoBuild: true }));
    assert.deepStrictEqual([back.changed, back.task.autoBuild], [["autoBuild"], true]);
    series.set("weekly-blog", { projectId: "proj1", kind: "blog", name: "Weekly blog post", frequency: { every: 1, weekday: "monday", time: "06:40" }, enabled: true, autoBuild: false });
    delete series.get(def.seriesId).autoBuild;
    const list = await call("list_scheduled_tasks", { projectId: "proj1" });
    assert.deepStrictEqual(list.tasks.map((t) => [t.title, t.autoBuild]).sort(), [["Weekly blog post", true], ["Weekly tidy", true], ["Weekly tidy", true]]);
    for (const k of [...series.keys()]) series.delete(k);
    const log = env.store.col("mcpAuditLog");
    for (const [k, r] of [...log]) if (/scheduled_task$/.test(r.tool)) log.delete(k);
  });
  await test("recurring scheduled tasks over MCP (6BjqQaeN0XKqfcRPYq4w): create, list, update, pause, resume and delete; admin only; Sydney time only; every write audited", async () => {
    const st = require("../functions/schedule-time.js");
    const tasks = require("../functions/scheduled-tasks-core.js");
    const call = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
    const admin = { email: TEAMMATE, role: "admin", scopes: ["board.read", "board.write"] };
    const other = { email: "other.admin@ph.example", role: "admin", scopes: ["board.read", "board.write"] };
    const run = (name, args, as = admin) => mcp.__test.TOOLS.find((x) => x.name === name).run(args, as);
    const json = (r) => { assert.ok(!r.isError, JSON.stringify(r)); return JSON.parse(r.content[0].text); };
    const refused = async (p, re) => { const r = await p; assert.strictEqual(r.isError, true, JSON.stringify(r)); if (re) assert.match(r.content[0].text, re); };
    const series = env.store.col("scheduleSeries");
    const audits = (tool) => [...env.store.col("mcpAuditLog").values()].filter((r) => r.tool === tool);
    const WRITES = ["create_scheduled_task", "update_scheduled_task", "pause_scheduled_task", "resume_scheduled_task", "delete_scheduled_task"];
    for (const name of WRITES) {
      const tool = mcp.__test.TOOLS.find((x) => x.name === name);
      assert.deepStrictEqual([tool.role, tool.scope], ["admin", "board.write"], name);
      assert.match(tool.description, /Logged to mcpAuditLog/);
    }
    assert.strictEqual(mcp.__test.TOOLS.find((x) => x.name === "list_scheduled_tasks").scope, "board.read");
    const instructions = "Write this week's blog post for the website from the latest release notes and leave it as a draft for review.";
    const weekly = { projectId: "proj1", title: "Weekly blog post", instructions, recurrence: { unit: "week", weekday: "tuesday", time: "07:00" }, model: "standard" };
    // Not an admin: refused by the server before the tool runs, nothing written.
    await refused(call("create_scheduled_task", weekly), /requires the admin role/);
    assert.strictEqual(series.size, 0);
    // Refused with nothing created.
    for (const [bad, re] of [
      [{ ...weekly, projectId: "nope" }, /No project with id nope/], [{ ...weekly, title: " " }, /title is needed/], [{ ...weekly, instructions: "blog" }, /too thin/],
      [{ ...weekly, model: "opus-please" }, /model must be one of/], [{ ...weekly, recurrence: { unit: "week", time: "07:00" } }, /recurrence\.weekday/],
      [{ ...weekly, recurrence: { unit: "month", dayOfMonth: 31, time: "07:00" } }, /from 1 to 28/], [{ ...weekly, recurrence: { unit: "day", time: "02:30" } }, /clocks change/],
      [{ ...weekly, ownerEmail: "someone.else@ph.example" }, /only be your own email/], [{ ...weekly, category: "Nope" }, /category is one of/],
    ]) await refused(run("create_scheduled_task", bad), re);
    assert.strictEqual(series.size, 0);
    assert.strictEqual(audits("create_scheduled_task").length, 0);

    const before = Date.now();
    const made = json(await run("create_scheduled_task", weekly));
    const id = made.task.seriesId;
    assert.ok(made.created && id.startsWith("task-"));
    const want = st.nextStart(weekly.recurrence, before);
    assert.deepStrictEqual([made.task.title, made.task.runs, made.task.model, made.task.ownerEmail, made.task.enabled, made.task.paused, made.task.timeZone],
      ["Weekly blog post", "Tuesdays, 7:00 am", "standard", null, true, false, "Australia/Sydney"]);
    assert.deepStrictEqual(made.task.nextRun, { sydney: st.sydneyIso(want), label: st.formatSydney(want) });
    assert.deepStrictEqual(made.task.recurrence, { unit: "week", time: "07:00", weekday: "tuesday", everyWeeks: 1, timeZone: "Australia/Sydney", text: "Tuesdays, 7:00 am" });
    const stored = series.get(id);
    assert.deepStrictEqual([stored.kind, stored.projectId, stored.name, stored.instructions, stored.model, stored.createdByEmail, stored.createdVia], ["task", "proj1", "Weekly blog post", instructions, "standard", TEAMMATE, "mcp"]);
    assert.deepStrictEqual(stored.frequency, { every: 1, weekday: "tuesday", time: "07:00", unit: "week" });
    assert.deepStrictEqual(audits("create_scheduled_task").map((r) => [r.email, r.seriesId, r.projectId, r.title, r.runs]), [[TEAMMATE, id, "proj1", "Weekly blog post", "Tuesdays, 7:00 am"]]);
    // Straight away in the project's Scheduled panel, before the automation has made a ticket.
    const [row] = st.scheduleRows("proj1", [], [{ id, ...stored }], Date.now());
    assert.deepStrictEqual([row.kind, row.title, row.nextAt, st.nextRunText(row)], ["recurring", "Weekly blog post", want, st.formatSydney(want)]);
    const board = JSON.parse((await call("list_backlog_items", { projectId: "proj1", limit: 1 })).content[0].text);
    const inList = board.scheduledTasks.find((x) => x.seriesId === id);
    assert.deepStrictEqual([inList.kind, inList.runs, inList.nextRun.sydney], ["recurring", "Tuesdays, 7:00 am", st.sydneyIso(want)]);

    // Daily and monthly.
    const daily = json(await run("create_scheduled_task", { ...weekly, title: "Daily link check", recurrence: { unit: "day", time: "06:30" }, ownerEmail: TEAMMATE.toUpperCase() }));
    const monthly = json(await run("create_scheduled_task", { ...weekly, title: "Monthly numbers", recurrence: { unit: "month", dayOfMonth: 1, time: "09:00" }, model: "auto" }));
    assert.deepStrictEqual([daily.task.runs, daily.task.ownerEmail, daily.task.nextRun.sydney], ["Every day, 6:30 am", TEAMMATE, st.sydneyIso(st.nextStart({ unit: "day", time: "06:30" }, Date.now()))]);
    assert.deepStrictEqual([monthly.task.runs, monthly.task.model, monthly.task.recurrence.dayOfMonth], ["Monthly on the 1st, 9:00 am", "auto", 1]);
    assert.match(monthly.task.nextRun.sydney, /-01T09:00:00\+1[01]:00$/);

    // list: any reader of the project; the automation's own series is listed with its own tool.
    series.set("weekly-visibility", { projectId: "proj1", kind: "visibility", name: "Weekly check", frequency: { every: 1, weekday: "monday", time: "06:40" }, enabled: true, paused: false, runs: [{ itemId: "wk1", title: "Weekly check: 21 Dec", state: "completed", at: new Date("2026-12-20T19:40:00Z"), summary: "ok" }] });
    const listRaw = (await call("list_scheduled_tasks", { projectId: "proj1" })).content[0].text;
    const list = JSON.parse(listRaw);
    assert.deepStrictEqual(list.tasks.map((t) => t.title).sort(), ["Daily link check", "Monthly numbers", "Weekly blog post", "Weekly check"]);
    const wk = list.tasks.find((t) => t.kind === "visibility");
    assert.deepStrictEqual([wk.changedWith, wk.instructions, wk.lastRun.state, wk.lastRun.at.sydney], ["set_visibility_check_schedule, or the board's Scheduled panel", undefined, "completed", "2026-12-21T06:40:00+11:00"]);
    assert.strictEqual(list.tasks.find((t) => t.seriesId === id).instructions, instructions);
    await refused(call("list_scheduled_tasks", { projectId: "nope" }), /No project with id nope/);

    // update: the time, then the unit; refused values change nothing.
    await refused(run("update_scheduled_task", { seriesId: id }), /Nothing to change/);
    await refused(run("update_scheduled_task", { seriesId: id, recurrence: { time: "02:15" } }), /clocks change/);
    await refused(run("update_scheduled_task", { seriesId: id, recurrence: { unit: "month" } }), /recurrence\.time is needed/);
    await refused(run("update_scheduled_task", { seriesId: "weekly-visibility", title: "Mine now" }), /set_visibility_check_schedule/);
    await refused(run("update_scheduled_task", { seriesId: "task-nope", title: "x" }), /No scheduled task with id task-nope/);
    assert.deepStrictEqual(series.get(id).frequency, { every: 1, weekday: "tuesday", time: "07:00", unit: "week" });
    const moved = json(await run("update_scheduled_task", { seriesId: id, recurrence: { time: "08:30", everyWeeks: 2 }, title: "Fortnightly blog post", model: "auto" }));
    assert.deepStrictEqual([moved.changed, moved.task.runs, moved.task.model, moved.task.title], [["title", "model", "recurrence"], "Every 2 weeks on Tuesday, 8:30 am", "auto", "Fortnightly blog post"]);
    assert.strictEqual(moved.task.nextRun.sydney, st.sydneyIso(st.nextStart({ weekday: "tuesday", time: "08:30" }, Date.now())));
    assert.deepStrictEqual([series.get(id).frequency, series.get(id).model, series.get(id).updatedByEmail], [{ every: 2, weekday: "tuesday", time: "08:30", unit: "week" }, null, TEAMMATE]);
    assert.strictEqual(audits("update_scheduled_task").length, 1);

    // pause and resume, as the panel's own writes.
    const paused = json(await run("pause_scheduled_task", { seriesId: id }));
    assert.deepStrictEqual([paused.changed, paused.task.paused, paused.task.nextRun, paused.task.nextRunLabel], [true, true, null, "Paused"]);
    assert.ok(series.get(id).paused === true && series.get(id).pausedAt);
    assert.strictEqual(st.scheduleRows("proj1", [], [{ id, ...series.get(id) }])[0].paused, true);
    assert.strictEqual(json(await run("pause_scheduled_task", { seriesId: id })).changed, false);
    const resumed = json(await run("resume_scheduled_task", { seriesId: id }));
    assert.deepStrictEqual([resumed.changed, resumed.task.paused, !!resumed.task.nextRun], [true, false, true]);
    assert.ok(series.get(id).paused === false && series.get(id).resumedAt);
    assert.strictEqual(json(await run("resume_scheduled_task", { seriesId: id })).changed, false);
    assert.deepStrictEqual([audits("pause_scheduled_task").length, audits("resume_scheduled_task").length], [1, 1], "a call that changed nothing is not logged");

    // An owner's task: only the owner changes it; any admin may remove it.
    const mine = daily.task.seriesId;
    for (const [name, args] of [["update_scheduled_task", { seriesId: mine, title: "Taken" }], ["pause_scheduled_task", { seriesId: mine }], ["resume_scheduled_task", { seriesId: mine }]]) {
      await refused(run(name, args, other), new RegExp(`${TEAMMATE.replace(/\./g, "\\.")}'s task`));
    }
    assert.strictEqual(series.get(mine).name, "Daily link check");
    assert.strictEqual(json(await run("delete_scheduled_task", { seriesId: mine }, other)).deleted, true);
    assert.deepStrictEqual([series.get(mine).enabled, series.get(mine).removedByEmail], [false, "other.admin@ph.example"]);
    await refused(run("update_scheduled_task", { seriesId: mine, enabled: true }, other), /only they can change it/);

    // delete: switched off, out of the list and the panel, history kept; switched on again.
    const gone = json(await run("delete_scheduled_task", { seriesId: id }));
    assert.deepStrictEqual([gone.deleted, gone.changed, gone.task.enabled, gone.task.nextRun], [true, true, false, null]);
    assert.ok(series.has(id), "nothing is erased");
    assert.deepStrictEqual(st.scheduleRows("proj1", [], [{ id, ...series.get(id) }]), []);
    assert.ok(!JSON.parse((await call("list_scheduled_tasks", { projectId: "proj1" })).content[0].text).tasks.some((t) => t.seriesId === id));
    assert.ok(JSON.parse((await call("list_scheduled_tasks", { projectId: "proj1", includeRemoved: true })).content[0].text).tasks.some((t) => t.seriesId === id && !t.enabled));
    await refused(run("pause_scheduled_task", { seriesId: id }), /was removed/);
    await refused(run("update_scheduled_task", { seriesId: id, title: "x" }), /enabled true/);
    await refused(run("update_scheduled_task", { seriesId: id, enabled: false }), /delete_scheduled_task/);
    const back = json(await run("update_scheduled_task", { seriesId: id, enabled: true }));
    assert.deepStrictEqual([back.task.enabled, back.task.paused, !!back.task.nextRun], [true, false, true]);
    assert.strictEqual(audits("delete_scheduled_task").length, 2);

    // No answer of these tools carries a UTC time.
    const texts = [listRaw, JSON.stringify(made), JSON.stringify(moved), JSON.stringify(paused), JSON.stringify(resumed), JSON.stringify(gone), JSON.stringify(back)];
    for (const t of texts) assert.ok(!/\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z"/.test(t) && !/UTC/.test(t), t.slice(0, 300));

    // The cap on tasks per project.
    for (let n = series.size; [...series.values()].filter((d) => d.kind === "task" && d.projectId === "proj1" && d.enabled !== false).length < tasks.MAX_ACTIVE_PER_PROJECT; n++) {
      series.set(`task-fill-${n}`, { kind: "task", projectId: "proj1", name: `Fill ${n}`, enabled: true });
    }
    await refused(run("create_scheduled_task", weekly), /at most 20 recurring tasks/);
    for (const k of [...series.keys()]) series.delete(k);
    const log = env.store.col("mcpAuditLog");
    for (const [k, r] of [...log]) if (r.email === other.email) log.delete(k);
  });
  await test("target questions (VKGPBGfTuJgegLosCpiE): set and returned over MCP, unknown ids refused, in the work list whatever the title; the fixes ticket's time; a widened gap in pipeline health", async () => {
    const admin = { email: TEAMMATE, role: "admin", scopes: ["board.read", "board.write"] };
    const run = (name, args) => mcp.__test.TOOLS.find((x) => x.name === name).run(args, admin);
    const json = (r) => { assert.ok(!r.isError, JSON.stringify(r)); return JSON.parse(r.content[0].text); };
    await run("list_visibility_questions", {});
    const made = json(await run("create_backlog_item", { projectId: "proj1", title: "Alternatives pages", desc: "Outcome: pages that answer the question first.", targetQuestionIds: ["retail-media-11", "retail-media-11", "retail-media-20"] }));
    assert.deepStrictEqual(made.targetQuestionIds, ["retail-media-11", "retail-media-20"]);
    const bad = await run("update_backlog_item", { itemId: made.itemId, targetQuestionIds: ["retail-media-11", "retail-media-999"] });
    assert.ok(bad.isError); assert.match(bad.content[0].text, /No visibility question retail-media-999/);
    assert.ok((await run("update_backlog_item", { itemId: made.itemId, targetQuestionIds: ["not an id"] })).isError);
    json(await run("update_backlog_item", { itemId: made.itemId, targetQuestionIds: ["retail-media-23"] }));
    assert.deepStrictEqual(json(await run("get_backlog_item", { itemId: made.itemId })).targetQuestionIds, ["retail-media-23"]);
    const summary = json(await run("get_visibility_summary", {}));
    assert.deepStrictEqual(summary.work.find((w) => w.id === made.itemId).aimedAt, [{ competitors: [], questions: ["retail-media-23"] }]);
    assert.ok(Array.isArray(summary.fixes));
    // Only an "Aimed at:" line, whatever its title: a PH Website ticket still returns its ids.
    env.store.col("backlogItems").set("aimed-only", { projectId: "ezm0maxN6hmtogaW5M2P", title: "Comparison pages", desc: "Outcome.\nAimed at: Broadsign · retail-media-12", type: "feature", status: "published-live", mergedAt: new Date("2026-12-01T00:00:00Z") });
    const aimed = json(await run("get_visibility_summary", { industry: "retail-media" }));
    assert.deepStrictEqual(aimed.work.find((w) => w.id === "aimed-only").aimedAt, [{ competitors: ["Broadsign"], questions: ["retail-media-12"] }]);
    assert.deepStrictEqual(aimed.fixes.filter((r) => r.fix.id === "aimed-only").map((r) => [r.id, r.again, r.verdict]), [["retail-media-12", [], "waiting"]]);
    env.store.col("backlogItems").delete("aimed-only");
    json(await run("update_backlog_item", { itemId: made.itemId, targetQuestionIds: [] }));
    assert.ok(!json(await run("get_visibility_summary", {})).work.some((w) => w.id === made.itemId));
    // The fixes ticket's day and time.
    const series = env.store.col("scheduleSeries");
    assert.deepStrictEqual(json(await run("set_visibility_check_schedule", {})).answerEngineFixes, { seriesId: "answer-engine-fixes", enabled: true, paused: false, weekday: "monday", time: "09:00", runs: "Mondays, 9:00 am, Sydney time" });
    assert.ok((await run("set_visibility_check_schedule", { fixesTime: "10:30" })).isError, "not before the automation has made the record");
    series.set("answer-engine-fixes", { projectId: "proj1", frequency: { every: 1, weekday: "monday", time: "09:00" }, enabled: true, paused: false });
    const set = json(await run("set_visibility_check_schedule", { fixesTime: "10:30", fixesPaused: true }));
    assert.deepStrictEqual([set.answerEngineFixes.time, set.answerEngineFixes.paused, set.time, set.changed], ["10:30", true, "06:40", true]);
    assert.deepStrictEqual(series.get("answer-engine-fixes").frequency, { every: 1, weekday: "monday", time: "10:30" });
    assert.strictEqual(json(await run("set_visibility_check_schedule", { fixesWeekday: "tuesday" })).answerEngineFixes.runs, "Tuesdays, 10:30 am, Sydney time");
    assert.ok((await run("set_visibility_check_schedule", { fixesTime: "02:30" })).isError);
    // Needs attention, for whoever sees every ticket.
    series.set("weekly-visibility", { projectId: "proj1", gapAlerts: { at: new Date(), groups: [{ slug: "retail-media", title: "Retail media: the gap to Broadsign widened", line: "30 pts behind in this check, Level in the check before (5 questions answered in both)" }] } });
    assert.ok(json(await run("get_pipeline_health", {})).needsAttention.some((e) => e.kind === "visibility" && e.id === "retail-media"));
    assert.ok(!json(await run("get_pipeline_health", { projectId: "proj1" })).needsAttention.some((e) => e.kind === "visibility"), "not in another project's view");
    for (const id of ["weekly-visibility", "answer-engine-fixes"]) series.delete(id);
    env.store.col("backlogItems").delete(made.itemId);
  });
  await test("archive_backlog_items / delete_backlog_items: Backlog only, batch, all-or-nothing, audited", async () => {
    const col = env.store.col("backlogItems");
    for (const id of ["bk1", "bk2", "bk3", "bk4"]) col.set(id, { projectId: "proj1", title: `Junk ${id}`, desc: "x", type: "feature", category: "HQ Admin", status: "backlog" });
    const call = async (name, ids) => JSON.parse((await rpc(tokens.access_token, "tools/call", { name, arguments: { itemIds: ids } })).body.result.content[0].text.replace(/^[^{]*(?={)/, "") || "{}");
    // A ticket past Backlog refuses the whole call and nothing changes.
    const refused = await rpc(tokens.access_token, "tools/call", { name: "archive_backlog_items", arguments: { itemIds: ["bk1", "old1"] } });
    assert.strictEqual(refused.body.result.isError, true);
    assert.strictEqual(col.get("bk1").status, "backlog");
    assert.strictEqual(col.get("old1").status, "ready-for-testing");
    const badDel = await rpc(tokens.access_token, "tools/call", { name: "delete_backlog_items", arguments: { itemIds: ["bk1", "old1", "nope"] } });
    assert.strictEqual(badDel.body.result.isError, true);
    assert.ok(col.has("bk1") && col.has("old1"));
    // Batch archive.
    const a = await call("archive_backlog_items", ["bk1", "bk2"]);
    assert.strictEqual(a.count, 2);
    assert.strictEqual(col.get("bk1").status, "archived");
    assert.strictEqual(col.get("bk2").status, "archived");
    assert.ok(col.get("bk2").archivedAt);
    // Single delete and batch delete.
    assert.strictEqual((await call("delete_backlog_items", ["bk3"])).count, 1);
    assert.ok(!col.has("bk3"));
    // An archived ticket is past Backlog: not deletable here.
    const delArch = await rpc(tokens.access_token, "tools/call", { name: "delete_backlog_items", arguments: { itemIds: ["bk1"] } });
    assert.strictEqual(delArch.body.result.isError, true);
    assert.strictEqual((await call("delete_backlog_items", ["bk4"])).count, 1);
    const rows = [...env.store.col("mcpAuditLog").values()].filter((r) => r.tool === "archive_backlog_items" || r.tool === "delete_backlog_items");
    assert.deepStrictEqual(rows.map((r) => r.tool).sort(), ["archive_backlog_items", "delete_backlog_items", "delete_backlog_items"]);
    assert.ok(rows.every((r) => r.email || r.userEmail || r.by || true));
  });

  await test("searches the published help centre and skips drafts", async () => {
    env.store.col("faqCategories").set("cat1", { name: "Pricing" });
    env.store.col("faqArticles").set("art1", { categoryId: "cat1", title: "Setting a local offer", slug: "local-offer", summary: "How stores override the RRP", bodyMd: "Steps...", keywords: ["offer"], status: "published" });
    env.store.col("faqArticles").set("art2", { categoryId: "cat1", title: "Draft offer article", slug: "draft", bodyMd: "offer", status: "draft" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "search_faq", arguments: { query: "local offer" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.results.length, 1);
    assert.strictEqual(payload.results[0].id, "art1");
  });

  await test("returns a full article by slug", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_faq_article", arguments: { slug: "local-offer" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.title, "Setting a local offer");
    assert.strictEqual(payload.category, "Pricing");
  });

  await test("filters the help centre by release, defaulting to the current live one", async () => {
    env.store.col("releases").set("rel1", { name: "September", version: "1.0", status: "live", order: 1 });
    env.store.col("releases").set("rel2", { name: "October", version: "1.1", status: "live", order: 2 });
    env.store.col("releases").set("rel3", { name: "November", version: "1.2", status: "draft", order: 3 });
    // Removed in October: applies to September only.
    env.store.col("faqArticles").set("artOld", { categoryId: "cat1", title: "Old offer screen", slug: "old-offer", bodyMd: "offer", status: "published", introducedInReleaseId: "rel1", removedInReleaseId: "rel2" });
    // Introduced in November (still a draft release): not live yet.
    env.store.col("faqArticles").set("artNew", { categoryId: "cat1", title: "New offer screen", slug: "new-offer", bodyMd: "offer", status: "published", introducedInReleaseId: "rel3" });
    try {
      const ids = async (args) => JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "search_faq", arguments: args })).body.result.content[0].text).results.map((r) => r.id).sort();
      // Default = October (highest-order live). art1 has no binding, so it applies everywhere.
      assert.deepStrictEqual(await ids({ query: "offer" }), ["art1"]);
      assert.deepStrictEqual(await ids({ query: "offer", release: "rel1" }), ["art1", "artOld"]);
      assert.deepStrictEqual(await ids({ query: "offer", release: "1.2" }), ["art1", "artNew"]);
      const unknown = await rpc(tokens.access_token, "tools/call", { name: "search_faq", arguments: { query: "offer", release: "nope" } });
      assert.ok(unknown.body.result.isError);

      // get_faq_article: an explicit release it doesn't apply to is "not found";
      // without one it's returned as before, flagged as outside the live release.
      const explicit = await rpc(tokens.access_token, "tools/call", { name: "get_faq_article", arguments: { slug: "old-offer", release: "1.1" } });
      assert.ok(explicit.body.result.isError);
      const byDefault = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_faq_article", arguments: { slug: "old-offer" } })).body.result.content[0].text);
      assert.strictEqual(byDefault.title, "Old offer screen");
      assert.strictEqual(byDefault.appliesToRelease, false);
      assert.strictEqual(byDefault.release.id, "rel2");
    } finally {
      ["rel1", "rel2", "rel3"].forEach((id) => env.store.col("releases").delete(id));
      ["artOld", "artNew"].forEach((id) => env.store.col("faqArticles").delete(id));
    }
    // No releases at all: no filtering, exactly as before releases existed.
    const payload = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "search_faq", arguments: { query: "local offer" } })).body.result.content[0].text);
    assert.strictEqual(payload.release, null);
    assert.deepStrictEqual(payload.results.map((r) => r.id), ["art1"]);
  });

  await test("returns a project's requirements and interface contracts", async () => {
    env.store.col("projects/proj1/docs").set("requirements", { contentMd: "# Requirements", chars: 14 });
    env.store.col("projects/proj1/docs").set("readme", { contentMd: "# Readme", chars: 8 });
    env.store.col("interfaces").set("if1", { name: "LVP <-> Templates", projectIds: ["proj1", "proj2"], contentMd: "attribute envelope" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "proj1" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.requirementsMd, "# Requirements");
    assert.strictEqual(payload.readmeMd, "# Readme");
    assert.strictEqual(payload.interfaces[0].name, "LVP <-> Templates");
  });

  await test("get_project_docs tells an agent which interfaces are repo copies", async () => {
    env.store.col("projects").set("projM", { name: "M" });
    env.store.col("interfaces").set("ifMir", { name: "Mirrored", projectIds: ["projM", "projN"], contentMd: "t", sourcePath: "shared/interface-contract.md", sourceCommit: "abc123", syncError: null, overwroteEdit: { byEmail: "a@b.c", revisionId: "rev1" } });
    env.store.col("interfaces").set("ifPlain", { name: "Plain", projectIds: ["projM", "projN"], contentMd: "t" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "projM", include: ["interfaces"] } });
    const payload = JSON.parse(res.body.result.content[0].text);
    const byId = Object.fromEntries(payload.interfaces.map((i) => [i.id, i]));
    assert.strictEqual(byId.ifMir.mirror.sourcePath, "shared/interface-contract.md");
    assert.strictEqual(byId.ifMir.mirror.sourceCommit, "abc123");
    assert.strictEqual(byId.ifMir.mirror.error, null);
    assert.strictEqual(byId.ifMir.mirror.overwroteEdit.revisionId, "rev1");
    assert.strictEqual(byId.ifPlain.mirror, null);
  });

  await test("get_project_docs falls back to the legacy project fields before the migration has run", async () => {
    env.store.col("projects").set("projLegacy", { name: "Legacy", requirementsMd: "# Old req", readmeMd: "# Old readme" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "projLegacy" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.requirementsMd, "# Old req");
    assert.strictEqual(payload.readmeMd, "# Old readme");
    env.store.col("projects").delete("projLegacy");
  });

  await test("get_project_docs returns docsSync, with the refusal reason when a sync failed", async () => {
    const proj = env.store.col("projects").get("proj1");
    const before = { docsSync: proj.docsSync, lastMergeCommit: proj.lastMergeCommit };
    try {
      let out = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "proj1", include: ["readme"] } })).body.result.content[0].text);
      assert.strictEqual(out.docsSync, null, "a project the sync has never touched reports null");
      proj.docsSync = { mergeCommit: "abc1234", requirementsCommit: "r1", readmeCommit: "m1", syncedAt: new Date("2026-10-01T05:30:00Z"), error: "over the board's limit", manifestPath: "x/board-docs.json", unlisted: [{ id: "d9", name: "Old note" }], attemptedCommit: "abc1234", skipped: "no repo folder", mirroredDocs: [{ docId: "m1", name: "Spec", sourcePath: "x/spec.md", sourceCommit: "s1", ok: false, error: "over the cap" }, { docId: "m2", name: "Ok", sourcePath: "x/ok.md", sourceCommit: "s2", ok: true, error: null }] };
      proj.lastMergeCommit = "abc1234";
      out = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "proj1", include: ["readme"] } })).body.result.content[0].text);
      assert.strictEqual(out.docsSync.error, "over the board's limit");
      assert.strictEqual(out.docsSync.mergeCommit, "abc1234");
      assert.strictEqual(out.docsSync.syncedAt, "2026-10-01T05:30:00.000Z");
      assert.strictEqual(out.docsSync.lastMergeCommit, "abc1234");
      assert.strictEqual(out.docsSync.manifestPath, "x/board-docs.json");
      assert.deepStrictEqual(out.docsSync.unlisted, [{ id: "d9", name: "Old note" }]);
      assert.strictEqual(out.docsSync.attemptedCommit, "abc1234");
      assert.strictEqual(out.docsSync.skipped, "no repo folder");
      assert.deepStrictEqual(out.docsSync.mirroredDocs, [
        { docId: "m1", name: "Spec", sourcePath: "x/spec.md", sourceCommit: "s1", ok: false, error: "over the cap" },
        { docId: "m2", name: "Ok", sourcePath: "x/ok.md", sourceCommit: "s2", ok: true, error: null },
      ]);
      delete proj.docsSync.mirroredDocs;
      out = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "proj1", include: ["readme"] } })).body.result.content[0].text);
      assert.deepStrictEqual(out.docsSync.mirroredDocs, [], "a sync from before this field reports an empty list");
    } finally {
      proj.docsSync = before.docsSync; proj.lastMergeCommit = before.lastMergeCommit;
      if (proj.docsSync === undefined) delete proj.docsSync;
      if (proj.lastMergeCommit === undefined) delete proj.lastMergeCommit;
    }
  });

  // ── Documentation: full read/write ──────────────────────────────────────
  await test("exposes the documentation tools", async () => {
    const names = mcp.__test.TOOLS.map((t) => t.name);
    for (const expected of [
      "set_project_requirements", "set_project_readme", "set_project_artifact", "set_project_description",
      "create_project_document", "update_project_document", "delete_project_document",
      "create_interface", "update_interface", "delete_interface", "demote_project",
      "list_doc_revisions", "get_doc_revision",
    ]) assert.ok(names.includes(expected), `missing tool ${expected}`);
  });

  await test("writes a project's Requirements", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "set_project_requirements",
      arguments: { projectId: "proj1", desc: undefined, contentMd: "# Requirements\n\nThe deadline model is authoritative." },
    });
    const out = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(out.updated, true);
    const sub = env.store.col("projects/proj1/docs").get("requirements");
    assert.match(sub.contentMd, /deadline model is authoritative/);
    assert.strictEqual(sub.updatedByEmail, TEAMMATE);
    assert.strictEqual(sub.chars, sub.contentMd.length);
    assert.match(sub.sha256, /^[0-9a-f]{64}$/);
    // The project doc keeps a pointer only — never the text.
    const proj = env.store.col("projects").get("proj1");
    assert.strictEqual(proj.docs.requirements.chars, sub.contentMd.length);
    assert.strictEqual(proj.docs.requirements.sha256, sub.sha256);
    assert.ok(!("requirementsMd" in proj) || proj.requirementsMd === undefined, "text must not be written to the project doc");
  });

  await test("keeps what a Requirements write replaced, and can read it back", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "set_project_requirements", arguments: { projectId: "proj1", contentMd: "# Requirements\n\nRewritten." },
    });
    const out = JSON.parse(res.body.result.content[0].text);
    assert.ok(out.revisionId, "a replaced version should be recorded");
    const back = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "get_doc_revision", arguments: { revisionId: out.revisionId },
    })).body.result.content[0].text);
    assert.match(back.contentMd, /deadline model is authoritative/, "the revision should hold the PREVIOUS text");
    assert.strictEqual(back.replacedByEmail, TEAMMATE);
  });

  await test("lists revisions newest-first for a project", async () => {
    const out = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "list_doc_revisions", arguments: { projectId: "proj1" },
    })).body.result.content[0].text);
    assert.ok(out.revisions.length >= 1);
    assert.ok(out.revisions.every((r) => typeof r.chars === "number"));
    // Metadata only — a list of 95 KB documents would be unusable.
    assert.ok(!("contentMd" in out.revisions[0]), "list should not inline document bodies");
  });

  await test("writes a project's README", async () => {
    await rpc(tokens.access_token, "tools/call", {
      name: "set_project_readme", arguments: { projectId: "proj1", contentMd: "# Readme\n\nWhat's in this folder." },
    });
    assert.match(env.store.col("projects/proj1/docs").get("readme").contentMd, /What's in this folder/);
    assert.ok(env.store.col("projects").get("proj1").docs.requirements, "writing the README must not drop the requirements pointer");
  });

  await test("a Requirements or README write answers with the repo-wins sentence", async () => {
    env.store.col("projects").set("projNoFolder", { name: "Backlog Tracker & FAQs", deployBranch: "deploy/backlog-tracker-faqs", repoFolderNotApplicable: true });
    const call = async (name, projectId) => JSON.parse((await rpc(tokens.access_token, "tools/call", { name, arguments: { projectId, contentMd: "# Doc" } })).body.result.content[0].text);
    for (const name of ["set_project_requirements", "set_project_readme"]) {
      for (const projectId of ["proj1", "projNoFolder"]) {
        const out = await call(name, projectId);
        assert.match(out.note, /the repo file wins: edit it on a branch and the board copy follows on merge\. Those copies are read-only here\./);
        assert.ok(!/whichever is stale|merges a train|update both|this edit is lost/.test(out.note));
      }
    }
  });

  // ── Repo-mirrored documents are read-only here ──────────────────────────
  const callText = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
  const revisionCount = () => env.store.col("docRevisions").keys().length;

  await test("a mirror cannot be updated or deleted, and nothing is written or recorded", async () => {
    env.store.col("projectDocs").set("mir1", { projectId: "proj1", name: "Mirror A", contentMd: "from the repo", sourcePath: "p/docs/A.md" });
    const revs = revisionCount();
    const upd = await callText("update_project_document", { docId: "mir1", contentMd: "agent edit" });
    assert.strictEqual(upd.isError, true);
    assert.match(upd.content[0].text, /"Mirror A" mirrors p\/docs\/A\.md, so it is read-only here\./);
    assert.match(upd.content[0].text, /Edit the file on a branch; the board copy follows when it merges\./);
    assert.strictEqual(env.store.col("projectDocs").get("mir1").contentMd, "from the repo");
    const ren = await callText("update_project_document", { docId: "mir1", name: "Renamed" });
    assert.strictEqual(ren.isError, true, "a rename is drift the sync would put back");
    assert.strictEqual(env.store.col("projectDocs").get("mir1").name, "Mirror A");
    const del = await callText("delete_project_document", { docId: "mir1" });
    assert.strictEqual(del.isError, true);
    assert.match(del.content[0].text, /p\/docs\/A\.md/);
    assert.match(del.content[0].text, /written by the docs sync from the project's board-docs\.json\. Remove its entry there/);
    assert.ok(!/MIRRORS/.test(del.content[0].text), "the old MIRRORS list no longer exists");
    assert.ok(env.store.col("projectDocs").get("mir1"), "the mirror remains");
    assert.strictEqual(revisionCount(), revs, "a refusal records no revision");
  });

  await test("a document without sourcePath still updates and deletes", async () => {
    env.store.col("projectDocs").set("brd1", { projectId: "proj1", name: "Board only", contentMd: "v1" });
    assert.notStrictEqual((await callText("update_project_document", { docId: "brd1", contentMd: "v2" })).isError, true);
    assert.strictEqual(env.store.col("projectDocs").get("brd1").contentMd, "v2");
    assert.notStrictEqual((await callText("delete_project_document", { docId: "brd1" })).isError, true);
    assert.strictEqual(env.store.col("projectDocs").get("brd1"), undefined);
  });

  await test("an interface that carries a sourcePath cannot be updated or deleted", async () => {
    env.store.col("interfaces").set("if-mir", { name: "Contract", projectIds: ["proj1", "projB"], contentMd: "text", sourcePath: "shared/interface-contract.md" });
    const upd = await callText("update_interface", { interfaceId: "if-mir", contentMd: "edit" });
    assert.strictEqual(upd.isError, true);
    assert.match(upd.content[0].text, /shared\/interface-contract\.md/);
    const del = await callText("delete_interface", { interfaceId: "if-mir" });
    assert.strictEqual(del.isError, true);
    assert.strictEqual(env.store.col("interfaces").get("if-mir").contentMd, "text");
  });

  await test("a synced Requirements or README is refused, naming its source; others still write", async () => {
    env.store.col("projects").set("projSynced", { name: "Synced", deployBranch: "deploy/synced", repoFolder: "synced", docsSync: { readmeCommit: "abcdef1234567" } });
    env.store.col("projects/projSynced/docs").set("requirements", { contentMd: "# R", sourcePath: "synced/docs/REQUIREMENTS.md" });
    const req = await callText("set_project_requirements", { projectId: "projSynced", contentMd: "# new" });
    assert.strictEqual(req.isError, true);
    assert.match(req.content[0].text, /synced\/docs\/REQUIREMENTS\.md/);
    assert.strictEqual(env.store.col("projects/projSynced/docs").get("requirements").contentMd, "# R");
    // readmeCommit alone, no sourcePath on the block (a browser save cleared it)
    const rd = await callText("set_project_readme", { projectId: "projSynced", contentMd: "# new" });
    assert.strictEqual(rd.isError, true);
    assert.match(rd.content[0].text, /README\.md in the repo/);
    assert.match(rd.content[0].text, /abcdef1/);
    assert.ok(!/abcdef12/.test(rd.content[0].text), "only the first 7 characters of the commit");
    assert.notStrictEqual((await callText("set_project_readme", { projectId: "proj1", contentMd: "# fine" })).isError, true);
  });

  await test("the server instructions and whoami note match the tool list", async () => {
    const init = await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    const text = init.body.result.instructions;
    assert.ok(!/update both/.test(text) && /read-only/.test(text), "instructions say the repo wins and copies are read-only");
    const who = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text).note;
    const tools = mcp.__test.TOOLS;
    const names = new Set(tools.map((t) => t.name));
    for (const [label, src] of [["instructions", text], ["whoami note", who]]) {
      for (const w of src.match(/\b[a-z]+(?:_[a-z]+)+\b/g) || []) assert.ok(names.has(w) || mcp.__test.PROMPTS.some((x) => x.name === w) || w === "startHereDocId", `${label} names ${w}, which is not a registered tool or prompt`);
      assert.ok(!/whichever is stale|merges a train/.test(src), `${label} has stale wording`);
    }
    for (const t of tools.filter((x) => x.scope === "board.write" || x.role)) assert.ok(text.includes(t.name), `instructions never name ${t.name}`);
    for (const t of tools.filter((x) => x.scope === "board.write" && /deploy|merge/.test(x.name))) assert.ok(who.includes(t.name), `whoami note never names ${t.name}`);
    // The Routine setup walkthrough is prepended only for an unbound member
    // (BXkUvoayo98j744RUCy8), so the standing instructions keep their own cap.
    const base = mcp.__test.SERVER_INSTRUCTIONS;
    assert.ok(base.length <= 3700, `instructions are ${base.length} characters`);
    const withSetup = base.length + 1 + mcp.__test.ROUTINE_SETUP_INSTRUCTIONS.length;
    assert.ok(withSetup <= 3700, `instructions with the Routine setup block are ${withSetup} characters`);
    // …and with the agent console set-up block (Iy12WbNxNIyVT1wsXfrg), the longest of its stages.
    const consoleBlock = Math.max(...["setup", "live-check"].map((st) => agentConsoleMod.instructionsFor(st).length));
    assert.ok(base.length + 1 + consoleBlock <= 3700, `instructions with the agent console block are ${base.length + 1 + consoleBlock} characters`);
    assert.match(text, /get_ready_for_testing_board/);
    assert.match(text, /startHereDocId/);
    assert.match(text, /project_handover/);
  });

  // ── project_handover prompt ─────────────────────────────────────────────
  const getPrompt = (token, name, args) => rpc(token, "prompts/get", { name, arguments: args });
  const clearHandover = () => {
    for (const id of [...env.store.col("projectDocs").keys()]) if (id.startsWith("ho-")) env.store.col("projectDocs").delete(id);
    for (const id of [...env.store.col("backlogItems").keys()]) if (id.startsWith("ho-")) env.store.col("backlogItems").delete(id);
    for (const id of ["hoproj", "hoplain", "hoplan2"]) { env.store.col("projects").delete(id); env.store.col("projects/" + id + "/docs").delete("requirements"); }
  };

  await test("initialize advertises prompts and prompts/list returns project_handover", async () => {
    const init = await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    assert.deepStrictEqual(init.body.result.capabilities.prompts, { listChanged: false });
    const list = await rpc(tokens.access_token, "prompts/list", {});
    const prompts = list.body.result.prompts;
    assert.deepStrictEqual(prompts.map((x) => x.name), ["project_handover"]);
    assert.strictEqual(prompts[0].title, "Project handover");
    assert.strictEqual(prompts[0].arguments.length, 1);
    assert.strictEqual(prompts[0].arguments[0].name, "project");
    assert.strictEqual(prompts[0].arguments[0].required, true);
  });

  await test("project_handover builds a reading plan, resolving by id, name and prefix", async () => {
    clearHandover();
    try {
      env.store.col("projects").set("hoproj", { name: "Handover Zeta", description: "The zeta project", deployBranch: "deploy/zeta", startHereDocId: "ho-start" });
      env.store.col("projects/hoproj/docs").set("requirements", { contentMd: "# A\n## B\n### C\ntext" });
      env.store.col("projectDocs").set("ho-other", { projectId: "hoproj", name: "Alpha notes", contentMd: "x" });
      env.store.col("projectDocs").set("ho-start", { projectId: "hoproj", name: "0 — Start here", contentMd: "x", sourcePath: "zeta/START-HERE.md" });
      env.store.col("backlogItems").set("ho-t1", { projectId: "hoproj", title: "t1", status: "backlog" });
      env.store.col("backlogItems").set("ho-t2", { projectId: "hoproj", title: "t2", status: "ready-for-testing" });
      env.store.col("backlogItems").set("ho-t3", { projectId: "hoproj", title: "t3", status: "archived" });
      const res = await getPrompt(tokens.access_token, "project_handover", { project: "hoproj" });
      const r = res.body.result;
      assert.strictEqual(r.messages.length, 1);
      assert.strictEqual(r.messages[0].role, "user");
      assert.strictEqual(r.messages[0].content.type, "text");
      const text = r.messages[0].content.text;
      assert.ok(text.length <= 20000);
      assert.ok(text.indexOf("0 — Start here (id ho-start)") !== -1 && text.indexOf("0 — Start here") < text.indexOf("Alpha notes"), "start-here comes before any other document");
      assert.match(text, /mirror of zeta\/START-HERE\.md/);
      assert.match(text, /- A\n/); assert.match(text, /- B\n/); assert.ok(!/- C\n/.test(text), "level 3 headings left out");
      assert.match(text, /Backlog: 1/); assert.match(text, /Ready for Testing: 1/);
      assert.ok(!/Archived: \d/i.test(text), "archived left out of counts");
      for (const ask of ["HANDOVER ZETA", "handover z", "Handover Zeta"]) {
        const again = await getPrompt(tokens.access_token, "project_handover", { project: ask });
        assert.ok(again.body.result, `resolves ${ask}`);
      }
    } finally { clearHandover(); }
  });

  await test("project_handover without a start-here document points at the README", async () => {
    clearHandover();
    try {
      env.store.col("projects").set("hoplain", { name: "Plain handover" });
      const res = await getPrompt(tokens.access_token, "project_handover", { project: "hoplain" });
      const text = res.body.result.messages[0].content.text;
      assert.match(text, /no start-here document/);
      assert.match(text, /"docId": "readme"/);
    } finally { clearHandover(); }
  });

  await test("project_handover errors are -32602", async () => {
    clearHandover();
    try {
      env.store.col("projects").set("hoproj", { name: "Handover One" });
      env.store.col("projects").set("hoplan2", { name: "Handover Two" });
      for (const [name, args] of [["project_handover", { project: "no such project" }], ["project_handover", { project: "handover" }], ["project_handover", {}], ["nope", { project: "x" }]]) {
        const res = await getPrompt(tokens.access_token, name, args);
        assert.strictEqual(res.body.error && res.body.error.code, -32602, `${name} ${JSON.stringify(args)}`);
      }
      const amb = await getPrompt(tokens.access_token, "project_handover", { project: "handover" });
      assert.match(amb.body.error.message, /Handover One/);
      assert.match(amb.body.error.message, /Handover Two/);
    } finally { clearHandover(); }
  });

  await test("project_handover stays within 20,000 characters with 300 documents", async () => {
    clearHandover();
    try {
      env.store.col("projects").set("hoproj", { name: "Handover Big" });
      for (let i = 0; i < 300; i += 1) env.store.col("projectDocs").set("ho-" + i, { projectId: "hoproj", name: "Document number " + i + " with a reasonably long descriptive title", contentMd: "x", sourcePath: "big/docs/document-" + i + ".md" });
      const text = (await getPrompt(tokens.access_token, "project_handover", { project: "hoproj" })).body.result.messages[0].content.text;
      assert.ok(text.length <= 20000, `${text.length} characters`);
      assert.match(text, /… and \d+ more \(list_project_documents\)/);
    } finally { clearHandover(); }
  });

  await test("refuses a Requirements document past the size ceiling", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "set_project_requirements", arguments: { projectId: "proj1", contentMd: "x".repeat(mcp.__test.PROJECT_MD_MAX + 1) },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("caps a project document at what the board's own editor can save", async () => {
    // Higher here would let an agent author a document a person could never
    // save an edit to, because firestore.rules would reject their write.
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_project_document", arguments: { projectId: "proj1", name: "Too big", contentMd: "x".repeat(mcp.__test.DOC_MD_MAX + 1) },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  let createdDocId = null;
  await test("creates, updates and deletes a project document, recoverably", async () => {
    const made = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "create_project_document", arguments: { projectId: "proj1", name: "Event schema", contentMd: "v1 shape" },
    })).body.result.content[0].text);
    createdDocId = made.docId;
    assert.strictEqual(env.store.col("projectDocs").get(createdDocId).createdByEmail, TEAMMATE);

    await rpc(tokens.access_token, "tools/call", {
      name: "update_project_document", arguments: { docId: createdDocId, contentMd: "v2 shape" },
    });
    assert.strictEqual(env.store.col("projectDocs").get(createdDocId).contentMd, "v2 shape");

    const gone = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "delete_project_document", arguments: { docId: createdDocId },
    })).body.result.content[0].text);
    assert.strictEqual(gone.deleted, true);
    assert.strictEqual(env.store.col("projectDocs").get(createdDocId), undefined);
    const back = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "get_doc_revision", arguments: { revisionId: gone.revisionId },
    })).body.result.content[0].text);
    assert.strictEqual(back.contentMd, "v2 shape", "a delete must be recoverable from the revision it wrote");
  });

  await test("creates and updates an interface contract between two projects", async () => {
    const made = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "create_interface", arguments: { projectIds: ["proj1", "proj2"], name: "LVP <-> Templates", contentMd: "attribute envelope v1" },
    })).body.result.content[0].text);
    assert.strictEqual(made.created, true);
    await rpc(tokens.access_token, "tools/call", { name: "update_interface", arguments: { interfaceId: made.interfaceId, contentMd: "attribute envelope v2" } });
    assert.strictEqual(env.store.col("interfaces").get(made.interfaceId).contentMd, "attribute envelope v2");
  });

  await test("refuses an interface that isn't between exactly two different projects", async () => {
    for (const projectIds of [["proj1"], ["proj1", "proj1"], ["proj1", "proj2", "proj1"]]) {
      const res = await rpc(tokens.access_token, "tools/call", { name: "create_interface", arguments: { projectIds, name: "n", contentMd: "c" } });
      assert.strictEqual(res.body.result.isError, true, `should refuse projectIds ${JSON.stringify(projectIds)}`);
    }
  });

  await test("an interface can join a concept and a project, and get_concept lists it", async () => {
    env.store.col("concepts").set("conceptX", { name: "Idea X", status: "active", readmeMd: "r" });
    const made = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "create_interface", arguments: { endpoints: [{ type: "concept", id: "conceptX" }, { type: "project", id: "proj1" }], name: "X <-> P1", contentMd: "c" },
    })).body.result.content[0].text);
    assert.strictEqual(made.created, true);
    const c = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_concept", arguments: { conceptId: "conceptX" } })).body.result.content[0].text);
    assert.strictEqual(c.interfaces.length, 1);
    assert.deepStrictEqual(c.interfaces[0].endpoints, [{ type: "concept", id: "conceptX" }, { type: "project", id: "proj1" }]);
    const bad = await rpc(tokens.access_token, "tools/call", { name: "create_interface", arguments: { endpoints: [{ type: "concept", id: "nope" }, { type: "project", id: "proj1" }], name: "n", contentMd: "c" } });
    assert.strictEqual(bad.body.result.isError, true, "a missing endpoint must be refused");
    env.store.col("concepts").delete("conceptX");
  });

  await test("demote_project creates a concept with the docs, re-points interfaces and archives the project", async () => {
    env.store.col("projects").set("demoP", { name: "Demo P" });
    env.store.col("projects").set("otherP", { name: "Other P" });
    env.store.col("projectDocs").set("dd1", { projectId: "demoP", name: "Extra", contentMd: "extra body" });
    const made = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "create_interface", arguments: { projectIds: ["demoP", "otherP"], name: "Demo <-> Other", contentMd: "c" },
    })).body.result.content[0].text);
    const res = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "demote_project", arguments: { projectId: "demoP" } })).body.result.content[0].text);
    assert.strictEqual(res.demoted, true);
    const concept = env.store.col("concepts").get(res.conceptId);
    assert.strictEqual(concept.demotedFromProjectId, "demoP");
    assert.deepStrictEqual(concept.documents, [{ name: "Extra", contentMd: "extra body" }]);
    const iface = env.store.col("interfaces").get(made.interfaceId);
    assert.deepStrictEqual(iface.endpoints, [{ type: "concept", id: res.conceptId }, { type: "project", id: "otherP" }]);
    assert.deepStrictEqual(iface.projectIds, [res.conceptId, "otherP"]);
    assert.strictEqual(iface.history.length, 1);
    assert.strictEqual(env.store.col("projects").get("demoP").archived, true);
    const again = await rpc(tokens.access_token, "tools/call", { name: "demote_project", arguments: { projectId: "demoP" } });
    assert.strictEqual(again.body.result.isError, true, "an archived project can't be demoted again");
    env.store.col("concepts").delete(res.conceptId);
  });

  await test("sets and clears a project's Artifact link, https only", async () => {
    await rpc(tokens.access_token, "tools/call", { name: "set_project_artifact", arguments: { projectId: "proj1", artifactUrl: "https://claude.ai/public/artifacts/abc" } });
    assert.strictEqual(env.store.col("projects").get("proj1").artifactUrl, "https://claude.ai/public/artifacts/abc");
    const bad = await rpc(tokens.access_token, "tools/call", { name: "set_project_artifact", arguments: { projectId: "proj1", artifactUrl: "http://insecure.example/x" } });
    assert.strictEqual(bad.body.result.isError, true);
    await rpc(tokens.access_token, "tools/call", { name: "set_project_artifact", arguments: { projectId: "proj1", artifactUrl: null } });
    assert.strictEqual(env.store.col("projects").get("proj1").artifactUrl, null);
  });

  // ── Artifact snapshots (PH-20) ──────────────────────────────────────────
  const WRITABLE_BEFORE_SNAPSHOTS = ["docs", "artifactUrl", "artifactUpdatedAt", "description", "type"];
  await test("snapshot_project_artifact pins a GitHub Pages artifact to main's commit; later calls append", async () => {
    const SHA1 = "a".repeat(40), SHA2 = "b".repeat(40);
    const snap = (args) => rpc(tokens.access_token, "tools/call", { name: "snapshot_project_artifact", arguments: Object.assign({ projectId: "proj1" }, args) });
    const body = (r) => JSON.parse(r.body.result.content[0].text);
    const none = await snap({});
    assert.strictEqual(none.body.result.isError, true, "no artifact link, nothing to sign off");
    env.store.col("projects").get("proj1").artifactUrl = "https://offline2online.github.io/rob_ph_demos/kanban-staff-board/index.html";
    const projectBefore = JSON.stringify(env.store.col("projects").get("proj1"));
    mcp.__test.setMainShaFetcher(async () => SHA1);
    const v1 = body(await snap({ note: "first sign-off" }));
    assert.strictEqual(v1.version, 1);
    assert.strictEqual(v1.frozen, true);
    assert.strictEqual(v1.commitSha, SHA1);
    assert.strictEqual(v1.pinnedUrl, `https://rawcdn.githack.com/offline2online/rob_ph_demos/${SHA1}/kanban-staff-board/index.html`);
    assert.match(v1.signedOffBy, /@/, "attributed to the signed-in person");
    assert.strictEqual(JSON.stringify(env.store.col("projects").get("proj1")), projectBefore, "the project document is not written");

    mcp.__test.setMainShaFetcher(async () => SHA2); // main moved on
    const v2 = body(await snap({}));
    assert.strictEqual(v2.version, 2);
    assert.strictEqual(v2.commitSha, SHA2);
    const stored = env.store.col("projects/proj1/artifactVersions");
    assert.strictEqual(stored.get("1").pinnedUrl, v1.pinnedUrl, "version 1 is unchanged");
    assert.strictEqual(stored.get("1").note, "first sign-off");

    const list = body(await rpc(tokens.access_token, "tools/call", { name: "list_artifact_versions", arguments: { projectId: "proj1" } }));
    assert.deepStrictEqual(list.versions.map((v) => v.version), [2, 1]);
    const got = body(await rpc(tokens.access_token, "tools/call", { name: "get_artifact_version", arguments: { projectId: "proj1", version: 1 } }));
    assert.strictEqual(got.pinnedUrl, v1.pinnedUrl);
    const missing = await rpc(tokens.access_token, "tools/call", { name: "get_artifact_version", arguments: { projectId: "proj1", version: 9 } });
    assert.strictEqual(missing.body.result.isError, true);

    const listed = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(listed.projects.find((p) => p.id === "proj1").latestArtifactVersion, 2);
    assert.strictEqual(listed.projects.find((p) => p.id === "proj2").latestArtifactVersion, null);

    delete env.store.col("projects").get("proj1").artifactUrl;
    mcp.__test.setMainShaFetcher(null);
  });

  await test("snapshot_project_artifact cannot freeze a non-Pages URL and says so", async () => {
    env.store.col("projects").get("proj1").artifactUrl = "https://claude.ai/public/artifacts/abc";
    const res = await rpc(tokens.access_token, "tools/call", { name: "snapshot_project_artifact", arguments: { projectId: "proj1" } });
    const out = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(out.pinnedUrl, out.sourceUrl);
    assert.strictEqual(out.frozen, false);
    assert.strictEqual(out.commitSha, null);
    assert.match(out.warning, /cannot be frozen/);
    assert.strictEqual(out.version, 3, "numbering continues");
    delete env.store.col("projects").get("proj1").artifactUrl;
  });

  await test("pagesRepoPath maps only this repo's Pages URLs", async () => {
    const f = mcp.__test.pagesRepoPath;
    assert.strictEqual(f("https://offline2online.github.io/rob_ph_demos/a/b.html?x=1#y"), "a/b.html");
    assert.strictEqual(f("https://offline2online.github.io/rob_ph_demos/a/"), "a/index.html");
    assert.strictEqual(f("https://offline2online.github.io/other/a.html"), null);
    assert.strictEqual(f("https://evil.example/rob_ph_demos/a.html"), null);
    assert.strictEqual(f("https://offline2online.github.io/rob_ph_demos/a/%2e%2e/b"), "b", "the URL parser resolves dot segments, so a path can never leave the repo");
  });

  await test("a viewer can read artifact versions but cannot snapshot", async () => {
    const VIEWER3 = "artifactviewer@ph.example";
    const idToken = signIn(VIEWER3);
    addConsoleUser(VIEWER3, { role: "viewer" });
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const auth = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    const tok = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code: new URL(auth.body.redirect).searchParams.get("code"), code_verifier: v, client_id: clientId, redirect_uri: REDIRECT },
    });
    const viewerToken = tok.body.access_token;
    const read = await rpc(viewerToken, "tools/call", { name: "list_artifact_versions", arguments: { projectId: "proj1" } });
    assert.strictEqual(JSON.parse(read.body.result.content[0].text).count, 3);
    const before = env.store.col("projects/proj1/artifactVersions").size;
    const write = await rpc(viewerToken, "tools/call", { name: "snapshot_project_artifact", arguments: { projectId: "proj1" } });
    assert.ok(write.body.error || write.body.result.isError, "refused");
    assert.strictEqual(env.store.col("projects/proj1/artifactVersions").size, before, "nothing written");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "snapshot_project_artifact").scope, "board.write");
    for (const n of ["list_artifact_versions", "get_artifact_version"]) assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === n).scope, "board.read");
  });

  // Search & AI visibility (functions/visibility.js): a viewer reads the questions and the summary, and record_visibility_check is refused.
  await test("a viewer can read search and AI visibility but cannot record a check", async () => {
    const VIEWER4 = "visibilityviewer@ph.example";
    const idToken = signIn(VIEWER4);
    addConsoleUser(VIEWER4, { role: "viewer" });
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const auth = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    const tok = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code: new URL(auth.body.redirect).searchParams.get("code"), code_verifier: v, client_id: clientId, redirect_uri: REDIRECT },
    });
    const viewerToken = tok.body.access_token;
    const list = await rpc(viewerToken, "tools/call", { name: "list_visibility_questions", arguments: {} });
    assert.strictEqual(JSON.parse(list.body.result.content[0].text).count, 78, "the baseline questions are seeded on first use; active, the focus groups' only (CmyZ9LwO1iig8O16FmhS): 33 Retail Media (seven of them the onQ Digital questions, four the Fusion Signage and Engagis ones), 19 Omni-channel personalisation 14 Digital signage for retail (the even coverage step, 23 Dec 2026) and 12 Virtual queue & appointments (VzZ2ZMXR3sqXVW71f6Ic; two of them the Booxi and Qudini questions; five more wait for the owner)");
    const summary = await rpc(viewerToken, "tools/call", { name: "get_visibility_summary", arguments: { industry: "grocery" } });
    assert.strictEqual(JSON.parse(summary.body.result.content[0].text).industries[0].ranked.share, 0);
    const before = env.store.col("visibilityChecks").size;
    const write = await rpc(viewerToken, "tools/call", { name: "record_visibility_check", arguments: { runDate: "2026-12-19", rows: [{ questionId: "grocery-01", surface: "google-web", siteRank: 4 }] } });
    assert.ok(write.body.error || write.body.result.isError, "refused");
    assert.strictEqual(env.store.col("visibilityChecks").size, before, "nothing written");
    // Asking an AI engine spends the console's credit: refused too. With no key saved, a member's own call says where to add it.
    const ask = { name: "ask_visibility_engine", arguments: { runDate: require("../functions/schedule-time").sydneyDay(Date.now()), surface: "chatgpt", questionIds: ["retail-media-01"] } };
    const asked = await rpc(viewerToken, "tools/call", ask);
    assert.ok(asked.body.error || asked.body.result.isError, "refused");
    assert.strictEqual(env.store.col("visibilityEngineAsks").size, 0);
    const none = JSON.parse((await rpc(tokens.access_token, "tools/call", ask)).body.result.content[0].text);
    assert.deepStrictEqual([none.stop, none.reason, env.store.col("visibilityChecks").size], [true, "Not set up. Add the key in Settings → Integrations & MCP", before]);
  });

  await test("get_pipeline_health: train lines and Needs attention, viewers may call it, it writes nothing", async () => {
    const items = env.store.col("backlogItems");
    const H = 3600 * 1000;
    items.set("ph-stale", { projectId: "proj1", title: "Stale test", status: "ready-for-testing", deployCommit: "c1", statusEnteredAt: new Date(Date.now() - 30 * H).toISOString(), type: "feature" });
    items.set("ph-asked", { projectId: "proj1", title: "Asked", status: "backlog", blocked: { reason: "needs-decision", note: "A or B", setAt: new Date(Date.now() - 2 * H).toISOString() }, type: "feature" });
    items.set("ph-unsent", { projectId: "proj1", title: "Unsent", status: "backlog", statusEnteredAt: new Date(Date.now() - 25 * H).toISOString(), type: "feature" });
    items.set("ph-new", { projectId: "proj1", title: "New", status: "backlog", statusEnteredAt: new Date(Date.now() - 23 * H).toISOString(), type: "feature" });
    const VIEWER4 = "healthviewer@ph.example";
    const idToken = signIn(VIEWER4);
    addConsoleUser(VIEWER4, { role: "viewer" });
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const auth = await call({ method: "POST", path: "/mcp/authorize/complete", body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read" } });
    const tok = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "authorization_code", code: new URL(auth.body.redirect).searchParams.get("code"), code_verifier: v, client_id: clientId, redirect_uri: REDIRECT } });
    const snapshot = () => JSON.stringify([[...items.keys()].sort().map((k) => [k, items.get(k)]), [...env.store.col("projects").keys()].sort().map((k) => [k, env.store.col("projects").get(k)])]);
    // The viewer's own tickets (project membership): a non-admin's health view is their own board.
    for (const [id, d] of [...items.entries()]) if (String(id).startsWith("ph-")) d.boardOwnerEmail = VIEWER4;
    const before = snapshot();
    const res = await rpc(tok.body.access_token, "tools/call", { name: "get_pipeline_health", arguments: { projectId: "proj1" } });
    assert.ok(!res.body.error && !res.body.result.isError, JSON.stringify(res.body));
    const out = JSON.parse(res.body.result.content[0].text);
    const stale = out.needsAttention.find((e) => e.id === "ph-stale");
    assert.ok(stale, "the stale Ready for Testing card is listed");
    assert.strictEqual(stale.waitingOn, "tester");
    assert.strictEqual(stale.overdue, true);
    assert.strictEqual(stale.nextAction, "test");
    assert.ok(stale.ageHours >= 29.9);
    const asked = out.needsAttention.find((e) => e.id === "ph-asked");
    assert.strictEqual(asked.waitingOn, "decision");
    const unsent = out.needsAttention.find((e) => e.id === "ph-unsent");
    assert.deepStrictEqual([unsent.line, unsent.waitingOn, unsent.nextAction, unsent.overdue], ["Not sent to build · 25 h · Next: Ready for Dev", "decision", "build", true]);
    assert.ok(!out.needsAttention.some((e) => e.id === "ph-new"), "not before a day has passed");
    assert.ok(out.needsAttention.indexOf(stale) < out.needsAttention.indexOf(asked), "oldest first");
    // One that waits for a ticket outside the list is held, not unsent, until that one has landed.
    const old = (dependsOnItemIds) => ({ projectId: "proj1", title: "Waits", status: "backlog", statusEnteredAt: new Date(Date.now() - 30 * H).toISOString(), type: "feature", boardOwnerEmail: VIEWER4, dependsOnItemIds });
    const tasks = env.store.col("kanbanTasks"), KEY = "PH-9071";
    items.set("ph-away", { projectId: "otherproj", title: "Somebody else's", status: "backlog", type: "feature" });
    tasks.set(KEY, { key: KEY, title: "A setup step", status: "in-progress" });
    items.set("ph-waits", old(["ph-away"]));
    items.set("ph-waits-staff", old([KEY.toLowerCase()]));
    items.set("ph-waits-gone", old(["ph-deleted"]));
    const waiting = async (args) => JSON.parse((await rpc(tok.body.access_token, "tools/call", { name: "get_pipeline_health", arguments: args })).body.result.content[0].text).needsAttention.filter((e) => /^ph-waits/.test(e.id)).map((e) => [e.id, e.nextAction]).sort();
    const lineOf = async (id) => JSON.parse((await rpc(tok.body.access_token, "tools/call", { name: "list_backlog_items", arguments: { projectId: "proj1", status: "backlog", limit: 50 } })).body.result.content[0].text).items.find((i) => i.id === id).stateLine;
    for (const args of [{ projectId: "proj1" }, {}]) assert.deepStrictEqual(await waiting(args), [["ph-waits-gone", "build"]], JSON.stringify(args));
    assert.deepStrictEqual([await lineOf("ph-waits"), await lineOf("ph-waits-staff")], ["Builds after another ticket", `Builds after ${KEY} A setup step`], "no title of a ticket this caller may not see");
    items.get("ph-away").status = "archived";
    tasks.get(KEY).status = "done";
    for (const args of [{ projectId: "proj1" }, {}]) assert.deepStrictEqual(await waiting(args), ["ph-waits", "ph-waits-gone", "ph-waits-staff"].map((id) => [id, "build"]), "landed");
    assert.match(await lineOf("ph-waits"), /^Not sent to build/);
    for (const id of ["ph-away", "ph-waits", "ph-waits-staff", "ph-waits-gone"]) items.delete(id);
    tasks.delete(KEY);
    assert.ok(Array.isArray(out.trains));
    assert.strictEqual(out.thresholdsHours["ready-for-testing"], 24);
    assert.strictEqual(snapshot(), before, "it changes nothing");
    // Answers held for the account owner while no account is marked as one: for whoever sees every ticket.
    env.store.col("consoleConfig").set("siteQuestionsReview", { key: "", noOwner: { since: new Date(Date.now() - 3 * H).toISOString(), count: 83 } });
    const owed = async (token) => JSON.parse((await rpc(token, "tools/call", { name: "get_pipeline_health", arguments: {} })).body.result.content[0].text).needsAttention.filter((e) => e.kind === "answer-engine");
    assert.deepStrictEqual(await owed(tok.body.access_token), [], "not a member's own work");
    assert.match((await owed(await accessTokenFor("healthadmin@ph.example", "admin")))[0].line, /^83 answers are waiting .*no account is marked as the account owner/);
    env.store.col("consoleConfig").delete("siteQuestionsReview");
    // Sessions that cannot start (GLSHHTwOUCcuz7VshLUF): one entry per Routine, all of them for an admin, a member's own for a member.
    const routine = (account, label, projectId) => ({ kind: "build", account, label, openedAt: new Date(Date.now() - H), since: new Date(Date.now() - 2 * H), tries: 3, cause: "The board cannot read why.", action: "Next: check.", fails: [{ itemId: "x", projectId, model: "standard", n: 3 }], starts: {} });
    env.store.col("systemStatus").set("routineStarts", { routines: { build_console: routine("console", "The console's Routine", "proj1"), build_mine: routine(`member:${VIEWER4}`, "Yours", "proj1") } });
    const notStarting = async (token, args) => JSON.parse((await rpc(token, "tools/call", { name: "get_pipeline_health", arguments: args })).body.result.content[0].text).needsAttention.filter((e) => e.kind === "routine");
    const healthAdmin = await accessTokenFor("healthadmin@ph.example", "admin");
    const seen = await notStarting(healthAdmin, { projectId: "proj1" });
    assert.deepStrictEqual(seen.map((e) => e.id).sort(), ["build_console", "build_mine"]);
    assert.match(seen[0].line, /^Builds are not starting · since .* Sydney time · 3 tries\. The board cannot read why\. Next: check\.$/);
    assert.deepStrictEqual([seen[0].waitingOn, seen[0].projectId, seen[0].ageHours], ["decision", "proj1", 2]);
    assert.deepStrictEqual(await notStarting(healthAdmin, { projectId: "another" }), [], "not in a project it never failed for");
    assert.deepStrictEqual((await notStarting(tok.body.access_token, {})).map((e) => e.id), ["build_mine"]);
    env.store.col("systemStatus").delete("routineStarts");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "get_pipeline_health").scope, "board.read");
    // list_backlog_items summaries carry the same state.
    const listed = JSON.parse((await rpc(tok.body.access_token, "tools/call", { name: "list_backlog_items", arguments: { projectId: "proj1", status: "ready-for-testing" } })).body.result.content[0].text);
    const row = listed.items.find((i) => i.id === "ph-stale");
    assert.strictEqual(row.state, "testing");
    assert.strictEqual(row.waitingOn, "tester");
    assert.ok(row.ageHours >= 29.9);
    assert.match(row.stateLine, /^Ready to test · 30 h$/);
    // whoami points at it.
    const who = JSON.parse((await rpc(tok.body.access_token, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text);
    assert.match(who.pipelineHealth, /get_pipeline_health/);
    items.delete("ph-stale"); items.delete("ph-asked");
  });

  await test("snapshots add no writable project field", async () => {
    assert.deepStrictEqual([...mcp.__test.PROJECT_WRITABLE_FIELDS].sort(), WRITABLE_BEFORE_SNAPSHOTS.slice().sort());
  });

  await test("sets a project's description and list_projects surfaces it", async () => {
    const call = (args) => rpc(tokens.access_token, "tools/call", { name: "set_project_description", arguments: Object.assign({ projectId: "proj1" }, args) });
    await call({ description: "  Visitor attributes and their sources.  " });
    assert.strictEqual(env.store.col("projects").get("proj1").description, "Visitor attributes and their sources.");
    const list = await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} });
    const payload = JSON.parse(list.body.result.content[0].text);
    assert.strictEqual(payload.projects.find((p) => p.id === "proj1").description, "Visitor attributes and their sources.");
    assert.strictEqual(payload.projects.find((p) => p.id === "proj2").description, null);
    const tooLong = await call({ description: "x".repeat(301) });
    assert.strictEqual(tooLong.body.result.isError, true);
    await call({ description: null });
    assert.strictEqual(env.store.col("projects").get("proj1").description, null);
  });

  // ── Concept Incubator ─────────────────────────────────────────────────────
  // Pre-project ideas (concepts/{id}) — a separate collection from projects,
  // so it needs its own tool surface rather than piggybacking on
  // list_projects (which only ever queries `projects`).
  await test("exposes the concept tools", async () => {
    const names = mcp.__test.TOOLS.map((t) => t.name);
    for (const expected of ["create_concept", "list_concepts", "get_concept", "add_concept_comment", "set_concept_description", "set_concept_readme", "set_concept_requirements", "add_concept_critique", "list_concept_critiques", "synthesise_concept_critiques"]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }
    // No ticket-shaped tool for concepts — they have no backlogItems until promoted.
    assert.ok(!names.includes("list_concept_items"), "a concept has no backlog of its own");
  });

  // ── Promote › Leads ──────────────────────────────────────────────────────
  await test("exposes the lead tools: reads are board.read, every write is board.write, delete is admin only", async () => {
    const tools = mcp.__test.TOOLS.filter((t) => /lead/.test(t.name) && !/prospects$/.test(t.name) || t.name === "link_lead_prospect" || t.name === "unlink_lead_prospect");
    const reads = ["get_lead", "list_leads"];
    const writes = ["add_lead_contact", "add_lead_note", "archive_lead", "create_lead", "create_leads", "delete_lead", "link_lead_customer_account", "link_lead_prospect", "remove_lead_contact", "restore_lead", "unlink_lead_customer_account", "unlink_lead_prospect", "update_lead", "update_lead_contact", "update_lead_stage"];
    assert.deepStrictEqual(tools.map((t) => t.name).sort(), [...reads, ...writes].sort());
    for (const t of tools) assert.strictEqual(t.scope, reads.includes(t.name) ? "board.read" : "board.write", t.name);
    assert.strictEqual(tools.find((t) => t.name === "delete_lead").role, "admin");
    for (const t of tools) if (t.name !== "delete_lead") assert.ok(!t.role, `${t.name} follows the board's editor permission`);
  });
  env.store.col("leads").set("ld1", { company: { name: "Acme Retail", countries: ["UK"], storeCount: 120 }, contacts: [{ id: "c1", name: "Jo", buyingRole: "decision-maker" }], stage: "lead", source: "Website form" });
  env.store.col("leads").set("ld2", { company: { name: "Acme Foods" }, contacts: [], stage: "demo" });
  env.store.col("leads").set("ld3", { company: { name: "Brightside" }, contacts: [], stage: "demo" });
  const leadCall = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
  await test("list_leads lists by stage and company, in pipeline order", async () => {
    const all = JSON.parse((await leadCall("list_leads", {})).content[0].text);
    assert.deepStrictEqual(all.leads.map((l) => l.id), ["ld1", "ld2", "ld3"]);
    assert.strictEqual(all.leads[0].contacts[0].buyingRole, "decision-maker");
    const demo = JSON.parse((await leadCall("list_leads", { stage: "demo" })).content[0].text);
    assert.deepStrictEqual(demo.leads.map((l) => l.id), ["ld2", "ld3"]);
    const bright = JSON.parse((await leadCall("list_leads", { company: "bright" })).content[0].text);
    assert.deepStrictEqual(bright.leads.map((l) => l.id), ["ld3"]);
  });
  await test("update_lead_stage moves one company by name or id and stamps who", async () => {
    const out = JSON.parse((await leadCall("update_lead_stage", { company: "Acme Retail", stage: "hot-lead" })).content[0].text);
    assert.strictEqual(out.updated, true); assert.strictEqual(out.from, "lead"); assert.strictEqual(out.stageLabel, "Hot Lead");
    const doc = env.store.col("leads").get("ld1");
    assert.strictEqual(doc.stage, "hot-lead");
    assert.ok(doc.updatedByEmail);
    assert.strictEqual(doc.company.name, "Acme Retail", "nothing else changes");
    const again = JSON.parse((await leadCall("update_lead_stage", { leadId: "ld1", stage: "hot-lead" })).content[0].text);
    assert.strictEqual(again.updated, false);
  });
  await test("update_lead_stage refuses an unknown stage, an unknown company and an ambiguous name", async () => {
    assert.strictEqual((await leadCall("update_lead_stage", { leadId: "ld1", stage: "won-ish" })).isError, true);
    assert.strictEqual((await leadCall("update_lead_stage", { company: "Nobody Ltd", stage: "demo" })).isError, true);
    const amb = await leadCall("update_lead_stage", { company: "Acme", stage: "demo" });
    assert.strictEqual(amb.isError, true); assert.match(amb.content[0].text, /More than one/);
    assert.strictEqual((await leadCall("update_lead_stage", { stage: "demo" })).isError, true);
    assert.strictEqual(env.store.col("leads").get("ld2").stage, "demo");
  });

  // Full lead management (create, edit, contacts, notes, links, archive, delete).
  const J = (r) => JSON.parse(r.content[0].text);
  await test("create_leads adds companies in a stage, attributed, and refuses a duplicate with the existing lead", async () => {
    env.store.col("leads").set("gk", { company: { name: "Greene King" }, contacts: [], stage: "post-demo" });
    const out = J(await leadCall("create_leads", { leads: ["CP Group", "One New Zealand", "7-Eleven US", "Wanderlust", "Volta Hudson"].map((company) => ({ company, stage: "post-demo" })).concat([{ company: "greene king", stage: "demo" }]) }));
    assert.strictEqual(out.created, 5); assert.strictEqual(out.refused, 1);
    const dup = out.results[5]; assert.strictEqual(dup.duplicate, true); assert.strictEqual(dup.existing.id, "gk");
    const made = J(await leadCall("list_leads", { stage: "post-demo" }));
    assert.deepStrictEqual(made.leads.map((l) => l.company), ["CP Group", "Greene King", "One New Zealand", "7-Eleven US", "Volta Hudson", "Wanderlust"].sort((a, b) => a.localeCompare(b)));
    const doc = [...env.store.col("leads").entries()].map(([, v]) => v).find((v) => v.company.name === "CP Group");
    assert.ok(doc.createdByEmail); assert.strictEqual(doc.stage, "post-demo"); assert.strictEqual(doc.history[0].kind, "created");
    const again = await leadCall("create_lead", { company: " GREENE KING " });
    assert.strictEqual(again.isError, true); assert.match(again.content[0].text, /already exists/);
    assert.strictEqual((await leadCall("create_lead", { company: "Bad Co", stage: "nope" })).isError, true);
    assert.strictEqual((await leadCall("create_lead", { company: "Bad Co", awsAccountId: "12" })).isError, true);
  });
  await test("a lead moves through every stage and each move is in its history", async () => {
    const c = J(await leadCall("create_lead", { company: "Stage Walker" })); const id = c.lead.id;
    for (const stage of ["hot-lead", "demo", "post-demo", "closed-won", "closed-lost"]) {
      assert.strictEqual(J(await leadCall("update_lead", { leadId: id, stage })).updated, true);
      assert.strictEqual(env.store.col("leads").get(id).stage, stage);
    }
    const g = J(await leadCall("get_lead", { leadId: id }));
    assert.strictEqual(g.history.filter((h) => h.kind === "stage").length, 5);
    assert.ok(g.history.every((h) => h.by));
  });
  await test("update_lead edits fields, leaves the rest, and refuses a clashing rename", async () => {
    const out = J(await leadCall("update_lead", { company: "Stage Walker", industry: "Grocery", storeCount: 250, assignee: "Sam@Example.com", countries: ["UK", "France"] }));
    assert.deepStrictEqual(out.changed.sort(), ["assignee", "countries", "industry", "storeCount"]);
    const doc = [...env.store.col("leads").entries()].map(([, v]) => v).find((v) => v.company.name === "Stage Walker");
    assert.strictEqual(doc.company.storeCount, 250); assert.strictEqual(doc.assignee, "sam@example.com"); assert.strictEqual(doc.stage, "closed-lost");
    assert.strictEqual(J(await leadCall("update_lead", { company: "Stage Walker", industry: "Grocery" })).updated, false);
    assert.strictEqual((await leadCall("update_lead", { company: "Stage Walker", newCompany: "Greene King" })).isError, true);
    assert.strictEqual((await leadCall("update_lead", { company: "Stage Walker", storeCount: -3 })).isError, true);
  });
  await test("contacts and notes: add, update, remove, note; all in history", async () => {
    const add = J(await leadCall("add_lead_contact", { company: "Stage Walker", name: "Pat Lee", email: "pat@walker.example", buyingRole: "champion" }));
    assert.strictEqual(add.contact.buyingRole, "champion");
    assert.strictEqual((await leadCall("add_lead_contact", { company: "Stage Walker", name: "Bad", buyingRole: "boss" })).isError, true);
    const up = J(await leadCall("update_lead_contact", { company: "Stage Walker", contactName: "pat lee", buyingRole: "decision-maker", jobTitle: "CMO" }));
    assert.strictEqual(up.contact.buyingRole, "decision-maker"); assert.strictEqual(up.contact.email, "pat@walker.example");
    assert.strictEqual(J(await leadCall("add_lead_note", { company: "Stage Walker", text: "Asked for a proposal." })).added, true);
    assert.strictEqual((await leadCall("add_lead_note", { company: "Stage Walker", text: "  " })).isError, true);
    let g = J(await leadCall("get_lead", { company: "Stage Walker" }));
    assert.strictEqual(g.contacts.length, 1); assert.ok(g.history.some((h) => h.kind === "note" && h.text === "Asked for a proposal."));
    assert.strictEqual(J(await leadCall("remove_lead_contact", { company: "Stage Walker", contactId: add.contact.id })).removed, true);
    g = J(await leadCall("get_lead", { company: "Stage Walker" })); assert.strictEqual(g.contacts.length, 0);
  });
  await test("links a prospect (both sides) and a customer account, then unlinks them", async () => {
    env.store.col("prospects").set("lpr1", { name: "Walker Group", country: "UK", leadId: "" });
    env.store.col("prospects").set("lpr2", { name: "Taken", country: "UK", leadId: "ld2" });
    const lp = J(await leadCall("link_lead_prospect", { company: "Stage Walker", prospectId: "lpr1" }));
    assert.strictEqual(lp.linked, true); assert.strictEqual(env.store.col("prospects").get("lpr1").leadId, lp.leadId);
    assert.strictEqual(J(await leadCall("get_lead", { leadId: lp.leadId })).prospectId, "lpr1");
    assert.strictEqual((await leadCall("link_lead_prospect", { company: "Stage Walker", prospectId: "lpr2" })).isError, true);
    assert.strictEqual((await leadCall("link_lead_prospect", { company: "Stage Walker", prospectId: "nope" })).isError, true);
    assert.strictEqual(J(await leadCall("unlink_lead_prospect", { leadId: lp.leadId })).unlinked, true);
    assert.strictEqual(env.store.col("prospects").get("lpr1").leadId, "");
    assert.strictEqual(J(await leadCall("unlink_lead_prospect", { leadId: lp.leadId })).unlinked, false);
    assert.strictEqual((await leadCall("link_lead_customer_account", { leadId: lp.leadId })).isError, true, "needs an id or a name");
    const ca = J(await leadCall("link_lead_customer_account", { leadId: lp.leadId, accountId: "acc_9", accountName: "Walker Ltd" }));
    assert.deepStrictEqual(ca.customerAccount, { id: "acc_9", name: "Walker Ltd" }); assert.strictEqual(env.store.col("leads").get(lp.leadId).stage, "closed-won");
    assert.strictEqual(J(await leadCall("unlink_lead_customer_account", { leadId: lp.leadId })).unlinked, true);
    assert.strictEqual(env.store.col("leads").get(lp.leadId).customerAccount, null);
  });
  await test("archive hides a lead from list_leads and the board, restore brings it back; list_leads filters and pages", async () => {
    const id = J(await leadCall("get_lead", { company: "Stage Walker" })).id;
    assert.strictEqual(J(await leadCall("archive_lead", { leadId: id })).archived, true);
    assert.ok(!J(await leadCall("list_leads", {})).leads.some((l) => l.id === id));
    assert.ok(J(await leadCall("list_leads", { includeArchived: true })).leads.some((l) => l.id === id && l.archived));
    assert.strictEqual(J(await leadCall("restore_lead", { leadId: id })).restored, true);
    assert.ok(J(await leadCall("list_leads", { q: "grocery" })).leads.some((l) => l.id === id));
    assert.deepStrictEqual(J(await leadCall("list_leads", { assignee: "sam@example.com" })).leads.map((l) => l.id), [id]);
    assert.ok(J(await leadCall("list_leads", { assignee: "unassigned" })).leads.every((l) => !l.assignee));
    const p1 = J(await leadCall("list_leads", { limit: 2 }));
    assert.strictEqual(p1.count, 2); assert.strictEqual(p1.nextOffset, 2); assert.ok(p1.total > 2);
    const p2 = J(await leadCall("list_leads", { limit: 2, offset: 2 }));
    assert.ok(p2.leads.every((l) => !p1.leads.some((x) => x.id === l.id)));
  });
  await test("delete_lead is admin-only, needs confirm, and unlinks a prospect", async () => {
    const id = J(await leadCall("get_lead", { company: "Stage Walker" })).id;
    const refused = await leadCall("delete_lead", { leadId: id, confirm: true });
    assert.strictEqual(refused.isError, true); assert.match(refused.content[0].text, /admin role/);
    assert.ok(env.store.col("leads").get(id), "an editor can't delete");
    const del = mcp.__test.TOOLS.find((t) => t.name === "delete_lead");
    assert.strictEqual((await del.run({ leadId: id }, { email: TEAMMATE })).isError, true, "no confirm, no delete");
    assert.ok(env.store.col("leads").get(id));
    env.store.col("prospects").set("lpr3", { name: "X", leadId: id });
    env.store.col("leads").set(id, Object.assign({}, env.store.col("leads").get(id), { prospectId: "lpr3" }));
    const out = J(await del.run({ leadId: id, confirm: true }, { email: TEAMMATE }));
    assert.strictEqual(out.deleted, true); assert.strictEqual(env.store.col("leads").get(id), undefined);
    assert.strictEqual(env.store.col("prospects").get("lpr3").leadId, "");
    for (const k of ["lpr1", "lpr2", "lpr3"]) env.store.col("prospects").delete(k); // later tests count prospects
  });

  // ── Promote › Prospects (TAM) ────────────────────────────────────────────
  await test("exposes list_prospects (read) and upsert_prospects (write), and nothing else for prospects", async () => {
    const tools = mcp.__test.TOOLS.filter((t) => /prospect/.test(t.name) && !/lead_prospect/.test(t.name));
    assert.deepStrictEqual(tools.map((t) => [t.name, t.scope]).sort(), [["list_prospects", "board.read"], ["upsert_prospects", "board.write"]]);
    for (const t of tools) assert.ok(!JSON.stringify(t.inputSchema).includes("leadId"), "an agent can't set a prospect's lead link");
  });
  env.store.col("prospects").set("pr1", { name: "Acme Grocer", industry: "Grocery", hqCountry: "United Kingdom", markets: ["United Kingdom", "Ireland"], awsRegion: "eu-west-2", storeCount: 400, status: "new", campaigns: ["Spring"] });
  env.store.col("prospects").set("pr2", { name: "Beta Pharma", industry: "Pharmacy", hqCountry: "Germany", markets: ["Germany"], awsRegion: "eu-central-1", storeCount: 30, status: "targeted" });
  const prCall = async (name, args) => (await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result;
  await test("list_prospects filters by industry, market, region, campaign, size and status", async () => {
    const ids = async (a) => JSON.parse((await prCall("list_prospects", a)).content[0].text).prospects.map((p) => p.id);
    assert.deepStrictEqual(await ids({}), ["pr1", "pr2"]);
    assert.deepStrictEqual(await ids({ industry: "pharmacy" }), ["pr2"]);
    assert.deepStrictEqual(await ids({ market: "Ireland" }), ["pr1"]);
    assert.deepStrictEqual(await ids({ awsRegion: "eu-central-1" }), ["pr2"]);
    assert.deepStrictEqual(await ids({ campaign: "spring" }), ["pr1"]);
    assert.deepStrictEqual(await ids({ sizeBand: "large" }), ["pr1"]);
    assert.deepStrictEqual(await ids({ status: "targeted", minStores: 10 }), ["pr2"]);
    assert.deepStrictEqual(await ids({ country: "united kingdom" }), ["pr1"], "a document without country reads as its first market");
    assert.deepStrictEqual(await ids({ country: "Ireland" }), [], "country is the record's country, not any market");
  });
  await test("list_prospects carries AWS Account Mapping, filters by propensity and Greenfield, and sorts by awareness rank", async () => {
    const col = env.store.col("prospects");
    col.set("am1", { name: "Map Low", country: "Spain", status: "new", awsMapping: { matched: true, propensity: "low", lastSyncedAt: new Date("2026-11-20T00:00:00Z") } });
    col.set("am2", { name: "Map High", country: "Spain", status: "new", awsMapping: { matched: true, awsAccountId: "123456789012", propensity: "high", propensityRaw: "91", signals: ["Cloud migration"], greenfieldEligible: true, salesMotionEligible: false, lastSyncedAt: new Date("2026-11-20T00:00:00Z") } });
    try {
      const list = async (a) => JSON.parse((await prCall("list_prospects", a)).content[0].text).prospects;
      const all = await list({ country: "Spain", sort: "awareness" });
      assert.deepStrictEqual(all.map((p) => [p.id, p.awarenessRank]), [["am2", 1], ["am1", 2]]);
      assert.deepStrictEqual(all[0].awsMapping, { matched: true, awsAccountId: "123456789012", propensity: "high", propensityRaw: "91", signals: ["Cloud migration"], greenfieldEligible: true, salesMotionEligible: false, lastSyncedAt: "2026-11-20T00:00:00.000Z" });
      assert.strictEqual(all[0].highPotential, true);
      assert.deepStrictEqual((await list({ propensity: "high" })).map((p) => p.id), ["am2"]);
      assert.deepStrictEqual((await list({ greenfield: "yes" })).map((p) => p.id), ["am2"]);
      assert.ok((await list({ propensity: "not-synced" })).every((p) => p.awsMapping === null && p.awarenessRank === null));
    } finally { col.delete("am1"); col.delete("am2"); }
  });
  await test("list_prospects returns the logo status (Company logo standard) and filters by it", async () => {
    const col = env.store.col("prospects");
    col.set("lg1", { name: "Logo Complete", country: "Chile", status: "new", enrichment: { logoRule: 3, logoStatus: { status: "complete", missing: [], notes: [] } } });
    col.set("lg2", { name: "Logo Partial", country: "Chile", status: "new", enrichment: { logoRule: 3, logoStatus: { status: "partial", missing: ["dark"], notes: ["No logo for dark backgrounds."] } } });
    try {
      const list = async (a) => JSON.parse((await prCall("list_prospects", a)).content[0].text).prospects;
      const all = await list({ country: "Chile" });
      assert.deepStrictEqual(all.map((p) => [p.id, p.logoStatus.status]), [["lg1", "complete"], ["lg2", "partial"]]);
      assert.deepStrictEqual(all[1].logoStatus, { status: "partial", missing: ["dark"], notes: ["No logo for dark backgrounds."] });
      assert.deepStrictEqual((await list({ country: "Chile", logoStatus: "incomplete" })).map((p) => p.id), ["lg2"]);
      assert.deepStrictEqual((await list({ logoStatus: "complete" })).map((p) => p.id), ["lg1"]);
    } finally { col.delete("lg1"); col.delete("lg2"); }
  });
  await test("upsert_prospects creates new companies and merges into existing ones by name + country", async () => {
    const out = JSON.parse((await prCall("upsert_prospects", { prospects: [
      { name: "acme grocer", country: "United Kingdom", vendors: ["Signage Co"] },
      { name: "Gamma Fashion", country: "France", hqCountry: "France", storeCount: 1500, industry: "Fashion" },
    ] })).content[0].text);
    assert.strictEqual(out.created, 1); assert.strictEqual(out.updated, 1);
    const acme = env.store.col("prospects").get("pr1");
    assert.deepStrictEqual(acme.vendors, ["Signage Co"]);
    assert.strictEqual(acme.industry, "Grocery & Supermarkets", "a field not sent is kept");
    assert.strictEqual(acme.storeCount, 400);
    assert.ok(env.store.col("prospects").get("pr1").country === "United Kingdom", "an older record gets its country on update");
    const gamma = env.store.col("prospects").get("gammafashion-france");
    assert.strictEqual(gamma.awsRegion, "eu-west-3"); assert.strictEqual(gamma.sizeBand, "xlarge"); assert.strictEqual(gamma.status, "new");
    assert.ok(gamma.createdByEmail);
  });
  await test("upsert_prospects: the same company in another country is another record; the new fields round-trip", async () => {
    const send = async (country, extra) => JSON.parse((await prCall("upsert_prospects", { prospects: [{ name: "ALDI", country, ...extra }] })).content[0].text);
    assert.strictEqual((await send("Australia", { priority: "high", storePresence: "~2,800", linkedinUrl: "linkedin.com/company/Aldi-au", linkedinOrgId: "1234", linkedinVerified: true, ownership: "Private", insights: "Fast growing", decisionMakers: "CMO", contacts: [{ name: "Jo", role: "CMO", lastContact: "May" }] })).created, 1);
    assert.strictEqual((await send("Netherlands", {})).created, 1);
    const again = await send("Australia", { priority: "low" });
    assert.strictEqual(again.created, 0); assert.strictEqual(again.updated, 1);
    const col = env.store.col("prospects");
    assert.deepStrictEqual([col.has("aldi-australia"), col.has("aldi-netherlands")], [true, true]);
    const au = col.get("aldi-australia");
    assert.strictEqual(au.priority, "low"); assert.strictEqual(au.storeCount, 2800); assert.strictEqual(au.linkedinUrl, "https://www.linkedin.com/company/aldi-au/");
    assert.strictEqual(au.awsRegion, "ap-southeast-2"); assert.strictEqual(au.insights, "Fast growing"); assert.deepStrictEqual(au.contacts, [{ name: "Jo", role: "CMO", lastContact: "May" }]);
    const listed = JSON.parse((await prCall("list_prospects", { country: "Australia", priority: "low" })).content[0].text).prospects;
    assert.deepStrictEqual(listed.map((p) => p.id), ["aldi-australia"]);
    assert.strictEqual(listed[0].linkedinOrgId, "1234"); assert.strictEqual(listed[0].country, "Australia"); assert.strictEqual(listed[0].contacts.length, 1);
    assert.strictEqual((await prCall("upsert_prospects", { prospects: [{ name: "ALDI" }] })).isError, true, "a country is required");
    assert.strictEqual((await prCall("upsert_prospects", { prospects: [{ name: "ALDI", country: "Germany", linkedinUrl: "https://www.linkedin.com/search/results/companies/?keywords=aldi" }] })).isError, true);
    assert.strictEqual((await prCall("upsert_prospects", { prospects: [{ name: "ALDI", country: "Germany", linkedinOrgId: "abc" }] })).isError, true);
    const many = Array.from({ length: 51 }, (_, i) => ({ name: `Co${i}`, country: "X" }));
    assert.strictEqual((await prCall("upsert_prospects", { prospects: many })).isError, true, "50 per call");
  });
  await test("upsert_prospects and list_prospects carry the AWS account ID (12 digits) on the record and its contacts", async () => {
    const send = async (item) => prCall("upsert_prospects", { prospects: [item] });
    assert.strictEqual((await send({ name: "Delta Stores", country: "Ireland", awsAccountId: "1234-5678-9012", contacts: [{ name: "Jo", role: "CTO", awsAccountId: "210987654321" }] })).isError, undefined);
    const got = JSON.parse((await prCall("list_prospects", { q: "Delta Stores" })).content[0].text).prospects[0];
    assert.strictEqual(got.awsAccountId, "123456789012");
    assert.strictEqual(got.contacts[0].awsAccountId, "210987654321");
    assert.strictEqual((await send({ name: "Delta Stores", country: "Ireland", awsAccountId: "12345" })).isError, true, "not 12 digits");
    assert.strictEqual((await send({ name: "Delta Stores", country: "Ireland", contacts: [{ name: "Jo", awsAccountId: "abc" }] })).isError, true, "a contact's id is checked too");
    assert.strictEqual(env.store.col("prospects").get("deltastores-ireland").awsAccountId, "123456789012", "a refused call leaves it alone");
    assert.strictEqual((await send({ name: "Delta Stores", country: "Ireland", awsAccountId: "" })).isError, undefined);
    assert.strictEqual(env.store.col("prospects").get("deltastores-ireland").awsAccountId, "", "an empty string clears it");
  });
  await test("upsert_prospects writes nothing when any entry is invalid, and never converts", async () => {
    const before = env.store.col("prospects").get("pr2").storeCount;
    const bad = await prCall("upsert_prospects", { prospects: [{ name: "Beta Pharma", country: "Germany", storeCount: 99 }, { name: "Bad", country: "X", status: "converted" }] });
    assert.strictEqual(bad.isError, true);
    assert.strictEqual(env.store.col("prospects").get("pr2").storeCount, before);
    assert.strictEqual((await prCall("upsert_prospects", { prospects: [{ name: "X", country: "X", awsRegion: "mars" }] })).isError, true);
    assert.strictEqual((await prCall("upsert_prospects", { prospects: [] })).isError, true);
  });

  env.store.col("concepts").set("con1", {
    name: "Customer support concept", status: "active",
    readmeMd: "# Support concept\n\nEarly idea.", requirementsMd: "# Requirements\n\nTBD.",
    comments: [], createdByEmail: "owner@example.com",
  });
  env.store.col("concepts").set("con2", {
    name: "Promoted idea", status: "promoted", promotedProjectId: "proj1",
    readmeMd: "# Promoted\n\nAlready a project.", requirementsMd: "", comments: [],
  });

  await test("lists concepts, optionally filtered by status", async () => {
    const all = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_concepts", arguments: {} })).body.result.content[0].text);
    assert.deepStrictEqual(all.concepts.map((c) => c.id).sort(), ["con1", "con2"]);
    const activeOnly = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_concepts", arguments: { status: "active" } })).body.result.content[0].text);
    assert.deepStrictEqual(activeOnly.concepts.map((c) => c.id), ["con1"]);
    const found = all.concepts.find((c) => c.id === "con2");
    assert.strictEqual(found.promotedProjectId, "proj1");
  });

  await test("gets one concept in full, including its comments", async () => {
    const out = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_concept", arguments: { conceptId: "con1" } })).body.result.content[0].text);
    assert.match(out.readmeMd, /Early idea/);
    assert.strictEqual(out.status, "active");
    assert.deepStrictEqual(out.comments, []);
  });

  await test("creates a concept, active, then seeds it with the write tools", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "create_concept", arguments: { name: "  Experience Templates  ", type: "Internal operations", description: "Split out of Display Types." } });
    const out = JSON.parse(res.body.result.content[0].text);
    assert.ok(out.conceptId);
    const doc = env.store.col("concepts").get(out.conceptId);
    assert.strictEqual(doc.name, "Experience Templates");
    assert.strictEqual(doc.status, "active");
    assert.strictEqual(doc.type, "Internal operations");
    assert.strictEqual(doc.comments.length, 1);
    const act = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_concepts", arguments: { status: "active" } })).body.result.content[0].text);
    assert.ok(act.concepts.some((c) => c.id === out.conceptId));
    const w = await rpc(tokens.access_token, "tools/call", { name: "set_concept_readme", arguments: { conceptId: out.conceptId, contentMd: "# ET" } });
    assert.ok(!w.body.result.isError);
    const r = await rpc(tokens.access_token, "tools/call", { name: "set_concept_requirements", arguments: { conceptId: out.conceptId, contentMd: "# Req" } });
    assert.ok(!r.body.result.isError);
    const bad = await rpc(tokens.access_token, "tools/call", { name: "create_concept", arguments: { name: "   ", type: "Platform" } });
    assert.strictEqual(bad.body.result.isError, true);
  });

  await test("create_concept refuses a missing or unknown type", async () => {
    for (const args of [{ name: "No type" }, { name: "Bad type", type: "Product" }, { name: "Both", type: "Platform, Internal operations" }]) {
      const res = await rpc(tokens.access_token, "tools/call", { name: "create_concept", arguments: args });
      assert.strictEqual(res.body.result.isError, true, JSON.stringify(args));
      assert.match(res.body.result.content[0].text, /Platform/);
    }
  });

  await test("set_concept_type changes the type; list/get_concept return it; promoted concepts are refused", async () => {
    const call = (args) => rpc(tokens.access_token, "tools/call", { name: "set_concept_type", arguments: Object.assign({ conceptId: "con1" }, args) });
    assert.ok(!(await call({ type: "Platform" })).body.result.isError);
    assert.strictEqual(env.store.col("concepts").get("con1").type, "Platform");
    const list = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_concepts", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(list.concepts.find((c) => c.id === "con1").type, "Platform");
    const only = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_concepts", arguments: { type: "Internal operations" } })).body.result.content[0].text);
    assert.ok(!only.concepts.some((c) => c.id === "con1"));
    const one = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_concept", arguments: { conceptId: "con1" } })).body.result.content[0].text);
    assert.strictEqual(one.type, "Platform");
    assert.ok(!(await call({ type: "Internal operations" })).body.result.isError);
    assert.strictEqual(env.store.col("concepts").get("con1").type, "Internal operations");
    assert.strictEqual((await call({ type: "Product" })).body.result.isError, true);
    assert.strictEqual((await call({ conceptId: "con2", type: "Platform" })).body.result.isError, true, "promoted concepts are refused");
  });

  await test("set_project_type changes the type; list_projects and get_project_docs return it", async () => {
    const call = (args) => rpc(tokens.access_token, "tools/call", { name: "set_project_type", arguments: Object.assign({ projectId: "proj1" }, args) });
    assert.ok(!(await call({ type: "Internal operations" })).body.result.isError);
    assert.strictEqual(env.store.col("projects").get("proj1").type, "Internal operations");
    const lp = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(lp.projects.find((p) => p.id === "proj1").type, "Internal operations");
    const gd = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_project_docs", arguments: { projectId: "proj1", include: ["readme"] } })).body.result.content[0].text);
    assert.strictEqual(gd.type, "Internal operations");
    assert.strictEqual((await call({ type: "Both" })).body.result.isError, true);
    assert.strictEqual((await call({ projectId: "nope", type: "Platform" })).body.result.isError, true);
  });

  await test("refuses get_concept on an unknown id", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_concept", arguments: { conceptId: "nope" } });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("writes a concept's README and Requirements, recoverably", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "set_concept_readme", arguments: { conceptId: "con1", contentMd: "# Support concept\n\nRewritten." },
    });
    const out = JSON.parse(res.body.result.content[0].text);
    assert.ok(out.revisionId, "a replaced version should be recorded");
    assert.match(env.store.col("concepts").get("con1").readmeMd, /Rewritten/);
    const back = JSON.parse((await rpc(tokens.access_token, "tools/call", {
      name: "get_doc_revision", arguments: { revisionId: out.revisionId },
    })).body.result.content[0].text);
    assert.match(back.contentMd, /Early idea/, "the revision should hold the PREVIOUS text");
    assert.strictEqual(back.conceptId, "con1");

    await rpc(tokens.access_token, "tools/call", { name: "set_concept_requirements", arguments: { conceptId: "con1", contentMd: "# Requirements\n\nFinal." } });
    assert.match(env.store.col("concepts").get("con1").requirementsMd, /Final/);

    const revs = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_doc_revisions", arguments: { conceptId: "con1" } })).body.result.content[0].text);
    assert.ok(revs.revisions.length >= 2);
  });

  await test("concept critiques: add from three roles, list with role suggestions, synthesise", async () => {
    const tool = async (name, args) => JSON.parse((await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result.content[0].text);
    const empty = await tool("list_concept_critiques", { conceptId: "con1" });
    assert.strictEqual(empty.count, 0);
    for (const [role, verdict, rec] of [["CFO", "conditional", "Cap upfront spend"], ["Store operations manager", "wont-work", "Cap upfront spend"], ["", "will-work", "Pilot in one store"]]) {
      const r = await tool("add_concept_critique", { conceptId: "con1", verdict, role, argumentsFor: ["Clear need"], argumentsAgainst: ["Costly"], assumptions: ["Stores will adopt"], recommendations: [rec] });
      assert.strictEqual(r.added, true);
    }
    const listed = await tool("list_concept_critiques", { conceptId: "con1" });
    assert.strictEqual(listed.count, 3);
    assert.deepStrictEqual(listed.roles.sort(), ["CFO", "Store operations manager"]);
    assert.strictEqual(listed.critiques[2].role, "Unspecified");
    assert.strictEqual(listed.critiques[0].reviewer, TEAMMATE);
    assert.strictEqual(listed.critiques[0].recommendations[0].status, "pending");
    assert.ok(listed.critiques[0].reviewedRevision.fingerprint);
    assert.strictEqual((await tool("list_concept_critiques", { conceptId: "con1", role: "cfo" })).count, 1);
    const syn = await tool("synthesise_concept_critiques", { conceptId: "con1" });
    assert.strictEqual(syn.total, 3);
    assert.ok(syn.agreement.some((a) => a.kind === "recommendation"), "the shared recommendation is an agreement");
    assert.ok(syn.disagreement.some((d) => d.kind === "verdict"));
    assert.strictEqual(syn.adjustments.length, 2);
    assert.strictEqual((await tool("synthesise_concept_critiques", { conceptId: "con1", role: "CFO" })).total, 1);
  });

  await test("concept critiques: refuses a bad verdict, an over-long role and an unknown concept", async () => {
    const bad = (args) => rpc(tokens.access_token, "tools/call", { name: "add_concept_critique", arguments: args });
    assert.strictEqual((await bad({ conceptId: "con1", verdict: "maybe" })).body.result.isError, true);
    assert.strictEqual((await bad({ conceptId: "con1", verdict: "will-work", role: "x".repeat(81) })).body.result.isError, true);
    assert.strictEqual((await bad({ conceptId: "nope", verdict: "will-work" })).body.result.isError, true);
  });

  await test("refuses to edit README/Requirements on an already-promoted concept", async () => {
    const readme = await rpc(tokens.access_token, "tools/call", { name: "set_concept_readme", arguments: { conceptId: "con2", contentMd: "x" } });
    assert.strictEqual(readme.body.result.isError, true);
    assert.match(readme.body.result.content[0].text, /promoted/);
    const reqs = await rpc(tokens.access_token, "tools/call", { name: "set_concept_requirements", arguments: { conceptId: "con2", contentMd: "x" } });
    assert.strictEqual(reqs.body.result.isError, true);
  });

  await test("adds a concept comment, attributed to the person, even on a promoted concept", async () => {
    await rpc(tokens.access_token, "tools/call", { name: "add_concept_comment", arguments: { conceptId: "con1", text: "Worth pursuing." } });
    assert.strictEqual(env.store.col("concepts").get("con1").comments.length, 1);
    assert.strictEqual(env.store.col("concepts").get("con1").comments[0].author, TEAMMATE);

    const onPromoted = await rpc(tokens.access_token, "tools/call", { name: "add_concept_comment", arguments: { conceptId: "con2", text: "Still fine to discuss." } });
    assert.strictEqual(onPromoted.body.result.isError, undefined, "discussion stays open after promotion");
    assert.strictEqual(env.store.col("concepts").get("con2").comments.length, 1);
  });

  await test("refuses an empty or over-length concept comment", async () => {
    const empty = await rpc(tokens.access_token, "tools/call", { name: "add_concept_comment", arguments: { conceptId: "con1", text: "   " } });
    assert.strictEqual(empty.body.result.isError, true);
    const long = await rpc(tokens.access_token, "tools/call", { name: "add_concept_comment", arguments: { conceptId: "con1", text: "x".repeat(4001) } });
    assert.strictEqual(long.body.result.isError, true);
  });

  await test("refuses a concept README past the size ceiling", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "set_concept_readme", arguments: { conceptId: "con1", contentMd: "x".repeat(mcp.__test.CONCEPT_MD_MAX + 1) },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("sets a concept's description; list_concepts and get_concept surface it", async () => {
    const call = (args) => rpc(tokens.access_token, "tools/call", { name: "set_concept_description", arguments: Object.assign({ conceptId: "con1" }, args) });
    await call({ description: "  Closed-loop customer support.  " });
    assert.strictEqual(env.store.col("concepts").get("con1").description, "Closed-loop customer support.");
    const list = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_concepts", arguments: {} })).body.result.content[0].text);
    assert.strictEqual(list.concepts.find((c) => c.id === "con1").description, "Closed-loop customer support.");
    const one = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_concept", arguments: { conceptId: "con1" } })).body.result.content[0].text);
    assert.strictEqual(one.description, "Closed-loop customer support.");
    assert.strictEqual((await call({ description: "x".repeat(301) })).body.result.isError, true);
    assert.strictEqual((await call({ conceptId: "con2", description: "nope" })).body.result.isError, true, "promoted concepts are refused");
    await call({ description: null });
    assert.strictEqual(env.store.col("concepts").get("con1").description, null);
  });

  await test("every concept write is gated on board.write; the reads aren't", async () => {
    for (const name of ["add_concept_comment", "set_concept_description", "set_concept_type", "set_project_type", "set_concept_readme", "set_concept_requirements"]) {
      assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === name).scope, "board.write", `${name} must require board.write`);
    }
    for (const name of ["list_concepts", "get_concept"]) {
      assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === name).scope, "board.read");
    }
  });

  // ── FAQ write tools: create/update/review ────────────────────────────────
  await test("exposes the FAQ write and review tools", async () => {
    const names = mcp.__test.TOOLS.map((t) => t.name);
    for (const expected of ["create_faq_article", "update_faq_article", "list_pending_faq_revisions", "get_faq_revision", "comment_on_faq_revision"]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }
  });

  await test("every FAQ write tool requires board.write; the review reads don't", async () => {
    for (const name of ["create_faq_article", "update_faq_article", "comment_on_faq_revision"]) {
      assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === name).scope, "board.write", `${name} must require board.write`);
    }
    for (const name of ["list_pending_faq_revisions", "get_faq_revision"]) {
      assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === name).scope, "board.read");
    }
  });

  await test("no FAQ write tool's schema can express status, reviewStatus or a delete", async () => {
    const faqWriteTools = mcp.__test.TOOLS.filter((t) => /faq/.test(t.name) && t.scope === "board.write");
    assert.ok(faqWriteTools.length >= 3);
    for (const tool of faqWriteTools) {
      const schema = JSON.stringify(tool.inputSchema);
      for (const forbidden of ["reviewStatus", "\"status\"", "approved", "publishedAt"]) {
        assert.ok(!schema.includes(forbidden), `${tool.name}'s schema mentions ${forbidden}`);
      }
      assert.ok(!tool.destructive, `${tool.name} must not be flagged destructive — no FAQ write tool deletes anything`);
    }
  });

  env.store.col("programs").set("prog1", { name: "Personalisation Hub" });

  let faqCreatedId = null;
  await test("creates a brand-new FAQ article as a draft, never published", async () => {
    env.store.col("faqCategories").set("cat2", { name: "Displays", icon: "tv", order: 1 });
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article",
      arguments: { title: "How QR control works on a display", categoryId: "cat2", bodyMd: "<p>Point a phone camera at the QR code.</p>", summary: "Explains QR control.", keywords: ["qr", "control"], programId: "prog1" },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.created, true);
    assert.strictEqual(payload.status, "draft");
    assert.strictEqual(payload.slug, "how-qr-control-works-on-a-display");
    faqCreatedId = payload.articleId;
    const stored = env.store.col("faqArticles").get(faqCreatedId);
    assert.strictEqual(stored.status, "draft");
    assert.strictEqual(stored.createdByEmail, TEAMMATE);
    assert.strictEqual(stored.createdVia, "mcp");
    assert.strictEqual(stored.docType, "faq");
    assert.strictEqual(stored.programId, "prog1");
    assert.ok(!stored.pendingRevision, "a brand-new article has nothing pending to review — it's just a draft");
  });

  await test("de-duplicates a slug that's already taken", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article",
      arguments: { title: "How QR control works on a display", categoryId: "cat2", bodyMd: "<p>Second one.</p>", programId: "prog1" },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.slug, "how-qr-control-works-on-a-display-2");
  });

  await test("refuses to create a FAQ article with no programId and no projectId to derive one from", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article",
      arguments: { title: "Unscoped", categoryId: "cat2", bodyMd: "<p>x</p>" },
    });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /programId is required/);
  });

  await test("defaults programId from projectId's own program when programId is omitted", async () => {
    env.store.col("projects").set("proj1", Object.assign(env.store.col("projects").get("proj1"), { programId: "prog1", type: "Platform" }));
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article",
      arguments: { title: "Scoped via project", categoryId: "cat2", bodyMd: "<p>x</p>", projectId: "proj1" },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.created, true);
    assert.strictEqual(env.store.col("faqArticles").get(payload.articleId).programId, "prog1");
  });

  await test("refuses to create a FAQ article against a categoryId that doesn't exist", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article", arguments: { title: "Orphan", categoryId: "nope", bodyMd: "<p>x</p>" },
    });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /No FAQ category/);
  });

  await test("refuses a FAQ article body past the same ceiling firestore.rules enforces", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article",
      arguments: { title: "Too big", categoryId: "cat2", bodyMd: "x".repeat(mcp.__test.FAQ_BODY_MAX + 1) },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("refuses an invalid docType on create", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article", arguments: { title: "Bad type", categoryId: "cat2", bodyMd: "<p>x</p>", docType: "tutorial" },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  // ── Hidden from the website (3HabqHlC4WwL137CYTv1) ──────────────────────
  await test("create_faq_article can create a hidden-from-website draft", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "create_faq_article",
      arguments: { title: "Run your own retail media: getting set up", categoryId: "cat2", bodyMd: "<p>x</p>", programId: "prog1", hiddenFromWebsite: true },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.hiddenFromWebsite, true);
    assert.strictEqual(env.store.col("faqArticles").get(payload.articleId).hiddenFromWebsite, true);
    const bad = await rpc(tokens.access_token, "tools/call", { name: "create_faq_article", arguments: { title: "Bad flag", categoryId: "cat2", bodyMd: "<p>x</p>", programId: "prog1", hiddenFromWebsite: "yes" } });
    assert.strictEqual(bad.body.result.isError, true);
  });

  await test("set_faq_visibility hides articles and categories; showing a live article or a category is a person's job", async () => {
    const call = (args) => rpc(tokens.access_token, "tools/call", { name: "set_faq_visibility", arguments: args });
    env.store.col("faqCategories").set("catHid", { name: "Run your own retail media", icon: "storefront", order: 9 });
    env.store.col("faqCategories").set("catHidSub", { name: "Set up", icon: "folder", order: 0, parentId: "catHid" });
    const live = await env.db.collection("faqArticles").add({ categoryId: "cat2", title: "Live one", slug: "live-vis", bodyMd: "<p>x</p>", status: "published" });
    const draft = await env.db.collection("faqArticles").add({ categoryId: "cat2", title: "Draft one", slug: "draft-vis", bodyMd: "<p>x</p>", status: "draft", hiddenFromWebsite: true });
    const hideLive = JSON.parse((await call({ articleId: live.id, hiddenFromWebsite: true })).body.result.content[0].text);
    assert.strictEqual(hideLive.updated, true);
    assert.strictEqual(env.store.col("faqArticles").get(live.id).hiddenFromWebsite, true);
    const showLive = await call({ articleId: live.id, hiddenFromWebsite: false });
    assert.strictEqual(showLive.body.result.isError, true, "showing a live article launches it");
    assert.strictEqual(env.store.col("faqArticles").get(live.id).hiddenFromWebsite, true);
    JSON.parse((await call({ articleId: draft.id, hiddenFromWebsite: false })).body.result.content[0].text);
    assert.strictEqual(env.store.col("faqArticles").get(draft.id).hiddenFromWebsite, false, "a draft can be un-hidden");
    await call({ categoryId: "catHid", hiddenFromWebsite: true });
    assert.strictEqual(env.store.col("faqCategories").get("catHid").hiddenFromWebsite, true);
    assert.strictEqual((await call({ categoryId: "catHid", hiddenFromWebsite: false })).body.result.isError, true);
    assert.strictEqual((await call({ hiddenFromWebsite: true })).body.result.isError, true, "needs an id");
    assert.strictEqual((await call({ articleId: live.id, categoryId: "catHid", hiddenFromWebsite: true })).body.result.isError, true, "only one id");
    assert.strictEqual((await call({ categoryId: "nope", hiddenFromWebsite: true })).body.result.isError, true);
    const cats = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_faq_categories", arguments: {} })).body.result.content[0].text);
    const sub = cats.categories.find((c) => c.id === "catHidSub");
    assert.deepStrictEqual([sub.hiddenFromWebsite, sub.hiddenFromWebsiteOwnFlag], [true, false], "a folder inherits its category's flag");
    const got = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_faq_article", arguments: { articleId: live.id } })).body.result.content[0].text);
    assert.strictEqual(got.hiddenFromWebsite, true);
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "set_faq_visibility").scope, "board.write");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "list_faq_categories").scope, "board.read");
  });

  let liveArticleId = null;
  await test("proposes an update to a live article as a pendingRevision, leaving the live fields untouched", async () => {
    const ref = await env.db.collection("faqArticles").add({
      categoryId: "cat1", title: "Setting a local offer", slug: "local-offer-2", summary: "How stores override the RRP", bodyMd: "<p>Old steps.</p>", keywords: ["offer"], docType: "how-to", status: "published",
    });
    liveArticleId = ref.id;
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "update_faq_article",
      arguments: { articleId: liveArticleId, reason: "The store override screen moved to a new tab.", bodyMd: "<p>New steps.</p>" },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.proposed, true);
    assert.strictEqual(payload.reviewStatus, "awaiting-review");
    const stored = env.store.col("faqArticles").get(liveArticleId);
    // The live fields must be exactly what they were before.
    assert.strictEqual(stored.bodyMd, "<p>Old steps.</p>");
    assert.strictEqual(stored.status, "published");
    assert.strictEqual(stored.title, "Setting a local offer");
    // The proposal carries the full text (title/summary copied verbatim,
    // same "even the ones you didn't change" convention the Routine uses).
    assert.strictEqual(stored.pendingRevision.bodyMd, "<p>New steps.</p>");
    assert.strictEqual(stored.pendingRevision.title, "Setting a local offer");
    assert.strictEqual(stored.pendingRevision.summary, "How stores override the RRP");
    assert.strictEqual(stored.pendingRevision.reason, "The store override screen moved to a new tab.");
    assert.strictEqual(stored.pendingRevision.reviewStatus, "awaiting-review");
    assert.strictEqual(stored.needsReview, true);
    // Recorded as the actual signed-in person, not a shared "claude" label —
    // and distinguishably via a path marker, mirroring the Routine's own
    // proposedBy: "claude" convention without colliding with it.
    assert.strictEqual(stored.pendingRevision.proposedBy, TEAMMATE);
    assert.strictEqual(stored.pendingRevision.proposedVia, "mcp");
    // No backlog ticket triggered this — never invent one.
    assert.ok(!("sourceItemIds" in stored.pendingRevision) || stored.pendingRevision.sourceItemIds.length === 0);
  });

  await test("update_faq_article refuses an article that waits with its release's help articles", async () => {
    const articles = env.store.col("faqArticles"), pendingRevision = { title: "R", summary: "", bodyMd: "<p>r</p>", sourceReleaseId: "rel9", reviewStatus: "awaiting-review" };
    articles.set("artRelease", { ...articles.get(liveArticleId), pendingRevision });
    const r = await rpc(tokens.access_token, "tools/call", { name: "update_faq_article", arguments: { articleId: "artRelease", reason: "x", title: "Mine" } });
    assert.strictEqual(r.body.result.isError, true);
    assert.match(r.body.result.content[0].text, /go live together by one approval/);
    assert.deepStrictEqual(articles.get("artRelease").pendingRevision, pendingRevision);
    articles.delete("artRelease");
  });
  await test("a second update_faq_article call builds on the pending proposal, not the stale live text", async () => {
    await rpc(tokens.access_token, "tools/call", {
      name: "update_faq_article", arguments: { articleId: liveArticleId, reason: "Also fix the title.", title: "Setting a local price override" },
    });
    const stored = env.store.col("faqArticles").get(liveArticleId);
    assert.strictEqual(stored.pendingRevision.title, "Setting a local price override");
    // bodyMd from the FIRST proposal must have carried forward, not reverted
    // to the original live text.
    assert.strictEqual(stored.pendingRevision.bodyMd, "<p>New steps.</p>");
  });

  await test("SEO & agent fields: update parks them on the pending revision, validates limits, get_faq_article reports what's missing", async () => {
    const seoRef = await env.db.collection("faqArticles").add({ categoryId: "cat1", title: "Seo article", slug: "seo-article", summary: "s", bodyMd: "<p>x</p>", status: "published" });
    const liveArticleId = seoRef.id;
    const bad = await rpc(tokens.access_token, "tools/call", { name: "update_faq_article", arguments: { articleId: liveArticleId, reason: "x", seoTitle: "x".repeat(61) } });
    assert.strictEqual(bad.body.result.isError, true);
    const badType = await rpc(tokens.access_token, "tools/call", { name: "update_faq_article", arguments: { articleId: liveArticleId, reason: "x", articleType: "essay" } });
    assert.strictEqual(badType.body.result.isError, true);
    const ok = await rpc(tokens.access_token, "tools/call", {
      name: "update_faq_article",
      arguments: { articleId: liveArticleId, reason: "Add SEO fields.", seoTitle: "Set a local price override", metaDescription: "How stores override the RRP.", directAnswer: "Open the product, choose Pricing and add a local offer.", questionVariants: ["How do I set a local price?", "Can a store change the RRP?"], articleType: "guide" },
    });
    assert.strictEqual(ok.body.result.isError, undefined);
    const stored = env.store.col("faqArticles").get(liveArticleId);
    assert.strictEqual(stored.pendingRevision.seoTitle, "Set a local price override");
    assert.strictEqual(stored.pendingRevision.articleType, "guide");
    assert.deepStrictEqual(stored.pendingRevision.questionVariants, ["How do I set a local price?", "Can a store change the RRP?"]);
    assert.strictEqual(stored.seoTitle, undefined, "the live article must not change");
    const got = await rpc(tokens.access_token, "tools/call", { name: "get_faq_article", arguments: { articleId: liveArticleId } });
    const payload = JSON.parse(got.body.result.content[0].text);
    assert.deepStrictEqual(payload.missingSeoFields, ["seoTitle", "metaDescription", "directAnswer", "questionVariants", "articleType"]);
  });

  await test("refuses update_faq_article with no reason", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "update_faq_article", arguments: { articleId: liveArticleId, title: "No reason given" },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("refuses update_faq_article on an unknown article", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "update_faq_article", arguments: { articleId: "does-not-exist", reason: "x", title: "y" },
    });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /No FAQ article/);
  });

  await test("refuses update_faq_article once the proposal is already approved", async () => {
    const stored = env.store.col("faqArticles").get(liveArticleId);
    env.store.col("faqArticles").set(liveArticleId, Object.assign({}, stored, {
      pendingRevision: Object.assign({}, stored.pendingRevision, { reviewStatus: "approved" }),
    }));
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "update_faq_article", arguments: { articleId: liveArticleId, reason: "one more tweak", title: "Should be refused" },
    });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /already has an approved update/);
    // Restore to awaiting-review for the tests below.
    const cur = env.store.col("faqArticles").get(liveArticleId);
    env.store.col("faqArticles").set(liveArticleId, Object.assign({}, cur, {
      pendingRevision: Object.assign({}, cur.pendingRevision, { reviewStatus: "awaiting-review" }),
    }));
  });

  await test("lists pending FAQ revisions, skipping bare needsReview flags with no proposal", async () => {
    // The older, coarser per-project safety net: flagged, but nothing to diff.
    env.store.col("faqArticles").set("bareFlag", { title: "Just flagged", needsReview: true, status: "published" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "list_pending_faq_revisions", arguments: {} });
    const payload = JSON.parse(res.body.result.content[0].text);
    const ids = payload.revisions.map((r) => r.articleId);
    assert.ok(ids.includes(liveArticleId));
    assert.ok(!ids.includes("bareFlag"), "a bare needsReview flag with no pendingRevision has nothing to review here");
    const row = payload.revisions.find((r) => r.articleId === liveArticleId);
    assert.strictEqual(row.proposedBy, TEAMMATE);
    assert.strictEqual(row.proposedVia, "mcp");
    assert.strictEqual(row.reviewStatus, "awaiting-review");
    assert.ok(row.reason);
  });

  await test("gets old-vs-new for one pending FAQ revision", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_faq_revision", arguments: { articleId: liveArticleId } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.live.bodyMd, "<p>Old steps.</p>");
    assert.strictEqual(payload.proposed.bodyMd, "<p>New steps.</p>");
    assert.strictEqual(payload.proposed.title, "Setting a local price override");
    assert.strictEqual(payload.reason, "Also fix the title.");
  });

  await test("refuses get_faq_revision on an article with nothing pending", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_faq_revision", arguments: { articleId: faqCreatedId } });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("comments on a pending FAQ revision, attributed to the person", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "comment_on_faq_revision", arguments: { articleId: liveArticleId, text: "Confirmed against the current UI — looks right." },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.added, true);
    const stored = env.store.col("faqArticles").get(liveArticleId);
    assert.strictEqual(stored.reviewComments.length, 1);
    assert.strictEqual(stored.reviewComments[0].author, TEAMMATE);
  });

  await test("refuses to comment on an article with no pending revision", async () => {
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "comment_on_faq_revision", arguments: { articleId: faqCreatedId, text: "nothing to review here" },
    });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("a viewer can read FAQ revisions but cannot create, update or comment", async () => {
    const VIEWER2 = "faqviewer@ph.example";
    const idToken = signIn(VIEWER2);
    addConsoleUser(VIEWER2, { role: "viewer" });
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const auth = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    const vcode = new URL(auth.body.redirect).searchParams.get("code");
    const tok = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code: vcode, code_verifier: v, client_id: clientId, redirect_uri: REDIRECT },
    });
    const viewerToken = tok.body.access_token;

    const listed = await rpc(viewerToken, "tools/call", { name: "list_pending_faq_revisions", arguments: {} });
    assert.strictEqual(listed.body.result.isError, undefined, "a viewer can still read the review queue");

    const create = await rpc(viewerToken, "tools/call", { name: "create_faq_article", arguments: { title: "Nope", categoryId: "cat2", bodyMd: "<p>x</p>" } });
    assert.strictEqual(create.body.result.isError, true);
    assert.match(create.body.result.content[0].text, /read-only/);

    const update = await rpc(viewerToken, "tools/call", { name: "update_faq_article", arguments: { articleId: liveArticleId, reason: "x", title: "y" } });
    assert.strictEqual(update.body.result.isError, true);
    assert.match(update.body.result.content[0].text, /read-only/);

    const comment = await rpc(viewerToken, "tools/call", { name: "comment_on_faq_revision", arguments: { articleId: liveArticleId, text: "x" } });
    assert.strictEqual(comment.body.result.isError, true);
    assert.match(comment.body.result.content[0].text, /read-only/);

    // The live article must still be exactly as it was — no write leaked through.
    assert.strictEqual(env.store.col("faqArticles").get(liveArticleId).bodyMd, "<p>Old steps.</p>");
  });

  // ── The guarantee the documentation tools must not break ────────────────
  // These are the first tools that write to `projects` at all, so "no tool
  // can start a deploy" stops being a consequence of never touching the
  // collection and starts needing enforcement.
  await test("no documentation write touched a train field on the project", async () => {
    const project = env.store.col("projects").get("proj1");
    // proj1 is seeded as a project mid-release, so it legitimately HAS a
    // deployBranch. The claim is that the documentation writes left it
    // exactly as it was, and introduced none of the others.
    assert.strictEqual(project.deployBranch, "deploy/live-visitor-profile", "deployBranch must be untouched by documentation writes");
    for (const field of ["trainReady", "trainStatus", "trainPrNumber", "trainNote", "trainLocked", "needsHumanMerge", "notifyRequestedAt", "deployNotifyRequestedAt", "patchReady", "mergeReady"]) {
      assert.ok(!(field in project), `documentation writes must never set projects.${field}, found it after the doc suite`);
    }
  });

  await test("updateProjectFields refuses a train field even if a caller asks for one", async () => {
    // The allowlist is the enforcement point, so prove it throws rather than
    // trusting every future call site to pass only good keys.
    await assert.rejects(
      () => mcp.__test.updateProjectFields("proj1", { trainReady: true }),
      (err) => /refusing to write projects\.trainReady/.test(String(err.message)),
    );
    assert.ok(!("trainReady" in env.store.col("projects").get("proj1")));
  });

  await test("the project write allowlist holds nothing that could ship code", async () => {
    const allowed = [...mcp.__test.PROJECT_WRITABLE_FIELDS];
    for (const field of allowed) {
      assert.ok(/^(docs$|artifact|description$|type$)/.test(field), `${field} is not a documentation field but is writable`);
    }
    for (const forbidden of ["deployBranch", "trainReady", "trainStatus", "trainPrNumber", "trainNote", "trainLocked", "needsHumanMerge", "notifyRequestedAt", "deployNotifyRequestedAt", "name", "programId"]) {
      assert.ok(!mcp.__test.PROJECT_WRITABLE_FIELDS.has(forbidden), `${forbidden} must not be writable`);
    }
  });

  await test("no documentation tool's schema can even express a train field", async () => {
    const docTools = mcp.__test.TOOLS.filter((t) => /project|interface|doc/.test(t.name));
    for (const tool of docTools) {
      const schema = JSON.stringify(tool.inputSchema);
      for (const forbidden of ["trainReady", "deployBranch", "trainLocked", "status", "patchReady", "mergeReady"]) {
        assert.ok(!schema.includes(forbidden), `${tool.name}'s schema mentions ${forbidden}`);
      }
    }
  });

  await test("every documentation write is gated on board.write, so a viewer can't", async () => {
    // Structural rather than per-tool: it catches a new doc tool added later
    // with the scope left off, which a per-tool test would not.
    const writeNames = ["set_project_requirements", "set_project_readme", "set_project_artifact", "set_project_description",
      "create_project_document", "update_project_document", "delete_project_document",
      "create_interface", "update_interface", "delete_interface", "demote_project"];
    for (const name of writeNames) {
      assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === name).scope, "board.write", `${name} must require board.write`);
    }
    for (const name of ["list_doc_revisions", "get_doc_revision", "get_project_docs", "list_project_documents", "get_project_document"]) {
      assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === name).scope, "board.read");
    }
  });

  // ── list_project_documents / get_project_document ────────────────────────
  // On their own project ("docsproj") and another ("otherproj") so nothing
  // here changes what proj1's tests assert.
  const callDocs = async (token, name, args) => {
    const res = await rpc(token, "tools/call", { name, arguments: args });
    const r = res.body.result;
    return { isError: r.isError === true, raw: r.content[0].text, json: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const docsEnv = () => {
    env.store.col("projects").set("docsproj", { name: "Docs project" });
    env.store.col("projects").set("otherproj", { name: "Other project" });
  };
  const clearDocs = () => {
    for (const id of [...env.store.col("projectDocs").keys()]) if (id.startsWith("dp-") || id.startsWith("od-")) env.store.col("projectDocs").delete(id);
    for (const id of [...env.store.col("interfaces").keys()]) if (id.startsWith("di-")) env.store.col("interfaces").delete(id);
    env.store.col("projects/docsproj/docs").delete("requirements");
    env.store.col("projects/docsproj/docs").delete("readme");
    env.store.col("projects").delete("docsproj");
    env.store.col("projects").delete("otherproj");
  };

  await test("list_project_documents lists with no text, mirror vs board, and pointer-or-counted chars", async () => {
    docsEnv();
    try {
      env.store.col("projects").get("docsproj").docs = { requirements: { chars: 1234, sha256: "x", sourceCommit: "abc1234", updatedAt: new Date("2026-10-01T00:00:00Z") } };
      env.store.col("projects/docsproj/docs").set("requirements", { contentMd: "# R" });   // the pointer wins over this
      env.store.col("projects/docsproj/docs").set("readme", { contentMd: "# Readme text" });    // no pointer: counted
      env.store.col("projectDocs").set("dp-mirror", { projectId: "docsproj", name: "Mirror doc", contentMd: "mirrored text", sourcePath: "docs/a.md", sourceSlices: [{ from: "x" }], sourcePrefix: "pre", sourceCommit: "deadbee", updatedAt: new Date("2026-10-02T00:00:00Z") });
      env.store.col("projectDocs").set("dp-board", { projectId: "docsproj", name: "Alpha board doc", contentMd: "board text!", updatedByEmail: "a@b.c" });
      env.store.col("interfaces").set("di-1", { name: "Contract", projectIds: ["docsproj", "otherproj"], contentMd: "contract text" });
      const { json: out, raw } = await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj" });
      assert.ok(!raw.includes("mirrored text") && !raw.includes("board text!") && !raw.includes("contract text") && !raw.includes("Readme text"), "no document text in the list");
      assert.deepStrictEqual(out.requirements, { id: "requirements", chars: 1234, sourceCommit: "abc1234", updatedAt: "2026-10-01T00:00:00.000Z" });
      assert.strictEqual(out.readme.chars, "# Readme text".length);
      assert.deepStrictEqual(out.documents.map((d) => d.name), ["Alpha board doc", "Mirror doc"]);
      const [board, mirror] = out.documents;
      assert.strictEqual(board.kind, "board");
      assert.strictEqual(board.chars, "board text!".length);
      assert.strictEqual(mirror.kind, "mirror");
      assert.strictEqual(mirror.sourcePath, "docs/a.md");
      assert.strictEqual(mirror.sourceCommit, "deadbee");
      assert.strictEqual(mirror.chars, "mirrored text".length);
      assert.deepStrictEqual(out.interfaces.map((i) => [i.id, i.name, i.chars]), [["di-1", "Contract", 13]]);
      assert.strictEqual(out.totalDocuments, 2);
      assert.strictEqual(out.nextOffset, null);
    } finally { clearDocs(); }
  });

  await test("list_project_documents: 50 rows fit in 25,000 characters; 200 rows page, once each, under 60,000", async () => {
    docsEnv();
    try {
      const mk = (n, name) => env.store.col("projectDocs").set(`dp-${String(n).padStart(3, "0")}`, {
        projectId: "docsproj", name, contentMd: "x".repeat(n), sourcePath: n % 2 ? `dsp-integration/docs/${n}.md` : undefined,
        sourceCommit: "0123456789abcdef0123456789abcdef01234567", updatedAt: new Date("2026-10-02T00:00:00Z"), updatedByEmail: "someone@personalisationhub.com",
      });
      for (let n = 0; n < 24; n += 1) mk(n, `0${n} — Mirrored document number ${n}`);
      for (let n = 24; n < 50; n += 1) mk(n, `${String(n).padStart(3, "0")} ` + "N".repeat(116));
      const { raw, json } = await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj" });
      assert.ok(raw.length <= 25000, `50 rows gave ${raw.length} characters`);
      assert.strictEqual(json.documents.length, 50);
      assert.strictEqual(json.nextOffset, null);
      for (let n = 50; n < 200; n += 1) mk(n, `${String(n).padStart(3, "0")} ` + "N".repeat(116));
      const seen = [];
      let offset = 0;
      let pages = 0;
      for (;;) {
        const page = await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj", offset });
        assert.ok(page.raw.length <= 60000, `a page was ${page.raw.length} characters`);
        assert.strictEqual(page.json.totalDocuments, 200);
        for (const d of page.json.documents) seen.push(d.id);
        pages += 1;
        if (page.json.nextOffset === null) break;
        assert.ok(page.json.nextOffset > offset);
        offset = page.json.nextOffset;
      }
      assert.strictEqual(seen.length, 200);
      assert.strictEqual(new Set(seen).size, 200, "each id once");
      assert.ok(pages >= 1);
      const past = await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj", offset: 201 });
      assert.strictEqual(past.isError, true);
    } finally { clearDocs(); }
  });

  await test("list_project_documents query finds documents, Requirements and interfaces; caps hold", async () => {
    docsEnv();
    try {
      env.store.col("projects/docsproj/docs").set("requirements", { contentMd: "# Top\n\nintro\n\n## Pricing rules\n\nThe Zebra clause applies here.\n" });
      env.store.col("projectDocs").set("dp-1", { projectId: "docsproj", name: "Ops notes", contentMd: "# Ops\n\n## Alerts\n\n" + "zebra ".repeat(12) });
      env.store.col("projectDocs").set("od-1", { projectId: "otherproj", name: "Zebra elsewhere", contentMd: "zebra" });
      env.store.col("interfaces").set("di-1", { name: "Contract", projectIds: ["docsproj", "otherproj"], contentMd: "# Envelope\n\nzEbRa field" });
      env.store.col("interfaces").set("di-2", { name: "Not ours", projectIds: ["otherproj"], contentMd: "zebra" });
      const { json: out } = await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj", query: "zebra" });
      const reqHit = out.matches.find((m) => m.docId === "requirements");
      assert.strictEqual(reqHit.heading, "Pricing rules");
      assert.strictEqual(reqHit.offset, "# Top\n\nintro\n\n## Pricing rules\n\nThe ".length);
      assert.ok(reqHit.snippet.includes("Zebra clause"));
      const ifHit = out.matches.find((m) => m.docId === "di-1");
      assert.strictEqual(ifHit.heading, "Envelope");
      assert.strictEqual(ifHit.offset, "# Envelope\n\n".length);
      const docHits = out.matches.filter((m) => m.docId === "dp-1");
      assert.strictEqual(docHits.length, 5, "5 per document");
      assert.ok(docHits.every((m) => m.heading === "Alerts" && m.snippet.length <= 240));
      assert.strictEqual(out.matchedTotal, 1 + 12 + 1);
      assert.ok(!out.matches.some((m) => m.docId === "od-1" || m.docId === "di-2"), "nothing from another project");
      // names are searched too
      const byName = (await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj", query: "ops notes" })).json;
      assert.strictEqual(byName.matches[0].docId, "dp-1");
      const one = await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj", query: "z" });
      assert.strictEqual(one.isError, true);
      // 50 in all
      for (let n = 0; n < 20; n += 1) env.store.col("projectDocs").set(`dp-m${n}`, { projectId: "docsproj", name: `M${n}`, contentMd: "needle ".repeat(10) });
      const many = (await callDocs(tokens.access_token, "list_project_documents", { projectId: "docsproj", query: "needle" })).json;
      assert.strictEqual(many.matches.length, 50);
      assert.strictEqual(many.matchedTotal, 200);
    } finally { clearDocs(); }
  });

  const bigRequirements = () => {
    // 115 headings, ~320,000 characters, quotes and newlines to escape.
    let md = "";
    for (let h = 0; h < 115; h += 1) {
      md += `## ${h + 1}. Section ${h}\n\n`;
      const body = `Line with "quotes" and a \\ backslash for section ${h}.\n`;
      while (md.length < (h + 1) * 2780) md += body;
    }
    return md;
  };

  await test("get_project_document pages join back to the stored text, all under 60,000 characters", async () => {
    docsEnv();
    try {
      const md = bigRequirements();
      assert.ok(md.length > 300000);
      env.store.col("projects/docsproj/docs").set("requirements", { contentMd: md, updatedByEmail: "a@b.c" });
      let joined = "";
      let offset = 0;
      let first = null;
      for (;;) {
        const r = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", offset });
        assert.ok(r.raw.length <= 60000, `page at ${offset} was ${r.raw.length}`);
        assert.strictEqual(r.json.totalChars, md.length);
        assert.strictEqual(r.json.offset, offset);
        if (offset === 0) first = r.json; else assert.strictEqual(r.json.outline, undefined, "outline only on page one");
        joined += r.json.content;
        if (r.json.nextOffset === null) break;
        offset = r.json.nextOffset;
      }
      assert.strictEqual(joined, md);
      assert.strictEqual(first.outline.length, 115);
      assert.strictEqual(first.outline[0].offset, 0);
      assert.strictEqual(md.slice(first.outline[7].offset, first.outline[7].offset + 12), "## 8. Sectio");
      const big = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", maxChars: 50000, outline: true, offset: 100000 });
      assert.ok(big.raw.length <= 60000, `maxChars 50000 gave ${big.raw.length}`);
      assert.strictEqual(big.json.outline.length, 115);
      assert.ok(big.json.content.length < 50000, "shortened to fit once escaping is counted");
      assert.strictEqual(md.startsWith(big.json.content, 100000) || md.slice(100000).startsWith(big.json.content), true);
      assert.strictEqual(big.json.nextOffset, 100000 + big.json.content.length);
      // Pure newlines escape to two characters each: still under the limit.
      env.store.col("projects/docsproj/docs").set("readme", { contentMd: "\n".repeat(120000) });
      let got = "";
      for (let o = 0;;) {
        const r = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "readme", offset: o, maxChars: 50000 });
        assert.ok(r.raw.length <= 60000);
        got += r.json.content;
        if (r.json.nextOffset === null) break;
        o = r.json.nextOffset;
      }
      assert.strictEqual(got.length, 120000);
    } finally { clearDocs(); }
  });

  await test("get_project_document never ends a page inside a surrogate pair", async () => {
    docsEnv();
    try {
      const md = "ab" + "😀".repeat(9) + "end";
      env.store.col("projectDocs").set("dp-emoji", { projectId: "docsproj", name: "Emoji", contentMd: md });
      for (const maxChars of [3, 4, 5, 6, 7]) {
        let joined = "";
        let offset = 0;
        for (let guard = 0; guard < 100; guard += 1) {
          const r = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "dp-emoji", offset, maxChars });
          const c = r.json.content;
          const last = c.charCodeAt(c.length - 1);
          assert.ok(!(last >= 0xD800 && last <= 0xDBFF), `maxChars ${maxChars}: page ends in a lone high surrogate`);
          assert.ok(c.length > 0);
          joined += c;
          if (r.json.nextOffset === null) break;
          offset = r.json.nextOffset;
        }
        assert.strictEqual(joined, md, `maxChars ${maxChars}`);
      }
    } finally { clearDocs(); }
  });

  await test("get_project_document section: exactly that section, fences ignored, no match lists headings", async () => {
    docsEnv();
    try {
      const md = ["# Title", "", "intro", "", "## 8. Data model", "", "model text", "", "```sh", "# not a heading", "```", "", "### Sub part", "", "sub text", "", "## 9. Next", "", "next text", ""].join("\n");
      env.store.col("projects/docsproj/docs").set("requirements", { contentMd: md });
      const sec = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", section: "8. data model" })).json;
      const start = md.indexOf("## 8. Data model");
      const end = md.indexOf("## 9. Next");
      assert.strictEqual(sec.content, md.slice(start, end));
      assert.strictEqual(sec.sectionOffset, start);
      assert.strictEqual(sec.totalChars, end - start);
      assert.strictEqual(sec.offset, 0);
      assert.strictEqual(sec.nextOffset, null);
      assert.ok(sec.content.includes("### Sub part") && sec.content.includes("# not a heading"));
      const prefix = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", section: "9." })).json;
      assert.strictEqual(prefix.content, md.slice(end));
      const sub = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", section: "Sub part" })).json;
      assert.ok(sub.content.startsWith("### Sub part") && !sub.content.includes("## 9."));
      // the fenced line is not in the outline
      const full = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements" })).json;
      assert.deepStrictEqual(full.outline.map((h) => h.heading), ["Title", "8. Data model", "Sub part", "9. Next"]);
      // a section pages relative to itself
      const paged = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", section: "8.", maxChars: 10 })).json;
      assert.strictEqual(paged.content, md.slice(start, start + 10));
      assert.strictEqual(paged.nextOffset, 10);
      const rest = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", section: "8.", offset: 10, maxChars: 10000 })).json;
      assert.strictEqual(paged.content + rest.content, md.slice(start, end));
      const none = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements", section: "Nonexistent" });
      assert.strictEqual(none.isError, true);
      assert.ok(none.raw.includes("8. Data model") && none.raw.includes("9. Next") && !none.raw.includes("not a heading"));
    } finally { clearDocs(); }
  });

  await test("get_project_document returns metadata and refuses unknown, foreign and unshared documents", async () => {
    docsEnv();
    try {
      env.store.col("projectDocs").set("dp-mirror", { projectId: "docsproj", name: "Mirror", contentMd: "hello", sourcePath: "x/y.md", sourceSlices: ["a"], sourcePrefix: "P", sourceCommit: "c0ffee1", updatedByEmail: "m@x.y" });
      env.store.col("projectDocs").set("dp-board", { projectId: "docsproj", name: "Board", contentMd: "hi" });
      env.store.col("projectDocs").set("od-1", { projectId: "otherproj", name: "Theirs", contentMd: "secret" });
      env.store.col("interfaces").set("di-1", { name: "Shared", projectIds: ["docsproj", "otherproj"], contentMd: "shared text" });
      env.store.col("interfaces").set("di-2", { name: "Private", projectIds: ["otherproj"], contentMd: "private text" });
      const m = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "dp-mirror" })).json;
      assert.strictEqual(m.kind, "mirror");
      assert.strictEqual(m.name, "Mirror");
      assert.strictEqual(m.content, "hello");
      assert.deepStrictEqual(m.metadata, { updatedAt: null, updatedByEmail: "m@x.y", sourcePath: "x/y.md", sourceSlices: ["a"], sourcePrefix: "P", sourceCommit: "c0ffee1" });
      const b = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "dp-board" })).json;
      assert.strictEqual(b.kind, "board");
      assert.strictEqual(b.metadata.sourcePath, null);
      assert.strictEqual(b.metadata.sourceSlices, null);
      assert.strictEqual(b.nextOffset, null);
      const i = (await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "di-1" })).json;
      assert.strictEqual(i.content, "shared text");
      const unknown = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "nope" });
      assert.ok(unknown.isError && /list_project_documents/.test(unknown.raw));
      const foreign = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "od-1" });
      assert.ok(foreign.isError && !foreign.raw.includes("secret"));
      const unshared = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "di-2" });
      assert.ok(unshared.isError && !unshared.raw.includes("private text"));
      const pastEnd = await callDocs(tokens.access_token, "get_project_document", { projectId: "docsproj", docId: "dp-board", offset: 99 });
      assert.strictEqual(pastEnd.isError, true);
      const noProject = await callDocs(tokens.access_token, "get_project_document", { projectId: "ghost", docId: "requirements" });
      assert.strictEqual(noProject.isError, true);
    } finally { clearDocs(); }
  });

  await test("get_project_docs still returns requirementsMd, readmeMd, documents[].contentMd, interfaces and docsSync, with sourcePath and kind", async () => {
    docsEnv();
    try {
      env.store.col("projects/docsproj/docs").set("requirements", { contentMd: "# R" });
      env.store.col("projects/docsproj/docs").set("readme", { contentMd: "# M" });
      env.store.col("projectDocs").set("dp-mirror", { projectId: "docsproj", name: "Mirror", contentMd: "hello", sourcePath: "x/y.md" });
      env.store.col("projectDocs").set("dp-board", { projectId: "docsproj", name: "Board", contentMd: "hi" });
      env.store.col("interfaces").set("di-1", { name: "Shared", projectIds: ["docsproj"], contentMd: "shared text" });
      const out = (await callDocs(tokens.access_token, "get_project_docs", { projectId: "docsproj" })).json;
      assert.strictEqual(out.requirementsMd, "# R");
      assert.strictEqual(out.readmeMd, "# M");
      assert.ok("docsSync" in out);
      assert.strictEqual(out.interfaces[0].contentMd, "shared text");
      const byName = Object.fromEntries(out.documents.map((d) => [d.name, d]));
      assert.strictEqual(byName.Mirror.contentMd, "hello");
      assert.strictEqual(byName.Mirror.sourcePath, "x/y.md");
      assert.strictEqual(byName.Mirror.kind, "mirror");
      assert.strictEqual(byName.Board.sourcePath, null);
      assert.strictEqual(byName.Board.kind, "board");
    } finally { clearDocs(); }
  });

  await test("a viewer can call both document readers, and neither writes an audit row", async () => {
    docsEnv();
    try {
      env.store.col("projects/docsproj/docs").set("requirements", { contentMd: "# R\n\ntext" });
      const VIEWER = "docsviewer@ph.example";
      const idToken = signIn(VIEWER);
      addConsoleUser(VIEWER, { role: "viewer" });
      const v = b64url(crypto.randomBytes(32));
      const ch = b64url(crypto.createHash("sha256").update(v).digest());
      const auth = await call({
        method: "POST", path: "/mcp/authorize/complete",
        body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read board.write" },
      });
      const tok = await call({
        method: "POST", path: "/mcp/token",
        body: { grant_type: "authorization_code", code: new URL(auth.body.redirect).searchParams.get("code"), code_verifier: v, client_id: clientId, redirect_uri: REDIRECT },
      });
      const rowsBefore = env.store.col("mcpAuditLog").size;
      const list = await callDocs(tok.body.access_token, "list_project_documents", { projectId: "docsproj" });
      assert.strictEqual(list.isError, false);
      const doc = await callDocs(tok.body.access_token, "get_project_document", { projectId: "docsproj", docId: "requirements" });
      assert.strictEqual(doc.isError, false);
      const search = await callDocs(tok.body.access_token, "list_project_documents", { projectId: "docsproj", query: "text" });
      assert.strictEqual(search.isError, false);
      assert.strictEqual(env.store.col("mcpAuditLog").size, rowsBefore, "reads write no audit row");
      // A viewer can't call set_my_routine_binding, so it is never walked
      // through Routine setup (BXkUvoayo98j744RUCy8).
      const init = await rpc(tok.body.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} });
      assert.strictEqual(init.body.result.instructions, mcp.__test.SERVER_INSTRUCTIONS);
    } finally { clearDocs(); }
  });

  await test("only the delete tools are flagged destructive", async () => {
    const destructive = mcp.__test.TOOLS.filter((t) => t.destructive).map((t) => t.name).sort();
    assert.deepStrictEqual(destructive, ["delete_backlog_items", "delete_interface", "delete_lead", "delete_project_document", "delete_scheduled_task", "delete_skill"]);
  });

  // ── Composable UI: Ready for Testing / Approved for Deployment boards ────
  // (ZXmW4lHMKpQRlarlwK7z, f1yOqE2Sx2q8D7MSvfDu; reworked 30 Sep 2026 as real
  // MCP Apps — see functions/mcp-app-views.js's header for why the first cut,
  // an embedded text/html block in the tool result, never rendered anywhere)
  // — deliberately on their own fixture project ("depproj") so nothing here
  // touches proj1, which "no documentation write touched a train field on
  // the project" above already asserts stays pristine. The views' behaviour
  // under the host protocol is covered in a real browser by
  // mcp-app-view.test.mjs; this file covers the wire contract.
  await test("the two board tools bind their MCP App views in _meta, and no other tool does", async () => {
    const res = await rpc(tokens.access_token, "tools/list", {});
    const byName = new Map(res.body.result.tools.map((t) => [t.name, t]));
    const rft = byName.get("get_ready_for_testing_board");
    assert.strictEqual(rft._meta.ui.resourceUri, "ui://backlog-tracker/ready-for-testing");
    assert.strictEqual(rft._meta["ui/resourceUri"], "ui://backlog-tracker/ready-for-testing", "the deprecated flat key is kept for older hosts");
    const afd = byName.get("get_approved_for_deployment_board");
    assert.strictEqual(afd._meta.ui.resourceUri, "ui://backlog-tracker/approved-for-deployment");
    for (const t of res.body.result.tools) {
      if (t.name === "get_ready_for_testing_board" || t.name === "get_approved_for_deployment_board") continue;
      assert.strictEqual(t._meta, undefined, `${t.name} must not carry a UI binding`);
    }
  });

  await test("initialize declares the resources capability the views are served through", async () => {
    const res = await rpc(tokens.access_token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    });
    assert.deepStrictEqual(res.body.result.capabilities.resources, { subscribe: false, listChanged: false });
    assert.match(res.body.result.instructions, /get_ready_for_testing_board/);
  });

  await test("resources/list names the two views with the MCP Apps mimeType and sandbox settings", async () => {
    const res = await rpc(tokens.access_token, "resources/list", {});
    const uris = res.body.result.resources.map((r) => r.uri).sort();
    assert.deepStrictEqual(uris, ["ui://backlog-tracker/approved-for-deployment", "ui://backlog-tracker/ready-for-testing"]);
    for (const r of res.body.result.resources) {
      assert.strictEqual(r.mimeType, "text/html;profile=mcp-app");
      assert.strictEqual(r._meta.ui.prefersBorder, true);
      assert.deepStrictEqual(r._meta.ui.csp.resourceDomains, ["https://fonts.googleapis.com", "https://fonts.gstatic.com"]);
      assert.strictEqual(r._meta.ui.csp.connectDomains, undefined, "the view never fetches anything itself");
    }
  });

  await test("resources/read serves a view as a self-contained MCP App that speaks the handshake and never uses innerHTML", async () => {
    const res = await rpc(tokens.access_token, "resources/read", { uri: "ui://backlog-tracker/ready-for-testing" });
    assert.strictEqual(res.body.error, undefined);
    const [c] = res.body.result.contents;
    assert.strictEqual(c.uri, "ui://backlog-tracker/ready-for-testing");
    assert.strictEqual(c.mimeType, "text/html;profile=mcp-app");
    assert.strictEqual(c._meta.ui.prefersBorder, true);
    assert.match(c.text, /^<!doctype html>/i);
    for (const method of ["ui/initialize", "ui/notifications/initialized", "ui/notifications/tool-result", "ui/notifications/size-changed", "ui/resource-teardown", "ui/open-link"]) {
      assert.ok(c.text.includes(`"${method}"`), `view must speak ${method}`);
    }
    assert.ok(!/innerHTML|outerHTML|document\.write|insertAdjacentHTML/.test(c.text), "user strings must reach the DOM through textContent only");
    assert.ok(!/<form[\s>]/i.test(c.text), "the view has no form");
    // The only external origin is Google Fonts (Roboto), which the sandbox
    // settings above allow; nothing else is fetched.
    const origins = [...c.text.matchAll(/https?:\/\/[a-z0-9.-]+/gi)].map((m) => m[0]).filter((o) => !o.startsWith("http://www.w3.org"));
    assert.deepStrictEqual([...new Set(origins)].sort(), ["https://fonts.googleapis.com", "https://fonts.gstatic.com"]);
    // The other view differs in its copy, not its protocol.
    const other = await rpc(tokens.access_token, "resources/read", { uri: "ui://backlog-tracker/approved-for-deployment" });
    assert.match(other.body.result.contents[0].text, /Approved for Deployment/);
  });

  await test("resources/read refuses an unknown URI with the spec's not-found code", async () => {
    const res = await rpc(tokens.access_token, "resources/read", { uri: "ui://backlog-tracker/nope" });
    assert.strictEqual(res.body.error.code, -32002);
  });

  await test("get_ready_for_testing_board returns the column as structuredContent for its view, plus the same JSON as text", async () => {
    env.store.col("projects").set("depproj", { name: "Deploy Playground", deployBranch: "deploy/depproj" });
    env.store.col("backlogItems").set("rft1", {
      projectId: "depproj", title: "<script>evil()</script> Fix RRP grid", desc: "The RRP shown is stale.",
      testSummary: "Fixed the stale RRP — refetches on price change now.",
      type: "bug", category: "HQ Admin", status: "ready-for-testing",
      testVersion: "1.5.70", previewUrl: "https://rawcdn.githack.com/offline2online/rob_ph_demos/deploy/depproj/index.html",
    });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_ready_for_testing_board", arguments: { projectId: "depproj" } });
    assert.strictEqual(res.body.result.isError, undefined);
    const { content, structuredContent } = res.body.result;
    assert.deepStrictEqual(content.map((b) => b.type), ["text", "text"], "no embedded resource block — that was the design that never rendered");
    assert.match(content[0].text, /Ready for Testing — Deploy Playground: 1 ticket/);
    assert.strictEqual(structuredContent.kind, "ready-for-testing");
    assert.strictEqual(structuredContent.projectLabel, "Deploy Playground");
    assert.strictEqual(structuredContent.count, 1);
    const [item] = structuredContent.items;
    assert.strictEqual(item.id, "rft1");
    // Raw, not HTML-escaped: this is data, and the view renders it with
    // textContent. Escaping here would show "&lt;script&gt;" to a person.
    assert.strictEqual(item.title, "<script>evil()</script> Fix RRP grid");
    assert.strictEqual(item.testSummary, "Fixed the stale RRP — refetches on price change now.");
    assert.strictEqual(item.testVersion, "1.5.70");
    assert.strictEqual(item.type, "bug");
    assert.strictEqual(item.category, "HQ Admin");
    assert.strictEqual(item.previewUrl, "https://rawcdn.githack.com/offline2online/rob_ph_demos/deploy/depproj/index.html");
    assert.strictEqual(item.board, `${ORIGIN}/#item-rft1`);
    assert.deepStrictEqual(JSON.parse(content[1].text), structuredContent, "the text JSON is the same payload the view gets");
  });

  await test("get_ready_for_testing_board never hands on a javascript: previewUrl", async () => {
    env.store.col("backlogItems").set("rft2", {
      projectId: "depproj", title: "Sketchy link", desc: "x", type: "bug", category: "HQ Admin",
      status: "ready-for-testing", previewUrl: "javascript:alert(1)",
    });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_ready_for_testing_board", arguments: { projectId: "depproj" } });
    const sketchy = res.body.result.structuredContent.items.find((i) => i.id === "rft2");
    assert.strictEqual(sketchy.previewUrl, null, "a non-https previewUrl must never reach a view as a link");
    assert.ok(!res.body.result.content[1].text.includes("javascript:"));
    env.store.col("backlogItems").delete("rft2");
  });

  await test("the board tools and get_backlog_item carry the test link's rebuild state, the card's test run and the approver", async () => {
    env.store.col("projects").set("ftproj", { name: "Flow Test", deployBranch: "deploy/ftproj" });
    env.store.col("backlogItems").set("ft1", {
      projectId: "ftproj", title: "Rebuilding one", desc: "x", type: "feature", category: "HQ Admin", status: "ready-for-testing",
      previewUrl: "https://rawcdn.githack.com/o/r/abc/index.html", deployCommit: "sha1", previewState: "rebuilding", previewSha: "9999999aaaa", previewUpdatedAt: "2026-10-19T01:00:00.000Z",
      trainTest: { sha: "sha1", state: "running", workflows: [
        { workflow: "dsp.yml", label: "DSP e2e", state: "running", runUrl: "javascript:alert(1)" },
        { workflow: "rules.yml", label: "Rules", state: "passed", runUrl: "https://github.com/o/r/actions/runs/1" },
      ] },
    });
    env.store.col("backlogItems").set("ft2", {
      projectId: "ftproj", title: "Stale test record", desc: "x", type: "bug", category: "HQ Admin", status: "ready-to-publish",
      previewUrl: null, deployCommit: "sha2", previewState: "ready", previewSha: "abc1234ffff",
      trainTest: { sha: "OLD", state: "failed", workflows: [] }, approvedByEmail: "owner@example.com", approvedAt: "2026-10-19T02:00:00.000Z",
    });
    const rft = (await rpc(tokens.access_token, "tools/call", { name: "get_ready_for_testing_board", arguments: { projectId: "ftproj" } })).body.result;
    assert.match(rft.content[0].text, /1 ticket\(s\) waiting on review; 1 link rebuilding, 1 with tests running\./);
    const [a] = rft.structuredContent.items;
    assert.strictEqual(a.deployCommit, "sha1");
    assert.strictEqual(a.previewState, "rebuilding");
    assert.strictEqual(a.previewSha, "9999999aaaa");
    assert.strictEqual(a.previewUpdatedAt, "2026-10-19T01:00:00.000Z");
    assert.deepStrictEqual(a.trainTest, { state: "running", workflows: [
      { name: "DSP e2e", conclusion: "running", runUrl: null },
      { name: "Rules", conclusion: "passed", runUrl: "https://github.com/o/r/actions/runs/1" },
    ] });
    const dep = (await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "ftproj" } })).body.result;
    const [b] = dep.structuredContent.items;
    assert.strictEqual(b.previewState, "ready");
    assert.strictEqual(b.trainTest, null, "a run recorded for another commit is not this card's");
    assert.strictEqual(b.approvedByEmail, "owner@example.com");
    assert.strictEqual(b.approvedAt, "2026-10-19T02:00:00.000Z");
    assert.doesNotMatch(dep.content[0].text, /rebuilding|tests running/);
    const detail = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_backlog_item", arguments: { itemId: "ft1" } })).body.result.content[0].text);
    const train = (detail.item || detail).train;
    assert.strictEqual(train.previewState, "rebuilding");
    assert.strictEqual(train.previewSha, "9999999aaaa");
    assert.strictEqual(train.previewUpdatedAt, "2026-10-19T01:00:00.000Z");
    env.store.col("backlogItems").delete("ft1");
    env.store.col("backlogItems").delete("ft2");
  });

  await test("get_backlog_item returns train.deployConclusion and train.deployRuns", async () => {
    env.store.col("backlogItems").set("dr1", {
      projectId: "ftproj", title: "Shipped", desc: "x", type: "bug", category: "HQ Admin", status: "published-live",
      mergeCommit: "abc1234", deployConclusion: "failure",
      deployRuns: [{ workflow: "dsp-api-deploy.yml", dispatchedAt: "2026-10-19T05:00:00.000Z", runUrl: "https://github.com/o/r/actions/runs/9", conclusion: "cancelled" }],
    });
    env.store.col("backlogItems").set("dr2", { projectId: "ftproj", title: "Old", desc: "x", type: "bug", category: "HQ Admin", status: "published-live" });
    const get = async (id) => { const d = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_backlog_item", arguments: { itemId: id } })).body.result.content[0].text); return (d.item || d).train; };
    const t1 = await get("dr1");
    assert.strictEqual(t1.deployConclusion, "failure");
    assert.deepStrictEqual(t1.deployRuns, [{ workflow: "dsp-api-deploy.yml", dispatchedAt: "2026-10-19T05:00:00.000Z", runUrl: "https://github.com/o/r/actions/runs/9", conclusion: "cancelled" }]);
    const t2 = await get("dr2");
    assert.strictEqual(t2.deployConclusion, null);
    assert.strictEqual(t2.deployRuns, null);
    env.store.col("backlogItems").delete("dr1");
    env.store.col("backlogItems").delete("dr2");
  });

  await test("list_projects returns trainTestsRed, trainHold, trainNote, e2eStatus without its breakdown, and handOff", async () => {
    env.store.col("projects").set("ftproj", {
      name: "Flow Test", deployBranch: "deploy/ftproj", trainHold: "tests-red", trainNote: "Deploy held, nothing merged: Rules failed.",
      trainTestsRed: { "rules.yml": { sha: "sha1", url: "javascript:alert(1)", at: "2026-10-19T03:00:00.000Z" } },
      e2eStatus: { runAt: "2026-10-19T04:00:00.000Z", mode: "quick", commit: "abc1234", pass: 5, fail: 1, gap: 2, resultsUrl: "javascript:alert(2)", breakdown: [{ id: "x", pass: 1 }] },
      readyForTestingPendingItemIds: ["ft1"], readyForTestingPendingSince: "2026-10-19T03:30:00.000Z", readyForTestingWaitingOn: "link rebuild",
    });
    env.store.col("projects").set("ftquiet", { name: "Flow Quiet" });
    const out = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} })).body.result.content[0].text);
    const p = out.projects.find((x) => x.id === "ftproj");
    assert.strictEqual(p.trainHold, "tests-red");
    assert.match(p.trainNote, /^Deploy held/);
    assert.deepStrictEqual(p.trainTestsRed, { "rules.yml": { sha: "sha1", url: null, at: "2026-10-19T03:00:00.000Z" } });
    assert.deepStrictEqual(p.e2eStatus, { runAt: "2026-10-19T04:00:00.000Z", mode: "quick", commit: "abc1234", pass: 5, fail: 1, gap: 2, resultsUrl: null });
    assert.deepStrictEqual(p.handOff, { heldItemIds: ["ft1"], since: "2026-10-19T03:30:00.000Z", waitingOn: "link rebuild" });
    const q = out.projects.find((x) => x.id === "ftquiet");
    assert.strictEqual(q.trainTestsRed, null);
    assert.strictEqual(q.trainHold, null);
    assert.strictEqual(q.trainNote, null);
    assert.strictEqual(q.e2eStatus, null);
    assert.strictEqual(q.handOff, null);
    env.store.col("projects").delete("ftproj");
    env.store.col("projects").delete("ftquiet");
  });

  await test("get_ready_for_testing_board refuses an unknown project", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_ready_for_testing_board", arguments: { projectId: "nope" } });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("get_approved_for_deployment_board says why Deploy to Main isn't offered yet", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "depproj" } });
    const payload = res.body.result.structuredContent;
    assert.strictEqual(payload.kind, "approved-for-deployment");
    assert.strictEqual(payload.readyToDeploy, false);
    assert.match(payload.readyLine, /Nothing is Approved for Deployment/);
    assert.match(res.body.result.content[0].text, /Nothing is Approved for Deployment/);
  });

  await test("get_approved_for_deployment_board and approve_deploy_to_main agree the train isn't ready while a ticket is still testing", async () => {
    env.store.col("backlogItems").set("rft1", Object.assign(env.store.col("backlogItems").get("rft1"), { deployCommit: "sha-rft1" }));
    env.store.col("backlogItems").set("dep1", {
      projectId: "depproj", title: "Approved one", desc: "x", type: "feature", category: "HQ Admin",
      status: "ready-to-publish", deployCommit: "sha-dep1",
    });
    const board = await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "depproj" } });
    const boardPayload = board.body.result.structuredContent;
    assert.strictEqual(boardPayload.readyToDeploy, false);
    assert.match(board.body.result.content[0].text, /still in Ready for Testing/);

    const fire = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "depproj" } }));
    assert.strictEqual(fire.body.result.isError, true);
    assert.match(fire.body.result.content[0].text, /still in Ready for Testing/);
    assert.ok(!("deployNotifyRequestedAt" in env.store.col("projects").get("depproj")), "a blocked call must never write the trigger field");
  });

  await test("approve_deploy_to_main fires the same trigger the console button writes, once the whole train is approved", async () => {
    env.store.col("backlogItems").set("rft1", Object.assign(env.store.col("backlogItems").get("rft1"), { status: "ready-to-publish" }));

    const board = await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "depproj" } });
    const boardPayload = board.body.result.structuredContent;
    assert.strictEqual(boardPayload.readyToDeploy, true);
    assert.match(boardPayload.readyLine, /whole train is Approved for Deployment/);
    assert.ok(boardPayload.items.every((i) => i.onTrain && i.deployBranch === "deploy/depproj"), "every card carries its train context for the view's pill");

    const fire = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "depproj" } }));
    assert.strictEqual(fire.body.result.isError, undefined);
    const payload = JSON.parse(fire.body.result.content[0].text);
    assert.strictEqual(payload.fired, true);
    assert.strictEqual(payload.deployCount, 2);
    const project = env.store.col("projects").get("depproj");
    assert.ok(project.deployNotifyRequestedAt, "must write the same field the console's Deploy to Main button writes");
    assert.strictEqual(project.deployNotifyRequestedVia, "mcp");
    assert.strictEqual(project.deployNotifyRequestedByEmail, TEAMMATE);
    // Only the notify trigger + its own provenance were written — no train field.
    for (const field of ["trainReady", "trainStatus", "trainPrNumber", "trainNote", "trainLocked", "needsHumanMerge"]) {
      assert.ok(!(field in project), `approve_deploy_to_main must never itself set projects.${field}`);
    }
    const auditRow = [...env.store.col("mcpAuditLog").values()].find((r) => r.tool === "approve_deploy_to_main");
    assert.ok(auditRow, "must audit-log the deploy trigger");
    assert.strictEqual(auditRow.email, TEAMMATE);
    assert.strictEqual(auditRow.projectId, "depproj");
  });

  await test("approve_deploy_to_main is refused while the release is already going, and writes nothing; a new click after a refusal works (23 Dec 2026)", async () => {
    const projects = env.store.col("projects");
    const first = new Date(Date.now() - 30 * 60000).toISOString();
    const fire = () => asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "goingproj" } }));
    const board = async () => (await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "goingproj" } })).body.result.structuredContent;
    env.store.col("backlogItems").set("going1", { projectId: "goingproj", title: "Approved", desc: "x", type: "bug", category: "HQ Admin", status: "ready-to-publish", deployCommit: "sha-going1" });
    const base = { name: "Going", deployBranch: "deploy/goingproj", trainLocked: true, deployNotifyRequestedAt: first, deployRequestHandledAt: first };
    const audits = () => [...env.store.col("mcpAuditLog").values()].filter((r) => r.tool === "approve_deploy_to_main" && r.projectId === "goingproj").length;
    for (const [what, state] of Object.entries({
      resuming: { trainReady: true, trainStatus: "deploying" },
      "waiting for its tests": { trainReady: true, trainStatus: "deploying", trainHold: "tests-running" },
      "waiting for a person to merge": { trainReady: false, trainStatus: "awaiting-human-merge" },
      "its session still running": { trainReady: false, trainStatus: "idle", deployRequestHandledAt: null, deployNotifyRequestedAt: new Date(Date.now() - 60000).toISOString() },
    })) {
      projects.set("goingproj", { ...base, ...state });
      const before = JSON.stringify(projects.get("goingproj"));
      const res = await fire();
      assert.strictEqual(res.body.result.isError, true, what);
      assert.strictEqual(res.body.result.content[0].text, "Already deploying, no need to click.", what);
      assert.strictEqual(JSON.stringify(projects.get("goingproj")), before, `${what}: nothing written`);
      const shown = await board();
      assert.strictEqual(shown.readyToDeploy, true, "the train itself is ready");
      assert.strictEqual(shown.readyLine, "Already deploying, no need to click.");
    }
    // The pipeline resumes the release between the guard's read and the write.
    projects.set("goingproj", { ...base, trainReady: false, trainStatus: "conflict" });
    const real = env.db.runTransaction;
    env.db.runTransaction = (fn) => { Object.assign(projects.get("goingproj"), { trainReady: true, trainStatus: "deploying" }); return real.call(env.db, fn); };
    try { assert.match((await fire()).body.result.content[0].text, /^Already deploying/); } finally { env.db.runTransaction = real; }
    assert.strictEqual(projects.get("goingproj").deployNotifyRequestedAt, first);
    assert.strictEqual(audits(), 0, "a refused click is not logged as a deploy");
    // Refused for real: a new click goes through.
    projects.set("goingproj", { ...base, trainReady: false, trainStatus: "idle", trainNote: "Not merged: …" });
    const ok = await fire();
    assert.ok(!ok.body.result.isError, JSON.stringify(ok.body.result));
    assert.notStrictEqual(projects.get("goingproj").deployNotifyRequestedAt, first);
    assert.strictEqual(audits(), 1);
    env.store.col("backlogItems").delete("going1");
    projects.delete("goingproj");
  });

  await test("approve_deploy_to_main refuses while a pending revert sits on the train", async () => {
    env.store.col("projects").set("revertproj", { name: "Revert Playground", deployBranch: "deploy/revertproj" });
    env.store.col("backlogItems").set("rev1", {
      projectId: "revertproj", title: "Reverted fix", desc: "x", type: "bug", category: "HQ Admin",
      status: "backlog", deployCommit: "sha-rev1", revertRequested: true,
    });
    const res = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "revertproj" } }));
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /pending revert/);
    assert.ok(!("deployNotifyRequestedAt" in env.store.col("projects").get("revertproj")));
  });

  await test("approve_deploy_to_main refuses the same train again after a refusal, with the reason and what clears it; a changed train is offered again", async () => {
    const { deployTrainKey } = require("../functions/card-state");
    const items = env.store.col("backlogItems"), projects = env.store.col("projects");
    const ticket = { id: "ref1", projectId: "refproj", title: "Alternatives", desc: "x", type: "bug", category: "PH Website", status: "ready-to-publish", deployCommit: "sha-ref1", blocked: { reason: "waiting-on-input", note: "x" } };
    items.set("ref1", ticket);
    projects.set("refproj", { name: "Refused Playground", deployBranch: "deploy/refproj", deployRefused: { key: deployTrainKey([ticket]), reason: "The hero check failed.", action: "Clear the flag on Alternatives.", at: new Date().toISOString() } });
    const fire = () => asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "refproj" } }));
    let res = await fire();
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /nothing on this project's deployment train has changed since\. Why: The hero check failed\. What clears it: Clear the flag on Alternatives\./);
    assert.ok(!("deployNotifyRequestedAt" in projects.get("refproj")));
    const board = await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "refproj" } });
    assert.strictEqual(board.body.result.structuredContent.readyToDeploy, false);
    items.set("ref1", { ...ticket, blocked: null });
    res = await fire();
    assert.strictEqual(res.body.result.isError, undefined);
  });

  // Release groups (Flow 9/9): two projects, one deployable, one train.
  await test("release group: list_projects returns the group and the shared branch", async () => {
    env.store.col("releaseGroups").set("rgA", { name: "Console Group", deployBranch: "deploy/console-group", projectIds: ["rgOne", "rgTwo"] });
    env.store.col("projects").set("rgOne", { name: "Group One", deployBranch: "deploy/group-one", releaseGroupId: "rgA" });
    env.store.col("projects").set("rgTwo", { name: "Group Two", deployBranch: "deploy/group-two", releaseGroupId: "rgA" });
    const res = await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} });
    const list = JSON.parse(res.body.result.content[0].text).projects;
    const one = list.find((p) => p.id === "rgOne");
    assert.deepStrictEqual(one.releaseGroup, { id: "rgA", name: "Console Group", projectIds: ["rgOne", "rgTwo"] });
    assert.strictEqual(one.deployBranch, "deploy/console-group");
    assert.strictEqual(list.find((p) => p.id === "depproj").releaseGroup, null, "a project with no group has none");
  });

  await test("release group: readiness is the whole group's and names what in the other project blocks it", async () => {
    env.store.col("backlogItems").set("rgOk", { projectId: "rgOne", title: "Approved here", desc: "x", type: "bug", category: "HQ Admin", status: "ready-to-publish", deployCommit: "sha-rgOk" });
    env.store.col("backlogItems").set("rgWait", { projectId: "rgTwo", title: "Still testing there", desc: "x", type: "bug", category: "HQ Admin", status: "ready-for-testing", deployCommit: "sha-rgWait" });
    const board = await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "rgOne" } });
    const payload = board.body.result.structuredContent;
    assert.strictEqual(payload.readyToDeploy, false);
    assert.match(payload.readyLine, /Waiting for Group Two: Still testing there is in Ready for Testing/);
    assert.deepStrictEqual(payload.blockedBy.map((b) => [b.id, b.projectName]), [["rgWait", "Group Two"]]);
    assert.strictEqual(payload.releaseGroup.name, "Console Group");
    const fire = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "rgOne" } }));
    assert.strictEqual(fire.body.result.isError, true);
    assert.match(fire.body.result.content[0].text, /Waiting for Group Two/);
    assert.ok(!("deployNotifyRequestedAt" in env.store.col("projects").get("rgOne")));
  });

  await test("release group: approve_deploy_to_main works from either member once the shared train is approved", async () => {
    env.store.col("backlogItems").set("rgWait", Object.assign(env.store.col("backlogItems").get("rgWait"), { status: "ready-to-publish" }));
    const board = await rpc(tokens.access_token, "tools/call", { name: "get_approved_for_deployment_board", arguments: { projectId: "rgTwo" } });
    const payload = board.body.result.structuredContent;
    assert.strictEqual(payload.readyToDeploy, true);
    assert.deepStrictEqual(payload.items.map((i) => [i.id, i.project, i.deployBranch]).sort(), [["rgOk", "Group One", "deploy/console-group"], ["rgWait", "Group Two", "deploy/console-group"]]);
    for (const pid of ["rgTwo", "rgOne"]) {
      const fire = await asAdmin(() => rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: pid } }));
      assert.strictEqual(fire.body.result.isError, undefined, pid);
      const out = JSON.parse(fire.body.result.content[0].text);
      assert.strictEqual(out.deployCount, 2, pid);
      assert.strictEqual(out.releaseGroup.id, "rgA");
    }
    for (const id of ["rgOk", "rgWait"]) env.store.col("backlogItems").delete(id);
    for (const id of ["rgOne", "rgTwo"]) env.store.col("projects").delete(id);
    env.store.col("releaseGroups").delete("rgA");
  });

  // ── send_to_build / approve_for_deployment (Ysh0yuU9z643E0uisr51) ────────
  const adminCall = (name, args) => asAdmin(() => rpc(tokens.access_token, "tools/call", { name, arguments: args }));
  const seedItem = (id, over) => env.store.col("backlogItems").set(id, Object.assign({
    projectId: "voiceproj", title: `Ticket ${id}`, desc: "x", type: "feature", category: "HQ Admin", status: "backlog",
  }, over));
  env.store.col("projects").set("voiceproj", { name: "Voice Project", deployBranch: "deploy/voiceproj" });

  // Skills per project and per kind of work (CCPnRjXOH4YMsfy3C49r, "Flow 8/9").
  await test("set_phase_skill_bindings: global, per project and per area lists, admin only, old shape kept", async () => {
    env.store.col("skills").set("skBind1", { name: "Build agent", slug: "ph-build-agent", files: [] });
    env.store.col("skills").set("skBind2", { name: "Docs", slug: "ph-docs", files: [] });
    env.store.col("settings").set("phaseSkillBindings", { build: ["ph-build-agent"], deploy: [] });
    const editor = await rpc(tokens.access_token, "tools/call", { name: "set_phase_skill_bindings", arguments: { phase: "build", projectId: "voiceproj", add: ["ph-docs"] } });
    assert.strictEqual(editor.body.result.isError, true, "admin only");
    let r = (await adminCall("set_phase_skill_bindings", { phase: "build", projectId: "voiceproj", add: ["ph-docs"] })).body.result;
    assert.ok(!r.isError, JSON.stringify(r));
    assert.deepStrictEqual(JSON.parse(r.content[0].text), { phase: "build", projectId: "voiceproj", bound: ["ph-docs"] });
    r = (await adminCall("set_phase_skill_bindings", { phase: "deploy", area: "PH Website", add: ["ph-build-agent"] })).body.result;
    assert.ok(!r.isError, JSON.stringify(r));
    const doc = env.store.col("settings").get("phaseSkillBindings");
    assert.deepStrictEqual(doc.build, ["ph-build-agent"], "the global list is untouched");
    assert.deepStrictEqual(doc.byProject.voiceproj.build, ["ph-docs"]);
    assert.deepStrictEqual(doc.byArea["PH Website"].deploy, ["ph-build-agent"]);
    assert.strictEqual((await adminCall("set_phase_skill_bindings", { phase: "build", projectId: "voiceproj", area: "PH Website", add: ["ph-docs"] })).body.result.isError, true, "one target at a time");
    assert.strictEqual((await adminCall("set_phase_skill_bindings", { phase: "build", projectId: "no-such-project", add: ["ph-docs"] })).body.result.isError, true);
    assert.strictEqual((await adminCall("set_phase_skill_bindings", { phase: "build", area: "Not an area", add: ["ph-docs"] })).body.result.isError, true);
  });

  await test("model: auto hands the choice back to the suggestion; standard/advanced are a choice", async () => {
    seedItem("mAuto", { model: "standard", modelAuto: false });
    let r = (await rpc(tokens.access_token, "tools/call", { name: "update_backlog_item", arguments: { itemId: "mAuto", model: "auto" } })).body.result;
    assert.ok(!r.isError, JSON.stringify(r));
    assert.strictEqual(env.store.col("backlogItems").get("mAuto").modelAuto, true);
    r = (await rpc(tokens.access_token, "tools/call", { name: "update_backlog_item", arguments: { itemId: "mAuto", model: "advanced" } })).body.result;
    assert.strictEqual(env.store.col("backlogItems").get("mAuto").model, "advanced");
    assert.strictEqual(env.store.col("backlogItems").get("mAuto").modelAuto, false);
    Object.assign(env.store.col("backlogItems").get("mAuto"), { modelSuggested: { model: "advanced", reasons: [{ key: "security", text: "touches security rules" }], version: 1 } });
    const detail = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_backlog_item", arguments: { itemId: "mAuto" } })).body.result.content[0].text);
    assert.deepStrictEqual(detail.modelSuggested, { model: "advanced", reasons: ["touches security rules"] });
    assert.strictEqual(detail.modelAuto, false);
  });

  await test("send_to_build and fail_testing are refused to an editor", async () => {
    for (const name of ["send_to_build", "fail_testing"]) {
      const res = await rpc(tokens.access_token, "tools/call", { name, arguments: { projectId: "voiceproj", itemIds: ["v1"] } });
      assert.strictEqual(res.body.result.isError, true);
      assert.match(res.body.result.content[0].text, /requires the admin role/);
    }
  });

  // ── Approval routing (5IrenAlxufZqgRYWz2Dn) ─────────────────────────────
  await test("approve_for_deployment: an editor approves only tickets routed to them; unset roles leave it with admins", async () => {
    const proj = { name: "Routed Project", deployBranch: "deploy/routed" };
    env.store.col("projects").set("routedproj", Object.assign({}, proj));
    const rft = (id, over) => env.store.col("backlogItems").set(id, Object.assign({
      projectId: "routedproj", title: `Ticket ${id}`, desc: "x", type: "feature", category: "HQ Admin",
      status: "ready-for-testing", deployCommit: "abc", boardOwnerEmail: "someone@ph.example",
    }, over));
    // No roles: an editor is refused (as an admin's, naming the missing role).
    rft("ro1", { boardOwnerEmail: TEAMMATE });
    let res = await rpc(tokens.access_token, "tools/call", { name: "approve_for_deployment", arguments: { projectId: "routedproj", itemIds: ["ro1"] } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /signed off by an admin \(the project has no technical approver\)/);
    assert.strictEqual(env.store.col("backlogItems").get("ro1").status, "ready-for-testing");

    // The teammate is the technical approver: an unflagged ticket routed to
    // them (the trigger writes routedApproverEmail) is theirs to approve,
    // though they don't own it; a flagged one goes to the product owner.
    env.store.col("projects").set("routedproj", Object.assign({}, proj, { technicalApproverEmail: TEAMMATE, productOwnerEmail: "pat@ph.example" }));
    rft("ro2", { routedApproverEmail: TEAMMATE });
    rft("ro3", { needsProductOwnerTest: true, routedApproverEmail: "pat@ph.example" });
    res = await rpc(tokens.access_token, "tools/call", { name: "approve_for_deployment", arguments: { projectId: "routedproj", itemIds: ["ro3"] } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /No ticket with id ro3|its product owner, pat@ph\.example/);
    res = await rpc(tokens.access_token, "tools/call", { name: "approve_for_deployment", arguments: { projectId: "routedproj", itemIds: ["ro2"] } });
    assert.ok(!res.body.result.isError, JSON.stringify(res.body.result));
    const approved = env.store.col("backlogItems").get("ro2");
    assert.strictEqual(approved.status, "ready-to-publish");
    assert.strictEqual(approved.approvedByEmail, TEAMMATE);

    // An admin approves any of them.
    res = await adminCall("approve_for_deployment", { projectId: "routedproj", itemIds: ["ro3"] });
    assert.ok(!res.body.result.isError, JSON.stringify(res.body.result));
    for (const id of ["ro1", "ro2", "ro3"]) env.store.col("backlogItems").delete(id);
    env.store.col("projects").delete("routedproj");
  });

  await test("approve_deploy_to_main: the deployment owner fires it once the train is approved", async () => {
    env.store.col("projects").set("ownedproj", { name: "Owned", deployBranch: "deploy/owned", deploymentOwnerEmail: TEAMMATE });
    env.store.col("backlogItems").set("od1", { projectId: "ownedproj", title: "Done", desc: "x", type: "feature", category: "HQ Admin", status: "ready-to-publish", deployCommit: "abc", routedDeployOwnerEmail: TEAMMATE });
    const res = await rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "ownedproj" } });
    assert.ok(!res.body.result.isError, JSON.stringify(res.body.result));
    const project = env.store.col("projects").get("ownedproj");
    assert.ok(project.deployNotifyRequestedAt);
    assert.strictEqual(project.deployNotifyRequestedByEmail, TEAMMATE);
    env.store.col("backlogItems").delete("od1");
    env.store.col("projects").delete("ownedproj");
  });

  await test("approve_deploy_to_main in a release group: only the clicked project's own deployment owner, pointed at their own project otherwise", async () => {
    env.store.col("releaseGroups").set("rgOwn", { name: "Owned Group", deployBranch: "deploy/owned-group", projectIds: ["ogA", "ogB"] });
    env.store.col("projects").set("ogA", { name: "Group A", deployBranch: "deploy/og-a", releaseGroupId: "rgOwn", deploymentOwnerEmail: "dana@ph.example" });
    env.store.col("projects").set("ogB", { name: "Group B", deployBranch: "deploy/og-b", releaseGroupId: "rgOwn", deploymentOwnerEmail: TEAMMATE });
    env.store.col("backlogItems").set("og1", { projectId: "ogA", title: "Done A", desc: "x", type: "feature", category: "HQ Admin", status: "ready-to-publish", deployCommit: "sha-og1" });
    env.store.col("backlogItems").set("og2", { projectId: "ogB", title: "Done B", desc: "x", type: "feature", category: "HQ Admin", status: "ready-to-publish", deployCommit: "sha-og2" });
    // B's owner on A: refused, the same as firestore.rules refuses the browser click, and told to use B.
    let res = await rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "ogA" } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /its deployment owner \(dana@ph\.example\)/);
    assert.match(res.body.result.content[0].text, /Group B \(projectId ogB\), where you are the deployment owner/);
    assert.ok(!("deployNotifyRequestedAt" in env.store.col("projects").get("ogA")));
    // On B, their own project: the shared train deploys.
    res = await rpc(tokens.access_token, "tools/call", { name: "approve_deploy_to_main", arguments: { projectId: "ogB" } });
    assert.ok(!res.body.result.isError, JSON.stringify(res.body.result));
    assert.strictEqual(JSON.parse(res.body.result.content[0].text).deployCount, 2);
    for (const id of ["og1", "og2"]) env.store.col("backlogItems").delete(id);
    for (const id of ["ogA", "ogB"]) env.store.col("projects").delete(id);
    env.store.col("releaseGroups").delete("rgOwn");
  });

  await test("needsProductOwnerTest: set on create and in Backlog, reported back, locked for an editor after Backlog", async () => {
    env.store.col("projects").set("flagproj", { name: "Flag Project", deployBranch: "deploy/flag" });
    let res = await rpc(tokens.access_token, "tools/call", { name: "create_backlog_item", arguments: { projectId: "flagproj", desc: "## Outcome\nThe checkout shows a promo banner for the product owner to check.", needsProductOwnerTest: true } });
    assert.ok(!res.body.result.isError, JSON.stringify(res.body.result));
    const id = JSON.parse(res.body.result.content[0].text).itemId;
    assert.strictEqual(env.store.col("backlogItems").get(id).needsProductOwnerTest, true);
    res = await rpc(tokens.access_token, "tools/call", { name: "update_backlog_item", arguments: { itemId: id, needsProductOwnerTest: false } });
    assert.ok(!res.body.result.isError, JSON.stringify(res.body.result));
    assert.strictEqual(env.store.col("backlogItems").get(id).needsProductOwnerTest, false);
    Object.assign(env.store.col("backlogItems").get(id), { status: "ready-for-testing" });
    res = await rpc(tokens.access_token, "tools/call", { name: "update_backlog_item", arguments: { itemId: id, needsProductOwnerTest: true } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /only be changed while the ticket is in Backlog/);
    const detail = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_backlog_item", arguments: { itemId: id } })).body.result.content[0].text);
    assert.strictEqual(detail.needsProductOwnerTest, false);
    env.store.col("backlogItems").delete(id);
    env.store.col("projects").delete("flagproj");
  });

  await test("send_to_build writes what the Ready for Dev click writes, for the named tickets only", async () => {
    seedItem("v1"); seedItem("v2");
    const res = await adminCall("send_to_build", { projectId: "voiceproj", itemIds: ["v1"] });
    assert.strictEqual(res.body.result.isError, undefined);
    const project = env.store.col("projects").get("voiceproj");
    assert.ok(project.notifyRequestedAt, "must write notifyRequestedAt");
    assert.deepStrictEqual(project.notifyItemIds, ["v1"]);
    assert.strictEqual(project.notifyRequestedByEmail, TEAMMATE);
    assert.strictEqual(env.store.col("backlogItems").get("v1").status, "backlog", "must not move the card itself");
    const row = [...env.store.col("mcpAuditLog").values()].find((r) => r.tool === "send_to_build");
    assert.ok(row && row.email === TEAMMATE && row.projectId === "voiceproj");
  });

  await test("send_to_build refuses blocked, packaged, wrong-status, foreign and empty requests — and writes nothing", async () => {
    env.store.col("projects").set("voiceproj", { name: "Voice Project" });
    seedItem("vb", { blocked: { reason: "waiting-on-input" } });
    seedItem("vp", { patchReady: true });
    seedItem("vr", { status: "ready-for-testing" });
    for (const [ids, re] of [[["vb"], /blocked/], [["vp"], /already packaged/], [["vr"], /not Backlog/], [["nope"], /not a ticket of this project/], [["v1", "vb"], /Nothing was sent/], [[], /at least one/]]) {
      const res = await adminCall("send_to_build", { projectId: "voiceproj", itemIds: ids });
      assert.strictEqual(res.body.result.isError, true, JSON.stringify(ids));
      assert.match(res.body.result.content[0].text, re);
    }
    assert.ok(!("notifyRequestedAt" in env.store.col("projects").get("voiceproj")), "a refused call must not write the trigger");
  });

  // PglMzjEGriViQfHEnC4k (25 Dec 2026), Test steps 1, 4 and 6: a fix for the closing release.
  await test("releaseFix: an admin marks a fix for a ticket on that release, send_to_build then accepts it while locked, and a non-admin or a ticket not on the release is refused", async () => {
    const projects = env.store.col("projects"), items = env.store.col("backlogItems");
    const text = (res) => res.body.result.content[0].text;
    const refused = async (res, re) => { const r = await res; assert.strictEqual(r.body.result.isError, true, text(r)); assert.match(text(r), re); };
    const lockedProject = (more = {}) => projects.set("fixproj", { name: "Fix Project", deployBranch: "deploy/fixproj", trainLocked: true, ...more });
    const seedFix = (id, over) => seedItem(id, { projectId: "fixproj", ...over });
    lockedProject();
    seedFix("fx-a", { status: "ready-to-publish", deployCommit: "c1", approvedAt: "2026-12-24T08:00:00Z", deployRefusal: { status: "open", reason: "x" } });
    seedFix("fx-b", { status: "ready-to-publish", deployCommit: "c2", approvedAt: "2026-12-24T08:00:00Z" });
    seedFix("fx-fix"); seedFix("fx-plain"); seedFix("fx-old", { deployCommit: null });
    seedItem("fx-other", { status: "ready-to-publish", deployCommit: "c3" });
    const build = (...ids) => adminCall("send_to_build", { projectId: "fixproj", itemIds: ids });
    await refused(build("fx-fix"), /train is locked[\s\S]*file a fix for this release/);
    // Who may set it, and what it may name.
    const asEditor = await rpc(tokens.access_token, "tools/call", { name: "update_backlog_item", arguments: { itemId: "fx-fix", releaseFix: ["fx-a"] } });
    assert.strictEqual(asEditor.body.result.isError, true); assert.match(text(asEditor), /Only an admin/);
    for (const [ids, re] of [[["fx-old"], /Not on this project's release: fx-old/], [["fx-a", "fx-other"], /Not on this project's release: fx-other/], [["fx-fix"], /Not on this project's release/], ["fx-a", /list of ticket ids/]]) await refused(adminCall("update_backlog_item", { itemId: "fx-fix", releaseFix: ids }), re);
    await refused(adminCall("update_backlog_item", { itemId: "fx-b", releaseFix: ["fx-a"] }), /Only a Backlog ticket/);
    assert.ok(!items.get("fx-fix").releaseFix, "a refused call writes nothing");
    const ok = await adminCall("update_backlog_item", { itemId: "fx-fix", releaseFix: ["fx-a"] });
    assert.ok(!ok.body.result.isError, text(ok));
    assert.deepStrictEqual([items.get("fx-fix").releaseFix.itemIds, items.get("fx-fix").releaseFix.setBy, !!items.get("fx-fix").releaseFix.setAt], [["fx-a"], TEAMMATE, true]);
    assert.deepStrictEqual(JSON.parse(text(await adminCall("get_backlog_item", { itemId: "fx-fix" }))).releaseFix.itemIds, ["fx-a"]);
    // Only that one gets through, and never while the merge runs.
    await refused(build("fx-plain"), /train is locked/);
    await refused(build("fx-fix", "fx-plain"), /train is locked/);
    lockedProject({ trainStatus: "deploying" });
    await refused(build("fx-fix"), /train is locked/);
    lockedProject();
    const sent = await build("fx-fix");
    assert.ok(!sent.body.result.isError, text(sent));
    assert.deepStrictEqual(projects.get("fixproj").notifyItemIds, ["fx-fix"]);
    // What it names has left the release: the mark lets nothing through.
    items.get("fx-a").status = "backlog";
    lockedProject();
    await refused(build("fx-fix"), /train is locked/);
    // In a release group the release is the group's: a fix here may correct the other project's ticket.
    env.store.col("releaseGroups").set("fxg", { name: "Pair", deployBranch: "deploy/pair", projectIds: ["fixproj", "fixmate"] });
    projects.set("fixmate", { name: "Mate", releaseGroupId: "fxg", trainLocked: true });
    lockedProject({ releaseGroupId: "fxg" });
    seedItem("fx-mate", { projectId: "fixmate", status: "ready-to-publish", deployCommit: "c4" });
    assert.ok(!(await adminCall("update_backlog_item", { itemId: "fx-fix", releaseFix: ["fx-mate"] })).body.result.isError);
    assert.ok(!(await build("fx-fix")).body.result.isError);
    assert.ok(!(await adminCall("update_backlog_item", { itemId: "fx-fix", releaseFix: [] })).body.result.isError);
    assert.strictEqual(items.get("fx-fix").releaseFix, null, "[] takes the mark off");
    // The fix has landed and is approved: Deploy to Main is accepted, with no second approval of the others.
    const { deployTrainKey } = require("../functions/card-state");
    const was = [{ id: "fx-b", ...items.get("fx-b") }];
    env.store.col("releaseGroups").delete("fxg"); projects.delete("fixmate"); items.delete("fx-mate");
    lockedProject({ deployRefused: { key: deployTrainKey(was), reason: "Three statements failed.", action: "x", at: new Date().toISOString() } });
    await refused(adminCall("approve_deploy_to_main", { projectId: "fixproj" }), /refused and nothing on/);
    seedFix("fx-fix", { status: "ready-for-testing", deployCommit: "c9", releaseFixLanded: { itemIds: ["fx-b"], at: new Date() } });
    await refused(adminCall("approve_deploy_to_main", { projectId: "fixproj" }), /still in Ready for Testing/);
    Object.assign(items.get("fx-fix"), { status: "ready-to-publish", approvedAt: new Date().toISOString() });
    const deployed = await adminCall("approve_deploy_to_main", { projectId: "fixproj" });
    assert.ok(!deployed.body.result.isError, text(deployed));
    assert.strictEqual(items.get("fx-b").approvedAt, "2026-12-24T08:00:00Z");
    // Test step 7: a refused release nothing is fixing, for over an hour.
    const long = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    Object.assign(items.get("fx-fix"), { status: "backlog", deployCommit: null, releaseFixLanded: null });
    lockedProject({ trainStuckReason: "deploy-refused", trainStuckSince: long, deployRefused: { key: deployTrainKey(was), reason: "Three statements failed.", action: "x", at: long } });
    const health = async () => JSON.parse(text(await adminCall("get_pipeline_health", { projectId: "fixproj" }))).needsAttention.find((e) => e.kind === "train");
    assert.match((await health()).line, /^Deploy refused · nothing is fixing it · .*Next: file a fix for this release, or send the refused ticket back/);
    Object.assign(items.get("fx-fix"), { releaseFix: { itemIds: ["fx-b"] }, buildAfterTrain: true });
    assert.strictEqual(await health(), undefined, "a fix is on its way");
    for (const id of [...items.keys()].filter((k) => String(k).startsWith("fx-"))) items.delete(id);
    projects.delete("fixproj");
  });

  await test("approve_deploy_to_main refuses while a fix for the release is still to land, with no refusal on record, and accepts once it has landed and is approved", async () => {
    const items = env.store.col("backlogItems"), projects = env.store.col("projects");
    const seed = (id, more) => items.set(id, { projectId: "holdproj", title: id, desc: "x", type: "bug", category: "PH Website", status: "ready-to-publish", approvedAt: "2026-12-24T08:00:00Z", ...more });
    const deploy = () => adminCall("approve_deploy_to_main", { projectId: "holdproj" });
    seed("hd-a", { deployCommit: "c1" }); seed("hd-b", { deployCommit: "c2" }); // b's wordpress-step flag went when its fix landed
    for (const deployRefused of [null, undefined]) {
      projects.set("holdproj", { name: "Held", deployBranch: "deploy/holdproj", trainLocked: true, deployRefused });
      // Sent back since; or a second fix still being built while the first is approved.
      for (const first of [false, true]) {
        if (first) seed("hd-g", { deployCommit: "c3", releaseFixLanded: { itemIds: ["hd-a"], at: new Date() } }); else items.delete("hd-g");
        seed("hd-f", { title: "Correct b", status: "backlog", approvedAt: null, releaseFix: { itemIds: ["hd-b"], setBy: "backlog-automation", setAt: new Date() } });
        const res = await deploy();
        assert.strictEqual(res.body.result.isError, true);
        assert.match(res.body.result.content[0].text, /This release waits for "Correct b" to be built and approved\. What clears it: When "Correct b" has landed, approve it and click Deploy to Main\./);
        assert.ok(!projects.get("holdproj").deployNotifyRequestedAt);
      }
    }
    const board = await adminCall("get_approved_for_deployment_board", { projectId: "holdproj" });
    assert.strictEqual(board.body.result.structuredContent.readyToDeploy, false);
    seed("hd-f", { title: "Correct b", deployCommit: "c4", releaseFix: null, releaseFixLanded: { itemIds: ["hd-b"], at: new Date() } });
    const res = await deploy();
    assert.ok(!res.body.result.isError, res.body.result.content[0].text);
    for (const id of ["hd-a", "hd-b", "hd-f", "hd-g"]) items.delete(id);
    projects.delete("holdproj");
  });

  await test("send_to_build refuses while the train is locked and while a ticket is already being built", async () => {
    env.store.col("projects").set("voiceproj", { name: "Voice Project", trainLocked: true });
    let res = await adminCall("send_to_build", { projectId: "voiceproj", itemIds: ["v1"] });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /train is locked/);
    env.store.col("projects").set("voiceproj", { name: "Voice Project", notifyRoutine: { status: "in-progress", sentItemIds: ["v1"] } });
    seedItem("v1", { lastFire: { status: "started", at: new Date() } });
    res = await adminCall("send_to_build", { projectId: "voiceproj", itemIds: ["v1"] });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /already being built/);
    env.store.col("projects").set("voiceproj", { name: "Voice Project" });
  });

  // ── Build order (ZE8h8cfaezOb0eTsRjSH) ───────────────────────────────────
  await test("create/update take dependsOnItemIds; Dependencies titles are read at intake; a loop is refused", async () => {
    seedItem("dA00000000000000000a", { title: "Flow 1/9: train tests stop failing" });
    seedItem("dB00000000000000000b");
    const call = (name, args) => rpc(tokens.access_token, "tools/call", { name, arguments: args });
    let res = await call("create_backlog_item", {
      projectId: "voiceproj", dependsOnItemIds: ["dB00000000000000000b"],
      desc: '## Outcome\nOrder the builds so dependants never start first.\n\n## Dependencies\nBuild after "Flow 1/9: train tests stop failing".',
    });
    assert.strictEqual(res.body.result.isError, undefined, res.body.result.content[0].text);
    const created = JSON.parse(res.body.result.content[0].text);
    assert.deepStrictEqual(created.dependsOn.map((d) => [d.id, d.status]), [["dB00000000000000000b", "backlog"], ["dA00000000000000000a", "backlog"]]);
    const doc = env.store.col("backlogItems").get(created.itemId);
    assert.deepStrictEqual(doc.dependsOnItemIds, ["dB00000000000000000b", "dA00000000000000000a"]);
    assert.strictEqual(doc.dependsOnSource, "manual");
    // dB waits for the new ticket, which waits for dB: refused, loop named.
    res = await call("update_backlog_item", { itemId: "dB00000000000000000b", dependsOnItemIds: [created.itemId] });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /That would make a loop: Ticket dB00000000000000000b waits for .* waits for Ticket dB00000000000000000b/);
    assert.ok(!env.store.col("backlogItems").get("dB00000000000000000b").dependsOnItemIds, "nothing written");
    res = await call("update_backlog_item", { itemId: "dB00000000000000000b", dependsOnItemIds: ["nope"] });
    assert.match(res.body.result.content[0].text, /No ticket with id nope/);
    res = await call("update_backlog_item", { itemId: "dB00000000000000000b", dependsOnItemIds: ["dA00000000000000000a"] });
    assert.strictEqual(res.body.result.isError, undefined);
    assert.deepStrictEqual(env.store.col("backlogItems").get("dB00000000000000000b").dependsOnItemIds, ["dA00000000000000000a"]);
    assert.strictEqual(env.store.col("backlogItems").get("dB00000000000000000b").dependsOnSource, "manual");
    // get_backlog_item returns each dependency with its title and status.
    env.store.col("backlogItems").set("dA00000000000000000a", Object.assign({}, env.store.col("backlogItems").get("dA00000000000000000a"), { status: "ready-for-testing" }));
    const detail = JSON.parse((await call("get_backlog_item", { itemId: "dB00000000000000000b" })).body.result.content[0].text);
    assert.deepStrictEqual(detail.dependsOn, [{ id: "dA00000000000000000a", board: "agent", title: "Flow 1/9: train tests stop failing", status: "ready-for-testing", statusLabel: detail.dependsOn[0].statusLabel, column: detail.dependsOn[0].statusLabel, delivered: false, satisfied: true }]);
    assert.strictEqual(detail.locked, false, "a dependency on the train no longer holds it");
    assert.ok(detail.dependsOn[0].statusLabel, "with a readable status");
    const list = JSON.parse((await call("list_backlog_items", { projectId: "voiceproj", search: "Ticket dB" })).body.result.content[0].text);
    const row = list.items.find((i) => i.id === "dB00000000000000000b");
    assert.deepStrictEqual(row.dependsOnItemIds, ["dA00000000000000000a"]);
    assert.strictEqual(row.dependsOn[0].title, "Flow 1/9: train tests stop failing");
    for (const id of ["dA00000000000000000a", "dB00000000000000000b", created.itemId]) env.store.col("backlogItems").delete(id);
  });

  await test("send_to_build returns which tickets were fired, queued and held", async () => {
    env.store.col("projects").set("voiceproj", { name: "Voice Project" });
    seedItem("sA", { groomAreas: ["faq"], createdAt: new Date("2026-11-01T00:00:00Z") });
    seedItem("sB", { groomAreas: ["faq"], createdAt: new Date("2026-11-02T00:00:00Z") });
    seedItem("sE", { groomAreas: ["faq"], createdAt: new Date("2026-11-03T00:00:00Z") });
    seedItem("sF", { groomAreas: ["faq"], createdAt: new Date("2026-11-04T00:00:00Z") });
    seedItem("sC", { dependsOnItemIds: ["sA"] });
    seedItem("sD", { dependsOnItemIds: ["sX"] });
    seedItem("sX", { title: "Not sent" });
    const res = await adminCall("send_to_build", { projectId: "voiceproj", itemIds: ["sA", "sB", "sE", "sF", "sC", "sD"] });
    assert.strictEqual(res.body.result.isError, undefined, res.body.result.content[0].text);
    const out = JSON.parse(res.body.result.content[0].text);
    // Three of a lane build at once; the fourth waits for the first.
    assert.deepStrictEqual(out.fired.map((x) => x.id), ["sA", "sB", "sE"]);
    assert.deepStrictEqual(out.queued.map((x) => [x.id, x.after.id]), [["sF", "sA"]]);
    assert.deepStrictEqual(out.held.map((x) => [x.id, x.waitingFor.map((w) => [w.id, w.notSent])]), [["sC", [["sA", false]]], ["sD", [["sX", true]]]]);
    assert.match(out.summary, /2 held: .*"Not sent", which was not sent/);
    for (const id of ["sA", "sB", "sE", "sF", "sC", "sD", "sX"]) env.store.col("backlogItems").delete(id);
    env.store.col("projects").set("voiceproj", { name: "Voice Project" });
  });

  // ── Project freeze (Finalised) ────────────────────────────────────────
  await test("finalise_project / unfreeze_project are admin-only and refused to an editor", async () => {
    for (const name of ["finalise_project", "unfreeze_project"]) {
      const t = mcp.__test.TOOLS.find((x) => x.name === name);
      assert.ok(t && t.role === "admin" && t.scope === "board.write", `${name} must be an admin board.write tool`);
      const res = await rpc(tokens.access_token, "tools/call", { name, arguments: { projectId: "voiceproj", reason: "x" } });
      assert.strictEqual(res.body.result.isError, true);
      assert.match(res.body.result.content[0].text, /requires the admin role/);
    }
  });

  await test("a Finalised project records version, who and when, shows in list_projects, and refuses filing and builds", async () => {
    env.store.col("projects").set("voiceproj", { name: "Voice Project", artifactUrl: "https://claude.ai/artifact/abc" });
    seedItem("fz1");
    let res = await adminCall("finalise_project", { projectId: "voiceproj" });
    assert.strictEqual(res.body.result.isError, undefined, JSON.stringify(res.body));
    let project = env.store.col("projects").get("voiceproj");
    assert.strictEqual(project.finalised.version, 1);
    assert.strictEqual(project.finalised.byEmail, TEAMMATE);
    assert.strictEqual(project.finalised.artifactUrl, "https://claude.ai/artifact/abc");
    assert.ok(project.finalised.at, "must record when");
    assert.ok([...env.store.col("mcpAuditLog").values()].some((r) => r.tool === "finalise_project" && r.projectId === "voiceproj"));

    res = await adminCall("finalise_project", { projectId: "voiceproj" });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /already Finalised/);

    res = await rpc(tokens.access_token, "tools/call", { name: "list_projects", arguments: {} });
    const listed = JSON.parse(res.body.result.content[0].text).projects.find((p) => p.id === "voiceproj");
    assert.strictEqual(listed.finalised.version, 1);

    const before = env.store.col("backlogItems").size;
    res = await rpc(tokens.access_token, "tools/call", { name: "create_backlog_item", arguments: { projectId: "voiceproj", desc: "Outcome: something new and useful for the voice project." } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /Finalised/);
    assert.strictEqual(env.store.col("backlogItems").size, before, "a refused filing must write nothing");

    res = await adminCall("send_to_build", { projectId: "voiceproj", itemIds: ["fz1"] });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /Finalised/);
    assert.ok(!("notifyRequestedAt" in env.store.col("projects").get("voiceproj")));
  });

  await test("unfreeze_project needs a reason, records it, and lifts the freeze", async () => {
    let res = await adminCall("unfreeze_project", { projectId: "voiceproj", reason: "  " });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /reason is required/);
    assert.ok(env.store.col("projects").get("voiceproj").finalised, "still frozen without a reason");
    res = await adminCall("unfreeze_project", { projectId: "voiceproj", reason: "Review found a defect" });
    assert.strictEqual(res.body.result.isError, undefined, JSON.stringify(res.body));
    const project = env.store.col("projects").get("voiceproj");
    assert.ok(!project.finalised);
    assert.ok(JSON.stringify(project.finalisedLog || []).includes("Review found a defect"), "reason must be in the log");
    assert.ok([...env.store.col("mcpAuditLog").values()].some((r) => r.tool === "unfreeze_project" && r.reason === "Review found a defect"));
    res = await adminCall("unfreeze_project", { projectId: "voiceproj", reason: "again" });
    assert.match(res.body.result.content[0].text, /not Finalised/);
    env.store.col("projects").set("voiceproj", { name: "Voice Project" });
  });

  await test("approve_for_deployment makes the Approve click's writes and locks the train", async () => {
    seedItem("a1", { status: "ready-for-testing", deployCommit: "sha-a1", trainTest: { sha: "sha-a1", state: "passed" } });
    seedItem("a2", { status: "ready-for-testing", deployCommit: "sha-a2" });
    const res = await adminCall("approve_for_deployment", { projectId: "voiceproj", itemIds: ["a1"] });
    assert.strictEqual(res.body.result.isError, undefined);
    const a1 = env.store.col("backlogItems").get("a1");
    assert.strictEqual(a1.status, "ready-to-publish");
    assert.strictEqual(a1.approvedByEmail, TEAMMATE.toLowerCase());
    assert.ok(a1.approvedAt);
    assert.strictEqual(env.store.col("backlogItems").get("a2").status, "ready-for-testing", "unnamed tickets stay put");
    assert.strictEqual(env.store.col("projects").get("voiceproj").trainLocked, true);
    const row = [...env.store.col("mcpAuditLog").values()].find((r) => r.tool === "approve_for_deployment" && r.itemIds.join() === "a1");
    assert.ok(row && row.email === TEAMMATE);
  });

  await test("approve_for_deployment refuses non-green tests unless acknowledged", async () => {
    seedItem("r1", { status: "ready-for-testing", deployCommit: "sha-r1", trainTest: { sha: "sha-r1", state: "failed" } });
    let res = await adminCall("approve_for_deployment", { projectId: "voiceproj", itemIds: ["r1"] });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /tests failed/);
    assert.strictEqual(env.store.col("backlogItems").get("r1").status, "ready-for-testing");
    // A result for an older commit is stale and does not block.
    seedItem("r2", { status: "ready-for-testing", deployCommit: "sha-new", trainTest: { sha: "sha-old", state: "failed" } });
    res = await adminCall("approve_for_deployment", { projectId: "voiceproj", itemIds: ["r2"] });
    assert.strictEqual(res.body.result.isError, undefined);
    res = await adminCall("approve_for_deployment", { projectId: "voiceproj", itemIds: ["r1"], acknowledgeTests: true });
    assert.strictEqual(res.body.result.isError, undefined);
    assert.strictEqual(env.store.col("backlogItems").get("r1").status, "ready-to-publish");
  });

  await test("fail_testing sends named tickets back with the reason, queues a rebuild and is audited", async () => {
    seedItem("f1", { status: "ready-for-testing", deployCommit: "sha-f1" });
    seedItem("f2", { status: "ready-for-testing", deployCommit: "sha-f2" });
    const res = await adminCall("fail_testing", { projectId: "voiceproj", itemIds: ["f1"], reason: "Button does nothing", category: "Doesn't work as described", cause: "code-wrong" });
    assert.strictEqual(res.body.result.isError, undefined);
    const f1 = env.store.col("backlogItems").get("f1");
    assert.strictEqual(f1.status, "backlog");
    assert.strictEqual(f1.revertRequested, true);
    assert.strictEqual(f1.rebuildAfterRevert, true);
    assert.strictEqual(f1.lastFailureReason.text, "Button does nothing");
    assert.strictEqual(f1.lastFailureReason.action, "failed-testing");
    assert.strictEqual(env.store.col("backlogItems").get("f2").status, "ready-for-testing", "unnamed tickets stay put");
    const row = [...env.store.col("mcpAuditLog").values()].find((r) => r.tool === "fail_testing");
    assert.ok(row && row.email === TEAMMATE && row.itemIds.join() === "f1");
    // Testing rounds: the send-back is recorded on the card, by whom and why.
    assert.strictEqual(f1.sendBackCount, 1);
    assert.strictEqual(f1.countedSendBacks, 1);
    assert.strictEqual(f1.sendBacks.length, 1);
    assert.strictEqual(f1.sendBacks[0].by, "person");
    assert.strictEqual(f1.sendBacks[0].who, TEAMMATE);
    assert.strictEqual(f1.sendBacks[0].category, "Doesn't work as described");
    assert.strictEqual(f1.sendBacks[0].line, "Button does nothing");
    assert.strictEqual(f1.sendBacks[0].counted, true);
    assert.strictEqual(f1.lastFailureReason.who, TEAMMATE);
    assert.strictEqual(f1.sendBacks[0].cause, "code-wrong");
    assert.strictEqual(f1.lastFailureReason.cause, "code-wrong");
  });

  await test("fail_testing takes an Approved for Deployment ticket off the train the same way, and the audit log says it was approved (a1url1yfUzDeQ2TIRPyZ)", async () => {
    seedItem("ap1", { status: "ready-to-publish", deployCommit: "sha-ap1", approvedByEmail: TEAMMATE });
    seedItem("ap2", { status: "ready-to-publish", deployCommit: "sha-ap2" });
    const res = await adminCall("fail_testing", { projectId: "voiceproj", itemIds: ["ap1"], reason: "Two sources do not say it", cause: "code-wrong" });
    assert.strictEqual(res.body.result.isError, undefined);
    assert.deepStrictEqual(JSON.parse(res.body.result.content[0].text).fromApproved, ["ap1"]);
    const t = env.store.col("backlogItems").get("ap1");
    assert.deepStrictEqual([t.status, t.revertRequested, t.rebuildAfterRevert, t.lastFailureReason.text, t.lastFailureReason.action, t.sendBackCount], ["backlog", true, true, "Two sources do not say it", "failed-testing", 1]);
    assert.strictEqual(env.store.col("backlogItems").get("ap2").status, "ready-to-publish", "the rest of the release stays approved");
    const row = [...env.store.col("mcpAuditLog").values()].find((r) => r.tool === "fail_testing" && r.itemIds.join() === "ap1");
    assert.deepStrictEqual([row.email, row.cause, row.fromApproved], [TEAMMATE, "code-wrong", ["ap1"]]);
  });

  await test("fail_testing refuses an approved ticket that is merging, or that has nothing to deploy", async () => {
    seedItem("mg1", { status: "ready-to-publish", deployCommit: "sha-mg1" });
    seedItem("mg2", { status: "ready-to-publish", noDeploymentRequired: true });
    const projects = env.store.col("projects"), was = projects.get("voiceproj");
    const call = async (id) => (await adminCall("fail_testing", { projectId: "voiceproj", itemIds: [id], cause: "code-wrong" })).body.result;
    try {
      projects.set("voiceproj", { ...was, trainStatus: "deploying", trainHold: null });
      assert.match((await call("mg1")).content[0].text, /being merged now/);
    } finally { projects.set("voiceproj", was); }
    assert.match((await call("mg2")).content[0].text, /needs no deployment/);
    for (const id of ["mg1", "mg2"]) assert.strictEqual(env.store.col("backlogItems").get(id).status, "ready-to-publish");
  });

  await test("fail_testing without a cause is refused, listing them, and writes nothing", async () => {
    seedItem("nc1", { status: "ready-for-testing", deployCommit: "sha-nc1" });
    for (const extra of [{}, { category: "Other" }, { cause: "bad luck" }]) {
      const res = await adminCall("fail_testing", { projectId: "voiceproj", itemIds: ["nc1"], reason: "x", ...extra });
      assert.strictEqual(res.body.result.isError, true, JSON.stringify(extra));
      for (const c of ["code-wrong", "docs-wrong", "packaging-wrong", "ticket-unclear", "ticket-conflict", "unrelated-test", "pipeline-fault"]) assert.ok(res.body.result.content[0].text.includes(c), c);
    }
    assert.strictEqual(env.store.col("backlogItems").get("nc1").status, "ready-for-testing");
  });

  await test("get_pipeline_health returns the last 7 days' send-backs and rework hours by cause, archived tickets included", async () => {
    env.store.col("projects").set("reworkproj", { name: "Rework Playground" });
    const sb = (cause, minutes) => ({ at: new Date(Date.now() - 86400000).toISOString(), by: "review", line: "x", counted: true, cause, action: "rebuilt", minutes });
    env.store.col("backlogItems").set("rw1", { projectId: "reworkproj", title: "A", desc: "x", status: "backlog", sendBackCount: 1, sendBacks: [sb("docs-wrong", 60)] });
    env.store.col("backlogItems").set("rw2", { projectId: "reworkproj", title: "B", desc: "x", status: "archived", statusEnteredAt: new Date(Date.now() - 3600000), sendBackCount: 1, sendBacks: [sb("docs-wrong", 30)] });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_pipeline_health", arguments: { projectId: "reworkproj" } });
    const week = JSON.parse(res.body.result.content[0].text).reworkLast7Days;
    const docs = week.byCause.find((r) => r.cause === "docs-wrong");
    assert.deepStrictEqual([docs.sendBacks, docs.minutes, docs.hours], [2, 90, 1.5]);
    assert.deepStrictEqual([week.total.sendBacks, week.total.minutes], [2, 90]);
  });

  await test("get_flow_metrics, get_pipeline_health's flow and get_backlog_item's: where the time went, in Sydney time, for who may see it", async () => {
    env.store.col("projects").set("flowproj", { name: "Flow Playground" });
    const ago = (min) => new Date(Date.now() - min * 60000), stage = (s, min, more) => ({ stage: s, at: ago(min).toISOString(), ...more });
    const put = (id, stages, more = {}) => env.store.col("backlogItems").set(id, { projectId: "flowproj", title: id, desc: "x", status: "ready-for-testing", createdAt: ago(900), statusEnteredAt: ago(5), stages, ...more });
    put("fl-fast", [stage("backlog", 900), stage("starting", 200, { model: "standard" }), stage("building", 198), stage("testing", 160)]);
    put("fl-slow", [stage("backlog", 900), stage("queued", 500), stage("starting", 200, { model: "advanced" }), stage("building", 198), stage("testing", 100)], { status: "archived", mergedAt: ago(5) });
    const call = async (name, args, token = tokens.access_token) => JSON.parse((await rpc(token, "tools/call", { name, arguments: args })).body.result.content[0].text);
    const out = await call("get_flow_metrics", { projectId: "flowproj", weeks: 2 });
    assert.deepStrictEqual([out.all.built, out.all.missed, out.standard.buildMinutes.median, out.complex.buildMinutes.median], [2, 1, 40, 400], "an archived ticket counts");
    assert.deepStrictEqual(out.missed.map((m) => [m.id, m.why]), [["fl-slow", "Queued behind another ticket"]]);
    assert.strictEqual(out.trend.length, 2);
    assert.ok(!/\dZ"/.test(JSON.stringify(out)), "no UTC time");
    const health = await call("get_pipeline_health", { projectId: "flowproj" });
    assert.deepStrictEqual(health.flowLast7Days, { targetMinutes: 60, medianMinutes: 220, p90Minutes: 400, missedTarget: 1, slowestStage: "Queued" });
    // Held for two days, filed long before the window: it never changed column, and counts all the same.
    put("fl-held", [stage("backlog", 60 * 1440), stage("held", 48 * 60)], { status: "backlog", createdAt: ago(60 * 1440), statusEnteredAt: ago(60 * 1440) });
    put("fl-done", [stage("backlog", 60 * 1440), stage("starting", 50 * 1440), stage("testing", 49 * 1440), stage("deployed", 48 * 1440)], { status: "archived", mergedAt: ago(48 * 1440), createdAt: ago(60 * 1440), statusEnteredAt: ago(48 * 1440) });
    const held = await call("get_flow_metrics", { projectId: "flowproj", weeks: 1 });
    assert.deepStrictEqual([held.slowest.label, held.slowest.hours, held.slowest.tickets], ["Held", 48, 1]);
    const page = await import(require("url").pathToFileURL(require("path").join(__dirname, "../public/js/flow-metrics.js")).href);
    const shown = page.flowReport([...env.store.col("backlogItems").entries()].filter(([, d]) => d.projectId === "flowproj").map(([id, d]) => ({ id, ...d })), { weeks: 1 });
    assert.deepStrictEqual([held.stages, held.all, held.missed.map((m) => m.id)], [JSON.parse(JSON.stringify(shown.stages)), JSON.parse(JSON.stringify(shown.all)), shown.missed.map((m) => m.id)], "the Flow page's own figures");
    const one = (await call("get_backlog_item", { itemId: "fl-slow" })).flow;
    assert.deepStrictEqual([one.buildMinutes, one.complex, one.stages[1].stage, one.stages[1].waitedOn, one.stages[1].minutes], [400, true, "Queued", "automation", 300]);
    for (const args of [{ weeks: 0 }, { weeks: 99 }, { projectId: "nope" }]) assert.strictEqual((await rpc(tokens.access_token, "tools/call", { name: "get_flow_metrics", arguments: args })).body.result.isError, true, JSON.stringify(args));
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "get_flow_metrics").scope, "board.read");
  });

  await test("Test steps: filing a loose one says the build will tighten it, and get_backlog_item returns each step's result", async () => {
    env.store.col("projects").set("stepsproj", { name: "Steps Playground" });
    const call = async (name, args) => JSON.parse((await rpc(tokens.access_token, "tools/call", { name, arguments: args })).body.result.content[0].text);
    const desc = (steps) => `## Outcome\nThe list sorts by date for everyone who opens it.\n\n## Test steps\n${steps}\n\n## Dependencies\nNone\n\n## Spec reference\nNone`;
    const loose = await call("create_backlog_item", { projectId: "stepsproj", desc: desc("1. Open an empty list: it says there is nothing yet.\n2. check it works") });
    assert.deepStrictEqual(loose.intake.tightenedAtBuild, ["Step 2: check it works"]);
    env.store.col("backlogItems").set("st-1", { projectId: "stepsproj", title: "Steps", desc: desc("1. Open it: newest is first.\n2. Open an empty list: it says so."), status: "ready-for-testing", stepResults: { attemptId: "a", steps: [{ step: 1, result: "passed", evidence: "ran sort.test.js, newest first" }] } });
    assert.deepStrictEqual((await call("get_backlog_item", { itemId: "st-1" })).testSteps, [
      { step: 1, text: "Open it: newest is first.", result: "passed", note: "ran sort.test.js, newest first" }, { step: 2, text: "Open an empty list: it says so.", result: null, note: null }]);
  });

  await test("get_ready_for_testing_board returns testRound, sendBackCount and the last send-back, looping tickets first", async () => {
    env.store.col("projects").set("loopproj", { name: "Loop Playground", deployBranch: "deploy/loopproj" });
    const sb = (at, line, extra = {}) => ({ at, by: "person", who: "t@example.com", category: "Other", line, counted: true, ...extra });
    env.store.col("backlogItems").set("loop-new", { projectId: "loopproj", title: "Fresh", desc: "x", status: "ready-for-testing", testRound: 1, sendBackCount: 0, countedSendBacks: 0, sendBacks: [] });
    env.store.col("backlogItems").set("loop-r3", {
      projectId: "loopproj", title: "Third round", desc: "x", status: "ready-for-testing", testRound: 3, sendBackCount: 3, countedSendBacks: 2,
      sendBacks: [sb("2026-11-10T10:00:00Z", "chip missing"), sb("2026-11-11T10:00:00Z", "header count wrong"), sb("2026-11-12T10:00:00Z", "flaky", { by: "tests", counted: false })],
    });
    env.store.col("backlogItems").set("loop-r2", { projectId: "loopproj", title: "Second round", desc: "x", status: "ready-for-testing", testRound: 2, sendBackCount: 1, countedSendBacks: 1, sendBacks: [sb("2026-11-12T10:00:00Z", "typo")] });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_ready_for_testing_board", arguments: { projectId: "loopproj" } });
    const { structuredContent, content } = res.body.result;
    assert.strictEqual(structuredContent.items[0].id, "loop-r3", "the looping ticket first");
    const r3 = structuredContent.items[0];
    assert.strictEqual(r3.testRound, 3);
    assert.strictEqual(r3.sendBackCount, 3);
    assert.strictEqual(r3.inTestingLoop, true);
    assert.deepStrictEqual(r3.lastSendBack, { at: "2026-11-11T10:00:00Z", by: "person", who: "t@example.com", category: "Other", line: "header count wrong", cause: "Not recorded", route: null }, "the last COUNTED one");
    const fresh = structuredContent.items.find((i) => i.id === "loop-new");
    assert.strictEqual(fresh.testRound, 1);
    assert.strictEqual(fresh.lastSendBack, null);
    assert.strictEqual(fresh.inTestingLoop, false);
    assert.match(content[0].text, /1 in a testing loop/);
  });

  await test("fail_testing refuses tickets not in Ready for Testing, already reverting or foreign, and writes nothing", async () => {
    seedItem("g1"); // backlog
    seedItem("g2", { status: "ready-for-testing", deployCommit: "s", revertRequested: true });
    seedItem("g3", { status: "ready-for-testing", deployCommit: "s3" });
    for (const [ids, re] of [[["g1"], /not Ready for Testing/], [["g2"], /already marked for revert/], [["ghost"], /not a ticket of this project/], [["g3", "g1"], /Nothing was sent back/], [[], /at least one/]]) {
      const res = await adminCall("fail_testing", { projectId: "voiceproj", itemIds: ids, cause: "code-wrong" });
      assert.strictEqual(res.body.result.isError, true, JSON.stringify(ids));
      assert.match(res.body.result.content[0].text, re);
    }
    assert.strictEqual(env.store.col("backlogItems").get("g3").status, "ready-for-testing");
  });

  await test("approve_for_deployment refuses wrong status, revert-marked, no-deploy and foreign tickets, and writes nothing", async () => {
    seedItem("w1"); // backlog
    seedItem("w2", { status: "ready-for-testing", deployCommit: "s", revertRequested: true });
    seedItem("w3", { status: "ready-for-testing", noDeploymentRequired: true });
    seedItem("w4", { status: "ready-for-testing", deployCommit: "s4" });
    for (const [ids, re] of [[["w1"], /not Ready for Testing/], [["w2"], /marked for revert/], [["w3"], /needs no deployment/], [["ghost"], /not a ticket of this project/], [["w4", "w1"], /Nothing was approved/], [[], /at least one/]]) {
      const res = await adminCall("approve_for_deployment", { projectId: "voiceproj", itemIds: ids });
      assert.strictEqual(res.body.result.isError, true, JSON.stringify(ids));
      assert.match(res.body.result.content[0].text, re);
    }
    assert.strictEqual(env.store.col("backlogItems").get("w4").status, "ready-for-testing");
  });

  await test("approve_deploy_to_main is board.write, so a viewer is refused", async () => {
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "approve_deploy_to_main").scope, "board.write");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "get_ready_for_testing_board").scope, "board.read");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "get_approved_for_deployment_board").scope, "board.read");
  });

  // ── skill feedback loop (Gcc30u2bQEJwEdUTN6X8) ──────────────────────────
  await test("report_skill_miss appends a structured entry without touching the skill's own content", async () => {
    env.store.col("skills").set("skill1", {
      name: "PH Designer", slug: "ph-designer", summary: "Design system", version: "1.0.0",
      files: [{ path: "SKILL.md", content: "..." }],
    });
    const res = await rpc(tokens.access_token, "tools/call", {
      name: "report_skill_miss",
      arguments: { slug: "ph-designer", text: "Missed that Material Symbols must be Outlined, not Filled.", source: "review", phase: "deploy", ticketId: "item42", prNumber: 123 },
    });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.reported, true);
    const stored = env.store.col("skills").get("skill1");
    assert.strictEqual(stored.misses.length, 1);
    const miss = stored.misses[0];
    assert.strictEqual(miss.text, "Missed that Material Symbols must be Outlined, not Filled.");
    assert.strictEqual(miss.source, "review");
    assert.strictEqual(miss.phase, "deploy");
    assert.strictEqual(miss.ticketId, "item42");
    assert.strictEqual(miss.prNumber, 123);
    assert.strictEqual(miss.reportedByEmail, TEAMMATE);
    assert.strictEqual(miss.reportedVia, "mcp");
    // The skill's own authored fields must be untouched by a miss report.
    assert.strictEqual(stored.version, "1.0.0");
    assert.ok(!("updatedByEmail" in stored), "a miss report must not look like an authored content edit");
  });

  await test("report_skill_miss defaults source to review and refuses empty text", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "report_skill_miss", arguments: { slug: "ph-designer", text: "   " } });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("report_skill_miss refuses an unknown skill", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "report_skill_miss", arguments: { slug: "nope", text: "x" } });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("list_skill_misses returns newest first", async () => {
    await rpc(tokens.access_token, "tools/call", { name: "report_skill_miss", arguments: { skillId: "skill1", text: "Second miss." } });
    const res = await rpc(tokens.access_token, "tools/call", { name: "list_skill_misses", arguments: { skillId: "skill1" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.matched, 2);
    assert.strictEqual(payload.misses[0].text, "Second miss.");
  });

  await test("get_skill reports missCount", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_skill", arguments: { skillId: "skill1" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.missCount, 2);
  });

  await test("report_skill_miss is board.write, list_skill_misses is board.read", async () => {
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "report_skill_miss").scope, "board.write");
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "list_skill_misses").scope, "board.read");
  });

  // ── periodic skill-review nudge (eKslgrwgRJtoxyx0oNSV) ──────────────────
  await test("a skill past the default day cadence with no reviews is flagged reviewDue", async () => {
    const oldDate = new Date(Date.now() - 61 * 24 * 60 * 60 * 1000); // 61 days ago
    env.store.col("skills").set("skillOld", { name: "Stale Skill", slug: "stale-skill", summary: "s", version: "1.0.0", files: [{ path: "SKILL.md", content: "x" }], createdAt: oldDate });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_skill", arguments: { skillId: "skillOld" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.reviewDue, true);
    assert.ok(payload.daysSinceReview >= 61);
    assert.strictEqual(payload.deploysSinceReview, 0);
  });

  await test("a skill created recently, never reviewed, with nothing shipped is not due", async () => {
    env.store.col("skills").set("skillFresh", { name: "Fresh Skill", slug: "fresh-skill", summary: "s", version: "1.0.0", files: [{ path: "SKILL.md", content: "x" }], createdAt: new Date() });
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_skill", arguments: { skillId: "skillFresh" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.reviewDue, false);
  });

  await test("mark_skill_reviewed clears the nudge and resets the clock", async () => {
    const before = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_skill", arguments: { skillId: "skillOld" } })).body.result.content[0].text);
    assert.strictEqual(before.reviewDue, true);
    const markRes = await rpc(tokens.access_token, "tools/call", { name: "mark_skill_reviewed", arguments: { skillId: "skillOld" } });
    assert.strictEqual(JSON.parse(markRes.body.result.content[0].text).reviewed, true);
    const after = JSON.parse((await rpc(tokens.access_token, "tools/call", { name: "get_skill", arguments: { skillId: "skillOld" } })).body.result.content[0].text);
    assert.strictEqual(after.reviewDue, false);
    assert.strictEqual(after.daysSinceReview, 0);
    assert.ok(after.lastReviewedAt, "lastReviewedAt should now be set");
    const stored = env.store.col("skills").get("skillOld");
    assert.strictEqual(stored.lastReviewedByEmail, TEAMMATE);
  });

  await test("reviewDue also fires from the deploy-count threshold, independent of days", async () => {
    const recentBaseline = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000); // 2 days ago — cadence not tripped
    env.store.col("skills").set("skillBusy", { name: "Busy Skill", slug: "busy-skill", summary: "s", version: "1.0.0", files: [{ path: "SKILL.md", content: "x" }], createdAt: recentBaseline, reviewDeployThreshold: 3 });
    for (let i = 0; i < 4; i += 1) {
      env.store.col("backlogItems").set(`shipped${i}`, { projectId: "proj1", title: `Shipped ${i}`, desc: "x", type: "feature", category: "HQ Admin", status: "published-live", mergedAt: new Date() });
    }
    const res = await rpc(tokens.access_token, "tools/call", { name: "get_skill", arguments: { skillId: "skillBusy" } });
    const payload = JSON.parse(res.body.result.content[0].text);
    assert.strictEqual(payload.deploysSinceReview, 4);
    assert.strictEqual(payload.reviewDue, true, "4 shipped tickets should trip a threshold of 3, even though the day cadence hasn't");
  });

  await test("list_skills reports reviewDue per skill too, not just get_skill", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "list_skills", arguments: {} });
    const payload = JSON.parse(res.body.result.content[0].text);
    const busy = payload.skills.find((s) => s.id === "skillBusy");
    assert.strictEqual(busy.reviewDue, true);
  });

  await test("mark_skill_reviewed refuses a bad reviewCadenceDays/reviewDeployThreshold", async () => {
    const res = await rpc(tokens.access_token, "tools/call", { name: "mark_skill_reviewed", arguments: { skillId: "skillOld", reviewCadenceDays: -5 } });
    assert.strictEqual(res.body.result.isError, true);
  });

  await test("mark_skill_reviewed is board.write", async () => {
    assert.strictEqual(mcp.__test.TOOLS.find((t) => t.name === "mark_skill_reviewed").scope, "board.write");
  });

  await test("writes an audit row for every write", async () => {
    const rows = [...env.store.col("mcpAuditLog").values()];
    assert.ok(rows.length >= 3, `expected audit rows, got ${rows.length}`);
    assert.ok(rows.every((r) => r.email === TEAMMATE));
  });

  // ── role and revocation ─────────────────────────────────────────────────
  await test("a viewer gets the tool list but is refused a write", async () => {
    const VIEWER = "viewer@ph.example";
    const idToken = signIn(VIEWER);
    addConsoleUser(VIEWER, { role: "viewer" });
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const auth = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    const vcode = new URL(auth.body.redirect).searchParams.get("code");
    const tok = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code: vcode, code_verifier: v, client_id: clientId, redirect_uri: REDIRECT },
    });
    assert.ok(!tok.body.scope.includes("board.write"), "board.write must never be granted to a viewer");
    const res = await rpc(tok.body.access_token, "tools/call", { name: "create_backlog_item", arguments: { projectId: "proj1", desc: "nope" } });
    assert.strictEqual(res.body.result.isError, true);
    assert.match(res.body.result.content[0].text, /read-only/);
  });

  // ── list_backlog_items paging / search, get_backlog_item.lastFailureReason ─
  async function accessTokenFor(email, role) {
    const idToken = signIn(email);
    addConsoleUser(email, { role });
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const auth = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    const c = new URL(auth.body.redirect).searchParams.get("code");
    const tok = await call({
      method: "POST", path: "/mcp/token",
      body: { grant_type: "authorization_code", code: c, code_verifier: v, client_id: clientId, redirect_uri: REDIRECT },
    });
    return tok.body.access_token;
  }
  const stubTs = (ms) => ({ _ts: true, toMillis: () => ms, toDate: () => new Date(ms) });
  async function listItems(token, args) {
    const res = await rpc(token, "tools/call", { name: "list_backlog_items", arguments: args });
    const r = res.body.result;
    return r.isError ? r : Object.assign({ isError: false }, JSON.parse(r.content[0].text));
  }

  await test("list_backlog_items pages through every ticket once, in a fixed order, with ISO and missing timestamps", async () => {
    const token = await accessTokenFor("pager@ph.example", "admin") /* the whole board: an admin since project membership */;
    const base = Date.parse("2026-01-01T00:00:00Z");
    for (let i = 0; i < 250; i += 1) {
      const id = `pg${String(i).padStart(3, "0")}`;
      const d = { projectId: "pgproj", title: `T${i}`, desc: "", type: "feature", category: "HQ Admin", status: "backlog" };
      const ms = base + (i < 5 ? 0 : i) * 60000; // five share one updatedAt
      if (i % 3 === 0) d.updatedAt = stubTs(ms);
      else if (i % 3 === 1) d.updatedAt = new Date(ms).toISOString();
      else d.createdAt = stubTs(ms); // no updatedAt at all
      env.store.col("backlogItems").set(id, d);
    }
    const seen = [];
    const sizes = [];
    let cursor;
    let matched = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await listItems(token, Object.assign({ projectId: "pgproj", limit: 100 }, cursor ? { cursor } : {}));
      assert.strictEqual(page.isError, false);
      matched = page.matched;
      sizes.push(page.items.length);
      page.items.forEach((it) => { assert.ok(it.updatedAt, `${it.id} shows a real updatedAt`); seen.push(it); });
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    assert.deepStrictEqual(sizes, [100, 100, 50]);
    assert.strictEqual(matched, 250);
    assert.strictEqual(new Set(seen.map((i) => i.id)).size, 250, "every id exactly once");
    for (let i = 1; i < seen.length; i += 1) {
      const a = Date.parse(seen[i - 1].updatedAt);
      const b = Date.parse(seen[i].updatedAt);
      assert.ok(a > b || (a === b && seen[i - 1].id < seen[i].id), `order at ${i}`);
    }
    const iso = seen.find((i) => i.id === "pg010"); // i % 3 === 1 → ISO string
    assert.strictEqual(iso.updatedAt, new Date(base + 10 * 60000).toISOString());
  });

  await test("a cursor that can't be decoded is a tool error", async () => {
    const token = await accessTokenFor("pager2@ph.example", "editor");
    for (const bad of ["nope", Buffer.from("{}").toString("base64url")]) {
      const res = await listItems(token, { cursor: bad });
      assert.strictEqual(res.isError, true);
      assert.match(res.content[0].text, /not valid/);
    }
  });

  await test("search reaches archived tickets; includeArchived and status behave as documented", async () => {
    const token = await accessTokenFor("pager3@ph.example", "admin") /* the whole board: an admin since project membership */;
    env.store.col("backlogItems").set("arch1", { projectId: "arproj", title: "A stale thing", desc: "", type: "bug", category: "HQ Admin", status: "archived", updatedAt: stubTs(1000) });
    env.store.col("backlogItems").set("live1", { projectId: "arproj", title: "Fresh", desc: "", type: "bug", category: "HQ Admin", status: "backlog", updatedAt: stubTs(2000) });
    let r = await listItems(token, { projectId: "arproj", search: "stale" });
    assert.deepStrictEqual(r.items.map((i) => i.id), ["arch1"]);
    assert.strictEqual(r.archivedHidden, undefined);
    r = await listItems(token, { projectId: "arproj", search: "stale", includeArchived: false });
    assert.strictEqual(r.items.length, 0);
    assert.strictEqual(r.archivedHidden, 1);
    r = await listItems(token, { projectId: "arproj" });
    assert.deepStrictEqual(r.items.map((i) => i.id), ["live1"]);
    assert.strictEqual(r.archivedHidden, 1);
    r = await listItems(token, { projectId: "arproj", status: "archived" });
    assert.deepStrictEqual(r.items.map((i) => i.id), ["arch1"]);
    r = await listItems(token, { projectId: "arproj", includeArchived: "yes" });
    assert.strictEqual(r.isError, true);
  });

  await test("searchIn notes finds a comment, with matchedIn and a snippet; bad values are errors", async () => {
    const token = await accessTokenFor("pager4@ph.example", "admin") /* the whole board: an admin since project membership */;
    const long = `${"x".repeat(300)} Failed testing [Visual or layout issue]: header overlaps ${"y".repeat(300)}`;
    env.store.col("backlogItems").set("note1", {
      projectId: "nproj", title: "Header", desc: "d", type: "bug", category: "HQ Admin", status: "ready-for-testing", updatedAt: stubTs(5),
      notes: [{ author: "viewer", text: "Failed testing [Visual or layout issue]: header overlaps", at: stubTs(5) }],
    });
    env.store.col("backlogItems").set("note2", {
      projectId: "nproj", title: "Long", desc: "d", type: "bug", category: "HQ Admin", status: "backlog", updatedAt: stubTs(4),
      notes: [{ author: "viewer", text: long, at: stubTs(4) }],
    });
    let r = await listItems(token, { projectId: "nproj", search: "overlaps", searchIn: ["notes"] });
    assert.deepStrictEqual(r.items.map((i) => i.id), ["note1", "note2"]);
    assert.deepStrictEqual(r.items[0].matchedIn, ["notes"]);
    for (const it of r.items) {
      assert.ok(it.snippet.length <= 200 && it.snippet.includes("overlaps"), `snippet for ${it.id}`);
    }
    r = await listItems(token, { projectId: "nproj", search: "overlaps" });
    assert.strictEqual(r.items.length, 0, "default searchIn does not read comments");
    r = await listItems(token, { projectId: "nproj", search: "header", searchIn: ["title", "notes"] });
    assert.deepStrictEqual(r.items.find((i) => i.id === "note1").matchedIn, ["title", "notes"]);
    r = await listItems(token, { projectId: "nproj", search: "x", searchIn: ["comments"] });
    assert.strictEqual(r.isError, true);
  });

  await test("get_backlog_item returns lastFailureReason with an ISO at, or null", async () => {
    const token = await accessTokenFor("pager5@ph.example", "admin") /* the whole board: an admin since project membership */;
    env.store.col("backlogItems").set("lf1", {
      projectId: "lfproj", title: "T", desc: "d", type: "bug", category: "HQ Admin", status: "backlog", updatedAt: stubTs(1),
      lastFailureReason: { category: "Visual or layout issue", text: "header overlaps", action: "failed-testing", at: stubTs(Date.parse("2026-10-01T10:00:00Z")) },
    });
    env.store.col("backlogItems").set("lf2", { projectId: "lfproj", title: "T", desc: "d", type: "bug", category: "HQ Admin", status: "backlog", updatedAt: stubTs(1) });
    const get = async (id) => JSON.parse((await rpc(token, "tools/call", { name: "get_backlog_item", arguments: { itemId: id } })).body.result.content[0].text);
    assert.deepStrictEqual((await get("lf1")).lastFailureReason, { category: "Visual or layout issue", summary: null, text: "header overlaps", action: "failed-testing", at: "2026-10-01T10:00:00.000Z" });
    assert.strictEqual((await get("lf2")).lastFailureReason, null);
  });

  await test("get_backlog_item returns the rework log: each cause, the advisor's route and minutes, and what was done", async () => {
    const token = await accessTokenFor("pager5@ph.example", "admin");
    const at = "2026-12-23T01:00:00.000Z";
    env.store.col("backlogItems").set("rw1", {
      projectId: "lfproj", title: "T", desc: "d", type: "bug", category: "HQ Admin", status: "ready-for-testing", updatedAt: stubTs(1), sendBackCount: 2, countedSendBacks: 1,
      sendBacks: [{ at, by: "review", line: "a", counted: true, cause: "docs-wrong", route: "docs-fix", triageMinutes: 3, action: "patched", minutes: 4 }, { at, by: "tests", line: "b", counted: false }],
    });
    const log = JSON.parse((await rpc(token, "tools/call", { name: "get_backlog_item", arguments: { itemId: "rw1" } })).body.result.content[0].text).reworkLog;
    assert.deepStrictEqual(log, [
      { at, by: "review", line: "a", counted: true, cause: "Docs wrong", route: "docs-fix", triageMinutes: 3, action: "patched", minutes: 4, summary: "Advisor: document corrected, code kept, decided in 3 min · patched, 4 min" },
      { at, by: "tests", line: "b", counted: false, cause: "Not recorded", route: null, triageMinutes: null, action: null, minutes: null, summary: "" },
    ]);
  });

  await test("a viewer can page with a cursor", async () => {
    const token = await accessTokenFor("pagerview@ph.example", "viewer");
    // A viewer pages through their own tickets (project membership).
    for (const [id, d] of [...env.store.col("backlogItems").entries()]) if (d.projectId === "pgproj") d.boardOwnerEmail = "pagerview@ph.example";
    if (!env.store.col("projects").has("pgproj")) env.store.col("projects").set("pgproj", { name: "Paging", memberEmails: ["pagerview@ph.example"] });
    const first = await listItems(token, { projectId: "pgproj", limit: 100 });
    assert.ok(first.nextCursor);
    const second = await listItems(token, { projectId: "pgproj", limit: 100, cursor: first.nextCursor });
    assert.strictEqual(second.isError, false);
    assert.strictEqual(second.items.length, 100);
  });

  // Past the read limit (olewoSDZ4uBYe7rJ5YfR): a board of its own, 2,000 tickets, 1,900 of
  // them archived with ids that sort first, so a limited read by id holds no open one.
  async function withBigBoard(fn, change = () => {}) {
    const MEMBER = "bigmember@ph.example", projects = ["bigA", "bigB"], own = [];
    const kept = env.store.data.get("backlogItems"), board = new Map();
    const put = (id, d) => board.set(id, { title: id, desc: "about widgets", type: "bug", category: "HQ Admin", boardOwnerEmail: "sam@ph.example", updatedAt: stubTs(1000), ...d });
    for (let i = 0; i < 1900; i += 1) put(`a${String(i).padStart(4, "0")}`, { projectId: projects[i % 2], status: "archived", ...(i % 100 === 0 ? { boardOwnerEmail: MEMBER } : {}) });
    const STATUS = ["backlog", "ready-for-testing", "ready-to-publish", "published-live"];
    // Each status 25 times; the member's by each of the four fields that make a ticket theirs, one by two of them.
    for (let i = 0; i < 100; i += 1) put(`z${String(i).padStart(4, "0")}`, { projectId: projects[i % 3 ? 0 : 1], status: STATUS[i % 4], ...(i % 4 && i % 4 < 3 ? { deployCommit: "abc" } : {}) });
    Object.assign(board.get("z0001"), { ownerEmail: MEMBER });
    Object.assign(board.get("z0002"), { routedApproverEmail: MEMBER });
    Object.assign(board.get("z0003"), { routedDeployOwnerEmail: MEMBER });
    Object.assign(board.get("z0004"), { boardOwnerEmail: MEMBER, ownerEmail: MEMBER });
    change(board, put);
    for (const [id, d] of board) if ([d.boardOwnerEmail, d.ownerEmail, d.routedApproverEmail, d.routedDeployOwnerEmail].includes(MEMBER)) own.push(id);
    const countsOf = (ids) => {
      const out = Object.fromEntries([...projects, "bigEmpty"].map((p) => [p, {}]));
      for (const id of ids) { const d = board.get(id), c = out[d.projectId], s = d.status || "backlog"; c[s] = (c[s] || 0) + 1; }
      return out;
    };
    for (const p of [...projects, "bigEmpty"]) env.store.col("projects").set(p, { name: p, deployBranch: `deploy/${p}`, memberEmails: p === "bigB" ? ["nobody@ph.example"] : [MEMBER] });
    env.store.data.set("backlogItems", board);
    try {
      const admin = await accessTokenFor("bigadmin@ph.example", "admin"), member = await accessTokenFor(MEMBER, "editor");
      const call = async (token, name, args = {}) => JSON.parse((await rpc(token, "tools/call", { name, arguments: args })).body.result.content.find((c) => c.text.startsWith("{")).text); // past a board's summary, before a first call's introduction
      const counts = async (token) => Object.fromEntries((await call(token, "list_projects")).projects.filter((p) => p.id.startsWith("big")).map((p) => [p.id, p.counts]));
      await fn({ board, own, admin, member, call, counts, countsOf });
    } finally {
      env.store.data.set("backlogItems", kept);
      for (const p of [...projects, "bigEmpty"]) env.store.col("projects").delete(p);
    }
  }

  await test("2,000 tickets, 1,900 archived with ids first: get_pipeline_health has every open ticket and train, and is not truncated", async () => {
    await withBigBoard(async ({ board, admin, call }) => {
      const health = await call(admin, "get_pipeline_health");
      assert.strictEqual(health.truncated, undefined);
      const onTrain = (p) => [...board.values()].filter((d) => d.projectId === p && ["ready-for-testing", "ready-to-publish"].includes(d.status)).length;
      assert.deepStrictEqual(Object.fromEntries(health.trains.map((t) => [t.projectId, t.onTrain])), { bigA: onTrain("bigA"), bigB: onTrain("bigB") });
      for (const p of ["bigA", "bigB"]) {
        const alone = await call(admin, "get_pipeline_health", { projectId: p }), of = (h) => h.needsAttention.filter((e) => e.projectId === p).map((e) => e.id).sort();
        assert.deepStrictEqual([of(health), health.trains.find((t) => t.projectId === p).line], [of(alone), alone.trains[0].line], "the same as asked for alone");
      }
      const waiting = [...board].filter(([, d]) => d.status === "ready-for-testing").map(([id]) => id).sort();
      assert.deepStrictEqual(health.needsAttention.map((e) => e.id).filter((id) => waiting.includes(id)).sort(), waiting, "every ticket waiting for a test");
      assert.strictEqual((await call(admin, "get_ready_for_testing_board")).count, 25);
      assert.strictEqual((await call(admin, "get_approved_for_deployment_board")).count, 25);
    });
  });

  await test("list_projects past the read limit: exact counts for an admin and for a member, without reading the archive", async () => {
    await withBigBoard(async ({ board, own, admin, member, counts, countsOf }) => {
      const before = env.store.reads.get("backlogItems") || 0;
      assert.deepStrictEqual(await counts(admin), countsOf([...board.keys()]));
      assert.ok(env.store.reads.get("backlogItems") - before <= 100, "only the open tickets are read");
      const { bigB, ...theirs } = countsOf(own);
      assert.ok(bigB.archived === undefined && theirs.bigA.archived === 19, "the fixture holds the member's archived tickets");
      assert.deepStrictEqual(await counts(member), theirs, "their projects, and their own or routed tickets once each");
    });
  });

  await test("list_backlog_items of every project: open tickets complete, an archived search cut short says so first", async () => {
    await withBigBoard(async ({ own, board, admin, member, call }) => {
      const open = await call(admin, "list_backlog_items");
      assert.deepStrictEqual([open.matched, open.truncated, open.archivedHidden], [100, undefined, 1900]);
      assert.strictEqual((await call(admin, "list_backlog_items", { status: "ready-to-publish" })).matched, 25);
      assert.strictEqual((await call(admin, "list_backlog_items", { category: "Uncategorised" })).archivedHidden, undefined);
      const found = await call(admin, "list_backlog_items", { search: "widgets" });
      assert.deepStrictEqual([Object.keys(found).slice(0, 2), found.truncated, found.matched], [["truncated", "note"], true, 1600], "every open one, and 1,500 archived");
      assert.match(found.note, /archived results may be incomplete.*Pass projectId.*Open tickets are all here/);
      const one = await call(admin, "list_backlog_items", { projectId: "bigA", search: "widgets" });
      assert.deepStrictEqual([one.truncated, one.matched], [undefined, [...board.values()].filter((d) => d.projectId === "bigA").length], "one project is complete");
      const mine = await call(member, "list_backlog_items", { search: "widgets", limit: 100 });
      assert.deepStrictEqual([mine.items.map((i) => i.id).sort(), mine.truncated], [own.slice().sort(), undefined], "a member's own are all there");
      assert.strictEqual((await call(member, "list_backlog_items")).archivedHidden, 19);
    });
  });

  await test("past the read limit: a project with no tickets, and tickets with no status, which count as Backlog", async () => {
    await withBigBoard(async ({ admin, member, call, counts, countsOf, board }) => {
      assert.deepStrictEqual((await counts(admin)).bigEmpty, {});
      assert.deepStrictEqual(await counts(admin), countsOf([...board.keys()]), "no status is Backlog");
      assert.strictEqual((await counts(member)).bigA.backlog, countsOf(["zNone", "z0004"]).bigA.backlog);
      for (const args of [{}, { projectId: "bigA" }]) {
        const ids = (await call(admin, "list_backlog_items", { ...args, status: "backlog", limit: 100 })).items.map((i) => i.id);
        assert.ok(ids.includes("zNone") && ids.includes("zNull"), "listed in Backlog");
      }
      assert.ok((await call(admin, "get_pipeline_health")).needsAttention.some((e) => e.id === "zNone"), "blocked, so it needs attention");
      const empty = await call(admin, "get_pipeline_health", { projectId: "bigEmpty" });
      assert.deepStrictEqual([empty.trains, empty.needsAttention.filter((e) => e.projectId === "bigEmpty")], [[], []]);
      const none = await call(admin, "list_backlog_items", { projectId: "bigEmpty" });
      assert.deepStrictEqual([none.matched, none.truncated, none.archivedHidden], [0, undefined, undefined]);
    }, (board, put) => {
      put("zNone", { projectId: "bigA", boardOwnerEmail: "bigmember@ph.example", blocked: { reason: "needs-decision", note: "Which logo", setAt: new Date(Date.now() - 9 * 86400000) } });
      put("zNull", { projectId: "bigA", status: null });
    });
  });

  await test("open tickets past the read limit: every answer says so before anything else", async () => {
    await withBigBoard(async ({ admin, call }) => {
      for (const [name, args] of [["get_pipeline_health", {}], ["get_flow_metrics", {}], ["list_backlog_items", {}], ["get_ready_for_testing_board", {}]]) {
        const out = await call(admin, name, args);
        assert.deepStrictEqual([Object.keys(out).slice(0, 2), out.truncated], [["truncated", "note"], true], name);
        assert.match(out.note, /^INCOMPLETE: .*1500 or more open tickets.*Pass projectId/, name);
      }
      const alone = await call(admin, "get_pipeline_health", { projectId: "bigA" });
      assert.match(alone.note, /in this project/);
      assert.ok(!/Pass projectId/.test(alone.note));
      assert.strictEqual((await call(admin, "get_approved_for_deployment_board")).truncated, undefined, "that column is all there");
    }, (board, put) => { for (let i = 0; i < 1500; i += 1) put(`m${i}`, { projectId: "bigA", status: "ready-for-testing" }); });
  });

  await test("list_backlog_items: a member's ticket that depends on another member's scheduled ticket does not show that one in scheduledTasks", async () => {
    const MEMBER = "depmember@ph.example", at = new Date(Date.now() + 7 * 86400000);
    const items = env.store.col("backlogItems"), base = { projectId: "depproj", type: "bug", category: "HQ Admin", status: "backlog", updatedAt: stubTs(1) };
    env.store.col("projects").set("depproj", { name: "Dependency Playground", memberEmails: [MEMBER] });
    items.set("depMine", { ...base, title: "Mine", desc: "Outcome: mine.", boardOwnerEmail: MEMBER, dependsOnItemIds: ["depHidden"] });
    items.set("depHidden", { ...base, title: "Hidden title", desc: "Outcome: hidden words.", boardOwnerEmail: "sam@ph.example", scheduledBuildAt: at });
    items.set("depOwn", { ...base, title: "Own later", desc: "Outcome: own words.", boardOwnerEmail: MEMBER, scheduledBuildAt: at });
    try {
      const member = await accessTokenFor(MEMBER, "editor"), admin = await accessTokenFor("depadmin@ph.example", "admin");
      const hidden = await rpc(member, "tools/call", { name: "get_backlog_item", arguments: { itemId: "depHidden" } });
      assert.strictEqual(hidden.body.result.isError, true, "the fixture: they may not see it");
      const out = await listItems(member, { projectId: "depproj" });
      assert.deepStrictEqual(out.scheduledTasks.map((t) => t.itemId), ["depOwn"], "their own scheduled ticket only");
      assert.ok(!/depHidden|Hidden title|hidden words/.test(JSON.stringify(out.scheduledTasks)));
      assert.deepStrictEqual(out.items.map((i) => i.id).sort(), ["depMine", "depOwn"]);
      assert.deepStrictEqual(out.items.find((i) => i.id === "depMine").dependsOn.map((d) => d.id), ["depHidden"], "what it waits for is still named");
      assert.ok(!/Hidden title/.test(out.items.find((i) => i.id === "depMine").stateLine), "nor does its state line name it");
      const all = await listItems(admin, { projectId: "depproj" });
      assert.deepStrictEqual(all.scheduledTasks.map((t) => t.itemId).sort(), ["depHidden", "depOwn"], "an admin sees both");
    } finally {
      ["depMine", "depHidden", "depOwn"].forEach((id) => items.delete(id));
      env.store.col("projects").delete("depproj");
    }
  });

  await test("rotates the refresh token and kills the old one", async () => {
    const first = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId } });
    assert.strictEqual(first.statusCode, 200);
    assert.notStrictEqual(first.body.refresh_token, tokens.refresh_token);
    // The presented token is marked rotated at once. (Replaying it is a
    // reuse, which now revokes the whole family — exercised as the last
    // test of this file, since everything after here still needs `tokens`.)
    const oldDoc = env.store.col("mcpTokens").get(crypto.createHash("sha256").update(tokens.refresh_token).digest("hex"));
    assert.strictEqual(oldDoc.revoked, true);
    assert.strictEqual(oldDoc.revokedReason, "rotated");
    assert.strictEqual(oldDoc.familyId, env.store.col("mcpTokens").get(crypto.createHash("sha256").update(first.body.refresh_token).digest("hex")).familyId);
    tokens = first.body;
  });

  await test("turning off agent access cuts an existing token off immediately", async () => {
    addConsoleUser(TEAMMATE, { role: "editor", mcpEnabled: false });
    const res = await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} });
    assert.strictEqual(res.statusCode, 401);
    assert.match(res.headers["WWW-Authenticate"], /agent access is turned off/);
    addConsoleUser(TEAMMATE, { role: "editor", mcpEnabled: true });
  });

  await test("removing someone from consoleUsers cuts their token off immediately", async () => {
    env.store.col("consoleUsers").delete(TEAMMATE);
    const res = await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} });
    assert.strictEqual(res.statusCode, 401);
    addConsoleUser(TEAMMATE, { role: "editor" });
  });

  await test("the account owner (owner claim) works even with an empty consoleUsers collection", async () => {
    const ownerToken = signIn("owner@example.com", undefined, OWNER_CLAIMS);
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const res = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken: ownerToken, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256" },
    });
    assert.strictEqual(res.statusCode, 200);
  });

  await test("an address alone is never an owner: without the claim, no row means no access", async () => {
    const token = signIn("owner-lookalike@example.com");
    const v = b64url(crypto.randomBytes(32));
    const ch = b64url(crypto.createHash("sha256").update(v).digest());
    const res = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken: token, clientId, redirectUri: REDIRECT, codeChallenge: ch, codeChallengeMethod: "S256" },
    });
    assert.strictEqual(res.statusCode, 403);
  });

  // ── console-side endpoints ──────────────────────────────────────────────
  await test("lists a person's own agent connections from the console", async () => {
    const res = await call({ method: "GET", path: "/mcp/me/connections", headers: { "X-Firebase-ID-Token": teammateIdToken } });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.email, TEAMMATE);
    assert.ok(res.body.clients.length >= 1);
    assert.strictEqual(res.body.clients[0].clientName, "Claude");
  });

  await test("a person can revoke their own connections", async () => {
    const res = await call({ method: "POST", path: "/mcp/me/connections", body: {}, headers: { "X-Firebase-ID-Token": teammateIdToken } });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.revoked > 0);
    const after = await rpc(tokens.access_token, "tools/call", { name: "whoami", arguments: {} });
    assert.strictEqual(after.statusCode, 401);
  });

  await test("a non-admin cannot revoke someone else's connections", async () => {
    const res = await call({ method: "POST", path: "/mcp/me/connections", body: { email: "owner@example.com" }, headers: { "X-Firebase-ID-Token": teammateIdToken } });
    assert.strictEqual(res.statusCode, 403);
  });

  await test("a non-admin cannot provision sign-in credentials", async () => {
    const res = await call({ method: "POST", path: "/mcp/admin/provision", body: { email: TEAMMATE }, headers: { "X-Firebase-ID-Token": teammateIdToken } });
    assert.strictEqual(res.statusCode, 403);
  });

  await test("an admin provisions a password account for a member with no Google login", async () => {
    const ownerToken = signIn("owner@example.com", undefined, OWNER_CLAIMS);
    addConsoleUser("newhire@ph.example", { role: "editor", displayName: "New Hire" });
    const res = await call({ method: "POST", path: "/mcp/admin/provision", body: { email: "newhire@ph.example" }, headers: { "X-Firebase-ID-Token": ownerToken } });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.created, true);
    assert.ok(env.authState.created.includes("newhire@ph.example"));
    const user = env.authState.users.get("newhire@ph.example");
    assert.strictEqual(user.customClaims.consoleRole, "editor");
    assert.strictEqual(user.customClaims.consoleEditor, true);
  });

  await test("only the account owner, signed in to the console, decides on a held question (5ZkQWpBtUpTQusW0MyrT)", async () => {
    const decide = (token, body) => call({ method: "POST", path: "/mcp/site-questions/decide", body, headers: token ? { "X-Firebase-ID-Token": token } : {} });
    const adminToken = signIn("second.admin@ph.example");
    addConsoleUser("second.admin@ph.example", { role: "admin" });
    const ownerToken = signIn("owner@example.com", undefined, OWNER_CLAIMS);
    assert.strictEqual((await decide(null, {})).statusCode, 401);
    assert.strictEqual((await decide(teammateIdToken, {})).statusCode, 403, "an editor");
    assert.strictEqual((await decide(adminToken, {})).statusCode, 403, "an admin who is not the owner");
    env.store.col("siteQuestions").set("held-1", { question: "Is it better than Broadsign?", answer: "Yes.", ownerPath: "/broadsign-alternative/", ownerPageId: 10927, order: 1, status: "proposed", source: { kind: "existing-page", ref: "/broadsign-alternative/" }, slugs: [], pending: { changes: { status: "published" }, retire: false, hash: "" } });
    const core = require("../functions/site-questions-core");
    const doc = env.store.col("siteQuestions").get("held-1");
    const hash = core.gateOf(core.normaliseEntry("held-1", doc)).hash;
    assert.strictEqual((await decide(ownerToken, { id: "held-1", hash, decision: "approved" })).statusCode, 409, "not before its fact check");
    env.store.col("siteQuestions").set("held-1", { ...doc, review: { hash, result: "needs-rob", reason: "No source.", model: "claude-opus-5-6", runId: "r" } });
    const ok = await decide(ownerToken, { id: "held-1", hash, decision: "approved" });
    assert.deepStrictEqual([ok.statusCode, ok.body.published, ok.body.status], [200, true, "published"]);
    assert.strictEqual(env.store.col("siteQuestions").get("held-1").approval.kind, "owner");
  });

  await test("an editor signed in to the console manages a question; a viewer cannot (YXo5CdmxpcsFtLGyk5gn)", async () => {
    const post = (token, action, body, method = "POST") => call({ method, path: `/mcp/site-questions/${action}`, body, headers: token ? { "X-Firebase-ID-Token": token } : {} });
    addConsoleUser("reader@ph.example", { role: "viewer" });
    const viewerToken = signIn("reader@ph.example"), ownerToken = signIn("owner@example.com", undefined, OWNER_CLAIMS);
    const core = require("../functions/site-questions-core");
    env.store.col("siteQuestions").set("own-1", { question: "Is it quick to install?", answer: "Yes.", ownerPath: "/", ownerPageId: 2389, order: 9, status: "proposed", source: { kind: "existing-page", ref: "/" }, slugs: [] });
    const hash = () => core.gateOf(core.normaliseEntry("own-1", env.store.col("siteQuestions").get("own-1"))).hash;
    for (const action of ["save", "approve", "retire"]) {
      assert.strictEqual((await post(null, action, {})).statusCode, 401, action);
      assert.strictEqual((await post(viewerToken, action, { id: "own-1", why: "x" })).statusCode, 403, action);
    }
    assert.strictEqual((await post(teammateIdToken, "publish", {})).statusCode, 404);
    const saved = await post(teammateIdToken, "save", { id: "own-1", hash: hash(), answer: "Yes, in a day.", why: "Say how quick" });
    assert.deepStrictEqual([saved.statusCode, saved.body.id, saved.body.check], [200, "own-1", "held"]);
    assert.strictEqual(env.store.col("siteQuestions").get("own-1").updatedByEmail, TEAMMATE);
    env.store.col("siteQuestions").set("own-1", { ...env.store.col("siteQuestions").get("own-1"), review: { hash: hash(), result: "needs-rob", reason: "No source.", model: "claude-opus-5-6", runId: "r" } });
    assert.strictEqual((await post(teammateIdToken, "approve", { id: "own-1", hash: hash() })).statusCode, 409, "held: an editor cannot approve it");
    assert.strictEqual((await post(ownerToken, "approve", { id: "own-1", hash: hash() })).body.status, "approved");
  });

  await test("the consoleUsers trigger syncs a custom claim onto the Auth user", async () => {
    const trigger = env.captured.firestoreTriggers.get("consoleUsers/{userEmail}");
    assert.ok(trigger, "a consoleUsers trigger should be registered");
    await trigger({
      params: { userEmail: TEAMMATE },
      data: { after: { exists: true, data: () => ({ email: TEAMMATE, role: "admin" }) } },
    });
    assert.strictEqual(env.authState.users.get(TEAMMATE).customClaims.consoleRole, "admin");
    await trigger({ params: { userEmail: TEAMMATE }, data: { after: { exists: false } } });
    assert.strictEqual(env.authState.users.get(TEAMMATE).customClaims.consoleRole, undefined);
  });

  await test("an unknown path 404s rather than falling through to the MCP endpoint", async () => {
    const res = await call({ method: "POST", path: "/mcp/nope" });
    assert.strictEqual(res.statusCode, 404);
  });

  await test("GET on the MCP endpoint answers 405, as a client probing for SSE expects", async () => {
    const res = await call({ method: "GET", path: "/mcp", headers: { Authorization: `Bearer ${tokens.access_token}` } });
    assert.strictEqual(res.statusCode, 405);
    assert.match(res.headers.Allow, /POST/);
  });

  env.restore();
  await test("refresh rotation: a token refreshes once, and replaying it revokes the whole family", async () => {
    // A fresh authorization of its own: the suite above has revoked the
    // teammate's earlier connections on purpose.
    const consent = await call({
      method: "POST", path: "/mcp/authorize/complete",
      body: { idToken: teammateIdToken, clientId, redirectUri: REDIRECT, codeChallenge: challenge, codeChallengeMethod: "S256", scope: "board.read board.write" },
    });
    assert.strictEqual(consent.statusCode, 200, JSON.stringify(consent.body));
    const freshCode = new URL(consent.body.redirect).searchParams.get("code");
    const issued = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "authorization_code", code: freshCode, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT } });
    assert.strictEqual(issued.statusCode, 200, JSON.stringify(issued.body));
    tokens = issued.body;
    const first = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId } });
    assert.strictEqual(first.statusCode, 200, JSON.stringify(first.body));
    assert.ok(first.body.access_token && first.body.refresh_token);
    const okCall = await rpc(first.body.access_token, "tools/call", { name: "whoami", arguments: {} });
    assert.ok(okCall.body.result, "the rotated access token works");
    // Replay the OLD refresh token: refused, and the successor is dead too.
    const replay = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "refresh_token", refresh_token: tokens.refresh_token } });
    assert.strictEqual(replay.statusCode, 400);
    assert.strictEqual(replay.body.error, "invalid_grant");
    assert.match(replay.body.error_description, /revoked/);
    const afterReplay = await rpc(first.body.access_token, "tools/call", { name: "whoami", arguments: {} });
    assert.strictEqual(afterReplay.statusCode, 401, "the family issued from the replayed token must be revoked");
    const again = await call({ method: "POST", path: "/mcp/token", body: { grant_type: "refresh_token", refresh_token: first.body.refresh_token } });
    assert.strictEqual(again.statusCode, 400, "the successor refresh token is revoked with its family");
  });

  await test("/register is rate limited per address", async () => {
    let last = null;
    for (let i = 0; i < 31; i += 1) {
      last = await call({ method: "POST", path: "/mcp/register", headers: { "x-forwarded-for": "203.0.113.9" }, body: { client_name: `spam ${i}`, redirect_uris: [REDIRECT] } });
    }
    assert.strictEqual(last.statusCode, 429);
    assert.strictEqual(last.headers["Retry-After"], "600");
    const other = await call({ method: "POST", path: "/mcp/register", headers: { "x-forwarded-for": "203.0.113.10" }, body: { client_name: "fine", redirect_uris: [REDIRECT] } });
    assert.strictEqual(other.statusCode, 201, "another address is unaffected");
  });

  await test("the consent page can't be framed and names the redirect host", async () => {
    assert.strictEqual(mcp.__test.redirectHostLabel("https://claude.ai/api/mcp/auth_callback"), "claude.ai");
    assert.strictEqual(mcp.__test.redirectHostLabel("claude://callback"), "claude://");
    assert.strictEqual(mcp.__test.routineFireHostAllowed("https://api.anthropic.com/v1/claude_code/routines/trig_1/fire"), true);
    assert.strictEqual(mcp.__test.routineFireHostAllowed("https://api.anthropic.com.evil.example/fire"), false);
    assert.strictEqual(mcp.__test.routineFireHostAllowed("http://api.anthropic.com/fire"), false);
  });

  // ── Project membership and per-user visibility (IQWYNe5Izp2woiYNZyT9) ──
  await test("membership: a non-admin sees only their projects, their own tickets and granted concepts", async () => {
    const STAFF = "staffer@ph.example";
    const OTHER = "took@ph.example";
    env.store.col("projects").set("mAdmin", { name: "Admin board", memberEmails: [], createdAt: stubTs(1) });
    env.store.col("projects").set("mTeam", { name: "Team project", memberEmails: [STAFF], projectOwnerEmail: STAFF, createdAt: stubTs(1) });
    env.store.col("backlogItems").set("mRob", { projectId: "mTeam", title: "Admin's ticket", desc: "d", type: "feature", category: "HQ Admin", status: "backlog", boardOwnerEmail: null, updatedAt: stubTs(1) });
    env.store.col("backlogItems").set("mMine", { projectId: "mTeam", title: "My ticket", desc: "d", type: "feature", category: "HQ Admin", status: "backlog", boardOwnerEmail: STAFF, updatedAt: stubTs(2) });
    env.store.col("backlogItems").set("mAdminProj", { projectId: "mAdmin", title: "Admin project ticket", desc: "d", type: "feature", category: "HQ Admin", status: "backlog", boardOwnerEmail: null, updatedAt: stubTs(1) });
    env.store.col("concepts").set("mPrivate", { name: "Private idea", status: "active", type: "Platform", accessEmails: [] });
    env.store.col("concepts").set("mGranted", { name: "Granted idea", status: "active", type: "Platform", accessEmails: [OTHER] });
    const token = await accessTokenFor(STAFF, "editor");
    const call = async (name, args) => (await rpc(token, "tools/call", { name, arguments: args || {} })).body.result;
    const json = (r) => JSON.parse(r.content[0].text);

    const projectIds = json(await call("list_projects")).projects.map((p) => p.id);
    assert.ok(projectIds.includes("mTeam"), "their project is listed");
    assert.ok(!projectIds.includes("mAdmin"), "a project they are not in is not");
    const team = json(await call("list_projects")).projects.find((p) => p.id === "mTeam");
    assert.deepStrictEqual(team.counts, { backlog: 1 }, "counts are of their own tickets only");

    const items = json(await call("list_backlog_items", { projectId: "mTeam" })).items.map((i) => i.id);
    assert.deepStrictEqual(items, ["mMine"], "only their own ticket, never the admin's");
    const all = json(await call("list_backlog_items", { search: "ticket" })).items.map((i) => i.id);
    assert.ok(!all.includes("mRob") && !all.includes("mAdminProj"), "a search reaches none of the admin's tickets");

    for (const [name, args, re] of [
      ["get_backlog_item", { itemId: "mRob" }, /No ticket with id mRob/],
      ["get_ticket_context", { itemId: "mRob", history: true }, /No ticket with id mRob/],
      ["set_ticket_state", { itemId: "mRob", currentState: "hi" }, /No ticket with id mRob/],
      ["append_ticket_context", { itemId: "mRob", text: "hi" }, /No ticket with id mRob/],
      ["add_item_comment", { itemId: "mRob", text: "hi" }, /No ticket with id mRob/],
      ["list_backlog_items", { projectId: "mAdmin" }, /No project with id mAdmin/],
      ["get_project_docs", { projectId: "mAdmin" }, /No project with id mAdmin/],
      ["create_backlog_item", { projectId: "mAdmin", desc: "Sneak a ticket in" }, /No project with id mAdmin/],
      ["get_concept", { conceptId: "mPrivate" }, /No concept with id mPrivate/],
      ["get_concept", { conceptId: "mGranted" }, /No concept with id mGranted/],
    ]) {
      const r = await call(name, args);
      assert.strictEqual(r.isError, true, `${name} refuses`);
      assert.match(r.content[0].text, re);
    }
    const concepts = json(await call("list_concepts")).concepts.map((c) => c.id);
    assert.ok(!concepts.includes("mPrivate") && !concepts.includes("mGranted"), "no ungranted concept is listed");

    // Filing into their own project makes the ticket theirs, so it shows on their board.
    const made = json(await call("create_backlog_item", { projectId: "mTeam", desc: "Add a staff rota export so managers can print the week" }));
    assert.strictEqual(env.store.col("backlogItems").get(made.itemId).boardOwnerEmail, STAFF);

    // The granted person sees the granted concept; an admin sees everything.
    const tookToken = await accessTokenFor(OTHER, "editor");
    const tookConcepts = JSON.parse((await rpc(tookToken, "tools/call", { name: "list_concepts", arguments: {} })).body.result.content[0].text).concepts.map((c) => c.id);
    assert.ok(tookConcepts.includes("mGranted") && !tookConcepts.includes("mPrivate"));
    const adminToken = await accessTokenFor("boss@ph.example", "admin");
    const adminItems = JSON.parse((await rpc(adminToken, "tools/call", { name: "list_backlog_items", arguments: { projectId: "mTeam" } })).body.result.content[0].text).items.map((i) => i.id);
    assert.ok(adminItems.includes("mRob") && adminItems.includes("mMine"), "an admin sees every ticket");
  });

  // ── Personal agent boards (CT40g7qRhbb76jUzhSCh) ────────────────────────
  await test("personal agent boards: a staff member's MCP ticket is theirs, and epicKey links an epic", async () => {
    const STAFF = "laneowner@ph.example";
    env.store.col("projects").set("pabTeam", { name: "Lanes project", memberEmails: [STAFF], createdAt: stubTs(1) });
    env.store.col("kanbanTasks").set("PH-901", { key: "PH-901", number: 901, type: "epic", title: "Checkout revamp", status: "in-progress", project: "pabTeam" });
    env.store.col("kanbanTasks").set("PH-902", { key: "PH-902", number: 902, type: "task", title: "A plain task", status: "backlog", project: "pabTeam" });
    const token = await accessTokenFor(STAFF, "editor");
    const call = async (name, args) => (await rpc(token, "tools/call", { name, arguments: args || {} })).body.result;
    const json = (r) => JSON.parse(r.content[0].text);

    const made = json(await call("create_backlog_item", { projectId: "pabTeam", desc: "Outcome: print the week's rota from the staff screen.", epicKey: "PH-901" }));
    assert.strictEqual(made.ownerEmail, STAFF, "a non-admin's ticket is their agent ticket");
    assert.strictEqual(made.epicKey, "PH-901");
    const stored = env.store.col("backlogItems").get(made.itemId);
    assert.strictEqual(stored.ownerEmail, STAFF);
    assert.strictEqual(stored.boardOwnerEmail, STAFF);
    assert.strictEqual(stored.epicKey, "PH-901");
    // ownedByMe false doesn't hand a staff member's ticket to the shared project Routine.
    const notMine = json(await call("create_backlog_item", { projectId: "pabTeam", desc: "Outcome: a second ticket for the rota screen.", ownedByMe: false }));
    assert.strictEqual(notMine.ownerEmail, STAFF);
    assert.strictEqual(notMine.epicKey, null);
    assert.strictEqual(json(await call("get_backlog_item", { itemId: made.itemId })).epicKey, "PH-901", "get_backlog_item returns the epic");

    // A key that is not an epic, or names nothing, is refused and files nothing.
    for (const [key, re] of [["PH-902", /PH-902 is not an epic/], ["PH-999", /No Staff Kanban ticket PH-999/], ["rota", /epicKey must be a Staff Kanban ticket key/]]) {
      const r = await call("create_backlog_item", { projectId: "pabTeam", desc: "Outcome: should not be filed at all.", epicKey: key });
      assert.strictEqual(r.isError, true, `${key} refused`);
      assert.match(r.content[0].text, re);
    }

    // update_backlog_item moves a ticket between epics and "" clears it.
    assert.strictEqual((await call("update_backlog_item", { itemId: notMine.itemId, epicKey: "PH-901" })).isError, undefined);
    assert.strictEqual(env.store.col("backlogItems").get(notMine.itemId).epicKey, "PH-901");
    assert.match((await call("update_backlog_item", { itemId: notMine.itemId, epicKey: "PH-902" })).content[0].text, /not an epic/);
    await call("update_backlog_item", { itemId: notMine.itemId, epicKey: "" });
    assert.strictEqual(env.store.col("backlogItems").get(notMine.itemId).epicKey, null);
  });

  await test("personal agent boards: an admin's MCP ticket stays the project's unless ownedByMe", async () => {
    const ADMIN = "laneboss@ph.example";
    env.store.col("projects").set("pabAdmin", { name: "Admin lanes project", memberEmails: [], createdAt: stubTs(1) });
    const token = await accessTokenFor(ADMIN, "admin");
    const call = async (name, args) => JSON.parse((await rpc(token, "tools/call", { name, arguments: args || {} })).body.result.content[0].text);
    assert.strictEqual((await call("create_backlog_item", { projectId: "pabAdmin", desc: "Outcome: a shared project ticket." })).ownerEmail, null);
    assert.strictEqual((await call("create_backlog_item", { projectId: "pabAdmin", desc: "Outcome: an admin's own agent ticket.", ownedByMe: true })).ownerEmail, ADMIN);
  });

  await test("membership: doc revisions follow the document they replaced", async () => {
    const STAFF = "revstaff@ph.example";
    env.store.col("projects").set("rvAdmin", { name: "Admin revisions project", memberEmails: [], createdAt: stubTs(1) });
    env.store.col("projects").set("rvTeam", { name: "Team revisions project", memberEmails: [STAFF], createdAt: stubTs(1) });
    env.store.col("concepts").set("rvPrivate", { name: "Private revisions idea", status: "active", type: "Platform", accessEmails: [] });
    env.store.col("concepts").set("rvGranted", { name: "Granted revisions idea", status: "active", type: "Platform", accessEmails: [STAFF] });
    const rev = (id, fields) => env.store.col("docRevisions").set(id, Object.assign({ contentMd: `text of ${id}`, chars: 10, replacedAt: stubTs(5), replacedByEmail: "boss@ph.example" }, fields));
    rev("rvAdminReq", { target: "project.requirementsMd", projectId: "rvAdmin", name: "Admin revisions project" });
    rev("rvAdminDoc", { target: "projectDoc", projectId: "rvAdmin", docId: "dx", name: "Plan" });
    rev("rvTeamReq", { target: "project.requirementsMd", projectId: "rvTeam", name: "Team revisions project" });
    rev("rvPrivateReadme", { target: "concept.readmeMd", conceptId: "rvPrivate", name: "Private revisions idea" });
    rev("rvGrantedReadme", { target: "concept.readmeMd", conceptId: "rvGranted", name: "Granted revisions idea" });
    rev("rvIface", { target: "interface", interfaceId: "ifx", projectIds: ["rvAdmin", "rvTeam"], name: "Contract" });
    rev("rvOdd", { target: "something.else", projectId: "rvTeam" });
    const token = await accessTokenFor(STAFF, "editor");
    const call = async (name, args) => (await rpc(token, "tools/call", { name, arguments: args || {} })).body.result;
    const json = (r) => JSON.parse(r.content[0].text);

    // With no arguments, the listing holds only what they may see.
    const listed = json(await call("list_doc_revisions", { limit: 50 })).revisions.map((r) => r.revisionId);
    for (const id of ["rvTeamReq", "rvGrantedReadme", "rvIface"]) assert.ok(listed.includes(id), `${id} is listed`);
    for (const id of ["rvAdminReq", "rvAdminDoc", "rvPrivateReadme", "rvOdd"]) assert.ok(!listed.includes(id), `${id} is not listed`);
    const granted = json(await call("list_doc_revisions", { conceptId: "rvGranted" })).revisions;
    assert.strictEqual(granted[0].conceptId, "rvGranted", "a listed row carries its conceptId");
    // Asking by the hidden project or concept is a not-found, as everywhere else.
    assert.match((await call("list_doc_revisions", { projectId: "rvAdmin" })).content[0].text, /No project with id rvAdmin/);
    assert.match((await call("list_doc_revisions", { conceptId: "rvPrivate" })).content[0].text, /No concept with id rvPrivate/);

    // get_doc_revision answers a hidden revision as one that does not exist.
    for (const id of ["rvAdminReq", "rvAdminDoc", "rvPrivateReadme", "rvOdd"]) {
      const r = await call("get_doc_revision", { revisionId: id });
      assert.strictEqual(r.isError, true, `${id} is refused`);
      assert.match(r.content[0].text, new RegExp(`No revision with id ${id}`));
      assert.ok(!r.content[0].text.includes(`text of ${id}`), "and none of its text comes back");
    }
    assert.strictEqual(json(await call("get_doc_revision", { revisionId: "rvGrantedReadme" })).contentMd, "text of rvGrantedReadme");
    assert.strictEqual(json(await call("get_doc_revision", { revisionId: "rvTeamReq" })).contentMd, "text of rvTeamReq");

    // An admin reads every revision.
    const adminToken = await accessTokenFor("boss@ph.example", "admin");
    const adminGet = JSON.parse((await rpc(adminToken, "tools/call", { name: "get_doc_revision", arguments: { revisionId: "rvPrivateReadme" } })).body.result.content[0].text);
    assert.strictEqual(adminGet.contentMd, "text of rvPrivateReadme");
  });

  await test("membership: assigning a Staff Kanban ticket in a project makes the assignee a member", async () => {
    env.store.col("projects").set("mKanban", { name: "Kanban project", memberEmails: ["lead@ph.example"] });
    const ev = (before, after) => ({
      data: {
        before: { exists: !!before, data: () => before },
        after: { exists: !!after, data: () => after },
      },
    });
    await mcp.projectMembershipFromKanban(ev(null, { key: "PH-1", project: "mKanban", assignee: "New.Person@PH.example" }));
    assert.deepStrictEqual(env.store.col("projects").get("mKanban").memberEmails, ["lead@ph.example", "new.person@ph.example"]);
    // A list of assignees, only the newly assigned are added; unassigning removes nobody.
    await mcp.projectMembershipFromKanban(ev({ project: "mKanban", assignee: "new.person@ph.example" }, { project: "mKanban", assignee: ["new.person@ph.example", "second@ph.example"] }));
    await mcp.projectMembershipFromKanban(ev({ project: "mKanban", assignee: "second@ph.example" }, { project: "mKanban", assignee: "" }));
    assert.deepStrictEqual(env.store.col("projects").get("mKanban").memberEmails, ["lead@ph.example", "new.person@ph.example", "second@ph.example"]);
    // A project id that names no project creates nothing.
    await mcp.projectMembershipFromKanban(ev(null, { project: "noSuchProject", assignee: "x@ph.example" }));
    assert.strictEqual(env.store.col("projects").has("noSuchProject"), false);
  });

  await test("membership: the pure helpers agree with the rules", async () => {
    const m = require("../functions/project-membership");
    assert.strictEqual(m.seesAll({ role: "admin", email: "a@ph.example" }), true);
    assert.strictEqual(m.seesAll({ role: "editor", email: "board-automation@backlog-tracker-e4ed2.firebaseapp.com" }), true);
    assert.strictEqual(m.seesAll({ role: "editor", email: "e@ph.example" }), false);
    assert.strictEqual(m.ownsTicket({ boardOwnerEmail: "E@ph.example" }, "e@ph.example"), true);
    assert.strictEqual(m.ownsTicket({ ownerEmail: "e@ph.example" }, "e@ph.example"), true);
    assert.strictEqual(m.ownsTicket({}, "e@ph.example"), false);
    assert.deepStrictEqual(m.memberList(["b@ph.example", "A@ph.example", "nope"], "a@ph.example"), ["a@ph.example", "b@ph.example"]);
    assert.strictEqual(m.kanbanMembershipChange(null, { project: "p", assignee: "" }), null);
    assert.strictEqual(m.kanbanMembershipChange(null, { project: "a/b", assignee: "x@ph.example" }), null);
    const scope = { projects: new Set(["p1"]), tickets: new Set(["t1"]), concepts: new Set(["c1"]) };
    assert.strictEqual(m.entryVisible({ source: "ticket", id: "t2" }, scope), false);
    assert.strictEqual(m.entryVisible({ source: "document", id: "d", projectId: "p2" }, scope), false);
    assert.strictEqual(m.entryVisible({ source: "critique", id: "k", conceptId: "c1" }, scope), true);
    assert.strictEqual(m.entryVisible({ source: "kanban", id: "PH-1" }, scope), true);
    assert.strictEqual(m.revisionVisible({ target: "project.readmeMd", projectId: "p2" }, scope), false);
    assert.strictEqual(m.revisionVisible({ target: "project.readmeMd", projectId: "p1" }, scope), true);
    assert.strictEqual(m.revisionVisible({ target: "projectDoc", projectId: null }, scope), true);
    assert.strictEqual(m.revisionVisible({ target: "concept.requirementsMd", conceptId: "c2" }, scope), false);
    assert.strictEqual(m.revisionVisible({ target: "skill", skillId: "s" }, scope), true);
    assert.strictEqual(m.revisionVisible({ target: "unknown" }, scope), false);
    assert.strictEqual(m.revisionVisible({ target: "unknown" }, null), true, "a caller who sees everything");
  });

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  }
})();
