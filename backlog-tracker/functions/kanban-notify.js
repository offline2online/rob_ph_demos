// Staff Kanban notifications, fanned out on the server (KB-NAV-2, KB-MOD-3).
//
// One trigger on kanbanTasks and one on its comments subcollection write one
// kanbanNotifications doc per recipient, so the board, the MCP tools and the
// voice path all notify the same way and no client writes a notification.
// Never to the person who acted. A doc is named from the trigger's event id
// and the recipient, so a retried delivery writes nothing twice. Events:
//
//   assigned   assigned to you (create, edit, lane drag, kanban_assign_task, MCP create)
//   commented  a comment on a ticket you are assignee or reporter of, or watching
//   mention    @mentioned in a description or comment, or added to a comment by editing it (wins over the above)
//
// A move between columns tells nobody (12 Nov 2026): not the tester a ticket
// is handed to on its way into Ready for Testing, not the developer it goes
// back to, not its people when it is closed. Notifications written before
// then carry the kinds testing, returned and closed; the bell still words them.
//
// pruneReadFor() deletes one member's read notifications older than 30 days;
// it runs when that member marks notifications read (no scheduled job).
"use strict";
const { FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const core = require("./kanban-core");
const identity = require("./identity");

const db = () => require("firebase-admin/firestore").getFirestore();
const COL = "kanbanNotifications";
const PRUNE_AFTER_DAYS = 30;
// A mention beats the other reasons a person has to be told about the same change.
const RANK = { mention: 3, testing: 2, returned: 2, assigned: 2, closed: 1, commented: 1 };

const clean = (e) => (e ? core.canonicalEmail(String(e).trim().toLowerCase()) : "");
const list = (v) => (Array.isArray(v) ? v : []);

// Adds one reason to the recipients map, keeping the strongest per person.
function add(map, to, kind, via) {
  const email = clean(to);
  if (!email) return;
  const cur = map.get(email);
  if (!cur || RANK[kind] > RANK[cur.kind]) map.set(email, { kind, via: via || null });
}

// What a change to a ticket tells whom: Map(email → { kind, via }).
function recipientsForTask(before, after, actor) {
  const out = new Map();
  if (!after) return out;
  const created = !before;
  const b = before || {};
  // Moving a ticket between columns tells nobody (Rob, 12 Nov 2026: moves are agreed in person). That covers the
  // two hand-offs a move makes by itself, to the tester on the way into Ready for Testing and back to the
  // developer on the way out, and closing a ticket. Being made the assignee any other way still tells them.
  const assigneeChanged = clean(after.assignee) !== clean(b.assignee);
  if (assigneeChanged && after.assignee) {
    const toTesting = after.status === "ready-for-testing" && b.status !== "ready-for-testing";
    // Needs more work (KB-BOARD-5a) hands it to whoever moved it to testing, who may not be the assignee before.
    const sentBack = !!after.needsMoreWork && !b.needsMoreWork;
    const handedBack = b.status === "ready-for-testing" && after.status !== "ready-for-testing" && (sentBack || clean(after.assignee) === clean(b.previousAssignee));
    if (!toTesting && !handedBack) add(out, after.assignee, "assigned");
  }
  // Tagged in the description: only people the change newly names.
  const had = new Set(list(b.mentions).map(clean));
  for (const m of list(after.mentions)) if (!had.has(clean(m))) add(out, m, "mention", "description");
  out.delete(clean(actor));
  return out;
}

function recipientsForComment(task, comment) {
  const out = new Map();
  for (const e of [task.assignee, task.reporter, ...list(task.watchers)]) add(out, e, "commented");
  for (const m of list(comment.mentions)) add(out, m, "mention", "comment");
  out.delete(clean(comment.author));
  return out;
}

async function write(eventId, key, task, actor, recipients) {
  const col = db().collection(COL);
  const title = String(task.title || "").slice(0, 200);
  let written = 0;
  await Promise.all([...recipients].map(async ([to, r]) => {
    const doc = { to, from: clean(actor) || null, taskKey: key, taskTitle: title, kind: r.kind, read: false, at: FieldValue.serverTimestamp() };
    if (r.via) doc.via = r.via;
    // One document per event and person, so a redelivered event writes nothing twice. The address is encoded
    // exactly ("a.b@" and "a_b@" are two people), not folded to underscores.
    try { await col.doc(`${eventId}_${encodeURIComponent(to).replace(/\./g, "%2E")}`).create(doc); written++; }
    catch (err) { if (err && (err.code === 6 || /ALREADY_EXISTS/.test(String(err.message)))) return; throw err; }
  }));
  return written;
}

// onDocumentWritten("kanbanTasks/{key}")
async function taskWritten(event) {
  await identity.refresh(db);
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  if (!after) return null;
  const actor = after.updatedBy || after.createdBy || "";
  const recipients = recipientsForTask(before, after, actor);
  if (!recipients.size) return null;
  return write(event.id, event.params.key, after, actor, recipients);
}

// A comment's creation: { id, params: { key }, data: DocumentSnapshot }
async function commentCreated(event) {
  await identity.refresh(db);
  const comment = event.data.data();
  const snap = await db().collection("kanbanTasks").doc(event.params.key).get();
  if (!snap.exists) return null;
  const task = snap.data();
  const recipients = recipientsForComment(task, comment);
  if (!recipients.size) return null;
  return write(event.id, event.params.key, task, comment.author, recipients);
}

// A comment's edit: only the people newly @mentioned in it are told, never again those it already named.
// A write that leaves the mentions as they were has nobody new to tell, so it stops before reading anything:
// a reaction (KB-MOD-3b) is always one.
async function commentEdited(event) {
  const before = event.data.before.data(), after = event.data.after.data();
  if (JSON.stringify(list(before.mentions)) === JSON.stringify(list(after.mentions))) return null;
  await identity.refresh(db);
  const had = new Set(list(before.mentions).map(clean));
  const fresh = list(after.mentions).filter((m) => !had.has(clean(m)));
  if (!fresh.length) return null;
  const snap = await db().collection("kanbanTasks").doc(event.params.key).get();
  if (!snap.exists) return null;
  const recipients = recipientsForComment(snap.data(), { author: after.author, mentions: fresh });
  for (const e of [...recipients.keys()]) if (!fresh.map(clean).includes(e)) recipients.delete(e);
  if (!recipients.size) return null;
  return write(event.id, event.params.key, snap.data(), after.author, recipients);
}

// A member's read notifications older than 30 days go; unread ones stay until
// read. One query (to, read, at), at most 200 a time, run on the member's own
// "mark read" so no scheduled job is needed. Best effort: an index still
// building, or any other failure, never fails the mark-read.
const PRUNE_BATCH = 200;
async function pruneReadFor(email, now = Date.now()) {
  try {
    const cutoff = new Date(now - PRUNE_AFTER_DAYS * 86400000);
    const snap = await db().collection(COL).where("to", "==", email).where("read", "==", true).where("at", "<", cutoff).limit(PRUNE_BATCH).get();
    if (snap.empty) return 0;
    const b = db().batch();
    snap.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    return snap.size;
  } catch (err) {
    logger.warn("kanban notifications not pruned", { email, error: String(err && err.message ? err.message : err) });
    return 0;
  }
}

module.exports = { taskWritten, commentCreated, commentEdited, pruneReadFor, recipientsForTask, recipientsForComment, PRUNE_AFTER_DAYS, PRUNE_BATCH };
