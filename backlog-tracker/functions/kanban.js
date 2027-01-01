// Staff Kanban on the server (kanban-staff-board/REQUIREMENTS.md):
//
//   syncMemberDirectory   consoleUsers/{email} → memberDirectory/{email}:
//                         every member's name and photo (no role), which any
//                         member may read. consoleUsers itself is admin-only
//                         to list, and the board needs everyone's name for
//                         its assignee lists and avatars (KB-PPL-1).
//   /mcp/kanban/agent-fill   KB-MOD-2: a voice transcript in, a ticket draft
//                         out, written by Claude. Answers { draft: null }
//                         until ANTHROPIC_API_KEY is set, and the page then
//                         fills the ticket with its local stand-in.
//   /mcp/kanban/voice-mentions   KB-VOICE-1: a dictated comment in, the same
//                         text out with the staff it names marked for an
//                         @mention. Matched here because only the server
//                         holds the staff pronunciation list.
//   /mcp/kanban/directory-sync   fills memberDirectory from consoleUsers
//                         when it is behind (the first time the board opens).
//   /mcp/kanban/backfill  fills kanbanCards (the light copy of each ticket the
//                         board reads) from kanbanTasks, and moves inline
//                         screenshots in descriptions to Storage. Idempotent;
//                         the board calls it when it finds the cards behind.
//   kanbanTools()         the KB-MCP-1 tools, attributed to the member. Every
//                         write puts a ticket's card in the same batch or
//                         transaction as the ticket.
//
// The board's rules (statuses, the testing hand-off, search tokens, the
// release report) come from kanban-core.js, a generated CommonJS copy of
// public/js/kanban/kanban-core.js, so the page and the tools agree.
"use strict";
const { FieldValue, FieldPath } = require("firebase-admin/firestore");
const crypto = require("crypto");
const logger = require("firebase-functions/logger");
const core = require("./kanban-core");
const kanbanDeps = require("./kanban-deps");
const identity = require("./identity");
const notify = require("./kanban-notify");
const capture = require("./kanban-capture");
const kanbanContext = require("./kanban-context");

const db = () => require("firebase-admin/firestore").getFirestore();
const TASKS = "kanbanTasks";
const CARDS = "kanbanCards";
const BUCKET = "backlog-tracker-e4ed2.firebasestorage.app";
// A ticket's attachment names its file by path, and a ticket is written by members. The server removes a file
// only from that ticket's own folder (or the folder for files uploaded before their ticket had a key).
const ownsFile = (key, path) => typeof path === "string" && !path.includes("..") && (path.startsWith(`kanban/${key}/`) || path.startsWith("kanban/new/"));

// Current members' pronunciations, keyed by first name without accents.
// Hidden from the board; only agents read them (kanban_get_staff_names).
const SEED_PRONUNCIATIONS = {
  duong: 'Said "Zuong" (northern Vietnamese)',
  duy: 'Said "Zui"',
  thuc: 'Said close to "Took"',
  hong: 'Said "Hong"',
  rob: 'Said "Rob"',
};

// ── Per-instance cache ─────────────────────────────────────────────────────
// The member directory, settings, releases, sprints, projects and the
// cards-or-tickets check change rarely and every tool wants them, so each is
// read at most once a minute per function instance. This instance's own
// writes to the directory drop its copy at once (syncMemberDirectoryWrite).
const CACHE_MS = 60000;
const cache = new Map();
async function cached(name, load) {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await load();
  cache.set(name, { at: Date.now(), value });
  return value;
}
const clearCaches = (name) => { if (name) cache.delete(name); else cache.clear(); };
// An index still building answers FAILED_PRECONDITION (gRPC 9): the caller
// falls back to the read it made before the index existed, never an error.
const indexMissing = (err) => !!err && (err.code === 9 || /FAILED_PRECONDITION|requires an index/i.test(String(err.message || err)));

// ── Cards ─────────────────────────────────────────────────────────────────
// kanbanCards/{PH-n} is what the board reads (core.cardOf + closedAt and who
// last wrote it). A card is built from the whole ticket, so the two cannot
// be derived apart.
function cardData(t, email, closedAt) {
  const c = core.cardOf(t);
  if (!c.open) c.closedAt = closedAt !== undefined ? closedAt : t.closedAt || FieldValue.serverTimestamp();
  return Object.assign(c, { updatedAt: FieldValue.serverTimestamp(), updatedBy: email });
}
// The fields a write must refresh when its sources change (as the page does).
function derived(t) {
  const descriptionText = core.htmlToText(t.description || "").slice(0, 20000);
  return { descriptionText, mentions: core.mentionsIn(t.description || ""), searchTokens: core.searchTokens({ key: t.key, title: t.title, labels: t.labels, descriptionText }) };
}
// A new ticket goes to the top of Backlog (the lowest rank there minus 10), so
// it is among the first cards the board draws (Backlog draws its first 25 by
// rank, KB §13) instead of behind "Show more". Same one-query shape as nextRank.
async function firstRank(status) {
  let low = null;
  try {
    const snap = await db().collection(TASKS).where("status", "==", status).orderBy("rank", "asc").limit(1).get();
    low = snap.docs.length ? snap.docs[0].data().rank || 0 : null;
  } catch (err) {
    if (!indexMissing(err)) throw err;
    const col = await db().collection(TASKS).where("status", "==", status).get();
    for (const d of col.docs) { const r = d.data().rank || 0; if (low === null || r < low) low = r; }
  }
  return low === null ? 10 : low - 10;
}
// Which collection a read of "the board" uses: the cards, once they have
// caught up with the tickets, else the tickets (no ticket ever disappears).
async function boardCollection() {
  return cached("board", async () => {
    try {
      const [c, t] = await Promise.all([db().collection(CARDS).count().get(), db().collection(TASKS).count().get()]);
      return c.data().count >= t.data().count ? CARDS : TASKS;
    } catch (err) { return TASKS; }
  });
}

// ── Member directory ──────────────────────────────────────────────────────
// Every person on the board is a consoleUsers row, the account owner
// included: scripts/set-owner-claim.js writes the owner's row alongside the
// `owner` claim, so no address needs naming here. An alias address
// (core.PERSON_ALIASES, loaded from consoleConfig/identity by identity.js)
// never gets an entry: its canonical address stands for it on the board.
function directoryEntry(email, row) {
  return {
    email,
    displayName: typeof row.displayName === "string" ? row.displayName.slice(0, 120) : "",
    // First and last name (Users → edit name), so the Staff Kanban's avatars
    // show both initials exactly rather than guessing from displayName.
    firstName: typeof row.firstName === "string" ? row.firstName.slice(0, 60) : "",
    lastName: typeof row.lastName === "string" ? row.lastName.slice(0, 60) : "",
    photoUrl: typeof row.photoUrl === "string" ? row.photoUrl : "",
    photoUpdatedAt: row.photoUpdatedAt || null,
    disabled: row.disabled === true,
  };
}
async function syncMemberDirectoryWrite(event) {
  const email = String(event.params.userEmail || "").toLowerCase();
  if (!email) return;
  await identity.refresh(db);
  clearCaches("directory");
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const ref = db().collection("memberDirectory").doc(email);
  if (core.isAliasEmail(email)) { await ref.delete(); return; }
  if (!after) { await ref.delete(); return; }
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  // A sign-in stamp (lastLoginAt) changes nothing the directory holds.
  const same = before && ["displayName", "firstName", "lastName", "photoUrl", "disabled"].every((k) => before[k] === after[k])
    && String(before.photoUpdatedAt && before.photoUpdatedAt.toMillis ? before.photoUpdatedAt.toMillis() : before.photoUpdatedAt || "") === String(after.photoUpdatedAt && after.photoUpdatedAt.toMillis ? after.photoUpdatedAt.toMillis() : after.photoUpdatedAt || "");
  if (same) {
    const cur = await ref.get();
    if (cur.exists) return;
  }
  await ref.set(directoryEntry(email, after));
}
async function syncWholeDirectory() {
  await identity.refresh(db, { force: true });
  const [users, dir] = await Promise.all([db().collection("consoleUsers").get(), db().collection("memberDirectory").get()]);
  const have = new Set(dir.docs.map((d) => d.id));
  const want = new Set();
  const b = db().batch();
  let writes = 0;
  users.forEach((d) => {
    const email = d.id.toLowerCase();
    if (core.isAliasEmail(email)) return;
    want.add(email);
    b.set(db().collection("memberDirectory").doc(email), directoryEntry(email, d.data() || {}));
    writes++;
  });
  for (const id of have) if (!want.has(id)) { b.delete(db().collection("memberDirectory").doc(id)); writes++; }
  if (writes) await b.commit();
  clearCaches("directory");
  return { members: want.size };
}

// ── Agent fill (KB-MOD-2) ────────────────────────────────────────────────
const AGENT_MODEL = "claude-opus-5-5";
const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description", "type", "priority", "assignee", "release", "estimateHours", "due", "sprint", "labels", "epic", "flagged"],
  properties: {
    title: { type: "string", description: "Short imperative title, at most 70 characters." },
    description: { type: "string", description: "The task in tidy sentences, without the routing talk (who, when, how urgent)." },
    type: { type: "string", enum: ["task", "bug", "epic"] },
    priority: { type: "string", enum: ["", "highest", "high", "medium", "low", "lowest"] },
    assignee: { type: "string", description: "One of the given people's ids (emails), or empty." },
    release: { type: "string", description: "One of the given release ids, or empty for none." },
    estimateHours: { type: ["number", "null"], description: "Hours of work if an estimate was said (1 day = 8 hours; minutes as a fraction, e.g. 10 minutes = 0.1667), else null." },
    due: { type: "string", description: "YYYY-MM-DD if a deadline was said, else empty." },
    sprint: { type: "string", description: "One of the given sprint ids, or empty." },
    labels: { type: "array", items: { type: "string" } },
    epic: { type: "string", description: "The key of a given epic this belongs to, or empty." },
    flagged: { type: "boolean", description: "True if the speaker said it is blocked or should be flagged." },
  },
};
const AGENT_SYSTEM = [
  "You turn a spoken note from a member of staff into a ticket on their team's Kanban board (a Jira replacement).",
  "Write a short title and a clear description in British English. Keep the speaker's meaning; drop filler and the routing talk (who should do it, how urgent, how long, which release), which goes in the fields instead.",
  "Fill a field only when the note says it, or clearly implies it. Choose people, releases, sprints and epics only from the lists given, by id. Leave anything else empty.",
  "A bug is something broken or wrong; an epic is a larger body of work; anything else is a task.",
  "The board context names the speaker (me, one of the people ids). When the note gives the work to the speaker (\"for me\", \"assign it to myself\", \"I need to\", \"remind me\"), the assignee is that id.",
].join(" ");

// Returns the draft in the page's shape, or null.
async function claudeDraft(apiKey, transcript, context, { Anthropic, workspaceId } = {}) {
  const Client = Anthropic || require("@anthropic-ai/sdk").default || require("@anthropic-ai/sdk");
  // A key made for the whole organisation needs the workspace named on each request.
  const headers = require("./lead-enrich").workspaceHeaders(workspaceId);
  const client = new Client({ apiKey, timeout: 25000, maxRetries: 1, ...(headers ? { defaultHeaders: headers } : {}) });
  const res = await client.beta.messages.create({
    model: AGENT_MODEL,
    max_tokens: 4000,
    // Voice capture waits on this, so a light touch: low effort, JSON out.
    output_config: { effort: "low", format: { type: "json_schema", schema: DRAFT_SCHEMA } },
    fallbacks: "default",
    betas: ["server-side-fallback-2026-07-01"],
    system: AGENT_SYSTEM,
    messages: [{ role: "user", content: `Today is ${context.today}.\n\nBoard context (JSON):\n${JSON.stringify(context)}\n\nSpoken note:\n${transcript}` }],
  });
  if (res.stop_reason === "refusal") return null;
  const text = (res.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  let out;
  try { out = JSON.parse(text); } catch { return null; }
  return draftFromClaude(out, context);
}
// Keeps only values the board can use: known ids, sane numbers and dates.
function draftFromClaude(o, c) {
  if (!o || typeof o !== "object") return null;
  const ids = (list, key = "id") => new Set((list || []).map((x) => x[key]));
  const pick = (v, set) => (typeof v === "string" && set.has(v) ? v : "");
  const out = {
    title: String(o.title || "").trim().slice(0, 200),
    description: String(o.description || "").trim().slice(0, 20000),
    type: ["task", "bug", "epic"].includes(o.type) ? o.type : "task",
    priority: ["highest", "high", "medium", "low", "lowest"].includes(o.priority) ? o.priority : "",
    assignee: pick(core.canonicalEmail(o.assignee), ids(c.users)),
    release: pick(o.release, ids(c.releases)),
    sprint: pick(o.sprint, ids(c.sprints)),
    epic: pick(o.epic, ids(c.epics, "key")),
    due: /^\d{4}-\d{2}-\d{2}$/.test(o.due || "") ? o.due : "",
    labels: Array.isArray(o.labels) ? [...new Set(o.labels.map((l) => String(l).trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean))].slice(0, 10) : [],
    flagged: o.flagged === true,
  };
  if (typeof o.estimateHours === "number" && o.estimateHours > 0 && o.estimateHours < 10000) out.estimate = Math.round(o.estimateHours * 60) / 60;
  if (!out.title) return null;
  return out;
}

function cleanContext(c) {
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const s = (v, n = 200) => String(v == null ? "" : v).slice(0, n);
  return {
    today: /^\d{4}-\d{2}-\d{2}$/.test(c.today || "") ? c.today : new Date().toISOString().slice(0, 10),
    users: arr(c.users, 200).filter((u) => !core.isAliasEmail(u && u.id)).map((u) => ({ id: s(u.id), first: s(u.first, 60), full: s(u.full, 120) })),
    me: core.canonicalEmail(s(c.me)),
    epics: arr(c.epics, 300).map((e) => ({ key: s(e.key, 20), title: s(e.title) })),
    releases: arr(c.releases, 100).map((r) => ({ id: s(r.id, 100), name: s(r.name, 120), version: s(r.version, 40), released: !!r.released })),
    currentRelease: s(c.currentRelease, 100),
    sprints: arr(c.sprints, 100).map((x) => ({ id: s(x.id, 100), name: s(x.name, 80), start: s(x.start, 10), end: s(x.end, 10) })),
    labels: arr(c.labels, 200).map((l) => s(l, 40)),
  };
}

// helpers: { requireConsoleUser, rateLimited, tooMany, anthropicKey(), Anthropic? }
async function handleAgentFill(req, res, h) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (h.rateLimited(req, "kanban-agent", 60)) return h.tooMany(res);
  const who = await h.requireConsoleUser(req, "editor");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const transcript = String(body.transcript || "").trim().slice(0, 8000);
  if (!transcript) { res.status(400).json({ error: "transcript is required" }); return; }
  const key = h.anthropicKey();
  // 200 with no draft, not an error status: the page falls back quietly.
  if (!key || key === "unset") { res.status(200).json({ draft: null, reason: "not-configured" }); return; }
  try {
    // The speaker is whoever the token says, never what the page claims.
    const context = cleanContext(Object.assign({}, body.context || {}, { me: who.user.email }));
    const draft = await claudeDraft(key, transcript, context, { Anthropic: h.Anthropic, workspaceId: h.anthropicWorkspace ? h.anthropicWorkspace() : "" });
    res.status(200).json(draft ? { draft, source: "claude" } : { draft: null, reason: "no-draft" });
  } catch (err) {
    logger.warn("kanban agent fill failed", { email: who.user.email, error: String(err && err.message ? err.message : err) });
    res.status(200).json({ draft: null, reason: "error" });
  }
}
// KB-VOICE-1: which staff a dictated comment names. The page sends the words it
// heard; the answer is the same text cut into segments, each plain text, a
// certain match (tagged as an @mention) or an uncertain one (left as heard,
// with the closest people offered). The match uses the staff list and the
// pronunciation list (staffPronunciations, server-only): the sound-alikes stay
// here and the answer names people only by address and full name.
let staffNamesTool = null;
async function handleVoiceMentions(req, res, h) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (h.rateLimited(req, "kanban-voice-mentions", 120)) return h.tooMany(res);
  const who = await h.requireConsoleUser(req, "editor");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const text = String(body.text || "").slice(0, 8000);
  if (!text.trim()) { res.status(400).json({ error: "text is required" }); return; }
  try {
    if (!staffNamesTool) staffNamesTool = kanbanTools({ textResult: (value) => ({ ok: true, value }), toolError: (error) => ({ ok: false, error }), audit: async () => {} }).find((x) => x.name === "kanban_get_staff_names");
    const out = await staffNamesTool.run({}, { email: who.user.email, displayName: who.user.displayName || "", role: who.user.role });
    const staff = (out && out.ok && out.value && out.value.staff) || [];
    const me = core.canonicalEmail(who.user.email);
    // Nobody tags themselves by saying their own name.
    const people = staff.filter((p) => core.canonicalEmail(p.email) !== me).map((p) => ({ id: p.email, name: p.fullName, first: p.name, said: core.soundAlikes(p.pronunciation) }));
    res.status(200).json({ segments: core.matchSpokenNames(text, people), source: "server" });
  } catch (err) {
    logger.warn("kanban voice mentions failed", { email: who.user.email, error: String(err && err.message ? err.message : err) });
    // 200 with no segments, not an error status: the page falls back to the names it holds.
    res.status(200).json({ segments: null, reason: "error" });
  }
}
async function handleDirectorySync(req, res, h) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (h.rateLimited(req, "kanban-directory", 10)) return h.tooMany(res);
  const who = await h.requireConsoleUser(req);
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const out = await syncWholeDirectory();
  res.status(200).json(out);
}

