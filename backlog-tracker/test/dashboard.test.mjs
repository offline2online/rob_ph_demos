// Dashboard (#dashboard): the KPI rules in public/js/dashboard-core.js.
// Days are the viewer's local days, so every instant here is built with the
// local Date constructor, never a UTC string.
import assert from "node:assert";
import { localDayRange, trend, fmtWait, leadsKpi, leadSourceGroup, funnelKpi, needsPersonKpi, draftsKpi, resolvedKpi, isWebsiteLead, lastDays, dailyCounts, sparklinePoints, trendShort, tileStatus, rowEnd, drillRows, drillHash, parseDrill, DRILL_LISTS } from "../public/js/dashboard-core.js";
import { normaliseTicket, queueCounts, INBOXES } from "../public/js/support-core.js";

const at = (d, h = 12, m = 0) => new Date(2026, 10, d, h, m).getTime(); // November 2026, local
const NOW = at(17, 9, 30);

// ── Local days ────────────────────────────────────────────────────────────
const y = localDayRange(1, NOW);
assert.strictEqual(y.day, "2026-11-16", "yesterday is the local day before today");
assert.strictEqual(y.from, new Date(2026, 10, 16).getTime());
assert.strictEqual(y.to, new Date(2026, 10, 17).getTime(), "the range ends at local midnight");
assert.strictEqual(localDayRange(2, NOW).day, "2026-11-15");
assert.strictEqual(localDayRange(1, at(1, 0, 5)).day, "2026-10-31", "a month boundary");

// ── Formatting ────────────────────────────────────────────────────────────
assert.deepStrictEqual(trend(5, 3), { dir: "up", delta: 2, text: "+2 vs the day before" });
assert.strictEqual(trend(1, 4).dir, "down");
assert.strictEqual(trend(1, 4).text, "−3 vs the day before");
assert.strictEqual(trend(0, 0).text, "Same as the day before");
assert.strictEqual(trend(9, 4, "the 7 days before").text, "+5 vs the 7 days before", "a weekly figure names what it is compared with");
assert.strictEqual(fmtWait(3 * 3600000 + 5 * 60000), "3h");
assert.strictEqual(fmtWait(50 * 3600000), "2d 2h");
assert.strictEqual(fmtWait(30000), "just now");

