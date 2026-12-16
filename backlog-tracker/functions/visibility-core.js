// GENERATED from public/js/visibility-core.js by test/visibility-core-copy.mjs.
// Do not edit: change the source and run  node test/visibility-core-copy.mjs --write
"use strict";
// Promote › Conversion Funnel › Search & AI visibility (ticket iPMrZNcvSd43glBLa1e1):
// per industry, whether personalisationhub.com ranks in search and whether AI
// answers name Personalisation Hub for the questions buyers in that industry
// ask, week by week, and which vendors are named instead.
// Pure functions only (no DOM, no Firestore): the page (visibility-section.js)
// and, as a generated CommonJS copy (functions/visibility-core.js, made by
// test/visibility-core-copy.mjs), the MCP tools (functions/visibility.js) use
// the same rules. test/visibility.test.mjs drives them directly.
//
// Two collections:
//   visibilityQuestions/{id}: {industry (site slug, or a topic set's), text, active, order,
//     location? (the country the search is run from, e.g. "Australia"; none = no location,
//     ticket pSj52cjm5d0YOBMvfnPN), createdAt, updatedAt, createdByEmail, updatedByEmail}. Editors add, edit
//     and deactivate them on the page (firestore.rules); never deleted, so a
//     check row's question always exists.
//   visibilityChecks/{runDate_surface_questionId}: one row per question per
//     surface per run: {runDate "YYYY-MM-DD", surface, questionId, industry,
//     question (the text when checked), siteRank (1-10, "none" when the site is
//     not in the top 10, null when the surface has no ranking), named / cited
//     (true, false, or null when not checked), otherVendors[], citedSources[]
//     (domains), notes}. Server-written only (MCP record_visibility_check); the
//     doc id makes a re-sent run replace its rows instead of adding to them.
// And, read only, the board's search and AI work tickets (backlogItems whose title
// starts "Search & AI:" or "SEO": workFromItems) for the work status list and the
// live-date markers on the trend charts (ticket QYFI58W1pVdzP0lvK08R).
// Ticket CmyZ9LwO1iig8O16FmhS: the focus is three groups (VIS_FOCUS_GROUPS), one tab each on
// the page; each has its own competitors (GROUP_VENDORS); convenience, grocery and
// connected-experiences questions are inactive, not deleted (VIS_RETIRED_GROUPS).

// The nine website industries (personalisationhub.com/industries/<slug>/), the
// same map as INDUSTRY_NAMES in funnel-core.js (test/visibility.test.mjs checks).
const VIS_INDUSTRY_NAMES = {
  banking: "Banking", convenience: "Convenience", fashion: "Fashion", grocery: "Grocery", hospitality: "Hospitality",
  pharmacy: "Pharmacy", qsr: "QSR", "retail-media": "Retail media", telco: "Telco",
};
// Retail media is the top priority for search and AI visibility, then Fuel &
// Convenience, then Grocery & Supermarkets (ticket CijQ5fl92AcNG140iE9x): the
// section, the question lists and the industry pickers follow this order, the
// other industries after them in the website's order.
const VIS_PRIORITY = ["retail-media", "convenience", "grocery"];
const VIS_INDUSTRIES = VIS_PRIORITY.concat(Object.keys(VIS_INDUSTRY_NAMES).filter((s) => !VIS_PRIORITY.includes(s)));
// Topic sets (ticket 5IDmxJcEnQfQpBQBCDhF): tracked groups that are not website
// industries. A topic behaves like an industry everywhere (questions, runs, summary,
// trend, named instead, absent and unchecked questions); its slug is stored in the
// same `industry` field. Listed after the industries.
const VIS_TOPIC_NAMES = {
  "omnichannel-personalisation": "Omni-channel personalisation", "connected-experiences": "Connected experiences", "retail-digital-signage": "Digital signage for retail",
};
const VIS_TOPICS = Object.keys(VIS_TOPIC_NAMES);
// Every tracked group, in the order lists and summaries use: the industries, then the topics.
const VIS_GROUP_NAMES = { ...VIS_INDUSTRY_NAMES, ...VIS_TOPIC_NAMES };
const VIS_GROUPS = VIS_INDUSTRIES.concat(VIS_TOPICS);
// The three focus groups (ticket CmyZ9LwO1iig8O16FmhS, Rob, 16 Dec 2026: "our only focus is
// optimizing for those three"): the page shows one tab per focus group, in this order, and
// get_visibility_summary with no industry returns these only. Every other group is still
// stored and still answered when asked for by its slug.
const VIS_FOCUS_GROUPS = ["retail-media", "omnichannel-personalisation", "retail-digital-signage"];
const isFocusGroup = (v) => VIS_FOCUS_GROUPS.includes(String(v || ""));
// Groups dropped from the focus whose questions are set inactive (never deleted) by the
// visibilitySeedFocusGroups step, so the weekly rankings run stops checking them; their
// rows and history stay stored.
const VIS_RETIRED_GROUPS = ["convenience", "grocery", "connected-experiences"];
// The surfaces checked so far. The list is open: any lower-case slug is accepted
// (perplexity, chatgpt, ...), these only get a friendlier label.
const SURFACE_LABELS = { "google-web": "Google web", "google-ai-overview": "Google AI Overview", "web-search": "Web search" };
const KNOWN_SURFACES = Object.keys(SURFACE_LABELS);
const SURFACE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VIS_LIMITS = { text: 300, vendors: 30, vendor: 80, sources: 30, notes: 1000, rows: 500, location: 60 };
const BASELINE_DATE = "2026-12-12";

