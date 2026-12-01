"use strict";

// Guided agent console set-up over MCP (ticket Iy12WbNxNIyVT1wsXfrg).
//
// A staff member who isn't using the Agent Board yet (including people who
// connected their Claude long ago and only use the Staff Kanban) is nudged
// from their own Claude connection — whoami, the initialize instructions and
// the first tool call of a session — "Want me to set up your agent console?",
// and walked through it:
//
//   1. setup_my_agent_console: their personal board (consoleUsers/{email}
//      .agentConsole), membership of every project where they hold Staff
//      Kanban tickets, Group by Epic.
//   2. Their own Claude Routine (get_routine_setup_instructions /
//      set_my_routine_binding, unchanged).
//   3. A live check: they send one of their real Kanban tickets to their
//      agents and click Ready for Dev on the board (their clicks, not the
//      agent's), and check_my_agent_console confirms the ticket fired under
//      their own Routine and rolls up on the Kanban ticket.
//
// The script is the "agent-console-onboarding" skill in the console's skills
// library (repo copy skill-sources/agent-console-onboarding.md, the same text
// as ONBOARDING_SKILL_MD below; test/agent-console.test.js keeps them equal).
// The server adds it to the library the first time set-up runs.
//
// consoleUsers/{email}.agentConsole is written by the server only (the
// person's self-writes in firestore.rules are a strict key allowlist):
//   { setUpAt, setUpVia: "mcp", groupBy: "epic", projectIds: [...],
//     lastNudgedAt, liveCheck: { itemId, kanbanKey, sent, fired, rolledUp,
//     built, checkedAt, passedAt }, completedAt }
// The console reads groupBy as the person's Group by when they have not
// chosen one in that browser (public/js/board-grouping.js readGroupBy).
//
// Pure functions first (test/agent-console.test.js), then Firestore.

const ONBOARDING_SLUG = "agent-console-onboarding";
const ONBOARDING_SKILL_NAME = "Agent console onboarding";
const ONBOARDING_SKILL_SUMMARY = "The guided set-up every staff member's Claude follows over MCP: their own Agent Board (projects from their Staff Kanban tickets, grouped by Epic), their own Claude Routine, and a live check on one real Kanban ticket.";
const ONBOARDING_SKILL_VERSION = "1.0.0";
const ONBOARDING_SKILL_MD = `---
name: agent-console-onboarding
description: Guided set-up of a staff member's own agent console on the PH Agent Console, over the MCP connection. Use when whoami or a tool result carries agentConsoleSetup (the nudge "Want me to set up your agent console?"), when someone asks to set up their agent board, agent console or Claude Routine, or when a staff member who uses the Staff Kanban has no agent board yet.
---

# Agent console onboarding

The same script for every staff member, so everyone ends with the same working set-up: their own Agent Board, their own Claude Routine, and one real Staff Kanban ticket built through it.

Work one step at a time. Say one step, wait for the person, then go on. Never run ahead.

## When to start

- whoami returns \`agentConsoleSetup\` with \`needed: "setup"\`, or a tool result ends with the line "Want me to set up your agent console?". Ask exactly that question.
- If they say no, do what they asked instead. Don't ask again in this conversation.
- \`needed: "routine"\` or \`needed: "live-check"\` means set-up was started before: carry on from that step (below), saying where they left off.
- No \`agentConsoleSetup\` in whoami means there is nothing to do.

## Step 1: set up the board (one call)

Call \`setup_my_agent_console\`. It is safe to run again. It:

- creates their personal Agent Board (the board then shows their projects and their own agent tickets),
- adds them as a member of every project where they hold Staff Kanban tickets,
- sets their board's Group by to Epic.

Tell them what it did in two or three lines: the board link, the projects they were added to (\`memberships.added\`, and any they were already in), and that the board is grouped by Epic. If \`memberships.added\` and \`memberships.already\` are both empty, say they hold no Staff Kanban tickets in a project yet, so an admin adds them to projects from the project's Members list.

## Step 2: their own Claude Routine

Skip this step if \`routine.hasRoutineBinding\` is true.

Call \`get_routine_setup_instructions\` and follow its \`walkthrough\` and \`agentGuidance\` exactly:

1. Open https://claude.ai/code/routines, signed in with their own Claude account, and create a Routine.
2. Paste \`bootstrapPrompt\` as its prompt, exactly, shown as a fenced code block.
3. Add an API trigger and copy the fire URL (ends in /fire) and the token.
4. When they paste both, call \`set_my_routine_binding\` once with exactly those values, then \`whoami\` to confirm \`hasRoutineBinding\` is true.

Never repeat the token in a message and never ask for it twice.

## Step 3: the live check

This proves the whole path works on one of their real Staff Kanban tickets. The two clicks are theirs, on the board: Claude guides them, it doesn't click.

1. Pick a ticket with them: \`kanban_my_work\` lists their open Staff Kanban tickets. Suggest a small one.
2. Ask them to open it on the Staff Kanban and click **Send to Agent**, accept the split, and choose the project. That files agent tickets on their own Agent Board.
3. Ask them to tick the new ticket on their Agent Board and click **Ready for Dev**. Because the ticket is theirs, it fires their own Routine (step 2).
4. Call \`check_my_agent_console\`. Read its \`liveCheck\`:
   - \`sent\`: the agent ticket exists and is linked to the Kanban ticket.
   - \`fired\`: their own Routine started a session for it.
   - \`rolledUp\`: the Kanban ticket counts it (\`agentTotal\`), so its status rolls up on the Staff Kanban.
   - \`built\`: the build has landed (\`agentDone\`); this can take a while and is not needed to finish set-up.
5. If a stage is missing, say which and what to do (\`liveCheck.next\`), then check again when they say they have done it.
6. When \`liveCheck.passed\` is true, set-up is complete: the nudge stops. Tell them the Kanban ticket will show 1 of 1 built once the build reaches Ready for Testing.

## Don't

- Don't call \`send_to_build\` or try to click Ready for Dev for them; board clicks stay on the board.
- Don't change anyone else's tickets.
- Don't ask the set-up question more than once in a conversation.
`;

