"use strict";

// Publishing logged sales to the PH Transaction API (REQUIREMENTS.md item 44; Confluence "Transaction API - API
// Design", PHP-12141). Every sale staff log against a brand campaign, a pharmacy brand or a service is sent as one
// transaction, so PH Core can match it to campaign playback data by SKU. Enquiries are never sent, and an undo is a
// correction, never a RETURN.
//
//   Settings       Admin → Settings → Transaction API (administrators only): the address (base URL; default the PH
//                  instance's, PS_TRANSACTION_API_DEFAULT_BASE_URL, and only hosts PS_TRANSACTION_API_ALLOWED_HOSTS
//                  allows, so a stolen admin session cannot point the token at its own server), the token (write-only:
//                  envelope-encrypted with src/secret-store.js, only its last 4 characters are ever returned, decrypted
//                  only here, in memory, to send) and sendVoids (off by default: see "Undo" below). Saving, replacing
//                  and removing the token are audit-logged with its last 4 characters only. Test connection calls
//                  GET {base}/transactions-api/ping, then an authenticated no-op (an empty batch: the API answers 400
//                  for a token it accepts and 401 for one it does not), and answers in plain words.
//   Outbox         a sale's transaction is built and written to txOutbox/{tapEventId} in the same transaction as the
//                  tap, so a stored sale always has its publish record; the tap's answer waits up to SEND_NOW_MS for a
//                  first attempt, and a scheduled drain (every 5 minutes: index.js on Firebase, an EventBridge rule on
//                  AWS) and an administrator's "Send pending now" retry the rest. A row is claimed with a lease before
//                  it is sent, so two drains never send it at the same time; transaction_id is the tap event's id,
//                  so a retry after a lost answer is a duplicate the API recognises, never a second sale.
//   Outcomes       network error, timeout, 5xx, 429, 401/403 (a token the API refused: it may be replaced), a
//                  per-record error the design marks retryable (Firehose) or a record missing from the answer: pending
//                  again, with backoff (1, 2, 4 … minutes, at most an hour; failed after MAX_ATTEMPTS). Any other 4xx,
//                  or a per-record validation error: failed, not retried, with the reason. Success: sent, with the
//                  API's event_id (and whether it was a duplicate).
//   Status         the tap event carries it as publish {status, reason?, code?, apiEventId?, duplicate?, attempts, at}:
//                  pending | sent | failed | skipped (a sale with no SKU: not sent) | cancelled (undone before it was
//                  sent) | off (no token saved when the sale was logged). HQ's Activity log shows it per sale.
//   Undo           an undone sale already sent is not corrected in the Transaction API until it supports voids (Staff
//                  Kanban PH-311): the undo row reads "Undo (error)" and its publish says "not-corrected". With
//                  sendVoids switched on, the undo instead queues a void for that transaction_id on the same outbox
//                  (VOID_PATH, provisional until PH-311 ships). A RETURN is never sent for an undo.
//
// What is sent for one sale (nothing about staff or customers, no campaign_id: PH Core matches by SKU):
//   { transaction_id, store_code, store_name, timestamp, transaction_at (the tap time, ISO 8601 with the
//     Australia/Sydney offset), currency_code "AUD", items: [{ item_type "SALE", sku, name, quantity 1,
//     offer_price_minor_units 0, rrp_price_minor_units (only with an RRP) }], subtotal / tax / total_minor_units 0
//     (and the same as totals {…}: the design's request body nests them, the as-built examples do not, and the API
//     ignores fields it does not know) }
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
const SEND_NOW_MS = 4000;
const TIME_ZONE = "Australia/Sydney";
// Per-record error codes the design (§5.8) marks "caller may retry": a Firehose publish failure.
const RETRYABLE_RECORD = /FIREHOSE|PUBLISH|UNAVAILABLE|INTERNAL|TIMEOUT|RETRY/i;
const STATUSES = ["pending", "sent", "failed", "skipped", "cancelled", "off"];

