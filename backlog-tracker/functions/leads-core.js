// GENERATED from public/js/leads-core.js by test/leads-core-copy.mjs.
// Do not edit: change the source and run  node test/leads-core-copy.mjs --write
"use strict";
// Promote › Leads: the data rules behind the page (leads-page.js) and, as a
// generated CommonJS copy, the MCP tools (functions/leads.js). Pure functions
// only: no DOM, no Firestore, so test/leads.test.mjs drives them directly.
//
// One document per company (or, for a network operator inquiry, per person) in `leads/{id}`:
//   leadType       "company" (the default, a retail/company lead) or "operator" (an individual
//                  asking about becoming a network operator, from the Run Your Own RMN page's
//                  product tour gate; shown as "Network operator inquiry")
//   company        { name, website, industry, countries[], storeCount|null, awsAccountId (12 digits or ""),
//                    altNames[] (other names it goes by, up to 20), emailDomains[] (its staff's email domains,
//                    up to 20); each list is left out when empty }
//                  (name is required for a company lead; a network operator inquiry usually has none)
//   operator       { region, background, audience, networkIndustry, message, form } on a network operator
//                  inquiry: where they plan to operate, their background (a BACKGROUNDS key), who they are
//                  (an AUDIENCES key, "I am" on the form), the industry they want to run their network in
//                  (free text: one of the website's industries or "Other: <text>"), their message, and which
//                  website form sent it (OPERATOR_FORMS: request or tour). Each is "" on a lead that
//                  predates it; the person is the lead's single contact
//   contacts[]     { id, name, jobTitle, buyingRole, email, linkedin, awsAccountId (12 digits or ""), enrichment? }
//   stage          one of STAGES (a company lead) or OPERATOR_STAGES (a network operator inquiry)
//   source         where it came from ("Website form", "Manual", ...)
//   assignee       a member's email, or ""
//   customerAccount { id, name } once the lead has converted, else null
//   prospectId     the Prospects (TAM) record it belongs to (converted from, or matched when it came in), else absent
//   aceOpportunityId  the linked AWS ACE opportunity (written by the functions), else absent; its AWS funding
//                  check lives in leadFunding/{id} (functions/partner-central.js, public/js/funding-core.js)
//   inboundCount   how many times someone from this company and country came in (website form or New lead)
//   enrichment     { at, by, techStack[], summary, sources[{source,status,message}] }
//   test           true for a lead submitted with the website's test flag
//   partnerCentral AWS Partner Central lead enrichment (server-written by functions/pc-lead-enrich.js, an
//                  editor's save keeps it): { status sending|running|done|not-sent|error, reason, catalog
//                  Sandbox|AWS, engagementId, taskId, attempts, checks, sentAt, finishedAt, autoPromotedAt,
//                  customer{accountName, geo, region, subRegion, country, industry, subIndustry, segment,
//                  companySize, eligiblePrograms[], publicProfileSummary}, insights{leadReadiness,
//                  marketplaceEngagement, solutionScore, solutionCategory, solutionSubCategory,
//                  recommendedChannel, outreachWindows[{day, start, end}]} }; see normalisePartnerCentral
//   sourceLabel / sourceDetail  which website form ("Interactive product tour – Telco") and demo ("Personalisation"), "" when not sent
//   websiteActivity[]  { at (ISO), label, detail, page }, every website submission, the 20 newest
//   sourcePage / sourceIndustry  the page and industry a website lead came from
//   history[]      { at (ISO), by (email), kind, text }, the newest 100: notes and every change an agent or the board made
//   archivedAt / archivedByEmail  set when archived (recoverable); the board hides an archived lead
//   createdAt / updatedAt / stageChangedAt / createdByEmail / updatedByEmail

const STAGES = [
  { key: "lead", label: "Lead" },
  { key: "hot-lead", label: "Hot Lead" },
  { key: "demo", label: "Demo" },
  { key: "post-demo", label: "Post-demo" },
  { key: "closed-won", label: "Closed Won" },
  { key: "closed-lost", label: "Lost" },
];
const STAGE_KEYS = STAGES.map((s) => s.key);
const DEFAULT_STAGE = "lead";

// Network operator inquiries (key "operator") are individuals, not companies: their own type and
// their own pipeline, so they are never mixed with retail/company leads.
const LEAD_TYPES = [
  { key: "company", label: "Retail / company" },
  { key: "operator", label: "Network operator inquiry" },
];
const LEAD_TYPE_KEYS = LEAD_TYPES.map((t) => t.key);
const DEFAULT_LEAD_TYPE = "company";
const OPERATOR_STAGES = [
  { key: "applied", label: "Applied" },
  { key: "screening", label: "Screening" },
  { key: "intro-call", label: "Intro call" },
  { key: "approved", label: "Approved" },
  { key: "not-a-fit", label: "Not a fit" },
];
const OPERATOR_STAGE_KEYS = OPERATOR_STAGES.map((s) => s.key);
const OPERATOR_DEFAULT_STAGE = "applied";
const ALL_STAGE_KEYS = [...STAGE_KEYS, ...OPERATOR_STAGE_KEYS];
// "Your background" on the Run Your Own RMN page's gate form.
const BACKGROUNDS = [
  { key: "agency", label: "Agency media or account management" },
  { key: "adtech", label: "Ad-tech sales or partnerships" },
  { key: "retail-media", label: "Retail media" },
  { key: "creative-agency", label: "Creative agency" },
  { key: "retail-owner", label: "Retail business owner or manager" },
  { key: "marketing", label: "Marketing" },
  { key: "other", label: "Something else" },
];
// "I am" on the same form: who is asking.
const AUDIENCES = [
  { key: "individual", label: "An individual operator" },
  { key: "team", label: "Part of an operator team" },
  { key: "retailer", label: "A small to medium retailer" },
];
const OPERATOR_SOURCE_LABEL = "Run Your Own RMN page – product tour";
// Which form on the Run Your Own RMN page sent a network operator inquiry:
// request (Request further information) or tour (the product tour gate).
// (Written as one string: the word tour in quotes reads as a Material icon name to test/icon-font.test.mjs.)
const OPERATOR_FORMS = "request tour".split(" ");
const operatorFormKey = (v) => { const s = String(v == null ? "" : v).trim().toLowerCase(); return OPERATOR_FORMS.includes(s) ? s : ""; };

