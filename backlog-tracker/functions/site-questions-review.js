"use strict";
// Question bank: the one Staff Kanban ticket of questions held for the account owner (ticket
// xwMyb9PcQ5lrsIhMBCTz). Rob, 22 Dec 2026: any question that names a competitor or has no source comes
// to him, and it must be very easy to check and confirm.
//
// What is on it is core.ownerQueue: held, fact checked and publishable. The page's "Needs you" filter and
// the ticket's own review panel (public/js/question-review.js) work it out with the same function from the
// live bank; the ticket's description is a list with links for whoever reads the ticket elsewhere (MCP,
// search), and approves nothing. Nor does moving or closing the ticket: only the owner's decision does
// (POST /mcp/site-questions/decide, decideLot below).
//
//   keepTicket(by): raises the ticket when something is held and none is open, brings an open one up to
//     date, closes it when nothing is left. Works from the bank as it is now, never from what changed, so
//     any caller at any time gives the same result: every write to the bank (onSiteQuestionWritten), the
//     end of the backfill, the hourly job, and the owner's own decisions.
//   One ticket only: consoleConfig/siteQuestionsReview {key, busyUntil} names it, and is read and written
//     in the transaction that writes the ticket, with the ticket counter. The bank is read after the marker
//     in that transaction, so of two runs at once the later one sees everything the earlier one did.
//   A ticket closed or deleted by hand while questions are still held is raised again as a new one.
//   Deadline: DUE_DAYS working days (Sydney) after the oldest question still on it was added.
//   No account owner while something is on the list: nobody can approve it and no ticket can be assigned, so
//     the marker carries noOwner {since, count} and the Dashboard's Needs attention says so (ownerAttention in
//     card-state.js). The next run that finds an owner raises the ticket and drops it.
//   kanbanTasks/{PH-n}.questionReview {since: {questionId: "yyyy-mm-dd"}, raisedAt} marks the ticket.
const { FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");
const logger = require("firebase-functions/logger");
const core = require("./site-questions-core");
const kanban = require("./kanban");
const kanbanCore = require("./kanban-core");
const identity = require("./identity");
const siteQuestions = require("./site-questions");

const db = () => require("firebase-admin/firestore").getFirestore();
const MARKER = ["consoleConfig", "siteQuestionsReview"];
const ACTOR = "question-bank"; // updatedBy / who of what this writes: not a member, so the owner is notified
const TITLE = "Answer Engine: questions held for your decision";
const OLD_TITLE = "Question bank: questions held for your decision"; // an open ticket raised under it is retitled
const PAGE = "https://backlog-tracker-e4ed2.web.app/#question-bank/";
const DUE_DAYS = 2;
const BUSY_MS = 5 * 60 * 1000;
const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plural = (n) => `${n} question${n === 1 ? "" : "s"}`;

const sydneyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });
const sydneyDay = (ms) => { const p = Object.fromEntries(sydneyFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
function addWorkingDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  for (let left = n; left > 0;) { d.setUTCDate(d.getUTCDate() + 1); if (d.getUTCDay() % 6) left--; }
  return d.toISOString().slice(0, 10);
}

function describe(queue) {
  return `<p>${plural(queue.length)} held for your decision.</p><ol>${queue.map((e) => {
    const x = core.reviewItem(e);
    return `<li><a href="${esc(PAGE + encodeURIComponent(x.id))}">${esc(x.question)}</a><br>${esc([core.reviewItemTitle(x), x.holds.join(", "), `Page: ${core.pageLabel(x.page) || "none"}`].join(" · "))}</li>`;
  }).join("")}</ol>`;
}

// The account owner: the enabled admin whose sign-in carries the `owner` claim. Kept a few minutes; "" when
// none, which is never kept. A lookup that broke is not "none": it throws, unless another account is found.
const NO_SIGN_IN = ["auth/user-not-found", "auth/invalid-email"];
let owner = { email: "", at: 0 };
async function ownerEmail() {
  if (owner.email && Date.now() - owner.at < 5 * 60 * 1000) return owner.email;
  await identity.refresh(db);
  const auth = require("firebase-admin/auth").getAuth();
  const rows = await db().collection("consoleUsers").where("role", "==", "admin").get();
  const found = [];
  let broke = null;
  for (const d of rows.docs) {
    if ((d.data() || {}).disabled === true) continue;
    try { const u = await auth.getUserByEmail(d.id); if (u && u.customClaims && u.customClaims.owner === true) found.push(kanbanCore.canonicalEmail(d.id)); } catch (err) { if (!NO_SIGN_IN.includes(err && err.code)) broke = err; }
  }
  if (!found.length && broke) throw broke;
  owner = { email: found.sort()[0] || "", at: Date.now() };
  return owner.email;
}

// What the ticket should say, given the bank, the stored ticket (or null) and the time. Pure.
// -> {action: "none" | "raise" | "update" | "close", ...}
function planTicket(all, ticket, now) {
  const queue = core.ownerQueue(all), open = Boolean(ticket && ticket.status !== "done");
  const was = (open && ticket.questionReview && ticket.questionReview.since) || {};
  if (!queue.length) {
    if (!open) return { action: "none", queue };
    // Completed when the owner decided something on it; withdrawn when the agents took it all back.
    const raisedAt = String((ticket.questionReview || {}).raisedAt || "");
    const decided = all.some((e) => e.verdicts.some((v) => v.decision && String(v.decision.at) >= raisedAt));
    return { action: "close", queue, resolution: decided ? "completed" : "withdrawn" };
  }
  const since = Object.fromEntries(queue.map((e) => [e.id, was[e.id] || sydneyDay(now)]));
  const due = addWorkingDays(Object.values(since).sort()[0], DUE_DAYS), description = describe(queue);
  if (!open) return { action: "raise", queue, since, due, description };
  const title = ticket.title === OLD_TITLE ? TITLE : "";
  const sameList = JSON.stringify(Object.keys(was).sort()) === JSON.stringify(Object.keys(since).sort());
  if (!title && sameList && ticket.description === description && ticket.due === due) return { action: "none", queue };
  return { action: "update", queue, since, due, description, ...(title ? { title } : {}), added: queue.filter((e) => !was[e.id]).length };
}

// `mine`: the owner's own decisions, just made (they held the ticket still meanwhile: busyUntil).
async function keepTicket({ mine = false } = {}) {
  const store = db(), markerRef = store.collection(MARKER[0]).doc(MARKER[1]);
  const taskRef = (key) => store.collection("kanbanTasks").doc(key);
  const busy = (m) => !mine && Number(m.busyUntil) > Date.now();
  // During the backfill nothing is raised; it calls here itself when it is done.
  if (!(await store.collection("consoleConfig").doc(siteQuestions.GATE_MARKER).get()).exists) return { action: "none" };
  const seen = (await markerRef.get()).data() || {};
  if (busy(seen)) return { action: "none" };
  const seenTask = seen.key ? await taskRef(seen.key).get() : null;
  const first = planTicket(await siteQuestions.loadAll(store), seenTask && seenTask.exists ? seenTask.data() : null, Date.now());
  // Who decides them: "" for no owner, null for not known (nothing waits, or the lookup broke).
  let to = null;
  if (first.queue.length) {
    try { to = await ownerEmail(); } catch (err) {
      if (first.action === "raise") throw err;
      logger.warn("question bank review ticket: the account owner could not be looked up", { error: String((err && err.message) || err) });
    }
  }
  // What the marker should say about a missing owner: null when there is one, or nothing waits.
  const noOwnerOf = (m, plan) => {
    if (!plan.queue.length || to) return null;
    return to === null ? m.noOwner || null : { since: (m.noOwner || {}).since || new Date().toISOString(), count: plan.queue.length };
  };
  const said = (m, v) => (v ? Boolean(m.noOwner) && m.noOwner.since === v.since && m.noOwner.count === v.count : !m.noOwner);
  if (first.action === "none" && !mine && said(seen, noOwnerOf(seen, first))) return { action: "none", key: seen.key || "" };
  const rank = first.action === "raise" ? await kanban.firstRank("backlog") : 0;
  return store.runTransaction(async (tx) => {
    const marker = (await tx.get(markerRef)).data() || {};
    if (busy(marker)) return { action: "none" };
    const snap = marker.key ? await tx.get(taskRef(marker.key)) : null;
    const task = snap && snap.exists ? snap.data() : null;
    const plan = planTicket(await siteQuestions.loadAll(store), task, Date.now());
    if (plan.action === "raise" && to === null) to = await ownerEmail(); // held since the first look
    const noOwner = noOwnerOf(marker, plan), stale = Boolean(marker.busyUntil) || !said(marker, noOwner);
    const mark = (key) => tx.set(markerRef, { key, busyUntil: 0, ...(noOwner ? { noOwner } : {}), updatedAt: FieldValue.serverTimestamp() });
    if (plan.action === "none") { if (stale) mark(marker.key || ""); return { action: "none", key: marker.key || "" }; }
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: ACTOR };
    const say = (key, text) => tx.set(taskRef(key).collection("activity").doc(crypto.randomBytes(10).toString("hex")), { who: ACTOR, text, at: FieldValue.serverTimestamp() });
    const card = (key, t) => tx.set(store.collection("kanbanCards").doc(key), kanban.cardData({ ...t, key }, ACTOR));
    if (plan.action === "raise") {
      if (!to) { if (stale) mark(marker.key || ""); return { action: "no-owner", count: plan.queue.length }; }
      const assignee = to;
      const counterRef = store.collection("kanbanCounters").doc("main"), c = await tx.get(counterRef);
      const n = c.exists && typeof c.data().nextNumber === "number" ? c.data().nextNumber : 1, key = kanbanCore.keyOf(n);
      const t = {
        key, number: n, type: "task", title: TITLE, description: plan.description, status: "backlog", resolution: null, open: true, rank,
        assignee, previousAssignee: "", reporter: assignee, release: "", sprint: "", project: "", estimate: null, logged: 0, priority: "high",
        due: plan.due, labels: ["question-bank"], epic: "", links: [], flagged: false, attachments: [], commentCount: 0, acceptanceCriteria: [],
        questionReview: { since: plan.since, raisedAt: new Date().toISOString() },
      };
      Object.assign(t, kanban.derived(t), { createdAt: FieldValue.serverTimestamp(), createdBy: ACTOR }, stamp);
      tx.set(counterRef, { nextNumber: n + 1, updatedAt: FieldValue.serverTimestamp() });
      tx.set(taskRef(key), t);
      card(key, t);
      say(key, `raised this ticket: ${plural(plan.queue.length)}`);
      mark(key);
      return { action: "raise", key, count: plan.queue.length };
    }
    const key = marker.key;
    if (plan.action === "close") {
      const patch = { status: "done", resolution: plan.resolution, open: false, needsMoreWork: null, closedAt: FieldValue.serverTimestamp(), ...stamp };
      tx.update(taskRef(key), patch);
      card(key, { ...task, ...patch });
      say(key, `${kanbanCore.statusLabel(task.status, null)} → ${kanbanCore.statusLabel("done", plan.resolution)} · nothing is held any more`);
      mark(key);
      return { action: "close", key, count: 0 };
    }
    const renamed = plan.title ? { title: plan.title } : {};
    const next = { ...task, key, ...renamed, description: plan.description, due: plan.due };
    const patch = { ...renamed, description: plan.description, due: plan.due, questionReview: { ...(task.questionReview || {}), since: plan.since }, ...kanban.derived(next), ...stamp };
    tx.update(taskRef(key), patch);
    card(key, { ...next, ...patch });
    if (plan.added) say(key, `added ${plural(plan.added)}`);
    mark(key);
    return { action: "update", key, count: plan.queue.length };
  });
}

