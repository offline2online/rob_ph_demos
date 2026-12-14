#!/usr/bin/env node
// ph-wp-mcp.js — the personalisationhub.com WordPress MCP (`ph-wordpress`)
// over plain HTTP, for a board session whose own tool list has no
// ph-wordpress tools (JGOn4JkrP6FRwx8L93Q5, 14 Dec 2026).
//
// Why this exists: a Routine session starts with no repository attached and
// clones the repo itself part-way through the run, so the project-scoped
// root `.mcp.json` is never read and `ph-wordpress` never appears as tools,
// even though the environment holds PH_WP_MCP_AUTH and can reach the site.
// On 14 Dec 2026 a PH Website Deploy session found no tools, applied
// nothing, and the train merged without its WordPress side. This script is
// the same server, the same credential and the same `ph-mcp` user, reached
// by a different transport: MCP streamable HTTP, JSON-RPC over POST.
//
//   node backlog-tracker/scripts/ph-wp-mcp.js check
//       Connects, checks the tools the deploy needs are listed, that the
//       user is ph-mcp, and reads one published page. Prints a JSON summary
//       and exits 0; otherwise prints ONE line "ph-wp-mcp: <error>" on
//       stderr and exits 1. That line is the exact error a session puts on
//       the card (ROUTINE_INSTRUCTIONS.md, Deploy flow step 3d).
//   node backlog-tracker/scripts/ph-wp-mcp.js tools
//       Lists the server's tool names, one per line.
//   node backlog-tracker/scripts/ph-wp-mcp.js call <tool> [<json> | @<file> | -]
//       Calls one tool with the given arguments (inline JSON, a file, or
//       stdin) and prints the result as JSON. Exit 1 when the tool reports
//       isError, with its text on stderr.
//
// Rate limits and bot challenges (review of JGOn4JkrP6FRwx8L93Q5): the site
// sits behind Cloudflare, which sometimes answers an automated client with
// HTTP 429 or a "Just a moment..." challenge page. Such a request never
// reached WordPress, so every request is retried with bounded exponential
// backoff (honouring Retry-After, capped) on a 429, a 503 or a challenge
// page. A 502/504 or a network failure is retried only for requests that
// change nothing (initialize, tools/list): a tools/call may have run, so it
// is never sent twice. When the retries run out the error line says it was
// a rate limit or a challenge, so the card shows what actually happened.
//
// The server URL is read from the root `.mcp.json` (`ph-wordpress`), never
// repeated here, so the two cannot drift. The credential is read from
// PH_WP_MCP_AUTH only and is never printed, logged or written anywhere:
// every message this script prints passes through redact(). The repo is
// public — never add a credential to this file or its tests.
"use strict";

const fs = require("fs");
const path = require("path");

const SERVER_NAME = "ph-wordpress";
const AUTH_ENV = "PH_WP_MCP_AUTH";
const EXPECTED_USER = "ph-mcp";
const PROTOCOL_VERSION = "2025-06-18";
// What a PH Website deploy needs (root CLAUDE.md → "Check it is the right
// server"): abilities discovery/execution for posts, angie-* for snippets.
const REQUIRED_TOOLS = ["mcp-adapter-discover-abilities", "mcp-adapter-execute-ability", "angie-list-snippets"];
const DEFAULT_MCP_JSON = path.resolve(__dirname, "..", "..", ".mcp.json");

// Retry policy: up to RETRY_ATTEMPTS tries per request, waiting
// RETRY_BASE_MS, then twice that each time, never more than RETRY_MAX_MS
// (Retry-After counts, capped the same way). About 45 seconds at worst.
const RETRY_ATTEMPTS = 5;
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 20000;
const CHALLENGE_RE = /Just a moment\.\.\.|cf-chl|challenge-platform|cf_chl_opt|Attention Required! \| Cloudflare/i;

class McpError extends Error {}

// True when a response body is a bot-protection challenge page, not MCP.
function isChallengePage(body) {
  return CHALLENGE_RE.test(String(body || "").slice(0, 20000));
}