// ── Leads ─────────────────────────────────────────────────────────────────
const leads = [
  { id: "1", company: { name: "Burger Co", industry: "QSR", countries: ["Australia"] }, stage: "lead", createdAt: at(16, 9), source: "Website form" },
  { id: "2", leadType: "operator", contacts: [{ name: "Sam Jones" }], operator: { region: "Thailand", networkIndustry: "Malls" }, stage: "applied", createdAt: at(16, 18), sourcePage: "/run-your-own-rmn/" },
  { id: "3", company: { name: "Grocer Ltd", industry: "Grocery", countries: ["United Kingdom"] }, stage: "demo", createdAt: at(12, 11), source: "Partner referral", stageChangedAt: at(13, 9) },
  { id: "4", company: { name: "Test Co" }, createdAt: at(16, 11), test: true },
  { id: "5", company: { name: "Gone Ltd" }, createdAt: at(16, 11), archivedAt: at(16, 12) },
  { id: "6", company: { name: "Old Co" }, stage: "hot-lead", createdAt: at(5, 11), history: [{ kind: "note", by: "ana@ph.example", at: new Date(at(6, 9)).toISOString() }] },
  { id: "7", company: { name: "Won Co" }, stage: "closed-won", createdAt: at(1, 11) },
  { id: "8", company: { name: "Lost Co" }, stage: "closed-lost", createdAt: at(2, 11) },
  { id: "9", company: { name: "Called Co", industry: "QSR", countries: ["Australia"] }, stage: "lead", createdAt: at(15, 11), source: "Manual", history: [{ kind: "note", by: "ben@ph.example", at: new Date(at(15, 12)).toISOString() }] },
];
const lk = leadsKpi(leads, NOW);
assert.strictEqual(lk.value, 4, "new in the last 7 days (1, 2, 3, 9); test and archived leads are not counted");
assert.strictEqual(lk.prev, 1, "Old Co, in the 7 days before");
assert.strictEqual(lk.yesterday, 2);
assert.strictEqual(lk.trend.text, "+3 vs the 7 days before");
assert.deepStrictEqual(lk.series, [0, 0, 1, 0, 0, 1, 2]);
assert.deepStrictEqual(lk.pipeline.map((p) => [p.label, p.count, p.reached, p.conversionPct]), [
  ["Lead", 2, 5, null], ["Hot Lead", 1, 3, 60], ["Demo", 1, 2, 67], ["Post-demo", 0, 1, 50], ["Closed Won", 1, 1, 100],
], "companies at each stage now, how many reached it, and the conversion from the stage before (Lost and operators left out)");
assert.deepStrictEqual(lk.needsAction.stale, ["Old Co"], "open with no activity for 7 days");
assert.deepStrictEqual(lk.needsAction.notContacted, ["Burger Co", "Sam Jones"], "first stage and nobody but the website has touched it");
assert.deepStrictEqual(lk.bySource.map((g) => [g.name, g.count, g.leads]), [["Network operator", 1, ["Sam Jones"]], ["Other", 1, ["Called Co"]], ["Partner", 1, ["Grocer Ltd"]], ["Website", 1, ["Burger Co"]]]);
assert.deepStrictEqual(lk.byIndustry.map((g) => [g.name, g.count]), [["QSR", 2], ["Grocery", 1], ["Malls", 1]]);
assert.deepStrictEqual(lk.byMarket.map((g) => [g.name, g.count]), [["Australia", 2], ["Thailand", 1], ["United Kingdom", 1]]);
assert.strictEqual(leadSourceGroup({ source: "AWS Marketplace" }), "Partner");
assert.ok(isWebsiteLead(leads[0]) && isWebsiteLead(leads[1]) && !isWebsiteLead(leads[2]));
assert.strictEqual(tileStatus("leads", lk).level, "warn", "amber while a lead needs action");
assert.strictEqual(tileStatus("leads", leadsKpi([], NOW)).level, "ok", "a quiet week is not a fault");

