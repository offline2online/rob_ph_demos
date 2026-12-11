// public/js/licences-core.js — Promote › License Manager's rules: reading the
// GetAgreementContacts answer, linking a licence to Prospects (TAM) and Leads,
// the review queue and the won-lead rows. Pure functions, no DOM.
// Run: node test/licences.test.mjs
import assert from "node:assert/strict";
import {
  normaliseAgreementContacts, buyerOf, normaliseLicence, emailFormatDomains, companyDomainIndex,
  matchLicence, buildRows, reviewQueue, summary, onboardingOf, syncStatusView, MATCH,
  normaliseLicenceTerms, joinLicenceTerms, licenceTermsView, trialEndsView, entitlementText,
  buildAccountRows, accountSummary, filterAccountRows, licenceStateOf, isActiveLicence, normaliseAwsAccount, PH_OWN_ACCOUNT, PH_OWN_LABEL, LICENCE_STATE_LABELS,
} from "../public/js/licences-core.js";
import { normaliseProspect } from "../public/js/prospects-core.js";
import { normaliseLead } from "../public/js/leads-core.js";

const prospect = (id, d) => normaliseProspect(id, { status: "new", ...d });
const PROSPECTS = [
  prospect("acme-united-kingdom", { name: "Acme Retail", country: "United Kingdom", website: "https://www.acme-retail.example", leadId: "prospect-acme-united-kingdom" }),
  prospect("acme-germany", { name: "Acme Retail", country: "Germany", website: "acme-retail.example" }),
  prospect("globex-australia", { name: "Globex", country: "Australia", website: "globex.example", awsAccountId: "111122223333" }),
  prospect("initech-united-states", { name: "Initech", country: "United States", website: "initech.example" }),
  prospect("aws", { name: "AWS", country: "United States", website: "aws.example" }),
];
const LEADS = [
  normaliseLead("prospect-acme-united-kingdom", { company: { name: "Acme Retail", countries: ["United Kingdom"] }, stage: "closed-won", prospectId: "acme-united-kingdom", contacts: [{ name: "Ann", email: "ann@acme-retail.example" }] }),
  normaliseLead("prospect-umbrella", { company: { name: "Umbrella", countries: ["France"], awsAccountId: "999988887777" }, stage: "closed-won", prospectId: "umbrella-france", contacts: [{ name: "Ula", email: "ula@umbrella.example" }] }),
  normaliseLead("prospect-hooli", { company: { name: "Hooli", countries: ["United States"] }, stage: "closed-won", contacts: [{ name: "Hal", email: "hal@hooli.example" }] }),
  normaliseLead("prospect-test", { company: { name: "Test Co" }, stage: "closed-won", test: true }),
];
const lic = (id, d) => normaliseLicence(id, { agreementId: id, ...d });
const raw = (contacts) => JSON.stringify({ agreementContacts: contacts });

// ── GetAgreementContacts, read defensively ──
assert.deepEqual(normaliseAgreementContacts(raw([{ name: "Ann Smith", emailAddress: "Ann@Acme-Retail.example", companyName: "Acme Retail", country: "GB" }])),
  [{ name: "Ann Smith", email: "ann@acme-retail.example", company: "Acme Retail", country: "GB", role: "" }]);
assert.deepEqual(normaliseAgreementContacts({ Contacts: [{ FirstName: "Bo", LastName: "Li", EmailAddress: "bo@x.example", CompanyName: "X", CountryCode: "AU", ContactType: "Buyer" }] }),
  [{ name: "Bo Li", email: "bo@x.example", company: "X", country: "AU", role: "Buyer" }], "PascalCase and first/last names");
