// The real @modelcontextprotocol/sdk client, connecting to the real
// functions/mcp-server.js over real HTTP (mcp-live-server.js).
//
// mcp-server.test.js proves the logic; this proves the WIRE. The SDK does its
// own discovery, dynamic client registration, PKCE and token exchange here —
// none of it is simulated — so this is what catches a metadata document a real
// client won't accept, a redirect a real client won't follow, or a transport
// detail (405 on GET, 202 on a notification, the WWW-Authenticate hint) that
// an in-process test would never exercise.
//
// The only scripted part is the human's click on the consent page: that POSTs
// the signed-in Firebase ID token to /mcp/authorize/complete exactly as the
// page's own JavaScript does.
//
// Run with:  npm run test:client   (.mjs because it is ESM, alongside CJS suites)
import assert from "assert";
import { createRequire } from "module";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";

const require = createRequire(import.meta.url);
const { server } = require("./mcp-live-server.js");

const PORT = 8100;
const BASE = `http://localhost:${PORT}/mcp`;
const REDIRECT = "http://localhost:9999/callback";

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`FAIL  ${name}\n      ${err && err.message}`); }
}

// The SDK's OAuthClientProvider contract, backed by plain variables.
let clientInfo, tokens, verifier, authorizationUrl;
const provider = {
  get redirectUrl() { return REDIRECT; },
  get clientMetadata() {
    return {
      client_name: "MCP SDK test client",
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "board.read board.write",
    };
  },
  clientInformation() { return clientInfo; },
  saveClientInformation(info) { clientInfo = info; },
  tokens() { return tokens; },
  saveTokens(t) { tokens = t; },
  saveCodeVerifier(v) { verifier = v; },
  codeVerifier() { return verifier; },
  redirectToAuthorization(url) { authorizationUrl = url; },
};

const text = (result) => JSON.parse(result.content[0].text);

await new Promise((r) => server.listen(PORT, r));
console.log("\nReal MCP client ↔ real mcp-server.js, over HTTP\n");

const client = new Client({ name: "ph-console-test-client", version: "1.0.0" });
let transport = new StreamableHTTPClientTransport(new URL(BASE), { authProvider: provider });

await test("an unauthenticated connect is refused, and the client discovers the sign-in flow", async () => {
  await assert.rejects(() => client.connect(transport), (err) => err instanceof UnauthorizedError);
  assert.ok(authorizationUrl, "the client should have been sent to an authorization endpoint");
  assert.strictEqual(authorizationUrl.pathname, "/mcp/authorize");
});

await test("the client registered itself dynamically — nothing configured by hand", async () => {
  assert.ok(clientInfo && clientInfo.client_id, "no client_id was issued");
  assert.match(clientInfo.client_id, /^mcpc_/);
});

await test("the consent page renders, offering Google and email/password", async () => {
  const resp = await fetch(authorizationUrl);
  assert.strictEqual(resp.status, 200);
  const html = await resp.text();
  assert.match(html, /Connect your agent/);
  assert.match(html, /Sign in with Google/);
  assert.match(html, /or use your email and password/);
});

let code;
await test("signing in as a team member yields an authorization code", async () => {
  const q = authorizationUrl.searchParams;
  const resp = await fetch(`http://localhost:${PORT}/mcp/authorize/complete`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idToken: "firebase-id-token-sam",
      clientId: q.get("client_id"), redirectUri: q.get("redirect_uri"), state: q.get("state"),
      scope: q.get("scope"), codeChallenge: q.get("code_challenge"), codeChallengeMethod: q.get("code_challenge_method"),
      resource: q.get("resource"),
    }),
  });
  assert.strictEqual(resp.status, 200);
  const { redirect } = await resp.json();
  code = new URL(redirect).searchParams.get("code");
  assert.ok(code);
});

await test("the SDK exchanges the code with PKCE and gets a bearer token", async () => {
  await transport.finishAuth(code);
  assert.strictEqual(tokens.token_type, "Bearer");
  assert.strictEqual(tokens.expires_in, 3600);
  assert.match(tokens.scope, /board\.write/);
  assert.ok(tokens.refresh_token);
});

