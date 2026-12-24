// Send to Agent (kanban-staff-board/REQUIREMENTS.md → KB-AGENT-1, ticket
// VlBatzRVbPt6heAEp5mu): a Staff Kanban ticket's owner splits it into one or
// more agent tickets on the Agent Board.
//
//   POST /mcp/kanban/send-to-agent  {action: "propose", key}
//        → { proposal: [{title, description, acceptanceCriteria[]}], source,
//            projectId }   Claude's suggested split (or, with no API key or a
//            failed call, one ticket made from the Kanban ticket itself).
//   POST /mcp/kanban/send-to-agent  {action: "confirm", key, projectId, tickets}
//        → { created: [{id, title}], agentTotal, agentDone }   the agent tickets,
//            in that project's Backlog, tagged with the owner (ownerEmail, so
//            they fire only on the owner's own Claude Routine; see
//            backlog-tracker/REQUIREMENTS.md → "Agent tickets fire under their
//            owner's own Claude account") and linked both ways: each carries
//            kanbanKey, and the Kanban ticket lists them in agentTickets.
//   agentTicketWritten(event)   the Firestore trigger on backlogItems: when a
//            linked agent ticket changes status (or is deleted) it recounts the
//            Kanban ticket's agentDone / agentTotal (ticket and card), and when
//            every one is built it moves the Kanban ticket to Ready for Testing
//            through kanban_move_task, which rolls up to its parents.
//
// Send to my agents (ticket 4SbS1vrXg5hYJRdVUNCt, 1 Dec 2026): each agent
// ticket is the assignee's own, on their own agent board (ownerEmail and
// boardOwnerEmail = them), linked to the Kanban ticket (kanbanKey) and to the
// epic above it (epicKey), and carries the Kanban ticket's description and
// attachments (kanbanAttachments, and listed in the Outcome) and its model
// guidance: the classifier (model-suggest.js) scores the agent ticket with
// the parent's text in it, so security-sensitive work is filed Advanced.
// The same propose / file code backs the MCP tool kanban_send_to_my_agents
// (agentTools below): a dry run by default, filing only with dryRun: false.
//
// Only the Kanban ticket's assignee may do either: the server checks it
// against the signed-in member, whatever the page shows. Every write here is
// the admin SDK; firestore.rules keep agentTickets / agentTotal / agentDone
// out of every browser's reach.
"use strict";
const { FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const core = require("./kanban-core");
const { applyIntake } = require("./intake");
const modelSuggest = require("./model-suggest");
const ticketContext = require("./ticket-context");
const kanbanContext = require("./kanban-context");

const db = () => require("firebase-admin/firestore").getFirestore();
const TASKS = "kanbanTasks";
const CARDS = "kanbanCards";
const ITEMS = "backlogItems";
const BEFORE_TESTING = ["backlog", "ready-for-dev", "in-progress"];
const AGENT_SPLIT_MODEL = "claude-opus-5-5";

const SPLIT_SCHEMA = {
  type: "object", additionalProperties: false, required: ["tickets"],
  properties: {
    tickets: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["title", "description", "acceptanceCriteria"],
        properties: {
          title: { type: "string", description: "Short imperative title, at most 80 characters." },
          description: { type: "string", description: "What the agent must build or change, in plain sentences." },
          acceptanceCriteria: { type: "array", items: { type: "string" }, description: "Checkable statements, each one sentence." },
        },
      },
    },
  },
};
const SPLIT_SYSTEM = [
  "You split a staff member's Kanban ticket into tickets for an AI coding agent that works on the team's code base (product, docs, prototypes, tooling).",
  "Each agent ticket must be one independently buildable and testable piece of work. Prefer fewer, larger tickets: one is right when the work is small; never more than " + core.AGENT_MAX_TICKETS + ".",
  "Write in British English. Give each a short imperative title, a description of what should be different when it is done, and acceptance criteria a tester can check.",
  "Leave out anything only a person can do (meetings, approvals, sending emails); the Kanban ticket keeps that.",
].join(" ");

const kanbanUrl = (origin, key) => `${origin || ""}/${core.ticketHash(key)}`;

// The split when Claude isn't available: the Kanban ticket as one agent ticket.
function fallbackSplit(t) {
  const ac = core.decodeCriteria(t.acceptanceCriteria || []).map((c) => c.text).slice(0, 20);
  return [{ title: String(t.title || "").slice(0, 200), description: String(t.descriptionText || core.htmlToText(t.description || "")).slice(0, 6000), acceptanceCriteria: ac }];
}

