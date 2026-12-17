// functions/ace-tools.js — the MCP read tools for AWS ACE opportunities
// (list_ace_opportunities, get_ace_opportunity; ticket tF7Dwyj3Tx5NVX3Rlfje).
// No Firebase, no AWS, no network: the Partner Central connection is the real
// module over a stubbed Firestore and fetch.
// Run: cd backlog-tracker/test && node ace-tools.test.js
"use strict";
const assert = require("assert");
const { createPartnerCentralApi } = require("../functions/partner-central");
const aceTools = require("../functions/ace-tools");
const codeMode = require("../functions/code-mode");

function fakeDb() {
  const state = {};
  const col = (name) => {
    state[name] = state[name] || {};
    return {
      doc: (id) => ({
        async get() { const d = state[name][id]; return { exists: d !== undefined, data: () => d }; },
        async set(data, opts) { state[name][id] = opts && opts.merge ? { ...(state[name][id] || {}), ...data } : { ...data }; },
      }),
      async add(data) { const id = `a${Object.keys(state[name]).length}`; state[name][id] = data; return { id }; },
      async get() { return { docs: Object.entries(state[name]).map(([id, d]) => ({ id, data: () => d })) }; },
    };
  };
  return { collection: col, state };
}
const STS_OK = "<R><Credentials><AccessKeyId>ASIATEST</AccessKeyId><SecretAccessKey>secret</SecretAccessKey><SessionToken>tok</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></R>";
const OPPS = {
  O1: { stage: "Qualified", review: "Approved", customer: "Acme Retail", title: "Menu boards" },
  O2: { stage: "Prospect", review: "Submitted", customer: "Beta Foods", title: "Kiosks" },
  O3: { stage: "Qualified", review: "In review", customer: "Acme Wholesale", title: "Shelf screens" },
};
const summaryOf = (id) => ({ Id: id, LifeCycle: { Stage: OPPS[id].stage, ReviewStatus: OPPS[id].review, TargetCloseDate: "2027-01-31" }, Customer: { Account: { CompanyName: OPPS[id].customer } }, Project: { Title: OPPS[id].title } });
const detailOf = (id) => ({
  ...summaryOf(id), LastModifiedDate: `2026-12-0${id.slice(1)}T10:00:00Z`,
  LifeCycle: { ...summaryOf(id).LifeCycle, NextSteps: `Next for ${id}` },
  Project: { Title: OPPS[id].title, CustomerBusinessProblem: `Problem ${id}`, ExpectedCustomerSpend: [{ Amount: "1500", CurrencyCode: "USD", Frequency: "Monthly" }] },
  RelatedEntityIdentifiers: { AwsProducts: ["AmazonCloudFront"], Solutions: ["S-0000001"], AwsMarketplaceOffers: ["offer-abc"] },
});
const AWS_SUMMARY = { Insights: { OpportunityQuality: { Score: 70 } }, OpportunityTeam: [{ FirstName: "Ann", LastName: "Lee", Email: "ann@amazon.com", BusinessTitle: "PDM" }] };

function setup({ ids = ["O1", "O2", "O3"] } = {}) {
  const db = fakeDb();
  const env = { db, down: false, awsCalls: 0, ids };
  const fetch = async (url, init) => {
    if (url.startsWith("https://sts.amazonaws.com")) return { ok: true, status: 200, text: async () => STS_OK };
    env.awsCalls++;
    const op = init.headers["x-amz-target"].split(".")[1];
    let reply;
    if (env.down) reply = { status: 500, body: { __type: "InternalServerException", message: "boom" } };
    else if (op === "GetOpportunity") reply = { status: 200, body: detailOf(JSON.parse(init.body).Identifier) };
    else if (op === "GetAwsOpportunitySummary") reply = { status: 200, body: AWS_SUMMARY };
    else reply = { status: 200, body: { OpportunitySummaries: env.ids.map(summaryOf) } };
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => "application/json" }, text: async () => JSON.stringify(reply.body) };
  };
  const api = createPartnerCentralApi({ db, fetch, logger: { warn() {}, error() {}, info() {} }, verifyIdToken: async () => { throw new Error("no"); }, resolveConsoleUser: async () => null, getWebIdentityToken: async () => "oidc" });
  aceTools.setPartnerCentral(() => api);
  env.audits = [];
  const tools = aceTools.aceTools({ textResult: (x) => x, toolError: (m) => ({ isError: true, text: m }), audit: async (s, tool, detail) => env.audits.push({ tool, detail }) });
  env.tool = (name) => tools.find((t) => t.name === name);
  env.tools = tools;
  return env;
}
const SESSION = { email: "ed@ph.example", role: "editor", scopes: ["board.read"] };