const isIndustrySlug = (v) => Object.prototype.hasOwnProperty.call(VIS_INDUSTRY_NAMES, String(v || ""));
const isTopicSlug = (v) => Object.prototype.hasOwnProperty.call(VIS_TOPIC_NAMES, String(v || ""));
// A website industry or a topic set: what a question's or a row's `industry` may be.
const isGroupSlug = (v) => isIndustrySlug(v) || isTopicSlug(v);
const isSurface = (v) => SURFACE_RE.test(String(v || ""));
const industryLabel = (slug) => VIS_GROUP_NAMES[slug] || String(slug || "");
const surfaceLabel = (s) => SURFACE_LABELS[s] || String(s || "").split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
// "Grocery" (the funnel's industry filter) or "grocery" -> "grocery"; a topic's slug or
// name -> its slug; "" for anything else.
function industrySlugOf(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (isGroupSlug(s)) return s;
  const low = s.toLowerCase();
  const hit = VIS_GROUPS.find((k) => VIS_GROUP_NAMES[k].toLowerCase() === low);
  return hit || "";
}
function isValidDate(v) {
  if (!DATE_RE.test(String(v || ""))) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
const checkId = (runDate, surface, questionId) => `${runDate}_${surface}_${questionId}`;

// The 12 Dec 2026 baseline: 8 buyer questions each for Fuel & Convenience and
// Grocery & Supermarkets (the same questions as the PH Website ticket "Fuel &
// Convenience and Grocery pages: answer-first questions for search and AI answers").
// Two of them were later swapped out (SWAP_QUESTIONS); they stay in this first
// seed so its ids and history never change.
const SEED_QUESTIONS = [
  ["convenience", "What software can a convenience store chain use to personalise offers in store?"],
  ["convenience", "Can fuel pump and forecourt screens show personalised offers?"],
  ["convenience", "How do convenience retailers turn fuel-only customers into in-store shoppers?"],
  ["convenience", "What is a retail media network for convenience stores, and how do suppliers pay for screen time?"],
  ["convenience", "How can loyalty app data personalise offers on store screens?"],
  ["convenience", "What should a convenience chain look for in a digital signage platform?"],
  ["convenience", "Can we run our own in-store media network in our own AWS account?"],
  ["convenience", "How is in-store media measured against sales?"],
  ["grocery", "What is an in-store personalisation platform for supermarkets?"],
  ["grocery", "How can supermarkets use loyalty data on in-store screens?"],
  ["grocery", "What is an in-store retail media platform for grocery retailers?"],
  ["grocery", "How do grocers prove in-store media drove sales (closed-loop measurement)?"],
  ["grocery", "Can supermarket digital signage be personalised with AI?"],
  ["grocery", "Can a grocer run a white-label retail media network themselves?"],
  ["grocery", "How do virtual queues work at deli and service counters?"],
  ["grocery", "Do we need new screens?"],
].map(([industry, text], i) => {
  const n = industry === "convenience" ? i + 1 : i - 7;
  return { id: `${industry}-${String(n).padStart(2, "0")}`, industry, text, active: true, order: n };
});
// The Retail Media questions buyers ask (research of 12 Dec 2026: Google People also
// ask and related searches, industry-body and trade Q&A), seeded by their own step.
const RETAIL_MEDIA_QUESTIONS = [
  "Retail media network software for retailers",
  "In-store retail media platform for retailers",
  "How to start your own retail media network with in-store screens",
  "White label retail media platform for in-store screens",
  "Should a retailer build, buy or join a retail media network?",
  "How to sell in-store screen advertising to brands and suppliers",
  "Closed-loop measurement for in-store retail media",
  "Connecting in-store screens to DSPs",
  "How much to charge brands for in-store screen ads",
  "Best in-store retail media software 2026",
].map((text, i) => ({ id: `retail-media-${String(i + 1).padStart(2, "0")}`, industry: "retail-media", text, active: true, order: i + 1 }));
// The Broadsign alternatives question (ticket 3HzORHZRWJdeNCzfWzxm), added by its own
// create-only seed step so questions 01 to 10 are left as they are.
const BROADSIGN_QUESTION = { id: "retail-media-11", industry: "retail-media", text: "What are the best Broadsign alternatives for in-store retail media?", active: true, order: 11 };
// Seven evaluation questions (ticket CKCDBkJY9oNbjTh4ak6T): how a buyer's AI assistant
// compares a self-hosted retail media platform (in the retailer's own cloud) with a SaaS
// one. They compare deployment models and never name a vendor. Added by their own
// create-only seed step, so questions 01 to 11 are left as they are.
const EVALUATION_QUESTIONS = [
  "Self-hosted vs SaaS retail media platform: which should a retailer choose?",
  "Retail media platform that runs in the retailer's own AWS VPC",
  "What are the best self-hosted alternatives to SaaS retail media platforms for in-store screens?",
  "Retail media platform with no percentage-of-media take rate",
  "How can a retailer keep first-party data and AI models in-house when running retail media?",
  "Retail media platform with a built-in SSP for in-store screens",
  "Can a retailer run personalisation in its own cloud and add a SaaS retail media layer for ad sales?",
].map((text, i) => ({ id: `retail-media-${i + 12}`, industry: "retail-media", text, active: true, order: i + 12 }));
// The objections an answer to an evaluation question raises against the self-hosted
// model, written as these fixed tags in the check's notes so they can be counted later.
const OBJECTION_TAGS = [
  { tag: "[ops-burden]", meaning: "needs in-house AWS/DevOps engineers" },
  { tag: "[supplier-workflows]", meaning: "advertiser self-service, joint business planning and third-party DOOH integrations seen as weaker" },
  { tag: "[vendor-size]", meaning: "a small vendor against larger, venture-backed SaaS vendors" },
];
// Two questions nobody was found asking, deactivated (never deleted) and replaced by
// what buyers ask instead. A question someone already edited or deactivated is left
// as it is; the replacement is added either way.
const SWAP_QUESTIONS = [
  { retire: { id: "convenience-07", text: SEED_QUESTIONS.find((q) => q.id === "convenience-07").text },
    add: { id: "convenience-09", industry: "convenience", text: "How do you advertise on fuel pump screens?", active: true, order: 9 } },
  { retire: { id: "grocery-05", text: SEED_QUESTIONS.find((q) => q.id === "grocery-05").text },
    add: { id: "grocery-09", industry: "grocery", text: "How much does supermarket digital signage cost?", active: true, order: 9 } },
];
// The Google AI Overview checks actually run on 12 Dec 2026, by question.
const AI = (questionId, named, cited, otherVendors, citedSources, notes) => ({ questionId, named, cited, otherVendors, citedSources, notes: notes || "12 Dec 2026 baseline." });
const BASELINE_AI_ROWS = [
  AI("convenience-01", false, false, ["Eagle Eye", "PDI", "FTx POS", "NCC", "Yodeck", "OptiSigns", "L Squared", "Skoop"], []),
  AI("convenience-04", false, false, [], ["digitalsignage.com"], "12 Dec 2026 baseline: the check was worded as fuel signage plus retail media. Cited: Convenience Store News, OmmaWorks, DigitalSignage.com (only digitalsignage.com is stored as a domain; the other two were recorded by name)."),
  AI("grocery-03", false, false, ["Swiftly", "Quad In-Store Connect", "Instacart", "Criteo", "Epsilon/CitrusAd"], []),
];
// The first seed's placeholder AI rows on questions that were never checked; the
// correction step removes them when they are still the seed's own.
const UNCHECKED_AI_QUESTIONS = ["convenience-02", "grocery-01"];
const RETAIL_MEDIA_AI_ROWS = [
  AI("retail-media-02", false, false, ["Broadsign", "Craneworks", "Criteo", "Citrus", "Dunnhumby", "Mercatus"], []),
  AI("retail-media-03", false, false, [], ["adopsmedia.net", "occstrategy.com", "topsort.com"]),
  AI("retail-media-04", true, true, ["42 Digital Signage", "Adtelligent", "Koddi", "Epsilon/CitrusAd", "NoviSign", "ScreenManager", "Look Digital Signage"], ["personalisationhub.com"],
    "12 Dec 2026 baseline: named, and cited the personalisationhub.com white label retail media platform page."),
];
// Retail Media questions 5 and 9 were added after the check, so they have no baseline.
const RETAIL_MEDIA_WEB_CHECKED = ["retail-media-01", "retail-media-02", "retail-media-03", "retail-media-04", "retail-media-06", "retail-media-07", "retail-media-08", "retail-media-10"];
const WEB_NOTE = "12 Dec 2026 baseline: personalisationhub.com was in none of the 16 buyer searches.";
const RM_WEB_NOTE = "12 Dec 2026 baseline: personalisationhub.com was not in the top 10.";
const questionOf = (id) => SEED_QUESTIONS.concat(RETAIL_MEDIA_QUESTIONS, SWAP_QUESTIONS.map((s) => s.add), [BROADSIGN_QUESTION]).find((q) => q.id === id);
const webRow = (q, notes) => ({ runDate: BASELINE_DATE, surface: "web-search", questionId: q.id, industry: q.industry, question: q.text, siteRank: "none", named: null, cited: null, otherVendors: [], citedSources: [], notes });
function aiRow(a) {
  const q = questionOf(a.questionId);
  return { runDate: BASELINE_DATE, surface: "google-ai-overview", questionId: q.id, industry: q.industry, question: q.text, siteRank: null, named: a.named, cited: a.cited, otherVendors: a.otherVendors.slice(), citedSources: a.citedSources.slice(), notes: a.notes };
}
const withIds = (rows) => rows.map((r) => ({ id: checkId(r.runDate, r.surface, r.questionId), ...r }));
// The first seed's rows: the 16 web searches and the AI answers actually checked.
function seedChecks() {
  return withIds(SEED_QUESTIONS.map((q) => webRow(q, WEB_NOTE)).concat(BASELINE_AI_ROWS.map(aiRow)));
}
function retailMediaSeedChecks() {
  return withIds(RETAIL_MEDIA_WEB_CHECKED.map((id) => webRow(questionOf(id), RM_WEB_NOTE)).concat(RETAIL_MEDIA_AI_ROWS.map(aiRow)));
}
const baselineAiChecks = () => withIds(BASELINE_AI_ROWS.map(aiRow));
const uncheckedAiCheckIds = () => UNCHECKED_AI_QUESTIONS.map((id) => checkId(BASELINE_DATE, "google-ai-overview", id));

// ── The 15 Dec 2026 questions and baseline (ticket 5IDmxJcEnQfQpBQBCDhF) ─────
// The search and AI ranking work widened to the whole website: four more Retail
// Media questions (Criteo alternatives, physical stores) and the three topic sets.
// Wording is kept exactly as buyers search, so US spelling stays. No question names a
// vendor other than Broadsign and Criteo. Added by their own create-only seed step.
const DEC15_DATE = "2026-12-15";
const DEC15_SETS = [
  ["retail-media", 19, [
    "Criteo alternatives for retail media",
    "Criteo retail media alternative for in-store screens",
    "Retail media platform for physical stores",
    "In-store screen advertising platform for retailers",
  ]],
  ["omnichannel-personalisation", 1, [
    "Omnichannel personalization platform for retail",
    "In-store personalization software",
    "Personalisation platform for physical retail",
    "Software to connect online and in-store customer experience",
  ]],
  ["connected-experiences", 1, [
    "Connected retail experience platform",
    "QR code in-store experience platform",
    "Connected store experience software",
    "Let shoppers control in-store screens from their phone",
  ]],
  ["retail-digital-signage", 1, [
    "Retail digital signage software",
    "AI digital signage for retail",
    "Digital signage software for supermarkets",
    "Digital signage for convenience stores",
    "Personalized digital signage in store",
  ]],
];
const DEC15_QUESTIONS = DEC15_SETS.flatMap(([industry, first, texts]) => texts.map((text, i) => ({ id: `${industry}-${String(first + i).padStart(2, "0")}`, industry, text, active: true, order: first + i })));
// The checks run on 15 Dec 2026 (Google, signed out, no location): per question, the
// vendors the AI Overview named and what else the web results showed. Personalisation
// Hub was neither named nor cited, and personalisationhub.com was not in the top 10,
// for any of them. connected-experiences-04 was not checked, so it has no rows.
const DEC15_BASELINE = [
  ["retail-media-19", ["RTB House", "AdRoll", "MNTN", "The Trade Desk", "StackAdapt", "Basis", "Kevel", "Criteo"], "Top 3: capterra.co.uk, trustradius.com, letsmetrix.com."],
  ["retail-media-20", ["Martailer", "Mirakl Ads", "Kevel", "Epsilon Retail Media", "Instacart Ads", "Walmart Connect", "Roundel", "Broadsign", "Criteo"], "criteo.com held positions 2, 3, 5, 8 and 9."],
  ["retail-media-21", ["Walmart Connect", "Kroger Precision Marketing", "Best Buy Ads", "Roundel", "Cooler Screens", "SignPX"], ""],
  ["retail-media-22", ["Yodeck", "ScreenCloud", "Screenly", "Rise Vision", "Kitcast", "NoviSign", "Criteo"], "criteo.com was at position 8."],
  ["omnichannel-personalisation-01", ["Salesforce Commerce", "Shopify Plus", "Sitecore", "Contentstack"], ""],
  ["omnichannel-personalisation-02", ["Insider One", "Emarsys", "Dynamic Yield", "MoEngage", "Zebra"], ""],
  ["omnichannel-personalisation-03", ["Salesforce", "Purple", "Retail Pro", "Square"], ""],
  ["omnichannel-personalisation-04", ["Shopify Plus", "Sitoo", "Tulip", "Salesforce Commerce Cloud", "StoreConnect"], ""],
  ["connected-experiences-01", ["Salesforce", "LivePerson", "Cognizant"], ""],
  ["connected-experiences-02", ["Bitly", "QR Code Chimp"], ""],
  ["connected-experiences-03", ["Mercaux", "SAP Emarsys", "Qualtrics", "Medallia", "NTT DATA"], ""],
  ["retail-digital-signage-01", ["DigitalSignage.com", "ScreenCloud", "OptiSigns", "NoviSign", "Yodeck", "Rise Vision", "Signagelive"], ""],
  ["retail-digital-signage-02", ["Cloudshelf", "Displai", "ScreenCloud", "TelemetryTV", "Pickcel"], ""],
  ["retail-digital-signage-03", ["Yodeck", "OptiSigns", "ScreenCloud", "Wallboard", "Samsung"], ""],
  ["retail-digital-signage-04", ["OptiSigns", "Scala", "Mood Media", "LSI Digital"], ""],
  ["retail-digital-signage-05", [], ""],
].map(([questionId, otherVendors, web]) => ({ questionId, otherVendors, web }));
const DEC15_NOTE = "15 Dec 2026 baseline: Google, signed out, no location.";

// ── onQ Digital questions (ticket pSj52cjm5d0YOBMvfnPN) ─────────────────────
// onQ Digital Group (Melbourne) ranks mainly in Australian searches, so the questions that
// name it, and the Australian variant of "Best retail media platforms", carry the location
// "Australia": the weekly rankings run checks them on Google set to Australia. Wording as
// buyers search. Added by their own create-only seed step with no rows: the weekly run
// records the baseline.
const ONQ_QUESTIONS = [
  ["onQ Digital alternatives", "Australia"],
  ["onQ CMS alternatives for retail media", "Australia"],
  ["Best retail media platforms", null],
  ["Best retail media platforms Australia", "Australia"],
  ["Best retail media CMS platforms", null],
  ["Retail media operating system for in-store screens", null],
  ["onQ vs Broadsign", "Australia"],
].map(([text, location], i) => ({ id: `retail-media-${i + 23}`, industry: "retail-media", text, active: true, order: i + 23, ...(location ? { location } : {}) }));

// ── Fusion Signage and Engagis questions (ticket 07c07bsHKzUuJM4b1Cyn) ──────
// Two more retail media competitors (onQ Digital publishes head-to-head pages against both),
// with the questions buyers search for them: retail-media-30 to 33, three located in
// Australia. Added by their own create-only seed step with no rows: the weekly run records
// the baseline.
const FUSION_ENGAGIS_QUESTIONS = [
  ["Fusion Signage alternatives", "Australia"],
  ["Engagis alternatives", "Australia"],
  ["Digital signage CMS for retail media", null],
  ["Managed digital signage for retail media networks", "Australia"],
].map(([text, location], i) => ({ id: `retail-media-${i + 30}`, industry: "retail-media", text, active: true, order: i + 30, ...(location ? { location } : {}) }));
// One google-ai-overview row (not named, not cited, the vendors named) and one
// web-search row (not in the top 10) per checked question.
function dec15SeedChecks() {
  return withIds(DEC15_BASELINE.flatMap((b) => {
    const q = DEC15_QUESTIONS.find((x) => x.id === b.questionId);
    const base = { runDate: DEC15_DATE, questionId: q.id, industry: q.industry, question: q.text, citedSources: [] };
    return [
      { ...base, surface: "google-ai-overview", siteRank: null, named: false, cited: false, otherVendors: b.otherVendors.slice(), notes: b.otherVendors.length ? DEC15_NOTE : `${DEC15_NOTE} The answer named no vendor.` },
      { ...base, surface: "web-search", siteRank: "none", named: null, cited: null, otherVendors: [], notes: `${DEC15_NOTE} personalisationhub.com was not in the top 10.${b.web ? ` ${b.web}` : ""}` },
    ];
  }));
}

// ── Normalising stored documents ─────────────────────────────────────────────
const str = (v) => (v == null ? "" : String(v));
const tri = (v) => (v === true ? true : v === false ? false : null);
function rankOf(v) {
  if (v === "none") return "none";
  const n = Number(v);
  return v != null && v !== "" && Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
}
function normaliseQuestion(id, d) {
  const x = d || {};
  return { id: String(id), industry: str(x.industry), text: str(x.text), active: x.active !== false, order: Number.isFinite(Number(x.order)) ? Number(x.order) : 999, location: locationOf(x.location) };
}
// A question's location: the trimmed text, or null for none (ticket pSj52cjm5d0YOBMvfnPN).
function locationOf(v) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, VIS_LIMITS.location) : null;
}
function normaliseCheck(id, d) {
  const x = d || {};
  return {
    id: String(id), runDate: str(x.runDate), surface: str(x.surface), questionId: str(x.questionId), industry: str(x.industry), question: str(x.question),
    siteRank: rankOf(x.siteRank), named: tri(x.named), cited: tri(x.cited),
    otherVendors: Array.isArray(x.otherVendors) ? x.otherVendors.map(str).filter(Boolean) : [],
    citedSources: Array.isArray(x.citedSources) ? x.citedSources.map(str).filter(Boolean) : [],
    notes: str(x.notes),
  };
}

