"use strict";

// Settling the sales still waiting for the PH Transaction API when staff stopped logging by hand
// (src/transaction-api.js, REQUIREMENTS.md items 44 and 47), over the HTTP surface against the in-memory store (or
// PS_TEST_STORE, as promo-performance.test.js) and a mock Transaction API server on a local port that behaves as the
// design says (Confluence "Transaction API - API Design"): GET /transactions-api/ping, POST
// /transactions-api/v1/transactions with a Bearer token, per-transaction results, idempotent per transaction_id.
//   1. a waiting sale is sent once, with the same transaction_id, whatever happened on the way
//   2. a sale that cannot be sent (refused, no token, no key service, voids off) ends as failed with its reason
//   3. with nothing waiting: the drain sends and changes nothing, and the settings are closed (410), except reading
//      them and removing the token
//   4. the token never appears in any response, log line or stored record in plain text
// The waiting sales are written by test/legacy-writes.js, the last release's own code.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { createEnvelopeSecretStore, localKmsProvider } = require("../src/secret-store");
const proxySecretStore = require("../../ph-proxy/src/secret-store");
const { backoffMs, TOKEN_AAD, MAX_ATTEMPTS } = require("../src/transaction-api");
const { createLegacyWrites } = require("./legacy-writes");

const COLOURS = { primary: "#0A7D5A", accent: "#f2a900" };
const TOKEN = "txn-ingest-" + "a1b2c3d4".repeat(14) + "WXYZ"; // 128 characters, like a real Transaction Ingest token
const KEY = crypto.randomBytes(32).toString("base64");

// ── the mock Transaction API ────────────────────────────────────────────

async function mockApi() {
  const m = { requests: [], stored: new Map(), mode: "up", recordError: null, token: TOKEN };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const json = body ? JSON.parse(body) : null;
      m.requests.push({ method: req.method, path: req.url, auth: req.headers.authorization || null, json });
      const send = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.url === "/transactions-api/ping") return send(200, { status: "ok" });
      if (m.mode === "down") return send(503, { status: "STATUS_SERVICE_UNAVAILABLE", code: "TXN_503", message: "Firehose unreachable" });
      if (m.mode === "silent") { req.socket.destroy(); return undefined; }
      if (req.headers.authorization !== `Bearer ${m.token}`) return send(401, { message: req.headers.authorization ? "Invalid access token" : "Missing access token" });
      if (req.url === "/transactions-api/v1/transactions/void") {
        return send(200, { status: "ok", results: (json.voids || []).map((v) => ({ transaction_id: v.transaction_id, event_id: "void-" + v.transaction_id, success: true })) });
      }
      if (req.url !== "/transactions-api/v1/transactions") return send(404, { message: "not found" });
      const list = (json && json.transactions) || [];
      if (!list.length) return send(400, { status: "STATUS_BAD_REQUEST", code: "TXN_BATCH_001", message: "transactions array is empty" });
      const results = list.map((t) => {
        if (m.recordError) return { transaction_id: t.transaction_id, success: false, error: m.recordError };
        const key = `${t.store_code}|${t.transaction_id}`;
        if (m.stored.has(key)) return { transaction_id: t.transaction_id, event_id: m.stored.get(key).event_id, success: true, duplicate: true };
        const event_id = crypto.randomUUID();
        m.stored.set(key, { event_id, t });
        return { transaction_id: t.transaction_id, event_id, success: true };
      });
      // "lost": stored, but the answer never arrives (the caller sees an error and must retry).
      if (m.mode === "lost") { m.mode = "up"; return send(502, { message: "bad gateway" }); }
      return send(200, { status: "ok", total_received: list.length, total_failed: results.filter((r) => !r.success).length, results });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  m.url = `http://127.0.0.1:${server.address().port}`;
  m.close = () => new Promise((r) => server.close(r));
  m.sent = () => m.requests.filter((r) => r.path === "/transactions-api/v1/transactions" && r.json && r.json.transactions && r.json.transactions.length).flatMap((r) => r.json.transactions);
  return m;
}

// ── the config API ──────────────────────────────────────────────────────

