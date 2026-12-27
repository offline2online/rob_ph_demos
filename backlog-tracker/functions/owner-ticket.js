"use strict";
// One Staff Kanban ticket that asks the account owner for one approval: raised once, brought up to
// date while it is open, raised again if it was closed too early, closed by the approval itself.
// Used by go-live.js (a release's documentation) and release-help.js (its help articles).
const { FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");
const kanban = require("./kanban");
const kanbanCore = require("./kanban-core");
const review = require("./site-questions-review");

const DUE_DAYS = 3; // working days (Sydney)
const taskRef = (db, key) => db.collection("kanbanTasks").doc(key);
const say = (tx, db, key, who, text) => tx.set(taskRef(db, key).collection("activity").doc(crypto.randomBytes(10).toString("hex")), { who, text, at: FieldValue.serverTimestamp() });
const card = (tx, db, key, t, who) => tx.set(db.collection("kanbanCards").doc(key), kanban.cardData({ ...t, key }, who));

// `load(tx)` reads the record and says what the ticket should be: null when nothing waits, else
//   {key: the ticket it has (or null), title, description, labels, fields: more ticket fields,
//    updated: the activity line of an update, onRaise(tx, key): the caller's own writes}
// -> {action: "none" | "raise" | "update" | "no-owner", key}
async function keep(db, { actor, load }) {
  const to = await review.ownerEmail();
  if (!to) return { action: "no-owner" };
  const rank = await kanban.firstRank("backlog");
  return db.runTransaction(async (tx) => {
    const want = await load(tx);
    if (!want) return { action: "none" };
    const had = want.key ? await tx.get(taskRef(db, want.key)) : null, task = had && had.exists ? had.data() : null;
    const open = task && task.status !== "done", { description } = want;
    if (open && task.description === description) return { action: "none", key: want.key };
    const counterRef = db.collection("kanbanCounters").doc("main"), counter = open ? null : await tx.get(counterRef);
    const due = review.addWorkingDays(review.sydneyDay(Date.now()), DUE_DAYS), stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: actor };
    if (open) {
      const next = { ...task, description, due };
      tx.update(taskRef(db, want.key), { description, due, ...kanban.derived(next), ...stamp });
      card(tx, db, want.key, next, actor); say(tx, db, want.key, actor, want.updated);
      return { action: "update", key: want.key };
    }
    const n = counter.exists && typeof counter.data().nextNumber === "number" ? counter.data().nextNumber : 1, key = kanbanCore.keyOf(n);
    const t = {
      key, number: n, type: "task", title: want.title.slice(0, 200), description, status: "backlog", resolution: null, open: true, rank,
      assignee: to, previousAssignee: "", reporter: to, release: "", sprint: "", project: "", estimate: null, logged: 0, priority: "high",
      due, labels: want.labels, epic: "", links: [], flagged: false, attachments: [], commentCount: 0, acceptanceCriteria: [], ...want.fields,
    };
    Object.assign(t, kanban.derived(t), { createdAt: FieldValue.serverTimestamp(), createdBy: actor }, stamp);
    tx.set(counterRef, { nextNumber: n + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.set(taskRef(db, key), t); card(tx, db, key, t, actor); say(tx, db, key, actor, "raised this ticket");
    want.onRaise(tx, key);
    return { action: "raise", key };
  });
}

// Read the ticket before the transaction's first write; `close` then closes it when it is open.
const read = (tx, db, key) => (key ? tx.get(taskRef(db, key)) : Promise.resolve(null));
function close(tx, db, snap, { actor, by, text, resolution = "completed" }) {
  if (!snap || !snap.exists || snap.data().status === "done") return;
  const key = snap.id, patch = { status: "done", resolution, open: false, needsMoreWork: null, closedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), updatedBy: actor };
  tx.update(taskRef(db, key), patch);
  card(tx, db, key, { ...snap.data(), ...patch }, actor);
  say(tx, db, key, by, text);
}
// Is the ticket there and still open?
async function isOpen(db, key) {
  const t = key ? await taskRef(db, key).get() : null;
  return Boolean(t && t.exists && t.data().status !== "done");
}

module.exports = { keep, read, close, isOpen, DUE_DAYS };
