// Promote › License Manager (#promote/license-manager): the rules behind
// licences-page.js. Pure functions only (no DOM, no Firestore), so
// test/licences.test.mjs drives them directly.
//
// A licence is one AWS Marketplace agreement for the product, written by the
// server sync (functions/marketplace-agreements.js) into `licences/{id}`:
//   agreementId, awsAccountId (the buyer's AWS account), status, agreementType,
//   offerId, productIds[], startTime, endTime (ISO strings), contactsRaw (the
//   GetAgreementContacts answer as JSON text, kept raw so a change in its shape
//   is a change to normaliseAgreementContacts here, never a re-sync),
//   contactsError, syncedAt, syncedBy, and manualLink { prospectId, by, at } | null
//   (a person's link from the review queue, written by the server route).
//
// A licence's conditions come from AWS License Manager (seller-issued licences,
// written by functions/license-manager.js into `licenceTerms/{id}`): licenceArn,
// licenceName, productName, productSku, beneficiary, recipientAccountId,
// grantAccountIds[], status, validityBegin, validityEnd, licenceType (Trial | Paid |
// Unknown) and licenceTypeSource, entitlements[{name, value, unit, maxCount}],
// metadata[], agreementId (when the licence names one), issuer, homeRegion,
// version, versions[], detailError, syncedAt. They are joined to the agreement
// rows here (joinLicenceTerms), by the agreement id the licence names, else by
// the buyer's AWS account ID and product. Read-only everywhere: nothing on the
// page changes a licence term.
//
// The link to Prospects (TAM) and Leads is worked out here, every time the
// page draws, from the current TAM records, so a record added or corrected
// later links the licence with no re-sync:
//   1. a person's manual link;
//   2. the buyer's AWS account ID on a TAM record, a TAM contact or a lead;
//   3. the buyer's company name AND business email domain, where the domain
//      matches the record's website or an email format on the company's
//      profile (prospectCompanies/{id}.profile.emailFormats).
// Anything weaker (name only, domain only, nothing) goes to the review queue,
// with the name-only or domain-only records offered as suggestions: a wrong
// automatic link is worse than one a person confirms.
import { companyKey, slugId, businessDomain, websiteHost, sameDomain, canonicalCountry, isAwsProspect } from "./prospects-core.js";

export const MATCH = { linked: "linked", review: "review", awaiting: "awaiting", noAgreement: "no-agreement" };
export const MATCH_LABELS = { linked: "Linked", review: "Needs review", awaiting: "Awaiting agreement", "no-agreement": "No agreement matched" };
export const ONBOARDING_LABELS = { ready: "Ready for onboarding", "needs-contact": "No buyer contact", "": "" };
export const WON_STAGE = "closed-won";

const str = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
const firstOf = (o, keys) => {
  for (const k of keys) {
    const v = o && o[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return "";
};
const msOf = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
};
const awsId = (v) => String(v == null ? "" : v).replace(/\D/g, "").slice(0, 12);

// ── GetAgreementContacts → contacts ─────────────────────────────────────
// The answer's exact shape could not be checked against a live call yet, so it
// is read defensively: the list under any of the likely keys (or the answer
// itself as a list, or as one contact), camelCase or PascalCase fields.
const LIST_KEYS = ["contacts", "Contacts", "agreementContacts", "AgreementContacts", "buyerContacts", "BuyerContacts", "items", "Items"];
function contactList(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== "object") return [];
  for (const k of LIST_KEYS) if (Array.isArray(raw[k])) return raw[k];
  for (const k of ["contact", "Contact", "buyerContact", "BuyerContact"]) if (raw[k] && typeof raw[k] === "object") return [raw[k]];
  return firstOf(raw, ["email", "Email", "emailAddress", "EmailAddress"]) ? [raw] : [];
}
export function normaliseAgreementContacts(raw) {
  let data = raw;
  if (typeof data === "string") {
    try { data = data ? JSON.parse(data) : null; } catch { data = null; }
  }
  const out = [];
  for (const c of contactList(data)) {
    if (!c || typeof c !== "object") continue;
    const first = str(firstOf(c, ["firstName", "FirstName", "givenName", "GivenName"]), 80);
    const last = str(firstOf(c, ["lastName", "LastName", "familyName", "FamilyName"]), 80);
    const name = str(firstOf(c, ["name", "Name", "fullName", "FullName", "contactName", "ContactName"]), 160) || [first, last].filter(Boolean).join(" ");
    const email = str(firstOf(c, ["email", "Email", "emailAddress", "EmailAddress"]), 200).toLowerCase();
    const company = str(firstOf(c, ["companyName", "CompanyName", "company", "Company", "organization", "Organization", "organizationName", "OrganizationName"]), 200);
    const country = str(firstOf(c, ["country", "Country", "countryCode", "CountryCode"]), 60);
    const role = str(firstOf(c, ["role", "Role", "contactType", "ContactType", "type", "Type"]), 60);
    if (!name && !email && !company) continue;
    out.push({ name, email, company, country, role });
  }
  return out;
}

