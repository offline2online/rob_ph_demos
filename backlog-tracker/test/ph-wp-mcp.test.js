// scripts/ph-wp-mcp.js — the personalisationhub.com WordPress MCP over plain
// HTTP for a session whose tool list has no ph-wordpress tools
// (JGOn4JkrP6FRwx8L93Q5, 14 Dec 2026). A stubbed server, no network:
//   - the URL comes from the root .mcp.json, never from the script;
//   - initialize → session id and protocol version are sent on every later
//     call; JSON and SSE replies are both read;
//   - `check` passes only with the deploy's tools listed, as ph-mcp, with a
//     page readable, and otherwise prints ONE secret-free error line;
//   - the credential (and its decoded password) never appears in output;
//   - a 429, 503 or Cloudflare challenge page is retried with bounded
//     backoff (a tools/call only when it never reached WordPress), and the
//     final error line names the rate limit or challenge.
//
// Run with:  node test/ph-wp-mcp.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mcp = require("../scripts/ph-wp-mcp.js");

// A fake credential: base64 of "ph-mcp:fake pass word" with spaces removed.
const PASSWORD = "fakepassword1234";
const AUTH = Buffer.from(`ph-mcp:${PASSWORD}`).toString("base64");
const URL = "https://personalisationhub.com/wp-json/mcp/mcp-adapter-default-server";

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`  FAIL ${name}`); }
}

// A tiny MCP Adapter: options change what it answers.
function fakeServer(o = {}) {
  const calls = [];
  const tools = o.tools || ["mcp-adapter-discover-abilities", "mcp-adapter-execute-ability", "angie-list-snippets", "core-get-user-info", "core-content-query"];
  const fetchImpl = async (url, init) => {
    const msg = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, msg });
    const headers = new Map([["content-type", o.sse ? "text/event-stream" : "application/json; charset=UTF-8"]]);
    if (msg.method === "initialize") headers.set("mcp-session-id", "sess-1");
    const res = (status, body) => ({ ok: status < 300, status, headers: { get: (h) => headers.get(h.toLowerCase()) || null }, text: async () => body });
    if (o.status) return res(o.status, JSON.stringify({ code: "rest_forbidden", message: "Sorry, you are not allowed to do that." }));
    if (!msg.id) return res(202, "");
    let result;
    if (msg.method === "initialize") result = { protocolVersion: "2025-06-18", serverInfo: { name: "MCP Adapter Default Server" } };
    else if (msg.method === "tools/list") result = { tools: tools.map((name) => ({ name })) };
    else if (msg.method === "tools/call" && msg.params.name === "core-get-user-info") result = { content: [{ type: "text", text: JSON.stringify({ user_login: o.user || "ph-mcp", roles: ["administrator"] }) }] };
    else if (msg.method === "tools/call" && msg.params.name === "core-content-query") result = o.pageError ? { content: [{ type: "text", text: "Permission denied" }], isError: true } : { content: [{ type: "text", text: JSON.stringify({ items: [{ id: 10785, slug: "run-your-own-rmn", status: "publish" }] }) }] };
    else result = { content: [{ type: "text", text: JSON.stringify({ echoed: msg.params }) }] };
    const body = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result });
    return res(200, o.sse ? `event: message\ndata: ${body}\n\n` : body);
  };
  return { fetchImpl, calls };
}

