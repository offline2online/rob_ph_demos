"use strict";

// Publishing logged sales to the PH Transaction API (src/transaction-api.js, REQUIREMENTS.md item 44), over the HTTP
// surface against the in-memory store (or PS_TEST_STORE, as promo-performance.test.js) and a mock Transaction API
// server on a local port that behaves as the design says (Confluence "Transaction API - API Design"): GET
// /transactions-api/ping, POST /transactions-api/v1/transactions with a Bearer token, per-transaction results,
// idempotent per transaction_id. The ticket's test steps:
//   1. an administrator saves a token: only the last 4 show; Test connection reports success
//   2. a sale on a brand campaign with SKU and RRP: one transaction arrives with SKU, quantity 1, totals 0, RRP, store
//      code, AUD and the Sydney offset
//   3. an enquiry: nothing is sent
//   4. the API down: the sale stays pending and is sent on retry with the same transaction_id (no duplicate)
//   5. undo a sale: no RETURN is sent; the log shows the undo
//   6. the token never appears in any response, log line or stored record in plain text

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
const { buildTransaction, sydneyIso, backoffMs, TOKEN_AAD, MAX_ATTEMPTS } = require("../src/transaction-api");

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
  const logs = [];
  const secretStore = withSecretStore ? createEnvelopeSecretStore({ kms: localKmsProvider({ keyBase64: KEY, env: {} }) }) : null;
  const api = createConfigApi({
    store,
    blobs: createMemoryBlobs(),
    auth: createStaticAuth({
      hq: { uid: "ph-hq-1", email: "hq@example.com", admin: true },
      ocean: { uid: "ph-store-7", admin: false, stores: ["VIC-MP-003"] },
    }),
    now: () => new Date((clock.t += 1000)).toISOString(),
    log: (level, msg) => logs.push(`${level} ${msg}`),
    transactionApi: { secretStore, defaultBaseUrl: mock.url, timeoutMs: 2000, sendNowMs: 3000 },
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
  await call("POST", "/api/admin/pharmacies", { body: { storeCode: "VIC-MP-003", name: "Ocean Grove Terrace Pharmacy", colours: COLOURS } });
  const sale = (await call("POST", "/api/admin/promotions", { body: { name: "Sales Promos", promoId: "sale", templateId: "builtin-sale" } })).body;
  const lamisil = (await call("POST", "/api/admin/brand-campaigns", { body: { brand: "Lamisil", campaign: "Tinea and fungal nail treatment", sku: "LAM-TINEA-15G", rrp: 19.99, category: "Antifungals" } })).body;
  const nosku = (await call("POST", "/api/admin/brand-campaigns", { body: { brand: "Voltaren", campaign: "Back pain relief" } })).body;
  const tap = (kind, itemId, as = "ocean") => call("POST", "/api/admin/promo-taps", { as, body: { storeCode: "VIC-MP-003", promoKind: "brandCampaign", itemId, kind } });
  const undo = (kind, itemId, as = "ocean") => call("POST", "/api/admin/promo-taps/undo", { as, body: { storeCode: "VIC-MP-003", promoKind: "brandCampaign", itemId, kind } });
  const saveToken = (body = { token: TOKEN }) => call("PUT", "/api/admin/settings/transaction-api", { body });
  return { api, store, mock, clock, logs, responses, call, tap, undo, saveToken, lamisil, nosku, sale };
}

const later = (clock, ms) => { clock.t += ms; };

// ── 1. settings ─────────────────────────────────────────────────────────

test("settings: write-only token (last 4 only), audit-logged, administrators only; Test connection in plain words", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  let r = await s.call("GET", "/api/admin/settings/transaction-api");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.token, { set: false });
  assert.equal(r.body.baseUrl, s.mock.url, "the address defaults to the PH instance's");
  assert.equal(r.body.baseUrlIsDefault, true);
  assert.equal(r.body.sendVoids, false, "voids are off by default");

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

test("settings without a key-management service: a token cannot be saved (503) and nothing is sent", async (t) => {
  const s = await setup({ withSecretStore: false });
  t.after(s.mock.close);
  const r = await s.saveToken();
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, "secret-store-not-configured");
  const sale = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(sale.publish.status, "off");
  assert.equal(s.mock.sent().length, 0);
});