async function claudeSplit(apiKey, t, { Anthropic, workspaceId } = {}) {
  const Client = Anthropic || require("@anthropic-ai/sdk").default || require("@anthropic-ai/sdk");
  const headers = require("./lead-enrich").workspaceHeaders(workspaceId);
  const client = new Client({ apiKey, timeout: 45000, maxRetries: 1, ...(headers ? { defaultHeaders: headers } : {}) });
  const ticket = {
    key: t.key, type: t.type, title: t.title,
    description: String(t.descriptionText || core.htmlToText(t.description || "")).slice(0, 12000),
    acceptanceCriteria: core.decodeCriteria(t.acceptanceCriteria || []).map((c) => c.text),
  };
  const res = await client.beta.messages.create({
    model: AGENT_SPLIT_MODEL,
    max_tokens: 6000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SPLIT_SCHEMA } },
    fallbacks: "default",
    betas: ["server-side-fallback-2026-07-01"],
    system: SPLIT_SYSTEM,
    messages: [{ role: "user", content: `The Kanban ticket (JSON):\n${JSON.stringify(ticket)}\n\nPropose the agent tickets.` }],
  });
  if (res.stop_reason === "refusal") return null;
  const text = (res.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  let out;
  try { out = JSON.parse(text); } catch { return null; }
  const list = out && Array.isArray(out.tickets) ? out.tickets.slice(0, core.AGENT_MAX_TICKETS) : [];
  const clean = core.cleanAgentSplit(list.map((x) => ({
    title: String((x && x.title) || "").slice(0, 200),
    description: String((x && x.description) || "").slice(0, 6000),
    acceptanceCriteria: (Array.isArray(x && x.acceptanceCriteria) ? x.acceptanceCriteria : []).slice(0, 20).map((c) => String(c).slice(0, 500)),
  })));
  return clean.error ? null : clean.tickets;
}

// A project the agent tickets can go to: it exists and isn't frozen.
async function usableProject(id) {
  if (!id || typeof id !== "string" || id.length > 100) return null;
  const snap = await db().collection("projects").doc(id).get();
  if (!snap.exists) return null;
  const p = snap.data() || {};
  if (p.finalised || p.archived) return null;
  return { id, name: p.name || id };
}

// The epic above a Kanban ticket (its own key when it is one), walking up
// through parent tickets; null when there is none. get(key) → ticket or null.
// The Agent Board groups an agent ticket by it (backlogItems.epicKey).
const EPIC_KEY_RE = /^[A-Z][A-Z0-9]{0,9}-[0-9]{1,7}$/;
async function epicKeyOf(t, get) {
  if (!t) return null;
  if (t.type === "epic") return EPIC_KEY_RE.test(String(t.key || "")) ? t.key : null;
  const seen = new Set([t.key]);
  let p = t.epic;
  for (let i = 0; p && !seen.has(p) && i < 10; i++) {
    seen.add(p);
    const up = await get(p);
    if (!up) return null;
    if (up.type === "epic") return EPIC_KEY_RE.test(String(p)) ? p : null;
    p = up.epic;
  }
  return null;
}
const getTask = async (key) => {
  const snap = await db().collection(TASKS).doc(key).get();
  return snap.exists ? Object.assign({ key }, snap.data()) : null;
};