// The contact the licence is shown with: the first with a business address,
// then the first with any address, then the first.
export function buyerOf(contacts) {
  const list = Array.isArray(contacts) ? contacts : [];
  return list.find((c) => businessDomain(c.email)) || list.find((c) => c.email) || list[0] || null;
}

// ── Firestore doc → licence ─────────────────────────────────────────────
export function normaliseLicence(id, d) {
  const x = d || {};
  const m = x.manualLink && typeof x.manualLink === "object" ? x.manualLink : null;
  const contacts = normaliseAgreementContacts(x.contactsRaw);
  return {
    id: String(id),
    agreementId: str(x.agreementId, 120) || String(id),
    awsAccountId: awsId(x.awsAccountId),
    status: str(x.status, 40),
    agreementType: str(x.agreementType, 60),
    offerId: str(x.offerId, 120),
    productIds: Array.isArray(x.productIds) ? x.productIds.map((p) => str(p, 120)).filter(Boolean) : [],
    startMs: msOf(x.startTime), endMs: msOf(x.endTime),
    contacts,
    buyer: buyerOf(contacts),
    contactsError: str(x.contactsError, 300),
    manualLink: m && str(m.prospectId, 200) ? { prospectId: str(m.prospectId, 200), by: str(m.by, 200), atMs: msOf(m.at) } : null,
    syncedAtMs: msOf(x.syncedAt),
  };
}

// ── Email formats on a TAM company's profile → domains ──────────────────
// "first.last@acme.com", "{first}.{last}@acme.com", "@acme.com" or "acme.com".
export function emailFormatDomains(formats) {
  const out = [];
  for (const f of Array.isArray(formats) ? formats : []) {
    const s = String(f == null ? "" : f).trim().toLowerCase();
    const d = (s.includes("@") ? s.slice(s.lastIndexOf("@") + 1) : s).replace(/^www\./, "").replace(/[>\s)\]]+$/, "");
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d) && !out.includes(d)) out.push(d);
  }
  return out;
}
// prospectCompanies docs ({ id, data }) → Map(company doc id → [domains]).
export function companyDomainIndex(companies) {
  const map = new Map();
  for (const c of Array.isArray(companies) ? companies : []) {
    const d = c && (c.data || c);
    const domains = emailFormatDomains(d && d.profile && d.profile.emailFormats);
    if (domains.length) map.set(String(c.id || slugId(d.name)), domains);
  }
  return map;
}

// ── Matching ────────────────────────────────────────────────────────────
const sameCountry = (a, b) => Boolean(a && b) && canonicalCountry(a).toLowerCase() === canonicalCountry(b).toLowerCase();
const domainsOf = (p, domainIndex) => {
  const out = [];
  const host = websiteHost(p.website);
  if (host) out.push(host);
  for (const d of (domainIndex && domainIndex.get(slugId(p.name))) || []) if (!out.includes(d)) out.push(d);
  return out;
};
const leadFor = (p, leads) => (p ? (leads.find((l) => p.leadId && l.id === p.leadId) || leads.find((l) => l.prospectId === p.id) || null) : null);

// Scores every TAM record against the licence's buyer: name = 1, domain = 2.
export function scoreProspects(licence, prospects, domainIndex) {
  const b = licence.buyer || {};
  const nk = companyKey(b.company);
  const dom = businessDomain(b.email);
  const want = canonicalCountry(b.country);
  const scored = [];
  for (const p of prospects || []) {
    if (!p || isAwsProspect(p)) continue;
    const byName = Boolean(nk) && companyKey(p.name) === nk;
    const byDomain = Boolean(dom) && domainsOf(p, domainIndex).some((d) => sameDomain(dom, d));
    if (byName || byDomain) scored.push({ prospect: p, score: (byDomain ? 2 : 0) + (byName ? 1 : 0), byName, byDomain });
  }
  return scored.sort((x, y) => (y.score - x.score)
    || (Number(sameCountry(y.prospect.country, want)) - Number(sameCountry(x.prospect.country, want)))
    || (Number(Boolean(y.prospect.leadId)) - Number(Boolean(x.prospect.leadId)))
    || String(x.prospect.id).localeCompare(String(y.prospect.id)));
}
const howOf = (s) => (s.byName && s.byDomain ? "Company name and email domain" : s.byDomain ? "Email domain only" : "Company name only");

