"use strict";
// Promote › Conversion Funnel › Question bank, the MCP side (ticket T0b8wsoUHxdQnsJwr4Hm; the
// page is public/js/question-bank-section.js). The console holds the master copy of every
// question answered on personalisationhub.com, each with exactly one owner page; WordPress only
// displays it (the one-way sync is site-questions-sync.js, with three tools at the top). Five tools:
//   list_site_questions (viewer): filter by page (path), status, slug; a page's questions in order.
//   get_site_question (viewer): one entry.
//   upsert_site_question (editor): create (always proposed) or update; refuses a question equal
//     to another approved or published one and a variant that breaks the variant rule; saves a
//     near-duplicate flagged. Writes nothing when it refuses.
//   retire_site_question (editor): retires an entry (final; it stays in the bank).
//   get_duplicate_report (viewer): every question answered on more than one page, near-duplicate
//     pairs, approved or published questions with no owner page, and flagged entries.
// The rules are in site-questions-core.js, a generated copy of the page's module.
// Each tool first runs the import (ensureSiteQuestionsImport) once, under the marker
// consoleConfig/siteQuestionsImport: every question the site printed on 16 Dec 2026
// (site-questions-import.json, made by scripts/site-questions-import.mjs), as published, source
// "existing page", in each page's own order. Fixed ids, each written with create() (never set()),
// so an entry a person changed or retired is never put back or overwritten, even by two first
// calls racing. The import is the only writer of published entries
// that skips the equal-question refusal: the duplicate report shows what it found.
const { FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");
const core = require("./site-questions-core");
const IMPORT = require("./site-questions-import.json");

const db = () => require("firebase-admin/firestore").getFirestore();
const COLLECTION = "siteQuestions";
const MARKERS = "consoleConfig";
const MARKER = "siteQuestionsImport";
const SEED = "seed"; // createdByEmail / updatedByEmail of what the import wrote
const BATCH = 50; // creates in flight at once

// Firestore's ALREADY_EXISTS (gRPC code 6), as the Admin SDK reports a create on an existing id.
const alreadyExists = (err) => Boolean(err) && (err.code === 6 || err.code === "already-exists" || /ALREADY_EXISTS|already exists/i.test(String(err.message || "")));

async function ensureSiteQuestionsImport(store = db()) {
  const marker = await store.collection(MARKERS).doc(MARKER).get();
  if (marker.exists) return { imported: false };
  const have = new Set((await store.collection(COLLECTION).get()).docs.map((d) => d.id));
  const todo = IMPORT.entries.filter((e) => !have.has(e.id));
  // Each entry is created, never set: if two first calls run at once, or an upsert changed an
  // entry in between, the second create fails with ALREADY_EXISTS and leaves the stored entry as
  // it is. (A batch would fail whole on one such entry, so the creates go one by one.)
  let created = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const done = await Promise.all(todo.slice(i, i + BATCH).map(async (e) => {
      const { id, ...fields } = e;
      try {
        await store.collection(COLLECTION).doc(id).create({
          ...fields, status: "published", source: { kind: "existing-page", ref: e.ownerPath }, parentId: null, flag: null,
          createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdByEmail: SEED, updatedByEmail: SEED,
        });
        return 1;
      } catch (err) {
        if (alreadyExists(err)) return 0;
        throw err;
      }
    }));
    created += done.reduce((a, b) => a + b, 0);
  }
  await store.collection(MARKERS).doc(MARKER).set({ importedAt: FieldValue.serverTimestamp(), readAt: IMPORT.readAt, entries: IMPORT.entries.length, created });
  return { imported: true, created };
}

async function loadAll(store = db()) {
  const snap = await store.collection(COLLECTION).get();
  return snap.docs.map((d) => core.normaliseEntry(d.id, d.data()));
}

// One entry as it is now (or null), for the sync's check that the text it pushes is still current.
async function loadOne(id, store = db()) {
  const d = await store.collection(COLLECTION).doc(String(id)).get();
  return d.exists ? core.normaliseEntry(d.id, d.data()) : null;
}

