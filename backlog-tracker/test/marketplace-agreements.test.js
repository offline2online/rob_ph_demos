// functions/marketplace-agreements.js — Promote › License Manager's sync from
// AWS Marketplace (SearchAgreements + GetAgreementContacts) and the manual link,
// reached through the partnerCentral function's /v1/licences routes; and the AWS
// License Manager read (functions/license-manager.js) the same sync runs, which
// must stay read-only: the module refuses every non-read operation before any
// AWS call, and the role allows only the five reads and denies every write.
// No Firebase, no AWS, no network: Firestore, ID tokens and fetch are stubbed.
// Run: node test/marketplace-agreements.test.js
"use strict";
const assert = require("assert");
const { createPartnerCentralApi } = require("../functions/partner-central");
const { licenceFromSummary, licenceDocId, LICENCE_OPERATIONS, AGREEMENTS } = require("../functions/marketplace-agreements");
const { createLicenseManagerSync, termsFromLicense, classifyLicence, licenceTermsDocId, accountIdOf, LICENSE_MANAGER, LICENSE_MANAGER_OPERATIONS, HOME_REGION } = require("../functions/license-manager");
const fs = require("fs");
const path = require("path");

function fakeDb(seed = {}) {
  const state = JSON.parse(JSON.stringify(seed));
  const col = (name) => {
    state[name] = state[name] || {};
    return {
      doc: (id) => ({
        async get() { const d = state[name][id]; return { exists: d !== undefined, data: () => d }; },
        async set(data, opts) { state[name][id] = opts && opts.merge ? { ...(state[name][id] || {}), ...data } : { ...data }; },
      }),
      async add(data) { const id = `a${Object.keys(state[name]).length}`; state[name][id] = data; return { id }; },
    };
  };
  return { collection: col, state };
}
const USERS = { "owner@example.com": { email: "owner@example.com", role: "admin" }, "ed@ph.example": { email: "ed@ph.example", role: "editor" }, "vi@ph.example": { email: "vi@ph.example", role: "viewer" } };
const STS_OK = `<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>ASIATEST</AccessKeyId><SecretAccessKey>secret</SecretAccessKey><SessionToken>tok</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`;

