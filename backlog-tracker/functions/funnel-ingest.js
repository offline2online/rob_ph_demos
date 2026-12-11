"use strict";
// ── Conversion Funnel daily ingest → funnelDaily ──────────────────────────
// Fills the `funnelDaily` collection that Promote › Conversion Funnel
// (public/js/funnel-page.js) and the Dashboard's Conversion funnel tile
// (public/js/dashboard-core.js funnelKpi) read. Until this existed nothing
// wrote the collection, so both showed 0.
//
// Sources, each written per calendar day with an industry and a country
// (market) dimension wherever the source has one:
//   ga4-total     one row per day: GA4 `totalUsers` for the whole site, the
//                 unique visitors figure (users are not additive across rows,
//                 so this is the only row that carries the day's total)
//   ga4-site      day × country × channel × campaign: `visits` (GA4 sessions)
//                 and `users` (GA4 users for that slice). The channel is the
//                 session's: AI assistants when its source is on the list in
//                 ai-sources.js (ticket SBi128WQUaJjtgIUx5Ku), else its default
//                 channel group (channelOfSession)
//   ga4-industry  day × industry × country: real page views of /industries/<slug>/
//                 pages (`pageViews`, GA4 screenPageViews) and the users who
//                 viewed them (`users`); the industry is read from the page path.
//                 Page views add up across rows; users do not
//   ga4-industry-total  one row per day: GA4 `totalUsers` over every
//                 /industries/* page together (no page dimension, so GA4
//                 de-duplicates): the people who saw an industry page
//   ga4-industry-users  day × industry, no country: GA4 `totalUsers` per
//                 industry, from a date × pagePath report folded into its
//                 industry (a person who views several pages of one industry
//                 may still count once per page)
//   ga4-industry-interest  day × industry × country (ticket CSmAMuwbwDkJjybn9oct):
//                 GA4 `totalUsers` (`users`) and `sessions` (`visits`) by the
//                 user-scoped custom dimension `industry_interest` (the last
//                 industry page a person viewed, set by the PH GA4 snippet), so
//                 each person counts under one industry, unlike the per-page
//                 ga4-industry-users. "(not set)" is industry "": no industry yet.
//                 If the custom dimension is not registered on the property, GA4
//                 answers 400 naming it: the source records `notRegistered: true`
//                 (not a failure) and writes no rows; the page then falls back to
//                 the industry-page users and says so in a tooltip
//   ga4-industry-interest-channel  day × industry × country × channel: the same
//                 report split by the session's channel (channelOfSession), read
//                 only while the page's Channel filter is set. A person who came by
//                 two channels is in both, so the unsplit source stays the one the
//                 unfiltered page reads (each visitor counted once)
//   ga4-events    day × country × industry (the event's own `industry`
//                 parameter): event counts `industryEngaged`
//                 (industry_page_engaged), `walkthroughs` (product_tour_start),
//                 `calculatorUses`, `demoRequests` (demo_request), `downloads`
//                 (file_download) and `leadForms` (lead_created); and the people
//                 behind two funnel steps (ticket MWRXUX47SRq2J69GoYnu), each from
//                 its own report with no eventName dimension so GA4 counts a person
//                 once over the step's events: `engagedUsers` (STEP_EVENTS.engaged)
//                 and `toolUsers` (STEP_EVENTS.tools)
//   ga4-events-channel  ga4-events split by the session's channel, the same
//                 fields: read only while the Channel filter is set
//   google-ads    day × campaign × ad group: `impressions` and `clicks`, read
//                 through GA4's linked Google Ads account (advertiser metrics)
//   leads         day × industry × country × channel: `leads`, from the
//                 console's own `leads` collection; test and archived leads are
//                 never counted
//   ace           day × industry: `aceCreated`, ACE opportunities created
//                 (only while the Partner Central connection answers)
//   pc-export     day × ACE opportunity: `attributedRevenue` (AWS Revenue
//                 Measurement), `marketplaceRevenue`, `fundingUsed`, with the
//                 opportunity's `aceId`, `stage` and `currency`, read from the
//                 newest Partner Central S3 data export (pc-export.js). The
//                 export is a snapshot, so each import replaces every pc-export
//                 row; an export whose files are unchanged is not re-read. Until
//                 consoleConfig/funnelIngest.pcExportBucket is set the source is
//                 "not set up yet" (notSetUp: true), which is not a failure
//   ai-agents     day × operator × agent × purpose × pageGroup × industry × verified:
//                 `hits`, AI agent and crawler requests counted on the website's
//                 server. Not read here: personalisationhub.com pushes each day to
//                 agentTrafficIngest (agent-traffic-ingest.js), which replaces that
//                 day's rows and owns sources["ai-agents"]; this job never rewrites it
//
// Days: GA4 reports dates in the property's time zone; the console's own
// records (leads, ACE) are bucketed in the same zone (`timeZone`, default
// Australia/Sydney, the team's local zone). Never UTC.
//
// Each run replaces a source's rows for the days it covers, so a re-run never
// double counts. A source that fails keeps its earlier rows and is recorded as
// failed in consoleConfig/funnelIngest (`sources.<name>.ok == false` with the
// error and when it last succeeded), which both pages read to show when the
// data was last updated and flag the failure instead of silently showing 0.
//
// Credentials: none in the repo. GA4 (and Google Ads through GA4's link) is
// read with the Cloud Function's own service account (Application Default
// Credentials, scope analytics.readonly); that account needs Viewer on the GA4
// property. consoleConfig/funnelIngest may override `ga4PropertyId` and
// `timeZone` (server-written; firestore.rules lets clients read it only).
// Every run records `ga4Access` there: the service account it actually ran as
// (read at run time, never inferred), the property id and project, and, when
// GA4 refused, why ("no-access": the account is not a user of the property;
// "api-disabled": the Google Analytics Data API is off for the project), so the
// Conversion Funnel page can say who needs which access. While GA4 refuses on
// access, a due run comes every hour (ACCESS_RETRY_MS) instead of every 6, so
// the data arrives within the hour of the access being granted.
//
// Runs: POST /funnelIngest with X-Board-Key ({mode: "daily" | "backfill",
// days?}), and once a run is due from the hourly aceToGa4 call (index.js), so
// no new schedule or workflow is needed: the first due run backfills 90 days,
// later ones refresh the last 3 days (GA4 keeps settling for ~48 hours).
// A due run has a budget (DUE_BUDGET_MS, so the hourly request stays inside
// ace-ga4.yml's 320 s curl limit): sources it has no time for are recorded in
// `deferred` and run first on the next hourly call. The backfill counts as done
// (`backfilledAt`) only once every GA4 source has succeeded in it.