const BUYING_ROLES = [
  { key: "decision-maker", label: "Decision maker" },
  { key: "champion", label: "Champion" },
  { key: "influencer", label: "Influencer" },
  { key: "technical-evaluator", label: "Technical evaluator" },
  { key: "procurement", label: "Procurement" },
];
const BUYING_ROLE_KEYS = BUYING_ROLES.map((r) => r.key);

const HISTORY_LIMIT = 100;
const NOTE_MAX = 2000;
const LIMITS = { region: 200, networkIndustry: 120, message: 1000, name: 120, website: 300, industry: 120, source: 80, sourceLabel: 120, sourceDetail: 120, activity: 20, jobTitle: 120, email: 200, linkedin: 300, countries: 60, contacts: 25, country: 60, altNames: 20, altName: 80, emailDomains: 20, emailDomain: 253 };

const stageLabel = (key) => ([...STAGES, ...OPERATOR_STAGES].find((s) => s.key === key) || { label: String(key || "") }).label;
const roleLabel = (key) => (BUYING_ROLES.find((r) => r.key === key) || { label: "" }).label;
// Any stage of either pipeline; isStageFor checks the lead's own pipeline.
const isStage = (key) => ALL_STAGE_KEYS.includes(key);
const isClosed = (stage) => stage === "closed-won" || stage === "closed-lost" || stage === "approved" || stage === "not-a-fit";

// "operator" (the network operator type) for anything naming an operator as a word
// ("operator", "network operator", "Network operator inquiry"), else "company".
// The website sends "operator". No other key is accepted for this type.
const leadTypeOf = (v) => (/\boperator\b/i.test(String(v == null ? "" : v)) ? "operator" : DEFAULT_LEAD_TYPE);
const leadTypeLabel = (key) => (LEAD_TYPES.find((t) => t.key === key) || LEAD_TYPES[0]).label;
const stagesFor = (type) => (type === "operator" ? OPERATOR_STAGES : STAGES);
const defaultStageFor = (type) => (type === "operator" ? OPERATOR_DEFAULT_STAGE : DEFAULT_STAGE);
const isStageFor = (type, key) => stagesFor(type).some((s) => s.key === key);
// A background as the form sends it (its key or its label, any case) -> its key;
// "" when blank; "other" for anything else.
function backgroundKey(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  if (!s) return "";
  const hit = BACKGROUNDS.find((b) => b.key === s || b.label.toLowerCase() === s);
  return hit ? hit.key : "other";
}
const backgroundLabel = (key) => (BACKGROUNDS.find((b) => b.key === key) || { label: "" }).label;
// "I am" as the form sends it (its key or its label, any case) -> its key;
// "" when blank or not one of the options.
function audienceKey(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  const hit = s && AUDIENCES.find((a) => a.key === s || a.label.toLowerCase() === s);
  return hit ? hit.key : "";
}
const audienceLabel = (key) => (AUDIENCES.find((a) => a.key === key) || { label: "" }).label;
// What a card and the drawer call a lead: the company, or for a network operator inquiry the person.
function leadName(l) {
  const c = (l && l.company) || {};
  if (c.name) return c.name;
  const p = l && Array.isArray(l.contacts) ? l.contacts[0] : null;
  return (p && (p.name || p.email)) || "Unnamed lead";
}

const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

// Alternative names and email domains on a lead's company (ticket
// 5P5gRTqU6Sw8FchFaClj): the same rules as prospects-core.js parseAltNames /
// parseEmailDomains (test/leads.test.mjs checks the two agree). The walkthrough
// logo lookup matches on them; see prospects-core.js matchBrand.
const keyOf = (name) => String(name == null ? "" : name).toLowerCase().replace(/[^a-z0-9]+/g, "");
const FREE_MAIL = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com", "yahoo.com", "yahoo.co.uk", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "mail.com", "zoho.com", "btinternet.com", "sky.com", "virginmedia.com", "web.de", "orange.fr", "free.fr", "qq.com", "163.com"];
function parseAltNames(v, errors, ownName) {
  const parts = Array.isArray(v) ? v : String(v == null ? "" : v).split(/[,;\n]/);
  const own = keyOf(ownName);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const s = String(p == null ? "" : p).replace(/\s+/g, " ").trim();
    const k = keyOf(s);
    if (!k) continue;
    if (s.length > LIMITS.altName) { if (errors) errors.push(`Alternative name "${s.slice(0, 40)}…" is longer than ${LIMITS.altName} characters.`); continue; }
    if (k === own || seen.has(k)) continue;
    seen.add(k); out.push(s);
  }
  if (out.length > LIMITS.altNames) { if (errors) errors.push(`At most ${LIMITS.altNames} alternative names per company.`); return out.slice(0, LIMITS.altNames); }
  return out;
}
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function normaliseEmailDomain(v) {
  let s = String(v == null ? "" : v).trim().toLowerCase().replace(/^@/, "");
  if (!s) return "";
  if (/[/:]/.test(s)) { try { s = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase(); } catch { s = ""; } }
  s = s.replace(/^www\./, "").replace(/\.$/, "");
  if (!HOST_RE.test(s)) return null;
  if (/^(com|co|org|net|gov|edu|ac|or|ne|go|ltd|plc|nom|id)\.[a-z]{2}$/.test(s)) return null;
  return s;
}
function parseEmailDomains(v, errors) {
  const parts = Array.isArray(v) ? v : String(v == null ? "" : v).split(/[,;\s]+/);
  const out = [];
  for (const p of parts) {
    const raw = String(p == null ? "" : p).trim();
    if (!raw) continue;
    const d = normaliseEmailDomain(raw);
    if (d === null) { if (errors) errors.push(`"${raw.slice(0, 60)}" isn't an email domain like example.com.`); continue; }
    if (FREE_MAIL.includes(d)) { if (errors) errors.push(`${d} is a free mail provider, so it can't identify a company.`); continue; }
    if (d && !out.includes(d)) out.push(d);
  }
  if (out.length > LIMITS.emailDomains) { if (errors) errors.push(`At most ${LIMITS.emailDomains} email domains per company.`); return out.slice(0, LIMITS.emailDomains); }
  return out;
}

