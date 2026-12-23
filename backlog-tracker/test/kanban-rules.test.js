// Security rules for Staff Kanban (../firestore.rules, "Staff Kanban"),
// run inside the Firestore emulator by `npm run test:rules`, beside
// firestore-rules.test.js and in the same style: the real rules file, one
// assert per case, a fresh set of documents before each.
//
// The writes here are the ones public/js/kanban/kanban-store.js makes:
// createTask is a transaction (counter + ticket), updateTask a batch.
const fs = require("fs");
const path = require("path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, getDoc, getDocs, collection, query, where, limit, setDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch, runTransaction, increment } = require("firebase/firestore");

const RULES = fs.readFileSync(path.join(__dirname, "..", "firestore.rules"), "utf8");

const OWNER = { uid: "owner", claims: { email: "owner@example.com", email_verified: true, owner: true } };
const MEMBER = { uid: "member", claims: { email: "sam@ph.example", email_verified: true } };
const VIEWER = { uid: "viewer", claims: { email: "kit@ph.example", email_verified: true } };
const ADMIN = { uid: "admin", claims: { email: "ada@ph.example", email_verified: true } };
const STRANGER = { uid: "stranger", claims: { email: "someone@example.com", email_verified: true } };
const SAM = MEMBER.claims.email;

let env;
const results = [];

// A ticket as kanban-store.js writes it.
function task(n, over = {}) {
  return Object.assign({
    key: `PH-${n}`, number: n, type: "task", title: "A task", description: "", descriptionText: "",
    status: "backlog", resolution: null, open: true, rank: 10, assignee: "", previousAssignee: "", reporter: SAM,
    release: "", sprint: "", estimate: null, logged: 0, priority: "medium", due: "", labels: [], epic: "", links: [],
    flagged: false, attachments: [], mentions: [], searchTokens: ["a", "task"], commentCount: 0,
    createdAt: serverTimestamp(), createdBy: SAM, updatedAt: serverTimestamp(), updatedBy: SAM,
  }, over);
}

async function reset() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "consoleUsers/sam@ph.example"), { email: SAM, role: "editor" });
    await setDoc(doc(db, "consoleUsers/kit@ph.example"), { email: "kit@ph.example", role: "viewer" });
    await setDoc(doc(db, "consoleUsers/ada@ph.example"), { email: "ada@ph.example", role: "admin" });
    await setDoc(doc(db, "kanbanCounters/main"), { nextNumber: 8 });
    await setDoc(doc(db, "kanbanTasks/PH-7"), task(7, { createdAt: new Date(0), updatedAt: new Date(0) }));
    await setDoc(doc(db, "kanbanCards/PH-7"), { key: "PH-7", type: "task", title: "A task", status: "backlog", resolution: null, open: true, rank: 10, assignee: "", previousAssignee: "", release: "", sprint: "", priority: "medium", flagged: false, estimate: null, logged: 0, due: "", labels: [], epic: "", commentCount: 0, attachmentCount: 0, updatedAt: new Date(0), updatedBy: SAM });
    await setDoc(doc(db, "kanbanTasks/PH-7/comments/c1"), { author: SAM, html: "<p>x</p>", text: "x", at: new Date(0) });
    for (const [id, author] of [["c4", SAM], ["c5", SAM], ["c6", "ada@ph.example"]]) await setDoc(doc(db, "kanbanTasks/PH-7/comments/" + id), { author, html: "<p>x</p>", text: "x", at: new Date(0) });
    // Comments of one person under each of their two addresses (KB-PPL-3), and the map that pairs them.
    await setDoc(doc(db, "kanbanTasks/PH-7/comments/c7"), { author: "owner@example.com", html: "<p>x</p>", text: "x", via: "voice", at: new Date(0) });
    await setDoc(doc(db, "kanbanTasks/PH-7/comments/c8"), { author: "owner.alias@example.com", html: "<p>x</p>", text: "x", at: new Date(0) });
    await setDoc(doc(db, "consoleConfig/identity"), { personAliases: { "owner.alias@example.com": "owner@example.com" } });
    await setDoc(doc(db, "kanbanTasks/PH-7/activity/a1"), { who: SAM, text: "Backlog → In Progress", at: new Date(0) });
    await setDoc(doc(db, "kanbanNotifications/n1"), { to: SAM, from: "ada@ph.example", taskKey: "PH-7", taskTitle: "A task", kind: "description", read: false, at: new Date(0) });
    await setDoc(doc(db, "kanbanNotifications/o1"), { to: "owner@example.com", from: "ada@ph.example", taskKey: "PH-7", taskTitle: "A task", kind: "assigned", read: false, at: new Date(0) });
    await setDoc(doc(db, "kanbanNotifications/n3"), { to: SAM, from: "ada@ph.example", taskKey: "PH-7", taskTitle: "A task", kind: "description", read: true, at: new Date(0) });
    await setDoc(doc(db, "memberDirectory/sam@ph.example"), { email: SAM, displayName: "Sam Sample" });
    await setDoc(doc(db, "kanbanSettings/main"), { tester: "owner@example.com" });
  });
}