const crypto = require("crypto");
const pcExport = require("./pc-export");
const { AI_CHANNEL, isAiSource } = require("./ai-sources");

// The board key check (the same as lead-ingest.js keyMatches, kept here so this
// module needs no Firebase SDK and test/funnel-ingest.test.js can load it bare).
const keyMatches = (given, want) => {
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(String(want || "")).digest();
  return Boolean(want) && want !== "unset" && crypto.timingSafeEqual(a, b);
};

const DEFAULT_PROPERTY_ID = "473743482"; // personalisationhub.com (docs/ga4-industry-attribution.md)
const DEFAULT_TIME_ZONE = "Australia/Sydney";
const CONFIG_DOC = ["consoleConfig", "funnelIngest"];
const COLLECTION = "funnelDaily";
const BACKFILL_DAYS = 90;
const DAILY_DAYS = 3;
const DUE_AFTER_MS = 6 * 3600e3;
const DUE_BUDGET_MS = 150e3;
// While GA4 refuses on access: retry on every hourly call (a little under an hour, for the call's jitter).
const ACCESS_RETRY_MS = 50 * 60e3;
// The GA4 Data API sources (Google Ads included: it is read through GA4), with their report.
const GA4_SOURCES = [["ga4-total", "total"], ["ga4-site", "site"], ["ga4-industry", "industry"], ["ga4-industry-total", "industryTotal"], ["ga4-industry-users", "industryUsers"], ["ga4-industry-interest", "industryInterest"], ["ga4-events", "events"], ["google-ads", "ads"], ["ga4-industry-interest-channel", "industryInterestChannel"], ["ga4-events-channel", "eventsChannel"]];
// The reports read with the user-scoped industry_interest dimension (not registered: recorded, not a failure).
const INTEREST_KEYS = ["industryInterest", "industryInterestChannel"];
// The reports carrying the `industry` event parameter (read without it when it is not registered).
const EVENT_KEYS = ["events", "engaged", "tools", "eventsChannel", "engagedChannel", "toolsChannel"];
const SOURCES = [...GA4_SOURCES.map(([src]) => src), "leads", "ace", "pc-export"];
const SOURCE_LABELS = { "ga4-total": "GA4", "ga4-site": "GA4", "ga4-industry": "GA4", "ga4-industry-total": "GA4", "ga4-industry-users": "GA4", "ga4-industry-interest": "GA4", "ga4-industry-interest-channel": "GA4", "ga4-events": "GA4", "ga4-events-channel": "GA4", "google-ads": "Google Ads", leads: "Leads", ace: "ACE", "pc-export": "Partner Central export", "ai-agents": "AI agents (website)" };

// GA4 event name → funnelDaily field. Several names may feed one field.
const EVENT_FIELDS = {
  industry_page_engaged: "industryEngaged",
  product_tour_start: "walkthroughs",
  calculator_use: "calculatorUses",
  ph_ind_calculator: "calculatorUses",
  benefits_calculator: "calculatorUses",
  demo_request: "demoRequests",
  file_download: "downloads",
  lead_created: "leadForms",
};
const EVENT_METRICS = ["industryEngaged", "walkthroughs", "calculatorUses", "demoRequests", "downloads", "leadForms"];
// The GA4 events behind the funnel's people steps. "Tried a tool" is product tour
// starts, calculator uses and model downloads; "Engaged visitors" is an engaged
// industry page view or any of those, so Tried a tool is a subset of it by construction.
const TOOL_EVENTS = ["product_tour_start", "calculator_use", "ph_ind_calculator", "benefits_calculator", "file_download"];
const STEP_EVENTS = { engaged: ["industry_page_engaged", ...TOOL_EVENTS], tools: TOOL_EVENTS };
const STEP_FIELDS = { engaged: "engagedUsers", tools: "toolUsers" };

// ── Pure helpers ──────────────────────────────────────────────────────────
const s = (v) => String(v == null ? "" : v).trim();
const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };

/** GA4's "(not set)" and friends → "". */
function clean(v) {
  const t = s(v);
  return /^\((not set|other|none|direct)\)$/i.test(t) || /^none$/i.test(t) ? "" : t;
}

