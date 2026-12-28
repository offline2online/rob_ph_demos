"use strict";
// Question bank → personalisationhub.com, one way (ticket fAppe7i1v2DIeG6vL5iS). The bank
// (siteQuestions, written only by the MCP tools in site-questions.js) is the only place a question
// changes; this pushes each change to WordPress's ph_faq post type over REST (ph-faq/v1, from
// ph-website/snippets/ph-industry-enhancements/faq-entries.php) as the ph-mcp user. Nothing is read
// back into the bank. The rules (what is pushed, the comparison, the duplicate refusal, the plan)
// are pure, in site-questions-core.js; this module is the I/O.
//
// When it runs (this project has no scheduler jobs, see index.js):
//   - a bank entry is written (onSiteQuestionWritten): that entry, at once;
//   - a page's synced flag changes (onSiteQuestionPageWritten): that page's entries;
//   - the backlog automation writes systemStatus/pipeline (every few minutes): retryIfDue() pushes
//     entries still pending, and failed ones that are not refusals, at most every 2 minutes;
//   - the hourly aceToGa4 call: driftIfDue(), once a day, lists every ph_faq entry, overwrites
//     what differs from the bank and unpublishes (never deletes) entries the bank does not own;
//   - MCP sync_site_questions (one page or all, dry run) and get_sync_status.
// Each push reads the entry back and compares title, content, owner page, order and status; a
// mismatch retries once, then the entry is "failed" with the reason. After a page's pushes it asks
// WordPress to clear that page's caches (POST ph-faq/v1/refresh; "unavailable" until the site has
// the route) and fetches the page, its ?format=md twin and /llms.txt with a cache-busting query.
// One push per entry at a time: before it writes to WordPress, a run claims a short lease on the
// entry's siteQuestionSync record in a Firestore transaction. A second run that finds the lease held
// does not push (two upserts racing create two ph_faq posts with one bank id); it marks the record
// "requeue", and the holder leaves the entry pending when it finishes, so the retry sweep pushes the
// newer text. Any second ph_faq entry with the same bank id found anyway (read back after a push, or
// by any run that lists it) is unpublished by its post id, keeping one.
// The credential is the "phwordpress" key in Settings → Integrations & MCP (media-keys.js): the
// ph-mcp user's application password, checked to be ph-mcp before every run. Never another user.
const core = require("./site-questions-core");

const PAGES = "siteQuestionPages";
const RECORDS = "siteQuestionSync";
const LOG = "siteQuestionSyncLog";
const STATE_DOC = ["consoleConfig", "siteQuestionSync"];
const TIMEOUT_MS = 15000;
const RETRY_EVERY_MS = 2 * 60 * 1000;
const DRIFT_EVERY_MS = 24 * 60 * 60 * 1000;
const MAX_RETRIES = 3; // automatic retries of a failed push after the first failure (a refusal is never retried)
const STALE = "changed in the Answer Engine while this push was running: the current text is pushed by the next retry";
const LEASE_MS = 3 * 60 * 1000; // longer than one push (two upserts and two read-backs at 15 s each)
const NO_CREDENTIAL = "WordPress credential not set: an admin adds the ph-mcp application password in Settings → Integrations & MCP (PH website sync, ph-mcp).";

class SyncError extends Error {
  constructor(message, status) { super(message); this.status = status || 0; }
}