const newId = () => `q-${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;

const STATUS_ARG = { type: "string", enum: core.STATUSES };
const PAGE_ARG = { type: "string", description: "A personalisationhub.com path, e.g. \"/personalisation/\" or \"/industries/grocery/\" (\"/\" is the home page); a full https://personalisationhub.com URL is read as its path." };

// The one-way sync to WordPress (site-questions-sync.js, ticket fAppe7i1v2DIeG6vL5iS): three more tools.
//   sync_site_questions (editor): push one page's entries, or all, now; dryRun lists what would
//     change on WordPress and writes nothing (needs the ph-mcp credential to read WordPress).
//   get_sync_status (viewer): each entry's sync state (synced, pending, failed, console-only), the
//     last sync time in Sydney time, synced pages, and the sync log.
//   set_site_question_page_sync (admin): mark a WordPress page synced (its FAQ section is the
//     ph_faq loop grid) or not; only a synced page's entries are pushed.
// h.getSync() returns the engine; mcp-server.js builds it with the MEDIA_KEYS_ENC_KEY secret.
function siteQuestionSyncTools(h) {
  const { textResult, toolError, audit, getSync } = h;
  const PAGE_ID = { type: "integer", minimum: 1, description: "The owner page's WordPress page id (ownerPageId)." };
  return [
    {
      name: "sync_site_questions",
      description: "Push the question bank to personalisationhub.com now (one way: WordPress's ph_faq entries are overwritten from the bank, never read back into it). Give pageId for one page's entries, or all: true for every synced page plus the drift check (ph_faq entries edited in WordPress are overwritten; entries with no bank id are unpublished, not deleted). Only entries owned by a synced page are pushed (set_site_question_page_sync); approved and published entries are published, retired ones unpublished, proposed ones never leave the console. An entry that fails the bank's site-wide duplicate check is refused and nothing is written for it. dryRun: true lists what would change and writes nothing. Each action: kind (upsert, unpublish, refuse, skip, console-only), id, pageId, reason, changes; and outcome when not a dry run.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: { pageId: PAGE_ID, all: { type: "boolean", description: "Every page, and the drift check." }, dryRun: { type: "boolean", description: "List what would change; write nothing (default false)." } },
        additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        if (!a.pageId && a.all !== true) return toolError("Nothing was done. Give pageId (one page) or all: true.");
        if (a.pageId && a.all === true) return toolError("Nothing was done. Give pageId or all: true, not both.");
        await ensureSiteQuestionsImport();
        const out = await getSync().run(a.all === true ? { drift: true, dryRun: a.dryRun === true, by: session.email } : { pageId: a.pageId, dryRun: a.dryRun === true, by: session.email });
        if (!a.dryRun) await audit(session, "sync_site_questions", { pageId: a.pageId || null, all: a.all === true, counts: out.counts, error: out.error || null });
        const changing = out.actions.filter((x) => x.kind !== "console-only" && x.kind !== "skip");
        return textResult({ dryRun: out.dryRun, scope: out.scope, error: out.error || null, counts: out.counts, actions: changing, unchanged: out.actions.length - changing.length, cacheRefresh: out.cacheRefresh || null });
      },
    },
    {
      name: "get_sync_status",
      description: "The question bank's sync to personalisationhub.com: each entry's sync state (synced, pending, failed with the reason, console-only) and last sync time (UTC and Sydney time), the synced pages, the last run and the last daily drift check, and the sync log (what was pushed, unpublished, overwritten after an edit in WordPress, refused or failed). pageId limits the entries to one page.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { pageId: PAGE_ID, logLimit: { type: "integer", minimum: 1, maximum: 200, description: "Log entries, newest first (default 50)." } }, additionalProperties: false },
      async run(args) {
        const a = args || {};
        await ensureSiteQuestionsImport();
        return textResult(await getSync().status({ pageId: a.pageId || null, limit: a.logLimit || 50 }));
      },
    },
    {
      name: "set_site_question_page_sync",
      description: "Mark a personalisationhub.com page as synced (its FAQ section is the ph_faq loop grid, so the bank's entries for it are pushed) or not (its entries stay console-only, and any it had on WordPress are unpublished). Admin only. Turning it on pushes the page's approved and published entries at once.",
      scope: "board.write",
      role: "admin",
      inputSchema: {
        type: "object",
        properties: { pageId: PAGE_ID, synced: { type: "boolean" }, path: { type: "string", description: "The page's path, e.g. \"/broadsign-alternative/\" (default: its entries' ownerPath)." } },
        required: ["pageId", "synced"], additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        await ensureSiteQuestionsImport();
        const all = await loadAll();
        const owned = all.filter((e) => e.ownerPageId === a.pageId && e.status !== "retired");
        const path = a.path ? core.sitePath(a.path) : (owned[0] || {}).ownerPath || "";
        if (a.path && !path) return toolError(`Nothing was written. "${a.path}" is not a personalisationhub.com path.`);
        await db().collection("siteQuestionPages").doc(String(a.pageId)).set({ synced: a.synced === true, path, setBy: session.email, setAt: FieldValue.serverTimestamp() }, { merge: true });
        await audit(session, "set_site_question_page_sync", { pageId: a.pageId, synced: a.synced === true });
        return textResult({ pageId: a.pageId, path, synced: a.synced === true, entries: owned.length });
      },
    },
  ];
}

function siteQuestionTools(h) {
  const { textResult, toolError, audit } = h;
  const syncTools = h.getSync ? siteQuestionSyncTools(h) : [];
  return [
    {
      name: "list_site_questions",
      description: "The question bank (Promote › Conversion Funnel › Question bank): the master copy of every question answered on personalisationhub.com, each with exactly one owner page. Filter by page (its questions in the page's order), status (proposed, approved, published, retired; retired entries are left out unless asked for) and slug (an industry or topic slug the question serves). Each entry: id, question, answer (plain text; links written [text](/path/)), links, ownerPath, ownerPageId (WordPress page id), order, status, source {kind: visibility | search-query | existing-page, ref}, slugs, parentId (the owner question a variant narrows), flag (near-duplicates found on its last write), updatedAt, updatedByEmail.",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: { page: PAGE_ARG, status: STATUS_ARG, slug: { type: "string" }, includeRetired: { type: "boolean", description: "Also list retired entries (default false)." } },
        additionalProperties: false,
      },
      async run(args) {
        await ensureSiteQuestionsImport();
        const all = await loadAll();
        const out = core.filterEntries(all, args || {}).map(core.entryView);
        return textResult({ count: out.length, questions: out });
      },
    },
    {
      name: "get_site_question",
      description: "One question bank entry by id (see list_site_questions), with its variants' ids and the entries it was flagged as a near-duplicate of.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      async run(args) {
        await ensureSiteQuestionsImport();
        const all = await loadAll();
        const e = all.find((x) => x.id === String((args || {}).id || ""));
        if (!e) return toolError(`No question "${(args || {}).id}" in the question bank.`);
        return textResult({ ...core.entryView(e), variants: core.sortEntries(all.filter((x) => x.parentId === e.id)).map((x) => ({ id: x.id, question: x.question, ownerPath: x.ownerPath, status: x.status })) });
      },
    },
    {
      name: "upsert_site_question",
      description: `Add a question to the bank (no id) or change one (id). Each question has exactly one owner page: a question whose normalised text (case, punctuation, s/z spelling, contractions, hyphens, stop words and plurals ignored) equals another approved or published question is refused and nothing is written; update that one, or word yours as a narrower variant of it. A near-duplicate (word overlap of ${core.NEAR_DUPLICATE_THRESHOLD * 100}% or more, or a short question's words all in the other) is saved and flagged for a person to mark as a variant (parentId) or reword. A variant (parentId) has its own owner page, its answer links to its parent's owner page as [text](/parent-path/), and it does not repeat its parent's question. A new question always starts as proposed, whatever its source: the weekly rankings run adds get_visibility_summary's absentQuestions as source {kind: "visibility", ref: <visibility question id>} and new buyer questions as {kind: "search-query", ref: <the search>}. Status then only moves forward (proposed, approved, published); an approved or published question needs ownerPath. Answers are plain text; write a link as [text](/path/) or [text](https://...).`,
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Leave out to add a question; give it to change one." },
          question: { type: "string", description: `Up to ${core.SQ_LIMITS.question} characters.` },
          answer: { type: "string", description: `Plain text with [text](/path/) links, up to ${core.SQ_LIMITS.answer} characters.` },
          ownerPath: { type: ["string", "null"], description: "The owner page's path on personalisationhub.com, e.g. \"/personalisation/\"." },
          ownerPageId: { type: ["integer", "null"], description: "The owner page's WordPress page id." },
          order: { type: "integer", minimum: 1, maximum: core.SQ_LIMITS.order, description: "Position on the owner page (default: after its last question)." },
          status: { type: "string", enum: ["proposed", "approved", "published"], description: "Only on a change: forward only. A new question is always proposed." },
          source: {
            type: "object", description: "On a new question only.",
            properties: { kind: { type: "string", enum: core.SOURCE_KINDS }, ref: { type: "string", description: "The visibility question id, or the search query; for existing-page, the page." } },
            required: ["kind"], additionalProperties: false,
          },
          slugs: { type: "array", items: { type: "string" }, maxItems: core.SQ_LIMITS.slugs, description: "The industry or topic slugs it serves, e.g. grocery, omnichannel-personalisation." },
          parentId: { type: ["string", "null"], description: "For a variant: the id of the owner question it narrows." },
        },
        additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        await ensureSiteQuestionsImport();
        const all = await loadAll();
        const existing = a.id ? all.find((x) => x.id === String(a.id)) : null;
        if (a.id && !existing) return toolError(`Nothing was written. No question "${a.id}" in the question bank.`);
        if (!existing && !Object.prototype.hasOwnProperty.call(a, "source")) return toolError("Nothing was written. source is required for a new question: {kind: visibility | search-query | existing-page, ref}.");
        const { id: _id, ...input } = a;
        const r = core.entryFromInput(input, existing, all);
        if (r.errors.length) return toolError(`Nothing was written. ${r.errors.join(" ")}`);
        const id = existing ? existing.id : newId();
        const flag = r.nearDuplicates.length ? { nearDuplicates: r.nearDuplicates } : null;
        const ref = db().collection(COLLECTION).doc(id);
        const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email };
        if (existing) await ref.update({ ...r.fields, flag, ...stamp });
        else await ref.set({ ...r.fields, flag, createdAt: FieldValue.serverTimestamp(), createdByEmail: session.email, ...stamp });
        await audit(session, "upsert_site_question", { id, created: !existing, status: r.fields.status, flagged: Boolean(flag) });
        return textResult({ id, created: !existing, status: r.fields.status, ownerPath: r.fields.ownerPath, order: r.fields.order, flagged: Boolean(flag), nearDuplicates: r.nearDuplicates.map((n) => ({ ...n, question: (all.find((x) => x.id === n.id) || {}).question || "" })) });
      },
    },
    {
      name: "retire_site_question",
      description: "Retire a question bank entry: it stops counting for the one-owner-page rule and drops out of lists (list_site_questions includeRetired shows it), but stays in the bank. Final: to answer it again, add a new entry. A question with live variants cannot be retired until they are retired or given another parent.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { id: { type: "string" }, reason: { type: "string", description: "Optional, recorded in the audit log." } }, required: ["id"], additionalProperties: false },
      async run(args, session) {
        const a = args || {};
        await ensureSiteQuestionsImport();
        const all = await loadAll();
        const e = all.find((x) => x.id === String(a.id || ""));
        if (!e) return toolError(`Nothing was written. No question "${a.id}" in the question bank.`);
        if (e.status === "retired") return textResult({ id: e.id, status: "retired", changed: false });
        const kids = all.filter((x) => x.parentId === e.id && x.status !== "retired");
        if (kids.length) return toolError(`Nothing was written. ${e.id} has live variants (${kids.map((x) => x.id).join(", ")}): retire them or give them another parent first.`);
        await db().collection(COLLECTION).doc(e.id).update({ status: "retired", flag: null, updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email });
        await audit(session, "retire_site_question", { id: e.id, was: e.status, reason: String(a.reason || "").slice(0, 300) });
        return textResult({ id: e.id, status: "retired", changed: true, was: e.status });
      },
    },
    {
      name: "get_duplicate_report",
      description: `The question bank's site-wide duplicate report: sameQuestion (every question answered on more than one page, with each page: path, WordPress page id, entry id and status), nearDuplicates (pairs of questions with ${core.NEAR_DUPLICATE_THRESHOLD * 100}% or more word overlap, or where every word of a short question of fewer than ${core.MIN_TOKENS} words is in the other (contained: true), each with the pages answering either), noPage (approved or published questions with no owner page path or WordPress page id), flagged (entries a write flagged as near-duplicates, for a person to mark as a variant or reword) and counts. Retired entries are left out.`,
      scope: "board.read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run() {
        await ensureSiteQuestionsImport();
        return textResult(core.duplicateReport(await loadAll()));
      },
    },
    ...syncTools,
  ];
}

module.exports = { siteQuestionTools, ensureSiteQuestionsImport, loadAll, loadOne, COLLECTION, MARKER };
