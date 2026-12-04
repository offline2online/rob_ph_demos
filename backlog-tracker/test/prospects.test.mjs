// Unit tests for Promote › Prospects (TAM): public/js/prospects-core.js (the
// rules the page and the MCP tools share), the starter set, and the generated
// CommonJS copy.   node prospects.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import * as C from "../public/js/prospects-core.js";
import { SEED_PROSPECTS } from "../public/js/prospects-seed.js";
import { normaliseLead } from "../public/js/leads-core.js";
import { buildCopy } from "./prospects-core-copy.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };
const mk = (id, o) => C.normaliseProspect(id, o);

t("size bands follow the store count", () => {
  assert.deepEqual([null, 0, 1, 49, 50, 249, 250, 999, 1000, 85000].map(C.sizeBandFor), ["unknown", "unknown", "small", "small", "mid", "mid", "large", "large", "xlarge", "xlarge"]);
});
t("an AWS region comes from the HQ country", () => {
  assert.equal(C.awsRegionForCountry("United Kingdom"), "eu-west-2");
  assert.equal(C.awsRegionForCountry(" germany "), "eu-central-1");
  assert.equal(C.awsRegionForCountry("Atlantis"), "");
});
t("input becomes a prospect: defaults, HQ added to markets, derived region and band", () => {
  const r = C.prospectFromInput({ name: " Acme ", country: "United Kingdom", website: "acme.example", hqCountry: "United Kingdom", markets: "France; Germany", storeCount: "1,200", vendors: ["V1"], campaigns: "Spring" });
  assert.deepEqual(r.errors, []);
  assert.equal(r.fields.name, "Acme");
  assert.equal(r.fields.website, "https://acme.example");
  assert.deepEqual(r.fields.markets, ["United Kingdom", "France", "Germany"]);
  assert.equal(r.fields.awsRegion, "eu-west-2");
  assert.equal(r.fields.sizeBand, "xlarge");
  assert.equal(r.fields.status, "new");
});
t("bad input is reported, not stored", () => {
  assert.ok(C.prospectFromInput({}).errors.some((e) => /name/i.test(e)));
  assert.ok(C.prospectFromInput({ name: "A" }).errors.some((e) => /country/i.test(e)), "a new record needs a country");
  assert.ok(C.prospectFromInput({ name: "A", country: "X", storeCount: "lots" }).errors.length);
  assert.ok(C.prospectFromInput({ name: "A", country: "X", status: "won" }).errors.length);
  assert.ok(C.prospectFromInput({ name: "A", country: "X", awsRegion: "mars" }).errors.length);
  assert.ok(C.prospectFromInput({ name: "A", country: "X", website: "nope" }).errors.length);
  assert.ok(C.prospectFromInput({ name: "A", country: "X", priority: "urgent" }).errors.length);
});
t("enriching keeps what is already known", () => {
  const existing = mk("acme", { name: "Acme", industry: "Grocery", hqCountry: "France", storeCount: 300, vendors: ["V1"], status: "targeted" });
  const r = C.prospectFromInput({ name: "Acme", vendors: ["V1", "V2"] }, existing);
  assert.deepEqual(r.errors, []);
  assert.equal(r.fields.industry, "Grocery & Supermarkets");
  assert.equal(r.fields.storeCount, 300);
  assert.equal(r.fields.status, "targeted");
  assert.deepEqual(r.fields.vendors, ["V1", "V2"]);
});
t("a stored document tolerates missing fields", () => {
  const p = mk("x", { name: "X" });
  assert.deepEqual([p.markets, p.status, p.sizeBand, p.storeCount, p.leadId], [[], "new", "unknown", null, ""]);
  assert.deepEqual([p.country, p.priority, p.contacts, p.linkedinVerified, p.linkedinUrl], ["", "", [], false, ""]);
});
t("a document without country reads as its first market, then HQ country", () => {
  assert.equal(mk("a", { name: "Aldi", markets: ["Germany", "France"], hqCountry: "Germany" }).country, "Germany");
  assert.equal(mk("a", { name: "Aldi", hqCountry: "Australia" }).country, "Australia");
  assert.equal(mk("a", { name: "Aldi", country: "Netherlands", markets: ["Germany"] }).country, "Netherlands");
  assert.equal(mk("a", { name: "Aldi", country: "Australia" }).awsRegion, "ap-southeast-2", "region derives from country");
  assert.equal(mk("a", { name: "Aldi", hqCountry: "Germany", country: "Atlantis" }).awsRegion, "eu-central-1", "falling back to hqCountry");
});
t("one record per company per country: key from the fields, id for new docs", () => {
  assert.equal(C.prospectKey("ALDI", "Australia"), C.prospectKey(" aldi ", "AUSTRALIA"));
  assert.notEqual(C.prospectKey("ALDI", "Australia"), C.prospectKey("ALDI", "Netherlands"));
  assert.equal(C.prospectIdFor("ALDI", "United Kingdom"), "aldi-unitedkingdom");
  const au = C.prospectFromInput({ name: "ALDI", country: "Australia", hqCountry: "Germany" }).fields;
  assert.equal(au.country, "Australia");
  assert.equal(au.awsRegion, "ap-southeast-2");
});
t("new fields: priority, store presence parsed to a count, ownership, insights, decision makers", () => {
  const f = (o) => C.prospectFromInput({ name: "A", country: "X", ...o });
  assert.equal(f({ storePresence: "100+ stores" }).fields.storeCount, 100);
  assert.equal(f({ storePresence: "~2,800" }).fields.storeCount, 2800);
  assert.equal(f({ storePresence: "1.2k outlets" }).fields.storeCount, 1200);
  assert.equal(f({ storePresence: "5 kiosks" }).fields.storeCount, 5);
  assert.equal(f({ storePresence: "many" }).fields.storeCount, null);
  assert.equal(f({ storePresence: "~2,800", storeCount: 3000 }).fields.storeCount, 3000, "an explicit count wins");
  assert.equal(f({ priority: "HIGH" }).fields.priority, "high");
  assert.equal(f({ insights: "x".repeat(3000) }).fields.insights.length, C.LIMITS.insights);
  assert.equal(f({ ownership: "Private", decisionMakers: "CMO; Head of Retail Media" }).fields.decisionMakers, "CMO; Head of Retail Media");
  const e = mk("e", { name: "A", country: "X", storePresence: "100+", storeCount: 100 });
  assert.equal(C.prospectFromInput({ name: "A", storePresence: "many" }, e).fields.storeCount, 100, "an unparseable presence keeps the count");
});
t("LinkedIn page: only company or showcase pages, normalised; org id is digits", () => {
  assert.equal(C.normaliseLinkedinUrl("linkedin.com/company/Tesco"), "https://www.linkedin.com/company/tesco/");
  assert.equal(C.normaliseLinkedinUrl("http://uk.linkedin.com/company/tesco/about/?x=1"), "https://www.linkedin.com/company/tesco/");
  assert.equal(C.normaliseLinkedinUrl("https://www.linkedin.com/showcase/tesco-media/"), "https://www.linkedin.com/showcase/tesco-media/");
  assert.equal(C.normaliseLinkedinUrl(""), "");
  assert.equal(C.normaliseLinkedinUrl("https://www.linkedin.com/company/hungry-jack's/"), "https://www.linkedin.com/company/hungry-jack%27s/");
  assert.equal(C.prospectFromInput({ name: "Hungry Jack's", country: "Australia", linkedinUrl: "linkedin.com/company/hungry-jack's" }).errors.length, 0);
  for (const bad of ["https://www.linkedin.com/search/results/companies/?keywords=tesco", "https://www.linkedin.com/in/someone/", "https://example.com/company/tesco/", "https://notlinkedin.com/company/x", "nope"]) assert.equal(C.normaliseLinkedinUrl(bad), null, bad);
  assert.ok(C.prospectFromInput({ name: "A", country: "X", linkedinUrl: "https://www.linkedin.com/search/results/companies/?keywords=a" }).errors.length);
  assert.ok(C.prospectFromInput({ name: "A", country: "X", linkedinOrgId: "12ab" }).errors.length);
  const ok = C.prospectFromInput({ name: "A", country: "X", linkedinUrl: "linkedin.com/company/a", linkedinOrgId: 1234, linkedinVerified: true }).fields;
  assert.deepEqual([ok.linkedinUrl, ok.linkedinOrgId, ok.linkedinVerified], ["https://www.linkedin.com/company/a/", "1234", true]);
});
t("contacts: up to 30 text entries of name, role and last contact", () => {
  const f = C.prospectFromInput({ name: "A", country: "X", contacts: [{ name: " Jo ", role: "CMO", lastContact: "2026-10-01", evil: { a: 1 } }, {}, null, { name: "Sam" }] }).fields;
  assert.deepEqual(f.contacts, [{ name: "Jo", role: "CMO", lastContact: "2026-10-01" }, { name: "Sam", role: "", lastContact: "" }]);
  const many = Array.from({ length: 31 }, (_, i) => ({ name: `P${i}` }));
  assert.ok(C.prospectFromInput({ name: "A", country: "X", contacts: many }).errors.length);
  assert.equal(mk("c", { name: "A", contacts: [{ name: "Jo" }, "junk"] }).contacts.length, 1);
});