// A small ph-faq/v1 client. `basic` is base64("ph-mcp:<application password>").
function createWpClient({ basic, site = core.SYNC_SITE, fetch: fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  async function call(method, path, body, { auth = true, raw = false } = {}) {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const headers = { Accept: "application/json", "User-Agent": "ph-agent-console-sync" };
      if (auth) headers.Authorization = `Basic ${basic}`;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetchImpl(`${site}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      if (raw) return res;
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = null; }
      if (!res.ok) {
        const msg = json && json.message ? String(json.message) : `HTTP ${res.status}`;
        const err = new SyncError(`WordPress ${method} ${path.split("?")[0]}: ${msg}`.slice(0, 400), res.status);
        err.code = json && json.code;
        err.data = json && json.data;
        throw err;
      }
      return json;
    } catch (err) {
      if (err instanceof SyncError) throw err;
      throw new SyncError(`WordPress ${method} ${path.split("?")[0]}: ${String((err && err.name === "AbortError") ? "timed out" : (err && err.message) || err).slice(0, 200)}`, 0);
    } finally { if (timer) clearTimeout(timer); }
  }
  return {
    me: () => call("GET", "/wp-json/wp/v2/users/me?context=edit"),
    list: (ownerPageId) => call("GET", `/wp-json/ph-faq/v1/entries${ownerPageId ? `?owner_page_id=${Number(ownerPageId)}` : ""}`),
    upsert: (payload) => call("POST", "/wp-json/ph-faq/v1/entries", payload),
    unpublish: (bankId) => call("POST", `/wp-json/ph-faq/v1/entries/${encodeURIComponent(bankId)}/unpublish`, {}),
    // An entry with no bank id can't be reached by the sync route: the core REST route for the post type.
    unpublishPost: (postId) => call("POST", `/wp-json/wp/v2/ph-faq/${Number(postId)}`, { status: "draft" }),
    refresh: (ownerPageId) => call("POST", "/wp-json/ph-faq/v1/refresh", { owner_page_id: Number(ownerPageId) }),
    fetchPublic: (path) => call("GET", path, undefined, { auth: false, raw: true }),
  };
}

const iso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null);

// db: Firestore (admin). getBasic(): base64 credential or "" (not set). loadEntries(): normalised bank entries.
// loadEntry(id): that one entry as the bank holds it now, or null (defaults to a lookup in loadEntries()).
function createSiteQuestionSync({ db, getBasic, loadEntries, loadEntry = null, fetch: fetchImpl = globalThis.fetch, now = () => new Date(), logger = console, site = core.SYNC_SITE }) {
  const stateRef = () => db.collection(STATE_DOC[0]).doc(STATE_DOC[1]);
  const currentEntry = loadEntry || (async (id) => (await loadEntries()).find((x) => x.id === id) || null);
  // A run loads the bank once, at its start, and may push an entry minutes later. Before and after
  // writing an entry it re-reads that entry: null when it is unchanged, else {hash} (null hash when
  // it is gone), so text that is no longer current is never pushed or recorded as synced.
  async function changedSince(e) {
    const cur = await currentEntry(e.id);
    const hash = cur ? core.syncHash(cur) : null;
    return hash === core.syncHash(e) ? null : { hash };
  }

  async function loadPages() {
    const snap = await db.collection(PAGES).get();
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  }
  async function loadRecords() {
    const snap = await db.collection(RECORDS).get();
    const out = {};
    for (const d of snap.docs) out[d.id] = d.data() || {};
    return out;
  }
  async function log(entry) {
    await db.collection(LOG).add({ ...entry, at: now() });
  }
  async function record(id, fields) {
    if (!id) return;
    await db.collection(RECORDS).doc(id).set({ ...fields, attemptedAt: now() }, { merge: true });
  }
  const leaseHeld = (r, token) => Boolean(r && r.leaseBy && r.leaseBy !== token && r.leaseUntil && new Date(iso(r.leaseUntil)).getTime() > now().getTime());
  // Claim the entry for this run, or {busy} when another run holds it (then ask that run to requeue).
  async function claim(id, token) {
    const ref = db.collection(RECORDS).doc(id);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const r = snap.exists ? snap.data() || {} : {};
      if (leaseHeld(r, token)) { tx.set(ref, { requeue: true }, { merge: true }); return { busy: true }; }
      tx.set(ref, { leaseBy: token, leaseUntil: new Date(now().getTime() + LEASE_MS), requeue: false, state: "pending", reason: "", attemptedAt: now() }, { merge: true });
      return { busy: false, prev: r };
    });
  }
  // Write the outcome and release the lease. A run that asked for a requeue meanwhile had newer text:
  // a success is left pending, so the retry sweep pushes again.
  async function finish(id, fields, token) {
    const ref = db.collection(RECORDS).doc(id);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const r = snap.exists ? snap.data() || {} : {};
      const out = { ...fields, attemptedAt: now() };
      if (r.leaseBy === token) { out.leaseBy = null; out.leaseUntil = null; out.requeue = false; }
      if (r.requeue && out.state === "synced") { out.state = "pending"; out.reason = "changed again while it was being pushed: it is pushed again by the next retry"; }
      tx.set(ref, out, { merge: true });
      return out;
    });
  }

  // A signed-in client as ph-mcp, or {error}.
  async function client() {
    const basic = String((await getBasic()) || "");
    if (!basic) return { error: NO_CREDENTIAL, missing: true };
    const wp = createWpClient({ basic, site, fetch: fetchImpl });
    try {
      const me = await wp.me();
      const user = String((me && (me.slug || me.username)) || "");
      if (user !== core.SYNC_USER) return { error: `The stored WordPress credential signs in as "${user || "unknown"}", not ${core.SYNC_USER}: nothing is pushed with another account.` };
    } catch (err) {
      return { error: `Could not sign in to WordPress as ${core.SYNC_USER}: ${err.message}` };
    }
    return { wp };
  }

  // Ask the site to clear the page's caches, then fetch the page, its twin and /llms.txt fresh.
  async function refreshCaches(wp, pageId, path) {
    const out = { route: "ok", fetched: 0, at: now().toISOString() };
    try { await wp.refresh(pageId); } catch (err) { out.route = err.status === 404 ? "unavailable" : "failed"; if (out.route === "failed") out.error = err.message; }
    const bust = `ph-sync=${now().getTime().toString(36)}`;
    const urls = path ? [`${path}?${bust}`, `${path}?format=md&${bust}`, `/llms.txt?${bust}`] : [`/llms.txt?${bust}`];
    for (const u of urls) {
      try { const r = await wp.fetchPublic(u); if (r && r.ok) out.fetched++; } catch { /* a warm-up only */ }
    }
    return out;
  }

  // Push one upsert, read back, compare; retry once. -> {ok, view, diffs, error, duplicateOf}
  async function pushOne(wp, e, all) {
    let lastDiffs = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await wp.upsert(core.wpPayload(e, all));
      } catch (err) {
        if (err.status === 409 || err.code === "ph_faq_duplicate") return { ok: false, refused: true, error: `WordPress refused it as a duplicate${err.data && err.data.duplicate_of ? ` of ${err.data.duplicate_of}` : ""}: ${err.message}` };
        if (err.status === 400) return { ok: false, refused: true, error: err.message };
        if (attempt === 2) return { ok: false, error: err.message };
        continue;
      }
      const views = await wp.list(e.ownerPageId);
      const { keep: view, extras } = core.keeperOf((views || []).filter((v) => String(v.bank_id) === e.id), e.ownerPageId);
      lastDiffs = core.compareRemote(e, view, "publish");
      if (!lastDiffs.length) return { ok: true, view, extras };
    }
    return { ok: false, error: `Read back after two pushes still differs: ${lastDiffs.map((d) => d.field).join(", ")}.`, diffs: lastDiffs };
  }

  async function unpublishOne(wp, a) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const view = (a.byPost && a.wpPostId) || !a.bankId ? await wp.unpublishPost(a.wpPostId) : await wp.unpublish(a.bankId);
        const status = String((view && view.status) || "");
        if (status === "draft") return { ok: true, view };
        if (attempt === 2) return { ok: false, error: `Still ${status || "not a draft"} after unpublishing twice.` };
      } catch (err) {
        if (err.status === 404) return { ok: true, view: null };
        if (attempt === 2) return { ok: false, error: err.message };
      }
    }
    return { ok: false, error: "unpublish failed" };
  }

  // One run. scope: {entryId?, entryIds?, pageId?, all?}. dryRun: plan only. drift: also handle
  // ph_faq entries the bank does not own. by: who asked (email, "change", "retry", "drift").
  async function run({ entryId = null, entryIds = null, pageId = null, dryRun = false, drift = false, by = "change" } = {}) {
    const all = await loadEntries();
    const pages = await loadPages();
    const synced = core.syncedPageIds(pages);
    const records = await loadRecords();
    let scope;
    if (entryId) scope = all.filter((e) => e.id === entryId);
    else if (entryIds) scope = all.filter((e) => entryIds.includes(e.id));
    else if (pageId) scope = all.filter((e) => e.ownerPageId === Number(pageId));
    else scope = all;
    // Entries WordPress may hold: pushed now, or pushed before (a record with a post id).
    const pushedHere = scope.filter((e) => core.syncIntent(e, synced) !== "console-only" || (records[e.id] && records[e.id].wpPostId));
    const started = now();
    const result = { dryRun, scope: entryId ? { entryId } : pageId ? { pageId: Number(pageId) } : entryIds ? { entryIds } : { all: true }, at: started.toISOString(), actions: [], counts: {} };

    // Nothing to talk to WordPress about (all console-only, and not a drift run): no credential needed.
    if (!pushedHere.length && !drift) {
      result.actions = core.planSync(scope, [], { all, synced }).map(view);
      result.counts = count(result.actions);
      return result;
    }
    const c = await client();
    if (c.error) {
      result.error = c.error;
      if (!dryRun) {
        for (const e of pushedHere) await record(e.id, { state: "pending", reason: c.error });
        await stateRef().set({ lastRunAt: started, lastRunBy: by, lastError: c.error }, { merge: true });
      }
      result.actions = core.planSync(scope, [], { all, synced }).map(view);
      result.counts = count(result.actions);
      return result;
    }
    const { wp } = c;
    const remote = await wp.list(pageId && !drift ? pageId : 0);
    const lastHash = {};
    for (const [id, r] of Object.entries(records)) if (r.state === "synced" && r.hash) lastHash[id] = r.hash;
    const plan = core.planSync(scope, remote || [], { all, synced, lastHash, wpOnly: drift && !entryId && !entryIds });
    if (dryRun) {
      result.actions = plan.map(view);
      result.counts = count(result.actions);
      return result;
    }

    const touchedPages = new Map(); // pageId -> path
    const byId = new Map(all.map((e) => [e.id, e]));
    const token = `${started.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const claimed = new Map(); // entry id -> its record before this run claimed it
    // Claim each entry this run writes for; one another run is pushing is left to that run.
    const busy = async (a) => {
      if (!a.id || claimed.has(a.id)) return false;
      const c = await claim(a.id, token);
      if (c.busy) {
        result.actions.push({ ...view(a), outcome: "busy", reason: "another push of this entry is running: it is pushed again after it" });
        return true;
      }
      claimed.set(a.id, c.prev || {});
      return false;
    };
    // The entry changed in the bank after this run loaded it: write nothing to WordPress for it and
    // release it. Its record goes back to synced if another run already pushed the current text,
    // else pending, so the retry sweep (or the newer change's own push) sends the current text.
    const stale = async (a, e, ch) => {
      const prev = claimed.get(e.id) || {};
      const keep = prev.state === "synced" && ch.hash && prev.hash === ch.hash;
      await finish(e.id, keep ? { state: "synced", reason: prev.reason || "" } : { state: "pending", reason: STALE }, token);
      result.actions.push({ ...view(a), outcome: "requeued", reason: STALE });
    };
    const unpublishExtra = async (bankId, x, keep, pageId, path) => {
      const a = core.duplicatePostAction(bankId, x, keep);
      const r = await unpublishOne(wp, a);
      await log({ kind: r.ok ? "unpublish" : "failed", entryId: null, bankId, wpPostId: x.id, pageId: a.pageId, reason: r.ok ? a.reason : r.error, by });
      result.actions.push({ ...view(a), outcome: r.ok ? "unpublished" : "failed", ...(r.ok ? {} : { error: r.error }) });
      if (r.ok && a.pageId) touchedPages.set(a.pageId, a.pageId === pageId ? path : (pages.find((p) => Number(p.id) === a.pageId) || {}).path || "");
    };
    for (const a of plan) {
      const e = a.id ? byId.get(a.id) : null;
      if (a.kind === "console-only") continue;
      if (a.kind === "skip") {
        if (e && core.syncIntent(e, synced) === "publish") {
          const r = records[e.id] || {};
          if (!leaseHeld(r, token) && (r.state !== "synced" || r.hash !== core.syncHash(e)) && !(await changedSince(e))) await record(e.id, { state: "synced", reason: "", hash: core.syncHash(e), wpPostId: a.wpPostId || r.wpPostId || null, syncedAt: now(), attempts: 0 });
        } else if (e && e.status === "retired" && records[e.id] && records[e.id].state !== "synced" && !leaseHeld(records[e.id], token) && !(await changedSince(e))) {
          await record(e.id, { state: "synced", reason: "", syncedAt: now(), attempts: 0 });
        }
        result.actions.push(view(a));
        continue;
      }
      if (a.kind === "refuse") {
        if (await changedSince(e)) { result.actions.push({ ...view(a), outcome: "requeued", reason: STALE }); continue; }
        await record(e.id, { state: "failed", reason: a.reason, refused: true, attempts: 0 });
        await log({ kind: "refused", entryId: e.id, bankId: e.id, pageId: a.pageId, reason: a.reason, by });
        result.actions.push({ ...view(a), outcome: "refused" });
        continue;
      }
      if (a.kind === "upsert") {
        if (await busy(a)) continue;
        const before = await changedSince(e);
        if (before) { await stale(a, e, before); continue; }
        const r = await pushOne(wp, e, all);
        const prev = records[e.id] || {};
        if (r.ok) {
          // Changed while it was being pushed: WordPress holds what was current at the push, so the
          // entry is left pending and the newer text is pushed after it, never shown as synced.
          const after = await changedSince(e);
          const done = await finish(e.id, { state: after ? "pending" : "synced", reason: after ? STALE : "", refused: false, hash: core.syncHash(e), wpPostId: r.view ? r.view.id : null, syncedAt: now(), attempts: 0 }, token);
          await log({ kind: a.drift ? "drift" : "push", entryId: e.id, bankId: e.id, pageId: a.pageId, reason: a.reason, changes: (a.changes || []).map(changeText), by });
          touchedPages.set(a.pageId, a.path);
          result.actions.push({ ...view(a), outcome: done.state === "synced" ? "synced" : "requeued" });
          for (const x of r.extras || []) await unpublishExtra(e.id, x, r.view, a.pageId, a.path);
        } else {
          await finish(e.id, { state: "failed", reason: r.error, refused: Boolean(r.refused), attempts: (Number(prev.attempts) || 0) + 1 }, token);
          await log({ kind: "failed", entryId: e.id, bankId: e.id, pageId: a.pageId, reason: r.error, by });
          result.actions.push({ ...view(a), outcome: "failed", error: r.error });
        }
        continue;
      }
      if (a.kind === "unpublish") {
        if (await busy(a)) continue;
        if (e) {
          const before = await changedSince(e);
          if (before) { await stale(a, e, before); continue; }
        }
        const r = await unpublishOne(wp, a);
        if (r.ok) {
          const after = e ? await changedSince(e) : null;
          if (e) await finish(e.id, { state: after ? "pending" : "synced", reason: after ? STALE : "", refused: false, syncedAt: now(), attempts: 0, ...(e.status !== "retired" ? { wpPostId: null } : {}) }, token);
          await log({ kind: a.drift ? "drift" : "unpublish", entryId: a.id, bankId: a.bankId, wpPostId: a.wpPostId || null, pageId: a.pageId, reason: a.reason, changes: (a.changes || []).map(changeText), by });
          if (a.pageId) touchedPages.set(a.pageId, a.path || (pages.find((p) => Number(p.id) === a.pageId) || {}).path || "");
          result.actions.push({ ...view(a), outcome: "unpublished" });
        } else {
          if (e) await finish(e.id, { state: "failed", reason: r.error, attempts: (Number((records[e.id] || {}).attempts) || 0) + 1 }, token);
          await log({ kind: "failed", entryId: a.id, bankId: a.bankId, wpPostId: a.wpPostId || null, pageId: a.pageId, reason: r.error, by });
          result.actions.push({ ...view(a), outcome: "failed", error: r.error });
        }
      }
    }
    const caches = {};
    for (const [pid, path] of touchedPages) {
      if (!pid) continue;
      caches[pid] = await refreshCaches(wp, pid, path);
      for (const a of result.actions) if (a.pageId === pid && a.id && (a.outcome === "synced" || a.outcome === "unpublished")) await record(a.id, { cacheRefresh: caches[pid] });
    }
    result.cacheRefresh = caches;
    result.counts = count(result.actions);
    const st = { lastRunAt: started, lastRunBy: by, lastError: null, lastCounts: result.counts };
    if (drift) st.lastDriftAt = started;
    await stateRef().set(st, { merge: true });
    return result;
  }

  // Pending entries, and failed ones that were not refused and have retries left (the first failure
  // is attempts 1; it is retried at 1, 2 and 3, so up to MAX_RETRIES times), every 2 minutes at most.
  async function retryIfDue() {
    const st = (await stateRef().get()).data() || {};
    const last = st.lastRetryAt ? new Date(iso(st.lastRetryAt)).getTime() : 0;
    if (now().getTime() - last < RETRY_EVERY_MS) return { skipped: true };
    await stateRef().set({ lastRetryAt: now() }, { merge: true });
    const records = await loadRecords();
    const ids = Object.entries(records).filter(([, r]) => r.state === "pending" || (r.state === "failed" && !r.refused && (Number(r.attempts) || 0) <= MAX_RETRIES)).map(([id]) => id);
    if (!ids.length) return { skipped: false, entries: 0 };
    const out = await run({ entryIds: ids, by: "retry" });
    return { skipped: false, entries: ids.length, counts: out.counts, error: out.error || null };
  }

  // The daily drift check: every ph_faq entry against the bank.
  async function driftIfDue() {
    const st = (await stateRef().get()).data() || {};
    const last = st.lastDriftAt ? new Date(iso(st.lastDriftAt)).getTime() : 0;
    if (now().getTime() - last < DRIFT_EVERY_MS) return { skipped: true };
    const synced = core.syncedPageIds(await loadPages());
    if (!synced.size) { await stateRef().set({ lastDriftAt: now() }, { merge: true }); return { skipped: false, reason: "no synced page yet" }; }
    const out = await run({ drift: true, by: "drift" });
    if (out.error) await stateRef().set({ lastDriftAt: now() }, { merge: true });
    return { skipped: false, counts: out.counts, error: out.error || null };
  }

  // get_sync_status: per entry state, the last run, the recent log.
  async function status({ pageId = null, limit = 50 } = {}) {
    const all = await loadEntries();
    const pages = await loadPages();
    const synced = core.syncedPageIds(pages);
    const records = await loadRecords();
    const st = (await stateRef().get()).data() || {};
    const scope = all.filter((e) => e.status !== "retired" || (records[e.id] && records[e.id].wpPostId)).filter((e) => !pageId || e.ownerPageId === Number(pageId));
    const entries = core.sortEntries(scope).map((e) => {
      const s = core.syncStateOf(e, records[e.id], synced);
      const at = iso(s.syncedAt);
      return { id: e.id, question: e.question, ownerPath: e.ownerPath, ownerPageId: e.ownerPageId, status: e.status, sync: s.state, reason: s.reason || "", lastSyncedAt: at, lastSyncedSydney: core.sydneyTime(at), cacheRefresh: s.cacheRefresh ? s.cacheRefresh.route : null };
    });
    const counts = {};
    for (const s of core.SYNC_STATES) counts[s] = entries.filter((e) => e.sync === s).length;
    const logSnap = await db.collection(LOG).orderBy("at", "desc").limit(Math.min(Math.max(Number(limit) || 50, 1), 200)).get();
    const lastRun = iso(st.lastRunAt);
    return {
      site: site, user: core.SYNC_USER,
      syncedPages: pages.filter((p) => p.synced === true).map((p) => ({ pageId: Number(p.id), path: p.path || "" })),
      lastRunAt: lastRun, lastRunSydney: core.sydneyTime(lastRun), lastRunBy: st.lastRunBy || null, lastError: st.lastError || null,
      lastDriftAt: iso(st.lastDriftAt), lastDriftSydney: core.sydneyTime(iso(st.lastDriftAt)),
      counts, entries,
      log: logSnap.docs.map((d) => { const x = d.data() || {}; return { at: iso(x.at), atSydney: core.sydneyTime(iso(x.at)), kind: x.kind, entryId: x.entryId || null, bankId: x.bankId || "", pageId: x.pageId || null, reason: x.reason || "", changes: x.changes || [] }; }),
    };
  }

  return { run, retryIfDue, driftIfDue, status, client };
}

const changeText = (d) => `${d.field}: ${String(d.wordpress == null ? "" : d.wordpress).slice(0, 200)} → ${String(d.bank == null ? "" : d.bank).slice(0, 200)}`;
const view = (a) => ({ kind: a.kind, id: a.id || null, bankId: a.bankId || "", wpPostId: a.wpPostId || null, pageId: a.pageId || null, path: a.path || "", reason: a.reason || "", changes: (a.changes || []).map(changeText) });
function count(actions) {
  const out = {};
  for (const a of actions) { const k = a.outcome || a.kind; out[k] = (out[k] || 0) + 1; }
  return out;
}

// The ph-mcp credential from Settings → Integrations & MCP ("phwordpress", media-keys.js) as base64, or "".
async function basicFromKeys(db, encKeyValue) {
  const mediaKeys = require("./media-keys");
  const key = mediaKeys.keyBytes(encKeyValue);
  if (!key) return "";
  const snap = await db.collection(mediaKeys.COLLECTION).doc("phwordpress").get();
  const box = snap.exists ? (snap.data() || {}).box : null;
  return box ? mediaKeys.wpBasic(mediaKeys.decrypt(key, "phwordpress", box)) : "";
}

module.exports = { createSiteQuestionSync, createWpClient, basicFromKeys, SyncError, PAGES, RECORDS, LOG, STATE_DOC, NO_CREDENTIAL, RETRY_EVERY_MS, DRIFT_EVERY_MS, MAX_RETRIES, LEASE_MS };
