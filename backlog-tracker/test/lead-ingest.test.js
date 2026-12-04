// Promote › Leads website ingest (functions/lead-ingest.js): key, mapping,
// test-lead mode, merging a repeat company. No network, no Firebase.
"use strict";
const assert = require("assert");
const Module = require("module");
// firebase-admin is not installed for the offline tests: stub the one module.
let stubDb = null;
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "firebase-admin/firestore") return { FieldValue: { serverTimestamp: () => "SERVER_TS" }, getFirestore: () => stubDb };
  return origLoad.call(this, request, ...rest);
};
const { createLeadIngest } = require("../functions/lead-ingest");
const core = require("../functions/leads-core");
const { leadsTools } = require("../functions/leads");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

function fakeDb() {
  const cols = new Map(); let i = 0;
  const col = (name) => { if (!cols.has(name)) cols.set(name, new Map()); return cols.get(name); };
  const ref = (name, id) => ({
    id,
    set: async (d) => { col(name).set(id, { ...d }); },
    get: async () => ({ id, exists: col(name).has(id), data: () => col(name).get(id), ref: ref(name, id) }),
    update: async (p) => { if (!col(name).has(id)) throw new Error(`no ${name}/${id}`); Object.assign(col(name).get(id), p); },
  });
  const snap = (name, id) => ({ id, data: () => col(name).get(id), ref: ref(name, id) });
  return {
    cols, docs: col("leads"), prospects: col("prospects"),
    collection: (name) => ({
      get: async () => { const ds = [...col(name).keys()].map((id) => snap(name, id)); return { docs: ds, forEach: (f) => ds.forEach(f) }; },
      add: async (d) => { const id = `l${++i}`; col(name).set(id, d); return { id }; },
      doc: (id) => ref(name, id),
    }),
  };
}
const res = () => { const r = { code: 0, body: null, status(c) { r.code = c; return r; }, set() { return r; }, json(b) { r.body = b; return r; } }; return r; };
const req = (body, key = "k", method = "POST", path = "/leadIngest/v1/submit") => ({ method, path, body, get: (h) => (h.toLowerCase() === "x-lead-key" ? key : "") });
const FORM = { company: "Acme Telco", website: "acme.example", email: "jo@acme.example", contactName: "Jo Bloggs", jobTitle: "CTO", page: "/telco/", pageIndustry: "Telco", storeCount: "300" };

