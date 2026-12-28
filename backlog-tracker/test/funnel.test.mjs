import assert from "node:assert";
import { STAGES, buildFunnel, buildPaid, PAID, previousRange, addDays, daysBetween, joinOpportunities, joinLeads, dayOfInstant, normaliseWebRow, channelOf, fmtPct, fmtChange, EMPTY_FILTER, filterOptions, ingestStatusView, ingestFailureText, fmtUpdated, fmtMoney, revenueOf, ga4AccessProblemOf, ga4AccessLinks, industryOfPath, industryName, INDUSTRY_NAMES, fmtCount } from "../public/js/funnel-core.js";
import { funnelKpi } from "../public/js/dashboard-core.js";
import { createRequire } from "node:module";

// MWRXUX47SRq2J69GoYnu: the B2B website funnel, each step a subset of the one above; ads in the Paid card.
assert.deepStrictEqual(STAGES.map((s) => s.key), ["visitors", "engaged", "tools", "leads", "aceCreated", "won", "revenue"], "six people steps, then Revenue");
assert.deepStrictEqual(STAGES.map((s) => s.label), ["Visitors", "Engaged visitors", "Tried a tool", "Leads", "ACE opportunities", "Won (launched)", "Revenue"]);
assert.strictEqual(STAGES[STAGES.length - 1].money, true, "Revenue is an amount");
assert.deepStrictEqual(PAID.map((m) => m.key), ["impressions", "clicks", "ctr", "paidVisitors"], "the Paid card");
assert.strictEqual(addDays("2026-03-01", -1), "2026-02-28");
assert.strictEqual(daysBetween("2026-11-01", "2026-11-30"), 30);
assert.deepStrictEqual(previousRange("2026-11-01", "2026-11-30"), { from: "2026-10-02", to: "2026-10-31" });
assert.strictEqual(previousRange("", ""), null);
assert.strictEqual(dayOfInstant("2026-11-05"), "2026-11-05");
assert.strictEqual(dayOfInstant("nonsense"), "");

// Rows as the ingest writes them (functions/funnel-ingest.js): each source carries only its own dimensions.
const row = (source, date, o) => normaliseWebRow(`${source}-${date}-${JSON.stringify(o)}`, { date, source, ...o });
const at = (d) => Date.parse(`${d}T12:00:00`);
const noon = (d) => `${d}T12:00:00`;
const lead = (id, d, o = {}) => ({ id, company: { name: `Co ${id}`, industry: "Telco", countries: ["UK"] }, source: "Website form", sourceLabel: "", sourcePage: "/industries/telco/", prospectId: "", createdAtMs: at(d), ...o });
const opp = (id, d, stage) => ({ id, customer: `Co ${id}`, stage, createdDate: noon(d), industry: "Telco" });

// Unit 1: visitors 1,000, engaged 300, tool 120, leads 20, ACE 4, won 1 → 30%, 40%, 16.7%, 20%, 25%.
const D = "2026-11-02";
const pop = {
  web: [
    row("ga4-total", D, { users: 1000 }),
    row("ga4-events", D, { industry: "Telco", country: "UK", engagedUsers: 300, toolUsers: 120, industryEngaged: 410, walkthroughs: 90, calculatorUses: 60, downloads: 25, demoRequests: 9 }),
  ],
  leads: joinLeads([...Array.from({ length: 20 }, (_, i) => lead(`l${i}`, D)), lead("typed", D, { source: "Manual", sourcePage: "" })], []),
  ace: joinOpportunities([opp("a1", D, "Qualified"), opp("a2", D, "Launched"), opp("a3", D, "Closed Lost"), opp("a4", D, "Qualified")], [], []),
};
const F = { ...EMPTY_FILTER, from: "2026-11-01", to: "2026-11-30" };
let f = buildFunnel(F, pop);
let by = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.deepStrictEqual(f.stages.map((s) => s.count), [1000, 300, 120, 20, 4, 1, 0]);
assert.deepStrictEqual(f.stages.slice(1, 6).map((s) => Math.round(s.fromPrev * 10) / 10), [30, 40, 16.7, 20, 25], "each % of previous is a real conversion rate");
assert.strictEqual(by.visitors.fromPrev, null, "the top has no previous");
assert.strictEqual(by.leads.ofTop, 2, "Visitors → Leads");
assert.ok(f.stages.every((s) => !s.over), "nothing passes the step above");
// Tooltips: sessions under Visitors, GA4 event counts labelled as events, demo requests and other leads under Leads, the ACE split.
assert.match(by.engaged.notes.join(" "), /GA4 event counts, not people: 410 industry page engaged, 90 product tour starts, 60 calculator uses, 25 model downloads/);
assert.match(by.tools.notes.join(" "), /GA4 event counts, not people: 90 product tour starts, 60 calculator uses, 25 model downloads/);
assert.match(by.leads.notes.join(" "), /Demo requests: 9 \(GA4 event counts, not people\)/);
assert.match(by.leads.notes.join(" "), /1 other lead \(not from the website\) is not in the funnel/, "a typed-in lead never visited the site, so it is not a funnel lead");
assert.match(by.aceCreated.notes.join(" "), /Open 2 · won 1 · lost 1/);
assert.strictEqual(by.won.count, 1);

// Unit 2: a step that comes out larger than the one above (GA4 sampling) is capped at 100% and flagged.
const over = buildFunnel(F, { ...pop, web: [row("ga4-total", D, { users: 100 }), row("ga4-events", D, { engagedUsers: 120, toolUsers: 50 })] });
by = Object.fromEntries(over.stages.map((s) => [s.key, s]));
assert.strictEqual(by.engaged.fromPrev, 100, "capped at 100%");
assert.strictEqual(by.engaged.ofTop, 100);
assert.deepStrictEqual(by.engaged.over, { count: 120, base: 100 });
assert.match(by.engaged.notes.join(" "), /More than the step above \(120 against 100\).*shown as 100%/);
assert.strictEqual(by.tools.over, null);
for (const s of buildFunnel(F, pop).stages.filter((x) => !x.money)) assert.ok(s.fromPrev == null || s.fromPrev <= 100, "from one population no step exceeds the one above");

// GA4 rows from before the ingest counted people per step read "–", never a silent 0.
const old = buildFunnel(F, { web: [row("ga4-total", D, { users: 50 }), row("ga4-events", D, { walkthroughs: 3 })], leads: [], ace: [] });
by = Object.fromEntries(old.stages.map((s) => [s.key, s]));
assert.strictEqual(by.engaged.count, null);
assert.match(by.engaged.info, /Not imported yet/);
assert.strictEqual(by.tools.fromPrev, null);

