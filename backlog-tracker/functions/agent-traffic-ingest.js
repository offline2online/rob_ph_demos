"use strict";
// ── AI agent and crawler traffic → funnelDaily (ticket NWV0Ey4VthY6yRVkvwxV) ──
//   POST /agentTrafficIngest/v1/submit   header X-Lead-Key: <LEAD_INGEST_KEY>
// Called server to server by personalisationhub.com's PH AI Traffic snippet
// (ph-website/snippets/ph-ai-traffic/main.php push_pending), once a day per
// finished day, with the same key as the lead routes (leadIngest). GA4 cannot
// see this traffic (crawlers and fetchers mostly run no JavaScript), so the
// website counts it on the server and sends the day's aggregates:
//   {site, schema: 1, date: "YYYY-MM-DD", timeZone, rows: [{date, operator, agent,
//    purpose, pageGroup, industry (a slug, or null), verified, hits}]}
// The date is the website's own calendar day (Australia/Sydney), never UTC.
//
// Each request REPLACES that day's `source: "ai-agents"` rows in funnelDaily, so
// a re-send (the website retries until it gets a 2xx) never double counts, and a
// day sent with no rows clears it. Server-written only (firestore.rules: members
// read funnelDaily, nobody writes it). The status is recorded like every other
// funnel source, at consoleConfig/funnelIngest.sources["ai-agents"]: {ok, at,
// lastSuccessAt, lastDate, rows, hits, error}. The funnel ingest (funnel-ingest.js)
// never rewrites that entry.
//
// These are requests, not people: the Conversion Funnel shows them beside the
// human visitors (public/js/funnel-core.js buildAiTraffic) and never in the funnel.
// No Firebase SDK here, so test/agent-traffic-ingest.test.js loads it bare.

const crypto = require("crypto");

const SOURCE = "ai-agents";
const COLLECTION = "funnelDaily";
const CONFIG_DOC = ["consoleConfig", "funnelIngest"];
const MAX_ROWS = 5000;
// The purposes the website sends (ph-website/snippets/ph-ai-traffic/agents.php); anything else is stored as "other".
const PURPOSES = ["training", "ai-search", "user-fetch", "agent-endpoint", "signed-agent"];
const PAGE_GROUPS = ["industry page", "blog", "help", "agent endpoint", "other"];

// The same key check as lead-ingest.js keyMatches ("unset" is the deploy's placeholder for no key).
const keyMatches = (given, want) => {
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(String(want || "")).digest();
  return Boolean(want) && want !== "unset" && crypto.timingSafeEqual(a, b);
};

const s = (v, max = 64) => String(v == null ? "" : v).trim().slice(0, max);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The industry's display name, the same map as funnel-ingest.js INDUSTRY_NAMES / funnel-core.js. */
const INDUSTRY_NAMES = {
  banking: "Banking", convenience: "Convenience", fashion: "Fashion", grocery: "Grocery", hospitality: "Hospitality",
  pharmacy: "Pharmacy", qsr: "QSR", "retail-media": "Retail media", telco: "Telco",
};
function industryName(slug) {
  const k = s(slug).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!k) return "";
  return INDUSTRY_NAMES[k] || k.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

