"use strict";
// Ticket context (9Gxdfdteegh4JzjnJ1La, 22 Dec 2026): two layers per ticket.
//
// People read the comments (`backlogItems/{id}.notes`): an agent's or the
// automation's comment is at most 2 lines and 160 characters, in plain words.
// Agents read the context file, which the board never loads:
//   backlogItems/{id}/context/state          "Current state": rewritten each session
//   backlogItems/{id}/contextHistory/{entry} "History": one document per entry
// One document per history entry is what makes an append safe when two sessions
// write at once (each creates its own) and keeps the file clear of Firestore's
// 1 MiB document limit; a very long entry is split into parts.
//
// The limit is enforced where a comment is written: the MCP tools and the
// automation's appendNote shorten at source, and shortenStoredNotes (a trigger
// on every ticket write) catches everything else, a session writing straight
// to Firestore included. Nothing is refused and nothing is lost: the full text
// is stored in the same write that shortens the comment. A comment typed by a
// person is never touched.
//
// A Staff Kanban ticket keeps its file the same way, under its PH key
// (R5nDyepqJ5b6v34kp4X2): kanbanTasks/{PH-n}/context/state and
// /contextHistory. Everything below takes either kind of id; what only the
// Staff Kanban needs is in kanban-context.js.
const crypto = require("crypto");
const { automationShort } = require("./note-shorts");
const { isKanbanKey } = require("./build-order");

const NOTE_MAX_CHARS = 160;
const NOTE_MAX_LINES = 2;
const STATE_MAX_CHARS = 100000;
// UTF-16 units per stored entry: at most 3 bytes each, so well under 1 MiB.
const ENTRY_MAX_CHARS = 250000;
const STATE_COLLECTION = "context";
const STATE_DOC = "state";
const HISTORY_COLLECTION = "contextHistory";
const PIPELINE_AUTHOR = "backlog-automation";
const FALLBACK = "Full note saved in the agent context.";

const hash = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");
function toMs(v) {
  if (v == null) return NaN;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "object" && (v.seconds != null || v._seconds != null)) return Number(v.seconds ?? v._seconds) * 1000;
  return typeof v === "number" ? v : Date.parse(String(v));
}
const isoOf = (v) => { const ms = toMs(v); return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };

// ── Whose comment is it ───────────────────────────────────────────────────
// Agents and the automation sign with a name ("claude", "aidan",
// "backlog-automation"); a person signs with their address, or "viewer". An
// agent writing over MCP signs with its member's address, so the server marks
// those comments `via: "mcp"` (and its own, signed for a person, `via: "board"`).
function isAgentNote(n) {
  if (!n || typeof n !== "object" || typeof n.text !== "string") return false;
  if (n.via) return true;
  const author = String(n.author || "");
  return !!author && author !== "viewer" && !author.includes("@");
}