// "UK, France ; Germany" -> ["UK","France","Germany"] (no duplicates, in order).
function parseCountries(v) {
  const parts = Array.isArray(v) ? v : String(v == null ? "" : v).split(/[,;\n]/);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const c = str(p, LIMITS.country);
    if (c && !seen.has(c.toLowerCase())) { seen.add(c.toLowerCase()); out.push(c); }
  }
  return out.slice(0, LIMITS.countries);
}

function parseStoreCount(v) {
  if (v === "" || v == null) return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN;
}

// A website or LinkedIn address as typed ("example.com") -> a full https URL,
// "" when blank, null when it can't be one.
function normaliseUrl(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  let u;
  try { u = new URL(withScheme); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!u.hostname.includes(".")) return null;
  return u.href.replace(/\/$/, "");
}

// An AWS account ID is exactly 12 digits ("1234-5678-9012" and spaces are tidied
// to "123456789012"). "" when blank; null when it can't be one.
function normaliseAwsAccountId(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return "";
  const digits = s.replace(/[\s-]/g, "");
  return /^\d{12}$/.test(digits) ? digits : null;
}

function newContactId() { return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

function blankContact() {
  return { id: newContactId(), name: "", jobTitle: "", buyingRole: "", email: "", linkedin: "", awsAccountId: "" };
}

function blankLead(email = "", type = DEFAULT_LEAD_TYPE) {
  const leadType = type === "operator" ? "operator" : DEFAULT_LEAD_TYPE;
  return {
    leadType,
    company: { name: "", website: "", industry: "", countries: [], storeCount: null, awsAccountId: "" },
    contacts: [blankContact()],
    ...(leadType === "operator" ? { operator: { region: "", background: "", audience: "", networkIndustry: "", message: "", form: "" } } : {}),
    stage: defaultStageFor(leadType), source: "Manual", assignee: email || "", customerAccount: null,
  };
}

// The text fields of the form -> the document's fields, or { errors }.
// `form` is what the page gathers: countries as a string, storeCount as typed.
// leadType "operator" (an individual): no company name is needed, the person
// is the first contact and must have a name, and region/background/audience,
// networkIndustry, message and form are kept.
function leadFromForm(form) {
  const errors = [];
  const f = form || {};
  const leadType = f.leadType === "operator" ? "operator" : DEFAULT_LEAD_TYPE;
  const operator = leadType === "operator";
  const name = str(f.name, LIMITS.name);
  if (!name && !operator) errors.push("Company name is required.");
  const website = normaliseUrl(f.website);
  if (website === null) errors.push("Website isn't a valid address.");
  const storeCount = parseStoreCount(f.storeCount);
  if (Number.isNaN(storeCount)) errors.push("Store count must be a number.");
  const companyAws = normaliseAwsAccountId(f.awsAccountId);
  if (companyAws === null) errors.push("Company AWS account ID must be exactly 12 digits.");
  const altNames = parseAltNames(f.altNames, errors, name);
  const emailDomains = parseEmailDomains(f.emailDomains, errors);
  const stage = f.stage == null || f.stage === "" ? defaultStageFor(leadType) : f.stage;
  if (!isStageFor(leadType, stage)) errors.push("Pick a stage from the list.");
  const contacts = [];
  const rows = Array.isArray(f.contacts) ? f.contacts : [];
  if (rows.length > LIMITS.contacts) errors.push(`A lead holds up to ${LIMITS.contacts} contacts.`);
  rows.forEach((c, i) => {
    const row = c || {};
    const cname = str(row.name, LIMITS.name);
    const blank = !cname && !str(row.email, LIMITS.email) && !str(row.jobTitle, LIMITS.jobTitle) && !str(row.linkedin, LIMITS.linkedin) && !str(row.awsAccountId, 20);
    if (blank) return; // an untouched row is not a contact
    if (!cname) { errors.push(`Contact ${i + 1} needs a name.`); return; }
    const email = str(row.email, LIMITS.email);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`${cname}: that email address isn't valid.`);
    const linkedin = normaliseUrl(row.linkedin);
    if (linkedin === null) errors.push(`${cname}: LinkedIn isn't a valid address.`);
    const awsAccountId = normaliseAwsAccountId(row.awsAccountId);
    if (awsAccountId === null) errors.push(`${cname}: AWS account ID must be exactly 12 digits.`);
    const buyingRole = row.buyingRole || "";
    if (buyingRole && !BUYING_ROLE_KEYS.includes(buyingRole)) errors.push(`${cname}: pick a buying role from the list.`);
    const contact = { id: str(row.id, 40) || newContactId(), name: cname, jobTitle: str(row.jobTitle, LIMITS.jobTitle), buyingRole, email, linkedin: linkedin || "", awsAccountId: awsAccountId || "" };
    if (row.enrichment && typeof row.enrichment === "object") contact.enrichment = row.enrichment;
    contacts.push(contact);
  });
  if (operator && !contacts.length && !errors.length) errors.push("Give the person's name.");
  if (errors.length) return { errors };
  return {
    errors: [],
    fields: {
      leadType,
      company: { name, website: website || "", industry: str(f.industry, LIMITS.industry), countries: parseCountries(f.countries), storeCount, awsAccountId: companyAws || "", ...(altNames.length ? { altNames } : {}), ...(emailDomains.length ? { emailDomains } : {}) },
      contacts,
      ...(operator ? { operator: operatorFields(f) } : {}),
      stage,
      source: str(f.source, LIMITS.source) || "Manual",
      assignee: str(f.assignee, LIMITS.email).toLowerCase(),
    },
  };
}

// A network operator inquiry's own fields, from the form, an agent or the website.
function operatorFields(f) {
  return {
    region: str(f.region, LIMITS.region), background: backgroundKey(f.background), audience: audienceKey(f.audience),
    networkIndustry: str(f.networkIndustry, LIMITS.networkIndustry), message: str(f.message, LIMITS.message), form: operatorFormKey(f.form),
  };
}