// The Kanban ticket's attachments an agent ticket carries: {name, url, path, contentType}.
const MAX_CARRIED_ATTACHMENTS = 20;
function carriedAttachments(t) {
  return (Array.isArray(t && t.attachments) ? t.attachments : [])
    .filter((a) => a && typeof a.url === "string" && /^https:\/\//.test(a.url))
    .slice(0, MAX_CARRIED_ATTACHMENTS)
    .map((a) => ({ name: String(a.name || "attachment").slice(0, 200), url: String(a.url).slice(0, 2000), path: String(a.path || "").slice(0, 500), contentType: String(a.contentType || "").slice(0, 100) }));
}

// The parent's context, added to an agent ticket's Outcome (so the model
// classifier reads it too): the Kanban ticket's description, unless the agent
// ticket already is it, and its attachments. Cut to fit the board's limit.
function withParentContext(desc, x, t, attachments) {
  const parentText = String(t.descriptionText || core.htmlToText(t.description || "")).trim();
  let text = parentText && parentText !== String(x.description || "").trim() ? `From Staff Kanban ticket ${t.key} "${String(t.title || "").slice(0, 200)}":\n${parentText}` : "";
  let att = attachments.length ? `Attachments on ${t.key}:\n${attachments.map((a) => `- ${a.name}: ${a.url}`).join("\n")}` : "";
  const at = desc.indexOf("\n\n## Test steps");
  const budget = core.AGENT_DESC_MAX - desc.length - 2;
  if ((!text && !att) || at < 0 || budget < 80) return desc;
  const join = () => [text, att].filter(Boolean).join("\n\n");
  if (join().length > budget) {
    // The attachment links stay whole where the description can give way.
    if (att.length + 2 > budget) att = `${att.slice(0, budget - 1)}…`;
    const room = budget - (att ? att.length + 2 : 0);
    text = text && room >= 40 ? `${text.slice(0, room - 1)}…` : "";
  }
  const block = join();
  return block ? `${desc.slice(0, at)}\n\n${block}${desc.slice(at)}` : desc;
}

// The split to propose for a ticket: Claude's, or the ticket itself.
async function proposeSplit(t, h) {
  let out = { proposal: fallbackSplit(t), source: "ticket" };
  const apiKey = h.anthropicKey ? h.anthropicKey() : "";
  if (apiKey && apiKey !== "unset") {
    try {
      const tickets = await claudeSplit(apiKey, t, { Anthropic: h.Anthropic, workspaceId: h.anthropicWorkspace ? h.anthropicWorkspace() : "" });
      if (tickets && tickets.length) out = { proposal: tickets, source: "claude" };
    } catch (err) {
      logger.warn("send to agent: proposal failed", { key: t.key, error: String(err && err.message ? err.message : err) });
    }
  }
  const project = await usableProject(t.project);
  return Object.assign(out, { projectId: project ? project.id : "" });
}

// Files the agent tickets on the assignee's own agent board and links them
// both ways. → { created, agentTotal, agentDone, epicKey } or { error, status }.
async function fileAgentTickets({ me, key, t, projectId, tickets, h }) {
  const project = await usableProject(String(projectId || ""));
  if (!project) return { error: "Choose an Agent Board project that is open for new tickets.", status: 400 };
  const clean = core.cleanAgentSplit(tickets);
  if (clean.error) return { error: clean.error, status: 400 };
  const url = kanbanUrl(h.publicOrigin, key);
  const epicKey = await epicKeyOf(t, getTask);
  const attachments = carriedAttachments(t);
  const items = db().collection(ITEMS);
  const made = clean.tickets.map((x) => {
    const intake = applyIntake(withParentContext(core.agentTicketDesc(x, { key, title: t.title, url }), x, Object.assign({ key }, t), attachments));
    const category = h.suggestCategory ? h.suggestCategory(`${x.title} ${x.description}`) : "Uncategorised";
    // Model guidance: scored with the parent's text in the Outcome, the way
    // the intake trigger scores it, so it is not re-scored differently.
    const suggestion = modelSuggest.suggestModel({ title: x.title, desc: intake.desc, category });
    const data = {
      projectId: project.id, title: x.title, desc: intake.desc, type: "feature",
      category,
      status: "backlog",
      ownerEmail: me,
      boardOwnerEmail: me,
      kanbanKey: key,
      createdVia: "send-to-agent",
      createdByEmail: me,
      model: suggestion.model,
      modelAuto: true,
      modelSuggested: { model: suggestion.model, reasons: suggestion.reasons.map((r) => ({ key: r.key, text: r.text })), version: suggestion.version },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      notes: [{ author: me, via: "board", text: `Sent to my agents from Staff Kanban ticket ${key} (${url}).${suggestion.model === "advanced" ? ` Advanced model: ${suggestion.reasons.map((r) => r.text).join(", ")}.` : ""}`, at: new Date() }],
    };
    if (epicKey) data.epicKey = epicKey;
    if (attachments.length) data.kanbanAttachments = attachments;
    return { ref: items.doc(), title: x.title, model: suggestion.model, data };
  });
  const out = await db().runTransaction(async (tx) => {
    const [cur, stateSnap] = await Promise.all([tx.get(db().collection(TASKS).doc(key)), tx.get(ticketContext.stateRef(ticketContext.itemRefOf(db(), key)))]);
    if (!cur.exists) return { error: `No ticket ${key}.`, status: 404 };
    const now = Object.assign({ key }, cur.data());
    if (!core.canSendToAgent(now, me)) return { error: `Only ${key}'s assignee can send it to an agent.`, status: 403 };
    const linked = (Array.isArray(now.agentTickets) ? now.agentTickets : []).concat(made.map((m) => ({ id: m.ref.id, projectId: project.id })));
    if (linked.length > 50) return { error: `${key} already has ${linked.length - made.length} agent tickets; 50 is the most a ticket links.`, status: 400 };
    const agentTotal = (Number.isInteger(now.agentTotal) ? now.agentTotal : 0) + made.length;
    const agentDone = Number.isInteger(now.agentDone) ? now.agentDone : 0;
    for (const m of made) tx.set(m.ref, m.data);
    // Each starts from this ticket's current state (KB-CTX-6).
    kanbanContext.seedAgentTickets(tx, db(), FieldValue, { key, title: now.title, me, state: stateSnap.exists ? stateSnap.data() : null, made: made.map((m) => ({ id: m.ref.id, title: m.title })) });
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: me };
    tx.update(cur.ref, Object.assign({ agentTickets: linked, agentTotal, agentDone }, stamp));
    tx.set(db().collection(CARDS).doc(key), Object.assign({ agentTotal, agentDone }, stamp), { merge: true });
    tx.set(cur.ref.collection("activity").doc(), { who: me, text: `sent to agent: ${made.length} agent ticket${made.length > 1 ? "s" : ""} on ${String(project.name).slice(0, 100)} (${made.map((m) => m.title).join("; ")})`.slice(0, 500), at: FieldValue.serverTimestamp() });
    return { agentTotal, agentDone };
  });
  if (out.error) return out;
  return { created: made.map((m) => ({ id: m.ref.id, title: m.title, projectId: project.id, model: m.model })), agentTotal: out.agentTotal, agentDone: out.agentDone, epicKey: epicKey || null, projectName: project.name };
}