// How long to wait before try number `attempt` (1-based retry count).
function retryDelayMs(attempt, retryAfter, base = RETRY_BASE_MS, max = RETRY_MAX_MS) {
  const seconds = Number(retryAfter);
  if (retryAfter != null && String(retryAfter).trim() !== "" && Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, max);
  }
  return Math.min(base * 2 ** (attempt - 1), max);
}

// Replaces the credential (and its decoded form) wherever it appears.
function redact(text, secret) {
  let out = String(text == null ? "" : text);
  const s = String(secret || "").trim();
  if (!s) return out;
  const forms = [s];
  try {
    const decoded = Buffer.from(s, "base64").toString("utf8");
    if (decoded && decoded.includes(":")) forms.push(decoded, decoded.slice(decoded.indexOf(":") + 1));
  } catch { /* not base64: the raw value alone is redacted */ }
  for (const f of forms.filter((x) => x && x.length >= 4)) out = out.split(f).join("[redacted]");
  return out;
}

// The ph-wordpress server URL from .mcp.json.
function readServerUrl(mcpJsonPath = DEFAULT_MCP_JSON) {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(mcpJsonPath, "utf8"));
  } catch (err) {
    throw new McpError(`cannot read ${SERVER_NAME} from ${mcpJsonPath}: ${err.message}`);
  }
  const server = cfg && cfg.mcpServers && cfg.mcpServers[SERVER_NAME];
  if (!server || typeof server.url !== "string" || !/^https:\/\//.test(server.url)) {
    throw new McpError(`${mcpJsonPath} has no https url for the ${SERVER_NAME} server`);
  }
  return server.url;
}

// A JSON-RPC reply from either body kind the transport allows: plain JSON,
// or an SSE stream whose `data:` events carry JSON-RPC messages. Returns the
// message whose id matches (or the last one), or null for an empty body.
function parseMcpResponse(body, contentType, id) {
  const text = String(body || "").trim();
  if (!text) return null;
  if (/text\/event-stream/i.test(String(contentType || ""))) {
    const messages = [];
    for (const event of text.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
      if (!data) continue;
      try { messages.push(JSON.parse(data)); } catch { /* a keep-alive or partial event */ }
    }
    if (!messages.length) throw new McpError("the server sent an event stream with no JSON-RPC message");
    return messages.find((m) => m && m.id === id) || messages[messages.length - 1];
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new McpError(`the server answered with something that is not JSON: ${text.slice(0, 160)}`);
  }
}