/** GA4 "20261118" → "2026-11-18". */
function gaDate(v) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s(v));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : (/^\d{4}-\d{2}-\d{2}$/.test(s(v)) ? s(v) : "");
}

/** An instant → its calendar day ("YYYY-MM-DD") in `timeZone`. */
function dayIn(ms, timeZone) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Calendar-day arithmetic on "YYYY-MM-DD" (no time zone involved). */
function addDays(day, k) {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + k));
  return t.toISOString().slice(0, 10);
}

/** The days a run covers, oldest first, ending today in `timeZone`. */
function dayWindow(nowMs, timeZone, days) {
  const today = dayIn(nowMs, timeZone);
  return { from: addDays(today, -(days - 1)), to: today };
}

/** personalisationhub.com's /industries/<slug>/ pages → the name the funnel shows. The same
 * entries as public/js/funnel-core.js INDUSTRY_NAMES (test/funnel.test.mjs checks they match). */
const INDUSTRY_NAMES = {
  banking: "Banking", convenience: "Convenience", fashion: "Fashion", grocery: "Grocery", hospitality: "Hospitality",
  pharmacy: "Pharmacy", qsr: "QSR", "retail-media": "Retail media", telco: "Telco",
};
/** "qsr" → "QSR"; a slug not in the map reads as its words, capitalised. */
function industryName(slug) {
  const k = s(slug).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!k) return "";
  return INDUSTRY_NAMES[k] || k.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

/** "/industries/qsr/" → "QSR"; "/industries/quick-service-restaurants/" → "Quick Service Restaurants"; "" off an industry page. */
function industryOfPath(path) {
  const m = /^\/industries\/([a-z0-9-]+)\/?/i.exec(s(path).split("?")[0]);
  return m ? industryName(m[1]) : "";
}

/** A GA4 `industry` parameter value (a slug, or "none") → a display name. */
function industryOfParam(v) {
  const t = clean(v);
  return t ? industryName(t) : "";
}

/** GA4's session default channel group → the funnel page's channels. */
function channelOfGroup(group) {
  const g = clean(group).toLowerCase();
  if (!g) return "";
  if (/^paid|cross-network|display/.test(g)) return "Google Ads";
  if (/^organic/.test(g)) return "Organic";
  if (g === "direct") return "Direct";
  if (/referral|affiliates/.test(g)) return "Referral";
  return clean(group);
}

/** A GA4 session → its channel: AI assistants when its source (the utm_source, else the
 * referring host) is on the ai-sources.js list, whatever its medium or channel group says;
 * otherwise its default channel group (channelOfGroup). */
function channelOfSession(r) {
  const x = r || {};
  return isAiSource(x.sessionSource) ? AI_CHANNEL : channelOfGroup(x.sessionDefaultChannelGroup);
}

/** Leads' free-text source → a channel (same rules as public/js/funnel-core.js channelOf).
 * A source naming an AI assistant's host (a stored leadSource or first referrer) is AI assistants. */
function channelOfLeadSource(source) {
  const t = s(source).toLowerCase();
  if (!t) return "";
  if (isAiSource(t)) return AI_CHANNEL;
  if (/marketplace|aws/.test(t)) return "AWS Marketplace";
  if (/google|paid|ad(s|words)?\b/.test(t)) return "Google Ads";
  if (/organic|seo|search/.test(t)) return "Organic";
  if (/referr|partner/.test(t)) return "Referral";
  if (/direct|manual|website|form/.test(t)) return "Direct";
  return "";
}

/** A lead → its channel: AI assistants when its first referrer or a stored GA4 leadSource is an
 * AI assistant's host, else its source text (channelOfLeadSource). Same rule as funnel-core.js leadChannel. */
function leadChannel(l) {
  const x = l || {};
  const seen = [x.firstReferrer, x.referrer, ...(Array.isArray(x.gaClientIds) ? x.gaClientIds.map((g) => g && g.leadSource) : [])];
  return seen.some((v) => isAiSource(v)) ? AI_CHANNEL : channelOfLeadSource(x.source);
}