assert.deepEqual(normaliseAgreementContacts({ email: "c@y.example", company: "Y" }).map((c) => c.email), ["c@y.example"], "an answer that is one contact");
assert.deepEqual(normaliseAgreementContacts([{ email: "d@z.example" }]).map((c) => c.email), ["d@z.example"], "an answer that is a list");
assert.deepEqual(normaliseAgreementContacts("not json"), []);
assert.deepEqual(normaliseAgreementContacts(""), []);
assert.deepEqual(normaliseAgreementContacts({ contacts: [{}, null, { role: "x" }] }), [], "empty contacts are dropped");
assert.equal(buyerOf([{ email: "a@gmail.com" }, { email: "b@acme-retail.example" }]).email, "b@acme-retail.example", "a business address is preferred");
assert.equal(buyerOf([]), null);

// ── Email formats on a company profile ──
assert.deepEqual(emailFormatDomains(["first.last@Initech.example", "{first}@initech.example", "@corp.initech.example", "initech-mail.example", "junk", ""]),
  ["initech.example", "corp.initech.example", "initech-mail.example"]);
const companies = [{ id: "initech", data: { name: "Initech", profile: { emailFormats: ["first.last@initech-mail.example"] } } }];
assert.deepEqual(companyDomainIndex(companies).get("initech"), ["initech-mail.example"]);

// ── Matching ──
const ctx = { prospects: PROSPECTS, leads: LEADS.filter((l) => !l.test), domainIndex: companyDomainIndex(companies) };

// Name and business email domain, in the buyer's country: linked, with that record's lead.
let m = matchLicence(lic("agmt-acme", { contactsRaw: raw([{ name: "Ann", email: "ann@acme-retail.example", companyName: "ACME retail Ltd", country: "Germany" }]) }), ctx);
assert.equal(m.status, MATCH.review, "'ACME retail Ltd' is not the same company key as 'Acme Retail': name doesn't match, domain only");
m = matchLicence(lic("agmt-acme", { contactsRaw: raw([{ name: "Ann", email: "ann@uk.acme-retail.example", companyName: "Acme Retail", country: "United Kingdom" }]) }), ctx);
assert.equal(m.status, MATCH.linked);
assert.equal(m.prospect.id, "acme-united-kingdom", "the buyer's country picks the country record (a subdomain counts)");
assert.equal(m.how, "Company name and email domain");
assert.equal(m.lead.id, "prospect-acme-united-kingdom", "the TAM record's lead");
m = matchLicence(lic("agmt-acme-de", { contactsRaw: raw([{ email: "jo@acme-retail.example", companyName: "Acme Retail", country: "Germany" }]) }), ctx);
assert.equal(m.prospect.id, "acme-germany");
assert.equal(m.lead, null, "no lead on the German record");

// An email format on the company profile counts as the company's domain.
m = matchLicence(lic("agmt-initech", { contactsRaw: raw([{ email: "pat.lee@initech-mail.example", companyName: "Initech" }]) }), ctx);
assert.equal(m.status, MATCH.linked);
assert.equal(m.prospect.id, "initech-united-states");

// The buyer's AWS account ID on a TAM record, then on a lead.
m = matchLicence(lic("agmt-globex", { awsAccountId: "111122223333", contactsRaw: raw([{ email: "x@gmail.com", companyName: "Someone else" }]) }), ctx);
assert.equal(m.status, MATCH.linked);
assert.equal(m.prospect.id, "globex-australia");
assert.equal(m.how, "AWS account ID");

// Name only, domain only and nothing: the review queue, with suggestions.
m = matchLicence(lic("agmt-name", { contactsRaw: raw([{ email: "someone@gmail.com", companyName: "Globex" }]) }), ctx);
assert.equal(m.status, MATCH.review);
assert.deepEqual(m.suggestions.map((s) => [s.prospect.id, s.how]), [["globex-australia", "Company name only"]]);
m = matchLicence(lic("agmt-domain", { contactsRaw: raw([{ email: "it@initech.example", companyName: "Initech Holdings" }]) }), ctx);
assert.equal(m.status, MATCH.review);
assert.deepEqual(m.suggestions.map((s) => s.how), ["Email domain only"]);
m = matchLicence(lic("agmt-none", { contactsRaw: raw([{ email: "a@nowhere.example", companyName: "Nowhere" }]) }), ctx);
assert.equal(m.status, MATCH.review);
assert.equal(m.how, "No TAM company found");
assert.deepEqual(m.suggestions, []);
m = matchLicence(lic("agmt-aws", { contactsRaw: raw([{ email: "x@aws.example", companyName: "AWS" }]) }), ctx);
assert.equal(m.status, MATCH.review, "the AWS record is never a customer");

