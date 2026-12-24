"use strict";
// The Staff Kanban side of the ticket context file (KB-CTX, ticket
// R5nDyepqJ5b6v34kp4X2). The file itself, its format, its storage and its MCP
// tools are ticket-context.js's: a Staff Kanban ticket is only another id
// there (PH-n). This module adds what only this board needs:
//
//   commentWrite       an agent's comment on a ticket, cut to 2 lines, with its
//                      full text in the file (kanban_comment, kanban_edit_comment)
//   commentCreated     the same for a comment an agent wrote straight to Firestore
//   taskWritten        Completed or Withdrawn writes the final summary and closes
//                      the file; reopening the ticket opens it
//   seedAgentTickets   new agent tickets start from the staff ticket's current state
//   agentWentLive      an agent ticket's final summary goes to the staff ticket's file
//   activeContext      a person's tickets being worked on, each with its current state
const core = require("./kanban-core");
const ctx = require("./ticket-context");
const { AUTOMATION_EMAIL } = require("./project-membership");

const ORIGIN = "https://backlog-tracker-e4ed2.web.app";
const itemUrl = (id) => `${ORIGIN}/#item-${id}`;
const taskUrl = (key) => `${ORIGIN}/${core.ticketHash(key)}`;
// The columns whose tickets are being worked on, in the order they are
// returned. Backlog is left out: nobody has checked those tickets yet.
const ACTIVE_STATUSES = ["in-progress", "ready-for-dev"];
const ACTIVE_CHARS = 60000; // current states returned in one call
const DESC_CHARS = 1500;
const descriptionOf = (t) => String(t.descriptionText || core.htmlToText(t.description || "")).trim();

// ── Comments ──────────────────────────────────────────────────────────────
// { text, contextId, write(batch) }: contextId is null when the comment fits.
// A comment typed on the board never comes through here.
// Measured and cut as plain text; the file keeps what was sent, markup included.
const MARKUP_RE = /<\/?(p|div|ul|ol|li|br|h[1-6]|strong|em|a)\b/i;
function commentWrite(db, key, { author, text, at = new Date(), via = "mcp" }) {
  const ref = ctx.itemRefOf(db, key);
  const plain = MARKUP_RE.test(text) ? core.htmlToText(text) : text;
  const short = ctx.shortenNote({ author, via, text: plain, at });
  if (!short) return { text, contextId: null, shortened: false, write() {} };
  const { contextId } = short.note;
  const entries = plain === text ? short.entries : ctx.entryDocs(contextId, { at, author, kind: "comment", text });
  return { text: short.note.text, contextId, shortened: true, write: (w) => { for (const e of entries) w.set(ctx.historyRef(ref, e.id), e.data); } };
}
// The trigger on a new comment. A browser signs a comment with the person's
// address and the MCP tools mark theirs (`via`), so only the automation
// account is an agent here.
async function commentCreated(db, key, commentId, c) {
  if (!c || c.via || c.contextId || String(c.author || "").toLowerCase() !== AUTOMATION_EMAIL) return null;
  const said = commentWrite(db, key, { author: c.author, text: String(c.text || core.htmlToText(c.html || "")), at: c.at, via: "board" });
  if (!said.shortened) return null;
  const batch = db.batch();
  batch.update(ctx.itemRefOf(db, key).collection("comments").doc(commentId), { text: said.text, html: plainHtml(said.text), contextId: said.contextId });
  said.write(batch);
  await batch.commit();
  return "shortened";
}
const plainHtml = (text) => `<p>${String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`;

// ── Completed: the final summary, and the file closes ─────────────────────
async function finalSummary(db, key, t, state) {
  const withdrawn = t.resolution === "withdrawn";
  const day = (ctx.isoOf(t.closedAt) || new Date().toISOString()).slice(0, 10);
  const criteria = core.decodeCriteria(t.acceptanceCriteria || []);
  const rollup = await ctx.itemRefOf(db, key).collection("agentRollup").doc(core.AGENT_ROLLUP_DOC).get();
  const agents = rollup.exists ? (rollup.data() || {}).tickets || [] : [];
  const prior = ctx.priorState(state);
  return [
    ctx.FINAL_HEAD,
    `**${key} ${String(t.title || "").trim()}** was ${withdrawn ? "withdrawn" : "completed"} on ${day}.`,
    `## What it was for\n${ctx.clip(descriptionOf(t), 8000) || "No description."}`,
    criteria.length ? `## Acceptance criteria\n${criteria.map((c) => `- [${c.done ? "x" : " "}] ${c.text}`).join("\n")}` : "",
    agents.length ? `## Agent tickets\n${agents.map((a) => `- [${a.title || a.id}](${itemUrl(a.id)}): ${a.column}`).join("\n")}` : "",
    prior ? `${ctx.PRIOR_HEAD}closed\n${prior}` : "",
  ].filter(Boolean).join("\n\n").slice(0, ctx.STATE_MAX_CHARS);
}
// The trigger's body. The ticket is read as it is now, so a late event never
// closes a ticket that has been reopened since.
async function taskWritten(db, FieldValue, key, before, after, logger = console) {
  if (!after || (before && before.status === after.status)) return null;
  try {
    const snap = await ctx.itemRefOf(db, key).get();
    if (!snap.exists) return null;
    const t = snap.data() || {};
    return await ctx.syncClosed(db, FieldValue, key, t, { closes: t.status === "done", summary: (state) => finalSummary(db, key, t, state) });
  } catch (err) {
    logger.error("kanban context: closing the file failed", { key, error: String((err && err.message) || err) });
    return null;
  }
}