function createClient({
  url, auth, fetchImpl = globalThis.fetch,
  attempts = RETRY_ATTEMPTS, baseDelayMs = RETRY_BASE_MS, maxDelayMs = RETRY_MAX_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  onRetry = null,
} = {}) {
  if (!auth || !String(auth).trim()) {
    throw new McpError(`${AUTH_ENV} is not set in this session's environment, so the personalisationhub.com WordPress MCP cannot authenticate`);
  }
  if (typeof fetchImpl !== "function") throw new McpError("this Node has no fetch (needs Node 18 or later)");
  let sessionId = null;
  let negotiated = null;
  let nextId = 1;

  async function post(message) {
    const headers = {
      "Authorization": `Basic ${String(auth).trim()}`,
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
    };
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
    if (negotiated) headers["MCP-Protocol-Version"] = negotiated;
    // A tools/call may change the site, so only an answer that proves the
    // request never reached WordPress (429, 503, a challenge page) retries it.
    const safeToRepeat = message.method !== "tools/call";
    const tries = Math.max(1, Number(attempts) || 1);
    let last = null;
    for (let attempt = 1; attempt <= tries; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(message) });
      } catch (err) {
        const why = err && err.cause && err.cause.code ? err.cause.code : (err && err.message) || String(err);
        last = { error: new McpError(`could not reach ${url} (${why})`), retryAfter: null };
        if (safeToRepeat && attempt < tries) { await wait(attempt, null, "network"); continue; }
        throw tries > 1 && safeToRepeat ? new McpError(`${last.error.message} after ${attempt} attempts`) : last.error;
      }
      const get = (h) => (res.headers && typeof res.headers.get === "function" ? res.headers.get(h) : null);
      const body = await res.text();
      // Only an HTML answer can be a challenge page: a JSON or SSE reply is
      // the MCP server's own, even if a page it returns says "Just a moment".
      const challenge = !/json|event-stream/i.test(String(get("content-type") || "")) && isChallengePage(body);
      if (res.ok && !challenge) {
        const sid = get("mcp-session-id");
        if (sid) sessionId = sid;
        return { body, contentType: get("content-type") };
      }
      const status = res.status;
      const blockedAtEdge = status === 429 || status === 503 || challenge;
      const transient = blockedAtEdge || ((status === 502 || status === 504) && safeToRepeat);
      last = { status, body, challenge, retryAfter: get("retry-after") };
      if (transient && attempt < tries) { await wait(attempt, last.retryAfter, challenge ? "challenge" : `HTTP ${status}`); continue; }
      throw httpError(last, attempt, transient);
    }
    throw httpError(last, tries, true);
  }

  async function wait(attempt, retryAfter, why) {
    const ms = retryDelayMs(attempt, retryAfter, baseDelayMs, maxDelayMs);
    if (typeof onRetry === "function") onRetry({ attempt, ms, why });
    await sleep(ms);
  }

  function httpError(last, attempt, retried) {
    if (last && last.error) return last.error;
    const { status, body, challenge } = last;
    const after = retried && attempt > 1 ? ` after ${attempt} attempts` : "";
    if (challenge) {
      return new McpError(`HTTP ${status} from ${url}${after}: a Cloudflare bot challenge page ("Just a moment...") answered instead of the MCP server — the site's bot protection is blocking this session; run it again in a few minutes, or allow the ${EXPECTED_USER} requests through the site's WAF`);
    }
    if (status === 429) {
      return new McpError(`HTTP 429 from ${url}${after}: rate limited by personalisationhub.com — run it again in a few minutes`);
    }
    let detail = String(body || "").slice(0, 200);
    try { const j = JSON.parse(body); detail = (j.error && j.error.message) || j.message || j.code || detail; } catch { /* keep the raw text */ }
    const hint = status === 401 || status === 403
      ? ` — the ${EXPECTED_USER} application password in ${AUTH_ENV} was refused (revoked, mistyped, or the user lost its role)`
      : status === 404 ? " — the MCP Adapter route is not there (plugin disabled or the URL in .mcp.json is wrong)" : "";
    return new McpError(`HTTP ${status} from ${url}${after}: ${detail}${hint}`);
  }

  async function request(method, params) {
    const id = nextId++;
    const { body, contentType } = await post({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
    const reply = parseMcpResponse(body, contentType, id);
    if (!reply) throw new McpError(`empty reply to ${method}`);
    if (reply.error) throw new McpError(`${method} failed: ${reply.error.message || JSON.stringify(reply.error)}`);
    return reply.result;
  }

  async function connect() {
    const result = await request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "board-session-ph-wp-mcp", version: "1" },
    });
    negotiated = (result && result.protocolVersion) || PROTOCOL_VERSION;
    await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    return result;
  }

  async function listTools() {
    const tools = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const result = await request("tools/list", cursor ? { cursor } : undefined);
      tools.push(...((result && result.tools) || []));
      cursor = result && result.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  async function callTool(name, args = {}) {
    return request("tools/call", { name, arguments: args });
  }

  return { connect, listTools, callTool, get sessionId() { return sessionId; } };
}

// The text of a tool result, parsed as JSON when it is JSON.
function toolPayload(result) {
  const text = ((result && result.content) || []).filter((c) => c && c.type === "text").map((c) => c.text).join("\n");
  try { return JSON.parse(text); } catch { return text; }
}