// ── Backfill: kanbanCards from kanbanTasks, screenshots to Storage ─────────
// Idempotent and sliced, so the board can call it whenever it finds the cards
// behind and nobody needs a terminal: each call handles BACKFILL_SLICE tickets
// after `after` (document-id order, a page at a time, never the whole
// collection), writing a card where it is missing or differs and moving inline
// (data:) screenshots in a description to Storage. Once the tickets are done it
// pages the cards the same way (after: "orphans:<id>") and removes those whose
// ticket is gone. Answers { done, after, ... }.
const BACKFILL_SLICE = 100;
const sameCard = (card, want, closedAt) => {
  if (!card) return false;
  for (const k of core.CARD_FIELDS) if (JSON.stringify(card[k]) !== JSON.stringify(want[k])) return false;
  const ms = (v) => (v && v.toMillis ? v.toMillis() : v instanceof Date ? v.getTime() : v);
  if (want.open) return card.closedAt === undefined || card.closedAt === null;
  return card.closedAt != null && (closedAt == null || ms(card.closedAt) === ms(closedAt));
};
async function uploadInlineImage(h, key, uri) {
  const parts = core.dataUriParts(uri);
  if (!parts) return uri;
  const ext = (parts.contentType.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "png";
  const path = `kanban/${key}/${Date.now()}-${crypto.randomBytes(3).toString("hex")}-screenshot.${ext}`;
  const token = crypto.randomUUID();
  const bucket = h && h.bucket ? h.bucket() : require("firebase-admin/storage").getStorage().bucket(BUCKET);
  await bucket.file(path).save(Buffer.from(parts.base64, "base64"), { contentType: parts.contentType, metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}
// A page of ids in document-id order after `after` (the server's own order, so
// the cursor needs no sorting of the whole collection).
const idPage = (coll, after, size) => {
  let q = db().collection(coll).orderBy(FieldPath.documentId());
  if (after) q = q.startAfter(after);
  return q.limit(size);
};
const ORPHANS = "orphans:";
async function backfillSlice({ after = "", size = BACKFILL_SLICE, h } = {}) {
  const out = { cards: 0, images: 0, failed: 0, orphans: 0 };
  const b = db().batch();
  let writes = 0;
  // Second pass: cards whose ticket is gone, a page of cards at a time.
  const orphanPass = async (from) => {
    const page = (await idPage(CARDS, from, size).select().get()).docs;
    for (const d of page) {
      if (!(await db().collection(TASKS).doc(d.id).get()).exists) { b.delete(d.ref); out.orphans += 1; writes++; }
    }
    const done = page.length < size;
    return { done, after: done ? ORPHANS : ORPHANS + page[page.length - 1].id, scanned: page.length };
  };
  let res;
  if (after.startsWith(ORPHANS)) res = await orphanPass(after.slice(ORPHANS.length));
  else {
    const page = (await idPage(TASKS, after, size).get()).docs;
    for (const snap of page) {
      const key = snap.id;
      const ref = snap.ref;
      const t = Object.assign({ key }, snap.data());
      if (core.hasInlineImages(t.description)) {
        try {
          const html = await core.externaliseInlineImages(t.description, (uri) => uploadInlineImage(h, key, uri));
          b.update(ref, { description: html });
          out.images += 1; writes++;
          t.description = html;
        } catch (err) {
          out.failed += 1;
          logger.warn("kanban backfill: screenshots not moved", { key, error: String(err && err.message ? err.message : err) });
        }
      }
      const have = (await db().collection(CARDS).doc(key).get()).data();
      if (!sameCard(have, core.cardOf(t), t.closedAt)) {
        b.set(db().collection(CARDS).doc(key), cardData(t, t.updatedBy || "backfill", t.closedAt));
        out.cards += 1; writes++;
      }
    }
    // The last page of tickets carries on into the orphan pass in the same call.
    res = page.length < size ? await orphanPass("") : { done: false, after: page[page.length - 1].id, scanned: page.length };
  }
  if (writes) await b.commit();
  return Object.assign(res, out);
}
async function handleBackfill(req, res, h) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (h.rateLimited(req, "kanban-backfill", 120)) return h.tooMany(res);
  const who = await h.requireConsoleUser(req);
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const after = req.body && typeof req.body.after === "string" ? req.body.after : "";
  try {
    res.status(200).json(await backfillSlice({ after, h }));
  } catch (err) {
    logger.error("kanban backfill failed", { error: String(err && err.stack ? err.stack : err) });
    res.status(500).json({ error: "backfill_failed" });
  }
}

// ── Links on both tickets: the backfill ─────────────────────────────────────
// Links stored before they were written on both tickets are one-sided. This
// adds the missing side (arrayUnion, so running it twice changes nothing) and,
// on the last slice, stamps kanbanSettings/main.linksTwoSidedAt, which is how
// the board knows to stop asking.
async function backfillLinksSlice({ after = "", size = BACKFILL_SLICE } = {}) {
  const page = (await idPage(TASKS, after, size).get()).docs;
  const out = { links: 0 };
  const b = db().batch();
  for (const snap of page) {
    const key = snap.id;
    for (const l of (snap.data() || {}).links || []) {
      if (!core.INVERSE_LINK[l.type] || l.key === key) continue;
      const inv = core.inverseOf(key, l);
      const other = await db().collection(TASKS).doc(l.key).get();
      if (!other.exists || ((other.data() || {}).links || []).some((x) => x.type === inv.type && x.key === inv.key)) continue;
      b.update(db().collection(TASKS).doc(l.key), { links: FieldValue.arrayUnion(inv) });
      out.links += 1;
    }
  }
  const done = page.length < size;
  const last = page.length ? page[page.length - 1].id : after;
  if (done) b.set(db().collection("kanbanSettings").doc("main"), { linksTwoSidedAt: FieldValue.serverTimestamp() }, { merge: true });
  await b.commit();
  return Object.assign({ done, after: last, scanned: page.length }, out);
}
async function handleBackfillLinks(req, res, h) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (h.rateLimited(req, "kanban-backfill-links", 120)) return h.tooMany(res);
  const who = await h.requireConsoleUser(req);
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const after = req.body && typeof req.body.after === "string" ? req.body.after : "";
  try {
    res.status(200).json(await backfillLinksSlice({ after }));
  } catch (err) {
    logger.error("kanban links backfill failed", { error: String(err && err.stack ? err.stack : err) });
    res.status(500).json({ error: "backfill_failed" });
  }
}

// ── Attachments over MCP (kanban_attach_file) ──────────────────────────────
// The bytes arrive base64 in the call; nothing is ever fetched from a URL.
// Only types whose first bytes can be checked are accepted, so a file can't
// claim to be a picture and be something else.
const ATTACH_MAX_BYTES = 5 * 1024 * 1024;
const ATTACH_MAX_PER_TICKET = 50;
const ATTACH_PER_HOUR = 60;
const BULK_MAX_ROWS = 100;        // kanban_create_tasks: tickets in one call
const BULK_PER_HOUR = 500;        // ...and per member per hour
const BATCH_OPS = 450;            // a Firestore batch holds 500 writes; stay under
const BOARD_URL = "https://backlog-tracker-e4ed2.web.app/#staff-kanban";
const ATTACH_MAX_SIDE = 1400; // the page shrinks a pasted screenshot to this too
const ATTACH_TYPES = {
  "image/png": { ext: "png", magic: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a },
  "image/jpeg": { ext: "jpg", magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/gif": { ext: "gif", magic: (b) => b.length > 6 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6)) },
  "image/webp": { ext: "webp", magic: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" },
  "application/pdf": { ext: "pdf", magic: (b) => b.length > 5 && b.toString("latin1", 0, 5) === "%PDF-" },
};
const ATTACH_LIMIT_TEXT = "png, jpeg, webp or gif images, or a pdf, at most 5 MB once decoded";
const imageResizer = {
  // Shrinks png / jpeg / webp whose longest side is over ATTACH_MAX_SIDE. A gif
  // is kept as it is (resizing would drop its animation). Without the sharp
  // module the original is stored, which is still within the size limit.
  // Decodes every pixel, so a file that is truncated or corrupt inside its
  // data is refused. Without the sharp module only the structural check runs.
  async verify(buf, contentType) {
    let sharp;
    try { sharp = require("sharp"); } catch (err) { return; }
    const meta = await sharp(buf, { failOn: "error" }).metadata();
    if (!meta.width || !meta.height) throw new Error("no dimensions");
    await sharp(buf, { failOn: "error" }).raw().toBuffer();
  },
  async resize(buf, contentType) {
    if (contentType === "image/gif") return { buf, resized: false };
    let sharp;
    try { sharp = require("sharp"); } catch (err) { return { buf, resized: false }; }
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height || Math.max(meta.width, meta.height) <= ATTACH_MAX_SIDE) return { buf, resized: false };
    const out = await sharp(buf).rotate().resize({ width: ATTACH_MAX_SIDE, height: ATTACH_MAX_SIDE, fit: "inside", withoutEnlargement: true }).toBuffer();
    return { buf: out, resized: true };
  },
};
// A file that was cut off keeps its first bytes, so the magic check alone lets
// it through (30 Oct 2026: a 16,641-byte png arrived as 2,385 and was placed
// inline as a broken picture). Each type is checked for its proper ending.
const COMPLETE = {
  "image/png": (b) => {
    let o = 8, first = true;
    while (o + 12 <= b.length) {
      const len = b.readUInt32BE(o), type = b.toString("latin1", o + 4, o + 8);
      if (first && type !== "IHDR") return false;
      first = false;
      o += 12 + len;
      if (type === "IEND") return o === b.length;
    }
    return false;
  },
  "image/jpeg": (b) => { let e = b.length; while (e > 2 && b[e - 1] === 0) e--; return b[e - 2] === 0xff && b[e - 1] === 0xd9; },
  "image/gif": (b) => b[b.length - 1] === 0x3b,
  "image/webp": (b) => { const n = b.readUInt32LE(4) + 8; return n === b.length || n + 1 === b.length; },
  "application/pdf": (b) => b.toString("latin1", Math.max(0, b.length - 1024)).includes("%%EOF"),
};
const sha256Hex = (buf) => require("crypto").createHash("sha256").update(buf).digest("hex");
const safeFileName = (name, ext) => {
  let n = String(name || "").split(/[\\/]/).pop().normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "").replace(/-{2,}/g, "-").slice(0, 80);
  if (!n) n = "file";
  if (!new RegExp(`\\.${ext}$`, "i").test(n) && !(ext === "jpg" && /\.jpeg$/i.test(n))) n += "." + ext;
  return n;
};
const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const UPLOAD_URL_TTL_MS = 15 * 60 * 1000;
// name / caption / sha256 / size as an attach call gives them, checked once.
function attachMeta(args, contentType) {
  const kind = ATTACH_TYPES[contentType];
  const name = String(args.name || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  if (!name) return { error: "name is required." };
  const caption = String(args.caption || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (caption.length > 300) return { error: "A caption is limited to 300 characters." };
  let sha256 = null;
  if (args.sha256 != null && args.sha256 !== "") {
    sha256 = String(args.sha256).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) return { error: "sha256 must be 64 hex characters." };
  }
  let size = null;
  if (args.size != null && args.size !== "") {
    size = Number(args.size);
    if (!Number.isInteger(size) || size < 1) return { error: "size must be a whole number of bytes." };
  }
  return { name, caption, sha256, size, ext: kind.ext };
}
// The checks every attach route runs on the bytes it was given, before anything
// is stored: the caller's own size and sha256, the type's magic bytes, a whole
// file, and (for images) a full decode. Returns the reason, or null if it's fine.
async function checkAttachBytes(bytes, contentType, meta) {
  if (meta.size != null && bytes.length !== meta.size) return `The file arrived as ${bytes.length} bytes but size says ${meta.size}, so it was cut off or changed on the way. Nothing was attached.`;
  if (meta.sha256 && sha256Hex(bytes) !== meta.sha256) return "The file's sha256 doesn't match the one given, so it was corrupted or changed on the way. Nothing was attached.";
  if (!ATTACH_TYPES[contentType].magic(bytes)) return `The bytes aren't a ${contentType} file. Nothing was attached.`;
  if (!COMPLETE[contentType](bytes)) return `The ${contentType} file is incomplete (truncated: its ending is missing), so it can't be shown. Nothing was attached.`;
  if (contentType.startsWith("image/")) {
    try { await imageResizer.verify(bytes, contentType); }
    catch (err) { return `The ${contentType} image can't be decoded (${String(err && err.message ? err.message : err).replace(/\s+/g, " ").slice(0, 120)}), so it is corrupt or cut off. Nothing was attached.`; }
  }
  return null;
}
// Takes an attachment's picture (the <p> the attach or capture put there, or a
// bare <img>) out of a description, leaving everything else.
function withoutImage(html, url) {
  const u = esc(url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const img = `<img[^>]*src="${u}"[^>]*>`;
  return String(html || "")
    .replace(new RegExp(`<p>\\s*${img}(?:\\s*<br\\s*/?>\\s*<em>[^<]*</em>)?\\s*</p>`, "g"), "")
    .replace(new RegExp(img, "g"), "");
}
// ── MCP tools (KB-MCP-1) ──────────────────────────────────────────────────
// One sentence, appended to every kanban_* tool description (so tools added
// later carry it too), saying which board is for what.
const KANBAN_SCOPE = "Staff Kanban is for staff tasks only: work a human staff member does. Agent work (product, docs, prototype and tooling changes, including for the Staff Kanban project itself) goes in the agent backlog with create_backlog_item. You can still create and assign staff tasks here.";
// h: { textResult, toolError, audit }
// The most stories one contract ticket can block, and the route that opens an
// interface on its project's Docs page.
const CONTRACT_MAX_BLOCKS = 50;
const interfaceDocsUrl = (projectId, interfaceId) => `https://backlog-tracker-e4ed2.web.app/#docs/${projectId}?interface=${interfaceId}`;

function kanbanTools(h) {
  const { textResult, toolError } = h;
  // Every call writes one mcpAuditLog row with the milliseconds it took, so a
  // slow tool shows up. A write tool's own audit detail rides on that row
  // (the wrapper at the end); called outside a wrapped run it writes its own.
  const timings = new WeakMap();
  const audit = (session, tool, detail) => {
    const t = timings.get(session);
    if (t) { Object.assign(t.detail, detail || {}); return Promise.resolve(); }
    return h.audit(session, tool, detail);
  };
  const tasks = () => db().collection(TASKS);
  const PERSON = { type: "string", description: "A member's email address, or \"me\" for yourself; kanban_list_people says who's who." };
  const KEY = { type: "string", description: "Ticket key, e.g. PH-36." };
  const normKey = (k) => { const n = core.keyNumber(String(k || "").trim().replace(/^ph\s*-?\s*/i, "PH-").replace(/^(\d+)$/, "PH-$1")); return n == null ? null : core.keyOf(n); };

  const settings = () => cached("settings", async () => {
    const s = await db().collection("kanbanSettings").doc("main").get();
    return core.normaliseSettings(s.exists ? s.data() : null);
  });
  // Releases, sprints and console projects (document snapshots), read once a minute.
  const releases = () => cached("releases", async () => (await db().collection("releases").get()).docs);
  const sprints = () => cached("sprints", async () => (await db().collection("kanbanSprints").get()).docs);
  const projects = () => cached("projects", async () => (await db().collection("projects").get()).docs);
  // The chosen current release, else the earliest one not yet live.
  const currentRelease = (s, relDocs) => core.currentReleaseId(s, relDocs.map((d) => ({ id: d.id, version: d.data().version, released: d.data().status === "live", order: d.data().order })));
  // The directory, plus the caller when they have no consoleUsers row (so no
  // directory entry yet).
  async function people(session) {
    const docs = await cached("directory", async () => (await db().collection("memberDirectory").get()).docs.map((d) => d.data() || {}));
    const list = docs.filter((m) => !m.disabled && !core.isAliasEmail(m.email));
    const have = new Set(list.map((m) => String(m.email || "").toLowerCase()));
    for (const email of [session && session.email]) {
      const e = String(email || "").toLowerCase();
      if (e && !have.has(e)) { have.add(e); list.push(directoryEntry(e, session && e === session.email ? { displayName: session.displayName } : {})); }
    }
    return list;
  }
  // Someone's short name: the admin's "Short name" in Kanban settings, else the
  // first word of their name. Agents get it as `name` (spelling, pronunciation).
  // The board shows, and every note and notification uses, fullOf.
  const fullOf = (p) => [p.firstName, p.lastName].map((x) => String(x || "").trim()).filter(Boolean).join(" ") || String(p.displayName || "").trim() || String(p.email).split("@")[0];
  const firstOf = (p, s) => String((s.firstNames || {})[p.email] || "").trim() || String(p.displayName || "").trim().split(/\s+/)[0] || String(p.email).split("@")[0];
  // ── Staff names and pronunciation (agents only) ──────────────────────────
  // staffPronunciations/{email} = { pronunciation, updatedBy, updatedAt } is
  // server-only (firestore.rules deny every client), so the board can never
  // show it; only these tools read and write it. The current members are
  // seeded by first name below, and a stored value wins over a seed.
  const NAME_RULE = "Always spell staff names as given here and say them as their pronunciation says, whenever you write or speak about a member (voice agents especially).";
  const fold = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().trim();
  const pronunciations = () => cached("pronunciations", async () => {
    const out = new Map();
    for (const d of (await db().collection("staffPronunciations").get()).docs) out.set(String(d.id).toLowerCase(), String((d.data() || {}).pronunciation || "").trim());
    return out;
  });
  async function pronunciationOf(p, s, stored) {
    const own = stored.get(core.canonicalEmail(p.email));
    if (own) return own;
    return SEED_PRONUNCIATIONS[fold(firstOf(p, s))] || null;
  }
  // Every member with the board's spelling, full name and pronunciation, and
  // those who still have no pronunciation (an agent asks the admin for them).
  async function staffNames(session) {
    const [ppl, s, stored] = await Promise.all([people(session), settings(), pronunciations()]);
    const staff = [];
    for (const p of ppl) staff.push({ email: p.email, name: firstOf(p, s), fullName: fullOf(p), pronunciation: await pronunciationOf(p, s, stored) });
    const needed = staff.filter((x) => !x.pronunciation).map((x) => ({ email: x.email, name: x.name }));
    const out = { staff, rule: NAME_RULE };
    if (needed.length) {
      out.pronunciationNeeded = needed;
      out.prompt = `No pronunciation is recorded for ${needed.map((x) => x.name).join(", ")}. Ask the admin how to say ${needed.length === 1 ? "this name" : "each name"}, then (as an admin) call kanban_set_staff_pronunciation with a plain-English sound-alike.`;
    }
    return out;
  }

  // "me" means the authenticated member.
  const meOr = (v, session) => (String(v || "").trim().toLowerCase() === "me" ? session.email : v);
  const resolveMe = (args, session) => {
    const out = Object.assign({}, args);
    for (const k of ["assignee", "reporter"]) if (k in out) out[k] = meOr(out[k], session);
    return out;
  };
  // email → the full name (first name, last name) the board shows. Callers
  // keep it in a variable called `first` from when it gave first names.
  // A comment's reactions (KB-MOD-3b), the kinds somebody has given: [{ kind, count, who: [{ email, name }] }].
  const reactionsOf = (reactions, name) => core.REACTIONS
    .map((r) => ({ kind: r.key, who: core.reactionPeople(reactions, r.key).map((email) => ({ email, name: name(email) })) }))
    .filter((r) => r.who.length).map(({ kind, who }) => ({ kind, count: who.length, who }));
  async function fullNamer() {
    const ppl = await people();
    const map = new Map(ppl.map((p) => [p.email, fullOf(p)]));
    return (e) => (e ? map.get(core.canonicalEmail(e)) || (e === "question-bank" ? "Answer Engine" : String(e).split("@")[0]) : "Unassigned");
  }
  // Tags people in a description (the `mention` argument of the create and update tools): each named member the
  // text doesn't already tag gets the chip the board's editor writes for an @mention, in a line at the end, so
  // the tag shows on the ticket and the notification trigger tells them (it reads the ticket's mentions).
  const MENTION_MAX = 20;
  async function tagPeople(html, emails, session) {
    const want = [...new Set((Array.isArray(emails) ? emails : []).map((e) => core.canonicalEmail(String(e || "").trim().toLowerCase())).filter(Boolean))];
    if (!want.length) return { html, tagged: [], errors: [] };
    if (want.length > MENTION_MAX) return { html, tagged: [], errors: [`mention is limited to ${MENTION_MAX} people`] };
    const members = new Set((await people(session)).map((p) => String(p.email || "").toLowerCase()));
    const unknown = want.filter((e) => !members.has(e));
    if (unknown.length) return { html, tagged: [], errors: [`mention: not a member: ${unknown.join(", ")} (kanban_list_people lists them)`] };
    const have = new Set(core.mentionsIn(html).map((e) => core.canonicalEmail(String(e).toLowerCase())));
    const tagged = want.filter((e) => !have.has(e));
    if (!tagged.length) return { html, tagged, errors: [] };
    const first = await fullNamer();
    const chips = tagged.map((e) => `<span class="kb-mention" data-user="${esc(e)}" data-name="${esc(first(e))}">@${esc(first(e))}</span>`);
    return { html: `${html}<p>${chips.join(" ")}</p>`, tagged, errors: [] };
  }
  const MENTION_ARG = { mention: { type: "array", items: { type: "string" }, maxItems: MENTION_MAX, description: "Emails of members to @tag in the description. Each is added to the end of the description as a mention and notified; someone the description already tags is not tagged or notified again." } };
  async function getTask(key) {
    const snap = await tasks().doc(key).get();
    return snap.exists ? Object.assign({ key }, snap.data()) : null;
  }
  function summary(t, first) {
    return {
      key: t.key, type: t.type, title: t.title, status: t.status, statusLabel: core.statusLabel(t.status, t.resolution),
      resolution: t.resolution || null, priority: t.priority || null, flagged: !!t.flagged,
      assignee: t.assignee || null, assigneeName: first(t.assignee), release: t.release || null, sprint: t.sprint || null, project: t.project || null,
      epic: t.epic || null, estimate: typeof t.estimate === "number" ? core.fmtH(t.estimate) : null,
      logged: t.logged ? core.fmtH(t.logged) : null, remaining: typeof t.estimate === "number" ? core.fmtH(core.remaining(t)) : null,
      due: t.due || null, labels: t.labels || [],
      criteriaTotal: core.cardOf(t).acTotal, criteriaDone: core.cardOf(t).acDone,
    };
  }
  // ── Page screenshots (kanban_capture_screenshot[s]) ──────────────────────
  const CAPTURE_PROPS = {
    url: { type: "string", description: "The page to capture: https, on an artifact domain (offline2online.github.io, rawcdn.githack.com), e.g. the artifact URL plus a hash route." },
    caption: { type: "string", description: "Optional caption shown under the image. Up to 300 characters." },
    width: { type: "integer", description: `Viewport width in px (${capture.LIMITS.width.min}–${capture.LIMITS.width.max}, default ${capture.LIMITS.width.def}).` },
    height: { type: "integer", description: `Viewport height in px (${capture.LIMITS.height.min}–${capture.LIMITS.height.max}, default ${capture.LIMITS.height.def}).` },
    fullPage: { type: "boolean", description: "Capture the whole page, not just the viewport (default true; clipped at 12000 px tall)." },
    selector: { type: "string", description: "Optional CSS selector: capture only that element (a chart card, a section) instead of the page. The board waits up to 8 s for it, scrolls it into view and crops to its bounding box; if nothing matches, the capture fails and nothing is attached. fullPage is ignored." },
    selectors: { type: "array", maxItems: capture.LIMITS.selectorsMax, items: { type: "string" }, description: `Optional list of up to ${capture.LIMITS.selectorsMax} CSS selectors captured into one image (the box around all of them, e.g. a side-by-side pair). All must match. Use instead of selector.` },
    padding: { type: "integer", description: `Pixels of margin around the selected element(s) (${capture.LIMITS.padding.min}–${capture.LIMITS.padding.max}, default ${capture.LIMITS.padding.def}). Only with selector(s).` },
    waitMs: { type: "integer", description: `Extra wait after load for a hash-route app to render, in ms (0–${capture.LIMITS.waitMs.max}, default ${capture.LIMITS.waitMs.def}).` },
  };
  const intIn = (v, lim) => (v === undefined || v === null ? lim.def : Number.isInteger(v) && v >= lim.min && v <= lim.max ? v : null);
  // One page onto one ticket. Never throws: → { ok: true, ... } or { ok: false, key, url, error }.
  async function captureOne(session, item, defaults) {
    const get = (f) => (item[f] !== undefined ? item[f] : (defaults || {})[f]);
    const key = normKey(item.key);
    const url = String(item.url || "").trim();
    const fail = (error) => ({ ok: false, key: key || String(item.key || ""), url, error });
    if (!key) return fail("Not a ticket key.");
    const chk = capture.checkUrl(url);
    if (!chk.ok) return fail(chk.error);
    const width = intIn(get("width"), capture.LIMITS.width), height = intIn(get("height"), capture.LIMITS.height), waitMs = intIn(get("waitMs"), capture.LIMITS.waitMs);
    if (width == null) return fail(`width must be a whole number from ${capture.LIMITS.width.min} to ${capture.LIMITS.width.max}.`);
    if (height == null) return fail(`height must be a whole number from ${capture.LIMITS.height.min} to ${capture.LIMITS.height.max}.`);
    if (waitMs == null) return fail(`waitMs must be a whole number from ${capture.LIMITS.waitMs.min} to ${capture.LIMITS.waitMs.max}.`);
    const padding = intIn(get("padding"), capture.LIMITS.padding);
    if (padding == null) return fail(`padding must be a whole number from ${capture.LIMITS.padding.min} to ${capture.LIMITS.padding.max}.`);
    // A pair that sets its own selector(s) uses them; otherwise the call's defaults apply.
    const own = item.selector !== undefined || item.selectors !== undefined;
    const src = own ? item : (defaults || {});
    const sel1 = src.selector, selN = src.selectors;
    if (sel1 !== undefined && sel1 !== null && typeof sel1 !== "string") return fail("selector must be a string.");
    if (selN !== undefined && selN !== null && !Array.isArray(selN)) return fail("selectors must be a list of strings.");
    const selectors = [];
    if (typeof sel1 === "string" && sel1.trim()) selectors.push(sel1);
    if (Array.isArray(selN)) selectors.push(...selN);
    if (selectors.length > capture.LIMITS.selectorsMax) return fail(`At most ${capture.LIMITS.selectorsMax} selectors in one image.`);
    for (let i = 0; i < selectors.length; i++) {
      const sv = selectors[i];
      if (typeof sv !== "string" || !sv.trim()) return fail("Each selector must be a non-empty string.");
      if (sv.length > capture.LIMITS.selectorMaxLen || /[\u0000-\u001f\u007f]/.test(sv)) return fail(`A selector is limited to ${capture.LIMITS.selectorMaxLen} characters, with no control characters.`);
      selectors[i] = sv.trim();
    }
    const caption = String(get("caption") || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    if (caption.length > 300) return fail("A caption is limited to 300 characters.");
    const cur = await getTask(key);
    if (!cur) return fail(`No ticket ${item.key}.`);
    const name = capture.captureName(key);
    // A refresh replaces this ticket's earlier capture, so it doesn't count toward the 50.
    if ((cur.attachments || []).filter((a) => a.name !== name).length >= ATTACH_MAX_PER_TICKET) return fail(`${key} already has ${ATTACH_MAX_PER_TICKET} attachments, the most a ticket holds.`);
    let shot;
    try {
      shot = await capture.renderer.render({ url: chk.url, width, height, fullPage: get("fullPage") !== false, waitMs, selectors, padding });
    } catch (err) {
      if (err && (err.code === "no-browser" || err.code === "no-element")) return fail(err.message);
      logger.warn("kanban capture failed", { key, url: chk.url, error: String(err && err.message ? err.message : err) });
      return fail(`The page couldn't be rendered: ${String(err && err.message ? err.message : err).replace(/\s+/g, " ").slice(0, 200)}`);
    }
    const bad = capture.judge(chk.url, shot);
    if (bad) return fail(bad);
    if (!ATTACH_TYPES["image/png"].magic(shot.png)) return fail("The browser's image wasn't a valid png.");
    if (!(await takeAttachSlot(session.email))) return fail(`Limit reached: ${ATTACH_PER_HOUR} files an hour per member. Try again later.`);
    let bytes = shot.png, resized = false;
    try { const r = await imageResizer.resize(bytes, "image/png"); bytes = r.buf; resized = r.resized; }
    catch (err) { return fail("The screenshot couldn't be read."); }
    if (bytes.length > ATTACH_MAX_BYTES) return fail(`The screenshot is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is 5 MB. Try fullPage: false or a smaller viewport.`);
    const path = `kanban/${key}/${Date.now()}-${name}`;
    const token = crypto.randomUUID();
    const bucket = h.bucket ? h.bucket() : require("firebase-admin/storage").getStorage().bucket(BUCKET);
    await bucket.file(path).save(bytes, { contentType: "image/png", metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
    const imgUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    const entry = { name, url: imgUrl, path, contentType: "image/png", size: bytes.length };
    if (caption) entry.caption = caption;
    const ref = tasks().doc(key);
    const replaced = [];
    const count = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const t = Object.assign({ key }, snap.data());
      replaced.length = 0;
      const kept = (t.attachments || []).filter((a) => { if (a.name === name) { replaced.push(a); return false; } return true; });
      const attachments = kept.concat([entry]);
      const description = capture.placeScreenshot(t.description || "", capture.imageParagraph(imgUrl, caption, name));
      const patch = Object.assign({ attachments, description }, derived(Object.assign({}, t, { description })), stamp(session.email));
      tx.update(ref, patch);
      putCard(tx, key, Object.assign({}, t, patch), session.email);
      activity(tx, key, session.email, [`captured ${name} from ${chk.url.slice(0, 200)}`]);
      return attachments.length;
    });
    if (count == null) return fail(`No ticket ${item.key}.`);
    for (const old of replaced) { try { if (ownsFile(key, old.path)) await bucket.file(old.path).delete(); } catch (err) { /* best effort: the file is no longer linked */ } }
    return { ok: true, key, url: chk.url, name, imageUrl: imgUrl, path, size: bytes.length, downscaled: resized, caption: caption || null, selectors: selectors.length ? selectors : undefined, inline: true, replacedEarlierCapture: replaced.length > 0, warnings: shot.warnings || [], attachments: count };
  }

  const board = async () => db().collection(await boardCollection());
  const SUB_LIMIT = 100; // comments and activity lines kanban_get_task returns (the newest)
  const EPIC_CHILDREN = 500;
  // The next rank in a column is the highest there plus 10: one query on the
  // column's status+rank index, never a read of the column. An index still building falls back to the
  // column read.
  async function nextRank(status) {
    let top = 0;
    try {
      const snap = await tasks().where("status", "==", status).orderBy("rank", "desc").limit(1).get();
      top = snap.docs.length ? snap.docs[0].data().rank || 0 : 0;
    } catch (err) {
      if (!indexMissing(err)) throw err;
      const col = await tasks().where("status", "==", status).get();
      top = col.docs.reduce((m, d) => Math.max(m, d.data().rank || 0), 0);
    }
    return top + 10;
  }
  // Who last moved a ticket to Ready for Testing (KB-BOARD-5a): the newest log lines, or all of them when the move is further back.
  async function movedToTestingBy(key) {
    const log = tasks().doc(key).collection("activity").orderBy("at", "desc");
    const read = async (q) => core.sentToTestingBy((await q.get()).docs.map((d) => { const x = d.data(); return { who: x.who, text: x.text, at: x.at && x.at.toDate ? x.at.toDate() : x.at }; }));
    const who = await read(log.limit(SUB_LIMIT));
    return who === undefined ? read(log) : who;
  }
  // What a list may read in one call, by document id; the answer carries a cursor for the rest.
  const LIST_PAGE = 500;
  const DONE_RECENT = 300;
  // Loads what a filter needs, pushing the filters into the query (equality and
  // array-contains merge single-field indexes, so none needs a composite index):
  // a release's tickets, else the closed ones for a done status, else the open
  // ones. It reads the board's cards; a text search reads the tickets (the
  // search tokens, then the description in memory). Answers
  // { list, truncated, nextCursor }. An index still building falls back to
  // the read made before filters were pushed down.
  async function loadTasks(f, { cursor = "", pages = 1 } = {}) {
    try {
      return await loadPushed(f, cursor, pages);
    } catch (err) {
      if (!indexMissing(err)) throw err;
      return { list: await loadAllOpen(f), truncated: false, nextCursor: null };
    }
  }
  const isDone = (st) => st === "done" || (st || "").startsWith("done:");
  async function loadPushed(f, cursor, pages) {
    const useTasks = !!f.search;
    const src = useTasks ? tasks() : await board();
    let q = src;
    const eq = (field, v) => { q = q.where(field, "==", v); };
    if (f.release) eq("release", f.release);
    else if (isDone(f.status)) eq("open", false);
    else eq("open", true);
    if (f.project) eq("project", f.project);
    if (f.assignee && f.assignee !== "none") eq("assignee", f.assignee);
    if (f.type) eq("type", f.type);
    if (f.priority) eq("priority", f.priority);
    if (f.sprint) eq("sprint", f.sprint);
    if (f.flagged) eq("flagged", true);
    if (f.status && !isDone(f.status)) eq("status", f.status);
    // One array-contains per query: the search token, else the label.
    const token = f.search ? core.queryToken(f.search) : "";
    if (token) q = q.where("searchTokens", "array-contains", token);
    else if (f.label) q = q.where("labels", "array-contains", f.label);
    // The most recent closed tickets, newest first, when no release names them.
    if (isDone(f.status) && !f.release && !f.search) {
      const snap = await q.orderBy("closedAt", "desc").limit(DONE_RECENT).get();
      return { list: snap.docs.map((d) => Object.assign({ key: d.id }, d.data())), truncated: false, nextCursor: null };
    }
    const list = [];
    let after = cursor || "";
    for (let i = 0; i < pages; i++) {
      let page = q.orderBy(FieldPath.documentId());
      if (after) page = page.startAfter(after);
      const snap = await page.limit(LIST_PAGE + 1).get();
      const docs = snap.docs.slice(0, LIST_PAGE);
      docs.forEach((d) => list.push(Object.assign({ key: d.id }, d.data())));
      if (snap.docs.length <= LIST_PAGE) return { list, truncated: false, nextCursor: null };
      after = docs[docs.length - 1].id;
    }
    return { list, truncated: true, nextCursor: after };
  }
  // The read made before filters were pushed down: every open ticket, plus a release's.
  async function loadAllOpen(f) {
    const src = f.search ? tasks() : await board();
    const scoped = (q) => (f.project ? q.where("project", "==", f.project) : q);
    const open = await scoped(src.where("open", "==", true)).get();
    const map = new Map(open.docs.map((d) => [d.id, Object.assign({ key: d.id }, d.data())]));
    if (f.release) (await scoped(src.where("release", "==", f.release)).get()).docs.forEach((d) => map.set(d.id, Object.assign({ key: d.id }, d.data())));
    if (isDone(f.status)) {
      (await scoped(src).orderBy("closedAt", "desc").limit(DONE_RECENT).get()).docs.forEach((d) => map.set(d.id, Object.assign({ key: d.id }, d.data())));
    }
    return [...map.values()];
  }
  // Writes a ticket's card with the ticket (same batch or transaction).
  const putCard = (w, key, t, email, closedAt) => w.set(db().collection(CARDS).doc(key), cardData(Object.assign({}, t, { key }), email, closedAt));
  // Per-member hourly allowance, kept in Firestore so every instance shares it.
  // Takes n at once; nothing is taken when the window would go over max.
  // Answers { ok, left } (left: what the window still allows).
  async function takeSlots(collection, email, n, max) {
    const ref = db().collection(collection).doc(String(email).toLowerCase());
    return db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.exists ? snap.data() : {};
      const now = Date.now();
      const fresh = typeof d.windowStart === "number" && now - d.windowStart < 3600000;
      const count = fresh ? d.count || 0 : 0;
      if (count + n > max) return { ok: false, left: Math.max(0, max - count) };
      tx.set(ref, { windowStart: fresh ? d.windowStart : now, count: count + n });
      return { ok: true, left: max - count - n };
    });
  }
  const takeAttachSlot = async (email) => (await takeSlots("kanbanAttachLimits", email, 1, ATTACH_PER_HOUR)).ok;
  // Shrinks, stores under kanban/{key}/ and records one attachment (and, when
  // asked, its picture in the description) in a single transaction.
  async function storeAttachment({ key, session, name, contentType, bytes, caption, inline }) {
    let resized = false;
    if (contentType.startsWith("image/")) {
      try { const r = await imageResizer.resize(bytes, contentType); bytes = r.buf; resized = r.resized; }
      catch (err) { return { error: "That image couldn't be read. Nothing was attached." }; }
    }
    const path = `kanban/${key}/${Date.now()}-${crypto.randomBytes(3).toString("hex")}-${safeFileName(name, ATTACH_TYPES[contentType].ext)}`;
    const token = crypto.randomUUID();
    const bucket = h.bucket ? h.bucket() : require("firebase-admin/storage").getStorage().bucket(BUCKET);
    await bucket.file(path).save(bytes, { contentType, metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    const entry = { name, url, path, contentType, size: bytes.length };
    if (caption) entry.caption = caption;
    const ref = tasks().doc(key);
    const count = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const t = Object.assign({ key }, snap.data());
      const attachments = (t.attachments || []).concat([entry]);
      const patch = Object.assign({ attachments }, stamp(session.email));
      if (inline) {
        patch.description = (t.description || "") + `<p><img src="${esc(url)}" alt="${esc(caption || name)}">${caption ? `<br><em>${esc(caption)}</em>` : ""}</p>`;
        Object.assign(patch, derived(Object.assign({}, t, { description: patch.description })));
      }
      tx.update(ref, patch);
      putCard(tx, key, Object.assign({}, t, patch), session.email);
      activity(tx, key, session.email, [`attached ${name} over MCP`]);
      return attachments.length;
    });
    if (count == null) { try { await bucket.file(path).delete(); } catch (e) { /* unlinked anyway */ } return { error: `No ticket ${key}.` }; }
    return { size: bytes.length, out: { name, url, path, contentType, size: bytes.length, downscaled: resized, inline: !!inline, attachments: count } };
  }
  const stamp = (email) => ({ updatedAt: FieldValue.serverTimestamp(), updatedBy: email });
  const activity = (batch, key, email, texts) => {
    for (const text of texts) if (text) batch.set(tasks().doc(key).collection("activity").doc(), { who: email, text: String(text).slice(0, 500), at: FieldValue.serverTimestamp() });
  };
  const shortenedNote = (said, key) => (said.shortened ? { shortened: true, comment: said.text, note: `The comment was over 2 lines or 160 characters. The thread shows this short version; the full text is in the ticket's agent context (get_ticket_context, itemId ${key}, history: true).` } : {});
  const asHtml = (text) => {
    const s = String(text || "");
    if (/<\/?(p|div|ul|ol|li|br|h[1-6]|strong|em|a)\b/i.test(s)) return s;
    return s.split(/\n{2,}/).filter(Boolean).map((p) => "<p>" + p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>") + "</p>").join("");
  };
  const WRITABLE = {
    title: { type: "string" }, description: { type: "string", description: "Plain text or HTML." },
    type: { type: "string", enum: ["task", "bug", "epic"] }, priority: { type: "string", enum: ["highest", "high", "medium", "low", "lowest", ""] },
    assignee: PERSON, reporter: PERSON, release: { type: "string", description: "A console release id (kanban_list_people returns them too)." },
    sprint: { type: "string" }, project: { type: "string", description: "A console project (id or name) the ticket belongs to; empty clears it. kanban_list_people lists them." },
    estimate: { type: ["string", "number"], description: "A duration like 10m, 45 min, 1h 30m, 1.5h or 1d 4h (1d = 8h), or a bare number of hours (0.25 = 15m). Kept to the minute; shown as 10m, 1h 30m." },
    logged: { type: ["string", "number"], description: "Time logged: a duration like 15m or 1h 30m, or a bare number of hours. Kept to the minute." }, due: { type: "string", description: "YYYY-MM-DD" },
    labels: { type: "array", items: { type: "string" } }, epic: { type: "string", description: "Parent ticket key (an epic, or a task or subtask: tickets nest at most four levels, Epic > Task > Subtask > Sub-subtask), or empty." },
    links: { type: "array", description: "Linked tickets, stored on both. key is a PH key, or (blocks / is blocked by only) an Agent Board ticket id: a ticket blocked by an open ticket is locked out of In Progress and later columns until it is delivered (an Agent Board ticket Merged to Main, a Staff Kanban ticket Completed).", items: { type: "object", properties: { type: { type: "string", enum: core.LINK_TYPES }, key: { type: "string", description: "PH-12, or a 20-character Agent Board ticket id." } }, required: ["type", "key"] } },
    flagged: { type: "boolean" },
    acceptanceCriteria: {
      type: "array", maxItems: core.AC_MAX_ITEMS,
      description: `The ticket's acceptance-criteria checklist (up to ${core.AC_MAX_ITEMS} items of at most ${core.AC_MAX_TEXT} characters): strings, or {text, done}. On an update it replaces the whole list (an item with unchanged text keeps its id and state unless you give done); to tick items without resending the list use kanban_check_criteria. An empty list clears it.`,
      items: { anyOf: [{ type: "string", maxLength: core.AC_MAX_TEXT }, { type: "object", properties: { text: { type: "string", maxLength: core.AC_MAX_TEXT }, done: { type: "boolean" } }, required: ["text"] }] },
    },
  };
  // ── Ticket hierarchy (KB-TASK-14) ──────────────────────────────────────
  // A ticket's parents and the tickets under it, read on demand: up() walks
  // the parents of a key, down() reads every level under it (four at most).
  function family() {
    const known = new Map(), kids = new Map();
    const get = (k) => known.get(k) || null;
    const childrenOf = (k) => kids.get(k) || [];
    const load = async (k) => { if (!known.has(k)) known.set(k, await getTask(k)); return known.get(k); };
    async function loadKids(k) {
      if (kids.has(k)) return kids.get(k);
      const snap = await tasks().where("epic", "==", k).limit(EPIC_CHILDREN).get();
      const list = snap.docs.map((d) => Object.assign({ key: d.id }, d.data())).filter((t) => t.type !== "epic");
      kids.set(k, list);
      for (const t of list) if (!known.has(t.key)) known.set(t.key, t);
      return list;
    }
    async function up(k) {
      const seen = new Set();
      for (let p = k; p && !seen.has(p) && seen.size < 10;) { seen.add(p); const t = await load(p); p = t && t.type !== "epic" ? t.epic : ""; }
    }
    async function down(k) {
      let layer = [k];
      for (let i = 0; i < core.MAX_LEVELS && layer.length; i++) {
        const next = [];
        for (const x of layer) for (const c of await loadKids(x)) next.push(c.key);
        layer = next;
      }
    }
    return { known, get, childrenOf, up, down };
  }
  // Why parentKey can't be the parent of `self` ({key, type}; key "" for a new ticket), else null.
  async function checkEpic(epicKey, self) {
    if (!epicKey) return null;
    const f = family();
    await f.up(epicKey);
    const me = Object.assign({ key: "", type: "task" }, self || {});
    if (me.key) { await f.up(me.key); await f.down(me.key); }
    return core.parentProblem(me, epicKey, f.get, f.childrenOf);
  }
  // A ticket's level (1 = top) from its stored parents; `t`, when given, is
  // the ticket already read (only its parents are read then).
  async function levelOfKey(key, t) {
    const f = family();
    if (t) { f.known.set(key, t); if (t.epic && t.type !== "epic") await f.up(t.epic); } else await f.up(key);
    return f.get(key) ? core.levelOf(f.get(key), f.get) : 1;
  }
  // Parent automation: after ticket t (as now stored) changed status, each
  // parent still before testing whose children are all done moves to Ready
  // for Testing, and its parent in turn. Returns the keys moved; a locked
  // parent (KB-TASK-5b: an open blocker on either board) is not moved, is
  // given an activity line saying why, and is listed in `locked` when passed.
  async function advanceParents(t, session, first, locked) {
    if (!t || !t.epic || t.type === "epic") return [];
    const f = family();
    f.known.set(t.key, t);
    await f.up(t.epic);
    for (const k of core.ancestorsOf(t, f.get)) await f.down(k);
    const out = [];
    for (const pk of core.parentsToAdvance(t, f.get, f.childrenOf)) {
      const p = f.get(pk);
      const ch = p && core.statusChange(p, "ready-for-testing", { firstName: first });
      if (!ch) continue;
      if (core.moveRefusal(Object.assign({}, p, { key: pk }), "ready-for-testing", null, await kanbanDeps.lockFor(p))) {
        const b = db().batch();
        activity(b, pk, session.email, ["all its child tickets are done, but it stays put: it is locked until its blocker is delivered"]);
        await b.commit();
        if (Array.isArray(locked)) locked.push(pk);
        continue;
      }
      const patch = Object.assign({}, ch.patch, { rank: await nextRank("ready-for-testing") }, stamp(session.email), { closedAt: FieldValue.delete() });
      const b = db().batch();
      b.update(tasks().doc(pk), patch);
      const moved = Object.assign({}, p, patch); delete moved.closedAt;
      putCard(b, pk, moved, session.email);
      activity(b, pk, session.email, [`${ch.activity} · all its child tickets are done`]);
      await b.commit();
      out.push(pk);
    }
    return out;
  }

  // Everything a write names that must exist, checked together so an agent
  // sees every problem at once: people are console members, a release is an
  // id, name or version of a real one (v.release is rewritten to its id),
  // the epic is an epic. Returns the messages.
  async function checkRefs(v, selfKey, session) {
    const errs = [];
    const named = ["assignee", "reporter"].filter((k) => v[k]);
    if (named.length) {
      const members = new Set((await people(session)).map((p) => p.email));
      for (const k of named) if (!members.has(v[k])) errs.push(`${k} ${v[k]} isn't a member of the console; kanban_list_people lists who's who`);
    }
    if (v.release) {
      const rel = await releases();
      const want = String(v.release).trim().toLowerCase();
      const hit = rel.find((d) => d.id === v.release) || rel.find((d) => [d.data().name, d.data().version].some((x) => x != null && String(x).trim().toLowerCase() === want));
      if (hit) v.release = hit.id; else errs.push(`release ${v.release} isn't a release (an id, name or version; kanban_list_people lists them)`);
    }
    if (v.project) {
      const hit = await findProject(v.project);
      if (hit) v.project = hit.id; else errs.push(`project ${v.project} isn't a project (an id or name; kanban_list_people lists them)`);
    }
    const e = await checkEpic(v.epic, { key: selfKey || "", type: v.type === "epic" ? "epic" : "task" });
    if (e) errs.push(e);
    return errs;
  }
  // A console project by id or (case-insensitively) name: { id, name }, else null.
  async function findProject(ref) {
    const want = String(ref).trim().toLowerCase();
    const all = await projects();
    const byId = all.find((d) => d.id === String(ref).trim());
    if (byId) return { id: byId.id, name: byId.data().name || byId.id };
    const hit = all.find((d) => d.data().name != null && String(d.data().name).trim().toLowerCase() === want);
    return hit ? { id: hit.id, name: hit.data().name } : null;
  }
  // Links are stored on both tickets (KB-TASK-5): "A blocks B" is {blocks, B}
  // on A and {is blocked by, A} on B, written in one batch, so reading a ticket
  // never reads another. Links to nowhere, or to the ticket itself, are refused.
  // An Agent Board ticket id (blocks / is blocked by only, yrjTyVBTfy09asCsoxqN)
  // must name a ticket on the Agent Board; its side is written by the server
  // (functions/kanban-deps.js), never in the caller's batch.
  async function checkLinks(links, selfKey) {
    const errs = [];
    for (const l of links || []) {
      if (l.key === selfKey) errs.push(`${selfKey} can't be linked to itself`);
      else if (core.isAgentId(l.key)) { if (!(await db().collection("backlogItems").doc(l.key).get()).exists) errs.push(`link ${l.type} ${l.key}: no such Agent Board ticket`); }
      else if (!(await tasks().doc(l.key).get()).exists) errs.push(`link ${l.type} ${l.key}: no such ticket`);
    }
    return errs;
  }
  // The other side of every link added or removed, in the caller's batch.
  // Returns the number of other tickets written.
  function linkOps(b, key, before, after, email) {
    const { added, removed } = core.linkChanges(before, after);
    for (const [list, add] of [[added, true], [removed, false]]) {
      for (const l of list) {
        if (l.key === key || core.isAgentId(l.key)) continue;
        const inv = core.inverseOf(key, l);
        b.update(tasks().doc(l.key), Object.assign({ links: add ? FieldValue.arrayUnion(inv) : FieldValue.arrayRemove(inv) }, stamp(email)));
        activity(b, l.key, email, [`${add ? "linked" : "unlinked"}: ${inv.type} ${key}`]);
      }
    }
  }
  // One line per notification, the way the bell words it.
  const describe = (n, first) => {
    const who = first(n.from), what = `${n.taskKey}${n.taskTitle ? " " + n.taskTitle : ""}`;
    switch (n.kind) {
      case "assigned": return `${who} assigned ${what} to you`;
      case "testing": return `${who} handed ${what} to you for testing`;
      case "returned": return `${who} returned ${what} to you from testing`;
      case "commented": return `${who} commented on ${what}`;
      case "closed": return `${who} closed ${what}`;
      case "mention": return `${who} mentioned you ${n.via === "comment" ? "in a comment on" : "on"} ${what}`;
      case "comment": return `${who} mentioned you in a comment on ${what}`;
      case "unlocked": return n.text || `${what} is ready to start: its blocker was delivered`;
      default: return `${who} mentioned you on ${what}`;
    }
  };

  const tools = [
    {
      name: "kanban_list_people",
      description: "Staff Kanban: who's on the board (email, short name, the full name the board shows, and pronunciation), the releases, sprints and console projects tickets can belong to, and the current release.",
      scope: "board.read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run(args, session) {
        const [ppl, s, relDocs, sprDocs, prjDocs, names] = await Promise.all([people(session), settings(), releases(), sprints(), projects(), staffNames(session)]);
        const rel = { docs: relDocs }, spr = { docs: sprDocs }, prj = { docs: prjDocs };
        const pron = new Map(names.staff.map((x) => [x.email, x.pronunciation]));
        return textResult({
          people: ppl.map((p) => ({ email: p.email, name: firstOf(p, s), fullName: fullOf(p), pronunciation: pron.get(p.email) || null })),
          nameRule: NAME_RULE,
          ...(names.pronunciationNeeded ? { pronunciationNeeded: names.pronunciationNeeded, prompt: names.prompt } : {}),
          releases: rel.docs.map((d) => ({ id: d.id, name: d.data().name, version: d.data().version || null, live: d.data().status === "live", date: s.releaseDates[d.id] || null })),
          sprints: spr.docs.map((d) => ({ id: d.id, name: d.data().name, start: d.data().start || null, end: d.data().end || null })),
          projects: prj.docs.filter((d) => !d.data().archived).map((d) => ({ id: d.id, name: d.data().name || d.id })),
          currentRelease: currentRelease(s, rel.docs) || null,
          statuses: core.STATUSES.map((x) => x.key), resolutions: core.RESOLUTIONS.map((x) => x.key),
        });
      },
    },
    {
      name: "kanban_get_staff_names",
      description: "Staff Kanban: every member's correct spelling (their short name), the full name the board shows, and pronunciation. Use these spellings and pronunciations whenever you write or speak about staff; voice agents say names as the pronunciation says. The pronunciation is for agents only and is never shown on the board. Members with none recorded are listed under pronunciationNeeded with a prompt to ask the admin.",
      scope: "board.read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run(args, session) { return textResult(await staffNames(session)); },
    },
    {
      name: "kanban_set_staff_pronunciation",
      description: "Staff Kanban (admin only): record how a member's name is said, as a plain-English sound-alike (for example 'Said \"Zui\"'). Agents read it through kanban_get_staff_names and kanban_list_people; it is never shown on the board. Call it when a new member appears under pronunciationNeeded, after asking the admin. An empty pronunciation removes the stored one.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { person: PERSON, pronunciation: { type: "string", description: "A sound-alike, at most 120 characters; empty removes it." } }, required: ["person", "pronunciation"], additionalProperties: false },
      async run(args, session) {
        if (session.role !== "admin") return toolError("Only an admin can record how a name is said.");
        const email = core.canonicalEmail(meOr(args.person, session));
        const [ppl, s] = await Promise.all([people(session), settings()]);
        const hit = ppl.find((p) => core.canonicalEmail(p.email) === email);
        if (!hit) return toolError(`${args.person} isn't a member of the console; kanban_list_people says who's who`);
        const text = String(args.pronunciation == null ? "" : args.pronunciation).trim();
        if (text.length > 120) return toolError("A pronunciation is at most 120 characters.");
        const ref = db().collection("staffPronunciations").doc(email);
        if (text) await ref.set({ pronunciation: text, updatedBy: session.email, updatedAt: FieldValue.serverTimestamp() });
        else await ref.delete();
        clearCaches("pronunciations");
        await audit(session, "kanban_set_staff_pronunciation", { person: email, cleared: !text });
        return textResult({ email, name: firstOf(hit, s), pronunciation: text || null, note: text ? "Saved. Agents see it; the board does not." : "Removed." });
      },
    },
    {
      name: "kanban_list_tasks",
      description: "Staff Kanban: tickets matching the board's filters (summaries; kanban_get_task for one in full). Without a release or status it covers every open ticket; a release adds its closed ones, and status done / done:completed / done:withdrawn covers the 300 most recently closed. Filters are applied in the query; at most 500 tickets are read per call, and when there are more the answer says truncated and gives nextCursor to pass as cursor.",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: {
          assignee: { type: "string", description: "An email, \"me\", or \"none\" for unassigned." },
          release: { type: "string" }, project: { type: "string", description: "A console project, by id or name." },
          status: { type: "string", description: "A status key, or done:completed / done:withdrawn." },
          type: { type: "string", enum: ["task", "bug", "epic"] }, priority: { type: "string" }, sprint: { type: "string" }, label: { type: "string" },
          flagged: { type: "boolean" }, search: { type: "string", description: "Words in the key, title, description or labels." },
          limit: { type: "integer", minimum: 1, maximum: 200 },
          cursor: { type: "string", description: "nextCursor from the previous answer, to read the next 500 tickets." },
        },
        additionalProperties: false,
      },
      async run(args, session) {
        const f = { ...args };
        if (f.project) {
          const hit = await findProject(f.project);
          if (!hit) return toolError(`project ${f.project} isn't a project (an id or name; kanban_list_people lists them)`);
          f.project = hit.id;
        }
        const who = f.assignee === "me" ? session.email : f.assignee;
        const loaded = await loadTasks(Object.assign({}, f, { assignee: who }), { cursor: typeof args.cursor === "string" ? args.cursor : "" });
        const list = core.filterTasks(loaded.list, { assignees: who ? [who] : [], release: f.release || "", type: f.type || "", priority: f.priority || "", sprint: f.sprint || "", project: f.project || "", label: f.label || "", flagged: !!f.flagged, status: f.status || "", q: f.search || "" });
        list.sort((a, b) => core.STATUS_KEYS.indexOf(a.status) - core.STATUS_KEYS.indexOf(b.status) || (a.rank || 0) - (b.rank || 0));
        const first = await fullNamer();
        const n = Math.min(args.limit || 100, 200);
        return textResult({ matched: list.length, returned: Math.min(n, list.length), truncated: loaded.truncated, nextCursor: loaded.nextCursor, tasks: list.slice(0, n).map((t) => summary(t, first)) });
      },
    },
    {
      name: "kanban_get_task",
      description: "Staff Kanban: one ticket in full — standing (where it stands, in one or two lines), description (plain text and descriptionHtml), every field, links (stored on both tickets: blocks / is blocked by, relates to, duplicates / is duplicated by), attachments, reactions (the ticket's own) and comments (each with its reactions: kind like, rocket, lightning for a fast turnaround, speech for great communication or lightbulb for improved beyond the ask, count, and who gave it), passRating (how its latest pass was rated: pass, like or rocket) and the activity log. A ticket sent to agents also has agentRollup: x of y built and, for each linked agent ticket, its Agent Board column, owner, blocked state and last failure reason (null when it has none). dependencies lists every blocks / is blocked by link (Staff Kanban or Agent Board) with its board, column and whether it is delivered; locked is true while an open blocker holds it out of In Progress and later columns. A comment marked shortened has its full text in the ticket's agent context: get_ticket_context with the key as itemId, which is also where an agent starts work on the ticket.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { key: KEY }, required: ["key"], additionalProperties: false },
      async run(args) {
        const key = normKey(args.key);
        const t = key && await getTask(key);
        if (!t) return toolError(`No ticket ${args.key}.`);
        // The newest 100 of each, and how many were left out.
        const newest = (sub) => tasks().doc(key).collection(sub).orderBy("at", "desc").limit(SUB_LIMIT).get();
        const total = async (sub) => (await tasks().doc(key).collection(sub).count().get()).data().count;
        const [cs, act, nCs, nAct, first] = await Promise.all([newest("comments"), newest("activity"), total("comments"), total("activity"), fullNamer()]);
        const iso = (v) => (v && v.toDate ? v.toDate().toISOString() : v instanceof Date ? v.toISOString() : v || null);
        const kidDocs = (await (await board()).where("epic", "==", key).limit(EPIC_CHILDREN + 1).get()).docs.filter((d) => d.data().type !== "epic");
        const level = await levelOfKey(key, t);
        const kids = kidDocs ? kidDocs.slice(0, EPIC_CHILDREN).map((d) => ({ key: d.id, title: d.data().title, status: core.statusLabel(d.data().status, d.data().resolution) })) : undefined;
        const project = t.project ? await findProject(t.project) : null;
        let linked = null;
        if (t.interfaceId) {
          const snap = await db().collection("interfaces").doc(String(t.interfaceId)).get();
          if (snap.exists) linked = { id: snap.id, name: snap.data().name || "", docsUrl: interfaceDocsUrl(t.project || (snap.data().projectIds || [])[0] || "", snap.id) };
        }
        // The agent status roll-up (YXmH8Ps10jL63duvdscx): each linked agent
        // ticket's column, owner, blocked state and last failure reason, for
        // any member who can read the ticket. Null when it has none.
        const agentLinked = (Array.isArray(t.agentTickets) ? t.agentTickets : []).filter((x) => x && typeof x.id === "string" && x.id).slice(0, 50);
        let agentRollup = null;
        if (agentLinked.length) {
          const snaps = await Promise.all(agentLinked.map((x) => db().collection("backlogItems").doc(x.id).get()));
          const found = new Map(snaps.map((d, i) => [agentLinked[i].id, d.exists ? d.data() : null]));
          const sum = core.agentRollupSummary(agentLinked, (id) => found.get(id));
          const projNames = new Map((await projects()).map((d) => [d.id, d.data().name || d.id]));
          agentRollup = {
            total: sum.total, done: sum.done, linked: sum.linked, allBuilt: sum.allBuilt,
            tickets: sum.tickets.map((r) => ({
              id: r.id, projectId: r.projectId, projectName: r.projectId ? projNames.get(r.projectId) || null : null,
              title: r.title, status: r.status, column: r.column, built: r.built, removed: r.removed,
              owner: r.owner, ownerName: r.owner ? first(r.owner) : null,
              blocked: r.blocked, lastFailureReason: r.lastFailure,
            })),
          };
        }
        // Cross-board dependencies (yrjTyVBTfy09asCsoxqN): every blocks / is
        // blocked by link with its board, column and whether it is delivered.
        const rows = await kanbanDeps.dependencyRows(t);
        const lock = core.lockOf(rows.waiting, t.lockOverride);
        const depRow = (direction) => (r) => ({ direction, board: r.board, key: r.key, title: r.title, column: r.column, delivered: r.delivered, open: !r.closed });
        const dependencies = [...rows.waiting.map(depRow("is blocked by")), ...rows.blocks.map(depRow("blocks"))];
        return textResult(Object.assign(summary(t, first), {
          standing: core.kanbanStanding(t, { name: first, lock }),
          projectName: project ? project.name : null, interface: linked,
          reactions: reactionsOf(t.reactions, first), passRating: t.passRating ? core.normPassRating(t.passRating) : null,
          dependencies, locked: lock.locked, lockOverride: core.cleanLockOverride(t.lockOverride),
          description: t.descriptionText || core.htmlToText(t.description || ""), descriptionHtml: t.description || "", reporter: t.reporter || null, previousAssignee: t.previousAssignee || null,
          acceptanceCriteria: core.decodeCriteria(t.acceptanceCriteria),
          links: (t.links || []).map((l) => ({ type: l.type, key: l.key })), attachments: (t.attachments || []).map((a) => ({ name: a.name, path: a.path || null, url: a.url || null, contentType: a.contentType || null, size: a.size || null, caption: a.caption || null })),
          level, levelName: core.levelName(level, t.type), children: kids, childrenOmitted: kidDocs && kidDocs.length > EPIC_CHILDREN ? "more than " + EPIC_CHILDREN : undefined, created: iso(t.createdAt), createdBy: t.createdBy || null, updated: iso(t.updatedAt),
          agentRollup,
          commentsOmitted: Math.max(0, nCs - cs.docs.length), activityOmitted: Math.max(0, nAct - act.docs.length),
          comments: cs.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(iso(a.at)).localeCompare(String(iso(b.at)))).map((c) => ({ id: c.id, author: c.author, at: iso(c.at), edited: c.editedAt ? iso(c.editedAt) : null, text: c.text, reactions: reactionsOf(c.reactions, first), ...(c.contextId ? { shortened: true } : {}) })),
          activity: act.docs.map((d) => d.data()).sort((a, b) => String(iso(a.at)).localeCompare(String(iso(b.at)))).map((a) => ({ who: a.who, at: iso(a.at), text: a.text })),
        }));
      },
    },
    {
      name: "kanban_search_tickets",
      description: "Staff Kanban: find tickets by number (36, PH-36) or words from the title or description. Best 50 matches, ranked like the board's ticket picker.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
      async run(args) {
        const token = core.queryToken(args.query);
        if (!token) return toolError("Give a ticket number or some words to search for.");
        const snap = await tasks().where("searchTokens", "array-contains", token).limit(200).get();
        const list = snap.docs.map((d) => Object.assign({ key: d.id }, d.data()));
        const ranked = core.searchTickets(list, args.query).slice(0, core.PICK_LIMIT);
        return textResult({ matched: ranked.length, results: ranked.map(({ t, where }) => ({ key: t.key, title: t.title, type: t.type, status: core.statusLabel(t.status, t.resolution), matchedIn: where === "desc" ? "description" : "title" })) });
      },
    },
    {
      name: "kanban_release_report",
      description: "Staff Kanban: the release report — outstanding tickets, remaining effort, time logged and each person's remaining effort against capacity (6 focused hours per working day to the release date). Defaults to the current release.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { release: { type: "string", description: "A release id, or \"all\"." }, assignee: { type: "string" }, status: { type: "string" } }, additionalProperties: false },
      async run(args, session) {
        const s = await settings();
        const relDocs = await releases();
        const release = args.release || currentRelease(s, relDocs);
        if (!release) return toolError("No current release is set. Give a release id (kanban_list_people lists them).");
        const hit = release === "all" ? null : relDocs.find((d) => d.id === release);
        const relDoc = hit ? { exists: true, data: () => hit.data() } : { exists: false };
        // A release's tickets, a page of 500 at a time (cards are light); more than 5,000 are cut off and said so.
        const loaded = await loadTasks({ release: release === "all" ? "" : release }, { pages: 10 });
        const all = loaded.list;
        const first = await fullNamer();
        const r = core.releaseReport(all, { release, assignee: args.assignee || "", status: args.status || "" }, { people: (await people(session)).map((p) => p.email), releaseDate: s.releaseDates[release] || "", released: !!(relDoc && relDoc.exists && relDoc.data().status === "live") });
        return textResult({
          truncated: loaded.truncated,
          release, releaseName: relDoc && relDoc.exists ? relDoc.data().name : release === "all" ? "All releases" : release,
          releaseDate: s.releaseDates[release] || null, workingDaysLeft: r.workingDays,
          outstanding: r.outstanding.length, completed: r.totals.completed, withdrawn: r.totals.withdrawn, flagged: r.totals.flagged,
          remaining: core.fmtH(r.totals.remaining), logged: core.fmtH(r.totals.logged), estimate: core.fmtH(r.totals.estimate), withoutEstimate: r.totals.noEstimate,
          capacityPerPerson: r.capacityPerPerson ? core.fmtH(r.capacityPerPerson) : null,
          byPerson: r.perPerson.map((p) => ({ assignee: p.id || null, name: first(p.id), tasks: p.tasks.length, outstanding: p.out.length, remaining: core.fmtH(p.rem), overCapacity: r.capacityPerPerson ? p.rem > r.capacityPerPerson : null })),
        });
      },
    },
    {
      name: "kanban_create_task",
      description: "Staff Kanban: create a ticket. It always starts in Backlog and gets the next PH-n key. Say it the way you'd tell a colleague — title and description — and set any fields you know.",
      scope: "board.write",
      inputSchema: { type: "object", properties: Object.assign({}, WRITABLE, MENTION_ARG), required: ["title"], additionalProperties: false },
      async run(args, session) {
        args = resolveMe(args, session);
        const { value: v, errors } = core.cleanTaskFields(args);
        if (v.type === "epic") v.epic = "";
        errors.push(...await checkRefs(v, null, session));
        errors.push(...await checkLinks(v.links, null));
        const tag = await tagPeople(asHtml(v.description || ""), args.mention, session);
        errors.push(...tag.errors);
        if (tag.html.length > 200000) errors.push("description is limited to 200000 characters");
        if (errors.length) return toolError(errors.join("; "));
        v.description = tag.html;
        const s = await settings();
        const counterRef = db().collection("kanbanCounters").doc("main");
        const rank = await firstRank("backlog");
        const key = await db().runTransaction(async (tx) => {
          const c = await tx.get(counterRef);
          const n = c.exists && typeof c.data().nextNumber === "number" ? c.data().nextNumber : 1;
          const key = core.keyOf(n);
          const t = {
            key, number: n, type: v.type || "task", title: v.title, description: asHtml(v.description || ""),
            status: "backlog", resolution: null, open: true, rank,
            assignee: v.assignee || "", previousAssignee: "", reporter: v.reporter || session.email,
            release: v.release || "", sprint: v.sprint || "", project: v.project || "",
            estimate: v.estimate == null ? null : v.estimate, logged: v.logged || 0, priority: v.priority || "medium",
            due: v.due || "", labels: v.labels || [], epic: v.epic || "", links: v.links || [], flagged: !!v.flagged,
            attachments: [], commentCount: 0, acceptanceCriteria: core.encodeCriteria(v.acceptanceCriteria || []),
          };
          Object.assign(t, derived(t), { createdAt: FieldValue.serverTimestamp(), createdBy: session.email }, stamp(session.email));
          tx.set(counterRef, { nextNumber: n + 1, updatedAt: FieldValue.serverTimestamp() });
          tx.set(tasks().doc(key), t);
          putCard(tx, key, t, session.email);
          // An Agent Board ticket's side is written by functions/kanban-deps.js.
          for (const l of t.links) if (!core.isAgentId(l.key)) tx.update(tasks().doc(l.key), Object.assign({ links: FieldValue.arrayUnion(core.inverseOf(key, l)) }, stamp(session.email)));
          return key;
        });
        const b = db().batch();
        activity(b, key, session.email, ["created this ticket over MCP"]);
        for (const l of v.links || []) if (!core.isAgentId(l.key)) activity(b, l.key, session.email, [`linked: ${core.inverseOf(key, l).type} ${key}`]);
        await b.commit();
        await audit(session, "kanban_create_task", { key, tagged: tag.tagged.length });
        return textResult(Object.assign({ created: true, key, status: "backlog" }, tag.tagged.length ? { tagged: tag.tagged } : {}));
      },
    },
    {
      name: "kanban_create_contract_ticket",
      description: "Staff Kanban: API contract first, in one step. Creates the draft API contract (an interface document between the ticket's project and one other project or concept), a Backlog ticket labelled api-contract with the project set and the interface linked, and a \"blocks\" link from it to each story it blocks (stored on both tickets). Everything is checked first and every problem is returned together; if any fails, nothing is created. Use it when finalising an artifact: write the contract from the artifact's data needs, pass the PH keys of the front-end and back-end stories. Optionally cite an artifact version (list_artifact_versions) the contract was drafted from.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: Object.assign({}, WRITABLE, {
          project: { type: "string", description: "The console project (id or name) the contract belongs to; it is one end of the interface." },
          interface: {
            type: "object", additionalProperties: false, required: ["name", "contentMd", "with"],
            properties: {
              name: { type: "string", description: 'e.g. "Staff Kanban ↔ Console API".' },
              contentMd: { type: "string", description: "The draft contract, in Markdown, written from the artifact's data needs. Up to 20,000 characters." },
              with: { type: "object", additionalProperties: false, required: ["type", "id"], properties: { type: { type: "string", enum: ["project", "concept"] }, id: { type: "string" } }, description: "The other end of the interface: a project or a concept." },
            },
          },
          blocks: { type: "array", minItems: 1, maxItems: CONTRACT_MAX_BLOCKS, items: { type: "string" }, description: "PH keys of the stories this contract blocks (usually the front-end and the back-end story)." },
          artifactVersion: { type: "integer", minimum: 1, description: "Optional: the project's artifact version (PH-20) the contract was drafted from." },
        }),
        required: ["title", "project", "interface", "blocks"], additionalProperties: false,
      },
      async run(args, session) {
        args = resolveMe(args, session);
        const problems = [];
        const iface = args.interface && typeof args.interface === "object" ? args.interface : {};
        const other = iface.with && typeof iface.with === "object" ? iface.with : {};
        const input = Object.assign({}, args);
        for (const k of ["interface", "blocks", "artifactVersion"]) delete input[k];
        input.type = "task";
        const { value: v, errors } = core.cleanTaskFields(input);
        problems.push(...errors);
        if (!v.project) problems.push("project is required: the contract belongs to a console project.");
        v.labels = ["api-contract", ...(v.labels || []).filter((l) => l !== "api-contract")];
        const rawProject = v.project;
        problems.push(...await checkRefs(v, null, session));
        const projectOk = !!rawProject && !!(await findProject(v.project));
        // The stories it blocks.
        const rows = Array.isArray(args.blocks) ? args.blocks : [];
        const keys = [];
        if (!rows.length) problems.push("blocks needs at least one story (the PH key of a ticket this contract blocks).");
        if (rows.length > CONTRACT_MAX_BLOCKS) problems.push(`blocks takes at most ${CONTRACT_MAX_BLOCKS} stories.`);
        for (const r of rows.slice(0, CONTRACT_MAX_BLOCKS)) {
          const k = normKey(r);
          if (!k) problems.push(`blocks: ${r} isn't a ticket key`);
          else if (!keys.includes(k)) keys.push(k);
        }
        const stories = new Map();
        for (const k of keys) {
          const t = await getTask(k);
          if (t) stories.set(k, t); else problems.push(`blocks: no such ticket ${k}`);
        }
        // The interface: create_interface's own rules, with the ticket's project as one end.
        if (!other.type || !other.id) problems.push("interface.with needs {type, id}: the other end of the interface.");
        const NIL = "\u0000";
        const c = await h.checkInterface({ name: iface.name, contentMd: iface.contentMd, endpoints: [{ type: "project", id: projectOk ? v.project : NIL }, { type: String(other.type || ""), id: String(other.id || "") }] });
        problems.push(...c.problems.filter((m) => !m.includes(NIL) && !(m.startsWith("Every endpoint needs an id") && !other.id)));
        // The artifact version cited, if any.
        if (args.artifactVersion != null) {
          const n = Number(args.artifactVersion);
          if (!Number.isInteger(n) || n < 1) problems.push(`artifactVersion ${args.artifactVersion} isn't a whole number from 1.`);
          else if (!projectOk) problems.push(`artifactVersion ${n} can't be checked until the project is valid.`);
          else if (!(await db().collection("projects").doc(v.project).collection("artifactVersions").doc(String(n)).get()).exists) problems.push(`artifactVersion ${n}: the project has no such artifact version (list_artifact_versions lists them).`);
        }
        const links = keys.filter((k) => stories.has(k)).map((k) => ({ type: "blocks", key: k }));
        for (const l of v.links || []) if (!links.some((x) => x.type === l.type && x.key === l.key)) links.push(l);
        problems.push(...await checkLinks(v.links || [], null));
        if (problems.length) return toolError(`Nothing was created. ${problems.length} problem${problems.length === 1 ? "" : "s"}: ${problems.join("; ")}`);

        const counterRef = db().collection("kanbanCounters").doc("main");
        const rank = await firstRank("backlog");
        const ifaceRef = db().collection("interfaces").doc();
        const key = await db().runTransaction(async (tx) => {
          const cnt = await tx.get(counterRef);
          const n = cnt.exists && typeof cnt.data().nextNumber === "number" ? cnt.data().nextNumber : 1;
          const key = core.keyOf(n);
          const t = {
            key, number: n, type: "task", title: v.title, description: asHtml(v.description || ""),
            status: "backlog", resolution: null, open: true, rank,
            assignee: v.assignee || "", previousAssignee: "", reporter: v.reporter || session.email,
            release: v.release || "", sprint: v.sprint || "", project: v.project,
            estimate: v.estimate == null ? null : v.estimate, logged: v.logged || 0, priority: v.priority || "medium",
            due: v.due || "", labels: v.labels, epic: "", links, flagged: !!v.flagged,
            attachments: [], commentCount: 0, acceptanceCriteria: core.encodeCriteria(v.acceptanceCriteria || []),
            interfaceId: ifaceRef.id,
          };
          if (args.artifactVersion != null) t.artifactVersion = Number(args.artifactVersion);
          Object.assign(t, derived(t), { createdAt: FieldValue.serverTimestamp(), createdBy: session.email }, stamp(session.email));
          tx.set(counterRef, { nextNumber: n + 1, updatedAt: FieldValue.serverTimestamp() });
          tx.set(ifaceRef, h.interfaceDoc(c, session));
          tx.set(tasks().doc(key), t);
          putCard(tx, key, t, session.email);
          activity(tx, key, session.email, [`created this API contract ticket over MCP, with its interface ${c.name}${args.artifactVersion != null ? ` (from artifact version ${args.artifactVersion})` : ""}`]);
          for (const l of links) {
            if (core.isAgentId(l.key)) continue; // its side: functions/kanban-deps.js
            tx.update(tasks().doc(l.key), Object.assign({ links: FieldValue.arrayUnion(core.inverseOf(key, l)) }, stamp(session.email)));
            activity(tx, l.key, session.email, [`linked: ${core.inverseOf(key, l).type} ${key}`]);
          }
          return key;
        });
        const docsUrl = interfaceDocsUrl(v.project, ifaceRef.id);
        await audit(session, "kanban_create_contract_ticket", { key, interfaceId: ifaceRef.id, name: c.name, chars: c.md.length, blocks: links.length });
        return textResult({ created: true, key, status: "backlog", interfaceId: ifaceRef.id, docsUrl, blocks: links.filter((l) => l.type === "blocks").map((l) => l.key) });
      },
    },
    {
      name: "kanban_create_tasks",
      description: `Staff Kanban: create up to ${BULK_MAX_ROWS} tickets in one call (a list, spreadsheet or meeting notes), all into Backlog with consecutive PH-n keys in row order. Each row takes the fields of kanban_create_task plus ref, a temporary name other rows can use as their epic, so an epic and its stories upload together (give the epic row a ref and type "epic", then epic: "<ref>" on each child; an existing ticket's key works as epic too). The whole batch is checked first and every problem is reported by row and field; nothing is written if any row fails, unless partial is true (then the good rows are written and the bad ones reported). dryRun: true validates only and writes nothing. Limit ${BULK_PER_HOUR} tickets an hour per member. Assignment notifications are sent by the board itself.`,
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          tasks: { type: "array", minItems: 1, maxItems: BULK_MAX_ROWS, items: { type: "object", properties: Object.assign({ ref: { type: "string", description: "A temporary name for this row (not a PH-n key), for other rows' epic." } }, WRITABLE), required: ["title"], additionalProperties: false } },
          dryRun: { type: "boolean", description: "Validate only: write nothing, take nothing from the hourly allowance." },
          partial: { type: "boolean", description: "Write the rows that pass and report the ones that don't, instead of writing nothing when any row fails." },
        },
        required: ["tasks"], additionalProperties: false,
      },
      async run(args, session) {
        const rows = args.tasks;
        if (!Array.isArray(rows) || !rows.length) return toolError("Give at least one ticket in tasks.");
        if (rows.length > BULK_MAX_ROWS) return toolError(`At most ${BULK_MAX_ROWS} tickets per call; this has ${rows.length}. Send them in several calls.`);
        const dryRun = !!args.dryRun, partial = !!args.partial;
        const problems = [];
        const bad = new Set();
        const fail = (i, field, message) => { bad.add(i); problems.push({ row: i + 1, ref: (rows[i] && rows[i].ref) || undefined, title: rows[i] && typeof rows[i].title === "string" ? rows[i].title.slice(0, 80) : undefined, field: field || undefined, message }); };
        const fieldOf = (msg) => { const m = /^(\w+)/.exec(msg); return m && Object.prototype.hasOwnProperty.call(WRITABLE, m[1]) ? m[1] : undefined; };
        const known = new Set(["ref", ...Object.keys(WRITABLE)]);
        // Temporary refs: unique, and not shaped like a ticket key.
        const refRow = new Map();
        rows.forEach((r, i) => {
          if (!r || typeof r !== "object" || Array.isArray(r)) return fail(i, undefined, "a ticket must be an object with at least a title");
          if (r.ref == null || r.ref === "") return;
          const ref = String(r.ref).trim();
          if (core.keyNumber(ref) != null || /^\d+$/.test(ref)) fail(i, "ref", `ref ${ref} looks like a ticket key; use a temporary name`);
          else if (refRow.has(ref.toLowerCase())) fail(i, "ref", `ref ${ref} is used by row ${refRow.get(ref.toLowerCase()) + 1} too`);
          else refRow.set(ref.toLowerCase(), i);
        });
        // Each row on its own: fields, people, release, project. Memoised lookups keep it to one read per distinct value.
        const clean = new Array(rows.length);
        const epicMemo = new Map();
        const linkMemo = new Map();
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          if (!r || typeof r !== "object" || Array.isArray(r)) continue;
          for (const k of Object.keys(r)) if (!known.has(k)) fail(i, k, `${k} isn't a field of a ticket`);
          const input = resolveMe(r, session);
          for (const k of ["assignee", "reporter"]) if (k in input) input[k] = asPerson(input[k]);
          delete input.ref;
          const epicIn = typeof input.epic === "string" ? input.epic.trim() : "";
          const viaRef = epicIn && core.keyNumber(epicIn) == null && !/^\d+$/.test(epicIn) ? epicIn.toLowerCase() : null;
          if (viaRef !== null) delete input.epic;
          const { value: v, errors } = core.cleanTaskFields(input);
          if (v.type === "epic") { v.epic = ""; } 
          const epicKey = viaRef === null && v.type !== "epic" && "epic" in v ? normKey(v.epic) : null;
          if (viaRef === null && v.type !== "epic" && v.epic && !epicKey) errors.push(`epic ${v.epic} isn't a ticket key or a ref in this batch`);
          const epicExisting = epicKey;
          delete v.epic;
          errors.push(...await checkRefs(v, null, session));
          if (epicExisting) {
            if (!epicMemo.has(epicExisting)) epicMemo.set(epicExisting, { problem: await checkEpic(epicExisting, null), level: await levelOfKey(epicExisting) });
            if (epicMemo.get(epicExisting).problem) errors.push(epicMemo.get(epicExisting).problem); else v.epic = epicExisting;
          }
          for (const l of v.links || []) {
            if (!linkMemo.has(l.key)) linkMemo.set(l.key, (await (core.isAgentId(l.key) ? db().collection("backlogItems") : tasks()).doc(l.key).get()).exists);
            if (!linkMemo.get(l.key)) errors.push(`link ${l.type} ${l.key}: no such ticket`);
          }
          if (viaRef !== null) {
            const at = refRow.get(viaRef);
            if (at === undefined) errors.push(`epic ${epicIn} isn't a ref in this batch or a ticket key`);
            else if (at === i) errors.push("A ticket can't be its own epic.");
            else if (rows[i].type === "epic") errors.push(`epic ${epicIn}: an epic is always at the top level, so it has no parent`);
          }
          errors.forEach((m) => fail(i, fieldOf(m) || (/^link /.test(m) ? "links" : /epic/i.test(m) ? "epic" : undefined), m));
          clean[i] = { v, epicRef: viaRef, parentLevel: v.epic && epicMemo.has(v.epic) ? epicMemo.get(v.epic).level : 0 };
        }
        // Four levels at most (KB-TASK-14): each row's level, through refs to other rows and existing parents.
        const rowLevel = new Array(rows.length);
        const levelOfRow = (i, seen = new Set()) => {
          if (rowLevel[i] !== undefined) return rowLevel[i];
          if (seen.has(i)) return Infinity;
          seen.add(i);
          const c = clean[i];
          let L = 1;
          if (c && c.epicRef !== null) { const at = refRow.get(c.epicRef); L = at === undefined || at === i ? 1 : levelOfRow(at, seen) + 1; }
          else if (c && c.parentLevel) L = c.parentLevel + 1;
          return (rowLevel[i] = L);
        };
        for (let i = 0; i < rows.length; i++) {
          if (!clean[i] || bad.has(i)) continue;
          const L = levelOfRow(i);
          if (L > core.MAX_LEVELS) fail(i, "epic", L === Infinity ? `epic ${rows[i].epic}: these rows are each other's parents` : `epic ${rows[i].epic}: this ticket would be at level ${L}. Tickets nest at most ${core.MAX_LEVELS} levels: ${core.LEVEL_NAMES.join(" > ")}`);
        }
        // A child whose epic row failed can't be created either (partial mode): repeat until nothing more falls.
        for (let again = true; again;) {
          again = false;
          for (let i = 0; i < rows.length; i++) {
            if (bad.has(i) || !clean[i] || clean[i].epicRef === null) continue;
            const at = refRow.get(clean[i].epicRef);
            if (at !== undefined && bad.has(at)) { fail(i, "epic", `epic ${rows[i].epic} (row ${at + 1}) has a problem, so this ticket can't go under it`); again = true; }
          }
        }
        const good = rows.map((_, i) => i).filter((i) => !bad.has(i));
        problems.sort((a, b) => a.row - b.row);
        const counterRef = db().collection("kanbanCounters").doc("main");
        if (dryRun) {
          const c = await counterRef.get();
          const next = c.exists && typeof c.data().nextNumber === "number" ? c.data().nextNumber : 1;
          await audit(session, "kanban_create_tasks", { dryRun: true, rows: rows.length, valid: good.length, problems: problems.length });
          return textResult({ dryRun: true, wouldCreate: partial || !problems.length ? good.length : 0, valid: good.length, rows: rows.length, problems, wouldUseKeys: !problems.length || partial ? good.map((_, n) => core.keyOf(next + n)) : [], written: 0 });
        }
        if (problems.length && (!partial || !good.length)) {
          await audit(session, "kanban_create_tasks", { rows: rows.length, written: 0, problems: problems.length });
          return toolError(JSON.stringify({ created: false, written: 0, rows: rows.length, message: `${problems.length} problem${problems.length === 1 ? "" : "s"} in ${new Set(problems.map((p) => p.row)).size} of ${rows.length} rows; nothing was written. Fix them, or pass partial: true to write the rows that pass.`, problems }, null, 2));
        }
        const slots = await takeSlots("kanbanBulkLimits", session.email, good.length, BULK_PER_HOUR);
        if (!slots.ok) return toolError(`Limit reached: ${BULK_PER_HOUR} tickets an hour per member; ${slots.left} left in this hour, and this call has ${good.length}. Nothing was written.`);
        // Keys: one counter transaction for the whole batch. Ranks: above the top of Backlog,
        // consecutive, so the batch keeps its own order and its last row sits just above the old top.
        const rank0 = (await firstRank("backlog")) - (good.length - 1) * 10;
        const first = await db().runTransaction(async (tx) => {
          const c = await tx.get(counterRef);
          const n = c.exists && typeof c.data().nextNumber === "number" ? c.data().nextNumber : 1;
          tx.set(counterRef, { nextNumber: n + good.length, updatedAt: FieldValue.serverTimestamp() });
          return n;
        });
        const keyOfRow = new Map(good.map((i, n) => [i, core.keyOf(first + n)]));
        // Each ticket is a group of writes kept together; groups fill batches of at most BATCH_OPS writes.
        const groups = good.map((i, n) => {
          const key = keyOfRow.get(i), { v, epicRef } = clean[i];
          const epic = epicRef !== null ? keyOfRow.get(refRow.get(epicRef)) : v.epic || "";
          const t = {
            key, number: first + n, type: v.type || "task", title: v.title, description: asHtml(v.description || ""),
            status: "backlog", resolution: null, open: true, rank: rank0 + n * 10,
            assignee: v.assignee || "", previousAssignee: "", reporter: v.reporter || session.email,
            release: v.release || "", sprint: v.sprint || "", project: v.project || "",
            estimate: v.estimate == null ? null : v.estimate, logged: v.logged || 0, priority: v.priority || "medium",
            due: v.due || "", labels: v.labels || [], epic, links: v.links || [], flagged: !!v.flagged,
            attachments: [], commentCount: 0, acceptanceCriteria: core.encodeCriteria(v.acceptanceCriteria || []),
          };
          Object.assign(t, derived(t), { createdAt: FieldValue.serverTimestamp(), createdBy: session.email }, stamp(session.email));
          const ops = [
            (b) => b.set(tasks().doc(key), t),
            (b) => putCard(b, key, t, session.email),
            (b) => activity(b, key, session.email, [`created this ticket over MCP (bulk upload, row ${i + 1} of ${rows.length})`]),
          ];
          for (const l of t.links) {
            if (core.isAgentId(l.key)) continue; // its side: functions/kanban-deps.js
            ops.push((b) => b.update(tasks().doc(l.key), Object.assign({ links: FieldValue.arrayUnion(core.inverseOf(key, l)) }, stamp(session.email))));
            ops.push((b) => activity(b, l.key, session.email, [`linked: ${core.inverseOf(key, l).type} ${key}`]));
          }
          return { i, key, ops };
        });
        const chunks = [];
        for (const g of groups) {
          let cur = chunks[chunks.length - 1];
          if (!cur || cur.n + g.ops.length > BATCH_OPS) chunks.push(cur = { n: 0, groups: [] });
          cur.groups.push(g); cur.n += g.ops.length;
        }
        const written = [];
        const row = (g) => ({ row: g.i + 1, ref: rows[g.i].ref || undefined, key: g.key, title: clean[g.i].v.title });
        for (const ch of chunks) {
          const b = db().batch();
          ch.groups.forEach((g) => g.ops.forEach((op) => op(b)));
          try { await b.commit(); } catch (err) {
            logger.error("kanban_create_tasks: a batch failed", err);
            await audit(session, "kanban_create_tasks", { rows: rows.length, written: written.length, failedAt: ch.groups[0].key });
            const left = groups.filter((g) => !written.some((w) => w.key === g.key));
            return toolError(JSON.stringify({ created: false, written: written.length, message: `A write failed part-way (${String((err && err.message) || err).slice(0, 200)}). ${written.length ? `PH keys written: ${written.map((w) => w.key).join(", ")}. ` : "Nothing was written. "}Not written: ${left.map((g) => g.key).join(", ")} (their numbers are skipped); send those rows again.`, writtenKeys: written.map((w) => w.key), notWritten: left.map((g) => ({ row: g.i + 1, key: g.key })) }, null, 2));
          }
          ch.groups.forEach((g) => written.push(row(g)));
        }
        await audit(session, "kanban_create_tasks", { rows: rows.length, written: written.length, first: written[0] && written[0].key, last: written[written.length - 1].key, partial, skipped: problems.length ? [...new Set(problems.map((p) => p.row))].length : 0, batches: chunks.length });
        return textResult({ created: true, written: written.length, status: "backlog", tickets: written, skipped: partial && problems.length ? problems : undefined, board: BOARD_URL, hourlyAllowanceLeft: slots.left });
      },
    },
    {
      name: "kanban_update_task",
      description: "Staff Kanban: change a ticket's fields (title, description, type, priority, people, release, sprint, project, estimate, time logged, due date, labels, parent (epic, task or subtask; four levels at most), links, flag). To move it between columns use kanban_move_task.",
      scope: "board.write",
      inputSchema: { type: "object", properties: Object.assign({ key: KEY }, WRITABLE, MENTION_ARG), required: ["key"], additionalProperties: false },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const input = resolveMe(args, session); delete input.key;
        if (!Object.keys(input).length) return toolError("Nothing to change.");
        const { value: v, errors } = core.cleanTaskFields(input, { partial: true, existingCriteria: cur.acceptanceCriteria });
        if ("description" in v) v.description = asHtml(v.description);
        // Tags go on the description being sent, or on the one the ticket has.
        const tag = await tagPeople("description" in v ? v.description : String(cur.description || ""), input.mention, session);
        errors.push(...tag.errors);
        if (tag.tagged.length) v.description = tag.html;
        if ("description" in v && v.description.length > 200000) errors.push("description is limited to 200000 characters");
        if (!Object.keys(v).length && !errors.length) return toolError(Array.isArray(input.mention) && input.mention.length ? "Everyone named in mention is already tagged in the description." : "Nothing to change.");
        const type = v.type || cur.type;
        if (type === "epic") v.epic = "";
        errors.push(...await checkRefs(v, key, session));
        if ("links" in v) errors.push(...await checkLinks(v.links, key));
        if (errors.length) return toolError(errors.join("; "));
        const first = await fullNamer();
        const lines = [];
        if ("assignee" in v && v.assignee !== core.canonicalEmail(cur.assignee || "")) lines.push(`reassigned ${first(cur.assignee)} → ${first(v.assignee)}`);
        if ("flagged" in v && v.flagged !== !!cur.flagged) lines.push(v.flagged ? "flagged this ticket" : "removed the flag");
        if ("acceptanceCriteria" in v) {
          lines.push(...core.diffCriteria(cur.acceptanceCriteria, v.acceptanceCriteria));
          v.acceptanceCriteria = core.encodeCriteria(v.acceptanceCriteria);
        }
        if (tag.tagged.length) lines.push(`tagged ${tag.tagged.map(first).join(", ")} in the description`);
        if (!lines.length) lines.push(`updated ${Object.keys(v).join(", ")} over MCP`);
        const next = Object.assign({}, cur, v);
        const patch = Object.assign({}, v, stamp(session.email));
        if (["title", "description", "labels"].some((k) => k in v)) Object.assign(patch, derived(next));
        const b = db().batch();
        b.update(tasks().doc(key), patch);
        putCard(b, key, Object.assign({}, next, patch), session.email);
        activity(b, key, session.email, lines);
        if ("links" in v) linkOps(b, key, cur.links || [], v.links, session.email);
        // An epic that stops being one keeps its children: any ticket above the lowest level can have them (KB-TASK-14).
        await b.commit();
        await audit(session, "kanban_update_task", { key, fields: Object.keys(v), tagged: tag.tagged.length });
        return textResult(Object.assign({ updated: true, key, changed: Object.keys(v) }, tag.tagged.length ? { tagged: tag.tagged } : {}));
      },
    },
    {
      name: "kanban_check_criteria",
      description: "Staff Kanban: tick or untick acceptance criteria on a ticket by id (kanban_get_task returns each item's id) without resending the list. Each change writes an activity line.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: { key: KEY, ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: core.AC_MAX_ITEMS, description: "Criterion ids." }, done: { type: "boolean", description: "true to tick, false to untick." } },
        required: ["key", "ids", "done"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const ids = [...new Set((args.ids || []).map((x) => String(x).trim()))];
        if (!key) return toolError(`No ticket ${args.key}.`);
        if (!ids.length) return toolError("Give at least one criterion id.");
        const done = !!args.done;
        const out = await db().runTransaction(async (tx) => {
          const snap = await tx.get(tasks().doc(key));
          if (!snap.exists) return { error: `No ticket ${args.key}.` };
          const list = core.decodeCriteria(snap.data().acceptanceCriteria);
          const missing = ids.filter((id) => !list.some((c) => c.id === id));
          if (missing.length) return { error: `${key} has no criterion ${missing.join(", ")}; kanban_get_task lists the ids.` };
          const before = list.map((c) => Object.assign({}, c));
          for (const c of list) if (ids.includes(c.id)) c.done = done;
          const lines = core.diffCriteria(before, list);
          if (!lines.length) return { unchanged: true, list };
          const t = Object.assign({ key }, snap.data(), { acceptanceCriteria: core.encodeCriteria(list) });
          tx.update(tasks().doc(key), Object.assign({ acceptanceCriteria: t.acceptanceCriteria }, stamp(session.email)));
          putCard(tx, key, t, session.email);
          for (const text of lines) tx.set(tasks().doc(key).collection("activity").doc(), { who: session.email, text: String(text).slice(0, 500), at: FieldValue.serverTimestamp() });
          return { list, changed: lines.length };
        });
        if (out.error) return toolError(out.error);
        const n = core.acCounts(out.list);
        if (!out.unchanged) await audit(session, "kanban_check_criteria", { key, ids, done });
        return textResult({ key, done, changed: out.changed || 0, acDone: n.done, acTotal: n.total, acceptanceCriteria: out.list });
      },
    },
    {
      name: "kanban_move_task",
      description: "Staff Kanban: move a ticket to another column. Moving to Ready for Testing assigns it to the ticket's designated tester, else to the `tester` you pass (an email); with neither the assignee is left alone and the result says so. There is no default tester. Moving it back to In Progress or Ready for Dev returns it to the developer. A ticket in Ready for Testing that did not pass: pass `needsMoreWork` (what still needs doing) with status ready-for-dev, and, as with the board's button, it goes to the top of Ready for Dev, assigned to the person who last moved it to testing (else whoever had it before, never the tester), stamped Needs more work and shown at the top of its column until it reaches Ready for Testing again, when it is assigned straight back to the person who sent it back. Add `sendBackReason`: fixes (the default: it failed testing) or scope (new work was added to the same ticket, which is not a failed test). Passing a ticket (Ready for Testing to approved, or to done completed): `rating` pass, like (good job) or rocket (above and beyond: only basic testing needed, everything passed) also posts that rating's comment template on the ticket, naming the developer; `comment` replaces the template's text, and an empty one posts nothing. Without `rating` it is a plain pass and posts only a `comment` you give. These feed the monthly Team performance counts. To close one, use status done with resolution completed or withdrawn. A locked ticket (one blocked by a ticket on either board that is not yet delivered) is refused any move into In Progress, Ready for Testing, Approved or Completed, with the blocker named; it can still be withdrawn. When every child of the ticket's parent is then done, the parent moves to Ready for Testing by itself, and its parent in turn (parentsMovedToTesting lists them); a locked parent stays where it is (parentsLocked lists it).",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: { key: KEY, status: { type: "string", enum: core.STATUS_KEYS }, resolution: { type: "string", enum: ["completed", "withdrawn"] }, tester: PERSON, needsMoreWork: { type: "string", maxLength: 500, description: "Ready for Testing only: why it did not pass. Sends it back to Ready for Dev stamped Needs more work; status backlog or in-progress also lands it there." },
          sendBackReason: { type: "string", enum: core.SEND_BACK_KINDS.map((k) => k.key), description: "With needsMoreWork: fixes (failed testing, the default) or scope (the scope was extended: not a fail)." },
          rating: { type: "string", enum: core.PASS_RATINGS.map((r) => r.key), description: "Passing a ticket in Ready for Testing only: how good the work was." },
          comment: { type: "string", maxLength: 2000, description: "Passing a ticket only: the comment to post instead of the rating's template. ${AssigneeName}, ${TesterName}, ${TicketKey} and ${TicketTitle} are filled in. Empty posts none." } },
        required: ["key", "status"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const reason = typeof args.needsMoreWork === "string" ? args.needsMoreWork.trim() : "";
        if (args.needsMoreWork !== undefined && (!reason || cur.status !== "ready-for-testing" || !core.NEEDS_WORK_BACK.includes(args.status))) {
          return toolError("needsMoreWork needs a reason, a ticket in Ready for Testing and status backlog, ready-for-dev or in-progress.");
        }
        if (args.sendBackReason !== undefined && !reason) return toolError("sendBackReason goes with needsMoreWork.");
        if (args.sendBackReason !== undefined && !core.SEND_BACK_KINDS.some((k) => k.key === args.sendBackReason)) return toolError("sendBackReason is fixes or scope.");
        if (args.rating !== undefined && !core.PASS_RATINGS.some((x) => x.key === args.rating)) return toolError("rating is pass, like or rocket.");
        const passing = core.isPass(cur.status, args.status, args.resolution);
        if (!passing && (args.rating !== undefined || args.comment !== undefined)) return toolError("rating and comment need a ticket in Ready for Testing and status approved, or done with resolution completed.");
        const now = new Date().toISOString();
        const [first, movedBy, templates] = await Promise.all([fullNamer(), reason || passing ? movedToTestingBy(key) : "", reason || passing ? settings().then((x) => core.cleanTemplates(x && x.templates)) : null]);
        const ch = core.statusChange(cur, args.status, { movedBy, passRating: passing ? { rating: args.rating, by: session.email, at: now } : undefined, resolution: args.resolution, tester: args.tester ? core.canonicalEmail(meOr(args.tester, session)) : "", firstName: first, needsMoreWork: reason ? { reason, by: session.email, at: now, kind: args.sendBackReason } : undefined });
        if (!ch) return textResult({ moved: false, key, status: cur.status, note: "Already there." });
        const status = ch.patch.status; // a send-back always lands in Ready for Dev (KB-BOARD-5a)
        const landed = status !== args.status ? `Needs more work always goes to ${core.STATUS_LABEL[status]}, not ${core.STATUS_LABEL[args.status]}` : "";
        // Cross-board dependencies (yrjTyVBTfy09asCsoxqN): a ticket with an open
        // blocker stays in Backlog or Ready for Dev (it may still be withdrawn).
        if (core.LOCKED_COLUMNS.includes(status) && status !== cur.status) {
          const refusal = core.moveRefusal(Object.assign({}, cur, { key }), status, args.resolution, await kanbanDeps.lockFor(cur));
          if (refusal) return toolError(refusal);
        }
        const rank = await (reason ? firstRank(status) : nextRank(status));
        const patch = Object.assign({}, ch.patch, { rank }, stamp(session.email), status === "done" ? { closedAt: FieldValue.serverTimestamp() } : { closedAt: FieldValue.delete() });
        const b = db().batch();
        b.update(tasks().doc(key), patch);
        const moved = Object.assign({}, cur, patch);
        if (status !== "done") delete moved.closedAt;
        // The rating's or the send-back reason's comment (KB-PASS-2), in the same commit as the move.
        const raw = passing ? (args.comment !== undefined ? args.comment : args.rating ? templates[args.rating] : "") : reason ? templates[core.sendBackKind(ch.patch.needsMoreWork).key] : "";
        const dev = raw ? (passing ? core.developerOf(cur, { by: session.email, movedBy }) : ch.patch.assignee !== undefined ? ch.patch.assignee : cur.assignee) : "";
        const filled = core.fillTemplate(raw, { AssigneeName: dev ? first(dev) : "the team", TesterName: first(session.email), TicketKey: key, TicketTitle: cur.title, Reason: reason });
        let posted = null;
        if (filled) {
          const c = core.commentOf(filled, dev && dev !== core.canonicalEmail(session.email) ? { email: dev, name: first(dev) } : null);
          posted = kanbanContext.commentWrite(db(), key, { author: session.email, text: c.text });
          b.set(tasks().doc(key).collection("comments").doc(), { author: session.email, html: posted.contextId ? asHtml(posted.text) : c.html, text: posted.text, mentions: c.mentions, via: "mcp", ...(posted.contextId ? { contextId: posted.contextId } : {}), at: FieldValue.serverTimestamp() });
          posted.write(b);
          b.update(tasks().doc(key), { commentCount: FieldValue.increment(1) });
          moved.commentCount = (cur.commentCount || 0) + 1;
        }
        putCard(b, key, moved, session.email, status === "done" ? patch.closedAt : undefined);
        activity(b, key, session.email, ch.stampLine ? [ch.activity, ch.stampLine] : [ch.activity]);
        await b.commit();
        // Parent automation (KB-TASK-14): parents whose children are now all done move to Ready for Testing.
        let advanced = [];
        const lockedParents = [];
        try { advanced = await advanceParents(Object.assign({}, cur, ch.patch), session, first, lockedParents); }
        catch (err) { logger.warn("kanban_move_task: parent automation", err); }
        await audit(session, "kanban_move_task", { key, status, resolution: ch.resolution, parentsMoved: advanced.length ? advanced : undefined });
        return textResult({ moved: true, key, status, resolution: ch.resolution, needsMoreWork: ch.patch.needsMoreWork !== undefined ? ch.patch.needsMoreWork : undefined, rating: ch.patch.passRating ? ch.patch.passRating.rating : undefined, comment: posted ? posted.text : undefined, note: [landed, ch.note].filter(Boolean).join("; ") || (status === "ready-for-testing" ? "No tester set, so the assignee is unchanged. Pass `tester` or assign one." : null), assignee: (patch.assignee !== undefined ? patch.assignee : cur.assignee) || null, parentsMovedToTesting: advanced.length ? advanced : undefined, parentsLocked: lockedParents.length ? lockedParents : undefined });
      },
    },
    {
      name: "kanban_assign_task",
      description: "Staff Kanban: assign a ticket to someone (an email), or pass an empty assignee to unassign it.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { key: KEY, assignee: PERSON }, required: ["key", "assignee"], additionalProperties: false },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const { value: v, errors } = core.cleanTaskFields({ assignee: meOr(args.assignee, session) }, { partial: true });
        if (errors.length) return toolError(errors.join("; "));
        const refErrs = await checkRefs(v, null, session);
        if (refErrs.length) return toolError(refErrs.join("; "));
        const first = await fullNamer();
        const same = first(cur.assignee) === first(v.assignee) && core.canonicalEmail(cur.assignee) === v.assignee;
        const b = db().batch();
        b.update(tasks().doc(key), Object.assign({ assignee: v.assignee, previousAssignee: "" }, stamp(session.email)));
        putCard(b, key, Object.assign({}, cur, { assignee: v.assignee, previousAssignee: "" }), session.email);
        if (!same) activity(b, key, session.email, [`reassigned ${first(cur.assignee)} → ${first(v.assignee)}`]);
        await b.commit();
        await audit(session, "kanban_assign_task", { key, assignee: v.assignee });
        return textResult({ assigned: true, key, assignee: v.assignee || null });
      },
    },
    {
      name: "kanban_flag_task",
      description: "Staff Kanban: flag a ticket (or remove its flag). Flagged tickets show amber on the board.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { key: KEY, flagged: { type: "boolean" } }, required: ["key", "flagged"], additionalProperties: false },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const b = db().batch();
        b.update(tasks().doc(key), Object.assign({ flagged: !!args.flagged }, stamp(session.email)));
        putCard(b, key, Object.assign({}, cur, { flagged: !!args.flagged }), session.email);
        activity(b, key, session.email, [args.flagged ? "flagged this ticket" : "removed the flag"]);
        await b.commit();
        await audit(session, "kanban_flag_task", { key, flagged: !!args.flagged });
        return textResult({ key, flagged: !!args.flagged });
      },
    },
    {
      name: "kanban_attach_file",
      description: "Staff Kanban: attach a screenshot, image or PDF to a ticket in one call, sent as base64 `data` (png, jpeg, webp or gif images, or a pdf, at most 5 MB decoded; nothing is fetched from a URL). Only for small files (under about 20 KB): reproducing more base64 than that by hand is unreliable, so for anything bigger use kanban_create_upload_url, curl the file up and finish with kanban_attach_uploaded. Pass `sha256` (and `size`) of the original file and a corrupt or cut-off copy is refused; a truncated or undecodable image is always refused, and nothing is stored or placed inline. Images over 1400 px are shrunk, as on the board. It shows under the ticket's Attachments; `inline: true` also puts an image in the description. Limited to 60 files an hour per member.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          key: KEY,
          name: { type: "string", description: "File name, e.g. home-page.png." },
          contentType: { type: "string", enum: Object.keys(ATTACH_TYPES) },
          data: { type: "string", description: "The file's bytes, base64 encoded." },
          inline: { type: "boolean", description: "Also place the image in the description (images only)." },
          caption: { type: "string", description: "Optional caption, shown under an inline image. Up to 300 characters." },
          sha256: { type: "string", description: "Optional SHA-256 (hex) of the file; the call is refused if the decoded bytes differ." },
          size: { type: "integer", minimum: 1, description: "Optional size of the file in bytes; the call is refused if the decoded bytes differ." },
        },
        required: ["key", "name", "contentType", "data"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const contentType = String(args.contentType || "").trim().toLowerCase();
        const kind = ATTACH_TYPES[contentType];
        if (!kind) return toolError(`${args.contentType || "That type"} can't be attached. Allowed: ${ATTACH_LIMIT_TEXT}.`);
        const meta = attachMeta(args, contentType);
        if (meta.error) return toolError(meta.error);
        if (args.inline && !contentType.startsWith("image/")) return toolError("Only an image can go inline in the description; a pdf is attached.");
        let b64 = String(args.data || "");
        const uri = core.dataUriParts(b64);
        if (uri) { if (uri.contentType.toLowerCase() !== contentType) return toolError("The data: prefix names a different type from contentType."); b64 = uri.base64; }
        b64 = b64.replace(/\s+/g, "");
        if (!b64) return toolError("data is required (the file, base64 encoded).");
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 === 1) return toolError("data isn't valid base64.");
        const approx = Math.floor(b64.length * 3 / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
        if (approx > ATTACH_MAX_BYTES) return toolError(`That file is ${(approx / 1048576).toFixed(1)} MB; the limit is 5 MB decoded (${ATTACH_LIMIT_TEXT}). Nothing was attached.`);
        const bytes = Buffer.from(b64, "base64");
        const bad = await checkAttachBytes(bytes, contentType, meta);
        if (bad) return toolError(bad);
        if ((cur.attachments || []).length >= ATTACH_MAX_PER_TICKET) return toolError(`${key} already has ${ATTACH_MAX_PER_TICKET} attachments, the most a ticket holds.`);
        if (!(await takeAttachSlot(session.email))) return toolError(`Limit reached: ${ATTACH_PER_HOUR} files an hour per member. Try again later.`);
        const r = await storeAttachment({ key, session, name: meta.name, contentType, bytes, caption: meta.caption, inline: !!args.inline });
        if (r.error) return toolError(r.error);
        await audit(session, "kanban_attach_file", { key, name: meta.name, contentType, size: r.size, inline: !!args.inline });
        return textResult(Object.assign({ attached: true, key }, r.out));
      },
    },
    {
      name: "kanban_create_upload_url",
      description: "Staff Kanban, step 1 of 2: get a short-lived signed URL to upload a screenshot, image or PDF to a ticket without putting its bytes in a tool call. Prefer this to kanban_attach_file for anything over about 20 KB. Then PUT the raw file from your shell with curl (use the returned `curlExample`, which carries the required headers), and finish with kanban_attach_uploaded using the returned `uploadId`. Same types, limits (5 MB, 50 per ticket, 60 files an hour per member, counted when the URL is made) and 1400 px shrink as kanban_attach_file. Pass `sha256` and `size` of the local file here or in step 2 and a corrupt or cut-off upload is refused. The URL expires after 15 minutes and works once.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          key: KEY,
          name: { type: "string", description: "File name, e.g. exchange.png." },
          contentType: { type: "string", enum: Object.keys(ATTACH_TYPES) },
          sha256: { type: "string", description: "Optional SHA-256 (hex) of the file you will upload." },
          size: { type: "integer", minimum: 1, description: "Optional size in bytes of the file you will upload." },
        },
        required: ["key", "name", "contentType"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const contentType = String(args.contentType || "").trim().toLowerCase();
        if (!ATTACH_TYPES[contentType]) return toolError(`${args.contentType || "That type"} can't be attached. Allowed: ${ATTACH_LIMIT_TEXT}.`);
        const meta = attachMeta(args, contentType);
        if (meta.error) return toolError(meta.error);
        if (meta.size && meta.size > ATTACH_MAX_BYTES) return toolError(`That file is ${(meta.size / 1048576).toFixed(1)} MB; the limit is 5 MB (${ATTACH_LIMIT_TEXT}). Nothing was uploaded.`);
        if ((cur.attachments || []).length >= ATTACH_MAX_PER_TICKET) return toolError(`${key} already has ${ATTACH_MAX_PER_TICKET} attachments, the most a ticket holds.`);
        if (!(await takeAttachSlot(session.email))) return toolError(`Limit reached: ${ATTACH_PER_HOUR} files an hour per member. Try again later.`);
        const uploadId = crypto.randomBytes(12).toString("hex");
        const stagingPath = `kanban-uploads/${key}/${uploadId}`;
        const expiresAt = Date.now() + UPLOAD_URL_TTL_MS;
        const headers = { "Content-Type": contentType, "x-goog-content-length-range": `1,${ATTACH_MAX_BYTES}` };
        const bucket = h.bucket ? h.bucket() : require("firebase-admin/storage").getStorage().bucket(BUCKET);
        let uploadUrl;
        try {
          [uploadUrl] = await bucket.file(stagingPath).getSignedUrl({ version: "v4", action: "write", expires: expiresAt, contentType, extensionHeaders: { "x-goog-content-length-range": headers["x-goog-content-length-range"] } });
        } catch (err) {
          logger.error("kanban upload url could not be signed", { error: String(err && err.message ? err.message : err) });
          return toolError("The upload URL couldn't be signed (the function's service account needs the Service Account Token Creator role). Use kanban_attach_file for a small file.");
        }
        await db().collection("kanbanUploads").doc(uploadId).set({ email: session.email, key, stagingPath, name: meta.name, contentType, sha256: meta.sha256 || null, size: meta.size || null, caption: meta.caption || null, expiresAt, createdAt: FieldValue.serverTimestamp() });
        const hdr = Object.keys(headers).map((k) => `-H '${k}: ${headers[k]}'`).join(" ");
        await audit(session, "kanban_create_upload_url", { key, name: meta.name, contentType, uploadId });
        return textResult({
          key, uploadId, uploadUrl, method: "PUT", headers, expiresAt: new Date(expiresAt).toISOString(),
          curlExample: `curl -sS -X PUT ${hdr} --data-binary @FILE '${uploadUrl}'`,
          next: "PUT the raw file to uploadUrl with those headers, then call kanban_attach_uploaded with key and uploadId (optionally inline, caption, sha256, size).",
        });
      },
    },
    {
      name: "kanban_attach_uploaded",
      description: "Staff Kanban, step 2 of 2: attach the file you PUT to a kanban_create_upload_url URL. The server reads the upload, checks it (the type's bytes, a complete file, every pixel of an image decodable, and `sha256` / `size` if you pass them), shrinks images over 1400 px, then stores it and lists it under the ticket's Attachments; `inline: true` also puts an image in the description. A refused upload is deleted and nothing is stored or placed inline. The uploadId works once, for the member who made it, until its URL expires.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          key: KEY,
          uploadId: { type: "string", description: "From kanban_create_upload_url." },
          name: { type: "string", description: "Optional: a different file name from the one given in step 1." },
          inline: { type: "boolean", description: "Also place the image in the description (images only)." },
          caption: { type: "string", description: "Optional caption, shown under an inline image. Up to 300 characters." },
          sha256: { type: "string", description: "Optional SHA-256 (hex) of the file; refused if the uploaded bytes differ." },
          size: { type: "integer", minimum: 1, description: "Optional size in bytes; refused if the uploaded bytes differ." },
        },
        required: ["key", "uploadId"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const ref = db().collection("kanbanUploads").doc(String(args.uploadId || "-").replace(/[^A-Za-z0-9]/g, "").slice(0, 64) || "-");
        const snap = await ref.get();
        const up = snap.exists ? snap.data() : null;
        if (!up || up.email !== session.email || up.key !== key) return toolError("No such upload for this ticket. Make one with kanban_create_upload_url.");
        const bucket = h.bucket ? h.bucket() : require("firebase-admin/storage").getStorage().bucket(BUCKET);
        const discard = async () => { try { await ref.delete(); } catch (e) { /* best effort */ } try { await bucket.file(up.stagingPath).delete(); } catch (e) { /* best effort */ } };
        if (Date.now() > up.expiresAt) { await discard(); return toolError("That upload URL has expired. Make a new one with kanban_create_upload_url. Nothing was attached."); }
        const contentType = up.contentType;
        const meta = attachMeta({ name: args.name || up.name, caption: args.caption != null ? args.caption : up.caption, sha256: args.sha256 || up.sha256, size: args.size || up.size }, contentType);
        if (meta.error) return toolError(meta.error);
        let bytes;
        try { [bytes] = await bucket.file(up.stagingPath).download(); }
        catch (err) { return toolError("Nothing has been uploaded to that URL yet. PUT the file with the headers kanban_create_upload_url returned, then call this again."); }
        if (bytes.length > ATTACH_MAX_BYTES) { await discard(); return toolError(`That file is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is 5 MB. Nothing was attached.`); }
        const bad = await checkAttachBytes(bytes, contentType, meta);
        if (bad) { await discard(); return toolError(bad); }
        if (args.inline && !contentType.startsWith("image/")) return toolError("Only an image can go inline in the description; a pdf is attached.");
        if ((cur.attachments || []).length >= ATTACH_MAX_PER_TICKET) { await discard(); return toolError(`${key} already has ${ATTACH_MAX_PER_TICKET} attachments, the most a ticket holds.`); }
        const r = await storeAttachment({ key, session, name: meta.name, contentType, bytes, caption: meta.caption, inline: !!args.inline });
        await discard();
        if (r.error) return toolError(r.error);
        await audit(session, "kanban_attach_uploaded", { key, name: meta.name, contentType, size: r.size, inline: !!args.inline, uploadId: ref.id });
        return textResult(Object.assign({ attached: true, key }, r.out));
      },
    },
    {
      name: "kanban_remove_attachment",
      description: "Staff Kanban: remove one attachment from a ticket — by `path` (from kanban_get_task or the attach result) or by `name` when only one has it. It leaves the ticket's Attachments, its file is deleted from Storage, its inline image and caption are taken out of the description, and the card's attachment count drops by one. Other attachments and the rest of the description are untouched. Logged in the activity and the audit log.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: { key: KEY, path: { type: "string", description: "The attachment's storage path, e.g. kanban/PH-24/….png." }, name: { type: "string", description: "The attachment's file name, if the path isn't to hand." } },
        required: ["key"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const path = String(args.path || "").trim(), name = String(args.name || "").trim();
        if (!path && !name) return toolError("Give the attachment's path or name (kanban_get_task lists them).");
        const list = cur.attachments || [];
        const hits = list.filter((a) => (path ? a.path === path : a.name === name));
        if (!hits.length) return toolError(`${key} has no attachment ${path || name}; kanban_get_task lists them.`);
        if (hits.length > 1) return toolError(`${hits.length} attachments on ${key} are called ${name}; pass the path of the one to remove: ${hits.map((a) => a.path).join(", ")}.`);
        const target = hits[0];
        const ref = tasks().doc(key);
        let removedInline = false;
        const left = await db().runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return null;
          const t = Object.assign({ key }, snap.data());
          const attachments = (t.attachments || []).filter((a) => !(a.path === target.path && a.url === target.url));
          if (attachments.length === (t.attachments || []).length) return null;
          const description = withoutImage(t.description || "", target.url);
          removedInline = description !== (t.description || "");
          const patch = Object.assign({ attachments }, stamp(session.email));
          if (removedInline) { patch.description = description; Object.assign(patch, derived(Object.assign({}, t, { description }))); }
          tx.update(ref, patch);
          putCard(tx, key, Object.assign({}, t, patch), session.email);
          activity(tx, key, session.email, [`removed attachment ${target.name} over MCP`]);
          return attachments.length;
        });
        if (left == null) return toolError(`${key} no longer has that attachment.`);
        let fileDeleted = false;
        if (ownsFile(key, target.path)) {
          try { const bucket = h.bucket ? h.bucket() : require("firebase-admin/storage").getStorage().bucket(BUCKET); await bucket.file(target.path).delete(); fileDeleted = true; }
          catch (err) { logger.warn("kanban attachment file not deleted", { key, path: target.path, error: String(err && err.message ? err.message : err) }); }
        }
        await audit(session, "kanban_remove_attachment", { key, name: target.name, path: target.path || null, inline: removedInline });
        return textResult({ removed: true, key, name: target.name, path: target.path || null, removedFromDescription: removedInline, fileDeleted, attachments: left });
      },
    },
    {
      name: "kanban_capture_screenshot",
      description: "Staff Kanban: the board opens a page in headless Chromium, screenshots it and puts the picture on a ticket, so no image data goes through MCP. The page must be on an artifact domain (offline2online.github.io, rawcdn.githack.com); usually the artifact URL plus a hash route. The image is stored as an attachment and placed in the description, replacing any \"Screenshot: …\" line (or an earlier capture). A page that answers non-200, says it doesn't exist or redirects off its route is reported and nothing is attached. Default viewport 1440×900, full page; pass selector (a CSS selector) to crop to one chart or section, or selectors (up to 4) to put several elements in one image: if an element never appears the capture fails and nothing is attached. Counts against the 60 files an hour per member. For several pages use kanban_capture_screenshots.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: Object.assign({ key: KEY }, CAPTURE_PROPS),
        required: ["key", "url"], additionalProperties: false,
      },
      async run(args, session) {
        const r = await captureOne(session, args, args);
        await audit(session, "kanban_capture_screenshot", { key: r.key || String(args.key || ""), ok: r.ok, url: String(args.url || "").slice(0, 300) });
        return r.ok ? textResult(r) : toolError(`${r.key || args.key}: ${r.error} Nothing was attached.`);
      },
    },
    {
      name: "kanban_capture_screenshots",
      description: `Staff Kanban: kanban_capture_screenshot for a list of {key, url} pairs in one call, e.g. every page epic of a project (up to ${capture.LIMITS.batchMax} pages, captured one after another). Each page is reported on its own: a failed page (not on an allowed domain, non-200, not found, redirected) has ok: false and the reason, and nothing is attached for it; the others still go through. Viewport, wait, caption, selector(s) and padding apply to every page unless the pair sets its own; give each pair its own selector to crop each ticket to its own chart.`,
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: Object.assign({
          items: {
            type: "array", minItems: 1, maxItems: capture.LIMITS.batchMax,
            items: { type: "object", properties: Object.assign({ key: KEY }, CAPTURE_PROPS), required: ["key", "url"], additionalProperties: false },
            description: "The pages: [{key, url}], each optionally with its own caption, width, height, fullPage, waitMs, selector, selectors or padding.",
          },
        }, CAPTURE_PROPS),
        required: ["items"], additionalProperties: false,
      },
      async run(args, session) {
        const items = Array.isArray(args.items) ? args.items : [];
        if (!items.length) return toolError("items is required: a list of {key, url}.");
        if (items.length > capture.LIMITS.batchMax) return toolError(`At most ${capture.LIMITS.batchMax} pages in one call; send the rest in another.`);
        const defaults = {};
        for (const f of ["width", "height", "fullPage", "waitMs", "caption", "selector", "selectors", "padding"]) if (args[f] !== undefined) defaults[f] = args[f];
        const started = Date.now();
        const results = [];
        for (const it of items) {
          if (Date.now() - started > capture.LIMITS.batchBudgetMs) { results.push({ ok: false, key: String((it && it.key) || ""), url: String((it && it.url) || ""), error: "Not attempted: the call ran out of time. Send this page again." }); continue; }
          results.push(await captureOne(session, it || {}, defaults));
        }
        const ok = results.filter((r) => r.ok).length;
        await audit(session, "kanban_capture_screenshots", { pages: results.length, ok, failed: results.length - ok });
        const out = { captured: ok, failed: results.length - ok, results };
        return ok === 0 ? Object.assign(toolError(`None of the ${results.length} pages could be captured: ${results.map((r) => `${r.key}: ${r.error}`).join(" | ")}`), { structuredContent: out }) : textResult(out);
      },
    },
    {
      name: "kanban_comment",
      description: "Staff Kanban: comment on a ticket, labelled with your email. Comments are for people: at most 2 lines and 160 characters, in plain words, saying what happened and what happens next. A longer one is not refused: its full text goes to the ticket's agent context and the thread shows a short version. Put working detail there yourself with append_ticket_context (the key as itemId). Mention people by email in `mention` to notify them; the assignee, reporter and watchers are notified too (the board's notification trigger does it).",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: { key: KEY, text: { type: "string", description: "The comment. Over 2 lines or 160 characters it is shortened and kept in full in the agent context." }, mention: { type: "array", items: { type: "string" }, description: "Emails of people to notify." } },
        required: ["key", "text"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const text = String(args.text || "").trim();
        if (!text) return toolError("text is required.");
        const members = new Set((await people(session)).map((p) => p.email));
        const mention = [...new Set((args.mention || []).map((e) => String(e).trim().toLowerCase()))].filter((e) => members.has(e) && e !== session.email);
        const said = kanbanContext.commentWrite(db(), key, { author: session.email, text });
        const b = db().batch();
        b.set(tasks().doc(key).collection("comments").doc(), { author: session.email, html: asHtml(said.text), text: said.text, mentions: mention, via: "mcp", ...(said.contextId ? { contextId: said.contextId } : {}), at: FieldValue.serverTimestamp() });
        said.write(b); // the full text and its short form in one commit
        b.update(tasks().doc(key), Object.assign({ commentCount: FieldValue.increment(1) }, stamp(session.email)));
        putCard(b, key, Object.assign({}, cur, { commentCount: (cur.commentCount || 0) + 1 }), session.email);
        await b.commit();
        await audit(session, "kanban_comment", { key, chars: text.length, mentions: mention.length });
        return textResult({ added: true, key, author: session.email, notified: mention, ...shortenedNote(said, key) });
      },
    },
    {
      name: "kanban_edit_comment",
      description: "Staff Kanban: edit a comment you wrote (commentId comes from kanban_get_task). Others' comments can't be edited. People newly named in `mention` are notified; those already named are not.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: { key: KEY, commentId: { type: "string" }, text: { type: "string", description: "The new text; over 2 lines or 160 characters it is shortened, as kanban_comment does." }, mention: { type: "array", items: { type: "string" }, description: "Emails of everyone the comment should mention." } },
        required: ["key", "commentId", "text"], additionalProperties: false,
      },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const ref = tasks().doc(key).collection("comments").doc(String(args.commentId || "-"));
        const c = await ref.get();
        if (!c.exists) return toolError(`No comment ${args.commentId} on ${key}; kanban_get_task lists the ids.`);
        // A comment written while signed in with a second address of the same person is theirs too (KB-PPL-3).
        if (core.canonicalEmail(c.data().author) !== session.email) return toolError("You can only edit your own comments.");
        const text = String(args.text || "").trim();
        if (!text) return toolError("text is required.");
        const members = new Set((await people(session)).map((p) => p.email));
        const mention = [...new Set((args.mention || []).map((e) => String(e).trim().toLowerCase()))].filter((e) => members.has(e) && e !== session.email);
        const said = kanbanContext.commentWrite(db(), key, { author: session.email, text });
        const b = db().batch();
        b.update(ref, { html: asHtml(said.text), text: said.text, mentions: mention, contextId: said.contextId || FieldValue.delete(), editedAt: FieldValue.serverTimestamp() });
        said.write(b);
        activity(b, key, session.email, ["edited a comment"]);
        await b.commit();
        await audit(session, "kanban_edit_comment", { key, commentId: ref.id, chars: text.length });
        return textResult({ edited: true, key, commentId: ref.id, ...shortenedNote(said, key) });
      },
    },
    {
      name: "kanban_delete_comment",
      description: "Staff Kanban: delete a comment you wrote, or any comment if you are an admin (commentId comes from kanban_get_task).",
      scope: "board.write",
      inputSchema: { type: "object", properties: { key: KEY, commentId: { type: "string" } }, required: ["key", "commentId"], additionalProperties: false },
      async run(args, session) {
        const key = normKey(args.key);
        const cur = key && await getTask(key);
        if (!cur) return toolError(`No ticket ${args.key}.`);
        const ref = tasks().doc(key).collection("comments").doc(String(args.commentId || "-"));
        const c = await ref.get();
        if (!c.exists) return toolError(`No comment ${args.commentId} on ${key}; kanban_get_task lists the ids.`);
        if (core.canonicalEmail(c.data().author) !== session.email && session.role !== "admin") return toolError("You can only delete your own comments; an admin can delete anyone's.");
        const n = Math.max(0, (cur.commentCount || 0) - 1);
        const b = db().batch();
        b.delete(ref);
        b.update(tasks().doc(key), Object.assign({ commentCount: FieldValue.increment(-1) }, stamp(session.email)));
        putCard(b, key, Object.assign({}, cur, { commentCount: n }), session.email);
        activity(b, key, session.email, ["deleted a comment"]);
        await b.commit();
        await audit(session, "kanban_delete_comment", { key, commentId: ref.id, ownComment: core.canonicalEmail(c.data().author) === session.email });
        return textResult({ deleted: true, key, commentId: ref.id, commentCount: n });
      },
    },
    {
      name: "kanban_list_notifications",
      description: "Staff Kanban: your notifications — assigned to you, comments on tickets you own or watch, @mentions (a move between columns notifies nobody) — unread first, newest first. Answers \"what's new for me on the board?\".",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: { unread_only: { type: "boolean", description: "Only the unread ones." }, limit: { type: "integer", minimum: 1, maximum: 100, description: "Of your newest notifications (default 30)." } },
        additionalProperties: false,
      },
      async run(args, session) {
        const n = Math.min(args.limit || 30, 100);
        const mine = db().collection("kanbanNotifications").where("to", "==", session.email);
        const [snap, unread, first] = await Promise.all([mine.orderBy("at", "desc").limit(n).get(), mine.where("read", "==", false).count().get(), fullNamer()]);
        const at = (d) => { const t = d.at; return t && t.toDate ? t.toDate().toISOString() : t || null; };
        let list = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
        if (args.unread_only) list = list.filter((x) => !x.read);
        list.sort((a, b) => (a.read === b.read ? 0 : a.read ? 1 : -1));
        return textResult({
          unreadCount: unread.data().count, returned: list.length,
          notifications: list.map((x) => ({ id: x.id, read: !!x.read, kind: x.kind, via: x.via || null, key: x.taskKey, title: x.taskTitle || "", from: x.from || null, fromName: first(x.from), at: at(x), message: describe(x, first) })),
        });
      },
    },
    {
      name: "kanban_my_work",
      description: "Staff Kanban: your own work in one call — your open tickets grouped by column, the overdue ones, those due this week (today to Sunday), your flagged ones and how many notifications are unread. The board's \"My tasks\".",
      scope: "board.read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run(args, session) {
        const [loaded, first, unread] = await Promise.all([
          loadTasks({ assignee: session.email }),
          fullNamer(),
          db().collection("kanbanNotifications").where("to", "==", session.email).where("read", "==", false).count().get(),
        ]);
        const mine = loaded.list.filter((t) => t.open !== false && core.canonicalEmail(t.assignee || "") === session.email);
        mine.sort((a, b) => (a.rank || 0) - (b.rank || 0));
        const today = new Date().toISOString().slice(0, 10);
        const sunday = new Date(today + "T12:00:00Z"); sunday.setUTCDate(sunday.getUTCDate() + ((7 - sunday.getUTCDay()) % 7));
        const weekEnd = sunday.toISOString().slice(0, 10);
        const slim = (t) => ({ key: t.key, title: t.title, status: core.statusLabel(t.status, t.resolution), due: t.due || null, priority: t.priority || null });
        return textResult({
          member: session.email, today, weekEnd, open: mine.length, truncated: loaded.truncated,
          columns: core.STATUSES.filter((s) => s.key !== "done").map((s) => {
            const list = mine.filter((t) => t.status === s.key);
            return { status: s.key, label: s.label, count: list.length, tasks: list.map((t) => summary(t, first)) };
          }).filter((c) => c.count),
          overdue: mine.filter((t) => t.due && t.due < today).sort((a, b) => a.due.localeCompare(b.due)).map(slim),
          dueThisWeek: mine.filter((t) => t.due && t.due >= today && t.due <= weekEnd).sort((a, b) => a.due.localeCompare(b.due)).map(slim),
          flagged: mine.filter((t) => t.flagged).map(slim),
          unreadNotifications: unread.data().count,
          board: BOARD_URL,
        });
      },
    },
    {
      name: "kanban_active_context",
      description: "Staff Kanban: what a person is working on, in one call, so an agent can start straight away: each of their tickets in In Progress, then in Ready for Dev, with its agent context's current state (what is being done, decisions, what is left). Backlog tickets are left out, because the person has not checked them yet. Yours by default; an admin can name another member in `assignee`. A ticket with no current state yet has the start of its description instead. get_ticket_context (the key as itemId) has the history, set_ticket_state rewrites a current state.",
      scope: "board.read",
      inputSchema: { type: "object", properties: { assignee: PERSON }, additionalProperties: false },
      async run(args, session) {
        const who = core.canonicalEmail(String(meOr(args.assignee, session) || session.email).trim().toLowerCase());
        if (who !== session.email && session.role !== "admin") return toolError("You can ask for your own active context only; an admin can ask for another person's.");
        if (who !== session.email && !(await people(session)).some((p) => String(p.email || "").toLowerCase() === who)) return toolError(`${who} is not a member (kanban_list_people lists them).`);
        const found = await Promise.all(kanbanContext.ACTIVE_STATUSES.map((status) => tasks().where("assignee", "==", who).where("status", "==", status).get()));
        const mine = found.flatMap((s) => s.docs.map((d) => Object.assign({}, d.data(), { key: d.id })));
        const list = await kanbanContext.activeContext(db(), mine);
        return textResult({ member: who, tickets: list.length, columns: kanbanContext.ACTIVE_STATUSES.map((s) => core.statusLabel(s, null)), active: list });
      },
    },
    {
      name: "kanban_mark_notifications_read",
      description: "Staff Kanban: mark your notifications read — pass `ids` (from kanban_list_notifications) or `all: true`. The bell on the open board updates without a reload.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "string" }, maxItems: 100 }, all: { type: "boolean" } }, additionalProperties: false },
      async run(args, session) {
        if (!args.all && !(args.ids && args.ids.length)) return toolError("Pass ids, or all: true.");
        const col = db().collection("kanbanNotifications");
        let refs;
        if (args.all) refs = (await col.where("to", "==", session.email).where("read", "==", false).limit(450).get()).docs.map((d) => d.ref);
        else {
          const snaps = await Promise.all([...new Set(args.ids.map(String))].map((id) => col.doc(id).get()));
          refs = snaps.filter((x) => x.exists && x.data().to === session.email && !x.data().read).map((x) => x.ref);
        }
        const b = db().batch();
        refs.forEach((r) => b.update(r, { read: true }));
        if (refs.length) await b.commit();
        // Their read notifications older than 30 days go with it.
        const pruned = await notify.pruneReadFor(session.email);
        await audit(session, "kanban_mark_notifications_read", { count: refs.length, all: !!args.all, pruned });
        const unread = await col.where("to", "==", session.email).where("read", "==", false).count().get();
        return textResult({ marked: refs.length, unreadCount: unread.data().count });
      },
    },
  ];
  // An alias signs in as its owner (core.PERSON_ALIASES): the session, and
  // every person an argument names, resolve to the canonical address before
  // a tool runs, so the alias is never assigned, notified or credited.
  const asPerson = (v) => (typeof v === "string" && v.includes("@") ? core.canonicalEmail(v) : v);
  return tools.map((t) => Object.assign({}, t, {
    description: `${t.description} ${KANBAN_SCOPE}`,
    async run(args, session) {
      const a = Object.assign({}, args);
      for (const k of ["assignee", "reporter"]) if (k in a) a[k] = asPerson(a[k]);
      if (Array.isArray(a.mention)) a.mention = a.mention.map(asPerson);
      const as = session && Object.assign({}, session, { email: core.canonicalEmail(session.email) });
      const timing = { detail: {} };
      if (as) timings.set(as, timing);
      const t0 = Date.now();
      try {
        return await t.run(a, as);
      } finally {
        if (as) await h.audit(as, t.name, Object.assign({}, timing.detail, { ms: Date.now() - t0 }));
      }
    },
  }));
}

module.exports = { cardData, derived, firstRank, clearCaches, imageResizer, captureRenderer: capture.renderer, ATTACH_MAX_BYTES, syncMemberDirectoryWrite, syncWholeDirectory, handleAgentFill, handleVoiceMentions, handleDirectorySync, handleBackfill, backfillSlice, handleBackfillLinks, backfillLinksSlice, boardCollection, kanbanTools, KANBAN_SCOPE, claudeDraft, draftFromClaude, cleanContext, AGENT_MODEL, DRAFT_SCHEMA };