const SUMMARIES = [
  { agreementId: "agmt-1", acceptor: { accountId: "123456789012" }, status: "ACTIVE", agreementType: "PurchaseAgreement", startTime: "2026-11-01T00:00:00Z", proposalSummary: { offerId: "offer-1", resources: [{ id: "prod-1", type: "SaaSProduct" }] } },
  { agreementId: "agmt-2", acceptor: { accountId: "210987654321" }, status: "ACTIVE", agreementType: "PurchaseAgreement", startTime: 1793404800 },
];
// AWS License Manager: a Trial and a Paid licence for agmt-1's buyer, and one for an account with no agreement.
const LM_LICENSES = [
  { LicenseArn: "arn:aws:license-manager::817173160653:license:l-trial1", LicenseName: "Personalisation Hub Free Trial", ProductName: "Personalisation Hub", ProductSKU: "prod-1", Beneficiary: "123456789012", Status: "AVAILABLE", HomeRegion: "us-east-1", Version: "2",
    Issuer: { Name: "Personalisation Hub Ltd" }, Validity: { Begin: "2026-11-01T00:00:00Z", End: "2026-12-01T23:30:00Z" },
    Entitlements: [{ Name: "Users", Value: "10", Unit: "Count", MaxCount: 10 }], LicenseMetadata: [{ Name: "LicenseType", Value: "FreeTrial" }] },
  { LicenseArn: "arn:aws:license-manager::817173160653:license:l-paid1", LicenseName: "Personalisation Hub", ProductName: "Personalisation Hub", ProductSKU: "prod-1", Status: "AVAILABLE", HomeRegion: "us-east-1", Version: "1",
    Issuer: { Name: "Personalisation Hub Ltd" }, Validity: { Begin: "2026-12-02T00:00:00Z", End: "2027-12-01T00:00:00Z" },
    Entitlements: [{ Name: "Users", Value: "200", Unit: "Count", MaxCount: 200 }, { Name: "Stores", Unit: "None", Value: "Enabled" }], LicenseMetadata: [{ Name: "LicenseType", Value: "Paid" }] },
  { LicenseArn: "arn:aws:license-manager::817173160653:license:l-orphan", LicenseName: "Personalisation Hub trial", ProductSKU: "prod-1", Beneficiary: "arn:aws:iam::555566667777:root", Status: "EXPIRED", HomeRegion: "us-east-1", Validity: { Begin: "2026-10-01T00:00:00Z", End: "2026-10-31T00:00:00Z" } },
];
const LM_GRANTS = [{ GrantArn: "arn:aws:license-manager::817173160653:grant:g-1", LicenseArn: LM_LICENSES[1].LicenseArn, GranteePrincipalArn: "arn:aws:iam::123456789012:root", GrantStatus: "ACTIVE" }];
function lmReply(op, body, lmFail) {
  if (lmFail && lmFail[op]) return { status: 403, reply: { __type: "com.amazonaws.licensemanager#AccessDeniedException", message: lmFail[op] } };
  if (op === "ListLicenses") return { status: 200, reply: body.NextToken ? { Licenses: LM_LICENSES.slice(2) } : { Licenses: LM_LICENSES.slice(0, 2), NextToken: "lm2" } };
  if (op === "ListDistributedGrants") return { status: 200, reply: { Grants: LM_GRANTS } };
  if (op === "GetLicense") return { status: 200, reply: { License: LM_LICENSES.find((l) => l.LicenseArn === body.LicenseArn) } };
  if (op === "ListLicenseVersions") return { status: 200, reply: { Licenses: [{ Version: "1", Status: "AVAILABLE", Validity: { End: "2026-11-15T00:00:00Z" } }, { Version: "2", Status: "AVAILABLE", Validity: { End: "2026-12-01T23:30:00Z" } }] } };
  return { status: 400, reply: { __type: "UnknownOperationException" } };
}
function makeApi({ seed, contacts = {}, searchStatus = 200, lmFail = null } = {}) {
  const db = fakeDb(seed);
  const calls = [];
  const fetch = async (url, init) => {
    if (url.startsWith("https://sts.amazonaws.com")) return { ok: true, status: 200, text: async () => STS_OK };
    const target = init.headers["x-amz-target"];
    const body = JSON.parse(init.body);
    calls.push({ url, target, body, headers: init.headers });
    let status = 200, reply = {};
    if (target.startsWith("AWSLicenseManager.")) {
      const out = lmReply(target.split(".")[1], body, lmFail);
      return { ok: out.status < 400, status: out.status, text: async () => JSON.stringify(out.reply) };
    }
    if (target.endsWith(".SearchAgreements")) {
      if (searchStatus !== 200) { status = searchStatus; reply = { __type: "AccessDeniedException", message: "not allowed" }; }
      else reply = body.nextToken ? { agreementViewSummaries: [SUMMARIES[1]] } : { agreementViewSummaries: [SUMMARIES[0]], nextToken: "p2" };
    } else if (target.endsWith(".GetAgreementContacts")) {
      const c = contacts[body.agreementId];
      if (c instanceof Error) { status = 400; reply = { __type: "ValidationException", message: c.message }; } else reply = c || { agreementContacts: [] };
    }
    return { ok: status < 400, status, text: async () => JSON.stringify(reply) };
  };
  const api = createPartnerCentralApi({
    db, fetch, logger: { warn() {}, error() {}, info() {} },
    verifyIdToken: async (t) => { if (!t.startsWith("tok:")) throw new Error("bad"); return { email: t.slice(4) }; },
    resolveConsoleUser: async (e) => USERS[e] || null,
    getWebIdentityToken: async () => "google-oidc-token",
    now: () => new Date("2026-11-24T10:00:00Z"),
  });
  return { api, db, calls };
}
async function call(api, method, path, { token = "ed@ph.example", body } = {}) {
  const headers = { "x-firebase-id-token": token ? `tok:${token}` : "" };
  const req = { method, path: `/partnerCentral${path}`, body, get: (h) => headers[h.toLowerCase()] || "" };
  const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } };
  await api.handle(req, res);
  return res;
}

const checks = [];
const check = (n, f) => checks.push([n, f]);

check("the operation list is closed and read-only", async () => {
  assert.deepStrictEqual(Object.keys(LICENCE_OPERATIONS).sort(), ["GetAgreementContacts", "SearchAgreements"]);
  assert.ok(Object.values(LICENCE_OPERATIONS).every((o) => o.readOnly));
  assert.strictEqual(AGREEMENTS.signingName, "aws-marketplace");
});