// h: { requireConsoleUser, rateLimited, tooMany, anthropicKey(), anthropicWorkspace?(), Anthropic?, suggestCategory?, publicOrigin? }
async function handleSendToAgent(req, res, h) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  if (h.rateLimited(req, "kanban-send-agent", 30)) return h.tooMany(res);
  const who = await h.requireConsoleUser(req, "editor");
  if (!who.ok) { res.status(who.status).json({ error: who.error }); return; }
  const me = core.canonicalEmail(String(who.user.email || "").toLowerCase());
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const key = core.keyNumber(String(body.key || "")) == null ? null : core.keyOf(core.keyNumber(String(body.key)));
  if (!key) { res.status(400).json({ error: "key is required (PH-n)" }); return; }
  const snap = await db().collection(TASKS).doc(key).get();
  if (!snap.exists) { res.status(404).json({ error: `No ticket ${key}.` }); return; }
  const t = Object.assign({ key }, snap.data());
  if (!core.canSendToAgent(t, me)) {
    res.status(403).json({ error: t.status === "done" ? `${key} is closed.` : `Only ${key}'s assignee can send it to an agent.` });
    return;
  }

  if (body.action === "propose") {
    res.status(200).json(await proposeSplit(t, h));
    return;
  }

  if (body.action !== "confirm") { res.status(400).json({ error: "action must be propose or confirm" }); return; }
  const out = await fileAgentTickets({ me, key, t, projectId: body.projectId, tickets: body.tickets, h });
  if (out.error) { res.status(out.status).json({ error: out.error }); return; }
  res.status(200).json({ created: out.created, agentTotal: out.agentTotal, agentDone: out.agentDone, epicKey: out.epicKey });
}

// ── The roll-up (trigger on backlogItems/{id}) ─────────────────────────────
let moveTool = null;
function kanbanMove() {
  if (!moveTool) {
    const tools = require("./kanban").kanbanTools({ textResult: (value) => ({ ok: true, value }), toolError: (error) => ({ ok: false, error }), audit: async () => {} });
    moveTool = tools.find((x) => x.name === "kanban_move_task");
  }
  return moveTool;
}

