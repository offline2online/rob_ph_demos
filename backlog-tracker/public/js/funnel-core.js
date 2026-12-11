// Promote › Conversion Funnel: the rules behind the page (funnel-page.js).
// Pure functions, no DOM and no Firestore, so test/funnel.test.mjs drives them.
//
// The funnel (ticket MWRXUX47SRq2J69GoYnu) is the usual B2B website funnel, each
// step a subset of the one above so "% of previous" is a real conversion rate:
// Visitors → Engaged visitors → Tried a tool (GA4 people, daily rows in
// `funnelDaily` written only by the server-side ingest, functions/funnel-ingest.js)
// → Leads (the console's website leads) → ACE opportunities → Won (launched)
// (AWS ACE opportunities joined to Leads and Prospects (TAM) on company name)
// → Revenue. Ad impressions and clicks are not steps: they are the Paid card above
// the funnel (buildPaid). A row of `funnelDaily`:
//   date "YYYY-MM-DD" (a calendar day in the reporting property's time zone),
//   channel, campaign, adGroup, creative, industry, country, content, company,
//   impressions, clicks, visits, demoRequests, downloads  (numbers)
//   engagedUsers, toolUsers  (ga4-events: GA4 people, de-duplicated over the step's events)
//   source ("ga4-total" | "ga4-site" | "ga4-industry" | "ga4-industry-total" |
//   "ga4-industry-users" | "ga4-events" |
//   "google-ads" | "leads" | "ace" | "pc-export", functions/funnel-ingest.js), and per source
//   users, pageViews, walkthroughs, calculatorUses, leadForms, leads, aceCreated;
//   a "pc-export" row (the Partner Central S3 data export, functions/pc-export.js)
//   is one ACE opportunity's revenue on a day: aceId, stage, currency,
//   attributedRevenue, marketplaceRevenue, fundingUsed. It feeds the Revenue
//   stage only, never the counts above it.
// Dates are calendar days and the page works in the viewer's local days; nothing
// here formats or compares a UTC instant.

import { isWebsiteLead } from "./leads-core.js";

export const STAGES = [
  { key: "visitors", label: "Visitors", source: "GA4", info: "Unique visitors to personalisationhub.com (GA4 users for the whole site, imported daily)." },
  { key: "engaged", label: "Engaged visitors", source: "GA4", info: "People who engaged with an industry page, started the product tour or used a tool (GA4 users, counted once however many of these they did)." },
  { key: "tools", label: "Tried a tool", source: "GA4", info: "People who started the product tour, used the benefits calculator or downloaded the business model (GA4 users, counted once)." },
  { key: "leads", label: "Leads", source: "Console", info: "Website leads created in the period (console Leads that came in from the website; test and archived leads are left out). Campaign comes from the company's Prospects (TAM) record." },
  { key: "aceCreated", label: "ACE opportunities", source: "Console", info: "AWS ACE opportunities created in the period (console, from Partner Central)." },
  { key: "won", label: "Won (launched)", source: "Console", info: "Of the ACE opportunities created in the period, the ones won and launched." },
  { key: "revenue", label: "Revenue", source: "Partner Central", money: true, info: "Revenue from the Partner Central data export: AWS Revenue Measurement attributed revenue where an opportunity has it, otherwise its AWS Marketplace revenue. An amount, so it has no % of the stage above." },
];
export const STAGE_KEYS = STAGES.map((s) => s.key);

export const CHANNELS = ["Google Ads", "Organic", "Direct", "Referral", "AWS Marketplace"];

export const EMPTY_FILTER = { from: "", to: "", industry: "", channel: "", campaign: "", adGroup: "", company: "", country: "", content: "", compare: false };

// The Revenue stage's amount for one export row: attributed revenue where there is any, else Marketplace revenue.
export const revenueOf = (r) => (num(r.attributedRevenue) > 0 ? num(r.attributedRevenue) : num(r.marketplaceRevenue));

// ── Industry names ─────────────────────────────────────────────────────────
// personalisationhub.com's /industries/<slug>/ pages -> the name the funnel
// shows. The one map: functions/funnel-ingest.js carries the same entries
// (test/funnel.test.mjs checks they match), so stored rows and filter options
// read the same. A slug not listed reads as its words, capitalised.
export const INDUSTRY_NAMES = {
  banking: "Banking", convenience: "Convenience", fashion: "Fashion", grocery: "Grocery", hospitality: "Hospitality",
  pharmacy: "Pharmacy", qsr: "QSR", "retail-media": "Retail media", telco: "Telco",
};
export function industryName(slug) {
  const k = String(slug || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!k) return "";
  return INDUSTRY_NAMES[k] || k.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}
// "/industries/qsr/" -> "QSR"; "" off an industry page.
export function industryOfPath(path) {
  const m = /^\/industries\/([a-z0-9-]+)\/?/i.exec(String(path || "").trim().split("?")[0]);
  return m ? industryName(m[1]) : "";
}