async function setup({ start = Date.UTC(2026, 11, 3, 23, 0, 0), withSecretStore = true } = {}) {
  const mock = await mockApi();
  const store = process.env.PS_TEST_STORE ? require(process.env.PS_TEST_STORE).createTestStore() : createMemoryStore();
  const clock = { t: start };
  const now = () => new Date((clock.t += 1000)).toISOString();
  const logs = [];
  const secretStore = withSecretStore ? createEnvelopeSecretStore({ kms: localKmsProvider({ keyBase64: KEY, env: {} }) }) : null;
  const api = createConfigApi({
    store,
    blobs: createMemoryBlobs(),
    auth: createStaticAuth({
      hq: { uid: "ph-hq-1", email: "hq@example.com", admin: true },
      ocean: { uid: "ph-store-7", admin: false, stores: ["VIC-MP-004"] },
    }),
    now,
    log: (level, msg) => logs.push(`${level} ${msg}`),
    transactionApi: { secretStore, defaultBaseUrl: mock.url, timeoutMs: 2000 },
  });
  const responses = [];
  const call = async (method, path, { as = "hq", body, query = {} } = {}) => {
    const h = {};
    if (as) h.authorization = `Bearer ${as}`;
    let buf;
    if (body !== undefined) { buf = Buffer.from(JSON.stringify(body)); h["content-type"] = "application/json"; }
    const out = await api.handle({ method, path, headers: h, query, body: buf });
    responses.push(JSON.stringify(out));
    return out;
  };
  await call("POST", "/api/admin/pharmacies", { body: { businessType: "pharmacy", storeCode: "VIC-MP-004", name: "Ocean Grove Terrace Pharmacy", colours: COLOURS } });
  const legacy = createLegacyWrites({ store, now });
  const lamisil = await legacy.addCampaign({ brand: "Lamisil", campaign: "Tinea and fungal nail treatment", sku: "LAM-TINEA-15G", rrp: 19.99, category: "Antifungals" });
  const OCEAN = { uid: "ph-store-7", admin: false, stores: ["VIC-MP-004"] };
  const body = { storeCode: "VIC-MP-004", promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" };
  // A sale the last release logged and had not sent: its tap event and its outbox row, due now. (That release only
  // wrote a row once a token was saved; a token saved for a moment stands in for that.)
  const waiting = async () => {
    const saved = await store.get("settings", "transactionApi");
    if (!saved || !saved.token) await store.transaction(async (tx) => { tx.set("settings", "transactionApi", { ...(saved || { baseUrl: null, version: 0 }), token: { last4: "GONE" } }); });
    const { event } = await legacy.logTap(OCEAN, body);
    if (!saved || !saved.token) await store.transaction(async (tx) => { if (saved) tx.set("settings", "transactionApi", saved); else tx.delete("settings", "transactionApi"); });
    assert.equal(event.publish.status, "pending");
    return event;
  };
  const undo = () => legacy.undoLast(OCEAN, body);
  const publish = async (id) => (await store.get("promoTaps", id)).publish;
  const saveToken = (b = { token: TOKEN }) => call("PUT", "/api/admin/settings/transaction-api", { body: b });
  const outbox = () => store.list("txOutbox");
  return { api, store, mock, clock, logs, responses, call, waiting, undo, publish, saveToken, outbox };
}

const later = (clock, ms) => { clock.t += ms; };

// ── 1. settings ─────────────────────────────────────────────────────────

test("settings, while a sale is waiting: write-only token (last 4 only), audit-logged, administrators only; Test connection in plain words", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  await s.waiting();
  let r = await s.call("GET", "/api/admin/settings/transaction-api");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.token, { set: false });
  assert.equal(r.body.baseUrl, s.mock.url, "the address defaults to the PH instance's");
  assert.equal(r.body.baseUrlIsDefault, true);
  assert.equal(r.body.sendVoids, false, "voids are off by default");
  assert.deepEqual([r.body.pending, r.body.retired], [1, false]);

  // Store users and anonymous callers: no.
  assert.equal((await s.call("GET", "/api/admin/settings/transaction-api", { as: "ocean" })).status, 403);
  assert.equal((await s.call("PUT", "/api/admin/settings/transaction-api", { as: "ocean", body: { token: TOKEN } })).status, 403);
  assert.equal((await s.call("GET", "/api/admin/settings/transaction-api", { as: null })).status, 401);

  // Test connection before a token: reachable, but no token.
  r = await s.call("POST", "/api/admin/settings/transaction-api/test");
  assert.equal(r.body.ok, false);
  assert.match(r.body.message, /reachable, but no transaction api token is saved/i);

  r = await s.saveToken();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body.token).sort(), ["last4", "set", "setAt", "setBy"]);
  assert.equal(r.body.token.last4, "WXYZ");
  assert.equal(r.body.secretStore, "local");

  // Test connection: ping, then the authenticated no-op (an empty batch, which the API answers 400 for a good token).
  r = await s.call("POST", "/api/admin/settings/transaction-api/test");
  assert.deepEqual([r.body.ok, r.body.step], [true, "done"], JSON.stringify(r.body));
  assert.match(r.body.message, /^Connected/);
  const noop = s.mock.requests.filter((q) => q.method === "POST").pop();
  assert.deepEqual(noop.json, { transactions: [] }, "the token check sends nothing to store");

  // A token the API refuses.
  s.mock.token = "something-else";
  r = await s.call("POST", "/api/admin/settings/transaction-api/test");
  assert.deepEqual([r.body.ok, r.body.step], [false, "token"]);
  assert.match(r.body.message, /refused the saved token/);
  s.mock.token = TOKEN;

  // The address: only the default's host (or PS_TRANSACTION_API_ALLOWED_HOSTS); https; no query.
  assert.equal((await s.saveToken({ baseUrl: "https://evil.example.com" })).body.error.code, "host-not-allowed");
  assert.equal((await s.saveToken({ baseUrl: "http://ph.example.com" })).status, 400);
  assert.equal((await s.saveToken({ baseUrl: `${s.mock.url}?x=1` })).status, 400);
  assert.equal((await s.saveToken({ token: "short" })).status, 400);
  assert.equal((await s.saveToken({ token: "has space in it" })).status, 400);
  assert.equal((await s.saveToken({ sendVoids: "yes" })).status, 400);
  assert.equal((await s.saveToken({ other: 1 })).status, 400);

  // Replace, then remove.
  r = await s.saveToken({ token: TOKEN.slice(0, -4) + "QRST" });
  assert.equal(r.body.token.last4, "QRST");
  r = await s.call("DELETE", "/api/admin/settings/transaction-api/token");
  assert.deepEqual(r.body.token, { set: false });

  // Audit: set, replace, remove, with the last 4 characters only.
  const audit = (await s.call("GET", "/api/admin/audit", { query: { entity: "transactionApiSettings" } })).body;
  assert.deepEqual(audit.map((a) => a.action).reverse(), ["transaction-api.token.set", "transaction-api.token.replace", "transaction-api.token.remove"]);
  assert.equal(audit[1].after.tokenLast4, "QRST");
  assert.equal(audit[1].before.tokenLast4, "WXYZ");

  // The stored record holds the envelope, never the token.
  const doc = await s.store.get("settings", "transactionApi");
  assert.equal(doc.token, null);
  assert.ok(!JSON.stringify(s.responses).includes(TOKEN.slice(0, 40)), "no response carries the token");
  assert.ok(!s.logs.join("\n").includes(TOKEN.slice(0, 40)), "no log line carries the token");
});