// Did this write change what the roll-up counts?
function rollupChanged(before, after) {
  const key = (after && after.kanbanKey) || (before && before.kanbanKey);
  if (!key) return null;
  if (!before || !after) return key;
  if (before.status !== after.status || core.agentBuilt(before) !== core.agentBuilt(after)) return key;
  // The status roll-up (YXmH8Ps10jL63duvdscx) also shows each agent ticket's
  // title, owner, blocked state and last failure reason.
  const shown = (d) => JSON.stringify(core.agentRollupSummary([{ id: "x" }], () => d).tickets[0]);
  if (shown(before) !== shown(after)) return key;
  return null;
}

// Recount a Kanban ticket's agent tickets; move it on when all are built.
// opts.move (tests) replaces kanban_move_task. Returns what it did.
async function recountAgentTickets(key, opts = {}) {
  const ref = db().collection(TASKS).doc(key);
  const snap = await ref.get();
  if (!snap.exists) return { key, skipped: "no-ticket" };
  const t = Object.assign({ key }, snap.data());
  const linked = Array.isArray(t.agentTickets) ? t.agentTickets.filter((x) => x && typeof x.id === "string" && x.id) : [];
  if (!linked.length) return { key, skipped: "no-agent-tickets" };
  const docs = await Promise.all(linked.map((x) => db().collection(ITEMS).doc(x.id).get()));
  const { total, done } = core.agentRollup(docs.map((d) => (d.exists ? d.data() : null)));
  // The status roll-up every member reads live (YXmH8Ps10jL63duvdscx): agent
  // boards are personal, so a member who doesn't own an agent ticket can't
  // read it; this server-written summary (kanbanTasks/{key}/agentRollup/status,
  // read-only in firestore.rules) is what the ticket's Agent tickets panel
  // shows them. Rebuilt whole each time, written only when it changed.
  const byId = new Map(docs.map((d, i) => [linked[i].id, d.exists ? d.data() : null]));
  const summary = core.agentRollupSummary(linked, (id) => byId.get(id));
  const sumRef = ref.collection("agentRollup").doc(core.AGENT_ROLLUP_DOC);
  const prevSum = await sumRef.get();
  const strip = (x) => JSON.stringify({ total: x.total, done: x.done, linked: x.linked, allBuilt: x.allBuilt, tickets: x.tickets });
  if (!prevSum.exists || strip(prevSum.data() || {}) !== strip(summary)) await sumRef.set(Object.assign({}, summary, { updatedAt: FieldValue.serverTimestamp() }));
  // Every linked agent ticket must still exist: deleting the unbuilt ones
  // would otherwise "complete" the split and move the ticket automatically.
  const allBuilt = total > 0 && done === total && total === linked.length;
  const moveNow = allBuilt && BEFORE_TESTING.includes(t.status);
  if (total !== t.agentTotal || done !== t.agentDone || moveNow) {
    const b = db().batch();
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: core.canonicalEmail(t.assignee || "") || "agent-board" };
    b.update(ref, Object.assign({ agentTotal: total, agentDone: done }, stamp));
    b.set(db().collection(CARDS).doc(key), Object.assign({ agentTotal: total, agentDone: done }, stamp), { merge: true });
    if (moveNow) b.set(ref.collection("activity").doc(), { who: stamp.updatedBy, text: `all ${total} agent ticket${total > 1 ? "s are" : " is"} built on the Agent Board`, at: FieldValue.serverTimestamp() });
    await b.commit();
  }
  if (!moveNow) return { key, total, done, moved: false };
  // The owner's own move, so the testing hand-off, the activity line and the
  // parent roll-up (KB-TASK-14) are exactly those of a person's.
  const owner = core.canonicalEmail(t.assignee || "");
  const session = { email: owner || "agent-board", role: "editor", displayName: "" };
  const run = opts.move || ((args, s) => kanbanMove().run(args, s));
  const r = await run({ key, status: "ready-for-testing" }, session);
  if (r && r.ok === false) logger.warn("send to agent: move to testing failed", { key, error: r.error });
  const v = (r && r.value) || {};
  return { key, total, done, moved: !!(r && r.ok !== false), parentsMovedToTesting: v.parentsMovedToTesting || [] };
}

async function agentTicketWritten(event, opts = {}) {
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const key = rollupChanged(before, after);
  if (!key) return null;
  try { return await recountAgentTickets(key, opts); }
  catch (err) { logger.error("send to agent: roll-up failed", { key, error: String(err && err.stack ? err.stack : err) }); return null; }
}