// ── Sent to agents ────────────────────────────────────────────────────────
// Adds to the transaction that files the agent tickets: each starts with the
// staff ticket's current state, and the staff ticket's history links to them.
// state: its context/state document, read in the same transaction, or null.
function seedAgentTickets(tx, db, FieldValue, { key, title, me, state, made }) {
  const current = ctx.priorState(state);
  if (current) {
    const head = `_Started from Staff Kanban ticket [${key} ${String(title || "").slice(0, 200)}](${taskUrl(key)}): its current state when this ticket was sent. Read the latest with get_ticket_context, itemId ${key}._\n\n`;
    for (const m of made) {
      tx.set(ctx.stateRef(ctx.itemRefOf(db, m.id)), { current: `${head}${current}`.slice(0, ctx.STATE_MAX_CHARS), updatedAt: FieldValue.serverTimestamp(), updatedBy: me, fromKanban: key });
    }
  }
  const ref = ctx.itemRefOf(db, key);
  const text = `Sent to agents:\n${made.map((m) => `- [${m.title}](${itemUrl(m.id)}) (${m.id})`).join("\n")}`;
  for (const e of ctx.entryDocs(ctx.historyRef(ref).id, { at: new Date(), author: me, kind: "note", text })) tx.set(ctx.historyRef(ref, e.id), e.data);
}

// An agent ticket went live: its final summary is added to the staff ticket's
// history, once however often the event comes. The current state is the
// staff ticket's own agents' to write, so it is left alone. Only for a ticket
// the staff ticket itself lists: kanbanKey alone proves nothing.
async function agentWentLive(db, itemId, item) {
  if (!ctx.isKanbanKey(item.kanbanKey)) return null;
  const live = await ctx.readState(db, itemId);
  const summary = live && live.closed ? String(live.current || "").trim() : "";
  if (!summary) return null;
  const ref = ctx.itemRefOf(db, item.kanbanKey);
  const title = String(item.title || itemId).replace(/\s+/g, " ").trim();
  const entries = ctx.entryDocs(`live-${itemId}-${ctx.hash(summary).slice(0, 12)}`, { at: new Date(), author: "backlog-automation", kind: "pipeline", text: `Agent ticket [${title}](${itemUrl(itemId)}) went live.\n\n${summary}` });
  return db.runTransaction(async (tx) => {
    const [task, seen] = await Promise.all([tx.get(ref), tx.get(ctx.historyRef(ref, entries[0].id))]);
    if (!task.exists || seen.exists || !((task.data() || {}).agentTickets || []).some((x) => x && x.id === itemId)) return null;
    for (const e of entries) tx.set(ctx.historyRef(ref, e.id), e.data);
    return "added";
  });
}

// ── What a person is working on ───────────────────────────────────────────
// tasks: their tickets (kanbanTasks) in ACTIVE_STATUSES. In Progress first,
// each column in the board's own order. A ticket nobody has written up yet
// comes with the start of its description instead.
async function activeContext(db, tasks) {
  const list = [...tasks].sort((a, b) => ACTIVE_STATUSES.indexOf(a.status) - ACTIVE_STATUSES.indexOf(b.status) || core.byBoardOrder(a, b));
  const read = await Promise.all(list.map(async (t) => {
    const ref = ctx.itemRefOf(db, t.key);
    const [state, rollup] = await Promise.all([ctx.readState(db, t.key), t.agentTotal ? ref.collection("agentRollup").doc(core.AGENT_ROLLUP_DOC).get() : null]);
    return { state: state || {}, agents: rollup && rollup.exists ? (rollup.data() || {}).tickets || [] : [] };
  }));
  let left = ACTIVE_CHARS;
  return list.map((t, i) => {
    const { state, agents } = read[i];
    const full = String(state.current || "").trim();
    const current = full.length > left ? full.slice(0, left) : full;
    left -= current.length;
    return {
      key: t.key, title: t.title || "", status: t.status, column: core.statusLabel(t.status, null), priority: t.priority || null, due: t.due || null, url: taskUrl(t.key),
      currentState: current || null, updatedAt: ctx.isoOf(state.updatedAt), updatedBy: state.updatedBy || null,
      ...(current.length < full.length ? { cut: `Only ${current.length} of ${full.length} characters: read the rest with get_ticket_context, itemId ${t.key}.` } : {}),
      ...(full ? {} : { description: ctx.clip(descriptionOf(t), DESC_CHARS) }),
      ...(agents.length ? { agentTickets: agents.map((a) => ({ id: a.id, title: a.title, column: a.column, built: a.built })) } : {}),
    };
  });
}

module.exports = { ACTIVE_STATUSES, ACTIVE_CHARS, commentWrite, commentCreated, taskWritten, finalSummary, seedAgentTickets, agentWentLive, activeContext, taskUrl };