// A person's link wins over everything, and a link to a record that's gone falls back.
m = matchLicence(lic("agmt-none", { manualLink: { prospectId: "globex-australia", by: "ed@ph.example" }, contactsRaw: raw([{ email: "a@nowhere.example" }]) }), ctx);
assert.equal(m.status, MATCH.linked);
assert.equal(m.how, "Linked by hand");
m = matchLicence(lic("agmt-none", { manualLink: { prospectId: "deleted" }, contactsRaw: raw([{ email: "a@nowhere.example" }]) }), ctx);
assert.equal(m.status, MATCH.review);

// ── Onboarding ──
assert.equal(onboardingOf({ status: MATCH.linked }, { email: "a@b.example" }), "ready");
assert.equal(onboardingOf({ status: MATCH.linked }, null), "needs-contact");
assert.equal(onboardingOf({ status: MATCH.review }, { email: "a@b.example" }), "");

// ── Rows: licences, then won leads without an agreement ──
const licences = [
  lic("agmt-acme", { awsAccountId: "123456789012", status: "ACTIVE", contactsRaw: raw([{ name: "Ann", email: "ann@acme-retail.example", companyName: "Acme Retail", country: "United Kingdom" }]) }),
  lic("agmt-none", { contactsRaw: raw([{ name: "Nia", email: "nia@nowhere.example", companyName: "Nowhere" }]) }),
];
const rows = buildRows({ licences, prospects: PROSPECTS, leads: LEADS, companies });
const acme = rows.find((r) => r.id === "agmt-acme");
assert.deepEqual([acme.company, acme.contactName, acme.contactEmail, acme.awsAccountId, acme.match, acme.prospectName, acme.leadId, acme.onboarding],
  ["Acme Retail", "Ann", "ann@acme-retail.example", "123456789012", "linked", "Acme Retail", "prospect-acme-united-kingdom", "ready"],
  "the licence shows the company and contact, linked to the TAM company and lead, not by account ID only");
const awaiting = rows.filter((r) => r.match === MATCH.awaiting).map((r) => r.leadId).sort();
assert.deepEqual(awaiting, ["prospect-hooli", "prospect-umbrella"], "won leads with no licence are listed; one with a licence and test leads are not");
assert.deepEqual(reviewQueue(rows).map((r) => r.id), ["agmt-none"]);
assert.deepEqual(summary(rows), { licences: 2, linked: 1, review: 1, awaiting: 2, ready: 1, noAgreement: 0 });

// A won lead whose AWS account ID is on the agreement is the licence's row, not an awaiting one.
const umbrella = buildRows({ licences: [lic("agmt-umb", { awsAccountId: "999988887777" })], prospects: [...PROSPECTS, prospect("umbrella-france", { name: "Umbrella", country: "France", leadId: "prospect-umbrella" })], leads: LEADS });
assert.equal(umbrella.find((r) => r.id === "agmt-umb").leadId, "prospect-umbrella");
assert.ok(!umbrella.some((r) => r.id === "lead:prospect-umbrella"));

// ── The licence doc ──
const n = normaliseLicence("agmt-1", { awsAccountId: "1234-5678-9012", startTime: "2026-11-01T00:00:00Z", manualLink: { prospectId: "", by: "x" } });
assert.equal(n.awsAccountId, "123456789012");
assert.equal(n.manualLink, null, "an empty manual link is no link");
assert.ok(n.startMs > 0);