/** A short, stable id fragment for a row's dimensions (FNV-1a, hex). */
function dimHash(parts) {
  let h = 0x811c9dc5;
  for (const ch of parts.join("\u0001")) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

const DIMS = ["channel", "campaign", "adGroup", "creative", "industry", "country", "content", "company"];
/** A complete funnelDaily row (every dimension present, "" when unknown) plus its document id. */
function makeRow(source, date, dims, metrics) {
  const row = { date, source };
  for (const k of DIMS) row[k] = s(dims[k]);
  for (const [k, v] of Object.entries(metrics)) row[k] = n(v);
  const id = `${date}_${source}_${dimHash(DIMS.map((k) => row[k].toLowerCase()))}`;
  return { id, row };
}

/** Adds metric values into a keyed map of rows (several GA4 rows can fold into one). */
function accumulate(map, source, date, dims, metrics) {
  const { id, row } = makeRow(source, date, dims, metrics);
  const have = map.get(id);
  if (!have) { map.set(id, row); return; }
  for (const [k, v] of Object.entries(metrics)) have[k] = n(have[k]) + n(v);
}

// GA4 Data API runReport rows → { dimensionName: value, metricName: number }.
function reportRows(report) {
  const dims = (report.dimensionHeaders || []).map((h) => h.name);
  const mets = (report.metricHeaders || []).map((h) => h.name);
  return (report.rows || []).map((r) => {
    const o = {};
    dims.forEach((d, i) => { o[d] = ((r.dimensionValues || [])[i] || {}).value; });
    mets.forEach((m, i) => { o[m] = Number(((r.metricValues || [])[i] || {}).value) || 0; });
    return o;
  });
}

/** GA4 reports → funnelDaily rows, by source. Pure. */
function ga4Rows({
  total = [], site = [], industry = [], industryTotal = [], industryUsers = [], industryInterest = [], events = [], engaged = null, tools = null, ads = [],
  industryInterestChannel = [], eventsChannel = [], engagedChannel = null, toolsChannel = null,
}) {
  const out = { "ga4-total": new Map(), "ga4-site": new Map(), "ga4-industry": new Map(), "ga4-industry-total": new Map(), "ga4-industry-users": new Map(), "ga4-industry-interest": new Map(), "ga4-events": new Map(), "google-ads": new Map(), "ga4-industry-interest-channel": new Map(), "ga4-events-channel": new Map() };
  for (const r of total) { const d = gaDate(r.date); if (d) accumulate(out["ga4-total"], "ga4-total", d, {}, { users: r.totalUsers }); }
  for (const r of site) {
    const d = gaDate(r.date); if (!d) continue;
    accumulate(out["ga4-site"], "ga4-site", d, { country: clean(r.country), channel: channelOfSession(r), campaign: clean(r.sessionCampaignName) },
      { visits: r.sessions, users: r.totalUsers });
  }
  for (const r of industry) {
    const d = gaDate(r.date); const ind = industryOfPath(r.pagePath);
    if (!d || !ind) continue;
    accumulate(out["ga4-industry"], "ga4-industry", d, { industry: ind, country: clean(r.country), content: "Industry page" }, { pageViews: r.screenPageViews, users: r.totalUsers });
  }
  // De-duplicated by GA4 over every /industries/* page: the "Industry page" funnel step.
  for (const r of industryTotal) { const d = gaDate(r.date); if (d) accumulate(out["ga4-industry-total"], "ga4-industry-total", d, { content: "Industry page" }, { users: r.totalUsers }); }
  for (const r of industryUsers) {
    const d = gaDate(r.date); const ind = industryOfPath(r.pagePath);
    if (!d || !ind) continue;
    accumulate(out["ga4-industry-users"], "ga4-industry-users", d, { industry: ind, content: "Industry page" }, { users: r.totalUsers });
  }
  // Every visitor under the one industry GA4 holds for them (the last industry page viewed); "(not set)" -> "".
  for (const r of industryInterest) {
    const d = gaDate(r.date); if (!d) continue;
    accumulate(out["ga4-industry-interest"], "ga4-industry-interest", d, { industry: industryOfParam(r[INTEREST_DIM]), country: clean(r.country) }, { users: r.totalUsers, visits: r.sessions });
  }
  // The same, split by the session's channel (read only under the page's Channel filter).
  for (const r of industryInterestChannel) {
    const d = gaDate(r.date); if (!d) continue;
    accumulate(out["ga4-industry-interest-channel"], "ga4-industry-interest-channel", d, { industry: industryOfParam(r[INTEREST_DIM]), country: clean(r.country), channel: channelOfSession(r) }, { users: r.totalUsers, visits: r.sessions });
  }
  // Event counts and the people per step (users over the step's events), on the same day × country × industry
  // rows; the -channel source adds the session's channel to those dimensions.
  const eventRows = (map, source, evs, steps, withChannel) => {
    const dims = (r) => ({ country: clean(r.country), industry: industryOfParam(r["customEvent:industry"]), ...(withChannel ? { channel: channelOfSession(r) } : {}) });
    for (const r of evs) {
      const d = gaDate(r.date); const field = EVENT_FIELDS[s(r.eventName)];
      if (!d || !field) continue;
      accumulate(map, source, d, dims(r), { [field]: r.eventCount });
    }
    for (const [step, list] of steps) {
      for (const r of list) {
        const d = gaDate(r.date); if (!d) continue;
        accumulate(map, source, d, dims(r), { [STEP_FIELDS[step]]: r.totalUsers });
      }
    }
    // Every event row carries all five event metrics so a reader can sum any of them.
    for (const row of map.values()) for (const k of EVENT_METRICS) row[k] = n(row[k]);
    // Once the step reports were read, every event row carries their people counts (0 where none).
    for (const row of map.values()) for (const [step] of steps) row[STEP_FIELDS[step]] = n(row[STEP_FIELDS[step]]);
  };
  const stepsOf = (e, t) => Object.entries({ engaged: e, tools: t }).filter(([, list]) => Array.isArray(list));
  eventRows(out["ga4-events"], "ga4-events", events, stepsOf(engaged, tools), false);
  eventRows(out["ga4-events-channel"], "ga4-events-channel", eventsChannel, stepsOf(engagedChannel, toolsChannel), true);
  for (const r of ads) {
    const d = gaDate(r.date); if (!d) continue;
    accumulate(out["google-ads"], "google-ads", d, { channel: "Google Ads", campaign: clean(r.sessionGoogleAdsCampaignName), adGroup: clean(r.sessionGoogleAdsAdGroupName) },
      { impressions: r.advertiserAdImpressions, clicks: r.advertiserAdClicks });
  }
  return Object.fromEntries(Object.entries(out).map(([k, m]) => [k, [...m.entries()].map(([id, row]) => ({ id, row }))]));
}

/** GA4 refused the industry_interest dimension because it is not a registered custom dimension. Pure. */
function notRegisteredError(err) {
  return Number(err && err.status) === 400 && /customUser:industry_interest/.test(String((err && err.message) || ""));
}

/** Why GA4 refused, from its error: "no-access", "api-disabled", or "" for anything else. Pure. */
function ga4AccessProblem(err) {
  const msg = String((err && err.message) || err || "");
  const status = Number(err && err.status) || Number((/GA4 answered (\d{3})/.exec(msg) || [])[1]) || 0;
  if (status !== 403) return "";
  if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured|API has not been enabled/i.test(msg)) return "api-disabled";
  if (/sufficient permissions|permission|PERMISSION_DENIED/i.test(msg)) return "no-access";
  return "";
}