// A website form submission -> a lead's fields (Field mapping is the Leads
// form's own: the same names, so nothing is re-keyed). Accepts the lead form's
// keys (name/company, website, industry, countries, storeCount, contactName,
// jobTitle, email, linkedin) plus page, industry and test. `test` is true for
// true/"1"/"true"/"yes"/"on". Returns { errors } or { errors: [], fields, contact, test }.
// GA4 ids the website captured from the visitor's _ga cookies (ph-website PH GA4 snippet), so offline ACE stage changes
// can be sent to GA4 by Measurement Protocol (functions/ace-ga4.js). Validated, never invented: no consent, no id.
const GA_CLIENT_ID = /^\d{1,20}\.\d{9,11}$/;
const GA_SESSION_ID = /^\d{9,11}$/;
function gaEntryFromWebsite(p, at) {
  const x = p || {};
  const clientId = String(x.gaClientId || x.ga_client_id || "").trim();
  if (!GA_CLIENT_ID.test(clientId)) return null;
  const sessionId = String(x.gaSessionId || x.ga_session_id || "").trim();
  return { clientId, sessionId: GA_SESSION_ID.test(sessionId) ? sessionId : "", leadSource: str(x.leadSource || x.lead_source, LIMITS.source), at: at || new Date().toISOString() };
}
// Newest last, one row per clientId (a repeat refreshes it), the 10 newest kept.
function mergeGaClientIds(list, entry) {
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && GA_CLIENT_ID.test(String(r.clientId || "")));
  if (!entry) return rows.slice(-10);
  return [...rows.filter((r) => r.clientId !== entry.clientId), entry].slice(-10);
}
// lead_type (or leadType) "operator" / "Network operator inquiry" is the Run Your Own
// RMN page's gate: see operatorFromWebsite.
const truthy = (v) => v === true || ["1", "true", "yes", "on"].includes(String(v == null ? "" : v).trim().toLowerCase());
function leadFromWebsite(p) {
  const x = p || {};
  if (leadTypeOf(x.lead_type || x.leadType) === "operator") return operatorFromWebsite(x);
  const test = truthy(x.test);
  const contactName = str(x.contactName || x.contact_name || x.fullName || x.full_name, LIMITS.name);
  const r = leadFromForm({
    name: x.company || x.companyName || x.company_name || x.name,
    website: x.website, industry: x.industry, countries: x.countries || x.country, storeCount: x.storeCount || x.stores,
    contacts: [{ name: contactName || String(x.email || "").split("@")[0], jobTitle: x.jobTitle || x.job_title, email: x.email, linkedin: x.linkedin }],
    stage: DEFAULT_STAGE, source: "Website", assignee: "",
  });
  if (r.errors.length) return { errors: r.errors };
  const page = str(x.page || x.pageUrl || x.page_url, 300);
  return {
    errors: [], test,
    fields: {
      ...r.fields, source: "website", sourcePage: page, sourceIndustry: str(x.pageIndustry || x.page_industry || x.industry, LIMITS.industry), test,
      sourceLabel: str(x.sourceLabel || x.source_label, LIMITS.sourceLabel), sourceDetail: str(x.sourceDetail || x.source_detail, LIMITS.sourceDetail),
    },
    contact: r.fields.contacts[0] || null,
  };
}

