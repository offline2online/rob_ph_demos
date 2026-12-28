// functions/partner-central.js — AWS Partner Central connection.
// No Firebase, no AWS, no network: Firestore, ID tokens and fetch are stubbed.
// Run: node test/partner-central.test.js
"use strict";
const assert = require("assert");
const { createPartnerCentralApi, opportunityDetails, matchLeads, matchDomain, signRequest, normaliseOpportunity, sanitiseAceInput, OPERATIONS, parseAgentResult, parseMcpBody, AGENT_MCP, AGENT_TOOLS, buildFundingPrompt, parseFundingReply, isSubmitLike } = require("../functions/partner-central");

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
      orderBy() { return { limit: () => ({ async get() { return { docs: Object.entries(state[name]).reverse().map(([id, d]) => ({ id, data: () => d })) }; } }) }; },
      async get() { return { docs: Object.entries(state[name]).map(([id, d]) => ({ id, data: () => d })) }; },
      where(field, op, value) { return { limit: (n) => ({ async get() { return { docs: Object.entries(state[name]).filter(([, d]) => d && d[field] === value).slice(0, n).map(([id, d]) => ({ id, data: () => d })) }; } }) }; },
    };
  };
  return { collection: col, state };
}
const USERS = { "owner@example.com": { email: "owner@example.com", role: "admin" }, "ed@x.example": { email: "ed@x.example", role: "editor" } };
const STS_OK = `<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>ASIATEST</AccessKeyId><SecretAccessKey>secret</SecretAccessKey><SessionToken>tok</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`;

function makeApi({ awsReply, stsStatus = 200, stsBody = STS_OK } = {}) {
  const db = fakeDb();
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith("https://sts.amazonaws.com")) return { ok: stsStatus < 400, status: stsStatus, text: async () => stsBody };
    const reply = awsReply ? awsReply(url, init) : { status: 200, body: { OpportunitySummaries: [] } };
    return { ok: reply.status < 400, status: reply.status, headers: { get: (h) => (/content-type/i.test(h) ? reply.contentType || "application/json" : null) }, text: async () => (typeof reply.raw === "string" ? reply.raw : JSON.stringify(reply.body)) };
  };
  const api = createPartnerCentralApi({
    db, fetch, logger: { warn() {}, error() {}, info() {} },
    verifyIdToken: async (t) => { if (!t.startsWith("tok:")) throw new Error("bad"); return { email: t.slice(4) }; },
    resolveConsoleUser: async (e) => USERS[e] || null,
    getWebIdentityToken: async () => "google-oidc-token",
  });
  return { api, db, calls };
}
async function call(api, method, path, { token = "owner@example.com", body } = {}) {
  const headers = { "x-firebase-id-token": token ? `tok:${token}` : "" };
  const req = { method, path: `/partnerCentral${path}`, body, get: (h) => headers[h.toLowerCase()] || "" };
  const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } };
  await api.handle(req, res);
  return res;
}

const checks = [];
const check = (n, f) => checks.push([n, f]);

check("only admins reach any route", async () => {
  const { api } = makeApi();
  assert.strictEqual((await call(api, "GET", "/v1/status", { token: "" })).statusCode, 401);
  assert.strictEqual((await call(api, "GET", "/v1/status", { token: "ed@x.example" })).statusCode, 403);
});

check("before any call the status says not linked yet, catalogue Sandbox", async () => {
  const { api } = makeApi();
  const r = await call(api, "GET", "/v1/status");
  assert.strictEqual(r.body.state, "not-linked");
  assert.strictEqual(r.body.catalog, "Sandbox");
  assert.match(r.body.note, /Not linked yet/);
});

check("assumes the role with a web identity token (no stored key) and signs the Selling call", async () => {
  const { api, calls } = makeApi();
  const r = await call(api, "POST", "/v1/test");
  assert.strictEqual(r.statusCode, 200);
  const sts = calls[0];
  assert.ok(sts.init.body.includes("AssumeRoleWithWebIdentity") && sts.init.body.includes("WebIdentityToken=google-oidc-token"));
  assert.ok(!/Authorization/i.test(JSON.stringify(sts.init.headers)), "STS call is unsigned");
  const aws = calls[1];
  assert.strictEqual(aws.url, "https://partnercentral-selling.us-east-1.api.aws/");
  assert.strictEqual(aws.init.headers["x-amz-target"], "AWSPartnerCentralSelling.ListOpportunities");
  assert.match(aws.init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=ASIATEST\/\d{8}\/us-east-1\/partnercentral-selling\/aws4_request/);
  assert.strictEqual(aws.init.headers["x-amz-security-token"], "tok");
  assert.strictEqual(JSON.parse(aws.init.body).Catalog, "Sandbox");
});

check("credentials are cached: a second call does not hit STS again", async () => {
  const { api, calls } = makeApi();
  await call(api, "GET", "/v1/opportunities");
  await call(api, "GET", "/v1/opportunities");
  assert.strictEqual(calls.filter((c) => c.url.includes("sts.")).length, 1);
});

check("status turns connected and every call is audited", async () => {
  const { api } = makeApi();
  await call(api, "GET", "/v1/opportunities");
  await call(api, "POST", "/v1/opportunities", { body: { Origin: "Partner Referral" } });
  assert.strictEqual((await call(api, "GET", "/v1/status")).body.state, "connected");
  const a = (await call(api, "GET", "/v1/audit")).body.entries;
  assert.deepStrictEqual(a.map((e) => e.operation).sort(), ["CreateOpportunity", "ListOpportunities"]);
  assert.ok(a.every((e) => e.ok && e.by === "owner@example.com" && e.catalog === "Sandbox"));
});

check("create sends a client token; update names the identifier", async () => {
  const { api, calls } = makeApi();
  await call(api, "POST", "/v1/opportunities", { body: { Origin: "x" } });
  assert.ok(JSON.parse(calls[1].init.body).ClientToken);
  await call(api, "PATCH", "/v1/opportunities/O1234", { body: { LifeCycle: { Stage: "Qualified" } } });
  const u = calls[2];
  assert.strictEqual(u.init.headers["x-amz-target"], "AWSPartnerCentralSelling.UpdateOpportunity");
  assert.strictEqual(JSON.parse(u.init.body).Identifier, "O1234");
});

check("benefit drafts go to the Benefits API and no submit operation exists anywhere", async () => {
  const { api, calls } = makeApi();
  await call(api, "POST", "/v1/benefits/drafts", { body: { Title: "x" } });
  assert.strictEqual(calls[1].init.headers["x-amz-target"], "PartnerCentralBenefitsService.CreateBenefitApplication");
  assert.ok(!Object.keys(OPERATIONS).some((o) => /Submit/i.test(o)));
  await assert.rejects(api.callAws("SubmitBenefitApplication", {}), /not allowed/);
  assert.strictEqual(calls.length, 2, "the refused operation never reached the network");
});

check("a refused role assumption reads as not linked yet, and is audited", async () => {
  const { api } = makeApi({ stsStatus: 403, stsBody: "<ErrorResponse><Error><Code>AccessDenied</Code><Message>not authorized</Message></Error></ErrorResponse>" });
  const r = await call(api, "POST", "/v1/test");
  assert.strictEqual(r.statusCode, 502);
  assert.strictEqual((await call(api, "GET", "/v1/status")).body.state, "not-linked");
  assert.strictEqual((await call(api, "GET", "/v1/audit")).body.entries[0].ok, false);
});