const toMs = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "object" && typeof v._seconds === "number") return v._seconds * 1000;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : 0;
};

/** Is this a real lead (never a test lead, never an archived one)? */
const realLead = (l) => !!l && l.test !== true && !l.archivedAt;

/** Console leads → `leads` rows per day in `timeZone`, inside [from, to]. Pure. */
function leadRows(leads, { timeZone, from, to }) {
  const map = new Map();
  for (const l of leads || []) {
    if (!realLead(l)) continue;
    const d = dayIn(toMs(l.createdAt), timeZone);
    if (!d || d < from || d > to) continue;
    const c = l.company || {};
    accumulate(map, "leads", d, {
      industry: s(c.industry || l.sourceIndustry),
      country: s((Array.isArray(c.countries) && c.countries[0]) || l.country || ""),
      channel: leadChannel(l),
      content: s(l.sourceLabel || l.sourcePage),
    }, { leads: 1 });
  }
  return [...map.entries()].map(([id, row]) => ({ id, row }));
}

/** ACE opportunities → `aceCreated` rows per day in `timeZone`, inside [from, to]. Pure. */
function aceRows(opps, { timeZone, from, to }) {
  const map = new Map();
  for (const o of opps || []) {
    const d = dayIn(toMs(o.createdDate), timeZone);
    if (!d || d < from || d > to) continue;
    accumulate(map, "ace", d, { industry: s(o.industry) }, { aceCreated: 1 });
  }
  return [...map.entries()].map(([id, row]) => ({ id, row }));
}

// ── GA4 Data API ──────────────────────────────────────────────────────────
// The user-scoped custom dimension the PH GA4 snippet sets on industry pages (docs/ga4-industry-attribution.md).
const INTEREST_DIM = "customUser:industry_interest";
// What a session's channel is read from (channelOfSession): its default channel group, source and medium.
const SESSION_SOURCE_DIMS = ["sessionSource", "sessionMedium"];
const CHANNEL_DIMS = ["sessionDefaultChannelGroup", ...SESSION_SOURCE_DIMS];
const INDUSTRY_PAGES = { filter: { fieldName: "pagePath", stringFilter: { matchType: "BEGINS_WITH", value: "/industries/" } } };
const GA4_REPORTS = {
  total: { dimensions: ["date"], metrics: ["totalUsers"] },
  // The session's source and medium too: a source on the ai-sources.js list is the AI assistants channel.
  site: { dimensions: ["date", "country", "sessionDefaultChannelGroup", "sessionCampaignName", ...SESSION_SOURCE_DIMS], metrics: ["sessions", "totalUsers"] },
  industry: {
    dimensions: ["date", "pagePath", "country"], metrics: ["screenPageViews", "totalUsers"],
    dimensionFilter: INDUSTRY_PAGES,
  },
  // No page dimension, so GA4 counts each person once over every industry page.
  industryTotal: { dimensions: ["date"], metrics: ["totalUsers"], dimensionFilter: INDUSTRY_PAGES },
  // No country, so a person in two countries is not counted twice for an industry.
  industryUsers: { dimensions: ["date", "pagePath"], metrics: ["totalUsers"], dimensionFilter: INDUSTRY_PAGES },
  // The whole site (no filter), one industry per person: the By industry overview's visitors.
  industryInterest: { dimensions: ["date", INTEREST_DIM, "country"], metrics: ["totalUsers", "sessions"] },
  events: {
    dimensions: ["date", "eventName", "country", "customEvent:industry"], metrics: ["eventCount"],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: Object.keys(EVENT_FIELDS) } } },
  },
  // No eventName dimension: GA4 counts each person once over the step's events.
  engaged: {
    dimensions: ["date", "country", "customEvent:industry"], metrics: ["totalUsers"],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: STEP_EVENTS.engaged } } },
  },
  tools: {
    dimensions: ["date", "country", "customEvent:industry"], metrics: ["totalUsers"],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: STEP_EVENTS.tools } } },
  },
  ads: { dimensions: ["date", "sessionGoogleAdsCampaignName", "sessionGoogleAdsAdGroupName"], metrics: ["advertiserAdImpressions", "advertiserAdClicks"] },
};
// The channel-split copies (ticket SBi128WQUaJjtgIUx5Ku): the same reports with the session's channel group,
// source and medium, for the -channel sources the page reads under its Channel filter.
for (const k of ["industryInterest", "events", "engaged", "tools"]) {
  GA4_REPORTS[`${k}Channel`] = { ...GA4_REPORTS[k], dimensions: [...GA4_REPORTS[k].dimensions, ...CHANNEL_DIMS] };
}