// ── 2-3. a sale is sent; an enquiry is not ──────────────────────────────

test("a sale is published right after the tap; an enquiry is not; a sale with no SKU is flagged, not sent", async (t) => {
  // 4 Dec 2026 00:00 UTC = 11:00 on 4 Dec in Sydney (daylight saving: +11:00).
  const s = await setup({ start: Date.UTC(2026, 11, 4, 0, 0, 0) });
  t.after(s.mock.close);
  await s.saveToken();

  const enquiry = (await s.tap("enquiry", s.lamisil.id)).body.event;
  assert.equal(enquiry.publish, undefined, "an enquiry has no publish status");
  assert.equal(s.mock.sent().length, 0, "an enquiry is not sent");

  const r = await s.tap("sale", s.lamisil.id);
  assert.equal(r.status, 201);
  const sale = r.body.event;
  assert.equal(sale.publish.status, "sent", JSON.stringify(sale.publish));
  assert.ok(sale.publish.apiEventId, "the API's event_id is recorded");
  const sent = s.mock.sent();
  assert.equal(sent.length, 1, "one transaction");
  const tx = sent[0];
  assert.equal(tx.transaction_id, sale.id, "transaction_id is our tap event id");
  assert.equal(tx.store_code, "VIC-MP-003");
  assert.equal(tx.store_name, "Ocean Grove Terrace Pharmacy");
  assert.equal(tx.currency_code, "AUD");
  assert.match(tx.timestamp, /^2026-12-04T11:00:\d\d\.\d{3}\+11:00$/, "Sydney time with its offset");
  assert.equal(tx.transaction_at, tx.timestamp);
  assert.deepEqual(tx.items, [{ item_type: "SALE", sku: "LAM-TINEA-15G", name: "Lamisil", quantity: 1, offer_price_minor_units: 0, rrp_price_minor_units: 1999 }]);
  assert.deepEqual([tx.subtotal_minor_units, tx.tax_minor_units, tx.total_minor_units], [0, 0, 0]);
  assert.deepEqual(tx.totals, { subtotal_minor_units: 0, tax_minor_units: 0, total_minor_units: 0 });
  for (const k of ["campaign_id", "staff", "customer"]) assert.equal(tx[k], undefined, `no ${k}`);
  const auth = s.mock.requests.find((q) => q.json && q.json.transactions && q.json.transactions.length).auth;
  assert.equal(auth, `Bearer ${TOKEN}`, "the token goes only to the Transaction API, as a Bearer token");
  assert.equal((await s.store.list("txOutbox")).length, 0, "nothing left to send");

  // No SKU: not sent, flagged.
  const plain = (await s.tap("sale", s.nosku.id)).body.event;
  assert.equal(plain.publish.status, "skipped");
  assert.match(plain.publish.reason, /No SKU/);
  assert.equal(s.mock.sent().length, 1);

  // HQ's Activity log shows each sale's status; the enquiry has none.
  const log = (await s.call("GET", "/api/admin/promo-activity")).body.rows;
  const byId = Object.fromEntries(log.map((x) => [x.id, x]));
  assert.equal(byId[sale.id].publish.status, "sent");
  assert.equal(byId[plain.id].publish.status, "skipped");
  assert.equal(byId[enquiry.id].publish, undefined);
  assert.ok(!JSON.stringify(s.responses).includes(TOKEN.slice(0, 40)));
});

// ── 4. the API down ─────────────────────────────────────────────────────