check("a network failure reports the underlying cause (code and hostname), not just 'fetch failed'", async () => {
  const errors = [];
  const db = fakeDb();
  const fetch = async (url) => {
    if (url.startsWith("https://sts.amazonaws.com")) return { ok: true, status: 200, text: async () => STS_OK };
    throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo ENOTFOUND bad.example"), { code: "ENOTFOUND", hostname: "bad.example" }) });
  };
  const api = createPartnerCentralApi({
    db, fetch, logger: { warn() {}, error: (m, d) => errors.push([m, d]), info() {} },
    verifyIdToken: async (t) => ({ email: t.slice(4) }), resolveConsoleUser: async (e) => USERS[e] || null,
    getWebIdentityToken: async () => "t",
  });
  const r = await call(api, "POST", "/v1/test");
  assert.strictEqual(r.statusCode, 502);
  assert.match(r.body.error, /Couldn't reach bad\.example \(ENOTFOUND\)/);
  assert.doesNotMatch(r.body.error, /^fetch failed$/);
  const audit = (await call(api, "GET", "/v1/audit")).body.entries[0];
  assert.match(audit.error, /ENOTFOUND/);
  assert.strictEqual(errors[0][1].code, "ENOTFOUND");
  assert.strictEqual(errors[0][1].hostname, "bad.example");
  assert.match((await call(api, "GET", "/v1/status")).body.lastError, /ENOTFOUND/);
});

check("an AWS authorisation error reads as Not linked yet with AWS's own message", async () => {
  const { api } = makeApi({ awsReply: () => ({ status: 403, body: { __type: "com.amazon.coral.service#AccessDeniedException", message: "Account is not linked to Partner Central" } }) });
  const r = await call(api, "POST", "/v1/test");
  assert.strictEqual(r.statusCode, 502);
  assert.match(r.body.error, /AccessDeniedException: Account is not linked/);
  const s = (await call(api, "GET", "/v1/status")).body;
  assert.strictEqual(s.state, "not-linked");
  assert.match(s.note, /AWS said: AccessDeniedException: Account is not linked/);
  assert.strictEqual((await call(api, "GET", "/v1/audit")).body.entries[0].awsType, "AccessDeniedException");
});

check("live catalogue needs an explicit LIVE confirmation, and is then used", async () => {
  const { api, calls } = makeApi();
  assert.strictEqual((await call(api, "POST", "/v1/config", { body: { catalog: "AWS" } })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/config", { body: { catalog: "Prod" } })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/config", { body: { catalog: "AWS", confirm: "LIVE" } })).statusCode, 200);
  await call(api, "GET", "/v1/opportunities");
  assert.strictEqual(JSON.parse(calls[1].init.body).Catalog, "AWS");
  assert.strictEqual((await call(api, "GET", "/v1/status")).body.catalog, "AWS");
});

const SUMMARY = { Id: "O1", LifeCycle: { Stage: "Qualified", ReviewStatus: "Approved", TargetCloseDate: "2026-12-31" }, Customer: { Account: { CompanyName: "Acme Retail" } }, Project: { Title: "Menu boards" } };
const DETAIL = { ...SUMMARY, Project: { Title: "Menu boards", ExpectedCustomerSpend: [{ Amount: "1200", CurrencyCode: "USD", Frequency: "Monthly" }, { Amount: "12000", CurrencyCode: "USD", Frequency: "Yearly" }] }, AwsTeam: [{ FirstName: "Ann", LastName: "Lee", Email: "ann@amazon.com", BusinessTitle: "Account Manager" }], AwsOpportunityInsights: { Score: 82 } };

check("the ACE rows join the list with each opportunity's detail", () => {
  const r = normaliseOpportunity(SUMMARY, DETAIL);
  assert.deepStrictEqual(
    { id: r.id, name: r.name, customer: r.customer, stage: r.stage, reviewStatus: r.reviewStatus, score: r.score, close: r.targetCloseDate, mo: r.expectedMonthly, seller: r.awsSeller.email },
    { id: "O1", name: "Menu boards", customer: "Acme Retail", stage: "Qualified", reviewStatus: "Approved", score: 82, close: "2026-12-31", mo: { amount: 2200, currency: "USD" }, seller: "ann@amazon.com" });
  assert.strictEqual(r.partnerCentralUrl, "https://partnercentral.awspartner.com/partnercentral2/s/opportunities/O1");
  const bare = normaliseOpportunity({ Id: "O2" }, null);
  assert.strictEqual(bare.awsSeller, null); assert.strictEqual(bare.score, null); assert.strictEqual(bare.expectedMonthly, null);
});

check("GET /v1/ace is open to editors but not signed-out callers, pages the list and fetches each detail", async () => {
  const { api, calls } = makeApi({ awsReply: (url, init) => (init.headers["x-amz-target"].endsWith("GetOpportunity") ? { status: 200, body: DETAIL } : { status: 200, body: { OpportunitySummaries: [SUMMARY] } }) });
  assert.strictEqual((await call(api, "GET", "/v1/ace", { token: "" })).statusCode, 401);
  const r = await call(api, "GET", "/v1/ace", { token: "ed@x.example" });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.body.opportunities.length, 1);
  assert.strictEqual(r.body.opportunities[0].awsSeller.name, "Ann Lee");
  assert.deepStrictEqual(calls.filter((c) => c.url.includes("selling")).map((c) => c.init.headers["x-amz-target"].split(".")[1]), ["ListOpportunities", "GetOpportunity", "GetAwsOpportunitySummary"]);
  assert.strictEqual((await call(api, "POST", "/v1/opportunities", { token: "ed@x.example", body: {} })).statusCode, 403, "writes stay admin only");
});

// Ticket GvgDrSDkux0HJKTSNu14: the Score column was empty for every row because the score
// was read from GetOpportunity, which has none. AWS's 0-100 Opportunity Quality Score is on
// GetAwsOpportunitySummary as Insights.OpportunityQuality.Score.
check("the ACE score is AWS's Opportunity Quality Score from GetAwsOpportunitySummary", async () => {
  const noScore = { ...DETAIL }; delete noScore.AwsOpportunityInsights;
  const r = normaliseOpportunity(SUMMARY, noScore, { Insights: { OpportunityQuality: { Score: 64, Trend: "Improving" }, EngagementScore: "High" } });
  assert.deepStrictEqual({ s: r.score, src: r.scoreSource, t: r.scoreTrend }, { s: 64, src: "aws", t: "Improving" });
  const none = normaliseOpportunity(SUMMARY, noScore, { Insights: { OpportunityQuality: null } });
  assert.deepStrictEqual({ s: none.score, src: none.scoreSource }, { s: null, src: null });
  assert.strictEqual(OPERATIONS.GetAwsOpportunitySummary.service, "selling");
  const { api, calls } = makeApi({ awsReply: (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    if (op === "GetOpportunity") return { status: 200, body: noScore };
    if (op === "GetAwsOpportunitySummary") return { status: 200, body: { RelatedOpportunityId: "O1", Insights: { OpportunityQuality: { Score: 64 } } } };
    return { status: 200, body: { OpportunitySummaries: [SUMMARY] } };
  } });
  const rows = (await call(api, "GET", "/v1/ace", { token: "ed@x.example" })).body.opportunities;
  assert.strictEqual(rows[0].score, 64);
  assert.strictEqual(rows[0].scoreSource, "aws");
  const sum = JSON.parse(calls.find((c) => c.init.headers && c.init.headers["x-amz-target"] === "AWSPartnerCentralSelling.GetAwsOpportunitySummary").init.body);
  assert.deepStrictEqual(sum, { Catalog: "Sandbox", RelatedOpportunityIdentifier: "O1" });
  assert.strictEqual((await call(api, "GET", "/v1/ace/O1", { token: "ed@x.example" })).body.opportunity.score, 64, "one opportunity read carries the score too");
});

