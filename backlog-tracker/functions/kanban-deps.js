// Cross-board dependencies (ticket yrjTyVBTfy09asCsoxqN, 13 Dec 2026).
//
// A Staff Kanban ticket can wait on an Agent Board ticket and the other way
// round, and the wait is shown and enforced on both boards:
//
//   * Links are stored on both tickets. "PH-3 is blocked by X" (X an Agent
//     Board ticket id) is {is blocked by, X} on kanbanTasks/PH-3 and "PH-3" in
//     backlogItems/X.kanbanBlocks. "X builds after PH-3" is "PH-3" in
//     X.dependsOnItemIds and {blocks, X} on PH-3. Either side may be written
//     first (the board, kanban_* tools, update_backlog_item, a build session);
//     the two triggers below write the other side. Each only writes when the
//     other side is missing, which is what stops them answering each other.
//   * kanbanLocks/{key} (server-only, read by every member) says what a Kanban
//     ticket waits on and what it blocks, each with its board, title and
//     column — Agent Board tickets are their owners' own, so members cannot
//     read them. A ticket with an open blocker is locked: firestore.rules and
//     kanban_move_task refuse a move past Ready for Dev (withdrawing stays
//     allowed). Delivered: an Agent Board ticket Merged to Main (Live), a
//     Kanban ticket Completed.
//   * When the last blocker is delivered the lock lifts by itself and the
//     assignee gets a notification ("PH-343 is ready to start: its blocker is
//     live"). An admin's unlock (kanbanTasks.lockOverride) covers the blockers
//     open when it was granted and is cleared once none are open.
//   * An Agent Board ticket waiting on a Kanban ticket is held from build by
//     the existing dependency hold (functions/build-order.js reads a PH key as
//     a Kanban ticket); the automation's sweep releases it when it is Completed.
"use strict";
const { FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const core = require("./kanban-core");
const buildOrder = require("./build-order");

const db = () => require("firebase-admin/firestore").getFirestore();
const TASKS = "kanbanTasks";
const ITEMS = "backlogItems";
const LOCKS = core.KANBAN_LOCKS;
const NOTES = "kanbanNotifications";

const list = (v) => (Array.isArray(v) ? v : []);
const kanbanKeysOf = (ids) => list(ids).filter((x) => buildOrder.isKanbanKey(x)).map((x) => String(x).trim().toUpperCase());
const agentLinks = (links, type) => list(links).filter((l) => l && l.type === type && core.isAgentId(l.key)).map((l) => l.key);
const diff = (a, b) => ({ added: b.filter((x) => !a.includes(x)), removed: a.filter((x) => !b.includes(x)) });
const sameRows = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

async function readAll(col, ids) {
  if (!ids.length) return [];
  return (await db().getAll(...ids.map((id) => db().collection(col).doc(id)))).map((s) => (s.exists ? s.data() || {} : null));
}

// The dependency rows of a Kanban ticket → { waiting, blocks } (dependencyRef rows).
async function dependencyRows(task) {
  const deps = core.dependencyLinks(task && task.links);
  const kanban = [...new Set(deps.filter((d) => d.board === "kanban").map((d) => d.key))];
  const agent = [...new Set(deps.filter((d) => d.board === "agent").map((d) => d.key))];
  const [kd, ad] = await Promise.all([readAll(TASKS, kanban), readAll(ITEMS, agent)]);
  const byKey = new Map([...kanban.map((k, i) => [k, core.dependencyRef("kanban", k, kd[i])]), ...agent.map((k, i) => [k, core.dependencyRef("agent", k, ad[i])])]);
  return {
    waiting: deps.filter((d) => d.dir === "waits").map((d) => byKey.get(d.key)),
    blocks: deps.filter((d) => d.dir === "blocks").map((d) => byKey.get(d.key)),
  };
}

// A Kanban ticket's lock, worked out fresh (kanban_move_task).
async function lockFor(task) {
  const { waiting } = await dependencyRows(task);
  return core.lockOf(waiting, task && task.lockOverride);
}

// Rebuild kanbanLocks/{key}; tell the assignee when the lock lifted by itself.
// eventId names the notification so a redelivered event writes it once.
async function refreshLock(key, eventId) {
  const ref = db().collection(TASKS).doc(key);
  const lockRef = db().collection(LOCKS).doc(key);
  const [snap, prevSnap] = await Promise.all([ref.get(), lockRef.get()]);
  const prev = prevSnap.exists ? prevSnap.data() || {} : null;
  if (!snap.exists) { if (prev) await lockRef.delete(); return { key, deleted: true }; }
  const task = snap.data() || {};
  const { waiting, blocks } = await dependencyRows(task);
  if (!waiting.length && !blocks.length) {
    if (prev) await lockRef.delete();
    if (task.lockOverride) await ref.update({ lockOverride: FieldValue.delete() });
    return { key, locked: false, none: true };
  }
  const next = core.lockDoc(key, waiting, blocks, task.lockOverride);
  const stored = prev ? { key: prev.key, locked: prev.locked, overridden: prev.overridden, waitingOn: prev.waitingOn, blocks: prev.blocks, override: prev.override || null } : null;
  if (!sameRows(stored, next)) await lockRef.set(Object.assign({}, next, { updatedAt: FieldValue.serverTimestamp() }));
  // An override is spent once nothing it covered is open, or a new blocker arrives.
  const open = waiting.filter((r) => !r.closed).map((r) => r.key);
  const ov = core.cleanLockOverride(task.lockOverride);
  if (task.lockOverride && (!ov || !open.length || open.some((k) => !ov.blockers.includes(k)))) await ref.update({ lockOverride: FieldValue.delete() });
  // Unlocked by itself: was locked, now no blocker is open (not an admin's unlock).
  const wasLocked = !!(prev && prev.locked);
  // (A link a person removed is not a blocker delivered: nobody is told.)
  const unlocked = wasLocked && !open.length && waiting.length > 0;
  if (unlocked && task.assignee && eventId) {
    const to = core.canonicalEmail(String(task.assignee).trim().toLowerCase());
    const doc = { to, from: null, taskKey: key, taskTitle: String(task.title || "").slice(0, 200), kind: "unlocked", text: core.unlockedText(key, waiting), read: false, at: FieldValue.serverTimestamp() };
    try { await db().collection(NOTES).doc(`${eventId}_unlock_${key}_${encodeURIComponent(to).replace(/\./g, "%2E")}`).create(doc); }
    catch (err) { if (!(err && (err.code === 6 || /ALREADY_EXISTS/.test(String(err.message))))) throw err; }
    await ref.collection("activity").add({ who: "kanban-deps", text: core.unlockedText(key, waiting).slice(0, 500), at: FieldValue.serverTimestamp() });
  }
  return { key, locked: next.locked, unlocked };
}

// onDocumentWritten("kanbanTasks/{key}")
async function taskWritten(event) {
  const key = event.params.key;
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const deps = (t) => core.dependencyLinks(t && t.links);
  if (!deps(before).length && !deps(after).length) return null;
  try {
    // The agent side of each link added or removed.
    const waitsOn = diff(agentLinks(before && before.links, "is blocked by"), agentLinks(after && after.links, "is blocked by"));
    const blocksAgent = diff(agentLinks(before && before.links, "blocks"), agentLinks(after && after.links, "blocks"));
    const touched = [...new Set([...waitsOn.added, ...waitsOn.removed, ...blocksAgent.added, ...blocksAgent.removed])];
    if (touched.length) {
      const items = new Map();
      (await readAll(ITEMS, touched)).forEach((d, i) => items.set(touched[i], d));
      const b = db().batch();
      let n = 0;
      for (const id of touched) {
        const it = items.get(id);
        if (!it) continue;
        const ref = db().collection(ITEMS).doc(id);
        const hasBlock = list(it.kanbanBlocks).includes(key), hasDep = list(it.dependsOnItemIds).includes(key);
        if (waitsOn.added.includes(id) && !hasBlock) { b.update(ref, { kanbanBlocks: FieldValue.arrayUnion(key) }); n++; }
        if (waitsOn.removed.includes(id) && hasBlock) { b.update(ref, { kanbanBlocks: FieldValue.arrayRemove(key) }); n++; }
        if (blocksAgent.added.includes(id) && !hasDep && (it.status || "backlog") !== "archived") {
          b.update(ref, Object.assign({ dependsOnItemIds: FieldValue.arrayUnion(key) }, it.dependsOnSource ? {} : { dependsOnSource: "manual" })); n++;
        }
        if (blocksAgent.removed.includes(id) && hasDep) { b.update(ref, { dependsOnItemIds: FieldValue.arrayRemove(key) }); n++; }
      }
      if (n) await b.commit();
    }
    // Locks to rebuild: this ticket when its links or override changed, and
    // every Kanban ticket linked to it when what they show of it changed.
    const linkChange = JSON.stringify(deps(before)) !== JSON.stringify(deps(after));
    const overrideChange = JSON.stringify((before && before.lockOverride) || null) !== JSON.stringify((after && after.lockOverride) || null);
    const shown = (t) => t && JSON.stringify([t.status, t.resolution || null, t.title, t.assignee || ""]);
    const keys = new Set();
    if (!after || linkChange || overrideChange || !before) keys.add(key);
    const others = [...deps(before), ...deps(after)].filter((d) => d.board === "kanban").map((d) => d.key);
    if (!after || shown(before) !== shown(after)) for (const k of others) keys.add(k);
    else if (linkChange) {
      const was = new Set(deps(before).map((d) => d.dir + d.key)), now = new Set(deps(after).map((d) => d.dir + d.key));
      for (const d of [...deps(before), ...deps(after)]) if (d.board === "kanban" && was.has(d.dir + d.key) !== now.has(d.dir + d.key)) keys.add(d.key);
    }
    const out = [];
    for (const k of keys) out.push(await refreshLock(k, event.id));
    return out;
  } catch (err) {
    logger.error("kanban dependencies: task write", { key, error: String(err && err.stack ? err.stack : err) });
    return null;
  }
}

// onDocumentWritten("backlogItems/{itemId}")
async function agentWritten(event) {
  const id = event.params.itemId;
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const depKeys = (d) => kanbanKeysOf(d && d.dependsOnItemIds);
  const blockKeys = (d) => kanbanKeysOf(d && d.kanbanBlocks);
  if (![...depKeys(before), ...depKeys(after), ...blockKeys(before), ...blockKeys(after)].length) return null;
  try {
    // The Kanban side of each PH key added to or removed from dependsOnItemIds.
    const d = diff(depKeys(before), depKeys(after));
    const touched = [...d.added, ...d.removed];
    if (touched.length) {
      const tasks = await readAll(TASKS, touched);
      const b = db().batch();
      let n = 0;
      touched.forEach((k, i) => {
        const t = tasks[i];
        if (!t) return;
        const has = list(t.links).some((l) => l && l.type === "blocks" && l.key === id);
        const link = { type: "blocks", key: id };
        const ref = db().collection(TASKS).doc(k);
        if (d.added.includes(k) && !has && list(t.links).length < 50) {
          b.update(ref, { links: FieldValue.arrayUnion(link) });
          b.set(ref.collection("activity").doc(), { who: "kanban-deps", text: `linked: blocks ${id} (Agent Board)`, at: FieldValue.serverTimestamp() });
          n++;
        }
        if (d.removed.includes(k) && has) {
          b.update(ref, { links: FieldValue.arrayRemove(link) });
          b.set(ref.collection("activity").doc(), { who: "kanban-deps", text: `unlinked: blocks ${id} (Agent Board)`, at: FieldValue.serverTimestamp() });
          n++;
        }
      });
      if (n) await b.commit(); // the Kanban trigger rebuilds those tickets' locks
    }
    // What the Kanban tickets linked to it show of it: its title and column.
    const shown = (x) => x && JSON.stringify([x.status, x.title, !!x.mergeCommit]);
    if (after && before && shown(before) === shown(after)) return { id, mirrored: touched.length };
    const keys = new Set([...blockKeys(before), ...blockKeys(after), ...depKeys(before), ...depKeys(after)].filter((k) => !touched.includes(k)));
    const out = [];
    for (const k of keys) out.push(await refreshLock(k, event.id));
    return out;
  } catch (err) {
    logger.error("kanban dependencies: agent ticket write", { id, error: String(err && err.stack ? err.stack : err) });
    return null;
  }
}

module.exports = { dependencyRows, lockFor, refreshLock, taskWritten, agentWritten };