const NUDGE = "Want me to set up your agent console?";
const SETUP_GROUP_BY = "epic";
// The server keeps no MCP session, so "the first tool call of a session" is
// the first call after this long without a nudge.
const NUDGE_EVERY_MS = 4 * 60 * 60 * 1000;
// Tools that are the set-up itself: never nudged.
const NO_NUDGE_TOOLS = new Set([
  "whoami", "setup_my_agent_console", "check_my_agent_console",
  "get_routine_setup_instructions", "set_my_routine_binding", "get_skill", "list_skills",
]);
const MEMBER_LIST_MAX = 200;

const lower = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");
function millis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

// Who is offered set-up: someone whose agent can write (the same gate as
// set_my_routine_binding) and who is not an admin (an admin's board is the
// whole board). An admin may still run the set-up tool.
function eligible(session) {
  return Boolean(session && session.email && (session.scopes || []).includes("board.write") && session.role !== "admin");
}

// Where a person is in set-up. row: their consoleUsers row's agentConsole map
// (or {}); hasBinding: a personal Routine is registered; ownsAgentTickets:
// they already own at least one agent ticket.
//   null          nothing to do (set up and checked, or already using it)
//   "setup"       no board yet: offer set-up
//   "routine"     board set up, no Routine yet
//   "live-check"  board and Routine, live check not passed yet
function setupStage(agentConsole, { hasBinding = false, ownsAgentTickets = false } = {}) {
  const ac = agentConsole && typeof agentConsole === "object" ? agentConsole : {};
  if (ac.completedAt) return null;
  // Already using the agent board before this existed: their own Routine and
  // their own agent tickets. Not nagged.
  if (!ac.setUpAt && hasBinding && ownsAgentTickets) return null;
  if (!ac.setUpAt) return "setup";
  if (!hasBinding) return "routine";
  if (!(ac.liveCheck && ac.liveCheck.passedAt)) return "live-check";
  return null;
}

const STAGE_NEXT = {
  setup: "Call setup_my_agent_console (one call: their personal board, membership of the projects where they hold Staff Kanban tickets, Group by Epic).",
  routine: "Their board is set up; next is their own Claude Routine: get_routine_setup_instructions, one step at a time, then set_my_routine_binding.",
  "live-check": "Board and Routine are set up; next is the live check: they Send to Agent one of their Kanban tickets and click Ready for Dev on their board, then check_my_agent_console.",
};