// ── Validating what a person or agent sends ─────────────────────────────────
// A question from the page or a tool: {industry, text, active?, location?} (location: "" or
// absent for none).
function questionFromInput(input) {
  const x = input || {};
  const errors = [];
  const industry = String(x.industry || "").trim();
  const text = String(x.text || "").replace(/\s+/g, " ").trim();
  if (!isGroupSlug(industry)) errors.push(`industry must be one of ${VIS_GROUPS.join(", ")}.`);
  if (!text) errors.push("text is required.");
  if (text.length > VIS_LIMITS.text) errors.push(`text is at most ${VIS_LIMITS.text} characters.`);
  const loc = String(x.location == null ? "" : x.location).replace(/\s+/g, " ").trim();
  if (loc.length > VIS_LIMITS.location) errors.push(`location is at most ${VIS_LIMITS.location} characters.`);
  return { errors, fields: { industry, text, active: x.active !== false, location: loc || null } };
}
// "https://www.Example.com/a?b" -> "example.com"; "" when it is not a domain.
function domainOf(v) {
  let s = String(v || "").trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/^www\./, "");
  return /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s) ? s : "";
}
function cleanList(list, max, maxLen) {
  const out = [], seen = new Set();
  for (const v of Array.isArray(list) ? list : []) {
    const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, maxLen);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase()); out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