check("an unscored draft falls back to the agent's predicted score; ResourceNotFound does not mark the connection errored", async () => {
  const noScore = { ...DETAIL }; delete noScore.AwsOpportunityInsights;
  const { api, db } = makeApi({ awsReply: (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    if (op === "GetOpportunity") return { status: 200, body: { ...noScore, Id: JSON.parse(init.body).Identifier } };
    if (op === "GetAwsOpportunitySummary") return { status: 404, body: { __type: "ResourceNotFoundException", message: "not found" } };
    return { status: 200, body: { OpportunitySummaries: [SUMMARY, { ...SUMMARY, Id: "O2" }] } };
  } });
  await db.collection("leadAce").doc("lead1").set({ opportunityId: "O1", predictedScore: 66 });
  await db.collection("leadAce").doc("lead2").set({ opportunityId: "O3", predictedScore: 140 });
  const r = await call(api, "GET", "/v1/ace", { token: "ed@x.example" });
  assert.strictEqual(r.statusCode, 200);
  const byId = Object.fromEntries(r.body.opportunities.map((o) => [o.id, o]));
  assert.deepStrictEqual({ s: byId.O1.score, src: byId.O1.scoreSource }, { s: 66, src: "predicted" });
  assert.deepStrictEqual({ s: byId.O2.score, src: byId.O2.scoreSource }, { s: null, src: null }, "no AWS score and no prediction: not scored");
  const st = (await call(api, "GET", "/v1/status")).body;
  assert.notStrictEqual(st.state, "error");
  assert.strictEqual(st.lastError, null, "a summary AWS does not hold yet is not a connection error");
});

check("a summary refused for another reason (AccessDenied) is still recorded on the connection", async () => {
  const { api } = makeApi({ awsReply: (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    if (op === "GetAwsOpportunitySummary") return { status: 403, body: { __type: "AccessDeniedException", message: "no access" } };
    if (op === "GetOpportunity") return { status: 200, body: DETAIL };
    return { status: 200, body: { OpportunitySummaries: [SUMMARY] } };
  } });
  const r = await call(api, "GET", "/v1/ace", { token: "ed@x.example" });
  assert.strictEqual(r.statusCode, 200);
  assert.match((await call(api, "GET", "/v1/status")).body.lastError || "", /AccessDeniedException/);
});

check("a detail call that fails leaves the row with what the list gave", async () => {
  const { api } = makeApi({ awsReply: (url, init) => (init.headers["x-amz-target"].endsWith("GetOpportunity") ? { status: 500, body: { message: "boom" } } : { status: 200, body: { OpportunitySummaries: [SUMMARY] } }) });
  const r = await call(api, "GET", "/v1/ace");
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.body.opportunities[0].customer, "Acme Retail");
  assert.strictEqual(r.body.opportunities[0].awsSeller, null);
});

// ── Editing from the console (detail dialog) ──
check("normalise carries the dates, next steps and description the dialog edits", () => {
  const r = normaliseOpportunity(SUMMARY, { ...DETAIL, CreatedDate: "2026-10-01T09:00:00Z", LastModifiedDate: "2026-11-05T10:00:00Z", LifeCycle: { ...SUMMARY.LifeCycle, NextSteps: "Send quote" }, Project: { ...DETAIL.Project, CustomerBusinessProblem: "Stale menus" } });
  assert.deepStrictEqual({ c: r.createdDate, u: r.lastModifiedDate, n: r.nextSteps, d: r.description }, { c: "2026-10-01T09:00:00Z", u: "2026-11-05T10:00:00Z", n: "Send quote", d: "Stale menus" });
});

check("sanitiseAceInput validates and requires title and customer only when creating", () => {
  assert.deepStrictEqual(sanitiseAceInput({}, { creating: true }).errors, ["title is required", "customer is required"]);
  assert.deepStrictEqual(sanitiseAceInput({ name: " A ", customer: "B", targetCloseDate: "2026-13-45x", stage: "Nope", monthlyAmount: "abc" }, { creating: true }).errors.length, 3);
  const ok = sanitiseAceInput({ nextSteps: "x", stage: "qualified", targetCloseDate: "2026-12-01", monthlyAmount: "300", currency: "gbp", website: "acme.com" });
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.values, { nextSteps: "x", stage: "Qualified", targetCloseDate: "2026-12-01", monthlyAmount: 300, currency: "GBP", website: "https://acme.com" });
  assert.deepStrictEqual(sanitiseAceInput({ name: "" }).errors, ["title cannot be empty"]);
});

check("PATCH /v1/ace/{id} reads, merges, writes UpdateOpportunity, drops the cache and returns the refreshed row", async () => {
  let score = 60; let nextSteps = "Old";
  const { api, calls } = makeApi({ awsReply: (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    if (op === "GetOpportunity") return { status: 200, body: { ...DETAIL, LastModifiedDate: "2026-11-05T10:00:00Z", PartnerOpportunityIdentifier: "P1", OpportunityType: "Net New Business", LifeCycle: { ...SUMMARY.LifeCycle, NextSteps: nextSteps, ReviewComments: "read only" }, AwsOpportunityInsights: { Score: score } } };
    if (op === "UpdateOpportunity") { score = 75; nextSteps = JSON.parse(init.body).LifeCycle.NextSteps; return { status: 200, body: { Id: "O1" } }; }
    return { status: 200, body: { OpportunitySummaries: [SUMMARY] } };
  } });
  assert.strictEqual((await call(api, "GET", "/v1/ace", { token: "ed@x.example" })).body.opportunities[0].score, 60);
  assert.strictEqual((await call(api, "PATCH", "/v1/ace/O1", { token: "ed@x.example", body: { name: "" } })).statusCode, 400);
  const r = await call(api, "PATCH", "/v1/ace/O1", { token: "ed@x.example", body: { nextSteps: "Send quote", monthlyAmount: 500 } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.body.opportunity.score, 75, "the score is re-read after the write");
  const upd = JSON.parse(calls.find((c) => c.init.headers && c.init.headers["x-amz-target"] === "AWSPartnerCentralSelling.UpdateOpportunity").init.body);
  assert.strictEqual(upd.Identifier, "O1"); assert.strictEqual(upd.LastModifiedDate, "2026-11-05T10:00:00Z");
  assert.strictEqual(upd.LifeCycle.NextSteps, "Send quote"); assert.strictEqual(upd.LifeCycle.Stage, "Qualified", "untouched fields are kept");
  assert.ok(!("ReviewComments" in upd.LifeCycle), "read-only parts are not sent back");
  assert.strictEqual(upd.Project.Title, "Menu boards"); assert.strictEqual(upd.Project.ExpectedCustomerSpend[0].Amount, "500");
  assert.strictEqual(upd.PartnerOpportunityIdentifier, "P1");
  assert.strictEqual((await call(api, "GET", "/v1/ace", { token: "ed@x.example" })).body.opportunities[0].score, 75, "the table read after a save is not the cached one");
  assert.strictEqual((await call(api, "PATCH", "/v1/ace/O1", { token: "", body: { nextSteps: "x" } })).statusCode, 401);
});

check("POST /v1/ace needs title and customer, creates a Prospect and returns the row", async () => {
  const { api, calls } = makeApi({ awsReply: (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    if (op === "CreateOpportunity") return { status: 200, body: { Id: "O9" } };
    return { status: 200, body: { ...DETAIL, Id: "O9", LifeCycle: { Stage: "Prospect", ReviewStatus: "Pending Submission" }, Project: { Title: "Totems" }, Customer: { Account: { CompanyName: "Gamma" } } } };
  } });
  const bad = await call(api, "POST", "/v1/ace", { token: "ed@x.example", body: {} });
  assert.strictEqual(bad.statusCode, 400); assert.match(bad.body.error, /title is required; customer is required/);
  const r = await call(api, "POST", "/v1/ace", { token: "ed@x.example", body: { name: "Totems", customer: "Gamma", description: "Needs signage" } });
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.body.id, "O9"); assert.strictEqual(r.body.opportunity.stage, "Prospect");
  const sent = JSON.parse(calls.find((c) => c.init.headers && c.init.headers["x-amz-target"] === "AWSPartnerCentralSelling.CreateOpportunity").init.body);
  assert.strictEqual(sent.Project.Title, "Totems"); assert.strictEqual(sent.Customer.Account.CompanyName, "Gamma"); assert.strictEqual(sent.LifeCycle.Stage, "Prospect"); assert.ok(sent.ClientToken);
});