/** A short, stable id fragment (FNV-1a, hex), as funnel-ingest.js dimHash. */
function dimHash(parts) {
  let h = 0x811c9dc5;
  for (const ch of parts.join("\u0001")) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/**
 * The website's body → { date, rows: [{id, row}], hits, errors }. Pure.
 * Rows for another day are refused (the body is one day); rows with the same
 * dimensions are folded into one (hits added).
 */
function agentRows(body) {
  const b = body && typeof body === "object" ? body : {};
  const date = s(b.date, 10);
  const errors = [];
  if (!isDay(date)) errors.push("date must be YYYY-MM-DD.");
  if (!Array.isArray(b.rows)) errors.push("rows must be an array.");
  else if (b.rows.length > MAX_ROWS) errors.push(`at most ${MAX_ROWS} rows a day.`);
  if (errors.length) return { date, rows: [], hits: 0, errors };
  const map = new Map();
  for (const r of b.rows) {
    const x = r && typeof r === "object" ? r : {};
    if (x.date != null && s(x.date, 10) !== date) { errors.push("every row must be for the body's date."); break; }
    const hits = Math.floor(Number(x.hits));
    if (!Number.isFinite(hits) || hits <= 0) continue;
    const purpose = PURPOSES.includes(s(x.purpose)) ? s(x.purpose) : "other";
    const pageGroup = PAGE_GROUPS.includes(s(x.pageGroup)) ? s(x.pageGroup) : "other";
    const row = {
      date, source: SOURCE,
      operator: s(x.operator, 32) || "Unidentified", agent: s(x.agent, 32) || "Unidentified",
      purpose, pageGroup, industry: industryName(x.industry), verified: x.verified === true || x.verified === 1 || x.verified === "1",
      hits,
      // The funnel's other dimensions, present and empty, as on every funnelDaily row.
      channel: "", campaign: "", adGroup: "", creative: "", country: "", content: "", company: "",
    };
    const id = `${date}_${SOURCE}_${dimHash([row.operator, row.agent, row.purpose, row.pageGroup, row.industry, row.verified ? "1" : "0"].map((v) => v.toLowerCase()))}`;
    const have = map.get(id);
    if (have) have.hits += hits; else map.set(id, row);
  }
  if (errors.length) return { date, rows: [], hits: 0, errors };
  const rows = [...map.entries()].map(([id, row]) => ({ id, row }));
  return { date, rows, hits: rows.reduce((n, r) => n + r.row.hits, 0), errors };
}

function createAgentTrafficIngest({ db, key, logger = console, now = () => new Date(), serverTimestamp = () => now() }) {
  const send = (res, code, body) => res.status(code).set("Cache-Control", "no-store").json(body);
  const configRef = () => db.collection(CONFIG_DOC[0]).doc(CONFIG_DOC[1]);

  // Replace the day's ai-agents rows with `rows` (other sources' rows are untouched).
  async function replaceDay(date, rows) {
    const existing = await db.collection(COLLECTION).where("date", "==", date).get();
    const keep = new Set(rows.map((r) => r.id));
    const ops = [];
    for (const d of existing.docs) if (d.data().source === SOURCE && !keep.has(d.id)) ops.push((b) => b.delete(d.ref));
    const at = serverTimestamp();
    for (const { id, row } of rows) ops.push((b) => b.set(db.collection(COLLECTION).doc(id), { ...row, ingestedAt: at }));
    for (let i = 0; i < ops.length; i += 450) {
      const batch = db.batch();
      ops.slice(i, i + 450).forEach((op) => op(batch));
      await batch.commit();
    }
    return { written: rows.length, removed: ops.length - rows.length };
  }

  // consoleConfig/funnelIngest.sources["ai-agents"], merged so the other sources stay as they are.
  async function record(entry) {
    let prev = {};
    try { const snap = await configRef().get(); const d = (snap && snap.exists ? snap.data() : null) || {}; prev = (d.sources && d.sources[SOURCE]) || {}; } catch { prev = {}; }
    const at = now().toISOString();
    const value = entry.ok
      ? { ok: true, at, lastSuccessAt: at, error: "", lastDate: entry.date, rows: entry.rows, hits: entry.hits }
      : { ok: false, at, lastSuccessAt: prev.lastSuccessAt || null, error: String(entry.error || "failed").slice(0, 300), lastDate: prev.lastDate || "", rows: Number(prev.rows) || 0, hits: Number(prev.hits) || 0 };
    await configRef().set({ sources: { [SOURCE]: value } }, { merge: true });
  }

  async function handle(req, res) {
    if (req.method !== "POST") { res.set("Allow", "POST"); return send(res, 405, { error: "POST only" }); }
    if (!/\/v1\/submit\/?$/.test(req.path || "")) return send(res, 404, { error: "not found" });
    if (!keyMatches(req.get("x-lead-key"), key())) return send(res, 401, { error: "invalid key" });
    const got = agentRows(req.body && typeof req.body === "object" ? req.body : {});
    if (got.errors.length) return send(res, 400, { error: got.errors.join(" ") });
    try {
      const out = await replaceDay(got.date, got.rows);
      await record({ ok: true, date: got.date, rows: out.written, hits: got.hits });
      return send(res, 200, { ok: true, date: got.date, rows: out.written, removed: out.removed, hits: got.hits });
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (logger) logger.error("agentTrafficIngest failed", { error: msg.slice(0, 300) });
      try { await record({ ok: false, error: msg }); } catch { /* the status is best effort */ }
      return send(res, 500, { error: "could not save the day" });
    }
  }

  return { handle, replaceDay };
}

module.exports = { createAgentTrafficIngest, agentRows, keyMatches, industryName, SOURCE, PURPOSES, PAGE_GROUPS, MAX_ROWS };
