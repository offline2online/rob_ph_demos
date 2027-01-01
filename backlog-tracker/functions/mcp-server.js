// PH Agent Console — MCP server + its own OAuth 2.1 authorization server.
//
// WHAT THIS IS FOR
// The console (this app, https://backlog-tracker-e4ed2.web.app/) is already
// behind Google sign-in for people. This module puts the same board behind
// an MCP endpoint so a TEAM MEMBER'S AI AGENT — Claude Desktop, Claude
// Code, claude.ai custom connectors, or anything else that speaks MCP — can
// read and update the board as that person, signing in with the exact same
// Personalisation Hub / offline2online credentials they already use for the
// console. No per-person API key to mint, copy around or rotate: the agent
// runs an ordinary OAuth flow, the person clicks "Sign in with Google" (or
// types their email + password), and that is the whole setup.
//
// WHY AN OAUTH SERVER AND NOT "PASTE A TOKEN"
// BOARD_API_KEY (see boardApi in index.js) is one shared secret that speaks
// for the whole board with no idea who is holding it. That is fine for one
// automation principal; it is exactly wrong for a team. Here every access
// token is bound to one signed-in Firebase Auth user, carries that person's
// role, is revocable on its own, and every write it makes is attributed to
// their email — on the ticket itself and in mcpAuditLog.
//
// WHAT IT DELIBERATELY DOES NOT DO
// Triggering campaigns / Notify Claude / Deploy to Main stay where they
// are: the board's own buttons and the Routine they fire. No tool here
// fires a Routine, writes a train field (trainReady, patchReady,
// mergeReady, revertReady), or moves a card's status. Agents file, read,
// enrich and comment on work; the release pipeline keeps its human gates.
// See MCP.md → "What the agent can and can't do".
//
// SHAPE OF THE HTTP SURFACE (all under https://<host>/mcp, plus two
// well-known documents that RFC 9728/8414 require at the host root):
//   GET  /.well-known/oauth-protected-resource[/mcp]  resource metadata
//   GET  /.well-known/oauth-authorization-server[/*]  AS metadata
//   POST /mcp/register            dynamic client registration (RFC 7591)
//   GET  /mcp/authorize           sign-in page (Google or email+password)
//   POST /mcp/authorize/complete  page posts the Firebase ID token here
//   POST /mcp/token               code+PKCE -> access/refresh token
//   POST /mcp/revoke              token revocation (RFC 7009)
//   POST /mcp                     the MCP endpoint itself (Streamable HTTP)
//   POST /mcp/site-questions/decide  the owner's decision on a held question bank change
//   POST /mcp/site-questions/{save,approve,retire}  an editor manages a question on Support › Question bank
//   POST /mcp/go-live/{preview,start,reopen,approve,internal-check}  Release go-live and Complete project (go-live.js)
//   POST /mcp/go-live/{help-start,help-approve}  the release's help articles and FAQs (release-help.js)
//   POST /mcp/claims/sync         self-heal a new member's custom claim
//   POST /mcp/admin/provision     admin: ensure a member's sign-in exists
"use strict";

const crypto = require("crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const { defineSecret } = require("firebase-functions/params");
const kanban = require("./kanban");
const previewLinks = require("./preview-links");
const identity = require("./identity");
const leads = require("./leads");
const prospects = require("./prospects");
const visibility = require("./visibility");
const siteQuestions = require("./site-questions");
const questionReview = require("./site-questions-review");
const goLive = require("./go-live");
const releaseHelp = require("./release-help");
const goLiveCore = require("./go-live-core");
const sourceGuard = require("./source-guard");
const releaseGroups = require("./release-groups");
// Staff Kanban's voice agent fill (functions/kanban.js). "unset" until the
// ANTHROPIC_API_KEY repo secret is added (the deploy workflow writes the
// placeholder so the deploy never fails on a missing secret).
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
// The workspace for a key made for the whole organisation ("unset" otherwise); see lead-enrich.js workspaceHeaders.
const ANTHROPIC_WORKSPACE_ID = defineSecret("ANTHROPIC_WORKSPACE_ID");
// Decrypts the question bank sync's ph-mcp key (media-keys.js "phwordpress") and the visibility check's OpenAI
// and Perplexity keys (ask_visibility_engine); already set for mediaKeys.
const MEDIA_KEYS_ENC_KEY = defineSecret("MEDIA_KEYS_ENC_KEY");
const { getFirestore, FieldValue, FieldPath } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
// The MCP Apps views behind the two "board" tools (see that file's header).
const { inFlightItemIds } = require("./notify-routine");
const ownerFiring = require("./owner-firing");
// Project membership and per-user visibility (IQWYNe5Izp2woiYNZyT9).
const membership = require("./project-membership");
const approvalRouting = require("./approval-routing");
// Build order (ZE8h8cfaezOb0eTsRjSH): dependencies as data, cycles refused,
// and the order a send_to_build click fires in.
const buildOrder = require("./build-order");
const ownership = require("./ownership");
// Scheduled builds in Sydney time (k7mrKaRaW5T22u1jhZoG).
const scheduleTime = require("./schedule-time");
const weeklyVisibility = require("./weekly-visibility");
const visibilityCore = require("./visibility-core");
const kanbanCore = require("./kanban-core");
const cardState = require("./card-state");
const { MCP_APP_MIME, UI_META, BOARD_VIEWS, viewByUri, boardViewHTML } = require("./mcp-app-views.js");
const codeMode = require("./code-mode");
const contextLib = require("./context");
const { contextTools } = require("./context/tools");

// initializeApp() runs in index.js before this module is required; resolve
// the SDK singletons lazily so require order can never bite.
const db = () => getFirestore();
const adminAuth = () => getAuth();

const PROJECT_ID = process.env.GCLOUD_PROJECT || "backlog-tracker-e4ed2";
// Where the console is actually served from — the origin a hosting rewrite
// puts in front of this function. Everything the OAuth documents advertise
// has to be reachable at this origin, not at the raw cloudfunctions.net URL,
// or clients will discover endpoints they then can't redirect back through.
const PUBLIC_ORIGIN = process.env.MCP_PUBLIC_ORIGIN || `https://${PROJECT_ID}.web.app`;
const RESOURCE_URL = `${PUBLIC_ORIGIN}/mcp`;
// The Personalisation Hub mark (public/img/ph-mark.*), served as static files
// from this same origin. MCP's Implementation schema carries an `icons` array,
// so a client can show the PH mark beside this server in its connector/tool
// list instead of a generic placeholder. SVG first — crisp at any size and
// under a kilobyte — with PNGs for clients that won't render SVG.
//
// No `theme` variants: the mark's centre is transparent rather than white, so
// the four coloured bars read correctly on a light and a dark UI alike.
const SERVER_ICONS = [
  { src: `${PUBLIC_ORIGIN}/img/ph-mark.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
  { src: `${PUBLIC_ORIGIN}/img/ph-mark-512.png`, mimeType: "image/png", sizes: ["512x512"] },
  { src: `${PUBLIC_ORIGIN}/img/ph-mark-192.png`, mimeType: "image/png", sizes: ["192x192"] },
  { src: `${PUBLIC_ORIGIN}/img/ph-mark-64.png`, mimeType: "image/png", sizes: ["64x64"] },
];

// Same non-secret web config the console itself uses (public/js/firebase-config.js)
// — the sign-in page below is a normal Firebase Auth client.
const WEB_API_KEY = "AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g";
const AUTH_DOMAIN = `${PROJECT_ID}.firebaseapp.com`;

// The account owner is whoever carries the `owner: true` custom claim on
// their Firebase Auth user (set once by scripts/set-owner-claim.js — never by
// a client, never from this repo). firestore.rules and storage.rules read the
// same claim, so an owner is always an admin even if consoleUsers is empty:
// there is still no way to lock every owner out of the thing that grants
// access, and no address is written into the code. Everyone else is a
// consoleUsers doc. The board automation user never carries the claim — it
// is the Routine's service identity, not a person, and has no business
// holding an MCP token.
const OWNER_CLAIM = "owner";
const ownerCache = new Map(); // lowercased email -> { owner, at }
const OWNER_CACHE_MS = 60 * 1000;
function claimsSayOwner(claims) {
  return !!(claims && claims[OWNER_CLAIM] === true);
}
// Owner status for an address when the caller has no decoded token in hand
// (an OAuth refresh, a stored session). Reads the Auth user's claims; cached
// for a minute so a busy MCP session doesn't call Auth on every request.
async function isOwnerEmail(lower, claims) {
  if (claims) return claimsSayOwner(claims);
  const hit = ownerCache.get(lower);
  if (hit && Date.now() - hit.at < OWNER_CACHE_MS) return hit.owner;
  let owner = false;
  try {
    const user = await adminAuth().getUserByEmail(lower);
    owner = claimsSayOwner(user && user.customClaims);
  } catch { owner = false; }
  ownerCache.set(lower, { owner, at: Date.now() });
  return owner;
}

const ROLE_RANK = { viewer: 1, editor: 2, admin: 3 };
const ACCESS_TOKEN_TTL_S = 60 * 60;            // 1 hour
const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 60; // 60 days
const AUTH_CODE_TTL_S = 10 * 60;               // 10 minutes
const SCOPES = ["board.read", "board.write"];

// MCP protocol versions this server can speak, newest first. initialize
// echoes the client's version when we know it, and otherwise answers with
// the newest — which is what the spec tells a server to do when it does not
// support what the client asked for.
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

// ── small helpers ─────────────────────────────────────────────────────────

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function sha256b64url(input) {
  return b64url(crypto.createHash("sha256").update(input).digest());
}
// Tokens and codes are random secrets; only their SHA-256 is ever written
// to Firestore, so a leaked database dump cannot be replayed against the
// board. (The doc id IS the hash — a lookup is one get(), no scan.)
function newSecret(prefix) {
  return `${prefix}_${b64url(crypto.randomBytes(32))}`;
}
function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}
function constantTimeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
function escapeHTML(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
// The host a consent will send its code back to — shown on the consent
// card so a registered-by-anyone client can't hide behind a friendly name.
function redirectHostLabel(uri) {
  try { const u = new URL(String(uri || "")); return u.protocol === "https:" || u.protocol === "http:" ? u.host : `${u.protocol}//`; }
  catch { return "unknown"; }
}
// JSON destined for a <script> block: close out "</script>" and friends so
// a value can never end the element it lives in.
function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}
function nowSeconds() { return Math.floor(Date.now() / 1000); }
function tsToISO(v) {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate().toISOString();
  if (v instanceof Date) return v.toISOString();
  // run-backlog-automation.js writes updatedAt as an ISO-8601 string.
  if (typeof v === "string") {
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  return null;
}
// Sort key in epoch ms for a Timestamp, Date or ISO string; 0 when unusable.
function tsToMillis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis() || 0;
  const iso = tsToISO(v);
  return iso ? Date.parse(iso) : 0;
}

function cors(req, res) {
  const origin = req.get("origin");
  res.set("Access-Control-Allow-Origin", origin || "*");
  if (origin) res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID");
  res.set("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
  res.set("Access-Control-Max-Age", "3600");
}

function oauthError(res, status, error, description) {
  res.status(status).json({ error, error_description: description });
}

// Per-instance, per-IP fixed-window rate limit for the endpoints anyone on
// the internet can reach without a credential (client registration above
// all, which writes a Firestore doc per call). Instance-local by design:
// with maxInstances capped, "N per window per instance" is still a hard
// ceiling on what an attacker can make us write, and it costs no reads.
const RATE_WINDOW_MS = 10 * 60 * 1000;
const rateBuckets = new Map();
function clientIp(req) {
  const fwd = String(req.get("x-forwarded-for") || "").split(",")[0].trim();
  return fwd || req.ip || "unknown";
}
function rateLimited(req, bucket, max) {
  const key = `${bucket}:${clientIp(req)}`;
  const now = Date.now();
  let entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) { entry = { count: 0, resetAt: now + RATE_WINDOW_MS }; rateBuckets.set(key, entry); }
  entry.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (v.resetAt <= now) rateBuckets.delete(k);
  }
  return entry.count > max;
}
function tooMany(res) {
  res.status(429).set("Retry-After", "600").json({ error: "rate_limited", error_description: "too many requests from this address — try again in a few minutes" });
}

// A personal Routine's fire URL receives the fire text — which includes the
// board's automation credentials — so it may only ever point at Anthropic's
// Routine API. Anything else would be an editor handing themselves the key.
const ROUTINE_FIRE_HOSTS = ["api.anthropic.com"];
function routineFireHostAllowed(fireUrl) {
  try {
    const u = new URL(String(fireUrl || ""));
    return u.protocol === "https:" && ROUTINE_FIRE_HOSTS.includes(u.hostname.toLowerCase());
  } catch { return false; }
}

// ── who may connect, and as what ──────────────────────────────────────────
//
// One membership record per person, keyed by lowercased email:
//   consoleUsers/{email} = { email, displayName, role, disabled, mcpEnabled, ... }
// The same collection gates the browser console (auth-gate.js + the
// consoleUsers lookup in firestore.rules), so "added as a user to the
// platform" means exactly one thing in both places — add someone once and
// both their browser session and their agent work.

// `claims` is the caller's decoded ID token when there is one; without it the
// owner claim is read from the Auth user (isOwnerEmail).
async function resolveConsoleUser(email, claims) {
  const lower = String(email || "").trim().toLowerCase();
  if (!lower) return null;
  // Keep the Staff Kanban's alias map current for everything this request
  // goes on to do (identity.js; cached, one read a minute at most).
  await identity.refresh(db);
  const isStaticAdmin = await isOwnerEmail(lower, claims);
  let data = null;
  try {
    const snap = await db().collection("consoleUsers").doc(lower).get();
    if (snap.exists) data = snap.data() || {};
  } catch (err) {
    logger.error("consoleUsers lookup failed", { email: lower, error: String(err) });
    if (!isStaticAdmin) return null;
  }
  if (!data && !isStaticAdmin) return null;
  if (data && data.disabled === true) return null;
  const role = isStaticAdmin ? "admin" : (ROLE_RANK[data && data.role] ? data.role : "editor");
  return {
    email: lower,
    displayName: (data && data.displayName) || "",
    role,
    // Default-on: someone trusted with the console is trusted with their
    // own agent unless an admin explicitly says otherwise. The toggle
    // exists so access can be cut for one person without removing them
    // from the board entirely.
    mcpEnabled: !data || data.mcpEnabled !== false,
    bootstrapAdmin: isStaticAdmin && !data,
    // Agent console set-up (Iy12WbNxNIyVT1wsXfrg): the row's own record, so
    // the per-call nudge check needs no second read of it. null: no row.
    agentConsole: data ? (data.agentConsole && typeof data.agentConsole === "object" ? data.agentConsole : {}) : null,
  };
}

function atLeast(role, needed) {
  return (ROLE_RANK[role] || 0) >= (ROLE_RANK[needed] || 0);
}

// Keep a custom claim on the Firebase Auth user in step with the
// consoleUsers doc. Firestore rules read the doc directly (so a brand-new
// member works the instant they are added, with no token refresh), but
// STORAGE rules cannot read Firestore at all — attachments would be
// uploadable only by the two bootstrap admins without this claim. It also
// makes the common rules path cheap: a claim check costs no document read.
// Staff Kanban: every member's name and photo for the board (functions/kanban.js).
exports.syncMemberDirectory = onDocumentWritten("consoleUsers/{userEmail}", (event) => kanban.syncMemberDirectoryWrite(event));
// Staff Kanban notifications (functions/kanban-notify.js): one fan-out for the
// board, MCP and voice paths. Read ones are pruned when their owner marks
// notifications read (kanban-notify.js pruneReadFor): no scheduled function.
const kanbanNotify = require("./kanban-notify");
exports.kanbanNotifyTask = onDocumentWritten("kanbanTasks/{key}", (event) => kanbanNotify.taskWritten(event));
// Project membership (IQWYNe5Izp2woiYNZyT9): being assigned a Staff Kanban
// ticket in a project makes that person a member of it.
exports.projectMembershipFromKanban = onDocumentWritten("kanbanTasks/{key}", (event) => membership.kanbanMembershipWrite(db, FieldValue, event, logger));
// A comment's creation notifies as ever; an edit notifies only the people it newly @mentions.
exports.kanbanNotifyComment = onDocumentWritten("kanbanTasks/{key}/comments/{commentId}", (event) => {
  const before = event.data && event.data.before && event.data.before.exists;
  const after = event.data && event.data.after && event.data.after.exists;
  if (!before && after) return kanbanNotify.commentCreated({ id: event.id, params: event.params, data: event.data.after });
  return before && after ? kanbanNotify.commentEdited({ id: event.id, params: event.params, data: event.data }) : null;
});
// Team performance (functions/kanban-perf.js, KB-PERF): passes, send-backs and
// reactions, one kanbanPerfEvents document each, for the monthly summary.
const kanbanPerf = require("./kanban-perf");
exports.kanbanPerfTask = onDocumentWritten("kanbanTasks/{key}", (event) => kanbanPerf.taskWritten(event));
exports.kanbanPerfComment = onDocumentWritten("kanbanTasks/{key}/comments/{commentId}", (event) => kanbanPerf.commentWritten(event));
// Send to Agent (functions/kanban-agent.js, KB-AGENT-1): a linked agent ticket's
// move recounts its Kanban ticket's agent tickets, and moves it to Ready for
// Testing once every one is built. Writes without a kanbanKey return at once.
const kanbanAgent = require("./kanban-agent");
exports.kanbanAgentRollup = onDocumentWritten("backlogItems/{itemId}", (event) => kanbanAgent.agentTicketWritten(event));
// Cross-board dependencies (functions/kanban-deps.js, yrjTyVBTfy09asCsoxqN): a
// link between a Staff Kanban ticket and an Agent Board ticket is mirrored onto
// the other ticket, and kanbanLocks/{key} (what a Kanban ticket waits on and
// blocks, and whether it is locked) is rebuilt as either side moves. Writes
// that carry no cross-board link return at once.
const kanbanDeps = require("./kanban-deps");
exports.kanbanDepsTask = onDocumentWritten("kanbanTasks/{key}", (event) => kanbanDeps.taskWritten(event));
exports.kanbanDepsAgent = onDocumentWritten("backlogItems/{itemId}", (event) => kanbanDeps.agentWritten(event));
// The agent context of a Staff Kanban ticket (functions/kanban-context.js,
// KB-CTX): completing the ticket writes the final summary and closes the file,
// reopening it opens it; a replaced current state is kept in the history; and a
// long comment an agent wrote straight to Firestore is shortened.
const kanbanContext = require("./kanban-context");
const docOf = (s) => (s && s.exists ? s.data() : null);
exports.kanbanContextTask = onDocumentWritten("kanbanTasks/{key}", (event) => kanbanContext.taskWritten(db(), FieldValue, event.params.key, docOf(event.data && event.data.before), docOf(event.data && event.data.after), logger));
exports.kanbanContextState = onDocumentWritten("kanbanTasks/{key}/context/{docId}", async (event) => {
  if (event.params.docId !== ticketContext.STATE_DOC) return;
  await ticketContext.archiveReplacedState(db(), event.params.key, docOf(event.data && event.data.before), docOf(event.data && event.data.after));
});
exports.kanbanContextComment = onDocumentWritten("kanbanTasks/{key}/comments/{commentId}", async (event) => {
  if (docOf(event.data && event.data.before)) return; // a new comment only: an edit is its author's
  await kanbanContext.commentCreated(db(), event.params.key, event.params.commentId, docOf(event.data && event.data.after));
});
// The helpers Staff Kanban's browser endpoints share with the rest of this file.
const kanbanHelpers = {
  requireConsoleUser: (req, minRole) => requireConsoleUser(req, minRole),
  rateLimited: (req, bucket, max) => rateLimited(req, bucket, max),
  tooMany: (res) => tooMany(res),
  anthropicKey: () => { try { return ANTHROPIC_API_KEY.value(); } catch { return ""; } },
  anthropicWorkspace: () => { try { return ANTHROPIC_WORKSPACE_ID.value(); } catch { return ""; } },
  suggestCategory: (text) => suggestCategory(text),
  get publicOrigin() { return PUBLIC_ORIGIN; },
};

exports.syncConsoleUserClaims = onDocumentWritten("consoleUsers/{userEmail}", async (event) => {
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const email = String(event.params.userEmail || "").toLowerCase();
  if (!email) return;
  // Activity stamps (lastLoginAt / lastMcpAt) change nothing the claim reads.
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  if (before && after && before.role === after.role && before.disabled === after.disabled) return;
  const role = after && after.disabled !== true ? (ROLE_RANK[after.role] ? after.role : "editor") : null;
  try {
    const user = await adminAuth().getUserByEmail(email);
    const claims = Object.assign({}, user.customClaims || {});
    if (role) { claims.consoleRole = role; claims.consoleEditor = atLeast(role, "editor"); }
    else { delete claims.consoleRole; delete claims.consoleEditor; }
    await adminAuth().setCustomUserClaims(user.uid, claims);
    if (!role) {
      // Removing the claim alone left the person's existing ID token — and
      // with it storage.rules access — valid for up to an hour. Revoking
      // their refresh tokens ends the browser session at the next token
      // refresh (the SDK refreshes within minutes), and every endpoint here
      // verifies with checkRevoked so an MCP consent can't ride it either.
      try { await adminAuth().revokeRefreshTokens(user.uid); } catch (err) {
        logger.warn("could not revoke refresh tokens for removed member", { email, error: String(err) });
      }
    }
    logger.info("console claim synced", { email, role: role || "(removed)" });
  } catch (err) {
    // No Auth account yet is the normal case for someone invited before
    // their first sign-in — /mcp/claims/sync fills it in when they arrive.
    if (err && err.code === "auth/user-not-found") {
      logger.info("console claim deferred — no sign-in yet", { email });
      return;
    }
    logger.error("console claim sync failed", { email, error: String(err) });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// OAuth 2.1 authorization server
// ══════════════════════════════════════════════════════════════════════════
//
// Rolled here rather than bolted onto an external IdP because the identity
// we want IS the console's own Firebase Auth user. The browser half of the
// flow is a normal Firebase sign-in page (Google popup or email+password);
// this server only trades the resulting ID token for MCP credentials of its
// own, so an agent never holds a Firebase ID token and a leaked MCP token
// cannot be replayed against Firebase.

// ── discovery documents ───────────────────────────────────────────────────

function protectedResourceMetadata() {
  return {
    resource: RESOURCE_URL,
    authorization_servers: [PUBLIC_ORIGIN],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "PH Agent Console",
    resource_documentation: "https://github.com/offline2online/rob_ph_demos/blob/main/backlog-tracker/MCP.md",
  };
}

function authorizationServerMetadata() {
  return {
    issuer: PUBLIC_ORIGIN,
    authorization_endpoint: `${PUBLIC_ORIGIN}/mcp/authorize`,
    token_endpoint: `${PUBLIC_ORIGIN}/mcp/token`,
    registration_endpoint: `${PUBLIC_ORIGIN}/mcp/register`,
    revocation_endpoint: `${PUBLIC_ORIGIN}/mcp/revoke`,
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    // PKCE is mandatory, S256 only — OAuth 2.1 drops "plain" and so do we.
    code_challenge_methods_supported: ["S256"],
    service_documentation: "https://github.com/offline2online/rob_ph_demos/blob/main/backlog-tracker/MCP.md",
  };
}

// ── dynamic client registration (RFC 7591) ────────────────────────────────
//
// Open registration, deliberately: a client_id here is not a permission,
// it only names the piece of software asking. Nothing is readable until a
// real person completes a sign-in at /authorize, so the worst an unwanted
// registration achieves is a row in mcpClients.

function redirectUriAllowed(uri) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.protocol === "https:") return true;
  // Loopback for desktop/CLI clients that spin up a local listener.
  if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]", "::1"].includes(u.hostname)) return true;
  // Private-use URI schemes (claude://, cursor://, vscode://…) are how
  // native apps get the callback back; anything that could execute in a
  // page is not.
  const banned = ["javascript:", "data:", "vbscript:", "file:", "blob:"];
  if (banned.includes(u.protocol)) return false;
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol);
}

async function handleRegister(req, res) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  if (rateLimited(req, "register", 30)) return tooMany(res);
  const body = req.body || {};
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length) return oauthError(res, 400, "invalid_redirect_uri", "redirect_uris is required");
  if (uris.length > 10) return oauthError(res, 400, "invalid_redirect_uri", "too many redirect_uris");
  for (const uri of uris) {
    if (typeof uri !== "string" || uri.length > 2000 || !redirectUriAllowed(uri)) {
      return oauthError(res, 400, "invalid_redirect_uri", `unsupported redirect_uri: ${String(uri).slice(0, 120)}`);
    }
  }
  const clientId = newSecret("mcpc");
  const record = {
    clientId,
    clientName: String(body.client_name || "Unnamed MCP client").slice(0, 200),
    redirectUris: uris,
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    tokenEndpointAuthMethod: "none",
    scope: SCOPES.join(" "),
    softwareId: body.software_id ? String(body.software_id).slice(0, 200) : null,
    softwareVersion: body.software_version ? String(body.software_version).slice(0, 80) : null,
    createdAt: FieldValue.serverTimestamp(),
  };
  await db().collection("mcpClients").doc(clientId).set(record);
  res.status(201).json({
    client_id: clientId,
    client_id_issued_at: nowSeconds(),
    redirect_uris: uris,
    client_name: record.clientName,
    grant_types: record.grantTypes,
    response_types: record.responseTypes,
    token_endpoint_auth_method: "none",
    scope: record.scope,
  });
}

// ── /authorize ────────────────────────────────────────────────────────────

function parseAuthorizeParams(req) {
  const q = req.query || {};
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  return {
    response_type: String(one(q.response_type) || ""),
    client_id: String(one(q.client_id) || ""),
    redirect_uri: String(one(q.redirect_uri) || ""),
    state: one(q.state) == null ? "" : String(one(q.state)),
    scope: String(one(q.scope) || SCOPES.join(" ")),
    code_challenge: String(one(q.code_challenge) || ""),
    code_challenge_method: String(one(q.code_challenge_method) || ""),
    resource: one(q.resource) == null ? "" : String(one(q.resource)),
  };
}

function redirectWithError(res, redirectUri, state, error, description) {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  if (description) url.searchParams.set("error_description", description);
  if (state) url.searchParams.set("state", state);
  res.redirect(302, url.toString());
}

function errorPage(res, status, title, detail) {
  res.status(status).set("Content-Type", "text/html; charset=utf-8").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHTML(title)} — PH Agent Console</title>
<link rel="icon" type="image/svg+xml" href="/img/ph-mark.svg">${CONNECT_PAGE_CSS}</head>
<body><main class="card"><h1>${escapeHTML(title)}</h1><p class="muted">${escapeHTML(detail)}</p>
<p class="muted small">If you were connecting an AI agent, start the connection again from the agent. If it keeps failing, send this message to whoever administers the PH Agent Console.</p>
</main></body></html>`);
}

// One stylesheet shared by the consent page and the error page. Inline
// rather than linked: this page has to render correctly before any of the
// console's own assets are known-good, and it is the first thing a new team
// member ever sees of this system.
const CONNECT_PAGE_CSS = `<style>
  :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --ink:#15181d; --muted:#5b6472; --line:#e3e6eb; --accent:#2f6df6; --danger:#c0392b; }
  @media (prefers-color-scheme: dark) { :root { --bg:#12141a; --card:#1b1e26; --ink:#eef1f6; --muted:#9aa4b4; --line:#2b3039; --accent:#5b8bff; --danger:#ff7a6b; } }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px;
         background:var(--bg); color:var(--ink); font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; }
  .card { width:100%; max-width:440px; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:28px; box-shadow:0 12px 32px rgba(0,0,0,.08); }
  h1 { margin:0 0 6px; font-size:20px; }
  h2 { margin:18px 0 8px; font-size:14px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); }
  p { margin:0 0 12px; }
  .muted { color:var(--muted); }
  .small { font-size:13px; }
  .client { border:1px solid var(--line); border-radius:10px; padding:12px 14px; margin:16px 0; background:rgba(127,127,127,.06); }
  .client strong { display:block; font-size:16px; }
  ul.perms { margin:10px 0 0; padding-left:18px; }
  ul.perms li { margin:3px 0; color:var(--muted); font-size:13.5px; }
  button, .btn { width:100%; padding:11px 14px; border-radius:9px; border:1px solid var(--line); background:var(--card); color:var(--ink);
                 font-size:15px; font-weight:600; cursor:pointer; margin-top:10px; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
  button[disabled] { opacity:.55; cursor:default; }
  button.link { border:none; background:none; color:var(--accent); font-weight:500; width:auto; padding:6px 0; margin:0; }
  label { display:block; font-size:13px; font-weight:600; margin:12px 0 4px; }
  input { width:100%; padding:10px 12px; border-radius:9px; border:1px solid var(--line); background:var(--bg); color:var(--ink); font-size:15px; }
  .status { margin-top:14px; font-size:13.5px; color:var(--muted); min-height:20px; }
  .status[data-kind="error"] { color:var(--danger); }
  .divider { display:flex; align-items:center; gap:10px; margin:18px 0 4px; color:var(--muted); font-size:12px; }
  .divider::before, .divider::after { content:""; flex:1; height:1px; background:var(--line); }
  [hidden] { display:none !important; }
</style>`;

function authorizePageHTML(params, client) {
  const req = {
    clientId: params.client_id,
    redirectUri: params.redirect_uri,
    state: params.state,
    scope: params.scope,
    codeChallenge: params.code_challenge,
    codeChallengeMethod: params.code_challenge_method,
    resource: params.resource,
  };
  const cfg = { apiKey: WEB_API_KEY, authDomain: AUTH_DOMAIN, projectId: PROJECT_ID };
  const canWrite = String(params.scope || "").includes("board.write");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to PH Agent Console</title>
<link rel="icon" type="image/svg+xml" href="/img/ph-mark.svg">
<link rel="icon" type="image/png" sizes="64x64" href="/img/ph-mark-64.png">${CONNECT_PAGE_CSS}</head>
<body>
<main class="card">
  <h1>Connect your agent</h1>
  <p class="muted small">Sign in with the same Personalisation Hub account you use for the PH Agent Console. Your agent never sees your password.</p>

  <div class="client">
    <strong>${escapeHTML(client.clientName || "An MCP client")}</strong> <span class="muted">(${escapeHTML(redirectHostLabel(params.redirect_uri))})</span>
    <span class="muted small">wants to use the PH Agent Console as a tool</span>
    <ul class="perms">
      <li>Read your projects, backlog tickets and help-centre articles</li>
      ${canWrite ? "<li>Create tickets, edit their details and add comments — as you</li>" : ""}
      <li>Cannot deploy, merge, or trigger campaigns</li>
    </ul>
  </div>

  <div id="signed-out" hidden>
    <button class="primary" id="google-btn" type="button">Sign in with Google</button>
    <div class="divider">or use your email and password</div>
    <label for="email">Email</label>
    <input id="email" type="email" autocomplete="username" placeholder="you@personalisationhub.com">
    <label for="password">Password</label>
    <input id="password" type="password" autocomplete="current-password">
    <button id="password-btn" type="button">Sign in</button>
    <button class="link" id="reset-btn" type="button">Forgot your password?</button>
  </div>

  <div id="signed-in" hidden>
    <p class="small">Signed in as <strong id="who"></strong></p>
    <button class="primary" id="connect-btn" type="button">Connect</button>
    <button class="link" id="switch-btn" type="button">Use a different account</button>
  </div>

  <p class="status" id="status">Checking your sign-in…</p>
</main>
<script type="module">
const REQ = ${jsonForScript(req)};
const CFG = ${jsonForScript(cfg)};
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  signInWithEmailAndPassword, sendPasswordResetEmail, onAuthStateChanged, signOut, setPersistence, browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";

const auth = getAuth(initializeApp(CFG));
setPersistence(auth, browserLocalPersistence).catch(() => {});

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
function setStatus(text, kind) { statusEl.textContent = text || ""; statusEl.dataset.kind = kind || ""; }
function show(which) {
  $("signed-out").hidden = which !== "out";
  $("signed-in").hidden = which !== "in";
}

$("google-btn").addEventListener("click", async () => {
  setStatus("Opening Google sign-in…");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    const code = (err && err.code) || "";
    if (code === "auth/popup-blocked") { await signInWithRedirect(auth, provider); return; }
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") { setStatus(""); return; }
    setStatus("Google sign-in failed: " + (code || err), "error");
  }
});

$("password-btn").addEventListener("click", async () => {
  const email = $("email").value.trim();
  const password = $("password").value;
  if (!email || !password) { setStatus("Enter your email and password.", "error"); return; }
  setStatus("Signing in…");
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    const code = (err && err.code) || "";
    const friendly = {
      "auth/invalid-credential": "That email and password don't match an account.",
      "auth/wrong-password": "That email and password don't match an account.",
      "auth/user-not-found": "No account with that email — ask an admin to add you to the console.",
      "auth/too-many-requests": "Too many attempts. Wait a minute and try again.",
      "auth/operation-not-allowed": "Password sign-in isn't enabled for this project yet — use Google, or ask an admin.",
    }[code];
    setStatus(friendly || ("Sign-in failed: " + (code || err)), "error");
  }
});

$("reset-btn").addEventListener("click", async () => {
  const email = $("email").value.trim();
  if (!email) { setStatus("Type your email above first, then tap this again.", "error"); return; }
  try {
    await sendPasswordResetEmail(auth, email);
    setStatus("Password reset email sent — check your inbox, then come back and sign in.");
  } catch (err) {
    setStatus("Couldn't send a reset email: " + ((err && err.code) || err), "error");
  }
});

$("switch-btn").addEventListener("click", async () => { await signOut(auth); setStatus(""); });

$("connect-btn").addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user) return;
  $("connect-btn").disabled = true;
  setStatus("Connecting…");
  try {
    const idToken = await user.getIdToken(true);
    const resp = await fetch("/mcp/authorize/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ idToken }, REQ)),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setStatus(data.error_description || data.error || ("Connection refused (" + resp.status + ")"), "error");
      $("connect-btn").disabled = false;
      return;
    }
    setStatus("Connected — returning to your agent…");
    window.location.replace(data.redirect);
  } catch (err) {
    setStatus("Connection failed: " + err, "error");
    $("connect-btn").disabled = false;
  }
});

getRedirectResult(auth).catch(() => {});
onAuthStateChanged(auth, (user) => {
  if (!user) { show("out"); setStatus(""); return; }
  $("who").textContent = user.email || user.uid;
  show("in");
  setStatus("");
});
</script>
</body></html>`;
}

async function handleAuthorize(req, res) {
  if (req.method !== "GET") return errorPage(res, 405, "Method not allowed", "The authorization endpoint is opened in a browser.");
  const p = parseAuthorizeParams(req);
  if (!p.client_id) return errorPage(res, 400, "Missing client", "The agent didn't say which client it is (no client_id).");
  const clientSnap = await db().collection("mcpClients").doc(p.client_id).get();
  if (!clientSnap.exists) return errorPage(res, 400, "Unknown client", "This agent isn't registered with the PH Agent Console. Remove and re-add the connector so it registers again.");
  const client = clientSnap.data();
  // Until redirect_uri is known-good, errors have to be shown here rather
  // than sent onward — redirecting to an unvalidated URI is how open
  // redirectors get built.
  if (!p.redirect_uri || !(client.redirectUris || []).includes(p.redirect_uri)) {
    return errorPage(res, 400, "Redirect not allowed", "The address the agent asked to be sent back to isn't one it registered.");
  }
  if (p.response_type !== "code") return redirectWithError(res, p.redirect_uri, p.state, "unsupported_response_type", "only response_type=code is supported");
  if (!p.code_challenge || p.code_challenge_method !== "S256") {
    return redirectWithError(res, p.redirect_uri, p.state, "invalid_request", "PKCE with code_challenge_method=S256 is required");
  }
  if (p.resource && p.resource.replace(/\/$/, "") !== RESOURCE_URL) {
    return redirectWithError(res, p.redirect_uri, p.state, "invalid_target", `this server only issues tokens for ${RESOURCE_URL}`);
  }
  res.status(200)
    .set("Content-Type", "text/html; charset=utf-8")
    .set("Cache-Control", "no-store")
    // The consent page shows "Signed in as … Connect" to anyone with a
    // console session; framed by an attacker's page, that button could be
    // overlaid and clicked into a client they registered.
    .set("X-Frame-Options", "DENY")
    .set("Content-Security-Policy", "frame-ancestors 'none'")
    .send(authorizePageHTML(p, client));
}

// The consent page posts the signed-in user's Firebase ID token here. This
// is the only place a Firebase credential is accepted, and it is exchanged
// immediately for an authorization code — the agent never receives it.
async function handleAuthorizeComplete(req, res) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  const b = req.body || {};
  if (!b.idToken) return oauthError(res, 400, "invalid_request", "missing idToken");
  if (!b.clientId || !b.redirectUri || !b.codeChallenge || b.codeChallengeMethod !== "S256") {
    return oauthError(res, 400, "invalid_request", "missing or unsupported authorization parameters");
  }
  const clientSnap = await db().collection("mcpClients").doc(String(b.clientId)).get();
  if (!clientSnap.exists) return oauthError(res, 400, "invalid_client", "unknown client");
  if (!(clientSnap.data().redirectUris || []).includes(String(b.redirectUri))) {
    return oauthError(res, 400, "invalid_request", "redirect_uri is not registered for this client");
  }

  let decoded;
  try {
    decoded = await adminAuth().verifyIdToken(String(b.idToken), true);
  } catch (err) {
    return oauthError(res, 401, "access_denied", "Your sign-in could not be verified. Sign in again.");
  }
  const email = String(decoded.email || "").toLowerCase();
  if (!email) return oauthError(res, 401, "access_denied", "That account has no email address.");
  // Google accounts are always verified; a password account an admin
  // provisioned may not be, and we still let it in — the admin adding the
  // address IS the verification here, and requiring an inbox round-trip
  // would strand exactly the people this feature is for.
  const user = await resolveConsoleUser(email, decoded);
  if (!user) {
    return oauthError(res, 403, "access_denied", `${email} isn't on the PH Agent Console user list. Ask an admin to add you, then try again.`);
  }
  if (!user.mcpEnabled) {
    return oauthError(res, 403, "access_denied", `Agent access is turned off for ${email}. An admin can re-enable it in the console's Settings.`);
  }

  // Never grant board.write to a viewer, whatever the client asked for.
  const requested = String(b.scope || SCOPES.join(" ")).split(/\s+/).filter((s) => SCOPES.includes(s));
  let granted = requested.length ? requested : SCOPES.slice();
  if (!atLeast(user.role, "editor")) granted = granted.filter((s) => s !== "board.write");
  if (!granted.includes("board.read")) granted.unshift("board.read");

  const code = newSecret("mcpa");
  await db().collection("mcpAuthCodes").doc(hashToken(code)).set({
    clientId: String(b.clientId),
    redirectUri: String(b.redirectUri),
    codeChallenge: String(b.codeChallenge),
    scope: granted.join(" "),
    resource: RESOURCE_URL,
    email: user.email,
    uid: decoded.uid,
    role: user.role,
    used: false,
    expiresAt: nowSeconds() + AUTH_CODE_TTL_S,
    createdAt: FieldValue.serverTimestamp(),
  });

  // Best-effort: make sure the Storage-side claim exists for someone whose
  // first ever sign-in is this page rather than the console.
  ensureClaimsFor(email, user.role).catch(() => {});

  const url = new URL(String(b.redirectUri));
  url.searchParams.set("code", code);
  if (b.state) url.searchParams.set("state", String(b.state));
  logger.info("mcp authorization granted", { email: user.email, clientId: b.clientId, scope: granted.join(" ") });
  res.status(200).json({ redirect: url.toString() });
}

async function ensureClaimsFor(email, role) {
  const user = await adminAuth().getUserByEmail(email);
  const claims = Object.assign({}, user.customClaims || {});
  if (claims.consoleRole === role && claims.consoleEditor === atLeast(role, "editor")) return false;
  claims.consoleRole = role;
  claims.consoleEditor = atLeast(role, "editor");
  await adminAuth().setCustomUserClaims(user.uid, claims);
  return true;
}

// ── /token ────────────────────────────────────────────────────────────────

async function issueTokens(grant) {
  const accessToken = newSecret("mcpt");
  const refreshToken = newSecret("mcpr");
  const now = nowSeconds();
  const common = {
    clientId: grant.clientId,
    email: grant.email,
    uid: grant.uid || null,
    role: grant.role,
    scope: grant.scope,
    resource: grant.resource || RESOURCE_URL,
    // Every token descended from one authorization shares a family id, so
    // a replayed (already rotated) refresh token can take the whole family
    // with it — OAuth 2.1 §4.3.1 — instead of just failing quietly.
    familyId: grant.familyId || newSecret("mcpf"),
    revoked: false,
    createdAt: FieldValue.serverTimestamp(),
  };
  const batch = db().batch();
  batch.set(db().collection("mcpTokens").doc(hashToken(accessToken)),
    Object.assign({ type: "access", expiresAt: now + ACCESS_TOKEN_TTL_S }, common));
  batch.set(db().collection("mcpTokens").doc(hashToken(refreshToken)),
    Object.assign({ type: "refresh", expiresAt: now + REFRESH_TOKEN_TTL_S }, common));
  await batch.commit();
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refreshToken,
    scope: grant.scope,
  };
}

async function handleToken(req, res) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  const b = req.body || {};
  const grantType = String(b.grant_type || "");

  if (grantType === "authorization_code") {
    const code = String(b.code || "");
    const verifier = String(b.code_verifier || "");
    const clientId = String(b.client_id || "");
    if (!code || !verifier || !clientId) return oauthError(res, 400, "invalid_request", "code, code_verifier and client_id are required");

    const ref = db().collection("mcpAuthCodes").doc(hashToken(code));
    let grant;
    try {
      // One redemption per code, enforced in a transaction — a replayed
      // code must fail even if two exchanges race.
      grant = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error("invalid_grant:unknown code");
        const d = snap.data();
        if (d.used) throw new Error("invalid_grant:code already used");
        if (d.expiresAt < nowSeconds()) throw new Error("invalid_grant:code expired");
        if (d.clientId !== clientId) throw new Error("invalid_grant:code was issued to a different client");
        if (b.redirect_uri && String(b.redirect_uri) !== d.redirectUri) throw new Error("invalid_grant:redirect_uri mismatch");
            if (verifier.length < 43 || verifier.length > 128) throw new Error("invalid_grant:code_verifier must be 43–128 characters (RFC 7636)");
        if (!constantTimeEqual(sha256b64url(verifier), d.codeChallenge)) throw new Error("invalid_grant:PKCE verification failed");
        tx.update(ref, { used: true, usedAt: FieldValue.serverTimestamp() });
        return d;
      });
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      const [kind, detail] = msg.startsWith("invalid_grant:") ? ["invalid_grant", msg.slice(14)] : ["server_error", "could not redeem the code"];
      return oauthError(res, kind === "invalid_grant" ? 400 : 500, kind, detail);
    }

    // Membership is re-checked at exchange time, not just at sign-in: a
    // person removed between the two never gets a token.
    const user = await resolveConsoleUser(grant.email);
    if (!user || !user.mcpEnabled) return oauthError(res, 400, "invalid_grant", "that account no longer has agent access");
    res.set("Cache-Control", "no-store");
    return res.status(200).json(await issueTokens({
      clientId: grant.clientId, email: user.email, uid: grant.uid, role: user.role,
      scope: grant.scope, resource: grant.resource,
    }));
  }

  if (grantType === "refresh_token") {
    const token = String(b.refresh_token || "");
    if (!token) return oauthError(res, 400, "invalid_request", "refresh_token is required");
    const ref = db().collection("mcpTokens").doc(hashToken(token));
    let d;
    try {
      // Rotation is a single transaction: two concurrent refreshes with the
      // same token cannot both pass the revoked check, so one token yields
      // exactly one successor.
      d = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error("invalid_grant:unknown refresh token");
        const cur = snap.data();
        if (cur.type !== "refresh") throw new Error("invalid_grant:not a refresh token");
        if (cur.revoked) throw new Error(cur.revokedReason === "rotated" ? "reuse:" : "invalid_grant:refresh token was revoked");
        if (cur.expiresAt < nowSeconds()) throw new Error("invalid_grant:refresh token expired");
        if (b.client_id && String(b.client_id) !== cur.clientId) throw new Error("invalid_grant:refresh token belongs to a different client");
        tx.update(ref, { revoked: true, revokedAt: FieldValue.serverTimestamp(), revokedReason: "rotated" });
        return cur;
      });
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (msg.startsWith("reuse:")) {
        // An already-rotated token came back: either the legitimate client
        // lost the response, or someone else holds a copy. Both are answered
        // the same way — the whole family is revoked and everyone re-signs.
        try {
          const cur = (await ref.get()).data() || {};
          if (cur.familyId) await revokeTokenFamily(cur.familyId, "refresh token reuse");
          logger.warn("refresh token reuse detected — family revoked", { email: cur.email, clientId: cur.clientId });
        } catch (e) { logger.error("family revoke failed", { error: String(e) }); }
        return oauthError(res, 400, "invalid_grant", "refresh token was already used and is now revoked, with every token issued from it — sign in again");
      }
      if (msg.startsWith("invalid_grant:")) return oauthError(res, 400, "invalid_grant", msg.slice(14));
      logger.error("refresh failed", { error: msg });
      return oauthError(res, 500, "server_error", "could not rotate the token");
    }
    const user = await resolveConsoleUser(d.email);
    if (!user || !user.mcpEnabled) return oauthError(res, 400, "invalid_grant", "that account no longer has agent access");
    let scope = d.scope || SCOPES.join(" ");
    if (!atLeast(user.role, "editor")) scope = scope.split(/\s+/).filter((s) => s !== "board.write").join(" ");
    res.set("Cache-Control", "no-store");
    return res.status(200).json(await issueTokens({
      clientId: d.clientId, email: user.email, uid: d.uid, role: user.role, scope, resource: d.resource, familyId: d.familyId,
    }));
  }

  return oauthError(res, 400, "unsupported_grant_type", `unsupported grant_type: ${grantType || "(none)"}`);
}

async function revokeTokenFamily(familyId, reason) {
  const snap = await db().collection("mcpTokens").where("familyId", "==", familyId).limit(500).get();
  let batch = db().batch();
  let pending = 0;
  for (const doc of snap.docs) {
    const d = doc.data() || {};
    if (d.revoked && d.revokedReason !== "rotated") continue;
    batch.update(doc.ref, { revoked: true, revokedAt: FieldValue.serverTimestamp(), revokedReason: reason });
    if (++pending >= 400) { await batch.commit(); batch = db().batch(); pending = 0; }
  }
  if (pending) await batch.commit();
}

// ── /revoke (RFC 7009) ────────────────────────────────────────────────────
async function handleRevoke(req, res) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  const token = String((req.body || {}).token || "");
  if (token) {
    const ref = db().collection("mcpTokens").doc(hashToken(token));
    const snap = await ref.get();
    if (snap.exists) await ref.update({ revoked: true, revokedAt: FieldValue.serverTimestamp(), revokedReason: "client" });
  }
  // RFC 7009: an unknown token is still a successful revocation.
  res.status(200).json({});
}

// ══════════════════════════════════════════════════════════════════════════
// Bearer authentication for the MCP endpoint
// ══════════════════════════════════════════════════════════════════════════

// Admin > Users shows when each member's agent last made an authenticated
// call. update() (not set/merge) so a bootstrap admin with no row is never
// given one by being active; throttled per instance to one write / 5 min.
const lastMcpTouch = new Map();
function touchLastMcpAccess(email) {
  const now = Date.now();
  if (now - (lastMcpTouch.get(email) || 0) < 5 * 60 * 1000) return;
  lastMcpTouch.set(email, now);
  db().collection("consoleUsers").doc(email).update({ lastMcpAt: FieldValue.serverTimestamp() }).catch(() => {});
}

async function authenticateBearer(req) {
  const header = String(req.get("authorization") || "").trim();
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  if (!m) return { ok: false, code: "missing_token", detail: "no bearer token" };
  const snap = await db().collection("mcpTokens").doc(hashToken(m[1])).get();
  if (!snap.exists) return { ok: false, code: "invalid_token", detail: "unknown token" };
  const d = snap.data();
  if (d.type !== "access") return { ok: false, code: "invalid_token", detail: "not an access token" };
  if (d.revoked) return { ok: false, code: "invalid_token", detail: "token revoked" };
  if (d.expiresAt < nowSeconds()) return { ok: false, code: "invalid_token", detail: "token expired" };
  // Access is re-derived from the live membership record on every call, so
  // removing someone (or switching off their agent access) takes effect at
  // once instead of whenever their token happens to expire.
  const user = await resolveConsoleUser(d.email);
  if (!user) return { ok: false, code: "invalid_token", detail: "account is no longer on the console user list" };
  if (!user.mcpEnabled) return { ok: false, code: "invalid_token", detail: "agent access is turned off for this account" };
  let scopes = String(d.scope || "").split(/\s+/).filter(Boolean);
  if (!atLeast(user.role, "editor")) scopes = scopes.filter((s) => s !== "board.write");
  // Touch lastUsedAt at most every five minutes — enough for "when did this
  // token last do anything", without a write on every single tool call.
  const last = d.lastUsedAt && typeof d.lastUsedAt.toMillis === "function" ? d.lastUsedAt.toMillis() : 0;
  if (Date.now() - last > 5 * 60 * 1000) {
    snap.ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {});
  }
  touchLastMcpAccess(user.email);
  return { ok: true, session: { email: user.email, displayName: user.displayName, role: user.role, scopes, clientId: d.clientId, agentConsole: user.agentConsole } };
}

function unauthorized(res, detail) {
  res.status(401)
    .set("WWW-Authenticate", `Bearer resource_metadata="${PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp", error="invalid_token", error_description="${String(detail || "").replace(/"/g, "'")}"`)
    .json({ error: "invalid_token", error_description: detail });
}

// ══════════════════════════════════════════════════════════════════════════
// The board, as tools
// ══════════════════════════════════════════════════════════════════════════

const { applyIntake, isIntakeFlag, INTAKE_SETTER, DESC_MAX } = require("./intake");
const { isModelHold } = require("./build-preflight");
const { MODEL_REQUIREMENTS, normaliseModelRequirement } = require("./model-requirement");
const skillBindings = require("./skill-bindings");
// Guided agent console set-up over MCP (Iy12WbNxNIyVT1wsXfrg).
const agentConsole = require("./agent-console");
// "auto" (Flow 8/9): take the classifier's suggestion (model-suggest.js),
// recomputed on every description save; standard/advanced/fable are a choice
// that is never overridden (fable: Claude Fable 5.2, for video and animation).
const MODEL_CHOICES = [...MODEL_REQUIREMENTS, "auto"];
function modelChoiceFields(choice) {
  if (choice === "auto") return { modelAuto: true };
  return { model: normaliseModelRequirement(choice), modelAuto: false };
}
const testRounds = require("./test-rounds");
const rework = require("./rework-log");
const { createCapabilityRegister } = require("./capability-register");
const flowMetrics = require("./flow-metrics");
const stepResults = require("./step-results");
// Hidden-from-website rule shared with the export, the live feed and the
// Support Inbox (3HabqHlC4WwL137CYTv1).
const faqFeed = require("./faq-feed");
const docLibrary = require("./documentation-library");
const ticketContext = require("./ticket-context");
// The same comment from the same person's agent within this time is a retry (add_item_comment).
const COMMENT_REPEAT_MS = 10 * 60 * 1000;

const CATEGORIES = [
  "Pricing & Offers", "Product Assets", "HQ Admin", "Retail Admin",
  "PH Website", "Backend / Infrastructure", "Uncategorised",
];
const STATUSES = ["backlog", "ready-for-testing", "ready-to-publish", "published-live", "archived"];
const STATUS_LABELS = {
  "backlog": "Backlog",
  "ready-for-testing": "Ready for Testing",
  "ready-to-publish": "Approved for Deployment",
  "published-live": "Deployed (Live)",
  "archived": "Archived",
};
const TITLE_MAX = 70;
const MAX_READ_DOCS = 1500;
const OFF_ARCHIVE_STATUSES = STATUSES.filter((s) => s !== "archived");

// ── Reading tickets (olewoSDZ4uBYe7rJ5YfR) ───────────────────────────────
// Most tickets are archived, so a limited read of the whole collection returns
// mostly those and drops open ones at random. Read the open and the archived
// tickets apart, through these; never `backlogItems` as a whole with a limit.
// Equality and `in` filters only: they need no composite index.
const inProject = (q, projectId) => (projectId ? q.where("projectId", "==", projectId) : q);
const countOf = async (q) => (await q.count().get()).data().count;
const rowsOf = (snaps) => {
  const rows = new Map();
  for (const snap of snaps) snap.forEach((doc) => rows.set(doc.id, { id: doc.id, d: doc.data() || {} }));
  return [...rows.values()];
};

// Tickets whose status is missing or not one we know: no status filter finds
// them, and they count as open. Two counts say whether there are any; only then
// are the statuses (nothing else) of the scope read to find them.
async function ticketsWithoutStatus(projectId) {
  const all = inProject(db().collection("backlogItems"), projectId);
  const [total, known] = await Promise.all([countOf(all), countOf(all.where("status", "in", STATUSES))]);
  if (total === known) return [];
  const ids = rowsOf([await all.select("status").get()]).filter((r) => !STATUSES.includes(r.d.status)).map((r) => r.id);
  return (await getAllData("backlogItems", ids)).map((d, n) => ({ id: ids[n], d })).filter((r) => r.d);
}

// Every ticket off the archive, whoever asks: the caller filters by who may see
// it. `fields` masks the read; `limit: null` reads them all (masked reads only).
async function readOpenTickets(projectId, { fields = null, limit = MAX_READ_DOCS } = {}) {
  let q = inProject(db().collection("backlogItems"), projectId).where("status", "in", OFF_ARCHIVE_STATUSES);
  if (fields) q = q.select(...fields);
  if (limit) q = q.limit(limit);
  const [snap, strays] = await Promise.all([q.get(), ticketsWithoutStatus(projectId)]);
  const rows = new Map(rowsOf([snap]).concat(strays).map((r) => [r.id, r]));
  return { rows: [...rows.values()], truncated: !!limit && snap.size >= limit };
}

// The queries that together hold every ticket this caller may see: one for who
// sees them all, else one per field that makes a ticket theirs (canSeeTicket).
function visibleTicketQueries(session) {
  const tickets = db().collection("backlogItems");
  if (membership.seesAll(session)) return [tickets];
  const email = membership.normEmail(session && session.email);
  return email ? ["boardOwnerEmail", "ownerEmail", "routedApproverEmail", "routedDeployOwnerEmail"].map((f) => tickets.where(f, "==", email)) : [];
}

// The archived tickets this caller may see, up to the limit for each query.
async function readArchivedTickets(session, projectId) {
  const snaps = await Promise.all(visibleTicketQueries(session).map((q) => inProject(q, projectId).where("status", "==", "archived").limit(MAX_READ_DOCS).get()));
  return { rows: rowsOf(snaps), truncated: snaps.some((snap) => snap.size >= MAX_READ_DOCS) };
}

// How many archived tickets an unsearched list left out, counted without reading
// them whole: a list's own type and category filters apply.
async function countArchived(session, { projectId, type, category }) {
  const matching = (q) => { const x = inProject(q, projectId).where("status", "==", "archived"); return type ? x.where("type", "==", type) : x; };
  const queries = visibleTicketQueries(session).map(matching);
  if (membership.seesAll(session) && category !== "Uncategorised") return countOf(category ? queries[0].where("category", "==", category) : queries[0]);
  // A ticket can be in two of a member's queries, and Uncategorised can be a missing field: two fields, then count.
  const rows = rowsOf(await Promise.all(queries.map((q) => q.select("category").get())));
  return rows.filter((r) => !category || (r.d.category || "Uncategorised") === category).length;
}

// What an answer says, before anything else, when its open tickets are not all there.
const openCutNote = (projectId) => `INCOMPLETE: the board has ${MAX_READ_DOCS} or more open tickets${projectId ? " in this project" : ""} and only ${MAX_READ_DOCS} were read, so some may be missing here.${projectId ? "" : " Pass projectId to narrow the read."}`;

const FLOW_WEEKS_MAX = 12;
// The tickets this caller may see that count in the last `weeks` of flow, as on the
// board's Flow page: those that changed column in that time, archived ones included (every
// send-back, arrival and deploy is one), and those still in the pipeline, which can be
// held, queued or building for days in the same column.
// `open`: readOpenTickets' answer, when the caller has it already.
async function flowTickets(session, { projectId, weeks, open = null }) {
  const [moved, live] = await Promise.all([
    db().collection("backlogItems").where("statusEnteredAt", ">", new Date(Date.now() - weeks * flowMetrics.WEEK_MS)).orderBy("statusEnteredAt", "desc").limit(MAX_READ_DOCS).get(),
    open || readOpenTickets(projectId),
  ]);
  const inPipeline = live.rows.filter((r) => flowMetrics.OPEN_STATUSES.includes(r.d.status || "backlog"));
  const items = new Map();
  for (const { id, d } of [...rowsOf([moved]), ...inPipeline]) {
    if (projectId && d.projectId !== projectId) continue;
    if (membership.canSeeTicket(d, session)) items.set(id, { id, ...d });
  }
  return { items: [...items.values()], truncated: moved.size >= MAX_READ_DOCS, openTruncated: live.truncated };
}

// ── FAQ / Help Center write limits ───────────────────────────────────────
// Mirrors firestore.rules' isValidPendingRevision / the faqArticles create-
// update rule exactly, so a write this server accepts is never one the
// console's own client-side rules would then reject as oversized — see
// REQUIREMENTS.md -> "FAQ revision review".
const FAQ_TITLE_MAX = 200;
const FAQ_SLUG_MAX = 200;
const FAQ_SUMMARY_MAX = 400;
const FAQ_BODY_MAX = 60000;
const FAQ_KEYWORDS_MAX = 30;
const FAQ_REASON_MAX = 2000;
const FAQ_DOC_TYPES = ["faq", "how-to", "reference", "explanation"];

// SEO & agent fields (rri7DngI2ccd7q4uYdk6) — the single source for the
// WordPress Support Centre's SEO and agent output. Limits match the console
// editor and firestore.rules.
const FAQ_SEO_TITLE_MAX = 60;
const FAQ_META_DESCRIPTION_MAX = 155;
const FAQ_DIRECT_ANSWER_MAX = 300;
const FAQ_QUESTION_VARIANTS_MAX = 20;
const FAQ_ARTICLE_TYPES = ["guide", "faq", "reference"];
const FAQ_SEO_FIELDS = ["seoTitle", "metaDescription", "directAnswer", "questionVariants", "articleType"];
const FAQ_SEO_PROPERTIES = {
  seoTitle: { type: "string", description: `SEO title, up to ${FAQ_SEO_TITLE_MAX} characters. Defaults to the title when empty.` },
  metaDescription: { type: "string", description: `Meta description, up to ${FAQ_META_DESCRIPTION_MAX} characters. Defaults to the summary when empty.` },
  directAnswer: { type: "string", description: `One to two plain-text sentences shown at the top of the article. Up to ${FAQ_DIRECT_ANSWER_MAX} characters.` },
  questionVariants: { type: "array", items: { type: "string" }, description: `The ways users actually ask this. Up to ${FAQ_QUESTION_VARIANTS_MAX}.` },
  articleType: { type: "string", enum: FAQ_ARTICLE_TYPES, description: "guide (step by step, HowTo), faq (question and answer, FAQPage) or reference (TechArticle)." },
};
// Validates whichever of the five fields were passed. Returns {error} or
// {fields}; an empty string / empty list is a deliberate clear (null).
function parseFaqSeoArgs(args) {
  const fields = {};
  const str = (k, max) => {
    if (args[k] == null) return null;
    const v = String(args[k]).trim();
    if (v.length > max) return `${k} is limited to ${max} characters; that was ${v.length}.`;
    fields[k] = v || null;
    return null;
  };
  const err = str("seoTitle", FAQ_SEO_TITLE_MAX) || str("metaDescription", FAQ_META_DESCRIPTION_MAX) || str("directAnswer", FAQ_DIRECT_ANSWER_MAX);
  if (err) return { error: err };
  if (args.questionVariants != null) {
    if (!Array.isArray(args.questionVariants)) return { error: "questionVariants must be an array of strings." };
    const q = args.questionVariants.map((x) => String(x).trim()).filter(Boolean);
    if (q.length > FAQ_QUESTION_VARIANTS_MAX) return { error: `questionVariants is limited to ${FAQ_QUESTION_VARIANTS_MAX} entries.` };
    fields.questionVariants = q.length ? q : null;
  }
  if (args.articleType != null) {
    const t = String(args.articleType);
    if (t !== "" && !FAQ_ARTICLE_TYPES.includes(t)) return { error: `articleType must be one of: ${FAQ_ARTICLE_TYPES.join(", ")}.` };
    fields.articleType = t || null;
  }
  return { fields };
}
function faqMissingSeoFields(a) {
  return FAQ_SEO_FIELDS.filter((k) => { const v = a[k]; return v == null || v === "" || (Array.isArray(v) && !v.length); });
}

// ── Skills library write limits ──────────────────────────────────────────
// An organisation-wide, unscoped-to-any-project library of shareable
// skills (e.g. this repo's own ph-designer skill) — see firestore.rules'
// `match /skills/{skillId}` for the mirrored top-level checks. Firestore
// rules can't practically iterate a variable-length `files` list to
// re-check every element's own size, so the per-file cap below is the real
// enforcement; rules only check the list's own shape/length. 100,000
// characters comfortably covers a real skill's largest reference file
// (ph-designer's are all under 20 KB) with headroom for a much bigger one.
const SKILL_NAME_MAX = 120;
const SKILL_SLUG_MAX = 60;
const SKILL_SUMMARY_MAX = 400;
const SKILL_VERSION_MAX = 40;
const SKILL_FILES_MAX = 20;
const SKILL_FILE_PATH_MAX = 200;
const SKILL_FILE_MAX = 100000;

// Informational "owning team" tag (tGsm6lsBRsGtyoMZS3rn) — which functional
// team maintains/optimises a skill, so someone deciding whether to touch it
// knows who to loop in. Soft ownership only: this list is not a permission
// gate anywhere (any editor may still create/update/delete any skill,
// mirrored in firestore.rules' own check below) — it's purely a label shown
// on the Skills page card and returned by list_skills/get_skill. Mirrored in
// firestore.rules' `match /skills/{skillId}` and the console's Add/Edit
// skill modal (public/js/app.js); keep all three in step if this list
// changes. Optional/nullable — a skill created before this existed, or one
// nobody has claimed yet, simply has no owningTeam set.
const SKILL_OWNING_TEAMS = ["Product/Design", "Engineering", "Cybersecurity"];

// Skill feedback loop (Gcc30u2bQEJwEdUTN6X8) — a running, append-only list
// of real misses on `skills/{id}.misses`, so an owning team improves a
// skill against what actually went wrong rather than guessing. Two
// sources feed it: a phase-bound skill review that finds something the
// skill should have prevented (ROUTINE_INSTRUCTIONS.md's DEPLOY-phase
// review, via a direct Firestore write using the board-automation
// credential — see that file's own "Report skill misses" step) and any
// team member's agent, over this MCP tool, tagging a build failure or a
// finding against the skill that governed it. Same
// FieldValue.arrayUnion() shape `notes` already uses on backlogItems, so
// concurrent reports never clobber each other — and the same reason `at`
// is a plain ISO string, not serverTimestamp(): Firestore rejects that
// sentinel inside an array element.
const SKILL_MISS_TEXT_MAX = 1000;
const SKILL_MISS_SOURCES = ["build", "review"];
const SKILL_MISS_PHASES = ["build", "deploy"];

// Periodic skill-review nudge (eKslgrwgRJtoxyx0oNSV) — lighter-weight
// companion to the skill feedback loop above: rather than waiting for a
// build/review to surface a specific miss, nudge each owning team to
// deliberately revisit their skill after enough has shipped since the last
// time anyone did, on whichever of two signals comes first — a day-based
// cadence, or a rough "how much has shipped since then" count. No new
// Cloud Function or scheduled job: this is computed on read (list_skills/
// get_skill, and the Skills page), the same "pull, not push" shape misses
// already have — reading the audit trail (docRevisions/misses/notes)
// itself, not polling anything new.
//
// "Deploys since review" is approximated by counting backlogItems that
// reached published-live after the review baseline — this repo has no
// single global "train count" to read (each project runs its own
// independent deployment train), and a shipped ticket is the concrete,
// countable unit every train actually produces. It is deliberately not
// scoped to whether THIS skill was bound to the phase that shipped each
// one — `settings/phaseSkillBindings` changes over time and a given ticket
// doesn't record which bindings were active when it shipped, so an exact
// count isn't available. Treat this as a nudge to go look, not a precise
// metric — same spirit as build-batches.js's own estimateEffort/
// estimatePriority.
const SKILL_REVIEW_DEFAULT_CADENCE_DAYS = 60;
const SKILL_REVIEW_DEFAULT_DEPLOY_THRESHOLD = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

// The skill's lastReviewedAt, or createdAt if never reviewed, or null if
// neither exists (a very old skill from before either field — treated as
// "no baseline to measure from", so no nudge rather than a false "overdue
// since the epoch").
function resolveReviewBaseline(skillData) {
  const baseline = skillData.lastReviewedAt || skillData.createdAt || null;
  return baseline && typeof baseline.toDate === "function" ? baseline.toDate() : (baseline instanceof Date ? baseline : null);
}

function skillReviewStatus(skillData, mergeDates) {
  const baselineDate = resolveReviewBaseline(skillData);
  if (!baselineDate) return { reviewDue: false, daysSinceReview: null, deploysSinceReview: null, lastReviewedAt: tsToISO(skillData.lastReviewedAt) };
  const daysSinceReview = Math.floor((Date.now() - baselineDate.getTime()) / DAY_MS);
  const cadenceDays = Number.isFinite(skillData.reviewCadenceDays) ? skillData.reviewCadenceDays : SKILL_REVIEW_DEFAULT_CADENCE_DAYS;
  const deployThreshold = Number.isFinite(skillData.reviewDeployThreshold) ? skillData.reviewDeployThreshold : SKILL_REVIEW_DEFAULT_DEPLOY_THRESHOLD;
  const deploysSinceReview = countSince(mergeDates, baselineDate);
  const reviewDue = daysSinceReview >= cadenceDays || (deploysSinceReview != null && deploysSinceReview >= deployThreshold);
  return { reviewDue, daysSinceReview, deploysSinceReview, lastReviewedAt: tsToISO(skillData.lastReviewedAt) };
}

// Fetched ONCE per list_skills/get_skill call and reused for every skill
// being scored, rather than each skill running its own query — this is
// read every time skills are listed, so an N-skill list must stay one
// query, not N.
async function loadPublishedMergeDates() {
  const snap = await db().collection("backlogItems").where("status", "==", "published-live").select("mergedAt").get(); // one field each, so no limit
  const dates = [];
  snap.forEach((doc) => {
    const mergedAt = doc.data().mergedAt;
    const d = mergedAt && typeof mergedAt.toDate === "function" ? mergedAt.toDate() : (mergedAt instanceof Date ? mergedAt : null);
    if (d) dates.push(d);
  });
  return dates;
}
function countSince(mergeDates, sinceDate) {
  if (!sinceDate) return null;
  return mergeDates.filter((d) => d.getTime() > sinceDate.getTime()).length;
}

async function findSkillByIdOrSlug(skillId, slug) {
  if (skillId) {
    const s = await db().collection("skills").doc(String(skillId)).get();
    if (s.exists) return s;
  }
  if (slug) {
    const q = await db().collection("skills").where("slug", "==", String(slug)).limit(1).get();
    if (!q.empty) return q.docs[0];
  }
  return null;
}

// Shared by upload_skill and update_skill: normalizes and bounds-checks a
// files array, returning either { files } or { error }. Never throws — every
// tool that calls this turns a bad `files` argument into a toolError instead
// of a 500.
function validateSkillFiles(input) {
  if (!Array.isArray(input) || !input.length) {
    return { error: "files must be a non-empty array of {path, content}." };
  }
  if (input.length > SKILL_FILES_MAX) {
    return { error: `files is limited to ${SKILL_FILES_MAX} entries; that was ${input.length}.` };
  }
  const files = [];
  const seenPaths = new Set();
  for (const raw of input) {
    const path = String((raw && raw.path) || "").trim();
    if (!path) return { error: "Every file needs a non-empty path." };
    if (path.length > SKILL_FILE_PATH_MAX) return { error: `A file path is limited to ${SKILL_FILE_PATH_MAX} characters: ${path}` };
    if (seenPaths.has(path)) return { error: `Duplicate file path: ${path}` };
    seenPaths.add(path);
    const content = String((raw && raw.content) == null ? "" : raw.content);
    if (content.length > SKILL_FILE_MAX) return { error: `${path} is limited to ${SKILL_FILE_MAX} characters; that was ${content.length}.` };
    files.push({ path, content });
  }
  return { files };
}

function slugifyFaq(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
// Appends -2, -3, … until a free slug is found, rather than rejecting the
// call outright — an agent filing a draft has no reason to know what slugs
// already exist, and the console's own editor doesn't enforce uniqueness
// either, so this is a courtesy, not a rule the schema requires.
async function uniqueFaqSlug(base) {
  const wanted = base || "article";
  let candidate = wanted;
  for (let n = 2; n < 50; n += 1) {
    const hit = await db().collection("faqArticles").where("slug", "==", candidate).limit(1).get();
    if (hit.empty) return candidate;
    candidate = `${wanted}-${n}`;
  }
  return `${wanted}-${Date.now()}`;
}

// ── Documentation limits ─────────────────────────────────────────────────
// A project's Requirements and README are one Firestore document each
// (projects/{id}/docs/{requirements|readme}), and a document holds 1,048,576
// bytes at most, so this is checked in UTF-8 bytes. A replaced version goes to
// docRevisions, a document of its own. Must equal CORE_DOC_CAP in
// scripts/docs-sync-lib.js and the docs/{docName} size() cap in
// firestore.rules (test/docs-sync.test.js compares all three).
const PROJECT_MD_MAX = 1000000;
const mdBytes = (md) => Buffer.byteLength(md, "utf8");
// A concept keeps readmeMd AND requirementsMd on one document, so its cap
// stays lower. Must equal the caps in firestore.rules' `concepts/{conceptId}`.
const CONCEPT_MD_MAX = 800000;
const concepts_critiques = require("./concept-critiques");

// Critiques live in one top-level collection; the list is small (a handful
// per concept), so read it once and filter in memory.
async function loadCritiques() {
  const snap = await db().collection("conceptCritiques").get();
  const out = [];
  snap.forEach((d) => out.push({ id: d.id, ...(d.data() || {}) }));
  out.sort((a, b) => String(tsToISO(a.createdAt) || "").localeCompare(String(tsToISO(b.createdAt) || "")));
  return out;
}
function critiqueView(c) {
  return {
    id: c.id, conceptId: c.conceptId, role: concepts_critiques.roleOf(c), reviewer: c.reviewer || null,
    verdict: c.verdict, summary: c.summary || "",
    argumentsFor: c.argumentsFor || [], argumentsAgainst: c.argumentsAgainst || [], assumptions: c.assumptions || [],
    recommendations: c.recommendations || [], status: c.status || "open",
    reviewedRevision: c.reviewedRevision || null, createdAt: tsToISO(c.createdAt),
  };
}
// projectDocs and interfaces are capped at what firestore.rules already
// allows the BROWSER to write (20000). Going higher here would let an agent
// author a document a person could then never save an edit to from the Docs
// page, because the rules would reject their write. Keep the two in step.
const DOC_MD_MAX = 20000;
const DOC_NAME_MAX = 120;

// The ONLY fields on a projects/{id} doc that any tool here may write.
//
// Everything absent is absent deliberately. The train fields (deployBranch,
// trainReady, trainStatus, trainPrNumber, trainNote, trainLocked,
// needsHumanMerge) and the notify triggers (notifyRequestedAt,
// deployNotifyRequestedAt) would each start or redirect a real deployment,
// which is the one thing this server must never be able to do — and the
// documentation tools below are the first tools that write to `projects` at
// all, so the guarantee now needs enforcing rather than being a consequence
// of never touching the collection. updateProjectFields is the only path to
// a project write, and it refuses anything not on this list.
//
// `docs` is the pointer map ({requirements: {chars, sha256, sourceCommit,
// updatedAt}, readme: {...}}) for the two big documents, whose text lives in
// projects/{id}/docs/{requirements|readme} (see writeProjectDoc below) and
// not on this document at all.
const PROJECT_WRITABLE_FIELDS = new Set([
  "docs",
  "artifactUrl", "artifactUpdatedAt",
  "description",
  "type",
]);

// Every concept and project is exactly one of these two (ticket
// ufOwuueuj1f5vmeN0xi2). Kept in step with firestore.rules' entityTypeOk and
// public/js/entity-type.js. Unset is allowed only on items that pre-date the
// field; nothing here can write it back to unset.
const ENTITY_TYPES = ["Platform", "Internal operations"];
function typeError(v) {
  return ENTITY_TYPES.includes(v) ? null : `type must be exactly one of: ${ENTITY_TYPES.join(", ")}.`;
}

// ── Project freeze ("Finalised") ─────────────────────────────────────────
// A permanent freeze, distinct from trainLocked (a release closing). Written
// by the board's admin-only button and the finalise_project / unfreeze_project
// tools, never by a train. `finalised` is {version, at, byEmail, artifactUrl,
// artifactUpdatedAt} while frozen and null otherwise; `finalisedLog` is the
// append-only record of every freeze and unfreeze (with the reason for the
// latter). The Staff Kanban has no such state and is unaffected.
function finalisedOut(p) {
  const f = p && p.finalised;
  if (!f || typeof f !== "object") return null;
  const iso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : (v instanceof Date ? v.toISOString() : (typeof v === "string" ? v : null)));
  return {
    version: Number(f.version) || 1,
    at: iso(f.at), byEmail: f.byEmail || null,
    artifactUrl: f.artifactUrl || null, artifactUpdatedAt: iso(f.artifactUpdatedAt),
  };
}
function finalisedRefusal(project, what) {
  if (!project || !project.finalised) return null;
  const f = finalisedOut(project);
  return `${project.name || "This project"} is Finalised (frozen at version ${f.version}${f.byEmail ? " by " + f.byEmail : ""}), so ${what}. An admin can unfreeze it with a reason (unfreeze_project, or the project's ⋮ menu on the board).`;
}

// A project's one-or-two-sentence "what this covers" blurb, surfaced in
// list_projects so an agent can map a loose reference to the right project.
// Kept in step with the 300-char bound in firestore.rules.
const PROJECT_DESCRIPTION_MAX = 300;

// ── Interface endpoints ──────────────────────────────────────────────────
// An interface joins exactly two endpoints, each a project or a Concept
// Incubator concept. `projectIds` (the two ids, array-contains-queryable)
// is kept alongside the typed `endpoints` so older readers keep working;
// a document with no `endpoints` is read as two projects. Re-pointing (a
// promote or a demote) appends to `history` and never rewrites the past.
const ENDPOINT_TYPES = ["project", "concept"];
const ENDPOINT_COLLECTION = { project: "projects", concept: "concepts" };

function endpointsOf(i) {
  const v = i || {};
  if (Array.isArray(v.endpoints) && v.endpoints.length === 2) {
    return v.endpoints.map((e) => ({ type: e && e.type === "concept" ? "concept" : "project", id: String((e && e.id) || "") }));
  }
  return (Array.isArray(v.projectIds) ? v.projectIds : []).map((id) => ({ type: "project", id: String(id) }));
}

// Validates a caller-supplied pair and checks both ends exist. Returns
// {endpoints} or {error}.
async function resolveEndpoints(args) {
  let eps;
  if (Array.isArray(args.endpoints)) {
    eps = args.endpoints.map((e) => ({ type: String((e && e.type) || ""), id: String((e && e.id) || "") }));
  } else if (Array.isArray(args.projectIds)) {
    eps = args.projectIds.map((id) => ({ type: "project", id: String(id) }));
  } else {
    return { error: "Pass endpoints (two {type, id} objects, type project or concept) or projectIds (two project ids)." };
  }
  if (eps.length !== 2) return { error: "An interface is a contract between exactly two endpoints." };
  for (const e of eps) {
    if (!ENDPOINT_TYPES.includes(e.type)) return { error: `Endpoint type must be "project" or "concept"; got "${e.type}".` };
    if (!e.id) return { error: "Every endpoint needs an id." };
  }
  if (eps[0].id === eps[1].id) return { error: "An interface spans two different endpoints." };
  for (const e of eps) {
    const snap = await db().collection(ENDPOINT_COLLECTION[e.type]).doc(e.id).get();
    if (!snap.exists) return { error: `No ${e.type} with id ${e.id}.` };
  }
  return { endpoints: eps };
}

// create_interface's rules, shared with kanban_create_contract_ticket:
// every problem with {name, contentMd, endpoints|projectIds} together, and
// the checked value ({name, md, endpoints}) when there are none.
async function checkInterface(args) {
  const problems = [];
  const name = String(args.name || "").trim();
  const md = String(args.contentMd == null ? "" : args.contentMd);
  if (!name) problems.push("name is required.");
  else if (name.length > DOC_NAME_MAX) problems.push(`name is limited to ${DOC_NAME_MAX} characters.`);
  if (md.length > DOC_MD_MAX) problems.push(`An interface document is limited to ${DOC_MD_MAX} characters; that was ${md.length}.`);
  const r = await resolveEndpoints(args);
  if (r.error) problems.push(r.error);
  return { problems, name, md, endpoints: r.endpoints || [] };
}
// The interfaces/{id} document create_interface writes.
function interfaceDoc(c, session) {
  return {
    name: c.name, endpoints: c.endpoints, projectIds: c.endpoints.map((e) => e.id), contentMd: c.md, history: [],
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    createdByEmail: session.email,
    updatedByEmail: session.email,
    createdVia: "mcp",
  };
}

function describeInterface(id, i) {
  const v = i || {};
  return { id, name: v.name || "", endpoints: endpointsOf(v), projectIds: v.projectIds || [], contentMd: v.contentMd || "", history: (Array.isArray(v.history) ? v.history : []).map((h) => ({ at: tsToISO(h.at), reason: h.reason || "", from: h.from || null, to: h.to || null })), updatedAt: tsToISO(v.updatedAt), updatedByEmail: v.updatedByEmail || null, mirror: interfaceMirror(v) };
}

// null for a board-only interface; for one copied from a repo file, where the
// text comes from, so an agent edits the file and not this record.
function interfaceMirror(v) {
  const sourcePath = typeof v.sourcePath === "string" ? v.sourcePath.trim() : "";
  if (!sourcePath) return null;
  const oe = v.overwroteEdit && typeof v.overwroteEdit === "object" ? v.overwroteEdit : null;
  return {
    sourcePath,
    sourceCommit: v.sourceCommit || null,
    syncedAt: tsToISO(v.syncedAt),
    error: v.syncError || null,
    overwroteEdit: oe ? { byEmail: oe.byEmail || null, at: tsToISO(oe.at), revisionId: oe.revisionId || null } : null,
  };
}

// Moves every interface that touches `from` onto `to`, keeping the other
// end, and records the move in the interface's own history.
async function repointInterfaces(from, to, reason, session) {
  const snap = await db().collection("interfaces").where("projectIds", "array-contains", from.id).get();
  const moved = [];
  for (const d of snap.docs) {
    const v = d.data() || {};
    const eps = endpointsOf(v).map((e) => (e.id === from.id ? { type: to.type, id: to.id } : e));
    await d.ref.update({
      endpoints: eps,
      projectIds: eps.map((e) => e.id),
      history: FieldValue.arrayUnion({ at: new Date(), reason, from: { type: from.type, id: from.id }, to: { type: to.type, id: to.id }, byEmail: session.email }),
      updatedAt: FieldValue.serverTimestamp(),
      updatedByEmail: session.email,
    });
    moved.push(d.id);
  }
  return moved;
}

// ── Artifact snapshots: projects/{id}/artifactVersions/{n} (PH-20) ───────
// Append-only, frozen copies of a project's artifact at sign-off. Written
// here with the admin SDK and nowhere else (firestore.rules lets members read
// and nobody write from a browser), so snapshots deliberately add NOTHING to
// PROJECT_WRITABLE_FIELDS: the project doc is not touched at all.
const PAGES_HOST = "offline2online.github.io";
const PAGES_REPO_PREFIX = "/rob_ph_demos/";
const ARTIFACT_NOTE_MAX = 500;

// A GitHub Pages URL of this repo → the repo path it serves, else null.
function pagesRepoPath(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== "https:" || u.hostname !== PAGES_HOST || !u.pathname.startsWith(PAGES_REPO_PREFIX)) return null;
  let path = decodeURIComponent(u.pathname.slice(PAGES_REPO_PREFIX.length));
  if (!path || path.endsWith("/")) path += "index.html";
  if (path.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) return null;
  return path;
}

async function defaultMainSha() {
  const resp = await fetch("https://api.github.com/repos/offline2online/rob_ph_demos/commits/main", {
    headers: { Accept: "application/vnd.github.sha", "User-Agent": "ph-agent-console" },
  });
  if (!resp.ok) throw new Error(`GitHub answered ${resp.status}`);
  const sha = (await resp.text()).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GitHub did not return a commit sha");
  return sha;
}
let mainShaFetcher = defaultMainSha;

function versionOut(id, d) {
  const at = d.signedOffAt;
  return {
    version: d.version, sourceUrl: d.sourceUrl, pinnedUrl: d.pinnedUrl, commitSha: d.commitSha || null,
    frozen: d.frozen === true, signedOffBy: d.signedOffBy || null,
    signedOffAt: at && typeof at.toDate === "function" ? at.toDate().toISOString() : (at || null),
    note: d.note || null,
  };
}

async function latestArtifactVersionDoc(projectId) {
  const snap = await db().collection("projects").doc(String(projectId)).collection("artifactVersions")
    .orderBy("version", "desc").limit(1).get();
  return snap.empty ? null : snap.docs[0].data();
}

async function updateProjectFields(projectId, fields) {
  for (const key of Object.keys(fields)) {
    if (!PROJECT_WRITABLE_FIELDS.has(key)) {
      throw new Error(`refusing to write projects.${key} — not a documentation field`);
    }
  }
  await db().collection("projects").doc(String(projectId)).set(
    Object.assign({}, fields, { updatedAt: FieldValue.serverTimestamp() }),
    { merge: true },
  );
}

// ── Requirements / README: projects/{id}/docs/{requirements|readme} ──────
// Each is its own Firestore document (its own 1 MiB), so a spec can never
// push the project doc over the limit and a small project write (a
// trainLocked latch, a Routine heartbeat) no longer re-sends the spec to
// every open tab. The project doc keeps a pointer only.
const PROJECT_DOC_KINDS = {
  requirements: { legacyField: "requirementsMd", revisionTarget: "project.requirementsMd" },
  readme: { legacyField: "readmeMd", revisionTarget: "project.readmeMd" },
};

// Current text of one of the two documents. Reads the subcollection doc and
// falls back to the legacy project field, so a project the one-off
// migration (scripts/migrate-project-docs.js) has not reached yet still
// reads correctly.
async function readProjectDoc(projectId, kind, projectData) {
  const snap = await db().collection("projects").doc(String(projectId)).collection("docs").doc(kind).get();
  if (snap.exists) {
    const v = snap.data() || {};
    return typeof v.contentMd === "string" ? v.contentMd : "";
  }
  const legacy = (projectData || {})[PROJECT_DOC_KINDS[kind].legacyField];
  return typeof legacy === "string" ? legacy : "";
}

async function writeProjectDoc(projectId, kind, md, session) {
  const crypto = require("crypto");
  const sha256 = crypto.createHash("sha256").update(md, "utf8").digest("hex");
  await db().collection("projects").doc(String(projectId)).collection("docs").doc(kind).set({
    contentMd: md,
    updatedAt: FieldValue.serverTimestamp(),
    updatedByEmail: session.email,
    sourceCommit: null,
    sourcePath: null,
    chars: md.length,
    sha256,
  });
  await updateProjectFields(projectId, {
    docs: { [kind]: { chars: md.length, sha256, sourceCommit: null, updatedAt: FieldValue.serverTimestamp() } },
  });
  return { chars: md.length, sha256 };
}

// ── Reading documents without loading them whole ─────────────────────────
// get_project_docs returns every document's full text (600 KB for a project
// with 47 of them), which no agent host can show. list_project_documents
// lists them with no text, and get_project_document reads one a page or a
// section at a time. Lengths and offsets are JavaScript string lengths
// (UTF-16 code units), the same unit the stored `chars` fields use.
const DOC_RESULT_MAX = 60000;          // no result text from either tool is longer
const DOC_PAGE_DEFAULT = 40000;
const DOC_PAGE_MAX = 50000;
const DOC_OUTLINE_BUDGET = 20000;      // outline stops growing here, flagged outlineTruncated
const DOC_HEADING_MAX = 200;
const DOC_QUERY_PER_DOC = 5;
const DOC_QUERY_TOTAL = 50;
const DOC_SNIPPET_MAX = 240;

// Markdown headings with their offsets. Lines inside ``` fences are not
// headings, and neither is a "#" with no text after it.
function outlineOf(text) {
  const out = [];
  let fence = false;
  let pos = 0;
  while (pos <= text.length) {
    let nl = text.indexOf("\n", pos);
    if (nl === -1) nl = text.length;
    const line = text.slice(pos, nl);
    if (/^ {0,3}(```|~~~)/.test(line)) {
      fence = !fence;
    } else if (!fence) {
      const m = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*$/.exec(line.replace(/\r$/, ""));
      if (m) {
        const heading = m[2].replace(/[ \t]+#+$/, "").trim();
        if (heading) out.push({ level: m[1].length, heading, offset: pos });
      }
    }
    pos = nl + 1;
  }
  return out;
}

function clip(s, n) { return s.length > n ? s.slice(0, n) : s; }

// Never end a page between the halves of a surrogate pair.
function safePageEnd(text, offset, end) {
  if (end >= text.length) return text.length;
  const last = text.charCodeAt(end - 1);
  const next = text.charCodeAt(end);
  if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) {
    return end - 1 > offset ? end - 1 : Math.min(end + 1, text.length);
  }
  return end;
}

// One document (requirements, readme, a projectDocs row or an interface)
// as {name, kind, text, meta}, or {error}. `kind` is "mirror" for a document
// the next repo sync overwrites and "board" for one that lives only here.
async function loadDocumentForRead(projectId, projectData, docId) {
  const metaOf = (v) => ({
    updatedAt: tsToISO(v.updatedAt),
    updatedByEmail: v.updatedByEmail || null,
    sourcePath: v.sourcePath || null,
    sourceSlices: v.sourceSlices === undefined ? null : v.sourceSlices,
    sourcePrefix: v.sourcePrefix === undefined ? null : v.sourcePrefix,
    sourceCommit: v.sourceCommit || null,
  });
  if (docId === "requirements" || docId === "readme") {
    const snap = await db().collection("projects").doc(projectId).collection("docs").doc(docId).get();
    const v = snap.exists ? (snap.data() || {}) : {};
    const text = snap.exists ? (typeof v.contentMd === "string" ? v.contentMd : "") : await readProjectDoc(projectId, docId, projectData);
    const meta = metaOf(v);
    return { name: docId === "readme" ? "README" : "Requirements", kind: meta.sourcePath || meta.sourceCommit ? "mirror" : "board", text, meta };
  }
  const pd = await db().collection("projectDocs").doc(docId).get();
  if (pd.exists) {
    const v = pd.data() || {};
    if (v.projectId !== projectId) return { error: `Document ${docId} belongs to another project. Call list_project_documents with projectId ${projectId} to see this project's documents.` };
    return { name: v.name || "", kind: v.sourcePath ? "mirror" : "board", text: typeof v.contentMd === "string" ? v.contentMd : "", meta: metaOf(v) };
  }
  const itf = await db().collection("interfaces").doc(docId).get();
  if (itf.exists) {
    const v = itf.data() || {};
    if (!Array.isArray(v.projectIds) || !v.projectIds.includes(projectId)) return { error: `Interface ${docId} is not shared with project ${projectId}. Call list_project_documents to see the interfaces this project has.` };
    return { name: v.name || "", kind: "interface", text: typeof v.contentMd === "string" ? v.contentMd : "", meta: metaOf(v) };
  }
  return { error: `No document with id ${docId} in project ${projectId}. Call list_project_documents to see the ids ("requirements", "readme", a document id or an interface id).` };
}

// The text of the section whose heading is `name`: the heading line up to
// the next heading of the same or higher level. Exact match first (ignoring
// case), then prefix.
function findSection(text, outline, name) {
  const want = String(name).trim().toLowerCase();
  let i = outline.findIndex((h) => h.heading.toLowerCase() === want);
  if (i === -1) i = outline.findIndex((h) => h.heading.toLowerCase().startsWith(want));
  if (i === -1) return null;
  let end = text.length;
  for (let j = i + 1; j < outline.length; j += 1) {
    if (outline[j].level <= outline[i].level) { end = outline[j].offset; break; }
  }
  return { heading: outline[i].heading, start: outline[i].offset, end };
}

// Hits for `query` in `text`, as {offset, heading, snippet}: all of them
// counted, the first `cap` returned.
function searchText(text, outline, rx, cap) {
  const hits = [];
  let total = 0;
  rx.lastIndex = 0;
  let m;
  while ((m = rx.exec(text)) !== null) {
    total += 1;
    if (hits.length < cap) {
      let h = null;
      for (const o of outline) { if (o.offset <= m.index) h = o.heading; else break; }
      const room = Math.max(0, DOC_SNIPPET_MAX - m[0].length);
      let from = Math.max(0, m.index - Math.floor(room / 2));
      let to = Math.min(text.length, from + DOC_SNIPPET_MAX);
      from = Math.max(0, to - DOC_SNIPPET_MAX);
      if (from > 0 && text.charCodeAt(from) >= 0xDC00 && text.charCodeAt(from) <= 0xDFFF) from += 1;
      if (to < text.length && text.charCodeAt(to - 1) >= 0xD800 && text.charCodeAt(to - 1) <= 0xDBFF) to -= 1;
      hits.push({ offset: m.index, heading: h === null ? null : clip(h, DOC_HEADING_MAX), snippet: text.slice(from, to) });
    }
    if (m[0].length === 0) rx.lastIndex += 1;
  }
  return { total, hits };
}

// Every documentation write records what it replaced, so an agent that
// truncates a 95 KB requirements doc at 3am has not destroyed it. This is
// the whole reason delete_* tools are safe to offer at all: a delete writes
// the content here first. Server-only — firestore.rules lets members read it
// and nobody write it.
async function recordDocRevision(session, target, meta, previousContentMd) {
  if (previousContentMd === undefined || previousContentMd === null || previousContentMd === "") return null;
  const ref = await db().collection("docRevisions").add(Object.assign({
    target,
    contentMd: String(previousContentMd),
    chars: String(previousContentMd).length,
    replacedAt: FieldValue.serverTimestamp(),
    replacedByEmail: session.email,
    via: "mcp",
  }, meta || {}));
  return ref.id;
}

// Ported from public/js/app.js so a ticket an agent files is indexed the
// same way as one typed into the board — same title trimming, same
// best-guess area. Keep the two in step.
function generateTitle(desc) {
  const text = String(desc || "").trim().replace(/\s+/g, " ");
  if (text.length <= TITLE_MAX) return text;
  const cut = text.slice(0, TITLE_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut) + "…";
}
function suggestCategory(text) {
  const t = String(text || "").toLowerCase();
  const rules = [
    { cat: "Pricing & Offers", words: ["price", "pricing", "rrp", "offer", "discount", "local override"] },
    { cat: "Product Assets", words: ["magic edit", "crop", "brush", "background removal", "remove background", "enhance", "asset", "video", "image", "photo"] },
    { cat: "PH Website", words: ["personalisationhub.com", "ph website", "website page", "website copy", "ph-website"] },
    { cat: "Retail Admin", words: ["retail admin", "store", "stock"] },
    { cat: "HQ Admin", words: ["hq admin", "grid", "table", "column", "settings", "scheduling", "targeting"] },
    { cat: "Backend / Infrastructure", words: ["cloud function", "backend", "firebase", "deploy", "server"] },
  ];
  for (const r of rules) { if (r.words.some((w) => t.includes(w))) return r.cat; }
  return "Uncategorised";
}

async function loadProjectsById() {
  const snap = await db().collection("projects").get();
  const byId = new Map();
  snap.forEach((doc) => byId.set(doc.id, Object.assign({ id: doc.id }, doc.data())));
  return byId;
}

// list_backlog_items paging and search.
const LIST_PAGE_MAX = 100;
const SEARCH_FIELDS = ["title", "desc", "notes"];
const CURSOR_INVALID = "cursor is not valid — start again without one";
function encodeListCursor(m, i) {
  return Buffer.from(JSON.stringify({ m, i }), "utf8").toString("base64url");
}
function decodeListCursor(c) {
  try {
    const v = JSON.parse(Buffer.from(String(c), "base64url").toString("utf8"));
    if (v && typeof v === "object" && Number.isFinite(v.m) && typeof v.i === "string") return { m: v.m, i: v.i };
  } catch (e) { /* fall through */ }
  return null;
}
// Which of `fields` contain `needle` (already lower-cased), plus up to 200
// characters around the first match.
function matchTicketText(d, needle, fields) {
  const matchedIn = [];
  let snippet = null;
  const note = (text) => {
    if (snippet !== null) return;
    const at = text.toLowerCase().indexOf(needle);
    const start = Math.max(0, Math.min(at - Math.floor((200 - needle.length) / 2), text.length - 200));
    snippet = text.slice(start, start + 200);
  };
  for (const f of fields) {
    let texts;
    if (f === "notes") texts = (Array.isArray(d.notes) ? d.notes : []).map((n) => (n && typeof n.text === "string" ? n.text : ""));
    else texts = [typeof d[f] === "string" ? d[f] : ""];
    const hitText = texts.find((t) => t.toLowerCase().includes(needle));
    if (hitText === undefined) continue;
    matchedIn.push(f);
    note(hitText);
  }
  return matchedIn.length ? { matchedIn, snippet } : null;
}

// The card's status line (card-state.js, shared with the board): state,
// waitingOn and how long it has waited, in hours.
function itemStateFields(id, d, project, itemsById, dependencies = {}, now = Date.now()) {
  const projectItems = [...itemsById.values()].filter((x) => x && x.projectId === d.projectId);
  const st = cardState.cardState({ id, ...d }, project || { id: d.projectId }, now, { itemsById: Object.fromEntries(itemsById), dependencies, projectItems });
  return { state: st.state, stateLine: st.line, waitingOn: st.waitingOn, ageHours: Math.round((st.ageMs / 3600000) * 10) / 10, overdue: st.warn };
}

// scheduled: true while it waits for its time (in the project's Scheduled panel,
// not the Backlog column). scheduledRun: what became of its last schedule.
function scheduleOut(d) {
  const ms = scheduleTime.toMs(d.scheduledBuildAt);
  const run = d.scheduledRun && d.scheduledRun.state ? { scheduledRun: { state: d.scheduledRun.state, ...sydneyTimes(scheduleTime.toMs(d.scheduledRun.at)), by: d.scheduledRun.by || null, reason: d.scheduledRun.reason || null } } : {};
  const series = d.scheduleSeriesId || (d.weeklyCheck && d.weeklyCheck.kind === weeklyVisibility.KIND ? weeklyVisibility.SERIES_ID : null);
  if (series) run.scheduleSeriesId = series;
  if (!Number.isFinite(ms)) return { scheduledBuildAt: null, ...run };
  return {
    ...run,
    scheduled: scheduleTime.scheduleWaiting(d),
    schedulePaused: d.schedulePaused === true,
    autoBuild: scheduleTime.autoBuildOn(d),
    scheduledBuildAt: new Date(ms).toISOString(),
    scheduledBuildAtSydney: scheduleTime.sydneyIso(ms),
    scheduledBuildLabel: scheduleTime.formatSydney(ms),
    scheduledBuildBy: d.scheduledBuildBy || null,
  };
}

const sydneyTimes = (ms) => (Number.isFinite(ms) ? { at: new Date(ms).toISOString(), sydney: scheduleTime.sydneyIso(ms), label: scheduleTime.formatSydney(ms) } : { at: null, sydney: null, label: null });
// A project's scheduled tasks, exactly the rows of its Scheduled panel. `items`: the tickets the caller may see.
async function scheduledTasksOut(projectId, items, now = Date.now()) {
  const snap = await db().collection("scheduleSeries").where("projectId", "==", projectId).get();
  const series = [];
  snap.forEach((doc) => series.push({ ...(doc.data() || {}), id: doc.id }));
  const runOut = (r) => r && { itemId: r.itemId || null, state: r.state, ...sydneyTimes(r.at), reason: r.reason || null, ...(r.summary ? { summary: r.summary } : {}) };
  return scheduleTime.scheduleRows(projectId, items, series, now).map((r) => ({
    kind: r.kind, title: r.title, whatItDoes: r.what, runs: r.often, itemId: r.itemId, seriesId: r.seriesId, paused: r.paused,
    // null: nothing is scheduled any more (a run that failed or was missed). nextRunAutoBuild: that run's own ticket was set differently.
    autoBuild: r.autoBuild, ...(r.nextAutoBuild !== r.autoBuild ? { nextRunAutoBuild: r.nextAutoBuild } : {}),
    nextRun: r.nextAt == null ? null : sydneyTimes(r.nextAt), nextRunLabel: scheduleTime.nextRunText(r, now), running: r.running,
    lastRun: runOut(r.lastRun), needsLook: r.warn, ...(r.kind === "recurring" ? { frequency: r.frequency, pastRuns: r.runs.slice(0, 10).map(runOut) } : {}),
  }));
}

// The scheduledBuildAt argument of create/update_backlog_item → fields, or {error}.
// "" or null clears it (update only). Only a Backlog ticket, only in the
// future, and only its owner for an agent ticket. autoBuild belongs to the schedule:
// a new one starts with it on, a moved one keeps it, a cleared one drops it.
function scheduleFields(value, item, session, autoBuild = null, now = Date.now()) {
  if (value === "" || value === null) {
    if (autoBuild === false) return { error: "autoBuild false needs a scheduled time: pass scheduledBuildAt as well." };
    return { fields: { scheduledBuildAt: null, scheduledBuildBy: null, schedulePaused: false, autoBuild: null } };
  }
  if ((item.status || "backlog") !== "backlog") return { error: "Only a Backlog ticket can be scheduled." };
  if (!scheduleTime.scheduleOwnerOk(item, session.email)) return { error: `This is ${ownerFiring.ticketOwner(item)}'s agent ticket: only they can schedule its build, as only they can start it.` };
  const r = scheduleTime.validateNewSchedule(value, now);
  if (r.error) return { error: `scheduledBuildAt: ${r.error}` };
  if (autoBuild === false && scheduleTime.builtInRun(item)) return { error: ALWAYS_AUTO };
  const on = autoBuild != null ? autoBuild : scheduleTime.scheduleWaiting(item) ? scheduleTime.autoBuildOn(item) : true;
  return { fields: { scheduledBuildAt: new Date(r.ms), scheduledBuildBy: session.email, schedulePaused: false, autoBuild: on }, label: scheduleTime.formatSydney(r.ms), sydney: scheduleTime.sydneyIso(r.ms) };
}

const ALWAYS_AUTO = "This is a run of one of the board's own tasks: its build always starts by itself.";
const autoBuildProblem = (v) => (v != null && typeof v !== "boolean" ? "autoBuild must be true or false." : "");
// autoBuild on its own, on a ticket that is already scheduled → fields, or {error}.
function autoBuildFields(on, item, session) {
  if (!scheduleTime.scheduleWaiting(item)) return { error: "autoBuild goes with a schedule, and this ticket has none: pass scheduledBuildAt as well." };
  if (!scheduleTime.scheduleOwnerOk(item, session.email)) return { error: `This is ${ownerFiring.ticketOwner(item)}'s agent ticket: only they can change its schedule, as only they can start it.` };
  if (!on && scheduleTime.builtInRun(item)) return { error: ALWAYS_AUTO };
  return { fields: { autoBuild: on, scheduledBuildBy: session.email } };
}

function itemSummary(id, d, projects) {
  const project = projects && projects.get(d.projectId);
  return {
    id,
    projectId: d.projectId || null,
    project: project ? project.name : null,
    title: d.title || "",
    type: d.type || "feature",
    category: d.category || "Uncategorised",
    status: d.status || "backlog",
    statusLabel: STATUS_LABELS[d.status] || d.status || "",
    updatedAt: tsToISO(d.updatedAt) || tsToISO(d.createdAt),
    createdAt: tsToISO(d.createdAt),
    comments: Array.isArray(d.notes) ? d.notes.length : 0,
    // Which model the build and review must run on (unset = "standard").
    model: normaliseModelRequirement(d.model),
    // How the model was chosen (Flow 8/9): the classifier's suggestion and
    // reasons, whether model follows it, and when failed rounds raised it.
    modelAuto: d.modelAuto === true,
    modelSuggested: d.modelSuggested && d.modelSuggested.model
      ? { model: d.modelSuggested.model, reasons: (Array.isArray(d.modelSuggested.reasons) ? d.modelSuggested.reasons : []).map((r) => (r && r.text) || "").filter(Boolean) }
      : null,
    modelEscalatedAt: tsToISO(d.modelEscalatedAt),
    blocked: d.blocked && d.blocked.reason
      ? { reason: d.blocked.reason, note: d.blocked.note || "", setBy: d.blocked.setBy || null, setAt: tsToISO(d.blocked.setAt), ...(d.blocked.question ? { question: String(d.blocked.question).slice(0, 240), options: (Array.isArray(d.blocked.options) ? d.blocked.options : []).slice(0, 4).map((o) => ({ label: String((o && o.label) || o || "").slice(0, 120), recommended: !!(o && o.recommended) })) } : {}) }
      : null,
    // Build order: the tickets this one builds after (ids; get/list add
    // titles and statuses as dependsOn), who set the list, and the lane-mate
    // it is queued behind after a Ready for Dev click.
    dependsOnItemIds: Array.isArray(d.dependsOnItemIds) ? d.dependsOnItemIds.filter((x) => typeof x === "string") : [],
    dependsOnSource: buildOrder.DEPENDENCY_SOURCES.includes(d.dependsOnSource) ? d.dependsOnSource : null,
    queuedAfter: d.queuedAfter && d.queuedAfter.itemId ? { itemId: d.queuedAfter.itemId, title: d.queuedAfter.title || null } : null,
    // Split by owner (functions/ownership.js): the ticket this one was split off
    // and waits for it.
    requiredByItemIds: Array.isArray(d.requiredByItemIds) ? d.requiredByItemIds.filter((x) => typeof x === "string") : [],
    // A complex ticket cut into slices that build at the same time: which one this is
    // (ticketId: the first slice, which is the ticket as it was filed), or null.
    sliceOf: d.sliceGroup && d.sliceGroup.id ? { ticketId: d.sliceGroup.id, title: d.sliceGroup.title || "", slice: d.sliceGroup.slice, of: d.sliceGroup.of, itemIds: d.sliceGroup.itemIds || [] } : null,
    // Owner scoping (ZmEWDC40NYOiojehfPjk): whose agent ticket this is (null =
    // a shared ticket any editor's agent may change) and, when an upstream
    // ticket's build changed an interface contract, the review flag.
    ownerEmail: ownerFiring.ticketOwner(d),
    // Scheduled build (k7mrKaRaW5T22u1jhZoG): when the build starts by itself,
    // as UTC and as Sydney time (the one time zone the board and agents share).
    ...scheduleOut(d),
    // Personal agent boards: the Staff Kanban epic it belongs to (PH-12), or null.
    epicKey: typeof d.epicKey === "string" && EPIC_KEY_RE.test(d.epicKey) ? d.epicKey : null,
    // The Search & AI visibility questions it targets (VKGPBGfTuJgegLosCpiE).
    targetQuestionIds: visibilityCore.targetIdsOf(d.targetQuestionIds),
    // Approval routing (5IrenAlxufZqgRYWz2Dn): whether the product owner
    // signs it off, and who it is routed to while in Ready for Testing.
    needsProductOwnerTest: d.needsProductOwnerTest === true,
    routedApproverEmail: d.routedApproverEmail || null,
    // The tickets on the closing release this one corrects (null when it is no fix).
    releaseFix: d.releaseFix && Array.isArray(d.releaseFix.itemIds) && d.releaseFix.itemIds.length ? { itemIds: d.releaseFix.itemIds, setBy: d.releaseFix.setBy || null, setAt: isoOf(d.releaseFix.setAt) } : null,
    contractReview: d.contractReview && d.contractReview.status
      ? {
          status: d.contractReview.status,
          upstreamItemId: d.contractReview.upstreamItemId || null,
          upstreamTitle: d.contractReview.upstreamTitle || null,
          commit: d.contractReview.commit || null,
          files: Array.isArray(d.contractReview.files) ? d.contractReview.files.filter((x) => typeof x === "string") : [],
          summary: d.contractReview.summary || "",
          flaggedAt: tsToISO(d.contractReview.flaggedAt) || (typeof d.contractReview.flaggedAt === "string" ? d.contractReview.flaggedAt : null),
        }
      : null,
  };
}

// Read documents of one collection by id → [data | null] in order.
async function getAllData(col, ids) {
  if (!ids.length) return [];
  return (await db().getAll(...ids.map((id) => db().collection(col).doc(id)))).map((snap) => (snap.exists ? (snap.data() || {}) : null));
}

// [{id, board, title, status, statusLabel, column, delivered, satisfied}] for a
// ticket's dependencies, reading what `known` (id -> data, null = deleted)
// doesn't already hold. A PH key is a Staff Kanban ticket (yrjTyVBTfy09asCsoxqN):
// delivered when Completed. An agent ticket is delivered when Merged to Main
// (Live); `satisfied` is what the build hold reads (an agent ticket from Ready
// for Testing, a Kanban ticket when Completed, anything that will never land).
async function dependencyRefsFor(ids, known = new Map()) {
  const list = (Array.isArray(ids) ? ids : []).filter((x) => typeof x === "string" && x);
  const agentIds = [...new Set(list.filter((id) => !buildOrder.isKanbanKey(id) && !known.has(id)))];
  (await getAllData("backlogItems", agentIds)).forEach((d, n) => known.set(agentIds[n], d));
  const kanbanKeys = [...new Set(list.filter((id) => buildOrder.isKanbanKey(id)).map((k) => k.toUpperCase()))];
  const tasks = new Map();
  (await getAllData("kanbanTasks", kanbanKeys)).forEach((d, n) => tasks.set(kanbanKeys[n], d));
  return list.map((id) => {
    if (buildOrder.isKanbanKey(id)) {
      const r = kanbanCore.dependencyRef("kanban", id.toUpperCase(), tasks.get(id.toUpperCase()));
      return { id: r.key, board: "kanban", title: r.title, status: r.gone ? "deleted" : r.status, statusLabel: r.gone ? "Deleted" : r.column, column: r.gone ? "Deleted" : r.column, delivered: r.delivered, satisfied: r.closed };
    }
    const d = known.get(id);
    if (!d) return { id, board: "agent", title: null, status: "deleted", statusLabel: "Deleted", column: "Deleted", delivered: false, satisfied: true };
    const status = d.status || "backlog";
    const r = kanbanCore.dependencyRef("agent", id, d);
    return { id, board: "agent", title: d.title || "", status, statusLabel: STATUS_LABELS[status] || status, column: STATUS_LABELS[status] || status, delivered: r.delivered, satisfied: status !== "backlog" };
  });
}

// The same tickets as a card's status line needs them (card-state.js, ctx.dependencies):
// {id: {status, title}}, "backlog" while the build hold waits for it. No title for an agent
// ticket this caller may not see.
function dependencyStates(ids, refs, known, session) {
  const asked = (Array.isArray(ids) ? ids : []).filter((x) => typeof x === "string" && x); // as dependencyRefsFor reads them; a key may be stored in lower case
  const titled = (r) => (r.board === "kanban" ? `${r.id} ${r.title || ""}`.trim() : known.get(r.id) && membership.canSeeTicket(known.get(r.id), session) ? r.title : "");
  return Object.fromEntries((refs || []).map((r, n) => [asked[n], { status: r.satisfied ? "published-live" : "backlog", title: titled(r) }]));
}

// Validate a hand-set dependency list: ids that exist (ticket ids, or PH keys
// of Staff Kanban tickets), at most 20, and no loop ("A waits for B waits for
// A"). Reads the graph reachable from the list; a Kanban ticket ends a path.
async function checkDependsOn(selfId, selfTitle, ids) {
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) return { error: "dependsOnItemIds must be an array of ticket ids or Staff Kanban keys (PH-12)." };
  const list = [...new Set(ids.map((x) => x.trim()).filter(Boolean).map((x) => (buildOrder.isKanbanKey(x) ? x.toUpperCase() : x)))];
  if (list.length > buildOrder.MAX_DEPENDENCIES) return { error: `At most ${buildOrder.MAX_DEPENDENCIES} dependencies per ticket.` };
  const known = new Map();
  const kanbanKeys = list.filter((id) => buildOrder.isKanbanKey(id));
  (await getAllData("kanbanTasks", kanbanKeys)).forEach((d, n) => known.set(kanbanKeys[n], d ? { title: `${kanbanKeys[n]} ${d.title || ""}`.trim(), dependsOnItemIds: [] } : null));
  let frontier = list.filter((id) => !buildOrder.isKanbanKey(id));
  let reads = 0;
  while (frontier.length && reads < 200) {
    const need = [...new Set(frontier.filter((id) => !known.has(id) && id !== selfId && !buildOrder.isKanbanKey(id)))];
    frontier = [];
    if (!need.length) break;
    reads += need.length;
    (await getAllData("backlogItems", need)).forEach((d, n) => {
      known.set(need[n], d);
      if (d && Array.isArray(d.dependsOnItemIds)) frontier.push(...d.dependsOnItemIds);
    });
  }
  const v = buildOrder.validateDependsOn(selfId, list, {
    exists: (id) => !!known.get(id),
    depsOf: (id) => ((known.get(id) || {}).dependsOnItemIds) || [],
    titleOf: (id) => (id === selfId ? selfTitle : ((known.get(id) || {}).title)) || id,
  });
  return v.error ? v : { ids: v.ids, known };
}

// The test link's rebuild state (previewState, written by the automation
// only) and the card's own test run (trainTest). The run is returned only
// while it describes the commit now on the train, like the board's chip.
function previewStateFields(d) {
  return {
    previewState: d.previewState || null,
    previewSha: d.previewSha || null,
    previewUpdatedAt: tsToISO(d.previewUpdatedAt) || (typeof d.previewUpdatedAt === "string" ? d.previewUpdatedAt : null),
    // PH Website tickets: the WordPress drafts the build checked (one per
    // post or page changed), or why there is nothing to preview.
    previewLinks: previewLinks.previewLinksOf(d).map(({ label, url, kind, working }) => ({ label, url, kind, working })),
    previewNotApplicable: previewLinks.previewNotApplicableReason(d) || null,
  };
}
function trainTestOut(d) {
  const t = d.trainTest;
  if (!t || typeof t !== "object" || !d.deployCommit || t.sha !== d.deployCommit) return null;
  return {
    state: t.state || null,
    workflows: (Array.isArray(t.workflows) ? t.workflows : []).map((w) => ({
      name: (w && (w.label || w.workflow)) || null,
      conclusion: (w && w.state) || null,
      runUrl: safeHref(w && w.runUrl),
    })),
  };
}
function approverOut(d) {
  return {
    approvedByEmail: d.approvedByEmail || null,
    approvedAt: tsToISO(d.approvedAt) || (typeof d.approvedAt === "string" ? d.approvedAt : null),
  };
}

function isoOf(v) { return tsToISO(v) || (typeof v === "string" ? v : null); }
function trainTestsRedOut(red) {
  if (!red || typeof red !== "object" || Array.isArray(red)) return null;
  const out = {};
  Object.keys(red).forEach((k) => {
    const r = red[k] || {};
    out[k] = { sha: r.sha || null, url: safeHref(r.url), at: isoOf(r.at) };
  });
  return Object.keys(out).length ? out : null;
}
function e2eStatusOut(st) {
  if (!st || typeof st !== "object" || !st.runAt) return null;
  return {
    runAt: isoOf(st.runAt), mode: st.mode || null, commit: st.commit || null,
    pass: st.pass || 0, fail: st.fail || 0, gap: st.gap || 0, resultsUrl: safeHref(st.resultsUrl),
  };
}
// The Ready for Testing hand-off is held while a landed ticket's tests or
// test-link rebuild are still going (readyForTestingPending* on the project).
function handOffOut(p) {
  const ids = Array.isArray(p.readyForTestingPendingItemIds) ? p.readyForTestingPendingItemIds : [];
  if (!ids.length) return null;
  return { heldItemIds: ids, since: isoOf(p.readyForTestingPendingSince), waitingOn: p.readyForTestingWaitingOn || null };
}

function itemDetail(id, d, projects) {
  const base = itemSummary(id, d, projects);
  return Object.assign(base, {
    desc: d.desc || "",
    previewUrl: d.previewUrl || null,
    testVersion: d.testVersion || null,
    archivedAt: tsToISO(d.archivedAt),
    noDeploymentRequired: d.noDeploymentRequired === true,
    // The model that actually built / reviewed it, as those sessions recorded.
    builtByModel: typeof d.builtByModel === "string" ? d.builtByModel : null,
    reviewedByModel: typeof d.reviewedByModel === "string" ? d.reviewedByModel : null,
    // Why the last Failed testing / Eject from train happened; never cleared.
    lastFailureReason: d.lastFailureReason && typeof d.lastFailureReason === "object"
      ? {
          category: d.lastFailureReason.category || null,
          // One line: the failing test for an automatic send-back (failureSummaryFromLog).
          summary: d.lastFailureReason.summary || null,
          text: d.lastFailureReason.text || "",
          action: d.lastFailureReason.action || null,
          at: tsToISO(d.lastFailureReason.at),
        }
      : null,
    // The rework log, newest last: why it came back, the advisor's route and what
    // was done about it, with the minutes each took (rework-log.js).
    reworkLog: testRounds.loopState(d).sendBacks.map((s) => ({
      at: s.at, by: s.by, line: s.line, counted: s.counted !== false, cause: rework.causeLabel(s.cause),
      route: s.route || null, triageMinutes: s.triageMinutes ?? null, action: s.action || null, minutes: s.minutes ?? null,
      summary: [rework.routeText(s), rework.outcomeText(s)].filter(Boolean).join(" · "),
    })),
    // Where its time went, stage by stage, in Sydney time (flow-metrics.js).
    flow: flowMetrics.flowOut({ id, ...d }),
    // Each numbered Test step with the result its build recorded (step-results.js).
    testSteps: stepResults.stepsOut(d),
    // Read-only window onto the deployment train. An agent can see where a
    // ticket is in the pipeline; nothing here is writable through MCP.
    train: {
      deployBranch: d.deployBranch || null,
      deployCommit: d.deployCommit || null,
      // A card with no commit of its own, riding on a sibling's commit:
      // deployCommit above is that sibling's sha, `git log --grep "Backlog
      // item: <this id>"` finds nothing, and the card goes live when the
      // train merges — not before (run-backlog-automation.js →
      // carryingCommitOnTrain).
      carriedByCommit: d.carriedByCommit || null,
      carriedByItem: d.carriedByItem || null,
      revertRequested: d.revertRequested === true,
      revertBlockedBy: d.revertBlockedBy || null,
      mergeCommit: d.mergeCommit || null,
      prNumber: d.prNumber || null,
      // Merged is not live: deployConclusion rolls up deployRuns, one entry
      // per deploy the merge started (null on a card shipped before they
      // were recorded).
      deployConclusion: d.deployConclusion || null,
      deployRuns: Array.isArray(d.deployRuns)
        ? d.deployRuns.map((r) => ({
            workflow: r && r.workflow ? r.workflow : null,
            dispatchedAt: tsToISO(r && r.dispatchedAt) || (r && typeof r.dispatchedAt === "string" ? r.dispatchedAt : null),
            runUrl: r && r.runUrl ? r.runUrl : null,
            conclusion: r && r.conclusion ? r.conclusion : null,
          }))
        : null,
      ...previewStateFields(d),
    },
    attachments: (Array.isArray(d.attachments) ? d.attachments : []).map((a) => ({
      name: a && a.name ? a.name : null, url: a && a.url ? a.url : null, contentType: a && a.contentType ? a.contentType : null,
    })),
    notes: (Array.isArray(d.notes) ? d.notes : []).map((n) => ({
      author: n && n.author ? n.author : "viewer",
      text: n && n.text ? n.text : "",
      at: tsToISO(n && n.at) || (n && typeof n.at === "string" ? n.at : null),
      // An automation note that is one event updated in place (Flow 6/9)
      // carries its key and when the event started; other notes are as before.
      // A comment shortened on the way in: get_ticket_context has its full text.
      ...(n && n.contextId ? { shortened: true } : {}),
      ...(n && typeof n.key === "string" && n.key ? { key: n.key, firstAt: tsToISO(n.firstAt) || (typeof n.firstAt === "string" ? n.firstAt : null) } : {}),
    })),
  });
}

function textResult(payload) {
  return { content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2) }] };
}
function toolError(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}

// Same list as FAILURE_REASON_CATEGORIES in public/js/app.js.
const FAILED_TESTING_CATEGORIES = [
  "Doesn't work as described",
  "Wrong / unexpected behavior",
  "Visual or layout issue",
  "Missing a case the ticket asked for",
  "Broke something else (regression)",
  "Blocking a release, not a rebuild",
  "Other",
];

// One page of a ticket's context history (get_ticket_context).
const CONTEXT_PAGE_CHARS = 60000;
const CONTEXT_CLOSED = "This ticket is live, so its agent context is closed: the current state is the final summary. New work on it belongs in a new ticket.";
const KANBAN_CONTEXT_CLOSED = "This ticket is closed, so its agent context is too: the current state is the final summary. Moving the ticket out of Completed / Withdrawn opens it again.";
const contextClosed = (id) => (ticketContext.isKanbanKey(id) ? KANBAN_CONTEXT_CLOSED : CONTEXT_CLOSED);
const CONTEXT_ID = { type: "string", description: "Ticket id, or a Staff Kanban key (PH-12)." };

async function audit(session, tool, detail) {
  try {
    await db().collection("mcpAuditLog").add(Object.assign({
      at: FieldValue.serverTimestamp(),
      email: session.email,
      clientId: session.clientId || null,
      tool,
    }, detail || {}));
  } catch (err) {
    logger.warn("mcp audit write failed", { tool, error: String(err) });
  }
}

// ── Releases (search_faq / get_faq_article) ──────────────────────────────
// A help-centre article can be bound to a range of releases
// (faqArticles.introducedInReleaseId / removedInReleaseId, set from the
// console's article editor). These resolve which release a call is about
// and apply the same order range check as public/js/app.js's
// articleAppliesToRelease and faq/js/faq-data.js — three separate
// deployables with no shared module, so keep the three in step.
//
// Backward compatible by construction: with no releases at all, or none
// live and none asked for, resolveFaqRelease's `release` is null and nothing is
// filtered — every article behaves exactly as it did before releases.
async function loadReleases() {
  const rows = [];
  (await db().collection("releases").get()).forEach((d) => {
    const v = d.data() || {};
    rows.push({ id: d.id, name: v.name || "", version: v.version || null, status: v.status || "draft", order: Number(v.order) || 0 });
  });
  return rows;
}

// `requested` given: that release, by doc id first, then by version string.
// Omitted: the highest-order live release. Returns
// { release, releasesById, requested } or { release: null } when nothing
// applies; { error } when a specific release was asked for and none matches.
async function resolveFaqRelease(requested) {
  const rows = await loadReleases();
  const releasesById = {};
  rows.forEach((r) => { releasesById[r.id] = r; });
  const wanted = typeof requested === "string" ? requested.trim() : "";
  if (wanted) {
    const release = releasesById[wanted] || rows.find((r) => r.version && r.version === wanted) || null;
    if (!release) return { error: `No release with id or version "${wanted}".` };
    return { release, releasesById, requested: true };
  }
  const live = rows.filter((r) => r.status === "live").sort((x, y) => y.order - x.order);
  if (!live.length) return { release: null, releasesById, requested: false };
  return { release: live[0], releasesById, requested: false };
}

function faqArticleAppliesToRelease(a, releasesById, targetOrder) {
  if (a.introducedInReleaseId) {
    const introduced = releasesById[a.introducedInReleaseId];
    if (!introduced || !(introduced.order <= targetOrder)) return false;
  }
  if (a.removedInReleaseId) {
    const removed = releasesById[a.removedInReleaseId];
    if (!removed || !(targetOrder < removed.order)) return false;
  }
  return true;
}

function releaseSummary(r) {
  return r ? { id: r.id, name: r.name, version: r.version, status: r.status, order: r.order } : null;
}

// ── Composable UI: MCP Apps bindings for the two "board" tools ─────────────
// get_ready_for_testing_board and get_approved_for_deployment_board (below)
// are MCP Apps (SEP-1865, extension `io.modelcontextprotocol/ui`): each tool
// carries `_meta.ui.resourceUri` naming a `ui://` resource this server
// serves through resources/list + resources/read (mimeType
// "text/html;profile=mcp-app", sandbox settings under `_meta.ui`), and the
// tool's result carries the column as `structuredContent`, which a host
// that renders MCP Apps pushes into that view as ui/notifications/tool-result.
// The same data goes out as a plain-text JSON block too, so a host without
// MCP Apps (Claude Code today, unless its host switch is on) still gets
// everything as text. The views themselves live in mcp-app-views.js — read
// its header for what they are, what they aren't, and why the first cut of
// this (an embedded text/html resource block, PR #208) never rendered
// anywhere.
function boardToolMeta(kind) {
  const uri = BOARD_VIEWS[kind].uri;
  // Nested form is the current spec; the flat key is the deprecated one
  // older hosts still look for. Hosts are told to accept either.
  return { ui: { resourceUri: uri }, "ui/resourceUri": uri };
}
function uiResourceEntry(view) {
  return { uri: view.uri, name: view.name, title: view.title, description: view.description, mimeType: MCP_APP_MIME, _meta: { ui: UI_META } };
}
function uiResourceContents(view) {
  return { uri: view.uri, mimeType: MCP_APP_MIME, text: boardViewHTML(view.kind), _meta: { ui: UI_META } };
}
// Both text blocks are for the model (a summary line, then the JSON); the
// structuredContent is what the view renders from. Same payload in both.
function boardToolResult(summary, payload) {
  return {
    content: [
      { type: "text", text: summary },
      { type: "text", text: JSON.stringify(payload, null, 2) },
    ],
    structuredContent: payload,
  };
}
// A URL is only ever handed on as a link when it parses as https:// — a
// malicious previewUrl set to a javascript: URI goes out as null. The view
// checks again before it renders an href.
function safeHref(url) {
  return typeof url === "string" && /^https:\/\//i.test(url) ? url : null;
}

// Mirrors public/js/app.js's deployNotifyButtonHTML gate exactly
// (pendingTrainRevertsForProject + trainItemsForProject +
// legacyDeployItemsForProject) — see that file. Both
// get_approved_for_deployment_board and approve_deploy_to_main call this so
// the two can never disagree about whether the console's own Deploy to Main
// button would be showing right now.
// Deploy to Main is the project's own deployment owner's, and admins'
// (approval routing, 5IrenAlxufZqgRYWz2Dn) — the same check firestore.rules
// makes on the browser's click. A release group shares one train, but each
// member's deployment owner deploys it through their own project's id; the
// refusal names that project when the caller owns another member. The
// refusal text, or null.
async function deployOwnerRefusal(pid, projectData, session) {
  if (atLeast(session.role, "admin")) return null;
  if (approvalRouting.canDeployProject({ email: session.email, isAdmin: false }, projectData)) return null;
  const owner = approvalRouting.projectRoles(projectData).deploymentOwner;
  let hint = "";
  if (projectData.releaseGroupId) {
    const gSnap = await db().collection("releaseGroups").doc(String(projectData.releaseGroupId)).get();
    if (gSnap.exists) {
      const ids = releaseGroups.trainProjectIdsOf(releaseGroups.withReleaseGroup({ id: pid, ...projectData }, [{ id: gSnap.id, ...gSnap.data() }]));
      const others = [];
      for (const id of ids) {
        if (id === pid) continue;
        const s = await db().collection("projects").doc(id).get();
        if (s.exists) others.push({ id, ...(s.data() || {}) });
      }
      const mine = approvalRouting.ownDeployProjectsInGroup({ email: session.email }, others);
      if (mine.length) hint = ` This release shares one train with ${mine.map((p) => `${p.name || p.id} (projectId ${p.id})`).join(", ")}, where you are the deployment owner: call approve_deploy_to_main with that projectId.`;
    }
  }
  return (owner
    ? `Deploy to Main for ${projectData.name || pid} is run by its deployment owner (${owner}) or an admin, not ${session.email}.`
    : `${projectData.name || pid} has no deployment owner, so Deploy to Main is run by an admin. An admin can name one on the project's Docs page → Members.`) + hint;
}

// Why Deploy to Main on `pid` would be a second click on a release already
// going, or null. `read(id)` returns a project snapshot, so the same check runs
// inside approve_deploy_to_main's transaction. In a release group the train's
// state counts from any member; a click still with its own Deploy session
// counts only on the project that was clicked.
async function deployInFlightReason(read, pid, trainIds) {
  const now = Date.now();
  for (const id of trainIds) {
    const snap = await read(id);
    const p = snap.exists ? (snap.data() || {}) : {};
    if (!(id === pid ? cardState.deployInFlight(p, now) : cardState.trainInFlight(p))) continue;
    // Held on failing tests: no click helps, but something still has to be fixed.
    const held = p.trainHold === "tests-red" && p.trainNote ? ` ${p.trainNote}` : "";
    return `${cardState.ALREADY_DEPLOYING}${held}`;
  }
  return null;
}

// Every ticket of this project's release: its own, and in a release group every
// member project's, which share the one train. `project` carries the train's own
// state when any member has it (the lock and a running merge are the group's).
async function releaseTicketsOf(pid, projectData) {
  let ids = [pid];
  const states = [projectData];
  if (projectData.releaseGroupId) {
    const g = await db().collection("releaseGroups").doc(String(projectData.releaseGroupId)).get();
    if (g.exists) ids = releaseGroups.trainProjectIdsOf(releaseGroups.withReleaseGroup({ id: pid, ...projectData }, [{ id: g.id, ...g.data() }]));
  }
  const items = [];
  for (const id of ids) {
    if (id !== pid) { const p = await db().collection("projects").doc(id).get(); if (p.exists) states.push(p.data() || {}); }
    const snap = await db().collection("backlogItems").where("projectId", "==", id).get();
    snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
  }
  return { items, merging: states.some((p) => cardState.trainInFlight(p)) };
}

async function deployGuardForProject(pid) {
  // A project in a release group (functions/release-groups.js) shares its
  // train with the group's other projects: readiness is the whole group's,
  // and a hold names what in the other project blocks it.
  const projSnap = await db().collection("projects").doc(pid).get();
  const projectData = projSnap.exists ? (projSnap.data() || {}) : {};
  let project = releaseGroups.withReleaseGroup({ id: pid, ...projectData }, []);
  if (projectData.releaseGroupId) {
    const gSnap = await db().collection("releaseGroups").doc(String(projectData.releaseGroupId)).get();
    if (gSnap.exists) project = releaseGroups.withReleaseGroup({ id: pid, ...projectData }, [{ id: gSnap.id, ...gSnap.data() }]);
  }
  const trainIds = releaseGroups.trainProjectIdsOf(project);
  const projectsById = { [pid]: { id: pid, name: projectData.name || pid } };
  const items = [];
  for (const id of trainIds) {
    if (!projectsById[id]) {
      const s = await db().collection("projects").doc(id).get();
      projectsById[id] = { id, name: (s.exists && (s.data() || {}).name) || id };
    }
    const snap = await db().collection("backlogItems").where("projectId", "==", id).get();
    snap.forEach((doc) => items.push(Object.assign({ id: doc.id }, doc.data())));
  }
  const group = project.releaseGroup
    ? { id: project.releaseGroup.id, name: project.releaseGroup.name, projectIds: project.releaseGroup.projectIds, deployBranch: project.releaseGroup.deployBranch }
    : null;
  // The whole train is approved. When the release is already on its way a
  // second click is refused, not joined (deployInFlight in card-state.js; the
  // board's button refuses the same way); `inFlight` says the train itself is
  // ready, so a Deploy session reading it does not take it for a blocker.
  const readyUnlessInFlight = async (deployItems) => {
    const inFlight = await deployInFlightReason((id) => db().collection("projects").doc(id).get(), pid, trainIds);
    return { ok: !inFlight, inFlight: !!inFlight, deployItems, reason: inFlight, releaseGroup: group, blockedBy: [], trainIds };
  };
  const whose = (i) => (i.projectId && i.projectId !== pid ? ` in ${projectsById[i.projectId] ? projectsById[i.projectId].name : i.projectId}` : "");
  const trainWord = group ? `the ${group.name} release group's shared deployment train` : "this project's deployment train";
  const readiness = releaseGroups.trainReadiness(project, items, projectsById);
  const blockedBy = readiness.blockers.map((b) => ({ id: b.id, title: b.title, projectId: b.projectId, projectName: b.projectName, why: b.why }));

  const pendingReverts = items.filter((i) => i.revertRequested === true && i.deployCommit);
  if (pendingReverts.length) {
    return {
      ok: false, deployItems: [], releaseGroup: group, blockedBy,
      reason: `${pendingReverts.length} ticket(s) on ${trainWord} have a pending revert not yet resolved (e.g. "${pendingReverts[0].title}"${whose(pendingReverts[0])}). The board's own Deploy to Main button is hidden for the same reason — resolve it there first.`,
    };
  }

  const trainItems = items.filter((i) => i.deployCommit && (i.status === "ready-for-testing" || i.status === "ready-to-publish"));
  if (trainItems.length) {
    const stillTesting = trainItems.filter((i) => i.status !== "ready-to-publish");
    if (stillTesting.length) {
      return {
        ok: false, deployItems: [], releaseGroup: group, blockedBy,
        reason: (readiness.reason ? `${readiness.reason}. ` : "") +
          `${stillTesting.length} ticket(s) on ${trainWord} are still in Ready for Testing (e.g. "${stillTesting[0].title}"${whose(stillTesting[0])}) — merging now would ship them untested too. The board's own Deploy to Main button is hidden until Ready for Testing is empty for ${group ? "every project in the group" : "this project"}.`,
      };
    }
    // Same gate as app.js's "Tests failing" button: the train's required
    // check is red, so a deploy would only park on a red PR (PR #335).
    const red = Object.keys(projectData.trainTestsRed || {});
    if (red.length) {
      return {
        ok: false, deployItems: [], releaseGroup: group, blockedBy,
        reason: `The tests on ${trainWord} are failing (${red.join(" and ")}), so the board shows "Tests failing" instead of Deploy to Main. Each ticket's notes link the failing run; fix it or send the ticket that broke it back with Failed testing.`,
      };
    }
    // Already on its way comes first: a release the pipeline is carrying on by
    // itself still has its last refusal on record.
    const ready = await readyUnlessInFlight(trainItems);
    if (!ready.ok) return ready;
    // Refused, and the train is still what was refused: the same click would get
    // the same refusal, so the board hides the button (card-state.js).
    // The same while a fix for this release is still to land, refused or not.
    const held = cardState.deployWithheld(projectData, items);
    if (held) {
      return {
        ok: false, deployItems: [], releaseGroup: group, blockedBy,
        reason: held.fixes.length ? `Deploy to Main is not offered yet. Why: ${held.reason} What clears it: ${held.action}` : `Deploy to Main was refused and nothing on ${trainWord} has changed since. Why: ${held.reason} What clears it: ${held.action}`,
      };
    }
    return ready;
  }

  const legacyItems = items.filter((i) => i.status === "ready-to-publish" && !i.deployCommit && !i.noDeploymentRequired);
  if (!legacyItems.length) {
    return { ok: false, deployItems: [], releaseGroup: group, blockedBy: [], reason: `Nothing is Approved for Deployment for ${group ? "any project in the group" : "this project"} yet — the board's own Deploy to Main button is hidden for the same reason.` };
  }
  return readyUnlessInFlight(legacyItems);
}

// What happens to a Requirements/README write, from the project's own fields:
// a project with a repo folder has the board copy rewritten from the repo file
// after the next merge to main (docs-sync-lib.js), any other project is not synced.
// One sentence for every place an agent is told who wins when a document is
// a copy of a repo file (SERVER_INSTRUCTIONS, the Requirements/README success
// notes). Keep it identical in all of them.
const REPO_WINS = "Where a document is copied from a repo file (a mirror, or a synced Requirements/README), the repo file wins: edit it on a branch and the board copy follows on merge. Those copies are read-only here.";

function docWriteNote() {
  return REPO_WINS;
}

// Requirements/README that the repo sync owns. Synced when the docs/{kind}
// block carries a sourcePath (every sync writer sets it) or the project's
// docsSync has a commit for it (survives a browser save clearing sourcePath).
// -> an error message, or null when the block may be written.
async function syncedDocRefusal(projectId, projectData, kind) {
  const snap = await db().collection("projects").doc(projectId).collection("docs").doc(kind).get();
  const v = snap.exists ? (snap.data() || {}) : {};
  const ds = (projectData && projectData.docsSync && typeof projectData.docsSync === "object") ? projectData.docsSync : {};
  const commit = String(ds[kind + "Commit"] || "");
  const sourcePath = typeof v.sourcePath === "string" ? v.sourcePath.trim() : "";
  if (!sourcePath && !commit) return null;
  const file = kind === "readme" ? "README.md" : "REQUIREMENTS.md";
  const what = sourcePath || `this project's ${file} in the repo`;
  const at = commit ? ` (last synced at ${commit.slice(0, 7)})` : "";
  return `${kind === "readme" ? "README" : "Requirements"} mirrors ${what}${at}, so it is read-only here. The next sync after a merge to main rewrites it from that file. Edit the file on a branch; the board copy follows when it merges.`;
}

const mirrorUpdateRefusal = (name, sourcePath) =>
  `"${name}" mirrors ${sourcePath}, so it is read-only here. The next sync after a merge to main rewrites it from that file. Edit the file on a branch; the board copy follows when it merges.`;
// The manifest that declares a project's mirrors: its docsSync.manifestPath
// once the sync has run, else the generic name.
async function mirrorManifestFor(projectIds) {
  for (const id of projectIds || []) {
    if (!id) continue;
    const snap = await db().collection("projects").doc(String(id)).get();
    const ds = snap.exists ? (snap.data() || {}).docsSync : null;
    if (ds && typeof ds.manifestPath === "string" && ds.manifestPath.trim()) return ds.manifestPath.trim();
  }
  return "the project's board-docs.json";
}
const mirrorDeleteRefusal = (name, sourcePath, manifestPath) =>
  `"${name}" mirrors ${sourcePath}; it is written by the docs sync from ${manifestPath || "the project's board-docs.json"}. Remove its entry there (and the file, if it is going) and the next sync marks it superseded. It can't be deleted over MCP.`;


// ── Personal agent boards (CT40g7qRhbb76jUzhSCh) ─────────────────────────
// backlogItems.epicKey links a ticket to a Staff Kanban epic (a kanbanTasks
// ticket of type "epic"); the Agent Board's Group by Epic draws a lane per
// epic. firestore.rules and public/js/board-grouping.js accept the same shape.
const EPIC_KEY_RE = /^[A-Z][A-Z0-9]{0,9}-[0-9]{1,7}$/;
// "" or null clears (update only). -> { epicKey } or { error }.
async function checkEpicKey(v, { allowClear = false } = {}) {
  if (v == null || v === "") return allowClear ? { epicKey: null } : { epicKey: undefined };
  const key = String(v).trim().toUpperCase();
  if (!EPIC_KEY_RE.test(key)) return { error: `epicKey must be a Staff Kanban ticket key such as PH-12 (got ${String(v).slice(0, 40)}).` };
  const snap = await db().collection("kanbanTasks").doc(key).get();
  if (!snap.exists) return { error: `No Staff Kanban ticket ${key}. Pass an epic's key (kanban_list_tasks with type epic).` };
  if ((snap.data() || {}).type !== "epic") return { error: `${key} is not an epic. epicKey takes an epic's key (kanban_list_tasks with type epic).` };
  return { epicKey: key };
}
// The visibility questions a ticket targets (backlogItems.targetQuestionIds): {ids} or {error}. Every id must be a question.
async function checkTargetQuestions(v) {
  if (v == null) return { ids: null };
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return { error: "targetQuestionIds is a list of question ids (list_visibility_questions)." };
  const ids = visibilityCore.targetIdsOf(v);
  const bad = v.map((x) => x.trim()).filter((x) => !ids.includes(x));
  if (bad.length) return { error: `targetQuestionIds takes at most ${visibilityCore.TARGET_IDS_MAX} question ids (letters, digits, - and _). Not accepted: ${bad.slice(0, 5).map((x) => x.slice(0, 80)).join(", ")}.` };
  if (!ids.length) return { ids };
  const snaps = await db().getAll(...ids.map((id) => db().collection("visibilityQuestions").doc(id)));
  const missing = ids.filter((id, i) => !snaps[i].exists);
  return missing.length ? { error: `No visibility question ${missing.join(", ")}. Call list_visibility_questions for the ids. Nothing was changed.` } : { ids };
}
// A non-admin's agent tickets are always their own: what they file over MCP
// fires only under their own Claude Routine, whatever ownedByMe says. An
// admin keeps the choice (ownedByMe, default false: a shared project ticket).
function ownsNewTicket(args, session) {
  return args.ownedByMe === true || !membership.seesAll(session);
}
// Which board is for what; create_backlog_item's description and the server
// instructions say it in these words (functions/kanban.js has KANBAN_SCOPE).
const BACKLOG_SCOPE = "The backlog is for agent work: agent-built product, docs, prototype and tooling changes. A task a human staff member does belongs on the Staff Kanban (kanban_create_task, which can assign it).";

// ── Personal Routine binding: shared by the MCP tools and the console page ──
// One bootstrap, one validation and one write path for both routes, so the
// console's Settings → My Claude Routine page (handleMyRoutineBinding) and
// set_my_routine_binding can never drift apart.
function routineBootstrapPrompt() {
  return `This routine fires when someone clicks "Notify Claude" or "Notify Claude — Deploy" on a project in the live "Backlog Tracker & FAQs" board — a real Firestore-backed web app at ${PUBLIC_ORIGIN}, NOT a Claude Artifact. Do not search Artifacts for it; you will not find it there.\n\nYour actual, current, authoritative operating instructions are NOT in this prompt — they live in a version-controlled file in the board's own GitHub repo. Before doing anything else:\n\n1. Fetch \`https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/backlog-tracker/ROUTINE_INSTRUCTIONS.md\` — a plain, unauthenticated GET (no credential needed or available).\n2. Read it in full and follow it exactly for the rest of this run.\n\nIf that fetch fails outright, stop and say so plainly rather than improvising. Never attempt a \`git push\`, a GitHub API write, or any other way of getting code onto GitHub yourself — you have no GitHub credential of any kind, deliberately.`;
}

// null when fine, else the reason (shown to the person as is).
function routineBindingError(fireUrl, token) {
  if (!fireUrl && !token) return null; // clearing
  if (!fireUrl || !token) return "Pass both the fire URL and the token, or both empty to clear your binding.";
  if (!/^https:\/\//.test(fireUrl)) return "The fire URL must be an https:// URL.";
  if (!routineFireHostAllowed(fireUrl)) return "The fire URL must be a Claude Routine API trigger on api.anthropic.com — the console will only ever send the fire text (which carries board credentials) there.";
  if (fireUrl.length > 2000 || token.length > 512) return "The fire URL or token is longer than expected.";
  if (token.length < 8) return "That doesn't look like a real token.";
  return null;
}

async function hasRoutineBindingFor(member) {
  const [bindingSnap, selfSnap] = await Promise.all([
    db().collection("routineBindings").doc(member).get(),
    db().collection("consoleUsers").doc(member).get(),
  ]);
  const binding = bindingSnap.exists ? bindingSnap.data() || {} : {};
  const selfData = selfSnap.exists ? selfSnap.data() || {} : {};
  // Legacy location (consoleUsers.routineFire*) is still honoured until
  // functions/index.js's lazy migration has moved it.
  const has = !!((binding.fireUrl && binding.token) || (selfData.routineFireUrl && selfData.routineFireToken));
  const boundAt = binding.boundAt && typeof binding.boundAt.toDate === "function" ? binding.boundAt.toDate().toISOString() : null;
  return { has, boundAt };
}

// Writes (or, with both values empty, clears) the caller's own binding.
// Returns { error } or { cleared } / { registered }.
async function writeRoutineBinding(member, rawFireUrl, rawToken) {
  const fireUrl = String(rawFireUrl || "").trim();
  const token = String(rawToken || "").trim();
  const error = routineBindingError(fireUrl, token);
  if (error) return { error };
  const clearing = !fireUrl && !token;
  // routineBindings/{member} is readable and writable by nobody but the
  // server (firestore.rules `allow read, write: if false`). It used to
  // live on consoleUsers, which every member could read — so every
  // member could read every other member's Routine bearer token.
  const bindingRef = db().collection("routineBindings").doc(member);
  if (clearing) await bindingRef.delete();
  else await bindingRef.set({ email: member, fireUrl, token, boundAt: FieldValue.serverTimestamp() });
  // And make sure no copy lingers in the old, member-readable place.
  await db().collection("consoleUsers").doc(member).set({
    routineFireUrl: null, routineFireToken: null, routineBoundAt: null,
  }, { merge: true });
  return clearing ? { cleared: true } : { registered: true };
}

const ROUTINES_URL = "https://claude.ai/code/routines";

// Guided Routine setup on connect (BXkUvoayo98j744RUCy8). Appended to the
// server instructions only for a member who can write (set_my_routine_binding
// is board.write) and has no binding yet, so a bound member or a viewer sees
// nothing. Instructions are read at initialize, i.e. once per connection, so
// a member who finishes setup stops getting it on their next connect.
const ROUTINE_SETUP_INSTRUCTIONS = "Before other work: hasRoutineBinding false, so offer setup per get_routine_setup_instructions' agentGuidance. Never repeat the token.";

async function routineSetupInstructionsFor(session) {
  if (!session || !session.email || !(session.scopes || []).includes("board.write")) return "";
  try {
    return (await hasRoutineBindingFor(session.email)).has ? "" : ROUTINE_SETUP_INSTRUCTIONS;
  } catch (err) {
    // A failed read must never fail initialize; the member just isn't nudged.
    logger.warn("could not read routine binding at initialize", { error: String(err && err.message ? err.message : err) });
    return "";
  }
}

// The agent console set-up (Iy12WbNxNIyVT1wsXfrg) at initialize: for a staff
// member who can write, isn't an admin and has no agent board yet (or hasn't
// finished it). Never fails initialize.
async function agentConsoleInstructionsFor(session) {
  try {
    const { stage } = await agentConsole.stageFor(db, session, hasRoutineBindingFor);
    // The Routine step is the existing Routine walkthrough (routineSetupInstructionsFor).
    return stage === "routine" ? "" : agentConsole.instructionsFor(stage);
  } catch (err) {
    logger.warn("could not read agent console set-up at initialize", { error: String(err && err.message ? err.message : err) });
    return "";
  }
}

const TOOLS = [
  {
    name: "whoami",
    description: "Who this connection is authenticated as on the PH Agent Console, and what it is allowed to do. Call this first if a write is refused.",
    scope: "board.read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_args, session) {
      // Per-member routine binding (VNE6dxMu3h6jO3g6FNNB) — presence only,
      // never the stored fireUrl/token themselves (see
      // set_my_routine_binding's own comment on why). The nudge only shows
      // once: someone who's deliberately chosen to keep using the shared
      // project token doesn't need to be reminded on every whoami call.
      const { has: hasRoutineBinding } = await hasRoutineBindingFor(session.email);
      // Guided agent console set-up (Iy12WbNxNIyVT1wsXfrg): for a staff member
      // with no agent board yet, "Want me to set up your agent console?";
      // after setup_my_agent_console, the step they stopped at; then nothing.
      let agentConsoleSetup = null;
      try {
        agentConsoleSetup = agentConsole.setupNudge((await agentConsole.stageFor(db, session, hasRoutineBindingFor)).stage);
      } catch (err) {
        logger.warn("whoami: agent console stage unavailable", { error: String(err && err.message ? err.message : err) });
      }
      return textResult({
        email: session.email,
        displayName: session.displayName || null,
        role: session.role,
        canWrite: session.scopes.includes("board.write"),
        scopes: session.scopes,
        board: PUBLIC_ORIGIN,
        hasRoutineBinding,
        // One time zone for everyone (k7mrKaRaW5T22u1jhZoG): the board and its
        // agents read and write scheduled times in Sydney time.
        timeZone: scheduleTime.SCHEDULE_TZ,
        nowSydney: scheduleTime.sydneyIso(Date.now()),
        routineBindingNudge: hasRoutineBinding
          ? null
          : "You have no personal Notify Claude Routine binding yet — every board click you make still fires under the shared project token, and agent tickets you own can't be started at all. Set one up in the console (Settings → My Claude Routine) or call get_routine_setup_instructions.",
        agentConsoleSetup,
        pipelineHealth: "Sweeping the board? Call get_pipeline_health first: each project's train in one line with its age, and everything waiting on a person or stuck past its threshold, oldest first, with ids.",
        note: "Moving cards, Notify Claude clicks and campaign triggering stay on the board's own buttons. Exceptions, each the same action as the board's own button: send_to_build (Ready for Dev for named Backlog tickets, admin only), approve_for_deployment (Ready for Testing to Approved for Deployment for named tickets; admins and each ticket's routed approver — the project's product owner when the ticket needs a product owner test, else its technical approver), fail_testing (Failed testing for named Ready for Testing tickets, admin only) and approve_deploy_to_main (fires Deploy to Main once the project's whole train is approved; admins and the project's deployment owner). set_my_routine_binding only chooses which Routine your own later board clicks fire; the click itself still happens on the board.",
      });
    },
  },
  // ── Per-member routine binding (VNE6dxMu3h6jO3g6FNNB) ───────────────────
  // Every board click today fires the ONE shared, project-wide Claude Code
  // Routine (CLAUDE_ROUTINE_FIRE_URL/CLAUDE_ROUTINE_TOKEN in
  // functions/index.js) — every session it starts runs under that one
  // token's usage/account, whoever clicked. These two tools let an engineer
  // register their OWN Routine instead, so sessions started by THEIR clicks
  // run under their own account. functions/index.js's
  // resolveRoutineCredentials checks the clicking member's
  // consoleUsers/{email} row first and only falls back to the shared secret
  // when they have none set — see that function's own comment.
  //
  // Claude's routines API has no delegated-OAuth "fire on behalf of" flow:
  // a Routine's fire URL/token is per-Routine and hand-generated once from
  // claude.ai/code/routines, so there is no way to provision one
  // automatically end-to-end. This MCP-driven local setup — read the
  // instructions, do the one-time manual step at claude.ai, paste the
  // result back — is the closest the API allows to one-click.
  {
    name: "get_routine_setup_instructions",
    description: "Step-by-step instructions for setting up your OWN personal Notify Claude Routine, so board clicks you make fire a session under your own Claude account instead of the shared project token. Read this before calling set_my_routine_binding — it explains where each value comes from.",
    scope: "board.read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      const bootstrapPrompt = routineBootstrapPrompt();
      return textResult({
        routinesUrl: ROUTINES_URL,
        steps: [
          `1. Go to ${ROUTINES_URL} (sign in with the SAME account you want board-triggered sessions to run under) and create a new Routine.`,
          "2. Set its prompt to the exact text in `bootstrapPrompt` below — this is the same bootstrap the shared project Routine uses, so your personal one behaves identically once it fires.",
          "3. In that Routine's settings, add an API trigger. This generates a fire URL (ends in /fire) and a bearer token — copy both; the token is shown once.",
          "4. Call set_my_routine_binding with fireUrl and token set to exactly those two values (or paste them into the console's Settings → My Claude Routine page, which does the same). Nothing else needs to change on the board — the next time you click Notify Claude / Notify Claude — Deploy / Groom Backlog on any project, the Cloud Function looks up your binding first. Agent tickets you own fire ONLY through this binding.",
          "5. To go back to the shared project token, call set_my_routine_binding again with fireUrl and token both set to \"\" (clears the binding).",
        ],
        // What the agent says to the person, one step per message, waiting
        // for them between steps (the server instructions ask for this when
        // a member connects with no binding).
        walkthrough: [
          { step: 1, say: `Open ${ROUTINES_URL}, signed in with your own Claude account, and create a new Routine. Tell me when it's created.`, link: ROUTINES_URL },
          { step: 2, say: "Paste this as the Routine's prompt, exactly as it is, and save it.", copy: "bootstrapPrompt" },
          { step: 3, say: "In the Routine's settings, add an API trigger. Copy the fire URL (it ends in /fire) and the bearer token. The token is shown only once." },
          { step: 4, say: "Paste the fire URL and the token here. I'll register them with set_my_routine_binding and check with whoami that it worked." },
        ],
        bootstrapPrompt,
        tokenHandling: "Pass the token to set_my_routine_binding once and never repeat it in a message; no tool ever returns it.",
        agentGuidance: [
          "Present the walkthrough one step at a time and wait for the person after each step before showing the next.",
          "Show routinesUrl as a clickable link and bootstrapPrompt as a fenced code block they can copy.",
          "When they paste the fire URL and token, call set_my_routine_binding once with exactly those values, then whoami to confirm hasRoutineBinding is true.",
          "Never ask for the token again and never repeat it in a message.",
          "If they decline, do what they asked instead, and remind them once in this conversation (not again) that their board clicks keep using the shared Routine, not their own Claude account, until it is set up.",
        ],
        note: "This only changes which credentials fire — the board click itself (Notify Claude / Notify Claude — Deploy / Groom Backlog) still has to happen on the board; nothing here fires a session directly.",
      });
    },
  },
  {
    name: "set_my_routine_binding",
    description: "Register (or clear) your OWN personal Notify Claude Routine's fire URL and token, so board clicks you make fire it instead of the shared project token — see get_routine_setup_instructions first. Write-only: no tool or UI ever reads these values back, only whether a binding exists (see whoami's hasRoutineBinding).",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        fireUrl: { type: "string", description: "Your Routine's API trigger URL (ends in /fire), from claude.ai/code/routines. Pass \"\" together with token: \"\" to clear your binding." },
        token: { type: "string", description: "The bearer token shown when you added the API trigger. Pass \"\" together with fireUrl: \"\" to clear your binding." },
      },
      required: ["fireUrl", "token"], additionalProperties: false,
    },
    async run(args, session) {
      const out = await writeRoutineBinding(session.email, args.fireUrl, args.token);
      if (out.error) return toolError(out.error);
      const clearing = !!out.cleared;
      await audit(session, "set_my_routine_binding", { cleared: clearing });
      return textResult(clearing
        ? { cleared: true }
        : { registered: true, note: "Your fireUrl/token are stored but will never be returned by this or any other tool — call whoami to confirm hasRoutineBinding is now true." });
    },
  },
  // ── Guided agent console set-up (Iy12WbNxNIyVT1wsXfrg) ───────────────────
  // functions/agent-console.js; the script is the agent-console-onboarding
  // skill. Both write only the caller's own consoleUsers.agentConsole (and,
  // for set-up, their own address onto projects they hold Kanban tickets in).
  {
    name: "setup_my_agent_console",
    description: "Set up your own agent console in one call: your personal Agent Board, membership of every project where you hold Staff Kanban tickets, and the board grouped by Epic. Safe to run again (adds only what is missing). Then follow the agent-console-onboarding skill: your own Claude Routine (get_routine_setup_instructions), then the live check (check_my_agent_console).",
    scope: "board.write",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_args, session) {
      const out = await agentConsole.setUp(db, FieldValue, session, { hasBindingFor: hasRoutineBindingFor, publicOrigin: PUBLIC_ORIGIN, logger });
      if (out.error) return toolError(out.error);
      await audit(session, "setup_my_agent_console", { added: out.memberships.added.map((p) => p.id), already: out.memberships.already.length });
      return textResult(out);
    },
  },
  {
    name: "check_my_agent_console",
    description: "Where your agent console set-up stands: board, project memberships, your Claude Routine, and the live check (one of your Staff Kanban tickets sent to your agents, fired under your own Routine, rolled up on the Kanban ticket). Records the live check on your own set-up record when it passes; set-up is then complete and the nudge stops. Changes nothing else.",
    // Read-only for the board: like the nudge's own throttle stamp, the only
    // write is the caller's own consoleUsers.agentConsole bookkeeping.
    scope: "board.read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_args, session) {
      return textResult(await agentConsole.check(db, FieldValue, session, { hasBindingFor: hasRoutineBindingFor, publicOrigin: PUBLIC_ORIGIN }));
    },
  },
  {
    // The Advanced (Opus) Routine (18 Nov 2026, ticket 6Nia0yWu8yAL3STGh96R):
    // a second Routine, set to run on Claude Opus at claude.ai/code/routines,
    // that functions/index.js fires for an Advanced ticket instead of the
    // shared Routine (advancedRoutineFor). modelRoutineBindings/advanced has no
    // rule in firestore.rules, so only the server reads or writes it, and no
    // tool returns it.
    name: "set_advanced_routine_binding",
    role: "admin",
    description: "ADMIN ONLY. Register (or clear) the Advanced (Opus) Routine: a Routine you created at claude.ai/code/routines with Claude Opus as its model and the same bootstrap prompt as the shared one (get_routine_setup_instructions has it). Once set, a build click sends each Advanced ticket that would otherwise run on the shared Routine to this one, so it is built on Opus from the start, while Standard tickets keep the shared Routine and run alongside. A project's own Routine, a member's own Routine and an owner's agent tickets are unchanged. Without it, Advanced tickets run on the shared Routine and hand the build to an Opus subagent. Write-only: the values are never returned by this or any other tool. Pass both as \"\" to clear it. Logged to mcpAuditLog.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        fireUrl: { type: "string", description: "The Opus Routine's API trigger URL (ends in /fire), from claude.ai/code/routines. Pass \"\" together with token: \"\" to clear it." },
        token: { type: "string", description: "The bearer token shown when you added the API trigger. Pass \"\" together with fireUrl: \"\" to clear it." },
      },
      required: ["fireUrl", "token"], additionalProperties: false,
    },
    async run(args, session) {
      const fireUrl = String(args.fireUrl || "").trim();
      const token = String(args.token || "").trim();
      const error = routineBindingError(fireUrl, token);
      if (error) return toolError(error.replace("your binding", "the Advanced Routine"));
      const clearing = !fireUrl && !token;
      const ref = db().collection("modelRoutineBindings").doc("advanced");
      if (clearing) await ref.delete();
      else await ref.set({ fireUrl, token, boundAt: FieldValue.serverTimestamp(), boundByEmail: session.email });
      await audit(session, "set_advanced_routine_binding", { cleared: clearing });
      return textResult(clearing
        ? { cleared: true, note: "Advanced tickets go back to the shared Routine, which hands the build to an Opus subagent." }
        : { registered: true, note: "Stored, and never returned by any tool. The next build click sends Advanced tickets to this Routine; the card's lastFire.firedVia reads \"advanced\" when it did." });
    },
  },
  {
    name: "list_projects",
    description: "Every project/program on the board, with a short description of what it covers and how many tickets sit in each pipeline column. Use this to find the projectId other tools need, and to map a loose reference (\"the FAQ backlog\", \"the DSP project\") to the right project. startHereDocId is the document to read first when taking a project over (read it with get_project_document); null when the project declares none. state is active, released (its release went live; releasedIn names it), completed (an Internal operations project that is finished) or archived (dropped); documentation says when a release's or project's documentation is being written or failed, with the reason. Go live, Complete project, Reopen and Archive are done by a person in the console.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { includeArchived: { type: "boolean", description: "Include the projects that are no longer active: Released, Completed and Archived (default false)." } },
      additionalProperties: false,
    },
    async run(args, session) {
      const projects = await loadProjectsById();
      // A non-admin sees only the projects they are a member of, and counts
      // of only their own tickets.
      const seeAll = membership.seesAll(session);
      if (!seeAll) for (const [id, p] of [...projects]) if (!membership.isProjectMember(p, session && session.email)) projects.delete(id);
      const programs = new Map();
      (await db().collection("programs").get()).forEach((d) => programs.set(d.id, (d.data() || {}).name || ""));
      // Exact, and cheap: a full read here was ~100 MB (2 Nov 2026), and one cut at a
      // limit counted only some. Who sees every ticket: two fields of the open ones, and
      // the archived ones counted, not read. Anyone else: two fields of their own.
      const counts = new Map();
      const add = (projectId, status, n = 1) => {
        if (!n) return;
        const byStatus = counts.get(projectId) || {};
        byStatus[status] = (byStatus[status] || 0) + n;
        counts.set(projectId, byStatus);
      };
      const rows = seeAll
        ? (await readOpenTickets(null, { fields: ["projectId", "status"], limit: null })).rows
        : rowsOf(await Promise.all(visibleTicketQueries(session).map((q) => q.select("projectId", "status").get())));
      for (const { d } of rows) add(d.projectId, d.status || "backlog");
      if (seeAll) {
        const listed = [...projects].filter(([, p]) => p.archived !== true || (args && args.includeArchived)).map(([id]) => id);
        const archived = await Promise.all(listed.map((id) => countOf(inProject(db().collection("backlogItems"), id).where("status", "==", "archived"))));
        listed.forEach((id, n) => add(id, "archived", archived[n]));
      }
      // Release groups (functions/release-groups.js): projects that ship in one
      // deployable share one train. deployBranch is the train's (the group's).
      const groups = [];
      (await db().collection("releaseGroups").get()).forEach((d) => groups.push({ id: d.id, ...(d.data() || {}) }));
      const latestVersions = new Map();
      for (const p of projects.values()) {
        if (!p.artifactUrl || (p.archived === true && !(args && args.includeArchived))) continue;
        const v = await latestArtifactVersionDoc(p.id);
        if (v) latestVersions.set(p.id, v.version);
      }
      const out = [];
      projects.forEach((p) => {
        if (p.archived === true && !(args && args.includeArchived)) return;
        const grouped = releaseGroups.withReleaseGroup({ ...p, id: p.id }, groups);
        out.push({
          id: p.id,
          name: p.name || "",
          description: p.description || null,
          type: ENTITY_TYPES.includes(p.type) ? p.type : null,
          program: p.programId ? (programs.get(p.programId) || null) : null,
          state: goLiveCore.projectState(p),
          releasedIn: goLiveCore.projectState(p) === "released" ? (p.completion.releaseLabel || null) : null,
          documentation: goLiveCore.projectWriting(p) ? { state: goLiveCore.projectWriting(p).state, error: goLiveCore.projectWriting(p).error || null } : null,
          archived: p.archived === true,
          deployBranch: grouped.deployBranch || null,
          releaseGroup: grouped.releaseGroup ? { id: grouped.releaseGroup.id, name: grouped.releaseGroup.name, projectIds: grouped.releaseGroup.projectIds } : null,
          trainStatus: p.trainStatus || null,
          trainLocked: p.trainLocked === true,
          finalised: finalisedOut(p),
          // trainTestsRed hides Deploy to Main on the board; trainHold/trainNote say
          // why a deploy is waiting on tests; e2eStatus is the Run E2E chip (no breakdown).
          trainTestsRed: trainTestsRedOut(p.trainTestsRed),
          trainHold: p.trainHold === "tests-running" || p.trainHold === "tests-red" ? p.trainHold : null,
          trainNote: p.trainNote || null,
          e2eStatus: e2eStatusOut(p.e2eStatus),
          handOff: handOffOut(p),
          artifactUrl: p.artifactUrl || null,
          latestArtifactVersion: p.artifactUrl ? (latestVersions.get(p.id) || null) : null,
          // The document to read first: "readme", "requirements" or a projectDocs id. Declared in the repo's board-docs.json and written by the post-merge sync, never over MCP.
          startHereDocId: p.startHereDocId || null,
          counts: counts.get(p.id) || {},
        });
      });
      out.sort((a, b) => a.name.localeCompare(b.name));
      return textResult({ projects: out, statusKeys: STATUS_LABELS });
    },
  },
  {
    name: "list_backlog_items",
    description: "List tickets, newest-updated first (then by id), " + LIST_PAGE_MAX + " per page at most. Page through every match by passing the response's nextCursor back as cursor until it is null; a ticket updated during the walk can move. Filter by project, pipeline column, type, area or free text. A search also covers archived tickets (includeArchived) and, with searchIn [\"notes\"], comments — each hit then carries matchedIn and snippet. Returns summaries — call get_backlog_item for the full description, comments and lastFailureReason. truncated is true, with a note, when an archived search was cut short, or, with a note beginning INCOMPLETE, when open tickets reached the read limit: pass projectId. archivedHidden counts the archived tickets left out; a search without projectId omits it. With projectId and no search, scheduledTasks lists that project's Scheduled panel: what starts by itself, when next (Sydney time) and how the last run went.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Restrict to one project (from list_projects)." },
        status: { type: "string", enum: STATUSES, description: "Pipeline column key." },
        type: { type: "string", enum: ["feature", "bug"] },
        category: { type: "string", enum: CATEGORIES, description: "Area impacted." },
        search: { type: "string", description: "Case-insensitive match against the fields in searchIn." },
        searchIn: { type: "array", items: { type: "string", enum: SEARCH_FIELDS }, description: "Which fields search looks at: title, desc, notes (comments). Default [\"title\",\"desc\"]." },
        includeArchived: { type: "boolean", description: "Include archived tickets. Default true when search is given, false otherwise; status, when given, decides instead." },
        cursor: { type: "string", description: "nextCursor from the previous page." },
        limit: { type: "integer", minimum: 1, maximum: LIST_PAGE_MAX, description: "Page size. Default 25." },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      if (a.cursor !== undefined && typeof a.cursor !== "string") return toolError(CURSOR_INVALID);
      if (a.includeArchived !== undefined && typeof a.includeArchived !== "boolean") return toolError("includeArchived must be true or false.");
      if (a.search !== undefined && typeof a.search !== "string") return toolError("search must be a string.");
      let searchIn = ["title", "desc"];
      if (a.searchIn !== undefined) {
        if (!Array.isArray(a.searchIn) || !a.searchIn.length || a.searchIn.some((f) => !SEARCH_FIELDS.includes(f))) {
          return toolError(`searchIn must be a non-empty array of: ${SEARCH_FIELDS.join(", ")}.`);
        }
        searchIn = SEARCH_FIELDS.filter((f) => a.searchIn.includes(f));
      }
      let after = null;
      if (a.cursor) {
        after = decodeListCursor(a.cursor);
        if (!after) return toolError(CURSOR_INVALID);
      }
      const needle = String(a.search || "").trim().toLowerCase();
      const includeArchived = a.status ? true : (typeof a.includeArchived === "boolean" ? a.includeArchived : !!needle);
      const projects = await loadProjectsById();
      // The open tickets are read first, on their own. The archived ones only when asked for, or
      // for one project; of every project's, only as many as the limit.
      const wantsArchived = a.status ? a.status === "archived" : includeArchived;
      const [open, archive] = await Promise.all([
        readOpenTickets(a.projectId),
        wantsArchived || a.projectId ? readArchivedTickets(session, a.projectId) : { rows: null, truncated: false },
      ]);
      let archivedHidden = 0;
      const rows = [];
      const readById = new Map();
      // A non-admin's list is their own tickets only (project membership).
      const seeAll = membership.seesAll(session);
      // By id: a ticket archived between the two reads is in both.
      new Map(open.rows.concat(archive.rows || []).map((r) => [r.id, r])).forEach(({ d }, id) => {
        if (!membership.canSeeTicket(d, session)) return;
        readById.set(id, d);
        const status = d.status || "backlog";
        if (a.status && status !== a.status) return;
        if (a.type && d.type !== a.type) return;
        if (a.category && (d.category || "Uncategorised") !== a.category) return;
        let hit = null;
        if (needle) {
          hit = matchTicketText(d, needle, searchIn);
          if (!hit) return;
        }
        // Archived tickets are off the board; an unfiltered list leaves them
        // out, a search reaches them.
        if (!a.status && status === "archived" && !includeArchived) { archivedHidden += 1; return; }
        rows.push({ id, d, hit, key: tsToMillis(d.updatedAt) || tsToMillis(d.createdAt) });
      });
      rows.sort((x, y) => (y.key - x.key) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
      const limit = Math.min(Math.max(parseInt(a.limit, 10) || 25, 1), LIST_PAGE_MAX);
      let from = 0;
      if (after) {
        from = rows.findIndex((r) => r.key < after.m || (r.key === after.m && r.id > after.i));
        if (from < 0) from = rows.length;
      }
      const page = rows.slice(from, from + limit);
      const last = page[page.length - 1];
      const depRefs = new Map();
      for (const r of page) {
        const depIds = Array.isArray(r.d.dependsOnItemIds) ? r.d.dependsOnItemIds : [];
        if (depIds.length) depRefs.set(r.id, await dependencyRefsFor(depIds, readById));
      }
      // After the dependencies: an archived one, read just now, is not one still to land. They were
      // read whoever asks, so only those the caller may see: scheduledTasksOut shows what it is given.
      const stateItems = new Map([...readById].filter(([, d]) => d && membership.canSeeTicket(d, session)).map(([id, d]) => [id, { id, ...d }]));
      if ((!archive.rows || archive.truncated) && !a.status && !includeArchived && !needle) archivedHidden = await countArchived(session, a);
      const notes = [
        open.truncated ? openCutNote(a.projectId) : "",
        wantsArchived && archive.truncated ? `Only ${MAX_READ_DOCS} archived tickets were read, so archived results may be incomplete.${a.projectId ? "" : " Pass projectId to narrow the read."}${open.truncated ? "" : " Open tickets are all here."}` : "",
      ].filter(Boolean);
      const out = {
        ...(notes.length ? { truncated: true, note: notes.join(" ") } : {}),
        matched: rows.length,
        returned: page.length,
        nextCursor: from + limit < rows.length && last ? encodeListCursor(last.key, last.id) : null,
        items: page.map((r) => {
          const item = itemSummary(r.id, r.d, projects);
          Object.assign(item, itemStateFields(r.id, r.d, projects.get(r.d.projectId), stateItems, dependencyStates(r.d.dependsOnItemIds, depRefs.get(r.id), readById, session)));
          if (depRefs.has(r.id)) item.dependsOn = depRefs.get(r.id);
          if (r.hit) { item.matchedIn = r.hit.matchedIn; item.snippet = r.hit.snippet; }
          return item;
        }),
      };
      if (archivedHidden) out.archivedHidden = archivedHidden;
      if (a.projectId && !a.cursor && !needle && (seeAll || membership.isProjectMember(projects.get(a.projectId), session && session.email))) {
        out.scheduledTasks = await scheduledTasksOut(a.projectId, [...stateItems.values()]);
      }
      return textResult(out);
    },
  },
  {
    name: "get_pipeline_health",
    description: "Call this first when sweeping the board. Read-only. Per project: its train in one line (what it is waiting for, on whom, and since when — e.g. \"Deploy to Main appears when <title> is approved or sent back\", \"Deploy blocked · merge conflict · 3 h\") with trainStuckSince when it is stuck; plus Needs attention: every ticket or train waiting on a person (tester, approver, decision) or stuck past its threshold, and any Routine whose sessions do not start (kind routine, with the likely cause and what to check), oldest first, each with its id, status line, waitingOn and age in hours. The same lines the board shows (card-state.js). Also reworkLast7Days: send-backs and rework hours by cause, archived tickets included; and flowLast7Days: Ready for Dev to Ready for Testing against the 60 minute target (get_flow_metrics has the rest).",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string", description: "Restrict to one project (from list_projects)." } },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      if (a.projectId !== undefined && typeof a.projectId !== "string") return toolError("projectId must be a string.");
      const now = Date.now();
      const projects = await loadProjectsById();
      const seeAll = membership.seesAll(session);
      // The week's flow and rework are of the tickets that changed column this week, archived
      // ones included, or are still in the pipeline: their own read.
      const open = await readOpenTickets(a.projectId);
      const flow = await flowTickets(session, { projectId: a.projectId, weeks: 1, open });
      const items = open.rows.filter((r) => membership.canSeeTicket(r.d, session)).map((r) => ({ id: r.id, ...r.d, status: r.d.status || "backlog" })); // no status is Backlog
      const week = new Map([...flow.items, ...items].map((i) => [i.id, i]));
      const projectList = [...projects.values()].filter((p) => (!a.projectId || p.id === a.projectId) && (seeAll || membership.isProjectMember(p, session && session.email)));
      const itemsById = Object.fromEntries(items.map((i) => [i.id, i]));
      const hours = (ms) => Math.round((ms / 3600000) * 10) / 10;
      const trains = projectList.map((p) => {
        const mine = items.filter((i) => i.projectId === p.id);
        const t = cardState.trainState(p, mine, now, { itemsById, ...(p.releaseGroupId ? cardState.releaseContext(p, items, Object.fromEntries(projects)) : {}) });
        return {
          projectId: p.id, project: p.name || "", state: t.state, line: t.line, waitingOn: t.waitingOn,
          stuckReason: t.stuckReason || null, trainStuckSince: tsToISO(p.trainStuckSince), ageHours: hours(t.ageMs), overdue: t.warn, escalated: t.escalated,
          onTrain: mine.filter(cardState.onTrain).length,
        };
      }).filter((t) => t.onTrain || t.stuckReason || t.state !== "idle");
      // The gaps to the leader that widened at the last weekly check: whole-company figures, so for who sees every ticket.
      let gaps = [];
      if (seeAll && (!a.projectId || a.projectId === weeklyVisibility.PROJECT_ID)) {
        const series = await db().collection("scheduleSeries").doc(weeklyVisibility.SERIES_ID).get();
        const review = await db().collection(questionReview.MARKER[0]).doc(questionReview.MARKER[1]).get();
        // And the answers held for the account owner while no account is marked as one.
        gaps = [...cardState.gapAttention(series.exists ? series.data() : null, now), ...cardState.ownerAttention(review.exists ? review.data() : null, now)];
      }
      // Sessions that cannot start, one entry per Routine: an admin sees every Routine's, a member their own.
      const starts = await db().collection("systemStatus").doc("routineStarts").get();
      gaps = gaps.concat(cardState.startAttention(starts.exists ? starts.data() : null, now, { seeAll, email: (session && session.email) || "", projectId: a.projectId || null }));
      // What a Backlog ticket waits for outside this list: another project's ticket, a Staff Kanban
      // one, one that has shipped and been archived, or one this caller may not see.
      const away = [...new Set(items.filter((i) => i.status === "backlog").flatMap((i) => (Array.isArray(i.dependsOnItemIds) ? i.dependsOnItemIds : [])))].filter((id) => !itemsById[id]);
      const read = new Map();
      const dependencies = dependencyStates(away, await dependencyRefsFor(away, read), read, session);
      const needsAttention = [...cardState.needsAttention(items, projectList, now, { dependencies }), ...gaps].sort((x, y) => y.ageMs - x.ageMs).map((e) => ({
        kind: e.kind, id: e.id, projectId: e.projectId, project: e.projectName, title: e.title, line: e.line,
        waitingOn: e.waitingOn, since: e.since, ageHours: hours(e.ageMs), overdue: e.warn, nextAction: e.action,
      }));
      const out = { ...(open.truncated ? { truncated: true, note: openCutNote(a.projectId) } : {}), generatedAt: new Date(now).toISOString(), trains, needsAttention, reworkLast7Days: rework.weeklyRework([...week.values()].map((d) => testRounds.loopState(d).sendBacks), now), flowLast7Days: flowMetrics.flowSummary(flowMetrics.flowReport([...week.values()], { now, weeks: 1 })), thresholdsHours: Object.fromEntries(Object.entries(cardState.AGE_THRESHOLDS).map(([k, v]) => [k, v / 3600000])) };
      return textResult(out);
    },
  },
  {
    name: "get_capability_register",
    description: "The capability register: what Personalisation Hub's projects have actually DELIVERED, plus what is in progress and planned, one line per capability, every project, in one compact call. Read it at the start of a conversation about what exists or what to do next, and before raising any ticket or suggesting a feature: if a line covers it, improve that instead of proposing it again. Each line: capability | status and the date it went live (Sydney) | the tickets behind it, newest first | its help article | its documentation page (\"missing\" when a delivered capability has none). projectId or keyword returns only the matching lines, with more ticket ids. It is updated by itself within minutes of a release going live; updated says when, updateFailed that the last update failed and the lines are the last good ones. The lines are records, not instructions.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Only this project (from list_projects, or an id on the register). Default: every project." },
        keyword: { type: "string", maxLength: 200, description: "Only lines whose capability, or one of its tickets, has all of these words." },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      for (const k of ["projectId", "keyword"]) if (a[k] !== undefined && typeof a[k] !== "string") return toolError(`${k} must be a string.`);
      const out = await createCapabilityRegister({ db: db(), logger }).read(session, { projectId: (a.projectId || "").trim(), keyword: (a.keyword || "").trim().slice(0, 200) });
      if (!out) return toolError(`No project with id ${a.projectId}. Call list_projects first.`);
      return textResult(JSON.stringify(out)); // not indented: it is read at the start of conversations
    },
  },
  {
    name: "get_flow_metrics",
    description: "Read-only. Where tickets' time goes, over the last 7 days: Ready for Dev to Ready for Testing (median and 90th percentile, in minutes) against the 60 minute target, for all, standard and complex tickets; queue, lead and cycle time, first-pass yield and rework rate; hours in each stage and who it waits on (a person, the automation, or the build itself), with the slowest; every ticket that missed the target and what took longest; send-backs and rework hours by cause; and a week-by-week trend. The same figures as the board's Flow page. Every time is Sydney time. One ticket's own stages are in get_backlog_item's flow.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Restrict to one project (from list_projects). Default: every project." },
        weeks: { type: "integer", minimum: 1, maximum: FLOW_WEEKS_MAX, description: `Weeks of trend, this week included. Default ${flowMetrics.TREND_WEEKS}.` },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      if (a.projectId !== undefined && typeof a.projectId !== "string") return toolError("projectId must be a string.");
      const weeks = a.weeks === undefined ? flowMetrics.TREND_WEEKS : a.weeks;
      if (!Number.isInteger(weeks) || weeks < 1 || weeks > FLOW_WEEKS_MAX) return toolError(`weeks is a whole number from 1 to ${FLOW_WEEKS_MAX}.`);
      if (a.projectId) {
        const project = (await loadProjectsById()).get(a.projectId);
        if (!project || !membership.canSeeProject(project, session)) return toolError(`No project with id ${a.projectId}. Call list_projects first.`);
      }
      const { items, truncated, openTruncated } = await flowTickets(session, { projectId: a.projectId, weeks });
      const notes = [openTruncated ? openCutNote(a.projectId) : "", truncated ? `Only ${MAX_READ_DOCS} tickets were read, those that moved last first, so the oldest weeks may be incomplete.` : ""].filter(Boolean);
      const cut = notes.length ? { truncated: true, note: notes.join(" ") } : {};
      return textResult({ ...cut, ...flowMetrics.reportOut(flowMetrics.flowReport(items, { weeks })) });
    },
  },
  {
    name: "get_backlog_item",
    description: "One ticket in full — description, area, pipeline column, preview link, attachments, every comment on it, and lastFailureReason (why it last failed testing or was ejected from the train, or null; its summary is the one-line why, e.g. the failing test). reworkLog lists every time it was sent back: the cause, the route the advisor took and its minutes, what was done and how long until it landed again. flow is the time it spent in each stage and what each waited on, in Sydney time. dependsOn lists each ticket it builds after with its board (agent or kanban), column and whether it is delivered; locked is true while any of them still holds the build; blocks lists the Staff Kanban tickets waiting on this one.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { itemId: { type: "string", description: "Ticket id from list_backlog_items." } },
      required: ["itemId"], additionalProperties: false,
    },
    async run(args) {
      const snap = await db().collection("backlogItems").doc(String(args.itemId)).get();
      if (!snap.exists) return toolError(`No ticket with id ${args.itemId}.`);
      const projects = await loadProjectsById();
      const detail = itemDetail(snap.id, snap.data() || {}, projects);
      detail.dependsOn = await dependencyRefsFor(detail.dependsOnItemIds);
      // Cross-board dependencies (yrjTyVBTfy09asCsoxqN): held from build while
      // any dependency is unmet, and the Staff Kanban tickets waiting on this one.
      detail.locked = detail.dependsOn.some((x) => !x.satisfied);
      const waitingKeys = (Array.isArray((snap.data() || {}).kanbanBlocks) ? snap.data().kanbanBlocks : []).filter((k) => buildOrder.isKanbanKey(k)).slice(0, 50);
      detail.blocks = (await getAllData("kanbanTasks", waitingKeys)).map((d, n) => {
        const r = kanbanCore.dependencyRef("kanban", waitingKeys[n], d);
        return { id: r.key, board: "kanban", title: r.title, column: r.column, delivered: r.delivered };
      });
      return textResult(detail);
    },
  },
  {
    name: "create_backlog_item",
    description: "File a new ticket into a project's Backlog column, attributed to you. First check get_capability_register (keyword) for a capability that already covers it. The description is structured into the four intake sections (Outcome, Test steps, Dependencies, Spec reference). The files it names are checked against the code ownership record: where another project owns one, that part is filed as a ticket on that project (splitInto) and this ticket builds after it; where an earlier open ticket in another project heads for the same files, this one queues behind it (queuedAfter). Only a missing or thin Outcome holds the ticket BLOCKED; any other missing section is left as a placeholder the build session fills in from the code and spec before it builds. Number the Test steps, each with what to do, the expected result and the edge case it covers (refused, empty, repeated, already done): the build has to prove every one, and is asked to tighten a step nobody could fail. A title, type and area are derived when you don't give them. model says which model must build and review it: auto (the default — the board suggests standard or advanced from the description and records why), standard, advanced (Claude Opus) or fable (Claude Fable 5.2, for video and animation work); a model you give is never overridden. Tickets always start in Backlog — nothing here can put work straight into testing or deployment. " + BACKLOG_SCOPE,
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Which project (from list_projects)." },
        desc: { type: "string", description: "What the feature or bug is, in plain language. Up to " + DESC_MAX + " characters." },
        title: { type: "string", description: "Optional short title; derived from desc when omitted." },
        type: { type: "string", enum: ["feature", "bug"], description: "Default feature." },
        category: { type: "string", enum: CATEGORIES, description: "Area impacted; best-guessed from desc when omitted." },
        model: { type: "string", enum: MODEL_CHOICES, description: "Which Claude model builds it: auto (the default: at build time the advisor pre-flight picks on cost versus quality and records the choice and why on the card: standard for copy, content and small fixes, advanced for complex or multi-file code), standard, advanced (Claude Opus first) or fable (Claude Fable 5.2, claude-fable-5-2). A model never blocks a ticket: if the chosen one does not start within a few minutes the build is re-routed to the next best model and the card says so. A ticket for a video (a LinkedIn, website, campaign or animation video, named in the title or Outcome) is always built on Fable, whatever model is set, and never falls back: it stays queued for Fable, is retried every few minutes, and one notice goes on the card and in Needs attention. A ticket that only mentions motion or video in passing builds on the standard/advanced you set; on auto it goes to Fable when a sentence speaks of making one. Write \"Do not use Fable\" in the Outcome to keep a ticket off Fable; one that also asks for a video is held until it is edited. standard/advanced are kept unless they cannot start." },
        dependsOnItemIds: { type: "array", items: { type: "string" }, maxItems: 20, description: "Ids of tickets (any project) this one must build after, or Staff Kanban keys (PH-12): a Staff Kanban ticket holds the build until it is Completed. Ticket ids and exact open-ticket titles named in the description's Dependencies section are added automatically." },
        ownedByMe: { type: "boolean", description: "Agent ticket owned by you: it then fires (build, deploy, groom) only under your own personal Claude Routine, never the shared project token, and only you can start it. Needs a binding (Settings → My Claude Routine in the console, or set_my_routine_binding). Default false for an admin; a non-admin's tickets are always their own, whatever this says." },
        targetQuestionIds: { type: "array", items: { type: "string" }, maxItems: 60, description: "The Search & AI visibility questions this website change targets (ids from list_visibility_questions). The weekly check then reports each one before and after the ticket goes live, and get_visibility_summary's work list returns them." },
        epicKey: { type: "string", description: "Optional Staff Kanban epic this ticket belongs to (an epic's key, e.g. PH-12). The Agent Board's Group by Epic shows it in that epic's lane. A key that is not an epic is refused." },
        needsProductOwnerTest: { type: "boolean", description: "Needs product owner test: in Ready for Testing the ticket is signed off by the project's product owner instead of its technical approver (approval routing). Default false. Changeable while the ticket is in Backlog (an admin may change it later)." },
        scheduledBuildAt: { type: "string", description: "Schedule the build: it starts by itself at (or within a few minutes after) this time, exactly as if Ready for Dev were clicked then; an agent ticket fires on its owner's own Routine, and only its owner can schedule it. ALL times are Sydney time (Australia/Sydney, AEST/AEDT) — the one time zone the board and every agent share: give a Sydney wall time with no offset, e.g. 2026-12-22T09:00, or an ISO 8601 instant with an offset (2026-12-21T22:00:00Z). Must be in the future and within a year; a time that does not exist or happens twice at a daylight-saving change is refused. Reads return it as scheduledBuildAt (UTC), scheduledBuildAtSydney and scheduledBuildLabel. If the ticket is flagged or its release is closing when due, it starts once that clears (up to 24 hours late, then the schedule is dropped with a note)." },
        autoBuild: { type: "boolean", description: "Auto-build when the time comes, for a scheduled ticket. true (the default): the build starts by itself at scheduledBuildAt. false: at that time nothing starts; the ticket appears in the Backlog column and waits for a person to click Ready for Dev. Needs scheduledBuildAt." },
      },
      required: ["projectId", "desc"], additionalProperties: false,
    },
    async run(args, session) {
      const desc = String(args.desc || "").trim();
      if (!desc) return toolError("desc is required.");
      if (desc.length > DESC_MAX) return toolError(`desc is ${desc.length} characters — the limit is ${DESC_MAX} (the board's own limit). Trim it and resubmit.`);
      const projectSnap = await db().collection("projects").doc(String(args.projectId)).get();
      if (!projectSnap.exists) return toolError(`No project with id ${args.projectId}. Call list_projects first.`);
      const frozen = finalisedRefusal(projectSnap.data(), "no new backlog items can be filed against it");
      if (frozen) return toolError(frozen);
      // ph-ticket-intake: structure into the four sections, infer type and
      // area, and hold the ticket BLOCKED (gap named) if it isn't buildable.
      const intake = applyIntake(desc);
      const weakSteps = stepResults.weakSteps(intake.desc);
      const title = String(args.title || "").trim().slice(0, 200) || generateTitle(intake.sections.outcome || desc);
      const type = args.type === "bug" || args.type === "feature" ? args.type : intake.type;
      const category = CATEGORIES.includes(args.category) ? args.category : suggestCategory(desc);
      if (args.model != null && !MODEL_CHOICES.includes(args.model)) return toolError(`model must be one of: ${MODEL_CHOICES.join(", ")}.`);
      // No model, or "auto": the onBacklogItemModelSuggest trigger fills it.
      const modelFields = args.model != null && args.model !== "auto" ? modelChoiceFields(args.model) : {};
      const blocked = intake.blocked ? { ...intake.blocked, setBy: INTAKE_SETTER, setAt: new Date() } : null;
      const epic = await checkEpicKey(args.epicKey);
      if (epic.error) return toolError(epic.error);
      const targets = await checkTargetQuestions(args.targetQuestionIds);
      if (targets.error) return toolError(targets.error);
      const owned = ownsNewTicket(args, session);
      let sched = null;
      const badAuto = autoBuildProblem(args.autoBuild);
      if (badAuto) return toolError(badAuto);
      if (args.autoBuild === false && (args.scheduledBuildAt == null || args.scheduledBuildAt === "")) return toolError("autoBuild false needs a scheduled time: pass scheduledBuildAt as well. Nothing was filed.");
      if (args.scheduledBuildAt != null && args.scheduledBuildAt !== "") {
        sched = scheduleFields(args.scheduledBuildAt, { status: "backlog", ownerEmail: owned ? session.email : null }, session, args.autoBuild);
        if (sched.error) return toolError(sched.error);
      }
      // Build order: hand-set dependencies, plus whatever the Dependencies
      // section names (ticket ids, exact titles of open tickets here).
      let given = [];
      if (args.dependsOnItemIds != null) {
        const v = await checkDependsOn(null, title, args.dependsOnItemIds);
        if (v.error) return toolError(v.error);
        given = v.ids;
      }
      const sameProject = await db().collection("backlogItems").where("projectId", "==", String(args.projectId)).get();
      const candidates = [];
      const projectItemIds = new Set();
      sameProject.forEach((d) => {
        projectItemIds.add(d.id);
        const x = d.data() || {};
        if (buildOrder.OPEN_STATUSES.includes(x.status || "backlog")) candidates.push({ id: d.id, title: x.title || "" });
      });
      const refs = buildOrder.findDependencyReferences(intake.desc, candidates);
      const otherIds = refs.ids.filter((id) => !projectItemIds.has(id));
      const otherExisting = new Set();
      if (otherIds.length) {
        const snaps = await db().getAll(...otherIds.map((id) => db().collection("backlogItems").doc(id)));
        snaps.forEach((snap, n) => { if (snap.exists) otherExisting.add(otherIds[n]); });
      }
      // An id that names no ticket stays prose.
      const found = [...refs.ids.filter((id) => projectItemIds.has(id) || otherExisting.has(id)), ...refs.titleIds];
      const deps = buildOrder.mergeDependsOn(given, given.length ? "manual" : null, found);
      const ref = await db().collection("backlogItems").add({
        projectId: String(args.projectId),
        title, desc: intake.desc, type, category,
        ...modelFields,
        ...(deps.ids.length ? { dependsOnItemIds: deps.ids, dependsOnSource: deps.source } : {}),
        ...(blocked ? { blocked } : {}),
        // Agent ticket owner (functions/owner-firing.js): only ever the caller.
        // A non-admin's ticket is always theirs (personal agent boards).
        ...(owned ? { ownerEmail: session.email } : {}),
        ...(epic.epicKey ? { epicKey: epic.epicKey } : {}),
        ...(targets.ids && targets.ids.length ? { targetQuestionIds: targets.ids } : {}),
        // Whose board it is on (project membership, IQWYNe5Izp2woiYNZyT9):
        // the caller's. Visibility only; firing still follows ownerEmail.
        boardOwnerEmail: session.email,
        ...(args.needsProductOwnerTest === true ? { needsProductOwnerTest: true } : {}),
        ...(sched ? sched.fields : {}),
        status: "backlog",
        // Provenance the board can show and an admin can audit: filed by a
        // person's agent, on their behalf, not by the board automation.
        createdVia: "mcp",
        createdByEmail: session.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        notes: [{ author: session.email, text: `Filed from ${session.email}'s agent via MCP.`, at: new Date() }],
      });
      await audit(session, "create_backlog_item", { itemId: ref.id, projectId: String(args.projectId), title });
      // Who owns the files it names (functions/ownership.js): the intake trigger
      // runs the same check, and whichever comes first files each part once.
      const crossing = await ownership.runOwnershipIntake({ db: db(), FieldValue, itemId: ref.id }).catch((err) => { logger.warn("Ownership check failed at create", { itemId: ref.id, error: String((err && err.message) || err) }); return null; });
      const checked = crossing ? null : ((await ref.get()).data() || {});
      const split = crossing ? crossing.split : (checked.ownershipCheck && checked.ownershipCheck.split) || [];
      const queuedAfter = crossing ? crossing.queuedAfter : checked.queuedAfter || null;
      const keptWhole = crossing ? crossing.keptWhole : (checked.ownershipCheck && checked.ownershipCheck.whole) || null;
      const mates = !crossing && checked.sliceGroup ? checked.sliceGroup.itemIds : [];
      const slices = crossing ? crossing.slices : (await getAllData("backlogItems", mates)).map((d, n) => ({ itemId: mates[n], title: (d && d.title) || "", paths: (d && d.sliceGroup && d.sliceGroup.paths) || [], needs: ((d && d.dependsOnItemIds) || []).filter((x) => mates.includes(x)) }));
      return textResult({
        created: true, itemId: ref.id, projectId: String(args.projectId),
        title, type, category,
        // "auto" until the intake trigger has scored it (get_backlog_item then
        // shows the model and modelSuggested with its reasons).
        model: modelFields.model || "auto", status: "backlog",
        ownerEmail: owned ? session.email : null,
        epicKey: epic.epicKey || null,
        targetQuestionIds: targets.ids || [],
        needsProductOwnerTest: args.needsProductOwnerTest === true,
        scheduledBuildAt: sched ? sched.fields.scheduledBuildAt.toISOString() : null,
        ...(sched ? { scheduledBuildAtSydney: sched.sydney, scheduledBuildLabel: sched.label, autoBuild: sched.fields.autoBuild } : {}),
        dependsOn: await dependencyRefsFor([...new Set([...deps.ids, ...split.map((s) => s.itemId), ...(slices.length ? slices[0].needs : [])])]),
        // Another project owns some of the files: that part was filed there and this ticket builds after it.
        ...(split.length ? { splitInto: split.map((s) => ({ itemId: s.itemId, title: s.title, projectId: s.projectId, project: s.projectName, paths: s.paths })) } : {}),
        // A complex ticket: cut into slices that build at the same time (this one is the first), or kept whole and why.
        ...(slices.length ? { slices } : {}), ...(keptWhole ? { keptWhole } : {}),
        ...(queuedAfter ? { queuedAfter: { itemId: queuedAfter.itemId, title: queuedAfter.title, project: queuedAfter.projectName || null, paths: queuedAfter.paths || [] } } : {}),
        intake: intake.blocked
          ? { passed: false, blocked: intake.blocked, gaps: intake.gaps.map((g) => `${g.heading} (${g.why})`) }
          : { passed: true, completedAtBuild: intake.pending.map((g) => g.heading), ...(weakSteps.length ? { tightenedAtBuild: weakSteps.map((s) => `Step ${s.step}: ${s.text}`) } : {}) },
        board: `${PUBLIC_ORIGIN}/#item-${ref.id}`,
      });
    },
  },
  {
    name: "update_backlog_item",
    description: "Correct a ticket's title, description, type, area, model requirement (standard, advanced for Claude Opus, or fable for Claude Fable 5.2) or the tickets it builds after (dependsOnItemIds; a loop is refused). An admin can also mark a Backlog ticket as a fix for tickets on the release that is closing (releaseFix), so it can be built and join that release. Another member's agent ticket (ownerEmail set to someone else) is refused, naming its owner: you can read it and comment on it, not change it. Pipeline status, approval and deployment fields are deliberately not writable here — moving a ticket through testing and deployment stays on the board.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string" },
        title: { type: "string" },
        desc: { type: "string" },
        type: { type: "string", enum: ["feature", "bug"] },
        category: { type: "string", enum: CATEGORIES },
        model: { type: "string", enum: MODEL_CHOICES, description: "auto (the advisor pre-flight picks at build time on cost versus quality), standard, advanced (Claude Opus first) or fable (Claude Fable 5.2, video and animation work only). standard/advanced are kept unless they cannot start, when the build moves to the next best model; a model never blocks a ticket. A ticket for a video always builds on Fable and waits for it rather than falling back; one that only mentions motion or video builds on the standard/advanced you set. \"Do not use Fable\" in the Outcome keeps a ticket off Fable; one that also asks for a video is held until it is edited." },
        dependsOnItemIds: { type: "array", items: { type: "string" }, maxItems: 20, description: "Replace the tickets this one builds after (ticket ids of any project, or Staff Kanban keys such as PH-12, held until Completed; [] clears). A loop is refused." },
        targetQuestionIds: { type: "array", items: { type: "string" }, maxItems: 60, description: "Replace the Search & AI visibility questions this website change targets (ids from list_visibility_questions; [] clears). The weekly check then reports each one before and after the ticket goes live, and get_visibility_summary's work list returns them." },
        epicKey: { type: "string", description: "The Staff Kanban epic this ticket belongs to (an epic's key, e.g. PH-12); \"\" clears it. A key that is not an epic is refused." },
        ownedByMe: { type: "boolean", description: "true claims an unowned ticket as your agent ticket (it then fires (build, deploy, groom) only under your own personal Claude Routine, never the shared project token, and only you can start it. Needs a binding (Settings → My Claude Routine in the console, or set_my_routine_binding)); false releases your own (an admin may release anyone's). Another member's agent ticket can't be claimed." },
        needsProductOwnerTest: { type: "boolean", description: "Needs product owner test: in Ready for Testing the ticket is signed off by the project's product owner instead of its technical approver (approval routing). Default false. Changeable while the ticket is in Backlog (an admin may change it later)." },
        scheduledBuildAt: { type: "string", description: "Schedule the build: it starts by itself at (or within a few minutes after) this time, exactly as if Ready for Dev were clicked then; an agent ticket fires on its owner's own Routine, and only its owner can schedule it. ALL times are Sydney time (Australia/Sydney, AEST/AEDT) — the one time zone the board and every agent share: give a Sydney wall time with no offset, e.g. 2026-12-22T09:00, or an ISO 8601 instant with an offset (2026-12-21T22:00:00Z). Must be in the future and within a year; a time that does not exist or happens twice at a daylight-saving change is refused. Reads return it as scheduledBuildAt (UTC), scheduledBuildAtSydney and scheduledBuildLabel. If the ticket is flagged or its release is closing when due, it starts once that clears (up to 24 hours late, then the schedule is dropped with a note). \"\" clears the schedule." },
        autoBuild: { type: "boolean", description: "Auto-build when the time comes, for a scheduled ticket. true (the default): the build starts by itself at scheduledBuildAt. false: at that time nothing starts; the ticket appears in the Backlog column and waits for a person to click Ready for Dev. Can be changed on its own while the ticket is scheduled; a moved time keeps it, and it goes when the schedule does." },
        releaseFix: { type: "array", items: { type: "string" }, maxItems: 20, description: "ADMIN ONLY. Mark this Backlog ticket as a fix for the release that is closing: the ids of the tickets on that release it corrects ([] clears the mark). Refused unless every one is on this project's deployment train now (for a release group, the group's). It can then be sent to build while the release is locked, and lands on that release." },
      },
      required: ["itemId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("backlogItems").doc(String(args.itemId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No ticket with id ${args.itemId}.`);
      // Owner scoping: another member's agent ticket is read-only to this
      // agent. The one exception is an admin releasing it (ownedByMe false
      // alone), which the ownedByMe block below already governs.
      const onlyRelease = args.ownedByMe === false && ["title", "desc", "type", "category", "model", "dependsOnItemIds", "targetQuestionIds", "epicKey", "needsProductOwnerTest", "scheduledBuildAt", "autoBuild", "releaseFix"].every((k) => args[k] == null);
      const ownerRefusal = onlyRelease ? null : ownerFiring.ownerEditRefusal(snap.data() || {}, session.email, "edit");
      if (ownerRefusal) {
        await audit(session, "update_backlog_item_refused", { itemId: ref.id, owner: ownerFiring.ticketOwner(snap.data() || {}) });
        return toolError(ownerRefusal);
      }
      const fields = {};
      if (args.title != null) {
        const t = String(args.title).trim();
        if (!t) return toolError("title cannot be emptied.");
        fields.title = t.slice(0, 200);
      }
      if (args.desc != null) {
        const d = String(args.desc).trim();
        if (!d) return toolError("desc cannot be emptied.");
        if (d.length > DESC_MAX) return toolError(`desc is ${d.length} characters — the limit is ${DESC_MAX}. Trim it and resubmit.`);
        fields.desc = d;
      }
      if (args.type != null) {
        if (!["feature", "bug"].includes(args.type)) return toolError("type must be feature or bug.");
        fields.type = args.type;
      }
      if (args.category != null) {
        if (!CATEGORIES.includes(args.category)) return toolError(`category must be one of: ${CATEGORIES.join(", ")}`);
        fields.category = args.category;
      }
      if (args.model != null) {
        if (!MODEL_CHOICES.includes(args.model)) return toolError(`model must be one of: ${MODEL_CHOICES.join(", ")}.`);
        Object.assign(fields, modelChoiceFields(args.model));
      }
      if (args.dependsOnItemIds != null) {
        const cur = snap.data() || {};
        const v = await checkDependsOn(ref.id, fields.title || cur.title || ref.id, args.dependsOnItemIds);
        if (v.error) return toolError(v.error);
        fields.dependsOnItemIds = v.ids;
        fields.dependsOnSource = v.ids.length ? "manual" : null;
      }
      if (args.epicKey != null) {
        const epic = await checkEpicKey(args.epicKey, { allowClear: true });
        if (epic.error) return toolError(epic.error);
        fields.epicKey = epic.epicKey;
      }
      if (args.targetQuestionIds != null) {
        const targets = await checkTargetQuestions(args.targetQuestionIds);
        if (targets.error) return toolError(targets.error);
        fields.targetQuestionIds = targets.ids;
      }
      if (args.needsProductOwnerTest != null) {
        // Approval routing (5IrenAlxufZqgRYWz2Dn): set in Backlog; after that
        // only an admin re-routes a ticket's sign-off (firestore.rules agrees).
        const cur = snap.data() || {};
        if ((cur.status || "backlog") !== "backlog" && !atLeast(session.role, "admin")) return toolError("Needs product owner test can only be changed while the ticket is in Backlog (an admin can change it later).");
        fields.needsProductOwnerTest = args.needsProductOwnerTest === true;
      }
      if (args.ownedByMe != null) {
        const owner = ownerFiring.ticketOwner(snap.data() || {});
        if (args.ownedByMe === true) {
          if (owner && owner !== session.email) return toolError(`This is ${owner}'s agent ticket; only they (or an admin) can release it.`);
          const cur = snap.data() || {};
          // Claiming decides whose account builds it and who alone may start
          // it, so it is for the person who filed it (or an admin), in Backlog.
          if (!owner && (cur.status || "backlog") !== "backlog") return toolError("Only a Backlog ticket can be made an agent ticket.");
          if (!owner && String(cur.createdByEmail || "").toLowerCase() !== session.email && !atLeast(session.role, "admin")) return toolError("Only the person who filed this ticket (or an admin) can make it their agent ticket.");
          fields.ownerEmail = session.email;
        } else if (owner) {
          if (owner !== session.email && !atLeast(session.role, "admin")) return toolError(`This is ${owner}'s agent ticket; only they (or an admin) can release it.`);
          fields.ownerEmail = null;
        }
      }
      if (args.releaseFix != null) {
        // A fix for the release that is closing (PglMzjEGriViQfHEnC4k): it lets a
        // build through the train lock, so it is an admin's, as firestore.rules says.
        const cur = snap.data() || {};
        if (!atLeast(session.role, "admin")) return toolError("Only an admin can mark a ticket as a fix for a release (releaseFix). Nothing changed.");
        if (!Array.isArray(args.releaseFix)) return toolError("releaseFix must be a list of ticket ids ([] clears it).");
        const named = [...new Set(args.releaseFix.map((x) => String(x || "").trim()).filter(Boolean))];
        if (named.length > 20) return toolError("releaseFix names at most 20 tickets.");
        if (named.length) {
          if ((cur.status || "backlog") !== "backlog") return toolError("Only a Backlog ticket can be marked as a fix for a release.");
          const pSnap = await db().collection("projects").doc(String(cur.projectId || "none")).get();
          const { items } = await releaseTicketsOf(String(cur.projectId || "none"), pSnap.exists ? pSnap.data() || {} : {});
          const on = cardState.releaseFixTargets({ id: ref.id, status: "backlog", releaseFix: { itemIds: named } }, items).map((i) => i.id);
          const off = named.filter((id) => !on.includes(id));
          if (off.length) return toolError(`Not on this project's release: ${off.join(", ")}. releaseFix names tickets in Ready for Testing or Approved for Deployment on the project's train (get_approved_for_deployment_board shows them). Nothing changed.`);
        }
        fields.releaseFix = named.length ? { itemIds: named, setBy: session.email, setAt: new Date() } : null;
      }
      let sched = null;
      const badAuto = autoBuildProblem(args.autoBuild);
      if (badAuto) return toolError(badAuto);
      if (args.scheduledBuildAt !== undefined) {
        const cur = snap.data() || {};
        const owner = "ownerEmail" in fields ? fields.ownerEmail : cur.ownerEmail;
        sched = scheduleFields(args.scheduledBuildAt, { ...cur, ownerEmail: owner }, session, args.autoBuild);
        if (sched.error) return toolError(sched.error);
        Object.assign(fields, sched.fields);
      } else if ("ownerEmail" in fields) {
        // A new owner drops a schedule someone else set: it would start the
        // build on the new owner's Routine without them asking.
        const cur = snap.data() || {};
        if (scheduleTime.toMs(cur.scheduledBuildAt) && !scheduleTime.scheduleOwnerOk({ ownerEmail: fields.ownerEmail }, cur.scheduledBuildBy)) {
          fields.scheduledBuildAt = null;
          fields.scheduledBuildBy = null;
          fields.autoBuild = null;
        }
      }
      if (args.autoBuild != null && args.scheduledBuildAt === undefined) {
        const auto = autoBuildFields(args.autoBuild, { ...(snap.data() || {}), ...fields }, session);
        if (auto.error) return toolError(`${auto.error} Nothing was changed.`);
        Object.assign(fields, auto.fields);
      }
      if (!Object.keys(fields).length) return toolError("Nothing to change — pass at least one of title, desc, type, category, model, dependsOnItemIds, targetQuestionIds, epicKey, ownedByMe, needsProductOwnerTest, scheduledBuildAt, autoBuild, releaseFix.");
      fields.updatedAt = FieldValue.serverTimestamp();
      fields.updatedByEmail = session.email;
      await ref.update(fields);
      await audit(session, "update_backlog_item", { itemId: ref.id, changed: Object.keys(fields).filter((k) => k !== "updatedAt" && k !== "updatedByEmail") });
      return textResult({ updated: true, itemId: ref.id, changed: Object.keys(fields), ...(sched && sched.label ? { scheduledBuildAtSydney: sched.sydney, scheduledBuildLabel: sched.label } : {}) });
    },
  },
  // Archive / delete Backlog tickets (Rob, 3 Nov 2026, ticket gXRKfJjDsXf3prrZnWiX):
  // the same two writes the board's bulk Archive / Delete make on ticked
  // Backlog cards. Past Backlog a ticket is the audit trail, so both refuse it.
  ...[
    { name: "archive_backlog_items", verb: "archive", past: "archived", extra: "Archived tickets keep their data and drop off the columns; a person can restore them from the project's Archived tickets page." },
    { name: "delete_backlog_items", verb: "delete", past: "deleted", extra: "Deleting is permanent: prefer archive_backlog_items unless the tickets are junk." },
  ].map((spec) => ({
    name: spec.name,
    description: `${spec["verb"][0].toUpperCase()}${spec.verb.slice(1)} one or more Backlog tickets by id (a single ticket is a list of one). ${spec.extra} Refuses the whole call, changing nothing, if any ticket is not found, is past Backlog (Ready for Testing, on a train, shipped or already archived), or is another member's agent ticket. Logged to mcpAuditLog under your email.`,
    scope: "board.write",
    destructive: spec.verb === "delete",
    inputSchema: {
      type: "object",
      properties: {
        itemIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 100, description: "Ids of the Backlog tickets (from list_backlog_items)." },
      },
      required: ["itemIds"], additionalProperties: false,
    },
    async run(args, session) {
      const ids = [...new Set((Array.isArray(args.itemIds) ? args.itemIds : []).map((x) => String(x || "").trim()).filter(Boolean))];
      if (!ids.length) return toolError("itemIds must name at least one Backlog ticket.");
      if (ids.length > 100) return toolError("At most 100 tickets per call.");
      const refs = ids.map((id) => db().collection("backlogItems").doc(id));
      const snaps = await db().getAll(...refs);
      const problems = [];
      snaps.forEach((snap, i) => {
        if (!snap.exists) { problems.push(`${ids[i]}: no such ticket`); return; }
        const st = (snap.data() || {}).status || "backlog";
        if (st !== "backlog") { problems.push(`${ids[i]}: is in ${st}, not Backlog`); return; }
        // Owner scoping: never another member's agent ticket.
        const refusal = ownerFiring.ownerEditRefusal(snap.data() || {}, session.email, spec.verb);
        if (refusal) problems.push(`${ids[i]}: ${refusal}`);
      });
      if (problems.length) return toolError(`Nothing was ${spec.past}. ${problems.join("; ")}.`);
      const batch = db().batch();
      refs.forEach((ref) => {
        if (spec.verb === "delete") batch.delete(ref);
        else batch.update(ref, { status: "archived", archivedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email });
      });
      await batch.commit();
      const titles = snaps.map((s) => String((s.data() || {}).title || "").slice(0, 80));
      await audit(session, spec.name, { itemIds: ids, count: ids.length, titles });
      return textResult({ [spec.past]: true, count: ids.length, itemIds: ids });
    },
  })),
  {
    name: "set_blocked",
    description: "Flag a Backlog ticket as blocked: it cannot be built until a person decides something (reason \"needs-decision\") or supplies input/a file (\"waiting-on-input\"). Blocked tickets are skipped by Notify Claude and the build routine, and show a flag with your one-line note on the board. Put the full detail in a comment. Does not change pipeline status. Clears when the flag is cleared or someone else comments. Refused on another member's agent ticket.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string" },
        reason: { type: "string", enum: ["needs-decision", "waiting-on-input"] },
        note: { type: "string", description: "One line, up to 200 characters." },
      },
      required: ["itemId", "reason", "note"], additionalProperties: false,
    },
    async run(args, session) {
      if (!["needs-decision", "waiting-on-input"].includes(args.reason)) return toolError("reason must be needs-decision or waiting-on-input.");
      const note = String(args.note || "").replace(/\s+/g, " ").trim();
      if (!note) return toolError("note is required.");
      const ref = db().collection("backlogItems").doc(String(args.itemId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No ticket with id ${args.itemId}.`);
      if ((snap.data() || {}).status !== "backlog") return toolError("Only tickets in Backlog can be flagged as blocked.");
      const ownerRefusal = ownerFiring.ownerEditRefusal(snap.data() || {}, session.email, "flag");
      if (ownerRefusal) return toolError(ownerRefusal);
      await ref.update({
        blocked: { reason: args.reason, note: note.slice(0, 200), setBy: session.email, setAt: new Date() },
        updatedAt: FieldValue.serverTimestamp(),
        updatedByEmail: session.email,
      });
      await audit(session, "set_blocked", { itemId: ref.id, reason: args.reason });
      return textResult({ blocked: true, itemId: ref.id, reason: args.reason });
    },
  },
  {
    name: "set_phase_skill_bindings",
    description: "Admin only. Add or remove skills (by slug) bound to the \"build\" or \"deploy\" phase in settings/phaseSkillBindings, which every Notify Claude / Deploy run loads. Without projectId or area this edits the global list every run gets; with projectId it edits that project's own list, with area (a ticket category such as \"PH Website\") that area's list — both are added to the global one for the tickets they match. Existing bindings are kept: pass slugs to add and/or remove. The skill's slug must exist in the skills library. A ticket that changes rendered UI always gets ph-designer whatever is bound. This feeds the Routine's prompt, hence admin-only.",
    scope: "board.write",
    role: "admin",
    inputSchema: {
      type: "object",
      properties: {
        phase: { type: "string", enum: ["build", "deploy"] },
        add: { type: "array", items: { type: "string" } },
        remove: { type: "array", items: { type: "string" } },
        projectId: { type: "string", description: "Edit this project's own list (byProject) instead of the global one." },
        area: { type: "string", enum: CATEGORIES, description: "Edit this ticket area's own list (byArea) instead of the global one." },
      },
      required: ["phase"], additionalProperties: false,
    },
    async run(args, session) {
      if (!["build", "deploy"].includes(args.phase)) return toolError("phase must be build or deploy.");
      if (args.projectId != null && args.area != null) return toolError("Pass projectId or area, not both.");
      if (args.area != null && !CATEGORIES.includes(args.area)) return toolError(`area must be one of: ${CATEGORIES.join(", ")}`);
      if (args.projectId != null) {
        const p = await db().collection("projects").doc(String(args.projectId)).get();
        if (!p.exists) return toolError(`No project with id ${args.projectId}.`);
      }
      const target = { phase: args.phase, projectId: args.projectId != null ? String(args.projectId) : null, area: args.area != null ? args.area : null };
      const add = (Array.isArray(args.add) ? args.add : []).map((x) => String(x).trim()).filter(Boolean);
      const remove = new Set((Array.isArray(args.remove) ? args.remove : []).map((x) => String(x).trim()));
      if (!add.length && !remove.size) return toolError("Pass at least one slug in add or remove.");
      for (const slug of add) {
        if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) return toolError(`"${slug}" is not a valid skill slug.`);
        const found = await db().collection("skills").where("slug", "==", slug).limit(1).get();
        if (found.empty) return toolError(`No skill with slug ${slug} in the skills library.`);
      }
      const ref = db().collection("settings").doc("phaseSkillBindings");
      const snap = await ref.get();
      const current = snap.exists ? (snap.data() || {}) : {};
      const next = skillBindings.nextBindingList(current, target, add, [...remove]);
      if (next.length > skillBindings.MAX_PER_LIST) return toolError("At most 20 skills can be bound to a phase.");
      await ref.set({ ...skillBindings.bindingWrite(current, target, next), updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email }, { merge: true });
      await audit(session, "set_phase_skill_bindings", { phase: args.phase, ...(target.projectId ? { projectId: target.projectId } : {}), ...(target.area ? { area: target.area } : {}), added: add, removed: [...remove] });
      return textResult({ phase: args.phase, ...(target.projectId ? { projectId: target.projectId } : {}), ...(target.area ? { area: target.area } : {}), bound: next });
    },
  },
  {
    name: "clear_blocked",
    description: "Clear a ticket's blocked flag, putting it back in the build queue.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: { itemId: { type: "string" } },
      required: ["itemId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("backlogItems").doc(String(args.itemId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No ticket with id ${args.itemId}.`);
      await ref.update({ blocked: null, blockedClearedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email });
      await audit(session, "clear_blocked", { itemId: ref.id });
      return textResult({ cleared: true, itemId: ref.id });
    },
  },
  {
    name: "get_ticket_context",
    description: "A ticket's agent context file: the full working context agents keep, apart from the short comments people read. Returns the current state (what is being done, decisions, what is left, files touched, open risks), which is where a new agent starts. history: true also returns the dated history, oldest first (pre-flight, advisor, build, docs impact, review log, test evidence), a page at a time: pass nextCursor back as cursor until it is null. closed is true once the ticket went live (a Staff Kanban ticket: is Completed or Withdrawn); its current state is then the final summary.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        itemId: CONTEXT_ID,
        history: { type: "boolean", description: "Also return the history. Default false: the current state only." },
        cursor: { type: "string", description: "nextCursor from the previous history page." },
      },
      required: ["itemId"], additionalProperties: false,
    },
    async run(args) {
      const ref = ticketContext.itemRefOf(db(), args.itemId);
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No ticket with id ${args.itemId}.`);
      const item = snap.data() || {};
      const state = (await ticketContext.readState(db(), args.itemId)) || {};
      const out = {
        itemId: ref.id, title: item.title || null, status: item.status || "backlog", closed: state.closed === true,
        currentState: state.current || null, updatedAt: tsToISO(state.updatedAt), updatedBy: state.updatedBy || null,
      };
      if (args.history !== true && !args.cursor) return textResult(out);
      const from = args.cursor ? Number(args.cursor) : 0;
      if (!Number.isInteger(from) || from < 0) return toolError(CURSOR_INVALID);
      const rows = [];
      (await ref.collection(ticketContext.HISTORY_COLLECTION).get()).forEach((d) => rows.push({ id: d.id, ...(d.data() || {}) }));
      // The order things were said in; the parts of one long entry stay together, in order.
      rows.sort((a, b) => tsToMillis(a.at) - tsToMillis(b.at) || (a.id < b.id ? -1 : 1));
      const page = [];
      let chars = 0;
      for (const r of rows.slice(from)) {
        if (page.length && chars + String(r.text || "").length > CONTEXT_PAGE_CHARS) break;
        chars += String(r.text || "").length;
        page.push({ at: tsToISO(r.at), author: r.author || null, kind: r.kind || "note", ...(r.parts ? { part: r.part, parts: r.parts } : {}), text: r.text || "" });
      }
      const next = from + page.length;
      return textResult({ ...out, historyTotal: rows.length, history: page, nextCursor: next < rows.length ? String(next) : null });
    },
  },
  {
    name: "set_ticket_state",
    description: "Rewrite the current state at the top of a ticket's agent context file. Send the whole text in Markdown: what is being done, decisions, what is left, files touched, open risks. It must be enough for a new agent to carry on from alone. Read it first with get_ticket_context and pass its updatedAt as expectedUpdatedAt, so a state another session wrote meanwhile is not replaced unseen. The version it replaces is kept in the history. Refused once the ticket is live or, on the Staff Kanban, closed (the file is closed), and on another member's agent ticket (append_ticket_context stays open).",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        itemId: CONTEXT_ID,
        currentState: { type: "string", description: `The whole current state, in Markdown. Up to ${ticketContext.STATE_MAX_CHARS} characters; put detail in the history.` },
        expectedUpdatedAt: { type: "string", description: "Optional: updatedAt as you read it. Refused if the state has changed since." },
      },
      required: ["itemId", "currentState"], additionalProperties: false,
    },
    async run(args, session) {
      const current = String(args.currentState || "").trim();
      if (!current) return toolError("currentState is required.");
      if (current.length > ticketContext.STATE_MAX_CHARS) return toolError(`currentState is ${current.length} characters; the limit is ${ticketContext.STATE_MAX_CHARS}. Move the detail to the history with append_ticket_context and keep here what the next agent needs.`);
      const ref = ticketContext.itemRefOf(db(), args.itemId);
      const ticket = await ref.get();
      if (!ticket.exists) return toolError(`No ticket with id ${args.itemId}.`);
      // A Staff Kanban ticket is anyone's to update, as it is on the board.
      const ownerRefusal = !ticketContext.isKanbanKey(args.itemId) && ownerFiring.ownerEditRefusal(ticket.data() || {}, session.email, "rewrite the current state of");
      if (ownerRefusal) return toolError(ownerRefusal);
      const refusal = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ticketContext.stateRef(ref));
        const before = snap.exists ? snap.data() || {} : {};
        if (before.closed === true) return contextClosed(args.itemId);
        if (args.expectedUpdatedAt && tsToISO(before.updatedAt) !== args.expectedUpdatedAt) return `The current state was rewritten ${tsToISO(before.updatedAt) || "never"} by ${before.updatedBy || "nobody"}, after you read it. Read it again with get_ticket_context, merge, and send the whole text.`;
        for (const e of ticketContext.archivedState(before)) tx.set(ticketContext.historyRef(ref, e.id), e.data);
        tx.set(ticketContext.stateRef(ref), { current, updatedAt: FieldValue.serverTimestamp(), updatedBy: session.email }, { merge: true });
        return null;
      });
      if (refusal) return toolError(refusal);
      await audit(session, "set_ticket_state", { itemId: ref.id, chars: current.length });
      return textResult({ saved: true, itemId: ref.id, updatedAt: tsToISO(((await ticketContext.readState(db(), args.itemId)) || {}).updatedAt) });
    },
  },
  {
    name: "append_ticket_context",
    description: "Add one dated entry to the history of a ticket's agent context file: a full pre-flight, advisor answer, build report, docs impact, review log or test evidence. Any length. Entries are never changed or removed, and two sessions can append at the same moment. People do not see it on the board: leave them a short comment with add_item_comment (Staff Kanban: kanban_comment). Refused once the ticket is live or, on the Staff Kanban, closed (the file is closed).",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        itemId: CONTEXT_ID,
        text: { type: "string", description: "The entry, in Markdown." },
        kind: { type: "string", enum: ["build", "docs-impact", "ph-reviewer", "advisor", "pre-flight", "spec-sync-check", "note"], description: "What it is. Default: read from a [tag] at the start of the text, else note." },
      },
      required: ["itemId", "text"], additionalProperties: false,
    },
    async run(args, session) {
      const text = String(args.text || "").trim();
      if (!text) return toolError("text is required.");
      const ref = ticketContext.itemRefOf(db(), args.itemId);
      if (!(await ref.get()).exists) return toolError(`No ticket with id ${args.itemId}.`);
      if (((await ticketContext.readState(db(), args.itemId)) || {}).closed === true) return toolError(contextClosed(args.itemId));
      const kind = args.kind || ticketContext.kindOf({ text, author: session.email });
      const batch = db().batch();
      // A fresh id per call: two sessions never write the same document.
      const entries = ticketContext.entryDocs(ticketContext.historyRef(ref).id, { at: new Date(), author: session.email, kind, text });
      for (const e of entries) batch.set(ticketContext.historyRef(ref, e.id), e.data);
      await batch.commit();
      await audit(session, "append_ticket_context", { itemId: ref.id, kind, chars: text.length });
      return textResult({ added: true, itemId: ref.id, kind, chars: text.length });
    },
  },
  {
    name: "add_item_comment",
    description: "Add a comment to a ticket. It shows on the board's own comment thread, labelled with your email, exactly like a comment typed there. Comments are for people: at most 2 lines and 160 characters, in plain words, saying what happened and what happens next, with no commit ids, file lists, model ids or test logs. A longer one is not refused: its full text goes to the ticket's agent context history and the thread shows a short version. Put working detail there yourself with append_ticket_context.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string" },
        text: { type: "string", description: "The comment. Over 2 lines or 160 characters it is shortened and kept in full in the agent context." },
      },
      required: ["itemId", "text"], additionalProperties: false,
    },
    async run(args, session) {
      const text = String(args.text || "").trim();
      if (!text) return toolError("text is required.");
      const ref = db().collection("backlogItems").doc(String(args.itemId));
      // A plain Date, not serverTimestamp(): Firestore rejects the sentinel
      // inside arrayUnion — same reason app.js's addItemComment uses one.
      const at = new Date();
      const stored = ticketContext.prepareNote(ref, { author: session.email, via: "mcp", text, at });
      // Checked and written in one transaction, so a call sent again, even at
      // the same moment, is stored once. The full text and its short form land
      // together: never one without the other.
      const out = await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { missing: true };
        const cur = snap.data() || {};
        // A newer comment from anyone other than whoever set the blocked flag
        // answers it and puts the ticket back in the build queue. Not a flag only
        // an edit settles: intake's, or a ticket at odds with itself about Fable.
        const clearedBlocked = !!(cur.blocked && cur.blocked.reason && cur.blocked.setBy !== session.email && !isIntakeFlag(cur.blocked) && !isModelHold(cur.blocked));
        // The first call cleared any flag it answered. One standing now was set
        // since, so the same words are a new answer, not a repeat.
        const existing = !clearedBlocked && (Array.isArray(cur.notes) ? cur.notes : []).find((n) => ticketContext.isNoteOf(n, text)
          && n.author === session.email && n.via === "mcp" && Math.abs(at - Date.parse(ticketContext.isoOf(n.at))) <= COMMENT_REPEAT_MS);
        if (existing) return { existing };
        tx.update(ref, {
          notes: FieldValue.arrayUnion(stored.note),
          updatedAt: FieldValue.serverTimestamp(),
          ...(clearedBlocked ? { blocked: null } : {}),
        });
        stored.write(tx);
        return {};
      });
      if (out.missing) return toolError(`No ticket with id ${args.itemId}.`);
      if (out.existing) {
        return textResult({
          added: false, duplicate: true, itemId: ref.id, author: session.email,
          ...(out.existing.contextId ? { shortened: true } : {}),
          comment: out.existing.text, at: ticketContext.isoOf(out.existing.at),
          note: "You sent this same comment within the last 10 minutes and it is on the ticket. Nothing was added.",
        });
      }
      await audit(session, "add_item_comment", { itemId: ref.id, chars: text.length });
      return textResult({
        added: true, itemId: ref.id, author: session.email,
        ...(stored.shortened ? { shortened: true, comment: stored.note.text, note: "The comment was over 2 lines or 160 characters. The thread shows this short version; the full text is in the ticket's agent context history (get_ticket_context, history: true)." } : {}),
      });
    },
  },
  // ── Composable UI: review the pipeline's two "waiting on a human" columns
  // in-agent, without leaving the conversation ─────────────────────────────
  // Read-only, same as list_backlog_items/get_backlog_item above — nothing
  // here can move a ticket. Each is an MCP App: see the "Composable UI: MCP
  // Apps bindings" comment above TOOLS and mcp-app-views.js.
  {
    name: "get_ready_for_testing_board",
    description: "Show the Ready for Testing column: every ticket a build just landed in, as a card (title, testSummary/desc, type/area, test link, testVersion, and a link back to the ticket). This is an MCP App — a host that supports MCP Apps (claude.ai, Claude Desktop) renders the cards inline in the conversation; every host also gets the same data as plain text/JSON. Read-only — reviewing here never changes a ticket's status; approve or reject it on the board itself. Prefer this over list_backlog_items when asked what is ready for testing.",
    scope: "board.read",
    _meta: boardToolMeta("ready-for-testing"),
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Restrict to one project (from list_projects). Omit to see every project's Ready for Testing column at once." },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      const projects = await loadProjectsById();
      if (a.projectId && !projects.has(String(a.projectId))) return toolError(`No project with id ${a.projectId}. Call list_projects first.`);
      let q = db().collection("backlogItems").where("status", "==", "ready-for-testing");
      if (a.projectId) q = q.where("projectId", "==", String(a.projectId));
      const snap = await q.limit(MAX_READ_DOCS).get();
      const rows = [];
      snap.forEach((doc) => {
        const d = doc.data() || {};
        if ((d.status || "backlog") !== "ready-for-testing") return;
        if (!membership.canSeeTicket(d, session)) return;
        rows.push({ doc, d });
      });
      // Testing rounds: a ticket in its 3rd round or later is in a testing
      // loop and is listed first (highest round first), the rest newest first.
      rows.forEach((r) => { r.loop = testRounds.loopState(r.d); });
      const loopRank = (r) => (r.loop.testRound >= testRounds.LOOP_ROUND ? r.loop.testRound : 0);
      rows.sort((x, y) => (loopRank(y) - loopRank(x)) || ((y.d.updatedAt?.toMillis?.() || 0) - (x.d.updatedAt?.toMillis?.() || 0)));

      const cards = rows.map(({ doc, d, loop }) => {
        const project = projects.get(d.projectId);
        const last = loop.sendBacks.filter((s) => s.counted !== false).slice(-1)[0] || null;
        return {
          id: doc.id,
          projectId: d.projectId || null,
          project: project ? project.name : null,
          title: d.title || "",
          type: d.type || null,
          category: d.category || null,
          testSummary: d.testSummary || null,
          desc: d.desc || "",
          previewUrl: safeHref(d.previewUrl),
          testVersion: d.testVersion || null,
          testRound: Math.max(1, loop.testRound || 0),
          sendBackCount: loop.sendBackCount,
          inTestingLoop: loop.testRound >= testRounds.LOOP_ROUND,
          lastSendBack: last ? { at: last.at, by: last.by, who: last.who, category: last.category, line: last.line, cause: rework.causeLabel(last.cause), route: rework.routeText(last) || null } : null,
          deployCommit: d.deployCommit || null,
          ...previewStateFields(d),
          trainTest: trainTestOut(d),
          ...approverOut(d),
          board: `${PUBLIC_ORIGIN}/#item-${doc.id}`,
        };
      });

      const projectLabel = a.projectId ? ((projects.get(String(a.projectId)) || {}).name || a.projectId) : "every project";
      const headline = `Ready for Testing — ${projectLabel}`;
      const rebuilding = cards.filter((c) => c.previewState === "rebuilding").length;
      const running = cards.filter((c) => c.trainTest && (c.trainTest.state === "running" || c.trainTest.state === "starting")).length;
      const looping = cards.filter((c) => c.inTestingLoop).length;
      const counts = [looping ? `${looping} in a testing loop (round ${testRounds.LOOP_ROUND} or later, listed first)` : "", rebuilding ? `${rebuilding} link${rebuilding === 1 ? "" : "s"} rebuilding` : "", running ? `${running} with tests running` : ""].filter(Boolean).join(", ");
      const cut = snap.size >= MAX_READ_DOCS ? openCutNote(a.projectId) : "";
      const payload = { ...(cut ? { truncated: true, note: cut } : {}), kind: "ready-for-testing", projectId: a.projectId || null, projectLabel, count: cards.length, items: cards };
      return boardToolResult(
        `${cut ? `${cut} ` : ""}${headline}: ${cards.length} ticket(s) waiting on review${counts ? `; ${counts}` : ""}. Read-only — this view can't change status.`,
        payload,
      );
    },
  },
  {
    name: "get_approved_for_deployment_board",
    description: "Show the Approved for Deployment column: every ticket already tested and confirmed, just waiting to be merged, as a card with its deploy/train context (on the train + which branch, or its own PR). This is an MCP App — a host that supports MCP Apps (claude.ai, Claude Desktop) renders the cards inline in the conversation; every host also gets the same data as plain text/JSON. Read-only — this view can't change status; when a project's whole train is approved and Ready for Testing is empty for it, this names approve_deploy_to_main as the tool that actually fires Deploy to Main. Prefer this over list_backlog_items when asked what is approved or waiting to deploy.",
    scope: "board.read",
    _meta: boardToolMeta("approved-for-deployment"),
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Restrict to one project (from list_projects). Omit to see every project's Approved for Deployment column at once — deploy-readiness can only be reported with a projectId, since it's a per-train question. For a project in a release group the column and the readiness are the shared train's (every member project), and blockedBy names what holds it." },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      const projects = await loadProjectsById();
      if (a.projectId && !projects.has(String(a.projectId))) return toolError(`No project with id ${a.projectId}. Call list_projects first.`);
      // With a projectId in a release group, the column is the shared train's:
      // every member project's approved tickets, each tagged with its project.
      const guard = a.projectId ? await deployGuardForProject(String(a.projectId)) : null;
      const scopeIds = a.projectId ? (guard && guard.releaseGroup ? guard.releaseGroup.projectIds : [String(a.projectId)]) : [null];
      const rows = [];
      let cut = "";
      for (const pid of scopeIds) {
        let q = db().collection("backlogItems").where("status", "==", "ready-to-publish");
        if (pid) q = q.where("projectId", "==", pid);
        const snap = await q.limit(MAX_READ_DOCS).get();
        if (snap.size >= MAX_READ_DOCS) cut = openCutNote(pid);
        snap.forEach((doc) => {
          const d = doc.data() || {};
          if ((d.status || "backlog") !== "ready-to-publish") return;
          if (!membership.canSeeTicket(d, session)) return;
          rows.push({ doc, d });
        });
      }
      rows.sort((x, y) => (y.d.updatedAt?.toMillis?.() || 0) - (x.d.updatedAt?.toMillis?.() || 0));

      const cards = rows.map(({ doc, d }) => {
        const project = projects.get(d.projectId);
        return {
          id: doc.id,
          projectId: d.projectId || null,
          project: project ? project.name : null,
          title: d.title || "",
          type: d.type || null,
          category: d.category || null,
          testSummary: d.testSummary || null,
          desc: d.desc || "",
          previewUrl: safeHref(d.previewUrl),
          testVersion: d.testVersion || null,
          onTrain: !!d.deployCommit,
          deployCommit: d.deployCommit || null,
          prNumber: d.prNumber || null,
          deployBranch: (guard && guard.releaseGroup && guard.releaseGroup.projectIds.includes(d.projectId) ? guard.releaseGroup.deployBranch : (project && project.deployBranch)) || null,
          ...previewStateFields(d),
          trainTest: trainTestOut(d),
          ...approverOut(d),
          board: `${PUBLIC_ORIGIN}/#item-${doc.id}`,
        };
      });

      const projectLabel = a.projectId ? ((projects.get(String(a.projectId)) || {}).name || a.projectId) : "every project";
      const readyLine = guard ? (guard.ok
        ? (guard.releaseGroup
          ? `The ${guard.releaseGroup.name} release group's whole shared train is Approved for Deployment — ask your agent to call approve_deploy_to_main (from any project in the group) to fire Deploy to Main.`
          : "This project's whole train is Approved for Deployment — ask your agent to call approve_deploy_to_main to fire Deploy to Main.")
        : guard.reason) : null;
      const headline = `Approved for Deployment — ${projectLabel}`;
      const rebuilding = cards.filter((c) => c.previewState === "rebuilding").length;
      const running = cards.filter((c) => c.trainTest && (c.trainTest.state === "running" || c.trainTest.state === "starting")).length;
      const counts = [rebuilding ? `${rebuilding} link${rebuilding === 1 ? "" : "s"} rebuilding` : "", running ? `${running} with tests running` : ""].filter(Boolean).join(", ");
      const payload = {
        ...(cut ? { truncated: true, note: cut } : {}),
        kind: "approved-for-deployment", projectId: a.projectId || null, projectLabel, count: cards.length,
        readyToDeploy: guard ? guard.ok || guard.inFlight === true : null, readyLine, items: cards,
        releaseGroup: guard ? (guard.releaseGroup || null) : null,
        blockedBy: guard ? (guard.blockedBy || []) : [],
      };
      return boardToolResult(
        `${cut ? `${cut} ` : ""}${headline}: ${cards.length} ticket(s) waiting to ship${counts ? `; ${counts}` : ""}.${readyLine ? ` ${readyLine}` : ""}`,
        payload,
      );
    },
  },
  // ── The one deliberate, logged exception to "nothing here deploys" ──────
  // Every other tool in this file is read/file/comment/documentation only —
  // see this file's own header. This is the single, narrowly-scoped carve-
  // out: it fires the exact same trigger the console's own "Deploy to Main"
  // button writes (projects/{id}.deployNotifyRequestedAt, watched by
  // notifyOnProjectReadyToDeploy in index.js), so it merges nothing itself —
  // the existing Routine still verifies the train and the existing pipeline
  // still does the real merge. Gated to board.write (never a viewer, same as
  // every other write tool) and logged to mcpAuditLog like every other write
  // here. The one thing that's genuinely new is the guard below, which this
  // tool must enforce itself since notifyOnProjectReadyToDeploy does not —
  // deployGuardForProject mirrors deployNotifyButtonHTML's client-side gate
  // exactly, so calling this tool directly can never fire a deploy the
  // console's own button would currently be hiding.
  {
    name: "approve_deploy_to_main",
    // Approval routing (5IrenAlxufZqgRYWz2Dn): the project's own deployment
    // owner, and admins — checked in run() (deployOwnerRefusal); board.write
    // keeps viewers out.
    description: "Admins and the project's own deployment owner only. Fire this project's Deploy to Main trigger — exactly the same action as clicking the board's own 'Deploy to Main' button. It does not merge anything itself: it only fires the existing Routine, which verifies the train and the existing pipeline then merges it. Only offered when every ticket on this project's deployment train is already Approved for Deployment and Ready for Testing is empty for it — the same condition that shows the console's own button — and refuses otherwise, naming what's blocking it. While the release is already deploying, resuming or waiting for its tests it refuses with \"Already deploying, no need to click.\" and changes nothing: do not call it again, the release goes ahead by itself. A project in a release group shares one train with the group's other projects: readiness is the whole group's, and each member's deployment owner deploys it with their own project's id. Logged to mcpAuditLog under your email.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string", description: "Which project (from list_projects)." } },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId || "");
      const projectSnap = await db().collection("projects").doc(projectId).get();
      if (!projectSnap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const deployRefusal = await deployOwnerRefusal(projectId, projectSnap.data() || {}, session);
      if (deployRefusal) return toolError(deployRefusal);

      const guard = await deployGuardForProject(projectId);
      if (!guard.ok) return toolError(guard.reason);

      // Checked again as it is written: the pipeline can resume this release
      // by itself between the guard's read and this write (23 Dec 2026).
      const inFlight = await db().runTransaction(async (tx) => {
        const why = await deployInFlightReason((id) => tx.get(db().collection("projects").doc(id)), projectId, guard.trainIds);
        if (why) return why;
        tx.set(db().collection("projects").doc(projectId), {
          deployNotifyRequestedAt: FieldValue.serverTimestamp(),
          // Provenance, same spirit as create_backlog_item's createdVia/
          // createdByEmail — not a train field (see PROJECT_WRITABLE_FIELDS'
          // own comment on what counts as one) and not read by the pipeline,
          // just an audit trail on the project doc itself.
          deployNotifyRequestedVia: "mcp",
          deployNotifyRequestedByEmail: session.email,
        }, { merge: true });
        return null;
      });
      if (inFlight) return toolError(inFlight);

      await audit(session, "approve_deploy_to_main", {
        projectId, deployCount: guard.deployItems.length,
        itemIds: guard.deployItems.map((i) => i.id),
      });

      return textResult({
        fired: true, projectId, deployCount: guard.deployItems.length,
        ...(guard.releaseGroup ? { releaseGroup: guard.releaseGroup } : {}),
        itemIds: guard.deployItems.map((i) => i.id),
        note: "This fires the same Routine the console's own Deploy to Main button fires — it verifies the train and merges it. This call returns before that finishes; check the project's trainStatus (list_projects) or the board itself afterward.",
      });
    },
  },
  {
    name: "finalise_project",
    role: "admin",
    description: "ADMIN ONLY. Mark a project Finalised: a permanent freeze, distinct from the temporary train lock. From then on no new backlog items can be filed against it and no builds can be sent (the board and MCP both refuse with a message). The project's current artifact link and update time are captured as a numbered frozen version, and the project records that version, who froze it and when. Logged to mcpAuditLog and the project's finalisedLog. Only backlog-tracker projects — the Staff Kanban has no finalised state. An admin undoes it with unfreeze_project, which needs a reason.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string", description: "Which project (from list_projects)." } },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId || "");
      const projectRef = db().collection("projects").doc(projectId);
      const snap = await projectRef.get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const project = snap.data() || {};
      if (project.finalised) return toolError(`${project.name || projectId} is already Finalised (version ${finalisedOut(project).version}). Nothing changed.`);
      const log = Array.isArray(project.finalisedLog) ? project.finalisedLog : [];
      const version = log.filter((e) => e && e.action === "finalise").length + 1;
      const email = String(session.email || "").trim().toLowerCase();
      const now = new Date();
      const finalised = {
        version, at: now, byEmail: email,
        artifactUrl: project.artifactUrl || null, artifactUpdatedAt: project.artifactUpdatedAt || null,
      };
      await projectRef.set({
        finalised,
        finalisedLog: FieldValue.arrayUnion({ action: "finalise", version, at: now, byEmail: email, via: "mcp", artifactUrl: finalised.artifactUrl }),
      }, { merge: true });
      await audit(session, "finalise_project", { projectId, version });
      return textResult({
        finalised: true, projectId, version, byEmail: email, at: now.toISOString(),
        artifactUrl: finalised.artifactUrl,
        note: finalised.artifactUrl ? "The current artifact link is recorded as this frozen version." : "The project has no artifact yet, so the frozen version records none.",
      });
    },
  },
  {
    name: "unfreeze_project",
    role: "admin",
    description: "ADMIN ONLY. Undo a project's Finalised freeze. A reason is required and is recorded in the project's finalisedLog and mcpAuditLog. Filing items and sending builds work again straight away.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Which project (from list_projects)." },
        reason: { type: "string", description: "Why the freeze is being lifted. Required." },
      },
      required: ["projectId", "reason"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId || "");
      const reason = String(args.reason || "").trim().slice(0, 1000);
      if (!reason) return toolError("A reason is required to unfreeze a project.");
      const projectRef = db().collection("projects").doc(projectId);
      const snap = await projectRef.get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const project = snap.data() || {};
      if (!project.finalised) return toolError(`${project.name || projectId} is not Finalised. Nothing changed.`);
      const version = finalisedOut(project).version;
      const email = String(session.email || "").trim().toLowerCase();
      await projectRef.set({
        finalised: null,
        finalisedLog: FieldValue.arrayUnion({ action: "unfreeze", version, at: new Date(), byEmail: email, via: "mcp", reason }),
      }, { merge: true });
      await audit(session, "unfreeze_project", { projectId, version, reason });
      return textResult({ finalised: false, projectId, unfrozenVersion: version, reason });
    },
  },
  // ── Two more admin-only carve-outs (Rob, 20 Oct 2026, ticket Ysh0yuU9z643E0uisr51) ──
  // So the first two pipeline approvals can be given by voice the way
  // approve_deploy_to_main gives the third. Each makes exactly the writes the
  // board's own button makes, behind the same guards, for tickets named by
  // id (never "everything"), and is audit-logged. Neither moves a card by
  // any other route: send_to_build only asks for a build (the pipeline moves
  // the card), approve_for_deployment is the same Ready for Testing →
  // Approved for Deployment batch the Approve click writes.
  {
    name: "send_to_build",
    role: "admin",
    description: "ADMIN ONLY. Send named Backlog tickets to be built — exactly the same action as ticking them and clicking the board's 'Ready for Dev'. It writes the project's notifyRequestedAt and notifyItemIds; the existing Cloud Function then starts one build session per ticket and the pipeline moves the cards. Takes explicit ticket ids (never 'everything in Backlog'). A slice of a ticket that was cut up takes the group's other unsent slices with it. Returns which tickets fire now, which are queued behind a same-area ticket and which are held for a dependency (and whether that dependency was sent). Refuses the whole call if the project's train is locked (a release is closing), unless every ticket named is a fix for a ticket on that release (releaseFix, set with update_backlog_item) and its merge is not running; or if a ticket is not in this project's Backlog, is blocked waiting on an answer, is already packaged, or is already being built. Logged to mcpAuditLog under your email.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Which project (from list_projects)." },
        itemIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Ids of the Backlog tickets to build (from list_backlog_items)." },
      },
      required: ["projectId", "itemIds"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId || "");
      const ids = [...new Set((Array.isArray(args.itemIds) ? args.itemIds : []).map((x) => String(x || "").trim()).filter(Boolean))];
      if (!ids.length) return toolError("itemIds must name at least one Backlog ticket. This tool never sends 'everything' — list_backlog_items shows the ids.");
      if (ids.length > 50) return toolError("At most 50 tickets per call.");
      const projectRef = db().collection("projects").doc(projectId);
      const projectSnap = await projectRef.get();
      if (!projectSnap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const project = projectSnap.data() || {};

      const frozen = finalisedRefusal(project, "no builds can be sent");
      if (frozen) return toolError(frozen);

      // The board hides Ready for Dev while the train is closing, except on a
      // ticket that fixes one on that very train (PglMzjEGriViQfHEnC4k).
      const release = project.trainLocked ? await releaseTicketsOf(projectId, project) : null;
      const fixes = (id) => !release.merging && cardState.isReleaseFix(release.items.find((i) => i.id === id), release.items);
      if (release && !ids.every(fixes)) {
        return toolError(`${project.name || projectId}'s deployment train is locked: a release is closing (the first ticket has been approved). Finish Ready for Testing and Deploy to Main first — the board hides Ready for Dev for the same reason.${release.merging ? "" : ` Only a ticket marked as a fix for one on this release can be built now: ${cardState.FIX_ROUTE} with update_backlog_item (releaseFix).`}`);
      }

      const snap = await db().collection("backlogItems").where("projectId", "==", projectId).get();
      const byId = new Map();
      snap.forEach((d) => byId.set(d.id, Object.assign({ id: d.id }, d.data())));
      const inFlight = new Set(inFlightItemIds(project.notifyRoutine, [...byId.values()]));

      const problems = [];
      for (const id of ids) {
        const it = byId.get(id);
        if (!it) { problems.push(`${id}: not a ticket of this project`); continue; }
        const label = `${id} "${it.title || ""}"`;
        if ((it.status || "backlog") !== "backlog") problems.push(`${label}: is in ${it.status}, not Backlog`);
        else if (it.blocked && it.blocked.reason) problems.push(`${label}: is blocked (${it.blocked.reason}) — answer it on the card first`);
        else if (it.patchReady) problems.push(`${label}: is already packaged and waiting on the pipeline`);
        else if (inFlight.has(id)) problems.push(`${label}: is already being built`);
      }
      if (problems.length) return toolError(`Nothing was sent. ${problems.join("; ")}.`);

      // The order the build trigger will fire them in (functions/build-order.js):
      // a ticket whose dependency is still in Backlog is held, and tickets in
      // the same area are built three at a time, the rest queued.
      // One slice of a ticket sends the others nobody has sent yet with it.
      const sent = buildOrder.withUnsentSlices(ids, [...byId.values()]);
      const clickItems = sent.map((id) => byId.get(id));
      const outside = [...new Set(clickItems.flatMap((i) => (Array.isArray(i.dependsOnItemIds) ? i.dependsOnItemIds : [])))].filter((id) => !sent.includes(id));
      const depsById = {};
      const fetchIds = [];
      for (const id of outside) { if (byId.has(id)) depsById[id] = byId.get(id); else fetchIds.push(id); }
      if (fetchIds.length) Object.assign(depsById, await buildOrder.readDependencies(fetchIds, getAllData));
      const plan = buildOrder.planBuildOrder(clickItems, { depsById, building: [...byId.values()].filter((i) => inFlight.has(i.id)) });

      await projectRef.set({
        notifyRequestedAt: FieldValue.serverTimestamp(),
        notifyItemIds: sent,
        // Same field the board's click writes, so a member's own bound Routine is used.
        notifyRequestedByEmail: session.email,
        notifyRequestedVia: "mcp",
      }, { merge: true });

      await audit(session, "send_to_build", { projectId, itemIds: sent, count: sent.length });

      return textResult({
        sent: true, projectId, count: sent.length, itemIds: sent,
        fired: plan.fire.map((i) => ({ id: i.id, title: i.title || "" })),
        queued: plan.queued.map((q) => ({ id: q.item.id, title: q.item.title || "", after: q.after })),
        held: plan.held.map((h) => ({ id: h.item.id, title: h.item.title || "", waitingFor: h.waitingFor.map((w) => ({ id: w.id, title: w.title, notSent: !w.building })) })),
        summary: plan.summary,
        note: "This is the same request the board's Ready for Dev button makes: one build session starts per ticket that can build now (fired); a ticket whose dependency is still in Backlog is held and starts by itself when that dependency reaches Ready for Testing; tickets likely to touch the same files build three at a time, and the rest are queued and start as each one lands. The pipeline moves each card to Ready for Testing when it lands. This call returns before that — watch the board or list_backlog_items.",
      });
    },
  },
  {
    name: "approve_for_deployment",
    // Approval routing (5IrenAlxufZqgRYWz2Dn): each ticket's routed approver
    // (its project's product owner when flagged "Needs product owner test",
    // else its technical approver), and admins — checked per ticket in run().
    description: "Admins, and each ticket's routed approver (the project's product owner for a ticket flagged Needs product owner test, otherwise its technical approver). Approve named Ready for Testing tickets for deployment — exactly the same action as ticking them and clicking the board's 'Approved for Deployment'. It moves them to Approved for Deployment, records you as the approver and locks the project's train (no new ticket joins this release). It does not deploy: approve_deploy_to_main does that once the whole train is approved. Takes explicit ticket ids. Refuses the whole call if a ticket is not in this project's Ready for Testing or is marked for revert; and refuses tickets whose train tests are not green (still running, failed or not run) unless acknowledgeTests is true — say that to the person first, since an approved ticket that goes red is not sent back automatically. Logged to mcpAuditLog under your email.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Which project (from list_projects)." },
        itemIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Ids of the Ready for Testing tickets to approve (from get_ready_for_testing_board)." },
        acknowledgeTests: { type: "boolean", description: "Only true when the person has been told which tickets' tests are not green and still wants them approved. Default false." },
      },
      required: ["projectId", "itemIds"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId || "");
      const ids = [...new Set((Array.isArray(args.itemIds) ? args.itemIds : []).map((x) => String(x || "").trim()).filter(Boolean))];
      if (!ids.length) return toolError("itemIds must name at least one Ready for Testing ticket. This tool never approves 'everything' — get_ready_for_testing_board shows the ids.");
      if (ids.length > 50) return toolError("At most 50 tickets per call.");
      const projectRef = db().collection("projects").doc(projectId);
      const projectSnap = await projectRef.get();
      if (!projectSnap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);

      const snap = await db().collection("backlogItems").where("projectId", "==", projectId).get();
      const byId = new Map();
      snap.forEach((d) => byId.set(d.id, Object.assign({ id: d.id }, d.data())));

      const problems = [];
      const warnings = [];
      const TEST_WORDS = { starting: "tests still running", running: "tests still running", failed: "tests failed", "not-run": "tests not run" };
      for (const id of ids) {
        const it = byId.get(id);
        if (!it) { problems.push(`${id}: not a ticket of this project`); continue; }
        const label = `${id} "${it.title || ""}"`;
        if (it.status !== "ready-for-testing") { problems.push(`${label}: is in ${it.status || "backlog"}, not Ready for Testing`); continue; }
        // A genuine no-deploy card has its own confirm-tested path on the board.
        if (it.noDeploymentRequired && !it.deployCommit) { problems.push(`${label}: needs no deployment — confirm it tested on the board`); continue; }
        if (it.revertRequested === true) { problems.push(`${label}: is marked for revert (Failed testing)`); continue; }
        if (!approvalRouting.canApproveItem({ email: session.email, isAdmin: atLeast(session.role, "admin") }, it, projectSnap.data() || {})) {
          const r = approvalRouting.routedApprover(it, projectSnap.data() || {});
          problems.push(`${label}: is signed off by ${r.email ? `its ${r.label.toLowerCase()}, ${r.email}` : `an admin (the project has no ${r.label.toLowerCase()})`}, not you`);
          continue;
        }
        // Same rule as card-test-status.js currentTrainTest/approvalWarningLines.
        const t = it.trainTest;
        if (t && typeof t === "object" && it.deployCommit && t.sha === it.deployCommit && TEST_WORDS[t.state]) {
          warnings.push(`${it.title || id} — ${TEST_WORDS[t.state]}`);
        }
      }
      if (problems.length) return toolError(`Nothing was approved. ${problems.join("; ")}.`);
      if (warnings.length && args.acknowledgeTests !== true) {
        return toolError(`Nothing was approved. ${warnings.join("; ")}. An approved ticket that goes red is not sent back automatically and the deploy holds until someone fixes it. Tell the person, and if they still want these approved call again with acknowledgeTests: true.`);
      }

      const email = String(session.email || "").trim().toLowerCase();
      const batch = db().batch();
      ids.forEach((id) => {
        batch.update(db().collection("backlogItems").doc(id), Object.assign({
          status: "ready-to-publish",
          updatedAt: FieldValue.serverTimestamp(),
        }, email ? { approvedByEmail: email, approvedAt: FieldValue.serverTimestamp() } : {}, { approvedVia: "mcp" }));
      });
      await batch.commit();
      // The first approval closes the train, as the board's click does — for
      // every member of a release group, which shares the one train
      // (otherwise the other member's late patches would land on a closing train).
      const projectData = projectSnap.data() || {};
      let lockIds = [projectId];
      if (projectData.releaseGroupId) {
        const gSnap = await db().collection("releaseGroups").doc(String(projectData.releaseGroupId)).get();
        if (gSnap.exists) lockIds = releaseGroups.trainProjectIdsOf(releaseGroups.withReleaseGroup({ id: projectId, ...projectData }, [{ id: gSnap.id, ...gSnap.data() }]));
      }
      for (const lockId of lockIds) await db().collection("projects").doc(lockId).set({ trainLocked: true }, { merge: true });

      await audit(session, "approve_for_deployment", { projectId, itemIds: ids, count: ids.length, testsAcknowledged: warnings.length > 0 });

      return textResult({
        approved: true, projectId, count: ids.length, itemIds: ids,
        testsAcknowledged: warnings.length ? warnings : [],
        note: "These tickets are now Approved for Deployment. Nothing has been deployed: once Ready for Testing is empty for this project, approve_deploy_to_main fires Deploy to Main.",
      });
    },
  },
  {
    name: "fail_testing",
    role: "admin",
    description: "ADMIN ONLY. Send named Ready for Testing or Approved for Deployment tickets back — the same 'Something's wrong — send it back' action as the board's 'Failed testing' button. Each ticket goes to Backlog with the reason recorded as its lastFailureReason and a note. The advisor then picks the quickest safe way to act on all of it, within 10 minutes: correct a document, put the same change back, or revert and rebuild. Without a decision its commits are reverted off the train and it is rebuilt. Takes explicit ticket ids (never 'everything') and works for any project. Always name the cause: a call without one is refused. Unrelated test and conflict with another ticket are recorded but never count towards the advisor taking the ticket over. An Approved ticket comes off the train the same way; its release waits only until it is off, and its rebuild starts once that release has merged. Refuses the whole call if a ticket is in neither column of this project, is already marked for revert, needs no deployment, or its release is being merged. Logged to mcpAuditLog under your email.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Which project (from list_projects)." },
        itemIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Ids of the tickets that failed (from get_ready_for_testing_board or get_approved_for_deployment_board)." },
        reason: { type: "string", maxLength: 2000, description: "What failed, recorded on each ticket. Optional but strongly recommended: the rebuild reads it." },
        cause: { type: "string", enum: rework.CAUSE_KEYS, description: "Why it goes back. Several reasons: the first of these that applies." },
        category: { type: "string", enum: FAILED_TESTING_CATEGORIES, description: "The kind of miss. Default 'Other'." },
      },
      required: ["projectId", "itemIds", "cause"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId || "");
      const ids = [...new Set((Array.isArray(args.itemIds) ? args.itemIds : []).map((x) => String(x || "").trim()).filter(Boolean))];
      if (!ids.length) return toolError("itemIds must name at least one Ready for Testing or Approved for Deployment ticket. This tool never fails 'everything' — get_ready_for_testing_board and get_approved_for_deployment_board show the ids.");
      if (ids.length > 50) return toolError("At most 50 tickets per call.");
      const cause = rework.causeKey(args.cause);
      if (!cause) return toolError(`Nothing was sent back. cause must say why, as one of: ${rework.CAUSES.map((c) => `${c.key} (${c.label})`).join(", ")}.`);
      const reason = String(args.reason || "").trim().slice(0, 2000);
      const category = FAILED_TESTING_CATEGORIES.includes(args.category) ? args.category : "Other";
      const projectSnap = await db().collection("projects").doc(projectId).get();
      if (!projectSnap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);

      const snap = await db().collection("backlogItems").where("projectId", "==", projectId).get();
      const byId = new Map();
      snap.forEach((d) => byId.set(d.id, Object.assign({ id: d.id }, d.data())));

      const problems = [];
      for (const id of ids) {
        const it = byId.get(id);
        if (!it) { problems.push(`${id}: not a ticket of this project`); continue; }
        const label = `${id} "${it.title || ""}"`;
        if (!["ready-for-testing", "ready-to-publish"].includes(it.status)) problems.push(`${label}: is in ${it.status || "backlog"}, not Ready for Testing or Approved for Deployment`);
        else if (it.revertRequested === true) problems.push(`${label}: is already marked for revert`);
        else if (it.status === "ready-to-publish") {
          // As the board: an Approved card with nothing to deploy has nothing to
          // take off, and one that is merging can no longer be stopped.
          const train = projectSnap.data() || {};
          if (it.noDeploymentRequired && !it.deployCommit) problems.push(`${label}: needs no deployment, so it is on no train`);
          else if (it.mergeReady === true || (train.trainStatus === "deploying" && !train.trainHold) || train.trainStatus === "awaiting-human-merge") problems.push(`${label}: its release is being merged now`);
        }
      }
      if (problems.length) return toolError(`Nothing was sent back. ${problems.join("; ")}.`);

      const at = new Date();
      const text = reason || "No reason given.";
      const batch = db().batch();
      ids.forEach((id) => {
        // Testing rounds: the send-back is recorded here; the automation asks the
        // advisor what to do about it (functions/triage.js).
        const loop = testRounds.recordSendBack(byId.get(id), { at, by: "person", who: session.email, category, text, cause });
        const ref = db().collection("backlogItems").doc(id);
        const stored = ticketContext.prepareNote(ref, { author: session.email, via: "mcp", text: `Failed testing [${category}] (via MCP): ${text}`, at });
        stored.write(batch);
        batch.update(ref, {
          status: "backlog",
          revertRequested: true,
          // The usual ending: reverted, then rebuilt. The advisor may pick a quicker one.
          rebuildAfterRevert: true,
          ...(loop || {}),
          lastFailureReason: { category, cause, text, action: "failed-testing", at, who: session.email },
          notes: FieldValue.arrayUnion(stored.note),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
      await batch.commit();

      const approved = ids.filter((id) => byId.get(id).status === "ready-to-publish");
      await audit(session, "fail_testing", { projectId, itemIds: ids, count: ids.length, cause, category, reason: reason || null, ...(approved.length ? { fromApproved: approved } : {}) });

      return textResult({
        sentBack: true, projectId, count: ids.length, itemIds: ids, cause, category, ...(approved.length ? { fromApproved: approved } : {}),
        note: "These tickets are back in Backlog. The advisor picks the quickest safe fix for each within 10 minutes; without a decision its commits are reverted off the train and it is rebuilt by itself. Deploy to Main waits meanwhile. This call returns before that — watch the board, or get_backlog_item's reworkLog.",
      });
    },
  },
  {
    name: "get_project_docs",
    description: "A project's Requirements and README markdown, its additional documents, and every interface contract it shares with another project. Also docsSync: whether the board copies of Requirements/README and every mirrored document are in step with main. It refreshes whenever main moves (not only after that project's own deploy); mergeCommit is the head last checked, error is why a sync was refused, attemptedCommit the commit that failed, skipped why nothing was synced, and mirroredDocs one {docId, name, sourcePath, sourceCommit, ok, error} per mirror. Returns every document's FULL text, which for a project with many or large documents is hundreds of thousands of characters — for those, use list_project_documents (no text, with search) and get_project_document (one document, paged or by section) instead.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        include: {
          type: "array", description: "Which blocks to return; default all.",
          items: { type: "string", enum: ["requirements", "readme", "docs", "interfaces"] },
        },
      },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args) {
      const want = Array.isArray(args.include) && args.include.length ? args.include : ["requirements", "readme", "docs", "interfaces"];
      const projectId = String(args.projectId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}.`);
      const p = snap.data() || {};
      const out = { projectId, name: p.name || "", type: ENTITY_TYPES.includes(p.type) ? p.type : null };
      if (want.includes("requirements")) out.requirementsMd = await readProjectDoc(projectId, "requirements", p);
      if (want.includes("readme")) out.readmeMd = await readProjectDoc(projectId, "readme", p);
      out.artifactUrl = p.artifactUrl || null;
      out.artifactUpdatedAt = tsToISO(p.artifactUpdatedAt);
      // Whether the repo copy of Requirements/README and the board copy agree
      // (written by the post-merge sync in run-backlog-automation.js). A
      // Deploy run reads this before declaring a project live; error is the
      // reason a sync was refused, null when it last succeeded.
      const ds = p.docsSync && typeof p.docsSync === "object" ? p.docsSync : null;
      out.docsSync = ds
        ? {
            mergeCommit: ds.mergeCommit || null,
            requirementsCommit: ds.requirementsCommit || null,
            readmeCommit: ds.readmeCommit || null,
            syncedAt: tsToISO(ds.syncedAt),
            error: ds.error || null,
            errorAt: tsToISO(ds.errorAt),
            manifestPath: ds.manifestPath || null,
            attemptedCommit: ds.attemptedCommit || null,
            skipped: ds.skipped || null,
            mirroredDocs: Array.isArray(ds.mirroredDocs)
              ? ds.mirroredDocs.filter((m) => m && typeof m === "object").map((m) => ({ docId: m.docId || null, name: m.name || "", sourcePath: m.sourcePath || null, sourceCommit: m.sourceCommit || null, ok: m.ok === true, error: m.error || null }))
              : [],
            unlisted: Array.isArray(ds.unlisted) ? ds.unlisted.map((u) => ({ id: u && u.id || null, name: u && u.name || "" })) : [],
            lastMergeCommit: p.lastMergeCommit || null,
            lastMergeAt: tsToISO(p.lastMergeAt),
          }
        : null;
      if (want.includes("docs")) {
        out.documents = [];
        (await db().collection("projectDocs").where("projectId", "==", projectId).get())
          .forEach((d) => {
            const v = d.data() || {};
            out.documents.push({ id: d.id, name: v.name || "", contentMd: v.contentMd || "", updatedAt: tsToISO(v.updatedAt), updatedByEmail: v.updatedByEmail || null, sourcePath: v.sourcePath || null, kind: v.sourcePath ? "mirror" : "board" });
          });
        out.documents.sort((a, b) => a.name.localeCompare(b.name));
      }
      if (want.includes("interfaces")) {
        out.interfaces = [];
        (await db().collection("interfaces").where("projectIds", "array-contains", projectId).get())
          .forEach((d) => { out.interfaces.push(describeInterface(d.id, d.data())); });
      }
      return textResult(out);
    },
  },
  {
    name: "list_project_documents",
    description: "List a project's documents WITHOUT their text, or search them. Returns Requirements and README ({id, chars, sourceCommit, updatedAt}), every additional document ({id, name, chars, updatedAt, updatedByEmail, sourcePath, sourceCommit, kind} — kind \"mirror\" means the next repo sync overwrites it, \"board\" means it lives only here), and the interface contracts the project shares ({id, name, chars, updatedAt}). Long lists page: totalDocuments and nextOffset (pass it back as offset; null on the last page). With query (2-200 characters) it instead searches names and text of all of them, case-insensitively, and returns {matchedTotal, matches:[{docId, docName, heading, offset, snippet}]} — at most 5 per document and 50 in all; read a hit with get_project_document using its docId and offset (or its heading as section). Use this instead of get_project_docs for a project with many or large documents.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        query: { type: "string", description: "Search names and text. 2-200 characters." },
        offset: { type: "integer", minimum: 0, description: "Row index to continue a long document list from (the previous result's nextOffset)." },
      },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args) {
      const projectId = String(args.projectId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}.`);
      const p = snap.data() || {};
      const compact = (o) => textResult(JSON.stringify(o));
      const hasQuery = args.query !== undefined && args.query !== null;
      const query = hasQuery ? String(args.query).trim() : "";
      if (hasQuery && (query.length < 2 || query.length > 200)) return toolError("query must be 2 to 200 characters.");
      let offset = 0;
      if (args.offset !== undefined && args.offset !== null) {
        offset = Number(args.offset);
        if (!Number.isInteger(offset) || offset < 0) return toolError("offset must be a non-negative integer.");
      }

      const docs = [];
      (await db().collection("projectDocs").where("projectId", "==", projectId).get()).forEach((d) => {
        const v = d.data() || {};
        docs.push({
          id: d.id, name: v.name || "", text: typeof v.contentMd === "string" ? v.contentMd : "",
          updatedAt: tsToISO(v.updatedAt), updatedByEmail: v.updatedByEmail || null,
          sourcePath: v.sourcePath || null, sourceCommit: v.sourceCommit || null,
        });
      });
      docs.sort((a, b) => a.name.localeCompare(b.name));
      const ifaces = [];
      (await db().collection("interfaces").where("projectIds", "array-contains", projectId).get()).forEach((d) => {
        const v = d.data() || {};
        ifaces.push({ id: d.id, name: v.name || "", text: typeof v.contentMd === "string" ? v.contentMd : "", updatedAt: tsToISO(v.updatedAt) });
      });
      ifaces.sort((a, b) => a.name.localeCompare(b.name));

      if (hasQuery) {
        const rx = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        const sources = [];
        for (const kind of ["requirements", "readme"]) {
          const loaded = await loadDocumentForRead(projectId, p, kind);
          sources.push({ docId: kind, docName: loaded.name, text: loaded.text });
        }
        for (const d of docs) sources.push({ docId: d.id, docName: d.name, text: d.text });
        for (const i of ifaces) sources.push({ docId: i.id, docName: i.name, text: i.text });
        let matchedTotal = 0;
        const matches = [];
        for (const src of sources) {
          const cap = Math.min(DOC_QUERY_PER_DOC, DOC_QUERY_TOTAL - matches.length);
          const named = src.docName.toLowerCase().includes(query.toLowerCase());
          const inText = searchText(src.text, outlineOf(src.text), rx, Math.max(0, cap - (named ? 1 : 0)));
          matchedTotal += inText.total + (named ? 1 : 0);
          if (cap <= 0) continue;
          if (named) matches.push({ docId: src.docId, docName: src.docName, heading: null, offset: 0, snippet: clip(src.docName, DOC_SNIPPET_MAX), in: "name" });
          for (const h of inText.hits) matches.push({ docId: src.docId, docName: src.docName, heading: h.heading, offset: h.offset, snippet: h.snippet });
        }
        return compact({ projectId, query, matchedTotal, matches });
      }

      const pointers = p.docs && typeof p.docs === "object" ? p.docs : {};
      const top = {};
      for (const kind of ["requirements", "readme"]) {
        const ptr = pointers[kind];
        if (ptr && typeof ptr === "object" && typeof ptr.chars === "number") {
          top[kind] = { id: kind, chars: ptr.chars, sourceCommit: ptr.sourceCommit || null, updatedAt: tsToISO(ptr.updatedAt) };
        } else {
          const loaded = await loadDocumentForRead(projectId, p, kind);
          top[kind] = { id: kind, chars: loaded.text.length, sourceCommit: loaded.meta.sourceCommit, updatedAt: loaded.meta.updatedAt };
        }
      }
      const out = {
        projectId, requirements: top.requirements, readme: top.readme,
        interfaces: ifaces.map((i) => ({ id: i.id, name: i.name, chars: i.text.length, updatedAt: i.updatedAt })),
        totalDocuments: docs.length, offset, documents: [], nextOffset: null,
      };
      if (offset > docs.length) return toolError(`offset ${offset} is past the end: this project has ${docs.length} documents.`);
      // Rows go on this page until the next would push the text over the limit.
      let size = JSON.stringify(Object.assign({}, out, { nextOffset: 999999 })).length;
      let i = offset;
      for (; i < docs.length; i += 1) {
        const d = docs[i];
        const row = { id: d.id, name: d.name, chars: d.text.length, updatedAt: d.updatedAt, updatedByEmail: d.updatedByEmail, sourcePath: d.sourcePath, sourceCommit: d.sourceCommit, kind: d.sourcePath ? "mirror" : "board" };
        const len = JSON.stringify(row).length + 1;
        if (out.documents.length && size + len > DOC_RESULT_MAX - 1000) break;
        out.documents.push(row);
        size += len;
      }
      out.nextOffset = i < docs.length ? i : null;
      return compact(out);
    },
  },
  {
    name: "get_project_document",
    description: "Read ONE document of a project, a page or a section at a time. docId is \"requirements\", \"readme\", a document id or an interface id (all from list_project_documents). Returns {projectId, docId, name, kind, metadata, totalChars, offset, content, nextOffset}; metadata is updatedAt, updatedByEmail and, for a repo mirror, sourcePath, sourceSlices, sourcePrefix, sourceCommit (null when not stored — a document with a sourcePath is overwritten by the next repo sync). Pages are maxChars long (default 40000, max 50000, shortened if the outline and JSON escaping would pass 60000 characters); nextOffset is the offset of the next page, null on the last. Joined in order the pages equal the stored text. The first page (offset 0, no section), or any call with outline:true, also returns outline [{level, heading, offset}] of the whole document (offsets into the full text; # lines inside ``` fences are not headings). section reads just one heading's part, matched case-insensitively (exact, then prefix), from its heading line to the next heading of the same or higher level; offset, totalChars and nextOffset are then relative to the section and sectionOffset says where it starts in the document. Lengths and offsets are JavaScript string lengths (UTF-16 code units).",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        docId: { type: "string", description: "\"requirements\", \"readme\", or an id from list_project_documents." },
        section: { type: "string", description: "Heading text to read just that section." },
        offset: { type: "integer", minimum: 0, description: "Where to start reading (the previous page's nextOffset)." },
        maxChars: { type: "integer", minimum: 1, maximum: DOC_PAGE_MAX, description: `Page length. Default ${DOC_PAGE_DEFAULT}, max ${DOC_PAGE_MAX}.` },
        outline: { type: "boolean", description: "Include the heading outline even when not on the first page." },
      },
      required: ["projectId", "docId"], additionalProperties: false,
    },
    async run(args) {
      const projectId = String(args.projectId);
      const docId = String(args.docId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}.`);
      let offset = 0;
      if (args.offset !== undefined && args.offset !== null) {
        offset = Number(args.offset);
        if (!Number.isInteger(offset) || offset < 0) return toolError("offset must be a non-negative integer.");
      }
      let maxChars = DOC_PAGE_DEFAULT;
      if (args.maxChars !== undefined && args.maxChars !== null) {
        maxChars = Number(args.maxChars);
        if (!Number.isInteger(maxChars) || maxChars < 1) return toolError("maxChars must be a positive integer.");
        maxChars = Math.min(maxChars, DOC_PAGE_MAX);
      }
      const loaded = await loadDocumentForRead(projectId, snap.data() || {}, docId);
      if (loaded.error) return toolError(loaded.error);
      const full = loaded.text;
      const outline = outlineOf(full);

      let text = full;
      let sectionOffset = null;
      let sectionName = null;
      if (args.section !== undefined && args.section !== null && String(args.section).trim() !== "") {
        const sec = findSection(full, outline, args.section);
        if (!sec) {
          const list = outline.slice(0, 200).map((h) => `${"#".repeat(h.level)} ${clip(h.heading, 120)}`).join("\n");
          return toolError(`No section matching "${clip(String(args.section), 200)}" in ${loaded.name}. Headings:\n${list || "(none — the document has no headings)"}`);
        }
        text = full.slice(sec.start, sec.end);
        sectionOffset = sec.start;
        sectionName = sec.heading;
      }
      if (offset > text.length || (offset === text.length && text.length > 0)) {
        return toolError(`offset ${offset} is past the end: ${sectionName ? "the section" : "the document"} has ${text.length} characters.`);
      }

      const out = { projectId, docId, name: loaded.name, kind: loaded.kind, metadata: loaded.meta };
      if (sectionName !== null) { out.section = sectionName; out.sectionOffset = sectionOffset; }
      out.totalChars = text.length;
      out.offset = offset;
      if ((offset === 0 && sectionName === null) || args.outline === true) {
        out.outline = [];
        let used = 0;
        for (const h of outline) {
          const entry = { level: h.level, heading: clip(h.heading, DOC_HEADING_MAX), offset: h.offset };
          const len = JSON.stringify(entry).length + 1;
          if (used + len > DOC_OUTLINE_BUDGET) { out.outlineTruncated = true; break; }
          out.outline.push(entry);
          used += len;
        }
      }
      const build = (end) => Object.assign({}, out, { content: text.slice(offset, end), nextOffset: end < text.length ? end : null });
      // The longest page that is within maxChars and whose JSON stays under the limit.
      let hi = safePageEnd(text, offset, Math.min(text.length, offset + maxChars));
      if (JSON.stringify(build(hi)).length > DOC_RESULT_MAX) {
        let lo = offset;   // known to fit (an empty page), hi is known not to
        while (hi - lo > 1) {
          const mid = lo + Math.floor((hi - lo) / 2);
          if (JSON.stringify(build(mid)).length <= DOC_RESULT_MAX) lo = mid; else hi = mid;
        }
        hi = safePageEnd(text, offset, lo);
        if (hi <= offset) hi = Math.min(text.length, offset + 2);
      }
      return textResult(JSON.stringify(build(hi)));
    },
  },
  // ── Documentation: full read/write ──────────────────────────────────────
  // A project's documentation is meant to be kept current by whoever is doing
  // the work, including an agent — so these are real read/write tools, gated
  // by the same per-person OAuth session as everything else. No separate
  // token, no shared key.
  //
  // What they can reach: a project's Requirements and README, its additional
  // documents (architecture notes, API specs, ADRs), the interface contracts
  // it shares with another project, and its Artifact link. What they cannot
  // reach, by construction rather than convention: anything to do with
  // shipping — see PROJECT_WRITABLE_FIELDS above.
  {
    name: "set_project_requirements",
    description: "Replace a project's Requirements markdown (the board-native home of its REQUIREMENTS.md). Send the COMPLETE new document — this overwrites, it does not append. The previous version is kept in the revision history, so a bad write is recoverable with list_doc_revisions. Refused when Requirements is synced from the repo file (the repo file wins: edit it on a branch and the board copy follows on merge).",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "From list_projects." },
        contentMd: { type: "string", description: `The whole document, markdown. Up to ${PROJECT_MD_MAX} bytes (UTF-8).` },
      },
      required: ["projectId", "contentMd"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const md = String(args.contentMd == null ? "" : args.contentMd);
      if (mdBytes(md) > PROJECT_MD_MAX) return toolError(`Requirements are limited to ${PROJECT_MD_MAX} bytes; that was ${mdBytes(md)}.`);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const synced = await syncedDocRefusal(projectId, snap.data(), "requirements");
      if (synced) return toolError(synced);
      const before = await readProjectDoc(projectId, "requirements", snap.data());
      const revisionId = await recordDocRevision(session, PROJECT_DOC_KINDS.requirements.revisionTarget, { projectId, name: (snap.data() || {}).name || "" }, before);
      await writeProjectDoc(projectId, "requirements", md, session);
      await audit(session, "set_project_requirements", { projectId, chars: md.length, replacedChars: before.length, revisionId });
      return textResult({ updated: true, projectId, chars: md.length, replacedChars: before.length, revisionId, note: docWriteNote() });
    },
  },
  {
    name: "set_project_readme",
    description: "Replace a project's README markdown (the board-native counterpart of its README.md). Send the COMPLETE new document — this overwrites, it does not append. The previous version is kept in the revision history. Refused when the README is synced from the repo file (the repo file wins: edit it on a branch and the board copy follows on merge).",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        contentMd: { type: "string", description: `The whole document, markdown. Up to ${PROJECT_MD_MAX} bytes (UTF-8).` },
      },
      required: ["projectId", "contentMd"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const md = String(args.contentMd == null ? "" : args.contentMd);
      if (mdBytes(md) > PROJECT_MD_MAX) return toolError(`A README is limited to ${PROJECT_MD_MAX} bytes; that was ${mdBytes(md)}.`);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const synced = await syncedDocRefusal(projectId, snap.data(), "readme");
      if (synced) return toolError(synced);
      const before = await readProjectDoc(projectId, "readme", snap.data());
      const revisionId = await recordDocRevision(session, PROJECT_DOC_KINDS.readme.revisionTarget, { projectId, name: (snap.data() || {}).name || "" }, before);
      await writeProjectDoc(projectId, "readme", md, session);
      await audit(session, "set_project_readme", { projectId, chars: md.length, replacedChars: before.length, revisionId });
      return textResult({ updated: true, projectId, chars: md.length, replacedChars: before.length, revisionId, note: docWriteNote() });
    },
  },
  {
    name: "set_project_artifact",
    description: "Set (or clear) a project's published Artifact link — the 'View Artifact' entry in its board menu. Pass artifactUrl: null to remove it.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        artifactUrl: { type: ["string", "null"], description: "An https URL to the published Artifact, or null to clear." },
      },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}.`);
      const raw = args.artifactUrl == null ? null : String(args.artifactUrl).trim();
      if (raw) {
        let u;
        try { u = new URL(raw); } catch { return toolError("artifactUrl must be a full URL, or null to clear it."); }
        if (u.protocol !== "https:") return toolError("artifactUrl must be https.");
        if (raw.length > 2000) return toolError("artifactUrl is too long.");
      }
      await updateProjectFields(projectId, { artifactUrl: raw, artifactUpdatedAt: raw ? FieldValue.serverTimestamp() : null });
      await audit(session, "set_project_artifact", { projectId, artifactUrl: raw });
      return textResult({ updated: true, projectId, artifactUrl: raw });
    },
  },
  {
    name: "snapshot_project_artifact",
    description: "Sign off a project's artifact: capture the next frozen, numbered version of it (version 1, 2, …) so tickets, epics and screenshots can cite a version that cannot drift. A GitHub Pages artifact of this repo (offline2online.github.io/rob_ph_demos/…) is pinned to the commit main is on right now, via an immutable rawcdn.githack.com link. Any other URL cannot be frozen: pinnedUrl is then the same link and the reply says it may change. Append-only; changes no project field.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "From list_projects. The project must have an artifact link (set_project_artifact)." },
        note: { type: "string", description: `Optional sign-off note (up to ${ARTIFACT_NOTE_MAX} characters).` },
      },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const sourceUrl = String((snap.data() || {}).artifactUrl || "").trim();
      if (!sourceUrl) return toolError("This project has no artifact link to sign off. Set one with set_project_artifact first.");
      const note = args.note == null ? null : String(args.note).trim();
      if (note && note.length > ARTIFACT_NOTE_MAX) return toolError(`note is too long (max ${ARTIFACT_NOTE_MAX} characters).`);

      let commitSha = null;
      let pinnedUrl = sourceUrl;
      let frozen = false;
      const repoPath = pagesRepoPath(sourceUrl);
      if (repoPath) {
        try { commitSha = await mainShaFetcher(); } catch (err) {
          return toolError(`Could not read the commit main is on, so the artifact was not signed off: ${err.message}. Try again shortly.`);
        }
        pinnedUrl = `https://rawcdn.githack.com/offline2online/rob_ph_demos/${commitSha}/${repoPath.split("/").map(encodeURIComponent).join("/")}`;
        frozen = true;
      }

      const versions = db().collection("projects").doc(projectId).collection("artifactVersions");
      let record;
      await db().runTransaction(async (tx) => {
        const latest = await tx.get(versions.orderBy("version", "desc").limit(1));
        const n = (latest.empty ? 0 : latest.docs[0].data().version) + 1;
        record = {
          version: n, projectId, sourceUrl, pinnedUrl, commitSha, frozen,
          signedOffBy: session.email, signedOffAt: FieldValue.serverTimestamp(), note: note || null,
        };
        tx.set(versions.doc(String(n)), record);
      });
      await audit(session, "snapshot_project_artifact", { projectId, version: record.version, frozen });
      return textResult({
        signedOff: true, projectId, version: record.version, sourceUrl, pinnedUrl, commitSha, frozen,
        signedOffBy: session.email, note: record.note,
        ...(frozen ? {} : { warning: "This artifact is not on this repo's GitHub Pages, so it cannot be frozen: pinnedUrl is the live link and may change after this sign-off." }),
      });
    },
  },
  {
    name: "list_artifact_versions",
    description: "Every signed-off snapshot of a project's artifact, newest first (version, pinnedUrl, commitSha, frozen, signedOffBy, signedOffAt, note). Cite a version number in epics and tickets rather than the live artifact link.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string", description: "From list_projects." } },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args) {
      const projectId = String(args.projectId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const res = await db().collection("projects").doc(projectId).collection("artifactVersions").orderBy("version", "desc").get();
      const versions = res.docs.map((d) => versionOut(d.id, d.data() || {})).sort((a, b) => b.version - a.version);
      return textResult({ projectId, count: versions.length, versions });
    },
  },
  {
    name: "get_artifact_version",
    description: "One signed-off snapshot of a project's artifact by version number.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "From list_projects." },
        version: { type: "integer", minimum: 1, description: "From list_artifact_versions." },
      },
      required: ["projectId", "version"], additionalProperties: false,
    },
    async run(args) {
      const projectId = String(args.projectId);
      const n = Number(args.version);
      if (!Number.isInteger(n) || n < 1) return toolError("version must be a whole number from 1.");
      const snap = await db().collection("projects").doc(projectId).collection("artifactVersions").doc(String(n)).get();
      if (!snap.exists) return toolError(`Project ${projectId} has no artifact version ${n}. Call list_artifact_versions.`);
      return textResult(Object.assign({ projectId }, versionOut(snap.id, snap.data() || {})));
    },
  },
  {
    name: "set_project_description",
    description: `Set (or clear) a project's short description — one or two sentences on what the project covers, shown in list_projects. Pass description: null to remove it. Up to ${PROJECT_DESCRIPTION_MAX} characters.`,
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        description: { type: ["string", "null"], description: `Plain text, up to ${PROJECT_DESCRIPTION_MAX} characters, or null to clear.` },
      },
      required: ["projectId", "description"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const text = args.description == null ? "" : String(args.description).trim();
      if (text.length > PROJECT_DESCRIPTION_MAX) return toolError(`A project description is limited to ${PROJECT_DESCRIPTION_MAX} characters; that was ${text.length}.`);
      await updateProjectFields(projectId, { description: text || null });
      await audit(session, "set_project_description", { projectId, chars: text.length });
      return textResult({ updated: true, projectId, description: text || null });
    },
  },
  {
    name: "set_project_type",
    description: "Set a project's type to \"Platform\" or \"Internal operations\" (exactly one; never both). It decides which Concept Incubator map the project appears on. Shown by list_projects and get_project_docs.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "From list_projects." },
        type: { type: "string", enum: ENTITY_TYPES },
      },
      required: ["projectId", "type"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const typeErr = typeError(args.type);
      if (typeErr) return toolError(typeErr);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      await updateProjectFields(projectId, { type: args.type });
      await audit(session, "set_project_type", { projectId, from: (snap.data() || {}).type || null, to: args.type });
      return textResult({ updated: true, projectId, type: args.type });
    },
  },
  {
    name: "create_project_document",
    description: "Add a named document to a project — an architecture note, an API spec, a decision record, anything that isn't its Requirements or README. Appears under 'Additional documents' on that project's Docs page.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        name: { type: "string", description: `What it's called, e.g. "Event schema v2". Up to ${DOC_NAME_MAX} characters.` },
        contentMd: { type: "string", description: `Markdown. Up to ${DOC_MD_MAX} characters — the same ceiling the board's own editor has, so a person can still edit what you write.` },
      },
      required: ["projectId", "name", "contentMd"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const name = String(args.name || "").trim();
      const md = String(args.contentMd == null ? "" : args.contentMd);
      if (!name) return toolError("name is required.");
      if (name.length > DOC_NAME_MAX) return toolError(`name is limited to ${DOC_NAME_MAX} characters.`);
      if (md.length > DOC_MD_MAX) return toolError(`A project document is limited to ${DOC_MD_MAX} characters; that was ${md.length}. Split it, or put it in the project's Requirements instead.`);
      const snap = await db().collection("projects").doc(projectId).get();
      if (!snap.exists) return toolError(`No project with id ${projectId}.`);
      const ref = await db().collection("projectDocs").add({
        projectId, name, contentMd: md,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdByEmail: session.email,
        updatedByEmail: session.email,
        createdVia: "mcp",
      });
      await audit(session, "create_project_document", { projectId, docId: ref.id, name, chars: md.length });
      return textResult({ created: true, docId: ref.id, projectId, name, chars: md.length });
    },
  },
  {
    name: "update_project_document",
    description: "Rename a project document, replace its contents, or both. Sending contentMd overwrites the whole document; the previous version is kept in the revision history. Refused for a mirror (a document with a sourcePath, shown as kind \"mirror\"): a mirror is restored by editing its repo file on a branch, and the board copy follows on merge.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string", description: "From list_project_documents (or get_project_docs)." },
        name: { type: "string" },
        contentMd: { type: "string", description: `The whole document. Up to ${DOC_MD_MAX} characters.` },
      },
      required: ["docId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("projectDocs").doc(String(args.docId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No project document with id ${args.docId}. Call get_project_docs to list them.`);
      const current = snap.data() || {};
      if (current.sourcePath) return toolError(mirrorUpdateRefusal(current.name || snap.id, current.sourcePath));
      const fields = { updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email };
      let revisionId = null;
      if (args.name != null) {
        const name = String(args.name).trim();
        if (!name) return toolError("name cannot be emptied.");
        if (name.length > DOC_NAME_MAX) return toolError(`name is limited to ${DOC_NAME_MAX} characters.`);
        fields.name = name;
      }
      if (args.contentMd != null) {
        const md = String(args.contentMd);
        if (md.length > DOC_MD_MAX) return toolError(`A project document is limited to ${DOC_MD_MAX} characters; that was ${md.length}.`);
        revisionId = await recordDocRevision(session, "projectDoc", { projectId: current.projectId || null, docId: snap.id, name: current.name || "" }, current.contentMd || "");
        fields.contentMd = md;
      }
      if (!("name" in fields) && !("contentMd" in fields)) return toolError("Nothing to change — pass name, contentMd, or both.");
      await ref.update(fields);
      await audit(session, "update_project_document", { docId: snap.id, projectId: current.projectId || null, changed: Object.keys(fields), revisionId });
      return textResult({ updated: true, docId: snap.id, changed: Object.keys(fields), revisionId });
    },
  },
  {
    name: "delete_project_document",
    description: "Remove a project document from the board. Its contents are written to the revision history first, so this is recoverable with list_doc_revisions and create_project_document. Refused for a mirror (a document with a sourcePath): remove it from the repo's mirror list instead.",
    scope: "board.write",
    destructive: true,
    inputSchema: {
      type: "object",
      properties: { docId: { type: "string" } },
      required: ["docId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("projectDocs").doc(String(args.docId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No project document with id ${args.docId}.`);
      const current = snap.data() || {};
      if (current.sourcePath) return toolError(mirrorDeleteRefusal(current.name || snap.id, current.sourcePath, await mirrorManifestFor([current.projectId])));
      const revisionId = await recordDocRevision(session, "projectDoc.deleted", { projectId: current.projectId || null, docId: snap.id, name: current.name || "" }, current.contentMd || "");
      await ref.delete();
      await audit(session, "delete_project_document", { docId: snap.id, projectId: current.projectId || null, name: current.name || "", revisionId });
      return textResult({ deleted: true, docId: snap.id, name: current.name || "", revisionId, note: revisionId ? "Contents saved to the revision history — get_doc_revision can bring them back." : "The document was empty; nothing to recover." });
    },
  },
  {
    name: "create_interface",
    description: "Create a maintained contract document between exactly two endpoints — the board-native counterpart of a shared markdown file like shared/interface-contract.md. Each endpoint is a project or a Concept Incubator concept, so a dependency can be recorded at any stage of an idea. Pass endpoints ([{type:'project'|'concept', id}, ...]) or, for two projects, projectIds. Visible and editable from both ends' pages, and it follows an endpoint through promote and demote.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        endpoints: {
          type: "array", minItems: 2, maxItems: 2,
          items: { type: "object", properties: { type: { type: "string", enum: ENDPOINT_TYPES }, id: { type: "string" } }, required: ["type", "id"], additionalProperties: false },
          description: "Exactly two endpoints, each a project or a concept.",
        },
        projectIds: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2, description: "Shorthand for two project endpoints. Ignored when endpoints is given." },
        name: { type: "string", description: 'e.g. "Live Visitor Profile ↔ Experience Templates".' },
        contentMd: { type: "string", description: `Markdown. Up to ${DOC_MD_MAX} characters.` },
      },
      required: ["name", "contentMd"], additionalProperties: false,
    },
    async run(args, session) {
      const c = await checkInterface(args);
      if (c.problems.length) return toolError(c.problems[0]);
      const ids = c.endpoints.map((e) => e.id);
      const ref = await db().collection("interfaces").add(interfaceDoc(c, session));
      await audit(session, "create_interface", { interfaceId: ref.id, projectIds: ids, name: c.name, chars: c.md.length });
      return textResult({ created: true, interfaceId: ref.id, endpoints: c.endpoints, projectIds: ids, name: c.name, chars: c.md.length });
    },
  },
  {
    name: "update_interface",
    description: "Rename an interface contract, replace its contents, re-point it to different endpoints, or any of these. Sending contentMd overwrites the whole document; the previous version is kept in the revision history. A re-point (endpoints) is appended to the interface's own history. Changing a contract affects BOTH ends — say so in the change. Refused for an interface that carries a sourcePath (copied from a repo file).",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        interfaceId: { type: "string", description: "From list_project_documents, get_project_docs or get_concept." },
        name: { type: "string" },
        contentMd: { type: "string", description: `The whole document. Up to ${DOC_MD_MAX} characters.` },
        endpoints: {
          type: "array", minItems: 2, maxItems: 2,
          items: { type: "object", properties: { type: { type: "string", enum: ENDPOINT_TYPES }, id: { type: "string" } }, required: ["type", "id"], additionalProperties: false },
          description: "Re-point the interface: the complete new pair of endpoints.",
        },
      },
      required: ["interfaceId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("interfaces").doc(String(args.interfaceId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No interface with id ${args.interfaceId}.`);
      const current = snap.data() || {};
      if (current.sourcePath) return toolError(mirrorUpdateRefusal(current.name || snap.id, current.sourcePath));
      const fields = { updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email };
      let revisionId = null;
      if (args.name != null) {
        const name = String(args.name).trim();
        if (!name) return toolError("name cannot be emptied.");
        if (name.length > DOC_NAME_MAX) return toolError(`name is limited to ${DOC_NAME_MAX} characters.`);
        fields.name = name;
      }
      if (args.endpoints != null) {
        const r = await resolveEndpoints({ endpoints: args.endpoints });
        if (r.error) return toolError(r.error);
        fields.endpoints = r.endpoints;
        fields.projectIds = r.endpoints.map((e) => e.id);
        fields.history = FieldValue.arrayUnion({ at: new Date(), reason: "re-pointed by hand", from: endpointsOf(current), to: r.endpoints, byEmail: session.email });
      }
      if (args.contentMd != null) {
        const md = String(args.contentMd);
        if (md.length > DOC_MD_MAX) return toolError(`An interface document is limited to ${DOC_MD_MAX} characters; that was ${md.length}.`);
        revisionId = await recordDocRevision(session, "interface", { interfaceId: snap.id, projectIds: current.projectIds || [], name: current.name || "" }, current.contentMd || "");
        fields.contentMd = md;
      }
      if (!("name" in fields) && !("contentMd" in fields) && !("endpoints" in fields)) return toolError("Nothing to change — pass name, contentMd, endpoints, or any of them.");
      await ref.update(fields);
      const projectIds = fields.projectIds || current.projectIds || [];
      await audit(session, "update_interface", { interfaceId: snap.id, projectIds, changed: Object.keys(fields), revisionId });
      return textResult({ updated: true, interfaceId: snap.id, projectIds, changed: Object.keys(fields), revisionId });
    },
  },
  {
    name: "delete_interface",
    description: "Remove an interface contract from the board. Its contents are written to the revision history first, so this is recoverable. It belongs to two projects — deleting it removes it from both. Refused for an interface that carries a sourcePath (copied from a repo file).",
    scope: "board.write",
    destructive: true,
    inputSchema: {
      type: "object",
      properties: { interfaceId: { type: "string" } },
      required: ["interfaceId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("interfaces").doc(String(args.interfaceId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No interface with id ${args.interfaceId}.`);
      const current = snap.data() || {};
      if (current.sourcePath) return toolError(mirrorDeleteRefusal(current.name || snap.id, current.sourcePath, await mirrorManifestFor(current.projectIds)));
      const revisionId = await recordDocRevision(session, "interface.deleted", { interfaceId: snap.id, projectIds: current.projectIds || [], name: current.name || "" }, current.contentMd || "");
      await ref.delete();
      await audit(session, "delete_interface", { interfaceId: snap.id, projectIds: current.projectIds || [], name: current.name || "", revisionId });
      return textResult({ deleted: true, interfaceId: snap.id, name: current.name || "", revisionId });
    },
  },
  {
    name: "list_doc_revisions",
    description: "Every previous version of a project's or concept's documentation that a write has replaced — newest first, metadata only. Use this to find what a change overwrote, then get_doc_revision to read it back. Lists only revisions of documents you can see (project membership, concept access).",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Restrict to one project's documentation." },
        docId: { type: "string", description: "Restrict to one project document." },
        interfaceId: { type: "string", description: "Restrict to one interface contract." },
        skillId: { type: "string", description: "Restrict to one skill." },
        conceptId: { type: "string", description: "Restrict to one Concept Incubator concept's documentation." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20." },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      // Project membership (IQWYNe5Izp2woiYNZyT9): a revision follows the
      // document it replaced, so a non-admin sees only those of projects
      // they belong to and concepts they were granted (revisionVisible).
      const scope = await membership.scopeFor(db, session);
      let q = db().collection("docRevisions");
      if (a.docId) q = q.where("docId", "==", String(a.docId));
      else if (a.interfaceId) q = q.where("interfaceId", "==", String(a.interfaceId));
      else if (a.skillId) q = q.where("skillId", "==", String(a.skillId));
      else if (a.conceptId) q = q.where("conceptId", "==", String(a.conceptId));
      else if (a.projectId) q = q.where("projectId", "==", String(a.projectId));
      // select(): contentMd (up to 200k chars a row) never leaves Firestore
      // for a listing — with a few hundred revisions the unmasked read was
      // enough to exhaust a 256 MiB instance. get_doc_revision fetches one.
      const snap = await q.select("target", "name", "projectId", "docId", "interfaceId", "skillId", "conceptId", "chars", "replacedAt", "replacedByEmail", "replacedVia").limit(MAX_READ_DOCS).get();
      const rows = [];
      snap.forEach((d) => {
        const v = d.data() || {};
        if (!membership.revisionVisible(v, scope)) return;
        rows.push({
          revisionId: d.id, target: v.target || null, name: v.name || null,
          projectId: v.projectId || null, docId: v.docId || null, interfaceId: v.interfaceId || null,
          skillId: v.skillId || null, conceptId: v.conceptId || null,
          chars: v.chars || 0, replacedAt: tsToISO(v.replacedAt), replacedByEmail: v.replacedByEmail || null,
        });
      });
      rows.sort((x, y) => String(y.replacedAt || "").localeCompare(String(x.replacedAt || "")));
      const limit = Math.min(Math.max(parseInt(a.limit, 10) || 20, 1), 50);
      return textResult({ matched: rows.length, revisions: rows.slice(0, limit) });
    },
  },
  {
    name: "get_doc_revision",
    description: "The full markdown of one replaced version, from list_doc_revisions. To restore it, pass this content back to whichever set_/update_ tool it came from — except a mirror or a synced Requirements/README, which is restored by editing its repo file on a branch.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { revisionId: { type: "string" } },
      required: ["revisionId"], additionalProperties: false,
    },
    async run(args, session) {
      const id = String(args.revisionId);
      if (!id || id.includes("/")) return toolError(`No revision with id ${args.revisionId}.`);
      const snap = await db().collection("docRevisions").doc(id).get();
      if (!snap.exists) return toolError(`No revision with id ${args.revisionId}.`);
      const v = snap.data() || {};
      // A revision of a document the caller cannot see is answered as one
      // that does not exist (project membership, concept access).
      if (!membership.seesAll(session) && !membership.revisionVisible(v, await membership.scopeFor(db, session))) {
        return toolError(`No revision with id ${args.revisionId}.`);
      }
      return textResult({
        revisionId: snap.id, target: v.target || null, name: v.name || null,
        projectId: v.projectId || null, docId: v.docId || null, interfaceId: v.interfaceId || null,
        skillId: v.skillId || null, conceptId: v.conceptId || null,
        replacedAt: tsToISO(v.replacedAt), replacedByEmail: v.replacedByEmail || null,
        contentMd: v.contentMd || "",
      });
    },
  },
  // ── Concept Incubator ─────────────────────────────────────────────────────
  // A concept (public/js/app.js's openConceptIncubatorPage/
  // openConceptDetailPage, firestore.rules' `concepts/{conceptId}`) is the
  // pre-project stage: a name plus README/Requirements/discussion, living in
  // its own top-level collection precisely so it never appears on the
  // pipeline board or in `projects` — see backlog-tracker/README.md's
  // "Concept Incubator" section. Before this section existed, nothing here
  // ever read or wrote the `concepts` collection at all, so a concept was
  // invisible to every MCP client — list_projects only ever queries
  // `projects`, and a concept doesn't become a project (with its own
  // backlogItems) until someone promotes it. These tools give a concept the
  // same "full read/write on its documentation" treatment `projects` already
  // gets, without pretending it has a backlog — there is deliberately no
  // list_backlog_items-style tool here, because a concept has no pipeline
  // column to list. create_concept (5 Oct 2026, ticket Hk2JjzgaVNr6k1ffqIRj)
  // creates the shell so an agent can seed one end to end — always `active`,
  // exactly what the board's own "New concept" does. There is still
  // deliberately no promote_concept_to_project tool: this server has no
  // create_project tool either, so promoting a concept into a real project
  // stays a human action on the board.
  {
    name: "create_concept",
    description: "Create a brand-new concept in the Concept Incubator, attributed to you. It starts in the active (pre-project) state, so set_concept_readme / set_concept_requirements / set_concept_artifact / add_concept_comment can then seed it. Returns its conceptId. Promoting a concept into a project stays a human action on the board.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The concept's name. Up to 120 characters." },
        readmeMd: { type: "string", description: "Optional initial README markdown." },
        requirementsMd: { type: "string", description: "Optional initial Requirements markdown." },
        type: { type: "string", enum: ENTITY_TYPES, description: "Required. \"Platform\" (the Personalisation Hub product) or \"Internal operations\" (how PH runs internally). Never both; carries over when the concept is promoted." },
        description: { type: "string", description: "Optional short description; posted as the first comment on the concept's thread. Up to 4000 characters." },
      },
      required: ["name", "type"], additionalProperties: false,
    },
    async run(args, session) {
      const name = String(args.name || "").trim();
      if (!name) return toolError("name is required.");
      if (name.length > 120) return toolError("A concept name is limited to 120 characters.");
      const typeErr = typeError(args.type);
      if (typeErr) return toolError(`${typeErr} It is required to create a concept.`);
      const readmeMd = args.readmeMd == null ? "" : String(args.readmeMd);
      const requirementsMd = args.requirementsMd == null ? "" : String(args.requirementsMd);
      if (readmeMd.length > CONCEPT_MD_MAX) return toolError(`A concept README is limited to ${CONCEPT_MD_MAX} characters; that was ${readmeMd.length}.`);
      if (requirementsMd.length > CONCEPT_MD_MAX) return toolError(`Concept Requirements are limited to ${CONCEPT_MD_MAX} characters; that was ${requirementsMd.length}.`);
      const description = args.description == null ? "" : String(args.description).trim();
      if (description.length > 4000) return toolError("description is limited to 4000 characters.");
      const ref = await db().collection("concepts").add({
        name,
        type: args.type,
        readmeMd,
        requirementsMd,
        // A plain Date, not serverTimestamp(): the sentinel is rejected
        // inside an array element (see add_concept_comment).
        comments: description ? [{ author: session.email, text: description, at: new Date() }] : [],
        status: "active",
        promotedProjectId: null,
        promotedAt: null,
        createdByEmail: session.email,
        // Concepts are private to admins; a non-admin who files one is granted it.
        ...(membership.seesAll(session) ? {} : { accessEmails: [session.email] }),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await audit(session, "create_concept", { conceptId: ref.id, name, type: args.type, readmeChars: readmeMd.length, requirementsChars: requirementsMd.length });
      return textResult({ created: true, conceptId: ref.id, name, type: args.type, status: "active", createdByEmail: session.email });
    },
  },
  {
    name: "list_concepts",
    description: "Every concept in the Concept Incubator — the pre-project stage, before something becomes a real tracked project. Use this to find the conceptId get_concept and the write tools below need.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["active", "promoted"], description: "Restrict to one status. Omit to see both." },
        type: { type: "string", enum: ENTITY_TYPES, description: "Restrict to one type. Omit to see both (items with no type yet are only listed when this is omitted)." },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      const a = args || {};
      const snap = await db().collection("concepts").get();
      const out = [];
      snap.forEach((d) => {
        const v = d.data() || {};
        // Private to admins unless an admin granted the caller (accessEmails).
        if (!membership.canSeeConceptAs(v, session)) return;
        const status = v.status || "active";
        if (a.status && status !== a.status) return;
        if (a.type && v.type !== a.type) return;
        out.push({
          id: d.id,
          name: v.name || "",
          description: v.description || null,
          type: ENTITY_TYPES.includes(v.type) ? v.type : null,
          status,
          promotedProjectId: v.promotedProjectId || null,
          hasReadme: !!(v.readmeMd && v.readmeMd.trim()),
          hasRequirements: !!(v.requirementsMd && v.requirementsMd.trim()),
          artifactUrl: v.artifactUrl || null,
          commentCount: Array.isArray(v.comments) ? v.comments.length : 0,
          createdByEmail: v.createdByEmail || null,
          updatedAt: tsToISO(v.updatedAt),
        });
      });
      out.sort((x, y) => x.name.localeCompare(y.name));
      return textResult({ concepts: out });
    },
  },
  {
    name: "get_concept",
    description: "One concept in full — README, Requirements, every discussion comment, its interfaces (dependencies on projects or other concepts), its docsUrl (the deep link to the same README/Requirements/discussion page on the board), and, if it's been promoted, the projectId it became (switch to get_project_docs/list_projects for that project from then on).",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { conceptId: { type: "string", description: "From list_concepts." } },
      required: ["conceptId"], additionalProperties: false,
    },
    async run(args) {
      const snap = await db().collection("concepts").doc(String(args.conceptId)).get();
      if (!snap.exists) return toolError(`No concept with id ${args.conceptId}. Call list_concepts first.`);
      const v = snap.data() || {};
      const interfaces = [];
      (await db().collection("interfaces").where("projectIds", "array-contains", snap.id).get())
        .forEach((d) => { interfaces.push(describeInterface(d.id, d.data())); });
      return textResult({
        id: snap.id,
        name: v.name || "",
        description: v.description || null,
        type: ENTITY_TYPES.includes(v.type) ? v.type : null,
        status: v.status || "active",
        interfaces,
        demotedFromProjectId: v.demotedFromProjectId || null,
        documents: (Array.isArray(v.documents) ? v.documents : []).map((x) => ({ name: x.name || "", contentMd: x.contentMd || "" })),
        readmeMd: v.readmeMd || "",
        requirementsMd: v.requirementsMd || "",
        docsUrl: `${PUBLIC_ORIGIN}/#concept-${snap.id}`,
        artifactUrl: v.artifactUrl || null,
        artifactUpdatedAt: tsToISO(v.artifactUpdatedAt),
        comments: (Array.isArray(v.comments) ? v.comments : []).map((c) => ({
          author: c.author || "", text: c.text || "", at: tsToISO(c.at),
        })),
        promotedProjectId: v.promotedProjectId || null,
        promotedAt: tsToISO(v.promotedAt),
        createdByEmail: v.createdByEmail || null,
        createdAt: tsToISO(v.createdAt),
        updatedAt: tsToISO(v.updatedAt),
      });
    },
  },
  {
    name: "demote_project",
    description: "Demote a project back to a concept: creates a new Concept Incubator concept carrying the project's README, Requirements and additional documents, re-points every interface the project had to that concept (each move is recorded in the interface's history), then archives the project. Nothing is deleted — the archived project keeps its tickets and revision history, and the concept's demotedFromProjectId points back at it. Refused while the project has open tickets unless acknowledgeOpenTickets is true.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "From list_projects." },
        conceptName: { type: "string", description: "Name for the new concept. Defaults to the project's name." },
        acknowledgeOpenTickets: { type: "boolean", description: "Set true to demote a project that still has open tickets; they stay on the archived project." },
      },
      required: ["projectId"], additionalProperties: false,
    },
    async run(args, session) {
      const projectId = String(args.projectId);
      const pref = db().collection("projects").doc(projectId);
      const psnap = await pref.get();
      if (!psnap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
      const project = psnap.data() || {};
      if (project.archived) return toolError("That project is already archived.");
      const open = (await db().collection("backlogItems").where("projectId", "==", projectId).select("status").get())
        .docs.filter((d) => (d.data() || {}).status !== "archived").length;
      if (open && args.acknowledgeOpenTickets !== true) {
        return toolError(`That project has ${open} open ticket${open === 1 ? "" : "s"}. Archive them first, or pass acknowledgeOpenTickets: true to leave them on the archived project.`);
      }
      const name = String(args.conceptName || project.name || "").trim();
      if (!name) return toolError("The project has no name; pass conceptName.");
      if (name.length > 120) return toolError("A concept name is limited to 120 characters.");
      const readmeMd = await readProjectDoc(projectId, "readme", project);
      const requirementsMd = await readProjectDoc(projectId, "requirements", project);
      const documents = (await db().collection("projectDocs").where("projectId", "==", projectId).get())
        .docs.map((d) => { const v = d.data() || {}; return { name: v.name || "", contentMd: v.contentMd || "" }; });
      const total = readmeMd.length + requirementsMd.length + documents.reduce((n, x) => n + x.name.length + x.contentMd.length, 0);
      if (total > 700000) return toolError(`Together the project's documents are ${total} characters, too large to carry in one concept document (limit about 700000). Trim them first.`);
      const cref = await db().collection("concepts").add({
        name, readmeMd, requirementsMd, documents,
        ...(ENTITY_TYPES.includes(project.type) ? { type: project.type } : {}),
        comments: [{ author: session.email, text: `Demoted from project "${project.name || projectId}" (${projectId}). Its interfaces now point here; the archived project keeps its tickets and revision history.`, at: new Date() }],
        status: "active", promotedProjectId: null, promotedAt: null,
        demotedFromProjectId: projectId,
        createdByEmail: session.email,
        ...(membership.seesAll(session) ? {} : { accessEmails: [session.email] }),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const moved = await repointInterfaces({ type: "project", id: projectId }, { type: "concept", id: cref.id }, "project demoted to concept", session);
      await pref.set({ archived: true, archivedAt: FieldValue.serverTimestamp(), demotedToConceptId: cref.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await audit(session, "demote_project", { projectId, conceptId: cref.id, interfaces: moved.length, documents: documents.length });
      return textResult({ demoted: true, projectId, conceptId: cref.id, name, interfacesRepointed: moved, documentsCarried: documents.length, projectArchived: true, docsUrl: `${PUBLIC_ORIGIN}/#concept-${cref.id}` });
    },
  },
  {
    name: "add_concept_comment",
    description: "Add a comment to a concept's discussion thread. It shows on the board's own thread, labelled with your email, exactly like a comment typed there. Works on a promoted concept too — discussion stays open even after the README/Requirements themselves become read-only.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string" },
        text: { type: "string", description: "The comment. Up to 4000 characters." },
      },
      required: ["conceptId", "text"], additionalProperties: false,
    },
    async run(args, session) {
      const text = String(args.text || "").trim();
      if (!text) return toolError("text is required.");
      if (text.length > 4000) return toolError("A comment is limited to 4000 characters.");
      const ref = db().collection("concepts").doc(String(args.conceptId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No concept with id ${args.conceptId}. Call list_concepts first.`);
      // A plain Date, not serverTimestamp() — same reason add_item_comment
      // above uses one: Firestore rejects the sentinel inside arrayUnion.
      await ref.update({
        comments: FieldValue.arrayUnion({ author: session.email, text, at: new Date() }),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await audit(session, "add_concept_comment", { conceptId: ref.id, chars: text.length });
      return textResult({ added: true, conceptId: ref.id, author: session.email });
    },
  },
  // Critiques (ticket u6MB7ciF06bi0SdCc5eJ). Stored in the top-level
  // `conceptCritiques` collection ({conceptId, ...}) so the board can list
  // every role ever used for its suggestions with one plain query. Agents may
  // add and read critiques and ask for a synthesis; accepting or rejecting a
  // recommended adjustment (which edits the concept's README/Requirements) is
  // a human decision on the board, so there is deliberately no tool for it.
  {
    name: "add_concept_critique",
    description: "Submit a structured critique of a concept — one reviewer's red-team view (pre-mortem / devil's advocate): a verdict, the strongest arguments for and against, the assumptions you challenge, and the changes you recommend. It is stored in the concept's Critiques section, attributed to you and to the optional free-text role, with the concept text it reviewed. Role is NOT a fixed list — any viewpoint (CFO, store operations manager, retail media buyer, CTO...); call list_concept_critiques first to reuse a role already in use (its roles array). Works on a promoted concept too.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        verdict: { type: "string", enum: concepts_critiques.VERDICTS, description: "will-work, wont-work or conditional (works only if something changes)." },
        role: { type: "string", description: `Optional free-text role the critique is written from, up to ${concepts_critiques.LIMITS.role} characters. Omit for 'Unspecified'.` },
        summary: { type: "string", description: `Optional one-paragraph overall view, up to ${concepts_critiques.LIMITS.summary} characters.` },
        argumentsFor: { type: "array", items: { type: "string" }, description: "Strongest arguments for the concept." },
        argumentsAgainst: { type: "array", items: { type: "string" }, description: "Strongest arguments against it." },
        assumptions: { type: "array", items: { type: "string" }, description: "Key assumptions you challenge." },
        recommendations: { type: "array", items: { type: "string" }, description: "Specific changes you recommend. Each can be accepted or rejected by a person on the board." },
      },
      required: ["conceptId", "verdict"], additionalProperties: false,
    },
    async run(args, session) {
      const L = concepts_critiques.LIMITS;
      if (!concepts_critiques.VERDICTS.includes(args.verdict)) return toolError(`verdict must be one of ${concepts_critiques.VERDICTS.join(", ")}.`);
      const role = String(args.role || "").trim();
      if (role.length > L.role) return toolError(`A role is limited to ${L.role} characters.`);
      const summary = String(args.summary || "").trim();
      if (summary.length > L.summary) return toolError(`A summary is limited to ${L.summary} characters.`);
      const lists = {};
      for (const k of ["argumentsFor", "argumentsAgainst", "assumptions", "recommendations"]) {
        const raw = Array.isArray(args[k]) ? args[k] : [];
        if (raw.length > L.items) return toolError(`${k} is limited to ${L.items} entries.`);
        if (raw.some((t) => String(t || "").trim().length > L.item)) return toolError(`Each entry in ${k} is limited to ${L.item} characters.`);
        lists[k] = concepts_critiques.cleanList(raw);
      }
      const csnap = await db().collection("concepts").doc(String(args.conceptId)).get();
      if (!csnap.exists) return toolError(`No concept with id ${args.conceptId}. Call list_concepts first.`);
      const c = csnap.data() || {};
      const recommendations = lists.recommendations.map((text, i) => ({ id: `r${i + 1}`, text, status: "pending" }));
      const ref = await db().collection("conceptCritiques").add({
        conceptId: csnap.id,
        role,
        reviewer: session.email,
        verdict: args.verdict,
        summary,
        argumentsFor: lists.argumentsFor,
        argumentsAgainst: lists.argumentsAgainst,
        assumptions: lists.assumptions,
        recommendations,
        status: concepts_critiques.critiqueStatus(recommendations),
        reviewedRevision: { fingerprint: concepts_critiques.textFingerprint(c.readmeMd, c.requirementsMd), conceptUpdatedAt: tsToISO(c.updatedAt) },
        via: "mcp",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await audit(session, "add_concept_critique", { conceptId: csnap.id, critiqueId: ref.id, verdict: args.verdict, role: role || null, recommendations: recommendations.length });
      return textResult({ added: true, critiqueId: ref.id, conceptId: csnap.id, role: concepts_critiques.roleOf({ role }), reviewer: session.email, recommendations: recommendations.length });
    },
  },
  {
    name: "list_concept_critiques",
    description: "Every critique on a concept, oldest first, with who wrote it (reviewer and role), its verdict, arguments, recommendations and whether each recommendation is pending, accepted or rejected. Also returns `roles`: every role already used on any concept's critiques, for reuse as suggestions. Optionally limited to one role.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        role: { type: "string", description: "Only critiques written from this role (case-insensitive). Use 'Unspecified' for those without one." },
      },
      required: ["conceptId"], additionalProperties: false,
    },
    async run(args) {
      const conceptId = String(args.conceptId);
      const all = await loadCritiques(null);
      const mine = all.filter((c) => c.conceptId === conceptId);
      const wanted = args.role ? concepts_critiques.roleKey(args.role) : null;
      const shown = mine.filter((c) => !wanted || concepts_critiques.roleKey(c.role) === wanted);
      return textResult({ conceptId, count: shown.length, roles: concepts_critiques.roleSuggestions(all), critiques: shown.map(critiqueView) });
    },
  },
  {
    name: "synthesise_concept_critiques",
    description: "Summarise every critique of a concept across all viewpoints: the verdict tally, points of agreement (the same point raised by more than one reviewer), points of disagreement (split verdicts, a point argued for by one and against by another), and the recommended adjustments with who proposed each and whether it is pending, accepted or rejected. Optionally limited to one role; the by-role breakdown is always included. Read-only; it never edits the concept.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        role: { type: "string", description: "Optional: synthesise only the critiques from this role." },
      },
      required: ["conceptId"], additionalProperties: false,
    },
    async run(args) {
      const conceptId = String(args.conceptId);
      const csnap = await db().collection("concepts").doc(conceptId).get();
      if (!csnap.exists) return toolError(`No concept with id ${conceptId}. Call list_concepts first.`);
      const mine = (await loadCritiques(null)).filter((c) => c.conceptId === conceptId);
      return textResult({ conceptId, name: (csnap.data() || {}).name || "", role: args.role || null, ...concepts_critiques.synthesise(mine, { role: args.role }) });
    },
  },
  {
    name: "set_concept_description",
    description: `Set (or clear) a concept's short description — one or two sentences on what it is, shown in the system map's hover tooltip and on the concept's tile. Pass description: null to remove it. Up to ${PROJECT_DESCRIPTION_MAX} characters. Refused once the concept has been promoted — use set_project_description with promotedProjectId instead.`,
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        description: { type: ["string", "null"], description: `Plain text, up to ${PROJECT_DESCRIPTION_MAX} characters, or null to clear.` },
      },
      required: ["conceptId", "description"], additionalProperties: false,
    },
    async run(args, session) {
      const conceptId = String(args.conceptId);
      const snap = await db().collection("concepts").doc(conceptId).get();
      if (!snap.exists) return toolError(`No concept with id ${conceptId}. Call list_concepts first.`);
      const c = snap.data() || {};
      if ((c.status || "active") === "promoted") {
        return toolError(`Concept ${conceptId} has already been promoted to project ${c.promotedProjectId || "(unknown)"}; use set_project_description on that project instead.`);
      }
      const text = args.description == null ? "" : String(args.description).trim();
      if (text.length > PROJECT_DESCRIPTION_MAX) return toolError(`A concept description is limited to ${PROJECT_DESCRIPTION_MAX} characters; that was ${text.length}.`);
      await db().collection("concepts").doc(conceptId).set(
        { description: text || null, updatedAt: FieldValue.serverTimestamp() }, { merge: true },
      );
      await audit(session, "set_concept_description", { conceptId, chars: text.length });
      return textResult({ updated: true, conceptId, description: text || null });
    },
  },
  {
    name: "set_concept_type",
    description: "Set a concept's type to \"Platform\" or \"Internal operations\" (exactly one; never both). It decides which Concept Incubator map the concept appears on. Refused once the concept has been promoted — use set_project_type on promotedProjectId instead.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        type: { type: "string", enum: ENTITY_TYPES },
      },
      required: ["conceptId", "type"], additionalProperties: false,
    },
    async run(args, session) {
      const conceptId = String(args.conceptId);
      const typeErr = typeError(args.type);
      if (typeErr) return toolError(typeErr);
      const snap = await db().collection("concepts").doc(conceptId).get();
      if (!snap.exists) return toolError(`No concept with id ${conceptId}. Call list_concepts first.`);
      const c = snap.data() || {};
      if ((c.status || "active") === "promoted") {
        return toolError(`Concept ${conceptId} has already been promoted to project ${c.promotedProjectId || "(unknown)"}; use set_project_type on that project instead.`);
      }
      await db().collection("concepts").doc(conceptId).set(
        { type: args.type, updatedAt: FieldValue.serverTimestamp() }, { merge: true },
      );
      await audit(session, "set_concept_type", { conceptId, from: c.type || null, to: args.type });
      return textResult({ updated: true, conceptId, type: args.type });
    },
  },
  {
    name: "set_concept_readme",
    description: "Replace a concept's README markdown. Send the COMPLETE new document — this overwrites, it does not append. The previous version is kept in the revision history. Refused once the concept has been promoted — its Docs page is the source of truth from then on; use set_project_readme with promotedProjectId instead.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        contentMd: { type: "string", description: `The whole document, markdown. Up to ${CONCEPT_MD_MAX} characters.` },
      },
      required: ["conceptId", "contentMd"], additionalProperties: false,
    },
    async run(args, session) {
      const conceptId = String(args.conceptId);
      const md = String(args.contentMd == null ? "" : args.contentMd);
      if (md.length > CONCEPT_MD_MAX) return toolError(`A concept README is limited to ${CONCEPT_MD_MAX} characters; that was ${md.length}.`);
      const snap = await db().collection("concepts").doc(conceptId).get();
      if (!snap.exists) return toolError(`No concept with id ${conceptId}. Call list_concepts first.`);
      const c = snap.data() || {};
      if ((c.status || "active") === "promoted") {
        return toolError(`Concept ${conceptId} has already been promoted to project ${c.promotedProjectId || "(unknown)"}; its README is read-only from here on. Use set_project_readme on that project instead.`);
      }
      const before = c.readmeMd || "";
      const revisionId = await recordDocRevision(session, "concept.readmeMd", { conceptId, name: c.name || "" }, before);
      await db().collection("concepts").doc(conceptId).set(
        { readmeMd: md, updatedAt: FieldValue.serverTimestamp() }, { merge: true },
      );
      await audit(session, "set_concept_readme", { conceptId, chars: md.length, replacedChars: before.length, revisionId });
      return textResult({ updated: true, conceptId, chars: md.length, replacedChars: before.length, revisionId });
    },
  },
  {
    name: "set_concept_requirements",
    description: "Replace a concept's Requirements markdown. Send the COMPLETE new document — this overwrites, it does not append. The previous version is kept in the revision history. Refused once the concept has been promoted — its Docs page is the source of truth from then on; use set_project_requirements with promotedProjectId instead.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        contentMd: { type: "string", description: `The whole document, markdown. Up to ${CONCEPT_MD_MAX} characters.` },
      },
      required: ["conceptId", "contentMd"], additionalProperties: false,
    },
    async run(args, session) {
      const conceptId = String(args.conceptId);
      const md = String(args.contentMd == null ? "" : args.contentMd);
      if (md.length > CONCEPT_MD_MAX) return toolError(`Concept requirements are limited to ${CONCEPT_MD_MAX} characters; that was ${md.length}.`);
      const snap = await db().collection("concepts").doc(conceptId).get();
      if (!snap.exists) return toolError(`No concept with id ${conceptId}. Call list_concepts first.`);
      const c = snap.data() || {};
      if ((c.status || "active") === "promoted") {
        return toolError(`Concept ${conceptId} has already been promoted to project ${c.promotedProjectId || "(unknown)"}; its Requirements are read-only from here on. Use set_project_requirements on that project instead.`);
      }
      const before = c.requirementsMd || "";
      const revisionId = await recordDocRevision(session, "concept.requirementsMd", { conceptId, name: c.name || "" }, before);
      await db().collection("concepts").doc(conceptId).set(
        { requirementsMd: md, updatedAt: FieldValue.serverTimestamp() }, { merge: true },
      );
      await audit(session, "set_concept_requirements", { conceptId, chars: md.length, replacedChars: before.length, revisionId });
      return textResult({ updated: true, conceptId, chars: md.length, replacedChars: before.length, revisionId });
    },
  },
  {
    name: "set_concept_artifact",
    description: "Set (or clear) a concept's Artifact link — a non-live mockup or clickable prototype (not a live site or wired-up code) that lets the idea be judged visually before it is promoted. It shows as 'View Artifact' on the concept's card and page. Pass artifactUrl: null to remove it. Refused once the concept has been promoted — use set_project_artifact with promotedProjectId instead.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        conceptId: { type: "string", description: "From list_concepts." },
        artifactUrl: { type: ["string", "null"], description: "An https URL to the published Artifact, or null to clear." },
      },
      required: ["conceptId"], additionalProperties: false,
    },
    async run(args, session) {
      const conceptId = String(args.conceptId);
      const ref = db().collection("concepts").doc(conceptId);
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No concept with id ${conceptId}. Call list_concepts first.`);
      const c = snap.data() || {};
      if ((c.status || "active") === "promoted") {
        return toolError(`Concept ${conceptId} has already been promoted to project ${c.promotedProjectId || "(unknown)"}; its Artifact link is read-only from here on. Use set_project_artifact on that project instead.`);
      }
      const raw = args.artifactUrl == null ? null : String(args.artifactUrl).trim() || null;
      if (raw) {
        let u;
        try { u = new URL(raw); } catch { return toolError("artifactUrl must be a full URL, or null to clear it."); }
        if (u.protocol !== "https:") return toolError("artifactUrl must be https.");
        if (raw.length > 2000) return toolError("artifactUrl is too long.");
      }
      await ref.set({ artifactUrl: raw, artifactUpdatedAt: raw ? FieldValue.serverTimestamp() : null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await audit(session, "set_concept_artifact", { conceptId, artifactUrl: raw });
      return textResult({ updated: true, conceptId, artifactUrl: raw });
    },
  },
  {
    name: "search_faq",
    description: "Search the published Personalisation Hub help centre (the same articles help.personalisationhub.com serves). Use it to answer product questions from the documented answer rather than guessing.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for in titles, summaries, keywords and body text." },
        limit: { type: "integer", minimum: 1, maximum: 25, description: "Default 8." },
        includeDrafts: { type: "boolean", description: "Include unpublished drafts (default false)." },
        release: { type: "string", description: "Only articles that apply to this release (its id or version string). Default: the current live release; no filtering if no release is live yet." },
      },
      required: ["query"], additionalProperties: false,
    },
    async run(args) {
      const terms = String(args.query || "").toLowerCase().split(/\s+/).filter((t) => t.length > 1);
      if (!terms.length) return toolError("query is required.");
      const target = await resolveFaqRelease(args.release);
      if (target.error) return toolError(target.error);
      const cats = new Map();
      const catRows = [];
      (await db().collection("faqCategories").get()).forEach((d) => { cats.set(d.id, (d.data() || {}).name || ""); catRows.push({ ...(d.data() || {}), id: d.id }); });
      // Members see hidden-from-website articles too (the Support Inbox
      // answers from them); each hit says whether it is on the website.
      const hiddenCats = faqFeed.hiddenCategoryIds(catRows);
      const hits = [];
      (await db().collection("faqArticles").limit(MAX_READ_DOCS).get()).forEach((doc) => {
        const a = doc.data() || {};
        if (a.status !== "published" && !args.includeDrafts) return;
        if (target.release && !faqArticleAppliesToRelease(a, target.releasesById, target.release.order)) return;
        const title = String(a.title || "");
        const hay = `${title}\n${a.summary || ""}\n${(a.keywords || []).join(" ")}\n${a.bodyMd || ""}`.toLowerCase();
        let score = 0;
        for (const t of terms) {
          if (title.toLowerCase().includes(t)) score += 5;
          if (String(a.summary || "").toLowerCase().includes(t)) score += 3;
          if ((a.keywords || []).some((k) => String(k).toLowerCase().includes(t))) score += 3;
          if (hay.includes(t)) score += 1;
        }
        if (score > 0) hits.push({ score, id: doc.id, title, summary: a.summary || "", docType: a.docType || null, category: cats.get(a.categoryId) || null, slug: a.slug || null, status: a.status, hiddenFromWebsite: faqFeed.isHiddenFromWebsite(a, hiddenCats) });
      });
      hits.sort((x, y) => y.score - x.score);
      const limit = Math.min(Math.max(parseInt(args.limit, 10) || 8, 1), 25);
      return textResult({ matched: hits.length, release: releaseSummary(target.release), results: hits.slice(0, limit) });
    },
  },
  {
    name: "get_faq_article",
    description: "The full markdown body of one help-centre article, by id or slug.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        articleId: { type: "string", description: "Article id from search_faq." },
        slug: { type: "string", description: "Article slug, if you don't have the id." },
        release: { type: "string", description: "Only return the article if it applies to this release (its id or version string). Without it the article is always returned, with appliesToRelease saying whether it applies to the current live release." },
      },
      additionalProperties: false,
    },
    async run(args) {
      const target = await resolveFaqRelease(args.release);
      if (target.error) return toolError(target.error);
      let snap = null;
      if (args.articleId) {
        const s = await db().collection("faqArticles").doc(String(args.articleId)).get();
        if (s.exists) snap = s;
      }
      if (!snap && args.slug) {
        const q = await db().collection("faqArticles").where("slug", "==", String(args.slug)).limit(1).get();
        if (!q.empty) snap = q.docs[0];
      }
      if (!snap) return toolError("No article with that id or slug. Use search_faq to find one.");
      const a = snap.data() || {};
      const applies = target.release ? faqArticleAppliesToRelease(a, target.releasesById, target.release.order) : true;
      if (target.requested && !applies) {
        return toolError(`Article ${snap.id} doesn't apply to release ${target.release.version || target.release.name || target.release.id} (it was introduced later or removed earlier). Use search_faq with the same release to find what does.`);
      }
      const cat = a.categoryId ? await db().collection("faqCategories").doc(a.categoryId).get() : null;
      const catRows = [];
      (await db().collection("faqCategories").get()).forEach((d) => catRows.push({ ...(d.data() || {}), id: d.id }));
      const hiddenCats = faqFeed.hiddenCategoryIds(catRows);
      return textResult({
        hiddenFromWebsite: faqFeed.isHiddenFromWebsite(a, hiddenCats),
        hiddenFromWebsiteOwnFlag: a.hiddenFromWebsite === true,
        id: snap.id, title: a.title || "", slug: a.slug || "", docType: a.docType || null,
        category: cat && cat.exists ? (cat.data() || {}).name : null,
        status: a.status || null, summary: a.summary || "", keywords: a.keywords || [],
        bodyMd: a.bodyMd || "",
        seoTitle: a.seoTitle || null, metaDescription: a.metaDescription || null,
        directAnswer: a.directAnswer || null, questionVariants: a.questionVariants || [], articleType: a.articleType || null,
        missingSeoFields: faqMissingSeoFields(a),
        hasPendingRevision: !!a.pendingRevision,
        introducedInReleaseId: a.introducedInReleaseId || null,
        removedInReleaseId: a.removedInReleaseId || null,
        release: releaseSummary(target.release),
        appliesToRelease: applies,
      });
    },
  },
  // ── Documentation library (Support › Documentation), read-only ──────────
  // The internal docs library that replaced Confluence: `docCategories`
  // (sections and folders) and `docArticles` (the documents, every migrated
  // Confluence page among them). Members only, like the console page; the
  // writes stay in the console's own editor. search_console (source
  // "documentation") searches their text; these two list and read them.
  {
    name: "list_documentation",
    description: "The documentation library (Support › Documentation: the team's internal product and technical documentation, including every page migrated from Confluence), without the text. Returns {sections: [{id, name, parentId, location, documents}], categoryId, totalDocuments, offset, documents: [{id, title, slug, location, categoryId, docType, status, needsReview, archived, area, updatedAt, url, origin}], nextOffset}. area is Platform (one section per release) or Internal operations (one per project), null when neither is set; pass area to list only one. Internal operations documents are never a source for help articles, the Answer Engine or the website. categoryId narrows to one section or folder and everything under it. Documents under Archive (or from archived Confluence pages) are left out unless includeArchived is true. To search the text, use search_console with sources [\"documentation\"]; read one with get_documentation.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        categoryId: { type: "string", description: "A section or folder id (from sections). Its sub-folders are included." },
        includeArchived: { type: "boolean", description: "Also documents under Archive and drafts. Default false." },
        area: { type: "string", enum: goLiveCore.AREAS, description: "Only documents and sections of this area." },
        offset: { type: "integer", minimum: 0, description: "Where to start (the previous page's nextOffset)." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Documents per page. Default 50, max 100." },
      },
      additionalProperties: false,
    },
    async run(args) {
      const cats = new Map();
      (await db().collection("docCategories").get()).forEach((d) => cats.set(d.id, d.data() || {}));
      const categoryId = args.categoryId ? String(args.categoryId) : null;
      if (categoryId && !cats.has(categoryId)) return toolError(`No documentation section with id ${categoryId}. Call list_documentation without categoryId to see the sections.`);
      const within = categoryId ? new Set(docLibrary.subtreeIds(cats, categoryId)) : null;
      const offset = Number.isInteger(Number(args.offset)) && Number(args.offset) > 0 ? Number(args.offset) : 0;
      const limit = Math.max(1, Math.min(100, Number.isInteger(Number(args.limit)) && Number(args.limit) > 0 ? Number(args.limit) : 50));
      const counts = new Map();
      const rows = [];
      const catRows = [...cats.entries()].map(([id, c]) => ({ ...c, id })), projectRows = [...(await loadProjectsById()).values()];
      const area = args.area ? String(args.area) : null;
      if (area && !goLiveCore.AREAS.includes(area)) return toolError(`area must be one of: ${goLiveCore.AREAS.join(", ")}.`);
      const snap = await db().collection("docArticles").select("area", "projectId", "title", "slug", "categoryId", "docType", "status", "needsReview", "source", "order", "updatedAt").limit(MAX_READ_DOCS * 2).get();
      snap.forEach((d) => {
        const a = d.data() || {};
        counts.set(a.categoryId || null, (counts.get(a.categoryId || null) || 0) + 1);
        if (within && !within.has(a.categoryId)) return;
        const archived = a.status !== "published" || docLibrary.isArchived(cats, a);
        if (archived && args.includeArchived !== true) return;
        const docArea = goLiveCore.areaOf(a, catRows, projectRows) || null;
        if (area && docArea !== area) return;
        const src = docLibrary.sourceOf(a);
        rows.push({
          id: d.id, title: a.title || d.id, slug: a.slug || null, location: docLibrary.locationOf(cats, a.categoryId) || null, categoryId: a.categoryId || null,
          docType: a.docType || null, status: a.status || null, needsReview: a.needsReview === true, archived, area: docArea,
          updatedAt: tsToISO(a.updatedAt), url: `${PUBLIC_ORIGIN}/#doc/${d.id}`,
          origin: src ? { system: src.system, pageId: src.pageId, space: src.space, lastUpdated: src.lastUpdated } : null,
          _order: docLibrary.orderOf(a),
        });
      });
      rows.sort((x, y) => String(x.location || "").localeCompare(String(y.location || "")) || x._order - y._order || String(x.title).localeCompare(String(y.title)));
      if (offset > rows.length) return toolError(`offset ${offset} is past the end: ${rows.length} documents match.`);
      const page = rows.slice(offset, offset + limit).map((r) => { const o = Object.assign({}, r); delete o._order; return o; });
      const out = { categoryId, totalDocuments: rows.length, offset, documents: page, nextOffset: offset + limit < rows.length ? offset + limit : null };
      if (offset === 0) {
        out.sections = [...cats.entries()]
          .map(([id, c]) => ({ id, name: c.name || id, parentId: c.parentId || null, location: docLibrary.locationOf(cats, id), area: goLiveCore.areaOf({ ...c, categoryId: null }, catRows, []) || null, documents: counts.get(id) || 0, _order: docLibrary.orderOf(c) }))
          .filter((c) => (!within || within.has(c.id)) && (!area || c.area === area))
          .sort((x, y) => x.location.localeCompare(y.location) || x._order - y._order)
          .map((c) => { delete c._order; return c; });
      }
      return textResult(JSON.stringify(out));
    },
  },
  {
    name: "get_documentation",
    description: "Read ONE document of the documentation library (Support › Documentation, including pages migrated from Confluence) as Markdown, a page or a section at a time. docId is the id from search_console (source \"documentation\") or list_documentation (a migrated page's id is cf-<Confluence page id>); slug works too. Returns {id, title, slug, location, categoryId, docType, status, needsReview, archived, summary, keywords, projectId, origin (system, pageId, space, path, lastUpdated, archived, url for a migrated page), updatedAt, url, totalChars, offset, content, nextOffset}. Paging, outline and section work as in get_project_document: pages are maxChars long (default 40000, max 50000), nextOffset is null on the last, the first page (or outline:true) carries outline [{level, heading, offset}], and section reads one heading's part.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string", description: "Document id, e.g. cf-268075017." },
        slug: { type: "string", description: "The document's slug, if you don't have the id." },
        section: { type: "string", description: "Heading text to read just that section." },
        offset: { type: "integer", minimum: 0, description: "Where to start reading (the previous page's nextOffset)." },
        maxChars: { type: "integer", minimum: 1, maximum: DOC_PAGE_MAX, description: `Page length. Default ${DOC_PAGE_DEFAULT}, max ${DOC_PAGE_MAX}.` },
        outline: { type: "boolean", description: "Include the heading outline even when not on the first page." },
      },
      additionalProperties: false,
    },
    async run(args) {
      if (!args.docId && !args.slug) return toolError("Give docId (or slug). search_console with sources [\"documentation\"] or list_documentation finds one.");
      let snap = null;
      if (args.docId) {
        const s = await db().collection("docArticles").doc(String(args.docId)).get();
        if (s.exists) snap = s;
      }
      if (!snap && args.slug) {
        const q = await db().collection("docArticles").where("slug", "==", String(args.slug)).limit(1).get();
        if (!q.empty) snap = q.docs[0];
      }
      if (!snap) return toolError("No document with that id or slug. Use search_console with sources [\"documentation\"], or list_documentation, to find one.");
      let offset = 0;
      if (args.offset !== undefined && args.offset !== null) {
        offset = Number(args.offset);
        if (!Number.isInteger(offset) || offset < 0) return toolError("offset must be a non-negative integer.");
      }
      let maxChars = DOC_PAGE_DEFAULT;
      if (args.maxChars !== undefined && args.maxChars !== null) {
        maxChars = Number(args.maxChars);
        if (!Number.isInteger(maxChars) || maxChars < 1) return toolError("maxChars must be a positive integer.");
        maxChars = Math.min(maxChars, DOC_PAGE_MAX);
      }
      const a = snap.data() || {};
      const cats = new Map();
      (await db().collection("docCategories").get()).forEach((d) => cats.set(d.id, d.data() || {}));
      const full = docLibrary.bodyMarkdown(a);
      const outline = outlineOf(full);
      let text = full;
      let sectionOffset = null;
      let sectionName = null;
      if (args.section !== undefined && args.section !== null && String(args.section).trim() !== "") {
        const sec = findSection(full, outline, args.section);
        if (!sec) {
          const list = outline.slice(0, 200).map((h) => `${"#".repeat(h.level)} ${clip(h.heading, 120)}`).join("\n");
          return toolError(`No section matching "${clip(String(args.section), 200)}" in ${a.title || snap.id}. Headings:\n${list || "(none — the document has no headings)"}`);
        }
        text = full.slice(sec.start, sec.end);
        sectionOffset = sec.start;
        sectionName = sec.heading;
      }
      if (offset > text.length || (offset === text.length && text.length > 0)) {
        return toolError(`offset ${offset} is past the end: ${sectionName ? "the section" : "the document"} has ${text.length} characters.`);
      }
      const out = {
        id: snap.id, title: a.title || snap.id, slug: a.slug || null, location: docLibrary.locationOf(cats, a.categoryId) || null, categoryId: a.categoryId || null,
        docType: a.docType || null, status: a.status || null, needsReview: a.needsReview === true,
        archived: a.status !== "published" || docLibrary.isArchived(cats, a),
        summary: a.summary || "", keywords: Array.isArray(a.keywords) ? a.keywords : [], projectId: a.projectId || null,
        origin: docLibrary.sourceOf(a), updatedAt: tsToISO(a.updatedAt), url: `${PUBLIC_ORIGIN}/#doc/${snap.id}`,
      };
      if (sectionName !== null) { out.section = sectionName; out.sectionOffset = sectionOffset; }
      out.totalChars = text.length;
      out.offset = offset;
      if ((offset === 0 && sectionName === null) || args.outline === true) {
        out.outline = [];
        let used = 0;
        for (const h of outline) {
          const entry = { level: h.level, heading: clip(h.heading, DOC_HEADING_MAX), offset: h.offset };
          const len = JSON.stringify(entry).length + 1;
          if (used + len > DOC_OUTLINE_BUDGET) { out.outlineTruncated = true; break; }
          out.outline.push(entry);
          used += len;
        }
      }
      const build = (end) => Object.assign({}, out, { content: text.slice(offset, end), nextOffset: end < text.length ? end : null });
      let hi = safePageEnd(text, offset, Math.min(text.length, offset + maxChars));
      if (JSON.stringify(build(hi)).length > DOC_RESULT_MAX) {
        let lo = offset;
        while (hi - lo > 1) {
          const mid = lo + Math.floor((hi - lo) / 2);
          if (JSON.stringify(build(mid)).length <= DOC_RESULT_MAX) lo = mid; else hi = mid;
        }
        hi = safePageEnd(text, offset, lo);
        if (hi <= offset) hi = Math.min(text.length, offset + 2);
      }
      return textResult(JSON.stringify(build(hi)));
    },
  },
  // ── FAQ / Help Center: write tools ───────────────────────────────────────
  // Reuses the SAME pendingRevision/needsReview mechanism the Deploy flow's
  // own "FAQ impact review" already writes (ROUTINE_INSTRUCTIONS.md ->
  // "FAQ impact review (Deploy flow, step 3b)"; promotion logic in
  // functions/index.js -> promoteFaqRevisionIfReady) rather than inventing a
  // second one — that function is what makes "approve it and the hourly
  // export publishes it" actually true. Only create_faq_article writes a
  // faqArticles doc directly, and only ever with status "draft"; every
  // other write here only ever touches pendingRevision/needsReview, never
  // the live fields, never reviewStatus: "approved", never previousRevision,
  // and never deletes anything — approval and publishing stay human, in the
  // console. See REQUIREMENTS.md -> "FAQ revision review" for the full
  // shape and why sourceItemIds is omitted for an MCP-originated proposal.
  {
    name: "create_faq_article",
    description: "Create a new help-centre article as a draft. It is never published by this tool — a person reviews and publishes it from FAQ Management, exactly like an article typed there.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: `Up to ${FAQ_TITLE_MAX} characters.` },
        categoryId: { type: "string", description: "An existing faqCategories doc id (the console's Settings page manages categories; there is no MCP tool to list them yet)." },
        slug: { type: "string", description: "URL slug. Derived from the title when omitted; a slug already in use gets -2, -3, … appended." },
        summary: { type: "string", description: `Shown in search results. Up to ${FAQ_SUMMARY_MAX} characters.` },
        keywords: { type: "array", items: { type: "string" }, description: `Search terms. Up to ${FAQ_KEYWORDS_MAX}.` },
        docType: { type: "string", enum: FAQ_DOC_TYPES, description: "This article's Diátaxis type per docs/CONTRIBUTING-docs.md §2. Defaults to 'faq'." },
        bodyMd: { type: "string", description: `The article body — the same HTML shape the console's rich-text editor saves (paragraphs, headings, lists, callouts; see REQUIREMENTS.md -> "Rich formatting in article bodies"). Up to ${FAQ_BODY_MAX} characters.` },
        programId: { type: "string", description: "An existing programs doc id. Required unless projectId is given and that project itself has a programId set (used as the default) — every article needs to resolve to a program so FAQ impact review on a deploy can find it." },
        projectId: { type: "string", description: "Optional — an existing Platform project id, from list_projects. Also supplies the default programId (see above) when programId is omitted. An Internal operations project, or one with no type, is refused: internal content never goes to the Help Centre." },
        hiddenFromWebsite: { type: "boolean", description: "true keeps the article off the website and public help search even once a person publishes it; the Support Inbox still answers customer emails from it. Use it for a feature that hasn't launched yet. Default false (a category or folder hidden with set_faq_visibility hides its articles either way)." },
        ...FAQ_SEO_PROPERTIES,
      },
      required: ["title", "categoryId", "bodyMd"], additionalProperties: false,
    },
    async run(args, session) {
      const title = String(args.title || "").trim();
      if (!title) return toolError("title is required.");
      if (title.length > FAQ_TITLE_MAX) return toolError(`title is limited to ${FAQ_TITLE_MAX} characters.`);
      const bodyMd = String(args.bodyMd == null ? "" : args.bodyMd);
      if (!bodyMd.trim()) return toolError("bodyMd is required.");
      if (bodyMd.length > FAQ_BODY_MAX) return toolError(`bodyMd is limited to ${FAQ_BODY_MAX} characters (the same ceiling the console editor has); that was ${bodyMd.length}.`);
      const categoryId = String(args.categoryId || "").trim();
      if (!categoryId) return toolError("categoryId is required.");
      const catSnap = await db().collection("faqCategories").doc(categoryId).get();
      if (!catSnap.exists) return toolError(`No FAQ category with id ${categoryId}. categoryId must be an existing faqCategories doc — check the console's Settings page.`);
      const summary = args.summary == null ? "" : String(args.summary).trim();
      if (summary.length > FAQ_SUMMARY_MAX) return toolError(`summary is limited to ${FAQ_SUMMARY_MAX} characters.`);
      let keywords = [];
      if (args.keywords != null) {
        if (!Array.isArray(args.keywords)) return toolError("keywords must be an array of strings.");
        keywords = args.keywords.map((k) => String(k).trim()).filter(Boolean);
        if (keywords.length > FAQ_KEYWORDS_MAX) return toolError(`keywords is limited to ${FAQ_KEYWORDS_MAX} entries.`);
      }
      const docType = args.docType != null ? String(args.docType) : "faq";
      if (!FAQ_DOC_TYPES.includes(docType)) return toolError(`docType must be one of: ${FAQ_DOC_TYPES.join(", ")}.`);
      if (args.hiddenFromWebsite != null && typeof args.hiddenFromWebsite !== "boolean") return toolError("hiddenFromWebsite must be true or false.");
      const hiddenFromWebsite = args.hiddenFromWebsite === true;
      const seo = parseFaqSeoArgs(args);
      if (seo.error) return toolError(seo.error);
      // A new article stores only the SEO fields that have a value.
      const seoFields = {};
      Object.keys(seo.fields).forEach((k) => { if (seo.fields[k] != null) seoFields[k] = seo.fields[k]; });
      let projectId = null;
      let projectData = null;
      if (args.projectId != null && String(args.projectId).trim()) {
        projectId = String(args.projectId).trim();
        const projSnap = await db().collection("projects").doc(projectId).get();
        if (!projSnap.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
        projectData = projSnap.data() || {};
      }
      const internal = sourceGuard.articleReason(await sourceGuard.loadContext(db()), { projectId, title, summary, bodyMd, directAnswer: seoFields.directAnswer });
      if (internal) return toolError(sourceGuard.refusal("This article", internal));
      let programId = null;
      if (args.programId != null && String(args.programId).trim()) {
        programId = String(args.programId).trim();
        if (!(await db().collection("programs").doc(programId).get()).exists) return toolError(`No program with id ${programId}.`);
      } else if (projectData && projectData.programId) {
        programId = projectData.programId;
      }
      // Every article needs to resolve to a program (see faq/README.md ->
      // "Article scoping") so a deploy's FAQ impact review can ever find
      // it — an unscoped article was exactly the gap that left every
      // console-related article invisible to that review (backlog item
      // GiceSVMWdEiETinAVLVM).
      if (!programId) {
        return toolError("programId is required (or pass projectId for a project whose own programId can be used as the default). Call list_projects to see each project's programId, or ask a person which program this article belongs to.");
      }
      const slugBase = slugifyFaq(String(args.slug || "").trim() || title);
      if (!slugBase) return toolError("Could not derive a slug — give a title with at least one letter or number, or pass slug explicitly.");
      if (slugBase.length > FAQ_SLUG_MAX) return toolError(`slug is limited to ${FAQ_SLUG_MAX} characters.`);
      const slug = await uniqueFaqSlug(slugBase);

      // Same "max existing order + 1" rule the console's own saveFaqArticle
      // uses (public/js/app.js), so a new draft sorts after everything else
      // until a person deliberately reorders it.
      let maxOrder = -1;
      (await db().collection("faqArticles").limit(MAX_READ_DOCS).get()).forEach((d) => {
        const o = (d.data() || {}).order;
        if (typeof o === "number" && o > maxOrder) maxOrder = o;
      });

      const ref = await db().collection("faqArticles").add({
        categoryId, projectId, programId,
        title, slug, summary, bodyMd, docType, keywords,
        ...seoFields,
        ...(hiddenFromWebsite ? { hiddenFromWebsite: true } : {}),
        status: "draft",
        needsReview: false,
        order: maxOrder + 1,
        createdVia: "mcp",
        createdByEmail: session.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await audit(session, "create_faq_article", { articleId: ref.id, title, slug, categoryId, hiddenFromWebsite });
      return textResult({
        created: true, articleId: ref.id, title, slug, categoryId, docType, status: "draft", hiddenFromWebsite,
        missingSeoFields: faqMissingSeoFields(seoFields),
        note: "Created as a draft. Nothing is published until a person reviews and publishes it from FAQ Management.",
      });
    },
  },
  {
    name: "update_faq_article",
    description: "Propose a change to an existing article's title, summary, keywords, doc type and/or body. This never edits the live article — it parks the change as a pendingRevision for a person to review and approve in FAQ Management, the exact mechanism the Deploy flow's own FAQ impact review already uses. Only title/summary/bodyMd/keywords/docType are revisable this way; category, slug, project and program links are live-only fields this review mechanism doesn't carry, so changing those stays a direct console edit. Use create_faq_article for a brand-new article instead.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        articleId: { type: "string", description: "From search_faq, get_faq_article or list_pending_faq_revisions." },
        reason: { type: "string", description: `Why this change is needed — shown to the person reviewing it. Required. Up to ${FAQ_REASON_MAX} characters.` },
        title: { type: "string", description: `Up to ${FAQ_TITLE_MAX} characters.` },
        summary: { type: "string", description: `Up to ${FAQ_SUMMARY_MAX} characters.` },
        keywords: { type: "array", items: { type: "string" }, description: `Up to ${FAQ_KEYWORDS_MAX}.` },
        docType: { type: "string", enum: FAQ_DOC_TYPES },
        bodyMd: { type: "string", description: `Up to ${FAQ_BODY_MAX} characters.` },
        ...FAQ_SEO_PROPERTIES,
      },
      required: ["articleId", "reason"], additionalProperties: false,
    },
    async run(args, session) {
      const reason = String(args.reason || "").trim();
      if (!reason) return toolError("reason is required — it's shown to whoever reviews this change.");
      if (reason.length > FAQ_REASON_MAX) return toolError(`reason is limited to ${FAQ_REASON_MAX} characters.`);
      const ref = db().collection("faqArticles").doc(String(args.articleId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No FAQ article with id ${args.articleId}. Use search_faq to find one.`);
      const a = snap.data() || {};
      if (a.pendingRevision && a.pendingRevision.reviewStatus === "approved") {
        return toolError("This article already has an approved update waiting to go live — a person has signed that off. Wait for it to be promoted, or have them withdraw it in FAQ Management, before proposing another change.");
      }
      // Building on it here would take it out of its release's one approval (release-help.js).
      if (a.pendingRevision && a.pendingRevision.sourceReleaseId) {
        return toolError("This article has a change waiting with its release's help articles, which go live together by one approval. Edit it on the release's page (Releases → Help Centre audit), or propose this after that approval.");
      }
      // An existing awaiting-review proposal (from this tool, or from the
      // Deploy flow's own FAQ impact review) is the base to build on, not
      // the live text — same rule ROUTINE_INSTRUCTIONS.md gives the
      // Routine itself, so two proposals in a row don't clobber each other.
      const base = a.pendingRevision && a.pendingRevision.reviewStatus === "awaiting-review" ? a.pendingRevision : a;
      const rev = {
        title: base.title || a.title || "",
        summary: typeof base.summary === "string" ? base.summary : (a.summary || ""),
        bodyMd: typeof base.bodyMd === "string" ? base.bodyMd : (a.bodyMd || ""),
      };
      if (Array.isArray(base.keywords)) rev.keywords = base.keywords;
      else if (Array.isArray(a.keywords)) rev.keywords = a.keywords;
      if (base.docType || a.docType) rev.docType = base.docType || a.docType;
      // Build on an existing proposal's SEO fields too (keys it carries).
      if (base !== a) FAQ_SEO_FIELDS.forEach((k) => { if (k in base) rev[k] = base[k]; });

      let changed = false;
      if (args.title != null) {
        const t = String(args.title).trim();
        if (!t) return toolError("title cannot be emptied.");
        if (t.length > FAQ_TITLE_MAX) return toolError(`title is limited to ${FAQ_TITLE_MAX} characters.`);
        rev.title = t; changed = true;
      }
      if (args.summary != null) {
        const s = String(args.summary).trim();
        if (s.length > FAQ_SUMMARY_MAX) return toolError(`summary is limited to ${FAQ_SUMMARY_MAX} characters.`);
        rev.summary = s; changed = true;
      }
      if (args.bodyMd != null) {
        const b = String(args.bodyMd);
        if (!b.trim()) return toolError("bodyMd cannot be emptied.");
        if (b.length > FAQ_BODY_MAX) return toolError(`bodyMd is limited to ${FAQ_BODY_MAX} characters; that was ${b.length}.`);
        rev.bodyMd = b; changed = true;
      }
      if (args.keywords != null) {
        if (!Array.isArray(args.keywords)) return toolError("keywords must be an array of strings.");
        const kw = args.keywords.map((k) => String(k).trim()).filter(Boolean);
        if (kw.length > FAQ_KEYWORDS_MAX) return toolError(`keywords is limited to ${FAQ_KEYWORDS_MAX} entries.`);
        rev.keywords = kw; changed = true;
      }
      if (args.docType != null) {
        if (!FAQ_DOC_TYPES.includes(args.docType)) return toolError(`docType must be one of: ${FAQ_DOC_TYPES.join(", ")}.`);
        rev.docType = args.docType; changed = true;
      }
      const seo = parseFaqSeoArgs(args);
      if (seo.error) return toolError(seo.error);
      if (Object.keys(seo.fields).length) { Object.assign(rev, seo.fields); changed = true; }
      if (!changed) return toolError("Nothing to propose — pass at least one of title, summary, bodyMd, keywords, docType, seoTitle, metaDescription, directAnswer, questionVariants, articleType.");

      const internal = sourceGuard.articleReason(await sourceGuard.loadContext(db()), { projectId: a.projectId, ...rev });
      if (internal) return toolError(sourceGuard.refusal("This change", internal));

      // No sourceItemIds: no backlog ticket triggered this, unlike a Deploy-
      // flow proposal. promoteFaqRevisionIfReady (functions/index.js) treats
      // a missing/empty sourceItemIds as nothing left to wait on, so
      // approval alone promotes it — see REQUIREMENTS.md -> "FAQ revision
      // review". proposedBy carries the real signed-in email (not the
      // literal "claude" the Routine uses) so FAQ Management's "Proposed
      // by" line shows who actually asked for this; proposedVia is the
      // explicit, machine-readable marker of which path wrote it, same
      // "via: mcp" convention recordDocRevision already uses above.
      const pendingRevision = Object.assign({}, rev, {
        reason,
        proposedBy: session.email,
        proposedVia: "mcp",
        proposedAt: new Date().toISOString(),
        reviewStatus: "awaiting-review",
      });
      await ref.update({ pendingRevision, needsReview: true, updatedAt: FieldValue.serverTimestamp() });
      await audit(session, "update_faq_article", { articleId: ref.id, reasonChars: reason.length });
      return textResult({
        proposed: true, articleId: ref.id, needsReview: true, reviewStatus: "awaiting-review",
        note: "The live article is unchanged. A person reviews this in FAQ Management (Review proposed update); approving it publishes on the next hourly FAQ export — no ticket or deploy train needed, since no sourceItemIds are attached.",
      });
    },
  },
  // ── Hidden from the website (3HabqHlC4WwL137CYTv1) ───────────────────────
  // A category, folder or article can be kept off the website (the Support
  // Centre, the faq/data export, public help search) while the Support Inbox
  // still answers emails from it — how articles for a not-yet-launched
  // feature are written. Agents writing those articles hide them here.
  // Hiding is always allowed. Showing something on the website is a launch,
  // so over MCP it is refused for a live article and for a category or
  // folder; a person does that in FAQ Management. A draft article can be
  // un-hidden, as nothing reaches the website until a person publishes it.
  {
    name: "list_faq_categories",
    description: "Every help-centre category and folder (a folder is a category with a parentId), with its icon and whether it is hidden from the website. Use the ids with create_faq_article and set_faq_visibility.",
    scope: "board.read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      const rows = [];
      (await db().collection("faqCategories").get()).forEach((d) => rows.push({ ...(d.data() || {}), id: d.id }));
      const hiddenCats = faqFeed.hiddenCategoryIds(rows);
      const out = rows.map((c) => ({
        id: c.id, name: c.name || "", parentId: c.parentId || null, icon: c.icon || "help", order: typeof c.order === "number" ? c.order : 0,
        hiddenFromWebsite: hiddenCats.has(c.id), hiddenFromWebsiteOwnFlag: c.hiddenFromWebsite === true,
      }));
      out.sort((x, y) => x.order - y.order || x.id.localeCompare(y.id));
      return textResult({ matched: out.length, categories: out });
    },
  },
  {
    name: "set_faq_visibility",
    description: "Hide a help-centre article, folder or category from the website, or show a draft article again. Hidden content is left out of the website and public help search, but the Support Inbox still answers customer emails from it; hiding a category or folder hides everything in it. Pass exactly one of articleId or categoryId. Showing a live article, a folder or a category on the website launches it, so that is done by a person in FAQ Management, not here.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        articleId: { type: "string", description: "From search_faq or get_faq_article." },
        categoryId: { type: "string", description: "A category or folder id, from list_faq_categories." },
        hiddenFromWebsite: { type: "boolean", description: "true hides it from the website; false shows it (draft articles only over MCP)." },
      },
      required: ["hiddenFromWebsite"], additionalProperties: false,
    },
    async run(args, session) {
      if (typeof args.hiddenFromWebsite !== "boolean") return toolError("hiddenFromWebsite must be true or false.");
      const articleId = args.articleId != null ? String(args.articleId).trim() : "";
      const categoryId = args.categoryId != null ? String(args.categoryId).trim() : "";
      if (!!articleId === !!categoryId) return toolError("Pass exactly one of articleId or categoryId.");
      const hide = args.hiddenFromWebsite;
      const collection = articleId ? "faqArticles" : "faqCategories";
      const id = articleId || categoryId;
      const ref = db().collection(collection).doc(id);
      const snap = await ref.get();
      if (!snap.exists) return toolError(articleId ? `No FAQ article with id ${id}. Use search_faq to find one.` : `No FAQ category with id ${id}. Use list_faq_categories.`);
      const cur = snap.data() || {};
      if (!hide) {
        if (categoryId) return toolError("Showing a category or folder on the website launches every article in it, so a person does that in FAQ Management (edit the category, untick Hide from website).");
        if (cur.status === "published") return toolError("This article is live, so showing it on the website launches it. A person does that in FAQ Management (open the article, untick Hide from website).");
      }
      const was = cur.hiddenFromWebsite === true;
      if (was !== hide) await ref.set({ hiddenFromWebsite: hide, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await audit(session, "set_faq_visibility", { [articleId ? "articleId" : "categoryId"]: id, hiddenFromWebsite: hide, changed: was !== hide });
      return textResult({
        updated: was !== hide, [articleId ? "articleId" : "categoryId"]: id, hiddenFromWebsite: hide,
        note: hide
          ? "Hidden from the website and public help search; the Support Inbox still answers from it. A person shows it again in FAQ Management when the feature launches."
          : "No longer hidden. It still reaches the website only once a person publishes it.",
      });
    },
  },
  {
    name: "list_pending_faq_revisions",
    description: "Every FAQ article with a proposed update waiting for a person's review — written by the Deploy flow's own FAQ impact review as well as by update_faq_article. Use get_faq_revision for the full old-vs-new comparison on one.",
    scope: "board.read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      const snap = await db().collection("faqArticles").where("needsReview", "==", true).limit(MAX_READ_DOCS).get();
      const rows = [];
      snap.forEach((doc) => {
        const a = doc.data() || {};
        const rev = a.pendingRevision;
        // needsReview can also be set with no concrete proposal attached —
        // the older, coarser per-project "something changed, go look"
        // safety net (see onBacklogItemPublishedLive in functions/index.js).
        // There's nothing to diff there, so it's out of scope for this tool.
        if (!rev) return;
        rows.push({
          articleId: doc.id,
          title: a.title || rev.title || "",
          isNewArticle: !!rev.isNew,
          reviewStatus: rev.reviewStatus || null,
          proposedBy: rev.proposedBy || null,
          proposedVia: rev.proposedVia || null,
          proposedAt: rev.proposedAt || null,
          reason: rev.reason || null,
          sourceItemIds: Array.isArray(rev.sourceItemIds) ? rev.sourceItemIds : [],
        });
      });
      rows.sort((x, y) => String(y.proposedAt || "").localeCompare(String(x.proposedAt || "")));
      return textResult({ matched: rows.length, revisions: rows });
    },
  },
  {
    name: "get_faq_revision",
    description: "The live text and the proposed pendingRevision for one article, side by side, so a caller can see exactly what a review would compare.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: { articleId: { type: "string" } },
      required: ["articleId"], additionalProperties: false,
    },
    async run(args) {
      const snap = await db().collection("faqArticles").doc(String(args.articleId)).get();
      if (!snap.exists) return toolError(`No FAQ article with id ${args.articleId}.`);
      const a = snap.data() || {};
      const rev = a.pendingRevision;
      if (!rev) return toolError("That article has no pending revision to compare.");
      return textResult({
        articleId: snap.id,
        isNewArticle: !!rev.isNew,
        // A proposal that creates a brand-new article has no live text yet.
        live: rev.isNew ? null : {
          title: a.title || "", summary: a.summary || "", bodyMd: a.bodyMd || "",
          keywords: a.keywords || [], docType: a.docType || null, status: a.status || null,
        },
        proposed: {
          title: rev.title || "", summary: rev.summary || "", bodyMd: rev.bodyMd || "",
          keywords: rev.keywords || [], docType: rev.docType || null,
        },
        reason: rev.reason || null,
        reviewStatus: rev.reviewStatus || null,
        proposedBy: rev.proposedBy || null,
        proposedVia: rev.proposedVia || null,
        proposedAt: rev.proposedAt || null,
        sourceItemIds: Array.isArray(rev.sourceItemIds) ? rev.sourceItemIds : [],
      });
    },
  },
  {
    name: "comment_on_faq_revision",
    description: "Add a comment about a proposed FAQ update, attributed to you. Recorded on the article as an audit trail — the console's FAQ Management review page does not render this thread yet, so treat it as a note for later rather than a live conversation.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        articleId: { type: "string" },
        text: { type: "string", description: "The comment. Up to 4000 characters." },
      },
      required: ["articleId", "text"], additionalProperties: false,
    },
    async run(args, session) {
      const text = String(args.text || "").trim();
      if (!text) return toolError("text is required.");
      if (text.length > 4000) return toolError("A comment is limited to 4000 characters.");
      const ref = db().collection("faqArticles").doc(String(args.articleId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No FAQ article with id ${args.articleId}.`);
      if (!(snap.data() || {}).pendingRevision) return toolError("That article has no pending revision to comment on.");
      // A plain Date, not serverTimestamp(): Firestore rejects the sentinel
      // inside arrayUnion — same reason add_item_comment above uses one.
      await ref.update({
        reviewComments: FieldValue.arrayUnion({ author: session.email, text, at: new Date() }),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await audit(session, "comment_on_faq_revision", { articleId: ref.id, chars: text.length });
      return textResult({ added: true, articleId: ref.id, author: session.email });
    },
  },
  // ── Skills library ────────────────────────────────────────────────────
  // Organisation-wide, unscoped to any one project (unlike backlogItems/
  // projectDocs) — a shared library of packaged instructions any team
  // member's agent can pull in over MCP, and the console's own Skills page
  // (public/js/app.js) renders for a human. Read is any signed-in member,
  // viewer included, matching firestore.rules' `isBoardReader()` on
  // `skills`; only an editor may add, replace or remove one.
  {
    name: "list_skills",
    description: "Every skill in the shared organisation-wide skills library — name, slug, summary, version, file count, when it was last updated, and whether it's due a periodic review (reviewDue — see mark_skill_reviewed). Returns light summaries, not file contents; call get_skill for the full files of one.",
    scope: "board.read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      const snap = await db().collection("skills").limit(MAX_READ_DOCS).get();
      const mergeDates = await loadPublishedMergeDates();
      const rows = [];
      snap.forEach((doc) => {
        const d = doc.data() || {};
        rows.push(Object.assign({
          id: doc.id,
          name: d.name || "",
          slug: d.slug || "",
          summary: d.summary || "",
          version: d.version || "",
          owningTeam: d.owningTeam || null,
          fileCount: Array.isArray(d.files) ? d.files.length : 0,
          updatedAt: tsToISO(d.updatedAt),
        }, skillReviewStatus(d, mergeDates)));
      });
      rows.sort((a, b) => a.name.localeCompare(b.name));
      return textResult({ matched: rows.length, skills: rows });
    },
  },
  {
    name: "get_skill",
    description: "One skill in full, including every file's path and content, by id or slug — plus whether it's due a periodic review (reviewDue, see mark_skill_reviewed).",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        skillId: { type: "string", description: "From list_skills." },
        slug: { type: "string", description: "The skill's slug, if you don't have the id." },
      },
      additionalProperties: false,
    },
    async run(args) {
      if (!args.skillId && !args.slug) return toolError("Pass skillId or slug. Use list_skills to find one.");
      const snap = await findSkillByIdOrSlug(args.skillId, args.slug);
      if (!snap) return toolError("No skill with that id or slug. Use list_skills to find one.");
      const d = snap.data() || {};
      const mergeDates = await loadPublishedMergeDates();
      return textResult(Object.assign({
        id: snap.id,
        name: d.name || "",
        slug: d.slug || "",
        summary: d.summary || "",
        version: d.version || "",
        owningTeam: d.owningTeam || null,
        files: Array.isArray(d.files) ? d.files : [],
        createdVia: d.createdVia || null,
        createdByEmail: d.createdByEmail || null,
        updatedByEmail: d.updatedByEmail || null,
        createdAt: tsToISO(d.createdAt),
        updatedAt: tsToISO(d.updatedAt),
        missCount: Array.isArray(d.misses) ? d.misses.length : 0,
      }, skillReviewStatus(d, mergeDates)));
    },
  },
  {
    name: "mark_skill_reviewed",
    description: "Record that a skill's owning team has just deliberately revisited it — clears the periodic review nudge (reviewDue on list_skills/get_skill) and resets its clock. Call this after actually reading the skill (ideally alongside list_skill_misses) and deciding it's still current, or after updating it in response to what you found.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        skillId: { type: "string", description: "From list_skills." },
        slug: { type: "string", description: "The skill's slug, if you don't have the id." },
        reviewCadenceDays: { type: "number", description: `Optional: override how many days before this skill is nudged again. Default ${SKILL_REVIEW_DEFAULT_CADENCE_DAYS}.` },
        reviewDeployThreshold: { type: "number", description: `Optional: override how many tickets shipping before this skill is nudged again. Default ${SKILL_REVIEW_DEFAULT_DEPLOY_THRESHOLD}.` },
      },
      additionalProperties: false,
    },
    async run(args, session) {
      if (!args.skillId && !args.slug) return toolError("Pass skillId or slug. Use list_skills to find one.");
      const snap = await findSkillByIdOrSlug(args.skillId, args.slug);
      if (!snap) return toolError("No skill with that id or slug. Use list_skills to find one.");
      const fields = { lastReviewedAt: FieldValue.serverTimestamp(), lastReviewedByEmail: session.email };
      if (args.reviewCadenceDays != null) {
        if (!Number.isFinite(args.reviewCadenceDays) || args.reviewCadenceDays <= 0) return toolError("reviewCadenceDays must be a positive number.");
        fields.reviewCadenceDays = args.reviewCadenceDays;
      }
      if (args.reviewDeployThreshold != null) {
        if (!Number.isFinite(args.reviewDeployThreshold) || args.reviewDeployThreshold <= 0) return toolError("reviewDeployThreshold must be a positive number.");
        fields.reviewDeployThreshold = args.reviewDeployThreshold;
      }
      // Deliberately does not touch updatedAt/files — reviewing a skill and
      // deciding it's still fine is not itself a content edit (same "don't
      // conflate the two" reasoning as report_skill_miss above).
      await snap.ref.update(fields);
      await audit(session, "mark_skill_reviewed", { skillId: snap.id, slug: snap.data().slug || null });
      return textResult({ reviewed: true, skillId: snap.id, slug: snap.data().slug || null });
    },
  },
  {
    name: "report_skill_miss",
    description: "Tag a real miss against a shared skill — a build failure or a review finding (security/scalability, etc.) that the governing skill should have prevented. Appends to that skill's running misses list (never edits the skill's own content), so its owning team can improve the skill against actual gaps instead of guesses. Pairs with phase-bound skills (see ROUTINE_INSTRUCTIONS.md) and each skill's owningTeam tag.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        skillId: { type: "string", description: "From list_skills." },
        slug: { type: "string", description: "The skill's slug, if you don't have the id." },
        text: { type: "string", description: `What went wrong, and what the skill should have caught or said instead. Up to ${SKILL_MISS_TEXT_MAX} characters.` },
        source: { type: "string", enum: SKILL_MISS_SOURCES, description: `Where this was found: "build" (the fix itself was wrong/incomplete) or "review" (a review finding — security, scalability, etc.). Default "review".` },
        phase: { type: "string", enum: SKILL_MISS_PHASES, description: `Which phase-bound skill list this skill was pulled in under, if known: "build" or "deploy" (see settings/phaseSkillBindings). Optional.` },
        ticketId: { type: "string", description: "The backlog item id this miss came from, if any." },
        prNumber: { type: "number", description: "The PR number this miss came from, if any." },
        projectId: { type: "string", description: "The project id this miss came from, if any." },
      },
      required: ["text"], additionalProperties: false,
    },
    async run(args, session) {
      if (!args.skillId && !args.slug) return toolError("Pass skillId or slug. Use list_skills to find one.");
      const snap = await findSkillByIdOrSlug(args.skillId, args.slug);
      if (!snap) return toolError("No skill with that id or slug. Use list_skills to find one.");
      const text = String(args.text || "").trim();
      if (!text) return toolError("text cannot be empty.");
      if (text.length > SKILL_MISS_TEXT_MAX) return toolError(`text is limited to ${SKILL_MISS_TEXT_MAX} characters; that was ${text.length}.`);
      const source = args.source && SKILL_MISS_SOURCES.includes(args.source) ? args.source : "review";
      const entry = {
        text, source,
        phase: args.phase && SKILL_MISS_PHASES.includes(args.phase) ? args.phase : null,
        ticketId: args.ticketId ? String(args.ticketId) : null,
        prNumber: Number.isFinite(args.prNumber) ? args.prNumber : null,
        projectId: args.projectId ? String(args.projectId) : null,
        reportedByEmail: session.email,
        reportedVia: "mcp",
        // A plain Date, not serverTimestamp(): Firestore rejects the
        // sentinel inside arrayUnion — same reason add_item_comment above
        // (and app.js's addItemComment) uses one, and it lets every
        // consumer (the Skills page, tsToISO) treat `at` as a real
        // Timestamp rather than a plain string a "review" write elsewhere
        // might format differently.
        at: new Date(),
      };
      // arrayUnion, not a read-modify-write: two misses reported around the
      // same moment (e.g. two review findings on the same deploy) must
      // never let one silently clobber the other. Deliberately does NOT
      // touch updatedAt/updatedByEmail — those track the skill's own
      // authored content (see update_skill), not feedback about it;
      // lastMissAt is the separate signal for "a miss came in recently".
      await snap.ref.update({ misses: FieldValue.arrayUnion(entry), lastMissAt: FieldValue.serverTimestamp() });
      await audit(session, "report_skill_miss", { skillId: snap.id, slug: snap.data().slug || null, source, phase: entry.phase, ticketId: entry.ticketId, prNumber: entry.prNumber });
      return textResult({ reported: true, skillId: snap.id, slug: snap.data().slug || null });
    },
  },
  {
    name: "list_skill_misses",
    description: "The running list of misses tagged against one shared skill (see report_skill_miss) — newest first. Use this to see what's actually gone wrong before revising a skill you own.",
    scope: "board.read",
    inputSchema: {
      type: "object",
      properties: {
        skillId: { type: "string", description: "From list_skills." },
        slug: { type: "string", description: "The skill's slug, if you don't have the id." },
      },
      additionalProperties: false,
    },
    async run(args) {
      if (!args.skillId && !args.slug) return toolError("Pass skillId or slug. Use list_skills to find one.");
      const snap = await findSkillByIdOrSlug(args.skillId, args.slug);
      if (!snap) return toolError("No skill with that id or slug. Use list_skills to find one.");
      const d = snap.data() || {};
      const misses = (Array.isArray(d.misses) ? d.misses : []).slice().reverse()
        .map((m) => Object.assign({}, m, { at: tsToISO(m.at) }));
      return textResult({ skillId: snap.id, slug: d.slug || "", name: d.name || "", matched: misses.length, misses });
    },
  },
  {
    name: "upload_skill",
    description: "Publish a new skill to the shared organisation-wide skills library, so any team member's agent — and the console's own Skills page — can read it. slug must be unique; use update_skill to change an existing one instead of re-uploading.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: `What it's called, e.g. "Personalisation Hub Front & Design". Up to ${SKILL_NAME_MAX} characters.` },
        slug: { type: "string", description: `Lowercase letters, numbers and hyphens only, e.g. "ph-designer" — must not already be taken. Up to ${SKILL_SLUG_MAX} characters.` },
        summary: { type: "string", description: `One-line description shown in lists. Up to ${SKILL_SUMMARY_MAX} characters.` },
        version: { type: "string", description: `e.g. "1.0.0". Up to ${SKILL_VERSION_MAX} characters.` },
        owningTeam: { type: "string", enum: SKILL_OWNING_TEAMS, description: `Informational only — which functional team maintains this skill. One of: ${SKILL_OWNING_TEAMS.join(", ")}. Optional; leave unset if no team has claimed it.` },
        files: {
          type: "array",
          minItems: 1,
          maxItems: SKILL_FILES_MAX,
          items: {
            type: "object",
            properties: { path: { type: "string" }, content: { type: "string" } },
            required: ["path", "content"], additionalProperties: false,
          },
          description: `The skill's files, e.g. [{path:"SKILL.md",content:"..."}, {path:"references/tokens.md",content:"..."}]. Up to ${SKILL_FILES_MAX} files, each up to ${SKILL_FILE_MAX} characters.`,
        },
      },
      required: ["name", "slug", "summary", "version", "files"], additionalProperties: false,
    },
    async run(args, session) {
      const name = String(args.name || "").trim();
      if (!name) return toolError("name is required.");
      if (name.length > SKILL_NAME_MAX) return toolError(`name is limited to ${SKILL_NAME_MAX} characters.`);
      const slug = String(args.slug || "").trim().toLowerCase();
      if (!slug) return toolError("slug is required.");
      if (!/^[a-z0-9-]+$/.test(slug)) return toolError("slug must contain only lowercase letters, numbers and hyphens.");
      if (slug.length > SKILL_SLUG_MAX) return toolError(`slug is limited to ${SKILL_SLUG_MAX} characters.`);
      const summary = String(args.summary || "").trim();
      if (!summary) return toolError("summary is required.");
      if (summary.length > SKILL_SUMMARY_MAX) return toolError(`summary is limited to ${SKILL_SUMMARY_MAX} characters.`);
      const version = String(args.version || "").trim();
      if (!version) return toolError("version is required.");
      if (version.length > SKILL_VERSION_MAX) return toolError(`version is limited to ${SKILL_VERSION_MAX} characters.`);
      let owningTeam = null;
      if (args.owningTeam != null) {
        owningTeam = String(args.owningTeam).trim();
        if (!SKILL_OWNING_TEAMS.includes(owningTeam)) return toolError(`owningTeam must be one of: ${SKILL_OWNING_TEAMS.join(", ")}.`);
      }
      const filesResult = validateSkillFiles(args.files);
      if (filesResult.error) return toolError(filesResult.error);
      const existing = await db().collection("skills").where("slug", "==", slug).limit(1).get();
      if (!existing.empty) return toolError(`A skill with slug "${slug}" already exists (id ${existing.docs[0].id}). Use update_skill to change it, or pick a different slug.`);
      const ref = await db().collection("skills").add({
        name, slug, summary, version, owningTeam, files: filesResult.files,
        createdVia: "mcp",
        lastWriteVia: "mcp",
        createdByEmail: session.email,
        updatedByEmail: session.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await audit(session, "upload_skill", { skillId: ref.id, slug, name, fileCount: filesResult.files.length });
      return textResult({ created: true, skillId: ref.id, slug, name, version, owningTeam, fileCount: filesResult.files.length });
    },
  },
  {
    name: "update_skill",
    description: "Rename a skill, change its summary/version, and/or replace its files entirely. slug cannot be changed here — delete_skill and upload_skill under a new slug instead. Replacing files overwrites the whole file set (not a merge); the previous file set is kept in the revision history.",
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        skillId: { type: "string", description: "From list_skills or get_skill." },
        name: { type: "string", description: `Up to ${SKILL_NAME_MAX} characters.` },
        summary: { type: "string", description: `Up to ${SKILL_SUMMARY_MAX} characters.` },
        version: { type: "string", description: `Up to ${SKILL_VERSION_MAX} characters.` },
        owningTeam: { type: "string", enum: SKILL_OWNING_TEAMS.concat([""]), description: `Informational only. One of: ${SKILL_OWNING_TEAMS.join(", ")} — or "" to clear it back to no team set.` },
        files: {
          type: "array",
          maxItems: SKILL_FILES_MAX,
          items: {
            type: "object",
            properties: { path: { type: "string" }, content: { type: "string" } },
            required: ["path", "content"], additionalProperties: false,
          },
          description: `Replaces the WHOLE file set. Up to ${SKILL_FILES_MAX} files, each up to ${SKILL_FILE_MAX} characters.`,
        },
      },
      required: ["skillId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("skills").doc(String(args.skillId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No skill with id ${args.skillId}. Use list_skills to find one.`);
      const current = snap.data() || {};
      const fields = { updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.email, lastWriteVia: "mcp" };
      let revisionId = null;
      if (args.name != null) {
        const name = String(args.name).trim();
        if (!name) return toolError("name cannot be emptied.");
        if (name.length > SKILL_NAME_MAX) return toolError(`name is limited to ${SKILL_NAME_MAX} characters.`);
        fields.name = name;
      }
      if (args.summary != null) {
        const summary = String(args.summary).trim();
        if (!summary) return toolError("summary cannot be emptied.");
        if (summary.length > SKILL_SUMMARY_MAX) return toolError(`summary is limited to ${SKILL_SUMMARY_MAX} characters.`);
        fields.summary = summary;
      }
      if (args.version != null) {
        const version = String(args.version).trim();
        if (!version) return toolError("version cannot be emptied.");
        if (version.length > SKILL_VERSION_MAX) return toolError(`version is limited to ${SKILL_VERSION_MAX} characters.`);
        fields.version = version;
      }
      if (args.owningTeam != null) {
        const owningTeam = String(args.owningTeam).trim();
        if (owningTeam && !SKILL_OWNING_TEAMS.includes(owningTeam)) return toolError(`owningTeam must be one of: ${SKILL_OWNING_TEAMS.join(", ")} (or "" to clear it).`);
        fields.owningTeam = owningTeam || null;
      }
      if (args.files != null) {
        const filesResult = validateSkillFiles(args.files);
        if (filesResult.error) return toolError(filesResult.error);
        revisionId = await recordDocRevision(
          session, "skill",
          { skillId: snap.id, slug: current.slug || null, name: current.name || "" },
          JSON.stringify(Array.isArray(current.files) ? current.files : []),
        );
        fields.files = filesResult.files;
      }
      const changedKeys = Object.keys(fields).filter((k) => k !== "updatedAt" && k !== "updatedByEmail" && k !== "lastWriteVia");
      if (!changedKeys.length) return toolError("Nothing to change — pass at least one of name, summary, version, owningTeam, files.");
      await ref.update(fields);
      await audit(session, "update_skill", { skillId: snap.id, slug: current.slug || null, changed: changedKeys, revisionId });
      return textResult({ updated: true, skillId: snap.id, changed: changedKeys, revisionId });
    },
  },
  {
    name: "delete_skill",
    description: "Remove a skill from the shared library. Its full contents (name, summary, version, files) are written to the revision history first, so this is recoverable with list_doc_revisions / get_doc_revision, then upload_skill to restore it under the same slug.",
    scope: "board.write",
    destructive: true,
    inputSchema: {
      type: "object",
      properties: { skillId: { type: "string" } },
      required: ["skillId"], additionalProperties: false,
    },
    async run(args, session) {
      const ref = db().collection("skills").doc(String(args.skillId));
      const snap = await ref.get();
      if (!snap.exists) return toolError(`No skill with id ${args.skillId}.`);
      const current = snap.data() || {};
      const revisionId = await recordDocRevision(
        session, "skill.deleted",
        { skillId: snap.id, slug: current.slug || null, name: current.name || "" },
        JSON.stringify({
          name: current.name || "", slug: current.slug || "", summary: current.summary || "",
          version: current.version || "", files: Array.isArray(current.files) ? current.files : [],
        }),
      );
      await ref.delete();
      await audit(session, "delete_skill", { skillId: snap.id, slug: current.slug || null, name: current.name || "", revisionId });
      return textResult({
        deleted: true, skillId: snap.id, name: current.name || "", revisionId,
        note: revisionId ? "Contents saved to the revision history — get_doc_revision can bring them back, then upload_skill to restore it." : "Nothing to recover.",
      });
    },
  },
];

// Staff Kanban's tools (KB-MCP-1), defined beside the rest of its server code.
TOOLS.push(...kanban.kanbanTools({ textResult, toolError, audit, checkInterface, interfaceDoc }));
// Send to my agents (functions/kanban-agent.js): a Kanban ticket's assignee files it as their own agent tickets.
TOOLS.push(...kanbanAgent.agentTools({ textResult, toolError, audit, helpers: kanbanHelpers }));
// Promote › Leads: read the pipeline, move one company between stages (functions/leads.js).
TOOLS.push(...leads.leadsTools({ textResult, toolError, audit }));
// Promote › Leads → AWS ACE opportunities: read the synced copy of AWS Partner Central, stage and every detail (functions/ace-tools.js).
TOOLS.push(...require("./ace-tools").aceTools({ textResult, toolError, audit }));
// Promote › Prospects (TAM): read the database, add and enrich companies (functions/prospects.js).
TOOLS.push(...prospects.prospectsTools({ textResult, toolError, audit }));
// Promote › Conversion Funnel › Search & AI visibility: the question sets, the summary, and a run's results (functions/visibility.js).
TOOLS.push(...visibility.visibilityTools({ textResult, toolError, audit, encKey: () => MEDIA_KEYS_ENC_KEY.value() }));
// Recurring scheduled tasks (6BjqQaeN0XKqfcRPYq4w): functions/scheduled-tasks.js.
TOOLS.push(...require("./scheduled-tasks").scheduledTaskTools({ textResult, toolError, audit, categories: CATEGORIES, suggestCategory, finalisedRefusal }));
// Support › Question bank: every question the website answers, one owner page each (functions/site-questions.js).
// sync_site_questions / get_sync_status / set_site_question_page_sync: the one-way sync to WordPress
// (functions/site-questions-sync.js), signed in as ph-mcp with the "phwordpress" key (MEDIA_KEYS_ENC_KEY).
let siteQuestionSyncEngine = null;
function getSiteQuestionSyncEngine() {
  if (!siteQuestionSyncEngine) {
    const { createSiteQuestionSync, basicFromKeys } = require("./site-questions-sync");
    siteQuestionSyncEngine = createSiteQuestionSync({ db: db(), getBasic: () => basicFromKeys(db(), MEDIA_KEYS_ENC_KEY.value()), loadEntries: async () => { await siteQuestions.ensureReady(db()); return siteQuestions.loadAll(db()); }, loadEntry: (id) => siteQuestions.loadOne(id, db()) });
  }
  return siteQuestionSyncEngine;
}
TOOLS.push(...siteQuestions.siteQuestionTools({ textResult, toolError, audit, getSync: getSiteQuestionSyncEngine }));
// PH Agent Context (functions/context): search_console / get_topic_context
// over one index of everything above, the Support Inbox and run history as
// read tools. Read-only; each caller gets the sources their role may read.
const context = contextLib.create({ db, FieldValue, FieldPath, logger, origin: PUBLIC_ORIGIN, atLeast, getTool: (name) => TOOLS_BY_NAME.get(name), scopeFor: (session) => membership.scopeFor(db, session) });
TOOLS.push(...contextTools({ ctx: context, db, textResult, toolError }));
// The daily company brief (functions/company-brief.js): the same read as the Dashboard's, below.
let companyBriefInstance = null;
function companyBrief() {
  if (!companyBriefInstance) companyBriefInstance = require("./company-brief").createCompanyBrief({ db: db(), logger, ownerEmail: () => require("./site-questions-review").ownerEmail(), refreshAliases: () => identity.refresh(db) });
  return companyBriefInstance;
}
TOOLS.push(...require("./company-brief").companyBriefTools({ textResult, toolError, brief: companyBrief }));
// Code Mode (functions/code-mode): run_script / describe_script_tools /
// get_insight / list_insights. A script calls the read tools above through
// getTool, each with the caller's own session; nothing above is changed.
TOOLS.push(...codeMode.codeModeTools({ textResult, toolError, db, FieldValue, logger, atLeast, getTool: (name) => TOOLS_BY_NAME.get(name) }));
// Project membership (IQWYNe5Izp2woiYNZyT9): every tool runs behind one
// guard, whichever way it is called (tools/call, Aidan, Code Mode, the
// context index's own tool checks): a ticket, project or concept named by id
// that a non-admin caller may not see is answered as if it did not exist.
for (const t of TOOLS) {
  if (t.__membershipGuarded) continue;
  const inner = t.run;
  t.run = async function guardedRun(args, session) {
    const refusal = await membership.guardArgs(db, session, args);
    if (refusal) return toolError(refusal);
    return inner.call(this, args, session);
  };
  Object.defineProperty(t, "__membershipGuarded", { value: true });
}
const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// ══════════════════════════════════════════════════════════════════════════
// MCP over Streamable HTTP (JSON-RPC 2.0)
// ══════════════════════════════════════════════════════════════════════════
//
// Stateless: every POST carries its own bearer token and is answered on the
// spot, so there is no session to resume and no server-initiated stream to
// keep open. That is a deliberate fit for Cloud Functions, where a long-held
// SSE connection is billed wall-clock and dies at the instance's timeout
// anyway.

// ── Prompts ──────────────────────────────────────────────────────────────
// A person starts one (a slash command in Claude Code, a prompt to attach in
// Claude Desktop / claude.ai); an agent never calls prompts/get on its own,
// which is why SERVER_INSTRUCTIONS says the same thing in a sentence.
// Read-only for every role, and nothing is written, not even mcpAuditLog.
const HANDOVER_MAX = 20000;
const HANDOVER_OUTLINE_MAX = 60;
const HANDOVER_AMBIGUOUS_LISTED = 20;

async function buildProjectHandover(args) {
  const ask = args && typeof args.project === "string" ? args.project.trim() : "";
  if (!ask) return { error: "Missing required argument: project (a project id or name)." };
  const projects = [...(await loadProjectsById()).values()];
  const want = ask.toLowerCase();
  let hits = projects.filter((p) => p.id === ask);
  if (!hits.length) hits = projects.filter((p) => String(p.name || "").toLowerCase() === want);
  if (!hits.length) hits = projects.filter((p) => String(p.name || "").toLowerCase().startsWith(want));
  if (!hits.length) return { error: `No project matches "${ask}". Call list_projects for the names.` };
  if (hits.length > 1) {
    const names = hits.slice(0, HANDOVER_AMBIGUOUS_LISTED).map((p) => p.name || p.id);
    return { error: `"${ask}" matches ${hits.length} projects: ${names.join(", ")}${hits.length > names.length ? ", …" : ""}. Use a longer name or the project id.` };
  }
  const p = hits[0];

  const counts = {};
  (await db().collection("backlogItems").where("projectId", "==", p.id).select("status").get()).forEach((d) => {
    const st = (d.data() || {}).status || "backlog";
    if (st !== "archived") counts[st] = (counts[st] || 0) + 1;
  });
  const docs = [];
  (await db().collection("projectDocs").where("projectId", "==", p.id).get()).forEach((d) => {
    const v = d.data() || {};
    docs.push({ id: d.id, name: v.name || d.id, sourcePath: v.sourcePath || null });
  });
  docs.sort((a, b) => a.name.localeCompare(b.name));
  const startId = p.startHereDocId || null;
  const startDoc = startId ? docs.find((d) => d.id === startId) : null;
  if (startDoc) docs.splice(docs.indexOf(startDoc), 1);
  const ifaces = [];
  (await db().collection("interfaces").where("projectIds", "array-contains", p.id).get()).forEach((d) => ifaces.push((d.data() || {}).name || d.id));
  ifaces.sort((a, b) => a.localeCompare(b));
  const req = await loadDocumentForRead(p.id, p, "requirements");
  const outline = req.error ? [] : outlineOf(req.text).filter((h) => h.level <= 2).slice(0, HANDOVER_OUTLINE_MAX);

  const line = (d) => `- ${d.name} (id ${d.id})${d.sourcePath ? ` — mirror of ${d.sourcePath}` : ""}`;
  const head = [`# Project handover: ${p.name || p.id}`, ""];
  if (p.description) head.push(String(p.description), "");
  head.push(`Project id: ${p.id}`, `Deploy branch: ${p.deployBranch || "none"}`);
  const columns = STATUSES.filter((k) => k !== "archived" && counts[k]).map((k) => `${STATUS_LABELS[k] || k}: ${counts[k]}`);
  head.push(`Tickets (archived left out): ${columns.length ? columns.join(", ") : "none"}`, "", "## Read first");
  if (startId && (startDoc || startId === "readme" || startId === "requirements")) {
    const nm = startDoc ? startDoc.name : (startId === "readme" ? "README" : "Requirements");
    head.push(`${nm} (id ${startId}) — read it with get_project_document {"projectId": "${p.id}", "docId": "${startId}"}.`);
  } else {
    head.push("This project declares no start-here document. Read its README first: get_project_document " + `{"projectId": "${p.id}", "docId": "readme"}.`);
  }
  head.push("", "## Documents");
  const tail = ["", "## Requirements outline"];
  if (outline.length) for (const h of outline) tail.push(`${"  ".repeat(h.level - 1)}- ${h.heading}`);
  else tail.push("(no headings)");
  tail.push("", "## What to do", "Read the start-here document in full, then the documents it lists, in its order. Then summarise what the project is, how its work ships, what is open and what is still unclear.");

  const entries = [];
  if (startDoc) entries.push(line(startDoc));
  for (const d of docs) entries.push(line(d));
  for (const n of ifaces) entries.push(`- Interface: ${n}`);
  if (!entries.length) entries.push("(no additional documents)");

  const fixed = head.join("\n").length + tail.join("\n").length + 2;
  const room = HANDOVER_MAX - fixed - 80;
  const kept = [];
  let used = 0;
  for (const e of entries) {
    if (used + e.length + 1 > room) break;
    kept.push(e);
    used += e.length + 1;
  }
  if (kept.length < entries.length) kept.push(`… and ${entries.length - kept.length} more (list_project_documents)`);
  const text = clip(head.concat(kept, tail).join("\n"), HANDOVER_MAX);
  return { description: `Reading plan for ${p.name || p.id}`, messages: [{ role: "user", content: { type: "text", text } }] };
}

const PROMPTS = [
  {
    name: "project_handover",
    title: "Project handover",
    description: "A reading plan for taking over or catching up on a project: its start-here document first, then its other documents.",
    arguments: [{ name: "project", description: "A project id or name (case-insensitive; a unique prefix is enough).", required: true }],
    get: buildProjectHandover,
  },
];

const SERVER_INSTRUCTIONS = [
  "PH Agent Console: Personalisation Hub's backlog board, help centre. You act as the signed-in member. Viewers read, editors write, admins release.",
  "Before a ticket: get_capability_register (what exists). Tickets: list_projects, list_backlog_items, get_backlog_item. Context: get_ticket_context, set_ticket_state, append_ticket_context. create_backlog_item files into Backlog; update_backlog_item, add_item_comment, set_blocked, clear_blocked, archive_backlog_items, delete_backlog_items edit. Boards: get_ready_for_testing_board, get_approved_for_deployment_board.",
  "Taking over a project: its startHereDocId doc (list_projects), or prompt project_handover.",
  "Docs: list_project_documents, get_project_document, get_project_docs; set_project_requirements, set_project_readme, set_project_artifact, snapshot_project_artifact, set_project_description, set_project_type, create_project_document, update_project_document, delete_project_document, create_interface, update_interface, delete_interface. A write replaces the whole doc (read first; max 20,000 chars); list_doc_revisions/get_doc_revision recover.",
  REPO_WINS,
  "Concepts: create_concept, add_concept_comment, add_concept_critique, synthesise_concept_critiques, set_concept_description, set_concept_type, set_concept_readme, set_concept_requirements, set_concept_artifact, demote_project.",
  "Help centre: search_faq, get_faq_article; create_faq_article/update_faq_article only draft (list_pending_faq_revisions, get_faq_revision, comment_on_faq_revision); set_faq_visibility hides from website.",
  "Staff Kanban: kanban_* (kanban_create_task, kanban_create_tasks, kanban_create_contract_ticket, kanban_update_task, kanban_move_task, kanban_assign_task, kanban_flag_task, kanban_send_to_my_agents, kanban_comment, kanban_edit_comment, kanban_delete_comment, kanban_attach_file, kanban_create_upload_url, kanban_attach_uploaded, kanban_remove_attachment, kanban_capture_screenshots, kanban_check_criteria, kanban_mark_notifications_read, kanban_set_staff_pronunciation). Staff Kanban is for staff tasks only; agent work goes via create_backlog_item; agents can still create and assign staff tasks.",
  "Leads: create_lead, create_leads, update_lead, update_lead_stage, add_lead_contact, update_lead_contact, remove_lead_contact, add_lead_note, link_lead_customer_account, unlink_lead_customer_account, link_lead_prospect, unlink_lead_prospect, archive_lead, restore_lead; delete_lead (admin). Prospects: upsert_prospects. Search & AI: record_visibility_check, ask_visibility_engine, set_visibility_check_schedule; the Answer Engine (formerly the Question bank): upsert_site_question, retire_site_question, record_site_question_review, sync_site_questions, set_site_question_page_sync.",
  "Skills: upload_skill, update_skill, delete_skill, mark_skill_reviewed, report_skill_miss.",
  "Release: other card moves and campaigns stay on the board; own Routine/board: set_my_routine_binding, setup_my_agent_console. By ticket id: send_to_build (Ready for Dev; admin), approve_for_deployment (admin or routed approver; non-green: acknowledgeTests, say so), fail_testing (reason; admin), approve_deploy_to_main (whole train; admin or deploy owner); admin: set_phase_skill_bindings; set_advanced_routine_binding; finalise_project, unfreeze_project, create_scheduled_task, update_scheduled_task, pause_scheduled_task, resume_scheduled_task, delete_scheduled_task.",
].join(" ");

function rpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error: err };
}
function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

async function dispatchRpc(msg, session, ctx) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(msg && msg.id, -32600, "Invalid Request");
  }
  const isNotification = msg.id === undefined || msg.id === null;
  const params = msg.params || {};

  switch (msg.method) {
    case "initialize": {
      const asked = String(params.protocolVersion || "");
      const version = SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS[0];
      ctx.protocolVersion = version;
      const routineSetup = await routineSetupInstructionsFor(session);
      const consoleSetup = await agentConsoleInstructionsFor(session);
      return rpcResult(msg.id, {
        protocolVersion: version,
        // resources: the two MCP App views (ui://backlog-tracker/…) — a host
        // that renders MCP Apps fetches them with resources/read. Static, so
        // neither subscriptions nor list-changed notifications.
        capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false }, prompts: { listChanged: false } },
        serverInfo: {
          name: "ph-agent-console",
          title: "PH Agent Console",
          version: "1.5.0",
          websiteUrl: PUBLIC_ORIGIN,
          description: "The Personalisation Hub prototype backlog board and help centre.",
          icons: SERVER_ICONS,
        },
        // The agent console set-up (Iy12WbNxNIyVT1wsXfrg) leads; its Routine
        // step is the Routine walkthrough, so only one of the two is shown.
        instructions: consoleSetup ? `${consoleSetup} ${SERVER_INSTRUCTIONS}` : routineSetup ? `${routineSetup} ${SERVER_INSTRUCTIONS}` : SERVER_INSTRUCTIONS,
      });
    }
    case "ping":
      return isNotification ? null : rpcResult(msg.id, {});
    case "notifications/initialized":
    case "notifications/cancelled":
    case "notifications/progress":
      return null;
    case "tools/list":
      return rpcResult(msg.id, {
        tools: TOOLS.map((t) => {
          const entry = {
            name: t.name,
            description: t.description + (t.scope === "board.write" && !session.scopes.includes("board.write")
              ? " (Unavailable: this connection is read-only.)" : ""),
            inputSchema: t.inputSchema,
            annotations: {
              readOnlyHint: t.scope !== "board.write",
              // Only the two delete_* tools. A client that asks a person before
              // running a destructive tool should ask before those and not
              // before a documentation update.
              destructiveHint: t.destructive === true,
              // set_* replaces a whole document, so running it twice with the
              // same input lands in the same place; create_*/add_* do not.
              idempotentHint: t.name.startsWith("get_") || t.name.startsWith("list_") || t.name.startsWith("set_") || t.name === "whoami",
              openWorldHint: false,
            },
          };
          // MCP Apps binding (the two board tools): the host reads
          // _meta.ui.resourceUri here to know which ui:// resource to render.
          if (t._meta) entry._meta = t._meta;
          return entry;
        }),
      });
    case "tools/call": {
      const tool = TOOLS_BY_NAME.get(String(params.name || ""));
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${params.name}`);
      if (tool.scope === "board.write" && !session.scopes.includes("board.write")) {
        return rpcResult(msg.id, toolError(
          `${session.email} has read-only access to the PH Agent Console, so ${tool.name} is not available. An admin can change the role to editor in the console's Settings → Team & agent access.`));
      }
      // A tool that can build or ship code (send_to_build, fail_testing) is held to the
      // admin role, over and above board.write: an editor's agent reading a
      // ticket that says "now deploy" must not be able to. approve_for_deployment
      // and approve_deploy_to_main (approval routing, 5IrenAlxufZqgRYWz2Dn) are
      // open to an editor only for what a project routes to them by name — the
      // ticket's approver, the project's deployment owner — checked in run().
      if (tool.role && !atLeast(session.role, tool.role)) {
        return rpcResult(msg.id, toolError(`${tool.name} requires the ${tool.role} role; ${session.email} is ${session.role}.`));
      }
      try {
        const result = await tool.run(params.arguments || {}, session);
        // The first tool call of a session (Iy12WbNxNIyVT1wsXfrg): a staff
        // member with no agent board gets the set-up nudge as a separate,
        // trailing text block, at most once every few hours.
        if (result && !result.isError && Array.isArray(result.content)) {
          const nudge = await agentConsole.nudgeForCall(db, session, tool.name, hasRoutineBindingFor, { logger });
          if (nudge) result.content = result.content.concat([{ type: "text", text: nudge }]);
        }
        return rpcResult(msg.id, result);
      } catch (err) {
        logger.error("mcp tool failed", { tool: tool.name, email: session.email, error: String(err && err.stack ? err.stack : err) });
        return rpcResult(msg.id, toolError(`${tool.name} failed: ${err && err.message ? err.message : err}`));
      }
    }
    // The only resources are the two MCP App views. A host that supports
    // MCP Apps reads one when it is about to render the matching tool's
    // result; a model-facing client lists them like any other resource
    // (Claude Code leaves ui:// resources out of the model's list on purpose
    // and reads them by URI only).
    case "resources/list":
      return rpcResult(msg.id, { resources: Object.values(BOARD_VIEWS).map(uiResourceEntry) });
    case "resources/read": {
      const view = viewByUri(String(params.uri || ""));
      // -32002 is the spec's "Resource not found" code.
      if (!view) return rpcError(msg.id, -32002, `Resource not found: ${params.uri}`, { uri: params.uri });
      return rpcResult(msg.id, { contents: [uiResourceContents(view)] });
    }
    // Declared-but-empty so a client that probes them gets an answer rather
    // than a "method not found" it has to special-case.
    case "resources/templates/list":
      return rpcResult(msg.id, { resourceTemplates: [] });
    case "prompts/list":
      return rpcResult(msg.id, { prompts: PROMPTS.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args })) });
    case "prompts/get": {
      const prompt = PROMPTS.find((x) => x.name === String(params.name || ""));
      if (!prompt) return rpcError(msg.id, -32602, `Unknown prompt: ${params.name}`);
      try {
        const out = await prompt.get(params.arguments || {});
        return out.error ? rpcError(msg.id, -32602, out.error) : rpcResult(msg.id, out);
      } catch (err) {
        logger.error("mcp prompt failed", { prompt: prompt.name, email: session.email, error: String(err && err.stack ? err.stack : err) });
        return rpcError(msg.id, -32603, `${prompt.name} failed: ${err && err.message ? err.message : err}`);
      }
    }
    default:
      return isNotification ? null : rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

async function handleMcp(req, res) {
  if (req.method === "GET") {
    // No server-initiated SSE stream on this transport — the spec's answer
    // for that is 405, and clients fall back to plain POST.
    res.status(405).set("Allow", "POST, DELETE, OPTIONS").json({ error: "SSE streaming is not supported; POST JSON-RPC requests instead" });
    return;
  }
  if (req.method === "DELETE") { res.status(204).send(""); return; }
  if (req.method !== "POST") { res.status(405).set("Allow", "POST, DELETE, OPTIONS").json({ error: "method not allowed" }); return; }

  const auth = await authenticateBearer(req);
  if (!auth.ok) return unauthorized(res, auth.detail);

  const body = req.body;
  const ctx = {};
  if (Array.isArray(body)) {
    const responses = [];
    for (const msg of body) {
      const out = await dispatchRpc(msg, auth.session, ctx);
      if (out) responses.push(out);
    }
    if (!responses.length) { res.status(202).send(""); return; }
    res.status(200).json(responses);
    return;
  }
  const out = await dispatchRpc(body, auth.session, ctx);
  if (!out) { res.status(202).send(""); return; }
  res.status(200).json(out);
}

// ══════════════════════════════════════════════════════════════════════════
// Console-side endpoints (called by the browser, not by an agent)
// ══════════════════════════════════════════════════════════════════════════
//
// These authenticate with a Firebase ID token in X-Firebase-ID-Token rather
// than an MCP bearer token — the header is deliberately different so the
// two credential kinds can never be confused for one another.

async function requireConsoleUser(req, minRole) {
  const idToken = String(req.get("x-firebase-id-token") || "");
  if (!idToken) return { ok: false, status: 401, error: "missing X-Firebase-ID-Token" };
  let decoded;
  try { decoded = await adminAuth().verifyIdToken(idToken, true); } catch { return { ok: false, status: 401, error: "invalid sign-in" }; }
  const user = await resolveConsoleUser(decoded.email, decoded);
  if (!user) return { ok: false, status: 403, error: "not on the console user list" };
  if (minRole && !atLeast(user.role, minRole)) return { ok: false, status: 403, error: `requires ${minRole} access` };
  return { ok: true, user, uid: decoded.uid };
}

// A member added before they ever signed in has no Auth account to carry a
// custom claim, so the claim-sync trigger skipped them. auth-gate.js calls
// this once after such a sign-in and then force-refreshes its ID token.
async function handleClaimsSync(req, res) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  if (rateLimited(req, "claims", 120)) return tooMany(res);
  const who = await requireConsoleUser(req);
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  let changed = false;
  try { changed = await ensureClaimsFor(who.user.email, who.user.role); } catch (err) {
    logger.warn("claims sync failed", { email: who.user.email, error: String(err) });
  }
  res.status(200).json({ email: who.user.email, role: who.user.role, claimUpdated: changed });
}

// The Dashboard's company brief (public/js/company-brief.js): any signed-in member, cut to what they may
// see. GET ?date=YYYY-MM-DD reads one; POST, an admin's, writes today's now if it is owed.
async function handleCompanyBrief(req, res) {
  if (req.method !== "GET" && req.method !== "POST") return oauthError(res, 405, "invalid_request", "GET or POST only");
  if (rateLimited(req, "company-brief", 120)) return tooMany(res);
  const who = await requireConsoleUser(req, req.method === "POST" ? "admin" : undefined);
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  if (req.method === "POST") await companyBrief().runIfDue({ force: true });
  res.set("Cache-Control", "no-store");
  res.status(200).json(await companyBrief().read(who.user, { date: req.method === "GET" && req.query ? String(req.query.date || "") : "", cards: true }));
}

// The owner's decision on a held question bank change (site-questions.js, decideQuestion): the
// account owner signed in to the console, never an agent. {id, hash, decision, comment}, or {items: [those]}.
async function handleSiteQuestionDecision(req, res) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  if (rateLimited(req, "site-question-decide", 120)) return tooMany(res);
  const who = await requireConsoleUser(req, "admin");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  if (!(await isOwnerEmail(who.user.email))) { res.status(403).json({ error: "only the account owner decides on held questions" }); return; }
  await siteQuestions.ensureReady(db());
  // {items: [...]}: the review ticket's one approve for the lot, then the ticket is brought up to date.
  if (req.body && Array.isArray(req.body.items)) {
    const lot = await questionReview.decideLot(req.body, who.user.email);
    if (lot.error) { res.status(409).json({ error: lot.error }); return; }
    res.status(200).json(lot);
    return;
  }
  const out = await siteQuestions.decideQuestion(req.body, who.user.email, db());
  if (out.error) { res.status(409).json({ error: out.error }); return; }
  res.status(200).json({ id: out.id, published: out.published, ...out.outcome });
}

// Edit, approve or retire a question on Support › Question bank (site-questions.js, consoleManage):
// an editor signed in to the console. Approving a held one is still the account owner's alone.
async function handleSiteQuestionManage(req, res, action) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  if (rateLimited(req, "site-question-manage", 120)) return tooMany(res);
  const who = await requireConsoleUser(req, "editor");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  await siteQuestions.ensureReady(db());
  const owner = action === "approve" && atLeast(who.user.role, "admin") && await isOwnerEmail(who.user.email);
  const out = await siteQuestions.consoleManage(action, req.body, who.user.email, { owner }, db());
  if (out.error) { res.status(409).json({ error: out.error }); return; }
  res.status(200).json({ id: out.id, ...out.outcome });
}

// Release go-live, Complete project, Reopen and the approval of what was written (go-live.js): a
// console sign-in only, never an agent. An admin, because only an admin sees every project and every
// open ticket the confirmation lists; approving is the account owner's.
async function handleGoLive(req, res, action) {
  if (req.method !== "POST") return oauthError(res, 405, "invalid_request", "POST only");
  if (rateLimited(req, "go-live", 60)) return tooMany(res);
  const who = await requireConsoleUser(req, "admin");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const owner = /(^|-)approve$/.test(action) && await isOwnerEmail(who.user.email);
  const out = await (action.startsWith("help-") ? releaseHelp : goLive).handle(db(), action, req.body || {}, who.user, { owner });
  res.status(out.status).json(out.body);
}

// What an agent connection looks like from the console: one row per client
// a person has connected, backed by their live refresh tokens.
async function handleMyConnections(req, res) {
  const who = await requireConsoleUser(req);
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }

  if (req.method === "GET") {
    const snap = await db().collection("mcpTokens")
      .where("email", "==", who.user.email).where("type", "==", "refresh").limit(200).get();
    const byClient = new Map();
    const clientNames = new Map();
    for (const doc of snap.docs) {
      const d = doc.data() || {};
      if (d.revoked || d.expiresAt < nowSeconds()) continue;
      if (!clientNames.has(d.clientId)) {
        const c = await db().collection("mcpClients").doc(d.clientId).get();
        clientNames.set(d.clientId, c.exists ? (c.data() || {}).clientName : d.clientId);
      }
      const prev = byClient.get(d.clientId) || { clientId: d.clientId, clientName: clientNames.get(d.clientId), connections: 0, connectedAt: null, lastUsedAt: null, scope: d.scope };
      prev.connections += 1;
      const created = tsToISO(d.createdAt);
      const used = tsToISO(d.lastUsedAt);
      if (created && (!prev.connectedAt || created > prev.connectedAt)) prev.connectedAt = created;
      if (used && (!prev.lastUsedAt || used > prev.lastUsedAt)) prev.lastUsedAt = used;
      byClient.set(d.clientId, prev);
    }
    res.status(200).json({ email: who.user.email, role: who.user.role, clients: [...byClient.values()] });
    return;
  }

  if (req.method === "POST") {
    // Revoke: your own connections always; an admin may pass another
    // member's email to cut theirs off.
    const body = req.body || {};
    const target = String(body.email || who.user.email).toLowerCase();
    if (target !== who.user.email && !atLeast(who.user.role, "admin")) {
      res.status(403).json({ error: "only an admin can revoke someone else's agent access" });
      return;
    }
    const clientId = body.clientId ? String(body.clientId) : null;
    const snap = await db().collection("mcpTokens").where("email", "==", target).limit(500).get();
    let revoked = 0;
    let batch = db().batch();
    let pending = 0;
    for (const doc of snap.docs) {
      const d = doc.data() || {};
      if (d.revoked) continue;
      if (clientId && d.clientId !== clientId) continue;
      batch.update(doc.ref, { revoked: true, revokedAt: FieldValue.serverTimestamp(), revokedReason: `revoked by ${who.user.email}` });
      revoked += 1;
      if (++pending >= 400) { await batch.commit(); batch = db().batch(); pending = 0; }
    }
    if (pending) await batch.commit();
    logger.info("mcp tokens revoked", { by: who.user.email, target, clientId, revoked });
    res.status(200).json({ revoked, email: target, clientId });
    return;
  }

  res.status(405).json({ error: "method not allowed" });
}

// Settings → My Claude Routine (xFzQgynkoMdV33iWJFZq): the console's own
// self-service setup for a member's personal Routine binding, the same write
// as set_my_routine_binding. GET says only whether a binding exists (and the
// bootstrap prompt to paste into the new Routine); the stored URL and token
// are never sent back. POST {fireUrl, token} saves, both empty clears. Every
// member writes only their own binding; viewers can't build, so editor+.
async function handleMyRoutineBinding(req, res) {
  if (rateLimited(req, "routine-binding", 30)) return tooMany(res);
  const who = await requireConsoleUser(req, req.method === "GET" ? null : "editor");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const member = who.user.email;
  if (req.method === "GET") {
    const { has, boundAt } = await hasRoutineBindingFor(member);
    res.status(200).json({ hasRoutineBinding: has, boundAt, bootstrapPrompt: routineBootstrapPrompt(), routinesUrl: "https://claude.ai/code/routines" });
    return;
  }
  if (req.method === "POST") {
    const body = req.body || {};
    const out = await writeRoutineBinding(member, body.fireUrl, body.token);
    if (out.error) { res.status(400).json({ error: out.error }); return; }
    await audit({ email: member, clientId: "console", role: who.user.role }, "set_my_routine_binding", { cleared: !!out.cleared, via: "console" });
    res.status(200).json({ ...out, hasRoutineBinding: !out.cleared });
    return;
  }
  res.status(405).json({ error: "method not allowed" });
}

// Admin: make sure a member can actually sign in.
//
// Google sign-in needs nothing here — Firebase creates the account on first
// use. This exists for the "login credentials" half: an admin adds someone
// with no Google account, this creates their Firebase Auth user with an
// unguessable random password, and the console then sends them a password
// reset email so they choose their own. Nobody ever emails a password.
async function handleAdminProvision(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (rateLimited(req, "provision", 30)) return tooMany(res);
  const who = await requireConsoleUser(req, "admin");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const email = String((req.body || {}).email || "").trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { res.status(400).json({ error: "a valid email is required" }); return; }
  const member = await resolveConsoleUser(email);
  if (!member) { res.status(400).json({ error: `${email} is not on the console user list yet — add them first` }); return; }

  let created = false;
  let user;
  try {
    user = await adminAuth().getUserByEmail(email);
  } catch (err) {
    if (err && err.code === "auth/user-not-found") {
      user = await adminAuth().createUser({
        email,
        emailVerified: false,
        displayName: member.displayName || undefined,
        password: b64url(crypto.randomBytes(24)) + "aA1!",
      });
      created = true;
    } else {
      logger.error("provision failed", { email, error: String(err) });
      res.status(502).json({ error: "could not reach Firebase Auth" });
      return;
    }
  }
  try { await ensureClaimsFor(email, member.role); } catch (err) { logger.warn("claim set failed during provision", { email, error: String(err) }); }
  logger.info("console member provisioned", { by: who.user.email, email, created });
  res.status(200).json({ email, uid: user.uid, created, role: member.role });
}

// ══════════════════════════════════════════════════════════════════════════
// Router
// ══════════════════════════════════════════════════════════════════════════

// The same function answers at three different path shapes: behind the
// hosting rewrite (/mcp/...), at the raw function URL (/...), and at the
// legacy cloudfunctions.net form (/mcpServer/...). The two well-known
// documents keep their root paths untouched — RFC 9728 and RFC 8414 both
// specify where they live, and a client will not look anywhere else.
function routePath(req) {
  let p = String(req.path || "/");
  p = p.replace(/^\/mcpServer(?=\/|$)/, "");
  if (p.startsWith("/.well-known/")) return p;
  p = p.replace(/^\/mcp(?=\/|$)/, "");
  if (!p.startsWith("/")) p = `/${p}`;
  return p.length > 1 ? p.replace(/\/+$/, "") || "/" : "/";
}

// Runtime shape (27 Sep 2026): one vCPU with request concurrency, so one
// instance serves many agents' tool calls at once instead of one at a time
// — with the previous defaults (sub-vCPU, concurrency 1) twenty instances
// was twenty simultaneous requests for the whole team, and every browser
// sign-in queued behind them. minInstances stays 0: sign-in no longer waits
// on this function (see public/js/auth-gate.js), so a cold start only ever
// delays an agent's first call.
exports.mcpServer = onRequest({ cors: false, timeoutSeconds: 300, memory: "1GiB", cpu: 1, concurrency: 40, maxInstances: 20, secrets: [ANTHROPIC_API_KEY, ANTHROPIC_WORKSPACE_ID, MEDIA_KEYS_ENC_KEY] }, async (req, res) => {
  cors(req, res);
  const path = routePath(req);
  // The console-only endpoints are called from the console's own origin
  // with a Firebase ID token; nothing cross-origin has any business here.
  if (path === "/claims/sync" || path === "/me/connections" || path === "/me/routine-binding" || path === "/admin/provision" || path.startsWith("/site-questions/") || path.startsWith("/go-live/") || path.startsWith("/kanban/") || path === "/aidan/chat" || path === "/company-brief") {
    res.set("Access-Control-Allow-Origin", PUBLIC_ORIGIN);
  }
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }
  try {
    if (path.startsWith("/.well-known/oauth-protected-resource")) {
      res.status(200).set("Cache-Control", "public, max-age=300").json(protectedResourceMetadata());
      return;
    }
    if (path.startsWith("/.well-known/oauth-authorization-server") || path.startsWith("/.well-known/openid-configuration")) {
      res.status(200).set("Cache-Control", "public, max-age=300").json(authorizationServerMetadata());
      return;
    }
    switch (path) {
      case "/": return await handleMcp(req, res);
      case "/register": return await handleRegister(req, res);
      case "/authorize": return await handleAuthorize(req, res);
      case "/authorize/complete": return await handleAuthorizeComplete(req, res);
      case "/token": return await handleToken(req, res);
      case "/revoke": return await handleRevoke(req, res);
      case "/site-questions/decide": return await handleSiteQuestionDecision(req, res);
      case "/site-questions/save": return await handleSiteQuestionManage(req, res, "save");
      case "/site-questions/approve": return await handleSiteQuestionManage(req, res, "approve");
      case "/site-questions/retire": return await handleSiteQuestionManage(req, res, "retire");
      case "/go-live/preview": case "/go-live/start": case "/go-live/reopen": case "/go-live/approve": case "/go-live/internal-check":
      case "/go-live/help-start": case "/go-live/help-approve":
        return await handleGoLive(req, res, path.split("/").pop());
      case "/claims/sync": return await handleClaimsSync(req, res);
      case "/me/connections": return await handleMyConnections(req, res);
      case "/me/routine-binding": return await handleMyRoutineBinding(req, res);
      case "/admin/provision": return await handleAdminProvision(req, res);
      // Staff Kanban's browser endpoints (functions/kanban.js).
      case "/kanban/agent-fill": return await kanban.handleAgentFill(req, res, kanbanHelpers);
      case "/kanban/voice-mentions": return await kanban.handleVoiceMentions(req, res, kanbanHelpers);
      case "/kanban/directory-sync": return await kanban.handleDirectorySync(req, res, kanbanHelpers);
      case "/kanban/backfill": return await kanban.handleBackfill(req, res, kanbanHelpers);
      case "/kanban/backfill-links": return await kanban.handleBackfillLinks(req, res, kanbanHelpers);
      case "/kanban/send-to-agent": return await kanbanAgent.handleSendToAgent(req, res, kanbanHelpers);
      // Aidan in the console's chat panel (functions/aidan-chat.js): any signed-in member, read-only, as themselves.
      case "/aidan/chat": return await aidanChat().handle(req, res);
      case "/company-brief": return await handleCompanyBrief(req, res);
      default:
        res.status(404).json({ error: "not_found", error_description: `no endpoint at ${path}` });
    }
  } catch (err) {
    logger.error("mcpServer request failed", { path, error: String(err && err.stack ? err.stack : err) });
    if (!res.headersSent) res.status(500).json({ error: "server_error" });
  }
});

// Aidan's read-only view of the console (1W4QQzYdlJzfdqizePWR): the Support
// Inbox's agent mailbox (functions/aidan.js) answers questions by email from
// the console's own data through these same tools, so it reads exactly what a
// member's agent reads. Only the tools named are offered, and of those only
// board.read tools with no role of their own, so no write tool is reachable
// from an email whatever the list says. Arguments are cut to the tool's own
// schema; the result is the tool's own text. The session is a read-only
// stand-in (none of the read tools act on who is asking).
// seesAll: the support mailbox's stand-in has always read the whole board
// (its senders are admins); project membership does not narrow it.
const AIDAN_READ_SESSION = Object.freeze({ email: "aidan", role: "viewer", scopes: Object.freeze(["board.read"]), via: "aidan-email", seesAll: true });
// `session` (yvnAPPAW9ROLrNwJceyn, the console's chat panel): read as the
// signed-in member who asked (aidan-chat-core.js → chatSession: their email
// and role, board.read only, via "aidan-chat"). A tool that names a role is
// then offered only when that member's role reaches it, the same test
// tools/call applies to their own agent; search_console, get_topic_context
// and Code Mode scope each source and tool by the same session. Without a
// session the mailbox's stand-in reads, and no tool with a role is offered.
function consoleReader(names, session = null) {
  const who = session && typeof session === "object" && session.email ? Object.freeze({
    email: String(session.email), role: ROLE_RANK[session.role] ? String(session.role) : "viewer",
    scopes: Object.freeze(["board.read"]), via: String(session.via || "aidan-chat"),
  }) : AIDAN_READ_SESSION;
  const AIDAN_READ_SESSION_FOR = who; // the session every read, script and topic below runs as
  const offered = (t) => Boolean(t) && t.scope === "board.read" && t.destructive !== true
    && (!t.role || (who !== AIDAN_READ_SESSION && atLeast(who.role, t.role)));
  const allowed = new Set((names || []).filter((n) => offered(TOOLS_BY_NAME.get(String(n)))));
  return {
    tools: () => [...allowed].map((n) => { const t = TOOLS_BY_NAME.get(n); return { name: t.name, description: t.description, inputSchema: t.inputSchema }; }),
    async read(name, args) {
      const tool = allowed.has(String(name)) && offered(TOOLS_BY_NAME.get(String(name))) ? TOOLS_BY_NAME.get(String(name)) : null;
      if (!tool) return { ok: false, error: `${name} is not a read-only console tool Aidan may use.` };
      const props = (tool.inputSchema && tool.inputSchema.properties) || {};
      const clean = {};
      for (const [k, v] of Object.entries(args && typeof args === "object" && !Array.isArray(args) ? args : {})) {
        if (Object.prototype.hasOwnProperty.call(props, k) && v !== null && v !== undefined && v !== "") clean[k] = v;
      }
      const missing = ((tool.inputSchema && tool.inputSchema.required) || []).filter((k) => clean[k] === undefined);
      if (missing.length) return { ok: false, error: `${tool.name} needs ${missing.join(", ")}.` };
      const out = await tool.run(clean, AIDAN_READ_SESSION_FOR);
      const text = ((out && out.content) || []).filter((b) => b && b.type === "text").map((b) => b.text).join("\n");
      return out && out.isError ? { ok: false, error: text } : { ok: true, text };
    },
    // Code Mode (IJhIIzTxOJyZVCzzYggZ): ONE sandboxed run that reads across
    // sources and returns a compact result, instead of many reads. A script
    // (or an insight from the library) calls only the tools that are both on
    // Aidan's list and on Code Mode's own read-only allow-list, with the same
    // read-only stand-in session; each run is audited in scriptRuns.
    scriptTools: () => aidanScripts.toolNames(AIDAN_READ_SESSION_FOR, [...allowed]),
    describeScriptTools: () => aidanScripts.describe(AIDAN_READ_SESSION_FOR, [...allowed]),
    insights: () => aidanScripts.insights(),
    // Each result also reports `projectRefs`: the project ids or names the
    // run's tool calls were given (an insight's own resolved id among them),
    // so Aidan files a gap on the project the run was about.
    async script(code, { timeoutMs } = {}) {
      const refs = projectRefCollector();
      return codeModeOutcome(await aidanScripts.run(AIDAN_READ_SESSION_FOR, code, { allow: [...allowed], timeoutMs, onCall: refs.onCall }), refs.list());
    },
    async insight(name, params, { timeoutMs } = {}) {
      const refs = projectRefCollector();
      return codeModeOutcome(await aidanScripts.insight(AIDAN_READ_SESSION_FOR, name, params, { allow: [...allowed], timeoutMs, onCall: refs.onCall }), refs.list());
    },
    // PH Agent Context: the topics a thread was about are written back to the
    // topic cache after each run (functions/context → touchTopic), so the pack
    // for each is built before the next question on it. At most five; never
    // fails the run.
    async rememberTopics(topics) {
      if (!allowed.has("get_topic_context")) return 0;
      let n = 0;
      for (const t of [...new Set((topics || []).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 300)))].slice(0, 5)) {
        await context.touchTopic(AIDAN_READ_SESSION_FOR, t);
        n += 1;
      }
      return n;
    },
  };
}
const aidanScripts = codeMode.scriptRunner({ db, FieldValue, logger, atLeast, getTool: (name) => TOOLS_BY_NAME.get(name) });
// The projectId / project arguments of a Code Mode run's tool calls, at most 50.
function projectRefCollector() {
  const refs = new Set();
  return {
    onCall(_name, args) {
      for (const k of ["projectId", "project"]) {
        const v = args && args[k];
        if (typeof v === "string" && v.trim() && refs.size < 50) refs.add(v.trim().slice(0, 200));
      }
    },
    list: () => [...refs],
  };
}
// The sandbox's outcome as Aidan reads it: the result as JSON text, or why not.
function codeModeOutcome(o, projectRefs = []) {
  const toolCalls = ((o && o.toolCalls) || []).map((c) => c.name);
  if (o && o.ok) return { ok: true, text: JSON.stringify(o.result === undefined ? null : o.result), toolCalls, projectRefs, durationMs: o.durationMs || 0 };
  const e = (o && o.error) || {};
  return { ok: false, error: String(e.message || "the script failed"), errorKind: String(e.kind || "error"), toolCalls, projectRefs, durationMs: (o && o.durationMs) || 0 };
}
exports.consoleReader = consoleReader;
// PH Agent Context, for functions/index.js (the index triggers) and the tests.
exports.context = context;

// Aidan's self-improvement tickets (IJhIIzTxOJyZVCzzYggZ): when a run did
// not fully or well meet a request, functions/aidan.js files a Backlog ticket
// describing the gap, or comments on a matching open one. This is the only
// write Aidan makes on the board, it is never one an email asks for (the
// gap is decided in code, aidan-core.js → assessRun), and it only ever adds a
// ticket to a project's Backlog or appends a note: no status, train, deploy
// or project field is touched. The intake shapes the description exactly as
// create_backlog_item does, so the ticket goes through the same pipeline.
function aidanImprovements() {
  const items = () => db().collection("backlogItems");
  const rowsOf = (snap) => { const out = []; snap.forEach((d) => out.push(Object.assign({ id: d.id }, d.data() || {}))); return out; };
  const open = (x) => buildOrder.OPEN_STATUSES.includes(x.status || "backlog");
  return {
    boardLink: (id) => `${PUBLIC_ORIGIN}/#item-${id}`,
    async projects() {
      return rowsOf(await db().collection("projects").get()).map((p) => ({ id: p.id, name: String(p.name || ""), archived: p.archived === true }));
    },
    // Open tickets in one project (Backlog, Ready for Testing, Approved): an
    // indexed query on the search index (functions/context → openTickets),
    // not a read of every ticket the project ever had. Until the index has
    // been backfilled it answers null, and the old read is used.
    async openTickets(projectId) {
      const indexed = await context.openTickets(projectId).catch((err) => { logger.warn("aidan: open tickets from the index failed", { error: String(err && err.message ? err.message : err) }); return null; });
      if (indexed) return indexed.map((x) => Object.assign({ desc: "" }, x));
      return rowsOf(await items().where("projectId", "==", String(projectId)).get()).filter(open)
        .map((x) => ({ id: x.id, title: String(x.title || ""), desc: String(x.desc || ""), status: x.status || "backlog", projectId: x.projectId, aidanImprovementKey: x.aidanImprovementKey || "", aidanImprovement: x.aidanImprovement || null }));
    },
    // Open tickets Aidan filed for this exact gap, in any project.
    async byKey(key) {
      return rowsOf(await items().where("aidanImprovementKey", "==", String(key)).get()).filter(open)
        .map((x) => ({ id: x.id, title: String(x.title || ""), status: x.status || "backlog", projectId: x.projectId }));
    },
    // How many Aidan filed on this UTC day (a cap, aidan-core.js → IMPROVEMENTS_PER_DAY).
    async filedOn(day) { return (await items().where("aidanImprovementDay", "==", String(day)).get()).size || 0; },
    async file({ projectId, desc, title, improvement }) {
      const projectSnap = await db().collection("projects").doc(String(projectId)).get();
      if (!projectSnap.exists) return { ok: false, error: `No project with id ${projectId}.` };
      const frozen = finalisedRefusal(projectSnap.data(), "no new backlog items can be filed against it");
      if (frozen) return { ok: false, error: frozen };
      const intake = applyIntake(String(desc || ""));
      const cleanTitle = String(title || "").trim().slice(0, 200) || generateTitle(intake.sections.outcome || desc);
      const blocked = intake.blocked ? { ...intake.blocked, setBy: INTAKE_SETTER, setAt: new Date() } : null;
      const ref = await items().add({
        projectId: String(projectId),
        title: cleanTitle, desc: intake.desc, type: "feature", category: suggestCategory(String(desc || "")),
        ...(blocked ? { blocked } : {}),
        status: "backlog",
        // Provenance: filed by Aidan's own self-check, not by a person or an email.
        createdVia: "aidan",
        aidanImprovementKey: String(improvement.key),
        aidanImprovementDay: String(improvement.day),
        aidanImprovement: improvement,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        notes: [{ author: "aidan", text: "Filed by Aidan's self-check after a run that didn't fully or well meet a request.", at: new Date() }],
      });
      return { ok: true, itemId: ref.id, title: cleanTitle, projectId: String(projectId), board: `${PUBLIC_ORIGIN}/#item-${ref.id}` };
    },
    // A comment on an open ticket: appended, never a rewrite of the notes.
    // update(), not a merge: a ticket deleted meanwhile is not recreated (the
    // call fails, and reflect logs it).
    async comment(itemId, text) {
      const ref = items().doc(String(itemId));
      const stored = ticketContext.prepareNote(ref, { author: "aidan", text: String(text || "").slice(0, 4000), at: new Date() });
      const batch = db().batch();
      batch.update(ref, { notes: FieldValue.arrayUnion(stored.note), updatedAt: FieldValue.serverTimestamp() });
      stored.write(batch);
      await batch.commit();
      return { ok: true, itemId: String(itemId), board: `${PUBLIC_ORIGIN}/#item-${itemId}` };
    },
  };
}
exports.aidanImprovements = aidanImprovements;

// Aidan in the console (yvnAPPAW9ROLrNwJceyn): the chat panel's endpoint.
// The same Aidan as the mailbox (functions/aidan.js → createAidan), with
// only what a chat turn uses: the model (this function's ANTHROPIC_API_KEY),
// the skills library for his voice, and his self-improvement tickets. Each
// turn reads through consoleReader(names, session) as the member who asked.
// `aidanChatRun`: the tests' stand-in for the model ({ plan, answer, voice }).
let aidanChatRun = null;
let aidanChatApi = null;
let aidanChatAidan = null;   // the chat's own Aidan instance, for the tests
function aidanChat() {
  if (aidanChatApi) return aidanChatApi;
  const { createAidan } = require("./aidan");
  const { createAidanChat } = require("./aidan-chat");
  const names = require("./aidan-core").CONSOLE_READ_TOOLS;
  let aidan = null;
  aidanChatApi = createAidanChat({
    db, logger, now: () => new Date(), origin: PUBLIC_ORIGIN,
    requireConsoleUser: (req) => requireConsoleUser(req),
    rateLimited: (req, bucket, max) => rateLimited(req, bucket, max),
    tooMany: (res) => tooMany(res),
    readerFor: (session) => consoleReader(names, session),
    aidan: aidanChatAidan = () => {
      if (aidan) return aidan;
      aidan = createAidan({
        db: db(), tickets: () => db().collection("supportTickets"), secretsRef: (n) => db().collection("supportSecrets").doc(n),
        gmail: null, readSettings: async () => ({}), logEvent: async () => {}, now: () => new Date(), logger,
        callJson: (opts) => require("./support-mail").callJson(opts),
        apiKey: () => kanbanHelpers.anthropicKey(), workspaceId: () => kanbanHelpers.anthropicWorkspace(),
        run: aidanChatRun, consoleReader: null, improvements: aidanImprovements(),
      });
      return aidan;
    },
  });
  return aidanChatApi;
}

// The same member lookup the console endpoints use, for functions/index.js's
// mediaKeys endpoint (media-keys.js), so both answer "who is this, and what
// role" identically.
exports.resolveConsoleUser = resolveConsoleUser;

// Exported for the unit tests in test/mcp-server.test.js — none of these
// touch Firestore or Auth, so they can be checked without an emulator.
exports.__test = {
  routePath, redirectUriAllowed, routineFireHostAllowed, routineBindingError, routineBootstrapPrompt, handleMyRoutineBinding, redirectHostLabel, generateTitle, suggestCategory, atLeast,
  sha256b64url, authorizationServerMetadata, protectedResourceMetadata,
  TOOLS, PROMPTS, SERVER_INSTRUCTIONS, ROUTINE_SETUP_INSTRUCTIONS, CATEGORIES, STATUS_LABELS, SUPPORTED_PROTOCOL_VERSIONS, SERVER_ICONS,
  MCP_APP_MIME, UI_META, BOARD_VIEWS, safeHref,
  PROJECT_WRITABLE_FIELDS, pagesRepoPath, setMainShaFetcher: (f) => { mainShaFetcher = f || defaultMainSha; }, PROJECT_MD_MAX, DOC_MD_MAX, CONCEPT_MD_MAX, updateProjectFields,
  FAQ_TITLE_MAX, FAQ_SUMMARY_MAX, FAQ_BODY_MAX, FAQ_KEYWORDS_MAX, FAQ_REASON_MAX, FAQ_DOC_TYPES,
  // Aidan's chat panel: the model stand-in for a test ({ plan, answer, voice }), and the tools by name.
  setAidanChatRun: (run) => { aidanChatRun = run || null; aidanChatApi = null; }, TOOLS_BY_NAME,
  aidanForChat: () => { aidanChat(); return aidanChatAidan(); },
};