const rows = [
  mk("a", { name: "Alpha Grocer", industry: "Grocery", hqCountry: "United Kingdom", markets: ["United Kingdom", "Ireland"], awsRegion: "eu-west-2", storeCount: 400, campaigns: ["Spring"], status: "new" }),
  mk("b", { name: "Beta Pharmacy", industry: "Pharmacy", hqCountry: "Germany", markets: ["Germany"], awsRegion: "eu-central-1", storeCount: 40, campaigns: ["Autumn"], status: "targeted", vendors: ["Acme Signage"] }),
  mk("c", { name: "Gamma Fashion", industry: "Fashion", hqCountry: "France", markets: ["France", "Ireland"], awsRegion: "eu-west-3", storeCount: null, status: "new" }),
];
const ids = (f) => C.filterProspects(rows, f).map((p) => p.id).join("");
t("filters: industry, market (HQ or operated), AWS region, campaign, size, status", () => {
  assert.equal(ids({ industry: "grocery" }), "a");
  assert.equal(ids({ market: "Ireland" }), "ac");
  assert.equal(ids({ market: "Germany" }), "b");
  assert.equal(ids({ awsRegion: "eu-west-3" }), "c");
  assert.equal(ids({ campaign: "autumn" }), "b");
  assert.equal(ids({ sizeBand: "large" }), "a");
  assert.equal(ids({ status: "new" }), "ac");
  assert.equal(ids({}), "abc");
});
t("filters: country and priority, and market also matches the record's country", () => {
  const two = [mk("al", { name: "ALDI", country: "Australia", priority: "high" }), mk("nl", { name: "ALDI", country: "Netherlands", priority: "low", hqCountry: "Germany" })];
  const ids2 = (f) => C.filterProspects(two, f).map((p) => p.id).join();
  assert.equal(ids2({ country: "australia" }), "al");
  assert.equal(ids2({ priority: "low" }), "nl");
  assert.equal(ids2({ market: "Netherlands" }), "nl");
  assert.equal(ids2({ market: "Germany" }), "nl");
  assert.equal(ids2({}), "al,nl");
});
t("filters combine, store range excludes unknown counts, search spans fields", () => {
  assert.equal(ids({ market: "Ireland", status: "new", industry: "Fashion" }), "c");
  assert.equal(ids({ minStores: "100" }), "a");
  assert.equal(ids({ maxStores: "100" }), "b");
  assert.equal(ids({ minStores: "1", maxStores: "1000" }), "ab");
  assert.equal(ids({ q: "acme signage" }), "b");
  assert.equal(ids({ q: "zzz" }), "");
});
t("dropdown options come from the data, sorted, without duplicates", () => {
  const o = C.filterOptions(rows);
  assert.deepEqual(o.industry, ["Fashion & Department Stores", "Grocery & Supermarkets", "Pharmacy"]);
  assert.deepEqual(o.market, ["France", "Germany", "Ireland", "United Kingdom"]);
  assert.deepEqual(o.campaign, ["Autumn", "Spring"]);
});
t("saved filters validate, replace by name and refuse empty ones", () => {
  assert.ok(C.withSavedFilter([], "", { industry: "x" }).error);
  assert.ok(C.withSavedFilter([], "Empty", {}).error);
  let list = C.withSavedFilter([], "UK grocery", { industry: "Grocery", market: "United Kingdom" }).list;
  list = C.withSavedFilter(list, "uk GROCERY", { industry: "Grocery" }).list;
  assert.equal(list.length, 1);
  assert.equal(list[0].filter.market, "");
  assert.deepEqual(C.sanitiseSavedFilters([{ name: "x" }, null, "junk", { name: "ok", filter: { status: "new", evil: "<b>" } }]), [{ name: "ok", filter: { ...C.EMPTY_FILTER, status: "new" } }]);
});
t("CSV export: header, quoting, store counts, formula cells neutralised", () => {
  const evil = mk("e", { name: '=HYPERLINK("x")', subIndustry: 'Food, "fresh"', storeCount: 12 });
  const csv = C.toCsv([rows[0], evil]);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines[0].split(",")[0], "Company");
  assert.ok(lines[1].startsWith("Alpha Grocer,"));
  assert.ok(lines[2].startsWith(`"'=HYPERLINK(""x"")","Food, ""fresh""",`) || lines[2].includes(`'=HYPERLINK`), lines[2]);
  assert.ok(lines[2].includes(`"Food, ""fresh"""`));
});
t("LinkedIn Matched Audiences export: the template's headers, blanks where unknown, the record's country", () => {
  const rec = mk("a", { name: "ALDI", country: "Australia", website: "https://www.aldi.com.au", industry: "Grocery", linkedinUrl: "https://www.linkedin.com/company/aldi/" });
  const none = mk("b", { name: "=Evil, Inc", country: "Germany" });
  const lines = C.toLinkedInCsv([rec, none]).trim().split("\r\n");
  assert.equal(lines[0], "companyname,companywebsite,companyemaildomain,linkedincompanypageurl,stocksymbol,industry,city,state,companycountry,zipcode");
  assert.equal(lines[1], "ALDI,https://www.aldi.com.au,aldi.com.au,https://www.linkedin.com/company/aldi/,,Grocery & Supermarkets,,,Australia,");
  assert.equal(lines[2], `"'=Evil, Inc",,,,,,,,Germany,`);
  assert.equal(lines.length, 3);
});
t("the CSV export carries the new columns", () => {
  const rec = mk("a", { name: "ALDI", country: "Australia", priority: "high", insights: "Big", contacts: [{ name: "Jo", role: "CMO", lastContact: "May" }] });
  const [h, row] = C.toCsv([rec]).trim().split("\r\n");
  for (const col of ["Country", "Priority", "Store presence", "Ownership", "Insights", "Decision makers", "Contacts", "LinkedIn page", "LinkedIn org id", "LinkedIn verified"]) assert.ok(h.split(",").includes(col), col);
  assert.ok(row.includes("Jo / CMO / May") && row.includes("High"));
});
t("AWS account ID: exactly 12 digits, tidied, optional, on the record and its contacts", () => {
  assert.equal(C.normaliseAwsAccountId(" 1234-5678 9012 "), "123456789012");
  assert.equal(C.normaliseAwsAccountId(""), "");
  for (const bad of ["12345", "1234567890123", "12345678901a", "abcdefghijkl"]) assert.equal(C.normaliseAwsAccountId(bad), null, bad);
  const ok = C.prospectFromInput({ name: "ALDI", country: "Australia", awsAccountId: "1234-5678-9012", contacts: [{ name: "Jo", role: "CMO", awsAccountId: "210987654321" }, { name: "Sam" }] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.fields.awsAccountId, "123456789012");
  assert.deepEqual(ok.fields.contacts, [{ name: "Jo", role: "CMO", lastContact: "", awsAccountId: "210987654321" }, { name: "Sam", role: "", lastContact: "" }]);
  assert.match(C.prospectFromInput({ name: "ALDI", country: "Australia", awsAccountId: "42" }).errors.join(" "), /exactly 12 digits/);
  assert.match(C.prospectFromInput({ name: "ALDI", country: "Australia", contacts: [{ name: "Jo", awsAccountId: "x" }] }).errors.join(" "), /Jo: AWS account ID must be exactly 12 digits/);
  // An update that does not mention it keeps it; sending "" clears it.
  const have = C.normaliseProspect("a", ok.fields);
  assert.equal(C.prospectFromInput({ priority: "high" }, have).fields.awsAccountId, "123456789012");
  assert.equal(C.prospectFromInput({ awsAccountId: "" }, have).fields.awsAccountId, "");
  const csv = C.toCsv([have]).trim().split("\r\n");
  assert.ok(csv[0].split(",").includes("AWS account ID"));
  assert.ok(csv[1].includes("123456789012") && csv[1].includes("AWS 210987654321"));
  assert.equal(C.leadFieldsFromProspect(have, "x@y.z").company.awsAccountId, "123456789012", "a converted lead starts with the company's account ID");
});
t("converting: one stable lead id per prospect, linked both ways", () => {
  const p = rows[0];
  assert.equal(C.leadIdForProspect("a"), C.leadIdForProspect("a"));
  const f = C.leadFieldsFromProspect(p, "Rob@PH.com");
  assert.equal(f.prospectId, "a");
  assert.equal(f.stage, "lead");
  assert.equal(f.assignee, "rob@ph.com");
  assert.deepEqual(f.company.countries, ["United Kingdom"], "the lead covers the record's country");
  assert.equal(f.company.storeCount, 400);
  assert.equal(normaliseLead("l", f).prospectId, "a", "the Leads module keeps the link");
  assert.equal(normaliseLead("l", {}).prospectId, "");
});
t("the starter set is valid, unique and spread across regions", () => {
  assert.ok(SEED_PROSPECTS.length >= 40);
  const keys = new Set();
  for (const s of SEED_PROSPECTS) {
    const r = C.prospectFromInput({ ...s, country: s.hqCountry });
    assert.deepEqual(r.errors, [], s.name);
    assert.ok(!keys.has(C.prospectKey(s.name, s.hqCountry)), `duplicate ${s.name}`);
    keys.add(C.prospectKey(s.name, s.hqCountry));
    assert.ok(r.fields.awsRegion, `${s.name} has an AWS region`);
  }
  assert.ok(new Set(SEED_PROSPECTS.map((s) => C.awsRegionForCountry(s.hqCountry))).size >= 8);
});
t("functions/prospects-core.js is the generated copy of the page's prospects-core.js", () => {
  const have = fs.readFileSync(path.join(here, "..", "functions", "prospects-core.js"), "utf8");
  assert.equal(have, buildCopy(fs.readFileSync(path.join(here, "..", "public", "js", "prospects-core.js"), "utf8")), "run: node test/prospects-core-copy.mjs --write");
  assert.deepEqual(createRequire(import.meta.url)("../functions/prospects-core.js").STATUS_KEYS, C.STATUS_KEYS);
});
console.log(`${n} passed`);

t("industries map onto the nine on personalisationhub.com; the rest are Unassigned", () => {
  assert.deepEqual(C.INDUSTRY_LABELS, ["Fuel & Convenience", "Pubs & Hospitality", "Telco Retail", "Pharmacy", "Retail Media", "Grocery & Supermarkets", "Fashion & Department Stores", "Quick Service Restaurants", "Banking"]);
  const m = C.normaliseIndustry;
  const want = { Supermarket: "Grocery & Supermarkets", Grocery: "Grocery & Supermarkets", Fuel: "Fuel & Convenience", Petrol: "Fuel & Convenience", "Convenience and fuel": "Fuel & Convenience", "Service station": "Fuel & Convenience", Pub: "Pubs & Hospitality", Bar: "Pubs & Hospitality", Hotel: "Pubs & Hospitality", Hospitality: "Pubs & Hospitality", Telecommunications: "Telco Retail", Mobile: "Telco Retail", Telco: "Telco Retail", Apparel: "Fashion & Department Stores", "Department store": "Fashion & Department Stores", Fashion: "Fashion & Department Stores", "Fast food": "Quick Service Restaurants", QSR: "Quick Service Restaurants", "Restaurant chain": "Quick Service Restaurants", Bank: "Banking", "Financial services": "Banking", Pharmacy: "Pharmacy", "Retail media": "Retail Media", "retail-media": "Retail Media", grocery: "Grocery & Supermarkets" };
  for (const [from, to] of Object.entries(want)) assert.equal(m(from), to, from);
  for (const none of ["Electronics", "Home improvement", "Sports", "Beauty", "", null, "Unassigned"]) assert.equal(m(none), "", String(none));
  assert.equal(C.prospectFromInput({ name: "A", country: "X", industry: "Supermarket" }).fields.industry, "Grocery & Supermarkets", "writes are mapped");
  assert.equal(C.prospectFromInput({ name: "A", country: "X", industry: "Electronics" }).fields.industry, "", "no fit is stored blank");
  assert.equal(mk("o", { name: "O", industry: "Petrol" }).industry, "Fuel & Convenience", "stored legacy values read mapped");
  assert.equal(C.filterProspects([mk("p", { name: "P", industry: "Beauty" }), mk("q", { name: "Q", industry: "Pharmacy" })], { industry: "Unassigned" }).map((p) => p.id).join(), "p");
});
t("missing industries: blank companies are grouped by the industry they would need, and every one is counted", () => {
  const rows = [
    mk("a", { name: "Alpha", country: "UK", industry: "Grocery & Supermarkets" }),
    mk("b", { name: "Beta", country: "UK", industry: "Retail", subIndustry: "Electronics" }),
    mk("c", { name: "Gamma", country: "AU", industry: "", subIndustry: "Consumer Electronics" }),
    mk("d", { name: "Delta", country: "AU", subIndustry: "Hardware" }),
    mk("e", { name: "Epsilon", country: "NZ" }),
    mk("f", { name: "Zeta", country: "NZ", subIndustry: "Bank" }),
    mk("g", { name: "Eta", country: "NZ", subIndustry: "Something odd" }),
  ];
  assert.equal(C.proposeIndustry(rows[0]), "", "a company with one of the nine needs nothing");
  assert.equal(C.proposeIndustry(rows[1]), "Consumer Electronics");
  assert.equal(C.proposeIndustry(rows[3]), "Hardware & DIY");
  assert.equal(C.proposeIndustry(rows[4]), C.UNCLASSIFIED_PROPOSAL);
  assert.equal(C.proposeIndustry({ industry: "", subIndustry: "Home, Furniture & Homewares" }), "Home, Furniture & Homewares", "an exact label wins");
  assert.equal(C.proposeIndustry({ subIndustry: "Home Hardware" }), "Hardware & DIY");
  for (const l of C.PROPOSED_INDUSTRY_LABELS) {
    assert.equal(C.normaliseIndustry(l), "", `${l} is not one of the nine`);
    assert.equal(C.proposeIndustry({ subIndustry: l }), l, `${l} reads back as itself`);
  }
  const r = C.missingIndustriesReport(rows);
  assert.equal(r.total, 7); assert.equal(r.unassigned, 6); assert.equal(r.assigned, 1, "a sub-industry never gives a company an industry");
  assert.equal(r.groups.reduce((n, g) => n + g.count, 0), r.unassigned, "the groups account for every blank company");
  assert.deepEqual(r.groups.map((g) => [g.label, g.count]), [["Consumer Electronics", 2], ["Hardware & DIY", 1], [C.UNCLASSIFIED_PROPOSAL, 3]]);
  assert.deepEqual(r.groups[0].companies.map((x) => x.name), ["Beta", "Gamma"]);
  const csv = C.missingIndustriesCsv(r).trim().split("\r\n");
  assert.equal(csv[0], "Proposed industry,Companies needing it,Company,Country");
  assert.equal(csv.length, 7);
  assert.equal(csv[1], "Consumer Electronics,2,Beta,UK");
});
t("the country list is complete and UK/USA spellings fold in", () => {
  for (const c of ["Australia", "United Kingdom", "United States", "Ireland", "Japan", "Zimbabwe"]) assert.ok(C.COUNTRIES.includes(c), c);
  assert.ok(C.COUNTRIES.length > 190);
  assert.equal(C.canonicalCountry("UK"), "United Kingdom");
  assert.equal(C.canonicalCountry("usa"), "United States");
  assert.equal(C.canonicalCountry("Atlantis"), "Atlantis");
});

// ── Inbound leads matched to TAM records (10 Nov 2026) ──
const tamRows = [
  { id: "acme-uk", name: "Acme Telco", country: "United Kingdom", website: "https://www.acme.example", hqCountry: "United Kingdom" },
  { id: "acme-fr", name: "Acme Telco", country: "France", website: "https://acme.example", hqCountry: "United Kingdom", leadId: "prospect-acme-fr" },
  { id: "aws", name: "AWS", country: "" },
].map((x) => C.normaliseProspect(x.id, x));
t("email domains: business vs personal, AWS addresses", () => {
  assert.equal(C.emailDomain("Jo@Acme.Example"), "acme.example");
  assert.equal(C.businessDomain("jo@gmail.com"), "");
  assert.equal(C.businessDomain("jo@uk.acme.example"), "uk.acme.example");
  assert.ok(C.sameDomain("uk.acme.example", "acme.example")); assert.ok(!C.sameDomain("notacme.example", "acme.example"));
  for (const d of ["amazon.com", "aws.com", "amazon.co.uk", "amazon.de", "amazon.com.au", "corp.amazon.com"]) assert.ok(C.isAwsDomain(d), d);
  for (const d of ["amazonaws.com", "notamazon.com", "acme.example", ""]) assert.ok(!C.isAwsDomain(d), d);
  assert.equal(C.websiteHost("www.Acme.example/path"), "acme.example");
});
t("matchProspect uses the name and the business email domain, in the lead's country", () => {
  let m = C.matchProspect(tamRows, { name: "Acme Telco", email: "jo@acme.example", country: "UK" });
  assert.equal(m.prospect.id, "acme-uk"); assert.equal(m.how, "name and email domain");
  m = C.matchProspect(tamRows, { name: "ACME Telecom", email: "jo@acme.example", country: "France" });
  assert.equal(m.prospect.id, "acme-fr"); assert.equal(m.how, "email domain");
  m = C.matchProspect(tamRows, { name: "Acme Telco", email: "jo@gmail.com", country: "United Kingdom" });
  assert.equal(m.prospect.id, "acme-uk"); assert.equal(m.how, "name");
  m = C.matchProspect(tamRows, { name: "Acme Telco", email: "jo@acme.example", country: "Spain" });
  assert.equal(m.prospect, null); assert.equal(m.sameCompany.name, "Acme Telco");
  m = C.matchProspect(tamRows, { name: "Acme Telco", email: "jo@acme.example" }); // no country: any; the one with a lead first
  assert.equal(m.prospect.id, "acme-fr");
  assert.equal(C.matchProspect(tamRows, { name: "AWS", email: "x@aws.com" }).prospect, null, "the AWS record is never a customer match");
});
t("planInbound: one lead per TAM record, new records per country, AWS people to the AWS record", () => {
  const leads = [normaliseLead("prospect-acme-fr", { company: { name: "Acme Telco", countries: ["France"] }, prospectId: "acme-fr" })];
  let p = C.planInbound({ prospects: tamRows, leads, company: { name: "Acme Telco", countries: ["France"] }, contact: { email: "b@acme.example" } });
  assert.equal(p.kind, "lead"); assert.equal(p.leadId, "prospect-acme-fr"); assert.equal(p.lead.id, "prospect-acme-fr"); assert.equal(p.createProspect, null);
  p = C.planInbound({ prospects: tamRows, leads, company: { name: "Acme Telco", countries: ["UK"] }, contact: { email: "c@acme.example" } });
  assert.equal(p.prospectId, "acme-uk"); assert.equal(p.lead, null); assert.equal(p.leadId, "prospect-acme-uk"); assert.ok(p.linkProspect);
  p = C.planInbound({ prospects: tamRows, leads, company: { name: "Acme Telco", countries: ["Spain"] }, contact: { email: "d@acme.example" } });
  assert.equal(p.prospectId, "acmetelco-spain"); assert.equal(p.createProspect.country, "Spain"); assert.equal(p.createProspect.source, C.INBOUND_SOURCE);
  assert.equal(p.createProspect.website, "https://acme.example"); assert.equal(p.createProspect.hqCountry, "United Kingdom");
  p = C.planInbound({ prospects: tamRows, leads, company: { name: "Zed Ltd", countries: [] }, contact: { email: "z@zed.example" } });
  assert.equal(p.prospectId, "zedltd"); assert.equal(p.createProspect.country, "");
  p = C.planInbound({ prospects: tamRows, leads, company: { name: "Acme Telco", countries: ["UK"] }, contact: { email: "pat@amazon.com" } });
  assert.equal(p.kind, "aws"); assert.equal(p.prospectId, "aws"); assert.equal(p.createProspect, null);
  p = C.planInbound({ prospects: [], leads: [], company: { name: "Amazon Web Services" }, contact: { email: "x@gmail.com" } });
  assert.equal(p.kind, "aws"); assert.equal(p.createProspect.name, "AWS");
  assert.equal(C.planInbound({ prospects: [], leads: [], company: { name: "!!!" }, contact: null }).kind, "none");
  // a test lead is never the company's lead
  const testOnly = [normaliseLead("t1", { company: { name: "Acme Telco" }, prospectId: "acme-uk", test: true })];
  assert.equal(C.planInbound({ prospects: tamRows, leads: testOnly, company: { name: "Acme Telco", countries: ["UK"] }, contact: null }).lead, null);
});
t("contacts keep an email; AWS contacts merge on email and keep the newest 30", () => {
  const r = C.prospectFromInput({ name: "A", country: "UK", contacts: [{ name: "Pat", role: "AM", email: "Pat@Amazon.com" }, { name: "Bad", email: "nope" }] });
  assert.ok(r.errors.some((e) => /email/.test(e)));
  const ok = C.prospectFromInput({ name: "A", country: "UK", contacts: [{ name: "Pat", role: "AM", email: "Pat@Amazon.com" }] });
  assert.deepEqual(ok.fields.contacts, [{ name: "Pat", role: "AM", lastContact: "", email: "pat@amazon.com" }]);
  assert.equal(C.normaliseProspect("x", { contacts: [{ name: "Pat", email: "pat@amazon.com" }] }).contacts[0].email, "pat@amazon.com");
  let list = [];
  list = C.mergeContact(list, C.awsContactFrom({ name: "Pat", jobTitle: "AM", email: "pat@amazon.com" }, "2026-11-01"));
  list = C.mergeContact(list, C.awsContactFrom({ name: "Pat Lee", jobTitle: "", email: "PAT@amazon.com" }, "2026-11-10"));
  assert.deepEqual(list, [{ name: "Pat Lee", role: "AM", lastContact: "2026-11-10", email: "pat@amazon.com" }]);
  for (let i = 0; i < 40; i++) list = C.mergeContact(list, C.awsContactFrom({ name: `P${i}`, email: `p${i}@aws.com` }, "2026-11-10"));
  assert.equal(list.length, 30); assert.equal(list[29].name, "P39");
});
// ── AWS Partner Account Mapping (ticket U04K46GSsIEN5xQ4NyAp) ───────────────
const NOW = Date.UTC(2026, 10, 24, 9);
t("Account Mapping: propensity bands from words and scores, yes/no from AWS's wording", () => {
  assert.deepEqual(["High", "very high", "Medium", "moderate", "Low", "", "n/a"].map(C.propensityBand), ["high", "high", "medium", "medium", "low", "", ""]);
  assert.deepEqual([85, "70", "69", "40", "39", 0.9, "55%", 5].map(C.propensityBand), ["high", "high", "medium", "medium", "low", "high", "medium", "low"]);
  assert.deepEqual(["Yes", "eligible", "Matched", "No", "Not eligible", "Unmatched", "", "maybe"].map(C.readYesNo), [true, true, true, false, false, false, null, null]);
});
t("Account Mapping: the upload file carries the record id so results come back to the right record", () => {
  const rows = [mk("aldi-australia", { name: "ALDI", country: "Australia", website: "https://www.aldi.com.au/", awsAccountId: "123456789012" }), mk("x", { name: "=Evil", country: "UK" })];
  const lines = C.toAccountMappingCsv(rows).trim().split("\r\n");
  assert.equal(lines[0], "Record ID,Company name,Website,Domain,Country,AWS account ID");
  assert.equal(lines[1], "aldi-australia,ALDI,https://www.aldi.com.au/,aldi.com.au,Australia,123456789012");
  assert.equal(lines[2], "x,'=Evil,,,UK,");
});
t("Account Mapping: AWS's results are read by header aliases and unknown columns are reported", () => {
  const csv = "﻿Record ID,Customer Name,Matched AWS Account ID,Match Status,Propensity Score,Propensity Signals,Partner Greenfield Program Eligibility,Partner-led Sales Motion Eligibility,Region\r\n"
    + "aldi-australia,ALDI,1234-5678-9012,Matched,82,\"Cloud migration; Retail media\",Eligible,Not eligible,APJ\r\n"
    + ",Beta Stores,,No match,,,,,EMEA\r\n";
  const r = C.parseAccountMappingCsv(csv);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.unknownHeaders, ["Region"]);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0], { line: 2, recordId: "aldi-australia", name: "ALDI", website: "", country: "", awsAccountId: "123456789012", matched: true, propensityRaw: "82", propensity: "high", signals: ["Cloud migration", "Retail media"], greenfieldEligible: true, salesMotionEligible: false });
  assert.equal(r.rows[1].matched, false);
  assert.match(C.parseAccountMappingCsv("Foo,Bar\n1,2\n").errors[0], /no Record ID, Company name, Website or AWS account ID column/);
  assert.match(C.parseAccountMappingCsv("").errors[0], /empty/);
  // No match column: naming an AWS account means it was matched.
  assert.equal(C.parseAccountMappingCsv("Company name,AWS account ID\nALDI,123456789012\n").rows[0].matched, true);
});
t("Account Mapping: an import matches by id, AWS account, domain or name in the country, and stamps the sync date", () => {
  const rows = [
    mk("aldi-australia", { name: "ALDI", country: "Australia", website: "https://www.aldi.com.au" }),
    mk("aldi-germany", { name: "ALDI", country: "Germany", website: "https://www.aldi.de" }),
    mk("beta-uk", { name: "Beta Stores", country: "United Kingdom", awsAccountId: "210987654321" }),
    mk("gamma-fr", { name: "Gamma", country: "France", website: "https://gamma.example" }),
  ];
  const csv = "Record ID,Company name,Website,Country,AWS account ID,Propensity,Greenfield eligible\n"
    + "aldi-australia,ALDI,,,111111111111,High,Yes\n"
    + ",Beta,,,210987654321,Low,No\n"
    + ",,gamma.example,France,,Medium,\n"
    + ",ALDI,,,,Medium,\n"            // two ALDI records and no country: not guessed
    + ",ALDI,,Germany,,Low,\n"
    + ",Nobody,,,,High,\n";
  const plan = C.planAccountMappingImport(rows, C.parseAccountMappingCsv(csv), NOW);
  assert.deepEqual(plan.updates.map((u) => u.id), ["aldi-australia", "beta-uk", "gamma-fr", "aldi-germany"]);
  assert.deepEqual(plan.unmatched.map((u) => u.line), [5, 7]);
  const aldi = plan.updates[0].fields;
  assert.equal(aldi.awsAccountId, "111111111111", "AWS's account ID fills a blank one");
  assert.equal(plan.updates[1].fields.awsAccountId, undefined, "an existing account ID is never overwritten");
  assert.equal(aldi.awsMapping.lastSyncedAt.getTime(), NOW);
  assert.equal(aldi.awsMapping.source, "csv-import");
  const p = mk("aldi-australia", { name: "ALDI", country: "Australia", ...aldi });
  assert.deepEqual({ ...p.awsMapping }, { matched: true, awsAccountId: "111111111111", propensity: "high", propensityRaw: "High", signals: [], greenfieldEligible: true, salesMotionEligible: null, lastSyncedAtMs: NOW, source: "csv-import" });
});
t("Account Mapping: re-sync is due after 30 days or when never synced", () => {
  const at = (days) => mk("a", { name: "A", country: "UK", awsMapping: { matched: true, propensity: "high", lastSyncedAt: new Date(NOW - days * 864e5) } });
  assert.equal(C.isMappingStale(mk("a", { name: "A" }), NOW), true);
  assert.equal(C.isMappingStale(at(29), NOW), false);
  assert.equal(C.isMappingStale(at(31), NOW), true);
  assert.equal(C.MAPPING_STALE_DAYS, 30);
});
t("Account Mapping: filters by propensity (or not synced) and Greenfield eligibility", () => {
  const rows = [
    mk("a", { name: "A", country: "UK", awsMapping: { matched: true, propensity: "high", greenfieldEligible: true } }),
    mk("b", { name: "B", country: "UK", awsMapping: { matched: true, propensityRaw: "45", greenfieldEligible: false } }),
    mk("c", { name: "C", country: "UK" }),
  ];
  const ids = (f) => C.filterProspects(rows, f).map((p) => p.id).join();
  assert.equal(ids({ propensity: "high" }), "a");
  assert.equal(ids({ propensity: "medium" }), "b", "a stored score is banded");
  assert.equal(ids({ propensity: C.NOT_SYNCED }), "c");
  assert.equal(ids({ greenfield: "yes" }), "a");
  assert.equal(ids({ greenfield: "no" }), "b");
  assert.equal(ids({ greenfield: "unknown" }), "c");
  assert.ok(C.FILTER_KEYS.includes("propensity") && C.FILTER_KEYS.includes("greenfield"));
});
t("Account Mapping: awareness rank is propensity first, then priority, then stores; unsynced, unmatched and closed records are unranked", () => {
  const m = (propensity, extra = {}) => ({ matched: true, propensity, ...extra });
  const rows = [
    mk("low", { name: "Low", awsMapping: m("low"), priority: "high", storeCount: 9000 }),
    mk("high-small", { name: "High small", awsMapping: m("high"), priority: "medium", storeCount: 10 }),
    mk("high-prio", { name: "High prio", awsMapping: m("high"), priority: "high", storeCount: 5 }),
    mk("high-big", { name: "High big", awsMapping: m("high"), priority: "medium", storeCount: 500 }),
    mk("medium", { name: "Medium", awsMapping: m("medium") }),
    mk("none", { name: "None" }),
    mk("unmatched", { name: "Unmatched", awsMapping: m("high", { matched: false }) }),
    mk("gone", { name: "Gone", awsMapping: m("high"), status: "disqualified" }),
  ];
  const r = C.awarenessRanks(rows);
  assert.deepEqual([...r.entries()], [["high-prio", 1], ["high-big", 2], ["high-small", 3], ["medium", 4], ["low", 5]]);
  const csv = C.toCsv(rows).trim().split("\r\n");
  const head = csv[0].split(",");
  assert.equal(head[head.length - 1], "Awareness rank");
  for (const col of ["AWS match", "AWS propensity", "AWS signals", "Greenfield eligible", "Partner-led sales motion eligible", "AWS last synced"]) assert.ok(head.includes(col), col);
  assert.ok(csv[2].endsWith(",3"), "High small is third");
  assert.ok(csv[6].endsWith(","), "an unsynced record has no rank");
});
t("Account Mapping: a high-potential shared account is matched, High and eligible for a programme; the draft only describes it", () => {
  const base = { name: "ALDI", country: "Australia", industry: "Grocery & Supermarkets", storeCount: 600 };
  const hp = mk("a", { ...base, awsMapping: { matched: true, awsAccountId: "123456789012", propensity: "high", propensityRaw: "92", signals: ["Cloud migration"], greenfieldEligible: false, salesMotionEligible: true } });
  assert.equal(C.isHighPotential(hp), true);
  for (const m of [{ matched: false, propensity: "high", greenfieldEligible: true }, { matched: true, propensity: "medium", greenfieldEligible: true }, { matched: true, propensity: "high" }]) {
    assert.equal(C.isHighPotential(mk("b", { ...base, awsMapping: m })), false, JSON.stringify(m));
  }
  assert.equal(C.isHighPotential(mk("c", base)), false);
  const d = C.jointPlanningDraft(hp);
  assert.match(d, /^Subject: Joint account planning request: ALDI \(Australia\)/);
  assert.match(d, /matched it to an AWS account \(123456789012\) with high propensity to buy \(92\), and it is eligible for the Partner-led Sales Motion\./);
  assert.match(d, /AWS signals: Cloud migration\./);
  assert.match(d, /600 stores/);
  assert.ok(d.length <= C.MAPPING_LIMITS.draft);
  assert.deepEqual(C.normaliseJointPlanning({ status: "sent?", text: " Hi " }), { status: "draft", text: "Hi", draftedByEmail: "", draftedAtMs: 0, submittedAtMs: 0 });
  assert.equal(C.normaliseJointPlanning({ text: "" }), null);
});
{
  // The scheduled check (functions/account-mapping.js), against an in-memory db.
  const require = createRequire(import.meta.url);
  const { createAccountMappingCheck, EVERY_MS } = require("../functions/account-mapping.js");
  const docs = {
    a: { name: "A", country: "UK", awsMapping: { matched: true, propensity: "high", greenfieldEligible: true, lastSyncedAt: new Date(NOW - 2 * 864e5) } },
    b: { name: "B", country: "UK", awsMapping: { matched: true, propensity: "low", lastSyncedAt: new Date(NOW - 40 * 864e5) } },
    c: { name: "C", country: "UK" },
    d: { name: "D", country: "UK", status: "disqualified" },
  };
  const written = [];
  let config = null;
  const db = {
    collection(name) {
      if (name === "prospects") return { get: async () => ({ docs: Object.entries(docs).map(([id, data]) => ({ id, data: () => data })) }), doc: () => { throw new Error("must not write a prospect"); } };
      assert.equal(name, "consoleConfig");
      return { doc: (id) => { assert.equal(id, "accountMapping"); return { get: async () => ({ exists: !!config, data: () => config }), set: async (v, o) => { written.push([v, o]); config = { ...(config || {}), ...v }; } }; } };
    },
  };
  let now = NOW;
  const job = createAccountMappingCheck({ db, now: () => now, logger: { info() {} } });
  const s = await job.runIfDue();
  assert.equal(s.total, 3); assert.equal(s.neverSynced, 1); assert.equal(s.stale, 1); assert.equal(s.due, 2);
  assert.equal(s.matched, 2); assert.equal(s.highPotential, 1); assert.equal(s.staleDays, 30);
  assert.deepEqual(s.dueIds, ["b", "c"]);
  assert.equal(s.lastImportAt.getTime(), NOW - 2 * 864e5);
  assert.deepEqual(written[0][1], { merge: true });
  now = NOW + EVERY_MS - 1;
  assert.deepEqual(await job.runIfDue(), { skipped: "not due" }, "once a day");
  now = NOW + EVERY_MS;
  assert.equal((await job.runIfDue()).due, 2);
  assert.equal(written.length, 2);
  console.log("  ok  the daily Account Mapping check (functions/account-mapping.js)"); n++;
}