check("editors and admins may sync; viewers and strangers may not", async () => {
  const { api } = makeApi();
  assert.strictEqual((await call(api, "POST", "/v1/licences/sync", { token: "" })).statusCode, 401);
  const viewer = await call(api, "POST", "/v1/licences/sync", { token: "vi@ph.example" });
  assert.strictEqual(viewer.statusCode, 403);
  assert.match(viewer.body.error, /sync or link licences/);
  assert.strictEqual((await call(api, "POST", "/v1/licences/sync", { token: "owner@example.com" })).statusCode, 200);
});

check("sync pages through the agreements, reads each one's contacts and stores them raw", async () => {
  const contacts = { "agmt-1": { agreementContacts: [{ name: "Ann", emailAddress: "ann@acme-retail.example", companyName: "Acme Retail", country: "GB" }] }, "agmt-2": new Error("contacts not available") };
  const { api, db, calls } = makeApi({ contacts });
  const res = await call(api, "POST", "/v1/licences/sync");
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepStrictEqual(res.body, { ok: true, count: 2, contactErrors: 1, truncated: false, licenceTerms: { ok: true, count: 3, detailErrors: 0, truncated: false } });
  const search = calls.filter((c) => c.target === "AWSMPCommerceService_v20200301.SearchAgreements");
  assert.strictEqual(search.length, 2, "two pages");
  assert.deepStrictEqual(search[0].body.filters, [{ name: "PartyType", values: ["Proposer"] }, { name: "AgreementType", values: ["PurchaseAgreement"] }]);
  assert.strictEqual(search[1].body.nextToken, "p2");
  const agreementCalls = calls.filter((c) => c.target.startsWith("AWSMPCommerceService_v20200301."));
  assert.ok(agreementCalls.every((c) => c.url === "https://agreement-marketplace.us-east-1.amazonaws.com/"));
  assert.ok(agreementCalls.every((c) => /Credential=ASIATEST\/\d{8}\/us-east-1\/aws-marketplace\/aws4_request/.test(c.headers.authorization)), "signed for aws-marketplace");
  assert.deepStrictEqual(calls.filter((c) => c.target.endsWith(".GetAgreementContacts")).map((c) => c.body).sort((a, b) => a.agreementId.localeCompare(b.agreementId)), [{ agreementId: "agmt-1" }, { agreementId: "agmt-2" }]);
  const one = db.state.licences["agmt-1"];
  assert.strictEqual(one.awsAccountId, "123456789012");
  assert.strictEqual(one.offerId, "offer-1");
  assert.deepStrictEqual(one.productIds, ["prod-1"]);
  assert.strictEqual(one.startTime, "2026-11-01T00:00:00.000Z");
  assert.deepStrictEqual(JSON.parse(one.contactsRaw), contacts["agmt-1"]);
  assert.strictEqual(one.contactsError, null);
  assert.strictEqual(one.syncedBy, "ed@ph.example");
  const two = db.state.licences["agmt-2"];
  assert.match(two.contactsError, /ValidationException/);
  assert.ok(!("contactsRaw" in two), "a failed contacts read doesn't wipe earlier contacts");
  assert.strictEqual(two.startTime, "2026-10-31T00:00:00.000Z", "epoch seconds read as a time");
  assert.strictEqual(db.state.consoleConfig.licenceSync.count, 2);
  assert.ok(Object.values(db.state.partnerCentralAudit).some((a) => a.operation === "GetAgreementContacts" && a.service === "marketplace-agreements"), "every call is audited");
});

check("a failed sync says why on the page's status doc and keeps the manual links", async () => {
  const { api, db } = makeApi({ searchStatus: 403, seed: { licences: { "agmt-1": { agreementId: "agmt-1", manualLink: { prospectId: "acme" } } } } });
  const res = await call(api, "POST", "/v1/licences/sync");
  assert.strictEqual(res.statusCode, 502);
  assert.match(res.body.error, /AccessDeniedException/);
  assert.match(db.state.consoleConfig.licenceSync.lastError, /AccessDeniedException/);
  assert.deepStrictEqual(db.state.licences["agmt-1"].manualLink, { prospectId: "acme" });
});

