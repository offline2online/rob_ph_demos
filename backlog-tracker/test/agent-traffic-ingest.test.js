// Conversion Funnel: AI agent and crawler requests (functions/agent-traffic-ingest.js,
// ticket NWV0Ey4VthY6yRVkvwxV). The website's daily push → funnelDaily `ai-agents`
// rows: the key, the body checks, a re-send replacing the day, the status entry.
// No network, no Firebase.
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const ai = require("../functions/agent-traffic-ingest");

let count = 0;
async function test(name, fn) { await fn(); count++; console.log(`  ok  ${name}`); }
const quiet = { info() {}, warn() {}, error() {} };

// A Firestore stand-in: where(date ==), batches, and a deep merge for `set(…, {merge: true})` as Firestore does.
function fakeDb(seed = {}) {
  const cols = {};
  const col = (c) => (cols[c] = cols[c] || new Map());
  for (const [c, docs] of Object.entries(seed)) for (const [id, d] of Object.entries(docs)) col(c).set(id, d);
  const deep = (a, b) => {
    const out = { ...(a || {}) };
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" ? deep(out[k], v) : v;
    return out;
  };
  const ref = (c, id) => ({
    id, _c: c,
    get: async () => ({ exists: col(c).has(id), data: () => col(c).get(id) }),
    set: async (p, opt) => { col(c).set(id, opt && opt.merge ? deep(col(c).get(id), p) : p); },
  });
  const query = (c, filters) => ({
    where: (f, op, v) => query(c, [...filters, [f, op, v]]),
    get: async () => ({ docs: [...col(c).entries()].filter(([, d]) => filters.every(([f, , v]) => d[f] === v)).map(([id, d]) => ({ id, ref: ref(c, id), data: () => d })) }),
  });
  return {
    cols, col, failWrites: false,
    collection: (c) => ({ doc: (id) => ref(c, id), ...query(c, []) }),
    batch() {
      const ops = [];
      const self = this;
      return {
        set: (r, d) => ops.push(() => col(r._c).set(r.id, d)),
        delete: (r) => ops.push(() => col(r._c).delete(r.id)),
        commit: async () => { if (self.failWrites) throw new Error("write refused"); ops.forEach((o) => o()); },
      };
    },
  };
}
const res = () => { const r = { code: 0, body: null, status(c) { r.code = c; return r; }, set() { return r; }, json(b) { r.body = b; return r; } }; return r; };
const req = (body, key = "k", method = "POST", p = "/agentTrafficIngest/v1/submit") => ({ method, path: p, body, get: (h) => (h.toLowerCase() === "x-lead-key" ? key : "") });

// The website's body for one day (ph-website/snippets/ph-ai-traffic/main.php ingest_body):
// GPTBot 50 (training), ChatGPT-User 12 (user-triggered), /llms.txt 8 (agent endpoint).
const DAY = "2026-12-10";
const BODY = {
  site: "personalisationhub.com", schema: 1, date: DAY, timeZone: "Australia/Sydney",
  rows: [
    { date: DAY, operator: "OpenAI", agent: "GPTBot", purpose: "training", pageGroup: "industry page", industry: "telco", verified: true, hits: 30 },
    { date: DAY, operator: "OpenAI", agent: "GPTBot", purpose: "training", pageGroup: "blog", industry: null, verified: true, hits: 20 },
    { date: DAY, operator: "OpenAI", agent: "ChatGPT-User", purpose: "user-fetch", pageGroup: "industry page", industry: "retail-media", verified: false, hits: 12 },
    { date: DAY, operator: "Unidentified", agent: "Unidentified", purpose: "agent-endpoint", pageGroup: "agent endpoint", industry: null, verified: false, hits: 8 },
  ],
};
const aiRows = (db) => [...db.col("funnelDaily").values()].filter((d) => d.source === "ai-agents");
const sum = (rows) => rows.reduce((n, r) => n + r.hits, 0);