// ── Plain words ───────────────────────────────────────────────────────────
const TAG_RE = /^\s*\[(build|docs-impact|ph-reviewer|advisor|pre-flight|spec-sync-check)(?:\s*·[^\]]*)?\]\s*/i;
const KINDS = ["build", "docs-impact", "ph-reviewer", "advisor", "pre-flight", "spec-sync-check", "comment", "pipeline", "note", "state"];
const SHA_RE = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/;
const MODEL_RE = /\bclaude-(?:opus|sonnet|haiku|fable)[\w.-]*(?:\[[^\]]*\])?/i;
const PATH_RE = /(?:[\w@.-]+\/)+[\w@.-]+\.\w{1,5}\b(?::\d+)?|\b[\w-]+(?:\.[\w-]+)*\.(?:js|mjs|cjs|ts|tsx|jsx|md|json|yml|yaml|css|html|php|rules|sh|py)\b(?::\d+)?/;
const URL_RE = /https?:\/\/[^\s<>]*[^\s<>().,;:!?"'`]/;
const global = (re) => new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
const hasDetail = (s) => SHA_RE.test(s) || MODEL_RE.test(s) || PATH_RE.test(s) || URL_RE.test(s);

const lineCount = (text) => String(text).trim().split(/\r?\n/).length;
const overLimit = (text) => String(text).trim().length > NOTE_MAX_CHARS || lineCount(text) > NOTE_MAX_LINES;
// What an agent's comment may not carry: a commit id, a model id or a list of files.
function hasAgentDetail(text) {
  return SHA_RE.test(text) || MODEL_RE.test(text) || (String(text).match(global(PATH_RE)) || []).length > 1;
}
// Does this stored comment have to be shortened? One already shortened never does.
// An automation message inside the limit still takes its written short form when
// it names a field or a branch ("revertRequested has been cleared").
const TECHNICAL_RE = /`|\b[a-z]+[A-Z]\w*/;
function needsShortening(n) {
  if (!isAgentNote(n) || n.contextId || !n.text.trim()) return false;
  return overLimit(n.text) || (n.via !== "mcp" && hasAgentDetail(n.text)) || (n.author === PIPELINE_AUTHOR && TECHNICAL_RE.test(n.text) && !!writtenShort(n.text));
}

// What a person does not read is replaced by a word, never cut out: "failed on
// this ticket's own commit abc1234" cut to "failed on this ticket's own", and a
// sentence naming a workflow file lost its subject. Only a trailing "at abc1234"
// or ": <link>" goes, words and all.
const DETERMINER = "(?:the|this|that|its|their|own|each|every|\\w+'s)";
const NOUNS = [
  [URL_RE, "link", new RegExp(`(?:\\s*[:–—-]|\\s+(?:at|see|via|on|in|from))?\\s*(?:${URL_RE.source})(?=[\\s.,;:)]*(?:$|[.;]\\s))`, "g")],
  [SHA_RE, "commit", new RegExp(`\\s+(?:as|at|in)\\s+(?:${SHA_RE.source})`, "g")],
  [PATH_RE, "file", null],
].map(([re, noun, drop]) => {
  const list = `(?:${re.source})(?:(?:,? and |, )(?:${re.source}))*`;
  return { noun, drop, re: new RegExp(`(?:\\b(${DETERMINER}) )?(?:\\b(?:commits?|files?) )?(${list})(?: (?:file|commit)s?\\b)?`, "gi"), one: global(re) };
});
function plainLine(line) {
  let s = String(line).slice(0, 2000) // a comment is 160: the patterns below are slow on an endless line
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/\*\*|__/g, "").replace(/`/g, "")
    .replace(/\s*\([^()]*\)/g, (m) => (hasDetail(m) ? "" : m)).replace(global(MODEL_RE), "Claude");
  for (const { noun, drop, re, one } of NOUNS) {
    if (drop) s = s.replace(drop, "");
    s = s.replace(re, (m, det, list) => {
      const many = (list.match(one) || []).length > 1;
      return det ? `${det} ${noun}${many ? "s" : ""}` : many ? `some ${noun}s` : `a ${noun}`;
    });
  }
  return s
    .replace(/\s+/g, " ").replace(/\s+([.,;:!?)])/g, "$1").replace(/([,;:])(?=[.,;:])/g, "").replace(/[\s:,;(–—-]+$/, "").trim();
}
// Words that say something: the nouns plainLine puts in do not count.
const words = (s) => (s.replace(/\b(?:some|a) (?:file|commit|link)s?\b/gi, " ").match(/[\p{L}\p{N}]{2,}/gu) || []).length;
// A sentence about the note itself ("Built by …", "Model: …") or one that only
// introduces a list says nothing on its own, unless it says what went wrong.
const ABOUT_RE = /^\s*(?:\*\*)?(?:(?:Re)?built (?:by|on)|Rebuild after|Attempt|Base|Model|Batch|Reviewed by|Review of|Commits read)\b/i;
const TROUBLE_RE = /\b(?:fail\w*|error|conflict\w*|refus\w*|block\w*|revert\w*|reject\w*|could not|couldn't|cannot|can't|did not|didn't|not|never|kicked back)\b/i;
function sentences(text) {
  const out = [];
  let fence = false;
  for (const raw of String(text).split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence || !raw.trim() || /^\s*#{1,6}\s/.test(raw) || /^\s*\|/.test(raw)) continue;
    for (const s of raw.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'“(])/u)) {
      const line = plainLine(s);
      if (words(line) >= 2) out.push({ line, says: TROUBLE_RE.test(line) || !(ABOUT_RE.test(s) || /:\s*$/.test(s)) });
    }
  }
  return out;
}
function clip(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:(]+$/, "").replace(/[\uD800-\uDBFF]$/, "")}…`;
}

// The heads other code finds a comment by (test-rounds.js and
// rejection-summary.js read the send-back lines, test-rounds-view.js the first
// build). They are kept word for word at the front of the short comment.
const HEADS = [
  /^Sent back automatically \(Failed testing \[[^\]]+\]\):\s*(?:Why:\s*)?/,
  /^Failed testing \[[^\]]+\](?: \(via MCP\))?:\s*/,
  /^Ejected from train \[[^\]]+\]:\s*/,
  /^Not sent back: main is broken, not this ticket\.\s*/,
  /^Not built yet:\s*/, // run-backlog-automation.js says it once
];

// The automation's own messages each have a written short form (note-shorts.js).
const writtenShort = (text) => automationShort(text, { plain: plainLine, clip });

// The short comment for `text`: its tag or head, what happened, and (when the
// note has a "Next:" line) what happens next. `short` is the writer's own
// wording for the body, used when it gives one. What is worked out below is for
// the notes of a session or a person's agent, whose words are not known beforehand.
function shortText(text, { short = null } = {}) {
  const full = String(text).trim();
  const written = !short && writtenShort(full);
  if (written) return written;
  const tag = TAG_RE.exec(full);
  const head = tag ? `[${tag[1].toLowerCase()}] ` : ((HEADS.map((re) => re.exec(full)).find(Boolean) || [""])[0].replace(/\s+/g, " "));
  const body = tag ? full.slice(tag[0].length) : full.slice(head ? HEADS.map((re) => re.exec(full)).find(Boolean)[0].length : 0);
  const room = NOTE_MAX_CHARS - head.length;
  if (short) return `${head}${clip(String(short).replace(/\s+/g, " ").trim(), room)}`.trim();
  if (tag && tag[1].toLowerCase() === "docs-impact") {
    const none = /^No doc impact:\s*([^\n]*)/i.exec(body);
    if (none) return `${head}${clip(`No doc impact: ${none[1] && !hasDetail(none[1].slice(0, 2000)) ? plainLine(none[1]) : "the reason is in the agent context."}`, room)}`;
    if (/^Updated:/i.test(body)) return `${head}Documents updated with this change.`;
  }
  const next = /^\s*(?:[-*]\s*)?\**Next:?\**:?\s*(\S.*)$/im.exec(body);
  const list = sentences(next ? body.replace(next[0], "") : body);
  const first = (list.find((s) => s.says) || list[0] || { line: "" }).line;
  const what = first ? first.charAt(0).toUpperCase() + first.slice(1) : FALLBACK;
  if (!next) return `${head}${clip(what, room)}`.trim();
  const then = clip(`Next: ${plainLine(next[1])}`, Math.min(80, room - 20));
  return `${head}${clip(what, room - then.length - 1)}\n${then}`.trim();
}

// ── What machine readers still need ───────────────────────────────────────
// Some code reads the words of a comment, not its prefix: does a PH Website
// ticket have a WordPress side (train-lock.js), which competitors and questions
// is it "Aimed at:" (visibility-core.js), was something decided (the search
// index). A shortened comment carries those few words in `signals`, so they
// are read exactly as before. The board does not show it.
const WORDPRESS_SIDE_RE = /\b(?:wordpress|elementor|snippets?|posts?|wp-admin|plugins?|shortcodes?|widgets?|angie|ph-wordpress|deploy recipe)\b/i;
const AIMED_LINE_RE = /^[\s>*_-]*aimed at:[*_\s]*.+$/i;
const DECIDED_LINE_RE = /\b(?:decided|decision|agreed|settled|ruled out|signed off)\b/i;
function signalsOf(full, short) {
  const lines = String(full).split(/\r?\n/);
  const out = lines.filter((l) => AIMED_LINE_RE.test(l)).slice(0, 10).map((l) => l.trim().slice(0, 500));
  const decided = !DECIDED_LINE_RE.test(short) && lines.find((l) => DECIDED_LINE_RE.test(l));
  if (decided) out.push(clip(plainLine(decided), 240));
  const wp = !WORDPRESS_SIDE_RE.test([short, ...out].join("\n")) && WORDPRESS_SIDE_RE.exec(full);
  if (wp) out.push(wp[0]);
  return out.join("\n");
}
// The text of a comment for code that reads its words.
const noteText = (n) => (n && typeof n.text === "string" ? (typeof n.signals === "string" && n.signals ? `${n.text}\n${n.signals}` : n.text) : "");
// Is this stored comment what appending `text` gave? (A shortened one is not equal to its text.)
const isNoteOf = (n, text) => !!n && (n.text === text || (!!n.contextId && n.fullHash === hash(text)));

// ── From a comment to a history entry ─────────────────────────────────────
function kindOf(n) {
  const tag = TAG_RE.exec(n.text || "");
  if (tag) return tag[1].toLowerCase();
  if (n.author === PIPELINE_AUTHOR) return "pipeline";
  return n.via === "mcp" ? "comment" : "note";
}
// Same comment, same id: writing it twice stores it once.
const entryIdOf = (n) => `n-${hash([n.author, isoOf(n.at) || "", n.text].join("\n")).slice(0, 24)}`;

// One entry as the documents that hold it: [{ id, data }]. `at` is always a
// Date, so the history sorts by one type.
function entryDocs(id, { at, author, kind, text }) {
  const ms = toMs(at);
  const base = { at: new Date(Number.isFinite(ms) ? ms : Date.now()), author: String(author || "agent"), kind: KINDS.includes(kind) ? kind : "note" };
  const parts = [];
  for (let i = 0; i < text.length;) {
    let end = Math.min(i + ENTRY_MAX_CHARS, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
    parts.push(text.slice(i, end));
    i = end;
  }
  if (parts.length < 2) return [{ id, data: { ...base, text } }];
  const pad = String(parts.length).length;
  return parts.map((t, i) => ({ id: `${id}-p${String(i + 1).padStart(pad, "0")}`, data: { ...base, text: t, part: i + 1, parts: parts.length } }));
}

// { note, entries } for one agent comment over the limit, or null to store it
// as it is. The short comment keeps every other field (author, at, key, firstAt).
function shortenNote(n, opts = {}) {
  if (!needsShortening(n)) return null;
  const contextId = entryIdOf(n);
  const text = shortText(n.text, opts);
  const signals = signalsOf(n.text, text);
  return {
    note: { ...n, text, contextId, fullHash: hash(n.text), ...(signals ? { signals } : {}) },
    entries: entryDocs(contextId, { at: n.at, author: n.author, kind: kindOf(n), text: n.text }),
  };
}

// The whole of a ticket's stored comments: { notes, entries, loop } or null
// when nothing is over the limit. `keyed: false` leaves the automation's keyed
// comments alone: it replaces those by value, and shortens them itself.
// A card whose send-backs were never stored as fields has them read from its
// comments, so they are stored first (test-rounds.js).
function shortenNotes(item, { keyed = true } = {}) {
  const notes = Array.isArray(item && item.notes) ? item.notes : [];
  const entries = [];
  // A session that repeats a :commit adds its long note again, because the
  // stored one was shortened meanwhile: the same comment, so it goes.
  const stored = new Set(notes.map((n) => n && n.contextId).filter(Boolean));
  const next = [];
  for (const n of notes) {
    const r = n && n.key && !keyed ? null : shortenNote(n);
    if (r) entries.push(...r.entries);
    if (r && stored.has(r.note.contextId)) continue;
    if (r) stored.add(r.note.contextId);
    next.push(r ? r.note : n);
  }
  if (!entries.length) return null;
  const rounds = require("./test-rounds");
  const loop = rounds.hasStoredLoop(item) ? {} : rounds.backfillFields(item);
  return { notes: next, entries, loop: loop.sendBackCount ? loop : {} };
}

// ── Firestore (Admin SDK) ─────────────────────────────────────────────────
const ticketPath = (id) => (isKanbanKey(id) ? `kanbanTasks/${String(id).trim().toUpperCase()}` : `backlogItems/${id}`);
const statePath = (id) => `${ticketPath(id)}/${STATE_COLLECTION}/${STATE_DOC}`;
function itemRefOf(db, id) {
  return isKanbanKey(id) ? db.collection("kanbanTasks").doc(String(id).trim().toUpperCase()) : db.collection("backlogItems").doc(String(id));
}
const stateRef = (itemRef) => itemRef.collection(STATE_COLLECTION).doc(STATE_DOC);
const historyRef = (itemRef, id) => (id ? itemRef.collection(HISTORY_COLLECTION).doc(id) : itemRef.collection(HISTORY_COLLECTION).doc());

// The trigger's body. A transaction on the ticket as it is now, so a comment
// added meanwhile is kept, and the full text and its short form land together.
async function shortenStoredNotes(db, itemId, opts = {}) {
  const ref = itemRefOf(db, itemId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return 0;
    const plan = shortenNotes(snap.data() || {}, opts);
    if (!plan) return 0;
    for (const e of plan.entries) tx.set(historyRef(ref, e.id), e.data);
    tx.update(ref, { notes: plan.notes, ...plan.loop });
    return plan.entries.length;
  });
}

// A comment added by a server-side writer: { note, write(batchOrTx) }.
function prepareNote(itemRef, note, opts) {
  const r = shortenNote(note, opts);
  return {
    note: r ? r.note : note, shortened: !!r,
    write: (w) => { for (const e of r ? r.entries : []) w.set(historyRef(itemRef, e.id), e.data); },
  };
}

// The version of the current state being replaced goes to the history. Same
// text and time, same id, so the MCP tool and the trigger archive it once.
function archivedState(before) {
  const text = before && typeof before.current === "string" ? before.current : "";
  if (!text.trim()) return [];
  return entryDocs(`s-${hash(`${isoOf(before.updatedAt) || ""}\n${text}`).slice(0, 24)}`, { at: before.updatedAt, author: before.updatedBy, kind: "state", text });
}
async function archiveReplacedState(db, itemId, before, after) {
  if (!before || (after && after.current === before.current)) return 0;
  const docs = archivedState(before);
  for (const e of docs) await historyRef(itemRefOf(db, itemId), e.id).set(e.data);
  return docs.length;
}

// Every comment's full text again, for a session that has to read an agent's
// comment on a person's behalf word for word (a decision relayed over MCP).
async function fullNotes(db, item, { max = 12 } = {}) {
  const notes = Array.isArray(item.notes) ? item.notes : [];
  const from = Math.max(0, notes.length - max);
  return Promise.all(notes.map(async (n, i) => {
    if (i < from || !n || n.via !== "mcp" || !n.contextId) return n;
    const snap = await historyRef(itemRefOf(db, item.id), n.contextId).get();
    const text = snap.exists ? (snap.data() || {}).text : null;
    return typeof text === "string" && text ? { ...n, text, full: true } : n;
  }));
}
async function readState(db, itemId) {
  const snap = await stateRef(itemRefOf(db, itemId)).get();
  return snap.exists ? snap.data() || {} : null;
}

// ── Going live: the final summary, and the file closes ────────────────────
const isLive = (item) => !!item && item.status === "published-live";
// The working state a final summary carries on: the state as it stands, or,
// when the ticket was reopened and nobody rewrote it, the one inside the last
// final summary, so a ticket closed twice does not nest summaries.
const FINAL_HEAD = "# Final summary";
const PRIOR_HEAD = "## Current state when it ";
function priorState(state) {
  const text = state && !state.closed && typeof state.current === "string" ? state.current.trim() : "";
  if (!text.startsWith(FINAL_HEAD)) return text;
  const at = text.indexOf(`\n${PRIOR_HEAD}`);
  return at < 0 ? "" : text.slice(text.indexOf("\n", at + 1) + 1).trim();
}
function finalSummary(item, state, docsImpact) {
  const day = (isoOf(item.mergedAt) || new Date().toISOString()).slice(0, 10);
  const prior = priorState(state);
  return [
    FINAL_HEAD,
    `**${String(item.title || "Untitled ticket").trim()}** went live on ${day}${item.prNumber ? ` (PR #${item.prNumber})` : ""}.`,
    `## What shipped\n${String(item.testSummary || item.desc || "Not recorded.").trim()}`,
    docsImpact ? `## Documents\n${docsImpact.replace(TAG_RE, "").trim()}` : "",
    prior ? `${PRIOR_HEAD}went live\n${prior}` : "",
  ].filter(Boolean).join("\n\n").slice(0, STATE_MAX_CHARS);
}
async function latestDocsImpact(db, itemId, item) {
  const n = (Array.isArray(item.notes) ? item.notes : []).filter((x) => x && /^\s*\[docs-impact\]/i.test(x.text || "")).pop();
  if (!n || !n.contextId) return n ? n.text : "";
  const snap = await historyRef(itemRefOf(db, itemId), n.contextId).get();
  return snap.exists ? String((snap.data() || {}).text || n.text) : n.text;
}
// On a status change: live writes the final summary and closes the file;
// leaving live for any other column but the archive opens it again.
// A Staff Kanban ticket closes when it is Completed or Withdrawn, with its own
// summary: `closes` and `summary` (kanban-context.js).
async function syncClosed(db, FieldValue, itemId, item, { closes = isLive(item), summary = null } = {}) {
  const ref = stateRef(itemRefOf(db, itemId));
  const state = await readState(db, itemId);
  if (closes) {
    if (state && state.closed) return "already-closed";
    const current = summary ? await summary(state) : finalSummary(item, state, await latestDocsImpact(db, itemId, item));
    await ref.set({ current, updatedAt: FieldValue.serverTimestamp(), updatedBy: PIPELINE_AUTHOR, closed: true, closedAt: FieldValue.serverTimestamp() }, { merge: true });
    return "closed";
  }
  if (!state || !state.closed || item.status === "archived") return null;
  await ref.set({ closed: false, closedAt: null }, { merge: true });
  return "reopened";
}