// record_visibility_check's input: {runDate, rows: [{questionId, surface, industry?,
// siteRank?, named?, cited?, otherVendors?, citedSources?, notes?}]} against the
// stored questions (a Map of id -> normalised question). Returns {errors, rows}:
// rows are the documents to write, each with its id; nothing is written on an error.
function checkRowsFromInput(input, questionsById) {
  const x = input || {};
  const errors = [];
  const runDate = String(x.runDate || "").trim();
  if (!isValidDate(runDate)) errors.push("runDate must be a date, YYYY-MM-DD.");
  const list = Array.isArray(x.rows) ? x.rows : [];
  if (!list.length) errors.push("rows must be a non-empty array.");
  if (list.length > VIS_LIMITS.rows) errors.push(`Send at most ${VIS_LIMITS.rows} rows per call.`);
  const rows = [], seen = new Set();
  list.forEach((r0, i) => {
    const r = r0 || {};
    const at = `rows[${i}]`;
    const surface = String(r.surface || "").trim();
    const q = questionsById.get(String(r.questionId || ""));
    const bad = [];
    if (!isSurface(surface)) bad.push(`surface "${surface}" is not a surface (lower-case letters, digits and dashes, e.g. ${KNOWN_SURFACES.join(", ")}).`);
    if (!q) bad.push(`questionId "${r.questionId || ""}" is not a question (list_visibility_questions).`);
    if (r.industry != null && r.industry !== "") {
      if (!isGroupSlug(r.industry)) bad.push(`industry "${r.industry}" is not one of ${VIS_GROUPS.join(", ")}.`);
      else if (q && q.industry !== r.industry) bad.push(`industry "${r.industry}" does not match the question's industry "${q.industry}".`);
    }
    let siteRank = null;
    if (r.siteRank === "none" || r.siteRank === 0) siteRank = "none";
    else if (r.siteRank != null && r.siteRank !== "") {
      const n = Number(r.siteRank);
      if (!Number.isInteger(n) || n < 1 || n > 10) bad.push("siteRank is 1 to 10, \"none\" when the site is not in the top 10, or null when the surface has no ranking.");
      else siteRank = n;
    }
    for (const k of ["named", "cited"]) if (r[k] != null && typeof r[k] !== "boolean") bad.push(`${k} is true, false or null.`);
    const sources = [];
    for (const s of Array.isArray(r.citedSources) ? r.citedSources : []) {
      const d = domainOf(s);
      if (!d) bad.push(`citedSources "${s}" is not a domain.`);
      else if (!sources.includes(d)) sources.push(d);
    }
    if (bad.length) { errors.push(`${at}: ${bad.join(" ")}`); return; }
    const id = checkId(runDate, surface, q.id);
    if (seen.has(id)) { errors.push(`${at}: question ${q.id} on ${surface} is listed twice.`); return; }
    seen.add(id);
    rows.push({
      id, runDate, surface, questionId: q.id, industry: q.industry, question: q.text, siteRank,
      named: tri(r.named), cited: tri(r.cited),
      otherVendors: cleanList(r.otherVendors, VIS_LIMITS.vendors, VIS_LIMITS.vendor),
      citedSources: sources.slice(0, VIS_LIMITS.sources),
      notes: String(r.notes || "").trim().slice(0, VIS_LIMITS.notes),
    });
  });
  return { errors, rows };
}