// ── Sync status ──
assert.equal(syncStatusView(null).state, "never");
assert.equal(syncStatusView({ lastSyncAt: "2026-11-20T10:00:00Z", count: 3 }).text, "3 agreements synced.");
assert.equal(syncStatusView({ lastSyncAt: "2026-11-20T10:00:00Z", count: 1, contactErrors: 1 }).state, "partial");
const failed = syncStatusView({ lastSyncAt: "2026-11-20T10:00:00Z", lastErrorAt: "2026-11-21T10:00:00Z", lastError: "AccessDeniedException: no" });
assert.equal(failed.state, "error");
assert.match(failed.text, /AccessDeniedException/);

// ── AWS License Manager licences joined to their agreement ──
const terms = (id, d) => normaliseLicenceTerms(id, { licenceArn: `arn:aws:license-manager::817173160653:license:${id}`, status: "AVAILABLE", ...d });
const TRIAL_END = Date.parse("2026-12-01T23:30:00Z");
const TERMS = [
  terms("l-trial", { licenceType: "Trial", recipientAccountId: "123456789012", productSku: "prod-1", validityEnd: "2026-12-01T23:30:00Z", entitlements: [{ name: "Users", value: "10", unit: "Count", maxCount: 10 }] }),
  terms("l-paid", { licenceType: "Paid", grantAccountIds: ["123456789012"], productSku: "prod-1", validityEnd: "2027-12-01T00:00:00Z", status: "AVAILABLE", entitlements: [{ name: "Users", value: "200", unit: "Count", maxCount: 200 }, { name: "Stores", value: "Enabled", unit: "None" }] }),
  terms("l-named", { licenceType: "Paid", agreementId: "agmt-2", recipientAccountId: "000000000000" }),
  terms("l-orphan", { licenceType: "Trial", recipientAccountId: "555566667777", validityEnd: "2026-10-31T00:00:00Z", status: "EXPIRED" }),
  terms("l-two", { licenceType: "Paid", recipientAccountId: "444455556666", productSku: "prod-9" }),
];
const AGREEMENTS = [
  lic("agmt-1", { awsAccountId: "123456789012", productIds: ["prod-1"] }),
  lic("agmt-2", { awsAccountId: "210987654321" }),
  lic("agmt-3a", { awsAccountId: "444455556666", productIds: ["prod-1"] }),
  lic("agmt-3b", { awsAccountId: "444455556666", productIds: ["prod-2"] }),
];
const joined = joinLicenceTerms(AGREEMENTS, TERMS);
assert.deepEqual(joined.byAgreement.get("agmt-1").map((t) => t.id), ["l-trial", "l-paid"], "Trial and Paid join by the buyer's account (Beneficiary or the grant's recipient)");
assert.deepEqual(joined.byAgreement.get("agmt-2").map((t) => t.id), ["l-named"], "a licence naming its agreement joins it");
assert.deepEqual(joined.unmatched.map((u) => [u.terms.id, u.how]), [["l-orphan", "No agreement for this AWS account"], ["l-two", "Several agreements for this AWS account"]],
  "no agreement, or several with no product to choose between, is left over");
const both = licenceTermsView(joined.byAgreement.get("agmt-1"));
assert.equal(both.licenceKind, "Trial + Paid");
assert.equal(both.trialEndMs, TRIAL_END);
assert.equal(both.licenceStatus, "AVAILABLE");
assert.equal(both.entitlementCount, 3);
assert.equal(both.entitlements, "Trial · Users: 10 Count (max 10)\nPaid · Users: 200 Count (max 200)\nPaid · Stores: Enabled");
assert.equal(licenceTermsView([TERMS[1]]).licenceKind, "Paid");
assert.equal(licenceTermsView([TERMS[1]]).trialEndMs, 0, "no trial, no trial end");
assert.equal(licenceTermsView([terms("u", { licenceType: "whatever" })]).licenceKind, "Type unknown");
assert.equal(licenceTermsView([]).licenceKind, "");
assert.equal(entitlementText({ name: "Users", value: "5", unit: "Count", maxCount: null }), "Users: 5 Count");