// Everything one ticket write needs: the trigger on backlogItems.
async function onTicketWritten(db, FieldValue, itemId, before, after, logger = console) {
  if (!after) return null;
  const out = {};
  // One failing never stops the other; a comment left long is taken at the ticket's next write.
  const attempt = async (what, fn) => { try { out[what] = await fn(); } catch (err) { logger.error(`ticket context: ${what} failed`, { itemId, error: String((err && err.message) || err) }); } };
  if (shortenNotes(after, { keyed: false })) await attempt("shortened", () => shortenStoredNotes(db, itemId, { keyed: false }));
  if (after.status !== (before || {}).status) await attempt("file", () => syncClosed(db, FieldValue, itemId, after));
  // Live, and sent from a Staff Kanban ticket: its final summary goes to that ticket's file too.
  if (isLive(after) && !isLive(before) && after.kanbanKey) await attempt("staff", () => require("./kanban-context").agentWentLive(db, itemId, after));
  return out;
}

// ── The tickets already on the board ──────────────────────────────────────
// Once, a few tickets per pipeline run: long agent comments move to the
// context file, and a live ticket gets its final summary. Archived tickets
// are left as they are. Safe to stop and repeat: a shortened comment is
// skipped, and an entry already stored is written over with itself.
const BACKFILL_MARKER = ["systemStatus", "ticketContextBackfill"];
const BACKFILL_STATUSES = ["backlog", "ready-for-testing", "ready-to-publish", "published-live"];
async function backfill(db, FieldValue, { limit = 40, logger = console } = {}) {
  const marker = db.collection(BACKFILL_MARKER[0]).doc(BACKFILL_MARKER[1]);
  const m = await marker.get();
  const done = m.exists ? m.data() || {} : {};
  if (done.finishedAt) return { skipped: true };
  let left = limit;
  let failed = 0;
  let tickets = 0;
  for (const status of BACKFILL_STATUSES) {
    const snap = await db.collection("backlogItems").where("status", "==", status).get();
    for (const d of snap.docs) {
      const item = d.data() || {};
      const long = !!shortenNotes(item);
      if (!long && !isLive(item)) continue;
      if (left <= 0) return { tickets, failed, more: true };
      try {
        const n = long ? await shortenStoredNotes(db, d.id) : 0;
        const closed = isLive(item) && (await syncClosed(db, FieldValue, d.id, (await d.ref.get()).data() || item)) === "closed";
        if (n || closed) { tickets += 1; left -= 1; }
      } catch (err) {
        failed += 1; left -= 1;
        logger.error("ticket context backfill: one ticket failed", { itemId: d.id, error: String((err && err.message) || err) });
      }
    }
  }
  // A ticket that keeps failing does not hold the marker open for ever.
  const attempts = (Number(done.attempts) || 0) + 1;
  await marker.set({ attempts, failed, ...(failed && attempts < 5 ? {} : { finishedAt: FieldValue.serverTimestamp() }) }, { merge: true });
  return { tickets, failed, more: !!failed && attempts < 5 };
}