// The Paid card and the filters, on rows from several sources.
const ads = (date, o) => row("google-ads", date, { channel: "Google Ads", campaign: "Spring", adGroup: "Menus", impressions: 1000, clicks: 100, ...o });
const site = (date, o) => row("ga4-site", date, { channel: "Google Ads", campaign: "Spring", country: "UK", visits: 80, users: 70, ...o });
const events = (date, o) => row("ga4-events", date, { industry: "QSR", country: "UK", engagedUsers: 30, toolUsers: 12, demoRequests: 10, downloads: 5, ...o });
const web = [
  ads("2026-11-02", {}), ads("2026-11-03", { campaign: "Autumn", adGroup: "Totems" }), ads("2026-10-20", {}),
  site("2026-11-02", {}), site("2026-11-03", { channel: "Organic", campaign: "", visits: 20, users: 18 }), site("2026-10-20", {}),
  events("2026-11-02", {}), events("2026-11-03", { industry: "Grocery", engagedUsers: 6, toolUsers: 2 }), events("2026-10-20", {}),
  row("ga4-total", "2026-11-02", { users: 60 }), row("ga4-total", "2026-11-03", { users: 25 }), row("ga4-total", "2026-10-20", { users: 50 }),
  row("ga4-industry-users", "2026-11-02", { industry: "QSR", content: "Industry page", users: 12 }),
  // A row with no source is not an ingest row: never counted.
  normaliseWebRow("legacy", { date: "2026-11-02", industry: "QSR", impressions: 9999, visits: 9999, users: 9999 }),
];
const prospects = [{ name: "Burger Co Ltd", industry: "QSR", country: "UK", hqCountry: "UK", campaigns: ["Spring"] }];
const leads = [{ company: { name: "Burger Co", industry: "QSR", countries: ["UK"] }, source: "Google Ads", sourceLabel: "Calculator", sourcePage: "" }];
const opps = [
  { id: "1", customer: "Burger Co", stage: "Qualified", createdDate: noon("2026-11-02") },
  { id: "2", customer: "Burger Co", stage: "Launched", createdDate: noon("2026-11-03") },
  { id: "3", customer: "Unknown Ltd", stage: "Closed Lost", createdDate: noon("2026-11-04"), industry: "Grocery" },
];
const ace = joinOpportunities(opps, leads, prospects);
assert.strictEqual(ace[0].industry, "QSR", "industry joins from the prospect");
assert.strictEqual(ace[0].channel, "Google Ads");
assert.deepStrictEqual(ace[0].campaigns, ["Spring"]);
const data = { web, ace, leads: [] };
const paid = (filter) => Object.fromEntries(buildPaid({ ...F, ...filter }, data).metrics.map((m) => [m.key, m]));
let p = paid({});
assert.strictEqual(p.impressions.value, 2000);
assert.strictEqual(p.clicks.value, 200);
assert.strictEqual(p.ctr.value, 10);
assert.strictEqual(p.paidVisitors.value, 70, "paid visitors: GA4 users on the Google Ads channel only");
f = buildFunnel(F, data);
by = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(by.visitors.count, 85, "Visitors: GA4's site total users, the sourceless row not counted");
assert.match(by.visitors.notes.join(" "), /Sessions: 100\./, "sessions in the Visitors tooltip");
assert.strictEqual(by.engaged.count, 36);
assert.strictEqual(by.tools.count, 14);
assert.strictEqual(by.aceCreated.count, 3);
assert.strictEqual(by.won.count, 1);
assert.strictEqual(by.won.fromPrev, (1 / 3) * 100);
// Compare: the Paid card's change, CTR in points.
const pc = Object.fromEntries(buildPaid({ ...F, compare: true }, data).metrics.map((m) => [m.key, m]));
assert.strictEqual(pc.impressions.prev, 1000);
assert.deepStrictEqual(pc.impressions.change, { count: 1000, countPct: 100 });
assert.strictEqual(pc.ctr.change.count, 0);
assert.strictEqual(pc.ctr.change.points, true);

// Industry = QSR: every funnel row recalculates; Google Ads and GA4's channel rows have no industry, so the Paid card reads "–".
f = buildFunnel({ ...F, industry: "QSR" }, data);
let st = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(st.visitors.count, 12, "industry narrows Visitors to that industry's visitors");
assert.match(st.visitors.info, /this industry's pages/i);
assert.strictEqual(st.engaged.count, 30, "and the GA4 people steps");
assert.strictEqual(st.tools.count, 12);
assert.strictEqual(st.aceCreated.count, 2, "and the opportunities");
p = paid({ industry: "QSR" });
assert.ok(["impressions", "clicks", "ctr", "paidVisitors"].every((k) => p[k].value === null), "Google Ads cannot be filtered by industry");
assert.match(p.impressions.info, /Google Ads has no industry.*can't be filtered by Industry/);
assert.match(p.paidVisitors.info, /GA4 has no industry/);
// Campaign and ad group still apply to the Paid card.
p = paid({ campaign: "Spring" });
assert.strictEqual(p.impressions.value, 1000);
assert.strictEqual(p.paidVisitors.value, 70);
p = paid({ adGroup: "Totems" });
assert.strictEqual(p.clicks.value, 100);
assert.strictEqual(p.paidVisitors.value, null, "GA4's channel rows have no ad group");
f = buildFunnel({ ...F, adGroup: "x" }, data);
assert.ok(f.stages.every((s) => s.count === null), "'–' on every step: none has an ad group");
assert.ok(!f.empty, "a '–' stage is drawn, not hidden behind the empty state");
f = buildFunnel({ ...F, channel: "Google Ads" }, data);
st = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(st.engaged.count, null, "no channel-split GA4 events imported yet (SBi128WQUaJjtgIUx5Ku)");
assert.strictEqual(st.engaged.unapplied, null);
assert.match(st.engaged.info, /Not imported yet/, "a '–' that says why, never a silent 0");
assert.strictEqual(st.aceCreated.count, 2);
f = buildFunnel({ ...F, from: "2025-01-01", to: "2025-01-31" }, data);
assert.ok(f.empty, "nothing in the range is the empty state, not an error");
assert.ok(f.stages.every((s) => s.count === 0 && s.width === 0 && s.fromPrev == null));
assert.strictEqual(fmtCount(null), "–");

// Visitors under an industry or content filter (r6ZZkO9xljg1sl51B7Z1).
const vis = (filter, rows) => buildFunnel({ ...EMPTY_FILTER, ...filter }, { web: rows, ace: [] }).stages.find((s) => s.key === "visitors").count;
const siteRows = [row("ga4-total", "2026-11-02", { users: 100 }), row("ga4-industry-users", "2026-11-02", { industry: "Telco", content: "Industry page", users: 12 })];
assert.strictEqual(vis({}, siteRows), 100, "no filter: GA4's site total");
assert.strictEqual(vis({ industry: "Telco" }, siteRows), 12, "industry: that industry's users");
assert.strictEqual(vis({ industry: "Grocery" }, siteRows), 0, "a real 0 when the source has rows but none for the industry");
assert.strictEqual(vis({ content: "Industry page" }, [...siteRows, row("ga4-industry-total", "2026-11-02", { content: "Industry page", users: 30 })]), 30, "content Industry page: ga4-industry-total users");
assert.strictEqual(vis({ content: "Calculator" }, siteRows), null, "a content GA4's site total has no dimension for is '–', not 0");
assert.strictEqual(vis({ industry: "Telco", country: "UK" }, siteRows), null, "GA4's per-industry users have no country");

// Industry names: one map, the same in the ingest.
assert.strictEqual(industryOfPath("/industries/qsr/"), "QSR");
assert.strictEqual(industryOfPath("/industries/retail-media/"), "Retail media");
assert.strictEqual(industryOfPath("/industries/telco"), "Telco");
assert.strictEqual(industryOfPath("/blog/telco/"), "");
assert.strictEqual(industryName("quick-service-restaurants"), "Quick Service Restaurants", "a slug not in the map reads as its words");
const ingest = createRequire(import.meta.url)("../functions/funnel-ingest.js");
assert.deepStrictEqual(ingest.INDUSTRY_NAMES, INDUSTRY_NAMES, "the ingest names industries from the same map");
assert.strictEqual(ingest.industryOfPath("/industries/qsr/"), "QSR");
assert.strictEqual(ingest.industryOfPath("/industries/retail-media/"), "Retail media");
// The ingest reads industry_page_engaged and the people per step, Tried a tool's events inside Engaged's.
assert.strictEqual(ingest.EVENT_FIELDS.industry_page_engaged, "industryEngaged");
assert.ok(ingest.STEP_EVENTS.tools.every((e) => ingest.STEP_EVENTS.engaged.includes(e)), "Tried a tool is a subset of Engaged by construction");
assert.ok(ingest.STEP_EVENTS.engaged.includes("industry_page_engaged") && ingest.STEP_EVENTS.engaged.includes("product_tour_start"));
for (const k of ["engaged", "tools"]) {
  assert.ok(!ingest.GA4_REPORTS[k].dimensions.includes("eventName"), `${k}: no eventName dimension, so GA4 counts a person once`);
  assert.deepStrictEqual(ingest.GA4_REPORTS[k].metrics, ["totalUsers"]);
}
const steps = ingest.ga4Rows({
  events: [{ date: "20261102", eventName: "industry_page_engaged", country: "United Kingdom", "customEvent:industry": "telco", eventCount: 40 }],
  engaged: [{ date: "20261102", country: "United Kingdom", "customEvent:industry": "telco", totalUsers: 25 }],
  tools: [{ date: "20261102", country: "United Kingdom", "customEvent:industry": "telco", totalUsers: 9 }],
})["ga4-events"];
assert.strictEqual(steps.length, 1, "the step reports land on the same day × country × industry row");
assert.deepStrictEqual([steps[0].row.industryEngaged, steps[0].row.engagedUsers, steps[0].row.toolUsers], [40, 25, 9]);
assert.ok(!("engagedUsers" in ingest.ga4Rows({ events: [{ date: "20261102", eventName: "demo_request", eventCount: 1 }] })["ga4-events"][0].row), "no step report read, no people count written");

// Unit 5: the Dashboard tile's visitor-to-lead % equals the funnel's Visitors → Leads for the same 7 days.
{
  const now = new Date(2026, 10, 20, 9, 0, 0).getTime();
  const day = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const rows = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ date: day(n), source: "ga4-total", users: 100 + n }));
  const raw = [
    ...[1, 3, 5].map((n) => ({ id: `w${n}`, company: { name: `W${n}`, countries: [] }, source: "website", sourcePage: "/", createdAt: new Date(at(day(n))).toISOString(), createdAtMs: at(day(n)) })),
    { id: "m", company: { name: "M", countries: [] }, source: "Manual", sourcePage: "", createdAt: new Date(at(day(2))).toISOString(), createdAtMs: at(day(2)) },
    { id: "t", company: { name: "T", countries: [] }, source: "website", sourcePage: "/", test: true, createdAt: new Date(at(day(2))).toISOString(), createdAtMs: at(day(2)) },
  ];
  const tile = funnelKpi(rows, raw, now);
  const real = raw.filter((l) => !l.test);
  const fun = buildFunnel({ ...EMPTY_FILTER, from: day(7), to: day(1) }, { web: rows.map((r, i) => normaliseWebRow(`r${i}`, r)), leads: joinLeads(real, []), ace: [] });
  const leadsStep = fun.stages.find((s) => s.key === "leads");
  assert.strictEqual(leadsStep.count, 3, "website leads only");
  assert.strictEqual(Math.round(leadsStep.ofTop * 10) / 10, tile.conversionPct, "the tile's visitor-to-lead % is the funnel's Visitors → Leads");
}