// ── The summary ─────────────────────────────────────────────────────────────
const pct = (n, of) => (of ? Math.round((n / of) * 1000) / 10 : null);
// One run's three shares for one industry's rows.
//   ranked: questions with a top-10 rank on any surface, of the questions with a ranking checked.
//   named / cited: AI answers naming / citing the site, of the answers where it was checked.
function runShares(rows) {
  const rankQ = new Map();
  let named = 0, namedOf = 0, cited = 0, citedOf = 0;
  for (const r of rows) {
    if (r.siteRank != null) rankQ.set(r.questionId, rankQ.get(r.questionId) || typeof r.siteRank === "number");
    if (r.named != null) { namedOf++; if (r.named) named++; }
    if (r.cited != null) { citedOf++; if (r.cited) cited++; }
  }
  const ranked = [...rankQ.values()].filter(Boolean).length;
  return {
    ranked: { n: ranked, of: rankQ.size, share: pct(ranked, rankQ.size) },
    named: { n: named, of: namedOf, share: pct(named, namedOf) },
    cited: { n: cited, of: citedOf, share: pct(cited, citedOf) },
  };
}
const METRICS = ["ranked", "named", "cited"];
// ── PH vs competitors, and vendors also named (tickets 3HzORHZRWJdeNCzfWzxm,
// 5IDmxJcEnQfQpBQBCDhF, 38mva3bjPKMWj7lIuTKV, pSj52cjm5d0YOBMvfnPN, 07c07bsHKzUuJM4b1Cyn) ───
// Two lists of tracked vendors, each in the order shown. COMPETITORS: the vendors
// Personalisation Hub is compared against ("PH vs competitors"): Broadsign, onQ Digital,
// Fusion Signage and Engagis.
// ALSO_NAMED: vendors counted only to see whether Personalisation Hub appears next to
// them, never shown or returned as a competitor (Criteo may be a partner: Rob, 15 Dec
// 2026). To track another vendor, add a line to the list it belongs in: its key names
// its count (competitors[key] or alsoNamed[key]), its name is how it reads, and its
// aliases are the otherVendors entries that count as it (any case, trimmed, the whole
// entry: "Broadsign Reach" is not Broadsign). CitrusAd and PromoteIQ count as Criteo.
// onQ Digital Group (onqdigitalgroup.com.au) counts under its names and its CMS; "OnQ
// Solutions" and "OnQ Marketing" are different companies and never count. Fusion Signage
// counts only by its full name: a bare "Fusion", or another company with Fusion in its name,
// never does. Engagis counts as "Engagis", "Engagis Impress Plus" or its "Impress Plus"
// platform (Rob, 16 Dec 2026; Vistar Media is not tracked).
// Every tracked vendor, once: a group's lists (GROUP_VENDORS) name them by key.
const VENDORS = {
  broadsign: { key: "broadsign", name: "Broadsign", aliases: ["Broadsign"] },
  onq: { key: "onq", name: "onQ Digital", aliases: ["onQ", "onQ Digital", "onQ Digital Group", "onQ CMS"] },
  fusion: { key: "fusion", name: "Fusion Signage", aliases: ["Fusion Signage"] },
  engagis: { key: "engagis", name: "Engagis", aliases: ["Engagis", "Engagis Impress Plus", "Impress Plus"] },
  criteo: { key: "criteo", name: "Criteo", aliases: ["Criteo", "CitrusAd", "PromoteIQ"] },
};
// Competitors per group (ticket CmyZ9LwO1iig8O16FmhS): the one place to edit who each focus
// group is compared against. competitors: the vendors PH is compared with in that group's
// head-to-head; alsoNamed: vendors counted only to see whether PH appears next to them, never a
// competitor (Criteo, on Retail media only). A group with no competitors (Omni-channel
// personalisation, until vendors are added here) shows PH's own counts; adding keys turns its
// head-to-head on with no other change. A group not listed has neither list.
const GROUP_VENDORS = {
  "retail-media": { competitors: ["broadsign", "onq", "fusion", "engagis"], alsoNamed: ["criteo"] },
  "omnichannel-personalisation": { competitors: [], alsoNamed: [] },
  "retail-digital-signage": { competitors: ["broadsign", "onq", "fusion", "engagis"], alsoNamed: [] },
};
const vendorList = (keys) => (keys || []).map((k) => VENDORS[k]).filter(Boolean);
// A group's competitors and also-named vendors, each [{key, name, aliases}] in the order shown.
const competitorsFor = (slug) => vendorList((GROUP_VENDORS[slug] || {}).competitors);
const alsoNamedFor = (slug) => vendorList((GROUP_VENDORS[slug] || {}).alsoNamed);
// Retail media's lists, under the names callers read before the lists were per group.
const COMPETITORS = competitorsFor("retail-media");
const ALSO_NAMED = alsoNamedFor("retail-media");
// Count fields kept under their old flat name for one release, whatever the group's lists, for
// callers written before the per-group lists: broadsignNamed and onqNamed (read competitors) and
// criteoNamed (read alsoNamed).
const DEPRECATED_NAMED_FIELDS = ["broadsign", "onq", "criteo"];
const DEPRECATED_NAMED_ALIASES = ["criteo"];
const RIVAL = COMPETITORS[0].name; // the first tracked competitor (kept for callers that read it)
const namesCompetitor = (r, comp) => {
  const aliases = comp.aliases.map((a) => a.toLowerCase());
  return (r.otherVendors || []).some((v) => aliases.includes(String(v).trim().toLowerCase()));
};
const namesRival = (r) => namesCompetitor(r, COMPETITORS[0]);
// Per surface of one run: answers (the rows), brandNamed (answers naming Personalisation
// Hub, of brandChecked, the answers where that was checked; null when none was, as on
// web search), brandCited (answers citing personalisationhub.com, of brandCitedChecked; null
// when none was), and per tracked vendor the answers whose otherVendors list it, of every
// answer: competitors {key: count} for the group's competitors only, and alsoNamed {key: count}
// for its also-named vendors only (comps and also: competitorsFor / alsoNamedFor of the group).
// broadsignNamed, onqNamed and criteoNamed are kept for one release whatever the lists
// (DEPRECATED_NAMED_FIELDS). Surfaces where PH naming was checked (AI answers) first.
function headToHeadCounts(rows, comps = COMPETITORS, also = ALSO_NAMED) {
  const by = new Map();
  const old = DEPRECATED_NAMED_FIELDS.map((k) => VENDORS[k]);
  for (const r of rows) {
    const c = by.get(r.surface) || { surface: r.surface, answers: 0, brandNamed: 0, brandChecked: 0, brandCited: 0, brandCitedChecked: 0,
      competitors: Object.fromEntries(comps.map((k) => [k.key, 0])), alsoNamed: Object.fromEntries(also.map((k) => [k.key, 0])), old: Object.fromEntries(old.map((k) => [k.key, 0])) };
    c.answers++;
    if (r.named != null) { c.brandChecked++; if (r.named) c.brandNamed++; }
    if (r.cited != null) { c.brandCitedChecked++; if (r.cited) c.brandCited++; }
    for (const k of comps) if (namesCompetitor(r, k)) c.competitors[k.key]++;
    for (const k of also) if (namesCompetitor(r, k)) c.alsoNamed[k.key]++;
    for (const k of old) if (namesCompetitor(r, k)) c.old[k.key]++;
    by.set(r.surface, c);
  }
  return [...by.values()].map((c) => {
    const { competitors, alsoNamed, old: flat, ...rest } = c;
    return { ...rest, brandNamed: c.brandChecked ? c.brandNamed : null, brandCited: c.brandCitedChecked ? c.brandCited : null,
      ...Object.fromEntries(Object.entries(flat).map(([k, n]) => [`${k}Named`, n])), competitors, alsoNamed };
  }).sort((a, b) => (b.brandChecked > 0) - (a.brandChecked > 0) || surfaceOrder(a.surface) - surfaceOrder(b.surface) || a.surface.localeCompare(b.surface));
}
// The latest run's counts and every run's, oldest first, against the lists given (history is
// recomputed from the stored otherVendors, so a list edited later applies to every run).
function headToHead(rows, comps = COMPETITORS, also = ALSO_NAMED) {
  const dates = [...new Set(rows.filter((r) => r.runDate).map((r) => r.runDate))].sort(byDate);
  const history = dates.map((runDate) => ({ runDate, surfaces: headToHeadCounts(rows.filter((r) => r.runDate === runDate), comps, also) }));
  const last = history[history.length - 1] || null;
  return { latestRun: last ? last.runDate : null, surfaces: last ? last.surfaces : [], history };
}
// One competitor's count on a surface (0 when the counts predate it).
const competitorCount = (c, key) => Number((c && c.competitors && c.competitors[key]) ?? (c && c[`${key}Named`]) ?? 0);
// One also-named vendor's count on a surface (0 when the counts predate it; counts made
// before the lists were split had it under competitors).
const alsoNamedCount = (c, key) => Number((c && c.alsoNamed && c.alsoNamed[key]) ?? (c && c.competitors && c.competitors[key]) ?? (c && c[`${key}Named`]) ?? 0);
// "PH named in 1 of 3 answers · Broadsign named in 1 of 3" /
// "PH not checked · Broadsign named in 3 of 7". Competitors only: see alsoNamedText.
function headToHeadText(c, short, comps = COMPETITORS) {
  if (!c) return "–";
  const of = short ? "" : " answers";
  const ph = c.brandNamed == null ? "PH not checked"
    : `PH named in ${c.brandNamed} of ${c.brandChecked}${c.brandChecked < c.answers ? " checked" : ""}${of}`;
  return [ph].concat(comps.map((k) => `${k.name} named in ${competitorCount(c, k.key)} of ${c.answers}`)).join(" · ");
}
// "Also named: Criteo 2 of 3": the also-named vendors' counts on a surface; "" with no list.
function alsoNamedText(c, also = ALSO_NAMED) {
  if (!c || !also.length) return "";
  return `Also named: ${also.map((k) => `${k.name} ${alsoNamedCount(c, k.key)} of ${c.answers}`).join(" · ")}`;
}
// "CitrusAd and PromoteIQ count as Criteo." for each listed vendor with other names; "" with none.
const listText = (n) => (n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n[0] || "");
const aliasText = (list) => list.map((k) => { const more = k.aliases.filter((a) => a.toLowerCase() !== k.name.toLowerCase()); return more.length ? `${listText(more)} count${more.length > 1 ? "" : "s"} as ${k.name}.` : ""; }).filter(Boolean).join(" ");
const competitorAliasText = (comps = COMPETITORS) => aliasText(comps);
const alsoNamedAliasText = (also = ALSO_NAMED) => aliasText(also);
// "Broadsign, onQ Digital, Fusion Signage and Engagis": a group's competitors, for the
// head-to-head's tooltip and summary text.
const competitorNames = (comps = COMPETITORS) => listText(comps.map((k) => k.name));
// Why a vendor is in ALSO_NAMED, for the page's info tooltip.
const alsoNamedTip = (k) => `Tracked to see whether Personalisation Hub appears next to ${k.name}; not a competitor`;
// Monday of the date's week, "YYYY-MM-DD".
function weekOf(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
const byDate = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// One industry's runs, latest shares with the change against the previous run
// that checked the same metric, the weekly trend, "named instead" and the
// question drill-down.
function industrySummary(slug, questions, checks) {
  const qs = questions.filter((q) => q.industry === slug).sort((a, b) => a.order - b.order || a.text.localeCompare(b.text));
  const rows = checks.filter((r) => r.industry === slug && r.runDate);
  const dates = [...new Set(rows.map((r) => r.runDate))].sort(byDate);
  const runs = dates.map((date) => ({ date, ...runShares(rows.filter((r) => r.runDate === date)) }));
  const latest = {};
  const pts = (a, b) => Math.round((a - b) * 10) / 10;
  for (const m of METRICS) {
    const withIt = runs.filter((r) => r[m].of > 0);
    const cur = withIt[withIt.length - 1] || null, prev = withIt[withIt.length - 2] || null;
    // The baseline: the first run that checked this metric (ticket QYFI58W1pVdzP0lvK08R).
    // baselineChange is null while the latest run is the baseline itself.
    const base = withIt[0] || null;
    latest[m] = cur
      ? { ...cur[m], date: cur.date, prevShare: prev ? prev[m].share : null, prevDate: prev ? prev.date : null, change: prev ? pts(cur[m].share, prev[m].share) : null,
        baselineShare: base[m].share, baselineDate: base.date, baselineChange: base.date !== cur.date ? pts(cur[m].share, base[m].share) : null }
      : { n: 0, of: 0, share: null, date: null, prevShare: null, prevDate: null, change: null, baselineShare: null, baselineDate: null, baselineChange: null };
  }
  // Weekly trend: the latest run in each week, per metric.
  const weeks = new Map();
  for (const r of runs) {
    const w = weekOf(r.date);
    const cur = weeks.get(w) || { week: w };
    for (const m of METRICS) if (r[m].of > 0) cur[m] = r[m].share;
    weeks.set(w, cur);
  }
  const trend = [...weeks.values()].sort((a, b) => byDate(a.week, b.week)).map((w) => ({ week: w.week, ranked: w.ranked ?? null, named: w.named ?? null, cited: w.cited ?? null }));
  // Named instead: every vendor named in this industry's answers, with how many answers named it.
  const vendors = new Map();
  for (const r of rows) for (const v of r.otherVendors) {
    const k = v.toLowerCase();
    const cur = vendors.get(k) || { vendor: v, count: 0, lastSeen: "" };
    cur.count++; if (r.runDate > cur.lastSeen) cur.lastSeen = r.runDate;
    vendors.set(k, cur);
  }
  const namedInstead = [...vendors.values()].sort((a, b) => b.count - a.count || a.vendor.localeCompare(b.vendor));
  // Drill-down: per question, the latest result on each surface and the full history.
  const known = new Set(qs.map((q) => q.id));
  const orphanIds = [...new Set(rows.filter((r) => !known.has(r.questionId)).map((r) => r.questionId))];
  const allQs = qs.concat(orphanIds.map((id) => ({ id, industry: slug, text: (rows.find((r) => r.questionId === id) || {}).question || id, active: false, order: 1000 })));
  const questionRows = allQs.map((q) => {
    const history = rows.filter((r) => r.questionId === q.id).sort((a, b) => byDate(b.runDate, a.runDate) || a.surface.localeCompare(b.surface));
    const bySurface = new Map();
    for (const r of history) if (!bySurface.has(r.surface)) bySurface.set(r.surface, r);
    const latestRows = [...bySurface.values()].sort((a, b) => surfaceOrder(a.surface) - surfaceOrder(b.surface) || a.surface.localeCompare(b.surface));
    return { id: q.id, text: q.text, active: q.active, location: q.location || null, latest: latestRows, history, absent: isAbsent(latestRows) };
  });
  const comps = competitorsFor(slug), also = alsoNamedFor(slug);
  return { slug, name: industryLabel(slug), questions: qs.length, activeQuestions: qs.filter((q) => q.active).length, runs, latest, trend, namedInstead, questionRows,
    competitors: comps.map(({ key, name }) => ({ key, name })), alsoNamed: also.map(({ key, name }) => ({ key, name })), headToHead: headToHead(rows, comps, also),
    baselineDate: runs.length ? runs[0].date : null, vendorRuns: vendorShareRuns(rows, comps, also),
    uncheckedCount: questionRows.filter((q) => q.active && !q.latest.length).length };
}
// Per run, oldest first, the share of AI answers (rows where naming Personalisation Hub
// was checked) that name Personalisation Hub, and that name each of the group's competitors
// and also-named vendors (ticket QYFI58W1pVdzP0lvK08R; per group since CmyZ9LwO1iig8O16FmhS):
// {runDate, answers, ph: {n, share}, <key>: {n, share}}. The page charts Personalisation Hub
// and the competitors only. A run with no AI answer is left out.
function vendorShareRuns(rows, comps = COMPETITORS, also = ALSO_NAMED) {
  const dates = [...new Set(rows.filter((r) => r.runDate).map((r) => r.runDate))].sort(byDate);
  const out = [];
  for (const runDate of dates) {
    const ai = rows.filter((r) => r.runDate === runDate && r.named != null);
    if (!ai.length) continue;
    const ph = ai.filter((r) => r.named).length;
    const run = { runDate, answers: ai.length, ph: { n: ph, share: pct(ph, ai.length) } };
    for (const k of comps.concat(also)) { const n = ai.filter((r) => namesCompetitor(r, k)).length; run[k.key] = { n, share: pct(n, ai.length) }; }
    out.push(run);
  }
  return out;
}
const surfaceOrder = (s) => { const i = KNOWN_SURFACES.indexOf(s); return i < 0 ? KNOWN_SURFACES.length : i; };
// Absent: checked, and on every surface's latest result the site is neither in the
// top 10 nor named nor cited.
function isAbsent(latestRows) {
  if (!latestRows.length) return false;
  return latestRows.every((r) => typeof r.siteRank !== "number" && r.named !== true && r.cited !== true);
}
// The section's groups: the filtered one only (even with nothing in it), or the three focus
// groups (VIS_FOCUS_GROUPS, ticket CmyZ9LwO1iig8O16FmhS), in tab order, each even with nothing
// in it yet. Any other group is returned only when asked for by its slug or name.
function buildVisibility(questions, checks, filterIndustry) {
  const only = industrySlugOf(filterIndustry);
  const slugs = only ? [only] : VIS_FOCUS_GROUPS.slice();
  return { filtered: !!only, industries: slugs.map((s) => industrySummary(s, questions, checks)), empty: !questions.length && !checks.length };
}
// get_visibility_summary: per focus group (or the group asked for), the latest shares and changes, the trend,
// the vendors named instead and the active questions where the site is absent
// (or not checked yet), for the weekly blog routine's content gaps.
function visibilitySummary(questions, checks, industry) {
  const v = buildVisibility(questions, checks, industry);
  return v.industries.map((s) => ({
    industry: s.slug, name: s.name, questions: s.questions, activeQuestions: s.activeQuestions,
    latestRun: s.runs.length ? s.runs[s.runs.length - 1].date : null,
    ranked: s.latest.ranked, named: s.latest.named, cited: s.latest.cited,
    trend: s.trend,
    namedInstead: s.namedInstead.slice(0, 20),
    competitors: s.competitors, alsoNamed: s.alsoNamed,
    headToHead: s.headToHead,
    absentQuestions: s.questionRows.filter((q) => q.active && q.absent).map((q) => ({ id: q.id, text: q.text, location: q.location, latest: q.latest.map(resultView) })),
    uncheckedQuestions: s.questionRows.filter((q) => q.active && !q.latest.length).map((q) => ({ id: q.id, text: q.text, location: q.location })),
  }));
}
const resultView = (r) => ({ runDate: r.runDate, surface: r.surface, siteRank: r.siteRank, named: r.named, cited: r.cited, otherVendors: r.otherVendors, citedSources: r.citedSources, notes: r.notes || null });

// ── Scorecard and work status (ticket QYFI58W1pVdzP0lvK08R) ─────────────────
// The groups' order everywhere a list is sorted: the focus groups in tab order, then the
// other topic sets, then the other website industries.
const SCORECARD_ORDER = VIS_FOCUS_GROUPS.concat(VIS_TOPICS.filter((s) => !isFocusGroup(s)), VIS_INDUSTRIES.filter((s) => !isFocusGroup(s)));
const scorecardSort = (list) => list.slice().sort((a, b) => SCORECARD_ORDER.indexOf(a.slug) - SCORECARD_ORDER.indexOf(b.slug));
// Search and AI work ("seo-geo"): agent tickets whose title starts "Search & AI:" or "SEO".
// The board has no tag field, so the title prefix is the marker. The queries read the
// titles from each of WORK_TITLE_PREFIXES (a Firestore range on title); isSeoGeoTitle decides.
const WORK_TITLE_PREFIXES = ["Search & AI", "SEO"];
const SEO_GEO_RE = /^\s*(search\s*&\s*ai\s*:|seo\b)/i;
const isSeoGeoTitle = (t) => SEO_GEO_RE.test(String(t || ""));
// The board column a ticket sits in; an archived ticket counts only once it went live.
const WORK_COLUMNS = { "backlog": "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved", "published-live": "Deployed" };
const WORK_ORDER = ["published-live", "ready-to-publish", "ready-for-testing", "backlog"];
// The groups a ticket's title names; none named means site-wide work (every group).
const GROUP_WORDS = {
  "retail-media": /retail media|\brmn\b|white[- ]label/i, convenience: /convenience|\bfuel\b|forecourt/i, grocery: /grocery|grocer|supermarket/i,
  banking: /\bbank/i, fashion: /fashion/i, hospitality: /hospitality/i, pharmacy: /pharmac/i, qsr: /\bqsr\b|quick[- ]service/i, telco: /\btelco/i,
  "omnichannel-personalisation": /omni-?channel/i, "connected-experiences": /\bconnected\b/i, "retail-digital-signage": /signage/i,
};
const workGroupsOf = (title) => SCORECARD_ORDER.filter((s) => GROUP_WORDS[s] && GROUP_WORDS[s].test(String(title || "")));
// A Firestore timestamp (client or admin SDK), a Date, ISO text or milliseconds -> "YYYY-MM-DD" (UTC); "" when none.
function dayOf(v) {
  if (v == null || v === "") return "";
  let ms = null;
  if (typeof v === "number") ms = v;
  else if (typeof v === "string") ms = Date.parse(v);
  else if (v instanceof Date) ms = v.getTime();
  else if (typeof v.toMillis === "function") ms = v.toMillis();
  else if (typeof v.toDate === "function") ms = v.toDate().getTime();
  else if (v.seconds != null || v._seconds != null) ms = Number(v.seconds ?? v._seconds) * 1000;
  return ms != null && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "";
}
// Board tickets ({id, title, status, projectId, mergedAt, statusEnteredAt}) -> the work list:
// {id, title, projectId, status, column, liveDate ("" until it went live), groups ([] = site-wide)},
// live ones first, newest first, then Approved, Ready for Testing and Backlog.
function workFromItems(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || !isSeoGeoTitle(it.title)) continue;
    const merged = dayOf(it.mergedAt);
    let status = String(it.status || "backlog");
    if (status === "archived") { if (!merged) continue; status = "published-live"; }
    if (!WORK_COLUMNS[status]) continue;
    const liveDate = status === "published-live" ? merged || dayOf(it.statusEnteredAt) : "";
    out.push({ id: String(it.id), title: String(it.title).trim(), projectId: String(it.projectId || ""), status, column: WORK_COLUMNS[status], liveDate, groups: workGroupsOf(it.title) });
  }
  return out.sort((a, b) => WORK_ORDER.indexOf(a.status) - WORK_ORDER.indexOf(b.status) || byDate(b.liveDate, a.liveDate) || a.title.localeCompare(b.title));
}
// The work for one group: tickets naming it, and site-wide ones.
const workForGroup = (work, slug) => work.filter((w) => !w.groups.length || w.groups.includes(slug));
// The work for the focus groups: tickets naming one of them, and site-wide ones.
const workForFocus = (work) => work.filter((w) => !w.groups.length || w.groups.some(isFocusGroup));
// The page's tab route (ticket CmyZ9LwO1iig8O16FmhS): "#promote/conversion-funnel/visibility/<slug>".
const VIS_TAB_ROUTE = "#promote/conversion-funnel/visibility/";
const visTabHash = (slug) => `${VIS_TAB_ROUTE}${slug}`;
// The focus group a hash names: its slug; "" when the hash is not a visibility tab route;
// Retail media for a tab route naming anything else (an old or retired slug).
function visTabFromHash(hash) {
  const h = String(hash || "").split("?")[0];
  if (!h.startsWith(VIS_TAB_ROUTE)) return "";
  const slug = decodeURIComponent(h.slice(VIS_TAB_ROUTE.length).split("/")[0] || "");
  return isFocusGroup(slug) ? slug : VIS_FOCUS_GROUPS[0];
}
// One group's live dates, oldest first: [{date, items: [{id, title}]}].
function workMarkers(work, slug) {
  const by = new Map();
  for (const w of workForGroup(work, slug)) if (w.liveDate) by.set(w.liveDate, (by.get(w.liveDate) || []).concat([{ id: w.id, title: w.title }]));
  return [...by.entries()].sort((a, b) => byDate(a[0], b[0])).map(([date, items]) => ({ date, items }));
}
// A time axis over the dates given (YYYY-MM-DD) for a chart w wide: x(date). One date sits in the middle.
function timeAxis(dates, w) {
  const ms = dates.filter(isValidDate).map((d) => Date.parse(`${d}T00:00:00Z`));
  const lo = ms.length ? Math.min(...ms) : 0, hi = ms.length ? Math.max(...ms) : 0;
  const x = (d) => { const t = Date.parse(`${d}T00:00:00Z`); return hi === lo ? w / 2 : Math.round(((t - lo) / (hi - lo)) * w * 10) / 10; };
  return { from: ms.length ? new Date(lo).toISOString().slice(0, 10) : null, to: ms.length ? new Date(hi).toISOString().slice(0, 10) : null, x };
}
// SVG polyline segments for [{date, value 0-100 or null}] on a time axis (null breaks the line).
function seriesLines(points, x, h) {
  const segs = [];
  let cur = [];
  for (const p of points) {
    if (p.value == null) { if (cur.length) segs.push(cur); cur = []; continue; }
    cur.push(`${x(p.date)},${Math.round((h - (p.value / 100) * h) * 10) / 10}`);
  }
  if (cur.length) segs.push(cur);
  return segs.map((s) => s.join(" "));
}