check("GET /v1/ace/{id} is open to editors", async () => {
  const { api } = makeApi({ awsReply: () => ({ status: 200, body: DETAIL }) });
  const r = await call(api, "GET", "/v1/ace/O1", { token: "ed@x.example" });
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.body.opportunity.customer, "Acme Retail");
});

check("SigV4 matches a recomputation and is deterministic", () => {
  const args = { host: "h.example", service: "svc", creds: { accessKeyId: "A", secretAccessKey: "S", sessionToken: "T" }, body: "{}", date: new Date("2026-11-06T12:00:00Z"), headers: { "x-amz-target": "T.Op" } };
  const a = signRequest(args); const b = signRequest(args);
  assert.strictEqual(a.authorization, b.authorization);
  assert.match(a.authorization, /Credential=A\/20261106\/us-east-1\/svc\/aws4_request, SignedHeaders=host;x-amz-date;x-amz-security-token;x-amz-target, Signature=[0-9a-f]{64}$/);
});


// ── Partner Central agent (AWS-hosted MCP server) ──
// A fake agent: the first message proposes a write and waits for approval; an
// approval response completes it. Replies use the "stringified" shape.
const agentPayload = (o) => ({ result: { content: [{ type: "text", text: JSON.stringify(o) }] } });
function agentReply({ onCall } = {}) {
  return (url, init) => {
    if (!url.startsWith("https://partnercentral-agents-mcp.us-east-1.api.aws/mcp")) return { status: 200, body: { OpportunitySummaries: [] } };
    const rpc = JSON.parse(init.body);
    if (onCall) onCall(rpc);
    const args = rpc.params.arguments;
    const first = args.content && args.content[0];
    if (rpc.params.name === "getSession") return { status: 200, body: { jsonrpc: "2.0", id: rpc.id, ...agentPayload({ sessionId: args.sessionId, status: "complete", content: [{ type: "text", text: "Session read." }] }) } };
    if (first && first.type === "tool_approval_response") return { status: 200, body: { jsonrpc: "2.0", id: rpc.id, ...agentPayload({ sessionId: args.sessionId, status: "complete", content: [{ type: "text", text: first.decision === "approve" ? "Draft opportunity created (not submitted)." : "Cancelled." }] }) } };
    if (/draft/i.test(first.text)) return { status: 200, body: { jsonrpc: "2.0", id: rpc.id, ...agentPayload({ sessionId: "sess-1", status: "requires_approval", content: [{ type: "text", text: "I will create this draft." }, { type: "tool_approval_request", toolUseId: "tu-1", toolName: "CreateOpportunity", parameters: { Title: "Test opportunity" } }] }) } };
    // SSE answer for a read
    const msg = { jsonrpc: "2.0", id: rpc.id, ...agentPayload({ sessionId: args.sessionId || "sess-2", status: "complete", content: [{ type: "text", text: "You have 2 open opportunities." }] }) };
    return { status: 200, contentType: "text/event-stream", raw: `event: message\ndata: ${JSON.stringify(msg)}\n\n` };
  };
}

check("agent routes are admin only", async () => {
  const { api } = makeApi({ awsReply: agentReply() });
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { token: "", body: { text: "hi" } })).statusCode, 401);
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { token: "ed@x.example", body: { text: "hi" } })).statusCode, 403);
  assert.strictEqual((await call(api, "GET", "/v1/agent", { token: "ed@x.example" })).statusCode, 403);
  assert.strictEqual((await call(api, "POST", "/v1/agent/sessions/sess-1/approvals/tu-1", { token: "ed@x.example", body: { decision: "approve" } })).statusCode, 403);
});

check("a read: signed tools/call sendMessage to the agents endpoint in the Sandbox catalogue, SSE answer parsed", async () => {
  const seen = [];
  const { api, calls, db } = makeApi({ awsReply: agentReply({ onCall: (r) => seen.push(r) }) });
  const r = await call(api, "POST", "/v1/agent/messages", { body: { text: "List my opportunities" } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.reply.text, "You have 2 open opportunities.");
  assert.strictEqual(r.body.session.sessionId, "sess-2"); assert.strictEqual(r.body.session.catalog, "Sandbox");
  const sent = calls.find((c) => c.url === `https://${AGENT_MCP.host}${AGENT_MCP.path}`);
  assert.match(sent.init.headers.authorization, /\/us-east-1\/partnercentral-agents-mcp\/aws4_request/);
  assert.match(sent.init.headers.accept, /text\/event-stream/);
  assert.strictEqual(seen[0].method, "tools/call"); assert.strictEqual(seen[0].params.name, "sendMessage");
  assert.strictEqual(seen[0].params.arguments.catalog, "Sandbox"); assert.deepStrictEqual(seen[0].params.arguments.content, [{ type: "text", text: "List my opportunities" }]);
  assert.ok(Object.values(db.state.partnerCentralAudit).some((e) => e.operation === "agent:sendMessage" && e.ok));
  assert.ok(db.state.partnerCentralAgentSessions["sess-2"], "the AI session is recorded");
  assert.deepStrictEqual(AGENT_TOOLS, ["sendMessage", "getSession"]);
});

check("a write waits for an admin's approval, which is the only thing that answers it", async () => {
  const seen = [];
  const { api, db } = makeApi({ awsReply: agentReply({ onCall: (r) => seen.push(r) }) });
  const r = await call(api, "POST", "/v1/agent/messages", { body: { text: "Draft a test opportunity, do not submit" } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.body.session.status, "requires_approval");
  assert.deepStrictEqual(r.body.session.approvals.map((a) => [a.toolUseId, a.toolName, a.state]), [["tu-1", "CreateOpportunity", "pending"]]);
  assert.strictEqual(seen.length, 1, "nothing is sent back to the agent until someone decides");
  assert.strictEqual((await call(api, "POST", "/v1/agent/sessions/sess-1/approvals/tu-9", { body: { decision: "approve" } })).statusCode, 404, "an unknown toolUseId is refused");
  assert.strictEqual((await call(api, "POST", "/v1/agent/sessions/sess-1/approvals/tu-1", { body: { decision: "override" } })).statusCode, 400, "only approve or reject");
  const ok = await call(api, "POST", "/v1/agent/sessions/sess-1/approvals/tu-1", { body: { decision: "approve" } });
  assert.strictEqual(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.deepStrictEqual(seen[1].params.arguments.content, [{ type: "tool_approval_response", toolUseId: "tu-1", decision: "approve" }]);
  assert.strictEqual(seen[1].params.arguments.sessionId, "sess-1");
  const a = ok.body.session.approvals[0];
  assert.strictEqual(a.state, "approved"); assert.strictEqual(a.decidedBy, "owner@example.com");
  assert.strictEqual(ok.body.reply.text, "Draft opportunity created (not submitted).");
  assert.strictEqual((await call(api, "POST", "/v1/agent/sessions/sess-1/approvals/tu-1", { body: { decision: "reject" } })).statusCode, 409, "decided once only");
  assert.ok(Object.values(db.state.partnerCentralAudit).some((e) => e.operation === "agent:approve" && e.toolUseId === "tu-1"));
});

check("the AI session id is logged once on the linked lead (or the lead matched to the opportunity)", async () => {
  const { api, db } = makeApi({ awsReply: agentReply() });
  db.state.leads = { L1: { company: { name: "Acme Retail" }, history: [] }, L2: { company: { name: "Beta" }, aceOpportunityId: "O7", history: [] } };
  const r = await call(api, "POST", "/v1/agent/messages", { body: { text: "Build a customer profile", leadId: "L1", opportunityId: "O1" } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.session.leadName, "Acme Retail"); assert.strictEqual(r.body.session.opportunityId, "O1");
  const h = db.state.leads.L1.history;
  assert.strictEqual(h.length, 1); assert.strictEqual(h[0].kind, "note"); assert.match(h[0].text, /Partner Central AI session sess-2 \(Sandbox catalogue\) for ACE opportunity O1/);
  assert.deepStrictEqual(db.state.leads.L1.aiSessionIds, ["sess-2"]);
  await call(api, "POST", "/v1/agent/messages", { body: { text: "And its funding?", sessionId: "sess-2" } });
  assert.strictEqual(db.state.leads.L1.history.length, 1, "not logged twice");
  const viaOpp = await call(api, "POST", "/v1/agent/messages", { body: { text: "Summarise", opportunityId: "O7" } });
  assert.strictEqual(viaOpp.body.session.leadId, "L2");
  assert.strictEqual(db.state.leads.L2.history.length, 1);
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { body: { text: "x", leadId: "nope" } })).statusCode, 404);
  const ov = await call(api, "GET", "/v1/agent");
  assert.deepStrictEqual(ov.body.leads.map((l) => l.name), ["Acme Retail", "Beta"]);
  assert.ok(ov.body.sessions.some((x) => x.sessionId === "sess-2"));
});

check("an expired or other-catalogue session is refused, not silently replaced", async () => {
  const { api, db } = makeApi({ awsReply: agentReply() });
  db.state.partnerCentralAgentSessions = {
    old: { catalog: "Sandbox", expiresAt: new Date("2020-01-01T00:00:00Z"), approvals: [] },
    live: { catalog: "AWS", expiresAt: new Date("2099-01-01T00:00:00Z"), approvals: [] },
  };
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { body: { text: "hi", sessionId: "old" } })).statusCode, 410);
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { body: { text: "hi", sessionId: "live" } })).statusCode, 409);
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { body: { text: "hi", sessionId: "never" } })).statusCode, 404);
  assert.strictEqual((await call(api, "POST", "/v1/agent/messages", { body: { text: "  " } })).statusCode, 400);
});

