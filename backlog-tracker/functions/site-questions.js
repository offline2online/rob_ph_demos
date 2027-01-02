"use strict";
// Support › Question bank, the MCP side (ticket T0b8wsoUHxdQnsJwr4Hm; the page is
// public/js/question-bank-section.js). The console holds the master copy of every
// question answered on personalisationhub.com, each with exactly one owner page; WordPress only
// displays it (the one-way sync is site-questions-sync.js, with three tools at the top). Six tools:
//   list_site_questions (viewer): filter by page (path), status, slug; a page's questions in order.
//   get_site_question (viewer): one entry.
//   upsert_site_question (editor): create (always proposed) or update; refuses a question equal
//     to another approved or published one and a variant that breaks the variant rule; saves a
//     near-duplicate flagged. Writes nothing when it refuses.
//   retire_site_question (editor): retires an entry (final; it stays in the bank).
//   record_site_question_review (editor): the fact check of an entry's exact text, by the top model
//     in a run other than the writer's.
//   get_duplicate_report (viewer): every question answered on more than one page, near-duplicate
//     pairs, approved or published questions with no owner page, and flagged entries.
// The fact check gate (ticket 5ZkQWpBtUpTQusW0MyrT; rules under "The fact check gate" in
// site-questions-core.js) is in the functions below, not in the tools, so the console's own editing
// goes through it too: saveQuestion, retireQuestion, reviewQuestion, decideQuestion. Each reads and
// writes the entry in one transaction with its siteQuestionHistory records. A change to a live
// question waits in `pending` and the live text stays; publishIfClear moves it over once its exact
// text has a pass and nothing holds it. decideQuestion (the owner's approve or reject of a held
// change) is NOT an MCP tool: an agent signs in as its member, so the owner's own agents could
// approve what they wrote. It is reached with a console sign-in only (POST /mcp/site-questions/decide), one
// at a time or for the lot (decideQuestions, from the review ticket: site-questions-review.js).
// A person manages a question on the page with a console sign-in too (consoleManage, ticket
// YXo5CdmxpcsFtLGyk5gn; POST /mcp/site-questions/save, /approve and /retire): the same functions, so
// the same rules, fact check and sync as an agent's change.
// The model and run a reviewer gives are what it declares: the server refuses the writer's own run
// and a lesser model, and keeps both on record, but cannot prove them.
// ensureGateBackfill (marker consoleConfig/siteQuestionsFactCheck, run once by every reader of the
// bank) records what was live before the gate as approved ("legacy"), tags each entry's industry and
// applies the first fact check (site-questions-factcheck.json) to every entry whose text it checked.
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
const { isOpusModelId, isFableModelId } = require("./model-suggest");
const { VIS_INDUSTRIES } = require("./visibility-core");
const sourceGuard = require("./source-guard");
const IMPORT = require("./site-questions-import.json");
const FACT_CHECK = require("./site-questions-factcheck.json");

const db = () => require("firebase-admin/firestore").getFirestore();
const COLLECTION = "siteQuestions";
const MARKERS = "consoleConfig";
const MARKER = "siteQuestionsImport";
const HISTORY = "siteQuestionHistory";
const GATE_MARKER = "siteQuestionsFactCheck";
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

// Advanced tier or above: Claude Opus, or Fable.
const isTopModel = (id) => isOpusModelId(id) || isFableModelId(id);

// Read one entry, let `fn(entry)` say what to write, and write it with its history in one transaction,
// so a review never lands on text that changed under it. fn -> {error} | {set, events, ...result}.
async function mutate(store, id, fn) {
  const ref = store.collection(COLLECTION).doc(id);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { error: `No question "${id}" in the Answer Engine.` };
    const out = fn(core.normaliseEntry(id, snap.data()));
    if (out.error) return out;
    // Every fail, hold and decision stays on the entry, by its text's hash (verdicts, site-questions-core.js).
    const seq = addEvents(tx, store, id, out.events, Number((snap.data() || {}).historySeq) || 0);
    const set = { ...out.set, ...(out.set && out.entry && out.entry.verdicts.length ? { verdicts: core.storedVerdicts(out.entry) } : {}), ...seq };
    if (Object.keys(set).length) tx.update(ref, set);
    return out;
  });
}
// Writes an entry's events, each with the entry's next number, so the history keeps the order they were
// saved in whatever the clock says (core.newestFirst). `last` is the entry's historySeq, read in the same
// transaction; the caller writes the returned one with the entry.
function addEvents(tx, store, id, events, last = 0) {
  const now = Date.now(), list = events || [];
  list.forEach((ev, i) => tx.set(store.collection(HISTORY).doc(`${id}~${now.toString(36)}${crypto.randomBytes(3).toString("hex")}`), {
    entryId: id, at: new Date(now), seq: last + i + 1, event: ev.event, before: ev.before || null, after: ev.after || null, why: ev.why || "", by: ev.by || "",
    agent: ev.agent || null, review: ev.review || null, decision: ev.decision || null, hash: ev.hash || "",
  }));
  return list.length ? { historySeq: last + list.length } : {};
}

