import assert from "node:assert";
import { STAGES, buildFunnel, previousRange, addDays, daysBetween, joinOpportunities, dayOfInstant, normaliseWebRow, channelOf, fmtPct, fmtChange, EMPTY_FILTER, filterOptions, ingestStatusView, ingestFailureText, fmtUpdated, fmtMoney, revenueOf, ga4AccessProblemOf, ga4AccessLinks, industryOfPath, industryName, INDUSTRY_NAMES, fmtCount } from "../public/js/funnel-core.js";
import { createRequire } from "node:module";

assert.deepStrictEqual(STAGES.map((s) => s.key), ["impressions", "clicks", "visits", "demos", "downloads", "aceCreated", "aceOpen", "aceClosed", "deployed", "revenue"], "nine counted stages, then Revenue");
assert.strictEqual(STAGES[STAGES.length - 1].money, true, "Revenue is an amount");
assert.strictEqual(addDays("2026-03-01", -1), "2026-02-28");
assert.strictEqual(daysBetween("2026-11-01", "2026-11-30"), 30);
assert.deepStrictEqual(previousRange("2026-11-01", "2026-11-30"), { from: "2026-10-02", to: "2026-10-31" });
assert.strictEqual(previousRange("", ""), null);
assert.strictEqual(dayOfInstant("2026-11-05"), "2026-11-05");
assert.strictEqual(dayOfInstant("nonsense"), "");

// Rows as the ingest writes them (functions/funnel-ingest.js): each source carries only its own dimensions.
const row = (source, date, o) => normaliseWebRow(`${source}-${date}-${JSON.stringify(o)}`, { date, source, ...o });
const ads = (date, o) => row("google-ads", date, { channel: "Google Ads", campaign: "Spring", adGroup: "Menus", impressions: 1000, clicks: 100, ...o });
const site = (date, o) => row("ga4-site", date, { channel: "Google Ads", campaign: "Spring", country: "UK", visits: 80, users: 70, ...o });
const events = (date, o) => row("ga4-events", date, { industry: "QSR", country: "UK", demoRequests: 10, downloads: 5, ...o });
const web = [
  ads("2026-11-02", {}), ads("2026-11-03", { campaign: "Autumn", adGroup: "Totems" }), ads("2026-10-20", {}),
  site("2026-11-02", {}), site("2026-11-03", { channel: "Organic", campaign: "", visits: 20 }), site("2026-10-20", {}),
  events("2026-11-02", {}), events("2026-11-03", { industry: "Grocery", demoRequests: 2, downloads: 1 }), events("2026-10-20", {}),
  row("ga4-industry-users", "2026-11-02", { industry: "QSR", content: "Industry page", users: 12 }),
  // A row with no source is not an ingest row: never counted.
  normaliseWebRow("legacy", { date: "2026-11-02", industry: "QSR", impressions: 9999, visits: 9999 }),
];
const prospects = [{ name: "Burger Co Ltd", industry: "QSR", country: "UK", hqCountry: "UK", campaigns: ["Spring"] }];
const leads = [{ company: { name: "Burger Co", industry: "QSR", countries: ["UK"] }, source: "Google Ads", sourceLabel: "Calculator", sourcePage: "" }];
const noon = (d) => `${d}T12:00:00`;
const opps = [
  { id: "1", customer: "Burger Co", stage: "Qualified", createdDate: noon("2026-11-02") },
  { id: "2", customer: "Burger Co", stage: "Launched", createdDate: noon("2026-11-03") },
  { id: "3", customer: "Unknown Ltd", stage: "Closed Lost", createdDate: noon("2026-11-04"), industry: "Grocery" },
];
const ace = joinOpportunities(opps, leads, prospects);
assert.strictEqual(ace[0].industry, "QSR", "industry joins from the prospect");
assert.strictEqual(ace[0].channel, "Google Ads");
assert.deepStrictEqual(ace[0].campaigns, ["Spring"]);
const data = { web, ace };
const F = { ...EMPTY_FILTER, from: "2026-11-01", to: "2026-11-30" };

let f = buildFunnel(F, data);
const by = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(by.impressions.count, 2000);
assert.strictEqual(by.clicks.fromPrev, 10);
assert.strictEqual(by.clicks.ofTop, 10);
assert.strictEqual(by.aceCreated.count, 3);
assert.strictEqual(by.aceOpen.count, 1);
assert.strictEqual(by.aceClosed.count, 2);
assert.strictEqual(by.aceClosed.fromPrev, (2 / 3) * 100, "closed is measured against created");
assert.strictEqual(by.deployed.count, 1);
assert.strictEqual(by.deployed.fromPrev, 50);

assert.strictEqual(by.visits.count, 100, "Site visits: ga4-site sessions, the sourceless row not counted");
assert.strictEqual(by.demos.count, 12);
assert.strictEqual(by.downloads.count, 6);