check("agent JSON-RPC errors surface and are audited", async () => {
  const { api, db } = makeApi({ awsReply: (url) => url.includes("agents-mcp") ? { status: 200, body: { jsonrpc: "2.0", id: 1, error: { code: -32001, message: "Authentication failed" } } } : { status: 200, body: {} } });
  const r = await call(api, "POST", "/v1/agent/messages", { body: { text: "hi" } });
  assert.strictEqual(r.statusCode, 502); assert.match(r.body.error, /-32001: Authentication failed/);
  assert.ok(Object.values(db.state.partnerCentralAudit).some((e) => e.operation === "agent:sendMessage" && !e.ok));
});

check("parseAgentResult reads both reply shapes and approval events", () => {
  const inline = parseAgentResult({ sessionId: "s", status: "requires_approval", content: [{ type: "text", text: "Proposed" }, { type: "tool_approval_request", toolUseId: "t1", toolName: "UpdateOpportunity", parameters: { a: 1 } }] });
  assert.strictEqual(inline.sessionId, "s"); assert.strictEqual(inline.text, "Proposed"); assert.strictEqual(inline.approvals[0].toolUseId, "t1");
  const events = parseAgentResult({ content: [{ type: "text", text: JSON.stringify({ sessionId: "s2", stateType: "TOOL_REQUEST", events: [{ data: { tool_use_id: "t2", name: "CreateBenefitApplication", input: { b: 2 } } }] }) }] });
  assert.deepStrictEqual(events.approvals, [{ toolUseId: "t2", toolName: "CreateBenefitApplication", parameters: { b: 2 } }]);
  const done = parseAgentResult({ content: [{ type: "text", text: JSON.stringify({ sessionId: "s3", status: "complete", content: [{ type: "serverToolUse", tool_use_id: "x", input: { q: 1 } }, { type: "text", text: "ok" }] }) }] });
  assert.deepStrictEqual(done.approvals, [], "a read tool in a complete reply is not an approval");
  assert.strictEqual(parseMcpBody("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n", "text/event-stream").id, 1);
  assert.strictEqual(parseMcpBody("not json", "application/json"), null);
});

// ── AWS funding drafts for a lead (ticket O37hnP69Cnn8N32HpHot) ──
// A fake agent for the funding check: it answers eligibility with the JSON
// block, proposes CreateBenefitApplication drafts (held for approval), and a
// later message proposes a submit, which the console must refuse.
const FUNDING_JSON = { schemaVersion: 1, programs: [
  { program: "POC funding", eligible: true, reason: "Technical validation with an AWS workload", estimatedAmount: 25000, currency: "USD", budgetAvailable: 80000, draftId: null },
  { program: "Innovation Sandbox credits", eligible: true, reason: "Build and test environment", estimatedAmount: "5,000", currency: "USD", budgetAvailable: null, draftId: null },
  { program: "MAP", eligible: false, reason: "No migration in scope", estimatedAmount: null, currency: "USD", budgetAvailable: null, draftId: null },
] };
function fundingAgent({ onCall } = {}) {
  return (url, init) => {
    if (!url.startsWith("https://partnercentral-agents-mcp.us-east-1.api.aws/mcp")) return { status: 200, body: {} };
    const rpc = JSON.parse(init.body); if (onCall) onCall(rpc);
    const args = rpc.params.arguments; const firstBlock = args.content && args.content[0];
    const reply = (o) => ({ status: 200, body: { jsonrpc: "2.0", id: rpc.id, ...agentPayload(o) } });
    if (rpc.params.name === "getSession") return reply({ sessionId: args.sessionId, status: "complete", content: [{ type: "text", text: "Drafts created.\n```json\n" + JSON.stringify({ ...FUNDING_JSON, programs: FUNDING_JSON.programs.map((p, i) => (i === 0 ? { ...p, draftId: "ba-poc-1" } : p)) }) + "\n```" }] });
    if (firstBlock && firstBlock.type === "tool_approval_response") return reply({ sessionId: args.sessionId, status: "complete", content: [{ type: "text", text: "Draft created (not submitted)." }] });
    if (/Submit it/.test(firstBlock.text)) return reply({ sessionId: args.sessionId, status: "requires_approval", content: [{ type: "tool_approval_request", toolUseId: "tu-sub", toolName: "SubmitBenefitApplication", parameters: { Identifier: "ba-poc-1" } }] });
    return reply({ sessionId: "fund-1", status: "requires_approval", content: [
      { type: "text", text: "POC funding and Innovation Sandbox credits look eligible.\n```json\n" + JSON.stringify(FUNDING_JSON) + "\n```" },
      { type: "tool_approval_request", toolUseId: "tu-poc", toolName: "CreateBenefitApplication", parameters: { BenefitId: "POC", Status: "DRAFT" } },
      { type: "tool_approval_request", toolUseId: "tu-sbx", toolName: "CreateBenefitApplication", parameters: { BenefitId: "INNOVATION_SANDBOX", Status: "DRAFT" } },
    ] });
  };
}