check("a person links a licence to a TAM record, and can clear it", async () => {
  const { api, db } = makeApi({ seed: { licences: { "agmt-1": { agreementId: "agmt-1" } }, prospects: { "acme-united-kingdom": { name: "Acme Retail" } } } });
  let res = await call(api, "POST", "/v1/licences/link", { body: { agreementId: "agmt-1", prospectId: "acme-united-kingdom" } });
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  const link = db.state.licences["agmt-1"].manualLink;
  assert.strictEqual(link.prospectId, "acme-united-kingdom");
  assert.strictEqual(link.by, "ed@ph.example", "who linked it");
  assert.ok(link.at instanceof Date);
  assert.strictEqual((await call(api, "POST", "/v1/licences/link", { body: { agreementId: "agmt-1", prospectId: "nope" } })).statusCode, 404);
  assert.strictEqual((await call(api, "POST", "/v1/licences/link", { body: { agreementId: "agmt-9", prospectId: "acme-united-kingdom" } })).statusCode, 404);
  assert.strictEqual((await call(api, "POST", "/v1/licences/link", { body: { agreementId: "agmt-1", prospectId: "../x" } })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/licences/link", { token: "vi@ph.example", body: { agreementId: "agmt-1", prospectId: "" } })).statusCode, 403);
  res = await call(api, "POST", "/v1/licences/link", { body: { agreementId: "agmt-1", prospectId: "" } });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(db.state.licences["agmt-1"].manualLink, null);
});

check("a person names a buyer AWS account and links it to a TAM company or lead; a sync keeps it", async () => {
  const { api, db } = makeApi({ seed: { prospects: { "acme-united-kingdom": { name: "Acme Retail" } }, leads: { "prospect-hooli": { company: { name: "Hooli" } } } } });
  let res = await call(api, "POST", "/v1/licences/account", { body: { accountId: "2704-3130-3334", companyName: "  Hooli Retail  " } });
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  let saved = db.state.awsAccounts["270431303334"];
  assert.deepStrictEqual([saved.accountId, saved.companyName, saved.updatedBy], ["270431303334", "Hooli Retail", "ed@ph.example"]);
  assert.ok(saved.updatedAt instanceof Date);
  res = await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334", prospectId: "acme-united-kingdom", leadId: "prospect-hooli" } });
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  saved = db.state.awsAccounts["270431303334"];
  assert.deepStrictEqual([saved.companyName, saved.prospectId, saved.leadId], ["Hooli Retail", "acme-united-kingdom", "prospect-hooli"], "only the fields sent change");
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334", prospectId: "nope" } })).statusCode, 404);
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334", leadId: "nope" } })).statusCode, 404);
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334", prospectId: "../x" } })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { body: { accountId: "12345", companyName: "X" } })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334" } })).statusCode, 400, "nothing to save");
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334", companyName: { x: 1 } } })).statusCode, 400);
  assert.strictEqual((await call(api, "POST", "/v1/licences/account", { token: "vi@ph.example", body: { accountId: "270431303334", companyName: "X" } })).statusCode, 403, "viewers can't");
  res = await call(api, "POST", "/v1/licences/account", { body: { accountId: "270431303334", prospectId: "", companyName: "" } });
  assert.strictEqual(res.statusCode, 200);
  assert.deepStrictEqual([db.state.awsAccounts["270431303334"].prospectId, db.state.awsAccounts["270431303334"].companyName, db.state.awsAccounts["270431303334"].leadId], ["", "", "prospect-hooli"], "\"\" clears one");
  // The sync never writes awsAccounts, so what people added survives it.
  await call(api, "POST", "/v1/licences/account", { body: { accountId: "123456789012", companyName: "Acme Retail" } });
  const before = JSON.stringify(db.state.awsAccounts);
  const { api: api2, db: db2 } = makeApi({ seed: { awsAccounts: JSON.parse(before) } });
  assert.strictEqual((await call(api2, "POST", "/v1/licences/sync")).statusCode, 200);
  assert.strictEqual(JSON.stringify(db2.state.awsAccounts), before, "a sync leaves awsAccounts alone");
});

check("an unknown licence route is a 404, and the rest of Partner Central stays admin-only", async () => {
  const { api } = makeApi();
  assert.strictEqual((await call(api, "GET", "/v1/licences/sync")).statusCode, 404);
  assert.strictEqual((await call(api, "GET", "/v1/status")).statusCode, 403);
});

