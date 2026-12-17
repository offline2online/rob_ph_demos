"use strict";
// AWS ACE opportunities, the MCP side (ticket tF7Dwyj3Tx5NVX3Rlfje; the page is
// Promote › Leads → AWS ACE opportunities, public/js/leads-page.js).
// Two read tools, list_ace_opportunities and get_ace_opportunity, also offered
// to run_script (functions/code-mode). They read the console's synced copy of
// the opportunities (aceOpportunities, written by partner-central.js →
// syncAce: hourly, on a table load older than 15 minutes, and on "Sync now"),
// so an answer never waits on AWS and always says when it was last synced.
// `refresh: true` syncs from AWS first (a read on the AWS side: ListOpportunities,
// GetOpportunity, GetAwsOpportunitySummary; nothing in Partner Central changes),
// and a copy that is missing or more than two hours old is synced by itself.
// There is deliberately no write tool here: an opportunity is created and
// edited on the page, and the Partner Central agent's writes stay behind an
// admin's approval in Settings.
const { createPartnerCentralApi, STAGES } = require("./partner-central");

const STALE_MS = 2 * 60 * 60 * 1000;
const db = () => require("firebase-admin/firestore").getFirestore();

// The same keyless connection the partnerCentral function uses, built on first
// use. Tests replace it (setPartnerCentral).
let api = null;
let makeApi = () => {
  const { GoogleAuth } = require("google-auth-library");
  return createPartnerCentralApi({
    db: db(),
    verifyIdToken: async () => { throw new Error("no HTTP routes here"); },
    resolveConsoleUser: async () => null,
    getWebIdentityToken: async () => {
      const client = await new GoogleAuth().getIdTokenClient("sts.amazonaws.com");
      return client.idTokenProvider.fetchIdToken("sts.amazonaws.com");
    },
    logger: require("firebase-functions/logger"),
  });
};
const partnerCentral = () => api || (api = makeApi());
function setPartnerCentral(factory) { api = null; makeApi = factory; }

const norm = (s) => String(s == null ? "" : s).trim().toLowerCase();

// What list_ace_opportunities returns for one opportunity.
function summaryView(o) {
  return {
    id: o.id, title: o.name || null, customer: o.customer || null,
    stage: o.stage || null, reviewStatus: o.reviewStatus || null,
    score: o.score == null ? null : o.score, scoreSource: o.scoreSource || null,
    businessProblem: o.description || null, nextSteps: o.nextSteps || null,
    expectedMonthlyRevenue: o.expectedMonthly || null, targetCloseDate: o.targetCloseDate || null,
    awsProducts: o.awsProducts || [], solutions: o.solutions || [], marketplaceOffers: o.marketplaceOffers || [],
    awsAccountTeam: o.awsTeam && o.awsTeam.length ? o.awsTeam : (o.awsSeller ? [o.awsSeller] : []),
    collaborationChannel: o.collaborationChannel || { status: "unknown", name: null, url: null, note: "Not synced in full yet." },
    lead: o.lead || null, leadMatch: o.leadMatch || "none",
    createdDate: o.createdDate || null, lastModifiedDate: o.lastModifiedDate || null,
    partnerCentralUrl: o.partnerCentralUrl || null,
    listed: o.listed !== false, lastSyncedAt: o.syncedAt || null,
  };
}

// get_ace_opportunity: everything the sync holds.
function fullView(o) {
  return {
    ...summaryView(o),
    scoreTrend: o.scoreTrend || null,
    leadCandidates: o.leadCandidates || [],
    customerWebsite: o.website || null, customerAwsAccountId: o.awsAccountId || null, customerIndustry: o.industry || null,
    customerCountry: o.customerCountry || null, customerCity: o.customerCity || null, customerRegion: o.customerRegion || null,
    customerPostalCode: o.customerPostalCode || null, customerDuns: o.customerDuns || null, customerContacts: o.customerContacts || [],
    partnerOpportunityIdentifier: o.partnerOpportunityIdentifier || null, arn: o.arn || null,
    opportunityType: o.opportunityType || null, origin: o.origin || null, primaryNeedsFromAws: o.primaryNeedsFromAws || [],
    closedLostReason: o.closedLostReason || null, reviewStatusReason: o.reviewStatusReason || null, reviewComments: o.reviewComments || null,
    nextStepsHistory: o.nextStepsHistory || [],
    customerUseCase: o.customerUseCase || null, deliveryModels: o.deliveryModels || [], salesActivities: o.salesActivities || [],
    apnPrograms: o.apnPrograms || [], competitor: o.competitor || null, otherCompetitors: o.otherCompetitors || null,
    otherSolutionDescription: o.otherSolutionDescription || null, additionalComments: o.additionalComments || null,
    relatedOpportunityIdentifier: o.relatedOpportunityIdentifier || null,
    expectedSpend: o.expectedSpend || [], marketplaceOfferSets: o.marketplaceOfferSets || [],
    softwareRevenue: o.softwareRevenue || null, marketing: o.marketing || null,
    partnerTeam: o.partnerTeam || [], aws: o.aws || null,
    detailError: o.detailError || null, unlistedAt: o.unlistedAt || null,
  };
}