(async () => {
  const mk = (seed) => { const db = fakeDb(seed); return { db, api: ai.createAgentTrafficIngest({ db, key: () => "k", logger: quiet, now: () => new Date("2026-12-11T01:00:00Z") }) }; };

  await test("a wrong, missing or placeholder key is refused and nothing is stored", async () => {
    const { db, api } = mk(); const r = res();
    await api.handle(req(BODY, "nope"), r); assert.equal(r.code, 401);
    await api.handle(req(BODY, ""), r); assert.equal(r.code, 401);
    const un = ai.createAgentTrafficIngest({ db, key: () => "unset", logger: quiet });
    await un.handle(req(BODY, "unset"), r); assert.equal(r.code, 401);
    assert.equal(aiRows(db).length, 0);
  });

  await test("only POST /v1/submit is served", async () => {
    const { api } = mk(); const r = res();
    await api.handle(req(BODY, "k", "GET"), r); assert.equal(r.code, 405);
    await api.handle(req(BODY, "k", "POST", "/agentTrafficIngest/v1/other"), r); assert.equal(r.code, 404);
  });

  await test("the day's rows: AI agent requests 70, by purpose 50 / 12 / 8, industry names, the funnel's dimensions empty", async () => {
    const { db, api } = mk({ funnelDaily: { "2026-12-10_ga4-total_x": { date: DAY, source: "ga4-total", users: 100 } } }); const r = res();
    await api.handle(req(BODY), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.ok, r.body.rows, r.body.hits], [true, 4, 70]);
    const rows = aiRows(db);
    assert.equal(sum(rows), 70);
    const by = (k) => sum(rows.filter((x) => x.purpose === k));
    assert.deepStrictEqual([by("training"), by("user-fetch"), by("agent-endpoint")], [50, 12, 8]);
    assert.deepStrictEqual(rows.map((x) => x.industry).sort(), ["", "", "Retail media", "Telco"], "slugs → the funnel's industry names");
    for (const x of rows) {
      assert.equal(x.date, DAY);
      for (const k of ["channel", "campaign", "adGroup", "creative", "country", "content", "company"]) assert.strictEqual(x[k], "");
      assert.ok(x.ingestedAt);
    }
    assert.equal(db.col("funnelDaily").get("2026-12-10_ga4-total_x").users, 100, "other sources untouched");
  });

  await test("re-sending the same day replaces its rows: the total is unchanged", async () => {
    const { db, api } = mk(); const r = res();
    await api.handle(req(BODY), r); await api.handle(req(BODY), r);
    assert.equal(sum(aiRows(db)), 70);
    // A corrected re-send with fewer rows removes the rows it no longer has.
    await api.handle(req({ ...BODY, rows: BODY.rows.slice(0, 1) }), r);
    assert.deepStrictEqual([aiRows(db).length, sum(aiRows(db)), r.body.removed], [1, 30, 3]);
    // A day sent with no rows clears that day only.
    await api.handle(req({ ...BODY, date: "2026-12-09", rows: [{ ...BODY.rows[0], date: "2026-12-09" }] }), r);
    await api.handle(req({ ...BODY, rows: [] }), r);
    assert.deepStrictEqual(aiRows(db).map((x) => x.date), ["2026-12-09"]);
  });

  await test("rows with the same dimensions fold into one; a bad body is refused", async () => {
    const got = ai.agentRows({ date: DAY, rows: [BODY.rows[0], BODY.rows[0], { ...BODY.rows[0], hits: 0 }, { ...BODY.rows[0], purpose: "mystery", pageGroup: "x" }] });
    assert.deepStrictEqual([got.rows.length, got.hits, got.rows[0].row.hits, got.rows[1].row.purpose, got.rows[1].row.pageGroup], [2, 90, 60, "other", "other"]);
    assert.match(ai.agentRows({ date: "11/12/2026", rows: [] }).errors.join(), /YYYY-MM-DD/);
    assert.match(ai.agentRows({ date: DAY }).errors.join(), /rows must be an array/);
    assert.match(ai.agentRows({ date: DAY, rows: [{ ...BODY.rows[0], date: "2026-12-09" }] }).errors.join(), /body's date/);
    const { db, api } = mk(); const r = res();
    await api.handle(req({ date: DAY, rows: "nope" }), r);
    assert.equal(r.code, 400);
    assert.equal(aiRows(db).length, 0);
  });

  await test("the status entry: sources['ai-agents'] only, the other sources kept; a failed write is recorded", async () => {
    const { db, api } = mk({ consoleConfig: { funnelIngest: { lastRunAt: "2026-12-11T00:00:00Z", sources: { "ga4-total": { ok: true, lastSuccessAt: "2026-12-11T00:00:00Z" } } } } }); const r = res();
    await api.handle(req(BODY), r);
    const st = db.col("consoleConfig").get("funnelIngest");
    assert.deepStrictEqual(st.sources["ga4-total"], { ok: true, lastSuccessAt: "2026-12-11T00:00:00Z" });
    assert.deepStrictEqual(st.sources["ai-agents"], { ok: true, at: "2026-12-11T01:00:00.000Z", lastSuccessAt: "2026-12-11T01:00:00.000Z", error: "", lastDate: DAY, rows: 4, hits: 70 });
    db.failWrites = true;
    await api.handle(req(BODY), r);
    assert.equal(r.code, 500);
    const after = db.col("consoleConfig").get("funnelIngest").sources["ai-agents"];
    assert.deepStrictEqual([after.ok, after.lastSuccessAt, after.error, after.hits], [false, "2026-12-11T01:00:00.000Z", "write refused", 70]);
  });

  await test("the funnel ingest never rewrites sources['ai-agents']", async () => {
    const src = fs.readFileSync(path.join(__dirname, "../functions/funnel-ingest.js"), "utf8");
    assert.match(src, /filter\(\(\[k\]\) => k !== "ai-agents"\)/);
  });

  await test("wired: the function, its Hosting route and the website's URL agree", async () => {
    const index = fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8");
    assert.match(index, /exports\.agentTrafficIngest = onRequest\(\{ secrets: \[LEAD_INGEST_KEY\]/, "the lead ingest key");
    const hosting = JSON.parse(fs.readFileSync(path.join(__dirname, "../firebase.json"), "utf8"));
    const rewrites = JSON.stringify(hosting);
    assert.ok(rewrites.includes('"source":"/agentTrafficIngest/**"') && rewrites.includes('"functionId":"agentTrafficIngest"'));
    const snippet = path.join(__dirname, "../../ph-website/snippets/ph-ai-traffic/main.php");
    if (fs.existsSync(snippet)) assert.ok(fs.readFileSync(snippet, "utf8").includes("https://backlog-tracker-e4ed2.web.app/agentTrafficIngest/v1/submit"));
    // The purposes the website sends are the ones stored.
    const agents = path.join(__dirname, "../../ph-website/snippets/ph-ai-traffic/agents.php");
    if (fs.existsSync(agents)) for (const p of ai.PURPOSES) assert.ok(fs.readFileSync(agents, "utf8").includes(`'${p}'`), p);
  });

  console.log(`agent-traffic-ingest.test.js: ${count} passed`);
})().catch((err) => { console.error(err); process.exit(1); });