await test("the client connects and the server identifies itself", async () => {
  transport = new StreamableHTTPClientTransport(new URL(BASE), { authProvider: provider });
  await client.connect(transport);
  const info = client.getServerVersion();
  assert.strictEqual(info.name, "ph-agent-console");
});

await test("the server instructions name the deploy tool and fit the length a host delivers whole", async () => {
  const text = client.getInstructions();
  assert.match(text, /approve_deploy_to_main/);
  assert.ok(text.length <= 3700, `instructions are ${text.length} characters`);
});

await test("a real client sees the PH mark on serverInfo", async () => {
  const info = client.getServerVersion();
  assert.strictEqual(info.title, "PH Agent Console");
  assert.ok(Array.isArray(info.icons) && info.icons.length, "the SDK should surface icons");
  assert.strictEqual(info.icons[0].mimeType, "image/svg+xml");
  // The SDK validates serverInfo against ImplementationSchema, so this also
  // proves the icon shape is one a real client will accept rather than drop.
  assert.ok(info.icons.every((i) => typeof i.src === "string" && i.src.startsWith("http")));
});

await test("every advertised icon is actually served, not just named", async () => {
  // A 404 here would show as a blank tile in the connector list — the exact
  // failure this change exists to fix — and nothing else would catch it.
  const info = client.getServerVersion();
  const fs = await import("fs");
  const path = await import("path");
  const { fileURLToPath } = await import("url");
  // Resolved from this file, not process.cwd(), so the check holds however
  // the suite is invoked.
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
  for (const icon of info.icons) {
    const file = path.join(publicDir, new URL(icon.src).pathname);
    assert.ok(fs.existsSync(file), `${icon.src} has no file at ${file}`);
    assert.ok(fs.statSync(file).size > 100, `${icon.src} is suspiciously small`);
  }
});

await test("prompts: project_handover is listed and getPrompt returns one user text message", async () => {
  const { prompts } = await client.listPrompts();
  assert.ok(prompts.some((x) => x.name === "project_handover"));
  const got = await client.getPrompt({ name: "project_handover", arguments: { project: "a" } }).catch((err) => err);
  // The SDK validates the shape of a successful result; an unmatched project
  // is a -32602 error, which is also a correct answer from the wire.
  if (got && got.messages) {
    assert.strictEqual(got.messages.length, 1);
    assert.strictEqual(got.messages[0].role, "user");
    assert.strictEqual(got.messages[0].content.type, "text");
  } else {
    assert.match(String(got && got.message), /project/i);
  }
});