test("the API down: the sale stays pending, and the drain sends it later with the same transaction_id, once", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  await s.saveToken();

  s.mock.mode = "down";
  const sale = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(sale.publish.status, "pending");
  assert.match(sale.publish.reason, /HTTP 503/);
  let rows = await s.store.list("txOutbox");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].attempts, 1);

  // Not due yet (backoff 1 minute): the drain leaves it.
  let d = await s.api.transactions.drain();
  assert.deepEqual([d.sent, d.pending], [0, 0]);

  // Back up, a minute later: sent.
  s.mock.mode = "up";
  later(s.clock, backoffMs(1));
  d = await s.api.transactions.drain();
  assert.equal(d.sent, 1);
  const stored = [...s.mock.stored.values()];
  assert.equal(stored.length, 1);
  assert.equal(stored[0].t.transaction_id, sale.id, "the same transaction_id");
  assert.equal((await s.store.get("promoTaps", sale.id)).publish.status, "sent");
  assert.equal((await s.store.list("txOutbox")).length, 0);

  // An answer lost after the API stored it: the retry is a duplicate the API recognises, never a second sale.
  s.mock.mode = "lost";
  const second = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(second.publish.status, "pending");
  later(s.clock, backoffMs(1));
  d = await s.api.transactions.drain();
  assert.equal(d.sent, 1);
  const p = (await s.store.get("promoTaps", second.id)).publish;
  assert.deepEqual([p.status, p.duplicate], ["sent", true]);
  assert.equal(s.mock.stored.size, 2, "two sales, two transactions");

  // No answer at all (connection dropped): pending, then sent.
  s.mock.mode = "silent";
  const third = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(third.publish.status, "pending");
  s.mock.mode = "up";
  // An administrator's Send pending now: whatever the backoff said.
  const r = await s.call("POST", "/api/admin/settings/transaction-api/send-pending");
  assert.equal(r.status, 200);
  assert.equal(r.body.sent, 1);
  assert.equal(r.body.settings.pending, 0);
  assert.equal((await s.call("POST", "/api/admin/settings/transaction-api/send-pending", { as: "ocean" })).status, 403);
});

test("a validation error is recorded and not retried; a Firehose per-record error is retried; retries end after MAX_ATTEMPTS", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  await s.saveToken();

  s.mock.recordError = { code: "VALIDATION_FAILED", message: "store_code too long" };
  const bad = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(bad.publish.status, "failed");
  assert.match(bad.publish.reason, /VALIDATION_FAILED/);
  assert.equal((await s.store.list("txOutbox")).length, 0, "a failed sale is not retried");
  const before = s.mock.requests.length;
  later(s.clock, 3600000);
  await s.api.transactions.drain();
  assert.equal(s.mock.requests.length, before, "nothing re-sent");

  s.mock.recordError = { code: "FIREHOSE_PUBLISH_FAILED", message: "try again" };
  const flaky = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(flaky.publish.status, "pending");
  s.mock.recordError = null;
  later(s.clock, backoffMs(1));
  assert.equal((await s.api.transactions.drain()).sent, 1);

  // A refused token is retried (it may be replaced), up to MAX_ATTEMPTS, then failed.
  s.mock.token = "rotated";
  const refused = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.match(refused.publish.reason, /refused the saved token/);
  for (let i = 1; i < MAX_ATTEMPTS; i++) {
    later(s.clock, backoffMs(i));
    await s.api.transactions.drain();
  }
  const p = (await s.store.get("promoTaps", refused.id)).publish;
  assert.equal(p.status, "failed");
  assert.match(p.reason, new RegExp(`Gave up after ${MAX_ATTEMPTS} attempts`));
  assert.equal((await s.store.list("txOutbox")).length, 0);
});

// ── 5. undo ─────────────────────────────────────────────────────────────