// An industry filter: Google Ads has no industry, so its stages are "–" (null) with a tooltip naming the filter;
// Site visits reads that industry's GA4 users.
f = buildFunnel({ ...F, industry: "QSR" }, data);
let st = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(st.impressions.count, null, "Google Ads cannot be filtered by industry");
assert.deepStrictEqual(st.impressions.unapplied, ["Industry"]);
assert.match(st.impressions.info, /Google Ads has no industry.*can't be filtered by Industry/);
assert.strictEqual(st.impressions.width, 0);
assert.strictEqual(st.clicks.fromPrev, null, "no % of a stage that can't be filtered");
assert.strictEqual(st.visits.count, 12, "industry narrows Site visits to that industry's visitors");
assert.match(st.visits.info, /people who viewed this industry's pages/i);
assert.strictEqual(st.demos.count, 10, "and the events");
assert.strictEqual(st.aceCreated.count, 2, "and the opportunities");
assert.strictEqual(f.empty, false);
f = buildFunnel({ ...F, channel: "Google Ads", campaign: "Spring" }, data);
st = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(st.impressions.count, 1000);
assert.strictEqual(st.visits.count, 80);
assert.strictEqual(st.demos.count, null, "GA4 events have no channel or campaign");
assert.deepStrictEqual(st.demos.unapplied, ["Channel / source", "Campaign"]);
assert.strictEqual(st.aceCreated.count, 2);
f = buildFunnel({ ...F, adGroup: "x" }, data);
st = Object.fromEntries(f.stages.map((s) => [s.key, s]));
assert.strictEqual(st.impressions.count, 0, "an ad group that matches nothing is a real 0 on the ad stages");
assert.ok(["visits", "demos", "downloads", "aceCreated", "aceOpen", "aceClosed", "deployed", "revenue"].every((k) => st[k].count === null), "and '–' on every stage with no ad group");
assert.ok(!f.empty, "a '–' stage is drawn, not hidden behind the empty state");
f = buildFunnel({ ...F, company: "Nobody" }, data);
assert.ok(f.stages.slice(0, 5).every((s) => s.count === null && s.unapplied[0] === "Company"));
assert.strictEqual(f.stages[5].count, 0);
f = buildFunnel({ ...F, from: "2025-01-01", to: "2025-01-31" }, data);
assert.ok(f.empty, "nothing in the range is the empty state, not an error");
assert.ok(f.stages.every((s) => s.count === 0 && s.width === 0 && s.fromPrev == null));
assert.strictEqual(fmtCount(null), "–");

// Site visits under an industry or content filter (r6ZZkO9xljg1sl51B7Z1).
const vis = (filter, rows) => buildFunnel({ ...EMPTY_FILTER, ...filter }, { web: rows, ace: [] }).stages.find((s) => s.key === "visits").count;
const siteRows = [row("ga4-site", "2026-11-02", { visits: 100 }), row("ga4-industry-users", "2026-11-02", { industry: "Telco", content: "Industry page", users: 12 })];
assert.strictEqual(vis({}, siteRows), 100, "no filter: ga4-site sessions");
assert.strictEqual(vis({ industry: "Telco" }, siteRows), 12, "industry: that industry's users");
assert.strictEqual(vis({ industry: "Grocery" }, siteRows), 0, "a real 0 when the source has rows but none for the industry");
assert.strictEqual(vis({ content: "Industry page" }, [...siteRows, row("ga4-industry-total", "2026-11-02", { content: "Industry page", users: 30 })]), 30, "content Industry page: ga4-industry-total users");
assert.strictEqual(vis({ content: "Calculator" }, siteRows), null, "a content ga4-site has no dimension for is '–', not 0");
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

f = buildFunnel({ ...F, from: "2026-11-01", to: "2026-11-30", compare: true }, data);
assert.deepStrictEqual(f.prevRange, { from: "2026-10-02", to: "2026-10-31" });
assert.strictEqual(f.stages[0].prev.count, 1000);
assert.strictEqual(f.stages[0].change.count, 1000);
assert.strictEqual(f.stages[0].change.countPct, 100);
assert.strictEqual(f.stages[1].change.points, 0);
assert.strictEqual(buildFunnel({ ...F, compare: false }, data).stages[0].change, undefined);

assert.strictEqual(channelOf("AWS Marketplace listing"), "AWS Marketplace");
assert.strictEqual(channelOf("Website form"), "Direct");
assert.strictEqual(fmtPct(null), "–");
assert.strictEqual(fmtPct(12.34), "12%");
assert.strictEqual(fmtPct(2.5), "2.5%");
assert.strictEqual(fmtChange({ count: -5, countPct: -10 }), "−5 (−10%)");
assert.ok(filterOptions(data, prospects).industry.includes("Grocery"));
// Calculator uses count in the calculator / model downloads stage.
const calc = buildFunnel({ ...EMPTY_FILTER }, { web: [normaliseWebRow("c", { date: "2026-11-01", source: "ga4-events", downloads: 2, calculatorUses: 3 })], ace: [] });
assert.strictEqual(calc.stages.find((x) => x.key === "downloads").count, 5);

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
assert.strictEqual(rev.width, f.stages.find((s) => s.key === "deployed").width, "drawn as wide as Deployed");
assert.strictEqual(f.stages[0].count, 2000, "export rows never add to the counted stages");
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
  assert.deepStrictEqual(HEADLINES.map((h) => h.key), ["visitors", "leads", "ace", "revenue"], "four cards: Visitors, Leads, ACE opportunities, Revenue");
  assert.deepStrictEqual(RANGE_PRESETS.map(([, l]) => l), ["7D", "30D", "90D", "MTD", "Custom"]);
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
  assert.deepStrictEqual(lrecs[1], { id: "l2", company: "Burger Co", day: "2026-11-03", industry: "QSR", country: "UK", channel: "Direct", campaigns: ["Spring"], content: "Calculator" }, "a lead takes industry, country and campaigns from its Prospects (TAM) record when it has none");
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
  const ch = buildHeadlines({ ...base, channel: "Organic" }, data);
  assert.strictEqual(card("visitors", ch).value, null);
  assert.match(card("visitors", ch).info, /GA4's site total has no channel \/ source/);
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
console.log("funnel.test.mjs: ok");