// whoami's agentConsoleSetup field (null when there is nothing to do).
function setupNudge(stage) {
  if (!stage) return null;
  return {
    needed: stage,
    nudge: stage === "setup" ? NUDGE : `Your agent console set-up isn't finished. ${STAGE_NEXT[stage]}`,
    next: STAGE_NEXT[stage],
    skill: ONBOARDING_SLUG,
  };
}

// The trailing text block on a tool result (a separate block, so a JSON
// result a caller parses is untouched).
function nudgeText(stage) {
  if (!stage) return "";
  return stage === "setup"
    ? `Agent console: this person has no agent board yet. Ask them: "${NUDGE}" If yes, follow the ${ONBOARDING_SLUG} skill (get_skill), starting with setup_my_agent_console. Ask once; if they decline, carry on.`
    : `Agent console: set-up isn't finished. ${STAGE_NEXT[stage]} Follow the ${ONBOARDING_SLUG} skill; offer it once.`;
}

// The initialize instructions' prefix (short: the instructions are capped).
function instructionsFor(stage) {
  if (!stage) return "";
  return stage === "setup"
    ? `No agent board yet: ask "${NUDGE}" If yes, follow skill ${ONBOARDING_SLUG}.`
    : `Agent console set-up unfinished: offer once to continue (check_my_agent_console).`;
}

// Should this tools/call carry the nudge? Throttled by lastNudgedAt.
function shouldConsiderNudge(session, toolName, agentConsole, now = Date.now()) {
  if (!eligible(session) || NO_NUDGE_TOOLS.has(toolName)) return false;
  const ac = agentConsole && typeof agentConsole === "object" ? agentConsole : {};
  if (ac.completedAt) return false;
  return now - millis(ac.lastNudgedAt) >= NUDGE_EVERY_MS;
}

// The project ids where a person holds Staff Kanban tickets (assignee is them,
// a string or a list), ticket not deleted. Sorted, de-duplicated.
function kanbanProjectIds(tasks, email) {
  const me = lower(email);
  const out = new Set();
  for (const t of tasks || []) {
    if (!t || t.deleted === true) continue;
    const assignees = (Array.isArray(t.assignee) ? t.assignee : [t.assignee]).map(lower);
    if (!assignees.includes(me)) continue;
    const p = typeof t.project === "string" ? t.project.trim() : "";
    if (p && !p.includes("/")) out.add(p);
  }
  return [...out].sort();
}

// What set-up does to each project: { add, already, skipped:[{id, reason}] }.
// projects: Map id → data (absent = no such project).
function membershipPlan(projectIds, projects, email) {
  const me = lower(email);
  const plan = { add: [], already: [], skipped: [] };
  for (const id of projectIds) {
    const p = projects.get(id);
    if (!p) { plan.skipped.push({ id, reason: "no such project on the Agent Board" }); continue; }
    if (p.archived === true || p.status === "archived") { plan.skipped.push({ id, reason: "archived" }); continue; }
    const members = (Array.isArray(p.memberEmails) ? p.memberEmails : []).map(lower);
    if (members.includes(me)) { plan.already.push(id); continue; }
    if (members.length >= MEMBER_LIST_MAX) { plan.skipped.push({ id, reason: "member list is full" }); continue; }
    plan.add.push(id);
  }
  return plan;
}