(async () => {
  await test("readServerUrl reads ph-wordpress from the repo's own .mcp.json", () => {
    assert.strictEqual(mcp.readServerUrl(), URL);
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "phwp-")), ".mcp.json");
    fs.writeFileSync(tmp, JSON.stringify({ mcpServers: { other: { url: "https://x" } } }));
    assert.throws(() => mcp.readServerUrl(tmp), /has no https url for the ph-wordpress server/);
  });

  await test("check passes: tools listed, ph-mcp, one page read; session id and protocol version sent after initialize", async () => {
    const srv = fakeServer();
    const out = await mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: srv.fetchImpl }));
    assert.strictEqual(out.ok, true);
    assert.strictEqual(out.user, "ph-mcp");
    assert.deepStrictEqual(out.page, { id: 10785, slug: "run-your-own-rmn", status: "publish" });
    assert.strictEqual(srv.calls[0].headers.Authorization, `Basic ${AUTH}`);
    assert.ok(!("Mcp-Session-Id" in srv.calls[0].headers));
    for (const c of srv.calls.slice(1)) {
      assert.strictEqual(c.headers["Mcp-Session-Id"], "sess-1");
      assert.strictEqual(c.headers["MCP-Protocol-Version"], "2025-06-18");
    }
  });

  await test("SSE replies are read the same as JSON", async () => {
    const out = await mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: fakeServer({ sse: true }).fetchImpl }));
    assert.strictEqual(out.user, "ph-mcp");
    assert.deepStrictEqual(mcp.parseMcpResponse(": keep-alive\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{}}\n\n", "text/event-stream", 7), { jsonrpc: "2.0", id: 7, result: {} });
  });

  await test("check fails closed: missing deploy tools, the wrong user, an unreadable page", async () => {
    await assert.rejects(mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: fakeServer({ tools: ["core-get-user-info"] }).fetchImpl })), /does not list mcp-adapter-discover-abilities, mcp-adapter-execute-ability, angie-list-snippets/);
    await assert.rejects(mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: fakeServer({ user: "admin" }).fetchImpl })), /authenticated as "admin", not ph-mcp/);
    await assert.rejects(mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: fakeServer({ pageError: true }).fetchImpl })), /reading a page as ph-mcp failed/);
  });

  await test("no PH_WP_MCP_AUTH: one exact error line, exit 1", async () => {
    let out = ""; let err = "";
    const code = await mcp.main(["check"], {}, { out: { write: (s) => { out += s; } }, err: { write: (s) => { err += s; } } });
    assert.strictEqual(code, 1);
    assert.strictEqual(out, "");
    assert.strictEqual(err, "ph-wp-mcp: PH_WP_MCP_AUTH is not set in this session's environment, so the personalisationhub.com WordPress MCP cannot authenticate\n");
  });

  await test("a refused password names the cause and never prints the credential", async () => {
    const client = mcp.createClient({ url: URL, auth: AUTH, fetchImpl: fakeServer({ status: 401 }).fetchImpl });
    const e = await client.connect().then(() => null, (x) => x);
    assert.match(e.message, /^HTTP 401 .*the ph-mcp application password in PH_WP_MCP_AUTH was refused/);
    assert.ok(!e.message.includes(AUTH) && !e.message.includes(PASSWORD));
  });

  await test("redact removes the base64 value, the decoded pair and the password alone", () => {
    const text = `a ${AUTH} b ph-mcp:${PASSWORD} c ${PASSWORD} d`;
    const out = mcp.redact(text, AUTH);
    assert.ok(!out.includes(AUTH) && !out.includes(PASSWORD), out);
    assert.match(out, /^a \[redacted\] b \[redacted\] c \[redacted\] d$/);
  });

  await test("main: unknown command prints usage, one line", async () => {
    let err = "";
    const code = await mcp.main(["publish"], { PH_WP_MCP_AUTH: AUTH }, { out: { write() {} }, err: { write: (s) => { err += s; } } });
    assert.strictEqual(code, 1);
    assert.match(err, /^ph-wp-mcp: usage: ph-wp-mcp\.js check \| tools \| call/);
    assert.strictEqual(err.trim().split("\n").length, 1);
  });

  // ── Rate limits and challenges (review of JGOn4JkrP6FRwx8L93Q5) ─────────
  // `flaky(plan)` answers the first requests per plan entry before the real
  // fake server: {status, body?, retryAfter?, throws?, method?} — method
  // limits an entry to that JSON-RPC method.
  const CHALLENGE = "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script src=\"/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1\"></script></body></html>";
  function flaky(plan, o = {}) {
    const server = fakeServer(o);
    const queue = plan.slice();
    const sent = [];
    const fetchImpl = async (url, init) => {
      const msg = JSON.parse(init.body);
      sent.push(msg.method);
      const i = queue.findIndex((p) => !p.method || p.method === msg.method);
      if (i >= 0) {
        const p = queue.splice(i, 1)[0];
        if (p.throws) { const e = new Error("fetch failed"); e.cause = { code: p.throws }; throw e; }
        const headers = new Map([["content-type", p.body && p.body.startsWith("<") ? "text/html; charset=UTF-8" : "application/json"]]);
        if (p.retryAfter != null) headers.set("retry-after", String(p.retryAfter));
        return { ok: p.status < 300, status: p.status, headers: { get: (h) => headers.get(h.toLowerCase()) || null }, text: async () => p.body || "" };
      }
      return server.fetchImpl(url, init);
    };
    return { fetchImpl, sent, calls: server.calls };
  }
  const sleeper = () => { const waits = []; return { waits, sleep: async (ms) => { waits.push(ms); } }; };

  await test("check rides out two 429s and a Cloudflare challenge page with exponential backoff", async () => {
    const s = flaky([{ status: 429, body: CHALLENGE }, { status: 429, body: "" }, { status: 403, body: CHALLENGE, method: "tools/list" }]);
    const z = sleeper();
    const result = await mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: z.sleep }));
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(z.waits, [2000, 4000, 2000], "2s, 4s for initialize; 2s again for tools/list's first retry");
  });

  await test("a challenge page answered with HTTP 200 is retried too, not read as a broken reply", async () => {
    const s = flaky([{ status: 200, body: CHALLENGE }]);
    const z = sleeper();
    const result = await mcp.check(mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: z.sleep }));
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(z.waits, [2000]);
  });

  await test("Retry-After is honoured, capped at 20 seconds", async () => {
    const s = flaky([{ status: 503, retryAfter: 7 }, { status: 429, retryAfter: 600 }]);
    const z = sleeper();
    await mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: z.sleep }).connect();
    assert.deepStrictEqual(z.waits, [7000, 20000]);
    assert.strictEqual(mcp.retryDelayMs(10, null), 20000, "backoff never exceeds the cap");
  });

  await test("a persistent challenge gives up after 5 attempts with ONE line naming the challenge, no credential", async () => {
    const s = flaky(Array.from({ length: 9 }, () => ({ status: 429, body: CHALLENGE })));
    const z = sleeper();
    let out = ""; let err = "";
    const code = await mcp.main(["check"], { PH_WP_MCP_AUTH: AUTH }, { out: { write: (x) => { out += x; } }, err: { write: (x) => { err += x; } } }, { fetchImpl: s.fetchImpl, sleep: z.sleep });
    assert.strictEqual(code, 1);
    assert.strictEqual(out, "");
    assert.strictEqual(err.trim().split("\n").length, 1, err);
    assert.match(err, /^ph-wp-mcp: HTTP 429 from https:\/\/personalisationhub\.com\S+ after 5 attempts: a Cloudflare bot challenge page/);
    assert.ok(!err.includes(AUTH) && !err.includes(PASSWORD));
    assert.ok(!err.includes("<html"), "the page itself is not dumped into the error");
    assert.strictEqual(s.sent.length, 5);
    assert.deepStrictEqual(z.waits, [2000, 4000, 8000, 16000]);
  });

  await test("a plain 429 that never clears says rate limited", async () => {
    const s = flaky(Array.from({ length: 5 }, () => ({ status: 429, body: "Too Many Requests" })));
    const e = await mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: async () => {} }).connect().then(() => null, (x) => x);
    assert.match(e.message, /^HTTP 429 .* after 5 attempts: rate limited by personalisationhub\.com/);
  });

  await test("tools/call is repeated after a 429 (never reached WordPress) but NOT after a 502 or a network failure", async () => {
    let s = flaky([{ status: 429, method: "tools/call" }]);
    let client = mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: async () => {} });
    await client.connect();
    const r = await client.callTool("angie-update-snippet", { id: 1 });
    assert.ok(!r.isError);
    assert.strictEqual(s.sent.filter((m) => m === "tools/call").length, 2);

    s = flaky([{ status: 502, body: "Bad gateway", method: "tools/call" }]);
    client = mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: async () => {} });
    await client.connect();
    let e = await client.callTool("angie-update-snippet", { id: 1 }).then(() => null, (x) => x);
    assert.match(e.message, /^HTTP 502 /);
    assert.ok(!/attempts/.test(e.message));
    assert.strictEqual(s.sent.filter((m) => m === "tools/call").length, 1, "a write is never sent twice");

    s = flaky([{ throws: "ECONNRESET", method: "tools/call" }]);
    client = mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: async () => {} });
    await client.connect();
    e = await client.callTool("angie-update-snippet", { id: 1 }).then(() => null, (x) => x);
    assert.match(e.message, /could not reach .*ECONNRESET/);
    assert.strictEqual(s.sent.filter((m) => m === "tools/call").length, 1);
  });

  await test("initialize is retried after a network failure or a 502", async () => {
    const s = flaky([{ throws: "ECONNRESET" }, { status: 502, body: "Bad gateway" }]);
    const z = sleeper();
    await mcp.createClient({ url: URL, auth: AUTH, fetchImpl: s.fetchImpl, sleep: z.sleep }).connect();
    assert.deepStrictEqual(z.waits, [2000, 4000]);
  });

  await test("a JSON tool result that merely mentions \"Just a moment...\" is the server's answer, not a challenge", async () => {
    const s = fakeServer();
    let n = 0;
    const fetchImpl = async (u, i) => {
      const msg = JSON.parse(i.body);
      if (msg.method !== "tools/call") return s.fetchImpl(u, i);
      n++;
      const body = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "<p>Just a moment... cf-chl</p>" }] } });
      return { ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === "content-type" ? "application/json" : null) }, text: async () => body };
    };
    const client = mcp.createClient({ url: URL, auth: AUTH, fetchImpl, sleep: async () => { throw new Error("slept"); } });
    await client.connect();
    const r = await client.callTool("core-content-query", {});
    assert.strictEqual(mcp.toolPayload(r), "<p>Just a moment... cf-chl</p>");
    assert.strictEqual(n, 1);
  });

  await test("a refused password (401) is not retried", async () => {
    const s = fakeServer({ status: 401 });
    let n = 0;
    const fetchImpl = async (u, i) => { n++; return s.fetchImpl(u, i); };
    await mcp.createClient({ url: URL, auth: AUTH, fetchImpl, sleep: async () => { throw new Error("slept"); } }).connect().catch(() => {});
    assert.strictEqual(n, 1);
  });

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  }
})();