// For the triggers: a failure is logged, never thrown; the next change or the hourly run puts it right.
async function keepQuietly(by) {
  try {
    const out = await keepTicket();
    if (out.action === "no-owner") logger.warn("question bank review ticket not raised: no enabled admin carries the owner claim (scripts/set-owner-claim.js)", { by, ...out });
    else if (out.action !== "none") logger.info("question bank review ticket", { by, ...out });
    return out;
  } catch (err) { logger.error("question bank review ticket failed", { by, error: String((err && err.stack) || err) }); return { action: "failed" }; }
}

// The owner's approve for the lot. The ticket is held still while the questions are decided, so it changes
// once, and then says what the owner did. -> {error} | {results, left}
async function decideLot(body, by) {
  const store = db(), markerRef = store.collection(MARKER[0]).doc(MARKER[1]);
  const marker = (await markerRef.get()).data() || {};
  if (marker.key) await markerRef.set({ ...marker, busyUntil: Date.now() + BUSY_MS });
  let out;
  try {
    out = await siteQuestions.decideQuestions(body, by, store);
    const ok = (out.results || []).filter((r) => !r.error), n = (d) => ok.filter((r) => r.decision === d).length;
    const text = [n("approved") ? `approved ${plural(n("approved"))}` : "", n("rejected") ? `sent back ${plural(n("rejected"))}` : ""].filter(Boolean).join(", ");
    if (marker.key && text) await store.collection("kanbanTasks").doc(marker.key).collection("activity").add({ who: by, text, at: FieldValue.serverTimestamp() });
  } finally {
    try { await keepTicket({ mine: true }); } catch (err) { logger.error("question bank review ticket failed", { by: "decision", error: String((err && err.stack) || err) }); }
  }
  return out;
}

module.exports = { keepTicket, keepQuietly, decideLot, planTicket, addWorkingDays, sydneyDay, ownerEmail, ACTOR, DUE_DAYS, MARKER };