// The live check, from the person's agent tickets that came from a Staff
// Kanban ticket (kanbanKey) and those Kanban tickets. items: [{id, ...data}];
// tasks: Map key → data. The newest ticket that got furthest is reported.
//   sent      an agent ticket of theirs linked to a Kanban ticket exists
//   fired     its Ready for Dev started a session (an owned ticket fires only
//             under its owner's own Routine, so "started" means theirs)
//   rolledUp  the Kanban ticket counts it (agentTickets / agentTotal)
//   built     the Kanban ticket counts it as built (agentDone)
// passed = sent + fired + rolledUp. Waiting for built could outlast the
// conversation; it is reported, and recorded when a later check sees it.
function liveCheckFrom(items, tasks, email) {
  const me = lower(email);
  const mine = (items || []).filter((i) => i && typeof i.kanbanKey === "string" && i.kanbanKey && lower(i.ownerEmail) === me);
  const score = (r) => (r.sent ? 1 : 0) + (r.fired ? 1 : 0) + (r.rolledUp ? 1 : 0) + (r.built ? 1 : 0);
  let best = null;
  for (const i of mine) {
    const t = tasks.get(i.kanbanKey) || null;
    const linked = Boolean(t && Array.isArray(t.agentTickets) && t.agentTickets.some((x) => x && (x.id === i.id || x === i.id)));
    const r = {
      itemId: i.id,
      kanbanKey: i.kanbanKey,
      title: i.title || "",
      status: i.status || "backlog",
      sent: true,
      fired: Boolean(i.lastFire && i.lastFire.status === "started"),
      rolledUp: Boolean(t && (linked || Number(t.agentTotal) > 0)),
      built: Boolean(t && Number(t.agentDone) > 0),
      agentTotal: t ? Number(t.agentTotal) || 0 : 0,
      agentDone: t ? Number(t.agentDone) || 0 : 0,
      at: Math.max(millis(i.updatedAt), millis(i.createdAt)),
    };
    if (!best || score(r) > score(best) || (score(r) === score(best) && r.at > best.at)) best = r;
  }
  if (!best) {
    return {
      sent: false, fired: false, rolledUp: false, built: false, passed: false,
      next: "Ask them to open one of their Staff Kanban tickets (kanban_my_work lists them) and click Send to Agent, then check again.",
    };
  }
  const passed = best.sent && best.fired && best.rolledUp;
  let next = null;
  if (!best.fired) next = `Ask them to tick "${best.title}" on their Agent Board and click Ready for Dev (their own Routine fires), then check again in a minute.`;
  else if (!best.rolledUp) next = `${best.kanbanKey} doesn't count the agent ticket yet; check again in a minute.`;
  else if (!best.built) next = `Done. ${best.kanbanKey} shows ${best.agentDone} of ${best.agentTotal} built now, and counts it as built once the build reaches Ready for Testing.`;
  const { at: _at, ...out } = best;
  return { ...out, passed, next };
}

// The library document for the onboarding skill as bundled.
function defaultSkillDoc() {
  return {
    name: ONBOARDING_SKILL_NAME, slug: ONBOARDING_SLUG, summary: ONBOARDING_SKILL_SUMMARY,
    version: ONBOARDING_SKILL_VERSION, owningTeam: "Engineering", misses: [],
    files: [{ path: "SKILL.md", content: ONBOARDING_SKILL_MD }],
  };
}

// "1.2.0" > "1.10.0"? Numeric, part by part.
function versionNewer(a, b) {
  const pa = String(a || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

// ── Firestore ─────────────────────────────────────────────────────────────

// The skill, in the library under its slug as a fixed id: added if absent,
// upgraded only while the stored copy is still the one the server wrote (a
// person's edit on the Skills page or with update_skill is never overwritten).
// Returns "added" | "upgraded" | "present"; never throws.
async function ensureOnboardingSkill(db, FieldValue, logger) {
  try {
    const doc = defaultSkillDoc();
    // An existing skill with this slug under another id (made by hand) wins.
    const bySlug = await db().collection("skills").where("slug", "==", ONBOARDING_SLUG).limit(1).get();
    const other = bySlug.docs.find((d) => d.id !== ONBOARDING_SLUG);
    if (other) return "present";
    const ref = db().collection("skills").doc(ONBOARDING_SLUG);
    return await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        tx.set(ref, Object.assign({}, doc, {
          createdVia: "agent-console", lastWriteVia: "agent-console", createdByEmail: null, updatedByEmail: null,
          createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        }));
        return "added";
      }
      const cur = snap.data() || {};
      if (cur.lastWriteVia === "agent-console" && versionNewer(doc.version, cur.version)) {
        tx.update(ref, { files: doc.files, version: doc.version, summary: doc.summary, updatedAt: FieldValue.serverTimestamp() });
        return "upgraded";
      }
      return "present";
    });
  } catch (err) {
    if (logger) logger.warn("agent console: couldn't add the onboarding skill", { error: String(err && err.message ? err.message : err) });
    return "failed";
  }
}

async function ownsAgentTicket(db, email) {
  const snap = await db().collection("backlogItems").where("ownerEmail", "==", email).limit(1).get();
  return !snap.empty;
}

async function agentConsoleOf(db, email) {
  const snap = await db().collection("consoleUsers").doc(email).get();
  const data = snap.exists ? snap.data() || {} : null;
  return { rowExists: Boolean(data), agentConsole: (data && data.agentConsole) || {} };
}