const checks = [];
const check = (n, f) => checks.push([n, f]);

check("both tools are read-scope, take no write, and are offered to run_script", () => {
  const env = setup();
  assert.deepStrictEqual(env.tools.map((t) => [t.name, t.scope]), [["list_ace_opportunities", "board.read"], ["get_ace_opportunity", "board.read"]]);
  for (const t of env.tools) { assert.strictEqual(t.inputSchema.additionalProperties, false); assert.ok(!t.role, "any member who can read the board can read these"); }
  for (const n of ["list_ace_opportunities", "get_ace_opportunity"]) assert.ok(codeMode.SCRIPT_TOOL_NAMES.includes(n), `${n} is in run_script`);
  assert.match(env.tool("list_ace_opportunities").description, /Prospect, Qualified, Technical Validation, Business Validation, Committed, Launched, Closed Lost/);
});

check('"which ACE opportunities are at Qualified?": the first call syncs from AWS, then answers with stage and details', async () => {
  const env = setup();
  const out = await env.tool("list_ace_opportunities").run({ stage: "Qualified" }, SESSION);
  assert.ok(!out.isError, out.text);
  assert.deepStrictEqual({ c: out.catalog, n: out.total, r: out.refreshed, e: out.syncError }, { c: "Sandbox", n: 2, r: true, e: null });
  assert.ok(out.lastSyncedAt, "says when it was last synced");
  assert.deepStrictEqual(out.opportunities.map((o) => o.id).sort(), ["O1", "O3"]);
  const o1 = out.opportunities.find((o) => o.id === "O1");
  assert.deepStrictEqual(
    { t: o1.title, c: o1.customer, s: o1.stage, r: o1.reviewStatus, p: o1.businessProblem, n: o1.nextSteps, m: o1.expectedMonthlyRevenue, d: o1.targetCloseDate, prod: o1.awsProducts, sol: o1.solutions, off: o1.marketplaceOffers, team: o1.awsAccountTeam.map((m) => m.email), ch: o1.collaborationChannel.status, score: o1.score },
    { t: "Menu boards", c: "Acme Retail", s: "Qualified", r: "Approved", p: "Problem O1", n: "Next for O1", m: { amount: 1500, currency: "USD" }, d: "2027-01-31", prod: ["AmazonCloudFront"], sol: ["S-0000001"], off: ["offer-abc"], team: ["ann@amazon.com"], ch: "unknown", score: 70 });
  assert.ok(o1.lastSyncedAt && o1.listed === true);
  assert.deepStrictEqual(out.byStage, { Qualified: 2 });
  // A second read answers from the stored copy: no AWS call.
  const n = env.awsCalls;
  const again = await env.tool("list_ace_opportunities").run({}, SESSION);
  assert.strictEqual(env.awsCalls, n);
  assert.deepStrictEqual({ total: again.total, refreshed: again.refreshed, byStage: again.byStage }, { total: 3, refreshed: false, byStage: { Qualified: 2, Prospect: 1 } });
});

check("filters combine, results page, and refresh: true syncs again (audited)", async () => {
  const env = setup();
  const list = env.tool("list_ace_opportunities");
  assert.deepStrictEqual((await list.run({ customer: "acme", reviewStatus: "in review" }, SESSION)).opportunities.map((o) => o.id), ["O3"]);
  assert.deepStrictEqual((await list.run({ q: "kiosk" }, SESSION)).opportunities.map((o) => o.id), ["O2"]);
  const p1 = await list.run({ limit: 2 }, SESSION);
  assert.deepStrictEqual({ c: p1.count, t: p1.total, n: p1.nextOffset }, { c: 2, t: 3, n: 2 });
  assert.strictEqual((await list.run({ limit: 2, offset: 2 }, SESSION)).nextOffset, undefined);
  OPPS.O2.stage = "Committed";
  const n = env.awsCalls;
  const fresh = await list.run({ stage: "Committed", refresh: true }, SESSION);
  OPPS.O2.stage = "Prospect";
  assert.ok(env.awsCalls > n && fresh.refreshed === true);
  assert.deepStrictEqual(fresh.opportunities.map((o) => o.id), ["O2"]);
  assert.deepStrictEqual(env.audits.map((a) => a.tool), ["list_ace_opportunities", "list_ace_opportunities"], "the first sync and the asked-for refresh are in the audit log");
});