(async () => {
  const mkApi = () => { const db = fakeDb(); return { db, api: createLeadIngest({ db, key: () => "k" }) }; };
  await test("a wrong or missing key is refused and nothing is stored", async () => {
    const { db, api } = mkApi(); const r = res();
    await api.handle(req(FORM, "nope"), r); assert.equal(r.code, 401);
    await api.handle(req(FORM, ""), r); assert.equal(r.code, 401);
    assert.equal(db.docs.size, 0);
  });
  await test("the deploy's \"unset\" placeholder is never a valid key", async () => {
    const db = fakeDb(); const api = createLeadIngest({ db, key: () => "unset" }); const r = res();
    await api.handle(req(FORM, "unset"), r); assert.equal(r.code, 401);
    assert.equal(db.docs.size, 0);
  });
  await test("only POST /v1/submit and /v1/brand are served", async () => {
    const { api } = mkApi(); const r = res();
    await api.handle(req(FORM, "k", "GET"), r); assert.equal(r.code, 405);
    await api.handle(req(FORM, "k", "POST", "/leadIngest/v1/other"), r); assert.equal(r.code, 404);
  });
  await test("the brand lookup returns a listed company's logos and nothing else, with the same key", async () => {
    const { db, api } = mkApi();
    const BRAND = "/leadIngest/v1/brand";
    // Only logos that passed the Company logo standard and are in the console's storage (rule 7).
    const S = (f) => `https://firebasestorage.googleapis.com/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/brand%2F${f}?alt=media&token=t`;
    const ok = (url, extra) => ({ ok: true, url, source: "https://brand.example/x.svg", capturedAt: "2026-12-04T00:00:00Z", ...extra });
    db.prospects.set("greene-king-united-kingdom", { name: "Greene King", country: "United Kingdom", website: "https://www.greeneking.co.uk", industry: "Pubs & Hospitality", leadId: "lead1", notes: "private",
      enrichment: { logoRule: 3, logoUrl: S("greeneking%2Ficon.png"), logos: { light: S("greeneking%2Flight.png"), dark: "" }, logoCheck: { light: ok(S("greeneking%2Flight.png"), { singleColour: false }), dark: { ok: false, url: "" }, icon: ok(S("greeneking%2Ficon.png")) }, summary: "private research" } });
    db.docs.set("lead1", { company: { name: "Greene King" }, contacts: [{ name: "Private Person", email: "p@greeneking.co.uk" }], enrichment: { logoRule: 3, logos: { light: "", dark: S("greeneking%2Fdark.png") }, logoCheck: { dark: ok(S("greeneking%2Fdark.png")) } } });
    db.docs.set("lead2", { company: { name: "Corner Shop Co", industry: "Fuel & Convenience" }, enrichment: { logoRule: 3, logoUrl: S("cornershopco%2Ficon.png"), logos: { light: S("cornershopco%2Flight.png"), dark: "" }, logoCheck: { light: ok(S("cornershopco%2Flight.png"), { singleColour: true }), icon: ok(S("cornershopco%2Ficon.png")) } } });
    db.docs.set("lead3", { test: true, company: { name: "Test Co" }, enrichment: { logos: { light: "https://t.example/l.png" } } });
    // Never a hotlink, never an unchecked logo, never one that failed.
    db.docs.set("lead4", { company: { name: "Hotlink Co" }, enrichment: { logoUrl: "https://upload.wikimedia.org/hl.png", logos: { light: "https://upload.wikimedia.org/hl.svg", dark: "" } } });
    db.docs.set("lead5", { company: { name: "Multi Co" }, enrichment: { logoRule: 3, logos: { light: S("multico%2Flight.png") }, logoCheck: { light: ok(S("multico%2Flight.png"), { singleColour: false }), icon: ok("https://upload.wikimedia.org/x.png"), dark: { ok: false, url: S("multico%2Fdark.png") } } } });
    let r = res(); await api.handle(req({ company: "Greene King" }, "nope", "POST", BRAND), r); assert.equal(r.code, 401);
    r = res(); await api.handle(req({}, "k", "POST", BRAND), r); assert.equal(r.code, 400);
    r = res(); await api.handle(req({ company: "greene king" }, "k", "POST", BRAND), r);
    assert.deepEqual(r.body, { found: true, name: "Greene King", industry: "Pubs & Hospitality", logos: { light: S("greeneking%2Flight.png"), dark: S("greeneking%2Fdark.png"), icon: S("greeneking%2Ficon.png") }, darkFromLight: false });
    r = res(); await api.handle(req({ company: "Someone Else", email: "jo@greeneking.co.uk" }, "k", "POST", BRAND), r);
    assert.equal(r.body.name, "Greene King", "matched by the work email's domain");
    r = res(); await api.handle(req({ company: "Corner Shop Co" }, "k", "POST", BRAND), r);
    assert.deepEqual(r.body, { found: true, name: "Corner Shop Co", industry: "Fuel & Convenience", logos: { light: S("cornershopco%2Flight.png"), dark: "", icon: S("cornershopco%2Ficon.png") }, darkFromLight: true }, "a single-colour light logo may stand in for dark");
    r = res(); await api.handle(req({ company: "Hotlink Co" }, "k", "POST", BRAND), r);
    assert.deepEqual(r.body, { found: true, name: "Hotlink Co", industry: "", logos: { light: "", dark: "", icon: "" }, darkFromLight: false }, "a hotlinked or unchecked logo is never returned");
    r = res(); await api.handle(req({ company: "Multi Co" }, "k", "POST", BRAND), r);
    assert.deepEqual(r.body.logos, { light: S("multico%2Flight.png"), dark: "", icon: "" }, "a failed or hotlinked check is never returned");
    assert.equal(r.body.darkFromLight, false, "a multi-colour light logo with no dark one is not shown in white");
    for (const company of ["Unknown Ltd", "Test Co"]) { r = res(); await api.handle(req({ company }, "k", "POST", BRAND), r); assert.deepEqual(r.body, { found: false }, company); }
    assert.equal(db.docs.size, 5, "a lookup stores nothing"); assert.ok(!JSON.stringify(r.body).includes("private"));
  });
  await test("a real submission becomes a Lead-lane website lead with page and industry", async () => {
    const { db, api } = mkApi(); const r = res();
    await api.handle(req(FORM), r);
    assert.equal(r.code, 201);
    const d = db.docs.get(r.body.leadId);
    assert.equal(d.source, "website"); assert.equal(d.stage, "lead"); assert.equal(d.test, false);
    assert.equal(d.sourcePage, "/telco/"); assert.equal(d.sourceIndustry, "Telco");
    assert.equal(d.company.name, "Acme Telco"); assert.equal(d.company.storeCount, 300);
    assert.equal(d.contacts[0].email, "jo@acme.example");
  });
  await test("sourceLabel/sourceDetail are stored; every submission adds website activity (20 newest); blanks only fill", async () => {
    const { db, api } = mkApi();
    const a = res(); await api.handle(req({ ...FORM, sourceLabel: "Interactive product tour – Telco", sourceDetail: "Personalisation" }), a);
    let d = db.docs.get(a.body.leadId);
    assert.equal(d.sourceLabel, "Interactive product tour – Telco"); assert.equal(d.sourceDetail, "Personalisation");
    assert.equal(d.websiteActivity.length, 1); assert.deepEqual(Object.keys(d.websiteActivity[0]).sort(), ["at", "detail", "label", "page"]);
    await api.handle(req({ ...FORM, sourceLabel: "Telco business model download" }), res());
    assert.equal(d.sourceLabel, "Interactive product tour – Telco"); assert.equal(d.sourceDetail, "Personalisation");
    assert.deepEqual(d.websiteActivity.map((x) => x.label), ["Interactive product tour – Telco", "Telco business model download"]);
    const n = core.normaliseLead("x", d); assert.equal(n.websiteActivity.length, 2);
    const v = leadsTools({ textResult: (x) => x, toolError: (x) => x, audit() {} }); assert.ok(v.length);
    for (let i = 0; i < 25; i++) await api.handle(req({ ...FORM, sourceLabel: "L" + i }), res());
    assert.equal(d.websiteActivity.length, 20); assert.equal(d.websiteActivity[19].label, "L24");
    // a lead from before the fields existed gets them filled on the next submission
    const b = res(); await api.handle(req({ ...FORM, company: "Old Co" }), b);
    const old = db.docs.get(b.body.leadId); old.sourceLabel = ""; old.sourceDetail = ""; delete old.websiteActivity;
    await api.handle(req({ ...FORM, company: "Old Co", sourceLabel: "Talk to us", sourceDetail: "Demo" }), res());
    assert.equal(old.sourceLabel, "Talk to us"); assert.equal(old.websiteActivity.length, 1);
  });
  await test("a submission without the new fields behaves as before", async () => {
    const { db, api } = mkApi(); const r = res(); await api.handle(req(FORM), r);
    const d = db.docs.get(r.body.leadId); assert.equal(d.sourceLabel, ""); assert.equal(core.normaliseLead("x", { company: { name: "A" } }).sourceLabel, "");
  });
  await test("a test flag marks the lead as a test lead", async () => {
    const { db, api } = mkApi(); const r = res();
    await api.handle(req({ ...FORM, test: "1" }), r);
    assert.equal(db.docs.get(r.body.leadId).test, true); assert.equal(r.body.test, true);
  });
  await test("a test lead never merges into a real lead of the same company, and vice versa", async () => {
    const { db, api } = mkApi();
    await api.handle(req(FORM), res()); await api.handle(req({ ...FORM, test: "true" }), res());
    assert.equal(db.docs.size, 2);
  });
  await test("the same company again updates the lead: new contact added, nothing duplicated", async () => {
    const { db, api } = mkApi(); const r = res();
    await api.handle(req(FORM), res());
    await api.handle(req({ ...FORM, email: "sam@acme.example", contactName: "Sam" }), r);
    assert.equal(r.code, 200); assert.equal(r.body.created, false);
    await api.handle(req(FORM), res());
    assert.equal(db.docs.size, 1);
    assert.deepEqual([...db.docs.values()][0].contacts.map((c) => c.email), ["jo@acme.example", "sam@acme.example"]);
  });
  await test("a missing company or bad email is a 400", async () => {
    const { api } = mkApi(); const r = res();
    await api.handle(req({ email: "jo@acme.example" }), r); assert.equal(r.code, 400);
    await api.handle(req({ ...FORM, email: "nope" }), r); assert.equal(r.code, 400);
  });
  await test("list_leads leaves test leads out", async () => {
    const db = fakeDb();
    const tool = leadsTools({ textResult: (x) => x, toolError: (m) => m, audit: async () => {} }).find((t) => t.name === "list_leads");
    const { api } = { api: createLeadIngest({ db, key: () => "k" }) };
    await api.handle(req(FORM), res()); await api.handle(req({ ...FORM, company: "Other", test: "1" }), res());
    stubDb = db;
    const out = await tool.run({});
    assert.deepEqual(out.leads.map((l) => l.company), ["Acme Telco"]);
  });
  await test("list_leads and get_lead return the logo status (Company logo standard), and list_leads filters by it", async () => {
    const db = fakeDb(); stubDb = db;
    const tools = leadsTools({ textResult: (x) => x, toolError: (m) => ({ error: m }), audit: async () => {} });
    const tool = (name) => tools.find((t) => t.name === name);
    const st = (status, missing, notes = []) => ({ logoRule: 3, logoStatus: { status, missing, notes } });
    db.docs.set("a", { company: { name: "All Set" }, contacts: [], stage: "lead", enrichment: st("complete", []) });
    db.docs.set("b", { company: { name: "Icon Only" }, contacts: [], stage: "hot-lead", enrichment: { ...st("partial", ["light", "dark"], ["No logo for light backgrounds."]) } });
    db.docs.set("c", { company: { name: "Old Logos" }, contacts: [], stage: "lead", enrichment: { logos: { light: "https://upload.wikimedia.org/x.svg" } } });
    db.docs.set("d", { company: { name: "Nothing" }, contacts: [], stage: "lead" });
    const list = async (a) => (await tool("list_leads").run(a)).leads.map((l) => [l.company, l.logoStatus.status]);
    assert.deepEqual((await list({})).sort(), [["All Set", "complete"], ["Icon Only", "partial"], ["Nothing", "missing"], ["Old Logos", "unchecked"]]);
    assert.deepEqual((await list({ logoStatus: "incomplete" })).map((x) => x[0]).sort(), ["Icon Only", "Nothing", "Old Logos"]);
    assert.deepEqual(await list({ logoStatus: "partial" }), [["Icon Only", "partial"]]);
    const one = await tool("get_lead").run({ leadId: "b" });
    assert.deepEqual(one.lead ? one.lead.logoStatus : one.logoStatus, { status: "partial", missing: ["light", "dark"], notes: ["No logo for light backgrounds."] });
    assert.ok(JSON.stringify(tool("list_leads").inputSchema).includes('"logoStatus"'));
  });
  // ── Matching to Prospects (TAM) (10 Nov 2026) ──
  const UK = { name: "Acme Telco", country: "United Kingdom", website: "https://www.acme.example", status: "targeted", hqCountry: "United Kingdom", industry: "Telco Retail" };
  await test("a lead whose name and email domain match a TAM record is linked to it (one lead per record)", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    const r = res(); await api.handle(req({ ...FORM, country: "UK" }), r);
    assert.equal(r.code, 201); assert.equal(r.body.prospectId, "acme-uk"); assert.equal(r.body.matchedBy, "name and email domain"); assert.equal(r.body.prospectCreated, false);
    assert.equal(r.body.leadId, "prospect-acme-uk");
    const lead = db.docs.get("prospect-acme-uk"); assert.equal(lead.prospectId, "acme-uk"); assert.equal(lead.inboundCount, 1);
    assert.equal(db.prospects.get("acme-uk").leadId, "prospect-acme-uk"); assert.equal(db.prospects.get("acme-uk").status, "converted");
    assert.equal(db.prospects.size, 1);
  });
  await test("the email domain alone finds the record when the company is typed differently", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    const r = res(); await api.handle(req({ ...FORM, company: "ACME Telecom Ltd", country: "United Kingdom", email: "jo@uk.acme.example" }), r);
    assert.equal(r.body.prospectId, "acme-uk"); assert.equal(r.body.matchedBy, "email domain");
  });
  await test("a second person from the same company joins the lead as a contact and the inbound count is 2", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    await api.handle(req({ ...FORM, country: "UK" }), res());
    const r = res(); await api.handle(req({ ...FORM, country: "UK", email: "sam@acme.example", contactName: "Sam" }), r);
    assert.equal(r.code, 200); assert.equal(r.body.created, false); assert.equal(r.body.leadId, "prospect-acme-uk");
    assert.equal(db.docs.size, 1);
    const lead = db.docs.get("prospect-acme-uk");
    assert.deepEqual(lead.contacts.map((c) => c.email), ["jo@acme.example", "sam@acme.example"]);
    assert.equal(lead.inboundCount, 2); assert.equal(core.normaliseLead("x", lead).inboundCount, 2);
  });
  await test("a company not in the TAM gets a new record, marked for enrichment, linked to the lead", async () => {
    const { db, api } = mkApi();
    const r = res(); await api.handle(req({ ...FORM, company: "Brand New Co", email: "a@brandnew.example", website: "brandnew.example", country: "France" }), r);
    assert.equal(r.code, 201); assert.equal(r.body.prospectCreated, true); assert.equal(r.body.prospectId, "brandnewco-france");
    const p = db.prospects.get("brandnewco-france");
    assert.equal(p.name, "Brand New Co"); assert.equal(p.country, "France"); assert.equal(p.source, "Inbound lead");
    assert.equal(p.createdAt, "SERVER_TS", "a newly created record, which the enrichment trigger picks up"); assert.equal(p.leadId, "prospect-brandnewco-france"); assert.equal(p.website, "https://brandnew.example");
    assert.equal(db.docs.get("prospect-brandnewco-france").prospectId, "brandnewco-france");
  });
  await test("the same company in another country is matched or created against that country's record, as a separate lead", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    await api.handle(req({ ...FORM, country: "UK" }), res());
    const r = res(); await api.handle(req({ ...FORM, country: "France", email: "pierre@acme.example", contactName: "Pierre" }), r);
    assert.equal(r.code, 201); assert.equal(r.body.prospectId, "acmetelco-france"); assert.equal(r.body.prospectCreated, true);
    const fr = db.prospects.get("acmetelco-france");
    assert.equal(fr.website, "https://www.acme.example"); assert.equal(fr.hqCountry, "United Kingdom"); assert.equal(fr.industry, "Telco Retail");
    assert.equal(db.docs.size, 2); assert.equal(db.docs.get("prospect-acmetelco-france").contacts[0].name, "Pierre");
    // and the next French person joins the French lead
    db.prospects.set("acme-de", { ...UK, country: "Germany" });
    const g = res(); await api.handle(req({ ...FORM, country: "Germany", email: "max@acme.example" }), g);
    assert.equal(g.body.prospectId, "acme-de"); assert.equal(db.docs.size, 3);
  });
  await test("with no country the lead matches on name and domain in any country; none at all makes a record without one", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    const r = res(); await api.handle(req(FORM), r); assert.equal(r.body.prospectId, "acme-uk");
    const n = res(); await api.handle(req({ ...FORM, company: "Nowhere Ltd", email: "x@nowhere.example" }), n);
    assert.equal(n.body.prospectId, "nowhereltd"); assert.equal(db.prospects.get("nowhereltd").country, "");
  });
  await test("someone from AWS is a contact on the AWS record, never a lead; the same person again is refreshed, not repeated", async () => {
    const { db, api } = mkApi();
    const r = res(); await api.handle(req({ ...FORM, company: "Amazon Web Services", email: "pat@amazon.com", contactName: "Pat Lee", jobTitle: "Account Manager" }), r);
    assert.equal(r.code, 200); assert.equal(r.body.aws, true); assert.equal(r.body.leadId, null);
    assert.equal(db.docs.size, 0);
    const aws = db.prospects.get("aws"); assert.equal(aws.name, "AWS");
    assert.deepEqual(aws.contacts.map((c) => [c.name, c.role, c.email]), [["Pat Lee", "Account Manager", "pat@amazon.com"]]);
    await api.handle(req({ ...FORM, email: "pat@amazon.com", contactName: "Pat Lee", jobTitle: "Senior AM" }), res());
    await api.handle(req({ ...FORM, company: "Acme Telco", email: "kim@aws.com", contactName: "Kim" }), res());
    assert.deepEqual(db.prospects.get("aws").contacts.map((c) => [c.name, c.role]), [["Pat Lee", "Senior AM"], ["Kim", "CTO"]]);
    assert.equal(db.docs.size, 0);
  });
  await test("a lead from before matching (same company, no prospectId) is adopted rather than duplicated", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    db.docs.set("old1", { company: { name: "Acme Telco", countries: ["United Kingdom"] }, contacts: [], stage: "demo", websiteActivity: [{ at: "2026-11-01T00:00:00Z", label: "x" }] });
    const r = res(); await api.handle(req({ ...FORM, country: "UK" }), r);
    assert.equal(r.body.leadId, "old1"); assert.equal(db.docs.size, 1);
    assert.equal(db.docs.get("old1").prospectId, "acme-uk"); assert.equal(db.docs.get("old1").inboundCount, 2);
    assert.equal(db.prospects.get("acme-uk").leadId, "old1");
  });
  // ── Network operator inquiries (key "operator") from the Run Your Own RMN page's product tour gate (13 Nov 2026) ──
  const GATE = { lead_type: "operator", lead_source: "Run Your Own RMN page – product tour", full_name: "Alex Rivers", email: "alex@gmail.example", linkedin: "linkedin.com/in/alexrivers", operating_region: "Leeds and West Yorkshire", page: "/run-your-own-rmn/" };
  await test("each background on the gate form makes an individual Network operator inquiry lead, with no company, TAM record or AWS routing", async () => {
    for (const b of core.BACKGROUNDS) {
      const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
      const r = res(); await api.handle(req({ ...GATE, background: b.label }), r);
      assert.equal(r.code, 201, b.label); assert.equal(r.body.leadType, "operator"); assert.equal(r.body.prospectId, undefined, "no TAM match");
      const d = db.docs.get(r.body.leadId);
      assert.equal(d.leadType, "operator"); assert.equal(d.stage, "applied", "the operator pipeline's first stage");
      assert.equal(d.company.name, "", "no company needed");
      assert.deepEqual(d.operator, { region: "Leeds and West Yorkshire", background: b.key, audience: "", networkIndustry: "", message: "", form: "" });
      assert.equal(d.sourceLabel, "Run Your Own RMN page – product tour"); assert.equal(d.source, "website"); assert.equal(d.sourcePage, "/run-your-own-rmn/");
      assert.deepEqual(d.contacts.map((c) => [c.name, c.email, c.linkedin]), [["Alex Rivers", "alex@gmail.example", "https://linkedin.com/in/alexrivers"]]);
      assert.equal(d.prospectId, undefined); assert.equal(db.prospects.size, 1, "no TAM record created");
      const n = core.normaliseLead("x", d);
      assert.equal(core.leadName(n), "Alex Rivers"); assert.equal(core.companyLine(n), `Leeds and West Yorkshire · ${b.label}`);
    }
  });
  await test('"I am" is stored as audience (a key) from its label or key in any case; blank or unknown is ""; the two new backgrounds map to their keys', async () => {
    assert.deepEqual(core.BACKGROUNDS.map((b) => b.key), ["agency", "adtech", "retail-media", "creative-agency", "retail-owner", "marketing", "other"]);
    assert.deepEqual(core.AUDIENCES, [{ key: "individual", label: "An individual operator" }, { key: "team", label: "Part of an operator team" }, { key: "retailer", label: "A small to medium retailer" }]);
    const { db, api } = mkApi();
    const post = async (extra) => { const r = res(); await api.handle(req({ ...GATE, email: `p${db.docs.size}@x.example`, ...extra }), r); assert.equal(r.code, 201); return db.docs.get(r.body.leadId); };
    const d = await post({ audience: "A small to medium retailer", background: "Creative agency" });
    assert.equal(d.stage, "applied");
    assert.deepEqual(d.operator, { region: "Leeds and West Yorkshire", background: "creative-agency", audience: "retailer", networkIndustry: "", message: "", form: "" });
    const n = core.normaliseLead("x", d);
    assert.equal(core.companyLine(n), "A small to medium retailer · Leeds and West Yorkshire · Creative agency", "the card's line: I am, then region and background");
    assert.equal(core.audienceLabel(n.operator.audience), "A small to medium retailer");
    assert.deepEqual((await post({ audience: "TEAM", background: "retail business owner or manager" })).operator, { region: "Leeds and West Yorkshire", background: "retail-owner", audience: "team", networkIndustry: "", message: "", form: "" });
    assert.equal((await post({ audience: "an individual OPERATOR" })).operator.audience, "individual");
    assert.equal((await post({ audience: "A large enterprise" })).operator.audience, "", "an unknown audience is stored blank");
    assert.equal((await post({ audience: "" })).operator.audience, "");
    assert.equal(core.normaliseLead("y", { leadType: "operator", operator: { region: "Leeds", background: "adtech" } }).operator.audience, "", "a lead from before the field has none");
  });
  await test("a blank LinkedIn (or one that isn't an address) still makes the lead; a missing lead_source gets the gate's label", async () => {
    const { db, api } = mkApi();
    const a = res(); await api.handle(req({ ...GATE, linkedin: "", lead_source: "", background: "agency" }), a);
    assert.equal(a.code, 201); const d = db.docs.get(a.body.leadId);
    assert.equal(d.contacts[0].linkedin, ""); assert.equal(d.sourceLabel, core.OPERATOR_SOURCE_LABEL); assert.equal(d.operator.background, "agency");
    assert.equal(core.OPERATOR_SOURCE_LABEL, "Run Your Own RMN page – product tour");
    const b = res(); await api.handle(req({ ...GATE, email: "b@x.example", linkedin: "not a link" }), b);
    assert.equal(b.code, 201); assert.equal(db.docs.get(b.body.leadId).contacts[0].linkedin, "");
  });
  await test("a network operator applicant from an AWS address, or with a company field, is still a network operator inquiry", async () => {
    const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
    const r = res(); await api.handle(req({ ...GATE, email: "pat@amazon.com", company: "Acme Telco" }), r);
    assert.equal(r.code, 201); assert.equal(db.docs.get(r.body.leadId).leadType, "operator");
    assert.equal(db.prospects.size, 1); assert.equal(db.prospects.get("aws"), undefined); assert.equal(db.prospects.get("acme-uk").leadId, undefined);
  });
  await test("the same person again (same email) adds activity to their lead; a company lead is never merged with it", async () => {
    const { db, api } = mkApi();
    await api.handle(req({ ...GATE, operating_region: "" }), res());
    const r = res(); await api.handle(req({ ...GATE, email: "ALEX@gmail.example", background: "Marketing", audience: "Part of an operator team" }), r);
    assert.equal(r.code, 200); assert.equal(r.body.created, false); assert.equal(db.docs.size, 1);
    const d = db.docs.get(r.body.leadId);
    assert.equal(d.inboundCount, 2); assert.equal(d.websiteActivity.length, 2);
    assert.deepEqual(d.operator, { region: "Leeds and West Yorkshire", background: "marketing", audience: "team", networkIndustry: "", message: "", form: "" }, "blanks are filled");
    await api.handle(req({ ...FORM, email: "alex@gmail.example" }), res());
    assert.equal(db.docs.size, 2, "a company lead from the same email is a separate lead");
    await api.handle(req({ ...GATE, test: "1" }), res());
    assert.equal(db.docs.size, 3, "a test submission never merges with a real one");
  });
  await test("a gate submission with no name or email, or a bad email, is a 400", async () => {
    const { db, api } = mkApi(); const r = res();
    await api.handle(req({ lead_type: "Network operator inquiry" }), r); assert.equal(r.code, 400);
    await api.handle(req({ ...GATE, email: "nope" }), r); assert.equal(r.code, 400);
    assert.equal(db.docs.size, 0);
  });
  await test("company leads still create exactly as before, now typed as company", async () => {
    const { db, api } = mkApi(); const r = res(); await api.handle(req(FORM), r);
    const d = db.docs.get(r.body.leadId);
    assert.equal(d.leadType, "company"); assert.equal(d.stage, "lead"); assert.equal(d.company.name, "Acme Telco"); assert.equal(d.operator, undefined);
  });
  // The offer's retired key, spelt so the word itself never appears in backlog-tracker/.
  const RETIRED_KEY = ["fr", "anchise"].join("");
  await test("leadType operator, network operator or \"Network operator inquiry\" (either key) all land as a network operator inquiry in Applied", async () => {
    for (const body of [{ leadType: "operator" }, { lead_type: "Network operator inquiry" }, { lead_type: "operator" }, { leadType: "Network operator" }, { lead_type: "NETWORK OPERATOR INQUIRY" }]) {
      const { db, api } = mkApi(); const g = { ...GATE }; delete g.lead_type;
      const r = res(); await api.handle(req({ ...g, ...body }), r);
      assert.equal(r.code, 201, JSON.stringify(body)); assert.equal(r.body.leadType, "operator", JSON.stringify(body));
      const d = db.docs.get(r.body.leadId);
      assert.equal(d.leadType, "operator"); assert.equal(d.stage, "applied"); assert.equal(d.company.name, "");
      assert.deepEqual(Object.keys(d).filter((k) => k !== "operator" && /operator/i.test(k)), [], "the details are stored under operator only");
    }
    for (const v of ["", "Retail", "company", "Demo request", "cooperative", RETIRED_KEY]) assert.equal(core.leadTypeOf(v), "company", v);
    assert.equal(core.leadTypeLabel("operator"), "Network operator inquiry");
    assert.deepEqual(core.LEAD_TYPE_KEYS, ["company", "operator"], "the only keys");
  });
  await test("a POST carrying the retired key is a company lead (the old key is not accepted)", async () => {
    for (const k of ["leadType", "lead_type"]) {
      const { db, api } = mkApi(); db.prospects.set("acme-uk", { ...UK });
      const r = res(); await api.handle(req({ ...FORM, [k]: RETIRED_KEY }), r);
      assert.equal(r.code, 201, k); assert.notEqual(r.body.leadType, "operator", k);
      const d = db.docs.get(r.body.leadId);
      assert.equal(d.leadType, "company", k); assert.equal(d.stage, "lead"); assert.equal(d.company.name, "Acme Telco");
      assert.equal(d.operator, undefined); assert.equal(d[RETIRED_KEY], undefined);
    }
    const g = { ...GATE }; delete g.lead_type;
    const { db, api } = mkApi(); const r = res(); await api.handle(req({ ...g, leadType: RETIRED_KEY }), r);
    assert.equal(r.code, 400, "the gate's fields alone (no company) are not a company lead");
    assert.equal(db.docs.size, 0);
  });
  await test("no MCP lead tool text uses the offer's retired name, and leadType is company or operator", async () => {
    const tools = leadsTools({ textResult: (x) => x, toolError: (m) => ({ error: m }), audit: async () => {} });
    const text = JSON.stringify(tools.map((t) => ({ d: t.description, s: t.inputSchema })));
    assert.ok(!new RegExp(RETIRED_KEY.slice(0, 5), "i").test(text), "the retired word appears");
    assert.ok(/Network operator inquir/.test(text), "the new label is used");
    for (const name of ["list_leads", "create_lead", "create_leads"]) {
      const schema = JSON.stringify(tools.find((x) => x.name === name).inputSchema);
      assert.ok(schema.includes('"leadType":{"type":"string","enum":["company","operator"]'), name + " takes leadType company or operator");
    }
  });
  await test("list_leads and get_lead return the lead type and source, and list_leads filters by type", async () => {
    const db = fakeDb(); const api = createLeadIngest({ db, key: () => "k" });
    await api.handle(req(FORM), res()); await api.handle(req({ ...GATE, background: "retail media", audience: "A small to medium retailer" }), res());
    await api.handle(req({ ...GATE, full_name: "Sam Team", email: "sam@x.example", audience: "team" }), res());
    stubDb = db;
    const tools = leadsTools({ textResult: (x) => x, toolError: (m) => ({ error: m }), audit: async () => {} });
    const list = tools.find((t) => t.name === "list_leads"), get = tools.find((t) => t.name === "get_lead");
    const all = await list.run({});
    assert.deepEqual(all.leads.map((l) => [l.name, l.leadType]).sort(), [["Acme Telco", "company"], ["Alex Rivers", "operator"], ["Sam Team", "operator"]]);
    assert.equal((await list.run({ leadType: "operator" })).total, 2);
    const fr = await list.run({ audience: "retailer" });
    assert.equal(fr.total, 1, "list_leads filters by audience"); const v = fr.leads[0];
    assert.equal(v.audience, "retailer"); assert.equal(v.audienceLabel, "A small to medium retailer");
    assert.deepEqual((await list.run({ audience: "team" })).leads.map((l) => l.name), ["Sam Team"]);
    assert.equal((await list.run({ audience: "individual" })).total, 0);
    const co = (await list.run({ leadType: "company" })).leads[0];
    assert.equal(co.audience, null); assert.equal(co.audienceLabel, null);
    assert.ok(JSON.stringify(list.inputSchema).includes('"audience":{"type":"string","enum":["individual","team","retailer"]'), "list_leads takes an audience filter");
    assert.equal(v.leadTypeLabel, "Network operator inquiry"); assert.equal(v.sourceLabel, "Run Your Own RMN page – product tour"); assert.equal(v.source, "website");
    assert.equal(v.region, "Leeds and West Yorkshire"); assert.equal(v.background, "retail-media"); assert.equal(v.backgroundLabel, "Retail media");
    assert.equal((await list.run({ leadType: "company" })).leads[0].company, "Acme Telco");
    const one = await get.run({ leadId: v.id });
    assert.equal(one.leadType, "operator"); assert.equal(one.leadTypeLabel, "Network operator inquiry"); assert.equal(one.sourceLabel, "Run Your Own RMN page – product tour"); assert.equal(one.sourcePage, "/run-your-own-rmn/");
    assert.equal((await get.run({ company: "alex rivers" })).id, v.id, "found by the person's name");
  });
  // ── Industry they want to run and their message: the Request further information form (15 Nov 2026) ──
  await test("the Request further information form keeps the industry they want to run, the message and the form; a repeat replaces the industry and adds the message as a dated note", async () => {
    let t = "2026-11-15T09:00:00.000Z";
    const db = fakeDb(); const api = createLeadIngest({ db, key: () => "k", now: () => new Date(t) });
    const REQ = { ...GATE, form: "request", network_industry: "Golf clubs", message: "Hello" };
    let r = res(); await api.handle(req(REQ), r);
    assert.equal(r.code, 201); let d = db.docs.get(r.body.leadId);
    assert.equal(d.leadType, "operator"); assert.equal(d.stage, "applied", "lands in Applied");
    assert.deepEqual(d.operator, { region: "Leeds and West Yorkshire", background: "", audience: "", networkIndustry: "Golf clubs", message: "Hello", form: "request" });
    const n0 = core.normaliseLead("x", d);
    assert.equal(core.companyLine(n0), "Leeds and West Yorkshire · Golf clubs", "the card line shows the industry after the region");
    t = "2026-11-16T10:30:00.000Z";
    r = res(); await api.handle(req({ ...GATE, form: "request", networkIndustry: "Other: Bowling alleys", message: "Any update?" }), r);
    assert.equal(r.code, 200); assert.equal(db.docs.size, 1); d = db.docs.get(r.body.leadId);
    assert.equal(d.operator.networkIndustry, "Other: Bowling alleys", "a new industry replaces the old one");
    assert.equal(d.operator.message, "Hello", "the first message is never overwritten");
    const note = d.history[d.history.length - 1];
    assert.deepEqual(note, { at: t, by: "website", kind: "note", text: "Website message (2026-11-16): Any update?" }, "the new message is a dated note");
    r = res(); await api.handle(req({ ...GATE, form: "tour" }), r); d = db.docs.get(r.body.leadId);
    assert.equal(d.operator.networkIndustry, "Other: Bowling alleys", "a submission without an industry keeps it");
    assert.equal(d.operator.form, "tour"); assert.equal(d.history.length, 1, "no message, no note");
    r = res(); await api.handle(req({ ...GATE, message: "Hello" }), r);
    assert.equal(db.docs.get(r.body.leadId).history.length, 1, "the same message again adds no note");
  });
  await test("a blank industry is filled on a repeat, a 1,001-character message is cut to 1,000, an unknown form is blank, and an older lead reads blanks", async () => {
    const { db, api } = mkApi();
    let r = res(); await api.handle(req({ ...GATE, message: "x".repeat(1001), form: "brochure" }), r);
    let d = db.docs.get(r.body.leadId);
    assert.equal(d.operator.message.length, 1000); assert.equal(d.operator.form, ""); assert.equal(d.operator.networkIndustry, "");
    r = res(); await api.handle(req({ ...GATE, network_industry: "Golf clubs" }), r); d = db.docs.get(r.body.leadId);
    assert.equal(d.operator.networkIndustry, "Golf clubs", "a blank industry is filled");
    assert.equal(core.operatorFromWebsite({ ...GATE, network_industry: "y".repeat(130) }).fields.operator.networkIndustry.length, 120);
    const old = core.normaliseLead("o", { leadType: "operator", operator: { region: "Leeds", background: "adtech", audience: "team" } });
    assert.deepEqual([old.operator.networkIndustry, old.operator.message, old.operator.form], ["", "", ""], "a lead from before the fields has none");
    assert.equal(core.companyLine(old), "Part of an operator team · Leeds · Ad-tech sales or partnerships");
    const blank = core.blankLead("", "operator").operator;
    assert.deepEqual(blank, { region: "", background: "", audience: "", networkIndustry: "", message: "", form: "" });
  });
  await test("MCP: get_lead returns the industry and message, list_leads filters by networkIndustry, update_lead edits it, create_lead takes both", async () => {
    const db = fakeDb(); const api = createLeadIngest({ db, key: () => "k" });
    await api.handle(req(FORM), res());
    await api.handle(req({ ...GATE, form: "request", network_industry: "Golf clubs", message: "Hello" }), res());
    await api.handle(req({ ...GATE, full_name: "Sam Team", email: "sam@x.example", network_industry: "Cinemas" }), res());
    stubDb = db;
    const tools = leadsTools({ textResult: (x) => x, toolError: (m) => ({ error: m }), audit: async () => {} });
    const tool = (name) => tools.find((t) => t.name === name);
    const golf = await tool("list_leads").run({ networkIndustry: "GOLF" });
    assert.deepEqual(golf.leads.map((l) => l.name), ["Alex Rivers"], "case-insensitive contains");
    assert.equal(golf.leads[0].networkIndustry, "Golf clubs"); assert.equal(golf.leads[0].message, "Hello");
    assert.equal((await tool("list_leads").run({ networkIndustry: "bowling" })).total, 0);
    const co = (await tool("list_leads").run({ leadType: "company" })).leads[0];
    assert.equal(co.networkIndustry, undefined, "a company lead has no operator fields"); assert.equal(co.message, undefined);
    assert.ok(JSON.stringify(tool("list_leads").inputSchema).includes('"networkIndustry":{"type":"string"'), "list_leads takes a networkIndustry filter");
    const one = await tool("get_lead").run({ leadId: golf.leads[0].id });
    assert.equal(one.networkIndustry, "Golf clubs"); assert.equal(one.message, "Hello"); assert.equal(one.form, "request");
    const session = { email: "ed@example.com" };
    const up = await tool("update_lead").run({ leadId: one.id, networkIndustry: "Other: Bowling alleys" }, session);
    assert.equal(up.updated, true); assert.deepEqual(up.changed, ["industry they want to run"]);
    const after = db.docs.get(one.id).operator;
    assert.deepEqual(after, { region: "Leeds and West Yorkshire", background: "", audience: "", networkIndustry: "Other: Bowling alleys", message: "Hello", form: "request" }, "the message and form are kept");
    const sam = (await tool("list_leads").run({ q: "cinemas" })).leads[0];
    const up2 = await tool("update_lead").run({ leadId: sam.id, message: "Called back" }, session);
    assert.deepEqual(up2.changed, ["message"]); assert.equal(db.docs.get(sam.id).operator.networkIndustry, "Cinemas");
    for (const name of ["create_lead", "create_leads", "update_lead"]) {
      const schema = JSON.stringify(tool(name).inputSchema);
      assert.ok(schema.includes('"networkIndustry":{"type":"string"') && schema.includes('"message":{"type":"string"'), name + " accepts networkIndustry and message");
    }
    const made = await tool("create_lead").run({ leadType: "operator", contacts: [{ name: "Pat Op" }], networkIndustry: "Golf clubs", message: "Hi" }, session);
    assert.equal(made.created, true); assert.equal(made.lead.networkIndustry, "Golf clubs"); assert.equal(made.lead.message, "Hi");
  });
  // ── Walkthrough logo lookup: names without legal suffixes, alternative names, several email domains (5P5gRTqU6Sw8FchFaClj) ──
  // The hot leads' public company names and domains are company data; every address is a role mailbox.
  const BRAND = "/leadIngest/v1/brand";
  const hot = (lists) => {
    const { db, api } = mkApi();
    const L = (k) => (lists ? k : {});
    db.prospects.set("coles-supermarkets-australia", { name: "Coles Supermarkets", country: "Australia", website: "https://www.coles.com.au", industry: "Grocery & Supermarkets",
      ...L({ altNames: ["Coles", "Coles Group"], emailDomains: ["coles.com.au", "colesgroup.com.au"] }), enrichment: { logos: { light: "https://brand.example/coles.svg" } } });
    db.prospects.set("7eleven-australia-australia", { name: "7-Eleven Australia", country: "Australia", website: "https://7eleven.com.au", industry: "Fuel & Convenience",
      ...L({ altNames: ["Seven Eleven"], emailDomains: ["7eleven.com.au", "7-eleven.com"] }), enrichment: { logos: { light: "https://brand.example/7e.svg" } } });
    db.prospects.set("woolworths-group-australia", { name: "Woolworths Group", country: "Australia", website: "https://www.woolworthsgroup.com.au", industry: "Grocery & Supermarkets",
      ...L({ altNames: ["Woolies", "Woolworths"], emailDomains: ["woolworthsgroup.com.au", "woolworths.com.au"] }), enrichment: { logos: { light: "https://brand.example/ww.svg" } } });
    const look = async (body) => { const r = res(); await api.handle(req(body, "k", "POST", BRAND), r); assert.equal(r.code, 200); return r.body; };
    return { db, api, look };
  };
  const FOUND_BEFORE = [["Coles Supermarkets", "", "Coles Supermarkets"], ["coles supermarkets", "", "Coles Supermarkets"], ["7 Eleven Australia", "", "7-Eleven Australia"], ["7Eleven Australia", "", "7-Eleven Australia"],
    ["Anyone", "team@coles.com.au", "Coles Supermarkets"], ["Anyone", "team@mail.coles.com.au", "Coles Supermarkets"]];
  const NOT_FOUND_BEFORE = [["Coles Supermarkets Pty Ltd", "", "Coles Supermarkets"], ["Coles", "", "Coles Supermarkets"], ["Coles Group", "", "Coles Supermarkets"], ["Coles Group", "team@colesgroup.com.au", "Coles Supermarkets"],
    ["7-Eleven", "", "7-Eleven Australia"], ["Seven Eleven", "", "7-Eleven Australia"], ["7-Eleven", "hello@7-eleven.com", "7-Eleven Australia"],
    ["Woolworths", "", "Woolworths Group"], ["Woolworths Group Limited", "", "Woolworths Group"], ["Woolies", "info@woolworths.com.au", "Woolworths Group"]];
  await test("brand lookup: every case found on 4 Dec 2026 is still found, and every one that wasn't now is, with the right company", async () => {
    const { look } = hot(true);
    for (const [company, email, want] of [...FOUND_BEFORE, ...NOT_FOUND_BEFORE]) {
      const b = await look({ company, ...(email ? { email } : {}) });
      assert.equal(b.found, true, `${company} ${email}`); assert.equal(b.name, want, `${company} ${email}`);
      assert.deepEqual(Object.keys(b).sort(), ["darkFromLight", "found", "industry", "logos", "name"], "nothing new reaches the browser, not even which rule matched");
    }
  });
  await test("brand lookup: names without legal suffixes or a trailing country match with no lists set; the rest need the lists", async () => {
    const { look } = hot(false);
    for (const [company, email, want] of FOUND_BEFORE) assert.equal((await look({ company, email })).name, want, company);
    for (const company of ["Coles Supermarkets Pty Ltd", "7-Eleven", "Woolworths", "Woolworths Group Limited"]) assert.equal((await look({ company })).found, true, company);
    for (const [company, email] of [["Coles", ""], ["Coles Group", ""], ["Seven Eleven", ""], ["Coles Group", "team@colesgroup.com.au"], ["Woolies", ""]]) {
      assert.deepEqual(await look({ company, email }), { found: false }, `${company} ${email}: no alternative name or email domain on the record yet`);
    }
  });
  await test("brand lookup: \"Coles\" alone is found only when it is an alternative name on exactly one company", async () => {
    const { db, look } = hot(true);
    assert.equal((await look({ company: "Coles" })).name, "Coles Supermarkets");
    db.prospects.set("coles-express-australia", { name: "Coles Express", country: "Australia", altNames: ["Coles"], enrichment: { logos: { light: "https://brand.example/ce.svg" } } });
    assert.deepEqual(await look({ company: "Coles" }), { found: false }, "two companies call themselves Coles: no logo rather than a wrong one");
    assert.equal((await look({ company: "Coles", email: "team@colesgroup.com.au" })).name, "Coles Supermarkets", "the email domain settles it");
    assert.equal((await look({ company: "Coles Supermarkets" })).name, "Coles Supermarkets", "an exact name still wins");
  });
  await test("brand lookup: a name that strips to two companies answers found: false unless the country or the email domain settles it", async () => {
    const { db, api } = mkApi();
    db.prospects.set("acme-retail-ltd-australia", { name: "Acme Retail Ltd", country: "Australia", enrichment: { logos: { light: "https://brand.example/au.svg" } } });
    db.prospects.set("acme-retail-new-zealand", { name: "Acme Retail New Zealand", country: "New Zealand", website: "https://acme-retail.example", enrichment: { logos: { light: "https://brand.example/nz.svg" } } });
    const look = async (body) => { const r = res(); await api.handle(req(body, "k", "POST", BRAND), r); return r.body; };
    assert.deepEqual(await look({ company: "Acme Retail Pty Ltd" }), { found: false });
    assert.equal((await look({ company: "Acme Retail Pty Ltd", email: "team@acme.com.au" })).name, "Acme Retail Ltd", "the email's country-code domain picks the Australian company");
    assert.equal((await look({ company: "Acme Retail Pty Ltd", country: "New Zealand" })).name, "Acme Retail New Zealand", "the country sent picks the New Zealand one");
    assert.equal((await look({ company: "Acme Retail Pty Ltd", email: "team@acme-retail.example" })).name, "Acme Retail New Zealand", "an email-domain match beats any name");
  });
  await test("brand lookup: an email domain beats a name, exact name beats alternative name beats a stripped name; a free-mail address never matches by domain", async () => {
    const { db, api } = mkApi();
    db.prospects.set("a", { name: "Northwind", country: "United Kingdom", website: "https://northwind.example", enrichment: { logos: { light: "https://brand.example/a.svg" } } });
    db.prospects.set("b", { name: "Northwind Trading Ltd", country: "United Kingdom", altNames: ["Northwind Group"], enrichment: { logos: { light: "https://brand.example/b.svg" } } });
    db.prospects.set("c", { name: "Fabrikam", country: "United Kingdom", emailDomains: ["northwind-staff.example", "gmail.com"], enrichment: { logos: { light: "https://brand.example/c.svg" } } });
    const look = async (body) => { const r = res(); await api.handle(req(body, "k", "POST", BRAND), r); return r.body; };
    assert.equal((await look({ company: "Northwind" })).name, "Northwind", "exact name");
    assert.equal((await look({ company: "Northwind Group" })).name, "Northwind Trading Ltd", "an alternative name beats Northwind's stripped key (Group dropped)");
    assert.equal((await look({ company: "Northwind", email: "team@northwind-staff.example" })).name, "Fabrikam", "an email domain beats an exact name");
    assert.deepEqual(await look({ company: "Somebody", email: "x@gmail.com" }), { found: false }, "free mail never identifies a company, even when a record lists it");
    assert.deepEqual(await look({ company: "Air France" }), { found: false });
    db.prospects.set("d", { name: "Air New Zealand", country: "New Zealand", enrichment: { logos: { light: "https://brand.example/d.svg" } } });
    assert.deepEqual(await look({ company: "Air France" }), { found: false }, "a trailing country is never stripped down to a generic word");
  });
  await test("brand lookup: a lead not in the TAM matches the same way; test leads, operator inquiries and archived leads stay excluded", async () => {
    const { db, api } = mkApi();
    const look = async (body) => { const r = res(); await api.handle(req(body, "k", "POST", BRAND), r); return r.body; };
    const logo = (u) => ({ logos: { light: u } });
    db.docs.set("l1", { company: { name: "Contoso Foods Pty Ltd", website: "https://contoso.example", altNames: ["Contoso"], emailDomains: ["contoso-mail.example"] }, enrichment: logo("https://brand.example/l1.svg") });
    db.docs.set("l2", { test: true, company: { name: "Testco", altNames: ["Test Brand"] }, enrichment: logo("https://brand.example/l2.svg") });
    db.docs.set("l3", { leadType: "operator", company: { name: "Opco", emailDomains: ["opco.example"] }, enrichment: logo("https://brand.example/l3.svg") });
    db.docs.set("l4", { archivedAt: "2026-12-01", company: { name: "Gone Ltd", emailDomains: ["gone.example"] }, enrichment: logo("https://brand.example/l4.svg") });
    for (const body of [{ company: "Contoso Foods" }, { company: "Contoso" }, { company: "Someone", email: "team@contoso-mail.example" }, { company: "X", email: "team@shop.contoso.example" }]) {
      assert.equal((await look(body)).name, "Contoso Foods Pty Ltd", JSON.stringify(body));
    }
    for (const body of [{ company: "Test Brand" }, { company: "Testco" }, { company: "Opco" }, { company: "X", email: "team@opco.example" }, { company: "Gone" }, { company: "X", email: "team@gone.example" }]) {
      assert.deepEqual(await look(body), { found: false }, JSON.stringify(body));
    }
  });
  await test("inbound leads: email domains apply, the looser name rules don't (a typed \"Coles\" never joins Coles Supermarkets)", async () => {
    const { db, api } = hot(true);
    let r = res(); await api.handle(req({ ...FORM, company: "Coles Group", email: "team@colesgroup.com.au", website: "", country: "Australia" }), r);
    assert.equal(r.body.prospectId, "coles-supermarkets-australia"); assert.equal(r.body.matchedBy, "email domain");
    r = res(); await api.handle(req({ ...FORM, company: "Coles", email: "team@shop.example", website: "", country: "Australia" }), r);
    assert.equal(r.body.prospectId, "coles-australia", "a new company, not merged by its alternative name"); assert.equal(r.body.prospectCreated, true);
    assert.equal(db.prospects.get("coles-supermarkets-australia").leadId, "prospect-coles-supermarkets-australia");
  });
  await test("MCP: upsert_prospects and update_lead / create_lead take altNames and emailDomains, refuse bad values, and list_prospects / get_lead show them", async () => {
    const db = fakeDb(); stubDb = db;
    db.batch = () => { const ops = []; return { set: (ref, d) => ops.push(() => ref.set(d)), update: (ref, d) => ops.push(() => ref.update(d)), commit: async () => { for (const o of ops) await o(); } }; };
    const h = { textResult: (x) => x, toolError: (m) => ({ error: m }), audit: async () => {} };
    const ptools = require("../functions/prospects").prospectsTools(h);
    const pt = (name) => ptools.find((t) => t.name === name);
    const session = { email: "ed@example.com" };
    for (const name of ["upsert_prospects"]) { const s = JSON.stringify(pt(name).inputSchema); assert.ok(s.includes('"altNames"') && s.includes('"emailDomains"'), name); }
    const ok = await pt("upsert_prospects").run({ prospects: [{ name: "Coles Supermarkets", country: "Australia", altNames: ["Coles", "Coles Group", "coles"], emailDomains: ["@Coles.com.au", "https://www.colesgroup.com.au/"] }] }, session);
    assert.equal(ok.created, 1);
    const stored = db.prospects.get("colessupermarkets-australia");
    assert.deepEqual(stored.altNames, ["Coles", "Coles Group"]); assert.deepEqual(stored.emailDomains, ["coles.com.au", "colesgroup.com.au"]);
    const listed = (await pt("list_prospects").run({ q: "colesgroup" })).prospects[0];
    assert.deepEqual(listed.altNames, ["Coles", "Coles Group"]); assert.deepEqual(listed.emailDomains, ["coles.com.au", "colesgroup.com.au"]);
    const bad = [{ emailDomains: ["not a host"] }, { emailDomains: ["gmail.com"] }, { emailDomains: ["com.au"] }, { emailDomains: Array.from({ length: 21 }, (_, i) => `d${i}.example`) },
      { altNames: Array.from({ length: 21 }, (_, i) => `Name ${i}`) }, { altNames: ["x".repeat(81)] }];
    for (const b of bad) {
      const r = await pt("upsert_prospects").run({ prospects: [{ name: "Coles Supermarkets", country: "Australia", ...b }] }, session);
      assert.ok(r.error && /Nothing was written/.test(r.error), JSON.stringify(b).slice(0, 80));
    }
    assert.deepEqual(db.prospects.get("colessupermarkets-australia").emailDomains, ["coles.com.au", "colesgroup.com.au"], "a refused call changes nothing");
    await pt("upsert_prospects").run({ prospects: [{ name: "Coles Supermarkets", country: "Australia", emailDomains: [] }] }, session);
    assert.deepEqual(db.prospects.get("colessupermarkets-australia").emailDomains, [], "[] clears the list");
    assert.deepEqual(db.prospects.get("colessupermarkets-australia").altNames, ["Coles", "Coles Group"], "a field not sent is kept");

    const ltools = leadsTools(h);
    const lt = (name) => ltools.find((t) => t.name === name);
    for (const name of ["create_lead", "create_leads", "update_lead"]) { const s = JSON.stringify(lt(name).inputSchema); assert.ok(s.includes('"altNames"') && s.includes('"emailDomains"'), name); }
    const made = await lt("create_lead").run({ company: "Woolworths Group", altNames: ["Woolies"], emailDomains: ["woolworths.com.au"] }, session);
    assert.equal(made.created, true); assert.deepEqual(made.lead.altNames, ["Woolies"]); assert.deepEqual(made.lead.emailDomains, ["woolworths.com.au"]);
    const id = made.lead.id;
    const up = await lt("update_lead").run({ leadId: id, altNames: ["Woolies", "Woolworths"], emailDomains: ["woolworthsgroup.com.au", "woolworths.com.au"] }, session);
    assert.deepEqual(up.changed, ["alternative names", "email domains"]);
    const got = await lt("get_lead").run({ leadId: id });
    assert.deepEqual(got.altNames, ["Woolies", "Woolworths"]); assert.deepEqual(got.emailDomains, ["woolworthsgroup.com.au", "woolworths.com.au"]);
    for (const b of [{ emailDomains: ["woolworths"] }, { emailDomains: ["hotmail.com"] }, { altNames: ["y".repeat(81)] }]) {
      const r = await lt("update_lead").run({ leadId: id, ...b }, session); assert.ok(r.error, JSON.stringify(b));
    }
    const kept = await lt("update_lead").run({ leadId: id, industry: "Grocery" }, session);
    assert.deepEqual(kept.changed, ["industry"]); assert.deepEqual(db.docs.get(id).company.altNames, ["Woolies", "Woolworths"], "an edit of another field keeps the lists");
    await lt("update_lead").run({ leadId: id, altNames: [] }, session);
    assert.equal(db.docs.get(id).company.altNames, undefined, "[] removes the list");
  });
  assert.ok(core.leadFromWebsite({ company: "X", test: "on" }).test);
  console.log(`${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