check("summary → licence fields and doc ids", async () => {
  assert.deepStrictEqual(licenceFromSummary({ AgreementId: "agmt-X", Acceptor: { AccountId: "123456789012" }, Status: "ACTIVE" }).awsAccountId, "123456789012");
  assert.strictEqual(licenceDocId("agmt/1 2"), "agmt_1_2");
});

// ── AWS License Manager (functions/license-manager.js) ──
const WRITE_OPERATIONS = ["CreateLicenseVersion", "UpdateLicenseStatus", "DeleteLicense", "CheckoutLicense", "ExtendLicenseConsumption", "CreateLicense", "CreateGrant", "CheckInLicense", "AcceptGrant", "TagResource"];

check("License Manager: the operation list is closed and read-only, in the licences' home region", async () => {
  assert.deepStrictEqual(Object.keys(LICENSE_MANAGER_OPERATIONS).sort(), ["GetGrant", "GetLicense", "ListDistributedGrants", "ListLicenseVersions", "ListLicenses"]);
  assert.ok(Object.values(LICENSE_MANAGER_OPERATIONS).every((o) => o.readOnly));
  assert.ok(Object.isFrozen(LICENSE_MANAGER_OPERATIONS), "nobody adds a write at run time");
  assert.strictEqual(HOME_REGION, "us-east-1");
  assert.strictEqual(LICENSE_MANAGER.host, "license-manager.us-east-1.amazonaws.com");
  assert.strictEqual(LICENSE_MANAGER.signingName, "license-manager");
});

check("License Manager: every non-read operation is refused before any AWS call, and the refusal is audited", async () => {
  const audits = [];
  let credentialCalls = 0, signCalls = 0, fetchCalls = 0;
  const lm = createLicenseManagerSync({
    db: fakeDb(), audit: async (a) => { audits.push(a); },
    credentials: async () => { credentialCalls++; return { accessKeyId: "A", secretAccessKey: "S" }; },
    sign: () => { signCalls++; return {}; },
    fetch: async () => { fetchCalls++; return { ok: true, status: 200, text: async () => "{}" }; },
  });
  for (const op of [...WRITE_OPERATIONS, "toString", "__proto__", "constructor"]) {
    await assert.rejects(lm.call(op, { LicenseArn: "arn:aws:license-manager::817173160653:license:l-trial1" }, "ed@ph.example"), (err) => err.status === 400 && /operation not allowed/.test(err.message), op);
  }
  assert.strictEqual(credentialCalls + signCalls + fetchCalls, 0, "nothing was fetched, signed or sent");
  assert.strictEqual(audits.length, WRITE_OPERATIONS.length + 3, "each refusal is audited");
  assert.ok(audits.every((a) => a.ok === false && a.error === "operation not allowed" && a.service === "license-manager" && a.by === "ed@ph.example"));
  assert.deepStrictEqual(audits.slice(0, 5).map((a) => a.operation), ["CreateLicenseVersion", "UpdateLicenseStatus", "DeleteLicense", "CheckoutLicense", "ExtendLicenseConsumption"]);
});

