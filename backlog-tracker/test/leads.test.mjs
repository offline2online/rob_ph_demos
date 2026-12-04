// Unit tests for Promote › Leads: public/js/leads-core.js (the rules the page
// and the MCP tools share) and its generated CommonJS copy.   node leads.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import * as L from "../public/js/leads-core.js";
import * as PC from "../public/js/prospects-core.js";
import * as F from "../public/js/funding-core.js";
import { buildCopy } from "./leads-core-copy.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
import * as P from "../public/js/industry-palette.js";
const t = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

t("the stages are the pipeline in order, ending in Closed Won and Lost", () => {
  assert.deepEqual(L.STAGES.map((s) => s.label), ["Lead", "Hot Lead", "Demo", "Post-demo", "Closed Won", "Lost"]);
  assert.equal(L.DEFAULT_STAGE, "lead");
});
t("the buying roles are the five the spec names", () => {
  assert.deepEqual(L.BUYING_ROLES.map((r) => r.label), ["Decision maker", "Champion", "Influencer", "Technical evaluator", "Procurement"]);
});
t("a complete form becomes a lead; blank contact rows are ignored", () => {
  const r = L.leadFromForm({
    name: " Acme Retail ", website: "acme.example", industry: "Grocery", countries: "UK, France; uk", storeCount: "1,200",
    contacts: [{ name: "Jo Bloggs", jobTitle: "CTO", buyingRole: "decision-maker", email: "jo@acme.example", linkedin: "linkedin.com/in/jo" }, { name: "", email: "" }],
    stage: "lead", source: "Website form", assignee: "Sam@PH.com",
  });
  assert.deepEqual(r.errors, []);
  assert.equal(r.fields.company.name, "Acme Retail");
  assert.equal(r.fields.company.website, "https://acme.example");
  assert.deepEqual(r.fields.company.countries, ["UK", "France"]);
  assert.equal(r.fields.company.storeCount, 1200);
  assert.equal(r.fields.contacts.length, 1);
  assert.equal(r.fields.contacts[0].linkedin, "https://linkedin.com/in/jo");
  assert.equal(r.fields.assignee, "sam@ph.com");
  assert.equal(r.fields.source, "Website form");
});
t("a missing name, a bad stage, role, email or store count are each refused", () => {
  const r = L.leadFromForm({ name: "", storeCount: "lots", stage: "won-ish", contacts: [{ name: "A", email: "nope", buyingRole: "boss" }] });
  assert.equal(r.errors.length, 5);
  assert.ok(r.errors.some((e) => /Company name/.test(e)) && r.errors.some((e) => /Store count/.test(e)) && r.errors.some((e) => /stage/.test(e)));
  assert.equal(L.leadFromForm({ name: "X", contacts: [{ jobTitle: "CFO" }] }).errors[0], "Contact 1 needs a name.");
});
t("AWS account ID on the company and each contact: 12 digits, tidied, optional, refused otherwise", () => {
  const r = L.leadFromForm({ name: "Acme", awsAccountId: "1234-5678-9012", contacts: [{ name: "Jo", awsAccountId: "210987654321" }, { name: "Sam" }] });
  assert.deepEqual(r.errors, []);
  assert.equal(r.fields.company.awsAccountId, "123456789012");
  assert.deepEqual(r.fields.contacts.map((c) => c.awsAccountId), ["210987654321", ""]);
  assert.equal(L.normaliseLead("l", { company: { name: "Acme", awsAccountId: "123456789012" }, contacts: [{ name: "Jo", awsAccountId: "210987654321" }] }).contacts[0].awsAccountId, "210987654321");
  assert.equal(L.leadFromForm({ name: "Acme", awsAccountId: "12" }).errors.length, 1);
  assert.equal(L.leadFromForm({ name: "Acme", contacts: [{ name: "Jo", awsAccountId: "abc" }] }).errors.length, 1);
  assert.equal(L.leadFromForm({ name: "Acme", contacts: [{ awsAccountId: "123456789012" }] }).errors[0], "Contact 1 needs a name.", "a row with only an account ID is not blank");
});
t("a stored contact keeps its enrichment through a form round trip", () => {
  const e = { at: "2026-11-05", source: "tech-stack", added: ["email"] };
  const r = L.leadFromForm({ name: "X", contacts: [{ id: "c9", name: "Jo", enrichment: e }] });
  assert.deepEqual(r.fields.contacts[0].enrichment, e);
  assert.equal(r.fields.contacts[0].id, "c9");
});
t("normaliseLead copes with a document missing most fields", () => {
  const l = L.normaliseLead("a", { company: { name: "Z" }, stage: "nonsense" });
  assert.equal(l.stage, "lead"); assert.deepEqual(l.contacts, []); assert.equal(l.company.storeCount, null); assert.equal(l.customerAccount, null);
});
t("groupByStage fills every lane, newest change first", () => {
  const mk = (id, stage, ms) => L.normaliseLead(id, { company: { name: id }, stage, updatedAt: ms });
  const lanes = L.groupByStage([mk("a", "demo", 1), mk("b", "demo", 5), mk("c", "closed-lost", 2)]);
  assert.deepEqual(Object.keys(lanes), L.STAGE_KEYS);
  assert.deepEqual(lanes.demo.map((l) => l.id), ["b", "a"]);
  assert.equal(lanes["hot-lead"].length, 0);
});
t("converting needs an account and lands in Closed Won", () => {
  assert.ok(L.conversionFields({}).error);
  assert.deepEqual(L.conversionFields({ name: "Acme Ltd", id: "acc_1" }).fields, { stage: "closed-won", customerAccount: { id: "acc_1", name: "Acme Ltd" } });
});
t("enrichment fills blanks and never overwrites what a person typed", () => {
  const m = L.mergeCompanyEnrichment({ name: "A", industry: "Grocery", countries: ["UK"], storeCount: 10, website: "https://a.example" }, { industry: "Retail", countries: ["uk", "France"], storeCount: 99 });
  assert.equal(m.company.industry, "Grocery"); assert.equal(m.company.storeCount, 10);
  assert.deepEqual(m.company.countries, ["UK", "France"]); assert.deepEqual(m.changed, ["countries"]);
  const blank = L.mergeCompanyEnrichment({ name: "A", industry: "", countries: [], storeCount: null }, { industry: "Retail", storeCount: 40 });
  assert.deepEqual(blank.changed.sort(), ["industry", "storeCount"]);
});
t("a website submission maps onto the lead form: source website, page and industry kept, test flag read", () => {
  const r = L.leadFromWebsite({ company: "Acme", email: "jo@acme.example", page: "/retail/", pageIndustry: "Retail", test: "1" });
  assert.deepEqual(r.errors, []);
  assert.equal(r.test, true);
  assert.equal(r.fields.source, "website"); assert.equal(r.fields.stage, "lead");
  assert.equal(r.fields.sourcePage, "/retail/"); assert.equal(r.fields.sourceIndustry, "Retail");
  assert.equal(L.leadFromWebsite({ company: "Acme", email: "jo@acme.example" }).test, false);
  const s = L.leadFromWebsite({ company: "Acme", email: "jo@acme.example", sourceLabel: "x".repeat(200), sourceDetail: " Personalisation " });
  assert.equal(s.fields.sourceLabel.length, 120); assert.equal(s.fields.sourceDetail, "Personalisation");
  assert.deepEqual([L.normaliseLead("a", {}).sourceLabel, L.normaliseLead("a", {}).websiteActivity], ["", []]);
  assert.equal(L.normaliseLead("a", { company: { name: "A" }, test: true }).test, true);
  assert.ok(L.leadFromWebsite({ email: "jo@acme.example" }).errors.length);
});
t("industry palette: aliases, source-industry fallback, grey for none, AA contrast in both themes", () => {
  const key = (lead) => P.leadIndustryEntry(lead).key;
  assert.equal(P.industryEntry("TELCO").key, "telco");
  assert.equal(P.industryEntry("Telco retail").key, "telco");
  assert.equal(P.industryEntry("Fuel").key, "convenience-fuel");
  assert.equal(P.industryEntry("convenience stores").key, "convenience-fuel");
  assert.equal(P.industryEntry("Retail Media").key, "retail-media");
  assert.equal(P.industryEntry("Quick service restaurants").key, "qsr");
  assert.equal(P.industryEntry("Retail").key, "other");
  assert.equal(P.industryEntry("").key, "other");
  assert.equal(key({ company: { industry: "Pharmacy" }, sourceIndustry: "Telco" }), "pharmacy", "own industry wins");
  assert.equal(key({ company: { industry: "" }, sourceIndustry: "telco" }), "telco", "falls back to the source industry");
  assert.equal(key({ company: { industry: "" }, sourceIndustry: "" }), "other");
  assert.equal(P.industryChipText({ company: { industry: "" }, sourceIndustry: "" }), "Other / not set");
  for (const e of [...P.INDUSTRIES, P.OTHER_INDUSTRY]) for (const th of ["light", "dark"]) {
    assert.ok(P.contrastRatio(e[th].fg, e[th].bg) >= 4.5, `${e.key} ${th} chip text contrast`);
  }
  assert.equal(new Set([...P.INDUSTRIES, P.OTHER_INDUSTRY].map((e) => e.light.bar)).size, P.INDUSTRIES.length + 1, "each industry has its own colour");
});
t("functions/leads-core.js is the generated copy of the page's leads-core.js", () => {
  const have = fs.readFileSync(path.join(here, "..", "functions", "leads-core.js"), "utf8");
  assert.equal(have, buildCopy(fs.readFileSync(path.join(here, "..", "public", "js", "leads-core.js"), "utf8")), "run: node test/leads-core-copy.mjs --write");
  const cjs = createRequire(import.meta.url)("../functions/leads-core.js");
  assert.deepEqual(cjs.STAGE_KEYS, L.STAGE_KEYS);
});
console.log(`${n} passed`);
t("mergeInbound adds new contacts once, fills blanks and counts every arrival", () => {
  const cur = L.normaliseLead("l1", { company: { name: "Acme", website: "", countries: ["UK"] }, contacts: [{ id: "a", name: "Jo", email: "jo@acme.example" }], websiteActivity: [{ at: "x" }] });
  assert.equal(cur.inboundCount, 1, "an older lead counts its website submissions");
  const m = L.mergeInbound(cur, { company: { website: "https://acme.example", countries: ["France"], storeCount: 10 } }, [{ id: "b", name: "Sam", email: "sam@acme.example" }, { id: "c", name: "Jo again", email: "JO@acme.example" }]);
  assert.deepEqual(m.contacts.map((c) => c.name), ["Jo", "Sam"]); assert.equal(m.added, 1);
  assert.equal(m.inboundCount, 2); assert.equal(m.company.website, "https://acme.example"); assert.deepEqual(m.company.countries, ["UK", "France"]); assert.equal(m.company.storeCount, 10);
  assert.equal(L.inboundLabel({ inboundCount: 2 }), "2 inbound"); assert.equal(L.inboundLabel({ inboundCount: 0 }), "");
  assert.equal(L.normaliseLead("x", { inboundCount: 5 }).inboundCount, 5);
});
t("a lane lists ranked leads first in rank order, then unranked ones newest first", () => {
  const mk = (id, rank, updatedAt) => L.normaliseLead(id, { company: { name: id }, stage: "lead", rank, updatedAt });
  const lanes = L.groupByStage([mk("old", undefined, 1000), mk("new", undefined, 5000), mk("second", 20), mk("first", -5)]);
  assert.deepEqual(lanes.lead.map((l) => l.id), ["first", "second", "new", "old"]);
  assert.equal(L.normaliseLead("x", { rank: "3" }).rank, null, "a non-number rank is ignored");
  assert.equal(L.normaliseLead("x", { rank: 7 }).rank, 7);
});
t("planLaneOrder: between two ranked neighbours it is one midpoint write", () => {
  const lane = [{ id: "a", rank: 1024 }, { id: "b", rank: 2048 }, { id: "c", rank: 3072 }];
  assert.deepEqual(L.planLaneOrder(lane, "c", 1), [{ id: "c", rank: 1536 }], "c moves between a and b");
  assert.deepEqual(L.planLaneOrder(lane, "c", 0), [{ id: "c", rank: 0 }], "to the top");
  assert.deepEqual(L.planLaneOrder(lane, "a", 2), [{ id: "a", rank: 4096 }], "to the bottom");
  assert.deepEqual(L.planLaneOrder(lane, "x", 1), [{ id: "x", rank: 1536 }], "a card from another lane");
  assert.deepEqual(L.planLaneOrder(lane, "b", 1), [], "dropped where it already is: nothing to write");
});
t("planLaneOrder: an unranked lane (or no room left) is renumbered in its new order", () => {
  const lane = [{ id: "a", rank: null }, { id: "b", rank: null }, { id: "c", rank: null }];
  assert.deepEqual(L.planLaneOrder(lane, "c", 0), [{ id: "c", rank: 1024 }, { id: "a", rank: 2048 }, { id: "b", rank: 3072 }]);
  const tight = [{ id: "a", rank: 1 }, { id: "b", rank: 1 + 1e-9 }, { id: "c", rank: 5 }];
  const w = L.planLaneOrder(tight, "c", 1);
  assert.deepEqual(w, [{ id: "a", rank: 1024 }, { id: "c", rank: 2048 }, { id: "b", rank: 3072 }]);
  assert.deepEqual(L.planLaneOrder([], "z", 4), [{ id: "z", rank: 0 }], "an empty lane");
});
t("topRank puts a lead above every ranked lead in the lane", () => {
  assert.equal(L.topRank([{ id: "a", rank: 100 }, { id: "b", rank: null }], "z"), 100 - L.RANK_STEP);
  assert.equal(L.topRank([{ id: "b", rank: null }], "z"), 0);
});
// ── AWS funding on the lead card (public/js/funding-core.js, ticket O37hnP69Cnn8N32HpHot) ──
t("funding: a check is suggested at Hot Lead or with an ACE opportunity, never for an operator or a lost lead", () => {
  assert.deepEqual(F.fundingSuggestion({ stage: "lead" }, null), { show: false, suggested: false, reason: "" });
  assert.deepEqual(F.fundingSuggestion({ stage: "hot-lead" }, null), { show: true, suggested: true, reason: "Hot Lead" });
  assert.deepEqual(F.fundingSuggestion({ stage: "lead", aceOpportunityId: "O123" }, null), { show: true, suggested: true, reason: "ACE opportunity" });
  assert.equal(F.fundingSuggestion({ stage: "closed-lost", aceOpportunityId: "O1" }, null).show, false);
  assert.equal(F.fundingSuggestion({ stage: "hot-lead", leadType: "operator" }, null).show, false);
  const checked = F.normaliseFunding({ checkedAt: "2026-11-24T01:00:00Z", programs: [] });
  assert.deepEqual(F.fundingSuggestion({ stage: "hot-lead" }, checked), { show: true, suggested: false, reason: "Hot Lead" }, "already checked: no prompt");
  assert.equal(F.fundingSuggestion({ stage: "closed-won" }, checked).show, true, "a checked lead keeps its section");
  assert.equal(L.normaliseLead("x", { company: { name: "A" }, aceOpportunityId: "O9" }).aceOpportunityId, "O9");
});
t("funding: programmes are ordered POC, Innovation Sandbox, MAP, other; budget only when AWS returned it", () => {
  const f = F.normaliseFunding({ checkedAt: "2026-11-24T01:00:00Z", pendingApprovals: 2, programs: [
    { key: "other", name: "Partner Opportunity Acceleration", eligible: null },
    { key: "map", name: "MAP", eligible: false, reason: "No migration in scope" },
    { key: "sandbox", name: "Innovation Sandbox credits", eligible: true, estimatedAmount: 5000, currency: "USD", budgetAvailable: null },
    { key: "poc", name: "POC funding", eligible: true, estimatedAmount: 25000, currency: "USD", budgetAvailable: 80000 },
  ] });
  assert.deepEqual(f.programs.map((p) => p.key), ["poc", "sandbox", "map", "other"]);
  const poc = F.programView(f.programs[0], f);
  assert.equal(poc.tone, "green"); assert.equal(poc.label, "Eligible");
  assert.match(poc.detail, /^Agent estimate US\$25,000 · Budget available US\$80,000$/);
  assert.equal(poc.draft, "Draft waits for an admin's approval");
  const sb = F.programView(f.programs[1], f);
  assert.doesNotMatch(sb.detail, /Budget/, "no budget line when none was returned");
  assert.equal(F.programView(f.programs[2], f).tone, "red"); assert.equal(F.programView(f.programs[2], f).draft, "", "MAP is checked, not drafted");
  assert.equal(F.programView(f.programs[3], f).label, "Unclear");
  const drafted = F.normaliseFunding({ checkedAt: "x", programs: [{ key: "poc", name: "POC funding", eligible: true, draftId: "ba-1" }] });
  assert.equal(F.programView(drafted.programs[0], drafted).draft, "Draft ba-1: submit it in Partner Central");
});
t("funding: once the POC is approved the claim sign-off document is due", () => {
  assert.equal(F.claimDue(null), false);
  assert.equal(F.claimDue(F.normaliseFunding({ pocApproved: null })), false);
  const f = F.normaliseFunding({ pocApproved: { at: "2026-11-24T02:00:00Z", by: "owner@example.com", amount: 25000, currency: "USD", reference: "FR-1" } });
  assert.equal(F.claimDue(f), true); assert.equal(f.pocApproved.reference, "FR-1"); assert.equal(F.CLAIM_SKILL, "aws-ace-poc-claim");
});