// What was live before the gate stays live: each approved, published or retired entry's text is
// recorded as approved ("legacy"). Its sources and first fact check come from the seed when the text
// is still the one that was checked. Runs once; a second run at the same time finds each entry done.
async function ensureGateBackfill(store = db()) {
  const marker = store.collection(MARKERS).doc(GATE_MARKER);
  if ((await marker.get()).exists) return { done: false };
  const docs = (await store.collection(COLLECTION).get()).docs;
  let legacy = 0, checked = 0;
  for (let i = 0; i < docs.length; i += BATCH) {
    await Promise.all(docs.slice(i, i + BATCH).map((d) => mutate(store, d.id, (e) => {
      const raw = d.data() || {};
      const set = raw.industry ? {} : { industry: e.industry };
      // Done already (by a run at the same time): counted, not written again.
      if (e.approval && e.approval.kind === "legacy") { legacy++; if (e.review && e.review.runId === FACT_CHECK.runId) checked++; }
      if (e.approval || e.status === "proposed") return { set: Object.keys(set).length ? set : null };
      const s = e.status === "retired" ? null : FACT_CHECK.entries[e.id];
      const fresh = s && s.question === e.question && s.answerHash === core.textHash({ answer: e.answer });
      if (fresh) set.sources = s.sources;
      const hash = core.textHash({ ...e, ...set });
      set.approval = { hash, kind: "legacy", model: "", at: new Date().toISOString() };
      legacy++;
      const events = [];
      if (fresh) {
        checked++;
        set.review = { hash, result: s.result, reason: s.reason, model: FACT_CHECK.model, runId: FACT_CHECK.runId, by: SEED, checkedAt: FACT_CHECK.checkedAt, sourceChecks: s.sourceChecks, competitors: s.competitors };
        events.push({ event: "reviewed", why: "First fact check of what was already on the website.", after: { sources: s.sources }, by: SEED, agent: { runId: FACT_CHECK.runId, model: FACT_CHECK.model }, review: set.review, hash });
      }
      return { set, events };
    })));
  }
  await marker.set({ doneAt: FieldValue.serverTimestamp(), entries: docs.length, legacy, checked });
  // What the first fact check held goes to the owner on the one review ticket, never one each.
  await require("./site-questions-review").keepQuietly("backfill");
  return { done: true, legacy, checked };
}
// Two questions the owner asked for on 2 Jan 2027 (ticket mfWF1BtBg0yDwjS62WTn), each on its own comparison page.
// Proposed like any new question: a competitor's name holds them for the owner, and another run fact checks them
// first. The answers say nothing about the other company, only what Personalisation Hub's own articles say.
const RIVALS_MARKER = "siteQuestionsQueueRivals";
const HELP = "https://personalisationhub.com/support-centre/";
const helpSource = (path, title) => ({ kind: "help-article", url: `${HELP}${path}/`, title, publisher: "" });
const QUEUE_RIVAL_ENTRIES = [
  { id: "booxi-alternatives-01", question: "What can a retailer use instead of Booxi?", ownerPath: "/booxi-alternatives/", ref: "virtual-queue-appointments-16",
    answer: "Personalisation Hub, if you want appointments and the walk-in queue in one place. Booked customers check in on arrival, walk-ins join the virtual queue, and store staff run both from the staff tablet. It is installed in your own AWS account, in the AWS Region you choose, so the records are stored there." },
  { id: "qudini-alternatives-01", question: "What can a retailer use instead of Verint Appointment Booking and Queue Management (formerly Qudini)?", ownerPath: "/qudini-alternatives/", ref: "virtual-queue-appointments-17",
    answer: "Personalisation Hub covers both jobs. Shoppers join the queue from a QR code or are added by staff, and get an SMS when it is their turn. Customers can also book a time and check in on arrival, and staff run both from the staff tablet. It is installed in your own AWS account, in the AWS Region you choose." },
].map(({ ref, ...e }) => ({ ...e, source: { kind: "visibility", ref }, slugs: ["virtual-queue-appointments"], sources: [
  helpSource("appointment-bookings/enable-appointment-bookings", "Enable appointment bookings"), helpSource("getting-started/about-personalisation-hub", "About Personalisation Hub"),
  helpSource("queue-management/pick-up-a-visitor-from-the-queue", "Pick up a visitor from the queue"),
  helpSource("getting-started/where-is-my-data-stored-and-how-is-the-platform-secured", "Where is my data stored and how is the platform secured?"),
] }));
// Runs once, in one transaction with its marker, so two first calls at once add each question once. One
// already asked, under any id, is not added again.
async function ensureQueueRivals(store = db()) {
  const marker = store.collection(MARKERS).doc(RIVALS_MARKER);
  if ((await marker.get()).exists) return { added: 0 };
  const all = await loadAll(store);
  return store.runTransaction(async (tx) => {
    const snaps = await Promise.all([marker, ...QUEUE_RIVAL_ENTRIES.map((e) => store.collection(COLLECTION).doc(e.id))].map((r) => tx.get(r)));
    if (snaps[0].exists) return { added: 0 };
    let added = 0;
    QUEUE_RIVAL_ENTRIES.forEach(({ id, ...input }, i) => {
      if (snaps[i + 1].exists) return;
      const r = core.entryFromInput(input, null, all);
      if (r.errors.length || all.some((o) => o.status !== "retired" && core.questionKey(o.question) === core.questionKey(input.question))) return;
      const author = { runId: RIVALS_MARKER, model: "", by: SEED, at: new Date().toISOString(), why: `To win the visibility question ${input.source.ref}.` };
      const p = core.planUpsert(null, r.fields, r.nearDuplicates.length ? { nearDuplicates: r.nearDuplicates } : null, author);
      const seq = addEvents(tx, store, id, [{ event: "created", after: p.after, why: author.why, by: SEED, agent: agentOf(author), hash: core.textHash(r.fields) }]);
      tx.set(store.collection(COLLECTION).doc(id), { ...p.set, ...seq, createdAt: FieldValue.serverTimestamp(), createdByEmail: SEED, ...stampOf(SEED) });
      added++;
    });
    tx.set(marker, { doneAt: FieldValue.serverTimestamp(), added });
    return { added };
  });
}
// The import, the backfill, then the two questions: every reader of the bank goes through here.
async function ensureReady(store = db()) {
  await ensureSiteQuestionsImport(store);
  await ensureGateBackfill(store);
  await ensureQueueRivals(store);
}