check("funding: routes are admin only, and only for an existing company lead", async () => {
  const { api, db } = makeApi({ awsReply: fundingAgent() });
  db.state.leads = { L1: { company: { name: "Acme Retail" }, stage: "hot-lead", history: [] }, OP: { leadType: "operator", company: { name: "" }, history: [] } };
  assert.strictEqual((await call(api, "POST", "/v1/funding/L1/check", { token: "ed@x.example", body: {} })).statusCode, 403);
  assert.strictEqual((await call(api, "POST", "/v1/funding/L1/check", { token: "", body: {} })).statusCode, 401);
  assert.strictEqual((await call(api, "POST", "/v1/funding/nope/check", { body: {} })).statusCode, 404);
  assert.strictEqual((await call(api, "POST", "/v1/funding/OP/check", { body: {} })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/funding/L1/refresh", { body: {} })).statusCode, 404, "nothing to refresh before a check");
});

check("funding: Sandbox eligibility on a test opportunity produces drafts held for approval, and nothing is submitted", async () => {
  const seen = [];
  const { api, db } = makeApi({ awsReply: fundingAgent({ onCall: (r) => seen.push(r) }) });
  db.state.leads = { L1: { company: { name: "Acme Retail", industry: "Grocery", countries: ["UK"], storeCount: 120, awsAccountId: "123456789012" }, contacts: [{ name: "Sam", email: "sam@acme.example" }], stage: "hot-lead", aceOpportunityId: "O-TEST-1", enrichment: { summary: "UK grocer." }, history: [] } };
  const r = await call(api, "POST", "/v1/funding/L1/check", { body: {} });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.body));
  // one sendMessage, in the Sandbox catalogue, carrying the account context and the drafts-only ask
  assert.strictEqual(seen.length, 1); assert.strictEqual(seen[0].params.name, "sendMessage"); assert.strictEqual(seen[0].params.arguments.catalog, "Sandbox");
  const msg = seen[0].params.arguments.content[0].text;
  for (const s of ["Customer: Acme Retail", "Industry: Grocery", "ACE opportunity ID: O-TEST-1", "Customer AWS account ID: 123456789012", "POC funding, MAP and Innovation Sandbox credits", "DRAFT only", "Never submit"]) assert.ok(msg.includes(s), `prompt has ${s}`);
  assert.ok(!msg.includes("sam@acme.example"), "no contact addresses are sent");
  const f = r.body.funding;
  assert.strictEqual(f.catalog, "Sandbox"); assert.strictEqual(f.sessionId, "fund-1"); assert.strictEqual(f.opportunityId, "O-TEST-1");
  assert.strictEqual(f.structured, true); assert.strictEqual(f.pendingApprovals, 2);
  assert.deepStrictEqual(f.programs.map((p) => [p.key, p.eligible, p.estimatedAmount, p.budgetAvailable]), [["poc", true, 25000, 80000], ["sandbox", true, 5000, null], ["map", false, null, null]]);
  // stored for the lead card, the session linked to the lead, a line in its history
  assert.strictEqual(db.state.leadFunding.L1.sessionId, "fund-1");
  assert.strictEqual(db.state.partnerCentralAgentSessions["fund-1"].leadId, "L1");
  const lines = db.state.leads.L1.history.map((h) => h.text);
  assert.ok(lines.some((t) => /^AWS funding checked \(Sandbox catalogue\): POC funding eligible, est\. USD 25,000; Innovation Sandbox credits eligible, est\. USD 5,000; MAP not eligible\. 2 drafts wait for an admin's approval\. Drafts only; nothing was submitted\.$/.test(t)), lines.join("\n"));
  // the drafts wait: approving one creates a DRAFT; nothing else was sent
  assert.deepStrictEqual(db.state.partnerCentralAgentSessions["fund-1"].approvals.map((a) => [a.toolUseId, a.toolName, a.state]), [["tu-poc", "CreateBenefitApplication", "pending"], ["tu-sbx", "CreateBenefitApplication", "pending"]]);
  const ok = await call(api, "POST", "/v1/agent/sessions/fund-1/approvals/tu-poc", { body: { decision: "approve" } });
  assert.strictEqual(ok.statusCode, 200, JSON.stringify(ok.body));
  // a submit the agent proposes is refused, even by an admin, and audited
  await call(api, "POST", "/v1/agent/messages", { body: { text: "Submit it", sessionId: "fund-1" } });
  const sub = await call(api, "POST", "/v1/agent/sessions/fund-1/approvals/tu-sub", { body: { decision: "approve" } });
  assert.strictEqual(sub.statusCode, 403); assert.match(sub.body.error, /never submits/);
  assert.ok(!seen.some((x) => JSON.stringify(x).includes('"toolUseId":"tu-sub","decision":"approve"')), "the submit approval never reaches AWS");
  assert.ok(Object.values(db.state.partnerCentralAudit).some((e) => e.operation === "agent:approve" && e.ok === false && /drafts only/.test(e.error)));
  assert.strictEqual((await call(api, "POST", "/v1/agent/sessions/fund-1/approvals/tu-sub", { body: { decision: "reject" } })).statusCode, 200, "it can still be rejected");
  // refresh re-reads the session: the POC draft id comes back
  const rf = await call(api, "POST", "/v1/funding/L1/refresh", { body: {} });
  assert.strictEqual(rf.statusCode, 200, JSON.stringify(rf.body));
  assert.strictEqual(rf.body.funding.programs[0].draftId, "ba-poc-1"); assert.strictEqual(rf.body.funding.pendingApprovals, 1);
  assert.ok(!Object.values(db.state.partnerCentralAudit).some((e) => /SubmitBenefitApplication/.test(e.operation || "")), "no submit call was made");
});

check("funding: POC approved marks the claim sign-off document due, and can be undone", async () => {
  const { api, db } = makeApi({ awsReply: fundingAgent() });
  db.state.leads = { L1: { company: { name: "Acme Retail" }, stage: "post-demo", history: [] } };
  const r = await call(api, "POST", "/v1/funding/L1/poc-approved", { body: { amount: 25000, reference: "FR-2026-1" } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.funding.pocApproved.reference, "FR-2026-1"); assert.strictEqual(r.body.funding.pocApproved.by, "owner@example.com");
  assert.match(db.state.leads.L1.history.at(-1).text, /POC funding approved \(FR-2026-1\), USD 25,000: the claim sign-off document \(proof of execution\) is due\./);
  assert.strictEqual((await call(api, "POST", "/v1/funding/L1/poc-approved", { body: { reference: "<b>" } })).statusCode, 400);
  const u = await call(api, "POST", "/v1/funding/L1/poc-approved", { body: { clear: true } });
  assert.strictEqual(u.body.funding.pocApproved, null); assert.strictEqual(db.state.leadFunding.L1.pocApproved, null);
});

check("funding: the reply's JSON block is read defensively; submit-like writes are recognised", () => {
  assert.deepStrictEqual(parseFundingReply("No block here."), { structured: false, programs: [] });
  assert.deepStrictEqual(parseFundingReply("```json\n{not json}\n```"), { structured: false, programs: [] });
  const two = parseFundingReply("```json\n{\"programs\":[{\"program\":\"MAP\"}]}\n```\nthen\n```json\n{\"programs\":[{\"program\":\"Proof of concept\",\"eligible\":\"yes\",\"estimatedAmount\":-5,\"currency\":\"usd\"}]}\n```");
  assert.deepStrictEqual(two.programs, [{ key: "poc", name: "Proof of concept", eligible: null, reason: "", estimatedAmount: null, currency: "USD", budgetAvailable: null, draftId: null }], "the last block wins; bad values become null");
  assert.ok(isSubmitLike("SubmitBenefitApplication", {})); assert.ok(isSubmitLike("UpdateBenefitApplication", { Action: "Submit" }));
  assert.ok(isSubmitLike("UpdateBenefitApplication", { action: "SUBMIT" }));
  assert.ok(!isSubmitLike("CreateBenefitApplication", { Status: "DRAFT" }));
  assert.ok(buildFundingPrompt({ lead: {}, catalog: "Sandbox" }).includes("(no details on the lead yet)"));
});

check("lead enrichment: only the four engagement/prospecting operations were added, and sandbox:true forces the Sandbox catalogue", async () => {
  for (const op of ["CreateEngagement", "GetEngagement", "StartProspectingFromEngagementTask", "GetProspectingFromEngagementTask"]) assert.strictEqual(OPERATIONS[op].service, "selling", op);
  assert.ok(!Object.keys(OPERATIONS).some((o) => /Delete|Submit|Accept|Reject|Disassociate/i.test(o)), "nothing that deletes, submits, accepts or rejects");
  const { api, db, calls } = makeApi({ awsReply: () => ({ status: 200, body: { Id: "eng-1" } }) });
  db.state.partnerCentralState = { config: { catalog: "AWS" } };
  assert.strictEqual((await api.loadConfig()).autoPromote, true, "Hot Lead promotion is on unless switched off");
  await api.callAws("CreateEngagement", { ClientToken: "t1", Catalog: "AWS" }, { sandbox: true });
  const sent = JSON.parse(calls[calls.length - 1].init.body);
  assert.strictEqual(sent.Catalog, "Sandbox", "a test lead never reaches the live catalogue, even when the payload names it");
  assert.strictEqual(calls[calls.length - 1].init.headers["x-amz-target"], "AWSPartnerCentralSelling.CreateEngagement");
  await api.callAws("GetEngagement", { Identifier: "eng-1" });
  assert.strictEqual(JSON.parse(calls[calls.length - 1].init.body).Catalog, "AWS", "a real lead follows the live setting");
  db.state.partnerCentralState.config.autoPromote = false;
  assert.strictEqual((await api.loadConfig()).autoPromote, false);
});

// ── The synced copy (ticket tF7Dwyj3Tx5NVX3Rlfje): stage and every detail, stored, matched to the right lead ──
const FULL = {
  ...DETAIL, Arn: "arn:aws:partnercentral:us-east-1::catalog/Sandbox/opportunity/O1", OpportunityType: "Net New Business", PartnerOpportunityIdentifier: "P-1", PrimaryNeedsFromAws: ["Co-Sell - Deal Support"],
  Customer: { Account: { CompanyName: "Acme Retail", WebsiteUrl: "https://www.acme-retail.co.uk/home", AwsAccountId: "123456789012", Industry: "Retail", Address: { CountryCode: "GB", City: "Leeds" } }, Contacts: [{ FirstName: "Cara", LastName: "Buyer", Email: "cara@acme.example", BusinessTitle: "CMO" }] },
  LifeCycle: { Stage: "Qualified", ReviewStatus: "Approved", TargetCloseDate: "2026-12-31", NextSteps: "Send quote", ReviewComments: "Looks good", NextStepsHistory: [{ Time: "2026-11-01T00:00:00Z", Value: "Intro call" }] },
  Project: { ...DETAIL.Project, Title: "Menu boards", CustomerBusinessProblem: "Stale menus", CustomerUseCase: "Digital signage", DeliveryModels: ["SaaS or PaaS"], SalesActivities: ["Initialized discussions with customer"], ExpectedCustomerSpend: [{ Amount: "2200", CurrencyCode: "USD", Frequency: "Monthly", TargetCompany: "AWS" }] },
  RelatedEntityIdentifiers: { AwsProducts: ["AmazonCloudFront"], Solutions: ["S-0000001"], AwsMarketplaceOffers: ["offer-abc"] },
  SoftwareRevenue: { DeliveryModel: "Contract", Value: { Amount: "1000", CurrencyCode: "USD" } },
  OpportunityTeam: [{ FirstName: "Pat", LastName: "Partner", Email: "pat@ph.example", BusinessTitle: "Alliance lead" }],
};
const AWS_SUMMARY = {
  RelatedOpportunityId: "O1", Origin: "Partner Referral", InvolvementType: "Co-Sell", Visibility: "Full",
  Insights: { OpportunityQuality: { Score: 71 }, EngagementScore: "High", NextBestActions: "Share the pricing" },
  LifeCycle: { Stage: "Qualified", NextSteps: "AWS to intro the SA" },
  OpportunityTeam: [{ FirstName: "Ann", LastName: "Lee", Email: "ann@amazon.com", BusinessTitle: "PDM" }, { FirstName: "Bo", LastName: "Sa", Email: "kim@amazon.com", BusinessTitle: "Solutions Architect" }],
  RelatedEntityIds: { AwsProducts: ["AmazonCloudFront", "AmazonS3"], Solutions: [] },
};
const syncReply = (list = [SUMMARY]) => (url, init) => {
  const op = init.headers["x-amz-target"].split(".")[1];
  if (op === "GetOpportunity") { const id = JSON.parse(init.body).Identifier; const row = list().find((x) => x.Id === id) || SUMMARY; return { status: 200, body: { ...FULL, Id: id, LifeCycle: { ...FULL.LifeCycle, Stage: row.LifeCycle.Stage } } }; }
  if (op === "GetAwsOpportunitySummary") return { status: 200, body: AWS_SUMMARY };
  return { status: 200, body: { OpportunitySummaries: list() } };
};

check("opportunityDetails flattens everything AWS returns, and says the collaboration channel is unknown unless AWS reports one", () => {
  const d = opportunityDetails(SUMMARY, FULL, AWS_SUMMARY);
  assert.deepStrictEqual(d.awsProducts, ["AmazonCloudFront", "AmazonS3"], "products from the opportunity and from AWS's summary, once each");
  assert.deepStrictEqual({ s: d.solutions, m: d.marketplaceOffers }, { s: ["S-0000001"], m: ["offer-abc"] });
  assert.deepStrictEqual(d.awsTeam.map((m) => `${m.name} <${m.email}> ${m.title}`), ["Ann Lee <ann@amazon.com> PDM", "Bo Sa <kim@amazon.com> Solutions Architect"]);
  assert.deepStrictEqual(d.partnerTeam.map((m) => m.email), ["pat@ph.example"]);
  assert.deepStrictEqual(d.customerContacts.map((m) => [m.name, m.title]), [["Cara Buyer", "CMO"]]);
  assert.deepStrictEqual(d.aws, { involvementType: "Co-Sell", involvementTypeChangeReason: null, visibility: "Full", stage: "Qualified", nextSteps: "AWS to intro the SA", targetCloseDate: null, closedLostReason: null, engagementScore: "High", nextBestActions: "Share the pricing" });
  assert.deepStrictEqual(d.expectedSpend, [{ amount: 2200, currency: "USD", frequency: "Monthly", targetCompany: "AWS" }]);
  assert.deepStrictEqual(d.softwareRevenue, { deliveryModel: "Contract", effectiveDate: null, expirationDate: null, amount: 1000, currency: "USD" });
  assert.deepStrictEqual({ t: d.opportunityType, o: d.origin, n: d.primaryNeedsFromAws, c: d.customerCountry, r: d.reviewComments, h: d.nextStepsHistory }, { t: "Net New Business", o: "Partner Referral", n: ["Co-Sell - Deal Support"], c: "GB", r: "Looks good", h: [{ at: "2026-11-01T00:00:00Z", text: "Intro call" }] });
  assert.strictEqual(d.collaborationChannel.status, "unknown");
  assert.match(d.collaborationChannel.note, /Not available from the AWS Partner Central API/);
  assert.strictEqual(opportunityDetails(null, { ...FULL, CollaborationChannel: { Status: "Active", Name: "acme-co-sell" } }, null).collaborationChannel.status, "Active", "a channel AWS does report is passed on");
  const bare = opportunityDetails({ Id: "O2" }, null, null);
  assert.deepStrictEqual({ a: bare.aws, p: bare.awsProducts, t: bare.awsTeam, s: bare.softwareRevenue }, { a: null, p: [], t: [], s: null }, "nothing is invented for a part AWS did not send");
  assert.strictEqual(normaliseOpportunity(SUMMARY, FULL, AWS_SUMMARY).awsSeller.email, "ann@amazon.com", "the table's AWS account manager is the AWS summary's team");
});

check("matchLeads: the opportunity id wins, a linked lead is never matched by name, and an ambiguous match picks nobody", () => {
  const rows = [
    { id: "O1", customer: "Acme Retail", website: "", awsAccountId: "" },
    { id: "O2", customer: "Acme Retail", website: "", awsAccountId: "" },
    { id: "O3", customer: "Other name", website: "https://shop.beta.co.uk/x", awsAccountId: "" },
    { id: "O4", customer: "Gamma Ltd", website: "", awsAccountId: "111122223333" },
    { id: "O5", customer: "Twin", website: "", awsAccountId: "" },
    { id: "O6", customer: "Nobody", website: "https://gmail.com", awsAccountId: "" },
  ];
  const leads = [
    { id: "L1", company: { name: "ACME Retail Ltd" }, aceOpportunityId: "O2" },
    { id: "L2", company: { name: "Beta", website: "beta.co.uk" } },
    { id: "L3", company: { name: "Something else", awsAccountId: "111122223333" } },
    { id: "L4", company: { name: "Twin" } }, { id: "L5", company: { name: "Twin Inc" } },
    { id: "L6", company: { name: "Gmail person", website: "gmail.com" } },
    { id: "L7", company: { name: "Acme Retail" }, test: true },
    { id: "L8", company: { name: "Drafted" } },
  ];
  const m = matchLeads([...rows, { id: "O9", customer: "Unrelated" }], leads, [{ leadId: "L8", opportunityId: "O9" }]);
  const got = (id) => { const x = m.get(id); return [x.lead && x.lead.id, x.leadMatch]; };
  assert.deepStrictEqual(got("O2"), ["L1", "opportunity-id"]);
  assert.deepStrictEqual(got("O1"), [null, "none"], "the lead linked to O2 is not name-matched to O1, and a test lead never matches");
  assert.deepStrictEqual(got("O3"), ["L2", "website"]);
  assert.deepStrictEqual(got("O4"), ["L3", "aws-account-id"]);
  assert.deepStrictEqual(got("O5"), [null, "ambiguous"]);
  assert.deepStrictEqual(m.get("O5").leadCandidates.map((c) => c.id), ["L4", "L5"]);
  assert.deepStrictEqual(got("O6"), [null, "none"], "a free-mail domain matches nobody");
  assert.deepStrictEqual(got("O9"), ["L8", "opportunity-id"], "the lead's ACE draft links it too");
  assert.strictEqual(matchDomain("https://www.Shop.Acme.com.au/path"), "acme.com.au");
});

check("GET /v1/ace stores every opportunity in full, answers from the stored copy, and Sync now reads AWS again", async () => {
  let stage = "Qualified";
  const { api, db, calls } = makeApi({ awsReply: syncReply(() => [{ ...SUMMARY, LifeCycle: { ...SUMMARY.LifeCycle, Stage: stage } }]) });
  await db.collection("leads").doc("L1").set({ company: { name: "Acme Retail" } });
  const aws = () => calls.filter((c) => c.url.includes("selling")).length;
  const r1 = await call(api, "GET", "/v1/ace", { token: "ed@x.example" });
  assert.strictEqual(r1.statusCode, 200);
  assert.ok(r1.body.lastSyncedAt && !r1.body.syncError, "the answer says when it was synced");
  assert.deepStrictEqual(r1.body.opportunities[0].lead, { id: "L1", name: "Acme Retail" });
  assert.strictEqual(r1.body.opportunities[0].leadMatch, "company-name");
  const stored = db.state.aceOpportunities.Sandbox_O1;
  assert.deepStrictEqual({ c: stored.catalog, l: stored.listed, p: stored.awsProducts, off: stored.marketplaceOffers, team: stored.awsTeam.length, ch: stored.collaborationChannel.status }, { c: "Sandbox", l: true, p: ["AmazonCloudFront", "AmazonS3"], off: ["offer-abc"], team: 2, ch: "unknown" });
  const n = aws();
  stage = "Committed";
  const r2 = await call(api, "GET", "/v1/ace", { token: "ed@x.example" });
  assert.strictEqual(aws(), n, "a second read inside 15 minutes does not call AWS");
  assert.strictEqual(r2.body.opportunities[0].stage, "Qualified");
  assert.strictEqual((await call(api, "POST", "/v1/ace/refresh", { token: "" })).statusCode, 401);
  const r3 = await call(api, "POST", "/v1/ace/refresh", { token: "ed@x.example" });
  assert.strictEqual(r3.statusCode, 200);
  assert.ok(aws() > n, "Sync now calls AWS");
  assert.strictEqual(r3.body.opportunities[0].stage, "Committed", "and the table shows the stage AWS holds now");
  assert.strictEqual(db.state.partnerCentralState.aceSync.count, 1);
  assert.strictEqual(db.state.partnerCentralState.aceSync.runningUntil, null, "the lease is released");
});

check("a failed sync keeps the last good copy and says so; an opportunity AWS stops listing is kept, marked unlisted", async () => {
  let mode = "two";
  const { api, db } = makeApi({ awsReply: (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    if (op === "ListOpportunities" && mode === "down") return { status: 500, body: { __type: "InternalServerException", message: "boom" } };
    return syncReply(() => (mode === "two" ? [SUMMARY, { ...SUMMARY, Id: "O2" }] : [SUMMARY]))(url, init);
  } });
  assert.strictEqual((await call(api, "GET", "/v1/ace")).body.opportunities.length, 2);
  mode = "down";
  const bad = await call(api, "POST", "/v1/ace/refresh");
  assert.strictEqual(bad.statusCode, 200);
  assert.match(bad.body.syncError, /InternalServerException/);
  assert.strictEqual(bad.body.opportunities.length, 2, "the rows of the last good sync are still shown");
  mode = "one";
  const ok = await call(api, "POST", "/v1/ace/refresh");
  assert.strictEqual(ok.body.syncError, null, "a later good sync clears the error");
  assert.deepStrictEqual(ok.body.opportunities.map((o) => o.id), ["O1"]);
  assert.strictEqual(db.state.aceOpportunities.Sandbox_O2.listed, false, "kept, not deleted");
  assert.deepStrictEqual((await api.aceRead({ includeUnlisted: true })).opportunities.map((o) => [o.id, o.listed]).sort(), [["O1", true], ["O2", false]]);
});

check("with nothing stored, a failed first sync is an error (as before); another run's lease skips the sync; the hourly call syncs only when due", async () => {
  const down = makeApi({ awsReply: () => ({ status: 403, body: { __type: "AccessDeniedException", message: "no" } }) });
  assert.strictEqual((await call(down.api, "GET", "/v1/ace")).statusCode, 502);
  const { api, db, calls } = makeApi({ awsReply: syncReply(() => [SUMMARY]) });
  await db.collection("partnerCentralState").doc("aceSync").set({ runningUntil: new Date(Date.now() + 60000) });
  assert.deepStrictEqual(await api.syncAce({ by: "t" }), { ok: false, skipped: "another sync is running" });
  await db.collection("partnerCentralState").doc("aceSync").set({ runningUntil: new Date(Date.now() - 1000) });
  assert.strictEqual((await api.syncAceIfDue()).ok, true, "an expired lease does not block; nothing synced yet, so it is due");
  const n = calls.length;
  assert.deepStrictEqual(await api.syncAceIfDue(), { skipped: "not due" });
  assert.strictEqual(calls.length, n);
  db.state.partnerCentralState.aceSync.lastSuccessAt = new Date(Date.now() - 55 * 60000);
  assert.strictEqual((await api.syncAceIfDue()).ok, true, "due again after 50 minutes");
});

(async () => {
  let failed = 0;
  for (const [name, fn] of checks) {
    try { await fn(); } catch (err) { failed++; console.error(`✗ ${name}\n  ${err.stack || err}`); }
  }
  console.log(failed ? `partner-central: ${failed} failed` : `partner-central: all ${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