// ── MCP: kanban_send_to_my_agents ─────────────────────────────────────────
// The button's equivalent for a member's own agent. A dry run by default: it
// returns the proposed split (Claude's, or the ticket itself) and files
// nothing; with dryRun: false it files `tickets` (or, without them, the
// proposal as it stands). h: the same helpers as the browser endpoint.
function agentTools({ textResult, toolError, audit, helpers }) {
  const h = helpers || {};
  return [{
    name: "kanban_send_to_my_agents",
    description: "Staff Kanban: send a ticket assigned to you to your own agents (the board's Send to my agents button). It splits the ticket one-to-many into agent tickets on your own agent board (owned by you, so only your own Claude Routine builds them), linked to the Kanban ticket and its epic, carrying its description, attachments and model guidance (security-sensitive work is filed for the Advanced model). Only the ticket's assignee may, while it is open. A dry run by default: it returns the proposed split (`proposal`, `projectId`) and files nothing. Call again with `dryRun: false`, the `projectId` and the `tickets` you want (edit the proposal freely; at most 10) to file them in that project's Backlog. When all are built the Kanban ticket moves to Ready for Testing by itself. " + require("./kanban").KANBAN_SCOPE,
    scope: "board.write",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "The Kanban ticket's key, e.g. PH-12. It must be assigned to you." },
        projectId: { type: "string", description: "The Agent Board project the agent tickets go to (list_projects). Default: the Kanban ticket's own Project." },
        tickets: {
          type: "array", maxItems: core.AGENT_MAX_TICKETS, description: "The agent tickets to file. Omit for Claude's proposed split.",
          items: {
            type: "object", additionalProperties: false, required: ["title"],
            properties: {
              title: { type: "string", description: "Short imperative title, at most 200 characters." },
              description: { type: "string", description: "What the agent should build, at most 6000 characters." },
              acceptanceCriteria: { type: "array", items: { type: "string" }, description: "Checkable statements; they become the test steps." },
            },
          },
        },
        dryRun: { type: "boolean", description: "Default true: propose only, file nothing. false files the tickets." },
      },
      required: ["key"], additionalProperties: false,
    },
    async run(args, session) {
      const me = core.canonicalEmail(String((session && session.email) || "").toLowerCase());
      const n = core.keyNumber(String(args.key || ""));
      const key = n == null ? null : core.keyOf(n);
      if (!key) return toolError("key is required (PH-n).");
      const t = await getTask(key);
      if (!t) return toolError(`No ticket ${key}.`);
      if (!core.canSendToAgent(t, me)) return toolError(t.status === "done" ? `${key} is closed.` : `Only ${key}'s assignee can send it to their agents.`);
      const already = Array.isArray(t.agentTickets) ? t.agentTickets.length : 0;
      let tickets = Array.isArray(args.tickets) && args.tickets.length ? args.tickets : null;
      let proposal = null;
      if (!tickets) { proposal = await proposeSplit(t, h); tickets = proposal.proposal; }
      const projectId = String(args.projectId || (proposal && proposal.projectId) || t.project || "");
      if (args.dryRun !== false) {
        const clean = core.cleanAgentSplit(tickets);
        return textResult({
          dryRun: true, key, projectId: projectId || null,
          proposal: clean.tickets || tickets, source: proposal ? proposal.source : "given",
          problem: clean.error || undefined,
          alreadySent: already || undefined,
          note: `Nothing filed.${already ? ` ${key} already has ${already} agent ticket${already > 1 ? "s" : ""}; filing adds more.` : ""} Call again with dryRun: false${projectId ? "" : ", a projectId"} and the tickets (edited as you like) to file them on your own agent board.`,
        });
      }
      const out = await fileAgentTickets({ me, key, t, projectId, tickets, h });
      if (out.error) return toolError(out.error);
      await audit(session, "kanban_send_to_my_agents", { key, projectId, created: out.created.map((c) => c.id) });
      return textResult({ sent: true, key, projectId, projectName: out.projectName, epicKey: out.epicKey, created: out.created, agentTotal: out.agentTotal, agentDone: out.agentDone });
    },
  }];
}

module.exports = { handleSendToAgent, agentTools, epicKeyOf, carriedAttachments, withParentContext, proposeSplit, fileAgentTickets, agentTicketWritten, recountAgentTickets, rollupChanged, fallbackSplit, claudeSplit, SPLIT_SCHEMA, AGENT_SPLIT_MODEL };