// Trial ends: the viewer's local date, never UTC; red once ended, amber within 7 days.
const local = new Date(TRIAL_END);
const want = local.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
assert.equal(trialEndsView(TRIAL_END, Date.parse("2026-11-01T00:00:00Z"), "en-GB").text, want);
assert.ok(trialEndsView(TRIAL_END, 0, "en-GB").text.startsWith(`${local.getDate()} `), "the viewer's calendar day (2 Dec east of UTC+0:30), not the UTC one");
assert.deepEqual(trialEndsView(TRIAL_END, Date.parse("2026-11-01T00:00:00Z")).tone, "");
assert.equal(trialEndsView(TRIAL_END, TRIAL_END - 3 * 86400000).tone, "warn");
assert.equal(trialEndsView(TRIAL_END, TRIAL_END + 1).tone, "bad");
assert.equal(trialEndsView(0).text, "");

const withTerms = buildRows({ licences: AGREEMENTS, terms: TERMS, prospects: [...PROSPECTS, prospect("hooli-x", { name: "Hooli", country: "US", awsAccountId: "555566667777" })], leads: [] });
const a1 = withTerms.find((r) => r.id === "agmt-1");
assert.equal(a1.licenceKind, "Trial + Paid");
assert.equal(a1.terms.length, 2);
const orphan = withTerms.find((r) => r.id === "terms:l-orphan");
assert.equal(orphan.kind, "terms");
assert.equal(orphan.match, MATCH.noAgreement);
assert.equal(orphan.prospectName, "Hooli", "an unmatched licence still shows the TAM company with that AWS account");
assert.equal(orphan.licenceStatus, "EXPIRED");
assert.equal(summary(withTerms).noAgreement, 2);
assert.ok(!reviewQueue(withTerms).some((r) => r.kind === "terms"), "the review queue links agreements only");

// A failed License Manager read is said at the top, with the earlier terms kept.
const lmFailed = syncStatusView({ lastSyncAt: "2026-12-10T10:00:00Z", count: 2, termsLastSyncAt: "2026-12-09T10:00:00Z", termsLastErrorAt: "2026-12-10T10:00:01Z", termsLastError: "AccessDeniedException: not authorised" });
assert.equal(lmFailed.state, "ok", "the agreements synced");
assert.match(lmFailed.termsError, /AWS License Manager failed: AccessDeniedException: not authorised\. The licence terms shown are from the last good sync/);
assert.equal(syncStatusView({ lastSyncAt: "2026-12-10T10:00:00Z", termsLastSyncAt: "2026-12-10T10:00:02Z", termsLastErrorAt: "2026-12-10T10:00:01Z" }).termsError, undefined, "a later good read clears it");