// ── Conversion funnel ─────────────────────────────────────────────────────
const rows = [
  { date: "2026-11-16", visits: 400, industry: "", demoRequests: 0, downloads: 0 },
  { date: "2026-11-16", visits: 120, industry: "Grocery", demoRequests: 3, downloads: 2 },
  { date: "2026-11-16", visits: 80, industry: "QSR", demoRequests: 1, downloads: 4 },
  { date: "2026-11-16", visits: 90, industry: "Grocery", demoRequests: 0, downloads: 0 },
  // The same weekday a week before: the 7 days before.
  { date: "2026-11-09", visits: 500, industry: "" },
];
const fk = funnelKpi(rows, leads, NOW);
assert.strictEqual(fk.value, 690);
assert.strictEqual(fk.prev, 500);
assert.deepStrictEqual(fk.steps.map((s) => [s.label, s.count, s.dropOff, s.dropOffPct]), [
  ["Unique visitors", 690, null, null],
  ["Industry page", 290, 400, 58],
  ["Walkthrough or calculator", 10, 280, 97],
  ["Lead", 2, 8, 80],
  ["Opportunity", 0, 2, 100],
], "the 7 days' funnel; with no ACE rows, opportunities are the week's website leads now at Demo or beyond");
assert.strictEqual(fk.biggestDrop.label, "Opportunity", "the biggest drop-off is flagged");
assert.strictEqual(fk.steps.filter((x) => x.biggest).length, 1);
assert.strictEqual(fk.conversionPct, 0.3, "visitor to lead: 2 of 690");
assert.strictEqual(fk.trend.text, "+190 vs the 7 days before");
assert.deepStrictEqual(fk.industries.map((x) => [x.name, x.count]), [["Grocery", 210], ["QSR", 80]], "industries ranked by visitors, peak first");
assert.strictEqual(funnelKpi([{ date: "2026-11-16", visits: 10, users: 7 }], [], NOW).value, 7, "GA4's user count wins when the ingest sends one");
assert.strictEqual(funnelKpi([], [], NOW).hasData, false);
// Rows from the ingest (functions/funnel-ingest.js) carry a source: unique visitors are the
// day's GA4 total (users are not additive across slices), industry page visitors come from
// real /industries/* page views, and walkthrough or calculator from the GA4 key events.
const ing = [
  { date: "2026-11-16", source: "ga4-total", users: 300 },
  { date: "2026-11-16", source: "ga4-site", country: "UK", visits: 250, users: 200 },
  { date: "2026-11-16", source: "ga4-site", country: "AU", visits: 150, users: 130 },
  { date: "2026-11-16", source: "ga4-industry", industry: "Telco", country: "UK", pageViews: 90, users: 60 },
  { date: "2026-11-16", source: "ga4-industry", industry: "Grocery", country: "UK", pageViews: 140, users: 70 },
  { date: "2026-11-16", source: "ga4-events", industry: "Telco", walkthroughs: 9, calculatorUses: 2, demoRequests: 1, downloads: 3, leadForms: 4 },
  { date: "2026-11-16", source: "google-ads", impressions: 5000, clicks: 150 },
  { date: "2026-11-16", source: "leads", industry: "Telco", leads: 3 },
  { date: "2026-11-09", source: "ga4-total", users: 250 },
  { date: "2026-11-09", source: "ga4-site", country: "UK", users: 190, channel: "Organic" },
  { date: "2026-11-09", source: "ga4-industry-users", industry: "Telco", users: 10 },
  { date: "2026-11-14", source: "ace", industry: "Telco", aceCreated: 1 },
];
const ik = funnelKpi(ing, leads, NOW);
assert.strictEqual(ik.value, 300, "unique visitors are GA4's total users for the day");
assert.strictEqual(ik.prev, 250);
assert.deepStrictEqual(ik.steps.map((s) => s.count), [300, 130, 15, 2, 1], "opportunities are ACE opportunities created when the ingest has them");
assert.strictEqual(ik.oppsFrom, "ace");
assert.deepStrictEqual(ik.markets.map((x) => [x.name, x.count, x.change]), [["UK", 200, 10], ["AU", 130, 130]], "markets by visitors with the change on the week before");
assert.deepStrictEqual([ik.topMarket.name, ik.topIndustry.name], ["AU", "Grocery"], "top movers: the biggest growth on the week before");
assert.deepStrictEqual(ik.industries.map((x) => [x.name, x.count]), [["Grocery", 70], ["Telco", 60]]);
assert.strictEqual(funnelKpi(ing.filter((r) => r.source !== "ga4-total"), [], NOW).value, 330, "no total row: the site slices' users");
// Review of T6f4GeJZGg0OgntUpzPq: one visitor who viewed two industries is one Industry page
// visitor. The step is GA4's de-duplicated ga4-industry-total, never a sum of per-industry users,
// and never more than unique visitors; the list reads ga4-industry-users.
const two = [
  { date: "2026-11-16", source: "ga4-total", users: 1 },
  { date: "2026-11-16", source: "ga4-industry", industry: "Retail", country: "UK", pageViews: 1, users: 1 },
  { date: "2026-11-16", source: "ga4-industry", industry: "Banking", country: "UK", pageViews: 1, users: 1 },
];
const twoOld = funnelKpi(two, [], NOW);
assert.strictEqual(twoOld.steps[1].count, 1, "older rows without ga4-industry-total: capped at unique visitors");
const twoNew = funnelKpi([...two,
  { date: "2026-11-16", source: "ga4-industry-total", users: 1 },
  { date: "2026-11-16", source: "ga4-industry-users", industry: "Retail", users: 1 },
  { date: "2026-11-16", source: "ga4-industry-users", industry: "Banking", users: 1 },
], [], NOW);
assert.deepStrictEqual(twoNew.steps.slice(0, 2).map((s) => [s.count, s.dropOff]), [[1, null], [1, 0]]);
assert.deepStrictEqual(twoNew.industries.map((x) => [x.name, x.count]), [["Banking", 1], ["Retail", 1]]);
const ik2 = funnelKpi([...ing, { date: "2026-11-16", source: "ga4-industry-total", users: 110 },
  { date: "2026-11-16", source: "ga4-industry-users", industry: "Telco", users: 60 }, { date: "2026-11-16", source: "ga4-industry-users", industry: "Grocery", users: 65 }], leads, NOW);
