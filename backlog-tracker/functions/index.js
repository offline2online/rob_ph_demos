// backlog-tracker Cloud Functions — its own Firebase project and its own
// "default" functions codebase (see ../firebase.json), entirely separate
// from menu-board-demo/functions. Deploying this never touches, and can
// never be touched by, anything in the menu-board-demo Firebase project.
//
// This is the piece the Claude Artifact board can't do on its own: an
// Artifact page has no server of its own, so getting Claude's attention
// needs a person to click "Notify Claude" and then tell Claude in chat.
// A real backend can skip the person — clicking the board's own Notify
// Claude button (per-project) fires this automatically.

const { onDocumentUpdated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { applyIntake, isIntakeFlag, INTAKE_SETTER } = require("./intake");
const { isTrainRelevantItem, trainLockShouldClear, trainHandover, consumedClickStamp, deployClickFailed, isWaitingForSessionNote, SESSION_FAILED_NOTE, deployFireWillRetry, lateDeployReport } = require("./train-lock");
const { withReleaseGroup, trainProjectIdsOf } = require("./release-groups");
const { shouldStampReportedAt, inFlightItemIds, heartbeatMs, reportTimeMs } = require("./notify-routine");
const { zeroResultQueries, promotedFields } = require("./release-audit");
const releaseHelp = require("./release-help");
const { createHelpApi } = require("./help-search");
// Release go-live and Complete project, and the block on internal content (EW55WT89EMmXn8Bzf0Az).
const goLive = require("./go-live");
const sourceGuard = require("./source-guard");
const { offloadPatchFiles, hasPatchFiles } = require("./patch-offload");
const ticketContext = require("./ticket-context");
const triage = require("./triage");
const factCheck = require("./fact-check");
const { advancePackageQueue } = require("./package-queue");
const { modelRequirementBlock, reviewModelTag, requiresAdvancedModel, normaliseModelRequirement } = require("./model-requirement");
// Advisor pre-flight (n32FIBVwZb5OyPXxHDdp): the model each build fires on is
// picked here, before the session starts, and recorded on the card.
const buildPreflight = require("./build-preflight");
const usageLimits = require("./usage-limits");
const routineStarts = require("./routine-starts");
const { safeFireText } = routineStarts;
const scheduleTime = require("./schedule-time");
const weeklyVisibility = require("./weekly-visibility");
const weeklyBlog = require("./weekly-blog");
const modelSuggest = require("./model-suggest");
const skillBindings = require("./skill-bindings");
// Contract-change review flags (ZmEWDC40NYOiojehfPjk): a flagged ticket's
// build fire carries what its upstream changed.
const { contractReviewBlock } = require("./contract-review");
const buildOrder = require("./build-order");
const ownership = require("./ownership");
const ownerFiring = require("./owner-firing");
const cardState = require("./card-state");
const flowMetrics = require("./flow-metrics");
const stepResults = require("./step-results");
const approvalRouting = require("./approval-routing");

initializeApp();

// Stored as a Firebase secret, never committed — set it with:
//   firebase functions:secrets:set NOTIFY_WEBHOOK_URL
// A Slack "Incoming Webhook" URL is the simplest target; point it wherever
// you like (see README.md "Wiring up NOTIFY_WEBHOOK_URL"). Used below,
// once per Notify Claude click — not per backlog item. An earlier version
// of this function also posted here automatically on every single new
// backlogItems doc, which was noisy (one Slack message per item typed or
// dictated, long before a project was actually "ready" for anyone to look
// at) — removed in favor of the single per-click post below, alongside the
// Routine fire that click already triggers.
const NOTIFY_WEBHOOK_URL = defineSecret("NOTIFY_WEBHOOK_URL");

// The board's "Notify Claude" button (per-project ⋮ menu) writes
// projects/{id}.notifyRequestedAt, and this fires once on that write —
// posting one Slack message (naming the project and exactly how many
// Backlog items will be actioned) and firing a Claude Code Routine's
// API-trigger "fire" endpoint directly, which starts a fresh Claude Code
// session immediately, no human relay required. The Routine (see
// Anthropic's claude.ai/code/routines) owns its own prompt — this
// function's job is only to hand it which project and what's currently in
// that project's Backlog column, as the fire request's `text`. The Slack
// post and the Routine fire are independent: either one no-ops on its own
// if its secret(s) aren't set, without blocking the other.
//
// CLAUDE_ROUTINE_FIRE_URL and CLAUDE_ROUTINE_TOKEN are both per-Routine and
// both secret in effect (the URL embeds the Routine's trigger id; the token
// is the bearer credential that can fire it) — both are Firebase secrets,
// synced from GitHub Actions repo secrets of the same name exactly like
// NOTIFY_WEBHOOK_URL already is. Never commit either value directly.
const CLAUDE_ROUTINE_FIRE_URL = defineSecret("CLAUDE_ROUTINE_FIRE_URL");
const CLAUDE_ROUTINE_TOKEN = defineSecret("CLAUDE_ROUTINE_TOKEN");

// Per-member routine binding (VNE6dxMu3h6jO3g6FNNB) — lets an engineer fire
// Notify Claude sessions under their OWN Claude account/usage instead of
// the one shared project-wide token above. Claude's routines API has no
// delegated-OAuth "fire on behalf of" flow — each Routine's fire URL/token
// is per-Routine and hand-generated once at claude.ai/code/routines — so a
// member registers their own once (via the MCP tool set_my_routine_binding,
// set up by following get_routine_setup_instructions — see
// functions/mcp-server.js) and every board click they make from then on
// fires under it instead. `consoleUsers/{email}.routineFireUrl`/
// `routineFireToken` are write-only by design: no read tool or UI ever
// echoes them back (see mcp-server.js's whoami — it reports only whether a
// binding exists, never its value).
//
// Falls back to the shared secret when the triggering member has none set,
// or when the click can't be attributed to anyone (a click made before this
// existed, or a direct Firestore write bypassing the board UI) — so this is
// purely additive, never a new way for a click to silently do nothing.
// Only ever POST the fire text — it carries board credentials — to
// Anthropic's Routine API. Mirrors mcp-server.js's routineFireHostAllowed;
// a binding stored before that check existed is refused here too.
function routineFireHostAllowed(fireUrl) {
  try { const u = new URL(String(fireUrl || "")); return u.protocol === "https:" && u.hostname.toLowerCase() === "api.anthropic.com"; }
  catch { return false; }
}

async function resolveRoutineCredentials(db, triggeredByEmail, sharedFireUrl, sharedToken) {
  if (triggeredByEmail) {
    const email = String(triggeredByEmail).toLowerCase();
    try {
      // routineBindings/{email} is the server-only home for a member's
      // Routine trigger (27 Sep 2026); consoleUsers.routineFire* is where
      // it used to live, readable by every member. A binding still found
      // there is honoured once, moved, and scrubbed from the old place.
      const bindingSnap = await db.collection("routineBindings").doc(email).get();
      const b = bindingSnap.exists ? bindingSnap.data() : null;
      if (b && b.fireUrl && b.token) {
        if (!routineFireHostAllowed(b.fireUrl)) {
          logger.warn("member routine binding refused — fire URL host not allowed; using the shared Routine", { email });
          return { fireUrl: sharedFireUrl, token: sharedToken, via: "shared" };
        }
        return { fireUrl: b.fireUrl, token: b.token, via: "member" };
      }
      const snap = await db.collection("consoleUsers").doc(email).get();
      const d = snap.exists ? snap.data() : null;
      if (d && d.routineFireUrl && d.routineFireToken) {
        try {
          await db.collection("routineBindings").doc(email).set({ email, fireUrl: d.routineFireUrl, token: d.routineFireToken, boundAt: d.routineBoundAt || null, migratedAt: new Date() });
          await db.collection("consoleUsers").doc(email).set({ routineFireUrl: null, routineFireToken: null, routineBoundAt: null }, { merge: true });
          logger.info("member routine binding migrated to routineBindings", { email });
        } catch (err) {
          logger.warn("could not migrate legacy routine binding", { email, error: err instanceof Error ? err.message : String(err) });
        }
        if (!routineFireHostAllowed(d.routineFireUrl)) {
          logger.warn("legacy member routine binding refused — fire URL host not allowed; using the shared Routine", { email });
          return { fireUrl: sharedFireUrl, token: sharedToken, via: "shared" };
        }
        return { fireUrl: d.routineFireUrl, token: d.routineFireToken, via: "member" };
      }
    } catch (err) {
      logger.error("Failed to read member routine binding — falling back to the shared Routine secret", {
        email: triggeredByEmail, error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { fireUrl: sharedFireUrl, token: sharedToken, via: "shared" };
}

// An owner-tagged agent ticket (functions/owner-firing.js) fires through its
// owner's personal binding and nothing else: the same lookup as above with no
// shared fallback, so null means "this owner has no usable binding".
async function ownerRoutineCredentials(db, ownerEmail) {
  if (!ownerEmail) return null;
  const c = await resolveRoutineCredentials(db, ownerEmail, null, null);
  return c.via === "member" && c.fireUrl && c.token ? { fireUrl: c.fireUrl, token: c.token, via: "owner" } : null;
}

// Review Batch and the Ready for Testing presentation (rFNYoDzDdDtQJpupDNpN):
// split a batch into the sessions to fire. Untagged tickets are one session on
// the trigger's own binding, else the shared Routine (as before); each owner's
// agent tickets are one session on that owner's binding and nothing else. An
// owner with no usable binding has their tickets refused, with the build's
// no-binding message (functions/owner-firing.js → planOwnedSessions).
async function ownerSessionGroups(db, items, triggeredByEmail, sharedFireUrl, sharedToken, projectId = null) {
  let plan = ownerFiring.planOwnedSessions(items);
  const credsByOwner = {};
  for (const owner of Object.keys(plan.byOwner)) credsByOwner[owner] = await ownerRoutineCredentials(db, owner);
  plan = ownerFiring.refuseUnboundOwners(plan, (owner) => !!credsByOwner[owner]);
  const groups = [];
  let sharedVia = "shared";
  if (plan.shared.length) {
    const c = await resolveProjectRoutineCredentials(db, projectId, triggeredByEmail, sharedFireUrl, sharedToken);
    sharedVia = c.via;
    groups.push({ owner: null, items: plan.shared, fireUrl: c.fireUrl, token: c.token, via: c.via });
  }
  for (const [owner, list] of Object.entries(plan.byOwner)) {
    groups.push({ owner, items: list, fireUrl: credsByOwner[owner].fireUrl, token: credsByOwner[owner].token, via: "owner" });
  }
  const owned = Object.values(plan.byOwner).reduce((n, l) => n + l.length, 0);
  const refusedNote = plan.refused.map((r) => r.message).filter((m, n, a) => a.indexOf(m) === n).join(" ");
  return { groups, refused: plan.refused, refusedNote, firedVia: ownerFiring.firedViaOf(sharedVia, { shared: plan.shared.length, owned }) };
}

// A refused agent ticket says why on its own comment thread, as a refused
// Ready for Dev does.
async function noteOwnerRefusals(db, refused, what, logContext) {
  for (const r of refused) {
    try {
      await db.collection("backlogItems").doc(r.item.id).set({
        notes: FieldValue.arrayUnion({ author: "backlog-automation", text: `${what}: ${r.message}`, at: new Date() }),
      }, { merge: true });
    } catch (err) {
      logger.error("Couldn't record a refused owner fire on the card", { ...logContext, itemId: r.item.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (refused.length) logger.info("Agent tickets not sent: owner-only firing", { ...logContext, refused: refused.map((r) => ({ itemId: r.item.id, reason: r.reason })) });
}

// The GitHub token onBacklogItemReadyForAutomation (bottom of this file)
// uses to dispatch backlog-automation.yml the moment an item is ready for
// it, instead of that item waiting out the workflow's own schedule. Needs
// only this repo's Actions read/write scope — it can start a workflow and
// nothing else.
//
// Named GH_ and not GITHUB_ because the value reaches Firebase Secret
// Manager from a GitHub Actions repo secret of the same name (see
// ../../.github/workflows/deploy-backlog-tracker.yml), and GitHub refuses
// to create any repo secret whose name starts with GITHUB_ — that prefix is
// reserved for the variables it injects itself.
const GH_DISPATCH_TOKEN = defineSecret("GH_DISPATCH_TOKEN");

// Shared key for the boardApi Firestore proxy (see the bottom of this file).
// Handed to each Routine-fired session inside the fire text, because the
// board's Firestore rules now require sign-in and a Claude session cannot
// sign in with Google — the proxy is how it reads and updates the board.
const BOARD_API_KEY = defineSecret("BOARD_API_KEY");
// The project's public web API key (same value as public/js/firebase-config.js) —
// identifies the project for Identity Toolkit sign-in; not a secret.
const BOARD_WEB_API_KEY = "AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g";
function boardAccessBlock() {
  const key = BOARD_API_KEY.value();
  const project = process.env.GCLOUD_PROJECT || "backlog-tracker-e4ed2";
  if (!key || key === "unset") return "\n\n(BOARD ACCESS: not configured — BOARD_API_KEY is unset — so the board's Firestore rules will deny every call; report this and stop.)";
  return `\n\nBOARD ACCESS: the board's Firestore requires sign-in. Sign in as the board automation user over Google's Identity Toolkit REST API, then call Firestore's normal REST API with the returned ID token (both on *.googleapis.com):\n` +
    `  1. POST https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${BOARD_WEB_API_KEY}\n` +
    `     body: {"email":"board-automation@${project}.firebaseapp.com","password":"${key}","returnSecureToken":true}\n` +
    `     → use the "idToken" field (valid 1 hour; sign in again if you get 401).\n` +
    `  2. Every Firestore call: header  Authorization: Bearer <idToken>\n` +
    `     base: https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents\n` +
    `Fallback if identitytoolkit is unreachable: the boardApi proxy at https://${project}.web.app/boardApi/v1/projects/${project}/databases/(default)/documents (or https://us-central1-${project}.cloudfunctions.net/boardApi/...) with header  X-Board-Key: ${key}  — same paths and JSON, no sign-in.\n` +
    `See backlog-tracker/ROUTINE_INSTRUCTIONS.md → "Board access".`;
}

// Phase-bound skills (l5mjAANU0dfveGhxmDjm) — settings/phaseSkillBindings
// holds { build: string[], deploy: string[] } of skills.slug values (see
// firestore.rules' `match /settings/{docId}`). Deliberately NOT the full
// skill content: a skill can carry up to 20 files at 100,000 characters
// each, and inlining that into every single Notify Claude fire — even for
// a project that never touches what the skill covers — would be the same
// "duplicated 'how' text going stale" problem notifyOnProjectReadyToDeploy's
// own DEPLOY REQUEST text deliberately avoids elsewhere in this file (see
// its own comment on staying "data-only"). This only points at the skills
// by slug; ROUTINE_INSTRUCTIONS.md tells a fired session to fetch each
// one's real content itself, fresh, via its existing board access, the
// moment it actually needs it.
//
// 16 Nov 2026 (CCPnRjXOH4YMsfy3C49r, "Flow 8/9"): the doc also takes
// byProject[projectId] and byArea[category] lists, added to the global one,
// and a ticket that changes rendered UI always gets ph-designer — see
// functions/skill-bindings.js. Each listed slug carries why it is there.
async function loadPhaseSkillBindings(db) {
  const snap = await db.collection("settings").doc("phaseSkillBindings").get().catch(() => null);
  return snap && snap.exists ? (snap.data() || {}) : {};
}
async function phaseSkillsBlock(db, phase, phaseLabel, { projectId = null, projectName = null } = {}) {
  const list = skillBindings.skillsFor(await loadPhaseSkillBindings(db), phase, { projectId, projectName });
  return skillBindings.skillsBlock(list, phaseLabel);
}

// Required tools (CCPnRjXOH4YMsfy3C49r): projects/{id}.requiredConnectors
// names the connectors a build of that project needs (["wordpress-mcp"] for
// PH Website). The fire text makes checking them the session's first step,
// and a session without one flags the card tools-unavailable instead of
// stopping without a patch.
const TOOLS_UNAVAILABLE_REASON = "tools-unavailable";
function normaliseConnectors(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => String(x || "").trim())
    .filter((x) => /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,60}$/.test(x))
    .filter((x, i, a) => a.indexOf(x) === i)
    .slice(0, 10);
}
function requiredToolsBlock(itemId, connectors) {
  const list = normaliseConnectors(connectors);
  if (!list.length) return "";
  return `\n\nREQUIRED TOOLS — first step, before anything else: check you can reach: ${list.join(", ")}. List your tools and wait for MCP servers that are still connecting. If one is not available, do not build: PATCH backlogItems/${itemId} with blocked {reason: "${TOOLS_UNAVAILABLE_REASON}", missing: [the names you could not reach], note: "Not built: this session has no <names>", setBy: "claude", setAt: <now>}, append a note saying what is missing, and set buildSession.status "error". The automation does not retry it on the same Routine; a person adds the connector (or a project Routine that has it) and clears the flag.`;
}

// A project's own Routine (CCPnRjXOH4YMsfy3C49r): projectRoutineBindings/
// {projectId} = {fireUrl, token, boundAt, boundByEmail}, written by an admin
// from the project's Docs page and never readable by anyone (firestore.rules),
// so a project that needs special tools can have a Routine that has them.
// Used for that project's fires when set; an owner-tagged agent ticket still
// fires on its owner's own binding (functions/owner-firing.js).
async function projectRoutineCredentials(db, projectId) {
  if (!projectId) return null;
  try {
    const snap = await db.collection("projectRoutineBindings").doc(String(projectId)).get();
    const b = snap.exists ? snap.data() : null;
    if (!b || !b.fireUrl || !b.token) return null;
    if (!routineFireHostAllowed(b.fireUrl)) {
      logger.warn("project routine binding refused — fire URL host not allowed", { projectId });
      return null;
    }
    return { fireUrl: b.fireUrl, token: b.token, via: "project" };
  } catch (err) {
    logger.error("Failed to read the project's routine binding — using the usual credentials", { projectId, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
async function resolveProjectRoutineCredentials(db, projectId, triggeredByEmail, sharedFireUrl, sharedToken) {
  return (await projectRoutineCredentials(db, projectId)) || resolveRoutineCredentials(db, triggeredByEmail, sharedFireUrl, sharedToken);
}

// The Advanced (Opus) Routine (18 Nov 2026, ticket 6Nia0yWu8yAL3STGh96R):
// modelRoutineBindings/advanced = {fireUrl, token, boundAt, boundByEmail}, a
// second Routine set up at claude.ai/code/routines to run on Claude Opus and
// registered by an admin with the MCP tool set_advanced_routine_binding.
// Server-only: firestore.rules has no rule for the collection, so no browser
// can read or write it, and no tool returns it. A build click sends each
// Advanced ticket that would otherwise fire on the shared Routine to this one
// (advancedRoutineFor), in parallel with the Standard tickets on the shared
// Routine; a project's own Routine, the clicker's own binding and an owner's
// agent ticket keep theirs. Without it, the shared Routine and the
// fire text's delegation block, as before. null when unset or refused.
const ADVANCED_ROUTINE_DOC = "advanced";
async function advancedRoutineCredentials(db) {
  try {
    const snap = await db.collection("modelRoutineBindings").doc(ADVANCED_ROUTINE_DOC).get();
    const b = snap.exists ? snap.data() : null;
    if (!b || !b.fireUrl || !b.token) return null;
    if (!routineFireHostAllowed(b.fireUrl)) {
      logger.warn("Advanced (Opus) Routine binding refused — fire URL host not allowed; using the usual Routine");
      return null;
    }
    return { fireUrl: b.fireUrl, token: b.token, via: "advanced" };
  } catch (err) {
    logger.error("Failed to read the Advanced (Opus) Routine binding — using the usual Routine", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
// Pure: the credentials one build ticket fires with. `usual` is what it would
// fire with today (or null); `advanced` the Advanced Routine (or null).
function advancedRoutineFor(item, usual, advanced) {
  if (advanced && usual && usual.via === "shared" && requiresAdvancedModel(item)) return advanced;
  return usual;
}

// The repo backlog-automation.yml lives in, and the event_type its
// repository_dispatch trigger listens for. Hard-coded rather than
// configurable: this function exists to start one specific workflow in one
// specific repo, and a dispatch target worth making configurable would be a
// dispatch target worth authenticating differently.
const AUTOMATION_REPO = "offline2online/rob_ph_demos";
const AUTOMATION_DISPATCH_EVENT = "backlog-automation";

// ── One Routine session per ticket ─────────────────────────────────────────
// See notifyOnProjectReadyForReview. Kept as plain functions, exported on
// __test, so test/notify-fanout.test.js can drive them with a stubbed fetch.

// A ticket's own comment thread, newest last, so a decision recorded on the
// card reaches the session. The old prompt carried title and description
// only: on 4 Oct 2026 a session left ticket MuZ4KUSLJI2BIGbEV2pq unbuilt
// "pending a precedence decision" that Rob had written on the card 45
// minutes earlier.
//
// The block as a whole has a limit (9Gxdfdteegh4JzjnJ1La): twelve comments at
// 4,000 characters took a fire over the endpoint's 64 KiB and the build would
// not start. The newest are given in full first; the ones there is no room for
// keep their opening and say where the rest is, because a decision is binding
// however old it is.
const NOTES_BLOCK_MAX_BYTES = 18000; // 12 at the 1,500 characters they had before
function itemNotesBlock(item, { max = 12, maxChars = 1500, maxBytes = NOTES_BLOCK_MAX_BYTES } = {}) {
  const notes = Array.isArray(item.notes) ? item.notes : [];
  const human = notes.filter((n) => n && typeof n.text === "string" && n.text.trim());
  if (!human.length) return "";
  const lineOf = (n, cap) => {
    const at = n.at && typeof n.at.toDate === "function" ? n.at.toDate().toISOString() : (n.at || "");
    const rest = n.contextId ? ` [cut; full text: backlogItems/${item.id}/contextHistory/${n.contextId}]` : " [cut; full text in the ticket's notes]";
    const text = n.text.length > cap ? `${n.text.slice(0, cap)}…${rest}` : n.text;
    return `- ${n.author || "unknown"}${at ? ` (${at})` : ""}: ${text}`;
  };
  // An agent's comment read back in full (ticket-context.js fullNotes) may hold
  // a decision relayed for a person: it gets more room than a stored one.
  const rows = human.slice(-max).map((n) => ({ full: lineOf(n, n.full ? 4000 : maxChars), cut: lineOf(n, 200) }));
  const size = (s) => Buffer.byteLength(s) + 1;
  let left = maxBytes - rows.reduce((sum, r) => sum + size(r.cut), 0);
  const lines = rows.map((r) => r.cut);
  for (let i = rows.length - 1; i >= 0; i--) {
    const more = size(rows[i].full) - size(rows[i].cut);
    if (more > left) break; // newest first: an older one never takes a newer one's room
    left -= more;
    lines[i] = rows[i].full;
  }
  return `\n\nComments on this ticket (oldest first; a decision recorded here is binding):\n${lines.join("\n")}`;
}

function perItemSelfReportHint(projectId, itemId) {
  return `\n\nWhen you finish this run (whether you set patchReady or stopped on a blocker), PATCH backlogItems/${itemId} with buildSession.status set to "done" (or "error" with buildSession.errorMessage, if you stopped early) and buildSession.finishedAt set to the real time from \`date -u +%Y-%m-%dT%H:%M:%SZ\` — never a guessed time, and take any other timestamp you write from that command too (the board also stamps its own buildSession.reportedAt when you report). Do NOT write projects/${projectId}.notifyRoutine — other tickets from the same click are still being built by their own sessions, and the board waits for every one of them. Do not ask a person anything: nobody is watching, and a question stops the ticket. Where the ticket leaves a choice open, take the option that best fits its Outcome, the spec and the code (the smaller, more reversible one when two fit equally), build it, and say in one line on the card what you assumed and what the other option was, under "Assumed:". Never end a note with a question and never use an interactive question tool. Set blocked {reason: "waiting-on-input"} only for something only a person can supply (a file you cannot make, a credential, missing access, a guard that refuses your hand-off), and write blocked.note as a plain statement of what is needed, with no ticket ids. Hand your patch over as patchFiles; never push (ROUTINE_INSTRUCTIONS.md, step 4).`;
}

// One id per fire (14 Nov 2026). The card stores the current one; the session
// sends it with every heartbeat and with its patch, so a session that was
// presumed dead and started again can neither mask the new one's silence nor
// land a second copy of the ticket (functions/notify-routine.js).
function newBuildAttemptId() {
  return require("crypto").randomBytes(8).toString("hex");
}

// The one-line heartbeat rule, in the fire text as well as in
// ROUTINE_INSTRUCTIONS.md (which is long enough for it to be missed).
function heartbeatHint(itemId, buildAttemptId) {
  if (!buildAttemptId) return "";
  return `\n\nHEARTBEAT — build attempt ${buildAttemptId}. PATCH backlogItems/${itemId} with buildSession.heartbeatAt (timestampValue from \`date -u +%Y-%m-%dT%H:%M:%SZ\`), buildSession.phase ("reading", "building", "testing" or "packaging") and buildSession.attemptId "${buildAttemptId}" — an updateMask of exactly those three field paths — as your first action, at each phase change, and at least every 10 minutes while a long command runs (start the command in the background and beat while you wait). No first heartbeat within 6 minutes, or none for 20, and this session is treated as dead and the ticket is started again (re-routed to the next best model); a session that keeps beating is never restarted, up to 3 hours, when the senior model takes the ticket. If a Claude usage limit stops this build, say so before you stop: buildSession.status "error" with buildSession.errorMessage "usage-limit: <model>; resets <the reset time Claude gave, as ISO 8601 with its offset, or unknown>" (never for any other failure). If only the advisor or another subagent was refused for a usage limit, PATCH buildSession.usageLimit {model, resetsAt, at} and carry on (ROUTINE_INSTRUCTIONS.md → "Usage limits"). Immediately before packaging, read the card again: first its notes, and build in every comment a person added since you started (say in the [build] note which); if its buildAttemptId is no longer "${buildAttemptId}", or it has gained a deployCommit since you started, another session has this ticket — do NOT set patchReady and do NOT write buildSession (not even status "done": the record is that session's now); append what you found as a note and stop. Otherwise send patchAttemptId "${buildAttemptId}" in the same PATCH as patchFiles (a patch from a superseded attempt is refused). ROUTINE_INSTRUCTIONS.md → "Heartbeat and build attempt".`;
}

function perItemFireText({ item, siblings, projectId, projectName, prefix = "", suffix = "", buildAttemptId = null, builtOn = [], requiredConnectors = [], plan = null, contextState = null }) {
  const others = siblings.filter((s) => s.id !== item.id);
  const siblingBlock = others.length
    ? `\n\nThis ticket is ONE of ${siblings.length} sent together; each of the others is being built right now by its own parallel session, so do not build, edit or re-title them here:\n${others.map((s) => `- ${s.id}: ${s.title}`).join("\n")}\nIf this ticket genuinely cannot be built until one of them has landed (it needs code that ticket adds), do not leave it in Backlog with only a note: set dependsOnItemIds to those ids and blocked to {reason: "waiting-on-dependency", note: "Waiting for: <ticket titles>"} (plain English, no ticket ids; never use waiting-on-input for a dependency, it is not a question and shows an Answer button) — the automation clears the flag and starts this ticket again by itself the moment they reach Ready for Testing. Read ROUTINE_INSTRUCTIONS.md → "Parallel builds" before packaging.`
    : "";
  const text = (comments) => `${prefix}Project: "${projectName}" (projectId: ${projectId}) on the Backlog Tracker & FAQs board has 1 item in Backlog for this session (ticket ${item.id}):\n\n1. [${item.type === "bug" ? "Bug" : "Feature"}] ${item.title} — ${item.desc}${ticketContext.buildContextBlock(item, contextState)}${comments}${triage.fixNoteBlock(item)}${buildOrder.builtOnBlock(builtOn)}${contractReviewBlock(item)}${modelRequirementBlock(item, plan)}${plan ? buildPreflight.preflightBlock(item, plan) : ""}${requiredToolsBlock(item.id, requiredConnectors)}${stepResults.buildFireBlock(item, buildAttemptId)}${siblingBlock}${heartbeatHint(item.id, buildAttemptId)}${PRE_HANDBACK_TESTS}${perItemSelfReportHint(projectId, item.id)}${suffix}`;
  // The comments take what the rest of the text leaves, up to their own limit.
  return text(itemNotesBlock(item, { maxBytes: Math.min(NOTES_BLOCK_MAX_BYTES, FIRE_TEXT_MAX_BYTES - Buffer.byteLength(text(""))) }));
}

// The rule builds skip most: three of six Retail Media Insights builds on
// 26 Oct 2026 handed back patches without the UI suite (two said it "could
// not run here"), and two of those went red on the train. Said here as well
// as in ROUTINE_INSTRUCTIONS.md, which is long enough for it to be missed.
const PRE_HANDBACK_TESTS = `\n\nBefore setting patchReady, run the tests for what you changed, as ROUTINE_INSTRUCTIONS.md → "Sessions run the affected tests; the train runs everything" lists them — the suites covering the paths in your patch plus that project's fast offline checks (backlog-tracker/: cd backlog-tracker/test && npm run test:fast, plus npm run test:fast-ui when the patch touches backlog-tracker/public/; dsp-integration/: the e2e-quick chain listed there; Retail-media-insights/: cd Retail-media-insights && npm run test:ci) — and make them pass, updating the tests your change affects (UI tests included) in the same patch. The train runs every suite when the ticket lands, so leave the long suites named there as train-only (the ph-website tour, the Staff Kanban tablet matrix) to it unless your patch touches them, and list in your build note what you ran and what you left to the train. Run anything long in the background and keep sending heartbeats while it runs. This sandbox has Chromium at /opt/pw-browsers/chromium and npm registry access, so "tests could not run here" is never a reason to hand a patch back: if one really can't run, comment the exact error on the card and do not set patchReady.`;

function limitHeaders(res) {
  const headers = {};
  for (const h of ["retry-after", "anthropic-ratelimit-unified-reset"]) { const v = res.headers && res.headers.get && res.headers.get(h); if (v) headers[h] = v; }
  return headers;
}
async function fireRoutine(fireUrl, token, text, fetchImpl = fetch) {
  const res = await fetchImpl(fireUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      // Research-preview API trigger feature — these header names/values
      // may change; if firing starts failing with an auth/version error,
      // check Anthropic's current docs for the routine-fire headers.
      "anthropic-beta": "experimental-cc-routine-2026-04-01",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    // Kept on the card (lastFire.detail) and logged, so never with the token or address in it.
    const body = safeFireText(await res.text().catch(() => "<unreadable>"), { fireUrl, token });
    // Read by usage-limits.js: when a usage limit lifts, if Claude says.
    const headers = limitHeaders(res);
    return { error: `Routine fire endpoint responded with status ${res.status}`, body, status: res.status, headers };
  }
  // `claude_code_session_id` is the field name confirmed by a live curl
  // test against the real fire endpoint (see README.md).
  const json = await res.json().catch(() => null);
  const sessionId = json?.claude_code_session_id || null;
  return { sessionId, sessionUrl: sessionId ? `https://claude.ai/code/${sessionId}` : null, status: res.status ?? null };
}

// A few at a time rather than all at once: a click can carry a whole
// column, and the fire endpoint is a research preview with its own limits.
const FANOUT_CONCURRENCY = 4;
// The endpoint answered 429 to a burst on 19 Oct 2026 (about 10 fires per 13
// minutes), so fires are also spaced, and once it says 429 the rest of the
// batch is deferred rather than fired into the same wall.
const FIRE_SPACING_MS = 1500;
const FIRE_MAX_ATTEMPTS = 3;
const FIRE_RETRY_DELAYS_MS = [5 * 60 * 1000, 10 * 60 * 1000]; // attempts 1→2, 2→3: about 15 minutes in all
const FIRE_MAX_DEFERRALS = 6;

// Pure: what to do after a fire. 429 and 5xx (and a request that never got an
// answer, status null) are the endpoint's trouble and worth trying again; any
// other 4xx (bad token, bad URL) will fail the same way every time. A fire
// that was never attempted because an earlier one in the batch hit 429
// (`deferred`) waits without using up an attempt, but only so many times.
function fireRetryPlan({ status = null, attempts = 1, deferred = false, deferrals = 0, now = Date.now() }) {
  const transient = status == null || status === 429 || status >= 500;
  if (!transient) return { retry: false, reason: "not-retryable" };
  if (deferred) {
    if (deferrals >= FIRE_MAX_DEFERRALS) return { retry: false, reason: "out-of-attempts" };
    return { retry: true, nextAttemptAt: new Date(now + FIRE_RETRY_DELAYS_MS[0]) };
  }
  if (attempts >= FIRE_MAX_ATTEMPTS) return { retry: false, reason: "out-of-attempts" };
  return { retry: true, nextAttemptAt: new Date(now + FIRE_RETRY_DELAYS_MS[Math.min(attempts, FIRE_RETRY_DELAYS_MS.length) - 1]) };
}

// Pure: the record stamped on a card for one fire, so the outcome survives the
// next request overwriting projects/{id}.notifyRoutine.
function lastFireRecord({ result, prior, requestedAt, requestedByEmail, now = Date.now() }) {
  // httpStatus and detail: what the endpoint answered (never a token), so the
  // cause of a start that fails can be shown (functions/routine-starts.js). All
  // written every time: this record is merged over the one before.
  const base = { at: new Date(now), requestedAt: requestedAt || null, requestedByEmail: requestedByEmail || null, httpStatus: result.deferred ? null : result.status ?? null, deferred: !!result.deferred, detail: result.detail || null };
  if (result.sessionId) {
    return {
      ...base, status: "started", sessionId: result.sessionId, sessionUrl: result.sessionUrl || null, error: null, attempts: (prior.attempts || 0) + 1, deferrals: prior.deferrals || 0, nextAttemptAt: null,
      // Marks a fire whose session was told to send heartbeats.
      ...(result.buildAttemptId ? { buildAttemptId: result.buildAttemptId } : {}),
      // Was this session asked for a result per Test step? Written on every start,
      // because this record is merged over the one before (step-results.js).
      stepResults: result.stepResults === true,
      // The skills the session was sent (Flow 8/9), for "skills: …" on the card.
      ...(Array.isArray(result.skills) ? { skills: result.skills } : {}),
      ...(result.firedVia ? { firedVia: result.firedVia } : {}),
      // Whose Claude account it ran on, for a usage limit it reports.
      ...(result.account ? { account: result.account } : {}),
      // The model requirement this attempt was fired with: the guard judges
      // the patch against it when the card's model is the classifier's
      // (model-requirement.js → requiredModelForBuild).
      ...(result.model ? { model: result.model } : {}),
    };
  }
  const deferred = !!result.deferred;
  const attempts = (prior.attempts || 0) + (deferred ? 0 : 1);
  const deferrals = (prior.deferrals || 0) + (deferred ? 1 : 0);
  const plan = fireRetryPlan({ status: result.status ?? null, attempts, deferred, deferrals, now });
  return {
    ...base, status: plan.retry ? "retrying" : "failed", sessionId: null, sessionUrl: null,
    error: result.error || "the Routine fire did not start a session",
    // Which Routine and model did not start.
    ...(result.firedVia ? { firedVia: result.firedVia } : {}), ...(result.account ? { account: result.account } : {}), ...(result.model ? { model: result.model } : {}),
    attempts, deferrals, nextAttemptAt: plan.retry ? plan.nextAttemptAt : null,
  };
}

// Which models this ticket's "[pre-flight] Model for this build" note has named
// since a session last started for it, while it stays in Backlog. Pure.
function preflightNoted(item, model) {
  const entered = stampMs(item.statusEnteredAt);
  const prior = (item.preflight && item.preflight.noted) || {};
  const started = heartbeatMs(item) > 0 || (reportTimeMs(item.buildSession) > 0 && reportTimeMs(item.buildSession) >= stampMs(item.lastFire && item.lastFire.at));
  const models = !started && prior.entered === entered && Array.isArray(prior.models) ? prior.models : [];
  return { repeat: models.includes(model), record: { entered, models: [...new Set([...models, model])] } };
}

// The usage limits in force (systemStatus/usageLimits), as the fan-out asks
// about them. A limit found while firing is kept in `found` and saved after.
function makeUsageGate({ caps = {}, accountFor, now = () => Date.now() }) {
  const live = { ...caps };
  const found = {};
  return {
    found, accountFor,
    check: (item, plan) => usageLimits.gatePlan(item, plan, { caps: live, accountFor: (model) => accountFor(item, model), now: now() }),
    refused(item, model, r) {
      const limit = usageLimits.limitFromFire({ status: r.status, body: r.body, headers: r.headers, fired: model, now: now() });
      if (!limit) return false;
      const add = usageLimits.capsFrom(limit, { account: accountFor(item, model), source: "fire", prior: live, now: now() });
      Object.assign(live, add);
      Object.assign(found, add);
      return true;
    },
  };
}

async function fireBuildSessionsPerItem({ items, fireUrl, token, credentialsFor = null, projectId, projectName, prefix, suffix, builtOnById = {}, skillsForItem = null, requiredConnectors = [], planFor = null, usageGate = null, contextFor = null, fetchImpl = fetch, concurrency = FANOUT_CONCURRENCY, spacingMs = Number(process.env.FIRE_SPACING_MS ?? FIRE_SPACING_MS) }) {
  const results = new Array(items.length);
  let next = 0;
  let throttled = false;
  let nextStartAt = 0;
  async function worker() {
    while (next < items.length) {
      const idx = next++;
      const item = items[idx];
      const deferNow = () => { results[idx] = { itemId: item.id, sessionId: null, sessionUrl: null, status: 429, deferred: true, error: "Routine fire endpoint responded with status 429 (rate limited earlier in this batch)" }; };
      if (throttled) { deferNow(); continue; }
      const wait = Math.max(0, nextStartAt - Date.now());
      nextStartAt = Math.max(nextStartAt, Date.now()) + spacingMs;
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (throttled) { deferNow(); continue; }
      // Skills per ticket (Flow 8/9): the global list plus this project's and
      // this area's, and ph-designer for a UI ticket, each with its reason.
      const skills = skillsForItem && !weeklyVisibility.isWeekly(item) && !weeklyBlog.isBlog(item) ? skillsForItem(item) : [];
      // The ticket's context file (ticket-context.js): its current state, and any
      // shortened agent comment in full. Without it the build still starts.
      const file = contextFor && !weeklyVisibility.isWeekly(item) && !weeklyBlog.isBlog(item) ? await contextFor(item).catch((err) => {
        logger.error("Couldn't read a ticket's context for its build", { itemId: item.id, error: err instanceof Error ? err.message : String(err) });
        return null;
      }) : null;
      // The advisor pre-flight's pick: the model this build fires on and why.
      const picked = (planFor && planFor(item)) || buildPreflight.preflightPlan(item);
      // Usage limits (Faw9GxbibepaXQxZoidk): a model that is capped is not
      // fired. The build moves to another model the ticket may use, or stops
      // (`hold`) with no retry spent. A fire refused for a limit is recorded
      // and the gate asked once more; two models, so three rounds at most.
      for (let round = 0; round < 3; round++) {
        const gate = usageGate ? usageGate.check(item, picked) : { action: "fire", plan: picked };
        if (gate.action === "hold") {
          results[idx] = { itemId: item.id, sessionId: null, sessionUrl: null, error: null, status: null, hold: gate.hold };
          break;
        }
        const plan = gate.plan;
        const buildAttemptId = newBuildAttemptId();
        const startedAt = new Date();
        // The weekly visibility check runs no build: its own text, no skills.
        const text = weeklyVisibility.isWeekly(item) ? weeklyVisibility.fireText({ item, projectId, projectName, buildAttemptId, now: startedAt.getTime(), suffix })
          // The weekly blog run (functions/weekly-blog.js): its draft or publish step, never a build.
          : weeklyBlog.isBlog(item) ? weeklyBlog.fireText({ item, projectId, projectName, buildAttemptId, now: startedAt.getTime(), suffix })
          : perItemFireText({ item: file ? { ...item, notes: file.notes } : item, contextState: file && file.state, siblings: items, projectId, projectName, prefix: `${prefix || ""}${skillBindings.skillsBlock(skills, "BUILD")}`, suffix, buildAttemptId, builtOn: builtOnById[item.id] || [], requiredConnectors, plan });
        // An owner-tagged ticket fires through its owner's own binding
        // (functions/owner-firing.js); everything else through fireUrl/token.
        const creds = (credentialsFor && credentialsFor(item, plan.model)) || { fireUrl, token };
        const firedOn = { firedVia: creds.via || null, model: normaliseModelRequirement(plan.model), ...(usageGate ? { account: usageGate.accountFor(item, plan.model) } : {}) };
        try {
          const r = await fireRoutine(creds.fireUrl, creds.token, text, fetchImpl);
          if (r.error) logger.error("Routine fire failed for one ticket", { projectId, itemId: item.id, error: r.error, body: r.body });
          if (r.error && usageGate && usageGate.refused(item, plan.model, r)) continue;
          if (r.status === 429) throttled = true;
          results[idx] = { itemId: item.id, sessionId: r.sessionId || null, sessionUrl: r.sessionUrl || null, error: r.error || null, status: r.status ?? null, ...(r.error && r.body ? { detail: String(r.body).slice(0, 300) } : {}), ...firedOn, ...(r.sessionId ? { buildAttemptId, startedAt, stepResults: !weeklyVisibility.isWeekly(item) && !weeklyBlog.isBlog(item), skills: skills.map((x) => x.slug), preflight: buildPreflight.preflightRecord(plan, { buildAttemptId }) } : {}) };
        } catch (err) {
          const error = safeFireText(err instanceof Error ? err.message : String(err), creds);
          logger.error("Routine fire threw for one ticket", { projectId, itemId: item.id, error });
          results[idx] = { itemId: item.id, sessionId: null, sessionUrl: null, error, status: null, ...firedOn };
        }
        break;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

exports.notifyOnProjectReadyForReview = onDocumentUpdated(
  // 300s: a click can start a session per ticket for a whole column.
  { document: "projects/{projectId}", timeoutSeconds: 300, secrets: [NOTIFY_WEBHOOK_URL, CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.notifyRequestedAt) {
      return;
    }
    // Any other field on the project doc (rename, requirementsMd edit) also
    // triggers this update handler — only a genuinely new notifyRequestedAt
    // value (not just re-saved unchanged) should actually notify.
    const beforeMs = before?.notifyRequestedAt?.toMillis?.() ?? 0;
    const afterMs = after.notifyRequestedAt?.toMillis?.() ?? 0;
    if (afterMs <= beforeMs) {
      return;
    }
    // A Finalised project is frozen: no builds start, whatever wrote the
    // request (a stale tab, a direct write). The board and MCP refuse first.
    if (after.finalised) {
      logger.info("Build request ignored: project is Finalised", { projectId: event.params.projectId });
      return;
    }

    const db = getFirestore();

    // Two equality filters ("==" on projectId and status) — this needs no
    // composite index, unlike an equality + range/order combination would.
    const itemsSnap = await db.collection("backlogItems")
      .where("projectId", "==", event.params.projectId)
      .where("status", "==", "backlog")
      .get();
    // Blocked tickets (needs Rob's decision / waiting on input) are not
    // buildable: skip them so they aren't re-picked every run.
    const allBacklog = itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const isBlocked = (i) => !!(i.blocked && i.blocked.reason);
    let items = allBacklog.filter((i) => !isBlocked(i));

    // The board's own Backlog checkboxes (see public/js/app.js
    // requestNotify) can narrow a click to a hand-picked subset instead of
    // the whole column — written alongside notifyRequestedAt as
    // notifyItemIds. A present, non-empty array filters down to just those
    // ids (still re-checked against what's actually in Backlog right now,
    // in case one was moved/deleted since it was selected); anything else
    // (unset, null, or an empty array) keeps the original "notify
    // everything currently in Backlog" behavior.
    // One slice of a ticket sends the slices nobody has sent yet with it (a scheduled start: not one that waits for a person).
    const askedIds = Array.isArray(after.notifyItemIds) ? buildOrder.withUnsentSlices(after.notifyItemIds, allBacklog, { automatic: ownerFiring.isAutomaticBuildRequest(after) }) : [];
    // Only a person's click can mean the whole column: the pipeline's own request always names
    // its tickets, so one that names none starts nothing (FpAd4zxDPrnhHclHrkre).
    if (!askedIds.length && ownerFiring.isAutomaticBuildRequest(after)) {
      logger.info("Automatic build request named no tickets: nothing started", { projectId: event.params.projectId });
      return;
    }
    if (askedIds.length > 0) {
      const wantedIds = new Set(askedIds);
      items = items.filter((i) => wantedIds.has(i.id));
      // An automatic retry asked for before a ticket was given a new time, or paused, must not
      // start it early: every scheduled start clears the time first. A person's own click may.
      // Nor may one start a ticket that came due with auto-build off and waits for Ready for Dev.
      if (ownerFiring.isAutomaticBuildRequest(after)) items = items.filter((i) => !scheduleTime.scheduleWaiting(i) && !scheduleTime.awaitsReadyForDev(i));
    } else {
      // A ticket waiting for its scheduled time (or paused) is not in the
      // Backlog column, so a whole-column click must not start it early.
      items = items.filter((i) => !scheduleTime.scheduleWaiting(i));
    }

    // Never a second session for a ticket an earlier click is still building
    // (20 Oct 2026: "Ready for Dev — N new" sent the whole column, and every
    // ticket on both trains was built twice by sessions writing competing
    // fixes). They stay on the record below so the board keeps showing them
    // as building.
    const previous = after.notifyRoutine || (before && before.notifyRoutine);
    const inFlight = inFlightItemIds(previous, allBacklog);
    if (inFlight.length) {
      const skip = new Set(inFlight);
      const skipped = items.filter((i) => skip.has(i.id)).map((i) => i.id);
      items = items.filter((i) => !skip.has(i.id));
      if (skipped.length) logger.info("Skipped tickets an earlier click is still building", { projectId: event.params.projectId, skipped });
    }

    // Agent tickets fire under their owner's own Claude account only
    // (functions/owner-firing.js). Someone else's agent ticket is refused (and
    // says so on the card when the click named it); an owner with no personal
    // Routine gets nothing fired rather than the shared token. Worked out
    // before the build order, so a refused ticket is never queued or held.
    const namedIds = askedIds.length ? new Set(askedIds) : null;
    let ownerPlan = ownerFiring.planOwnedBuild(items, {
      requesterEmail: after.notifyRequestedByEmail,
      automatic: ownerFiring.isAutomaticBuildRequest(after),
      named: (id) => !!namedIds && namedIds.has(id),
    });
    const credsByOwner = {};
    for (const owner of Object.keys(ownerPlan.byOwner)) credsByOwner[owner] = await ownerRoutineCredentials(db, owner);
    ownerPlan = ownerFiring.refuseUnboundOwners(ownerPlan, (owner) => !!credsByOwner[owner]);
    if (ownerPlan.refused.length) {
      for (const r of ownerPlan.refused) {
        try {
          const lastFire = ownerFiring.refusedFireRecord({ reason: r.reason, message: r.message, prior: r.item.lastFire || {}, requestedAt: after.notifyRequestedAt, requestedByEmail: after.notifyRequestedByEmail });
          // Named in the click: say so on the card's comment thread too, so the
          // refusal is read where people look (ZmEWDC40NYOiojehfPjk).
          const note = { author: "backlog-automation", text: `Not built: ${r.message}`, at: new Date() };
          await db.collection("backlogItems").doc(r.item.id).set({ lastFire, notes: FieldValue.arrayUnion(note) }, { merge: true });
        } catch (err) {
          logger.error("Couldn't record a refused owner fire on the card", { projectId: event.params.projectId, itemId: r.item.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      logger.info("Agent tickets not fired: owner-only firing", { projectId: event.params.projectId, refused: ownerPlan.refused.map((r) => ({ itemId: r.item.id, reason: r.reason })) });
    }
    if (ownerPlan.skipped.length) logger.info("Left other members' agent tickets out of a whole-column click", { projectId: event.params.projectId, skipped: ownerPlan.skipped.map((i) => i.id) });
    const ownerFireable = new Set([...ownerPlan.shared, ...Object.values(ownerPlan.byOwner).flat()].map((i) => i.id));
    const ownerRefusedNote = ownerPlan.refused.length ? ownerPlan.refused.map((r) => r.message).filter((m, n, a) => a.indexOf(m) === n).join(" ") : "";
    items = items.filter((i) => ownerFireable.has(i.id));
    if (!items.length && ownerPlan.refused.length) {
      await db.collection("projects").doc(event.params.projectId).set({
        notifyRoutine: { status: "error", errorMessage: ownerRefusedNote, firedAt: new Date() },
      }, { merge: true });
      return;
    }

    // A person's click ends the wait of a ticket that came due with auto-build off. Recorded before
    // anything can hold or queue it, so what later lets it go knows a person has sent it.
    for (const i of items.filter(scheduleTime.awaitsReadyForDev)) {
      i.scheduledRun = { ...i.scheduledRun, state: "started" };
      try {
        await db.collection("backlogItems").doc(i.id).set({ scheduledRun: { state: "started" } }, { merge: true });
      } catch (err) { // one card's record never stops the rest of the click
        logger.error("Couldn't record that a person started a scheduled ticket", { projectId: event.params.projectId, itemId: i.id, error: err instanceof Error ? err.message : String(err) });
      }
    }

    // A ticket that asks for a video and says not to use Fable has no right model:
    // flagged with one comment and not fired, until an edit settles it
    // (build-preflight.js → modelHoldPlan). Before the build order, so nothing
    // queues behind it.
    for (const i of items) {
      const hold = buildPreflight.modelHoldPlan(i);
      if (!hold) continue;
      i.blocked = hold.fields.blocked; // allBacklog holds this same ticket: the reads below see it blocked
      try {
        await db.collection("backlogItems").doc(i.id).set({
          ...hold.fields, usageLimit: null, startHold: null, startRetryAt: null, rebuildRequestedAt: null, rebuildStartRetries: 0,
          ...(hold.note ? { notes: FieldValue.arrayUnion({ author: "backlog-automation", text: hold.note, at: new Date() }) } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } catch (err) { // still not fired: the next click flags it
        logger.error("Couldn't flag a ticket at odds with itself about Fable", { projectId: event.params.projectId, itemId: i.id, error: err instanceof Error ? err.message : String(err) });
      }
      logger.info("Not fired: the ticket asks for Fable work and says not to use Fable", { projectId: event.params.projectId, itemId: i.id });
    }
    items = items.filter((i) => !isBlocked(i));

    // Build order (ZE8h8cfaezOb0eTsRjSH, 14 Nov 2026): a click used to fire
    // every ticket at once from the same base. Now a ticket whose dependency
    // is still in Backlog is held (released when the dependency reaches Ready
    // for Testing), and tickets likely to touch the same files build one after
    // another; different lanes stay parallel. See functions/build-order.js.
    let orderPlan = null;
    let builtOnById = {};
    if (items.length) {
      try {
        const clickIds = new Set(items.map((i) => i.id));
        const backlogById = new Map(allBacklog.map((i) => [i.id, i]));
        const outside = [...new Set(items.flatMap((i) => (Array.isArray(i.dependsOnItemIds) ? i.dependsOnItemIds : [])))].filter((id) => !clickIds.has(id));
        const depsById = {};
        const toFetch = [];
        for (const id of outside) {
          if (backlogById.has(id)) depsById[id] = backlogById.get(id);
          else toFetch.push(id);
        }
        if (toFetch.length) {
          // A PH key is a Staff Kanban ticket (yrjTyVBTfy09asCsoxqN): it holds until it is Completed.
          const getAll = async (col, ids) => (await db.getAll(...ids.map((id) => db.collection(col).doc(id)))).map((snap) => (snap.exists ? snap.data() : null));
          Object.assign(depsById, await buildOrder.readDependencies(toFetch, getAll));
        }
        const building = allBacklog.filter((i) => inFlight.includes(i.id));
        // Tickets intake queued behind another project's (functions/ownership.js).
        const aheadIds = [...new Set(items.map((i) => (i.queuedAfter && i.queuedAfter.crossProject ? i.queuedAfter.itemId : null)).filter(Boolean))];
        const aheadById = {};
        if (aheadIds.length) (await db.getAll(...aheadIds.map((id) => db.collection("backlogItems").doc(id)))).forEach((snap, n) => { aheadById[aheadIds[n]] = snap.exists ? { id: aheadIds[n], ...snap.data() } : null; });
        // The ticket ahead no longer holds this one and the automation has not
        // moved the mark yet: the next earlier open ticket for the same files that
        // does hold it takes its place here, as it would there, so C never builds
        // past A when B goes or is stuck.
        for (let n = 0; n < items.length; n++) {
          const q = items[n].queuedAfter;
          if (!q || !q.itemId) continue;
          // Clicked again while it queues behind a lane-mate, before the sweep has
          // looked: the walk sweepBuildQueue makes when that mark goes. (No mark at
          // all: the sweep has just let it go, so it is not queued again.)
          if (!q.crossProject) {
            const place = items[n].releaseFix ? null : await ownership.nextInLineFrom(db, items[n], { at: q.at || null }).catch(() => null);
            if (place) {
              const ahead = await db.collection("backlogItems").doc(place.itemId).get();
              aheadById[place.itemId] = ahead.exists ? { id: place.itemId, ...ahead.data() } : null;
              items[n] = { ...items[n], queuedAfter: place };
            }
            continue;
          }
          const pred = aheadById[q.itemId] || null;
          const asked = q.requested ? q : { ...q, requested: true, at: new Date() };
          // Still in Backlog but no longer holding it (blocked, could not start,
          // three hours): the same walk, with the wait counted from when it began.
          const left = buildOrder.leftBacklog(pred);
          if (!left && !buildOrder.queueReleasePlan({ ...items[n], queuedAfter: asked }, pred).release) continue;
          let next = await ownership.nextInLineFrom(db, items[n], { at: left ? null : asked.at }).catch(() => null);
          // Nothing ahead holds the queue, but an earlier ticket is still open,
          // stuck: a ticket that is held on a dependency as well keeps its place
          // behind that one (crossProjectPlace); one that is not builds now.
          if (!next && left) next = await ownership.nextInLineFrom(db, items[n], { skipStuck: false }).catch(() => null);
          if (!next) continue;
          const snap = await db.collection("backlogItems").doc(next.itemId).get();
          aheadById[next.itemId] = snap.exists ? { id: next.itemId, ...snap.data() } : null;
          items[n] = { ...items[n], queuedAfter: next };
        }
        orderPlan = buildOrder.planBuildOrder(items, { depsById, building, aheadById });
        const nowIso = new Date().toISOString();
        for (const h of orderPlan.held) {
          // A same-area mark goes (the lane is worked out again at the next click);
          // a place behind another project's ticket lives only here, so it stays.
          await db.collection("backlogItems").doc(h.item.id).set({ blocked: buildOrder.heldBlock(h.waitingFor, nowIso), queuedAfter: buildOrder.wholeMark(h.cross), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        for (const q of orderPlan.queued) {
          await db.collection("backlogItems").doc(q.item.id).set({ queuedAfter: buildOrder.wholeMark(q.cross || { itemId: q.after.id, title: q.after.title, at: new Date() }), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        const onThisTrain = orderPlan.fire.some((i) => (i.dependsOnItemIds || []).length) ? await trainProjectIdsFor(db, event.params.projectId, after) : [];
        builtOnById = Object.fromEntries(orderPlan.fire.map((i) => [i.id, buildOrder.landedDependencies(i, depsById, onThisTrain)]));
        items = orderPlan.fire;
        if (orderPlan.summary) logger.info("Build order applied to a click", { projectId: event.params.projectId, summary: orderPlan.summary });
      } catch (err) {
        // Ordering is an improvement, never a reason a click does nothing.
        logger.error("Build order could not be worked out; firing the click unordered", { projectId: event.params.projectId, error: err instanceof Error ? err.message : String(err) });
        orderPlan = null;
      }
    }
    const buildOrderRecord = orderPlan && orderPlan.summary
      ? { summary: orderPlan.summary, heldItemIds: orderPlan.held.map((h) => h.item.id), queuedItemIds: orderPlan.queued.map((q) => q.item.id), notSent: orderPlan.notSent, at: new Date() }
      : null;

    if (items.length === 0 && buildOrderRecord) {
      // Everything in the click is held or queued: say so on the project
      // rather than the click looking like it did nothing.
      await db.collection("projects").doc(event.params.projectId).set({
        notifyRoutine: orderPlan.notSent.length
          ? { status: "error", errorMessage: `Nothing started. ${buildOrderRecord.summary}`, firedAt: new Date(), buildOrder: buildOrderRecord }
          : { buildOrder: buildOrderRecord },
      }, { merge: true });
      logger.info("Notify requested, but every ticket in the click is held or queued", { projectId: event.params.projectId, summary: buildOrderRecord.summary });
      return;
    }

    if (items.length === 0) {
      if (inFlight.length) {
        logger.info("Notify requested, but every ticket in scope is already being built — nothing new to fire", { projectId: event.params.projectId, inFlight });
        return;
      }
      // Say why on the board rather than looking like the click did nothing.
      const wanted = askedIds.length > 0 ? new Set(askedIds) : null;
      const blockedInScope = allBacklog.filter((i) => isBlocked(i) && (!wanted || wanted.has(i.id)));
      if (blockedInScope.length > 0) {
        const toEdit = blockedInScope.filter((i) => buildPreflight.isModelHold(i.blocked)).length;
        await db.collection("projects").doc(event.params.projectId).set({
          notifyRoutine: {
            status: "error",
            errorMessage: !toEdit ? "Every selected ticket is waiting on your answer — answer it on the card"
              : toEdit === blockedInScope.length ? "Every selected ticket needs an edit before it can build — its card says what to change"
                : "Every selected ticket is waiting on you — its card says whether to answer it or edit it",
            firedAt: new Date(),
          },
        }, { merge: true });
      }
      logger.info("Notify requested but Backlog is empty — nothing to notify or fire the Routine for", {
        projectId: event.params.projectId,
      });
      return;
    }

    const projectName = after.name || "A project";
    let sentItemIds = [...new Set([...inFlight, ...items.map((i) => i.id)])];

    // Fire the Routine BEFORE posting to Slack (reversed from the original
    // order) so a resolved session id/url can ride along in the Slack
    // message, and so projects/{id}.notifyRoutine — which the board's
    // Notify Claude button reads to show a spinner, then itself becomes the
    // session link once a session id resolves — reflects the real outcome
    // of this specific click.
    // A project's own Routine binding (Flow 8/9) comes first when set.
    const { fireUrl, token, via: sharedCredVia } = await resolveProjectRoutineCredentials(
      db, event.params.projectId, after.notifyRequestedByEmail, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value()
    );
    // Owner-tagged tickets use their owner's binding (looked up above), never
    // fireUrl/token; a ticket with no usable credentials is not sent. An
    // Advanced ticket bound for the shared Routine goes to the Advanced (Opus)
    // Routine when one is set (advancedRoutineFor).
    // The advisor pre-flight picks each ticket's model before anything fires
    // (functions/build-preflight.js): Fable for video and animation, a
    // person's choice kept, else cost versus quality, and a live fallback
    // after a session that never started. The Routine follows that pick.
    const plans = new Map(items.map((i) => [i.id, buildPreflight.preflightPlan(i)]));
    const planFor = (item) => plans.get(item.id) || buildPreflight.preflightPlan(item);
    // Usage limits in force. Unreadable: fire as before; a refusal still says so.
    let usageCaps = {};
    try {
      const snap = await db.collection("systemStatus").doc("usageLimits").get();
      usageCaps = (snap && snap.exists && snap.data().caps) || {};
    } catch (err) {
      logger.warn("Usage limits could not be read", { error: err instanceof Error ? err.message : String(err) });
    }
    // Always looked up: a Standard ticket moves to Advanced when its fire is
    // refused for a usage limit, which is only known once this click is firing.
    const advancedCreds = await advancedRoutineCredentials(db);
    const credentialsFor = (item, model = planFor(item).model) => {
      const owner = ownerFiring.ticketOwner(item);
      if (owner) return credsByOwner[owner];
      return advancedRoutineFor({ ...item, model }, fireUrl && token ? { fireUrl, token, via: sharedCredVia } : null, advancedCreds);
    };
    const withoutCreds = items.filter((i) => !credentialsFor(i));
    if (withoutCreds.length && withoutCreds.length < items.length) {
      logger.warn("No shared Routine configured — firing only the owner-tagged tickets", { projectId: event.params.projectId, notFired: withoutCreds.map((i) => i.id) });
      items = items.filter((i) => credentialsFor(i));
      sentItemIds = [...new Set([...inFlight, ...items.map((i) => i.id)])];
    }
    const ownedCount = items.filter((i) => ownerFiring.ticketOwner(i)).length;
    const advancedCount = items.filter((i) => { const c = credentialsFor(i); return c && c.via === "advanced"; }).length;
    const baseVia = advancedCount ? (advancedCount === items.length ? "advanced" : `${sharedCredVia}+advanced`) : sharedCredVia;
    const routineCredVia = ownedCount ? (ownedCount === items.length ? "owner" : `${baseVia}+owner`) : baseVia;
    let sessionId = null;
    let sessionUrl = null;
    let fireError = null;

    if (items.length && items.every((i) => credentialsFor(i))) {
      // Per-project override/addendum to the Routine's own fixed prompt (see
      // the Docs page's "Routine instructions" block, projects/{id}
      // .routinePromptMd) — lets one project hand the Routine extra
      // instructions specific to it (a different branch convention, a note
      // about which parts of the repo it owns, anything the generic workflow
      // wouldn't know) without needing a second Routine or editing the
      // Routine's own prompt for every project that wants something custom.
      const projectPromptBlock = (after.routinePromptMd || "").trim()
        ? `=== PROJECT-SPECIFIC INSTRUCTIONS FOR "${projectName}" (from this project's Docs page) ===\n${after.routinePromptMd.trim()}\n=== END PROJECT-SPECIFIC INSTRUCTIONS ===\n\n`
        : "";
      const bindings = await loadPhaseSkillBindings(db);
      const skillsForItem = (item) => skillBindings.skillsFor(bindings, "build", { projectId: event.params.projectId, projectName, item });

      // One session PER TICKET, started in parallel (4 Oct 2026). A click
      // used to start one session holding every selected ticket: it worked
      // through them one after another inside one context, built the
      // smallest, and left the rest in Backlog as "too large to package
      // safely" or "sequenced with a sibling" — eight Display Types tickets
      // sent, one built. Each ticket now gets a whole session to itself,
      // and the automation's three-way merge against each patch's
      // patchBaseSha (run-backlog-automation.js) keeps parallel builds that
      // touch the same file from overwriting each other.
      const usageGate = makeUsageGate({
        caps: usageCaps,
        accountFor: (item, model) => usageLimits.accountKeyOf({ via: (credentialsFor(item, model) || {}).via, email: ownerFiring.ticketOwner(item) || after.notifyRequestedByEmail, projectId: event.params.projectId }),
      });
      const fired = await fireBuildSessionsPerItem({
        items, fireUrl, token, credentialsFor, projectId: event.params.projectId, projectName,
        prefix: projectPromptBlock, suffix: boardAccessBlock(), builtOnById, contextFor: async (item) => ({ state: await ticketContext.readState(db, item.id), notes: await ticketContext.fullNotes(db, item) }),
        skillsForItem, requiredConnectors: after.requiredConnectors, planFor, usageGate,
      });
      for (const [id, cap] of Object.entries(usageGate.found)) {
        try {
          // The whole cap, as putUsageCap in the sweep writes it. A plain merge
          // would keep an earlier cap's liftedAt, and the new limit would read
          // as lifted and hold nothing.
          await db.collection("systemStatus").doc("usageLimits").set({ caps: { [id]: cap } }, { mergeFields: [`caps.${id}`] });
        } catch (err) {
          logger.error("Couldn't record a usage limit", { cap: id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      // A stopped ticket was not sent: nothing builds it until it restarts.
      const stopped = new Set(fired.filter((f) => f.hold).map((f) => f.itemId));
      sentItemIds = sentItemIds.filter((id) => !stopped.has(id));
      const carried = ((previous && previous.sessions) || []).filter((x) => x && inFlight.includes(x.itemId));
      const sessions = [...carried, ...fired.filter((f) => !f.hold).map((f) => ({ itemId: f.itemId, sessionId: f.sessionId, sessionUrl: f.sessionUrl, error: f.error }))];
      // Each card records its own outcome (and, for a 429 or 5xx, when it will
      // be tried again — the automation's sweep re-requests it). A later
      // request overwrites notifyRoutine above; this survives it.
      for (const f of fired) {
        try {
          const item = items.find((i) => i.id === f.itemId);
          if (f.hold) {
            // No lastFire, no attempt, no retry: only the tag, and one note per stop.
            await db.collection("backlogItems").doc(f.itemId).set({
              usageLimit: f.hold, queuedAfter: null, rebuildRequestedAt: null, rebuildStartRetries: 0, startRetryAt: null, startHold: null,
              ...(item && item.usageLimit ? {} : { notes: FieldValue.arrayUnion({ author: "backlog-automation", text: usageLimits.holdNote(f.hold, scheduleTime.formatSydney), at: new Date() }) }),
            }, { merge: true });
            continue;
          }
          const lastFire = lastFireRecord({
            result: f, prior: (item && item.lastFire) || {}, requestedAt: after.notifyRequestedAt, requestedByEmail: after.notifyRequestedByEmail,
          });
          // Only a fire that started a session replaces the card's current
          // attempt: after a failed fire the earlier session is still the one
          // whose patch may land.
          // The pre-flight's pick goes on the card with the fire: the model
          // chosen and why (backlogItems.preflight, and one note).
          // One note per model while no session starts: ten tries of a build that
          // does not start used to leave ten of them (24 Dec 2026).
          const noted = f.preflight ? preflightNoted(item || {}, f.preflight.model) : null;
          if (noted) f.preflight.noted = noted.record;
          const preflight = f.sessionId && f.preflight ? {
            preflight: f.preflight,
            ...(noted.repeat ? {} : { notes: FieldValue.arrayUnion({ author: "backlog-automation", text: buildPreflight.preflightNote(f.preflight), at: new Date() }) }),
          } : {};
          // The tag goes when a build starts. For a test build, one fired while
          // the limit still stands, that is its first heartbeat (sweepUsageLimits).
          const testing = item && item.usageLimit && usageLimits.capsOn(usageCaps, f.account, f.model).length > 0;
          await db.collection("backlogItems").doc(f.itemId).set({ lastFire, ...(f.sessionId && item && item.usageLimit && !testing ? { usageLimit: null } : {}), ...(f.sessionId && item && item.startRetryAt ? { startRetryAt: null } : {}), ...(lastFire.buildAttemptId ? { buildAttemptId: lastFire.buildAttemptId } : {}), ...(item && item.queuedAfter ? { queuedAfter: null } : {}), ...weeklyVisibility.firstStart(item, f), ...weeklyBlog.firstStart(item || {}, f), ...preflight }, { merge: true });
        } catch (err) {
          logger.error("Couldn't record the fire outcome on the card", { projectId: event.params.projectId, itemId: f.itemId, error: err instanceof Error ? err.message : String(err) });
        }
      }
      const firstOk = fired.find((f) => f.sessionId);
      sessionId = firstOk ? firstOk.sessionId : null;
      sessionUrl = firstOk ? firstOk.sessionUrl : null;
      const failed = fired.filter((f) => f.error);
      fireError = !firstOk && failed.length
        ? failed[0].error
        : null;
      logger.info("Fired one Claude Code Routine session per ticket for a project notify request", {
        projectId: event.params.projectId, itemCount: items.length,
        started: fired.length - failed.length - stopped.size, failed: failed.length, stoppedByUsageLimit: stopped.size, firedVia: routineCredVia,
      });

      // Lets the board show a spinner (or a visible error) instead of the
      // button just looking idle after a click. Each per-ticket session
      // reports on its own card (backlogItems/{id}.buildSession — see
      // perItemSelfReportHint); the board treats the click as finished when
      // every sent card has reported, or the run is stale.
      await db.collection("projects").doc(event.params.projectId).set({
        notifyRoutine: {
          status: fireError ? "error" : (sentItemIds.length ? "in-progress" : "done"),
          mode: "per-item",
          firedAt: new Date(),
          sessionId,
          sessionUrl,
          sessions,
          itemCount: sentItemIds.length,
          sentItemIds,
          errorMessage: [fireError || (failed.length ? `${failed.length} of ${fired.length} sessions failed to start: ${failed[0].error}${fired.some((f) => !f.sessionId && fireRetryPlan({ status: f.status ?? null, attempts: 1, deferred: !!f.deferred }).retry) ? " (will retry automatically)" : ""}` : null), ownerRefusedNote || null].filter(Boolean).join(" ") || null,
          firedVia: routineCredVia,
          // What the click held or queued (null when it fired everything).
          buildOrder: buildOrderRecord,
          // merge:true merges maps deeply, so a previous click's outcome would
          // otherwise survive into this one (finishedAt from 3 Oct did).
          finishedAt: FieldValue.delete(),
          closedAt: FieldValue.delete(),
          stalledItemIds: FieldValue.delete(),
        },
      }, { merge: true });
      items = items.filter((i) => !stopped.has(i.id));
    } else {
      logger.warn(
        "No Routine fire credentials available (no member binding and CLAUDE_ROUTINE_FIRE_URL/CLAUDE_ROUTINE_TOKEN not set) — skipping Routine fire for manual project notify request",
        { projectId: event.params.projectId }
      );
    }

    if (!items.length) return; // every ticket is stopped by a usage limit: nothing was assigned

    // Slack (or whatever NOTIFY_WEBHOOK_URL points at) is independent of
    // the fire above — posts (with a session link if one was resolved)
    // regardless of whether the fire succeeded, since "notify was
    // requested" is itself useful information even when the fire failed.
    const webhookUrl = NOTIFY_WEBHOOK_URL.value();
    if (webhookUrl) {
      // "Claude was assigned N items..." rather than "Notify Claude clicked
      // for..." — reads as a status report on what's happening, not a log
      // line about the click itself. Leads with the session link when one
      // resolved (the whole point of firing before posting, above); falls
      // back to a plain explanation when it didn't.
      const trackLine = sessionUrl
        ? `Click here to track their progress: ${sessionUrl}`
        : (fireUrl && token ? "(session link unavailable)" : "(Routine fire not configured — no Claude session started)");
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `Claude was assigned ${items.length} item${items.length === 1 ? "" : "s"} from the Backlog for "${projectName}". ${trackLine}`,
            projectId: event.params.projectId,
            projectName,
            itemCount: items.length,
            sessionUrl,
          }),
        });
        if (!res.ok) {
          logger.error("Notify webhook responded with a non-2xx status", {
            projectId: event.params.projectId,
            status: res.status,
            body: await res.text().catch(() => "<unreadable>"),
          });
        } else {
          logger.info("Notified webhook of Notify Claude click", {
            projectId: event.params.projectId,
            itemCount: items.length,
          });
        }
      } catch (err) {
        logger.error("Failed to call notify webhook", {
          projectId: event.params.projectId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      logger.warn("NOTIFY_WEBHOOK_URL is not set — skipping Slack notification for Notify Claude click", {
        projectId: event.params.projectId,
      });
    }
  }
);

// The board's "Notify Claude — Deploy" button (per-project header, shown
// only when a project has items Approved for Deployment) writes
// projects/{id}.deployNotifyRequestedAt, and this fires once on that write
// — same Slack-post-plus-Routine-fire shape as notifyOnProjectReadyForReview
// above, but for the opposite end of the pipeline: these items are already
// implemented, tested, and confirmed on their feature branches — nothing
// here should be investigated or re-implemented, only merged to main. See
// backlog-tracker/README.md for why the fire `text` says so explicitly
// rather than relying on the Routine's own shared prompt (which is written
// for a Backlog-shaped request) to infer that on its own.
// The fire endpoint rejects a body over 64 KiB with a bare 400. On 17 Oct 2026
// an 18-ticket train put every ticket's full `desc` in the DEPLOY REQUEST
// (~69 KB of item text) and no session started. The Deploy flow is told not
// to re-investigate items, so a line is id, type, title, commit and the
// carried-by note only; the session can read any card from Firestore.
const FIRE_TEXT_MAX_BYTES = 60 * 1024; // headroom under the endpoint's 64 KiB
const clip = (str, n) => (str.length > n ? `${str.slice(0, n)}…` : str);

function deployItemLine(i, idx, { compact = false } = {}) {
  const commit = i.deployCommit
    ? ` (commit ${i.deployCommit}${i.carriedByCommit ? `; no commit of its own — rides on ${i.carriedByItem ? `ticket ${i.carriedByItem}'s` : "a sibling's"} commit` : ""})`
    : "";
  const title = compact ? "" : ` ${clip(String(i.title || ""), 200)}`;
  return `${idx + 1}. [id: ${i.id}] [${i.type === "bug" ? "Bug" : "Feature"}]${title}${commit}`;
}

// The Deploy session's first action, in the fire text as well as in
// ROUTINE_INSTRUCTIONS.md. On 24 Dec 2026 a session worked for 26 minutes before
// its first heartbeat (it was only sent at step 3d) and was flagged as gone. The
// click's own time is there because a click no session answered is made again: a
// session that starts late must find out that the release is another one's now.
function deployHeartbeatLine(projectId, clickedAtIso) {
  return `HEARTBEAT, your first action, before any check: read projects/${projectId}.deployNotifyRequestedAt. This session was started for the Deploy to Main click of ${clickedAtIso}. If the field holds a later time, another Deploy session has this release: write nothing at all (not to the website, not to deployRoutine, not to a card) and stop. Otherwise PATCH projects/${projectId} with deployRoutine.heartbeatAt (timestampValue from \`date -u +%Y-%m-%dT%H:%M:%SZ\`, updateMask.fieldPaths=deployRoutine.heartbeatAt and no other field), then again at least every 10 minutes through every step, also while a long command runs. Read deployNotifyRequestedAt again before your first write to the website and before each ticket you apply, and stop the same way if it has changed. ROUTINE_INSTRUCTIONS.md, the Deploy flow, "First action".\n`;
}

// Returns {text} or {error} (an error names the size instead of letting the
// endpoint answer a bare 400). `build(itemLines)` assembles the full text.
function buildDeployFireText(items, build) {
  let text = build(items.map((i, idx) => deployItemLine(i, idx)).join("\n"));
  if (Buffer.byteLength(text) > FIRE_TEXT_MAX_BYTES) {
    text = build(items.map((i, idx) => deployItemLine(i, idx, { compact: true })).join("\n"));
  }
  const bytes = Buffer.byteLength(text);
  if (bytes > FIRE_TEXT_MAX_BYTES) {
    return { error: `Deploy request is ${bytes} bytes for ${items.length} items, over the ${FIRE_TEXT_MAX_BYTES}-byte limit for the Routine fire endpoint (64 KiB) — the project's routinePromptMd or the train itself is too large` };
  }
  return { text };
}

// A Deploy fire refused for a usage limit: kept as one (systemStatus/usageLimits),
// so builds on the same Claude account stop with the tag too, and said first in
// the project's error. "" when it is not a usage limit.
async function recordDeployLimit(db, { status, body, headers, account, now = Date.now() }) {
  const limit = usageLimits.limitFromFire({ status, body, headers, now });
  if (!limit) return "";
  try {
    const ref = db.collection("systemStatus").doc("usageLimits");
    const snap = await ref.get();
    for (const [id, cap] of Object.entries(usageLimits.capsFrom(limit, { account, source: "fire", prior: (snap.exists && snap.data().caps) || {}, now }))) {
      await ref.set({ caps: { [id]: cap } }, { mergeFields: [`caps.${id}`] });
    }
  } catch (err) {
    logger.error("Couldn't record a usage limit", { error: err instanceof Error ? err.message : String(err) });
  }
  return `Usage limit reached${limit.resetsAt ? `, lifts ${scheduleTime.formatSydney(limit.resetsAt)} Sydney time` : ""}. `;
}

exports.notifyOnProjectReadyToDeploy = onDocumentUpdated(
  { document: "projects/{projectId}", secrets: [NOTIFY_WEBHOOK_URL, CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.deployNotifyRequestedAt) {
      return;
    }
    const beforeMs = before?.deployNotifyRequestedAt?.toMillis?.() ?? 0;
    const afterMs = after.deployNotifyRequestedAt?.toMillis?.() ?? 0;
    if (afterMs <= beforeMs) {
      return;
    }

    const db = getFirestore();
    // A project in a release group (functions/release-groups.js) deploys the
    // group's shared train: its branch, and every member project's approved
    // tickets, so the Routine verifies the whole train it is about to merge.
    let trainProject = withReleaseGroup({ id: event.params.projectId, ...after }, []);
    if (after.releaseGroupId) {
      const groupSnap = await db.collection("releaseGroups").doc(String(after.releaseGroupId)).get();
      if (groupSnap.exists) trainProject = withReleaseGroup({ id: event.params.projectId, ...after }, [{ id: groupSnap.id, ...groupSnap.data() }]);
    }
    const items = [];
    for (const pid of trainProjectIdsOf(trainProject)) {
      const itemsSnap = await db.collection("backlogItems")
        .where("projectId", "==", pid)
        .where("status", "==", "ready-to-publish")
        .get();
      items.push(...itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }

    if (items.length === 0) {
      logger.info("Deploy notify requested but nothing is Approved for Deployment — nothing to notify or fire the Routine for", {
        projectId: event.params.projectId,
      });
      return;
    }

    const projectName = after.name || "A project";

    // Fire the Routine BEFORE posting to Slack — same reordering
    // notifyOnProjectReadyForReview above already does, and for the same
    // reason: post the Slack message after the session id has resolved so
    // it can carry a real "track their progress" link instead of going out
    // blind. This function used to post first (Slack, then fire), which
    // meant sessionUrl was always null by the time the message was built —
    // a "Notify Claude — Deploy clicked" line with no session link and no
    // indication of which items, ever (FWHlgviqZxearPMvE9G2).
    // A train carrying agent tickets deploys only under their owner's own
    // binding, and only when the owner clicked (functions/owner-firing.js).
    // Refused or unbound: nothing fires, and the button says why.
    const deployOwner = ownerFiring.planOwnedDeploy(items, { requesterEmail: after.deployNotifyRequestedByEmail });
    let ownerDeployCreds = null;
    if (deployOwner.mode === "owner") {
      ownerDeployCreds = await ownerRoutineCredentials(db, deployOwner.owner);
      if (!ownerDeployCreds) deployOwner.message = ownerFiring.ownerRefusalMessage("no-binding", deployOwner.owner);
    }
    if (deployOwner.mode === "refused" || (deployOwner.mode === "owner" && !ownerDeployCreds)) {
      logger.info("Deploy to Main not fired: owner-only firing", { projectId: event.params.projectId, owners: deployOwner.owners || [deployOwner.owner] });
      await db.collection("projects").doc(event.params.projectId).set({
        deployRoutine: { status: "error", firedAt: new Date(), sessionId: null, sessionUrl: null, itemCount: items.length, errorMessage: deployOwner.message, firedVia: "refused" },
      }, { merge: true });
      return;
    }
    const { fireUrl, token, via: routineCredVia } = ownerDeployCreds || await resolveProjectRoutineCredentials(
      db, event.params.projectId, after.deployNotifyRequestedByEmail, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value()
    );
    let sessionId = null;
    let sessionUrl = null;
    let fireError = null;
    let httpStatus = null;
    // The release as it was when this click was made: a click that no session
    // answers is made again only for exactly this one (train-lock.js, deployRetryPlan).
    const deployClickTrain = { clickAt: after.deployNotifyRequestedAt, key: cardState.deployTrainKey(items) };
    const account = usageLimits.accountKeyOf({ via: routineCredVia, email: ownerDeployCreds ? deployOwner.owner : after.deployNotifyRequestedByEmail, projectId: event.params.projectId });

    if (fireUrl && token) {
      // Deliberately data-only, same philosophy as notifyOnProjectReadyForReview
      // above: this used to also embed a full step-by-step "how to find/verify/
      // merge a PR" procedure directly in this string, duplicating (and, once
      // ROUTINE_INSTRUCTIONS.md was updated to fix a real bug in that
      // procedure, silently diverging from) the Deploy flow section of
      // ROUTINE_INSTRUCTIONS.md — the file every fired session's own bootstrap
      // prompt already fetches and is told to follow exactly. Two copies of
      // "how" can only ever go stale relative to each other; this function's
      // only job is "what" (which project, which items) and the `=== DEPLOY
      // REQUEST ===` marker ROUTINE_INSTRUCTIONS.md's own Deploy flow section
      // keys off of.
      // Since the deployment train there is no per-item branch or PR to
      // find: every ticket this project has built is a commit on ONE
      // integration branch, and deploying means merging that branch once.
      // The Routine's job is to verify the train, not to match N PRs.
      const trainLine = `Integration branch (the deployment train): ${trainProject.deployBranch || "(not set yet — this project has never built a ticket)"}\n` +
        (trainProject.releaseGroup
          ? `Release group: "${trainProject.releaseGroup.name}" — this project shares that one train with ${trainProject.releaseGroup.projectIds.filter((id) => id !== event.params.projectId).join(", ")}; the items below are every member project's, and the deploy merges them all as one PR.\n`
          : "");

      // Same per-project addendum mechanism as the Backlog notify fire above
      // (a project's own Docs page can hand the Routine extra context either
      // request should know, e.g. which branch/PR naming convention to expect).
      const projectPromptBlock = (after.routinePromptMd || "").trim()
        ? `=== PROJECT-SPECIFIC INSTRUCTIONS FOR "${projectName}" (from this project's Docs page) ===\n${after.routinePromptMd.trim()}\n=== END PROJECT-SPECIFIC INSTRUCTIONS ===\n\n`
        : "";

      // Same self-report mechanism as notifyOnProjectReadyForReview's own
      // selfReportHint above, targeting deployRoutine instead of notifyRoutine
      // — until this existed, the "Deploy to Main" button had nothing to read
      // an in-progress state from at all, so it looked identical whether a
      // deploy was actually running or hadn't been requested yet.
      const selfReportHint = `\n\nWhen you finish this run (whether you completed everything or stopped early on a blocker), PATCH projects/${event.params.projectId} with deployRoutine.status set to "done" (or "error" with an errorMessage, if you stopped early) and deployRoutine.finishedAt set to now — the board shows a working/spinning state on its Deploy to Main button until it sees this. Name the sub-fields in the update mask (updateMask.fieldPaths=deployRoutine.status&updateMask.fieldPaths=deployRoutine.finishedAt, plus deployRoutine.errorMessage if set) so the record's firedAt and sessionUrl are kept; do not PATCH the whole deployRoutine map. A "done" report IS the hand-over: the pipeline sets trainReady itself the moment it lands (onDeployRoutineSettled), so do not attempt the trainReady write.`;

      const skillsBlock = await phaseSkillsBlock(getFirestore(), "deploy", "DEPLOY", { projectId: event.params.projectId, projectName });

      // Tickets taken off the release after their WordPress side went live (the
      // pipeline's takeRefusedOff): this session puts those pages back first.
      let restoreLine = "";
      try {
        const snap = await db.collection("backlogItems").where("wordpressStep.status", "==", "restore").get();
        const left = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((i) => trainProjectIdsOf(trainProject).includes(i.projectId));
        if (left.length) restoreLine = `Still on the website from a ticket that was refused at deploy: ${left.map((i) => `${i.id} ("${clip(i.title || "", 80)}")`).join(", ")}. Put those pages back from their snapshots before you apply anything (step 3d, "Put back what a refused ticket left live").\n`;
      } catch (err) {
        logger.warn("Couldn't read which refused tickets are still on the website", { projectId: event.params.projectId, error: err.message });
      }

      const built = buildDeployFireText(items, (itemLines) =>
        `${projectPromptBlock}${skillsBlock}=== DEPLOY REQUEST for "${projectName}" (projectId: ${event.params.projectId}) on the Backlog Tracker & FAQs board ===\n` +
        trainLine + restoreLine + deployHeartbeatLine(event.params.projectId, new Date(afterMs).toISOString()) +
        `These ${items.length} item${items.length === 1 ? "" : "s"} are already implemented, tested, and confirmed "Approved for Deployment" (ready-to-publish). Do NOT investigate, re-implement, or re-test them — follow ROUTINE_INSTRUCTIONS.md's "Notify Claude — Deploy" flow section for exactly what to do with each one. The deploy no longer touches the help centre (that is audited once per release, when it goes live on AWS Marketplace). Item descriptions are not included; read any card from Firestore (backlogItems/<id>) if you need it.\n\n` +
        `Items:\n${itemLines}${ticketContext.SESSION_CONTEXT_LINE}${selfReportHint}${boardAccessBlock()}`);
      const text = built.text;
      if (built.error) {
        fireError = built.error;
        logger.error("Deploy request too large for the Routine fire endpoint", { projectId: event.params.projectId, error: built.error });
      }

      try {
        if (fireError) throw new Error(fireError);
        const res = await fetch(fireUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            "anthropic-beta": "experimental-cc-routine-2026-04-01",
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({ text }),
        });
        httpStatus = res.status ?? null;
        if (!res.ok) {
          const resBody = safeFireText(await res.text().catch(() => "<unreadable>"), { fireUrl, token });
          fireError = `${await recordDeployLimit(db, { status: res.status, body: resBody, headers: limitHeaders(res), account })}Routine fire endpoint responded with status ${res.status} (request ${Buffer.byteLength(text)} bytes): ${clip(resBody, 300)}`;
          logger.error("Routine fire endpoint responded with a non-2xx status for deploy request", {
            projectId: event.params.projectId,
            status: res.status,
            body: resBody,
          });
        } else {
          // Same response shape as notifyOnProjectReadyForReview's own fire
          // call above — see that function's comment for the research-preview
          // caveat on this field name.
          const body = await res.json().catch(() => null);
          sessionId = body?.claude_code_session_id || null;
          sessionUrl = sessionId ? `https://claude.ai/code/${sessionId}` : null;
          logger.info("Fired Claude Code Routine for deploy notify request", {
            projectId: event.params.projectId,
            itemCount: items.length,
            sessionId,
            firedVia: routineCredVia,
          });
        }
      } catch (err) {
        fireError = safeFireText(err instanceof Error ? err.message : String(err), { fireUrl, token });
        logger.error("Failed to call Routine fire endpoint for deploy notify request", {
          projectId: event.params.projectId,
          error: fireError,
        });
      }

      // Lets the board show a spinner (or a visible error) instead of the
      // Deploy to Main button just looking idle after a click — see
      // deployNotifyButtonHTML in public/js/app.js. Same stale-after-20-minutes
      // client fallback as notifyRoutine protects this from ever wedging.
      await getFirestore().collection("projects").doc(event.params.projectId).set({
        deployRoutine: {
          status: fireError ? "error" : "in-progress",
          firedAt: new Date(),
          sessionId,
          sessionUrl,
          itemCount: items.length,
          errorMessage: fireError,
          retry: null, // the last session's word on its own error, not this one's
          lastAppliedItemId: null, // nor is the last ticket an earlier session applied
          firedVia: routineCredVia,
          account, httpStatus,
        },
        deployClickTrain,
      }, { merge: true });
    } else {
      logger.warn(
        "No Routine fire credentials available (no member binding and CLAUDE_ROUTINE_FIRE_URL/CLAUDE_ROUTINE_TOKEN not set) — skipping Routine fire for deploy notify request",
        { projectId: event.params.projectId }
      );
      await db.collection("projects").doc(event.params.projectId).set({ deployClickTrain }, { merge: true });
    }

    // Slack (or whatever NOTIFY_WEBHOOK_URL points at) is independent of the
    // fire above — posts (with a session link if one was resolved) regardless
    // of whether the fire succeeded, same as notifyOnProjectReadyForReview's
    // own webhook post. Previously posted BEFORE the fire (so sessionUrl was
    // always null here) with a single bare "N items... will be merged" line
    // and no indication of which items — enriched per FWHlgviqZxearPMvE9G2 to
    // actually name each item (title, and its PR if one's already open, since
    // an Approved for Deployment item's fix was already pushed back at the
    // Backlog stage — see ROUTINE_INSTRUCTIONS.md) instead of only a count.
    const webhookUrl = NOTIFY_WEBHOOK_URL.value();
    if (webhookUrl) {
      const itemBullets = items
        .map((i) => `• ${i.title || i.desc || i.id}${i.prUrl ? ` (<${i.prUrl}|PR>)` : ""}`)
        .join("\n");
      const trackLine = sessionUrl
        ? `Click here to track their progress: ${sessionUrl}`
        : (fireUrl && token ? "(session link unavailable)" : "(Routine fire not configured — no Claude session started)");
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `Claude was asked to deploy ${items.length} item${items.length === 1 ? "" : "s"} Approved for Deployment for "${projectName}":\n${itemBullets}\n${trackLine}`,
            projectId: event.params.projectId,
            projectName,
            itemCount: items.length,
            itemTitles: items.map((i) => i.title || i.desc || i.id),
            sessionUrl,
          }),
        });
        if (!res.ok) {
          logger.error("Deploy notify webhook responded with a non-2xx status", {
            projectId: event.params.projectId,
            status: res.status,
            body: await res.text().catch(() => "<unreadable>"),
          });
        } else {
          logger.info("Notified webhook of Notify Claude — Deploy click", {
            projectId: event.params.projectId,
            itemCount: items.length,
          });
        }
      } catch (err) {
        logger.error("Failed to call notify webhook for deploy request", {
          projectId: event.params.projectId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      logger.warn("NOTIFY_WEBHOOK_URL is not set — skipping Slack notification for Notify Claude — Deploy click", {
        projectId: event.params.projectId,
      });
    }
  }
);

// The board's "Groom Backlog" column-header CTA (Backlog column, shown only
// when that project's Backlog is non-empty — see groomNotifyButtonHTML in
// public/js/app.js) writes projects/{id}.groomRequestedAt, and this fires
// once on that write — same webhook-post + Routine-fire shape as
// notifyOnProjectReadyForReview above (fire the Routine before posting, so a
// resolved session id/url can ride along in the Slack message), but for a
// narrower, read-mostly request: classify and summarize every item currently
// in Backlog (correct `category`, write a plain-language summary of what the
// ticket is asking for and what's still missing before it could be built) —
// it must NOT investigate code, write patchFiles, set patchReady, or change
// status on anything. See ROUTINE_INSTRUCTIONS.md's own "Groom Backlog" flow
// section (keyed off the `=== GROOM REQUEST ===` marker in the fire text
// below) for exactly what a fired session does with this.
exports.notifyOnProjectReadyForGrooming = onDocumentUpdated(
  { document: "projects/{projectId}", secrets: [NOTIFY_WEBHOOK_URL, CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.groomRequestedAt) {
      return;
    }
    // Same "only a genuinely new timestamp fires this" guard as
    // notifyOnProjectReadyForReview above — any other write to the project
    // doc also lands on this update handler.
    const beforeMs = before?.groomRequestedAt?.toMillis?.() ?? 0;
    const afterMs = after.groomRequestedAt?.toMillis?.() ?? 0;
    if (afterMs <= beforeMs) {
      return;
    }

    const db = getFirestore();

    // Same two-equality-filter query (needs no composite index) as
    // notifyOnProjectReadyForReview's own Backlog count above — the ticket's
    // own "when there's items in the backlog" gate.
    const itemsSnap = await db.collection("backlogItems")
      .where("projectId", "==", event.params.projectId)
      .where("status", "==", "backlog")
      .get();
    // Tickets waiting for their scheduled time are not in the Backlog column.
    let items = itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((i) => !scheduleTime.scheduleWaiting(i));

    if (items.length === 0) {
      logger.info("Groom requested but Backlog is empty — nothing to groom or fire the Routine for", {
        projectId: event.params.projectId,
      });
      return;
    }

    const projectName = after.name || "A project";

    // Other members' agent tickets stay out of this session, and the
    // clicker's own come along only through their personal binding
    // (functions/owner-firing.js); with any of theirs included the session
    // runs under that binding, never the shared token.
    const groomPlan = ownerFiring.planOwnedGroom(items, { requesterEmail: after.groomRequestedByEmail });
    let groomOwnerCreds = null;
    let groomNote = groomPlan.excluded.length ? `${groomPlan.excluded.length} agent ticket${groomPlan.excluded.length === 1 ? "" : "s"} owned by someone else left out.` : "";
    items = groomPlan.keep;
    if (groomPlan.ownOwned.length) {
      groomOwnerCreds = await ownerRoutineCredentials(db, ownerFiring.normEmail(after.groomRequestedByEmail));
      if (!groomOwnerCreds) {
        const own = new Set(groomPlan.ownOwned.map((i) => i.id));
        items = items.filter((i) => !own.has(i.id));
        groomNote = [groomNote, `Your ${own.size} agent ticket${own.size === 1 ? " was" : "s were"} left out: set up your personal Claude Routine in Settings → My Claude Routine.`].filter(Boolean).join(" ");
      }
    }
    if (items.length === 0) {
      await db.collection("projects").doc(event.params.projectId).set({
        groomRoutine: { status: "error", firedAt: new Date(), sessionId: null, sessionUrl: null, itemCount: 0, errorMessage: `Nothing groomed. ${groomNote}`.trim(), firedVia: "refused" },
      }, { merge: true });
      return;
    }

    const { fireUrl, token, via: routineCredVia } = groomOwnerCreds || await resolveRoutineCredentials(
      db, after.groomRequestedByEmail, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value()
    );
    let sessionId = null;
    let sessionUrl = null;
    let fireError = null;

    if (fireUrl && token) {
      // Full id/title/desc per item — model on notifyOnProjectReadyForReview's
      // own itemLines above — so the fired session has everything it needs to
      // classify/summarize without a second Firestore round-trip.
      const itemLines = items
        .map((i, idx) => `${idx + 1}. [id: ${i.id}] [${i.type === "bug" ? "Bug" : "Feature"}] ${i.title} — ${i.desc}`)
        .join("\n");

      // Same per-project override/addendum mechanism as the other two Routine
      // fires (see their own comments above) — a project's Docs page can hand
      // the Routine extra context this generic request wouldn't otherwise know.
      const projectPromptBlock = (after.routinePromptMd || "").trim()
        ? `=== PROJECT-SPECIFIC INSTRUCTIONS FOR "${projectName}" (from this project's Docs page) ===\n${after.routinePromptMd.trim()}\n=== END PROJECT-SPECIFIC INSTRUCTIONS ===\n\n`
        : "";

      const selfReportHint = `\n\nWhen you finish this run (whether you groomed every item or stopped early on a blocker), PATCH projects/${event.params.projectId} with groomRoutine.status set to "done" (or "error" with an errorMessage, if you stopped early) and groomRoutine.finishedAt set to now — the board shows a working/spinning state on its Groom Backlog button until it sees this.`;

      const text = `${projectPromptBlock}=== GROOM REQUEST for "${projectName}" (projectId: ${event.params.projectId}) on the Backlog Tracker & FAQs board ===\n` +
        `This is a classify-and-summarize-only request, not an investigate-and-fix one. Do NOT investigate code, do NOT write patchFiles, do NOT set patchReady, do NOT change status on any item — follow ROUTINE_INSTRUCTIONS.md's own "Groom Backlog" flow section for exactly what to write on each item instead.\n\n` +
        `${items.length} item${items.length === 1 ? "" : "s"} in Backlog:\n${itemLines}${selfReportHint}${boardAccessBlock()}`;

      try {
        const res = await fetch(fireUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            "anthropic-beta": "experimental-cc-routine-2026-04-01",
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) {
          fireError = `Routine fire endpoint responded with status ${res.status}`;
          logger.error("Routine fire endpoint responded with a non-2xx status for groom request", {
            projectId: event.params.projectId,
            status: res.status,
            body: await res.text().catch(() => "<unreadable>"),
          });
        } else {
          // Same response shape as the other two fires above — see
          // notifyOnProjectReadyForReview's own comment for the
          // research-preview caveat on this field name.
          const body = await res.json().catch(() => null);
          sessionId = body?.claude_code_session_id || null;
          sessionUrl = sessionId ? `https://claude.ai/code/${sessionId}` : null;
          logger.info("Fired Claude Code Routine for groom request", {
            projectId: event.params.projectId,
            itemCount: items.length,
            sessionId,
            firedVia: routineCredVia,
          });
        }
      } catch (err) {
        fireError = err instanceof Error ? err.message : String(err);
        logger.error("Failed to call Routine fire endpoint for groom request", {
          projectId: event.params.projectId,
          error: fireError,
        });
      }

      // Lets the board show a spinner (or a visible error) on its Groom
      // Backlog button instead of the click looking like a no-op — same
      // shape as notifyRoutine/deployRoutine above, read by
      // groomNotifyButtonHTML in public/js/app.js.
      await db.collection("projects").doc(event.params.projectId).set({
        groomRoutine: {
          status: fireError ? "error" : "in-progress",
          firedAt: new Date(),
          sessionId,
          sessionUrl,
          itemCount: items.length,
          errorMessage: fireError,
          // Agent tickets left out of this groom (owner-only firing), shown on hover.
          note: groomNote || null,
          firedVia: routineCredVia,
        },
      }, { merge: true });
    } else {
      logger.warn(
        "No Routine fire credentials available (no member binding and CLAUDE_ROUTINE_FIRE_URL/CLAUDE_ROUTINE_TOKEN not set) — skipping Routine fire for groom request",
        { projectId: event.params.projectId }
      );
    }

    const webhookUrl = NOTIFY_WEBHOOK_URL.value();
    if (webhookUrl) {
      const trackLine = sessionUrl
        ? `Click here to track their progress: ${sessionUrl}`
        : (fireUrl && token ? "(session link unavailable)" : "(Routine fire not configured — no Claude session started)");
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `Claude was asked to groom ${items.length} item${items.length === 1 ? "" : "s"} in the Backlog for "${projectName}" — classifying and summarizing only, no fixes. ${trackLine}`,
            projectId: event.params.projectId,
            projectName,
            itemCount: items.length,
            sessionUrl,
          }),
        });
        if (!res.ok) {
          logger.error("Groom notify webhook responded with a non-2xx status", {
            projectId: event.params.projectId,
            status: res.status,
            body: await res.text().catch(() => "<unreadable>"),
          });
        } else {
          logger.info("Notified webhook of Groom Backlog click", {
            projectId: event.params.projectId,
            itemCount: items.length,
          });
        }
      } catch (err) {
        logger.error("Failed to call notify webhook for groom request", {
          projectId: event.params.projectId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      logger.warn("NOTIFY_WEBHOOK_URL is not set — skipping Slack notification for Groom Backlog click", {
        projectId: event.params.projectId,
      });
    }
  }
);

// The board's "Review Batch" CTA (Ready for Testing column header — see
// reviewBatchButtonHTML in public/js/app.js) writes
// projects/{id}.reviewRequestedAt, and this fires once on that write. It is
// the post-build code-review gate: build -> Review Batch -> Approved for
// Deployment. Same Routine-fire shape as notifyOnProjectReadyForGrooming
// (shared or per-member Routine credentials, the same
// CLAUDE_ROUTINE_FIRE_URL / CLAUDE_ROUTINE_TOKEN), but the fire text tells
// the session to load the ph-reviewer skill. The press is the batch
// boundary: the batch is every ticket in this project that is built (on the
// train, in Ready for Testing) and not yet reviewed at this moment. See
// ROUTINE_INSTRUCTIONS.md's "Review Batch" flow (keyed off the
// `=== REVIEW REQUEST ===` marker below).
exports.notifyOnProjectReviewBatch = onDocumentUpdated(
  { document: "projects/{projectId}", secrets: [NOTIFY_WEBHOOK_URL, CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.reviewRequestedAt) {
      return;
    }
    const beforeMs = before?.reviewRequestedAt?.toMillis?.() ?? 0;
    const afterMs = after.reviewRequestedAt?.toMillis?.() ?? 0;
    if (afterMs <= beforeMs) {
      return;
    }

    const db = getFirestore();

    // Built but not yet reviewed: same rule as isUnreviewedBuild in app.js.
    // A single equality filter on projectId (no composite index needed);
    // the rest is filtered here.
    const itemsSnap = await db.collection("backlogItems")
      .where("projectId", "==", event.params.projectId)
      .get();
    // An Advanced ticket reviewed on anything but an Opus counts as not
    // reviewed (Flow 8/9, model-suggest.js → reviewNeedsOpus), and a Fable
    // ticket reviewed on anything but a Fable likewise (reviewNeedsFable).
    let items = itemsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((i) => i.status === "ready-for-testing" && i.deployCommit && !modelSuggest.reviewedForCommit(i));
    // An automatic review (Flow 8/9): the automation requested a review of
    // the tickets that need one without a click, and wrote which ones in
    // reviewScope with the same timestamp. A person's own Review Batch press
    // has a newer reviewRequestedAt, so it reviews the whole batch.
    const scope = after.reviewScope;
    const scopeMs = scope && scope.requestedAt && typeof scope.requestedAt.toMillis === "function" ? scope.requestedAt.toMillis() : NaN;
    const automatic = !!(scope && Array.isArray(scope.itemIds) && scope.itemIds.length && scopeMs === afterMs);
    if (automatic) {
      const wanted = new Set(scope.itemIds);
      items = items.filter((i) => wanted.has(i.id));
    }

    if (items.length === 0) {
      logger.info("Review requested but nothing is built and unreviewed — nothing to fire the Routine for", {
        projectId: event.params.projectId,
      });
      return;
    }

    const projectName = after.name || "A project";

    // Agent tickets are reviewed under their owner's own Claude account: one
    // session per owner on that owner's binding, never the clicker's or the
    // shared token; the untagged tickets are one session as before
    // (rFNYoDzDdDtQJpupDNpN, ownerSessionGroups above).
    const { groups, refused, refusedNote, firedVia: routineCredVia } = await ownerSessionGroups(
      db, items, after.reviewRequestedByEmail, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value(), event.params.projectId
    );
    await noteOwnerRefusals(db, refused, "Not reviewed", { projectId: event.params.projectId });
    const fireable = groups.filter((g) => g.fireUrl && g.token);
    let sessionId = null;
    let sessionUrl = null;
    let fireError = null;
    const sessions = [];

    const projectPromptBlock = (after.routinePromptMd || "").trim()
      ? `=== PROJECT-SPECIFIC INSTRUCTIONS FOR "${projectName}" (from this project's Docs page) ===\n${after.routinePromptMd.trim()}\n=== END PROJECT-SPECIFIC INSTRUCTIONS ===\n\n`
      : "";
    const selfReportHint = `\n\nWhen you finish this run (whether you reviewed every ticket or stopped early on a blocker), PATCH projects/${event.params.projectId} with reviewRoutine.status set to "done" (or "error" with an errorMessage, if you stopped early) and reviewRoutine.finishedAt set to now — the board shows a working/spinning state on its Review Batch button until it sees this.`;
    const reviewText = (batch, group) => {
      const itemLines = batch
        .map((i, idx) => `${idx + 1}. [id: ${i.id}] [${i.type === "bug" ? "Bug" : "Feature"}] ${i.title} — deployCommit ${i.deployCommit}${i.carriedByCommit ? " (rides on a sibling's commit)" : ""}${reviewModelTag(i)}${triage.reviewScopeLine(i) || stepResults.reviewStepsLine(i)}`)
        .join("\n");
      const ownerLine = group.owner
        ? `These are ${group.owner}'s agent tickets, so this session runs under their own Claude account. Review only the tickets listed here.\n\n`
        : (fireable.length > 1 ? `Agent tickets in this batch are reviewed by their owners' own sessions; review only the tickets listed here.\n\n` : "");
      return `${projectPromptBlock}=== REVIEW REQUEST for "${projectName}" (projectId: ${event.params.projectId}) on the Backlog Tracker & FAQs board ===\n` +
        `This is the post-build code-review gate, not an investigate-and-fix request. Load the ph-reviewer skill (skills/{skillId} where slug == "ph-reviewer") and follow ROUTINE_INSTRUCTIONS.md's own "Review Batch" flow section. Review the ${batch.length} ticket${batch.length === 1 ? "" : "s"} below together as one batch. This gate expects the most capable model (latest Claude Opus): state which model this session runs as in the review log and flag it there if it is a lesser one. Each ticket below carries its own Model requirement: a ticket marked Advanced is reviewed on Claude Opus only (delegate its review to an Opus subagent if this session is not Opus; if none is available, write reviewStatus "blocked" with reviewReason "model-unavailable: needs Claude Opus" and leave it unreviewed), a ticket marked Fable is reviewed on Claude Fable 5.2 only, the same way (its tag says how), and every reviewed ticket gets reviewedByModel set to the exact model id that reviewed it, as ROUTINE_INSTRUCTIONS.md → "Per-ticket model requirement" says. Test each ticket against its own Outcome and Test steps, check docs against code, and apply the bounce cap, all as set out in the Review Batch flow. Only a kick-back changes a ticket's status, exactly as that flow describes.\n\n` +
        ownerLine +
        (automatic ? `This review was requested automatically when these tickets landed (they are Advanced, or touch security or the release pipeline), before the Ready for Testing hand-off presents them. Review only the tickets listed here; a kick-back counts as a send-back.\n\n` : "") +
        `${batch.length} built, not-yet-reviewed ticket${batch.length === 1 ? "" : "s"} on ${after.deployBranch || "the integration branch"}:\n${itemLines}${ticketContext.SESSION_CONTEXT_LINE}${selfReportHint}${boardAccessBlock()}`;
    };

    for (const group of fireable) {
      const r = await fireRoutineSession(group.fireUrl, group.token, reviewText(group.items, group), {
        projectId: event.params.projectId, kind: "review", itemCount: group.items.length, firedVia: group.via,
      });
      sessions.push({ owner: group.owner, itemIds: group.items.map((i) => i.id), sessionId: r.sessionId, sessionUrl: r.sessionUrl, error: r.fireError, firedVia: group.via });
      if (!sessionId && r.sessionId) { sessionId = r.sessionId; sessionUrl = r.sessionUrl; }
      if (r.fireError && !fireError) fireError = r.fireError;
    }

    if (fireable.length || refused.length) {
      // Drives the spinner / visible error on the Review Batch button —
      // read by reviewBatchButtonHTML in public/js/app.js. In progress while
      // any session started; an error otherwise, with why.
      const anyStarted = sessions.some((x) => !x.error);
      await db.collection("projects").doc(event.params.projectId).set({
        reviewRoutine: {
          status: anyStarted ? "in-progress" : "error",
          firedAt: new Date(),
          sessionId,
          sessionUrl,
          itemCount: sessions.reduce((n, x) => n + (x.error ? 0 : x.itemIds.length), 0),
          errorMessage: [fireError, refusedNote || null].filter(Boolean).join(" ") || null,
          firedVia: routineCredVia,
          sessions,
        },
      }, { merge: true });
    }
    if (groups.some((g) => !(g.fireUrl && g.token))) {
      logger.warn(
        "No Routine fire credentials available (no member binding and CLAUDE_ROUTINE_FIRE_URL/CLAUDE_ROUTINE_TOKEN not set) — skipping Routine fire for review request",
        { projectId: event.params.projectId }
      );
    }
    const fireUrl = fireable.length ? fireable[0].fireUrl : null;
    const token = fireable.length ? fireable[0].token : null;

    const webhookUrl = NOTIFY_WEBHOOK_URL.value();
    if (webhookUrl) {
      const trackLine = (sessionUrl
        ? `Click here to track their progress: ${sessionUrl}${sessions.length > 1 ? ` (one of ${sessions.length} sessions: agent tickets run under their owners' own accounts)` : ""}`
        : (fireUrl && token ? "(session link unavailable)" : (refusedNote ? "(no Claude session started)" : "(Routine fire not configured — no Claude session started)")))
        + (refusedNote ? ` ${refusedNote}` : "");
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `Claude was asked to review a batch of ${items.length} built ticket${items.length === 1 ? "" : "s"} for "${projectName}" (ph-reviewer). ${trackLine}`,
            projectId: event.params.projectId,
            projectName,
            itemCount: items.length,
            sessionUrl,
          }),
        });
        if (!res.ok) {
          logger.error("Review notify webhook responded with a non-2xx status", {
            projectId: event.params.projectId,
            status: res.status,
            body: await res.text().catch(() => "<unreadable>"),
          });
        }
      } catch (err) {
        logger.error("Failed to call notify webhook for review request", {
          projectId: event.params.projectId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
);

// The advisor takes every send-back first (ugWwh1Mvgc0QqSA56lRn, 23 Dec 2026).
// run-backlog-automation.js writes projects/{id}.triageRequestedAt with
// triageScope {itemIds, requestedAt}, and this starts one session per ticket, so
// one hard case does not hold up the others: a decision is due in 5 minutes and
// the usual rebuild runs after 10 (functions/triage.js). A session that could
// not start says so on the card, and the automation stops waiting for it. No
// Slack post: it is a step inside the pipeline, not something to act on. See
// ROUTINE_INSTRUCTIONS.md's "The Triage flow".
exports.notifyOnProjectTriage = onDocumentUpdated(
  { document: "projects/{projectId}", timeoutSeconds: 300, secrets: [CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    const askedMs = after?.triageRequestedAt?.toMillis?.() ?? 0;
    if (!askedMs || askedMs <= (before?.triageRequestedAt?.toMillis?.() ?? 0)) return;
    const projectId = event.params.projectId;
    const db = getFirestore();
    const ids = Array.isArray(after.triageScope?.itemIds) ? after.triageScope.itemIds : [];
    const snaps = await Promise.all(ids.map((id) => db.collection("backlogItems").doc(id).get()));
    const items = ids.map((id, n) => ({ id, ...(snaps[n].exists ? snaps[n].data() : {}) })).filter((i) => triage.isOpen(i) && !triage.decisionOf(i));
    if (!items.length) return;

    // An agent ticket is triaged under its owner's own Claude account, as it is built and reviewed.
    const { groups, refused } = await ownerSessionGroups(db, items, null, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value(), projectId);
    const record = (item, fire) => db.collection("backlogItems").doc(item.id).set({ triage: { fire: { ...fire, at: new Date() } } }, { merge: true });
    for (const r of refused) await record(r.item, { error: r.message });
    const projectName = after.name || "A project";
    const prefix = (after.routinePromptMd || "").trim()
      ? `=== PROJECT-SPECIFIC INSTRUCTIONS FOR "${projectName}" (from this project's Docs page) ===\n${after.routinePromptMd.trim()}\n=== END PROJECT-SPECIFIC INSTRUCTIONS ===\n\n`
      : "";
    for (const group of groups) {
      for (const item of group.items) {
        if (!group.fireUrl || !group.token) { await record(item, { error: "no Claude Routine is set up to start it" }); continue; }
        const contextState = await ticketContext.readState(db, item.id).then((s) => (s && s.current) || "", () => "");
        const text = triage.fireText(item, { projectId, projectName, deployBranch: item.deployBranch || after.deployBranch || "", contextState, prefix, suffix: boardAccessBlock() });
        const r = await fireRoutineSession(group.fireUrl, group.token, text, { projectId, kind: "triage", itemCount: 1, firedVia: group.via });
        await record(item, r.fireError || !r.sessionId ? { error: r.fireError || "the Routine fire did not start a session" } : { sessionId: r.sessionId, sessionUrl: r.sessionUrl });
      }
    }
  }
);

// A built ticket's statements about other companies are checked before it goes to
// testing, by a session of their own (functions/fact-check.js; ROUTINE_INSTRUCTIONS.md
// → "The Fact Check flow"). The automation has read the pages and asks by writing
// projects/{id}.factCheckRequestedAt with factCheckScope {itemIds}; the
// outcome of each fire goes on the card's own record.
exports.notifyOnProjectFactCheck = onDocumentUpdated(
  { document: "projects/{projectId}", timeoutSeconds: 300, secrets: [CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    const askedMs = after?.factCheckRequestedAt?.toMillis?.() ?? 0;
    if (!askedMs || askedMs <= (before?.factCheckRequestedAt?.toMillis?.() ?? 0)) return;
    const projectId = event.params.projectId;
    const db = getFirestore();
    const ids = Array.isArray(after.factCheckScope?.itemIds) ? after.factCheckScope.itemIds : [];
    const snaps = await Promise.all(ids.map((id) => db.collection("backlogItems").doc(id).get()));
    const items = ids.map((id, n) => ({ id, ...(snaps[n].exists ? snaps[n].data() : {}) })).filter((i) => factCheck.isOpen(i) && !factCheck.resultOf(i));
    if (!items.length) return;
    // An agent ticket is checked under its owner's own Claude account, as it is built and reviewed.
    const { groups, refused } = await ownerSessionGroups(db, items, null, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value(), projectId);
    const record = (item, fire) => db.collection("backlogItems").doc(item.id).set({ factCheck: { fire: { ...fire, at: new Date() } } }, { merge: true });
    for (const r of refused) await record(r.item, { error: r.message });
    const projectName = after.name || "A project";
    for (const group of groups) {
      for (const item of group.items) {
        if (!group.fireUrl || !group.token) { await record(item, { error: "no Claude Routine is set up to start it" }); continue; }
        const text = factCheck.fireText(item, { projectId, projectName, pages: item.factCheck.pages || [], suffix: boardAccessBlock() });
        const r = await fireRoutineSession(group.fireUrl, group.token, text, { projectId, kind: "fact-check", itemCount: 1, firedVia: group.via });
        await record(item, r.fireError || !r.sessionId ? { error: r.fireError || "the Routine fire did not start a session" } : { sessionId: r.sessionId, sessionUrl: r.sessionUrl });
      }
    }
  }
);

// Reads one vendor page for a session whose own network settings refuse it
// (functions/source-pages.js has the limits; scripts/source-read.js asks). The
// request is a document only the automation user may create (firestore.rules), so
// there is no public address to call. It answers once, on the same document.
exports.onSourceReadRequested = onDocumentWritten(
  { document: "sourceReads/{readId}", timeoutSeconds: 60, maxInstances: 5 },
  async (event) => {
    const after = event.data?.after?.data();
    if (!after || after.result) return;
    const { text, ...rest } = await require("./source-pages").readSourcePage(after.url);
    logger.info("Source page read", { readId: event.params.readId, url: rest.url, outcome: rest.outcome, status: rest.status, reason: rest.reason });
    await event.data.after.ref.set({ result: { ...rest, text }, readAt: FieldValue.serverTimestamp() }, { merge: true });
  }
);

// The board's "Run E2E" button (project header — see e2eButtonHTML in
// public/js/app.js) writes projects/{id}.e2eRequestedAt plus
// e2eRequestedMode ("quick" | "full" | "journey"), and this fires once on
// that write. Same Routine-fire shape as notifyOnProjectReviewBatch; the
// session runs backlog-tracker/scripts/e2e-run.mjs (the same script CI
// calls) and the result lands on projects/{id}.e2eStatus, which drives the
// header chip. See ROUTINE_INSTRUCTIONS.md's "Run E2E" flow.
exports.notifyOnProjectRunE2E = onDocumentUpdated(
  { document: "projects/{projectId}", secrets: [CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.e2eRequestedAt) return;
    const beforeMs = before?.e2eRequestedAt?.toMillis?.() ?? 0;
    const afterMs = after.e2eRequestedAt?.toMillis?.() ?? 0;
    if (afterMs <= beforeMs) return;

    const mode = ["quick", "full", "journey"].includes(after.e2eRequestedMode) ? after.e2eRequestedMode : "quick";
    const folder = after.repoFolder || (after.deployBranch || "").replace(/^deploy\//, "") || null;
    const db = getFirestore();
    const projectName = after.name || "A project";
    const projectId = event.params.projectId;

    const { fireUrl, token, via } = await resolveRoutineCredentials(
      db, after.e2eRequestedByEmail, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value()
    );
    if (!(fireUrl && token)) {
      logger.warn("No Routine fire credentials available — skipping Routine fire for Run E2E", { projectId });
      await db.collection("projects").doc(projectId).set({
        e2eRoutine: { status: "error", firedAt: new Date(), errorMessage: "No Routine credentials configured", mode },
      }, { merge: true });
      return;
    }

    const selfReportHint = `\n\nWhen you finish this run (whether the suites passed, failed or you stopped early on a blocker), PATCH projects/${projectId} with e2eRoutine.status set to "done" (or "error" with an errorMessage) and e2eRoutine.finishedAt set to now — the board shows a spinner on its Run E2E button until it sees this. Also PATCH e2eStatus as the instructions describe.`;
    const text = `=== E2E REQUEST for "${projectName}" (projectId: ${projectId}) on the Backlog Tracker & FAQs board ===\n` +
      `This is a test run, not an investigate-and-fix request. Follow ROUTINE_INSTRUCTIONS.md's "Run E2E" flow section. Mode: ${mode}. Project folder: ${folder || "(none set — stop and report)"}. Build nothing, change no ticket's status, and set no patchReady.${selfReportHint}${boardAccessBlock()}`;

    let sessionId = null;
    let fireError = null;
    try {
      const res = await fetch(fireUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
          "anthropic-beta": "experimental-cc-routine-2026-04-01",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        fireError = `Routine fire endpoint responded with status ${res.status}`;
        logger.error("Routine fire endpoint non-2xx for Run E2E", { projectId, status: res.status });
      } else {
        const body = await res.json().catch(() => null);
        sessionId = body?.claude_code_session_id || null;
        logger.info("Fired Claude Code Routine for Run E2E", { projectId, mode, sessionId, firedVia: via });
      }
    } catch (err) {
      fireError = err instanceof Error ? err.message : String(err);
      logger.error("Failed to call Routine fire endpoint for Run E2E", { projectId, error: fireError });
    }

    await db.collection("projects").doc(projectId).set({
      e2eRoutine: {
        status: fireError ? "error" : "in-progress",
        firedAt: new Date(),
        mode,
        sessionId,
        sessionUrl: sessionId ? `https://claude.ai/code/${sessionId}` : null,
        errorMessage: fireError,
        firedVia: via,
      },
    }, { merge: true });
  }
);

// The board's "Approved for Deployment" project action (see deployToFeature() in
// public/js/app.js) writes projects/{id}.deployToFeatureRequestedAt (plus
// deployToFeatureItemTitles), and this fires once on that write to post a
// Slack confirmation. Deliberately the odd one out among the three notify
// functions in this file: it never fires the Routine, because there's no
// AI work to do here — the feature branch and PR for every item involved
// already exist (created automatically back at the Backlog stage); this
// action only advances the board's own status once a human has confirmed
// testing. But deployToFeature() is a silent, one-round-trip client write
// with no in-progress state to watch (unlike Ready for Dev/Deploy to Main,
// which both spin on a Routine session) — without this, a click could
// easily look like it did nothing at all, which is exactly what happened
// in production before this existed.
exports.notifyOnItemsDeployedToFeature = onDocumentUpdated(
  { document: "projects/{projectId}", secrets: [NOTIFY_WEBHOOK_URL] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.deployToFeatureRequestedAt) {
      return;
    }
    const beforeMs = before?.deployToFeatureRequestedAt?.toMillis?.() ?? 0;
    const afterMs = after.deployToFeatureRequestedAt?.toMillis?.() ?? 0;
    if (afterMs <= beforeMs) {
      return;
    }

    const webhookUrl = NOTIFY_WEBHOOK_URL.value();
    if (!webhookUrl) {
      logger.warn(
        "NOTIFY_WEBHOOK_URL is not set — skipping Slack notification for Approved for Deployment",
        { projectId: event.params.projectId }
      );
      return;
    }

    const projectName = after.name || "A project";
    const titles = Array.isArray(after.deployToFeatureItemTitles) ? after.deployToFeatureItemTitles : [];
    const text = `${projectName}: ${titles.length} item${titles.length === 1 ? "" : "s"} approved for deployment` +
      (titles.length ? `:\n${titles.map((t) => `• ${t}`).join("\n")}` : ".") +
      ` No new GitHub push happened — each item's code was already on its own feature branch from the Backlog stage.`;

    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, projectId: event.params.projectId, projectName, itemTitles: titles }),
      });
      if (!res.ok) {
        logger.error("Approved for Deployment notify webhook responded with a non-2xx status", {
          projectId: event.params.projectId,
          status: res.status,
          body: await res.text().catch(() => "<unreadable>"),
        });
        return;
      }
      logger.info("Notified webhook of Approved for Deployment click", {
        projectId: event.params.projectId,
        itemCount: titles.length,
      });
    } catch (err) {
      logger.error("Failed to call notify webhook for Approved for Deployment", {
        projectId: event.params.projectId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
);

// ── Ready for Testing hand-off (30 Sep 2026) ────────────────────────────────
// run-backlog-automation.js writes projects/{id}.readyForTestingNotifyRequestedAt
// (with readyForTestingNotifyItemIds and readyForTestingNotifyRequestedByEmail)
// once per run per project, the moment it has landed one or more tickets in
// Ready for Testing. This fires once on that write: a Claude session whose
// only job is to PRESENT the column to the person — ROUTINE_INSTRUCTIONS.md's
// "Ready for Testing" flow keys off the `=== READY FOR TESTING` marker. Where
// the Routine has the PH Agent Console connector attached, that session calls
// the board's get_ready_for_testing_board MCP App and a host that renders MCP
// Apps shows the tickets as cards inline; otherwise it presents them as text.
// Either way the person sees what just landed without asking for it — the
// "trigger" half of the composable UI tickets (ZXmW4lHMKpQRlarlwK7z /
// f1yOqE2Sx2q8D7MSvfDu), which shipped a view but nothing that ever showed it.
//
// Same shape as the notify functions above — resolveRoutineCredentials, fire,
// Slack, a *Routine record on the project — and deliberately data-only text:
// the "how" lives in ROUTINE_INSTRUCTIONS.md.
function stampMs(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? ms : 0;
}

async function fireRoutineSession(fireUrl, token, text, logContext) {
  try {
    const res = await fetch(fireUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      logger.error("Routine fire endpoint responded with a non-2xx status", {
        ...logContext, status: res.status, body: await res.text().catch(() => "<unreadable>"),
      });
      return { sessionId: null, sessionUrl: null, fireError: `Routine fire endpoint responded with status ${res.status}` };
    }
    const body = await res.json().catch(() => null);
    const sessionId = body?.claude_code_session_id || null;
    logger.info("Fired Claude Code Routine", { ...logContext, sessionId });
    return { sessionId, sessionUrl: sessionId ? `https://claude.ai/code/${sessionId}` : null, fireError: null };
  } catch (err) {
    const fireError = err instanceof Error ? err.message : String(err);
    logger.error("Failed to call Routine fire endpoint", { ...logContext, error: fireError });
    return { sessionId: null, sessionUrl: null, fireError };
  }
}

// What a landed card is still waiting on, read from the fields the automation
// keeps on it: trainTest (the card's own test run) and previewState (whether
// its test link has been rebuilt to include it). Used by the Ready for Testing
// fire text and Slack post (19 Oct 2026).
function handOffTestsState(i) {
  const tt = i.trainTest;
  if (!tt || (i.deployCommit && tt.sha !== i.deployCommit)) return { key: "not-run", long: "Tests: not run", short: "tests not run" };
  if (tt.state === "passed") return { key: "passed", long: "Tests: passed", short: "tests passed" };
  if (tt.state === "failed") {
    const w = (Array.isArray(tt.workflows) ? tt.workflows : []).find((x) => x && x.state === "failed" && x.runUrl);
    return { key: "failed", long: `Tests: failed${w ? ` — ${w.runUrl}` : ""}`, short: "tests failed" };
  }
  if (tt.state === "running" || tt.state === "starting") return { key: "running", long: "Tests: still running", short: "tests still running" };
  if (tt.state === "not-applicable") return { key: "none", long: "Tests: none needed for these files", short: "no tests needed" };
  return { key: "not-run", long: "Tests: not run", short: "tests not run" };
}
function handOffLinkState(i) {
  if (i.previewState === "rebuilding") return { key: "rebuilding", long: "Test link: still rebuilding — don't test it yet", short: "link still rebuilding" };
  const built = String(i.previewBuiltFrom || i.previewSha || "").slice(0, 7);
  if (i.previewState === "stale") return { key: "stale", long: "Test link: rebuild is overdue — it may show the previous build", short: "link may be stale" };
  return { key: "ready", long: `Test link: ready${built ? ` (build of ${built})` : ""}`, short: "link ready" };
}

exports.notifyOnItemsReadyForTesting = onDocumentUpdated(
  { document: "projects/{projectId}", secrets: [NOTIFY_WEBHOOK_URL, CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after?.readyForTestingNotifyRequestedAt) return;
    // Only a genuinely new stamp fires — the readyForTestingRoutine write
    // below re-triggers this handler with the same stamp, and so does every
    // other edit to the project doc.
    if (stampMs(after.readyForTestingNotifyRequestedAt) <= stampMs(before?.readyForTestingNotifyRequestedAt)) return;

    const db = getFirestore();
    const projectId = event.params.projectId;
    const projectName = after.name || "A project";
    const origin = `https://${process.env.GCLOUD_PROJECT || "backlog-tracker-e4ed2"}.web.app`;

    // Re-read each card: only what is STILL in Ready for Testing on this
    // project is presented (a card approved or failed in the meantime is not).
    const wantedIds = (Array.isArray(after.readyForTestingNotifyItemIds) ? after.readyForTestingNotifyItemIds : [])
      .filter((id) => typeof id === "string" && id).slice(0, 50);
    const items = [];
    for (const id of wantedIds) {
      const snap = await db.collection("backlogItems").doc(id).get().catch(() => null);
      if (!snap || !snap.exists) continue;
      const d = snap.data() || {};
      if (d.status !== "ready-for-testing" || d.projectId !== projectId) continue;
      items.push({ id, ...d });
    }
    if (!items.length) {
      logger.info("Ready for Testing presentation requested but none of the named cards is still in Ready for Testing — nothing to present", { projectId, wantedIds });
      return;
    }

    // Agent tickets are presented under their owner's own Claude account: one
    // session per owner on that owner's binding, never the clicker's or the
    // shared token; the untagged tickets are one session as before
    // (rFNYoDzDdDtQJpupDNpN, ownerSessionGroups above).
    const { groups, refused, refusedNote, firedVia: routineCredVia } = await ownerSessionGroups(
      db, items, after.readyForTestingNotifyRequestedByEmail, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value(), projectId
    );
    await noteOwnerRefusals(db, refused, "Not presented", { projectId });
    let sessionId = null;
    let sessionUrl = null;
    let fireError = null;
    const sessions = [];
    const presentText = (batch, group, groupCount) => {
      const itemLines = batch.map((i, idx) => {
        const summary = String(i.testSummary || i.desc || "").replace(/\s+/g, " ").trim();
        return `${idx + 1}. [id: ${i.id}] [${i.type === "bug" ? "Bug" : "Feature"}] ${i.title || "(untitled)"}` +
          `\n   Test link: ${i.previewUrl || "(none yet)"}` +
          `\n   ${handOffTestsState(i).long}` +
          `\n   ${handOffLinkState(i).long}` +
          (i.testVersion ? `\n   Test version: v${i.testVersion}` : "") +
          `\n   Ticket: ${origin}/#item-${i.id}` +
          `\n   ${summary.slice(0, 600)}${summary.length > 600 ? "…" : ""}`;
      }).join("\n");
      const ownerLine = group.owner
        ? `These are ${group.owner}'s agent tickets, so this session runs under their own Claude account; present only these.\n\n`
        : (groupCount > 1 ? "Agent tickets that landed with these are presented by their owners' own sessions; present only these.\n\n" : "");
      const selfReportHint = `\n\nWhen you have presented the column (or if you had to stop early), PATCH projects/${projectId} with readyForTestingRoutine.status set to "done" (or "error" with an errorMessage) and readyForTestingRoutine.finishedAt set to now.`;
      return `=== READY FOR TESTING for "${projectName}" (projectId: ${projectId}) on the Backlog Tracker & FAQs board ===\n` +
        `The pipeline just landed ${batch.length} ticket${batch.length === 1 ? "" : "s"} in this project's Ready for Testing column` +
        `${after.deployBranch ? ` (integration branch ${after.deployBranch})` : ""}. ` +
        `Your only job in this run is to PRESENT that column to the person so they can review it — follow ROUTINE_INSTRUCTIONS.md's "Ready for Testing" flow section. ` +
        `Do NOT investigate, build, re-test, approve, reject or move anything.\n\n` +
        ownerLine +
        `Items:\n${itemLines}${selfReportHint}${boardAccessBlock()}`;
    };

    for (const group of groups) {
      if (!(group.fireUrl && group.token)) {
        const msg = "Routine fire not configured (no member binding and CLAUDE_ROUTINE_FIRE_URL/CLAUDE_ROUTINE_TOKEN not set)";
        logger.warn("No Routine fire credentials available — skipping the Ready for Testing presentation session", { projectId });
        sessions.push({ owner: group.owner, itemIds: group.items.map((i) => i.id), sessionId: null, sessionUrl: null, error: msg, firedVia: group.via });
        if (!fireError) fireError = msg;
        continue;
      }
      const r = await fireRoutineSession(group.fireUrl, group.token, presentText(group.items, group, groups.length), {
        projectId, kind: "ready-for-testing", itemCount: group.items.length, firedVia: group.via,
      });
      sessions.push({ owner: group.owner, itemIds: group.items.map((i) => i.id), sessionId: r.sessionId, sessionUrl: r.sessionUrl, error: r.fireError, firedVia: group.via });
      if (!sessionId && r.sessionId) { sessionId = r.sessionId; sessionUrl = r.sessionUrl; }
      if (r.fireError && !fireError) fireError = r.fireError;
    }
    const anyStarted = sessions.some((x) => !x.error);

    // Same record the other fires keep (notifyRoutine/deployRoutine/...):
    // which session is presenting, or why none is. sessions[] lists each one
    // when agent tickets split the presentation by owner.
    await db.collection("projects").doc(projectId).set({
      readyForTestingRoutine: {
        status: anyStarted ? "in-progress" : "error",
        firedAt: new Date(),
        sessionId,
        sessionUrl,
        itemCount: items.length,
        sentItemIds: sessions.flatMap((x) => x.itemIds),
        errorMessage: [fireError, refusedNote || null].filter(Boolean).join(" ") || null,
        firedVia: routineCredVia,
        sessions,
      },
    }, { merge: true });

    const webhookUrl = NOTIFY_WEBHOOK_URL.value();
    if (webhookUrl) {
      const lines = items.map((i) => `• ${i.title || i.id}${i.previewUrl ? ` — ${i.previewUrl}` : ""} — ${handOffTestsState(i).short}, ${handOffLinkState(i).short}`).join("\n");
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `${items.length} ticket${items.length === 1 ? "" : "s"} landed in Ready for Testing for "${projectName}"` +
              `${sessionUrl ? ` — review them here: ${sessionUrl}` : ""}\n${lines}`,
            projectId, projectName, itemCount: items.length, sessionUrl,
          }),
        });
        if (!res.ok) {
          logger.error("Ready for Testing notify webhook responded with a non-2xx status", {
            projectId, status: res.status, body: await res.text().catch(() => "<unreadable>"),
          });
        }
      } catch (err) {
        logger.error("Failed to call notify webhook for Ready for Testing", {
          projectId, error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
);

// Help-centre updates are no longer part of the per-ticket flow (2 Nov 2026,
// ticket oGRC10ZobaV4BBkLC16X): a ticket reaching Merged to Main neither
// promotes nor flags FAQ articles. Customers only get a feature when its
// release is live on AWS Marketplace, so the help centre is audited once per
// release, after its documentation is approved — see functions/release-help.js
// and "Release audit" in REQUIREMENTS.md.

// ── Proposed FAQ revisions: approve + merge ⇒ go live ─────────────────────
// The Deploy-flow Routine parks a corrected article as faqArticles/{id}.
// pendingRevision {title, summary, bodyMd, keywords?, docType?, reason,
// sourceItemIds, reviewStatus: "awaiting-review", isNew?} and sets
// needsReview. A reviewer approves it in FAQ Management (reviewStatus ->
// "approved"). Two events can be the last one to happen — the approval, or
// the final source ticket reaching published-live — so both call this.
// Promotion copies the proposal into the live fields, keeps what it replaced
// under previousRevision (one-click revert in the console), clears the
// proposal and the flag, and publishes a proposal-created draft. The
// hourly FAQ export (faq-content.yml) then carries it to the static site.
async function promoteFaqRevisionIfReady(db, articleRef, why) {
  // Internal content is never published, whoever approved it (source-guard.js).
  const guard = await sourceGuard.loadContext(db);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(articleRef);
    if (!snap.exists) return;
    const a = snap.data();
    const rev = a.pendingRevision;
    if (!rev || rev.reviewStatus !== "approved") return;
    const internal = sourceGuard.articleReason(guard, a, { pending: true });
    if (internal) {
      tx.set(articleRef, { pendingRevision: { ...rev, reviewStatus: "awaiting-review", refused: sourceGuard.refusal("This article", internal) }, needsReview: true }, { merge: true });
      logger.warn("FAQ revision not published: internal content", { articleId: articleRef.id, reason: internal });
      return;
    }

    // A release's proposals go live together, by the owner's one approval (release-help.js); the
    // rules refuse approving one by itself, and this does too.
    if (rev.sourceReleaseId) {
      tx.set(articleRef, { pendingRevision: { ...rev, reviewStatus: "awaiting-review" } }, { merge: true });
      logger.warn("FAQ revision not published by itself: it belongs to a release", { articleId: articleRef.id, sourceReleaseId: rev.sourceReleaseId });
      return;
    }
    // Any other proposal: approval is the only gate (the per-ticket wait was removed 2 Nov 2026).
    tx.set(articleRef, promotedFields(a, rev, new Date()), { merge: true });
    logger.info("Promoted approved FAQ revision to live", { articleId: articleRef.id, why });
  });
}

exports.onFaqArticleRevisionApproved = onDocumentUpdated(
  "faqArticles/{articleId}",
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;
    const wasApproved = before.pendingRevision && before.pendingRevision.reviewStatus === "approved";
    const isApproved = after.pendingRevision && after.pendingRevision.reviewStatus === "approved";
    if (!isApproved || wasApproved) return;
    await promoteFaqRevisionIfReady(getFirestore(), event.data.after.ref, "revision approved in FAQ Management");
  }
);

// ── Release go-live and Complete project (functions/go-live.js) ───────────
// goLiveRuns/{runId}: "requested" fires the writing session, "written" checks
// what it saved and only then moves the projects to Released or Completed.
// The pipeline's own write every few minutes picks up a session gone silent
// and, once a day, checks the published Help Centre for internal content.
//
// Its help articles are the second step (functions/release-help.js): releaseAudits/{releaseId}
// starts when the documentation is approved, never at the Go live click (28 Dec 2026).
const goLiveHelpers = (db) => ({
  fetch: (url, opts) => fetch(url, opts),
  skills: () => phaseSkillsBlock(db, "deploy", "DEPLOY"),
  searchGaps: async () => {
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);
    const snap = await db.collection("helpSearchLog").where("at", ">=", since).orderBy("at", "desc").limit(2000).get();
    return zeroResultQueries(snap.docs.map((d) => d.data()));
  },
  fire: async (body, email) => {
    const { fireUrl, token } = await resolveRoutineCredentials(db, email, CLAUDE_ROUTINE_FIRE_URL.value(), CLAUDE_ROUTINE_TOKEN.value());
    if (!fireUrl || !token) return { fireError: "no Routine is configured" };
    return fireRoutineSession(fireUrl, token, `${body}${boardAccessBlock()}`, { goLive: true });
  },
});
const GO_LIVE_OPTS = { secrets: [CLAUDE_ROUTINE_FIRE_URL, CLAUDE_ROUTINE_TOKEN, BOARD_API_KEY], timeoutSeconds: 120 };
exports.onGoLiveRunWritten = onDocumentWritten({ document: "goLiveRuns/{runId}", ...GO_LIVE_OPTS }, async (event) => {
  const db = getFirestore();
  const before = event.data?.before?.exists ? event.data.before.data() : null, after = event.data?.after?.exists ? event.data.after.data() : null;
  try {
    await goLive.onRunWritten(db, event.params.runId, before, after, goLiveHelpers(db));
  } catch (err) { logger.error("go-live run failed", { runId: event.params.runId, error: String((err && err.stack) || err) }); }
  try { await releaseHelp.onDocsApproved(db, before, after); } catch (err) { logger.error("release help could not start", { runId: event.params.runId, error: String((err && err.stack) || err) }); }
});
exports.onReleaseAuditWritten = onDocumentWritten({ document: "releaseAudits/{releaseId}", ...GO_LIVE_OPTS, timeoutSeconds: 540, memory: "512MiB" }, async (event) => {
  const db = getFirestore();
  const before = event.data?.before?.exists ? event.data.before.data() : null, after = event.data?.after?.exists ? event.data.after.data() : null;
  try { await releaseHelp.onAuditWritten(db, event.params.releaseId, before, after, goLiveHelpers(db)); } catch (err) { logger.error("release help failed", { releaseId: event.params.releaseId, error: String((err && err.stack) || err) }); }
});
exports.sweepGoLiveOnPipelineRun = onDocumentWritten({ document: "systemStatus/pipeline", ...GO_LIVE_OPTS, maxInstances: 1 }, async () => {
  const db = getFirestore();
  try { await goLive.sweep(db, goLiveHelpers(db)); } catch (err) { logger.error("go-live sweep failed", { error: String((err && err.message) || err) }); }
  try { await releaseHelp.sweep(db, goLiveHelpers(db)); } catch (err) { logger.error("release help sweep failed", { error: String((err && err.message) || err) }); }
  try {
    const scan = await sourceGuard.runScanIfDue(db);
    if (scan.found && scan.found.length) logger.warn("internal content in published help articles", { found: scan.found });
  } catch (err) { logger.error("help centre internal content check failed", { error: String((err && err.message) || err) }); }
});

// The daily company brief (company-brief.js, vBrNRAbbORadifxK5f79): the first of these writes at or
// after 5:00am Sydney writes the day's brief; every other call costs one read or two. The hourly
// aceToGa4 call below asks as well. It never throws. The page and the MCP tool read it in mcp-server.js.
function companyBriefJob() {
  return require("./company-brief").createCompanyBrief({ db: getFirestore(), logger, ownerEmail: () => require("./site-questions-review").ownerEmail(), refreshAliases: () => require("./identity").refresh(getFirestore()) });
}
exports.writeCompanyBrief = onDocumentWritten({ document: "systemStatus/pipeline", timeoutSeconds: 300, memory: "1GiB", maxInstances: 1, concurrency: 1 }, async () => {
  const out = await companyBriefJob().runIfDue();
  if (!out.skipped) logger.info("company brief", out);
});

// The capability register (capability-register.js, E3rvDXWRIill46CFC5X6): what is delivered, in
// progress and planned per project, for agents and Aidan. A job of its own on the automation's
// systemStatus/pipeline write, which comes after a deploy has settled: no release step calls it or
// waits for it, it stands back while a deploy runs, and run() never throws. One at a time.
const CAPABILITY_ANTHROPIC_KEY = defineSecret("ANTHROPIC_API_KEY");
const CAPABILITY_ANTHROPIC_WORKSPACE = defineSecret("ANTHROPIC_WORKSPACE_ID");
exports.updateCapabilityRegister = onDocumentWritten({ document: "systemStatus/pipeline", secrets: [CAPABILITY_ANTHROPIC_KEY, CAPABILITY_ANTHROPIC_WORKSPACE], timeoutSeconds: 300, memory: "1GiB", maxInstances: 1, concurrency: 1 }, async () => {
  const { createCapabilityRegister, modelSorter } = require("./capability-register");
  const sort = modelSorter({ apiKey: () => CAPABILITY_ANTHROPIC_KEY.value(), workspaceId: () => CAPABILITY_ANTHROPIC_WORKSPACE.value() });
  const out = await createCapabilityRegister({ db: getFirestore(), sort, logger }).run();
  if (!out.skipped) logger.info("capability register", out);
});

// ── Wake backlog-automation.yml immediately ──────────────────────────────
// backlog-automation.yml is what turns a Routine's finished work into a
// commit on its project's integration branch (backlogItems.patchReady),
// takes a rejected ticket's commits back off it
// (backlogItems.revertRequested), and merges the whole train to main
// (projects.trainReady). It polls every 2 minutes —
// except GitHub throttles scheduled workflows well past their nominal
// interval under load: the gaps measured on 12 September 2026 were 07:36,
// 07:42, 07:49, 07:55, 08:06, 08:25. One patch-ready item waited about 10
// minutes for its PR and one merge-ready item about 12 for its merge, which
// was most of the wall-clock time in the entire workflow — the Claude
// session that did the actual work was never the slow part.
//
// So: the instant any of those flags turns true, dispatch the workflow
// directly (see dispatchBacklogAutomation below, shared with the
// project-level trigger).
// The schedule stays exactly as it is, as the safety net for whenever this
// token is missing or the dispatch call fails — this only ever makes the
// job run sooner, never instead.
//
// onDocumentWritten rather than onDocumentUpdated because an item can be
// created with patchReady already set (a Routine writing a finished patch
// straight onto a new card), and an update trigger never sees that.
exports.onBacklogItemReadyForAutomation = onDocumentWritten(
  { document: "backlogItems/{itemId}", secrets: [GH_DISPATCH_TOKEN] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after) {
      return;
    }
    // Only a false/absent -> true transition. Every other write to the item
    // lands here too, including the automation's own write clearing the flag
    // again once it has acted — which is also what stops this from looping:
    // that write takes the flag true -> false, which is not a transition
    // this reacts to.
    const turnedOn = (field) => after[field] === true && before?.[field] !== true;
    // revertRequested is the train's own "take this rejected ticket's
    // commits back off the integration branch" signal (app.js's
    // failTesting -> processRevertFromTrain). It waits on the same 2-minute
    // schedule as everything else without this, and a rejected ticket
    // sitting on the branch is exactly the state worth shortening.
    const reasons = ["patchReady", "mergeReady", "revertRequested"].filter(turnedOn);
    // The advisor has decided about a send-back, or its session could not start
    // (functions/triage.js): act on it now, not on the next scheduled run.
    if (triage.isOpen(after)) {
      if (triage.decisionOf(after) && !(before && triage.decisionOf(before))) reasons.push("triageDecision");
      if (after.triage.fire?.error && !before?.triage?.fire?.error) reasons.push("triageFailed");
    }
    // The fact check of a built ticket has an answer (functions/fact-check.js).
    if (factCheck.isOpen(after) && factCheck.resultOf(after) && !(before && factCheck.resultOf(before))) reasons.push("factCheckResult");
    if (reasons.length === 0) {
      return;
    }

    await dispatchBacklogAutomation({ itemId: event.params.itemId, reasons, title: typeof after.title === "string" ? after.title : null });
  }
);

// ph-ticket-intake gate for every route a Backlog ticket can arrive by — the
// manual board form, MCP (which also applies it inline so the agent sees the
// verdict at once) and later edits to the description. Structures the
// description into the four required sections, and holds the ticket BLOCKED
// (gap named) until it is buildable; fixing the description lifts the flag.
// Only a flag intake itself raised is ever touched, so a person's own
// needs-decision/waiting flag is left alone. Idempotent: re-running on its
// own output writes nothing, which is what stops this looping.
async function runTicketIntake(event) {
  const after = event.data?.after?.data();
  if (!after || after.status !== "backlog") return;
  const before = event.data?.before?.data();
  if (before && before.desc === after.desc) return; // create, or a description edit — not a card sent back to Backlog
  if (after.blocked && after.blocked.reason && !isIntakeFlag(after.blocked) && !buildPreflight.isModelHold(after.blocked)) return;
  const intake = applyIntake(after.desc);
  const upd = {};
  if (intake.desc !== after.desc) upd.desc = intake.desc;
  const had = isIntakeFlag(after.blocked) ? after.blocked : null;
  if (intake.blocked) {
    if (!had || had.reason !== intake.blocked.reason || had.note !== intake.blocked.note) {
      upd.blocked = { ...intake.blocked, setBy: INTAKE_SETTER, setAt: new Date() };
    }
  } else if (had) {
    upd.blocked = null;
  }
  if (Object.keys(upd).length === 0) return;
  upd.updatedAt = FieldValue.serverTimestamp();
  await event.data.after.ref.update(upd);
}
// Dependencies become data at intake (ZE8h8cfaezOb0eTsRjSH, 14 Nov 2026). The
// Dependencies section used to be prose only, so a ticket that named another
// was still fired before it and wasted a session. On a create or a description
// edit, ticket ids and the exact titles of open tickets in the same project
// are resolved into dependsOnItemIds with dependsOnSource "intake"; anything
// else stays prose. A list a build session or a person set is only added to,
// never overwritten (mergeDependsOn), and a reference that would close a loop
// is left out. A list changed by anyone else (the Edit item picker, a build
// session) is marked as theirs so a later description edit can't drop it.
// Idempotent on its own output, which is what stops it looping.
const sameIdList = (a, b) => JSON.stringify(Array.isArray(a) ? a : []) === JSON.stringify(Array.isArray(b) ? b : []);
async function runDependencyIntake(event, db = getFirestore()) {
  const after = event.data?.after?.data();
  if (!after || after.status !== "backlog") return null;
  const before = event.data?.before?.data();
  const selfId = event.params.itemId;
  const upd = {};
  let ids = Array.isArray(after.dependsOnItemIds) ? after.dependsOnItemIds : [];
  let source = after.dependsOnSource || null;
  if (before && !sameIdList(before.dependsOnItemIds, after.dependsOnItemIds) && (before.dependsOnSource || null) === source && (!source || source === "intake")) {
    const b = after.blocked;
    source = b && b.reason === buildOrder.DEPENDENCY_REASON && b.setBy !== buildOrder.BUILD_ORDER_SETTER ? "build" : "manual";
    upd.dependsOnSource = source;
  }
  if (!before || before.desc !== after.desc) {
    const projectSnap = await db.collection("backlogItems").where("projectId", "==", after.projectId || "").get();
    const sameProject = new Map();
    projectSnap.forEach((d) => { if (d.id !== selfId) sameProject.set(d.id, { id: d.id, ...d.data() }); });
    const candidates = [...sameProject.values()].filter((x) => buildOrder.OPEN_STATUSES.includes(x.status || "backlog"));
    const refs = buildOrder.findDependencyReferences(after.desc, candidates, { selfId });
    const known = new Map(sameProject);
    const unknown = refs.ids.filter((id) => !known.has(id));
    if (unknown.length) {
      const snaps = await db.getAll(...unknown.map((id) => db.collection("backlogItems").doc(id)));
      snaps.forEach((snap) => { if (snap.exists) known.set(snap.id, { id: snap.id, ...snap.data() }); });
    }
    // An id that names no ticket stays prose.
    const found = [...refs.ids.filter((id) => known.has(id)), ...refs.titleIds];
    const merged = buildOrder.mergeDependsOn(ids, source, found);
    const depsOf = (id) => (known.get(id) || {}).dependsOnItemIds || [];
    const accepted = merged.ids.filter((id) => ids.includes(id) || !buildOrder.findCycle(selfId, [id], depsOf));
    if (!sameIdList(accepted, ids) || (merged.source || null) !== (after.dependsOnSource || null)) {
      upd.dependsOnItemIds = accepted;
      upd.dependsOnSource = accepted.length ? merged.source : (merged.source === "intake" ? null : merged.source);
    }
  }
  // A ticket that was cut into slices is done when all of them are, so waiting for it
  // is waiting for each (functions/ownership.js → planSlices).
  const waits = upd.dependsOnItemIds || ids;
  if (waits.length && (!before || upd.dependsOnItemIds || !sameIdList(before.dependsOnItemIds, after.dependsOnItemIds))) {
    const named = waits.filter((id) => !buildOrder.isKanbanKey(id));
    const docs = new Map((named.length ? await db.getAll(...named.map((id) => db.collection("backlogItems").doc(id))) : []).map((snap) => [snap.id, snap.exists ? snap.data() : null]));
    const every = buildOrder.withSlices(waits, (id) => docs.get(id), selfId);
    if (!sameIdList(every, waits)) upd.dependsOnItemIds = every;
  }
  if (!Object.keys(upd).length) return null;
  if ("dependsOnSource" in upd && upd.dependsOnSource === (after.dependsOnSource || null) && !("dependsOnItemIds" in upd)) return null;
  await event.data.after.ref.update(upd);
  return upd;
}
// Then who owns the files it names (2WFBsUXFivYcDuOvTRXA, functions/ownership.js):
// another project's part becomes a ticket there, which this one builds after, and
// a ticket heading for the same files as an earlier one elsewhere queues behind
// it. After the dependencies in the same trigger, so the two never write the list
// at once. A failure is logged and leaves the ticket as it was: the build
// backstop still stops a patch that strays.
async function runOwnershipCheck(event, db = getFirestore()) {
  if (!ownership.needsOwnershipCheck(event.data?.after?.data())) return null;
  try {
    const out = await ownership.runOwnershipIntake({ db, FieldValue, itemId: event.params.itemId });
    if (out && (out.split.length || out.queuedAfter || out.slices.length || out.keptWhole)) logger.info("Ownership check at intake", { itemId: event.params.itemId, split: out.split.map((s) => s.itemId), slices: out.slices.map((s) => s.itemId), keptWhole: out.keptWhole, queuedAfter: out.queuedAfter ? out.queuedAfter.itemId : null });
    return out;
  } catch (err) {
    logger.error("Ownership check failed; the ticket stays as filed", { itemId: event.params.itemId, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
exports.onBacklogItemDependencies = onDocumentWritten("backlogItems/{itemId}", async (event) => {
  await runDependencyIntake(event);
  await runOwnershipCheck(event);
});

// Groom Backlog packages (ticket 4rc1t7zXf5o8q8BUTbQ5): the board queues
// selected packages on projects/{id}.packageQueue; these two triggers run them
// one batch at a time. Cards of a running batch carry packageId, so the card
// trigger exits at once for every other card write. See package-queue.js.
exports.onPackageQueueChanged = onDocumentWritten("projects/{projectId}", async (event) => {
  const after = event.data?.after?.data();
  if (!after || !Array.isArray(after.packageQueue)) return;
  if (!after.packageQueue.some((p) => p.status === "queued" || p.status === "running")) return;
  await advancePackageQueue(getFirestore(), FieldValue, event.params.projectId);
});

exports.onPackageCardSettled = onDocumentWritten("backlogItems/{itemId}", async (event) => {
  const after = event.data?.after?.data();
  if (!after || !after.packageId || !after.projectId) return;
  await advancePackageQueue(getFirestore(), FieldValue, after.projectId);
});

exports.onBacklogItemIntake = onDocumentWritten("backlogItems/{itemId}", runTicketIntake);

// The model suggested at intake (CCPnRjXOH4YMsfy3C49r, "Flow 8/9"). On a
// create and on every save of the description (or title, area, effort), the
// deterministic classifier in model-suggest.js scores the ticket and its
// verdict is stored as modelSuggested {model, reasons, version}. If no person
// chose a model, model takes the suggestion (modelAuto: true); a person's
// explicit choice, and an escalation, are never overridden. Backlog only: the
// model only matters for the next build. Idempotent on its own output, which
// is what stops it looping. The open Backlog is scored once by the
// automation's sweepModelSuggestions (scripts/run-backlog-automation.js).
const MODEL_INPUT_FIELDS = ["desc", "title", "category", "effort", "model", "modelAuto"];
function modelSuggestNeeded(before, after) {
  if (!after || (after.status || "backlog") !== "backlog") return false;
  if (!before) return true;
  if (MODEL_INPUT_FIELDS.some((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))) return true;
  const s = after.modelSuggested;
  if (!s || (Number(s.version) || 0) < modelSuggest.MODEL_SUGGEST_VERSION) return true;
  // A suggestion recorded while a build was in flight left `model` as the
  // build was fired with (buildInFlight); once nothing holds it, it follows.
  return !modelSuggest.explicitModel(after) && !modelSuggest.buildInFlight(after) && after.model !== s.model;
}
async function runModelSuggest(event, db = getFirestore()) {
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!modelSuggestNeeded(before, after)) return null;
  let projects = [];
  try {
    const snap = await db.collection("projects").get();
    projects = snap.docs.map((d) => ({ id: d.id, ownedPaths: ownership.inRecord(d.id) ? ownership.ownedPathsOf({ id: d.id }) : d.data().ownedPaths || null, repoFolder: d.data().repoFolder || null }));
  } catch (err) {
    logger.warn("Model suggestion: couldn't read projects' owned paths; scoring without them", { error: err instanceof Error ? err.message : String(err) });
  }
  const upd = modelSuggest.autoModelFields(after, modelSuggest.suggestModel(after, { projects }));
  if (!Object.keys(upd).length) return null;
  await event.data.after.ref.update(upd);
  return upd;
}
// The flag of a ticket that asked for a video and said not to use Fable goes when
// an edit ends that (build-preflight.js → modelHoldPlan). It is not sent to build
// by itself: the person who edited it does that.
async function liftModelHold(event, db = getFirestore()) {
  if (!buildPreflight.modelHoldCleared(event.data?.after?.data())) return null;
  // Read again: intake runs on the same edit and may have put its own flag there.
  const { ref } = event.data.after;
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const upd = snap.exists ? buildPreflight.modelHoldCleared(snap.data()) : null;
    if (upd) tx.update(ref, { ...upd, blockedClearedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return upd;
  });
}
exports.onBacklogItemModelSuggest = onDocumentWritten("backlogItems/{itemId}", async (event) => {
  await runModelSuggest(event);
  await liftModelHold(event);
});

// A build session's own buildSession.finishedAt is its guess at "now" and has
// been hours wrong (19 Oct 2026), so the moment it reports done/error the
// server stamps buildSession.reportedAt with its own clock; the board and the
// sweep that closes projects/{id}.notifyRoutine trust that one.
async function stampBuildReportedAt(event) {
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!shouldStampReportedAt(before, after)) return;
  await event.data.after.ref.update({ "buildSession.reportedAt": FieldValue.serverTimestamp() });
}
exports.onBacklogItemBuildReported = onDocumentUpdated("backlogItems/{itemId}", stampBuildReportedAt);

// Time in column (RC6wVNJJcPjNTR5hov9W, "Flow 7/9"): every status change, by
// any writer, stamps backlogItems/{id}.statusEnteredAt with the server's
// clock, so the card's age and the Needs attention strip have one source.
// Writers that change status: the board (moveItem, failTesting, eject,
// approve, confirm no-deploy, restore/archive), the MCP server
// (fail_testing, approve tools, archive), run-backlog-automation.js (land,
// revert, merge) and these Cloud Functions. A trigger covers them all,
// including writers added later; a writer that stamps the field itself in
// the same write is left alone (statusEnteredPatch in card-state.js).
async function stampStatusEnteredAt(event) {
  const before = event.data?.before?.data ? event.data.before.data() : undefined;
  const after = event.data?.after?.data ? event.data.after.data() : undefined;
  if (!after) return;
  if (!cardState.statusEnteredPatch(before, after, "now")) return;
  await event.data.after.ref.update({ statusEnteredAt: FieldValue.serverTimestamp() });
}
exports.onBacklogItemStatusEntered = onDocumentWritten("backlogItems/{itemId}", stampStatusEnteredAt);

// Stage timings (ZLGjnoYj8TVAQkIzn6Qz): every change of a ticket, by any writer, comes
// through here, so queued, held, session start and building are recorded as well as the
// columns. Most writes change no stage and cost nothing. The stored list is read again
// in the transaction: two changes a moment apart keep both.
async function stampFlowStage(event) {
  const after = event.data?.after?.data ? event.data.after.data() : undefined;
  if (!after || !flowMetrics.nextStages(after)) return;
  const ref = event.data.after.ref;
  await getFirestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const stages = snap.exists ? flowMetrics.nextStages(snap.data()) : null;
    if (stages) tx.update(ref, { stages });
  });
}
exports.onBacklogItemStage = onDocumentWritten("backlogItems/{itemId}", stampFlowStage);

// Approval routing (5IrenAlxufZqgRYWz2Dn): every ticket carries who signs it
// off in Ready for Testing (routedApproverEmail: the project's product owner
// when it is flagged "Needs product owner test", else its technical approver)
// and who deploys it while it is on the train (routedDeployOwnerEmail).
// firestore.rules reads both, so a non-admin approver sees and approves the
// tickets routed to them and nobody else's. Server-written only (pipeline
// fields); a write happens only when a value changes, so this never loops.
async function applyApprovalRouting(event) {
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  if (!after || !after.projectId) return;
  const projSnap = await getFirestore().collection("projects").doc(String(after.projectId)).get();
  const patch = approvalRouting.routingPatch(after, projSnap.exists ? projSnap.data() : {});
  if (patch) await event.data.after.ref.update(patch);
}
exports.onBacklogItemApprovalRouting = onDocumentWritten("backlogItems/{itemId}", applyApprovalRouting);

// A project's roles changed: re-route its tickets on the train.
async function reRouteProjectTickets(event) {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (!approvalRouting.rolesChanged(before, after)) return;
  const snap = await getFirestore().collection("backlogItems").where("projectId", "==", event.params.projectId)
    .where("status", "in", ["ready-for-testing", "ready-to-publish"]).get();
  for (const d of snap.docs) {
    const patch = approvalRouting.routingPatch(d.data(), after);
    if (patch) await d.ref.update(patch);
  }
}
exports.onProjectApprovalRoles = onDocumentUpdated("projects/{projectId}", reRouteProjectTickets);

// A stuck train is escalated once (RC6wVNJJcPjNTR5hov9W): the automation
// stamps projects/{id}.trainStuckSince when a train enters a stuck state and
// trainStuckEscalatedAt once it has been stuck past its threshold
// (card-state.js → trainStuckPatch). That one write posts one message
// through the existing notify channel (NOTIFY_WEBHOOK_URL, normally Slack).
// With no webhook configured the board's Needs attention strip is the alert:
// it lists the escalated train with a notification icon. No repeats: a new
// escalation needs the state to end (all three fields cleared) and start again.
function trainStuckMessage(project, projectId) {
  const reason = project.trainStuckReason;
  const label = cardState.TRAIN_STUCK_LABELS[reason] || "Train stuck";
  const since = cardState.toMillis(project.trainStuckSince);
  const age = since ? cardState.ageLabel(Date.now() - since) : "";
  return `"${project.name || projectId}" release needs a person: ${label}${age ? ` (for ${age})` : ""}. ${project.trainNote ? `${String(project.trainNote).slice(0, 300)} ` : ""}See Needs attention at the top of https://backlog-tracker-e4ed2.web.app/`;
}
async function postTrainStuck(event, { webhookUrl = NOTIFY_WEBHOOK_URL.value(), fetchImpl = fetch } = {}) {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (!after.trainStuckEscalatedAt || before.trainStuckEscalatedAt) return null;
  const text = trainStuckMessage(after, event.params.projectId);
  if (!webhookUrl) {
    logger.info("Train stuck: NOTIFY_WEBHOOK_URL not set; the board's Needs attention strip carries the alert", { projectId: event.params.projectId });
    return { posted: false, text };
  }
  try {
    const res = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, projectId: event.params.projectId, projectName: after.name || "", reason: after.trainStuckReason || null }),
    });
    if (!res.ok) logger.error("Train stuck webhook responded with a non-2xx status", { projectId: event.params.projectId, status: res.status });
    return { posted: !!res.ok, text };
  } catch (err) {
    logger.error("Train stuck webhook failed", { projectId: event.params.projectId, error: err instanceof Error ? err.message : String(err) });
    return { posted: false, text };
  }
}
exports.onTrainStuckEscalated = onDocumentUpdated({ document: "projects/{projectId}", secrets: [NOTIFY_WEBHOOK_URL] }, (event) => postTrainStuck(event));

// A Routine that does not start sessions is told to its owner once per spell
// (jUQnp7cYd87YmNPZBYnM, 27 Dec 2026): the automation's write that opens its record
// posts one message through the same channel. A trigger can be delivered twice, so
// the spell is claimed first in systemStatus/routineStartMessages {sent: {<record
// id>: openedAt in ms}}. A post that fails is tried 3 times, then the claim is given
// up as sent: Needs attention still lists the Routine. No webhook: nothing changes.
async function postRoutineNotStarting(event, { webhookUrl = NOTIFY_WEBHOOK_URL.value(), fetchImpl = fetch, db = getFirestore(), waitMs = 2000 } = {}) {
  const spells = routineStarts.openedSpells(event.data?.before?.data(), event.data?.after?.data());
  const out = [];
  for (const { id, record } of spells) {
    if (!webhookUrl) {
      logger.info("Routine not starting: NOTIFY_WEBHOOK_URL not set; the board's Needs attention strip carries the alert", { id });
      out.push({ id, posted: false });
      continue;
    }
    const ref = db.collection("systemStatus").doc("routineStartMessages");
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists && ((snap.data().sent || {})[id] || 0) >= record.openedAt) return false;
      tx.set(ref, { sent: { [id]: record.openedAt } }, { merge: true });
      return true;
    });
    if (!claimed) continue;
    const ids = [...new Set(record.fails.map((f) => f.itemId))];
    const cards = await Promise.all(ids.map((i) => db.collection("backlogItems").doc(i).get().catch(() => null)));
    const titles = cards.filter((s) => s && s.exists && (s.data().status || "backlog") === "backlog").map((s) => s.data().title || "Untitled");
    const text = routineStarts.startMessage(record, titles);
    let posted = false;
    for (let n = 1; n <= 3 && !posted; n++) {
      try {
        const res = await fetchImpl(webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, reason: "routine-not-starting" }) });
        posted = !!res.ok;
        if (!posted) logger.error("Routine not starting: webhook responded with a non-2xx status", { id, status: res.status, attempt: n });
      } catch (err) {
        logger.error("Routine not starting: webhook failed", { id, attempt: n, error: err instanceof Error ? err.message : String(err) });
      }
      if (!posted && n < 3) await new Promise((r) => setTimeout(r, waitMs));
    }
    out.push({ id, posted, text });
  }
  return out;
}
exports.onRoutineNotStarting = onDocumentWritten({ document: "systemStatus/routineStarts", secrets: [NOTIFY_WEBHOOK_URL] }, (event) => postRoutineNotStarting(event));

// patchFiles (up to ~180 KB of file contents) moves off the card into
// backlogItems/{id}/pipeline/patch the moment it is written, so the board's
// live listener stops downloading it into every open tab — see
// patch-offload.js. Most writes carry no patchFiles and return here without
// touching Firestore.
exports.onBacklogItemPatchFilesOffload = onDocumentWritten("backlogItems/{itemId}", async (event) => {
  const after = event.data && event.data.after && event.data.after.data();
  if (!hasPatchFiles(after)) return;
  try {
    const moved = await offloadPatchFiles(getFirestore(), FieldValue, event.params.itemId);
    if (moved) logger.info(`[patch-offload] ${event.params.itemId}: moved ${after.patchFiles.length} file(s) to pipeline/patch`);
  } catch (err) {
    // Not fatal: the automation still reads patchFiles off the card, it is
    // only the egress saving that waits for the next write.
    logger.error(`[patch-offload] ${event.params.itemId}: ${err.message}`);
  }
});

// Ticket context (9Gxdfdteegh4JzjnJ1La, ticket-context.js): an agent's comment
// over 2 lines or 160 characters keeps a short version on the card and its full
// text in backlogItems/{id}/contextHistory, whoever wrote it and however; a
// ticket going live gets its final summary and its file closes. The write this
// makes comes back here with nothing left to shorten, so it never loops.
exports.onBacklogItemContext = onDocumentWritten("backlogItems/{itemId}", async (event) => {
  const read = (s) => (s && s.exists ? s.data() : null);
  await ticketContext.onTicketWritten(getFirestore(), FieldValue, event.params.itemId, read(event.data && event.data.before), read(event.data && event.data.after), logger);
});
// A rewritten current state keeps the version it replaced in the history.
exports.onTicketContextState = onDocumentWritten("backlogItems/{itemId}/context/{docId}", async (event) => {
  const read = (s) => (s && s.exists ? s.data() : null);
  if (event.params.docId !== ticketContext.STATE_DOC) return;
  await ticketContext.archiveReplacedState(getFirestore(), event.params.itemId, read(event.data && event.data.before), read(event.data && event.data.after));
});
// The tickets already on the board, once, a few per pipeline run.
exports.backfillTicketContextOnPipelineRun = onDocumentWritten({ document: "systemStatus/pipeline", timeoutSeconds: 300, memory: "1GiB", maxInstances: 1 }, async () => {
  try {
    const out = await ticketContext.backfill(getFirestore(), FieldValue, { logger });
    if (!out.skipped) logger.info("ticket context backfill", out);
  } catch (err) { logger.error("ticket context backfill failed", { error: String((err && err.message) || err) }); }
});

// Every project on this project's train: itself, or its release group's members.
async function trainProjectIdsFor(db, projectId, project) {
  if (!project.releaseGroupId) return [projectId];
  const groupSnap = await db.collection("releaseGroups").doc(String(project.releaseGroupId)).get();
  return trainProjectIdsOf(withReleaseGroup({ id: projectId, ...project }, groupSnap.exists ? [{ id: groupSnap.id, ...groupSnap.data() }] : []));
}

// Fixes "Ready for Dev CTA stays hidden after all train tickets are
// deleted (stuck trainLocked)". projects/{id}.trainLocked only ever
// LATCHES true from app.js's deployToFeature() — firestore.rules lets the
// board write it in that one direction only — so clearing it again is
// entirely this backend's job. Before this trigger existed, the only path
// that ever cleared it was a successful merge
// (run-backlog-automation.js's finishTrain()/reconcileMergedTrains()).
// Deleting every ticket that had been approved for deployment, or
// rejecting them all via "Failed testing" (which reverts their commits off
// the branch — see processRevertFromTrain), empties the train without
// ever going through a merge, so the lock got stuck forever with nothing
// left in Ready for Testing or Approved for Deployment for Deploy to Main
// to act on either.
//
// train-lock.js holds the actual "is this project's train empty" decision
// (shared with run-backlog-automation.js's own reconcileLockedTrains(),
// which is the safety net for this same trigger and additionally
// archives/resets an orphaned integration branch — something only that
// script, with real git credentials, can do). This trigger only decides
// WHEN it's worth paying for a project + sibling-items read: a write that
// didn't change whether this one item occupies the train (the vast
// majority — a title edit, a note, a comment) is skipped outright, and an
// item newly joining the train can only make it fuller, never trigger an
// unlock.
exports.onBacklogItemTrainLockRecompute = onDocumentWritten(
  { document: "backlogItems/{itemId}" },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    const projectId = (after || before || {}).projectId;
    if (!projectId) return;

    const wasRelevant = isTrainRelevantItem(before);
    const isRelevantNow = isTrainRelevantItem(after);
    if (!wasRelevant || isRelevantNow) return; // relevance didn't just drop

    const db = getFirestore();
    const projectRef = db.collection("projects").doc(projectId);
    const projectSnap = await projectRef.get();
    if (!projectSnap.exists) return;
    const project = projectSnap.data();
    if (!project.trainLocked) return; // nothing to clear

    // A release group's train is shared (functions/release-groups.js): it is
    // empty only when no member project has a ticket on it, and emptying it
    // unlocks every member.
    const trainProjectIds = await trainProjectIdsFor(db, projectId, project);
    // Read before the tickets: a click made after this found the train empty
    // is for a ticket approved since, and must stay open.
    const otherProjects = [];
    for (const id of trainProjectIds.filter((pid) => pid !== projectId)) {
      const snap = await db.collection("projects").doc(id).get();
      otherProjects.push([id, snap.exists ? snap.data() : null]);
    }
    const items = [];
    for (const pid of trainProjectIds) {
      const itemsSnap = await db.collection("backlogItems").where("projectId", "==", pid).get();
      items.push(...itemsSnap.docs.map((d) => d.data()));
    }
    if (!trainLockShouldClear(project, items)) return;

    logger.info("Train emptied by a backlogItems write — clearing trainLocked", {
      projectId, itemId: event.params.itemId, trainProjectIds,
    });
    // A Deploy to Main click still open on any member has nothing left to
    // deploy, so it is used up with the unlock, at its own time. Left open, its
    // session's report (or the 25-minute hand-over) would set trainReady for
    // the next ticket approved, which nobody clicked for.
    const now = Date.now();
    const usedUp = (p) => {
      const stamp = consumedClickStamp(p, now, { merged: true });
      return stamp ? { deployRequestHandledAt: stamp } : {};
    };
    for (const [otherId, other] of otherProjects) {
      await db.collection("projects").doc(otherId).set({
        trainLocked: false, trainStatus: "idle", trainNote: null, ...usedUp(other), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    await projectRef.set({
      trainLocked: false,
      trainStatus: "idle",
      // Whatever trainNote/trainStatus said before (including a stale
      // "conflict" left over from before the tickets were removed) stops
      // applying — there is nothing left on the train for it to describe.
      trainNote: null,
      ...usedUp(project),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
);

// The train's other trigger, on the PROJECT rather than an item: the Deploy
// CTA's Routine sets projects/{id}.trainReady once it has verified every
// ticket in the DEPLOY REQUEST really is on the integration branch and
// nothing on that branch is still in testing. Same "don't wait out the
// 2-minute schedule" reasoning as onBacklogItemReadyForAutomation above —
// this is the click a person is actually watching, so it is the worst one
// to leave sitting.
exports.onProjectReadyForAutomation = onDocumentWritten(
  { document: "projects/{projectId}", secrets: [GH_DISPATCH_TOKEN] },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after) {
      return;
    }
    // A Deploy session that stopped with an error may have refused one ticket
    // for its own content: the automation takes that ticket off and deploys the
    // rest (sweepDeployRefusals), now rather than on its next scheduled run.
    const stopped = after.deployRoutine?.status === "error" && !!after.deployRoutine.sessionId && before?.deployRoutine?.status !== "error";
    const ready = after.trainReady === true && before?.trainReady !== true;
    // A session flagged as silent has reported after all: its reason replaces that
    // flag on the project and the cards (replaceSilenceWithReport).
    const late = !!lateDeployReport(after) && JSON.stringify(before?.deployRoutine ?? null) !== JSON.stringify(after.deployRoutine ?? null);
    if (!ready && !stopped && !late) {
      return;
    }
    await dispatchBacklogAutomation({ projectId: event.params.projectId, reasons: [ready ? "trainReady" : stopped ? "deployStopped" : "deployReportedLate"], title: typeof after.name === "string" ? after.name : null });
  }
);

// A Deploy session's "error" is a refusal of exactly this train: what was on it
// is recorded with the reason, so Deploy to Main is not offered again until
// something on it changes (cardState.deployWithheld; a1url1yfUzDeQ2TIRPyZ, 23 Dec
// 2026). Not for a session that never started (nothing was looked at), nor for a
// refusal the automation wrote and recorded itself in the same write.
async function recordDeployRefusal(projectId, before, after, db = getFirestore()) {
  const r = after.deployRoutine || {};
  // (The "error" the automation writes itself for a session that went silent does
  // not hide that session's own report when it comes: lateDeployReport.)
  if (r.status !== "error" || !r.sessionId || (before?.deployRoutine?.status === "error" && !lateDeployReport(after))) return;
  if (JSON.stringify(before?.deployRefused ?? null) !== JSON.stringify(after.deployRefused ?? null)) return;
  let project = { id: projectId, ...after };
  if (after.releaseGroupId) {
    const g = await db.collection("releaseGroups").doc(String(after.releaseGroupId)).get();
    if (g.exists) project = withReleaseGroup(project, [{ id: g.id, ...g.data() }]);
  }
  const ids = trainProjectIdsOf(project);
  const items = [];
  for (const id of ids) {
    const snap = await db.collection("backlogItems").where("projectId", "==", id).get();
    items.push(...snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }
  const deployRefused = {
    // Of the train alone, as deployWithheld compares it: a fix it waits for is not part of it.
    key: cardState.deployTrainKey(items.filter(cardState.onTrain)), reason: String(r.errorMessage || "The Deploy session stopped and gave no reason.").slice(0, 1000),
    action: cardState.deployRefusedAction(items), retry: r.retry === true, at: new Date(),
  };
  for (const id of ids) await db.collection("projects").doc(id).set({ deployRefused }, { merge: true });
}

// Hands the train to the pipeline when the Deploy Routine can't. The Deploy
// to Main click fires the Routine, which verifies the train, does the FAQ
// impact review, and finally PATCHes trainReady. On 25 Sep 2026 it did all
// of that and then its own session permission layer refused the trainReady
// PATCH ("Modify Shared Resources"); it reported deployRoutine.status
// "error" honestly, and the approved ticket sat in Approved for Deployment
// with nothing left to move it until a person ran dsp-board.yml's
// train_ready by hand. This reacts the moment the Routine's own report
// lands (its deployRoutine write is what changes here) and sets trainReady
// when trainHandover (train-lock.js) says the Routine finished — done
// or error — without setting it, or could not be fired at all. The
// automation re-checks every ticket's commit is on the branch and nothing
// is still in testing before it merges (processDeployTrain), so this never
// merges anything the Routine would have refused for a real reason. The
// time-based cases (a Routine that never reports back) are the automation
// sweep's job — reconcileDeployRequests — since nothing writes the doc
// while nothing happens.
//
// An "error" report hands nothing over. But when a refused merge was waiting
// for this very session, the project's note still says "No need to click",
// which is now wrong: that note, and no other, is replaced on every member of
// the train with one asking for a new click (reconcileDeployRequests is the
// safety net for this too).
exports.onDeployRoutineSettled = onDocumentWritten(
  { document: "projects/{projectId}" },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after) return;
    const routineBefore = JSON.stringify(before?.deployRoutine ?? null);
    const routineAfter = JSON.stringify(after.deployRoutine ?? null);
    if (routineBefore === routineAfter) return; // only the Routine's own reports (and the fire's write) are events here
    // First, so the refusal is on record whichever way the report goes on.
    await recordDeployRefusal(event.params.projectId, before, after);
    // A fire that started no session is made again by the pipeline: no click to ask for yet.
    if (deployFireWillRetry(after)) return;
    if (deployClickFailed(after)) {
      const db = getFirestore();
      // Read again: a new click, or the pipeline, may have come since.
      const fresh = await db.collection("projects").doc(event.params.projectId).get();
      if (!fresh.exists || !deployClickFailed(fresh.data())) return;
      for (const id of await trainProjectIdsFor(db, event.params.projectId, after)) {
        const ref = db.collection("projects").doc(id);
        const snap = await ref.get();
        if (!snap.exists || !isWaitingForSessionNote(snap.data().trainNote)) continue;
        await ref.set({ trainNote: SESSION_FAILED_NOTE, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      return;
    }
    const handover = trainHandover(after, Date.now());
    if (!handover) return;
    // A PH Website train whose WordPress step did not finish (no Deploy
    // session, one that went quiet, or the 2-hour cap) is never handed over
    // here: run-backlog-automation.js's reconcileDeployRequests flags its
    // tickets waiting-on-input and records the refusal instead
    // (ROUTINE_INSTRUCTIONS.md, step 3d; JGOn4JkrP6FRwx8L93Q5).
    if (handover.wordpressNote) return;
    const reason = handover.reason;
    logger.info("Deploy Routine settled without handing the train over — setting trainReady for the pipeline", {
      projectId: event.params.projectId, reason,
    });
    await getFirestore().collection("projects").doc(event.params.projectId).set({
      trainReady: true,
      trainNote: `Deploy to Main is going ahead without the Routine's hand-over: ${reason}. The pipeline re-checks that every ticket's commit is on the branch and nothing is still in testing before it merges.`,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
);

// Backfills the skill change-history audit trail (eKFIGtskqbnUTqUTBFBl) for
// a skill edited directly on the console. update_skill/delete_skill in
// functions/mcp-server.js already write to docRevisions themselves, inline,
// before the skills/{id} write commits — but the console's own Add/Edit
// skill modal (public/js/app.js) writes straight to Firestore with the
// client SDK, which firestore.rules forbids from ever writing docRevisions
// (`allow write: if false` — server-only, on purpose, so an agent can't
// tamper with its own history). Without this trigger, only MCP-originated
// changes would ever show up in the Skills page's "Change history" view,
// which is most of the point ("full visibility of every change") for a
// team that mostly edits skills from the console, not over MCP.
//
// Console writes tag themselves `lastWriteVia: "console"`; an MCP write
// tags itself "mcp" and this trigger skips those outright — it already has
// its revision, recorded synchronously by the tool itself (which is also
// the only way an MCP tool can hand its caller a revisionId in the same
// response). For an update, this makes the decision from before/after data
// alone: no query needed, so no risk of a race with the write that triggered
// it. For a delete there is no "after" doc to carry that tag, so this falls
// back to asking whether delete_skill already recorded one — a skill's
// Firestore doc id is never reused once deleted, so "does a skill.deleted
// revision already exist for this id" can never give a false answer either
// way.
exports.onSkillWritten = onDocumentWritten(
  { document: "skills/{skillId}" },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    const db = getFirestore();

    if (!before) return; // creation — nothing to have replaced yet

    if (after) {
      // Update. Only a files change is ever worth a revision (matches
      // update_skill's own "only record when files change" behavior) —
      // renaming a skill or editing its summary/version/owningTeam isn't
      // something the "what did this replace" history needs to carry.
      const beforeFiles = JSON.stringify(Array.isArray(before.files) ? before.files : []);
      const afterFiles = JSON.stringify(Array.isArray(after.files) ? after.files : []);
      if (beforeFiles === afterFiles) return;
      if (after.lastWriteVia === "mcp") return; // update_skill already recorded this

      await db.collection("docRevisions").add({
        target: "skill",
        skillId: event.params.skillId,
        slug: after.slug || before.slug || null,
        name: before.name || after.name || "",
        contentMd: beforeFiles,
        chars: beforeFiles.length,
        replacedAt: FieldValue.serverTimestamp(),
        replacedByEmail: after.updatedByEmail || before.updatedByEmail || null,
        via: "console",
      });
      return;
    }

    // Delete. Skip if delete_skill (mcp-server.js) already recorded this
    // exact deletion — see the comment above for why this check is safe.
    const already = await db.collection("docRevisions")
      .where("skillId", "==", event.params.skillId)
      .where("target", "==", "skill.deleted")
      .limit(1)
      .get();
    if (!already.empty) return;

    const contentMd = JSON.stringify({
      name: before.name || "", slug: before.slug || "", summary: before.summary || "",
      version: before.version || "", owningTeam: before.owningTeam || null,
      files: Array.isArray(before.files) ? before.files : [],
    });
    await db.collection("docRevisions").add({
      target: "skill.deleted",
      skillId: event.params.skillId,
      slug: before.slug || null,
      name: before.name || "",
      contentMd,
      chars: contentMd.length,
      replacedAt: FieldValue.serverTimestamp(),
      replacedByEmail: before.updatedByEmail || before.createdByEmail || null,
      via: "console",
    });
  }
);

// Keeps the text a repo sync (or anyone else) replaces on a mirrored project
// document. A projectDocs row with `sourcePath` is a copy of a repo file; the
// sync writers (the automation user, the service account, a person on the
// Docs page) cannot write docRevisions themselves (firestore.rules), so this
// trigger records one entry per change. update_project_document and
// delete_project_document refuse a mirror, so MCP never records the same
// change twice. Only mirrors are recorded: a board-only document's MCP edits
// already keep their own history. Creations, unchanged text and empty
// previous text record nothing. Failures are logged and swallowed — a
// thrown error would have Cloud Functions retry the event.
exports.onProjectDocWritten = onDocumentWritten(
  { document: "projectDocs/{docId}" },
  async (event) => {
    try {
      const before = event.data?.before?.data();
      const after = event.data?.after?.data();
      if (!before) return; // creation — nothing to have replaced yet
      const previous = typeof before.contentMd === "string" ? before.contentMd : "";
      if (!previous) return;
      let target;
      if (after) {
        if (!before.sourcePath && !after.sourcePath) return;
        if (previous === after.contentMd) return;
        target = "projectDoc";
      } else {
        if (!before.sourcePath) return;
        target = "projectDoc.deleted";
      }
      await getFirestore().collection("docRevisions").add({
        target,
        docId: event.params.docId,
        projectId: (after && after.projectId) || before.projectId || null,
        name: before.name || (after && after.name) || "",
        contentMd: previous,
        chars: previous.length,
        replacedAt: FieldValue.serverTimestamp(),
        replacedByEmail: (after ? after.updatedByEmail : before.updatedByEmail) || null,
        via: "trigger",
      });
    } catch (err) {
      logger.error("Could not record a mirrored project document's previous text", {
        docId: event.params && event.params.docId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
);

// Fires backlog-automation.yml immediately via repository_dispatch. Shared
// by both triggers above; the workflow's own 2-minute schedule stays as the
// safety net for whenever the token is missing or this call fails, so a
// failure here is logged and swallowed rather than thrown (a thrown error
// would have Cloud Functions retry the write, and a retried dispatch is
// pure noise when the schedule already covers it).
async function dispatchBacklogAutomation({ itemId = null, projectId = null, reasons, title }) {
  const logCtx = { itemId, projectId, reasons };
  // "unset" is the placeholder the deploy workflow writes when no repo
  // secret supplies a real token, so that the secret these functions
  // declare always exists in Secret Manager — see that workflow's
  // "Sync GH_DISPATCH_TOKEN" step for why a missing secret would
  // otherwise fail the whole deploy, hosting and Firestore rules
  // included. Treated as not configured.
  const token = (GH_DISPATCH_TOKEN.value() || "").trim();
  if (!token || token === "unset") {
    logger.warn(
      "GH_DISPATCH_TOKEN is not set — not dispatching backlog-automation.yml; " +
      "the workflow's own schedule will pick this up within a few minutes",
      logCtx
    );
    return;
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${AUTOMATION_REPO}/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        // GitHub's API rejects a request with no User-Agent outright.
        "User-Agent": "backlog-tracker-functions",
      },
      // client_payload is diagnostic only — the workflow re-reads every
      // flagged item and project from Firestore itself rather than trusting
      // what arrives here, so a dispatch can never aim the trusted job at
      // something that is not actually ready.
      body: JSON.stringify({
        event_type: AUTOMATION_DISPATCH_EVENT,
        client_payload: { itemId, projectId, reasons, title },
      }),
    });
    // A successful repository_dispatch is 204 No Content.
    if (res.status !== 204) {
      logger.error("GitHub repository_dispatch returned an unexpected status", {
        ...logCtx,
        status: res.status,
        body: await res.text().catch(() => "<unreadable>"),
      });
      return;
    }
    logger.info("Dispatched backlog-automation.yml", logCtx);
  } catch (err) {
    logger.error("Failed to dispatch backlog-automation.yml", {
      ...logCtx,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// ── boardApi: authenticated Firestore REST proxy for automation ───────────
// The board's Firestore rules require a signed-in editor for every board
// collection, so the Claude Code sessions the Notify Claude Routines fire
// (which used to call Firestore's REST API anonymously — see
// ROUTINE_INSTRUCTIONS.md) can no longer talk to Firestore directly. This
// endpoint is their replacement: a transparent proxy onto the same REST API,
// authenticated with a shared key instead of a Google sign-in.
//
//   https://<region>-backlog-tracker-e4ed2.cloudfunctions.net/boardApi/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents/...
//   header: X-Board-Key: <BOARD_API_KEY>
//
// Same paths, verbs, query strings and JSON bodies as
// https://firestore.googleapis.com/v1/... — only the host changes and the
// header is added — restricted to the board's own collections. The function
// runs as the project's service account, which bypasses rules. The key
// lives in Secret Manager (BOARD_API_KEY, synced from the GitHub repo secret
// of the same name by the deploy workflow); an unset placeholder disables
// the endpoint entirely.
const { onRequest } = require("firebase-functions/v2/https");
const { GoogleAuth } = require("google-auth-library");
// "skills" and "settings" (settings/phaseSkillBindings) added alongside the
// phase-bound-skills mechanism (l5mjAANU0dfveGhxmDjm) — a fired Routine
// session following a BUILD/DEPLOY skills block needs to read the skills
// library, and this is the fallback board-access path it's told to use if
// identitytoolkit.googleapis.com is unreachable (see ROUTINE_INSTRUCTIONS.md
// "Board access"). "releases" added alongside the Releases feature, same
// reasoning as "programs" above it. All are already isBoardReader()-readable
// straight from Firestore; this just lets the same read work through the
// proxy too.
const BOARD_API_COLLECTIONS = ["projects", "programs", "releases", "backlogItems", "interfaces", "projectDocs", "faqCategories", "faqArticles", "skills", "settings", "sourceReads", "goLiveRuns", "releaseAudits", "docCategories", "docArticles"];
const { CAUSE_KEYS } = require("./rework-log");
const FIRESTORE_HOST = "https://firestore.googleapis.com";
const FIRESTORE_DOCS = `/v1/projects/${process.env.GCLOUD_PROJECT || "backlog-tracker-e4ed2"}/databases/(default)/documents`;

function timingSafeEqual(a, b) {
  const crypto = require("crypto");
  const ab = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
function boardApiPathAllowed(pathname, body) {
  if (!pathname.startsWith(FIRESTORE_DOCS)) return false;
  const rest = pathname.slice(FIRESTORE_DOCS.length);
  if (rest === ":runQuery" || rest === ":batchGet" || rest === ":commit") {
    // Body must only reference allowed collections.
    const text = JSON.stringify(body || {});
    const ids = [...text.matchAll(/"collectionId"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
    const names = [...text.matchAll(/documents\/([A-Za-z]+)\//g)].map((m) => m[1]);
    return [...ids, ...names].every((c) => BOARD_API_COLLECTIONS.includes(c));
  }
  const first = rest.replace(/^\//, "").split("/")[0].split(":")[0];
  return BOARD_API_COLLECTIONS.includes(first);
}

// The rules' sendBackCauseOk, for writes that come this way and so bypass them: every
// send-back names its cause (functions/rework-log.js), whoever writes it, and a ticket
// goes back from Ready for Testing or Approved to Backlog only as a send-back.
const failureReason = (d) => (d && d.fields && d.fields.lastFailureReason && d.fields.lastFailureReason.mapValue && d.fields.lastFailureReason.mapValue.fields) || null;
const namesCause = (d) => { const r = failureReason(d); return !!(r && r.cause && CAUSE_KEYS.includes(r.cause.stringValue)); };
function sendBackWithoutCause(body) {
  const written = [body, ...((body && Array.isArray(body.writes) && body.writes) || []).map((w) => w && w.update)];
  return written.some((d) => !!failureReason(d) && !namesCause(d));
}
// The tickets a request puts in Backlog without naming a cause, as document paths. Where
// each one is now decides whether that is a send-back (boardApi reads it).
const TICKET_PATH = /^\/v1\/projects\/[^/]+\/databases\/[^/]+\/documents\/backlogItems\/[^/:]+$/;
function backlogMoves(method, url, body) {
  const writes = method === "PATCH"
    ? [{ path: url.pathname, d: body, mask: url.searchParams.getAll("updateMask.fieldPaths") }]
    : ((method === "POST" && body && Array.isArray(body.writes) && body.writes) || []).filter((w) => w && w.update)
      .map((w) => ({ path: `/v1/${w.update.name}`, d: w.update, mask: (w.updateMask && w.updateMask.fieldPaths) || [] }));
  const sets = (w, field) => !w.mask.length || w.mask.includes(field);
  // Clearing the status is a move to Backlog too: a ticket without one is shown there.
  const toBacklog = (w) => {
    const status = w.d && w.d.fields && w.d.fields.status;
    return status ? sets(w, "status") && status.stringValue === "backlog" : w.mask.includes("status");
  };
  return writes.filter((w) => TICKET_PATH.test(w.path) && toBacklog(w) && !(sets(w, "lastFailureReason") && namesCause(w.d))).map((w) => w.path);
}

// Wrong-key attempts per address, per instance: the key is a long random
// secret, but nothing used to stop someone trying at the function's full
// throughput. 20 misses in ten minutes and that address waits.
const boardApiMisses = new Map();
function boardApiThrottled(req) {
  const ip = String(req.get("x-forwarded-for") || "").split(",")[0].trim() || req.ip || "unknown";
  const now = Date.now();
  const entry = boardApiMisses.get(ip);
  return !!(entry && entry.count >= 20 && entry.resetAt > now);
}
function boardApiNoteMiss(req) {
  const ip = String(req.get("x-forwarded-for") || "").split(",")[0].trim() || req.ip || "unknown";
  const now = Date.now();
  let entry = boardApiMisses.get(ip);
  if (!entry || entry.resetAt <= now) { entry = { count: 0, resetAt: now + 10 * 60 * 1000 }; boardApiMisses.set(ip, entry); }
  entry.count += 1;
}

exports.boardApi = onRequest({ secrets: [BOARD_API_KEY], cors: false, timeoutSeconds: 60, maxInstances: 10 }, async (req, res) => {
  const configured = BOARD_API_KEY.value();
  const presented = req.get("x-board-key") || "";
  if (!configured || configured === "unset") { res.status(503).json({ error: "boardApi is not configured (BOARD_API_KEY unset)" }); return; }
  if (boardApiThrottled(req)) { res.status(429).set("Retry-After", "600").json({ error: "too many failed attempts — try again later" }); return; }
  if (!presented || !timingSafeEqual(presented, configured)) { boardApiNoteMiss(req); res.status(401).json({ error: "missing or invalid X-Board-Key" }); return; }
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) { res.status(405).json({ error: "method not allowed" }); return; }
  // Depending on which URL form invoked us the function name may or may not
  // still be on the path; normalise so both work.
  const url = new URL((req.originalUrl || req.url).replace(/^\/boardApi(?=\/|$)/, ""), FIRESTORE_HOST);
  if (!boardApiPathAllowed(url.pathname, req.body)) { res.status(403).json({ error: "path or collection not allowed" }); return; }
  const refuse = () => { res.status(400).json({ error: `a send-back needs lastFailureReason.cause, one of: ${CAUSE_KEYS.join(", ")}` }); };
  if (sendBackWithoutCause(req.body)) { refuse(); return; }
  try {
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/datastore"] });
    const client = await auth.getClient();
    const { token } = await client.getAccessToken();
    for (const ticket of backlogMoves(req.method, url, req.body)) {
      const now = await fetch(`${FIRESTORE_HOST}${ticket}?mask.fieldPaths=status`, { headers: { Authorization: `Bearer ${token}` } });
      if (now.status === 404) continue; // a new ticket
      if (!now.ok) throw new Error(`the ticket's status could not be read (${now.status})`);
      const { fields } = await now.json();
      if (["ready-for-testing", "ready-to-publish"].includes(fields && fields.status && fields.status.stringValue)) { refuse(); return; }
    }
    const upstream = await fetch(FIRESTORE_HOST + url.pathname + url.search, {
      method: req.method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: ["POST", "PATCH"].includes(req.method) ? JSON.stringify(req.body || {}) : undefined,
    });
    const text = await upstream.text();
    res.status(upstream.status).set("Content-Type", "application/json").send(text);
  } catch (err) {
    logger.error("boardApi proxy failed", { error: err instanceof Error ? err.message : String(err) });
    res.status(502).json({ error: "upstream request failed" });
  }
});

// ── PH Agent Console MCP server ───────────────────────────────────────────
// Lets a team member's own AI agent use this board as a tool, signing in
// with the same Personalisation Hub / offline2online account they use for
// the console itself — an OAuth 2.1 flow over Firebase Auth, not a shared
// key. Deliberately separate from boardApi above: boardApi is ONE shared
// secret for the Routine's own automation, this is per-person, per-token,
// revocable access with the writer's email attached to everything it does.
// Required after initializeApp() has run, since it uses the admin SDK.
// See ../MCP.md for the full flow and the tool list.
const mcp = require("./mcp-server");
exports.mcpServer = mcp.mcpServer;

// ── API keys ───────────────────────────────────────────────────────────
// Settings → Integrations & MCP → "API keys": admins store the
// Gemini / LTX / WordPress keys media-studio/ uses, encrypted (AES-256-GCM)
// under MEDIA_KEYS_ENC_KEY — a random 32-byte key that deploy-backlog-
// tracker.yml creates once and never replaces, and that only this function
// is bound to. The ciphertexts live in mediaProviderKeys/{provider}, closed
// to every client by firestore.rules. Media Studio (its workflow, or any
// run holding BOARD_API_KEY) reads them back decrypted from /v1/runtime.
// See media-keys.js and media-studio/README.md.
const MEDIA_KEYS_ENC_KEY = defineSecret("MEDIA_KEYS_ENC_KEY");
const { createMediaKeysApi } = require("./media-keys");
let mediaKeysApi = null;
exports.mediaKeys = onRequest({ secrets: [MEDIA_KEYS_ENC_KEY, BOARD_API_KEY], cors: false, timeoutSeconds: 30, maxInstances: 5 }, (req, res) => {
  if (!mediaKeysApi) {
    const { getAuth } = require("firebase-admin/auth");
    mediaKeysApi = createMediaKeysApi({
      db: getFirestore(),
      verifyIdToken: (t) => getAuth().verifyIdToken(t, true),
      resolveConsoleUser: mcp.resolveConsoleUser,
      encKey: () => MEDIA_KEYS_ENC_KEY.value(),
      boardKey: () => BOARD_API_KEY.value(),
      logger,
    });
  }
  return mediaKeysApi.handle(req, res);
});

// ── Support Inbox: the support mailbox as tickets ────────────────────────
// Settings → Support inbox connects a Google Workspace Gmail account (OAuth,
// gmail.modify). The OAuth client secret and refresh token are encrypted
// under MEDIA_KEYS_ENC_KEY in supportSecrets/gmail (closed to every client).
// New mail is filed as supportTickets, drafted an answer from the published
// help articles (ANTHROPIC_API_KEY, "unset" until that repo secret exists)
// and, for a high-value sender, raised on the Staff Kanban. The five-minute
// sync is .github/workflows/support-mail-sync.yml calling /v1/cron with
// BOARD_API_KEY. See support-mail.js and support-core.js.
const SUPPORT_ANTHROPIC_KEY = defineSecret("ANTHROPIC_API_KEY");
const SUPPORT_ANTHROPIC_WORKSPACE = defineSecret("ANTHROPIC_WORKSPACE_ID");
const { createSupportMail } = require("./support-mail");
let supportMailApi = null;
// Staff Kanban writes go through the board's own tools (kanban.js), so a
// support escalation gets a PH-n key, a card, activity and notifications
// exactly like a ticket a person files.
let supportKanbanTools = null;
async function supportKanbanCall(name, args, actor) {
  if (!supportKanbanTools) {
    supportKanbanTools = require("./kanban").kanbanTools({
      textResult: (value) => ({ ok: true, value }),
      toolError: (error) => ({ ok: false, error }),
      audit: async () => {},
    });
  }
  const tool = supportKanbanTools.find((t) => t.name === name);
  const user = await mcp.resolveConsoleUser(actor);
  if (!user) throw new Error(`${actor} isn't a member of the console`);
  const out = await tool.run(args, { email: String(actor).toLowerCase(), role: user.role, displayName: user.displayName || "" });
  if (!out || !out.ok) throw new Error((out && out.error) || `${name} failed`);
  return out.value;
}
// 1 GiB: Aidan prints branded collateral to PDF in headless Chromium (collateral-pdf.js).
exports.supportMail = onRequest({ secrets: [MEDIA_KEYS_ENC_KEY, BOARD_API_KEY, SUPPORT_ANTHROPIC_KEY, SUPPORT_ANTHROPIC_WORKSPACE], cors: false, timeoutSeconds: 540, memory: "1GiB", maxInstances: 3 }, (req, res) => {
  if (!supportMailApi) {
    const { getAuth } = require("firebase-admin/auth");
    supportMailApi = createSupportMail({
      db: getFirestore(),
      verifyIdToken: (t) => getAuth().verifyIdToken(t, true),
      resolveConsoleUser: (email) => mcp.resolveConsoleUser(email),
      encKey: () => MEDIA_KEYS_ENC_KEY.value(),
      boardKey: () => BOARD_API_KEY.value(),
      anthropicKey: () => { try { return SUPPORT_ANTHROPIC_KEY.value(); } catch { return ""; } },
      anthropicWorkspace: () => { try { return SUPPORT_ANTHROPIC_WORKSPACE.value(); } catch { return ""; } },
      freeDomains: require("./prospects-core").FREE_EMAIL_DOMAINS,
      createKanbanTask: async (task, actor) => (await supportKanbanCall("kanban_create_task", task, actor)).key,
      commentKanbanTask: (key, text, actor) => supportKanbanCall("kanban_comment", { key, text }, actor),
      // Aidan keeps PDFs and images sent "for a skill" here (skill-references/…, no client access in storage.rules).
      bucket: () => require("firebase-admin/storage").getStorage().bucket("backlog-tracker-e4ed2.firebasestorage.app"),
      // Aidan answers from the console's own data through the MCP server's
      // read tools, only those named in aidan-core.js and only board.read
      // ones (mcp-server.js → consoleReader): nothing it can reach writes.
      consoleReader: mcp.consoleReader(require("./aidan-core").CONSOLE_READ_TOOLS),
      // Aidan's self-check files a Backlog ticket (or comments on a matching
      // open one) when a run didn't fully meet its request; the only board
      // write Aidan makes, never one an email asks for.
      improvements: mcp.aidanImprovements(),
      logger,
    });
  }
  return supportMailApi.handle(req, res);
});

// ── AWS Partner Central (Selling + Benefits APIs), keyless ────────────────
// Assumes an IAM role by Google OIDC federation (no AWS key stored anywhere).
// See partner-central.js and deploy/aws/README.md.
const { createPartnerCentralApi } = require("./partner-central");
let partnerCentralApi = null;
function getPartnerCentralApi() {
  if (!partnerCentralApi) {
    const { getAuth } = require("firebase-admin/auth");
    const { GoogleAuth } = require("google-auth-library");
    partnerCentralApi = createPartnerCentralApi({
      db: getFirestore(),
      verifyIdToken: (t) => getAuth().verifyIdToken(t, true),
      resolveConsoleUser: mcp.resolveConsoleUser,
      getWebIdentityToken: async () => {
        const client = await new GoogleAuth().getIdTokenClient("sts.amazonaws.com");
        return client.idTokenProvider.fetchIdToken("sts.amazonaws.com");
      },
      logger,
    });
  }
  return partnerCentralApi;
}
// Promote › Leads: AWS Partner Central lead enrichment and prospecting
// (pc-lead-enrich.js). A new company lead is sent by the write trigger, which
// then follows AWS's asynchronous prospecting task (re-firing itself through
// partnerCentral.checks while it runs; no Cloud Scheduler here, on purpose) and
// moves a lead to Hot Lead when its score says so. Editors send a lead again
// at /partnerCentral/v1/leads/{id}/enrich, answered before the admin routes.
const { createPcLeadEnrich } = require("./pc-lead-enrich");
let pcLeadEnrich = null;
function getPcLeadEnrich() {
  if (!pcLeadEnrich) pcLeadEnrich = createPcLeadEnrich({ db: getFirestore(), partnerCentral: getPartnerCentralApi(), logger });
  return pcLeadEnrich;
}
// 180 s: the Partner Central agent (MCP) can take up to two minutes on a multi-step answer.
// Promote › Leads: Hot Lead → ACE opportunity draft (ace-draft.js). A company lead
// moving to Hot Lead whose TAM company runs on AWS is drafted through the
// Partner Central agent (held for an admin's approval); later stage moves are
// queued for one bulk "Sync ACE stages". Its routes (/v1/leads/{id}/ace…,
// /v1/ace-sync) are answered before the admin routes.
const { createAceDraft } = require("./ace-draft");
let aceDraftApi = null;
function getAceDraft() {
  if (!aceDraftApi) aceDraftApi = createAceDraft({ db: getFirestore(), partnerCentral: getPartnerCentralApi(), logger });
  return aceDraftApi;
}
exports.partnerCentral = onRequest({ cors: false, timeoutSeconds: 180, maxInstances: 3 }, async (req, res) => {
  if (await getPcLeadEnrich().handle(req, res)) return;
  if (await getAceDraft().handle(req, res)) return;
  return getPartnerCentralApi().handle(req, res);
});
exports.aceDraftOnLeadWrite = onDocumentWritten({ document: "leads/{leadId}", timeoutSeconds: 300, maxInstances: 5 },
  (event) => getAceDraft().onLeadWrite(event));
exports.aceDraftOnSessionWrite = onDocumentWritten({ document: "partnerCentralAgentSessions/{sessionId}", timeoutSeconds: 60, maxInstances: 5 },
  (event) => getAceDraft().onSessionWrite(event));
exports.partnerCentralLeadOnWrite = onDocumentWritten({ document: "leads/{leadId}", timeoutSeconds: 540, maxInstances: 5 },
  (event) => getPcLeadEnrich().onLeadWrite(event));

// ACE opportunity stages → GA4 Measurement Protocol, keyed on the GA4
// client_id the website captured with each lead (ace-ga4.js). Run hourly by
// .github/workflows/ace-ga4.yml (POST with X-Board-Key), not by Cloud
// Scheduler: this project has no scheduler jobs (the deploy account can't
// create them, see kanban-mcp.test.js "no scheduled function").
// Sends for real only while Partner Central's catalogue is "AWS".
const GA4_MP_API_SECRET = defineSecret("GA4_MP_API_SECRET");
const { createAceGa4Job } = require("./ace-ga4");
let aceGa4Job = null;
exports.aceToGa4 = onRequest({ cors: false, secrets: [GA4_MP_API_SECRET, BOARD_API_KEY, MEDIA_KEYS_ENC_KEY], timeoutSeconds: 540, maxInstances: 1, concurrency: 1 }, async (req, res) => {
  if (!aceGa4Job) aceGa4Job = createAceGa4Job({ db: getFirestore(), partnerCentral: getPartnerCentralApi(), apiSecret: () => GA4_MP_API_SECRET.value(), boardKey: () => BOARD_API_KEY.value(), logger });
  // The same hourly call keeps the Conversion Funnel's funnelDaily filled
  // (funnel-ingest.js): it runs only when an ingest is due (the first one a
  // 90-day backfill, then at most every 6 hours), and a failure there never
  // stops the ACE job; it is recorded on consoleConfig/funnelIngest instead.
  // The due run has a 150 s budget (DUE_BUDGET_MS): sources it had no time for
  // run on the next hourly call, so the request stays inside ace-ga4.yml's
  // 320 s curl limit.
  if (req.method === "POST" && keyMatches(req.get("x-board-key"), BOARD_API_KEY.value())) {
    // The ACE opportunities' scheduled sync (partner-central.js → syncAce): the stored copy the Leads
    // table and the MCP read tools use is refreshed from AWS here once an hour. First, so the jobs
    // below read current stages. It never throws; a failure is recorded on partnerCentralState/aceSync.
    try { const out = await getPartnerCentralApi().syncAceIfDue({ by: "hourly" }); if (!out.skipped) logger.info("ACE opportunities synced", out); } catch (err) { logger.error("ACE sync failed", { error: String((err && err.message) || err) }); }
    try { await getFunnelIngestJob().runIfDue(); } catch (err) { logger.error("funnelIngest (due run) failed", { error: String((err && err.message) || err) }); }
    // Prospects (TAM): the daily AWS Partner Account Mapping re-sync check
    // (account-mapping.js). It counts the records due a re-sync onto
    // consoleConfig/accountMapping; it never calls AWS and never fails the ACE job.
    try { await getAccountMappingCheck().runIfDue(); } catch (err) { logger.error("accountMapping check failed", { error: String((err && err.message) || err) }); }
    // The daily company brief, in case the pipeline trigger has been quiet since 5:00am.
    await companyBriefJob().runIfDue();
    // The architecture page's draw.io sync (drawio-doc.js), in case the
    // pipeline trigger above has been quiet.
    try { await getDocMirrorSync().runIfDue(); } catch (err) { logger.error("doc mirror sync failed", { error: String((err && err.message) || err) }); }
    // Question bank: the review ticket, for what no question's own write shows (a newly tracked competitor, a
    // ticket closed or deleted by hand, a change missed).
    await require("./site-questions-review").keepQuietly("hourly");
    // Question bank → WordPress: the daily drift check (site-questions-sync.js), once a day.
    try { const out = await getSiteQuestionSync().driftIfDue(); if (!out.skipped) logger.info("question bank drift check", out); } catch (err) { logger.error("question bank drift check failed", { error: String((err && err.message) || err) }); }
  }
  return aceGa4Job.handle(req, res);
});

// Documentation pages synced from a draw.io file in GitHub (drawio-doc.js):
// "Personalisation Hub Core Platform Architecture" follows
// offline2online/diagrams → develop → architectural_diagram.drawio. This
// project has no scheduler jobs, so it is checked when the backlog automation
// writes systemStatus/pipeline (every run, every few minutes) and by the hourly
// aceToGa4 call; runIfDue() calls GitHub at most every 10 minutes. The read
// token is the "githubdiagrams" key in Settings → Integrations & MCP.
const { createDocMirrorSync } = require("./drawio-doc");
let docMirrorSync = null;
function getDocMirrorSync() {
  if (!docMirrorSync) {
    const mediaKeys = require("./media-keys");
    const bucket = () => require("firebase-admin/storage").getStorage().bucket("backlog-tracker-e4ed2.firebasestorage.app");
    docMirrorSync = createDocMirrorSync({
      db: getFirestore(),
      getToken: async (provider) => {
        const key = mediaKeys.keyBytes(MEDIA_KEYS_ENC_KEY.value());
        if (!key) return "";
        const snap = await getFirestore().collection(mediaKeys.COLLECTION).doc(provider).get();
        const box = snap.exists ? (snap.data() || {}).box : null;
        return box ? mediaKeys.decrypt(key, provider, box) : "";
      },
      upload: async (path, bytes, contentType) => {
        const token = require("crypto").randomUUID();
        const b = bucket();
        await b.file(path).save(bytes, { contentType, resumable: false, metadata: { cacheControl: "private, max-age=31536000", metadata: { firebaseStorageDownloadTokens: token } } });
        return `https://firebasestorage.googleapis.com/v0/b/${b.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
      },
      toPng: (svg) => require("sharp")(Buffer.from(svg), { density: 144 }).flatten({ background: "#ffffff" }).png().toBuffer(),
      serverTimestamp: () => FieldValue.serverTimestamp(),
      logger,
    });
  }
  return docMirrorSync;
}
exports.syncDocMirrorsOnPipelineRun = onDocumentWritten({ document: "systemStatus/pipeline", secrets: [MEDIA_KEYS_ENC_KEY], timeoutSeconds: 120, memory: "1GiB", maxInstances: 1 }, async () => {
  try {
    const out = await getDocMirrorSync().runIfDue();
    if (!out.skipped) logger.info("doc mirrors checked", { results: out.results });
  } catch (err) {
    logger.error("doc mirror sync failed", { error: String((err && err.message) || err) });
  }
});

// Question bank → personalisationhub.com, one way (site-questions-sync.js, ticket
// fAppe7i1v2DIeG6vL5iS). A bank entry's write pushes it at once; a page's synced flag pushes its
// entries; the backlog automation's systemStatus/pipeline write (every few minutes) retries what is
// pending or failed; the hourly aceToGa4 call runs the daily drift check. No scheduler job. The
// ph-mcp credential is the "phwordpress" key in Settings → Integrations & MCP (media-keys.js),
// decrypted under MEDIA_KEYS_ENC_KEY. A failure is recorded on the entry, never thrown.
let siteQuestionSync = null;
function getSiteQuestionSync() {
  if (!siteQuestionSync) {
    const { createSiteQuestionSync, basicFromKeys } = require("./site-questions-sync");
    const { loadAll, loadOne, ensureReady } = require("./site-questions");
    siteQuestionSync = createSiteQuestionSync({ db: getFirestore(), getBasic: () => basicFromKeys(getFirestore(), MEDIA_KEYS_ENC_KEY.value()), loadEntries: async () => { await ensureReady(getFirestore()); return loadAll(getFirestore()); }, loadEntry: (id) => loadOne(id, getFirestore()), logger });
  }
  return siteQuestionSync;
}
const SQ_SYNC_OPTS = { secrets: [MEDIA_KEYS_ENC_KEY], timeoutSeconds: 300, maxInstances: 3 };
exports.onSiteQuestionWritten = onDocumentWritten({ document: "siteQuestions/{questionId}", ...SQ_SYNC_OPTS }, async (event) => {
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  // The one Staff Kanban ticket of questions held for the owner (site-questions-review.js). Before the exits
  // below: what holds a question changes nothing WordPress shows.
  await require("./site-questions-review").keepQuietly("change");
  if (!after) return;
  // Only what WordPress shows: question, answer, owner page, order, status, parent.
  const keys = ["question", "answer", "ownerPageId", "order", "status", "parentId"];
  if (before && keys.every((k) => JSON.stringify(before[k] ?? null) === JSON.stringify(after[k] ?? null))) return;
  // Cheap exit for the console-only majority: neither its old nor its new page is synced, and it was never pushed.
  const db = getFirestore();
  const pageIds = [...new Set([before && before.ownerPageId, after.ownerPageId].filter((n) => Number.isInteger(n) && n > 0))];
  const pageSnaps = await Promise.all(pageIds.map((id) => db.collection("siteQuestionPages").doc(String(id)).get()));
  const rec = await db.collection("siteQuestionSync").doc(event.params.questionId).get();
  if (!pageSnaps.some((p) => p.exists && (p.data() || {}).synced === true) && !(rec.exists && (rec.data() || {}).wpPostId)) return;
  try {
    const out = await getSiteQuestionSync().run({ entryId: event.params.questionId, by: "change" });
    if (out.error || (out.counts && out.counts.failed)) logger.warn("question bank push", { id: event.params.questionId, counts: out.counts, error: out.error || null });
  } catch (err) { logger.error("question bank push failed", { id: event.params.questionId, error: String((err && err.message) || err) }); }
});
exports.onSiteQuestionPageWritten = onDocumentWritten({ document: "siteQuestionPages/{pageId}", ...SQ_SYNC_OPTS }, async (event) => {
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  if (Boolean(before && before.synced) === Boolean(after && after.synced)) return;
  try { await getSiteQuestionSync().run({ pageId: Number(event.params.pageId), by: "page-synced" }); } catch (err) { logger.error("question bank page sync failed", { pageId: event.params.pageId, error: String((err && err.message) || err) }); }
});
exports.retrySiteQuestionSyncOnPipelineRun = onDocumentWritten({ document: "systemStatus/pipeline", ...SQ_SYNC_OPTS, maxInstances: 1 }, async () => {
  try { const out = await getSiteQuestionSync().retryIfDue(); if (!out.skipped && out.entries) logger.info("question bank retry", out); } catch (err) { logger.error("question bank retry failed", { error: String((err && err.message) || err) }); }
});

const { createAccountMappingCheck } = require("./account-mapping");
let accountMappingCheck = null;
function getAccountMappingCheck() {
  if (!accountMappingCheck) accountMappingCheck = createAccountMappingCheck({ db: getFirestore(), logger });
  return accountMappingCheck;
}

// Promote › Conversion Funnel: the daily GA4 / Google Ads / leads / ACE ingest
// that fills funnelDaily (funnel-ingest.js). Reads GA4 with this function's own
// service account (Viewer on the GA4 property); no new secret. Started by the
// hourly aceToGa4 call above when due, or by hand:
//   POST /funnelIngest  X-Board-Key: <BOARD_API_KEY>  {"mode": "backfill"}  (90 days)
//   POST /funnelIngest  X-Board-Key: <BOARD_API_KEY>  {"mode": "daily"}     (last 3 days)
const { createFunnelIngestJob } = require("./funnel-ingest");
const { createS3Reader } = require("./pc-export");
const { keyMatches } = require("./lead-ingest");
let funnelIngestJob = null;
function getFunnelIngestJob() {
  if (!funnelIngestJob) {
    const { GoogleAuth } = require("google-auth-library");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/analytics.readonly"] });
    funnelIngestJob = createFunnelIngestJob({
      db: getFirestore(),
      ga4AccessToken: async () => { const client = await auth.getClient(); const t = await client.getAccessToken(); return (t && t.token) || t; },
      // The account GA4 is read as, recorded on consoleConfig/funnelIngest.ga4Access so the
      // Conversion Funnel can name who needs Viewer on the property. Read, never inferred:
      // the credentials first, then the metadata server's default account; "" if neither answers.
      serviceAccountEmail: async () => {
        try { const c = await auth.getCredentials(); if (c && c.client_email) return c.client_email; } catch { /* fall through */ }
        try {
          const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email", { headers: { "Metadata-Flavor": "Google" } });
          if (r.ok) return (await r.text()).trim();
        } catch { /* not on Google Cloud */ }
        return "";
      },
      gcpProject: process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || "",
      partnerCentral: getPartnerCentralApi(),
      // The Partner Central S3 data export (pc-export.js), read with the same
      // keyless role credentials; dormant until consoleConfig/funnelIngest.pcExportBucket is set.
      pcExportS3: createS3Reader({ credentials: () => getPartnerCentralApi().awsCredentials() }),
      boardKey: () => BOARD_API_KEY.value(),
      serverTimestamp: () => FieldValue.serverTimestamp(),
      logger,
    });
  }
  return funnelIngestJob;
}
exports.funnelIngest = onRequest({ cors: false, secrets: [BOARD_API_KEY], timeoutSeconds: 540, maxInstances: 1, concurrency: 1 }, (req, res) => getFunnelIngestJob().handle(req, res));

// Promote › Leads and Prospects (TAM): company enrichment (lead-enrich.js). An
// agent (Claude with web search, under the same ANTHROPIC_API_KEY as Staff
// Kanban's agent fill; "unset" until that repo secret exists) researches the
// company; no paid data provider is used. The page's Enrich / Refresh button
// queues a run (leadEnrich); the two triggers below run it, and also run one
// for every lead and prospect when it is created.
const LEAD_ENRICH_ANTHROPIC_KEY = defineSecret("ANTHROPIC_API_KEY");
// The workspace that key's requests run in, for a key made for the whole
// organisation: Anthropic refuses those without it (every run failed that way
// on 11 Nov 2026). "unset" when the key is already tied to a workspace.
const LEAD_ENRICH_ANTHROPIC_WORKSPACE = defineSecret("ANTHROPIC_WORKSPACE_ID");
const LEAD_ENRICH_SECRETS = [LEAD_ENRICH_ANTHROPIC_KEY, LEAD_ENRICH_ANTHROPIC_WORKSPACE];
const { createLeadEnrich } = require("./lead-enrich");
let leadEnrichApi = null;
function leadEnrichInstance() {
  if (!leadEnrichApi) {
    const { getAuth } = require("firebase-admin/auth");
    leadEnrichApi = createLeadEnrich({
      db: getFirestore(),
      verifyIdToken: (t) => getAuth().verifyIdToken(t, true),
      resolveConsoleUser: (email) => mcp.resolveConsoleUser(email),
      anthropicKey: () => { try { return LEAD_ENRICH_ANTHROPIC_KEY.value(); } catch { return ""; } },
      anthropicWorkspace: () => { try { return LEAD_ENRICH_ANTHROPIC_WORKSPACE.value(); } catch { return ""; } },
      // Company logos are copied here (brand/<company>/...) for the walkthrough demos.
      bucket: () => require("firebase-admin/storage").getStorage().bucket("backlog-tracker-e4ed2.firebasestorage.app"),
      serverTimestamp: () => FieldValue.serverTimestamp(),
      logger,
    });
  }
  return leadEnrichApi;
}
// /v1/logos (Find logos again) answers when its logo-only pass is done, so it is given longer than a queued run needs.
exports.leadEnrich = onRequest({ secrets: LEAD_ENRICH_SECRETS, cors: false, timeoutSeconds: 180, memory: "512MiB", maxInstances: 5 }, (req, res) => leadEnrichInstance().handle(req, res));
exports.enrichLeadOnWrite = onDocumentWritten({ document: "leads/{leadId}", secrets: LEAD_ENRICH_SECRETS, timeoutSeconds: 540, memory: "512MiB", maxInstances: 3 },
  (event) => leadEnrichInstance().onEnrichWrite("leads", event));
exports.enrichProspectOnWrite = onDocumentWritten({ document: "prospects/{prospectId}", secrets: LEAD_ENRICH_SECRETS, timeoutSeconds: 540, memory: "512MiB", maxInstances: 3 },
  (event) => leadEnrichInstance().onEnrichWrite("prospects", event));
// The Company logo standard's backfill (scripts/logo-backfill.js queues a run in
// logoBackfills/{runId}); each pass works for about 400 s and queues the next.
exports.logoBackfillOnWrite = onDocumentWritten({ document: "logoBackfills/{runId}", secrets: LEAD_ENRICH_SECRETS, timeoutSeconds: 540, memory: "1GiB", maxInstances: 1 },
  (event) => leadEnrichInstance().onLogoBackfillWrite(event));
// The walkthrough brand's release runner (scripts/walkthrough-brands.js queues a run in
// walkthroughBrandRuns/{runId}): sets Yum! Brands -> KFC and CP Group -> 7-Eleven, dry run first.
exports.walkthroughBrandRunOnWrite = onDocumentWritten({ document: "walkthroughBrandRuns/{runId}", secrets: LEAD_ENRICH_SECRETS, timeoutSeconds: 540, memory: "1GiB", maxInstances: 1 },
  (event) => leadEnrichInstance().onWalkthroughBrandRunWrite(event));

// Promote › Leads: website form submissions (lead-ingest.js). Server-to-server,
// guarded by the LEAD_INGEST_KEY secret the website holds.
const LEAD_INGEST_KEY = defineSecret("LEAD_INGEST_KEY");
const { createLeadIngest } = require("./lead-ingest");
let leadIngestApi = null;
exports.leadIngest = onRequest({ secrets: [LEAD_INGEST_KEY], cors: false, timeoutSeconds: 30, maxInstances: 5 }, (req, res) => {
  if (!leadIngestApi) leadIngestApi = createLeadIngest({ db: getFirestore(), key: () => LEAD_INGEST_KEY.value(), logger });
  return leadIngestApi.handle(req, res);
});

// Promote › Conversion Funnel: AI agent and crawler requests, one day at a time, from
// personalisationhub.com's PH AI Traffic snippet (agent-traffic-ingest.js). Server to
// server, the same LEAD_INGEST_KEY as leadIngest; replaces the day's "ai-agents" rows.
const { createAgentTrafficIngest } = require("./agent-traffic-ingest");
let agentTrafficIngestApi = null;
exports.agentTrafficIngest = onRequest({ secrets: [LEAD_INGEST_KEY], cors: false, timeoutSeconds: 60, maxInstances: 2, concurrency: 1 }, (req, res) => {
  if (!agentTrafficIngestApi) agentTrafficIngestApi = createAgentTrafficIngest({ db: getFirestore(), key: () => LEAD_INGEST_KEY.value(), logger, serverTimestamp: () => FieldValue.serverTimestamp() });
  return agentTrafficIngestApi.handle(req, res);
});

// Public, read-only help search for AI agents (no sign-in) — see help-search.js.
// Served at /help-api/** on the console's Hosting site (firebase.json rewrite).
// Alerts (abuse = many 429s, errors = 5xx) go to NOTIFY_WEBHOOK_URL, the same
// channel as Notify Claude, so they reach Rob. Nothing is posted when it is unset.
async function postHelpApiAlert({ kind, text, stats }) {
  const url = NOTIFY_WEBHOOK_URL.value();
  if (!url) { logger.warn("NOTIFY_WEBHOOK_URL is not set - help API alert not delivered", { kind }); return; }
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: `:rotating_light: ${text}`, kind: `help-api-${kind}`, stats }) });
  if (!res.ok) logger.error("Help API alert webhook responded with a non-2xx status", { status: res.status });
}
const helpApi = createHelpApi({ db: { collection: (n) => getFirestore().collection(n) }, logger, alert: postHelpApiAlert });
exports.helpSearch = onRequest({ cors: false, timeoutSeconds: 30, memory: "512MiB", concurrency: 80, maxInstances: 10, secrets: [NOTIFY_WEBHOOK_URL] }, (req, res) => helpApi.handle(req, res));
// Proves alert delivery end to end: POST with the board key (X-Board-Key) and
// the test alert lands in the webhook channel. Not served on the public Hosting site.
exports.helpApiTestAlert = onRequest({ cors: false, timeoutSeconds: 30, secrets: [NOTIFY_WEBHOOK_URL, BOARD_API_KEY] }, async (req, res) => {
  const presented = String(req.get("x-board-key") || "");
  const configured = BOARD_API_KEY.value();
  if (req.method !== "POST") { res.status(405).set("Allow", "POST").json({ error: "method_not_allowed" }); return; }
  if (!configured || !presented || !timingSafeEqual(presented, configured)) { res.status(401).json({ error: "missing or invalid X-Board-Key" }); return; }
  const sent = helpApi.testAlert();
  await new Promise((r) => setTimeout(r, 1500));
  res.status(200).json({ sent, webhookConfigured: !!NOTIFY_WEBHOOK_URL.value() });
});

// Refresh ping: a change to what the Support Centre shows (an article's
// published fields, a category) tells the WordPress site to re-read
// /help-api/data/* now, instead of waiting for its hourly sync. Debounced
// across instances through settings/faqRefreshPing (5 s to coalesce quick
// edits, then at most one call per 60 s); 4 s timeout; failures are logged
// and never retried. See faq-feed.js.
const faqFeed = require("./faq-feed");
const refreshPinger = faqFeed.createRefreshPinger({ store: faqFeed.firestoreRefreshStore({ doc: (p) => getFirestore().doc(p), runTransaction: (fn) => getFirestore().runTransaction(fn) }), logger });
const REFRESH_OPTS = { timeoutSeconds: 90, memory: "256MiB", maxInstances: 5 };
exports.pingSupportCentreOnArticleChange = onDocumentWritten({ document: "faqArticles/{articleId}", ...REFRESH_OPTS }, async (event) => {
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  if (!faqFeed.articleChangesPublished(event.params.articleId, before, after)) return;
  await refreshPinger.request();
});
exports.pingSupportCentreOnCategoryChange = onDocumentWritten({ document: "faqCategories/{categoryId}", ...REFRESH_OPTS }, async (event) => {
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  if (!faqFeed.categoryChangesPublished(event.params.categoryId, before, after)) return;
  await refreshPinger.request();
});
exports.syncConsoleUserClaims = mcp.syncConsoleUserClaims;
exports.syncMemberDirectory = mcp.syncMemberDirectory;
exports.kanbanNotifyTask = mcp.kanbanNotifyTask;
exports.projectMembershipFromKanban = mcp.projectMembershipFromKanban;
exports.kanbanNotifyComment = mcp.kanbanNotifyComment;
exports.kanbanPerfTask = mcp.kanbanPerfTask;
exports.kanbanPerfComment = mcp.kanbanPerfComment;
exports.kanbanAgentRollup = mcp.kanbanAgentRollup;
exports.kanbanDepsTask = mcp.kanbanDepsTask;
exports.kanbanDepsAgent = mcp.kanbanDepsAgent;
exports.kanbanContextTask = mcp.kanbanContextTask;
exports.kanbanContextState = mcp.kanbanContextState;
exports.kanbanContextComment = mcp.kanbanContextComment;

// ── PH Agent Context: the search index and the topic cache ────────────────
// (functions/context, MCP.md → "PH Agent Context".) One trigger per source
// collection: when a record is written, its ONE entry in `searchIndex` is
// rewritten (and the cached topic packs that cite it are marked stale), so a
// search never reads a source collection. contextPrewarmTopic rebuilds a
// topic pack that has just gone stale when the topic was used recently.
// A failure is logged with the record's path only (never its text: support
// threads are customers' email) and is not retried; the backfill
// (scripts/context-backfill.js) repairs whatever a missed event left behind.
function contextTrigger(name, opts) {
  const t = mcp.context.triggers.find((x) => x.name === name);
  if (!t) throw new Error(`functions/context has no trigger called ${name}`);
  return onDocumentWritten(Object.assign({ document: t.document, timeoutSeconds: 120, memory: "512MiB", maxInstances: 5 }, opts || {}), async (event) => {
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    try {
      await t.run(event.params || {}, before, after);
    } catch (err) {
      logger.error("context trigger failed", { trigger: name, params: event.params || {}, error: String(err && err.message ? err.message : err) });
    }
  });
}
exports.contextIndexTicket = contextTrigger("contextIndexTicket");
exports.contextIndexTicketFile = contextTrigger("contextIndexTicketFile");
exports.contextIndexKanbanTask = contextTrigger("contextIndexKanbanTask");
exports.contextIndexKanbanComment = contextTrigger("contextIndexKanbanComment");
exports.contextIndexKanbanFile = contextTrigger("contextIndexKanbanFile");
exports.contextIndexProject = contextTrigger("contextIndexProject");
exports.contextIndexProjectMd = contextTrigger("contextIndexProjectMd");
exports.contextIndexProjectDoc = contextTrigger("contextIndexProjectDoc");
exports.contextIndexInterface = contextTrigger("contextIndexInterface");
exports.contextIndexConcept = contextTrigger("contextIndexConcept");
exports.contextIndexCritique = contextTrigger("contextIndexCritique");
exports.contextIndexFaqArticle = contextTrigger("contextIndexFaqArticle");
exports.contextIndexDocArticle = contextTrigger("contextIndexDocArticle");
exports.contextIndexDocCategory = contextTrigger("contextIndexDocCategory");
exports.contextIndexLead = contextTrigger("contextIndexLead");
exports.contextIndexProspect = contextTrigger("contextIndexProspect");
exports.contextIndexSkill = contextTrigger("contextIndexSkill");
exports.contextIndexSupportThread = contextTrigger("contextIndexSupportThread");
exports.contextIndexSupportMessage = contextTrigger("contextIndexSupportMessage");
// The prewarm builds a pack, so it holds the whole index in memory like the MCP server does.
exports.contextPrewarmTopic = contextTrigger("contextPrewarmTopic", { memory: "1GiB", maxInstances: 3 });

// Test-only hook, same pattern as mcp-server.js's own `mcp.__test` — lets
// test/routine-binding-trigger.test.js exercise resolveRoutineCredentials
// directly instead of standing up a full onDocumentUpdated + fetch-mocking
// harness for something that's pure db-read-then-fallback logic.
exports.__test = { runModelSuggest, liftModelHold, modelSuggestNeeded, requiredToolsBlock, normaliseConnectors, projectRoutineCredentials, resolveProjectRoutineCredentials, advancedRoutineCredentials, advancedRoutineFor, loadPhaseSkillBindings, phaseSkillsBlock, ownerSessionGroups, ownerRoutineCredentials, runDependencyIntake, runOwnershipCheck, newBuildAttemptId, heartbeatHint, buildDeployFireText, runTicketIntake, resolveRoutineCredentials, stampMs, itemNotesBlock, perItemFireText, fireBuildSessionsPerItem, fireRetryPlan, lastFireRecord, stampBuildReportedAt, stampStatusEnteredAt, stampFlowStage, postTrainStuck, trainStuckMessage, postRoutineNotStarting };