check("License Manager: the role allows only the five reads and denies every write pattern", async () => {
  // Read the policy block from the template text (no YAML library in the test deps): the
  // LicenseManagerReadOnly policy runs from its "- PolicyName:" line to the next policy.
  const lines = fs.readFileSync(path.join(__dirname, "..", "deploy", "aws", "partner-central-role.yaml"), "utf8").split("\n");
  const at = lines.findIndex((l) => /^\s*- PolicyName: LicenseManagerReadOnly\s*$/.test(l));
  assert.ok(at > 0, "the LicenseManagerReadOnly policy exists");
  const indent = lines[at].search(/\S/);
  let stop = lines.findIndex((l, i) => i > at && l.trim() && !l.trim().startsWith("#") && l.search(/\S/) <= indent);
  if (stop < 0) stop = lines.length;
  const block = lines.slice(at, stop);
  const allow = [], deny = [];
  let effect = null;
  for (const l of block) {
    const e = /Effect:\s*(Allow|Deny)/.exec(l);
    if (e) effect = e[1];
    const a = /^\s*-\s*(license-manager:\S+)\s*$/.exec(l);
    if (a) (effect === "Allow" ? allow : effect === "Deny" ? deny : []).push(a[1]);
  }
  assert.ok(block.every((l) => !/Resource:/.test(l) || /Resource: "\*"/.test(l)));
  assert.deepStrictEqual(allow.slice().sort(), ["license-manager:GetGrant", "license-manager:GetLicense", "license-manager:ListDistributedGrants", "license-manager:ListLicenseVersions", "license-manager:ListLicenses"]);
  assert.deepStrictEqual(deny.slice().sort(), ["Accept*", "CheckIn*", "Checkout*", "Create*", "Delete*", "Extend*", "Reject*", "Tag*", "Untag*", "Update*"].map((a) => `license-manager:${a}`).sort());
  // No other policy grants a License Manager action (or "*"), and the agreements policy is unchanged.
  const outside = [...lines.slice(0, at), ...lines.slice(stop)].filter((l) => !l.trim().startsWith("#"));
  assert.ok(!outside.some((l) => /license-manager:|^\s*-\s*"?\*"?\s*$|Action:\s*"?\*"?\s*$/.test(l)), "only LicenseManagerReadOnly mentions License Manager");
  const mp = lines.findIndex((l) => /- PolicyName: MarketplaceAgreementsRead/.test(l));
  assert.deepStrictEqual(lines.slice(mp, mp + 12).map((l) => l.trim()).filter((l) => l.startsWith("- aws-marketplace:")), ["- aws-marketplace:SearchAgreements", "- aws-marketplace:DescribeAgreement", "- aws-marketplace:GetAgreementContacts"]);
  // Every write in the module's refusal list is denied by a pattern.
  const denied = (op) => deny.some((d) => new RegExp(`^${d.replace("license-manager:", "").replace("*", ".*")}$`).test(op));
  for (const op of WRITE_OPERATIONS.filter((o) => o !== "TagResource")) assert.ok(denied(op), `${op} is denied`);
});

check("License Manager: sync writes the Trial and Paid licences with their full conditions, signed for license-manager", async () => {
  const { api, db, calls } = makeApi({ seed: { licences: { "agmt-1": { agreementId: "agmt-1", manualLink: { prospectId: "acme" } } } } });
  const res = await call(api, "POST", "/v1/licences/sync");
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  const lmCalls = calls.filter((c) => c.target.startsWith("AWSLicenseManager."));
  assert.ok(lmCalls.length >= 7);
  assert.ok(lmCalls.every((c) => c.url === "https://license-manager.us-east-1.amazonaws.com/" && c.headers["content-type"] === "application/x-amz-json-1.1"));
  assert.ok(lmCalls.every((c) => /Credential=ASIATEST\/\d{8}\/us-east-1\/license-manager\/aws4_request/.test(c.headers.authorization)), "signed for license-manager");
  assert.ok(lmCalls.every((c) => LICENSE_MANAGER_OPERATIONS[c.target.split(".")[1]]), "only reads reached AWS");
  assert.strictEqual(lmCalls.filter((c) => c.target === "AWSLicenseManager.ListLicenses")[1].body.NextToken, "lm2", "pages through the licences");
  const trial = db.state.licenceTerms["l-trial1"];
  assert.strictEqual(trial.licenceType, "Trial");
  assert.strictEqual(trial.licenceTypeSource, "metadata LicenseType");
  assert.strictEqual(trial.recipientAccountId, "123456789012");
  assert.strictEqual(trial.validityEnd, "2026-12-01T23:30:00.000Z");
  assert.strictEqual(trial.productSku, "prod-1");
  assert.strictEqual(trial.issuer, "Personalisation Hub Ltd");
  assert.strictEqual(trial.homeRegion, "us-east-1");
  assert.strictEqual(trial.version, "2");
  assert.deepStrictEqual(trial.entitlements, [{ name: "Users", value: "10", unit: "Count", maxCount: 10, overage: false }]);
  assert.strictEqual(trial.versions.length, 2, "its versions (a trial extended by hand shows as a new version)");
  assert.ok(trial.syncedAt instanceof Date);
  const paid = db.state.licenceTerms["l-paid1"];
  assert.strictEqual(paid.licenceType, "Paid");
  assert.strictEqual(paid.recipientAccountId, "123456789012", "no Beneficiary: the distributed grant's recipient");
  assert.deepStrictEqual(paid.grantAccountIds, ["123456789012"]);
  assert.strictEqual(db.state.licenceTerms["l-orphan"].recipientAccountId, "555566667777", "an ARN beneficiary");
  assert.strictEqual(db.state.licenceTerms["l-orphan"].licenceType, "Trial", "'trial' in the licence name");
  const status = db.state.consoleConfig.licenceSync;
  assert.strictEqual(status.termsCount, 3);
  assert.strictEqual(status.termsRegionMismatch, null, "the home region constant matched");
  assert.deepStrictEqual(db.state.licences["agmt-1"].manualLink, { prospectId: "acme" }, "links are console data the sync never touches");
  assert.ok(Object.values(db.state.partnerCentralAudit).some((a) => a.operation === "GetLicense" && a.service === "license-manager" && a.ok), "License Manager calls are audited");
});