assert.strictEqual(ik2.steps[1].count, 110, "the Industry page step is GA4's de-duplicated users, not 60 + 70");
assert.deepStrictEqual(ik2.industries.map((x) => [x.name, x.count]), [["Grocery", 65], ["Telco", 60]], "the industry list reads ga4-industry-users");
assert.deepStrictEqual(tileStatus("funnel", { hasData: true, dataNotUpdated: true }), { level: "alert", reason: "Data not updated" }, "a failed ingest turns the tile red");
assert.strictEqual(tileStatus("funnel", { hasData: true }).level, "ok");

// ── Support: Needs a person, AI drafts to approve, Resolved & automation ──
// All three of the Support Inbox (support@) only, on its own queues.
const t = (id, o) => normaliseTicket(id, { subject: `Ticket ${id}`, customerName: `Customer ${id}`, createdAt: at(15, 8), lastMessageAt: at(16, 9), ...o });
const tickets = [
  // Needs a person: the wait runs from the customer's last email, not from a later note or event.
  t("1", { status: "open", needsHuman: true, lastInboundAt: at(17, 7, 30), lastMessageAt: at(17, 7, 30) }),
  t("2", { status: "open", needsHuman: true, lastInboundAt: at(16, 9, 30), lastMessageAt: at(17, 8) }),
  // AI drafts to approve.
  t("3", { status: "open", aiDraft: { text: "Hello", confidence: 0.62, answerable: true }, lastInboundAt: at(16, 20) }),
  t("15", { status: "open", aiDraft: { text: "Hi", confidence: 0.91, answerable: true }, lastInboundAt: at(17, 9) }),
  // Automated & not about PH: neither queue.
  t("7", { status: "open", automated: "noreply", lastMessageAt: at(17, 6) }),
  // Resolved yesterday: by the AI alone, by the AI after a person stepped in, by a person.
  t("4", { status: "resolved", resolvedAt: at(16, 8), resolvedBy: "ai" }),
  t("5", { status: "resolved", resolvedAt: at(16, 16), resolvedBy: "ai", humanInvolved: true }),
  t("6", { status: "resolved", resolvedAt: at(16, 17), resolvedBy: "ana@ph.example" }),
  t("10", { status: "resolved", resolvedAt: at(15, 17), resolvedBy: "ai" }),
  t("11", { status: "resolved", resolvedAt: at(17, 8), resolvedBy: "ai" }),
  // FAQ gaps in the last 30 days: a draft the Help Centre couldn't answer, or triage saying so.
  t("12", { status: "open", needsHuman: true, triageReason: "The help centre doesn't answer this.", createdAt: at(14, 9), lastInboundAt: at(14, 9) }),
  t("13", { status: "pending", aiDraft: { text: "Maybe", confidence: 0.3, answerable: false }, createdAt: at(16, 9) }),
  t("16", { status: "pending", triageReason: "The help centre doesn't answer this.", createdAt: at(1, 9) - 20 * 24 * 3600000 }),
  t("17", { status: "spam", triageReason: "The help centre doesn't answer this.", createdAt: at(16, 9) }),
  // Hello and Aidan are separate inboxes: never counted.
  t("8", { status: "open", needsHuman: true, inboxes: ["hello"], lastInboundAt: at(14, 9) }),
  t("9", { status: "resolved", resolvedAt: at(16, 9), resolvedBy: "ai", inboxes: ["aidan"] }),
  t("18", { status: "open", aiDraft: { text: "x", confidence: 0.99 }, inboxes: ["hello"] }),
  // Written to support@ and hello@ together: it is in the Support Inbox, so it counts.
  t("14", { status: "open", needsHuman: true, inboxes: ["support", "hello"], lastInboundAt: at(17, 9) }),
];
const np = needsPersonKpi(tickets, NOW);
assert.strictEqual(np.count, 4, "the Needs a person queue of the Support Inbox");
assert.strictEqual(np.count, queueCounts(tickets, "support")["needs-person"], "equals the queue count on the Support Inbox tab");
assert.deepStrictEqual(np.tickets.map((x) => x.id), ["12", "2", "1", "14"], "longest wait first");
assert.strictEqual(np.oldestMs, NOW - at(14, 9));
assert.strictEqual(np.tickets[1].customer, "Customer 2");
assert.strictEqual(tileStatus("person", np).level, "alert", "red when the oldest has waited a day");
assert.strictEqual(tileStatus("person", needsPersonKpi([tickets[0]], NOW)).level, "warn");
assert.deepStrictEqual(needsPersonKpi([], NOW), { count: 0, oldestMs: null, tickets: [] });
// Needs a person is support queries only (j7fSAp4aZO4HGd7iCR3G): an Aidan request whose
// reply came back to support@, and support@ mail that is not about PH, are not counted.
{
  const mixed = [
    t("q", { status: "open", needsHuman: true, inboxes: ["support"], lastInboundAt: at(17, 7) }),
    t("ai", { status: "open", needsHuman: true, inboxes: ["support", "aidan"], aidan: { status: "needs-person", reason: "No skill matches." }, lastInboundAt: at(16, 7) }),
    t("un", { status: "open", needsHuman: true, highValue: true, unrelated: true, inboxes: ["support"], lastInboundAt: at(16, 7) }),
    t("au", { status: "open", needsHuman: true, automated: "noreply", lastInboundAt: at(16, 7) }),
    t("sp", { status: "open", needsHuman: true, spamLikely: true, lastInboundAt: at(16, 7) }),
  ];
  const k = needsPersonKpi(mixed, NOW);
  assert.deepStrictEqual(k.tickets.map((x) => x.id), ["q"], "only the platform query to support@");
  assert.strictEqual(k.count, queueCounts(mixed, "support")["needs-person"], "still equals the Support Inbox tab's queue");
}
const dr = draftsKpi(tickets, NOW, "support");
assert.strictEqual(dr.count, queueCounts(tickets, "support")["ai-drafts"], "equals the AI drafts to approve queue count");
assert.deepStrictEqual(dr.drafts.map((d) => [d.id, d.confidence]), [["15", 0.91], ["3", 0.62]], "each draft with its confidence, most confident first");
assert.strictEqual(dr.high, 1);
assert.strictEqual(tileStatus("drafts", dr).level, "warn");
const rs = resolvedKpi(tickets, NOW, "support");
assert.deepStrictEqual([rs.value, rs.prev, rs.aiCount, rs.aiPct], [3, 1, 1, 33], "resolved yesterday: 4, 5 and 6; only 4 by the AI with no person");
assert.strictEqual(rs.trend.dir, "up");
assert.deepStrictEqual(rs.gaps.map((g) => g.id), ["13", "12"], "the Help Centre couldn't answer, last 30 days, newest first; spam and Hello left out");
assert.strictEqual(resolvedKpi([], NOW).aiPct, null, "nothing resolved: no share");
assert.strictEqual(tileStatus("resolved", rs).level, "ok");
// Inbox filter (ZCNIxvtORgZN0csAlO44): AI drafts to approve and Resolved & automation
// cover every inbox by default; an inbox key narrows them to that inbox.
{
  const all = draftsKpi(tickets, NOW);
  assert.strictEqual(all.inbox, "", "every inbox by default");
  assert.deepStrictEqual(all.drafts.map((d) => d.id), ["18", "15", "3"], "Hello's draft is listed with the Support Inbox's, most confident first");
  assert.deepStrictEqual(all.drafts[0].inboxes, ["hello"], "each draft names its inbox");
  assert.deepStrictEqual(all.drafts[1].inboxes, ["support"], "no inbox recorded: the Support Inbox");
  assert.strictEqual(all.allCount, 3);
  assert.deepStrictEqual(all.byInbox, { support: 2, hello: 1, aidan: 0 }, "the count on each filter choice");
  assert.deepStrictEqual(draftsKpi(tickets, NOW, "hello").drafts.map((d) => d.id), ["18"], "Hello only");
  const aidan = draftsKpi(tickets, NOW, "aidan");
  assert.deepStrictEqual([aidan.count, aidan.allCount, aidan.inbox], [0, 3, "aidan"], "Aidan has none; All still counts every inbox");
  assert.strictEqual(draftsKpi(tickets, NOW, "nowhere").inbox, "", "an unknown inbox is every inbox");
  const ra = resolvedKpi(tickets, NOW);
  assert.deepStrictEqual([ra.value, ra.prev, ra.aiCount, ra.aiPct], [4, 1, 2, 50], "every inbox: 4, 5, 6 and Aidan's 9; 4 and 9 by the AI alone");
  assert.deepStrictEqual([ra.allCount, ra.byInbox], [4, { support: 3, hello: 0, aidan: 1 }]);
  const rAidan = resolvedKpi(tickets, NOW, "aidan");
  assert.deepStrictEqual([rAidan.value, rAidan.prev, rAidan.aiPct, rAidan.gaps.length], [1, 0, 100, 0], "Aidan's figures only");
  assert.deepStrictEqual(resolvedKpi(tickets, NOW, "hello").gaps.map((g) => g.id), ["18"], "the FAQ gaps follow the filter: Hello's unanswerable draft");
  assert.deepStrictEqual(ra.gaps.map((g) => [g.id, g.inboxes]), [["13", ["support"]], ["18", ["hello"]], ["12", ["support"]]], "every inbox's gaps, each naming its inbox");
  // A ticket written to two addresses is in both inboxes' counts.
  const two = [t("x", { status: "open", aiDraft: { text: "x", confidence: 0.5 }, inboxes: ["support", "hello"] })];
  assert.deepStrictEqual([draftsKpi(two, NOW).allCount, draftsKpi(two, NOW).byInbox], [1, { support: 1, hello: 1, aidan: 0 }]);
}