await test("tools/list returns the whole surface", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  // Every tool the server exposes, pinned deliberately: adding a tool to
  // mcp-server.js means adding it here too. This list fell behind on 24–25
  // Sep 2026 — approve_deploy_to_main, the two column boards, the skill
  // feedback loop, the routine binding and get_routine_setup_instructions
  // landed via the train, whose GITHUB_TOKEN merges don't fire this
  // workflow's push trigger, so nothing ran this test until the next PR.
  // The Concept Incubator tools (add_concept_comment, get_concept,
  // list_concepts, set_concept_readme/_requirements) fell behind the same way
  // on 25 Sep 2026 and were caught on 28 Sep; set_blocked/clear_blocked and
  // set_phase_skill_bindings (PR #270, 30 Sep) likewise, caught the same day.
  assert.deepStrictEqual(names, [
    "add_concept_comment", "add_concept_critique", "add_item_comment", "add_lead_contact", "add_lead_note", "append_ticket_context", "approve_deploy_to_main", "approve_for_deployment", "archive_backlog_items", "archive_lead", "ask_visibility_engine", "check_my_agent_console", "clear_blocked", "comment_on_faq_revision", "create_backlog_item", "create_concept",
    "create_faq_article", "create_interface", "create_lead", "create_leads", "create_project_document", "create_scheduled_task", "delete_backlog_items", "delete_interface", "delete_lead",
    "delete_project_document", "delete_scheduled_task", "delete_skill", "demote_project", "describe_script_tools", "fail_testing", "finalise_project", "get_ace_opportunity", "get_approved_for_deployment_board", "get_artifact_version", "get_backlog_item", "get_capability_register",
    "get_company_brief", "get_concept", "get_doc_revision", "get_documentation", "get_duplicate_report", "get_faq_article", "get_faq_revision", "get_flow_metrics", "get_insight", "get_lead", "get_pipeline_health", "get_project_docs", "get_project_document",
    "get_ready_for_testing_board", "get_routine_setup_instructions", "get_site_question", "get_skill", "get_support_thread", "get_sync_status", "get_ticket_context", "get_topic_context", "get_visibility_summary",
    // Staff Kanban (functions/kanban.js, 21 Oct 2026).
    "kanban_active_context", "kanban_assign_task", "kanban_attach_file", "kanban_attach_uploaded", "kanban_capture_screenshot", "kanban_capture_screenshots", "kanban_check_criteria", "kanban_comment", "kanban_create_contract_ticket", "kanban_create_task", "kanban_create_tasks", "kanban_create_upload_url", "kanban_delete_comment", "kanban_edit_comment", "kanban_flag_task", "kanban_get_staff_names", "kanban_get_task", "kanban_list_notifications", "kanban_list_people",
    "kanban_list_tasks", "kanban_mark_notifications_read", "kanban_move_task", "kanban_my_work", "kanban_release_report", "kanban_remove_attachment", "kanban_search_tickets", "kanban_send_to_my_agents", "kanban_set_staff_pronunciation", "kanban_update_task",
    "link_lead_customer_account", "link_lead_prospect", "list_ace_opportunities", "list_aidan_runs", "list_artifact_versions", "list_backlog_items",
    "list_concept_critiques", "list_concepts", "list_doc_revisions", "list_documentation", "list_faq_categories", "list_insights", "list_leads", "list_pending_faq_revisions", "list_project_documents", "list_projects", "list_prospects", "list_scheduled_tasks", "list_script_runs", "list_search_runs", "list_site_questions", "list_skill_misses",
    "list_skills", "list_support_threads", "list_visibility_questions", "mark_skill_reviewed", "pause_scheduled_task", "record_site_question_review", "record_visibility_check", "remove_lead_contact", "report_skill_miss", "restore_lead", "resume_scheduled_task", "retire_site_question", "run_script", "search_console", "search_faq", "send_to_build", "set_advanced_routine_binding", "set_blocked", "set_concept_artifact", "set_concept_description", "set_concept_readme",
    "set_concept_requirements", "set_concept_type", "set_faq_visibility", "set_my_routine_binding", "set_phase_skill_bindings",
    "set_project_artifact", "set_project_description", "set_project_readme", "set_project_requirements", "set_project_type", "set_site_question_page_sync", "set_ticket_state", "set_visibility_check_schedule", "setup_my_agent_console", "snapshot_project_artifact", "sync_site_questions", "synthesise_concept_critiques", "unfreeze_project", "unlink_lead_customer_account", "unlink_lead_prospect", "update_backlog_item",
    "update_faq_article", "update_interface", "update_lead", "update_lead_contact", "update_lead_stage", "update_project_document", "update_scheduled_task", "update_skill",
    "upload_skill", "upsert_prospects", "upsert_site_question", "whoami",
  ]);
});

await test("whoami names the signed-in person, not a shared key", async () => {
  const me = text(await client.callTool({ name: "whoami", arguments: {} }));
  assert.strictEqual(me.email, "sam@ph.example");
  assert.strictEqual(me.role, "editor");
  assert.strictEqual(me.canWrite, true);
});

await test("list_projects returns projects with pipeline counts", async () => {
  const out = text(await client.callTool({ name: "list_projects", arguments: {} }));
  const lvp = out.projects.find((p) => p.id === "proj-lvp");
  assert.strictEqual(lvp.name, "Live Visitor Profile");
  assert.strictEqual(lvp.counts["ready-for-testing"], 1);
});

let filedId;
await test("create_backlog_item files a ticket into Backlog with a guessed area", async () => {
  const out = text(await client.callTool({
    name: "create_backlog_item",
    arguments: { projectId: "proj-lvp", desc: "Pricing grid shows a stale RRP after HQ changes it.", type: "bug" },
  }));
  assert.strictEqual(out.created, true);
  assert.strictEqual(out.status, "backlog");
  assert.strictEqual(out.category, "Pricing & Offers");
  filedId = out.itemId;
});