// ── What a session is told ────────────────────────────────────────────────
const STATE_IN_FIRE_MAX = 6000;
const COMMENT_RULE = `Comments are for people: at most ${NOTE_MAX_LINES} lines and ${NOTE_MAX_CHARS} characters, in plain words: what happened, and what happens next. No commit ids, file lists, model ids or test logs. The board shortens a longer one and keeps the full text in the context file.`;
const HOW = 'ROUTINE_INSTRUCTIONS.md → "Ticket context".';
// The block on a build's fire text. state: the context/state document or null.
function buildContextBlock(item, state) {
  const current = state && typeof state.current === "string" ? state.current.trim() : "";
  const clipped = current.length > STATE_IN_FIRE_MAX;
  const deps = (Array.isArray(item.dependsOnItemIds) ? item.dependsOnItemIds : []).filter((x) => typeof x === "string");
  return `\n\n=== TICKET CONTEXT (read first) ===\n` +
    (current
      ? `Current state, last written ${isoOf(state.updatedAt) || "earlier"} by ${state.updatedBy || "an agent"}${clipped ? ` (the first ${STATE_IN_FIRE_MAX} characters; read the rest from ${statePath(item.id)})` : ""}. Start from it:\n${clipped ? current.slice(0, STATE_IN_FIRE_MAX) : current}\n`
      : `No current state has been written yet: ${statePath(item.id)}. This session writes the first one.\n`) +
    (deps.length ? `Tickets this one builds after have their own file; read each one's current state too: ${deps.map(statePath).join(", ")}.\n` : "") +
    `Before you finish, rewrite the current state (what is being done, decisions, what is left, files touched, open risks) and put the full pre-flight, advisor, build and docs-impact notes in the history. ${COMMENT_RULE} How: ${HOW}\n=== END TICKET CONTEXT ===`;
}
// The line on a review's and a deploy's fire text.
const SESSION_CONTEXT_LINE = `\n\nTICKET CONTEXT: before you start on a ticket, read its current state at backlogItems/<id>/${STATE_COLLECTION}/${STATE_DOC}; before you finish, rewrite it with where the ticket now stands and append your full log to its history. ${COMMENT_RULE} How: ${HOW}`;

module.exports = {
  NOTE_MAX_CHARS, NOTE_MAX_LINES, STATE_MAX_CHARS, ENTRY_MAX_CHARS, STATE_COLLECTION, STATE_DOC, HISTORY_COLLECTION, KINDS, TAG_RE,
  WORDPRESS_SIDE_RE, hash, isoOf, isAgentNote, needsShortening, shortText, shortenNote, shortenNotes, noteText, isNoteOf, entryIdOf, entryDocs, kindOf,
  stateRef, historyRef, itemRefOf, statePath, isKanbanKey, priorState, FINAL_HEAD, PRIOR_HEAD, clip, shortenStoredNotes, prepareNote, archivedState, archiveReplacedState, fullNotes, readState,
  finalSummary, syncClosed, onTicketWritten, backfill, buildContextBlock, SESSION_CONTEXT_LINE, COMMENT_RULE,
};