async function check(label, expectation, run) {
  try {
    await reset();
    await (expectation === "allow" ? assertSucceeds(run()) : assertFails(run()));
    results.push({ label, ok: true, expectation });
  } catch (err) {
    results.push({ label, ok: false, expectation, err: err.message });
  }
}
const as = (user) => (user ? env.authenticatedContext(user.uid, user.claims) : env.unauthenticatedContext()).firestore();
const asUser = (user, data) => Object.assign(data, { updatedBy: user.claims.email, createdBy: user.claims.email });

// kanban-store.js createTask: read the counter, write counter + ticket together.
function create(user, n, over = {}, counterNext = n + 1) {
  const db = as(user);
  return runTransaction(db, async (tx) => {
    await tx.get(doc(db, "kanbanCounters/main"));
    tx.set(doc(db, "kanbanCounters/main"), { nextNumber: counterNext, updatedAt: serverTimestamp() });
    tx.set(doc(db, `kanbanTasks/PH-${n}`), asUser(user, task(n, over)));
  });
}

async function main() {
  env = await initializeTestEnvironment({
    projectId: "demo-backlog-tracker",
    firestore: { rules: RULES, host: "127.0.0.1", port: 8080 },
  });

  // ── Keys (KB-TASK-1) ────────────────────────────────────────────────────
  await check("A member creates the next ticket with the counter (PH-8)", "allow", () => create(MEMBER, 8));
  await check("The very first ticket creates the counter (PH-1, next 2)", "allow", async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), "kanbanCounters/main")));
    const db = as(MEMBER);
    return runTransaction(db, async (tx) => {
      await tx.get(doc(db, "kanbanCounters/main"));
      tx.set(doc(db, "kanbanCounters/main"), { nextNumber: 2, updatedAt: serverTimestamp() });
      tx.set(doc(db, "kanbanTasks/PH-1"), asUser(MEMBER, task(1)));
    });
  });
  await check("A missing counter can't be created far ahead", "deny", async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), "kanbanCounters/main")));
    return create(MEMBER, 7, {}, 8);
  });
  await check("A ticket can't skip ahead of the counter (PH-9 while next is 8)", "deny", () => create(MEMBER, 9, {}, 10));
  await check("A ticket can't reuse an existing key (PH-7)", "deny", () => create(MEMBER, 7, {}, 8));
  await check("A ticket can't be created without advancing the counter", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanTasks/PH-8"), asUser(MEMBER, task(8))));
  await check("The counter can't advance without its ticket", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanCounters/main"), { nextNumber: 9 }));
  await check("The counter can't go backwards", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanCounters/main"), { nextNumber: 3 }));
  await check("A key must match its number", "deny", () => {
    const db = as(MEMBER);
    return runTransaction(db, async (tx) => {
      await tx.get(doc(db, "kanbanCounters/main"));
      tx.set(doc(db, "kanbanCounters/main"), { nextNumber: 9 });
      tx.set(doc(db, "kanbanTasks/PH-8"), asUser(MEMBER, task(8, { key: "PH-8", number: 99 })));
    });
  });
  await check("A ticket can't be created claiming someone else made it", "deny", () => {
    const db = as(MEMBER);
    return runTransaction(db, async (tx) => {
      await tx.get(doc(db, "kanbanCounters/main"));
      tx.set(doc(db, "kanbanCounters/main"), { nextNumber: 9 });
      tx.set(doc(db, "kanbanTasks/PH-8"), Object.assign(task(8), { createdBy: "ada@ph.example", updatedBy: SAM }));
    });
  });

  // ── Who ─────────────────────────────────────────────────────────────────
  await check("A viewer can read the board", "allow", () => getDoc(doc(as(VIEWER), "kanbanTasks/PH-7")));
  await check("A viewer can't create a ticket", "deny", () => create(VIEWER, 8));
  await check("A viewer can't move a ticket", "deny", () =>
    updateDoc(doc(as(VIEWER), "kanbanTasks/PH-7"), { status: "in-progress", updatedBy: VIEWER.claims.email }));
  await check("Someone who isn't a member can't read the board", "deny", () => getDoc(doc(as(STRANGER), "kanbanTasks/PH-7")));
  await check("Signed out can't read the board", "deny", () => getDoc(doc(as(null), "kanbanTasks/PH-7")));

  // ── Updates ─────────────────────────────────────────────────────────────
  await check("A member moves a ticket with its activity line (one batch)", "allow", () => {
    const db = as(MEMBER), b = writeBatch(db);
    b.update(doc(db, "kanbanTasks/PH-7"), { status: "in-progress", resolution: null, open: true, rank: 5, updatedAt: serverTimestamp(), updatedBy: SAM });
    b.set(doc(collection(db, "kanbanTasks/PH-7/activity")), { who: SAM, text: "Backlog → In Progress", at: serverTimestamp() });
    return b.commit();
  });
  await check("Completing a ticket needs a resolution", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { status: "done", resolution: null, open: false, updatedBy: SAM }));
  await check("Completed / withdrawn: open must follow the status", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { status: "done", resolution: "withdrawn", open: true, updatedBy: SAM }));
  await check("A member withdraws a ticket", "allow", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { status: "done", resolution: "withdrawn", open: false, closedAt: serverTimestamp(), updatedBy: SAM }));
  await check("An unknown status is refused", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { status: "shipped", updatedBy: SAM }));
  await check("updatedBy must be the caller", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { title: "Renamed", updatedBy: "ada@ph.example" }));
  await check("A ticket's number can't change", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { number: 1, updatedBy: SAM }));
  await check("A title can't be emptied", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { title: "", updatedBy: SAM }));
  await check("A member deletes a ticket", "allow", () => deleteDoc(doc(as(MEMBER), "kanbanTasks/PH-7")));
  await check("Server search: array-contains on searchTokens is readable", "allow", () =>
    getDocs(query(collection(as(MEMBER), "kanbanTasks"), where("searchTokens", "array-contains", "task"), limit(200))));

  // ── The board's cards (kanbanCards): the light copy of a ticket ──────────
  const card = (n, over = {}) => Object.assign({
    key: `PH-${n}`, type: "task", title: "A task", status: "backlog", resolution: null, open: true, rank: 10, assignee: "", previousAssignee: "",
    release: "", sprint: "", priority: "medium", flagged: false, estimate: null, logged: 0, due: "", labels: [], epic: "", commentCount: 0, attachmentCount: 0,
    updatedAt: serverTimestamp(), updatedBy: SAM,
  }, over);
  await check("A member reads a card, and so does a viewer", "allow", async () => {
    await assertSucceeds(getDoc(doc(as(VIEWER), "kanbanCards/PH-7")));
    return getDocs(query(collection(as(MEMBER), "kanbanCards"), where("open", "==", true)));
  });
  await check("Someone who isn't a member can't read a card", "deny", () => getDoc(doc(as(STRANGER), "kanbanCards/PH-7")));
  await check("A ticket and its card are created together", "allow", () => {
    const db = as(MEMBER);
    return runTransaction(db, async (tx) => {
      await tx.get(doc(db, "kanbanCounters/main"));
      tx.set(doc(db, "kanbanCounters/main"), { nextNumber: 9, updatedAt: serverTimestamp() });
      tx.set(doc(db, "kanbanTasks/PH-8"), asUser(MEMBER, task(8)));
      tx.set(doc(db, "kanbanCards/PH-8"), card(8));
    });
  });
  await check("A card carries a project", "allow", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { project: "New5VKTF2QBqT3T4YEla" })));
  await check("A card's project must be a string", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { project: 7 })));
  await check("A card's project is at most 100 characters", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { project: "p".repeat(101) })));
  await check("A ticket's project must be a string", "deny", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { project: ["x"], updatedBy: SAM }));
  await check("A ticket's project is at most 100 characters", "deny", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { project: "p".repeat(101), updatedBy: SAM }));
  await check("A ticket can name a project", "allow", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { project: "New5VKTF2QBqT3T4YEla", updatedBy: SAM }));
  // ── Needs more work (KB-BOARD-5a): the stamp of a ticket sent back from testing ──
  const nmw = { reason: "Save still fails", by: SAM, at: "2026-11-24T03:30:00.000Z" };
  await check("A ticket is stamped Needs more work, and its card with it", "allow", async () => {
    await updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { status: "ready-for-dev", needsMoreWork: nmw, updatedBy: SAM });
    return setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { status: "ready-for-dev", needsMoreWork: nmw }));
  });
  await check("The stamp is cleared", "allow", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { needsMoreWork: null, updatedBy: SAM }));
  await check("A card's stamp carries no other keys", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { needsMoreWork: Object.assign({ html: "x" }, nmw) })));
  await check("A ticket's stamp reason is at most 500 characters", "deny", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { needsMoreWork: Object.assign({}, nmw, { reason: "r".repeat(501) }), updatedBy: SAM }));
  await check("A ticket's stamp is a map", "deny", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { needsMoreWork: "yes", updatedBy: SAM }));
  // ── Send to Agent (KB-AGENT-1): agent links and counts are the server's ──
  const withAgents = () => env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await updateDoc(doc(db, "kanbanTasks/PH-7"), { agentTickets: [{ id: "a1", projectId: "p1" }], agentTotal: 1, agentDone: 0 });
    await updateDoc(doc(db, "kanbanCards/PH-7"), { agentTotal: 1, agentDone: 0 });
  });
  await check("A page can't link agent tickets to a ticket", "deny", () => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { agentTickets: [{ id: "x", projectId: "p" }], updatedBy: SAM }));
  await check("A page can't mark a ticket's agent work built", "deny", async () => { await withAgents(); return updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { agentDone: 1, updatedBy: SAM }); });
  await check("A page edits a ticket that has agent tickets, keeping them", "allow", async () => { await withAgents(); return updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), { title: "Renamed", updatedBy: SAM }); });
  await check("A page can't change a card's agent counts", "deny", async () => { await withAgents(); return setDoc(doc(as(MEMBER), "kanbanCards/PH-7"), { agentDone: 1, updatedBy: SAM }, { merge: true }); });
  await check("A page updates a card that carries agent counts, keeping them", "allow", async () => { await withAgents(); return setDoc(doc(as(MEMBER), "kanbanCards/PH-7"), { title: "Renamed", updatedAt: serverTimestamp(), updatedBy: SAM }, { merge: true }); });
  // ── Acceptance criteria (KB-TASK-12): stored as "<id>\t<0|1>\t<text>" lines ──
  const line = (i, done = 0, text = `Criterion ${i}`) => `${String(i).padStart(8, "a")}\t${done}\t${text}`;
  const crit = (n, done = 0, text) => Array.from({ length: n }, (_, i) => line(i, done, text));
  const setCrit = (list, over = {}) => updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7"), Object.assign({ acceptanceCriteria: list, updatedBy: SAM }, over));
  await check("A ticket can carry 5 criteria", "allow", () => setCrit(crit(5)));
  await check("A ticket can carry 50 criteria", "allow", () => setCrit(crit(50)));
  await check("A ticket can't carry 51 criteria", "deny", () => setCrit(crit(51)));
  await check("A ticket can clear its criteria", "allow", () => setCrit([]));
  await check("A criterion of 500 characters is accepted", "allow", () => setCrit([line(1, 0, "x".repeat(500))]));
  await check("A criterion of 501 characters is refused", "deny", () => setCrit([line(1, 0, "x".repeat(501))]));
  await check("A 501-character criterion is refused in the last of 50 slots", "deny", () => setCrit([...crit(49), line(49, 0, "x".repeat(501))]));
  await check("A 501-character criterion is refused in the first slot", "deny", () => setCrit([line(0, 0, "x".repeat(501)), ...crit(5).slice(1)]));
  await check("An empty criterion is refused", "deny", () => setCrit([line(1, 0, "")]));
  await check("A criterion without an id is refused", "deny", () => setCrit(["\t0\ttext"]));
  await check("A criterion with a bad done flag is refused", "deny", () => setCrit([line(1, 2)]));
  await check("A criterion holding a line break is refused", "deny", () => setCrit(["abcdefgh\t0\tone\ntwo"]));
  await check("Criteria stored as objects are refused", "deny", () => setCrit([{ id: "abcdefgh", text: "x", done: false }]));
  await check("Criteria that aren't a list are refused", "deny", () => setCrit("abcdefgh\t0\tx"));
  await check("Ticking one of 50 criteria is accepted", "allow", async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), "kanbanTasks/PH-7"), { acceptanceCriteria: crit(50) }));
    return setCrit([line(0, 1), ...crit(50).slice(1)]);
  });
  await check("A ticket is created with criteria", "allow", () => create(MEMBER, 8, { acceptanceCriteria: crit(5) }));
  await check("A ticket is not created with 51 criteria", "deny", () => create(MEMBER, 8, { acceptanceCriteria: crit(51) }));
  await check("A card carries the criteria counts", "allow", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { acTotal: 5, acDone: 2 })));
  await check("A card's done count can't exceed its total", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { acTotal: 2, acDone: 3 })));
  await check("A card's total is at most 50", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { acTotal: 51, acDone: 0 })));
  await check("A card can't carry the criteria text", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { acceptanceCriteria: crit(2) })));
  await check("A card with a description can't be written", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { description: "<p>big</p>" })));
  await check("A card can't carry search tokens", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { searchTokens: ["a"] })));
  await check("A card's key must be its id", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(9)));
  await check("A card in Done needs a resolution", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { status: "done", open: false })));
  await check("A card's open flag follows its status", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { status: "done", resolution: "completed", open: true })));
  await check("A card can't be written in someone else's name", "deny", () => setDoc(doc(as(MEMBER), "kanbanCards/PH-8"), card(8, { updatedBy: "ada@ph.example" })));
  await check("A move writes the ticket, its card and the activity line together", "allow", () => {
    const db = as(MEMBER), b = writeBatch(db);
    b.update(doc(db, "kanbanTasks/PH-7"), { status: "in-progress", resolution: null, open: true, rank: 5, updatedAt: serverTimestamp(), updatedBy: SAM });
    b.set(doc(db, "kanbanCards/PH-7"), { status: "in-progress", open: true, rank: 5, updatedAt: serverTimestamp(), updatedBy: SAM }, { merge: true });
    return b.commit();
  });
  await check("A viewer can't write a card", "deny", () => setDoc(doc(as(VIEWER), "kanbanCards/PH-8"), card(8, { updatedBy: VIEWER.claims.email })));
  await check("A member deletes a card with its ticket", "allow", () => {
    const db = as(MEMBER), b = writeBatch(db);
    b.delete(doc(db, "kanbanTasks/PH-7")); b.delete(doc(db, "kanbanCards/PH-7"));
    return b.commit();
  });

  // ── Comments and activity ───────────────────────────────────────────────
  await check("A member comments, bumping the count", "allow", () => {
    const db = as(MEMBER), b = writeBatch(db);
    b.set(doc(collection(db, "kanbanTasks/PH-7/comments")), { author: SAM, html: "<p>hi</p>", text: "hi", mentions: [], at: serverTimestamp() });
    b.update(doc(db, "kanbanTasks/PH-7"), { commentCount: increment(1), updatedAt: serverTimestamp(), updatedBy: SAM });
    return b.commit();
  });
  await check("A comment can't be written in someone else's name", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c2"), { author: "ada@ph.example", html: "", text: "x", at: serverTimestamp() }));
  await check("An author edits their own comment (text, mentions, edited-at)", "allow", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c1"), { html: "<p>edited</p>", text: "edited", mentions: [], editedAt: serverTimestamp() }));
  await check("A member can't edit someone else's comment", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c6"), { html: "<p>mine now</p>", text: "mine now", mentions: [], editedAt: serverTimestamp() }));
  await check("An admin can't edit a member's comment", "deny", () =>
    updateDoc(doc(as(ADMIN), "kanbanTasks/PH-7/comments/c4"), { html: "<p>no</p>", text: "no", mentions: [], editedAt: serverTimestamp() }));
  await check("An edit can't change the author or the time", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c4"), { author: "ada@ph.example", editedAt: serverTimestamp() }));
  await check("An edit must stamp editedAt with the server time", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c4"), { html: "<p>y</p>", text: "y", mentions: [], editedAt: new Date(0) }));
  await check("A viewer can't edit a comment", "deny", () =>
    updateDoc(doc(as(VIEWER), "kanbanTasks/PH-7/comments/c4"), { html: "<p>y</p>", text: "y", mentions: [], editedAt: serverTimestamp() }));
  await check("A member can't delete someone else's comment", "deny", () => deleteDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c6")));
  await check("An author deletes their own comment", "allow", () => deleteDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c5")));
  await check("An admin deletes anyone's comment", "allow", () => deleteDoc(doc(as(ADMIN), "kanbanTasks/PH-7/comments/c4")));
  await check("The activity log is append-only", "deny", () =>
    updateDoc(doc(as(MEMBER), "kanbanTasks/PH-7/activity/a1"), { text: "rewritten" }));
  await check("An activity line can't be deleted", "deny", () => deleteDoc(doc(as(ADMIN), "kanbanTasks/PH-7/activity/a1")));
  await check("A viewer can't comment", "deny", () =>
    setDoc(doc(as(VIEWER), "kanbanTasks/PH-7/comments/c3"), { author: VIEWER.claims.email, html: "", text: "x", at: serverTimestamp() }));

  // ── Settings and sprints (admins) ───────────────────────────────────────
  await check("An admin changes Kanban settings", "allow", () =>
    setDoc(doc(as(ADMIN), "kanbanSettings/main"), { tester: SAM, updatedBy: ADMIN.claims.email }, { merge: true }));
  await check("A member can't change Kanban settings", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanSettings/main"), { tester: SAM, updatedBy: SAM }, { merge: true }));
  await check("A member reads Kanban settings", "allow", () => getDoc(doc(as(MEMBER), "kanbanSettings/main")));
  await check("An admin adds a sprint", "allow", () => setDoc(doc(as(ADMIN), "kanbanSprints/s1"), { name: "Sprint 43", start: "2026-11-11", end: "2026-11-24" }));
  await check("A member can't add a sprint", "deny", () => setDoc(doc(as(MEMBER), "kanbanSprints/s1"), { name: "Sprint 43" }));

  // ── Mentions ────────────────────────────────────────────────────────────
  // Notifications are written by the server's fan-out (functions/kanban-notify.js),
  // never by a browser, so even a well-formed one is refused.
  await check("A member can't create a notification (the server writes them)", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanNotifications/n2"), { to: "ada@ph.example", from: SAM, taskKey: "PH-7", taskTitle: "A task", kind: "comment", read: false, at: serverTimestamp() }));
  await check("A notification can't claim to be from someone else", "deny", () =>
    setDoc(doc(as(MEMBER), "kanbanNotifications/n2"), { to: "ada@ph.example", from: "owner@example.com", taskKey: "PH-7", taskTitle: "", kind: "comment", read: false, at: serverTimestamp() }));
  await check("The person notified reads their mentions (the bell's query)", "allow", () =>
    getDocs(query(collection(as(MEMBER), "kanbanNotifications"), where("to", "==", SAM), limit(100))));
  await check("Nobody else reads them", "deny", () =>
    getDocs(query(collection(as(ADMIN), "kanbanNotifications"), where("to", "==", SAM), limit(100))));
  await check("The person notified marks one read", "allow", () => updateDoc(doc(as(MEMBER), "kanbanNotifications/n1"), { read: true }));
  await check("…and can't rewrite it", "deny", () => updateDoc(doc(as(MEMBER), "kanbanNotifications/n1"), { taskTitle: "edited" }));
  await check("The person notified deletes one that is already read (the 30-day prune)", "allow", () => deleteDoc(doc(as(MEMBER), "kanbanNotifications/n3")));
  await check("…but not an unread one", "deny", () => deleteDoc(doc(as(MEMBER), "kanbanNotifications/n1")));
  await check("Nobody deletes someone else's read notification", "deny", () => deleteDoc(doc(as(ADMIN), "kanbanNotifications/n3")));
  await check("The prune query (own, read, older than 30 days) is allowed", "allow", () =>
    getDocs(query(collection(as(MEMBER), "kanbanNotifications"), where("to", "==", SAM), where("read", "==", true), where("at", "<", new Date(Date.now() - 30 * 86400000)), limit(200))));

  // The owner's second address is the same person; notifications are addressed to the first.
  const ALIAS = { uid: "owner-alias", claims: { email: "owner.alias@example.com", email_verified: true, owner: true, aliasOf: "owner@example.com" } };
  await check("The owner signed in with his second address reads his notifications (the bell's query)", "allow", () =>
    getDocs(query(collection(as(ALIAS), "kanbanNotifications"), where("to", "==", "owner@example.com"), limit(100))));
  await check("…and marks one read", "allow", () => updateDoc(doc(as(ALIAS), "kanbanNotifications/o1"), { read: true }));
  await check("…but reads nobody else's", "deny", () =>
    getDocs(query(collection(as(ALIAS), "kanbanNotifications"), where("to", "==", SAM), limit(100))));
  await check("A member can't read the owner's notifications", "deny", () =>
    getDocs(query(collection(as(MEMBER), "kanbanNotifications"), where("to", "==", "owner@example.com"), limit(100))));

  // …and a comment is his whichever of the two addresses wrote it: one his agent added over MCP (stored
  // under the first address) can be corrected from the board signed in with the second, and the reverse.
  const edit = (who, id) => updateDoc(doc(as(who), "kanbanTasks/PH-7/comments/" + id), { html: "<p>fixed</p>", text: "fixed", mentions: [], editedAt: serverTimestamp() });
  await check("Signed in with his second address, the owner edits a comment stored under his first", "allow", () => edit(ALIAS, "c7"));
  await check("Signed in with his first address, the owner edits a comment stored under his second", "allow", () => edit(OWNER, "c8"));
  await check("A member still can't edit either of them", "deny", () => edit(MEMBER, "c7"));
  await check("…nor the other", "deny", () => edit(MEMBER, "c8"));
  await check("A dictated comment is created with its `via` marker", "allow", () =>
    setDoc(doc(as(MEMBER), "kanbanTasks/PH-7/comments/c9"), { author: SAM, html: "<p>hi</p>", text: "hi", mentions: [], via: "voice", at: serverTimestamp() }));
  await check("Signed in with his second address, the owner deletes a comment stored under his first", "allow", () => deleteDoc(doc(as(ALIAS), "kanbanTasks/PH-7/comments/c7")));

  // ── Agent status roll-up (YXmH8Ps10jL63duvdscx): read by every member, written by the server only ──
  // The agent context (KB-CTX): read with the ticket, written by the server and the automation user only.
  for (const [path, data] of [["context/state", { current: "x" }], ["contextHistory/e1", { text: "x" }]]) {
    const p = `kanbanTasks/PH-7/${path}`;
    await check(`A member reads ${path}`, "allow", async () => { await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), p), data)); return getDoc(doc(as(MEMBER), p)); });
    await check(`A viewer reads ${path} too`, "allow", async () => { await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), p), data)); return getDoc(doc(as(VIEWER), p)); });
    await check(`A member can't write ${path}`, "deny", () => setDoc(doc(as(MEMBER), p), data));
    await check(`…not even an admin, from a browser (${path})`, "deny", () => setDoc(doc(as(ADMIN), p), data));
  }
  const seedRollup = () => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "kanbanTasks/PH-7/agentRollup/status"), { total: 1, done: 0, linked: 1, allBuilt: false, tickets: [{ id: "ag-1", column: "Backlog", owner: "owner@example.com" }] }));
  await check("A member reads a ticket's agent status roll-up", "allow", async () => { await seedRollup(); return getDoc(doc(as(MEMBER), "kanbanTasks/PH-7/agentRollup/status")); });
  await check("A viewer reads it too", "allow", async () => { await seedRollup(); return getDoc(doc(as(VIEWER), "kanbanTasks/PH-7/agentRollup/status")); });
  await check("A member can't write the roll-up", "deny", () => setDoc(doc(as(MEMBER), "kanbanTasks/PH-7/agentRollup/status"), { total: 1, done: 1, allBuilt: true, tickets: [] }));
  await check("…not even an admin, from a browser", "deny", () => setDoc(doc(as(ADMIN), "kanbanTasks/PH-7/agentRollup/status"), { total: 1, done: 1, allBuilt: true, tickets: [] }));

  // ── Cross-board dependencies (yrjTyVBTfy09asCsoxqN): a locked ticket stays before In Progress ──
  const seedLock = (locked = true) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "kanbanLocks/PH-7"), { key: "PH-7", locked, overridden: false, waitingOn: [{ board: "agent", key: "D6vfWEpZiFLuXnqZ5ejK", title: "WordPress MCP", column: "Backlog", closed: !locked }], blocks: [], override: null }));
  const move = (user, patch) => updateDoc(doc(as(user), "kanbanTasks/PH-7"), Object.assign({ updatedBy: user.claims.email, updatedAt: serverTimestamp() }, patch));
  await check("A member reads a ticket's lock", "allow", async () => { await seedLock(); return getDoc(doc(as(MEMBER), "kanbanLocks/PH-7")); });
  await check("Nobody writes a lock from a browser, not even an admin", "deny", () => setDoc(doc(as(ADMIN), "kanbanLocks/PH-7"), { key: "PH-7", locked: false }));
  await check("A locked ticket can't move to In Progress", "deny", async () => { await seedLock(); return move(MEMBER, { status: "in-progress" }); });
  await check("…nor straight to Completed", "deny", async () => { await seedLock(); return move(MEMBER, { status: "done", resolution: "completed", open: false }); });
  await check("A locked ticket moves within Backlog / Ready for Dev", "allow", async () => { await seedLock(); return move(MEMBER, { status: "ready-for-dev" }); });
  await check("A locked ticket can still be withdrawn", "allow", async () => { await seedLock(); return move(MEMBER, { status: "done", resolution: "withdrawn", open: false }); });
  await check("Once unlocked it moves to In Progress", "allow", async () => { await seedLock(false); return move(MEMBER, { status: "in-progress" }); });
  await check("A member can't unlock it (lockOverride)", "deny", async () => { await seedLock(); return move(MEMBER, { lockOverride: { by: SAM, at: "2026-12-13T00:00:00Z", reason: "go", blockers: ["D6vfWEpZiFLuXnqZ5ejK"] } }); });
  await check("An admin unlocks it with a reason", "allow", async () => { await seedLock(); return move(ADMIN, { lockOverride: { by: "ada@ph.example", at: "2026-12-13T00:00:00Z", reason: "Rob can start the setup now", blockers: ["D6vfWEpZiFLuXnqZ5ejK"] } }); });
  await check("An unlocked-by-admin ticket moves to In Progress once the server has folded the unlock into its lock", "allow", async () => {
    await seedLock(false);
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), "kanbanTasks/PH-7"), { lockOverride: { by: "ada@ph.example", at: "x", reason: "go", blockers: ["D6vfWEpZiFLuXnqZ5ejK"] } }));
    return move(MEMBER, { status: "in-progress" });
  });
  await check("An unlock on the ticket doesn't by itself let a move past a lock the server still holds (a new blocker)", "deny", async () => {
    await seedLock();
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), "kanbanTasks/PH-7"), { lockOverride: { by: "ada@ph.example", at: "x", reason: "go", blockers: ["D6vfWEpZiFLuXnqZ5ejK"] } }));
    return move(MEMBER, { status: "in-progress" });
  });

  // ── Member directory (written by functions only) ────────────────────────
  await check("A member reads the member directory", "allow", () => getDocs(collection(as(MEMBER), "memberDirectory")));
  await check("Nobody writes the member directory from a browser", "deny", () =>
    setDoc(doc(as(OWNER), "memberDirectory/x@ph.example"), { email: "x@ph.example", displayName: "X" }));

  await env.cleanup();
  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  [${r.expectation.padEnd(5)}] ${r.label}`);
    if (!r.ok) console.log(`        ${r.err}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} Staff Kanban rules checks passed`);
  if (failed.length) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