// ── Walkthrough logo lookup (5P5gRTqU6Sw8FchFaClj) ──────────────────────────
t("companyMatchKey drops trailing legal words and a trailing country, whole-word and repeatedly; companyKey is unchanged", () => {
  const cases = { "Coles Supermarkets Pty Ltd": "colessupermarkets", "7-Eleven Australia": "7eleven", "7-Eleven": "7eleven", "Woolworths Group Limited": "woolworths", "Woolworths Group": "woolworths",
    "Acme Holdings PLC": "acme", "Acme GmbH": "acme", "Acme Corp.": "acme", "Acme Inc": "acme", "Acme UK Ltd": "acme", "Acme New Zealand": "acme", "Acme Co": "acme",
    "Bank of Ireland": "bankofireland", "Air New Zealand": "airnewzealand", "Post Group": "postgroup", "Group": "group", "Ltd": "ltd", "Costco": "costco", "Coca-Cola Company": "cocacola" };
  for (const [name, key] of Object.entries(cases)) assert.equal(C.companyMatchKey(name), key, name);
  assert.equal(C.companyKey("Coles Supermarkets Pty Ltd"), "colessupermarketsptyltd", "ids and de-duplication keep the strict key");
});
t("alternative names and email domains: cleaned, de-duplicated, limited, and never a free mail provider or a bare suffix", () => {
  const e = [];
  assert.deepEqual(C.parseAltNames("Coles,  Coles  Group ; coles, Coles Supermarkets", e, "Coles Supermarkets"), ["Coles", "Coles Group"]); assert.deepEqual(e, []);
  assert.deepEqual(C.parseEmailDomains(["@Coles.com.au", "https://www.colesgroup.com.au/about", "coles.com.au", "mail.coles.com.au."], e), ["coles.com.au", "colesgroup.com.au", "mail.coles.com.au"]); assert.deepEqual(e, []);
  for (const bad of ["not a host", "localhost", "com.au", "co.uk", "gmail.com", "a@b"]) { const x = []; C.parseEmailDomains([bad], x); assert.equal(x.length, 1, bad); }
  const many = []; assert.equal(C.parseAltNames(Array.from({ length: 25 }, (_, i) => `N${i}`), many).length, 20); assert.equal(many.length, 1);
  const long = []; C.parseAltNames(["z".repeat(81)], long); assert.equal(long.length, 1);
  assert.deepEqual(C.parseEmailDomains(["gmail.com", "nope"]), [], "without an errors list bad entries are dropped (the research agent)");
  const r = C.prospectFromInput({ name: "Coles Supermarkets", country: "Australia", altNames: "Coles", emailDomains: "colesgroup.com.au" });
  assert.deepEqual([r.fields.altNames, r.fields.emailDomains], [["Coles"], ["colesgroup.com.au"]]);
  assert.deepEqual(C.prospectFromInput({ notes: "x" }, mk("p", { name: "A", country: "UK", altNames: ["B"], emailDomains: ["a.example"] })).fields.altNames, ["B"], "an edit that doesn't send them keeps them");
  assert.deepEqual(C.prospectFromInput({ name: "A", country: "UK", emailDomains: "gmail.com" }).errors.length, 1);
  assert.deepEqual([mk("x", {}).altNames, mk("x", {}).emailDomains], [[], []], "an older record reads empty lists");
  assert.equal(C.filterProspects([mk("x", { name: "Coles Supermarkets", altNames: ["Coles Group"] })], { q: "coles group" }).length, 1, "the search finds an alternative name");
});
t("countryFromDomain reads a country-code domain; generic domains name no country", () => {
  assert.deepEqual(["coles.com.au", "tesco.co.uk", "acme.de", "acme.com", "acme.io", ""].map(C.countryFromDomain), ["Australia", "United Kingdom", "Germany", "", "", ""]);
});
t("matchProspect (inbound) matches emailDomains like the website, but never a looser name", () => {
  const rows = [mk("coles", { name: "Coles Supermarkets", country: "Australia", website: "https://www.coles.com.au", altNames: ["Coles"], emailDomains: ["colesgroup.com.au"] })];
  assert.equal(C.matchProspect(rows, { name: "Anything", email: "team@colesgroup.com.au", country: "Australia" }).prospect.id, "coles");
  assert.equal(C.matchProspect(rows, { name: "Anything", email: "team@stores.colesgroup.com.au", country: "Australia" }).prospect.id, "coles", "subdomains included");
  assert.equal(C.matchProspect(rows, { name: "Coles", email: "", country: "Australia" }).prospect, null, "an alternative name never merges an inbound lead");
  assert.equal(C.matchProspect(rows, { name: "Coles Supermarkets Pty Ltd", email: "", country: "Australia" }).prospect, null, "nor does a name without its suffixes");
});
t("matchBrand ranks email domain, then exact name, alternative name, stripped name; ambiguity answers nothing", () => {
  const a = mk("a", { name: "Northwind", country: "United Kingdom", createdAt: 2 });
  const b = mk("b", { name: "Northwind Ltd", country: "United Kingdom", altNames: ["NW"] });
  assert.equal(C.matchBrand([a, b], { name: "Northwind" }).record.id, "a");
  assert.equal(C.matchBrand([a, b], { name: "Northwind" }).how, "name");
  assert.equal(C.matchBrand([b], { name: "Northwind PLC" }).how, "name without suffixes");
  assert.equal(C.matchBrand([a, b], { name: "NW" }).how, "alternative name");
  assert.equal(C.matchBrand([a, b], { name: "Northwind Holdings" }), null, "two companies strip to northwind");
  const a2 = mk("a2", { name: "Northwind", country: "Australia" });
  assert.equal(C.matchBrand([a, a2], { name: "Northwind Pty Ltd", email: "team@northwind.com.au" }).record.id, "a2", "the same company in two countries: the visitor's country first");
  assert.equal(C.matchBrand([a, a2], { name: "Northwind", country: "France", countryFilter: true }), null, "the TAM lookup keeps to the country sent");
  assert.equal(C.matchBrand([a], { name: "", email: "x@gmail.com" }), null);
});
console.log(`${n} passed (with inbound matching)`);