// { status, how, prospect, lead, suggestions[{ prospect, how }] }
export function matchLicence(licence, { prospects = [], leads = [], domainIndex = new Map() } = {}) {
  const linked = (prospect, how, lead) => ({ status: MATCH.linked, how, prospect, lead: lead || leadFor(prospect, leads), suggestions: [] });
  if (licence.manualLink) {
    const p = prospects.find((x) => x.id === licence.manualLink.prospectId);
    if (p) return linked(p, "Linked by hand");
  }
  const acct = licence.awsAccountId;
  if (acct) {
    const p = prospects.find((x) => !isAwsProspect(x) && (x.awsAccountId === acct || (x.contacts || []).some((c) => c.awsAccountId === acct)));
    if (p) return linked(p, "AWS account ID");
    const l = leads.find((x) => x.company && x.company.awsAccountId === acct);
    if (l) {
      const lp = prospects.find((x) => x.id === l.prospectId || (l.id && x.leadId === l.id)) || null;
      if (lp) return linked(lp, "AWS account ID on the lead", l);
    }
  }
  const scored = scoreProspects(licence, prospects, domainIndex);
  if (scored.length && scored[0].score === 3) return linked(scored[0].prospect, howOf(scored[0]));
  return { status: MATCH.review, how: scored.length ? howOf(scored[0]) : "No TAM company found", prospect: null, lead: null,
    suggestions: scored.slice(0, 3).map((s) => ({ prospect: s.prospect, how: howOf(s) })) };
}

// "ready" when the licence is linked and has a buyer to contact; "needs-contact" when linked without one.
export function onboardingOf(match, buyer) {
  if (!match || match.status !== MATCH.linked) return "";
  return buyer && buyer.email ? "ready" : "needs-contact";
}


// ── AWS License Manager licences (licenceTerms) ─────────────────────────
const LICENCE_TYPES = ["Trial", "Paid", "Unknown"];
const DAY_MS = 86400000;
export function normaliseLicenceTerms(id, d) {
  const x = d || {};
  const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    id: String(id),
    licenceArn: str(x.licenceArn, 400),
    licenceName: str(x.licenceName, 200),
    productName: str(x.productName, 200),
    productSku: str(x.productSku, 200),
    beneficiary: str(x.beneficiary, 200),
    recipientAccountId: awsId(x.recipientAccountId),
    grantAccountIds: Array.isArray(x.grantAccountIds) ? x.grantAccountIds.map(awsId).filter((a) => a.length === 12) : [],
    status: str(x.status, 40),
    beginMs: msOf(x.validityBegin), endMs: msOf(x.validityEnd),
    licenceType: LICENCE_TYPES.includes(x.licenceType) ? x.licenceType : "Unknown",
    licenceTypeSource: str(x.licenceTypeSource, 120),
    entitlements: (Array.isArray(x.entitlements) ? x.entitlements : []).filter((e) => e && e.name).map((e) => ({ name: str(e.name, 120), value: str(e.value, 120), unit: str(e.unit, 40), maxCount: num(e.maxCount) })),
    agreementId: str(x.agreementId, 120),
    issuer: str(x.issuer, 200),
    homeRegion: str(x.homeRegion, 40),
    version: str(x.version, 40),
    versionCount: Array.isArray(x.versions) ? x.versions.length : 0,
    detailError: str(x.detailError, 300),
    syncedAtMs: msOf(x.syncedAt),
  };
}

// One entitlement as a line: "Users: 50 Count (max 100)".
export function entitlementText(e) {
  const v = [e.value, e.unit && e.unit !== "None" ? e.unit : ""].filter(Boolean).join(" ");
  return `${e.name}${v ? `: ${v}` : ""}${e.maxCount != null ? ` (max ${e.maxCount})` : ""}`;
}

// The licence terms → the agreement rows they belong to. A licence that names an
// agreement joins it; otherwise the buyer's AWS account ID (Beneficiary or the
// grant's recipient) and, where both sides name one, the product. A licence that
// matches no agreement, or several, is left over (shown as its own row).
// → { byAgreement: Map(agreementId → terms[]), unmatched: [{ terms, how }] }
export function joinLicenceTerms(licences, terms) {
  const byAgreement = new Map();
  const unmatched = [];
  const list = Array.isArray(licences) ? licences : [];
  const add = (agreementId, t) => { if (!byAgreement.has(agreementId)) byAgreement.set(agreementId, []); byAgreement.get(agreementId).push(t); };
  for (const t of Array.isArray(terms) ? terms : []) {
    if (t.agreementId && list.some((l) => l.agreementId === t.agreementId)) { add(t.agreementId, t); continue; }
    const accounts = [t.recipientAccountId, ...t.grantAccountIds].filter(Boolean);
    let candidates = list.filter((l) => l.awsAccountId && accounts.includes(l.awsAccountId));
    if (candidates.length > 1 && t.productSku) {
      const sameProduct = candidates.filter((l) => l.productIds.includes(t.productSku));
      if (sameProduct.length) candidates = sameProduct;
    }
    if (candidates.length === 1) add(candidates[0].agreementId, t);
    else unmatched.push({ terms: t, how: candidates.length ? "Several agreements for this AWS account" : accounts.length ? "No agreement for this AWS account" : "No buyer AWS account on the licence" });
  }
  return { byAgreement, unmatched };
}