// The Run Your Own RMN page's product tour gate -> a network operator inquiry: an individual,
// no company. Fields: full_name (or fullName/contactName/name), email,
// linkedin (optional; an address that isn't one is dropped rather than losing
// the lead), operating_region (or operatingRegion/region/where_operate/location),
// background (a BACKGROUNDS key or label), audience ("I am": an AUDIENCES key or label),
// network_industry (or networkIndustry: the industry they want to run their network in, up to
// 120 characters), message (up to 1,000; longer is cut), form ("request" for Request further
// information, tour for the product tour gate), lead_source (stored as sourceLabel,
// "Run Your Own RMN page – product tour" when not sent), page and test.
function operatorFromWebsite(p) {
  const x = p || {};
  const test = truthy(x.test);
  const email = str(x.email, LIMITS.email);
  const name = str(x.full_name || x.fullName || x.contactName || x.contact_name || x.name, LIMITS.name) || email.split("@")[0];
  const errors = [];
  if (!name) errors.push("Give the person's name or email.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("That email address isn't valid.");
  if (errors.length) return { errors };
  const contact = { id: newContactId(), name, jobTitle: "", buyingRole: "", email, linkedin: normaliseUrl(x.linkedin || x.linkedIn || x.linkedin_url) || "", awsAccountId: "" };
  const region = str(x.operating_region || x.operatingRegion || x.region || x.where_operate || x.whereOperate || x.location, LIMITS.region);
  return {
    errors: [], test, contact,
    fields: {
      leadType: "operator",
      company: { name: "", website: "", industry: "", countries: [], storeCount: null, awsAccountId: "" },
      contacts: [contact],
      operator: operatorFields({ region, background: x.background, audience: x.audience, networkIndustry: x.network_industry || x.networkIndustry, message: x.message, form: x.form }),
      stage: OPERATOR_DEFAULT_STAGE, source: "website", assignee: "",
      sourcePage: str(x.page || x.pageUrl || x.page_url, 300), sourceIndustry: "", test,
      sourceLabel: str(x.lead_source || x.leadSource || x.sourceLabel || x.source_label, LIMITS.sourceLabel) || OPERATOR_SOURCE_LABEL,
      sourceDetail: str(x.sourceDetail || x.source_detail, LIMITS.sourceDetail),
    },
  };
}

// A stored document, tolerant of anything an older writer left out.
function normaliseLead(id, d) {
  const x = d || {};
  const c = x.company || {};
  const leadType = x.leadType === "operator" ? "operator" : DEFAULT_LEAD_TYPE;
  const fr = x.operator && typeof x.operator === "object" ? x.operator : {};
  return {
    id,
    leadType,
    operator: leadType === "operator" ? {
      region: String(fr.region || ""), background: String(fr.background || ""), audience: audienceKey(fr.audience),
      networkIndustry: String(fr.networkIndustry || ""), message: String(fr.message || ""), form: operatorFormKey(fr.form),
    } : null,
    company: {
      name: String(c.name || ""), website: String(c.website || ""), industry: String(c.industry || ""),
      countries: Array.isArray(c.countries) ? c.countries.map(String) : [],
      storeCount: typeof c.storeCount === "number" ? c.storeCount : null,
      awsAccountId: String(c.awsAccountId || ""),
      altNames: Array.isArray(c.altNames) ? c.altNames.map(String).filter(Boolean).slice(0, LIMITS.altNames) : [],
      emailDomains: Array.isArray(c.emailDomains) ? c.emailDomains.map((v) => String(v).toLowerCase()).filter(Boolean).slice(0, LIMITS.emailDomains) : [],
    },
    contacts: (Array.isArray(x.contacts) ? x.contacts : []).map((k) => ({
      id: String((k && k.id) || ""), name: String((k && k.name) || ""), jobTitle: String((k && k.jobTitle) || ""),
      buyingRole: String((k && k.buyingRole) || ""), email: String((k && k.email) || ""), linkedin: String((k && k.linkedin) || ""),
      awsAccountId: String((k && k.awsAccountId) || ""),
      enrichment: k && k.enrichment && typeof k.enrichment === "object" ? k.enrichment : null,
    })),
    stage: isStageFor(leadType, x.stage) ? x.stage : defaultStageFor(leadType),
    source: String(x.source || ""),
    assignee: String(x.assignee || ""),
    test: x.test === true,
    sourcePage: String(x.sourcePage || ""),
    sourceIndustry: String(x.sourceIndustry || ""),
    sourceLabel: String(x.sourceLabel || ""),
    sourceDetail: String(x.sourceDetail || ""),
    gaClientIds: mergeGaClientIds(x.gaClientIds, null),
    websiteActivity: (Array.isArray(x.websiteActivity) ? x.websiteActivity : []).filter((a) => a && typeof a === "object")
      .map((a) => ({ at: typeof a.at === "string" ? a.at : "", atMs: ms(a.at), label: String(a.label || ""), detail: String(a.detail || ""), page: String(a.page || "") })),
    prospectId: String(x.prospectId || ""),
    // The ACE opportunity linked to the lead (written by the functions), "" when none.
    aceOpportunityId: String(x.aceOpportunityId || ""),
    // Older leads have no count: their website submissions are what came in.
    inboundCount: typeof x.inboundCount === "number" && x.inboundCount > 0 ? Math.round(x.inboundCount) : (Array.isArray(x.websiteActivity) ? x.websiteActivity.length : 0),
    archived: !!x.archivedAt,
    history: (Array.isArray(x.history) ? x.history : []).filter((h) => h && typeof h === "object")
      .map((h) => ({ at: typeof h.at === "string" ? h.at : "", atMs: ms(h.at), by: String(h.by || ""), kind: String(h.kind || ""), text: String(h.text || "") })),
    customerAccount: x.customerAccount && typeof x.customerAccount === "object" ? { id: String(x.customerAccount.id || ""), name: String(x.customerAccount.name || "") } : null,
    enrichment: x.enrichment && typeof x.enrichment === "object" ? x.enrichment : null,
    // The walkthrough brand (functions/walkthrough-brand.js), written by the functions; null when none.
    walkthroughBrand: x.walkthroughBrand && typeof x.walkthroughBrand === "object" && !Array.isArray(x.walkthroughBrand) && x.walkthroughBrand.name ? x.walkthroughBrand : null,
    partnerCentral: normalisePartnerCentral(x.partnerCentral),
    tam: x.tam && typeof x.tam === "object" && !Array.isArray(x.tam) ? x.tam : null, // read-only: no TAM data model yet
    // Priority within its lane (lower is higher up); null until someone orders the lane by dragging.
    rank: typeof x.rank === "number" && Number.isFinite(x.rank) ? x.rank : null,
    updatedAtMs: ms(x.updatedAt), createdAtMs: ms(x.createdAt), stageChangedAtMs: ms(x.stageChangedAt),
  };
}
function ms(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; }
  return 0;
}

// { lead: [..], "hot-lead": [..], ... }: newest change first inside a lane.
// type "operator" gives the operator pipeline's lanes; pass only that type's leads.
function groupByStage(leads, type = DEFAULT_LEAD_TYPE) {
  const keys = stagesFor(type).map((s) => s.key);
  const lanes = Object.fromEntries(keys.map((k) => [k, []]));
  for (const l of leads || []) (lanes[l.stage] || lanes[defaultStageFor(type)]).push(l);
  for (const k of keys) lanes[k].sort(compareInLane);
  return lanes;
}