const stampOf = (by) => ({ updatedAt: FieldValue.serverTimestamp(), updatedByEmail: by });
const need = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
// The writer: why, and which run of which model. Every change of facts has both on record.
function authorFrom(a, by) {
  const author = { runId: need(a.runId, core.GATE_LIMITS.runId), model: need(a.model, core.GATE_LIMITS.model), by, at: new Date().toISOString(), why: need(a.why, core.GATE_LIMITS.why) };
  const missing = [...(author.why ? [] : ["why (what this change is for, e.g. the visibility question it aims to win)"]), ...(author.runId ? [] : ["runId (an id for this run: the fact check must come from another)"])];
  return { author, missing };
}
const syncedPages = async (store) => core.syncedPageIds((await store.collection("siteQuestionPages").get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
const agentOf = (x) => (x && (x.runId || x.model) ? { runId: x.runId, model: x.model } : null);

// `e` with what `set` stores, then published over the live version when it is clear.
// -> {set, events, entry, blockers}. Publishing is the only way a change reaches the top level of a live entry.
function publishIfClear(e, set, all, by) {
  const stored = JSON.parse(JSON.stringify(set));
  const now = core.normaliseEntry(e.id, { ...e, ...stored });
  if (!now.pending || core.gateOf(now).state !== "clear") return { set, events: [], entry: now, blockers: [] };
  const blockers = core.publishBlockers(now, all);
  if (blockers.length) return { set, events: [], entry: now, blockers };
  const p = core.planPublish(now, new Date().toISOString());
  const entry = core.normaliseEntry(e.id, { ...now, ...p.set });
  const author = core.authorOf(now);
  return { set: { ...set, ...p.set }, events: [{ event: now.pending.offPage ? "taken-off" : entry.status === "retired" ? "retired" : "published", before: p.before, after: p.after, why: author ? author.why : "", by, agent: agentOf(author), review: p.review, decision: p.decision, hash: p.hash }], entry, blockers: [] };
}
// What a write tells its caller: where the change stands and what happens next.
function outcomeOf(e, blockers = []) {
  const waiting = core.isWaiting(e), g = waiting ? core.gateOf(e) : null;
  const again = core.isTakedown(e.pending) ? "The question stays on the website: drop this with withdraw: true." : "Change the text and save it again: this exact text stays refused.";
  const next = !waiting ? "" : blockers.length ? `Not published: ${blockers.join("; ")}.`
    : g.state === "needs-review" ? "Waits for a fact check by the top model in another run (record_site_question_review with this hash)."
      : g.state === "held" ? `Held for Rob: ${g.holds.map((h) => (h.kind === "competitor" ? `names ${h.names.join(", ")}` : h.kind === "no-source" ? "has no source" : "the reviewer referred it")).join("; ")}.${g.review ? "" : " It still needs its fact check first."}`
        : g.state === "failed" ? `The fact check failed: ${g.review.reason} ${again}`
          : g.state === "rejected" ? `Sent back: ${g.decision.comment} ${again}`
            : "Passed its fact check. Set status to publish it.";
  return { status: e.status, live: core.PUSHED_STATUSES.includes(e.status), waiting, check: g ? g.state : "", hash: g ? g.hash : core.textHash(e), holds: g ? g.holds : [], next };
}

// Internal content never enters the Answer Engine (source-guard.js): checked when a text is saved
// and again before anything is published. `q`: what would be stored. "" when it may.
async function internalRefusal(store, q) {
  const why = sourceGuard.questionReason(await sourceGuard.loadContext(store), q);
  return why ? sourceGuard.refusal("This question", why) : "";
}
async function storedRefusal(store, id) {
  const snap = await store.collection(COLLECTION).doc(String(id || "-")).get();
  if (!snap.exists) return "";
  const d = snap.data() || {}, c = core.candidateOf(core.normaliseEntry(snap.id || String(id), d));
  return internalRefusal(store, { ...c, sourceProjectId: d.sourceProjectId });
}

const STALE = "The text has changed since it was shown: read it again.";

// Add or change a question. `baseHash` (the page's) refuses a change made to a text that has moved on. -> {error} | {id, created, entry, nearDuplicates, outcome}
async function saveQuestion(args, by, store = db()) {
  const a = args || {};
  const all = await loadAll(store);
  const known = a.id ? all.find((x) => x.id === String(a.id)) : null;
  if (a.id && !known) return { error: `No question "${a.id}" in the Answer Engine.` };
  const { id: _i, why: _w, runId: _r, model: _m, withdraw: _d, baseHash, sourceProjectId, ...input } = a;
  if (a.withdraw !== true) {
    const stored = known && !sourceProjectId ? ((await store.collection(COLLECTION).doc(known.id).get()).data() || {}).sourceProjectId : null;
    const refused = await internalRefusal(store, { ...(known ? core.candidateOf(known) : {}), ...input, sourceProjectId: sourceProjectId || stored });
    if (refused) return { error: refused };
  }
  const linked = sourceProjectId ? { sourceProjectId: String(sourceProjectId) } : {};
  const { author, missing } = authorFrom(a, by);
  if (!known) {
    if (!Object.prototype.hasOwnProperty.call(a, "source")) return { error: "source is required for a new question: {kind: visibility | search-query | existing-page | release, ref}." };
    const r = core.entryFromInput(input, null, all);
    if (r.errors.length) return { error: r.errors.join(" ") };
    if (missing.length) return { error: `A new question needs ${missing.join(" and ")}.` };
    const id = newId();
    const elsewhere = core.verdictsElsewhere(core.textHash(r.fields), null, all);
    const p = core.planUpsert(null, r.fields, r.nearDuplicates.length ? { nearDuplicates: r.nearDuplicates } : null, author);
    if (elsewhere.length) p.set.verdicts = core.storedVerdicts({ verdicts: elsewhere });
    await store.runTransaction(async (tx) => {
      const seq = addEvents(tx, store, id, [{ event: "created", after: p.after, why: author.why, by, agent: agentOf(author), hash: core.textHash(r.fields) }]);
      tx.set(store.collection(COLLECTION).doc(id), { ...p.set, ...linked, ...seq, createdAt: FieldValue.serverTimestamp(), createdByEmail: by, ...stampOf(by) });
    });
    const entry = core.normaliseEntry(id, JSON.parse(JSON.stringify(p.set)));
    return { id, created: true, entry, nearDuplicates: r.nearDuplicates, all, outcome: outcomeOf(entry) };
  }
  const synced = await syncedPages(store);
  const out = await mutate(store, known.id, (e) => {
    const rest = all.map((o) => (o.id === e.id ? e : o));
    if (baseHash && baseHash !== core.textHash(core.candidateOf(e))) return { error: STALE };
    if (a.withdraw === true) {
      if (Object.keys(input).length) return { error: "withdraw: true drops the waiting change; give nothing else with it." };
      if (!e.pending) return { error: `${e.id} has no waiting change.` };
      const c = core.candidateOf(e);
      return { set: { pending: null, ...stampOf(by) }, events: [{ event: "withdrawn", before: e.pending.retire ? { status: "retired" } : e.pending.changes, why: author.why, by, agent: agentOf(author), hash: core.textHash(c) }], entry: { ...e, pending: null }, near: [], blockers: [] };
    }
    // The change is made to the text as it will be: over a waiting rewording, but not over a waiting
    // retirement or move off the website.
    const base = core.isTakedown(e.pending) ? e : core.candidateOf(e);
    const r = core.entryFromInput(input, base, rest);
    if (r.errors.length) return { error: r.errors.join(" ") };
    const flag = r.nearDuplicates.length ? { nearDuplicates: r.nearDuplicates } : null;
    const p = core.planUpsert(e, r.fields, flag, author, synced);
    if (p.error) return { error: p.error };
    if ((p.textChanged || p.offPage) && missing.length) return { error: `${p.offPage ? "Taking a live question off its page" : "A changed question, answer or source"} needs ${missing.join(" and ")}.` };
    const hash = p.offPage ? p.set.pending.hash : core.textHash(r.fields);
    const judged = { ...e, verdicts: [...e.verdicts, ...core.verdictsElsewhere(hash, e, rest)] };
    const pub = publishIfClear(judged, p.set, rest, by);
    const changed = Object.keys(p.after).length ? [{ event: p.offPage ? "take-off-requested" : pub.entry.pending && core.PUSHED_STATUSES.includes(e.status) ? "change-proposed" : "changed", before: p.before, after: p.after, why: author.why, by, agent: agentOf(author), hash }] : [];
    return { set: { ...pub.set, ...linked, ...stampOf(by) }, events: [...changed, ...pub.events], entry: pub.entry, near: r.nearDuplicates, blockers: pub.blockers };
  });
  if (out.error) return out;
  return { id: known.id, created: false, entry: out.entry, nearDuplicates: out.near, all, outcome: outcomeOf(out.entry, out.blockers) };
}

// Retire a question: at once when it was never live, else once the retirement passes its fact check.
async function retireQuestion(args, by, store = db()) {
  const a = args || {};
  const all = await loadAll(store);
  const known = all.find((x) => x.id === String(a.id || ""));
  if (!known) return { error: `No question "${a.id}" in the Answer Engine.` };
  const { author, missing } = authorFrom({ ...a, why: a.reason }, by);
  const out = await mutate(store, known.id, (e) => {
    if (e.status === "retired" || (e.pending && e.pending.retire)) return { entry: e, changed: false };
    const kids = all.filter((x) => x.parentId === e.id && x.status !== "retired");
    if (kids.length) return { error: `${e.id} has live variants (${kids.map((x) => x.id).join(", ")}): retire them or give them another parent first.` };
    if (e.status === "proposed") {
      const set = { status: "retired", flag: null, pending: null, approval: { hash: core.textHash({ ...e, status: "retired" }), kind: "not-live", model: "", at: new Date().toISOString() } };
      return { set: { ...set, ...stampOf(by) }, events: [{ event: "retired", before: { status: e.status }, after: { status: "retired" }, why: author.why, by, agent: agentOf(author), hash: set.approval.hash }], entry: { ...e, ...set }, changed: true };
    }
    if (missing.length) return { error: `Retiring a live question needs ${missing.join(" and ").replace("why (what this change is for, e.g. the visibility question it aims to win)", "reason")}.` };
    const hash = core.textHash({ ...e, status: "retired" });
    const pending = { changes: {}, retire: true, author, hash, flag: null, review: null, decision: null };
    return { set: { pending, ...stampOf(by) }, events: [{ event: "retire-requested", before: { status: e.status }, after: { status: "retired" }, why: author.why, by, agent: agentOf(author), hash }], entry: { ...e, pending }, changed: true };
  });
  if (out.error) return out;
  return { id: known.id, was: known.status, changed: out.changed, entry: out.entry, outcome: outcomeOf(out.entry) };
}

// Record a fact check of an entry's exact text (the waiting change, else the text it has), and
// publish the change when that clears it. -> {error} | {id, published, outcome, review}
async function reviewQuestion(args, by, store = db()) {
  const a = args || {};
  if (a.result === "pass") { const refused = await storedRefusal(store, a.id); if (refused) return { error: refused }; }
  const all = await loadAll(store);
  const out = await mutate(store, String(a.id || ""), (e) => {
    const r = core.reviewFromInput(a, e, { isTopModel });
    if (r.errors.length) return { error: r.errors.join(" ") };
    const review = { ...r.review, by, checkedAt: new Date().toISOString() };
    const onChange = e.pending && core.textHash(e) !== review.hash;
    const pub = publishIfClear(e, onChange ? { pending: { ...e.pending, review } } : { review }, all.map((o) => (o.id === e.id ? e : o)), by);
    return { set: { ...pub.set, ...(pub.events.length ? stampOf(by) : {}) }, events: [{ event: "reviewed", by, agent: agentOf(review), review, hash: review.hash }, ...pub.events], entry: pub.entry, published: pub.events.length > 0, blockers: pub.blockers, review };
  });
  if (out.error) return out;
  return { id: out.entry.id, published: out.published, entry: out.entry, review: out.review, marks: out.entry.status === "retired" ? [] : core.marksOf(out.entry), outcome: outcomeOf(out.entry, out.blockers) };
}

// The owner's decision on a held text, bound to the exact text shown. Console sign-in only. An approval
// publishes in the same write: a waiting change replaces the live version, a proposed question goes live.
// For a live question whose own text is held it clears its marks, or marks it sent back; the website and
// its approval stay as they are. `bank`: every entry, when the caller has read them.
async function decideQuestion(args, by, store = db(), bank = null) {
  const a = args || {};
  const decision = String(a.decision || ""), comment = need(a.comment, core.GATE_LIMITS.comment);
  if (!["approved", "rejected"].includes(decision)) return { error: "decision is approved or rejected." };
  if (decision === "rejected" && !comment) return { error: "A rejected change needs a comment for the agent." };
  if (decision === "approved") { const refused = await storedRefusal(store, a.id); if (refused) return { error: refused }; }
  const all = bank || await loadAll(store);
  const out = await mutate(store, String(a.id || ""), (e) => {
    const now = core.gateOf(e), g = core.isWaiting(e) || (e.status !== "retired" && now.review) ? now : null;
    // Held, or sent back earlier and now approved after all.
    const open = g && (g.state === "held" || (g.state === "rejected" && decision === "approved"));
    if (!open) return { error: `${e.id} has nothing held for a decision.` };
    if (String(a.hash || "") !== g.hash) return { error: STALE };
    if (decision === "approved" && !g.review) return { error: "It has not been fact checked yet." };
    const d = { hash: g.hash, decision, comment, by, at: new Date().toISOString() };
    const onChange = e.pending && core.textHash(e) !== g.hash, rest = all.map((o) => (o.id === e.id ? e : o));
    let set = onChange ? { pending: { ...e.pending, decision: d } } : { decision: d };
    if (decision === "approved" && e.status === "proposed" && !e.pending) {
      const r = core.entryFromInput({ status: "approved" }, e, rest);
      if (r.errors.length) return { error: r.errors.join(" ") };
      set = { ...core.planUpsert(e, r.fields, r.nearDuplicates.length ? { nearDuplicates: r.nearDuplicates } : null, null).set, decision: d };
    }
    const pub = publishIfClear(e, set, rest, by);
    return { set: { ...pub.set, ...(pub.events.length ? stampOf(by) : {}) }, events: [{ event: "decided", by, decision: d, review: g.review, hash: g.hash }, ...pub.events], entry: pub.entry, published: pub.events.length > 0, blockers: pub.blockers };
  });
  if (out.error) return out;
  return { id: out.entry.id, published: out.published, entry: out.entry, outcome: outcomeOf(out.entry, out.blockers) };
}

// The owner's decisions on the review ticket, sent together: {items: [{id, hash, decision, comment}]}. Each
// is decided by itself, so one refused (its text has changed) leaves the rest. -> {error} | {results: [{id,
// decision, published, error}]}, in the order given; error is "" when it was saved.
const MAX_DECISIONS = 100;
async function decideQuestions(body, by, store = db()) {
  const items = body && Array.isArray(body.items) ? body.items.map((x) => (x && typeof x === "object" ? x : {})) : [];
  if (!items.length || items.length > MAX_DECISIONS) return { error: `Send 1 to ${MAX_DECISIONS} decisions.` };
  if (new Set(items.map((x) => String(x.id || ""))).size !== items.length) return { error: "Each question is decided once." };
  let all = await loadAll(store);
  const results = [];
  for (const x of items) {
    const id = String(x.id || "");
    let out;
    try { out = id ? await decideQuestion(x, by, store, all) : { error: "id is required." }; } catch (err) {
      require("firebase-functions/logger").error("question bank decision failed", { id, error: String((err && err.stack) || err) });
      out = { error: "It could not be saved. Try again." };
    }
    if (!out.error) all = all.map((o) => (o.id === id ? out.entry : o));
    results.push({ id, decision: String(x.decision || ""), published: Boolean(out.published), error: out.error || "" });
  }
  return { results };
}

// Approve on the page, for the exact text shown (hash): approvalFor says who may. A proposed question whose
// text passed goes live; a held or sent back one takes the owner's decision. Nothing here skips the check.
async function approveQuestion(args, by, { owner = false } = {}, store = db()) {
  const a = args || {}, id = String(a.id || "");
  const e = await loadOne(id || "-", store);
  if (!e) return { error: `No question "${id}" in the Answer Engine.` };
  const can = core.approvalFor(e, { owner });
  if (!can.can) return { error: can.why };
  if (String(a.hash || "") !== core.gateOf(e).hash) return { error: STALE };
  return can.decide ? decideQuestion({ id, hash: a.hash, decision: "approved" }, by, store) : saveQuestion({ id, status: "approved", baseHash: a.hash }, by, store);
}

// What a signed-in editor may do to a question on the page. -> {error} | {id, outcome}
const EDIT_FIELDS = ["question", "answer", "ownerPath", "ownerPageId", "industry", "sources"];
async function consoleManage(action, body, by, opts = {}, store = db()) {
  const b = body && typeof body === "object" ? body : {};
  const id = String(b.id || "");
  if (!id) return { error: "id is required." };
  // A person's change is a run of its own, so an agent's fact check always comes from another.
  const runId = `console-${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
  if (action === "approve") return approveQuestion({ id, hash: b.hash }, by, opts, store);
  const why = need(b.why, core.GATE_LIMITS.why);
  if (!why) return { error: "Say why." };
  if (action === "retire") return retireQuestion({ id, reason: why, runId }, by, store);
  if (action !== "save") return { error: `Unknown action "${action}".` };
  if (!b.hash) return { error: "hash is required: the text the change was made to." };
  const fields = Object.fromEntries(EDIT_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
  if (!Object.keys(fields).length) return { error: "Nothing to save." };
  return saveQuestion({ id, ...fields, why, runId, baseHash: String(b.hash) }, by, store);
}

const isoAt = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null);
// An entry's change history, newest first (core.newestFirst). The order says it, so the number stays inside.
async function historyOf(id, store = db()) {
  const snap = await store.collection(HISTORY).where("entryId", "==", id).get();
  return snap.docs.map((d) => { const h = d.data() || {}; return { ...h, at: isoAt(h.at) }; }).sort(core.newestFirst)
    .map(({ entryId: _e, seq: _s, ...h }) => h);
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
const INDUSTRY_ARG = [core.ALL_INDUSTRIES, ...VIS_INDUSTRIES];
const RUN_ARG = { type: "string", maxLength: core.GATE_LIMITS.runId, description: "An id for this run (e.g. your session id). The fact check must come from another run." };
const MODEL_ARG = { type: "string", maxLength: core.GATE_LIMITS.model, description: "The exact id of the model making this call, e.g. claude-opus-5-6." };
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
      description: "Push the Answer Engine (formerly the Question bank) to personalisationhub.com now (one way: WordPress's ph_faq entries are overwritten from it, never read back into it). Give pageId for one page's entries, or all: true for every synced page plus the drift check (ph_faq entries edited in WordPress are overwritten; entries with no bank id are unpublished, not deleted). Only entries owned by a synced page are pushed (set_site_question_page_sync); approved and published entries are published, retired ones unpublished, proposed ones never leave the console. An entry that fails the Answer Engine's site-wide duplicate check is refused and nothing is written for it. dryRun: true lists what would change and writes nothing. Each action: kind (upsert, unpublish, refuse, skip, console-only), id, pageId, reason, changes; and outcome when not a dry run.",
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
        await ensureReady();
        const out = await getSync().run(a.all === true ? { drift: true, dryRun: a.dryRun === true, by: session.email } : { pageId: a.pageId, dryRun: a.dryRun === true, by: session.email });
        if (!a.dryRun) await audit(session, "sync_site_questions", { pageId: a.pageId || null, all: a.all === true, counts: out.counts, error: out.error || null });
        const changing = out.actions.filter((x) => x.kind !== "console-only" && x.kind !== "skip");
        return textResult({ dryRun: out.dryRun, scope: out.scope, error: out.error || null, counts: out.counts, actions: changing, unchanged: out.actions.length - changing.length, cacheRefresh: out.cacheRefresh || null });
      },
    },
    {
      name: "get_sync_status",
      description: "The sync of the Answer Engine (formerly the Question bank) to personalisationhub.com: each entry's sync state (synced, pending, failed with the reason, console-only) and last sync time (UTC and Sydney time), the synced pages, the last run and the last daily drift check, and the sync log (what was pushed, unpublished, overwritten after an edit in WordPress, refused or failed). pageId limits the entries to one page.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { pageId: PAGE_ID, logLimit: { type: "integer", minimum: 1, maximum: 200, description: "Log entries, newest first (default 50)." } }, additionalProperties: false },
      async run(args) {
        const a = args || {};
        await ensureReady();
        return textResult(await getSync().status({ pageId: a.pageId || null, limit: a.logLimit || 50 }));
      },
    },
    {
      name: "set_site_question_page_sync",
      description: "Mark a personalisationhub.com page as synced (its FAQ section is the ph_faq loop grid, so its entries in the Answer Engine (formerly the Question bank) are pushed) or not (its entries stay console-only, and any it had on WordPress are unpublished). Admin only. Turning it on pushes the page's approved and published entries at once.",
      scope: "board.write",
      role: "admin",
      inputSchema: {
        type: "object",
        properties: { pageId: PAGE_ID, synced: { type: "boolean" }, path: { type: "string", description: "The page's path, e.g. \"/broadsign-alternative/\" (default: its entries' ownerPath)." } },
        required: ["pageId", "synced"], additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        await ensureReady();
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
      description: "The Answer Engine (formerly the Question bank), Support › Answer Engine: the master copy of every question answered on personalisationhub.com, each with exactly one owner page. Filter by page (its questions in the page's order), status (proposed, approved, published, retired; retired entries are left out unless asked for) slug (an industry or topic slug the question serves), industry and check (needs-review: the reviewer's queue, a waiting change or a live question whose exact text has no fact check; held: waits for Rob; failed: back to the agent; waiting: any change not published yet; passed, no-source, competitor). question, answer and status are the LIVE version while a change waits. Each entry: id, question, answer (plain text; links written [text](/path/)), links, ownerPath, ownerPageId (WordPress page id), order, status, source {kind: visibility | search-query | existing-page | release, ref}, slugs, parentId (the owner question a variant narrows), flag (near-duplicates found on its last write), industry (an industry slug or all-industries), sources [{kind, url, title, publisher}], review (the last fact check), marks (why a live question needs attention: failed, rejected (sent back by Rob), needs-rob, unchecked, no-source, competitor), waiting (the text to check or approve: question, answer, sources, retire, hash, state, holds, review, author), approval, updatedAt, updatedByEmail.",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: { page: PAGE_ARG, status: STATUS_ARG, slug: { type: "string" }, industry: { type: "string", enum: INDUSTRY_ARG }, check: { type: "string", enum: core.CHECK_FILTERS }, includeRetired: { type: "boolean", description: "Also list retired entries (default false)." } },
        additionalProperties: false,
      },
      async run(args) {
        await ensureReady();
        const all = await loadAll();
        const out = core.filterEntries(all, args || {}).map(core.entryView);
        return textResult({ count: out.length, questions: out });
      },
    },
    {
      name: "get_site_question",
      description: "One entry of the Answer Engine (formerly the Question bank) by id (see list_site_questions), with its variants' ids, the entries it was flagged as a near-duplicate of, hash (of the text a fact check would cover now) and its change history, newest first: event, before, after, why, by, agent {runId, model}, review, decision.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      async run(args) {
        await ensureReady();
        const all = await loadAll();
        const e = all.find((x) => x.id === String((args || {}).id || ""));
        if (!e) return toolError(`No question "${(args || {}).id}" in the Answer Engine.`);
        return textResult({ ...core.entryView(e), hash: core.textHash(core.candidateOf(e)), verdicts: e.verdicts, history: await historyOf(e.id), variants: core.sortEntries(all.filter((x) => x.parentId === e.id)).map((x) => ({ id: x.id, question: x.question, ownerPath: x.ownerPath, status: x.status })) });
      },
    },
    {
      name: "upsert_site_question",
      description: `Add a question (no id) to the Answer Engine (formerly the Question bank), or change one (id). Each question has exactly one owner page: a question whose normalised text (case, punctuation, s/z spelling, contractions, hyphens, stop words and plurals ignored) equals another approved or published question is refused and nothing is written; update that one, or word yours as a narrower variant of it. A near-duplicate (word overlap of ${core.NEAR_DUPLICATE_THRESHOLD * 100}% or more, or a short question's words all in the other) is saved and flagged for a person to mark as a variant (parentId) or reword. A variant (parentId) has its own owner page, its answer links to its parent's owner page as [text](/parent-path/), and it does not repeat its parent's question. A new question always starts as proposed, whatever its source: the weekly rankings run adds get_visibility_summary's absentQuestions as source {kind: "visibility", ref: <visibility question id>} and new buyer questions as {kind: "search-query", ref: <the search>}. Status then only moves forward (proposed, approved, published); an approved or published question needs ownerPath. A question or answer that names a competitor with a comparison page (Broadsign, onQ Digital, Fusion Signage, Engagis, OptiSigns, ...) is refused on any page that is not a comparison page, so never put it on a feature or industry page: its owner is that competitor's page, e.g. /fusion-signage-alternative/, also the default when a new question names one competitor and gives no ownerPath. Answers are plain text; write a link as [text](/path/) or [text](https://...). Nothing is published on your word: a new question, or a changed question, answer or source, needs why and runId, and is published only after the top Claude model passes that exact text in another run (record_site_question_review). Until then a live question keeps its live version. A change that names a competitor or has no source is held for Rob even after a pass, so give sources. A text that failed, or that Rob sent back, stays refused whoever checks it again or types it again: change it. Taking a live question off its page (ownerPageId null, or a page that is not synced) waits for a check like a retirement, needs why and runId, and is a call of its own. A status you ask for before the pass is applied when it clears. The answer says where the change stands (check, hash, next). withdraw: true drops a waiting change.`,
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
            properties: { kind: { type: "string", enum: core.SOURCE_KINDS }, ref: { type: "string", description: "The visibility question id, or the search query; for existing-page, the page; for release, the release id." } },
            required: ["kind"], additionalProperties: false,
          },
          sources: {
            type: "array", maxItems: core.GATE_LIMITS.sources, description: "What the answer's facts rest on (not where the question came from: that is source). Replaces the whole list.",
            items: {
              type: "object",
              properties: { kind: { type: "string", enum: core.SOURCE_TYPES, description: "help-article: a personalisationhub.com/support-centre/ page." }, url: { type: "string" }, title: { type: "string" }, publisher: { type: "string", description: "Required for external." } },
              required: ["kind", "url"], additionalProperties: false,
            },
          },
          industry: { type: "string", enum: INDUSTRY_ARG, description: "Default: its industry page's, or the one industry in slugs, else all-industries." },
          sourceProjectId: { type: "string", description: "The project the answer's facts come from, if one (list_projects). Only a Platform project: Internal operations content, or a project with no type, is refused." },
          why: { type: "string", maxLength: core.GATE_LIMITS.why, description: "What this change is for, e.g. the visibility question it aims to win. Kept in the history." },
          runId: RUN_ARG,
          model: MODEL_ARG,
          withdraw: { type: "boolean", description: "With id only: drop this question's waiting change and keep the live version." },
          slugs: { type: "array", items: { type: "string" }, maxItems: core.SQ_LIMITS.slugs, description: "The industry or topic slugs it serves, e.g. grocery, omnichannel-personalisation." },
          parentId: { type: ["string", "null"], description: "For a variant: the id of the owner question it narrows." },
        },
        additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        await ensureReady();
        const r = await saveQuestion(a, session.email);
        if (r.error) return toolError(`Nothing was written. ${r.error}`);
        await audit(session, "upsert_site_question", { id: r.id, created: r.created, status: r.entry.status, check: r.outcome.check, runId: need(a.runId, core.GATE_LIMITS.runId), flagged: r.nearDuplicates.length > 0 });
        const c = core.candidateOf(r.entry);
        return textResult({ id: r.id, created: r.created, ownerPath: c.ownerPath, order: c.order, industry: c.industry, ...r.outcome, flagged: r.nearDuplicates.length > 0, nearDuplicates: r.nearDuplicates.map((n) => ({ ...n, question: (r.all.find((x) => x.id === n.id) || {}).question || "" })) });
      },
    },
    {
      name: "retire_site_question",
      description: "Retire an entry of the Answer Engine (formerly the Question bank): it stops counting for the one-owner-page rule and drops out of lists (list_site_questions includeRetired shows it), but stays in the Answer Engine. Final: to answer it again, add a new entry. A live question stays on the website until the top Claude model passes the retirement in another run (record_site_question_review), and is held for Rob when it names a competitor or has no source; one that was never published retires at once. A question with live variants cannot be retired until they are retired or given another parent.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { id: { type: "string" }, reason: { type: "string", maxLength: core.GATE_LIMITS.why, description: "Why. Required for a live question; kept in the history." }, runId: RUN_ARG, model: MODEL_ARG }, required: ["id"], additionalProperties: false },
      async run(args, session) {
        const a = args || {};
        await ensureReady();
        const r = await retireQuestion(a, session.email);
        if (r.error) return toolError(`Nothing was written. ${r.error}`);
        if (r.changed) await audit(session, "retire_site_question", { id: r.id, was: r.was, reason: need(a.reason, 300), check: r.outcome.check });
        return textResult({ id: r.id, changed: r.changed, was: r.was, ...r.outcome });
      },
    },
    {
      name: "record_site_question_review",
      description: "Record the fact check of one question's exact text in the Answer Engine (formerly the Question bank), in a run that did not write it. The queue is list_site_questions {check: \"needs-review\"}. For each: open every source and check each claim in the answer against it (a Help Centre link in the answer counts as a source only if you list it in sourceChecks with supports: true); then record pass (every claim supported), fail (a claim is wrong or unsupported by its source: it goes back to the agent) or needs-rob (you cannot tell, or there is no source). For a retirement, pass means it is right to take the question off the website. Send the hash you were given: if the text has changed the call is refused. Refused too: a model below Claude Opus, the run that wrote the text, and a pass without a supporting source. A pass publishes the waiting change at once unless it is held for Rob (names a competitor, has no source). For a move off its page (waiting.offPage), pass means the same. A later check of the same text never lifts an earlier fail, needs-rob or flagged competitor: the stricter result stands (check and next say so), and only a changed text (fail) or Rob's approval (held) moves it on. On a live question with no waiting change the result only marks it; nothing is taken off the website.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          hash: { type: "string", description: "The hash of the text you checked: waiting.hash, or hash from get_site_question." },
          result: { type: "string", enum: core.REVIEW_RESULTS },
          reason: { type: "string", maxLength: core.GATE_LIMITS.reason, description: "One or two sentences; for fail or needs-rob, name the claim." },
          model: MODEL_ARG,
          runId: { ...RUN_ARG, description: "An id for this review run; never the run that wrote the text." },
          sourceChecks: { type: "array", maxItems: core.GATE_LIMITS.checks, items: { type: "object", properties: { url: { type: "string" }, supports: { type: "boolean" }, note: { type: "string", maxLength: core.GATE_LIMITS.note } }, required: ["url", "supports"], additionalProperties: false } },
          competitors: { type: "array", maxItems: core.GATE_LIMITS.competitors, items: { type: "string" }, description: "Any competitor the question or answer names that is not tracked yet." },
        },
        required: ["id", "hash", "result", "reason", "model", "runId"], additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        await ensureReady();
        const r = await reviewQuestion(a, session.email);
        if (r.error) return toolError(`Nothing was written. ${r.error}`);
        await audit(session, "record_site_question_review", { id: r.id, result: r.review.result, model: r.review.model, runId: r.review.runId, hash: r.review.hash, published: r.published });
        return textResult({ id: r.id, result: r.review.result, published: r.published, marks: r.marks, ...r.outcome });
      },
    },
    {
      name: "get_duplicate_report",
      description: `The site-wide duplicate report of the Answer Engine (formerly the Question bank): sameQuestion (every question answered on more than one page, with each page: path, WordPress page id, entry id and status), nearDuplicates (pairs of questions with ${core.NEAR_DUPLICATE_THRESHOLD * 100}% or more word overlap, or where every word of a short question of fewer than ${core.MIN_TOKENS} words is in the other (contained: true), each with the pages answering either), noPage (approved or published questions with no owner page path or WordPress page id), flagged (entries a write flagged as near-duplicates, for a person to mark as a variant or reword) and counts. Retired entries are left out.`,
      scope: "board.read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run() {
        await ensureReady();
        return textResult(core.duplicateReport(await loadAll()));
      },
    },
    ...syncTools,
  ];
}

module.exports = { siteQuestionTools, ensureSiteQuestionsImport, ensureGateBackfill, ensureQueueRivals, RIVALS_MARKER, ensureReady, saveQuestion, retireQuestion, reviewQuestion, decideQuestion, decideQuestions, approveQuestion, consoleManage, historyOf, HISTORY, GATE_MARKER, loadAll, loadOne, COLLECTION, MARKER };
