"use strict";

// Settling the last logged sales with the PH Transaction API (REQUIREMENTS.md items 44 and 47; Confluence
// "Transaction API - API Design", PHP-12141). Staff no longer log sales by hand, so nothing is ever added to the
// outbox. A sale that was logged before that and still waits in it must not be lost: it is sent, or it is recorded as
// failed. When the outbox is empty this module has nothing left to do and shuts itself off:
//
//   Drain          every 5 minutes (index.js on Firebase, an EventBridge rule on AWS) and on an administrator's "Send
//                  pending now". A row is claimed with a lease before it is sent, so two drains never send it at the
//                  same time; transaction_id is the tap event's id, so a retry after a lost answer is a duplicate the
//                  API recognises, never a second sale. With an empty outbox a drain is one read and nothing else.
//   Outcomes       network error, timeout, 5xx, 429, 401/403 (a token the API refused: it may be replaced), a
//                  per-record error the design marks retryable (Firehose), a record missing from the answer, or no
//                  usable address or token here: pending again, with backoff (1, 2, 4 … minutes, at most an hour), and
//                  failed after MAX_ATTEMPTS (about a day), so every row ends. Any other 4xx, or a per-record
//                  validation error: failed, not retried, with the reason. Success: sent, with the API's event_id.
//   Status         the tap event carries it as publish {status, reason?, code?, apiEventId?, duplicate?, attempts, at}:
//                  pending | sent | failed, and from before: skipped (no SKU) | cancelled (undone before it was sent) |
//                  off (no token saved when it was logged). Read it with GET /api/admin/promo-activity.
//   Settings       Admin → Settings → Transaction API, shown to administrators only while sales are waiting: the
//                  address (base URL; default the PH instance's, PS_TRANSACTION_API_DEFAULT_BASE_URL, and only hosts
//                  PS_TRANSACTION_API_ALLOWED_HOSTS allows, so a stolen admin session cannot point the token at its
//                  own server) and the token (write-only: envelope-encrypted with src/secret-store.js, only its last 4
//                  characters are ever returned, decrypted only here, in memory, to send). Changes are audit-logged
//                  with the last 4 characters only. With nothing waiting, saving, testing and sending answer 410;
//                  reading and removing the token always work. No "retired" flag is stored: an instance of the last
//                  release still serving during a rollout can add a row after this one first saw the outbox empty.
//   Voids          an undo queued a void only with sendVoids on (provisional until PH-311 ships); one still waiting is
//                  settled the same way. A RETURN is never sent.
//
// Storage (the config store's five-method contract):
//   settings/transactionApi   {baseUrl, token: null | {envelope, last4, setAt, setBy}, sendVoids, version, updatedAt,
//                             updatedBy}; Firestore pharmacyScreen/private/settings/transactionApi (rules: no client),
//                             DynamoDB pk "<root>#settings"
//   txOutbox/{id}             one row per sale (or void) still to send: {op, eventId, transaction | void, attempts,
//                             nextAttemptAt, leaseUntil, createdAt, lastError}; removed once sent or failed (the
//                             outcome stays on the tap event)

const { ApiError, bad } = require("./validate");

const DOC = "transactionApi";
const AAD = "pharmacy-screen:transaction-api-token:v1";
const PING_PATH = "/transactions-api/ping";
const TX_PATH = "/transactions-api/v1/transactions";
// Provisional (Staff Kanban PH-311): the void endpoint is not built yet. Only called with sendVoids on.
const VOID_PATH = "/transactions-api/v1/transactions/void";
const BATCH_MAX = 100;
const MAX_ATTEMPTS = 30; // about a day at the backoff below
const BACKOFF_MAX_MS = 60 * 60 * 1000;
const LEASE_MS = 2 * 60 * 1000;
// Per-record error codes the design (§5.8) marks "caller may retry": a Firehose publish failure.
const RETRYABLE_RECORD = /FIREHOSE|PUBLISH|UNAVAILABLE|INTERNAL|TIMEOUT|RETRY/i;

