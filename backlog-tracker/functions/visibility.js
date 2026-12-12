"use strict";
// Promote › Conversion Funnel › Search & AI visibility, the MCP side (ticket
// iPMrZNcvSd43glBLa1e1; the page is public/js/visibility-section.js). Three tools:
//   list_visibility_questions (viewer): the question sets per industry.
//   get_visibility_summary (viewer): per industry, the share of questions where
//     personalisationhub.com ranks in the top 10, the share of AI answers naming
//     and citing Personalisation Hub, each with the change against the previous
//     run, the weekly trend, the vendors named instead, and the active questions
//     where the site is absent (content gaps for the weekly blog routine).
//   record_visibility_check (editor): writes one run's rows, one per question per
//     surface; validates industry, surface and question ids; idempotent per
//     question, surface and run date (the row's id is runDate_surface_questionId).
// The rules are in visibility-core.js, a generated copy of the page's module.
// Each tool first seeds the 16 baseline questions and the 12 Dec 2026 baseline run
// once (ensureVisibilitySeed): fixed ids, create-only, so an edited or deactivated
// question is never put back.
const { FieldValue } = require("firebase-admin/firestore");
const core = require("./visibility-core");

const db = () => require("firebase-admin/firestore").getFirestore();
const QUESTIONS = "visibilityQuestions";
const CHECKS = "visibilityChecks";
const SEED_MARKER = ["consoleConfig", "visibilitySeed"];

async function ensureVisibilitySeed(store = db()) {
  const marker = store.collection(SEED_MARKER[0]).doc(SEED_MARKER[1]);
  const m = await marker.get();
  if (m.exists) return { seeded: false };
  const [qs, cs] = await Promise.all([store.collection(QUESTIONS).get(), store.collection(CHECKS).get()]);
  const haveQ = new Set(qs.docs.map((d) => d.id)), haveC = new Set(cs.docs.map((d) => d.id));
  const batch = store.batch();
  let questions = 0, checks = 0;
  for (const q of core.SEED_QUESTIONS) {
    if (haveQ.has(q.id)) continue;
    const { id, ...fields } = q;
    batch.set(store.collection(QUESTIONS).doc(id), { ...fields, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdByEmail: "seed", updatedByEmail: "seed" });
    questions++;
  }
  for (const r of core.seedChecks()) {
    if (haveC.has(r.id)) continue;
    const { id, ...fields } = r;
    batch.set(store.collection(CHECKS).doc(id), { ...fields, recordedAt: FieldValue.serverTimestamp(), recordedByEmail: "seed" });
    checks++;
  }
  batch.set(marker, { seededAt: FieldValue.serverTimestamp(), baselineDate: core.BASELINE_DATE, questions: core.SEED_QUESTIONS.length });
  await batch.commit();
  return { seeded: true, questions, checks };
}

async function loadAll(store = db()) {
  const [qs, cs] = await Promise.all([store.collection(QUESTIONS).get(), store.collection(CHECKS).get()]);
  return {
    questions: qs.docs.map((d) => core.normaliseQuestion(d.id, d.data())),
    checks: cs.docs.map((d) => core.normaliseCheck(d.id, d.data())),
  };
}

const INDUSTRY_ARG = { type: "string", enum: core.VIS_INDUSTRIES, description: `A website industry slug: ${core.VIS_INDUSTRIES.join(", ")}. Leave out for every industry.` };