// ── Dashboard v2 (GUI9xPe3CJY3LyMws88m): 7-day series, sparkline, trend, status ──
{
  const days = lastDays(7, NOW);
  assert.strictEqual(days.length, 7);
  assert.strictEqual(days[0].day, "2026-11-10", "the series starts 7 local days back");
  assert.strictEqual(days[6].day, "2026-11-16", "and ends yesterday, never today");
  assert.deepStrictEqual(dailyCounts([at(10, 1), at(16, 23, 59), at(16, 0, 1), at(17, 8), at(9, 12)], 7, NOW), [1, 0, 0, 0, 0, 0, 2], "counts per local day; today and older days are left out");
  assert.strictEqual(sparklinePoints([1]), "", "one point draws nothing");
  const pts = sparklinePoints([0, 5, 10], 96, 28, 2).split(" ").map((p) => p.split(",").map(Number));
  assert.deepStrictEqual(pts, [[2, 26], [48, 14], [94, 2]], "the lowest value at the bottom, the highest at the top, inside the padding");
  assert.ok(sparklinePoints([3, 3, 3]).split(" ").every((p) => p.endsWith(",14")), "a flat series runs along the middle");
  assert.strictEqual(trendShort(trend(5, 3)), "+2");
  assert.strictEqual(trendShort(trend(1, 4)), "−3");
  assert.strictEqual(trendShort(trend(2, 2)), "0");
  // rowEnd: the last tile on a tile's row, from the count, never measured.
  assert.deepStrictEqual([0, 1, 2, 3, 4].map((i) => rowEnd(i, 3, 5)), [2, 2, 2, 4, 4], "three across: both External tiles and the first Support tile, then two");
  assert.deepStrictEqual([0, 3, 4].map((i) => rowEnd(i, 4, 5)), [3, 3, 4], "four across, the last Support tile alone on row 2");
  assert.deepStrictEqual([0, 1, 2, 4].map((i) => rowEnd(i, 2, 5)), [1, 1, 3, 4], "two across on an iPad in portrait");
  assert.deepStrictEqual([0, 4].map((i) => rowEnd(i, 1, 5)), [0, 4], "one across on a phone");
  assert.strictEqual(rowEnd(1, 0, 5), 1, "an unreadable column count is one across");
  assert.strictEqual(rowEnd(0, 3, 0), -1, "no tiles, no row");
  // Eight tiles: full rows of three, two on the last.
  assert.deepStrictEqual([0, 3, 5, 6, 7].map((i) => rowEnd(i, 3, 8)), [2, 5, 5, 7, 7]);
  assert.deepStrictEqual([0, 4, 7].map((i) => rowEnd(i, 4, 8)), [3, 7, 7], "four across: two full rows");
  assert.strictEqual(tileStatus("funnel", { hasData: false }).level, "warn");
  const fs = funnelKpi([{ date: "2026-11-10", visits: 5 }, { date: "2026-11-15", visits: 7 }, { date: "2026-11-16", visits: 9, users: 8 }], [], NOW).series;
  assert.deepStrictEqual(fs, [5, 0, 0, 0, 0, 7, 8], "funnel visitors per day for the sparkline");
}