// ── One row per buyer AWS account (Rl7ZQICSrSg80xLmTeLv) ──
// The live page on 11 Dec 2026: 270431303334 had two agreements and a Trial and a Paid licence
// naming no agreement (so joinLicenceTerms() couldn't pick one); PH's own account had four
// agreements; 836149533032 three, two of them ended; nobody had a contact.
{
  const NOW = Date.parse("2026-12-11T12:00:00Z");
  const day = 86400000;
  const iso = (ms) => new Date(ms).toISOString();
  const A = [
    lic("a-270-1", { awsAccountId: "270431303334", status: "ACTIVE", startTime: "2026-11-01T00:00:00Z" }),
    lic("a-270-2", { awsAccountId: "270431303334", status: "REPLACED", startTime: "2026-10-01T00:00:00Z" }),
    lic("a-own-1", { awsAccountId: PH_OWN_ACCOUNT, status: "ACTIVE" }),
    lic("a-own-2", { awsAccountId: PH_OWN_ACCOUNT, status: "CANCELLED" }),
    lic("a-own-3", { awsAccountId: PH_OWN_ACCOUNT, status: "ENDED" }),
    lic("a-own-4", { awsAccountId: PH_OWN_ACCOUNT, status: "ENDED" }),
    lic("a-836-1", { awsAccountId: "836149533032", status: "ACTIVE", startTime: "2026-12-01T00:00:00Z" }),
    lic("a-836-2", { awsAccountId: "836149533032", status: "ENDED", startTime: "2026-09-01T00:00:00Z" }),
    lic("a-836-3", { awsAccountId: "836149533032", status: "ENDED", startTime: "2026-08-01T00:00:00Z" }),
    lic("a-297-1", { awsAccountId: "297512042063", status: "ACTIVE" }),
    lic("a-297-2", { awsAccountId: "297512042063", status: "ENDED" }),
    lic("a-111", { awsAccountId: "111122223333", status: "ACTIVE" }),
  ];
  const T = [
    terms("t-270-trial", { licenceType: "Trial", recipientAccountId: "270431303334", validityEnd: iso(NOW + 5 * day) }),
    terms("t-270-paid", { licenceType: "Paid", recipientAccountId: "270431303334", validityEnd: iso(NOW + 365 * day) }),
    terms("t-836-trial", { licenceType: "Trial", recipientAccountId: "836149533032", validityEnd: iso(NOW + 20 * day) }),
    terms("t-297-old", { licenceType: "Trial", recipientAccountId: "297512042063", status: "EXPIRED", validityEnd: iso(NOW - 3 * day) }),
    terms("t-own", { licenceType: "Paid", recipientAccountId: PH_OWN_ACCOUNT, validityEnd: iso(NOW + 30 * day) }),
    terms("t-nobody", { licenceType: "Trial" }),
    terms("t-555", { licenceType: "Paid", recipientAccountId: "555566667777", validityEnd: iso(NOW - day) }),
  ];
  const acct = normaliseAwsAccount("836149533032", { companyName: " Hooli Retail ", updatedBy: "ed@ph.example", updatedAt: "2026-12-11T10:00:00Z" });
  assert.deepEqual([acct.accountId, acct.companyName, acct.prospectId], ["836149533032", "Hooli Retail", ""]);
  const out = buildAccountRows({ licences: A, terms: T, prospects: PROSPECTS, leads: LEADS, companies, accounts: [acct, normaliseAwsAccount("297512042063", { leadId: "prospect-hooli" })], nowMs: NOW });
  const acc = out.rows.filter((r) => r.kind === "account");
  const ids = acc.map((r) => r.awsAccountId);
  assert.equal(new Set(ids).size, ids.length, "each AWS account appears once");
  assert.deepEqual(ids.slice().sort(), ["111122223333", "270431303334", "297512042063", "555566667777", "836149533032", PH_OWN_ACCOUNT].sort());
  const r270 = acc.find((r) => r.awsAccountId === "270431303334");
  assert.equal(r270.licenceKind, "Trial + Paid", "Trial and Paid naming no agreement join their account's row");
  assert.deepEqual(r270.terms.map((t) => t.id), ["t-270-trial", "t-270-paid"]);
  assert.deepEqual(r270.agreements.map((a) => a.agreementId), ["a-270-1", "a-270-2"], "the active agreement first, the replaced one in the dropdown");
  assert.ok(!out.rows.some((r) => r.kind === "terms"), "no licence of an account appears as its own row");
  const own = acc[acc.length - 1];
  assert.equal(own.awsAccountId, PH_OWN_ACCOUNT, "PH's own account sorts last");
  assert.equal(own.company, PH_OWN_LABEL);
  assert.equal(own.agreementCount, 4);
  assert.equal(own.onboarding, "");
  const r836 = acc.find((r) => r.awsAccountId === "836149533032");
  assert.equal(r836.company, "Hooli Retail", "a typed company name applies to the whole account");
  assert.equal(r836.companySource, "manual");
  assert.equal(r836.licenceKind, "Trial");
  assert.equal(r836.activeAgreementCount, 1);
  const r297 = acc.find((r) => r.awsAccountId === "297512042063");
  assert.equal(r297.licenceKind, LICENCE_STATE_LABELS.none, "an expired trial only: No active licence, once");
  assert.equal(r297.hasLicence, true, "but it still has a licence for the default filter");
  assert.ok(r297.trialEndMs < NOW, "its ended trial's date shows (red)");
  assert.deepEqual([r297.match, r297.leadId, r297.company, r297.how], [MATCH.linked, "prospect-hooli", "Hooli", "Lead linked by hand"], "an account linked to a lead");
  const r111 = acc.find((r) => r.awsAccountId === "111122223333");
  assert.deepEqual([r111.licenceKind, r111.hasLicence, r111.prospectId, r111.how], ["No active licence", false, "globex-australia", "AWS account ID"]);
  assert.equal(acc.find((r) => r.awsAccountId === "555566667777").agreementCount, 0, "a licence whose account has no agreement still gets its account's row");
  assert.deepEqual(out.noAccount.map((r) => r.id), ["terms:t-nobody"], "a licence with no AWS account at all waits in the review queue");
  assert.ok(!out.review.some((r) => r.own), "PH's own account is never to review");
  assert.ok(!out.rows.some((r) => r.id === "lead:prospect-hooli"), "a won lead linked to an account isn't also an awaiting row");
  assert.ok(out.rows.some((r) => r.id === "lead:prospect-umbrella"), "other won leads still await an agreement");

  // The summary, per account, PH's own left out.
  const sum = accountSummary(out.rows, NOW);
  assert.deepEqual(sum, { accounts: 5, trialOnly: 1, paid: 1, licences: 5, endingSoon: 1, review: sum.review, awaiting: 2 });
  // Filters: by default accounts with a licence; Show all; Hide PH's own; each figure.
  const shown = (o) => filterAccountRows(out.rows, { nowMs: NOW, ...o }).map((r) => r.awsAccountId || r.id);
  assert.deepEqual(shown({}).sort(), ["270431303334", "297512042063", "555566667777", "836149533032", PH_OWN_ACCOUNT].sort());
  assert.ok(shown({ showAll: true }).includes("111122223333") && filterAccountRows(out.rows, { nowMs: NOW, showAll: true }).some((r) => r.id === "lead:prospect-umbrella"));
  assert.ok(!shown({ hideOwn: true }).includes(PH_OWN_ACCOUNT));
  assert.deepEqual(shown({ figure: "trialOnly" }), ["836149533032"]);
  assert.deepEqual(shown({ figure: "paid" }), ["270431303334"], "Trial + Paid counts as paid; PH's own never does");
  assert.deepEqual(shown({ figure: "endingSoon" }), ["270431303334"], "a trial ending in 5 days, not one in 20");
  assert.equal(shown({ figure: "licences" }).length, 4);
  assert.deepEqual(shown({ query: "hooli r" }), ["836149533032"]);
  assert.deepEqual(shown({ query: "2704 3130" }), ["270431303334"], "an account ID typed with spaces");

  // Active means AWS hasn't ended it and its validity hasn't passed.
  assert.equal(isActiveLicence(terms("x", { status: "AVAILABLE", validityEnd: iso(NOW - 1) }), NOW), false);
  assert.equal(isActiveLicence(terms("x", { status: "DEACTIVATED" }), NOW), false);
  assert.equal(isActiveLicence(terms("x", { status: "AVAILABLE" }), NOW), true);
  assert.equal(licenceStateOf([], NOW), "none");

  // A person's link to the account wins over an agreement's, and an agreement's link still counts.
  const linked = buildAccountRows({ licences: [lic("a-1", { awsAccountId: "999911112222", manualLink: { prospectId: "acme-germany" } })], prospects: PROSPECTS, leads: [], nowMs: NOW });
  assert.deepEqual([linked.rows[0].prospectId, linked.rows[0].manual, linked.rows[0].manualAgreementIds], ["acme-germany", "agreement", ["a-1"]]);
  const over = buildAccountRows({ licences: [lic("a-1", { awsAccountId: "999911112222", manualLink: { prospectId: "acme-germany" } })], accounts: [normaliseAwsAccount("999911112222", { prospectId: "initech-united-states" })], prospects: PROSPECTS, leads: [], nowMs: NOW });
  assert.deepEqual([over.rows[0].prospectId, over.rows[0].manual, over.rows[0].company], ["initech-united-states", "account", "Initech"]);
}

console.log("licences.test.mjs: ok");