// The latest licence of a type (by validity end, then version).
const latestOf = (list, type) => list.filter((t) => t.licenceType === type).sort((a, b) => (b.endMs - a.endMs) || String(b.version).localeCompare(String(a.version), undefined, { numeric: true }))[0] || null;

// What a row shows for its licences: the kind (Trial / Paid / Trial + Paid), the
// trial's end, the licence status and the entitlements.
export function licenceTermsView(terms) {
  const list = Array.isArray(terms) ? terms : [];
  if (!list.length) return { licenceKind: "", trial: null, paid: null, trialEndMs: 0, licenceStatus: "", entitlements: "", entitlementCount: 0 };
  const trial = latestOf(list, "Trial"), paid = latestOf(list, "Paid"), unknown = latestOf(list, "Unknown");
  const kinds = [trial ? "Trial" : "", paid ? "Paid" : "", !trial && !paid && unknown ? "Type unknown" : ""].filter(Boolean);
  const shown = [trial, paid].filter(Boolean);
  const statusOf = shown.length ? shown : [unknown];
  const licenceStatus = statusOf.length > 1 && statusOf[0].status !== statusOf[1].status
    ? statusOf.map((t) => `${t.licenceType} ${t.status || "unknown"}`).join(" · ")
    : (statusOf[0] && statusOf[0].status) || "";
  const ents = (shown.length ? shown : [unknown]).flatMap((t) => t.entitlements.map((e) => `${shown.length > 1 ? `${t.licenceType} · ` : ""}${entitlementText(e)}`));
  return { licenceKind: kinds.join(" + "), trial, paid, trialEndMs: trial ? trial.endMs : 0, licenceStatus, entitlements: ents.join("\n"), entitlementCount: ents.length };
}

// The trial's end as the viewer reads it: their local date (never UTC), red once
// it has ended, amber within 7 days.
export function trialEndsView(endMs, nowMs = Date.now(), locale = undefined) {
  if (!endMs) return { text: "", tone: "" };
  const text = new Date(endMs).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  if (endMs <= nowMs) return { text, tone: "bad", label: "Ended" };
  if (endMs - nowMs <= 7 * DAY_MS) return { text, tone: "warn", label: "Ends within 7 days" };
  return { text, tone: "", label: "" };
}

// ── Rows for the page ───────────────────────────────────────────────────
// One row per licence, then one per won lead that no licence is linked to yet.
// Licences from AWS License Manager join their agreement's row; one that matches
// no agreement gets its own row ("No agreement matched").
export function buildRows({ licences = [], prospects = [], leads = [], companies = [], terms = [] } = {}) {
  const domainIndex = companyDomainIndex(companies);
  const live = leads.filter((l) => l && !l.archived && !l.test);
  const joined = joinLicenceTerms(licences, terms);
  const rows = licences.map((lic) => {
    const m = matchLicence(lic, { prospects, leads: live, domainIndex });
    const b = lic.buyer || {};
    const own = joined.byAgreement.get(lic.agreementId) || [];
    return {
      ...licenceTermsView(own), terms: own,
      id: lic.id, kind: "licence", agreementId: lic.agreementId, awsAccountId: lic.awsAccountId, agreementStatus: lic.status,
      company: b.company || (m.prospect ? m.prospect.name : ""), contactName: b.name || "", contactEmail: b.email || "", country: b.country || "",
      match: m.status, how: m.how,
      prospectId: m.prospect ? m.prospect.id : "", prospectName: m.prospect ? m.prospect.name : "", prospectCountry: m.prospect ? m.prospect.country : "",
      leadId: m.lead ? m.lead.id : "", leadName: m.lead ? (m.lead.company && m.lead.company.name) || "" : "", leadStage: m.lead ? m.lead.stage : "",
      onboarding: onboardingOf(m, b), suggestions: m.suggestions, contactsError: lic.contactsError, manual: !!lic.manualLink,
      startMs: lic.startMs, endMs: lic.endMs,
    };
  });
  const withLicence = new Set(rows.map((r) => r.leadId).filter(Boolean));
  for (const l of live) {
    if (l.stage !== WON_STAGE || withLicence.has(l.id)) continue;
    const c = (l.contacts || []).find((k) => k.email) || (l.contacts || [])[0] || {};
    const p = prospects.find((x) => x.id === l.prospectId) || null;
    rows.push({
      id: `lead:${l.id}`, kind: "lead", agreementId: "", awsAccountId: awsId(l.company && l.company.awsAccountId), agreementStatus: "",
      company: (l.company && l.company.name) || "", contactName: c.name || "", contactEmail: c.email || "", country: ((l.company && l.company.countries) || [])[0] || "",
      match: MATCH.awaiting, how: "Won lead with no agreement yet",
      prospectId: p ? p.id : "", prospectName: p ? p.name : "", prospectCountry: p ? p.country : "",
      leadId: l.id, leadName: (l.company && l.company.name) || "", leadStage: l.stage,
      onboarding: "", suggestions: [], contactsError: "", manual: false, startMs: 0, endMs: 0,
      ...licenceTermsView([]), terms: [],
    });
  }
  for (const { terms: t, how } of joined.unmatched) {
    const p = t.recipientAccountId ? prospects.find((x) => !isAwsProspect(x) && x.awsAccountId === t.recipientAccountId) || null : null;
    rows.push({
      id: `terms:${t.id}`, kind: "terms", agreementId: "", awsAccountId: t.recipientAccountId, agreementStatus: "",
      company: p ? p.name : "", contactName: "", contactEmail: "", country: p ? p.country : "",
      match: MATCH.noAgreement, how,
      prospectId: p ? p.id : "", prospectName: p ? p.name : "", prospectCountry: p ? p.country : "",
      leadId: "", leadName: "", leadStage: "",
      onboarding: "", suggestions: [], contactsError: "", manual: false, startMs: 0, endMs: 0,
      ...licenceTermsView([t]), terms: [t],
    });
  }
  return rows;
}

