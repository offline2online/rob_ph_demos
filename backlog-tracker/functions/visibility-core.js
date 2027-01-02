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
//     source? (a published page that answers the search), confirm? (why it waits for the
//     account owner: CONFIRM_REASONS; inactive until then), location? (the country the search is run from, e.g. "Australia"; none = no location,
//     ticket pSj52cjm5d0YOBMvfnPN), createdAt, updatedAt, createdByEmail, updatedByEmail}. Editors add, edit
//     and deactivate them on the page (firestore.rules); never deleted, so a
//     check row's question always exists.
//   visibilityChecks/{runDate_surface_questionId}: one row per question per
//     surface per run: {runDate "YYYY-MM-DD", surface, questionId, industry,
//     question (the text when checked), siteRank (1-20: 11-20 is page 2; "none" when the site is
//     not in the top 20, or, before 23 Dec 2026, the top 10; null when the surface has no ranking), named / cited
//     (true, false, or null when not checked), otherVendors[], citedSources[]
//     (domains), sourceLabels[] (source names an answer shows without a domain), notes}. Server-written only (MCP record_visibility_check); the
//     doc id makes a re-sent run replace its rows instead of adding to them. An answer of Google's AI that did
//     not show after two loads has state "not-shown" and no result (ticket VKGPBGfTuJgegLosCpiE):
//     checked, but counted in no share and no gap.
// And, read only, the board's search and AI work tickets (backlogItems whose title
// starts "Search & AI:" or "SEO": workFromItems) for the work status list and the
// live-date markers on the trend charts (ticket QYFI58W1pVdzP0lvK08R).
// Tickets CmyZ9LwO1iig8O16FmhS and VzZ2ZMXR3sqXVW71f6Ic: the focus is four groups (VIS_FOCUS_GROUPS), one tab each on
// the page; each has its own competitors (GROUP_VENDORS); convenience, grocery and
// connected-experiences questions are inactive, not deleted (VIS_RETIRED_GROUPS).
// Ticket goHunyb85omM2rNY1m70: beside each group's fixed competitors, the vendors AI answers name
// most are tracked too (trackedVendors, TOP_RULE; never one in EXCLUDED_VENDORS), and each group
// has a target to beat (targetToBeat, targetQuestions) that the weekly optimisation run works from.
// 23 Dec 2026: other AI engines are checked beside Google's
// AI answer. Shares are never mixed across engines: every named and cited share, the trend, the
// ranking and the target to beat are Google's AI answer (ANSWER_SURFACE); `engines` holds each engine's own.
// Ticket JxluuzDsK8nwNt897Cnh (27 Dec 2026): the check can run every day, so every figure that
// used to count runs covers days (TOP_RULE.days, PERIOD_DAYS). Each row says how it was read
// (ROUTES): an engine read through its API and the same engine read on its website are two series,
// never one line. Gemini is retired (RETIRED_SURFACES): its stored rows are kept, and shown nowhere.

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
  "virtual-queue-appointments": "Virtual queue & appointments",
};
const VIS_TOPICS = Object.keys(VIS_TOPIC_NAMES);
// Every tracked group, in the order lists and summaries use: the industries, then the topics.
const VIS_GROUP_NAMES = { ...VIS_INDUSTRY_NAMES, ...VIS_TOPIC_NAMES };
const VIS_GROUPS = VIS_INDUSTRIES.concat(VIS_TOPICS);
// The focus groups (ticket CmyZ9LwO1iig8O16FmhS, Rob, 16 Dec 2026: "our only focus is
// optimizing for those three"; Virtual queue & appointments is the fourth, Rob, 1 Jan 2027,
// ticket VzZ2ZMXR3sqXVW71f6Ic): the page shows one tab per focus group, in this order, and
// get_visibility_summary with no industry returns these only. Every other group is still
// stored and still answered when asked for by its slug.
const VIS_FOCUS_GROUPS = ["retail-media", "omnichannel-personalisation", "retail-digital-signage", "virtual-queue-appointments"];
const isFocusGroup = (v) => VIS_FOCUS_GROUPS.includes(String(v || ""));
// Groups dropped from the focus whose questions are set inactive (never deleted) by the
// visibilitySeedFocusGroups step, so the weekly rankings run stops checking them; their
// rows and history stay stored.
const VIS_RETIRED_GROUPS = ["convenience", "grocery", "connected-experiences"];
// The surfaces checked so far. The list is open: any lower-case slug is accepted
// (claude, grok, ...), these only get a friendlier label.
const SURFACE_LABELS = { "google-web": "Google web", "google-ai-overview": "Google AI Overview", "web-search": "Web search",
  chatgpt: "ChatGPT", perplexity: "Perplexity", gemini: "Gemini", copilot: "Copilot" };
// No longer checked or shown (Rob, 27 Dec 2026: Google's AI answer covers Google). Rows stay stored under
// their label; no new one is taken.
const RETIRED_SURFACES = ["gemini"];
const isRetiredSurface = (s) => RETIRED_SURFACES.includes(s);
const KNOWN_SURFACES = Object.keys(SURFACE_LABELS).filter((s) => !isRetiredSurface(s));
// The engine the headline figures are from, and every AI engine shown, in the order shown.
const ANSWER_SURFACE = "google-ai-overview";
const AI_ENGINES = [ANSWER_SURFACE, "chatgpt", "perplexity", "copilot"];
// The engines the check reads through their official API, and the ones with no official way to be read,
// which get no rows from the check and say so on the page.
const API_ENGINES = ["chatgpt", "perplexity"];
const NO_ROUTE_ENGINES = ["copilot"];
// How a row was read (the row says its route): through the engine's API, on its website signed out, or on its
// website signed in, where the answer may be personal. Google is always read signed out.
const ROUTES = ["api", "site-signed-out", "site-signed-in"];
const DEFAULT_ROUTE = "site-signed-out";
const ROUTE_LABELS = { api: "API", "site-signed-out": "Site, signed out", "site-signed-in": "Site, signed in" };
const routeLabel = (v) => ROUTE_LABELS[v] || "";
// The rows of 27 Dec 2026 were read from a person's browser before rows had a route.
const SITE_READING_DATE = "2026-12-27";
const SITE_READING_ROUTES = { chatgpt: "site-signed-out", perplexity: "site-signed-in", copilot: "site-signed-in" };
// A row's route; one stored without it was read signed out, but for the readings of 27 Dec 2026.
const routeOf = (r) => (r && ROUTES.includes(r.route) ? r.route : (r && r.runDate === SITE_READING_DATE && SITE_READING_ROUTES[r.surface]) || DEFAULT_ROUTE);
// An engine that hides part of its source list on its website ("+3"), so what shows is not the whole list.
const HIDES_SOURCES = ["perplexity"];
const SURFACE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VIS_LIMITS = { text: 300, vendors: 30, vendor: 80, sources: 30, notes: 1000, rows: 500, location: 60, labels: 30, label: 80, model: 80 };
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
// An API reading has its own id, so it never replaces a reading of the engine's website on the same day.
const checkId = (runDate, surface, questionId, route = "") => `${runDate}_${surface}_${questionId}${route === "api" ? "_api" : ""}`;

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

// ── Omni-channel personalisation questions (ticket goHunyb85omM2rNY1m70) ────
// Four questions were too few to rank vendors on. Ten more, worded as buyers search; each of the
// four starting competitors is in one alternatives and one comparison question, so the wording
// favours none. Added by their own create-only seed step with no rows: the weekly run records
// the baseline.
const OMNI_QUESTIONS = [
  "Best omnichannel personalization platforms for retailers",
  "How to use online customer data to personalize the in-store experience",
  "How to use loyalty data to personalize offers in store and online",
  "Best customer engagement platform for omnichannel retailers",
  "Dynamic Yield alternatives for retail",
  "Emarsys alternatives for retail",
  "MoEngage alternatives for retail",
  "Salesforce Marketing Cloud alternatives for retail",
  "Dynamic Yield vs Salesforce Personalization",
  "Emarsys vs MoEngage",
].map((text, i) => ({ id: `omnichannel-personalisation-${String(i + 5).padStart(2, "0")}`, industry: "omnichannel-personalisation", text, active: true, order: i + 5 }));
// ── Even coverage of the three focus groups (23 Dec 2026) ───────────────────
// Digital signage for retail had 5 questions against Retail media's 33: nine more, three of them
// alternatives to the vendors its AI answers name most. Five more for Omni-channel personalisation,
// and its question 04 replaced: Google answers it with help desk and point-of-sale tools, which is
// another market. 04 is set inactive, never reworded or deleted, so its rows stay what was asked; the
// replacement takes its place in the order. One seed step, no rows: the weekly run records the baseline.
const SIGNAGE_QUESTIONS = [
  ["Best digital signage software for retail stores", null],
  ["Best digital signage software Australia", "Australia"],
  ["OptiSigns alternatives for retail", null],
  ["Yodeck alternatives for retail", null],
  ["ScreenCloud alternatives for retail", null],
  ["Digital signage software that sells advertising to brands", null],
  ["Digital signage that changes content using loyalty and POS data", null],
  ["Digital signage for pharmacies", null],
  ["Self-hosted digital signage software for retail chains", null],
].map(([text, location], i) => ({ id: `retail-digital-signage-${String(i + 6).padStart(2, "0")}`, industry: "retail-digital-signage", text, active: true, order: i + 6, ...(location ? { location } : {}) }));
const OMNI_MORE_QUESTIONS = [
  "Bloomreach alternatives for retail",
  "Braze alternatives for retail",
  "Klaviyo alternatives for omnichannel retail",
  "Personalisation software for in-store screens and staff tablets",
  "Self-hosted personalisation platform for retail",
].map((text, i) => ({ id: `omnichannel-personalisation-${i + 15}`, industry: "omnichannel-personalisation", text, active: true, order: i + 15 }));
const OMNI_SWAP = { retire: "omnichannel-personalisation-04",
  add: { id: "omnichannel-personalisation-20", industry: "omnichannel-personalisation", text: "Software to personalise the in-store experience using online customer data", active: true, order: 4 } };