// ── Priority within a lane (15 Nov 2026) ─────────────────────────────────
// A lane reads top to bottom as the order to deal with its leads: the top
// card is the one to work next. Dragging a card up or down its lane (or
// Move up / Move down / Move to top in its summary) sets `rank`, a number,
// lower is higher. Ranked leads come first in rank order; a lead nobody has
// ranked yet (a new one, or every lead before this existed) follows them,
// newest change first, which is how every lane was ordered before.
function compareInLane(a, b) {
  const ra = typeof a.rank === "number" ? a.rank : null;
  const rb = typeof b.rank === "number" ? b.rank : null;
  if (ra != null && rb != null && ra !== rb) return ra - rb;
  if (ra != null && rb == null) return -1;
  if (ra == null && rb != null) return 1;
  return (b.updatedAtMs - a.updatedAtMs) || leadName(a).localeCompare(leadName(b));
}
const RANK_STEP = 1024;
// The rank writes that put lead `id` at position `index` of `lane` (the lane
// it is going to, in its displayed order; it may or may not already hold the
// lead). Returns [{id, rank}], only for leads whose rank changes. When the
// new place sits between two ranked neighbours it takes the midpoint (one
// write); otherwise (an unranked neighbour, or no room left between two
// ranks) the whole lane is renumbered in steps of RANK_STEP.
function planLaneOrder(lane, id, index) {
  const rest = (lane || []).filter((l) => l && l.id !== id);
  const at = Math.max(0, Math.min(Number.isFinite(index) ? Math.floor(index) : 0, rest.length));
  const moving = (lane || []).find((l) => l && l.id === id) || { id, rank: null };
  const order = [...rest.slice(0, at), moving, ...rest.slice(at)];
  const num = (l) => (l && typeof l.rank === "number" && Number.isFinite(l.rank) ? l.rank : null);
  const prev = at > 0 ? rest[at - 1] : null;
  const next = at < rest.length ? rest[at] : null;
  const pr = prev ? num(prev) : null, nr = next ? num(next) : null;
  const ranked = (!prev || pr != null) && (!next || nr != null);
  if (ranked) {
    let rank;
    if (prev && next) rank = (pr + nr) / 2;
    else if (prev) rank = pr + RANK_STEP;
    else if (next) rank = nr - RANK_STEP;
    else rank = 0;
    const roomy = (!prev || rank > pr) && (!next || rank < nr) && (!prev || !next || nr - pr > 1e-6);
    if (roomy) return num(moving) === rank ? [] : [{ id, rank }];
  }
  return order.map((l, i) => ({ id: l.id, rank: (i + 1) * RANK_STEP })).filter((w) => num(order.find((l) => l.id === w.id)) !== w.rank);
}
// The rank that puts a lead at the top of `lane` (a lead moved to another
// stage without a drop position lands at the top, as it did before ranks).
function topRank(lane, id) {
  const ranks = (lane || []).filter((l) => l && l.id !== id && typeof l.rank === "number").map((l) => l.rank);
  return ranks.length ? Math.min(...ranks) - RANK_STEP : 0;
}

// One line of a lead's history, and the list after adding it (newest last, capped).
function historyEntry(by, kind, text, at) {
  return { at: at || new Date().toISOString(), by: str(by, LIMITS.email), kind: str(kind, 30), text: str(text, NOTE_MAX) };
}
function appendHistory(history, entry) {
  const list = Array.isArray(history) ? history.filter((h) => h && typeof h === "object") : [];
  return [...list, entry].slice(-HISTORY_LIMIT);
}

// A lead may only be marked converted by naming the customer account it became.
function conversionFields(account) {
  const a = account || {};
  const name = str(a.name, LIMITS.name);
  const id = str(a.id, 100);
  if (!name && !id) return { error: "Name the customer account this lead became (a name, an id, or both)." };
  return { fields: { stage: "closed-won", customerAccount: { id, name: name || id } } };
}

// What the enrichment run adds to a company's own fields: only blanks are
// filled, so a figure a person typed is never overwritten. Returns the
// company fields to write and the keys that changed.
function mergeCompanyEnrichment(company, found) {
  const c = company || {};
  const f = found || {};
  const out = { ...c };
  const changed = [];
  if (!c.storeCount && typeof f.storeCount === "number" && f.storeCount > 0) { out.storeCount = f.storeCount; changed.push("storeCount"); }
  if ((!c.industry) && f.industry) { out.industry = str(f.industry, LIMITS.industry); changed.push("industry"); }
  const have = new Set((c.countries || []).map((x) => x.toLowerCase()));
  const add = parseCountries(f.countries || []).filter((x) => !have.has(x.toLowerCase()));
  if (add.length) { out.countries = [...(c.countries || []), ...add].slice(0, LIMITS.countries); changed.push("countries"); }
  if (!c.website && f.website) { out.website = f.website; changed.push("website"); }
  return { company: out, changed };
}

// Someone else from a lead's company and country came in: keep what the lead
// has, fill its blank company fields, add each new contact (one already there,
// same email, else same name, is not added twice) and count the arrival.
// `cur` is the normalised lead; `fields` the incoming lead's fields. Returns
// { company, contacts, inboundCount, added } (added: how many contacts were new).
function mergeInbound(cur, fields, newContacts) {
  const f = fields || {};
  const fc = f.company || {};
  const contacts = cur.contacts.map(({ enrichment, ...c }) => (enrichment ? { ...c, enrichment } : c));
  let added = 0;
  for (const c of newContacts || []) {
    if (!c || !c.name) continue;
    const dup = contacts.some((k) => (c.email && k.email && k.email.toLowerCase() === c.email.toLowerCase()) || (!c.email && k.name.toLowerCase() === c.name.toLowerCase()));
    if (!dup) { contacts.push(c); added++; }
  }
  const company = { ...cur.company };
  for (const k of ["website", "industry", "awsAccountId"]) if (!company[k] && fc[k]) company[k] = fc[k];
  if (company.storeCount == null && typeof fc.storeCount === "number") company.storeCount = fc.storeCount;
  company.countries = parseCountries([...company.countries, ...(fc.countries || [])]);
  return { company, contacts: contacts.slice(0, LIMITS.contacts), inboundCount: (cur.inboundCount || 0) + 1, added };
}

// "3 inbound" on a card and the summary; "" when nobody has come in.
const inboundLabel = (l) => (l && l.inboundCount ? `${l.inboundCount} inbound` : "");

// A short line for a card: "250 stores · UK, France"; for a network operator inquiry
// "I am · Where they plan to operate · Industry they want to run · Background", skipping blanks.
function companyLine(l) {
  if (l && l.leadType === "operator") {
    const f = l.operator || {};
    return [audienceLabel(f.audience), f.region, f.networkIndustry, backgroundLabel(f.background)].filter(Boolean).join(" · ");
  }
  const parts = [];
  if (l.company.storeCount != null) parts.push(`${l.company.storeCount.toLocaleString("en-GB")} ${l.company.storeCount === 1 ? "store" : "stores"}`);
  if (l.company.countries.length) parts.push(l.company.countries.slice(0, 3).join(", ") + (l.company.countries.length > 3 ? ` +${l.company.countries.length - 3}` : ""));
  return parts.join(" · ");
}

// ── AWS Partner Central lead enrichment and the lead score ──────────────────────────────────
// functions/pc-lead-enrich.js sends a new company lead to Partner Central lead enrichment and
// prospecting and stores AWS's answer on leads/{id}.partnerCentral. These rules read it for the
// card (the score chip), the summary drawer, and the server's Hot Lead promotion.
const HOT_LEAD_SCORE = 70;
const PC_STATUSES = ["sending", "running", "done", "not-sent", "error"];