await test("the filed ticket reads back with the person's email on it", async () => {
  const item = text(await client.callTool({ name: "get_backlog_item", arguments: { itemId: filedId } }));
  assert.strictEqual(item.project, "Live Visitor Profile");
  assert.strictEqual(item.notes[0].author, "sam@ph.example");
});

await test("add_item_comment is attributed to the person", async () => {
  const out = text(await client.callTool({ name: "add_item_comment", arguments: { itemId: "tick-1", text: "Reproduced on the preview link." } }));
  assert.strictEqual(out.author, "sam@ph.example");
});

await test("search_faq finds a published help-centre article", async () => {
  const out = text(await client.callTool({ name: "search_faq", arguments: { query: "local offer rrp" } }));
  assert.strictEqual(out.results[0].title, "Setting a local offer in Retail Admin");
  assert.strictEqual(out.results[0].docType, "how-to");
});

await test("a real client can read a project's docs and write them back", async () => {
  // The whole point of the documentation tools: read, revise, write, with no
  // token beyond the OAuth session this client already holds.
  const before = text(await client.callTool({ name: "get_project_docs", arguments: { projectId: "proj-lvp" } }));
  assert.strictEqual(before.name, "Live Visitor Profile");

  const written = text(await client.callTool({
    name: "set_project_requirements",
    arguments: { projectId: "proj-lvp", contentMd: "# Requirements\n\nAttribute envelope, deadline model, trust zones." },
  }));
  assert.strictEqual(written.updated, true);

  const after = text(await client.callTool({ name: "get_project_docs", arguments: { projectId: "proj-lvp" } }));
  assert.match(after.requirementsMd, /trust zones/);
});