const COVERAGE_QUESTIONS = SIGNAGE_QUESTIONS.concat(OMNI_MORE_QUESTIONS, [OMNI_SWAP.add]);
// ── Virtual queue & appointments (ticket VzZ2ZMXR3sqXVW71f6Ic, 1 Jan 2027) ──
// Why a question waits for the account owner (Rob: any question that names a competitor or has no
// source comes to him). It is stored inactive with one of these in `confirm`, so no check asks it, until
// the owner confirms it on the page; firestore.rules lets nobody else clear it.
const CONFIRM_REASONS = { competitor: "Names a competitor", "no-source": "No source" };
// Ten searches, each with a published page that answers it (source), and five that wait:
// three name a competitor, two have no page found for them. No rows: the next check records the baseline.
const QUEUE_QUESTIONS = [
  { text: "Best virtual queue software for retail", source: "https://www.verint.com/blog/12-best-virtual-queue-management-systems-for-retail/" },
  { text: "Queue management system for retail stores", source: "https://waitwhile.com/blog/queue-management-system-for-retail-stores/" },
  { text: "Best retail queue management software 2026", source: "https://retail-insider.com/articles/2026/08/retail-queue-management-software-the-6-best-tools-for-2026/" },
  { text: "In-store appointment booking software", source: "https://endearhq.com/blog/guide-retail-appointment-scheduling-software" },
  { text: "Best appointment scheduling software for retail", source: "https://endearhq.com/blog/7-best-appointment-scheduling-tools-for-retailers" },
  { text: "How to reduce queues and wait times in a retail store", source: "https://www.mrisoftware.com/blog/queue-management-retail-strategies/" },
  { text: "How to increase retail sales with virtual queuing", source: "https://mytotalretail.com/article/how-to-increase-retail-sales-in-2022-with-virtual-queuing" },
  { text: "Queue management software for telecom stores", source: "https://iqmetrix.com/retail-management-solutions/queue-management" },
  { text: "Appointment shopping for retail stores", source: "https://www.shopify.com/il/blog/appointment-shopping" },
  { text: "Queue management system Australia", source: "https://www.bss.com.au/?p=11503", location: "Australia" },
  { text: "Qminder alternatives for retail", source: "https://www.g2.com/products/qminder/competitors/alternatives", confirm: "competitor" },
  { text: "Qmatic alternatives for retail", source: "https://www.g2.com/products/qmatic/competitors/alternatives", confirm: "competitor" },
  { text: "Waitwhile alternatives for retail", source: "https://sourceforge.net/software/product/Waitwhile/alternatives", confirm: "competitor" },
  { text: "QR code virtual queue for stores", confirm: "no-source" },
  { text: "Software to manage walk-ins and appointments in one place", confirm: "no-source" },
].map((q, i) => ({ id: `virtual-queue-appointments-${String(i + 1).padStart(2, "0")}`, industry: "virtual-queue-appointments", ...q, active: !q.confirm, order: i + 1 }));
// Two more, active at once: the owner said yes to them on 2 Jan 2027 (ticket mfWF1BtBg0yDwjS62WTn). No rows.
const QUEUE_RIVAL_QUESTIONS = ["Booxi alternatives for retail", "Qudini alternatives for retail"]
  .map((text, i) => ({ id: `virtual-queue-appointments-${i + 16}`, industry: "virtual-queue-appointments", text, active: true, order: i + 16 }));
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
// The lowest place recorded: the end of Google's second page. Only the top 10 counts as ranked.
const RANK_MAX = 20;
const isTop10 = (rank) => typeof rank === "number" && rank <= 10;
function rankOf(v) {
  if (v === "none") return "none";
  const n = Number(v);
  return v != null && v !== "" && Number.isInteger(n) && n >= 1 && n <= RANK_MAX ? n : null;
}
function normaliseQuestion(id, d) {
  const x = d || {};
  return { id: String(id), industry: str(x.industry), text: str(x.text), active: x.active !== false, order: Number.isFinite(Number(x.order)) ? Number(x.order) : 999, location: locationOf(x.location),
    ...(Object.hasOwn(CONFIRM_REASONS, str(x.confirm)) ? { confirm: x.confirm, active: false } : {}), ...(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(str(x.source)) ? { source: x.source } : {}) };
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
    sourceLabels: Array.isArray(x.sourceLabels) ? x.sourceLabels.map(str).filter(Boolean) : [],
    notes: str(x.notes), route: routeOf(x), ...(x.model ? { model: str(x.model) } : {}), ...(x.state === NOT_SHOWN ? { state: NOT_SHOWN } : {}),
  };
}
// The state of an answer of Google's AI that did not show after two loads. Not the same as a question not
// checked, which has no row.
const NOT_SHOWN = "not-shown";
const isNotShown = (r) => Boolean(r) && r.state === NOT_SHOWN;
// Did Google's AI answer not show in a question's last check? history: its rows, newest first. Another
// engine's rows say nothing about it.
function answerNotShown(history) {
  const ai = history.filter((r) => isAiRow(r) || (isNotShown(r) && engineOf(r) === ANSWER_SURFACE));
  return ai.length > 0 && ai.filter((r) => r.runDate === ai[0].runDate).every(isNotShown);
}
const WEB_SURFACES = ["web-search", "google-web"];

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
// The question that already asks the same: same category, words (case and punctuation aside) and location. exceptId: the one being edited.
function sameQuestion(questions, { industry, text, location }, exceptId = "") {
  const key = (q) => JSON.stringify([q.industry, spaced(q.text), spaced(q.location)]);
  const mine = key({ industry, text, location });
  return questions.find((q) => q.id !== exceptId && key(q) === mine) || null;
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
// siteRank?, named?, cited?, otherVendors?, citedSources?, sourceLabels?, notes?, state?, route?, model?,
// sourcesRead?}]} against the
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
      if (!Number.isInteger(n) || n < 1 || n > RANK_MAX) bad.push("siteRank is 1 to 20, \"none\" when the site is not in the top 20, or null when the surface has no ranking.");
      else siteRank = n;
    }
    for (const k of ["named", "cited"]) if (r[k] != null && typeof r[k] !== "boolean") bad.push(`${k} is true, false or null.`);
    if (r.state != null && r.state !== "" && r.state !== "shown" && r.state !== NOT_SHOWN) bad.push(`state is "${NOT_SHOWN}" for an AI answer that did not show, or left out.`);
    if (isNotShown(r)) {
      if (surface !== ANSWER_SURFACE) bad.push(`state "${NOT_SHOWN}" is for Google's AI answer (${ANSWER_SURFACE}), not ${surface}.`);
      if (r.named != null || r.cited != null || siteRank != null || ["otherVendors", "citedSources", "sourceLabels"].some((k) => (r[k] || []).length)) bad.push(`a "${NOT_SHOWN}" row has no siteRank, named, cited, otherVendors, citedSources or sourceLabels.`);
    }
    const google = GOOGLE_SURFACES.includes(surface), route = r.route == null || r.route === "" ? (google ? DEFAULT_ROUTE : "") : String(r.route);
    if (isRetiredSurface(surface)) bad.push(`${surfaceLabel(surface)} is no longer checked.`);
    else if (r.route != null && r.route !== "" && !ROUTES.includes(route)) bad.push(`route is one of ${ROUTES.join(", ")}.`);
    else if (google && route !== DEFAULT_ROUTE) bad.push(`${surface} is read on Google signed out (route "${DEFAULT_ROUTE}"), not "${route}".`);
    else if (!google && isSurface(surface) && !route) bad.push(`route is required for ${surface}: how the answer was read (${ROUTES.join(", ")}).`);
    const model = String(r.model == null ? "" : r.model).trim().slice(0, VIS_LIMITS.model);
    if (route === "api" && !model) bad.push("model is required for an API reading: the model name the API's reply gives.");
    if (route !== "api" && model) bad.push("model is for an API reading only.");
    if (r.sourcesRead != null && r.sourcesRead !== "" && !["all", "visible"].includes(r.sourcesRead)) bad.push('sourcesRead is "all" or "visible".');
    if (HIDES_SOURCES.includes(surface) && route !== "api" && r.cited === false && r.sourcesRead !== "all") bad.push(`${surfaceLabel(surface)} hides part of its source list ("+3"): open the full list and send sourcesRead "all", or leave cited null (not checked).`);
    const sources = [];
    for (const s of Array.isArray(r.citedSources) ? r.citedSources : []) {
      const d = domainOf(s);
      if (!d) bad.push(`citedSources "${s}" is not a domain.`);
      else if (!sources.includes(d)) sources.push(d);
    }
    if (bad.length) { errors.push(`${at}: ${bad.join(" ")}`); return; }
    const id = checkId(runDate, surface, q.id, route);
    if (seen.has(id)) { errors.push(`${at}: question ${q.id} on ${surface} is listed twice.`); return; }
    seen.add(id);
    rows.push({
      id, runDate, surface, questionId: q.id, industry: q.industry, question: q.text, siteRank,
      named: tri(r.named), cited: tri(r.cited),
      otherVendors: cleanList(r.otherVendors, VIS_LIMITS.vendors, VIS_LIMITS.vendor),
      citedSources: sources.slice(0, VIS_LIMITS.sources),
      sourceLabels: cleanList(r.sourceLabels, VIS_LIMITS.labels, VIS_LIMITS.label),
      notes: String(r.notes || "").trim().slice(0, VIS_LIMITS.notes), route, ...(model ? { model } : {}), ...(isNotShown(r) ? { state: NOT_SHOWN } : {}),
    });
  });
  return { errors, rows };
}