// The connection check every PH Website session runs before relying on the
// server: required tools listed, the user is ph-mcp, one page readable.
async function check(client) {
  const init = await client.connect();
  const names = (await client.listTools()).map((t) => t && t.name).filter(Boolean);
  const missing = REQUIRED_TOOLS.filter((t) => !names.includes(t));
  if (missing.length) throw new McpError(`connected, but the server does not list ${missing.join(", ")} (it lists ${names.length} tools)`);
  const userResult = await client.callTool("core-get-user-info", {});
  if (userResult && userResult.isError) throw new McpError(`core-get-user-info failed: ${JSON.stringify(toolPayload(userResult)).slice(0, 160)}`);
  const user = toolPayload(userResult);
  const login = user && typeof user === "object" ? user.user_login : null;
  if (login !== EXPECTED_USER) throw new McpError(`authenticated as ${login ? `"${login}"` : "an unknown user"}, not ${EXPECTED_USER}`);
  const pageResult = await client.callTool("core-content-query", { where: { type: "page" }, pagination: { per_page: 1 } });
  if (pageResult && pageResult.isError) throw new McpError(`reading a page as ${EXPECTED_USER} failed: ${JSON.stringify(toolPayload(pageResult)).slice(0, 160)}`);
  const pages = toolPayload(pageResult);
  const page = pages && Array.isArray(pages.items) ? pages.items[0] : null;
  if (!page) throw new McpError(`reading a page as ${EXPECTED_USER} returned no page`);
  return {
    ok: true,
    server: (init && init.serverInfo && init.serverInfo.name) || null,
    user: login,
    toolCount: names.length,
    requiredTools: REQUIRED_TOOLS,
    page: { id: page.id, slug: page.slug, status: page.status },
  };
}

function readArgs(spec) {
  if (spec === undefined) return {};
  const raw = spec === "-" ? fs.readFileSync(0, "utf8") : spec.startsWith("@") ? fs.readFileSync(spec.slice(1), "utf8") : spec;
  try { return JSON.parse(raw); } catch (err) { throw new McpError(`arguments are not JSON: ${err.message}`); }
}

async function main(argv = process.argv.slice(2), env = process.env, io = { out: process.stdout, err: process.stderr }, clientOptions = {}) {
  const auth = env[AUTH_ENV];
  const say = (s) => io.out.write(`${redact(s, auth)}\n`);
  try {
    const [cmd, ...rest] = argv;
    if (!["check", "tools", "call"].includes(cmd)) {
      throw new McpError("usage: ph-wp-mcp.js check | tools | call <tool> [<json> | @<file> | -]");
    }
    const client = createClient({ ...clientOptions, url: readServerUrl(env.PH_WP_MCP_JSON || DEFAULT_MCP_JSON), auth });
    if (cmd === "check") {
      say(JSON.stringify(await check(client), null, 2));
    } else if (cmd === "tools") {
      await client.connect();
      say((await client.listTools()).map((t) => t.name).join("\n"));
    } else {
      const [tool, spec] = rest;
      if (!tool) throw new McpError("call needs a tool name");
      const args = readArgs(spec);
      await client.connect();
      const result = await client.callTool(tool, args);
      if (result && result.isError) throw new McpError(`${tool} reported an error: ${JSON.stringify(toolPayload(result)).slice(0, 400)}`);
      say(JSON.stringify(toolPayload(result), null, 2));
    }
    return 0;
  } catch (err) {
    const message = err instanceof McpError ? err.message : `unexpected failure: ${err && err.message ? err.message : String(err)}`;
    io.err.write(`ph-wp-mcp: ${redact(message, auth).replace(/\s+/g, " ").trim()}\n`);
    return 1;
  }
}

module.exports = { McpError, REQUIRED_TOOLS, RETRY_ATTEMPTS, isChallengePage, retryDelayMs, EXPECTED_USER, AUTH_ENV, redact, readServerUrl, parseMcpResponse, createClient, toolPayload, check, main };

if (require.main === module) {
  main().then((code) => { process.exitCode = code; });
}