// The person's stage, reading what it needs. hasBindingFor: (email) →
// Promise<{has}> (mcp-server.js hasRoutineBindingFor).
async function stageFor(db, session, hasBindingFor, agentConsole = null) {
  if (!eligible(session)) return { stage: null, agentConsole: agentConsole || {} };
  const ac = agentConsole || (await agentConsoleOf(db, session.email)).agentConsole;
  if (ac.completedAt) return { stage: null, agentConsole: ac };
  const [binding, owns] = await Promise.all([hasBindingFor(session.email), ownsAgentTicket(db, session.email)]);
  return { stage: setupStage(ac, { hasBinding: binding.has, ownsAgentTickets: owns }), agentConsole: ac, hasBinding: binding.has };
}

// The trailing nudge for one tools/call, or "" — and the throttle stamp.
// Never throws: a nudge must never fail a tool.
async function nudgeForCall(db, session, toolName, hasBindingFor, { now = Date.now(), logger } = {}) {
  try {
    if (!eligible(session) || NO_NUDGE_TOOLS.has(toolName)) return "";
    // The session carries the row's record (mcp-server.js resolveConsoleUser);
    // undefined only for a caller built without it.
    const { rowExists, agentConsole } = session.agentConsole !== undefined
      ? { rowExists: session.agentConsole !== null, agentConsole: session.agentConsole || {} }
      : await agentConsoleOf(db, session.email);
    if (!rowExists || !shouldConsiderNudge(session, toolName, agentConsole, now)) return "";
    const { stage } = await stageFor(db, session, hasBindingFor, agentConsole);
    // set+merge merges the nested map field by field (the row exists: checked above).
    await db().collection("consoleUsers").doc(session.email).set({ agentConsole: { lastNudgedAt: new Date(now) } }, { merge: true });
    return nudgeText(stage);
  } catch (err) {
    if (logger) logger.warn("agent console: nudge skipped", { error: String(err && err.message ? err.message : err) });
    return "";
  }
}

// setup_my_agent_console. Idempotent: run again, it adds only what is missing.
async function setUp(db, FieldValue, session, { hasBindingFor, publicOrigin, logger } = {}) {
  const email = lower(session.email);
  const userRef = db().collection("consoleUsers").doc(email);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    return { error: `${email} has no row on Settings → Team & agent access, so there is no personal board to set up. An admin's board is the whole board already.` };
  }
  const prior = (userSnap.data() || {}).agentConsole || {};
  // Every Staff Kanban ticket assigned to them (a string or a list).
  const [single, listed] = await Promise.all([
    db().collection("kanbanTasks").where("assignee", "==", email).get(),
    db().collection("kanbanTasks").where("assignee", "array-contains", email).get(),
  ]);
  const tasks = [];
  single.forEach((d) => tasks.push(d.data()));
  listed.forEach((d) => tasks.push(d.data()));
  const projectIds = kanbanProjectIds(tasks, email);
  const snaps = await Promise.all(projectIds.map((id) => db().collection("projects").doc(id).get()));
  const projects = new Map();
  snaps.forEach((s, i) => { if (s.exists) projects.set(projectIds[i], s.data() || {}); });
  const plan = membershipPlan(projectIds, projects, email);
  for (const id of plan.add) {
    await db().collection("projects").doc(id).update({ memberEmails: FieldValue.arrayUnion(email) });
  }
  const memberOf = [...new Set([...(Array.isArray(prior.projectIds) ? prior.projectIds : []), ...plan.add, ...plan.already])].sort();
  const fields = { setUpVia: "mcp", groupBy: SETUP_GROUP_BY, projectIds: memberOf };
  if (!prior.setUpAt) fields.setUpAt = FieldValue.serverTimestamp();
  // set+merge merges the nested map field by field; the row exists (above).
  await userRef.set({ agentConsole: fields }, { merge: true });
  const skill = await ensureOnboardingSkill(db, FieldValue, logger);
  const nameOf = (id) => (projects.get(id) && projects.get(id).name) || id;
  const binding = hasBindingFor ? await hasBindingFor(email) : { has: false };
  return {
    board: publicOrigin ? `${publicOrigin}/#board` : null,
    alreadySetUp: Boolean(prior.setUpAt),
    groupBy: SETUP_GROUP_BY,
    memberships: {
      added: plan.add.map((id) => ({ id, name: nameOf(id) })),
      already: plan.already.map((id) => ({ id, name: nameOf(id) })),
      skipped: plan.skipped,
    },
    routine: {
      hasRoutineBinding: binding.has,
      next: binding.has
        ? "Their Routine is already registered: go straight to the live check."
        : "Next: their own Claude Routine. Call get_routine_setup_instructions and present its walkthrough one step at a time.",
    },
    liveCheck: "Last: they Send to Agent one of their Staff Kanban tickets (kanban_my_work lists them) and click Ready for Dev on their Agent Board; then call check_my_agent_console.",
    skill: { slug: ONBOARDING_SLUG, library: skill },
  };
}