function visibilityTools(h) {
  const { textResult, toolError, audit } = h;
  const badIndustry = (v) => (v != null && v !== "" && !core.isIndustrySlug(v) ? `industry "${v}" is not one of ${core.VIS_INDUSTRIES.join(", ")}.` : "");
  return [
    {
      name: "list_visibility_questions",
      description: "The buyer questions tracked for search and AI visibility (Promote › Conversion Funnel › Search & AI visibility), per website industry: id, industry, text, active. record_visibility_check takes these ids.",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: { industry: INDUSTRY_ARG, includeInactive: { type: "boolean", description: "Also list deactivated questions (default false)." } },
        additionalProperties: false,
      },
      async run(args) {
        const a = args || {};
        const bad = badIndustry(a.industry);
        if (bad) return toolError(bad);
        await ensureVisibilitySeed();
        const { questions } = await loadAll();
        const out = questions.filter((q) => (!a.industry || q.industry === a.industry) && (a.includeInactive || q.active))
          .sort((x, y) => core.VIS_INDUSTRIES.indexOf(x.industry) - core.VIS_INDUSTRIES.indexOf(y.industry) || x.order - y.order || x.text.localeCompare(y.text))
          .map((q) => ({ id: q.id, industry: q.industry, industryName: core.industryLabel(q.industry), text: q.text, active: q.active }));
        return textResult({ count: out.length, surfaces: core.KNOWN_SURFACES, questions: out });
      },
    },
    {
      name: "get_visibility_summary",
      description: "Search and AI visibility per website industry: the share of questions where personalisationhub.com ranks in the top 10 (ranked), the share of AI answers naming Personalisation Hub (named) and citing personalisationhub.com (cited), each as {n, of, share %, change in points against the previous run that checked it}; the weekly trend; the vendors named instead with counts; and the active questions where the site is absent (absentQuestions) or not checked yet, for picking content gaps.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { industry: INDUSTRY_ARG }, additionalProperties: false },
      async run(args) {
        const a = args || {};
        const bad = badIndustry(a.industry);
        if (bad) return toolError(bad);
        await ensureVisibilitySeed();
        const { questions, checks } = await loadAll();
        return textResult({ industries: core.visibilitySummary(questions, checks, a.industry || "") });
      },
    },
    {
      name: "record_visibility_check",
      description: `Record one visibility run: one row per question per surface (google-web, google-ai-overview, web-search, or another lower-case slug such as perplexity or chatgpt), up to ${core.VIS_LIMITS.rows} rows. siteRank is personalisationhub.com's position in the top 10 (1-10), "none" when it is not there, or null when the surface has no ranking (an AI answer). named: the answer names Personalisation Hub; cited: it cites or links personalisationhub.com (true, false, or null when not checked). otherVendors: other vendors the answer names; citedSources: the domains it cites. Re-sending the same runDate, surface and question replaces that row, so a run is never counted twice. Any invalid row (unknown question id, surface or industry) and nothing is written.`,
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          runDate: { type: "string", description: "The day the check ran, YYYY-MM-DD." },
          rows: {
            type: "array", minItems: 1, maxItems: core.VIS_LIMITS.rows,
            items: {
              type: "object",
              properties: {
                questionId: { type: "string", description: "From list_visibility_questions." },
                surface: { type: "string", description: `e.g. ${core.KNOWN_SURFACES.join(", ")}.` },
                industry: { type: "string", enum: core.VIS_INDUSTRIES, description: "Optional: checked against the question's industry." },
                siteRank: { type: ["integer", "string", "null"], description: "1-10, \"none\", or null." },
                named: { type: ["boolean", "null"] },
                cited: { type: ["boolean", "null"] },
                otherVendors: { type: "array", items: { type: "string" }, maxItems: core.VIS_LIMITS.vendors },
                citedSources: { type: "array", items: { type: "string" }, maxItems: core.VIS_LIMITS.sources, description: "Domains (a URL is reduced to its domain)." },
                notes: { type: "string" },
              },
              required: ["questionId", "surface"], additionalProperties: false,
            },
          },
        },
        required: ["runDate", "rows"], additionalProperties: false,
      },
      async run(args, session) {
        await ensureVisibilitySeed();
        const { questions } = await loadAll();
        const r = core.checkRowsFromInput(args, new Map(questions.map((q) => [q.id, q])));
        if (r.errors.length) return toolError(`Nothing was written. ${r.errors.join(" ")}`);
        const store = db();
        const existing = await store.collection(CHECKS).get();
        const have = new Set(existing.docs.map((d) => d.id));
        const batch = store.batch();
        let created = 0, replaced = 0;
        for (const row of r.rows) {
          const { id, ...fields } = row;
          if (have.has(id)) replaced++; else created++;
          batch.set(store.collection(CHECKS).doc(id), { ...fields, recordedAt: FieldValue.serverTimestamp(), recordedByEmail: session.email });
        }
        await batch.commit();
        await audit(session, "record_visibility_check", { runDate: args.runDate, rows: r.rows.length, created, replaced });
        return textResult({ runDate: args.runDate, rows: r.rows.length, created, replaced });
      },
    },
  ];
}

module.exports = { visibilityTools, ensureVisibilitySeed, loadAll, QUESTIONS, CHECKS };