// ── Alternative names and email domains on a lead's company (5P5gRTqU6Sw8FchFaClj) ──
t("a lead's company takes altNames and emailDomains with the same rules as Prospects (TAM); empty lists are left out", () => {
  const inputs = [["Coles", "Coles Group", "coles", "x".repeat(81), ...Array.from({ length: 22 }, (_, i) => `Name ${i}`)], "Woolies; Woolworths"];
  for (const v of inputs) { const a = [], b = []; assert.deepEqual(L.parseAltNames(v, a, "Coles Supermarkets"), PC.parseAltNames(v, b, "Coles Supermarkets")); assert.deepEqual(a, b); }
  const doms = [["@Coles.com.au", "https://www.colesgroup.com.au/x", "gmail.com", "com.au", "nope", ...Array.from({ length: 22 }, (_, i) => `d${i}.example`)], "a.example b.example"];
  for (const v of doms) { const a = [], b = []; assert.deepEqual(L.parseEmailDomains(v, a), PC.parseEmailDomains(v, b)); assert.deepEqual(a, b); }
  const r = L.leadFromForm({ name: "Woolworths Group", altNames: "Woolies, Woolworths", emailDomains: "woolworths.com.au, @woolworthsgroup.com.au" });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fields.company.altNames, ["Woolies", "Woolworths"]); assert.deepEqual(r.fields.company.emailDomains, ["woolworths.com.au", "woolworthsgroup.com.au"]);
  const plain = L.leadFromForm({ name: "Acme" }).fields.company;
  assert.ok(!("altNames" in plain) && !("emailDomains" in plain), "no empty lists written");
  assert.equal(L.leadFromForm({ name: "Acme", emailDomains: "hotmail.com" }).errors.length, 1);
  const n0 = L.normaliseLead("x", { company: { name: "Acme" } });
  assert.deepEqual([n0.company.altNames, n0.company.emailDomains], [[], []]);
});
console.log(`${n} passed (with inbound merge)`);