// check_my_agent_console: board, memberships, Routine and the live check;
// stamps the live check (and completion) when it passes.
async function check(db, FieldValue, session, { hasBindingFor, publicOrigin } = {}) {
  const email = lower(session.email);
  const userRef = db().collection("consoleUsers").doc(email);
  const userSnap = await userRef.get();
  const ac = userSnap.exists ? (userSnap.data() || {}).agentConsole || {} : {};
  const [binding, itemsSnap, memberSnap] = await Promise.all([
    hasBindingFor(email),
    db().collection("backlogItems").where("ownerEmail", "==", email).get(),
    db().collection("projects").where("memberEmails", "array-contains", email).get(),
  ]);
  const items = [];
  itemsSnap.forEach((d) => items.push(Object.assign({ id: d.id }, d.data())));
  const keys = [...new Set(items.map((i) => i.kanbanKey).filter((k) => typeof k === "string" && k))];
  const taskSnaps = await Promise.all(keys.map((k) => db().collection("kanbanTasks").doc(k).get()));
  const tasks = new Map();
  taskSnaps.forEach((s, i) => { if (s.exists) tasks.set(keys[i], s.data() || {}); });
  const live = liveCheckFrom(items, tasks, email);
  const projects = [];
  memberSnap.forEach((d) => projects.push({ id: d.id, name: (d.data() || {}).name || d.id }));
  const setUpDone = Boolean(ac.setUpAt);
  const passedBefore = Boolean(ac.liveCheck && ac.liveCheck.passedAt);
  const passed = passedBefore || live.passed;
  if (userSnap.exists && (live.sent || passedBefore)) {
    const liveCheck = {
      itemId: live.itemId || (ac.liveCheck && ac.liveCheck.itemId) || null,
      kanbanKey: live.kanbanKey || (ac.liveCheck && ac.liveCheck.kanbanKey) || null,
      sent: live.sent, fired: live.fired, rolledUp: live.rolledUp, built: live.built,
      checkedAt: FieldValue.serverTimestamp(),
    };
    if (live.passed && !passedBefore) liveCheck.passedAt = FieldValue.serverTimestamp();
    const stamp = { liveCheck };
    if (setUpDone && binding.has && passed && !ac.completedAt) stamp.completedAt = FieldValue.serverTimestamp();
    await userRef.set({ agentConsole: stamp }, { merge: true });
  }
  const complete = setUpDone && binding.has && passed;
  return {
    complete,
    board: { setUp: setUpDone, groupBy: ac.groupBy || null, url: publicOrigin ? `${publicOrigin}/#board` : null },
    memberships: projects.sort((a, b) => a.id.localeCompare(b.id)),
    routine: { hasRoutineBinding: binding.has },
    liveCheck: Object.assign({}, live, { passed }),
    next: !setUpDone ? STAGE_NEXT.setup
      : !binding.has ? STAGE_NEXT.routine
        : !passed ? live.next
          : (live.built ? "Set-up is complete." : `Set-up is complete. ${live.next || ""}`.trim()),
  };
}

module.exports = {
  ONBOARDING_SLUG, ONBOARDING_SKILL_NAME, ONBOARDING_SKILL_VERSION, ONBOARDING_SKILL_MD, NUDGE, SETUP_GROUP_BY, NUDGE_EVERY_MS, NO_NUDGE_TOOLS,
  eligible, setupStage, setupNudge, nudgeText, instructionsFor, shouldConsiderNudge, kanbanProjectIds, membershipPlan, liveCheckFrom,
  defaultSkillDoc, versionNewer, ensureOnboardingSkill, stageFor, nudgeForCall, setUp, check,
};
