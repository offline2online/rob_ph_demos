// Team performance (kanban-staff-board/REQUIREMENTS.md → KB-PERF): what the
// monthly summary counts, written by the server as tickets are passed, sent back
// and reacted to. One kanbanPerfEvents document per thing counted, under an id
// made from what it is, so an event delivered twice, or late, changes nothing:
//
//   PH-12_pass                     the ticket's latest pass (a later one replaces it, and its month)
//   PH-12_back_<time>              a send-back: kind failed (Needs fixes) or scope (Scope extended)
//   PH-12_t_<kind>_<who>           a reaction on the ticket, there only while the reaction is
//   PH-12_c_<comment>_<kind>_<who> a reaction on a comment
//
// Each holds the person, project and month as they were: reassigning a ticket or
// moving it to another project later leaves past months alone. Browsers only read
// them (firestore.rules); kanban-core.js perfSummary adds them up.
"use strict";
const core = require("./kanban-core");
const identity = require("./identity");

const db = () => require("firebase-admin/firestore").getFirestore();
const COL = "kanbanPerfEvents";
const docOf = (s) => (s && s.exists ? s.data() : null);
const ms = (v) => { const d = v && v.toDate ? v.toDate() : v; const n = d ? new Date(d).getTime() : NaN; return n; };
const safe = (e) => encodeURIComponent(e).replace(/\./g, "%2E");

// The ticket's activity up to a moment, as kanban-core reads it.
async function logOf(key, until) {
  const snap = await db().collection("kanbanTasks").doc(key).collection("activity").get();
  return snap.docs.map((d) => d.data()).map((x) => ({ who: x.who, text: String(x.text || ""), at: ms(x.at) })).filter((x) => !(x.at > until));
}
// An epic, or a parent that moved itself to testing when its children were done, is
// not counted: its children are, and it has no developer of its own.
const counted = (task, log) => task.type !== "epic" && !(core.lastTestingMove(log) || {}).itself;
const FAILED_LINE = /^marked Needs more work(:|$)/;

// Who gave or took back which kind: [{ kind, who }].
function reactionChanges(before, after) {
  const out = [];
  for (const { key: kind } of core.REACTIONS) {
    const was = core.reactionPeople(before, kind), now = core.reactionPeople(after, kind);
    for (const who of new Set([...was, ...now])) if (was.includes(who) !== now.includes(who)) out.push({ kind, who });
  }
  return out;
}
// Makes each changed reaction's document match the reaction as it stands now, not as this
// event saw it: events may arrive out of order. One already counted keeps its month.
async function syncReactions(source, prefix, changes, make) {
  for (const { kind, who } of changes) {
    const ref = db().collection(COL).doc(`${prefix}_${kind}_${safe(who)}`);
    await db().runTransaction(async (tx) => {
      const [live, ev] = [docOf(await tx.get(source)), await tx.get(ref)];
      if (!live || !core.reactionPeople(live.reactions, kind).includes(who)) { if (ev.exists) tx.delete(ref); return; }
      if (ev.exists) return;
      const doc = make(kind, who);
      if (doc.person !== who) tx.set(ref, doc); // your own work: not counted
    });
  }
}

// onDocumentWritten("kanbanTasks/{key}"). Most writes are none of these and end here, having read nothing.
async function taskWritten(event) {
  const before = docOf(event.data && event.data.before), after = docOf(event.data && event.data.after);
  if (!before || !after) return null;
  const pass = core.isPass(before.status, after.status, after.resolution);
  const back = before.status === "ready-for-testing" && core.NEEDS_WORK_BACK.includes(after.status) && core.needsWork(after)
    && (after.needsMoreWork.at || "") !== ((before.needsMoreWork || {}).at || "");
  const touched = JSON.stringify(before.reactions || null) !== JSON.stringify(after.reactions || null);
  if (!pass && !back && !touched) return null;
  await identity.refresh(db);
  const changes = touched ? reactionChanges(before.reactions, after.reactions) : [];
  if (!pass && !back && !changes.length) return null;
  const key = event.params.key, when = ms(event.time) || Date.now(), at = new Date(when).toISOString();
  const log = await logOf(key, when);
  const movedBy = core.sentToTestingBy(log) || "";
  const base = { key, project: after.project || "", month: core.perfMonth(when), at };
  if (pass && counted(before, log)) {
    const fresh = JSON.stringify(after.passRating || null) !== JSON.stringify(before.passRating || null);
    const r = core.normPassRating(fresh ? after.passRating : null);
    const by = core.canonicalEmail(r.by || after.updatedBy || "");
    const doc = { ...base, kind: "pass", person: core.developerOf(before, { by, movedBy }), by, rating: r.rating, firstTime: !log.some((l) => FAILED_LINE.test(l.text)) };
    const ref = db().collection(COL).doc(`${key}_pass`);
    await db().runTransaction(async (tx) => {
      const cur = docOf(await tx.get(ref));
      if (!cur || !(cur.at > at)) tx.set(ref, doc); // an older pass arriving late never replaces a newer one
    });
  }
  if (back && counted(before, log)) {
    const n = core.normNeedsWork(after.needsMoreWork);
    await db().collection(COL).doc(`${key}_back_${ms(n.at) || when}`).set({ ...base, kind: n.kind === "scope" ? "scope" : "failed", person: core.canonicalEmail(after.assignee || ""), by: core.canonicalEmail(n.by) });
  }
  if (changes.length) {
    const person = core.developerOf(after, { by: (after.passRating || {}).by, movedBy });
    await syncReactions(db().collection("kanbanTasks").doc(key), `${key}_t`, changes, (reaction, by) => ({ ...base, kind: "reaction", on: "ticket", reaction, person, by }));
  }
  return null;
}

// onDocumentWritten("kanbanTasks/{key}/comments/{commentId}"): a reaction on a comment credits who wrote it.
// A deleted comment takes its reactions' counts with it.
async function commentWritten(event) {
  const before = docOf(event.data && event.data.before), after = docOf(event.data && event.data.after);
  const was = (before || {}).reactions || null, now = (after || {}).reactions || null;
  if (JSON.stringify(was) === JSON.stringify(now)) return null;
  await identity.refresh(db);
  const changes = reactionChanges(was, now);
  if (!changes.length) return null;
  const { key, commentId } = event.params, when = ms(event.time) || Date.now();
  const task = docOf(await db().collection("kanbanTasks").doc(key).get()) || {};
  const person = core.canonicalEmail((after || before).author || "");
  await syncReactions(db().collection("kanbanTasks").doc(key).collection("comments").doc(commentId), `${key}_c_${commentId}`, changes,
    (reaction, by) => ({ key, project: task.project || "", month: core.perfMonth(when), at: new Date(when).toISOString(), kind: "reaction", on: "comment", reaction, person, by }));
  return null;
}

module.exports = { taskWritten, commentWritten, reactionChanges, COL };