// Revenue: the stage after Won, as wide as it.
f = buildFunnel({ ...F, compare: true }, data);
assert.deepStrictEqual(f.prevRange, { from: "2026-10-02", to: "2026-10-31" });
assert.strictEqual(f.stages[0].prev.count, 50);
assert.strictEqual(f.stages[0].change.count, 35);
assert.strictEqual(buildFunnel({ ...F, compare: false }, data).stages[0].change, undefined);

assert.strictEqual(channelOf("AWS Marketplace listing"), "AWS Marketplace");
assert.strictEqual(channelOf("Website form"), "Direct");
assert.strictEqual(fmtPct(null), "–");
assert.strictEqual(fmtPct(12.34), "12%");
assert.strictEqual(fmtPct(2.5), "2.5%");
assert.strictEqual(fmtChange({ count: -5, countPct: -10 }), "−5 (−10%)");
assert.ok(filterOptions(data, prospects).industry.includes("Grocery"));

// The ingest's status (consoleConfig/funnelIngest): last updated, and failures flagged.
assert.deepStrictEqual(ingestStatusView(null), { known: false, updatedAt: 0, failures: [], flagged: false });
const okView = ingestStatusView({ lastRunAt: "2026-11-19T00:00:00Z", sources: { "ga4-site": { ok: true, lastSuccessAt: "2026-11-19T00:00:00Z" }, leads: { ok: true, lastSuccessAt: "2026-11-19T00:00:00Z" } } });
assert.strictEqual(okView.flagged, false);
assert.strictEqual(okView.updatedAt, Date.parse("2026-11-19T00:00:00Z"));
const bad = ingestStatusView({ lastRunAt: "2026-11-19T06:00:00Z", sources: {
  "ga4-total": { ok: false, error: "GA4 answered 401: bad credentials", lastSuccessAt: "2026-11-18T00:00:00Z" },
  "ga4-site": { ok: false, error: "GA4 answered 401: bad credentials", lastSuccessAt: "2026-11-18T00:00:00Z" },
  "google-ads": { ok: false, error: "GA4 answered 401: bad credentials", lastSuccessAt: "2026-11-18T00:00:00Z" },
  leads: { ok: true, lastSuccessAt: "2026-11-19T06:00:00Z" },
} });
assert.strictEqual(bad.flagged, true);
assert.deepStrictEqual(bad.failures.map((x) => x.name), ["GA4", "Google Ads"], "one entry per source, not per report");
assert.strictEqual(bad.updatedAt, Date.parse("2026-11-18T00:00:00Z"), "last updated is GA4's last good update, not the leads'");
assert.match(ingestFailureText(bad), /^GA4 didn't update \(GA4 answered 401: bad credentials\); last good update .+\. Google Ads didn't update/);
assert.strictEqual(fmtUpdated(0), "never");
assert.strictEqual(bad.ga4Access, null, "a 401 is not an access problem");

// GA4 refused on access: the status names the account, the property and where to fix it.
const DENIED = "GA4 answered 403: User does not have sufficient permissions for this property. To learn more about Property ID, see https://developers.google.com/analytics/devguides/reporting/data/v1/property-id.";
assert.strictEqual(ga4AccessProblemOf(DENIED), "no-access");
assert.strictEqual(ga4AccessProblemOf("GA4 answered 403: Google Analytics Data API has not been used in project 1 before or it is disabled."), "api-disabled");
assert.strictEqual(ga4AccessProblemOf("GA4 answered 401: bad credentials"), "");
const deniedSources = { "ga4-total": { ok: false, error: DENIED, lastSuccessAt: null }, "google-ads": { ok: false, error: DENIED, lastSuccessAt: null }, leads: { ok: true, lastSuccessAt: "2026-11-19T06:00:00Z" }, ace: { ok: false, error: "Partner Central answered 500", lastSuccessAt: null } };
const denied = ingestStatusView({ lastRunAt: "2026-11-19T06:00:00Z", sources: deniedSources,
  ga4Access: { ok: false, problem: "no-access", serviceAccount: "123-compute@developer.gserviceaccount.com", propertyId: "473743482", project: "backlog-tracker-e4ed2" } });