// ── Display helpers ─────────────────────────────────────────────────────────
const fmtShare = (s) => (s == null ? "–" : `${Number.isInteger(s) ? s : s.toFixed(1)}%`);
function fmtPoints(c) {
  if (c == null) return "";
  if (c === 0) return "0 pts";
  return `${c > 0 ? "+" : "−"}${Math.abs(c).toFixed(1)} pts`;
}
function rankText(r) {
  if (!r) return "–";
  return typeof r.siteRank === "number" ? `#${r.siteRank}` : r.siteRank === "none" ? "Not in top 10" : "";
}
function answerText(r) {
  if (!r || (r.named == null && r.cited == null)) return "";
  const parts = [];
  if (r.named != null) parts.push(r.named ? "Named" : "Not named");
  if (r.cited != null) parts.push(r.cited ? "cited" : "not cited");
  return parts.join(", ");
}
// "#7" / "Not in top 10" / "Not named, not cited" / "#3 · Named, cited".
function resultText(r) {
  const parts = [rankText(r), answerText(r)].filter((s) => s && s !== "–");
  return parts.length ? parts.join(" · ") : "–";
}
// SVG polyline points for a 0-100 share series over the trend's weeks (null breaks the line).
function trendLines(trend, w, h) {
  const n = trend.length;
  const x = (i) => (n === 1 ? w / 2 : Math.round((i / (n - 1)) * w * 10) / 10);
  const y = (v) => Math.round((h - (v / 100) * h) * 10) / 10;
  const out = {};
  for (const m of METRICS) {
    const segs = [];
    let cur = [];
    trend.forEach((t, i) => {
      if (t[m] == null) { if (cur.length) segs.push(cur); cur = []; return; }
      cur.push(`${x(i)},${y(t[m])}`);
    });
    if (cur.length) segs.push(cur);
    out[m] = segs.map((s) => s.join(" "));
  }
  return out;
}