// ── The summary ─────────────────────────────────────────────────────────────
const pct = (n, of) => (of ? Math.round((n / of) * 1000) / 10 : null);
// One run's three shares for one industry's rows.
//   ranked: questions with a top-10 rank on any surface, of the questions with a ranking checked.
//   named / cited: one engine's AI answers naming / citing the site, of its answers where it was checked;
//   with a route, only those read that way.
function runShares(rows, engine = ANSWER_SURFACE, route = null) {
  const rankQ = new Map();
  let named = 0, namedOf = 0, cited = 0, citedOf = 0;
  for (const r of rows) {
    if (r.siteRank != null) rankQ.set(r.questionId, rankQ.get(r.questionId) || isTop10(r.siteRank));
    if (engineOf(r) !== engine || (route && routeOf(r) !== route)) continue;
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
// The engine an AI answer came from; a stored row with no surface is Google's.
const engineOf = (r) => r.surface || ANSWER_SURFACE;
// ── Days, not runs ──────────────────────────────────────────────────────────
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// Week against week: the length of one period wherever two are compared, and of the average a chart draws.
const PERIOD_DAYS = 7;
// A list of rows by run date, {dates (oldest first), by: Map date -> rows}, worked out once per list: with a
// check a day, every figure that looks back over days asks for the same dates again and again.
const dayIndexes = new WeakMap();
function daysOf(rows) {
  let x = dayIndexes.get(rows);
  if (!x || x.n !== rows.length) {
    const by = new Map();
    for (const r of rows) if (r.runDate) { const list = by.get(r.runDate); if (list) list.push(r); else by.set(r.runDate, [r]); }
    const dates = [...by.keys()].sort(byDate);
    x = { n: rows.length, by, dates, aiDates: dates.filter((d) => by.get(d).some(isAiRow)), rankings: new Map() };
    dayIndexes.set(rows, x);
  }
  return x;
}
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
// Salesforce counts by any entry whose first word is Salesforce ("Salesforce Commerce Cloud",
// "Salesforce Einstein"): firstWord. Emarsys is SAP's, renamed SAP Engagement Cloud in 2026.
// Every fixed vendor, once: a group's lists (GROUP_VENDORS) name them by key.
const VENDORS = {
  broadsign: { key: "broadsign", name: "Broadsign", aliases: ["Broadsign"] },
  onq: { key: "onq", name: "onQ Digital", aliases: ["onQ", "onQ Digital", "onQ Digital Group", "onQ CMS"] },
  fusion: { key: "fusion", name: "Fusion Signage", aliases: ["Fusion Signage"] },
  engagis: { key: "engagis", name: "Engagis", aliases: ["Engagis", "Engagis Impress Plus", "Impress Plus"] },
  dynamicyield: { key: "dynamicyield", name: "Dynamic Yield", aliases: ["Dynamic Yield", "Dynamic Yield by Mastercard", "Mastercard Dynamic Yield"] },
  emarsys: { key: "emarsys", name: "Emarsys", aliases: ["Emarsys", "SAP Emarsys", "SAP Engagement Cloud"] },
  moengage: { key: "moengage", name: "MoEngage", aliases: ["MoEngage"] },
  salesforce: { key: "salesforce", name: "Salesforce", firstWord: "salesforce", aliases: ["Salesforce", "Salesforce Commerce", "Salesforce Commerce Cloud", "Salesforce Marketing Cloud", "Salesforce Personalization"] },
  qminder: { key: "qminder", name: "Qminder", aliases: ["Qminder"] },
  qmatic: { key: "qmatic", name: "Qmatic", aliases: ["Qmatic", "Qmatic Orchestra"] },
  waitwhile: { key: "waitwhile", name: "Waitwhile", aliases: ["Waitwhile"] },
  // Tracked since 2 Jan 2027 (ticket mfWF1BtBg0yDwjS62WTn). late: answers recorded before that may not have been
  // searched for the name (vendorChecked). Qudini is Verint's; a bare "Verint" is also its contact-centre
  // software, so it never counts.
  booxi: { key: "booxi", name: "Booxi", aliases: ["Booxi"], late: true },
  qudini: { key: "qudini", name: "Verint (Qudini)", aliases: ["Qudini", "Verint Qudini", "Qudini by Verint", "Verint Appointment and Queuing", "Verint Appointment Booking", "Verint Queue Management", "Verint Retail Choreography"], late: true },
  criteo: { key: "criteo", name: "Criteo", aliases: ["Criteo", "CitrusAd", "PromoteIQ"] },
};
// Fixed competitors per group (ticket CmyZ9LwO1iig8O16FmhS): the one place to edit who each focus
// group is always compared against (trackedVendors adds the top performers from the data).
// competitors: the vendors PH is compared with in that group's
// head-to-head; alsoNamed: vendors counted only to see whether PH appears next to them, never a
// competitor (Criteo, on Retail media only). A group with no competitors shows PH's own counts;
// adding keys turns its head-to-head on with no other change. A group not listed has neither list.
// eligible (optional): the only vendors the data may add beside the fixed ones, by name. Virtual queue &
// appointments is compared with queue and booking specialists only (Rob, 1 Jan 2027), and its answers also name
// general platforms. Any other vendor stays in Named instead; to compare with it, add its name here.
// holdNamed (optional): a question added by hand that names one of the group's vendors waits for the owner.
const GROUP_VENDORS = {
  "retail-media": { competitors: ["broadsign", "onq", "fusion", "engagis"], alsoNamed: ["criteo"] },
  "omnichannel-personalisation": { competitors: ["dynamicyield", "emarsys", "moengage", "salesforce"], alsoNamed: [] },
  "retail-digital-signage": { competitors: ["broadsign", "onq", "fusion", "engagis"], alsoNamed: [] },
  "virtual-queue-appointments": { competitors: ["qminder", "qmatic", "waitwhile", "booxi", "qudini"], alsoNamed: [], holdNamed: true, eligible: [
    "Acuity Scheduling", "Cal.com", "Calendly", "Engageware", "JRNI", "Koalendar", "NextMe", "QLess", "Qtrac", "QueueAway", "Queueme", "Qwaiting",
    "ScanQueue", "Setmore", "SimplyBook.me", "Skiplino", "SocialQ", "Storeplay IQ", "WaitWell", "Wavetec", "YouCanBookMe",
  ] },
};
// Vendors never added as a competitor and never a leader, by name (any case or punctuation, the
// whole entry): the one list to edit (Rob, 22 Dec 2026). A retailer, or a retailer's own media
// network, is not a vendor. Instacart Carrot Ads is sold to other retailers, so it is not here.
const EXCLUDED_VENDORS = [
  // Partners and vendors Rob keeps out. Criteo stays "also named" on Retail media.
  "Criteo", "CitrusAd", "Citrus", "PromoteIQ", "Vistar", "Vistar Media", "Zitcha",
  // Retailers and their own media networks.
  "Amazon", "Amazon Ads", "Amazon Advertising", "Walmart", "Walmart Connect", "Walmart Media Group", "Sam's Club", "Sam's Club MAP", "Sam's Club Member Access Platform",
  "Target", "Roundel", "Target Roundel", "Roundel by Target", "Best Buy", "Best Buy Ads", "Kroger", "Kroger Precision Marketing", "KPM", "84.51", "84.51°",
  "Albertsons", "Albertsons Media Collective", "Costco", "Costco Media Network", "CVS", "CVS Media Exchange", "CMX", "Walgreens", "Walgreens Advertising Group", "WAG",
  "Home Depot", "The Home Depot", "Orange Apron Media", "Home Depot Orange Apron Media", "Lowe's", "Lowe's Media Network", "Lowe's One Roof Media Network", "Macy's", "Macy's Media Network",
  "Ulta Beauty", "UB Media", "Sephora", "Sephora Media Network", "Dollar General", "Dollar General Media Network", "DGMN", "Dollar Tree", "Chesapeake Media Group", "Instacart", "Instacart Ads",
  "eBay Ads", "Wayfair", "Uber Advertising", "DoorDash Ads", "7-Eleven", "Gulp Media", "Gulp Media Network", "Ahold Delhaize", "AD Retail Media",
  "Tesco", "Tesco Media", "Tesco Media and Insight Platform", "Tesco Media & Insight Platform", "Sainsbury's", "Nectar360", "Boots", "Boots Media Group", "Asda", "Asda Media Partnerships", "Morrisons", "Morrisons Media Group", "Ocado", "Ocado Ads",
  "Carrefour", "Carrefour Links", "Unlimitail", "Lidl", "Schwarz Media", "Aldi", "Woolworths", "Cartology", "Coles", "Coles 360", "Chemist Warehouse", "Bunnings", "Hammer Media", "Loblaw", "Loblaw Advance",
  // Personalisation Hub itself.
  "Personalisation Hub", "Personalization Hub", "personalisationhub.com", "PH",
];
// Other spellings of vendors that are not fixed competitors, counted under one name: {name:
// [other spellings]}. Case and punctuation never matter, so only different words go here.
// "Epsilon/CitrusAd" is its own entry in the answers and is not merged.
const VENDOR_SPELLINGS = {
  "Acuity Scheduling": ["Acuity"],
  "Epsilon Retail Media": ["Epsilon"],
  "Insider One": ["Insider", "Use Insider"],
  "Instacart Carrot Ads": ["Carrot Ads"],
  "Koddi": ["Koddi Ads"],
  "Mirakl Ads": ["Mirakl", "Mirakl Retail Media"],
  "OptiSigns": ["OptiSigns Digital Signage"],
  "ScreenCloud": ["ScreenCloud Digital Signage"],
  "SimplyBook.me": ["SimplyBook"],
  "Vusion": ["VusionGroup", "SES-imagotag"],
  "Yodeck": ["Yodeck Digital Signage"],
};
// The rule for adding top performers (Rob, 22 Dec 2026): the top `top` vendors by share of AI
// answers over the `days` days up to the latest run, named in at least `minAnswers` of them, once those
// answers cover at least `minQuestions` different questions (fewer is too thin to rank). 28 days holds the
// four weekly runs it was before, or 28 daily ones: a fixed span of days is how share of voice is reported.
const TOP_RULE = { top: 5, days: 28, minAnswers: 2, minQuestions: 5 };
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
// A vendor's name without case, accents, spaces or punctuation: "Screen Cloud" and "ScreenCloud" are one.
const vendorKey = (v) => String(v == null ? "" : v).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const FIXED_BY_KEY = new Map(Object.values(VENDORS).flatMap((v) => v.aliases.map((a) => [vendorKey(a), v])));
const SPELLING_BY_KEY = new Map(Object.entries(VENDOR_SPELLINGS).flatMap(([name, others]) => [name, ...others].map((a) => [vendorKey(a), name])));
const EXCLUDED_KEYS = new Set(EXCLUDED_VENDORS.map(vendorKey));
const excludedCache = new Map(); // per spelling, as vendorCache
function isExcludedVendor(v) {
  if (!excludedCache.has(v)) excludedCache.set(v, EXCLUDED_KEYS.has(vendorKey(v)));
  return excludedCache.get(v);
}
// Keys a vendor from the data may not take: a fixed vendor's (a bare "Fusion" is not Fusion
// Signage) and the names the runs and charts use for their own series.
const RESERVED_KEYS = new Set([...Object.keys(VENDORS), "ph", "phcited", "answers", "rundate", "ranked", "named", "cited"]);
// The vendor an otherVendors entry counts as: a fixed one by its aliases, or {key, name} of its
// own under VENDOR_SPELLINGS; null for an empty entry. Kept per spelling: the same few come up for every run.
const vendorCache = new Map();
function vendorOf(entry) {
  const raw = String(entry == null ? "" : entry);
  if (!vendorCache.has(raw)) vendorCache.set(raw, findVendor(raw));
  return vendorCache.get(raw);
}
function findVendor(entry) {
  const text = entry.trim();
  const k = vendorKey(text);
  if (!k) return null;
  const first = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).find(Boolean);
  const fixed = FIXED_BY_KEY.get(k) || Object.values(VENDORS).find((v) => v.firstWord && v.firstWord === first);
  if (fixed) return fixed;
  const name = SPELLING_BY_KEY.get(k) || text;
  const key = vendorKey(name);
  return { key: RESERVED_KEYS.has(key) ? `${key}-vendor` : key, name };
}
// The only vendors a group is compared with, by key (GROUP_VENDORS' eligible and its fixed ones); null for any.
const eligibleKeys = new Map();
function eligibleFor(slug) {
  const g = GROUP_VENDORS[slug];
  if (!g || !g.eligible) return null;
  if (!eligibleKeys.has(slug)) eligibleKeys.set(slug, new Set([...g.competitors, ...g.eligible.map((name) => vendorOf(name).key)]));
  return eligibleKeys.get(slug);
}
// Does a question added to this group by hand wait for the owner: it names one of the group's vendors, as whole words.
const spaced = (v) => ` ${String(v || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
function confirmReasonFor(slug, text) {
  const g = GROUP_VENDORS[slug];
  if (!g || !g.holdNamed) return "";
  const names = competitorsFor(slug).flatMap((k) => k.aliases).concat((g.eligible || []).flatMap((n) => [n, ...(VENDOR_SPELLINGS[n] || [])]));
  return names.some((n) => spaced(text).includes(spaced(n))) ? "competitor" : "";
}
const namesCompetitor = (r, comp) => (r.otherVendors || []).some((v) => { const x = vendorOf(v); return Boolean(x) && x.key === comp.key; });
// Was this answer searched for the vendor? The server used to look only for the vendors then on record, and its
// rows say so. For a vendor tracked later (late) such a row, when it does not name it, says nothing: not checked,
// never zero. A row sent again after the whole answer was read no longer says it, so its list is complete.
const OLD_VENDOR_NOTE = "Vendors: names already on record.";
const vendorChecked = (r, comp) => !(VENDORS[comp.key] || {}).late || namesCompetitor(r, comp) || !String(r.notes || "").includes(OLD_VENDOR_NOTE);
const namesRival = (r) => namesCompetitor(r, COMPETITORS[0]);
// Per surface of one run: answers (the rows), brandNamed (answers naming Personalisation
// Hub, of brandChecked, the answers where that was checked; null when none was, as on
// web search), brandCited (answers citing personalisationhub.com, of brandCitedChecked; null
// when none was), and per tracked vendor the answers whose otherVendors list it, of every
// answer: competitors {key: count} for the group's competitors only, and alsoNamed {key: count}
// for its also-named vendors only (comps and also: competitorsFor / alsoNamedFor of the group).
// broadsignNamed, onqNamed and criteoNamed are kept for one release whatever the lists
// (DEPRECATED_NAMED_FIELDS). Surfaces where PH naming was checked (AI answers) first. Another engine than
// Google has one entry per route, with the route on it.
function headToHeadCounts(rows, comps = COMPETITORS, also = ALSO_NAMED) {
  const by = new Map();
  const old = DEPRECATED_NAMED_FIELDS.map((k) => VENDORS[k]);
  for (const r of rows) {
    if (isNotShown(r)) continue;
    const route = isGoogleRow(r) ? "" : routeOf(r), key = `${r.surface}|${route}`;
    const c = by.get(key) || { surface: r.surface, ...(route ? { route } : {}), answers: 0, brandNamed: 0, brandChecked: 0, brandCited: 0, brandCitedChecked: 0,
      competitors: Object.fromEntries(comps.map((k) => [k.key, 0])), unsearched: {}, alsoNamed: Object.fromEntries(also.map((k) => [k.key, 0])), old: Object.fromEntries(old.map((k) => [k.key, 0])) };
    c.answers++;
    if (r.named != null) { c.brandChecked++; if (r.named) c.brandNamed++; }
    if (r.cited != null) { c.brandCitedChecked++; if (r.cited) c.brandCited++; }
    for (const k of comps) { if (namesCompetitor(r, k)) c.competitors[k.key]++; else if (!vendorChecked(r, k)) c.unsearched[k.key] = (c.unsearched[k.key] || 0) + 1; }
    for (const k of also) if (namesCompetitor(r, k)) c.alsoNamed[k.key]++;
    for (const k of old) if (namesCompetitor(r, k)) c.old[k.key]++;
    by.set(key, c);
  }
  return [...by.values()].map((c) => {
    const { competitors, alsoNamed, old: flat, unsearched, ...rest } = c;
    // competitorsChecked: only for a vendor some answers were not searched for, of how many it was; its count is null with none.
    const part = Object.entries(unsearched).map(([k, n]) => [k, c.answers - n]);
    for (const [k, of] of part) if (!of) competitors[k] = null;
    return { ...rest, brandNamed: c.brandChecked ? c.brandNamed : null, brandCited: c.brandCitedChecked ? c.brandCited : null,
      ...Object.fromEntries(Object.entries(flat).map(([k, n]) => [`${k}Named`, n])), competitors, ...(part.length ? { competitorsChecked: Object.fromEntries(part) } : {}), alsoNamed };
  }).sort((a, b) => (b.brandChecked > 0) - (a.brandChecked > 0) || surfaceOrder(a.surface) - surfaceOrder(b.surface) || a.surface.localeCompare(b.surface) || ROUTES.indexOf(a.route) - ROUTES.indexOf(b.route));
}
// The latest run's counts and every run's, oldest first, against the lists given (history is
// recomputed from the stored otherVendors, so a list edited later applies to every run).
function headToHead(rows, comps = COMPETITORS, also = ALSO_NAMED) {
  const { dates, by } = daysOf(rows);
  const history = dates.map((runDate) => ({ runDate, surfaces: headToHeadCounts(by.get(runDate), comps, also) }));
  const last = history[history.length - 1] || null;
  return { latestRun: last ? last.runDate : null, surfaces: last ? last.surfaces : [], history };
}
// One competitor's count on a surface (0 when the counts predate it).
const competitorCount = (c, key) => Number((c && c.competitors && c.competitors[key]) ?? (c && c[`${key}Named`]) ?? 0);
// "2 of 10", "2 of 5 checked" when some answers were not searched for the vendor, "not checked" when none was.
function competitorCountText(c, key) {
  const of = c && c.competitorsChecked ? c.competitorsChecked[key] : undefined;
  if (of === 0) return "not checked";
  return `${competitorCount(c, key)} of ${of == null ? c.answers : `${of} checked`}`;
}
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
  return [ph].concat(comps.map((k) => (competitorCountText(c, k.key) === "not checked" ? `${k.name} not checked` : `${k.name} named in ${competitorCountText(c, k.key)}`))).join(" · ");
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
// ── Top performers and the target to beat (ticket goHunyb85omM2rNY1m70) ─────
// An answer the headline figures count: Google's only, so shares are never mixed across engines.
const isAiRow = (r) => r.named != null && Boolean(r.runDate) && engineOf(r) === ANSWER_SURFACE;
// Google's rows, its web results and its AI answer: every row but another engine's answer. A web results
// row is Google's whatever its `named` holds: naming is not checked there, but a run may still send false.
const GOOGLE_SURFACES = [ANSWER_SURFACE, "google-web", "web-search"];
const isGoogleRow = (r) => GOOGLE_SURFACES.includes(engineOf(r)) || (r.named == null && !AI_ENGINES.includes(r.surface) && !isRetiredSurface(r.surface));
// A run with a figure in it for the engine it was measured for, or a search rank (runShares).
const hasFigures = (run) => METRICS.some((m) => run[m].of > 0);
const aiDatesOf = (rows) => daysOf(rows).aiDates;
// The AI answers of the TOP_RULE.days days up to (and with) the latest run, or the run `upTo`: {dates, rows,
// questions, thin}.
function rankWindow(rows, upTo) {
  const { by, aiDates } = daysOf(rows);
  const known = upTo ? aiDates.filter((d) => d <= upTo) : aiDates, last = known[known.length - 1];
  const from = last ? addDays(last, 1 - TOP_RULE.days) : "";
  const dates = known.filter((d) => d >= from);
  const ai = dates.flatMap((d) => by.get(d).filter(isAiRow));
  const questions = new Set(ai.map((r) => r.questionId)).size;
  return { dates, rows: ai, questions, thin: questions < TOP_RULE.minQuestions };
}
// The vendors named in those answers, best first: {key, name, n, of, share}. An answer counts a
// vendor once however often or however spelled it names it; excluded vendors are left out. Equal
// counts go to the one named more in the latest run, then by name.
function rankVendors(rows, upTo) {
  const { rankings, aiDates } = daysOf(rows);
  const key = (upTo ? aiDates.filter((d) => d <= upTo) : aiDates).slice(-1)[0] || "";
  if (!rankings.has(key)) rankings.set(key, rankWindowVendors(rankWindow(rows, upTo)));
  return rankings.get(key);
}
function rankWindowVendors(w) {
  const last = w.dates[w.dates.length - 1];
  const by = new Map();
  for (const r of w.rows) {
    const seen = new Set();
    for (const entry of r.otherVendors) {
      const v = vendorOf(entry);
      if (!v || seen.has(v.key) || isExcludedVendor(entry) || isExcludedVendor(v.name)) continue;
      seen.add(v.key);
      const cur = by.get(v.key) || { key: v.key, names: new Map(), n: 0, recent: 0 };
      cur.n++; if (r.runDate === last) cur.recent++;
      cur.names.set(v.name, (cur.names.get(v.name) || 0) + 1);
      by.set(v.key, cur);
    }
  }
  const vendors = [...by.values()].map((v) => ({ key: v.key, name: [...v.names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0], n: v.n, of: w.rows.length, share: pct(v.n, w.rows.length), recent: v.recent }))
    .sort((a, b) => b.n - a.n || b.recent - a.recent || a.name.localeCompare(b.name));
  return { runs: w.dates, answers: w.rows.length, questions: w.questions, thin: w.thin, vendors: vendors.map(({ recent, ...v }) => v) };
}
const topOf = (ranking) => (ranking.thin ? [] : ranking.vendors.filter((v) => v.n >= TOP_RULE.minAnswers).slice(0, TOP_RULE.top));
// Who a group is compared against after its latest run (or the run `upTo`): the fixed competitors
// (GROUP_VENDORS, source "fixed"), then the top performers from the data (source "data", since:
// the first run they were in the top), best first. A fixed one in the top keeps its place there,
// so fewer are added. dropped: the ones added before and no longer in the top, latest first,
// {key, name, since, until (the last run they were in it), history: [{runDate, n, of}]}.
// Computed from the stored rows, never stored, so an edited list applies to every run.
function trackedVendors(slug, rows, upTo) {
  const fixed = competitorsFor(slug).map((k) => ({ key: k.key, name: k.name, aliases: k.aliases, source: "fixed" }));
  // Only the focus groups are tracked against anyone.
  const dates = GROUP_VENDORS[slug] ? aiDatesOf(rows).filter((d) => !upTo || d <= upTo) : [];
  const seen = new Map();
  const only = eligibleFor(slug);
  const rank = (d) => { const all = rankVendors(rows, d); return only ? { ...all, vendors: all.vendors.filter((v) => only.has(v.key)) } : all; };
  let ranking = rank(upTo), top = [];
  for (const d of dates) {
    ranking = rank(d);
    top = topOf(ranking).filter((v) => !fixed.some((f) => f.key === v.key));
    for (const v of top) seen.set(v.key, { key: v.key, since: d, ...seen.get(v.key), name: v.name, until: d });
  }
  const added = top.map((v) => ({ key: v.key, name: v.name, aliases: [v.name], source: "data", since: seen.get(v.key).since }));
  const dropped = [...seen.values()].filter((v) => !added.some((a) => a.key === v.key))
    .sort((a, b) => byDate(b.until, a.until) || a.name.localeCompare(b.name))
    .map(({ key, name, since, until }) => ({ key, name, since, until,
      history: dates.map((runDate) => { const ai = daysOf(rows).by.get(runDate).filter(isAiRow); return { runDate, n: ai.filter((r) => namesCompetitor(r, { key })).length, of: ai.length }; }) }));
  return { competitors: fixed.concat(added), dropped, ranking };
}
// The target to beat, over the same days as the ranking: the tracked competitor AI answers name
// most (all of them when equal; [] when none is named), its share, PH's share and the gap in
// points (negative when PH is ahead). previousGap: the same span of days ending a week earlier; null with no
// answer that long ago. provisional: too few questions to rank on. null with no answer.
function targetToBeat(slug, rows, upTo) {
  const w = rankWindow(rows, upTo);
  if (!w.rows.length || !GROUP_VENDORS[slug]) return null;
  const counts = trackedVendors(slug, rows, upTo).competitors.filter((k) => !isExcludedVendor(k.name))
    .map((k) => ({ key: k.key, name: k.name, n: w.rows.filter((r) => namesCompetitor(r, k)).length }));
  const best = Math.max(0, ...counts.map((k) => k.n)), of = w.rows.length;
  const phN = w.rows.filter((r) => r.named).length;
  const leader = { n: best, of, share: pct(best, of) }, ph = { n: phN, of, share: pct(phN, of) };
  const last = w.dates[w.dates.length - 1], earlier = aiDatesOf(rows).filter((d) => d <= addDays(last, -PERIOD_DAYS));
  const before = earlier.length ? targetGap(slug, rows, earlier[earlier.length - 1]) : null;
  return { leaders: best ? counts.filter((k) => k.n === best).map(({ key, name }) => ({ key, name })) : [],
    leader, ph, gap: points(leader.share, ph.share), previousGap: before, runs: w.dates, window: { days: TOP_RULE.days, from: addDays(last, 1 - TOP_RULE.days), to: last }, questions: w.questions, provisional: w.thin };
}
// Only the gap, so the earlier one's does not work out every run before it.
function targetGap(slug, rows, upTo) {
  const w = rankWindow(rows, upTo);
  const counts = trackedVendors(slug, rows, upTo).competitors.filter((k) => !isExcludedVendor(k.name)).map((k) => w.rows.filter((r) => namesCompetitor(r, k)).length);
  return points(pct(Math.max(0, ...counts), w.rows.length), pct(w.rows.filter((r) => r.named).length, w.rows.length));
}
const points = (a, b) => Math.round((a - b) * 10) / 10;
// Where the weekly optimisation run works first: the active questions whose latest AI answer names a
// tracked competitor and not Personalisation Hub, those naming a leader first, then those naming
// more competitors, then in question order: {id, text, location, runDate, leaders, competitors}.
function targetQuestions(questionRows, competitors, target) {
  const lead = new Set(((target && target.leaders) || []).map((k) => k.key));
  const out = [];
  for (const q of questionRows) {
    if (!q.active) continue;
    const ai = q.history.filter(isAiRow); // newest first
    const rows = ai.filter((r) => r.runDate === ai[0].runDate && !r.named);
    const named = competitors.filter((k) => rows.some((r) => namesCompetitor(r, k)));
    if (named.length) out.push({ id: q.id, text: q.text, location: q.location, runDate: ai[0].runDate, leaders: named.filter((k) => lead.has(k.key)).map((k) => k.name), competitors: named.map((k) => k.name) });
  }
  return out.map((q, i) => ({ q, i })).sort((a, b) => b.q.leaders.length - a.q.leaders.length || b.q.competitors.length - a.q.competitors.length || a.i - b.i).map((x) => x.q);
}
// "60 pts behind", "Level", "20 pts ahead".
function gapText(gap) {
  if (gap == null) return "–";
  return gap === 0 ? "Level" : `${Math.abs(gap)} pts ${gap > 0 ? "behind" : "ahead"}`;
}
const vendorNames = (list) => listText((list || []).map((k) => k.name));

// Monday of the date's week, "YYYY-MM-DD".
function weekOf(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
const byDate = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// A group's runs, latest shares with the change against the previous run that checked the same
// metric, the weekly trend and the daily one, with one engine's named and cited shares (read one way, with
// a route).
function engineMeasures(rows, engine, route = null) {
  const { dates, by } = daysOf(rows);
  const runs = dates.map((date) => ({ date, ...runShares(by.get(date), engine, route) }));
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
    if (!hasFigures(r)) continue; // a run on another engine only
    const w = weekOf(r.date);
    const cur = weeks.get(w) || { week: w };
    for (const m of METRICS) if (r[m].of > 0) cur[m] = r[m].share;
    weeks.set(w, cur);
  }
  const trend = [...weeks.values()].sort((a, b) => byDate(a.week, b.week)).map((w) => ({ week: w.week, ranked: w.ranked ?? null, named: w.named ?? null, cited: w.cited ?? null }));
  return { runs, latest, trend, daily: dailyTrend(runs) };
}
// The daily trend: each run's shares and `average`, the same over the PERIOD_DAYS days up to it, counted from
// the answers together so a day with few answers does not weigh as much as a full one. With a run a week the
// average is the run itself. [{date, ranked, named, cited, average: {ranked, named, cited}}].
function dailyTrend(runs) {
  const share = (r, m) => (r[m].of > 0 ? r[m].share : null);
  return runs.filter(hasFigures).map((r) => {
    const near = runs.filter((x) => x.date <= r.date && x.date > addDays(r.date, -PERIOD_DAYS));
    const mean = (m) => (r[m].of > 0 ? pct(near.reduce((n, x) => n + x[m].n, 0), near.reduce((n, x) => n + x[m].of, 0)) : null);
    return { date: r.date, ranked: share(r, "ranked"), named: share(r, "named"), cited: share(r, "cited"), average: { ranked: mean("ranked"), named: mean("named"), cited: mean("cited") } };
  });
}
// The engines of a group, each on its own, and an engine read in two ways as two: Google's AI answer, then
// for each other engine its API readings (there before the first one, as "not set up"), then its readings on
// the website, one entry per route. An engine with no official route has an entry that says so.
// [{key, surface, name, route, setUp, note, model, latestRun, runs, latest, trend, daily, vendorRuns}].
//   setUp: false with no official route, or before the first API reading; note: why, as the page says it.
//   model: the one the latest API reading names, else null.
function enginesOf(rows, comps, also) {
  const read = new Map(); // engine -> the routes its answers were read by
  for (const r of rows) if (r.named != null && !isGoogleRow(r)) { const s = engineOf(r); if (!read.has(s)) read.set(s, new Set()); read.get(s).add(routeOf(r)); }
  const others = [...read.keys()].filter((s) => !AI_ENGINES.includes(s)).sort();
  const list = AI_ENGINES.concat(others).flatMap((surface) => {
    if (surface === ANSWER_SURFACE) return [{ surface, route: DEFAULT_ROUTE }];
    const have = read.get(surface) || new Set(), routes = ROUTES.filter((x) => have.has(x) || (x === "api" && API_ENGINES.includes(surface)));
    return [...(NO_ROUTE_ENGINES.includes(surface) ? [{ surface, route: null }] : []), ...routes.map((route) => ({ surface, route }))];
  });
  return list.map(({ surface, route }) => {
    const mine = surface === ANSWER_SURFACE ? null : route || "none";
    const vendorRuns = vendorShareRuns(rows, comps, also, surface, mine);
    const setUp = route !== null && (route !== "api" || vendorRuns.length > 0);
    const newest = route === "api" ? rows.filter((r) => engineOf(r) === surface && routeOf(r) === "api" && r.model).reduce((a, r) => (!a || r.runDate >= a.runDate ? r : a), null) : null;
    return {
      key: `${surface}|${route || ""}`, surface, name: surfaceLabel(surface), route, setUp, note: setUp ? "" : route === null ? "Not set up: no official route" : "Not set up: no API reading yet. An admin can add the key in Settings → Integrations & MCP",
      model: newest ? newest.model : null, latestRun: vendorRuns.length ? vendorRuns[vendorRuns.length - 1].runDate : null, ...engineMeasures(rows, surface, mine), vendorRuns,
    };
  });
}
// One industry's runs, latest shares and trend (Google's AI answer: ANSWER_SURFACE), every engine's
// own (engines), "named instead" and the question drill-down.
function industrySummary(slug, questions, checks) {
  const qs = questions.filter((q) => q.industry === slug).sort((a, b) => a.order - b.order || a.text.localeCompare(b.text));
  const rows = checks.filter((r) => r.industry === slug && r.runDate && !isRetiredSurface(r.surface));
  const { runs, latest, trend, daily } = engineMeasures(rows, ANSWER_SURFACE);
  // Named instead: every vendor named in this industry's answers, with how many answers named it.
  // Google's (its web results too) only: the other engines' vendors are in their own head-to-head and trend.
  const vendors = new Map();
  for (const r of rows.filter(isGoogleRow)) for (const v of r.otherVendors) {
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
    const history = rows.filter((r) => r.questionId === q.id).sort((a, b) => byDate(b.runDate, a.runDate) || a.surface.localeCompare(b.surface) || ROUTES.indexOf(routeOf(a)) - ROUTES.indexOf(routeOf(b)));
    // Google's web results are one surface under two names: the check now records "google-web", older runs "web-search".
    const bySurface = new Map(), slot = (r) => (WEB_SURFACES.includes(r.surface) ? WEB_SURFACES[0] : r.surface);
    for (const r of history) if (!bySurface.has(slot(r))) bySurface.set(slot(r), r);
    const latestRows = [...bySurface.values()].sort((a, b) => surfaceOrder(a.surface) - surfaceOrder(b.surface) || a.surface.localeCompare(b.surface));
    // lastChecked: the newest run that checked it on Google, "" for none. Another engine's answer is not a check.
    const google = history.find(isGoogleRow);
    return { id: q.id, text: q.text, active: q.active, location: q.location || null, confirm: q.confirm || "", source: q.source || "", latest: latestRows, history, lastChecked: google ? google.runDate : "", absent: isAbsent(latestRows.filter((r) => !isNotShown(r))) };
  });
  const also = alsoNamedFor(slug);
  const tracked = trackedVendors(slug, rows), comps = tracked.competitors;
  const target = targetToBeat(slug, rows);
  return { slug, name: industryLabel(slug), questions: qs.length, activeQuestions: qs.filter((q) => q.active).length, runs, latest, trend, daily, namedInstead, questionRows,
    competitors: comps.map(({ aliases, ...k }) => k), droppedCompetitors: tracked.dropped, ranking: { ...tracked.ranking, vendors: tracked.ranking.vendors.slice(0, 10) },
    targetToBeat: target, targetQuestions: targetQuestions(questionRows, comps, target), alsoNamed: also.map(({ key, name }) => ({ key, name })), headToHead: headToHead(rows, comps, also),
    baselineDate: runs.length ? runs[0].date : null, vendorRuns: vendorShareRuns(rows, comps, also), engines: enginesOf(rows, comps, also),
    uncheckedCount: questionRows.filter((q) => q.active && !q.lastChecked).length };
}
// Per run, oldest first, the share of one engine's AI answers (rows where naming Personalisation Hub
// was checked) that name Personalisation Hub, and that name each of the group's competitors
// and also-named vendors (ticket QYFI58W1pVdzP0lvK08R; per group since CmyZ9LwO1iig8O16FmhS):
// {runDate, answers, ph: {n, share}, <key>: {n, share}}. The page charts Personalisation Hub
// and the competitors only. `of` is there only for a vendor some answers were not searched for (vendorChecked): the
// answers that were; its share is null with none. A run with no AI answer is left out. With a route, only the answers read that way.
function vendorShareRuns(rows, comps = COMPETITORS, also = ALSO_NAMED, engine = ANSWER_SURFACE, route = null) {
  const { dates, by } = daysOf(rows);
  const out = [];
  for (const runDate of dates) {
    const ai = by.get(runDate).filter((r) => r.named != null && engineOf(r) === engine && (!route || routeOf(r) === route));
    if (!ai.length) continue;
    const ph = ai.filter((r) => r.named).length;
    const run = { runDate, answers: ai.length, ph: { n: ph, share: pct(ph, ai.length) } };
    for (const k of comps.concat(also)) {
      const n = ai.filter((r) => namesCompetitor(r, k)).length, of = ai.filter((r) => vendorChecked(r, k)).length;
      run[k.key] = { n, share: pct(n, of), ...(of < ai.length ? { of } : {}) };
    }
    out.push(run);
  }
  return out;
}
const surfaceOrder = (s) => { const i = KNOWN_SURFACES.indexOf(s); return i < 0 ? KNOWN_SURFACES.length : i; };
// Absent: checked on Google, and on each Google surface's latest result the site is neither in
// the top 10 nor named nor cited. Another engine's answer neither makes a gap nor closes one.
function isAbsent(latestRows) {
  const google = latestRows.filter(isGoogleRow);
  if (!google.length) return false;
  return google.every((r) => !isTop10(r.siteRank) && r.named !== true && r.cited !== true);
}
// The section's groups: the filtered one only (even with nothing in it), or the focus
// groups (VIS_FOCUS_GROUPS, ticket CmyZ9LwO1iig8O16FmhS), in tab order, each even with nothing
// in it yet. Any other group is returned only when asked for by its slug or name.
function buildVisibility(questions, checks, filterIndustry) {
  const only = industrySlugOf(filterIndustry);
  const slugs = only ? [only] : VIS_FOCUS_GROUPS.slice();
  return { filtered: !!only, industries: slugs.map((s) => industrySummary(s, questions, checks)), empty: !questions.length && !checks.length };
}
// get_visibility_summary: per focus group (or the group asked for), the latest shares and changes, the trend,
// the vendors named instead and the active questions where the site is absent
// (or not checked yet), both on Google only, for the weekly blog routine's content gaps. What it lists per run
// covers the last SUMMARY_RUN_DAYS days up to the group's latest run: the target's 28 days and the week before.
const SUMMARY_RUN_DAYS = 35;
function visibilitySummary(questions, checks, industry) {
  const v = buildVisibility(questions, checks, industry);
  return v.industries.map((s) => {
    const last = s.runs.length ? s.runs[s.runs.length - 1].date : "", from = last ? addDays(last, 1 - SUMMARY_RUN_DAYS) : "";
    const recent = (list) => list.filter((x) => (x.runDate || x.date) >= from);
    return {
    industry: s.slug, name: s.name, questions: s.questions, activeQuestions: s.activeQuestions,
    latestRun: s.runs.length ? s.runs[s.runs.length - 1].date : null,
    ranked: s.latest.ranked, named: s.latest.named, cited: s.latest.cited,
    trend: s.trend, daily: recent(s.daily),
    namedInstead: s.namedInstead.slice(0, 20),
    targetToBeat: s.targetToBeat, targetQuestions: s.targetQuestions,
    competitors: s.competitors, droppedCompetitors: s.droppedCompetitors.map((k) => ({ ...k, history: recent(k.history) })), ranking: s.ranking, alsoNamed: s.alsoNamed,
    headToHead: { ...s.headToHead, history: recent(s.headToHead.history) },
    engines: s.engines.map((e) => ({ surface: e.surface, name: e.name, route: e.route, setUp: e.setUp, note: e.note || null, model: e.model, latestRun: e.latestRun, named: e.latest.named, cited: e.latest.cited, trend: e.trend.filter((t) => t.named != null || t.cited != null).map(({ week, named, cited }) => ({ week, named, cited })),
      daily: recent(e.daily).filter((t) => t.named != null || t.cited != null).map((t) => ({ date: t.date, named: t.named, cited: t.cited, average: { named: t.average.named, cited: t.average.cited } })), vendorRuns: recent(e.vendorRuns) })),
    absentQuestions: s.questionRows.filter((q) => q.active && q.absent).map((q) => ({ id: q.id, text: q.text, location: q.location, latest: q.latest.map(resultView) })),
    notShownQuestions: s.questionRows.filter((q) => q.active && answerNotShown(q.history)).map((q) => ({ id: q.id, text: q.text, location: q.location })),
    uncheckedQuestions: s.questionRows.filter((q) => q.active && !q.lastChecked).map((q) => ({ id: q.id, text: q.text, location: q.location })),
    };
  });
}
const resultView = (r) => ({ ...(isNotShown(r) ? { state: NOT_SHOWN } : {}), runDate: r.runDate, surface: r.surface, route: routeOf(r), ...(r.model ? { model: r.model } : {}), siteRank: r.siteRank, named: r.named, cited: r.cited, otherVendors: r.otherVendors, citedSources: r.citedSources, sourceLabels: r.sourceLabels || [], notes: r.notes || null });

// ── Scorecard and work status (ticket QYFI58W1pVdzP0lvK08R) ─────────────────
// The groups' order everywhere a list is sorted: the focus groups in tab order, then the
// other topic sets, then the other website industries.
const SCORECARD_ORDER = VIS_FOCUS_GROUPS.concat(VIS_TOPICS.filter((s) => !isFocusGroup(s)), VIS_INDUSTRIES.filter((s) => !isFocusGroup(s)));
const scorecardSort = (list) => list.slice().sort((a, b) => SCORECARD_ORDER.indexOf(a.slug) - SCORECARD_ORDER.indexOf(b.slug));
// Search and AI work ("seo-geo"): agent tickets whose title starts "Search & AI:", "SEO" or
// "Answer Engine fixes:", any ticket with target questions (targetQuestionIds, targetIdsOf), and any whose
// "Aimed at:" lines name one (aimedOnly).
const FIXES_SERIES_ID = "answer-engine-fixes"; // scheduleSeries/{this}: the weekly fixes tickets
// The board has no tag field, so the title prefix is the marker. The queries (WORK_QUERIES)
// read the titles from each of WORK_TITLE_PREFIXES (a Firestore range on title); isSeoGeoTitle decides.
const WORK_TITLE_PREFIXES = ["Search & AI", "SEO", "Answer Engine fixes"];
// The PH Website project: any ticket there with an "Aimed at:" line naming a question is search and AI work.
const PH_WEBSITE_PROJECT_ID = "ezm0maxN6hmtogaW5M2P";
// Every query the work list is read with, as [field, operator, value] filters: one range per title prefix, every
// ticket with target questions whatever its title, and PH Website's own, whose "Aimed at:" lines no query can
// find. The page, the MCP tools (functions/visibility.js) and the automation all read these; workFromItems decides.
const WORK_QUERIES = [
  ...WORK_TITLE_PREFIXES.map((p) => [["title", ">", p], ["title", "<", `${p}\uf8ff`]]),
  [["targetQuestionIds", "!=", null]],
  [["projectId", "==", PH_WEBSITE_PROJECT_ID]],
];
const SEO_GEO_RE = /^\s*(search\s*&\s*ai\s*:|seo\b|answer engine fixes\s*:)/i;
const isSeoGeoTitle = (t) => SEO_GEO_RE.test(String(t || ""));
// The board column a ticket sits in; an archived ticket counts only once it went live.
const WORK_COLUMNS = { "backlog": "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved", "published-live": "Deployed" };
const WORK_ORDER = ["published-live", "ready-to-publish", "ready-for-testing", "backlog"];
// The groups a ticket's title names; none named means site-wide work (every group).
const GROUP_WORDS = {
  "retail-media": /retail media|\brmn\b|white[- ]label/i, convenience: /convenience|\bfuel\b|forecourt/i, grocery: /grocery|grocer|supermarket/i,
  banking: /\bbank/i, fashion: /fashion/i, hospitality: /hospitality/i, pharmacy: /pharmac/i, qsr: /\bqsr\b|quick[- ]service/i, telco: /\btelco/i,
  "omnichannel-personalisation": /omni-?channel/i, "connected-experiences": /\bconnected\b/i, "retail-digital-signage": /signage/i,
  "virtual-queue-appointments": /\bqueu|\bappointment/i,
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
// The Sydney calendar day of the same kinds of value: the day a fix went live, to set against run
// dates, which are Sydney days ("" when none).
const sydneyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });
function sydneyDayOf(v) {
  if (v == null || v === "") return "";
  const ms = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : v instanceof Date ? v.getTime() : typeof v.toMillis === "function" ? v.toMillis()
    : typeof v.toDate === "function" ? v.toDate().getTime() : v.seconds != null || v._seconds != null ? Number(v.seconds ?? v._seconds) * 1000 : NaN;
  if (!Number.isFinite(ms)) return "";
  const p = Object.fromEntries(sydneyFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
// The visibility questions a ticket targets (backlogItems.targetQuestionIds, ticket
// VKGPBGfTuJgegLosCpiE): valid ids, once each. Text is read as a list split by commas or spaces.
const TARGET_IDS_MAX = 60;
const TARGET_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
function targetIdsOf(v) {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/) : [];
  return [...new Set(list.filter((x) => typeof x === "string").map((x) => x.trim()).filter((x) => TARGET_ID_RE.test(x)))].slice(0, TARGET_IDS_MAX);
}
// What a ticket's changes are aimed at (ticket goHunyb85omM2rNY1m70): each line "Aimed at:
// <competitor, ...> · <question id, ...>" in its description or comments, in that order, once each:
// [{competitors: [name], questions: [id]}]. A list dash or bold around the label is fine.
// The ticket's targetQuestionIds no line names come after them, in one entry with no competitor.
const AIMED_RE = /^[\s>*_-]*aimed at:[*_\s]*(.+)$/i;
function aimedAtOf(item) {
  const texts = [item && item.desc, ...(Array.isArray(item && item.notes) ? item.notes : []).map((n) => n && (n.signals ? `${n.text}\n${n.signals}` : n.text))];
  const out = [], seen = new Set();
  for (const line of texts.flatMap((t) => (typeof t === "string" ? t.split(/\r?\n/) : []))) {
    const m = AIMED_RE.exec(line);
    if (!m) continue;
    const [names, ids = ""] = m[1].split("·");
    const list = (s) => [...new Set(s.split(",").map((x) => x.replace(/[*_`\s]+$|^[*_`\s]+/g, "").replace(/\.$/, "")).filter((x) => x && !/[<>]/.test(x)))];
    const competitors = list(names).map((x) => x.slice(0, VIS_LIMITS.vendor)), questions = list(ids).filter((x) => /^[A-Za-z0-9_-]{1,80}$/.test(x));
    const key = JSON.stringify([competitors, questions]);
    if ((!competitors.length && !questions.length) || seen.has(key)) continue;
    seen.add(key); out.push({ competitors, questions });
  }
  const more = targetIdsOf(item && item.targetQuestionIds).filter((id) => !out.some((a) => a.questions.includes(id)));
  if (more.length) out.push({ competitors: [], questions: more });
  return out;
}
// Every question a work item targets, once each.
const workTargets = (w) => [...new Set(((w && w.aimedAt) || []).flatMap((a) => a.questions))];
const groupOfId = (id) => VIS_GROUPS.find((g) => id.startsWith(`${g}-`));
// The question ids of a ticket's "Aimed at:" lines, when nothing else (its title, targetQuestionIds)
// makes it search and AI work. An id in no known group is not one.
const aimedOnly = (it) => (isSeoGeoTitle(it.title) || targetIdsOf(it.targetQuestionIds).length ? [] : workTargets({ aimedAt: aimedAtOf(it) }).filter(groupOfId));
// The groups a ticket belongs to: those its title names, then those its target questions are in (a
// question's id starts with its group's slug). A target in no known group leaves the title's alone.
function groupsOf(it) {
  const targets = targetIdsOf(it.targetQuestionIds);
  const named = workGroupsOf(it.title), of = (targets.length ? targets : aimedOnly(it)).map(groupOfId);
  if (!of.length || of.includes(undefined)) return named;
  return SCORECARD_ORDER.filter((s) => named.includes(s) || of.includes(s));
}
// Board tickets ({id, title, desc, notes, status, projectId, mergedAt, statusEnteredAt, targetQuestionIds}) -> the work list:
// {id, title, projectId, status, column, liveDate ("" until it went live), groups ([] = site-wide), aimedAt (aimedAtOf),
// liveOn (the Sydney day it went live, "" until then), weekly (true for a ticket of the weekly "Answer
// Engine fixes" series, else left out)},
// live ones first, newest first, then Approved, Ready for Testing and Backlog.
function workFromItems(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || !(isSeoGeoTitle(it.title) || targetIdsOf(it.targetQuestionIds).length || aimedOnly(it).length)) continue;
    const merged = dayOf(it.mergedAt);
    let status = String(it.status || "backlog");
    if (status === "archived") { if (!merged) continue; status = "published-live"; }
    if (!WORK_COLUMNS[status]) continue;
    const liveDate = status === "published-live" ? merged || dayOf(it.statusEnteredAt) : "";
    const liveOn = status === "published-live" ? sydneyDayOf(it.mergedAt) || sydneyDayOf(it.statusEnteredAt) : "";
    out.push({ id: String(it.id), title: String(it.title || "").trim(), projectId: String(it.projectId || ""), status, column: WORK_COLUMNS[status], liveDate, liveOn, groups: groupsOf(it), aimedAt: aimedAtOf(it), ...(it.scheduleSeriesId === FIXES_SERIES_ID ? { weekly: true } : {}) });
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
// One group's live dates (Sydney days, as run dates are), oldest first: [{date, items: [{id, title}]}].
function workMarkers(work, slug) {
  const by = new Map();
  for (const w of workForGroup(work, slug)) if (w.liveOn) by.set(w.liveOn, (by.get(w.liveOn) || []).concat([{ id: w.id, title: w.title }]));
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
  return typeof r.siteRank === "number" ? (isTop10(r.siteRank) ? `#${r.siteRank}` : `Page 2 (#${r.siteRank})`) : r.siteRank === "none" ? "Not in top 10" : "";
}
function answerText(r) {
  if (!r || (r.named == null && r.cited == null)) return "";
  const parts = [];
  if (r.named != null) parts.push(r.named ? "Named" : "Not named");
  if (r.cited != null) parts.push(r.cited ? "cited" : "not cited");
  return parts.join(", ");
}
// "#7" / "Page 2 (#14)" / "Not in top 10" / "Not named, not cited" / "#3 · Named, cited".
function resultText(r) {
  if (isNotShown(r)) return "Not shown";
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

module.exports = { VIS_INDUSTRY_NAMES, VIS_INDUSTRIES, VIS_TOPIC_NAMES, VIS_TOPICS, VIS_GROUP_NAMES, VIS_GROUPS, VIS_FOCUS_GROUPS, isFocusGroup, VIS_RETIRED_GROUPS, SURFACE_LABELS, RETIRED_SURFACES, isRetiredSurface, KNOWN_SURFACES, ANSWER_SURFACE, AI_ENGINES, API_ENGINES, NO_ROUTE_ENGINES, ROUTES, DEFAULT_ROUTE, ROUTE_LABELS, routeLabel, SITE_READING_DATE, SITE_READING_ROUTES, routeOf, HIDES_SOURCES, VIS_LIMITS, BASELINE_DATE, isIndustrySlug, isTopicSlug, isGroupSlug, isSurface, industryLabel, surfaceLabel, industrySlugOf, isValidDate, checkId, SEED_QUESTIONS, RETAIL_MEDIA_QUESTIONS, BROADSIGN_QUESTION, EVALUATION_QUESTIONS, OBJECTION_TAGS, SWAP_QUESTIONS, BASELINE_AI_ROWS, UNCHECKED_AI_QUESTIONS, RETAIL_MEDIA_AI_ROWS, seedChecks, retailMediaSeedChecks, baselineAiChecks, uncheckedAiCheckIds, DEC15_DATE, DEC15_QUESTIONS, DEC15_BASELINE, ONQ_QUESTIONS, FUSION_ENGAGIS_QUESTIONS, OMNI_QUESTIONS, SIGNAGE_QUESTIONS, OMNI_MORE_QUESTIONS, OMNI_SWAP, COVERAGE_QUESTIONS, CONFIRM_REASONS, QUEUE_QUESTIONS, QUEUE_RIVAL_QUESTIONS, dec15SeedChecks, RANK_MAX, isTop10, normaliseQuestion, locationOf, normaliseCheck, NOT_SHOWN, isNotShown, answerNotShown, WEB_SURFACES, questionFromInput, sameQuestion, domainOf, checkRowsFromInput, runShares, METRICS, addDays, PERIOD_DAYS, VENDORS, GROUP_VENDORS, EXCLUDED_VENDORS, VENDOR_SPELLINGS, TOP_RULE, competitorsFor, alsoNamedFor, COMPETITORS, ALSO_NAMED, DEPRECATED_NAMED_FIELDS, DEPRECATED_NAMED_ALIASES, RIVAL, vendorKey, isExcludedVendor, vendorOf, confirmReasonFor, namesCompetitor, OLD_VENDOR_NOTE, vendorChecked, namesRival, headToHeadCounts, headToHead, competitorCount, competitorCountText, alsoNamedCount, headToHeadText, alsoNamedText, competitorAliasText, alsoNamedAliasText, competitorNames, alsoNamedTip, isAiRow, isGoogleRow, hasFigures, rankVendors, trackedVendors, targetToBeat, targetQuestions, gapText, vendorNames, weekOf, dailyTrend, industrySummary, vendorShareRuns, isAbsent, buildVisibility, SUMMARY_RUN_DAYS, visibilitySummary, resultView, SCORECARD_ORDER, scorecardSort, FIXES_SERIES_ID, WORK_TITLE_PREFIXES, PH_WEBSITE_PROJECT_ID, WORK_QUERIES, isSeoGeoTitle, WORK_COLUMNS, workGroupsOf, dayOf, sydneyDayOf, TARGET_IDS_MAX, targetIdsOf, aimedAtOf, workTargets, workFromItems, workForGroup, workForFocus, VIS_TAB_ROUTE, visTabHash, visTabFromHash, workMarkers, timeAxis, seriesLines, fmtShare, fmtPoints, rankText, answerText, resultText, trendLines };
