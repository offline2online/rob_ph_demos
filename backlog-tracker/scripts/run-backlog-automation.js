// Runs inside .github/workflows/backlog-automation.yml, on a fully trusted
// GitHub-hosted runner, authenticated with that run's own ephemeral
// GITHUB_TOKEN (see the workflow's `permissions:` block) — never with a
// long-lived PAT, and never with anything handed to a Claude Code session.
//
// Why this exists: the "Notify Claude" Routine fires a brand-new, bare
// Claude Code session with no repo checked out and no GitHub-aware tools —
// it can investigate and implement a fix locally, but it structurally has
// no way to push a branch or open a PR itself (see backlog-tracker/README.md
// "Notify Claude can't push — how a fix actually reaches GitHub" for the
// full story of why, and why we deliberately did NOT hand that session a
// real GitHub credential: backlogItems are publicly, unauthenticatedly
// writable, so a malicious backlog item's `desc` could otherwise prompt-
// inject that session into leaking a push-capable secret). Instead, the
// Routine packages its finished fix as plain file contents into Firestore
// (`patchFiles` + `patchReady: true` on the item) and this script — running
// with no AI involved at all, on a schedule — turns that into real commits
// using the runner's own credentials.
//
// Since the deployment train (see "The deployment train" further down), a
// ticket does NOT get its own branch and PR: it becomes one commit on its
// project's single integration branch, `deploy/<project-slug>`. One project
// therefore has one PR per release, not one per ticket, which is what
// removed the merge conflicts two concurrent tickets used to guarantee.
// The steps this script runs, each driven by one Firestore flag:
//
//   backlogItems.patchReady      -> processApplyPatch: commit on the train
//   backlogItems.revertRequested -> processRevertFromTrain: take a rejected
//                                   ticket's commits back off the train
//   projects.trainReady          -> processDeployTrain: merge the whole
//                                   train to main as one PR, one version
//                                   bump, and reset the branch
//   backlogItems.revertReady     -> processRevertPr: undo something already
//                                   merged to main (still its own PR)
//
// `mergeReady`/`mergePrNumber` (processMergePr, reconcileHumanMergedPrs)
// are the pre-train per-ticket merge path, kept only so cards that were
// already in flight when the train shipped can still finish. Nothing
// writes them for new work.
//
// Idempotent and safe to run on a schedule: a record only gets processed
// while its own flag is still true, and the flag is cleared as part of the
// same write that records success.

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { buildIndexFromArticleFiles, validateIndexAgainstArticleFiles, serializeIndex } = require("./faq-index-lib");
// Shared with functions/index.js's onBacklogItemTrainLockRecompute — see
// that file for the "why" (fixes the stuck-trainLocked bug). Kept as its
// own dependency-free module specifically so it's unit-testable
// (test/train-lock.test.js) without requiring this whole script, which
// runs main() for real the moment it's required (see the bottom of this
// file).
const { trainLockShouldClear, trainHandover, IN_FLIGHT_TRAIN_STATUSES, DEPLOY_ROUTINE_ABANDONED_MS, wordpressHandoverNoteText, hasWordPressSide, wordpressStepGate, wordpressGateNoteText, consumedClickStamp, deployClickWillHandOver, deployClickFailed, isWaitingForSessionNote, WAITING_FOR_SESSION_NOTE, SESSION_FAILED_NOTE, toMillis: clickMillis, unservedDeployFire, deployRetryPlan, lateDeployReport, deployFireWillRetry, deployRetryNote, DEPLOY_RETRY_MAX } = require("../functions/train-lock");
// Release groups (Flow 9/9): projects that ship in one deployable share one
// train — the group's deployBranch, lock, tests, PR and version bump.
const releaseGroups = require("../functions/release-groups");
const statsCheck = require("./stats-check-sweep");
const { syncProjectDocs, syncAllProjectDocs, resolveRepoFolder } = require("./docs-sync-lib");
const { syncMirroredInterfaces } = require("./interface-mirror-lib");
const { hasIntakePlaceholder } = require("../functions/intake");
const { stepResultsRefusal } = require("../functions/step-results");
const { previewLinkRefusal } = require("../functions/preview-links");
// Build order (ZE8h8cfaezOb0eTsRjSH): dependency waits, deadlocks and lanes.
const buildOrder = require("../functions/build-order");
const { modelGuardRefusal, modelEscalation, advancedFallbackNote } = require("../functions/model-requirement");
// Advisor pre-flight (n32FIBVwZb5OyPXxHDdp): a session that does not start is
// re-routed to the next best model, never parked; Fable work waits for Fable.
const buildPreflight = require("../functions/build-preflight");
const modelSuggest = require("../functions/model-suggest");
const testRounds = require("../functions/test-rounds");
const reworkLog = require("../functions/rework-log");
// The advisor takes every send-back first (ugWwh1Mvgc0QqSA56lRn).
const triage = require("../functions/triage");
const triageGit = require("./triage-git");
// Statements about other companies: checked before testing (a1url1yfUzDeQ2TIRPyZ).
const factCheck = require("../functions/fact-check");
const sourcePages = require("../functions/source-pages");
const ticketContext = require("../functions/ticket-context");
const usageLimits = require("../functions/usage-limits");
const routineStarts = require("../functions/routine-starts");
// Contract-change review flags (ZmEWDC40NYOiojehfPjk).
const contractReview = require("../functions/contract-review");
// Late arrivals, the deploy queue, shared files between trains (wPoSOXfp8Em06Vzp3Cz7).
const deployQueue = require("../functions/deploy-queue");
// Who owns which path (2WFBsUXFivYcDuOvTRXA): the build backstop, the record a
// release updates, and the other trains synced when one lands.
const ownership = require("../functions/ownership");
const pipelineFiled = require("../functions/pipeline-filed");
const ownershipSteps = require("./ownership-automation").createOwnershipSteps({
  allProjects: () => allProjectsForOverlap(), appendNote, patchItem, createItem, runQuery, getProject, patchProject, patchTrainProjects, trainProjectsById,
  getDocOrNull, patchDocFields, getDeployQueue, deploySessionWorking, syncTrainWithMain, trainFilesVsMain, trainConflictKey, remoteBranchExists,
  dispatchTrainTests, commitOnTrain, scrubSecrets: (t) => scrubSecrets(t),
});
const cardState = require("../functions/card-state");
// Scheduled builds in Sydney time (k7mrKaRaW5T22u1jhZoG).
const scheduleTime = require("../functions/schedule-time");
// The weekly search and AI visibility check (mtJeb2vTSrLvt3oFeniY).
const weekly = require("../functions/weekly-visibility");
const flowReview = require("../functions/flow-review");
const visibilityCore = require("../functions/visibility-core");
// The weekly blog post (lwxXgb1dPU9d3v2Yifrj): the same kind of series, on PH Website.
const weeklyBlog = require("../functions/weekly-blog");
const kanbanCore = require("../functions/kanban-core");
// The fixes ticket each weekly check leaves behind (VKGPBGfTuJgegLosCpiE).
const answerFixes = require("../functions/answer-engine-fixes");
const scheduledTasks = require("../functions/scheduled-tasks-core");
const visibilityFixes = require("../functions/visibility-fixes");
const siteQuestionsCore = require("../functions/site-questions-core");
const kanbanHeal = require("./kanban-e2e-heal");
const flakyLedger = require("./flaky-ledger");
const { notifyRoutineOutcome, stalledNoteText, cardSettled, unbuiltReportAction } = require("../functions/notify-routine");
// Heartbeats and build attempts (14 Nov 2026) — the rules are in that module.
const { silentBuildSession, silentBuildNote, staleAttemptPatch, LEGACY_SILENT_MS, currentAttemptId, heartbeatMs } = require("../functions/notify-routine");
const { loadDocsImpactRules, docsImpactCheck, refusalNote: docsImpactRefusalNote, waiverNote: docsImpactWaiverNote } = require("./docs-impact");

const PROJECT_ID = "backlog-tracker-e4ed2";
const REPO = "offline2online/rob_ph_demos";
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
}

function fv(value) {
  // Decode a single Firestore REST "Value" object into a plain JS value.
  if (value == null) return null;
  if ("stringValue" in value) return value.stringValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("nullValue" in value) return null;
  if ("timestampValue" in value) return value.timestampValue;
  if ("arrayValue" in value) return (value.arrayValue.values || []).map(fv);
  if ("mapValue" in value) return fdoc(value.mapValue.fields || {});
  return null;
}

function fdoc(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fv(v);
  return out;
}

function tv(value) {
  // Encode a plain JS value back into a Firestore REST "Value" object.
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  // A Date is a real Firestore timestamp — what a Cloud Function's
  // `toMillis()` guard needs (an ISO string would be a stringValue). The
  // pipeline's own updatedAt fields are ISO strings and stay that way.
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === "number") return { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(tv) } };
  if (typeof value === "object") return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tv(v)])) } };
  return { stringValue: String(value) };
}

// firestore.rules requires a signed-in editor for every board collection, so
// this script authenticates as the deploy service account (the workflow
// writes the key to GOOGLE_APPLICATION_CREDENTIALS). Service accounts bypass
// rules. Token minting is done by hand — a signed JWT exchanged at Google's
// token endpoint — so scripts/ keeps zero runtime dependencies for this job.
let cachedToken = null;
async function getAccessToken() {
  if (cachedToken && cachedToken.expires > Date.now() + 60000) return cachedToken.value;
  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!keyPath) throw new Error("GOOGLE_APPLICATION_CREDENTIALS is not set — the backlog automation needs the Firebase service account to read/write Firestore now that the board requires sign-in");
  const key = JSON.parse(fs.readFileSync(keyPath, "utf8"));
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: key.client_email, scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  })}`;
  const signature = require("crypto").createSign("RSA-SHA256").update(unsigned).sign(key.private_key, "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${signature}`,
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  cachedToken = { value: json.access_token, expires: Date.now() + (json.expires_in || 3600) * 1000 };
  return cachedToken.value;
}
async function firestoreHeaders() {
  return { "Content-Type": "application/json", Authorization: `Bearer ${await getAccessToken()}` };
}

// Every network call in this script goes to Google (Firestore and the token
// endpoint). A dropped connection used to end the whole run: six runs between
// 25 Nov and 5 Dec 2026 died on "TypeError: fetch failed" in their first
// query, one of them the run a Deploy to Main had just dispatched, and each
// showed as a failed automation run until the next tick. So a call that never
// got an answer (fetch threw), or was answered 502/503/504 or 429, is tried
// again after a pause. Only requests that are safe to repeat are retried:
// reads, PATCH/DELETE, :runQuery, :commit (its writes are sets and
// appendMissingElements transforms) and the token exchange. A POST that
// creates a document is not: its answer may have been lost after the write.
// HTTP errors other than those four are returned to the caller as before.
const NET_RETRY_DELAYS_MS = [1000, 4000, 10000];
function netRetryable(url, opts) {
  const method = String((opts && opts.method) || "GET").toUpperCase();
  return method !== "POST" || /:(runQuery|commit|batchGet)$|oauth2\.googleapis\.com\/token$/.test(String(url).split("?")[0]);
}
async function fetchWithRetry(url, opts, { delays = NET_RETRY_DELAYS_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const tries = netRetryable(url, opts) ? delays.length + 1 : 1;
  for (let i = 0; ; i++) {
    const last = i >= tries - 1;
    try {
      const res = await globalThis.fetch(url, opts);
      if (last || ![429, 502, 503, 504].includes(res.status)) return res;
      console.log(`[net] ${String(url).split("?")[0].split("/").slice(-2).join("/")} answered ${res.status}; trying again in ${delays[i] / 1000}s`);
    } catch (err) {
      // undici reports a connection that failed as TypeError("fetch failed"); anything else is not the network.
      if (last || !(err instanceof TypeError)) throw err;
      console.log(`[net] ${String(url).split("?")[0].split("/").slice(-2).join("/")} got no answer (${(err && err.cause && err.cause.code) || (err && err.message) || err}); trying again in ${delays[i] / 1000}s`);
    }
    await sleep(delays[i]);
  }
}
// Shadows the global for the rest of this file, so every call below retries.
const fetch = (url, opts) => fetchWithRetry(url, opts);

async function runQuery(structuredQuery) {
  const res = await fetch(`${FIRESTORE_BASE}:runQuery`, {
    method: "POST",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) throw new Error(`runQuery failed: ${res.status} ${await res.text()}`);
  const rows = await res.json();
  return rows
    .filter((r) => r.document)
    .map((r) => ({ id: r.document.name.split("/").pop(), ...fdoc(r.document.fields) }));
}

// A card's `notes` are its audit trail, so the automation only ever APPENDS to
// them. Resending the whole array (the old PATCH with updateMask=notes) let a
// stale read or another writer's empty array erase every note on the card.
// appendNote marks each entry it makes as unwritten; patchItem sends only
// those, as a Firestore appendMissingElements transform in one :commit, so
// whatever else is on the card — including notes another writer added since
// this run read it — is never touched. `at` is unique per entry, so nothing
// real is deduplicated and a retry cannot duplicate.
const unwrittenNotes = new WeakSet();
// One note per event (Flow 6/9, jKM13xJ7PxW9THm3YQ9g): an automation note can
// carry a `key` (train-test:<sha>:<workflow>, train-red:<branch>:<spell>,
// build-silent:<attempt>, revert:<sha>). appendNote with a key the card
// already holds replaces that note instead of adding another: the new entry
// keeps the old one's `firstAt` and remembers which stored entries it
// replaces, and patchItem removes those (removeAllFromArray) and appends the
// new one in the same :commit. Only the automation's own notes are ever
// matched; a person's or Claude's note never carries a key and is never
// touched. Removing an entry that is no longer stored is a no-op, so a stale
// read at worst leaves two notes with one key (the board shows the newest).
const replacedNotes = new WeakMap();
const AUTOMATION_AUTHOR = "backlog-automation";
const isAutomationNote = (n) => !!n && typeof n === "object" && n.author === AUTOMATION_AUTHOR;
// The index of the newest automation note on `notes` carrying `key`, or -1. Pure.
function keyedNoteIndex(notes, key) {
  if (!key || !Array.isArray(notes)) return -1;
  for (let i = notes.length - 1; i >= 0; i--) if (isAutomationNote(notes[i]) && notes[i].key === key) return i;
  return -1;
}
const keyedNote = (item, key) => { const i = keyedNoteIndex(item && item.notes, key); return i >= 0 ? item.notes[i] : null; };
// Note keys, in one place so every writer of an event agrees on its key.
const noteKeys = {
  // One run's story (its attempts): failed, re-running → sent back / flaky.
  trainTest: (sha, workflow, runId = null) => `train-test:${sha}:${String(workflow || "").replace(/\.ya?ml$/, "")}${runId != null && runId !== "" ? `:${runId}` : ""}`,
  trainRed: (branch, spell) => `train-red:${branch}:${spell}`,
  buildSilent: (attempt) => `build-silent:${attempt}`,
  // Every try of a build that does not start, while the ticket stays in Backlog.
  notStarting: (entered) => `build-not-starting:${entered}`,
  revert: (sha) => `revert:${sha}`,
  triage: (id) => `triage:${id}`,
  factCheck: (attempt) => `fact-check:${attempt || "patch"}`,
  deployRefused: (at) => `deploy-refused:${at}`,
};

const updateFields = (fields) => {
  // Plain fields -> Firestore fields. A key may be a path ("weeklyCheck.dueAt"):
  // with the same path in the updateMask, only that entry of the map is written.
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    const parts = k.split(".");
    let at = out;
    for (const p of parts.slice(0, -1)) at = (at[p] = at[p] || { mapValue: { fields: {} } }).mapValue.fields;
    at[parts[parts.length - 1]] = tv(v);
  }
  return out;
};

// The one Write for `documents:commit`. With other fields: an update whose
// mask omits `notes` plus a notes transform. Notes only: a bare transform
// (a Write is one of update/delete/transform, and an update with an empty
// mask would replace the whole document). exists:true stops a note from
// recreating a card that was deleted.
function notesCommitWrite(docName, newNotes, otherFields = {}) {
  if (!Array.isArray(newNotes) || !newNotes.length) throw new Error("notesCommitWrite: no new notes to append");
  const transform = { fieldPath: "notes", appendMissingElements: { values: newNotes.map(tv) } };
  const names = Object.keys(otherFields);
  if (!names.length) return { transform: { document: docName, fieldTransforms: [transform] }, currentDocument: { exists: true } };
  return {
    update: { name: docName, fields: updateFields(otherFields) },
    updateMask: { fieldPaths: names },
    updateTransforms: [transform],
    currentDocument: { exists: true },
  };
}

// The Writes for one notes commit: the removal of every stored note a keyed
// note replaces (first, so a replaced entry and its successor are never both
// stored), then notesCommitWrite. Writes in one commit apply in order and
// atomically.
//
// Comments are for people (9Gxdfdteegh4JzjnJ1La): a note over 2 lines or 160
// characters is stored short, and its full text goes to the ticket's context
// history in the same commit (functions/ticket-context.js). The entry in memory
// keeps the full text for the rest of the run; storedNote is what the card holds.
const storedNotes = new WeakMap();
const storedNote = (n) => storedNotes.get(n) || n;
function notesCommitWrites(docName, newNotes, otherFields = {}) {
  const removed = [];
  for (const n of newNotes || []) for (const r of (replacedNotes.get(n) || []).map(storedNote)) if (!removed.includes(r)) removed.push(r);
  const writes = [];
  const history = [];
  const stored = (newNotes || []).map((n) => {
    const short = ticketContext.shortenNote(n);
    if (!short) return n;
    storedNotes.set(n, short.note);
    for (const e of short.entries) history.push({ update: { name: `${docName}/${ticketContext.HISTORY_COLLECTION}/${e.id}`, fields: updateFields(e.data) }, updateMask: { fieldPaths: Object.keys(e.data) } });
    return short.note;
  });
  if (removed.length) {
    writes.push({
      transform: { document: docName, fieldTransforms: [{ fieldPath: "notes", removeAllFromArray: { values: removed.map(tv) } }] },
      currentDocument: { exists: true },
    });
  }
  writes.push(notesCommitWrite(docName, stored, otherFields));
  return writes.concat(history);
}

async function patchItem(itemId, fields) {
  if ("notes" in fields) {
    const { notes, ...others } = fields;
    const fresh = Array.isArray(notes) ? notes.filter((n) => n && typeof n === "object" && unwrittenNotes.has(n)) : [];
    if (!fresh.length) throw new Error(`patchItem ${itemId}: notes must come from appendNote (nothing new to append)`);
    const docName = `projects/${PROJECT_ID}/databases/(default)/documents/backlogItems/${itemId}`;
    const res = await fetch(`${FIRESTORE_BASE}:commit`, {
      method: "POST",
      headers: await firestoreHeaders(),
      body: JSON.stringify({ writes: notesCommitWrites(docName, fresh, others) }),
    });
    if (!res.ok) throw new Error(`PATCH ${itemId} failed: ${res.status} ${await res.text()}`);
    return;
  }
  const fieldPaths = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/backlogItems/${itemId}?${fieldPaths}`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: updateFields(fields) }),
  });
  if (!res.ok) throw new Error(`PATCH ${itemId} failed: ${res.status} ${await res.text()}`);
}

// Removes a card's patchFiles — the full contents of every file its ticket
// changed (up to ~180 KB). Nothing reads them once the change is merged, but
// the board's backlogItems listener cannot mask fields, so every blob left on
// a card is downloaded by every open tab on every load and re-sent on every
// small write. A PATCH whose updateMask names a field the body omits deletes
// that field. Best-effort: a failure here must never undo a merge that has
// already happened, and the hourly sweep below catches whatever it misses.
async function dropPatchFiles(itemId) {
  try {
    // (and a patch handed over as a commit: its pointer goes with it)
    const res = await fetch(`${FIRESTORE_BASE}/backlogItems/${itemId}?updateMask.fieldPaths=patchFiles&updateMask.fieldPaths=patchCommit&updateMask.fieldPaths=patchRef`, {
      method: "PATCH",
      headers: await firestoreHeaders(),
      body: JSON.stringify({ fields: {} }),
    });
    if (!res.ok) console.log(`[patch-files] couldn't drop patchFiles from ${itemId}: ${res.status} ${await res.text()}`);
    // And the copy functions/patch-offload.js moved off the card.
    const sub = await fetch(`${FIRESTORE_BASE}/${patchDocPath(itemId)}`, { method: "DELETE", headers: await firestoreHeaders() });
    if (!sub.ok && sub.status !== 404) console.log(`[patch-files] couldn't drop ${patchDocPath(itemId)}: ${sub.status} ${await sub.text()}`);
    // And any overflow parts (patchPartPath) a large patch was written in.
    const list = await fetch(`${FIRESTORE_BASE}/backlogItems/${itemId}/${PATCH_PARTS_COLLECTION}?pageSize=100&mask.fieldPaths=__name__`, { headers: await firestoreHeaders() });
    if (list.ok) {
      for (const d of (await list.json()).documents || []) {
        const partPath = d.name.split("/documents/")[1];
        const del = await fetch(`${FIRESTORE_BASE}/${partPath}`, { method: "DELETE", headers: await firestoreHeaders() });
        if (!del.ok && del.status !== 404) console.log(`[patch-files] couldn't drop ${partPath}: ${del.status} ${await del.text()}`);
      }
    }
  } catch (err) {
    console.log(`[patch-files] couldn't drop patchFiles from ${itemId}: ${err.message}`);
  }
}

// functions/patch-offload.js moves patchFiles off the card into this
// sub-document as soon as the Routine writes it (Firebase cost review,
// 5 Oct 2026: the board's live listener was downloading it into every open
// tab). A card still carrying the field — the move hasn't run yet, or failed
// — is read as before; the move is a transaction, so one of the two always
// holds the files.
function patchDocPath(itemId) {
  return `backlogItems/${itemId}/pipeline/patch`;
}
async function patchFilesFor(item) {
  const base = await basePatchFilesFor(item);
  return base.concat(await patchPartFilesFor(item));
}
// ── A patch handed over as a commit (14 Nov 2026) ─────────────────────────
// A build session used to hand its work over only as file contents written
// to the board (patchFiles). On 14 Nov 2026 a ticket was built and tested and
// then could not be handed over: the session's environment refused to send
// repository files that hold the account owner's address to the board, and
// every ticket touching MCP.md, README.md, REQUIREMENTS.md or mcp-server.js
// would have stopped the same way. A session can instead commit its change,
// push it to its own branch, and write only { patchCommit, patchRef,
// patchBaseSha } on the card: no file content leaves the session except by
// git. The files are read here from that commit, as the same [{path,
// content}] list (content null for a deleted path), so everything after this
// point is unchanged. It also has no size limit, so no patch parts.
// (SHA_RE, a full 40-character commit id, is declared further down.)
const REF_RE =/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,200}$/;
function gitText(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024, ...opts });
}
// Pure but for git: the files `commit` changes relative to `base`.
// Throws with a plain reason when the hand-over can't be used.
function patchFilesFromCommit(base, commit, opts = {}) {
  if (!SHA_RE.test(String(commit || ""))) throw new Error(`patchCommit must be a full 40-character commit id, not "${String(commit).slice(0, 60)}"`);
  if (!SHA_RE.test(String(base || ""))) throw new Error("a patch handed over as a commit needs patchBaseSha, the full commit id it was built on");
  try { gitText(["merge-base", "--is-ancestor", base, commit], opts); }
  catch (err) { throw new Error(`patchCommit ${commit.slice(0, 7)} is not built on patchBaseSha ${base.slice(0, 7)}${err && err.status === 1 ? "" : ` (${String(err.message).split("\n")[0]})`}`); }
  const names = gitText(["diff", "--name-status", "--no-renames", "-z", base, commit], opts).split("\0").filter((s) => s !== "");
  const binary = new Set(gitText(["diff", "--numstat", "--no-renames", "-z", base, commit], opts).split("\0").filter((l) => /^-\t-\t/.test(l)).map((l) => l.replace(/^-\t-\t/, "")));
  const files = [];
  for (let i = 0; i + 1 < names.length; i += 2) {
    const status = names[i], p = names[i + 1];
    if (status === "D") { files.push({ path: p, content: null }); continue; }
    if (binary.has(p)) throw new Error(`${p} is a binary file: a patch can only carry text files`);
    files.push({ path: p, content: gitText(["show", `${commit}:${p}`], opts) });
  }
  return files;
}
// A build session may push ONLY its own claude/* session branch
// (ROUTINE_INSTRUCTIONS.md → push rule). A hand-over that names any other
// ref — main, a deploy/* train, someone else's branch — is refused rather
// than fetched, so a session that pushed somewhere it must not gains
// nothing by it.
const SESSION_BRANCH_RE = /^claude\/[A-Za-z0-9._-][A-Za-z0-9._\/-]{0,190}$/;
function patchRefProblem(ref) {
  if (ref == null || ref === "") return "";
  if (typeof ref !== "string" || !REF_RE.test(ref) || ref.includes("..")) return `patchRef "${String(ref).slice(0, 60)}" is not a branch name`;
  if (!SESSION_BRANCH_RE.test(ref)) return `patchRef "${ref.slice(0, 60)}" is not a claude/* session branch: a build may push only its own claude/* branch, never main, a deploy/* train or another branch`;
  return "";
}
function fetchPatchCommit(item) {
  const problem = patchRefProblem(item.patchRef);
  if (problem) throw new Error(problem);
  const ref = typeof item.patchRef === "string" && item.patchRef ? item.patchRef : "";
  // The branch the session pushed, else the commit itself.
  try { run("git", ["fetch", "origin", ref || item.patchCommit, "--quiet"]); }
  catch (err) { throw new Error(`the commit this patch was handed over as (${String(item.patchCommit).slice(0, 7)}${ref ? ` on ${ref}` : ""}) couldn't be fetched: ${String(err.message).split("\n")[0]}`); }
}
async function basePatchFilesFor(item) {
  if (item.patchCommit) {
    if (!SHA_RE.test(String(item.patchCommit))) throw new Error(`patchCommit must be a full 40-character commit id, not "${String(item.patchCommit).slice(0, 60)}"`);
    fetchPatchCommit(item);
    const files = patchFilesFromCommit(item.patchBaseSha, item.patchCommit);
    console.log(`[apply-patch] ${item.id}: ${files.length} file(s) read from commit ${item.patchCommit.slice(0, 7)}${item.patchRef ? ` (${item.patchRef})` : ""}`);
    return files;
  }
  if (Array.isArray(item.patchFiles) && item.patchFiles.length) return item.patchFiles;
  const res = await fetch(`${FIRESTORE_BASE}/${patchDocPath(item.id)}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`GET ${patchDocPath(item.id)} failed: ${res.status} ${await res.text()}`);
  const files = fdoc((await res.json()).fields || {}).patchFiles;
  return Array.isArray(files) ? files : [];
}

// A patch bigger than one Firestore document (1 MiB). Until 16 Oct 2026 that
// was a hard ceiling on what one ticket could change: a build session that
// hit it built a slice and filed the remainder as a NEW Backlog ticket — so
// one Display Types ticket filed at 05:56 came back to Backlog as a
// follow-on twice in an hour (24VWhzDd… → nPskZXYO… → pEbqIDwD…), and to
// the person clicking Ready for Dev it looked like the ticket kept bouncing
// back. Now the Routine writes whatever doesn't fit on the card into
// backlogItems/{id}/patchParts/1..N (each {patchFiles, patchBaseSha}) and
// sets patchPartCount = N on the card in the same PATCH as patchReady.
// Only parts 1..patchPartCount are read, and each must carry the card's own
// patchBaseSha, so a part left over from an earlier, bigger build of the
// same ticket can never ride along: if part 1 is from another build, the
// count itself is stale (a rebuild that didn't need parts and left the old
// patchPartCount alone) and no part is used. Past part 1, a missing or
// mismatched part throws: the attempt is retried (MAX_PATCH_ATTEMPTS) rather
// than landing half a patch.
const PATCH_PARTS_COLLECTION = "patchParts";
const MAX_PATCH_PARTS = 20;
function patchPartPath(itemId, n) {
  return `backlogItems/${itemId}/${PATCH_PARTS_COLLECTION}/${n}`;
}
async function patchPartFilesFor(item) {
  const count = Number(item.patchPartCount) || 0;
  if (count <= 0) return [];
  if (count > MAX_PATCH_PARTS) throw new Error(`patchPartCount ${count} is more than the ${MAX_PATCH_PARTS} parts a patch may have`);
  const files = [];
  for (let n = 1; n <= count; n++) {
    const res = await fetch(`${FIRESTORE_BASE}/${patchPartPath(item.id, n)}`, { headers: await firestoreHeaders() });
    // The Routine writes its parts BEFORE the card's patchReady, so a part 1
    // that doesn't exist means the count outlived its parts (they are
    // deleted when a ticket ships) — same stale-count case as below.
    if (n === 1 && res.status === 404) {
      console.log(`[apply-patch] ${item.id}: patchPartCount ${count} but no part 1 — a stale count, using the card's own files only`);
      return [];
    }
    if (!res.ok) throw new Error(`patch part ${n} of ${count} (${patchPartPath(item.id, n)}) couldn't be read: ${res.status}${res.status === 404 ? " — not written yet" : ` ${await res.text()}`}`);
    const part = fdoc((await res.json()).fields || {});
    if (n === 1 && item.patchBaseSha && part.patchBaseSha !== item.patchBaseSha) {
      console.log(`[apply-patch] ${item.id}: patchPartCount ${count} is left over from an earlier build (part 1 is from ${part.patchBaseSha || "no base sha"}, this patch is from ${item.patchBaseSha}) — using the card's own files only`);
      return [];
    }
    if (item.patchBaseSha && part.patchBaseSha !== item.patchBaseSha) {
      throw new Error(`patch part ${n} of ${count} was written against ${part.patchBaseSha || "no base sha"}, not this patch's ${item.patchBaseSha} — it is left over from another build`);
    }
    if (!Array.isArray(part.patchFiles)) throw new Error(`patch part ${n} of ${count} has no patchFiles array`);
    files.push(...part.patchFiles);
  }
  return files;
}

const PATCH_FILES_SWEEP_EVERY_MS = 60 * 60 * 1000;
const PATCH_FILES_SWEEP_BATCH = 25;
// Hourly, bounded: prunes any already-shipped or archived card still carrying
// patchFiles (everything merged before this existed, plus anything a merge
// path missed). The query is server-side filtered and field-masked down to
// `status`, so finding the cards does not itself download the blobs.
async function sweepShippedPatchFiles() {
  try {
    const statusRes = await fetch(`${FIRESTORE_BASE}/systemStatus/pipeline`, { headers: await firestoreHeaders() });
    if (statusRes.ok) {
      const doc = fdoc((await statusRes.json()).fields || {});
      const last = Date.parse(doc.patchFilesSweptAt || "");
      if (Number.isFinite(last) && Date.now() - last < PATCH_FILES_SWEEP_EVERY_MS) return;
    }
    const rows = await runQuery({
      from: [{ collectionId: "backlogItems" }],
      where: { fieldFilter: { field: { fieldPath: "patchFiles" }, op: "NOT_EQUAL", value: { nullValue: "NULL_VALUE" } } },
      select: { fields: [{ fieldPath: "status" }] },
      limit: 150,
    });
    const shipped = rows.filter((r) => r.status === "published-live" || r.status === "archived").slice(0, PATCH_FILES_SWEEP_BATCH);
    for (const r of shipped) await dropPatchFiles(r.id);
    console.log(`[patch-files] sweep: ${rows.length} card(s) carry patchFiles, pruned ${shipped.length} shipped/archived`);
    // A full batch means there is more to do: leave the clock alone so the
    // next run continues instead of waiting an hour.
    if (shipped.length < PATCH_FILES_SWEEP_BATCH) {
      const fields = { patchFilesSweptAt: new Date().toISOString() };
      await fetch(`${FIRESTORE_BASE}/systemStatus/pipeline?updateMask.fieldPaths=patchFilesSweptAt`, {
        method: "PATCH",
        headers: await firestoreHeaders(),
        body: JSON.stringify({ fields: { patchFilesSweptAt: tv(fields.patchFilesSweptAt) } }),
      });
    }
  } catch (err) {
    console.log(`[patch-files] sweep failed: ${err.message}`);
  }
}

// opts.key: one note per event (see replacedNotes above). With a key the card
// already holds, that note is replaced (text and time; firstAt kept) rather
// than a second one added.
async function appendNote(item, text, opts = {}) {
  if (!Array.isArray(item.notes)) item.notes = [];
  const at = new Date().toISOString();
  const entry = { author: AUTOMATION_AUTHOR, text, at };
  const key = opts && typeof opts.key === "string" && opts.key ? opts.key : null;
  if (key) {
    entry.key = key;
    const i = keyedNoteIndex(item.notes, key);
    if (i >= 0) {
      const prev = item.notes[i];
      entry.firstAt = prev.firstAt || prev.at || at;
      // prev may itself be a replacement made earlier in this run: what it
      // replaced must go too.
      replacedNotes.set(entry, [prev, ...(replacedNotes.get(prev) || [])]);
      item.notes.splice(i, 1);
    } else {
      entry.firstAt = at;
    }
  }
  unwrittenNotes.add(entry);
  item.notes.push(entry);
  return item.notes;
}

// ── The deployment train ─────────────────────────────────────────────────
// Every ticket a project builds now lands as ONE COMMIT on that project's
// single long-lived integration branch, `deploy/<project-slug>` — not on a
// per-ticket `claude/<slug>-<id6>` branch cut fresh from `main`.
//
// Why: two tickets alive at once drifted apart and nothing in the pipeline
// ever brought them back together (the Routine has no push credential by
// design; processMergePr only ever ran `gh pr merge`), so the second PR to
// merge was conflicted, `gh pr merge` failed with "Pull Request has merge
// conflicts", and the card sat in Approved for Deployment until a human
// resolved it by hand — PR #77, then #141 and #139 on 15 Sep 2026.
// `version.js` made it structural rather than occasional: every PR bumped
// APP_VERSION on the same line, so any two open PRs conflicted on that file
// alone. Building onto one branch means tickets are written on top of each
// other, tested in the combination they will actually ship in, and merged
// as one PR with exactly one version bump (see processDeployTrain).
function deployBranchForName(name) {
  const slug = String(name || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "project";
  return `deploy/${slug}`;
}

async function getProject(projectId) {
  const res = await fetch(`${FIRESTORE_BASE}/projects/${projectId}`, { headers: await firestoreHeaders() });
  if (!res.ok) throw new Error(`GET projects/${projectId} failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  return withGroup({ id: projectId, ...fdoc(json.fields) });
}
// null: there is no such project. Any other failure throws.
async function getProjectOrNull(projectId) {
  try { return await getProject(projectId); } catch (err) {
    if (/ failed: 404\b/.test(err.message)) return null;
    throw err;
  }
}

// ── Release groups ─────────────────────────────────────────────────────────
// A project in a release group (projects/{id}.releaseGroupId, listed back in
// releaseGroups/{id}.projectIds) builds onto the GROUP's deployBranch, and
// everything that reads "this project's train" reads the group's: its items
// come from every member project (itemsForTrain), its state is written to
// every member (patchTrainProjects), and a run processes it once however many
// members carry the flag (trainKeyOf). A project with no group is unchanged:
// withGroup() gives it trainProjectIds [its own id] and its own deployBranch.
// Read once per run; a grouped project whose group cannot be read throws
// rather than silently building onto its old branch.
let releaseGroupCache = null;
async function loadReleaseGroups() {
  if (!releaseGroupCache) {
    const list = await runQuery({ from: [{ collectionId: "releaseGroups" }] });
    releaseGroupCache = new Map(list.map((g) => [g.id, g]));
  }
  return releaseGroupCache;
}
async function withGroup(project) {
  if (!project) return project;
  if (!project.releaseGroupId) return releaseGroups.withReleaseGroup(project, new Map());
  const grouped = releaseGroups.withReleaseGroup(project, await loadReleaseGroups());
  if (!grouped.releaseGroup) console.log(`[release-group] ${project.id}: releaseGroupId ${project.releaseGroupId} does not list this project (or has no deployBranch) — using the project's own train`);
  return grouped;
}
async function patchTrainProjects(project, fields) {
  for (const id of releaseGroups.trainProjectIdsOf(project)) await patchProject(id, fields);
}
// id → { id, name } for every project on this project's train.
async function trainProjectsById(project) {
  const out = { [project.id]: project };
  for (const id of releaseGroups.trainProjectIdsOf(project)) {
    if (out[id]) continue;
    out[id] = await getProject(id).catch(() => ({ id, name: id }));
  }
  return out;
}

// `opts.mask` names the update mask instead of the top-level keys, so a
// write can set some sub-fields of a map (deployRoutine.status) and keep the
// rest (deployRoutine.firedAt, sessionUrl).
async function patchProject(projectId, fields, opts = {}) {
  const maskPaths = Array.isArray(opts.mask) && opts.mask.length ? opts.mask : Object.keys(fields);
  const fieldPaths = maskPaths.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/projects/${projectId}?${fieldPaths}`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH projects/${projectId} failed: ${res.status} ${await res.text()}`);
}

// projects/{id}/docs/{requirements|readme}: the Requirements and README text,
// one Firestore document each (see docs-sync-lib.js).
async function getProjectDoc(projectId, kind) {
  const res = await fetch(`${FIRESTORE_BASE}/projects/${projectId}/docs/${kind}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET projects/${projectId}/docs/${kind} failed: ${res.status} ${await res.text()}`);
  return fdoc((await res.json()).fields);
}

async function putProjectDoc(projectId, kind, fields) {
  const res = await fetch(`${FIRESTORE_BASE}/projects/${projectId}/docs/${kind}`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH projects/${projectId}/docs/${kind} failed: ${res.status} ${await res.text()}`);
}

// projectDocs/{id}: the Docs page's "Additional documents". One with a
// `sourcePath` mirrors a repo file (see syncMirroredDocs in docs-sync-lib.js).
async function listProjectDocsFor(projectId) {
  const rows = await runQuery({
    from: [{ collectionId: "projectDocs" }],
    where: { fieldFilter: { field: { fieldPath: "projectId" }, op: "EQUAL", value: { stringValue: projectId } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, sourcePath: r.sourcePath, sourceSlices: r.sourceSlices, sourcePrefix: r.sourcePrefix, mirrorKey: r.mirrorKey, manifestPath: r.manifestPath, status: r.status, statusNote: r.statusNote, kind: r.kind }));
}

async function getProjectDocById(docId) {
  const res = await fetch(`${FIRESTORE_BASE}/projectDocs/${docId}`, { headers: await firestoreHeaders() });
  if (!res.ok) throw new Error(`GET projectDocs/${docId} failed: ${res.status} ${await res.text()}`);
  return fdoc((await res.json()).fields);
}

// null when the document does not exist (reconcileManifest checks whether an
// id named in a manifest belongs to another project).
async function getProjectDocOrNull(docId) {
  const res = await fetch(`${FIRESTORE_BASE}/projectDocs/${docId}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET projectDocs/${docId} failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  return { id: docId, ...fdoc(body.fields) };
}

// patchProjectDocFields needs an existing document; a manifest mirror with no
// match gets a new one. Returns its id.
async function createProjectDocFields(fields) {
  const res = await fetch(`${FIRESTORE_BASE}/projectDocs`, {
    method: "POST",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`POST projectDocs failed: ${res.status} ${await res.text()}`);
  return String((await res.json()).name || "").split("/").pop();
}

async function patchProjectDocFields(docId, fields) {
  const fieldPaths = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/projectDocs/${docId}?${fieldPaths}&currentDocument.exists=true`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH projectDocs/${docId} failed: ${res.status} ${await res.text()}`);
}

// interfaces/{id}: a contract between two projects. One listed in
// shared/board-interfaces.json mirrors a repo file (interface-mirror-lib.js).
// Fields only, no project data: never touches either project's docsSync.
async function getInterfaceById(id) {
  const res = await fetch(`${FIRESTORE_BASE}/interfaces/${encodeURIComponent(id)}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET interfaces/${id} failed: ${res.status} ${await res.text()}`);
  return { id, ...fdoc((await res.json()).fields) };
}

async function patchInterfaceFields(id, fields) {
  const fieldPaths = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/interfaces/${encodeURIComponent(id)}?${fieldPaths}&currentDocument.exists=true`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH interfaces/${id} failed: ${res.status} ${await res.text()}`);
}

async function addDocRevision(fields) {
  const res = await fetch(`${FIRESTORE_BASE}/docRevisions`, {
    method: "POST",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`POST docRevisions failed: ${res.status} ${await res.text()}`);
  return String((await res.json()).name || "").split("/").pop();
}

// The Firestore half of the interface mirror; the git half is gitDocsIo.
function interfaceMirrorIo(git) {
  return {
    ...git,
    listInterfaces: () => runQuery({
      from: [{ collectionId: "interfaces" }],
      select: { fields: ["sourcePath"].map((fieldPath) => ({ fieldPath })) },
    }),
    getInterface: (id) => getInterfaceById(id),
    patchInterface: (id, fields) => patchInterfaceFields(id, fields),
    addRevision: (fields) => addDocRevision(fields),
    now: () => new Date(),
  };
}

// Once per sweep, not per project: an interface joins two projects.
async function syncInterfacesAt(head, git) {
  try {
    const r = await syncMirroredInterfaces(head, interfaceMirrorIo(git));
    if (r.synced.length || r.skipped.length || r.errors.length) {
      console.log(`[docs-sync] interfaces: ${r.synced.length} synced, ${r.skipped.length} unchanged, ${r.errors.length} errors${r.errors.length ? ` (${r.errors.map((e) => scrubSecrets(e)).join("; ")})` : ""}`);
    }
  } catch (err) {
    console.log(`[docs-sync] interfaces: unexpected failure (${scrubSecrets(err.message)})`);
  }
}

async function itemsForProject(projectId, fields) {
  return runQuery({
    from: [{ collectionId: "backlogItems" }],
    ...(fields ? { select: selectFields(fields) } : {}),
    where: { fieldFilter: { field: { fieldPath: "projectId" }, op: "EQUAL", value: { stringValue: projectId } } },
  });
}

// Every card on this project's train's projects: its own, or every member's
// of its release group (see withGroup).
async function itemsForTrain(project, fields) {
  const ids = releaseGroups.trainProjectIdsOf(project);
  if (ids.length <= 1) return itemsForProject(ids[0] || project.id, fields);
  return runQuery({
    from: [{ collectionId: "backlogItems" }],
    ...(fields ? { select: selectFields(fields) } : {}),
    where: { fieldFilter: { field: { fieldPath: "projectId" }, op: "IN", value: { arrayValue: { values: ids.map((id) => ({ stringValue: id })) } } } },
  });
}

// Firebase cost review (4 Oct 2026): Firestore's bill was almost all
// internet egress (~99 GB in a month, ~80 KB per document read), and this
// job runs every 2 minutes from a GitHub runner. The sweeps that run on
// every pass ask only for the fields they read, so a ticket's patchFiles
// (~180 KB) and a project's markdown (up to 200k chars) are never
// downloaded just to check a status; anything that then acts on a document
// re-reads it in full first.
function selectFields(fields) {
  return { fields: fields.map((fieldPath) => ({ fieldPath })) };
}
// What trainLockShouldClear / isTrainRelevantItem (functions/train-lock.js)
// read on an item.
const TRAIN_LOCK_ITEM_FIELDS = ["status", "deployCommit", "revertRequested", "noDeploymentRequired"];

// ── "Ready for Testing" hand-off: tell a person the build landed ────────────
// Every card this run moves into Ready for Testing is collected per project,
// and main() writes projects/{id}.readyForTestingNotifyRequestedAt (plus the
// ids, and the member whose click started the build) once per project at
// the end of the apply-patch loop. functions/index.js's
// notifyOnItemsReadyForTesting reacts to that write by firing a Claude
// session whose only job is to PRESENT the column — the board's
// get_ready_for_testing_board MCP App where the Routine has the PH Agent
// Console connector, plain text otherwise — so the person sees what just
// landed without asking for it. One fire per run per project, not one per
// ticket: the run is the batch, same as a Notify Claude click is.
const readyForTestingLanded = new Map(); // projectId -> { ids, project }
function noteReadyForTesting(project, itemId) {
  if (!project || !project.id || !itemId) return;
  const entry = readyForTestingLanded.get(project.id) || { ids: [], project };
  if (!entry.ids.includes(itemId)) entry.ids.push(itemId);
  readyForTestingLanded.set(project.id, entry);
}
// ── Review without a click (CCPnRjXOH4YMsfy3C49r, "Flow 8/9") ─────────────
// An Advanced ticket, or one the classifier scored for security or pipeline
// reasons (model-suggest.js → needsAutoReview), is reviewed as soon as it
// lands: the card records autoReview {commit, requestedAt} (one automatic
// review per landed commit), and at the end of the run each project gets one
// Review Batch request scoped to those tickets (reviewScope, same timestamp as
// reviewRequestedAt; functions/index.js → notifyOnProjectReviewBatch). The
// Ready for Testing hand-off waits for that review (handOffWaitingOn →
// "review") up to its usual limit. A kick-back is a send-back like any other.
// Standard tickets keep the manual Review Batch button.
const autoReviewLanded = new Map(); // projectId -> ids
function autoReviewFields(item, sha) {
  if (!sha || !modelSuggest.needsAutoReview(item)) return {};
  if (item.autoReview && item.autoReview.commit === sha) return {};
  return { autoReview: { commit: sha, requestedAt: new Date() } };
}
function noteAutoReview(project, itemId) {
  if (!project || !project.id || !itemId) return;
  const ids = autoReviewLanded.get(project.id) || [];
  if (!ids.includes(itemId)) ids.push(itemId);
  autoReviewLanded.set(project.id, ids);
}
function autoReviewRequestFields(ids, at = new Date()) {
  return { reviewRequestedAt: at, reviewRequestedByEmail: null, reviewScope: { itemIds: [...ids], requestedAt: at } };
}
async function requestAutoReviews() {
  for (const [projectId, ids] of autoReviewLanded) {
    try {
      await patchProject(projectId, autoReviewRequestFields(ids));
      console.log(`[auto-review] ${projectId}: review requested for ${ids.join(", ")}`);
    } catch (err) {
      console.error(`[auto-review] ${projectId}: couldn't request the review: ${err.message}`);
    }
  }
  autoReviewLanded.clear();
}
// Pure: the card is waiting for its automatic review of this commit.
function autoReviewPending(card) {
  if (!card || !card.deployCommit || !card.autoReview || card.autoReview.commit !== card.deployCommit) return false;
  return !modelSuggest.reviewedForCommit(card);
}

function readyForTestingNotifyFields(project, ids) {
  return {
    // A Date, so it lands as a Firestore timestamp (see tv()).
    readyForTestingNotifyRequestedAt: new Date(),
    readyForTestingNotifyItemIds: ids.slice(),
    // The member whose Notify Claude click started this build, so the
    // presentation session fires under their own Routine binding when they
    // have one (resolveRoutineCredentials in functions/index.js).
    readyForTestingNotifyRequestedByEmail: (project && project.notifyRequestedByEmail) || null,
  };
}
// Pure: the tickets of a Notify Claude click that are still being built —
// still in Backlog, not errored and not blocked — so the presentation (and the
// Slack post that rides on it) waits until the whole click has landed rather
// than going out ticket by ticket. A click older than BATCH_WAIT_MAX_MS never
// holds anything back, so a hung session can't silence the project for good.
const BATCH_WAIT_MAX_MS = 3 * 60 * 60 * 1000;
function batchStillBuilding(project, itemsById, now = Date.now()) {
  const nr = project && project.notifyRoutine;
  if (!nr || nr.status !== "in-progress" || !Array.isArray(nr.sentItemIds)) return [];
  const firedMs = nr.firedAt ? Date.parse(String(nr.firedAt)) : NaN;
  if (Number.isFinite(firedMs) && now - firedMs > BATCH_WAIT_MAX_MS) return [];
  return nr.sentItemIds.filter((id) => {
    const it = itemsById[id];
    if (!it || it.status !== "backlog") return false;
    if (it.blocked) return false;
    if (it.buildSession && it.buildSession.status === "error") return false;
    // Its session has reported since the click (done without a patch: it
    // stopped on a question — see sweepUnbuiltReports). Nothing is building
    // it; on 20 Oct 2026 one such card held a project's hand-off for hours.
    if (cardSettled(it, nr)) return false;
    return true;
  });
}
// The hand-off waits for each landed ticket's own tests and test-link rebuild
// (19 Oct 2026): the person was told "ready" while the console tests, DSP
// e2e-quick and the prototype rebuild were still running, and two tickets
// were failed within a minute of landing for a link that had not been
// rebuilt yet. requestReadyForTestingNotify only parks the landed ids on the
// project; processReadyForTestingHandOffs (every run, after the test and
// link sweeps) writes the stamp once nothing is waiting, or after
// HAND_OFF_MAX_WAIT_MS.
const HAND_OFF_MAX_WAIT_MS = 40 * 60 * 1000;
const HAND_OFF_NOT_RUN_SETTLED_MS = 10 * 60 * 1000;

// Pure: a failed workflow on the card's commit that has a re-run key (per-run
// `<workflow>@<sha>:rerun:<runId>` or the older `<workflow>@<sha>:rerun`) and
// whose recorded run is still attempt 1. The key is stamped on the run's
// headSha, which can be a generated-only commit after the card (a DSP
// prototype rebuild), so `shas` lists every commit attributed to the card
// (deployCommit, then trainRunOwner's candidates); it defaults to deployCommit.
function rerunPending(card, shas) {
  const keys = (card && card.trainTestReruns) || [];
  const tt = card && card.trainTest;
  if (!keys.length || !tt || !Array.isArray(tt.workflows)) return false;
  const owned = [...new Set([card.deployCommit, ...(shas || [])].filter(Boolean))];
  // A failure whose re-run was cancelled is re-run again until the limit.
  if (tt.workflows.some((w) => w.state === "failed" && w.cancelledAttempt && w.cancelledAttempt <= RETEST_MAX)) return true;
  return tt.workflows.some((w) => w.state === "failed" && !w.cancelledAttempt && Number(w.attempt || 1) < 2
    && owned.some((sha) => keys.some((k) => k === `${w.workflow}@${sha}:rerun` || k.startsWith(`${w.workflow}@${sha}:rerun:`))));
}

// Pure: what a landed card is still waiting on — [], ["tests"], ["link"] or both.
// Tests wait while trainTest is missing, describes an older commit than the
// card's deployCommit, or is running/starting. A card with no deployCommit has
// no commit to test. "not-run" settles after 10 minutes (a run dispatched
// seconds ago may not be listed yet).
function handOffWaitingOn(card, nowMs = Date.now(), shas) {
  const waiting = [];
  if (card && card.deployCommit) {
    const tt = card.trainTest;
    let testsWaiting = !tt || tt.sha !== card.deployCommit;
    if (!testsWaiting) {
      if (tt.state === "running" || tt.state === "starting") testsWaiting = true;
      else if (tt.state === "not-run") {
        const sinceMs = Date.parse(String(tt.since || tt.updatedAt || ""));
        testsWaiting = !Number.isFinite(sinceMs) || nowMs - sinceMs < HAND_OFF_NOT_RUN_SETTLED_MS;
      }
    }
    // A failure the automation is still re-running once (trainTestReruns holds
    // its key for this commit) is not a result yet. It is settled once the
    // run's attempt 2 has reported, or the re-run passed (state no longer failed).
    if (!testsWaiting && tt.state === "failed" && rerunPending(card, shas)) testsWaiting = true;
    if (testsWaiting) waiting.push("tests");
  }
  if (card && card.previewState === "rebuilding") waiting.push("link");
  if (autoReviewPending(card)) waiting.push("review");
  return waiting;
}

// Pure: what to do with a project's parked hand-off. Returns
// { action: "hold" | "stamp" | "clear", ids, waitingOn: [{id, waitingOn}], followUp, setSince }.
// ids are the parked cards still in Ready for Testing. A batch of a click
// still building always holds (batchStillBuilding); otherwise it holds while a
// card is waiting, until the parked ids are HAND_OFF_MAX_WAIT_MS old.
function nextHandOff(project, cardsById, nowMs = Date.now(), shasById = {}) {
  const parked = Array.isArray(project && project.readyForTestingPendingItemIds) ? project.readyForTestingPendingItemIds : [];
  const ids = parked.filter((id) => cardsById[id] && cardsById[id].status === "ready-for-testing");
  if (!ids.length) return { action: "clear", ids: [], waitingOn: [], followUp: false, setSince: false };
  const sinceMs = project.readyForTestingPendingSince ? Date.parse(String(project.readyForTestingPendingSince)) : NaN;
  const setSince = !Number.isFinite(sinceMs);
  const ageMs = setSince ? 0 : nowMs - sinceMs;
  const young = ageMs < HAND_OFF_MAX_WAIT_MS;
  if (batchStillBuilding(project, cardsById, nowMs).length) return { action: "hold", ids, waitingOn: [], followUp: young, setSince };
  const waitingOn = ids.map((id) => ({ id, waitingOn: handOffWaitingOn(cardsById[id], nowMs, shasById[id]) })).filter((w) => w.waitingOn.length);
  if (!waitingOn.length || !young) return { action: "stamp", ids, waitingOn, followUp: false, setSince };
  return { action: "hold", ids, waitingOn, followUp: true, setSince };
}

async function requestReadyForTestingNotify(nowMs = Date.now()) {
  for (const [projectId, { ids, project }] of readyForTestingLanded) {
    try {
      // Ids parked by an earlier run join this one; the clock restarts with this landing.
      const held = Array.isArray(project.readyForTestingPendingItemIds) ? project.readyForTestingPendingItemIds : [];
      const allIds = [...new Set([...held, ...ids])];
      await patchProject(projectId, { readyForTestingPendingItemIds: allIds, readyForTestingPendingSince: new Date(nowMs) });
      console.log(`[ready-for-testing] ${projectId}: ${allIds.length} ticket(s) parked until their tests and test links have finished`);
    } catch (err) {
      // The cards are already in Ready for Testing; a missed presentation is
      // a nuisance, not a reason to fail the run.
      console.error(`[ready-for-testing] ${projectId}: couldn't park the hand-off: ${err.message}`);
    }
  }
  readyForTestingLanded.clear();
}

const HAND_OFF_CARD_FIELDS = ["status", "deployBranch", "deployCommit", "deployCommits", "trainTest", "trainTestReruns", "previewState", "blocked", "buildSession", "patchReady", "autoReview", "reviewStatus", "reviewedCommit", "reviewedByModel", "model"];
const HAND_OFF_PROJECT_FIELDS = ["readyForTestingPendingItemIds", "readyForTestingPendingSince", "readyForTestingWaitingOn", "notifyRoutine", "notifyRequestedByEmail"];

// For cards whose failed run may still be re-run: every commit the train
// attributes to them ({ [cardId]: [sha] }), so a re-run key stamped on a later
// generated-only commit is found. Cards without a re-run key cost nothing; a
// train that can't be read leaves the card on its deployCommit alone.
async function attributedShasFor(cards, filesFor = memoByKey(fetchCommitFiles)) {
  const out = {};
  const commitsByBranch = new Map();
  for (const card of cards) {
    const tt = card.trainTest;
    if (card.status !== "ready-for-testing" || !card.deployBranch || !card.deployCommit || !(card.trainTestReruns || []).length
      || !tt || tt.state !== "failed") continue;
    try {
      if (!commitsByBranch.has(card.deployBranch)) {
        commitsByBranch.set(card.deployBranch, await trainCommitsFor(card.deployBranch, cards.filter((c) => c.deployBranch === card.deployBranch).map((c) => c.deployCommit).filter(Boolean), filesFor));
      }
      const commits = commitsByBranch.get(card.deployBranch);
      out[card.id] = [...evidenceCandidates(commits, card.deployCommit).filter((e) => !e.stale).map((e) => e.sha), ...(card.deployCommits || []).slice(-1)];
    } catch (err) {
      console.log(`[ready-for-testing] ${card.id}: couldn't read the train's commits for its re-run check (${scrubSecrets(err.message)})`);
    }
  }
  return out;
}

// Runs every run, even when nothing landed: stamps (or keeps holding) each
// project's parked hand-off. Must run after the sweeps that write trainTest
// and previewState.
async function processReadyForTestingHandOffs(nowMs = Date.now()) {
  const projects = await runQuery({ from: [{ collectionId: "projects" }], select: selectFields(HAND_OFF_PROJECT_FIELDS) });
  for (const project of projects) {
    if (!Array.isArray(project.readyForTestingPendingItemIds) || !project.readyForTestingPendingItemIds.length) continue;
    try {
      const cards = await itemsForProject(project.id, HAND_OFF_CARD_FIELDS);
      const cardsById = Object.fromEntries(cards.map((c) => [c.id, c]));
      const next = nextHandOff(project, cardsById, nowMs, await attributedShasFor(cards));
      const pendingClear = { readyForTestingPendingItemIds: [], readyForTestingPendingSince: null, readyForTestingWaitingOn: [] };
      if (next.action === "clear") {
        await patchProject(project.id, pendingClear);
        console.log(`[ready-for-testing] ${project.id}: nothing parked is still in Ready for Testing — hold cleared`);
      } else if (next.action === "stamp") {
        await patchProject(project.id, { ...readyForTestingNotifyFields(project, next.ids), ...pendingClear });
        const late = next.waitingOn.length ? ` (gave up waiting on ${next.waitingOn.map((w) => `${w.id}: ${w.waitingOn.join("+")}`).join(", ")})` : "";
        console.log(`[ready-for-testing] ${project.id}: asked for the column to be presented (${next.ids.length} ticket(s): ${next.ids.join(", ")})${late}`);
      } else {
        await patchProject(project.id, {
          readyForTestingWaitingOn: next.waitingOn,
          readyForTestingPendingItemIds: next.ids,
          ...(next.setSince ? { readyForTestingPendingSince: new Date(nowMs) } : {}),
        });
        const why = next.waitingOn.length ? next.waitingOn.map((w) => `${w.id}: ${w.waitingOn.join("+")}`).join(", ") : "the click is still building";
        console.log(`[ready-for-testing] ${project.id}: holding the hand-off — waiting on ${why}`);
        if (next.followUp) followUpReasons.push(`${project.id}: Ready for Testing hand-off waiting on tests/test link`);
      }
    } catch (err) {
      console.error(`[ready-for-testing] ${project.id}: hand-off check failed: ${err.message}`);
    }
  }
}

// ── Parallel builds (4 Oct 2026) ────────────────────────────────────────────
// A Notify Claude click now starts one Routine session per ticket
// (functions/index.js fireBuildSessionsPerItem), so several patches for the
// same train arrive at once, each written against the branch as its session
// read it. Two things make that safe and keep it moving without a person:
//
//  - patchBaseSha: the train commit a session read its files from. Every
//    patched file is three-way merged from that commit onto the train as it
//    is now (patchBaseFor / rebasePatchFilesOnto), so a ticket that landed
//    in between keeps its change instead of being overwritten by a whole-
//    file copy taken before it existed.
//  - dependsOnItemIds: a ticket that needs another ticket's code first is
//    flagged blocked with the ids it waits for; when they reach Ready for
//    Testing, releaseDependents() clears the flag and asks for a build of it
//    — the same project write a Ready for Dev click makes.
const SHA_RE = /^[0-9a-f]{40}$/;

// Numbered migration files are the one clash a three-way merge cannot see:
// two tickets built in parallel each add "the next" migration — different
// new files with the SAME number (4 Oct 2026: 0040_dsp_creative_content_
// identity and 0040_partner_advertiser_lists_per_dsp on deploy/dsp-integration;
// the runner keys on the number, so one of them never ran). Given the files
// this patch ADDS and a directory listing, returns the added migrations whose
// number another, pre-existing file in the same directory already uses.
const MIGRATION_FILE_RE = /(^|\/)migrations\/(\d{3,5})_[^/]+$/;
function migrationNumberClashes(addedPaths, listDir) {
  const added = new Set(addedPaths);
  const clashes = [];
  for (const p of addedPaths) {
    const m = MIGRATION_FILE_RE.exec(p);
    if (!m) continue;
    const dir = p.slice(0, p.lastIndexOf("/"));
    const taken = (listDir(dir) || [])
      .map((name) => `${dir}/${name}`)
      .filter((other) => !added.has(other) && (MIGRATION_FILE_RE.exec(other) || [])[2] === m[2]);
    if (taken.length) clashes.push({ path: p, number: m[2], takenBy: taken });
  }
  return clashes;
}
function stagedAddedPaths() {
  try {
    const out = run("git", ["diff", "--cached", "--name-only", "--diff-filter=A"]);
    return out ? out.split("\n").filter(Boolean) : [];
  } catch {
    return [];
  }
}

// The commit to three-way merge a patch from, or null to write it as given.
// A patch for a card already on the train, read from a tree that does not
// contain the card's own commit: a duplicate session's (see processApplyPatch).
// isAncestor answers true, false, or null when git can't tell — and only a
// definite "not contained" counts. Pure, for test/self-heal.test.js.
function latePatchFromDuplicateSession(item, isAncestor) {
  if (!item || item.status === "backlog" || !item.deployCommit || !SHA_RE.test(String(item.patchBaseSha || ""))) return false;
  if (item.patchBaseSha === item.deployCommit) return false;
  return isAncestor(item.deployCommit, item.patchBaseSha) === false;
}

function patchBaseFor(item, sync, { resolvable = commitResolvable } = {}) {
  const sha = typeof item.patchBaseSha === "string" ? item.patchBaseSha.trim().toLowerCase() : "";
  if (SHA_RE.test(sha) && resolvable(sha)) return sha;
  return sync && sync.kind !== "current" ? sync.baseTip : null;
}

function commitResolvable(sha) {
  try { run("git", ["cat-file", "-e", `${sha}^{commit}`]); return true; } catch { /* not fetched yet */ }
  try { run("git", ["fetch", "origin", sha, "--quiet"]); run("git", ["cat-file", "-e", `${sha}^{commit}`]); return true; } catch { return false; }
}

// projectId -> { project, ids:Set } — builds to request at the end of the run,
// one project write each (a second write in the same second could be folded
// into the first by the trigger).
const pendingBuildRequests = new Map();
// `retry` marks a re-request of a fire that failed to start (see
// fireRetryDue): it must not restart the card's "requested at" clock.
function queueBuildRequest(project, itemId, { retry = false } = {}) {
  if (!project || !project.id || !itemId) return;
  const entry = pendingBuildRequests.get(project.id) || { project, ids: new Set(), fresh: new Set() };
  entry.ids.add(itemId);
  if (!retry) entry.fresh.add(itemId);
  pendingBuildRequests.set(project.id, entry);
}
// Takes back a request made earlier in this run. A project left with none is dropped: an empty
// list must never reach the board, where no names means the whole Backlog.
function dropBuildRequest(projectId, itemId) {
  const entry = pendingBuildRequests.get(projectId);
  if (!entry) return;
  entry.ids.delete(itemId);
  entry.fresh.delete(itemId);
  if (!entry.ids.size) pendingBuildRequests.delete(projectId);
}
function buildRequestFields(project, ids) {
  const at = new Date();
  return {
    notifyRequestedAt: at,
    notifyItemIds: ids.slice(),
    notifyRequestedByEmail: (project && project.notifyRequestedByEmail) || null,
    // The same instant marks this as the pipeline's own request, so an
    // owner-tagged agent ticket in it fires through its owner's personal
    // binding whoever clicked last (functions/owner-firing.js,
    // isAutomaticBuildRequest). firestore.rules keeps it out of browsers.
    notifyAutomationAt: at,
  };
}

// ── Self-healing: rebuild, wait for the release, or ask a person ───────────
// Every automatic rebuild — a test failure sent back, a patch that conflicted
// with a sibling, a migration number clash, an intake section or doc left
// out — used to share one budget of 1. A ticket whose first patch merely
// conflicted was therefore never rebuilt after a later test failure, and sat
// in Backlog saying "a person needs to look at it" or "click Ready for Dev
// again", with no flag on the card (26 Oct 2026 review: 22 conflict notes and
// 12 send-backs in a week). It is now 3, and a ticket that uses them up is
// flagged waiting-on-input with the reason, so the board shows the question
// and an Answer button that rebuilds it. A rebuild that comes due while the
// project's release is closing (trainLocked) waits for that train to merge
// (buildAfterTrain, sweepDeferredBuilds) instead of waiting for a click.
const MAX_AUTO_REBUILDS = 3;
function escalationBlock(why, used, nowIso = new Date().toISOString()) {
  const reason = String(why || "The automatic rebuilds did not get this ticket through.").trim();
  return {
    reason: "waiting-on-input",
    // Not a question (14 Nov 2026): the automation takes the best option and
    // builds it again by itself (autoAnswerPlan). The Answer button is there
    // for a person who wants to steer it, not because one is being asked.
    note: `${reason.length > 1200 ? `${reason.slice(0, 1200)}…` : reason}\n\n` +
      `Rebuilt automatically ${used} time${used === 1 ? "" : "s"} and still not through. Nothing to answer: the senior model takes it from here. No other ticket waits on this one. To steer it, use the Answer button.`,
    setBy: "self-heal",
    kind: "rebuilds-used",
    setAt: nowIso,
  };
}
// Pure, for test/self-heal.test.js.
//   item:    { autoRebuilds }        project: { trainLocked } or null
//   why:     what went wrong, for the flag a person sees on escalation
//   ignoreLock: a ticket sent back off a train was part of that release, or
//               one that fixes the release that is closing (fixesRelease)
// Returns { action: "rebuild" | "defer" | "escalate", fields, sentence }:
// the fields to write on the card and the sentence its note ends with.
function selfHealPlan(item, project, why, { ignoreLock = false, nowIso } = {}) {
  // A late patch of a ticket that has a scheduled time, or came due with auto-build off: not rebuilt here.
  if (scheduleTime.notForAutomation(item)) {
    return { action: "schedule", fields: {}, sentence: scheduleTime.waitsForPerson(item) ? "It is not rebuilt by itself: it waits for Ready for Dev." : "It is rebuilt at its scheduled time." };
  }
  const used = Number(item && item.autoRebuilds) || 0;
  if (!project || used >= MAX_AUTO_REBUILDS) {
    return {
      action: "escalate",
      fields: { blocked: escalationBlock(why, used, nowIso) },
      sentence: `It has been rebuilt automatically ${used} time${used === 1 ? "" : "s"} already, so the senior model takes it from here. Nothing to answer.`,
    };
  }
  // Escalate after failed rounds (Flow 8/9): a Standard ticket whose patch
  // was refused twice is raised to Advanced before this rebuild fires.
  const esc = modelEscalation(item, { autoRebuilds: used + 1 });
  const escFields = esc ? esc.fields : {};
  const escSentence = esc ? ` ${esc.note}` : "";
  if (project.trainLocked && !ignoreLock) {
    return {
      action: "defer",
      fields: { autoRebuilds: used + 1, buildAfterTrain: true, ...escFields },
      sentence: `This project's release is closing (a ticket on its train was approved), so the rebuild starts by itself as soon as that train has merged.${escSentence}`,
    };
  }
  return {
    action: "rebuild",
    fields: { autoRebuilds: used + 1, ...escFields },
    sentence: `A rebuild was requested automatically; this card will say when it starts.${escSentence}`,
  };
}
// ── A fix for the release that is closing (PglMzjEGriViQfHEnC4k) ───────────
// On 24 Dec 2026 a refused PH Website release waited for its corrections, and the
// corrections for the release: a closing release holds every build and patch. A
// ticket with releaseFix {itemIds, setBy, setAt} is let through while a ticket it
// names is on that train (card-state.js → isReleaseFix) and the merge is not
// running. Every hold asks fixesRelease (most through heldByRelease), the queue
// behind a held patch included (sweepBuildQueue); the train's tickets are read only
// for a ticket that has the mark. A release group's train is every member project's.
const releaseFixIds = (item) => (item && item.releaseFix && Array.isArray(item.releaseFix.itemIds) ? item.releaseFix.itemIds : []);
async function trainForFix(item, project) {
  return project && releaseFixIds(item).length ? onTrainItems(await itemsForTrain(project, RELEASE_FIX_TRAIN_FIELDS)) : [];
}
const RELEASE_FIX_TRAIN_FIELDS = ["status", "deployCommit", "title", "projectId"];
async function fixesRelease(item, project) {
  return cardState.passesTrainLock(item, project, await trainForFix(item, project));
}
// Does the closing release hold this ticket's build? Not one that fixes that release.
// A docs drift ticket nobody has sent is also held by the release it was filed from.
async function heldByRelease(item, project) {
  if (!!(project && project.trainLocked) && !(await fixesRelease(item, project))) return true;
  return !!(item && item.buildAfterTrain) && filingReleaseCloses(await filingProject(item, project));
}
// The project whose Deploy session filed this docs drift ticket: its own, or for a part
// intake moved to another project, the one it was split from. null: not such a ticket,
// or that project is gone. Throws when it cannot be read.
async function filingProject(item, project) {
  const id = pipelineFiled.awaitsFirstStart(item) ? item.pipelineFiled.projectId : null;
  return !id ? null : project && project.id === id ? project : getProjectOrNull(id);
}
// Its Deploy to Main has not ended: neither merged, nor refused and unlocked.
const filingReleaseCloses = (p, now = Date.now()) => !!p && (!!p.trainLocked || cardState.deployInFlight(p, now));

// ── A question never strands a ticket (30 Oct 2026) ───────────────────────
// A build that stops on a question flags the card waiting-on-input and waits
// for a person. Nobody should have to be there: after AUTO_ANSWER_AFTER_MS
// the senior agent's recommendation (blocked.recommendation, recorded by the
// build after consulting a higher-ranking agent) is taken as the answer, or,
// without one, a default "take the best option" decision. The card is
// unblocked and rebuilt. Twice per ticket at most; a dependency wait
// (dependsOnItemIds) is never answered this way, it clears itself when the
// ticket it waits for lands. Pure, for test/self-heal.test.js.
//
// 14 Nov 2026 (Rob: "the tickets are still asking me random questions which
// block the backlog flow"). Three things were wrong:
// - A question waited 10 minutes for a person before the answer was taken.
//   It is taken on the next run: nothing waits on a person.
// - A build that never RAN (the session hit the account's usage limit, a
//   container restarted, a fire was refused) was flagged the same way and
//   then "answered" as if it had asked something, twice, and left for a
//   person. It asked nothing. (Since 22 Dec 2026 it carries no flag at all:
//   sweepSilentBuildSessions and sweepUsageLimits.)
// - A flag a PERSON set (set_blocked over MCP, setBy an email address) was
//   answered for them. It is left alone.
const AUTO_ANSWER_AFTER_MS = 0;
//
// 16 Nov 2026 (Rob: "there shouldn't be blocked tickets that need attention,
// only if the attention is a real question for me"). After MAX_AUTO_ANSWERS
// the ticket stopped and read "Waiting for your answer", though its note said
// "Nothing to answer" and nothing had been asked. It now goes to the senior
// model instead: the ticket is raised to Advanced (Claude Opus) and told to
// make the call itself. The board shows it as waiting on the automation. The
// limits live in card-state.js so the board and this agree.
//
// 22 Dec 2026 (Faw9GxbibepaXQxZoidk): the standard "try again or park it"
// question is gone. A person is asked only when the senior model has tried and
// wrote one specific question with two or three answers (card-state.js →
// personQuestion, selfAnswering "asking"). With none written, the ticket goes
// back to the senior model to decide or to write one, less often each time
// (SENIOR_GAP_MS, doubling to SENIOR_MAX_GAP_MS). A ticket whose rebuilds are
// used up, that came back three times, or that ran past the 3-hour ceiling goes
// to the senior model at once (SENIOR_FIRST_KINDS).
const { AUTO_ANSWER_LIMITS, SENIOR_FIRST_KINDS, selfAnswering, personQuestion } = require("../functions/card-state");
const MAX_AUTO_ANSWERS = AUTO_ANSWER_LIMITS.answers;
const SENIOR_GAP_MS = 30 * 60 * 1000;
const SENIOR_MAX_GAP_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SENIOR_ANSWER = "Take the best option, state the assumption you made on the card, and do not ask again.";
const SENIOR_MODEL_BRIEF = "You are the senior model for this ticket: the builds before you did not get it through. Read every note on the card, " +
  "decide what is wrong, make the call yourself and build it; say what you decided under \"Assumed:\". A failed test, a crash or a slow build is yours to solve, never a question. " +
  "Only if it cannot be built without a decision or something only a person can give, set blocked {reason: \"waiting-on-input\", note, question, options, setBy: \"claude\", setAt: <now, as a timestamp>}: `question` is ONE plain, " +
  "specific sentence a person can answer without reading the notes, and `options` is 2 or 3 short answers [{label, recommended}], your recommended one first with recommended true " +
  "(a yes/no question is two options). Never ask whether to try again, and never ask anything a person would have to type an answer to.";
function autoAnswerPlan(item, now = Date.now()) {
  const b = item && item.blocked;
  if (!b || b.reason !== "waiting-on-input" || (item.status && item.status !== "backlog") || item.patchReady) return null;
  if (item.revertRequested) return null; // still coming off its train: built once it is off
  if (selfAnswering(item) !== "retrying") return null; // a person's flag, a dependency wait, or a real question
  // A flag written without setAt is still acted on: dated by the report of the
  // session that wrote it, or due now. It used to be left alone for ever. With
  // senior tries behind it and no such report, it is dated now (stampOnly), so
  // the growing gap between tries still holds.
  const bs = item.buildSession || {};
  const fired = timeMs(item.lastFire && item.lastFire.at) || 0;
  let setAt = timeMs(b.setAt);
  if (Number.isNaN(setAt)) setAt = [bs.reportedAt, bs.finishedAt].map(timeMs).find((t) => t >= fired);
  if (setAt === undefined) {
    if ((Number(item.autoRetries) || 0) > 0) return { stampOnly: true, fields: { blocked: { ...b, setAt: new Date(now).toISOString() } } };
    setAt = 0;
  }
  const recommendation = typeof b.recommendation === "string" ? b.recommendation.trim() : "";
  const answer = recommendation || DEFAULT_SENIOR_ANSWER;
  if (SENIOR_FIRST_KINDS.includes(b.kind) || (Number(item.autoAnswers) || 0) >= MAX_AUTO_ANSWERS) {
    const tries = Number(item.autoRetries) || 0;
    if (tries > 0 && now - setAt < Math.min(SENIOR_MAX_GAP_MS, SENIOR_GAP_MS * 2 ** Math.min(tries - 1, 10))) return null;
    // A Fable ticket (YLtR6cSO9U9fwLHf3uXY) stays on Fable: its senior tries
    // run on Claude Fable 5.2, the model for that work, and its
    // model is never rewritten to Advanced (that would lose the choice and
    // build the video on Opus).
    // A video ticket on Auto stays there too: raised, it would read as set by a
    // person and be built on Opus (build-preflight.js → fableDecision).
    const fable = buildPreflight.fableDecision(item).fable;
    const raise = fable || item.model === "advanced" ? {} : { model: "advanced", modelAuto: false, modelEscalatedAt: new Date(now).toISOString() };
    const brief = `${SENIOR_MODEL_BRIEF}${tries > 0 ? " The last senior build ended without a build and without a question: decide it now, or write the question." : ""}${recommendation ? ` The earlier build recommended: ${recommendation}` : ""}`;
    const seniorModel = fable ? "kept on Fable 5.2, the ticket's required model" : "Advanced, Claude Opus";
    return {
      answer: brief,
      fromRecommendation: !!recommendation,
      senior: true,
      text: `Passed to the senior model (${seniorModel}) to make the call, try ${tries + 1}, without waiting for a person: ${brief}`,
      // A fallback to Standard from an earlier silent session must not decide
      // which model the senior build runs on.
      fields: { autoRetries: tries + 1, ...(item.modelFallback ? { modelFallback: null } : {}), ...raise },
    };
  }
  if (now - setAt < AUTO_ANSWER_AFTER_MS) return null;
  return {
    answer,
    fromRecommendation: !!recommendation,
    text: `Answer to the build's question (taken automatically${recommendation ? " from the senior agent's recommendation" : ": no recommendation was recorded, so the default decision"}, without waiting for a person): ${answer}`,
    fields: { autoAnswers: (Number(item.autoAnswers) || 0) + 1 },
  };
}
async function sweepAutoAnswers(now = Date.now()) {
  const blocked = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
      { fieldFilter: { field: { fieldPath: "blocked.reason" }, op: "EQUAL", value: { stringValue: "waiting-on-input" } } },
    ] } },
  });
  for (const item of blocked) {
    if (scheduleTime.waitsForPerson(item)) continue; // auto-build off: a person answers it, and starts it
    const plan = autoAnswerPlan(item, now);
    if (!plan) continue;
    try {
      if (plan.stampOnly) { await patchItem(item.id, plan.fields); continue; }
      const project = await getProject(item.projectId).catch(() => null);
      if (!project) continue;
      const scheduled = scheduleTime.notForAutomation(item); // the answer is taken, and its schedule starts it
      const held = !scheduled && await heldByRelease(item, project);
      const notes = await appendNote(item, plan.text);
      const stamp = new Date(now).toISOString();
      if (held) {
        await patchItem(item.id, { ...plan.fields, blocked: null, blockedClearedAt: stamp, buildAfterTrain: true, notes, updatedAt: stamp });
      } else {
        await patchItem(item.id, { ...plan.fields, blocked: null, blockedClearedAt: stamp, notes, updatedAt: stamp });
        if (!scheduled) queueBuildRequest(project, item.id);
      }
      console.log(`[auto-answer] ${item.id}: question unanswered — senior agent's answer accepted, rebuild ${scheduled ? "left to its schedule" : held ? "deferred until the train merges" : "requested"}`);
    } catch (err) {
      console.error(`[auto-answer] ${item.id}: ${err.message}`);
    }
  }
}
// Required tools (Flow 8/9): a build that found its session without a
// connector the project needs flags the card tools-unavailable. That is never
// answered automatically on the same Routine: it would fail the same way.
// Once, and only once, it is tried again by itself when the project has been
// given its own Routine (projects/{id}.routineBoundAt) since the flag was set;
// otherwise a person adds the connector and clears the flag. Pure.
const TOOLS_UNAVAILABLE_REASON = "tools-unavailable";
const MAX_TOOLS_RETRIES = 1;
function toolsRetryPlan(item, project) {
  const b = item && item.blocked;
  if (!b || b.reason !== TOOLS_UNAVAILABLE_REASON || (item.status && item.status !== "backlog") || item.patchReady) return null;
  if ((Number(item.toolsRetries) || 0) >= MAX_TOOLS_RETRIES) return null;
  const boundAt = timeMs(project && project.routineBoundAt);
  const setAt = timeMs(b.setAt);
  if (Number.isNaN(boundAt) || Number.isNaN(setAt) || boundAt <= setAt) return null;
  return {
    text: "Tried again automatically, once: this project was given its own Routine after the build reported a missing tool.",
    fields: { toolsRetries: (Number(item.toolsRetries) || 0) + 1 },
  };
}
async function sweepToolsRetries(now = Date.now()) {
  const flagged = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
      { fieldFilter: { field: { fieldPath: "blocked.reason" }, op: "EQUAL", value: { stringValue: TOOLS_UNAVAILABLE_REASON } } },
    ] } },
  });
  for (const item of flagged) {
    try {
      const project = await getProject(item.projectId).catch(() => null);
      const plan = toolsRetryPlan(item, project);
      if (!plan || !project || scheduleTime.waitsForPerson(item)) continue;
      const scheduled = scheduleTime.notForAutomation(item); // the flag goes, and its schedule starts it
      const held = !scheduled && await heldByRelease(item, project);
      const notes = await appendNote(item, plan.text);
      const stamp = new Date(now).toISOString();
      await patchItem(item.id, { ...plan.fields, blocked: null, blockedClearedAt: stamp, notes, updatedAt: stamp, ...(held ? { buildAfterTrain: true } : {}) });
      if (!held && !scheduled) queueBuildRequest(project, item.id);
      console.log(`[tools] ${item.id}: retried once on the project's own Routine`);
    } catch (err) {
      console.error(`[tools] ${item.id}: ${err.message}`);
    }
  }
}

// ── Claude usage limits (Faw9GxbibepaXQxZoidk, 22 Dec 2026) ───────────────
// functions/usage-limits.js holds the rules. The fire (functions/index.js)
// refuses to start a build while every model it may use is capped and puts the
// "Usage limit reached" tag on the card. This sweep reads limits that sessions
// reported, lifts them at the time Claude gave (or tests with one ticket at a
// time when it gave none), and restarts the stopped tickets in build order, a
// few at a time. Nothing here counts as a retry.
const USAGE_LIMITS_DOC = "systemStatus/usageLimits";
async function getUsageCaps() {
  const res = await fetch(`${FIRESTORE_BASE}/${USAGE_LIMITS_DOC}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`GET ${USAGE_LIMITS_DOC} failed: ${res.status}`);
  const fields = (await res.json()).fields;
  return (fields && fdoc(fields).caps) || {};
}
// One cap at a time, so a limit the fire function records meanwhile is kept.
async function putUsageCap(id, cap) {
  const res = await fetch(`${FIRESTORE_BASE}/${USAGE_LIMITS_DOC}?updateMask.fieldPaths=caps.${id}`, {
    method: "PATCH", headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: { caps: tv(cap ? { [id]: cap } : {}) } }),
  });
  if (!res.ok) throw new Error(`PATCH ${USAGE_LIMITS_DOC} failed: ${res.status} ${await res.text()}`);
}
// A closing release holds a build's restart, but not a weekly check run: it changes data, not code.
// Nor one that fixes the release itself. A daily check whose night is over is never started again: its own
// sweep closes it (JxluuzDsK8nwNt897Cnh).
const waitsForTrain = async (item, project, now = Date.now()) => weekly.nightOver(item, now) || !weekly.isWeekly(item) && !weeklyBlog.isBlog(item) && await heldByRelease(item, project);
async function sweepUsageLimits(now = Date.now()) {
  const caps = await getUsageCaps();
  const save = async (id, cap) => { if (cap) caps[id] = cap; else delete caps[id]; await putUsageCap(id, cap); };
  const backlog = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
  });
  const noted = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "buildSession.usageLimit.at" }, op: "GREATER_THAN", value: { timestampValue: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString() } } },
  });
  const byId = new Map(backlog.map((i) => [i.id, i]));
  const accountOf = (item) => (item.lastFire && item.lastFire.account) || "shared";
  const record = async (item, limit, source) => {
    for (const [id, cap] of Object.entries(usageLimits.capsFrom(limit, { account: accountOf(item), source, prior: caps, now }))) await save(id, cap);
  };
  // 1. A running session was refused another model (its Fable advisor).
  for (const item of noted) {
    const limit = usageLimits.limitFromSideNote(item, now);
    if (!limit) continue;
    const known = limit.models.every((m) => { const c = caps[usageLimits.capIdOf(accountOf(item), m)]; return c && timeMs(c.resetsAt) >= limit.resetsAt; });
    if (!known) await record(item, limit, "session");
  }
  // 2. A build that ended on a limit: record it and ask for the ticket again.
  //    The fire moves it to a model that is free, or stops it with the tag.
  for (const item of backlog) {
    // Held tickets too: a test build may start, beat and then report the limit.
    // That test failed (capsFrom); its beat must not read as "lifted" below.
    if (item.patchReady || (item.blocked && item.blocked.reason)) continue;
    const limit = usageLimits.limitFromReport(item, now);
    if (!limit || timeMs(item.usageReportSeenAt) >= limit.at) continue;
    try {
      const project = await getProject(item.projectId).catch(() => null);
      if (!project) continue;
      await record(item, limit, "session");
      // Stopped again as of now, so that beat does not take the tag off either.
      // It is held already, so step 4 restarts it; no build is asked for here.
      if (item.usageLimit) {
        item.usageLimit = { ...item.usageLimit, since: new Date(now), ...(limit.resetsAt ? { resetsAt: new Date(limit.resetsAt) } : {}) };
        await patchItem(item.id, { usageReportSeenAt: new Date(limit.at), usageLimit: item.usageLimit, updatedAt: new Date(now).toISOString() });
        continue;
      }
      // The limit is recorded; a ticket with a time of its own, or waiting for a person, is not started here.
      const left = scheduleTime.notForAutomation(item);
      const waits = !left && await waitsForTrain(item, project);
      await patchItem(item.id, { usageReportSeenAt: new Date(limit.at), ...(waits ? { buildAfterTrain: true } : {}), updatedAt: new Date(now).toISOString() });
      if (!waits && !left) queueBuildRequest(project, item.id);
      console.log(`[usage-limit] ${item.id}: its session reported a limit (${limit.models.join(", ")})`);
    } catch (err) {
      console.error(`[usage-limit] ${item.id}: ${err.message}`);
    }
  }
  // 3. Lift: at the time Claude gave, or when a test build started.
  for (const [id, cap] of Object.entries({ ...caps })) {
    if (cap.liftedAt && !usageLimits.liftForgotten(cap, now)) continue; // no longer in force, remembered for an hour
    if (usageLimits.capLifted(cap, now)) { await save(id, null); console.log(`[usage-limit] ${id}: lifted`); continue; }
    if (timeMs(cap.resetsAt)) continue;
    const tested = cap.probe && (byId.get(cap.probe.itemId) || await getItem(cap.probe.itemId).catch(() => null));
    const outcome = usageLimits.probeOutcome(cap, tested, now);
    if (outcome === "lifted") { await save(id, { ...cap, probe: null, nextProbeAt: null, liftedAt: new Date(now) }); console.log(`[usage-limit] ${id}: a test build started, limit lifted`); }
    else if (outcome === "failed") await save(id, usageLimits.probeFailed(cap, now));
  }
  // 4. The stopped tickets: in build order, a few at a time.
  const held = usageLimits.restartOrder(backlog.filter((i) => i.usageLimit));
  let running = backlog.filter((i) => usageLimits.restartRunning(i, now)).length;
  for (const item of held) {
    try {
      const since = timeMs(item.usageLimit.since);
      // Settled otherwise, given a time of its own (its schedule starts it), or put
      // back from the archive long after: no build.
      if (item.patchReady || scheduleTime.notForAutomation(item) || (item.blocked && item.blocked.reason) || now - since > 14 * 24 * 60 * 60 * 1000) { await patchItem(item.id, { usageLimit: null }); continue; }
      if (usageLimits.ms(item.buildSession && item.buildSession.heartbeatAt) > since && usageLimits.probeOutcome({ probe: { itemId: item.id, at: item.usageLimit.since } }, item, now) === "lifted") {
        await patchItem(item.id, { usageLimit: null }); // the test build is running
        continue;
      }
      if (usageLimits.restartRunning(item, now)) continue; // asked for already
      const project = await getProject(item.projectId).catch(() => null);
      if (!project) continue;
      const free = usageLimits.canRestart(item, caps, now);
      if (await waitsForTrain(item, project)) {
        if (free) await patchItem(item.id, { usageLimit: null, buildAfterTrain: true });
        continue;
      }
      if (free) {
        if (running >= usageLimits.RESTART_WIDTH) continue;
        running += 1;
        const notes = await appendNote(item, "The usage limit has lifted, so this ticket is starting again by itself.", { key: "usage-restart" });
        await patchItem(item.id, { usageRestartAt: new Date(now), notes, updatedAt: new Date(now).toISOString() });
        queueBuildRequest(project, item.id);
        console.log(`[usage-limit] ${item.id}: restarting`);
        continue;
      }
      // Still capped. Where Claude gave no reset time, this ticket is the test
      // for every limit that is due one, unless one is already running.
      const accounts = item.usageLimit.accounts || {};
      for (const model of item.usageLimit.models || []) {
        const on = usageLimits.capsOn(caps, accounts[model] || "shared", model, { now });
        if (!on.length || on.some((c) => timeMs(c.resetsAt) || c.probe || timeMs(c.nextProbeAt) > now)) continue;
        for (const { id, ...cap } of on) await save(id, { ...cap, probe: { itemId: item.id, at: new Date(now) } });
        await patchItem(item.id, { usageRestartAt: new Date(now), updatedAt: new Date(now).toISOString() });
        queueBuildRequest(project, item.id);
        console.log(`[usage-limit] ${item.id}: testing whether the limit has lifted`);
        break;
      }
    } catch (err) {
      console.error(`[usage-limit] ${item.id}: ${err.message}`);
    }
  }
}

// ── Flags the old rules left (22 Dec 2026) ────────────────────────────────
// "The build never ran" (self-heal, never-ran), rebuilds used up, and the
// send-back cap used to park a ticket on a person. Each such ticket is cleared
// and queued again once (oldFlagClearedAt); a flag raised since then follows
// the rules above. Pure.
function oldFlagPlan(item, now = Date.now()) {
  const b = item && item.blocked;
  if (!b || item.status !== "backlog" || item.patchReady || item.revertRequested || item.oldFlagClearedAt) return null;
  const neverRan = b.kind === "never-ran" || (b.setBy === "self-heal" && !SENIOR_FIRST_KINDS.includes(b.kind));
  const capped = b.reason === "needs-decision" && b.setBy === testRounds.LOOP_FLAG_SET_BY;
  if (!neverRan && !capped) return null;
  return {
    text: neverRan
      ? "The old \"build did not run\" flag was cleared: there was nothing to answer. The ticket is queued again."
      : "The old \"needs your decision\" flag for a ticket sent back three times was cleared: the senior model makes that call now. The ticket is queued again.",
    fields: {
      oldFlagClearedAt: new Date(now), blocked: null, blockedClearedAt: new Date(now).toISOString(),
      neverRanRetries: 0, autoAnswers: 0, autoRetries: 0, buildSessionRetries: 0, rebuildStartRetries: 0, modelFallback: null,
      ...(capped && !buildPreflight.fableDecision(item).fable && item.model !== "advanced" ? { model: "advanced", modelAuto: false, modelEscalatedAt: new Date(now).toISOString() } : {}),
    },
  };
}
async function sweepOldFlags(now = Date.now()) {
  const backlog = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
  });
  for (const item of backlog) {
    const plan = oldFlagPlan(item, now);
    if (!plan || scheduleTime.waitsForPerson(item)) continue;
    try {
      const project = await getProject(item.projectId).catch(() => null);
      if (!project) continue;
      const notes = await appendNote(item, plan.text);
      const scheduled = scheduleTime.notForAutomation(item); // the flag goes, and its schedule starts it
      const held = !scheduled && await heldByRelease(item, project);
      await patchItem(item.id, { ...plan.fields, notes, updatedAt: new Date(now).toISOString(), ...(held ? { buildAfterTrain: true } : {}) });
      if (!held && !scheduled) queueBuildRequest(project, item.id);
      console.log(`[old-flag] ${item.id}: cleared and queued again`);
    } catch (err) {
      console.error(`[old-flag] ${item.id}: ${err.message}`);
    }
  }
}

// The model suggested at intake (Flow 8/9), applied once over the open
// Backlog: a card with no modelSuggested (filed before this existed), or one
// scored by an older classifier, is scored now. The Cloud Function trigger
// (functions/index.js → runModelSuggest) does the same on every create and
// description save, so after the first run this finds nothing to do.
async function sweepModelSuggestions() {
  const open = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
    // patchReady, lastFire, buildAttemptId and buildSession: a ticket whose
    // build is in flight keeps the model it was fired with (buildInFlight).
    select: selectFields(["title", "desc", "category", "effort", "model", "modelAuto", "modelSuggested", "status", "patchReady", "lastFire", "buildAttemptId", "buildSession"]),
  });
  const stale = open.filter((i) => !i.modelSuggested || (Number(i.modelSuggested.version) || 0) < modelSuggest.MODEL_SUGGEST_VERSION);
  if (!stale.length) return 0;
  const projects = await runQuery({ from: [{ collectionId: "projects" }], select: selectFields(["ownedPaths", "repoFolder"]) });
  let n = 0;
  for (const item of stale) {
    const fields = modelSuggest.autoModelFields(item, modelSuggest.suggestModel(item, { projects }));
    if (!Object.keys(fields).length) continue;
    try {
      await patchItem(item.id, fields);
      n += 1;
    } catch (err) {
      console.error(`[model-suggest] ${item.id}: ${err.message}`);
    }
  }
  if (n) console.log(`[model-suggest] scored ${n} Backlog ticket(s)`);
  return n;
}

async function flushBuildRequests() {
  for (const [projectId, { project, ids, fresh }] of pendingBuildRequests) {
    if (!ids.size) continue; // no names would read as "the whole Backlog"
    // Stamped before the project write that makes the function fire, so the
    // session (or error) it records on the card is always newer than this.
    const requestedAt = new Date();
    for (const id of fresh || []) {
      try {
        await patchItem(id, { rebuildRequestedAt: requestedAt });
      } catch (err) {
        console.error(`[parallel] ${id}: couldn't record the rebuild request: ${err.message}`);
      }
    }
    try {
      await patchProject(projectId, buildRequestFields(project, [...ids]));
      console.log(`[parallel] ${projectId}: requested builds for ${[...ids].join(", ")}`);
    } catch (err) {
      console.error(`[parallel] ${projectId}: couldn't request builds: ${err.message}`);
    }
  }
  pendingBuildRequests.clear();
}

// ── Automatic rebuilds that never started ─────────────────────────────────
// "A rebuild was requested" is only a request: the project write fires a
// Routine session from a Cloud Function (notifyOnProjectReadyForReview), and
// that fire can be refused. On 19 Oct 2026 a burst of fires was answered 429,
// ticket OanRebXyEryAXBQrBsVe was left in Backlog believing a rebuild was
// coming, and autoRebuilds being 1 meant nothing would ever try again.
// The function stamps the card's `lastFire` with the session or the error;
// the sweep below turns what it finds into either a retry or one honest note.
// 10 minutes, not 30 (21 Dec 2026, n32FIBVwZb5OyPXxHDdp): back-off must not
// hold a ticket past a few minutes while a run is free.
const REBUILD_NEVER_STARTED_MS = 10 * 60 * 1000;
// A request that never started is asked for again this many times before the
// card is noted for a person (25 Oct 2026: a rebuild requested after a merge
// conflict never started and nothing tried again).
const REBUILD_START_RETRIES = 2;
function timeMs(v) {
  if (v == null) return NaN;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === "function") return v.toMillis();
  return Date.parse(v);
}
// "note" — requested over 30 minutes ago, still in Backlog, no session since,
// nothing handed over: say so once. "clear" — the request has been answered
// (session started, card moved on): just drop the marker. "wait" — otherwise.
function rebuildRequestOutcome(item, now = Date.now()) {
  const requested = timeMs(item && item.rebuildRequestedAt);
  if (Number.isNaN(requested)) return "wait";
  const fire = item.lastFire;
  const started = !!(fire && fire.sessionId && timeMs(fire.at) >= requested);
  if (item.status !== "backlog" || item.patchReady || started) return "clear";
  if (scheduleTime.scheduleWaiting(item) || scheduleTime.awaitsReadyForDev(item)) return "clear"; // given a time since, or paused: its schedule starts it, or a person
  if (item.usageLimit) return "clear"; // stopped by a usage limit: sweepUsageLimits starts it, with no retries used
  if (item.startHold) return "clear"; // its Routine does not start: planStartHolds decides the next try
  if (now - requested < REBUILD_NEVER_STARTED_MS) return "wait";
  const blocked = !!(item.blocked && item.blocked.reason);
  return !blocked && (Number(item.rebuildStartRetries) || 0) < REBUILD_START_RETRIES ? "retry" : "note";
}

// ── Build sessions that go quiet ───────────────────────────────────────────
// A session that started (lastFire.sessionId) but never wrote buildSession,
// patchReady or a blocker leaves the card in Backlog and holds the project's
// hand-off. Silence is measured from the session's heartbeat (14 Nov 2026,
// silentBuildSession in functions/notify-routine.js): no first heartbeat in
// 6 minutes, or none for 20, and it is started again on the next best model,
// less often each time once every model has been tried. A session that is still
// beating is never restarted; after 3 hours the senior model takes the ticket.
// A fire from before heartbeats (no buildAttemptId) keeps the 90-minute rule.
const BUILD_SESSION_SILENT_MS = LEGACY_SILENT_MS;
const BUILD_SESSION_RETRIES = 1;
// "retry" | "escalate" | "ceiling" | null — the action alone, for callers and
// tests that don't need the reason.
function silentBuildSessionAction(item, now = Date.now()) {
  const next = silentBuildSession(item, now, BUILD_SESSION_RETRIES);
  return next ? next.action : null;
}
function rebuildNeverStartedNote(item) {
  const err = item.lastFire && item.lastFire.error;
  return `The automatic rebuild requested at ${new Date(timeMs(item.rebuildRequestedAt)).toISOString()} never started` +
    `${err ? ` (${err})` : ""}, after ${REBUILD_START_RETRIES} more requests. It is tried again by itself; nothing to answer.`;
}
// A build still going at the 3-hour ceiling: the senior model takes it, not a
// person (22 Dec 2026). Pure.
function ceilingBlock(text, nowIso = new Date().toISOString()) {
  return { reason: "waiting-on-input", kind: "ceiling", note: `${text}\n\nNothing to answer: the senior model decides how to finish it.`, setBy: "self-heal", setAt: nowIso };
}
// A fire the function could not make (429 or 5xx) is marked "retrying" with
// the time to try again; the sweep re-requests it once that time has passed.
function fireRetryDue(item, now = Date.now()) {
  const f = item && item.lastFire;
  return !!f && f.status === "retrying" && item.status === "backlog" && !item.patchReady && !scheduleTime.notForAutomation(item) &&
    !item.usageLimit && !item.startHold && !(item.blocked && item.blocked.reason) && timeMs(f.nextAttemptAt) <= now;
}
async function sweepRebuildRequests() {
  const marked = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "rebuildRequestedAt" }, op: "GREATER_THAN", value: { timestampValue: "2000-01-01T00:00:00Z" } } },
  });
  for (const item of marked) {
    const outcome = rebuildRequestOutcome(item);
    if (outcome === "wait") continue;
    try {
      if (outcome === "retry") {
        const project = await getProject(item.projectId).catch(() => null);
        if (!project || await waitsForTrain(item, project)) continue; // asked again once the release has merged
        const n = (Number(item.rebuildStartRetries) || 0) + 1;
        const notes = await appendNote(item, `The automatic rebuild requested at ${new Date(timeMs(item.rebuildRequestedAt)).toISOString()} never started. Requesting it again (attempt ${n} of ${REBUILD_START_RETRIES}).`, { key: notStartingNoteKey(item) });
        await patchItem(item.id, { rebuildStartRetries: n, notes, updatedAt: new Date().toISOString() });
        queueBuildRequest(project, item.id); // fresh: restarts the card's clock
        console.log(`[rebuild] ${item.id}: requested rebuild never started — asking again (${n}/${REBUILD_START_RETRIES})`);
      } else if (outcome === "note" && item.blocked && item.blocked.reason) {
        // Flagged meanwhile (a person's question, a dependency): that flag
        // decides what happens next; just drop the marker.
        await patchItem(item.id, { rebuildRequestedAt: null, rebuildStartRetries: 0 });
      } else if (outcome === "note") {
        // Never parked (21 Dec 2026): re-routed to the next best model and
        // asked for again at once, with one notice, instead of a
        // waiting-on-input flag with "nothing to answer".
        const project = await getProject(item.projectId).catch(() => null);
        if (!project || await waitsForTrain(item, project)) continue;
        const plan = buildPreflight.silenceReroute(item, { kind: "legacy", atOnce: true });
        const text = `${rebuildNeverStartedNote(item).replace(" It is tried again by itself; nothing to answer.", "")} ${plan.note}`;
        const notes = await appendNote(item, text, { key: notStartingNoteKey(item) });
        await patchItem(item.id, { ...plan.fields, rebuildStartRetries: 0, notes, updatedAt: new Date().toISOString() });
        queueBuildRequest(project, item.id); // fresh: restarts the card's clock
        console.log(`[rebuild] ${item.id}: requested rebuild never started — ${plan.action} on ${plan.model}`);
      } else {
        // Answered: the next request gets its own retries.
        await patchItem(item.id, { rebuildRequestedAt: null, ...(item.rebuildStartRetries ? { rebuildStartRetries: 0 } : {}) });
      }
    } catch (err) {
      console.error(`[rebuild] ${item.id}: ${err.message}`);
    }
  }
  const retrying = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "lastFire.status" }, op: "EQUAL", value: { stringValue: "retrying" } } },
  });
  for (const item of retrying.filter((i) => fireRetryDue(i))) {
    const project = await getProject(item.projectId).catch(() => null);
    if (!project || await waitsForTrain(item, project)) continue;
    queueBuildRequest(project, item.id, { retry: true });
    console.log(`[rebuild] ${item.id}: retrying a build session that could not be started`);
  }
}

// ── Builds held while a release was closing ───────────────────────────────
// A rebuild that came due while the project's train was locked (an approval
// closes the release) used to end "click Ready for Dev once the train has
// merged", and often nobody did: bCcJ waited 3h35m on 21 Oct 2026. Such a card
// now carries buildAfterTrain (set by selfHealPlan, releaseDependents,
// sweepUnbuiltReports or the board's Answer), and the first run after the
// train has merged starts its build. Pure, for test/self-heal.test.js:
// "build", "wait" (still locked, or waiting on an answer) or "clear" (it no
// longer needs one: it left Backlog, has a patch, or its project is gone).
// A ticket that fixes a ticket on the closing train (`trainItems`) builds now: that
// is how a correction the Deploy session files starts with no click.
// A docs drift ticket the Deploy session filed (functions/pipeline-filed.js) waits here
// too, until the release it came from (`filing`, its project) is no longer closing: merged,
// or refused and unlocked. It keeps its hold while a ticket it depends on is in Backlog
// (`depsLanded`), and loses it when another rule decides when it starts.
// So does any held ticket a person has started meanwhile: its session is at work, or it has
// its place in the queue. Asked for again, that build would read as one that never started.
function deferredBuildOutcome(item, project, trainItems = [], { filing = null, depsLanded = true, now = Date.now() } = {}) {
  // A built patch held for the next release (deployQueue.lateArrivalAction):
  // processApplyPatch lands it once the train has merged and clears the flag
  // itself, so the sweep leaves it alone rather than clearing the hold.
  if (item && item.status === "backlog" && item.patchReady && project) return "wait";
  if (!item || item.status !== "backlog" || item.patchReady || !project) return "clear";
  if (scheduleTime.notForAutomation(item)) return "clear"; // given a time: its schedule starts it, or a person does
  const filed = pipelineFiled.awaitsFirstStart(item);
  if (filed && pipelineFiled.hasOwnRule(item)) return "clear";
  if (item.blocked && item.blocked.reason) return "wait";
  if (item.queuedAfter && item.queuedAfter.requested) return "clear"; // sweepBuildQueue starts it
  // Held after its session started (its flag was cleared while the release was closing): the
  // hold stands, for when that session ends without a patch.
  if (sessionAtWork(item, now)) return timeMs(item.blockedClearedAt) > timeMs(item.lastFire.at) ? "wait" : "clear";
  if (filed && (!depsLanded || filingReleaseCloses(filing, now))) return "wait";
  return project.trainLocked && !cardState.passesTrainLock(item, project, trainItems) ? "wait" : "build";
}
// Started, not finished and not gone quiet (sweepSilentBuildSessions has those). It has finished
// when it reported, handed over its patch (one that was refused keeps its attempt's id), or the
// ticket was sent back since: a hold set after that is for the next build.
function sessionAtWork(item, now = Date.now()) {
  const fire = item.lastFire, session = item.buildSession || {};
  if (!fire || fire.status !== "started" || !fire.sessionId) return false;
  if (item.patchAttemptId && item.patchAttemptId === currentAttemptId(item)) return false;
  const since = [session.reportedAt, session.finishedAt, item.statusEnteredAt, item.lastFailureReason && item.lastFailureReason.at];
  if (since.some((at) => timeMs(at) >= timeMs(fire.at))) return false;
  const quiet = silentBuildSession(item, now, BUILD_SESSION_RETRIES);
  return !quiet || quiet.action === "ceiling"; // the ceiling: still beating after 3 hours
}
// What deferredBuildOutcome needs to know about a docs drift ticket. Throws when something
// cannot be read, so the ticket keeps its hold and is looked at again on the next run.
async function driftContext(item, project) {
  if (!pipelineFiled.awaitsFirstStart(item)) return {};
  const deps = Array.isArray(item.dependsOnItemIds) ? item.dependsOnItemIds : [];
  const statusById = {};
  for (const id of deps) statusById[id] = ((await getDependency(id)) || {}).status;
  return { filing: await filingProject(item, project), depsLanded: dependenciesLanded(deps, statusById) };
}
// Docs drift tickets nobody marked (filed before 30 Dec 2026, or by a session that forgot)
// get the mark and the hold, so the step below starts them like the others.
async function adoptDriftTickets(now = new Date()) {
  const backlog = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
  });
  for (const item of backlog) {
    const fields = pipelineFiled.adoptFields(item, now);
    if (!fields) continue;
    try {
      await patchItem(item.id, fields);
      console.log(`[deferred-build] ${item.id}: a docs drift ticket nobody has sent — it starts by itself`);
    } catch (err) {
      console.error(`[deferred-build] ${item.id}: ${err.message}`);
    }
  }
}
async function sweepDeferredBuilds() {
  try { await adoptDriftTickets(); } catch (err) { console.error(`[deferred-build] unmarked docs drift tickets not read: ${err.message}`); }
  const held = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "buildAfterTrain" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  const projects = new Map();
  for (const item of held) {
    try {
      // One that could not be read is tried again next run: only a project that is gone drops the hold.
      if (!projects.has(item.projectId)) projects.set(item.projectId, await getProjectOrNull(item.projectId));
      const project = projects.get(item.projectId);
      const filed = pipelineFiled.awaitsFirstStart(item);
      const outcome = deferredBuildOutcome(item, project, project && project.trainLocked ? await trainForFix(item, project) : [], await driftContext(item, project));
      if (outcome === "wait") continue;
      if (outcome === "build") {
        if (filed && pipelineFiled.causedByDriftOnly(await Promise.all(pipelineFiled.causeIds(item).map(getItem)))) {
          const notes = await appendNote(item, pipelineFiled.LOOP_NOTE);
          await patchItem(item.id, { buildAfterTrain: false, notes, updatedAt: new Date().toISOString() });
          console.log(`[deferred-build] ${item.id}: filed from a release of docs corrections only — left for a person`);
          continue;
        }
        const notes = await appendNote(item, project.trainLocked ? "This ticket fixes the release that is closing, so it is not held.\nNext: its build starts now, and it lands on that release." :
          filed ? pipelineFiled.STARTED_NOTE : `The release this ticket was waiting on has merged, so its build was started automatically; this card will say when it starts.`);
        // rebuildRequestedAt in the same write: if this job stops before it asks for
        // the build, sweepRebuildRequests sees the request and asks again.
        await patchItem(item.id, { buildAfterTrain: false, rebuildRequestedAt: new Date(), notes, updatedAt: new Date().toISOString() });
        queueBuildRequest(project, item.id);
        console.log(`[deferred-build] ${item.id}: ${project.trainLocked ? "fixes the closing release" : "train merged"} — build requested`);
      } else {
        await patchItem(item.id, { buildAfterTrain: false });
      }
    } catch (err) {
      console.error(`[deferred-build] ${item.id}: ${err.message}`);
    }
  }
}

// ── Builds that stopped without a patch or a flag ──────────────────────────
// See unbuiltReportAction (functions/notify-routine.js): a person's reply in a
// comment is taken as the answer and the ticket is rebuilt; otherwise the card
// is flagged waiting-on-input so it shows the question and an Answer button.
async function sweepUnbuiltReports(now = Date.now()) {
  const done = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
      { fieldFilter: { field: { fieldPath: "buildSession.status" }, op: "EQUAL", value: { stringValue: "done" } } },
    ] } },
  });
  for (const item of done) {
    const next = unbuiltReportAction(item, now);
    if (!next || scheduleTime.notForAutomation(item)) continue; // built at its time, with any reply, or started by a person
    try {
      const project = await getProject(item.projectId).catch(() => null);
      if (next.action === "rebuild" && project && !(await heldByRelease(item, project))) {
        const notes = await appendNote(item, `The last build stopped without a patch, and a reply has been left on the card since ("${next.answer.slice(0, 200)}${next.answer.length > 200 ? "…" : ""}"). Taking that reply as the answer and building the ticket again.`);
        await patchItem(item.id, { notes, updatedAt: new Date().toISOString() });
        queueBuildRequest(project, item.id);
        console.log(`[unbuilt] ${item.id}: reply found after the build stopped — rebuild requested`);
      } else if (next.action === "rebuild") {
        // A release is closing: the reply is used as soon as that train has
        // merged (sweepDeferredBuilds), not when someone remembers to click.
        const notes = await appendNote(item, `The last build stopped without a patch, and a reply has been left on the card since. This project's release is closing, so the ticket is rebuilt with that reply as soon as the train has merged.`);
        await patchItem(item.id, { buildAfterTrain: true, notes, updatedAt: new Date().toISOString() });
        console.log(`[unbuilt] ${item.id}: reply found, train locked — build deferred until it merges`);
      } else {
        const blocked = { ...next.blocked, setAt: new Date().toISOString() };
        const notes = await appendNote(item, `The build stopped without packaging a patch and without flagging the card, so nothing would have moved it on. It is built again by itself, taking the best option; nothing to answer.`);
        await patchItem(item.id, { blocked, notes, updatedAt: new Date().toISOString() });
        console.log(`[unbuilt] ${item.id}: build stopped without a patch — flagged waiting-on-input`);
      }
    } catch (err) {
      console.error(`[unbuilt] ${item.id}: ${err.message}`);
    }
  }
}

// One note per silent build attempt (Flow 6/9): the 75-minute "hasn't
// reported back" (closeNotifyRoutines) and the sweep's "never reported back.
// Starting it again" are one event, so they share this key. An attempt that
// never sent a heartbeat is one more try of the same thing (24 Dec 2026: about
// 20 notes on each of two tickets), so all of those share the ticket's one
// "not starting" note, updated in place. Pure.
function notStartingNoteKey(card) {
  const entered = timeMs(card && card.statusEnteredAt);
  return noteKeys.notStarting(Number.isFinite(entered) ? new Date(entered).toISOString() : "backlog");
}
function silentBuildNoteKey(card) {
  const fire = (card && card.lastFire) || {};
  if (fire.sessionId && currentAttemptId(card) && !heartbeatMs(card)) return notStartingNoteKey(card);
  const attempt = (card && card.buildAttemptId) || (fire.at ? String(fire.at && fire.at.seconds != null ? fire.at.seconds : fire.at) : "") || "unknown";
  return noteKeys.buildSilent(attempt);
}

// Was the build now running the senior model's? A senior try has been used
// (autoRetries) and the flag it answered was cleared since the ticket entered
// Backlog, before this build was fired. Pure.
function seniorBuildRunning(item) {
  const cleared = timeMs(item.blockedClearedAt);
  return (Number(item.autoRetries) || 0) > 0 && timeMs(item.lastFire && item.lastFire.at) >= cleared && !(timeMs(item.statusEnteredAt) > cleared);
}
// Has a new build been asked for since the silent one was fired? Then that
// request is under way (sweepRebuildRequests repeats it if it never starts);
// judging the old session again every run would change the model each time.
function alreadyAskedAgain(item) {
  return timeMs(item.rebuildRequestedAt) > timeMs(item.lastFire && item.lastFire.at);
}
async function sweepSilentBuildSessions(now = Date.now()) {
  const started = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
      { fieldFilter: { field: { fieldPath: "lastFire.status" }, op: "EQUAL", value: { stringValue: "started" } } },
    ] } },
  });
  for (const item of started) {
    if (item.startHold) continue; // its Routine does not start: one ticket at a time (planStartHolds)
    if (scheduleTime.awaitsReadyForDev(item)) continue; // auto-build off, and due since: a person starts it
    const next = silentBuildSession(item, now, BUILD_SESSION_RETRIES);
    if (!next) continue;
    // Given a time while an earlier build ran, and that build has died: closed, not started again, so
    // that its schedule does the rest. (The board's own check and blog runs keep their own retries.)
    if (scheduleTime.notForAutomation(item) && !scheduleTime.builtInRun(item)) {
      if (next.action === "ceiling") continue; // still reporting
      try {
        await patchItem(item.id, { "lastFire.status": "failed", "lastFire.error": "The build session stopped reporting.", updatedAt: new Date().toISOString() });
        console.log(`[silent-build] ${item.id}: ${next.kind} — left to its schedule`);
      } catch (err) { console.error(`[silent-build] ${item.id}: ${err.message}`); }
      continue;
    }
    try {
      const project = await getProject(item.projectId).catch(() => null);
      if (next.action === "ceiling") {
        // Still beating after 3 hours: the senior model takes it
        // (autoAnswerPlan, next run), and a patch this session hands back
        // before then still lands. A senior build that hits the ceiling keeps
        // its count, so the next one waits longer (autoAnswerPlan) instead of
        // replacing it at once, for ever.
        const senior = seniorBuildRunning(item);
        const text = silentBuildNote(item, { ...next, senior });
        const notes = await appendNote(item, text, { key: silentBuildNoteKey(item) });
        await patchItem(item.id, { blocked: ceilingBlock(text, new Date(now).toISOString()), ...(senior ? {} : { autoRetries: 0 }), notes, updatedAt: new Date().toISOString() });
        console.log(`[silent-build] ${item.id}: still reporting after the ceiling — passed to the senior model`);
        continue;
      }
      // Never parked (n32FIBVwZb5OyPXxHDdp, 21 Dec 2026): a session that sent
      // no heartbeat, or went quiet, is started again at once on the next best
      // model (Advanced ↔ Standard), with the reason on the card. A Fable
      // ticket stays queued for Fable. When every model has been tried it
      // says "Build not started" once (startNotice) and keeps trying, less often
      // each time (startRetryAt). The board cannot read why a run died, so this
      // is never called a usage limit; if one is in force, the next fire is held
      // by the gate in functions/index.js. It used to be restarted once on the same model and
      // then flagged waiting-on-input "never-ran", which is how an urgent
      // PH Website ticket sat for an hour on 20 Dec 2026.
      if (!project || await waitsForTrain(item, project)) continue;
      const retryAt = timeMs(item.startRetryAt);
      if (retryAt > now) continue; // waiting for its next try
      if (retryAt) {
        await patchItem(item.id, { startRetryAt: null, updatedAt: new Date().toISOString() });
        queueBuildRequest(project, item.id);
        console.log(`[silent-build] ${item.id}: trying again after a wait`);
        continue;
      }
      if (alreadyAskedAgain(item)) continue;
      const plan = buildPreflight.silenceReroute(item, next, now);
      // What happened (with the phase and how long), then where it goes now.
      const what = silentBuildNote(item, { ...next, action: "retry" });
      const notes = await appendNote(item, `${what} ${plan.note}`, { key: silentBuildNoteKey(item) });
      await patchItem(item.id, {
        ...plan.fields,
        buildSessionRetries: (Number(item.buildSessionRetries) || 0) + 1,
        notes, updatedAt: new Date().toISOString(),
      });
      if (!plan.retryAt) queueBuildRequest(project, item.id);
      console.log(`[silent-build] ${item.id}: ${next.kind} — ${plan.action} on ${plan.model}${plan.notice ? " (notice posted)" : ""}`);
    } catch (err) {
      console.error(`[silent-build] ${item.id}: ${err.message}`);
    }
  }
}

// ── Sessions that cannot start (GLSHHTwOUCcuz7VshLUF, 24 Dec 2026) ─────────
// Counts failed starts per ticket and per Routine and keeps one record per
// Routine in systemStatus/routineStarts, which the board and
// get_pipeline_health show as one Needs attention entry
// (functions/routine-starts.js has the rules). It reads the fires of the last 3
// hours; a fire is counted once however often it is read. It runs just before
// sweepSilentBuildSessions, at the same instant, so a silent session is counted
// before it is started again. The only writer of that document.
const ROUTINE_STARTS_DOC = "systemStatus/routineStarts";
// Deploy clicks decided earlier in this run: the retry moves the click on, so
// what it replaces is counted here or not at all.
const deployStartEvents = [];
async function sweepRoutineStarts(now = Date.now()) {
  const res = await fetch(`${FIRESTORE_BASE}/${ROUTINE_STARTS_DOC}`, { headers: await firestoreHeaders() });
  if (!res.ok && res.status !== 404) throw new Error(`GET ${ROUTINE_STARTS_DOC} failed: ${res.status}`);
  const before = routineStarts.load(res.ok ? fdoc((await res.json()).fields) : null);
  const firedSince = (collectionId, fieldPath, fields) => runQuery({
    from: [{ collectionId }], ...(fields ? { select: selectFields(fields) } : {}),
    where: { fieldFilter: { field: { fieldPath }, op: "GREATER_THAN", value: { timestampValue: new Date(now - routineStarts.LOOK_BACK_MS).toISOString() } } },
  });
  const cards = await firedSince("backlogItems", "lastFire.at", ["status", "patchReady", "blocked", "usageLimit", "lastFire", "buildAttemptId", "buildSession", "preflight", "projectId", "ownerEmail", "scheduledBuildAt",
    "startHold", "buildAfterTrain", "revertRequested", "rebuildRequestedAt", "title", "desc", "model", "modelAuto", "scheduledRun"]);
  const projects = await firedSince("projects", "deployRoutine.firedAt", ["name", "deployRoutine", "deploySilence", "deployNotifyRequestedByEmail"]);
  const events = [
    ...cards.filter((i) => !i.scheduledBuildAt).map((i) => routineStarts.buildStartEvent(i, now)),
    ...projects.map((p) => routineStarts.deployStartEvent(p, now)),
    ...deployStartEvents.splice(0),
  ];
  let records = routineStarts.applyEvents(before, events, now);
  const open = Object.values(records).filter(routineStarts.isOpen);
  let caps = {};
  const projectNames = {};
  if (open.length) {
    // A ticket built, archived or deleted since is not waiting for this Routine.
    const read = new Map(cards.map((i) => [i.id, i]));
    const gone = new Set();
    for (const id of new Set(open.filter((r) => r.kind === "build").flatMap((r) => r.fails.map((f) => f.itemId)))) {
      const card = read.get(id) || await getItem(id).catch(() => undefined); // undefined: could not be read, so kept
      if (card === null || (card && (card.status || "backlog") !== "backlog")) gone.add(id);
    }
    if (gone.size) records = routineStarts.forget(records, (id) => gone.has(id), now);
    caps = await getUsageCaps().catch(() => ({}));
    for (const r of Object.values(records)) {
      const id = String(r.account).startsWith("project:") ? r.account.slice(8) : null;
      if (id) projectNames[id] = ((await getProject(id).catch(() => null)) || {}).name || "";
    }
  }
  records = routineStarts.describe(records, { caps, projectNames, now });
  // The list under Needs attention is kept even when the held tickets cannot be read.
  const holds = await planStartHolds(records, cards, now).catch((err) => { console.error(`[start-hold] not decided this run: ${err.message}`); return null; });
  if (!routineStarts.sameRecords(records, before)) await putRoutineStarts(records, before);
  if (holds) await applyStartHolds(holds, now);
  return records;
}
async function putRoutineStarts(records, before) {
  const put = await fetch(`${FIRESTORE_BASE}/${ROUTINE_STARTS_DOC}?updateMask.fieldPaths=routines`, {
    method: "PATCH", headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: { routines: tv(routineStarts.store(records)) } }),
  });
  if (!put.ok) throw new Error(`PATCH ${ROUTINE_STARTS_DOC} failed: ${put.status} ${await put.text()}`);
  for (const [id, r] of Object.entries(records)) if (routineStarts.isOpen(r) && !routineStarts.isOpen(before[id])) console.log(`[routine-starts] ${id}: sessions are not starting (${r.tries} tries)`);
  for (const id of Object.keys(before)) if (routineStarts.isOpen(before[id]) && !routineStarts.isOpen(records[id])) console.log(`[routine-starts] ${id}: cleared`);
}

// ── Tickets held while their Routine does not start (jUQnp7cYd87YmNPZBYnM) ─
// routineStarts.holdPlan decides. A held ticket (backlogItems.startHold) is left
// alone by the sweeps that retry builds: one of them is tried every 10 minutes,
// and the first session that starts releases the rest in build order. The try is
// put on the record (probeAt) before it is asked for, so a run that stops half way
// waits its 10 minutes rather than trying twice.
async function planStartHolds(records, cards, now) {
  const held = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "startHold.since" }, op: "GREATER_THAN", value: { timestampValue: "2000-01-01T00:00:00Z" } } },
  });
  const requested = (id) => [...pendingBuildRequests.values()].some((e) => e.ids.has(id));
  const plan = routineStarts.holdPlan({ records, cards, held, now, asked: (c) => requested(c.id) || alreadyAskedAgain(c) });
  plan.fire = [];
  for (const probe of plan.probes) {
    for (const t of probe.tries) {
      const project = await getProject(t.card.projectId).catch(() => null);
      if (!project || await waitsForTrain(t.card, project)) continue;
      records[probe.id].probeAt = now;
      plan.fire.push({ ...t, project });
      break;
    }
  }
  return plan;
}
async function applyStartHolds(plan, now) {
  const stamp = new Date(now).toISOString();
  const each = async (list, act) => {
    for (const x of list) {
      const id = (x.card || x).id;
      try { await act(x, id); } catch (err) { console.error(`[start-hold] ${id}: ${err.message}`); }
    }
  };
  await each(plan.clear, (card, id) => patchItem(id, { startHold: null }));
  await each(plan.hold, async ({ card, startHold }, id) => {
    if (card.startHold) return patchItem(id, { startHold }); // only its cause changed
    const item = await getItem(id);
    if (!item) return;
    const notes = await appendNote(item, "Build sessions do not start, so this ticket is held.\nNext: it starts by itself when they do. Nothing to answer.", { key: notStartingNoteKey(item) });
    await patchItem(id, { startHold, startRetryAt: null, rebuildRequestedAt: null, rebuildStartRetries: 0, notes, updatedAt: stamp });
    console.log(`[start-hold] ${id}: held, ${startHold.routine} does not start`);
  });
  await each(plan.release, async ({ card, fallback }, id) => {
    const project = await getProject(card.projectId).catch(() => null);
    if (!project) return;
    const free = { startHold: null, startRetryAt: null, noStartRounds: 0, ...((card.startNotice || {}).kind === "no-model" ? { startNotice: null } : {}), modelFallback: fallback, updatedAt: stamp };
    if (await waitsForTrain(card, project)) { await patchItem(id, { ...free, buildAfterTrain: true }); return; }
    const notes = await appendNote(card, "Build sessions start again.\nNext: this ticket's build starts now.", { key: notStartingNoteKey(card) });
    await patchItem(id, { ...free, notes });
    queueBuildRequest(project, id);
    console.log(`[start-hold] ${id}: released`);
  });
  await each(plan.fire, async ({ card, fallback, project }, id) => {
    await patchItem(id, { modelFallback: fallback, updatedAt: stamp });
    queueBuildRequest(project, id);
    console.log(`[start-hold] ${id}: tried, to see whether sessions start again`);
  });
}

// A Fable ticket whose build found no Fable reports "fable-unavailable"
// instead of flagging the card; it is queued for Fable again a few minutes
// later, with one notice (build-preflight.js → fableWaitPlan). Cards flagged
// "model-unavailable" before 21 Dec 2026 are put back in the queue: a model
// never blocks a ticket now.
async function sweepModelWaits(now = Date.now()) {
  const errored = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
      { fieldFilter: { field: { fieldPath: "buildSession.status" }, op: "EQUAL", value: { stringValue: "error" } } },
    ] } },
  });
  for (const item of errored) {
    const plan = buildPreflight.fableWaitPlan(item, now);
    if (!plan || !plan.due || scheduleTime.notForAutomation(item)) continue; // tried again at its time, or by a person
    try {
      const project = await getProject(item.projectId).catch(() => null);
      if (!project || (project.trainLocked && !(await fixesRelease(item, project)))) continue;
      const notes = await appendNote(item, plan.note);
      await patchItem(item.id, { ...plan.fields, notes, updatedAt: new Date().toISOString() });
      queueBuildRequest(project, item.id);
      console.log(`[fable-wait] ${item.id}: no Fable last time — queued for Fable again`);
    } catch (err) {
      console.error(`[fable-wait] ${item.id}: ${err.message}`);
    }
  }
  const flagged = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
      { fieldFilter: { field: { fieldPath: "blocked.reason" }, op: "EQUAL", value: { stringValue: "model-unavailable" } } },
    ] } },
  });
  for (const item of flagged.filter((i) => !scheduleTime.waitsForPerson(i))) {
    try {
      const project = await getProject(item.projectId).catch(() => null);
      if (!project || (project.trainLocked && !(await fixesRelease(item, project)))) continue;
      const notes = await appendNote(item, "The \"model-unavailable\" flag was cleared: a model no longer holds a ticket. The advisor pre-flight picks the model for its next build, and falls back to the next best one if that does not start (video and animation work waits for Fable).");
      const scheduled = scheduleTime.notForAutomation(item);
      await patchItem(item.id, { blocked: null, notes, updatedAt: new Date().toISOString() });
      if (!scheduled) queueBuildRequest(project, item.id);
      console.log(`[model-wait] ${item.id}: model-unavailable flag cleared — ${scheduled ? "left to its schedule" : "build requested"}`);
    } catch (err) {
      console.error(`[model-wait] ${item.id}: ${err.message}`);
    }
  }
}

// ── Scheduled builds (k7mrKaRaW5T22u1jhZoG, 21 Dec 2026) ──────────────────
// A Backlog ticket with scheduledBuildAt (set on the board in Sydney time, or
// over MCP) is started at or shortly after that instant, on the same path as
// the automatic rebuilds above: queueBuildRequest → the pipeline's own build
// request, so an agent ticket fires on its owner's Routine. There is no Cloud
// Scheduler here, so "shortly after" is this job's cadence (every 2 minutes
// nominally). The schedule is cleared in the same write that queues the
// build, so an overlapping run cannot start it twice. A ticket that is
// flagged, or whose release is closing, keeps its schedule and starts when
// that clears (one keyed note); after 24 hours it is dropped with a note.
// The rules are in functions/schedule-time.js (scheduleDuePlan). A paused ticket,
// or a run of a paused series (scheduleSeries/{id}), keeps its time and waits.
// What became of the schedule is kept on the card (scheduledRun): the clock icon
// and the Scheduled panel read it after scheduledBuildAt is cleared.
// With "Auto-build when the time comes" off (autoBuild false, FpAd4zxDPrnhHclHrkre) a due
// ticket is not started: its schedule is cleared, so it is back in the Backlog column, and a
// person clicks Ready for Dev. The setting goes with the schedule it belonged to.
// What an earlier click or fire may have left on such a ticket that another sweep would start it
// from: taken off, so only a person's click starts it. Ready for Dev puts back a hold it still needs.
function waitsForPersonPatch(item) {
  return {
    ...(item.blocked && item.blocked.reason === DEPENDENCY_REASON ? { blocked: null, blockedClearedAt: new Date().toISOString() } : {}),
    ...(item.queuedAfter ? { queuedAfter: null } : {}), ...(item.buildAfterTrain ? { buildAfterTrain: false } : {}),
    ...(item.rebuildRequestedAt ? { rebuildRequestedAt: null } : {}), ...(item.usageLimit ? { usageLimit: null } : {}), ...(item.startHold ? { startHold: null } : {}),
    ...(item.lastFire && item.lastFire.status === "retrying" ? { "lastFire.status": "failed" } : {}),
  };
}
async function sweepScheduledBuilds(now = Date.now()) {
  const scheduled = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "scheduledBuildAt" }, op: "LESS_THAN_OR_EQUAL", value: { timestampValue: new Date(now).toISOString() } } },
  });
  const projects = new Map();
  const series = new Map();
  for (const item of scheduled) {
    try {
      const seriesId = item.scheduleSeriesId || (weekly.isWeekly(item) ? weekly.SERIES_ID : null);
      // A series that cannot be read throws: its run waits for the next pass rather than starting while paused.
      if (seriesId && !series.has(seriesId)) series.set(seriesId, await getDocOrNull(`scheduleSeries/${seriesId}`));
      if (!projects.has(item.projectId)) projects.set(item.projectId, await getProject(item.projectId).catch(() => null));
      const project = projects.get(item.projectId);
      const bs = item.buildSession || {};
      const building = !!(item.lastFire && item.lastFire.status === "started" && bs.status !== "done" && bs.status !== "error");
      const plan = scheduleTime.scheduleDuePlan(item, project, now, { building, series: series.get(seriesId) || null, releaseFix: !!(project && project.trainLocked) && await fixesRelease(item, project) });
      if (!plan) continue;
      if (plan.action === "wait") {
        const prev = (Array.isArray(item.notes) ? item.notes : []).find((n) => n && n.key === "schedule-wait");
        if (ticketContext.isNoteOf(prev, plan.reason)) continue;
        const notes = await appendNote(item, plan.reason, { key: "schedule-wait" });
        await patchItem(item.id, { notes, updatedAt: new Date().toISOString() });
        console.log(`[schedule] ${item.id}: due but held — ${plan.reason}`);
        continue;
      }
      const notes = await appendNote(item, plan.reason);
      // A weekly check run keeps the time it was really due: its 24 hours count from it.
      const due = weekly.isWeekly(item) || weeklyBlog.isBlog(item) ? { "weeklyCheck.dueAt": new Date(item.scheduledBuildAt) } : {};
      const run = plan.action === "fire" ? "started" : plan.action === "ready" ? "ready" : plan.missed ? "missed" : null;
      const scheduledRun = run && !weekly.isWeekly(item) && !weeklyBlog.isBlog(item) ? { scheduledRun: { state: run, at: new Date(scheduleTime.toMs(item.scheduledBuildAt)), by: item.scheduledBuildBy || null, settledAt: new Date(now), reason: run === "missed" ? plan.reason : null } } : {};
      // rebuildRequestedAt in the same write: if this job stops before it asks for
      // the build, sweepRebuildRequests sees the request and asks again.
      await patchItem(item.id, { scheduledBuildAt: null, schedulePaused: false, autoBuild: null, ...due, ...(plan.action === "fire" ? { rebuildRequestedAt: new Date() } : {}), ...(plan.action === "ready" ? waitsForPersonPatch(item) : {}), ...scheduledRun, notes, updatedAt: new Date().toISOString() });
      // A build another step of this same run asked for is not sent either.
      if (plan.action === "ready") dropBuildRequest(item.projectId, item.id);
      if (plan.action === "fire" && project) {
        queueBuildRequest(project, item.id);
        console.log(`[schedule] ${item.id}: started on schedule`);
      } else {
        console.log(`[schedule] ${item.id}: ${plan.action === "ready" ? "due, waiting for Ready for Dev" : `schedule cleared — ${plan.reason}`}`);
      }
    } catch (err) {
      console.error(`[schedule] ${item.id}: ${err.message}`);
    }
  }
}

// ── The search and AI visibility check (mtJeb2vTSrLvt3oFeniY) ──────────────
// One ticket a week, or a night (JxluuzDsK8nwNt897Cnh), that runs a check and closes itself; the rules are in
// functions/weekly-visibility.js. Every run of this job: settle what ended
// (finished, failed, stalled, dropped or archived), then make sure the next run is
// planned: a time on the series record, and a ticket from 24 hours before its start
// (s6Z6U1Z7eiLydXhyDKK0). The session never creates it, so a bad week cannot end
// the chain, and running this twice finds the ticket the first pass made.
async function getDocOrNull(docPath) {
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${docPath} failed: ${res.status} ${await res.text()}`);
  return fdoc((await res.json()).fields);
}
// Create-only: false when a document with this id already exists.
async function createItem(id, fields, collection = "backlogItems") {
  const res = await fetch(`${FIRESTORE_BASE}/${collection}?documentId=${encodeURIComponent(id)}`, {
    method: "POST", headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (res.status === 409) return false;
  if (!res.ok) throw new Error(`create ${collection}/${id} failed: ${res.status} ${await res.text()}`);
  return true;
}
// Each weeklyCheck entry on its own path, so a running session's report is never overwritten.
const weeklyPatch = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`weeklyCheck.${k}`, v]));
async function patchDocFields(docPath, fields) {
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}?${mask}&currentDocument.exists=true`, {
    method: "PATCH", headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH ${docPath} failed: ${res.status} ${await res.text()}`);
}
async function settleWeeklyRun(card, outcome, now, lastClosedAt = 0) {
  let { action, reason } = outcome;
  const stamp = new Date(now);
  let result = null;
  // Earlier fixes, before and after, and what has waited over a week. A comment never costs the week its close.
  const more = async (questions, checks, runDate) => {
    try { return answerFixes.commentLines({ ...(await loadFixesContext()), questions, checks, runDate, now, withResults: !!runDate }); } catch (err) { console.error(`[weekly-visibility] ${card.id}: fixes and waiting answers not listed: ${err.message}`); return []; }
  };
  let text = null;
  // A run that broke or stalled may have saved rows first, so those are counted too.
  if (action === "finish" || weekly.hasStarted(card)) {
    const { questions, checks } = await loadVisibility();
    // Why an engine asked by the server did not answer (functions/visibility.js → ask_visibility_engine).
    const asks = {}, runDate = weekly.runDateOf(card);
    if (runDate) for (const s of weekly.AI_ENGINES) asks[s] = await getDocOrNull(`visibilityEngineAsks/${runDate}_${s}`);
    result = weekly.runResult({ card, questions, checks, lastClosedAt, asks });
    const final = weekly.finalOutcome(outcome, result);
    action = final.action;
    const after = [
      ...(final.endedEarly ? [`Google was checked in full, so this run counts, although ${final.endedEarly.replace(/\.$/, "")}.`] : []),
      ...(await more(questions, checks, result.checkedAny ? result.runDate : null)),
    ];
    text = weekly.resultComment(result, questions, checks, action === "missed" ? reason : null, !!card.weeklyCheck.extra, after, !!card.weeklyCheck.daily);
    if (result.checkedAny) await saveGapAlerts(questions, checks, now);
    if (action === "finish" && !result.checkedAny) reason = `${result.engineAny ? "Google could not be checked" : "nothing could be checked"}. ${result.missed.length ? result.missed[0].reason : "There are no active questions."}`;
  }
  if (text == null) text = [weekly.missedText(reason, !!card.weeklyCheck.extra, !!card.weeklyCheck.daily), ...(await more([], [], null))].join("\n");
  const completed = action === "finish" && result.checkedAny;
  // Each surface with no rows, on the first run it happens in. A missed run's own reason already says it for Google.
  const needsLook = result ? result.needsLook.filter((x) => completed || !weekly.SURFACES.includes(x.surface)) : [];
  const ended = {
    state: completed ? "completed" : "missed", settledAt: stamp,
    missedReason: completed ? null : reason,
    ...(result ? { runDate: result.runDate, needsLook, result: { surfaces: result.surfaces, engines: result.engines.filter((e) => e.checked).map(({ surface, checked, of }) => ({ surface, checked, of })), missedCount: result.missed.length, notShownCount: result.notShown.length } } : {}),
  };
  const notes = await appendNote(card, text);
  await patchItem(card.id, {
    ...weeklyPatch(ended), usageLimit: null, usageRestartAt: null, startRetryAt: null, scheduledBuildAt: null, rebuildRequestedAt: null, buildAfterTrain: false, blocked: null, patchReady: false,
    ...(completed ? { status: "published-live", noDeploymentRequired: true } : { status: "archived", archivedAt: stamp }),
    notes, updatedAt: stamp.toISOString(),
  });
  card.weeklyCheck = { ...card.weeklyCheck, ...ended };
  card.status = completed ? "published-live" : "archived";
  console.log(`[weekly-visibility] ${card.id}: ${completed ? "completed" : `missed, ${reason}`}`);
  return completed;
}
async function sweepWeeklyVisibility(now = Date.now()) {
  // The series record: made once, from the older setting. A create that finds one
  // already there (another pass, or the MCP tool) reads that one.
  const seriesPath = `scheduleSeries/${weekly.SERIES_ID}`;
  let series = await getDocOrNull(seriesPath);
  if (!series) {
    await createItem(weekly.SERIES_ID, weekly.seriesFrom(await getDocOrNull(`consoleConfig/${weekly.SETTINGS_DOC}`), now), "scheduleSeries");
    series = await getDocOrNull(seriesPath);
    if (!series) throw new Error("the series record could not be read back");
  }
  const words = weekly.seriesText(series);
  if (words.name) { await patchDocFields(seriesPath, words); Object.assign(series, words); }
  const settings = weekly.settingsFrom(series);
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "weeklyCheck.kind" }, op: "EQUAL", value: { stringValue: weekly.KIND } } },
  });
  // Runs made before the series record existed join it.
  for (const c of cards.filter((x) => x.scheduleSeriesId !== weekly.SERIES_ID)) {
    await patchItem(c.id, { scheduleSeriesId: weekly.SERIES_ID });
    c.scheduleSeriesId = weekly.SERIES_ID;
  }
  const plan = weekly.sweepPlan(cards, settings, now);
  // A ticket that cannot be settled throws: nothing new is created beside it, and the next run tries again.
  let completedNow = null;
  const lastClosedAt = Math.max(0, ...cards.filter((c) => c.weeklyCheck.state === "completed").map((c) => timeMs(c.weeklyCheck.settledAt) || 0));
  for (const s of plan.settle) if (await settleWeeklyRun(s.card, s, now, lastClosedAt)) completedNow = s.card;
  // The board keeps the latest finished run only.
  if (completedNow) {
    for (const c of cards.filter((x) => x.id !== completedNow.id && x.status === "published-live")) {
      await patchItem(c.id, { status: "archived", archivedAt: new Date(now), updatedAt: new Date(now).toISOString() });
    }
  }
  for (const { card: c, reason } of plan.cancel) {
    const notes = await appendNote(c, reason);
    await patchItem(c.id, { ...weeklyPatch({ state: "cancelled", settledAt: new Date(now) }), scheduledBuildAt: null, status: "archived", archivedAt: new Date(now), notes, updatedAt: new Date(now).toISOString() });
    Object.assign(c, { status: "archived", scheduledBuildAt: null, weeklyCheck: { ...c.weeklyCheck, state: "cancelled" } });
  }
  for (const h of plan.hold) {
    await patchItem(h.card.id, { scheduledBuildAt: new Date(h.at), usageLimit: null, usageRestartAt: null, rebuildRequestedAt: null, startRetryAt: null, updatedAt: new Date(now).toISOString() });
    h.card.scheduledBuildAt = h.at;
  }
  for (const m of plan.move) {
    const notes = await appendNote(m.card, `${m.resumed ? "The visibility check was resumed after this run's time had passed" : "The visibility check's time was changed"}: this run now starts ${scheduleTime.formatSydney(m.at)}.`);
    const cadence = weekly.cadenceOf(m.at, settings);
    await patchItem(m.card.id, { ...weeklyPatch({ at: new Date(m.at), ...cadence }), title: weekly.titleFor(m.at, !!m.card.weeklyCheck.catchUp), scheduledBuildAt: new Date(m.at), notes, updatedAt: new Date(now).toISOString() });
    Object.assign(m.card, { scheduledBuildAt: m.at, weeklyCheck: { ...m.card.weeklyCheck, at: m.at, ...cadence } });
  }
  // Run now: before the next-run step, so it never stands in for the scheduled run.
  const asked = weekly.runNowPlan(cards, series, now);
  if (asked) {
    if (asked.ticket && await createItem(asked.ticket.id, asked.ticket.fields)) cards.push({ id: asked.ticket.id, ...asked.ticket.fields });
    await patchDocFields(seriesPath, { runNowHandledAt: new Date(asked.asked) });
    console.log(`[weekly-visibility] run now: ${asked.ticket ? `created ${asked.ticket.id}` : "a run is already going, nothing created"}`);
  }
  // Only 24 hours before its start (s6Z6U1Z7eiLydXhyDKK0): until then the run is a time on the series record.
  const made = plan.needsNext && weekly.nextDue(cards, settings, now, series) ? await createNextWeeklyRun(cards, settings, now, series) : null;
  await syncSeries(seriesPath, series, weekly.seriesState(cards, series, settings, now), now);
  // Its own failure never stops the weekly check: the next pass tries again.
  try { await sweepAnswerEngineFixes(cards, now); } catch (err) { console.error(`[answer-engine-fixes] sweep failed: ${err.message}`); }
  return made;
}

// ── Recurring tasks made over MCP (6BjqQaeN0XKqfcRPYq4w, 23 Dec 2026) ──────
// create_scheduled_task writes a scheduleSeries record with kind "task"; this plans each next
// run on the record and, from 24 hours before its start (s6Z6U1Z7eiLydXhyDKK0), makes its one
// upcoming ticket, whose Outcome is the task's instructions. sweepScheduledBuilds then
// starts it at its time like any scheduled ticket, and it builds, is tested and ships like any
// other. The rules are in functions/scheduled-tasks-core.js. A ticket's id is its task and its
// planned start and the write is create-only, so two passes never make the same run twice; one
// task that fails never stops the others.
async function sweepScheduledTasks(now = Date.now()) {
  const all = await runQuery({
    from: [{ collectionId: "scheduleSeries" }],
    where: { fieldFilter: { field: { fieldPath: "kind" }, op: "EQUAL", value: { stringValue: scheduledTasks.KIND } } },
  });
  for (const series of all) {
    try { await sweepScheduledTask(series, now); } catch (err) { console.error(`[scheduled-task] ${series.id}: ${err.message}`); }
  }
}
// The weekly flow review (ZLGjnoYj8TVAQkIzn6Qz) is a task like those, made once here so it is
// in the Scheduled panel from the release that ships it. A record that exists, a removed one
// too, is left as it is.
async function sweepFlowReviewSeries(now = Date.now()) {
  const path = `scheduleSeries/${flowReview.SERIES_ID}`;
  if (await getDocOrNull(path) || !(await getDocOrNull(`projects/${flowReview.PROJECT_ID}`))) return false;
  const made = await createItem(flowReview.SERIES_ID, flowReview.series(now), "scheduleSeries");
  if (made) console.log(`[flow-review] ${flowReview.NAME}: added to the schedule`);
  return made;
}
async function sweepScheduledTask(series, now) {
  const seriesPath = `scheduleSeries/${series.id}`;
  const stamp = new Date(now);
  const tickets = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "scheduleSeriesId" }, op: "EQUAL", value: { stringValue: series.id } } },
  });
  // A Finalised project takes no new work: nothing is made or moved until it is unfrozen.
  const project = await getProject(series.projectId).catch(() => null);
  if (project && project.finalised && series.enabled !== false) return;
  const plan = scheduledTasks.sweepPlan(tickets, series, now);
  for (const t of plan.cancel) {
    const notes = await appendNote(t, "Its task was removed from the schedule, so this run was archived before it started.");
    await patchItem(t.id, { scheduledBuildAt: null, status: "archived", archivedAt: stamp, notes, updatedAt: stamp.toISOString() });
    Object.assign(t, { scheduledBuildAt: null, status: "archived" });
  }
  // The task's auto-build setting changed: its upcoming ticket follows, unless a person set the ticket's own.
  if (plan.autoBuild != null) {
    const t = plan.upcoming;
    const set = { autoBuild: plan.autoBuild, autoBuildFromTask: plan.autoBuild };
    await patchItem(t.id, { ...set, updatedAt: stamp.toISOString() });
    Object.assign(t, set);
  }
  if (plan.skip) {
    const t = plan.skip;
    const at = new Date(scheduleTime.toMs(t.scheduledBuildAt));
    const notes = await appendNote(t, plan.skipReason);
    const scheduledRun = { state: "missed", at, by: t.scheduledBuildBy || null, settledAt: stamp, reason: plan.skipReason };
    await patchItem(t.id, { scheduledBuildAt: null, scheduledRun, status: "archived", archivedAt: stamp, notes, updatedAt: stamp.toISOString() });
    Object.assign(t, { scheduledBuildAt: null, scheduledRun, status: "archived" });
    console.log(`[scheduled-task] ${series.id}: ${t.id} skipped: ${plan.skipReason}`);
  }
  if (plan.move) {
    const t = plan.upcoming;
    const notes = await appendNote(t, `${plan.resumed ? "Its task was resumed after this run's time had passed" : "Its task's time was changed"}: it now starts ${scheduleTime.formatSydney(plan.move)}.`);
    await patchItem(t.id, { scheduledBuildAt: new Date(plan.move), title: scheduledTasks.titleFor(series, plan.move), notes, updatedAt: stamp.toISOString() });
    await patchDocFields(seriesPath, { plannedAt: new Date(plan.move) });
    t.scheduledBuildAt = plan.move;
  }
  // Its new start is over 24 hours away: no ticket until a day before it. Not a missed run.
  if (plan.withdraw) {
    const t = plan.withdraw.ticket;
    const notes = await appendNote(t, `Withdrawn: a scheduled run gets its ticket only 24 hours before it starts (${scheduleTime.formatSydney(plan.withdraw.at)}).`);
    await patchItem(t.id, { scheduledBuildAt: null, status: "archived", archivedAt: stamp, notes, updatedAt: stamp.toISOString() });
    Object.assign(t, { scheduledBuildAt: null, status: "archived" });
  }
  // The next run. Its id is the task and the start, so two passes make one ticket. A start
  // whose ticket exists but no longer waits (the task was removed and switched on again, or a
  // person took that ticket's schedule off) gets a second ticket for the same start.
  if (plan.create) {
    const at = plan.create;
    const next = scheduledTasks.ticketFor({ series, at, now });
    // The planned time first: if this stops here, the ticket is made by the next pass.
    await patchDocFields(seriesPath, { plannedAt: new Date(at) });
    for (let n = 1; n <= 5; n++) {
      const id = n === 1 ? next.id : `${next.id}-${n}`;
      if (await createItem(id, next.fields)) {
        tickets.push({ id, ...next.fields });
        console.log(`[scheduled-task] ${series.id}: created ${id}, starts ${scheduleTime.formatSydney(at)}`);
        break;
      }
      const there = await getItem(id);
      if (there && scheduleTime.scheduleWaiting(there)) { tickets.push(there); break; }
    }
  }
  // Run now: one extra ticket, due at once; the upcoming one keeps its time.
  if (plan.runNow) {
    if (plan.runNow.at) {
      const extra = scheduledTasks.ticketFor({ series, at: plan.runNow.at, extraFor: plan.runNow.asked, now });
      if (await createItem(extra.id, extra.fields)) tickets.push({ id: extra.id, ...extra.fields });
    }
    await patchDocFields(seriesPath, { runNowHandledAt: new Date(plan.runNow.asked) });
    console.log(`[scheduled-task] ${series.id}: run now, ${plan.runNow.at ? "one extra run created" : "a run is already going, nothing created"}`);
  }
  await syncSeries(seriesPath, series, scheduledTasks.seriesState(tickets, series, now), now);
}

// ── "Answer Engine fixes: week of <date>" (VKGPBGfTuJgegLosCpiE) ───────────
// Once a week, on its own day and time: one build ticket in PH Website, from every check since the last one
// (JxluuzDsK8nwNt897Cnh: the check may run every day, the fixes never do).
// The rules and the brief are in functions/answer-engine-fixes.js. The series record names the last
// check it took up (lastCheckItemId), so a pass that stops half way is finished by the next one and
// a check is never taken up twice; the ticket's id is its check's date and the write is create-only.
async function sweepAnswerEngineFixes(checkCards, now) {
  const seriesPath = `scheduleSeries/${answerFixes.SERIES_ID}`;
  let series = await getDocOrNull(seriesPath);
  if (!series) {
    // First pass: checks closed before this existed get no ticket.
    if (await createItem(answerFixes.SERIES_ID, answerFixes.seriesFrom(now), "scheduleSeries")) await setFirstFixTargets();
    series = await getDocOrNull(seriesPath);
    if (!series) throw new Error("the series record could not be read back");
  }
  const save = async (fields) => { await patchDocFields(seriesPath, fields); Object.assign(series, fields); };
  const words = answerFixes.recordText(series);
  if (words.name) await save(words);
  const tickets = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "scheduleSeriesId" }, op: "EQUAL", value: { stringValue: answerFixes.SERIES_ID } } },
  });
  const plan = answerFixes.sweepPlan(tickets, series, now, checkCards);
  const { weekday, time } = plan.settings, planKey = `${weekday} ${time}`;
  if (plan.cancel) {
    const notes = await appendNote(plan.upcoming, "Answer Engine fixes was switched off, so this ticket was archived before it started.");
    await patchItem(plan.upcoming.id, { scheduledBuildAt: null, status: "archived", archivedAt: new Date(now), notes, updatedAt: new Date(now).toISOString() });
    Object.assign(plan.upcoming, { scheduledBuildAt: null, status: "archived" });
  } else if (plan.move) {
    const notes = await appendNote(plan.upcoming, plan.runNow ? `Run now was clicked: this ticket now starts ${scheduleTime.formatSydney(plan.move)}.` : `${plan.resumed ? "Answer Engine fixes was resumed after this ticket's time had passed" : "The time of Answer Engine fixes was changed"}: this ticket now starts ${scheduleTime.formatSydney(plan.move)}.`);
    await patchItem(plan.upcoming.id, { scheduledBuildAt: new Date(plan.move), notes, updatedAt: new Date(now).toISOString() });
    await save({ plannedAt: new Date(plan.move), plannedFor: planKey });
    plan.upcoming.scheduledBuildAt = plan.move;
  }
  if (plan.make) {
    const { check, at, extra } = plan.make, runDate = check.weeklyCheck.runDate;
    const { questions, checks } = await loadVisibility();
    const { work, entryDocs } = await loadFixesContext();
    const next = answerFixes.ticketFor({ runDate, since: answerFixes.lastRunDateOf(tickets, series), time, at, questions, checks, entries: entryDocs.map((d) => siteQuestionsCore.normaliseEntry(d.id, d)), work, now });
    const made = next && await createItem(next.id, next.fields) ? next : null;
    if (made) tickets.push({ id: made.id, ...made.fields });
    console.log(`[answer-engine-fixes] ${check.id}: ${made ? `created ${made.id}, starts ${scheduleTime.formatSydney(made.at)}` : next ? `${next.id} already exists` : "no question needs a fix"}`);
    // Taken up. A scheduled one also uses up its week: the later of the day it was planned for and today's.
    const day = scheduleTime.sydneyDay(Math.max(now, at));
    await save({ lastCheckItemId: check.id, lastRunDate: runDate, ...(extra ? {} : { lastPlanDay: day, plannedAt: new Date(at), plannedFor: planKey }) });
  }
  if (plan.runNow) {
    if (!plan.make && !plan.upcoming) console.log("[answer-engine-fixes] run now: no check with results since the last ticket, nothing created");
    await save({ runNowHandledAt: new Date(plan.runNow) });
  }
  // The next start, on the record until its ticket is made. The start of a ticket still waiting stays there: it is how a change of time finds it.
  const after = answerFixes.sweepPlan(tickets, series, now, checkCards);
  if (after.plan && (timeMs(series.plannedAt) !== after.plan.at || series.plannedFor !== after.plan.key)) await save({ plannedAt: new Date(after.plan.at), plannedFor: after.plan.key });
  if (Boolean(series.waitsForCheck) !== after.waits) await save({ waitsForCheck: after.waits });
  await syncSeries(seriesPath, series, answerFixes.seriesState(tickets, series, now, after), now);
}
// The four fixes made before tickets had the field, once; a ticket that already has targets keeps them.
async function setFirstFixTargets() {
  for (const [id, targets] of Object.entries(answerFixes.FIRST_FIXES)) {
    try {
      const item = await getItem(id);
      if (item && !visibilityCore.targetIdsOf(item.targetQuestionIds).length) await patchItem(id, { targetQuestionIds: targets });
    } catch (err) { console.error(`[answer-engine-fixes] ${id}: target questions not set: ${err.message}`); }
  }
}
// Every visibility question and stored result, normalised; a result with when it was recorded.
async function loadVisibility() {
  const questions = (await runQuery({ from: [{ collectionId: "visibilityQuestions" }] })).map((q) => visibilityCore.normaliseQuestion(q.id, q));
  const checks = (await runQuery({ from: [{ collectionId: "visibilityChecks" }] })).map((c) => ({ ...visibilityCore.normaliseCheck(c.id, c), recordedAt: c.recordedAt }));
  return { questions, checks };
}
// One of visibility-core's WORK_QUERIES ([field, operator, value] filters) as a REST query's `where`.
const REST_OPS = { "==": "EQUAL", ">": "GREATER_THAN", "<": "LESS_THAN" };
function restWhere(filters) {
  const all = filters.map(([fieldPath, op, value]) => {
    if (op === "!=" && value === null) return { unaryFilter: { field: { fieldPath }, op: "IS_NOT_NULL" } };
    if (!REST_OPS[op]) throw new Error(`restWhere: operator ${op} is not known`);
    return { fieldFilter: { field: { fieldPath }, op: REST_OPS[op], value: tv(value) } };
  });
  return all.length === 1 ? all[0] : { compositeFilter: { op: "AND", filters: all } };
}
// The Answer Engine's entries, the search and AI work (as functions/visibility.js → loadWork, in any
// project), PH Website's tickets and the project itself.
async function loadFixesContext() {
  const entryDocs = await runQuery({ from: [{ collectionId: "siteQuestions" }] });
  const byId = new Map();
  for (const filters of visibilityCore.WORK_QUERIES) for (const i of await runQuery({ from: [{ collectionId: "backlogItems" }], where: restWhere(filters) })) byId.set(i.id, i);
  const items = [...byId.values()];
  const project = await getProject(answerFixes.PROJECT_ID).catch(() => null);
  return { entryDocs, items: items.filter((i) => i.projectId === answerFixes.PROJECT_ID), work: visibilityCore.workFromItems(items), projects: new Map(project ? [[answerFixes.PROJECT_ID, { id: answerFixes.PROJECT_ID, ...project }]] : []) };
}
// What Needs attention lists about the gaps, kept on the weekly check's record (the MCP tool
// record_visibility_check writes it too, so a check recorded by hand is there at once).
async function saveGapAlerts(questions, checks, now) {
  try { await patchDocFields(`scheduleSeries/${weekly.SERIES_ID}`, { gapAlerts: { at: new Date(now), groups: visibilityFixes.gapAlerts(questions, checks) } }); } catch (err) { console.error(`[weekly-visibility] gap alerts not saved: ${err.message}`); }
}
// Writes the automation's half of the record only when it changed, or to say a
// person's change has been taken up (syncedAt; it never touches updatedAt).
async function syncSeries(seriesPath, series, state, now) {
  const plain = (s) => JSON.stringify([s.nextItemId || null, timeMs(s.nextRunAt) || 0, (s.runs || []).map((r) => [r.itemId, r.title, r.state, timeMs(r.at) || 0, r.reason || "", r.summary || "", r.look || ""])]);
  if (plain(state) === plain(series) && timeMs(series.syncedAt) >= timeMs(series.updatedAt)) return;
  // The moment of the change this pass read, not this pass's clock: a change made since still shows as pending.
  await patchDocFields(seriesPath, { ...state, syncedAt: new Date(Math.max(timeMs(series.updatedAt) || 0, timeMs(series.syncedAt) || 0)) });
}
async function createNextWeeklyRun(cards, settings, now, series = null) {
  const count = weekly.missedInARow(cards);
  const last = cards.filter((c) => c.weeklyCheck.state === "missed" && weekly.isRegular(c)).sort((a, b) => timeMs(b.weeklyCheck.settledAt) - timeMs(a.weeklyCheck.settledAt))[0];
  const next = weekly.nextTicket(cards, settings, now, count && last ? { count, reason: last.weeklyCheck.missedReason || "no reason recorded" } : null, series);
  const made = await createItem(next.id, next.fields);
  if (made) cards.push({ id: next.id, ...next.fields });
  console.log(`[weekly-visibility] ${next.id}: ${made ? `created, starts ${scheduleTime.formatSydney(next.fields.scheduledBuildAt.getTime())}` : "already exists"}`);
  return made ? next.id : null;
}

// ── The weekly blog post (lwxXgb1dPU9d3v2Yifrj, 23 Dec 2026) ───────────────
// One PH Website ticket a week; the rules are in functions/weekly-blog.js. Every
// run of this job: read the approval of each run that waits for one, settle what
// ended, start the publish step of a run approved in time, then make sure the next
// run is planned: a time on the series record, and a ticket from 24 hours before its
// start (xiu0ADsPwCrGYTjnLMb3). A post is only ever scheduled by that publish step,
// so nothing here can put an unapproved post live.
async function kanbanTaskOrNull(key) {
  const k = String(key || "").trim().toUpperCase();
  return /^PH-\d+$/.test(k) ? getDocOrNull(`kanbanTasks/${k}`) : null;
}
async function settleBlogRun(card, action, reason, now) {
  const stamp = new Date(now);
  const completed = action === "finish";
  const state = completed ? "completed" : action === "not-approved" ? "not-approved" : "missed";
  const notes = await appendNote(card, weeklyBlog.settleComment(card, action, reason));
  await patchItem(card.id, {
    ...weeklyPatch({ state, settledAt: stamp, missedReason: completed ? null : reason }),
    usageLimit: null, usageRestartAt: null, startRetryAt: null, scheduledBuildAt: null, rebuildRequestedAt: null, buildAfterTrain: false, blocked: null, patchReady: false,
    ...(completed ? { status: "published-live", noDeploymentRequired: true } : { status: "archived", archivedAt: stamp }),
    notes, updatedAt: stamp.toISOString(),
  });
  card.weeklyCheck = { ...card.weeklyCheck, state, missedReason: completed ? null : reason, settledAt: stamp };
  card.status = completed ? "published-live" : "archived";
  console.log(`[weekly-blog] ${card.id}: ${completed ? "completed" : `${state}, ${reason}`}`);
  return completed;
}
async function sweepWeeklyBlog(now = Date.now()) {
  const seriesPath = `scheduleSeries/${weeklyBlog.SERIES_ID}`;
  let series = await getDocOrNull(seriesPath);
  if (!series) {
    await createItem(weeklyBlog.SERIES_ID, weeklyBlog.seriesFrom(now), "scheduleSeries");
    series = await getDocOrNull(seriesPath);
    if (!series) throw new Error("the series record could not be read back");
  }
  const settings = weeklyBlog.settingsFrom(series);
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "weeklyCheck.kind" }, op: "EQUAL", value: { stringValue: weeklyBlog.KIND } } },
  });
  // An approval that cannot be read throws: that run waits for the next pass, which is the safe side.
  const approvals = new Map();
  for (const c of cards.filter((x) => weeklyBlog.isOpen(x) && weeklyBlog.stateOf(x) === "awaiting-approval")) {
    approvals.set(c.id, weeklyBlog.approvalOf(c, await kanbanTaskOrNull((c.weeklyCheck.report || {}).kanbanKey), kanbanCore));
  }
  const plan = weeklyBlog.sweepPlan(cards, settings, now, approvals);
  let completedNow = null;
  for (const s of plan.settle) if (await settleBlogRun(s.card, s.action, s.reason, now)) completedNow = s.card;
  // The board keeps the latest finished run only.
  if (completedNow) {
    for (const c of cards.filter((x) => x.id !== completedNow.id && x.status === "published-live")) {
      await patchItem(c.id, { status: "archived", archivedAt: new Date(now), updatedAt: new Date(now).toISOString() });
    }
  }
  for (const { card: c } of plan.await) {
    const publishAt = new Date(weeklyBlog.publishAtOf(c));
    c.weeklyCheck = { ...c.weeklyCheck, state: "awaiting-approval", publishAt };
    const notes = await appendNote(c, weeklyBlog.awaitComment(c));
    await patchItem(c.id, { ...weeklyPatch({ state: "awaiting-approval", publishAt }), notes, updatedAt: new Date(now).toISOString() });
    console.log(`[weekly-blog] ${c.id}: draft in, waiting for approval`);
  }
  for (const { card: c } of plan.publish) {
    const project = await getProject(c.projectId).catch(() => null);
    if (!project) continue; // read again on the next pass
    const notes = await appendNote(c, weeklyBlog.approvedComment(c));
    // rebuildRequestedAt in the same write: if this job stops before it asks for
    // the session, sweepRebuildRequests sees the request and asks again.
    await patchItem(c.id, { ...weeklyPatch({ state: "approved", approvedAt: new Date(now) }), rebuildRequestedAt: new Date(now), notes, updatedAt: new Date(now).toISOString() });
    c.weeklyCheck = { ...c.weeklyCheck, state: "approved", approvedAt: new Date(now) };
    queueBuildRequest(project, c.id);
    console.log(`[weekly-blog] ${c.id}: approved, starting the publish step`);
  }
  for (const { card: c, reason } of plan.cancel) {
    const notes = await appendNote(c, reason);
    await patchItem(c.id, { ...weeklyPatch({ state: "cancelled", settledAt: new Date(now) }), scheduledBuildAt: null, status: "archived", archivedAt: new Date(now), notes, updatedAt: new Date(now).toISOString() });
    Object.assign(c, { status: "archived", scheduledBuildAt: null, weeklyCheck: { ...c.weeklyCheck, state: "cancelled" } });
  }
  // Its run is over 24 hours away: off the board until a day before it, when nextTicket brings
  // this same ticket back. Neither a run nor a missed one.
  for (const { card: c, at } of plan.withdraw) {
    const stamp = new Date(now);
    const notes = await appendNote(c, weeklyBlog.withdrawComment(at));
    await patchItem(c.id, {
      ...weeklyPatch({ state: "cancelled", settledAt: stamp, withdrawnAt: stamp }),
      usageLimit: null, usageRestartAt: null, rebuildRequestedAt: null, startRetryAt: null, scheduledBuildAt: null,
      status: "archived", archivedAt: stamp, notes, updatedAt: stamp.toISOString(),
    });
    Object.assign(c, { status: "archived", scheduledBuildAt: null, weeklyCheck: { ...c.weeklyCheck, state: "cancelled", settledAt: stamp, withdrawnAt: stamp } });
    console.log(`[weekly-blog] ${c.id}: withdrawn, its run starts ${scheduleTime.formatSydney(at)}`);
  }
  for (const h of plan.hold) {
    await patchItem(h.card.id, { scheduledBuildAt: new Date(h.at), usageLimit: null, usageRestartAt: null, rebuildRequestedAt: null, startRetryAt: null, updatedAt: new Date(now).toISOString() });
    h.card.scheduledBuildAt = h.at;
  }
  for (const m of plan.move) {
    const notes = await appendNote(m.card, `${m.resumed ? "The weekly blog post was resumed after this run's time had passed" : "The weekly blog post's time was changed"}: this run now starts ${scheduleTime.formatSydney(m.at)}.`);
    await patchItem(m.card.id, { ...weeklyPatch({ at: new Date(m.at) }), title: weeklyBlog.titleFor(m.at), scheduledBuildAt: new Date(m.at), notes, updatedAt: new Date(now).toISOString() });
    Object.assign(m.card, { scheduledBuildAt: m.at, weeklyCheck: { ...m.card.weeklyCheck, at: m.at } });
  }
  const asked = weeklyBlog.runNowPlan(cards, series, now);
  if (asked) {
    if (asked.ticket && await createItem(asked.ticket.id, asked.ticket.fields)) cards.push({ id: asked.ticket.id, ...asked.ticket.fields });
    await patchDocFields(seriesPath, { runNowHandledAt: new Date(asked.asked) });
    console.log(`[weekly-blog] run now: ${asked.ticket ? `created ${asked.ticket.id}` : "a run is already under way, nothing created"}`);
  }
  let made = null;
  if (plan.needsNext && weeklyBlog.nextDue(cards, settings, now, series)) {
    const count = weeklyBlog.missedInARow(cards);
    const last = cards.filter((c) => ["missed", "not-approved"].includes(c.weeklyCheck.state) && weeklyBlog.isRegular(c)).sort((a, b) => timeMs(b.weeklyCheck.settledAt) - timeMs(a.weeklyCheck.settledAt))[0];
    const next = weeklyBlog.nextTicket(cards, settings, now, count && last ? { count, reason: last.weeklyCheck.missedReason || "no reason recorded" } : null, series);
    let card = null;
    if (next.revive) {
      const { weeklyCheck, fields, notes: texts } = next.revive;
      card = next.revive.card;
      let notes;
      for (const text of texts) notes = await appendNote(card, text);
      await patchItem(card.id, { ...weeklyPatch(weeklyCheck), ...fields, notes, updatedAt: new Date(now).toISOString() });
      Object.assign(card, fields, { weeklyCheck: { ...card.weeklyCheck, ...weeklyCheck } });
    } else if (await createItem(next.id, next.fields)) {
      card = { id: next.id, ...next.fields };
      cards.push(card);
    }
    made = card && card.id;
    console.log(`[weekly-blog] ${next.id}: ${made ? `${next.revive ? "brought back" : "created"}, starts ${scheduleTime.formatSydney(scheduleTime.toMs(card.scheduledBuildAt))}` : "already exists"}`);
    // Made so late that its post's go-live time has passed too: missed now, or sweepScheduledBuilds,
    // next in this same job, would start a draft that nobody can approve in time.
    const late = card && weeklyBlog.runOutcome(card, now);
    if (late) await settleBlogRun(card, late.action, late.reason, now);
  }
  await syncSeries(seriesPath, series, weeklyBlog.seriesState(cards, series, settings, now), now);
  return made;
}

async function getItem(itemId) {
  const res = await fetch(`${FIRESTORE_BASE}/backlogItems/${itemId}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET backlogItems/${itemId} failed: ${res.status} ${await res.text()}`);
  return { id: itemId, ...fdoc((await res.json()).fields) };
}

// A dependency by id: a backlogItems ticket, or (a PH key) a Staff Kanban
// ticket read as buildOrder.kanbanDependency maps it — held until Completed
// (yrjTyVBTfy09asCsoxqN). null when it no longer exists.
async function getDependency(id) {
  if (!buildOrder.isKanbanKey(id)) return getItem(id);
  const key = String(id).trim().toUpperCase();
  const res = await fetch(`${FIRESTORE_BASE}/kanbanTasks/${key}`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET kanbanTasks/${key} failed: ${res.status} ${await res.text()}`);
  return buildOrder.kanbanDependency(key, fdoc((await res.json()).fields));
}

// Pure: is every dependency off the Backlog (landed, shipped, or gone)?
function dependenciesLanded(depIds, statusById) {
  return (depIds || []).every((id) => {
    const st = statusById[id];
    return st === undefined || st === null || st !== "backlog";
  });
}

// ── Dependency waits are not questions (1 Nov 2026) ───────────────────────
// A ticket that needs another ticket's code first used to be flagged
// waiting-on-input with "Waits for <raw id> ... Answer on the card", which put
// an Answer button and a "waiting on your answer" count on something nobody
// can answer. It now carries blocked.reason "waiting-on-dependency": the board
// shows "Waiting for: <ticket title>" with a link, no Answer button, and no
// notification. It clears by itself when every ticket it waits for has left
// Backlog (reached Ready for Testing or beyond), by releaseDependents() on a
// landing and by sweepDependencyWaits() on every run.
const DEPENDENCY_REASON = "waiting-on-dependency";
const ITEM_ID_RE = /\b[A-Za-z0-9]{20}\b/g;
// Pure: the dependency ids of a card that is waiting only on other tickets, or
// null when it is a real question. A real dependsOnItemIds list wins; a legacy
// note of the form "Waits for <id> ..." with no question mark and no ids list
// (the shape the old instructions asked for) is read the same way.
function dependencyIdsOf(item) {
  const b = item && item.blocked;
  if (!b || (b.reason !== "waiting-on-input" && b.reason !== DEPENDENCY_REASON)) return null;
  // Two tickets waiting for each other were put to a person; that question
  // is answered on the card, never turned back into a wait.
  if (b.setBy === buildOrder.CYCLE_SETTER) return null;
  // A flag the pipeline raised, or a question a build wrote, is not a wait even
  // when the ticket has dependencies: clearing it here lost the question.
  if (b.reason === "waiting-on-input" && (b.kind || ["self-heal", "build-report", "test-rounds"].includes(b.setBy) || personQuestion(item))) return null;
  if (Array.isArray(item.dependsOnItemIds) && item.dependsOnItemIds.length) return item.dependsOnItemIds;
  const note = typeof b.note === "string" ? b.note : "";
  if (b.reason === DEPENDENCY_REASON) return null;
  if (!/^\s*waits? (for|on)\b/i.test(note) || note.includes("?")) return null;
  const ids = [...new Set(note.match(ITEM_ID_RE) || [])].filter((x) => /\d/.test(x) && /[A-Za-z]/.test(x));
  return ids.length ? ids : null;
}
// Pure: the plain-English note, with titles in place of ids.
function dependencyNote(titles) {
  return `Waiting for: ${titles.join("; ")}. This ticket builds by itself once ${titles.length === 1 ? "it has" : "they have"} landed. Nothing to answer.`;
}
// Pure: should a card flagged as a question be converted to a dependency wait?
function dependencyMigration(item, titleById) {
  const ids = dependencyIdsOf(item);
  if (!ids || !item.blocked || item.blocked.reason === DEPENDENCY_REASON) return null;
  return {
    dependsOnItemIds: ids,
    blocked: { reason: DEPENDENCY_REASON, note: dependencyNote(ids.map((id) => titleById[id] || "another ticket")), setBy: "dependency-migration", setAt: new Date().toISOString() },
  };
}
// ── A place behind another project's ticket (2WFBsUXFivYcDuOvTRXA) ─────────
// Three writers share backlogItems.queuedAfter for a ticket the ownership check
// queued behind another project's (crossProject): the Ready for Dev click, a
// dependency release (sweepDependencyWaits, releaseDependents) and
// sweepBuildQueue. The rule all of them keep: the mark goes only when the ticket
// ahead has left Backlog and no earlier open ticket heads for the same paths, or
// when a build that was asked for and is waiting on nothing else is let go.
//
// What the next-in-line lookup reads: once per sweep, and only when a mark moves.
function queueLookup(backlog = null) {
  let loaded = null;
  return () => loaded || (loaded = (async () => ({
    backlog: backlog || await runQuery({ from: [{ collectionId: "backlogItems" }], where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } } }),
    projects: await allProjectsForOverlap(),
    files: ownership.fileIndex(((await getDocOrNull("systemStatus/ownership").catch(() => null)) || {}).files || []),
  }))());
}
// The ticket ahead (`goneId`) has left Backlog: the next earlier open ticket for
// the same paths, as intake would find it, or null.
// `carry`: the ticket ahead is still in Backlog (stuck, or the three hours are up),
// so the wait is counted from when it began, not from now.
async function nextQueuePlace(w, goneId, lookup, { carry = false, requested = !!w.queuedAfter.requested, skipStuck = true, nowMs = Date.now() } = {}) {
  const { backlog, projects, files } = await lookup();
  return ownership.placeInLine(w, backlog, { projects, files, gone: [goneId], requested, at: carry && requested ? w.queuedAfter.at : null, skipStuck, nowMs });
}
// A dependency wait has ended on ticket `w`. Does it still have a place behind
// another project's ticket?
//   → null: it had none, release it as before
//   → { queuedAfter: mark }: still queued, so no build is requested; the three
//     hours a queued ticket waits at most start now
//   → { queuedAfter: null }: the ticket ahead has gone and nothing else is ahead
async function placeAfterDependency(w, lookup) {
  const q = w.queuedAfter;
  if (!q || !q.itemId || !q.crossProject) return null;
  const pred = await getItem(q.itemId).catch(() => undefined); // unread: treated as still open
  const at = new Date();
  if (pred === undefined || !buildOrder.leftBacklog(pred)) return { queuedAfter: { ...q, requested: true, at } };
  const next = await nextQueuePlace(w, q.itemId, lookup, { requested: true });
  return { queuedAfter: next ? { ...next, requested: true, at } : null };
}
// Not "Released: " or "Queue: ": the flow page reads those as a build starting.
const stillQueuedNote = (mark) => `No longer waiting for its dependency. Queued: builds after "${mark.title || "another ticket"}"${mark.projectName ? ` (${mark.projectName})` : ""}.\nNext: it builds by itself when that ticket has landed.`;

// A ticket with a scheduled time is not started by what it waited for: the hold goes (left on, it
// would keep the build from starting at that time) and its schedule does the rest. Its
// dependsOnItemIds and its place in the queue stay. With auto-build off nothing is said: the one
// comment comes at its time. False when it has no scheduled time and
// does not wait for a person's Ready for Dev (a click that was held is no longer waiting for one). A question is never taken off
// here: only a wait for another ticket (dependencyIdsOf).
async function releaseToSchedule(w) {
  if (!scheduleTime.notForAutomation(w)) return false;
  const stamp = new Date().toISOString();
  const notes = !scheduleTime.waitsForPerson(w) ? await appendNote(w, "No longer waiting for another ticket.\nNext: it starts at its scheduled time.", { key: "schedule-wait" }) : null;
  await patchItem(w.id, { blocked: null, blockedClearedAt: stamp, ...(notes ? { notes } : {}), updatedAt: stamp });
  console.log(`[dependency] ${w.id}: released, left to its schedule`);
  return true;
}

// Every run: release a waiter whose dependencies have all left Backlog (or
// will never land: deleted, archived), say so when one waits behind a ticket
// that is itself blocked on a person ("Waiting for X, which is blocked: …"),
// and put a loop a build session created (A waits for B waits for A) to a
// person on both cards — see buildOrder.dependencyWaitPlan.
async function sweepDependencyWaits() {
  const backlog = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
  });
  const backlogById = new Map(backlog.map((b) => [b.id, b]));
  const docCache = {};
  const look = async (id) => {
    if (!(id in docCache)) {
      if (backlogById.has(id)) docCache[id] = backlogById.get(id);
      else {
        const d = await getDependency(id).catch(() => undefined);
        // A read that failed is treated as still in Backlog: never release on an error.
        docCache[id] = d === undefined ? { id, status: "backlog", title: "another ticket" } : d;
      }
    }
    return docCache[id];
  };
  const depsOf = (id) => {
    const b = backlogById.get(id);
    return b && b.blocked && b.blocked.reason === DEPENDENCY_REASON && Array.isArray(b.dependsOnItemIds) ? b.dependsOnItemIds : [];
  };
  const titleOf = (id) => ((docCache[id] || backlogById.get(id) || {}).title) || "another ticket";
  const lookup = queueLookup(backlog);
  const cycled = new Set();
  for (const w of backlog) {
    const ids = dependencyIdsOf(w);
    if (!ids || cycled.has(w.id)) continue;
    try {
      const depsById = {};
      for (const id of ids) depsById[id] = await look(id);
      const statusById = Object.fromEntries(Object.entries(depsById).map(([id, d]) => [id, d ? d.status : null]));
      const stamp = new Date().toISOString();
      // With auto-build off, a flag that is not a hold for another ticket is a person's: never read as a wait.
      if (w.blocked.reason !== DEPENDENCY_REASON && scheduleTime.waitsForPerson(w)) continue;
      if (w.blocked.reason !== DEPENDENCY_REASON && !dependenciesLanded(ids, statusById)) {
        const m = dependencyMigration(w, Object.fromEntries(ids.map((id) => [id, titleOf(id)])));
        await patchItem(w.id, { ...m, updatedAt: stamp });
        console.log(`[dependency] ${w.id}: converted from a question to a dependency wait`);
        continue;
      }
      const plan = buildOrder.dependencyWaitPlan({ ...w, dependsOnItemIds: ids }, depsById, depsOf);
      if (plan.action === "wait") continue;
      if (plan.action === "cycle") {
        const loopIds = [...new Set(plan.path)];
        for (const id of loopIds) {
          const card = backlogById.get(id);
          if (!card || cycled.has(id)) continue;
          cycled.add(id);
          const block = buildOrder.cycleBlock(plan.path, titleOf, stamp);
          const notes = await appendNote(card, `Not built: ${block.note}`);
          await patchItem(id, { blocked: block, notes, updatedAt: stamp });
        }
        console.log(`[dependency] loop flagged for a person: ${plan.path.join(" -> ")}`);
        continue;
      }
      if (plan.action === "stuck") {
        await patchItem(w.id, { blocked: { ...w.blocked, note: plan.note, stuckOn: plan.stuckOn, setAt: w.blocked.setAt || stamp }, updatedAt: stamp });
        console.log(`[dependency] ${w.id}: waits behind blocked ${plan.stuckOn.itemId}`);
        continue;
      }
      if (plan.action === "unstuck") {
        const waitIds = ids.filter((id) => depsById[id] && (depsById[id].status || "backlog") === "backlog");
        await patchItem(w.id, { blocked: { ...buildOrder.heldBlock(waitIds.map((id) => ({ title: titleOf(id) })), stamp), setBy: w.blocked.setBy || "dependency" }, updatedAt: stamp });
        continue;
      }
      // release
      const project = await getProject(w.projectId).catch(() => null);
      if (!project || await releaseToSchedule(w)) continue;
      // Also queued behind another project's ticket: the block goes, the place
      // stays, and sweepBuildQueue starts the build when that ticket settles.
      const place = await placeAfterDependency(w, lookup);
      if (place && place.queuedAfter) {
        const notes = await appendNote(w, stillQueuedNote(place.queuedAfter), { key: "build-queue" });
        await patchItem(w.id, { blocked: null, blockedClearedAt: stamp, queuedAfter: place.queuedAfter, notes, updatedAt: stamp });
        console.log(`[dependency] ${w.id}: released by sweep, still queued behind ${place.queuedAfter.itemId}`);
        continue;
      }
      const held = await heldByRelease(w, project);
      const notes = await appendNote(w, plan.note || `Released: everything this ticket was waiting for has landed (${ids.map(titleOf).join("; ")}), so it is no longer blocked.`);
      await patchItem(w.id, { blocked: null, blockedClearedAt: stamp, notes, updatedAt: stamp, ...(place ? { queuedAfter: null } : {}), ...(held ? { buildAfterTrain: true } : w.buildAfterTrain ? { buildAfterTrain: false } : {}) });
      if (!held) queueBuildRequest(project, w.id);
      console.log(`[dependency] ${w.id}: released by sweep`);
    } catch (err) {
      console.log(`[dependency] ${w.id}: ${err.message}`);
    }
  }
}

// ── Contract-change review (ZmEWDC40NYOiojehfPjk, 16 Nov 2026) ─────────────
// A ticket that lands a change to an interface contract (shared/
// interface-contract.md, shared/board-interfaces.json or a file that manifest
// lists) flags every open ticket that builds after it — dependsOnItemIds
// names it — "Needs review: upstream contract changed", with what changed.
// The upstream ticket's session never edits a dependent: the dependent's own
// next build fire carries the change (contractReviewBlock in
// functions/index.js) and its own landing clears the flag.
//
// Git only: what `sha` (one train commit) changed in a contract, against its
// first parent. null when it changed none. The manifest is read on both sides,
// so a file dropped from it in this very commit still counts.
function contractChangeOf(sha, opts = {}) {
  const show = (ref) => { try { return gitText(["show", ref], opts); } catch { return null; } };
  const paths = [...new Set([
    ...contractReview.contractPathsFrom(show(`${sha}:${contractReview.CONTRACT_MANIFEST_PATH}`)),
    ...contractReview.contractPathsFrom(show(`${sha}^:${contractReview.CONTRACT_MANIFEST_PATH}`)),
  ])];
  let changed;
  try { changed = gitText(["diff", "--name-only", "--no-renames", `${sha}^`, sha, "--", ...paths], opts).split("\n").filter(Boolean); }
  catch { return null; }
  const files = contractReview.contractFilesIn(changed, paths).map((p) => {
    let added = 0, removed = 0;
    try {
      const [a, r] = gitText(["diff", "--numstat", "--no-renames", `${sha}^`, sha, "--", p], opts).trim().split("\t");
      added = Number(a) || 0; removed = Number(r) || 0;
    } catch { /* counts stay 0 */ }
    let sections = [];
    if (/\.md$/i.test(p)) {
      try {
        const hunks = contractReview.parseHunks(gitText(["diff", "-U0", "--no-renames", `${sha}^`, sha, "--", p], opts));
        sections = contractReview.sectionsTouched(show(`${sha}:${p}`) || "", hunks);
      } catch { /* no sections */ }
    }
    return { path: p, added, removed, sections };
  });
  if (!files.length) return null;
  return { files, summary: contractReview.summariseContractChange(files) };
}

// Flags the open dependents of `item` (just landed as `sha`) with `change`
// (contractChangeOf), notes each, and notes the upstream card with the list.
// Never edits anything else on a dependent. Returns the flagged tickets.
async function flagContractDependents(item, sha, change) {
  if (!change || !Array.isArray(change.files) || !change.files.length) return [];
  const candidates = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "dependsOnItemIds" }, op: "ARRAY_CONTAINS", value: { stringValue: item.id } } },
  });
  const flagged = [];
  for (const w of contractReview.dependentsToFlag(candidates, item.id)) {
    try {
      const record = contractReview.contractReviewRecord({ upstream: { id: item.id, title: item.title }, commit: sha, files: change.files, summary: change.summary });
      const notes = await appendNote(w, contractReview.dependentNote(record));
      await patchItem(w.id, { contractReview: record, notes, updatedAt: new Date().toISOString() });
      flagged.push(w);
      console.log(`[contract-review] ${w.id}: flagged — upstream ${item.id} changed ${change.files.map((f) => f.path).join(", ")}`);
    } catch (err) {
      console.log(`[contract-review] couldn't flag ${w.id}: ${err.message}`);
    }
  }
  if (flagged.length) {
    const notes = await appendNote(item, contractReview.upstreamNote(flagged, change.summary));
    await patchItem(item.id, { notes, updatedAt: new Date().toISOString() });
  }
  return flagged;
}

async function releaseDependents(landed) {
  const projects = new Map();
  const projectFor = async (id) => {
    if (!projects.has(id)) projects.set(id, await getProject(id).catch(() => null));
    return projects.get(id);
  };
  const lookup = queueLookup();
  for (const [projectId, { ids, project }] of landed) {
    projects.set(projectId, project);
    for (const landedId of ids) {
      let waiting = [];
      try {
        waiting = await runQuery({
          from: [{ collectionId: "backlogItems" }],
          where: { fieldFilter: { field: { fieldPath: "dependsOnItemIds" }, op: "ARRAY_CONTAINS", value: { stringValue: landedId } } },
        });
      } catch (err) {
        console.log(`[parallel] couldn't look up tickets waiting on ${landedId}: ${err.message}`);
        continue;
      }
      // Only a ticket held for its dependencies is released here; one with an
      // unrelated flag (a question) keeps it.
      for (const w of waiting.filter((x) => x.status === "backlog" && (!x.blocked || !x.blocked.reason || x.blocked.reason === DEPENDENCY_REASON))) {
        const deps = Array.isArray(w.dependsOnItemIds) ? w.dependsOnItemIds : [];
        const statusById = {};
        const titles = [];
        for (const d of deps) {
          if (d === landedId) { statusById[d] = "ready-for-testing"; }
          const dep = await getDependency(d).catch(() => undefined);
          if (d !== landedId) statusById[d] = dep === undefined ? "backlog" : dep && dep.status;
          titles.push((dep && dep.title) || d);
        }
        if (!dependenciesLanded(deps, statusById)) continue;
        // A cross-project dependency: the waiter builds on its own project's train.
        const wProject = w.projectId && w.projectId !== projectId ? await projectFor(w.projectId) : project;
        if (!wProject) continue;
        const wasBlocked = !!(w.blocked && w.blocked.reason);
        if (!wasBlocked) continue; // never held (it fired after its dependency landed): nothing to release
        if (await releaseToSchedule(w)) continue;
        // Also queued behind another project's ticket: as in sweepDependencyWaits.
        const place = await placeAfterDependency(w, lookup);
        if (place && place.queuedAfter) {
          const stamp = new Date().toISOString();
          const queuedNotes = await appendNote(w, stillQueuedNote(place.queuedAfter), { key: "build-queue" });
          await patchItem(w.id, { blocked: null, blockedClearedAt: stamp, queuedAfter: place.queuedAfter, notes: queuedNotes, updatedAt: stamp });
          console.log(`[parallel] ${w.id}: released (waited on ${deps.join(", ")}), still queued behind ${place.queuedAfter.itemId}`);
          continue;
        }
        const locked = await heldByRelease(w, wProject);
        const notes = await appendNote(w,
          `Released: ${titles.join("; ")} ${deps.length === 1 ? "has" : "have"} reached Ready for Testing, so this ticket is no longer blocked. ` +
          (locked
            ? `This project's train is closing (an approval locked it), so the build starts by itself as soon as that train has merged.`
            : `A build was requested for it automatically; this card will say when it starts.`));
        await patchItem(w.id, { blocked: null, blockedClearedAt: new Date().toISOString(), notes, updatedAt: new Date().toISOString(), ...(place ? { queuedAfter: null } : {}), ...(locked ? { buildAfterTrain: true } : w.buildAfterTrain ? { buildAfterTrain: false } : {}) });
        if (!locked) queueBuildRequest(wProject, w.id);
        console.log(`[parallel] ${w.id}: released (waited on ${deps.join(", ")})${locked ? " — train locked, not rebuilt" : ""}`);
      }
    }
  }
}

// Same-area tickets build a few at a time (ZE8h8cfaezOb0eTsRjSH; three since
// 16 Nov 2026, build-order.js LANE_WIDTH): a Ready for
// Dev click queues a ticket past that behind a lane-mate
// (backlogItems.queuedAfter, written by functions/index.js). Every run, a
// queued ticket whose lane-mate has landed, failed, been blocked, archived or
// deleted is let go and its build requested, so it builds on the train tip
// after the previous one. Not a blocked flag: nothing to answer. A fix for the
// closing release is also let go when the ticket ahead is built and held for the
// next release: that patch waits for this release, and this release for the fix.
async function sweepBuildQueue(nowMs = Date.now()) {
  const backlog = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "backlog" } } },
  });
  const byId = new Map(backlog.map((b) => [b.id, b]));
  const lookup = queueLookup(backlog);
  for (const w of backlog.filter((x) => x.queuedAfter && x.queuedAfter.itemId)) {
    try {
      const predId = w.queuedAfter.itemId;
      const pred = byId.has(predId) ? byId.get(predId) : await getItem(predId).catch(() => undefined);
      if (pred === undefined) continue; // couldn't read it: try next run
      const project = await getProject(w.projectId).catch(() => null);
      const releaseFix = !!project && await fixesRelease(w, project);
      const plan = buildOrder.queueReleasePlan(w, pred, nowMs, { releaseFix });
      if (!plan.release) continue;
      const stamp = new Date().toISOString();
      const cross = !!w.queuedAfter.crossProject;
      const gone = buildOrder.leftBacklog(pred);
      const held = !!(w.blocked && w.blocked.reason);
      const scheduled = scheduleTime.notForAutomation(w);
      // Held on a dependency as well: its place stays while the ticket ahead is
      // still in Backlog, however slow or stuck. Nothing waits on the queue yet;
      // the three hours start when the dependency lands.
      const heldOnDependency = cross && held && w.blocked.reason === DEPENDENCY_REASON;
      if (heldOnDependency && !gone) continue;
      // Three in a line: whenever the ticket ahead no longer holds it (it left
      // Backlog, or is stuck there), the place moves to the next earlier open
      // ticket for the same paths that does, if there is one. A same-area mark gets
      // the same walk: the click may have written it over a place behind another
      // project's ticket that was stuck then and is moving now. Not a fix for the
      // closing release, which waits for nothing else.
      const next = cross ? await nextQueuePlace(w, predId, lookup, { carry: !gone, nowMs, skipStuck: !heldOnDependency })
        : releaseFix ? null : await nextQueuePlace(w, predId, lookup, { carry: !gone, nowMs, requested: true });
      if (next) {
        const notes = held || scheduled || !next.requested ? null : await appendNote(w, `Still queued: ${gone ? plan.why : `"${(pred && pred.title) || "the ticket ahead"}" is not moving`}, and "${next.title}"${next.projectName ? ` (${next.projectName})` : ""} is ahead for the same files.\nNext: it builds by itself when that ticket has landed.`, { key: "build-queue" });
        await patchItem(w.id, { queuedAfter: next, updatedAt: stamp, ...(notes ? { notes } : {}) });
        console.log(`[build-queue] ${w.id}: now behind ${next.itemId} (${plan.why})`);
        continue;
      }
      if (held || scheduled || (cross && !w.queuedAfter.requested)) {
        // Held for something else meanwhile, given a time of its own (its schedule
        // starts it), or marked at intake and never sent to build: just drop the queue marker.
        await patchItem(w.id, { queuedAfter: null, updatedAt: stamp });
        continue;
      }
      if (!project) continue;
      const locked = !!project.trainLocked && !releaseFix;
      // One note for the queue, replaced each time (key): a ticket let go and
      // queued again used to add the same line every run.
      const notes = await appendNote(w, releaseFix && project.trainLocked
        ? `Queue: ${plan.why}.\nNext: it builds now and lands on this release.`
        : `Queue: ${plan.why}, so this ticket ${locked ? "builds as soon as this project's closing train has merged" : "builds now, on the train as it is after that"}.`, { key: "build-queue" });
      await patchItem(w.id, { queuedAfter: null, notes, updatedAt: stamp, ...(locked ? { buildAfterTrain: true } : {}) });
      if (!locked) queueBuildRequest(project, w.id);
      console.log(`[build-queue] ${w.id}: released (${plan.why})`);
    } catch (err) {
      console.log(`[build-queue] ${w.id}: ${err.message}`);
    }
  }
}

// Every card on a project's train right now: it has a commit on the
// integration branch and hasn't shipped yet. This is the set §2.4's Deploy
// gate reasons about on the board, and the set one merge carries — merging
// the branch ships all of them, which is exactly why the board hides Deploy
// to Main until every one of them is approved.
const ON_TRAIN_STATUSES = new Set(["ready-for-testing", "ready-to-publish"]);
function onTrainItems(items) {
  return items.filter((i) => i.deployCommit && ON_TRAIN_STATUSES.has(i.status));
}

// ── Cards carried by a sibling's commit ────────────────────────────────────
// A shared-file batch delivers two tickets' content in one commit: the first
// item's full-file patchFiles carry both changes, so the second item's
// patchFiles then produce no diff against the train. That second card has no
// commit of its own — but its fix IS on the branch, inside the first item's
// commit, and it must go live when, and only when, that train merges.
//
// Until 25 Sep 2026 the no-diff path stamped such a card noDeploymentRequired
// instead. That flag means "nothing ever touches GitHub" and hands the card
// the board's one-click "Confirm tested — mark Merged to Main", so two cards
// on Backlog Tracker & FAQs (OhKUnoGbpUAeJiXiLIvc, yUISCow4tCg9uxnMJFOy) read
// "Deployed / Main Branch (Live)" while their code sat unmerged on
// deploy/backlog-tracker-faqs inside 419bb79 (ORUeAQ4b3vmv2EhEni5O's commit),
// which only reached main later as PR #211. The Deploy run flagged both.
//
// So a carried card is stamped with the commit that carried it instead:
//   deployCommit    = that commit — so every membership check (the board's
//                     Deploy gate, train-lock.js, onTrainItems, finishTrain,
//                     the Deploy Routine's ancestor check) counts it as on
//                     the train with no special case, and it ships with it;
//   carriedByCommit = the same sha, the explicit marker; and
//   carriedByItem   = the sibling's id from that commit's `Backlog item:`
//                     trailer (null for a commit with no trailer).
// It is NOT added to deployCommits: that array is "commits this card put on
// the branch" — what processRevertFromTrain takes off — and the carrying
// commit is the sibling's own work, never this card's to revert.

// The id on a train commit's `Backlog item: <id>` trailer, or null.
function backlogItemIdFromMessage(message) {
  const m = String(message || "").match(/^Backlog item:\s*([A-Za-z0-9_-]+)\s*$/m);
  return m ? m[1] : null;
}

// The commit on the train (origin/main..origin/<deployBranch>) that delivered
// this item's content — the newest commit touching any of `paths` that is
// neither a revert nor itself reverted — as { sha, itemId }. null when the
// branch does not differ from main in those paths at all (the content is
// already live, and anything that once touched them there has been reverted).
// Plain git over the refs checkoutTrain() has already fetched.
function carryingCommitOnTrain(deployBranch, paths) {
  const wanted = (paths || []).filter((p) => typeof p === "string" && p);
  if (!wanted.length) return null;
  const range = `origin/main..origin/${deployBranch}`;
  // `git diff --quiet` exits 1 when there IS a difference, which run() turns
  // into a throw — so a throw here means "the train changes these paths".
  let differs = false;
  try { run("git", ["diff", "--quiet", "origin/main", `origin/${deployBranch}`, "--", ...wanted]); }
  catch { differs = true; }
  if (!differs) return null;

  let out = "";
  try { out = run("git", ["log", "--format=%H%x1f%B%x1e", range, "--", ...wanted]); } catch { return null; }
  const commits = [];
  const revertedShas = new Set();
  for (const record of String(out).split("\x1e")) {
    const [sha, body] = record.replace(/^\s+/, "").split("\x1f");
    if (!sha) continue;
    const text = String(body || "");
    const undoes = [...text.matchAll(/This reverts commit ([0-9a-f]{7,40})/g)].map((m) => m[1]);
    undoes.forEach((s) => revertedShas.add(s));
    commits.push({ sha, body: text, isRevert: undoes.length > 0 });
  }
  if (!commits.length) return null;
  const surviving = commits.find((c) => !c.isRevert && ![...revertedShas].some((r) => c.sha.startsWith(r)));
  const chosen = surviving || commits[0];
  return { sha: chosen.sha, itemId: backlogItemIdFromMessage(chosen.body) };
}

// Pure: what a no-diff patch means for the card, and exactly what to write on
// it. `carrying` is carryingCommitOnTrain()'s answer. Three outcomes:
//   already-on-train — the item has commits there (a re-patch matched what it
//                      had already put on the branch), or the carrying commit
//                      carries THIS item's own trailer: a commit someone pushed
//                      by hand and never stamped on the card (CLAUDE.md →
//                      "Putting a commit on a deployment train by hand"), so
//                      adopt it. Back to testing on those commits either way.
//   carried          — a sibling's commit delivered the content: ride on it.
//   already-on-main  — nothing on the train changes these paths, so the
//                      content is live already: genuinely nothing to deploy,
//                      and the one case noDeploymentRequired is honest for.
function noDiffPatchFields(item, carrying, { deployBranch, testVersion, previewUrl, mainPreviewUrl, previewFields, mainPreviewFields } = {}) {
  const base = {
    status: "ready-for-testing",
    patchReady: false,
    patchAttempts: 0,
    patchAttemptId: null,
    ...(testVersion ? { testVersion } : {}),
  };
  const own = Array.isArray(item.deployCommits) ? item.deployCommits.filter(Boolean) : [];
  if (own.length) {
    // A re-patch identical to what the card already has on the branch answers
    // Failed testing as fully as a new commit does: the revert request from
    // that round is spent, and so is its rebuild. Left set, the card sat in
    // Ready for Testing that approve_for_deployment refused ("marked for
    // revert") while the automation retried a revert that conflicted forever
    // (30 Oct 2026, Staff Kanban nscnHeKRqi8TG5AA0gah, ticket xzFgioRYWpdeDfUzzCmp).
    return {
      kind: "already-on-train", commits: own, adopted: false,
      fields: { ...base, revertRequested: false, revertBlockedBy: [], rebuildAfterRevert: false },
    };
  }
  if (carrying && carrying.sha && carrying.itemId && carrying.itemId === item.id) {
    return {
      kind: "already-on-train", commits: [carrying.sha], adopted: true,
      fields: {
        ...base, deployBranch,
        deployCommit: carrying.sha, deployCommits: [carrying.sha],
        carriedByCommit: null, carriedByItem: null,
        revertRequested: false, revertBlockedBy: [], rebuildAfterRevert: false,
        ...(previewUrl ? { previewUrl, ...(previewFields || {}) } : {}),
      },
    };
  }
  if (carrying && carrying.sha) {
    return {
      kind: "carried", sha: carrying.sha, carriedByItem: carrying.itemId || null,
      fields: {
        ...base, deployBranch,
        deployCommit: carrying.sha,
        carriedByCommit: carrying.sha,
        carriedByItem: carrying.itemId || null,
        // A re-patch answers whatever Failed testing said, same as the
        // real-commit path below.
        revertRequested: false,
        revertBlockedBy: [],
        ...(previewUrl ? { previewUrl, ...(previewFields || {}) } : {}),
      },
    };
  }
  return {
    kind: "already-on-main",
    fields: { ...base, noDeploymentRequired: true, deployBranch, ...(mainPreviewUrl ? { previewUrl: mainPreviewUrl, ...(mainPreviewFields || {}) } : {}) },
  };
}

// The cards riding on any of `shas` and still on the train — the ones a
// revert of those commits takes the content away from.
function carriedCardsOn(items, shas) {
  const set = new Set((shas || []).filter(Boolean));
  if (!set.size) return [];
  return (items || []).filter((i) => i && i.carriedByCommit && set.has(i.carriedByCommit) && ON_TRAIN_STATUSES.has(i.status));
}

// True for a test link this pipeline generated itself — a githack page or a
// GitHub tree link for this repo — as opposed to a person's own "Set test
// link" choice, which is always kept. Used by the no-diff path to decide
// whether to regenerate a carried card's link pinned to its carrying commit.
function isPipelinePreviewUrl(url) {
  const s = String(url || "");
  return s.startsWith(`https://rawcdn.githack.com/${REPO}/`) || s.startsWith(`https://github.com/${REPO}/tree/`);
}

function remoteBranchExists(branch) {
  try {
    return !!run("git", ["ls-remote", "--heads", "origin", branch]);
  } catch (err) {
    console.log(`[train] couldn't ls-remote ${branch} (${err.message}) — assuming it doesn't exist yet`);
    return false;
  }
}

// Resolves (and, first time, creates and records) the project's integration
// branch. Stored on the project doc so the board, the Routine and this
// script all name the same branch without re-deriving a slug each time —
// a later project rename must NOT silently move the train.
async function ensureDeployBranch(project) {
  const branch = project.deployBranch || deployBranchForName(project.name);
  if (!remoteBranchExists(branch)) {
    console.log(`[train] creating integration branch ${branch} from main`);
    run("git", ["fetch", "origin", "main", "--quiet"]);
    // An earlier item in this same run may have left files on disk; they
    // must not ride along into a brand-new branch.
    try { run("git", ["reset", "--hard", "--quiet"]); } catch { /* nothing staged */ }
    try { run("git", ["clean", "-fdq"]); } catch { /* nothing to clean */ }
    run("git", ["checkout", "-B", branch, "origin/main", "--quiet"]);
    run("git", ["push", "-u", "origin", branch, "--quiet"]);
  }
  if (project.deployBranch !== branch) {
    await patchProject(project.id, { deployBranch: branch, updatedAt: new Date().toISOString() });
  }
  return branch;
}

// A clean checkout of the integration branch exactly as it is on origin.
// Deliberately destructive about the working tree: every caller is about to
// write full-file patchFiles over it, and a leftover file from an earlier
// item in the same run must never ride along into this item's commit.
function checkoutTrain(branch) {
  run("git", ["fetch", "origin", "main", branch, "--quiet"]);
  try { run("git", ["reset", "--hard", "--quiet"]); } catch { /* nothing staged */ }
  try { run("git", ["clean", "-fdq"]); } catch { /* nothing to clean */ }
  run("git", ["checkout", "-B", branch, `origin/${branch}`, "--quiet"]);
}

// ── Keep the train on top of main before a ticket lands ───────────────────
// A ticket is committed onto the branch exactly as it is on origin. When
// main has moved since the branch was last reset — a hotfix merged straight
// to main, another project's train, PRs #271/#272 — and this train has no
// ticket of its own yet, building on the old base is how the 30 Sep 2026
// conflict happened: the Routine (rightly) wrote backlog-tracker/MCP.md
// against main, this script committed that whole file onto a branch four
// commits behind it, and at Deploy time `git merge origin/main` found both
// sides changing the same hunks and stopped the train with "conflict"
// (ticket Hdt4M6dEGe7uN8dmS8mT). So, before any patch is applied:
//   - a train with nothing of its own is fast-forwarded to main — there is
//     nothing to lose and no merge to get wrong;
//   - a train carrying tickets gets main merged in first, with the same
//     derived-file resolvers the Deploy step uses — a real conflict is then
//     surfaced NOW, on this card and on the project, instead of after
//     everyone has approved.
// Idempotent: a train already on top of main is left exactly as it is.
// `baseTip` is the branch tip BEFORE the sync — what the Routine most
// likely read its files from; rebasePatchFilesOnto needs it.
function syncTrainWithMain(deployBranch) {
  checkoutTrain(deployBranch);
  const baseTip = run("git", ["rev-parse", `origin/${deployBranch}`]);
  const behind = Number(run("git", ["rev-list", "--count", `origin/${deployBranch}..origin/main`])) || 0;
  if (!behind) return { kind: "current", behind: 0, baseTip };
  const ahead = Number(run("git", ["rev-list", "--count", `origin/main..origin/${deployBranch}`])) || 0;
  if (!ahead) {
    run("git", ["reset", "--hard", "origin/main", "--quiet"]);
    pushTrain(deployBranch);
    return { kind: "fast-forwarded", behind, baseTip };
  }
  try {
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "merge", "origin/main", "--no-edit", "--quiet"]);
  } catch (err) {
    const conflicted = conflictedPaths();
    const resolution = tryAutoResolveTrainMergeConflict(conflicted);
    if (!resolution.resolved) {
      try { run("git", ["merge", "--abort"]); } catch { /* nothing in progress */ }
      discardWorkingTree();
      return { kind: "conflict", behind, baseTip, paths: conflicted, detail: resolution.detail, error: scrubSecrets(err.message) };
    }
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "commit", "--no-edit", "--quiet"]);
  }
  pushTrain(deployBranch);
  return { kind: "merged", behind, baseTip };
}

// A Routine hands back whole files. If the branch moved under them (see
// syncTrainWithMain), writing those files as given would silently put back
// whatever main had changed since the Routine read them. So each patched
// file is re-based with a three-way merge — base: the file as the branch
// had it before the sync (what the Routine most likely read); ours: the
// file on the synced branch; theirs: the Routine's version — which carries
// the Routine's edits onto the current content and keeps main's changes.
// Identical hunks on both sides (a Routine that already wrote against main,
// as the 30 Sep 2026 one did) merge cleanly. A file that is new, that the
// sync did not change, or that no longer exists is used exactly as given.
// Does `content` parse as the file type `p` names? true / false, or null for a
// type this doesn't check. JS goes through `node --check` (ES modules as .mjs),
// JSON through JSON.parse.
function parsesAs(p, content) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".json") { try { JSON.parse(content); return true; } catch { return false; } }
  if (![".js", ".mjs", ".cjs"].includes(ext)) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "syntax-"));
  const isModule = ext === ".mjs" || (ext === ".js" && /^\s*(import|export)\s/m.test(content));
  const file = path.join(dir, `check${isModule ? ".mjs" : ext === ".cjs" ? ".cjs" : ".js"}`);
  try {
    fs.writeFileSync(file, content);
    execFileSync(process.execPath, ["--check", file], { stdio: ["ignore", "pipe", "pipe"] });
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
// Pure apart from the parse: the merge is broken when both inputs parse and it doesn't.
function mergeBrokeSyntax(p, ours, theirs, merged, parse = parsesAs) {
  if (parse(p, merged) !== false) return false;
  return parse(p, ours) === true && parse(p, theirs) === true;
}

// ── Both sides only added lines at the same place: keep both ─────────────
// 29 Oct 2026: Staff Kanban sent 8 tickets to build at once and every one
// appended to the same places — a case at the end of test/kanban-mcp.test.js,
// a name in mcp-client.test.mjs's pinned tool list, a row in the tool tables
// of MCP.md and REQUIREMENTS.md. git merge-file calls two insertions at the
// same point a conflict, so each round one ticket landed and the rest were
// rebuilt (automatic rebuilds spent on nothing else) until the operator held
// them with set_blocked and released them one at a time: about 4 hours.
//
// On the paths below, where an addition's place in the file doesn't matter, a
// conflict hunk that is a pure insertion on both sides — every base line of
// the hunk still there, in order, on each side, so nothing was changed or
// removed — keeps both additions: the branch's first, then this patch's. An
// addition identical on both sides is kept once. Any other hunk in the file
// leaves the whole file a conflict, and so does a union that doesn't parse.
const UNION_MERGE_PATHS = [
  /^backlog-tracker\/test\/(?:[^/]+\/)*[^/]+\.test\.(?:js|mjs)$/,
  /\.md$/i,
];
// mcp-client.test.mjs pins every tool name in one sorted list, several names
// to a line, so two tickets adding a tool each edit the same line rather than
// adding one. A hunk inside that list is merged name by name instead.
const UNION_MERGE_LISTS = [
  { path: "backlog-tracker/test/mcp-client.test.mjs", opener: /assert\.deepStrictEqual\(names, \[\s*$/ },
];
const UNION_MARKER_SIZE = 31; // longer than anything a Markdown file holds (a setext "=======")
const isUnionMergePath = (p) => UNION_MERGE_PATHS.some((re) => re.test(p));

// `side` as `base` with lines added: the lines it inserts before each base
// line and after the last (base.length + 1 gaps), or null if a base line is
// missing — changed or removed.
function insertionGaps(base, side) {
  const gaps = [[]];
  let j = 0;
  for (const line of side) {
    if (j < base.length && line === base[j]) { j += 1; gaps.push([]); }
    else gaps[gaps.length - 1].push(line);
  }
  return j === base.length ? gaps : null;
}
const sameLines = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// One conflict hunk, line by line. Pure, for test/train-sync.test.js.
function unionInsertedLines(ours, base, theirs) {
  const o = insertionGaps(base, ours), t = insertionGaps(base, theirs);
  if (!o || !t) return null;
  const out = [];
  for (let g = 0; g <= base.length; g++) {
    out.push(...o[g]);
    if (!sameLines(o[g], t[g])) out.push(...t[g]);
    if (g < base.length) out.push(base[g]);
  }
  return out;
}

// One conflict hunk of a pinned list, name by name: every line of all three
// sides must be nothing but string literals, and each side's names the base's
// with names added. Each name this patch added (and the branch doesn't
// already have) goes onto the line of the name before it; within a gap the
// two sides' additions are kept in order when every side was sorted (the
// pinned list is compared with a sorted one), the branch's first otherwise.
// Only lines that gain a name are rewritten.
const LIST_LINE = /^(\s*)((?:"(?:[^"\\]|\\.)*"\s*,\s*)*"(?:[^"\\]|\\.)*")\s*(,?)\s*$/;
const isListLine = (l) => LIST_LINE.test(l);
function unionInsertedListNames(ours, base, theirs) {
  if (!ours.length || ![...ours, ...base, ...theirs].every(isListLine)) return null;
  const names = (lines) => lines.flatMap((l, line) => (l.match(/"(?:[^"\\]|\\.)*"/g) || []).map((name) => ({ name, line })));
  const [o, b, t] = [ours, base, theirs].map(names);
  const og = insertionGaps(b.map((x) => x.name), o.map((x) => x.name));
  const tg = insertionGaps(b.map((x) => x.name), t.map((x) => x.name));
  if (!og || !tg) return null;
  const value = (n) => { try { return JSON.parse(n); } catch { return n; } };
  const sorted = (xs) => xs.every((x, i) => i === 0 || value(xs[i - 1].name) <= value(x.name));
  const keepSorted = sorted(o) && sorted(b) && sorted(t);
  // Walk ours' names (each with the line it sits on) gap by gap.
  const merged = [];
  let k = 0;
  for (let g = 0; g <= b.length; g++) {
    const fromOurs = o.slice(k, k + og[g].length);
    k += og[g].length;
    const fromTheirs = tg[g].filter((n) => !o.some((x) => x.name === n)).map((name) => ({ name, line: null }));
    const gap = fromOurs.concat(fromTheirs);
    if (keepSorted) gap.sort((x, y) => (value(x.name) < value(y.name) ? -1 : value(x.name) > value(y.name) ? 1 : 0));
    merged.push(...gap);
    if (g < b.length) { merged.push(o[k]); k += 1; }
  }
  // A name of theirs sits on the line of the name before it (the first line
  // when it leads the hunk).
  let line = 0;
  const onLine = ours.map(() => []);
  for (const n of merged) {
    if (n.line !== null) line = n.line;
    onLine[line].push(n);
  }
  return ours.map((l, i) => {
    if (onLine[i].every((n) => n.line !== null)) return l;
    const [, indent, , comma] = l.match(LIST_LINE);
    return `${indent}${onLine[i].map((n) => n.name).join(", ")}${comma}`;
  });
}

// `merged` is `git merge-file --diff3 --marker-size=UNION_MARKER_SIZE` output
// for path `p`. Returns { text, hunks } with every conflict hunk resolved, or
// null when the path isn't allowlisted or any hunk is more than an insertion.
// Pure, for test/train-sync.test.js.
function unionMergeConflicts(p, merged, markerSize = UNION_MARKER_SIZE) {
  if (!isUnionMergePath(p)) return null;
  const lists = UNION_MERGE_LISTS.filter((l) => l.path === p);
  const [open, mid, sep, close] = ["<", "|", "=", ">"].map((c) => c.repeat(markerSize));
  const lines = String(merged).split("\n");
  const out = [];
  let hunks = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith(`${open} `)) { out.push(lines[i]); continue; }
    const parts = [[], [], []]; // ours (the branch), base, theirs (this patch)
    let side = 0, j = i + 1;
    for (; j < lines.length && !lines[j].startsWith(`${close} `); j++) {
      if (side === 0 && lines[j].startsWith(`${mid} `)) { side = 1; continue; }
      if (side === 1 && lines[j] === sep) { side = 2; continue; }
      parts[side].push(lines[j]);
    }
    if (j >= lines.length || side !== 2) return null;
    // Inside a pinned list: the lines above the hunk, back to the list's
    // opener, are all names (or comments).
    let above = out.length - 1;
    while (above >= 0 && (isListLine(out[above]) || /^\s*\/\//.test(out[above]))) above -= 1;
    const inList = above >= 0 && lists.some((l) => l.opener.test(out[above]));
    const resolved = inList ? unionInsertedListNames(...parts) : unionInsertedLines(...parts);
    if (!resolved) return null;
    out.push(...resolved);
    hunks += 1;
    i = j;
  }
  return hunks ? { text: out.join("\n"), hunks } : null;
}

// rebasePatchFilesOnto's fallback for a conflicted file: the union above,
// kept only if it still parses (node --check for JS, as the clean merge is).
function unionMergePatchFile(p, oursPath, basePath, theirsPath) {
  if (!isUnionMergePath(p)) return null;
  let out;
  try {
    out = execFileSync("git", ["merge-file", "-p", "--diff3", `--marker-size=${UNION_MARKER_SIZE}`,
      "-L", "current branch", "-L", "before sync", "-L", "this patch", oursPath, basePath, theirsPath],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    if (!(typeof err.status === "number" && err.status > 0 && err.status < 128)) throw err;
    out = String(err.stdout || "");
  }
  const union = unionMergeConflicts(p, out);
  if (!union) return null;
  if (parsesAs(p, union.text) === false) {
    console.log(`[apply-patch] ${p}: keeping both sides' additions doesn't parse — treating it as a conflict`);
    return null;
  }
  return union;
}

// What the card says about a union, so whoever tests or reviews the ticket
// knows those additions were placed by the automation, not the build.
function unionMergeNote(unioned) {
  if (!unioned || !unioned.length) return "";
  const what = unioned.map((u) => `${u.path} (${u.hunks} place${u.hunks === 1 ? "" : "s"})`).join(", ");
  return ` Union-merged ${what}: a ticket that landed first had added lines at the same place as this patch and neither changed or removed ` +
    `anything, so both additions were kept — the branch's first, then this patch's — instead of rebuilding this ticket ` +
    `(JavaScript is checked to parse). Check the order there when reviewing.`;
}

// A conflicted package.json in a patch, merged as parsed JSON (see
// mergeJsonThreeWay): → { text, hunks } or null when it is not a package.json,
// a side is not valid JSON, or both sides changed something other than a
// script's command chain differently. Pure.
function mergePackageJsonPatch(p, currentText, baseText, patchText) {
  if (!isPackageJsonPath(p)) return null;
  let base, ours, theirs;
  try { base = JSON.parse(baseText); ours = JSON.parse(currentText); theirs = JSON.parse(patchText); } catch { return null; }
  const r = mergeJsonThreeWay(base, ours, theirs, "");
  if (!r.ok) return null;
  const indent = (/^(\s+)"/m.exec(currentText) || [null, "  "])[1];
  return { text: `${JSON.stringify(r.value, null, indent)}${currentText.endsWith("\n") ? "\n" : ""}`, hunks: 1 };
}

function rebasePatchFilesOnto(patchFiles, baseRef) {
  const files = [];
  const rebased = [];
  const conflicts = [];
  const unioned = [];
  const show = (ref, p) => {
    try { return execFileSync("git", ["show", `${ref}:${p}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
    catch { return null; }
  };
  for (const f of patchFiles || []) {
    if (!f || typeof f.path !== "string" || typeof f.content !== "string") { files.push(f); continue; }
    const abs = path.join(process.cwd(), f.path);
    const base = show(baseRef, f.path);
    const current = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
    if (base === null || current === null || base === current || current === f.content) { files.push(f); continue; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "train-rebase-"));
    const [oursPath, basePath, theirsPath] = ["ours", "base", "theirs"].map((n) => path.join(dir, n));
    fs.writeFileSync(oursPath, current);
    fs.writeFileSync(basePath, base);
    fs.writeFileSync(theirsPath, f.content);
    try {
      const merged = execFileSync("git", ["merge-file", "-p", "-L", "current branch", "-L", "before sync", "-L", "this patch", oursPath, basePath, theirsPath],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      // A clean textual merge can still be broken code: on 20 Oct 2026 two
      // tickets each appended a scenario before the same `];` and the merge
      // dropped a `},` — every train test then failed and the ticket was
      // blamed for a merge it never wrote. Both sides parse but the merge
      // doesn't: treat it as a conflict, so the ticket is rebuilt on the
      // current file instead.
      if (mergeBrokeSyntax(f.path, current, f.content, merged)) {
        console.log(`[apply-patch] ${f.path}: the three-way merge parses on neither side's terms — treating it as a conflict`);
        conflicts.push(f.path);
        files.push(f);
        continue;
      }
      files.push({ ...f, content: merged });
      rebased.push(f.path);
    } catch (err) {
      // git merge-file exits with the number of conflicts (1..127); anything
      // else is a real error.
      if (!(typeof err.status === "number" && err.status > 0 && err.status < 128)) throw err;
      // package.json: every ticket that adds a test appends to the same
      // script line, so two tickets built side by side always conflict there.
      // Merged key by key (both commands kept), as a train's merge with main
      // already is. 17 Nov 2026: a finished 78-minute build of the Dashboard
      // page was thrown away and rebuilt over one line of test/package.json.
      const pkg = mergePackageJsonPatch(f.path, current, base, f.content);
      const union = pkg || unionMergePatchFile(f.path, oursPath, basePath, theirsPath);
      if (union) {
        files.push({ ...f, content: union.text });
        rebased.push(f.path);
        unioned.push({ path: f.path, hunks: union.hunks });
      } else {
        conflicts.push(f.path);
        files.push(f);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return { files, rebased, conflicts, unioned };
}

// One push helper for every train write. The run's own GITHUB_TOKEN can
// never push a file under .github/workflows/ (see WORKFLOW_PUSH_TOKEN
// above), so a push that fails falls back to the App token when one is
// configured rather than failing the item outright — the guardrails that
// decide whether a workflow change may be pushed at all still run before
// we get here, in processApplyPatch.
function pushTrain(branch) {
  try {
    run("git", ["push", "origin", branch, "--quiet"]);
    return;
  } catch (err) {
    if (!WORKFLOW_PUSH_TOKEN) throw err;
    console.log(`[train] plain push of ${branch} failed (${scrubSecrets(err.message)}) — retrying with the workflow-push App token`);
    pushWithWorkflowToken(branch);
  }
}

function headSha() {
  return run("git", ["rev-parse", "HEAD"]);
}

// The commit message every ticket's own commit on the train carries. The
// `Backlog item: <id>` line is the same marker PR bodies have always
// carried, so exact-id lookups keep working — now against `git log --grep`
// as well as a PR body search.
function trainCommitMessage(item) {
  const subject = String(item.patchCommitMessage || item.title || item.desc || item.id).split("\n")[0].slice(0, 120);
  return `${subject}\n\nBacklog item: ${item.id}`;
}

function commitOnTrain(message) {
  run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
    "commit", "-m", message, "--quiet"]);
  return headSha();
}

function stagedChangedPaths() {
  try {
    const out = run("git", ["diff", "--cached", "--name-only"]);
    return out ? out.split("\n").filter(Boolean) : [];
  } catch {
    return [];
  }
}

// The backlog items whose work is still LIVE on the commits in `range`.
// Used to name the later tickets sitting on top of a ticket being reverted
// off the train (§2.3) — the ones that make the revert conflict and that a
// human has to decide about.
//
// Reverting doesn't rewrite history: a ticket taken off the train leaves
// both its original commit and the revert of it in the log, so a naive scan
// would keep naming an already-removed ticket as blocking the next one.
// Each `Revert "..."` commit names the sha it undoes ("This reverts commit
// <sha>"), so those shas are struck out before the ids are collected — a
// ticket counts as live only while it has at least one un-reverted commit.
function liveCommitsInRange(range) {
  let out = "";
  try { out = run("git", ["log", "--format=%H%x1f%B%x1e", range]); } catch { return []; }
  const commits = [];
  const revertedShas = new Set();
  for (const record of String(out).split("\x1e")) {
    const [sha, body] = record.replace(/^\s+/, "").split("\x1f");
    if (!sha) continue;
    for (const m of String(body || "").matchAll(/This reverts commit ([0-9a-f]{7,40})/g)) revertedShas.add(m[1]);
    commits.push({ sha, body: String(body || "") });
  }
  // git log is newest first; callers want oldest first (the order
  // processApplyPatch appends deployCommits).
  return commits.filter((c) => !revertedShas.has(c.sha)).reverse();
}

function itemIdsInRange(range) {
  const live = new Set();
  for (const c of liveCommitsInRange(range)) {
    // A revert commit's own body carries no `Backlog item:` line, so it
    // contributes nothing here beyond the strike-out above.
    for (const m of c.body.matchAll(/Backlog item:\s*([A-Za-z0-9_-]+)/g)) live.add(m[1]);
  }
  return [...live];
}

// APP_VERSION as it stands on a given git ref (rather than readAppVersion()'s
// "whatever is on disk right now"). The train's single version bump is
// computed from `main`, so a train that has been open across several
// deployments can't drift: it always lands exactly one patch ahead of what
// is actually live.
function readAppVersionFromRef(ref) {
  try {
    const content = run("git", ["show", `${ref}:backlog-tracker/public/js/version.js`]);
    const match = content.match(/APP_VERSION\s*=\s*"([^"]+)"/);
    return match ? match[1] : null;
  } catch (err) {
    console.log(`[train] couldn't read APP_VERSION from ${ref} (${err.message})`);
    return null;
  }
}

function bumpPatchVersion(version) {
  const parts = String(version).split(".");
  if (parts.length !== 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  return `${parts[0]}.${parts[1]}.${Number(parts[2]) + 1}`;
}

// A link to the integration branch itself, for a ticket whose change has no
// directly viewable .html page (a Cloud Function, a script) — the same role
// the PR URL played as guessPreviewUrl's fallback before the train existed,
// except a train ticket has no PR of its own until the deploy PR opens.
function trainTreeUrl(branch) {
  return `https://github.com/${REPO}/tree/${branch}`;
}

// A `claude/revert-<slug>-<id6>` branch name for processRevertPr's own
// post-live revert PR — the one place this pipeline still cuts a branch of
// its own, since undoing something already merged to main is not train work.
// Kept as its own function rather than a parameter on a shared helper: this
// branch name
// only ever needs to be item-scoped-and-distinguishable-from-the-original,
// not configurable, and a shared helper with an optional prefix would make
// every existing call site re-readable for a case that only this one needs.
function sanitizeRevertBranchName(name, itemId) {
  const slug = String(name || "revert")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "revert";
  return `claude/revert-${slug}-${itemId.slice(0, 6).toLowerCase()}`;
}

// The backlog-tracker APP_VERSION a Ready for Testing item gets stamped
// with (see the item's own testVersion field, set in processApplyPatch) —
// read straight off disk *after* applyPatchFiles has run, i.e. the version
// on the integration branch the ticket is actually testable at.
//
// patchFiles no longer carry a version bump of their own: every PR bumping
// APP_VERSION on the same line is precisely what made any two open PRs
// conflict on that file alone. The train bumps it once, at deploy time, in
// processDeployTrain (see readAppVersionFromRef, which reads main's value
// rather than disk).
function readAppVersion() {
  try {
    const content = fs.readFileSync(path.join(process.cwd(), "backlog-tracker/public/js/version.js"), "utf8");
    const match = content.match(/APP_VERSION\s*=\s*"([^"]+)"/);
    return match ? match[1] : null;
  } catch (err) {
    console.log(`[apply-patch] couldn't read APP_VERSION off disk (${err.message}) — leaving testVersion unset`);
    return null;
  }
}

// Where a project's files live in this repo: the folder its deploy branch is
// named after (deploy/dsp-integration -> dsp-integration/), or an explicit
// projects/{id}.repoFolder. null when the project has no folder of its own
// (the backlog tracker's train is deploy/backlog-tracker-faqs and its files
// are under backlog-tracker/ and faq/ — no single folder, no normalising).
function projectFolderOf(project, exists = (p) => fs.existsSync(path.join(process.cwd(), p)) && fs.statSync(path.join(process.cwd(), p)).isDirectory()) {
  return resolveRepoFolder(project, exists);
}

// A Routine session that worked inside a project's folder can hand over
// patchFiles whose paths are relative to that folder, not the repo root —
// "apps/admin/src/App.tsx" for dsp-integration/apps/admin/src/App.tsx. On
// 22 Sep 2026 seven tickets (PR #185) shipped that way: the automation
// wrote them as NEW files at the repo root, overwrote the root README.md
// with the project's, and the real files never changed — so the cards said
// "Deployed / Main Branch (Live)" while nothing was live, and the rebuild
// workflow (which watches dsp-integration/) never fired.
//
// Rewrites such paths under the project's folder. Two grades of evidence:
//   - unambiguous on its own: the path does not exist at the root but does
//     under the folder (a modified file), or it is a new file whose
//     directory exists only under the folder;
//   - once any path in the patch is unambiguous, the whole patch shares the
//     same frame of reference, so the rest moves too — a path that exists
//     in BOTH places (README.md), a new file, a new directory — except a
//     path whose first segment is a real root entry with no counterpart
//     under the folder (menu-board-demo/…, backlog-tracker/…, CLAUDE.md),
//     which can only have meant the root.
// Anything already under the folder, or under .github/, is left alone.
// Returns the rewritten list and what moved, for the card's note.
function normalisePatchPaths(patchFiles, folder, exists = (p) => fs.existsSync(path.join(process.cwd(), p))) {
  const files = (patchFiles || []).map((f) => (f && typeof f === "object" ? { ...f } : f));
  const moved = [];
  if (!folder) return { files, moved };
  const under = (p) => `${folder}/${p}`;
  const dirOf = (p) => { const d = path.posix.dirname(p); return d === "." ? "" : d; };
  const eligible = (f) => f && typeof f.path === "string" && !f.path.includes("..") && !f.path.startsWith(`${folder}/`) && !f.path.startsWith(".github/");
  const unambiguous = (p) => {
    if (!exists(p) && exists(under(p))) return true;
    const d = dirOf(p);
    return !exists(p) && d !== "" && !exists(d) && exists(under(d));
  };
  const firm = new Set(files.filter(eligible).filter((f) => unambiguous(f.path)).map((f) => f.path));
  for (const f of files) {
    if (!eligible(f)) continue;
    let move = firm.has(f.path);
    if (!move && firm.size) {
      const seg = f.path.split("/")[0];
      move = !(exists(seg) && !exists(under(seg)));
    }
    if (!move) continue;
    moved.push({ from: f.path, to: under(f.path) });
    f.path = under(f.path);
  }
  return { files, moved };
}

// A project with no resolvable folder (projectFolderOf() returned null —
// no repoFolder set, or it's set to something that doesn't exist in this
// repo) has nowhere to place a patch written relative to that folder:
// normalisePatchPaths is a no-op without a candidate folder to test paths
// against, so such a patch would land literally where it says, which is
// exactly how PR #185 (22 Sep 2026) wrote seven tickets' files to the repo
// root. This is the signal that guards against a repeat: without a folder
// to compare against, the strongest available evidence a patch is written
// relative to SOME folder rather than the repo root is that none of its
// paths' top-level segments are real entries at the root at all — a
// genuinely root-relative patch almost always touches at least one
// (backlog-tracker/, faq/, menu-board-demo/, a root file, or .github/).
function patchFilesLookFolderRelative(patchFiles, exists = (p) => fs.existsSync(path.join(process.cwd(), p))) {
  const real = (patchFiles || []).filter((f) => f && typeof f.path === "string" && !f.path.includes(".."));
  if (!real.length) return false;
  return !real.some((f) => f.path.startsWith(WORKFLOW_PATH_PREFIX) || exists(f.path.split("/")[0]));
}

// The folder a project has declared (projects/{id}.repoFolder) that does not
// exist in the repo yet — a newly promoted project, whose first ticket creates
// it ("the folder itself appears in the repo when its first ticket lands").
// null when no folder is declared, the project opted out of one, or the
// declared folder already exists (normalisePatchPaths covers that case).
function pendingRepoFolderOf(project, exists) {
  if (!project || project.repoFolderNotApplicable) return null;
  const folder = String(project.repoFolder || "").trim().replace(/^\/+|\/+$/g, "");
  if (!folder || folder.includes("..")) return null;
  return projectFolderOf({ repoFolder: folder }, exists) ? null : folder;
}

// A patch into a folder that does not exist yet. Paths already under
// `<folder>/` apply as they are (creating it); when every other path looks
// folder-relative (none of their top-level segments exist at the root) they
// are rewritten under the folder. Safe because the folder is new, so nothing
// in it can be overwritten. A patch that touches real root entries is left
// alone. The PR #185 guard still applies to projects with no repoFolder.
function placePatchInNewFolder(patchFiles, folder, exists = (p) => fs.existsSync(path.join(process.cwd(), p))) {
  const files = (patchFiles || []).map((f) => (f && typeof f === "object" ? { ...f } : f));
  const moved = [];
  if (!folder) return { files, moved };
  const others = files.filter((f) => f && typeof f.path === "string" && !f.path.includes("..") && !f.path.startsWith(`${folder}/`) && !f.path.startsWith(".github/"));
  if (!others.length || !patchFilesLookFolderRelative(others, exists)) return { files, moved };
  for (const f of others) {
    moved.push({ from: f.path, to: `${folder}/${f.path}` });
    f.path = `${folder}/${f.path}`;
  }
  return { files, moved };
}

function applyPatchFiles(patchFiles) {
  for (const f of patchFiles || []) {
    if (!f || typeof f.path !== "string" || f.path.includes("..")) {
      throw new Error(`Refusing unsafe patchFiles entry: ${JSON.stringify(f)}`);
    }
    const abs = path.join(process.cwd(), f.path);
    if (f.content === null || f.content === undefined) {
      if (fs.existsSync(abs)) fs.rmSync(abs);
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.content);
    }
  }
}

// GitHub will not let this job push a change to its own workflows. The push
// is made with the run's own GITHUB_TOKEN (see the workflow's
// `permissions:` block and actions/checkout's persisted credential), and
// GitHub refuses any push from an App credential that creates or updates a
// file under .github/workflows/ — there is no `workflows` permission
// available to a GITHUB_TOKEN to grant, so this is not a configuration
// mistake that can be fixed from here.
//
// Before this check, such an item failed the only way it could: `git push`
// threw deep inside processApplyPatch, main()'s per-item catch logged it,
// the step still exited 0, and the item kept patchReady:true — so the board
// showed a greyed, locked "In development" card retrying every two minutes,
// for hours, with nothing on the card to say why. Two real items sat like
// that (e30o8m7yeEU3aE5sOPxF, VSeC6QxmYa9UYctFiRSn, 2026-09-12/13).
//
// Refusing the whole item rather than pushing the other files: a patch is
// one change, and half of one is worse than none. The item that prompted
// this added a Cloud Function declaring a new secret in the same breath as
// the workflow step that creates it — shipping only the function would have
// broken every subsequent deploy.
const WORKFLOW_PATH_PREFIX = ".github/workflows/";

function workflowPathsIn(patchFiles) {
  return (patchFiles || [])
    .map((f) => (f && typeof f.path === "string" ? f.path : ""))
    .filter((p) => p.startsWith(WORKFLOW_PATH_PREFIX));
}

// Build outputs that are checked into the repo, and the workflow that
// regenerates each one on a runner.
//
// dsp-integration/prototype/ is a built bundle of the admin UI — what the
// board's githack test links and GitHub Pages actually serve. A ticket's
// patch changes the SOURCE (apps/admin/src/...), which changes nothing a
// tester can see until the bundle is rebuilt, and this script can't do
// that: patchFiles come through Firestore (1 MiB per document) and the
// bundle is ~2 MB. On 21–22 Sep 2026 three tickets in a row failed testing
// on a link that still served the previous build, and two trains reached
// "Deployed / Main Branch (Live)" with the live site unchanged. So every
// push this script makes that touches a build's source dispatches its
// workflow for that branch (an explicit dispatch, exempt from the
// GITHUB_TOKEN no-recursion rule, exactly like deploy-backlog-tracker.yml),
// and a merge conflict confined to a build's OUTPUTS is resolved by taking
// either side — they are derived files, and the workflow regenerates them
// from the merged source.
const GENERATED_BUILDS = [
  {
    workflow: "dsp-prototype.yml",
    sources: ["dsp-integration/apps/", "dsp-integration/packages/", "dsp-integration/package.json", "dsp-integration/package-lock.json"],
    outputs: ["dsp-integration/prototype/", "dsp-integration/apps/admin/public/demo/"],
    // Stamped by the build: its "commit" is the source commit the bundle was
    // built from (rebuild-prototype.sh). The board reads it to know whether
    // a card's test link shows the ticket yet (refreshPreviewBuildStates).
    buildInfo: "dsp-integration/prototype/build-info.json",
  },
];

// A card whose link is still "rebuilding" after this long is shown as "stale":
// the link comes back with a warning rather than staying hidden for good when
// a rebuild never lands. public/js/app.js carries the same number (a test
// asserts they match).
const PREVIEW_REBUILD_STALE_MS = 20 * 60 * 1000;

// HOSTED_DEPLOYS: a service deployed by its own workflow whose `on: push`
// paths never fire for a merge this script makes (GITHUB_TOKEN's
// no-recursion rule — the same reason deploy-backlog-tracker.yml is
// dispatched explicitly in finishTrain). Found the hard way on 28 Sep 2026:
// eleven API commits merged by the train between 26 and 28 Sep never
// reached the hosted DSP API, so the GitHub Pages client was two days ahead
// of the server it talks to — saves were rejected, and when the API was
// finally deployed by hand a migration ran against live data. `sources`
// mirrors the workflow's own `on.push.paths`.
const HOSTED_DEPLOYS = [
  {
    workflow: "dsp-api-deploy.yml",
    sources: [
      "dsp-integration/apps/api/", "dsp-integration/apps/dsp-mocks/", "dsp-integration/packages/", "dsp-integration/deploy/firebase/",
      "dsp-integration/package-lock.json", ".github/workflows/dsp-api-deploy.yml",
    ],
  },
  // The Pharmacy Screen test environment (Firebase project rob-ph-demos):
  // Hosting, two functions and the repo-root Firestore rules it shares with
  // the menu-board demo, so a train touching firestore.rules redeploys it too.
  {
    workflow: "deploy-pharmacy-screen.yml",
    sources: ["pharmacy-screen-promo-template/", "firestore.rules", ".github/workflows/deploy-pharmacy-screen.yml"],
  },
];

// TRAIN_MERGE_DISPATCHES: the workflows finishTrain dispatches by hand after a
// train merge, with the paths that make each one stale. GitHub never fires a
// workflow's `on: push` for a merge made with this script's GITHUB_TOKEN, so
// every push-triggered workflow is either listed here, in HOSTED_DEPLOYS /
// GENERATED_BUILDS / TRAIN_TEST_WORKFLOWS, or excused below —
// test/push-workflow-guard.test.js fails on one that is none of those.
const TRAIN_MERGE_DISPATCHES = [
  { workflow: "deploy-backlog-tracker.yml", sources: ["backlog-tracker/", "faq/"] },
  { workflow: "faq-content.yml", sources: ["faq/data/"] },
];

// Push-triggered workflows deliberately not dispatched after a train merge.
// A key is a workflow file name (the whole workflow) or "<file> <path
// pattern as written in the YAML>". The reason says why that is safe.
const NOT_DISPATCHED_AFTER_TRAIN = {
  "dsp-board.yml": "finishTrain's syncDocsAfterMerge re-syncs README/REQUIREMENTS and every board document with a sourcePath at the merge commit. A brand-new mirror still needs a dsp-board run.",
  "firestore-rules-test.yml */README.md": "a train ran the console tests on its PR before it merged; this path is there for a push straight to main that adds or renames a top-level folder (START-HERE.md's deploy map must name it).",
  "firestore-rules-test.yml **/board-docs.json": "a train ran the console tests on its PR before it merged; this path is there for a push straight to main that changes a project's manifest (docs-sync-all.test.js validates every one).",
  "personal-email-check.yml": "a check, not a deploy: it reads every tracked file and changes nothing, and a train's PR already ran it (pull_request) before it merged.",
  "dsp-prototype.yml dsp-integration/scripts/rebuild-prototype.sh": "the script is in the source stamp (SOURCE_PATHS in rebuild-prototype.sh), so a change to it does make the bundle stale; what keeps it safe is dsp-prototype.yml's */10 schedule, which rebuilds it within ten minutes.",
};

const underAny = (p, prefixes) => prefixes.some((s) => (s.endsWith("/") ? p.startsWith(s) : p === s));

// The hosted services a merge of these paths leaves stale.
// Does a train touching these paths make `workflow` (a TRAIN_MERGE_DISPATCHES
// entry) stale? An unreadable file list (null) says yes, to be safe.
function trainMergeNeeds(workflow, paths) {
  if (!Array.isArray(paths)) return true;
  const entry = TRAIN_MERGE_DISPATCHES.find((d) => d.workflow === workflow);
  return paths.some((p) => underAny(p, entry.sources));
}

function deployWorkflowsFor(paths) {
  const changed = (paths || []).filter(Boolean);
  return HOSTED_DEPLOYS.filter((d) => changed.some((p) => underAny(p, d.sources))).map((d) => d.workflow);
}

// Dispatches each stale service's deploy workflow on main. Never throws: a
// failed dispatch is logged, and the note on the card says the service
// still needs deploying by hand. Returns the workflows dispatched.
function dispatchHostedDeploys(paths, label) {
  const dispatched = [];
  for (const workflow of deployWorkflowsFor(paths)) {
    try {
      run("gh", ["workflow", "run", workflow, "--repo", REPO, "--ref", "main"]);
      console.log(`[${label}] triggered ${workflow} — the merge touched what it deploys`);
      dispatched.push(workflow);
    } catch (err) {
      console.log(`[${label}] failed to trigger ${workflow} (${scrubSecrets(err.message)}) — the merge still succeeded, but that service is stale until the workflow is run by hand (Actions → Run workflow on main)`);
    }
  }
  return dispatched;
}

function isGeneratedOutput(p) {
  return GENERATED_BUILDS.some((b) => underAny(p, b.outputs));
}

// The workflows whose build is stale once these paths change: a source
// path that is not itself an output (the bundle's own snapshot lives under
// apps/, so outputs are checked first).
function rebuildWorkflowsFor(paths) {
  const changed = (paths || []).filter((p) => p && !isGeneratedOutput(p));
  return GENERATED_BUILDS.filter((b) => changed.some((p) => underAny(p, b.sources))).map((b) => b.workflow);
}

// The ref and in-repo path of a githack link this pipeline generated, or
// null for anything else (a person's own link, a GitHub tree link).
function parseGithackLink(url) {
  const s = String(url || "");
  if (!s.startsWith(`https://rawcdn.githack.com/${REPO}/`)) return null;
  const rest = s.slice(`https://rawcdn.githack.com/${REPO}/`.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  return { ref: rest.slice(0, slash), path: rest.slice(slash + 1).split(/[?#]/)[0] };
}

// The generated build a pipeline link serves, or null (no generated build,
// or a link that is not under one's output).
function generatedBuildForLink(url) {
  const link = parseGithackLink(url);
  if (!link) return null;
  return GENERATED_BUILDS.find((b) => underAny(link.path, b.outputs)) || null;
}

// The preview* fields to write alongside a pipeline-generated link.
// "rebuilding" exactly when this change leaves a build stale AND the link
// opens that build's output; otherwise the state fields are nulled so
// nothing from an earlier ticket round carries over. `ref` is the commit the
// link is pinned to.
function previewLinkFields(paths, previewUrl, ref, nowIso = new Date().toISOString()) {
  const link = parseGithackLink(previewUrl);
  const stale = new Set(rebuildWorkflowsFor(paths));
  const build = link ? generatedBuildForLink(previewUrl) : null;
  const rebuilding = !!(build && stale.has(build.workflow));
  return {
    previewSha: link ? (ref || link.ref) : null,
    previewUpdatedAt: nowIso,
    previewState: rebuilding ? "rebuilding" : null,
    previewStateAt: rebuilding ? nowIso : null,
    previewBuildWorkflow: rebuilding ? build.workflow : null,
    previewBuiltFrom: null,
  };
}

// Dispatches each stale build's workflow for `branch`. Never throws: a
// failed dispatch is logged and the workflow's own schedule catches up.
// Returns the workflows dispatched, so the caller's note can say so.
function dispatchRebuilds(branch, paths, label) {
  const dispatched = [];
  for (const workflow of rebuildWorkflowsFor(paths)) {
    try {
      run("gh", ["workflow", "run", workflow, "--repo", REPO, "--ref", "main", "-f", `branch=${branch}`]);
      console.log(`[${label}] triggered ${workflow} to rebuild ${branch}`);
      dispatched.push(workflow);
    } catch (err) {
      console.log(`[${label}] failed to trigger ${workflow} for ${branch} (${scrubSecrets(err.message)}) — its schedule will rebuild within the next few minutes`);
    }
  }
  return dispatched;
}

// ── Train tests on every train push, not only at Deploy to Main ─────────────
// A train PR's required check used to run for the first time when Deploy to
// Main opened the PR — after every ticket on the train had been tested and
// approved. On 3 Oct 2026 (PR #301) a ticket gave auth-gate.js an import
// the sign-in test harness didn't expect; all 15 scenarios failed, and it
// surfaced only as a refused deploy. On 6 Oct 2026 (PR #330) the same thing
// happened to the DSP train: ticket zhHpMXphZs0r0CK3mn8X named a DSP outside
// dsp/, e2e-quick's architecture test failed, and nine approved tickets sat
// behind a "conflict" train for a failure nobody had been shown — the fix
// below had only ever been wired for backlog-tracker/.
//
// A workflow-file change can't fix that: a push made with this run's
// GITHUB_TOKEN never triggers another workflow's `push` event (GitHub's own
// loop guard), and a train carrying a workflow change is left for a person
// to merge. workflow_dispatch IS allowed from GITHUB_TOKEN and each test
// workflow accepts it — so this script starts the run itself against the
// train branch whenever a ticket lands there, and reportTrainTestResults()
// notes a failure on the train's cards while they are still in Ready for
// Testing. One entry per project folder whose train has a required check.
// On 18 Oct 2026 (PR #412) the Retail Media Insights train hit the same gap
// a third time: its own suite was never listed here, so two sortable-table
// tickets broke three UI smoke tests unseen and nine approved tickets parked
// behind a red deploy. test/train-tests.test.js now fails if a workflow that
// tests a project folder on its deploy branch is missing from this list.
const TRAIN_TEST_WORKFLOWS = [
  // The console tests include the Staff Kanban console suites (staff-kanban,
  // kanban-mcp, kanban-rules), so a kanban-staff-board/ change starts them too
  // (self-healing Staff Kanban E2E loop, 21 Oct 2026).
  { workflow: "firestore-rules-test.yml", prefix: "backlog-tracker/", extraPrefixes: ["kanban-staff-board/"], label: "console tests", kanban: "console" },
  { workflow: "e2e-quick.yml", prefix: "dsp-integration/", label: "DSP tests (e2e-quick)" },
  { workflow: "retail-media-insights-tests.yml", prefix: "Retail-media-insights/", label: "Retail Media Insights tests" },
  { workflow: "media-studio-tests.yml", prefix: "media-studio/", label: "Media Studio tests" },
  // The prototype suite (kanban-staff-board/test, against the prototype) runs
  // only when kanban-staff-board/ changes. Until 14 Nov 2026 it also ran for
  // every backlog-tracker/ change, which changes nothing the prototype suite
  // reads: the test plan's cases ran twice per console train, in two
  // workflows, and either could turn the train red. The console's Staff
  // Kanban suite (test/ui/staff-kanban.test.mjs) belongs to the console
  // tests above and to no other workflow (test/ci-coverage.test.js).
  { workflow: "kanban-staff-board-tests.yml", prefix: "kanban-staff-board/", label: "Staff Kanban tests", kanban: "all" },
  { workflow: "pharmacy-screen-tests.yml", prefix: "pharmacy-screen-promo-template/", label: "Pharmacy Screen tests" },
];
const CONSOLE_TEST_WORKFLOW = TRAIN_TEST_WORKFLOWS[0].workflow;

// The test workflows a change to these paths needs run. Generated build
// output alone (a prototype rebuild) starts nothing: its source already did.
// The version bump alone (Deploy to Main writes it on every project's train)
// starts nothing either: it held each DSP deploy ~16 minutes for the console
// and Staff Kanban suites on 23 Oct 2026, testing nothing they read.
function trainTestsFor(paths) {
  const changed = (paths || []).filter((p) => typeof p === "string" && !isGeneratedOutput(p) && p !== VERSION_JS && !ownership.GENERATED_FILES.includes(p));
  // A board-docs.json (any project's) is checked by the console tests: its
  // validator lives in test:train-lock, and a bad manifest must not reach main.
  const manifestChanged = changed.some((p) => p.split("/").pop() === "board-docs.json");
  return TRAIN_TEST_WORKFLOWS.filter((t) => (manifestChanged && t.workflow === CONSOLE_TEST_WORKFLOW) || changed.some((p) => [t.prefix, ...(t.extraPrefixes || [])].some((x) => p.startsWith(x))));
}
const touchesConsoleTests = (paths) => trainTestsFor(paths).some((t) => t.workflow === CONSOLE_TEST_WORKFLOW);

// Starts each needed test workflow on `branch`. Never throws. Returns the
// entries started, so the caller's note can say so.
function dispatchTrainTests(branch, paths, label) {
  const started = [];
  for (const t of trainTestsFor(paths)) {
    try {
      run("gh", ["workflow", "run", t.workflow, "--repo", REPO, "--ref", branch]);
      console.log(`[${label}] started ${t.workflow} on ${branch}`);
      started.push(t);
    } catch (err) {
      console.log(`[${label}] couldn't start ${t.workflow} on ${branch} (${scrubSecrets(err.message)}) — the train PR still runs it at Deploy to Main`);
    }
  }
  return started;
}

// What a revert of a train commit leaves stale: the bundle built from the old
// source, and the tests of the train as it now stands (a revert starts no
// run of its own, so trainTestsRed would stay set until another ticket
// landed). Pure, for test/train-eject-after-revert.test.js.
function afterRevertDispatches(changedPaths) {
  return { rebuilds: rebuildWorkflowsFor(changedPaths), tests: trainTestsFor(changedPaths) };
}

// ── Each train card carries its own test result (trainTest) ────────────────
// A tester approving a Ready for Testing card could not see whether that
// ticket's own train test run was still going, had passed or had failed:
// reportTrainTestResults wrote to the card only on a failure, so "running"
// and "passed" both looked like silence. `trainTest` is the card's own
// record, written ONLY by this automation (firestore.rules → itemPipelineFields):
//   { sha, state, workflows: [{ workflow, label, state, runUrl, since }], since, updatedAt }
// state is starting, running, passed, failed, not-run or not-applicable; the
// card takes its worst workflow's state, in TRAIN_TEST_WORST_FIRST order.
// All of it is pure, for test/card-test-status.test.js.
const TRAIN_TEST_WORST_FIRST = ["failed", "not-run", "running", "starting", "passed"];
const TRAIN_TEST_START_GRACE_MS = 10 * 60 * 1000;

function worstTrainTestState(states) {
  const list = (states || []).filter((s) => TRAIN_TEST_WORST_FIRST.includes(s));
  if (!list.length) return "not-applicable";
  return TRAIN_TEST_WORST_FIRST.find((s) => list.includes(s));
}

// One workflow's state from its runs on the card's own commit (decidingRun),
// or null when there is no real run yet (none, or all held as action_required).
function trainTestRunState(runs) {
  const r = decidingRun(runs);
  if (!r) return null;
  const status = String(r.status || "").toLowerCase();
  const attempt = Number(r.attempt || r.run_attempt || 1);
  if (["queued", "in_progress", "pending"].includes(status)) return { state: "running", runUrl: r.url || "", attempt };
  const concl = String(r.conclusion || "").toLowerCase();
  if (concl === "success") return { state: "passed", runUrl: r.url || "", attempt };
  if (["failure", "timed_out", "startup_failure"].includes(concl)) return { state: "failed", runUrl: r.url || "", attempt, ...(r.cancelledAttempt ? { cancelledAttempt: r.cancelledAttempt } : {}) };
  return { state: "not-run", runUrl: r.url || "", attempt };
}

// `attempt` is the run attempt the state describes: a "failed" at attempt 1
// may still be re-run by the automation (handOffWaitingOn), and so may one
// whose re-run was cancelled (`cancelledAttempt`).
function trainTestEntry(t, state, runUrl, sinceIso, attempt, cancelledAttempt) {
  const e = { workflow: t.workflow, label: t.label, state, runUrl: runUrl || "", since: sinceIso };
  if (attempt) e.attempt = attempt;
  if (cancelledAttempt) e.cancelledAttempt = cancelledAttempt;
  return e;
}

// The record written when a ticket lands: one entry per workflow its changed
// paths need. `started` is what dispatchTrainTests managed to start; one that
// didn't start is not-run. No workflows at all is not-applicable.
function landingTrainTest(sha, changedPaths, started, nowIso) {
  const startedSet = new Set((started || []).map((t) => t.workflow));
  const workflows = trainTestsFor(changedPaths).map((t) => trainTestEntry(t, startedSet.has(t.workflow) ? "starting" : "not-run", "", nowIso));
  return { sha, state: worstTrainTestState(workflows.map((w) => w.state)), workflows, since: nowIso, updatedAt: nowIso };
}

// The workflows a card's record covers: its own when it is for the card's
// commit, else (carried cards, cards from before this shipped) `backfill`.
function trainTestWorkflowsFor(card, backfillPaths) {
  const rec = card && card.trainTest;
  if (rec && rec.sha === card.deployCommit && Array.isArray(rec.workflows)) {
    return rec.workflows.map((w) => TRAIN_TEST_WORKFLOWS.find((t) => t.workflow === w.workflow) || { workflow: w.workflow, label: w.label });
  }
  return trainTestsFor(backfillPaths || []);
}

// Returns the card's new trainTest, or undefined for no change (so no write).
// `runsByWorkflow`: { [workflow]: runs on the card's deployCommit, newest
// first } for every workflow trainTestWorkflowsFor named.
function nextCardTrainTest(card, runsByWorkflow, nowMs, backfillPaths) {
  if (!card || !card.deployCommit) return undefined;
  const nowIso = new Date(nowMs).toISOString();
  const rec = card.trainTest && card.trainTest.sha === card.deployCommit ? card.trainTest : null;
  const old = new Map(((rec && rec.workflows) || []).map((w) => [w.workflow, w]));
  const recSince = rec && rec.since ? rec.since : nowIso;
  const sinceMs = Date.parse(recSince);
  const workflows = trainTestWorkflowsFor(card, backfillPaths).map((t) => {
    let found = trainTestRunState((runsByWorkflow || {})[t.workflow]);
    // Just started again (retestUnrunWorkflows): GitHub may not list the new run yet.
    const restart = retestRecord(card, t.workflow);
    const restarting = !!restart.atMs && nowMs - restart.atMs < TRAIN_TEST_START_GRACE_MS && (!found || found.state === "not-run");
    if (restarting) found = null;
    const state = restarting ? "starting" : found ? found.state : (Number.isFinite(sinceMs) && nowMs - sinceMs >= TRAIN_TEST_START_GRACE_MS ? "not-run" : "starting");
    const prev = old.get(t.workflow);
    const runUrl = found ? found.runUrl : "";
    const attempt = found ? found.attempt : 0;
    const cancelledAttempt = (found && found.cancelledAttempt) || 0;
    const same = prev && prev.state === state && (prev.runUrl || "") === runUrl && (prev.attempt || 0) === attempt;
    return trainTestEntry(t, state, runUrl, same && prev.since ? prev.since : nowIso, attempt, cancelledAttempt);
  });
  const state = worstTrainTestState(workflows.map((w) => w.state));
  if (rec && rec.state === state && rec.workflows.length === workflows.length
    && workflows.every((w) => { const p = old.get(w.workflow); return p && p.state === w.state && (p.runUrl || "") === w.runUrl && (p.attempt || 0) === (w.attempt || 0) && (p.cancelledAttempt || 0) === (w.cancelledAttempt || 0); })) return undefined;
  return { sha: card.deployCommit, state, workflows, since: recSince, updatedAt: nowIso };
}

// Fetches each key once per sweep, however many cards and callers ask.
function memoByKey(fetcher) {
  const cache = new Map();
  return (...args) => {
    const key = args.join("@");
    if (!cache.has(key)) cache.set(key, fetcher(...args));
    return cache.get(key);
  };
}

// Runs of one workflow on one commit, newest first. Throws on a gh failure.
const RUN_FIELDS_JQ = "{id, attempt: .run_attempt, headSha: .head_sha, status, conclusion, url: .html_url, startedAt: .run_started_at}";
function fetchWorkflowRunsOnSha(workflow, sha, gh = (args) => run("gh", args)) {
  const runs = JSON.parse(gh(["api", `repos/${REPO}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=10`,
    "-q", `[.workflow_runs[] | ${RUN_FIELDS_JQ}]`]) || "[]");
  return withEarlierAttempts(runs, (id, n) => JSON.parse(gh(["api", `repos/${REPO}/actions/runs/${id}/attempts/${n}`, "-q", RUN_FIELDS_JQ]) || "null"));
}

// GitHub lists only a run's latest attempt, so a re-run that is going or was
// cancelled hides the result of the attempt before it. For each such run on
// attempt 2 or later, the newest earlier attempt that reached a result is read:
//   cancelled: that attempt stands in for the run; `cancelledAttempt` is the
//              attempt that was cancelled (trainRunVerdict counts it);
//   going:     the run stays going, and when that attempt failed,
//              `failedAttemptAt` says when it started (decidingRun reads it).
// A re-run that started before the newest pass on the commit is not read: it
// cannot change the answer. One that can't be read beside a pass counts as
// going until the next sweep reads it: a pass is never trusted over a result
// nobody could see. Pure but for `fetchAttempt`.
function withEarlierAttempts(runs, fetchAttempt) {
  const list = runs || [];
  const startOf = (r) => Date.parse((r && r.startedAt) || "");
  const passes = list.filter((r) => runOutcome(r) === "passed").map(startOf);
  return list.map((r) => {
    const latest = Number((r && r.attempt) || 1);
    const outcome = runOutcome(r);
    if (latest < 2 || !(outcome === "running" || (outcome === "none" && isRealRun(r)))) return r;
    if (passes.some((p) => p >= startOf(r))) return r;
    for (let n = latest - 1; n >= 1; n--) {
      let a = null;
      try { a = fetchAttempt(r.id, n); } catch (err) {
        if (/HTTP 404/.test(String((err && err.message) || "") + String((err && err.stderr) || ""))) continue; // no such attempt any more: it hides nothing
        return passes.length ? { ...r, status: "in_progress", conclusion: null, failedAttemptAt: r.startedAt || "" } : r;
      }
      const was = a ? runOutcome(a) : "none";
      if (was !== "passed" && was !== "failed") continue;
      if (outcome === "none") return { ...r, ...a, id: r.id, headSha: r.headSha, attempt: n, cancelledAttempt: latest };
      return was === "failed" ? { ...r, failedAttemptAt: a.startedAt || "" } : r;
    }
    return r;
  });
}

// The run that speaks for a train's head, for the readers that list runs by
// branch (trainTestsRed, the deploy gate, the Staff Kanban loop). A restarted
// run is on a train-retest/<sha> branch, so the runs on the commit itself are
// always read too, even when the branch's own run passed: a later run there
// may have failed, and these readers must agree with the card. A pass on the
// branch while those (on the head, or on the commit that speaks for it) can't
// be read counts as still going until the next sweep reads them. Throws only if the branch list can't be read.
function readHeadRun(workflow, branch, head, gh = (args) => run("gh", args)) {
  const listed = JSON.parse(gh(["run", "list", "--repo", REPO, "--workflow", workflow, "--branch", branch,
    "--limit", "10", "--json", "databaseId,attempt,headSha,status,conclusion,url,startedAt"]) || "[]").map((r) => ({ ...r, id: r.databaseId }));
  let best = gateRunFor(listed, head);
  const unread = new Set();
  for (const sha of new Set([head, best && best.headSha].filter(Boolean))) {
    try {
      const onSha = fetchWorkflowRunsOnSha(workflow, sha, gh);
      if (!Array.isArray(onSha) || !onSha.length) continue;
      const ids = new Set(onSha.map((r) => String(r.id)));
      best = gateRunFor([...onSha, ...listed.filter((r) => !ids.has(String(r.id)))], head);
      if (sha === head && best && best.headSha === head) break;
    } catch (err) {
      unread.add(sha);
      console.log(`[train-tests] couldn't read ${workflow} on ${String(sha).slice(0, 7)} (${scrubSecrets(err.message)})`);
    }
  }
  if (best && (unread.has(best.headSha) || unread.has(head)) && runOutcome(best) === "passed") return { ...best, status: "in_progress", conclusion: null };
  return best;
}
function fetchCommitFiles(sha) {
  return JSON.parse(run("gh", ["api", `repos/${REPO}/commits/${sha}`, "-q", "[.files[].filename]"]) || "[]");
}

// The train's commits, oldest first, as cardEvidenceRun wants them. Files are
// read only for a commit that could extend a card's segment (not a revert, not
// a card's own commit) and that follows a card or such a commit directly.
async function trainCommitsFor(branch, cardShas, filesFor = memoByKey(fetchCommitFiles)) {
  const raw = JSON.parse(run("gh", ["api", `repos/${REPO}/compare/main...${encodeURIComponent(branch)}`,
    "-q", "[.commits[] | {sha, message: .commit.message}]"]) || "[]");
  const cards = new Set(cardShas);
  const commits = [];
  let chained = false;
  for (const c of raw) {
    let generatedOnly = false;
    if (cards.has(c.sha) || isRevertCommit(c) || isMainMergeCommit(c)) chained = true;
    else if (chained) {
      const files = await filesFor(c.sha);
      generatedOnly = files.length > 0 && files.every((f) => isGeneratedOutput(f));
      chained = generatedOnly;
    }
    commits.push({ sha: c.sha, message: c.message, generatedOnly });
  }
  return commits;
}

// The run that judges `card` for one workflow, from cardEvidenceRun; wrapped
// as a list for trainTestRunState. Falls back to the card's own commit's runs
// when the train's commits can't be matched to it.
async function evidenceRunsFor(workflow, card, commits, runsFor, opts = {}) {
  const mainMerges = heldForMain(card, workflow);
  const candidates = evidenceCandidates(commits, card.deployCommit, { mainMerges });
  if (!candidates.length) return runsFor(workflow, card.deployCommit);
  const runsBySha = {};
  for (const c of candidates) if (!c.stale) runsBySha[c.sha] = await runsFor(workflow, c.sha);
  const run_ = cardEvidenceRun(commits, card.deployCommit, runsBySha, { mainMerges });
  if (run_) return [run_];
  if (!onlyStaleEvidence(commits, card.deployCommit)) return [];
  const rejudged = rejudgeShaOf(card, commits);
  if (rejudged && rejudged !== "none") {
    const real = decidingRun(await runsFor(workflow, rejudged));
    if (real) return [real];
  }
  if (!opts.borrow) return [];
  // Display only (the chip): the nearest later run that held this card and no
  // reverted change. Never the culprit's evidence — a failure up there is not
  // this ticket's.
  for (const sha of borrowableShas(commits, card.deployCommit)) {
    const real = decidingRun(await runsFor(workflow, sha));
    if (real && runOutcome(real) !== "none") return [real];
  }
  return [];
}

// Display only (the chip): a card whose own run is red, but whose change the
// newest run further up the train passed with, shows that pass. It is the
// same "fixed further up the train" that keeps pickRedCulprit from blaming
// it. On 26 Oct 2026 four Retail Media cards read "failed" under a green
// head, for a red run that a later ticket's patch had already fixed.
// Commits a revert made stale are passed over. Returns the run, or null.
async function laterPassFor(workflow, card, commits, runsFor) {
  const list = commits || [];
  const at = list.findIndex((c) => c && c.sha === card.deployCommit);
  if (at < 0) return null;
  for (let i = list.length - 1; i > at; i--) {
    if (staleAt(list, i)) continue;
    const real = decidingRun(await runsFor(workflow, list[i].sha));
    if (real && runOutcome(real) !== "none") return trainRunVerdict(real) === "passed" ? real : null;
  }
  return null;
}

// Does a card that read "passed" have to be read again? See recordCardTrainTests.
// Yes when its own evidence is now a failure (or that failure's re-run), on
// whichever commit that evidence is, unless a run further up the train than the
// failure passed: the culprit scan's "fixed further up the train"
// (pickRedCulprit), so the chip and the scan agree. A pass on a commit that a
// revert made stale fixes nothing any more, and an old red is not brought back
// by a ticket that has only just landed.
async function passReopened(card, commits, runsFor) {
  const at = (sha) => commits.findIndex((c) => c && c.sha === sha);
  for (const t of trainTestWorkflowsFor(card)) {
    const real = decidingRun(await evidenceRunsFor(t.workflow, card, commits, runsFor));
    if (!real || !(runOutcome(real) === "failed" || (isLiveRun(real) && typeof real.failedAttemptAt === "string"))) continue;
    const from = at(real.headSha) >= 0 ? at(real.headSha) : at(card.deployCommit); // a re-test commit is off the train: place it at its card
    let fixed = false;
    for (let i = commits.length - 1; i > from && !fixed; i--) {
      fixed = !staleAt(commits, i) && runOutcome(decidingRun(await runsFor(t.workflow, commits[i].sha))) === "passed";
    }
    if (!fixed) return true;
  }
  return false;
}

// Once per sweep, just before ejectRedCulprits: keep every train card's
// trainTest current, writing only when something changed.
async function recordCardTrainTests(runsFor = memoByKey(fetchWorkflowRunsOnSha), filesFor = memoByKey(fetchCommitFiles), gh = (args) => run("gh", args)) {
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: { fields: ["deployBranch", "deployCommit", "trainTest", "revertRequested", "trainTestReruns"].map((fieldPath) => ({ fieldPath })) },
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "IN", value: { arrayValue: { values: [{ stringValue: "ready-for-testing" }, { stringValue: "ready-to-publish" }] } } } },
  });
  const trainCards = (branch) => cards.filter((c) => c.deployBranch === branch && c.deployCommit && !c.revertRequested).map((c) => c.deployCommit);
  const commitsByBranch = new Map();
  for (const card of cards) {
    if (!card.deployCommit || card.revertRequested) continue;
    try {
      if (card.deployBranch && !commitsByBranch.has(card.deployBranch)) {
        commitsByBranch.set(card.deployBranch, await trainCommitsFor(card.deployBranch, trainCards(card.deployBranch), filesFor).catch(() => null));
      }
      const commits = card.deployBranch ? commitsByBranch.get(card.deployBranch) : null;
      const rec = card.trainTest && card.trainTest.sha === card.deployCommit ? card.trainTest : null;
      if (rec && rec.state === "not-applicable") continue; // settled
      // Settled too, unless a later run failed: a pass is reopened only by a
      // failure newer than it (or that failure's re-run) on the card's own
      // evidence, never by a run going, cancelled, stale or missing. The reads
      // are shared with ejectRedCulprits (same sweep, same memo).
      if (rec && rec.state === "passed" && !(commits && await passReopened(card, commits, runsFor))) continue;
      const files = rec ? null : await filesFor(card.deployCommit);
      const runsByWorkflow = {};
      for (const t of trainTestWorkflowsFor(card, files)) {
        runsByWorkflow[t.workflow] = commits ? await evidenceRunsFor(t.workflow, card, commits, runsFor, { borrow: true }) : await runsFor(t.workflow, card.deployCommit);
        if (commits && ["failed", "rerun"].includes(trainRunVerdict(decidingRun(runsByWorkflow[t.workflow])))) {
          const fixed = await laterPassFor(t.workflow, card, commits, runsFor);
          if (fixed) runsByWorkflow[t.workflow] = [fixed];
        }
      }
      const next = nextCardTrainTest(card, runsByWorkflow, Date.now(), files);
      if (next) await patchItem(card.id, { trainTest: next });
      const fresh = evidenceCandidates(commits, card.deployCommit).filter((c) => !c.stale).map((c) => c.sha);
      const testSha = !fresh.length || fresh.includes(card.deployCommit) ? card.deployCommit : fresh[fresh.length - 1];
      await retestUnrunWorkflows(card, next || rec, gh, { runsFor, testSha });
    } catch (err) {
      console.log(`[card-tests] ${card.id}: couldn't record its test state (${scrubSecrets(err.message)})`);
    }
  }
}

// ── A ticket that changes only tests approves itself (17 Nov 2026) ─────────
// Rob: "auto-approve test-only tickets when tests pass". A flaky-test fix
// changes test files and nothing a person can try, yet it sat in Ready for
// Testing until someone ticked it (seven of them for three hours). When
// every file a Ready for Testing ticket's commits changed is a test file and
// its own train tests have PASSED on its commit, it moves to Approved for
// Deployment by itself. Not "not-applicable" (no suite covers it) and not a
// borrowed or running result: `trainTest.state` must be "passed" for the
// card's deployCommit. It does not lock the train (the board's own approval
// does, to close a release): more test fixes may still be building, and a
// lock would hold them for the next release. Deploy to Main stays a click.
//
// A test file: under a test, tests, __tests__ or e2e folder, or named
// *.test.* / *.spec.*. Pure.
const TEST_PATH_RE = /(^|\/)(test|tests|__tests__|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/;
function isTestOnlyChange(paths) {
  const list = (paths || []).filter((p) => typeof p === "string" && p);
  return list.length > 0 && list.every((p) => TEST_PATH_RE.test(p));
}
// → null, or { fields, note } to write. `files` are the paths the card's
// commits changed (null when they could not be read: never approves).
function autoApprovePlan(card, files, nowIso = new Date().toISOString()) {
  if (!card || card.status !== "ready-for-testing" || !card.deployCommit || card.revertRequested) return null;
  const t = card.trainTest;
  if (!t || t.sha !== card.deployCommit || t.state !== "passed") return null;
  if (!isTestOnlyChange(files)) return null;
  return {
    fields: { status: "ready-to-publish", approvedVia: "auto-test-only", approvedAt: nowIso, approvedByEmail: null },
    note: `Approved for deployment automatically: this ticket changes only test files (${files.length} file${files.length === 1 ? "" : "s"}) and its train tests passed on ${String(card.deployCommit).slice(0, 7)}. There is nothing for a person to try. To take it off the release, use Failed testing.`,
  };
}
// A flaky-test ticket the build found already fixed has no commit and nothing
// to deploy (noDeploymentRequired). It waited for a person's "Confirm tested"
// with nothing to test. Only for tickets the flake ledger raised itself.
function autoConfirmNoChangePlan(card) {
  if (!card || card.status !== "ready-for-testing" || card.deployCommit || !card.noDeploymentRequired || card.revertRequested) return null;
  if (card.autoRaised !== true || !card.flakyCaseId) return null;
  return {
    fields: { status: "published-live" },
    note: "Closed automatically: the build found this flaky test already fixed, so there was no change to deploy and nothing for a person to test.",
  };
}
async function sweepAutoApprovals(filesFor = memoByKey(fetchCommitFiles)) {
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "ready-for-testing" } } },
  });
  for (const card of cards) {
    try {
      let plan = autoConfirmNoChangePlan(card);
      if (!plan && card.deployCommit && !card.revertRequested) {
        const shas = [...new Set([...(Array.isArray(card.deployCommits) ? card.deployCommits : []), card.deployCommit].filter(Boolean))];
        const files = [];
        for (const sha of shas) files.push(...(await filesFor(sha)));
        const all = [...new Set(files)];
        // The board reads testOnly to say "approves itself" instead of
        // listing the card under Needs attention while its tests run.
        const testOnly = isTestOnlyChange(all);
        if (card.testOnly !== testOnly) await patchItem(card.id, { testOnly });
        plan = autoApprovePlan(card, all);
      }
      if (!plan) continue;
      const notes = await appendNote(card, plan.note);
      await patchItem(card.id, { ...plan.fields, notes, updatedAt: new Date().toISOString() });
      console.log(`[auto-approve] ${card.id}: ${plan.fields.status}`);
    } catch (err) {
      console.log(`[auto-approve] ${card.id}: ${scrubSecrets(err.message)}`);
    }
  }
}

// ── A test run that never reached a result is started again ──────────────
// A card whose run was cancelled (a timeout, the concurrency group, GitHub
// itself) or never started read "not-run" for good: nothing re-ran it, the
// culprit scan stopped at it, and a person had to approve it "with tests
// acknowledged" (s8kRVURn, 23 Oct 2026: 2h51m). Each workflow is started
// again on the card's own commit, through a throwaway train-retest/<sha>
// branch like the check on main; the branch is deleted once there is a result.
// A restart can be cancelled too (s05W1NfP, 29 Dec 2026), so it is tried up to
// RETEST_MAX times, never while another run is going on that commit, and then
// the card says once what to do. One key per workflow on trainTestReruns,
// replaced in place so the 20-key limit never drops the count:
//   <workflow>@<sha>:retest:<n>:<ms>  started again n times, last at ms
//   <workflow>@<sha>:retested         it reached a result
//   <workflow>@<sha>:retest-spent     gave up, and the card says so
//   <workflow>@<sha>:retest-spent:done  a result came after that (a person's
//                                     re-run): branch deleted, never told twice
// A bare `:retest` (before 30 Dec 2026) is one restart.
const RETEST_MAX = 3;
const retestRef = (sha) => `train-retest/${String(sha).slice(0, 12)}`;
const isRetestKey = (k, workflow, sha) => k.startsWith(`${workflow}@${sha}:retest`);
function retestRecord(card, workflow) {
  const out = { count: 0, atMs: 0, done: false, spent: false };
  for (const k of (card && card.trainTestReruns) || []) {
    if (!isRetestKey(k, workflow, card.deployCommit)) continue;
    const [kind, n, ms] = k.slice(`${workflow}@${card.deployCommit}:`.length).split(":");
    if (kind === "retested") out.done = true;
    else if (kind === "retest-spent") { out.spent = true; out.done = n === "done"; }
    else { out.count = Number(n) || 1; out.atMs = Number(ms) || 0; }
  }
  return out;
}
// Pure: which workflows to start, clean up after, or give up on.
function retestPlan(card, trainTest, nowMs = Date.now()) {
  const sha = card && card.deployCommit;
  const out = { start: [], cleanup: [], giveUp: [] };
  if (!sha || !trainTest || trainTest.sha !== sha || !Array.isArray(trainTest.workflows)) return out;
  for (const w of trainTest.workflows) {
    const rec = retestRecord(card, w.workflow);
    if (w.state === "not-run" && !rec.spent) {
      if (rec.atMs && nowMs - rec.atMs < TRAIN_TEST_START_GRACE_MS) continue; // just started again
      (rec.done || rec.count >= RETEST_MAX ? out.giveUp : out.start).push(w);
    } else if ((rec.count || (rec.spent && !rec.done)) && (w.state === "passed" || w.state === "failed")) out.cleanup.push(w);
  }
  return out;
}
const retestSpentNote = (label) =>
  `Tests never finished: ${label} kept being cancelled.\nNext: open "Tests not run" on this card and choose Re-run all jobs on GitHub.`;

// `testSha`: the commit to test, where a revert after the card's own commit has
// made that one stale (a run on it could not speak for the card).
async function retestUnrunWorkflows(card, trainTest, gh = (args) => run("gh", args), { runsFor = null, nowMs = Date.now(), testSha = card.deployCommit } = {}) {
  const plan = retestPlan(card, trainTest, nowMs);
  if (!plan.start.length && !plan.cleanup.length && !plan.giveUp.length) return;
  const sha = card.deployCommit;
  let keys = card.trainTestReruns || [];
  let notes = null;
  const restarted = new Set();
  const setKey = (w, kind) => { keys = withKey(keys.filter((k) => !isRetestKey(k, w.workflow, sha)), `${w.workflow}@${sha}:${kind}`); };
  for (const w of [...plan.start, ...plan.giveUp]) {
    // Never beside a run already going on this commit: the two would share its
    // concurrency group, and one would cancel the other.
    if (runsFor && (await runsFor(w.workflow, testSha)).some(isLiveRun)) continue;
    if (plan.giveUp.includes(w)) {
      setKey(w, "retest-spent");
      notes = await appendNote(card, retestSpentNote(w.label || w.workflow));
      console.log(`[card-tests] ${card.id}: ${w.workflow} never ran to a result on ${sha.slice(0, 7)} after ${RETEST_MAX} restarts — the card says what to do`);
      continue;
    }
    const n = retestRecord(card, w.workflow).count + 1;
    const started = dispatchOnSha(w.workflow, testSha, gh, retestRef(testSha));
    // A start GitHub refused counts too, or a refusal would repeat for ever.
    setKey(w, `retest:${n}:${nowMs}`);
    restarted.add(w.workflow);
    if (started && n === 1) notes = await appendNote(card, `The ${w.label || w.workflow} never reached a result on this ticket's commit ${sha.slice(0, 7)} (cancelled or never started), so it was started again. Nothing to do.`);
    console.log(`[card-tests] ${card.id}: ${w.workflow} never ran to a result on ${sha.slice(0, 7)} — ${started ? "started it again" : "couldn't start it again"} (${n} of ${RETEST_MAX})`);
  }
  for (const w of plan.cleanup) setKey(w, retestRecord(card, w.workflow).spent ? "retest-spent:done" : "retested");
  if (plan.cleanup.length && !keys.some((k) => k.includes(`@${sha}:retest`) && !/:(retested|retest-spent:done)$/.test(k))) {
    for (const x of new Set([sha, testSha])) {
      try { gh(["api", "-X", "DELETE", `repos/${REPO}/git/refs/heads/${retestRef(x)}`]); } catch { /* already gone */ }
    }
  }
  const before = card.trainTestReruns || [];
  if (!notes && !restarted.size && keys.length === before.length && keys.every((k, i) => k === before[i])) return;
  card.trainTestReruns = keys;
  const fields = { trainTestReruns: keys, ...(notes ? { notes } : {}), ...(notes || restarted.size ? { updatedAt: new Date(nowMs).toISOString() } : {}) };
  if (restarted.size) {
    // The card reads "starting" at once, not "not run" until the next sweep.
    const nowIso = new Date(nowMs).toISOString();
    const workflows = trainTest.workflows.map((w) => (restarted.has(w.workflow) ? trainTestEntry(w, "starting", "", nowIso) : w));
    fields.trainTest = { ...trainTest, workflows, state: worstTrainTestState(workflows.map((w) => w.state)), updatedAt: nowIso };
  }
  await patchItem(card.id, fields);
}

// Which of a train's Ready for Testing cards to tell about a failed run.
// Pure, for test/train-tests.test.js.
//   testRun: the run that speaks for the head (readHeadRun), { headSha, status, conclusion, url } or null
//   head:    the commit that run has to have tested to still count — the
//            branch's head, or (see testedHeadOf) the last commit before a
//            prototype rebuild that changed only generated output
//   cards:   the train's Ready for Testing cards ({ id, testsFailedShas })
// Only a completed, failed run on that commit counts (an older head's
// failure may already be fixed), and each card is told once per head and
// workflow.
function trainTestFailureTargets(testRun, head, cards, workflow = CONSOLE_TEST_WORKFLOW) {
  if (!testRun || !head || testRun.headSha !== head) return [];
  if (String(testRun.status).toLowerCase() !== "completed") return [];
  if (!["failure", "timed_out", "startup_failure"].includes(String(testRun.conclusion).toLowerCase())) return [];
  const key = `${workflow}@${head}`;
  return (cards || []).filter((c) => !(c.testsFailedShas || []).includes(key) && !(workflow === CONSOLE_TEST_WORKFLOW && c.testsFailedSha === head));
}

// The DSP train's head is usually a "Rebuild the hosted prototype" commit
// that dsp-prototype.yml pushed on top of the ticket (with GITHUB_TOKEN, so
// it starts no tests of its own). A run on the ticket's commit still speaks
// for that head when everything since it is generated build output. Pure:
// `changedSince` is the file list between the run's commit and the head
// (null when GitHub says the run's commit isn't behind the head at all).
function testedHeadOf(runSha, head, changedSince) {
  if (!runSha || runSha === head) return head;
  if (!Array.isArray(changedSince) || !changedSince.length) return head;
  return changedSince.every((p) => isGeneratedOutput(p)) ? runSha : head;
}

// What projects/{id}.trainTestsRed should become after reading one test
// workflow's deciding run (readHeadRun). Pure, for test/train-tests.test.js. The field is a
// map keyed by workflow (a project can be red on two at once), each entry
// { sha, url, at }. Returns the new map, or undefined for "no change": a
// failed run on the tested commit sets the entry, a passed one clears it,
// and anything still running (or on a stale commit) leaves it as it was.
function nextTrainTestsRed(current, workflow, testRun, tested, nowIso) {
  const key = workflow.replace(/\.ya?ml$/, "");
  const cur = current && typeof current === "object" ? current : {};
  if (!testRun || !tested || testRun.headSha !== tested) return undefined;
  if (String(testRun.status).toLowerCase() !== "completed") return undefined;
  const conclusion = String(testRun.conclusion).toLowerCase();
  if (["failure", "timed_out", "startup_failure"].includes(conclusion)) {
    if (cur[key] && cur[key].sha === tested) return undefined;
    return { ...cur, [key]: { sha: tested, url: testRun.url || "", at: nowIso } };
  }
  if (conclusion === "success" && cur[key]) {
    const next = { ...cur };
    delete next[key];
    return next;
  }
  return undefined;
}

// Every card on a train, tested or already approved, hears about a red run:
// on 7 Oct 2026 (PR #335) four DSP tickets were approved within minutes of
// landing, before e2e-quick had finished, so a reporter that only read Ready
// for Testing found nobody to tell and Deploy to Main went ahead on a train
// that had been red for 45 minutes. The project also carries the result
// (trainTestsRed), which is what hides Deploy to Main on the board and makes
// approve_deploy_to_main refuse until the train is green again.
// The newest run that actually ran (or is running). GitHub HOLDS a run on a
// bot-pushed PR head as `action_required` — a prototype rebuild commit gets
// one every time — and a held run tested nothing: it is neither a pass nor
// a failure. Taking it as "the newest run" left trainTestsRed set over a
// green train (7 Oct 2026, PR #337), which would have hidden Deploy to Main
// for good. Pure, for test/train-tests.test.js; runs are newest first.
function newestRealRun(runs) {
  return (runs || []).find((r) => r && String(r.conclusion || "").toLowerCase() !== "action_required"
    && !["waiting", "requested", "pending"].includes(String(r.status || "").toLowerCase())) || null;
}
const isRealRun = (r) => !!newestRealRun([r]);
// Going, or queued behind another run of its concurrency group ("pending").
const isLiveRun = (r) => !!r && (String(r.status || "").toLowerCase() === "pending" || (isRealRun(r) && String(r.status || "").toLowerCase() !== "completed"));
// passed, failed, running, or none (cancelled, skipped: it tested nothing).
function runOutcome(r) {
  if (isLiveRun(r)) return "running";
  if (!r || !isRealRun(r)) return "none";
  const concl = String(r.conclusion || "").toLowerCase();
  if (concl === "success") return "passed";
  return ["failure", "timed_out", "startup_failure"].includes(concl) ? "failed" : "none";
}

// ── The one run that speaks for a commit ───────────────────────────────────
// Everything that judges a train reads a workflow's runs through this, so the
// card, trainTestsRed, the deploy gate and the culprit scan always agree. The
// newest CREATED run used to speak, whatever it was: on 29 Dec 2026 a run that
// passed on its second attempt was hidden by a later, cancelled one, and a
// tested ticket read "Tests not run" (s05W1NfPTGO04C51kJq9). Now, among the
// runs on the newest listed commit:
//   1. the newest result decides if it is a pass, unless a failure newer than
//      it is being re-run (withEarlierAttempts: `failedAttemptAt`): then wait
//      for that re-run. A run going for the first time never hides a pass.
//      Newest is by when the attempt started (a re-run keeps its old place in
//      GitHub's list), or the list's own order when a start time is missing;
//   2. else a run still going: wait for it;
//   3. else the failure: a cancelled run never hides it;
//   4. else the newest run, which tested nothing.
// A pass on another commit never counts. Pure, for test/card-test-status.test.js.
function decidingRun(runs) {
  const known = (runs || []).filter((r) => isRealRun(r) || isLiveRun(r));
  if (!known.length) return null;
  const same = known.filter((r) => r.headSha === known[0].headSha);
  const startOf = (r) => Date.parse(r.startedAt || "");
  if (same.every((r) => Number.isFinite(startOf(r)))) same.sort((a, b) => startOf(b) - startOf(a));
  const result = same.find((r) => ["passed", "failed"].includes(runOutcome(r)));
  if (result && runOutcome(result) === "passed") {
    const passedAt = startOf(result);
    const rerunOfNewerFailure = same.find((r) => {
      if (!isLiveRun(r) || typeof r.failedAttemptAt !== "string") return false;
      const failedAt = Date.parse(r.failedAttemptAt);
      return Number.isFinite(failedAt) && Number.isFinite(passedAt) ? failedAt > passedAt : true; // no start time: wait
    });
    return rerunOfNewerFailure || result;
  }
  return same.find(isLiveRun) || result || same[0];
}

// ── Each ticket is judged on a run that did not contain a reverted ticket ───
// ejectRedCulprits sends a ticket back and processRevertFromTrain reverts it
// in the same sweep. The ticket above it on the train had its own test run on
// a commit that still contained the ejected change, so that stale red run was
// the newest evidence and the second ticket was blamed too (9 Oct 2026:
// vzp9BRuK sent back for a run on b7a0d2a, which contained the reverted
// 437e65e; 15 Oct: l4sSqLbA behind sAYCqT0m). A card is therefore judged on
// its own commit plus the commits right after it that are reverts or only
// generated output, minus any run that predates a revert of something at or
// before it.
const revertedShasOf = (message) => [...String(message || "").matchAll(/This reverts commit ([0-9a-f]{7,40})/g)].map((m) => m[1]);
const sameSha = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
const isRevertCommit = (c) => revertedShasOf(c && c.message).length > 0;

// A merge of main into the train (syncTrainWithMain, or a person's).
const isMainMergeCommit = (c) => /^Merge (remote-tracking )?branch '(origin\/)?main'/.test(String((c && c.message) || ""));

// The commits whose run can speak for the card, oldest first, each
// { sha, stale }. `commits`: the train's commits, oldest first,
// { sha, message, generatedOnly }. With opts.mainMerges (a card held for a
// red main — heldForMain), a merge of main right after it counts too: that
// is how the held card is re-judged once main is fixed and the train has
// taken it (mainIsAlsoRed). Any other card is never judged on main's
// changes. Pure, for test/train-eject-after-revert.test.js.
function evidenceCandidates(commits, cardSha, opts = {}) {
  const list = commits || [];
  const start = list.findIndex((c) => c && c.sha === cardSha);
  if (start < 0) return [];
  let end = start;
  while (end + 1 < list.length && (isRevertCommit(list[end + 1]) || list[end + 1].generatedOnly || (opts.mainMerges && isMainMergeCommit(list[end + 1])))) end++;
  const out = [];
  for (let i = start; i <= end; i++) out.push({ sha: list[i].sha, stale: staleAt(list, i) });
  return out;
}

// True when a later commit reverts something at or before index i, so a run
// on list[i] still contained the reverted change.
function staleAt(list, i) {
  for (let j = i + 1; j < list.length; j++) {
    const reverted = revertedShasOf(list[j].message);
    if (reverted.length && list.slice(0, i + 1).some((c) => reverted.some((r) => sameSha(c.sha, r)))) return true;
  }
  return false;
}

// A card whose every candidate is stale (revert(S) on a train B, S, L, M: L
// has only runs that held S) has no evidence of its own, and neither a verdict
// nor a culprit can come from it. Pure.
function onlyStaleEvidence(commits, cardSha) {
  const candidates = evidenceCandidates(commits, cardSha);
  return candidates.length > 0 && candidates.every((c) => c.stale);
}

// The commits after the card's candidates that no revert has made stale, nearest
// first: their runs contained the card and not the reverted change. Pure.
function borrowableShas(commits, cardSha) {
  const list = commits || [];
  const candidates = evidenceCandidates(list, cardSha);
  if (!candidates.length) return [];
  const from = list.findIndex((c) => c && c.sha === candidates[candidates.length - 1].sha) + 1;
  const out = [];
  for (let i = from; i < list.length; i++) if (!staleAt(list, i)) out.push(list[i].sha);
  return out;
}

// The run that judges a card: the deciding run on the newest non-stale
// candidate that has one, or null. A candidate whose runs were all cancelled
// speaks only when no other has a result: a restart runs on the card's own
// commit. `runsBySha`: { [sha]: runs, newest first }.
function cardEvidenceRun(commits, cardSha, runsBySha, opts = {}) {
  const candidates = evidenceCandidates(commits, cardSha, opts).filter((c) => !c.stale);
  let untested = null;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const real = decidingRun((runsBySha || {})[candidates[i].sha]);
    if (real && runOutcome(real) !== "none") return real;
    untested = untested || real;
  }
  return untested;
}

// ── A ticket left with no verdict by a revert is tested again on its own ────
// A card with only stale evidence used to be passed over, and the next red
// run was pinned on the first card above it that had a fresh run. That run
// held the passed-over cards too. On 26 Oct 2026 M3Uysw3u was sent back for
// a failure Lk5ojZ0t had caused, two cards below it: both ran while an
// ejected ticket was still on the branch. Such a card is now tested again on
// its own commit with the reverted changes taken out, on a throwaway
// train-rejudge/<sha> branch, and nobody is blamed until that run has a
// verdict. The card's trainTestReruns carries
// `rejudge@<sha12>:<reverted sha7s>=<commit | none>`; "none" means the commit
// couldn't be built or tested, and the card is passed over as before.
const rejudgeRef = (sha) => `train-rejudge/${String(sha).slice(0, 12)}`;

// The train commits whose revert left the card with only stale runs, newest
// first (the order to revert them in). Pure.
function rejudgeReverts(commits, cardSha) {
  const list = commits || [];
  const at = list.findIndex((c) => c && c.sha === cardSha);
  if (at < 0) return [];
  const out = [];
  for (let j = at + 1; j < list.length; j++) {
    for (const r of revertedShasOf(list[j].message)) {
      const hit = list.slice(0, at + 1).find((c) => sameSha(c.sha, r));
      if (hit && !out.includes(hit.sha)) out.push(hit.sha);
    }
  }
  return out.sort((a, b) => list.findIndex((c) => c.sha === b) - list.findIndex((c) => c.sha === a));
}
const rejudgeKey = (cardSha, reverts) => `rejudge@${String(cardSha).slice(0, 12)}:${reverts.map((s) => s.slice(0, 7)).join("+")}`;

// The re-test commit recorded for the card's current reverts: its sha,
// "none", or null when none has been tried yet. Pure.
function rejudgeShaOf(card, commits) {
  if (!card || !card.deployCommit) return null;
  const reverts = rejudgeReverts(commits, card.deployCommit);
  if (!reverts.length) return null;
  const prefix = `${rejudgeKey(card.deployCommit, reverts)}=`;
  const key = ((card && card.trainTestReruns) || []).find((k) => k.startsWith(prefix));
  return key ? key.slice(prefix.length) : null;
}

// ── Deploy to Main waits for the train's own tests ─────────────────────────
// PR #337 (7 Oct 2026): the last ticket landed at 21:44, the train was
// approved and Deploy to Main clicked while its e2e-quick run was still
// going, the run went red at 21:51, and the deploy opened a PR that parked
// red two minutes later. trainTestsRed (above) can only stop a click once a
// run has FAILED; this gate makes the deploy itself refuse to open a PR
// until the train's required checks have PASSED on the commit it ships, and
// hold — not give up — when they haven't, so a fix pushed to the train
// carries the approved deploy through with nobody clicking again.
//
// Pure, for test/train-tests.test.js. `checks`: one entry per required
// workflow, { workflow, label, run: the deciding run or null, speaksForHead }
// where speaksForHead says that run tested the head being shipped (itself,
// or the commit before a prototype rebuild — testedHeadOf). Returns
// { state: "green" | "pending" | "missing" | "red", workflows: [...] } —
// the worst state wins, red over missing over pending.
function trainTestGate(checks) {
  const rank = { green: 0, pending: 1, missing: 2, red: 3 };
  let state = "green";
  const workflows = [];
  for (const c of checks || []) {
    const r = c.run;
    let st;
    if (!r || !c.speaksForHead) st = "missing";
    else if (String(r.status).toLowerCase() !== "completed") st = "pending";
    else {
      const concl = String(r.conclusion).toLowerCase();
      if (concl === "success") st = "green";
      else if (["failure", "timed_out", "startup_failure"].includes(concl)) st = "red";
      else st = "missing"; // cancelled, skipped, stale: nothing tested this head
    }
    if (st !== "green") workflows.push({ workflow: c.workflow, label: c.label, state: st, url: (r && r.url) || "", sha: (r && r.headSha) || "" });
    if (rank[st] > rank[state]) state = st;
  }
  return { state, workflows };
}

// The run that speaks for a train's head: the deciding run on the head commit
// itself, else (a generated-only head) on the newest listed commit, which
// testedHeadOf then judges. A run still going on the head does not hide one
// that already passed there: the deploy dispatches its own run while the PR's
// run tests the very same code (PR #474, 26 Oct 2026: held ~15 minutes on the
// duplicate). Pure, for test/self-heal.test.js.
function gateRunFor(runs, head) {
  return decidingRun((runs || []).filter((r) => r && r.headSha === head)) || decidingRun(runs);
}

// Reads the gate for a train that checkoutTrain() has fetched. Never throws:
// anything it can't read counts as "missing", and missing tests are started.
function readTrainTestGate(deployBranch) {
  let paths = [];
  try {
    run("git", ["fetch", "origin", "main", "--quiet"]);
    paths = run("git", ["diff", "--name-only", `origin/main...origin/${deployBranch}`]).split("\n").filter(Boolean);
  } catch (err) {
    console.log(`[deploy-train] couldn't diff ${deployBranch} against main (${scrubSecrets(err.message)}) — gating on every train test`);
    paths = TRAIN_TEST_WORKFLOWS.map((t) => `${t.prefix}x`);
  }
  const head = run("git", ["rev-parse", `origin/${deployBranch}`]).trim();
  const checks = trainTestsFor(paths).map((t) => {
    let testRun = null;
    let speaksForHead = false;
    try {
      testRun = readHeadRun(t.workflow, deployBranch, head);
      if (testRun && testRun.headSha === head) speaksForHead = true;
      else if (testRun && testRun.headSha) {
        let ancestor = false;
        try { run("git", ["merge-base", "--is-ancestor", testRun.headSha, head]); ancestor = true; } catch { /* not behind the head */ }
        const since = ancestor ? run("git", ["diff", "--name-only", testRun.headSha, head]).split("\n").filter(Boolean) : null;
        speaksForHead = testedHeadOf(testRun.headSha, head, since) === testRun.headSha;
      }
    } catch (err) {
      console.log(`[deploy-train] couldn't read ${t.workflow} on ${deployBranch} (${scrubSecrets(err.message)})`);
    }
    return { workflow: t.workflow, label: t.label, run: testRun, speaksForHead };
  });
  // `tested`: every workflow this gate judged (all of them green when state is).
  return { head, tested: checks.map((c) => c.workflow), ...trainTestGate(checks) };
}

// ── Auto-eject the ticket that turned the train red ─────────────────────────
// Each ticket's train tests run on its own commit (e2e-quick's per-commit
// dispatch group), so a red train names its culprit: the first ticket whose
// own run failed while everything before it on the train passed. On 8 Oct
// 2026 such a ticket (booking schedule plays-per-day) held five approved
// tickets for an hour until someone noticed. If the culprit is still in
// Ready for Testing — nobody has approved it — this does exactly what a
// person's "Failed testing" click does (back to Backlog + revertRequested,
// so processRevertFromTrain takes its commits off the branch and the train
// is green again) and rebuilds it once with the failing run on its notes.
// An approved culprit is held by the deploy gate — until the deploy itself
// has been clicked and parked red (trainStatus "conflict" with trainCiRedPr):
// then the approval for the release has been given and the only thing
// stopping it is that one ticket, so it is ejected and rebuilt the same way
// and the rest of the train ships (PR #412, 18 Oct 2026: nine approved
// tickets sat behind a red deploy overnight). An approved culprit is only
// ejected with a green commit before it on the train, so a check that is
// red on main itself never sends the train's first ticket back.
// Nor is a red ticket sent back when a later ticket's commit, which carries
// it, has passed: the train is green again from there and ships as one PR.
// On 23 Oct 2026 ticket ByeH6mIkaRqOJjnHu31z changed a line a guard test
// pins, the next ticket updated the pin and passed, and the eject would have
// reverted the first commit from under the second and stalled the train.
//
// Pure, for test/train-tests.test.js.
//   order: the train's commits, oldest first
//   cards: the train's cards ({ id, status, deployCommit })
//   runs:  { [sha]: the deciding run on that commit ({ status, conclusion }) }
//   opts.deployParkedRed: the approved deploy is parked red (see above)
//   opts.skip: Set of deployCommits with no verdict that can't hold the scan
//              (the workflow doesn't run for them, or no re-test is possible)
//   opts.unjudged: Set of deployCommits whose only runs are stale and whose
//              re-test (rejudgeReverts) hasn't reported yet
// Returns the card to eject, or null (nothing red yet, the culprit is
// approved and the deploy isn't parked, or the evidence is incomplete — a
// run still going or missing, or an unjudged card the red run also held).
function pickRedCulprit(order, cards, runs, opts = {}) {
  return scanRedTrain(order, cards, runs, opts).culprit;
}

// pickRedCulprit's scan, plus `unjudged`: the cards a red run held that have
// no verdict of their own (nothing passed between them and it). Nobody is
// blamed until each of those is re-tested. Pure.
function scanRedTrain(order, cards, runs, opts = {}) {
  const at = new Map((order || []).map((sha, i) => [sha, i]));
  const onTrain = (cards || []).filter((c) => c && at.has(c.deployCommit)).sort((a, b) => at.get(a.deployCommit) - at.get(b.deployCommit));
  const none = { culprit: null, unjudged: [] };
  let greenBefore = false;
  let unjudged = [];
  for (const card of onTrain) {
    if (opts.unjudged && opts.unjudged.has(card.deployCommit)) { unjudged.push(card); continue; } // a later green run covers it; a later red one can't be pinned past it
    if (opts.skip && opts.skip.has(card.deployCommit)) continue; // no verdict, and no reason to stop the scan
    const r = (runs || {})[card.deployCommit];
    if (!r || String(r.status).toLowerCase() !== "completed") return none;
    const concl = String(r.conclusion).toLowerCase();
    if (concl === "success") { greenBefore = true; unjudged = []; continue; }
    if (!["failure", "timed_out"].includes(concl)) return none; // cancelled etc.: no verdict on this ticket
    const later = onTrain.slice(onTrain.indexOf(card) + 1).filter((c) => !(opts.skip && opts.skip.has(c.deployCommit)));
    if (later.some((c) => { const lr = (runs || {})[c.deployCommit]; return lr && String(lr.status).toLowerCase() === "completed" && String(lr.conclusion).toLowerCase() === "success"; })) return none; // fixed further up the train
    if (unjudged.length) return { culprit: null, unjudged };
    if (card.status === "ready-for-testing") return { culprit: card, unjudged: [] };
    // Approved: sent back when the deploy is parked red on it with a green
    // ticket before it, or with opts.ejectApproved once every ticket after it
    // has a finished run (none passed, checked above): a later ticket still
    // testing may yet show the train fixed further up, and an approved ticket
    // is not taken off on a guess. The caller proves main green before acting.
    const laterSettled = later.every((c) => { const lr = (runs || {})[c.deployCommit]; return lr && String(lr.status).toLowerCase() === "completed"; });
    return { culprit: (opts.deployParkedRed && greenBefore) || (opts.ejectApproved && laterSettled) ? card : null, unjudged: [] };
  }
  return none;
}

// The card whose passing run already proves main green for this workflow on
// the commit the culprit's run contained: the nearest earlier card on the
// train whose run passed, with no merge of main between that run's commit and
// the culprit's. Both runs then held the same main, so a failure only the
// culprit's run shows is the culprit's (its re-run already ruled out a flake).
// `commits`: the train's commits oldest first ({ sha, message }); `runs`:
// { [deployCommit]: evidence run with headSha }. Returns { card, run } or
// null. Pure, for test/train-base-check.test.js.
function provenGreenMain(commits, cards, runs, culprit) {
  const list = commits || [];
  const at = (sha) => list.findIndex((c) => c && c.sha === sha);
  const own = culprit && runs && runs[culprit.deployCommit];
  const end = Math.max(at(culprit && culprit.deployCommit), own && own.headSha ? at(own.headSha) : -1);
  if (end < 0) return null;
  let best = null;
  for (const c of cards || []) {
    if (!c || !culprit || c.id === culprit.id) continue;
    const r = (runs || {})[c.deployCommit];
    if (trainRunVerdict(r) !== "passed") continue;
    const i = at(r && r.headSha) >= 0 ? at(r.headSha) : at(c.deployCommit); // a re-test commit is off the train: place it at its card
    if (i < 0 || i >= at(culprit.deployCommit)) continue;
    if (!best || i > best.i) best = { i, card: c, run: r };
  }
  if (!best || list.slice(best.i + 1, end + 1).some(isMainMergeCommit)) return null;
  return { card: best.card, run: best.run };
}

// ── A failed train test is re-run once before anyone acts on it ─────────────
// One red run used to be final: on 9 Oct 2026 an HTML-only mock-up change was
// sent back for a timestamp race in ssp-audit-log.test.ts. GitHub counts a
// run's attempts, so "once" needs no field on the card: attempt 1 red is
// re-run, attempt 2 red is real.
//   running: not finished   passed: success
//   rerun:   red on attempt 1   failed: red on attempt 2 or later
//   none:    cancelled, skipped, anything else (no verdict)
// A failure whose re-run was cancelled (withEarlierAttempts) has not been
// settled, whichever attempt failed: it is re-run again, up to RETEST_MAX
// re-runs of that run in all, then it stands (rerunsSpent says when that is no
// reason to send the ticket back).
// Pure, for test/train-rerun.test.js.
function trainRunVerdict(r) {
  if (!r) return "none";
  if (String(r.status).toLowerCase() !== "completed") return "running";
  const concl = String(r.conclusion).toLowerCase();
  if (concl === "success") return "passed";
  if (!["failure", "timed_out", "startup_failure"].includes(concl)) return "none";
  if (r.cancelledAttempt) return r.cancelledAttempt > RETEST_MAX ? "failed" : "rerun";
  return Number(r.attempt || r.run_attempt || 1) >= 2 ? "failed" : "rerun";
}

// The run's re-runs were cancelled and nothing proves the failure is the
// ticket's: no finished re-run confirmed it, or it was kept on the train as an
// unrelated test (keepAndTestAgain). It keeps the train red, but the ticket is
// not sent back for it: the card says once what to do (rerunsSpentNote). Pure.
function rerunsSpent(card, workflow, r) {
  if (!card || !r || !r.cancelledAttempt) return false;
  const kept = `${rerunKey(workflow, card.deployCommit, "triage")}:${r.id}:`;
  return Number(r.attempt || 1) < 2 || (card.trainTestReruns || []).some((k) => k.startsWith(kept));
}
const rerunsSpentNote = (label) =>
  `Tests failed (${label}); the re-run was cancelled.\nNext: open "Tests failed" on this card and re-run the jobs, or use Failed testing.`;

// What to do about the run that judges a card: rerun, eject or wait.
function culpritAction(r) {
  const v = trainRunVerdict(r);
  return v === "rerun" ? "rerun" : v === "failed" ? "eject" : "wait";
}

// Re-runs the failed jobs of one run. Never throws; true when the run is
// re-running (now, or already this sweep), false when gh refused. A run id is
// never re-run twice in one sweep: the culprit and the head run are often the
// same run, and the lookups still show attempt 1 until GitHub catches up.
const trainRunsRerunThisSweep = new Set();
function rerunTrainRun(runId, gh = (args) => run("gh", args)) {
  const id = String(runId);
  if (trainRunsRerunThisSweep.has(id)) return true;
  try {
    gh(["run", "rerun", id, "--repo", REPO, "--failed"]);
    trainRunsRerunThisSweep.add(id);
    return true;
  } catch (err) {
    console.log(`[train-rerun] couldn't re-run ${id} (${scrubSecrets(err.message)})`);
    return false;
  }
}

const rerunKey = (workflow, sha, kind) => `${workflow}@${sha}:${kind}`;
const withKey = (keys, key) => (keys || []).filter((k) => k !== key).concat([key]).slice(-20);
// "Once" is per run: `<workflow>@<sha>:<kind>:<runId>`. Cards stamped before
// that carry the bare `<workflow>@<sha>:<kind>`, which is still read.
const rerunRunKey = (workflow, sha, kind, runId) => `${rerunKey(workflow, sha, kind)}:${runId}`;

// The automation has already re-run this run (new per-run key), or re-ran
// some run on this commit before keys named the run (old key). Pure.
// `rerunIdOf` is what that key names: the run, plus the attempt when its
// re-run was cancelled and it is being re-run again.
const rerunIdOf = (r) => (r.cancelledAttempt ? `${r.id}:${r.cancelledAttempt}` : r.id);
const alreadyRerun = (card, workflow, sha, runId) => {
  // `<runId>:<attempt>`: that attempt was cancelled, and only its own key counts.
  if (String(runId).includes(":")) return ((card && card.trainTestReruns) || []).includes(rerunRunKey(workflow, sha, "rerun", runId));
  const keys = (card && card.trainTestReruns) || [];
  return keys.includes(rerunRunKey(workflow, sha, "rerun", runId)) || keys.includes(rerunKey(workflow, sha, "rerun"));
};

// The failing case, for a note: " (<test> — <assertion>)" or "". Flow 6/9:
// a note names what failed, not only a run URL.
const failedCase = (summary) => (summary ? ` (${summary})` : "");

const rerunNote = (label, sha, url, summary = "", cancelledAttempt = 0) =>
  `The ${label} failed on this ticket's own commit ${sha.slice(0, 7)}${failedCase(summary)} (${url || "no link"}). ` +
  (cancelledAttempt ? `The re-run was cancelled, so it is started again. Nothing to do yet.` : `Re-running it once to rule out a flaky test before anything is sent back. Nothing to do yet.`);

// The card that owns a run's head commit: its deployCommit, its newest
// deployCommits entry, or (as recordCardTrainTests judges it) a later
// generated-only commit that still counts as that card. Pure.
function trainRunOwner(cards, commits, sha) {
  if (!sha) return null;
  const list = cards || [];
  const direct = list.find((c) => c.deployCommit === sha) || list.find((c) => (c.deployCommits || []).slice(-1)[0] === sha);
  if (direct) return direct;
  return list.find((c) => evidenceCandidates(commits, c.deployCommit).some((e) => !e.stale && e.sha === sha)) || null;
}

// The card's own run passed on a later attempt after the automation re-ran
// it (its rerun key is on the card): returns the key to write, or null.
// A person's re-run leaves no key, so it gets no note. Pure.
function flakyPassKey(card, workflow, r) {
  if (trainRunVerdict(r) !== "passed" || Number(r.attempt || 1) < 2 || !r.headSha) return null;
  const keys = card.trainTestReruns || [];
  const perRun = rerunRunKey(workflow, r.headSha, "rerun", r.id);
  if (keys.some((k) => k === perRun || k.startsWith(`${perRun}:`))) { // `:<n>`: its re-run was cancelled and started again
    const flaky = rerunRunKey(workflow, r.headSha, "flaky", r.id);
    return keys.includes(flaky) ? null : flaky;
  }
  if (!keys.includes(rerunKey(workflow, r.headSha, "rerun")) || keys.includes(rerunKey(workflow, r.headSha, "flaky"))) return null;
  return rerunKey(workflow, r.headSha, "flaky");
}

const flakyNote = (label, sha, url, summary = "") =>
  `Passed on re-run: ${label} failed on this ticket's commit ${sha.slice(0, 7)}, then passed when re-run (${summary ? `flaky: ${summary}; ` : ""}${url || "no link"}; attempt 1's log has the failure). ` +
  `Treated as a flaky test, so nothing was sent back. If this ticket touches the failing area it may have made the test flaky; check attempt 1 before approving.`;

const toldAbout = (card, workflow, sha) => (card.testsFailedShas || []).includes(`${workflow}@${sha}`)
  || (workflow === CONSOLE_TEST_WORKFLOW && card.testsFailedSha === sha);

// The notes for a train test that failed (twice) on `sha`, from who owns that
// commit. Pure, for test/train-rerun.test.js.
//   cards:   the train's cards { id, title, deployCommit, deployCommits, testsFailedShas }
//   ownerId: the `Backlog item:` trailer of the commit, for when no card on
//            the train holds it (null for a merge of main or a revert)
//   afterRerun: the run was re-run and failed again
//   spent:   its re-runs were cancelled and it is not sent back (rerunsSpent)
//   summary: the failing case, from the run's log (failureSummaryOf)
//   branch, spell: name the red spell (trainRedSpell.since); with them each
//            bystander's note is keyed, so it gets one note per spell
// Returns [{ id, text, key }]. An owner that has left the train gets no notes:
// its own card already says why. The owner is never asked to act: the
// automation pins the failure (ejectRedCulprits) and sends the ticket back
// itself, and its note says so (Flow 6/9: on 14 Nov 2026 the owner was told
// "If this ticket's change caused it, use Failed testing" while the train sat
// held).
function trainFailureNotes({ workflow, label, sha, url, cards, ownerId = null, afterRerun = false, summary = "", branch = null, spell = null, runId = null, spent = false }) {
  const owns = (c) => c.deployCommit === sha || (c.deployCommits || []).includes(sha);
  const owner = (cards || []).find(owns) || (ownerId ? (cards || []).find((c) => c.id === ownerId) : null);
  if (!owner && ownerId) return [];
  const s7 = sha.slice(0, 7);
  const again = afterRerun ? " (it failed again when re-run)" : "";
  const what = failedCase(summary);
  const targets = (cards || []).filter((c) => !toldAbout(c, workflow, sha));
  const spellKey = branch && spell ? noteKeys.trainRed(branch, spell) : null;
  return targets.map((c) => {
    let text;
    let key = spellKey;
    if (owner && c.id === owner.id) {
      key = noteKeys.trainTest(c.deployCommit || sha, workflow, runId);
      text = spent ? rerunsSpentNote(label) : `The ${label} FAILED on this ticket's own commit ${s7}${again}${what}: ${url}. Deploy to Main is withheld until it is green. ` +
        `The automation checks that the failure is this ticket's (the tickets before it, and main without it) and then sends it back by itself, with the failing test as the rebuild's brief. Nothing to do.`;
    } else if (owner) {
      text = `The train is red: ${label} failed at ${s7}, ${owner.title || "a ticket"} (${owner.id})'s commit, not this ticket's change${what}. Deploy to Main is withheld until it is green. Nothing to do on this ticket; this note is updated when the train is green again.`;
    } else {
      text = `The train is red: ${label} failed at ${s7}, which is not any ticket's own commit (a merge of main or a revert), so it cannot be pinned on one ticket${what}. Deploy to Main is withheld until it is green. ` +
        `Asked to look: whoever approves this project's Deploy to Main (fix the branch, or send back the ticket that caused it). Nothing to do on this ticket otherwise; this note is updated when the train is green again.`;
    }
    return { id: c.id, text, key };
  });
}

// The bystander note that closes a red spell: one line, updated in place on
// the note the spell opened. Pure.
function redSpellEndNote(sinceIso, nowMs, cause) {
  const ms = Math.max(0, nowMs - Date.parse(sinceIso || ""));
  const mins = Number.isFinite(ms) ? Math.round(ms / 60000) : 0;
  const dur = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${Math.max(1, mins)} min`;
  return `Train was red for ${dur}${cause ? ` because of ${cause}` : ""}; green again. Nothing to do on this ticket.`;
}

// ── A ticket is never sent back for a failure main already has ────────────
// 20 Oct 2026, NBQ1scD9GFEr6YbQxSYX (voice-first New item modal): the
// Kanban prototype's kanban-staff-board/ was pushed straight to main with no
// line in START-HERE.md's deploy map, so bt-handover-docs.test.js was red ON
// MAIN — and nobody saw, because main's own run of the console tests only
// started for backlog-tracker/ paths. Each time the ticket landed,
// syncTrainWithMain merged that broken main in first, the ticket's run went
// red, and pickRedCulprit, which only knew the card before it had passed,
// blamed the ticket: sent back, reverted and rebuilt twice for a test it
// never touched, while the rebuild chased the wrong failure. Now, before a
// ticket is sent back, the same workflow is run on the main commit its run
// contained (the merge base). Red there too: the ticket stays where it is,
// with one note saying main is broken; once main is green again the train
// takes main and re-tests it by itself. Green there: sent back as before.
const BASE_CHECK_GIVE_UP_MS = 60 * 60 * 1000;
// The card was held because `workflow` was red on main too (mainIsAlsoRed).
const heldForMain = (card, workflow) => ((card && card.trainTestReruns) || []).some((k) => k.startsWith(`${workflow}@`) && k.endsWith(":base-red"));
const baseCheckRef = (sha) => `train-base/${String(sha).slice(0, 12)}`;
const baseKeyPrefix = (workflow, sha) => `${workflow}@${sha}:base:`;

// What to do about a culprit whose own run failed for good, from the run on
// the main commit it contained. Pure, for test/train-base-check.test.js.
//   baseSha: that main commit ("" when GitHub couldn't say)
//   baseRun: the deciding run of the workflow on baseSha, or null
//   keys:    the culprit's trainTestReruns (a dispatch is `<wf>@<sha>:base:<ms>`)
// Returns { act } — eject, hold (main is red too), wait, dispatch (start the
// run on main) or rerun-base (main red on attempt 1: re-run it once) — and
// for eject a `why`: base-green, no-base or base-never-ran.
function baseCheckAction({ workflow, baseSha, baseRun, keys, nowMs }) {
  if (!baseSha) return { act: "eject", why: "no-base" };
  const v = trainRunVerdict(baseRun);
  if (v === "passed") return { act: "eject", why: "base-green" };
  if (v === "failed") return { act: "hold" };
  if (v === "rerun") return { act: "rerun-base" };
  const prefix = baseKeyPrefix(workflow, baseSha);
  const sent = (keys || []).filter((k) => k.startsWith(prefix)).map((k) => Number(k.slice(prefix.length))).filter(Number.isFinite);
  // A run on main that was started for this check and is still going after
  // the give-up window is stuck (25 Oct 2026: the DSP train waited on one
  // for hours): judge as if it never ran rather than wait for ever.
  if (v === "running") return sent.length && nowMs - Math.max(...sent) >= BASE_CHECK_GIVE_UP_MS ? { act: "eject", why: "base-never-ran" } : { act: "wait" };
  if (!sent.length) return { act: "dispatch" };
  return nowMs - Math.max(...sent) >= BASE_CHECK_GIVE_UP_MS ? { act: "eject", why: "base-never-ran" } : { act: "wait" };
}

// ── A deploy held red by main is resumed when main is fixed ──────────────
// The ticket-level check above has a deploy-level twin. On 21 Oct 2026 a
// workflow reached main without its TRAIN_TEST_WORKFLOWS line, the console
// tests went red on main (0db46cc), and every train that had taken main went
// red with it: DSP's approved deploy was held with "Fix it on
// deploy/dsp-integration", which nobody could, and the gate only re-reads the
// train's own runs, so fixing main did not release it either. Now a held
// deploy whose red tests are red on main too says so, and once main is green
// on them again the train takes main (once per main commit) and re-tests,
// so the approved deploy carries on with nobody clicking.
//
// Pure, for test/train-base-check.test.js.
//   red:      the gate's red workflows ([{ workflow }])
//   onBase:   { [workflow]: trainRunVerdict on the main commit the train contains }
//   onMain:   { [workflow]: { verdict, onTrain } } for the newest run with a
//             verdict on main (decidedMainRun); onTrain says the train already contains that commit
//   mainHead: main's tip now      resyncedTo: the main tip last taken for this
// Returns { mainRed, resync } — resync is the main tip to take, or null.
function heldDeployMainPlan({ red, onBase, onMain, mainHead, resyncedTo }) {
  const list = (red || []).filter((w) => w && w.workflow);
  if (!list.length) return { mainRed: false, resync: null };
  const mainRed = list.every((w) => ["failed", "rerun"].includes((onBase || {})[w.workflow]));
  const fixedOnMain = list.every((w) => {
    const m = (onMain || {})[w.workflow];
    return m && m.verdict === "passed" && !m.onTrain;
  });
  const resync = fixedOnMain && mainHead && mainHead !== resyncedTo ? mainHead : null;
  return { mainRed, resync };
}

const heldDeployMainRedNote = (what, base7) =>
  `Deploy held, nothing merged: ${what}. They fail the same way on main without this train (${base7}), so main is broken, not this train: ` +
  `no ticket needs sending back. Fix main; this train then takes main, re-tests and the approved deploy carries on by itself.`;

// Reads what heldDeployMainPlan needs. Never throws: what it can't read
// counts as unknown, which neither blames main nor resyncs. Judged on runs
// that reached a verdict (a run still going, or cancelled by the next push to
// main, says nothing), and the train's main commit is judged by the newest
// such run at or before it: most main commits have no run of their own.
function decidedMainRun(runs, isAt) {
  return (runs || []).find((r) => ["passed", "failed", "rerun"].includes(trainRunVerdict(r)) && isAt(r.headSha)) || null;
}

function readHeldDeployMainState(deployBranch, head, red, gh = (args) => run("gh", args)) {
  const onBase = {};
  const onMain = {};
  const baseSha = mainBaseOf(head, gh);
  const mainHead = mainHeadSha(gh);
  const ancestor = (a, b) => { try { run("git", ["merge-base", "--is-ancestor", a, b]); return true; } catch { return false; } };
  for (const w of red) {
    try {
      const runs = JSON.parse(gh(["api", `repos/${REPO}/actions/workflows/${w.workflow}/runs?branch=main&per_page=30`,
        "-q", "[.workflow_runs[] | {id, attempt: .run_attempt, headSha: .head_sha, status, conclusion, url: .html_url}]"]) || "[]");
      const latest = decidedMainRun(runs, () => true);
      if (latest) onMain[w.workflow] = { verdict: trainRunVerdict(latest), onTrain: ancestor(latest.headSha, head) };
      const atBase = baseSha ? decidedMainRun(runs, (sha) => sha === baseSha || ancestor(sha, baseSha)) : null;
      if (atBase) onBase[w.workflow] = trainRunVerdict(atBase);
    } catch { /* unknown */ }
  }
  return { baseSha, mainHead, onBase, onMain };
}

// The one line a person needs: which test failed and what it said, from
// `gh run view --log-failed` (lines are "job<TAB>step<TAB>timestamp text").
// Knows node:assert runners (FAIL / not ok + the message under it), vitest
// and Playwright (✘ / × + Error:), and falls back to the failing step's
// name. Pure, for test/train-base-check.test.js. "" when nothing is found.
function failureSummaryFromLog(log) {
  const rows = String(log || "").split("\n").map((line) => {
    const parts = line.split("\t");
    const step = parts.length >= 3 ? parts[1].trim() : "";
    const text = (parts.length >= 3 ? parts.slice(2).join("\t") : line).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(/\x1b\[[0-9;]*m/g, "");
    return { step, text };
  });
  const clip = (t) => (t.length > 240 ? `${t.slice(0, 237)}…` : t);
  const isFail = (t) => /^\s*(FAIL\b|not ok\b|✘|×|✗)/.test(t) && !/^\s*FAIL\s*$/.test(t);
  for (let i = 0; i < rows.length; i++) {
    if (!isFail(rows[i].text)) continue;
    const name = rows[i].text.replace(/^\s*(FAIL|not ok( \d+)?( -)?|✘|×|✗)\s*/, "").replace(/\s+\(\d+(\.\d+)?m?s\)\s*$/, "").trim();
    let why = "";
    for (let j = i + 1; j < Math.min(rows.length, i + 6); j++) {
      const t = rows[j].text.trim();
      if (!t || /^at /.test(t) || /^-+$/.test(t)) continue;
      if (isFail(rows[j].text)) break;
      why = t.replace(/^(AssertionError( \[ERR_ASSERTION\])?|Error):\s*/, "");
      break;
    }
    const where = rows[i].step && !/^(Set up job|Run )?$/.test(rows[i].step) ? `${rows[i].step.replace(/^Run /, "")}: ` : "";
    return clip(`${where}${name}${why && why !== name ? ` — ${why}` : ""}`);
  }
  const err = rows.find((r) => /##\[error\]/.test(r.text) && r.step);
  return err ? clip(`${err.step.replace(/^Run /, "")} failed`) : "";
}

const runFailureLogs = new Map();
// attempt: read that attempt's log (a run that passed on re-run has no failed
// log on its latest attempt; its flaky note names attempt 1's failure).
function failureSummaryOf(runId, gh = (args) => run("gh", args, { maxBuffer: 64 * 1024 * 1024 }), attempt = null) {
  if (!runId) return "";
  const id = String(runId);
  const cacheKey = attempt ? `${id}#${attempt}` : id;
  if (!runFailureLogs.has(cacheKey)) {
    let summary = "";
    try { summary = failureSummaryFromLog(gh(["run", "view", id, "--repo", REPO, ...(attempt ? ["--attempt", String(attempt)] : []), "--log-failed"])); } catch (err) {
      console.log(`[train-eject] couldn't read the failed log of run ${id} (${scrubSecrets(err.message)})`);
    }
    runFailureLogs.set(cacheKey, summary);
  }
  return runFailureLogs.get(cacheKey);
}

// The main commit a train commit contains (its merge base with main). "" on
// any error, which baseCheckAction treats as "no base check".
const fullSha = (out) => { const v = String(out || "").trim(); return /^[0-9a-f]{40}$/.test(v) ? v : ""; };
function mainBaseOf(sha, gh) {
  try { return fullSha(gh(["api", `repos/${REPO}/compare/main...${sha}`, "-q", ".merge_base_commit.sha"])); } catch { return ""; }
}
function mainHeadSha(gh) {
  try { return fullSha(gh(["api", `repos/${REPO}/commits/main`, "-q", ".sha"])); } catch { return ""; }
}

// Starts `workflow` on exactly `sha`: workflow_dispatch takes a ref, so a
// throwaway train-base/<sha> branch is pointed at it (no workflow runs on a
// push there). Never throws.
function dispatchOnSha(workflow, sha, gh, ref = baseCheckRef(sha)) {
  try { gh(["api", "-X", "POST", `repos/${REPO}/git/refs`, "-f", `ref=refs/heads/${ref}`, "-f", `sha=${sha}`]); } catch { /* already there */ }
  try {
    gh(["workflow", "run", workflow, "--repo", REPO, "--ref", ref]);
    return true;
  } catch (err) {
    console.log(`[train-base] couldn't start ${workflow} on ${ref} (${scrubSecrets(err.message)})`);
    return false;
  }
}
function dropBaseRef(sha, gh) {
  try { gh(["api", "-X", "DELETE", `repos/${REPO}/git/refs/heads/${baseCheckRef(sha)}`]); } catch { /* already gone */ }
}

// ── train-base/* refs are deleted once they are done with ──────────────────
// dispatchOnSha() points a throwaway branch at a commit so a workflow can be
// started on exactly that commit. dropBaseRef() removes it when the base
// check is read, but a check nobody read again (the ticket was rebuilt, sent
// back by hand, the train merged) left its branch behind for good: four were
// on origin on 14 Nov 2026, the oldest from 23 Oct. Each automation run now
// deletes every train-base branch whose runs have all finished, and any
// branch older than 24 hours whatever its runs say.
const BASE_REF_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// A branch just created may not have its run listed yet, and a base check
// that has just finished is read by the next sweep: left alone for this long.
const BASE_REF_SETTLE_MS = 10 * 60 * 1000;
// Which train-base branches to delete. Pure, for test/train-base-check.test.js.
// refs: [{ name, runs: [{ status, createdAt }], firstSeenAt }] — firstSeenAt
// is when this sweep first saw the branch (GitHub records no creation time
// for a ref), null on that first sighting.
function baseRefsToPrune(refs, nowMs) {
  const out = [];
  for (const ref of refs || []) {
    const runs = ref.runs || [];
    const times = [...runs.map((r) => Date.parse(r.createdAt)), Date.parse(ref.firstSeenAt)].filter(Number.isFinite);
    const age = times.length ? nowMs - Math.min(...times) : 0;
    if (age > BASE_REF_MAX_AGE_MS) { out.push({ name: ref.name, why: "older than 24 hours" }); continue; }
    const allDone = runs.length > 0 && runs.every((r) => String(r.status || "").toLowerCase() === "completed");
    if (allDone && age > BASE_REF_SETTLE_MS) out.push({ name: ref.name, why: "its run has finished" });
  }
  return out;
}
// Lists the train-base branches with their runs, deletes the finished and the
// old ones, and returns the first-seen map to store for the next run. `seen`
// is that map from the last run ({ "train-base/<sha12>": ISO }). Never throws.
function pruneBaseRefs(gh, seen = {}, nowMs = Date.now()) {
  let names = [];
  try {
    names = JSON.parse(gh(["api", `repos/${REPO}/git/matching-refs/heads/train-base/`, "-q", "[.[].ref]"]) || "[]").map((r) => String(r).replace(/^refs\/heads\//, ""));
  } catch (err) {
    console.log(`[train-base] couldn't list train-base branches (${scrubSecrets(err.message)})`);
    return { deleted: [], seen };
  }
  const refs = names.map((name) => {
    let runs = [];
    // A branch whose runs can't be listed is never treated as finished.
    try { runs = JSON.parse(gh(["api", `repos/${REPO}/actions/runs?branch=${encodeURIComponent(name)}&per_page=30`, "-q", "[.workflow_runs[] | {status: .status, createdAt: .created_at}]"]) || "[]"); } catch { runs = [{ status: "unknown", createdAt: null }]; }
    return { name, runs, firstSeenAt: seen[name] || null };
  });
  const deleted = [];
  for (const { name, why } of baseRefsToPrune(refs, nowMs)) {
    try { gh(["api", "-X", "DELETE", `repos/${REPO}/git/refs/heads/${name}`]); deleted.push(name); console.log(`[train-base] deleted ${name}: ${why}`); }
    catch (err) { console.log(`[train-base] couldn't delete ${name} (${scrubSecrets(err.message)})`); }
  }
  const nextSeen = {};
  for (const name of names) if (!deleted.includes(name)) nextSeen[name] = seen[name] || new Date(nowMs).toISOString();
  return { deleted, seen: nextSeen };
}
// One sweep per automation run. The first-seen map is kept on
// systemStatus/pipeline.trainBaseRefsSeen. Never throws.
async function sweepBaseRefs(gh = (args) => run("gh", args)) {
  try {
    let seen = {};
    const res = await fetch(`${FIRESTORE_BASE}/systemStatus/pipeline`, { headers: await firestoreHeaders() });
    if (res.ok) seen = fdoc((await res.json()).fields || {}).trainBaseRefsSeen || {};
    if (!seen || typeof seen !== "object" || Array.isArray(seen)) seen = {};
    const out = pruneBaseRefs(gh, seen);
    if (JSON.stringify(out.seen) !== JSON.stringify(seen)) {
      await fetch(`${FIRESTORE_BASE}/systemStatus/pipeline?updateMask.fieldPaths=trainBaseRefsSeen`, {
        method: "PATCH", headers: await firestoreHeaders(),
        body: JSON.stringify({ fields: { trainBaseRefsSeen: tv(out.seen) } }),
      });
    }
  } catch (err) {
    console.log(`[train-base] sweep failed: ${scrubSecrets(err.message)}`);
  }
}

// ── Flake ledger: settings/flakyTests (scripts/flaky-ledger.js) ────────────
// A UI case that failed and passed on its retry is in the run's flaky-tests
// artifact. Each automation run reads the artifacts of the train test runs
// that finished since the last one, counts each flake on the ledger, and
// files ONE "Flaky test: <case>" Backlog bug when a case reaches three in
// seven days (never a second while one is open). Never throws: the ledger
// is reporting, and a train is never held for it.
const FLAKY_LEDGER_PROJECT_ID = "oTcLAbnhUUO2S7NkbsuV"; // Backlog Tracker & FAQs
const FLAKY_ARTIFACT_WORKFLOWS = ["firestore-rules-test.yml", "kanban-staff-board-tests.yml"];
const FLAKY_LEDGER_AUTHOR = "flaky-ledger";
// The flakes in one run's flaky-tests artifact(s); [] when it has none.
function readFlakyArtifact(runId, gh) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flaky-"));
  try {
    try { gh(["run", "download", String(runId), "--repo", REPO, "--pattern", "flaky-tests*", "--dir", dir]); } catch { return []; }
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/^flaky-tests.*\.json$/.test(e.name)) files.push(f); } };
    walk(dir);
    return files.flatMap((f) => flakyLedger.flakesFromArtifact(fs.readFileSync(f, "utf8")));
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a temp folder */ }
  }
}
// io: { getLedger, putLedger, listRuns(workflow), readFlakes(runId), openTickets(), createTicket(fields), now() }.
// Returns { runs, flakes, filed } for the log and test/flaky-ledger.test.js.
async function updateFlakyLedger(io) {
  let ledger = (await io.getLedger()) || flakyLedger.emptyLedger();
  if (!Array.isArray(ledger.cases)) ledger = { ...ledger, cases: [] };
  if (!Array.isArray(ledger.processedRuns)) ledger = { ...ledger, processedRuns: [] };
  const now = io.now();
  let changed = false, runs = 0, flakes = 0;
  for (const workflow of FLAKY_ARTIFACT_WORKFLOWS) {
    for (const r of await io.listRuns(workflow)) {
      if (ledger.processedRuns.map(String).includes(String(r.id))) continue;
      const found = await io.readFlakes(r.id);
      const out = flakyLedger.applyRun(ledger, { runId: r.id, runUrl: r.url, flakes: found, now });
      ledger = out.ledger; changed = changed || out.changed; runs += 1; flakes += found.length;
    }
  }
  const filed = [];
  const due = flakyLedger.casesNeedingTicket(ledger, { now, openTickets: await io.openTickets() });
  for (const c of due) {
    const id = await io.createTicket({
      projectId: FLAKY_LEDGER_PROJECT_ID, type: "bug", category: "Backend / Infrastructure", status: "backlog",
      title: flakyLedger.flakyTicketTitle(c.id), desc: flakyLedger.flakyTicketDesc(c, now),
      labels: ["Flaky test"], autoRaised: true, flakyCaseId: c.id, createdVia: FLAKY_LEDGER_AUTHOR,
      notes: [{ author: "backlog-automation", text: `Raised automatically: this case passed only on its retry ${flakyLedger.flakesInWindow(c, now)} times in 7 days. Last run: ${c.lastRunUrl || "not recorded"}`, at: new Date(now).toISOString() }],
      createdAt: new Date(now), updatedAt: new Date(now),
    });
    ledger = { ...ledger, cases: ledger.cases.map((x) => (x.id === c.id ? { ...x, ticketId: id } : x)) };
    filed.push({ caseId: c.id, ticketId: id });
    changed = true;
  }
  if (changed) await io.putLedger({ ...ledger, updatedAt: new Date(now).toISOString() });
  return { runs, flakes, filed };
}
async function getFlakyLedger() {
  const res = await fetch(`${FIRESTORE_BASE}/settings/flakyTests`, { headers: await firestoreHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET settings/flakyTests failed: ${res.status} ${await res.text()}`);
  return fdoc((await res.json()).fields || {});
}
async function putFlakyLedger(ledger) {
  const fields = { cases: ledger.cases, processedRuns: ledger.processedRuns, updatedAt: ledger.updatedAt };
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/settings/flakyTests?${mask}`, { method: "PATCH", headers: await firestoreHeaders(), body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }) });
  if (!res.ok) throw new Error(`PATCH settings/flakyTests failed: ${res.status} ${await res.text()}`);
}
const flakyTicketsOf = (projectId) => runQuery({
  from: [{ collectionId: "backlogItems" }],
  where: { fieldFilter: { field: { fieldPath: "projectId" }, op: "EQUAL", value: { stringValue: projectId } } },
  select: { fields: ["title", "status", "flakyCaseId", "statusEnteredAt", "updatedAt"].map((fieldPath) => ({ fieldPath })) },
});
async function sweepFlakyTests(gh = (args) => run("gh", args)) {
  try {
    const out = await updateFlakyLedger({
      getLedger: getFlakyLedger,
      putLedger: putFlakyLedger,
      // Oldest first, so a case's seenAt order follows the runs.
      listRuns: async (workflow) => {
        try { return JSON.parse(gh(["run", "list", "--repo", REPO, "--workflow", workflow, "--status", "completed", "--limit", "15", "--json", "databaseId,url"]) || "[]").map((r) => ({ id: r.databaseId, url: r.url })).reverse(); } catch { return []; }
      },
      readFlakes: async (runId) => readFlakyArtifact(runId, gh),
      openTickets: () => flakyTicketsOf(FLAKY_LEDGER_PROJECT_ID),
      createTicket: createFixTicket,
      now: () => Date.now(),
    });
    if (out.flakes || out.filed.length) console.log(`[flaky-tests] ${out.flakes} flake(s) from ${out.runs} run(s)${out.filed.length ? `; filed ${out.filed.map((f) => `${f.ticketId} (${f.caseId})`).join(", ")}` : ""}`);
  } catch (err) {
    console.log(`[flaky-tests] failed: ${scrubSecrets(err.message)}`);
  }
}

const baseCheckingNote = (label, sha7, base7) =>
  `The ${label} failed twice on this ticket's commit ${sha7}. Before sending it back, running them on main as it was when this ticket landed (${base7}), without this ticket, to make sure the failure is really this ticket's. Nothing to do yet.`;
const heldForMainNote = (label, base7, url, summary) =>
  `Not sent back: main is broken, not this ticket. The ${label} fail the same way on main without this ticket (${base7}: ${url || "no link"})${summary ? `: ${summary}` : ""}. ` +
  `It stays where it is. Fix main; the train then takes main and re-tests this ticket by itself.`;

// The culprit was going to be sent back; this says whether main is to
// blame instead, and acts on it. Returns { eject: true, why } when the
// culprit must be sent back, { eject: false } when it is held or the check
// is still going.
async function mainIsAlsoRed(t, culprit, r, branch, runsFor, gh, ghLog) {
  const keys = culprit.trainTestReruns || [];
  const evidenceSha = r.headSha || culprit.deployCommit;
  const baseSha = mainBaseOf(evidenceSha, gh);
  const baseRun = baseSha ? decidingRun(await runsFor(t.workflow, baseSha)) : null;
  const step = baseCheckAction({ workflow: t.workflow, baseSha, baseRun, keys, nowMs: Date.now() });
  const save = async (fields) => { await patchItem(culprit.id, { ...fields, updatedAt: new Date().toISOString() }); };
  if (step.act === "eject") {
    if (baseSha && step.why !== "no-base") dropBaseRef(baseSha, gh);
    return { eject: true, why: step.why };
  }
  if (step.act === "wait") return { eject: false };
  if (step.act === "rerun-base") {
    rerunTrainRun(baseRun.id, gh); // a flaky red on main must not hold a ticket either
    return { eject: false };
  }
  if (step.act === "dispatch") {
    if (!dispatchOnSha(t.workflow, baseSha, gh)) return { eject: true, why: "base-never-ran" };
    const notes = await appendNote(culprit, baseCheckingNote(t.label, evidenceSha.slice(0, 7), baseSha.slice(0, 7)), { key: noteKeys.trainTest(culprit.deployCommit, t.workflow, r && r.id) });
    culprit.trainTestReruns = withKey(keys, `${baseKeyPrefix(t.workflow, baseSha)}${Date.now()}`);
    await save({ notes, trainTestReruns: culprit.trainTestReruns });
    console.log(`[train-base] ${branch}: ${t.workflow} red at ${evidenceSha.slice(0, 7)} (${culprit.id}) — checking main at ${baseSha.slice(0, 7)} before sending it back`);
    return { eject: false };
  }
  // hold: main is red without this ticket.
  const heldKey = `${t.workflow}@${baseSha}:base-red`;
  if (!keys.includes(heldKey)) {
    const summary = failureSummaryOf(baseRun.id, ghLog);
    // Not sent back, and not the ticket's fault: recorded, uncounted. Before the
    // note, which a card with no stored send-backs would be read from.
    const held = testRounds.recordSendBack(culprit, { at: new Date(), by: "tests", category: "main is broken", line: `main is broken: ${summary || `${t.label} fail on main too`}`, counted: false, cause: "unrelated-test", action: "carried-on" });
    const notes = await appendNote(culprit, heldForMainNote(t.label, baseSha.slice(0, 7), baseRun.url, summary), { key: noteKeys.trainTest(culprit.deployCommit, t.workflow, r && r.id) });
    culprit.trainTestReruns = withKey(culprit.trainTestReruns, heldKey);
    await save({ notes, trainTestReruns: culprit.trainTestReruns, ...(held || {}) });
    console.log(`[train-base] ${branch}: ${t.workflow} is red on main at ${baseSha.slice(0, 7)} too — ${culprit.id} is not sent back`);
  }
  dropBaseRef(baseSha, gh);
  // Main fixed since? Take it onto the train (once per main commit) and
  // re-test, so the held ticket is judged on the train with the fix.
  const head = mainHeadSha(gh);
  const resyncKey = `${t.workflow}@${head}:resync`;
  if (head && head !== baseSha && !(culprit.trainTestReruns || []).includes(resyncKey)
    && trainRunVerdict(decidingRun(await runsFor(t.workflow, head))) === "passed") {
    culprit.trainTestReruns = withKey(culprit.trainTestReruns, resyncKey);
    let text;
    try {
      const sync = syncTrainWithMain(branch);
      if (sync.kind === "conflict") text = `Main is green again (${head.slice(0, 7)}), but merging it into ${branch} conflicted on ${(sync.paths || []).join(", ") || "some files"}. Merge main into the branch by hand; the tests re-run on the push.`;
      else {
        run("gh", ["workflow", "run", t.workflow, "--repo", REPO, "--ref", branch]);
        text = `Main is green again (${head.slice(0, 7)}). Merged it into ${branch} and re-running the ${t.label} on the train, which re-judges this ticket.`;
      }
    } catch (err) {
      text = `Main is green again (${head.slice(0, 7)}), but taking it onto ${branch} failed (${scrubSecrets(err.message)}). Merge main into the branch by hand.`;
    }
    const notes = await appendNote(culprit, text, { key: noteKeys.trainTest(culprit.deployCommit, t.workflow, r && r.id) });
    await save({ notes, trainTestReruns: culprit.trainTestReruns });
  }
  return { eject: false };
}

async function ejectRedCulprits(runsFor = memoByKey(fetchWorkflowRunsOnSha), filesFor = memoByKey(fetchCommitFiles), gh = (args) => run("gh", args), ghLog = undefined) {
  const ejected = [];
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: { fields: ["projectId", "title", "status", "deployBranch", "deployCommit", "autoRebuilds", "notes", "revertRequested", "trainTestReruns", "testRound", "sendBacks", "sendBackCount", "countedSendBacks"].map((fieldPath) => ({ fieldPath })) },
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "IN", value: { arrayValue: { values: [{ stringValue: "ready-for-testing" }, { stringValue: "ready-to-publish" }] } } } },
  });
  const byBranch = new Map();
  for (const c of cards) {
    if (!c.deployBranch || !c.deployCommit || c.revertRequested) continue;
    if (!byBranch.has(c.deployBranch)) byBranch.set(c.deployBranch, []);
    byBranch.get(c.deployBranch).push(c);
  }
  for (const [branch, trainCards] of byBranch) {
    try {
      const commits = await trainCommitsFor(branch, trainCards.map((c) => c.deployCommit), filesFor);
      const order = commits.map((c) => c.sha);
      for (const t of TRAIN_TEST_WORKFLOWS) {
        const runs = {};
        for (const c of trainCards) {
          const real = decidingRun(await evidenceRunsFor(t.workflow, c, commits, runsFor));
          if (real) runs[c.deployCommit] = real;
        }
        const projectId = (trainCards.find((c) => c.projectId) || {}).projectId || null;
        const trainProject = projectId ? await getProject(projectId).catch(() => null) : null;
        const deployParkedRed = !!trainProject && trainProject.trainStatus === "conflict" && !!Number(trainProject.trainCiRedPr);
        // A card's own run that failed, was re-run by this automation and now
        // passes is shown on the card, not swallowed (it may be the ticket
        // that made the test flaky). Nothing is ejected.
        for (const c of trainCards) {
          const key = flakyPassKey(c, t.workflow, runs[c.deployCommit]);
          if (!key) continue;
          const flakySummary = failureSummaryOf(runs[c.deployCommit].id, ghLog, 1);
          const notes = await appendNote(c, flakyNote(t.label, c.deployCommit, runs[c.deployCommit].url, flakySummary), { key: noteKeys.trainTest(c.deployCommit, t.workflow, runs[c.deployCommit].id) });
          // Recorded as a send-back that does not count (no round, no cap):
          // a flaky red is not the ticket's fault.
          const flaky = testRounds.recordSendBack(c, { at: new Date(), by: "tests", category: "flaky", line: `${t.label} failed, then passed when re-run${flakySummary ? ` (flaky: ${flakySummary})` : ""}`, counted: false, cause: "unrelated-test", action: "carried-on" });
          c.notes = notes;
          c.trainTestReruns = withKey(c.trainTestReruns, key);
          await patchItem(c.id, { notes, trainTestReruns: c.trainTestReruns, ...(flaky || {}), updatedAt: new Date().toISOString() });
          console.log(`[train-rerun] ${branch}: ${t.workflow} passed on re-run at ${c.deployCommit.slice(0, 7)} (${c.id}) — flaky, nothing sent back`);
        }
        // A red the Staff Kanban heal loop owns is fixed forward on the train,
        // not by sending its ticket back (processKanbanE2eHeal).
        if (t.kanban && trainProject && trainProject.kanbanE2e && trainProject.kanbanE2e.owned && trainProject.kanbanE2e.owned[t.workflow]) continue;
        // A card this workflow never runs for (a docs- or faq-only ticket on
        // a console train) has no run, and pickRedCulprit stops at a card
        // with no run — so every ticket after it went unjudged and a red one
        // was never sent back. It is skipped. A card whose only runs held a
        // reverted ticket is re-tested without it (rejudgeCards) and holds
        // the blame until then; skipped only when no re-test is possible.
        const skip = new Set();
        const unjudged = new Set();
        for (const c of trainCards) {
          if (runs[c.deployCommit]) continue;
          let files = null;
          try { files = await filesFor(c.deployCommit); } catch { /* unreadable: it keeps holding the scan */ }
          if (files && files.length && !trainTestsFor(files).some((x) => x.workflow === t.workflow)) { skip.add(c.deployCommit); continue; }
          if (!onlyStaleEvidence(commits, c.deployCommit)) continue;
          (rejudgeShaOf(c, commits) === "none" ? skip : unjudged).add(c.deployCommit);
        }
        // ejectApproved (Flow 6/9): an approved ticket whose own commit failed
        // twice is sent back too, not left holding the release behind a note
        // asking for Failed testing (14 Nov 2026, d49d456). Main is still
        // checked below (provenGreenMain / mainIsAlsoRed) before it goes.
        const scan = scanRedTrain(order, trainCards, runs, { deployParkedRed, skip, unjudged, ejectApproved: true });
        if (scan.unjudged.length) {
          await rejudgeCards(branch, t, scan.unjudged, commits, runsFor, gh);
          continue;
        }
        const culprit = scan.culprit;
        if (!culprit) continue;
        const r = runs[culprit.deployCommit];
        // Kept on the train for an unrelated test, and that run is starting
        // again. Not when that re-run was cancelled: nothing is starting then.
        if (!r.cancelledAttempt && (culprit.trainTestReruns || []).includes(`${rerunKey(t.workflow, culprit.deployCommit, "triage")}:${r.id}:${Number(r.attempt || 1)}`)) continue;
        const action = culpritAction(r);
        const reSha = r.headSha || culprit.deployCommit;
        const reKey = rerunRunKey(t.workflow, reSha, "rerun", rerunIdOf(r));
        const spentKey = rerunRunKey(t.workflow, reSha, "rerun-spent", r.id);
        let rerunCouldNotStart = false;
        if (action === "rerun") {
          if (alreadyRerun(culprit, t.workflow, reSha, rerunIdOf(r))) break; // already re-run; GitHub still shows attempt 1 — wait
          if (rerunTrainRun(r.id, gh)) {
            const notes = await appendNote(culprit, rerunNote(t.label, culprit.deployCommit, r.url, failureSummaryOf(r.id, ghLog), r.cancelledAttempt), { key: noteKeys.trainTest(culprit.deployCommit, t.workflow, r && r.id) });
            culprit.notes = notes;
            culprit.trainTestReruns = withKey((culprit.trainTestReruns || []).filter((k) => k !== spentKey), reKey);
            await patchItem(culprit.id, { notes, trainTestReruns: culprit.trainTestReruns, updatedAt: new Date().toISOString() });
            console.log(`[train-rerun] ${branch}: ${t.workflow} red at ${culprit.deployCommit.slice(0, 7)} (${culprit.id}) — re-running once before acting`);
            break; // this branch waits for the re-run
          }
          rerunCouldNotStart = true; // fall through: send it back as before
        } else if (action === "wait") {
          continue;
        }
        // Every re-run was cancelled (or this one would not start, and the next
        // sweep tries again): said once, and the ticket stays where it is.
        if (rerunsSpent(culprit, t.workflow, r)) {
          if (!(culprit.trainTestReruns || []).includes(spentKey)) {
            culprit.notes = await appendNote(culprit, rerunsSpentNote(t.label), { key: noteKeys.trainTest(culprit.deployCommit, t.workflow, r.id) });
            culprit.trainTestReruns = withKey(culprit.trainTestReruns, spentKey);
            await patchItem(culprit.id, { notes: culprit.notes, trainTestReruns: culprit.trainTestReruns, updatedAt: new Date().toISOString() });
            console.log(`[train-rerun] ${branch}: ${t.workflow} red at ${reSha.slice(0, 7)} (${culprit.id}), its re-run cancelled ${rerunCouldNotStart ? "and refused" : `at attempt ${r.cancelledAttempt}`} — not sent back, the card says what to do`);
          }
          continue;
        }
        // The ticket before it passed this workflow on the same main: main is
        // proven green, so no run on main is needed (it cost 26–38 minutes
        // per send-back, 19–26 Oct 2026). Only a merge of main between the
        // two — the NBQ1 case below — still needs the check.
        const proven = provenGreenMain(commits, trainCards, runs, culprit);
        const base = proven ? { eject: true, why: "train-green" } : await mainIsAlsoRed(t, culprit, r, branch, runsFor, gh, ghLog);
        if (!base.eject) continue;
        const wasApproved = culprit.status === "ready-to-publish";
        const project = culprit.projectId === projectId ? trainProject : await getProject(culprit.projectId).catch(() => null);
        const summary = failureSummaryOf(r.id, ghLog);
        const retested = r.headSha && r.headSha === rejudgeShaOf(culprit, commits)
          ? ` (re-tested without the reverted ${rejudgeReverts(commits, culprit.deployCommit).map((x) => x.slice(0, 7)).join(", ")}, which its earlier runs held)` : "";
        const text = `${t.label} (${t.workflow}) failed on this ticket's own commit ${culprit.deployCommit.slice(0, 7)}${retested} while everything before it on ${branch} passed${
          base.why === "base-green" ? " and main without it passes"
            : base.why === "train-green" ? `, on the same main (${proven.card.id}'s run passed just before it)`
              : base.why === "base-never-ran" ? " (main without it could not be tested)" : ""}: ${r.url || ""}${
          rerunCouldNotStart && !r.cancelledAttempt ? " (the re-run could not start, so this is the first run's result)" : " (it failed again when re-run)"}`;
        // The send-back is recorded now. What happens next is the advisor's
        // decision (handleSendBack), which this same run asks for. No project:
        // nothing to rebuild onto, so nothing to decide either.
        const failedAt = new Date();
        // The same tests pass without this ticket (or main could not be tried),
        // so it is the ticket's: its code, or a document or file it left out.
        const cause = testRounds.testCause(summary);
        const loop = testRounds.recordSendBack(culprit, { at: failedAt, by: "tests", category: "tests", summary: summary || `${t.label} failed`, text, cause });
        const plan = project ? { action: "rebuild", fields: {}, sentence: "" }
          : selfHealPlan(culprit, project, `${summary ? `${summary}\n` : ""}${text}`, { ignoreLock: true });
        const notes = await appendNote(culprit,
          `Sent back automatically (Failed testing [tests]): ${summary ? `Why: ${summary}\n` : ""}${text}. ` +
          (wasApproved ? `It had been approved, but its own commit fails this check, so it is taken off rather than holding the release. ` : "") +
          (plan.action === "rebuild"
            ? `The advisor looks at it first and picks the quickest safe fix. With no decision in ${triage.TRIAGE_TIMEOUT_MS / 60000} minutes its commits come off the train and it is rebuilt, with this failure on its notes.`
            : `Its commits are being reverted off the train so the tickets around it can still ship. ${plan.sentence}`),
          { key: noteKeys.trainTest(culprit.deployCommit, t.workflow, r && r.id) });
        await patchItem(culprit.id, {
          status: "backlog",
          revertRequested: true,
          lastFailureReason: { category: "tests", summary: summary || `${t.label} failed`, text, action: "failed-testing", at: failedAt, cause,
            run: { id: String(r.id), workflow: t.workflow, url: r.url || "", sha: reSha, attempt: Number(r.attempt || 1) }, wasApproved },
          notes,
          updatedAt: new Date().toISOString(),
          ...(loop || {}),
          ...plan.fields,
          ...(plan.action === "rebuild" ? { rebuildAfterRevert: true } : {}),
        });
        ejected.push(culprit.id);
        console.log(`[train-eject] ${branch}: ${culprit.id} turned ${t.workflow} red at ${culprit.deployCommit.slice(0, 7)}${base.why === "train-green" ? " (main proven green by the ticket before it)" : ""} — sent back to Backlog${plan.action === "rebuild" ? ", the advisor is asked first" : ` and off the train, ${plan.action}`}`);
        break; // one ejection per branch per run; the revert runs straight after this sweep
      }
    } catch (err) {
      console.log(`[train-eject] ${branch}: couldn't check for a red culprit (${scrubSecrets(err.message)})`);
    }
  }
  pruneRejudgeRefs(cards.filter((c) => c.deployCommit && !c.revertRequested && !ejected.includes(c.id)).map((c) => c.deployCommit), gh);
  return ejected;
}

// Builds the card's commit with `reverts` taken out, in a throwaway worktree,
// and pushes it to train-rejudge/<sha>. Returns its sha, or null when a
// revert conflicts beyond a document list or the push is refused.
function buildRejudgeCommit(branch, cardSha, reverts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rejudge-"));
  let added = false;
  const who = ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com"];
  try {
    run("git", ["fetch", "origin", branch, "--quiet"]);
    run("git", ["worktree", "add", "--detach", "--quiet", dir, cardSha]);
    added = true;
    for (const sha of reverts) {
      const mainline = parentCount(sha) >= 2 ? ["-m", "1"] : [];
      try {
        run("git", [...who, "revert", "--no-edit", ...mainline, sha], { cwd: dir });
      } catch (err) {
        const docs = tryAutoResolveRevertConflict(conflictedPaths(dir), sha, dir);
        if (!docs.resolved) throw err;
        run("git", [...who, "-c", "core.editor=true", "revert", "--continue"], { cwd: dir });
      }
    }
    const sha = run("git", ["rev-parse", "HEAD"], { cwd: dir });
    run("git", ["push", "--force", "--quiet", "origin", `${sha}:refs/heads/${rejudgeRef(cardSha)}`]);
    return sha;
  } catch (err) {
    console.log(`[train-rejudge] couldn't build ${cardSha.slice(0, 7)} without ${reverts.map((x) => x.slice(0, 7)).join(", ")} (${scrubSecrets(err.message).split("\n")[0]})`);
    return null;
  } finally {
    if (added) { try { run("git", ["worktree", "remove", "--force", dir]); } catch { /* removed below */ } }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp dir */ }
  }
}

// A re-test dispatched this long ago with no run on its commit never started.
const REJUDGE_START_GRACE_MS = 20 * 60 * 1000;

// Starts `t` on each card's re-test commit, building the commit first when
// the card has none for its current reverts. Never throws.
async function rejudgeCards(branch, t, cards, commits, runsFor, gh) {
  for (const card of cards) {
    try {
      const reverts = rejudgeReverts(commits, card.deployCommit);
      if (!reverts.length) continue;
      const key = rejudgeKey(card.deployCommit, reverts);
      let keys = (card.trainTestReruns || []).filter((k) => !k.startsWith(`rejudge@${card.deployCommit.slice(0, 12)}:`) || k.startsWith(`${key}=`));
      let sha = rejudgeShaOf(card, commits);
      let note = null;
      if (!sha) {
        sha = buildRejudgeCommit(branch, card.deployCommit, reverts) || "none";
        keys = withKey(keys, `${key}=${sha}`);
      }
      if (sha !== "none") {
        const started = keys.find((k) => k.startsWith(`${t.workflow}@${sha}:rejudge:`));
        if (!started) {
          if (dispatchOnSha(t.workflow, sha, gh, rejudgeRef(card.deployCommit))) {
            keys = withKey(keys, `${t.workflow}@${sha}:rejudge:${Date.now()}`);
            note = `Every ${t.label} run on this ticket's commit ${card.deployCommit.slice(0, 7)} also held ${reverts.map((x) => x.slice(0, 7)).join(", ")}, since taken off the train, so none of them can judge it. ` +
              `Testing this ticket again without ${reverts.length > 1 ? "those changes" : "that change"} (${sha.slice(0, 7)}); no ticket is sent back until it reports. Nothing to do.`;
            console.log(`[train-rejudge] ${branch}: ${card.id} re-tested without ${reverts.map((x) => x.slice(0, 7)).join(", ")} — ${t.workflow} on ${sha.slice(0, 7)}`);
          } else {
            sha = "none";
          }
        } else if (Date.now() - Number(started.split(":").pop()) > REJUDGE_START_GRACE_MS && !decidingRun(await runsFor(t.workflow, sha))) {
          sha = "none"; // dispatched, never ran
        }
        if (sha === "none") keys = withKey(keys.filter((k) => !k.startsWith(`${key}=`)), `${key}=none`);
      }
      if (sha === "none") {
        console.log(`[train-rejudge] ${branch}: ${card.id} can't be re-tested without ${reverts.map((x) => x.slice(0, 7)).join(", ")} — judged with the tickets above it`);
        note = note || `This ticket's ${t.label} runs all held ${reverts.map((x) => x.slice(0, 7)).join(", ")}, since taken off the train, and it couldn't be tested again without ${reverts.length > 1 ? "those changes" : "that change"}. ` +
          `It is judged together with the tickets above it. Nothing to do.`;
      }
      const same = keys.length === (card.trainTestReruns || []).length && keys.every((k, i) => k === card.trainTestReruns[i]);
      if (same && !note) continue;
      card.trainTestReruns = keys;
      const fields = { trainTestReruns: keys };
      if (note) { fields.notes = await appendNote(card, note); card.notes = fields.notes; fields.updatedAt = new Date().toISOString(); }
      await patchItem(card.id, fields);
    } catch (err) {
      console.log(`[train-rejudge] ${branch}: ${card.id}: ${scrubSecrets(err.message)}`);
    }
  }
}

// Deletes train-rejudge/<sha> branches whose card is no longer on a train.
function pruneRejudgeRefs(liveShas, gh) {
  let refs = [];
  try {
    refs = JSON.parse(gh(["api", `repos/${REPO}/git/matching-refs/heads/train-rejudge/`, "-q", "[.[].ref]"]) || "[]");
  } catch { return; }
  const live = new Set((liveShas || []).map((s) => String(s).slice(0, 12)));
  for (const ref of refs) {
    const name = ref.replace(/^refs\/heads\//, "");
    if (live.has(name.split("/").pop())) continue;
    try { gh(["api", "-X", "DELETE", `repos/${REPO}/git/refs/heads/${name}`]); } catch { /* already gone */ }
  }
}

// ── Self-healing Staff Kanban E2E loop (21 Oct 2026, ticket 6CScTuviK0lxznLl5FNk) ──
// The Staff Kanban suites run on every train that changes backlog-tracker/ or
// kanban-staff-board/ (the `kanban` entries of TRAIN_TEST_WORKFLOWS). When one
// is red (after its single automatic re-run), each failing case is raised as a
// bug ticket — labelled "E2E auto-fix", linked to the case and to the ticket
// that broke it — sent straight to build, and built onto THE SAME TRAIN, not a
// branch of its own. The suite re-runs on the new head and the loop repeats
// until green; a landed fix is approved by the green run, not by a tester.
// Nothing here holds a card or a workflow: only Deploy to Main waits for
// green, as it already did. A case still failing after 3 fixes is flagged for
// Rob on the card and the rest of the train keeps going.
//
// The fix ticket is raised on the TRAIN's project: the pipeline builds every
// ticket onto its own project's train, so that is the only way "the same
// train" holds when another project's change broke a Kanban case. Pure
// decisions are in kanban-e2e-heal.js.
const KANBAN_WORKFLOWS = () => TRAIN_TEST_WORKFLOWS.filter((t) => t.kanban);
const isAncestorOrSame = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  try { run("git", ["merge-base", "--is-ancestor", a, b]); return true; } catch { return false; }
};

async function createFixTicket(fields) {
  const res = await fetch(`${FIRESTORE_BASE}/backlogItems`, {
    method: "POST",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`POST backlogItems failed: ${res.status} ${await res.text()}`);
  return String((await res.json()).name || "").split("/").pop();
}

async function processKanbanE2eHeal() {
  const workflows = KANBAN_WORKFLOWS();
  if (!workflows.length) return;
  // Every branch with a train card or an open fix ticket.
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: { fields: ["projectId", "title", "status", "deployBranch", "deployCommit", "deployCommits", "e2eAutoFix", "flaggedForRob", "revertRequested", "notes"].map((fieldPath) => ({ fieldPath })) },
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "IN", value: { arrayValue: { values: ["backlog", "ready-for-testing", "ready-to-publish"].map((v) => ({ stringValue: v })) } } } },
  });
  const byBranch = new Map();
  for (const c of cards) {
    const branch = c.deployBranch || (c.e2eAutoFix && c.e2eAutoFix.trainBranch);
    if (!branch) continue;
    if (!byBranch.has(branch)) byBranch.set(branch, []);
    byBranch.get(branch).push(c);
  }
  for (const [branch, branchCards] of byBranch) {
    try {
      await healBranch(branch, branchCards, workflows);
    } catch (err) {
      console.log(`[kanban-e2e] ${branch}: ${scrubSecrets(err.message)}`);
    }
  }
}

// What the heal loop makes of the head's run. "rerun" is a re-run still to
// come; a failure no finished re-run confirmed raises no fix ticket either:
// its card says what to do (rerunsSpent). Pure.
function healVerdict(r) {
  const v = trainRunVerdict(r);
  const unconfirmed = !!(r && r.cancelledAttempt) && Number(r.attempt || 1) < 2;
  return v === "passed" ? "passed" : v === "failed" && !unconfirmed ? "failed" : "running";
}

async function healBranch(branch, branchCards, workflows) {
  let head;
  try { run("git", ["fetch", "origin", branch, "main", "--quiet"]); head = run("git", ["rev-parse", `origin/${branch}`]).trim(); }
  catch { return; } // branch gone (train merged)
  const paths = run("git", ["diff", "--name-only", `origin/main...origin/${branch}`]).split("\n").filter(Boolean);
  const needed = trainTestsFor(paths).filter((t) => t.kanban);
  const projectId = (branchCards.find((c) => c.projectId && c.deployBranch === branch) || branchCards.find((c) => c.projectId) || {}).projectId;
  if (!projectId) return;
  const project = await getProject(projectId);
  const fixes = branchCards.filter((c) => c.e2eAutoFix && c.e2eAutoFix.trainBranch === branch).map((c) => ({
    ...c, tested: !!c.deployCommit && isAncestorOrSame(c.deployCommit, head),
  }));
  // Verdict per Kanban workflow on this head. A run for an older head says
  // nothing yet: "running" (the push that moved the head started a new one).
  const verdicts = [];
  const failedRuns = [];
  for (const t of needed) {
    let r = null;
    try {
      r = readHeadRun(t.workflow, branch, head);
    } catch (err) { console.log(`[kanban-e2e] ${branch}: couldn't read ${t.workflow} (${scrubSecrets(err.message)})`); }
    let verdict = "running";
    if (r && r.headSha === head) {
      verdict = healVerdict(r);
    }
    verdicts.push({ workflow: t.workflow, label: t.label, verdict });
    if (verdict === "failed") failedRuns.push({ t, run: r });
  }

  const owned = {};
  for (const { t, run: r } of failedRuns) {
    let log = "";
    try { log = run("gh", ["run", "view", String(r.id), "--repo", REPO, "--log-failed"]); }
    catch (err) { console.log(`[kanban-e2e] ${branch}: couldn't read the ${t.workflow} log (${scrubSecrets(err.message)})`); continue; }
    const { cases, otherFailures } = kanbanHeal.parseFailedCases(log);
    if (!cases.length) continue;
    if (!otherFailures) owned[t.workflow] = head; // all red here is Kanban: the heal owns it, ejectRedCulprits stands down
    const plan = kanbanHeal.planHeal({ failures: cases, fixes, sha: head });
    // Who broke it: the ticket owning the head (or the nearest card commit below it).
    const causeCard = branchCards.find((c) => !c.e2eAutoFix && c.deployBranch === branch && (c.deployCommit === head || (c.deployCommits || []).includes(head)))
      || branchCards.find((c) => !c.e2eAutoFix && c.deployBranch === branch);
    const nowIso = new Date().toISOString();
    for (const { failure, attempt } of plan.raise) {
      const rec = kanbanHeal.autoFixRecord({ failure, trainBranch: branch, trainProjectId: projectId, causedByItemId: causeCard && causeCard.id, workflow: t.workflow, runUrl: r.url, sha: head, attempt });
      const fixId = await createFixTicket({
        projectId, type: "bug", category: "Backend / Infrastructure", status: "backlog",
        title: kanbanHeal.fixTitle(failure), desc: kanbanHeal.fixDescription(rec, { causedByTitle: causeCard && causeCard.title }),
        e2eAutoFix: rec, labels: [kanbanHeal.E2E_AUTO_FIX_LABEL], autoRaised: true,
        createdVia: "e2e-auto-fix", createdByEmail: "e2e-auto-fix@backlog-tracker", updatedByEmail: "e2e-auto-fix@backlog-tracker",
        approvedVia: "E2E auto-fix", approvedAt: nowIso,
        notes: [{ author: "backlog-automation", text: `Raised automatically from ${t.label} on ${branch} (${head.slice(0, 7)}), attempt ${attempt} of ${kanbanHeal.MAX_FIX_ATTEMPTS}. ${r.url || ""}`.trim(), at: nowIso }],
        createdAt: new Date(), updatedAt: new Date(),
      });
      fixes.push({ id: fixId, status: "backlog", e2eAutoFix: rec, tested: false });
      queueBuildRequest(project, fixId);
      if (causeCard) {
        causeCard.notes = await appendNote(causeCard, kanbanHeal.raisedNote(rec, fixId));
        await patchItem(causeCard.id, { notes: causeCard.notes, updatedAt: nowIso });
      }
      console.log(`[kanban-e2e] ${branch}: ${failure.caseId}@${failure.viewport} red at ${head.slice(0, 7)} — raised ${fixId} (attempt ${attempt})`);
    }
    for (const { failure, history } of plan.flag) {
      const last = history[history.length - 1];
      const text = kanbanHeal.flagNote(failure, history);
      for (const target of [last, causeCard].filter(Boolean)) {
        const card = branchCards.find((c) => c.id === target.id) || { id: target.id, notes: [] };
        card.notes = await appendNote(card, text);
        await patchItem(card.id, { notes: card.notes, flaggedForRob: true, updatedAt: nowIso });
        if (target === last) last.flaggedForRob = true;
      }
      console.log(`[kanban-e2e] ${branch}: ${failure.caseId}@${failure.viewport} still red after ${kanbanHeal.MAX_FIX_ATTEMPTS} fixes — flagged for Rob`);
    }
  }

  // A landed fix is approved by a green run on a head that contains it.
  const allPassed = verdicts.length > 0 && verdicts.every((v) => v.verdict === "passed");
  for (const c of fixes) {
    if (!c.tested || !kanbanHeal.shouldAutoApprove(c, { allPassed })) continue;
    await patchItem(c.id, { status: "ready-to-publish", approvedVia: "E2E auto-fix (suite green)", approvedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    c.status = "ready-to-publish";
    console.log(`[kanban-e2e] ${branch}: ${c.id} approved — the suite is green on ${head.slice(0, 7)}`);
  }

  const status = kanbanHeal.kanbanE2eStatus({ verdicts, fixes });
  const prev = project.kanbanE2e || {};
  const next = { state: status.state, healing: status.healing, flagged: status.flagged, detail: status.detail, sha: head, owned };
  if (prev.state !== next.state || prev.healing !== next.healing || prev.flagged !== next.flagged || prev.sha !== next.sha || prev.detail !== next.detail || JSON.stringify(prev.owned || {}) !== JSON.stringify(owned)) {
    await patchProject(projectId, { kanbanE2e: { ...next, updatedAt: new Date().toISOString() } });
  }
}

async function reportTrainTestResults() {
  const commitsOf = new Map();
  const cards = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: { fields: ["projectId", "title", "status", "deployBranch", "deployCommit", "deployCommits", "testsFailedSha", "testsFailedShas", "trainTestReruns", "notes"].map((fieldPath) => ({ fieldPath })) },
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "IN", value: { arrayValue: { values: [{ stringValue: "ready-for-testing" }, { stringValue: "ready-to-publish" }] } } } },
  });
  const byBranch = new Map();
  for (const c of cards) {
    if (!c.deployBranch || !c.deployCommit) continue;
    if (!byBranch.has(c.deployBranch)) byBranch.set(c.deployBranch, []);
    byBranch.get(c.deployBranch).push(c);
  }
  for (const [branch, trainCards] of byBranch) {
    let head;
    try {
      head = run("gh", ["api", `repos/${REPO}/branches/${encodeURIComponent(branch)}`, "-q", ".commit.sha"]);
    } catch (err) {
      console.log(`[train-tests] ${branch}: couldn't read the branch head (${scrubSecrets(err.message)})`);
      continue;
    }
    const projectId = (trainCards.find((c) => c.projectId) || {}).projectId || null;
    let project = null;
    if (projectId) {
      try { project = await getProject(projectId); }
      catch (err) { console.log(`[train-tests] ${branch}: couldn't read project ${projectId} (${scrubSecrets(err.message)})`); }
    }
    let red = project ? (project.trainTestsRed || {}) : null;
    let redChanged = false;
    // The red spell (Flow 6/9): from the first red result to the train being
    // green again. A bystander card gets one note per spell, keyed on its
    // start, updated as the spell goes on and closed with its duration.
    let spell = project && project.trainRedSpell && project.trainRedSpell.since ? { ...project.trainRedSpell } : null;
    let spellChanged = false;
    if (red && !spell && Object.keys(red).length) {
      spell = { since: Object.values(red).map((v) => (v && v.at) || "").filter(Boolean).sort()[0] || new Date().toISOString(), cause: null };
      spellChanged = true;
    }
    // The card a run's head commit belongs to, judged as recordCardTrainTests
    // does. Reads the train's commits once per branch; if it can't, only a
    // card's own commit matches.
    const ownerOfTestedRun = async (br, cardsOnBranch, sha) => {
      if (!commitsOf.has(br)) commitsOf.set(br, await trainCommitsFor(br, cardsOnBranch.map((c) => c.deployCommit)).catch(() => []));
      return trainRunOwner(cardsOnBranch, commitsOf.get(br), sha);
    };
    for (const t of TRAIN_TEST_WORKFLOWS) {
      try {
        const testRun = readHeadRun(t.workflow, branch, head);
        if (!testRun) continue;
        // A first failure on a run that still speaks for the head is re-run
        // once (below, after the staleness check) and treated as still
        // running: trainTestsRed unchanged (the deploy gate already holds on
        // a pending run). If the re-run cannot start, it is judged as before.
        const afterRerun = trainRunVerdict(testRun) === "failed";
        let changedSince = null;
        if (testRun.headSha && testRun.headSha !== head) {
          const cmp = JSON.parse(run("gh", ["api", `repos/${REPO}/compare/${testRun.headSha}...${head}`,
            "-q", "{status: .status, files: [.files[].filename]}"]) || "{}");
          if (cmp.status === "ahead") changedSince = cmp.files || [];
        }
        const tested = testedHeadOf(testRun.headSha, head, changedSince);
        if (trainRunVerdict(testRun) === "rerun" && tested === testRun.headSha) {
          const owner = await ownerOfTestedRun(branch, trainCards, testRun.headSha);
          if (owner && alreadyRerun(owner, t.workflow, testRun.headSha, rerunIdOf(testRun))) continue; // re-run already started; GitHub still shows attempt 1
          if (rerunTrainRun(testRun.id)) {
            console.log(`[train-tests] ${branch}: ${t.workflow} red on ${String(testRun.headSha).slice(0, 7)} — re-running once before reporting`);
            if (!owner) {
              console.log(`[train-tests] ${branch}: no train card owns ${String(testRun.headSha).slice(0, 7)}, so the re-run of ${t.workflow} is on no card`);
            } else {
              const key = rerunRunKey(t.workflow, testRun.headSha, "rerun", rerunIdOf(testRun));
              const spentKey = rerunRunKey(t.workflow, testRun.headSha, "rerun-spent", testRun.id);
              owner.trainTestReruns = withKey((owner.trainTestReruns || []).filter((k) => k !== spentKey), key);
              owner.notes = await appendNote(owner, rerunNote(t.label, testRun.headSha, testRun.url, failureSummaryOf(testRun.id), testRun.cancelledAttempt),
                { key: noteKeys.trainTest(owner.deployCommit || testRun.headSha, t.workflow, testRun.id) });
              await patchItem(owner.id, { notes: owner.notes, trainTestReruns: owner.trainTestReruns, updatedAt: new Date().toISOString() });
            }
            continue;
          }
        }
        if (red) {
          const next = nextTrainTestsRed(red, t.workflow, testRun, tested, new Date().toISOString());
          if (next !== undefined) { red = next; redChanged = true; }
          if (Object.keys(red).length && !spell) { spell = { since: new Date().toISOString(), cause: null }; spellChanged = true; }
        }
        const targets = trainTestFailureTargets(testRun, tested, trainCards, t.workflow);
        let notes_ = [];
        if (targets.length) {
          // Who owns the tested commit decides what each card is told.
          const owns = (c) => c.deployCommit === tested || (c.deployCommits || []).includes(tested);
          let ownerId = null;
          if (!trainCards.some(owns)) {
            try { ownerId = backlogItemIdFromMessage(run("gh", ["api", `repos/${REPO}/commits/${tested}`, "-q", ".commit.message"])); }
            catch (err) { console.log(`[train-tests] ${branch}: couldn't read the owner of ${tested.slice(0, 7)} (${scrubSecrets(err.message)})`); }
          }
          const owner = trainCards.find(owns) || null;
          if (spell && !spell.cause) {
            spell.cause = owner ? (owner.title || owner.id) : `a commit that is no ticket's own (${tested.slice(0, 7)})`;
            spellChanged = true;
          }
          notes_ = trainFailureNotes({ workflow: t.workflow, label: t.label, sha: tested, url: testRun.url, cards: trainCards, ownerId, afterRerun,
            summary: failureSummaryOf(testRun.id), branch, spell: spell && spell.since, runId: testRun.id, spent: rerunsSpent(owner, t.workflow, testRun) });
        }
        for (const n of notes_) {
          const card = trainCards.find((c) => c.id === n.id);
          const notes = await appendNote(card, n.text, { key: n.key });
          card.notes = notes;
          const testsFailedShas = (card.testsFailedShas || []).concat([`${t.workflow}@${tested}`]).slice(-20);
          card.testsFailedShas = testsFailedShas;
          await patchItem(card.id, { notes, testsFailedShas, updatedAt: new Date().toISOString() });
        }
        const targetsCount = notes_.length;
        if (targetsCount) console.log(`[train-tests] ${branch}: ${t.workflow} red on ${tested.slice(0, 7)} — noted on ${targetsCount} card(s)`);
      } catch (err) {
        console.log(`[train-tests] ${branch}: couldn't read the ${t.workflow} result (${scrubSecrets(err.message)})`);
      }
    }
    // Green again: each bystander's spell note is closed in place.
    if (project && red && !Object.keys(red).length && spell) {
      const key = noteKeys.trainRed(branch, spell.since);
      for (const card of trainCards) {
        if (!keyedNote(card, key)) continue;
        try {
          card.notes = await appendNote(card, redSpellEndNote(spell.since, Date.now(), spell.cause), { key });
          await patchItem(card.id, { notes: card.notes, updatedAt: new Date().toISOString() });
        } catch (err) {
          console.log(`[train-tests] ${branch}: couldn't close the red-spell note on ${card.id} (${scrubSecrets(err.message)})`);
        }
      }
      spell = null;
      spellChanged = true;
    }
    if (project && (redChanged || spellChanged)) {
      // A release group's train is one train: every member shows its state.
      await patchTrainProjects(project, {
        ...(redChanged ? { trainTestsRed: Object.keys(red).length ? red : null } : {}),
        ...(spellChanged ? { trainRedSpell: spell } : {}),
        updatedAt: new Date().toISOString(),
      });
      if (redChanged) console.log(`[train-tests] ${branch}: trainTestsRed is now ${Object.keys(red).join(", ") || "clear"}`);
    }
  }
}

// What a rebuild means for whoever reads the card next: the link exists,
// but for a few minutes it still shows the build from before this commit.
// When the rebuild lands, dsp-prototype.yml re-points the card's test link
// at that commit (githack caches a branch URL; a commit URL is immutable).
// The card says so itself (previewState, refreshPreviewBuildStates), so the
// note only points at that line instead of promising a later note.
function rebuildNote(dispatched, sha) {
  if (!dispatched.length) return "";
  return ` The test link serves a built bundle, which is being rebuilt from ${sha.slice(0, 7)} now (${dispatched.join(", ")}). The card shows "Rebuilding test link\u2026" until the bundle includes this commit (usually 1-2 minutes), then "Includes this ticket" — don't fail testing before then.`;
}

function changedPathsBetween(fromRef, toRef) {
  try {
    const out = run("git", ["diff", "--name-only", fromRef, toRef]);
    return out ? out.split("\n").filter(Boolean) : [];
  } catch {
    return [];
  }
}

function prFilePaths(prNumber) {
  try {
    const parsed = JSON.parse(run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "files"]));
    return (parsed.files || []).map((f) => f.path).filter(Boolean);
  } catch (err) {
    console.log(`[deploy-train] couldn't list PR #${prNumber}'s files (${err.message}) — assuming nothing to rebuild`);
    return [];
  }
}

// Mid-merge resolver for a conflict that touches nothing but generated
// build output (see GENERATED_BUILDS). Both sides are a build of source the
// merge is about to combine, so neither is "right"; the branch's own copy
// is kept only so the merge leaves a consistent bundle behind, and the
// build's workflow replaces it from the merged source. Anything else in
// the conflict, and this declines — same contract as
// tryAutoResolveFaqIndexConflict.
//
// "The branch's copy" is HEAD's tree, never the index's stage 2. On 25 Sep
// 2026 both sides had rebuilt the DSP prototype under different hashed
// names, git reported the bundle as a rename/rename conflict, and for that
// shape git writes a two-way content merge WITH conflict markers into both
// renamed paths — and records that marker-laden blob as stages 2 and 3. So
// `git checkout --ours` "succeeded" and kept the markers, `git add` staged
// them, the merge (f361e65, shipped as PR #216) committed a bundle that
// threw `Unexpected token '==='` on load, and the hosted prototype was a
// blank page from 09:37 until a forced rebuild at 21:34. HEAD:<path> is the
// train's real file for anything the train has; anything it doesn't (the
// other side's rename target, the pre-rename path) is dropped; nothing is
// called resolved while any output file still carries a marker; and the
// kept build's stamp is spoiled so the next scheduled run rebuilds from
// the merged source rather than trusting a bundle built before the merge.
function tryAutoResolveGeneratedOutputConflict(conflicted) {
  if (!conflicted.length || !conflicted.every(isGeneratedOutput)) {
    return { resolved: false, detail: `conflicted on ${conflicted.join(", ") || "(unknown files)"}` };
  }
  for (const p of conflicted) {
    let inHead = true;
    try { run("git", ["cat-file", "-e", `HEAD:${p}`]); } catch { inHead = false; }
    try {
      if (inHead) {
        run("git", ["checkout", "HEAD", "--", p]);
        run("git", ["add", "--", p]);
      } else {
        // The other side's hashed asset, or the path both sides renamed
        // away from: not part of the branch's build, so it goes.
        run("git", ["rm", "--quiet", "--force", "--", p]);
      }
    } catch (err) {
      return { resolved: false, detail: `conflicted on ${conflicted.join(", ")} — generated build output, but keeping the branch's copy of ${p} failed (${err.message})` };
    }
  }
  const remaining = conflictedPaths();
  if (remaining.length) {
    return { resolved: false, detail: `conflicted on ${remaining.join(", ")} even after keeping the branch's copy of ${conflicted.join(", ")}` };
  }
  const marked = generatedOutputsWithConflictMarkers();
  if (marked.length) {
    return { resolved: false, detail: `conflicted on ${conflicted.join(", ")} — generated build output, but conflict markers are still inside ${marked.join(", ")} after keeping the branch's copy; leaving the merge for a person rather than committing a broken bundle` };
  }
  invalidateBuildStamps();
  return {
    resolved: true,
    detail: `conflicted only on generated build output (${conflicted.join(", ")}) — kept the branch's copy, which its rebuild workflow regenerates from the merged source, and the merge completed`,
  };
}

// Mid-merge resolver for package.json, the file every ticket that adds a
// test edits on the same few lines (20 Oct 2026). A train had added
// `node ui/mobile-shell.test.mjs` to test:ui while a fix merged straight to
// main added `node dictation.test.mjs` to test:app-boots, the line above.
// Adjacent edits are a conflict to git, so Deploy to Main stopped on
// backlog-tracker/test/package.json — and every further click stopped on it
// again. Both sides only added a command to a script, so the right merge is
// both commands.
//
// A three-way merge of the parsed JSON, key by key: a key only one side
// changed takes that side; a key both changed identically takes either;
// a script both changed is merged as an `&&` chain (each side's added
// commands kept, each side's removed commands dropped). Anything else both
// sides changed differently — a dependency version, the name — declines, so
// a person decides; so does a file either side doesn't have as valid JSON.
// Same { resolved, detail } contract as the resolvers below.
const isPackageJsonPath = (p) => p === "package.json" || p.endsWith("/package.json");
function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function mergeCommandChains(base, ours, theirs) {
  const split = (s) => String(s).split(/\s+&&\s+/).map((c) => c.trim()).filter(Boolean);
  const b = split(base || ""), o = split(ours), t = split(theirs);
  const removedByTheirs = new Set(b.filter((c) => !t.includes(c)));
  const merged = o.filter((c) => !removedByTheirs.has(c));
  t.forEach((c, i) => {
    if (b.includes(c) || merged.includes(c)) return;
    // After the nearest command before it (in their order) that we kept.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = merged.indexOf(t[j]);
      if (k !== -1) { at = k + 1; break; }
    }
    merged.splice(at, 0, c);
  });
  return merged.join(" && ");
}
function mergeJsonThreeWay(base, ours, theirs, keyPath) {
  if (sameJson(ours, theirs)) return { ok: true, value: ours };
  if (sameJson(base, ours)) return { ok: true, value: theirs };
  if (sameJson(base, theirs)) return { ok: true, value: ours };
  if (/^scripts\.[^.]+$/.test(keyPath) && typeof ours === "string" && typeof theirs === "string") {
    return { ok: true, value: mergeCommandChains(base, ours, theirs) };
  }
  if (isPlainObject(ours) && isPlainObject(theirs)) {
    const b = isPlainObject(base) ? base : {};
    const out = {};
    const keys = [...Object.keys(ours), ...Object.keys(theirs).filter((k) => !(k in ours))];
    for (const k of keys) {
      const r = mergeJsonThreeWay(b[k], ours[k], theirs[k], keyPath ? `${keyPath}.${k}` : k);
      if (!r.ok) return r;
      if (r.value !== undefined) out[k] = r.value;
    }
    return { ok: true, value: out };
  }
  return { ok: false, keyPath: keyPath || "(the whole file)" };
}
function tryAutoResolvePackageJsonConflict(conflicted) {
  if (!conflicted.length || !conflicted.every(isPackageJsonPath)) {
    return { resolved: false, detail: `conflicted on ${conflicted.join(", ") || "(unknown files)"}` };
  }
  const show = (stage, p) => {
    try { return execFileSync("git", ["show", `:${stage}:${p}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
    catch { return null; }
  };
  const merges = [];
  for (const p of conflicted) {
    const [baseText, oursText, theirsText] = [1, 2, 3].map((s) => show(s, p));
    let base, ours, theirs;
    try {
      ours = JSON.parse(oursText);
      theirs = JSON.parse(theirsText);
      base = baseText === null ? {} : JSON.parse(baseText);
    } catch (err) {
      return { resolved: false, detail: `conflicted on ${conflicted.join(", ")} — ${p} isn't valid JSON on both sides, so it can't be merged automatically` };
    }
    const r = mergeJsonThreeWay(base, ours, theirs, "");
    if (!r.ok) {
      return { resolved: false, detail: `conflicted on ${conflicted.join(", ")} — both sides changed "${r.keyPath}" in ${p} differently, which needs a person to decide` };
    }
    const indent = (oursText.match(/\n([ \t]+)"/) || [])[1] || "  ";
    let text = JSON.stringify(r.value, null, indent) + (oursText.endsWith("\n") ? "\n" : "");
    // Keep \uXXXX escapes as the file wrote them rather than re-encoding
    // every non-ASCII character as a raw one.
    if (!/[^\x00-\x7f]/.test(oursText)) text = text.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    merges.push([p, text]);
  }
  for (const [p, text] of merges) {
    fs.writeFileSync(path.join(process.cwd(), p), text);
    run("git", ["add", "--", p]);
  }
  return {
    resolved: true,
    detail: `conflicted on ${conflicted.join(", ")} — both sides' changes were combined automatically (scripts merged command by command), and the merge completed`,
  };
}

// The one entry point both places that merge main into a train use
// (syncTrainWithMain before a ticket lands, processDeployTrain at Deploy to
// Main): package.json first, then the FAQ index, then generated build
// output. A merge resolves only if every conflicted path was handled.
// version.js (wPoSOXfp8Em06Vzp3Cz7): every train's deploy bumps the same
// APP_VERSION line, so a train holding a stale bump conflicts with main on it
// (PR #585, 14 Nov 2026: held 90 minutes, approved deploy dropped). A
// conflict confined to that line takes main's file — processDeployTrain
// recomputes the bump from main afterwards — and the merge carries on. Any
// other difference in the file is left for a person.
function tryAutoResolveVersionJsConflict() {
  const show = (stage) => {
    try { return execFileSync("git", ["show", `:${stage}:${VERSION_JS}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
    catch { return null; }
  };
  const resolved = deployQueue.resolveVersionJsConflict(show(2), show(3));
  if (resolved === null) {
    return { resolved: false, detail: `conflicted on ${VERSION_JS} beyond its APP_VERSION line, which needs a person to decide` };
  }
  fs.writeFileSync(path.join(process.cwd(), VERSION_JS), resolved);
  run("git", ["add", "--", VERSION_JS]);
  return { resolved: true, detail: `conflicted on ${VERSION_JS}'s APP_VERSION line only — took main's (the deploy recomputes the bump from main)` };
}

function tryAutoResolveTrainMergeConflict(conflicted) {
  const notes = [];
  if (conflicted.includes(VERSION_JS)) {
    const v = tryAutoResolveVersionJsConflict();
    if (!v.resolved) {
      const others = conflicted.filter((p) => p !== VERSION_JS);
      return { resolved: false, detail: others.length ? `${v.detail}; also conflicted on ${others.join(", ")}` : v.detail };
    }
    notes.push(v.detail);
    conflicted = conflicted.filter((p) => p !== VERSION_JS);
    if (!conflicted.length) return { resolved: true, detail: v.detail };
  }
  // The ownership record: both sides added lines (scripts/ownership-automation.js).
  const recorded = ownershipSteps.resolveRecordConflict(conflicted);
  if (recorded.length) {
    notes.push(`conflicted on the ownership record (${recorded.join(", ")}): merged line by line and regenerated`);
    conflicted = conflicted.filter((p) => !recorded.includes(p));
    if (!conflicted.length) return { resolved: true, detail: notes.join("; ") };
  }
  const pkg = conflicted.filter(isPackageJsonPath);
  if (pkg.length) {
    const r = tryAutoResolvePackageJsonConflict(pkg);
    if (!r.resolved) {
      const others = conflicted.filter((p) => !isPackageJsonPath(p));
      return { resolved: false, detail: others.length ? `${r.detail}; also conflicted on ${others.join(", ")}` : r.detail };
    }
    notes.push(r.detail);
  }
  const rest = conflictedPaths();
  if (!rest.length) return { resolved: true, detail: notes.join("; ") };
  let resolution = tryAutoResolveFaqIndexConflict(rest);
  if (!resolution.resolved && !rest.includes("faq/data/index.json")) {
    resolution = tryAutoResolveGeneratedOutputConflict(rest);
  }
  return { resolved: resolution.resolved, detail: [...notes, resolution.detail].join("; ") };
}

// Tracked files under a generated build's outputs that still carry a merge
// marker: 7 characters for an ordinary conflict, 8 for the rename/rename
// shape. `git grep` exits 1 when nothing matches, which run() turns into a
// throw — that is the "none" answer.
function generatedOutputsWithConflictMarkers() {
  const prefixes = GENERATED_BUILDS.flatMap((b) => b.outputs).filter((dir) => fs.existsSync(path.join(process.cwd(), dir)));
  if (!prefixes.length) return [];
  let out = "";
  try { out = run("git", ["grep", "-l", "-E", "^(<{7,8}|={7,8}|>{7,8})( |$)", "--", ...prefixes]); } catch { return []; }
  return out ? out.split("\n").filter(Boolean) : [];
}

// Rewrites each kept build's build-info.json stamp so its rebuild script
// sees the output as stale (rebuild-prototype.sh compares the recorded
// stamp with a hash of the source tree). Without this, a merge that brought
// no source change of its own left a stamp that still matched, and the
// scheduled rebuild did nothing for twelve hours on 25 Sep 2026.
function invalidateBuildStamps() {
  for (const b of GENERATED_BUILDS) {
    for (const dir of b.outputs) {
      const rel = path.posix.join(dir, "build-info.json");
      const file = path.join(process.cwd(), rel);
      if (!fs.existsSync(file)) continue;
      try {
        const info = JSON.parse(fs.readFileSync(file, "utf8"));
        info.sourceStamp = `rebuild-after-merge:${headSha().slice(0, 7)}`;
        fs.writeFileSync(file, JSON.stringify(info, null, 2) + "\n");
        run("git", ["add", "--", rel]);
      } catch (err) {
        console.log(`[deploy-train] couldn't spoil ${rel}'s build stamp (${err.message}) — the build may not be rebuilt until its source next changes`);
      }
    }
  }
}

// Optional escape hatch for the restriction above: backlog-automation.yml
// mints a short-lived GitHub App installation token (Contents + Workflows
// write, installed on this one repository only — see backlog-tracker/
// README.md → "The workflow-push GitHub App") and passes it in as
// WORKFLOW_PUSH_TOKEN. When it is present, an item whose patchFiles touch
// .github/workflows/ is pushed with THAT token instead of being refused.
//
// A workflow file runs with every repo secret, and patchFiles come from
// the Notify Claude Routine, which builds them from card text anyone on
// the editor list can write — a prompt-injection surface. So the token is
// used for nothing but the branch push of such an item, and only after
// workflowChangeProblems() has checked that the change can't run itself:
// no new workflow files, no deletions, and each touched workflow's `on:`
// trigger block identical (ignoring comments/blank lines) to main's.
// Every workflow in this repo fires only on main, a schedule, or an
// explicit dispatch, so a branch push — which, unlike a GITHUB_TOKEN push,
// DOES trigger `on: push` workflows — can never execute the pushed file.
// The merge is then a human's job (processMergePr refuses it), so nothing
// under .github/workflows/ reaches main without a person reading the diff.
const WORKFLOW_PUSH_TOKEN = (process.env.WORKFLOW_PUSH_TOKEN || "").trim();

function triggerBlock(yamlText) {
  const lines = String(yamlText).split("\n");
  const out = [];
  let inOn = false;
  for (const raw of lines) {
    const line = raw.replace(/\s+#.*$/, "").replace(/\r$/, "");
    if (/^on:/.test(line)) { inOn = true; out.push(line.trim()); continue; }
    if (inOn && /^[A-Za-z_][\w-]*:/.test(line)) break; // next top-level key
    if (inOn && line.trim() && !line.trim().startsWith("#")) out.push(line.trimEnd());
  }
  return out.join("\n");
}

function workflowChangeProblems(patchFiles) {
  const problems = [];
  for (const f of patchFiles || []) {
    if (!f || typeof f.path !== "string" || !f.path.startsWith(WORKFLOW_PATH_PREFIX)) continue;
    let onMain = null;
    try { onMain = run("git", ["show", `origin/main:${f.path}`]); } catch { onMain = null; }
    if (onMain === null) { problems.push(`${f.path}: new workflow files can't be added by the pipeline`); continue; }
    if (f.content === null || f.content === undefined) { problems.push(`${f.path}: workflow files can't be deleted by the pipeline`); continue; }
    if (triggerBlock(onMain) !== triggerBlock(f.content)) problems.push(`${f.path}: its \`on:\` trigger block differs from main's`);
  }
  return problems;
}

// Pushes with the App token via git's own config environment rather than
// a token-bearing URL or -c argument: execFileSync puts the full argument
// list in its error message, and those messages end up on the card
// (recordAttemptFailure), so the token must never be an argument.
//
// `force` is opt-in and used only for a branch this script owns outright (a
// per-item revert branch). The integration branch is shared history that
// other tickets' commits live on, so its pushes are never forced.
function pushWithWorkflowToken(branch, { force = false } = {}) {
  const basic = Buffer.from(`x-access-token:${WORKFLOW_PUSH_TOKEN}`).toString("base64");
  run("git", ["push", "-u", "origin", branch, ...(force ? ["--force"] : []), "--quiet"], {
    env: {
      ...process.env,
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader", GIT_CONFIG_VALUE_0: "",
      GIT_CONFIG_KEY_1: "http.https://github.com/.extraheader", GIT_CONFIG_VALUE_1: `AUTHORIZATION: basic ${basic}`,
    },
  });
}

function scrubSecrets(text) {
  let out = String(text);
  if (WORKFLOW_PUSH_TOKEN) out = out.split(WORKFLOW_PUSH_TOKEN).join("***");
  return out;
}

// How many consecutive failed attempts an item gets before this job stops
// retrying it and hands it back to a human. Transient failures (a network
// blip, a GitHub 5xx, a runner hiccup) genuinely do succeed on the next
// tick, so retrying is right; retrying *forever* is what turned a permanent
// failure into an invisible one.
const MAX_PATCH_ATTEMPTS = 5;

// Records a failed attempt on the item itself. The note is written on the
// first failure (so the reason is visible immediately, not after 5 more
// minutes) and again on the attempt that gives up; in between it just
// counts, so a flaky run can't bury the card under a note per tick.
// Generalized over every flag-driven step: the patch-apply path
// (attemptsField: "patchAttempts", readyField: "patchReady", the default),
// the legacy merge path ("mergeAttempts"/"mergeReady"), the post-live
// revert ("revertAttempts"/"revertReady") and the train revert
// ("trainRevertAttempts"/"revertRequested", the one that never clears its
// flag — see clearReadyOnGiveUp) — same shape of bug every way:
// a transient failure (a network blip, a GitHub 5xx) genuinely does
// succeed on a later run, but retrying it forever with nothing recorded on
// the card is how a permanent failure hides for hours with no visible
// reason. The merge path used to just console.error a failed `gh pr merge`
// and leave the card at Approved for Deployment showing "Waiting for
// Notify Claude — Deploy" forever (yLzaj00wwFI5qxjOGbRe) — this gives it
// the exact same note-then-give-up treatment the patch path already had.
async function recordAttemptFailure(item, err, { attemptsField = "patchAttempts", readyField = "patchReady", verb = "open a PR for", clearReadyOnGiveUp = true } = {}) {
  const attempts = (Number(item[attemptsField]) || 0) + 1;
  const reason = scrubSecrets(err instanceof Error ? (err.message || String(err)) : String(err));
  const giveUp = attempts >= MAX_PATCH_ATTEMPTS;
  const fields = { [attemptsField]: attempts, updatedAt: new Date().toISOString() };

  // Noted on the first failure (so the reason is visible immediately) and
  // again on the attempt that gives up — `=== MAX`, not `>= MAX`, because a
  // flag that is deliberately never cleared (see clearReadyOnGiveUp) would
  // otherwise add a near-identical note on every tick forever.
  if (attempts === 1 || attempts === MAX_PATCH_ATTEMPTS) {
    const text = giveUp
      ? (clearReadyOnGiveUp
          ? `Gave up after ${attempts} failed attempts to ${verb} this item. ${readyField} has been cleared so the job stops retrying; the work packaged on the card is untouched. Last error:\n\n${reason}`
          : `${attempts} failed attempts to ${verb} this item. ${readyField} is deliberately LEFT SET — clearing it would silently accept a state the pipeline treats as unsafe — so the job keeps retrying quietly, without adding another note. A human needs to look. Last error:\n\n${reason}`)
      : `Attempt ${attempts} to ${verb} this item failed; it will be retried on the next run (up to ${MAX_PATCH_ATTEMPTS}). Error:\n\n${reason}`;
    fields.notes = await appendNote(item, text);
  }
  if (giveUp && clearReadyOnGiveUp) fields[readyField] = false;

  await patchItem(item.id, fields);
  console.error(`[${readyField}] ${item.id}: attempt ${attempts}/${MAX_PATCH_ATTEMPTS} failed${giveUp ? (clearReadyOnGiveUp ? ` — giving up, ${readyField} cleared` : ` — still retrying, ${readyField} left set`) : ""}: ${reason}`);
}

// Builds a rawcdn.githack.com preview link for the ref (a commit sha, or a
// branch name for the odd caller that has no commit to pin to yet) a PR was
// just opened from, so a Ready for Testing card is testable the moment it
// arrives instead of sitting with no way to look at it until someone sets
// previewUrl by hand (AfOWSFNfos2BZRpDeph1). BOTH githack hosts cache a
// BRANCH URL indefinitely, confirmed twice: 22 Sep 2026 on the DSP project
// (index.html refreshed within minutes, but the fixed-path
// `demo/api-snapshot.json` behind it kept serving a day-old capture across
// several pushes) and again 25 Sep 2026 on this very project (mIHraVz8fQXRe
// 549UYD1 — commit 7b09a4b changed faq/css/faq.css and the branch URL was
// STILL serving the pre-change file 20 minutes later, while the commit-sha
// URL for the same file was correct immediately). A tester following a
// stale branch link sees no change and fails a correct ticket — the cause
// of three false "Failed testing" rounds on the DSP project alone. There is
// no page plain enough to be exempt from this: **every previewUrl this
// pipeline generates is pinned to a commit sha, never a branch name** — see
// processApplyPatch, which passes this item's own just-made commit, and
// repointTrainPreviewUrls, which keeps every other in-flight card on the
// same train pointed at the branch's current head as later tickets land on
// it. The DSP project's own rebuild-then-relink step
// (dsp-integration/scripts/board-tickets.mjs --relink-prototype) is one
// instance of this same rule for its checked-in build bundle, not a special
// case of it.
//
// "Most relevant changed page" is necessarily a guess — there's no
// metadata saying which patched file is the one to look at — so this picks
// the shortest surviving .html path (a page nearer a project's own root is
// more likely to be the thing that changed, and it's at least a stable,
// deterministic choice) and excludes anything under functions/, which is
// never directly viewable as a page. Falls back to the PR URL itself for
// anything that can't be githack'd directly (no .html touched at all —
// e.g. a Cloud Function-only change), same fallback the card's own manual
// "Set test link" flow already documents — on the train that fallback is a
// link to the integration branch itself (trainTreeUrl), since there is no
// single commit to pin a no-page change to and the branch is at least never
// wrong about which commits it contains, only slow to reflect them.
//
// A ticket with NO front-end change gets no link at all — guessPreviewUrl
// returns null and the card shows no "Test this" CTA (there is nothing
// visual to click into). Front-end means a page or its assets (isFrontEndPath):
// back-end code, scripts, tests, docs, FAQ content data and workflows are not.
// fallbackUrl is kept only for call-site compatibility and is ignored.
const FRONT_END_EXT = /\.(html?|css|scss|js|mjs|jsx|ts|tsx|vue|svg|png|jpe?g|gif|webp|ico|woff2?)$/i;
const NON_FRONT_END_DIR = /(^|\/)(functions|scripts|test|tests|__tests__|docs|\.github|node_modules|data)\//;
function isFrontEndPath(p) {
  return FRONT_END_EXT.test(p) && !NON_FRONT_END_DIR.test(p) && !/\.(test|spec)\.[a-z]+$/i.test(p);
}

function guessPreviewUrl(patchFiles, ref, fallbackUrl) { // eslint-disable-line no-unused-vars
  const changed = (patchFiles || [])
    .filter((f) => f && typeof f.path === "string" && f.content !== null && f.content !== undefined)
    .map((f) => f.path)
    .filter(isFrontEndPath);

  // A changed page is the best answer: it IS the thing to look at.
  const htmlPaths = changed.filter((p) => p.endsWith(".html"));
  if (htmlPaths.length) {
    const page = htmlPaths.sort((a, b) => a.length - b.length)[0];
    return `https://rawcdn.githack.com/${REPO}/${ref}/${page}`;
  }

  // No page changed, but a stylesheet or script did — so there IS a page
  // that renders the change, it just isn't in patchFiles. Find the page
  // those assets belong to: the nearest index.html above them.
  //
  // Without this, a CSS-only ticket got the bare fallback below — a GitHub
  // source listing, which cannot show the change at all. That is not
  // hypothetical: the first ticket to go through the train
  // (iaX9egVd8k8gFOd27LCn, "Triple the PH Agent Console logo") touched only
  // styles.css, so its "Test this ->" button opened a directory of files and
  // there was no way to see whether the logo was actually bigger.
  const pages = changed.map(nearestPageFor).filter(Boolean);
  if (pages.length) {
    const page = pages.sort((a, b) => a.length - b.length)[0];
    return `https://rawcdn.githack.com/${REPO}/${ref}/${page}`;
  }

  return null;
}

// Walks up from a changed file looking for the index.html that renders it,
// reading the branch as it is actually checked out (this runs after
// applyPatchFiles, on the integration branch). Deliberately stops before the
// repository root: a change under scripts/ or functions/ has no page, and
// the repo-root index.html — an unrelated static site — would be a
// confidently wrong answer rather than an honest "no preview".
function nearestPageFor(filePath) {
  let dir = path.dirname(filePath);
  while (dir && dir !== "." && dir !== path.sep) {
    const candidate = `${dir}/index.html`;
    if (fs.existsSync(path.join(process.cwd(), candidate)) && !isBundlerTemplate(candidate)) return candidate;
    // A bundler's own index.html is not a page, but the build it produces
    // usually sits beside the source it was built from.
    for (const built of [`${dir}/prototype/index.html`, `${dir}/dist/index.html`]) {
      if (fs.existsSync(path.join(process.cwd(), built))) return built;
    }
    dir = path.dirname(dir);
  }
  return null;
}

// An index.html that loads a source module — Vite's `<script type="module"
// src="/src/main.tsx">` and friends — is a build input, not something a
// static host can serve: opened from githack it is a blank page with a 404
// in the console. Before this check, a ticket touching
// dsp-integration/apps/admin/src/… got exactly that as its "Test this ->"
// link (xvb2ZtHQoMvdrtKIL3hN, 22 Sep), because apps/admin/index.html is the
// nearest index.html above the change and it exists. The built bundle two
// directories up was the real answer.
function isBundlerTemplate(candidate) {
  try {
    const html = fs.readFileSync(path.join(process.cwd(), candidate), "utf8");
    return /<script[^>]+src=["'](\.?\/)?src\//i.test(html);
  } catch {
    return false; // unreadable: treat it as an ordinary page, as before
  }
}

// The two shapes guessPreviewUrl ever produces. Distinguishing "this
// pipeline generated it" from "a human typed a custom link into Set test
// link" is what lets a re-patch safely refresh its own stale commit-pinned
// link (mIHraVz8fQXRe549UYD1) without ever overwriting a deliberate human
// choice — the same distinction the old `/${deployBranch}/`-substring check
// used to make, before every link here was pinned to a branch and that
// check could no longer tell the two apart.
const GITHACK_PREFIX = `https://rawcdn.githack.com/${REPO}/`;
const TRAIN_TREE_PREFIX = `https://github.com/${REPO}/tree/`;
function isAutoGeneratedPreviewUrl(url) {
  return typeof url === "string" && (url.startsWith(GITHACK_PREFIX) || url.startsWith(TRAIN_TREE_PREFIX));
}

// Swaps the ref (branch name or commit sha) out of a previewUrl this
// pipeline generated, keeping whatever page path followed it. Used to keep
// every OTHER in-flight card on a train honest about the branch's current
// head each time a new ticket's commit lands — see repointTrainPreviewUrls.
function repointPreviewUrlRef(url, newRef) {
  if (url.startsWith(GITHACK_PREFIX)) {
    const rest = url.slice(GITHACK_PREFIX.length);
    const slash = rest.indexOf("/");
    if (slash === -1) return url; // no page path to keep — leave it alone
    return `${GITHACK_PREFIX}${newRef}${rest.slice(slash)}`;
  }
  if (url.startsWith(TRAIN_TREE_PREFIX)) return `${TRAIN_TREE_PREFIX}${newRef}`;
  return url;
}

// ── A card's own test page: previewPath (CymrwmmCMCRjgkQ1adWb, 4 Dec 2026) ──
// guessPreviewUrl can only name a changed page. When that page is shared — a
// walkthrough that shows Telco unless it is given ?ind=<industry>, a review
// page, a prototype with a route — the guess opens the right file in the
// wrong state: on 4 Dec 2026 eight PH Website voiceover tickets (telco,
// pharmacy, … banking) all got .../tour/tour.html with no query and every one
// showed Telco. So a card can carry its own page:
//
//   previewPath  repo-relative path plus any ?query / #fragment, e.g.
//                "ph-website/review/index.html?ind=banking". A build session
//                hands it back with its patch (ROUTINE_INSTRUCTIONS.md → step
//                4); processApplyPatch pins it to the ticket's commit, and
//                repointTrainPreviewUrls keeps it and changes only the sha.
//
// A link set by hand or by a build session is never replaced by a guess on a
// later landing. Every link the pipeline writes records its page (path plus
// query, sha stripped) as previewLinkedPath, so a link whose page no longer
// matches it was changed since — by "Set test link", dsp-board.yml's
// `preview` input or a person's agent. explicitPreviewPath() decides, in this
// order:
//   (1) a githack link whose page differs from previewLinkedPath: someone
//       changed it after the pipeline last wrote it, so it wins, even over
//       an older previewPath (the newest deliberate choice is the link);
//   (2) the card's previewPath (a build session's hand-back, or a verdict a
//       previous landing wrote down);
//   (3) a githack link carrying a ?query or #fragment — guessPreviewUrl never
//       makes one, so a person or a session set it (the eight hand-corrected
//       PH Website cards are this shape, written before previewLinkedPath
//       existed).
// Whatever wins is written onto the card as previewPath (and as
// previewLinkedPath), so the verdict sticks. A non-githack link a person
// typed is kept exactly as it is, as before. Still re-guessed, as always: a
// hand-set githack link with no query whose page equals the recorded one, and
// an old hand-set githack link with no query and no page on record.
const PREVIEW_PATH_MAX = 500;

// The path (with query/fragment) after a githack link's ref, or null.
function githackPagePath(url) {
  if (typeof url !== "string" || !url.startsWith(GITHACK_PREFIX)) return null;
  const rest = url.slice(GITHACK_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  return rest.slice(slash + 1) || null;
}

// A previewPath as the card or a build session wrote it, made safe to put in
// a URL, or null. Accepts a whole githack link too (its page is taken). No
// scheme, no "..", no whitespace; a leading "/" is dropped.
function normalisePreviewPath(value) {
  if (typeof value !== "string") return null;
  let s = value.trim();
  const fromLink = githackPagePath(s);
  if (fromLink) s = fromLink;
  s = s.replace(/^\/+/, "");
  if (!s || s.length > PREVIEW_PATH_MAX || /\s/.test(s) || /^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  const page = s.split(/[?#]/)[0];
  if (!page || !/^[A-Za-z0-9._~@%+\-/]+$/.test(page)) return null;
  if (page.split("/").some((seg) => seg === ".." || seg === ".")) return null;
  return s;
}

// The page a card's link must keep on every landing, or null when the
// pipeline may guess. See the block comment above for (1), (2) and (3).
function explicitPreviewPath(item) {
  if (!item) return null;
  const own = normalisePreviewPath(item.previewPath);
  const current = githackPagePath(item.previewUrl);
  const linked = typeof item.previewLinkedPath === "string" && item.previewLinkedPath ? item.previewLinkedPath : "";
  if (current && linked && current !== linked) {
    const changed = normalisePreviewPath(current);
    if (changed) return changed;
  }
  if (own) return own;
  if (current && /[?#]/.test(current)) return normalisePreviewPath(current);
  return null;
}

// The test link a landing writes for `item`, pinned to `ref`, plus the
// bookkeeping fields that go with it: previewPath when the link is explicit
// (so the verdict sticks), and always previewLinkedPath, the page the
// pipeline wrote, so a later hand edit can be told from it.
function previewForLanding(item, patchFiles, ref, fallbackUrl) {
  // A person's own non-githack link: kept exactly as it is, as before.
  if (item && item.previewUrl && !isAutoGeneratedPreviewUrl(item.previewUrl)) {
    return { previewUrl: item.previewUrl, fields: {} };
  }
  const explicit = explicitPreviewPath(item);
  if (explicit) {
    return { previewUrl: `${GITHACK_PREFIX}${ref}/${explicit}`, fields: { previewPath: explicit, previewLinkedPath: explicit } };
  }
  const guessed = guessPreviewUrl(patchFiles, ref, fallbackUrl);
  return { previewUrl: guessed, fields: { previewLinkedPath: githackPagePath(guessed) } };
}

// A commit-pinned previewUrl is honest about the state it was generated
// from, but the whole point of a train is that every card tests the
// combination it will actually ship in — so the moment another ticket's
// commit lands on `deployBranch`, every OTHER Ready for Testing card
// already on that same train needs its own link moved to the new head too,
// or it quietly stops showing what it claims to (mIHraVz8fQXRe549UYD1).
// Never throws: a card whose link couldn't be re-pointed just keeps
// showing an earlier-but-still-correct commit until the next ticket lands.
async function repointTrainPreviewUrls(projectId, deployBranch, newSha, excludeItemId) {
  let siblings;
  try {
    // A release group's train re-points every member's cards; a project that
    // can't be read falls back to its own cards (the pre-group behaviour).
    const trainProject = await getProject(projectId).catch(() => null);
    siblings = trainProject ? await itemsForTrain(trainProject) : await itemsForProject(projectId);
  } catch (err) {
    console.log(`[apply-patch] couldn't list sibling items to re-point preview links (${err.message}) — their links stay as they were until their own next commit`);
    return;
  }
  const stale = siblings.filter((i) =>
    i.id !== excludeItemId &&
    i.status === "ready-for-testing" &&
    i.deployBranch === deployBranch &&
    isAutoGeneratedPreviewUrl(i.previewUrl)
  );
  for (const sib of stale) {
    // Only the commit moves: the link's own page and ?query/#fragment are
    // kept as they are, whoever set them (a hand-set link made after a
    // previewPath included). previewPath / previewLinkedPath are never
    // touched here, so a hand edit is still recognised at the card's own
    // next landing (explicitPreviewPath).
    const repointed = repointPreviewUrlRef(sib.previewUrl, newSha);
    if (repointed === sib.previewUrl) continue;
    try {
      const nowIso = new Date().toISOString();
      await patchItem(sib.id, { previewUrl: repointed, previewSha: newSha, previewUpdatedAt: nowIso, updatedAt: nowIso });
      console.log(`[apply-patch] re-pointed ${sib.id}'s preview link to ${newSha.slice(0, 7)} (another ticket landed on ${deployBranch})`);
    } catch (err) {
      console.log(`[apply-patch] couldn't re-point ${sib.id}'s preview link to ${newSha.slice(0, 7)} (${err.message})`);
    }
  }
}

// ── "Rebuilding test link…": does the checked-in bundle show the ticket yet? ──
// A card whose link opens a generated build (GENERATED_BUILDS) is pinned to
// the ticket's own commit, which still holds the PREVIOUS bundle until the
// build workflow rebuilds and re-points it. build-info.json beside the bundle
// names the source commit it was built from, so the card is current exactly
// when the ticket's commit is an ancestor of that. This sweep keeps
// previewState honest: rebuilding -> ready (or stale after
// PREVIEW_REBUILD_STALE_MS), ready -> rebuilding when the link moves to a
// bundle without it, null when the card leaves testing or its link stops
// opening a build. Written only on change.
const PREVIEW_STATE_ITEM_FIELDS = [
  "status", "previewUrl", "previewState", "previewStateAt", "previewSha", "previewUpdatedAt",
  "previewBuildWorkflow", "deployBranch", "deployCommit", "carriedByCommit",
];

// git's answer to "is `ancestor` reachable from `descendant`": true, false, or
// null when git could not tell (an unknown commit).
function isAncestorCommit(ancestor, descendant) {
  try {
    run("git", ["merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch (err) {
    return err && err.status === 1 ? false : null;
  }
}

async function refreshPreviewBuildStates(now = Date.now()) {
  const tracked = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: selectFields(PREVIEW_STATE_ITEM_FIELDS),
    where: { fieldFilter: { field: { fieldPath: "previewState" }, op: "IN", value: { arrayValue: { values: ["rebuilding", "stale", "ready"].map((v) => ({ stringValue: v })) } } } },
  });
  const nowIso = new Date(now).toISOString();
  const fetched = new Map(); // branch -> whether it could be fetched
  const fetchBranch = (branch) => {
    if (!fetched.has(branch)) {
      try { run("git", ["fetch", "--quiet", "origin", branch]); fetched.set(branch, true); }
      catch (err) { console.log(`[preview-build] couldn't fetch ${branch} (${scrubSecrets(err.message)}) — its cards keep their state`); fetched.set(branch, false); }
    }
    return fetched.get(branch);
  };
  let anyRebuilding = false;

  for (const item of tracked) {
    try {
      const inTesting = item.status === "ready-for-testing" || item.status === "ready-to-publish";
      const link = parseGithackLink(item.previewUrl);
      const build = link ? generatedBuildForLink(item.previewUrl) : null;
      const clear = { previewState: null, previewStateAt: null, previewBuildWorkflow: null, previewBuiltFrom: null };
      if (!inTesting || !build) {
        await patchItem(item.id, { ...clear, updatedAt: nowIso });
        console.log(`[preview-build] ${item.id}: no longer showing a generated build — state cleared`);
        continue;
      }
      if (item.previewState === "ready" && link.ref === item.previewSha &&
          !(Date.parse(item.previewUpdatedAt) > Date.parse(item.previewStateAt))) continue;

      const commit = item.deployCommit || item.carriedByCommit;
      if (!commit || !item.deployBranch || !fetchBranch(item.deployBranch)) {
        if (!commit) console.log(`[preview-build] ${item.id}: no train commit recorded — no change`);
        if (item.previewState === "rebuilding") anyRebuilding = true;
        continue;
      }
      let builtFrom = null;
      try { builtFrom = String(JSON.parse(run("git", ["show", `${link.ref}:${build.buildInfo}`])).commit || "").trim() || null; }
      catch (err) { console.log(`[preview-build] ${item.id}: can't read ${build.buildInfo} at ${link.ref.slice(0, 7)} (${scrubSecrets(err.message).split("\n")[0]}) — no change`); }
      if (!builtFrom) { if (item.previewState === "rebuilding") anyRebuilding = true; continue; }
      // The ticket's own commit is on the fetched branch; if it isn't here
      // there is no verdict. A bundle built from a commit this repo doesn't
      // have (a branch that was reset) can't contain the ticket.
      let known = true;
      try { run("git", ["cat-file", "-e", `${commit}^{commit}`]); } catch { known = false; }
      if (!known) {
        console.log(`[preview-build] ${item.id}: ${commit.slice(0, 7)} is unknown here — no change`);
        if (item.previewState === "rebuilding") anyRebuilding = true;
        continue;
      }
      const included = isAncestorCommit(commit, builtFrom) === true;

      if (included) {
        await patchItem(item.id, {
          previewState: "ready", previewStateAt: nowIso, previewBuildWorkflow: build.workflow,
          previewBuiltFrom: builtFrom, previewSha: link.ref, updatedAt: nowIso,
        });
        console.log(`[preview-build] ${item.id}: bundle at ${link.ref.slice(0, 7)} was built from ${builtFrom.slice(0, 7)} and includes ${commit.slice(0, 7)} — ready`);
      } else if (item.previewState === "ready") {
        await patchItem(item.id, {
          previewState: "rebuilding", previewStateAt: nowIso, previewBuildWorkflow: build.workflow,
          previewBuiltFrom: null, updatedAt: nowIso,
        });
        anyRebuilding = true;
        console.log(`[preview-build] ${item.id}: link moved to a bundle built from ${builtFrom.slice(0, 7)}, which lacks ${commit.slice(0, 7)} — rebuilding`);
      } else if (item.previewState === "rebuilding" && now - Date.parse(item.previewStateAt) > PREVIEW_REBUILD_STALE_MS) {
        const workflow = item.previewBuildWorkflow || build.workflow;
        const notes = await appendNote(item,
          `The test link has been rebuilding for over ${Math.round(PREVIEW_REBUILD_STALE_MS / 60000)} minutes and the bundle still doesn't include this ticket ` +
          `(it was built from ${builtFrom.slice(0, 7)}). The link may show the previous build — check the rebuild: ` +
          `https://github.com/${REPO}/actions/workflows/${workflow}`);
        await patchItem(item.id, { previewState: "stale", previewStateAt: nowIso, updatedAt: nowIso, notes });
        console.log(`[preview-build] ${item.id}: still rebuilding after ${PREVIEW_REBUILD_STALE_MS / 60000} minutes — marked stale`);
      } else if (item.previewState === "rebuilding") {
        anyRebuilding = true;
      }
    } catch (err) {
      console.log(`[preview-build] ${item.id}: ${scrubSecrets(err.message)} — no change`);
      if (item.previewState === "rebuilding") anyRebuilding = true;
    }
  }
  // The next run starts at once, not on the throttled schedule; bounded by
  // PREVIEW_REBUILD_STALE_MS, after which the card is no longer "rebuilding".
  if (anyRebuilding) followUpReasons.push("a test link is waiting on its rebuild");
  return { checked: tracked.length, anyRebuilding };
}

// Finds a PR by exact head branch, in ANY state. Reconciliation-specific:
// "does this branch already have a PR, left over from an earlier run of
// this same job that didn't finish?" Used for a project's integration
// branch (processDeployTrain reusing an already-open train PR rather than
// opening a second one) and for a post-live revert branch.
//
// It replaced a body-text search for the item's own `Backlog item: <id>`
// marker across every open PR, which existed to stop a half-finished item
// opening a duplicate PR (#61, closed as a duplicate of #62). That whole
// class of bug is gone with per-ticket PRs: a re-patch is just another
// commit on the train, and the marker now lives in commit messages, where
// `git log --grep` finds it without api.github.com.
function findPrForBranch(branch) {
  let json;
  try {
    json = run("gh", ["pr", "list", "--repo", REPO, "--head", branch, "--state", "all", "--json", "number,state,url"]);
  } catch (err) {
    console.log(`[apply-patch] couldn't check for an existing PR on branch ${branch} (${err.message}) — proceeding without this reconciliation check`);
    return null;
  }
  const prs = JSON.parse(json);
  return prs.length ? prs[0] : null;
}

function viewPr(prNumber) {
  try {
    const json = run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "number,state,url,headRefName"]);
    return JSON.parse(json);
  } catch (err) {
    console.log(`[apply-patch] couldn't read PR #${prNumber} (${err.message})`);
    return null;
  }
}

// Restores a clean checkout of main after patchFiles were written on some
// other branch and are not going to be committed there.
function discardWorkingTree() {
  try { run("git", ["reset", "--hard", "--quiet"]); } catch { /* nothing staged */ }
  try { run("git", ["clean", "-fdq"]); } catch { /* nothing to clean */ }
  run("git", ["checkout", "main", "--quiet"]);
}

// The paths `git merge` left with unresolved conflict markers, mid-merge.
function conflictedPaths(cwd = undefined) {
  const out = run("git", ["diff", "--name-only", "--diff-filter=U"], cwd ? { cwd } : {});
  return out ? out.split("\n").filter(Boolean) : [];
}

// Auto-resolving a faq/data/index.json merge conflict.
//
// The hourly "FAQ content" export (faq-export.js) commits straight to main
// any time an article is edited in the console, and index.json aggregates
// every article's metadata into one file — so merging main into a train
// that has *also* touched any FAQ article (its own patchFiles, or an
// earlier export commit already on the branch) conflicts on index.json
// even when the two sides touched completely different articles, the
// moment either side's edit lands on a line the other side's `generatedAt`
// stamp or article ordering also touched. See ROUTINE_INSTRUCTIONS.md and
// faq/README.md for the incident this fixes (main commit a2d7740 against
// this project's own train, 17 Sep 2026).
//
// index.json is fully derivable from faq/data/articles/*.json plus the
// categories list (see faq-index-lib.js) — so when index.json is the ONLY
// conflicted path, there is nothing to actually merge by hand: git will
// already have merged every non-conflicting article file cleanly into the
// working tree (a merge only leaves conflict markers in the files that
// actually collided), so rebuilding index.json from what's already on disk
// after the attempted merge reconstructs exactly what the merge "should"
// have produced, with no risk of silently dropping either side's article
// edits. If anything OTHER than index.json also conflicted, this declines
// to guess and leaves the merge for a human, same as before.
//
// Returns { resolved, detail } — `detail` is always set (whether resolved
// or not) so the caller can report which file(s) conflicted and whether
// this resolver handled it, per the ticket that added this function.
function tryAutoResolveFaqIndexConflict(conflicted) {
  if (conflicted.length !== 1 || conflicted[0] !== "faq/data/index.json") {
    return { resolved: false, detail: `conflicted on ${conflicted.join(", ") || "(unknown files)"}` };
  }
  const indexPath = path.join(process.cwd(), "faq/data/index.json");
  const articlesDir = path.join(process.cwd(), "faq/data/articles");
  let ours, theirs;
  try {
    ours = JSON.parse(run("git", ["show", ":2:faq/data/index.json"]));
    theirs = JSON.parse(run("git", ["show", ":3:faq/data/index.json"]));
  } catch (err) {
    return { resolved: false, detail: `conflicted on faq/data/index.json, and the automatic resolver couldn't read both sides to rebuild it (${err.message})` };
  }
  // The categories list rarely changes and isn't derivable from the article
  // files alone — take it from whichever side's export ran more recently,
  // and keep generatedAt as the later of the two, per the ticket.
  const newerIsTheirs = new Date(theirs.generatedAt) > new Date(ours.generatedAt);
  const categories = newerIsTheirs ? theirs.categories : ours.categories;
  const generatedAt = newerIsTheirs ? theirs.generatedAt : ours.generatedAt;
  let rebuilt;
  try {
    rebuilt = buildIndexFromArticleFiles(articlesDir, categories, generatedAt);
    validateIndexAgainstArticleFiles(rebuilt, articlesDir);
  } catch (err) {
    return { resolved: false, detail: `conflicted on faq/data/index.json — tried the automatic resolver, but rebuilding it from faq/data/articles/*.json failed validation (${err.message})` };
  }
  fs.writeFileSync(indexPath, serializeIndex(rebuilt));
  run("git", ["add", "faq/data/index.json"]);
  if (conflictedPaths().length) {
    // Shouldn't happen given the length-1 check above, but never commit a
    // merge that still has other unresolved paths.
    return { resolved: false, detail: "conflicted on faq/data/index.json and other path(s) that appeared after resolving it — leaving the merge for a human" };
  }
  return {
    resolved: true,
    detail: `conflicted on faq/data/index.json only — the automatic resolver rebuilt it from faq/data/articles/*.json (${rebuilt.articles.length} articles) and the categories list from the ${newerIsTheirs ? "incoming main" : "branch's own"} export, and the merge completed`,
  };
}

// ── Trains side by side (wPoSOXfp8Em06Vzp3Cz7) ──────────────────────────
// The files a train changes against main (`git diff --name-only
// origin/main...origin/<branch>`), [] when the branch is missing or level
// with main. Fetches the branch; never throws.
function trainFilesVsMain(branch) {
  if (!branch || !REF_RE.test(branch)) return [];
  try {
    run("git", ["fetch", "origin", "main", branch, "--quiet"]);
    return run("git", ["diff", "--name-only", `origin/main...origin/${branch}`]).split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

// Paths that conflict when the two train tips are merged, from `git
// merge-tree --write-tree --name-only` (git 2.38+; exit 1 means conflicts).
// null when it could not be run, so a missing answer is never shown as
// "conflicts".
function trainTipsConflict(branchA, branchB) {
  try {
    execFileSync("git", ["merge-tree", "--write-tree", "--name-only", `origin/${branchA}`, `origin/${branchB}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return [];
  } catch (err) {
    if (err && err.status === 1 && typeof err.stdout === "string") return deployQueue.parseMergeTreeConflicts(err.stdout);
    return null;
  }
}

async function allProjectsForOverlap() {
  const projects = await runQuery({ from: [{ collectionId: "projects" }], select: selectFields(["name", "deployBranch", "repoFolder", "ownedPaths", "archived", "releaseGroupId", "finalised"]) });
  // Each project as its train sees it: a grouped project builds on its group's branch.
  const out = [];
  for (const p of projects) out.push(p && p.releaseGroupId ? await withGroup(p) : p);
  return out;
}

// What a landed patch shares with every other project's live train, and
// which of its files another project owns. Best-effort: anything that can't
// be read leaves the fields empty rather than stopping a landing.
async function trainOverlapFor(project, deployBranch, changedPaths) {
  try {
    // Group-mates share this train: never "Also changed on" or "Changes
    // <project>'s files" for one of them.
    const mates = new Set(releaseGroups.trainProjectIdsOf(project));
    const projects = (await allProjectsForOverlap()).filter((p) => p && p.archived !== true && (p.id === project.id || !mates.has(p.id)));
    const others = [];
    for (const other of projects) {
      if (!other.id || other.id === project.id || !other.deployBranch || other.deployBranch === deployBranch) continue;
      const files = trainFilesVsMain(other.deployBranch);
      if (!files.length) continue;
      const sharesAny = deployQueue.sharedWithEntries(changedPaths, [{ projectId: other.id, files }]).length > 0;
      others.push({
        projectId: other.id, projectName: other.name || other.id, files,
        conflictPaths: sharesAny ? (trainTipsConflict(deployBranch, other.deployBranch) || []) : [],
      });
    }
    return {
      sharedWith: deployQueue.sharedWithEntries(changedPaths, others),
      foreignPaths: deployQueue.foreignOwnedPaths(changedPaths, project, projects),
    };
  } catch (err) {
    console.log(`[apply-patch] couldn't compare ${deployBranch} with the other trains (${scrubSecrets(err.message)}) — no shared-files warning this time`);
    return { sharedWith: [], foreignPaths: [] };
  }
}

// settings/deployQueue — written by this script only (firestore.rules lets
// no browser write it). One document: { entries: [...], updatedAt }.
async function getDeployQueue() {
  const res = await fetch(`${FIRESTORE_BASE}/settings/deployQueue`, { headers: await firestoreHeaders() });
  if (res.status === 404) return deployQueue.emptyQueue();
  if (!res.ok) throw new Error(`GET settings/deployQueue failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  const doc = fdoc(json.fields || {});
  return { entries: Array.isArray(doc.entries) ? doc.entries : [] };
}
async function putDeployQueue(queue) {
  const fields = { entries: queue.entries || [], updatedAt: new Date().toISOString() };
  const res = await fetch(`${FIRESTORE_BASE}/settings/deployQueue?updateMask.fieldPaths=entries&updateMask.fieldPaths=updatedAt`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH settings/deployQueue failed: ${res.status} ${await res.text()}`);
}

// The deploy queue's gate for one project's Deploy to Main. Enqueues it
// (first click first), records its progress, drops finished entries, and
// says whether it may go now or is held behind a related train. A queue
// that can't be read never blocks a deploy: it goes, as before the queue.
async function deployQueueGate(project, deployBranch) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  try { run("git", ["fetch", "origin", "main", deployBranch, "--quiet"]); } catch { /* read as unknown below */ }
  let queue;
  try { queue = await getDeployQueue(); } catch (err) {
    console.log(`[deploy-queue] couldn't read settings/deployQueue (${scrubSecrets(err.message)}) — deploying without the queue`);
    return { action: "go", passedOver: [] };
  }
  const states = await runQuery({ from: [{ collectionId: "projects" }], select: selectFields(["name", "deployBranch", "trainReady", "trainStatus", "trainHold", "trainPrNumber", "trainNote"]) });
  const stateById = Object.fromEntries(states.map((p) => [p.id, p]));
  stateById[project.id] = { ...stateById[project.id], ...project, trainReady: true };
  let head = "";
  try { head = run("git", ["rev-parse", `origin/${deployBranch}`]); } catch { /* not fetched yet */ }
  queue = deployQueue.pruneQueue(queue, stateById, nowMs);
  // A release group is one train: a group-mate's entry (from a click on the
  // other member project) is this same deploy, never one to queue behind.
  queue = releaseGroups.withoutGroupMates(queue, project);
  queue = deployQueue.enqueue(queue, { projectId: project.id, projectName: project.name, deployBranch, progressKey: deployQueue.deploySignature(project, head) }, nowIso);
  queue = deployQueue.refreshProgress(queue, project.id, deployQueue.deploySignature(project, head), nowIso);
  const filesById = {};
  for (const e of queue.entries) {
    filesById[e.projectId] = e.projectId === project.id ? trainFilesVsMain(deployBranch) : trainFilesVsMain(e.deployBranch || (stateById[e.projectId] || {}).deployBranch);
  }
  const decision = deployQueue.queueDecision(queue, project.id, { filesById, stateById, nowMs });
  // A stalled head that is passed over says so on its own project, once.
  for (const e of decision.passedOver) {
    if (e.passedOverAt) continue;
    queue = { ...queue, entries: queue.entries.map((x) => (x.projectId === e.projectId ? { ...x, passedOverAt: nowIso } : x)) };
    const st = stateById[e.projectId] || {};
    const note = deployQueue.passedOverNote(e, project.name || project.id);
    try {
      await patchProject(e.projectId, { trainNote: st.trainNote ? `${st.trainNote}\n\n${note}` : note, updatedAt: nowIso });
    } catch (err) {
      console.log(`[deploy-queue] couldn't note ${e.projectId} as passed over (${scrubSecrets(err.message)})`);
    }
  }
  try { await putDeployQueue(queue); } catch (err) {
    console.log(`[deploy-queue] couldn't write settings/deployQueue (${scrubSecrets(err.message)})`);
  }
  return decision;
}

async function leaveDeployQueue(projectId) {
  try {
    const queue = await getDeployQueue();
    const next = deployQueue.removeFromQueue(queue, projectId);
    if (next.entries.length !== queue.entries.length) await putDeployQueue(next);
    return next;
  } catch (err) {
    console.log(`[deploy-queue] couldn't take ${projectId} off settings/deployQueue (${scrubSecrets(err.message)}) — the next deploy prunes it`);
    return null;
  }
}

// What was done about the send-back a landing answers (rework log): the same
// patch as the one taken off, a build session's new one, or a hand-made fix
// with no build started since. Pure.
function reworkAction(item, samePatch) {
  if (samePatch) return "resubmitted";
  const last = testRounds.loopState(item).sendBacks.slice(-1)[0];
  const built = [item.lastFire && item.lastFire.at, item.buildSession && item.buildSession.heartbeatAt].map((v) => timeMs(v)).filter(Number.isFinite);
  return last && !built.some((ms) => ms > timeMs(last.at)) ? "patched" : "rebuilt";
}
// Does `sha` make the very change the card's last revert took off? Compared by
// git's patch id, so what landed around it in between makes no difference.
function isSamePatchAsReverted(item, sha) {
  const revert = (Array.isArray(item.revertedCommits) ? item.revertedCommits : []).filter(Boolean).slice(-1)[0];
  if (!revert) return false;
  const patchId = (from, to) => run("git", ["patch-id", "--stable"], {
    input: `${run("git", ["diff", from, to], { maxBuffer: 64 * 1024 * 1024 })}\n`, stdio: ["pipe", "pipe", "pipe"],
  }).split(" ")[0];
  try {
    const taken = patchId(revert, `${revert}^`);
    return !!taken && taken === patchId(`${sha}^`, sha);
  } catch { return false; } // the reverted commit is gone (the train was reset): treated as a new patch
}

// ── The fact check before testing (functions/fact-check.js) ───────────────
// A patch that lists statements about other companies (factClaims) waits here,
// still patchReady, until a session that did not build it has passed each one.
// The automation reads every source itself first, so an address that does not
// exist is refused at once, before a session is started for it.
const factChecksAsked = new Map(); // projectId -> ids
const readSource = { page: sourcePages.readSourcePage }; // tests replace it

// The words of each page go beside the card, where the checking session reads
// them. → [{url, outcome, reason, doc}]
async function readClaimSources(item) {
  const urls = factCheck.sourcesOf(factCheck.pendingClaims(item));
  const pages = new Array(urls.length);
  const next = { n: 0 };
  const worker = async () => {
    while (next.n < urls.length) {
      const n = next.n++;
      const { text, title, ...p } = await readSource.page(urls[n]);
      pages[n] = { url: urls[n], outcome: p.outcome, reason: p.reason || "", doc: String(n) };
      await writeFactSource(item.id, String(n), { url: urls[n], finalUrl: p.finalUrl || "", outcome: p.outcome, reason: p.reason || "", title, text, readAt: new Date() });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return pages;
}
async function writeFactSource(itemId, doc, fields) {
  const res = await fetch(`${FIRESTORE_BASE}/backlogItems/${itemId}/factSources/${doc}`, {
    method: "PATCH", headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!res.ok) throw new Error(`PATCH factSources of ${itemId} failed: ${res.status} ${await res.text()}`);
}
async function dropFactSources(item) {
  for (const p of (item.factCheck && item.factCheck.pages) || []) {
    try { await fetch(`${FIRESTORE_BASE}/backlogItems/${item.id}/factSources/${p.doc}`, { method: "DELETE", headers: await firestoreHeaders() }); } catch { /* read again and overwritten next time */ }
  }
}

// Not landed, and rebuilt with the reason, like any patch that cannot land.
async function refuseFacts(item, project, why, line, fields = {}) {
  const plan = selfHealPlan(item, project, why, { ignoreLock: await fixesRelease(item, project) });
  const notes = await appendNote(item, `${why} ${plan.sentence}`);
  await dropFactSources(item);
  await patchItem(item.id, {
    patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...fields,
    // What the rebuild is told to put right, in its own fire text (triage.js → fixNoteBlock).
    fixNote: { ...(item.fixNote || {}), at: new Date(), problem: "the fact check refused it before it landed", evidence: why },
    ...testRounds.refusedBuild(item, { cause: "code-wrong", line }), ...plan.fields,
  });
  if (plan.action === "rebuild") queueBuildRequest(project, item.id);
}

// true when the patch may land. false: it waits for its check, or was refused.
// The same change put back on the train (`reland`) was built, and listed or not, before.
// Its list is the one it came with (withOwnList): an earlier build's does not count.
async function factCheckAllowsLanding(item, project, { reland = null, now = Date.now() } = {}) {
  const patch = reland ? "" : item.patchKey || "";
  Object.assign(item, factCheck.withOwnList(item, { patch, reland: !!reland }));
  const problem = reland ? "" : factCheck.listProblem(item);
  if (problem) {
    console.log(`[fact-check] ${item.id}: refusing — ${problem}`);
    await refuseFacts(item, project, factCheck.listRefusal(problem), "Its statements about other companies came without a usable list of sources");
    return false;
  }
  let step = factCheck.step(item, now, patch);
  if (step === "none") return true;
  if (step === "wait") return false;
  const key = noteKeys.factCheck(item.patchAttemptId || item.buildAttemptId);
  if (step === "answered") {
    const verdict = factCheck.judge(item);
    if (!verdict.problem) {
      const fields = factCheck.settledFields(item, verdict);
      if (verdict.failures.length) {
        console.log(`[fact-check] ${item.id}: ${verdict.failures.length} statement(s) did not pass — not landed`);
        await refuseFacts(item, project, factCheck.failedRefusal(verdict.failures), `The fact check did not pass: ${verdict.failures[0].why}`, fields);
        return false;
      }
      const { model, runId } = item.factCheckResult;
      const what = verdict.passed.length ? `read every source and passed ${verdict.passed.length} statement(s) about other companies` : "found no statement about another company that is off its list";
      const notes = await appendNote(item, `Fact check passed: a separate run (${model}, ${runId}) ${what}. A deploy checks one again only if its words or its sources change.`, { key });
      await dropFactSources(item);
      await setItem(item, { ...fields, notes });
      console.log(`[fact-check] ${item.id}: passed — landing it`);
      return true;
    }
    console.log(`[fact-check] ${item.id}: the answer can't be used (${verdict.problem}) — asking again`);
    step = "again";
  }
  const pages = await readClaimSources(item);
  const missing = pages.filter((p) => p.outcome === "missing");
  if (missing.length) {
    console.log(`[fact-check] ${item.id}: ${missing.length} source address(es) do not exist — not landed`);
    item.factCheck = { ...(item.factCheck || {}), pages };
    await refuseFacts(item, project, factCheck.missingRefusal(missing), `A source address does not exist: ${missing[0].url}`, { factCheck: { ...item.factCheck, status: "failed", patch: patch || item.factCheck.patch || null, pages: [], pending: [] }, factCheckResult: null });
    return false;
  }
  const unread = pages.filter((p) => p.outcome !== "read");
  const asked = factCheck.requestFields(item, { again: step === "again", pages, now, patch });
  const { pending, unlisted } = asked.factCheck;
  const notes = await appendNote(item, `Fact check asked for: a run that did not build this ticket ` +
    (pending.length ? `checks ${pending.length} statement(s) about other companies against ${pages.length} source page(s)` : "reads this patch for statements about other companies that are not on its list; the listed ones have passed and are not checked again,") +
    ` before it goes to testing.` +
    (unlisted.length ? ` It also says what became of ${unlisted.length} statement(s) an earlier check found missing from the list.` : "") +
    (unread.length ? ` Not read by the automation: ${unread.map((p) => `${p.url} (${p.reason})`).join("; ")}. A source nobody reads does not pass.` : "") +
    (asked.factCheck.tries > 1 ? ` Asked ${asked.factCheck.tries} times.` : ""), { key });
  await setItem(item, { ...asked, notes });
  factChecksAsked.set(project.id, [...new Set([...(factChecksAsked.get(project.id) || []), item.id])]);
  console.log(`[fact-check] ${item.id}: waiting for its check, ${pending.length} statement(s) and what is off the list (try ${asked.factCheck.tries})`);
  return false;
}
// A patch that was dealt with without landing (refused, or superseded) leaves no
// list behind for the next one. On the card's record it stays with that patch; a
// ticket still on the train keeps the list of what is on the train.
async function spendFactList(item) {
  if (!item.factClaims && !item.factCheckNotApplicable) return;
  const now = await getItem(item.id);
  if (!now || now.patchReady) return;
  const fields = factCheck.spentFields(now, item.patchKey || null);
  if (!Object.keys(fields).length) return;
  await patchItem(now.id, now.deployCommit ? { factClaims: null, factCheckNotApplicable: null } : fields);
}
// One project write per run starts the sessions (notifyOnProjectFactCheck).
async function flushFactChecks(at = new Date()) {
  for (const [projectId, itemIds] of factChecksAsked) {
    try { await patchProject(projectId, { factCheckRequestedAt: at, factCheckScope: { itemIds, requestedAt: at } }); }
    catch (err) { console.error(`[fact-check] ${projectId}: couldn't start the check (${err.message}) — asked again when the time is up`); }
  }
  factChecksAsked.clear();
}

async function processApplyPatch(item) {
  console.log(`[apply-patch] ${item.id}: ${item.title || item.desc}`);
  // A weekly check run changes data, never code: nothing it hands over lands.
  if (weekly.isWeekly(item) || weeklyBlog.isBlog(item)) {
    const notes = await appendNote(item, "A patch was handed over on a weekly run and was not used: these runs change data or content, not code.");
    await patchItem(item.id, { patchReady: false, notes, updatedAt: new Date().toISOString() });
    return;
  }
  // The advisor's "put the same change back" (putChangeBack, below).
  const reland = triage.relandOf(item);
  const card = item;
  item = { ...item, ...(reland ? { patchFiles: await relandFilesFor(item, reland), patchBaseSha: reland.base } : { patchFiles: await patchFilesFor(item) }) };
  if (!reland) item.patchKey = card.patchKey = factCheck.patchKey(item.patchFiles); // in memory only: which patch its list of statements came with
  if (!Array.isArray(item.patchFiles) || item.patchFiles.length === 0) {
    console.log(`[apply-patch] ${item.id}: no patchFiles present, leaving patchReady set for a human to check`);
    return;
  }

  // No duplicate builds (14 Nov 2026): each fire carries a buildAttemptId, the
  // card stores the current one, and a session writes its own as
  // patchAttemptId with its patch. A patch from an attempt that has since been
  // superseded (the session was presumed dead and started again, or a second
  // click) is not landed and not rebuilt: the current attempt's session is the
  // one being waited for. Its findings stay on the card as the note it wrote.
  if (staleAttemptPatch(item)) {
    console.log(`[apply-patch] ${item.id}: refusing — patch from a superseded build attempt (${item.patchAttemptId}, current ${item.buildAttemptId})`);
    const notes = await appendNote(item,
      `A build session that had been superseded handed back a patch (attempt ${String(item.patchAttemptId).slice(0, 8)}; the current attempt is ${String(item.buildAttemptId).slice(0, 8)}). ` +
      `It was not landed, so the ticket is not built twice; the current build session carries on. Anything useful that session found is in its own note above.`);
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, patchAttemptId: null, updatedAt: new Date().toISOString(), notes });
    await dropPatchFiles(item.id);
    return;
  }

  // ph-ticket-intake, enforced before the train: a board ticket may enter
  // Ready for Dev with only its Outcome written, but its build session must
  // fill in Test steps, Dependencies and Spec reference before it hands the
  // patch over (ROUTINE_INSTRUCTIONS.md → "Complete the intake sections
  // first"). A patch whose ticket still carries a placeholder doesn't land.
  if (hasIntakePlaceholder(item.desc)) {
    console.log(`[apply-patch] ${item.id}: refusing — the description still has an intake section to complete`);
    const project = await getProject(item.projectId).catch(() => null);
    const why = `Not built: this ticket's description still has an unfilled intake section (Test steps, Dependencies or Spec reference). ` +
      `The build session has to complete them from the code and the spec in the same PATCH as its patch (ROUTINE_INSTRUCTIONS.md → "Complete the intake sections first").`;
    const plan = selfHealPlan(item, project, why, { ignoreLock: await fixesRelease(item, project) });
    const notes = await appendNote(item, `${why} ${plan.sentence}`);
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "packaging-wrong", line: "The ticket's Test steps, Dependencies or Spec reference were left unfilled" }), ...plan.fields });
    if (plan.action === "rebuild") queueBuildRequest(project, item.id);
    return;
  }

  // First-pass quality (AgNn0g84LnDjT35oudKF): the build proves every numbered Test
  // step itself, so a patch with a step that failed, or has no result, does not land.
  // The advisor putting the same change back built nothing, so it has none to give.
  const stepsRefusal = reland ? null : stepResultsRefusal(item);
  if (stepsRefusal) {
    console.log(`[apply-patch] ${item.id}: refusing — ${stepsRefusal.line}`);
    const project = await getProject(item.projectId).catch(() => null);
    const plan = selfHealPlan(item, project, stepsRefusal.why, { ignoreLock: await fixesRelease(item, project) });
    const notes = await appendNote(item, `${stepsRefusal.why} ${plan.sentence}`);
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: stepsRefusal.cause, line: stepsRefusal.line }), ...plan.fields });
    if (plan.action === "rebuild") queueBuildRequest(project, item.id);
    return;
  }

  // Preview links on PH Website tickets (73agiaIxnNmO4OGchNw4): a PH Website
  // patch lands only with at least one working preview link (a WordPress
  // draft the session checked) or a stated reason there is nothing to preview
  // (functions/preview-links.js). Refused like an unfilled intake section:
  // noted, and rebuilt once.
  const previewRefusal = previewLinkRefusal(item);
  if (previewRefusal) {
    console.log(`[apply-patch] ${item.id}: refusing — PH Website patch without a working preview link`);
    const project = await getProject(item.projectId).catch(() => null);
    const plan = selfHealPlan(item, project, previewRefusal.why, { ignoreLock: await fixesRelease(item, project) });
    const notes = await appendNote(item, `${previewRefusal.why} ${plan.sentence}`);
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "packaging-wrong", line: "No working preview link was handed over with the patch" }), ...plan.fields });
    if (plan.action === "rebuild") queueBuildRequest(project, item.id);
    return;
  }

  // Per-ticket model requirement (t1CU2q6LlxGd5pFB9vwG): a ticket marked
  // Advanced is built on Claude Opus or not at all. The build session records
  // the model that did the work as builtByModel; a patch from anything else is
  // not landed, and the card is flagged rather than rebuilt (a rebuild would
  // most likely start on the same model again). Clearing the flag on the
  // board puts it back in the build queue (ROUTINE_INSTRUCTIONS.md →
  // "Per-ticket model requirement").
  //
  // Since 21 Dec 2026 (n32FIBVwZb5OyPXxHDdp) only a Fable build is refused
  // (video and animation work stays on Fable), and it is queued for Fable
  // again rather than flagged. An Advanced ticket built on another model
  // lands with a note (advancedFallbackNote below): a model never blocks.
  const modelRefusal = modelGuardRefusal(item);
  if (modelRefusal) {
    console.log(`[apply-patch] ${item.id}: refusing — Fable ticket handed back by ${item.builtByModel || "an unrecorded model"}; queued for Fable again`);
    const notes = await appendNote(item, modelRefusal.why);
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "packaging-wrong", line: "Built on a model this ticket may not use" }) });
    const project = await getProject(item.projectId).catch(() => null);
    if (modelRefusal.requeue && project && !scheduleTime.notForAutomation(item) && (!project.trainLocked || await fixesRelease(item, project))) queueBuildRequest(project, item.id);
    return;
  }
  const fallbackNote = advancedFallbackNote(item);
  if (fallbackNote) {
    const notes = await appendNote(item, fallbackNote, { key: `model-fallback:${item.patchAttemptId || item.buildAttemptId || "unknown"}` });
    item.notes = notes;
    await patchItem(item.id, { notes });
  }

  // A second build session handed back a patch after the first one's patch
  // had already landed (two sessions for one click, or a session that was
  // presumed stalled and restarted): its files were read from a tree without
  // this card's own commit, so carrying them over either conflicts — a false
  // "Not built" note and a rebuild nobody needed (plQ1, NYwR, hhdG, 21–25 Oct
  // 2026) — or quietly undoes the landed version. A deliberate re-patch of a
  // card on the train reads the branch after its commit, so it is kept.
  if (latePatchFromDuplicateSession(item, isAncestorCommit)) {
    console.log(`[apply-patch] ${item.id}: discarding a late duplicate patch (base ${String(item.patchBaseSha).slice(0, 7)} predates this card's own commit ${String(item.deployCommit).slice(0, 7)})`);
    const notes = await appendNote(item,
      `A second build session handed back a patch after this ticket had already landed as ${String(item.deployCommit).slice(0, 7)}. ` +
      `It was written without that commit, so it was discarded and nothing changed on the train. If the landed version is wrong, use Failed testing.`);
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes });
    await dropPatchFiles(item.id);
    return;
  }

  // Checked before any git work: this can never succeed, so there is
  // nothing to gain by getting further in.
  const workflowPaths = workflowPathsIn(item.patchFiles);
  if (workflowPaths.length && !WORKFLOW_PUSH_TOKEN) {
    console.log(`[apply-patch] ${item.id}: refusing — patchFiles touch ${workflowPaths.length} workflow file(s) and no WORKFLOW_PUSH_TOKEN is configured`);
    const notes = await appendNote(
      item,
      `Cannot be delivered by backlog-automation.yml: patchFiles include ${workflowPaths.length} file(s) under ` +
      `${WORKFLOW_PATH_PREFIX} (${workflowPaths.join(", ")}). This job pushes with its run's own ` +
      `GITHUB_TOKEN, and GitHub refuses any push from that credential that creates or updates a workflow ` +
      `file. patchReady has been cleared so the job stops retrying; everything packaged on this card is ` +
      `untouched and still correct.\n\n` +
      `To let the pipeline deliver workflow changes, set up the workflow-push GitHub App (see ` +
      `backlog-tracker/README.md → "The workflow-push GitHub App": two repo secrets, WORKFLOW_APP_ID and ` +
      `WORKFLOW_APP_PRIVATE_KEY) and set patchReady again. Otherwise apply the card's patchFiles on a ` +
      `branch and open the PR with a human credential.`
    );
    await patchItem(item.id, {
      patchReady: false,
      patchAttempts: 0,
      updatedAt: new Date().toISOString(),
      notes,
    });
    return;
  }
  if (workflowPaths.length) {
    run("git", ["fetch", "origin", "main", "--quiet"]);
    const problems = workflowChangeProblems(item.patchFiles);
    if (problems.length) {
      console.log(`[apply-patch] ${item.id}: refusing workflow change — ${problems.join("; ")}`);
      const notes = await appendNote(
        item,
        `Refused to push this workflow change: ${problems.join("; ")}. The pipeline only pushes edits to ` +
        `existing workflow files whose \`on:\` triggers are unchanged, so a pushed branch can never run ` +
        `itself with the repository's secrets. patchReady has been cleared; a change that genuinely needs ` +
        `a new workflow or new triggers has to be pushed by a person.`
      );
      await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "packaging-wrong", line: `Workflow change refused: ${problems.join("; ")}` }) });
      return;
    }
  }

  const projectId = item.projectId;
  if (!projectId) {
    // Nothing to build onto: the train is a per-project branch, and an item
    // with no projectId belongs to the board's synthesized "General"
    // grouping, which has no Firestore project doc to hang a branch off.
    console.log(`[apply-patch] ${item.id}: no projectId — can't resolve an integration branch`);
    const notes = await appendNote(
      item,
      "This item has no projectId, so there is no project integration branch (deploy/<project-slug>) to build it onto. " +
      "patchReady has been cleared. Move the card into a real project on the board and set patchReady again."
    );
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes });
    return;
  }
  const project = await getProject(projectId);

  // Refuse rather than guess (root CLAUDE.md → "Linking a new project to
  // GitHub", item 3): a project this script cannot place under a real
  // folder gets a comment instead of files quietly written to the repo
  // root. Checked before ensureDeployBranch/checkoutTrain — a refused item
  // gets no branch work at all.
  // A declared repoFolder that doesn't exist yet is a new project's first
  // patch, not a typo: it is placed under that folder below instead.
  if (!projectFolderOf(project) && !pendingRepoFolderOf(project) && patchFilesLookFolderRelative(item.patchFiles)) {
    console.log(`[apply-patch] ${item.id}: refusing — patchFiles look folder-relative but project ${projectId} has no resolvable repoFolder`);
    const notes = await appendNote(
      item,
      `Refused to apply this patch: none of its patchFiles paths' top-level segments exist at the repo root, ` +
      `which is exactly the shape a patch written relative to a project's own folder has — writing it as given ` +
      `would create new files at the repo root instead of touching the real ones (see PR #185, 22 Sep 2026). ` +
      (project.repoFolder
        ? `This project's repoFolder is set to "${project.repoFolder}", which isn't usable here.`
        : `This project has no repoFolder set.`) +
      ` patchReady has been cleared. Set this project's repo folder correctly (its Docs page → "Repo folder", or ` +
      `a direct Firestore write to projects/${projectId}.repoFolder) and set patchReady again — or, if this ` +
      `project genuinely has no single folder, mark that there instead and re-patch with paths already relative ` +
      `to the repo root.`
    );
    await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "packaging-wrong", line: "The patch's file paths are not relative to the repo root" }) });
    return;
  }

  // Its statements about other companies pass a check by another run before it
  // lands, so a fault in the words or the sources is found before anyone tests
  // or approves it (a1url1yfUzDeQ2TIRPyZ, 23 Dec 2026). Before the hold below: a
  // patch that waits for the next train is checked meanwhile.
  if (!(await factCheckAllowsLanding(item, project, { reland }))) return;

  // Late arrivals wait for the next train (wPoSOXfp8Em06Vzp3Cz7). Once the
  // first ticket on a train is approved it is closing: a patch that becomes
  // ready now is not landed on it (BXkUvoayo98j744RUCy8 landed at 00:05 on
  // 14 Nov 2026 on top of the version bump, and Deploy to Main refused). The
  // patch stays on the card with patchReady set, the card shows "Built —
  // joins the next release", and this same function lands it on the first
  // run after the train has merged, carried onto the new main by
  // rebasePatchFilesOnto. The one exception, a rebuild of a ticket the
  // train's own tests sent back, lands as before unless the deploy is
  // already running (deployQueue.lateArrivalAction).
  // A fix for a ticket on this train lands too, once no Deploy session is looking at it.
  // (One that had landed before, put back unchanged, is still that release's fix.)
  const fix = releaseFixIds(item).length || !item.releaseFixLanded ? item : { ...item, releaseFix: item.releaseFixLanded };
  const trainNow = await trainForFix(fix, project);
  const fixing = cardState.releaseFixTargets(fix, trainNow);
  // Patched again while it is on the release (or while it is approved): it landed as this
  // release's fix once, and what it named then still stands, `clearing` too. Nothing is
  // worked out afresh, and the record goes only when no ticket it names is on the train.
  const landedFix = item.releaseFixLanded && !releaseFixIds(item).length && (item.status || "backlog") !== "backlog";
  const stillNamed = landedFix ? trainNow.filter((i) => i.id !== item.id && releaseFixIds(fix).includes(i.id)) : [];
  const toClear = landedFix ? (clearsRefusals(item) ? stillNamed : []) : fixing;
  // Spent once it lands, with a commit of its own or without: it is on the release it
  // fixes. What it named is kept while that release is open, so it is still its fix when
  // its tests or a tester send it back. `clearing` until releaseFixHasLanded is done.
  const spentFix = landedFix ? (stillNamed.length ? {} : { releaseFixLanded: null }) : fix.releaseFix ? { releaseFix: null, releaseFixLanded: fixing.length ? { itemIds: fixing.map((i) => i.id), at: new Date(), clearing: true } : null } : {};
  const checking = fixing.length > 0 && await deploySessionWorking(project);
  if (deployQueue.lateArrivalAction(item, project, { releaseFix: fixing.length > 0, checking }) === "hold") {
    console.log(`[apply-patch] ${item.id}: ${project.name || projectId}'s train is closing — holding the patch ${checking ? "until its Deploy session has reported" : "for the next release"}`);
    if (checking) followUpReasons.push(`${item.id}: fixes the release its Deploy session is still checking`);
    if (!item.buildAfterTrain) {
      const notes = await appendNote(item, deployQueue.heldPatchNote(project));
      await patchItem(item.id, { buildAfterTrain: true, notes, updatedAt: new Date().toISOString() });
    }
    return;
  }
  if (item.buildAfterTrain) {
    // A held patch landing now: from here it is an ordinary patch, so a
    // conflict below rebuilds it once (selfHealPlan) instead of the deferred
    // build sweep starting a second build.
    await patchItem(item.id, { buildAfterTrain: false });
    item.buildAfterTrain = false;
  }

  const deployBranch = await ensureDeployBranch(project);

  // Build on top of current main, never on a stale base (syncTrainWithMain).
  const sync = syncTrainWithMain(deployBranch);
  if (sync.kind === "conflict") {
    console.log(`[apply-patch] ${item.id}: ${deployBranch} is ${sync.behind} commit(s) behind main and merging main ${sync.detail} — leaving the item patch-ready until the train is resolved`);
    // One note per card, not one per two-minute run: the item stays
    // patch-ready and lands by itself once a person has resolved the branch.
    const lastNote = Array.isArray(item.notes) && item.notes.length ? item.notes[item.notes.length - 1] : null;
    if (!(lastNote && lastNote.author === "backlog-automation" && String(lastNote.text || "").startsWith("Not built yet:"))) {
      const notes = await appendNote(
        item,
        `Not built yet: ${deployBranch} is ${sync.behind} commit(s) behind main and merging main into it ${sync.detail}. ` +
        `This item stays patch-ready and lands on the next run once the branch is resolved — merge main into ${deployBranch} by hand, ` +
        `or send back the ticket whose commit conflicts with Failed testing.`
      );
      await patchItem(item.id, { notes, updatedAt: new Date().toISOString() });
    }
    await patchTrainProjects(project, {
      trainStatus: "conflict",
      trainNote: `${deployBranch} has drifted from main: merging main into it ${sync.detail}, so no new ticket can be built onto it. ` +
        `Resolve it by merging main into ${deployBranch} by hand (or Failed-testing the ticket whose commit conflicts); patch-ready items then land on the next run.\n\n${sync.error}`,
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  if (sync.kind !== "current") {
    console.log(`[apply-patch] ${item.id}: ${deployBranch} was ${sync.behind} commit(s) behind main — ${sync.kind}`);
    // A drift conflict this same step recorded earlier is over now.
    if (project.trainStatus === "conflict" && /has drifted from main/.test(String(project.trainNote || ""))) {
      await patchTrainProjects(project, { trainStatus: "idle", trainNote: null, updatedAt: new Date().toISOString() });
    }
  }

  // Build onto the head of the integration branch, retrying once if someone
  // else pushed the train between our checkout and our push. checkoutTrain()
  // re-fetches and hard-resets, so the retry genuinely re-applies this
  // item's full-file patchFiles on top of the newer head rather than
  // replaying a stale commit.
  let sha = null;
  let changedPaths = [];
  let landedPaths = []; // the same with both sides of a rename (ownershipSteps.stagedPaths)
  let testVersion = null;
  let docsImpactWaivers = [];
  let attempt = 0;
  let patchedFiles = item.patchFiles;
  let movedPaths = [];
  let rebasedPaths = [];
  let unionedPaths = [];
  // The commit this patch's files were read from (see "Parallel builds").
  const patchBase = patchBaseFor(item, sync);
  for (;;) {
    checkoutTrain(deployBranch);
    // Paths written relative to the project's folder go under it (see
    // normalisePatchPaths); decided against the train's actual tree.
    const newFolder = projectFolderOf(project) ? null : pendingRepoFolderOf(project);
    ({ files: patchedFiles, moved: movedPaths } = newFolder
      ? placePatchInNewFolder(item.patchFiles, newFolder)
      : normalisePatchPaths(item.patchFiles, projectFolderOf(project)));
    if (movedPaths.length) console.log(`[apply-patch] ${item.id}: ${movedPaths.length} patch path(s) were relative to ${newFolder || projectFolderOf(project)}/ — placed under it (${movedPaths.map((m) => m.from).join(", ")})`);
    if (patchBase && patchBase !== headSha()) {
      // The branch moved under this patch — main was merged in, or another
      // ticket (built in parallel) landed first: carry this patch's edits
      // onto the branch as it is now rather than writing its copies over it.
      const rebase = rebasePatchFilesOnto(patchedFiles, patchBase);
      if (rebase.conflicts.length) {
        discardWorkingTree();
        console.log(`[apply-patch] ${item.id}: ${rebase.conflicts.join(", ")} changed on ${deployBranch} since this patch was written and its edits can't be carried over — clearing patchReady`);
        if (reland) return relandRefused(item, project, `another ticket changed the same lines of ${rebase.conflicts.join(", ")}`);
        const why = `Not built: since this patch was written, ${deployBranch} changed ${rebase.conflicts.join(", ")} in the same places it does ` +
          `(another ticket landed first, or main was merged in), so its edits could not be carried onto the current file automatically.`;
        // The advisor decides first (triage.js): the same change may go on after
        // all, from the right base. Without a decision it is rebuilt against the
        // current files, as it always was.
        const at = new Date();
        const refused = testRounds.refusedBuild(item, { at, cause: "ticket-conflict", line: `Another change landed first in ${rebase.conflicts.join(", ")}` });
        await requestTriage(item, project, { id: at.toISOString(), from: "landing", why, fields: { patchReady: false, patchAttempts: 0, ...refused } });
        return;
      }
      patchedFiles = rebase.files;
      rebasedPaths = rebase.rebased;
      unionedPaths = rebase.unioned;
      if (rebasedPaths.length) console.log(`[apply-patch] ${item.id}: carried this patch's edits onto the branch's newer ${rebasedPaths.join(", ")}`);
      if (unionedPaths.length) console.log(`[apply-patch] ${item.id}: kept both sides' additions in ${unionedPaths.map((u) => u.path).join(", ")}`);
    }
    applyPatchFiles(patchedFiles);
    // Read while the patched files are still on disk, so testVersion
    // reflects the branch this item will actually be tested on.
    testVersion = readAppVersion();
    run("git", ["add", "-A"]);
    changedPaths = stagedChangedPaths();

    // The backstop (2WFBsUXFivYcDuOvTRXA): intake is a prediction. A patch that
    // changes a file another project owns and does not share stops here, and that
    // part becomes a ticket there, which this one waits for. What the advisor puts
    // back unchanged landed once already, so it is not judged again.
    if (!reland) {
      const stray = await ownershipSteps.strayIn(project, ownershipSteps.stagedPaths());
      if (stray) {
        await ownershipSteps.refile(item, project, stray, headSha());
        discardWorkingTree();
        return;
      }
      const badRecord = ownershipSteps.keepInStep(changedPaths);
      if (badRecord) {
        discardWorkingTree();
        const plan = selfHealPlan(item, project, "Not built: the ownership record it hands over cannot be read.", { ignoreLock: await fixesRelease(item, project) });
        console.log(`[apply-patch] ${item.id}: ${badRecord}`);
        const notes = await appendNote(item, `Not built: its ownership record has a mistake (${badRecord}). ${plan.sentence}`);
        await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "packaging-wrong", line: badRecord }), ...plan.fields });
        if (plan.action === "rebuild") queueBuildRequest(project, item.id);
        return;
      }
      changedPaths = stagedChangedPaths();
    }
    landedPaths = ownershipSteps.stagedPaths();

    // Put back "with identical added and removed lines", or not at all.
    if (reland && reland.exact) {
      const reviewed = triageGit.changeOfFiles(reland.base, normalisePatchPaths(item.patchFiles, projectFolderOf(project)).files);
      const now = triage.joinChanges(triageGit.stagedChange(), ...(reland.kept ? [triageGit.changeOfCommits(item.deployCommits || [])] : []));
      if (!triage.sameChanges(now, reviewed)) {
        discardWorkingTree();
        return relandRefused(item, project, "on the latest release its added and removed lines would not be the ones that were reviewed");
      }
    }

    // A migration number another ticket already took (see migrationNumberClashes).
    const clashes = migrationNumberClashes(stagedAddedPaths(),
      (dir) => { try { return fs.readdirSync(path.join(process.cwd(), dir)); } catch { return []; } });
    if (clashes.length) {
      discardWorkingTree();
      const what = clashes.map((c) => `${c.path} (number ${c.number} is already ${c.takenBy.map((t) => t.split("/").pop()).join(", ")})`).join("; ");
      console.log(`[apply-patch] ${item.id}: migration number clash — ${what}`);
      const why = `Not built: this patch adds a migration whose number another ticket on ${deployBranch} already uses — ${what}. ` +
        `Built in parallel, both picked the same "next" number, and the migration runner keys on it, so one of the two would never run.`;
      const plan = selfHealPlan(item, project, why, { ignoreLock: await fixesRelease(item, project) });
      const notes = await appendNote(item, `${why} ${plan.action === "rebuild" ? "A rebuild against the current branch (which will pick the next free number) was requested automatically; this card will say when it starts." : plan.sentence}`);
      await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "ticket-conflict", line: `Migration number already taken: ${what}` }), ...plan.fields });
      if (plan.action === "rebuild") queueBuildRequest(project, item.id);
      return;
    }

    // A change to an API or schema without its spec (docsImpact rules in a
    // board-docs.json, scripts/docs-impact.js), unless the build says why.
    // Checked against the staged diff, so an unchanged copy of the document in
    // patchFiles does not count; the rules are read from the patched tree.
    const docsLoaded = loadDocsImpactRules(process.cwd());
    docsLoaded.problems.forEach((p) => console.log(`[apply-patch] ${item.id}: docsImpact — ${p}`));
    docsImpactWaivers = [];
    const docsUnmet = docsImpactCheck(changedPaths, docsLoaded.rules);
    const docsReason = typeof item.patchDocsImpact === "string" ? item.patchDocsImpact.trim() : "";
    if (docsUnmet.length && !docsReason) {
      discardWorkingTree();
      console.log(`[apply-patch] ${item.id}: docsImpact — ${docsUnmet.length} unmet rule(s)`);
      const why = docsUnmet.map(docsImpactRefusalNote).join(" ");
      const plan = selfHealPlan(item, project, why, { ignoreLock: await fixesRelease(item, project) });
      const notes = await appendNote(item, `${why} ${plan.sentence}`);
      await patchItem(item.id, { patchReady: false, patchAttempts: 0, updatedAt: new Date().toISOString(), notes, ...testRounds.refusedBuild(item, { cause: "docs-wrong", line: docsUnmet.map(docsImpactRefusalNote).join(" ") }), ...plan.fields });
      if (plan.action === "rebuild") queueBuildRequest(project, item.id);
      return;
    }
    if (docsUnmet.length) docsImpactWaivers = docsUnmet.map((u) => docsImpactWaiverNote(u, docsReason));

    if (!changedPaths.length) {
      // Same "stuck forever with no record of why" class of bug the old
      // per-ticket path already had to fix: patchFiles that produce no diff
      // used to just log and return, leaving patchReady set to retry every
      // scheduled run forever. On a train there are three genuinely
      // different reasons for no diff, and they need different outcomes —
      // noDiffPatchFields() is the rule, and the "Cards carried by a
      // sibling's commit" comment above it is the bug the middle one fixes:
      // a card whose content a sibling's commit delivered used to be flagged
      // noDeploymentRequired, which let the board mark it Merged to Main
      // before its train had merged.
      run("git", ["checkout", "main", "--quiet"]);
      const carrying = carryingCommitOnTrain(deployBranch, patchedFiles.map((f) => f && f.path));
      // Test link: pinned to the commit the content actually lives in — the
      // carrying commit, or main's head when the content is already there —
      // never a branch name. githack caches a branch URL's fixed-path files
      // (measured 25 Sep 2026: faq.css still served the old base size 20
      // minutes after the train changed it) and a commit URL is immutable.
      // A link this pipeline didn't generate (a person's own "Set test
      // link") is kept as it is.
      // A card's own page (previewPath, or a githack link set by hand or by
      // a build session) keeps its path and query: see previewForLanding.
      let mainRef = "main";
      try { mainRef = run("git", ["rev-parse", "origin/main"]); } catch { /* fall back to the branch name */ }
      const carried = carrying && carrying.sha ? previewForLanding(item, patchedFiles, carrying.sha, trainTreeUrl(deployBranch)) : null;
      const carriedUrl = carried ? carried.previewUrl : null;
      // Content that is already on main is tested against main.
      const onMain = previewForLanding(item, patchedFiles, mainRef, trainTreeUrl("main"));
      const mainUrl = onMain.previewUrl;
      const patchedPaths = patchedFiles.map((f) => f && f.path).filter(Boolean);
      const outcome = noDiffPatchFields(item, carrying, {
        deployBranch, testVersion,
        previewUrl: carriedUrl,
        mainPreviewUrl: mainUrl,
        // The carrying commit may sit ahead of the checked-in build; the
        // sweep settles it from build-info.json (refreshPreviewBuildStates).
        previewFields: carriedUrl ? { ...previewLinkFields(patchedPaths, carriedUrl, carrying.sha), ...carried.fields } : null,
        // Main's own build is not rebuilt for this ticket: never "rebuilding".
        mainPreviewFields: mainUrl ? { ...previewLinkFields([], mainUrl, mainRef), previewState: null, ...onMain.fields } : null,
      });
      if (outcome.fields.previewState === "rebuilding") {
        followUpReasons.push(`${item.id}: test link waiting on ${outcome.fields.previewBuildWorkflow}`);
      }
      let text;
      if (outcome.kind === "already-on-train") {
        text = outcome.adopted
          ? `Re-patched, but the new patchFiles are identical to what is already on ${deployBranch} — and commit ${outcome.commits[0].slice(0, 7)} there carries this card's own \`Backlog item:\` trailer ` +
            `(pushed by hand and never stamped on the card). Adopted it as this card's train commit and moved to Ready for Testing.`
          : `Re-patched, but the new patchFiles are identical to what this item already has on ${deployBranch} — nothing new was committed. ` +
            `Moved back to Ready for Testing against the same train commits (${outcome.commits.join(", ")}).`;
      } else if (outcome.kind === "carried") {
        text = `No commit of its own: patchFiles produced no diff against ${deployBranch} because ${outcome.carriedByItem ? `ticket ${outcome.carriedByItem}'s` : "an earlier"} commit ${outcome.sha.slice(0, 7)} on that branch already carries this change ` +
          `(a shared-file patch in the same batch — see "Group multi-item fixes into one deployment"). ` +
          `This card now rides on that commit: it is on the train like any other ticket, is tested on the same test link, needs the same approval, and goes live only when the train merges to main. ` +
          `It is deliberately NOT flagged "no deployment required" — its code is not on main yet.`;
      } else {
        text = `No commit made: patchFiles produced no diff against ${deployBranch}, and that branch does not change these files either — this content is already on main. ` +
          `Moved to Ready for Testing directly and flagged as needing no deployment of its own, since there is genuinely nothing left to ship.`;
      }
      // No contradictions (Flow 6/9, nscnHeKRqi8TG5AA0gah on 30 Oct 2026): a
      // card moved back onto its train commits while a revert of those same
      // commits is still pending used to read "Moved back to Ready for
      // Testing", then "Could not take this ticket off the train" 18 minutes
      // later. The rebuild has answered the revert request (staleRevertRequest
      // would clear it on a later sweep anyway), so it is cleared in the same
      // write and the request's own note says so.
      const answersRevert = outcome.kind === "already-on-train" && item.revertRequested === true && ON_TRAIN_STATUSES.has(outcome.fields.status || "");
      const revertKey = answersRevert ? revertNoteKey(item) : null;
      if (answersRevert) text += " The revert still pending for those commits is no longer needed and was cleared: nothing was reverted.";
      if (contractReview.needsContractReview(item)) text += " The upstream contract change this ticket was flagged for was reviewed by this build, which needed no change, so the flag was cleared.";
      const notes = await appendNote(item, text, revertKey ? { key: revertKey } : {});
      await patchItem(item.id, {
        ...factCheck.spentFields(item, item.patchKey),
        ...outcome.fields, ...(outcome.fields.status === "ready-for-testing" ? testRounds.arrivalFields(item, { action: "carried-on" }) : {}),
        ...(answersRevert ? { revertRequested: false, revertBlockedBy: [], rebuildAfterRevert: false } : {}),
        // A no-diff patch is still the review an upstream contract change asked for.
        ...(item.contractReview ? { contractReview: null } : {}),
        // Nor does it need a commit to be the release's fix: what it corrects is there.
        ...spentFix,
        updatedAt: new Date().toISOString(), notes,
      });
      if (toClear.length) await releaseFixHasLanded({ ...item, ...spentFix }, project, toClear, { onMain: outcome.kind === "already-on-main" });
      if (outcome.fields.status === "ready-for-testing") noteReadyForTesting(project, item.id);
      console.log(`[apply-patch] ${item.id}: no diff against ${deployBranch} — ${outcome.kind}` +
        (outcome.kind === "carried" ? ` (rides on ${outcome.sha.slice(0, 7)}${outcome.carriedByItem ? `, ${outcome.carriedByItem}` : ""})` : ""));
      return;
    }

    const commitSha = commitOnTrain(trainCommitMessage(item));
    try {
      pushTrain(deployBranch);
      sha = commitSha;
      break;
    } catch (err) {
      if (attempt >= 1) throw err;
      attempt += 1;
      console.log(`[apply-patch] ${item.id}: push of ${deployBranch} was rejected (${scrubSecrets(err.message)}) — re-applying on the new head and retrying once`);
    }
  }

  // The source is on the train; the bundle a tester opens is not, until its
  // workflow rebuilds it (see GENERATED_BUILDS).
  const rebuilds = dispatchRebuilds(deployBranch, changedPaths, "apply-patch");
  // Run the console tests on the train now, not first at Deploy to Main.
  const testsStarted = dispatchTrainTests(deployBranch, changedPaths, "apply-patch");

  // A train carrying a workflow-file change can't be merged by the pipeline
  // (see processDeployTrain): flag the project so the Deploy step leaves the
  // PR open for a person instead of attempting a merge that would be refused.
  if (workflowPaths.length && !project.needsHumanMerge) {
    await patchTrainProjects(project, { needsHumanMerge: true, updatedAt: new Date().toISOString() });
  }

  const deployCommits = (Array.isArray(item.deployCommits) ? item.deployCommits.slice() : []).concat([sha]);
  // Pinned to the commit just made, never the branch name — see
  // guessPreviewUrl's own comment for why a branch link goes stale under a
  // tester's nose with no visible error. A genuinely custom previewUrl a
  // human set by hand (anything that isn't one of this pipeline's own
  // auto-generated shapes) is still preserved rather than overwritten.
  // A card's own page (previewPath, or a link set by hand or by a build
  // session) keeps its path and query and is only re-pinned — see
  // previewForLanding.
  const landingPreview = previewForLanding(item, patchedFiles, sha, trainTreeUrl(deployBranch));
  const previewUrl = landingPreview.previewUrl;

  // Overlap is visible while testing, not at deploy (wPoSOXfp8Em06Vzp3Cz7):
  // the files this ticket changed that another project's live train also
  // changes (sharedWith, with a merge-tree conflict check of the two tips),
  // and files another project owns (foreignPaths). Warnings only.
  const overlap = await trainOverlapFor(project, deployBranch, changedPaths);

  const syncNote = (sync.kind === "current" ? "" :
    ` The branch was first brought up to date with main (${sync.kind === "fast-forwarded" ? "fast-forwarded" : "main merged in"}, ${sync.behind} commit(s)).`) +
    (rebasedPaths.length ? ` This patch's edits were merged onto the branch's newer ${rebasedPaths.join(", ")} (changed since the patch was written), so nothing that landed meanwhile was overwritten.` : "") +
    unionMergeNote(unionedPaths);
  const notes = await appendNote(
    item,
    `Committed to the project's integration branch \`${deployBranch}\` as ${sha.slice(0, 7)} (${changedPaths.join(", ")}). ` +
    `It is built on top of every ticket already on that branch, so the test link shows this change in the combination it will ship in. ` +
    `Nothing merges to main until every ticket on the train is approved and someone clicks Deploy to Main.` +
    syncNote +
    (movedPaths.length
      ? ` Note: ${movedPaths.length} of this patch's paths were relative to the project's folder rather than the repo root (${movedPaths.map((m) => m.from).join(", ")}) and were placed under ${projectFolderOf(project) || pendingRepoFolderOf(project)}/ — patchFiles paths must start at the repo root.`
      : "") +
    rebuildNote(rebuilds, sha) +
    (docsImpactWaivers.length ? ` ${docsImpactWaivers.join(" ")}` : "") +
    (testsStarted.length ? ` The ${testsStarted.map((t) => `${t.label} (${t.workflow})`).join(" and ")} ${testsStarted.length === 1 ? "was" : "were"} started on the train; a failure will be noted here.` : "") +
    (workflowPaths.length
      ? ` This ticket changes ${workflowPaths.join(", ")}, so it was pushed with the workflow-push App token and the train's deploy PR will NOT be merged by the pipeline — a person has to review and merge it on GitHub.`
      : "") +
    (contractReview.needsContractReview(item) ? " This build answered the upstream contract change it was flagged for, so the review flag was cleared." : "")
  );
  const overlapText = [deployQueue.sharedWithNote(overlap.sharedWith), deployQueue.foreignPathsNote(overlap.foreignPaths)].filter(Boolean).join(" ");
  if (overlapText) await appendNote(item, overlapText);

  await patchItem(item.id, {
    status: "ready-for-testing",
    // Testing rounds (hm84opFjizq3vekk0fC1): round 1 on first arrival, one
    // more after each counted send-back. It also ends that send-back's rework.
    ...testRounds.arrivalFields(item, { action: reland ? "resubmitted" : reworkAction(item, isSamePatchAsReverted(item, sha)), built: !reland }),
    // The advisor's note has been answered.
    fixNote: null,
    // Its list of statements is this patch's alone (functions/fact-check.js).
    ...factCheck.spentFields(item, item.patchKey),
    ...(reland ? { "triage.reland": null } : {}),
    patchReady: false,
    patchAttempts: 0,
    patchAttemptId: null, // landed: a later hand-made patch must not look stale
    updatedAt: new Date().toISOString(),
    notes,
    deployBranch,
    deployCommit: sha,
    deployCommits,
    // A newer deployCommit replaces the record (cards' test state, see trainTest).
    trainTest: landingTrainTest(sha, changedPaths, testsStarted, new Date().toISOString()),
    // Its own commit now — no longer riding on a sibling's (see
    // carryingCommitOnTrain), if it ever was.
    carriedByCommit: null,
    carriedByItem: null,
    // A re-patch after Failed testing needs its own reason.
    patchDocsImpact: null,
    previewUrl,
    ...landingPreview.fields,
    // "Rebuilding test link…" until the checked-in bundle includes this
    // commit (see refreshPreviewBuildStates); null for any link that does
    // not open a generated build, so a state from an earlier round can't
    // linger.
    ...previewLinkFields(changedPaths, previewUrl, sha),
    // A re-patch answers whatever Failed testing said, so a revert request
    // (and any block it was stuck behind) from that round is spent.
    revertRequested: false,
    revertBlockedBy: [],
    sharedWith: overlap.sharedWith,
    foreignPaths: overlap.foreignPaths,
    // What it really touched; the release records it (ownershipSteps.recordOnTrain).
    landedPaths: [...new Set([...(Array.isArray(item.landedPaths) ? item.landedPaths : []), ...landedPaths])].slice(0, 500),
    buildAfterTrain: false,
    ...spentFix,
    // This build was the review an upstream contract change asked for.
    ...(item.contractReview ? { contractReview: null } : {}),
    ...(testVersion ? { testVersion } : {}),
    ...(workflowPaths.length ? { requiresHumanMerge: true } : {}),
    // Reviewed without a click (Flow 8/9) when it needs one.
    ...autoReviewFields(item, sha),
  });
  console.log(`[apply-patch] ${item.id}: committed ${sha.slice(0, 7)} on ${deployBranch}, moved to ready-for-testing${testVersion ? ` (testVersion ${testVersion})` : ""}`);
  if (toClear.length) await releaseFixHasLanded({ ...item, ...spentFix }, project, toClear);
  noteReadyForTesting(project, item.id);
  if (autoReviewFields(item, sha).autoReview) noteAutoReview(project, item.id);
  // An interface contract changed: flag the tickets that build after this one
  // for review by their own sessions (never edited from here). A failure here
  // never undoes the landing.
  try {
    const change = contractChangeOf(sha);
    if (change) await flagContractDependents(item, sha, change);
  } catch (err) {
    console.log(`[contract-review] ${item.id}: couldn't check for a contract change: ${err.message}`);
  }
  if (rebuilds.length && generatedBuildForLink(previewUrl) && rebuilds.includes(generatedBuildForLink(previewUrl).workflow)) {
    followUpReasons.push(`${item.id}: test link waiting on ${generatedBuildForLink(previewUrl).workflow}`);
  }

  // This item's own card now shows the branch's new head; every OTHER
  // Ready for Testing card already on the same train still shows whatever
  // commit existed when IT was patched, which is exactly the staleness
  // this pipeline's own links are supposed to never have.
  await repointTrainPreviewUrls(projectId, deployBranch, sha, item.id);

  run("git", ["checkout", "main", "--quiet"]);
}

// The fix is on the release: what it names is no longer refused, and the release
// waits for the fix to be approved like any ticket. The approvals stay. A ticket it
// does not name keeps its flag. A failed fact check goes with the refusal: the words
// it failed are the fix's now, checked with the fix's own patch
// (functions/fact-check.js → correctedFields).
const quoted = (text, max = 50) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return `"${t.length > max ? `${t.slice(0, max - 1)}…` : t}"`; };
// A correction that was on main already (`onMain`) leaves nothing to approve: Deploy
// to Main is offered again at once, unless something else still refuses the release.
// The fix stays marked `clearing` until every write here has gone through, so one that
// failed is made again on the next run (sweepLandedFixes) instead of leaving a ticket
// refused with its fix spent. Doing it twice is harmless: a cleared ticket is skipped.
async function releaseFixHasLanded(fix, project, targets, { onMain = false } = {}) {
  const name = quoted(fix.title || fix.id);
  let missed = 0;
  for (const { id } of targets) {
    try {
      const item = await getItem(id);
      const flagged = !!item && !!item.blocked && item.blocked.kind === WORDPRESS_BLOCK_KIND;
      if (!item || !(flagged || item.deployRefusal)) continue;
      const notes = await appendNote(item, onMain
        ? `Refusal cleared: ${name} found its correction already on main.\nNext: click Deploy to Main.`
        : `Refusal cleared: ${name} fixes it, on this release.\nNext: approve that fix, then click Deploy to Main.`, { key: `release-fix:${fix.id}` });
      const stamp = new Date().toISOString();
      await patchItem(id, { ...(flagged ? { blocked: null, blockedClearedAt: stamp } : {}), deployRefusal: null, ...factCheck.correctedFields(item, fix.id), notes, updatedAt: stamp });
    } catch (err) {
      missed++;
      console.error(`[release-fix] ${id}: couldn't clear its refusal, trying again next run: ${err.message}`);
    }
  }
  if (missed) return;
  try {
    const all = await itemsForTrain(project, [...RELEASE_FIX_TRAIN_FIELDS, "releaseFix", "releaseFixLanded", "blocked", "deployRefusal"]);
    const more = cardState.outstandingReleaseFixes(all).filter((i) => i.id !== fix.id).map((i) => quoted(i.title || i.id));
    const refused = onMain ? onTrainItems(all).filter((i) => refusedForItself(i) || (i.blocked && i.blocked.reason)).map((i) => quoted(i.title || i.id)) : [];
    const open = more.length + refused.length > 0;
    const fixed = targets.map((i) => quoted(i.title || i.id)).join(", ");
    await patchTrainProjects(project, {
      trainNote: (onMain
        ? `What ${name} corrects in ${fixed} is already on main, so that no longer refuses this release.${open ? "" : " Next: click Deploy to Main."}${refused.length ? ` Still refused: ${refused.join(", ")}.` : ""}`
        : `This release waits for ${name} to be approved: it fixes ${fixed}. Next: test and approve it, then click Deploy to Main.`)
        + (more.length ? ` Not landed yet: ${more.join(", ")}, which also ${more.length === 1 ? "fixes" : "fix"} this release.` : ""),
      // Nothing joined the train, so it still matches the refusal (deployWithheld).
      ...(onMain && !open ? { deployRefused: null } : {}),
      updatedAt: new Date().toISOString(),
    });
    await patchItem(fix.id, { releaseFixLanded: { itemIds: fix.releaseFixLanded.itemIds, at: new Date(timeMs(fix.releaseFixLanded.at)) } });
  } catch (err) {
    console.error(`[release-fix] ${fix.id}: couldn't finish what its landing changes, trying again next run: ${err.message}`);
  }
}
// A fix that landed while Firestore refused a write (releaseFixHasLanded). One sent back
// since is that release's fix again instead (rebuildSentBack).
async function sweepLandedFixes() {
  const landed = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "releaseFixLanded.clearing" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  for (const fix of landed.filter(clearsRefusals)) {
    try {
      const project = await getProject(fix.projectId);
      const train = onTrainItems(await itemsForTrain(project, RELEASE_FIX_TRAIN_FIELDS));
      const targets = train.filter((i) => fix.releaseFixLanded.itemIds.includes(i.id));
      if (!targets.length) { // none of them is on the release any more
        await patchItem(fix.id, { releaseFixLanded: { itemIds: fix.releaseFixLanded.itemIds, at: new Date(timeMs(fix.releaseFixLanded.at)) } });
        continue;
      }
      await releaseFixHasLanded(fix, project, targets, { onMain: !fix.deployCommit });
    } catch (err) {
      console.error(`[release-fix] ${fix.id}: ${err.message}`);
    }
  }
}
// A fix that leaves the release is that release's fix again: the ticket it corrects is
// on the train without its correction. In the same write that takes it off, so the
// release never reads as waiting for nothing (card-state.js → outstandingReleaseFixes).
function fixAgain(item) {
  const landed = item.releaseFixLanded;
  return landed && !releaseFixIds(item).length ? { releaseFix: { itemIds: landed.itemIds, setBy: "backlog-automation", setAt: new Date() }, releaseFixLanded: null } : {};
}
// Has this fix landed with a refusal it names still to be cleared?
function clearsRefusals(item) {
  const landed = item.releaseFixLanded;
  return !!landed && landed.clearing === true && Array.isArray(landed.itemIds) && !["backlog", "archived"].includes(item.status || "backlog");
}

// Failed testing on a Ready for Testing card sends it back to Backlog — and,
// because the card built onto a shared integration branch, its commit would
// otherwise stay on that branch and ship in the next train anyway. The rule
// this enforces: NOTHING LEAVES READY FOR TESTING REJECTED WITHOUT COMING
// OFF THE BRANCH, i.e. a card in Backlog must never have live commits on a
// train. app.js's failTesting() writes revertRequested; this reverts every
// commit the item has on the branch, newest first, and pushes.
//
// Distinct from processRevertPr further down, which undoes something already
// merged to main by opening a revert PR. This one never touches main — it
// only rewinds work that has not shipped yet.
// The commit on HEAD's history after `sha` whose message says it reverts `sha`
// ("This reverts commit <sha>.", what `git revert` writes), or null.
// ── A revert that only collides in a document resolves itself ────────────
// Taking a ticket off a train reverts its commit on top of the tickets that
// landed after it. Their code rarely overlaps, but they all add a line to the
// same dated list in REQUIREMENTS.md or README.md, so the revert conflicted
// there and the train waited for a person to fix the branch (UpXXSjSt, 26 Oct
// 2026: BookingSchedulePage.tsx reverted cleanly, REQUIREMENTS.md did not).
// In each conflict hunk the revert side ("theirs") must hold only lines the
// current side ("ours") also has — the revert is only taking lines away — and
// the result is the current side minus the lines the reverted commit added.
// Anything else, and any file that isn't Markdown, is left for a person.
// Pure, for test/self-heal.test.js. Returns the resolved text, or null.
function resolveRevertDocConflict(text, addedLines) {
  const added = new Set((addedLines || []).map((l) => l.replace(/\s+$/, "")));
  const out = [];
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("<<<<<<< ")) { out.push(lines[i]); continue; }
    const ours = [], theirs = [];
    let side = ours, j = i + 1;
    for (; j < lines.length && !lines[j].startsWith(">>>>>>> "); j++) {
      if (lines[j].startsWith("||||||| ")) { side = null; continue; }
      if (lines[j] === "=======") { side = theirs; continue; }
      if (side) side.push(lines[j]);
    }
    if (j >= lines.length) return null;
    const norm = (l) => l.replace(/\s+$/, "");
    const oursSet = new Set(ours.map(norm));
    if (!theirs.every((l) => !norm(l) || oursSet.has(norm(l)))) return null;
    const kept = ours.filter((l) => !added.has(norm(l)) || theirs.some((t) => norm(t) === norm(l)));
    if (kept.length === ours.length) return null; // nothing of the reverted commit in it: not this shape
    out.push(...kept);
    i = j;
  }
  return out.join("\n");
}
function tryAutoResolveRevertConflict(conflicted, sha, cwd = process.cwd()) {
  if (!conflicted.length || !conflicted.every((p) => /\.md$/i.test(p))) return { resolved: false };
  const resolved = [];
  for (const p of conflicted) {
    let added = [];
    try {
      added = run("git", ["show", "--format=", sha, "--", p], { maxBuffer: 64 * 1024 * 1024, cwd })
        .split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    } catch { return { resolved: false }; }
    const file = path.join(cwd, p);
    const text = resolveRevertDocConflict(fs.readFileSync(file, "utf8"), added);
    if (text === null) return { resolved: false };
    fs.writeFileSync(file, text);
    resolved.push(p);
  }
  run("git", ["add", "--", ...resolved], { cwd });
  return { resolved: true, paths: resolved };
}

function revertCommitFor(sha) {
  try {
    const out = run("git", ["log", "--format=%H", "--fixed-strings", `--grep=This reverts commit ${sha}`, `${sha}..HEAD`]);
    return (out || "").split("\n").map((x) => x.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

// Every writer of revertRequested: true (the board's Failed testing, MCP
// fail_testing, ejectRedCulprits, board-tickets.mjs --to backlog) moves the
// card to Backlog in the same write. A card back on the train with the flag
// still set was re-packaged since, so the request is spent: retrying it only
// conflicts forever and keeps the card unapprovable. Pure.
function staleRevertRequest(item) {
  return !!(item && item.revertRequested === true && ON_TRAIN_STATUSES.has(item.status));
}

// The ids in `ids` that belong to `projectId`. A commit that reached the train
// through a main merge belongs to another project's ticket, which nobody on
// this train can send back, so it is not named as a blocker. A ticket that
// can't be looked up is kept rather than hidden. Pure.
// `projectId` may be a list: a release group's train carries every member
// project's tickets, and any of them can block a revert.
function sameProjectIds(ids, itemsById, projectId) {
  const allowed = Array.isArray(projectId) ? projectId.filter(Boolean) : (projectId ? [projectId] : []);
  if (!allowed.length) return ids.slice();
  return ids.filter((id) => {
    const it = itemsById.get(id);
    return !it || !it.projectId || allowed.includes(it.projectId);
  });
}

// "abc123 (Staff Kanban: Fix the filter)" for a blocker in another project of
// the same release group; just the id for one in the ticket's own project. Pure.
function blockerLabels(ids, itemsById, ownProjectId, projectsById = {}) {
  return ids.map((id) => {
    const it = itemsById.get(id);
    if (!it || !it.projectId || it.projectId === ownProjectId) return id;
    const name = (projectsById[it.projectId] && projectsById[it.projectId].name) || it.projectId;
    return `${id} (${name}: ${it.title || "untitled"})`;
  });
}

// The key of one revert request's note: the commits it takes off (the oldest
// one names the request). Every outcome of that request — taken off, blocked,
// retried, no longer needed — updates the same note (Flow 6/9). Pure.
function revertNoteKey(item) {
  const commits = Array.isArray(item && item.deployCommits) ? item.deployCommits.filter(Boolean) : [];
  const sha = commits[0] || (item && item.deployCommit) || null;
  return sha ? noteKeys.revert(sha) : null;
}

// Reverts one commit on the checked-out train. Throws on a conflict it cannot
// settle, leaving the revert in progress.
function revertCommitHere(sha, itemId) {
  const mainline = parentCount(sha) >= 2 ? ["-m", "1"] : [];
  try {
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "revert", "--no-edit", ...mainline, sha]);
  } catch (err) {
    // Only a dated list in a document collided: finish the revert.
    const docs = tryAutoResolveRevertConflict(conflictedPaths(), sha);
    if (!docs.resolved) throw err;
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "-c", "core.editor=true", "revert", "--continue"]);
    console.log(`[train-revert] ${itemId}: revert of ${sha.slice(0, 7)} collided only in ${docs.paths.join(", ")} — kept the later tickets' lines, dropped this one's`);
  }
}

async function processRevertFromTrain(item) {
  console.log(`[train-revert] ${item.id}: ${item.title || item.desc}`);
  const revertKey = revertNoteKey(item);
  if (staleRevertRequest(item)) {
    const column = item.status === "ready-to-publish" ? "Approved for Deployment" : "Ready for Testing";
    const notes = await appendNote(item,
      `Revert request cleared: this card is back in ${column} on its train commits, so the Failed testing that asked for the revert ` +
      `was answered by the rebuild. Nothing was reverted, and the card can be approved.`, { key: revertKey });
    await patchItem(item.id, { revertRequested: false, revertBlockedBy: [], rebuildAfterRevert: false, updatedAt: new Date().toISOString(), notes });
    console.log(`[train-revert] ${item.id}: revert request is stale (card is ${item.status}) — cleared`);
    return;
  }
  // Its next patch brings its own list of statements; one written since it landed
  // (a Deploy session's) goes with what is on the train.
  const spent = item.patchReady ? {} : factCheck.spentFields(item);
  if (Object.keys(spent).length) await setItem(item, spent);
  // Testing rounds (hm84opFjizq3vekk0fC1): record the send-back unless its
  // writer or the triage request already did.
  const loopPlan = testRounds.revertLoopPlan(item);
  if (Object.keys(loopPlan.fields).length) {
    try {
      await patchItem(item.id, { ...loopPlan.fields, updatedAt: new Date().toISOString() });
      Object.assign(item, loopPlan.fields);
    } catch (err) {
      console.log(`[train-revert] ${item.id}: couldn't record the send-back (${scrubSecrets(err.message)})`);
    }
  }
  // Escalate after failed rounds (Flow 8/9): a Standard ticket sent back
  // twice is raised to Advanced here, before the rebuild that follows the
  // revert fires (every send-back reaches this function).
  // Not when the advisor puts the same change back: nothing is rebuilt.
  const reland = triage.relandOf(item);
  const escalation = reland ? null : modelEscalation(item);
  if (escalation) {
    try {
      const notes = await appendNote(item, escalation.note);
      await patchItem(item.id, { ...escalation.fields, notes, updatedAt: new Date().toISOString() });
      Object.assign(item, escalation.fields);
      console.log(`[train-revert] ${item.id}: raised to Advanced after ${item.countedSendBacks} counted send-backs`);
    } catch (err) {
      console.log(`[train-revert] ${item.id}: couldn't raise the model (${scrubSecrets(err.message)})`);
    }
  }
  const commits = Array.isArray(item.deployCommits) ? item.deployCommits.filter(Boolean) : [];
  const deployBranch = item.deployBranch;
  if (!commits.length && item.carriedByCommit) {
    // A card riding on a sibling's commit (see carryingCommitOnTrain) has
    // nothing of its own on the branch: the commit it points at is the
    // sibling's work, and reverting it here would silently take the
    // sibling's ticket off the train too. Detach this card instead — it is a
    // plain Backlog ticket again — and say what would actually remove the
    // content.
    const who = item.carriedByItem ? `ticket ${item.carriedByItem}'s` : "another ticket's";
    const notes = await appendNote(
      item,
      `Nothing of its own to revert: this card's change rode on \`${deployBranch || "the integration branch"}\` inside ${who} commit ${String(item.carriedByCommit).slice(0, 7)}, ` +
      `which is that ticket's own work and has been left on the branch. This card is a plain Backlog ticket again and no longer counts as on the train. ` +
      `If the change itself must come off the branch, send ${item.carriedByItem ? `ticket ${item.carriedByItem}` : "that ticket"} back with Failed testing too.`
    );
    await patchItem(item.id, {
      ...fixAgain(item),
      revertRequested: false,
      revertBlockedBy: [],
      deployCommit: null,
      carriedByCommit: null,
      carriedByItem: null,
      updatedAt: new Date().toISOString(),
      notes,
    });
    console.log(`[train-revert] ${item.id}: rode on ${String(item.carriedByCommit).slice(0, 7)} — detached, nothing reverted`);
    return;
  }
  if (!deployBranch || !commits.length) {
    console.log(`[train-revert] ${item.id}: nothing on a train to revert — clearing the flag`);
    await patchItem(item.id, {
      ...fixAgain(item),
      revertRequested: false,
      revertBlockedBy: [],
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  if (!remoteBranchExists(deployBranch)) {
    console.log(`[train-revert] ${item.id}: integration branch ${deployBranch} no longer exists — clearing the flag`);
    const notes = await appendNote(item, `Nothing to revert off \`${deployBranch}\`: that integration branch no longer exists (the train it was on has already shipped and been reset). revertRequested has been cleared.`);
    await patchItem(item.id, { revertRequested: false, revertBlockedBy: [], updatedAt: new Date().toISOString(), notes });
    return;
  }

  checkoutTrain(deployBranch);
  const tipBeforeRevert = headSha();

  // Newest first — reverting an older commit before a newer one that builds
  // on it is the guaranteed way to manufacture a conflict.
  const ordered = commits.slice().reverse();
  const reverted = [];
  const revertedOriginals = [];
  const revertedByHand = [];
  for (const sha of ordered) {
    let onBranch = true;
    try { run("git", ["merge-base", "--is-ancestor", sha, "HEAD"]); } catch { onBranch = false; }
    if (!onBranch) {
      console.log(`[train-revert] ${item.id}: ${sha.slice(0, 7)} isn't on ${deployBranch} any more — skipping it`);
      continue;
    }
    // Already reverted on the branch — by a person resolving the conflict the
    // note below asks for ("fix the branch by hand"). Reverting it again would
    // conflict on every run, forever (20 Oct 2026, v8q30p66b1WaUMpD4Vuk).
    const byHand = revertCommitFor(sha);
    if (byHand) {
      reverted.push(byHand);
      revertedOriginals.push(sha);
      revertedByHand.push(byHand);
      console.log(`[train-revert] ${item.id}: ${sha.slice(0, 7)} was already reverted on ${deployBranch} by ${byHand.slice(0, 7)}`);
      continue;
    }
    try {
      revertCommitHere(sha, item.id);
      reverted.push(headSha());
      revertedOriginals.push(sha);
    } catch (err) {
      try { run("git", ["revert", "--abort"]); } catch { /* nothing in progress */ }
      // Whose work sits on top of this commit — that's who a human has to
      // decide about (send them back too, or fix the branch by hand).
      const later = itemIdsInRange(`${sha}..HEAD`).filter((id) => id !== item.id);
      const laterItems = new Map();
      for (const id of later) laterItems.set(id, await getItem(id).catch(() => null));
      const revertProject = await getProject(item.projectId).catch(() => null);
      const blockedBy = sameProjectIds(later, laterItems, revertProject ? releaseGroups.trainProjectIdsOf(revertProject) : item.projectId);
      const blockerNames = blockerLabels(blockedBy, laterItems, item.projectId, revertProject ? await trainProjectsById(revertProject) : {});
      discardWorkingTree();
      const previousBlock = Array.isArray(item.revertBlockedBy) ? item.revertBlockedBy : [];
      const sameBlock = previousBlock.length === blockedBy.length && previousBlock.every((id) => blockedBy.includes(id));
      console.log(`[train-revert] ${item.id}: revert of ${sha.slice(0, 7)} conflicted — blocked by ${blockedBy.join(", ") || "(unidentified later work)"}`);
      const fields = {
        // Deliberately NOT cleared: the card is still on the branch, so the
        // board must keep showing it as blocked rather than quietly
        // pretending the rejection took effect.
        revertRequested: true,
        revertBlockedBy: blockedBy,
        updatedAt: new Date().toISOString(),
      };
      // Re-diagnosing an unchanged permanent blocker on every 2-minute tick
      // is noise, not progress (same rule ROUTINE_INSTRUCTIONS.md applies to
      // a `dirty` PR) — note it when it first appears or when it changes,
      // and a change updates the request's one note rather than adding one.
      if (!sameBlock) {
        fields.notes = await appendNote(
          item,
          `Could not take this ticket off the train automatically: reverting ${sha.slice(0, 7)} from \`${deployBranch}\` conflicted, because ` +
          (blockedBy.length
            ? `later ticket(s) on the same branch build on top of it — ${blockerNames.join(", ")}. `
            : `later work on the same branch touches the same lines. `) +
          `The card has still been sent back, but its code is still on the branch, so Deploy to Main stays hidden until this is cleared. ` +
          `Resolve it by sending the later ticket(s) back too (Failed testing on each), or by fixing \`${deployBranch}\` by hand. Nothing was force-pushed.\n\nDetails:\n${scrubSecrets(err.message)}`,
          { key: revertKey }
        );
      }
      await patchItem(item.id, fields);
      return;
    }
  }

  if (!reverted.length) {
    const notes = await appendNote(item, `Nothing to revert off \`${deployBranch}\`: none of this card's recorded commits are still on that branch. revertRequested has been cleared.`, { key: revertKey });
    await patchItem(item.id, {
      ...fixAgain(item),
      revertRequested: false,
      revertBlockedBy: [],
      deployCommits: [],
      deployCommit: null,
      ...(reland ? { rebuildAfterRevert: false, patchReady: true } : {}),
      updatedAt: new Date().toISOString(),
      notes,
    });
    run("git", ["checkout", "main", "--quiet"]);
    return;
  }

  // Reverts made by hand were pushed (and tested) by whoever made them.
  const madeHere = reverted.length > revertedByHand.length;
  if (madeHere) pushTrain(deployBranch);
  // The revert changed the train's source, so any bundle built from it is
  // stale in the other direction: it would keep showing the reverted change.
  const revertedPaths = madeHere ? changedPathsBetween(tipBeforeRevert, "HEAD") : [];
  const after = afterRevertDispatches(revertedPaths);
  if (madeHere) dispatchRebuilds(deployBranch, revertedPaths, "train-revert");
  // ...and the train now ends on a different commit that nothing has tested.
  const testsStarted = madeHere && after.tests.length ? dispatchTrainTests(deployBranch, revertedPaths, "train-revert") : [];
  // Anything riding on the commits just reverted lost its content with them.
  await detachCarriedCards(item, revertedOriginals, deployBranch);

  const notes = await appendNote(
    item,
    `Taken off the train: reverted ${commits.length === 1 ? "its commit" : `its ${commits.length} commits`} (${commits.map((s) => s.slice(0, 7)).join(", ")}) off \`${deployBranch}\` ` +
    `as ${reverted.map((s) => s.slice(0, 7)).join(", ")}. This card's change is no longer on the branch, so the next Deploy to Main will not carry it — ` +
    (reland ? `the same change goes back on top of the branch as it stands, without a rebuild.` : item.rebuildAfterRevert
      ? `it is rebuilt automatically, on top of the branch as it stands, with the failure above as its brief.`
      : `it's a plain Backlog ticket again, and a fresh Ready for Dev sweep will rebuild it on top of whatever the branch looks like then.`) +
    (testsStarted.length ? ` The train tests were started again on the new head (${testsStarted.map((t) => t.workflow).join(", ")}).` : ""),
    { key: revertKey }
  );
  await patchItem(item.id, {
    ...fixAgain(item),
    revertRequested: false,
    revertBlockedBy: [],
    revertedCommits: (Array.isArray(item.revertedCommits) ? item.revertedCommits : []).concat(reverted),
    deployCommits: [],
    deployCommit: null,
    ...(reland ? { rebuildAfterRevert: false, patchReady: true, patchAttempts: 0 } : {}),
    updatedAt: new Date().toISOString(),
    notes,
  });
  console.log(`[train-revert] ${item.id}: reverted ${reverted.length} commit(s) off ${deployBranch}`);
  if (item.rebuildAfterRevert && !reland) {
    // Sent back (automatically, by Failed testing or fail_testing): rebuild it
    // now the train is clean — unless the release is closing (a ticket on it
    // was approved). Then the release ships without it and the rebuild starts
    // when the train has merged (sweepDeferredBuilds), rather than landing a
    // fresh ticket on a train that is waiting to deploy.
    await rebuildSentBack(item, await getProject(item.projectId).catch(() => null));
  }
  run("git", ["checkout", "main", "--quiet"]);
}

// Queues the rebuild of a ticket that is off its train: now, or once a closing
// release has merged without it.
async function rebuildSentBack(item, project, fields = {}) {
  // A fix sent back is that release's fix again, so the closing release still does not hold it.
  fields = { ...fields, ...fixAgain(item) };
  const back = { ...item, ...fields, status: "backlog" };
  const scheduled = scheduleTime.notForAutomation(back); // given a time since: its schedule starts it, or a person
  const defer = !scheduled && !!(project && project.trainLocked) && !(await fixesRelease(back, project));
  if (project && !defer && !scheduled) queueBuildRequest(project, item.id);
  let deferNotes = null;
  if (defer && cardState.isReleaseFix(back, await trainForFix(back, project))) deferNotes = await appendNote(item, "This ticket fixes the release that is closing.\nNext: its rebuild starts as soon as the deploy has stopped.");
  else if (defer) deferNotes = await appendNote(item, `This project's release is closing (a ticket on its train is approved), so it ships without this ticket, and this ticket's rebuild starts by itself as soon as that train has merged.`);
  await patchItem(item.id, {
    ...fields, rebuildAfterRevert: false, updatedAt: new Date().toISOString(),
    ...(defer ? { buildAfterTrain: true, notes: deferNotes } : {}),
  });
  console.log(`[rebuild] ${item.id}: ${scheduled ? "left to its schedule" : defer ? "deferred until the closing train merges" : "queued after the send-back"}`);
}

// ── The advisor takes every send-back first (ugWwh1Mvgc0QqSA56lRn) ─────────
// functions/triage.js holds the rules; this is what needs the board, GitHub and
// the repository. A send-back stays exactly as its writer left it (in Backlog,
// revertRequested, its commits still on the train, so Deploy to Main is closed)
// while an advisor session picks a route. handleSendBack runs on every run of
// this script until there is a decision or the time is up, checks the decision
// and carries it out. Any check that fails ends in fallBack: the revert and
// rebuild there always was.
const triageAsked = new Map(); // projectId -> ids

const setItem = async (item, fields) => {
  await patchItem(item.id, { ...fields, updatedAt: new Date().toISOString() });
  Object.assign(item, fields);
};

// `fields` go in the same write: a held landing's send-back is recorded with it.
async function requestTriage(item, project, { id, from, why = "", fields = {} }) {
  Object.assign(item, fields);
  const asked = triage.requestFields(item, { id, from });
  if (why) asked.triage.why = why;
  const notes = await appendNote(item, triage.noteText("requested", { takeOver: asked.triage.takeOver, landing: from === "landing", why }), { key: noteKeys.triage(id) });
  await setItem(item, { ...fields, ...asked, notes });
  triageAsked.set(project.id, [...new Set([...(triageAsked.get(project.id) || []), item.id])]);
  followUpReasons.push(`${item.id}: waiting for the advisor's decision`);
  console.log(`[triage] ${item.id}: sent back (${from}) — the advisor is asked first`);
}
// One project write per run starts the sessions (notifyOnProjectTriage).
async function flushTriageRequests(at = new Date()) {
  for (const [projectId, itemIds] of triageAsked) {
    try {
      await patchProject(projectId, { triageRequestedAt: at, triageScope: { itemIds, requestedAt: at } });
      console.log(`[triage] ${projectId}: advisor asked about ${itemIds.join(", ")}`);
    } catch (err) {
      console.error(`[triage] ${projectId}: couldn't ask the advisor (${err.message}) — the usual rebuild runs when the time is up`);
    }
  }
  triageAsked.clear();
}

// The one entry for a sent-back card, in place of processRevertFromTrain.
async function handleSendBack(item, { gh = (args) => run("gh", args, { maxBuffer: 64 * 1024 * 1024 }), now = Date.now() } = {}) {
  const step = triage.step(item, now);
  if (step === "none") return item.revertRequested === true ? processRevertFromTrain(item) : undefined;
  if (step === "wait") { followUpReasons.push(`${item.id}: waiting for the advisor's decision`); return; }
  if (step === "moved-on") return setItem(item, { triage: { ...item.triage, status: "done" } });
  const project = item.projectId ? await getProject(item.projectId).catch(() => null) : null;
  if (step === "request") {
    if (!project) return processRevertFromTrain(item);
    return requestTriage(item, project, { id: triage.sendBackId(item), from: triage.fromOf(item), fields: testRounds.revertLoopPlan(item).fields });
  }
  if (step === "timeout") {
    return fallBack(item, project, triage.decisionOf(item) ? "the advisor's decision could not be carried out"
      : `the advisor gave no decision in ${triage.TRIAGE_TIMEOUT_MS / 60000} minutes`, now);
  }
  if (step === "failed") return fallBack(item, project, `the advisor's session could not start (${String(item.triage.fire.error).slice(0, 200)})`, now);

  const decision = triage.checkDecision(item);
  if (!decision.ok) return fallBack(item, project, decision.why, now);
  console.log(`[triage] ${item.id}: decided ${decision.route} (${decision.cause})`);
  if (decision.route === "rebuild") return rebuildAsDecided(item, project, { ...decision, now });
  // Each returns why it could not be done, having changed nothing, or nothing.
  const act = { "docs-fix": correctDocs, "rerun-test": keepAndTestAgain, repackage: putChangeBack, reapply: putChangeBack }[decision.route];
  const problem = project ? await act(item, project, { ...decision, now, gh }) : "its project could not be read";
  try { run("git", ["checkout", "main", "--quiet"]); } catch { /* already there */ }
  if (problem) await fallBack(item, project, problem, now);
}

// The record a finished triage leaves: the route and its minutes on the card and
// on the send-back it answers, and the one comment.
async function triageDone(item, { route, cause, why = "", now = Date.now() }) {
  const minutes = triage.minutesSince(item, now);
  const { takeOver, id } = item.triage;
  const reason = String((triage.decisionOf(item) || {}).reason || "").slice(0, 4000);
  const notes = await appendNote(item, triage.noteText(route, { reason, why, takeOver }), { key: noteKeys.triage(id) });
  return { triage: { ...item.triage, status: "done", route, minutes }, ...(testRounds.recordRoute(item, { at: id, route, triageMinutes: minutes, cause }) || {}), notes };
}
async function rebuildAsDecided(item, project, { route, cause, why = "", now }) {
  const landing = item.triage.from === "landing";
  const fixNote = triage.fixNoteFor(item, { why: why || null, now });
  await setItem(item, { ...(await triageDone(item, { route, cause, why, now })), fixNote });
  if (!landing) return processRevertFromTrain(item);
  // Never landed, so there is nothing to revert: the rebuild it always got.
  const plan = selfHealPlan(item, project, item.triage.why, { ignoreLock: await fixesRelease(item, project) });
  await setItem(item, plan.fields);
  if (plan.action === "rebuild") queueBuildRequest(project, item.id);
}
// Today's revert and rebuild, with whatever evidence there is.
function fallBack(item, project, why, now = Date.now()) {
  console.log(`[triage] ${item.id}: usual revert and rebuild — ${why}`);
  return rebuildAsDecided(item, project, { route: "fallback", why, now });
}

// The card goes back on the train it never left: nothing was reverted and
// nothing was built.
const staysOnTrain = (item, done, action, now) => ({
  ...done, revertRequested: false, revertBlockedBy: [], rebuildAfterRevert: false, fixNote: null,
  ...testRounds.arrivalFields({ ...item, ...done }, { at: new Date(now), action, built: false }),
});

// Docs wrong: the corrections, as a commit of the ticket's own on the train.
async function correctDocs(item, project, { route, cause, now }) {
  const { docs } = triage.decisionOf(item);
  const branch = item.deployBranch;
  if (!remoteBranchExists(branch)) return "its release has already gone";
  const trailer = `Triage: ${item.triage.id}`;
  checkoutTrain(branch);
  if (!item.deployCommits.every((c) => triageGit.isAncestor(c, "HEAD"))) return "its commit is no longer on the release";
  // Pushed by a run that then failed to write the card.
  let sha = run("git", ["log", "-1", "--format=%H", "--fixed-strings", "--all-match", `--grep=Backlog item: ${item.id}`, `--grep=${trailer}`, "origin/main..HEAD"]) || null;
  for (let attempt = 0; !sha; attempt++) {
    const paths = [...new Set(docs.map((e) => e.path))];
    for (const p of paths) {
      if (!triageGit.isPlainFile(p)) { discardWorkingTree(); return `${p} is not a document in the repository`; }
      const fixed = triage.applyDocEdits(fs.readFileSync(p, "utf8"), docs.filter((e) => e.path === p));
      if (fixed.problem) { discardWorkingTree(); return fixed.problem; }
      fs.writeFileSync(p, fixed.text);
    }
    run("git", ["add", "--", ...paths]);
    const staged = stagedChangedPaths();
    if (!staged.length || !staged.every(triage.isDocumentPath)) { discardWorkingTree(); return "the correction changes nothing, or more than documents"; }
    const commit = commitOnTrain(`Correct the documents: ${String(item.title || item.id).split("\n")[0].slice(0, 90)}\n\nBacklog item: ${item.id}\n${trailer}`);
    try { pushTrain(branch); sha = commit; } catch (err) {
      if (attempt >= 1) throw err;
      checkoutTrain(branch);
    }
  }
  // The whole ticket is judged on this commit from here on, so the tests of its
  // code run again too, not only what a document needs.
  const paths = [...new Set([...triageGit.pathsOfCommits(item.deployCommits), ...docs.map((e) => e.path)])];
  const started = dispatchTrainTests(branch, paths, "triage");
  const at = new Date(now);
  const done = await triageDone(item, { route, cause, now });
  await setItem(item, {
    ...staysOnTrain(item, done, "patched", now),
    triage: { ...done.triage, docsCommit: sha },
    status: "ready-for-testing", deployCommit: sha, deployCommits: [...item.deployCommits, sha],
    trainTest: landingTrainTest(sha, paths, started, at.toISOString()),
    autoReview: { commit: sha, requestedAt: at },
  });
  noteReadyForTesting(project, item.id);
  noteAutoReview(project, item.id); // whatever its model: only the correction (triage.reviewScopeLine)
  console.log(`[triage] ${item.id}: documents corrected in ${sha.slice(0, 7)}; the code commit stays`);
}

// Unrelated test: believed only when the test reads nothing the ticket changed,
// nothing else failed with it, and it also failed in a run without the ticket.
async function keepAndTestAgain(item, project, { route, cause, now, gh }) {
  const { test, evidenceRunId } = triage.decisionOf(item);
  const failed = item.lastFailureReason.run || {};
  if (!failed.id || !failed.workflow) return "the failing run was not recorded";
  const keptKey = rerunKey(failed.workflow, item.deployCommit, "triage");
  if ((item.trainTestReruns || []).some((k) => k.startsWith(keptKey))) return "it was already kept once for an unrelated test, and failed again";
  if (!remoteBranchExists(item.deployBranch)) return "its release has already gone";
  checkoutTrain(item.deployBranch);
  const files = triageGit.trackedFiles();
  if (!files.includes(test.file)) return `${test.file} is not in the repository`;
  const touched = triage.touchedByTest(test.file, triageGit.pathsOfCommits(item.deployCommits), { files, read: (p) => fs.readFileSync(p, "utf8") });
  if (touched) return `the test reads ${touched}, which this ticket changes`;
  const log = failedLogOf(failed.id, gh);
  const alone = triage.onlyThisFailed(log, test);
  if (!alone.ok) return alone.why;
  const without = failedWithoutTicket(item, test, failed, evidenceRunId, gh);
  if (!without) return "no run without this ticket shows the same test failing";
  if (!rerunTrainRun(failed.id, gh)) return "the test run could not be started again";
  const bug = await fileUnrelatedTestBug(item, test, failed, without, failureSummaryFromLog(log), now);
  const keys = withKey(withKey(item.trainTestReruns, rerunRunKey(failed.workflow, failed.sha, "flaky", failed.id)), `${keptKey}:${failed.id}:${failed.attempt || 1}`);
  const done = await triageDone(item, { route, cause, now });
  await setItem(item, {
    ...staysOnTrain(item, done, "carried-on", now), trainTestReruns: keys,
    // Nothing about it changed, so a person's approval still stands.
    status: item.lastFailureReason.wasApproved ? "ready-to-publish" : "ready-for-testing",
  });
  console.log(`[triage] ${item.id}: kept on the train — unrelated test "${test.name}", bug ${bug}, run ${failed.id} started again`);
}
function failedLogOf(runId, gh) {
  try { return String(gh(["run", "view", String(runId), "--repo", REPO, "--log-failed"]) || ""); } catch { return ""; }
}
// A failed run of the same workflow that does not hold this ticket and in which
// the same test failed: the one the advisor names, else the newest ones.
const WITHOUT_TICKET_RUNS = 6;
function failedWithoutTicket(item, test, failed, hint, gh) {
  const json = (args) => { try { return JSON.parse(gh(args) || "null"); } catch { return null; } };
  const named = /^\d+$/.test(String(hint || "")) ? json(["api", `repos/${REPO}/actions/runs/${hint}`]) : null;
  const recent = json(["run", "list", "--repo", REPO, "--workflow", failed.workflow, "--status", "failure", "--limit", "20", "--json", "databaseId,headSha,url"]) || [];
  const runs = [
    ...(named && String(named.path || "").split("@")[0].endsWith(`/${failed.workflow}`) ? [{ id: named.id, sha: named.head_sha, url: named.html_url }] : []),
    ...recent.map((r) => ({ id: r.databaseId, sha: r.headSha, url: r.url })),
  ].filter((r, i, a) => r.id && SHA_RE.test(String(r.sha)) && String(r.id) !== String(failed.id) && a.findIndex((x) => String(x.id) === String(r.id)) === i);
  let read = 0;
  for (const r of runs) {
    if (read >= WITHOUT_TICKET_RUNS) break;
    if (!commitResolvable(r.sha) || triageGit.holdsTicket(r.sha, item.id)) continue;
    read += 1;
    if (triage.failingCases(failedLogOf(r.id, gh)).some((c) => triage.namesTest(c, test))) return r;
  }
  return null;
}
// The bug, and the flake on the board's ledger (settings/flakyTests) when the
// workflow is one the ledger covers. One open bug per case, as the ledger's.
async function fileUnrelatedTestBug(item, test, failed, without, error, now) {
  const ledgered = FLAKY_ARTIFACT_WORKFLOWS.includes(failed.workflow);
  const projectId = ledgered ? FLAKY_LEDGER_PROJECT_ID : item.projectId;
  let ledger = ledgered ? (await getFlakyLedger()) || flakyLedger.emptyLedger() : null;
  const open = flakyLedger.openTicketFor(ledger, test.name, await flakyTicketsOf(projectId));
  const id = open ? open.id : await createFixTicket({
    projectId, type: "bug", category: "Backend / Infrastructure", status: "backlog",
    title: flakyLedger.flakyTicketTitle(test.name),
    desc: flakyLedger.unrelatedTestTicketDesc({ ...test, runUrl: failed.url, evidenceUrl: without.url, error }),
    labels: ["Flaky test"], autoRaised: true, flakyCaseId: test.name, createdVia: FLAKY_LEDGER_AUTHOR,
    notes: [{ author: "backlog-automation", text: "Raised automatically: this test failed on a ticket it has nothing to do with.\nNext: someone sends it to build.", at: new Date(now).toISOString() }],
    createdAt: new Date(now), updatedAt: new Date(now),
  });
  if (ledgered) {
    ledger = flakyLedger.applyRun(ledger, { runId: `triage:${failed.id}`, runUrl: failed.url, flakes: [{ id: test.name, suite: test.file, error }], now }).ledger;
    await putFlakyLedger({ ...ledger, cases: ledger.cases.map((c) => (c.id === test.name ? { ...c, ticketId: id } : c)), updatedAt: new Date(now).toISOString() });
  }
  return id;
}

// Packaging wrong, or a clash with another ticket: the very change the build
// made goes back on the train's head, from the files it was really made on
// (`reland`). The landing itself is processApplyPatch, with every check it makes.
async function putChangeBack(item, project, { route, cause, now }) {
  const d = triage.decisionOf(item);
  const landing = item.triage.from === "landing";
  const branch = item.deployBranch || await ensureDeployBranch(project);
  if (!remoteBranchExists(branch)) return "its release has already gone";
  checkoutTrain(branch);
  const base = String(d.baseSha || item.patchBaseSha || "").trim().toLowerCase();
  if (!SHA_RE.test(base) || !commitResolvable(base)) return "it did not say which commit the files were read from";
  if (!["HEAD", "origin/main"].some((ref) => triageGit.isAncestor(base, ref))) return `${base.slice(0, 7)} was never part of this release`;
  const commit = d.commit ? String(d.commit).trim().toLowerCase() : null;
  if (commit && !(SHA_RE.test(commit) && commitResolvable(commit) && (commit === item.patchCommit || (triageGit.isAncestor(commit, "HEAD") && triageGit.holdsTicket(commit, item.id) && !triageGit.holdsTicket(`${commit}^`, item.id))))) {
    return "the commit it named is not one of this ticket's";
  }
  const reland = { base, commit, exact: route === "repackage", kept: false };
  let change;
  try { change = triageGit.changeOfFiles(base, normalisePatchPaths(await relandFilesFor(item, reland), projectFolderOf(project)).files); } catch (err) { return `the files could not be read (${scrubSecrets(err.message).split("\n")[0]})`; }
  if (!Object.keys(change).length) return "those files change nothing";
  let breaks = false;
  if (!landing) {
    const landed = triageGit.changeOfCommits(item.deployCommits);
    if (triage.sameChanges(landed, change)) return "it would put back exactly what was sent back";
    // The commit comes off only when it breaks the train: a test failed on it, or
    // it changes lines the build never did (it undoes another ticket's work).
    breaks = item.triage.from === "tests" || !triage.isPartOf(landed, change);
    reland.kept = !breaks;
  }
  const done = await triageDone(item, { route, cause, now });
  const ready = landing || breaks ? {} : { ...fixAgain(item), revertRequested: false, revertBlockedBy: [], rebuildAfterRevert: false };
  await setItem(item, { ...done, triage: { ...done.triage, reland }, fixNote: null, ...ready, ...(breaks ? {} : { patchReady: true, patchAttempts: 0 }) });
  if (breaks) await processRevertFromTrain(item); // sets patchReady once it is off
  const fresh = await getItem(item.id);
  if (fresh && fresh.patchReady) await landPatch(fresh);
}
async function relandFilesFor(item, reland) {
  if (reland.commit && reland.commit !== item.patchCommit) return patchFilesFromCommit(reland.base, reland.commit);
  if (item.patchCommit) { fetchPatchCommit(item); return patchFilesFromCommit(reland.base, item.patchCommit); }
  return patchFilesFor(item);
}
// It would not go back on after all. Off the train by now (or never on it), so
// only the rebuild is left.
async function relandRefused(item, project, why) {
  console.log(`[triage] ${item.id}: couldn't put the change back — ${why}`);
  const { triage: asked } = item;
  const reason = String((triage.decisionOf(item) || {}).reason || "").slice(0, 4000);
  const notes = await appendNote(item, triage.noteText("fallback", { why, reason, takeOver: asked.takeOver }), { key: noteKeys.triage(asked.id) });
  await setItem(item, {
    patchReady: false, patchAttempts: 0, notes, fixNote: triage.fixNoteFor(item, { why }),
    triage: { ...asked, route: "fallback", reland: null },
    ...(testRounds.recordRoute(item, { at: asked.id, route: "fallback", triageMinutes: asked.minutes }) || {}),
  });
  if (asked.reland.kept) { // still on the train: today's revert, then the rebuild
    await setItem(item, { revertRequested: true, rebuildAfterRevert: true });
    await processRevertFromTrain(item);
  } else if (asked.from === "landing") {
    const plan = selfHealPlan(item, project, asked.why, { ignoreLock: await fixesRelease(item, project) });
    await setItem(item, plan.fields);
    if (plan.action === "rebuild") queueBuildRequest(project, item.id);
  } else await rebuildSentBack(item, project);
}

// "Put the same change back" is for one patch only. Once that is answered, by a
// landing or by any of processApplyPatch's own refusals, the next build's patch
// must not be read from its files, and a commit that was kept for it comes off.
// Given up on with nothing else under way, the ticket gets its usual rebuild.
async function settleReland(item) {
  const now = await getItem(item.id);
  if (!now || now.patchReady || !triage.relandOf(now)) return;
  const { kept } = now.triage.reland;
  const off = now.status === "backlog";
  const underWay = !!(now.blocked && now.blocked.reason) || now.buildAfterTrain === true || [...pendingBuildRequests.values()].some((e) => e.ids.has(now.id));
  await patchItem(now.id, { "triage.reland": null, ...(off && kept ? { revertRequested: true, rebuildAfterRevert: !underWay } : {}), updatedAt: new Date().toISOString() });
  if (off && !kept && !underWay) await rebuildSentBack(now, await getProject(now.projectId).catch(() => null));
}

// Patches held for the advisor before they ever landed carry no revertRequested.
async function sweepHeldLandings() {
  const held = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "triage.status" }, op: "EQUAL", value: { stringValue: "requested" } } },
  });
  for (const item of held.filter(triage.heldLanding)) {
    try { await handleSendBack(item); } catch (err) { console.error(`[triage] ${item.id} failed: ${err.stack || err.message}`); }
  }
}

// The cards riding on `shas` (see carriedCardsOn) just lost their content
// with the revert of those commits: send each back to Backlog, so the board
// never shows a Ready for Testing or Approved for Deployment card whose fix
// is no longer on the branch — and never lets finishTrain mark one live on
// a merge that no longer carries it.
async function detachCarriedCards(revertedItem, shas, deployBranch) {
  if (!shas.length || !revertedItem.projectId) return;
  let riders = [];
  try {
    const trainProject = await getProject(revertedItem.projectId).catch(() => null);
    riders = carriedCardsOn(trainProject ? await itemsForTrain(trainProject) : await itemsForProject(revertedItem.projectId), shas).filter((i) => i.id !== revertedItem.id);
  } catch (err) {
    console.log(`[train-revert] ${revertedItem.id}: couldn't look for cards riding on ${shas.map((s) => s.slice(0, 7)).join(", ")} (${err.message}) — the next sweep's Deploy verification is the backstop`);
    return;
  }
  for (const rider of riders) {
    const notes = await appendNote(
      rider,
      `Sent back to Backlog: this card's change rode on \`${deployBranch}\` inside ticket ${revertedItem.id}'s commit ${String(rider.carriedByCommit).slice(0, 7)}, ` +
      `which has just been reverted off the branch (${revertedItem.ejectedFromTrain ? "Eject from train" : "Failed testing"} on that ticket) — so this fix is no longer on the train either. ` +
      `A fresh Ready for Dev sweep rebuilds it on top of whatever the branch looks like then.`
    );
    // Sent back for the other ticket's sake, not its own: recorded, uncounted.
    const loop = testRounds.recordSendBack(rider, { at: new Date(), by: "automation", category: "Not landed", line: `The commit it shared with ticket ${revertedItem.id} was taken off the train`, cause: "ticket-conflict", counted: false });
    await patchItem(rider.id, {
      ...(loop || {}),
      ...fixAgain(rider),
      status: "backlog",
      deployCommit: null,
      carriedByCommit: null,
      carriedByItem: null,
      revertRequested: false,
      revertBlockedBy: [],
      updatedAt: new Date().toISOString(),
      notes,
    });
    console.log(`[train-revert] ${rider.id}: rode on ${String(rider.carriedByCommit).slice(0, 7)} — sent back to Backlog with ${revertedItem.id}`);
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Finds the deploy-backlog-tracker.yml run this script's own `gh workflow
// run` dispatch just started, so the merging item can carry a real link to
// "the run that's supposed to ship this" rather than nothing at all.
// workflow_dispatch is an explicit API call, not a webhook — there's no
// run id handed back from triggering it, only from listing runs
// afterward, and the new run can take a few seconds to even appear in
// that list, hence the short retry loop. Matches on event type
// (workflow_dispatch, not push — a human's own merge around the same time
// would trigger a push-triggered run instead) and createdAt >= the moment
// we dispatched, so a concurrent unrelated dispatch can't be mismatched
// onto this item.
function findDispatchedDeployRun(dispatchedAtISO, workflow = "deploy-backlog-tracker.yml", { attempts = 5, gh = (args) => run("gh", args) } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const json = gh([
        "run", "list", "--repo", REPO, "--workflow", workflow,
        "--branch", "main", "--limit", "5",
        "--json", "databaseId,url,createdAt,status,conclusion,event",
      ]);
      const match = JSON.parse(json).find((r) => r.event === "workflow_dispatch" && r.createdAt >= dispatchedAtISO);
      if (match) return match;
    } catch (err) {
      console.log(`[merge-pr] couldn't list ${workflow} runs (${err.message})`);
      return null;
    }
    if (attempt < attempts - 1) sleepSync(3000);
  }
  return null;
}

// ── Tracking every deploy a train merge starts (deployRuns) ────────────────
// finishTrain starts up to four follow-ups on main, and a card used to follow
// only the first (deployRunUrl/deployConclusion). Because every train bumps
// version.js, the console's own deploy was "the" deploy of every project's
// cards, so a Display Types card turned green while dsp-api-deploy.yml had
// failed or the prototype had never been rebuilt. Now each card carries
// `deployRuns`: one {workflow, dispatchedAt, runUrl, conclusion} per
// follow-up this merge actually needs, and deployConclusion/deployRunUrl are
// the roll-up of them (rollUpDeployRuns).
const VERSION_JS = "backlog-tracker/public/js/version.js";
const PROTOTYPE_WORKFLOW = "dsp-prototype.yml";
const FAQ_SYNC_WORKFLOW = "faq-content.yml";
const CONSOLE_DEPLOY_WORKFLOW = "deploy-backlog-tracker.yml";
// Workflows that deploy all of main, so a newer success carries this merge:
// the console's, and every hosted service's (HOSTED_DEPLOYS; each checks out
// main). deploy-pharmacy-screen.yml was missing from this set until 6 Dec
// 2026: a failed Pharmacy Screen deploy was never re-run, and a later
// successful one was never adopted, so twelve cards read "Live · deploy
// failure" for up to ten days after the deploy that carried them had passed.
const HEALABLE_DEPLOYS = new Set([CONSOLE_DEPLOY_WORKFLOW, ...HOSTED_DEPLOYS.map((d) => d.workflow)]);

// Does this merge change what deploy-backlog-tracker.yml deploys (the console
// and faq/), other than the version bump every train makes?
function consoleDeployNeeded(paths) {
  const entry = TRAIN_MERGE_DISPATCHES.find((d) => d.workflow === CONSOLE_DEPLOY_WORKFLOW);
  return (paths || []).some((p) => p && p !== VERSION_JS && underAny(p, entry.sources));
}

// The deployRuns a merge of `paths` starts. `outcome` says what finishTrain
// managed to dispatch: { console: bool, hosted: [workflow], faq: bool }.
// A dispatch that threw is "not-dispatched"; the prototype is a build-info
// check rather than a run (the 10-minute scheduled run in its concurrency
// group can supersede the dispatched one), so it stays pending either way.
function planDeployRuns(paths, outcome, dispatchedAt) {
  const entry = (workflow, conclusion = "pending") => ({ workflow, dispatchedAt, runUrl: null, conclusion });
  const out = [];
  if (consoleDeployNeeded(paths)) out.push(entry(CONSOLE_DEPLOY_WORKFLOW, outcome.console ? "pending" : "not-dispatched"));
  if (rebuildWorkflowsFor(paths).includes(PROTOTYPE_WORKFLOW)) out.push(entry(PROTOTYPE_WORKFLOW));
  for (const w of deployWorkflowsFor(paths)) out.push(entry(w, (outcome.hosted || []).includes(w) ? "pending" : "not-dispatched"));
  if (outcome.faq) out.push(entry(FAQ_SYNC_WORKFLOW));
  return out;
}

// The card's roll-up. "pending" while any entry is, else "failure" if any
// entry is anything but a success, "success" when all are, and
// "not-applicable" for an empty list. runUrl: the failing run, else the
// first pending one.
function rollUpDeployRuns(runs) {
  if (!Array.isArray(runs) || !runs.length) return { deployConclusion: "not-applicable", deployRunUrl: null };
  const failed = runs.find((r) => r.conclusion !== "pending" && r.conclusion !== "success");
  const pending = runs.find((r) => r.conclusion === "pending");
  const firstWithUrl = (list) => (list.find((r) => r.runUrl) || {}).runUrl || null;
  if (pending) return { deployConclusion: "pending", deployRunUrl: failed && failed.runUrl ? failed.runUrl : firstWithUrl([pending, ...runs.filter((r) => r.conclusion === "pending")]) };
  if (failed) return { deployConclusion: "failure", deployRunUrl: failed.runUrl || null };
  return { deployConclusion: "success", deployRunUrl: firstWithUrl(runs) };
}

// The hash source_stamp() in dsp-integration/scripts/rebuild-prototype.sh
// computes for `ref`, so build-info.json's sourceStamp can be compared with
// origin/main without a checkout of it.
function prototypeSourceStamp(ref, { git = (args, opts) => run("git", args, opts) } = {}) {
  const listing = git(["-C", "dsp-integration", "ls-tree", "-r", ref, "--", "apps", "packages", "package.json", "package-lock.json", "scripts/rebuild-prototype.sh"]);
  const lines = listing.split("\n").filter((l) => l && !l.includes("apps/admin/public/demo/"));
  // `git hash-object --stdin` of the lines, each newline-terminated, as the
  // script's pipeline feeds it.
  return git(["hash-object", "--stdin"], { input: lines.length ? lines.join("\n") + "\n" : "", stdio: ["pipe", "pipe", "pipe"] });
}

// Is the checked-in prototype bundle on origin/main built from main's source?
function prototypeBuildCurrent({ git = (args, opts) => run("git", args, opts) } = {}) {
  git(["fetch", "origin", "main", "--quiet"]);
  const info = JSON.parse(git(["show", "origin/main:dsp-integration/prototype/build-info.json"]));
  return Boolean(info.sourceStamp) && info.sourceStamp === prototypeSourceStamp("origin/main", { git });
}

// Resolves one pending deployRuns entry. `ctx` holds the per-tick caches that
// let a train's cards share one lookup per run: { runs: Map, heal: Map,
// proto: {value}, gh }. Returns the entry unchanged while it is still going.
function resolveDeployRun(entry, ctx, mergeCommit = null) {
  const out = resolveDeployRunOnce(entry, ctx, mergeCommit);
  // A run that never reports back must not read "Deploying…" for ever.
  if (out.conclusion === "pending") {
    const sinceMs = Date.parse(String(entry.dispatchedAt || ""));
    const nowMs = ctx.now !== undefined ? ctx.now : Date.now();
    if (Number.isFinite(sinceMs) && nowMs - sinceMs > DEPLOY_PENDING_MAX_MS) return { ...out, conclusion: "unknown" };
  }
  return out;
}

// The old per-card deploy record (deployRunUrl) heals a failed run, and
// also a cancelled one: on 21 Oct 2026 the console deploy was dispatched 27
// times in a row, each dispatch cancelled the queued one before it, and 18
// cards read "cancelled" although the deploy that carried them succeeded.
function legacyDeployHealable(conclusion) {
  return conclusion === "failure" || conclusion === "cancelled";
}

// A pending deploy entry older than this becomes "unknown" (a failure for the
// roll-up, with a note), so a card never reads Deploying… indefinitely.
const DEPLOY_PENDING_MAX_MS = 2 * 60 * 60 * 1000;

function resolveDeployRunOnce(entry, ctx, mergeCommit) {
  const gh = ctx.gh || ((args) => run("gh", args));
  // Settled for good: a success. A failed run is looked at again (its re-run
  // may have passed), like a card's failure was before deployRuns.
  if (entry.conclusion === "success") return entry;
  // A dispatch that never happened: it clears when someone dispatches the
  // workflow on main and it succeeds. Every deploy workflow takes all of main,
  // so a success after the merge that carries this merge's commit counts.
  if (entry.conclusion === "not-dispatched" && entry.workflow !== PROTOTYPE_WORKFLOW) {
    const key = `${entry.workflow}|nd|${entry.dispatchedAt}`;
    if (!ctx.runs.has(key)) {
      let found = null;
      try {
        const rows = JSON.parse(gh(["run", "list", "--repo", REPO, "--workflow", entry.workflow, "--branch", "main", "--limit", "20",
          "--json", "databaseId,url,createdAt,status,conclusion,headSha"]) || "[]");
        found = rows.find((r) => r.status === "completed" && r.conclusion === "success" && String(r.createdAt) >= String(entry.dispatchedAt)
          && (HEALABLE_DEPLOYS.has(entry.workflow) || !mergeCommit || sameSha(r.headSha, mergeCommit))) || null;
      } catch (err) {
        console.log(`[deploy-status] couldn't look for a later ${entry.workflow} run (${scrubSecrets(err.message)}) — will retry`);
      }
      ctx.runs.set(key, found);
    }
    const found = ctx.runs.get(key);
    return found ? { ...entry, runUrl: found.url || entry.runUrl || null, conclusion: "success" } : entry;
  }
  if (entry.conclusion === "not-dispatched") return entry;
  if (entry.workflow === PROTOTYPE_WORKFLOW) {
    if (!ctx.proto) {
      try { ctx.proto = { value: (ctx.prototypeCurrent || prototypeBuildCurrent)() }; }
      catch (err) { console.log(`[deploy-status] couldn't check the prototype build (${scrubSecrets(err.message)}) — will retry`); ctx.proto = { value: false }; }
    }
    return ctx.proto.value ? { ...entry, conclusion: "success" } : entry;
  }
  const key = `${entry.workflow}|${entry.runUrl || entry.dispatchedAt}`;
  if (!ctx.runs.has(key)) {
    let match = null;
    const runId = entry.runUrl ? (String(entry.runUrl).match(/\/runs\/(\d+)/) || [])[1] : null;
    try {
      if (runId) match = JSON.parse(gh(["run", "view", runId, "--repo", REPO, "--json", "status,conclusion,url"]));
      else match = findDispatchedDeployRun(entry.dispatchedAt, entry.workflow, { attempts: 1, gh });
    } catch (err) {
      console.log(`[deploy-status] couldn't read ${entry.workflow} run (${scrubSecrets(err.message)}) — will retry`);
    }
    ctx.runs.set(key, match);
  }
  const match = ctx.runs.get(key);
  if (!match) return entry;
  const url = match.url || entry.runUrl || null;
  if (match.status !== "completed") return { ...entry, runUrl: url, conclusion: "pending" };
  let conclusion = match.conclusion || "unknown";
  let finalUrl = url;
  if (conclusion !== "success" && HEALABLE_DEPLOYS.has(entry.workflow)) {
    const runId = (String(url || "").match(/\/runs\/(\d+)/) || [])[1];
    if (runId && conclusion !== "skipped") {
      const verdict = healFailedDeploy(runId, ctx.heal, gh, entry.workflow);
      if (verdict.action === "rerun" || verdict.action === "wait") return { ...entry, runUrl: url, conclusion: "pending" };
      if (verdict.action === "adopt") { conclusion = "success"; finalUrl = verdict.run.url; }
    }
  }
  return { ...entry, runUrl: finalUrl, conclusion };
}

// The note a card gets the first time its roll-up turns to failure. Each case
// says what actually clears it: a never-dispatched workflow is dispatched (the
// next sweep adopts a success after the merge); a timed-out entry is looked at;
// a failed run is re-run with "Re-run jobs" on that same run, which is the run
// the card follows (a fresh faq-content.yml run is never looked at).
function deployFailureNote(runs) {
  const bad = (runs || []).filter((r) => r.conclusion !== "pending" && r.conclusion !== "success");
  const label = (r) => r.conclusion === "not-dispatched" ? "never dispatched" : r.conclusion === "unknown" ? "no result after 2 hours" : r.conclusion;
  const named = bad.map((r) => `${r.workflow} (${label(r)}${r.runUrl ? `: ${r.runUrl}` : ""})`).join(", ");
  const fixes = bad.map((r) => {
    if (r.conclusion === "not-dispatched") return `${r.workflow}: dispatch it on main (Actions → Run workflow); the next sweep adopts a successful run started after the merge`;
    if (r.conclusion === "unknown") return `${r.workflow}: open its runs on main; a successful run after the merge is adopted, otherwise dispatch it`;
    if (HEALABLE_DEPLOYS.has(r.workflow)) return `${r.workflow}: use Re-run jobs on that run, or start a new run on main (a newer success is adopted)`;
    return `${r.workflow}: use Re-run jobs on that same run (a new run started by hand is not looked at)`;
  }).join("; ");
  return `The merge is on main, but ${named} did not succeed, so the service it deploys is not live. The card stays in Merged to Main. To clear it — ${fixes}.`;
}

async function processMergePr(item) {
  console.log(`[merge-pr] ${item.id}: ${item.title || item.desc}`);
  const prNumber = item.mergePrNumber;
  if (!prNumber) {
    console.log(`[merge-pr] ${item.id}: no mergePrNumber set, skipping`);
    return;
  }

  // Fetch state alongside the file list in one call — needed before
  // merging either way. Same class of "already-done treated as stuck"
  // bug as processApplyPatch's own no-diff branch above (see its comment):
  // an item can legitimately reach here
  // with mergeReady:true pointing at a PR that's already been merged by
  // some other path (e.g. an interactive session merging it directly —
  // see item RR68JuZDRHtZncsfwyKl the same day, merged via GitHub's API
  // rather than this script). `gh pr merge` on an already-merged PR fails
  // ("Pull request is already merged"), and the old code treated any
  // merge failure as "retry next run" — which never stops being true for
  // an already-merged PR, so the item sat at ready-to-publish forever.
  // Checking state up front and skipping straight to the success path
  // when it's already MERGED makes this idempotent instead.
  let touchesBacklogTracker = false;
  let touchesWorkflows = false;
  let prState = null;
  try {
    const viewJson = run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "files,state"]);
    const parsed = JSON.parse(viewJson);
    touchesBacklogTracker = (parsed.files || []).some((f) => f.path.startsWith("backlog-tracker/"));
    touchesWorkflows = (parsed.files || []).some((f) => f.path.startsWith(WORKFLOW_PATH_PREFIX));
    prState = parsed.state; // "OPEN" | "CLOSED" | "MERGED"
  } catch (err) {
    console.log(`[merge-pr] ${item.id}: couldn't read PR #${prNumber}'s file list/state (${err.message}) — will trigger the backlog-tracker deploy anyway to be safe, and still attempt the merge below`);
    touchesBacklogTracker = true;
  }

  if (prState === "OPEN" && touchesWorkflows) {
    // Never merged by the pipeline: a workflow file runs with every repo
    // secret, and the only review a mergeReady item has had is the
    // Routine's CI check. A person merges it on GitHub; the next Deploy
    // notify then finds it MERGED and records it below.
    console.log(`[merge-pr] ${item.id}: PR #${prNumber} changes ${WORKFLOW_PATH_PREFIX} — leaving the merge to a human`);
    const notes = await appendNote(
      item,
      `Not merged by the pipeline: PR #${prNumber} changes files under ${WORKFLOW_PATH_PREFIX}, which the automation never merges on its own. Review and merge it on GitHub, then click Notify Claude — Deploy again to record it as live. mergeReady has been cleared.`
    );
    await patchItem(item.id, { mergeReady: false, updatedAt: new Date().toISOString(), notes });
    return;
  }

  if (prState === "CLOSED") {
    // Closed WITHOUT merging is a genuinely different problem from either
    // "still open" or "already merged" — retrying a merge on it would
    // fail forever exactly like the already-merged case, but silently
    // advancing to published-live here would be actively wrong (nothing
    // was actually merged). Leave a clear note instead of looping.
    console.log(`[merge-pr] ${item.id}: PR #${prNumber} is CLOSED (not merged) — leaving mergeReady set for a human to check, not retrying`);
    const notes = await appendNote(
      item,
      `PR #${prNumber} was closed without merging. mergeReady is left as-is (not cleared) so this doesn't silently disappear, but the automation won't keep retrying a merge that will never succeed — a human needs to look at why it was closed and either reopen/re-point mergePrNumber, or move this item back manually.`
    );
    await patchItem(item.id, { updatedAt: new Date().toISOString(), notes });
    return;
  }

  if (prState !== "MERGED") {
    try {
      run("gh", ["pr", "merge", String(prNumber), "--merge", "--repo", REPO]);
    } catch (err) {
      // Same treatment processApplyPatch's own failures already get: note
      // it on the card immediately, count the attempt, and stop retrying
      // (clearing mergeReady) after MAX_PATCH_ATTEMPTS rather than leaving
      // this card "Waiting for Notify Claude — Deploy" forever with the
      // reason visible only in the Actions log.
      try {
        await recordAttemptFailure(item, err, { attemptsField: "mergeAttempts", readyField: "mergeReady", verb: "merge the PR for" });
      } catch (noteErr) {
        console.error(`[merge-pr] ${item.id}: couldn't record the failure on the item either: ${noteErr.message}`);
      }
      return;
    }
  } else {
    console.log(`[merge-pr] ${item.id}: PR #${prNumber} is already MERGED — skipping the merge attempt, proceeding straight to the success path`);
  }

  // The actual merge commit this PR landed as — recorded on the card so
  // "which build do I check this in" has a real, per-ticket answer instead
  // of only the shared testVersion several cards can carry at once (see
  // cardHTML's own deployBadge comment). Only resolvable AFTER the merge
  // (gh pr view's mergeCommit is null on a still-open PR), so this is a
  // fresh lookup, not the state captured further up.
  let mergeCommit = null;
  try {
    const mergedJson = run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "mergeCommit"]);
    const parsedMerged = JSON.parse(mergedJson);
    mergeCommit = parsedMerged.mergeCommit && parsedMerged.mergeCommit.oid ? parsedMerged.mergeCommit.oid : null;
  } catch (err) {
    console.log(`[merge-pr] ${item.id}: couldn't read PR #${prNumber}'s merge commit (${err.message}) — leaving mergeCommit unset`);
  }

  // A merge performed with this workflow's own GITHUB_TOKEN does NOT
  // trigger other workflows' `on: push` — GitHub deliberately suppresses
  // that to prevent infinite loops (see deploy-backlog-tracker.yml's own
  // `on: push` for backlog-tracker/**). Without this, every PR merged by
  // this pipeline lands on main but Cloud Functions/Hosting/Firestore
  // rules silently never redeploy, even though the board shows
  // "published-live". `gh workflow run` (an explicit API dispatch, not a
  // push event) is exempt from that suppression, so trigger the deploy
  // directly whenever the merge actually touched backlog-tracker/.
  //
  // deployRunUrl/deployConclusion below are this dispatch's own outcome,
  // recorded on the card (see cardHTML's deployBadge) so confirming a
  // batch of cards is genuinely live stops meaning "fetch the deployed
  // app.js and compare its hash against main by hand" — the gap that
  // required exactly that, by hand, the night this was written.
  // deployConclusion starts "pending" whether or not the run was found
  // yet; main()'s own reconcileDeployStatuses() sweep picks it up and
  // fills in the real conclusion once the run actually finishes, since
  // this job doesn't wait around for that itself.
  let deployRunUrl = null;
  let deployConclusion = "not-applicable";
  if (touchesBacklogTracker) {
    const dispatchedAt = new Date().toISOString();
    try {
      run("gh", ["workflow", "run", "deploy-backlog-tracker.yml", "--repo", REPO, "--ref", "main"]);
      console.log(`[merge-pr] ${item.id}: triggered deploy-backlog-tracker.yml`);
    } catch (err) {
      console.log(`[merge-pr] ${item.id}: failed to trigger deploy-backlog-tracker.yml (${err.message}) — merge still succeeded, but the live site may be stale until the next deploy`);
    }
    const deployRun = findDispatchedDeployRun(dispatchedAt);
    deployRunUrl = deployRun ? deployRun.url : null;
    deployConclusion = "pending";
  }

  const notes = await appendNote(
    item,
    prState === "MERGED"
      ? `PR #${prNumber} was already merged (not by this script) — confirming that here and moving to published-live rather than treating it as unmerged work still to do.`
      : `Merged PR #${prNumber} to main from the automated backlog pipeline.`
  );
  await patchItem(item.id, {
    status: "published-live",
    mergeReady: false,
    mergeAttempts: 0,
    updatedAt: new Date().toISOString(),
    mergedAt: new Date().toISOString(),
    prUrl: `https://github.com/${REPO}/pull/${prNumber}`,
    prNumber: Number(prNumber),
    notes,
    ...(mergeCommit ? { mergeCommit } : {}),
    ...(deployRunUrl ? { deployRunUrl } : {}),
    deployConclusion,
  });
  await dropPatchFiles(item.id);
  console.log(`[merge-pr] ${item.id}: merged PR #${prNumber}, moved to published-live${mergeCommit ? ` (${mergeCommit.slice(0, 7)})` : ""}`);
}

// How long processDeployTrain waits for a train PR's checks inside one run
// before giving up and letting the next scheduled run pick it up. The job
// polls every 2 minutes anyway, so there is nothing to gain by holding a
// runner open longer than this — trainReady stays set and the wait simply
// continues on the next tick.
const TRAIN_CI_POLLS = 10;
const TRAIN_CI_POLL_MS = 15000;

// ── A train waiting on CI starts its own next run (4 Oct 2026) ──────────────
// A deploy run polls the train PR's checks for TRAIN_CI_POLLS x
// TRAIN_CI_POLL_MS (2.5 min); e2e-quick takes ~8, so almost every deploy ends
// "checks still running — will retry on the next run". That next run was the
// */2 schedule, which GitHub throttled to one run every 75-90 minutes that
// night (02:29, 03:44, 05:15): PR #311 sat green and mergeable for 20+
// minutes, #308 likewise. Now the run that leaves a train waiting dispatches
// the following run itself (workflow_dispatch is allowed from GITHUB_TOKEN;
// the concurrency group queues it behind this one), so a train merges within
// a couple of minutes of going green. Bounded: after FOLLOW_UP_MAX_WAIT_MS of
// waiting it stops re-dispatching and the schedule remains the safety net.
const FOLLOW_UP_MAX_WAIT_MS = 45 * 60 * 1000;
const followUpReasons = [];
function followUpDue(waitingSinceMs, nowMs = Date.now()) {
  return !waitingSinceMs || nowMs - waitingSinceMs < FOLLOW_UP_MAX_WAIT_MS;
}
function dispatchFollowUpRun() {
  if (!followUpReasons.length) return false;
  try {
    run("gh", ["workflow", "run", "backlog-automation.yml", "--repo", REPO, "--ref", "main"]);
    console.log(`[follow-up] dispatched the next automation run now (${followUpReasons.join("; ")}) rather than waiting for the schedule`);
    return true;
  } catch (err) {
    console.log(`[follow-up] couldn't dispatch the next run (${scrubSecrets(err.message)}) — the schedule will pick it up`);
    return false;
  } finally {
    followUpReasons.length = 0;
  }
}

// Collapses `gh pr view --json statusCheckRollup` into one word. The rollup
// mixes two shapes — CheckRun (status + conclusion) and StatusContext
// (state) — so both are handled; an empty rollup is "none" (this repo runs
// no pull_request-triggered workflows today, so that is the normal case)
// and is treated as nothing to wait for, not as a failure.
// Checks a train PR must have PASSED before it merges (bPcnbXZNC4vFnhft8AMz,
// Rob 2 Oct 2026: e2e-quick genuinely blocks; no bot bypass). Before this,
// an empty rollup ("none") read as "not pending" and the train merged ~2 s
// after the PR opened, before any check had even registered — PR #293's
// e2e-quick then failed with 0 jobs because its PR was already merged.
const REQUIRED_TRAIN_CHECKS = ["e2e-quick"];

// rollupState() over everything reported, plus: every required check must be
// present and successful. A required check not reported yet is "pending"
// (keep waiting; the caller leaves trainReady set so the next scheduled run
// resumes) — never "success".
// A check GitHub itself never ran to completion — cancelled, timed out, or
// never given a runner ("The job was not acquired by Runner of type hosted
// even after multiple attempts", PR #327, 5 Oct 2026) — says nothing about
// the train's code. It used to read as "failure", so an approved train was
// parked as red and waited for someone to click Deploy to Main again. It now
// reads as "infra": processDeployTrain re-runs the check and keeps waiting.
// A real failure anywhere still wins.
const INFRA_CONCLUSIONS = new Set(["CANCELLED", "TIMED_OUT", "STARTUP_FAILURE", "STALE"]);
function isInfraCheck(c) {
  if (c.status && String(c.status).toUpperCase() !== "COMPLETED") return false;
  return INFRA_CONCLUSIONS.has(String(c.conclusion || c.state || "").toUpperCase());
}
function trainChecksState(rollup, required = REQUIRED_TRAIN_CHECKS) {
  const listAll = Array.isArray(rollup) ? rollup : [];
  // A cancelled check says nothing once another run of the same check on this
  // head passed or is going (decidingRun's rule, for the PR's checks).
  const sameCheck = (a, b) => (a.name || a.context) === (b.name || b.context) && (a.workflowName || "") === (b.workflowName || "");
  const infra = listAll.filter((c) => isInfraCheck(c) && !listAll.some((o) => o !== c && !isInfraCheck(o) && sameCheck(o, c)));
  const list = listAll.filter((c) => !isInfraCheck(c));
  const all = rollupState(list);
  if (all === "failure") return "failure";
  if (infra.length) return "infra";
  for (const name of required) {
    const mine = list.filter((c) => (c.name || c.context) === name);
    if (!mine.length) return "pending";
    const verdict = rollupState(mine);
    if (verdict !== "success") return verdict;
  }
  return all === "none" ? "success" : all;
}

// The train PR's checks without the suites the deploy gate has already passed
// on this content. Deploy to Main reads the train's tests on the final head
// (main merged in), then adds the version bump and opens the PR. GitHub's
// pull_request path filter looks at the PR's whole diff, so the push of the
// bump starts the same suites again on a head that differs by version.js
// alone, which no suite reads; the deploy used to wait for that second run
// (PR #613, 16 Nov 2026: green at 19:44, merged at 20:04 after a 30-minute
// repeat). `gateWorkflowNames` are the display names of the gate's green
// workflows; a required check is never dropped. Pure.
function withoutGateTestedChecks(rollup, gateWorkflowNames, required = REQUIRED_TRAIN_CHECKS) {
  const names = new Set((gateWorkflowNames || []).filter(Boolean));
  if (!Array.isArray(rollup) || !names.size) return rollup;
  return rollup.filter((c) => required.includes(c.name || c.context) || !names.has(c.workflowName));
}

// A workflow file's display name (`name:` at the top), which is what a PR's
// check rollup calls it. Null when it can't be read.
function workflowDisplayName(file) {
  try {
    const m = /^name:\s*(.+?)\s*$/m.exec(fs.readFileSync(path.join(process.cwd(), ".github/workflows", file), "utf8"));
    return m ? m[1].replace(/^(['"])(.*)\1$/, "$2") : null;
  } catch { return null; }
}

// GitHub holds a workflow run on a bot-opened PR as `action_required` until
// someone approves it, and a held run reports no check at all — so the
// required e2e-quick would never appear and the train would wait forever
// (PR #295, 2 Oct 2026; the same hold is why every earlier train PR's
// e2e-quick "failed with 0 jobs" once the PR had already merged). This
// workflow has `actions: write`, so it approves the held runs on its own
// train PR's head commit: the train's content is already on the
// integration branch, built and tested there by the push-triggered run.
// Never throws; a failure just leaves the check pending and is logged.
function approveHeldRuns(headSha) {
  if (!headSha) return 0;
  let approved = 0;
  try {
    const ids = JSON.parse(run("gh", ["api", `repos/${REPO}/actions/runs?head_sha=${headSha}&status=action_required&per_page=20`, "-q", "[.workflow_runs[].id]"]) || "[]");
    for (const id of ids) {
      try { run("gh", ["api", "-X", "POST", `repos/${REPO}/actions/runs/${id}/approve`]); approved++; }
      catch (err) { console.log(`[deploy-train] couldn't approve held run ${id}: ${scrubSecrets(err.message)}`); }
    }
  } catch (err) {
    console.log(`[deploy-train] couldn't list held runs for ${String(headSha).slice(0, 7)}: ${scrubSecrets(err.message)}`);
  }
  if (approved) console.log(`[deploy-train] approved ${approved} held workflow run(s) on ${String(headSha).slice(0, 7)}`);
  return approved;
}

// How many times one train PR head may have its GitHub-side check failures
// re-run before the train is parked as red after all.
const TRAIN_CI_INFRA_RERUNS = 2;
// How many times a train PR that turned "conflicting" only because main
// moved under it is sent round again before it is left for a person.
const TRAIN_MAIN_MOVED_RETRIES = 3;

// Re-runs the workflow runs behind the "infra" checks in a rollup. A check
// run's detailsUrl is .../actions/runs/<runId>/job/<jobId>. Never throws.
function rerunInfraChecks(rollup) {
  const ids = new Set();
  for (const c of (Array.isArray(rollup) ? rollup : []).filter(isInfraCheck)) {
    const m = String(c.detailsUrl || c.targetUrl || "").match(/\/actions\/runs\/(\d+)/);
    if (m) ids.add(m[1]);
  }
  let rerun = 0;
  for (const id of ids) {
    try { run("gh", ["api", "-X", "POST", `repos/${REPO}/actions/runs/${id}/rerun`]); rerun++; }
    catch (err) { console.log(`[deploy-train] couldn't re-run workflow run ${id}: ${scrubSecrets(err.message)}`); }
  }
  return rerun;
}

function rollupState(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return "none";
  let pending = false;
  for (const check of rollup) {
    if (check.status && String(check.status).toUpperCase() !== "COMPLETED") { pending = true; continue; }
    const verdict = String(check.conclusion || check.state || "").toUpperCase();
    if (!verdict) { pending = true; continue; }
    if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(verdict)) continue;
    return "failure";
  }
  return pending ? "pending" : "success";
}

function viewTrainPr(prNumber) {
  const json = run("gh", ["pr", "view", String(prNumber), "--repo", REPO,
    "--json", "number,state,url,mergeable,statusCheckRollup,files,headRefOid"]);
  return JSON.parse(json);
}

// A merge made with this workflow's own GITHUB_TOKEN never fires another
// workflow's `on: push`, so the push-triggered docs sync (dsp-board.yml)
// only ever ran for human-merged PRs — PR #284 changed the DSP project's
// REQUIREMENTS.md and README.md and nothing synced. This does it here, from
// projects/{id}.repoFolder, and records the outcome on projects/{id}.docsSync
// (see docs-sync-lib.js) so a refusal shows on the board. Never throws: the
// merge has already happened and must still finish bookkeeping.
// The git half of the docs sync's io, shared by the post-merge sync and the
// main-moved sweep: file text and a file's own last commit, both at `ref`.
// `cwd` is only for tests that run it against a disposable repo.
function gitDocsIo(ref, cwd) {
  const opts = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], ...(cwd ? { cwd } : {}) };
  return {
    readFile: (p) => { try { return execFileSync("git", ["show", `${ref}:${p}`], opts); } catch { return null; } },
    lastCommitFor: (p) => { try { return execFileSync("git", ["log", "-1", "--format=%H", ref, "--", p], opts).trim() || null; } catch { return null; } },
    listFiles: () => execFileSync("git", ["ls-tree", "-r", "--name-only", ref], opts).split("\n").filter((p) => p.endsWith("board-docs.json")),
  };
}

// The Firestore half, for one project.
function projectDocsIo(project) {
  return {
    getProject: () => getProject(project.id),
    patchProject: (fields) => patchProject(project.id, fields),
    putDoc: (kind, fields) => putProjectDoc(project.id, kind, fields),
    getDoc: (kind) => getProjectDoc(project.id, kind),
    listProjectDocs: () => listProjectDocsFor(project.id),
    putProjectDocContent: (docId, fields) => patchProjectDocFields(docId, fields),
    getProjectDocContent: (docId) => getProjectDocById(docId),
    getProjectDoc: (docId) => getProjectDocOrNull(docId),
    createProjectDoc: (fields) => createProjectDocFields(fields),
    now: () => new Date(),
  };
}

async function syncDocsAfterMerge(project, mergeCommit) {
  try {
    let ref = mergeCommit;
    try { run("git", ["fetch", "origin", "main", "--quiet"]); } catch { /* use what we have */ }
    if (!ref) ref = run("git", ["rev-parse", "origin/main"]);
    const result = await syncProjectDocs(project, ref, { ...gitDocsIo(ref), ...projectDocsIo(project) });
    if (result.skipped) console.log(`[docs-sync] ${project.id}: skipped — ${result.skipped}`);
    else if (result.ok) console.log(`[docs-sync] ${project.id}: Requirements/README synced at ${ref.slice(0, 7)}, verified byte for byte`);
    else console.log(`[docs-sync] ${project.id}: ${scrubSecrets(result.error)} — recorded on the project as docsSync.error`);
  } catch (err) {
    console.log(`[docs-sync] ${project.id}: unexpected failure (${scrubSecrets(err.message)})`);
  }
}

// Every run, last: if main has moved since the last complete pass, sync every
// project's board docs at its head (docs-sync-lib.js, syncAllProjectDocs). A
// train merge is covered by finishTrain; this covers everything else — a hand
// merge, a hotfix, another project's PR. State: systemStatus/docsSync. Never
// fails the run.
async function syncDocsWhenMainMoves() {
  try {
    try { run("git", ["fetch", "origin", "main", "--quiet"]); } catch { /* use what we have */ }
    const head = run("git", ["rev-parse", "origin/main"]);
    const git = gitDocsIo(head);
    const result = await syncAllProjectDocs({
      head,
      io: {
        getState: async () => {
          const res = await fetch(`${FIRESTORE_BASE}/systemStatus/docsSync`, { headers: await firestoreHeaders() });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`GET systemStatus/docsSync failed: ${res.status} ${await res.text()}`);
          return fdoc((await res.json()).fields || {});
        },
        putState: async (fields) => {
          const fieldPaths = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
          const res = await fetch(`${FIRESTORE_BASE}/systemStatus/docsSync?${fieldPaths}`, {
            method: "PATCH",
            headers: await firestoreHeaders(),
            body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
          });
          if (!res.ok) throw new Error(`PATCH systemStatus/docsSync failed: ${res.status} ${await res.text()}`);
        },
        // Pointers and status only: a project's legacy markdown can be 200k chars.
        listProjects: () => runQuery({
          from: [{ collectionId: "projects" }],
          select: { fields: ["archived", "name", "repoFolder", "repoFolderNotApplicable", "deployBranch", "docs", "docsSync"].map((fieldPath) => ({ fieldPath })) },
        }),
        forProject: (project) => ({ ...git, ...projectDocsIo(project) }),
        now: () => new Date(),
      },
    });
    if (result.skipped) console.log(`[docs-sync] main moved? no — ${result.skipped}`);
    else {
      await syncInterfacesAt(head, git);
      console.log(`[docs-sync] main at ${head.slice(0, 7)}: synced ${result.synced.length} project(s)${result.failed.length ? `, ${result.failed.length} failed (${result.failed.join(", ")}) — attempt ${result.attempts}` : ""}`);
    }
  } catch (err) {
    console.log(`[docs-sync] sweep failed (${scrubSecrets(err.message)})`);
  }
}

// Post-merge bookkeeping, shared by processDeployTrain (the pipeline merged
// it) and reconcileMergedTrains (a person merged it — the workflow-file
// case). Flips every ticket on the train to live, triggers the Firebase
// deploy when the merge touched backlog-tracker/, and resets the branch back
// to main so the next train starts from a clean base.
async function finishTrain(project, deployBranch, prNumber, trainItems, { touchesBacklogTracker, mergeNote }) {
  let mergeCommit = null;
  try {
    const parsed = JSON.parse(run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "mergeCommit"]));
    mergeCommit = parsed.mergeCommit && parsed.mergeCommit.oid ? parsed.mergeCommit.oid : null;
  } catch (err) {
    console.log(`[deploy-train] couldn't read PR #${prNumber}'s merge commit (${err.message}) — leaving mergeCommit unset`);
  }

  // A merge made with this workflow's own GITHUB_TOKEN does NOT trigger
  // other workflows' `on: push` (GitHub's anti-recursion protection), so the
  // Firebase deploy would silently never run. `gh workflow run` is an
  // explicit API dispatch and is exempt — same mechanism processMergePr has
  // always used for a per-ticket PR.
  const dispatchedAt = new Date().toISOString();
  let consoleDispatched = false;
  if (touchesBacklogTracker) {
    try {
      run("gh", ["workflow", "run", CONSOLE_DEPLOY_WORKFLOW, "--repo", REPO, "--ref", "main"]);
      consoleDispatched = true;
      console.log(`[deploy-train] triggered deploy-backlog-tracker.yml for PR #${prNumber}`);
    } catch (err) {
      console.log(`[deploy-train] failed to trigger deploy-backlog-tracker.yml (${err.message}) — the merge still succeeded, but the live site may be stale until the next deploy`);
    }
  }

  // Same rule for a checked-in build (see GENERATED_BUILDS): the train's
  // source is on main now, and "live" means the bundle GitHub Pages serves
  // was built from it. Merging main into the train just before this may
  // itself have moved the source, so this is not redundant with the
  // rebuild the train got when its tickets landed.
  const prFiles = prFilePaths(prNumber);
  const rebuilds = dispatchRebuilds("main", prFiles, "deploy-train");
  // And a hosted service whose source this train changed (HOSTED_DEPLOYS):
  // its deploy workflow's own push trigger never sees this merge either.
  const hostedDeploys = dispatchHostedDeploys(prFiles, "deploy-train");
  const hostedDeploysMissed = deployWorkflowsFor(prFiles).filter((w) => !hostedDeploys.includes(w));

  // Help-centre content a train edited under faq/data/ reaches Firestore
  // only through faq-content.yml's sync job, and that job's `push` trigger
  // never fires for this merge (made with the workflow's own GITHUB_TOKEN —
  // the same suppression the deploy dispatch above exists for). Until this
  // dispatch existed a content ticket's edit sat in the repo until the next
  // hourly export overwrote it with Firestore's older copy: on 25 Sep 2026
  // n0s1LO8ZnbMaf5HwQELP's Roles table shipped in PR #213 at 06:52 and was
  // gone from main by the 07:31 export. faq-sync.js never deletes, and
  // never recreates an id the console has deleted (faqDeletedArticles
  // tombstones), so this is safe to fire on every such merge.
  let faqSynced = false;
  if (trainMergeNeeds("faq-content.yml", prFiles)) {
    try {
      run("gh", ["workflow", "run", "faq-content.yml", "--repo", REPO, "--ref", "main", "-f", "direction=sync"]);
      faqSynced = true;
      console.log(`[deploy-train] triggered faq-content.yml (sync) — PR #${prNumber} changed help-centre content under faq/data/`);
    } catch (err) {
      console.log(`[deploy-train] failed to trigger faq-content.yml sync (${scrubSecrets(err.message)}) — the repo's faq/data edits will not reach Firestore until it is run by hand (Actions → FAQ content → sync)`);
    }
  }

  // What the cards follow: one entry per follow-up this merge needs (see
  // planDeployRuns), rolled up into deployConclusion / deployRunUrl.
  const deployRuns = planDeployRuns(prFiles, { console: consoleDispatched, hosted: hostedDeploys, faq: faqSynced }, dispatchedAt);
  for (const entry of deployRuns) {
    if (entry.conclusion !== "pending" || entry.workflow === PROTOTYPE_WORKFLOW) continue;
    const found = findDispatchedDeployRun(dispatchedAt, entry.workflow, { attempts: entry.workflow === CONSOLE_DEPLOY_WORKFLOW ? 5 : 2 });
    if (found) entry.runUrl = found.url;
  }
  const { deployConclusion, deployRunUrl } = rollUpDeployRuns(deployRuns);
  const followed = deployRuns.map((r) => r.workflow);

  const mergedAt = new Date().toISOString();
  for (const item of trainItems) {
    const notes = await appendNote(
      item,
      `Shipped in the deployment train PR #${prNumber}, merged to main with ${trainItems.length === 1 ? "no other ticket" : `${trainItems.length - 1} other ticket(s)`} from \`${deployBranch}\`.` +
        (item.carriedByCommit
          ? ` This card had no commit of its own: its change rode on ${item.carriedByItem ? `ticket ${item.carriedByItem}'s` : "a sibling's"} commit ${String(item.carriedByCommit).slice(0, 7)}, which is part of this merge — so it is live now, and not before.`
          : "") +
        (mergeNote ? ` Note: merging main into ${deployBranch} for this deploy ${mergeNote}.` : "") +
        (faqSynced ? ` This train changed help-centre content under faq/data/; the repo → Firestore sync (faq-content.yml) was dispatched so the console shows it before the next hourly export.` : "") +
        (deployRuns.length
          ? ` The card follows ${followed.join(", ")} and reads "Live" once every one has succeeded.` +
            (followed.includes(PROTOTYPE_WORKFLOW) ? ` The hosted prototype is a built bundle being rebuilt from main now; it counts as live when its build-info.json sourceStamp matches main's source.` : "")
          : " This merge changed nothing a deploy follows, so there is no deploy to wait for.") +
        (hostedDeploysMissed.length
          ? ` WARNING: this train changed a hosted service's source but its deploy could NOT be dispatched (${hostedDeploysMissed.join(", ")}) — run that workflow by hand on main (Actions → Run workflow) before testing the live site, or the client will be ahead of the API it talks to.`
          : "")
    );
    await patchItem(item.id, {
      status: "published-live",
      updatedAt: mergedAt,
      mergedAt,
      prUrl: `https://github.com/${REPO}/pull/${prNumber}`,
      prNumber: Number(prNumber),
      notes,
      ...(mergeCommit ? { mergeCommit } : {}),
      ...(deployRunUrl ? { deployRunUrl } : {}),
      deployConclusion,
      deployRuns,
    });
    await dropPatchFiles(item.id);
  }

  // Reset the train. The branch's own commits are now on main, so resetting
  // to main loses nothing and gives the next train a clean base — which is
  // also what makes "one version bump per deploy" work. force-with-lease, so
  // a commit pushed onto the branch since our fetch aborts the reset rather
  // than being silently destroyed.
  let resetOk = true;
  try {
    run("git", ["fetch", "origin", "main", deployBranch, "--quiet"]);
    try { run("git", ["reset", "--hard", "--quiet"]); } catch { /* nothing staged */ }
    try { run("git", ["clean", "-fdq"]); } catch { /* nothing to clean */ }
    run("git", ["checkout", "-B", deployBranch, "origin/main", "--quiet"]);
    run("git", ["push", "--force-with-lease", "origin", deployBranch, "--quiet"]);
  } catch (err) {
    resetOk = false;
    console.log(`[deploy-train] couldn't reset ${deployBranch} to main (${scrubSecrets(err.message)}) — the next train will start from the old branch head`);
  }
  run("git", ["checkout", "main", "--quiet"]);

  // Each member project of a release group keeps its own docs: sync every one.
  for (const pid of releaseGroups.trainProjectIdsOf(project)) {
    const member = pid === project.id ? project : await getProject(pid).catch(() => null);
    if (member) await syncDocsAfterMerge(member, mergeCommit);
  }

  // The release has shipped, so a Deploy to Main click made while it was going
  // has nothing left to do. Before trainReady clears, or that click's session
  // reporting now would hand over a train nobody clicked for.
  await consumeDeployClicks(project, { merged: true });
  await patchTrainProjects(project, {
    trainReady: false,
    trainLocked: false,
    trainStatus: "idle",
    trainTestsRed: null, trainHold: null, // describe the train that just shipped, not the next one
    trainNote: resetOk
      ? null
      : `Shipped PR #${prNumber}, but ${deployBranch} could not be reset to main automatically — reset it by hand before the next train.`,
    trainPrNumber: null,
    needsHumanMerge: false,
    updatedAt: new Date().toISOString(),
  });
  console.log(`[deploy-train] ${project.id}: PR #${prNumber} merged — ${trainItems.length} ticket(s) live, ${deployBranch} reset`);

  // The train has merged: it leaves the deploy queue, so a related train
  // queued behind it starts on the next run, and patches held for the next
  // release (deployQueue.lateArrivalAction) land on it. Ask for that run now
  // rather than waiting for the schedule (wPoSOXfp8Em06Vzp3Cz7).
  // A release group's train leaves the queue for every member, and a patch
  // held in any member project lands on the group's fresh train.
  let queueAfter = null;
  for (const pid of releaseGroups.trainProjectIdsOf(project)) queueAfter = (await leaveDeployQueue(pid)) || queueAfter;
  let held = [], marked = [];
  try {
    const all = await itemsForTrain(project);
    held = all.filter((i) => i.status === "backlog" && i.patchReady && i.buildAfterTrain);
    const shipped = new Set(trainItems.map((i) => i.id));
    marked = all.filter((i) => i.releaseFixLanded || releaseFixIds(i).some((id) => shipped.has(id)));
  } catch (err) {
    console.log(`[deploy-train] ${project.id}: couldn't look for held patches (${scrubSecrets(err.message)})`);
  }
  // The release has shipped, so nothing is a fix for it any more.
  for (const i of marked) {
    try { await patchItem(i.id, { ...(i.releaseFix ? { releaseFix: null } : {}), ...(i.releaseFixLanded ? { releaseFixLanded: null } : {}) }); } catch (err) { console.log(`[release-fix] ${i.id}: couldn't clear the mark (${scrubSecrets(err.message)})`); }
  }
  if (held.length) followUpReasons.push(`${project.id}: ${held.length} patch(es) held for the next release can land now`);
  if (queueAfter && queueAfter.entries.length) followUpReasons.push(`${project.id}: merged — the deploy queue moves on`);
  // The other open trains take this release now, not at their own deploy.
  await ownershipSteps.syncOpenTrains(project, deployBranch);
}

// Uses up the Deploy to Main click(s) this run acts on: each member project's
// own latest click, stamped with that click's own time (consumedClickStamp in
// train-lock.js says which clicks are left open, and why). `merged` reads
// every project afresh, for a click made while the run was going; without it
// the run's own project is taken as the run read it.
async function consumeDeployClicks(project, { now = Date.now(), merged = false } = {}) {
  for (const id of releaseGroups.trainProjectIdsOf(project)) {
    const member = !merged && id === project.id ? project : await getProject(id).catch(() => (id === project.id ? project : null));
    const stamp = consumedClickStamp(member, now, { merged });
    if (stamp) await patchProject(id, { deployRequestHandledAt: stamp, updatedAt: new Date().toISOString() });
    else if (consumedClickStamp(member, now, { merged: true })) console.log(`[deploy-train] ${id}: the latest Deploy to Main click's own session has not reported yet — leaving that click open`);
  }
}

// The single Deploy CTA's automation half. The Routine sets
// projects/{id}.trainReady once it has verified every ticket in the DEPLOY
// REQUEST really is on the branch and nothing on the branch is still in
// testing; this merges the whole branch to main as ONE PR.
// ── One refused ticket never holds the release (a1url1yfUzDeQ2TIRPyZ, 23 Dec 2026) ─
// On 23 Dec 2026 one PH Website ticket failed its fact check at deploy and the
// other approved tickets waited behind it all day. A ticket refused for its own
// content now comes off the train by itself, goes back with the reason for a
// rebuild, and the rest is deployed: a Deploy session writes
//   backlogItems/{id}.deployRefusal {status: "open", reason, cause, at}
// before it changes anything, and reports the deploy as "error". This pipeline
// writes the same when a statement changed after its fact check passed.
// Nothing comes off when another ticket is built on it or its revert conflicts:
// the deploy stops, `deployRefusal.stopped` and the project say so by name, and
// it carries on by itself once that ticket is off too.

// projects/{id}.deployRefused: what was refused, so the same train is not offered
// for the same refusal again (card-state.js → deployWithheld).
const refusedAs = (items, reason, action, { retry = false } = {}) => ({ key: cardState.deployTrainKey(items), reason, action, retry, at: new Date() });
const refusedForItself = (i) => !!(i.deployRefusal && i.deployRefusal.status === "open");
const DEPLOY_REFUSED_CATEGORY = "Refused at deploy";

// The approved tickets built on a refused one: they name it as a dependency, or
// their change rode in on its commit. Pure.
function builtOnRefused(refused, onTrain) {
  const ids = new Set(refused.map((i) => i.id));
  return onTrain.filter((i) => !ids.has(i.id) && ((Array.isArray(i.dependsOnItemIds) && i.dependsOnItemIds.some((d) => ids.has(d))) || ids.has(i.carriedByItem)));
}
// Would their commits all come off the branch? Tried, never pushed.
// → null, or { item, blockedBy: [ids] }.
function refusedRevertProblem(refused, deployBranch) {
  checkoutTrain(deployBranch);
  try {
    const order = run("git", ["rev-list", "HEAD", "^origin/main"], { maxBuffer: 64 * 1024 * 1024 }).split("\n");
    const commits = refused.flatMap((item) => (Array.isArray(item.deployCommits) ? item.deployCommits : [item.deployCommit]).filter((sha) => order.includes(sha)).map((sha) => ({ item, sha })))
      .sort((a, b) => order.indexOf(a.sha) - order.indexOf(b.sha));
    for (const { item, sha } of commits) {
      if (revertCommitFor(sha)) continue;
      try { revertCommitHere(sha, item.id); } catch {
        try { run("git", ["revert", "--abort"]); } catch { /* nothing in progress */ }
        const mine = new Set(refused.map((i) => i.id));
        return { item, blockedBy: itemIdsInRange(`${sha}..origin/${deployBranch}`).filter((id) => !mine.has(id)) };
      }
    }
    return null;
  } finally {
    checkoutTrain(deployBranch); // back to the branch as it is on origin
    run("git", ["checkout", "main", "--quiet"]);
  }
}

// The deploy's own look at every ticket's statements: one whose words or sources
// changed since they passed, or one the Deploy session's own check failed or found
// off the list (deployCheckFields refuses it with those as the reason). True when no ticket on the
// train is refused; otherwise they are dealt with and nothing is merged now.
async function noTicketRefused(project, onTrain) {
  for (const item of onTrain) {
    const settled = factCheck.deployCheckFields(item);
    if (settled) await setItem(item, settled);
    const problem = refusedForItself(item) ? "" : factCheck.deployProblem(item);
    if (problem) await setItem(item, { deployRefusal: factCheck.deployRefusalFor(problem) });
  }
  const refused = onTrain.filter(refusedForItself);
  if (!refused.length) return true;
  await takeRefusedOff(project, onTrain, refused);
  return false;
}

// Its WordPress side is on the site already (a Deploy session writes "applied" only
// after the live check, and takes it back when it restores the page itself). For
// the change that is refused now, so of a click since it was approved: a card that
// was live in an earlier release keeps that release's record. "restore" is one an
// earlier refusal left there, not put back yet.
function liveOnSite(item, project) {
  const step = item.wordpressStep;
  if (!step || step.status !== "applied") return !!step && step.status === "restore";
  const click = timeMs(step.deployClickAt);
  return !!click && (click === timeMs(project.deployNotifyRequestedAt) || click >= timeMs(item.approvedAt));
}

async function takeRefusedOff(project, onTrain, refused) {
  const deployBranch = project.deployBranch || deployBranchForName(project.name);
  // What the Deploy session's check found, kept for the rebuild (it refused the ticket itself).
  for (const item of refused) {
    const settled = factCheck.deployCheckFields(item);
    if (settled) await setItem(item, settled);
  }
  // A ticket already on its way off comes first: what is built on what is clear once it is gone.
  const all = await itemsForTrain(project);
  const leaving = all.filter((i) => i.revertRequested === true && i.deployCommit);
  if (leaving.length) { console.log(`[deploy-refused] ${project.id}: waiting for ${leaving.map((i) => i.id).join(", ")} to come off first`); return; }
  // Fixed already, with its refusal still to be cleared (sweepLandedFixes): never taken off for it.
  const clearing = all.filter((f) => clearsRefusals(f) && refused.some((r) => f.releaseFixLanded.itemIds.includes(r.id)));
  if (clearing.length) { console.log(`[deploy-refused] ${project.id}: waiting for the refusals ${clearing.map((i) => i.id).join(", ")} fixed to be cleared`); return; }
  const names = (list) => list.map((i) => `"${i.title || i.id}"`).join(", ");
  // One with a fix for this release stays on it: taken off, the fix would name a
  // ticket that is gone (PglMzjEGriViQfHEnC4k). The others come off as usual.
  const { fixes, fixed } = await keptForFix(project, refused);
  if (fixed.length) {
    refused = refused.filter((i) => !fixed.includes(i));
    if (!refused.length) return waitForFix(project, onTrain, fixed, fixes);
    console.log(`[deploy-refused] ${project.id}: ${fixed.map((i) => i.id).join(", ")} stay(s) on for ${fixes.map((f) => f.id).join(", ")}`);
  }
  const why = refused.map((i) => `${i.title || i.id}: ${i.deployRefusal.reason}`).join("; ");
  const live = refused.filter((i) => liveOnSite(i, project));
  const built = builtOnRefused(refused, onTrain);
  const riding = refused.find((i) => i.carriedByItem && !refused.some((r) => r.id === i.carriedByItem));
  let stop = null, blockers = built;
  if (built.length) stop = `${names(built)} ${built.length === 1 ? "is" : "are"} built on it`;
  else if (riding) {
    blockers = onTrain.filter((i) => i.id === riding.carriedByItem);
    stop = `its change is inside ${names(blockers) || "another ticket"}'s commit`;
  } else {
    const conflict = refusedRevertProblem(refused, deployBranch);
    if (conflict) {
      blockers = onTrain.filter((i) => conflict.blockedBy.includes(i.id));
      stop = blockers.length ? `later work in ${names(blockers)} changes the same lines` : `later work on ${deployBranch} changes the same lines`;
    }
  }
  if (stop) {
    const action = blockers.length ? `Send ${names(blockers)} back too. The rest then deploys by itself. Or ${cardState.FIX_ROUTE}: a ticket marked "Fixes this release" that corrects it.` : `Someone takes it off ${deployBranch} by hand. The rest then deploys by itself. Or ${cardState.FIX_ROUTE}: a ticket marked "Fixes this release" that corrects it.`;
    const note = `Not merged: ${names(refused)} ${refused.length === 1 ? "was" : "were"} refused at deploy (${why}), and could not be taken off this release because ${stop}. ${live.length ? `Nothing was merged, but the website already shows the change of ${names(live)}.` : "Nothing was deployed."} Next: ${action}`;
    if (project.trainNote === note && !project.trainReady) return; // said already, and nothing has changed
    console.log(`[deploy-refused] ${project.id}: ${stop} — the deploy stops`);
    for (const item of refused) {
      const stopped = `${item.deployRefusal.reason} It stays on the release because ${stop}. ${action}`;
      const notes = await appendNote(item, `Refused at deploy, and it could not be taken off this release: ${stop}. Reason for the refusal: ${item.deployRefusal.reason}\nWhat to do: ${action}`, { key: noteKeys.deployRefused(new Date(timeMs(item.deployRefusal.at)).toISOString()) });
      await setItem(item, { deployRefusal: { ...item.deployRefusal, stopped }, notes });
    }
    await patchTrainProjects(project, { trainReady: false, trainStatus: "idle", trainNote: note, deployRefused: refusedAs(onTrain, `${why} It could not be taken off: ${stop}`, action), updatedAt: new Date().toISOString() });
    return;
  }
  console.log(`[deploy-refused] ${project.id}: taking ${refused.map((i) => i.id).join(", ")} off and deploying the rest`);
  const stillLive = live.length ? ` The website still shows the change of ${names(live)}: the next Deploy session puts the page back from its snapshot first.` : "";
  for (const item of refused) {
    const { reason } = item.deployRefusal;
    const at = new Date();
    const cause = reworkLog.causeKey(item.deployRefusal.cause) || "code-wrong";
    const loop = testRounds.recordSendBack(item, { at, by: "automation", who: "deploy", category: DEPLOY_REFUSED_CATEGORY, text: reason, cause }) || {};
    const notes = await appendNote(item, `Refused at deploy for its own content, so it is taken off this release and rebuilt. The other tickets deploy without it.${live.includes(item) ? " Its change is still on the website: its WordPress side was applied before the refusal. The next Deploy session puts the page back from its snapshot first." : ""} Reason: ${reason}`, { key: noteKeys.deployRefused(at.toISOString()) });
    // The advisor is not asked first (triage.js): that would hold the release for
    // up to 10 minutes, and the reason already says what to put right.
    await setItem(item, {
      status: "backlog", revertRequested: true, rebuildAfterRevert: true, ejectedFromTrain: true, deployRefusal: null, blocked: null,
      // "restore": the next Deploy session puts the page back before anything else
      // (ROUTINE_INSTRUCTIONS.md, the Deploy flow, step 3d) and clears it.
      wordpressStep: live.includes(item) ? { ...item.wordpressStep, status: "restore" } : null,
      lastFailureReason: { category: DEPLOY_REFUSED_CATEGORY, cause, text: reason, action: "refused-at-deploy", at, who: "deploy" },
      fixNote: { at, problem: "it was refused at deploy, so it came off the release at once", evidence: reason },
      ...loop, notes,
    });
    if (testRounds.takesOver(item) && !item.advisorOwned) await setItem(item, { advisorOwned: { since: at, sendBacks: item.countedSendBacks } });
    await processRevertFromTrain(item);
  }
  const now = await itemsForTrain(project);
  const rest = onTrainItems(now);
  const left = now.filter((i) => i.revertRequested === true && i.deployCommit);
  if (left.length || !rest.length || rest.some((i) => i.status !== "ready-to-publish")) {
    const next = left.length ? "It could not be taken off the branch; its note says why." : rest.length ? "The other tickets are not all approved yet." : "It was the only ticket on this release.";
    await patchTrainProjects(project, { trainReady: false, trainStatus: "idle", deployRefused: null, trainNote: `${names(refused)} ${refused.length === 1 ? "was" : "were"} refused at deploy and sent back (${why}). ${next}${stillLive}`, updatedAt: new Date().toISOString() });
    return;
  }
  // Never without the fix it still waits for: one for a ticket that stayed on, or a
  // fix that was itself refused just now and is being built again.
  const waiting = cardState.outstandingReleaseFixes(now, rest);
  if (waiting.length) return waitForFix(project, rest, fixed.length ? fixed : namedByFixes(waiting, rest), waiting);
  // The same click, for what is left: a Deploy session checks the new head and,
  // on a PH Website train, applies it.
  const members = Object.values(await trainProjectsById(project)).sort((a, b) => (timeMs(b.deployNotifyRequestedAt) || 0) - (timeMs(a.deployNotifyRequestedAt) || 0));
  await patchTrainProjects(project, {
    trainReady: false, trainStatus: "idle", deployRefused: null,
    trainNote: `${names(refused)} ${refused.length === 1 ? "was" : "were"} refused at deploy and taken off this release (${why}). The other ${rest.length} ticket${rest.length === 1 ? " is" : "s are"} deploying without ${refused.length === 1 ? "it" : "them"}.${stillLive}`,
    updatedAt: new Date().toISOString(),
  });
  await patchProject(members[0].id, { deployNotifyRequestedAt: new Date(), deployNotifyRequestedVia: "pipeline" });
}

// The refused tickets a Backlog ticket is marked to fix, and those fixes.
async function keptForFix(project, refused) {
  const all = await itemsForTrain(project);
  const fixes = all.filter((f) => cardState.releaseFixTargets(f, all).some((t) => refused.some((r) => r.id === t.id)));
  return { fixes, fixed: refused.filter((r) => fixes.some((f) => releaseFixIds(f).includes(r.id))) };
}
// What a ticket fixes, or fixed until it was sent back just now.
const fixesIds = (f) => releaseFixIds({ releaseFix: f.releaseFix || f.releaseFixLanded });
const namedByFixes = (fixes, onTrain) => onTrain.filter((i) => fixes.some((f) => fixesIds(f).includes(i.id)));
// Nothing comes off and nothing deploys: the release waits for the fix. Said once.
// `fixed` may hold tickets a fix names that were never refused themselves (the fix was,
// and is being built again), so only a refused one is called refused.
async function waitForFix(project, onTrain, fixed, fixes) {
  const fix = fixes.map((f) => quoted(f.title || f.id)).join(", ");
  const one = fixed.length === 1;
  const why = `${fixed.map((i) => quoted(i.title || i.id)).join(", ")} ${fixed.some(refusedForItself) ? `${one ? "was" : "were"} refused at deploy` : `still ${one ? "needs" : "need"} a correction`}`;
  const action = cardState.landedAction(fixes);
  const note = `Not merged: ${why}. ${one ? "It stays" : "They stay"} on this release because ${fix} ${fixes.length === 1 ? "is marked as its fix" : "are marked as fixes"}. Next: ${action}`;
  if (project.trainNote === note && !project.trainReady) return;
  console.log(`[deploy-refused] ${project.id}: waiting for ${fixes.map((f) => f.id).join(", ")}, which fix(es) ${fixed.map((i) => i.id).join(", ")}`);
  for (const item of fixed) {
    const mine = fixes.find((f) => fixesIds(f).includes(item.id)) || fixes[0];
    const notes = await appendNote(item, `${refusedForItself(item) ? "Refused at deploy. It" : "This ticket"} stays on the release: ${quoted(mine.title || mine.id)} fixes it.\nNext: it is built, tested and approved.`, { key: `release-fix:${mine.id}` });
    await setItem(item, { notes });
  }
  // The refusal is read once the fix is no longer waited for (deployWithheld says that
  // itself until then): with its mark taken off, what is left to do is the usual.
  await patchTrainProjects(project, { trainReady: false, trainStatus: "idle", trainHold: null, trainNote: note, deployRefused: refusedAs(onTrain, why, cardState.deployRefusedAction([])), updatedAt: new Date().toISOString() });
}

// Refusals a Deploy session left behind, once it has stopped: while it is still
// working it may refuse another ticket, and its last report would land on the
// next session's record. A ticket no longer approved has been dealt with.
// The session's own check of a ticket's statements (factCheckResult, checkId
// "deploy") is settled here too: one that failed is reported "error", which hands nothing over,
// so processDeployTrain never settles it and nobody may have written deployRefusal.
async function sweepDeployRefusals(now = Date.now()) {
  // First, so a ticket whose fix has landed is not judged on a refusal that is over.
  try { await sweepLandedFixes(); } catch (err) { console.error(`[release-fix] sweep failed: ${err.message}`); }
  const having = (fieldPath, stringValue) => runQuery({ from: [{ collectionId: "backlogItems" }], where: { fieldFilter: { field: { fieldPath }, op: "EQUAL", value: { stringValue } } } });
  const open = new Map([...await having("deployRefusal.status", "open"), ...await having("factCheckResult.checkId", factCheck.DEPLOY_CHECK)].map((i) => [i.id, i]));
  const done = new Set();
  for (const found of open.values()) {
    try {
      if (found.status !== "ready-to-publish" || !found.deployCommit) { await patchItem(found.id, { ...factCheck.deployCheckFields(found), deployRefusal: null }); continue; }
      const project = await withGroup(await getProject(found.projectId));
      const key = releaseGroups.trainKeyOf(project);
      if (done.has(key)) continue;
      done.add(key);
      const members = Object.values(await trainProjectsById(project));
      if (members.some((p) => p.trainReady === true || IN_FLIGHT_TRAIN_STATUSES.has(p.trainStatus))) continue; // processDeployTrain asks noTicketRefused itself
      if (members.some((p) => deployHandoverPending(p, now))) { followUpReasons.push(`${found.id}: refused at deploy, waiting for the Deploy session to stop`); continue; }
      const onTrain = onTrainItems(await itemsForTrain(project));
      for (const item of onTrain) {
        const settled = factCheck.deployCheckFields(item);
        if (settled) await setItem(item, settled);
      }
      const refused = onTrain.filter(refusedForItself);
      if (refused.length) await takeRefusedOff(project, onTrain, refused);
    } catch (err) {
      console.error(`[deploy-refused] ${found.id}: ${err.stack || err.message}`);
    }
  }
}
// Is a Deploy session still working (its latest sign of life under 25 minutes ago)?
function deployHandoverPending(project, now) {
  const r = project.deployRoutine;
  if (!r || r.status !== "in-progress") return false;
  const last = Math.max(timeMs(r.firedAt) || 0, timeMs(r.heartbeatAt) || 0);
  return now - last < DEPLOY_ROUTINE_ABANDONED_MS;
}

// The same for a project's whole train, or a click whose session is still to report.
async function deploySessionWorking(project, now = Date.now()) {
  return Object.values(await trainProjectsById(project)).some((p) => deployHandoverPending(p, now) || cardState.deployClickWillHandOver(p, now));
}

async function processDeployTrain(project, opts = {}) {
  project = await withGroup(project);
  console.log(`[deploy-train] ${project.id}: ${project.name}${project.releaseGroup ? ` (release group ${project.releaseGroup.name}: ${project.trainProjectIds.join(", ")})` : ""}`);
  // The Deploy to Main click this run acts on is consumed here, whatever the
  // outcome. The stamp is what stops trainHandoverReason (train-lock.js)
  // handing the same request over again after it was merged or refused —
  // without it, an old click would keep re-arming the train and a newly
  // approved ticket could merge with nobody having clicked for it. Only that
  // click: one made later, or one whose own Deploy session is still running
  // (this run was armed by something older), stays open (23 Dec 2026).
  await consumeDeployClicks(project, { now: opts.now });
  const deployBranch = project.deployBranch || deployBranchForName(project.name);
  const allItems = await itemsForTrain(project);
  const onTrain = onTrainItems(allItems);
  const projectsById = project.releaseGroup ? await trainProjectsById(project) : { [project.id]: project };

  if (!onTrain.length) {
    console.log(`[deploy-train] ${project.id}: nothing on the train — clearing trainReady`);
    await consumeDeployClicks(project, { merged: true });
    await patchTrainProjects(project, {
      trainReady: false, trainStatus: "idle",
      // Nothing left on the branch means nothing left to gate Backlog on
      // either — without this, a Deploy to Main click on an already-empty
      // train (every approved ticket deleted/reverted between the click
      // and this run) left trainLocked stuck true forever, since a
      // successful merge was the only other place that ever cleared it.
      // See train-lock.js / "Ready for Dev CTA stays hidden after all
      // train tickets are deleted (stuck trainLocked)".
      trainLocked: false,
      trainNote: "Deploy requested, but no ticket currently has a commit on this project's integration branch — nothing to merge.",
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  const stillTesting = onTrain.filter((i) => i.status === "ready-for-testing");
  if (stillTesting.length) {
    // The board hides Deploy to Main in this state, so reaching here means
    // something raced it (a card sent back between the click and this run).
    // Merging anyway would ship untested work — refuse.
    console.log(`[deploy-train] ${project.id}: ${stillTesting.length} ticket(s) still in Ready for Testing — refusing to merge the train`);
    await patchTrainProjects(project, {
      trainReady: false, trainStatus: "idle",
      trainNote: `Not merged: ${stillTesting.length} ticket(s) on ${deployBranch} are still in Ready for Testing (${stillTesting.map((i) => (i.projectId && i.projectId !== project.id ? `${i.id} in ${(projectsById[i.projectId] && projectsById[i.projectId].name) || i.projectId}` : i.id)).join(", ")}). ` +
        `Merging the branch would ship them too. Approve or reject them, then click Deploy to Main again.`,
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  // One ticket refused for its own content never holds the others: it comes off
  // and the rest deploys (a1url1yfUzDeQ2TIRPyZ). Before anything is merged.
  if (!(await noTicketRefused(project, onTrain))) return;
  // A ticket sent back since the click is still on the branch while the advisor
  // decides about it. Held, not refused: trainReady stays set, and the deploy
  // goes on by itself once the ticket is off, or back on and approved.
  const deciding = allItems.filter((i) => i.revertRequested === true && i.deployCommit && triage.isOpen(i));
  if (deciding.length) {
    console.log(`[deploy-train] ${project.id}: waiting while the advisor decides about ${deciding.map((i) => i.id).join(", ")}`);
    return;
  }
  // Never without a fix it still waits for: one that landed, cleared the refusal it
  // names and was sent back since, or one still being built (PglMzjEGriViQfHEnC4k).
  // Asked whatever is refused or recorded, and after the advisor: a fix it keeps on the
  // release holds nothing.
  const waiting = cardState.outstandingReleaseFixes(allItems, onTrain);
  if (waiting.length) return waitForFix(project, onTrain, namedByFixes(waiting, onTrain), waiting);
  // PH Website: no merge before every ticket's WordPress side is live
  // (JGOn4JkrP6FRwx8L93Q5). Before the queue, the version bump and main.
  if (!(await wordpressGateAllowsMerge(project, onTrain, opts.changedPathsOf || ticketChangedPaths, opts.now))) return;
  if (!remoteBranchExists(deployBranch)) {
    await patchTrainProjects(project, {
      trainReady: false, trainStatus: "idle",
      deployRefused: refusedAs(onTrain, `The release's branch, ${deployBranch}, does not exist on GitHub`, "Send its tickets back, so they are built onto a new release."),
      trainNote: `Not merged: the integration branch ${deployBranch} doesn't exist on origin.`,
      updatedAt: new Date().toISOString(),
    });
    return;
  }

  // One deploy at a time among trains that share files (wPoSOXfp8Em06Vzp3Cz7).
  // Deploy to Main enters settings/deployQueue; a train related to one ahead
  // of it (shared files, or the same deploy workflow) is held here — before
  // main is merged in, before any test is started and before the version
  // bump — and starts by itself when that one merges. Unrelated trains go in
  // parallel exactly as before. 14 Nov 2026: three trains deployed at once,
  // each bumped version.js to 1.5.398, and every one after the first had to
  // merge main, re-bump and re-run a 33-minute suite.
  const queued = await deployQueueGate(project, deployBranch);
  if (queued.action === "hold") {
    console.log(`[deploy-train] ${project.id}: queued behind ${queued.behind.projectName || queued.behind.projectId}'s deploy`);
    await patchTrainProjects(project, {
      trainStatus: "deploying",
      trainHold: "queued",
      trainNote: deployQueue.queuedNote(queued.behind),
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  if (queued.passedOver.length) console.log(`[deploy-train] ${project.id}: passed over ${queued.passedOver.map((e) => e.projectName || e.projectId).join(", ")} in the deploy queue (no progress for 60 minutes)`);

  await patchTrainProjects(project, { trainStatus: "deploying", trainNote: null, deployRefused: null, ...(project.trainHold === "queued" ? { trainHold: null } : {}), updatedAt: new Date().toISOString() });
  if (project.trainHold === "queued") project.trainHold = null;

  // 0. The Deploy Routine's step 1, done here as well so the pipeline can
  //    hand a train over without it (trainHandoverReason): every ticket's
  //    commit must actually be on the branch. A card that says it is on the
  //    train while its commit isn't (reverted, never pushed, a hand-stamped
  //    typo) means merging would ship something nobody approved — refuse
  //    and name it, exactly as the Routine would have.
  checkoutTrain(deployBranch);
  const offBranch = onTrain.filter((i) => {
    try { run("git", ["merge-base", "--is-ancestor", i.deployCommit, `origin/${deployBranch}`]); return false; } catch { return true; }
  });
  if (offBranch.length) {
    discardWorkingTree();
    console.log(`[deploy-train] ${project.id}: ${offBranch.length} ticket(s) claim a commit that is not on ${deployBranch} — refusing to merge the train`);
    await patchTrainProjects(project, {
      trainReady: false, trainStatus: "idle",
      deployRefused: refusedAs(onTrain, `${offBranch.map((i) => i.title || i.id).join(", ")}: the change is not on this release's branch`, "Send that ticket back, so it is built onto this release again."),
      trainNote: `Not merged: ${offBranch.map((i) => `${i.id} (${String(i.deployCommit).slice(0, 7)})`).join(", ")} ${offBranch.length === 1 ? "claims a commit that is" : "claim commits that are"} not on ${deployBranch}. ` +
        `Either it was reverted off the train or never pushed — check the card's notes, send it back or re-stamp it, then click Deploy to Main again.`,
      updatedAt: new Date().toISOString(),
    });
    return;
  }

  // 1. Bring main in. This used to be the only remaining conflict path, and
  //    still is for anything other than the files
  //    tryAutoResolveTrainMergeConflict knows how to combine (package.json
  //    script lists, faq/data/index.json, generated build output) — it needs
  //    someone to have pushed to main, in this project's files, outside the
  //    pipeline, and a conflict in real source is deliberately never
  //    resolved automatically.
  checkoutTrain(deployBranch);
  let mergeNote = null;
  try {
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "merge", "origin/main", "--no-edit", "--quiet"]);
  } catch (err) {
    const conflicted = conflictedPaths();
    // package.json script lists, faq/data/index.json and generated build
    // output are combined automatically (see tryAutoResolveTrainMergeConflict).
    const resolution = tryAutoResolveTrainMergeConflict(conflicted);
    if (!resolution.resolved) {
      try { run("git", ["merge", "--abort"]); } catch { /* nothing in progress */ }
      discardWorkingTree();
      console.log(`[deploy-train] ${project.id}: merging main into ${deployBranch} ${resolution.detail}`);
      await patchTrainProjects(project, {
        trainReady: false,
        trainStatus: "conflict",
        trainConflictAt: trainConflictKey(deployBranch),
        // resumeConflictedTrain tries again by itself when either branch moves.
        deployRefused: refusedAs(onTrain, `Merging main into this release conflicts (${conflicted.slice(0, 5).join(", ")})`, `Someone merges main into ${deployBranch}. The deploy then carries on by itself.`),
        trainNote: `Merging main into ${deployBranch} ${resolution.detail}, so nothing was merged and no card was moved. ` +
          `Resolve it by merging main into ${deployBranch} by hand. The deploy then carries on by itself.\n\n${scrubSecrets(err.message)}`,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "commit", "--no-edit", "--quiet"]);
    console.log(`[deploy-train] ${project.id}: merging main into ${deployBranch} ${resolution.detail}`);
    mergeNote = resolution.detail;
  }
  // Tests run once, on the final head (wPoSOXfp8Em06Vzp3Cz7): main is merged
  // in at the head of the queue, before the train's own tests are read, so
  // the suites below run on what will actually ship and never on a head that
  // is about to be re-synced. The bump that follows starts no tests.
  if (run("git", ["rev-parse", "HEAD"]) !== run("git", ["rev-parse", `origin/${deployBranch}`])) pushTrain(deployBranch);

  // 0b. The train's own tests must have passed on what ships (see
  //     trainTestGate). Held, not refused: trainReady stays set, so the
  //     next run picks the deploy back up by itself once they are green.
  const gate = readTrainTestGate(deployBranch);
  if (gate.state !== "green") {
    discardWorkingTree();
    if (gate.state === "missing") dispatchTrainTests(deployBranch, gate.workflows.filter((w) => w.state === "missing").map((w) => TRAIN_TEST_WORKFLOWS.find((t) => t.workflow === w.workflow).prefix + "x"), "deploy-train");
    const red = gate.state === "red";
    const what = gate.workflows.map((w) => `${w.label} ${w.state === "red" ? `failed${w.url ? ` (${w.url})` : ""}` : w.state === "pending" ? "is still running" : "has not run on this commit yet — started it"}`).join("; ");
    console.log(`[deploy-train] ${project.id}: holding the deploy — train tests ${gate.state} on ${gate.head.slice(0, 7)}: ${what}`);
    if (gate.state === "pending" || gate.state === "missing") {
      followUpReasons.push(`${project.id}: deploy waiting on the train's tests`);
      // An open train PR's runs on this head are held as action_required
      // until approved, and used to be approved only once this gate went
      // green, so the PR's checks started from scratch after it (PR #462:
      // 46 minutes held, then 25 more running). Approving them now runs them
      // alongside the train's own tests.
      if (project.trainPrNumber) approveHeldRuns(gate.head);
    }
    let redNote = `Deploy held, nothing merged: ${what}. Fix it on ${deployBranch} (or send the ticket that broke it back with Failed testing) — the approved deploy carries on by itself once the tests pass.`;
    if (red) {
      const redWorkflows = gate.workflows.filter((w) => w.state === "red");
      const state = readHeldDeployMainState(deployBranch, gate.head, redWorkflows);
      const plan = heldDeployMainPlan({ red: redWorkflows, ...state, resyncedTo: project.trainMainResyncedTo || null });
      if (plan.resync) {
        const sync = syncTrainWithMain(deployBranch);
        if (sync.kind !== "conflict") {
          dispatchTrainTests(deployBranch, redWorkflows.map((w) => TRAIN_TEST_WORKFLOWS.find((t) => t.workflow === w.workflow).prefix + "x"), "deploy-train");
          console.log(`[deploy-train] ${project.id}: main is green again at ${plan.resync.slice(0, 7)} — took it onto ${deployBranch} and re-testing`);
          followUpReasons.push(`${project.id}: deploy re-testing after taking main`);
          await patchTrainProjects(project, {
            trainStatus: "deploying",
            trainHold: "tests-running",
            trainMainResyncedTo: plan.resync,
            trainNote: `The train's tests failed because main was broken; main is fixed (${plan.resync.slice(0, 7)}), so ${deployBranch} has taken it and is re-testing. The approved deploy carries on by itself when they pass.`,
            updatedAt: new Date().toISOString(),
          });
          return;
        }
        console.log(`[deploy-train] ${project.id}: couldn't take main onto ${deployBranch} (conflict in ${(sync.paths || []).join(", ")})`);
      }
      if (plan.mainRed) redNote = heldDeployMainRedNote(what, String(state.baseSha).slice(0, 7));
    }
    await patchTrainProjects(project, {
      trainStatus: "deploying",
      trainHold: red ? "tests-red" : "tests-running",
      trainNote: red
        ? redNote
        : `Deploy to Main is waiting for the train's tests before opening the PR: ${what}. It carries on by itself when they pass.`,
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  if (project.trainHold) await patchTrainProjects(project, { trainHold: null, updatedAt: new Date().toISOString() });

  checkoutTrain(deployBranch);
  // 2. One version bump for the whole train, computed from main — so the
  //    number always lands exactly one patch ahead of what is actually live,
  //    however long the branch has been open. Individual patchFiles no
  //    longer touch version.js at all (that per-PR bump was what made any
  //    two open PRs conflict on the same line).
  const liveVersion = readAppVersionFromRef("origin/main");
  const nextVersion = liveVersion ? bumpPatchVersion(liveVersion) : null;
  if (nextVersion) {
    const versionPath = path.join(process.cwd(), "backlog-tracker/public/js/version.js");
    const current = fs.readFileSync(versionPath, "utf8");
    const updated = current.replace(/APP_VERSION\s*=\s*"[^"]+"/, `APP_VERSION = "${nextVersion}"`);
    if (updated !== current) {
      fs.writeFileSync(versionPath, updated);
      run("git", ["add", "-A"]);
      if (stagedChangedPaths().length) commitOnTrain(`Bump version to ${nextVersion} for deployment`);
    }
  } else {
    console.log(`[deploy-train] ${project.id}: couldn't read a bumpable APP_VERSION off main — deploying without a version bump`);
  }
  await ownershipSteps.recordOnTrain(project, onTrain);
  pushTrain(deployBranch);
  // The exact commit that has to pass CI and be merged. GitHub takes a few
  // seconds to register a push on the PR; until it does, `gh pr view` still
  // reports the previous head and that head's (green) checks. On 20 Oct 2026
  // PR #433 was read back 6 s after the main-merge and version-bump push,
  // looked green, and was merged before e2e-quick had run on what shipped.
  const pushedHead = run("git", ["rev-parse", "HEAD"]);
  // What the gate passed is what ships when the only change since is the
  // version bump: the PR's repeat of those suites is not waited for.
  let gateTested = [];
  try {
    const since = pushedHead === gate.head ? [] : run("git", ["diff", "--name-only", gate.head, pushedHead]).split("\n").filter(Boolean);
    if (since.every((p) => p === VERSION_JS || ownership.isRecordFile(p))) gateTested = (gate.tested || []).map((w) => workflowDisplayName(w));
  } catch (err) {
    console.log(`[deploy-train] ${project.id}: couldn't compare the gate's head with the pushed head (${scrubSecrets(err.message)}) — waiting for every PR check`);
  }
  const judged = (rollup) => withoutGateTestedChecks(rollup, gateTested);
  if (gateTested.filter(Boolean).length) console.log(`[deploy-train] ${project.id}: ${gateTested.filter(Boolean).join(", ")} passed on ${gate.head.slice(0, 7)} and only the version bump follows — not waiting for the PR's repeat`);

  // 3. One PR for the whole train. Reused if an earlier run already opened
  //    it (this job can be interrupted between opening and merging).
  let prNumber = Number(project.trainPrNumber) || null;
  if (prNumber) {
    const existing = viewPr(prNumber);
    if (!existing || existing.state !== "OPEN") prNumber = null;
  }
  if (!prNumber) {
    const own = findPrForBranch(deployBranch);
    if (own && own.state === "OPEN") prNumber = Number(own.number);
  }
  if (!prNumber) {
    // One PR for a release group too: titled after the group, tickets listed by project.
    const body = releaseGroups.trainPrBody(project, onTrain, projectsById, deployBranch);
    const prUrl = run("gh", ["pr", "create", "--base", "main", "--head", deployBranch,
      "--title", releaseGroups.trainPrTitle(project, onTrain.length),
      "--body", body]);
    prNumber = Number((String(prUrl).match(/\/pull\/(\d+)/) || [])[1]) || null;
    if (!prNumber) throw new Error(`couldn't parse a PR number out of ${prUrl}`);
    console.log(`[deploy-train] ${project.id}: opened ${String(prUrl).trim()}`);
  }
  await patchTrainProjects(project, { trainPrNumber: prNumber, updatedAt: new Date().toISOString() });
  // Every card on the train gets the PR badge, same as a per-ticket PR used
  // to give it — "which PR is this card" stays answerable from the board.
  for (const item of onTrain) {
    if (Number(item.prNumber) === prNumber) continue;
    await patchItem(item.id, {
      prUrl: `https://github.com/${REPO}/pull/${prNumber}`,
      prNumber,
      updatedAt: new Date().toISOString(),
    });
  }

  // 4. Wait for CI, then merge. `--merge`, never `--squash`: the per-ticket
  //    commits ARE the history now, and squashing them would lose the
  //    `Backlog item: <id>` trail every other part of this pipeline reads.
  let pr = null;
  for (let poll = 0; poll < TRAIN_CI_POLLS; poll++) {
    pr = viewTrainPr(prNumber);
    if (pr.state === "MERGED") break;
    if (pr.headRefOid !== pushedHead) {
      // GitHub hasn't caught up with the push yet — its checks are for an
      // older head, so they say nothing about what would be merged.
      if (poll < TRAIN_CI_POLLS - 1) sleepSync(TRAIN_CI_POLL_MS);
      continue;
    }
    approveHeldRuns(pr.headRefOid);
    let checks = trainChecksState(judged(pr.statusCheckRollup));
    if (checks === "infra") {
      const sha = pr.headRefOid || "";
      const reruns = project.trainCiRerunSha === sha ? (Number(project.trainCiReruns) || 0) : 0;
      if (reruns < TRAIN_CI_INFRA_RERUNS) {
        const n = rerunInfraChecks(judged(pr.statusCheckRollup));
        console.log(`[deploy-train] ${project.id}: PR #${prNumber} has check(s) GitHub never finished running — re-ran ${n} workflow run(s) (attempt ${reruns + 1}/${TRAIN_CI_INFRA_RERUNS}); trainReady stays set`);
        followUpReasons.push(`${project.id}: PR #${prNumber} checks re-run after a GitHub-side cancellation`);
        await patchTrainProjects(project, {
          trainStatus: "deploying",
          trainNote: `GitHub cancelled or never started a check on PR #${prNumber} (not a test failure) — re-running it (attempt ${reruns + 1} of ${TRAIN_CI_INFRA_RERUNS}). It merges by itself once the checks pass.`,
          trainCiRerunSha: sha,
          trainCiReruns: reruns + 1,
          trainCiWaitingPr: Number(prNumber),
          trainCiWaitingSince: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        return;
      }
      checks = "failure";
    }
    if (checks === "failure") {
      const red = (judged(pr.statusCheckRollup) || []).filter((c) => !["SUCCESS", "NEUTRAL", "SKIPPED", ""].includes(String(c.conclusion || c.state || "").toUpperCase()) && String(c.status || "COMPLETED").toUpperCase() === "COMPLETED");
      await patchTrainProjects(project, {
        trainReady: false, trainStatus: "conflict",
        // resumeRedTrains() picks the deploy back up by itself once this PR
        // is green again (a re-run, or a fix pushed to the train) — the
        // approval already given stands; nobody has to click again.
        trainCiRedPr: Number(prNumber),
        trainCiRedSha: pr.headRefOid || "",
        deployRefused: refusedAs(onTrain, `The tests failed on the release's pull request, #${prNumber}`, "Fix them, or send the ticket that broke them back. The deploy then carries on by itself."),
        trainNote: `Not merged: CI is red on the train PR #${prNumber}${red.length ? ` (${red.map((c) => `${c.name || c.context}${c.detailsUrl || c.targetUrl ? ` ${c.detailsUrl || c.targetUrl}` : ""}`).join(", ")})` : ""}. Fix it (or send the ticket that broke it back with Failed testing) — the deploy resumes by itself once the PR is green.`,
        updatedAt: new Date().toISOString(),
      });
      console.log(`[deploy-train] ${project.id}: CI red on PR #${prNumber} — not merging`);
      return;
    }
    if (String(pr.mergeable).toUpperCase() === "CONFLICTING") {
      // main can move between step 1's merge and GitHub's mergeability
      // check — on 20 Oct 2026 a fix merged straight to main 30 seconds
      // before this train's PR opened, and the train stopped as
      // "conflicting" with nobody having touched it. When the PR's head
      // simply doesn't contain today's main, the approval stands: the next
      // run (dispatched now) merges main in again through step 1 and its
      // resolvers, and carries on. Capped, so a genuine conflict still
      // reaches a person.
      const raceRetries = Number(project.trainMainMovedRetries) || 0;
      let mainMoved = false;
      try {
        run("git", ["fetch", "origin", "main", "--quiet"]);
        run("git", ["merge-base", "--is-ancestor", "origin/main", pr.headRefOid || "HEAD"]);
      } catch { mainMoved = true; }
      if (mainMoved && raceRetries < TRAIN_MAIN_MOVED_RETRIES) {
        followUpReasons.push(`${project.id}: main moved while PR #${prNumber} was being checked`);
        await patchTrainProjects(project, {
          trainStatus: "deploying",
          trainMainMovedRetries: raceRetries + 1,
          trainNote: `main changed while PR #${prNumber} was being checked, so it no longer merges cleanly — bringing main into ${deployBranch} again (attempt ${raceRetries + 1} of ${TRAIN_MAIN_MOVED_RETRIES}). It merges by itself; no need to click again.`,
          updatedAt: new Date().toISOString(),
        });
        console.log(`[deploy-train] ${project.id}: PR #${prNumber} is CONFLICTING because main moved — merging main in again on the next run (attempt ${raceRetries + 1}/${TRAIN_MAIN_MOVED_RETRIES})`);
        return;
      }
      await patchTrainProjects(project, {
        trainReady: false, trainStatus: "conflict",
        trainCiRedPr: null, trainCiRedSha: null, // a merge conflict needs a person, not a green check
        trainMainMovedRetries: null,
        trainConflictAt: trainConflictKey(deployBranch),
        deployRefused: refusedAs(onTrain, `The release's pull request, #${prNumber}, conflicts with main`, `Someone merges main into ${deployBranch}. The deploy then carries on by itself.`),
        trainNote: `Not merged: GitHub reports PR #${prNumber} as conflicting with main. Merge main into ${deployBranch} by hand and resolve it. The deploy then carries on by itself.`,
        updatedAt: new Date().toISOString(),
      });
      console.log(`[deploy-train] ${project.id}: PR #${prNumber} is CONFLICTING — not merging`);
      return;
    }
    if (checks !== "pending") break;
    if (poll < TRAIN_CI_POLLS - 1) sleepSync(TRAIN_CI_POLL_MS);
  }
  // An already-MERGED PR is never waiting on anything — a check still
  // running on it must not send this back round the loop and leave the
  // train's cards un-flipped.
  if (pr && pr.state !== "MERGED" && (pr.headRefOid !== pushedHead || trainChecksState(judged(pr.statusCheckRollup)) === "pending")) {
    // Leave trainReady set: the next scheduled run picks the wait back up
    // rather than needing another click.
    console.log(`[deploy-train] ${project.id}: PR #${prNumber}'s checks are still running — will retry on the next run`);
    // The wait is per PR, so a new train's PR starts its own clock.
    const samePr = Number(project.trainCiWaitingPr) === Number(prNumber);
    const waitingSince = (samePr && Date.parse(project.trainCiWaitingSince || "")) || Date.now();
    if (followUpDue(waitingSince)) followUpReasons.push(`${project.id}: PR #${prNumber} waiting on CI`);
    await patchTrainProjects(project, {
      trainStatus: "deploying",
      trainNote: `Waiting on CI for PR #${prNumber} (${REQUIRED_TRAIN_CHECKS.join(", ")} must pass before it merges). It merges by itself within a few minutes of going green.`,
      trainCiWaitingPr: Number(prNumber),
      trainCiWaitingSince: new Date(waitingSince).toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return;
  }

  // couldn't read the file list — dispatch the deploy anyway, to be safe
  const touchesBacklogTracker = !pr || !Array.isArray(pr.files)
    ? true
    : trainMergeNeeds("deploy-backlog-tracker.yml", pr.files.map((f) => f.path));

  if (pr && pr.state !== "MERGED") {
    if (project.needsHumanMerge || (Array.isArray(pr.files) && pr.files.some((f) => f.path.startsWith(WORKFLOW_PATH_PREFIX)))) {
      // A workflow file runs with every repo secret and the only review this
      // train has had is its own CI — a person merges it on GitHub, and
      // reconcileMergedTrains records it as live on a later run.
      console.log(`[deploy-train] ${project.id}: PR #${prNumber} changes ${WORKFLOW_PATH_PREFIX} — leaving the merge to a human`);
      await patchTrainProjects(project, {
        trainReady: false,
        trainStatus: "awaiting-human-merge",
        trainNote: `PR #${prNumber} changes files under ${WORKFLOW_PATH_PREFIX}, which the automation never merges on its own. ` +
          `Review and merge it on GitHub — the board records every ticket on the train as live on its own once it sees the merge.`,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    // Pinned: if anything was pushed after the checks were read, GitHub
    // refuses the merge instead of shipping an unchecked head.
    run("gh", ["pr", "merge", String(prNumber), "--merge", "--repo", REPO, "--match-head-commit", pushedHead]);
    console.log(`[deploy-train] ${project.id}: merged PR #${prNumber}`);
  } else {
    console.log(`[deploy-train] ${project.id}: PR #${prNumber} was already merged — recording it`);
  }

  await finishTrain(project, deployBranch, prNumber, onTrain, { touchesBacklogTracker, mergeNote });
}

// The train's equivalent of reconcileHumanMergedPrs: a train PR the pipeline
// deliberately refused to merge (it touches .github/workflows/) gets merged
// by a person, and nothing would otherwise notice. Every run checks each
// project that is waiting on such a merge and finishes the bookkeeping the
// moment GitHub says the PR is MERGED — no second click, no Routine fire.
async function reconcileMergedTrains() {
  const waiting = await runQuery({
    from: [{ collectionId: "projects" }],
    select: selectFields(["trainPrNumber"]),
    where: { fieldFilter: { field: { fieldPath: "trainStatus" }, op: "EQUAL", value: { stringValue: "awaiting-human-merge" } } },
  });
  const doneTrains = new Set();
  for (const waitingProject of waiting) {
    let project = waitingProject;
    const prNumber = Number(project.trainPrNumber) || null;
    if (!prNumber) continue;
    let pr = null;
    try {
      pr = JSON.parse(run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "state,files,headRefOid"]));
    } catch (err) {
      console.log(`[deploy-train] ${project.id}: couldn't read PR #${prNumber} state (${err.message}) — skipping this run`);
      continue;
    }
    // Keep the PR mergeable while it waits for its person: a commit that
    // lands after the hand-over (a late ticket, a prototype rebuild) gets its
    // checks HELD by GitHub, and nothing else approves them in this state —
    // PR #342 (8 Oct 2026) sat with no CI on its head until someone noticed.
    if (pr.state === "OPEN") { approveHeldRuns(pr.headRefOid); continue; }
    if (pr.state !== "MERGED") continue;
    project = await getProject(project.id);
    // Every member of a release group mirrors the train's state: finish it once.
    const trainKey = releaseGroups.trainKeyOf(project);
    if (doneTrains.has(trainKey)) continue;
    doneTrains.add(trainKey);
    const deployBranch = project.deployBranch || deployBranchForName(project.name);
    const onTrain = onTrainItems(await itemsForTrain(project));
    if (!onTrain.length) {
      await consumeDeployClicks(project, { merged: true });
      await patchTrainProjects(project, { trainStatus: "idle", trainReady: false, trainLocked: false, trainPrNumber: null, trainTestsRed: null, trainHold: null, trainMainMovedRetries: null, updatedAt: new Date().toISOString() });
      continue;
    }
    console.log(`[deploy-train] ${project.id}: PR #${prNumber} was merged outside the pipeline — recording ${onTrain.length} ticket(s) as live`);
    const touchesBacklogTracker = !Array.isArray(pr.files) || trainMergeNeeds("deploy-backlog-tracker.yml", pr.files.map((f) => f.path));
    await finishTrain(project, deployBranch, prNumber, onTrain, { touchesBacklogTracker });
  }
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

// Point 3 of "Ready for Dev CTA stays hidden after all train tickets are
// deleted (stuck trainLocked)": once reconcileLockedTrains (below) has
// decided a project's train is empty with nothing merged, this decides
// whether the integration branch itself still holds anything worth
// preserving before it's reset back to main for the next train — the same
// reset finishTrain does after a real merge, just reached without one.
//
// A card sent back through "Failed testing" already had its own commits
// taken off the branch by processRevertFromTrain, so on its own that never
// leaves anything orphaned (though it can leave revert commits ahead of
// main that net to zero content change but are still real history). What
// this actually protects against is a card DELETED outright while its
// commit was still live on the branch — deleteDoc() has no idea a train
// exists, so that commit would otherwise just vanish the next time this
// branch gets reset with nothing to say it ever happened. Either way: if
// the branch is ahead of main at all, tag its current tip as
// archive/<branch>-<date> and push the tag BEFORE resetting, so the work
// stays recoverable (`git checkout archive/...`) even though no ticket on
// the board points at it any more.
function archiveAndResetOrphanedBranch(deployBranch) {
  if (!remoteBranchExists(deployBranch)) return { ok: true, tag: null };
  run("git", ["fetch", "origin", "main", deployBranch, "--quiet"]);

  let ahead = [];
  try {
    const out = run("git", ["rev-list", `origin/main..origin/${deployBranch}`]);
    ahead = out ? out.split("\n").filter(Boolean) : [];
  } catch (err) {
    return { ok: false, error: err.message, tag: null };
  }

  let tag = null;
  if (ahead.length) {
    const base = `archive/${deployBranch}-${dateStamp()}`;
    tag = base;
    // Same-day reset of the same project's train more than once (unlikely,
    // but not impossible) must not silently overwrite an earlier archive.
    for (let n = 2; ; n += 1) {
      try {
        run("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]);
        tag = `${base}-${n}`;
      } catch {
        break; // rev-parse failed to resolve it -> this tag name is free
      }
    }
    try {
      run("git", ["tag", tag, `origin/${deployBranch}`]);
      run("git", ["push", "origin", tag, "--quiet"]);
    } catch (err) {
      return { ok: false, error: err.message, tag: null };
    }
  }

  // Same reset finishTrain does post-merge: force-with-lease so a commit
  // pushed onto the branch since our fetch aborts the reset instead of
  // being silently destroyed.
  try {
    try { run("git", ["reset", "--hard", "--quiet"]); } catch { /* nothing staged */ }
    try { run("git", ["clean", "-fdq"]); } catch { /* nothing to clean */ }
    run("git", ["checkout", "-B", deployBranch, "origin/main", "--quiet"]);
    run("git", ["push", "--force-with-lease", "origin", deployBranch, "--quiet"]);
    run("git", ["checkout", "main", "--quiet"]);
  } catch (err) {
    // Whatever step failed, leave the working tree back on a clean main —
    // same defensive convention processRevertFromTrain's own catch blocks
    // use — so whatever this run does next never inherits a checkout stuck
    // mid-reset on deployBranch.
    try { discardWorkingTree(); } catch { /* best-effort only */ }
    return { ok: false, error: err.message, tag, shas: ahead };
  }
  return { ok: true, tag, shas: ahead };
}

// The live commits on a train branch ahead of main, oldest first, each with
// the id from its `Backlog item:` trailer (null when it has none — a merge of
// main into the branch, say). A commit a later revert undoes is left out.
function trainCommitsAheadOfMain(deployBranch) {
  if (!remoteBranchExists(deployBranch)) return [];
  run("git", ["fetch", "origin", "main", deployBranch, "--quiet"]);
  return liveCommitsInRange(`origin/main..origin/${deployBranch}`)
    .map((c) => ({ sha: c.sha, itemId: backlogItemIdFromMessage(c.body) }));
}

// What the sweep does with an "empty" train, as plain data. A card that is in
// Ready for Testing / Approved for Deployment, has no deployCommit, and has a
// live `Backlog item:` trailer commit on the branch was put there by hand: it
// is adopted rather than reset. `tell` is who to notify if the branch is
// archived instead — every such unstamped card, plus every card the archived
// commits name. `items` are this project's cards only.
function trainSweepPlan(items, liveCommits) {
  const byId = new Map((items || []).map((i) => [i.id, i]));
  const onTrainStatus = (i) => i.status === "ready-for-testing" || i.status === "ready-to-publish";
  const adopt = [];
  for (const item of byId.values()) {
    if (!onTrainStatus(item) || item.deployCommit || item.revertRequested === true || item.noDeploymentRequired === true) continue;
    const shas = (liveCommits || []).filter((c) => c.itemId === item.id).map((c) => c.sha);
    if (shas.length) adopt.push({ itemId: item.id, deployCommit: shas[shas.length - 1], deployCommits: shas });
  }
  const adopted = new Set(adopt.map((a) => a.itemId));
  const tell = new Set();
  for (const item of byId.values()) if (onTrainStatus(item) && !item.deployCommit) tell.add(item.id);
  for (const c of liveCommits || []) if (c.itemId && byId.has(c.itemId)) tell.add(c.itemId);
  return { adopt, tell: [...tell].filter((id) => !adopted.has(id)) };
}

// The safety net for functions/index.js's onBacklogItemTrainLockRecompute
// (see that file), and the only place that can also do the git side of
// point 3 above — the Cloud Function has no git credential. Covers:
//   - a race where the Cloud Function's write landed before this run
//     started and somehow didn't clear the lock (defensive; not expected
//     in practice)
//   - a project whose train emptied through some path that never touches
//     backlogItems at all (there isn't one today, but this is the sweep
//     that would catch it if one appears)
// trainLockShouldClear (train-lock.js) is the exact same predicate the
// Cloud Function uses, so "empty" means the same thing in both places.
// Stuck trains get a clock and one escalation (RC6wVNJJcPjNTR5hov9W, "Flow
// 7/9"). A train in a merge conflict, waiting for a person to merge its PR,
// red with no ticket pinned as the cause, locked with a ticket still not
// approved, or holding a revert another ticket blocks used to sit with no
// clock and no alert (29 Oct 2026: red from 05:10 to 20:25). Every pass
// stamps projects/{id}.trainStuckSince/trainStuckReason when one starts,
// trainStuckEscalatedAt once it passes its threshold (2 h; 12 h for a locked
// train with an unapproved ticket) — which makes onTrainStuckEscalated post
// one message — and clears all three when it ends. card-state.js →
// trainStuckPatch decides; this only reads and writes.
const TRAIN_STUCK_PROJECT_FIELDS = ["name", "releaseGroupId", "trainStatus", "trainHold", "trainLocked", "trainReady", "trainTestsRed", "trainStuckSince", "trainStuckReason", "trainStuckEscalatedAt", "deployRoutine", "deployNotifyRequestedAt", "deployRefused"];
// blocked / approvedAt / statusEnteredAt: a refused Deploy to Main (card-state.js deployRefusal, 17 Dec 2026).
const TRAIN_STUCK_ITEM_FIELDS = ["status", "deployCommit", "revertRequested", "revertBlockedBy", "trainTest", "title", "projectId", "blocked", "approvedAt", "statusEnteredAt", "deployRefusal",
  // Is a fix for the refused release under way, or a ticket sent back? (refusalInHand)
  "releaseFix", "releaseFixLanded", "patchReady", "buildAfterTrain", "scheduledBuildAt", "rebuildRequestedAt", "usageLimit", "queuedAfter", "lastFire", "buildSession", "revertedCommits", "lastFailureReason"];
async function sweepStuckTrains(now = Date.now()) {
  const projects = await runQuery({ from: [{ collectionId: "projects" }], select: selectFields(TRAIN_STUCK_PROJECT_FIELDS) });
  for (const project of projects) {
    const watched = project.trainLocked || project.trainStatus === "conflict" || project.trainStatus === "awaiting-human-merge"
      || project.trainHold === "tests-red" || Object.keys(project.trainTestsRed || {}).length || project.trainStuckSince || project.trainStuckReason
      || (project.deployRoutine && project.deployRoutine.status === "error");
    // A project with no train state at all is never stuck, except by a
    // blocked revert, which needs its cards: read them only for projects
    // that could be stuck, plus any with a pending revert (below).
    let items = null;
    // A release group's train carries every member's cards (withGroup).
    if (watched) items = project.releaseGroupId ? await itemsForTrain(await withGroup(project), TRAIN_STUCK_ITEM_FIELDS) : await itemsForProject(project.id, TRAIN_STUCK_ITEM_FIELDS);
    else {
      const reverting = await runQuery({
        from: [{ collectionId: "backlogItems" }],
        select: selectFields(TRAIN_STUCK_ITEM_FIELDS),
        where: { compositeFilter: { op: "AND", filters: [
          { fieldFilter: { field: { fieldPath: "projectId" }, op: "EQUAL", value: { stringValue: project.id } } },
          { fieldFilter: { field: { fieldPath: "revertRequested" }, op: "EQUAL", value: { booleanValue: true } } },
        ] } },
      });
      if (!reverting.length) continue;
      items = reverting;
    }
    const patch = cardState.trainStuckPatch(project, items, now, { releaseItems: items, trainItems: items.filter(cardState.onTrain) });
    if (!patch) continue;
    console.log(`[train-stuck] ${project.id}: ${patch.trainStuckEscalatedAt ? `escalated (${project.trainStuckReason})` : patch.trainStuckReason ? `stuck: ${patch.trainStuckReason}` : "no longer stuck"}`);
    await patchProject(project.id, patch);
  }
}

async function reconcileLockedTrains() {
  const locked = await runQuery({
    from: [{ collectionId: "projects" }],
    select: selectFields(["trainLocked", "trainStatus", "deployBranch", "name", "releaseGroupId", "deployNotifyRequestedAt", "deployRequestHandledAt"]),
    where: { fieldFilter: { field: { fieldPath: "trainLocked" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  const sweptTrains = new Set();
  for (const lockedProject of locked) {
    // Mid-deploy / awaiting a human merge are their own lifecycles (handled
    // above by processDeployTrain / reconcileMergedTrains) — never race
    // those by unlocking underneath them.
    if (lockedProject.trainStatus === "deploying" || lockedProject.trainStatus === "awaiting-human-merge") continue;
    // A release group's train is swept once, on every member's tickets: a
    // member whose own tickets are all gone must never reset a branch the
    // other member's tickets are still on.
    const project = await withGroup(lockedProject);
    const trainKey = releaseGroups.trainKeyOf(project);
    if (sweptTrains.has(trainKey)) continue;
    sweptTrains.add(trainKey);

    const items = await itemsForTrain(project, [...TRAIN_LOCK_ITEM_FIELDS, "projectId"]);
    if (!trainLockShouldClear(project, items)) continue;

    const deployBranch = project.deployBranch || deployBranchForName(project.name);

    // A hand-pushed commit with a card's `Backlog item:` trailer but no
    // deployCommit on the card makes the train look empty. Adopt it instead
    // of resetting the branch underneath an approved deploy.
    let branchCommits = [];
    try { branchCommits = trainCommitsAheadOfMain(deployBranch); }
    catch (err) { console.log(`[deploy-train] ${project.id}: couldn't list ${deployBranch} commits (${scrubSecrets(err.message)}) — treating as none`); }
    const plan = trainSweepPlan(items, branchCommits);
    if (plan.adopt.length) {
      for (const a of plan.adopt) {
        const card = { id: a.itemId };
        const notes = await appendNote(card,
          `Adopted hand-pushed commit ${a.deployCommit.slice(0, 7)} on ${deployBranch}. It carries this card's \`Backlog item:\` trailer, but the card had no deploy commit, so the train looked empty. The card is on the train now and the branch was not reset.`);
        await patchItem(a.itemId, { deployBranch, deployCommit: a.deployCommit, deployCommits: a.deployCommits, updatedAt: new Date().toISOString(), notes });
      }
      console.log(`[deploy-train] ${project.id}: adopted ${plan.adopt.length} hand-pushed card(s) on ${deployBranch} — train left as is`);
      continue;
    }

    // Nothing is left to deploy, so every member's open Deploy to Main click is
    // used up. Before the unlock: once a new ticket can be approved, that
    // click's session reporting would hand over a train nobody clicked for.
    await consumeDeployClicks(project, { merged: true });

    let archiveResult;
    try {
      archiveResult = archiveAndResetOrphanedBranch(deployBranch);
    } catch (err) {
      archiveResult = { ok: false, error: err.message, tag: null };
    }

    console.log(`[deploy-train] ${project.id}: train emptied with nothing merged (every approved/testing ticket was deleted or reverted) — clearing trainLocked` +
      (archiveResult.tag ? `, archived orphaned work as ${archiveResult.tag}` : ""));
    if (archiveResult.ok && archiveResult.tag) {
      const shaList = (archiveResult.shas || []).map((x) => x.slice(0, 7)).join(", ");
      for (const id of plan.tell) {
        try {
          const notes = await appendNote({ id },
            `${deployBranch} was reset to main because no card claimed its commits. They are kept on tag ${archiveResult.tag} (${shaList}). To put the work back, see root CLAUDE.md, 'Putting a commit on a deployment train by hand'.`);
          await patchItem(id, { notes });
        } catch (err) {
          console.log(`[deploy-train] ${project.id}: couldn't note ${id} about the archive (${scrubSecrets(err.message)})`);
        }
      }
    }
    await patchTrainProjects(project, {
      trainLocked: false,
      trainReady: false,
      // Whatever trainStatus/trainNote said before — including a stale
      // "conflict" left over from before the tickets were removed — stops
      // applying: there is nothing left on the train for it to describe.
      trainStatus: "idle",
      trainTestsRed: null,
      trainHold: null,
      trainNote: archiveResult.ok
        ? null
        : `Train emptied and unlocked, but ${deployBranch} could not be reset to main automatically: ${scrubSecrets(archiveResult.error)}. Reset it by hand.`,
      updatedAt: new Date().toISOString(),
    });
  }
}

// How many parents the commit at the tip of `ref` has — 2+ means a real
// merge commit (`git revert` needs `-m 1`, "keep mainline's side"), exactly
// 1 means a plain commit (e.g. a squash-merged PR), which `-m` would refuse
// outright ("mainline was specified but commit is not a merge"). Every PR
// this pipeline merges uses `gh pr merge --merge` (see processMergePr),
// which always produces a real merge commit — but a mergeCommit set by some
// other path (a human merging by hand with a different strategy) might not,
// so this checks rather than assuming.
function parentCount(sha) {
  const parents = run("git", ["rev-list", "--parents", "-n", "1", sha]).split(" ").slice(1);
  return parents.length;
}

// Reverting a live deployment (hfEmgPWmgrv5pxxcv8vE): a Deployed/Main Branch
// (Live) card's own Revert action (public/js/app.js) writes revertReady on
// top of the mergeCommit processMergePr already recorded for it. This
// deliberately does the least new thing possible for something this
// high-stakes: it only ever opens a PR (`git revert` on a fresh branch,
// same shape as any other patch-ready item's PR) and hands the card back to
// Ready for Testing — a human still has to test the revert branch, approve
// it, and click Deploy to Main to actually merge it, exactly like any other
// card's own fix. No new merge path, no auto-approval, nothing that skips
// the review this pipeline already requires for everything else; the only
// genuinely new capability is producing the revert commit itself.
async function processRevertPr(item) {
  console.log(`[revert] ${item.id}: ${item.title || item.desc}`);
  if (!item.mergeCommit) {
    console.log(`[revert] ${item.id}: no mergeCommit recorded on this card — nothing to revert`);
    const notes = await appendNote(
      item,
      "Revert requested, but this card has no mergeCommit recorded (either it predates that field, or noDeploymentRequired — there was never a real merge to undo). revertReady has been cleared; nothing was done."
    );
    await patchItem(item.id, { revertReady: false, updatedAt: new Date().toISOString(), notes });
    return;
  }

  const branch = sanitizeRevertBranchName(item.title, item.id);

  // Same reconciliation as processApplyPatch's own branch check: an
  // interrupted earlier attempt at this exact revert can leave a pushed
  // branch/PR behind without the card having recorded it yet. The branch
  // name embeds the item id, so an OPEN match here can only be this
  // revert's own PR.
  const existing = findPrForBranch(branch);
  if (existing && existing.state === "OPEN") {
    console.log(`[revert] ${item.id}: branch ${branch} already has open PR #${existing.number} — attaching instead of reverting again`);
    const notes = await appendNote(item, `Revert PR #${existing.number} (${existing.url}) was already open for this card's own revert branch — attaching to it rather than reverting a second time.`);
    await patchItem(item.id, {
      status: "ready-for-testing",
      revertReady: false,
      revertAttempts: 0,
      updatedAt: new Date().toISOString(),
      notes,
      prUrl: existing.url,
      prNumber: Number(existing.number),
    });
    return;
  }

  run("git", ["fetch", "origin", "main", "--quiet"]);
  run("git", ["checkout", "-B", "main", "origin/main", "--quiet"]);
  run("git", ["checkout", "-B", branch, "--quiet"]);

  const mainline = parentCount(item.mergeCommit) >= 2 ? ["-m", "1"] : [];
  try {
    run("git", ["-c", "user.name=backlog-automation", "-c", "user.email=backlog-automation@users.noreply.github.com",
      "revert", "--no-edit", ...mainline, item.mergeCommit]);
  } catch (err) {
    // A real merge conflict — same class of "needs a human with push
    // access" outcome as a `dirty` mergeable_state in the Deploy flow
    // (see ROUTINE_INSTRUCTIONS.md). Abort cleanly rather than leaving a
    // half-reverted working tree for the next run to trip over.
    try { run("git", ["revert", "--abort"]); } catch { /* nothing in progress */ }
    discardWorkingTree();
    console.log(`[revert] ${item.id}: git revert conflicted (${err.message}) — needs a human to resolve`);
    const notes = await appendNote(
      item,
      `Could not revert automatically: \`git revert\` of ${item.mergeCommit} conflicted (most likely because something later already changed the same lines). ` +
      `revertReady has been cleared. A human with a real git credential needs to run the revert by hand, resolve the conflict, and open the PR themselves — this pipeline can't resolve a conflict on its own.\n\nDetails:\n${scrubSecrets(err.message)}`
    );
    await patchItem(item.id, { revertReady: false, updatedAt: new Date().toISOString(), notes });
    return;
  }

  // Same guardrail as a normal patch: a revert of a change that itself
  // touched .github/workflows/ needs the workflow-push App token (and the
  // same on:-trigger-unchanged check), never the run's own GITHUB_TOKEN.
  let changedPaths = [];
  try {
    changedPaths = run("git", ["diff", "--name-only", "HEAD~1", "HEAD"]).split("\n").filter(Boolean);
  } catch { /* leave empty — the push below will fail loudly if something's actually wrong */ }
  const workflowPaths = changedPaths.filter((p) => p.startsWith(WORKFLOW_PATH_PREFIX));
  if (workflowPaths.length) {
    const problems = WORKFLOW_PUSH_TOKEN
      ? (() => { run("git", ["fetch", "origin", "main", "--quiet"]); return workflowChangeProblems(changedPaths.map((p) => ({ path: p, content: fs.readFileSync(path.join(process.cwd(), p), "utf8") }))); })()
      : ["no WORKFLOW_PUSH_TOKEN configured"];
    if (problems.length) {
      discardWorkingTree();
      console.log(`[revert] ${item.id}: refusing — revert touches ${workflowPaths.join(", ")}: ${problems.join("; ")}`);
      const notes = await appendNote(
        item,
        `Could not push this revert: it touches ${workflowPaths.join(", ")}, and ${problems.join("; ")}. revertReady has been cleared — a human needs to run \`git revert -m 1 ${item.mergeCommit}\` (or plain \`git revert\` if it wasn't a merge commit) and push/PR it by hand.`
      );
      await patchItem(item.id, { revertReady: false, updatedAt: new Date().toISOString(), notes });
      return;
    }
    pushWithWorkflowToken(branch);
  } else {
    run("git", ["push", "-u", "origin", branch, "--force", "--quiet"]);
  }

  const prTitle = `Revert: ${item.title || item.desc || item.id}`;
  const originalPr = item.prNumber ? ` (originally shipped in PR #${item.prNumber})` : "";
  const prBody = `Reverts commit ${item.mergeCommit}${originalPr}, requested via this card's own Revert action.\n\n` +
    `This undoes a change already live on main — test the revert branch before approving it, same as any other Ready for Testing card. Merging it (via the normal Approved for Deployment → Deploy to Main flow, never automatically) is what actually takes the original change back out of production.\n\n` +
    `Backlog item: ${item.id}`;
  const prUrl = run("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", prTitle, "--body", prBody]);
  const prNumber = Number((String(prUrl).match(/\/pull\/(\d+)/) || [])[1]) || null;

  const notes = await appendNote(
    item,
    `Opened ${prUrl} to revert ${item.mergeCommit}${originalPr} from the Revert action. This card's prUrl/prNumber now point at the revert PR (its earlier merged PR${item.prNumber ? ` #${item.prNumber}` : ""} is still on GitHub for history, just no longer what this card is tracking). Moved back to Ready for Testing — nothing merges until a human tests and approves the revert branch and clicks Deploy to Main, exactly like any other card.` +
    (workflowPaths.length ? ` This PR changes ${workflowPaths.join(", ")}, so it was pushed with the workflow-push App token and will NOT be merged by the pipeline — a person has to review and merge it on GitHub.` : "")
  );
  const testVersion = readAppVersion();
  const revertPreviewUrl = guessPreviewUrl(changedPaths.map((p) => ({ path: p, content: "" })), branch, String(prUrl).trim());
  await patchItem(item.id, {
    status: "ready-for-testing",
    revertReady: false,
    revertAttempts: 0,
    updatedAt: new Date().toISOString(),
    notes,
    prUrl: String(prUrl).trim(),
    previewUrl: revertPreviewUrl,
    // Recorded like every pipeline-written link, so explicitPreviewPath never
    // mistakes this guess for a hand-set link.
    previewLinkedPath: githackPagePath(revertPreviewUrl),
    ...(prNumber ? { prNumber } : {}),
    ...(testVersion ? { testVersion } : {}),
    ...(workflowPaths.length ? { requiresHumanMerge: true } : {}),
  });
  console.log(`[revert] ${item.id}: opened ${prUrl}, moved to ready-for-testing`);
  run("git", ["checkout", "main", "--quiet"]);
}

// Sweeps every card still showing deployConclusion:"pending" (set by
// processMergePr the moment it dispatches deploy-backlog-tracker.yml,
// before that run has necessarily finished — this job doesn't wait around
// for it) and fills in the real conclusion once GitHub has one. Runs at
// the top of every scheduled tick, so a card's deploy status catches up
// within a couple of minutes of the run actually finishing even though
// nothing pushes that update proactively.
//
// A card whose deploy FAILED is re-checked too, for 30 days after its merge:
// the fix for a transient deploy failure is re-running that same run, and
// `gh run view` reports the latest attempt's conclusion, so the card turns
// green on the next tick instead of saying "Deploy failure" forever
// (10 Oct 2026, PR #359 — run 38087481082 failed on a Google blip and
// passed on re-run).
// 30 days (7 until 6 Dec 2026): a failure that waits on a person, such as a
// role the deploy account lacks, can take longer than a week to clear, and
// the card must still turn green when it does.
const DEPLOY_FAILURE_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;

// What to do about a deploy run that finished "failure". main is cumulative,
// so a NEWER deploy of main that succeeded has shipped this merge too — the
// card takes that run. A newer run still going means wait for it. Only when
// the failed run is still the newest is it re-run, once (`--failed`, its
// first re-attempt): re-running an older run over a newer deploy would put
// older code live. Its second failure is reported as a real one. `cache`
// (runId -> verdict) keeps the cards of one train, which share a run, from
// re-running it once each. `gh` is injectable for the tests.
function healFailedDeploy(runId, cache, gh = (args) => run("gh", args), workflow = CONSOLE_DEPLOY_WORKFLOW) {
  if (cache.has(runId)) return cache.get(runId);
  let verdict = { action: "report" };
  try {
    const failed = JSON.parse(gh(["run", "view", runId, "--repo", REPO, "--json", "createdAt,attempt"]));
    const runs = JSON.parse(gh([
      "run", "list", "--repo", REPO, "--workflow", workflow,
      "--branch", "main", "--limit", "20", "--json", "databaseId,url,createdAt,status,conclusion",
    ]));
    const newer = runs.filter((r) => String(r.databaseId) !== String(runId) && r.createdAt > failed.createdAt);
    const newerSuccess = newer.find((r) => r.status === "completed" && r.conclusion === "success");
    if (newerSuccess) verdict = { action: "adopt", run: newerSuccess };
    else if (newer.some((r) => r.status !== "completed")) verdict = { action: "wait" };
    else if (!newer.length && Number(failed.attempt || 1) < 2) {
      gh(["run", "rerun", String(runId), "--repo", REPO, "--failed"]);
      verdict = { action: "rerun" };
    }
  } catch (err) {
    console.log(`[deploy-status] couldn't decide about failed deploy run ${runId} (${scrubSecrets(err.message)}) — reporting it as failed`);
  }
  cache.set(runId, verdict);
  return verdict;
}

// A card carrying deployRuns: resolve each unsettled entry (one lookup per run
// per tick, shared through ctx by the cards of a train), roll them up, and
// write only what changed. The first time the roll-up turns to failure the
// card gets one note naming the workflow and run.
async function reconcileDeployRuns(item, ctx) {
  const before = item.deployRuns;
  const after = before.map((entry) => resolveDeployRun(entry, ctx, item.mergeCommit));
  const roll = rollUpDeployRuns(after);
  const changed = JSON.stringify(after) !== JSON.stringify(before) || roll.deployConclusion !== item.deployConclusion
    || (roll.deployRunUrl && roll.deployRunUrl !== item.deployRunUrl);
  if (!changed) return;
  const fields = {
    deployRuns: after,
    deployConclusion: roll.deployConclusion,
    ...(roll.deployRunUrl ? { deployRunUrl: roll.deployRunUrl } : {}),
    updatedAt: new Date().toISOString(),
  };
  if (roll.deployConclusion === "failure" && item.deployConclusion !== "failure") {
    fields.notes = await appendNote(item, deployFailureNote(after));
  }
  await patchItem(item.id, fields);
  console.log(`[deploy-status] ${item.id}: deploy follow-ups ${roll.deployConclusion} (${after.map((r) => `${r.workflow}=${r.conclusion}`).join(", ")})`);
}

// PH Agent Context backfill after a console deploy (J3aBXuFlCsuXJ4404vAO).
// context-backfill.yml re-indexes the search index after "Deploy
// backlog-tracker" through `on: workflow_run`. GitHub doesn't create that
// event for a run started with this job's own GITHUB_TOKEN, and the pipeline
// starts every console deploy that way (`gh workflow run`, see
// processMergePr / processDeployTrain). So after a train shipped, the
// backfill never ran: the documentation source (876 pages migrated from
// Confluence) reached production with nothing indexed, and search_console
// found none of it. This sweep closes the gap. It finds the newest
// successful console deploy of main and, if no backfill has been started
// for it, dispatches context-backfill.yml with apply=true. An explicit
// dispatch is exempt from GitHub's rule, the same way the deploy dispatch
// is. A deploy started by a person's push still gets its backfill from
// `workflow_run`, so that one is only recorded. The marker
// (systemStatus/contextBackfill) holds the deploy run id. A failed dispatch
// leaves the marker unchanged, so the next tick tries again. Rerunning the
// backfill is safe: an unchanged record is one read and no write.
const CONTEXT_BACKFILL_WORKFLOW = "context-backfill.yml";
const CONTEXT_BACKFILL_MARKER = "systemStatus/contextBackfill";

// Pure, for test/context-backfill-dispatch.test.js. runs: `gh run list
// --json databaseId,event,status,conclusion,url` for the console deploy on
// main (any order). marker: the stored { deployRunId } or null.
// Returns null (nothing to do) or { run, dispatch }: record `run` as handled,
// and dispatch the backfill first when `dispatch` is true.
function contextBackfillPlan(runs, marker) {
  const done = (runs || []).filter((r) => r && r.status === "completed" && r.conclusion === "success" && Number.isFinite(Number(r.databaseId)));
  if (!done.length) return null;
  const newest = done.reduce((a, b) => (Number(b.databaseId) > Number(a.databaseId) ? b : a));
  const handled = Number(marker && marker.deployRunId);
  if (Number.isFinite(handled) && handled >= Number(newest.databaseId)) return null;
  return { run: newest, dispatch: newest.event !== "push" };
}

async function sweepContextBackfill({ gh = (args) => run("gh", args) } = {}) {
  const res = await fetch(`${FIRESTORE_BASE}/${CONTEXT_BACKFILL_MARKER}`, { headers: await firestoreHeaders() });
  if (!res.ok && res.status !== 404) throw new Error(`GET ${CONTEXT_BACKFILL_MARKER} failed: ${res.status} ${await res.text()}`);
  const marker = res.status === 404 ? null : fdoc((await res.json()).fields);
  const runs = JSON.parse(gh([
    "run", "list", "--repo", REPO, "--workflow", CONSOLE_DEPLOY_WORKFLOW,
    "--branch", "main", "--limit", "10", "--json", "databaseId,event,status,conclusion,url",
  ]));
  const plan = contextBackfillPlan(runs, marker);
  if (!plan) return null;
  if (plan.dispatch) {
    // Throws on failure: main() logs it and the marker stays, so the next tick retries.
    gh(["workflow", "run", CONTEXT_BACKFILL_WORKFLOW, "--repo", REPO, "--ref", "main", "-f", "apply=true"]);
    console.log(`[context-backfill] dispatched ${CONTEXT_BACKFILL_WORKFLOW} after console deploy run ${plan.run.databaseId}`);
  } else {
    console.log(`[context-backfill] console deploy run ${plan.run.databaseId} was a push: its own workflow_run starts the backfill`);
  }
  const fields = { deployRunId: Number(plan.run.databaseId), deployRunUrl: plan.run.url || null, dispatched: plan.dispatch, at: new Date().toISOString() };
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const put = await fetch(`${FIRESTORE_BASE}/${CONTEXT_BACKFILL_MARKER}?${mask}`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!put.ok) throw new Error(`PATCH ${CONTEXT_BACKFILL_MARKER} failed: ${put.status} ${await put.text()}`);
  return plan;
}

// The weekly source check of the statistics page: schedule, retries and the
// marker are in scripts/stats-check-sweep.js. Runs last, after the run's
// health is recorded, and never fails the run.
async function weeklyStatsCheck() {
  try {
    const url = `${FIRESTORE_BASE}/${statsCheck.STATS_MARKER}`;
    await statsCheck.sweepStatsCheck({
      getMarker: async () => {
        const res = await fetch(url, { headers: await firestoreHeaders() });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`GET ${statsCheck.STATS_MARKER} failed: ${res.status} ${await res.text()}`);
        return fdoc((await res.json()).fields || {});
      },
      putMarker: async (fields) => {
        const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
        const res = await fetch(`${url}?${mask}`, { method: "PATCH", headers: await firestoreHeaders(), body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }) });
        if (!res.ok) throw new Error(`PATCH ${statsCheck.STATS_MARKER} failed: ${res.status} ${await res.text()}`);
      },
      // The check runs with a board token, so it runs main's copy, never a train's.
      token: async () => { run("git", ["checkout", "main", "--quiet"]); return getAccessToken(); },
      openTickets: () => runQuery({
        from: [{ collectionId: "backlogItems" }],
        where: { fieldFilter: { field: { fieldPath: "projectId" }, op: "EQUAL", value: { stringValue: statsCheck.PH_WEBSITE_PROJECT_ID } } },
        select: { fields: ["title", "status"].map((fieldPath) => ({ fieldPath })) },
      }),
      createTicket: createFixTicket,
      scrub: scrubSecrets,
      runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
    });
  } catch (err) {
    console.log(`[stats-check] failed: ${scrubSecrets(err.message)}`);
  }
}

async function reconcileDeployStatuses() {
  const byConclusion = (value) => runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: selectFields(["deployRunUrl", "deployConclusion", "deployRuns", "mergedAt", "updatedAt", "mergeCommit"]),
    where: { fieldFilter: { field: { fieldPath: "deployConclusion" }, op: "EQUAL", value: { stringValue: value } } },
  });
  const failedSince = Date.now() - DEPLOY_FAILURE_RECHECK_MS;
  const pending = [
    ...(await byConclusion("pending")),
    ...(await byConclusion("failure")).filter((i) => (i.deployRunUrl || Array.isArray(i.deployRuns)) && Date.parse(i.mergedAt || i.updatedAt || 0) >= failedSince),
    // A run cancelled by the workflow's concurrency group was superseded, not
    // failed: re-checked like a failure so the newer success is adopted.
    ...(await byConclusion("cancelled")).filter((i) => (i.deployRunUrl || Array.isArray(i.deployRuns)) && Date.parse(i.mergedAt || i.updatedAt || 0) >= failedSince),
  ];
  if (!pending.length) return;
  console.log(`[deploy-status] ${pending.length} item(s) with a pending or failed deploy to check`);
  const healCache = new Map();
  const runCtx = { runs: new Map(), heal: healCache };
  for (const item of pending) {
    try {
      if (Array.isArray(item.deployRuns)) { await reconcileDeployRuns(item, runCtx); continue; }
      let match = null;
      const runId = item.deployRunUrl ? (String(item.deployRunUrl).match(/\/runs\/(\d+)/) || [])[1] : null;
      if (runId) {
        const json = run("gh", ["run", "view", runId, "--repo", REPO, "--json", "status,conclusion,url"]);
        match = JSON.parse(json);
      } else {
        // processMergePr dispatched the deploy but hadn't found the run
        // yet by the time it wrote the card — look again, broadly, using
        // the merge time as the "dispatched no earlier than" bound.
        match = findDispatchedDeployRun(item.mergedAt || item.updatedAt || new Date(0).toISOString());
      }
      if (!match || match.status !== "completed") continue; // still running (or genuinely not found yet) — leave "pending", try again next tick
      let conclusion = match.conclusion || "unknown";
      let url = match.url || item.deployRunUrl || null;
      const matchRunId = runId || (String(match.url || "").match(/\/runs\/(\d+)/) || [])[1];
      if (legacyDeployHealable(conclusion) && matchRunId) {
        const verdict = healFailedDeploy(matchRunId, healCache);
        if (verdict.action === "rerun") {
          console.log(`[deploy-status] ${item.id}: deploy run ${matchRunId} failed — re-running its failed job once`);
          if (item.deployConclusion !== "pending") await patchItem(item.id, { deployConclusion: "pending", updatedAt: new Date().toISOString() });
          continue;
        }
        if (verdict.action === "wait") continue;
        if (verdict.action === "adopt") {
          conclusion = "success";
          url = verdict.run.url;
          console.log(`[deploy-status] ${item.id}: run ${matchRunId} failed, but a newer deploy of main succeeded and carries this merge — ${url}`);
        }
      }
      if (conclusion === item.deployConclusion && url === item.deployRunUrl) continue; // nothing changed
      await patchItem(item.id, {
        deployConclusion: conclusion,
        ...(url ? { deployRunUrl: url } : {}),
        updatedAt: new Date().toISOString(),
      });
      console.log(`[deploy-status] ${item.id}: deploy run finished — ${conclusion}`);
    } catch (err) {
      console.log(`[deploy-status] ${item.id}: couldn't refresh deploy status (${err.message}) — will retry next run`);
    }
  }
}

// Pipeline health strip (YeCj7sNpHXFUZQhmAmEb — see public/js/app.js's
// renderHealthStrip): writes this run's own outcome into the single
// systemStatus/pipeline doc so the board can show whether this job is
// actually still running, not just whether someone happened to click
// Notify Claude recently. Best-effort on purpose — a failure here must
// never be why the real work above (which already succeeded or failed on
// its own terms by the time this runs) gets reported wrong, so it only logs.
async function recordPipelineHealth(conclusion) {
  const runUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null;
  const fields = {
    backlogAutomation: {
      at: new Date().toISOString(),
      conclusion,
      runUrl,
      dispatched: process.env.GITHUB_EVENT_NAME === "repository_dispatch",
    },
    // Both booleans, not the secrets themselves — see backlog-tracker/README.md
    // "The GH_DISPATCH_TOKEN secret" / "The workflow-push GitHub App".
    dispatchTokenPresent: process.env.GH_DISPATCH_TOKEN_PRESENT === "true",
    workflowAppConfigured: !!WORKFLOW_PUSH_TOKEN,
    updatedAt: new Date().toISOString(),
  };
  try {
    const fieldPaths = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
    const res = await fetch(`${FIRESTORE_BASE}/systemStatus/pipeline?${fieldPaths}`, {
      method: "PATCH",
      headers: await firestoreHeaders(),
      body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) }),
    });
    if (!res.ok) console.log(`[health] couldn't record pipeline status: ${res.status} ${await res.text()}`);
  } catch (err) {
    console.log(`[health] couldn't record pipeline status: ${err.message}`);
  }
}

// A PR the pipeline refused to merge itself (it touches .github/workflows/
// — see processMergePr's requiresHumanMerge guard) gets merged by a person
// on GitHub. Until this existed, nothing noticed: the card sat at Approved
// for Deployment until someone clicked Deploy to Main a second time purely
// to have the Routine re-discover an already-merged PR (15 Sep 2026, PRs
// #136 and #139). Now every run looks at ready-to-publish cards that carry
// a PR number and, if GitHub says that PR is MERGED, sets mergeReady so the
// normal processMergePr success path (already-merged branch, deploy
// trigger, status flip, note) runs in this same pass — no Routine fire, no
// human click, and no code path duplicated.
// The PR numbers a project's deployment train owns. A card on a train
// carries its train PR's number too, and reconcileMergedTrains finishes
// those — one deploy for the whole train. Picked up here as well, each card
// went through processMergePr and dispatched its own console deploy: on
// 21 Oct 2026 a run that read PR #449 as open in reconcileMergedTrains saw
// it merged seconds later here and dispatched 27 deploys, 7 s apart.
// Pure, for test/train-carried.test.js.
function trainOwnedPrNumbers(projects) {
  return new Set((projects || []).map((p) => Number(p && p.trainPrNumber)).filter((n) => Number.isFinite(n) && n > 0));
}

async function reconcileHumanMergedPrs() {
  let trainPrs = new Set();
  try {
    trainPrs = trainOwnedPrNumbers(await runQuery({ from: [{ collectionId: "projects" }], select: selectFields(["trainPrNumber"]) }));
  } catch (err) {
    console.log(`[human-merge] couldn't read the projects' train PRs (${err.message}) — skipping this run`);
    return [];
  }
  const waiting = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    select: selectFields(["mergeReady", "mergePrNumber", "prNumber", "prUrl"]),
    where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "ready-to-publish" } } },
  });
  const picked = [];
  for (const item of waiting) {
    if (item.mergeReady) continue; // already queued for this run
    const prNumber = item.mergePrNumber || item.prNumber || (item.prUrl ? (String(item.prUrl).match(/\/pull\/(\d+)/) || [])[1] : null);
    if (!prNumber) continue;
    if (trainPrs.has(Number(prNumber))) continue; // the train's own reconcile finishes it
    try {
      const parsed = JSON.parse(run("gh", ["pr", "view", String(prNumber), "--repo", REPO, "--json", "state"]));
      if (parsed.state !== "MERGED") continue;
    } catch (err) {
      console.log(`[human-merge] ${item.id}: couldn't read PR #${prNumber} state (${err.message}) — skipping this run`);
      continue;
    }
    console.log(`[human-merge] ${item.id}: PR #${prNumber} was merged outside the pipeline — recording it as live`);
    await patchItem(item.id, { mergeReady: true, mergePrNumber: Number(prNumber), updatedAt: new Date().toISOString() });
    // The query above carried only the fields it checks; processMergePr
    // needs the whole card.
    const full = (await getItem(item.id)) || item;
    picked.push({ ...full, mergeReady: true, mergePrNumber: Number(prNumber) });
  }
  return picked;
}

// The safety net for functions/index.js's onDeployRoutineSettled — same
// predicate, trainHandover (train-lock.js): a Deploy to Main click whose
// Routine run reported back without setting trainReady, never reported back
// (25 minutes, or 25 minutes after its last heartbeat when it sent one, with
// a 2-hour cap), or was never fired (5 minutes) is handed to
// processDeployTrain in this same run, which re-verifies the train before
// merging. The trigger covers the moment a report lands; only a sweep can
// notice time passing with nothing written.
//
// Every project is read, not only trainLocked ones. The board's approve
// click latches trainLocked, but a ticket approved any other way (a runner,
// a direct write) leaves it unset — and on 28 Sep 2026 that stranded the
// Backlog Tracker & FAQs train: its Deploy Routine ran, wrote nothing, and
// this sweep never looked at the project. trainHandover already decides
// from the Deploy to Main click itself (deployNotifyRequestedAt), so the
// lock was never the right filter. Projects are few; the select keeps each
// row to the fields the predicate reads.
//
// PH Website (JGOn4JkrP6FRwx8L93Q5, 14 Dec 2026): a decision with
// `refuse` (no Deploy session ran, or it went quiet / hit the 2-hour cap
// before finishing the WordPress step 3d) is NOT handed over. Each train
// ticket with a WordPress side (hasWordPressSide) is flagged waiting-on-input
// with the reason and stays Approved for Deployment, the click is consumed
// (deployRequestHandledAt) and the Deploy to Main record says why; nothing
// merges until a Deploy session records every ticket's WordPress step. A
// PH Website train with no ticket that has a WordPress side is handed over
// as usual: there is no WordPress step to wait for.
// `opts.changedPathsOf(item, project)` returns the paths a ticket's own
// commits change, or null when unknown (tests stub it; the default reads git).
async function reconcileDeployRequests(opts = {}) {
  let projects = [];
  try {
    projects = await runQuery({
      from: [{ collectionId: "projects" }],
      select: { fields: ["trainReady", "trainStatus", "deployNotifyRequestedAt", "deployRequestHandledAt", "deployRoutine", "repoFolder", "deployBranch", "releaseGroupId", "trainNote",
        "name", "deployRetry", "deployClickTrain", "deploySilence", "deployNotifyRequestedByEmail"].map((fieldPath) => ({ fieldPath })) },
    });
  } catch (err) {
    console.log(`[deploy-train] couldn't list projects for the hand-over sweep (${err.message}) — skipping this run`);
    return;
  }
  const now = typeof opts.now === "number" ? opts.now : Date.now();
  const changedPathsOf = typeof opts.changedPathsOf === "function" ? opts.changedPathsOf : ticketChangedPaths;
  for (const project of projects) {
    // A session flagged as silent has reported after all: its reason replaces ours.
    const late = lateDeployReport(project);
    if (late) {
      await replaceSilenceWithReport(project, late, now);
      continue;
    }
    // A PH Website fire that started no session is retried like "no session ran".
    const unserved = unservedDeployFire(project, now);
    if (unserved) {
      await refuseWordPressHandover(project, unserved, changedPathsOf, now);
      continue;
    }
    if (deployFireWillRetry(project)) continue; // inside its first 5 minutes
    if (deployClickFailed(project)) {
      if (project.releaseGroupId || isWaitingForSessionNote(project.trainNote)) await replaceWaitingNote(project, SESSION_FAILED_NOTE);
      continue;
    }
    const handover = trainHandover(project, now);
    if (!handover) continue;
    const reason = handover.reason;
    if (handover.refuse) {
      await refuseWordPressHandover(project, handover, changedPathsOf, now);
      continue;
    }
    await handTrainOver(project, reason);
  }
}

// The latest click's session will not hand the release over after all: replaces
// the "No need to click" note a refused merge left on every member of the
// train (wordpressGateAllowsMerge), and no other note.
async function replaceWaitingNote(project, note) {
  for (const id of releaseGroups.trainProjectIdsOf(await withGroup(project))) {
    const member = await getProject(id).catch(() => null);
    if (member && isWaitingForSessionNote(member.trainNote)) await patchProject(id, { trainNote: note, updatedAt: new Date().toISOString() });
  }
}

// No Deploy session gave any sign of life for this click, so nothing was written
// to the site: the same click is made again for the same release, at most twice,
// 10 minutes apart (train-lock.js, deployRetryPlan). True when the tickets are
// not to be flagged now. The write goes through only if the project is as it was
// read: a heartbeat, a report or a person's click landing meanwhile wins, so a
// second session is never started beside a live one.
async function retryUnservedClick(project, handover, now) {
  if (!["no-fire", "abandoned"].includes(handover.kind)) return false;
  const click = clickMillis(project.deployNotifyRequestedAt);
  deployStartEvents.push(clickMillis((project.deployRoutine || {}).firedAt) >= click ? routineStarts.deployStartEvent(project, now)
    : { kind: "deploy", itemId: project.id, projectId: project.id, model: "deploy", outcome: "failed", at: click, account: null, status: null, message: "" });
  const res = await fetch(`${FIRESTORE_BASE}/projects/${project.id}`, { headers: await firestoreHeaders() });
  if (!res.ok) throw new Error(`GET projects/${project.id} failed: ${res.status} ${await res.text()}`);
  const { fields, updateTime } = await res.json();
  const latest = await withGroup({ id: project.id, ...fdoc(fields) });
  const still = unservedDeployFire(latest, now) || trainHandover(latest, now);
  if (clickMillis(latest.deployNotifyRequestedAt) !== click || !still || still.kind !== handover.kind) return true; // it has moved on since: the next run looks again
  const members = Object.values(await trainProjectsById(latest));
  if (members.some((p) => p.id !== project.id && clickMillis(p.deployNotifyRequestedAt) > click)) return false; // a later click on this train
  const plan = deployRetryPlan(latest, handover, await itemsForTrain(latest), now);
  if (plan.action === "wait") {
    followUpReasons.push(`${project.id}: Deploy to Main is tried again at ${new Date(plan.dueAt).toISOString()}`);
    return true;
  }
  if (plan.action !== "retry") {
    console.log(`[deploy-retry] ${project.id}: not tried again (${plan.why})`);
    return false;
  }
  const trainNote = deployRetryNote(plan.retry.n);
  // deployNotifyRequestedByEmail is left as it is: it still says who clicked, and
  // whose Routine an agent ticket may use.
  const change = { deployNotifyRequestedAt: plan.retry.lastAt, deployNotifyRequestedVia: "pipeline", deployRetry: plan.retry, trainNote, updatedAt: new Date(now).toISOString() };
  const mask = Object.keys(change).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const put = await fetch(`${FIRESTORE_BASE}/projects/${project.id}?${mask}${updateTime ? `&currentDocument.updateTime=${encodeURIComponent(updateTime)}` : ""}`, {
    method: "PATCH", headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(change).map(([k, v]) => [k, tv(v)])) }),
  });
  if (!put.ok) {
    // Changed since it was read (400 or 409): looked at again on the next run.
    console.log(`[deploy-retry] ${project.id}: the project changed while this was being decided (${put.status}); left for the next run`);
    return true;
  }
  for (const p of members) if (p.id !== project.id) await patchProject(p.id, { trainNote, updatedAt: change.updatedAt });
  console.log(`[deploy-retry] ${project.id}: ${handover.reason}; Deploy to Main made again (${plan.retry.n} of ${DEPLOY_RETRY_MAX})`);
  return true;
}

// The Deploy session reported after its release had been flagged for silence:
// the header, the record of the refusal and the flags this pipeline put on the
// cards all take the session's reason. A flag the session wrote itself, or one a
// person set, is left as it is.
async function replaceSilenceWithReport(project, late, now = Date.now()) {
  const latest = await getProject(project.id).catch(() => null);
  if (!latest || !lateDeployReport(latest)) return;
  const stamp = new Date(now).toISOString();
  const done = late.status === "done";
  const reason = done ? "The Deploy session finished after this release had been flagged as silent. Click Deploy to Main again: it compares the live site with the release and applies only what is missing." : late.reason;
  const items = onTrainItems(await itemsForTrain(latest));
  const key = wordpressHandoverKey(project);
  for (const item of items) {
    const ours = !!item.blocked && item.blocked.kind === WORDPRESS_BLOCK_KIND && item.blocked.setBy === "board-automation";
    if (!ours && !keyedNote(item, key)) continue;
    try {
      const notes = await appendNote(item, done ? reason : `Deploy refused: ${reason}`, { key });
      await patchItem(item.id, { notes, ...(ours ? { blocked: wordpressBlock(reason, stamp) } : {}), updatedAt: stamp });
    } catch (err) {
      console.log(`[deploy-train] ${item.id}: couldn't replace the silence flag (${scrubSecrets(err.message)})`);
    }
  }
  await patchTrainProjects(latest, {
    trainNote: done ? reason : `Not merged: ${reason}`, deploySilence: null, updatedAt: stamp,
    ...(done ? {} : { deployRefused: refusedAs(items, reason, cardState.deployRefusedAction(items), { retry: latest.deployRoutine.retry === true }) }),
  });
  console.log(`[deploy-train] ${project.id}: the Deploy session reported "${late.status}" after it was flagged as silent; its report replaces the flag`);
}
const wordpressHandoverKey = (project) => `wordpress-handover:${String(project.deployNotifyRequestedAt || "")}`;

// The ordinary hand-over: the pipeline sets trainReady itself and
// processDeployTrain re-checks the train before it merges.
async function handTrainOver(project, reason) {
  console.log(`[deploy-train] ${project.id}: handing the train to the pipeline — ${reason}`);
  await patchProject(project.id, {
    trainReady: true,
    trainNote: `Deploy to Main is going ahead without the Routine's hand-over: ${reason}. The pipeline re-checks that every ticket's commit is on the branch and nothing is still in testing before it merges.`,
    updatedAt: new Date().toISOString(),
  });
}

// The `blocked.kind` of a flag the WordPress step puts on an Approved ticket;
// processDeployTrain clears it once that ticket's step is recorded.
const WORDPRESS_BLOCK_KIND = "wordpress-step";
function wordpressBlock(note, at) {
  return { reason: "waiting-on-input", kind: WORDPRESS_BLOCK_KIND, note, setBy: "board-automation", setAt: at };
}

// Flags every ticket on a PH Website train that has a WordPress side with
// what trainHandover found (wordpressHandoverNoteText), as a keyed note (one
// per Deploy to Main click, so a re-run replaces it) and blocked
// waiting-on-input, then records the refusal on the project: the click is
// consumed and trainReady stays unset, so nothing merges.
async function refuseWordPressHandover(project, handover, changedPathsOf, now = Date.now()) {
  const stamp = new Date(now).toISOString();
  const items = onTrainItems(await itemsForProject(project.id));
  const text = wordpressHandoverNoteText(handover, items);
  const key = wordpressHandoverKey(project);
  const wordpressItems = items.filter((item) => {
    let paths = null;
    try { paths = changedPathsOf(item, project); } catch { paths = null; }
    return hasWordPressSide(item, paths);
  });
  // A code-only PH Website train (no ticket with a WordPress side) has no
  // WordPress step to wait for, so it is handed over like any other train
  // (review of JGOn4JkrP6FRwx8L93Q5: refusing it left the train stuck with a
  // "0 PH Website tickets are flagged" note). The reason drops the
  // WordPress clause, which does not apply.
  if (!wordpressItems.length) {
    // The fire's own error is on the project, and a person clicks again, as before.
    if (handover.fireFailed) { await replaceWaitingNote(project, SESSION_FAILED_NOTE); return; }
    await handTrainOver(project, `${handover.reason.replace(/, so the WordPress step may be incomplete$/, "")} (no ticket on this PH Website train has a WordPress side)`);
    return;
  }
  if (await retryUnservedClick(project, handover, now)) return;
  // Reading the tickets and their commits takes a while. A click made meanwhile
  // has its own Deploy session: this decision is about the earlier one, so it
  // is dropped rather than written over the new session's record.
  const latest = await getProject(project.id).catch(() => project);
  if (clickMillis(latest.deployNotifyRequestedAt) > clickMillis(project.deployNotifyRequestedAt)) {
    console.log(`[deploy-train] ${project.id}: Deploy to Main was clicked again while this was being decided — leaving it to that click's session`);
    return;
  }
  let flagged = 0;
  for (const item of wordpressItems) {
    try {
      appendNote(item, text, { key });
      await patchItem(item.id, { notes: item.notes, blocked: wordpressBlock(text, stamp), updatedAt: stamp });
      flagged++;
      console.log(`[deploy-train] ${item.id}: WordPress side not applied — flagged waiting-on-input, train not handed over (${handover.kind})`);
    } catch (err) {
      console.log(`[deploy-train] ${item.id}: couldn't flag the WordPress side (${scrubSecrets(err.message)}) — the train is still not handed over`);
    }
  }
  const errorMessage = `Not merged: ${handover.reason}. ${flagged} PH Website ticket${flagged === 1 ? "" : "s"} with a WordPress side ${flagged === 1 ? "is" : "are"} flagged and stay${flagged === 1 ? "s" : ""} Approved for Deployment. Click Deploy to Main again to apply the WordPress side and merge.`;
  console.log(`[deploy-train] ${project.id}: NOT handing the PH Website train over — ${handover.reason}`);
  // The click's own time, never the clock: a later click stays open.
  const handledAt = new Date(clickMillis(project.deployNotifyRequestedAt)).toISOString();
  // Nothing was found wrong with the train: clicking again is what clears it.
  const fields = { trainReady: false, deployRequestHandledAt: handledAt, trainNote: errorMessage, deployRefused: refusedAs(items, errorMessage, "Click Deploy to Main again.", { retry: true }), updatedAt: stamp };
  const mask = Object.keys(fields);
  // Stop the Deploy to Main spinner with the reason, keeping firedAt and
  // sessionUrl; a click that never fired a session has no record to update.
  // What a later report from that session replaces (lateDeployReport).
  fields.deploySilence = { clickAt: new Date(clickMillis(project.deployNotifyRequestedAt)), at: new Date(now), message: errorMessage };
  mask.push("deploySilence");
  if (handover.kind !== "no-fire") {
    fields.deployRoutine = { status: "error", errorMessage, finishedAt: new Date(now) };
    mask.push("deployRoutine.status", "deployRoutine.errorMessage", "deployRoutine.finishedAt");
  }
  await patchProject(project.id, fields, { mask });
  await replaceWaitingNote(project, errorMessage); // the other members of a release group
}

// processDeployTrain's WordPress gate (JGOn4JkrP6FRwx8L93Q5): a PH Website
// train merges only when every ticket with a WordPress side has a
// wordpressStep record for this click saying applied with its live checks
// passed, or not needed with a reason (train-lock.js, wordpressStepGate).
// Returns true when the merge may go ahead; otherwise flags the tickets,
// records the refusal on the project and returns false. A passing gate
// clears the flags it set earlier.
//
// 23 Dec 2026: a run the pipeline had resumed by itself was refused here
// because the records belonged to an earlier click, while the latest click's
// own session was still applying the site. That refusal needs nobody: the
// session's report hands the release over (trainHandover). So the tickets are
// not flagged waiting-on-input and the note does not ask for another click.
async function wordpressGateAllowsMerge(project, onTrain, changedPathsOf = ticketChangedPaths, now = Date.now()) {
  const blocking = wordpressStepGate(project, onTrain, changedPathsOf);
  const stamp = new Date().toISOString();
  if (!blocking.length) {
    for (const item of onTrain) {
      if (item.blocked && item.blocked.kind === WORDPRESS_BLOCK_KIND) {
        await patchItem(item.id, { blocked: null, updatedAt: stamp });
      }
    }
    return true;
  }
  // Read again: the click may have come after this run read the project.
  const latest = await getProject(project.id).catch(() => null);
  if (deployClickWillHandOver(latest, now)) {
    console.log(`[deploy-train] ${project.id}: ${blocking.length} ticket(s) have no applied WordPress step for this click yet and the latest click's Deploy session is on it — not merging, waiting for its report`);
    await patchTrainProjects(project, {
      trainReady: false, trainStatus: "idle",
      trainNote: WAITING_FOR_SESSION_NOTE,
      updatedAt: stamp,
    });
    // Already reported while this run held the train: its hand-over found the
    // train in flight, so the next sweep makes it. Ask for that run now.
    if (latest.deployRoutine && latest.deployRoutine.status === "done") followUpReasons.push(`${project.id}: the latest click's Deploy session has reported`);
    return false;
  }
  const key = `wordpress-gate:${String(project.deployNotifyRequestedAt || "")}`;
  for (const b of blocking) {
    const item = onTrain.find((i) => i.id === b.id);
    const note = wordpressGateNoteText(b.problem);
    try {
      appendNote(item, note, { key });
      await patchItem(item.id, { notes: item.notes, blocked: wordpressBlock(note, stamp), updatedAt: stamp });
    } catch (err) {
      console.log(`[deploy-train] ${b.id}: couldn't flag the WordPress gate (${scrubSecrets(err.message)}) — the train is still not merged`);
    }
  }
  console.log(`[deploy-train] ${project.id}: ${blocking.length} ticket(s) have no applied WordPress step for this click — refusing to merge the PH Website train`);
  // No record for this click only means another Deploy session has to run. A step
  // that failed or could not run fails the same way until its cause is put right.
  const stuck = blocking.filter((b) => ["failed", "unavailable"].includes((onTrain.find((i) => i.id === b.id).wordpressStep || {}).status) && !/earlier Deploy to Main click/.test(b.problem));
  const first = onTrain.find((i) => i.id === (stuck[0] || blocking[0]).id);
  await patchTrainProjects(project, {
    trainReady: false, trainStatus: "idle",
    trainNote: `Not merged: the WordPress side is not recorded as applied with its live checks passed for ${blocking.map((b) => `"${b.title.replace(/\s+/g, " ").trim().slice(0, 80) || b.id}" (${b.problem})`).join("; ")}. ` +
      "A PH Website ticket goes live only after its WordPress step. Click Deploy to Main again once a Deploy session can reach the personalisationhub.com WordPress MCP.",
    deployRefused: refusedAs(onTrain.map((i) => (blocking.some((b) => b.id === i.id) ? { ...i, blocked: { reason: "waiting-on-input" } } : i)), `${first.title || first.id}: ${(stuck[0] || blocking[0]).problem}`,
      stuck.length ? `Put that right, then clear the flag on ${first.title || first.id}. Deploy to Main then returns.` : "Click Deploy to Main again.", { retry: !stuck.length }),
    updatedAt: stamp,
  });
  return false;
}

// Every path a ticket's own commit(s) on its train change, or null when git
// cannot say (the caller then treats the ticket as having a WordPress side).
function ticketChangedPaths(item, project) {
  const shas = [...new Set([...(Array.isArray(item.deployCommits) ? item.deployCommits : []), item.deployCommit]
    .map((c) => (c && typeof c === "object" ? c.sha || c.commit : c))
    .filter((c) => typeof c === "string" && /^[0-9a-f]{7,40}$/i.test(c)))];
  if (!shas.length) return null;
  try {
    if (project && project.deployBranch) run("git", ["fetch", "origin", project.deployBranch, "--quiet"]);
    const paths = new Set();
    for (const sha of shas) {
      for (const line of run("git", ["show", "--name-only", "--format=", sha]).split("\n")) if (line.trim()) paths.add(line.trim());
    }
    return [...paths];
  } catch {
    return null;
  }
}

// "<train tip>:<main tip>" as origin has them now — what a merge conflict
// was found against. Empty when either can't be read.
function trainConflictKey(deployBranch) {
  try {
    run("git", ["fetch", "origin", "main", deployBranch, "--quiet"]);
    return `${run("git", ["rev-parse", `origin/${deployBranch}`])}:${run("git", ["rev-parse", "origin/main"])}`;
  } catch { return ""; }
}

// ── A train parked on a merge conflict retries once something changed ─────
// (20 Oct 2026.) Deploy to Main stopped on a conflict, the board went back
// to an ordinary "Deploy to Main" button, and each further click hit the
// same conflict — the tickets never moved. The approval was already given;
// what was missing was a merge that works. So once the branch or main has
// moved since the conflict was found (someone merged main in by hand, a fix
// landed, or this pipeline learned to combine the file), the approved
// deploy is retried with no click — processDeployTrain re-verifies
// everything first, exactly as for a click, and parks it again (with the
// new tips) if it still conflicts. Nothing changed, nothing is retried.
async function resumeConflictedTrain(project) {
  const deployBranch = project.deployBranch;
  if (deployBranch && ownershipSteps.parkedBySync(project)) { await ownershipSteps.retryParked(project); return; }
  if (!deployBranch || !project.trainLocked) return;
  const key = trainConflictKey(deployBranch);
  if (!key || key === project.trainConflictAt) return;
  console.log(`[resume-train] ${project.id}: ${deployBranch} or main moved since the merge conflict — retrying the approved deploy`);
  await patchTrainProjects(project, {
    trainReady: true,
    trainStatus: "deploying",
    trainConflictAt: key,
    trainNote: `${deployBranch} or main has changed since Deploy to Main stopped on a merge conflict — trying the approved deploy again. No need to click.`,
    updatedAt: new Date().toISOString(),
  });
}

// ── A train parked on red CI resumes by itself once it's green (5 Oct 2026) ─
// A train stopped for red CI used to stay stopped until someone clicked
// Deploy to Main a second time, even after the cause was gone: a test fixed
// on the train (PR #323, 5 Oct), or a check GitHub cancelled and a re-run
// passed (PR #327, the same day). The person already approved this train;
// the PR going green is the only thing that was missing. So each run
// re-arms trainReady for such a project, and processDeployTrain re-verifies
// everything (nothing left in testing, every commit still on the branch)
// before it merges — exactly as for a click.
async function resumeRedTrains() {
  const parked = await runQuery({
    from: [{ collectionId: "projects" }],
    where: { fieldFilter: { field: { fieldPath: "trainStatus" }, op: "EQUAL", value: { stringValue: "conflict" } } },
  });
  const resumed = new Set();
  for (const parkedProject of parked) {
    if (parkedProject.trainReady === true) continue;
    // Read through the release group (its branch, its members), once per train.
    const project = await withGroup(parkedProject);
    const trainKey = releaseGroups.trainKeyOf(project);
    if (resumed.has(trainKey)) continue;
    resumed.add(trainKey);
    const prNumber = Number(project.trainCiRedPr) || null;
    if (!prNumber) { await resumeConflictedTrain(project); continue; }
    let pr;
    try { pr = viewTrainPr(prNumber); }
    catch (err) { console.log(`[resume-train] ${project.id}: couldn't read PR #${prNumber} (${scrubSecrets(err.message)}) — trying again next run`); continue; }
    if (pr.state === "CLOSED") {
      await patchTrainProjects(project, { trainCiRedPr: null, trainCiRedSha: null, updatedAt: new Date().toISOString() });
      continue;
    }
    const checks = pr.state === "MERGED" ? "success" : trainChecksState(pr.statusCheckRollup);
    if (checks === "failure") continue; // still red on the same evidence
    console.log(`[resume-train] ${project.id}: PR #${prNumber} is no longer red (${checks}) — resuming the approved deploy`);
    await patchTrainProjects(project, {
      trainReady: true,
      trainStatus: "deploying",
      trainCiRedPr: null,
      trainCiRedSha: null,
      trainNote: `PR #${prNumber} is no longer red — resuming the deploy that was already approved. It merges by itself once every required check passes.`,
      updatedAt: new Date().toISOString(),
    });
  }
}

// Writes only the named notifyRoutine sub-fields (mask paths), so a record the
// Cloud Function rewrites meanwhile is not clobbered. A path in `remove` that
// has no value in the body is deleted by Firestore.
async function patchNotifyRoutine(projectId, fields, remove = []) {
  const paths = [...Object.keys(fields), ...remove].map((k) => `updateMask.fieldPaths=${encodeURIComponent(`notifyRoutine.${k}`)}`).join("&");
  const res = await fetch(`${FIRESTORE_BASE}/projects/${projectId}?${paths}`, {
    method: "PATCH",
    headers: await firestoreHeaders(),
    body: JSON.stringify({ fields: { notifyRoutine: { mapValue: { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tv(v)])) } } } }),
  });
  if (!res.ok) throw new Error(`PATCH projects/${projectId} notifyRoutine failed: ${res.status} ${await res.text()}`);
}

// Nothing used to close a per-item notifyRoutine: the board inferred "done"
// from clocks, so every reader (agents over MCP, board-tickets --inspect) saw
// a build in progress hours after it ended (19 Oct 2026). Each sweep closes
// the records whose sent cards have all settled, and gives a record whose
// session never reported back (25 minutes) a note on each such card, once.
async function closeNotifyRoutines(now = Date.now()) {
  const projects = await runQuery({
    from: [{ collectionId: "projects" }],
    where: { fieldFilter: { field: { fieldPath: "notifyRoutine.status" }, op: "EQUAL", value: { stringValue: "in-progress" } } },
  });
  for (const project of projects) {
    try {
      const routine = project.notifyRoutine;
      // Only the tickets the click sent. This runs on every automation run
      // while a build is open, and reading the whole project — hundreds of
      // cards, each with its notes — was most of the run's Firestore reads.
      // A card that couldn't be read leaves the record open until next run;
      // only a card that is really gone (null) counts as settled.
      const sent = [...new Set(Array.isArray(routine && routine.sentItemIds) ? routine.sentItemIds : [])];
      const fetched = await Promise.all(sent.map((id) => getItem(id).catch(() => undefined)));
      if (fetched.some((c) => c === undefined)) continue;
      const cards = fetched.filter(Boolean);
      const { outcome, noteCardIds } = notifyRoutineOutcome(routine, cards, now);
      if (outcome === "open" || outcome === "closed") continue;
      if (outcome === "stalled") {
        await patchNotifyRoutine(project.id, { status: "stalled" });
        for (const id of noteCardIds) {
          const card = cards.find((c) => c.id === id);
          if (!card) continue;
          const notes = await appendNote(card, stalledNoteText(card, routine), { key: silentBuildNoteKey(card) });
          await patchItem(id, { notes });
        }
      }
      await patchNotifyRoutine(project.id, {
        status: "done", closedAt: new Date(now),
        ...(outcome === "stalled" ? { stalledItemIds: noteCardIds } : {}),
      }, ["finishedAt"]);
      console.log(`[notify-routine] ${project.id}: ${outcome === "stalled" ? `stalled (${noteCardIds.length} card(s) noted), closed` : "done, closed"}`);
    } catch (err) {
      console.error(`[notify-routine] ${project.id} failed: ${err.message}`);
    }
  }
}

async function landPatch(item) {
  try {
    await processApplyPatch(item);
  } catch (err) {
    console.error(`[apply-patch] ${item.id} failed: ${err.stack || err.message}`);
    // The log alone was the bug: a failure here left the item patchReady
    // and greyed out on the board with no explanation anywhere a person
    // looks. Put the reason on the card, and stop retrying eventually.
    try {
      await recordAttemptFailure(item, err);
    } catch (noteErr) {
      console.error(`[apply-patch] ${item.id}: couldn't record the failure on the item either: ${noteErr.message}`);
    }
  }
  try { await spendFactList(item); } catch (err) { console.error(`[fact-check] ${item.id}: couldn't clear the list of the patch just dealt with: ${err.message}`); }
  if (triage.relandOf(item)) await settleReland(item);
}

async function main() {
  await reconcileDeployStatuses();
  await resumeRedTrains();
  await reconcileMergedTrains();
  await reconcileLockedTrains();
  await reconcileDeployRequests();
  await sweepDeployRefusals();
  const humanMerged = await reconcileHumanMergedPrs();

  const patchReadyItems = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "patchReady" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  const mergeReadyQueried = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "mergeReady" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  // Items reconcileHumanMergedPrs just flagged may not be visible to the
  // query above yet (Firestore read-after-write across REST calls is not
  // guaranteed) — merge the two lists by id so they are processed now.
  const seen = new Set(mergeReadyQueried.map((i) => i.id));
  const mergeReadyItems = mergeReadyQueried.concat(humanMerged.filter((i) => !seen.has(i.id)));
  const revertReadyItems = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "revertReady" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  // Written by app.js's failTesting(): a rejected ticket has to come off the
  // integration branch, or it would ship in the next train regardless of the
  // card sitting back in Backlog (see processRevertFromTrain).
  const trainRevertItems = await runQuery({
    from: [{ collectionId: "backlogItems" }],
    where: { fieldFilter: { field: { fieldPath: "revertRequested" }, op: "EQUAL", value: { booleanValue: true } } },
  });
  // The single Deploy CTA: the Routine sets trainReady on the PROJECT, not
  // on each item — one branch, one PR, one merge (see processDeployTrain).
  const trainReadyProjects = await runQuery({
    from: [{ collectionId: "projects" }],
    where: { fieldFilter: { field: { fieldPath: "trainReady" }, op: "EQUAL", value: { booleanValue: true } } },
  });

  console.log(`Found ${patchReadyItems.length} patch-ready item(s), ${trainRevertItems.length} train-revert item(s), ${trainReadyProjects.length} ready train(s), ${mergeReadyItems.length} legacy merge-ready item(s), and ${revertReadyItems.length} revert-ready item(s)`);

  for (const item of patchReadyItems) await landPatch(item);
  await flushFactChecks();
  // Whatever just landed in Ready for Testing gets presented to a person —
  // one fire per project for this run (see noteReadyForTesting).
  // Tickets waiting on what just landed start now (see "Parallel builds").
  try {
    await releaseDependents(readyForTestingLanded);
  } catch (err) {
    console.error(`[parallel] releasing dependants failed: ${err.message}`);
  }
  try {
    await sweepDependencyWaits();
  } catch (err) {
    console.error(`[dependency] sweep failed: ${err.message}`);
  }
  try {
    await sweepBuildQueue();
  } catch (err) {
    console.error(`[build-queue] sweep failed: ${err.message}`);
  }
  try {
    await sweepStuckTrains();
  } catch (err) {
    console.error(`[train-stuck] sweep failed: ${err.message}`);
  }
  try {
    await sweepContextBackfill();
  } catch (err) {
    console.error(`[context-backfill] sweep failed: ${err.message}`);
  }
  try {
    await sweepUsageLimits();
  } catch (err) {
    console.error(`[usage-limit] sweep failed: ${err.message}`);
  }
  try {
    await sweepOldFlags();
  } catch (err) {
    console.error(`[old-flag] sweep failed: ${err.message}`);
  }
  try {
    await sweepRebuildRequests();
  } catch (err) {
    console.error(`[rebuild] sweep failed: ${err.message}`);
  }
  try {
    await sweepUnbuiltReports();
  } catch (err) {
    console.error(`[unbuilt] sweep failed: ${err.message}`);
  }
  try {
    await sweepAutoAnswers();
  } catch (err) {
    console.error(`[auto-answer] sweep failed: ${err.message}`);
  }
  try {
    await sweepToolsRetries();
  } catch (err) {
    console.error(`[tools] sweep failed: ${err.message}`);
  }
  try {
    const at = Date.now();
    try {
      await sweepRoutineStarts(at);
    } catch (err) {
      console.error(`[routine-starts] sweep failed: ${err.message}`);
    }
    await sweepSilentBuildSessions(at);
    await sweepModelWaits();
  } catch (err) {
    console.error(`[silent-build] sweep failed: ${err.message}`);
  }
  try {
    await sweepDeferredBuilds();
  } catch (err) {
    console.error(`[deferred-build] sweep failed: ${err.message}`);
  }
  // The series first: it moves a resumed run and makes a "Run now" ticket, which the next step starts.
  try {
    await sweepWeeklyVisibility();
  } catch (err) {
    console.error(`[weekly-visibility] sweep failed: ${err.message}`);
  }
  // Before the scheduler, as the weekly check is: it makes and moves the run tickets that step starts.
  try {
    await sweepFlowReviewSeries();
  } catch (err) {
    console.error(`[flow-review] sweep failed: ${err.message}`);
  }
  try {
    await sweepScheduledTasks();
  } catch (err) {
    console.error(`[scheduled-task] sweep failed: ${err.message}`);
  }
  try {
    await sweepWeeklyBlog();
  } catch (err) {
    console.error(`[weekly-blog] sweep failed: ${err.message}`);
  }
  try {
    await sweepScheduledBuilds();
  } catch (err) {
    console.error(`[schedule] sweep failed: ${err.message}`);
  }
  try {
    await sweepModelSuggestions();
  } catch (err) {
    console.error(`[model-suggest] sweep failed: ${err.message}`);
  }
  await flushBuildRequests();
  await requestAutoReviews();
  await requestReadyForTestingNotify();
  try {
    await closeNotifyRoutines();
  } catch (err) {
    console.error(`[notify-routine] sweep failed: ${err.message}`);
  }
  for (const item of mergeReadyItems) {
    try {
      await processMergePr(item);
    } catch (err) {
      console.error(`[merge-pr] ${item.id} failed: ${err.stack || err.message}`);
      // Mirrors the patch-ready loop above: an uncaught exception here
      // (processMergePr's own `gh pr merge` failure already records itself
      // and returns cleanly — this is for anything else, e.g. the `gh pr
      // view` call or a Firestore write throwing) must not leave the card
      // silently stuck at Approved for Deployment either.
      try {
        await recordAttemptFailure(item, err, { attemptsField: "mergeAttempts", readyField: "mergeReady", verb: "merge the PR for" });
      } catch (noteErr) {
        console.error(`[merge-pr] ${item.id}: couldn't record the failure on the item either: ${noteErr.message}`);
      }
    }
  }
  for (const item of revertReadyItems) {
    try {
      await processRevertPr(item);
    } catch (err) {
      console.error(`[revert] ${item.id} failed: ${err.stack || err.message}`);
      try {
        await recordAttemptFailure(item, err, { attemptsField: "revertAttempts", readyField: "revertReady", verb: "revert" });
      } catch (noteErr) {
        console.error(`[revert] ${item.id}: couldn't record the failure on the item either: ${noteErr.message}`);
      }
    }
  }

  for (const item of trainRevertItems) {
    try {
      await handleSendBack(item);
    } catch (err) {
      console.error(`[train-revert] ${item.id} failed: ${err.stack || err.message}`);
      try {
        // clearReadyOnGiveUp: false — clearing revertRequested would leave a
        // rejected ticket's commits live on the train with the board no
        // longer showing it, and the next Deploy would ship exactly the
        // change someone rejected. Better to retry quietly forever than to
        // silently accept that.
        await recordAttemptFailure(item, err, {
          attemptsField: "trainRevertAttempts", readyField: "revertRequested",
          verb: "take off the integration branch", clearReadyOnGiveUp: false,
        });
      } catch (noteErr) {
        console.error(`[train-revert] ${item.id}: couldn't record the failure on the item either: ${noteErr.message}`);
      }
    }
  }
  const deployedTrains = new Set();
  for (const readyProject of trainReadyProjects) {
    let project = readyProject;
    try {
      // A release group's members all carry the train's state; one Deploy to
      // Main from any of them deploys the group's train, once per run.
      project = await withGroup(readyProject);
      const trainKey = releaseGroups.trainKeyOf(project);
      if (deployedTrains.has(trainKey)) {
        console.log(`[deploy-train] ${project.id}: shares its train with a project already deployed this run — skipped`);
        continue;
      }
      deployedTrains.add(trainKey);
      await processDeployTrain(project);
    } catch (err) {
      console.error(`[deploy-train] ${project.id} failed: ${err.stack || err.message}`);
      // A project has no notes array to record onto, so the failure goes on
      // the project's own trainNote — which is what the board reads — and
      // trainReady is cleared so a permanent failure can't retry every two
      // minutes with nothing visible anywhere.
      try {
        await patchTrainProjects(project, {
          trainReady: false,
          trainStatus: "conflict",
          trainNote: `The deploy run failed and nothing was merged: ${scrubSecrets(err.message || String(err))}`,
          updatedAt: new Date().toISOString(),
        });
      } catch (noteErr) {
        console.error(`[deploy-train] ${project.id}: couldn't record the failure on the project either: ${noteErr.message}`);
      }
    }
  }

  // Per-item failures above are already caught and recorded on their own
  // cards, so reaching here means this run itself completed rather than
  // dying outright (a Firestore auth failure, a bad query, etc.) — that
  // distinction is exactly what the health strip's "automation" segment is
  // for. See the top-level catch below for the "run itself died" case.
  await sweepShippedPatchFiles();
  // One fetch per (workflow, commit) per sweep, shared by both steps.
  const runsFor = memoByKey(fetchWorkflowRunsOnSha);
  try {
    await recordCardTrainTests(runsFor);
  } catch (err) {
    console.log(`[card-tests] failed: ${err.message}`);
  }
  try {
    await sweepAutoApprovals();
  } catch (err) {
    console.log(`[auto-approve] failed: ${err.message}`);
  }
  try {
    await processKanbanE2eHeal();
  } catch (err) {
    console.log(`[kanban-e2e] failed: ${err.message}`);
  }
  let ejectedIds = [];
  try {
    ejectedIds = await ejectRedCulprits(runsFor);
  } catch (err) {
    console.log(`[train-eject] failed: ${err.message}`);
  }
  // Hand what was just sent back to the advisor in this run. The revert used
  // to wait for the next run, and the next run waited on GitHub's schedule:
  // 7dVoY12l was sent back at 00:40 on 26 Oct 2026 and nothing touched it
  // until a person started a run.
  for (const id of ejectedIds) {
    const item = await getItem(id).catch(() => null);
    if (!item || !item.revertRequested) continue;
    try {
      await handleSendBack(item);
    } catch (err) {
      console.error(`[train-revert] ${id} failed: ${err.stack || err.message}`);
      followUpReasons.push(`${id}: revert after send-back failed — retrying`);
    }
  }
  // A revert that conflicted returns on the train branch; the sweeps below read main.
  if (ejectedIds.length) { try { run("git", ["checkout", "main", "--quiet"]); } catch { /* already there */ } }
  try {
    await sweepHeldLandings();
  } catch (err) {
    console.error(`[triage] sweep failed: ${err.message}`);
  }
  // Rebuilds, reviews and hand-offs from this run's send-backs — the earlier
  // flush ran before them.
  await flushBuildRequests();
  await flushTriageRequests();
  await requestAutoReviews();
  await requestReadyForTestingNotify();
  try {
    await reportTrainTestResults();
  } catch (err) {
    // Reporting only — never fail the run over it.
    console.log(`[train-tests] failed: ${err.message}`);
  }
  try {
    await refreshPreviewBuildStates();
  } catch (err) {
    // Reporting only — never fail the run over it.
    console.log(`[preview-build] failed: ${err.message}`);
  }
  // After the sweeps that write trainTest and previewState, before the follow-up dispatch.
  try {
    await processReadyForTestingHandOffs();
  } catch (err) {
    console.log(`[ready-for-testing] hand-off sweep failed: ${err.message}`);
  }
  // Reporting and housekeeping; neither holds a train or fails the run.
  await sweepFlakyTests();
  await sweepBaseRefs();
  // A train left waiting on CI starts the next run itself (see followUpDue).
  dispatchFollowUpRun();

  await syncDocsWhenMainMoves();
  await ownershipSteps.publishWhenMainMoves();

  await recordPipelineHealth("success");

  await weeklyStatsCheck();
}

// Guarded so this file can be `require()`d (e.g. from a test that only
// wants tryAutoResolveFaqIndexConflict or archiveAndResetOrphanedBranch
// against a disposable local repo) without immediately running the real
// thing against live Firestore and origin — `node
// scripts/run-backlog-automation.js`, the only way the workflow ever
// invokes this, still runs it exactly as before.
if (require.main === module) {
  main().catch(async (err) => {
    console.error(err.stack || err.message);
    await recordPipelineHealth("failure");
    process.exit(1);
  });
}

// Exported for backlog-tracker/test/faq-index.test.js and
// test/train-lock-branch-archive.test.js, which drive these against a
// disposable local git repo rather than requiring this whole automation
// run (main(), above, has real Firestore/GitHub side effects the moment
// this module loads if not guarded — see the require.main check).
module.exports = {
  toolsRetryPlan, autoReviewFields, autoReviewPending, autoReviewRequestFields, sweepModelSuggestions,
  sweepStuckTrains,
  // test/context-backfill-dispatch.test.js — the search index is re-built after a pipeline deploy
  contextBackfillPlan, sweepContextBackfill, CONTEXT_BACKFILL_WORKFLOW,
  // test/stats-check-sweep.test.js — the statistics page's weekly source check
  weeklyStatsCheck,
  // test/self-heal.test.js — rebuild, wait for the release, or ask a person
  dependencyIdsOf, dependencyMigration, dependencyNote, DEPENDENCY_REASON, sweepDependencyWaits, releaseDependents, sweepBuildQueue, stillQueuedNote, getDependency,
  // test/contract-review.test.js — contract-change review flags
  contractChangeOf, flagContractDependents,
  patchFilesFromCommit,
  // test/rework-log.test.mjs, test/rework-landing.test.js — what was done about a send-back
  reworkAction, isSamePatchAsReverted, processApplyPatch,
  // test/triage-flow.test.js — the advisor takes every send-back first
  handleSendBack, landPatch, sweepHeldLandings,
  // test/fact-check-flow.test.js — statements checked before testing; one refused ticket never holds the release
  readSource, flushFactChecks, sweepDeployRefusals, fixesRelease, waitsForTrain, rebuildSentBack, sweepDeferredBuilds, adoptDriftTickets, noTicketRefused, builtOnRefused,
  flushTriageRequests, requestAutoReviews,
  patchRefProblem,
  mergePackageJsonPatch, isTestOnlyChange, autoApprovePlan, autoConfirmNoChangePlan, sweepAutoApprovals,
  autoAnswerPlan, sweepAutoAnswers, sweepToolsRetries, sweepUnbuiltReports, MAX_AUTO_ANSWERS, selfHealPlan, escalationBlock, ceilingBlock,
  // test/usage-limits.test.js
  sweepUsageLimits, sweepRoutineStarts, sweepRebuildRequests, sweepOldFlags, oldFlagPlan, alreadyAskedAgain, MAX_AUTO_REBUILDS, latePatchFromDuplicateSession, deferredBuildOutcome, provenGreenMain,
  resolveRevertDocConflict, tryAutoResolveRevertConflict, processRevertFromTrain, staleRevertRequest, sameProjectIds, blockerLabels,
  // test/release-groups.test.js — projects in one deployable share one train
  // test/wordpress-handover.test.js — PH Website hand-over waits on the WordPress step
  reconcileDeployRequests, refuseWordPressHandover, handTrainOver, wordpressGateAllowsMerge, ticketChangedPaths, WORDPRESS_BLOCK_KIND,
  withGroup, itemsForTrain, patchTrainProjects, processDeployTrain, finishTrain, reconcileMergedTrains, retestPlan, retestUnrunWorkflows, flushBuildRequests, gateRunFor,
  closeNotifyRoutines,
  // test/train-rejudge.test.js — a ticket left with no verdict by a revert is re-tested
  scanRedTrain, rejudgeReverts, rejudgeKey, rejudgeShaOf, rejudgeRef, rejudgeCards, buildRejudgeCommit, pruneRejudgeRefs, evidenceRunsFor, laterPassFor,
  // test/notes-append.test.js — notes are only ever appended, atomically
  rerunNote, notesCommitWrite, notesCommitWrites, appendNote, patchItem, keyedNoteIndex, keyedNote, noteKeys, silentBuildNoteKey, revertNoteKey, redSpellEndNote,
  // test/train-lock-branch-archive.test.js — the sweep adopts hand-pushed trailer commits
  trainSweepPlan, trainCommitsAheadOfMain, reconcileLockedTrains,
  conflictedPaths, tryAutoResolveFaqIndexConflict, archiveAndResetOrphanedBranch, dateStamp, nearestPageFor, isBundlerTemplate,
  // test/train-carried.test.js — a card whose content a sibling's commit
  // delivered follows that train instead of being marked live on approval
  onTrainItems, trainOwnedPrNumbers, backlogItemIdFromMessage, carryingCommitOnTrain, noDiffPatchFields, carriedCardsOn, isPipelinePreviewUrl,
  // test/generated-builds.test.js
  isGeneratedOutput, rebuildWorkflowsFor, tryAutoResolveGeneratedOutputConflict, deployWorkflowsFor,
  tryAutoResolvePackageJsonConflict, tryAutoResolveTrainMergeConflict, mergeCommandChains, resumeConflictedTrain, trainConflictKey,
  // test/patch-paths.test.js
  normalisePatchPaths, projectFolderOf, patchFilesLookFolderRelative, pendingRepoFolderOf, placePatchInNewFolder,
  // test/patch-offload.test.js — patchFiles read from the card or its sub-document
  patchFilesFor, dropPatchFiles, patchPartPath,
  // test/preview-url-pin.test.js
  guessPreviewUrl, isAutoGeneratedPreviewUrl, repointPreviewUrlRef,
  // …and a card's own test page (previewPath) survives every landing
  githackPagePath, normalisePreviewPath, explicitPreviewPath, previewForLanding,
  // test/ready-for-testing-trigger.test.js
  readyForTestingNotifyFields, batchStillBuilding, handOffWaitingOn, revertCommitFor, parsesAs, mergeBrokeSyntax, rerunPending, nextHandOff, attributedShasFor, tv,
  // test/train-sync.test.js — the train is brought up to date with main
  // before a ticket lands, and the patch's edits are carried across
  syncTrainWithMain, rebasePatchFilesOnto, unionMergeConflicts, unionInsertedLines, unionInsertedListNames, unionMergeNote, UNION_MARKER_SIZE,
  // test/docs-sync.test.js, test/docs-sync-all.test.js
  syncDocsAfterMerge, gitDocsIo, syncDocsWhenMainMoves,
  // test/ownership-automation.test.js — the backstop, the record and the other trains
  ownershipSteps,
  // test/train-checks.test.js — a train merges only once e2e-quick passed
  trainChecksState, rollupState, REQUIRED_TRAIN_CHECKS, approveHeldRuns, withoutGateTestedChecks, workflowDisplayName,
  // test/train-resume.test.js — GitHub-side cancellations re-run; red trains resume when green
  isInfraCheck, rerunInfraChecks, resumeRedTrains, TRAIN_CI_INFRA_RERUNS,
  // test/train-tests.test.js — console tests run on each train push
  TRAIN_TEST_WORKFLOWS, trainTestFailureTargets, touchesConsoleTests,
  // test/train-rerun.test.js — a failed train test is re-run once before anyone acts on it
  trainRunVerdict, culpritAction, rerunTrainRun, trainRunsRerunThisSweep, rerunsSpent, trainFailureNotes, flakyPassKey, flakyNote, ejectRedCulprits,
  // test/train-base-check.test.js — a ticket is never sent back for a failure main already has
  baseCheckingNote, heldForMainNote, baseCheckAction, failureSummaryFromLog, isMainMergeCommit, BASE_CHECK_GIVE_UP_MS, baseCheckRef, heldForMain,
  // …and train-base/* branches are deleted once they are done with
  baseRefsToPrune, pruneBaseRefs, BASE_REF_MAX_AGE_MS, BASE_REF_SETTLE_MS, dispatchOnSha,
  // test/flaky-ledger.test.js — flakes are counted on the board and ticketed at three in seven days
  updateFlakyLedger, FLAKY_LEDGER_PROJECT_ID, FLAKY_ARTIFACT_WORKFLOWS,
  // ...and an approved deploy held red by main resumes once main is fixed
  heldDeployMainPlan, heldDeployMainRedNote, decidedMainRun,
  reportTrainTestResults, trainRunOwner, alreadyRerun, rerunRunKey, fdoc,
  processKanbanE2eHeal, healBranch, healVerdict,
  trainTestsFor, testedHeadOf, nextTrainTestsRed, trainTestGate, newestRealRun, decidingRun, withEarlierAttempts, readHeadRun, retestRecord, RETEST_MAX, pickRedCulprit,
  // test/train-eject-after-revert.test.js — a ticket is judged on a run that did not contain a reverted ticket
  afterRevertDispatches, cardEvidenceRun, evidenceCandidates, onlyStaleEvidence, borrowableShas,
  // test/card-test-status.test.js — each train card's own test result
  TRAIN_TEST_START_GRACE_MS, worstTrainTestState, trainTestRunState, landingTrainTest, nextCardTrainTest, memoByKey, recordCardTrainTests,
  // test/parallel-builds.test.js — patches built in parallel
  patchBaseFor, dependenciesLanded, buildRequestFields, migrationNumberClashes,
  // test/rebuild-requests.test.js — a requested rebuild either starts or the card says it didn't
  rebuildRequestOutcome, rebuildNeverStartedNote, fireRetryDue, REBUILD_NEVER_STARTED_MS, REBUILD_START_RETRIES,
  sweepScheduledBuilds, sweepWeeklyVisibility, sweepWeeklyBlog,
  silentBuildSessionAction, BUILD_SESSION_SILENT_MS, BUILD_SESSION_RETRIES, sweepSilentBuildSessions, sweepModelWaits, processApplyPatch,
  // test/scheduled-tasks.test.js — recurring tasks made over MCP
  sweepScheduledTasks, sweepFlowReviewSeries,
  // test/train-follow-up.test.js — a train waiting on CI starts its own next run
  followUpDue, FOLLOW_UP_MAX_WAIT_MS, dispatchFollowUpRun, followUpReasons,
  // test/preview-build-state.test.js — "Rebuilding test link…" until the bundle includes the ticket
  TRAIN_MERGE_DISPATCHES, NOT_DISPATCHED_AFTER_TRAIN, HOSTED_DEPLOYS, trainMergeNeeds,
  GENERATED_BUILDS, PREVIEW_REBUILD_STALE_MS, previewLinkFields, refreshPreviewBuildStates, rebuildNote, repointTrainPreviewUrls,
  // test/deploy-heal.test.js — a transient deploy failure heals itself
  healFailedDeploy, legacyDeployHealable,
  // test/deploy-tracking.test.js
  planDeployRuns, rollUpDeployRuns, resolveDeployRun, consoleDeployNeeded, prototypeSourceStamp, prototypeBuildCurrent, deployFailureNote, findDispatchedDeployRun,
  HEALABLE_DEPLOYS, DEPLOY_FAILURE_RECHECK_MS, fetchWithRetry, netRetryable,
};