check("a failed sync still answers from the last good copy and says so; an unlisted opportunity is hidden unless asked for", async () => {
  const env = setup();
  const list = env.tool("list_ace_opportunities");
  await list.run({}, SESSION);
  env.down = true;
  const stale = await list.run({ refresh: true }, SESSION);
  assert.ok(!stale.isError);
  assert.match(stale.syncError, /InternalServerException/);
  assert.deepStrictEqual({ t: stale.total, r: stale.refreshed }, { t: 3, r: false });
  env.down = false; env.ids = ["O1", "O2"];
  const after = await list.run({ refresh: true }, SESSION);
  assert.deepStrictEqual({ t: after.total, e: after.syncError }, { t: 2, e: null });
  const all = await list.run({ includeUnlisted: true }, SESSION);
  assert.deepStrictEqual(all.opportunities.filter((o) => !o.listed).map((o) => o.id), ["O3"]);
});

check("get_ace_opportunity: by id or customer, in full; ambiguous and unknown names are refused; refresh re-reads that one from AWS", async () => {
  const env = setup();
  const get = env.tool("get_ace_opportunity");
  assert.ok((await get.run({}, SESSION)).isError);
  assert.ok((await get.run({ opportunityId: "../x" }, SESSION)).isError);
  const byId = await get.run({ opportunityId: "O2" }, SESSION);
  assert.ok(!byId.isError, byId.text);
  const o = byId.opportunity;
  assert.deepStrictEqual({ id: o.id, s: o.stage, t: o.title, spend: o.expectedSpend, aws: o.aws && typeof o.aws, team: o.partnerTeam, hist: o.nextStepsHistory }, { id: "O2", s: "Prospect", t: "Kiosks", spend: [{ amount: 1500, currency: "USD", frequency: "Monthly", targetCompany: null }], aws: "object", team: [], hist: [] });
  for (const k of ["customerWebsite", "customerContacts", "opportunityType", "primaryNeedsFromAws", "softwareRevenue", "marketing", "reviewComments", "collaborationChannel", "lead", "leadMatch", "lastSyncedAt"]) assert.ok(k in o, `${k} is returned`);
  assert.strictEqual((await get.run({ customer: "beta" }, SESSION)).opportunity.id, "O2");
  const amb = await get.run({ customer: "acme" }, SESSION);
  assert.ok(amb.isError); assert.match(amb.text, /More than one ACE opportunity matches "acme"/); assert.ok(amb.text.includes("(O1, Qualified)") && amb.text.includes("(O3, Qualified)"));
  assert.match((await get.run({ opportunityId: "O404" }, SESSION)).text, /No ACE opportunity with id O404 in the Sandbox catalogue/);
  OPPS.O2.stage = "Launched";
  const n = env.awsCalls;
  const live = await get.run({ opportunityId: "O2", refresh: true }, SESSION);
  OPPS.O2.stage = "Prospect";
  assert.strictEqual(env.awsCalls, n + 2, "one GetOpportunity and one GetAwsOpportunitySummary");
  assert.deepStrictEqual({ s: live.opportunity.stage, r: live.refreshed }, { s: "Launched", r: true });
  assert.strictEqual((await get.run({ opportunityId: "O2" }, SESSION)).opportunity.stage, "Launched", "and the stored copy now holds it");
});

check("with AWS unreachable and nothing synced, the tool says so instead of an empty list", async () => {
  const env = setup();
  env.down = true;
  const out = await env.tool("list_ace_opportunities").run({}, SESSION);
  assert.ok(!out.isError);
  assert.deepStrictEqual({ t: out.total, last: out.lastSyncedAt }, { t: 0, last: null });
  assert.match(out.syncError, /InternalServerException/);
});

(async () => {
  let failed = 0;
  for (const [name, fn] of checks) {
    try { await fn(); } catch (err) { failed++; console.error(`✗ ${name}\n  ${err.stack || err}`); }
  }
  console.log(failed ? `ace-tools: ${failed} failed` : `ace-tools: all ${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