// AWS gives levels as words ("HIGH", "Medium") or, for some signals, numbers: one display label.
function pcLevelLabel(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return "";
  if (/^-?\d+(\.\d+)?$/.test(s)) return s;
  const w = s.replace(/[_-]+/g, " ").toLowerCase().slice(0, 40);
  return w.charAt(0).toUpperCase() + w.slice(1);
}
// A level as a fraction of full marks, or null when AWS gave nothing usable.
function pcLevelFraction(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) { const n = Number(s); return Math.max(0, Math.min(1, n > 1 ? n / 100 : n)); }
  const w = s.replace(/[_-]+/g, " ").toLowerCase();
  if (/very high|highest/.test(w)) return 1;
  if (/very low|lowest|none/.test(w)) return 0;
  if (/high|strong/.test(w)) return 1;
  if (/medium|moderate|mid/.test(w)) return 0.6;
  if (/low|weak/.test(w)) return 0.2;
  return null;
}
const pcStr = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
const pcMs = (v) => ms(v);
function normalisePartnerCentral(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const c = v.customer && typeof v.customer === "object" ? v.customer : {};
  const i = v.insights && typeof v.insights === "object" ? v.insights : {};
  return {
    status: PC_STATUSES.includes(v.status) ? v.status : "",
    reason: pcStr(v.reason, 600),
    catalog: v.catalog === "AWS" ? "AWS" : v.catalog === "Sandbox" ? "Sandbox" : "",
    engagementId: pcStr(v.engagementId, 80),
    taskId: pcStr(v.taskId, 80),
    attempts: Number(v.attempts) || 0,
    checks: Number(v.checks) || 0,
    sentAtMs: pcMs(v.sentAt), finishedAtMs: pcMs(v.finishedAt), autoPromotedAtMs: pcMs(v.autoPromotedAt),
    customer: {
      accountName: pcStr(c.accountName, 200), geo: pcStr(c.geo, 80), region: pcStr(c.region, 80), subRegion: pcStr(c.subRegion, 80),
      country: pcStr(c.country, 10), industry: pcStr(c.industry, 120), subIndustry: pcStr(c.subIndustry, 120),
      segment: pcStr(c.segment, 80), companySize: pcStr(c.companySize, 80),
      eligiblePrograms: (Array.isArray(c.eligiblePrograms) ? c.eligiblePrograms : []).map((x) => pcStr(x, 80)).filter(Boolean).slice(0, 20),
      publicProfileSummary: pcStr(c.publicProfileSummary, 2000),
    },
    insights: {
      leadReadiness: pcLevelLabel(i.leadReadiness), marketplaceEngagement: pcLevelLabel(i.marketplaceEngagement),
      solutionScore: pcLevelLabel(i.solutionScore), solutionCategory: pcStr(i.solutionCategory, 120), solutionSubCategory: pcStr(i.solutionSubCategory, 120),
      recommendedChannel: pcStr(i.recommendedChannel, 40).toUpperCase(),
      outreachWindows: (Array.isArray(i.outreachWindows) ? i.outreachWindows : []).filter((w) => w && typeof w === "object" && w.day)
        .map((w) => ({ day: pcStr(w.day, 12).toUpperCase(), start: pcStr(w.start, 5), end: pcStr(w.end, 5) })).slice(0, 7),
    },
  };
}

// 0-100. Partner Central signals (readiness 35, AWS Marketplace engagement 20, solution fit 20,
// eligible AWS programs 10) plus what the console knows (inbound interest 10, a decision maker 5).
// A Partner Central signal not given yet counts as neutral, about a third of its weight, never zero.
// { score, hot, enriched, parts: [{ key, label, points, max, from }] }, `from` being "Partner Central",
// "console" or "not given yet".
function leadScore(lead) {
  const l = lead || {};
  const pc = l.partnerCentral && typeof l.partnerCentral === "object" && l.partnerCentral.insights ? l.partnerCentral : normalisePartnerCentral(l.partnerCentral);
  const enriched = !!(pc && pc.status === "done");
  const parts = [];
  const neutral = (max) => Math.round(max / 3);
  const level = (key, label, max, raw) => {
    const f = enriched ? pcLevelFraction(raw) : null;
    parts.push(f === null ? { key, label, points: neutral(max), max, from: "not given yet" } : { key, label, points: Math.round(f * max), max, from: "Partner Central" });
  };
  level("readiness", "Lead readiness", 35, pc && pc.insights.leadReadiness);
  level("marketplace", "AWS Marketplace engagement", 20, pc && pc.insights.marketplaceEngagement);
  level("solution", "Solution fit", 20, pc && pc.insights.solutionScore);
  if (enriched) {
    const n = pc.customer.eligiblePrograms.length;
    parts.push({ key: "programs", label: "Eligible AWS programs", points: n >= 2 ? 10 : n === 1 ? 5 : 0, max: 10, from: "Partner Central" });
  } else parts.push({ key: "programs", label: "Eligible AWS programs", points: neutral(10), max: 10, from: "not given yet" });
  const inbound = Number(l.inboundCount) || 0;
  parts.push({ key: "inbound", label: "Inbound interest", points: inbound >= 3 ? 10 : inbound === 2 ? 5 : 0, max: 10, from: "console" });
  const dm = (Array.isArray(l.contacts) ? l.contacts : []).some((k) => k && k.buyingRole === "decision-maker");
  parts.push({ key: "decision-maker", label: "Decision maker in contacts", points: dm ? 5 : 0, max: 5, from: "console" });
  const score = Math.max(0, Math.min(100, parts.reduce((a, p) => a + p.points, 0)));
  return { score, hot: enriched && score >= HOT_LEAD_SCORE, enriched, parts };
}