// ── 2. a waiting sale is sent ───────────────────────────────────────────

test("a waiting sale is sent by the drain, as it was logged, and only once", async (t) => {
  // 4 Dec 2026 00:00 UTC = 11:00 on 4 Dec in Sydney (daylight saving: +11:00).
  const s = await setup({ start: Date.UTC(2026, 11, 4, 0, 0, 0) });
  t.after(s.mock.close);
  const sale = await s.waiting();
  await s.saveToken();
  assert.deepEqual(await s.api.transactions.drain(), { sent: 1, failed: 0, pending: 0 });
  const p = await s.publish(sale.id);
  assert.equal(p.status, "sent");
  assert.ok(p.apiEventId, "the API's event_id is recorded");
  const [tx, ...more] = s.mock.sent();
  assert.equal(more.length, 0, "one transaction");
  assert.equal(tx.transaction_id, sale.id, "transaction_id is our tap event id");
  assert.equal(tx.store_code, "VIC-MP-004");
  assert.match(tx.timestamp, /^2026-12-04T11:00:\d\d\.\d{3}\+11:00$/, "the time it was logged, not the time it was sent");
  assert.deepEqual(tx.items, [{ item_type: "SALE", sku: "LAM-TINEA-15G", name: "Lamisil", quantity: 1, offer_price_minor_units: 0, rrp_price_minor_units: 1999 }]);
  assert.equal(s.mock.requests.find((q) => q.json && q.json.transactions).auth, `Bearer ${TOKEN}`, "the token goes only to the Transaction API");
  assert.equal((await s.outbox()).length, 0);
  // The history says so too.
  const rows = (await s.call("GET", "/api/admin/promo-activity")).body.rows;
  assert.deepEqual(rows.map((x) => [x.id, x.publish.status]), [[sale.id, "sent"]]);
});