const iso = (ms) => new Date(ms).toISOString();

/** Wait before attempt n+1 after n failed attempts: 1, 2, 4 … minutes, at most an hour. */
function backoffMs(attempts) {
  return Math.min(BACKOFF_MAX_MS, 60000 * 2 ** Math.max(0, attempts - 1));
}

// ── settings checks ──────────────────────────────────────────────────────

function hostAllowed(hostname, allowed) {
  const h = String(hostname).toLowerCase();
  return allowed.some((a) => a === "*" || (a.startsWith(".") ? h.endsWith(a) && h.length > a.length : h === a));
}

function normaliseBaseUrl(raw, allowedHosts) {
  if (typeof raw !== "string" || !raw.trim()) throw bad("The Transaction API address is required, starting with https://");
  const text = raw.trim().replace(/\/+$/, "");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw bad(`Not a valid address: ${text.slice(0, 200)}`);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw bad("The Transaction API address must use https");
  if (url.username || url.password || url.search || url.hash) throw bad("The Transaction API address must not carry credentials, a query or a fragment");
  if (!local && allowedHosts.length && !hostAllowed(url.hostname, allowedHosts)) {
    throw new ApiError(400, "host-not-allowed", `${url.hostname} is not a Personalisation Hub server this deployment may send sales to (PS_TRANSACTION_API_ALLOWED_HOSTS)`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function validateToken(token) {
  if (typeof token !== "string") throw bad("The token must be text");
  const t = token.trim();
  if (t.length < 8 || t.length > 4096) throw bad("The token must be 8 to 4096 characters");
  if (/[\s\u0000-\u001f\u007f]/.test(t)) throw bad("The token must not contain spaces or control characters");
  return t;
}

// ── the service ──────────────────────────────────────────────────────────

/**
 * @param {object} o
 * @param {object} o.store            the config store
 * @param {object|null} o.secretStore src/secret-store.js createEnvelopeSecretStore(...), or null when not configured
 * @param {Function} [o.fetchImpl]    fetch
 * @param {string} [o.defaultBaseUrl] the PH instance's address (PS_TRANSACTION_API_DEFAULT_BASE_URL)
 * @param {string[]} [o.allowedHosts] hosts an administrator may save (default: the default address's host)
 */
function createTransactionApi({ store, secretStore = null, fetchImpl = globalThis.fetch, now = () => new Date().toISOString(), log = () => {}, defaultBaseUrl = "", allowedHosts = [], timeoutMs = 8000 } = {}) {
  const defaultUrl = (() => {
    try {
      return defaultBaseUrl ? normaliseBaseUrl(defaultBaseUrl, []) : "";
    } catch {
      return "";
    }
  })();
  const hosts = (allowedHosts && allowedHosts.length ? allowedHosts : defaultUrl ? [new URL(defaultUrl).hostname] : [])
    .map((h) => String(h).trim().toLowerCase())
    .filter(Boolean);
  const nowMs = () => Date.parse(now());
  let tokenCache = null; // { version, token }

  const baseOf = (doc) => (doc && doc.baseUrl) || defaultUrl;
  const publicView = (doc, pending) => ({
    baseUrl: baseOf(doc) || null,
    baseUrlIsDefault: !(doc && doc.baseUrl),
    defaultBaseUrl: defaultUrl || null,
    token: doc && doc.token ? { set: true, last4: doc.token.last4, setAt: doc.token.setAt || null, setBy: doc.token.setBy || null } : { set: false },
    sendVoids: !!(doc && doc.sendVoids),
    secretStore: secretStore ? secretStore.provider : null,
    pending,
    // Nothing waiting: the sender is off and these settings are closed (item 47).
    retired: pending === 0,
    version: (doc && doc.version) || 0,
    updatedAt: (doc && doc.updatedAt) || null,
  });
  const auditView = (doc) => ({ baseUrl: (doc && doc.baseUrl) || null, tokenLast4: doc && doc.token ? doc.token.last4 : null, sendVoids: !!(doc && doc.sendVoids) });

  function audit(tx, actor, at, action, before, after) {
    const b = auditView(before), a = auditView(after);
    tx.set("audit", `${at.replace(/[^0-9]/g, "")}-${store.newId()}`, {
      at,
      actorUid: actor.uid,
      actorEmail: actor.email || null,
      action,
      entity: "transactionApiSettings",
      entityId: DOC,
      changedFields: Object.keys(a).filter((k) => a[k] !== b[k]).sort(),
      before: b,
      after: a,
    });
  }

  const requireAdmin = (actor) => {
    if (!actor || actor.admin !== true) throw new ApiError(403, "forbidden", "The Transaction API settings are for administrators only");
  };

  async function pendingCount() {
    return (await store.list("txOutbox")).length;
  }

  async function assertOpen() {
    if (!(await pendingCount())) throw new ApiError(410, "retired", "Sales are no longer sent to the Transaction API from here, and none are waiting to be sent");
  }

  async function getSettings(actor) {
    requireAdmin(actor);
    return publicView(await store.get("settings", DOC), await pendingCount());
  }

  // body: {baseUrl?, token?, sendVoids?}. A token sets (or replaces) it; omitting it leaves the token alone.
  async function saveSettings(actor, body) {
    requireAdmin(actor);
    await assertOpen();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Request body must be a JSON object");
    for (const k of Object.keys(body)) if (!["baseUrl", "token", "sendVoids"].includes(k)) throw bad(`Unknown field: ${String(k).slice(0, 50)}`);
    if (body.baseUrl === undefined && body.token === undefined && body.sendVoids === undefined) throw bad("Nothing to save");
    const baseUrl = body.baseUrl === undefined ? undefined : body.baseUrl === null || body.baseUrl === "" ? null : normaliseBaseUrl(body.baseUrl, hosts);
    if (body.sendVoids !== undefined && typeof body.sendVoids !== "boolean") throw bad("sendVoids must be true or false");
    let sealed = null;
    if (body.token !== undefined) {
      const token = validateToken(body.token);
      if (!secretStore) throw new ApiError(503, "secret-store-not-configured", "Token encryption is not configured on this server");
      sealed = { envelope: await secretStore.seal(token, { aad: AAD }), last4: token.slice(-4) };
    }
    const at = now();
    const next = await store.transaction(async (tx) => {
      const cur = await tx.get("settings", DOC);
      const doc = cur ? { ...cur } : { baseUrl: null, token: null, sendVoids: false, version: 0 };
      if (baseUrl !== undefined) doc.baseUrl = baseUrl;
      if (body.sendVoids !== undefined) doc.sendVoids = body.sendVoids;
      if (sealed) doc.token = { envelope: sealed.envelope, last4: sealed.last4, setAt: at, setBy: actor.uid };
      doc.version = (doc.version || 0) + 1;
      doc.updatedAt = at;
      doc.updatedBy = actor.uid;
      tx.set("settings", DOC, doc);
      const action = sealed ? (cur && cur.token ? "transaction-api.token.replace" : "transaction-api.token.set") : "transaction-api.settings.update";
      audit(tx, actor, at, action, cur, doc);
      return doc;
    });
    tokenCache = null;
    return publicView(next, await pendingCount());
  }

  async function removeToken(actor) {
    requireAdmin(actor);
    const at = now();
    const next = await store.transaction(async (tx) => {
      const cur = await tx.get("settings", DOC);
      const doc = cur ? { ...cur } : { baseUrl: null, token: null, sendVoids: false, version: 0 };
      doc.token = null;
      doc.version = (doc.version || 0) + 1;
      doc.updatedAt = at;
      doc.updatedBy = actor.uid;
      tx.set("settings", DOC, doc);
      audit(tx, actor, at, "transaction-api.token.remove", cur, doc);
      return doc;
    });
    tokenCache = null;
    return publicView(next, await pendingCount());
  }

  // The address and the decrypted token, for sending only. Never returned by any route.
  async function credentials() {
    const doc = await store.get("settings", DOC);
    const baseUrl = baseOf(doc);
    if (!doc || !doc.token) return { baseUrl, token: null, sendVoids: !!(doc && doc.sendVoids), why: "No Transaction API token is saved" };
    if (!baseUrl) return { baseUrl, token: null, sendVoids: !!doc.sendVoids, why: "No Transaction API address is saved" };
    const version = doc.version || 0;
    if (tokenCache && tokenCache.version === version) return { baseUrl, token: tokenCache.token, sendVoids: !!doc.sendVoids };
    if (!secretStore) return { baseUrl, token: null, sendVoids: !!doc.sendVoids, why: "Token encryption is not configured on this server" };
    try {
      const token = await secretStore.open(doc.token.envelope, { aad: AAD });
      tokenCache = { version, token };
      return { baseUrl, token, sendVoids: !!doc.sendVoids };
    } catch (e) {
      log("error", `[transaction-api] token decrypt failed: ${(e && e.code) || "error"}`);
      return { baseUrl, token: null, sendVoids: !!doc.sendVoids, why: "The saved token could not be decrypted; save it again in Settings" };
    }
  }

  // One HTTP call, bounded by timeoutMs. Never logs or returns the token or a body.
  async function call(method, url, { token, json } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const headers = { Accept: "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (json !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetchImpl(url, { method, headers, body: json === undefined ? undefined : JSON.stringify(json), signal: ctl.signal, redirect: "manual" });
      const text = await res.text().catch(() => "");
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      return { status: res.status, data };
    } catch (e) {
      return { status: 0, error: ctl.signal.aborted ? "timeout" : "network" };
    } finally {
      clearTimeout(timer);
    }
  }

  const apiMessage = (data) => (data && typeof data === "object" ? String(data.message || (data.error && data.error.message) || data.code || "").slice(0, 200) : "");

  // Test connection: the liveness probe, then an authenticated no-op (an empty batch).
  async function testConnection(actor) {
    requireAdmin(actor);
    await assertOpen();
    const c = await credentials();
    if (!c.baseUrl) return { ok: false, step: "address", message: "No Transaction API address is saved." };
    const ping = await call("GET", c.baseUrl + PING_PATH);
    if (ping.status === 0) return { ok: false, step: "ping", message: `${new URL(c.baseUrl).host} could not be reached (${ping.error}).` };
    if (ping.status !== 200) return { ok: false, step: "ping", message: `The Transaction API at ${new URL(c.baseUrl).host} did not answer its liveness check (HTTP ${ping.status}).` };
    if (!c.token) return { ok: false, step: "token", message: `The Transaction API is reachable, but ${c.why ? c.why.charAt(0).toLowerCase() + c.why.slice(1) : "no token is saved"}.` };
    const auth = await call("POST", c.baseUrl + TX_PATH, { token: c.token, json: { transactions: [] } });
    if (auth.status === 401 || auth.status === 403) return { ok: false, step: "token", message: "The Transaction API is reachable, but it refused the saved token. Check it is a \"Transaction Ingest\" token and save it again." };
    if (auth.status === 400 || auth.status === 200) return { ok: true, step: "done", message: "Connected: the Transaction API is reachable and accepted the saved token." };
    if (auth.status === 0) return { ok: false, step: "token", message: `The token check could not reach the Transaction API (${auth.error}).` };
    return { ok: false, step: "token", message: `The Transaction API answered the token check with HTTP ${auth.status}.` };
  }

  // ── sending ────────────────────────────────────────────────────────────

  // Claim the due rows with a lease; returns the claimed rows.
  async function claim(limit) {
    const t = nowMs();
    const due = (await store.list("txOutbox"))
      .filter((r) => Date.parse(r.nextAttemptAt || 0) <= t && !(r.leaseUntil && Date.parse(r.leaseUntil) > t))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .slice(0, limit);
    const claimed = [];
    for (const r of due) {
      const got = await store.transaction(async (tx) => {
        const cur = await tx.get("txOutbox", r.id);
        if (!cur || Date.parse(cur.nextAttemptAt || 0) > t || (cur.leaseUntil && Date.parse(cur.leaseUntil) > t)) return null;
        const next = { ...cur, leaseUntil: iso(t + LEASE_MS) };
        tx.set("txOutbox", r.id, next);
        return { id: r.id, ...next };
      });
      if (got) claimed.push(got);
    }
    return claimed;
  }

  // Write one row's outcome: {kind: 'sent'|'failed'|'retry', reason?, code?, apiEventId?, duplicate?}.
  async function settle(row, outcome) {
    const at = now();
    const attempts = (row.attempts || 0) + 1;
    let kind = outcome.kind;
    let reason = outcome.reason || null;
    if (kind === "retry" && attempts >= MAX_ATTEMPTS) {
      kind = "failed";
      reason = `Gave up after ${attempts} attempts. Last: ${reason || "no answer"}`;
    }
    await store.transaction(async (tx) => {
      const cur = await tx.get("txOutbox", row.id);
      const ev = await tx.get("promoTaps", row.eventId);
      const publish = { status: kind === "retry" ? "pending" : kind, attempts, at, ...(row.op === "void" ? { op: "void" } : {}) };
      if (reason) publish.reason = reason;
      if (outcome.code) publish.code = outcome.code;
      if (outcome.apiEventId) publish.apiEventId = outcome.apiEventId;
      if (outcome.duplicate) publish.duplicate = true;
      if (kind === "retry") {
        // Undone meanwhile (the row is gone): the sale stays cancelled.
        if (!cur) return;
        tx.set("txOutbox", row.id, { ...cur, attempts, leaseUntil: null, nextAttemptAt: iso(nowMs() + backoffMs(attempts)), lastError: { reason, code: outcome.code || null, at } });
        if (ev) tx.set("promoTaps", row.eventId, { ...ev, publish: { ...publish, nextAttemptAt: iso(nowMs() + backoffMs(attempts)) } });
        return;
      }
      if (cur) tx.delete("txOutbox", row.id);
      // Sent although it was undone meanwhile: it is in the API, so the record says so (its undo is an Undo (error)).
      if (ev) tx.set("promoTaps", row.eventId, { ...ev, publish });
    });
    return kind;
  }

  // One batch of sales: POST, then each row's outcome.
  async function sendSales(rows, c) {
    const res = await call("POST", c.baseUrl + TX_PATH, { token: c.token, json: { transactions: rows.map((r) => r.transaction) } });
    const all = (o) => rows.map((r) => [r, o]);
    if (res.status === 0) return all({ kind: "retry", reason: res.error === "timeout" ? "The Transaction API did not answer in time" : "The Transaction API could not be reached" });
    if (res.status === 401 || res.status === 403) return all({ kind: "retry", code: String(res.status), reason: "The Transaction API refused the saved token" });
    if (res.status === 429 || res.status >= 500) return all({ kind: "retry", code: String(res.status), reason: `The Transaction API answered HTTP ${res.status}` });
    if (res.status !== 200) {
      const m = apiMessage(res.data);
      return all({ kind: "failed", code: String((res.data && res.data.code) || res.status), reason: `Refused by the Transaction API (HTTP ${res.status})${m ? `: ${m}` : ""}` });
    }
    const results = new Map(((res.data && Array.isArray(res.data.results) && res.data.results) || []).map((x) => [x && x.transaction_id, x]));
    return rows.map((r) => {
      const x = results.get(r.transaction.transaction_id);
      if (!x) return [r, { kind: "retry", reason: "The Transaction API's answer did not include this sale" }];
      if (x.success) return [r, { kind: "sent", apiEventId: x.event_id ? String(x.event_id).slice(0, 100) : null, duplicate: !!x.duplicate }];
      const code = String((x.error && x.error.code) || "ERROR").slice(0, 60);
      const msg = String((x.error && x.error.message) || "").slice(0, 200);
      if (RETRYABLE_RECORD.test(code)) return [r, { kind: "retry", code, reason: `The Transaction API could not store it this time (${code})` }];
      return [r, { kind: "failed", code, reason: `Refused by the Transaction API: ${code}${msg ? ` (${msg})` : ""}` }];
    });
  }

  // Voids (only with sendVoids on; provisional until PH-311): one call per void, the same answer shape.
  async function sendVoid(r, c) {
    const res = await call("POST", c.baseUrl + VOID_PATH, { token: c.token, json: { voids: [r.void] } });
    if (res.status === 0 || res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) return { kind: "retry", code: res.status ? String(res.status) : null, reason: res.status ? `The Transaction API answered HTTP ${res.status}` : "The Transaction API could not be reached" };
    if (res.status !== 200) return { kind: "failed", code: String(res.status), reason: `Void refused by the Transaction API (HTTP ${res.status})` };
    const x = ((res.data && res.data.results) || [])[0];
    if (x && x.success === false) return { kind: "failed", code: String((x.error && x.error.code) || "ERROR").slice(0, 60), reason: "Void refused by the Transaction API" };
    return { kind: "sent", apiEventId: x && x.event_id ? String(x.event_id).slice(0, 100) : null };
  }

  /**
   * Send every due row. Returns {sent, failed, pending}. Never throws: a problem leaves rows pending for the next
   * drain. Without a usable address or token the due rows use up an attempt too, so they end as failed, never waiting
   * for ever.
   */
  async function drain({ limit = 500 } = {}) {
    const out = { sent: 0, failed: 0, pending: 0 };
    try {
      const rows = await claim(limit);
      if (!rows.length) return out;
      const c = await credentials();
      const outcomes = [];
      if (!c.token || !c.baseUrl) outcomes.push(...rows.map((r) => [r, { kind: "retry", reason: c.why || "The Transaction API is not set up" }]));
      else {
        const sales = rows.filter((r) => r.op === "sale");
        for (let i = 0; i < sales.length; i += BATCH_MAX) outcomes.push(...(await sendSales(sales.slice(i, i + BATCH_MAX), c)));
        for (const r of rows.filter((x) => x.op === "void")) outcomes.push([r, c.sendVoids ? await sendVoid(r, c) : { kind: "retry", reason: "Voids are switched off" }]);
      }
      for (const [r, o] of outcomes) {
        const kind = await settle(r, o);
        if (kind === "sent") out.sent += 1;
        else if (kind === "failed") out.failed += 1;
        else out.pending += 1;
      }
      if (out.failed || out.pending) log("warn", `[transaction-api] sent ${out.sent}, failed ${out.failed}, pending ${out.pending}`);
    } catch (e) {
      log("error", `[transaction-api] delivery stopped: ${(e && e.code) || (e && e.name) || "error"}`);
    }
    return out;
  }

  /** An administrator's "Send pending now": everything due, now (leased rows excepted). */
  async function sendPending(actor) {
    requireAdmin(actor);
    await assertOpen();
    // Due now, whatever the backoff said: reset nextAttemptAt on every row that is not being sent.
    const t = nowMs();
    for (const r of await store.list("txOutbox")) {
      if (r.leaseUntil && Date.parse(r.leaseUntil) > t) continue;
      await store.transaction(async (tx) => {
        const cur = await tx.get("txOutbox", r.id);
        if (cur && !(cur.leaseUntil && Date.parse(cur.leaseUntil) > t)) tx.set("txOutbox", r.id, { ...cur, nextAttemptAt: iso(t) });
      });
    }
    const result = await drain();
    return { ...result, settings: await getSettings(actor) };
  }

  return { getSettings, saveSettings, removeToken, testConnection, sendPending, drain };
}

module.exports = { createTransactionApi, backoffMs, normaliseBaseUrl, TOKEN_AAD: AAD, PING_PATH, TX_PATH, VOID_PATH, MAX_ATTEMPTS };