// ── Drill-downs: every count opens its own list (uAp6fukjDyNxKusotmcQ) ─────
// Each list holds exactly the count the tile or its panel shows.
{
  const data = { leads, support: tickets };
  const n = (list, params) => drillRows(list, params, data, NOW).rows.length;
  const l = leadsKpi(leads, NOW);
  assert.strictEqual(n("leads-new"), l.value, "New leads, 7 days");
  assert.strictEqual(n("leads-yesterday"), l.yesterday);
  for (const st of l.pipeline) assert.strictEqual(n("leads-stage", { stage: st.key }), st.count, `pipeline: ${st.label}`);
  assert.strictEqual(n("leads-stale"), l.needsAction.stale.length);
  assert.strictEqual(n("leads-not-contacted"), l.needsAction.notContacted.length);
  for (const [by, groups] of [["source", l.bySource], ["industry", l.byIndustry], ["market", l.byMarket]]) {
    for (const g of groups) assert.strictEqual(n("leads-new", { by, group: g.name }), g.count, `new leads by ${by}: ${g.name}`);
  }
  const fk = funnelKpi([], leads, NOW);
  assert.strictEqual(n("funnel-leads"), fk.steps[3].count, "the funnel's Lead step");
  assert.strictEqual(fk.oppsFrom, "leads");
  assert.strictEqual(n("funnel-opps"), fk.steps[4].count, "the funnel's Opportunity step, when it counts leads");
  assert.strictEqual(n("drafts-high"), draftsKpi(tickets, NOW).high, "high-confidence drafts");
  const r = resolvedKpi(tickets, NOW);
  assert.strictEqual(n("resolved-yesterday"), r.value);
  assert.strictEqual(n("resolved-ai"), r.aiCount);
  assert.strictEqual(n("faq-gaps"), r.gaps.length);
  assert.strictEqual(n("drafts"), draftsKpi(tickets, NOW).count, "AI drafts to approve, every inbox");
  for (const { key } of INBOXES) {
    assert.strictEqual(n("drafts", { inbox: key }), draftsKpi(tickets, NOW, key).count, `drafts in ${key}`);
    assert.strictEqual(n("drafts-high", { inbox: key }), draftsKpi(tickets, NOW, key).high, `high-confidence drafts in ${key}`);
    const ri = resolvedKpi(tickets, NOW, key);
    assert.strictEqual(n("resolved-yesterday", { inbox: key }), ri.value, `resolved in ${key}`);
    assert.strictEqual(n("resolved-ai", { inbox: key }), ri.aiCount, `resolved by the AI in ${key}`);
    assert.strictEqual(n("faq-gaps", { inbox: key }), ri.gaps.length, `FAQ gaps in ${key}`);
  }
  assert.ok(drillRows("resolved-yesterday", {}, data, NOW).rows.every((x) => x.kind === "support"), "a Support row opens its ticket");
  // Addresses.
  assert.strictEqual(drillHash("leads-stage", { stage: "demo", empty: "" }), "#dashboard?list=leads-stage&stage=demo");
  assert.deepStrictEqual(parseDrill(drillHash("leads-new", { by: "source", group: "Partner & co" })), { list: "leads-new", params: { by: "source", group: "Partner & co" } }, "a group name survives the address");
  assert.strictEqual(parseDrill("#dashboard"), null, "the tiles themselves");
  assert.strictEqual(parseDrill("#dashboard?list=nope"), null, "an unknown list is the tiles");
  // The lists of the tiles that are gone (bu63UpYxBWBmsU6ccXup): an old address opens the Dashboard.
  for (const gone of ["delivery-yesterday", "delivery-week", "flow-stuck"]) assert.strictEqual(parseDrill(`#dashboard?list=${gone}&project=p1`), null, gone);
  assert.strictEqual(drillRows("nope", {}, data, NOW), null);
  assert.ok(Object.keys(DRILL_LISTS).every((k) => drillRows(k, {}, {}, NOW)), "every list draws from empty data");
}
console.log("dashboard.test.mjs: ok");