assert.deepStrictEqual(denied.ga4Access, { problem: "no-access", serviceAccount: "123-compute@developer.gserviceaccount.com", propertyId: "473743482", project: "backlog-tracker-e4ed2", lastSuccessAt: 0 });
const deniedText = ingestFailureText(denied);
assert.match(deniedText, /^GA4 didn't update: the service account 123-compute@developer\.gserviceaccount\.com has no access to GA4 property 473743482\. Add it as a Viewer/);
assert.doesNotMatch(deniedText, /Google Ads didn't update|sufficient permissions/, "Google Ads is read through GA4: one access line, not the raw 403 twice");
assert.match(deniedText, /ACE didn't update \(Partner Central answered 500\)/, "other failures are still listed");
// A status from before the ingest recorded ga4Access: read from the errors, no account named.
const older = ingestStatusView({ lastRunAt: "2026-11-19T06:00:00Z", sources: deniedSources });
assert.strictEqual(older.ga4Access.problem, "no-access");
assert.match(ingestFailureText(older), /^GA4 didn't update: the console's service account has no access to GA4 property \(not recorded\)/);
// Access fine again: nothing to fix.
assert.strictEqual(ingestStatusView({ lastRunAt: "x", sources: { "ga4-total": { ok: true, lastSuccessAt: "2026-11-19T06:00:00Z" } }, ga4Access: { ok: true, problem: "" } }).ga4Access, null);
const apiOff = ingestStatusView({ lastRunAt: "2026-11-19T06:00:00Z", sources: deniedSources, ga4Access: { ok: false, problem: "api-disabled", project: "backlog-tracker-e4ed2", propertyId: "473743482" } });
assert.match(ingestFailureText(apiOff), /^GA4 didn't update: the Google Analytics Data API is turned off for Google Cloud project backlog-tracker-e4ed2\. Enable it/);
assert.deepStrictEqual(ga4AccessLinks(denied.ga4Access), {
  propertyAccess: "https://analytics.google.com/analytics/web/#/p473743482/admin/suiteusermanagement/property",
  enableApi: "https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com?project=backlog-tracker-e4ed2",
});
assert.deepStrictEqual(ga4AccessLinks({ propertyId: "x\"><script>", project: "Bad Project" }), {
  propertyAccess: "https://analytics.google.com/analytics/web/",
  enableApi: "https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com",
}, "only a numeric property and a valid project id go into a link");

// The Partner Central S3 export ("pc-export" rows): the Revenue stage, attributed revenue first.
const pcx = (date, o) => normaliseWebRow(`p${date}${o.aceId}`, { date, source: "pc-export", company: "Burger Co", industry: "QSR", country: "UK", channel: "Google Ads", campaign: "DC Spring", currency: "USD", ...o });
const pcRows = [
  pcx("2026-11-05", { aceId: "2", attributedRevenue: 1200, marketplaceRevenue: 900, fundingUsed: 300 }),
  pcx("2026-11-06", { aceId: "1", attributedRevenue: 0, marketplaceRevenue: 500, fundingUsed: 0 }),
  pcx("2026-10-06", { aceId: "2", attributedRevenue: 400, fundingUsed: 50 }),
];
assert.strictEqual(revenueOf(pcRows[0]), 1200, "attributed revenue where there is any");
assert.strictEqual(revenueOf(pcRows[1]), 500, "else Marketplace revenue");
const withPc = { web: [...web, ...pcRows], ace: joinOpportunities(opps, leads, prospects, pcRows) };
assert.ok(withPc.ace.find((o) => o.id === "2").campaigns.includes("DC Spring"), "a Demand Center campaign on the export traces to its ACE opportunity");
f = buildFunnel(F, withPc);
const rev = f.stages.find((s) => s.key === "revenue");
assert.strictEqual(rev.count, 1700);
assert.strictEqual(rev.fundingUsed, 300);
assert.strictEqual(rev.currency, "USD");
assert.strictEqual(rev.fromPrev, null, "no % of a count above an amount");
assert.strictEqual(rev.ofTop, null);
assert.strictEqual(rev.width, f.stages.find((s) => s.key === "won").width, "drawn as wide as Won");
assert.strictEqual(f.stages[0].count, 85, "export rows never add to the counted stages");
assert.strictEqual(f.hasExportData, true);
assert.strictEqual(buildFunnel({ ...F, campaign: "DC Spring" }, withPc).stages.find((s) => s.key === "aceCreated").count, 2, "the campaign filter reaches the opportunities through the export");
assert.strictEqual(buildFunnel({ ...F, industry: "Grocery" }, withPc).stages.find((s) => s.key === "revenue").count, 0, "filters apply to revenue");
assert.strictEqual(buildFunnel({ ...F, adGroup: "x" }, withPc).stages.find((s) => s.key === "revenue").count, null, "an ad group filter can't be applied to revenue, like the ACE stages");
const cmp = buildFunnel({ ...F, compare: true }, withPc).stages.find((s) => s.key === "revenue");
assert.strictEqual(cmp.prev.count, 400);
assert.strictEqual(cmp.change.count, 1300);
assert.strictEqual(fmtMoney(1700, "USD"), "US$1,700");
assert.strictEqual(fmtChange({ count: 1300, countPct: 325 }, "USD"), "+US$1,300 (+325%)");
assert.strictEqual(fmtMoney(5, "nonsense"), "US$5", "an unknown currency reads as USD");
// The export's state: not set up is neutral, never a failure.
const notSetUp = ingestStatusView({ lastRunAt: "2026-11-19T06:00:00Z", sources: { leads: { ok: true, lastSuccessAt: "2026-11-19T06:00:00Z" }, "pc-export": { ok: true, notSetUp: true } } });
assert.strictEqual(notSetUp.flagged, false);
assert.strictEqual(notSetUp.pcExport.notSetUp, true);
const pcFail = ingestStatusView({ lastRunAt: "2026-11-19T06:00:00Z", sources: { "pc-export": { ok: false, error: "S3 answered AccessDenied", lastSuccessAt: null } } });
assert.strictEqual(pcFail.flagged, true);
assert.match(ingestFailureText(pcFail), /^Partner Central export didn't update \(S3 answered AccessDenied\)/);
// ── Apple-style layout (pBLrPIJ6NoXQO5arTg3z): headline cards, chips, sparkline ──
{
  const { buildHeadlines, joinLeads, activeFilterChips, sparkPoints, rangeDays, RANGE_PRESETS, HEADLINES } = await import("../public/js/funnel-core.js");
  assert.deepStrictEqual(HEADLINES.map((h) => h.key), ["visitors", "aiAgents", "leads", "ace", "revenue"], "five cards: Human visitors, AI agent requests, Leads, ACE opportunities, Revenue");
  assert.deepStrictEqual(HEADLINES.slice(0, 2).map((h) => h.label), ["Human visitors", "AI agent requests"], "NWV0Ey4VthY6yRVkvwxV: Visitors reads Human visitors");
  assert.deepStrictEqual(RANGE_PRESETS.map(([, l]) => l), ["7D", "30D", "90D", "MTD", "Custom"]);
  // q6Za9vUPimOvn76w5cK8: the page opens on 7 days.
  assert.strictEqual((await import("../public/js/funnel-core.js")).DEFAULT_PRESET, "7d", "the page opens on the last 7 days");
  const wrows = [
    row("ga4-total", "2026-11-02", { users: 50 }), row("ga4-total", "2026-11-03", { users: 30 }), row("ga4-total", "2026-10-31", { users: 40 }),
    row("ga4-industry-users", "2026-11-02", { industry: "Telco", content: "Industry page", users: 9 }),
  ];
  const at = (d) => Date.parse(`${d}T12:00:00`);
  const lrecs = joinLeads([
    { id: "l1", company: { name: "Tel Co", industry: "Telco", countries: ["UK"] }, source: "Google Ads", sourceLabel: "", sourcePage: "", prospectId: "", createdAtMs: at("2026-11-02") },
    { id: "l2", company: { name: "Burger Co", industry: "", countries: [] }, source: "Website form", sourceLabel: "Calculator", sourcePage: "", prospectId: "", createdAtMs: at("2026-11-03") },
    { id: "l3", company: { name: "Old Co", industry: "QSR", countries: ["UK"] }, source: "", sourceLabel: "", sourcePage: "", prospectId: "", createdAtMs: at("2026-10-31") },
  ], prospects);
  assert.deepStrictEqual(lrecs[1], { id: "l2", company: "Burger Co", day: "2026-11-03", industry: "QSR", country: "UK", channel: "Direct", campaigns: ["Spring"], content: "Calculator", website: true }, "a lead takes industry, country and campaigns from its Prospects (TAM) record when it has none");
  const data = { web: wrows, ace: [], leads: lrecs };
  const base = { ...EMPTY_FILTER, from: "2026-11-02", to: "2026-11-03" };
  const h = buildHeadlines(base, data);
  const card = (k, x = h) => x.cards.find((c) => c.key === k);
  assert.strictEqual(card("visitors").value, 80, "Visitors are GA4's site total users");
  assert.strictEqual(card("leads").value, 2);
  assert.deepStrictEqual(card("visitors").series, [50, 30], "one value per day for the sparkline");
  assert.deepStrictEqual(card("leads").series, [1, 1]);
  assert.strictEqual(card("visitors").change, undefined, "no change without Compare");
  const cmp2 = buildHeadlines({ ...base, compare: true }, data);
  assert.deepStrictEqual(cmp2.prevRange, { from: "2026-10-31", to: "2026-11-01" });
  assert.strictEqual(card("visitors", cmp2).prev, 40);
  assert.deepStrictEqual(card("visitors", cmp2).change, { count: 40, countPct: 100 });
  assert.strictEqual(card("leads", cmp2).change.count, 1);
  // Industry: Visitors read that industry's page users (as Site visits does) and say so; Leads filter by the lead's industry.
  const tel = buildHeadlines({ ...base, industry: "Telco" }, data);
  assert.strictEqual(card("visitors", tel).value, 9);
  assert.match(card("visitors", tel).info, /this industry's pages/);
  assert.strictEqual(card("leads", tel).value, 1);
  // A filter the source can't apply: "–" (null) with a tooltip naming it, never a silent 0.
  // (A Channel filter reads ga4-site's users instead, SBi128WQUaJjtgIUx5Ku; an ad group filter has no Visitors source.)
  const ch = buildHeadlines({ ...base, adGroup: "Totems" }, data);
  assert.strictEqual(card("visitors", ch).value, null);
  assert.match(card("visitors", ch).info, /GA4's site total has no ad group/);
  assert.deepStrictEqual(card("visitors", ch).series, []);
  const ag = buildHeadlines({ ...base, adGroup: "Menus" }, data);
  assert.strictEqual(card("leads", ag).value, null);
  assert.match(card("leads", ag).info, /A lead has no ad group/);
  assert.strictEqual(card("ace", ag).value, null);
  const camp = buildHeadlines({ ...base, campaign: "Spring" }, data);
  assert.strictEqual(card("leads", camp).value, 1, "a campaign reaches a lead through its Prospects (TAM) record");
  // Chips, in the sheet's order; none without a filter.
  assert.deepStrictEqual(activeFilterChips(EMPTY_FILTER), []);
  assert.deepStrictEqual(activeFilterChips({ ...EMPTY_FILTER, country: "UK", industry: "Telco" }), [{ key: "industry", label: "Industry", value: "Telco" }, { key: "country", label: "Region / country", value: "UK" }]);
  assert.strictEqual(sparkPoints([1]), "");
  assert.strictEqual(sparkPoints([0, 10], 100, 28), "0,27 100,1");
  assert.strictEqual(rangeDays("2026-11-30", "2026-12-02").join(), "2026-11-30,2026-12-01,2026-12-02");
  assert.deepStrictEqual(rangeDays("", "2026-12-02"), []);
}
// ── By industry (CSmAMuwbwDkJjybn9oct) ─────────────────────────────────────
{
  const { buildIndustries, sortIndustryRows, industryBucket, industryPageUrl, ga4AudiencesUrl, SITE_INDUSTRIES, NO_INDUSTRY, OTHER_INDUSTRIES } = await import("../public/js/funnel-core.js");
  const D1 = "2026-11-02", D0 = "2026-10-20";
  const R = { ...EMPTY_FILTER, from: "2026-11-01", to: "2026-11-30" };
  const OK = { lastRunAt: "2026-11-30T00:00:00Z", sources: { "ga4-industry-interest": { ok: true, notRegistered: false } } };
  // Unit 1: ga4-industry-interest Telco 40, Grocery 25, "(not set)" 135 → 20%, 12.5%, 67.5%; the rows add up to Visitors.
  const interest = [
    row("ga4-industry-interest", D1, { industry: "Telco", country: "UK", users: 40 }),
    row("ga4-industry-interest", D1, { industry: "Grocery", country: "UK", users: 25 }),
    row("ga4-industry-interest", D1, { industry: "", country: "UK", users: 135 }),
    row("ga4-total", D1, { users: 200 }),
  ];
  let ind = buildIndustries(R, { web: interest, leads: [], ace: [] }, OK);
  const rowOf = (b, k) => b.rows.find((r) => r.key === k);
  assert.strictEqual(ind.mode, "interest");
  assert.deepStrictEqual(ind.rows.map((r) => r.label), ["Telco", "Grocery", "Banking", "Convenience", "Fashion", "Hospitality", "Pharmacy", "QSR", "Retail media", NO_INDUSTRY], "the nine, by visitors, then No industry yet");
  assert.deepStrictEqual(["Telco", "Grocery", NO_INDUSTRY].map((k) => rowOf(ind, k).shareOf), [20, 12.5, 67.5]);
  assert.strictEqual(ind.total, 200);
  assert.strictEqual(ind.rows.reduce((n, r) => n + r.visitors, 0), 200, "totals add to Visitors");
  assert.strictEqual(buildFunnel(R, { web: interest, leads: [], ace: [] }).stages[0].count, 200, "and match the funnel's Visitors");
  assert.match(ind.info.visitors, /last industry page they viewed.*Leads and ACE opportunities use the company's industry/);
  // The mix bar: the industries in visitors order, one hue at decreasing opacity, No industry yet grey and last.
  assert.deepStrictEqual(ind.mix.map((m) => [m.label, m.grey]), [["Telco", false], ["Grocery", false], [NO_INDUSTRY, true]]);
  assert.ok(ind.mix[0].opacity > ind.mix[1].opacity);
  // Unit 2: sorted by visitors; No industry yet is always last, whatever the column or direction.
  assert.strictEqual(ind.rows[ind.rows.length - 1].label, NO_INDUSTRY);
  for (const [k, dir] of [["visitors", "asc"], ["label", "desc"], ["leads", "desc"], ["shareOf", "asc"]]) {
    const sorted = sortIndustryRows(ind.rows, k, dir);
    assert.strictEqual(sorted[sorted.length - 1].label, NO_INDUSTRY, `${k} ${dir}`);
  }
  assert.deepStrictEqual(sortIndustryRows(ind.rows, "visitors", "asc").slice(0, 2).map((r) => r.label), ["Banking", "Convenience"], "ties go by name");
  assert.deepStrictEqual(sortIndustryRows([{ label: NO_INDUSTRY, visitors: 9 }, { label: OTHER_INDUSTRIES, visitors: null }, { label: "QSR", visitors: null }, { label: "Telco", visitors: 1 }]).map((r) => r.label), ["Telco", "QSR", OTHER_INDUSTRIES, NO_INDUSTRY], "a – sorts below numbers; Other industries sits just above No industry yet");
  // The funnel's columns per industry: GA4 people by the event's industry, website leads and ACE by the company's industry
  // (through the Prospects (TAM) taxonomy), Visitor → lead %; anything outside the nine is "Other industries", shown only then.
  const data = {
    web: [...interest, row("ga4-events", D1, { industry: "Telco", country: "UK", engagedUsers: 12, toolUsers: 5 }), row("ga4-events", D1, { industry: "", country: "UK", engagedUsers: 3, toolUsers: 1 }),
      row("ga4-industry-interest", D0, { industry: "Telco", country: "UK", users: 10 }), row("ga4-industry-interest", D0, { industry: "", country: "UK", users: 50 })],
    leads: joinLeads([lead("t1", D1, { company: { name: "A", industry: "Telco Retail", countries: ["UK"] } }), lead("t2", D1), lead("g1", D1, { company: { name: "G", industry: "Grocery & Supermarkets", countries: ["UK"] } }),
      lead("r1", D1, { company: { name: "R", industry: "Automotive", countries: ["UK"] } }), lead("typed", D1, { source: "Manual", sourcePage: "" })], []),
    ace: joinOpportunities([opp("o1", D1, "Qualified"), { id: "o2", customer: "Co o2", stage: "Qualified", createdDate: noon(D1), industry: "Grocery & Supermarkets" }], [], []),
  };
  ind = buildIndustries(R, data, OK);
  const tel = rowOf(ind, "Telco");
  assert.deepStrictEqual([tel.visitors, tel.engaged, tel.tools, tel.leads, tel.ace, tel.leadRate], [40, 12, 5, 2, 1, 5], "Telco across the columns (website leads only)");
  assert.deepStrictEqual([rowOf(ind, "Grocery").leads, rowOf(ind, "Grocery").ace], [1, 1], "\"Grocery & Supermarkets\" counts as Grocery");
  assert.deepStrictEqual([rowOf(ind, NO_INDUSTRY).engaged, rowOf(ind, NO_INDUSTRY).tools], [3, 1]);
  const other = rowOf(ind, OTHER_INDUSTRIES);
  assert.deepStrictEqual([other.leads, other.visitors, ind.rows[ind.rows.length - 2].label], [1, null, OTHER_INDUSTRIES], "Other industries: no visitors, just above No industry yet");
  assert.strictEqual(rowOf(buildIndustries(R, { ...data, leads: [] , ace: [] }, OK), OTHER_INDUSTRIES), undefined, "only when there are any");
  assert.deepStrictEqual(tel.series.length, 30, "a trend point per day");
  // The page's Industry filter does not narrow the table: every row stays and the selected one is marked.
  const sel = buildIndustries({ ...R, industry: "Telco" }, data, OK);
  assert.strictEqual(sel.rows.length, ind.rows.length);
  assert.deepStrictEqual(sel.rows.filter((r) => r.selected).map((r) => r.label), ["Telco"]);
  assert.strictEqual(rowOf(sel, "Telco").visitors, 40);
  // Other filters: a country filter applies; a channel filter reads the channel-split sources (SBi128WQUaJjtgIUx5Ku),
  // which these rows predate: "–" with a tooltip.
  assert.strictEqual(rowOf(buildIndustries({ ...R, country: "France" }, data, OK), "Telco").visitors, 0);
  const ch = buildIndustries({ ...R, channel: "Organic" }, data, OK);
  assert.deepStrictEqual([rowOf(ch, "Telco").visitors, rowOf(ch, "Telco").shareOf, rowOf(ch, "Telco").engaged], [null, null, null]);
  assert.match(ch.info.visitors, /Not imported yet/);
  // Compare: each row's Visitors change; "–" (null) when the previous period was 0.
  const cmp = buildIndustries({ ...R, compare: true }, data, OK);
  assert.deepStrictEqual(rowOf(cmp, "Telco").change, { count: 30, countPct: 300 });
  assert.strictEqual(rowOf(cmp, "Grocery").change, null, "nothing to compare with");
  assert.strictEqual(rowOf(cmp, NO_INDUSTRY).change.count, 85);
  // Unit 5: industry_interest not registered → the industry-page users, No industry yet = site visitors less industry-page
  // visitors (floored at 0), shares over the rows, and the tooltip says so; never a silent 0.
  const pagesWeb = [row("ga4-total", D1, { users: 100 }), row("ga4-industry-total", D1, { content: "Industry page", users: 30 }),
    row("ga4-industry-users", D1, { industry: "Telco", content: "Industry page", users: 20 }), row("ga4-industry-users", D1, { industry: "Quick Service Restaurants", content: "Industry page", users: 15 })];
  const NR = { lastRunAt: "2026-11-30T00:00:00Z", sources: { "ga4-industry-interest": { ok: true, notRegistered: true } } };
  const fb = buildIndustries(R, { web: [...pagesWeb, ...interest.filter((r) => r.source === "ga4-industry-interest")], leads: [], ace: [] }, NR);
  assert.strictEqual(fb.mode, "industry-pages");
  assert.deepStrictEqual([rowOf(fb, "Telco").visitors, rowOf(fb, "QSR").visitors, rowOf(fb, NO_INDUSTRY).visitors], [20, 15, 70]);
  assert.strictEqual(fb.total, 105, "shares are over the rows: a visitor can count in several industries");
  assert.match(fb.info.visitors, /not registered in GA4.*count in several industries/);
  assert.strictEqual(rowOf(buildIndustries(R, { web: [row("ga4-total", D1, { users: 10 }), row("ga4-industry-total", D1, { users: 30 })], leads: [], ace: [] }, NR), NO_INDUSTRY).visitors, 0, "floored at 0");
  // Not imported yet (an older ingest): the same fallback, with its own tooltip.
  const ni = buildIndustries(R, { web: pagesWeb, leads: [], ace: [] }, null);
  assert.deepStrictEqual([ni.mode, ni.reason], ["industry-pages", "notImported"]);
  assert.match(ni.info.visitors, /not been imported yet/);
  assert.strictEqual(ingestStatusView(NR).industryInterest.notRegistered, true);
  assert.strictEqual(ingestStatusView(OK).industryInterest.notRegistered, false);
  // Names and links.
  assert.deepStrictEqual(SITE_INDUSTRIES, ["Banking", "Convenience", "Fashion", "Grocery", "Hospitality", "Pharmacy", "QSR", "Retail media", "Telco"]);
  assert.deepStrictEqual(["telco", "Quick Service Restaurants", "Pubs & Hospitality", "(not set)", "", "Automotive", "retail-media"].map(industryBucket), ["Telco", "QSR", "Hospitality", NO_INDUSTRY, NO_INDUSTRY, OTHER_INDUSTRIES, "Retail media"]);
  assert.strictEqual(industryPageUrl("Telco"), "https://personalisationhub.com/industries/telco/");
  assert.strictEqual(industryPageUrl("Retail media"), "https://personalisationhub.com/industries/retail-media/");
  assert.strictEqual(industryPageUrl(NO_INDUSTRY), "");
  assert.strictEqual(ga4AudiencesUrl("473743482"), "https://analytics.google.com/analytics/web/#/p473743482/admin/audiences");
  assert.strictEqual(ga4AudiencesUrl("x"), "https://analytics.google.com/analytics/web/#/p473743482/admin/audiences");
}

// SBi128WQUaJjtgIUx5Ku: the AI assistants channel, its one list, and the page under a Channel filter.
{
  const fc = await import("../public/js/funnel-core.js");
  const require = createRequire(import.meta.url);
  const ai = require("../functions/ai-sources.js");
  const ing = require("../functions/funnel-ingest.js");
  // One maintained list: the page's copy is identical to functions/ai-sources.js.
  assert.deepStrictEqual([...fc.AI_SOURCE_HOSTS], [...ai.AI_SOURCE_HOSTS], "funnel-core.js AI_SOURCE_HOSTS must equal functions/ai-sources.js");
  assert.strictEqual(fc.AI_CHANNEL, ai.AI_CHANNEL);
  assert.ok(fc.CHANNELS.includes("AI assistants"), "the Channel filter lists AI assistants");
  for (const host of ["chatgpt.com", "chat.openai.com", "openai.com", "perplexity.ai", "claude.ai", "gemini.google.com", "bard.google.com", "copilot.microsoft.com", "copilot.cloud.microsoft", "meta.ai", "chat.deepseek.com", "grok.com", "x.ai", "chat.mistral.ai", "you.com", "poe.com", "phind.com"]) {
    assert.ok(ai.isAiSource(host) && fc.isAiSource(host), host);
  }
  for (const [v, want] of [["https://www.perplexity.ai/search?q=x", true], ["utm_source=chatgpt.com", true], ["?utm_source=claude.ai&utm_medium=referral", true], ["CHAT.OPENAI.COM", true],
    ["box.ai", false], ["google", false], ["linkedin.com", false], ["(direct)", false], ["", false], ["notchatgpt.com", false]]) {
    assert.strictEqual(ai.isAiSource(v), want, v);
    assert.strictEqual(fc.isAiSource(v), want, `page: ${v}`);
  }
  // Unit 1: sessions by source → channel.
  const ch = (sessionSource, sessionMedium, sessionDefaultChannelGroup) => ing.channelOfSession({ sessionSource, sessionMedium, sessionDefaultChannelGroup });
  for (const src of ["chatgpt.com", "perplexity.ai", "claude.ai", "gemini.google.com", "copilot.microsoft.com"]) assert.strictEqual(ch(src, "referral", "Referral"), "AI assistants", src);
  assert.strictEqual(ch("google", "organic", "Organic Search"), "Organic");
  assert.strictEqual(ch("linkedin.com", "referral", "Referral"), "Referral");
  assert.strictEqual(ch("(direct)", "(none)", "Direct"), "Direct");
  assert.strictEqual(ch("google", "cpc", "Paid Search"), "Google Ads", "gemini.google.com is AI; plain google is not");
  // Unit 2: medium referral with chat.openai.com, and utm_source=chatgpt.com with medium (not set).
  assert.strictEqual(ch("chat.openai.com", "referral", "Referral"), "AI assistants");
  assert.strictEqual(ch("chatgpt.com", "(not set)", "Unassigned"), "AI assistants", "GA4's sessionSource is the utm_source");
  // Leads: a stored lead source / first referrer naming an AI host.
  assert.strictEqual(ing.channelOfLeadSource("chatgpt.com"), "AI assistants");
  assert.strictEqual(fc.channelOf("https://perplexity.ai/"), "AI assistants");
  assert.strictEqual(fc.channelOf("Website form"), "Direct", "other leads keep today's rule");
  assert.strictEqual(ing.leadChannel({ source: "website", gaClientIds: [{ clientId: "1.2", leadSource: "claude.ai" }] }), "AI assistants");
  assert.strictEqual(fc.leadChannel({ source: "website", firstReferrer: "https://gemini.google.com/app" }), "AI assistants");
  assert.strictEqual(fc.leadChannel({ source: "website" }), "Direct");

  // The page under a Channel filter: headline cards, funnel and industry table all filter.
  const D2 = "2026-11-02";
  const R2 = { ...EMPTY_FILTER, from: "2026-11-01", to: "2026-11-30" };
  const web = [
    row("ga4-total", D2, { users: 200 }),
    row("ga4-site", D2, { country: "UK", channel: "Organic", users: 150, visits: 180 }),
    row("ga4-site", D2, { country: "UK", channel: "AI assistants", users: 30, visits: 34 }),
    row("ga4-site", D2, { country: "UK", channel: "Referral", users: 20, visits: 22 }),
    row("ga4-industry-interest", D2, { industry: "Telco", country: "UK", users: 60 }),
    row("ga4-industry-interest", D2, { industry: "", country: "UK", users: 140 }),
    row("ga4-industry-interest-channel", D2, { industry: "Telco", country: "UK", channel: "AI assistants", users: 12 }),
    row("ga4-industry-interest-channel", D2, { industry: "", country: "UK", channel: "AI assistants", users: 18 }),
    row("ga4-industry-interest-channel", D2, { industry: "Telco", country: "UK", channel: "Organic", users: 50 }),
    row("ga4-events", D2, { industry: "Telco", country: "UK", engagedUsers: 40, toolUsers: 10 }),
    row("ga4-events-channel", D2, { industry: "Telco", country: "UK", channel: "AI assistants", engagedUsers: 9, toolUsers: 4 }),
    row("ga4-events-channel", D2, { industry: "Telco", country: "UK", channel: "Organic", engagedUsers: 33, toolUsers: 7 }),
  ];
  const leads = joinLeads([lead("A", D2, { source: "chatgpt.com" }), lead("B", D2)], []);
  const data = { web, leads, ace: [] };
  const AI = { ...R2, channel: "AI assistants" };
  // Unfiltered: the unsplit sources, each visitor once.
  let st = Object.fromEntries(buildFunnel(R2, data).stages.map((s) => [s.key, s.count]));
  assert.deepStrictEqual([st.visitors, st.engaged, st.tools, st.leads], [200, 40, 10, 2]);
  // AI assistants: Visitors from ga4-site, Engaged / Tried a tool from ga4-events-channel, the AI lead only.
  st = Object.fromEntries(buildFunnel(AI, data).stages.map((s) => [s.key, s.count]));
  assert.deepStrictEqual([st.visitors, st.engaged, st.tools, st.leads], [30, 9, 4, 1]);
  const cards = Object.fromEntries(fc.buildHeadlines(AI, data).cards.map((c) => [c.key, c]));
  assert.deepStrictEqual([cards.visitors.value, cards.leads.value], [30, 1], "headline cards filter by channel");
  assert.match(cards.visitors.info, /arrived through this channel/);
  const ind = fc.buildIndustries(AI, data, null);
  const telco = ind.rows.find((r) => r.label === "Telco"), none = ind.rows.find((r) => r.label === fc.NO_INDUSTRY);
  assert.deepStrictEqual([telco.visitors, telco.engaged, telco.tools, telco.leads, none.visitors], [12, 9, 4, 1, 18], "the industry table filters by channel");
  assert.match(ind.info.visitors, /once per channel/);
  assert.deepStrictEqual(fc.buildIndustries(R2, data, null).rows.find((r) => r.label === "Telco").visitors, 60, "unfiltered: the unsplit source");
  // Industry + channel: the channel-split interest source.
  assert.strictEqual(buildFunnel({ ...AI, industry: "Telco" }, data).stages[0].count, 12);
  // Visitors by channel: every channel, the page's own Channel filter ignored and its row marked.
  const chans = fc.buildChannels(AI, data);
  assert.deepStrictEqual(chans.rows.map((r) => r.label), fc.CHANNELS);
  assert.deepStrictEqual(chans.rows.map((r) => r.visitors), [0, 150, 0, 20, 30, 0]);
  assert.strictEqual(chans.total, 200);
  assert.strictEqual(chans.rows.find((r) => r.label === "AI assistants").selected, true);
  assert.strictEqual(Math.round(chans.rows.find((r) => r.label === "AI assistants").shareOf), 15);
  assert.ok(fc.buildChannels({ ...R2, industry: "Telco" }, data).rows.every((r) => r.visitors === null), "GA4's channel rows have no industry: '–', never 0");
  assert.match(fc.CHANNEL_INFO["AI assistants"], /people, counted in Visitors/);
  // Before the ingest writes the channel-split sources: "–" with "Not imported yet", never a silent 0.
  const old = { web: web.filter((r) => !r.source.endsWith("-channel")), leads, ace: [] };
  st = Object.fromEntries(buildFunnel(AI, old).stages.map((s) => [s.key, s]));
  assert.strictEqual(st.engaged.count, null);
  assert.match(st.engaged.info, /Not imported yet/);
  const oldInd = fc.buildIndustries(AI, old, null).rows.find((r) => r.label === "Telco");
  assert.deepStrictEqual([oldInd.visitors, oldInd.engaged], [null, null]);
  assert.ok(filterOptions({ web, ace: [] }, []).channel.includes("AI assistants"));
}
// NWV0Ey4VthY6yRVkvwxV: Human vs AI. ai-agents rows (the website's own server count) are requests, not people.
{
  const fc = await import("../public/js/funnel-core.js");
  const D1 = "2026-12-01", D2 = "2026-12-02";
  const R = { ...EMPTY_FILTER, from: D1, to: D2 };
  const ag = (date, o) => row("ai-agents", date, o);
  const human = [
    row("ga4-total", D1, { users: 100 }), row("ga4-total", D2, { users: 60 }),
    row("ga4-site", D1, { country: "UK", channel: "Organic", users: 80 }), row("ga4-site", D1, { country: "UK", channel: "AI assistants", users: 20 }),
    row("ga4-site", D2, { country: "UK", channel: "AI assistants", users: 5 }),
    row("ga4-events", D1, { industry: "Telco", country: "UK", engagedUsers: 30, toolUsers: 10 }),
    row("ga4-industry-users", D1, { industry: "Telco", users: 25 }),
    row("ga4-industry-interest", D1, { industry: "Telco", country: "UK", users: 25 }), row("ga4-industry-interest", D1, { industry: "", country: "UK", users: 75 }),
  ];
  // Test step 1: GPTBot 50 (training), ChatGPT-User 12 (user-triggered), /llms.txt 8 (agent endpoint).
  const ai = [
    ag(D1, { operator: "OpenAI", agent: "GPTBot", purpose: "training", pageGroup: "industry page", industry: "Telco", verified: true, hits: 30 }),
    ag(D2, { operator: "OpenAI", agent: "GPTBot", purpose: "training", pageGroup: "blog", industry: "", verified: false, hits: 20 }),
    ag(D1, { operator: "OpenAI", agent: "ChatGPT-User", purpose: "user-fetch", pageGroup: "industry page", industry: "Grocery", verified: true, hits: 12 }),
    ag(D2, { operator: "Unidentified", agent: "Unidentified", purpose: "agent-endpoint", pageGroup: "agent endpoint", industry: "", verified: false, hits: 8 }),
  ];
  const leadsJ = [];
  const without = { web: human, leads: leadsJ, ace: [] };
  const withAi = { web: [...human, ...ai], leads: leadsJ, ace: [] };
  const card = (f, data) => fc.buildHeadlines(f, data).cards.find((c) => c.key === "aiAgents");
  assert.strictEqual(card(R, withAi).value, 70, "AI agent requests: 50 + 12 + 8");
  assert.deepStrictEqual(card(R, withAi).series, [42, 28], "one value per day");
  assert.strictEqual(fc.buildHeadlines(R, withAi).cards.find((c) => c.key === "visitors").value, 160, "Human visitors unchanged by AI rows");
  const t = fc.buildAiTraffic(R, withAi);
  const purpose = Object.fromEntries(t.purposes.map((p) => [p.key, p.count]));
  assert.deepStrictEqual([purpose.training, purpose["user-fetch"], purpose["agent-endpoint"], purpose["ai-search"], purpose["signed-agent"]], [50, 12, 8, 0, 0], "by purpose 50 / 12 / 8");
  assert.deepStrictEqual(t.purposes.map((p) => p.label), ["Training crawlers", "AI search crawlers", "User-triggered fetches", "Agent endpoints", "Signed AI agents"]);
  assert.deepStrictEqual(t.lines.map((l) => [l.key, l.total]), [["human", 160], ["ai", 70], ["fromAi", 25]], "human, AI and humans from AI assistants");
  assert.deepStrictEqual(t.lines[1].values, [42, 28]);
  const op = Object.fromEntries(t.operators.map((o) => [o.key, o]));
  assert.deepStrictEqual([op.OpenAI.count, op.Others.count, op.Anthropic.count], [62, 8, 0]);
  assert.strictEqual(Math.round(op.OpenAI.verifiedPct), 68, "verified: 42 of 62");
  assert.strictEqual(t.operators[t.operators.length - 1].key, "Others", "Others last");
  assert.strictEqual(t.operators[0].key, "OpenAI", "most requests first");
  // Test step 3: the funnel is identical with and without ai-agents rows.
  assert.deepStrictEqual(buildFunnel(R, withAi).stages.map((s) => s.count), buildFunnel(R, without).stages.map((s) => s.count), "funnel stages count humans only");
  // Filter to this operator: the section only (the card stays site-wide).
  const o = fc.buildAiTraffic(R, withAi, "OpenAI");
  assert.deepStrictEqual([o.operator, o.total, o.lines.map((l) => l.key)], ["OpenAI", 62, ["human", "ai"]], "operator filter narrows the AI line; humans from AI assistants left out");
  assert.strictEqual(o.purposes.find((p) => p.key === "agent-endpoint").count, 0);
  assert.strictEqual(o.operators.find((r) => r.key === "OpenAI").selected, true);
  assert.strictEqual(card(R, withAi).value, 70);
  assert.strictEqual(fc.buildAiTraffic(R, withAi, "Mistral").operator, "Others", "an unnamed operator is Others");
  // Test step 5: Industry = Telco → AI requests limited to Telco pages.
  const tel = { ...R, industry: "Telco" };
  assert.strictEqual(card(tel, withAi).value, 30);
  assert.strictEqual(fc.buildAiTraffic(tel, withAi).total, 30);
  const ind = fc.buildIndustries(R, withAi, null);
  const irow = (k) => ind.rows.find((r) => r.label === k);
  assert.deepStrictEqual([irow("Telco").aiRequests, irow("Grocery").aiRequests, irow("Banking").aiRequests, irow(fc.NO_INDUSTRY).aiRequests], [30, 12, 0, null], "By industry: AI requests from rows with an industry");
  assert.ok(fc.INDUSTRY_COLUMNS.some((c) => c.key === "aiRequests" && c.label === "AI requests"));
  assert.strictEqual(irow("Telco").shareOf, 25, "Share is of the visitors only");
  // A filter the AI rows can't apply: "–" with a tooltip, never a silent 0.
  const cmp = { ...R, country: "UK" };
  assert.strictEqual(card(cmp, withAi).value, null);
  assert.match(card(cmp, withAi).info, /no region \/ country/);
  assert.strictEqual(fc.buildAiTraffic(cmp, withAi).total, null);
  assert.ok(fc.buildAiTraffic(cmp, withAi).purposes.every((p) => p.count === null));
  // Test step 6: before the website sends anything: "Not set up yet", and the status is not a failure.
  const nothing = fc.buildAiTraffic(R, without);
  assert.deepStrictEqual([nothing.setUp, nothing.total], [false, null]);
  assert.match(nothing.info, /Not set up yet/);
  assert.strictEqual(card(R, without).value, null);
  assert.match(card(R, without).info, /Not set up yet/);
  assert.strictEqual(fc.buildIndustries(R, without, null).rows.find((r) => r.label === "Telco").aiRequests, null);
  const st = ingestStatusView({ lastRunAt: "2026-12-02T01:00:00Z", sources: { "ga4-total": { ok: true, lastSuccessAt: "2026-12-02T01:00:00Z" } } });
  assert.deepStrictEqual([st.flagged, st.aiAgents], [false, null], "no ai-agents entry: neutral");
  const sent = ingestStatusView({ sources: { "ai-agents": { ok: true, lastSuccessAt: "2026-12-02T01:00:00Z", lastDate: D2 } } });
  assert.deepStrictEqual([sent.known, sent.flagged, sent.aiAgents.ok, sent.aiAgents.lastDate], [true, false, true, D2]);
  assert.strictEqual(fc.buildAiTraffic(R, { ...without, aiSetUp: true }).total, 0, "set up, nothing sent for these days: 0");
  const bad = ingestStatusView({ sources: { "ai-agents": { ok: false, error: "boom", lastSuccessAt: null } } });
  assert.deepStrictEqual([bad.flagged, bad.failures[0].name], [true, "AI agents (website)"], "a failed write is a failure");
  // Rows normalise with their AI fields.
  assert.deepStrictEqual([ai[0].operator, ai[0].purpose, ai[0].pageGroup, ai[0].verified, ai[0].hits], ["OpenAI", "training", "industry page", true, 30]);
  // Chart: every line on one scale.
  const ch = fc.aiChartPoints(t.lines, 100, 20);
  assert.strictEqual(ch.max, 100);
  assert.deepStrictEqual(Object.keys(ch.points), ["human", "ai", "fromAi"]);
  // Dashboard tile: the headline stays human visitors; the summary adds AI agent requests.
  const NOW2 = Date.parse("2026-12-03T09:00:00");
  const k = funnelKpi([{ date: D1, source: "ga4-total", users: 100 }, { date: D2, source: "ga4-total", users: 60 }, ...[...ai].map((r) => ({ date: r.date, source: "ai-agents", hits: r.hits }))], [], NOW2);
  assert.deepStrictEqual([k.value, k.aiRequests], [160, 70]);
  assert.strictEqual(funnelKpi([{ date: D1, source: "ga4-total", users: 100 }], [], NOW2).aiRequests, null, "no AI rows: not set up");
}
console.log("funnel.test.mjs: ok");