function createGa4Client({ propertyId, accessToken, fetch: fetchImpl = globalThis.fetch }) {
  async function runReport(spec, { from, to }) {
    const rows = [];
    let offset = 0;
    let headers = null;
    for (let page = 0; page < 20; page++) {
      const body = {
        dateRanges: [{ startDate: from, endDate: to }],
        dimensions: spec.dimensions.map((name) => ({ name })),
        metrics: spec.metrics.map((name) => ({ name })),
        limit: 100000, offset, keepEmptyRows: false,
        ...(spec.dimensionFilter ? { dimensionFilter: spec.dimensionFilter } : {}),
      };
      const token = await accessToken();
      const res = await fetchImpl(`https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const text = await res.text();
      let json = {};
      try { json = JSON.parse(text || "{}"); } catch { json = {}; }
      if (!res.ok) {
        const msg = (json.error && json.error.message) || text || `HTTP ${res.status}`;
        const err = new Error(`GA4 answered ${res.status}: ${String(msg).slice(0, 240)}`);
        err.status = res.status;
        throw err;
      }
      headers = headers || { dimensionHeaders: json.dimensionHeaders, metricHeaders: json.metricHeaders };
      rows.push(...(json.rows || []));
      offset += (json.rows || []).length;
      if (!json.rows || !json.rows.length || offset >= Number(json.rowCount || 0)) break;
    }
    return reportRows({ ...(headers || {}), rows });
  }
  return { runReport };
}

// ── The job ───────────────────────────────────────────────────────────────
function createFunnelIngestJob({
  db, ga4AccessToken, serviceAccountEmail = async () => "", gcpProject = "", partnerCentral = null, pcExportS3 = null, boardKey = () => "",
  fetch: fetchImpl = globalThis.fetch, logger = console, now = () => new Date(), serverTimestamp = () => now(),
}) {
  const configRef = () => db.collection(CONFIG_DOC[0]).doc(CONFIG_DOC[1]);

  async function readConfig() {
    const snap = await configRef().get();
    const d = (snap && snap.exists ? snap.data() : null) || {};
    return {
      raw: d,
      propertyId: s(d.ga4PropertyId) || DEFAULT_PROPERTY_ID,
      timeZone: (() => { const tz = s(d.timeZone) || DEFAULT_TIME_ZONE; try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz; } catch { return DEFAULT_TIME_ZONE; } })(),
    };
  }

  // Replace one source's rows for [from, to] with `rows`.
  async function replaceRows(source, { from, to }, rows) {
    const existing = await db.collection(COLLECTION).where("date", ">=", from).where("date", "<=", to).get();
    const keep = new Set(rows.map((r) => r.id));
    const ops = [];
    for (const d of existing.docs) if (d.data().source === source && !keep.has(d.id)) ops.push((b) => b.delete(d.ref));
    const at = serverTimestamp();
    for (const { id, row } of rows) ops.push((b) => b.set(db.collection(COLLECTION).doc(id), { ...row, ingestedAt: at }));
    for (let i = 0; i < ops.length; i += 450) {
      const batch = db.batch();
      ops.slice(i, i + 450).forEach((op) => op(batch));
      await batch.commit();
    }
    return { written: rows.length, removed: ops.length - rows.length };
  }

  // Replace every row of a snapshot source (no date window): the Partner Central export.
  async function replaceAllRows(source, rows) {
    const existing = await db.collection(COLLECTION).where("source", "==", source).get();
    const keep = new Set(rows.map((r) => r.id));
    const ops = [];
    for (const d of existing.docs) if (!keep.has(d.id)) ops.push((b) => b.delete(d.ref));
    const at = serverTimestamp();
    for (const { id, row } of rows) ops.push((b) => b.set(db.collection(COLLECTION).doc(id), { ...row, ingestedAt: at }));
    for (let i = 0; i < ops.length; i += 450) {
      const batch = db.batch();
      ops.slice(i, i + 450).forEach((op) => op(batch));
      await batch.commit();
    }
    return { written: rows.length, removed: ops.length - rows.length };
  }

  // only: run just these sources (a deferred remainder); deadlineMs: a source
  // not started by then is deferred to the next due run instead.
  async function run({ mode = "daily", days, only = null, deadlineMs = 0 } = {}) {
    const startedAt = now();
    const wanted = (src) => !only || only.includes(src);
    const deferred = [];
    const timeLeft = (src) => {
      if (!deadlineMs || now().getTime() < deadlineMs) return true;
      deferred.push(src);
      return false;
    };
    const cfg = await readConfig();
    const span = Math.max(1, Math.min(BACKFILL_DAYS, Number(days) || (mode === "backfill" ? BACKFILL_DAYS : DAILY_DAYS)));
    const window = dayWindow(startedAt.getTime(), cfg.timeZone, span);
    const prevSources = (cfg.raw && cfg.raw.sources) || {};
    const sources = {};
    const record = (name, ok, extra) => {
      const prev = prevSources[name] || {};
      sources[name] = ok
        ? { ok: true, at: startedAt.toISOString(), lastSuccessAt: startedAt.toISOString(), error: "", ...extra }
        : { ok: false, at: startedAt.toISOString(), lastSuccessAt: prev.lastSuccessAt || null, error: String(extra.error || "failed").slice(0, 300) };
    };

    // GA4 (one report per source, three for ga4-events) and Google Ads (through GA4's link) — each report on its own.
    let token = null;
    const accessProblems = [];
    let ga4Succeeded = false;
    const ga4 = createGa4Client({ propertyId: cfg.propertyId, fetch: fetchImpl, accessToken: async () => { if (!token) token = await ga4AccessToken(); return token; } });
    for (const [source, key] of GA4_SOURCES) {
      if (!wanted(source) || !timeLeft(source)) continue;
      try {
        const read = async (k) => {
          try { return await ga4.runReport(GA4_REPORTS[k], window); }
          catch (err) {
            // The `industry` event parameter is a registered custom dimension; without it, read events with no industry.
            if (!EVENT_KEYS.includes(k) || err.status !== 400 || !/customEvent:industry/.test(err.message)) throw err;
            return ga4.runReport({ ...GA4_REPORTS[k], dimensions: GA4_REPORTS[k].dimensions.filter((d) => d !== "customEvent:industry") }, window);
          }
        };
        // ga4-events also carries the people behind the Engaged and Tried a tool steps (two more reports).
        let reports;
        try {
          reports = { [key]: await read(key) };
        } catch (err) {
          // industry_interest not registered as a custom dimension: recorded, not a failure, and no rows written.
          if (!INTEREST_KEYS.includes(key) || !notRegisteredError(err)) throw err;
          record(source, true, { rows: 0, notRegistered: true });
          ga4Succeeded = true;
          continue;
        }
        if (key === "events") { reports.engaged = await read("engaged"); reports.tools = await read("tools"); }
        if (key === "eventsChannel") { reports.engagedChannel = await read("engagedChannel"); reports.toolsChannel = await read("toolsChannel"); }
        const rows = ga4Rows(reports)[source];
        const res = await replaceRows(source, window, rows);
        record(source, true, { rows: res.written, ...(INTEREST_KEYS.includes(key) ? { notRegistered: false } : {}) });
        ga4Succeeded = true;
      } catch (err) {
        record(source, false, { error: (err && err.message) || err });
        const problem = ga4AccessProblem(err);
        if (problem) accessProblems.push(problem);
        logger.error("funnelIngest: source failed", { source, error: String((err && err.message) || err).slice(0, 300) });
      }
    }

    // Who GA4 was read as, and whether it let us in: what the page shows when it refuses.
    let ga4Access = null;
    if (accessProblems.length || ga4Succeeded) {
      let account = "";
      try { account = s(await serviceAccountEmail()); } catch { account = ""; }
      const problem = accessProblems.includes("api-disabled") ? "api-disabled" : (accessProblems[0] || "");
      ga4Access = { ok: !problem, problem, serviceAccount: account, propertyId: cfg.propertyId, project: s(gcpProject), at: startedAt.toISOString() };
    }

    // Read once per run, shared by the leads, ACE and export sources.
    let leadsCache = null, aceCache = null;
    const allLeads = async () => leadsCache || (leadsCache = (await db.collection("leads").get()).docs.map((d) => ({ id: d.id, ...d.data() })));
    const aceList = async () => aceCache || (aceCache = await partnerCentral.aceOpportunities({ by: "funnelIngest" }));

    // Console leads (test and archived leads never counted).
    if (wanted("leads") && timeLeft("leads")) try {
      const leads = await allLeads();
      const res = await replaceRows("leads", window, leadRows(leads, { timeZone: cfg.timeZone, ...window }));
      record("leads", true, { rows: res.written });
    } catch (err) { record("leads", false, { error: (err && err.message) || err }); }

    // ACE opportunities, where the Partner Central connection answers.
    if (partnerCentral && typeof partnerCentral.aceOpportunities === "function" && wanted("ace") && timeLeft("ace")) {
      try {
        const ace = await aceList();
        const res = await replaceRows("ace", window, aceRows(ace.opportunities, { timeZone: cfg.timeZone, ...window }));
        record("ace", true, { rows: res.written, catalog: s(ace.catalog) });
      } catch (err) { record("ace", false, { error: (err && err.message) || err }); }
    }

    // The Partner Central S3 data export (revenue, funding), once it is set up.
    if (wanted("pc-export") && timeLeft("pc-export")) {
      const xcfg = pcExport.exportConfig(cfg.raw);
      const prev = prevSources["pc-export"] || {};
      if (!xcfg || !pcExportS3) {
        sources["pc-export"] = { ok: true, notSetUp: true, at: startedAt.toISOString(), lastSuccessAt: prev.lastSuccessAt || null, error: "" };
      } else try {
        const got = await pcExport.readLatestExport(pcExportS3, xcfg, { lastSignature: s(prev.signature) });
        if (got.skipped) {
          record("pc-export", true, { unchanged: true, signature: got.signature, files: got.files, rows: Number(prev.rows) || 0, recordsRead: Number(prev.recordsRead) || 0, joined: Number(prev.joined) || 0, unknownHeaders: prev.unknownHeaders || [], exportedAt: prev.exportedAt || "" });
        } else {
          let opportunities = [];
          if (partnerCentral && typeof partnerCentral.aceOpportunities === "function") { try { opportunities = (await aceList()).opportunities || []; } catch { opportunities = []; } }
          const prospects = (await db.collection("prospects").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
          const { rows, joined } = pcExport.exportRows(got.entries, { opportunities, leads: await allLeads(), prospects });
          const res = await replaceAllRows("pc-export", rows);
          record("pc-export", true, { rows: res.written, recordsRead: got.records.length, opportunities: got.opportunities.length, joined, unknownHeaders: got.unknownHeaders, files: got.files.slice(0, 25), exportedAt: s(got.exportedAt), signature: got.signature });
        }
      } catch (err) {
        record("pc-export", false, { error: (err && err.message) || err });
        logger.error("funnelIngest: source failed", { source: "pc-export", error: String((err && err.message) || err).slice(0, 300) });
      }
    }

    const failed = Object.entries(sources).filter(([, v]) => !v.ok).map(([k]) => k);
    // A backfill may span several due runs (deferred sources): it is done once
    // every GA4 source has succeeded in it. A fresh backfill (not a deferred
    // remainder) starts the tally again.
    const ga4Names = GA4_SOURCES.map(([src]) => src);
    const prevDone = mode === "backfill" && only && Array.isArray(cfg.raw.backfillDone) ? cfg.raw.backfillDone : [];
    const backfillDone = mode === "backfill"
      ? [...new Set([...prevDone, ...Object.entries(sources).filter(([k, v]) => v.ok && ga4Names.includes(k)).map(([k]) => k)])]
      : (Array.isArray(cfg.raw.backfillDone) ? cfg.raw.backfillDone : []);
    const backfilled = mode === "backfill" && ga4Names.every((k) => backfillDone.includes(k));
    const status = {
      lastRunAt: startedAt.toISOString(),
      lastMode: mode,
      lastWindow: window,
      timeZone: cfg.timeZone,
      ok: failed.length === 0,
      failed,
      // "ai-agents" is written by agent-traffic-ingest.js alone: never rewritten here (merge leaves it as it is).
      sources: Object.fromEntries(Object.entries({ ...prevSources, ...sources }).filter(([k]) => k !== "ai-agents")),
      ...(failed.length === 0 ? { lastSuccessAt: startedAt.toISOString() } : {}),
      deferred,
      deferredMode: deferred.length ? mode : "",
      backfillDone,
      ...(ga4Access ? { ga4Access } : {}),
      ...(backfilled ? { backfilledAt: startedAt.toISOString() } : {}),
    };
    await configRef().set(status, { merge: true });
    logger.info("funnelIngest run", { mode, window, failed, deferred });
    return { mode, window, failed, deferred, sources };
  }

  // Due: sources deferred by the last run (out of time) → those, straight away;
  // never backfilled → a 90-day backfill; else a daily refresh when the last
  // attempt is 6 hours old or more (50 minutes while GA4 refuses on access, so
  // the data follows within the hour of the access being granted). budgetMs
  // bounds the run (0: no bound).
  async function runIfDue({ budgetMs = DUE_BUDGET_MS } = {}) {
    const cfg = await readConfig();
    const d = cfg.raw || {};
    const deadlineMs = budgetMs > 0 ? now().getTime() + budgetMs : 0;
    const dueAfter = d.ga4Access && d.ga4Access.ok === false ? ACCESS_RETRY_MS : DUE_AFTER_MS;
    const pending = Array.isArray(d.deferred) ? d.deferred.filter((x) => SOURCES.includes(x)) : [];
    if (pending.length) return run({ mode: d.deferredMode === "backfill" ? "backfill" : "daily", only: pending, deadlineMs });
    if (!d.backfilledAt) {
      const last = Date.parse(d.lastRunAt || "");
      if (Number.isFinite(last) && now().getTime() - last < dueAfter) return { skipped: "not due" };
      return run({ mode: "backfill", deadlineMs });
    }
    const last = Date.parse(d.lastRunAt || "");
    if (Number.isFinite(last) && now().getTime() - last < dueAfter) return { skipped: "not due" };
    return run({ mode: "daily", deadlineMs });
  }

  // POST /  header X-Board-Key  body {mode?: "daily" | "backfill" | "due", days?}
  async function handle(req, res) {
    const send = (code, body) => res.status(code).set("Cache-Control", "no-store").json(body);
    if (req.method !== "POST") { res.set("Allow", "POST"); return send(405, { error: "POST only" }); }
    if (!keyMatches(req.get("x-board-key"), boardKey())) return send(401, { error: "invalid key" });
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const mode = ["daily", "backfill", "due"].includes(body.mode) ? body.mode : "daily";
    try {
      const out = mode === "due" ? await runIfDue() : await run({ mode, days: body.days });
      return send(200, { ok: true, ...out });
    } catch (err) {
      logger.error("funnelIngest failed", { error: String((err && err.message) || err) });
      return send(500, { error: String((err && err.message) || err).slice(0, 300) });
    }
  }

  return { run, runIfDue, handle, readConfig };
}

module.exports = {
  createFunnelIngestJob, createGa4Client, ga4AccessProblem, notRegisteredError, ga4Rows, leadRows, aceRows, reportRows, makeRow,
  INDUSTRY_NAMES, industryName, industryOfPath, industryOfParam, channelOfGroup, channelOfSession, channelOfLeadSource, leadChannel, AI_CHANNEL, gaDate, dayIn, addDays, dayWindow, clean,
  GA4_REPORTS, GA4_SOURCES, INTEREST_DIM, EVENT_FIELDS, EVENT_METRICS, STEP_EVENTS, STEP_FIELDS, SOURCES, SOURCE_LABELS, DEFAULT_PROPERTY_ID, DEFAULT_TIME_ZONE, BACKFILL_DAYS, DAILY_DAYS, DUE_AFTER_MS, DUE_BUDGET_MS, ACCESS_RETRY_MS,
};