// ── Which source each stage reads, and which filters each source can apply ──
// A funnelDaily row carries only the dimensions its source has
// (functions/funnel-ingest.js). A filter on a dimension a stage's source lacks
// cannot be applied, so that stage is null (drawn "–" with a tooltip naming the
// filter), never a silent 0. A row with no `source` is not an ingest row and is
// not counted.
export const FILTER_LABELS = { industry: "Industry", channel: "Channel / source", campaign: "Campaign", adGroup: "Ad group / creative", company: "Company", country: "Region / country", content: "Content touched" };
const FILTER_KEYS = Object.keys(FILTER_LABELS);
const SOURCE_DIMS = {
  "google-ads": ["channel", "campaign", "adGroup"],
  "ga4-site": ["country", "channel", "campaign"],
  "ga4-industry-users": ["industry", "content"],
  "ga4-industry-total": ["content"],
  "ga4-events": ["country", "industry"],
  // Company-level records: everything but the ad data's ad group / creative.
  "pc-export": ["industry", "channel", "campaign", "company", "country", "content"],
  ace: ["industry", "channel", "campaign", "company", "country", "content"],
  // The console's leads (joinLeads): the same company-level dimensions.
  leads: ["industry", "channel", "campaign", "company", "country", "content"],
  // "ga4-total" (the site's GA4 users per day) has no dimension at all.
};
export const INDUSTRY_PAGE = "Industry page";
// Stage -> { source, fields summed, info } under filter f. `needs`: a field only
// rows from a newer ingest carry; rows without it read "–", never a silent 0.
export function stageSource(key, f) {
  switch (key) {
    case "visitors": { const v = visitorsSource(f); return { source: v.source, fields: ["users"], info: v.info }; }
    case "engaged": return { source: "ga4-events", fields: ["engagedUsers"], needs: "engagedUsers" };
    case "tools": return { source: "ga4-events", fields: ["toolUsers"], needs: "toolUsers" };
    case "leads": return { source: "leads", fields: [] };
    case "revenue": return { source: "pc-export", fields: [] };
    default: return { source: "ace", fields: [] };
  }
}
// The active filters a source has no dimension for, as their labels.
export function unappliedFilters(source, f) {
  const dims = SOURCE_DIMS[source] || [];
  return FILTER_KEYS.filter((k) => String((f && f[k]) || "").trim() && !dims.includes(k)).map((k) => FILTER_LABELS[k]);
}
const SOURCE_NAMES_SHORT = { "ga4-total": "GA4's site total", leads: "A lead", "google-ads": "Google Ads", "ga4-site": "GA4", "ga4-industry-users": "GA4", "ga4-industry-total": "GA4", "ga4-events": "GA4", "pc-export": "The Partner Central export", ace: "An ACE opportunity" };
const listOf = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
export function unappliedInfo(source, labels) {
  return `Not filtered: ${SOURCE_NAMES_SHORT[source] || "This source"} has no ${listOf(labels.map((l) => l.toLowerCase()))} to filter by, so this stage can't be filtered by ${listOf(labels)}.`;
}
const eq = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const num = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const normName = (s) => String(s || "").toLowerCase().replace(/\b(ltd|limited|plc|inc|llc|gmbh|corp|corporation|co|the)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

// ── Local calendar days ────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, "0");
export function localDay(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
// An ISO instant (or Date) -> the viewer's local calendar day, or "".
export function dayOfInstant(v) {
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? "" : localDay(d);
}
function parseDay(s) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
export function addDays(day, n) { const d = parseDay(day); if (!d) return ""; d.setDate(d.getDate() + n); return localDay(d); }
export function daysBetween(from, to) { const a = parseDay(from), b = parseDay(to); return a && b ? Math.round((b - a) / 86400000) + 1 : 0; }

// The same number of days straight before the range.
export function previousRange(from, to) {
  const n = daysBetween(from, to);
  if (n < 1) return null;
  return { from: addDays(from, -n), to: addDays(from, -1) };
}
// Quick ranges, ending today (local).
export function presetRange(key, today = new Date()) {
  const to = localDay(today);
  const days = { "7d": 7, "30d": 30, "90d": 90 }[key];
  if (days) return { from: addDays(to, -(days - 1)), to };
  if (key === "month") return { from: localDay(new Date(today.getFullYear(), today.getMonth(), 1)), to };
  return { from: "", to: "" };
}
const inRange = (day, from, to) => !!day && (!from || day >= from) && (!to || day <= to);

// ── The joined company records ─────────────────────────────────────────────
// Leads' source text -> one of the channels, or "".
export function channelOf(source) {
  const s = String(source || "").toLowerCase();
  if (!s) return "";
  if (/marketplace|aws/.test(s)) return "AWS Marketplace";
  if (/google|paid|ad(s|words)?\b/.test(s)) return "Google Ads";
  if (/organic|seo|search/.test(s)) return "Organic";
  if (/referr|partner/.test(s)) return "Referral";
  if (/direct|manual|website|form/.test(s)) return "Direct";
  return "";
}

// One record per ACE opportunity, carrying what the filters need from the
// prospect (industry, country, campaigns) and lead (channel, content) it joins.
// A Demand Center campaign named on the opportunity's Partner Central export row
// (exportRows, from funnelDaily "pc-export") is added to its campaigns, so a
// campaign filter traces campaign → lead → ACE opportunity.
export function joinOpportunities(opps, leads, prospects, exportRows = []) {
  const exportCampaigns = new Map();
  for (const r of exportRows || []) if (r.aceId && r.campaign) exportCampaigns.set(r.aceId, [...(exportCampaigns.get(r.aceId) || []), r.campaign]);
  const byName = new Map();
  for (const p of prospects || []) { const k = normName(p.name); if (k && !byName.has(k)) byName.set(k, p); }
  const leadByName = new Map();
  for (const l of leads || []) { const k = normName(l.company && l.company.name); if (k && !leadByName.has(k)) leadByName.set(k, l); }
  return (opps || []).map((o) => {
    const k = normName(o.customer);
    const p = byName.get(k) || null;
    const l = leadByName.get(k) || null;
    const stage = String(o.stage || "");
    return {
      id: String(o.id || ""),
      company: String(o.customer || ""),
      day: dayOfInstant(o.createdDate),
      industry: String(o.industry || (p && p.industry) || (l && l.company && l.company.industry) || ""),
      country: String((p && (p.country || p.hqCountry)) || (l && l.company && l.company.countries[0]) || ""),
      channel: channelOf(l && l.source),
      campaigns: [...new Set([...(p ? p.campaigns : []), ...(exportCampaigns.get(String(o.id || "")) || [])])],
      content: String((l && (l.sourceLabel || l.sourcePage)) || ""),
      lost: eq(stage, "Closed Lost"),
      won: eq(stage, "Launched"),
    };
  });
}

// ── Filtering ──────────────────────────────────────────────────────────────
// Only the filters the row's source has a dimension for: stageCounts makes a
// stage null before a filter its source lacks could reach a row.
const webMatches = (r, f) => (!f.industry || eq(r.industry, f.industry)) && (!f.channel || eq(r.channel, f.channel))
  && (!f.campaign || eq(r.campaign, f.campaign)) && (!f.adGroup || eq(r.adGroup, f.adGroup) || eq(r.creative, f.adGroup))
  && (!f.company || eq(r.company, f.company)) && (!f.country || eq(r.country, f.country)) && (!f.content || eq(r.content, f.content));

const aceMatches = (o, f) => (!f.industry || eq(o.industry, f.industry)) && (!f.channel || eq(o.channel, f.channel))
  && (!f.campaign || o.campaigns.some((c) => eq(c, f.campaign)))
  && (!f.company || eq(o.company, f.company)) && (!f.country || eq(o.country, f.country)) && (!f.content || eq(o.content, f.content));

// GA4 event counts shown in the tooltips: GA4 counts each event, not each person.
export const EVENT_LABELS = { industryEngaged: "industry page engaged", walkthroughs: "product tour starts", calculatorUses: "calculator uses", downloads: "model downloads", demoRequests: "demo requests" };
const EVENTS_NOTE = "GA4 event counts, not people";

// Counts for one range. A stage whose source cannot apply an active filter is
// null (`unapplied[stage]` names the filters); otherwise its real count, 0 when
// nothing matches. A GA4 step whose rows predate its people count (`needs`) is
// null too, with a tooltip saying so. `detail` carries what the tooltips add:
// sessions, the GA4 event counts, the leads not from the website, the ACE split.
export function stageCounts(f, range, data) {
  const out = Object.fromEntries(STAGE_KEYS.map((k) => [k, 0]));
  const plan = Object.fromEntries(STAGE_KEYS.map((k) => [k, stageSource(k, f)]));
  const unapplied = {};
  for (const k of STAGE_KEYS) {
    const missing = unappliedFilters(plan[k].source, f);
    if (missing.length) { unapplied[k] = missing; out[k] = null; }
  }
  // Sessions under Visitors (ga4-site), and the event counts (ga4-events), where their source can apply the filters.
  let sessions = unappliedFilters("ga4-site", f).length || plan.visitors.source !== "ga4-total" ? null : 0;
  const events = unappliedFilters("ga4-events", f).length ? null : Object.fromEntries(Object.keys(EVENT_LABELS).map((k) => [k, 0]));
  const needRows = {}, needSeen = {};
  let webRows = 0, fundingUsed = 0, currency = "";
  for (const r of data.web || []) {
    if (!r.source || !inRange(r.date, range.from, range.to) || !webMatches(r, f)) continue;
    if (r.source === "pc-export") {
      if (out.revenue === null) continue;
      out.revenue += revenueOf(r); fundingUsed += num(r.fundingUsed); currency = currency || r.currency;
      continue;
    }
    let used = false;
    if (r.source === "ga4-site" && sessions !== null) { sessions += num(r.visits); used = true; }
    if (r.source === "ga4-events" && events) { for (const k of Object.keys(events)) events[k] += num(r[k]); used = true; }
    for (const k of STAGE_KEYS) {
      const p = plan[k];
      if (out[k] === null || p.source !== r.source || !p.fields.length) continue;
      for (const field of p.fields) out[k] += num(r[field]);
      if (p.needs) { needRows[k] = (needRows[k] || 0) + 1; if (r[p.needs] != null) needSeen[k] = true; }
      used = true;
    }
    if (used) webRows++;
  }
  const notImported = {};
  for (const k of STAGE_KEYS) if (plan[k].needs && needRows[k] && !needSeen[k]) { out[k] = null; notImported[k] = true; }
  let otherLeads = 0;
  if (out.leads !== null) {
    for (const l of data.leads || []) {
      if (!inRange(l.day, range.from, range.to) || !aceMatches(l, f)) continue;
      if (l.website) out.leads++; else otherLeads++;
    }
  }
  const ace = { open: 0, won: 0, lost: 0 };
  if (out.aceCreated !== null) {
    for (const o of data.ace || []) {
      if (!inRange(o.day, range.from, range.to) || !aceMatches(o, f)) continue;
      out.aceCreated++;
      if (o.won) { out.won++; ace.won++; } else if (o.lost) ace.lost++; else ace.open++;
    }
  }
  if (out.revenue !== null) out.revenue = Math.round(out.revenue * 100) / 100;
  const info = Object.fromEntries(STAGE_KEYS.map((k) => [k,
    unapplied[k] ? unappliedInfo(plan[k].source, unapplied[k])
      : notImported[k] ? "Not imported yet: these days' GA4 rows came from the ingest before it counted people for this step. The next import fills them in."
        : plan[k].info || null]).filter(([, v]) => v));
  return { counts: out, unapplied, info, webRows, fundingUsed: Math.round(fundingUsed * 100) / 100, currency: currency || "USD", detail: { sessions, events, otherLeads, ace } };
}

const pct = (n, d) => (n != null && d != null && d > 0 ? (n / d) * 100 : null);
const cap = (p) => (p == null ? null : Math.min(100, p));
const listEvents = (ev, keys) => keys.map((k) => `${fmtCount(ev[k])} ${EVENT_LABELS[k]}`).join(", ");

// The lines a stage's tooltip adds below its info: the people it is made of,
// as GA4 event counts (labelled as events, not people), and the split of its count.
export function stageNotes(key, detail, count) {
  const d = detail || {};
  const ev = d.events;
  if (count == null) return [];
  switch (key) {
    case "visitors": return d.sessions == null ? [] : [`Sessions: ${fmtCount(d.sessions)}.`];
    case "engaged": return ev ? [`${EVENTS_NOTE}: ${listEvents(ev, ["industryEngaged", "walkthroughs", "calculatorUses", "downloads"])}.`] : [];
    case "tools": return ev ? [`${EVENTS_NOTE}: ${listEvents(ev, ["walkthroughs", "calculatorUses", "downloads"])}.`] : [];
    case "leads": return [
      ...(ev ? [`Demo requests: ${fmtCount(ev.demoRequests)} (${EVENTS_NOTE}).`] : []),
      ...(d.otherLeads ? [`${fmtCount(d.otherLeads)} other ${d.otherLeads === 1 ? "lead" : "leads"} (not from the website) ${d.otherLeads === 1 ? "is" : "are"} not in the funnel.`] : []),
    ];
    case "aceCreated": return d.ace ? [`Open ${fmtCount(d.ace.open)} · won ${fmtCount(d.ace.won)} · lost ${fmtCount(d.ace.lost)}.`] : [];
    default: return [];
  }
}

// The funnel as the page draws it: per stage the count (null when a filter
// can't be applied to it), the % of the previous stage, the % of the top, and,
// when compare is on, the previous period's count and the change. Every step is
// a subset of the one above, so neither rate can pass 100%: where the sources
// still make a step larger (GA4 sampling and rounding, or two sources counting
// separately) the rate is capped at 100% and the row is flagged (`over`).
function rates(stages, counts) {
  const top = counts[STAGES[0].key];
  return stages.map((s, i) => {
    const count = counts[s.key];
    const base = s.money || i === 0 ? null : counts[STAGES[i - 1].key];
    const over = count != null && base != null && count > base ? { count, base } : null;
    return { count, base, over, fromPrev: base == null ? null : cap(pct(count, base)), ofTop: s.money ? null : i === 0 ? (count == null ? null : 100) : cap(pct(count, top)) };
  });
}
export function overNote(over) {
  return over ? `More than the step above (${fmtCount(over.count)} against ${fmtCount(over.base)}): the sources count separately, so GA4 sampling or rounding can push a step over. The rate is shown as 100%.` : "";
}
export function buildFunnel(f, data) {
  const range = { from: f.from, to: f.to };
  const cur = stageCounts(f, range, data);
  const prevRange = f.compare ? previousRange(f.from, f.to) : null;
  const prev = prevRange ? stageCounts(f, prevRange, data) : null;
  const curRates = rates(STAGES, cur.counts);
  const prevRates = prev ? rates(STAGES, prev.counts) : null;
  const stages = STAGES.map((s, i) => {
    const r = curRates[i];
    const notes = [...stageNotes(s.key, cur.detail, r.count), ...(r.over ? [overNote(r.over)] : [])];
    const row = { key: s.key, label: s.label, source: s.source, info: cur.info[s.key] || s.info, notes, unapplied: cur.unapplied[s.key] || null, money: !!s.money, count: r.count, fromPrev: r.fromPrev, ofTop: r.ofTop, over: r.over, width: 0 };
    if (s.money) { row.currency = cur.currency; row.fundingUsed = cur.fundingUsed; }
    if (prev) {
      const p = prevRates[i];
      row.prev = { count: p.count, fromPrev: p.fromPrev, ofTop: p.ofTop };
      row.change = r.count == null || p.count == null ? null
        : { count: r.count - p.count, countPct: pct(r.count - p.count, p.count), points: r.fromPrev == null || p.fromPrev == null ? null : r.fromPrev - p.fromPrev };
    }
    return row;
  });
  // Bar width: log-ish scale would hide drop-off, so it is each stage's share of
  // the widest counted stage, floored so a tiny stage is still a visible bar.
  // Revenue is an amount, not a count, so it is not on the counts' scale: its
  // bar is as wide as the Won bar it follows (or the narrowest bar).
  // A stage that can't be filtered (null) has no bar.
  const counted = stages.filter((s) => !s.money);
  const max = Math.max(...counted.map((s) => s.count || 0), 0);
  for (const s of counted) s.width = max > 0 && s.count != null ? Math.max(6, Math.round((s.count / max) * 100)) : 0;
  for (const s of stages) if (s.money) s.width = s.count > 0 ? Math.max(6, (counted[counted.length - 1] || {}).width || 0) : 0;
  // Nothing matches only when every stage is a real 0: a "–" stage is drawn so its tooltip can say why.
  const empty = stages.every((s) => s.count === 0);
  return { stages, empty, prevRange, hasWebData: cur.webRows > 0, hasAceData: (data.ace || []).length > 0, hasExportData: (data.web || []).some((r) => r.source === "pc-export") };
}

// ── Paid acquisition card (ticket MWRXUX47SRq2J69GoYnu) ────────────────────
// Ad impressions and click-throughs are not funnel steps (most visitors never
// saw an ad), so they sit in a Paid card above the funnel with the CTR and the
// paid visitors: GA4 users on the Google Ads channel, who are among the funnel's
// Visitors. Same rule as the stages: a filter a metric's source can't apply
// (Google Ads and GA4's channel rows have no industry) shows "–", never a 0.
export const PAID = [
  { key: "impressions", label: "Impressions", info: "Times a Personalisation Hub ad was shown (Google Ads, through the account linked to GA4)." },
  { key: "clicks", label: "Clicks", info: "Clicks on those ads (Google Ads)." },
  { key: "ctr", label: "CTR", rate: true, info: "Click-through rate: clicks as a share of impressions." },
  { key: "paidVisitors", label: "Paid visitors", info: "Visitors who arrived through Google Ads (GA4 users on the Google Ads channel). They are among the funnel's Visitors." },
];
export function paidCounts(f, range, data) {
  const adsMissing = unappliedFilters("google-ads", f), siteMissing = unappliedFilters("ga4-site", f);
  let impressions = adsMissing.length ? null : 0, clicks = impressions, paidVisitors = siteMissing.length ? null : 0;
  for (const r of data.web || []) {
    if (!inRange(r.date, range.from, range.to) || !webMatches(r, f)) continue;
    if (r.source === "google-ads" && impressions !== null) { impressions += num(r.impressions); clicks += num(r.clicks); }
    else if (r.source === "ga4-site" && paidVisitors !== null && eq(r.channel, "Google Ads")) paidVisitors += num(r.users);
  }
  const ads = adsMissing.length ? unappliedInfo("google-ads", adsMissing) : null;
  return {
    values: { impressions, clicks, ctr: pct(clicks, impressions), paidVisitors },
    info: { impressions: ads, clicks: ads, ctr: ads, paidVisitors: siteMissing.length ? unappliedInfo("ga4-site", siteMissing) : null },
  };
}
export function buildPaid(f, data) {
  const cur = paidCounts(f, { from: f.from, to: f.to }, data);
  const prevRange = f.compare ? previousRange(f.from, f.to) : null;
  const prev = prevRange ? paidCounts(f, prevRange, data) : null;
  const metrics = PAID.map((m) => {
    const value = cur.values[m.key];
    const row = { key: m.key, label: m.label, rate: !!m.rate, value, info: cur.info[m.key] || m.info };
    if (prev) {
      const p = prev.values[m.key];
      row.prev = p;
      row.change = value == null || p == null ? null : m.rate ? { count: value - p, countPct: null, points: true } : { count: value - p, countPct: pct(value - p, p) };
    }
    return row;
  });
  return { metrics, prevRange };
}

// ── Headline cards (Apple-style layout, ticket pBLrPIJ6NoXQO5arTg3z) ───────
// Up to four big numbers above the funnel: Visitors, Leads, ACE opportunities,
// Revenue. Each follows the stages' rule: a filter its source can't apply makes
// it null ("–", the tooltip names the filter), never a silent 0.
export const HEADLINES = [
  { key: "visitors", label: "Visitors", info: "Unique visitors to personalisationhub.com (GA4 users for the whole site, imported daily)." },
  { key: "leads", label: "Leads", info: "Leads created in the period (console Leads; test and archived leads are left out). Campaign comes from the company's Prospects (TAM) record, so a lead with none drops out under a campaign filter." },
  { key: "ace", label: "ACE opportunities", info: "AWS ACE opportunities created in the period (console, from Partner Central)." },
  { key: "revenue", label: "Revenue", money: true, info: STAGES.find((s) => s.key === "revenue").info },
];

// One record per lead, with what the filters need (as joinOpportunities): its own
// industry, country, company, channel and content, campaigns from its prospect.
// leads: normalised leads (leads-core.js normaliseLead).
export function joinLeads(leads, prospects) {
  const byId = new Map(), byName = new Map();
  for (const p of prospects || []) {
    if (p.id) byId.set(p.id, p);
    const k = normName(p.name); if (k && !byName.has(k)) byName.set(k, p);
  }
  return (leads || []).map((l) => {
    const c = l.company || {};
    const p = (l.prospectId && byId.get(l.prospectId)) || byName.get(normName(c.name)) || null;
    return {
      id: String(l.id || ""),
      company: String(c.name || ""),
      day: l.createdAtMs ? dayOfInstant(new Date(l.createdAtMs)) : "",
      industry: String(c.industry || l.sourceIndustry || (p && p.industry) || ""),
      country: String((c.countries && c.countries[0]) || (p && (p.country || p.hqCountry)) || ""),
      channel: channelOf(l.source),
      campaigns: p && Array.isArray(p.campaigns) ? p.campaigns : [],
      content: String(l.sourceLabel || l.sourcePage || ""),
      website: isWebsiteLead(l),
    };
  });
}

// Which source the Visitors card reads: the site total, or (as Site visits does)
// the industry pages' users under an Industry or "Industry page" filter.
export function visitorsSource(f) {
  if (f.industry) return { source: "ga4-industry-users", info: "People who viewed this industry's pages (GA4 users per industry, imported daily), not the whole site." };
  if (eq(f.content, INDUSTRY_PAGE)) return { source: "ga4-industry-total", info: "People who viewed any industry page (GA4 users over every industry page, imported daily), not the whole site." };
  return { source: "ga4-total", info: null };
}

// The four figures for one range. data: { web, ace, leads } (leads from joinLeads).
export function headlineCounts(f, range, data) {
  const st = stageCounts(f, range, data);
  const vs = visitorsSource(f);
  const vMissing = unappliedFilters(vs.source, f);
  let visitors = vMissing.length ? null : 0;
  if (visitors !== null) for (const r of data.web || []) if (r.source === vs.source && inRange(r.date, range.from, range.to) && webMatches(r, f)) visitors += num(r.users);
  const lMissing = unappliedFilters("leads", f);
  let leads = lMissing.length ? null : 0;
  if (leads !== null) for (const l of data.leads || []) if (inRange(l.day, range.from, range.to) && aceMatches(l, f)) leads++;
  return {
    values: { visitors, leads, ace: st.counts.aceCreated, revenue: st.counts.revenue },
    info: {
      visitors: vMissing.length ? unappliedInfo(vs.source, vMissing) : vs.info,
      leads: lMissing.length ? unappliedInfo("leads", lMissing) : null,
      ace: st.unapplied.aceCreated ? st.info.aceCreated : null,
      revenue: st.unapplied.revenue ? st.info.revenue : null,
    },
    currency: st.currency,
  };
}

// The days of a range, oldest first; [] when either end is open or it is longer than a year.
export function rangeDays(from, to, max = 366) {
  const n = daysBetween(from, to);
  if (n < 1 || n > max) return [];
  return Array.from({ length: n }, (_, i) => addDays(from, i));
}

// The cards as the page draws them: value, the previous period's value and the
// change when Compare is on, and one value per day for the sparkline.
export function buildHeadlines(f, data) {
  const range = { from: f.from, to: f.to };
  const cur = headlineCounts(f, range, data);
  const prevRange = f.compare ? previousRange(f.from, f.to) : null;
  const prev = prevRange ? headlineCounts(f, prevRange, data) : null;
  // Per day: bucket every record once, then count each day's own bucket.
  const days = rangeDays(f.from, f.to);
  const buckets = new Map(days.map((d) => [d, { web: [], ace: [], leads: [] }]));
  if (days.length) {
    for (const r of data.web || []) { const b = buckets.get(r.date); if (b) b.web.push(r); }
    for (const o of data.ace || []) { const b = buckets.get(o.day); if (b) b.ace.push(o); }
    for (const l of data.leads || []) { const b = buckets.get(l.day); if (b) b.leads.push(l); }
  }
  const perDay = days.map((d) => headlineCounts(f, { from: d, to: d }, buckets.get(d)).values);
  const cards = HEADLINES.map((h) => {
    const value = cur.values[h.key];
    const card = { key: h.key, label: h.label, money: !!h.money, currency: cur.currency, value, info: cur.info[h.key] || h.info, series: value == null ? [] : perDay.map((v) => v[h.key] || 0) };
    if (prev) {
      const p = prev.values[h.key];
      card.prev = p;
      card.change = value == null || p == null ? null : { count: value - p, countPct: pct(value - p, p) };
    }
    return card;
  });
  return { cards, prevRange };
}

// ── Header controls ────────────────────────────────────────────────────────
export const RANGE_PRESETS = [["7d", "7D"], ["30d", "30D"], ["90d", "90D"], ["month", "MTD"], ["custom", "Custom"]];
// The applied filters as removable chips, in the Filter sheet's order: [{key, label, value}].
export function activeFilterChips(f) {
  return FILTER_KEYS.filter((k) => String((f && f[k]) || "").trim()).map((k) => ({ key: k, label: FILTER_LABELS[k], value: String(f[k]).trim() }));
}
// A sparkline's polyline points in a w x h box; "" for fewer than two values.
export function sparkPoints(series, w = 100, h = 28) {
  const xs = (series || []).map((v) => (typeof v === "number" && Number.isFinite(v) ? v : 0));
  if (xs.length < 2) return "";
  const max = Math.max(...xs), min = Math.min(...xs);
  const span = max - min || 1;
  return xs.map((v, i) => `${Math.round((i / (xs.length - 1)) * w * 10) / 10},${Math.round((h - 1 - ((v - min) / span) * (h - 2)) * 10) / 10}`).join(" ");
}

// ── Filter options (from what exists, so a choice always has data behind it) ──
export function filterOptions(data, prospects) {
  const set = (xs) => [...new Set(xs.map((x) => String(x || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const web = data.web || [], ace = data.ace || [];
  return {
    industry: set([...web.map((r) => r.industry), ...ace.map((o) => o.industry), ...(prospects || []).map((p) => p.industry)]),
    channel: CHANNELS,
    campaign: set([...web.map((r) => r.campaign), ...(prospects || []).flatMap((p) => p.campaigns)]),
    adGroup: set(web.flatMap((r) => [r.adGroup, r.creative])),
    company: set([...(prospects || []).map((p) => p.name), ...ace.map((o) => o.company), ...web.map((r) => r.company)]),
    country: set([...web.map((r) => r.country), ...ace.map((o) => o.country), ...(prospects || []).map((p) => p.country)]),
    content: set([...web.map((r) => r.content), ...ace.map((o) => o.content)]),
  };
}

// A funnelDaily document -> a clean row.
export function normaliseWebRow(id, d) {
  const x = d || {};
  const s = (v) => String(v == null ? "" : v).trim();
  return {
    id, date: dayOfInstant(s(x.date)), channel: s(x.channel), campaign: s(x.campaign), adGroup: s(x.adGroup), creative: s(x.creative),
    industry: s(x.industry), country: s(x.country), content: s(x.content), company: s(x.company),
    impressions: num(x.impressions), clicks: num(x.clicks), visits: num(x.visits), users: num(x.users), demoRequests: num(x.demoRequests), downloads: num(x.downloads),
    calculatorUses: num(x.calculatorUses), industryEngaged: num(x.industryEngaged), walkthroughs: num(x.walkthroughs),
    // People per step (ga4-events): null on a row from before the ingest counted them, so the step reads "–", not 0.
    engagedUsers: x.engagedUsers == null ? null : num(x.engagedUsers), toolUsers: x.toolUsers == null ? null : num(x.toolUsers),
    source: s(x.source), aceId: s(x.aceId), currency: s(x.currency).toUpperCase().slice(0, 3),
    attributedRevenue: num(x.attributedRevenue), marketplaceRevenue: num(x.marketplaceRevenue), fundingUsed: num(x.fundingUsed),
  };
}

// ── Ingest status (consoleConfig/funnelIngest, written by functions/funnel-ingest.js) ──
// What the pages show about the data behind the funnel: when it was last
// updated and which sources failed on the last run, so a broken credential
// reads as a flagged failure rather than a silent 0.
const SOURCE_NAMES = { "ga4-total": "GA4", "ga4-site": "GA4", "ga4-industry": "GA4", "ga4-industry-total": "GA4", "ga4-industry-users": "GA4", "ga4-events": "GA4", "google-ads": "Google Ads", leads: "Leads", ace: "ACE", "pc-export": "Partner Central export" };
const isoMs = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : 0;
};
// Why GA4 refused, from its error text ("no-access", "api-disabled", or ""), the same
// rule as functions/funnel-ingest.js ga4AccessProblem: for a status written before
// the ingest recorded `ga4Access` itself.
export function ga4AccessProblemOf(error) {
  const msg = String(error || "");
  if (!/\b403\b/.test(msg)) return "";
  if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured|API has not been enabled/i.test(msg)) return "api-disabled";
  if (/sufficient permissions|permission|PERMISSION_DENIED/i.test(msg)) return "no-access";
  return "";
}
const GA4_READ_SOURCES = ["ga4-total", "ga4-site", "ga4-industry", "ga4-industry-total", "ga4-industry-users", "ga4-events", "google-ads"];
export function ingestStatusView(status) {
  const st = status && typeof status === "object" ? status : null;
  if (!st || !st.lastRunAt) return { known: false, updatedAt: 0, failures: [], flagged: false };
  const sources = st.sources && typeof st.sources === "object" ? st.sources : {};
  // Last updated: the newest success of any GA4 source (the site's own data), else of anything.
  const okAt = (keys) => Math.max(0, ...keys.map((k) => isoMs(sources[k] && sources[k].lastSuccessAt)));
  const ga4Keys = Object.keys(sources).filter((k) => k.startsWith("ga4"));
  const updatedAt = okAt(ga4Keys) || okAt(Object.keys(sources)) || isoMs(st.lastSuccessAt);
  const byName = new Map();
  for (const [key, v] of Object.entries(sources)) {
    if (!v || v.ok !== false) continue;
    const name = SOURCE_NAMES[key] || key;
    if (!byName.has(name)) byName.set(name, { name, error: String(v.error || ""), lastSuccessAt: isoMs(v.lastSuccessAt) });
  }
  const failures = [...byName.values()];
  // The Partner Central export: "not set up yet" (no bucket configured) is a
  // neutral state, not a failure; once set up, when its newest export was read.
  const pc = sources["pc-export"] || null;
  const pcExport = !pc ? null : { notSetUp: pc.notSetUp === true, ok: pc.ok !== false, exportedAt: isoMs(pc.exportedAt), lastSuccessAt: isoMs(pc.lastSuccessAt) };
  // GA4 refused on access (Google Ads is read through GA4, so it fails with it): who
  // needs which access. The ingest records it (`ga4Access`); an older status is read
  // from the sources' errors, without the account.
  const ga = st.ga4Access && typeof st.ga4Access === "object" ? st.ga4Access : null;
  const fromErrors = GA4_READ_SOURCES.map((k) => sources[k]).filter((v) => v && v.ok === false).map((v) => ga4AccessProblemOf(v.error)).find(Boolean) || "";
  const problem = ga ? (ga.ok === false ? String(ga.problem || "") || fromErrors : "") : fromErrors;
  const ga4Access = !problem ? null : {
    problem,
    serviceAccount: String((ga && ga.serviceAccount) || ""),
    propertyId: String((ga && ga.propertyId) || ""),
    project: String((ga && ga.project) || ""),
    lastSuccessAt: okAt(GA4_READ_SOURCES),
  };
  return { known: true, updatedAt, failures, flagged: failures.length > 0, pcExport, ga4Access };
}
// Where to fix a GA4 access problem: the property's access management, or the
// Data API's page in the Google Cloud console.
export function ga4AccessLinks(access) {
  const a = access || {};
  const prop = /^\d+$/.test(a.propertyId || "") ? a.propertyId : "";
  const proj = /^[a-z][a-z0-9-]{4,29}$/.test(a.project || "") ? a.project : "";
  return {
    propertyAccess: prop ? `https://analytics.google.com/analytics/web/#/p${prop}/admin/suiteusermanagement/property` : "https://analytics.google.com/analytics/web/",
    enableApi: `https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com${proj ? `?project=${proj}` : ""}`,
  };
}
// "19 Nov 2026, 06:10" in the viewer's own locale and time zone; "never" for 0.
export function fmtUpdated(ms) {
  return ms ? new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "never";
}
// One plain sentence naming the failed sources, for the page's status line and the Dashboard tooltip.
export function ingestFailureText(view) {
  if (!view || !view.flagged) return "";
  const ga = view.ga4Access;
  // An access problem replaces the GA4 and Google Ads lines with what to do about it.
  const access = !ga ? "" : ga.problem === "api-disabled"
    ? `GA4 didn't update: the Google Analytics Data API is turned off${ga.project ? ` for Google Cloud project ${ga.project}` : ""}. Enable it and the data follows within the hour; last good update ${fmtUpdated(ga.lastSuccessAt)}.`
    : `GA4 didn't update: ${ga.serviceAccount ? `the service account ${ga.serviceAccount}` : "the console's service account"} has no access to GA4 property ${ga.propertyId || "(not recorded)"}. Add it as a Viewer in the property's access management and the data follows within the hour; last good update ${fmtUpdated(ga.lastSuccessAt)}.`;
  const rest = (ga ? view.failures.filter((f) => f.name !== "GA4" && f.name !== "Google Ads") : view.failures);
  return [access, ...rest.map((f) => `${f.name} didn't update${f.error ? ` (${f.error})` : ""}; last good update ${fmtUpdated(f.lastSuccessAt)}.`)].filter(Boolean).join(" ");
}

// ── Formatting ─────────────────────────────────────────────────────────────
// A count, or "–" for a stage a filter can't be applied to (null).
export const fmtCount = (n) => (n == null ? "–" : new Intl.NumberFormat("en-GB").format(n));
// An amount in its currency, whole units ("US$12,400" style per the viewer's locale; en-GB gives "US$12,400").
export function fmtMoney(n, currency = "USD") {
  if (n == null) return "–";
  const cur = /^[A-Z]{3}$/.test(String(currency || "")) ? currency : "USD";
  try { return new Intl.NumberFormat("en-GB", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n || 0); }
  catch { return `${cur} ${fmtCount(Math.round(n || 0))}`; }
}
export function fmtPct(p) { return p == null ? "–" : `${p >= 10 ? Math.round(p) : Number(p.toFixed(1))}%`; }
export function fmtChange(c, currency) {
  if (!c) return "";
  const sign = c.count > 0 ? "+" : c.count < 0 ? "−" : "";
  const pc = c.countPct == null ? "" : ` (${c.countPct > 0 ? "+" : c.countPct < 0 ? "−" : ""}${Math.abs(c.countPct).toFixed(0)}%)`;
  return `${sign}${currency ? fmtMoney(Math.abs(c.count), currency) : fmtCount(Math.abs(c.count))}${pc}`;
}
// A day as the viewer reads it, in their own locale and time zone.
export function fmtDay(day) { const d = parseDay(day); return d ? d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : ""; }