export const reviewQueue = (rows) => (rows || []).filter((r) => r.kind === "licence" && r.match === MATCH.review);

export function summary(rows) {
  const list = rows || [];
  const lic = list.filter((r) => r.kind === "licence");
  return {
    licences: lic.length,
    linked: lic.filter((r) => r.match === MATCH.linked).length,
    review: lic.filter((r) => r.match === MATCH.review).length,
    awaiting: list.filter((r) => r.match === MATCH.awaiting).length,
    ready: lic.filter((r) => r.onboarding === "ready").length,
    noAgreement: list.filter((r) => r.kind === "terms").length,
  };
}

// The sync's status doc (consoleConfig/licenceSync) → what the page says at the top.
export function syncStatusView(d) {
  const x = d || {};
  const okAt = msOf(x.lastSyncAt), errAt = msOf(x.lastErrorAt);
  // AWS License Manager is read in the same sync; a failed read keeps the earlier
  // licence terms and says AWS's reason at the top of the page.
  const tOk = msOf(x.termsLastSyncAt), tErr = msOf(x.termsLastErrorAt);
  const termsError = tErr && tErr >= tOk ? `The last read from AWS License Manager failed: ${str(x.termsLastError, 240) || "no reason given"}. The licence terms shown are from the last good sync.` : "";
  const view = syncStatusOf(x, okAt, errAt);
  return termsError ? { ...view, termsError } : view;
}
function syncStatusOf(x, okAt, errAt) {
  if (!okAt && !errAt) return { state: "never", text: "Not synced from AWS Marketplace yet." };
  if (errAt && errAt >= okAt) return { state: "error", text: `The last sync from AWS Marketplace failed: ${str(x.lastError, 240) || "no reason given"}.`, atMs: errAt };
  const n = Number(x.count) || 0;
  const missing = Number(x.contactErrors) || 0;
  return { state: missing ? "partial" : "ok", atMs: okAt,
    text: `${n} ${n === 1 ? "agreement" : "agreements"} synced${missing ? `; contacts couldn't be read for ${missing}` : ""}.` };
}

// ── One row per buyer AWS account (ticket Rl7ZQICSrSg80xLmTeLv) ──────────
// The Licences table shows each buyer AWS account once. Under it, a dropdown
// lists that account's licences (AWS License Manager) and its agreements (AWS
// Marketplace), ended, cancelled and replaced agreements included; those never
// get a row of their own. A licence joinLicenceTerms() can't tie to one agreement
// joins its account's row; a licence with no account at all waits in the review
// queue. What people add per account (a company name, a TAM company or lead) is
// kept in `awsAccounts/{accountId}` (written only by the server route
// /partnerCentral/v1/licences/account), so it survives every sync and applies to
// every agreement of that account. Read-only towards AWS throughout.

// PH's own AWS account: the one the console's PH-Console-PartnerCentral role
// lives in. Its agreements are our own test purchases: shown as "PH (own
// account)", sorted last, left out of the summary and can be hidden.
export const PH_OWN_ACCOUNT = "817173160653";
export const PH_OWN_LABEL = "PH (own account)";
export const LICENCE_STATE_LABELS = { trial: "Trial", paid: "Paid", both: "Trial + Paid", unknown: "Type unknown", none: "No active licence" };
export const ENDING_SOON_DAYS = 14;
// A License Manager licence stops counting once AWS says so, or once its validity has ended
// (the sync can lag the real expiry).
const ENDED_LICENCE = new Set(["EXPIRED", "DEACTIVATED", "SUSPENDED", "PENDING_DELETE", "DELETED"]);
export const isActiveLicence = (t, nowMs = Date.now()) => Boolean(t) && !ENDED_LICENCE.has(String(t.status || "").toUpperCase()) && !(t.endMs && t.endMs <= nowMs);
export const isActiveAgreement = (a) => String((a && a.status) || "").toUpperCase() === "ACTIVE";

// awsAccounts/{accountId} → { accountId, companyName, prospectId, leadId, updatedBy, updatedAtMs }
export function normaliseAwsAccount(id, d) {
  const x = d || {};
  return {
    accountId: awsId(x.accountId || id),
    companyName: str(x.companyName, 120),
    prospectId: str(x.prospectId, 200),
    leadId: str(x.leadId, 200),
    updatedBy: str(x.updatedBy, 200),
    updatedAtMs: msOf(x.updatedAt),
  };
}

// The licence state of an account from its licences: Trial / Paid / Trial + Paid from the
// active ones only; "none" when nothing is active (an ended trial still shows in the dropdown).
export function licenceStateOf(terms, nowMs = Date.now()) {
  const active = (terms || []).filter((t) => isActiveLicence(t, nowMs));
  const trial = active.some((t) => t.licenceType === "Trial"), paid = active.some((t) => t.licenceType === "Paid");
  if (trial && paid) return "both";
  if (paid) return "paid";
  if (trial) return "trial";
  return active.length ? "unknown" : "none";
}

// The trial end the row shows: the active trial's, else the latest trial's (red once ended).
function trialEndOf(terms, nowMs) {
  const trials = (terms || []).filter((t) => t.licenceType === "Trial" && t.endMs);
  const active = trials.filter((t) => isActiveLicence(t, nowMs)).sort((a, b) => a.endMs - b.endMs)[0];
  if (active) return active.endMs;
  return trials.reduce((m, t) => Math.max(m, t.endMs), 0);
}

const LICENCE_ORDER = { Trial: 0, Paid: 1, Unknown: 2 };
const sortTerms = (list, nowMs) => list.slice().sort((a, b) => (Number(isActiveLicence(b, nowMs)) - Number(isActiveLicence(a, nowMs)))
  || (LICENCE_ORDER[a.licenceType] - LICENCE_ORDER[b.licenceType]) || (b.endMs - a.endMs) || a.id.localeCompare(b.id));
const sortAgreements = (list) => list.slice().sort((a, b) => (Number(isActiveAgreement(b)) - Number(isActiveAgreement(a)))
  || (b.startMs - a.startMs) || a.agreementId.localeCompare(b.agreementId));

// The account's link to a TAM company and lead, strongest first: the account's own link
// (awsAccounts prospectId, then leadId), a person's link on one of its agreements, the
// automatic match on any agreement, else the review queue with the best suggestions.
function accountMatch({ accountId, agreements, saved, prospects, leads, domainIndex }) {
  const linkedLead = saved && saved.leadId ? leads.find((l) => l.id === saved.leadId) || null : null;
  if (saved && saved.prospectId) {
    const p = prospects.find((x) => x.id === saved.prospectId);
    if (p) return { status: MATCH.linked, how: "Linked by hand", prospect: p, lead: linkedLead || leadFor(p, leads), suggestions: [], manual: "account" };
  }
  if (linkedLead) {
    const p = prospects.find((x) => x.id === linkedLead.prospectId || (linkedLead.id && x.leadId === linkedLead.id)) || null;
    return { status: MATCH.linked, how: "Lead linked by hand", prospect: p, lead: linkedLead, suggestions: [], manual: "account" };
  }
  const list = agreements.length ? agreements : [{ agreementId: "", awsAccountId: accountId, buyer: null, manualLink: null }];
  const results = list.map((lic) => ({ lic, m: matchLicence(lic, { prospects, leads, domainIndex }) }));
  const byHand = results.find((r) => r.m.status === MATCH.linked && r.lic.manualLink);
  if (byHand) return { ...byHand.m, manual: "agreement", manualAgreementIds: results.filter((r) => r.lic.manualLink).map((r) => r.lic.agreementId) };
  const auto = results.find((r) => r.m.status === MATCH.linked);
  if (auto) return { ...auto.m, manual: "" };
  const best = results.slice().sort((a, b) => b.m.suggestions.length - a.m.suggestions.length)[0];
  return { ...best.m, manual: "" };
}

// → { rows, review, noAccount }
//   rows: one per buyer AWS account (kind "account"), then one per won lead that no
//         account is linked to yet (kind "lead", "Awaiting agreement");
//   review: the account rows waiting for a person to link them (PH's own left out);
//   noAccount: licences that name no AWS account at all (kind "terms"), review queue only.
export function buildAccountRows({ licences = [], prospects = [], leads = [], companies = [], terms = [], accounts = [], nowMs = Date.now() } = {}) {
  const domainIndex = companyDomainIndex(companies);
  const live = leads.filter((l) => l && !l.archived && !l.test);
  const saved = new Map((accounts || []).filter((a) => a && a.accountId).map((a) => [a.accountId, a]));
  const joined = joinLicenceTerms(licences, terms);
  const groups = new Map();
  const group = (key, accountId) => {
    if (!groups.has(key)) groups.set(key, { key, accountId, agreements: [], terms: [] });
    return groups.get(key);
  };
  for (const lic of licences) {
    const g = group(lic.awsAccountId ? `acct:${lic.awsAccountId}` : `agmt:${lic.agreementId}`, lic.awsAccountId);
    g.agreements.push(lic);
    g.terms.push(...(joined.byAgreement.get(lic.agreementId) || []));
  }
  const noAccount = [];
  for (const { terms: t, how } of joined.unmatched) {
    const grants = t.grantAccountIds || [];
    const acct = t.recipientAccountId || grants.find((a) => groups.has(`acct:${a}`)) || grants[0] || "";
    if (acct) { group(`acct:${acct}`, acct).terms.push(t); continue; }
    noAccount.push({
      id: `terms:${t.id}`, kind: "terms", awsAccountId: "", how, terms: [t],
      licenceState: licenceStateOf([t], nowMs), licenceKind: LICENCE_STATE_LABELS[licenceStateOf([t], nowMs)], trialEndMs: trialEndOf([t], nowMs),
    });
  }
  const rows = [];
  for (const g of groups.values()) {
    const own = g.accountId === PH_OWN_ACCOUNT;
    const s = saved.get(g.accountId) || null;
    const agreements = sortAgreements(g.agreements);
    const list = sortTerms(g.terms, nowMs);
    const m = accountMatch({ accountId: g.accountId, agreements, saved: s, prospects, leads: live, domainIndex });
    const buyerAgreement = agreements.find((a) => a.buyer && a.buyer.email) || agreements.find((a) => a.buyer) || null;
    const b = (buyerAgreement && buyerAgreement.buyer) || {};
    const manualName = s ? s.companyName : "";
    const leadName = m.lead ? (m.lead.company && m.lead.company.name) || "" : "";
    const company = own ? PH_OWN_LABEL : manualName || (m.prospect ? m.prospect.name : "") || leadName || b.company || "";
    const companySource = own ? "own" : manualName ? "manual" : m.prospect ? "tam" : leadName ? "lead" : b.company ? "agreement" : "";
    const state = licenceStateOf(list, nowMs);
    const view = licenceTermsView(list.filter((t) => isActiveLicence(t, nowMs)));
    const contactsError = agreements.map((a) => a.contactsError).find(Boolean) || "";
    rows.push({
      id: g.key, kind: "account", awsAccountId: g.accountId, own,
      company, companySource, companyName: manualName,
      contactName: b.name || "", contactEmail: b.email || "", country: b.country || (m.prospect ? m.prospect.country : "") || "",
      licenceState: state, licenceKind: LICENCE_STATE_LABELS[state], hasLicence: list.length > 0,
      licenceCount: list.length, activeLicenceCount: list.filter((t) => isActiveLicence(t, nowMs)).length,
      trialEndMs: trialEndOf(list, nowMs), entitlements: view.entitlements, entitlementCount: view.entitlementCount,
      terms: list, agreements, agreementCount: agreements.length, activeAgreementCount: agreements.filter(isActiveAgreement).length,
      match: m.status, how: m.how, manual: m.manual || "", manualAgreementIds: m.manualAgreementIds || [],
      prospectId: m.prospect ? m.prospect.id : "", prospectName: m.prospect ? m.prospect.name : "", prospectCountry: m.prospect ? m.prospect.country : "",
      leadId: m.lead ? m.lead.id : "", leadName, leadStage: m.lead ? m.lead.stage : "",
      onboarding: own ? "" : onboardingOf(m, b), suggestions: own ? [] : m.suggestions, contactsError,
      savedProspectId: s ? s.prospectId : "", savedLeadId: s ? s.leadId : "",
    });
  }
  const leadOnAccount = new Set(rows.map((r) => r.leadId).filter(Boolean));
  const accountIds = new Set(rows.map((r) => r.awsAccountId).filter(Boolean));
  for (const l of live) {
    const acct = awsId(l.company && l.company.awsAccountId);
    if (l.stage !== WON_STAGE || leadOnAccount.has(l.id) || (acct && accountIds.has(acct))) continue;
    const c = (l.contacts || []).find((k) => k.email) || (l.contacts || [])[0] || {};
    const p = prospects.find((x) => x.id === l.prospectId) || null;
    rows.push({
      id: `lead:${l.id}`, kind: "lead", awsAccountId: acct, own: false,
      company: (l.company && l.company.name) || "", companySource: "lead", companyName: "",
      contactName: c.name || "", contactEmail: c.email || "", country: ((l.company && l.company.countries) || [])[0] || "",
      licenceState: "none", licenceKind: LICENCE_STATE_LABELS.none, hasLicence: false, licenceCount: 0, activeLicenceCount: 0,
      trialEndMs: 0, entitlements: "", entitlementCount: 0, terms: [], agreements: [], agreementCount: 0, activeAgreementCount: 0,
      match: MATCH.awaiting, how: "Won lead with no agreement yet", manual: "", manualAgreementIds: [],
      prospectId: p ? p.id : "", prospectName: p ? p.name : "", prospectCountry: p ? p.country : "",
      leadId: l.id, leadName: (l.company && l.company.name) || "", leadStage: l.stage,
      onboarding: "", suggestions: [], contactsError: "", savedProspectId: "", savedLeadId: "",
    });
  }
  const ordered = sortAccountRows(rows);
  return { rows: ordered, review: ordered.filter((r) => r.kind === "account" && !r.own && r.match === MATCH.review), noAccount };
}

// Accounts with a company name first (A–Z), then unnamed by account ID, won leads after,
// PH's own account last.
export function sortAccountRows(rows) {
  const rank = (r) => (r.own ? 3 : r.kind === "lead" ? 2 : r.companySource && r.company ? 0 : 1);
  return (rows || []).slice().sort((a, b) => (rank(a) - rank(b))
    || String(a.company).localeCompare(String(b.company), undefined, { sensitivity: "base" })
    || String(a.awsAccountId).localeCompare(String(b.awsAccountId)) || String(a.id).localeCompare(String(b.id)));
}

// The figures at the top, per AWS account, PH's own left out. Each is a filter (FIGURES).
export function accountSummary(rows, nowMs = Date.now()) {
  const list = (rows || []).filter((r) => r.kind === "account" && !r.own);
  const soon = nowMs + ENDING_SOON_DAYS * DAY_MS;
  return {
    accounts: list.length,
    trialOnly: list.filter((r) => r.licenceState === "trial").length,
    paid: list.filter((r) => r.licenceState === "paid" || r.licenceState === "both").length,
    licences: list.reduce((n, r) => n + r.licenceCount, 0),
    endingSoon: list.filter((r) => endingSoon(r, nowMs, soon)).length,
    review: list.filter((r) => r.match === MATCH.review).length,
    awaiting: (rows || []).filter((r) => r.kind === "lead").length,
  };
}
const endingSoon = (r, nowMs, soon) => r.terms.some((t) => t.licenceType === "Trial" && isActiveLicence(t, nowMs) && t.endMs > nowMs && t.endMs <= soon);

// What each summary figure shows when pressed.
export const FIGURES = {
  trialOnly: { label: "Free trial only", test: (r) => r.licenceState === "trial" },
  paid: { label: "Paid", test: (r) => r.licenceState === "paid" || r.licenceState === "both" },
  licences: { label: "Licences", test: (r) => r.hasLicence },
  endingSoon: { label: `Trials ending in ${ENDING_SOON_DAYS} days`, test: (r, nowMs) => endingSoon(r, nowMs, nowMs + ENDING_SOON_DAYS * DAY_MS) },
};

// The rows the table shows. By default, accounts with at least one licence; showAll adds the
// rest (accounts with agreements only, won leads awaiting one). A pressed figure narrows to its
// accounts (PH's own is never in a figure); hideOwn drops PH's own; query matches company,
// account ID, contact, TAM company or lead.
export function filterAccountRows(rows, { figure = "", showAll = false, hideOwn = false, query = "", nowMs = Date.now() } = {}) {
  const f = FIGURES[figure];
  const q = String(query || "").trim().toLowerCase();
  const digits = q.replace(/[\s-]/g, "");
  return (rows || []).filter((r) => {
    if (r.kind === "terms") return false;
    if (f) { if (r.own || r.kind !== "account" || !f.test(r, nowMs)) return false; }
    else if (!showAll && !r.hasLicence) return false;
    if (hideOwn && r.own) return false;
    if (!q) return true;
    const hay = [r.company, r.awsAccountId, r.contactName, r.contactEmail, r.prospectName, r.leadName, r.licenceKind, r.country, ...r.agreements.map((a) => a.agreementId)].join(" ").toLowerCase();
    return hay.includes(q) || (digits.length >= 3 && /^\d+$/.test(digits) && String(r.awsAccountId).includes(digits));
  });
}