test("the API down, an answer lost, no answer: the sale waits, and goes later with the same transaction_id, once", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  const sale = await s.waiting();
  await s.saveToken();
  s.mock.mode = "down";
  assert.deepEqual(await s.api.transactions.drain(), { sent: 0, failed: 0, pending: 1 });
  assert.match((await s.publish(sale.id)).reason, /HTTP 503/);
  assert.equal((await s.outbox())[0].attempts, 1);
  // Not due yet (backoff 1 minute): the drain leaves it.
  assert.deepEqual(await s.api.transactions.drain(), { sent: 0, failed: 0, pending: 0 });
  // Stored by the API but its answer lost: the retry is a duplicate the API recognises, never a second sale.
  s.mock.mode = "lost";
  later(s.clock, backoffMs(1));
  assert.equal((await s.api.transactions.drain()).pending, 1);
  later(s.clock, backoffMs(2));
  assert.equal((await s.api.transactions.drain()).sent, 1);
  const p = await s.publish(sale.id);
  assert.deepEqual([p.status, p.duplicate], ["sent", true]);
  assert.equal(s.mock.stored.size, 1, "one sale, one transaction");

  // No answer at all (connection dropped), then an administrator's Send pending now, whatever the backoff said.
  const second = await s.waiting();
  s.mock.mode = "silent";
  assert.equal((await s.api.transactions.drain()).pending, 1);
  s.mock.mode = "up";
  assert.equal((await s.call("POST", "/api/admin/settings/transaction-api/send-pending", { as: "ocean" })).status, 403);
  const r = await s.call("POST", "/api/admin/settings/transaction-api/send-pending");
  assert.deepEqual([r.status, r.body.sent, r.body.settings.pending, r.body.settings.retired], [200, 1, 0, true]);
  assert.equal((await s.publish(second.id)).status, "sent");
});

// ── 3. a waiting sale that cannot be sent ends as failed ────────────────

// Drains as the schedule would until the outbox is empty; returns how many times it took.
async function drainOut(s) {
  let n = 0;
  while ((await s.outbox()).length) {
    assert.ok(n < MAX_ATTEMPTS, "every row ends within MAX_ATTEMPTS");
    await s.api.transactions.drain();
    n += 1;
    later(s.clock, backoffMs(n));
  }
  return n;
}

test("a sale the API refuses is failed at once with its reason; a Firehose error or a refused token is retried, then failed", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  const bad = await s.waiting();
  await s.saveToken();
  s.mock.recordError = { code: "VALIDATION_FAILED", message: "store_code too long" };
  assert.deepEqual(await s.api.transactions.drain(), { sent: 0, failed: 1, pending: 0 });
  assert.match((await s.publish(bad.id)).reason, /VALIDATION_FAILED/);
  assert.equal((await s.outbox()).length, 0, "not retried");

  const flaky = await s.waiting();
  s.mock.recordError = { code: "FIREHOSE_PUBLISH_FAILED", message: "try again" };
  assert.equal((await s.api.transactions.drain()).pending, 1);
  s.mock.recordError = null;
  later(s.clock, backoffMs(1));
  assert.equal((await s.api.transactions.drain()).sent, 1);
  assert.equal((await s.publish(flaky.id)).status, "sent");

  const refused = await s.waiting();
  s.mock.token = "rotated";
  assert.equal(await drainOut(s), MAX_ATTEMPTS);
  const p = await s.publish(refused.id);
  assert.equal(p.status, "failed");
  assert.match(p.reason, new RegExp(`Gave up after ${MAX_ATTEMPTS} attempts.*refused the saved token`));
});

test("no token, or no key service to read it: a waiting sale is not left for ever; it is failed after the same number of attempts", async (t) => {
  for (const withSecretStore of [true, false]) {
    const s = await setup({ withSecretStore });
    t.after(s.mock.close);
    const sale = await s.waiting();
    if (!withSecretStore) assert.equal((await s.saveToken()).body.error.code, "secret-store-not-configured");
    await s.api.transactions.drain();
    assert.deepEqual([(await s.publish(sale.id)).status, (await s.outbox()).length], ["pending", 1], "time to save a token first");
    later(s.clock, backoffMs(1));
    await drainOut(s);
    const p = await s.publish(sale.id);
    assert.equal(p.status, "failed");
    assert.match(p.reason, /No Transaction API token is saved/);
    assert.equal(s.mock.sent().length, 0);
    assert.ok(await s.store.get("promoTaps", sale.id), "the sale itself stays in the history");
  }
});