test("undo: never a RETURN; a sent sale is recorded as not corrected; a pending one is cancelled; voids only when switched on", async (t) => {
  const s = await setup();
  t.after(s.mock.close);
  await s.saveToken();

  const sale = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(sale.publish.status, "sent");
  const u = await s.undo("sale", s.lamisil.id);
  assert.equal(u.status, 200);
  const undoEvent = await s.store.get("promoTaps", u.body.undoId);
  assert.equal(undoEvent.publish.status, "not-corrected");
  assert.equal((await s.store.get("promoTaps", sale.id)).publish.status, "sent", "the sale stays sent");
  assert.equal((await s.store.list("txOutbox")).length, 0, "nothing queued");

  // A pending sale undone before it was sent: cancelled, never sent.
  s.mock.mode = "down";
  const pending = (await s.tap("sale", s.lamisil.id)).body.event;
  assert.equal(pending.publish.status, "pending");
  await s.undo("sale", s.lamisil.id);
  assert.equal((await s.store.get("promoTaps", pending.id)).publish.status, "cancelled");
  assert.equal((await s.store.list("txOutbox")).length, 0);
  s.mock.mode = "up";
  later(s.clock, 3600000);
  await s.api.transactions.drain();
  assert.ok(![...s.mock.stored.values()].some((x) => x.t.transaction_id === pending.id), "an undone pending sale is never stored by the API");
  assert.equal(s.mock.sent().filter((x) => x.transaction_id === pending.id).length, 1, "only the one attempt made while the API was down");

  // Voids switched on: an undo of a sent sale queues a void for that transaction_id (still never a RETURN).
  await s.saveToken({ sendVoids: true });
  const third = (await s.tap("sale", s.lamisil.id)).body.event;
  const u3 = await s.undo("sale", s.lamisil.id);
  const v = await s.store.get("promoTaps", u3.body.undoId);
  assert.equal(v.publish.op, "void");
  await s.api.transactions.drain();
  const voidCall = s.mock.requests.find((q) => q.path === "/transactions-api/v1/transactions/void");
  assert.equal(voidCall.json.voids[0].transaction_id, third.id);
  assert.equal((await s.store.get("promoTaps", u3.body.undoId)).publish.status, "sent");

  // Across everything: no RETURN item was ever sent.
  const items = s.mock.sent().flatMap((x) => x.items);
  assert.ok(items.length >= 2);
  assert.ok(items.every((i) => i.item_type === "SALE"), "only SALE items");

  // The Activity log: the undo rows carry their own status.
  const rows = (await s.call("GET", "/api/admin/promo-activity", { query: { event: "undo" } })).body.rows;
  assert.deepEqual(rows.map((x) => (x.publish || {}).status), ["sent", undefined, "not-corrected"]);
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

test("Sydney offsets follow daylight saving; the transaction is built from the tap alone", () => {
  assert.equal(sydneyIso("2026-12-04T00:00:00.000Z"), "2026-12-04T11:00:00.000+11:00");
  assert.equal(sydneyIso("2026-07-01T02:30:05.250Z"), "2026-07-01T12:30:05.250+10:00");
  assert.equal(sydneyIso("2026-04-04T15:59:59.000Z"), "2026-04-05T02:59:59.000+11:00");
  assert.equal(sydneyIso("2026-04-04T16:00:00.000Z"), "2026-04-05T02:00:00.000+10:00");
  const tx = buildTransaction({ id: "VIC-1-x", storeCode: "VIC-1", at: "2026-07-01T02:30:05.250Z", sku: "PHS-FLU", name: "Flu vaccine", rrp: null }, null);
  assert.equal(tx.store_name, undefined);
  assert.deepEqual(tx.items[0], { item_type: "SALE", sku: "PHS-FLU", quantity: 1, offer_price_minor_units: 0, name: "Flu vaccine" });
  assert.deepEqual([1, 2, 3, 7, 8, 20].map(backoffMs), [60000, 120000, 240000, 3600000, 3600000, 3600000]);
});