check("License Manager: a failed read keeps the earlier licence data and says AWS's reason; the agreements still sync", async () => {
  const earlier = { licenceArn: LM_LICENSES[0].LicenseArn, licenceType: "Trial", validityEnd: "2026-12-01T23:30:00.000Z", entitlements: [{ name: "Users", value: "10" }] };
  const { api, db } = makeApi({ lmFail: { ListLicenses: "not authorised to perform license-manager:ListLicenses" }, seed: { licenceTerms: { "l-trial1": earlier } } });
  const res = await call(api, "POST", "/v1/licences/sync");
  assert.strictEqual(res.statusCode, 200, "the agreements sync is not stopped by License Manager");
  assert.strictEqual(res.body.count, 2);
  assert.strictEqual(res.body.licenceTerms.ok, false);
  assert.match(res.body.licenceTerms.error, /AccessDeniedException: not authorised/);
  assert.deepStrictEqual(db.state.licenceTerms["l-trial1"], earlier, "earlier licence terms are kept");
  assert.match(db.state.consoleConfig.licenceSync.termsLastError, /AccessDeniedException/);
  // A detail read that fails keeps that licence's earlier conditions.
  const two = makeApi({ lmFail: { GetLicense: "throttled" }, seed: { licenceTerms: { "l-trial1": earlier } } });
  await call(two.api, "POST", "/v1/licences/sync");
  const kept = two.db.state.licenceTerms["l-trial1"];
  assert.match(kept.detailError, /throttled/);
  assert.strictEqual(kept.validityEnd, "2026-12-01T23:30:00.000Z");
  assert.strictEqual(two.db.state.consoleConfig.licenceSync.termsDetailErrors, 3);
});

check("License Manager: licence → fields, Trial / Paid / Unknown, account ids and doc ids", async () => {
  assert.strictEqual(accountIdOf("arn:aws:iam::123456789012:root"), "123456789012");
  assert.strictEqual(accountIdOf("123456789012"), "123456789012");
  assert.strictEqual(accountIdOf("12345"), "");
  assert.strictEqual(licenceTermsDocId("arn:aws:license-manager::817173160653:license:l-abc/1"), "l-abc_1");
  assert.strictEqual(classifyLicence({ metadata: [{ name: "isTrial", value: "true" }] }).licenceType, "Trial");
  assert.strictEqual(classifyLicence({ entitlements: [{ name: "TrialUsers" }] }).licenceType, "Unknown", "a word inside a name is not 'trial'");
  assert.strictEqual(classifyLicence({ entitlements: [{ name: "Trial users" }] }).licenceType, "Trial");
  assert.deepStrictEqual(classifyLicence({ licenceName: "Personalisation Hub" }), { licenceType: "Unknown", licenceTypeSource: "" }, "never assumed Paid");
  const t = termsFromLicense({ licenseArn: "arn:x:license:l-1", productName: "PH", status: "AVAILABLE", validity: { begin: "2026-01-01T00:00:00Z" } });
  assert.strictEqual(t.productName, "PH");
  assert.strictEqual(t.validityBegin, "2026-01-01T00:00:00.000Z");
  assert.strictEqual(t.validityEnd, null);
});

(async () => {
  for (const [name, fn] of checks) {
    try { await fn(); console.log(`ok - ${name}`); } catch (err) { console.error(`FAIL - ${name}`); console.error(err); process.exitCode = 1; }
  }
})();