test("a token saved while a sale waits without one: the sale is sent", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  const sale = await s.waiting();
  await s.api.transactions.drain();
  await s.saveToken();
  assert.equal((await s.call("POST", "/api/admin/settings/transaction-api/send-pending")).body.sent, 1);
  assert.equal((await s.publish(sale.id)).status, "sent");
});

test("a waiting void is sent when voids are on, else failed in the end; never a RETURN", async (t) => {
  for (const on of [true, false]) {
    const s = await setup();
    t.after(s.mock.close);
    const sale = await s.waiting();
    await s.saveToken({ token: TOKEN, sendVoids: true });
    await s.api.transactions.drain();
    const { undoId } = await s.undo();
    if (!on) await s.saveToken({ sendVoids: false });
    await drainOut(s);
    assert.equal((await s.publish(undoId)).status, on ? "sent" : "failed");
    assert.equal((await s.publish(sale.id)).status, "sent");
    const voids = s.mock.requests.filter((q) => q.path === "/transactions-api/v1/transactions/void");
    assert.deepEqual(voids.map((v) => v.json.voids[0].transaction_id), on ? [sale.id] : []);
    assert.ok(s.mock.sent().flatMap((x) => x.items).every((i) => i.item_type === "SALE"));
  }
});

// ── 4. nothing waiting: the sender is off ───────────────────────────────

test("with an empty outbox the drain calls nothing and the settings are closed; the token can still be removed", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  await s.waiting();
  await s.saveToken();
  await s.api.transactions.drain();
  const calls = s.mock.requests.length;
  later(s.clock, 3600000);
  assert.deepEqual(await s.api.transactions.drain(), { sent: 0, failed: 0, pending: 0 });
  for (const [method, path, body] of [["PUT", "", { token: TOKEN }], ["POST", "/test"], ["POST", "/send-pending"]]) {
    const r = await s.call(method, `/api/admin/settings/transaction-api${path}`, { body });
    assert.deepEqual([r.status, r.body.error.code], [410, "retired"], `${method} ${path}`);
  }
  assert.equal(s.mock.requests.length, calls, "nothing reaches the Transaction API");
  assert.equal((await s.call("GET", "/api/admin/settings/transaction-api")).body.retired, true);
  assert.deepEqual((await s.call("DELETE", "/api/admin/settings/transaction-api/token")).body.token, { set: false });
  assert.ok(!JSON.stringify(s.responses).includes(TOKEN.slice(0, 40)), "no response carries the token");
  assert.ok(!s.logs.join("\n").includes(TOKEN.slice(0, 40)), "no log line carries the token");
});

// ── helpers and the twin secret store ───────────────────────────────────

test("the config API's secret store opens what the proxy's twin sealed, and the other way round", async () => {
  const mine = createEnvelopeSecretStore({ kms: localKmsProvider({ keyBase64: KEY, env: {} }) });
  const twin = proxySecretStore.createEnvelopeSecretStore({ kms: proxySecretStore.localKmsProvider({ keyBase64: KEY, env: {} }) });
  assert.equal(await mine.open(await twin.seal(TOKEN, { aad: TOKEN_AAD }), { aad: TOKEN_AAD }), TOKEN);
  assert.equal(await twin.open(await mine.seal(TOKEN, { aad: TOKEN_AAD }), { aad: TOKEN_AAD }), TOKEN);
  // A different purpose (the PH API token's) cannot open it: the two tokens are not interchangeable under one key.
  await assert.rejects(mine.open(await mine.seal(TOKEN, { aad: TOKEN_AAD }), { aad: "pharmacy-screen:ph-api-token:v1" }), { code: "SECRET_UNREADABLE" });
  assert.throws(() => localKmsProvider({ keyBase64: KEY, env: { K_SERVICE: "x" } }), { code: "SECRET_STORE_NOT_CONFIGURED" });
});

test("the retry backoff doubles from a minute to an hour", () => {
  assert.deepEqual([1, 2, 3, 7, 8, 20].map(backoffMs), [60000, 120000, 240000, 3600000, 3600000, 3600000]);
});