// Moves a lead from Lead to Hot Lead (the server does it, functions/pc-lead-enrich.js): only a
// company lead still in the Lead stage, not archived, not a test lead, on a finished live (AWS
// catalogue) result scoring HOT_LEAD_SCORE or more, and only once per lead (autoPromotedAt), so a
// lead someone drags back stays put. `enabled: false` is the off switch.
function shouldAutoPromote(lead, { enabled = true } = {}) {
  const l = lead || {};
  const pc = l.partnerCentral && l.partnerCentral.insights ? l.partnerCentral : normalisePartnerCentral(l.partnerCentral);
  if (enabled === false || !pc) return false;
  if (l.leadType === "operator" || l.test === true || l.archived || l.archivedAt) return false;
  if ((l.stage || DEFAULT_STAGE) !== "lead") return false;
  if (pc.status !== "done" || pc.catalog !== "AWS" || pc.autoPromotedAtMs) return false;
  return leadScore({ ...l, partnerCentral: pc }).score >= HOT_LEAD_SCORE;
}

// One line for the card's tooltip and the drawer's Status row.
function partnerCentralStatusText(pc) {
  const p = pc && pc.insights ? pc : normalisePartnerCentral(pc);
  if (!p || !p.status) return "Not sent to Partner Central yet";
  if (p.status === "sending") return "Sending…";
  if (p.status === "running") return "Partner Central is enriching this lead…";
  if (p.status === "done") return "Enriched by Partner Central";
  if (p.status === "not-sent") return `Not sent: ${p.reason || "no reason given"}`;
  return `Enrichment failed: ${p.reason || "no reason given"}`;
}

// A lead Partner Central has not taken because no contact has a name and an email: the Leads
// page's "Not sent: contact incomplete" filter. The same rule as functions/pc-lead-enrich.js
// notSendable (a company lead with a name, not archived, not a test lead), and only while
// Partner Central has not enriched it or got it in hand.
const PC_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function pcContactIncomplete(lead) {
  const l = lead || {};
  if (l.leadType === "operator" || l.test === true || l.archived || l.archivedAt) return false;
  if (!String((l.company && l.company.name) || "").trim()) return false;
  const pc = l.partnerCentral && l.partnerCentral.insights ? l.partnerCentral : normalisePartnerCentral(l.partnerCentral);
  if (pc && (pc.status === "done" || pc.status === "sending" || pc.status === "running")) return false;
  return !(Array.isArray(l.contacts) ? l.contacts : []).some((k) => k && String(k.name || "").trim() && PC_EMAIL.test(String(k.email || "").trim()));
}

// One of AWS's best outreach windows ({day: "MONDAY", start: "09:00", end: "11:00"}, in UTC as
// AWS sends it) in the viewer's own time zone, never in UTC: "Mon 9:00–11:00 AM", or
// "Mon 11:00 AM–1:00 PM" across noon. The day is the local day the window starts on, taken in
// the coming week so daylight saving is the one in force. `timeZone` is for tests.
const PC_DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
function outreachWindowText(w, { now = new Date(), timeZone } = {}) {
  const day = PC_DAYS.findIndex((d) => d.startsWith(String((w && w.day) || "").toUpperCase().slice(0, 3)) && String((w && w.day) || "").length >= 3);
  const hm = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || "").trim()); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? [Number(m[1]), Number(m[2])] : null; };
  const a = hm(w && w.start);
  const b = hm(w && w.end);
  if (day < 0 || !a) return "";
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const ahead = (day - base.getUTCDay() + 7) % 7;
  const at = (h, m) => new Date(base.getTime() + ahead * 86400000 + (h * 60 + m) * 60000);
  const opts = timeZone ? { timeZone } : {};
  const start = at(a[0], a[1]);
  const end = b ? at(b[0], b[1]) : null;
  const wd = new Intl.DateTimeFormat("en-GB", { weekday: "short", ...opts }).format(start);
  const parts = (d) => {
    const p = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, ...opts }).formatToParts(d);
    const get = (t) => (p.find((x) => x.type === t) || {}).value || "";
    return { time: `${get("hour")}:${get("minute")}`, half: get("dayPeriod").toUpperCase() };
  };
  const s = parts(start);
  if (!end) return `${wd} ${s.time} ${s.half}`;
  const e = parts(end);
  return s.half === e.half ? `${wd} ${s.time}–${e.time} ${e.half}` : `${wd} ${s.time} ${s.half}–${e.time} ${e.half}`;
}

// A lead that came in from the website (a form submission), not one typed in. One rule for the
// Dashboard's Conversion funnel tile (dashboard-core.js) and the Conversion Funnel's Leads step
// (funnel-core.js), so the two visitor-to-lead rates can't drift apart.
const isWebsiteLead = (l) => !!l && (/website/i.test(String(l.source || "")) || !!l.sourcePage || (Array.isArray(l.websiteActivity) && l.websiteActivity.length > 0));

module.exports = { STAGES, STAGE_KEYS, DEFAULT_STAGE, LEAD_TYPES, LEAD_TYPE_KEYS, DEFAULT_LEAD_TYPE, OPERATOR_STAGES, OPERATOR_STAGE_KEYS, OPERATOR_DEFAULT_STAGE, ALL_STAGE_KEYS, BACKGROUNDS, AUDIENCES, OPERATOR_SOURCE_LABEL, OPERATOR_FORMS, operatorFormKey, BUYING_ROLES, BUYING_ROLE_KEYS, HISTORY_LIMIT, NOTE_MAX, LIMITS, stageLabel, roleLabel, isStage, isClosed, leadTypeOf, leadTypeLabel, stagesFor, defaultStageFor, isStageFor, backgroundKey, backgroundLabel, audienceKey, audienceLabel, leadName, parseAltNames, normaliseEmailDomain, parseEmailDomains, parseCountries, parseStoreCount, normaliseUrl, normaliseAwsAccountId, newContactId, blankContact, blankLead, leadFromForm, gaEntryFromWebsite, mergeGaClientIds, truthy, leadFromWebsite, operatorFromWebsite, normaliseLead, groupByStage, compareInLane, RANK_STEP, planLaneOrder, topRank, historyEntry, appendHistory, conversionFields, mergeCompanyEnrichment, mergeInbound, inboundLabel, companyLine, HOT_LEAD_SCORE, PC_STATUSES, pcLevelLabel, pcLevelFraction, normalisePartnerCentral, leadScore, shouldAutoPromote, partnerCentralStatusText, pcContactIncomplete, outreachWindowText, isWebsiteLead };