module.exports = { VIS_INDUSTRY_NAMES, VIS_INDUSTRIES, VIS_TOPIC_NAMES, VIS_TOPICS, VIS_GROUP_NAMES, VIS_GROUPS, VIS_FOCUS_GROUPS, isFocusGroup, VIS_RETIRED_GROUPS, SURFACE_LABELS, KNOWN_SURFACES, VIS_LIMITS, BASELINE_DATE, isIndustrySlug, isTopicSlug, isGroupSlug, isSurface, industryLabel, surfaceLabel, industrySlugOf, isValidDate, checkId, SEED_QUESTIONS, RETAIL_MEDIA_QUESTIONS, BROADSIGN_QUESTION, EVALUATION_QUESTIONS, OBJECTION_TAGS, SWAP_QUESTIONS, BASELINE_AI_ROWS, UNCHECKED_AI_QUESTIONS, RETAIL_MEDIA_AI_ROWS, seedChecks, retailMediaSeedChecks, baselineAiChecks, uncheckedAiCheckIds, DEC15_DATE, DEC15_QUESTIONS, DEC15_BASELINE, ONQ_QUESTIONS, FUSION_ENGAGIS_QUESTIONS, dec15SeedChecks, normaliseQuestion, locationOf, normaliseCheck, questionFromInput, domainOf, checkRowsFromInput, runShares, METRICS, VENDORS, GROUP_VENDORS, competitorsFor, alsoNamedFor, COMPETITORS, ALSO_NAMED, DEPRECATED_NAMED_FIELDS, DEPRECATED_NAMED_ALIASES, RIVAL, namesCompetitor, namesRival, headToHeadCounts, headToHead, competitorCount, alsoNamedCount, headToHeadText, alsoNamedText, competitorAliasText, alsoNamedAliasText, competitorNames, alsoNamedTip, weekOf, industrySummary, vendorShareRuns, isAbsent, buildVisibility, visibilitySummary, resultView, SCORECARD_ORDER, scorecardSort, WORK_TITLE_PREFIXES, isSeoGeoTitle, WORK_COLUMNS, workGroupsOf, dayOf, workFromItems, workForGroup, workForFocus, VIS_TAB_ROUTE, visTabHash, visTabFromHash, workMarkers, timeAxis, seriesLines, fmtShare, fmtPoints, rankText, answerText, resultText, trendLines };