// The copy to answer from: synced first when asked, missing or over two hours old.
async function load(args, session) {
  const pc = partnerCentral();
  const ctx = { by: (session && session.email) || "mcp" };
  let data = await pc.aceRead({ includeUnlisted: true });
  const age = data.lastSyncedAt ? Date.now() - Date.parse(data.lastSyncedAt) : Infinity;
  let refreshed = false; let refreshError = null;
  if (args.refresh === true || !(age < STALE_MS)) {
    const run = await pc.syncAce(ctx);
    refreshed = run.ok === true;
    refreshError = run.ok ? null : (run.error || run.skipped || "sync did not run");
    data = await pc.aceRead({ includeUnlisted: true });
  }
  return { data, refreshed, refreshError };
}
const syncView = (data, refreshed, refreshError) => ({
  catalog: data.catalog, lastSyncedAt: data.lastSyncedAt, lastAttemptAt: data.lastAttemptAt,
  syncError: refreshError || data.syncError || null,
  refreshed, truncated: data.truncated === true,
});

function aceTools(h) {
  const { textResult, toolError, audit } = h;
  const REFRESH = { type: "boolean", description: "Sync from AWS Partner Central before answering (slower; reads only). Without it the answer comes from the console's synced copy, which is refreshed hourly, and by itself when it is missing or over two hours old." };
  return [
    {
      name: "list_ace_opportunities",
      description: `The AWS ACE opportunities (Promote › Leads → AWS ACE opportunities), as synced from AWS Partner Central: one entry per opportunity with its ACE stage (${STAGES.join(", ")}), review status, title, customer, business problem, next steps, expected monthly AWS revenue, target close date, AWS products, solutions and Marketplace offers (identifiers as AWS returns them), the AWS account team's contacts, collaboration channel status, the console lead it is matched to (and how: opportunity-id, aws-account-id, website, company-name, ambiguous or none) and when it was last synced. The answer names the catalogue (Sandbox or AWS, the live one), lastSyncedAt, and syncError when the latest sync failed (the entries are then from the last good sync). collaborationChannel.status is "unknown" unless AWS reports one: the Partner Central API does not expose it. Every filter is optional and they combine. get_ace_opportunity returns one in full.`,
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: {
          stage: { type: "string", enum: STAGES, description: "Only opportunities at this ACE stage." },
          reviewStatus: { type: "string", description: "Only this review status (e.g. Approved, Submitted, In review, Action Required; case-insensitive)." },
          customer: { type: "string", description: "Only customers whose name contains this text (case-insensitive)." },
          q: { type: "string", description: "Free text found in the title, customer, business problem, next steps or opportunity id." },
          leadId: { type: "string", description: "Only the opportunities matched to this console lead." },
          includeUnlisted: { type: "boolean", description: "Also list opportunities AWS no longer lists (each says listed: false)." },
          refresh: REFRESH,
          limit: { type: "integer", minimum: 1, maximum: 200, description: "Page size (default 50)." },
          offset: { type: "integer", minimum: 0, description: "Skip this many (use nextOffset from the last page)." },
        },
        additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        let got;
        try { got = await load(a, session); } catch (err) { return toolError(`Couldn't read the ACE opportunities: ${String((err && err.message) || err).slice(0, 300)}`); }
        const { data, refreshed, refreshError } = got;
        const cust = norm(a.customer), q = norm(a.q), review = norm(a.reviewStatus);
        const hits = data.opportunities.filter((o) => {
          if (o.listed === false && !a.includeUnlisted) return false;
          if (a.stage && norm(o.stage) !== norm(a.stage)) return false;
          if (review && norm(o.reviewStatus) !== review) return false;
          if (cust && !norm(o.customer).includes(cust)) return false;
          if (a.leadId && !(o.lead && o.lead.id === a.leadId)) return false;
          if (q && !norm(`${o.id} ${o.name} ${o.customer} ${o.description} ${o.nextSteps}`).includes(q)) return false;
          return true;
        });
        const limit = Math.min(200, Math.max(1, Number(a.limit) || 50)), offset = Math.max(0, Number(a.offset) || 0);
        const page = hits.slice(offset, offset + limit);
        const byStage = {};
        for (const o of hits) { const k = o.stage || "Not set"; byStage[k] = (byStage[k] || 0) + 1; }
        if (refreshed && audit && session) await audit(session, "list_ace_opportunities", { refresh: true, catalog: data.catalog });
        return textResult({
          ...syncView(data, refreshed, refreshError), count: page.length, total: hits.length, byStage,
          ...(offset + page.length < hits.length ? { nextOffset: offset + page.length } : {}),
          opportunities: page.map(summaryView),
        });
      },
    },
    {
      name: "get_ace_opportunity",
      description: "One AWS ACE opportunity in full, from the console's synced copy of AWS Partner Central: everything list_ace_opportunities returns, plus the customer's website, AWS account id, industry, address and contacts; the partner's own opportunity team; AWS's side (involvement type, visibility, AWS's own stage and next steps, engagement score, next best actions); opportunity type, origin, primary needs from AWS, delivery models, sales activities, APN programs, competitor, use case, every expected-spend line, software revenue, marketing source, review comments and reason, closed-lost reason and the next-steps history. Name it by opportunityId (from list_ace_opportunities) or by customer name. refresh: true re-reads it from AWS first.",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: {
          opportunityId: { type: "string", description: "The ACE opportunity id, e.g. O1234567." },
          customer: { type: "string", description: "The customer's name, or a unique part of it, when you have no id." },
          refresh: REFRESH,
        },
        additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        if (!a.opportunityId && !a.customer) return toolError("Give an opportunityId or a customer name. Call list_ace_opportunities first.");
        if (a.opportunityId && !/^[A-Za-z0-9._-]{1,64}$/.test(String(a.opportunityId))) return toolError("That is not an ACE opportunity id.");
        let got;
        try { got = await load({ refresh: false }, session); } catch (err) { return toolError(`Couldn't read the ACE opportunities: ${String((err && err.message) || err).slice(0, 300)}`); }
        const { data } = got;
        let hit = null;
        if (a.opportunityId) hit = data.opportunities.find((o) => o.id === String(a.opportunityId)) || null;
        else {
          const want = norm(a.customer);
          const live = data.opportunities.filter((o) => o.listed !== false);
          const exact = live.filter((o) => norm(o.customer) === want);
          const hits = exact.length ? exact : live.filter((o) => norm(o.customer).includes(want));
          if (hits.length > 1) return toolError(`More than one ACE opportunity matches "${a.customer}": ${hits.slice(0, 20).map((o) => `${o.name || o.id} (${o.id}, ${o.stage || "no stage"})`).join("; ")}. Pass the opportunityId.`);
          hit = hits[0] || null;
        }
        let refreshed = got.refreshed; let refreshError = got.refreshError;
        if (a.refresh === true && (hit || a.opportunityId)) {
          try {
            hit = await partnerCentral().aceOne(hit ? hit.id : String(a.opportunityId), { by: (session && session.email) || "mcp" });
            refreshed = true;
            if (audit && session) await audit(session, "get_ace_opportunity", { refresh: true, opportunityId: hit.id });
          } catch (err) { refreshError = String((err && err.message) || err).slice(0, 300); }
        }
        if (!hit) return toolError(`No ACE opportunity ${a.opportunityId ? `with id ${a.opportunityId}` : `for a customer called "${a.customer}"`} in the ${data.catalog} catalogue (last synced ${data.lastSyncedAt || "never"}). Call list_ace_opportunities, or pass refresh: true.`);
        return textResult({ ...syncView(data, refreshed, refreshError), opportunity: fullView(hit) });
      },
    },
  ];
}

module.exports = { aceTools, summaryView, fullView, setPartnerCentral, STALE_MS };