await test("a real client lists, searches and pages a project's documents", async () => {
  await client.callTool({ name: "set_project_requirements", arguments: { projectId: "proj-lvp", contentMd: "# Requirements\n\n## Trust zones\n\nAttribute envelope, deadline model, trust zones." } });
  const list = text(await client.callTool({ name: "list_project_documents", arguments: { projectId: "proj-lvp" } }));
  assert.strictEqual(list.requirements.id, "requirements");
  assert.ok(list.requirements.chars > 0);
  assert.strictEqual(list.nextOffset, null);
  assert.strictEqual(JSON.stringify(list).includes("contentMd"), false, "no document text in the list");
  const found = text(await client.callTool({ name: "list_project_documents", arguments: { projectId: "proj-lvp", query: "deadline model" } }));
  assert.strictEqual(found.matches[0].docId, "requirements");
  assert.strictEqual(found.matches[0].heading, "Trust zones");
  const doc = text(await client.callTool({ name: "get_project_document", arguments: { projectId: "proj-lvp", docId: "requirements", maxChars: 20 } }));
  assert.strictEqual(doc.content.length, 20);
  assert.strictEqual(doc.nextOffset, 20);
  assert.strictEqual(doc.outline.length, 2);
  const sec = text(await client.callTool({ name: "get_project_document", arguments: { projectId: "proj-lvp", docId: "requirements", section: "trust" } }));
  assert.match(sec.content, /^## Trust zones/);
  const bad = await client.callTool({ name: "get_project_document", arguments: { projectId: "proj-lvp", docId: "nope" } });
  assert.strictEqual(bad.isError, true);
});

await test("a replaced document is recoverable through the client", async () => {
  await client.callTool({ name: "set_project_requirements", arguments: { projectId: "proj-lvp", contentMd: "# Requirements\n\nOops, truncated." } });
  const list = text(await client.callTool({ name: "list_doc_revisions", arguments: { projectId: "proj-lvp" } }));
  assert.ok(list.revisions.length >= 1);
  const revision = text(await client.callTool({ name: "get_doc_revision", arguments: { revisionId: list.revisions[0].revisionId } }));
  assert.match(revision.contentMd, /trust zones/, "the newest revision should hold the text that was just replaced");
  // Restoring is just writing it back — no separate restore tool needed.
  await client.callTool({ name: "set_project_requirements", arguments: { projectId: "proj-lvp", contentMd: revision.contentMd } });
  const restored = text(await client.callTool({ name: "get_project_docs", arguments: { projectId: "proj-lvp" } }));
  assert.match(restored.requirementsMd, /trust zones/);
});

await test("the client is told which tools are destructive", async () => {
  const { tools } = await client.listTools();
  const destructive = tools.filter((t) => t.annotations && t.annotations.destructiveHint).map((t) => t.name).sort();
  assert.deepStrictEqual(destructive, ["delete_backlog_items", "delete_interface", "delete_lead", "delete_project_document", "delete_scheduled_task", "delete_skill"]);
  const docWrite = tools.find((t) => t.name === "set_project_requirements");
  assert.strictEqual(docWrite.annotations.readOnlyHint, false);
  assert.strictEqual(docWrite.annotations.destructiveHint, false);
});

// The two column boards are MCP Apps (SEP-1865): the SDK client must see the
// ui:// binding on the tool, be able to read the view as a resource, and get
// the column back as structuredContent — the three things a host that
// renders MCP Apps needs. See functions/mcp-app-views.js.
await test("the two board tools are MCP Apps: the SDK sees their ui:// binding on tools/list", async () => {
  const { tools } = await client.listTools();
  const rft = tools.find((t) => t.name === "get_ready_for_testing_board");
  assert.strictEqual(rft._meta.ui.resourceUri, "ui://backlog-tracker/ready-for-testing");
  const afd = tools.find((t) => t.name === "get_approved_for_deployment_board");
  assert.strictEqual(afd._meta.ui.resourceUri, "ui://backlog-tracker/approved-for-deployment");
});

await test("the SDK can list and read the views as resources with the MCP Apps mimeType", async () => {
  const { resources } = await client.listResources();
  assert.deepStrictEqual(resources.map((r) => r.uri).sort(), ["ui://backlog-tracker/approved-for-deployment", "ui://backlog-tracker/ready-for-testing"]);
  const { contents } = await client.readResource({ uri: "ui://backlog-tracker/ready-for-testing" });
  assert.strictEqual(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(contents[0].text, /ui\/initialize/);
  assert.strictEqual(contents[0]._meta.ui.prefersBorder, true);
});

await test("get_ready_for_testing_board's result carries the column as structuredContent for the view", async () => {
  const out = await client.callTool({ name: "get_ready_for_testing_board", arguments: { projectId: "proj-lvp" } });
  assert.strictEqual(out.isError, undefined);
  assert.strictEqual(out.structuredContent.count, 1);
  assert.strictEqual(out.structuredContent.items[0].id, "tick-1");
  assert.strictEqual(out.structuredContent.items[0].project, "Live Visitor Profile");
  assert.ok(out.content.every((b) => b.type === "text"), "text for the model; the view gets structuredContent");
});

await test("a tool error comes back as a tool error, not a transport failure", async () => {
  const out = await client.callTool({ name: "create_backlog_item", arguments: { projectId: "nope", desc: "x" } });
  assert.strictEqual(out.isError, true);
  assert.match(out.content[0].text, /No project with id nope/);
});

await test("there is no deploy tool under that name — the one deliberate carve-out is approve_deploy_to_main, narrowly scoped, not this", async () => {
  await assert.rejects(
    () => client.callTool({ name: "deploy_to_main", arguments: {} }),
    (err) => /Unknown tool/.test(String(err.message)),
  );
});

await test("a request with no token gets 401 and is told where to authenticate", async () => {
  const resp = await fetch(BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.strictEqual(resp.status, 401);
  assert.match(resp.headers.get("www-authenticate") || "", /resource_metadata=/);
});

await test("the two discovery documents are reachable where a client looks for them", async () => {
  const prm = await fetch(`http://localhost:${PORT}/.well-known/oauth-protected-resource/mcp`);
  assert.strictEqual(prm.status, 200);
  assert.strictEqual((await prm.json()).resource, BASE);
  const asm = await fetch(`http://localhost:${PORT}/.well-known/oauth-authorization-server`);
  assert.strictEqual(asm.status, 200);
  assert.deepStrictEqual((await asm.json()).code_challenge_methods_supported, ["S256"]);
});

await client.close();
server.close();

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
}