const iso = (ms) => new Date(ms).toISOString();

// ── time ──────────────────────────────────────────────────────────────────

const partsFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** An instant as ISO 8601 with the Australia/Sydney offset: "2026-12-05T10:30:00.123+11:00". */
function sydneyIso(at) {
  const d = new Date(at);
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  const ms = d.getTime();
  const localAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  const offsetMin = Math.round((localAsUtc - Math.floor(ms / 1000) * 1000) / 60000);
  const sign = offsetMin < 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, "0")}:${p.minute}:${p.second}.${String(ms % 1000).padStart(3, "0")}${off}`;
}

/** Wait before attempt n+1 after n failed attempts: 1, 2, 4 … minutes, at most an hour. */
function backoffMs(attempts) {
  return Math.min(BACKOFF_MAX_MS, 60000 * 2 ** Math.max(0, attempts - 1));
}

// ── what is sent ─────────────────────────────────────────────────────────

/** A logged sale (the tap event, with its id) → the Transaction API's transaction. storeName: the pharmacy's name. */
function buildTransaction(event, storeName) {
  const when = sydneyIso(event.at);
  const item = { item_type: "SALE", sku: event.sku, quantity: 1, offer_price_minor_units: 0 };
  if (event.name) item.name = String(event.name).slice(0, 200);
  if (typeof event.rrp === "number" && Number.isFinite(event.rrp) && event.rrp > 0) item.rrp_price_minor_units = Math.round(event.rrp * 100);
  const totals = { subtotal_minor_units: 0, tax_minor_units: 0, total_minor_units: 0 };
  return {
    transaction_id: event.id,
    store_code: event.storeCode,
    ...(storeName ? { store_name: String(storeName).slice(0, 200) } : {}),
    timestamp: when,
    transaction_at: when,
    currency_code: "AUD",
    items: [item],
    ...totals,
    totals: { ...totals },
  };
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
function createTransactionApi({ store, secretStore = null, fetchImpl = globalThis.fetch, now = () => new Date().toISOString(), log = () => {}, defaultBaseUrl = "", allowedHosts = [], timeoutMs = 8000, sendNowMs = SEND_NOW_MS } = {}) {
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

  async function getSettings(actor) {
    requireAdmin(actor);
    return publicView(await store.get("settings", DOC), await pendingCount());
  }

  // body: {baseUrl?, token?, sendVoids?}. A token sets (or replaces) it; omitting it leaves the token alone.
  async function saveSettings(actor, body) {
    requireAdmin(actor);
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

  // ── in the tap's transaction (src/promo-performance.js) ────────────────

  /** Reads what a tap or undo needs to know (call before the transaction's first write). */
  async function prepare(tx) {
    const doc = await tx.get("settings", DOC);
    return { configured: !!(doc && doc.token && baseOf(doc)), sendVoids: !!(doc && doc.sendVoids) };
  }

  /**
   * A logged sale's publish state and outbox row: {publish, row | null}. Pure: the caller writes both in the tap's
   * transaction. Enquiries are never sent (null).
   */
  function forSale(prep, event, storeName, at) {
    if (!event || event.kind !== "sale") return null;
    if (!prep || !prep.configured) return { publish: { status: "off", at }, row: null };
    if (!event.sku) return { publish: { status: "skipped", reason: "No SKU: this sale cannot be matched, so it is not sent", at }, row: null };
    const row = { op: "sale", eventId: event.id, transaction: buildTransaction(event, storeName), attempts: 0, nextAttemptAt: at, leaseUntil: null, createdAt: at, lastError: null };
    return { publish: { status: "pending", attempts: 0, at }, row };
  }

  /**
   * An undo of `sale` (the tap event being taken back, with its id) → what changes: {salePublish?, undoPublish?,
   * deleteRow?, voidRow?}. outboxRow: the sale's txOutbox row, if still there. Never a RETURN.
   */
  function forUndo(prep, sale, outboxRow, undoId, at) {
    if (!sale || sale.kind !== "sale") return {};
    const p = sale.publish || null;
    if (outboxRow && p && p.status === "pending") {
      return { deleteRow: true, salePublish: { ...p, status: "cancelled", reason: "Undone before it was sent, so it was never published", at } };
    }
    if (p && p.status === "sent") {
      if (prep && prep.sendVoids && prep.configured) {
        const voidRow = { op: "void", eventId: undoId, void: { transaction_id: sale.id, store_code: sale.storeCode, voided_at: sydneyIso(at), reason: "STAFF_UNDO" }, attempts: 0, nextAttemptAt: at, leaseUntil: null, createdAt: at, lastError: null };
        return { voidRow, undoPublish: { status: "pending", op: "void", attempts: 0, at } };
      }
      return { undoPublish: { status: "not-corrected", reason: "The sale was already sent. The Transaction API has no voids yet, so it is not corrected there.", at } };
    }
    return {};
  }

  // ── sending ────────────────────────────────────────────────────────────

  // Claim due rows (ids, or every due row) with a lease; returns the claimed rows.
  async function claim(ids, limit) {
    const t = nowMs();
    const candidates = ids
      ? (await Promise.all(ids.map(async (id) => { const r = await store.get("txOutbox", id); return r ? { id, ...r } : null; }))).filter(Boolean)
      : await store.list("txOutbox");
    const due = candidates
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
   * Send what is due: `ids` (just logged) or every due row. Returns {sent, failed, pending, skipped: reason?}. Never
   * throws: a problem leaves rows pending for the next drain.
   */
  async function deliver(ids = null, { limit = 500 } = {}) {
    const out = { sent: 0, failed: 0, pending: 0 };
    try {
      const c = await credentials();
      if (!c.token || !c.baseUrl) {
        out.pending = ids ? ids.length : await pendingCount();
        out.skipped = c.why || "Not set up";
        return out;
      }
      const rows = await claim(ids, limit);
      const sales = rows.filter((r) => r.op === "sale");
      const voids = rows.filter((r) => r.op === "void");
      const outcomes = [];
      for (let i = 0; i < sales.length; i += BATCH_MAX) outcomes.push(...(await sendSales(sales.slice(i, i + BATCH_MAX), c)));
      for (const r of voids) outcomes.push([r, c.sendVoids ? await sendVoid(r, c) : { kind: "retry", reason: "Voids are switched off in Settings" }]);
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

  /** Right after a tap: a first attempt for these rows, waiting at most sendNowMs (the drain sends the rest). */
  async function sendNow(ids) {
    if (!ids || !ids.length) return null;
    let timer;
    const cap = new Promise((resolve) => { timer = setTimeout(() => resolve(null), sendNowMs); });
    try {
      return await Promise.race([deliver(ids), cap]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** An administrator's "Send pending now": everything due, now (leased rows excepted). */
  async function sendPending(actor) {
    requireAdmin(actor);
    // Due now, whatever the backoff said: reset nextAttemptAt on every row that is not being sent.
    const t = nowMs();
    for (const r of await store.list("txOutbox")) {
      if (r.leaseUntil && Date.parse(r.leaseUntil) > t) continue;
      await store.transaction(async (tx) => {
        const cur = await tx.get("txOutbox", r.id);
        if (cur && !(cur.leaseUntil && Date.parse(cur.leaseUntil) > t)) tx.set("txOutbox", r.id, { ...cur, nextAttemptAt: iso(t) });
      });
    }
    const result = await deliver(null);
    return { ...result, settings: await getSettings(actor) };
  }

  return { getSettings, saveSettings, removeToken, testConnection, prepare, forSale, forUndo, deliver, sendNow, sendPending, drain: () => deliver(null) };
}

module.exports = { createTransactionApi, buildTransaction, sydneyIso, backoffMs, normaliseBaseUrl, TOKEN_AAD: AAD, PING_PATH, TX_PATH, VOID_PATH, MAX_ATTEMPTS, STATUSES };
